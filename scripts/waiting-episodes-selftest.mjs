// Episodes that could not be got arrive by themselves (waitingEpisodes.js; owner 2026-11-10 "you should always search for new
// episodes", design accepted 2026-11-10 23:08). The rules alone, no app stores: which episodes are waited for, what one change does
// with automatic downloads on and off, removing a show, Completed and Dropped never, and what a start reads once.
import assert from 'node:assert/strict'
import { normalizeWaiting, waitedFor, actOnChange, catchUpEpisodes, waitingRows, withOpened, withoutShow, withAnswer, waitPromise, afterCatchUpRead, emptyWindowLines, pruned, isTakenRow, CATCH_UP_GAP_MS, CHECKED_STATUSES } from '../common/modules/seasonal/grab/waitingEpisodes.js'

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
assert.deepEqual(empty, { episodes: [], dropped: [], notified: [], readAt: {}, none: [] })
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
// The Inbox line says "can be downloaded now": a change whose answer delivers nothing (a raw, a release nobody shares), or whose
// answer cannot be read, sends nothing and is not remembered, so the release that can be downloaded is still announced later
// (owner 2026-11-11: "doing anything as final is scary").
assert.equal(await actOnChange({ anilistId: 1, episode: 7 }, { waited: 'list', ...deps({ autoGrab: false, delivers: async () => false }) }), 'nothing-yet')
assert.equal(await actOnChange({ anilistId: 1, episode: 7 }, { waited: 'list', ...deps({ autoGrab: false, delivers: async () => null }) }), 'nothing-yet')
assert.deepEqual(calls, { check: 1, notify: 1, mark: 1 }, 'nothing sent, nothing remembered')
assert.equal(await actOnChange({ anilistId: 1, episode: 7 }, { waited: 'list', ...deps({ autoGrab: false, delivers: async () => true }) }), 'notified')
assert.deepEqual(calls, { check: 1, notify: 2, mark: 2 }, 'the answer delivers: one line, remembered')
// With automatic downloads on the answer is the check's to read: nothing is read here.
assert.equal(await actOnChange({ anilistId: 2, episode: 3 }, { waited: 'opened', ...deps({ delivers: async () => { throw new Error('not read') } }) }), 'checked')
calls.check--
calls.notify--
calls.mark--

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
// After each read: an answer is kept; "too many requests" stops the catch-up there (the rest is read next time, not counted as read
// now); a read that failed another way is unknown, never "nothing yet", and the next episode is tried.
assert.equal(afterCatchUpRead('ok'), 'keep')
assert.equal(afterCatchUpRead(undefined), 'keep', 'a client that does not say: as before')
assert.equal(afterCatchUpRead('busy'), 'stop')
for (const state of ['outage', 'idle', 'pending']) assert.equal(afterCatchUpRead(state), 'skip', state)
assert.equal(catchUpEpisodes({ stored: { ...both, readAt }, entries, latestAired, now: now + CATCH_UP_GAP_MS }).length, 3, 'after the gap')

