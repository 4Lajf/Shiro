import assert from 'node:assert/strict'
import { inspectCandidateManifest } from '../common/modules/seasonal/grab/candidateInspection.js'

const hash = 'a'.repeat(40)
const target = { anilistId: 1, titles: ['Example Show'], rawSearchTitles: ['Example Show'],
  format: 'TV', nextEpisode: 1, allowedEpisodes: [1], seasonHint: 1, episodes: 12 }
const item = { title: 'Example Show S01-S02 01-24', infoHash: hash }
const file = path => ({ path, length: 1000 })
const inspect = (files, extra = {}) => inspectCandidateManifest(item, target,
  { infoHash: hash, name: item.title, files: files.map(file), ...extra },
  { fetchImpl: () => { throw new Error('Literal file identity must not need a catalog request') } })

const pack = await inspect(['Example Show S01/Example Show S01E01.mkv',
  'Example Show S02/Example Show S02E01.mkv', 'Example Show S01/Example Show S01E02.mkv'])
assert.equal(pack.verification.verdict, 'verified')
assert.deepEqual(pack.deliverySelectedFileIndexes, [0])
assert.equal(pack.deliveryWholePackFallback, false)

for (const files of [
  ['Example Show S02/Example Show S02E01.mkv'],
  ['Example Show S01/Example Show S01E02.mkv'],
  ['Unrelated Work S01/Unrelated Work S01E01.mkv'],
  ['OVA/Example Show OVA 01.mkv']
]) {
  const result = await inspect(files)
  assert.notEqual(result.verification.verdict, 'verified', files.join(', '))
}
const unsafe = await inspect(['Example Show S01/Example Show S01E01.mkv', 'install.bat'])
assert.equal(unsafe.verification.torrentSafety.verdict, 'rejected')
const swapped = await inspect(['Example Show S01/Example Show S01E01.mkv'], { infoHash: 'b'.repeat(40) })
assert.equal(swapped.verification.verdict, 'contradicted')
console.log('PASS shared candidate inspection: season pack subset, missing episode, other work, OVA, unsafe files, swapped hash')
