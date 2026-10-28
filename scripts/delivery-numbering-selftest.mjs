// Real AutoGrab attempts whose selected file is read by its number: the file-name episode reader, film collections and
// episode-only files under a folder naming a seasonless target. Each case is replayed through the same synchronous inspection
// AutoGrab and the benchmark probe run (`manifestInspection`), from fixtures/deliveryNumbering.corpus.mjs.
import assert from 'node:assert/strict'
import { manifestInspection } from '../common/modules/seasonal/grab/candidateInspection.js'
import { verifyBenchmarkTorrentManifest } from '../common/modules/seasonal/grab/benchmarkVerifier.js'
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
// Still refused, by name alone: `Renkin San-Kyuu Magical Pokaan - SP1` reads special 1, but no title of the target's spells the
// name without its `Specials` (the short `SP` is no alias).
refused('1489:6', '[Tsundere] Renkin San-Kyuu Magical Pokaan - SP1')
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
