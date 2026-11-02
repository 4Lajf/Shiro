import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { fetchCatalogReferencePage } from '../../../../client/lib/catalogReferenceFetch.js'
import { CATALOG_REFERENCE_VERSION, CATALOG_REFERENCE_MAX_BYTES, fetchCatalogReference,
  ANIMETOSHO_CATALOG_REFERENCE_TIMEOUT_MS, ANIMETOSHO_CATALOG_REFERENCE_VERSION, readCatalogReference, needsCatalogReference,
  standaloneCatalogReferenceEligible, sourceCatalogReferenceEligible, catalogReferenceTarget,
  enrichBaseSeriesMapping, needsPrequelBaseMapping, readPrequelBaseMapping } from './catalogReference.js'
import { verifyBenchmarkTorrentManifest, verifySeasonalRuntimeFileMapping } from './benchmarkVerifier.js'
import { seasonalManifestDeliverySelection, seasonalRuntimeProofForCandidate,
  normalizeSeasonalRuntimeProof, seasonalManifestTargetFileMappings, seasonalManifestIntentFileSelection } from './deliveryPlan.js'

const hash = 'a'.repeat(40)
const candidate = { title: '[MTBB] Your Name. (Dual Audio) (BD 1080p) | Kimi no Na wa. (v2)',
  infoHash: hash, guid: 'https://nyaa.si/view/1426521' }
const target = { anilistId: 21519, idMal: 32281, nextEpisode: 1, episodes: 1, latestAired: 1,
  format: 'MOVIE', year: 2016, titles: ['Kimi no Na wa.', 'Your Name.'], rawSearchTitles: ['Kimi no Na wa.', 'Your Name.'],
  aliasOwners: ['kiminonawa', 'yourname'].map(base => ({ key: `${base}|1|1`, id: 97962, episodes: 1, year: 2016, format: 'SPECIAL', spellings: ['0'] })),
  relatedTitles: [{ id: 97962,
    titles: ['Suntory Minami Alps no Tennen Mizu', 'Kimi no Na wa.', 'Your Name.'] }] }
const manifest = { infoHash: hash, name: '[MTBB] Kimi no Na wa. (2016) v2 [97681524].mkv', files: [
  { path: '[MTBB] Kimi no Na wa. (2016) v2 [97681524].mkv', length: 4506431742 }
] }
const html = (id = 32281) => `<div>Info hash:</div><div><kbd>${hash}</kbd></div>
<a href="/download/1426521.torrent">Download Torrent</a>
<div markdown-text id="torrent-description">[Kimi no Na wa.](https://myanimelist.net/anime/${id}/Kimi_no_Na_wa)&#10;Release notes</div>`
const receipt = (body = html()) => ({ version: CATALOG_REFERENCE_VERSION, url: candidate.guid,
  status: 'fetched', html: body, sha256: createHash('sha256').update(body).digest('hex') })
const reference = receipt()
const tvTarget = { ...target, format: 'TV', anidbAid: 239 }
const collection = { ...candidate, title: 'Boundary Show (Season 1+2+OVA)' }
const collectionTarget = { ...tvTarget, relatedTitles: [{ id: 42, format: 'TV', relationType: 'PREQUEL' }] }
const mismatch = { version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
  url: `https://feed.animetosho.net/json?show=torrent&hash=${hash}`, status: 'fetched',
  json: JSON.stringify({ info_hash: hash, anidb_aid: 238 }) }
let mappingRequests = 0
const mappingFetch = async (url, init) => {
  mappingRequests++
  assert.equal(url, 'https://api.ani.zip/mappings?anilist_id=42')
  assert.equal(init.redirect, 'error')
  const response = new Response(JSON.stringify({ mappings: { anilist_id: 42, anidb_id: 238 } }))
  Object.defineProperty(response, 'url', { value: url })
  return response
}
// A later season's AniTosho row may name its TV prequel's AID (its own torrent, or a pack `Show (Season 1+2+OVA)`). Only a TV sequel
// with exactly one TV prequel asks for that prequel's ani.zip mapping, whatever its season fact: its file's own name decides.
const sequelTarget = { ...collectionTarget, seasonHint: 2 }
const enriched = await enrichBaseSeriesMapping(mismatch, collection, sequelTarget, manifest, { fetchImpl: mappingFetch })
assert.equal(mappingRequests, 1)
assert.equal(readCatalogReference(enriched, collection, sequelTarget, manifest).status, 'mismatch')
assert.deepEqual(readPrequelBaseMapping(enriched, collection, sequelTarget, manifest),
  { status: 'matched', baseAnilistId: 42, baseAnidbAid: 238 })
assert.equal(await enrichBaseSeriesMapping(enriched, collection, sequelTarget, manifest, { fetchImpl: mappingFetch }), enriched)
for (const [item, changedTarget, changedManifest, reference] of [
  [collection, { ...sequelTarget, format: 'MUSIC' }, manifest, mismatch],
  [collection, { ...sequelTarget, relatedTitles: [] }, manifest, mismatch],
  [collection, { ...sequelTarget, relatedTitles: [...sequelTarget.relatedTitles, { id: 43, format: 'TV', relationType: 'PREQUEL' }] }, manifest, mismatch],
  [collection, { ...sequelTarget, relatedTitles: [{ id: 42, format: 'TV', relationType: 'SEQUEL' }] }, manifest, mismatch],
  [collection, sequelTarget, { ...manifest, infoHash: 'b'.repeat(40) }, mismatch],
  [collection, sequelTarget, manifest, { ...mismatch, json: JSON.stringify({ info_hash: hash, anidb_aid: 239 }) }]
]) {
  assert.equal(needsPrequelBaseMapping(reference, item, changedTarget, changedManifest), false)
  await enrichBaseSeriesMapping(reference, item, changedTarget, changedManifest, { fetchImpl: mappingFetch })
}
assert.equal(mappingRequests, 1, 'Normal, unrelated and ambiguous relation flows do not add requests')
for (const url of ['https://api.ani.zip.evil.test/mappings?anilist_id=42',
  'https://api.ani.zip/mappings?anilist_id=42&extra=1', 'https://api.ani.zip/mappings?anilist_id=0',
  'https://api.ani.zip/mappings?anilist_id=999999999999999999999']) {
  await assert.rejects(fetchCatalogReferencePage(url), /Invalid catalog reference URL/)
}
const stoppedMapping = new AbortController()
stoppedMapping.abort()
await assert.rejects(fetchCatalogReferencePage('https://api.ani.zip/mappings?anilist_id=42',
  { signal: stoppedMapping.signal }), /abort/i)
