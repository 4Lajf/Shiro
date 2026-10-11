import assert from 'node:assert/strict'
import { seasonalTargetIsExtra, verifyBenchmarkCandidate, verifyBenchmarkTorrentManifest, verifySeasonalRuntimeFileMapping } from './benchmarkVerifier.js'
import { ANIMETOSHO_CATALOG_REFERENCE_VERSION, animetoshoCatalogReferenceUrl, readCatalogReference } from './catalogReference.js'
import { seasonalDeliveryPlan, seasonalManifestDeliverySelection, seasonalRuntimeProofForCandidate, normalizeSeasonalRuntimeProof } from './deliveryPlan.js'

const hash = '0123456789abcdef0123456789abcdef01234567'
const target = {
  anilistId: 1,
  rawSearchTitles: ['Example Saga'],
  titles: ['Example Saga'],
  format: 'TV',
  seasonHint: 1,
  nextEpisode: 1,
  episodes: 12,
  allowedEpisodes: [1]
}

function verify (path, overrides = {}, options = {}) {
  return verifyBenchmarkTorrentManifest(
    { title: 'Example Saga S01', infoHash: hash, isPack: true },
    { ...target, ...overrides },
    { infoHash: hash, name: 'Example Saga S01', files: [{ path, length: 100000000 }] },
    { selectedFileIndexes: [0], ...options }
  )
}

// Folder identity and episode-title basenames are complementary evidence.
assert.equal(verify('Example Saga S01/S01E01 - Turning Point.mkv').verdict, 'verified')
assert.equal(verify('Example Saga S01/S01E02 - Turning Point.mkv').verdict, 'contradicted')
assert.equal(verify('Example Saga S02/S01E01 - Turning Point.mkv').verdict, 'contradicted')
assert.notEqual(verify('Another Work/S01E01 - Turning Point.mkv').verdict, 'verified')
assert.notEqual(verify('Example Saga S01/Another Work - 01.mkv').verdict, 'verified')
assert.notEqual(verify('Side Story/Example Saga S01/Example Saga - 01.mkv').verdict, 'verified')
assert.equal(verify('Example Saga S01 (Unofficial Batch)/Example Saga - 01.mkv').verdict, 'verified')
assert.notEqual(verify('Example Saga S01 (Unofficial Side Story)/Example Saga - 01.mkv').verdict, 'verified')
for (const codec of ['10-bit', '10 bits DDP', 'E-AC-3', 'Hi10P FLAC 2.0', '1080p Blu-ray x265 Dual Audio', 'BD 1080p Ma10P AAC']) {
  assert.equal(verify(`Example Saga S01/Example Saga - 01 [${codec}].mkv`).verdict, 'verified')
  assert.notEqual(verify(`Example Saga S01/Example Saga - 01 [${codec} Side Story].mkv`).verdict, 'verified')
}
assert.equal(verify('Example Saga S1 01 [1080p].mkv').verdict, 'verified')
for (const metadata of ['1080p DSNP WEB-DL AVC AAC', '1080p SHAHID WEB-DL AAC2.0 x264', 'Disney+ WEB-DL', 'Netflix WEB-DL', 'MultiSub', 'Multi-Subs']) {
  assert.equal(verify(`Example Saga S01/Example Saga - 01 [${metadata}].mkv`).verdict, 'verified', metadata)
  assert.notEqual(verify(`Example Saga S01/Example Saga - 01 [${metadata} Side Story].mkv`).verdict, 'verified')
  assert.notEqual(verify(`Example Saga S02/Example Saga - 01 [${metadata}].mkv`).verdict, 'verified')
  assert.notEqual(verify(`Another Work S01/Example Saga - 01 [${metadata}].mkv`).verdict, 'verified')
}
for (const unknown of ['Disney', 'Disney+', 'DSNP', 'SHAHID', 'Netflix', 'DSNPStory', 'UnknownService WEB-DL', 'SHAHID Alternate Cut']) {
  assert.notEqual(verify(`Example Saga S01/Example Saga - 01 [${unknown}].mkv`).verdict, 'verified')
}
assert.notEqual(verify('Example Saga S01/Example Saga - 01 [Netflix WEB-DL].mkv', {
  relatedTitles: [{ id: 2, format: 'TV', relationType: 'ALTERNATIVE', titles: ['Netflix'] }]
}).verdict, 'verified', 'catalog-known sibling identity takes precedence over distribution metadata')
assert.equal(verify('Example Saga S01 (2014)/Example Saga - 01 (2014).mkv', {
  year: 2014, relatedTitles: [{ id: 2, format: 'SPECIAL', titles: ['Example Saga Jump Festa 2014 Special'] }]
}).verdict, 'verified', 'a shared numeric year does not name the related special')
assert.equal(verify('Example Saga S1 02 [1080p].mkv').verdict, 'contradicted')
assert.notEqual(verify('Another Saga S1 01 [1080p].mkv').verdict, 'verified')
assert.notEqual(verify('Example Saga S1 01 [Side Story].mkv').verdict, 'verified')
assert.equal(verify('01. Example Saga [1080p].mkv').verdict, 'verified')
assert.equal(verify('02. Example Saga [1080p].mkv').verdict, 'contradicted')
assert.notEqual(verify('01. Unknown Saga [1080p].mkv').verdict, 'verified')
assert.notEqual(verify('01. Example Saga [Side Story].mkv').verdict, 'verified')
assert.equal(verify('Example Saga 1-12 Complete [1080p]/Example Saga - 01.mkv').verdict, 'verified')
const bilingualTarget = { ...target, titles: ['Example Saga Season 2', 'Another Name Season 2'], rawSearchTitles: ['Example Saga Season 2', 'Another Name Season 2'], seasonHint: 2 }
const bilingualManifest = {
  infoHash: hash, name: 'Example Saga~Another Name Series',
  files: [{ path: 'Example Saga~Another Name Series/2. Example Saga S02/Example Saga S02E01.mkv', length: 100000000 }]
}
const bilingualCandidate = { title: 'Example Saga S01-S02', infoHash: hash, isPack: true }
assert.equal(verifyBenchmarkTorrentManifest(bilingualCandidate, bilingualTarget, bilingualManifest, { selectedFileIndexes: [0] }).verdict, 'verified')
for (const path of [
  'Example Saga~Unknown Work Series/2. Example Saga S02/Example Saga S02E01.mkv',
  'Example Saga~Another Name Series/2. Unknown Work S02/Example Saga S02E01.mkv',
  'Example Saga~Another Name Series/2. Example Saga S01/Example Saga S02E01.mkv'
]) assert.notEqual(verifyBenchmarkTorrentManifest(bilingualCandidate, bilingualTarget, {
  ...bilingualManifest, files: [{ path, length: 100000000 }]
}, { selectedFileIndexes: [0] }).verdict, 'verified')
const sceneManifest = {
  infoHash: hash, name: 'Example Saga S01 1080p Dual Audio BDRip 10 bits DD+ x265-Group',
  files: [{ path: 'Example Saga S01 1080p Dual Audio BDRip 10 bits DD+ x265-Group/S01E01-Turning Point.mkv', length: 100000000 }]
}
const sceneCandidate = { title: '[Group] Example Saga S01', infoHash: hash }
assert.equal(verifyBenchmarkTorrentManifest(sceneCandidate, target, sceneManifest, { selectedFileIndexes: [0] }).verdict, 'verified')
assert.notEqual(verifyBenchmarkTorrentManifest(sceneCandidate, target, {
  ...sceneManifest, files: [{ ...sceneManifest.files[0], path: sceneManifest.files[0].path.replace('10 bits', 'Side Story 10 bits') }]
}, { selectedFileIndexes: [0] }).verdict, 'verified')
assert.notEqual(verifyBenchmarkTorrentManifest(sceneCandidate, target, {
  ...sceneManifest, files: [{ ...sceneManifest.files[0], path: sceneManifest.files[0].path.replace('-Group/', '-UnknownWork/') }]
}, { selectedFileIndexes: [0] }).verdict, 'verified')

// Preview files must never certify delivery, including exact episode-labelled samples.
for (const path of [
  'Example Saga S01/Sample/Example Saga - 01.mkv',
  'Example Saga S01/Example Saga - 01 [Sample].mkv',
  'Example Saga S01/AnimeRG Sample/Sample - 01.mkv'
]) {
  const result = verify(path)
  assert.equal(result.verdict, 'contradicted', path)
  assert.ok(result.conflicts.includes('selected_file_sample_instead_of_episode'), path)
}

// The sample veto also holds when a provider proposes the file index.
assert.equal(verify('Example Saga S01/Sample/Example Saga - 01.mkv', {}, {
  usedFileIndexHint: true, fileIndexHintStatus: 'path_confirmed'
}).verdict, 'contradicted')

const sampleTitle = { ...target, titles: ['Shomin Sample'], rawSearchTitles: ['Shomin Sample'] }
const sampleManifest = path => verifyBenchmarkTorrentManifest(
  { title: 'Shomin Sample S01', infoHash: hash, isPack: true }, sampleTitle,
  { infoHash: hash, name: 'Shomin Sample S01', files: [{ path, length: 100000000 }] },
  { selectedFileIndexes: [0] }
)
assert.equal(sampleManifest('Shomin Sample S01/Shomin Sample - 01.mkv').verdict, 'verified')
assert.ok(sampleManifest('Shomin Sample S01/Sample/Shomin Sample - 01.mkv')
  .conflicts.includes('selected_file_sample_instead_of_episode'))
for (const directory of ['NCOP', 'NCED', 'Opening', 'Ending', 'Creditless Openings']) {
  const result = verify(`Example Saga S01/${directory}/Example Saga - S01E01.mkv`)
  assert.equal(result.verdict, 'contradicted')
  assert.ok(result.conflicts.includes('selected_file_credits_instead_of_episode'))
}
const openingTitle = { ...target, titles: ['The Opening'], rawSearchTitles: ['The Opening'] }
const openingResult = verifyBenchmarkTorrentManifest(
  { title: 'The Opening S01', infoHash: hash }, openingTitle,
  { infoHash: hash, name: 'The Opening S01', files: [{ path: 'The Opening/The Opening - S01E01.mkv', length: 100000000 }] },
  { selectedFileIndexes: [0] }
)
assert.ok(!openingResult.conflicts.includes('selected_file_credits_instead_of_episode'), 'title-owned Opening is a work name')

// Existing protections remain absolute despite otherwise clean identity evidence.
assert.equal(verify('Example Saga - 01.mkv', {}, { selectedFileIndexes: [-1] }).verdict, 'contradicted')
assert.notEqual(verify('Example Saga - 01.mkv', {}, { wholePackFallback: true }).verdict, 'verified')

// Selecting the exact season from a multi-season package must use the same proof
// with or without a provider hint. A conflicting or unconfirmed hint adds no proof.
const bundleTarget = {
  ...target,
  relatedTitles: [{ id: 2, titles: ['Example Saga 2nd Season'], format: 'TV' }]
}
const bundle = { title: '[Group] Example Saga S01 + S02 | Example Saga 2nd Season [1080p]', infoHash: hash, isPack: true }
const bundleManifest = {
  infoHash: hash,
  name: 'Example Saga S01 + S02',
  files: [
    { path: 'Season 1/Example Saga - S01E01.mkv', length: 100000000 },
    { path: 'Season 2/Example Saga 2nd Season - S02E01.mkv', length: 100000000 }
  ]
}
const verifyBundle = options => verifyBenchmarkTorrentManifest(bundle, bundleTarget, bundleManifest, {
  selectedFileIndexes: [0], ...options
})
assert.equal(verifyBundle({}).verdict, 'verified')
assert.equal(verifyBundle({ usedFileIndexHint: true, fileIndexHintStatus: 'path_confirmed_video_index' }).verdict, 'verified')
assert.notEqual(verifyBundle({ usedFileIndexHint: true }).verdict, 'verified')
assert.equal(verifyBundle({ selectedFileIndexes: [1] }).verdict, 'contradicted')
assert.notEqual(verifyBundle({ wholePackFallback: true }).verdict, 'verified')
assert.notEqual(verifyBundle({ selectedFileIndexes: [0, 1] }).verdict, 'verified')
const numberedSiblingTarget = { ...target, relatedTitles: [{ id: 2, titles: ['Example Saga ภาค 2'] }] }
assert.ok(!verifyBenchmarkCandidate({ title: 'Example Saga (2019) S01E01' }, numberedSiblingTarget).conflicts.includes('wrong_sibling:2'))
assert.ok(verifyBenchmarkCandidate({ title: 'Example Saga 2 S01E01' }, numberedSiblingTarget).conflicts.includes('wrong_sibling:2'))
const extrasBundleTarget = { ...target, rawSearchTitles: ['Example Saga Season 2'], titles: ['Example Saga Season 2'], seasonHint: 2,
  relatedTitles: [{ id: 2, titles: ['Example Saga Season 2 OVA'], format: 'OVA' }] }
const extrasBundleManifest = { infoHash: hash, name: 'Example Saga S02', files: [{ path: 'Example Saga S02/Example Saga S02E01.mkv', length: 100000000 }] }
assert.equal(verifyBenchmarkTorrentManifest({ title: 'Example Saga Season 2 + OVA', infoHash: hash }, extrasBundleTarget, extrasBundleManifest, { selectedFileIndexes: [0] }).verdict, 'verified')
assert.notEqual(verifyBenchmarkTorrentManifest({ title: 'Example Saga Season 2 OVA', infoHash: hash }, extrasBundleTarget, extrasBundleManifest, { selectedFileIndexes: [0] }).verdict, 'verified')
assert.notEqual(verifyBenchmarkTorrentManifest({ title: 'Example Saga Season 2 + OVA', infoHash: hash }, extrasBundleTarget, {
  ...extrasBundleManifest, files: [{ path: 'Example Saga Season 2 OVA S02E01.mkv', length: 100000000 }]
}, { selectedFileIndexes: [0] }).verdict, 'verified')
assert.equal(verify('Example Saga S01/Example Saga S01E01 - Turning Point.mkv').verdict, 'verified')
assert.notEqual(verify('Example Saga S01/Another Saga S01E01 - Turning Point.mkv').verdict, 'verified')

