import assert from 'node:assert/strict'
import fs from 'node:fs'
import crypto from 'node:crypto'
import { buildLedger } from './benchmark-full-ledger.mjs'

// Read the sealed real inputs once. Every negative case below changes only the
// relevant outer object/array, not a cloned multi-megabyte library or probe corpus.
const paths = {
  library: 'D:/Projekty/Shiru-benchmark-tv-2026-09-09/.local/downloads/tv-mal-remediation/library-all.json',
  diagnostics: '.local/benchmark-analysis-2026-09-09/combined-diagnostics.json',
  report: '.local/tv-remediation-2026-09-09/fresh-tv-optimized-reporter-correction-v2/report.json',
  roster: '.local/tv-remediation-2026-09-09/corpus.json'
}
const input = { hashes: {} }
for (const [key, file] of Object.entries(paths)) {
  const bytes = fs.readFileSync(file)
  input[key] = JSON.parse(bytes)
  input.hashes[key] = crypto.createHash('sha256').update(bytes).digest('hex')
}
let passed = 0
const check = (name, fn) => { fn(); passed++; console.log(`PASS ${name}`) }
const run = changes => buildLedger({ ...input, ...changes })
const rejects = (name, changes) => check(name, () => assert.throws(() => run(changes)))
const replaceFirst = (rows, update) => [{ ...rows[0], ...update }, ...rows.slice(1)]
const baseline = run({})
const byMal = new Map(baseline.rows.map(row => [row.malId, row]))

check('exact 10000 MAL identities survive consolidation', () => {
  assert.equal(baseline.rows.length, 10000)
  assert.equal(byMal.size, 10000)
  assert.equal(baseline.summary.mapped, 9655)
  assert.equal(baseline.summary.unmapped, 345)
  assert.deepEqual(new Set(byMal.keys()), new Set(input.library.malRanking.sourceRows.map(row => row.malId)))
  assert.equal(baseline.finalResolved, false)
  assert(baseline.rows.every(row => row.currentSourceCertified === false))
})
check('MAL and AniList identities are joined through the mapping receipt', () => {
  const target = input.library.entries.find(row => row.idMal !== row.id && row.format === 'TV')
  assert(target)
  const row = byMal.get(target.idMal)
  assert.equal(row.anilistId, target.id)
  assert.equal(row.baseline.probePath, input.diagnostics.rows.find(old => old.id === target.id).file)
  assert.equal(row.independent.verdict, input.report.rows.find(recent => recent.id === target.id).independentVerdict)
})
check('both catalog formats survive an exact AniList-TV overlay', () => {
  const target = input.library.entries.find(row => row.format === 'TV' && row.malType !== 'TV')
  assert(target)
  assert.equal(byMal.get(target.idMal).malType, target.malType)
  assert.equal(byMal.get(target.idMal).format, 'TV')
  const short = input.library.entries.find(row => row.malType === 'TV' && row.format === 'TV_SHORT')
  assert.equal(byMal.get(short.idMal).independent, null)
})
check('passes, exclusions and mapping gaps are excluded from faulty replay', () => {
  for (const row of baseline.rows) {
    if (row.status === 'verified_retained_evidence') assert.equal(row.queue, 'preserve_verified')
    if (row.status === 'saved_gate_pass_pending_independent') assert.equal(row.queue, 'preserve_saved_pass')
    if (row.status === 'excluded') assert.equal(row.queue, 'excluded_policy_review')
    if (row.status === 'unmapped') assert.equal(row.queue, 'mapping_investigation')
    if (row.queue === 'faulty_match_verification') assert(['unproven', 'no_selection', 'missing'].includes(row.status))
  }
})

rejects('duplicate MAL source identity', { library: { ...input.library,
  malRanking: { ...input.library.malRanking, sourceRows: [...input.library.malRanking.sourceRows, input.library.malRanking.sourceRows[0]] } } })
rejects('missing MAL source identity', { library: { ...input.library,
  malRanking: { ...input.library.malRanking, sourceRows: input.library.malRanking.sourceRows.slice(1) } } })