for (const changed of [
  { ...enriched.baseSeriesMapping, url: 'https://api.ani.zip.evil.test/mappings?anilist_id=42' },
  { ...enriched.baseSeriesMapping, json: '{' },
  { ...enriched.baseSeriesMapping, json: JSON.stringify({ mappings: { anilist_id: 43, anidb_id: 238 } }) },
  { ...enriched.baseSeriesMapping, json: JSON.stringify({ mappings: { anilist_id: 42, anidb_id: '238' } }) }
]) assert.equal(readPrequelBaseMapping({ ...enriched, baseSeriesMapping: changed }, collection, sequelTarget, manifest).status, 'invalid')

// Exercise the independent report envelope validator with raw-body digest tampering.
const reportSource = readFileSync(new URL('../../../../scripts/seasonal-benchmark-report.mjs', import.meta.url), 'utf8')
const reportMethod = reportSource.match(/function validBaseSeriesMappingReceipt \([\s\S]*?\n\}/)?.[0]
assert.ok(reportMethod)
const reportValidate = new Function('isRecord', 'exactObjectKeys', 'sha256', 'ANIMETOSHO_CATALOG_REFERENCE_MAX_BYTES', 'readPrequelBaseMapping',
  `${reportMethod}; return validBaseSeriesMappingReceipt`)(v => !!v && typeof v === 'object' && !Array.isArray(v),
  (v, keys) => Object.keys(v).sort().join() === [...keys].sort().join(), v => createHash('sha256').update(v).digest('hex'), 1024 * 1024, readPrequelBaseMapping)
assert.equal(reportValidate(enriched, collection, sequelTarget, manifest), true)
const unrelatedMappingJson = JSON.stringify({ mappings: { anilist_id: 42, anidb_id: 999 } })
const unrelatedMapping = { ...enriched, baseSeriesMapping: { ...enriched.baseSeriesMapping, json: unrelatedMappingJson,
  sha256: createHash('sha256').update(unrelatedMappingJson).digest('hex') } }
assert.equal(readPrequelBaseMapping(unrelatedMapping, collection, sequelTarget, manifest).status, 'mismatch')
assert.equal(reportValidate(unrelatedMapping, collection, sequelTarget, manifest), true, 'A valid but contrary mapping stays auditable negative evidence')
assert.equal(reportValidate({ ...enriched, baseSeriesMapping: { ...enriched.baseSeriesMapping, sha256: '0'.repeat(64) } }, collection, sequelTarget, manifest), false)
assert.equal(reportValidate({ ...enriched, baseSeriesMapping: { ...enriched.baseSeriesMapping, unexpected: true } }, collection, sequelTarget, manifest), false)
assert.equal(reportValidate(enriched, collection, { ...collectionTarget, relatedTitles: [] }, manifest), false, 'a receipt no eligible target asked for')
for (const changedTarget of [collectionTarget, { ...sequelTarget, seasonHint: 1 }]) {
  assert.equal(needsPrequelBaseMapping(mismatch, candidate, changedTarget, manifest), true, 'a sole-TV-prequel sequel whatever its season fact')
}
assert.equal(needsPrequelBaseMapping(mismatch, candidate, sequelTarget, manifest), true)
// An ONA base is a serial base too: an ONA sequel of a sole ONA prequel, an OVA of a sole ONA parent.
for (const changedTarget of [{ ...sequelTarget, format: 'ONA', relatedTitles: sequelTarget.relatedTitles.map((relation) => ({ ...relation, format: 'ONA' })) },
  { ...sequelTarget, format: 'OVA', relatedTitles: [{ id: 42, format: 'ONA', relationType: 'PARENT' }] }]) {
  assert.equal(needsPrequelBaseMapping(mismatch, candidate, changedTarget, manifest), true, `${changedTarget.format} of an ONA base`)
}
const prequelEnriched = await enrichBaseSeriesMapping(mismatch, candidate, sequelTarget, manifest, { fetchImpl: mappingFetch })
assert.equal(mappingRequests, 2)
assert.deepEqual(readPrequelBaseMapping(prequelEnriched, candidate, sequelTarget, manifest),
  { status: 'matched', baseAnilistId: 42, baseAnidbAid: 238 })
assert.equal(reportValidate(prequelEnriched, candidate, sequelTarget, manifest), true, 'report accepts the prequel receipt')
assert.equal(reportValidate({ ...prequelEnriched, baseSeriesMapping: { ...prequelEnriched.baseSeriesMapping, sha256: '0'.repeat(64) } },
  candidate, sequelTarget, manifest), false)