const collectionTarget = {
  ...target,
  relatedTitles: [{ id: 2, titles: ['Example Saga Zero'], format: 'MOVIE' }]
}
function verifyCollection (name, files, options = {}, inputTarget = collectionTarget) {
  return verifyBenchmarkTorrentManifest({ title: name, infoHash: hash, isPack: true }, inputTarget, {
    name, infoHash: hash,
    files: files.map(path => ({ path: `${name}/${path}`, length: 100000000 }))
  }, { selectedFileIndexes: [0], ...options })
}
for (const name of ['Example Saga (S01 + S02 + Zero + Movie)', 'Example Saga (Season 1) - Zero']) {
  const files = ['Example Saga - S01E01.mkv', 'Example Saga Zero.mkv']
  assert.equal(verifyCollection(name, files).verdict, 'verified', name)
  assert.notEqual(verifyCollection(name, files.slice(0, 1)).verdict, 'verified', 'sibling must exist in manifest')
  assert.notEqual(verifyCollection(name, files, {}, { ...collectionTarget, relatedTitles: [] }).verdict, 'verified', 'sibling must exist in catalog')
  assert.notEqual(verifyCollection(name, files, { selectedFileIndexes: [1] }).verdict, 'verified', 'movie is not TV episode')
  assert.notEqual(verifyCollection(name, ['Example Saga - S02E01.mkv', files[1]]).verdict, 'verified', 'wrong season')
  assert.notEqual(verifyCollection(name, ['Side Story/Example Saga - S01E01.mkv', files[1]]).verdict, 'verified', 'nested work context stays material')
  assert.notEqual(verifyCollection(name, files, { wholePackFallback: true }).verdict, 'verified')
}
assert.notEqual(verifyCollection('Example Saga (S01 + Unknown Arc + Movie)', [
  'Example Saga - S01E01.mkv', 'Example Saga Zero.mkv'
]).verdict, 'verified', 'unknown contents cannot borrow known movie evidence')
const ovaCollectionTarget = { ...target, relatedTitles: [{ id: 2, titles: ['Example Saga Redial OVA'], format: 'OVA' }] }
assert.equal(verifyCollection('Example Saga (Season 1 + OVA)', ['Example Saga - 01.mkv', 'Example Saga Redial OVA.mkv'], {}, ovaCollectionTarget).verdict, 'verified')
assert.notEqual(verifyCollection('Example Saga (Season 1 + OVA)', ['Example Saga - 01.mkv'], {}, ovaCollectionTarget).verdict, 'verified')
assert.notEqual(verifyCollection('Example Saga (Season 1 + Unknown OVA)', ['Example Saga - 01.mkv', 'Example Saga Redial OVA.mkv'], {}, ovaCollectionTarget).verdict, 'verified')

console.log('benchmark verifier regressions passed')

const sourceTarget = { ...target, anidbAid: 42, rawSearchTitles: ['Arbor'], titles: ['Arbor'] }
const sourceCandidate = { title: 'Arbor S01', infoHash: hash }
const sourceManifest = { name: 'Arbor S01', infoHash: hash, files: [{ path: 'Arbor S01/Arbor - 01.mkv', length: 100000000 }] }
const sourceReference = {
  version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
  url: animetoshoCatalogReferenceUrl(sourceCandidate), status: 'fetched',
  json: JSON.stringify({ info_hash: hash.toUpperCase(), anidb_aid: 42 })
}

{
  const candidate = { title: 'Arbor (DVD 480p) [Encoder]', infoHash: hash, isPack: true }
  const manifest = { infoHash: hash, name: 'Arbor (DVD 480p) [Encoder]', files: [
    { path: 'Arbor (DVD 480p) [Encoder]/Arbor - 01 (DVD 480p) [Encoder].mkv', length: 100000000 },
    { path: 'Arbor (DVD 480p) [Encoder]/Arbor - 02 (DVD 480p) [Encoder].mkv', length: 100000000 }
  ] }
  const reference = { ...sourceReference, url: animetoshoCatalogReferenceUrl(candidate) }
  const proof = (inputCandidate = candidate, inputManifest = manifest, inputTarget = sourceTarget,
    inputReference = reference) => verifyBenchmarkTorrentManifest(inputCandidate, inputTarget, inputManifest,
    { selectedFileIndexes: [0], catalogReference: inputReference })
  assert.equal(proof().verdict, 'verified', 'catalog-bound listing, heading and file repeat encoder group')
  assert.notEqual(proof(candidate, manifest, sourceTarget, null).verdict, 'verified')
  assert.notEqual(proof(candidate, { ...manifest, name: 'Arbor (DVD 480p)' }).verdict, 'verified')
  assert.notEqual(proof(candidate, { ...manifest, files: manifest.files.map((file, index) => index === 0
    ? { ...file, path: 'Arbor (DVD 480p)/Arbor - 01 (DVD 480p).mkv' } : file) }).verdict, 'verified')
  assert.notEqual(proof({ ...candidate, title: 'Arbor (DVD 480p) [Other-Work-2]' },
    { ...manifest, name: 'Arbor (DVD 480p) [Other-Work-2]', files: manifest.files.map(file => ({ ...file,
      path: file.path.replaceAll('[Encoder]', '[Other-Work-2]') })) }).verdict, 'verified')
  assert.notEqual(proof(candidate, manifest, { ...sourceTarget,
    relatedTitles: [{ id: 99, format: 'TV', titles: ['Encoder'] }] }).verdict, 'verified')
  assert.notEqual(proof(candidate, { ...manifest, files: manifest.files.map((file, index) => index === 0
    ? { ...file, path: file.path.replace('Arbor - 01', 'Other Work - 01') } : file) }).verdict, 'verified')
}
{
  const candidate = { title: 'Arbor [Batch]', infoHash: hash, isPack: true }
  const manifest = { infoHash: hash, name: 'Arbor', files: [1, 2, 3].map(episode => ({
    path: `Arbor/Arbor - ${String(episode).padStart(2, '0')} [Coder].mkv`, length: 100000000
  })) }
  const reference = { ...sourceReference, url: animetoshoCatalogReferenceUrl(candidate) }
  const proof = (inputManifest = manifest, inputTarget = sourceTarget, inputReference = reference,
    indexes = [0]) => verifyBenchmarkTorrentManifest(candidate, inputTarget, inputManifest,
    { selectedFileIndexes: indexes, catalogReference: inputReference })
  assert.equal(proof().verdict, 'verified', 'three exact numbered files witness a constant trailing group')
  assert.notEqual(proof({ ...manifest, files: manifest.files.slice(0, 1) }).verdict, 'verified')
  assert.notEqual(proof(manifest, sourceTarget, null).verdict, 'verified')
  assert.notEqual(proof(manifest, sourceTarget, reference, [1]).verdict, 'verified')
  assert.notEqual(proof(manifest, { ...sourceTarget,
    relatedTitles: [{ id: 99, format: 'TV', titles: ['Coder'] }] }).verdict, 'verified')
  assert.notEqual(proof({ ...manifest, files: manifest.files.map(file => ({ ...file,
    path: file.path.replace('[Coder]', '[Other-Work-2]') })) }).verdict, 'verified')
  assert.notEqual(proof({ ...manifest, files: manifest.files.map((file, index) => index === 0
    ? { ...file, path: file.path.replace('Arbor - 01', 'Other Work - 01') } : file) }).verdict, 'verified')
}
{
  const manifest = { infoHash: hash, name: 'Arbor S01E01.mkv', files: [
    { path: 'Arbor S01E01.mkv', length: 100000000 }
  ] }
  const proof = (label, inputTarget = sourceTarget, inputReference = sourceReference) => {
    const candidate = { title: `Arbor S01E01 [${label}]`, infoHash: hash }
    return verifyBenchmarkTorrentManifest(candidate, inputTarget, manifest,
      { selectedFileIndexes: [0], catalogReference: inputReference && {
        ...inputReference, url: animetoshoCatalogReferenceUrl(candidate) } })
  }
  for (const label of ['Weekly', 'JPBD', 'USBD', 'XviD', 'DualAudio', 'VOSTFR-ENG', 'S01E01'])
    assert.equal(proof(label).verdict, 'verified', `catalog-bound technical ${label}`)
  assert.notEqual(proof('Weekly', sourceTarget, null).verdict, 'verified')
  assert.notEqual(proof('S01E02').verdict, 'verified')
  assert.notEqual(proof('Other-Work-2').verdict, 'verified')
  assert.notEqual(proof('Weekly', { ...sourceTarget,
    relatedTitles: [{ id: 99, format: 'TV', titles: ['Weekly'] }] }).verdict, 'verified')
}

// A catalog-bound re-pack may preserve the varying original encoder in a second
// leading bracket. The immutable episode tree proves that bracket slot is a group,
// while a one-file claim, wrong work, sibling marker, or wrong episode stays blocked.
{
  const candidate = { title: '[Repack] Arbor [Unofficial Batch]', infoHash: hash, isPack: true }
  const base = 'Arbor [Repack]/'
  const paths = [
    `${base}[Repack]_[Old-m.3.3.w]_Arbor_Ep01.mkv`,
    `${base}[Repack]_[m.3.3.w]_Arbor_Ep02.mkv`,
    `${base}[Repack]_[m.3.3.w]_Arbor_Ep03.mkv`
  ]
  const manifest = { infoHash: hash, name: 'Arbor [Repack]', files: paths.map(path => ({ path, length: 100000000 })) }
  const proof = (input = manifest, reference = sourceReference, inputTarget = sourceTarget, indexes = [0]) =>
    verifyBenchmarkTorrentManifest(candidate, inputTarget, input, { selectedFileIndexes: indexes,
      catalogReference: reference && { ...reference, url: animetoshoCatalogReferenceUrl(candidate) } })
  assert.equal(proof().verdict, 'verified', 'variable second bracket is an evidenced encoder-group slot')
  assert.notEqual(proof({ ...manifest, files: manifest.files.slice(0, 1) }).verdict, 'verified')
  assert.notEqual(proof(manifest, null).verdict, 'verified')
  assert.notEqual(proof(manifest, { ...sourceReference,
    json: JSON.stringify({ info_hash: hash, anidb_aid: 43 }) }).verdict, 'verified')
  assert.notEqual(proof(manifest, sourceReference, sourceTarget, [1]).verdict, 'verified')
  assert.notEqual(proof(manifest, sourceReference, { ...sourceTarget,
    relatedTitles: [{ id: 99, format: 'TV', titles: ['Old-m.3.3.w'] }] }).verdict, 'verified')
  assert.notEqual(proof({ ...manifest, files: manifest.files.map((file, index) => index === 0
    ? { ...file, path: `${base}[Repack]_[Other Work]_Arbor_Ep01.mkv` } : file) }).verdict, 'verified')
  assert.notEqual(proof({ ...manifest, files: manifest.files.map((file, index) => index === 0
    ? { ...file, path: `${base}[Repack]_[Other-Work-2]_Arbor_Ep01.mkv` } : file) }).verdict, 'verified')
  assert.notEqual(proof({ ...manifest, files: manifest.files.map((file, index) => index === 0
    ? { ...file, path: `${base}[Repack]_[Side Story]_Arbor_Ep01.mkv` } : file) }).verdict, 'verified')
  assert.notEqual(proof({ ...manifest, files: manifest.files.map((file, index) => index === 0
    ? { ...file, path: `${base}[Repack]_[Old-m.3.3.w]_Other Work_Ep01.mkv` } : file) }).verdict, 'verified')
}

// A catalog episode ID fills only a missing episode on the exact selected
// single file. It cannot override a different work, file, selection or pack.
{
  const extra = { ...sourceTarget, format: 'OVA', seasonHint: null,
    anidbEid: 176864, episodes: 1, allowedEpisodes: [1, 2], mappedEpisode: 2,
    rawSearchTitles: ['Nijiiro Days OAD', 'Nijiiro Days OVA'],
    titles: ['Nijiiro Days OAD', 'Nijiiro Days OVA'], extrasParentSeasonHint: 1 }
  const candidate = { title: 'Nijiiro Days OAD', infoHash: hash }
  const file = { path: 'Nijiiro Days OVA (DVD 1024x576p Hi10 AAC).mkv', length: 309496266 }
  const manifest = { infoHash: hash, name: 'Nijiiro Days OAD', files: [file] }
  const receipt = row => ({ version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
    url: animetoshoCatalogReferenceUrl(candidate), status: 'fetched', json: JSON.stringify(row) })
  const source = { info_hash: hash, anidb_aid: 42, anidb_eid: 176864,
    files: [{ filename: file.path, size: file.length }] }
  const check = (row = source, inputManifest = manifest, indexes = [0], inputCandidate = candidate) =>
    verifyBenchmarkTorrentManifest(inputCandidate, extra, inputManifest,
      { selectedFileIndexes: indexes, catalogReference: receipt(row) })
  assert.equal(check().verdict, 'verified')
  const serializedProof = JSON.parse(JSON.stringify(seasonalRuntimeProofForCandidate(extra, candidate)))
  assert.equal(normalizeSeasonalRuntimeProof(serializedProof,
    { targetMediaId: extra.anilistId, targetEpisode: extra.nextEpisode }).target.anidbEid, 176864)
  assert.equal(verifySeasonalRuntimeFileMapping(candidate, extra, manifest, 0,
    { catalogReference: receipt(source) }).verdict, 'verified')
  assert.notEqual(verifySeasonalRuntimeFileMapping(candidate, extra, manifest, 0,
    { catalogReference: receipt({ ...source, anidb_eid: 176865 }) }).verdict, 'verified')
  assert.notEqual(check({ ...source, anidb_eid: 176865 }).verdict, 'verified')
  assert.notEqual(check({ ...source, files: [{ filename: 'Other Work.mkv', size: file.length }] }).verdict, 'verified')
  assert.notEqual(check({ ...source, files: [{ filename: file.path, size: file.length + 1 }] }).verdict, 'verified')
  assert.notEqual(check(source, { ...manifest, files: [file, { path: 'Other Work.mkv', length: 1 }] }).verdict, 'verified')
  assert.notEqual(check(source, manifest, []).verdict, 'verified')
  assert.notEqual(check(source, manifest, [0], { ...candidate, title: 'Other Work' }).verdict, 'verified')
  console.log('exact-hash catalog episode file regressions passed')
}
const seasonFolderTarget = { ...target, anilistId: 5680, anidbAid: 6257,
  rawSearchTitles: ['K-ON!'], titles: ['K-ON!'], episodes: 13 }
const seasonFolderCandidate = { title: '[MiniMTBB] K-ON! S1 (BD 1080p)', infoHash: hash, isPack: true }
const seasonFolderReference = { ...sourceReference,
  url: animetoshoCatalogReferenceUrl(seasonFolderCandidate),
  json: JSON.stringify({ info_hash: hash, anidb_aid: 6257 }) }
const seasonFolderProof = (path, reference = seasonFolderReference, inputTarget = seasonFolderTarget) =>
  verifyBenchmarkTorrentManifest(seasonFolderCandidate, inputTarget, {
    name: seasonFolderCandidate.title, infoHash: hash, files: [{ path, length: 100000000 }]
  }, { selectedFileIndexes: [0], catalogReference: reference })
const seasonFolderPath = '[MiniMTBB] K-ON! S1 (BD 1080p)/[MiniMTBB] K-ON! - 01.mkv'
assert.equal(seasonFolderProof(seasonFolderPath).verdict, 'verified', 'hash-bound work and exact season folder prove an otherwise unlabelled episode file')
assert.notEqual(seasonFolderProof(seasonFolderPath, null).verdict, 'verified', 'folder evidence cannot replace independent work identity')
assert.notEqual(seasonFolderProof(seasonFolderPath, { ...seasonFolderReference,
  json: JSON.stringify({ info_hash: hash, anidb_aid: 6258 }) }).verdict, 'verified', 'wrong catalog work is vetoed')
for (const path of [
  '[MiniMTBB] K-ON! S2 (BD 1080p)/[MiniMTBB] K-ON! - 01.mkv',
  '[MiniMTBB] K-ON! S1 (BD 1080p)/[MiniMTBB] K-ON! - 02.mkv',
  '[MiniMTBB] K-ON! S1 + S2/[MiniMTBB] K-ON! - 01.mkv',
  'Another Work S1/[MiniMTBB] K-ON! - 01.mkv',
  '[MiniMTBB] K-ON! S1 (BD 1080p)/[MiniMTBB] K-ON! OVA - 01.mkv'
]) assert.notEqual(seasonFolderProof(path).verdict, 'verified', `folder proof rejects ${path}`)
const verifySource = (reference = sourceReference, manifest = sourceManifest, inputTarget = sourceTarget) =>
  verifyBenchmarkTorrentManifest(sourceCandidate, inputTarget, manifest, { selectedFileIndexes: [0], catalogReference: reference })
