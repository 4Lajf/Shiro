// Episodes that could not be got arrive by themselves (waitingEpisodes.js; owner 2026-11-10 "you should always search for new
// episodes", design accepted 2026-11-10 23:08). The rules alone, no app stores: which episodes are waited for, what one change does
// with automatic downloads on and off, removing a show, Completed and Dropped never, and what a start reads once.
import assert from 'node:assert/strict'
import { normalizeWaiting, waitedFor, actOnChange, catchUpEpisodes, waitingRows, withOpened, withoutShow, pruned, isTakenRow, CATCH_UP_GAP_MS } from '../common/modules/seasonal/grab/waitingEpisodes.js'

const media = (id, aired) => ({ id, aired })
const latestAired = (m) => m?.aired || 0
const entries = [
  { media: media(1, 10), progress: 4, status: 'CURRENT' }, // Watching, aired 10, watched 4: 5-10 waited for
  { media: media(2, 12), progress: 0, status: 'PLANNING' }, // Planning: only an opened window's episode
  { media: media(3, 12), progress: 2, status: 'COMPLETED' },
  { media: media(4, 12), progress: 2, status: 'DROPPED' },
  { media: media(5, 3), progress: 1, status: 'REPEATING' }
]
const empty = normalizeWaiting(null)
assert.deepEqual(empty, { episodes: [], dropped: [], notified: [], readAt: {} })
assert.deepEqual(normalizeWaiting({ episodes: [{ anilistId: 'x', episode: 1 }, { anilistId: 2, episode: 3, since: 9 }], dropped: [1, '1:2'] }).episodes, [{ anilistId: 2, episode: 3, since: 9 }])

// 1. A window opened with nothing downloadable stores the episode; a Planning show's episode is then waited for.
assert.equal(waitedFor({ anilistId: 2, episode: 3 }, { stored: empty, entries, latestAired }), null, 'Planning: not worked out from the list')
const opened = withOpened(empty, { anilistId: 2, episode: 3 }, 1000)
assert.deepEqual(opened.episodes, [{ anilistId: 2, episode: 3, since: 1000 }])
assert.equal(withOpened(opened, { anilistId: 2, episode: 3 }, 2000), opened, 'stored once')
assert.equal(waitedFor({ anilistId: 2, episode: 3 }, { stored: opened, entries, latestAired }), 'opened')
// Watching and Rewatching: aired, unwatched episodes are worked out from the list; not-yet-aired and watched ones are not.
assert.equal(waitedFor({ anilistId: 1, episode: 5 }, { stored: empty, entries, latestAired }), 'list')
assert.equal(waitedFor({ anilistId: 1, episode: 11 }, { stored: empty, entries, latestAired }), null, 'not aired yet')
assert.equal(waitedFor({ anilistId: 1, episode: 4 }, { stored: empty, entries, latestAired }), null, 'watched')
assert.equal(waitedFor({ anilistId: 5, episode: 2 }, { stored: empty, entries, latestAired }), 'list', 'Rewatching')
// A taken episode (downloading, downloaded, handed to Usenet) is not waited for.
const taken = (id, ep) => id === 1 && ep === 5
assert.equal(waitedFor({ anilistId: 1, episode: 5 }, { stored: empty, entries, latestAired, taken }), null)
for (const s of ['matched', 'queued', 'downloading', 'ready', 'queued_nzb']) assert.equal(isTakenRow({ status: s }), true, s)
for (const s of ['failed', 'skipped', 'candidate', undefined]) assert.equal(isTakenRow({ status: s }), false, String(s))