for (const [label, item, changedTarget, reference] of [
  ['two TV prequels', candidate, { ...sequelTarget, relatedTitles: [...sequelTarget.relatedTitles, { id: 43, format: 'TV', relationType: 'PREQUEL' }] }, mismatch],
  ['movie prequel', candidate, { ...sequelTarget, relatedTitles: [{ id: 42, format: 'MOVIE', relationType: 'PREQUEL' }] }, mismatch],
  ['OVA of two TV parents', candidate, { ...sequelTarget, format: 'OVA', relatedTitles: [{ id: 42, format: 'TV', relationType: 'PARENT' },
    { id: 43, format: 'TV', relationType: 'PARENT' }] }, mismatch],
  ['matched row', candidate, sequelTarget, { ...mismatch, json: JSON.stringify({ info_hash: hash, anidb_aid: 239 }) }],
  ['unassigned row', candidate, sequelTarget, { ...mismatch, json: JSON.stringify({ info_hash: hash, anidb_aid: null }) }]
]) {
  assert.equal(needsPrequelBaseMapping(reference, item, changedTarget, manifest), false, label)
  assert.equal(readPrequelBaseMapping({ ...reference, baseSeriesMapping: prequelEnriched.baseSeriesMapping }, item, changedTarget, manifest), null, label)
  await enrichBaseSeriesMapping(reference, item, changedTarget, manifest, { fetchImpl: mappingFetch })
}
assert.equal(mappingRequests, 2, 'Ineligible prequel flows do not add requests')
// An extra's (a film's) row naming its one TV parent's AID, else its sole TV prequel's, asks for that work's mapping too.
for (const relationType of ['PARENT', 'PREQUEL']) {
  const extraTarget = { ...collectionTarget, format: 'OVA', relatedTitles: [{ id: 42, format: 'TV', relationType }] }
  assert.equal(needsPrequelBaseMapping(mismatch, candidate, extraTarget, manifest), true, relationType)
  assert.deepEqual(readPrequelBaseMapping(prequelEnriched, candidate, extraTarget, manifest), { status: 'matched', baseAnilistId: 42, baseAnidbAid: 238 })
}
for (const changed of [
  { ...prequelEnriched.baseSeriesMapping, url: 'https://api.ani.zip/mappings?anilist_id=43' },
  { ...prequelEnriched.baseSeriesMapping, json: JSON.stringify({ mappings: { anilist_id: 43, anidb_id: 238 } }) },
  { ...prequelEnriched.baseSeriesMapping, version: 'other' }
]) assert.equal(readPrequelBaseMapping({ ...prequelEnriched, baseSeriesMapping: changed }, candidate, sequelTarget, manifest).status, 'invalid')
assert.equal(readPrequelBaseMapping({ ...prequelEnriched, baseSeriesMapping: { ...prequelEnriched.baseSeriesMapping,
  json: JSON.stringify({ mappings: { anilist_id: 42, anidb_id: 999 } }) } }, candidate, sequelTarget, manifest).status, 'mismatch')
for (const format of ['ONA', 'OVA']) {
  const episodicTarget = { ...tvTarget, format }
  const sourceReceipt = { version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
    url: `https://feed.animetosho.net/json?show=torrent&hash=${hash}`, status: 'fetched',
    json: JSON.stringify({ info_hash: hash, anidb_aid: 239 }) }
  assert.equal(sourceCatalogReferenceEligible(candidate, episodicTarget, manifest), true)
  assert.equal(needsCatalogReference(candidate, episodicTarget, manifest,
    { verdict: 'ambiguous', conflicts: [] }), true)
  assert.equal(needsCatalogReference(candidate, episodicTarget, manifest,
    { verdict: 'contradicted', conflicts: ['wrong_episode'] }), false)
  assert.equal(readCatalogReference(sourceReceipt, candidate, episodicTarget, manifest).status, 'matched')
  // Receipts recorded before the .xyz -> .net move stay valid; other hosts do not.
  const legacyReceipt = { ...sourceReceipt, url: sourceReceipt.url.replace('feed.animetosho.net', 'feed.animetosho.xyz') }
  assert.equal(readCatalogReference(legacyReceipt, candidate, episodicTarget, manifest).status, 'matched')
  assert.equal(readCatalogReference({ ...sourceReceipt, url: sourceReceipt.url.replace('feed.animetosho.net', 'feed.animetosho.org') },
    candidate, episodicTarget, manifest).status, 'invalid')
  for (const path of ['../Kimi no Na wa. - 01.mkv', 'Kimi no Na wa. - 02.mkv',
    'Kimi no Na wa. NCOP.mkv', 'Unrelated Work - 01.mkv']) {
    const altered = { ...manifest, files: [{ ...manifest.files[0], path }] }
    assert.notEqual(verifyBenchmarkTorrentManifest(candidate, episodicTarget, altered,
      { selectedFileIndexes: [0], catalogReference: sourceReceipt }).verdict, 'verified', `${format}: ${path}`)
  }
  assert.deepEqual(catalogReferenceTarget(sourceReceipt, candidate, episodicTarget, manifest).target.aliasOwners, [])
  for (const invalid of [
    { ...sourceReceipt, url: sourceReceipt.url.replace('animetosho.net', 'evil.test') },
    { ...sourceReceipt, json: JSON.stringify({ info_hash: 'b'.repeat(40), anidb_aid: 239 }) },
    { ...sourceReceipt, json: JSON.stringify({ info_hash: hash, anidb_aid: '239' }) },
    { ...sourceReceipt, json: JSON.stringify({ info_hash: hash, anidb_aid: 239, deleted: true }) }
  ]) {
    assert.equal(readCatalogReference(invalid, candidate, episodicTarget, manifest).status, 'invalid')
    assert.equal(catalogReferenceTarget(invalid, candidate, episodicTarget, manifest).target, episodicTarget)
  }
  const wrongWork = { ...sourceReceipt, json: JSON.stringify({ info_hash: hash, anidb_aid: 240 }) }
  assert.equal(readCatalogReference(wrongWork, candidate, episodicTarget, manifest).status, 'mismatch')
  assert.equal(catalogReferenceTarget(wrongWork, candidate, episodicTarget, manifest).target, episodicTarget)
  // An AniDB id the target learned from AnimeTosho's own title search (`anidbAidLearned`) reads as before, marked `learned`. An extra
  // AniDB keeps among its parent's specials learns the parent's id, which files the parent's releases too: the verifier reads such a
  // row as none for a selected video bearing its PARENT's name with no extra's mark (`[Commie] Ghost in the Shell Arise - 01v2` for
  // the ARISE shorts), and as before for a file marking the extra, a name no parent's title starts with, or an id ani.zip mapped.
  const learned = { ...episodicTarget, anidbAidLearned: true }
  assert.equal(readCatalogReference(sourceReceipt, candidate, learned, manifest).status, 'matched')
  assert.equal(readCatalogReference(sourceReceipt, candidate, learned, manifest).learned, true)
  assert.equal(readCatalogReference(sourceReceipt, candidate, episodicTarget, manifest).learned, undefined)
  assert.equal(readCatalogReference(wrongWork, candidate, learned, manifest).status, 'mismatch')
  const parented = (extra) => ({ ...extra, relatedTitles: [{ id: 5, relationType: 'PARENT', format: 'MOVIE', titles: ['Kimi no Na wa. (Film)'] }] })
  const proofOf = (extra, path = manifest.files[0].path) => verifyBenchmarkTorrentManifest(candidate, extra,
    { ...manifest, files: [{ ...manifest.files[0], path }] }, { selectedFileIndexes: [0], catalogReference: sourceReceipt }).catalogReference
  assert.equal(proofOf(parented(learned)), undefined, `${format}: a learned id's row for a file bearing the parent's name`)
  assert.equal(proofOf(parented(learned), '[MTBB] Kimi no Na wa. - OVA [97681524].mkv')?.status, 'matched', `${format}: a marked extra`)
  assert.equal(proofOf(learned)?.status, 'matched', `${format}: no parent`)
  assert.equal(proofOf(parented(episodicTarget))?.status, 'matched', `${format}: an id ani.zip mapped`)
  assert.equal(proofOf({ ...parented(learned), relatedTitles: [{ ...parented(learned).relatedTitles[0], relationType: 'SEQUEL' }] })?.status,
    'matched', `${format}: a sequel's name`)
  assert.equal(sourceCatalogReferenceEligible(candidate, episodicTarget, { ...manifest, infoHash: 'b'.repeat(40) }), false)
  const fetchedSource = await fetchCatalogReference(candidate, { target: episodicTarget, fetchImpl: async (url, init) => {
    assert.equal(url, sourceReceipt.url)
    assert.equal(init.redirect, 'error')
    const response = new Response(sourceReceipt.json)
    Object.defineProperty(response, 'url', { value: url })
    return response
  } })
  assert.equal(readCatalogReference(fetchedSource, candidate, episodicTarget, manifest).status, 'matched')
}
for (const format of ['MOVIE', 'SPECIAL']) {
  assert.equal(sourceCatalogReferenceEligible(candidate, { ...tvTarget, format }, manifest), true)
}
for (const format of ['MUSIC', 'UNKNOWN', undefined]) {
  assert.equal(sourceCatalogReferenceEligible(candidate, { ...tvTarget, format }, manifest), false)
}
// A catalog episode ID is usable only for the identical raw torrent video.
const eidHash = 'e'.repeat(40)
const firstSeasonHash = 'f'.repeat(40)
const firstSeasonPath = '[Group] Boku no Kanojo ga Majimesugiru Sho-bitch na Ken - 01 [1080p].mkv'
const firstSeasonCandidate = { title: firstSeasonPath, infoHash: firstSeasonHash }
const firstSeasonTarget = { anilistId: 123, format: 'TV', seasonHint: 1, nextEpisode: 1,
  episodes: 10, latestAired: 10, anidbAid: 456, anidbEid: 789,
  titles: ['My Girlfriend Is Shobitch', 'Boku no Kanojo ga Majime Sugiru Shoujo Bitch na Ken'],
  rawSearchTitles: ['My Girlfriend Is Shobitch', 'Boku no Kanojo ga Majime Sugiru Shoujo Bitch na Ken'],
  relatedTitles: [{ id: 124, format: 'OVA', relationType: 'SIDE_STORY',
    titles: ['Boku no Kanojo ga Majime Sugiru Shoujo Bitch na Ken OVA', 'My Girlfriend is Shobitch OVA'] }] }