assert.equal(verifySource().verdict, 'verified', 'hash-bound source resolves short literal alias')
assert.notEqual(verifySource(null).verdict, 'verified', 'no reference cannot borrow source proof')
assert.notEqual(verifySource(null, sourceManifest, { ...sourceTarget, sourceBound: true }).verdict, 'verified', 'serialized trust flag has no effect')
for (const json of [
  JSON.stringify({ info_hash: hash, anidb_aid: '42' }),
  JSON.stringify({ info_hash: 'a'.repeat(40), anidb_aid: 42 }),
  JSON.stringify({ info_hash: hash, anidb_aid: 42, deleted: true }),
  '[]', '{'
]) assert.equal(readCatalogReference({ ...sourceReference, json }, sourceCandidate, sourceTarget, sourceManifest).status, 'invalid')
assert.equal(verifySource({ ...sourceReference, json: JSON.stringify({ info_hash: hash, anidb_aid: 43 }) }).verdict, 'contradicted')
assert.notEqual(verifySource({ ...sourceReference, url: sourceReference.url.replace('.net', '.example') }).verdict, 'verified')
for (const path of ['Arbor S01/Arbor - 02.mkv', 'Arbor S02/Arbor - 01.mkv', 'Side Story/Arbor - 01.mkv', 'NCED/Arbor - 01.mkv']) {
  assert.notEqual(verifySource(sourceReference, { ...sourceManifest, files: [{ path, length: 100000000 }] }).verdict, 'verified', path)
}
for (const marker of ['Wrong Work', 'Side Story', 'OVA', 'Remake']) {
  assert.notEqual(verifySource(sourceReference, {
    ...sourceManifest, files: [{ path: `Arbor S01/Arbor - 01 [${marker}].mkv`, length: 100000000 }]
  }).verdict, 'verified', `source cannot erase ${marker}`)
}
assert.notEqual(verifySource(sourceReference, {
  ...sourceManifest, files: [{ path: 'Arbor S01/Arbor - 01 [Other].mkv', length: 100000000 }]
}, { ...sourceTarget, relatedTitles: [{ id: 2, titles: ['Arbor Other'], format: 'TV' }] }).verdict, 'verified', 'known one-word sibling is not a neutral group')
const prefixTarget = { ...sourceTarget, rawSearchTitles: ['Arbor Forest: The Return'], titles: ['Arbor Forest: The Return'] }
const prefixCandidate = { ...sourceCandidate, title: 'Arbor Forest S01' }
const prefixManifest = { ...sourceManifest, name: 'Arbor Forest S01', files: [{ path: 'Arbor Forest S01/[Group]_Arbor_Forest_-_01_-_Turning_Point.mkv', length: 100000000 }] }
assert.equal(verifyBenchmarkTorrentManifest(prefixCandidate, prefixTarget, prefixManifest, { selectedFileIndexes: [0], catalogReference: sourceReference }).verdict, 'verified')
assert.notEqual(verifyBenchmarkTorrentManifest(prefixCandidate, prefixTarget, {
  ...prefixManifest, files: [{ path: 'Arbor Fores S01/Arbor Fores - 01.mkv', length: 100000000 }]
}, { selectedFileIndexes: [0], catalogReference: sourceReference }).verdict, 'verified', 'partial word is not a literal title prefix')
const installmentTarget = { ...prefixTarget, seasonHint: 2, titles: ['Arbor Forest: The Return R2'], rawSearchTitles: ['Arbor Forest: The Return R2'] }
const installmentManifest = {
  ...prefixManifest, name: 'Arbor Forest Season 2',
  files: [{ path: 'Arbor Forest Season 2/Arbor Forest R2 - 01 - Turning Point.mkv', length: 100000000 }]
}
const installmentCandidate = { ...prefixCandidate, title: 'Arbor Forest Season 2' }
assert.equal(verifyBenchmarkTorrentManifest(installmentCandidate, installmentTarget, installmentManifest, { selectedFileIndexes: [0], catalogReference: sourceReference }).verdict, 'verified')
assert.notEqual(verifyBenchmarkTorrentManifest(installmentCandidate, installmentTarget, {
  ...installmentManifest, files: [{ ...installmentManifest.files[0], path: installmentManifest.files[0].path.replace('R2', 'R3') }]
}, { selectedFileIndexes: [0], catalogReference: sourceReference }).verdict, 'verified')
console.log('source-bound verifier regressions passed')

// A non-Latin sibling alias can normalize to a lone season digit. That digit
// cannot turn an unrelated release group into the sibling's title.
const nativeDigitTarget = { ...target, relatedTitles: [{ id: 2, titles: ['ภาค 2'] }] }
assert.equal(verifyBenchmarkTorrentManifest({ title: '[crane0922] Example Saga S01', infoHash: hash }, nativeDigitTarget, {
  infoHash: hash, name: 'Example Saga S01', files: [{ path: '[crane0922] Example Saga S01E01.mkv', length: 100000000 }]
}, { selectedFileIndexes: [0] }).verdict, 'verified')
assert.notEqual(verifyBenchmarkTorrentManifest({ title: '[Other] Example Saga S01', infoHash: hash }, {
  ...target, relatedTitles: [{ id: 2, titles: ['Other'] }]
}, { infoHash: hash, name: 'Example Saga S01', files: [{ path: '[Other] Example Saga S01E01.mkv', length: 100000000 }] }, { selectedFileIndexes: [0] }).verdict, 'verified')
assert.equal(verify('Example Saga S01/Example Saga - 01 [10 bits DD].mkv').verdict, 'verified')
const dottedCandidate = { ...sourceCandidate, title: 'Arbor.S01.1080p.Blu-Ray.10-Bit.Dual-Audio.FLAC.x265-Group' }
const dottedManifest = { infoHash: hash, name: dottedCandidate.title, files: [{ path: `${dottedCandidate.title}/Arbor.S01E01.1080p.Blu-Ray.10-Bit.Dual-Audio.FLAC.x265-Group.mkv`, length: 100000000 }] }
const dottedProof = (manifest = dottedManifest, reference = sourceReference) => verifyBenchmarkTorrentManifest(dottedCandidate, sourceTarget, manifest, { selectedFileIndexes: [0], catalogReference: reference })
assert.equal(dottedProof().verdict, 'verified')
assert.notEqual(dottedProof(dottedManifest, null).verdict, 'verified')
for (const word of ['UnknownWork', 'SideStory']) assert.notEqual(dottedProof({ ...dottedManifest,
  files: [{ ...dottedManifest.files[0], path: dottedManifest.files[0].path.replace('FLAC.x265-Group.mkv', `FLAC.${word}.x265-Group.mkv`) }]
}).verdict, 'verified')
assert.equal(dottedProof({ ...dottedManifest, files: [{ ...dottedManifest.files[0], path: dottedManifest.files[0].path.replace('S01E01', 'S02E01') }] }).verdict, 'contradicted')
const repeatedTitleManifest = { ...dottedManifest, files: [{
  path: 'Arbor.S01.BluRay.1080p.x265-Group/Arbor.S01E01.Arbor.BluRay.1080p.Opus2.0.H.265-Group.mkv',
  length: 100000000
}] }
assert.equal(dottedProof(repeatedTitleManifest).verdict, 'verified', 'an exact repeated owner title is a scene episode label')
assert.notEqual(dottedProof(repeatedTitleManifest, null).verdict, 'verified', 'scene repetition needs source work binding')
for (const replacement of ['OtherWork', 'Arbor.SideStory']) assert.notEqual(dottedProof({
  ...repeatedTitleManifest, files: [{ ...repeatedTitleManifest.files[0],
    path: repeatedTitleManifest.files[0].path.replace('S01E01.Arbor.', `S01E01.${replacement}.`) }]
}).verdict, 'verified', 'a different repeated work must retain its identity veto')
console.log('scene and native-relation regressions passed')
for (const codec of ['Opus2.0.H.265', 'FLAC2.0.H.264', 'AAC5.1.x265']) {
  const manifest = { ...dottedManifest, files: [{ ...dottedManifest.files[0], path: dottedManifest.files[0].path.replace('FLAC.x265', codec) }] }
  assert.equal(dottedProof(manifest).verdict, 'verified', codec)
  assert.notEqual(dottedProof(manifest, null).verdict, 'verified', 'scene proof requires exact source binding')
  assert.notEqual(dottedProof({ ...manifest, files: [{ ...manifest.files[0], path: manifest.files[0].path.replace(codec, `${codec}.UnknownWork`) }] }).verdict, 'verified')
}
const romanizedTarget = { ...sourceTarget, titles: ['Arbor wo Minai'], rawSearchTitles: ['Arbor wo Minai'] }
const romanizedCandidate = { ...sourceCandidate, title: 'Arbor o Minai S01' }
const romanizedManifest = { ...sourceManifest, name: romanizedCandidate.title, files: [{ path: 'Arbor o Minai S01/Arbor o Minai - 01.mkv', length: 100000000 }] }
const romanizedProof = (reference = sourceReference, manifest = romanizedManifest) => verifyBenchmarkTorrentManifest(romanizedCandidate, romanizedTarget, manifest, { selectedFileIndexes: [0], catalogReference: reference })
assert.equal(romanizedProof().verdict, 'verified')
assert.notEqual(romanizedProof(null).verdict, 'verified')
for (const replacement of ['wa', 'wolf', 'other']) assert.notEqual(romanizedProof(sourceReference, {
  ...romanizedManifest, files: [{ ...romanizedManifest.files[0], path: romanizedManifest.files[0].path.replaceAll(' o ', ` ${replacement} `) }]
}).verdict, 'verified', 'romanization is not arbitrary word similarity')
console.log('scene channel and source romanization regressions passed')
for (const qualifier of ['II', 'Root A', '√A']) {
  const title = `Arbor Forest ${qualifier}`
  const ownTarget = { ...sourceTarget, seasonHint: 2, rawSearchTitles: [title], titles: [title],
    relatedTitles: [{ id: 2, nodeType: 'ANIME', relationType: 'PREQUEL', format: 'TV', titles: ['Arbor Forest'] }] }
  const ownCandidate = { ...sourceCandidate, title: `[Group] ${title} (01-12) [1080p] (Batch)` }
  const ownManifest = { ...sourceManifest, name: ownCandidate.title,
    files: [{ path: `${ownCandidate.title}/[Group] ${title} - 01 [1080p].mkv`, length: 100000000 }] }
  const verifyOwn = (reference = sourceReference, manifest = ownManifest, inputTarget = ownTarget, candidate = ownCandidate) =>
    verifyBenchmarkTorrentManifest(candidate, inputTarget, manifest, { selectedFileIndexes: [0], catalogReference: reference })
  assert.equal(verifyOwn().verdict, 'verified', `source-bound own installment ${qualifier}`)
  if (qualifier === 'Root A') {
    // `Root` names this installment and no related entry carries it: an unshared
    // literal subtitle is the season fact even without a source binding.
    assert.equal(verifyOwn(null).verdict, 'verified', 'unshared literal installment subtitle is a season fact')
    const withSibling = (titles) => ({ ...ownTarget, relatedTitles: [...ownTarget.relatedTitles,
      { id: 3, nodeType: 'ANIME', relationType: 'SEQUEL', format: 'TV', titles }] })
    // A sibling with its own subtitle cannot own the full name; one sharing it, season words
    // aside, leaves the season open.
    assert.equal(verifyOwn(null, ownManifest, withSibling(['Arbor Forest Root B'])).verdict, 'verified',
      'a sibling with its own subtitle does not share this name')
    assert.notEqual(verifyOwn(null, ownManifest, withSibling(['Arbor Forest Root A 2nd Season'])).verdict,
      'verified', 'a sibling sharing the seasonless name leaves the season open')
    assert.notEqual(verifyOwn(null, ownManifest, { ...ownTarget, relatedTitles: [] }).verdict, 'verified',
      'without a relation graph an unshared subtitle proves nothing')
  } else if (qualifier === 'II') {
    assert.notEqual(verifyOwn(null).verdict, 'verified', 'a season numeral leaves the prequel\'s bare name, which it shares')
  } else {
    // `Arbor Forest √A` is a name no related entry carries, season words aside.
    assert.equal(verifyOwn(null).verdict, 'verified', 'an unshared literal title owns its installment')
  }
  assert.equal(verifyOwn({ ...sourceReference, json: JSON.stringify({ info_hash: hash, anidb_aid: 43 }) }).verdict, 'contradicted')
  assert.notEqual(verifyOwn(sourceReference, { ...ownManifest, files: [{ ...ownManifest.files[0], path: `Arbor Forest - 01.mkv` }] }).verdict, 'verified', 'bare parent file cannot borrow the package source identity')
  assert.notEqual(verifyOwn(sourceReference, { ...ownManifest, files: [{ ...ownManifest.files[0], path: `${title} S01E01.mkv` }] }).verdict, 'verified', 'explicit wrong season remains a veto')
  assert.notEqual(verifyOwn(sourceReference, { ...ownManifest, files: [{ ...ownManifest.files[0], path: `${title} - 02.mkv` }] }).verdict, 'verified')
  assert.notEqual(verifyOwn(sourceReference, { ...ownManifest, files: [{ ...ownManifest.files[0], path: `Wrong Work/${title} - 01.mkv` }] }).verdict, 'verified')
  for (const related of [
    { ...ownTarget.relatedTitles[0], nodeType: 'MANGA' },
    { ...ownTarget.relatedTitles[0], format: 'MOVIE' },
    { ...ownTarget.relatedTitles[0], relationType: 'SEQUEL' }
  ]) assert.equal(verifyOwn(sourceReference, ownManifest, { ...ownTarget, relatedTitles: [related] }).verdict, 'verified', 'exact source and own literal identity do not require guessed ancestry')
  assert.notEqual(verifyOwn(sourceReference, ownManifest, { ...ownTarget,
    relatedTitles: [...ownTarget.relatedTitles, { id: 3, nodeType: 'ANIME', format: 'TV', titles: [title] }]
  }).verdict, 'verified', 'alias shared by another catalog entry is not own identity')
  const parentPack = { ...ownCandidate, title: 'Arbor Forest S01 + S02' }
  assert.notEqual(verifyOwn(sourceReference, { ...ownManifest, name: parentPack.title,
    files: [{ path: 'Arbor Forest S01 + S02/Arbor Forest - 01.mkv', length: 100000000 }]
  }, ownTarget, parentPack).verdict, 'verified', 'source-bound mixed parent pack still needs a target-specific file')
  for (const path of [
    `Arbor Forest S01 + S02/${title} - 01.mkv`,
    'Arbor Forest S01 + S02/Arbor Forest S02E01.mkv',
    'Arbor Forest S01 + S02/Arbor Forest S02/Arbor Forest - 01.mkv'
  ]) assert.equal(verifyOwn(sourceReference, { ...ownManifest, name: parentPack.title,
    files: [{ path, length: 100000000 }]
  }, ownTarget, parentPack).verdict, 'verified', `independent installment or single-season file ownership survives a broad container: ${path}`)
  assert.notEqual(verifyOwn(sourceReference, { ...ownManifest, name: parentPack.title,
    files: [{ path: `Season 01/Arbor Forest S01 + S02/Arbor Forest S02/${title} - 01.mkv`, length: 100000000 }]
  }, ownTarget, parentPack).verdict, 'verified', 'an inner season cannot erase an outer conflicting owner')
}
console.log('source-bound own installment regressions passed')
const cornerCandidate = { ...sourceCandidate, title: '「Group」 「Arbor」 「01-12」 「NVENC H.265」 「60fps」 「Batch」' }
const cornerManifest = { ...sourceManifest, name: cornerCandidate.title,
  files: [{ path: `${cornerCandidate.title}/「Group」 Arbor - 01 「H.265」 「60fps」.mkv`, length: 100000000 }] }
