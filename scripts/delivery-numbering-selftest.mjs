// Real AutoGrab attempts whose selected file is read by its number: the file-name episode reader, film collections and
// episode-only files under a folder naming a seasonless target. Each case is replayed through the same synchronous inspection
// AutoGrab and the benchmark probe run (`manifestInspection`), from fixtures/deliveryNumbering.corpus.mjs.
import assert from 'node:assert/strict'
import { manifestInspection } from '../common/modules/seasonal/grab/candidateInspection.js'
import { verifyBenchmarkCandidate, verifyBenchmarkTorrentManifest } from '../common/modules/seasonal/grab/benchmarkVerifier.js'
import { episodesFromFileName } from '../common/modules/anime/episodeFromName.js'
import corpus from '../common/modules/seasonal/grab/fixtures/deliveryNumbering.corpus.mjs'

const inspect = (key) => {
  const c = corpus[key]
  assert.ok(c, `fixture ${key}`)
  const result = manifestInspection(c.item, structuredClone(c.target), c.manifest, { catalogReference: c.catalogReference })
  const leaves = result.delivery.selectedFileIndexes.map((index) => c.manifest.files[index].path.split('/').pop())
  return { verdict: result.verification.verdict, leaves, result }
}
const verifies = (key, leaf, label) => {
  const { verdict, leaves, result } = inspect(key)
  assert.deepEqual(leaves, [leaf], `${label}: selected ${JSON.stringify(leaves)}`)
  assert.equal(verdict, 'verified', `${label}: ${JSON.stringify([result.verification.conflicts, result.verification.uncertainties])}`)
}
const refused = (key, label, wrongLeaf = null) => {
  const { verdict, leaves } = inspect(key)
  assert.notEqual(verdict, 'verified', `${label}: ${JSON.stringify(leaves)}`)
  if (wrongLeaf) assert.ok(!leaves.includes(wrongLeaf), `${label}: selected ${wrongLeaf}`)
}
// The full oracle on one chosen file of a fixture.
const proveLeaf = (key, leaf) => {
  const c = corpus[key]
  const index = c.manifest.files.findIndex((file) => file.path.split('/').pop().includes(leaf))
  assert.ok(index >= 0, `${key} ${leaf}`)
  return verifyBenchmarkTorrentManifest(c.item, structuredClone(c.target), c.manifest, { selectedFileIndexes: [index], catalogReference: c.catalogReference,
    ...(Array.isArray(c.item.groupListing) ? { groupListing: c.item.groupListing } : {}) })
}

// File-name episode reader: an episode-only file under a `Season 1/` folder of a `S1 + S2 + Special EP` package is no special; a
// count only a bracket states (`_[01].avi`, `[EP01]`) is the file's episode.
verifies('98862:1', 'Yaoguai Mingdan - 01 - 720p.mp4', 'Yaoguai Mingdan S1 + S2 + Special EP')
verifies('183:0', '[Anime-Keep]_Whistle_[01].avi', '[Anime-Keep] Whistle 01-39')
verifies('102663:2', '[Hardsub][EP01][English][39.49 MB][916011AA].mkv', '[GuodongSubs] Luo Xiao Hei Zhan Ji')
// The OVA target's package holds the series' S01E01 beside `OVA/S01OVA01-After the ending, ...`: the episode title after the
// glued count is no note (`ending`), so the selector settles on the OVA's own file, never the series' episode. The package still
// names only the parent (`Bottom-Tier Character Tomozaki (2021) (Season 1+OVA)`), so the file is not proof yet.
{
  const { verdict, leaves } = inspect('127363:5')
  assert.deepEqual(leaves, ["S01OVA01-After the ending, the heroine's clothes are a little unusual [798605A2].mkv"], '[EMBER] Tomozaki OVA file')
  assert.notEqual(verdict, 'verified', '[EMBER] Tomozaki Season 1+OVA for the OVA')
}
console.log('PASS delivery numbering: file-name episode reader (season folder under an extras list, bracketed counts)')