// The Downloads drawer's rows (audit 2026-11-11, item 5): only episodes KNOWN to have no release. An aired, unwatched episode of a
// Watching show that nobody looked at is waited for (above) but not listed: the old list held 1,245 episodes on the owner's list.
const rowsOf = (stored) => waitingRows({ stored, entries, latestAired, taken }).map(({ anilistId, episodes }) => ({ anilistId, episodes }))
assert.deepEqual(rowsOf(both), [{ anilistId: 2, episodes: [3] }], 'only the opened-and-empty episode; Completed never; no worked-out Watching episode')
assert.deepEqual(rowsOf(empty), [], 'nothing looked at: an empty list, though 6 + 2 episodes are waited for')
// A read answer that delivers nothing lists the episode; one that delivers, or a change that arrives, takes it off again.
const read6 = withAnswer(both, { anilistId: 1, episode: 6 }, true)
assert.deepEqual(read6.none, ['1:6'])
assert.equal(withAnswer(read6, { anilistId: 1, episode: 6 }, true), read6, 'said once')
assert.deepEqual(rowsOf(withAnswer(read6, { anilistId: 5, episode: 2 }, true)), [{ anilistId: 2, episodes: [3] }, { anilistId: 1, episodes: [6] }, { anilistId: 5, episodes: [2] }])
assert.deepEqual(rowsOf(withAnswer(read6, { anilistId: 1, episode: 6 }, false)), [{ anilistId: 2, episodes: [3] }])
// A listed episode that is taken (episode 5 of show 1), watched, or of a Completed show is not listed.
assert.deepEqual(rowsOf(withAnswer(withAnswer(withAnswer(empty, { anilistId: 1, episode: 5 }, true), { anilistId: 1, episode: 4 }, true), { anilistId: 3, episode: 5 }, true)), [])
// Each row carries the show (from the list) or the title the window stored, so a show the app holds no data of has a name.
const titled = withOpened(empty, { anilistId: 179876, episode: 2, title: 'Some Show Not On Any List' }, 5)
assert.deepEqual(titled.episodes, [{ anilistId: 179876, episode: 2, since: 5, title: 'Some Show Not On Any List' }])
assert.deepEqual(normalizeWaiting(JSON.parse(JSON.stringify(titled))).episodes, titled.episodes, 'the title survives a restart')
assert.deepEqual(waitingRows({ stored: titled, entries, latestAired }), [{ anilistId: 179876, episodes: [2], media: null, title: 'Some Show Not On Any List' }])
assert.equal(waitingRows({ stored: read6, entries, latestAired, taken }).find((r) => r.anilistId === 1).media, entries[0].media)
// Watched and taken episodes are forgotten; removals are kept.
const kept = pruned({ ...withOpened(empty, { anilistId: 1, episode: 4 }), dropped: ['1:7'], notified: ['1:4', '1:6'], readAt: { '1:4': 1, '1:6': 2 }, none: ['1:4', '1:6', '3:5'] }, { entries, latestAired })
assert.deepEqual(kept, { episodes: [], dropped: ['1:7'], notified: ['1:6'], readAt: { '1:6': 2 }, none: ['1:6'] })
// A removal was kept for good and the list only grew (owner 2026-11-11: "doing anything as final is scary"). It is forgotten once
// its episode is watched, read from the show's own list entry: an unwatched episode's removal stays ("removing stops it"), and
// so does every removal of a show whose list entry is not there (lists that could not be loaded forget nothing).
{
  const removals = { ...empty, dropped: ['1:3', '1:4', '1:5', '2:1', '77:2'] }
  assert.deepEqual(pruned(removals, { entries, latestAired }).dropped, ['1:5', '2:1', '77:2'], 'episodes 3 and 4 of show 1 are watched: their removals go; the rest stay')
  assert.deepEqual(pruned(removals, { entries: [], latestAired }).dropped, removals.dropped, 'no lists: nothing is forgotten')
  assert.equal(waitedFor({ anilistId: 1, episode: 5 }, { stored: pruned(removals, { entries, latestAired }), entries, latestAired }), null, 'a removed, unwatched episode is still not waited for')
}

// A stored wait ends when the download is there, not when one was merely queued (owner 2026-11-10: episodes the app could not get
// "arrive by themselves"). Planning show 2, episode 3, its window offered nothing: a download is queued and then fails.
{
  const waiting2 = withOpened(empty, { anilistId: 2, episode: 3 })
  const inFlight = (id, ep) => id === 2 && ep === 3
  const none = () => false
  const whileQueued = pruned(waiting2, { entries, latestAired, taken: inFlight, arrived: none })
  assert.deepEqual(whileQueued.episodes.map((e) => [e.anilistId, e.episode]), [[2, 3]], 'a queued download does not end the wait')
  assert.equal(waitedFor({ anilistId: 2, episode: 3 }, { stored: whileQueued, entries, latestAired, taken: inFlight }), null, 'while it runs the episode is not looked for a second time')
  assert.equal(waitedFor({ anilistId: 2, episode: 3 }, { stored: whileQueued, entries, latestAired, taken: none }), 'opened', 'the download failed: the episode is waited for again')
  const whenThere = pruned(whileQueued, { entries, latestAired, taken: inFlight, arrived: inFlight })
  assert.deepEqual(whenThere.episodes, [], 'the download is there: the wait ends')
  // A caller that tells no difference (the old call) keeps the old meaning.
  assert.deepEqual(pruned(waiting2, { entries, latestAired, taken: inFlight }).episodes, [])
}

