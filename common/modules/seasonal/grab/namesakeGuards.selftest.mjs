// A wrong delivery the head's replay (audit-1915c6e5-all) made: a release of a same-name work (pass-audit-1915c6e5, 2026-11-01).
//
// Fixtures: the full-d4dac591 recording's target (its `targetEvidence` dropped), the search row from its pool and the torrent's own
// file list from its saved .torrent.
// - 159730 COLORs (a 2023 TOHO Music Films ONA) took `[SubsPlease] Opus.COLORs - 01`, the TV series Opus.COLORs (146678): the noise
//   stripper read the name's first word `Opus` as the codec (`stripReleaseNoise`), leaving the ONA's title.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { manifestInspection, classifyDeliveryInspection } from './candidateInspection.js'
import { stripReleaseNoise } from './titleNormalize.js'

const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/namesakeGuards.fixtures.json', import.meta.url), 'utf8'))
const inspect = ({ target, candidate, manifest, catalogReference }) => {
  const inspection = manifestInspection(candidate, target, manifest, { catalogReference })
  const verdict = classifyDeliveryInspection({
    manifest,
    verification: inspection.verification,
    deliverySelectedFileIndexes: inspection.delivery.selectedFileIndexes,
    deliveryWholePackFallback: inspection.delivery.wholePackFallback
  })
  return { inspection, verdict }
}

// A tech word opening the name, dot-joined to the name after it, is the name's own; a tag after the name is still a tag.
assert.equal(stripReleaseNoise('[SubsPlease] Opus.COLORs - 01 (1080p) [B90A4F7A].mkv'), 'Opus.COLORs')
assert.equal(stripReleaseNoise('[Grp] BD Show - 01'), 'Show')
assert.equal(stripReleaseNoise('Show Name 1080p WEB-DL AAC'), 'Show Name')
assert.notEqual(inspect(fixtures.colorsOna).verdict, 'accepted', 'COLORs (ONA) does not take Opus.COLORs - 01')
assert.equal(inspect(fixtures.opusColorsTv).verdict, 'accepted', 'Opus.COLORs keeps its own episode 1')

console.log('namesakeGuards selftest: ok')
