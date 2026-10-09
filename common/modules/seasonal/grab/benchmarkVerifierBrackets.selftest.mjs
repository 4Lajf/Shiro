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
import { ANIMETOSHO_CATALOG_REFERENCE_VERSION } from './catalogReference.js'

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

assert.equal(BENCHMARK_VERIFIER_VERSION, 'strict-title-v21')
assert.equal(BENCHMARK_FILE_VERIFIER_VERSION, 'strict-file-v27')

// 1. Release-copy vocabulary: language/subtitle, censorship, remaster, cadence, encodes.
const copyTags = ['Engsub', 'EngSub', 'EngSubs', 'Eng Softsubs', 'Soft Eng Subs', 'Sub only', 'Subs Only', 'SOFTSUBS ENG',
  'English-Sub', 'EN,JP', 'DE,EN,JP', 'ES,EN', 'PT-BR', 'POR-BR', 'Sub Español & English', 'ENG CHI subs',
  'UNCEN', 'uncen', 'Uncensored', 'BD UNCEN 1920x1080 HEVC FLAC', 'DualAudio-Engsub-Uncen',
  'HD', 'Weekly', 'weekly', 'Weekly 1080p', 'WEB Weekly', 'US BD, 1080p', 'UK.BD', 'US DVD',
  // A DVD region is copy provenance only directly beside its disc word (alone or in a run of regions).
  'R1 US DVD', 'DVD R2', 'R2 BD 1080p', 'R2JP DVD',
  'BD_1080p_x265_ACC', 'Dual Audio_10bit_BD1080p_x265', 'DVDRip 720x480p x265 HEVC AC3x2 2.0x2',
  'BD 1080P X.265 AAC', 'BDRip 1080p HEVC QAAC', '1080p H264 Hi10P TrueHD 5.1', '1080p 60fps',
  'WEB 1080p YT VP9 AAC 2.0', 'R2JP DVD-Remux ENG', 'R2JP DVD-Encode ENG', 'Uncensor', 'Triple Audio', 'ES,EN,RU,CN', 'DVDR-720p-HEVC-AC3', 'Optional Dual Audio', 'Mini-Batch']