const firstSeasonManifest = { infoHash: firstSeasonHash, name: firstSeasonPath,
  files: [{ path: firstSeasonPath, length: 700_000_000 }] }
const firstSeasonReceipt = row => ({ version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
  url: `https://feed.animetosho.net/json?show=torrent&hash=${firstSeasonHash}`,
  status: 'fetched', json: JSON.stringify(row) })
const firstSeasonRow = { info_hash: firstSeasonHash, anidb_aid: 456, anidb_eid: 789,
  files: [{ filename: firstSeasonPath, size: 700_000_000 }] }
const firstSeasonProof = row => verifyBenchmarkTorrentManifest(firstSeasonCandidate, firstSeasonTarget,
  firstSeasonManifest, { selectedFileIndexes: [0], catalogReference: firstSeasonReceipt(row) })
assert.equal(firstSeasonProof(firstSeasonRow).verdict, 'verified')
for (const altered of [
  { ...firstSeasonRow, anidb_aid: 457 },
  { ...firstSeasonRow, anidb_eid: 790 },
  { ...firstSeasonRow, files: [{ filename: firstSeasonPath, size: 699_999_999 }] }
]) assert.notEqual(firstSeasonProof(altered).verdict, 'verified')
assert.notEqual(verifyBenchmarkTorrentManifest(firstSeasonCandidate,
  { ...firstSeasonTarget, seasonHint: 2 }, firstSeasonManifest,
  { selectedFileIndexes: [0], catalogReference: firstSeasonReceipt(firstSeasonRow) }).verdict, 'verified')
assert.notEqual(verifyBenchmarkTorrentManifest(firstSeasonCandidate,
  { ...firstSeasonTarget, mappedEpisode: 2, allowedEpisodes: [2] }, firstSeasonManifest,
  { selectedFileIndexes: [0], catalogReference: firstSeasonReceipt(firstSeasonRow) }).verdict, 'verified')
const eidPath = '[Group] Example OAD.mkv'
const eidCandidate = { title: eidPath, infoHash: eidHash }
const eidTarget = { format: 'OVA', anidbAid: 12079, anidbEid: 176864 }
const eidManifest = { infoHash: eidHash, files: [{ path: eidPath, length: 309496266 }] }
const eidRow = { info_hash: eidHash, anidb_aid: 12079, anidb_eid: 176864,
  files: [{ filename: eidPath, size: 309496266 }] }