// 2. A change for a waited-for episode with automatic downloads on: AutoGrab's own check, once; no Inbox line.
const calls = { check: 0, notify: 0, mark: 0 }
const deps = (o = {}) => ({
  autoGrab: true,
  notified: false,
  check: () => { calls.check++ },
  notify: () => { calls.notify++; return true },
  markNotified: () => { calls.mark++ },
  ...o
})
assert.equal(await actOnChange({ anilistId: 2, episode: 3 }, { waited: 'opened', ...deps() }), 'checked')
assert.deepEqual(calls, { check: 1, notify: 0, mark: 0 })
// 3. Automatic downloads off: one Inbox line, no download; remembered, so the next change sends nothing.
assert.equal(await actOnChange({ anilistId: 1, episode: 5 }, { waited: 'list', ...deps({ autoGrab: false }) }), 'notified')
assert.deepEqual(calls, { check: 1, notify: 1, mark: 1 })
assert.equal(await actOnChange({ anilistId: 1, episode: 5 }, { waited: 'list', ...deps({ autoGrab: false, notified: true }) }), 'already')
assert.deepEqual(calls, { check: 1, notify: 1, mark: 1 })
// A line not sent (notes off, quiet hours) is not remembered: the next change tries again.
assert.equal(await actOnChange({ anilistId: 1, episode: 6 }, { waited: 'list', ...deps({ autoGrab: false, notify: () => false }) }), 'held')
assert.deepEqual(calls, { check: 1, notify: 1, mark: 1 })
// Not waited for: nothing at all.
assert.equal(await actOnChange({ anilistId: 9, episode: 1 }, { waited: null, ...deps() }), 'ignored')
assert.deepEqual(calls, { check: 1, notify: 1, mark: 1 })

// 4. Removing a show's row stops it: its stored and worked-out episodes are no longer waited for, the rest of the show's are.
const removed = withoutShow(opened, 2, [3])
assert.equal(waitedFor({ anilistId: 2, episode: 3 }, { stored: removed, entries, latestAired }), null)
const removed1 = withoutShow(empty, 1, [5, 6, 7, 8, 9, 10])
for (let ep = 5; ep <= 10; ep++) assert.equal(waitedFor({ anilistId: 1, episode: ep }, { stored: removed1, entries, latestAired }), null)
// Opening the window again for a removed episode waits for it again.
assert.equal(waitedFor({ anilistId: 2, episode: 3 }, { stored: withOpened(removed, { anilistId: 2, episode: 3 }), entries, latestAired }), 'opened')

// 5. A Completed or Dropped show is never waited for, even when its window was opened.
for (const id of [3, 4]) {
  const s = withOpened(empty, { anilistId: id, episode: 5 })
  assert.equal(waitedFor({ anilistId: id, episode: 5 }, { stored: s, entries, latestAired }), null, `show ${id}`)
}

// 6. A start reads each stored episode and the NEXT missing episode of each Watching / Rewatching show once; a second start within
// the gap reads nothing.
const both = withOpened(withOpened(empty, { anilistId: 2, episode: 3 }), { anilistId: 3, episode: 5 })
const now = 10 * CATCH_UP_GAP_MS
const first = catchUpEpisodes({ stored: both, entries, latestAired, now })
assert.deepEqual(first, [{ anilistId: 2, episode: 3 }, { anilistId: 1, episode: 5 }, { anilistId: 5, episode: 2 }], 'stored, then one per followed show; never the Completed show')
// Taken episode 5 of show 1: the next one is read instead.
assert.deepEqual(catchUpEpisodes({ stored: empty, entries, latestAired, taken, now }).find((e) => e.anilistId === 1), { anilistId: 1, episode: 6 })
const readAt = Object.fromEntries(first.map((e) => [`${e.anilistId}:${e.episode}`, now]))
assert.deepEqual(catchUpEpisodes({ stored: { ...both, readAt }, entries, latestAired, now: now + CATCH_UP_GAP_MS - 1 }), [], 'within the gap')
assert.equal(catchUpEpisodes({ stored: { ...both, readAt }, entries, latestAired, now: now + CATCH_UP_GAP_MS }).length, 3, 'after the gap')

// The Downloads drawer's rows: one per show, its episodes in order; Planning only with a stored episode; Completed never.
assert.deepEqual(waitingRows({ stored: both, entries, latestAired, taken }), [
  { anilistId: 2, episodes: [3] },
  { anilistId: 1, episodes: [6, 7, 8, 9, 10] },
  { anilistId: 5, episodes: [2, 3] }
])
// Watched and taken episodes are forgotten; removals are kept.
const kept = pruned({ ...withOpened(empty, { anilistId: 1, episode: 4 }), dropped: ['1:7'], notified: ['1:4', '1:6'], readAt: { '1:4': 1, '1:6': 2 } }, { entries, latestAired })
assert.deepEqual(kept, { episodes: [], dropped: ['1:7'], notified: ['1:6'], readAt: { '1:6': 2 } })
console.log('waiting-episodes selftest: ok')