const cornerProof = (candidate = cornerCandidate, manifest = cornerManifest, reference = sourceReference) =>
  verifyBenchmarkTorrentManifest(candidate, sourceTarget, manifest, { selectedFileIndexes: [0], catalogReference: reference })
assert.equal(cornerProof().verdict, 'verified')
assert.notEqual(cornerProof(cornerCandidate, cornerManifest, null).verdict, 'verified')
for (const marker of ['Wrong Work', 'Side Story', 'OVA']) {
  assert.notEqual(cornerProof({ ...cornerCandidate, title: `${cornerCandidate.title} 「${marker}」` }).verdict, 'verified', 'corner brackets retain work-marker vetoes')
}
assert.notEqual(cornerProof(cornerCandidate, { ...cornerManifest,
  name: `${cornerCandidate.title} Unrelated Subtitle`, files: [{ ...cornerManifest.files[0],
    path: cornerManifest.files[0].path.replace(cornerCandidate.title, `${cornerCandidate.title} Unrelated Subtitle`) }]
}).verdict, 'verified')
const descriptiveTarget = { ...sourceTarget, year: 2020,
  relatedTitles: [{ id: 2, nodeType: 'ANIME', format: 'TV', titles: ['Arbor Other'] }] }
const descriptiveCandidate = { ...sourceCandidate, title: 'Arbor (2020) Dual Audio 1080p' }
const descriptiveManifest = { ...sourceManifest, name: 'Arbor (2020)',
  files: [{ path: 'Arbor (2020)/01. Those Who Challenge the Sun.mkv', length: 100000000 }] }
const descriptiveProof = (path = descriptiveManifest.files[0].path, reference = sourceReference, candidate = descriptiveCandidate) =>
  verifyBenchmarkTorrentManifest(candidate, descriptiveTarget, { ...descriptiveManifest,
    files: [{ ...descriptiveManifest.files[0], path }]
  }, { selectedFileIndexes: [0], catalogReference: reference })
assert.equal(descriptiveProof().verdict, 'verified')
assert.equal(descriptiveProof('Arbor (2020)/Episode 01 - A New Beginning.mkv').verdict, 'verified')
assert.notEqual(descriptiveProof(descriptiveManifest.files[0].path, null).verdict, 'verified')
for (const path of [
  'Arbor (2020)/An Unrelated Adventure.mkv',
  'Arbor (2020)/02. A New Beginning.mkv',
  'Arbor (2020)/01. Arbor Other.mkv',
  'Arbor (2020)/01. Side Story.mkv',
  'Arbor (2020)/OVA/01. A New Beginning.mkv',
  'Unknown Work/01. A New Beginning.mkv',
  'Arbor S01 + S02/01. A New Beginning.mkv'
]) assert.notEqual(descriptiveProof(path).verdict, 'verified', path)
assert.notEqual(descriptiveProof('Arbor (2020) Dual Audio Unknown Work 1080p/01. A New Beginning.mkv', sourceReference,
  { ...descriptiveCandidate, title: 'Arbor (2020) Dual Audio Unknown Work 1080p' }).verdict, 'verified')
assert.equal(descriptiveProof(descriptiveManifest.files[0].path, { ...sourceReference,
  json: JSON.stringify({ info_hash: hash, anidb_aid: 43 }) }).verdict, 'contradicted')
console.log('release typography and source-bound episode-title regressions passed')
const arcTarget = { ...sourceTarget, seasonHint: 3,
  rawSearchTitles: ['Arbor Forest: Rain Arc', 'Forest Chronicle: Rain District'],
  titles: ['Arbor Forest: Rain Arc', 'Forest Chronicle: Rain District'],
  relatedTitles: [{ id: 2, nodeType: 'ANIME', relationType: 'PREQUEL', format: 'TV', titles: ['Arbor Forest: Train Arc'] }] }
const arcCandidate = { ...sourceCandidate, title: 'Arbor Forest: Rain Arc | Forest Chronicle: Rain District [Dual Audio 10bit BD1080p]' }
const arcManifest = { ...sourceManifest, name: 'Arbor Forest Rain Arc', files: [{ path: 'Arbor Forest Rain Arc/Arbor Forest Rain Arc - 01.mkv', length: 100000000 }] }
const arcProof = (manifest = arcManifest, reference = sourceReference, candidate = arcCandidate) =>
  verifyBenchmarkTorrentManifest(candidate, arcTarget, manifest, { selectedFileIndexes: [0], catalogReference: reference })
assert.equal(arcProof().verdict, 'verified', 'a source-bound full arc title needs no guessed textual ancestry')
assert.notEqual(arcProof(arcManifest, null).verdict, 'verified')
for (const path of ['Arbor Forest - 01.mkv', 'Arbor Forest Train Arc - 01.mkv', 'Arbor Forest Rain Arc S02E01.mkv', 'Arbor Forest Rain Arc - 01 OVA.mkv']) {
  assert.notEqual(arcProof({ ...arcManifest, files: [{ path, length: 100000000 }] }).verdict, 'verified', path)
}
assert.notEqual(arcProof(arcManifest, sourceReference, { ...arcCandidate, title: 'Arbor Forest: Rain Arc | Unrelated Work' }).verdict, 'verified')
assert.equal(arcProof(arcManifest, { ...sourceReference, json: JSON.stringify({ info_hash: hash, anidb_aid: 43 }) }).verdict, 'contradicted')
const sharedBodyTarget = { ...sourceTarget, seasonHint: 2, rawSearchTitles: ['Arbor Forest'], titles: ['Arbor Forest'],
  relatedTitles: [{ id: 2, nodeType: 'ANIME', relationType: 'PREQUEL', format: 'TV', titles: ['Arbor Forest First Season'] }] }
assert.notEqual(verifyBenchmarkTorrentManifest({ ...sourceCandidate, title: 'Arbor Forest' }, sharedBodyTarget, {
  ...sourceManifest, name: 'Arbor Forest', files: [{ path: 'Arbor Forest/Arbor Forest - 01.mkv', length: 100000000 }]
}, { selectedFileIndexes: [0], catalogReference: sourceReference }).verdict, 'verified', 'season-stripped shared franchise names remain ambiguous')
const ordinalTarget = { ...sourceTarget, seasonHint: 2, rawSearchTitles: ['Arbor Forest 2nd Season'], titles: ['Arbor Forest 2nd Season'] }
const ordinalCandidate = { ...sourceCandidate, title: '[DB] Arbor Forest Second Season [Dual Audio 10bit BD1080p]' }
const ordinalManifest = { ...sourceManifest, name: 'Arbor Forest Second Season',
  files: [{ path: 'Arbor Forest Second Season/[DB]Arbor_Forest_Second_Season_-_01_(Dual_Audio_10bit_BD1080p_x265).mkv', length: 100000000 }] }
const ordinalProof = (manifest = ordinalManifest, reference = sourceReference) => verifyBenchmarkTorrentManifest(ordinalCandidate, ordinalTarget, manifest,
  { selectedFileIndexes: [0], catalogReference: reference })
assert.equal(ordinalProof().verdict, 'verified')
assert.notEqual(ordinalProof(ordinalManifest, null).verdict, 'verified', 'ordinal identity expansion is source-bound')
assert.notEqual(ordinalProof({ ...ordinalManifest, files: [{ ...ordinalManifest.files[0], path: `First Season/${ordinalManifest.files[0].path}` }] }).verdict, 'verified', 'spelled ordinal outer season cannot be erased')
assert.notEqual(ordinalProof({ ...ordinalManifest, files: [{ ...ordinalManifest.files[0], path: ordinalManifest.files[0].path.replace('BD1080p_x265', 'BD1080p_Unknown_Work_x265') }] }).verdict, 'verified')
console.log('source entry identity, shared season-body and ordinal regressions passed')
for (const dimensions of ['1920x1080', '1920 x 1080', '1920×1080']) {
  assert.equal(verify(`Example Saga S01/Example Saga S01E01 [BDRip ${dimensions} HEVC FLAC].mkv`).verdict, 'verified')
  assert.notEqual(verify(`Example Saga S01/Example Saga S01E01 [BDRip ${dimensions} Unknown Work HEVC FLAC].mkv`).verdict, 'verified')
}
const yearAliasTarget = { ...target, format: 'MOVIE', episodes: 1, year: 1997,
  rawSearchTitles: ['Princess Forest', 'Forest Chronicle (1997)'], titles: ['Princess Forest', 'Forest Chronicle (1997)'] }
const yearAliasProof = (title, inputTarget = yearAliasTarget) => verifyBenchmarkTorrentManifest({ title, infoHash: hash }, inputTarget, {
  infoHash: hash, name: title, files: [{ path: `${title}/${title}.mkv`, length: 1000000000 }]
}, { selectedFileIndexes: [0] })
assert.equal(yearAliasProof('Princess Forest (1997) [Dual Audio 1080p 10bit x265 DTS BD]').verdict, 'verified')
assert.equal(yearAliasProof('Forest Chronicle (1997)').verdict, 'verified', 'literal year-owning alias still matches')
assert.notEqual(yearAliasProof('Forest Chronicle').verdict, 'verified', 'year-owning alias cannot lose its identity year')
assert.notEqual(yearAliasProof('Princess Forest (1998)').verdict, 'verified', 'wrong metadata year cannot establish identity')
assert.notEqual(yearAliasProof('Unknown Forest (1997)').verdict, 'verified')
assert.notEqual(yearAliasProof('Princess Forest (1997) [Wrong Work]').verdict, 'verified')
const mappedFilm = { ...yearAliasTarget, mappedEpisode: 12 }
assert.equal(yearAliasProof('Princess Forest (1997)', mappedFilm).verdict, 'verified',
  'external franchise episode numbering does not make a film episodic')
assert.notEqual(yearAliasProof('Princess Forest (1997) OVA', mappedFilm).verdict, 'verified')
assert.notEqual(yearAliasProof('Unknown Forest (1997)', mappedFilm).verdict, 'verified')
assert.notEqual(yearAliasProof('Princess Forest (1998)', mappedFilm).verdict, 'verified')
assert.notEqual(yearAliasProof('Princess Forest (1997)', { ...mappedFilm, format: 'OVA' }).verdict,
  'verified', 'non-film extras still require their mapped episode identity')
assert.notEqual(yearAliasProof('Princess Forest (1997)', { ...mappedFilm, partHint: 2 }).verdict,
  'verified', 'a later theatrical part still requires its installment proof')
assert.ok(verifyBenchmarkCandidate({ title: 'Princess Forest OAV [BD]' }, mappedFilm)
  .conflicts.includes('extra_for_movie_target'))
assert.ok(verifyBenchmarkCandidate({ title: 'Princess Forest OVA [BD]' }, mappedFilm)
  .conflicts.includes('extra_for_movie_target'))
assert.ok(!verifyBenchmarkCandidate({ title: 'Princess Forest OVA [BD]' }, {
  ...mappedFilm, titles: ['Princess Forest OVA'], rawSearchTitles: ['Princess Forest OVA']
}).conflicts.includes('extra_for_movie_target'), 'title-owned OVA marker remains eligible')
assert.ok(!verifyBenchmarkCandidate({ title: 'Princess Forest Movie + OVA [BD]' }, mappedFilm)
  .conflicts.includes('extra_for_movie_target'), 'mixed film-and-extra packages need file adjudication')
const moviePartsTarget = { ...yearAliasTarget, rawSearchTitles: ['Princess Forest'], titles: ['Princess Forest'] }
const namedMovieTarget = { ...moviePartsTarget, title: 'Starlight Saga: Dawn Promise',
  rawSearchTitles: ['Starlight Saga: Dawn Promise', 'Starlight Saga the Movie: Dawn Promise'],
  titles: ['Starlight Saga: Dawn Promise'],
  relatedTitles: [{ id: 222, format: 'TV', titles: ['Starlight Saga'] },
    { id: 333, format: 'MOVIE', titles: ['Starlight Saga: Night Promise'] }] }
const movieInstallment = (title, file = title.replace(/\s*\[[^\]]+\]/g, '') + '.mkv') =>
  verifyBenchmarkTorrentManifest({ title, infoHash: hash }, namedMovieTarget,
    { infoHash: hash, name: file, files: [{ path: file, length: 1_700_000_000 }] },
    { selectedFileIndexes: [0] })
assert.equal(movieInstallment('[Group] Starlight Saga - Movie 01 (Dawn Promise) [BD 1080p]').verdict,
  'verified', 'numbered film heading and own subtitle identify the standalone movie')
for (const title of [
  '[Group] Starlight Saga - Movie 01 (Night Promise) [BD 1080p]',
  '[Group] Starlight Saga - Movie 01 (Unknown Work) [BD 1080p]',
  '[Group] Starlight Saga - 01 [BD 1080p]'
]) assert.notEqual(movieInstallment(title).verdict, 'verified', title)
assert.notEqual(movieInstallment('[Group] Starlight Saga - Movie 01 (Dawn Promise) [BD 1080p]',
  'Starlight Saga - Movie 01 (Night Promise).mkv').verdict, 'verified',
'a correct release listing cannot override a wrong selected film file')
const movieParts = (files, name = 'Princess Forest (01-04) Batch', inputTarget = moviePartsTarget) => verifyBenchmarkTorrentManifest(
  { title: name, infoHash: hash, isPack: true }, inputTarget,
  { infoHash: hash, name, files: files.map(path => ({ path: `${name}/${path}`, length: 500000000 })) },
  { selectedFileIndexes: [0] }
)
const movieComponents = movieParts(['Princess Forest - 01.mkv', 'Princess Forest - 02.mkv',
  'Princess Forest - 03.mkv', 'Princess Forest - 04.mkv'])
assert.equal(movieComponents.verdict, 'contradicted', 'one part cannot fulfill a film')
assert.ok(movieComponents.conflicts.includes('selected_file_movie_component_only'))
assert.equal(movieParts(['Princess Forest.mkv']).verdict, 'verified', 'a complete standalone film remains valid')
assert.equal(movieParts(['Princess Forest.mkv'], 'Princess Forest (01-04) Batch',
  { ...moviePartsTarget, mappedEpisode: 12 }).verdict, 'verified')
assert.equal(movieParts(['Princess Forest - 01.mkv', 'Princess Forest - 02.mkv',
  'Princess Forest - 03.mkv', 'Princess Forest - 04.mkv'], 'Princess Forest (01-04) Batch',
{ ...moviePartsTarget, mappedEpisode: 12 }).verdict, 'contradicted')
const separateFilms = movieParts(['Princess Forest Movie 1.mkv', 'Princess Forest Movie 2.mkv',
  'Princess Forest Movie 3.mkv'], 'Princess Forest All Movies')