const eidReceipt = row => ({ version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
  url: `https://feed.animetosho.net/json?show=torrent&hash=${eidHash}`,
  status: 'fetched', json: JSON.stringify(row) })
const readEid = (row = eidRow, changedTarget = eidTarget, changedManifest = eidManifest) =>
  readCatalogReference(eidReceipt(row), eidCandidate, changedTarget, changedManifest)
assert.deepEqual(readEid().episodeProof, { status: 'matched', anidbEid: 176864,
  fileIndex: 0, filePath: eidPath, fileLength: 309496266 })
assert.equal(readEid({ ...eidRow, files: [{ filename: eidPath }] }).episodeProof.status, 'matched',
  'An omitted catalog size may still bind an exact sole file path')
assert.equal(readEid({ ...eidRow, anidb_eid: 176865 }).episodeProof.status, 'mismatch')
assert.equal(readEid({ ...eidRow, anidb_eid: 176865,
  files: [{ filename: eidPath }, { filename: 'Other.mkv' }] }).episodeProof.status, 'unavailable',
'A top-level EID on a pack is not contrary evidence for the selected file')
assert.equal(readEid({ ...eidRow, anidb_eid: 176865,
  files: [{ filename: eidPath, size: 1 }] }).episodeProof.status, 'unavailable')
assert.equal(readEid({ ...eidRow, anidb_eid: null }).episodeProof.status, 'unavailable')
assert.equal(readEid(eidRow, { ...eidTarget, anidbEid: 176865 }).episodeProof.status, 'mismatch')
assert.equal(readEid(eidRow, { ...eidTarget, anidbEid: null }).episodeProof, undefined)
assert.equal(readEid({ ...eidRow, anidb_aid: 12080 }).episodeProof, undefined)
assert.equal(readEid({ ...eidRow, info_hash: 'f'.repeat(40) }).status, 'invalid')
for (const changedRow of [
  { ...eidRow, files: [{ filename: 'Other OAD.mkv', size: 309496266 }] },
  { ...eidRow, files: [{ filename: eidPath, size: 309496265 }] },
  { ...eidRow, files: [{ filename: eidPath, size: '309496266' }] },
  { ...eidRow, files: [{ filename: eidPath }, { filename: 'Other.mkv' }] },
  { ...eidRow, files: [{ filename: '../' + eidPath, size: 309496266 }] },
  { ...eidRow, files: [{ filename: 'Example.nfo', size: 309496266 }] }
]) assert.equal(readEid(changedRow).episodeProof.status, 'unavailable')
for (const changedManifest of [
  { ...eidManifest, files: [...eidManifest.files, { path: 'Other.mkv', length: 1 }] },
  { ...eidManifest, files: [{ path: eidPath, length: 309496265 }] },
  { ...eidManifest, files: [{ path: 'Other OAD.mkv', length: 309496266 }] }
]) assert.equal(readEid(eidRow, eidTarget, changedManifest).episodeProof.status, 'unavailable')
// An unnumbered, single-file OVA can be delivered when the exact torrent hash
// has native-work ownership and the existing file oracle verifies its literal name.
const ovaHash = 'b'.repeat(40)
const ovaTarget = { anilistId: 3889, idMal: 3889, anidbAid: 1234, format: 'OVA',
  nextEpisode: 1, episodes: 1, latestAired: 1,
  titles: ['Junk Boy'], rawSearchTitles: ['Junk Boy'] }
const ovaTitle = '[Orphan] Junk Boy (LD) [C8EDEDAA].mkv'
const ovaManifest = { infoHash: ovaHash, name: ovaTitle,
  files: [{ path: ovaTitle, length: 1805409767 }] }
const ovaReceipt = { version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
  url: `https://feed.animetosho.net/json?show=torrent&hash=${ovaHash}`,
  status: 'fetched', json: JSON.stringify({ info_hash: ovaHash, anidb_aid: 1234 }) }
const ovaSelect = (changedTarget = ovaTarget, changedManifest = ovaManifest,
  changedReceipt = ovaReceipt) => seasonalManifestDeliverySelection(changedTarget, ovaTitle, changedManifest,
  { catalogReference: changedReceipt })
assert.deepEqual(ovaSelect().selectedFileIndexes, [0])
assert.equal(verifyBenchmarkTorrentManifest({ title: ovaTitle, infoHash: ovaHash }, ovaTarget,
  ovaManifest, { ...ovaSelect(), catalogReference: ovaReceipt }).verdict, 'verified')
// Unbound, an OVA's bare name without its format word proves it once no work answers to the name but the OVA (round 28: the
// shipped shared-name index reaches a homonym or a series two hops away off the list). Its format word on the line proves it
// too; another work answering to the name keeps it unproven either way.
assert.deepEqual(ovaSelect(ovaTarget, ovaManifest, null).selectedFileIndexes, [0])
assert.deepEqual(ovaSelect({ ...ovaTarget, aliasOwners: [{ key: 'junkboy|1|1', id: 3890, episodes: 1, year: 1987, format: 'OVA', spellings: ['0'] }] },
  ovaManifest, null).selectedFileIndexes, [])
{
  const marked = '[Orphan] Junk Boy OVA (LD) [C8EDEDAA].mkv'
  const markedManifest = { infoHash: ovaHash, name: marked, files: [{ path: marked, length: 1805409767 }] }
  assert.deepEqual(seasonalManifestDeliverySelection(ovaTarget, marked, markedManifest, { catalogReference: null }).selectedFileIndexes, [0])
  const owned = { ...ovaTarget, aliasOwners: [{ key: 'junkboy|1|1', id: 3890, episodes: 1, year: 1987, format: 'OVA', spellings: ['0'] }] }
  assert.equal(verifyBenchmarkTorrentManifest({ title: marked, infoHash: ovaHash }, owned, markedManifest, { selectedFileIndexes: [0] }).verdict, 'ambiguous')
}
assert.deepEqual(ovaSelect(ovaTarget, ovaManifest, { ...ovaReceipt,
  json: JSON.stringify({ info_hash: ovaHash, anidb_aid: 4321 }) }).selectedFileIndexes, [])
