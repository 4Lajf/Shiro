import assert from 'node:assert/strict'
import { verifyBenchmarkTorrentManifest } from './benchmarkVerifier.js'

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

console.log('benchmark verifier regressions passed')
