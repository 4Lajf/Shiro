import assert from 'node:assert/strict'
import { seasonalManifestTargetFileMappings, seasonalRuntimeProofForCandidate } from '../common/modules/seasonal/grab/deliveryPlan.js'
import { verifySeasonalRuntimeFileMapping } from '../common/modules/seasonal/grab/benchmarkVerifier.js'

const catalog = (hash, aid, { eid, path, length } = {}) => ({
  version: 'animetosho-hash-anidb-v1',
  url: `https://feed.animetosho.net/json?show=torrent&hash=${hash}`,
  status: 'fetched',
  json: JSON.stringify({ info_hash: hash, anidb_aid: aid,
    ...(eid ? { anidb_eid: eid, files: [{ filename: path, size: length }] } : {}) })
})

function mapping (target, candidate, manifest, receipt, selectedFileIndexes = [0]) {
  const intent = { targetMediaId: target.anilistId, targetEpisode: target.nextEpisode,
    wantedEpisodes: [target.nextEpisode], extrasTarget: ['OVA', 'SPECIAL'].includes(target.format),
    runtimeProof: seasonalRuntimeProofForCandidate(target, candidate) }
  return seasonalManifestTargetFileMappings(manifest, [intent], { selectedFileIndexes,
    catalogReferences: new Map([[`${target.anilistId}:${target.nextEpisode}`, receipt]]) })
}
const mapped = result => result.mappings.map(({ fileIndex }) => fileIndex)

const movieHash = '1'.repeat(40)
const movieTarget = { anilistId: 136149, idMal: 49303, anidbAid: 16408, format: 'MOVIE',
  nextEpisode: 1, episodes: 1, latestAired: 1, year: 2023,
  titles: ['Alice to Therese no Maboroshi Koujou', 'Maboroshi'],
  rawSearchTitles: ['Alice to Therese no Maboroshi Koujou', 'Maboroshi'] }
const movieName = '[CameEsp] Maboroshi [1080p][ESP-ENG][mkv].mkv'
const movieCandidate = { title: movieName, infoHash: movieHash }
const movieManifest = { infoHash: movieHash, name: movieName, files: [{ path: movieName, length: 4671787551 }] }
const movieCatalog = catalog(movieHash, 16408)
assert.deepEqual(mapped(mapping(movieTarget, movieCandidate, movieManifest, movieCatalog)), [0],
  'worker keeps the real manifest name and proves the sole film')
for (const [label, badManifest, badCatalog] of [
  ['wrong torrent hash', { ...movieManifest, infoHash: '2'.repeat(40) }, movieCatalog],
  ['wrong manifest name', { ...movieManifest, name: 'Unrelated Work.mkv' }, movieCatalog],
  ['wrong catalog work', movieManifest, catalog(movieHash, 16409)]
]) {
  assert.deepEqual(mapped(mapping(movieTarget, movieCandidate, badManifest, badCatalog)), [], label)
}
assert.deepEqual(mapped(mapping(movieTarget, movieCandidate, movieManifest, movieCatalog, [])), [],
  'worker cannot map an unselected film')

const ovaHash = '3'.repeat(40)
const ovaTarget = { anilistId: 1270, idMal: 1270, anidbAid: 578, format: 'OVA',
  nextEpisode: 1, episodes: 1, latestAired: 1, year: 1987,
  titles: ['Black Magic M-66'], rawSearchTitles: ['Black Magic M-66'] }
const ovaCandidate = { title: 'Black Magic M-66', infoHash: ovaHash }
const ovaPath = 'Black Magic M-66/Black Magic M-66 [DVD x264 768x576 AC3] [km].mkv'
const ovaManifest = { infoHash: ovaHash, name: 'Black Magic M-66', files: [{ path: ovaPath, length: 1440370145 }] }
const ovaCatalog = catalog(ovaHash, 578)
assert.deepEqual(mapped(mapping(ovaTarget, ovaCandidate, ovaManifest, ovaCatalog)), [0],
  'M-66 is part of the proven work title, not episode 66')
assert.deepEqual(mapped(mapping(ovaTarget, ovaCandidate,
  { ...ovaManifest, files: [{ ...ovaManifest.files[0], path: ovaPath.replace(' [DVD', ' - 02 [DVD') }] }, ovaCatalog)), [],
  'a real episode 2 is not the unnumbered standalone OVA')
assert.deepEqual(mapped(mapping(ovaTarget, ovaCandidate, ovaManifest, catalog(ovaHash, 579))), [],
  'an identical OVA filename cannot borrow another catalog work')
assert.deepEqual(mapped(mapping(ovaTarget, ovaCandidate,
  { ...ovaManifest, files: [...ovaManifest.files, { path: 'Black Magic M-66/Second.mkv', length: 1000 }] }, ovaCatalog)), [],
  'a multi-video OVA cannot use the unnumbered standalone exception')

const specialHash = '4'.repeat(40)
const specialPath = '[SubsPlease] Sorairo Utility - OVA (1080p) [89458368].mkv'
const specialTarget = { anilistId: 140700, idMal: 50209, anidbAid: 16935, anidbEid: 250587,
  format: 'SPECIAL', nextEpisode: 1, episodes: 1, latestAired: 1, year: 2021,
  titles: ['Sora-iro Utility', 'Sorairo Utility OVA'],
  rawSearchTitles: ['Sora-iro Utility', 'Sorairo Utility OVA'],
  relatedTitles: [{ id: 174596, relationType: 'ALTERNATIVE', format: 'TV',
    titles: ['Sora-iro Utility (TV)'], year: 2025 }] }
const specialCandidate = { title: specialPath, infoHash: specialHash }
const specialManifest = { infoHash: specialHash, name: specialPath,
  files: [{ path: specialPath, length: 890170678 }] }
const specialCatalog = catalog(specialHash, 16935, { eid: 250587, path: specialPath, length: 890170678 })
assert.deepEqual(mapped(mapping(specialTarget, specialCandidate, specialManifest, specialCatalog)), [0],
  'a special maps only with exact catalog EID, path and length')
assert.equal(verifySeasonalRuntimeFileMapping(specialCandidate, specialTarget, specialManifest, 0,
  { catalogReference: specialCatalog }).verdict, 'verified')
for (const [label, badCatalog] of [
  ['wrong special EID', catalog(specialHash, 16935, { eid: 250588, path: specialPath, length: 890170678 })],
  ['wrong special path', catalog(specialHash, 16935, { eid: 250587, path: 'Sibling OVA.mkv', length: 890170678 })],
  ['wrong special length', catalog(specialHash, 16935, { eid: 250587, path: specialPath, length: 890170679 })],
  ['sibling work', catalog(specialHash, 16936, { eid: 250587, path: specialPath, length: 890170678 })],
  ['missing EID', catalog(specialHash, 16935)]
]) assert.deepEqual(mapped(mapping(specialTarget, specialCandidate, specialManifest, badCatalog)), [], label)

console.log('Runtime mapping catalog regressions passed: actual manifest identity, numeric work title, exact special EID and adversarial controls')
