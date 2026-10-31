// Two wrong accepts of replay soo-ad5b4eeb, each a proof outside the release's name overriding what the name says of its work.
//
// Fixtures: the full-9a17c728 probe's target, the search row and the torrent's own file list.
// - 934 Higurashi no Naku Koro ni (2006): `[Dyna] Higurashi When They Cry S01 (BD 1080p) [Dual Audio] | Higurashi Gou` is the 2020 series;
//   its `S01E01` file read as the 2006 series' episode 1 (`alternativeNamesOtherWork` in benchmarkVerifier.js).
// - 10711 Plastic Nee-san (ONA, 12 episodes): `[Tsundere] Plastic Nee-san OAD` is the separate OAD, which the release index (AniDB) files
//   under the series' entry; its hash proof made it episode 1.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { manifestInspection, classifyDeliveryInspection } from './candidateInspection.js'
import { verifyBenchmarkCandidate } from './benchmarkVerifier.js'
import { setReleaseIndexProofSource } from './releaseIndexProof.js'

const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/wrongAcceptGuards.fixtures.json', import.meta.url), 'utf8'))
const inspect = ({ target, candidate, manifest, catalogReference }) => {
  const inspection = manifestInspection(candidate, target, manifest, { catalogReference })
  return { inspection, verdict: classifyDeliveryInspection({ manifest, verification: inspection.verification,
    deliverySelectedFileIndexes: inspection.delivery.selectedFileIndexes, deliveryWholePackFallback: inspection.delivery.wholePackFallback }) }
}

// 1. A name listed beside the target's that is its head and one word more (`| Higurashi Gou`) names the later series: contradicted,
// though the pack's `S01E01` file reads as the 2006 series' episode 1.
const higurashi = fixtures.higurashiDynaGou
const dyna = inspect(higurashi)
assert.notEqual(dyna.verdict, 'accepted')
assert.equal(dyna.inspection.verification.verdict, 'contradicted')
assert.ok(dyna.inspection.verification.conflicts.includes('candidate_alternative_names_other_work'), JSON.stringify(dyna.inspection.verification.conflicts))
const read = (title) => verifyBenchmarkCandidate({ ...higurashi.candidate, title }, higurashi.target)
assert.ok(read('[Dyna] Higurashi Gou S01 | Higurashi When They Cry').conflicts.includes('alternative_names_other_work'), 'either order')
// The head alone, a season after it, or a packaging word names nothing else (Dyna's own label for the 2006 series).
for (const title of ['[Dyna] Higurashi When They Cry S01 (BD 576p) | Higurashi', '[Dyna] Higurashi When They Cry | Higurashi S01',
  '[Grp] Higurashi When They Cry | Higurashi Batch', '[Grp] Higurashi no Naku Koro ni | When They Cry', '[Grp] Higurashi no Naku Koro ni - 01 [1080p]',
  // A bar inside brackets lists no name; a release joining works holds each it names; a collection word names no work.
  '[Grp] Higurashi When They Cry [x265 HEVC | Higurashi Gou] [Dual Audio]', '[Grp] Higurashi When They Cry S01+S02 | Higurashi + Higurashi Gou',
  '[Grp] Higurashi When They Cry | Higurashi Trilogy']) {
  assert.ok(!read(title).conflicts.includes('alternative_names_other_work'), title)
}
// A related work named so is another work too (`| Higurashi Kai`, the 2007 sequel).
assert.ok(read('[Grp] Higurashi When They Cry S02 | Higurashi Kai').conflicts.includes('alternative_names_other_work'))

// 2. A release naming itself another kind of work (`Plastic Nee-san OAD` for the ONA series) is no episode of the series, though the
// release index proves its bytes under the series' entry.
const plastic = fixtures.plasticNeesanOad
const oad = { btih: plastic.manifest.infoHash, file: plastic.manifest.files[0].path, size: plastic.manifest.files[0].length }
const episodeOne = { btih: 'b721d20f031d8c8b402697c7d30ee6aa5e85f6e0', file: '[ReTouched] Plastic Nee-san - 01 (640x360 H264 AAC) [6BAA9E18].mkv', size: 8848862 }
setReleaseIndexProofSource((target) => Number(target?.anilistId) === 10711 && Number(target?.nextEpisode) === 1 ? [oad, episodeOne] : [])
try {
  const tsundere = inspect(plastic)
  assert.notEqual(tsundere.verdict, 'accepted')
  assert.equal(tsundere.inspection.verification.proof, undefined)
  assert.ok(tsundere.inspection.verification.conflicts.some((conflict) => conflict.endsWith('work_kind_for_series')))
  // The series' own episode the index proves still verifies by its hash.
  const retouched = inspect({ ...plastic,
    candidate: { ...plastic.candidate, title: episodeOne.file, infoHash: episodeOne.btih, infoHashV1: episodeOne.btih, link: 'https://nyaa.si/download/246791.torrent', guid: 'https://nyaa.si/view/246791' },
    manifest: { infoHash: episodeOne.btih, name: episodeOne.file, files: [{ path: episodeOne.file, length: episodeOne.size }] } })
  assert.equal(retouched.inspection.verification.verdict, 'verified')
} finally {
  setReleaseIndexProofSource(null)
}

console.log('wrongAcceptGuards selftest: ok')
