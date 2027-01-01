// "Download when available" (owner 2026-11-11): one click on a show with nothing to download and its episodes from that one on are
// waited for and downloaded when a release exists, as for a show on Watching, with no list entry, signed out and with automatic
// downloads off. The rules (whenAvailableCore.js) and what they change in the waiting rules (waitingEpisodes.js).
// Run: node --experimental-default-type=module scripts/when-available-selftest.mjs
import assert from 'node:assert/strict'
import { askedFrom, isAskedEpisode, withAsked, withoutAsked, askedShows, hasSearchFix, withoutSearchFix, coveredByList, WHEN_AVAILABLE_WORDS } from '../common/modules/seasonal/grab/whenAvailableCore.js'
import { normalizeWaiting, waitPromise, waitedFor, catchUpEpisodes, catchUpPastDeclined, waitingRows, withOpened, withoutShow, withoutRemovals, pruned, actOnChange } from '../common/modules/seasonal/grab/waitingEpisodes.js'

// ---- the wording ----
assert.deepEqual(WHEN_AVAILABLE_WORDS, {
  ask: 'Auto-download episodes',
  stop: 'Stop auto-downloading',
  stopShow: 'Stop auto-downloading this show'
})

// ---- the setting ----
let perShow = { 7: { enabled: false, autoGrabGroup: 'Grp' } }
assert.equal(askedFrom(perShow, 7), null)
perShow = withAsked(perShow, 7, 5)
assert.deepEqual(perShow[7], { enabled: false, autoGrabGroup: 'Grp', whenAvailable: { from: 5 } }, "the show's other settings stay")
assert.equal(askedFrom(perShow, 7), 5)
assert.equal(isAskedEpisode(perShow, 7, 4), false, 'an earlier episode was not asked for')
assert.equal(isAskedEpisode(perShow, 7, 5), true)
assert.equal(isAskedEpisode(perShow, 7, 9), true, 'every later episode is')
assert.equal(isAskedEpisode(perShow, 8, 5), false)
assert.equal(askedFrom(withAsked(perShow, 7, 3), 7), 3, 'asking for an earlier episode moves the start back')
assert.equal(askedFrom(withAsked(perShow, 7, 8), 7), 5, 'asking for a later one leaves it')
assert.equal(askedFrom(withAsked({}, 9, null), 9), 1)
assert.deepEqual(withoutAsked(perShow, 7)[7], { enabled: false, autoGrabGroup: 'Grp' }, 'the undo removes only the click')
assert.equal(withoutAsked(perShow, 99), perShow)
assert.deepEqual(askedShows({ ...perShow, 12: { whenAvailable: { from: 2 } }, 13: {} }, (id) => (id === 12 ? { id: 12 } : {})), [{ anilistId: 7, from: 5, media: null }, { anilistId: 12, from: 2, media: { id: 12 } }])
// "Fix the search" and the click are kept in one place: a show only asked for has no fix, and removing a fix keeps the click.
assert.deepEqual([{ whenAvailable: { from: 2 } }, { whenAvailable: { from: 2 }, enabled: false }, {}, null].map(hasSearchFix), [false, true, false, false])
assert.deepEqual(withoutSearchFix({ ...perShow, 8: { preferredGroup: 'B' } }, 7), { 7: { whenAvailable: { from: 5 } }, 8: { preferredGroup: 'B' } }, 'its episodes are still downloaded')
assert.deepEqual(withoutSearchFix({ 8: { preferredGroup: 'B' } }, 8), {})
// The button has nothing to add only for a show the app already downloads for by itself.
assert.equal(coveredByList({ status: 'CURRENT', automatic: true }), true)
assert.equal(coveredByList({ status: 'REPEATING', automatic: true }), true)
for (const o of [{ status: 'CURRENT', automatic: false }, { status: 'PLANNING', automatic: true }, { status: null, automatic: true }, { status: 'COMPLETED', automatic: true }]) assert.equal(coveredByList(o), false, JSON.stringify(o))

// ---- what the app will do ----
// Asked for: it downloads, whatever the list and the automatic-downloads switch; never for a show the adult setting refuses.
for (const status of [null, 'PLANNING', 'PAUSED', 'COMPLETED', 'DROPPED', 'CURRENT']) assert.equal(waitPromise({ status, autoGrab: false, asked: true }), 'arrives', String(status))
assert.equal(waitPromise({ status: null, asked: true, adultRefused: true }), null)
// Not asked for: as before.
assert.equal(waitPromise({ status: null, autoGrab: true }), 'note')
assert.equal(waitPromise({ status: 'CURRENT', autoGrab: true }), 'arrives')
assert.equal(waitPromise({ status: 'COMPLETED', autoGrab: true }), null)

