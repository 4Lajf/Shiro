// Real AutoGrab attempts whose selected file is read by its number: the file-name episode reader, film collections and
// episode-only files under a folder naming a seasonless target. Each case is replayed through the same synchronous inspection
// AutoGrab and the benchmark probe run (`manifestInspection`), from fixtures/deliveryNumbering.corpus.mjs.
import assert from 'node:assert/strict'
import { manifestInspection } from '../common/modules/seasonal/grab/candidateInspection.js'
import { verifyBenchmarkTorrentManifest } from '../common/modules/seasonal/grab/benchmarkVerifier.js'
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