assert.deepEqual(ovaSelect(ovaTarget, { ...ovaManifest,
  files: [...ovaManifest.files, { path: 'Opaque.mkv', length: 1000 }] }).selectedFileIndexes, [])
assert.deepEqual(ovaSelect(ovaTarget, { ...ovaManifest,
  files: [{ path: 'Other Work.mkv', length: 1000 }] }).selectedFileIndexes, [])
// Any entry takes a torrent's only video once the oracle proves it.
assert.deepEqual(ovaSelect({ ...ovaTarget, format: 'TV' }).selectedFileIndexes, [0])
assert.deepEqual(ovaSelect({ ...ovaTarget, format: 'TV', episodes: 2 }).selectedFileIndexes, [])
const ovaCandidate = { title: ovaTitle, infoHash: ovaHash }
const ovaProof = seasonalRuntimeProofForCandidate(ovaTarget, ovaCandidate)
const ovaIntent = { targetMediaId: 3889, targetEpisode: 1, wantedEpisodes: [1], extrasTarget: true,
  runtimeProof: ovaProof }
const ovaMappings = (changedManifest = ovaManifest, changedReceipt = ovaReceipt) =>
  seasonalManifestTargetFileMappings(changedManifest, [ovaIntent], { selectedFileIndexes: [0],
    catalogReferences: new Map([['3889:1', changedReceipt]]) })
assert.equal(verifySeasonalRuntimeFileMapping(ovaCandidate, ovaTarget, ovaManifest, 0,
  { catalogReference: ovaReceipt }).verdict, 'verified')
assert.deepEqual(ovaMappings().mappings, [{ fileIndex: 0, targetMediaId: 3889, targetEpisode: 1 }])
for (const [changedManifest, changedReceipt] of [
  [ovaManifest, null],
  [ovaManifest, { ...ovaReceipt, json: JSON.stringify({ info_hash: ovaHash, anidb_aid: 4321 }) }],
  [{ ...ovaManifest, infoHash: 'c'.repeat(40) }, ovaReceipt],
  [{ ...ovaManifest, files: [...ovaManifest.files, { path: 'Opaque.mkv', length: 1000 }] }, ovaReceipt],
  [{ ...ovaManifest, files: [{ path: 'Other Work.mkv', length: 1000 }] }, ovaReceipt]
]) {
  assert.deepEqual(ovaMappings(changedManifest, changedReceipt).mappings, [])
  assert.notEqual(verifySeasonalRuntimeFileMapping(ovaCandidate, ovaTarget,
    changedManifest, 0, { catalogReference: changedReceipt }).verdict, 'verified')
}
const unassigned = { version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
  url: `https://feed.animetosho.net/json?show=torrent&hash=${hash}`, status: 'fetched',
  json: JSON.stringify({ info_hash: hash, anidb_aid: null, deleted: false }) }
assert.equal(readCatalogReference(unassigned, candidate, tvTarget, manifest).status, 'unavailable')
for (const json of [JSON.stringify({ info_hash: 'b'.repeat(40), anidb_aid: null }),
  JSON.stringify({ info_hash: hash }), JSON.stringify({ info_hash: hash, anidb_aid: '239' })]) {
  assert.equal(readCatalogReference({ ...unassigned, json }, candidate, tvTarget, manifest).status, 'invalid')
}
const before = verifyBenchmarkTorrentManifest(candidate, target, manifest, { selectedFileIndexes: [0] })
assert.equal(before.verdict, 'ambiguous')
assert.equal(needsCatalogReference(candidate, target, manifest, before), true)
assert.equal(needsCatalogReference(candidate, target, manifest, { ...before, verdict: 'verified' }), false)
const original = JSON.stringify(target)
const delivery = seasonalManifestDeliverySelection(target, candidate.title, manifest,
  { candidateGuid: candidate.guid, catalogReference: reference })
assert.deepEqual(delivery.selectedFileIndexes, [0])
assert.equal(verifyBenchmarkTorrentManifest(candidate, target, manifest, { ...delivery, catalogReference: reference }).verdict, 'verified')
assert.equal(JSON.stringify(target), original, 'Reference proof must not rewrite target metadata')
const proof = seasonalRuntimeProofForCandidate(target, { ...candidate, catalogReference: reference })
assert.equal(proof.target.idMal, 32281)
assert.equal(proof.candidate.guid, candidate.guid)
assert.equal(proof.candidate.catalogReference, undefined, 'A renderer cannot inject reference evidence into the worker')
assert.equal(verifySeasonalRuntimeFileMapping(proof.candidate, proof.target, manifest, 0, { catalogReference: reference }).verdict, 'verified')
const mappings = seasonalManifestTargetFileMappings(manifest, [{ targetMediaId: 21519, targetEpisode: 1,
  wantedEpisodes: [1], runtimeProof: proof }], { selectedFileIndexes: [0], catalogReferences: new Map([['21519:1', reference]]) })
assert.deepEqual(mappings.mappings, [{ fileIndex: 0, targetMediaId: 21519, targetEpisode: 1 }])

for (const bad of [receipt(html().replace(hash, 'b'.repeat(40))), { ...reference, url: 'https://nyaa.si/view/2' },
  { ...reference, url: 'https://nyaa.si.evil.test/view/1426521' }, receipt(html() + html()),
  receipt(html().replace('/download/1426521.torrent', '/download/2.torrent'))]) {
  assert.equal(readCatalogReference(bad, candidate, target, manifest).status, 'invalid')
  assert.notEqual(verifyBenchmarkTorrentManifest(candidate, target, manifest, { selectedFileIndexes: [0], catalogReference: bad }).verdict, 'verified')
}
assert.equal(readCatalogReference(receipt(html(100)), candidate, target, manifest).status, 'mismatch')
assert.equal(verifyBenchmarkTorrentManifest(candidate, target, manifest,
  { selectedFileIndexes: [0], catalogReference: receipt(html(100)) }).verdict, 'contradicted')
