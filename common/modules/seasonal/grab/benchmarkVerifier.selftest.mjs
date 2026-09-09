import assert from 'node:assert/strict'
import { verifyBenchmarkCandidate, verifyBenchmarkTorrentManifest } from './benchmarkVerifier.js'
import { ANIMETOSHO_CATALOG_REFERENCE_VERSION, animetoshoCatalogReferenceUrl, readCatalogReference } from './catalogReference.js'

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
assert.notEqual(verifySource({ ...sourceReference, url: sourceReference.url.replace('.xyz', '.example') }).verdict, 'verified')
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
  assert.notEqual(verifyOwn(null).verdict, 'verified', 'literal qualifier without source is not a broadcast season fact')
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
for (const format of ['ONA', 'OVA']) {
  const namedTarget = { ...sourceTarget, format, seasonHint: null, extrasParentSeasonHint: null,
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
for (const technical of ['Upscaled', '1080p AI Upscale x265', 'AIUpscale', 'HEVC10 AAC2.0', 'AVC8 OPUS7.1']) {
  assert.equal(verify(`Example Saga S01/Example Saga S01E01 [${technical}].mkv`).verdict, 'verified', technical)
  assert.notEqual(verify(`Example Saga S01/Example Saga S01E01 [${technical} Unknown Work].mkv`).verdict, 'verified')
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
  const shortExtraTarget = { ...sourceTarget, format: 'ONA', seasonHint: null, extrasParentSeasonHint: null,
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
