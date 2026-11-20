// The Downloads bar's heading says what its rows say. Walk in the app, 2026-11-10: "1 seeding" stood above a single row reading
// "26% Paused", and "4 seeding" above two rows the seeding limit had stopped.
import assert from 'node:assert/strict'
import { rowState, downloadCounts, downloadsHeading, seedingLimitReached, notSharedWhy } from './downloadCounts.js'
import { WORDS } from './plainWords.js'

const row = (infoHash, fields) => ({ infoHash, ...fields })
const heading = (lists) => downloadsHeading(downloadCounts(lists))

assert.equal(heading({}), 'No downloads')
assert.equal(heading({ loaded: {}, staging: [], seeding: [] }), 'No downloads', 'nothing in the player is no row')

// The case from the walk: one download, paused by the viewer at 26%.
assert.equal(rowState(row('a', { staging: true, progress: 0.26, paused: true })), 'paused')
assert.equal(heading({ staging: [row('a', { staging: true, progress: 0.26, paused: true })] }), '1 paused', 'a paused download is not "seeding"')

// A download in progress, a finished queued one still in the downloading list, and the episode being played (finished).
assert.equal(heading({
  loaded: row('c', { current: true, progress: 1 }),
  staging: [row('a', { staging: true, progress: 0.4 }), row('b', { staging: true, progress: 1 })]
}), '1 downloading · 2 sharing')

// The torrent in the player is one row, also while the downloading list still holds it.
assert.equal(heading({ loaded: row('a', { progress: 0.5 }), staging: [row('a', { progress: 0.5 })] }), '1 downloading')

// A seeding limit of 2 with four finished: two share, two are stopped and read Completed.
assert.equal(heading({
  seeding: [row('a', { seeding: true, progress: 1, stopped: true }), row('b', { seeding: true, progress: 1, stopped: true }), row('c', { seeding: true, progress: 1, stopped: false }), row('d', { seeding: true, progress: 1 })]
}), '2 sharing · 2 completed')

// A finished download the viewer paused reads Paused in its row, so it counts as paused.
assert.equal(heading({ seeding: [row('a', { seeding: true, progress: 1, paused: true })] }), '1 paused')

// A pack taken for one episode: finished at 100% of what was wanted.
assert.equal(rowState(row('a', { seeding: true, progress: 1, size: 9e9 })), 'seeding')

// The "Seeding limit reached" notice counts what is in the engine, not finished rows the limit stopped.
{
  const row = (n, extra) => ({ infoHash: String(n).padStart(40, '0'), ...extra })
  const sharing = [1, 2, 3].map((n) => row(n, { seeding: true }))
  const stoppedByLimit = [4, 5, 6, 7, 8, 9].map((n) => row(n, { seeding: true, stopped: true }))
  const oldProfile = { seedingLimit: 5, torrentPersist: false }
  // Three sharing and six finished-and-stopped on a limit of 5: not reached (it read "reached" for good before).
  assert.equal(seedingLimitReached(downloadCounts({ seeding: [...sharing, ...stoppedByLimit] }), oldProfile), false)
  // Three sharing, one downloading and one paused: five in the engine, reached.
  assert.equal(seedingLimitReached(downloadCounts({ seeding: sharing, staging: [row(10, { progress: 0.2 }), row(11, { paused: true, progress: 0.5 })] }), oldProfile), true)
  // The torrent in the player counts once, also when a list holds it too.
  assert.equal(seedingLimitReached(downloadCounts({ loaded: sharing[0], seeding: sharing }), { seedingLimit: 3, torrentPersist: false }), true)
  assert.equal(seedingLimitReached(downloadCounts({ loaded: sharing[0], seeding: sharing }), { seedingLimit: 4, torrentPersist: false }), false)
  // No limit, or files kept: never.
  assert.equal(seedingLimitReached(downloadCounts({ seeding: sharing }), { seedingLimit: 0, torrentPersist: false }), false)
  assert.equal(seedingLimitReached(downloadCounts({ seeding: sharing }), { seedingLimit: 2, torrentPersist: true }), false)
}

// Why a finished download is not shared is a line of its row, never a hover text: a TV remote and a touch screen have no hover
// (audit 2026-11-11, item 6; owner: Android/TV matters).
{
  assert.equal(notSharedWhy({ stopped: true, stoppedByLimit: true }, 10), 'Not shared right now: the Seeding limit is 10 downloads at a time, and others are rarer.')
  assert.equal(notSharedWhy({ stopped: true, stoppedByLimit: true }, 1), 'Not shared right now: the Seeding limit is 1 download at a time, and others are rarer.')
  assert.equal(notSharedWhy({ stopped: true, stoppedByLimit: true }), 'Not shared right now: the Seeding limit is reached, and others are rarer.')
  assert.equal(notSharedWhy({ stopped: true }), '', 'stopped by the viewer: no line')
  assert.equal(notSharedWhy({}), '')
}

// The words of a download that is being shared (audit 2026-11-11, the rest of item 7): Sharing, never Seeding, on the row, in its
// menu, above the rows and in Settings.
{
  assert.ok(!/seed/i.test(downloadsHeading({ downloading: 1, paused: 1, seeding: 3, completed: 2 })), downloadsHeading({ downloading: 1, paused: 1, seeding: 3, completed: 2 }))
  // The setting's name is the owner's own word, "Seeding limit" (2026-11-11: he typed "seeding limit to 10"); the queue button's
  // blocked text names it the same way. Every other line about a shared download says Sharing.
  assert.equal(WORDS.seedingLimit, 'Seeding limit')
  for (const [key, word] of Object.entries(WORDS)) if (key !== 'seedingLimit') assert.ok(!/seeding/i.test(word), `${key}: ${word}`)
}

console.log('downloadCounts selftest: all checks passed')