// A torrent-level contradiction (the catalog row naming another work) keeps the file the names chose: only a selected file's own
// contradiction rejects the choice, and the delivery stays refused by the verifier.
const otherWork = { ...manifest, files: [{ path: 'Kimi no Na wa. - 01.mkv', length: 1000000 }] }
const otherWorkDelivery = seasonalManifestDeliverySelection(target, candidate.title, otherWork,
  { candidateGuid: candidate.guid, catalogReference: receipt(html(100)) })
assert.deepEqual(otherWorkDelivery.selectedFileIndexes, [0])
assert.equal(verifyBenchmarkTorrentManifest(candidate, target, otherWork, { ...otherWorkDelivery, catalogReference: receipt(html(100)) }).verdict, 'contradicted')
assert.equal(readCatalogReference(receipt(html().replace('Release notes', 'https://myanimelist.net/anime/100/Other')),
  candidate, target, manifest).status, 'ambiguous')
const commentOnly = html().replace('https://myanimelist.net/anime/32281/Kimi_no_Na_wa', 'No catalog reference') +
  '<div id="comments">https://myanimelist.net/anime/32281/Kimi_no_Na_wa</div>'
assert.equal(readCatalogReference(receipt(commentOnly), candidate, target, manifest).status, 'ambiguous')
for (const url of ['https://myanimelist.net.evil.test/anime/32281/Kimi_no_Na_wa',
  'https://evil.test/https://myanimelist.net/anime/32281/Kimi_no_Na_wa',
  'https://evil.test/?next=https://myanimelist.net/anime/32281/Kimi_no_Na_wa']) {
  assert.equal(readCatalogReference(receipt(html().replace('https://myanimelist.net/anime/32281/Kimi_no_Na_wa', url)),
    candidate, target, manifest).status, 'ambiguous', url)
}
for (const path of ['Suntory Minami Alps no Tennen Mizu - 01.mkv', 'Kimi no Na wa. - 02.mkv',
  'Kimi no Na wa. S02E01.mkv', 'Kimi no Na wa. (2000).mkv', 'Opaque.mkv']) {
  const altered = { ...manifest, files: [{ ...manifest.files[0], path }] }
  assert.notEqual(verifyBenchmarkTorrentManifest(candidate, target, altered,
    { selectedFileIndexes: [0], catalogReference: reference }).verdict, 'verified', path)
}
for (const changed of [{ ...target, format: 'SPECIAL', episodes: 3 }, { ...target, format: 'TV' },
  { ...target, idMal: '32281' }, { ...target, idMal: null }]) {
  assert.equal(needsCatalogReference(candidate, changed, manifest, before), false)
}
assert.equal(needsCatalogReference(candidate, target, { ...manifest, files: [...manifest.files, ...manifest.files] }, before), false)
assert.equal(needsCatalogReference(candidate, target, manifest, { ...before, conflicts: ['wrong_episode'] }), false)

let requests = 0
const respond = body => {
  const response = new Response(body, { status: 200 })
  Object.defineProperty(response, 'url', { value: candidate.guid })
  return response
}
const fetched = await fetchCatalogReference(candidate, { fetchImpl: async (url, init) => {
  requests++
  assert.equal(url, candidate.guid)
  assert.equal(init.redirect, 'error')
  return respond(html())
} })
assert.equal(requests, 1)
assert.equal(fetched.sha256, reference.sha256)
assert.equal(fetched.html, reference.html)
const bom = await fetchCatalogReference(candidate, { fetchImpl: async () => respond('\ufeff' + html()) })
assert.equal(createHash('sha256').update(bom.html).digest('hex'), bom.sha256, 'Preserve raw UTF-8 evidence, including a BOM')
assert.equal((await fetchCatalogReference(candidate, { fetchImpl: async () => respond('x'.repeat(CATALOG_REFERENCE_MAX_BYTES + 1)) })).reason, 'too_large')
assert.equal(await fetchCatalogReference({ ...candidate, guid: 'http://localhost/private' }), null)
await assert.rejects(fetchCatalogReferencePage('https://example.test/private'), /Invalid catalog reference URL/)
const controller = new AbortController()
controller.abort()
assert.equal((await fetchCatalogReference(candidate, { signal: controller.signal, fetchImpl: async (_, init) => {
  init.signal.throwIfAborted()
} })).reason, 'timeout_or_aborted')
// The app keeps its window (6 s here): an answer arriving after it is `timeout_or_aborted`. The strict
// benchmark's answer-driven transport passes `untimed`: no window of its own, the same answer is used
// (its caller signal still applies). Timers are scaled down 1000x for the test.
{
  const realSetTimeout = globalThis.setTimeout
  const slowAnswer = async () => { await new Promise(resolve => realSetTimeout(resolve, 60)); return respond(html()) }
  globalThis.setTimeout = (callback, ms, ...args) => realSetTimeout(callback, Math.ceil(Number(ms) / 1000), ...args)
  try {
    assert.equal((await fetchCatalogReference(candidate, { fetchImpl: slowAnswer })).reason, 'timeout_or_aborted', 'app: the window decides')
    const untimed = await fetchCatalogReference(candidate, { fetchImpl: slowAnswer, untimed: true })
    assert.equal(untimed.status, 'fetched', 'benchmark: the answer decides')
    assert.equal(untimed.sha256, reference.sha256)
    const aborted = new AbortController()
    aborted.abort()
    assert.equal((await fetchCatalogReference(candidate, { untimed: true, signal: aborted.signal, fetchImpl: async (_, init) => {
      init.signal.throwIfAborted()
    } })).reason, 'timeout_or_aborted', 'the caller signal still applies')
  } finally {
    globalThis.setTimeout = realSetTimeout
  }
}

