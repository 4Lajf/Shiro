import assert from 'node:assert/strict'
import { packNumberingOffsets, seasonalTargetIsExtra, verifyBenchmarkCandidate, verifyBenchmarkTorrentManifest, verifySeasonalRuntimeFileMapping } from './benchmarkVerifier.js'
import { seasonPartPriorEpisodes } from './aliasOwnership.js'
import { ANIMETOSHO_CATALOG_REFERENCE_VERSION, animetoshoCatalogReferenceUrl, readCatalogReference } from './catalogReference.js'
import { seasonalDeliveryPlan, seasonalManifestDeliverySelection, seasonalRuntimeProofForCandidate, normalizeSeasonalRuntimeProof } from './deliveryPlan.js'
import baseFiled from './fixtures/baseFiled.corpus.mjs'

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
  // Step 2 removed the work-context family; round 14 restores its doubt generically: a folder inside the torrent
  // naming neither the target nor nothing (`unsettledFolder`) leaves the file's work open, though it vetoes nothing.
  const unrelated = verify(`Another Work S01/Example Saga - 01 [${metadata}].mkv`)
  assert.ok(unrelated.verdict === 'ambiguous' && unrelated.uncertainties.includes('selected_file_unproven_path_context_identity'), `unrelated folder, ${metadata}`)
  // A folder naming a related work keeps its veto.
  assert.notEqual(verify(`Example Saga Kai S01/Example Saga - 01 [${metadata}].mkv`, {
    relatedTitles: [{ id: 2, format: 'TV', relationType: 'ALTERNATIVE', episodes: 12, titles: ['Example Saga Kai'] }]
  }).verdict, 'verified', `related-work folder, ${metadata}`)
}
// Words no work answers to are not identity: an unknown bracket or distributor tag neither
// proves nor vetoes (identity-audit step 2; the alias-ownership check decides). Every member
// of master's negative loop is kept, flipped to the new expectation.
for (const unknown of ['Disney', 'Disney+', 'DSNP', 'SHAHID', 'Netflix', 'DSNPStory', 'UnknownService WEB-DL', 'SHAHID Alternate Cut']) {
  assert.equal(verify(`Example Saga S01/Example Saga - 01 [${unknown}].mkv`).verdict, 'verified', unknown)
}
// Step 2 flipped: a related work's whole title alone in a bracket was a claim (`unproven_related_bracket`);
// since round 11 only the words a related title adds are (the whole title read franchises' English names).
assert.equal(verify('Example Saga S01/Example Saga - 01 [Netflix WEB-DL].mkv', {
  relatedTitles: [{ id: 2, format: 'TV', relationType: 'ALTERNATIVE', titles: ['Netflix'] }]
}).verdict, 'verified', 'a related one-word title among distribution metadata')
assert.equal(verify('Example Saga S01/Example Saga - 01 [Netflix].mkv', {
  relatedTitles: [{ id: 2, format: 'TV', relationType: 'ALTERNATIVE', titles: ['Netflix'] }]
}).verdict, 'verified', 'the related title alone in its bracket')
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
for (const directory of ['NCOP', 'NCED', 'OP', 'Opening', 'Ending', 'Creditless Openings']) {
  const result = verify(`Example Saga S01/${directory}/Example Saga - S01E01.mkv`)
  assert.equal(result.verdict, 'contradicted')
  assert.ok(result.conflicts.includes('selected_file_work_kind_in_path'))
}
const openingTitle = { ...target, titles: ['The Opening'], rawSearchTitles: ['The Opening'] }
const openingResult = verifyBenchmarkTorrentManifest(
  { title: 'The Opening S01', infoHash: hash }, openingTitle,
  { infoHash: hash, name: 'The Opening S01', files: [{ path: 'The Opening/The Opening - S01E01.mkv', length: 100000000 }] },
  { selectedFileIndexes: [0] }
)
assert.ok(!openingResult.conflicts.includes('selected_file_work_kind_in_path'), 'title-owned Opening is a work name')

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
  assert.notEqual(verifyCollection(name, files, { selectedFileIndexes: [1] }).verdict, 'verified', 'movie is not TV episode')
  assert.notEqual(verifyCollection(name, ['Example Saga - S02E01.mkv', files[1]]).verdict, 'verified', 'wrong season')
  assert.notEqual(verifyCollection(name, ['Side Story/Example Saga - S01E01.mkv', files[1]]).verdict, 'verified', 'nested work context stays material')
  assert.notEqual(verifyCollection(name, files, { wholePackFallback: true }).verdict, 'verified')
}
const ovaCollectionTarget = { ...target, relatedTitles: [{ id: 2, titles: ['Example Saga Redial OVA'], format: 'OVA' }] }
assert.equal(verifyCollection('Example Saga (Season 1 + OVA)', ['Example Saga - 01.mkv', 'Example Saga Redial OVA.mkv'], {}, ovaCollectionTarget).verdict, 'verified')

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
  assert.equal(proof(candidate, manifest, sourceTarget, null).verdict, 'verified', 'an encoder tag needs no catalog binding')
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
  assert.equal(proof(manifest, sourceTarget, reference, [1]).verdict, 'contradicted', 'wrong episode')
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
  // A row filing a torrent of several videos under another work is unavailable as evidence (a pack of several works is filed under one
  // of them): neither a conflict nor a doubt, the files still proving the target by their own names. A single video's row names its work.
  const otherAid = { ...sourceReference, json: JSON.stringify({ info_hash: hash, anidb_aid: 43 }) }
  const packRow = proof(manifest, otherAid)
  assert.equal(packRow.verdict, 'verified', 'a pack row naming another work')
  assert.equal(packRow.catalogConflict?.reason, 'multi_video_catalog_mismatch')
  assert.ok(!packRow.conflicts.includes('catalog_reference_wrong_work') && !packRow.uncertainties.some((doubt) => doubt.startsWith('catalog_reference')))
  const lone = { ...manifest, files: manifest.files.slice(0, 1) }
  assert.equal(proof(lone).verdict, 'verified', 'the lone video under its own row')
  assert.ok(proof(lone, otherAid).conflicts.includes('catalog_reference_wrong_work'), 'a lone video filed under another work')
  assert.notEqual(proof({ ...manifest, files: manifest.files.map((file, index) => index === 0
    ? { ...file, path: `${base}[Repack]_[Old-m.3.3.w]_Other Work_Ep01.mkv` } : file) }, otherAid).verdict, 'verified', 'a pack row naming another work, the file too')
  assert.notEqual(proof(manifest, sourceReference, sourceTarget, [1]).verdict, 'verified')
  assert.notEqual(proof({ ...manifest, files: manifest.files.map((file, index) => index === 0
    ? { ...file, path: `${base}[Repack]_[Side Story]_Arbor_Ep01.mkv` } : file) }).verdict, 'verified')
  assert.notEqual(proof({ ...manifest, files: manifest.files.map((file, index) => index === 0
    ? { ...file, path: `${base}[Repack]_[Old-m.3.3.w]_Other Work_Ep01.mkv` } : file) }).verdict, 'verified')
}

