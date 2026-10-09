// Bracket grammar (strict-title-v20 / strict-file-v25): release-copy vocabulary, the
// target's own format marker, consistent tracker packaging and the corpus-witnessed
// release-group registry. Every accepting rule is paired with identity negatives that must
// stay unverified: wrong work, sibling season, wrong episode, remake year, movie vs TV and
// OVA vs TV, plus `[Other-Work-2]`-style unexplained brackets.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { verifyBenchmarkCandidate, verifyBenchmarkTorrentManifest, BENCHMARK_VERIFIER_VERSION, BENCHMARK_FILE_VERIFIER_VERSION } from './benchmarkVerifier.js'
import { RELEASE_GROUP_SPELLINGS, RELEASE_GROUP_REGISTRY_SHA256, RELEASE_GROUP_REGISTRY_VERSION, RELEASE_GROUP_REGISTRY_PROVENANCE,
  EDITION_WORK_BASE_KEYS, EDITION_WORK_BASE_SHA256 } from './releaseGroupRegistry.js'
import { foldAlnum } from './titleNormalize.js'

const hash = '0123456789abcdef0123456789abcdef01234567'
const tv = {
  anilistId: 1, rawSearchTitles: ['Example Saga'], titles: ['Example Saga'], format: 'TV',
  seasonHint: 1, nextEpisode: 1, episodes: 12, allowedEpisodes: [1], year: 2011, relatedTitles: []
}
const title = (value, target = tv) => verifyBenchmarkCandidate({ title: value }, target)
const verified = (value, target = tv, message = value) => {
  const result = title(value, target)
  assert.equal(result.verdict, 'verified', `${message}: ${result.uncertainties.join(',')} ${result.conflicts.join(',')}`)
  assert.equal(result.bracketedIdentity, null, message)
}
const flagged = (value, target = tv, message = value) => {
  const result = title(value, target)
  assert.notEqual(result.verdict, 'verified', message)
  assert.ok(result.uncertainties.includes('unproven_bracketed_title_identity'), `${message}: ${result.uncertainties.join(',')}`)
}
const rejected = (value, target = tv, message = value) => assert.notEqual(title(value, target).verdict, 'verified', message)

assert.equal(BENCHMARK_VERIFIER_VERSION, 'strict-title-v20')
assert.equal(BENCHMARK_FILE_VERIFIER_VERSION, 'strict-file-v25')

// 1. Release-copy vocabulary: language/subtitle, censorship, remaster, cadence, encodes.
const copyTags = ['Engsub', 'EngSub', 'EngSubs', 'Eng Softsubs', 'Soft Eng Subs', 'Sub only', 'Subs Only', 'SOFTSUBS ENG',
  'English-Sub', 'EN,JP', 'DE,EN,JP', 'ES,EN', 'PT-BR', 'POR-BR', 'Sub Español & English', 'ENG CHI subs',
  'UNCEN', 'uncen', 'Uncensored', 'BD UNCEN 1920x1080 HEVC FLAC', 'DualAudio-Engsub-Uncen',
  'HD', 'HD 1080p', '4K', '20th', 'Weekly', 'weekly', 'Weekly 1080p', 'WEB Weekly', 'US BD, 1080p', 'UK.BD', 'US DVD', 'R1 US DVD',
  'BD_1080p_x265_ACC', 'Dual Audio_10bit_BD1080p_x265', 'DVDRip 720x480p x265 HEVC AC3x2 2.0x2',
  'BD 1080P X.265 AAC', 'BDRip 1080p HEVC QAAC', '1080p H264 Hi10P TrueHD 5.1', '1080p 60fps',
  'WEB 1080p YT VP9 AAC 2.0', 'R2JP DVD-Remux ENG', 'R2JP DVD-Encode ENG', 'Uncensor', 'Triple Audio', 'ES,EN,RU,CN', 'DVDR-720p-HEVC-AC3', 'Optional Dual Audio', 'Mini-Batch']