assert.ok(!separateFilms.conflicts.includes('selected_file_movie_component_only'), 'distinct numbered films remain eligible for independent identity proof')
const mixedMovieAndEpisodes = verifyBenchmarkTorrentManifest(
  { title: 'Princess Forest Complete', infoHash: hash, isPack: true }, moviePartsTarget,
  { infoHash: hash, name: 'Princess Forest Complete', files: ['TV/Princess Forest - 01.mkv',
    'TV/Princess Forest - 02.mkv', 'TV/Princess Forest - 03.mkv', 'Movies/Princess Forest (1997).mkv']
    .map(path => ({ path, length: 500000000 })) }, { selectedFileIndexes: [3] })
assert.ok(!mixedMovieAndEpisodes.conflicts.includes('selected_file_movie_component_only'), 'a separately selected whole film in a mixed pack is not an episodic component')
console.log('mixed dimensions and alias-specific metadata year regressions passed')
const storyTarget = { ...sourceTarget, title: 'Arbor Forest: Dawn Crusaders', seasonHint: 2,
  rawSearchTitles: ['Arbor Forest: Dawn Crusaders', 'Arbor Forest Part 3: Dawn Crusaders'],
  titles: ['Arbor Forest: Dawn Crusaders'],
  relatedTitles: [{ id: 2, relationType: 'SEQUEL', titles: ['Arbor Forest: Dawn Crusaders 2nd Season', 'Arbor Forest Part 3: Dawn Crusaders Egypt'] }] }
const storyCandidate = { ...sourceCandidate, title: 'Arbor Forest: Dawn Crusaders [1080p]' }
const storyManifest = { ...sourceManifest, name: storyCandidate.title, files: [{ path: 'Arbor Forest: Dawn Crusaders - 01.mkv', length: 100000000 }] }
const storyProof = (inputTarget = storyTarget, reference = sourceReference) => verifyBenchmarkTorrentManifest(storyCandidate, inputTarget, storyManifest, { selectedFileIndexes: [0], catalogReference: reference })
assert.equal(storyProof().verdict, 'verified')
assert.notEqual(storyProof(storyTarget, null).verdict, 'verified')
assert.notEqual(storyProof({ ...storyTarget, partHint: 2 }).verdict, 'verified', 'explicit cour part remains authoritative')
assert.notEqual(storyProof({ ...storyTarget, title: 'Arbor Forest Part 3: Dawn Crusaders' }).verdict, 'verified', 'primary title part remains authoritative')
assert.notEqual(storyProof({ ...storyTarget, relatedTitles: [{ id: 2, relationType: 'SEQUEL', titles: ['Arbor Forest: Dawn Crusaders'] }] }).verdict, 'verified', 'exact shared sequel alias remains ambiguous')
for (const format of ['ONA', 'OVA', 'SPECIAL']) {
  const namedTarget = { ...sourceTarget, format, episodes: 1, seasonHint: null, extrasParentSeasonHint: null,
    rawSearchTitles: ['Arbor Forest: New Dawn'], titles: ['Arbor Forest: New Dawn'],
    relatedTitles: [{ id: 2, relationType: 'ALTERNATIVE', format: 'TV', titles: ['Arbor Forest'] }] }
  const namedCandidate = { ...sourceCandidate, title: 'Arbor Forest: New Dawn [1080p]' }
  const namedManifest = { ...sourceManifest, name: namedCandidate.title,
    files: [{ path: 'Arbor Forest: New Dawn/Arbor Forest: New Dawn - 01.mkv', length: 100000000 }] }
  const namedProof = (manifest = namedManifest, reference = sourceReference, inputTarget = namedTarget) =>
    verifyBenchmarkTorrentManifest(namedCandidate, inputTarget, manifest, { selectedFileIndexes: [0], catalogReference: reference })
  assert.equal(namedProof().verdict, 'verified', format)
  assert.notEqual(namedProof(namedManifest, null).verdict, 'verified')
  for (const path of ['Arbor Forest - 01.mkv', 'Unrelated Work - 01.mkv', 'Arbor Forest: New Dawn - 02.mkv', 'Arbor Forest: New Dawn/Arbor Forest - 01.mkv', 'Arbor Forest: New Dawn/OVA/Arbor Forest - 01.mkv', `Arbor Forest: New Dawn ${format === 'ONA' ? 'OVA' : 'ONA'} - 01.mkv`]) {
    assert.notEqual(namedProof({ ...namedManifest, files: [{ path, length: 100000000 }] }).verdict, 'verified', path)
  }
  assert.notEqual(namedProof(namedManifest, sourceReference, { ...namedTarget, rawSearchTitles: [`Arbor Forest ${format}`], titles: [`Arbor Forest ${format}`] }).verdict, 'verified', 'marker-stripped parent does not become independently named work')
  assert.notEqual(namedProof(namedManifest, sourceReference, { ...namedTarget, relatedTitles: [{ id: 2, relationType: 'ALTERNATIVE', titles: ['Arbor Forest: New Dawn'] }] }).verdict, 'verified', 'exact shared catalog title is insufficient')
  assert.notEqual(namedProof(namedManifest, sourceReference, { ...namedTarget, nextEpisode: 2, allowedEpisodes: [2], mappedEpisode: 7 }).verdict, 'verified', 'source identity does not override requested episode')
  const noSelectedFile = verifyBenchmarkTorrentManifest(namedCandidate, namedTarget, namedManifest,
    { selectedFileIndexes: [], catalogReference: sourceReference })
  assert.notEqual(noSelectedFile.verdict, 'verified')
  assert.ok(noSelectedFile.uncertainties.includes('delivery_selected_no_files'))
  assert.ok(!noSelectedFile.uncertainties.includes('selected_file_extra_identity_unproven'),
    'without a selected video, report the missing selection rather than claiming the file lacks extra identity')
  assert.notEqual(verifyBenchmarkTorrentManifest({ ...namedCandidate, title: 'Arbor Forest S01 + S02 + OVA' },
    { ...namedTarget, extrasParentSeasonHint: 2 }, { ...namedManifest, name: 'Arbor Forest S01 + S02 + OVA',
      files: [{ path: 'Arbor Forest S01 + S02 + OVA/Arbor Forest OVA - 01.mkv', length: 100000000 }] },
    { selectedFileIndexes: [0], catalogReference: sourceReference }).verdict, 'verified', 'mixed parent seasons cannot assign a generic extra')
  assert.notEqual(namedProof({ ...namedManifest, infoHash: 'f'.repeat(40) }).verdict, 'verified', 'native identity cannot excuse a swapped torrent')
  assert.equal(namedProof(namedManifest, { ...sourceReference, json: JSON.stringify({ info_hash: hash, anidb_aid: 43 }) }).verdict, 'contradicted')
}
console.log('shared story-arc ordinal and independently named extra regressions passed')
const subtitleTarget = { ...sourceTarget, rawSearchTitles: ['Arbor Forest'], titles: ['Arbor Forest'],
  relatedTitles: [{ id: 2, relationType: 'SIDE_STORY', titles: ['Arbor Forest Other'] }] }
const subtitleCandidate = { ...sourceCandidate, title: '[Group] Arbor Forest (EP 01-12) [BDRip 1920x1080p x264 FLAC]' }
const subtitleManifest = { ...sourceManifest, name: subtitleCandidate.title,
  files: [{ path: `${subtitleCandidate.title}/[Group] Arbor Forest - 01 - Herr Dr. Example (BDRip 1920x1080p x264 FLAC) [AB12CD34].mkv`, length: 100000000 }] }
const subtitleProof = (path = subtitleManifest.files[0].path, reference = sourceReference, inputTarget = subtitleTarget) =>
  verifyBenchmarkTorrentManifest(subtitleCandidate, inputTarget, { ...subtitleManifest, files: [{ path, length: 100000000 }] }, { selectedFileIndexes: [0], catalogReference: reference })
assert.equal(subtitleProof().verdict, 'verified')
assert.notEqual(subtitleProof(subtitleManifest.files[0].path, null).verdict, 'verified')
for (const path of [
  'Arbor - 01 - Herr Dr. Example.mkv', 'Wrong Work - 01 - Arbor Forest.mkv',
  'Arbor Forest - 02 - Herr Dr. Example.mkv', 'Arbor Forest - 01 - Arbor Forest Other.mkv',
  'Arbor Forest - 01 - Herr Dr. Example [OVA].mkv', 'Season 2/Arbor Forest - 01 - Herr Dr. Example.mkv',
  'Arbor Forest - 01 - Herr Dr. Example [BDRip 1920x1080p Unknown Work].mkv'
]) assert.notEqual(subtitleProof(path).verdict, 'verified', path)
assert.notEqual(subtitleProof(subtitleManifest.files[0].path, sourceReference, { ...subtitleTarget,
  relatedTitles: [{ id: 2, relationType: 'SEQUEL', titles: ['Arbor Forest'] }] }).verdict, 'verified', 'shared raw title cannot grant episode-subtitle interpretation')
console.log('source-bound complete-title episode subtitle regressions passed')
for (const technical of ['Upscaled', '1080p AI Upscale x265', 'AIUpscale', 'HEVC10 AAC2.0', 'AVC8 OPUS7.1',
  'BD 1080p x264 DTS-HD MA', 'BD 1080p x264 DTS HD MA']) {
  assert.equal(verify(`Example Saga S01/Example Saga S01E01 [${technical}].mkv`).verdict, 'verified', technical)
  assert.notEqual(verify(`Example Saga S01/Example Saga S01E01 [${technical} Unknown Work].mkv`).verdict, 'verified')
  if (/DTS/i.test(technical)) {
    assert.equal(verifyBenchmarkCandidate({ title: `[Group] Example Saga S01E01 [${technical}]`, infoHash: hash }, target).verdict, 'verified')
    assert.notEqual(verifyBenchmarkCandidate({ title: `[Group] Example Saga S01E01 [${technical} Side Story]`, infoHash: hash }, target).verdict, 'verified')
  }
}
const rangeCandidate = { title: 'Example Saga 001-24 (Seasons 1-2) [1080p]', infoHash: hash, isPack: true }
const rangeProof = (path, candidate = rangeCandidate) => verifyBenchmarkTorrentManifest(candidate, target, {
  infoHash: hash, name: candidate.title, files: [{ path: `${candidate.title}/${path}`, length: 100000000 }]
}, { selectedFileIndexes: [0] })
assert.equal(rangeProof('Example Saga S01/Example Saga S01E01.mkv').verdict, 'verified')
assert.notEqual(rangeProof('Example Saga - 01.mkv').verdict, 'verified', 'range cannot assign a bare file to its requested season')
assert.notEqual(rangeProof('Example Saga S02/Example Saga S01E01.mkv').verdict, 'verified')
assert.notEqual(rangeProof('Example Saga S01E02.mkv').verdict, 'verified')
assert.notEqual(rangeProof('Example Saga S01E01.mkv', { ...rangeCandidate, title: 'Example Saga (Seasons 1-2 Unknown Work)' }).verdict, 'verified')
assert.notEqual(rangeProof('Example Saga S01E01 [OVA].mkv').verdict, 'verified')
console.log('technical encode metadata and witnessed season-range regressions passed')
for (const title of ['Rebirth', 'Dawn']) {
  const shortExtraTarget = { ...sourceTarget, format: 'ONA', episodes: 1, seasonHint: null, extrasParentSeasonHint: null,
    rawSearchTitles: [title], titles: [title], relatedTitles: [{ id: 2, relationType: 'SEQUEL', titles: [`${title} Final Arc`] }] }
  const shortExtraCandidate = { ...sourceCandidate, title: `[Group] ${title} [1080p]` }
  const shortExtraManifest = { ...sourceManifest, name: shortExtraCandidate.title,
    files: [{ path: `${shortExtraCandidate.title}/[Group] ${title} - 01.mkv`, length: 100000000 }] }
  const shortExtraProof = (inputTarget = shortExtraTarget, reference = sourceReference) =>
    verifyBenchmarkTorrentManifest(shortExtraCandidate, inputTarget, shortExtraManifest, { selectedFileIndexes: [0], catalogReference: reference })
  assert.equal(shortExtraProof().verdict, 'verified', 'native full literal aliases use the same strength threshold across TV and ONA')
  assert.notEqual(shortExtraProof(shortExtraTarget, null).verdict, 'verified')
  assert.notEqual(shortExtraProof({ ...shortExtraTarget, relatedTitles: [{ id: 2, relationType: 'SEQUEL', titles: [title] }] }).verdict, 'verified', 'common four-character shared name remains ambiguous')
  assert.notEqual(verifyBenchmarkTorrentManifest({ ...shortExtraCandidate, title: 'ABC [1080p]' },
    { ...shortExtraTarget, rawSearchTitles: ['ABC'], titles: ['ABC'], relatedTitles: [] },
    { ...shortExtraManifest, name: 'ABC [1080p]', files: [{ path: 'ABC [1080p]/ABC - 01.mkv', length: 100000000 }] },
    { selectedFileIndexes: [0], catalogReference: sourceReference }).verdict, 'verified', 'a matching three-character common alias remains insufficient even with native source')
}
console.log('source-bound named-extra alias strength regressions passed')
const contentsTarget = { ...sourceTarget, year: 2020, rawSearchTitles: ['Example Saga'], titles: ['Example Saga'],
  relatedTitles: [{ id: 2, format: 'MOVIE', titles: ['Example Saga Moon Journey'] },
    { id: 3, format: 'OVA', titles: ['Example Saga Lost Chronicle'] },
    { id: 4, format: 'SPECIAL', titles: ['Example Saga Ancient Promise'] }] }
const contentsCandidate = { ...sourceCandidate, title: 'Example Saga Complete Series (Season 01 to 03+Movies+Specials+OVAs)' }
const contentsManifest = { ...sourceManifest, name: contentsCandidate.title,
  files: ['Season 01/Example Saga - 01.mkv', 'Movies/Example Saga Movie 1 - A Film.mkv',
    'Specials/Example Saga Special 1 - A Special.mkv', 'OVAs/Example Saga OVA 1 - An Extra.mkv']
    .map(path => ({ path: `${contentsCandidate.title}/${path}`, length: 100000000 })) }
const contentsProof = (manifest = contentsManifest, options = {}, candidate = contentsCandidate) =>
  verifyBenchmarkTorrentManifest(candidate, contentsTarget, manifest, { selectedFileIndexes: [0], catalogReference: sourceReference, ...options })