for (const tag of copyTags) {
  verified(`[Grp] Example Saga - 01 [${tag}].mkv`, tv, `copy tag ${tag}`)
  // `(1080p 60fps)` loses its literal-alias reading in title evidence (not bracket grammar).
  if (tag !== '1080p 60fps') verified(`[Grp] Example Saga - 01 (${tag}).mkv`, tv, `parenthesized copy tag ${tag}`)
}
// Copy words never rescue an unexplained or work-bearing bracket.
for (const tag of ['Other-Work-2', 'Side Story', 'EngSub Side Story', 'Remastered Other Work', 'Kuro', '21st', '20th', '10th', '15th', '20th Anniversary',
  'Remaster', 'Remastered', 'HD Remaster', 'Remaster 1080p', 'Remastered BD 1080p', 'HD Remaster BDRip 1080p', 'US version', 'US Cut', 'UK Edit',
  '20th Anniversary PV', 'Ultimate Batch 2018', 'Weekly Shonen Sunday',
  // A region away from any disc word can name a cut or a sequel (`Code Geass R2`).
  'R2 1080p', '1080p R2', 'R2 x264 BD', 'R2JP 1080p', 'US 1080p', 'R2 WEB',
  // Video-grade words are edition claims as often as copy grades (Gundam SEED Destiny HD
  // Remaster is catalogued separately and recorded nowhere in its snapshot), so beside other
  // words they stay identity. Only a bare 2-letter `[HD]` or `[4K]` falls under the key-length rule.
  'HD 1080p', 'HD BDRip 1080p', 'HD BD 1080p x264 FLAC', 'FHD WEB', 'UHD 2160p', '4K HEVC']) {
  flagged(`[Grp] Example Saga - 01 [${tag}].mkv`, tv, `unexplained ${tag}`)
}
// A bare `[10th]`..`[95th]` is an installment claim on a series: Yami Shibai 10 and 15 are
// separately catalogued 13-episode works that the season-1 snapshot does not relate.
{
  const yami = { anilistId: 19383, rawSearchTitles: ['Yami Shibai', 'Theatre of Darkness: Yamishibai'], titles: ['Yami Shibai', 'Theatre of Darkness: Yamishibai'],
    format: 'TV_SHORT', seasonHint: 1, nextEpisode: 1, episodes: 13, allowedEpisodes: [1], year: 2013,
    relatedTitles: [{ id: 2, relationType: 'SEQUEL', format: 'TV_SHORT', titles: ['Yami Shibai 2'] }] }
  for (const ord of ['10th', '15th']) {
    flagged(`[Grp] Yami Shibai - 01 [${ord}].mkv`, yami, `series ordinal ${ord}`)
    flagged(`[Grp] Yami Shibai [${ord}] - 01 [1080p].mkv`, yami, `series ordinal ${ord} before the episode`)
    flagged(`[Grp] Theatre of Darkness Yamishibai - 01 [${ord}] [1080p].mkv`, yami, `series ordinal ${ord} on an alias`)
    const root = `[Grp] Yami Shibai [${ord}] [1080p]`
    const files = Array.from({ length: 13 }, (_, index) => ({ path: `${root}/[Grp] Yami Shibai [${ord}] - ${String(index + 1).padStart(2, '0')} [1080p].mkv`, length: 1.5e8 }))
    assert.notEqual(verifyBenchmarkTorrentManifest({ title: root, infoHash: hash, isPack: true }, structuredClone(yami),
      { infoHash: hash, name: root, files }, { selectedFileIndexes: [0] }).verdict, 'verified', `series ordinal ${ord} pack`)
  }
  // The only edition reading: a MOVIE whose own film installment (`Movie 13`) the release
  // states outside its brackets, with no relation carrying the ordinal's number.
  const film = { anilistId: 5460, rawSearchTitles: ['Detective Conan Movie 13: The Raven Chaser', 'Detective Conan: The Raven Chaser'],
    titles: ['Detective Conan Movie 13: The Raven Chaser', 'Detective Conan: The Raven Chaser'], format: 'MOVIE', seasonHint: null,
    nextEpisode: 1, episodes: 1, allowedEpisodes: [1], year: 2009, relatedTitles: [{ id: 3, relationType: 'PARENT', format: 'TV', titles: ['Detective Conan'] }] }
  verified('[Grp] Detective Conan Movie 13 - The Raven Chaser (2009) [20th] [1080p] [AV1].mkv', film, 'anniversary ordinal on the stated own film')
  flagged('[Grp] Detective Conan - The Raven Chaser (2009) [20th] [1080p].mkv', film, 'film installment not stated')
  flagged('[Grp] Detective Conan Movie 13 - The Raven Chaser (2009) [20th] [1080p].mkv',
    { ...film, relatedTitles: [...film.relatedTitles, { id: 4, relationType: 'OTHER', format: 'MOVIE', titles: ['Detective Conan Movie 20: The Darkest Nightmare'] }] },
    'a relation carries the ordinal number')
  flagged('[Grp] Detective Conan Movie 13 - The Raven Chaser (2009) [20th] [1080p].mkv', { ...film, format: 'TV' }, 'not a film')
  flagged('[Grp] Detective Conan Movie 13 - The Raven Chaser (2009) [21st] [1080p].mkv', film, 'not an anniversary ordinal')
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
  assert.notEqual(proof('Example Saga [HD 1080p]', tv).verdict, 'verified', 'HD manifest without a catalogued edition')
  assert.notEqual(proof('Example Saga (HD BD 1080p x264 FLAC)', tv).verdict, 'verified', 'HD pack root without a catalogued edition')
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
// The registry lookup ignores case, so the family check must too: all-caps and all-lowercase
// spellings have no case boundary to split words on.
const dbSpellings = ['DBSuper', 'DB Super', 'DBZRenaissance', 'DBSUPER', 'dbsuper', 'DBZRENAISSANCE', 'dbzrenaissance']
const dbzSpellings = ['GoldenKai', 'Golden Kai', 'DBZRenaissance', 'GOLDENKAI', 'goldenkai', 'DBZIMRAN', 'dbzimran', 'DBZRENAISSANCE']
for (const tag of dbSpellings) flagged(`[Grp] Dragon Ball - 001 [${tag}].mkv`, dragonBall, `${tag} on Dragon Ball`)
for (const tag of dbzSpellings) flagged(`[Grp] Dragon Ball Z - 01 [${tag}].mkv`, dragonBallZ, `${tag} on Dragon Ball Z`)
for (const tag of ['ONE PACE', 'one pace', 'ONE_PACE']) flagged(`[Grp] One Piece - 001 [${tag}] [1080p].mkv`, onePiece, `fan edit ${tag} on its source`)
{
  const single = (name, target) => verifyBenchmarkTorrentManifest({ title: name.replace(/\.mkv$/, ''), infoHash: hash }, target,
    { infoHash: hash, name, files: [{ path: name, length: 400e6 }] }, { selectedFileIndexes: [0] })
  for (const [name, target] of [['[Grp] Dragon Ball - 01 [DBSUPER].mkv', dragonBall], ['[Grp] Dragon Ball - 01 [dbsuper].mkv', dragonBall],
    ['[Grp] Dragon Ball Z - 01 [GOLDENKAI].mkv', dragonBallZ], ['[Grp] Dragon Ball Z - 01 [DBZIMRAN].mkv', dragonBallZ],
    ['[Grp] Example Saga - 01 [HD 1080p].mkv', tv]]) {
    assert.notEqual(single(name, target).verdict, 'verified', `single-file manifest ${name}`)
  }
  assert.equal(single('[Grp] Example Saga - 01 [DBSUPER].mkv', tv).verdict, 'verified', 'all-caps witnessed group on an unrelated target')
}
verified('[Grp] Example Saga - 01 [DBSUPER].mkv', tv, 'all-caps witnessed group unrelated to the target stays a group')
// A family initialism with no second name after it is not a franchise claim.
const porcoRosso = { ...tv, rawSearchTitles: ['Porco Rosso'], titles: ['Porco Rosso'] }
for (const tag of ['Prof', 'PROF']) verified(`[Grp] Porco Rosso - 01 [${tag}].mkv`, porcoRosso, `${tag} beside the initialism pr`)
// A 3-letter family word inside a group name is a fragment, not a franchise claim.
verified('[Grp] Example Saga - 01 [HorribleSubs].mkv', relatedEdition('Example Saga Les Liens', 'SIDE_STORY', 'MOVIE'), '`les` inside HorribleSubs')
verified('[Grp] My Teen Romantic Comedy - 01 [MTBB].mkv', { ...tv, rawSearchTitles: ['My Teen Romantic Comedy'], titles: ['My Teen Romantic Comedy'] }, 'MTBB beside the initialism mt')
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

// 5. An alias whose only distinction from a related work's title is a catalog qualifier is
// shared with that work. Copy vocabulary must never be the last guard against it.
// Shape of MAL 14837 Dragon Ball Z: Kami to Kami (2013 film; PARENT TV `Dragon Ball Z`).
const kamiToKami = { anilistId: 16498, format: 'MOVIE', year: 2013, episodes: 1, allowedEpisodes: [1], seasonHint: null, nextEpisode: 1,
  rawSearchTitles: ['Dragon Ball Z: Kami to Kami', 'Dragon Ball Z: Battle of Gods', 'Dragon Ball Z 2013', 'DBZ (2013)'],
  titles: ['Dragon Ball Z: Kami to Kami', 'Dragon Ball Z: Battle of Gods', 'Dragon Ball Z 2013', 'DBZ (2013)', 'Dragon Ball Z'],
  relatedTitles: [{ id: 813, relationType: 'PARENT', format: 'TV', year: 1989, titles: ['Dragon Ball Z', 'DBZ', 'Dragonball Z'] }] }
for (const value of ['[MKV] Dragon Ball Z [PT-BR] [DVDRip] [x264] [AAC]', '[TekkenQ8] DRAGON BALL Z [Dual Audio] [BD 720p] [ English & Arabic Sub ]',
  '[Grp] Dragon Ball Z - 01 [EngSub] [1080p].mkv', '[MKV] Dragon Ball Z [DVDRip] [x264] [AAC]', '[Grp] Dragon Ball Z [Movie] [BD 1080p].mkv',
  '[Grp] DBZ [BD 1080p].mkv']) {
  rejected(value, kamiToKami, `yearless parent title on the 2013 film: ${value}`)
}
{
  const name = '[MKV] Dragon Ball Z [PT-BR] [DVDRip] [x264] [AAC]'
  const manifest = { infoHash: hash, name, files: [{ path: `${name}/Dragon Ball Z [PT-BR] - 01.mkv`, length: 400e6 }] }
  assert.notEqual(verifyBenchmarkTorrentManifest({ title: name, infoHash: hash }, kamiToKami, manifest, { selectedFileIndexes: [0] }).verdict,
    'verified', 'yearless parent title manifest on the 2013 film')
}
for (const value of ['[Grp] Dragon Ball Z 2013 [1080p].mkv', '[Grp] Dragon Ball Z (2013) [PT-BR] [1080p].mkv',
  '[Grp] Dragon Ball Z - Battle of Gods [1080p].mkv', '[Grp] Dragon Ball Z Kami to Kami [EngSub].mkv']) {
  verified(value, kamiToKami, `film named by its own title or year: ${value}`)
}
// Shape of MAL 39487 (2019 film, alias `Lupin III (2019)`, PARENT TV `Lupin III`).
const fujikoLie = { ...kamiToKami, anilistId: 104454, year: 2019, rawSearchTitles: ['LUPIN THE IIIRD: Mine Fujiko no Uso', 'Lupin III (2019)'],
  titles: ['LUPIN THE IIIRD: Mine Fujiko no Uso', 'Lupin III (2019)', 'Lupin III'],
  relatedTitles: [{ id: 1412, relationType: 'PARENT', format: 'TV', year: 1971, titles: ['Lupin III', 'Lupin the 3rd'] }] }
rejected('[Grp] Lupin III [Movie] [BD 1080p].mkv', fujikoLie, 'own-format marker beside the parent title')
rejected('[Grp] Lupin III [BD 1080p].mkv', fujikoLie, 'parent title on the 2019 film')
verified('[Grp] Lupin III (2019) [BD 1080p].mkv', fujikoLie, 'parent title with the film year')
// Shape of MAL 2594 Piano no Mori (2007 film; ALTERNATIVE TV `Piano no Mori (TV)`).
const pianoFilm = { ...kamiToKami, anilistId: 2594, year: 2007, rawSearchTitles: ['Piano no Mori', 'pnm'], titles: ['Piano no Mori'],
  relatedTitles: [{ id: 100401, relationType: 'ALTERNATIVE', format: 'TV', year: 2018, titles: ['Piano no Mori (TV)', 'Forest of Piano'] }] }
for (const value of ['[NoobSubs] Piano no Mori 01-24 (720p 8bit AAC MP4)', '[NoobSubs] Piano no Mori 01-11 (720p 8bit AAC MP4)',
  '[NoobSubs] Piano no Mori 01-24 (720p 8bit AAC)']) {
  rejected(value, pianoFilm, `format-qualified series title on the film: ${value}`)
}
verified('[Drag] Piano no Mori (2007) (BD 1080p x264 10-bit FLAC)', pianoFilm, 'film with its own year')
// The film year may be stated by the immutable directory that holds the file (MAL 2594's
// `[Drag]` torrent), never by a directory naming another or a second year, and never over a
// file that names another year, episode or the series' own qualifier.
{
  const film = (paths, message, expected = 'verified') => {
    const root = paths[0].split('/')[0]
    const result = verifyBenchmarkTorrentManifest({ title: root, infoHash: hash }, pianoFilm,
      { infoHash: hash, name: root, files: paths.map(path => ({ path, length: 9e9 })) }, { selectedFileIndexes: [0] })
    if (expected === 'verified') assert.equal(result.verdict, 'verified', `${message}: ${result.uncertainties.join(',')} ${result.conflicts.join(',')}`)
    else assert.notEqual(result.verdict, 'verified', message)
  }
  film(['[Drag] Piano no Mori (2007) (BD 1080p x264 10-bit FLAC)/[Drag] Piano no Mori (BD 1080p x264 10-bit FLAC) [5CDC73C1].mkv'],
    'yearless film file inside its year-stated root')
  film(['[Drag] Piano no Mori (BD 1080p x264 10-bit FLAC)/[Drag] Piano no Mori (BD 1080p x264 10-bit FLAC) [5CDC73C1].mkv'],
    'yearless film file inside a yearless root', 'rejected')
  film(['Piano no Mori (2018)/Piano no Mori.mkv'], 'root stating the series year', 'rejected')
  film(['Piano no Mori (2007) + TV (2018)/Piano no Mori.mkv', 'Piano no Mori (2007) + TV (2018)/Piano no Mori - 01.mkv'],
    'root stating two years', 'rejected')
  film(['Piano no Mori (2007)/Piano no Mori (2018).mkv'], 'file stating another year inside the film root', 'rejected')
  film(['Piano no Mori (2007)/Piano no Mori - 05.mkv'], 'series episode number inside the film root', 'rejected')
  film(['Piano no Mori (2007)/Piano no Mori (TV) - 01.mkv'], 'series-qualified file inside the film root', 'rejected')
  film(['Piano no Mori (2007)/Extras/Piano no Mori (TV)/Piano no Mori - 01.mkv'], 'series folder below the film root', 'rejected')
}
// Shape of MAL 29511 Ongaku Shoujo (2015 short film) beside `Ongaku Shoujo (TV)` (2018): the
// series' simulcast episode is not the film.
const ongakuFilm = { ...kamiToKami, anilistId: 21402, year: 2015, rawSearchTitles: ['Ongaku Shoujo', 'Anime Mirai 2015'], titles: ['Ongaku Shoujo'],
  relatedTitles: [{ id: 100388, relationType: 'OTHER', format: 'TV', year: 2018, titles: ['Ongaku Shoujo (TV)', 'Music Girls'] }] }
rejected('[HorribleSubs] Ongaku Shoujo - 01 [1080p].mkv', ongakuFilm, 'series simulcast episode on the same-named film')
// A sequel season is separated from its same-named prequel by the season gates, not the year.
const gurazeni2 = { ...tv, anilistId: 101990, year: 2018, seasonHint: 2, rawSearchTitles: ['Gurazeni 2nd Season', 'Gurazeni (2018)'],
  titles: ['Gurazeni 2nd Season', 'Gurazeni (2018)', 'Gurazeni'],
  relatedTitles: [{ id: 100181, relationType: 'PREQUEL', format: 'TV', year: 2018, titles: ['Gurazeni', 'Gurazeni: Money Pitch'] }] }
verified('[Erai-raws] Gurazeni 2nd Season - 01 [1080p].mkv', gurazeni2, 'sequel season stated beside the prequel title')
rejected('[Grp] Gurazeni - 01 [1080p].mkv', gurazeni2, 'bare prequel title on the sequel season')
// A series target keeps its literal title beside a same-named, qualified film.
const seriesBesideFilm = { ...tv, rawSearchTitles: ['One Piece'], titles: ['One Piece'], episodes: null, year: 1999,
  relatedTitles: [{ id: 459, relationType: 'SIDE_STORY', format: 'MOVIE', year: 2000, titles: ['ONE PIECE (Movie)'] }] }
verified('[Grp] One Piece - 01 [1080p].mkv', seriesBesideFilm, 'series beside its qualified first film')
// A series target keeps its year alias too: its episode numbering separates it from a
// different-format relation of the same name. Shape of MAL 133 Green Green (TV 2003, 12 eps;
// ALTERNATIVE 1-episode OVA `Green Green`) and MAL 37302 Kemurikusa (TV 2019; PARENT 2-episode
// ONA `Kemurikusa`). Their extra markers, other years and out-of-range episodes stay vetoed.
const greenGreen = { ...tv, anilistId: 133, year: 2003, rawSearchTitles: ['Green Green', 'GGTV', 'Green Green (2003)'], titles: ['Green Green'],
  relatedTitles: [{ id: 881, relationType: 'ALTERNATIVE', format: 'OVA', episodes: 1, year: 2002, titles: ['Green Green OVA', 'Green Green'] }] }
for (const value of ['[Exiled-Destiny] Green Green 1-12 (Dual Audio)', '[Exiled-Destiny]_Green_Green_Ep01_(02B3658D).mkv', '[Grp] Green Green - 01 [1080p].mkv']) {
  verified(value, greenGreen, `series beside a same-named one-episode OVA: ${value}`)
}
for (const value of ['[Grp] Green Green OVA [1080p].mkv', '[Grp] Green Green [OVA] [1080p].mkv', '[Grp] Green Green (2002) [1080p].mkv']) {
  rejected(value, greenGreen, `OVA reading on the series: ${value}`)
}
assert.equal(title('[Grp] Green Green - 13 [1080p].mkv', greenGreen).verdict, 'contradicted', 'episode beyond the series')
const kemurikusa = { ...tv, anilistId: 101123, year: 2019, rawSearchTitles: ['Kemurikusa', 'kemurikusa.', 'Kemurikusa (2019)'], titles: ['Kemurikusa'],
  relatedTitles: [{ id: 104156, relationType: 'PARENT', format: 'ONA', episodes: 2, year: 2012, titles: ['Kemurikusa'] },
    { id: 108937, relationType: 'PREQUEL', format: 'ONA', episodes: 7, year: 2018, titles: ['Kemurikusa (2018)'] }] }
for (const value of ['[Erai-raws] Kemurikusa (TV) - 01 ~ 12 [1080p][Multiple Subtitle]', '[Erai-raws] Kemurikusa (TV) - 01 [1080p][Multiple Subtitle].mkv']) {
  verified(value, kemurikusa, `series beside same-named ONAs: ${value}`)
}
for (const value of ['[Grp] Kemurikusa (2018) - 01 [1080p].mkv', '[Grp] Kemurikusa (2012) - 01.mkv', '[Grp] Kemurikusa [ONA] - 01.mkv']) {
  rejected(value, kemurikusa, `ONA reading on the series: ${value}`)
}
// A same-format remake is still held by the remake gate, not by the film-only shared alias.
const remakeSeries = { ...tv, anilistId: 11061, year: 2011, episodes: 148, rawSearchTitles: ['Example Saga (2011)'], titles: ['Example Saga (2011)'],
  relatedTitles: [{ id: 136, relationType: 'ALTERNATIVE', format: 'TV', episodes: 62, year: 1999, titles: ['Example Saga'] }] }
rejected('[Grp] Example Saga - 01 [1080p].mkv', remakeSeries, 'yearless title on a same-format remake')
rejected('[Grp] Example Saga (1999) - 01.mkv', remakeSeries, 'original-series year on the remake')
verified('[Grp] Example Saga (2011) - 01 [1080p].mkv', remakeSeries, 'remake with its own year')

// 6. A bracket word that distinguishes a frozen related title from the target (target title +
// `R2`, `Kai`, `tri`; `Zoku` + target title) claims that related work in any company and any
// bracket position, so the copy grammar (DVD regions, `Tri` audio) cannot absorb it. Code Geass
// R2 has 25 episodes like the first season, so only the bracket separates them.
const codeGeass = { ...tv, anilistId: 1575, year: 2006, episodes: 25, allowedEpisodes: [1],
  rawSearchTitles: ['Code Geass: Hangyaku no Lelouch', 'Code Geass: Lelouch of the Rebellion'],
  titles: ['Code Geass: Hangyaku no Lelouch', 'Code Geass: Lelouch of the Rebellion'],
  relatedTitles: [{ id: 2904, relationType: 'SEQUEL', format: 'TV', episodes: 25, year: 2008,
    titles: ['Code Geass: Hangyaku no Lelouch R2', 'Code Geass: Lelouch of the Rebellion R2'] }] }
for (const tag of ['[R2]', '[R2 1080p]', '[R2 BD 1080p]', '(R2 BDRip 1080p x264 FLAC)', '[R2JP DVD]', '[1080p R2]', '[DVD R2]', '[BD.R2.1080p]']) {
  flagged(`[Grp] Code Geass - Hangyaku no Lelouch - 01 ${tag}.mkv`, codeGeass, `sequel suffix ${tag}`)
  flagged(`[Grp] Code Geass - Lelouch of the Rebellion - 01 ${tag}.mkv`, codeGeass, `sequel suffix ${tag} on the English title`)
}
rejected('[R2] Code Geass - Hangyaku no Lelouch - 01 [1080p].mkv', codeGeass, 'sequel suffix in the group slot')
rejected('[Grp] Code Geass - Hangyaku no Lelouch - 01 [R2 BD 1080p] [Grp].mkv', codeGeass, 'sequel suffix before a trailing group')
// Controls: the first season itself, and a region that is not the sequel's suffix.
for (const tag of ['[BD 1080p]', '[R1 DVD]', '[R1 US DVD]']) {
  verified(`[Grp] Code Geass - Hangyaku no Lelouch - 01 ${tag}.mkv`, codeGeass, `first season ${tag}`)
}
{
  const single = name => verifyBenchmarkTorrentManifest({ title: name.replace(/\.mkv$/, ''), infoHash: hash }, codeGeass,
    { infoHash: hash, name, files: [{ path: name, length: 400e6 }] }, { selectedFileIndexes: [0] })
  for (const name of ['[Grp] Code Geass - Hangyaku no Lelouch - 01 [R2 BD 1080p].mkv',
    '[Grp] Code Geass - Hangyaku no Lelouch - 01 (R2 BDRip 1080p x264 FLAC).mkv',
    '[Grp] Code Geass - Lelouch of the Rebellion - 01 [R2 1080p].mkv', '[Grp] Code Geass - Hangyaku no Lelouch - 01 [R2JP DVD].mkv']) {
    assert.notEqual(single(name).verdict, 'verified', `single-file sequel suffix ${name}`)
  }
  assert.equal(single('[Grp] Code Geass - Hangyaku no Lelouch - 01 [BD 1080p].mkv').verdict, 'verified', 'single-file first season control')
  const pack = (root, file, folder = root) => verifyBenchmarkTorrentManifest({ title: `[Grp] ${root}`, infoHash: hash, isPack: true }, codeGeass,
    { infoHash: hash, name: root, files: Array.from({ length: 25 }, (_, index) => ({ path: `${folder}/${file(String(index + 1).padStart(2, '0'))}`, length: 1e9 })) },
    { selectedFileIndexes: [0] })
  for (const [root, file, folder] of [
    ['Code Geass - Hangyaku no Lelouch - 01-25 [R2 1080p]', n => `[Grp] Code Geass - Hangyaku no Lelouch - ${n} [R2 1080p].mkv`],
    ['Code Geass - Hangyaku no Lelouch (R2 BD 1080p)', n => `Code Geass - Hangyaku no Lelouch - ${n} (R2 BD 1080p).mkv`],
    ['Code Geass - Hangyaku no Lelouch [R2JP DVD]', n => `Code Geass - Hangyaku no Lelouch - ${n} [R2JP DVD].mkv`],
    ['Code Geass - Hangyaku no Lelouch [BD 1080p]', n => `Code Geass - Hangyaku no Lelouch - ${n}.mkv`, 'Code Geass - Hangyaku no Lelouch [BD 1080p]/R2 BD']]) {
    assert.notEqual(pack(root, file, folder).verdict, 'verified', `25-file sequel pack ${folder || root}`)
  }
  assert.equal(pack('Code Geass - Hangyaku no Lelouch (BD 1080p)', n => `Code Geass - Hangyaku no Lelouch - ${n} (BD 1080p).mkv`).verdict,
    'verified', '25-file first season pack control')
}
// The same residue rule for a word suffix, an audio-looking suffix and a prefix.
const withRelation = (base, relatedTitle) => ({ ...tv, rawSearchTitles: [base], titles: [base],
  relatedTitles: [{ id: 9, relationType: 'SEQUEL', format: 'TV', titles: [relatedTitle] }] })
flagged('[Grp] Dragon Ball Z - 01 [Kai BD 1080p].mkv', withRelation('Dragon Ball Z', 'Dragon Ball Z Kai'), 'Kai suffix')
flagged('[Grp] Digimon Adventure - 01 [Tri 1080p].mkv', withRelation('Digimon Adventure', 'Digimon Adventure tri.'), 'tri suffix beside Tri audio')
flagged('[Grp] Natsume Yuujinchou - 01 [Zoku 1080p].mkv', withRelation('Natsume Yuujinchou', 'Zoku Natsume Yuujinchou'), 'Zoku prefix')
verified('[Grp] Digimon Adventure - 01 [Tri Audio 1080p].mkv', withRelation('Digimon Adventure', 'Digimon Adventure 02'), 'Tri audio without a tri relation')
// A one-letter residue does not collide with the letters of a dotted codec name.
verified('[Grp] Example Saga - 01 [BD 1080p H.264 E-AC-3].mkv', withRelation('Example Saga', 'Example Saga H'), 'H.264 beside an `H` relation')
flagged('[Grp] Example Saga - 01 [H 1080p].mkv', withRelation('Example Saga', 'Example Saga H'), 'one-letter residue')
// A residue without a letter is left to the numeric gates; it must not swallow `AAC 2.0`.
verified('[Grp] Example Saga - 01 [1080p AAC 2.0].mkv', withRelation('Example Saga', 'Example Saga 2'), 'numeric residue is not a bracket word')

// Language tags are bracket vocabulary, not unbracketed title text. MAL 63376 ships as
// `[SubsPlease] Yuusha no Rokkotsu de - 01`: the trailing `de` of its own native title must
// not read as a German tag that shrinks the line to the short alias `Yuusha no Rokkotsu`.
// That misreading skipped the exact-hash first-season catalog proof and left the manifest's
// work context unexplained. The line stays a title-ambiguous reading that only the exact
// catalog hash, work and episode can bind.
{
  const ribHash = 'ab'.repeat(20)
  const ribTitles = ['Megami "Isekai Tensei Nani ni Naritai Desu ka" Ore "Yuusha no Rokkotsu de"',
    'My Ribdiculous Reincarnation', 'Yuusha no Rokkotsu']
  const rib = { anilistId: 206951, format: 'TV', seasonHint: 1, nextEpisode: 1, episodes: 12, latestAired: 12,
    allowedEpisodes: [1], anidbAid: 19862, anidbEid: 310301, year: 2026, rawSearchTitles: ribTitles, titles: ribTitles, relatedTitles: [] }
  const ribFile = '[SubsPlease] Yuusha no Rokkotsu de - 01 (1080p) [542415CF].mkv'
  const receipt = (name, aid = 19862, eid = 310301) => ({ version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
    url: `https://feed.animetosho.xyz/json?show=torrent&hash=${ribHash}`, status: 'fetched',
    json: JSON.stringify({ info_hash: ribHash, anidb_aid: aid, anidb_eid: eid, files: [{ filename: name, size: 1394544498 }] }) })
  const proof = (name, target = rib, reference = receipt(name)) => verifyBenchmarkTorrentManifest({ title: name, infoHash: ribHash },
    target, { infoHash: ribHash, name, files: [{ path: name, length: 1394544498 }] }, { selectedFileIndexes: [0], catalogReference: reference })
  const reading = (name, target, reference) => proof(name, target, reference).candidateVerification.evidence
  assert.equal(proof(ribFile).verdict, 'verified', 'exact catalog hash, work and episode bind the sole episode-1 file')
  for (const tail of ['de', 'es', 'fr', 'en', 'de en']) {
    const name = `[SubsPlease] Yuusha no Rokkotsu ${tail} - 01 (1080p).mkv`
    assert.ok(!reading(name).includes('literal_alias'), `bare ${tail} is not a language tag after an own alias`)
    assert.notEqual(proof(name, rib, null).verdict, 'verified', `${tail} without catalog proof`)
  }
  // Control: a real multiword copy suffix still reduces to the own alias.
  assert.ok(reading('[SubsPlease] Yuusha no Rokkotsu BD 1080p - 01.mkv').includes('literal_alias'), 'BD 1080p suffix')
  for (const [label, reference] of [['no catalog', null], ['other catalog work', receipt(ribFile, 19863)],
    ['other catalog episode', receipt(ribFile, 19862, 310302)]]) {
    assert.notEqual(proof(ribFile, rib, reference).verdict, 'verified', `short title with ${label}`)
  }
  // A short title that is ALSO a different work's title stays unproven without the exact
  // catalog binding, whether the file prints the bare short title or the `de` spelling.
  for (const [name, other] of [['[SubsPlease] Yuusha no Rokkotsu - 01 (1080p).mkv', 'Yuusha no Rokkotsu'],
    [ribFile, 'Yuusha no Rokkotsu de']]) {
    const shared = { ...rib, relatedTitles: [{ id: 9, relationType: 'SIDE_STORY', format: 'TV', titles: [other] }] }
    assert.notEqual(proof(name, shared, null).verdict, 'verified', `${other} shared with another work, no catalog`)
    assert.notEqual(proof(name, shared, receipt(name, 19863)).verdict, 'verified', `${other} shared with another work, other catalog work`)
  }
}

console.log('bracket grammar, kind markers, packaging, release-group registry and shared-alias selftests passed')