// Exercise the actual worker method without constructing a desktop client or opening
// network discovery. Its shared proof normalizer and oracle are real; only fetch is mocked.
const workerSource = readFileSync(new URL('../../../../client/core/webtorrent.js', import.meta.url), 'utf8')
const method = workerSource.match(/  seasonalCatalogReferences \(torrent\) \{[\s\S]*?\n  \}/)?.[0]
assert.ok(method)
const Worker = new Function('enrichBaseSeriesMapping', 'normalizeStoredDeliveryIntents', 'normalizedSeasonalProofBinding',
  'normalizeSeasonalRuntimeProof', 'verifyBenchmarkTorrentManifest', 'needsCatalogReference', 'fetchCatalogReference', 'videoRx', 'debug', 'standaloneCatalogReferenceEligible', 'fetchCatalogReferencePage', 'sourceCatalogReferenceEligible', 'seasonalManifestIntentFileSelection',
  `return class { ${method} }`)(enrichBaseSeriesMapping, value => value, value => value, normalizeSeasonalRuntimeProof,
  verifyBenchmarkTorrentManifest, needsCatalogReference, fetchCatalogReference, /\.mkv$/i, () => {}, standaloneCatalogReferenceEligible,
  (...args) => globalThis.fetch(...args), sourceCatalogReferenceEligible, seasonalManifestIntentFileSelection)
const previousFetch = globalThis.fetch
try {
  let finish
  requests = 0
  globalThis.fetch = async () => { requests++; return await new Promise(resolve => { finish = () => resolve(respond(html())) }) }
  const worker = new Worker()
  worker.seasonalProofSessionId = 'session-test'
  worker.settings = { torrentStreamedDownload: true }
  let reselections = 0
  worker.selectWantedFiles = () => { reselections++ }
  const torrent = Object.assign(new EventEmitter(), manifest, {
    _seasonalProofSessionId: 'session-test', _seasonalProofRunId: 'run-test',
    _seasonalDeliveryIntents: [{ targetMediaId: 21519, targetEpisode: 1, wantedEpisodes: [1], runtimeProof: proof,
      _seasonalProofBinding: { sessionId: 'session-test', runId: 'run-test' } }]
  })
  assert.equal(worker.seasonalCatalogReferences(torrent).pending, true)
  assert.equal(worker.seasonalCatalogReferences(torrent).pending, true)
  assert.equal(requests, 1, 'Concurrent selection/completion callbacks share one bounded request')
  finish()
  for (let i = 0; i < 100 && !reselections; i++) await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(reselections, 1)
  assert.equal(worker.seasonalCatalogReferences(torrent).references.get('21519:1').status, 'fetched')
  assert.equal(requests, 1)
  delete torrent._seasonalCatalogReferences
  assert.equal(worker.seasonalCatalogReferences(torrent).pending, true)
  torrent._seasonalProofRunId = 'different-run'
  finish()
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(reselections, 1, 'A stale response cannot reselect or certify a new proof run')
  assert.equal(worker.seasonalCatalogReferences(torrent).references.size, 0)
} finally { globalThis.fetch = previousFetch }

// TV source lookup must verify the intent's episode subset, not unrelated videos
// elsewhere in the same torrent. The target's AniDB mapping reaches the fetcher.
try {
  const tvCandidate = { title: '[Group] Boundary Show S01 Complete', infoHash: hash }
  const tvTarget = { anilistId: 1, anidbAid: 239, nextEpisode: 1, episodes: 12,
    latestAired: 12, format: 'TV', seasonHint: 1, titles: ['Boundary Show'],
    rawSearchTitles: ['Boundary Show'], relatedTitles: [{ id: 2, titles: ['Boundary Show'] }] }
  const tvProof = seasonalRuntimeProofForCandidate(tvTarget, tvCandidate)
  const worker = new Worker()
  worker.seasonalProofSessionId = 'session-tv'
  worker.settings = { torrentStreamedDownload: true }
  let reselections = 0
  worker.selectWantedFiles = () => { reselections++ }
  const torrent = Object.assign(new EventEmitter(), {
    infoHash: hash, files: [{ path: 'Boundary Show S01E01.mkv', length: 1000 },
      { path: 'Other Show S02E01.mkv', length: 1000 }],
    _seasonalProofSessionId: 'session-tv', _seasonalProofRunId: 'run-tv',
    _seasonalDeliveryIntents: [{ targetMediaId: 1, targetEpisode: 1, wantedEpisodes: [1], seasonHint: 1,
      runtimeProof: tvProof, _seasonalProofBinding: { sessionId: 'session-tv', runId: 'run-tv' } }]
  })
  requests = 0
  globalThis.fetch = async url => {
    requests++
    assert.equal(url, `https://feed.animetosho.net/json?show=torrent&hash=${hash}`)
    const response = new Response(JSON.stringify({ info_hash: hash, anidb_aid: 239 }))
    Object.defineProperty(response, 'url', { value: url })
    return response
  }
  const originalTimeout = globalThis.setTimeout
  const deadlines = []
  globalThis.setTimeout = (callback, ms, ...args) => {
    deadlines.push(ms)
    return originalTimeout(callback, ms, ...args)
  }
  try { assert.equal(worker.seasonalCatalogReferences(torrent).pending, true) } finally {
    globalThis.setTimeout = originalTimeout
  }
  assert.ok(deadlines.includes(ANIMETOSHO_CATALOG_REFERENCE_TIMEOUT_MS))
  assert.equal(ANIMETOSHO_CATALOG_REFERENCE_TIMEOUT_MS, 15000)
  for (let i = 0; i < 100 && !reselections; i++) await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(requests, 1)
  assert.equal(reselections, 1)
  const reference = worker.seasonalCatalogReferences(torrent).references.get('1:1')
  assert.equal(reference.status, 'fetched')
  assert.equal(readCatalogReference(reference, tvCandidate, tvTarget, torrent).status, 'matched')
} finally { globalThis.fetch = previousFetch }

console.log('Catalog reference tests passed: hash/URL/MAL binding, negative identities, bounded fetch, runtime mapping, deduplication and stale-run isolation.')
