/**
 * Stable sorting for the Downloads drawer (`common/modules/downloadSort.js`):
 *   - defaults to newest-added first (`added-desc`) so rows never jump around on progress/speed/pause updates;
 *   - deterministic tie-breaking on `infoHash` for every sort mode;
 *   - all user-selectable sort modes work cleanly and do not mutate input arrays.
 *
 * Run: node --experimental-default-type=module common/modules/downloadSort.selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile } from 'svelte/compiler'
import {
  DEFAULT_DOWNLOAD_SORT,
  DOWNLOAD_SORT_OPTIONS,
  normalizeDownloadSort,
  downloadAddedAt,
  sortDownloads
} from './downloadSort.js'

// 1. Default sort is date added (newest first), and normalization handles unknown values & legacy 'size' alias.
assert.equal(DEFAULT_DOWNLOAD_SORT, 'added-desc')
assert.equal(normalizeDownloadSort(undefined), 'added-desc')
assert.equal(normalizeDownloadSort('bogus'), 'added-desc')
assert.equal(normalizeDownloadSort('size'), 'size-desc')
for (const opt of DOWNLOAD_SORT_OPTIONS) {
  assert.equal(normalizeDownloadSort(opt.id), opt.id, `mode ${opt.id} is accepted`)
}

// 2. downloadAddedAt prefers numeric addedAt, falls back to UTC date string, and returns 0 when absent.
assert.equal(downloadAddedAt({ addedAt: 1700000005000, date: 'Wed, 01 Jan 2020 00:00:00 GMT' }), 1700000005000)
assert.equal(downloadAddedAt({ date: 'Thu, 01 Jan 2026 12:00:00 GMT' }), Date.parse('Thu, 01 Jan 2026 12:00:00 GMT'))
assert.equal(downloadAddedAt({}), 0)

// 3. Default sort (`added-desc`) is completely immune to progress, speed, priority, and pause changes.
const t1 = { infoHash: 'aaa', name: 'Show A', addedAt: 1_000, progress: 0.80, downloadSpeed: 0, paused: true, priority: 'high', size: 100 }
const t2 = { infoHash: 'bbb', name: 'Show B', addedAt: 2_000, progress: 0.05, downloadSpeed: 500_000, paused: false, priority: 'low', size: 300 }
const t3 = { infoHash: 'ccc', name: 'Show C', addedAt: 3_000, progress: 0.00, downloadSpeed: 10_000, paused: false, priority: 'normal', size: 200 }

const tick1 = sortDownloads([t1, t2, t3], DEFAULT_DOWNLOAD_SORT)
assert.deepEqual(tick1.map((t) => t.infoHash), ['ccc', 'bbb', 'aaa'])

// Next stats tick: t3 jumps to 45% and faster speed, t2 pauses, t1 resumes — order must NOT change!
const tick2 = sortDownloads([
  { ...t2, progress: 0.12, paused: true, downloadSpeed: 0 },
  { ...t1, progress: 0.85, paused: false, downloadSpeed: 900_000 },
  { ...t3, progress: 0.45, downloadSpeed: 2_000_000 }
], DEFAULT_DOWNLOAD_SORT)
assert.deepEqual(tick2.map((t) => t.infoHash), ['ccc', 'bbb', 'aaa'], 'rows stay in place when progress/speed/pause change')

// 4. Deterministic tie-breaking by infoHash even when addedAt is identical or missing.
const tiedA = { infoHash: '111', name: 'Z', addedAt: 5_000 }
const tiedB = { infoHash: '222', name: 'A', addedAt: 5_000 }
assert.deepEqual(sortDownloads([tiedB, tiedA], 'added-desc').map((t) => t.infoHash), ['111', '222'])
assert.deepEqual(sortDownloads([tiedA, tiedB], 'added-desc').map((t) => t.infoHash), ['111', '222'])

// 5. All other sort modes.
const rows = [t1, t2, t3]
const snapshot = rows.map((r) => r.infoHash)
assert.deepEqual(sortDownloads(rows, 'added-asc').map((t) => t.infoHash), ['aaa', 'bbb', 'ccc'])
assert.deepEqual(sortDownloads(rows, 'name-asc').map((t) => t.infoHash), ['aaa', 'bbb', 'ccc'])
assert.deepEqual(
  sortDownloads(rows, 'name-asc', { labelOf: (r) => ({ aaa: 'Zeta', bbb: 'Alpha', ccc: 'Beta' }[r.infoHash]) }).map((t) => t.infoHash),
  ['bbb', 'ccc', 'aaa'],
  'name-asc honors custom display label resolver'
)
assert.deepEqual(sortDownloads(rows, 'progress-desc').map((t) => t.infoHash), ['aaa', 'bbb', 'ccc'])
assert.deepEqual(sortDownloads(rows, 'size-desc').map((t) => t.infoHash), ['bbb', 'ccc', 'aaa'])
assert.deepEqual(sortDownloads(rows, 'speed-desc').map((t) => t.infoHash), ['bbb', 'ccc', 'aaa'])
assert.deepEqual(sortDownloads(rows, 'priority').map((t) => t.infoHash), ['aaa', 'ccc', 'bbb'])
// Input array was not mutated.
assert.deepEqual(rows.map((r) => r.infoHash), snapshot, 'sortDownloads does not mutate input array')

// 6. Priority mode uses addedAt (not progress) as secondary sort so same-priority downloads never jump.
const pA = { infoHash: 'pa', priority: 'normal', addedAt: 100, progress: 0.9 }
const pB = { infoHash: 'pb', priority: 'normal', addedAt: 200, progress: 0.1 }
assert.deepEqual(sortDownloads([pA, pB], 'priority').map((t) => t.infoHash), ['pb', 'pa'])

// 7. Updated Svelte components compile cleanly.
for (const rel of [
  '../routes/library/components/DownloadDrawer.svelte',
  '../routes/seasonal/WeekSchedulePage.svelte',
  '../routes/seasonal/components/WeekColumn.svelte',
  '../routes/seasonal/components/WeekEntry.svelte',
  '../routes/showcase/scenes/WeekScene.svelte',
  '../routes/w2g/WatchTogether.svelte',
  '../routes/w2g/WatchTogetherPage.svelte',
  '../routes/w2g/SyncplayPage.svelte'
]) {
  const src = readFileSync(new URL(rel, import.meta.url), 'utf8')
  const out = compile(src, { filename: rel })
  assert.ok(out.js?.code?.length > 0, `${rel} compiles cleanly`)
}

console.log('downloadSort selftest: ok')