// 7. The window says only what the app will do, and the change does that (audit 2026-11-11, D1 and D2).
for (const status of ['CURRENT', 'REPEATING', 'PLANNING', 'PAUSED']) {
  assert.equal(waitPromise({ status, autoGrab: true }), 'arrives', status)
  assert.equal(waitPromise({ status, autoGrab: false }), 'note', status)
}
// D1: a show on no list (or signed out) is never told "It will arrive by itself": AutoGrab's check has no list entry to work from.
assert.equal(waitPromise({ status: null, autoGrab: true }), 'note')
assert.equal(waitPromise({ autoGrab: true }), 'note')
assert.equal(waitPromise({}), 'note')
// The viewer switched Download Notifications off: no Inbox line would be sent, so none is promised (half-built audit HB10).
assert.equal(waitPromise({ status: 'PLANNING', autoGrab: false, notes: false }), 'look')
assert.equal(waitPromise({ notes: false }), 'look')
assert.equal(waitPromise({ status: 'CURRENT', autoGrab: true, notes: false }), 'arrives', 'it downloads by itself: no note is needed for that')
assert.equal(waitPromise({ asked: true, notes: false }), 'arrives')
assert.equal(waitPromise({ status: 'COMPLETED', notes: false }), null)
// D2: a Completed or Dropped show is promised nothing.
for (const status of ['COMPLETED', 'DROPPED']) for (const autoGrab of [true, false]) assert.equal(waitPromise({ status, autoGrab }), null, status)
assert.deepEqual(CHECKED_STATUSES, ['CURRENT', 'REPEATING', 'PLANNING', 'PAUSED'])
// A show the viewer's adult-content setting refuses is promised nothing, whatever its list and whether automatic downloads are on
// (2026-11-11: an adult show opened from the viewer's own list with adult content off read "We keep checking." and was stored).
for (const status of ['CURRENT', 'REPEATING', 'PLANNING', 'PAUSED', 'COMPLETED', null]) for (const autoGrab of [true, false]) assert.equal(waitPromise({ status, autoGrab, adultRefused: true }), null, String(status))
assert.equal(waitPromise({ status: 'CURRENT', autoGrab: true, adultRefused: false }), 'arrives')
{
  // The lines themselves (owner 2026-11-11 answered "what" to "It will arrive by itself when someone shares it."): what is the
  // matter, then what the app will do, in both cases; nothing more when it will do nothing.
  assert.deepEqual(emptyWindowLines('none', 'arrives'), ['Nobody has uploaded this episode yet.', 'Shiru keeps looking and will download it for you when it is there.'])
  assert.deepEqual(emptyWindowLines('none', 'note'), ['Nobody has uploaded this episode yet.', 'Shiru keeps looking and will tell you in the Inbox when it is there.'])
  assert.deepEqual(emptyWindowLines('unshared', 'arrives'), ['This episode was uploaded, but nobody who has it is online right now.', 'Shiru keeps looking and will download it for you as soon as someone is.'])
  assert.deepEqual(emptyWindowLines('unshared', 'note'), ['This episode was uploaded, but nobody who has it is online right now.', 'Shiru keeps looking and will tell you in the Inbox as soon as it can be downloaded.'])
  // Notifications off: the second line says the app will not tell, and what to do.
  assert.deepEqual(emptyWindowLines('none', 'look'), ['Nobody has uploaded this episode yet.', 'Shiru keeps looking. Download notifications are switched off in Settings, so it will not tell you: look here again later.'])
  assert.equal(emptyWindowLines('unshared', 'look')[0], 'This episode was uploaded, but nobody who has it is online right now.')
  assert.equal(emptyWindowLines('unshared', 'look').length, 2)
  for (const nothing of [null, undefined]) {
    assert.deepEqual(emptyWindowLines('none', nothing), ['Nobody has uploaded this episode yet.'])
    assert.deepEqual(emptyWindowLines('unshared', nothing), ['This episode was uploaded, but nobody who has it is online right now.'])
  }
}
// Only airing shows are taken by themselves (owner 2026-11-13, on how far back automatic downloads go: "only airing shows that
// are not yet watched"). Show 1 (Watching, 6 unwatched aired episodes) has finished airing; show 5 (Rewatching) still airs.
{
  const airing = (m) => m?.id !== 1
  assert.equal(waitedFor({ anilistId: 1, episode: 5 }, { stored: empty, entries, latestAired, airing }), null, 'a finished show on Watching: nothing by itself')
  assert.equal(waitedFor({ anilistId: 5, episode: 2 }, { stored: empty, entries, latestAired, airing }), 'list', 'an airing show: as before')
  // The viewer opened its downloads window and found nothing, or asked for the show: waited for, finished or not.
  const openedFinished = withOpened(empty, { anilistId: 1, episode: 5 }, 1000)
  assert.equal(waitedFor({ anilistId: 1, episode: 5 }, { stored: openedFinished, entries, latestAired, airing }), 'opened')
  assert.equal(waitedFor({ anilistId: 1, episode: 5 }, { stored: empty, entries, latestAired, airing, asked: (id) => (id === 1 ? 5 : null) }), 'asked')
  // What a start reads once: the airing show's next episode, not the finished show's.
  assert.deepEqual(catchUpEpisodes({ stored: empty, entries, latestAired, airing, now: 5_000_000 }), [{ anilistId: 5, episode: 2 }])
  assert.deepEqual(catchUpEpisodes({ stored: openedFinished, entries, latestAired, airing, now: 5_000_000 }), [{ anilistId: 1, episode: 5 }, { anilistId: 5, episode: 2 }], 'an opened one is still read')
  // The Downloads list and the clean-up follow the same rule: a "no release" mark of a finished show's episode nobody opened is forgotten.
  const marked = { ...empty, none: ['1:5', '5:2'], notified: ['1:5'], readAt: { '1:5': 1, '5:2': 2 } }
  assert.deepEqual(waitingRows({ stored: marked, entries, latestAired, airing }).map((r) => r.anilistId), [5])
  const kept2 = pruned(marked, { entries, latestAired, airing })
  assert.deepEqual(kept2.none, ['5:2'])
  assert.deepEqual(kept2.notified, [])
  // Without the measure (a caller that does not pass it) nothing changes.
  assert.equal(waitedFor({ anilistId: 1, episode: 5 }, { stored: empty, entries, latestAired }), 'list')
}
console.log('waiting-episodes selftest: ok')