assert.equal(contentsProof().verdict, 'verified', 'unselected category witnesses prove container contents, not their individual catalog identity')
assert.notEqual(contentsProof(contentsManifest, { catalogReference: null }).verdict, 'verified')
assert.notEqual(contentsProof(contentsManifest, { wholePackFallback: true }).verdict, 'verified')
assert.notEqual(contentsProof(contentsManifest, { selectedFileIndexes: [3] }).verdict, 'verified', 'category witnesses are never selected-episode proof')
assert.notEqual(contentsProof({ ...contentsManifest, files: contentsManifest.files.slice(0, 3) }).verdict, 'verified', 'every listed category needs an actual video witness')
for (const first of ['Season 02/Example Saga - 01.mkv', 'Example Saga - 01.mkv', 'Season 01/Other Work - 01.mkv', 'Season 01/Example Saga - 02.mkv']) {
  assert.notEqual(contentsProof({ ...contentsManifest, files: [{ ...contentsManifest.files[0], path: `${contentsCandidate.title}/${first}` }, ...contentsManifest.files.slice(1)] }).verdict, 'verified', first)
}
assert.notEqual(contentsProof({ ...contentsManifest, files: contentsManifest.files.map((file, index) => index === 3 ? { ...file, path: file.path.replace('OVAs/Example Saga', 'OVAs/Other Work') } : file) }).verdict, 'verified', 'unrelated extras cannot witness this franchise contents')
assert.notEqual(contentsProof(contentsManifest, {}, { ...contentsCandidate, title: contentsCandidate.title.replace('+OVAs', '+Unknown Work') }).verdict, 'verified')
console.log('source-bound witnessed category range regressions passed')
const descriptorManifest = { ...contentsManifest, files: contentsManifest.files.map((file, index) => index ? file : {
  ...file, path: file.path.replace('Season 01/', 'Season 01 - Dawn Saga/')
}) }
assert.equal(contentsProof(descriptorManifest).verdict, 'verified')
assert.notEqual(contentsProof(descriptorManifest, { catalogReference: null }).verdict, 'verified')
for (const descriptor of ['Season 02 - Dawn Saga', 'Season 01 - Example Saga Moon Journey', 'Season 01 - OVA', 'Season 01 - Dawn Saga [Unknown Work]', 'Season 01 - Dawn Saga (1999)']) {
  assert.notEqual(contentsProof({ ...descriptorManifest, files: descriptorManifest.files.map((file, index) => index ? file : {
    ...file, path: file.path.replace('Season 01 - Dawn Saga', descriptor)
  }) }).verdict, 'verified', descriptor)
}
assert.notEqual(contentsProof({ ...descriptorManifest, files: descriptorManifest.files.map((file, index) => index ? file : {
  ...file, path: file.path.replace('/Example Saga - 01.mkv', '/Example - 01.mkv')
}) }).verdict, 'verified', 'a short prefix cannot borrow a descriptive season folder')
console.log('source-bound labelled season descriptor regressions passed')
{
const collectionTarget = { ...sourceTarget, anidbAid: 43, seasonHint: 2,
  rawSearchTitles: ['Arbor Forest Next'], titles: ['Arbor Forest Next'],
  relatedTitles: [{ id: 2, nodeType: 'ANIME', relationType: 'PREQUEL', format: 'TV', year: 2019, titles: ['Arbor Forest'] }] }
const collectionCandidate = { ...sourceCandidate, title: 'Arbor Forest S01 + S02', isPack: true }
const collectionManifest = { ...sourceManifest, name: collectionCandidate.title,
  files: [{ path: 'Arbor Forest S01 + S02/Arbor Forest S01E01.mkv', length: 100000000 },
    { path: 'Arbor Forest S01 + S02/Arbor Forest Next S02E01.mkv', length: 100000000 }] }
const collectionReference = { ...sourceReference, baseSeriesMapping: { version: 'ani-zip-base-series-mapping-v1',
  status: 'fetched', url: 'https://api.ani.zip/mappings?anilist_id=2', json: JSON.stringify({ mappings: { anilist_id: 2, anidb_id: 42 } }) } }
const collectionProof = (manifest = collectionManifest, reference = collectionReference, options = {}, candidate = collectionCandidate, inputTarget = collectionTarget) =>
  verifyBenchmarkTorrentManifest(candidate, inputTarget, manifest, { selectedFileIndexes: [1], catalogReference: reference, ...options })
const collectionResult = collectionProof()
assert.equal(collectionResult.verdict, 'verified')
assert.equal(collectionResult.catalogReference.status, 'mismatch', 'raw native assignment is never rewritten')
assert.equal(collectionResult.collectionReference.status, 'matched')
assert.equal(collectionResult.collectionReference.baseMemberFileIndex, 0)
assert.equal(collectionResult.collectionReference.targetMemberFileIndex, 1)
assert.equal(collectionProof(collectionManifest, sourceReference).verdict, 'contradicted')
assert.equal(collectionProof({ ...collectionManifest, files: [collectionManifest.files[1]] }, collectionReference, { selectedFileIndexes: [0] }).verdict, 'contradicted', 'target-only misassignment is not a collection')
assert.equal(collectionProof(collectionManifest, collectionReference, { selectedFileIndexes: [0] }).verdict, 'contradicted', 'base episode cannot become requested sequel')
assert.equal(collectionProof(collectionManifest, collectionReference, { wholePackFallback: true }).verdict, 'contradicted')
assert.equal(collectionProof(collectionManifest, collectionReference, { usedFileIndexHint: true }).verdict, 'contradicted')
assert.equal(collectionProof({ ...collectionManifest, name: 'Arbor Forest Next' }, collectionReference, {},
  { ...collectionCandidate, title: 'Arbor Forest Next' }).verdict, 'contradicted', 'flat mislabeled releases do not reconcile')
assert.equal(collectionProof({ ...collectionManifest, files: [{ ...collectionManifest.files[0], path: 'OVA/OVA/Arbor Forest S01E01.mkv' }, collectionManifest.files[1]] }).verdict, 'contradicted', 'an extra cannot witness ordinary prequel membership')
assert.equal(collectionProof(collectionManifest, { ...collectionReference, baseSeriesMapping: { ...collectionReference.baseSeriesMapping,
  json: JSON.stringify({ mappings: { anilist_id: 2, anidb_id: 99 } }) } }).verdict, 'contradicted')
assert.equal(collectionProof(collectionManifest, collectionReference, {}, collectionCandidate,
  { ...collectionTarget, relatedTitles: collectionTarget.relatedTitles.map(relation => ({ ...relation, relationType: 'SEQUEL' })) }).verdict, 'contradicted')
assert.equal(collectionProof(collectionManifest, collectionReference, {}, { ...collectionCandidate, title: 'Arbor Forest Next' }).collectionReference?.status, 'matched', 'broad immutable root remains collection evidence')
for (const path of ['Arbor Forest S01 + S02/Arbor Forest Next S02E02.mkv', 'Arbor Forest S01 + S02/Arbor Forest S02E01.mkv',
  'Arbor Forest S01 + S02/OVA/Arbor Forest Next S02E01.mkv']) {
  assert.notEqual(collectionProof({ ...collectionManifest, files: [collectionManifest.files[0], { ...collectionManifest.files[1], path }] }).verdict, 'verified', path)
}
const collectionContentsCandidate = { ...collectionCandidate, title: 'Arbor Forest (Season 1 + Season 2 + OVA)' }
const collectionContentsTarget = { ...collectionTarget, relatedTitles: [...collectionTarget.relatedTitles,
  { id: 3, format: 'OVA', relationType: 'SIDE_STORY', titles: ['Arbor Forest Extra Chronicle'] }] }
const collectionContentsManifest = { ...collectionManifest, name: collectionContentsCandidate.title,
  files: [...collectionManifest.files.map(file => ({ ...file, path: file.path.replace(collectionCandidate.title, collectionContentsCandidate.title) })),
    { path: `${collectionContentsCandidate.title}/Arbor Forest OVA/Arbor Forest OVA.mkv`, length: 100000000 }] }
assert.equal(collectionProof(collectionContentsManifest, collectionReference, {}, collectionContentsCandidate, collectionContentsTarget).verdict, 'verified')
assert.notEqual(collectionProof(collectionContentsManifest, collectionReference, {}, { ...collectionContentsCandidate,
  title: `${collectionContentsCandidate.title} Unknown Work` }, collectionContentsTarget).verdict, 'verified', 'collection membership cannot erase an unrelated trailing root subtitle')
console.log('base-bound collection membership regressions passed')
}
{
const entryTarget = { ...sourceTarget, title: 'Arbor Forest: Diamond Dawn', english: 'Forest Chronicle: Diamond Dawn',
  displayTitle: 'Arbor Forest: Diamond Dawn', seasonHint: 3,
  rawSearchTitles: ['Arbor Forest: Diamond Dawn', 'Forest Chronicle: Diamond Dawn', 'Arbor Forest Part 4: Diamond Dawn'],
  titles: ['Arbor Forest: Diamond Dawn'], relatedTitles: [] }
const entryCandidate = { ...sourceCandidate, title: 'Arbor Forest: Diamond Dawn [1080p]' }
const entryManifest = { ...sourceManifest, name: entryCandidate.title,
  files: [{ path: `${entryCandidate.title}/Arbor Forest: Diamond Dawn - 01.mkv`, length: 100000000 }] }
const entryProof = (inputTarget = entryTarget, manifest = entryManifest, reference = sourceReference) =>
  verifyBenchmarkTorrentManifest(entryCandidate, inputTarget, manifest, { selectedFileIndexes: [0], catalogReference: reference })
assert.equal(entryProof().verdict, 'verified', 'native unique own entry is not a fourth cour merely because of a secondary arc alias')
assert.notEqual(entryProof(entryTarget, entryManifest, null).verdict, 'verified')
assert.notEqual(entryProof({ ...entryTarget, partHint: 2 }).verdict, 'verified', 'explicit cour remains authoritative')
assert.notEqual(entryProof({ ...entryTarget, english: 'Forest Chronicle: Diamond Dawn Part 2' }).verdict, 'verified', 'primary English cour remains authoritative')
assert.notEqual(entryProof({ ...entryTarget, rawSearchTitles: ['Arbor Forest Part 2: Diamond Dawn', ...entryTarget.rawSearchTitles] }).verdict, 'verified', 'primary raw cour remains authoritative')
assert.notEqual(entryProof({ ...entryTarget, relatedTitles: [{ id: 2, relationType: 'PREQUEL', titles: ['Arbor Forest: Diamond Dawn'] }] }).verdict, 'verified', 'shared cour identity remains ambiguous')
assert.notEqual(entryProof(entryTarget, { ...entryManifest, files: [{ ...entryManifest.files[0], path: `${entryCandidate.title}/Arbor Forest Part 2: Diamond Dawn - 01.mkv` }] }).verdict, 'verified', 'explicit incompatible release part is not erased')
assert.notEqual(entryProof(entryTarget, { ...entryManifest, files: [{ ...entryManifest.files[0], path: `${entryCandidate.title}/Arbor Forest - 01.mkv` }] }).verdict, 'verified', 'abbreviated prefix is not exact own entry proof')
console.log('source-bound primary versus secondary part regressions passed')
}

// Explicit episode-label punctuation is syntax, not part of the work identity.
for (const label of ['Ep-01', 'Ep - 01', 'Episode-01', 'E-01', 'Ep–01', 'Ep—01']) {
  assert.equal(verify(`Example Saga/Example Saga ${label}.wmv`).verdict, 'verified', label)
}
for (const suffix of ['Ep-02', 'Ep-1987', 'Ep-1080p', 'Ep-01 Side Story', 'Ep--01']) {
  assert.notEqual(verify(`Example Saga/Example Saga ${suffix}.wmv`).verdict, 'verified', suffix)
}
assert.notEqual(verify('Example Saga/Another Work Ep-01.wmv').verdict, 'verified')
assert.notEqual(verify('Example Saga S02/Example Saga Ep-01.wmv').verdict, 'verified')
console.log('hyphenated explicit episode-label regressions passed')

for (const extension of ['wmv', 'ogv', 'm4v', 'mov', 'mkv', 'mp4']) {
  assert.equal(verify(`Example Saga/Example Saga Ep-01.${extension}`).verdict, 'verified', extension)
  assert.notEqual(verify(`Another Work/Another Work Ep-01.${extension}`).verdict, 'verified', extension)
}
assert.notEqual(verify('Example Saga/Example Saga Ep-01.wmv.exe').verdict, 'verified')

for (const source of ['FUNi-DL', 'Funimation-DL', 'DVDRip 480p Dual audio', 'DVDRip.480p', 'H264.AAC', 'Dual Audio_10bit_BD720p_x265']) {
  assert.equal(verify(`Example Saga S01/Example Saga - 01 [${source}][h.264][720p][AAC].mkv`).verdict, 'verified', source)
  for (const path of [
    `Example Saga S01/Another Work - 01 [${source}].mkv`,
    `Example Saga S01/Example Saga - 02 [${source}].mkv`,
    `Example Saga S02/Example Saga - 01 [${source}].mkv`,
    `Example Saga S01/Example Saga - 01 [${source} Side Story].mkv`,
    `Example Saga S01/Example Saga - 01 [${source} Another Work].mkv`,
    `Example Saga S01/Example Saga - 01 [${source}].mkv.exe`
  ]) assert.notEqual(verify(path).verdict, 'verified', path)
}
for (const source of ['FUNi', 'Funimation', 'OtherProvider-DL']) {
  assert.notEqual(verify(`Example Saga S01/Example Saga - 01 [${source}].mkv`).verdict, 'verified', source)
}
console.log('source-qualified distributor bracket regressions passed')

// An AniDB work-level binding must not turn episode 01 of a related TV run into
// the original extra. The selected file tree and release date are independent
// evidence; explicit OVA paths and genuine combined OVA+TV packs remain eligible.
{
  const base = { ...target, format: 'OVA', episodes: 3, year: 2001, seasonHint: null,
    relatedTitles: [{ id: 2, relationType: 'SEQUEL', format: 'TV', episodes: 26, year: 2003,
      titles: ['Example Saga The TV'] }] }
  const files = count => Array.from({ length: count }, (_, index) => ({
    path: `Example Saga/Example Saga - ${String(index + 1).padStart(2, '0')}.mkv`, length: 100000000
  }))
  const check = (inputTarget, manifestFiles, selectedTitle = 'Example Saga', pubDate = '2020-01-01') =>
    verifyBenchmarkTorrentManifest({ title: selectedTitle, infoHash: hash, pubDate }, inputTarget,
      { infoHash: hash, name: selectedTitle, files: manifestFiles }, { selectedFileIndexes: [0] })
  const reason = 'selected_file_related_series_identity_unproven'
  assert.ok(check(base, files(26)).uncertainties.includes(reason), 'a TV-sized serial pack cannot prove the older OVA')
  assert.ok(check({ ...base, format: 'ONA', episodes: 1 }, files(24)).uncertainties.includes(reason),
    'a one-shot ONA cannot borrow episode one of a later TV run')
  const alternative = { ...base, episodes: 1, year: 2020, relatedTitles: [
    { id: 3, relationType: 'ALTERNATIVE', format: 'TV', episodes: 12, year: 2024,
      titles: ['Example Saga (TV)'] }] }
  assert.ok(check(alternative, files(1), 'Example Saga - 01', '2024-04-09').uncertainties.includes(reason),
    'a generic single-file release published with the TV adaptation is not OVA proof')
  assert.ok(!check(alternative, [{ path: 'Example Saga OVA/Example Saga OVA - 01.mkv', length: 100000000 }],
    'Example Saga OVA - 01', '2024-04-09').uncertainties.includes(reason), 'a literal OVA path stays eligible')
  const mixed = { ...base, episodes: 6, year: 1996, relatedTitles: [
    { id: 4, relationType: 'SEQUEL', format: 'TV', episodes: 13, year: 1999,
      titles: ['Example Saga (TV)'] }] }
  assert.ok(!check(mixed, files(19)).uncertainties.includes(reason),
    'six original OVA episodes followed by 13 TV episodes are not automatically wrong')
console.log('selected extra versus related-series regressions passed')
}

