import assert from 'node:assert/strict'
import { inspectCandidateManifest } from '../common/modules/seasonal/grab/candidateInspection.js'
import { verifyBenchmarkTorrentManifest } from '../common/modules/seasonal/grab/benchmarkVerifier.js'

const target = { anilistId: 1, rawSearchTitles: ['Chained Soldier'], titles: ['Chained Soldier'],
  format: 'TV', seasonHint: 1, nextEpisode: 1, episodes: 12, allowedEpisodes: [1] }
const hash = '0123456789abcdef0123456789abcdef01234567'
const roots = ['Chained Soldier S01', 'Chained Soldier Season 1',
  'Chained Soldier S01 1080p Dual Audio BDRip 10 bits DD+ x265-EMBER']
const names = ['S01E01-Birth, Yuuki, Awakening [A3B7C38F].mkv', 'S01E01.mkv', '01.mkv',
  'Episode 01.mkv', 'E01.mkv', '01 - Birth, Yuuki, Awakening.mkv',
  'Video/S01E01-Birth.mkv', 'Disc 1/S01E01-Birth.mkv']
const candidate = root => ({ title: root, infoHash: hash, isPack: true })
const manifest = (root, files) => ({ infoHash: hash, name: root,
  files: files.map(name => ({ path: `${root}/${name}`, length: 500000000 })) })
const offline = async () => { throw new Error('No source evidence needed for these fixtures') }
for (const root of roots) for (const name of names) {
  const files = manifest(root, [name, name.replace(/01/g, '02')])
  const result = await inspectCandidateManifest(candidate(root), target, files, { matchedEpisode: 1, fetchImpl: offline })
  assert.deepEqual(result.deliverySelectedFileIndexes, [0], `${root}/${name}: exact episode subset`)
  assert.equal(result.verification.verdict, 'verified', `${root}/${name}: complementary identity`)
  assert.notEqual(verifyBenchmarkTorrentManifest(candidate(root), target, files, { selectedFileIndexes: [1] }).verdict,
    'verified', `${name}: wrong episode/season must not borrow folder proof`)
}
const root = roots[0]
for (const name of ['Another Work/S01E01-Birth.mkv', 'Extras/S01E01-Birth.mkv',
  'Sample/S01E01-Birth.mkv', 'NCOP/S01E01-Birth.mkv', 'Season 2/01.mkv',
  '01 - Side Story.mkv', '01 [Side Story].mkv', '999.mkv', '0.mkv']) {
  assert.notEqual(verifyBenchmarkTorrentManifest(candidate(root), target, manifest(root, [name]),
    { selectedFileIndexes: [0] }).verdict, 'verified', name)
}
for (const badRoot of ['Another Work S01', 'Chained Soldier S02', 'Chained Soldier S01-S02', 'Chained Soldier']) {
  assert.notEqual(verifyBenchmarkTorrentManifest(candidate(badRoot), target, manifest(badRoot, ['01.mkv']),
    { selectedFileIndexes: [0] }).verdict, 'verified', badRoot)
}
// A trailing group tag names no work; the selected file proves its own (identity-audit step 2).
assert.equal(verifyBenchmarkTorrentManifest(candidate(roots[2]), target,
  manifest(roots[2].replace('EMBER', 'OtherGroup'), [names[0]]), { selectedFileIndexes: [0] }).verdict, 'verified', 'unbound suffix')
// Step 2 flipped: the scene group slot (`x265-EMBER`) is a group even when a related work's
// title ends in the same word; only a bracket holding the related title alone, or the words
// it adds, is a claim (`unproven_related_bracket`).
assert.equal(verifyBenchmarkTorrentManifest(candidate(roots[2]), {
  ...target, relatedTitles: [{ id: 2, relationType: 'SIDE_STORY', titles: ['Chained Soldier EMBER'] }]
}, manifest(roots[2], [names[0]]), { selectedFileIndexes: [0] }).verdict, 'verified', 'a sibling word in the group slot')
assert.notEqual(verifyBenchmarkTorrentManifest(candidate(roots[0]), {
  ...target, relatedTitles: [{ id: 2, relationType: 'SIDE_STORY', titles: ['Chained Soldier EMBER'] }]
}, manifest(roots[0], ['Chained Soldier - 01 [EMBER].mkv']), { selectedFileIndexes: [0] }).verdict, 'verified', 'the sibling word alone in a bracket')
assert.notEqual(verifyBenchmarkTorrentManifest(candidate(root), {
  ...target, relatedTitles: [{ id: 2, relationType: 'SEQUEL', titles: ['Chained Soldier'] }]
}, manifest(root, ['01.mkv']), { selectedFileIndexes: [0] }).verdict, 'verified', 'shared identity still needs proof')
console.log('PASS folder identity: 24 production selections, wrong-file pairs, unrelated folders, extras, credits, missing/ambiguous season, unbound groups and shared aliases')
for (const name of ['[EMBER] S01E01-Birth.mkv', '[EMBER] 01.mkv', '[EMBER] Episode 01.mkv', '[EMBER] 01 - Birth.mkv']) {
  const result = await inspectCandidateManifest(candidate(`[EMBER] ${root}`), target, manifest(root, [name]), { matchedEpisode: 1, fetchImpl: offline })
  assert.equal(result.verification.verdict, 'verified', name)
}
for (const tag of ['POR-BR', 'SPA-LA', 'ARA', 'RUS']) {
  const files = manifest(root, [`Chained Soldier S01E01 [${tag}].mkv`])
  assert.equal(verifyBenchmarkTorrentManifest(candidate(root), target, files, { selectedFileIndexes: [0] }).verdict, 'verified', tag)
  assert.notEqual(verifyBenchmarkTorrentManifest(candidate(root), {
    ...target, relatedTitles: [{ id: 2, relationType: 'SIDE_STORY', titles: [`Chained Soldier ${tag}`] }]
  }, files, { selectedFileIndexes: [0] }).verdict, 'verified', `known sibling ${tag}`)
}
console.log('PASS repeated file groups and language metadata with sibling vetoes')
for (const name of ['Season 1/01.mkv', 'Season 1/Video/S01E01-Birth.mkv', 'S01/Disc 1/Episode 01.mkv']) {
  const result = await inspectCandidateManifest(candidate(root), target,
    manifest('Chained Soldier', [name]), { matchedEpisode: 1, fetchImpl: offline })
  assert.equal(result.verification.verdict, 'verified', `separate series/season folders: ${name}`)
}
for (const name of ['Season 2/01.mkv', 'Season 1/Another Work/01.mkv', 'Season 1/Season 2/01.mkv']) {
  assert.notEqual(verifyBenchmarkTorrentManifest(candidate(root), target, manifest('Chained Soldier', [name]),
    { selectedFileIndexes: [0] }).verdict, 'verified', name)
}
console.log('PASS separate series and season folders with conflicting season/identity vetoes')
