import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createSeasonalInspectionReferenceCache } from './seasonalInspectionCache.js'
import { inspectCandidateManifest } from '../../common/modules/seasonal/grab/candidateInspection.js'
import { seasonalRuntimeProofForCandidate, normalizeSeasonalRuntimeProof, seasonalManifestIntentFileSelection } from '../../common/modules/seasonal/grab/deliveryPlan.js'
import { verifyBenchmarkTorrentManifest } from '../../common/modules/seasonal/grab/benchmarkVerifier.js'
import { needsCatalogReference, standaloneCatalogReferenceEligible, sourceCatalogReferenceEligible } from '../../common/modules/seasonal/grab/catalogReference.js'

const hash = '0123456789abcdef0123456789abcdef01234567'
const target = { anilistId: 1, anidbAid: 42, titles: ['Arbor'], rawSearchTitles: ['Arbor'], format: 'TV', seasonHint: 1, nextEpisode: 1, episodes: 12, allowedEpisodes: [1] }
const candidate = { title: 'Arbor S01', infoHash: hash }
const manifest = { infoHash: hash, name: candidate.title, files: [{ path: 'Arbor S01/Arbor - 01.mkv', length: 100000000 }] }
const reference = { version: 'animetosho-hash-anidb-v1', status: 'fetched',
  url: `https://feed.animetosho.xyz/json?show=torrent&hash=${hash}`,
  json: JSON.stringify({ info_hash: hash, anidb_aid: 42 }) }
const proof = seasonalRuntimeProofForCandidate(target, candidate)
const inspection = await inspectCandidateManifest(candidate, target, manifest, { catalogReference: reference })
let clock = 1000
const cache = createSeasonalInspectionReferenceCache({ now: () => clock })
assert.equal(cache.get(proof, manifest), null, 'stage-supplied proof cannot populate native evidence')
assert.equal(cache.remember(proof, inspection), true)
assert.deepEqual(cache.get(proof, manifest), reference)
assert.equal(verifyBenchmarkTorrentManifest(candidate, target, manifest, {
  selectedFileIndexes: [0], catalogReference: cache.get(proof, manifest)
}).verdict, 'verified', 'native receipt survives a later source outage')
assert.notEqual(verifyBenchmarkTorrentManifest(candidate, target, manifest, {
  selectedFileIndexes: [0], catalogReference: { version: reference.version, url: reference.url, status: 'unavailable', reason: 'timeout_or_aborted' }
}).verdict, 'verified')
for (const change of [{ anilistId: 2 }, { nextEpisode: 2 }, { anidbAid: 43 }, { rawSearchTitles: ['Other'] }, { titles: ['Other'] }, { seasonHint: 2 }]) {
  assert.equal(cache.get(seasonalRuntimeProofForCandidate({ ...target, ...change }, candidate), manifest), null)
}
assert.equal(cache.get(seasonalRuntimeProofForCandidate(target, { ...candidate, infoHash: 'a'.repeat(40) }), manifest), null)
assert.equal(cache.get(proof, { ...manifest, infoHash: 'a'.repeat(40) }), null, 'raw receipt is rebound to supplied manifest on every read')
const returned = cache.get(proof, manifest)
returned.json = '{}'
assert.deepEqual(cache.get(proof, manifest), reference, 'caller cannot mutate retained receipt')
for (const invalid of [
  { ...inspection, verification: { verdict: 'ambiguous' } },
  { ...inspection, deliverySelectedFileIndexes: [] },
  { ...inspection, deliveryWholePackFallback: true },
  { ...inspection, catalogReference: { ...reference, json: JSON.stringify({ info_hash: hash, anidb_aid: 43 }) } }
]) assert.equal(cache.remember(proof, invalid), false)
clock += 5 * 60_000
assert.equal(cache.get(proof, manifest), null, 'five minute TTL is not refreshed by reads')
assert.equal(cache.remember(proof, inspection), true)
clock--
assert.equal(cache.get(proof, manifest), null, 'clock rollback cannot prolong native evidence')
clock++
for (let id = 1; id <= 17; id++) assert.equal(cache.remember(seasonalRuntimeProofForCandidate({ ...target, anilistId: id }, candidate), inspection), true)
assert.equal(cache.get(proof, manifest), null, 'oldest entry evicted beyond sixteen')
assert.ok(cache.get(seasonalRuntimeProofForCandidate({ ...target, anilistId: 17 }, candidate), manifest))
// Execute the production worker branch: a recent native receipt avoids a second
// request while still feeding the ordinary reference map consumed by file proof.
const method = readFileSync(new URL('../core/webtorrent.js', import.meta.url), 'utf8').match(/  seasonalCatalogReferences \(torrent\) \{[\s\S]*?\n  \}/)?.[0]
assert.ok(method)
let requests = 0
const Worker = new Function('normalizeStoredDeliveryIntents', 'normalizedSeasonalProofBinding',
  'normalizeSeasonalRuntimeProof', 'verifyBenchmarkTorrentManifest', 'needsCatalogReference', 'fetchCatalogReference',
  'videoRx', 'debug', 'standaloneCatalogReferenceEligible', 'fetchCatalogReferencePage', 'sourceCatalogReferenceEligible', 'seasonalManifestIntentFileSelection',
  `return class { ${method} }`)(value => value, value => value, normalizeSeasonalRuntimeProof, verifyBenchmarkTorrentManifest,
  needsCatalogReference, () => { requests++; throw new Error('unexpected second source request') }, /\.mkv$/i, () => {},
  standaloneCatalogReferenceEligible, () => {}, sourceCatalogReferenceEligible, seasonalManifestIntentFileSelection)
const worker = new Worker()
worker.seasonalProofSessionId = 'native-session'
worker._seasonalInspectionReferences = createSeasonalInspectionReferenceCache()
assert.equal(worker._seasonalInspectionReferences.remember(proof, inspection), true)
const torrent = { ...manifest, _seasonalProofSessionId: 'native-session', _seasonalProofRunId: 'stage-run',
  _seasonalDeliveryIntents: [{ targetMediaId: 1, targetEpisode: 1, wantedEpisodes: [1], runtimeProof: proof,
    _seasonalProofBinding: { sessionId: 'native-session', runId: 'stage-run' } }] }
const reused = worker.seasonalCatalogReferences(torrent)
assert.equal(reused.pending, false)
assert.deepEqual(reused.references.get('1:1'), reference)
assert.equal(requests, 0)
console.log('seasonal inspection reference cache regressions passed')