// A primary ONA's base episodes may be bundled with a separately related special.
// The exception requires native work binding, a full literal file sequence and a
// catalogued special whose aliases explicitly assign the tail episode numbers.
{
  const base = { ...sourceTarget, format: 'ONA', episodes: 12, seasonHint: null,
    relatedTitles: [{ id: 2, relationType: 'SEQUEL', format: 'SPECIAL', episodes: 2,
      titles: ['Arbor Specials', 'Arbor Episode 13', 'Arbor Episode 14'] }] }
  const candidate = { ...sourceCandidate, title: 'Arbor + Special' }
  const manifest = { infoHash: hash, name: 'Arbor', files: Array.from({ length: 14 }, (_, index) => ({
    path: `Arbor/Arbor - ${String(index + 1).padStart(2, '0')}.mkv`, length: 100000000
  })) }
  const check = (inputTarget = base, inputManifest = manifest, reference = sourceReference,
    options = {}, inputCandidate = candidate) => verifyBenchmarkTorrentManifest(inputCandidate, inputTarget,
      inputManifest, { selectedFileIndexes: [0], catalogReference: reference, ...options })
  assert.equal(check().verdict, 'verified')
  assert.notEqual(check(base, manifest, null).verdict, 'verified')
  assert.notEqual(check(base, manifest, { ...sourceReference,
    json: JSON.stringify({ info_hash: hash, anidb_aid: 43 }) }).verdict, 'verified')
  assert.notEqual(check({ ...base, relatedTitles: [{ ...base.relatedTitles[0], relationType: 'PARENT' }] }).verdict, 'verified')
  assert.notEqual(check({ ...base, relatedTitles: [{ ...base.relatedTitles[0], format: 'TV' }] }).verdict, 'verified')
  assert.notEqual(check({ ...base, relatedTitles: [...base.relatedTitles,
    { id: 3, relationType: 'PREQUEL', format: 'TV', titles: ['Arbor TV'] }] }).verdict, 'verified')
  assert.notEqual(check({ ...base, relatedTitles: [{ ...base.relatedTitles[0],
    titles: ['Arbor Specials', 'Arbor Episode 13'] }] }).verdict, 'verified')
  assert.notEqual(check(base, { ...manifest, files: manifest.files.slice(0, 13) }).verdict, 'verified')
  assert.notEqual(check(base, { ...manifest, files: manifest.files.map((file, index) => index === 13
    ? { ...file, path: 'Arbor/Other Work - 14.mkv' } : file) }).verdict, 'verified')
  assert.notEqual(check(base, manifest, sourceReference, { selectedFileIndexes: [12] }).verdict, 'verified')
  assert.notEqual(check(base, manifest, sourceReference, { wholePackFallback: true }).verdict, 'verified')
  assert.notEqual(check(base, manifest, sourceReference, { usedFileIndexHint: true }).verdict, 'verified')
  assert.notEqual(check({ ...base, format: 'OVA' }).verdict, 'verified')
  assert.notEqual(check(base, manifest, sourceReference, {}, { ...candidate, title: 'Arbor + OVA' }).verdict, 'verified')
  console.log('standalone base ONA plus related special regressions passed')
}