// Anime Tosho filing a film's own file under its series (`stated_identity_over_catalog_filing`): the row yields only to a file
// that proves the film by itself where the lines also state the film's own year or kind of work. The name alone, a year or kind
// inside the film's own catalog name, another year or kind, a doubted file, or a torrent not the listed one keeps the row.
{
  const film = { anilistId: 7, format: 'MOVIE', year: 2015, episodes: 1, nextEpisode: 1, allowedEpisodes: [1], seasonHint: null, anidbAid: 500,
    title: 'Arbor: Nocturne', english: 'Arbor: Nocturne', rawSearchTitles: ['Arbor: Nocturne'], titles: ['Arbor: Nocturne'],
    relatedTitles: [{ id: 3, nodeType: 'ANIME', relationType: 'PARENT', format: 'TV', year: 2013, episodes: 12, titles: ['Arbor'] }] }
  const filed = (name, { inputTarget = film, aid = 42, manifestHash = hash } = {}) => {
    const candidate = { title: name, infoHash: hash }
    return verifyBenchmarkTorrentManifest(candidate, inputTarget, { name, infoHash: manifestHash, files: [{ path: `${name}.mkv`, length: 100000000 }] },
      { selectedFileIndexes: [0], catalogReference: { version: ANIMETOSHO_CATALOG_REFERENCE_VERSION, url: animetoshoCatalogReferenceUrl(candidate),
        status: 'fetched', json: JSON.stringify({ info_hash: manifestHash, anidb_aid: aid }) } })
  }
  for (const name of ['[Grp] Arbor - Nocturne (2015) [1080p]', '[Grp] Arbor - Nocturne [Movie] [1080p]']) {
    const result = filed(name)
    assert.equal(result.verdict, 'verified', name)
    assert.deepEqual(result.conflicts, [], name)
    assert.equal(result.catalogConflict?.reason, 'stated_identity_over_catalog_filing', name)
    assert.equal(result.catalogConflict?.anidbAid, 42, name)
  }
  // A remake answering to the same name: the year is all that tells them apart, and the row naming another work outweighs it.
  const remade = { ...film, relatedTitles: [...film.relatedTitles,
    { id: 9, nodeType: 'ANIME', relationType: 'ALTERNATIVE', format: 'MOVIE', year: 2020, episodes: 1, titles: ['Arbor: Nocturne (2020)'] }] }
  const kindInName = { ...film, title: 'Arbor Movie: Nocturne', english: 'Arbor Movie: Nocturne', rawSearchTitles: ['Arbor Movie: Nocturne'], titles: ['Arbor Movie: Nocturne'] }
  for (const [label, name, options] of [
    ['the name alone', '[Grp] Arbor - Nocturne [1080p]'],
    ['another year', '[Grp] Arbor - Nocturne (2013) [1080p]'],
    ['another kind of work', '[Grp] Arbor - Nocturne [OVA] [1080p]'],
    ['a kind word inside the own catalog name', '[Grp] Arbor Movie - Nocturne [1080p]', { inputTarget: kindInName }],
    ['the series named with the film\'s year', '[Grp] Arbor (2015) [1080p]'],
    ['a name a remake shares, told apart by the year alone', '[Grp] Arbor - Nocturne (2015) [1080p]', { inputTarget: remade }],
    ['a torrent other than the one listed', '[Grp] Arbor - Nocturne (2015) [1080p]', { manifestHash: 'f'.repeat(40) }]
  ]) {
    const result = filed(name, options)
    assert.notEqual(result.verdict, 'verified', label)
    assert.notEqual(result.catalogConflict?.reason, 'stated_identity_over_catalog_filing', label)
  }
  assert.ok(filed('[Grp] Arbor - Nocturne [1080p]').conflicts.includes('catalog_reference_wrong_work'), 'the name alone keeps the row')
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
assert.notEqual(seasonFolderProof(seasonFolderPath, { ...seasonFolderReference,
  json: JSON.stringify({ info_hash: hash, anidb_aid: 6258 }) }).verdict, 'verified', 'wrong catalog work is vetoed')
for (const path of [
  '[MiniMTBB] K-ON! S2 (BD 1080p)/[MiniMTBB] K-ON! - 01.mkv',
  '[MiniMTBB] K-ON! S1 (BD 1080p)/[MiniMTBB] K-ON! - 02.mkv',
  '[MiniMTBB] K-ON! S1 (BD 1080p)/[MiniMTBB] K-ON! OVA - 01.mkv'
]) assert.notEqual(seasonFolderProof(path).verdict, 'verified', `folder proof rejects ${path}`)
{
  // A seasonless target (an ONA with no frozen season) is its own first installment when no serial prequel precedes it:
  // `Love Between Fairy and Devil - Season 1/Episode - 01.mkv` names episode 1 of the ONA by its folder.
  const ona = { ...target, format: 'ONA', seasonHint: null, title: 'Cang Lan Jue', english: 'Love Between Fairy and Devil', rawSearchTitles: ['Cang Lan Jue', 'Love Between Fairy and Devil'],
    titles: ['Cang Lan Jue', 'Love Between Fairy and Devil'], relatedTitles: [{ id: 2, relationType: 'SEQUEL', format: 'ONA', titles: ['Cang Lan Jue Part 2'] }] }
  const onaProof = (path, inputTarget = ona) => verifyBenchmarkTorrentManifest({ title: '[WEB] Love Between Fairy and Devil - Season 1 [1080P]', infoHash: hash, isPack: true },
    inputTarget, { infoHash: hash, name: path.split('/')[0], files: [{ path, length: 900000000 }] }, { selectedFileIndexes: [0] })
  assert.equal(onaProof('Love Between Fairy and Devil - Season 1/Episode - 01.mkv').verdict, 'verified', 'seasonless ONA, Season 1 folder')
  for (const path of ['Love Between Fairy and Devil - Season 2/Episode - 01.mkv', 'Love Between Fairy and Devil - Season 1/Episode - 02.mkv',
    'Another Work - Season 1/Episode - 01.mkv']) assert.notEqual(onaProof(path).verdict, 'verified', path)
  // After a serial prequel, a target with no frozen season is no folder's Season 1.
  const sequel = { ...ona, relatedTitles: [{ id: 3, relationType: 'PREQUEL', format: 'ONA', episodes: 12, titles: ['Cang Lan Jue Prologue'] }] }
  assert.notEqual(onaProof('Love Between Fairy and Devil - Season 1/Episode - 01.mkv', sequel).verdict, 'verified', 'serial prequel, no season hint')
}
const verifySource = (reference = sourceReference, manifest = sourceManifest, inputTarget = sourceTarget) =>
  verifyBenchmarkTorrentManifest(sourceCandidate, inputTarget, manifest, { selectedFileIndexes: [0], catalogReference: reference })
assert.equal(verifySource().verdict, 'verified', 'hash-bound source resolves short literal alias')
// A short name proves identity on its own; the ownership check, not its length, decides.
assert.equal(verifySource(null).verdict, 'verified', 'a short unshared name needs no source binding')
assert.notEqual(verifySource(null, sourceManifest, { ...sourceTarget,
  relatedTitles: [{ id: 2, format: 'TV', episodes: 12, titles: ['Arbor'] }] }).verdict, 'verified', 'a short name another work answers to stays ambiguous')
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
for (const marker of ['Side Story', 'OVA']) {
  assert.notEqual(verifySource(sourceReference, {
    ...sourceManifest, files: [{ path: `Arbor S01/Arbor - 01 [${marker}].mkv`, length: 100000000 }]
  }).verdict, 'verified', `source cannot erase ${marker}`)
}
// Step 2 flipped: words no catalogued work answers to (`[Wrong Work]`, a bare `[Remake]`) are
// not identity (bracketed-title family removed after the 2026-10-10 audit: it cost ~400 true
// releases per half to stop 23-46 false positives the ownership check also stops).
for (const marker of ['Wrong Work', 'Remake']) {
  assert.equal(verifySource(sourceReference, {
    ...sourceManifest, files: [{ path: `Arbor S01/Arbor - 01 [${marker}].mkv`, length: 100000000 }]
  }).verdict, 'verified', `uncatalogued ${marker}`)
}
// A remake the catalog relates answers to the same name: `[Remake]` cannot make it this entry's.
assert.notEqual(verifySource(null, {
  ...sourceManifest, files: [{ path: 'Arbor S01/Arbor - 01 [Remake].mkv', length: 100000000 }]
}, { ...sourceTarget, relatedTitles: [{ id: 2, format: 'TV', relationType: 'ALTERNATIVE', episodes: 24, year: 2020, titles: ['Arbor (2020)'] }] }).verdict,
'verified', 'a related remake owns the name')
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
assert.equal(verify('Example Saga S01/Example Saga - 01 [10 bits DD].mkv').verdict, 'verified')
const dottedCandidate = { ...sourceCandidate, title: 'Arbor.S01.1080p.Blu-Ray.10-Bit.Dual-Audio.FLAC.x265-Group' }
const dottedManifest = { infoHash: hash, name: dottedCandidate.title, files: [{ path: `${dottedCandidate.title}/Arbor.S01E01.1080p.Blu-Ray.10-Bit.Dual-Audio.FLAC.x265-Group.mkv`, length: 100000000 }] }
const dottedProof = (manifest = dottedManifest, reference = sourceReference) => verifyBenchmarkTorrentManifest(dottedCandidate, sourceTarget, manifest, { selectedFileIndexes: [0], catalogReference: reference })
assert.equal(dottedProof().verdict, 'verified')
for (const word of ['SideStory']) assert.notEqual(dottedProof({ ...dottedManifest,
  files: [{ ...dottedManifest.files[0], path: dottedManifest.files[0].path.replace('FLAC.x265-Group.mkv', `FLAC.${word}.x265-Group.mkv`) }]
}).verdict, 'verified')
assert.equal(dottedProof({ ...dottedManifest, files: [{ ...dottedManifest.files[0], path: dottedManifest.files[0].path.replace('S01E01', 'S02E01') }] }).verdict, 'contradicted')
const repeatedTitleManifest = { ...dottedManifest, files: [{
  path: 'Arbor.S01.BluRay.1080p.x265-Group/Arbor.S01E01.Arbor.BluRay.1080p.Opus2.0.H.265-Group.mkv',
  length: 100000000
}] }
assert.equal(dottedProof(repeatedTitleManifest).verdict, 'verified', 'an exact repeated owner title is a scene episode label')
for (const replacement of ['Arbor.SideStory']) assert.notEqual(dottedProof({
  ...repeatedTitleManifest, files: [{ ...repeatedTitleManifest.files[0],
    path: repeatedTitleManifest.files[0].path.replace('S01E01.Arbor.', `S01E01.${replacement}.`) }]
}).verdict, 'verified', 'a different repeated work must retain its identity veto')
console.log('scene and native-relation regressions passed')
for (const codec of ['Opus2.0.H.265', 'FLAC2.0.H.264', 'AAC5.1.x265']) {
  const manifest = { ...dottedManifest, files: [{ ...dottedManifest.files[0], path: dottedManifest.files[0].path.replace('FLAC.x265', codec) }] }
  assert.equal(dottedProof(manifest).verdict, 'verified', codec)
}
const romanizedTarget = { ...sourceTarget, titles: ['Arbor wo Minai'], rawSearchTitles: ['Arbor wo Minai'] }
const romanizedCandidate = { ...sourceCandidate, title: 'Arbor o Minai S01' }
const romanizedManifest = { ...sourceManifest, name: romanizedCandidate.title, files: [{ path: 'Arbor o Minai S01/Arbor o Minai - 01.mkv', length: 100000000 }] }
const romanizedProof = (reference = sourceReference, manifest = romanizedManifest) => verifyBenchmarkTorrentManifest(romanizedCandidate, romanizedTarget, manifest, { selectedFileIndexes: [0], catalogReference: reference })
assert.equal(romanizedProof().verdict, 'verified')
// The particle's two spellings are one name with or without a source reference (round 16 fix pass 3).
assert.equal(romanizedProof(null).verdict, 'verified')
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
    assert.notEqual(verifyOwn(null, ownManifest, withSibling(['Arbor Forest Root A'])).verdict,
      'verified', 'a sibling answering to the same name could hold the episode')
  } else if (qualifier === 'II') {
    // `II` is the season, read like `S2`; the prequel answers only to the bare name.
    assert.equal(verifyOwn(null).verdict, 'verified', 'a season numeral names this installment')
  } else {
    // `Arbor Forest √A` is a name no related entry carries, season words aside.
    assert.equal(verifyOwn(null).verdict, 'verified', 'an unshared literal title owns its installment')
  }
  assert.equal(verifyOwn({ ...sourceReference, json: JSON.stringify({ info_hash: hash, anidb_aid: 43 }) }).verdict, 'contradicted')
  assert.notEqual(verifyOwn(sourceReference, { ...ownManifest, files: [{ ...ownManifest.files[0], path: `Arbor Forest - 01.mkv` }] }).verdict, 'verified', 'bare parent file cannot borrow the package source identity')
  assert.notEqual(verifyOwn(sourceReference, { ...ownManifest, files: [{ ...ownManifest.files[0], path: `${title} S03E01.mkv` }] }).verdict, 'verified', 'explicit wrong season remains a veto')
  // Season 1 of a title stating no season that no related work answers to is a streamer numbering that title on its own
  // (`ownTitleSeasonOne`); a title stating its season (`II`) keeps the veto.
  if (qualifier === 'II') {
    assert.notEqual(verifyOwn(sourceReference, { ...ownManifest, files: [{ ...ownManifest.files[0], path: `${title} S01E01.mkv` }] }).verdict, 'verified', 'season 1 of a title stating season 2')
  } else if (qualifier === 'Root A') {
    assert.equal(verifyOwn(sourceReference, { ...ownManifest, files: [{ ...ownManifest.files[0], path: `${title} S01E01.mkv` }] }).verdict, 'verified', 'season 1 of an unshared own title')
  }
  assert.notEqual(verifyOwn(sourceReference, { ...ownManifest, files: [{ ...ownManifest.files[0], path: `${title} - 02.mkv` }] }).verdict, 'verified')
  for (const related of [
    { ...ownTarget.relatedTitles[0], nodeType: 'MANGA' },
    { ...ownTarget.relatedTitles[0], format: 'MOVIE' },
    { ...ownTarget.relatedTitles[0], relationType: 'SEQUEL' }
  ]) assert.equal(verifyOwn(sourceReference, ownManifest, { ...ownTarget, relatedTitles: [related] }).verdict, 'verified', 'exact source and own literal identity do not require guessed ancestry')
  const parentPack = { ...ownCandidate, title: 'Arbor Forest S01 + S02' }
  assert.notEqual(verifyOwn(sourceReference, { ...ownManifest, name: parentPack.title,
    files: [{ path: 'Arbor Forest S01 + S02/Arbor Forest - 01.mkv', length: 100000000 }]
  }, ownTarget, parentPack).verdict, 'verified', 'source-bound mixed parent pack still needs a target-specific file')
  for (const path of [
    `Arbor Forest S01 + S02/${title} - 01.mkv`,
    'Arbor Forest S01 + S02/Arbor Forest S02E01.mkv',
    'Arbor Forest S01 + S02/Arbor Forest S02/Arbor Forest - 01.mkv'
  ]) if (qualifier === 'II' || path.includes(title)) assert.equal(verifyOwn(sourceReference, { ...ownManifest, name: parentPack.title,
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
for (const marker of ['Side Story', 'OVA']) {
  assert.notEqual(cornerProof({ ...cornerCandidate, title: `${cornerCandidate.title} 「${marker}」` }).verdict, 'verified', 'corner brackets retain work-marker vetoes')
}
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
for (const path of [
  'Arbor (2020)/An Unrelated Adventure.mkv',
  'Arbor (2020)/02. A New Beginning.mkv',
  'Arbor (2020)/01. Arbor Other.mkv',
  'Arbor (2020)/01. Side Story.mkv',
  'Arbor (2020)/OVA/01. A New Beginning.mkv',
  'Unknown Work/01. A New Beginning.mkv',
  'Arbor S01 + S02/01. A New Beginning.mkv'
]) assert.notEqual(descriptiveProof(path).verdict, 'verified', path)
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
for (const path of ['Arbor Forest - 01.mkv', 'Arbor Forest Train Arc - 01.mkv', 'Arbor Forest Rain Arc S02E01.mkv', 'Arbor Forest Rain Arc - 01 OVA.mkv']) {
  assert.notEqual(arcProof({ ...arcManifest, files: [{ path, length: 100000000 }] }).verdict, 'verified', path)
}
assert.equal(arcProof(arcManifest, { ...sourceReference, json: JSON.stringify({ info_hash: hash, anidb_aid: 43 }) }).verdict, 'contradicted')
const ordinalTarget = { ...sourceTarget, seasonHint: 2, rawSearchTitles: ['Arbor Forest 2nd Season'], titles: ['Arbor Forest 2nd Season'] }
const ordinalCandidate = { ...sourceCandidate, title: '[DB] Arbor Forest Second Season [Dual Audio 10bit BD1080p]' }
const ordinalManifest = { ...sourceManifest, name: 'Arbor Forest Second Season',
  files: [{ path: 'Arbor Forest Second Season/[DB]Arbor_Forest_Second_Season_-_01_(Dual_Audio_10bit_BD1080p_x265).mkv', length: 100000000 }] }
const ordinalProof = (manifest = ordinalManifest, reference = sourceReference) => verifyBenchmarkTorrentManifest(ordinalCandidate, ordinalTarget, manifest,
  { selectedFileIndexes: [0], catalogReference: reference })
assert.equal(ordinalProof().verdict, 'verified')
assert.equal(ordinalProof(ordinalManifest, null).verdict, 'verified', '`Second Season` and `2nd Season` are one canonical name')
assert.notEqual(ordinalProof({ ...ordinalManifest, files: [{ ...ordinalManifest.files[0], path: `First Season/${ordinalManifest.files[0].path}` }] }).verdict, 'verified', 'spelled ordinal outer season cannot be erased')
console.log('source entry identity, shared season-body and ordinal regressions passed')
for (const dimensions of ['1920x1080', '1920 x 1080', '1920×1080']) {
  assert.equal(verify(`Example Saga S01/Example Saga S01E01 [BDRip ${dimensions} HEVC FLAC].mkv`).verdict, 'verified')
}
const yearAliasTarget = { ...target, format: 'MOVIE', episodes: 1, year: 1997,
  rawSearchTitles: ['Princess Forest', 'Forest Chronicle (1997)'], titles: ['Princess Forest', 'Forest Chronicle (1997)'] }
const yearAliasProof = (title, inputTarget = yearAliasTarget) => verifyBenchmarkTorrentManifest({ title, infoHash: hash }, inputTarget, {
  infoHash: hash, name: title, files: [{ path: `${title}/${title}.mkv`, length: 1000000000 }]
}, { selectedFileIndexes: [0] })
assert.equal(yearAliasProof('Princess Forest (1997) [Dual Audio 1080p 10bit x265 DTS BD]').verdict, 'verified')
assert.equal(yearAliasProof('Forest Chronicle (1997)').verdict, 'verified', 'literal year-owning alias still matches')
assert.notEqual(yearAliasProof('Princess Forest (1998)').verdict, 'verified', 'wrong metadata year cannot establish identity')
assert.notEqual(yearAliasProof('Unknown Forest (1997)').verdict, 'verified')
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
// The film's OVA, however spelled, is another work: never the film.
assert.notEqual(verifyBenchmarkCandidate({ title: 'Princess Forest OAV [BD]' }, mappedFilm).verdict, 'verified')
assert.notEqual(verifyBenchmarkCandidate({ title: 'Princess Forest OVA [BD]' }, mappedFilm).verdict, 'verified')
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
{
  // A film collection numbered by place (`[Anime Time] Kara No Kyoukai - Full Series [All Movie]`: `07 Kara No Kyoukai - Satsujin
  // Kousatsu (Kou)-8.mkv`): a file whose own name holds the target's or a related film's whole title is that film, not an episode.
  const garden = { ...moviePartsTarget, title: 'Garden Chapters: Murder Part B', rawSearchTitles: ['Garden Chapters: Murder Part B'],
    titles: ['Garden Chapters: Murder Part B'], relatedTitles: [{ id: 41, relationType: 'PREQUEL', format: 'MOVIE', titles: ['Garden Chapters: Overlook'] },
      { id: 42, relationType: 'SEQUEL', format: 'OVA', titles: ['Garden Chapters: Epilogue'] }] }
  const collection = (name, selected, names = ['01 Garden Chapters - Overlook-1.mkv', '02 Garden Chapters - Murder Part A-2.mkv',
    '03 Garden Chapters - Lingering Pain-3.mkv', '06.5 Garden Chapters Remix-7.mkv', '07 Garden Chapters - Murder Part B-8.mkv',
    '08 Garden Chapters - Epilogue-9.mkv']) => verifyBenchmarkTorrentManifest({ title: name, infoHash: hash, isPack: true }, garden,
    { infoHash: hash, name, files: names.map(path => ({ path: `${name}/${path}`, length: 900000000 })) },
    { selectedFileIndexes: [names.findIndex(path => path.includes(selected))] })
  const component = (result) => result.conflicts.includes('selected_file_movie_component_only')
  const name = '[Grp] Garden Chapters - Full Series [All Movie]'
  assert.ok(!component(collection(name, 'Murder Part B')), 'the target film by its own title')
  assert.ok(!component(collection('[Grp] Garden Chapters Collection', 'Murder Part B')), 'the target film by its own title, any package name')
  assert.ok(!component(collection(name, 'Overlook')), 'a related film by its own title is a film component')
  // A place number with no film title of the target or a related film stays an episode-like component; so does a title most files
  // spell (each part named by the film).
  assert.ok(component(collection(name, 'Lingering Pain')), 'an unrelated title by place number')
  assert.ok(component(collection(name, 'Murder Part B', ['Garden Chapters Murder Part B - 01.mkv', 'Garden Chapters Murder Part B - 02.mkv',
    'Garden Chapters Murder Part B - 03.mkv'])), 'parts each named by the film')
  // The collection wording a package states (`All Movie`, `Movie Series`, `Complete Movies`) with every file a numbered film.
  for (const pack of ['Princess Forest [All Movie]', 'Princess Forest (Complete Movie Series)', 'Princess Forest Complete Movies']) {
    const films = movieParts(['Princess Forest Movie 1.mkv', 'Princess Forest Movie 2.mkv', 'Princess Forest Movie 3.mkv'], pack)
    assert.ok(!films.conflicts.includes('selected_file_movie_component_only'), pack)
  }
  // `[BlueLobster] City Hunter - (01-140) (Movies)`: the TV series' 001 is never the film, the film's own heading is.
  const hunter = { ...moviePartsTarget, title: 'Hunter City: .357 Magnum', rawSearchTitles: ['Hunter City: .357 Magnum'], titles: ['Hunter City: .357 Magnum'],
    relatedTitles: [{ id: 63, relationType: 'PARENT', format: 'TV', titles: ['Hunter City 2'] }] }
  const hunterPack = '[Grp] Hunter City - (01-140) (Movies) [1080p] (Batch)'
  const hunterFiles = ['[Grp] Hunter City - 001 [1080p].mkv', '[Grp] Hunter City - 002 [1080p].mkv', '[Grp] Hunter City - 003 [1080p].mkv',
    '[Grp] Hunter City the Movie 01 - .357 Magnum [480p].mkv', '[Grp] Hunter City the Movie 02 - Bay City Wars [480p].mkv']
  const hunterProof = (index) => verifyBenchmarkTorrentManifest({ title: hunterPack, infoHash: hash, isPack: true }, hunter,
    { infoHash: hash, name: hunterPack, files: hunterFiles.map(path => ({ path: `${hunterPack}/${path}`, length: 900000000 })) }, { selectedFileIndexes: [index] })
  assert.ok(component(hunterProof(0)), 'the TV episode 001 for the film')
  assert.notEqual(hunterProof(0).verdict, 'verified', 'the TV episode 001 for the film')
  assert.ok(!component(hunterProof(3)), 'the film by its own heading')
  assert.ok(component(hunterProof(4)), 'another film no relation names')
}
console.log('mixed dimensions and alias-specific metadata year regressions passed')
const storyTarget = { ...sourceTarget, title: 'Arbor Forest: Dawn Crusaders', seasonHint: 2,
  rawSearchTitles: ['Arbor Forest: Dawn Crusaders', 'Arbor Forest Part 3: Dawn Crusaders'],
  titles: ['Arbor Forest: Dawn Crusaders'],
  relatedTitles: [{ id: 2, relationType: 'SEQUEL', titles: ['Arbor Forest: Dawn Crusaders 2nd Season', 'Arbor Forest Part 3: Dawn Crusaders Egypt'] }] }
const storyCandidate = { ...sourceCandidate, title: 'Arbor Forest: Dawn Crusaders [1080p]' }
const storyManifest = { ...sourceManifest, name: storyCandidate.title, files: [{ path: 'Arbor Forest: Dawn Crusaders - 01.mkv', length: 100000000 }] }
const storyProof = (inputTarget = storyTarget, reference = sourceReference) => verifyBenchmarkTorrentManifest(storyCandidate, inputTarget, storyManifest, { selectedFileIndexes: [0], catalogReference: reference })
assert.equal(storyProof().verdict, 'verified')
assert.notEqual(storyProof({ ...storyTarget, relatedTitles: [{ id: 2, relationType: 'SEQUEL', titles: ['Arbor Forest: Dawn Crusaders'] }] }, null).verdict,
  'verified', 'without a source binding, a name a sequel answers to stays ambiguous')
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
  for (const path of ['Arbor Forest - 01.mkv', 'Unrelated Work - 01.mkv', 'Arbor Forest: New Dawn - 02.mkv', 'Arbor Forest: New Dawn/Arbor Forest - 01.mkv', 'Arbor Forest: New Dawn/OVA/Arbor Forest - 01.mkv']) {
    assert.notEqual(namedProof({ ...namedManifest, files: [{ path, length: 100000000 }] }).verdict, 'verified', path)
  }
  assert.notEqual(namedProof(namedManifest, sourceReference, { ...namedTarget, rawSearchTitles: [`Arbor Forest ${format}`], titles: [`Arbor Forest ${format}`] }).verdict, 'verified', 'marker-stripped parent does not become independently named work')
  assert.notEqual(namedProof(namedManifest, null, { ...namedTarget, relatedTitles: [{ id: 2, relationType: 'ALTERNATIVE', titles: ['Arbor Forest: New Dawn'] }] }).verdict, 'verified', 'without a source binding, an exactly shared title stays ambiguous')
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
for (const path of [
  'Arbor - 01 - Herr Dr. Example.mkv', 'Wrong Work - 01 - Arbor Forest.mkv',
  'Arbor Forest - 02 - Herr Dr. Example.mkv', 'Arbor Forest - 01 - Arbor Forest Other.mkv',
  'Arbor Forest - 01 - Herr Dr. Example [OVA].mkv', 'Season 2/Arbor Forest - 01 - Herr Dr. Example.mkv'
]) assert.notEqual(subtitleProof(path).verdict, 'verified', path)
assert.notEqual(subtitleProof(subtitleManifest.files[0].path, sourceReference, { ...subtitleTarget,
  relatedTitles: [{ id: 2, relationType: 'SEQUEL', titles: ['Arbor Forest'] }] }).verdict, 'verified', 'shared raw title cannot grant episode-subtitle interpretation')
console.log('source-bound complete-title episode subtitle regressions passed')
for (const technical of ['Upscaled', '1080p AI Upscale x265', 'AIUpscale', 'HEVC10 AAC2.0', 'AVC8 OPUS7.1',
  'BD 1080p x264 DTS-HD MA', 'BD 1080p x264 DTS HD MA']) {
  assert.equal(verify(`Example Saga S01/Example Saga S01E01 [${technical}].mkv`).verdict, 'verified', technical)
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
assert.equal(rangeProof('Example Saga - 01.mkv').verdict, 'verified', 'a continuous 001-24 range numbers the first season from 01')
assert.notEqual(rangeProof('Example Saga S02/Example Saga S01E01.mkv').verdict, 'verified')
assert.notEqual(rangeProof('Example Saga S01E02.mkv').verdict, 'verified')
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
  assert.notEqual(shortExtraProof({ ...shortExtraTarget, relatedTitles: [{ id: 2, relationType: 'SEQUEL', episodes: 12, titles: [title] }] }, null).verdict,
    'verified', 'a short name a sequel also answers to stays ambiguous')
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
assert.notEqual(contentsProof(contentsManifest, { wholePackFallback: true }).verdict, 'verified')
assert.notEqual(contentsProof(contentsManifest, { selectedFileIndexes: [3] }).verdict, 'verified', 'category witnesses are never selected-episode proof')
for (const first of ['Season 02/Example Saga - 01.mkv', 'Season 01/Other Work - 01.mkv', 'Season 01/Example Saga - 02.mkv']) {
  assert.notEqual(contentsProof({ ...contentsManifest, files: [{ ...contentsManifest.files[0], path: `${contentsCandidate.title}/${first}` }, ...contentsManifest.files.slice(1)] }).verdict, 'verified', first)
}
console.log('source-bound witnessed category range regressions passed')
const descriptorManifest = { ...contentsManifest, files: contentsManifest.files.map((file, index) => index ? file : {
  ...file, path: file.path.replace('Season 01/', 'Season 01 - Dawn Saga/')
}) }
assert.equal(contentsProof(descriptorManifest).verdict, 'verified')
for (const descriptor of ['Season 02 - Dawn Saga', 'Season 01 - Example Saga Moon Journey', 'Season 01 - OVA', 'Season 01 - Dawn Saga (1999)']) {
  assert.notEqual(contentsProof({ ...descriptorManifest, files: descriptorManifest.files.map((file, index) => index ? file : {
    ...file, path: file.path.replace('Season 01 - Dawn Saga', descriptor)
  }) }).verdict, 'verified', descriptor)
}
assert.notEqual(contentsProof({ ...descriptorManifest, files: descriptorManifest.files.map((file, index) => index ? file : {
  ...file, path: file.path.replace('/Example Saga - 01.mkv', '/Example - 01.mkv')
}) }).verdict, 'verified', 'a short prefix cannot borrow a descriptive season folder')
console.log('source-bound labelled season descriptor regressions passed')
{
// A sequel's pack filed under its sole TV prequel's AniDB work (`Show S01 + S02`): the selected file stating the season the target's
// own titles spell sets the row aside (`baseFiledNamed`); a base episode, a season no own title spells, a fallback or a hint never does.
// TVDB numbers it as its own season (a sequel without TVDB's numbering is never named: round 40 pass 5).
const collectionTarget = { ...sourceTarget, anidbAid: 43, seasonHint: 2, mappedSeason: 2, mappedEpisode: sourceTarget.nextEpisode,
  rawSearchTitles: ['Arbor Forest Next', 'Arbor Forest Season 2'], titles: ['Arbor Forest Next', 'Arbor Forest Season 2'],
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
assert.equal(collectionResult.catalogConflict?.reason, 'validated_prequel_catalog_assignment')
assert.notEqual(collectionProof({ ...collectionManifest, files: [collectionManifest.files[0], { ...collectionManifest.files[1], path: 'Arbor Forest S01 + S02/Arbor Forest S02E01.mkv' }] },
  collectionReference, {}, collectionCandidate, { ...collectionTarget, rawSearchTitles: ['Arbor Forest Next'], titles: ['Arbor Forest Next'] }).verdict, 'verified',
  'the prequel\'s name and a season no own title spells')
// The installment's own title carrying its season (`Show 2 - 01`), or its own subtitle beside the season stated (`Show: Arc S02E01`).
for (const path of ['Arbor Forest S01 + S02/Arbor Forest 2 - 01.mkv', 'Arbor Forest S01 + S02/Arbor Forest Next S02E01.mkv']) {
  assert.equal(collectionProof({ ...collectionManifest, files: [collectionManifest.files[0], { ...collectionManifest.files[1], path }] }, collectionReference, {},
    collectionCandidate, { ...collectionTarget, rawSearchTitles: ['Arbor Forest Next', 'Arbor Forest 2'], titles: ['Arbor Forest Next', 'Arbor Forest 2'] }).verdict, 'verified', path)
}
// With no ani.zip receipt the pack's row names no validated base: a torrent of several videos filed under another work is unavailable
// as evidence and the file proves the target by its own name; a lone video so filed stays contradicted.
assert.equal(collectionProof(collectionManifest, sourceReference).catalogConflict?.reason, 'multi_video_catalog_mismatch')
assert.equal(collectionProof(collectionManifest, sourceReference).verdict, 'verified')
assert.equal(collectionProof({ ...collectionManifest, files: [collectionManifest.files[1]] }, sourceReference, { selectedFileIndexes: [0] }).verdict, 'contradicted')
assert.equal(collectionProof({ ...collectionManifest, files: [collectionManifest.files[1]] }, collectionReference, { selectedFileIndexes: [0] }).verdict, 'verified', 'the lone sequel file names its own season')
assert.equal(collectionProof(collectionManifest, collectionReference, { selectedFileIndexes: [0] }).verdict, 'contradicted', 'base episode cannot become requested sequel')
assert.equal(collectionProof(collectionManifest, collectionReference, { wholePackFallback: true }).verdict, 'contradicted')
assert.equal(collectionProof(collectionManifest, collectionReference, { usedFileIndexHint: true }).verdict, 'contradicted')
assert.equal(collectionProof({ ...collectionManifest, name: 'Arbor Forest Next' }, collectionReference, {},
  { ...collectionCandidate, title: 'Arbor Forest Next' }).verdict, 'verified', 'a release named as the sequel, its file stating the season')
// A row naming neither the target nor its validated base (the receipt files the prequel elsewhere; no prequel at all): for a pack of
// several videos it is unavailable as evidence, the file proving the target by its own name; a lone video so filed stays contradicted.
const elsewhere = { ...collectionReference, baseSeriesMapping: { ...collectionReference.baseSeriesMapping,
  json: JSON.stringify({ mappings: { anilist_id: 2, anidb_id: 99 } }) } }
const noPrequel = { ...collectionTarget, relatedTitles: collectionTarget.relatedTitles.map(relation => ({ ...relation, relationType: 'SEQUEL' })) }
const loneSequel = { ...collectionManifest, files: [collectionManifest.files[1]] }
for (const [reference, inputTarget] of [[elsewhere, collectionTarget], [collectionReference, noPrequel]]) {
  const packRow = collectionProof(collectionManifest, reference, {}, collectionCandidate, inputTarget)
  assert.equal(packRow.verdict, 'verified')
  assert.equal(packRow.catalogConflict?.reason, 'multi_video_catalog_mismatch')
  assert.equal(collectionProof(loneSequel, reference, { selectedFileIndexes: [0] }, collectionCandidate, inputTarget).verdict, 'contradicted')
}
for (const path of ['Arbor Forest S01 + S02/Arbor Forest Next S02E02.mkv', 'Arbor Forest S01 + S02/Arbor Forest S01E02.mkv',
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
console.log('base-filed sequel pack regressions passed')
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
    `Example Saga S01/Example Saga - 01 [${source}].mkv.exe`
  ]) assert.notEqual(verify(path).verdict, 'verified', path)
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
  // The series answers to the extra's name (`Example Saga (TV)` reads `Example Saga`) and
  // can hold its episode 01: the plain file is ambiguous, an OVA-marked one is the extra's.
  const series = { ...base, relatedTitles: [{ ...base.relatedTitles[0], titles: ['Example Saga (TV)'] }] }
  const reason = 'selected_file_unproven_alias_ownership'
  assert.ok(check(series, files(26)).uncertainties.includes(reason), 'a TV run answering to the name cannot prove the OVA')
  assert.ok(check({ ...series, format: 'ONA', episodes: 1 }, files(24)).uncertainties.includes(reason),
    'a one-shot ONA cannot borrow episode one of a series of its name')
  const alternative = { ...base, episodes: 1, year: 2020, relatedTitles: [
    { id: 3, relationType: 'ALTERNATIVE', format: 'TV', episodes: 12, year: 2024,
      titles: ['Example Saga (TV)'] }] }
  assert.ok(check(alternative, files(1), 'Example Saga - 01', '2024-04-09').uncertainties.includes(reason),
    'a generic single-file release is not OVA proof beside a TV adaptation of the same name')
  assert.equal(check(alternative, [{ path: 'Example Saga OVA/Example Saga OVA - 01.mkv', length: 100000000 }],
    'Example Saga OVA - 01', '2024-04-09').verdict, 'verified', 'a literal OVA path names the OVA')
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
  // A row filing the pack under another work is unavailable as evidence (the files' own names decide, as with no row); a lone video's
  // row so filed still contradicts it.
  const otherAid = { ...sourceReference, json: JSON.stringify({ info_hash: hash, anidb_aid: 43 }) }
  assert.equal(check(base, manifest, otherAid).verdict, check(base, manifest, null).verdict)
  assert.equal(check(base, manifest, otherAid).catalogConflict?.reason, 'multi_video_catalog_mismatch')
  assert.equal(check(base, { ...manifest, files: manifest.files.slice(0, 1) }, otherAid).verdict, 'contradicted')
  assert.notEqual(check({ ...base, relatedTitles: [...base.relatedTitles,
    { id: 3, relationType: 'PREQUEL', format: 'TV', titles: ['Arbor TV'] }] }, manifest, null).verdict, 'verified',
  'without a source binding, a series answering to the name keeps its episode 01')
  assert.notEqual(check(base, manifest, sourceReference, { selectedFileIndexes: [12] }).verdict, 'verified')
  assert.notEqual(check(base, manifest, sourceReference, { wholePackFallback: true }).verdict, 'verified')
  assert.notEqual(check(base, manifest, sourceReference, { usedFileIndexHint: true }).verdict, 'verified')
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
  // Filed under another work, the pack's row is unavailable as evidence: the files' names decide as with no row; a lone video's row still
  // contradicts it.
  const otherAid = { ...reference, json: JSON.stringify({ info_hash: hash, anidb_aid: 43 }) }
  assert.equal(check(ona, manifest, otherAid).verdict, check(ona, manifest, null).verdict)
  assert.equal(check(ona, manifest, otherAid).catalogConflict?.reason, 'multi_video_catalog_mismatch')
  assert.equal(check(ona, { ...manifest, files: manifest.files.slice(0, 1) }, otherAid).verdict, 'contradicted')
  assert.notEqual(check(ona, { ...manifest, files: manifest.files.map(file => ({
    ...file, path: file.path.replace(/S01/g, 'S02') })) }).verdict, 'verified')
  assert.equal(check(ona, manifest, reference, [1]).verdict, 'contradicted')
  const parentOna = { ...ona, extrasParentSeasonHint: 1,
    relatedTitles: [{ relationType: 'PARENT', format: 'TV', titles: ['Example Saga'] }] }
  assert.equal(seasonalTargetIsExtra(parentOna), true)
  assert.equal(seasonalDeliveryPlan(parentOna, candidate.title).extrasTarget, true)
  assert.notEqual(check(parentOna, manifest, null).verdict, 'verified', 'the parent series answers to the extra\'s name')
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
  assert.equal(named.verdict, 'verified', 'a full installment name no other work answers to')
  assert.equal(one('[Grp] The Seven Sins - Wrath of the Gods - 01 [1080p].mkv').verdict, 'verified', 'any unshared alias spelling')
  assert.notEqual(one('[Grp] Septem Peccata - 01 [1080p].mkv').verdict, 'verified', 'bare franchise head')
  assert.notEqual(one('[Grp] Septem Peccata - Divina Ira - 02 [1080p].mkv').verdict, 'verified', 'wrong episode')
  assert.notEqual(one('[Grp] Septem Peccata - Iudicium Draconis - 01 [1080p].mkv').verdict, 'verified', 'sibling season subtitle')
  assert.notEqual(one('[Grp] Septem Peccata - Mandatorum Reditus - 01 [1080p].mkv').verdict, 'verified', 'prequel subtitle')
  assert.notEqual(one('[Grp] Septem Peccata - Divina Ira S02E01 [1080p].mkv').verdict, 'verified', 'explicit wrong season stays a veto')
  // Season 1 of the unshared installment name is a streamer numbering that name's seasons on its own (`ownTitleSeasonOne`).
  assert.equal(one('[Grp] Septem Peccata - Divina Ira S01E01 [1080p].mkv').verdict, 'verified', 'season 1 of an unshared installment name')
  assert.notEqual(one('[Grp] Septem Peccata - Divina Ira Movie [1080p].mkv').verdict, 'verified', 'movie for TV target')
  assert.notEqual(one('[Grp] Septem Peccata - Divina Ira OVA - 01 [1080p].mkv').verdict, 'verified', 'OVA for TV target')
  assert.notEqual(one('[Grp] Septem Peccata - Divina Ira (2009) - 01 [1080p].mkv').verdict, 'verified', 'same title, different year')
  // Absolute alternative 14 is S3E01 only when the entry cannot have a local episode 14.
  const absolute = { ...septem, allowedEpisodes: [1, 14], absoluteEpisode: 14 }
  assert.equal(one('[Grp] Septem Peccata - Divina Ira - 14 [1080p].mkv', { ...absolute, episodes: 12 }).verdict, 'verified', 'absolute number beyond the entry')
  for (const [label, relatedTitles] of [
    ['subtitle words shared with a side story', [...septem.relatedTitles, { id: 500, relationType: 'SIDE_STORY', format: 'ONA', titles: ['Septem Peccata: Divina Ira Minor'] }]],
    ['subtitle shared by a film', [...septem.relatedTitles, { id: 501, relationType: 'ALTERNATIVE', format: 'MOVIE', titles: ['Divina Ira'] }]]
  ]) {
    // No related entry is named `Septem Peccata: Divina Ira`, so the full name owns it.
    assert.equal(one('[Grp] Septem Peccata - Divina Ira - 01 [1080p].mkv', { ...septem, relatedTitles }).verdict, 'verified', label)
  }
  assert.notEqual(one('[Grp] Septem Peccata - Divina Ira - 01 [1080p].mkv', { ...septem, relatedTitles: [...septem.relatedTitles,
    { id: 502, relationType: 'SIDE_STORY', format: 'TV', episodes: 12, titles: ['Septem Peccata: Divina Ira'] }] }).verdict,
  'verified', 'another series answering to the full name')
  // The OVA of the installment, beside the series of the same name, cannot take its episode 01.
  assert.notEqual(one('[Grp] Septem Peccata - Divina Ira - 01 [1080p].mkv', { ...septem, format: 'OVA', episodes: 1,
    relatedTitles: [{ id: 503, relationType: 'PARENT', format: 'TV', episodes: 24, titles: ['Septem Peccata: Divina Ira'] }] }).verdict, 'verified', 'OVA target')
  // TV arc that shares its exact alias with a film (`Mugen Ressha-hen` TV vs movie).
  const arcTv = { anilistId: 600, format: 'TV', seasonHint: 2, nextEpisode: 1, episodes: 7, allowedEpisodes: [1], year: 2021,
    rawSearchTitles: ['Kimetsu no Yaiba: Mugen Ressha-hen'], titles: ['Kimetsu no Yaiba: Mugen Ressha-hen'],
    relatedTitles: [{ id: 601, relationType: 'PREQUEL', format: 'TV', titles: ['Kimetsu no Yaiba'] },
      { id: 602, relationType: 'ALTERNATIVE', format: 'MOVIE', titles: ['Kimetsu no Yaiba: Mugen Ressha-hen'] }] }
  const arc = one('[Grp] Kimetsu no Yaiba - Mugen Ressha-hen - 01 [1080p].mkv', arcTv)
  assert.notEqual(arc.verdict, 'verified', 'movie/TV shared arc name')
  assert.ok(arc.uncertainties.includes('unproven_alias_ownership'))
  // Review round 1 flipped: `(TV)` is the series' own catalog qualifier, written to tell it from
  // the film of the same name, so a line stating it names the series (a film, OVA or ONA owner
  // is set aside). Without it the shared arc name stays ambiguous (above).
  assert.equal(one('[Grp] Kimetsu no Yaiba - Mugen Ressha-hen (TV) - 01 [1080p].mkv', { ...arcTv,
    rawSearchTitles: ['Kimetsu no Yaiba: Mugen Ressha-hen (TV)'], titles: ['Kimetsu no Yaiba: Mugen Ressha-hen (TV)'] }).verdict,
  'verified', 'the TV qualifier names the series beside the film')
  assert.notEqual(one('[Grp] Kimetsu no Yaiba - Mugen Ressha-hen (TV) - 01 [1080p].mkv', { ...arcTv,
    rawSearchTitles: ['Kimetsu no Yaiba: Mugen Ressha-hen (TV)'], titles: ['Kimetsu no Yaiba: Mugen Ressha-hen (TV)'],
    relatedTitles: [...arcTv.relatedTitles, { id: 603, relationType: 'SIDE_STORY', format: 'TV', episodes: 7, titles: ['Kimetsu no Yaiba: Mugen Ressha-hen'] }] }).verdict,
  'verified', 'another series of the name is not set aside by (TV)')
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
  // With no prequel it is season 1: a later stated season contradicts it.
  for (const path of ['[Grp] Psychic Princess S02E01 [1080p].mkv', '[Grp] Psychic Princess Season 2 - 01 [1080p].mkv',
    '[Grp] Psychic Princess 2nd Season - 01 [1080p].mkv', '[Grp] Psychic Princess S03E01 [1080p].mkv']) {
    assert.ok(one(path, root).conflicts.includes('wrong_season'), path)
  }
  assert.equal(one('[Grp] Psychic Princess S01E01 [1080p].mkv', root).verdict, 'verified', 'a root with no prequel is S01')
  // Even a root whose English title carries words its sequel's relation titles lack.
  const rootNamed = { ...root, title: 'Ferrum Gladius', english: 'Ferrum Gladius: Demon Hunter',
    rawSearchTitles: ['Ferrum Gladius', 'Ferrum Gladius: Demon Hunter'], titles: ['Ferrum Gladius', 'Ferrum Gladius: Demon Hunter'],
    relatedTitles: [{ id: 902, relationType: 'SEQUEL', format: 'ONA', titles: ['Ferrum Gladius 2'] }] }
  assert.ok(one('[Grp] Ferrum Gladius Demon Hunter S02E01 [1080p].mkv', rootNamed).conflicts.includes('wrong_season'),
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
  // The prequel answering to the franchise name keeps it: `Mob Psycho Hyaku` is the
  // prequel's name too once the ledger or relation titles say so.
  assert.notEqual(one('[Grp] Mob Psycho Hyaku - 01 [1080p].mkv', { ...sequel, relatedTitles: [{ ...sequel.relatedTitles[0],
    episodes: 12, titles: ['Mob Psycho 100', 'Mob Psycho Hyaku'] }, sequel.relatedTitles[1]] }).verdict, 'verified', 'franchise synonym')

  // A number in the subtitle is part of its name: `Road to 2002` is not `Road to Dream`.
  const road = { anilistId: 930, format: 'TV', seasonHint: 7, nextEpisode: 1, episodes: 52, allowedEpisodes: [1], year: 2001,
    title: 'Pila Ventus: Iter ad 2002', english: 'Pila Ventus', rawSearchTitles: ['Pila Ventus: Iter ad 2002', 'Pila Ventus: Iter ad Somnium'],
    titles: ['Pila Ventus: Iter ad 2002', 'Pila Ventus: Iter ad Somnium'],
    relatedTitles: [{ id: 931, relationType: 'ALTERNATIVE', format: 'TV', titles: ['Pila Ventus J'] }] }
  assert.equal(one('[Grp] Pila Ventus - Iter ad 2002 - 01 [1080p].mkv', road).verdict, 'verified', 'full numbered subtitle')

  // Cours and arcs named inside one entry: only the entry's own primary title is evidence,
  // and a local number above the prior-episode offset is also an absolute number.
  const tower = { anilistId: 920, format: 'TV', seasonHint: 2, nextEpisode: 1, episodes: 26, allowedEpisodes: [1, 14], absoluteEpisode: 14, year: 2024,
    title: 'Turris Dei 2nd Season', english: 'Turris Dei Season 2',
    rawSearchTitles: ['Turris Dei 2nd Season', 'Turris Dei Season 2', 'Turris Dei: Reditus Principis', 'Turris Dei: Bellum Officinae', 'Battle Frontier', 'Kabukifabula'],
    titles: ['Turris Dei 2nd Season', 'Turris Dei: Reditus Principis', 'Turris Dei: Bellum Officinae'],
    relatedTitles: [{ id: 921, relationType: 'PREQUEL', format: 'TV', year: 2020, titles: ['Turris Dei', 'Tower of God'] }] }
  const towerNamed = { ...tower, title: 'Turris Dei: Reditus Principis' }
  assert.equal(one('[Grp] Turris Dei - Reditus Principis - 01 [1080p].mkv', towerNamed).verdict, 'verified', 'primary installment title')
  const towerLate = { ...towerNamed, nextEpisode: 14, absoluteEpisode: 27, allowedEpisodes: [14, 27] }
  assert.equal(one('[Grp] Turris Dei - Reditus Principis - 27 [1080p].mkv', towerLate).verdict, 'verified', 'absolute beyond the entry')

  // Catalog row filed under the validated TV prequel.
  const wars = { anilistId: 113, format: 'TV', seasonHint: 2, nextEpisode: 1, episodes: 11, allowedEpisodes: [1], year: 2021, anidbAid: 15305, mappedSeason: 2, mappedEpisode: 1,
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
  // A sole-TV-prequel sequel with no season fact is named by its own title alone, never by a season.
  assert.equal(filed('[Grp] Petra Doctor - Bella Petrae - 01 [1080p].mkv', prequelFiled, { ...wars, seasonHint: null }).verdict, 'verified', 'own title, no season fact')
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
    ['no target season to state', '[Grp] Petra Doctor Season 2 - 01 [1080p].mkv', prequelFiled, { ...wars, seasonHint: null }],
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
  // An extra's row filed under its one TV parent's AID: set aside only when the extra's only video names the extra itself, by an
  // own title the parent does not answer to, or by the parent's name and the extra's own kind word with no other extra beside it.
  const ova = { anilistId: 114, format: 'OVA', nextEpisode: 1, episodes: 1, allowedEpisodes: [1, 4], mappedEpisode: 4, year: 2021, anidbAid: 15400,
    rawSearchTitles: ['Petra Doctor: Lapis Noctis', 'Petra Doctor OVA'], titles: ['Petra Doctor: Lapis Noctis', 'Petra Doctor OVA'],
    relatedTitles: [{ id: 105, nodeType: 'ANIME', relationType: 'PARENT', format: 'TV', year: 2019, episodes: 12, titles: ['Petra Doctor'], extras: [] }] }
  for (const path of ['[Grp] Petra Doctor - Lapis Noctis [1080p].mkv', '[Grp] Petra Doctor - OVA [1080p].mkv']) {
    const result = filed(path, prequelFiled, ova)
    assert.equal(result.verdict, 'verified', path)
    assert.equal(result.catalogConflict?.reason, 'validated_prequel_catalog_assignment', path)
  }
  for (const [label, path, inputTarget, reference = prequelFiled] of [
    ['the parent name alone', '[Grp] Petra Doctor - 01 [1080p].mkv', ova],
    ['another kind of work', '[Grp] Petra Doctor - Movie [1080p].mkv', ova],
    ['catalog names a non-parent AID', '[Grp] Petra Doctor - OVA [1080p].mkv', ova, { ...aid(17000), baseSeriesMapping: mapping(105, 14491) }],
    ['kind word beside another extra of the parent', '[Grp] Petra Doctor - OVA [1080p].mkv',
      { ...ova, relatedTitles: [{ ...ova.relatedTitles[0], extras: [{ id: 115, year: 2020, premiered: 20200101 }] }] }]
  ]) {
    const result = filed(path, reference, inputTarget)
    assert.notEqual(result.verdict, 'verified', label)
    assert.ok(result.conflicts.includes('catalog_reference_wrong_work'), label)
  }
  // A pack filed under the parent (`Show + OVA`): its one selected file naming the extra settles the row, a TV episode never does.
  const pack = (index) => verifyBenchmarkTorrentManifest({ title: '[Grp] Petra Doctor + OVA [1080p]', infoHash: hash }, ova,
    { name: '[Grp] Petra Doctor + OVA [1080p]', infoHash: hash, files: ['01', '02', 'Lapis Noctis'].map((name) =>
      ({ path: `[Grp] Petra Doctor + OVA [1080p]/[Grp] Petra Doctor - ${name} [1080p].mkv`, length: 100000000 })) },
    { selectedFileIndexes: [index], catalogReference: prequelFiled })
  assert.equal(pack(2).catalogConflict?.reason, 'validated_prequel_catalog_assignment', 'a pack file naming the extra')
  assert.ok(pack(0).conflicts.includes('catalog_reference_wrong_work'), 'a pack file naming the parent alone')
  // Round 40 pass 5: a one-episode extra's kind word names it only when no other video of the torrent bears the word.
  const special = { ...ova, format: 'SPECIAL', rawSearchTitles: ['Petra Doctor Special'], titles: ['Petra Doctor Special'],
    relatedTitles: [{ ...ova.relatedTitles[0], extras: [{ id: 114, year: 2021 }] }] }
  const specials = verifyBenchmarkTorrentManifest({ title: '[Grp] Petra Doctor [BD 1080p]', infoHash: hash }, special,
    { name: '[Grp] Petra Doctor [BD 1080p]', infoHash: hash, files: ['Special 01', 'Special 02', 'Special 03'].map((name) =>
      ({ path: `[Grp] Petra Doctor [BD 1080p]/Specials/[Grp] Petra Doctor - ${name} [1080p].mkv`, length: 100000000 })) },
    { selectedFileIndexes: [0], catalogReference: prequelFiled })
  assert.notEqual(specials.verdict, 'verified', 'Special 01 beside Special 02 and 03')
  // A season TVDB numbers past the stated one is a later installment: a base-filed 'Gintama S02E01' (the prequel's episode 50) is not
  // Gintama' (TVDB S5) episode 1, though its English title spells 'Season 2'.
  const gin = { anilistId: 9969, format: 'TV', seasonHint: 2, nextEpisode: 1, episodes: 51, allowedEpisodes: [1, 202], absoluteEpisode: 202,
    mappedSeason: 5, mappedEpisode: 1, year: 2011, anidbAid: 8000, title: "Gintama'", english: 'Gintama Season 2', displayTitle: "Gintama'",
    rawSearchTitles: ["Gintama'", 'Gintama Season 2'], titles: ["Gintama'", 'Gintama Season 2'],
    relatedTitles: [{ id: 918, nodeType: 'ANIME', relationType: 'PREQUEL', format: 'TV', year: 2006, episodes: 201, titles: ['Gintama', 'Gin Tama'] }] }
  const ginRoot = '[Grp] Gintama S01-S02 [BD]'
  const ginPack = verifyBenchmarkTorrentManifest({ title: ginRoot, infoHash: hash }, gin,
    { name: ginRoot, infoHash: hash, files: ['S01E01', 'S01E02', 'S02E01', 'S02E02'].map((n) => ({ path: `${ginRoot}/Gintama ${n} [BD].mkv`, length: 300000000 })) },
    { selectedFileIndexes: [2], catalogReference: { ...aid(14491), baseSeriesMapping: mapping(918, 14491) } })
  assert.notEqual(ginPack.verdict, 'verified', "Gintama S02E01 at Gintama'")
  console.log('later-installment season evidence and prequel catalog filing regressions passed')
}

{
  // Round 40 pass 4: real Anime Tosho releases filed under a TV sequel's sole TV prequel (`baseFiledNamed`). Targets and file lists:
  // fixtures/baseFiled.corpus.mjs.
  const filedReal = (toto, key, leaf, mutate = (t) => t) => {
    const release = baseFiled.releases[toto]
    const base = baseFiled.bases[key.split(':')[0]]
    const index = release.files.findIndex((file) => file.path.split('/').pop().includes(leaf))
    assert.ok(index >= 0, leaf)
    const reference = { version: ANIMETOSHO_CATALOG_REFERENCE_VERSION, url: animetoshoCatalogReferenceUrl({ infoHash: release.btih }), status: 'fetched',
      json: JSON.stringify({ info_hash: release.btih, anidb_aid: release.aid }),
      baseSeriesMapping: { version: 'ani-zip-base-series-mapping-v1', url: `https://api.ani.zip/mappings?anilist_id=${base}`, status: 'fetched',
        json: JSON.stringify({ mappings: { anilist_id: base, anidb_id: release.aid } }) } }
    return verifyBenchmarkTorrentManifest({ title: release.name, infoHash: release.btih, pubDate: release.pubDate }, mutate(structuredClone(baseFiled.targets[key])),
      { infoHash: release.btih, name: release.manifestName, files: release.files }, { selectedFileIndexes: [index], catalogReference: reference })
  }
  // '[Hi10]_Shokugeki_no_Souma_S3_[720p] (Food Wars) (All 24 Episodes)', filed under San no Sara: its `S3 - 0k` files are San no Sara's
  // (Tootsuki Ressha-hen, TVDB's S3E13-24, is files 13-24). Neither a generated `Shokugeki no Souma Season 3` nor season 3 names the cour.
  for (const [key, leaf] of [['100773:1', 'S3_-_01_'], ['100773:5', 'S3_-_05_'], ['100773:12', 'S3_-_12_']]) {
    const result = filedReal(268129, key, leaf)
    assert.notEqual(result.verdict, 'verified', `Shokugeki S3 pack ${key}`)
    assert.ok(result.conflicts.includes('catalog_reference_wrong_work'), `Shokugeki S3 pack ${key}`)
  }
  // C-W's 'Pokemon BW Adventures in Unova - NN' numbers the English season over Season 2 and Episode N; AT files it under Season 2.
  // The English title Episode N answers to opens its sequel's (`... Adventures in Unova and Beyond`): it names the run, not the work.
  for (const [toto, key, leaf] of [[47355, '17115:3', ' - 03 - '], [53732, '17115:13', ' - 13 - ']]) {
    assert.ok(filedReal(toto, key, leaf).conflicts.includes('catalog_reference_wrong_work'), `Pokemon BW C-W ${toto}`)
  }
  // Broad packs under the prequel: the file read bound to the target's own identity names it (`[Judas] Golden Kamuy (Seasons 1-2)`,
  // 'Golden Kamuy S2 - 13' numbered on), and a sequel with no later-season fact by its own title ('Jormungand S1 + S2', Perfect Order).
  for (const [toto, key, leaf] of [[327452, '102977:1', 'S2 - 13'], [246923, '13331:1', 'Perfect_Order_-_01']]) {
    assert.equal(filedReal(toto, key, leaf).catalogConflict?.reason, 'validated_prequel_catalog_assignment', `${toto} at ${key}`)
  }
  // Round 40 pass 5: without TVDB's numbering (no ani.zip episode row) a later cour and a new season read alike, so neither the own
  // English title nor a stated season names the sequel; a catalog synonym spelling the shared season (`Shokugeki no Souma 3rd Season`)
  // names the earlier cour whether TVDB's season is known or not.
  const noMapping = (t) => { delete t.mappedEpisode; delete t.mappedSeason; return t }
  const noSeason = (t) => { delete t.mappedSeason; return t }
  const seasonSynonym = (t) => ({ ...t, rawSearchTitles: [...t.rawSearchTitles, 'Shokugeki no Souma 3rd Season'], titles: [...t.titles, 'Shokugeki no Souma 3rd Season'] })
  for (const [label, mutate] of [['no TVDB mapping', noMapping], ['season synonym', seasonSynonym], ['season synonym, no TVDB mapping', (t) => noMapping(seasonSynonym(t))],
    ['season synonym, no TVDB season', (t) => noSeason(seasonSynonym(t))], ['no literal titles, no TVDB season', (t) => { delete t.rawSearchTitles; return noSeason(t) }]]) {
    for (const [key, leaf] of [['100773:1', 'S3_-_01_'], ['100773:5', 'S3_-_05_']]) {
      assert.ok(filedReal(268129, key, leaf, mutate).conflicts.includes('catalog_reference_wrong_work'), `Shokugeki S3 pack ${key}, ${label}`)
    }
  }
  assert.ok(filedReal(47355, '17115:3', ' - 03 - ', noMapping).conflicts.includes('catalog_reference_wrong_work'), 'Pokemon BW C-W, no TVDB mapping')
  // The own-title comparison folds spelling: a target without literal titles keeps the alias its `titles` spell first
  // ('Jormungand PERFECT ORDER' for 'Jormungand: Perfect Order').
  assert.equal(filedReal(246923, '13331:1', 'Perfect_Order_-_01', (t) => { delete t.rawSearchTitles; return t }).catalogConflict?.reason,
    'validated_prequel_catalog_assignment', 'Jormungand PO without literal titles')
  // A file doubted for whose name it bears is never read bound: '[Netaro] Sword Art Online - S00E12 (S02E14.5) - Debriefing', the
  // special, filed under Sword Art Online, is no Sword Art Online II episode 12.
  assert.ok(filedReal(725896, '20594:12', 'S00E12').conflicts.includes('catalog_reference_wrong_work'), 'SAO II special')
  console.log('round-40 base-filed real releases regressions passed')
}

{
  // Round 35 pass 2: a span of seasons and one number after it names neither season's episode; a native title is credited only
  // whole (a count or a repeated mark names a sequel).
  const lantern = { ...target, rawSearchTitles: ['Lantern Club'], titles: ['Lantern Club'], seasonHint: 1, nextEpisode: 3, episodes: 25, relatedTitles: [] }
  const second = { ...lantern, anilistId: 2, rawSearchTitles: ['Lantern Club Second Season'], titles: ['Lantern Club Second Season'], seasonHint: 2,
    relatedTitles: [{ id: 1, relationType: 'PREQUEL', format: 'TV', episodes: 25, titles: ['Lantern Club'] }] }
  for (const own of [lantern, second]) {
    for (const title of ['[Grp] Lantern Club Season 1 + 2 - 03 [1080p]', '[Grp] Lantern Club S1+S2 - 03 [1080p]']) {
      assert.notEqual(verifyBenchmarkCandidate({ title }, own).verdict, 'verified', `${title} for season ${own.seasonHint}`)
    }
  }
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Lantern Club - 03 [1080p]' }, lantern).verdict, 'verified')
  const native = { ...lantern, nativeTitles: ['らんたん!'], nextEpisode: 5 }
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Lantern Club (らんたん!) - 05 [1080p]' }, native).verdict, 'verified', 'the native title whole')
  for (const title of ['[Grp] Lantern Club (らんたん!!) - 05 [1080p]', '[Grp] Lantern Club (らんたん! 2) - 05 [1080p]', '[Grp] Lantern Club (2016) (らんたん! 2) - 05 [1080p]']) {
    assert.ok(verifyBenchmarkCandidate({ title }, native).uncertainties.includes('unproven_title_qualifier'), title)
  }
  console.log('round 35 season span and whole native title regressions passed')
}

// A label an own title spells is the title's, no episode the line states (2346 `Koroshiya 1 THE ANIMATION: EPISODE 0`, an OVA of one
// episode, whose releases all read `... Episode 0` and were skipped as wrong_episode); another label number still is the line's.
{
  const own = ['Koroshiya 1 THE ANIMATION: EPISODE 0', 'Koroshiya Ichi The Animation: Episode 0', 'Koroshiya-1 The Animation', 'Ichi The killer',
    'Ichi The Killer Episode 0', 'Ichi The Killer: Episode 0', 'Koroshiya 1 The Animation Episode 0', 'Ichi the Killer']
  const episodeZero = { anilistId: 2346, format: 'OVA', episodes: 1, nextEpisode: 1, allowedEpisodes: [1], seasonHint: null, relatedTitles: [], year: 2002,
    title: own[0], displayTitle: own[0], rawSearchTitles: own, titles: own, nativeTitles: ['殺し屋１ THE ANIMATION EPISODE 0'], aliasOwners: [] }
  for (const title of ['Koroshiya 1 The Animation Episode 0 (Ichi the Killer Episode 0)', '[KnF] Koroshiya 1 The Animation Episode 0 [DVD] [Spanish sub]',
    'Koroshiya 1 The Animation Episode 0 (Ichi the Killer).2002.VOSTFR.DVDREMUX.AC3-GundamGuy']) {
    const reading = verifyBenchmarkCandidate({ title }, episodeZero)
    assert.equal(reading.verdict, 'verified', title)
    assert.equal(reading.statedEpisode, null, title)
  }
  assert.ok(verifyBenchmarkCandidate({ title: 'Koroshiya 1 The Animation Episode 2' }, episodeZero).conflicts.includes('wrong_episode'))
  // A target whose own titles spell no such label keeps reading `Episode 0` as the line's number.
  const plain = { ...episodeZero, title: 'Koroshiya-1 The Animation', displayTitle: 'Koroshiya-1 The Animation', rawSearchTitles: ['Koroshiya-1 The Animation'],
    titles: ['Koroshiya-1 The Animation'], nativeTitles: [] }
  assert.ok(verifyBenchmarkCandidate({ title: 'Koroshiya 1 The Animation Episode 0' }, plain).conflicts.includes('wrong_episode'))
  console.log('own-title episode label regressions passed')
}
{
  // A later part of one season numbering on from its earlier part within the season (`seasonPartPriorEpisodes`): Netflix's
  // `Record.of.Ragnarok.S02.Part.II` holds S02E11-S02E15, the five episodes of `Shuumatsu no Valkyrie II Part 2` after the ten of
  // `Shuumatsu no Valkyrie II` (final live run, 165356).
  const prequel = { id: 138056, relationType: 'PREQUEL', format: 'ONA', episodes: 10, year: 2023, titles: ['Shuumatsu no Valkyrie II', 'Record of Ragnarok II', 'Record of Ragnarock Season 2'] }
  const valkyrie = { anilistId: 165356, title: 'Shuumatsu no Valkyrie II Part 2', english: 'Record of Ragnarok II Part 2',
    rawSearchTitles: ['Shuumatsu no Valkyrie II Part 2', 'Record of Ragnarok II Part 2', 'Record of Ragnarock Season 2 Part 2'],
    titles: ['Shuumatsu no Valkyrie II Part 2', 'Record of Ragnarok II Part 2', 'record of ragnarok Season 2', 'record of ragnarok Part 2'],
    format: 'ONA', episodes: 5, nextEpisode: 1, seasonHint: 2, absoluteEpisode: 23, chainEpisodes: 22, allowedEpisodes: [1, 23], year: 2023,
    relatedTitles: [prequel, { id: 187921, relationType: 'SEQUEL', format: 'ONA', episodes: 15, year: 2025, titles: ['Shuumatsu no Valkyrie III', 'Record of Ragnarok III'] }] }
  assert.equal(seasonPartPriorEpisodes(valkyrie), 10)
  const root = 'Record.of.Ragnarok.S02.Part.II.1080p.NF.WEB-DL.MULTi.DDP2.0.H.264-KQRM'
  const part2 = [11, 12, 13, 14, 15].map((n) => `${root}/Record.of.Ragnarok.S02E${n}.Title.1080p.NF.WEB-DL.MULTi.DDP2.0.H.264-KQRM.mkv`)
  assert.deepEqual(packNumberingOffsets(valkyrie, part2, part2[0]), [10])
  // The earlier part's own pack (S02E01-S02E10) holds no key of the later part.
  const part1 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `Part1/Record.of.Ragnarok.S02E${String(n).padStart(2, '0')}.1080p.NF.WEB-DL.mkv`)
  assert.ok(!(packNumberingOffsets(valkyrie, part1, part1[0]) || []).includes(10))
  // Not where ani.zip maps the key itself, for an extra, or after a prequel of another name.
  assert.equal(seasonPartPriorEpisodes({ ...valkyrie, mappedEpisode: 11 }), null)
  assert.equal(seasonPartPriorEpisodes({ ...valkyrie, format: 'OVA' }), null)
  assert.equal(seasonPartPriorEpisodes({ ...valkyrie, relatedTitles: [{ ...prequel, titles: ['Valkyrie Drive: Mermaid'] }] }), null)
  // A part named only in the search titles (the runtime proof snapshot carries no `title`) is read the same.
  const { title, english, ...runtime } = valkyrie
  assert.equal(seasonPartPriorEpisodes(runtime), 10)
  // `BEASTARS FINAL SEASON Part 2` after `Part 1`: part P after part P-1 of the same name, no season word on either. A Part 3 right
  // after Part 1 has no count of Part 2 to number on from.
  const beastars = { title: 'BEASTARS FINAL SEASON Part 2', english: 'BEASTARS Final Season Part 2', rawSearchTitles: ['BEASTARS FINAL SEASON Part 2'],
    titles: ['BEASTARS FINAL SEASON Part 2'], format: 'ONA', episodes: 12, nextEpisode: 1,
    relatedTitles: [{ relationType: 'PREQUEL', format: 'ONA', episodes: 12, titles: ['BEASTARS FINAL SEASON Part 1', 'BEASTARS Final Season Part 1'] }] }
  assert.equal(seasonPartPriorEpisodes(beastars), 12)
  assert.equal(seasonPartPriorEpisodes({ ...beastars, title: 'BEASTARS FINAL SEASON Part 3', english: null, rawSearchTitles: ['BEASTARS FINAL SEASON Part 3'], titles: [] }), null)
  // A part in roman numerals is that part (`S02 Part II` names Part 2), and Part I is not it.
  assert.equal(verifyBenchmarkCandidate({ title: 'Record of Ragnarok S02 Part II 1080p NF WEB-DL' }, valkyrie).matchedAlias, 'Record of Ragnarok II Part 2')
  assert.equal(verifyBenchmarkCandidate({ title: 'Record of Ragnarok S02 Part I 1080p NF WEB-DL' }, valkyrie).matchedAlias, null)
  // The listing verifier reads a later part's run within its season too: `S01E14-E25` is BAKI-DOU Part 2's whole run after Part 1's 13
  // (final live run, 210032: refused as wrong_episode_span); a run past it covers no key.
  const bakidou = { anilistId: 210032, title: 'BAKI-DOU Part 2', english: 'BAKI-DOU: The Invincible Samurai Part 2',
    rawSearchTitles: ['BAKI-DOU Part 2', 'BAKI-DOU: The Invincible Samurai Part 2', 'BAKI-DOU: The Invincible Samurai Season 2'],
    titles: ['BAKI-DOU Part 2', 'BAKI-DOU: The Invincible Samurai Part 2'], format: 'ONA', episodes: 12, nextEpisode: 1, absoluteEpisode: 140,
    allowedEpisodes: [1, 140], year: 2026, relatedTitles: [{ id: 178789, relationType: 'PREQUEL', format: 'ONA', episodes: 13, year: 2026, titles: ['BAKI-DOU', 'BAKI-DOU: The Invincible Samurai'] }] }
  assert.ok(!verifyBenchmarkCandidate({ title: '[ToonsHub] BAKI-DOU The Invincible Samurai S01E14-E25 1080p NF WEB-DL DUAL DDP5.1 H.264 (BAKI-DOU Part 2, Dual-Audio, Multi-Subs) [BATCH]' }, bakidou).conflicts.includes('wrong_episode_span'))
  assert.ok(verifyBenchmarkCandidate({ title: '[ToonsHub] BAKI-DOU The Invincible Samurai S01E26-E30 1080p NF WEB-DL [BATCH]' }, bakidou).conflicts.includes('wrong_episode_span'))
  console.log('season part numbering regressions passed')
}

{
  // A word one own title glues with `&` (`XY&Z` of `Pocket Monsters XY&Z`) is the word another own title writes joined (`Pokémon XYZ`):
  // `Pokemon XY&Z - 01` names the target (final live run, 21356). The prequel's `Pokemon XY - 01` still does not.
  const xyz = { anilistId: 21356, title: 'Pocket Monsters XY&Z', english: 'Pokémon the Series: XYZ',
    rawSearchTitles: ['Pocket Monsters XY&Z', 'Pokémon the Series: XYZ', 'Pokémon Seria XYZ', 'Pokemon the Series: XYZ', 'Pokémon XYZ'],
    titles: ['Pokémon the Series: XYZ', 'pokemon the series xyz', 'Pocket Monsters XY&Z', 'pocket monsters xy and z', 'Pokémon XYZ', 'pokemon xyz'],
    format: 'TV', episodes: 47, nextEpisode: 1, seasonHint: 17, mappedSeason: 17, mappedEpisode: 1, absoluteEpisode: 897, chainEpisodes: 93,
    allowedEpisodes: [1, 897], year: 2015, aliasOwners: [],
    relatedTitles: [{ id: 19291, relationType: 'PREQUEL', format: 'TV', episodes: 93, year: 2013, titles: ['Pocket Monsters XY', 'Pokémon the Series: XY', 'Pokemon XY'] },
      { id: 21651, relationType: 'SIDE_STORY', format: 'MOVIE', episodes: 1, year: 2016, titles: ['Pokémon The Movie XY&Z: Volcanion to Karakuri no Magearna'] }] }
  const glued = verifyBenchmarkCandidate({ title: '(Hi10) Pokemon XY&Z - 01 (720p) (PM) (1BC8E799).mkv' }, xyz)
  assert.equal(glued.verdict, 'verified')
  assert.equal(glued.matchedAlias, 'Pokémon XY&Z')
  assert.notEqual(verifyBenchmarkCandidate({ title: 'Pokemon XY - 01.mkv' }, xyz).verdict, 'verified')
  // Only a glued word another own title writes joined: no `&` title, no derived spelling.
  const plain = { ...xyz, title: 'Pocket Monsters XYZ', rawSearchTitles: ['Pocket Monsters XYZ', 'Pokémon XYZ'], titles: ['Pocket Monsters XYZ', 'Pokémon XYZ'] }
  assert.equal(verifyBenchmarkCandidate({ title: 'Pokemon XY&Z - 01.mkv' }, plain).matchedAlias, null)
  console.log('ampersand spelling regressions passed')
}
