// Real AutoGrab attempts whose selected file is read by its number: the file-name episode reader, film collections and
// episode-only files under a folder naming a seasonless target. Each case is replayed through the same synchronous inspection
// AutoGrab and the benchmark probe run (`manifestInspection`), from fixtures/deliveryNumbering.corpus.mjs.
import assert from 'node:assert/strict'
import { manifestInspection } from '../common/modules/seasonal/grab/candidateInspection.js'
import { seriesRunFileForFilm, verifyBenchmarkTorrentManifest } from '../common/modules/seasonal/grab/benchmarkVerifier.js'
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

// File-name episode reader: an episode-only file under a `Season 1/` folder of a `S1 + S2 + Special EP` package is no special; a
// count only a bracket states (`_[01].avi`, `[EP01]`) is the file's episode.
verifies('98862:1', 'Yaoguai Mingdan - 01 - 720p.mp4', 'Yaoguai Mingdan S1 + S2 + Special EP')
verifies('183:0', '[Anime-Keep]_Whistle_[01].avi', '[Anime-Keep] Whistle 01-39')
verifies('102663:2', '[Hardsub][EP01][English][39.49 MB][916011AA].mkv', '[GuodongSubs] Luo Xiao Hei Zhan Ji')
// Guard: the OVA target's package holds the series' S01E01 beside `OVA/S01OVA01`; whichever file the selector settles on, the
// series' episode is never proof of the OVA.
refused('127363:5', '[EMBER] Tomozaki Season 1+OVA for the OVA')
console.log('PASS delivery numbering: file-name episode reader (season folder under an extras list, bracketed counts)')

// Film collections: the one file proven (the full oracle on a chosen file), and whether it reads as an episode-like component.
const proveLeaf = (key, leaf) => {
  const c = corpus[key]
  const index = c.manifest.files.findIndex((file) => file.path.split('/').pop().includes(leaf))
  assert.ok(index >= 0, `${key} ${leaf}`)
  return verifyBenchmarkTorrentManifest(c.item, structuredClone(c.target), c.manifest, { selectedFileIndexes: [index], catalogReference: c.catalogReference,
    ...(Array.isArray(c.item.groupListing) ? { groupListing: c.item.groupListing } : {}) })
}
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

// A film target never takes an episode of a series run (`seriesRunFileForFilm`): the identity gate's Little Witch Academia case, the
// 2013 film offered `[Xrip][Little_Witch_Academia][BDrip][01]` of the 2017 TV series' first BD volume (`[01]`..`[03]` + menu). A file
// naming itself a film (`Movie 05`) or by the film's own subtitle (`Digimon Adventure Tri - 4 - Soshitsu`) stays the film's.
{
  const film = { format: 'MOVIE', episodes: 1, titles: ['Little Witch Academia'], rawSearchTitles: ['Little Witch Academia'], relatedTitles: [] }
  const lwa = ['Menu', '02', '01', '03'].map((n) => `[Xrip][Little_Witch_Academia][BDrip][${n}][1080P][x264_10bit_flac].mkv`)
  assert.equal(seriesRunFileForFilm(lwa, 2, film), true, 'LWA [01] beside [02], [03]')
  assert.equal(seriesRunFileForFilm(lwa, 2, { ...film, format: 'TV', episodes: 25 }), false, 'a TV target is not guarded')
  const movies = ['Pokemon Movie 04 [Grp].mkv', 'Pokemon Movie 05 [Grp].mkv']
  assert.equal(seriesRunFileForFilm(movies, 1, film), false, 'a file naming itself a film')
  const tri = { format: 'MOVIE', episodes: 1, titles: ['Digimon Adventure tri. 4: Soushitsu'], rawSearchTitles: ['Digimon Adventure tri. 4: Soushitsu'], relatedTitles: [] }
  const triPack = [3, 4, 5].map((n) => `[Koten_Gars] Digimon Adventure Tri - ${n} - ${['Kokuhaku', 'Soushitsu', 'Kyousei'][n - 3]} [JP.BD][1080p].mkv`)
  assert.equal(seriesRunFileForFilm(triPack, 1, tri, '[Koten_Gars] Digimon Adventure Tri {Film 1-6 Batch} [JP.BD][1080p]'), false, 'a torrent calling itself films')
  assert.equal(seriesRunFileForFilm(triPack, 1, { ...tri, titles: ['Digimon Adventure tri. 4: Soshitsu'], rawSearchTitles: [] }), false, 'a file spelling the own subtitle')
  assert.equal(seriesRunFileForFilm(['[Grp] Film Title [BD].mkv'], 0, film), false, 'a lone video')
  // A film AniList counts in parts keeps its own numbers (the gate's Byousoku 5 Centimeter rows, 3 parts); LWA's 1-episode film does not.
  const fiveCm = { format: 'MOVIE', episodes: 3, titles: ['Byousoku 5 Centimeter'], rawSearchTitles: ['Byousoku 5 Centimeter'], relatedTitles: [] }
  const akai = ['PlayAll', '03', '01', '02'].map((n) => `[Akai] Byousoku 5 centimeter - ${n} [BD 1080p Hi10p AAC].mkv`)
  for (const index of [1, 2, 3]) assert.equal(seriesRunFileForFilm(akai, index, fiveCm), false, `5 Centimeter part ${akai[index]}`)
  const exiled = [3, 1, 2].map((n) => `[Exiled-Destiny]_5_Centimeters_Per_Second_Ep0${n}_(00000000).mkv`)
  for (const index of [0, 1, 2]) assert.equal(seriesRunFileForFilm(exiled, index, fiveCm), false, `5 Centimeters part ${exiled[index]}`)
  assert.equal(seriesRunFileForFilm(lwa, 2, { ...film, episodes: 3 }), false, 'LWA [01] against a 3-part film: its own part')
  assert.equal(seriesRunFileForFilm(['[Xrip][Show][BDrip][04].mkv', '[Xrip][Show][BDrip][05].mkv'], 0, { ...film, episodes: 3 }), true, 'a number past the parts')
  // A number stated only as the film's part (`Hashire Melos (1992) - Part 1 (LD)`), not as an episode of a part (`JoJo Part 1 - 01`).
  const melos = { format: 'MOVIE', episodes: 1, titles: ['Hashire Melos'], rawSearchTitles: ['Hashire Melos'], relatedTitles: [] }
  const orphan = [2, 1].map((n) => `[Orphan] Hashire Melos (1992) - Part ${n} (LD) [00000000].mkv`)
  for (const index of [0, 1]) assert.equal(seriesRunFileForFilm(orphan, index, melos), false, `Melos ${orphan[index]}`)
  const jojo = ['JoJo Part 1 - 01 [1080p].mkv', 'JoJo Part 1 - 02 [1080p].mkv']
  assert.equal(seriesRunFileForFilm(jojo, 0, film), true, 'an episode of a part')
}
console.log('PASS delivery numbering: a film target takes no episode of a series run (Little Witch Academia); film words, film-batch torrents, own subtitles, the parts of a film counted in parts and part-named files kept')
