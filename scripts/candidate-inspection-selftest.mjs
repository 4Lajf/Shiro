import assert from 'node:assert/strict'
import { inspectCandidateManifest } from '../common/modules/seasonal/grab/candidateInspection.js'
import { seasonalWantedFileSelection } from '../common/modules/seasonal/grab/deliveryPlan.js'
import { ANIMETOSHO_CATALOG_REFERENCE_VERSION } from '../common/modules/seasonal/grab/catalogReference.js'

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

const ordinalTarget = { ...target, titles: ['Example Show 2nd Season'], rawSearchTitles: ['Example Show 2nd Season'], seasonHint: 2, anidbAid: 239 }
const ordinalItem = { title: 'Example Show Second Season [BD1080p]', infoHash: hash }
const ordinalReference = { version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
  url: `https://feed.animetosho.xyz/json?show=torrent&hash=${hash}`, status: 'fetched',
  json: JSON.stringify({ info_hash: hash, anidb_aid: 239, deleted: false }) }
const ordinalFiles = [
  'Example Show Second Season/Extras/Example Show NCOP01.mkv',
  'Example Show Second Season/Example Show Second Season_-_01_(BD1080p).mkv',
  'Example Show Second Season/Example Show Second Season_-_02_(BD1080p).mkv'
]
const ordinalInspection = await inspectCandidateManifest(ordinalItem, ordinalTarget,
  { infoHash: hash, name: ordinalItem.title, files: ordinalFiles.map(file) },
  { catalogReference: ordinalReference, fetchImpl: () => { throw new Error('Saved reference only') } })
assert.deepEqual(ordinalInspection.deliverySelectedFileIndexes, [1])
assert.equal(ordinalInspection.verification.verdict, 'verified')
for (const label of ['Second Season', '2nd Season', 'Second_Season', '2nd_Season']) {
  const names = [`Example ${label}/Example ${label}_-_01_(1080p).mkv`]
  assert.deepEqual(seasonalWantedFileSelection(names, [1], { seasonHint: 2 }).selectedFileIndexes, [0], label)
  assert.deepEqual(seasonalWantedFileSelection(names, [1], { seasonHint: 1 }).selectedFileIndexes, [], label)
}
assert.deepEqual(seasonalWantedFileSelection(['Second Wind/Second Wind - 01.mkv'], [1], { seasonHint: 1 }).selectedFileIndexes, [0])
assert.deepEqual(seasonalWantedFileSelection(['Example Second Season/Season 1/Example S01E01.mkv'], [1], { seasonHint: 2 }).selectedFileIndexes, [])
assert.deepEqual(seasonalWantedFileSelection(['Example First Season/Example - 01.mkv', 'Example Second Season/Example - 01.mkv'], [1]).selectedFileIndexes, [])
console.log('PASS ordinal season delivery: full inspection, episode delimiter, wrong season, nested ownership, literal title, ambiguous seasons')
