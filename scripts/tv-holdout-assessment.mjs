import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
const directory = path.resolve(process.argv[2] || '.local/tv-remediation-2026-09-09')
const inputs = []
const read = name => {
  const file = path.join(directory, name), bytes = fs.readFileSync(file)
  inputs.push({ file, sha256: createHash('sha256').update(bytes).digest('hex') })
  return JSON.parse(bytes)
}
const roster = read('holdout.json'), before = read('files-holdout-before.json'), after = read('files-holdout-v2.json')
const originalReview = read('holdout-original-file-label-review.json'), external = read('hunter-holdout-independent-reference.json')
const previous = new Map(before.rows.map(row => [row.id, row]))
if (roster.rows.length !== 240 || after.rows.length !== 240 || previous.size !== 240 || !after.sourceUnchanged || !before.sourceUnchanged) throw Error('Invalid holdout accounting')
const changes = [], savedPassRegressions = []
for (const row of after.rows) {
  const old = previous.get(row.id)
  if (!old || row.sha256 !== old.sha256) throw Error('Holdout inputs changed')
  for (const result of row.cases) {
    const earlier = old.cases.find(value => value.attempt === result.attempt && value.hash === result.hash)
    if (!earlier || result.inputSha256 !== earlier.inputSha256) throw Error('Attempt inputs changed')
    if (result.outcome !== earlier.outcome || JSON.stringify(result.indexes) !== JSON.stringify(earlier.indexes)) changes.push({ id: row.id,
      hash: result.hash, attempt: result.attempt, before: { verdict: earlier.outcome, indexes: earlier.indexes },
      after: { verdict: result.outcome, indexes: result.indexes }, paths: result.paths, conflicts: result.conflicts, uncertainties: result.uncertainties })
    if (row.savedOutcome === 'certified' && result.savedVerdict === 'verified' && (result.outcome !== 'verified' || !result.sameIndexes)) savedPassRegressions.push({ id: row.id, attempt: result.attempt, hash: result.hash, verdict: result.outcome, indexes: result.indexes, historicalIndexes: result.savedIndexes })
  }
}
const reviewedHunter = originalReview.rows.find(row => row.id === 136)
if (external.sourceSha256 !== reviewedHunter.sourceSha256 || external.catalogBinding.status !== 'mismatch' || external.target.anidbAid === external.catalogBinding.anidbAid || external.original.verdict !== 'verified') throw Error('Independent false-positive label is not supported')
const result = { version: 'tv-holdout-assessment-v1', createdAt: new Date().toISOString(), inputs, count: 240,
  baselineSavedPasses: 160, before: before.counts, after: after.counts, savedPassRegressions, changes,
  independentAssessment: 'failed_known_wrong_work',
  independentFalsePositives: [{ id: 136, hash: external.hash, targetAnidbAid: external.target.anidbAid,
    releaseAnidbAid: external.catalogBinding.anidbAid, evidence: 'Independently fetched exact-hash catalog binding contradicts the target. The original yearless 148-file release was accepted for the 1999 62-episode work.' }],
  limitations: [
    'Unchanged historical passes are procedure regressions, not proof of semantic correctness.',
    'Original selected filenames were reviewed before reading new candidate outcomes. Two non-episode-one filenames use retained absolute mappings; no new broad accuracy claim follows.',
    'After this independent finding, id136 and its remake behavior are consumed for remediation. Later runs on the same reserved set are regression evaluation, not untouched holdout performance.',
    'No live availability or full-series accuracy is measured by this episode-one offline set.'
  ] }
const output = path.join(directory, 'holdout-first-assessment-v2.json')
fs.writeFileSync(output, JSON.stringify(result, null, 2), { flag: 'wx' })
console.log(JSON.stringify({ output, count: result.count, changedAttempts: changes.length, savedPassRegressions: savedPassRegressions.length, independentAssessment: result.independentAssessment }))