// The verifier's own number reading agrees with the file reader: an extra's count glued to (or after) its own kind word, a
// count only a bracket states, and a padded count before the episode's title when a tag holds a dashed number.
verifies('127363:0', '[SubsPlease] Jaku-Chara Tomozaki-kun - OVA1 (1080p) [08C3243D].mkv', '[SubsPlease] Tomozaki - OVA1')
verifies('127363:1', '[Judas] Jaku-Chara Tomozaki-kun - OVA01.mkv', '[Judas] Tomozaki OVAs 01-02')
verifies('9935:0', 'Chocolat no Mahou OVA 01 sub [MovingLines][1080p] v2.mkv', 'Chocolat no Mahou OVA 01 sub')
verifies('21438:0', 'Teekyuu 4 Specials 1 Back to the Future [BD 720p AAC].mkv', 'Teekyuu 4 Specials 1 Back to the Future')
verifies('102599:2', '[SkyWalks][狐妖小红娘][Fox Spirit Matchmaker][S2][01_14][简体][720P].mp4', '[SkyWalks] Fox Spirit Matchmaker [S2][01_14]')
verifies('99657:0', 'Flowering Heart S1 (English ver.) 01 Crush at first sight s (1080p30fpsH264-128kbitAAC).mp4', 'Flowering Heart S1 (English ver.) 01')
// `Renkin San-Kyuu Magical Pokaan - SP1` reads special 1 under the parent's name, which the extra's own catalog title closes with
// `Specials` (`parentKindNamed`, below): the parent's pack's special 1 is the extra's (the same CRC as the judged-correct S00E01-E03 file).
verifies('1489:6', '[Tsundere] Renkin San-Kyuu Magical Pokaan - SP1 [DVDRip h264 768x576 FLAC][4CB9E322].mkv', '[Tsundere] Renkin San-Kyuu Magical Pokaan - SP1')
{
  // Guards: a series target takes no `OVA1` file; another OVA or special number never verifies.
  const c = corpus['127363:0']
  const series = { ...structuredClone(c.target), format: 'TV', episodes: 12 }
  assert.notEqual(manifestInspection(c.item, series, c.manifest, { catalogReference: c.catalogReference }).verification.verdict, 'verified', 'OVA1 for a TV target')
  const second = { ...structuredClone(c.target), nextEpisode: 2 }
  assert.notEqual(manifestInspection(c.item, second, c.manifest, { catalogReference: c.catalogReference }).verification.verdict, 'verified', 'OVA1 for OVA 2')
  const special2 = proveLeaf('21438:0', 'Specials 2 ')
  assert.notEqual(special2.verdict, 'verified', 'Teekyuu 4 Specials 2 for special 1')
  assert.ok(special2.selectedFiles.some((file) => file.verification?.conflicts?.includes('wrong_episode')), `Specials 2: ${JSON.stringify(special2.conflicts)}`)
}
// A collection's running index glued after the name (`(Kou)-8`) is no episode beside the name's opening count.
assert.deepEqual(episodesFromFileName('07 Kara No Kyoukai - Satsujin Kousatsu (Kou)-8.mkv'), [7], 'running index (Kou)-8')
assert.deepEqual(episodesFromFileName('09 Kara No Kyoukai - Mirai Fukuin-10.mkv'), [9], 'running index Mirai Fukuin-10')
assert.deepEqual(episodesFromFileName('Show-08.mkv'), [8], 'no opening count: the glued count is the episode')
console.log('PASS delivery numbering: verifier counts after an extra\'s kind word, bracketed counts, running indexes')