rejects('duplicate mapped AniList identity', { library: { ...input.library,
  entries: replaceFirst(input.library.entries, { id: input.library.entries[1].id }) } })
rejects('duplicate mapped MAL identity', { library: { ...input.library,
  entries: replaceFirst(input.library.entries, { idMal: input.library.entries[1].idMal }) } })
rejects('mapping receipt names a different MAL target', { library: { ...input.library,
  entries: replaceFirst(input.library.entries, { malMapping: { ...input.library.entries[0].malMapping, malId: input.library.entries[1].idMal } }) } })
rejects('mapped and unmapped partitions overlap', { library: { ...input.library,
  unmappedMalRows: replaceFirst(input.library.unmappedMalRows, { malId: input.library.entries[0].idMal }) } })
rejects('missing historical target', { diagnostics: { ...input.diagnostics, rows: input.diagnostics.rows.slice(1) } })
rejects('duplicate historical target', { diagnostics: { ...input.diagnostics, rows: [...input.diagnostics.rows, input.diagnostics.rows[0]] } })
rejects('missing TV target', { report: { ...input.report, rows: input.report.rows.slice(1) } })
rejects('duplicate TV target', { report: { ...input.report, rows: [...input.report.rows, input.report.rows[0]] } })
const nonTV = input.library.entries.find(row => row.format !== 'TV')
rejects('TV overlay cannot substitute another mapped format', { report: { ...input.report,
  rows: replaceFirst(input.report.rows, { id: nonTV.id }) } })
rejects('roster cannot omit an exact TV identity', { roster: { ...input.roster, rows: input.roster.rows.slice(1) } })
rejects('library SHA mismatch', { hashes: { ...input.hashes, library: '0'.repeat(64) } })
rejects('diagnostics SHA mismatch', { hashes: { ...input.hashes, diagnostics: '0'.repeat(64) } })
rejects('malformed report SHA', { hashes: { ...input.hashes, report: 'not-a-digest' } })
rejects('cohort cannot claim another format', { report: { ...input.report, cohort: { ...input.report.cohort, format: 'MOVIE' } } })
rejects('cohort cannot be a selected ID sample', { report: { ...input.report, cohort: { ...input.report.cohort, idsFile: 'sample.json' } } })
rejects('cohort cardinality cannot contradict its rows', { report: { ...input.report, cohort: { ...input.report.cohort, entries: 3868 } } })
rejects('aggregate cardinality cannot contradict its rows', { report: { ...input.report, counts: { ...input.report.counts, total: 3868 } } })

const verified = input.report.rows.find(row => row.independentVerdict === 'verified')
const verifiedMal = input.library.entries.find(row => row.id === verified.id).idMal
const cannotCertify = (name, changes, all = false) => check(name, () => {
  let result
  try { result = run(changes) } catch { return } // Rejecting the whole malformed report is also safe.
  if (all) assert(!result.rows.some(row => row.status === 'verified_retained_evidence'))
  else assert.notEqual(result.rows.find(row => row.malId === verifiedMal).status, 'verified_retained_evidence')
})
cannotCertify('global provenance error cannot retain independent passes', { report: { ...input.report,
  integrity: { ...input.report.integrity, runManifestIssues: ['test_provenance_failure'] } } }, true)
cannotCertify('missing report integrity cannot retain independent passes', { report: { ...input.report, integrity: null } }, true)
cannotCertify('row integrity error cannot retain that independent pass', { report: { ...input.report,
  integrity: { ...input.report.integrity, strictPickerReplayMismatchIds: [verified.id] } } })
cannotCertify('verified label without measured availability cannot certify', { report: { ...input.report,
  rows: input.report.rows.map(row => row.id === verified.id ? { ...row, counts: { ...row.counts, selectedAvailabilityVerified: 0 } } : row) } })
cannotCertify('verified label with explicit issues cannot certify', { report: { ...input.report,
  rows: input.report.rows.map(row => row.id === verified.id ? { ...row, issues: ['test_proof_failure'] } : row) } })
console.log(`${passed} full-ledger invariant checks passed`)
