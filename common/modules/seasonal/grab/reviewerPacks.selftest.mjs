// Spec rule E2: the right file in a release the walk opened is proven. The pack review's verdicts on the full-9a17c728 walk are the cases.
//
// Fixtures (fixtures/reviewerPacks.fixtures.jsonl.gz): the probe's target, each opened attempt's candidate, manifest and catalog reference,
// and the release-index snapshot's rows for the target's episode (the hash proof, run offline). Each target is read as the app builds it:
// with its catalog aliases (`addCatalogAliases`, as AutoGrab and the modal add them); the fixture's targets carry the AniDB id and
// an extra's `parentSpecialSlot` as the app's builder gives them.
// - IN / LIKELY IN: the reviewer found the target's file in a pack the walk opened. Proven = the inspection accepts that pack and selects
//   the reviewer's file. Every show in PROVEN must stay proven; one proven beyond it is printed to be pinned.
// - NOT IN: the reviewer found the target in none of the packs the walk opened (or not in the one named). None may be accepted.
// `--part=K/N` runs every N-th show from the K-th (the suite runs three parts, each well under a shard's command limit); no part, all.
// REVIEWER_PACKS_REPORT=<file> writes each case's reading as JSON lines.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import zlib from 'node:zlib'
import { manifestInspection, classifyDeliveryInspection } from './candidateInspection.js'
import { setReleaseIndexProofSource } from './releaseIndexProof.js'
import { addCatalogAliases } from './catalogAliases.js'

// The IN / LIKELY IN shows proven at b40cbdd7 (25 of 248), and since: 98623, 21255 (`kindNumberedFileClaim`), 1262 (pack-file-selection);
// E2 round 1: 2905, 21413, 21784, 21789 (`parentHeadKindFile`; 21381 `Danchigai - OVA` dropped: an OVA word for AniList's special), 20568, 15649 (`#NN`), 20523, 130190 (catalog aliases), 20452,
// 20836, 20837 (the target's AniDB id); round 2: 9002, 19697, 21209, 21508 (the target's parentSpecialSlot), 1998, 100108 (`soleNamedWork`).
const PROVEN = [1757, 1856, 5347, 6460, 6896, 8197, 8422, 8465, 11113, 16636, 20522, 20540, 20847, 20938, 21790, 98556, 98580, 98746,
  103588, 110261, 111306, 111789, 141534, 176317, 181440, 98623, 21255, 1262,
  2905, 21413, 21784, 21789, 20568, 15649, 20523, 130190, 20452, 20836, 20837, 9002, 19697, 21209, 21508, 1998, 100108]

const [part, parts] = (process.argv.find((arg) => arg.startsWith('--part='))?.slice(7) || '1/1').split('/').map(Number)
const [, ...all] = zlib.gunzipSync(fs.readFileSync(new URL('./fixtures/reviewerPacks.fixtures.jsonl.gz', import.meta.url)))
  .toString('utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
const rows = all.filter((row, at) => at % parts === part - 1)
const leaf = (path) => String(path || '').split('/').at(-1)
const norm = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const fileIndex = (files, wanted) => {
  const name = norm(leaf(wanted))
  if (!name) return -1
  const exact = files.findIndex((file) => norm(leaf(file.path)) === name)
  return exact >= 0 ? exact : files.findIndex((file) => norm(file.path).endsWith(name.slice(-40)) || norm(leaf(file.path)).startsWith(name.slice(0, 40)))
}

const report = process.env.REVIEWER_PACKS_REPORT ? fs.createWriteStream(process.env.REVIEWER_PACKS_REPORT) : null
const proven = new Set()
const wrong = []
try {
  for (const row of rows) {
    const target = addCatalogAliases(structuredClone(row.target))
    setReleaseIndexProofSource((asked) => Number(asked?.anilistId) === Number(target.anilistId) &&
      Number(asked?.nextEpisode) === Number(target.nextEpisode) ? row.releaseIndex : [])
    for (const attempt of row.attempts) {
      const { manifest } = attempt
      const inspection = manifestInspection(attempt.candidate, target, manifest, { catalogReference: attempt.catalogReference })
      const selected = inspection.delivery.selectedFileIndexes || []
      const verdict = classifyDeliveryInspection({ manifest, verification: inspection.verification, deliverySelectedFileIndexes: selected,
        deliveryWholePackFallback: inspection.delivery.wholePackFallback })
      const reviewerIndex = row.verdict === 'NOT IN' ? -1 : fileIndex(manifest.files, row.revFile)
      if (row.verdict === 'NOT IN' && verdict === 'accepted') wrong.push(`${row.id} attempt ${attempt.attempt}: ${attempt.candidate?.title}`)
      if (row.verdict !== 'NOT IN' && verdict === 'accepted' && selected.includes(reviewerIndex)) proven.add(row.id)
      report?.write(JSON.stringify({ id: row.id, verdict: row.verdict, attempt: attempt.attempt, pack: attempt.candidate?.title, delivery: verdict,
        proof: inspection.verification.verdict, uncertainties: inspection.verification.uncertainties, conflicts: inspection.verification.conflicts,
        reviewerFile: reviewerIndex >= 0 ? manifest.files[reviewerIndex].path : null, selected: selected.map((index) => manifest.files[index]?.path) }) + '\n')
    }
  }
} finally {
  setReleaseIndexProofSource(null)
  report?.end()
}

const positives = rows.filter((row) => row.verdict !== 'NOT IN')
const negatives = rows.filter((row) => row.verdict === 'NOT IN')
const pinned = PROVEN.filter((id) => positives.some((row) => row.id === id))
const lost = pinned.filter((id) => !proven.has(id))
const gained = [...proven].filter((id) => !PROVEN.includes(id)).sort((a, b) => a - b)
console.log(`reviewerPacks${parts > 1 ? ` part ${part}/${parts}` : ''}: ${proven.size} of ${positives.length} IN/LIKELY IN proven ` +
  `(${pinned.length} pinned); ${wrong.length} of ${negatives.length} NOT IN accepted`)
if (gained.length) console.log(`reviewerPacks: proven beyond the pin (add to PROVEN): ${gained.join(', ')}`)
assert.deepEqual(wrong, [], 'a pack the reviewer found not holding the target is accepted')
assert.deepEqual(lost, [], 'a pinned reviewer pack is no longer proven')
console.log('reviewerPacks selftest: ok')