// ---- which episodes are waited for ----
const latestAired = (media) => media?.aired || 0
const asked = (id) => askedFrom(perShow, id)
const stored = normalizeWaiting(null)
const none = { stored, entries: [], latestAired }
// A show on no list: nothing without the click; with it, the clicked episode and later ones, not earlier ones.
assert.equal(waitedFor({ anilistId: 7, episode: 5 }, none), null)
assert.equal(waitedFor({ anilistId: 7, episode: 5 }, { ...none, asked }), 'asked')
assert.equal(waitedFor({ anilistId: 7, episode: 6 }, { ...none, asked }), 'asked')
assert.equal(waitedFor({ anilistId: 7, episode: 4 }, { ...none, asked }), null)
// Already downloading or downloaded: not again. Watched: not at all. Removed by the viewer: not until asked again.
assert.equal(waitedFor({ anilistId: 7, episode: 5 }, { ...none, asked, taken: (id, ep) => id === 7 && ep === 5 }), null)
assert.equal(waitedFor({ anilistId: 7, episode: 5 }, { ...none, asked, entries: [{ media: { id: 7 }, progress: 5, status: 'PAUSED' }] }), null)
const removed = withoutShow(withOpened(stored, { anilistId: 7, episode: 5 }), 7, [5])
assert.equal(waitedFor({ anilistId: 7, episode: 5 }, { ...none, stored: removed, asked }), null)
assert.equal(waitedFor({ anilistId: 7, episode: 5 }, { ...none, stored: withoutRemovals(removed, 7), asked }), 'asked')
// A Completed show is never waited for, unless asked for by hand.
const completed = [{ media: { id: 7 }, progress: 2, status: 'COMPLETED' }]
assert.equal(waitedFor({ anilistId: 7, episode: 5 }, { ...none, entries: completed, stored: withOpened(stored, { anilistId: 7, episode: 5 }) }), null)
assert.equal(waitedFor({ anilistId: 7, episode: 5 }, { ...none, entries: completed, asked }), 'asked')
// The Downloads list and the clean-up keep an asked-for show's stored episode.
const opened = withOpened(stored, { anilistId: 7, episode: 5, title: 'A Show' })
assert.deepEqual(waitingRows({ ...none, stored: opened, asked }), [{ anilistId: 7, episodes: [5], media: null, title: 'A Show' }])
assert.equal(pruned(opened, { entries: completed, latestAired, asked }).episodes.length, 1)
assert.equal(pruned(opened, { entries: completed, latestAired }).episodes.length, 0, 'without the click a Completed show is forgotten, as before')

// ---- the start's read: the next episode not taken of each asked-for show, up to the latest aired ----
{
  const shows = [{ anilistId: 7, from: 5, media: { id: 7, aired: 8 } }]
  const read = (o = {}) => catchUpEpisodes({ stored, entries: [], latestAired, asked, askedShows: shows, now: 1e12, ...o })
  assert.deepEqual(read(), [{ anilistId: 7, episode: 5 }])
  assert.deepEqual(read({ taken: (id, ep) => ep <= 6 }), [{ anilistId: 7, episode: 7 }], 'one per show: the next one not taken')
  assert.deepEqual(read({ taken: () => true }), [])
  assert.deepEqual(read({ askedShows: [{ anilistId: 7, from: 5, media: { id: 7, aired: 4 } }] }), [], 'nothing aired from the asked episode on: nothing to read')
  assert.deepEqual(read({ askedShows: [{ anilistId: 7, from: 5, media: null }] }), [{ anilistId: 7, episode: 5 }], "no stored data of the show: the asked episode's own answer")
  assert.deepEqual(catchUpEpisodes({ stored, entries: [], latestAired, now: 1e12 }), [], 'no click, no read')
  // Watched episodes are passed over (their download's record goes once they are watched), on any list and for a finished show.
  const watched = (progress, status) => read({ entries: [{ media: { id: 7, aired: 8 }, progress, status }], airing: () => false })
  for (const status of ['CURRENT', 'PLANNING', 'PAUSED']) assert.deepEqual(watched(5, status), [{ anilistId: 7, episode: 6 }], status)
  assert.deepEqual(watched(8, 'CURRENT'), [], 'all watched: nothing')
  // An episode whose download the viewer deleted does not hold back the later ones either, and each is asked about once.
  const askedAbout = []
  const past = await catchUpPastDeclined({ stored, entries: [], latestAired, asked, askedShows: shows, now: 1e12 }, async (ep) => { askedAbout.push(ep.episode); return ep.episode <= 6 })
  assert.deepEqual([past, askedAbout], [[{ anilistId: 7, episode: 7 }], [5, 6, 7]])
}

// ---- a change for an asked-for episode is checked, not only noted ----
{
  const calls = []
  const result = await actOnChange({ anilistId: 7, episode: 5 }, { waited: waitedFor({ anilistId: 7, episode: 5 }, { ...none, asked }), autoGrab: waitPromise({ status: null, autoGrab: false, asked: true }) === 'arrives', notified: false, check: (ep) => calls.push(['check', ep.episode]), notify: () => calls.push(['notify']), markNotified: () => {} })
  assert.equal(result, 'checked')
  assert.deepEqual(calls, [['check', 5]])
}

console.log('when-available selftest: PASS')