for (const tag of copyTags) {
  verified(`[Grp] Example Saga - 01 [${tag}].mkv`, tv, `copy tag ${tag}`)
  // `(1080p 60fps)` loses its literal-alias reading in title evidence (not bracket grammar).
  if (tag !== '1080p 60fps') verified(`[Grp] Example Saga - 01 (${tag}).mkv`, tv, `parenthesized copy tag ${tag}`)
}
// Copy words never rescue an unexplained or work-bearing bracket.
for (const tag of ['Other-Work-2', 'Side Story', 'EngSub Side Story', 'Remastered Other Work', 'Kuro', '21st', '20th Anniversary',
  'Remaster', 'Remastered', 'HD Remaster', 'Remaster 1080p', 'Remastered BD 1080p', 'HD Remaster BDRip 1080p', 'US version', 'US Cut', 'UK Edit',
  '20th Anniversary PV', 'Ultimate Batch 2018', 'Weekly Shonen Sunday']) {
  flagged(`[Grp] Example Saga - 01 [${tag}].mkv`, tv, `unexplained ${tag}`)
}
// A separately catalogued edition keeps every edition word as identity, in any word form and
// whatever technical words accompany it: the whole-phrase relation comparison alone is not enough.
const relatedEdition = (titleText, relationType = 'ALTERNATIVE', format = 'TV') =>
  ({ ...tv, relatedTitles: [{ id: 9, relationType, format, titles: [titleText] }] })
const editionRelations = [relatedEdition('Example Saga HD Remaster'), relatedEdition('Example Saga Remastered Edition'),
  relatedEdition('Example Saga Chongzhi Ban'), relatedEdition('Example Saga Weekly', 'SIDE_STORY', 'SPECIAL'),
  relatedEdition('Example Saga 20th Anniversary', 'SIDE_STORY', 'SPECIAL'), relatedEdition('Example Saga 4K Edition', 'ALTERNATIVE', 'MOVIE')]
const editionTags = ['Remaster', 'Remastered', 'Remaster 1080p', 'HD Remaster', 'HD Remaster 1080p', 'Remastered HD', 'BD HD Remaster',
  'HD Remaster BDRip 1080p', 'HD 1080p', 'FHD WEB', '4K HEVC', 'Weekly', 'Weekly 1080p', 'WEB Weekly', 'Weekly, UNCENSORED', '20th']
for (const target of editionRelations) {
  const name = target.relatedTitles[0].titles[0]
  for (const tag of editionTags) {
    flagged(`[Grp] Example Saga - 01 [${tag}].mkv`, target, `${tag} beside catalogued edition ${name}`)
    flagged(`[Grp] Example Saga - 01 (${tag}).mkv`, target, `(${tag}) beside catalogued edition ${name}`)
  }
  flagged('[HD Remaster] Example Saga - 01.mkv', target, `leading edition bracket beside ${name}`)
}
// The catalog-derived edition index covers editions the frozen snapshot does not relate.
assert.equal(createHash('sha256').update(EDITION_WORK_BASE_KEYS.join('\n')).digest('hex'), EDITION_WORK_BASE_SHA256)
assert.ok(EDITION_WORK_BASE_KEYS.includes('zhenhunjie2'), 'Zhen Hun Jie 2 Chongzhi Ban is a catalogued edition')
const uncatalogued = { ...tv, rawSearchTitles: ['Zhen Hun Jie 2'], titles: ['Zhen Hun Jie 2'], relatedTitles: [] }
for (const tag of ['HD 1080p', 'Weekly', '4K HEVC', '20th', 'Remastered']) flagged(`[Grp] Zhen Hun Jie 2 - 01 [${tag}].mkv`, uncatalogued, `index edition ${tag}`)
verified('[Grp] Zhen Hun Jie 2 - 01 [1080p].mkv', uncatalogued, 'index edition leaves ordinary technical tags alone')
// An installment ordinal in a relation (`4th Season`) is not an edition.
verified('[Grp] Example Saga - 01 [Weekly].mkv', relatedEdition('Example Saga 4th Season', 'SEQUEL'), 'season ordinal relation')
// An edition word on another work's relation (a franchise anniversary film) is not an edition of the target.
verified('[Grp] Example Saga - 01 [Weekly].mkv', relatedEdition('Example Franchise 50th Anniversary - Prologue Movie', 'OTHER', 'MOVIE'), 'franchise anniversary film')
verified('[Grp] Example Saga - 01 [HD].mkv', relatedEdition('Other Saga HD Remaster'), 'another work\'s remaster')
// Manifest roots get the same reading as titles.
{
  const remasterTarget = editionRelations[0]
  const files = root => Array.from({ length: 12 }, (_, index) => ({ path: `${root}/Example Saga - ${String(index + 1).padStart(2, '0')}.mkv`, length: 400e6 }))
  const proof = (root, target) => verifyBenchmarkTorrentManifest({ title: root, infoHash: hash, isPack: true }, target,
    { infoHash: hash, name: root, files: files(root) }, { selectedFileIndexes: [0] })
  for (const root of ['Example Saga [Remastered] [BD 1080p]', 'Example Saga [HD 1080p]', 'Example Saga (HD Remaster BDRip 1080p)', 'Example Saga [Weekly 1080p]']) {
    assert.notEqual(proof(root, remasterTarget).verdict, 'verified', `edition manifest ${root}`)
  }
  assert.equal(proof('Example Saga [HD 1080p]', tv).verdict, 'verified', 'HD manifest without a catalogued edition')
  assert.notEqual(proof('Example Saga [Remastered] [BD 1080p]', tv).verdict, 'verified', 'Remastered is never copy vocabulary')
}
// Identity negatives with otherwise neutral copy tags.
rejected('[Grp] Other Work - 01 [EngSub].mkv', tv, 'wrong work')
rejected('[Grp] Example Saga 2nd Season - 01 [UNCEN].mkv', tv, 'sibling season')
rejected('[Grp] Example Saga S02E01 [HD 1080p].mkv', tv, 'sibling season S02')
assert.equal(title('[Grp] Example Saga - 02 [Weekly].mkv').verdict, 'contradicted', 'wrong episode')
rejected('[Grp] Example Saga (1999) - 01 [Weekly].mkv', tv, 'remake year')
rejected('[Grp] Example Saga Movie [Remastered].mkv', tv, 'movie for TV target')
rejected('[Grp] Example Saga OVA - 01 [Engsub].mkv', tv, 'OVA for TV target')