// An extra called by its serial parent's name and its own kind word, or under that name in TVDB's season zero (`parentKindNamed`).
// `TRICKSTER: Edogawa Ranpo "Shounen Tanteidan" yori OVA` is its series' title with `OVA` after it (AniList files the series as its
// SEQUEL): `[Techmod] Trickster - OVA1` names it by the series' English title. `Shinmai Maou no Testament: Loli Ero Succubus ...` is the
// first extra of its parent (the parent's other OVA premiered in June, TVDB's first season): `The Testament Of Sister New Devil - S00E01`.
verifies('110208:0', '[Techmod] Trickster - OVA1 (BD 1080p) [3DCEC7A3].mkv', '[Techmod] Trickster - OVA1')
verifies('21209:2', 'The Testament Of Sister New Devil - S00E01 - The Hard, Sweet Daily Life Of Toujou Basara.mkv', 'Testament of Sister New Devil - S00E01')
// Still refused (judged right, but the name alone leaves another extra open):
// - `Golden Kamuy OVA 1` for `Golden Kamuy 2nd Season OVA`: the first season's name, no title of the parent `Golden Kamuy 2nd Season`;
// - `Ore no Imouto ... - SP01` for the Animated Commentary: two parents, and the TV parent's other extra is `OreImo Specials`;
// - `Negima_OVA_Ep01` for `Negima!? Haru Special!?`: the parent `Negima!?` has two other OVAs out by the line;
// - `Dragon Ball Z - Special 1` for The History of Trunks: a side story of the series, no parent;
// - `Dusk.Maiden.of.Amnesia.S00E01` for the OVA: the parent's other extras unknown, so no order says it is the first special.
refused('124756:4', 'Golden Kamuy OVA 1 for the 2nd Season OVA')
refused('10108:0', 'Oreimo SP01 for the Animated Commentary')
refused('1619:0', 'Negima OVA Ep01 beside two other OVAs')
refused('985:5', 'Dragon Ball Z - Special 1 for a side story')
refused('14189:0', 'Dusk Maiden of Amnesia S00E01, extras unknown')
{
  const trickster = () => structuredClone(corpus['110208:0'].target)
  const line = (title, target, publishedAt = Date.parse('2026-01-08')) => verifyBenchmarkCandidate({ title, isPack: false }, target, { publishedAt }).verdict
  const named = (title, target, label) => assert.equal(line(title, target), 'verified', label || title)
  const open = (title, target, label) => assert.notEqual(line(title, target), 'verified', label || title)
  named('[Grp] Trickster OVA 01 [1080p].mkv', trickster())
  named('Trickster - OVA2 (BD 1080p).mkv', { ...trickster(), nextEpisode: 2 }, 'OVA2 for key 2')
  // Guards: another count or a count past the run, another kind word, words after the count, another season's name, a TV target.
  open('[Techmod] Trickster - OVA1 (BD 1080p).mkv', { ...trickster(), nextEpisode: 2 }, 'OVA1 for key 2')
  open('[Grp] Trickster - OVA3 [1080p].mkv', trickster(), 'OVA3 past the two-episode run')
  open('[Grp] Trickster - Special 1 [1080p].mkv', trickster(), 'Special 1 for an OVA')
  open('[Grp] Trickster - OVA1 - Movie Edition [1080p].mkv', trickster(), 'words after the count')
  open('[Grp] Trickster S2 - OVA1 [1080p].mkv', trickster(), 'a season of the name')
  open('[Grp] Trickster - OVA1 [1080p].mkv', { ...trickster(), format: 'TV', episodes: 24 }, 'a TV target')
  // The parent's other extra out by the line could answer to `OVA 1` as well; one premiering after the line could not.
  const sibling = (premiered) => { const t = trickster(); t.relatedTitles[0].extras = [{ id: 999001, year: Math.floor(premiered / 10000), premiered }]; return t }
  open('[Techmod] Trickster - OVA1 (BD 1080p).mkv', sibling(20170601), 'the parent\'s second OVA out by the line')
  named('[Techmod] Trickster - OVA1 (BD 1080p).mkv', sibling(20300101), 'the parent\'s second OVA after the line')
  // Another related work spelling the name names neither.
  const homonym = trickster()
  homonym.relatedTitles.push({ id: 999002, nodeType: 'ANIME', relationType: 'ALTERNATIVE', format: 'TV', episodes: 12, year: 2019, titles: ['Trickster'] })
  open('[Techmod] Trickster - OVA1 (BD 1080p).mkv', homonym, 'a related homonym')
  // No count only for a one-episode extra.
  open('[Grp] Trickster - OVA [1080p].mkv', trickster(), 'no count, two episodes')
  named('[Grp] Trickster - OVA [1080p].mkv', { ...trickster(), episodes: 1 }, 'no count, one episode')
  // A sequel's OVA named by the first season's title: the extra's parent is `Golden Kamuy 2nd Season`.
  open('[Breeze] Golden Kamuy OVA 1 [1080p][AV1].mkv', structuredClone(corpus['124756:4'].target), 'Golden Kamuy OVA 1')

  // Season zero: the parent's first special by premiere, its TVDB season one; TVDB's own season-zero number where ani.zip carries it.
  const testament = (edit = (t) => t) => edit(structuredClone(corpus['21209:2'].target))
  const zero = 'The Testament Of Sister New Devil - S00E01 - Title.mkv'
  named(zero, testament())
  open('The Testament Of Sister New Devil - S00E02 - Title.mkv', testament(), 'S00E02 for key 1')
  open(zero, testament((t) => ({ ...t, nextEpisode: 2 })), 'S00E01 for key 2')
  open('Shinmai Maou no Testament Burst - S00E01 - Title.mkv', testament(), 'another season\'s name')
  const premiered = (stamp) => (t) => { t.relatedTitles[0].extras = [{ id: 21247, year: 2015, ...(stamp ? { premiered: stamp } : {}) }]; return t }
  open(zero, testament(premiered(20150301)), 'another extra premiered first')
  open(zero, testament(premiered(20150327)), 'another extra premiered the same day')
  open(zero, testament(premiered(null)), 'another extra of unknown premiere')
  open(zero, testament((t) => ({ ...t, extrasParentSeasonHint: 2 })), 'a parent TVDB numbers as a later season')
  open(zero, testament((t) => ({ ...t, extrasParentSeasonHint: null })), 'a parent of unknown TVDB season')
  open(zero, testament((t) => { delete t.relatedTitles[0].extras; return t }), 'the parent\'s extras unknown')
  named(zero, testament((t) => ({ ...premiered(20150327)(t), mappedSeason: 0, mappedEpisode: 1 })), 'TVDB S00E01')
  open(zero, testament((t) => ({ ...t, mappedSeason: 0, mappedEpisode: 3 })), 'TVDB S00E03')
  open(zero, testament((t) => ({ ...t, mappedSeason: 1, mappedEpisode: 13 })), 'TVDB S01E13')
}
console.log('PASS delivery numbering: an extra called by its parent\'s name and its kind word, or in TVDB\'s season zero')

