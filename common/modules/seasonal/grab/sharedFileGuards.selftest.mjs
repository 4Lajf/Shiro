// Four wrong deliveries of full-9a17c728, each a file the right entry took too (pass-precision-audit, 2026-10-31). Each pair below
// is the wrong entry and the entry that owns the file; the owner must keep it.
//
// Fixtures: the full-9a17c728 probe's target (its `targetEvidence` dropped), the delivered search row, the torrent's own file list and
// the AnimeTosho row the walk read.
// - 45 Rurouni Kenshin (1996) took `[Erai-raws] Rurouni Kenshin - Kyoto Douran - 01`, the 2024 remake's second season (171637), and
//   9539 Cardfight!! Vanguard (2011) took `[ASW] Cardfight!! Vanguard - Divinez - 01` (164204): AnimeTosho filed each hash under the
//   older entry with an EID, and its exact-hash proof stood in for a name that only runs on from the target's own (`ownTitleRunsOn`).
// - 21071 Ongaku Shoujo (the 2015 short) took `[HorribleSubs] Ongaku Shoujo - 01`, the 2018 series' (101309), and 10177 DD Hokuto no
//   Ken (the 2011 shorts) took the `[HorribleSubs] DD Hokuto no Ken (01-13)` batch of the 2013 series (17705): AnimeTosho filed each
//   under the older entry, and its filing settled a name both works answer to. The namesake series now stays in play
//   (`catalogContestedNamesakes`): the release went out in the 2018 series' premiere week, and the batch runs past the shorts' 12.
//   A filing no namesake contests by date or count still settles the name (runtime-extra-ownership-selftest).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { manifestInspection, classifyDeliveryInspection } from './candidateInspection.js'
import { verifyBenchmarkCandidate } from './benchmarkVerifier.js'

const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/sharedFileGuards.fixtures.json', import.meta.url), 'utf8'))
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
const selectedReading = (inspection) => inspection.verification.selectedFiles.find((file) => file.video)?.verification

for (const [wrong, owner] of [['kenshin1996', 'kenshinKyotoDouran'], ['vanguard2011', 'vanguardDivinez'],
  ['ongakuShoujoFilm', 'ongakuShoujoTv'], ['ddHokutoShorts', 'ddHokuto2013']]) {
  assert.equal(fixtures[wrong].candidate.infoHash, fixtures[owner].candidate.infoHash, `${wrong}: one torrent`)
  const refused = inspect(fixtures[wrong])
  assert.notEqual(refused.verdict, 'accepted', `${wrong} must not take ${owner}'s file`)
  assert.notEqual(refused.inspection.verification.verdict, 'verified', wrong)
  const kept = inspect(fixtures[owner])
  assert.equal(kept.verdict, 'accepted', `${owner} keeps its own file`)
}

// 1. The hash proof still reads its catalog row: the exact-hash EID matched; only the name it would stand in for is no own spelling.
for (const name of ['kenshin1996', 'vanguard2011']) {
  const { inspection } = inspect(fixtures[name])
  assert.equal(inspection.verification.catalogReference?.episodeProof?.status, 'matched', name)
  assert.ok(!selectedReading(inspection).pathVerification.evidence.includes('catalog_exact_hash_episode'), name)
}

// 2. AnimeTosho's filing matched the older entry; the name's other owner still competes, as it does with no catalog row at all.
for (const name of ['ongakuShoujoFilm', 'ddHokutoShorts']) {
  const { inspection } = inspect(fixtures[name])
  assert.equal(inspection.verification.catalogReference?.status, 'matched', name)
  assert.ok(selectedReading(inspection).uncertainties.includes('unproven_alias_ownership'), name)
  const { target, candidate } = fixtures[name]
  assert.ok(verifyBenchmarkCandidate(candidate, target).uncertainties.includes('unproven_alias_ownership'), `${name}: the name alone`)
}

// 3. Found by the affected-ids replay: 111137 WAVE!! Surfing Yappe!! (the 2020 film trilogy) took `[DKB] Wave!! Surfing Yappe!! -
// S01E01 [weekly]`, out on 2021-01-11, the 2021 TV series' (130402) premiere week, through the same AnimeTosho filing.
const wave = inspect(fixtures.waveFilm)
assert.notEqual(wave.verdict, 'accepted', 'the film entry does not take the TV series premiere')
assert.ok(selectedReading(wave.inspection).uncertainties.includes('unproven_alias_ownership'))

console.log('sharedFileGuards selftest: ok')
