// The Downloads bar's heading says what its rows say. Walk in the app, 2026-11-10: "1 seeding" stood above a single row reading
// "26% Paused", and "4 seeding" above two rows the seeding limit had stopped.
import assert from 'node:assert/strict'
import { rowState, downloadCounts, downloadsHeading } from './downloadCounts.js'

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
}), '1 downloading · 2 seeding')

// The torrent in the player is one row, also while the downloading list still holds it.
assert.equal(heading({ loaded: row('a', { progress: 0.5 }), staging: [row('a', { progress: 0.5 })] }), '1 downloading')

// A seeding limit of 2 with four finished: two share, two are stopped and read Completed.
assert.equal(heading({
  seeding: [row('a', { seeding: true, progress: 1, stopped: true }), row('b', { seeding: true, progress: 1, stopped: true }), row('c', { seeding: true, progress: 1, stopped: false }), row('d', { seeding: true, progress: 1 })]
}), '2 seeding · 2 completed')

// A finished download the viewer paused reads Paused in its row, so it counts as paused.
assert.equal(heading({ seeding: [row('a', { seeding: true, progress: 1, paused: true })] }), '1 paused')

// A pack taken for one episode: finished at 100% of what was wanted.
assert.equal(rowState(row('a', { seeding: true, progress: 1, size: 9e9 })), 'seeding')

console.log('downloadCounts selftest: all checks passed')