// Film collections: the one file proven (the full oracle on a chosen file), and whether it reads as an episode-like component.
const component = (result) => result.conflicts.includes('selected_file_movie_component_only')
// `[Anime Time] Kara No Kyoukai - Full Series [All Movie]`: `07 Kara No Kyoukai - Satsujin Kousatsu (Kou)-8.mkv` is the film
// Satsujin Kousatsu (Kou), not an episode; `01 Kara No Kyoukai - Fukan Fuukei-1.mkv`, a film no relation of the target names, stays one.
assert.ok(!component(proveLeaf('5205:0', '(Kou)-8')), 'Kara no Kyoukai 07 (Kou)')
assert.ok(component(proveLeaf('5205:0', 'Fukan Fuukei-1')), 'Kara no Kyoukai 01 for Kou')
// `[BlueLobster] City Hunter - (01-140) (Movies)`: the TV episode 001 is never the film .357 Magnum; the film's own heading reads as
// the film. AT files the batch under the TV series; a multi-video catalog mismatch leaves it to the files (467168be), so the film's
// own file verifies while the TV episode stays refused.
const tv = proveLeaf('1474:1', 'City Hunter - 001 ')
assert.ok(component(tv), 'City Hunter 001 for .357 Magnum')
assert.notEqual(tv.verdict, 'verified', 'City Hunter 001 for .357 Magnum')
const film = proveLeaf('1474:1', 'Movie 01 - .357 Magnum')
assert.ok(!component(film), 'City Hunter the Movie 01 - .357 Magnum')
assert.equal(film.verdict, 'verified', 'City Hunter the Movie 01 - .357 Magnum in a batch filed under the TV series')
console.log('PASS delivery numbering: film collections (a file named by a film title is a film component)')

// Episode-only files under a folder naming a seasonless target: `[WEB] Love Between Fairy and Devil - Season 1` (Cang Lan Jue, an ONA
// with no frozen season and no serial prequel) names its `Episode - 01.mkv` as the ONA's first.
verifies('146565:1', 'Episode - 01.mkv', 'Love Between Fairy and Devil - Season 1')
{
  // Guard: the same target after a serial prequel takes no folder's Season 1.
  const c = corpus['146565:1']
  const sequel = structuredClone(c.target)
  sequel.relatedTitles = [...(sequel.relatedTitles || []), { id: 999999, relationType: 'PREQUEL', format: 'ONA', episodes: 12, titles: ['Cang Lan Jue Prologue'] }]
  const result = manifestInspection(c.item, sequel, c.manifest, { catalogReference: c.catalogReference })
  assert.notEqual(result.verification.verdict, 'verified', 'serial prequel, no season hint')
}
console.log('PASS delivery numbering: episode-only files under a season folder of a seasonless target')