// 2. The target's own format marker is a kind marker; every other format keeps it as identity.
const ova = { ...tv, format: 'OVA', episodes: 2, allowedEpisodes: [1] }
const movie = { ...tv, format: 'MOVIE', episodes: 1, allowedEpisodes: [1], seasonHint: null }
const ona = { ...tv, format: 'ONA', episodes: 1, allowedEpisodes: [1] }
const special = { ...tv, format: 'SPECIAL', episodes: 1, allowedEpisodes: [1] }
for (const marker of ['OVA', 'OAD', 'OAV']) assert.equal(title(`[Grp] Example Saga - 01 [${marker}].mkv`, ova).bracketedIdentity, null, `OVA target ${marker}`)
verified('[Grp] Example Saga - 01 [OVA].mkv', ova)
verified('[Grp] Example Saga [Movie].mkv', movie)
verified('[Grp] Example Saga (Movie) [1080p].mkv', movie)
verified('[Grp] Example Saga (Film).mkv', movie)
flagged('[Grp] Example Saga - 01 [OVA].mkv', tv, 'OVA marker on TV target')
flagged('[Grp] Example Saga [Movie].mkv', tv, 'Movie marker on TV target')
flagged('[Grp] Example Saga [Movie].mkv', ova, 'Movie marker on OVA target')
flagged('[Grp] Example Saga [OVA].mkv', movie, 'OVA marker on MOVIE target')
flagged('[Grp] Example Saga - 01 [OVA].mkv', ona, 'OVA marker on ONA target')
flagged('[Grp] Example Saga - 01 [Movie].mkv', special, 'Movie marker on SPECIAL target')
flagged('[Grp] Example Saga [Movie 2].mkv', movie, 'numbered movie is not a bare kind marker')
flagged('[Grp] Example Saga - 01 [OVA 2].mkv', ova, 'numbered OVA is not a bare kind marker')
rejected('[Grp] Other Work [Movie].mkv', movie, 'kind marker never proves the work')

