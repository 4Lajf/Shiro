// Real AutoGrab attempts whose selected file is read by its number: the file-name episode reader, film collections and
// episode-only files under a folder naming a seasonless target. Each case is replayed through the same synchronous inspection
// AutoGrab and the benchmark probe run (`manifestInspection`), from fixtures/deliveryNumbering.corpus.mjs.
import assert from 'node:assert/strict'
import { manifestInspection } from '../common/modules/seasonal/grab/candidateInspection.js'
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
