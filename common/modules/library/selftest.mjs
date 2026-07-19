/**
 * Run: node --experimental-default-type=module common/modules/library/selftest.mjs
 */
import assert from 'node:assert/strict'
import { barWidths, resolveAiredCount, uniqueEpisodeCount } from './episodeMath.js'
import { buildLibraryCard } from './aggregate.js'
import { verifyMapEntries } from './diskMapVerify.js'

let passed = 0
function ok (name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`) }
  catch (e) { console.error(`  ✗ ${name}`); console.error(e); process.exitCode = 1 }
}

console.log('episodeMath')
ok('bar layers nest when disk <= aired', () => {
  const w = barWidths({ watched: 4, onDisk: 7, aired: 8, total: 28 })
  assert.ok(w.watched <= w.onDisk && w.onDisk <= w.aired && w.aired <= 1)
  assert.equal(w.overflowDisk, false)
})
ok('disk overflow flagged when onDisk > aired', () => {
  const w = barWidths({ watched: 2, onDisk: 12, aired: 8, total: 12 })
  assert.equal(w.overflowDisk, true)
  assert.ok(w.onDisk > w.aired)
})
ok('aired from nextAiringEpisode', () => {
  assert.equal(resolveAiredCount({ nextAiringEpisode: { episode: 9 }, airingSchedule: { nodes: [] } }), 8)
})
ok('unique episodes', () => {
  assert.equal(uniqueEpisodeCount([{ episode: 1 }, { episode: 1 }, { episode: 2 }]), 2)
})

console.log('aggregate')
ok('builds card counts', () => {
  const media = {
    id: 1,
    title: { userPreferred: 'Test', english: 'Test', romaji: 'Test' },
    episodes: 12,
    status: 'RELEASING',
    nextAiringEpisode: { episode: 6 },
    airingSchedule: { nodes: [] },
    mediaListEntry: { progress: 3, status: 'CURRENT', score: 8 }
  }
  const card = buildLibraryCard({
    media,
    diskFiles: [
      { path: '/a/01.mkv', episode: 1, mtime: 1, size: 1, source: 'scan' },
      { path: '/a/02.mkv', episode: 2, mtime: 1, size: 1, source: 'scan' },
      { path: '/a/04.mkv', episode: 4, mtime: 1, size: 1, source: 'scan' }
    ],
    torrentEpisodes: [3],
    torrentHashes: ['abc']
  })
  assert.equal(card.watched, 3)
  assert.equal(card.onDisk, 4) // 1,2,3,4
  assert.equal(card.aired, 5)
  assert.equal(card.total, 12)
  assert.deepEqual(card.torrentHashes, ['abc'])
})

console.log('diskMapVerify')
ok('drops paths that no longer exist', () => {
  const map = {
    '/a/01.mkv': { mediaId: 1, episode: 1, mtime: 1, size: 1 },
    '/a/02.mkv': { mediaId: 1, episode: 2, mtime: 1, size: 1 }
  }
  const { removed, kept } = verifyMapEntries(map, { '/a/01.mkv': true, '/a/02.mkv': false })
  assert.deepEqual(removed, ['/a/02.mkv'])
  assert.deepEqual(Object.keys(kept), ['/a/01.mkv'])
})
ok('keeps every entry when all exist', () => {
  const map = { '/a/01.mkv': { mediaId: 1, episode: 1, mtime: 1, size: 1 } }
  const { removed, kept } = verifyMapEntries(map, { '/a/01.mkv': true })
  assert.equal(removed.length, 0)
  assert.deepEqual(kept, map)
})
ok('handles an empty map', () => {
  const { removed, kept } = verifyMapEntries({}, {})
  assert.deepEqual(removed, [])
  assert.deepEqual(kept, {})
})

if (!process.exitCode) console.log(`\n${passed} passed`)