// 3. Tracker packaging `ep. N-M of K` agrees with target and, when known, the file tree.
const twoEpisode = { ...tv, episodes: 2 }
for (const packaging of ['ep. 1-2 of 2', 'ep.1-2 of 2', 'ep 1-2 of 2', 'Ep.1-2', 'ep. 1-2', 'ep. 1-2 of ?', 'ep.1-2of2', 'Episodes 1-2 of 2']) {
  assert.equal(title(`[Grp] Example Saga - 01 (${packaging}).mkv`, twoEpisode).bracketedIdentity, null, packaging)
}
assert.equal(title('[Grp] Example Saga - 01 (ep. 1 of 1).mkv', { ...tv, episodes: 1 }).bracketedIdentity, null)
for (const packaging of ['ep. 1-2 of 12', 'ep. 3-4 of 4', 'ep. 2-1 of 2', 'ep. 1-3 of 2', 'ep. 0-2 of 2', 'ep. 1-2 of 2 Other Work']) {
  flagged(`[Grp] Example Saga - 01 (${packaging}).mkv`, twoEpisode, `inconsistent packaging ${packaging}`)
}
{
  const candidate = { title: 'Example Saga (ep. 1-2 of 2) [BD 1080p]', infoHash: hash, isPack: true }
  const files = count => Array.from({ length: count }, (_, index) => ({
    path: `Example Saga (ep. 1-2 of 2)/Example Saga - ${String(index + 1).padStart(2, '0')}.mkv`, length: 100000000 }))
  const proof = (count, target = twoEpisode, indexes = [0]) => verifyBenchmarkTorrentManifest(candidate, target,
    { infoHash: hash, name: 'Example Saga (ep. 1-2 of 2)', files: files(count) }, { selectedFileIndexes: indexes })
  assert.equal(proof(2).verdict, 'verified', 'packaging agrees with the two-video manifest')
  const three = proof(3)
  assert.notEqual(three.verdict, 'verified', 'packaging disagrees with a three-video manifest')
  assert.ok(three.uncertainties.includes('candidate_unproven_bracketed_title_identity'))
  assert.notEqual(proof(2, { ...twoEpisode, episodes: 12 }).verdict, 'verified', 'stated total disagrees with the catalog')
  assert.equal(proof(2, twoEpisode, [1]).verdict, 'contradicted', 'wrong episode file')
  assert.notEqual(proof(2, { ...twoEpisode, rawSearchTitles: ['Other Work'], titles: ['Other Work'] }).verdict, 'verified', 'wrong work')
}
// A range beyond the frozen episode count, or with no count to bound it, is another version's
// packaging (a 26-episode original beside a 12-episode remake), not this target's.
for (const packaging of ['Ep.1-26', 'ep. 1-26 of ?', 'ep. 1-24']) {
  flagged(`[Grp] Example Saga - 01 (${packaging}).mkv`, tv, `range beyond the episode count ${packaging}`)
}
flagged('[Grp] Example Saga - 01 (ep. 1-26 of 26).mkv', { ...tv, episodes: null }, 'unknown episode count without a manifest')
{
  const files = (root, count) => Array.from({ length: count }, (_, index) => ({ path: `${root}/Example Saga - ${String(index + 1).padStart(2, '0')}.mkv`, length: 400e6 }))
  for (const [root, count] of [['Example Saga (Ep.1-26) [DVDRip]', 26], ['Example Saga (ep. 1-26 of ?) [DVDRip]', 26], ['Example Saga (Ep.1-24) [BD 1080p]', 24]]) {
    const proof = verifyBenchmarkTorrentManifest({ title: root, infoHash: hash, isPack: true }, tv,
      { infoHash: hash, name: root, files: files(root, count) }, { selectedFileIndexes: [0] })
    assert.notEqual(proof.verdict, 'verified', `oversized packaging manifest ${root}`)
  }
}

// 4. Corpus-witnessed release-group registry: hash-pinned witnessed spellings, never folds.
const groupSpelling = value => String(value).normalize('NFKC').toLocaleLowerCase('en-US').replace(/\s+/g, ' ').trim()
assert.equal(RELEASE_GROUP_REGISTRY_VERSION, 'corpus-group-registry-v2')
assert.equal(createHash('sha256').update(RELEASE_GROUP_SPELLINGS.join('\n')).digest('hex'), RELEASE_GROUP_REGISTRY_SHA256)
assert.ok(RELEASE_GROUP_SPELLINGS.length > 1000)
assert.deepEqual([...RELEASE_GROUP_SPELLINGS], [...new Set(RELEASE_GROUP_SPELLINGS)].sort((a, b) => a < b ? -1 : a > b ? 1 : 0))
for (const spelling of RELEASE_GROUP_SPELLINGS) assert.ok(spelling === groupSpelling(spelling) && foldAlnum(spelling).length >= 4, spelling)
assert.equal(RELEASE_GROUP_REGISTRY_PROVENANCE.minWitnessWorks, 3)
for (const spelling of ['judas', 'subdesu-h', 'erai-raws']) assert.ok(RELEASE_GROUP_SPELLINGS.includes(spelling), spelling)
// Catalog title words, kind words and version phrases never enter the registry, however often they lead a title.
for (const spelling of ['kuro', 'other-work-2', 'side story', 'ova', 'movie', 'remaster', 'example saga', '80stvseries', '80s tv series']) {
  assert.ok(!RELEASE_GROUP_SPELLINGS.includes(spelling), spelling)
}
// Folding never maps spaced identity text onto a witnessed group spelling.
flagged('[Grp] Example Saga - 01 [DB Super].mkv', tv, 'spaced text folding onto a group key')
flagged('[Grp] Example Saga - 01 [80s TV Series].mkv', tv, 'decade version phrase')
flagged('[Grp] Example Saga - 01 [80sTVSeries].mkv', tv, 'decade version phrase, joined')
verified('[Grp] Example Saga - 01 [DBSuper].mkv', tv, 'a witnessed group unrelated to the target stays a group')
// A group spelling whose words or initialisms name the target family stays identity there.
const onePiece = { ...tv, rawSearchTitles: ['One Piece'], titles: ['One Piece'], episodes: null, year: 1999 }
const dragonBall = { ...tv, rawSearchTitles: ['Dragon Ball'], titles: ['Dragon Ball'], episodes: 153, year: 1986,
  relatedTitles: [{ id: 9, relationType: 'SEQUEL', format: 'TV', titles: ['Dragon Ball Z'] }] }