// An ONA can be a complete primary series. Its exact native-work binding and
// complete S01 file sequence identify episode one without requiring an ONA
// marker; a mismatched work, season, episode, or parent-bound extra cannot.
{
  const ona = { ...target, format: 'ONA', seasonHint: null, anidbAid: 42,
    titles: ['Example Saga'], rawSearchTitles: ['Example Saga'], relatedTitles: [] }
  const candidate = { title: 'Example Saga', infoHash: hash, isPack: true }
  const manifest = { infoHash: hash, name: 'Example Saga S01',
    files: Array.from({ length: 12 }, (_, index) => ({
      path: `Example Saga S01/Example Saga S01E${String(index + 1).padStart(2, '0')}.mkv`,
      length: 100000000 })) }
  const reference = { version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
    url: animetoshoCatalogReferenceUrl(candidate), status: 'fetched',
    json: JSON.stringify({ info_hash: hash, anidb_aid: 42 }) }
  assert.equal(seasonalTargetIsExtra(ona), false)
  assert.equal(seasonalDeliveryPlan(ona, candidate.title).extrasTarget, false)
  const selected = seasonalManifestDeliverySelection(ona, candidate.title, manifest,
    { candidate, catalogReference: reference })
  assert.deepEqual(selected.selectedFileIndexes, [0])
  const check = (inputTarget = ona, inputManifest = manifest, inputReference = reference,
    selectedFileIndexes = [0]) => verifyBenchmarkTorrentManifest(candidate, inputTarget, inputManifest,
      { selectedFileIndexes, catalogReference: inputReference })
  assert.equal(check().verdict, 'verified')
  assert.equal(verifySeasonalRuntimeFileMapping(candidate, ona, manifest, 0, { catalogReference: reference }).verdict, 'verified')
  assert.notEqual(check(ona, manifest, null).verdict, 'verified', 'the unhinted season still needs exact native-work evidence')
  assert.equal(check(ona, manifest, { ...reference,
    json: JSON.stringify({ info_hash: hash, anidb_aid: 43 }) }).verdict, 'contradicted')
  assert.notEqual(check(ona, { ...manifest, files: manifest.files.map(file => ({
    ...file, path: file.path.replace(/S01/g, 'S02') })) }).verdict, 'verified')
  assert.notEqual(check(ona, { ...manifest, files: manifest.files.slice(0, 11) }).verdict, 'verified')
  assert.equal(check(ona, manifest, reference, [1]).verdict, 'contradicted')
  const parentOna = { ...ona, extrasParentSeasonHint: 1,
    relatedTitles: [{ relationType: 'PARENT', format: 'TV', titles: ['Example Saga'] }] }
  assert.equal(seasonalTargetIsExtra(parentOna), true)
  assert.equal(seasonalDeliveryPlan(parentOna, candidate.title).extrasTarget, true)
  assert.notEqual(check(parentOna).verdict, 'verified')
  assert.equal(seasonalTargetIsExtra({ ...ona, episodes: 1 }), true)
  console.log('primary serialized ONA and parent-bound controls passed')
}
{
  // Season evidence for later installments: an unshared literal subtitle is a season fact,
  // and a catalog row that files the installment under its validated TV prequel is set
  // aside only when the selected file independently proves the installment.
  const septem = { anilistId: 300, format: 'TV', seasonHint: 3, nextEpisode: 1, episodes: 24, allowedEpisodes: [1], year: 2019,
    title: 'Septem Peccata: Divina Ira', english: 'The Seven Sins: Wrath of the Gods',
    rawSearchTitles: ['Septem Peccata: Divina Ira', 'The Seven Sins: Wrath of the Gods'],
    titles: ['Septem Peccata: Divina Ira', 'The Seven Sins: Wrath of the Gods'],
    relatedTitles: [
      { id: 200, nodeType: 'ANIME', relationType: 'PREQUEL', format: 'TV', year: 2018, titles: ['Septem Peccata: Mandatorum Reditus', 'The Seven Sins: Revival of the Commandments'] },
      { id: 400, nodeType: 'ANIME', relationType: 'SEQUEL', format: 'TV', year: 2021, titles: ['Septem Peccata: Iudicium Draconis', 'The Seven Sins: Dragon Judgement'] }
    ] }
  const one = (title, inputTarget = septem) => verifyBenchmarkCandidate({ title, infoHash: hash }, inputTarget)
  const named = one('[Grp] Septem Peccata - Divina Ira - 01 [1080p].mkv')
  assert.equal(named.verdict, 'verified', 'unshared installment subtitle is season evidence')
  assert.ok(named.evidence.includes('distinctive_installment_alias'))
  assert.equal(one('[Grp] The Seven Sins - Wrath of the Gods - 01 [1080p].mkv').verdict, 'verified', 'any unshared alias spelling')
  assert.ok(one('[Grp] Septem Peccata - 01 [1080p].mkv').uncertainties.includes('unproven_missing_release_season'), 'bare franchise head')
  assert.notEqual(one('[Grp] Septem Peccata - Divina Ira - 02 [1080p].mkv').verdict, 'verified', 'wrong episode')
  assert.notEqual(one('[Grp] Septem Peccata - Iudicium Draconis - 01 [1080p].mkv').verdict, 'verified', 'sibling season subtitle')
  assert.notEqual(one('[Grp] Septem Peccata - Mandatorum Reditus - 01 [1080p].mkv').verdict, 'verified', 'prequel subtitle')
  assert.notEqual(one('[Grp] Septem Peccata - Divina Ira S01E01 [1080p].mkv').verdict, 'verified', 'explicit wrong season stays a veto')
  assert.notEqual(one('[Grp] Septem Peccata - Divina Ira Movie [1080p].mkv').verdict, 'verified', 'movie for TV target')
  assert.notEqual(one('[Grp] Septem Peccata - Divina Ira OVA - 01 [1080p].mkv').verdict, 'verified', 'OVA for TV target')
  assert.notEqual(one('[Grp] Septem Peccata - Divina Ira (2009) - 01 [1080p].mkv').verdict, 'verified', 'same title, different year')
  // Absolute alternative 14 is S3E01 only when the entry cannot have a local episode 14.
  const absolute = { ...septem, allowedEpisodes: [1, 14], absoluteEpisode: 14 }
  assert.equal(one('[Grp] Septem Peccata - Divina Ira - 14 [1080p].mkv', { ...absolute, episodes: 12 }).verdict, 'verified', 'absolute number beyond the entry')
  assert.ok(one('[Grp] Septem Peccata - Divina Ira - 14 [1080p].mkv', absolute).uncertainties.includes('unproven_missing_release_season'),
    'a 24-episode entry has its own local episode 14')
  assert.ok(one('[Grp] Septem Peccata - Divina Ira - 14 [1080p].mkv', { ...absolute, episodes: null }).uncertainties.includes('unproven_missing_release_season'),
    'unknown episode count cannot settle the numbering')
  for (const [label, relatedTitles] of [
    ['subtitle words shared with a side story', [...septem.relatedTitles, { id: 500, relationType: 'SIDE_STORY', format: 'ONA', titles: ['Septem Peccata: Divina Ira Minor'] }]],
    ['subtitle shared by a film', [...septem.relatedTitles, { id: 501, relationType: 'ALTERNATIVE', format: 'MOVIE', titles: ['Divina Ira'] }]]
  ]) {
    // The subtitle is no longer a season fact, but no related entry is named
    // `Septem Peccata: Divina Ira`, so the full name still owns its season.
    const result = one('[Grp] Septem Peccata - Divina Ira - 01 [1080p].mkv', { ...septem, relatedTitles })
    assert.ok(!result.evidence.includes('distinctive_installment_alias'), label)
    assert.equal(result.verdict, 'verified', label)
  }
  assert.ok(one('[Grp] Septem Peccata - Divina Ira - 01 [1080p].mkv', { ...septem, relatedTitles: [] })
    .uncertainties.includes('unproven_missing_release_season'), 'no relation graph')
  assert.ok(one('[Grp] Septem Peccata - Divina Ira - 01 [1080p].mkv', { ...septem, relatedTitles: [...septem.relatedTitles,
    { id: 502, relationType: 'SEQUEL', format: 'TV', titles: ['Septem Peccata: Divina Ira Season 2'] }] })
    .uncertainties.includes('unproven_missing_release_season'), 'a sequel season of the same name')
  // The OVA of the same installment keeps its own extra gates.
  assert.notEqual(one('[Grp] Septem Peccata - Divina Ira - 01 [1080p].mkv', { ...septem, format: 'OVA', episodes: 1 }).verdict, 'verified', 'OVA target')
  // TV arc that shares its exact alias with a film (`Mugen Ressha-hen` TV vs movie).
  const arcTv = { anilistId: 600, format: 'TV', seasonHint: 2, nextEpisode: 1, episodes: 7, allowedEpisodes: [1], year: 2021,
    rawSearchTitles: ['Kimetsu no Yaiba: Mugen Ressha-hen'], titles: ['Kimetsu no Yaiba: Mugen Ressha-hen'],
    relatedTitles: [{ id: 601, relationType: 'PREQUEL', format: 'TV', titles: ['Kimetsu no Yaiba'] },
      { id: 602, relationType: 'ALTERNATIVE', format: 'MOVIE', titles: ['Kimetsu no Yaiba: Mugen Ressha-hen'] }] }
  const arc = one('[Grp] Kimetsu no Yaiba - Mugen Ressha-hen - 01 [1080p].mkv', arcTv)
  assert.notEqual(arc.verdict, 'verified', 'movie/TV shared arc name')
  assert.ok(arc.uncertainties.includes('unproven_shared_relation_alias'))
  assert.notEqual(one('[Grp] Kimetsu no Yaiba - Mugen Ressha-hen (TV) - 01 [1080p].mkv', { ...arcTv,
    rawSearchTitles: ['Kimetsu no Yaiba: Mugen Ressha-hen (TV)'], titles: ['Kimetsu no Yaiba: Mugen Ressha-hen (TV)'] }).verdict,
  'verified', 'a TV suffix does not make a shared arc subtitle distinctive')
  // Remakes: the shared work name is never an installment subtitle.
  const remake = { anilistId: 700, format: 'TV', seasonHint: null, nextEpisode: 1, episodes: 148, allowedEpisodes: [1], year: 2011,
    rawSearchTitles: ['HUNTER×HUNTER (2011)'], titles: ['HUNTER×HUNTER (2011)'],
    relatedTitles: [{ id: 701, relationType: 'ALTERNATIVE', format: 'TV', year: 1999, titles: ['HUNTER×HUNTER'] }] }
  assert.notEqual(one('[Grp] Hunter x Hunter S01E01 [1080p].mkv', remake).verdict, 'verified', 'remake season claim')
  assert.notEqual(one('[Grp] Hunter x Hunter (2011) S02E01 [1080p].mkv', remake).verdict, 'verified', 'remake year plus season')
  const fruits = { anilistId: 800, format: 'TV', seasonHint: 2, nextEpisode: 1, episodes: 25, allowedEpisodes: [1], year: 2020,
    rawSearchTitles: ['Fruits Basket 2nd Season'], titles: ['Fruits Basket 2nd Season'],
    relatedTitles: [{ id: 801, relationType: 'PREQUEL', format: 'TV', year: 2019, titles: ['Fruits Basket (2019)', 'Fruits Basket 1st Season'] },
      { id: 802, relationType: 'ALTERNATIVE', format: 'TV', year: 2001, titles: ['Fruits Basket'] }] }
  assert.notEqual(one('[Grp] Fruits Basket - 01 [1080p].mkv', fruits).verdict, 'verified', 'remake franchise head')
  // An unsuffixed target never takes a later scene season from its name: `S03` may count
  // franchise seasons or seasons inside the named installment. Never a standalone film.
  const unsuffixed = { ...septem, seasonHint: null }
  assert.ok(one('[Grp] Septem Peccata Divina Ira S03E01 [1080p].mkv', unsuffixed).uncertainties.includes('unproven_season_for_unsuffixed_target'),
    'named installment with a later scene season')
  assert.ok(one('[Grp] Septem Peccata Divina Ira S02E01 [1080p].mkv', unsuffixed).uncertainties.includes('unproven_season_for_unsuffixed_target'),
    'a season inside the named installment')
  assert.ok(one('[Grp] Septem Peccata S03E01 [1080p].mkv', unsuffixed).uncertainties.includes('unproven_season_for_unsuffixed_target'))
  assert.notEqual(one('[Grp] Septem Peccata Divina Ira S01-S03 [1080p]', unsuffixed).verdict, 'verified', 'season span')
  assert.ok(one('Divina Ira S02E01.mkv', { ...unsuffixed, format: 'MOVIE', episodes: 1, rawSearchTitles: ['Divina Ira'], titles: ['Divina Ira'] })
    .uncertainties.includes('unproven_season_for_unsuffixed_target'), 'film never takes a scene season')
  assert.ok(one('[Grp] Septem Peccata Divina Ira S01E01 [1080p].mkv', unsuffixed).uncertainties.includes('unproven_season_for_unsuffixed_target'),
    'an entry with a prequel is not S01 by its own name')
  assert.notEqual(one('[Grp] Septem Peccata - Divina Ira Part 2 - 01 [1080p].mkv').verdict, 'verified', 'a cour marker restarts numbering')

  // A first-season root with no season fact never takes its sequel's S02E01 from a name the
  // sequel's sparse relation titles omit (`Psychic Princess` beside `Tongling Fei 2`).
  const root = { anilistId: 900, format: 'ONA', seasonHint: null, nextEpisode: 1, episodes: 16, allowedEpisodes: [1], year: 2018,
    title: 'Tongling Fei', english: 'Psychic Princess', rawSearchTitles: ['Tongling Fei', 'Psychic Princess'], titles: ['Tongling Fei', 'Psychic Princess'],
    relatedTitles: [{ id: 901, relationType: 'SEQUEL', format: 'ONA', titles: ['Tongling Fei 2'] }] }
  for (const path of ['[Grp] Psychic Princess S02E01 [1080p].mkv', '[Grp] Psychic Princess Season 2 - 01 [1080p].mkv',
    '[Grp] Psychic Princess 2nd Season - 01 [1080p].mkv', '[Grp] Psychic Princess S03E01 [1080p].mkv', '[Grp] Psychic Princess S01E01 [1080p].mkv']) {
    assert.ok(one(path, root).uncertainties.includes('unproven_season_for_unsuffixed_target'), path)
  }
  // Even a root whose English title carries words its sequel's relation titles lack.
  const rootNamed = { ...root, title: 'Ferrum Gladius', english: 'Ferrum Gladius: Demon Hunter',
    rawSearchTitles: ['Ferrum Gladius', 'Ferrum Gladius: Demon Hunter'], titles: ['Ferrum Gladius', 'Ferrum Gladius: Demon Hunter'],
    relatedTitles: [{ id: 902, relationType: 'SEQUEL', format: 'ONA', titles: ['Ferrum Gladius 2'] }] }
  assert.ok(one('[Grp] Ferrum Gladius Demon Hunter S02E01 [1080p].mkv', rootNamed).uncertainties.includes('unproven_season_for_unsuffixed_target'),
    'a root never takes S02 from its own subtitle')
  assert.equal(one('[Grp] Ferrum Gladius Demon Hunter S01E01 [1080p].mkv', rootNamed).verdict, 'verified', 'a root with no prequel is S01')

  // Later seasons whose synonyms carry a franchise-head spelling (`Mob Psycho Hyaku`), a
  // localized franchise title or a spin-off title the prequel's relation titles omit.
  const sequel = { anilistId: 910, format: 'TV', seasonHint: 2, nextEpisode: 1, episodes: 13, allowedEpisodes: [1], absoluteEpisode: 13, year: 2019,
    title: 'Mob Psycho 100 II', english: 'Mob Psycho 100 II',
    rawSearchTitles: ['Mob Psycho 100 II', 'Mob Psycho Hyaku', 'Sieu Railgun cua khoa hoc nao do', 'Konosuba : Une explosion dans ce monde merveilleux'],
    titles: ['Mob Psycho 100 II', 'Mob Psycho Hyaku'],
    relatedTitles: [{ id: 911, relationType: 'PREQUEL', format: 'TV', year: 2016, titles: ['Mob Psycho 100'] },
      { id: 912, relationType: 'SEQUEL', format: 'TV', year: 2022, titles: ['Mob Psycho 100 III'] }] }
  for (const path of ['[Grp] Mob Psycho Hyaku - 01 [1080p].mkv', '[Grp] Sieu Railgun cua khoa hoc nao do - 01 [1080p].mkv',
    '[Grp] Konosuba : Une explosion dans ce monde merveilleux ! - 01 [1080p].mkv']) {
    assert.ok(one(path, sequel).uncertainties.includes('unproven_missing_release_season'), path)
  }
  // A primary title that numbers its installment has no subtitle to borrow.
  assert.ok(one('[Grp] Mob Psycho Hyaku - 01 [1080p].mkv', { ...sequel, title: 'Mob Psycho Hyaku II' })
    .uncertainties.includes('unproven_missing_release_season'), 'numbered primary title')

  // A number in the subtitle is part of its name: `Road to 2002` is not `Road to Dream`.
  const road = { anilistId: 930, format: 'TV', seasonHint: 7, nextEpisode: 1, episodes: 52, allowedEpisodes: [1], year: 2001,
    title: 'Pila Ventus: Iter ad 2002', english: 'Pila Ventus', rawSearchTitles: ['Pila Ventus: Iter ad 2002', 'Pila Ventus: Iter ad Somnium'],
    titles: ['Pila Ventus: Iter ad 2002', 'Pila Ventus: Iter ad Somnium'],
    relatedTitles: [{ id: 931, relationType: 'ALTERNATIVE', format: 'TV', titles: ['Pila Ventus J'] }] }
  assert.equal(one('[Grp] Pila Ventus - Iter ad 2002 - 01 [1080p].mkv', road).verdict, 'verified', 'full numbered subtitle')
  assert.ok(one('[Grp] Pila Ventus - Iter ad Somnium - 01 [1080p].mkv', road).uncertainties.includes('unproven_missing_release_season'),
    'subtitle words without its number')

  // Cours and arcs named inside one entry: only the entry's own primary title is evidence,
  // and a local number above the prior-episode offset is also an absolute number.
  const tower = { anilistId: 920, format: 'TV', seasonHint: 2, nextEpisode: 1, episodes: 26, allowedEpisodes: [1, 14], absoluteEpisode: 14, year: 2024,
    title: 'Turris Dei 2nd Season', english: 'Turris Dei Season 2',
    rawSearchTitles: ['Turris Dei 2nd Season', 'Turris Dei Season 2', 'Turris Dei: Reditus Principis', 'Turris Dei: Bellum Officinae', 'Battle Frontier', 'Kabukifabula'],
    titles: ['Turris Dei 2nd Season', 'Turris Dei: Reditus Principis', 'Turris Dei: Bellum Officinae'],
    relatedTitles: [{ id: 921, relationType: 'PREQUEL', format: 'TV', year: 2020, titles: ['Turris Dei', 'Tower of God'] }] }
  for (const path of ['[Grp] Turris Dei - Bellum Officinae - 01 [1080p].mkv', '[Grp] Turris Dei - Reditus Principis - 01 [1080p].mkv',
    '[Grp] Battle Frontier - 01 [1080p].mkv', '[Grp] Kabukifabula - 01 [1080p].mkv']) {
    assert.ok(one(path, tower).uncertainties.includes('unproven_missing_release_season'), path)
  }
  const towerNamed = { ...tower, title: 'Turris Dei: Reditus Principis' }
  assert.equal(one('[Grp] Turris Dei - Reditus Principis - 01 [1080p].mkv', towerNamed).verdict, 'verified', 'primary installment title')
  assert.ok(one('[Grp] Turris Dei - Bellum Officinae - 01 [1080p].mkv', towerNamed).uncertainties.includes('unproven_missing_release_season'),
    'second-cour arc synonym')
  const towerLate = { ...towerNamed, nextEpisode: 14, absoluteEpisode: 27, allowedEpisodes: [14, 27] }
  assert.ok(one('[Grp] Turris Dei - Reditus Principis - 14 [1080p].mkv', towerLate).uncertainties.includes('unproven_missing_release_season'),
    'local 14 is also absolute S2E01')
  assert.equal(one('[Grp] Turris Dei - Reditus Principis - 27 [1080p].mkv', towerLate).verdict, 'verified', 'absolute beyond the entry')
  assert.ok(one('[Grp] Turris Dei - Reditus Principis - 14 [1080p].mkv', towerNamed).uncertainties.includes('unproven_missing_release_season'),
    'absolute 14 inside a 26-episode entry')

  // Catalog row filed under the validated TV prequel.
  const wars = { anilistId: 113, format: 'TV', seasonHint: 2, nextEpisode: 1, episodes: 11, allowedEpisodes: [1], year: 2021, anidbAid: 15305,
    rawSearchTitles: ['Petra Doctor: Bella Petrae', 'Petra Doctor Season 2'], titles: ['Petra Doctor: Bella Petrae', 'Petra Doctor Season 2'],
    relatedTitles: [{ id: 105, nodeType: 'ANIME', relationType: 'PREQUEL', format: 'TV', year: 2019, titles: ['Petra Doctor'] },
      { id: 142, nodeType: 'ANIME', relationType: 'SEQUEL', format: 'SPECIAL', year: 2022, titles: ['Petra Doctor: Navigator'] }] }
  const aid = value => ({ version: ANIMETOSHO_CATALOG_REFERENCE_VERSION, url: animetoshoCatalogReferenceUrl({ infoHash: hash }),
    status: 'fetched', json: JSON.stringify({ info_hash: hash.toUpperCase(), anidb_aid: value }) })
  const mapping = (anilistId, anidbId) => ({ version: 'ani-zip-base-series-mapping-v1', status: 'fetched',
    url: `https://api.ani.zip/mappings?anilist_id=${anilistId}`, json: JSON.stringify({ mappings: { anilist_id: anilistId, anidb_id: anidbId } }) })
  const prequelFiled = { ...aid(14491), baseSeriesMapping: mapping(105, 14491) }
  const filed = (path, reference = prequelFiled, inputTarget = wars, options = {}) => verifyBenchmarkTorrentManifest(
    { title: path, infoHash: hash }, inputTarget, { name: path, infoHash: hash, files: [{ path, length: 100000000 }] },
    { selectedFileIndexes: [0], catalogReference: reference, ...options })
  const downgraded = filed('[Grp] Petra Doctor - Bella Petrae - 01 [1080p].mkv')
  assert.equal(downgraded.verdict, 'verified', 'named installment sets aside a validated prequel filing')
  assert.equal(downgraded.catalogReference.status, 'mismatch', 'raw native assignment is never rewritten')
  assert.deepEqual(downgraded.catalogConflict, { status: 'unavailable', reason: 'validated_prequel_catalog_assignment',
    anidbAid: 14491, baseAnilistId: 105, baseAnidbAid: 14491 })
  assert.equal(filed('[Grp] Petra Doctor Season 2 - 01 [1080p].mkv').verdict, 'verified', 'explicit later season sets aside a validated prequel filing')
  // A group's `S02` beside a franchise head the target never spells with that season: the
  // file verifies on its own, but it does not outweigh the native row.
  const unspelledSeason = { ...wars, rawSearchTitles: ['Petra Doctor: Bella Petrae', 'Petra Doctor'], titles: ['Petra Doctor: Bella Petrae', 'Petra Doctor'],
    relatedTitles: [{ ...wars.relatedTitles[0], titles: ['Petra Doctor (2019)'] }, wars.relatedTitles[1]] }
  assert.equal(filed('[Grp] Petra Doctor S02E01 [1080p].mkv', null, unspelledSeason).verdict, 'verified', 'control: the file alone verifies')
  for (const [label, path, reference, inputTarget, options] of [
    ['no mapping receipt', '[Grp] Petra Doctor - Bella Petrae - 01 [1080p].mkv', aid(14491)],
    ['prequel maps to another AID', '[Grp] Petra Doctor - Bella Petrae - 01 [1080p].mkv', { ...aid(14491), baseSeriesMapping: mapping(105, 999) }],
    ['catalog names a non-prequel AID', '[Grp] Petra Doctor - Bella Petrae - 01 [1080p].mkv', { ...aid(17000), baseSeriesMapping: mapping(105, 14491) }],
    ['receipt for another anime', '[Grp] Petra Doctor - Bella Petrae - 01 [1080p].mkv', { ...aid(14491), baseSeriesMapping: mapping(142, 14491) }],
    ['base-season pack file', '[Grp] Petra Doctor - 01 [1080p].mkv', prequelFiled],
    ['explicit prequel season', '[Grp] Petra Doctor S01E01 [1080p].mkv', prequelFiled],
    ['wrong episode', '[Grp] Petra Doctor - Bella Petrae - 02 [1080p].mkv', prequelFiled],
    ['sibling special', '[Grp] Petra Doctor - Navigator - 01 [1080p].mkv', prequelFiled],
    ['no target season', '[Grp] Petra Doctor - Bella Petrae - 01 [1080p].mkv', prequelFiled, { ...wars, seasonHint: null }],
    ['two TV prequels', '[Grp] Petra Doctor - Bella Petrae - 01 [1080p].mkv', prequelFiled,
      { ...wars, relatedTitles: [...wars.relatedTitles, { id: 106, relationType: 'PREQUEL', format: 'TV', titles: ['Petra Doctor Zero'] }] }],
    ['split cour sharing the season', '[Grp] Petra Doctor Season 2 - 13 [1080p].mkv', prequelFiled,
      { ...wars, partHint: 2, allowedEpisodes: [13], relatedTitles: [{ ...wars.relatedTitles[0], titles: ['Petra Doctor Season 2'] }] }],
    ['prequel claims the same season', '[Grp] Petra Doctor Season 2 - 01 [1080p].mkv', prequelFiled,
      { ...wars, relatedTitles: [{ ...wars.relatedTitles[0], titles: ['Petra Doctor', 'Petra Doctor Season 2 Part 1'] }] }],
    ['indexer file hint', '[Grp] Petra Doctor - Bella Petrae - 01 [1080p].mkv', prequelFiled, wars, { usedFileIndexHint: true }],
    ['whole pack fallback', '[Grp] Petra Doctor - Bella Petrae - 01 [1080p].mkv', prequelFiled, wars, { wholePackFallback: true }],
    ['absolute number that is also a local episode', '[Grp] Petra Doctor - Bella Petrae - 12 [1080p].mkv', prequelFiled,
      { ...wars, episodes: 24, allowedEpisodes: [1, 12], absoluteEpisode: 12 }],
    // The catalog correctly files a first-season release; its franchise-head synonym is
    // missing from the prequel's relation titles but names no installment.
    ['franchise-head synonym under a correct prequel filing', '[Grp] Petra Medicus - 01 [1080p].mkv', prequelFiled,
      { ...wars, rawSearchTitles: [...wars.rawSearchTitles, 'Petra Medicus'], titles: [...wars.titles, 'Petra Medicus'] }],
    ['scene season the target never spells', '[Grp] Petra Doctor S02E01 [1080p].mkv', prequelFiled, unspelledSeason]
  ]) {
    const result = filed(path, reference, inputTarget, options)
    assert.notEqual(result.verdict, 'verified', label)
    assert.equal(result.catalogConflict, undefined, label)
  }
  const sibling = filed('[Grp] Petra Doctor - Navigator - 01 [1080p].mkv')
  assert.ok(sibling.conflicts.includes('catalog_reference_wrong_work'), 'unproven installment keeps the native contradiction')
  console.log('later-installment season evidence and prequel catalog filing regressions passed')
}