const dragonBallZ = { ...tv, rawSearchTitles: ['Dragon Ball Z'], titles: ['Dragon Ball Z'], episodes: 291, year: 1989,
  relatedTitles: [{ id: 9, relationType: 'ALTERNATIVE', format: 'TV', titles: ['Dragon Ball Kai'] }] }
for (const tag of ['One Pace', 'One_Pace', 'OnePace']) {
  flagged(`[Grp] One Piece - 001 [${tag}] [1080p].mkv`, onePiece, `fan edit ${tag} on its source`)
  flagged(`[Grp] [${tag}] One Piece - 001.mkv`, onePiece, `fan edit ${tag} as a second leading bracket`)
}
for (const tag of ['DBSuper', 'DB Super', 'DBZRenaissance']) flagged(`[Grp] Dragon Ball - 001 [${tag}].mkv`, dragonBall, `${tag} on Dragon Ball`)
for (const tag of ['GoldenKai', 'Golden Kai', 'DBZRenaissance']) flagged(`[Grp] Dragon Ball Z - 01 [${tag}].mkv`, dragonBallZ, `${tag} on Dragon Ball Z`)
verified('[Grp] Example Saga - 01 [Judas].mkv', tv, 'trailing witnessed group')
verified('[Grp] Example Saga - 01 [1080p] [SubDesu-H] [ABCD1234].mkv', tv, 'witnessed group inside the trailing run')
verified('Example Saga - 01 (BD 1080p)(Dual Audio)[Judas](v2).mkv', tv, 'witnessed group before a version bracket')
verified('[Eng-Sub] [SubDesu-H] Example Saga - 01.mkv', tv, 'witnessed group in the leading run')
flagged('[Grp] Example Saga [Judas] - 01.mkv', tv, 'a witnessed group between title and episode is not a group slot')
flagged('[Grp] Example Saga [Judas] Other Work - 01.mkv', tv, 'a witnessed group inside the title')
flagged('[Grp] Example Saga - 01 [Other-Work-2].mkv', tv, 'unwitnessed trailing bracket')
flagged('[Grp] [Other-Work-2] Example Saga - 01.mkv', tv, 'unwitnessed second leading bracket')
const judasRelated = { ...tv, relatedTitles: [{ id: 9, relationType: 'SIDE_STORY', format: 'OVA', titles: ['Judas'] }] }
flagged('[Grp] Example Saga - 01 [Judas].mkv', judasRelated, 'a registry key naming a frozen relation stays identity')
rejected('[Grp] Other Work - 01 [Judas].mkv', tv, 'registry group never proves the work')
rejected('[Grp] Example Saga S02E01 [Judas].mkv', tv, 'registry group with sibling season')
assert.equal(title('[Grp] Example Saga - 03 [Judas].mkv').verdict, 'contradicted', 'registry group with wrong episode')
rejected('[Grp] Example Saga (1999) - 01 [Judas].mkv', tv, 'registry group with remake year')
rejected('[Grp] Example Saga - 01 [OVA] [Judas].mkv', tv, 'registry group beside an OVA marker on TV')
rejected('[Grp] Example Saga [Movie] [Judas].mkv', tv, 'registry group beside a movie marker on TV')

console.log('bracket grammar, kind markers, packaging and release-group registry selftests passed')
