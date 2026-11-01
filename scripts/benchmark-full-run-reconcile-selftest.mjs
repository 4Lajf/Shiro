// Self-test for the full_run mode of scripts/benchmark-targeted-ledger-reconcile.mjs and the
// full_run headline of scripts/benchmark-ledger-headline.mjs. Everything is synthetic: a
// 10,000-row MAL universe with 9,655 mapped entries (the shape the reconcile insists on), a
// strict report over all of them, and a parent ledger. No corpus or ledger on disk is read.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { fullRunRowVerdict, reconcileTargetedLedger } from './benchmark-targeted-ledger-reconcile.mjs'
import { ledgerHeadline, formatLedgerHeadline } from './benchmark-ledger-headline.mjs'
import { reconcileConfig, fullCatalogIds, promotableIds } from './benchmark-certified-targets.mjs'
import { FULL_RUN_LEDGER_VERSION, fullRunLedgerRowVerdict, notPassVerdict } from './benchmark-verdict.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const scripts = path.dirname(fileURLToPath(import.meta.url))
const workspace = path.dirname(scripts)
let passed = 0
const check = async (name, fn) => { await fn(); passed++; console.log(`ok ${name}`) }

// ---- Synthetic universe ------------------------------------------------------------------
// MAL rows 1..10000; every row whose malId is a multiple of 29 (344 rows) plus malId 9999 is
// unmapped: 345 unmapped, 9,655 mapped. AniList ID = 500000 + malId.
const unmapped = malId => malId % 29 === 0 || malId === 9999
const sourceRows = Array.from({ length: 10000 }, (_, i) => ({ malId: i + 1, rank: i + 1, title: `Work ${i + 1}`, type: 'TV' }))
// MAL 5 and 12 are unaired in the library, so the parent's `excluded` reads UNREACHABLE unaired.
const entries = sourceRows.filter(row => !unmapped(row.malId))
  .map(row => ({ id: 500000 + row.malId, idMal: row.malId, format: 'TV',
    mediaStatus: [5, 12].includes(row.malId) ? 'NOT_YET_RELEASED' : 'FINISHED' }))
assert.equal(entries.length, 9655)
const library = { schemaVersion: 'synthetic', malRanking: { requestedLimit: 10000, sourceRows }, entries }

// The interesting rows, by MAL id.
const CASE = {
  unchangedPass: 1, // retained proof, fresh PASS                 -> unchanged (pass)
  regressionSize: 2, // retained proof, fresh NOT PASS over size  -> regression over_size_band
  promotion: 3, // unproven, fresh PASS                           -> promotion
  unchangedNotPass: 4, // unproven, fresh NOT PASS no_match        -> unchanged (not pass)
  unaired: 5, // excluded, fresh UNREACHABLE unaired              -> unreachable
  regressionMapping: 6, // retained proof, PASS but runtime mapping unproven -> regression
  noSeeders: 7, // no_selection, fresh measured-dead               -> unreachable no_seeders
  integrity: 8, // unproven, report PASS but an integrity list names it -> NOT PASS integrity_issue
  regressionDead: 9, // retained proof, fresh measured-dead        -> regression no_seeders
  savedPending: 10, // saved pending pass, fresh PASS               -> promotion
  stricterBar: 11, // retained proof that never had a runtime-mapping proof, fresh PASS without one
  //                                                               -> regression, kind stricter_bar
  nowReachable: 12, // excluded (unaired in the library), fresh NOT PASS -> now_reachable
  falseUnaired: 13, // unproven, report UNREACHABLE unaired on a row it did not exclude -> NOT PASS integrity_issue
  // Rows on a report outcome list (an integrity *Ids list the report's own verdict already
  // reads) keep the report's reason, not integrity_issue.
  regressionTimeout: 14, // retained proof, fresh NOT PASS source_timeout (unprovenSourceFailureIds) -> regression source_timeout
  seedersUnmeasured: 15 // unproven, fresh NOT PASS seeders_unmeasured (selectedOperationalFinalityUnprovenIds) -> unchanged
}
const verifiedParent = new Set([CASE.unchangedPass, CASE.regressionSize, CASE.regressionMapping, CASE.regressionDead, CASE.stricterBar,
  CASE.regressionTimeout])
const parentRow = source => {
  const malId = source.malId
  const base = { malId, anilistId: unmapped(malId) ? null : 500000 + malId, rank: source.rank, title: source.title,
    malType: source.type, format: unmapped(malId) ? null : 'TV', reasons: [], currentSourceCertified: false }
  if (unmapped(malId)) return { ...base, status: 'unmapped', queue: 'mapping_investigation', reasons: ['no_mapping'] }
  if (verifiedParent.has(malId)) {
    return { ...base, status: 'verified_retained_evidence', queue: 'preserve_verified',
      independent: { verdict: 'verified', reportSha256: 'f'.repeat(64), evidenceScope: 'historical_retained_episode_one' },
      ...(malId === CASE.stricterBar ? {} : { runtimeMappingProof: { runtimeMappingVerified: true, reportSha256: 'e'.repeat(64) } }),
      latestFaultyReplay: null, history: [{ note: 'an earlier entry survives' }] }
  }
  if (malId === CASE.unaired || malId === CASE.nowReachable) return { ...base, status: 'excluded', queue: 'excluded_policy_review' }
  if (malId === CASE.noSeeders) return { ...base, status: 'no_selection', queue: 'faulty_match_verification', reasons: ['no_selection'] }
  if (malId === CASE.savedPending) return { ...base, status: 'saved_gate_pass_pending_independent', queue: 'preserve_saved_pass' }
  return { ...base, status: 'unproven', queue: 'faulty_match_verification', latestFaultyReplay: { reason: 'over_size_band' } }
}
const parent = { version: 'full-mal-targeted-reconciliation-v1', diagnosticOnly: true, finalResolved: false,
  rows: sourceRows.map(parentRow) }

const certifiedCounts = { eligible: 1, selected: 1, selectedAvailabilityVerified: 1, selectedFileManifestVerified: 1,
  selectedFileVerified: 1, certifiedSelections: 1 }
const reportRow = entry => {
  const malId = entry.idMal
  const pass = { id: entry.id, format: 'TV', status: 'ok', counts: { ...certifiedCounts }, issues: [],
    independentVerdict: 'verified', verdict: 'PASS', verdictReason: null, verdictGroup: null, notPassReason: null }
  const notPass = (reason, group) => ({ id: entry.id, format: 'TV', status: 'miss', counts: { eligible: 1, noSelection: 1 }, issues: [],
    independentVerdict: 'no_selection', verdict: 'NOT_PASS', verdictReason: reason, verdictGroup: group, notPassReason: reason })
  if ([CASE.unchangedPass, CASE.promotion, CASE.integrity, CASE.savedPending].includes(malId)) return pass
  if (malId === CASE.regressionMapping || malId === CASE.stricterBar) {
    return { ...pass, counts: { ...certifiedCounts, selectedRuntimeFileMappingUnproven: 1 } }
  }
  if (malId === CASE.falseUnaired) {
    return { ...notPass('unaired', null), verdict: 'UNREACHABLE', notPassReason: null }
  }
  if (malId === CASE.regressionSize) return notPass('over_size_band', notPassVerdict('over_size_band').group)
  if (malId === CASE.regressionTimeout) {
    return { ...notPass('source_timeout', notPassVerdict('source_timeout').group), status: 'source_failure',
      counts: { eligible: 1, unprovenSourceFailures: 1 }, independentVerdict: 'unproven' }
  }
  if (malId === CASE.seedersUnmeasured) {
    return { ...notPass('seeders_unmeasured', notPassVerdict('seeders_unmeasured').group), status: 'ok',
      counts: { eligible: 1, selected: 1, selectedOperationalFinalityUnproven: 1 }, independentVerdict: 'unproven' }
  }
  if (malId === CASE.unaired) {
    return { id: entry.id, format: 'TV', status: 'not_yet_released', counts: { excluded: 1, excludedNotYetReleased: 1 }, issues: [],
      independentVerdict: 'excluded', verdict: 'UNREACHABLE', verdictReason: 'unaired', verdictGroup: null, notPassReason: null }
  }
  if (malId === CASE.noSeeders || malId === CASE.regressionDead) {
    return { ...notPass('no_seeders', null), verdict: 'UNREACHABLE', notPassReason: null }
  }
  return notPass('no_match', 'no_acceptable_release')
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-full-run-reconcile-'))
try {
  const write = (name, value) => {
    const file = path.join(dir, name)
    fs.writeFileSync(file, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value))
    return file
  }
  const libraryPath = write('library-all.json', library)
  const librarySha256 = sha(fs.readFileSync(libraryPath))
  const ids = fullCatalogIds(library)
  // As Windows PowerShell 5.1 would leave it: BOM-prefixed (the hash is over these bytes).
  const idsPath = write('full-ids.json', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(ids))]))
  const idsFileSha256 = sha(fs.readFileSync(idsPath))
  const parentPath = write('parent-ledger.json', parent)
  const targetedScope = { version: 'benchmark-targeted-scope-v1', ids, count: ids.length, idsSha256: sha(JSON.stringify(ids)),
    idsFileSha256, sourceLibrarySha256: librarySha256, sourceUniverseCount: 10000 }
  const baseReport = () => ({
    schemaVersion: 12, strictReady: false, generatedAt: '2026-10-10T00:00:00.000Z',
    run: { requireCurrentSource: true, allowStaleSource: false, benchmarkRunLockPresent: false, requireMalUniverse: true,
      manifestFingerprint: 'c'.repeat(64), targetedScope },
    library: { sha256: librarySha256 },
    integrity: { runManifestIssues: [], verdictComputationFailureIds: [500000 + CASE.integrity],
      unprovenSourceFailureIds: [500000 + CASE.regressionTimeout],
      selectedOperationalFinalityUnprovenIds: [500000 + CASE.seedersUnmeasured] },
    rows: entries.map(reportRow)
  })
  const gitHead = 'a'.repeat(40)
  const { scope, ready, config: template } = reconcileConfig({ parentLedgerBytes: fs.readFileSync(parentPath), ids,
    workspace, gitHead, ledgerPath: parentPath, libraryPath, idsPath, runDir: dir, reportPath: path.join(dir, 'report.json'),
    prefix: path.join(dir, 'full'), mode: 'full_run' })
  write('full-scope.json', scope)
  write('full-READY.json', ready)
  let variant = 0
  const configFor = (report, overrides = {}) => {
    variant++
    return { ...template, report: write(`report-${variant}.json`, report),
      output: path.join(dir, `ledger-${variant}.json`), summaryOutput: path.join(dir, `summary-${variant}.json`), ...overrides }
  }

  await check('the template is a full_run config without queue filters', () => {
    assert.equal(template.mode, 'full_run')
    assert.equal(template.allowedQueues, undefined)
    assert.equal(template.promotionIds, undefined)
    assert.throws(() => reconcileConfig({ parentLedgerBytes: fs.readFileSync(parentPath), ids: ids.slice(1), workspace, gitHead,
      ledgerPath: parentPath, libraryPath, idsPath, runDir: dir, reportPath: 'r', prefix: path.join(dir, 'x'), mode: 'full_run' }),
    /every mapped parent row: 1 missing/)
  })

  const { ledger, summary } = await reconcileTargetedLedger(configFor(baseReport()))
  const byMal = new Map(ledger.rows.map(row => [row.malId, row]))
  await check('promotion, regression, unchanged and unreachable are counted and cover every row', () => {
    assert.equal(ledger.version, FULL_RUN_LEDGER_VERSION)
    assert.equal(ledger.rows.length, 10000)
    assert.equal(summary.mapped, 9655)
    assert.equal(summary.promotions, 2)
    assert.deepEqual(summary.promotionIds.sort(), [500000 + CASE.promotion, 500000 + CASE.savedPending].sort())
    assert.equal(summary.regressions, 5)
    assert.deepEqual(summary.regressionReasons, { over_size_band: 1, runtime_mapping_unproven: 2, no_seeders: 1, source_timeout: 1 })
    assert.deepEqual(summary.regressionKinds, { lost_evidence: 4, stricter_bar: 1 })
    assert.deepEqual(summary.unreachable.byReason, { unmapped: 345, unaired: 1, no_seeders: 1 })
    assert.deepEqual(summary.nowReachable, { total: 1, byPreviousReason: { unaired: 1 }, ids: [500000 + CASE.nowReachable] })
    assert.equal(summary.unchanged.pass, 1)
    assert.equal(summary.unchanged.notPass, 9655 - 2 - 5 - 1 - 2 - 1)
    assert.equal(summary.promotions + summary.regressions + summary.unchanged.total + summary.unreachable.total +
      summary.nowReachable.total, 10000)
    assert.equal(summary.currentSourceCertified, 3)
    assert.equal(summary.fullCatalogCertified, false)
    assert.equal(ledger.parentLedgerSha256, sha(fs.readFileSync(parentPath)))
    assert.equal(ledger.librarySha256, librarySha256)
  })
  await check('every row carries currentSourceCertified; only fresh certified rows are true', () => {
    assert.ok(ledger.rows.every(row => typeof row.currentSourceCertified === 'boolean'))
    const certified = ledger.rows.filter(row => row.currentSourceCertified).map(row => row.malId).sort((a, b) => a - b)
    assert.deepEqual(certified, [CASE.unchangedPass, CASE.promotion, CASE.savedPending])
    const promoted = byMal.get(CASE.promotion)
    assert.equal(promoted.status, 'verified_retained_evidence')
    assert.equal(promoted.queue, 'preserve_verified')
    assert.equal(promoted.fullRunChange, 'promotion')
    assert.equal(promoted.independent.evidenceScope, 'full_run_current_source_episode_one')
    assert.equal(promoted.latestFaultyReplay, undefined, 'stale replay evidence leaves the live fields')
    assert.deepEqual(promoted.history.at(-1).previous.latestFaultyReplay, { reason: 'over_size_band' }, '... and is kept in history')
  })
  await check('a regression keeps its historical proof in history and records the reason', () => {
    const row = byMal.get(CASE.regressionSize)
    assert.equal(row.fullRunChange, 'regression')
    assert.equal(row.status, 'no_selection')
    assert.equal(row.queue, 'faulty_match_verification')
    assert.equal(row.currentSourceCertified, false)
    assert.deepEqual(row.reasons, ['over_size_band'])
    assert.equal(row.fullRunRegression.reason, 'over_size_band')
    assert.equal(row.fullRunRegression.previousStatus, 'verified_retained_evidence')
    assert.equal(row.fullRunRegression.previousIndependentReportSha256, 'f'.repeat(64))
    assert.equal(row.independent, undefined, 'no live proof field on a regressed row')
    assert.equal(row.history.length, 2, 'earlier history entries survive')
    assert.deepEqual(row.history[0], { note: 'an earlier entry survives' })
    assert.equal(row.history[1].previous.independent.verdict, 'verified')
    assert.equal(row.history[1].previous.runtimeMappingProof.runtimeMappingVerified, true)
    assert.equal(row.history[1].previous.history, undefined, 'history is not nested')
    const mapping = byMal.get(CASE.regressionMapping)
    assert.equal(mapping.status, 'unproven')
    assert.equal(mapping.currentSource.freshStatus, 'verified')
    assert.equal(mapping.currentSource.runtimeMappingVerified, false)
    assert.equal(mapping.currentSource.verdict, 'NOT_PASS')
    assert.equal(mapping.fullRunRegression.kind, 'lost_evidence', 'it had a runtime-mapping proof and lost it')
    assert.equal(mapping.fullRunRegression.previousRuntimeMappingVerified, true)
    const stricter = byMal.get(CASE.stricterBar)
    assert.equal(stricter.fullRunChange, 'regression')
    assert.equal(stricter.fullRunRegression.reason, 'runtime_mapping_unproven')
    assert.equal(stricter.fullRunRegression.kind, 'stricter_bar', 'it never had a runtime-mapping proof')
    assert.equal(stricter.fullRunRegression.previousRuntimeMappingVerified, false)
    assert.equal(byMal.get(CASE.regressionSize).fullRunRegression.kind, 'lost_evidence')
    const dead = byMal.get(CASE.regressionDead)
    assert.equal(dead.fullRunChange, 'regression', 'a lost PASS is a regression even when the row is now unreachable')
    assert.equal(dead.currentSource.verdict, 'UNREACHABLE')
    const timeout = byMal.get(CASE.regressionTimeout)
    assert.equal(timeout.fullRunChange, 'regression')
    assert.equal(timeout.fullRunRegression.reason, 'source_timeout', 'a source timeout is not an integrity failure')
    assert.equal(timeout.fullRunRegression.verdictGroup, 'source_timeout')
    assert.equal(timeout.fullRunRegression.kind, 'lost_evidence')
    assert.deepEqual(timeout.currentSource.integrityIssues, ['unprovenSourceFailureIds'], 'the integrity list is still recorded')
    const unmeasured = byMal.get(CASE.seedersUnmeasured)
    assert.equal(unmeasured.fullRunChange, 'unchanged')
    assert.equal(unmeasured.currentSource.verdictReason, 'seeders_unmeasured')
    assert.deepEqual(unmeasured.reasons, ['seeders_unmeasured'])
    assert.deepEqual(unmeasured.currentSource.integrityIssues, ['selectedOperationalFinalityUnprovenIds'])
  })
  await check('unchanged and unreachable rows take their status from the fresh run', () => {
    assert.equal(byMal.get(CASE.unchangedPass).fullRunChange, 'unchanged')
    assert.equal(byMal.get(CASE.unchangedPass).independent.reportSha256, ledger.reportSha256)
    assert.equal(byMal.get(CASE.unchangedPass).history.at(-1).previous.independent.reportSha256, 'f'.repeat(64))
    const notPass = byMal.get(CASE.unchangedNotPass)
    assert.equal(notPass.fullRunChange, 'unchanged')
    assert.equal(notPass.status, 'no_selection')
    assert.deepEqual(notPass.reasons, ['no_match'])
    const unaired = byMal.get(CASE.unaired)
    assert.equal(unaired.fullRunChange, 'unreachable')
    assert.equal(unaired.status, 'excluded')
    assert.equal(unaired.queue, 'excluded_policy_review')
    assert.equal(byMal.get(CASE.noSeeders).currentSource.verdictReason, 'no_seeders')
    const integrity = byMal.get(CASE.integrity)
    assert.equal(integrity.currentSourceCertified, false, 'a report PASS on a row named by an integrity list is not certified')
    assert.equal(integrity.currentSource.verdictReason, 'integrity_issue')
    assert.deepEqual(integrity.currentSource.integrityIssues, ['verdictComputationFailureIds'])
    const reachable = byMal.get(CASE.nowReachable)
    assert.equal(reachable.fullRunChange, 'now_reachable', 'UNREACHABLE to NOT PASS is a change, not unchanged')
    assert.deepEqual(reachable.fullRunPreviousVerdict, { state: 'UNREACHABLE', reason: 'unaired' })
    assert.equal(reachable.status, 'no_selection')
    const falseUnaired = byMal.get(CASE.falseUnaired)
    assert.equal(falseUnaired.currentSource.verdict, 'NOT_PASS', 'a report cannot call a row it did not exclude unaired')
    assert.equal(falseUnaired.currentSource.verdictReason, 'integrity_issue')
    assert.equal(falseUnaired.fullRunChange, 'unchanged')
    assert.deepEqual(byMal.get(CASE.unchangedNotPass).fullRunPreviousVerdict, { state: 'NOT_PASS', reason: 'over_size_band' })
    const gap = byMal.get(29)
    assert.equal(gap.status, 'unmapped')
    assert.equal(gap.currentSourceCertified, false)
    assert.equal(gap.fullRunChange, 'unreachable')
    assert.equal(gap.history, undefined, 'unmapped rows are not re-measured')
  })
  await check('the full_run headline counts PASS only for current-source certified rows', () => {
    const result = ledgerHeadline(ledger, library)
    assert.equal(result.headline.pass, 3)
    assert.equal(result.currentSourcePass, 3)
    assert.equal(result.retainedPass, 0)
    assert.deepEqual(result.headline.unreachable, { unmapped: 345, unaired: 1, no_seeders: 2 })
    assert.equal(result.headline.reachable, 10000 - 348)
    assert.deepEqual(result.fullRun.changes, { promotion: 2, regression: 5, unchanged: summary.unchanged.total, unreachable: 347,
      now_reachable: 1, missing: 0 })
    assert.deepEqual(result.fullRun.regressionKinds, { lost_evidence: 4, stricter_bar: 1 })
    assert.deepEqual(result.headline.notPassByGroup.source_timeout, { total: 1, reasons: { source_timeout: 1 } },
      'the source_timeout group survives into a full_run headline')
    assert.equal(result.headline.notPassByGroup.insufficient_evidence.reasons.integrity_issue, 2,
      'only the report PASS and the false unaired row are integrity_issue')
    const lines = formatLedgerHeadline(result)
    assert.match(lines[0], /^PASS 3 \/ reachable 9652 = 0\.03% \(full run: PASS only for current-source certified rows\)/)
    assert.ok(lines.some(line => /2 promoted, 5 regressed \(1 of them only by the runtime-mapping bar their old proof never met\), \d+ unchanged, 347 unreachable, 1 now reachable/.test(line)), lines.join('\n'))
    assert.ok(lines.some(line => /regressed\s+1\s+over_size_band/.test(line)))
    // The same ledger read as a historical ledger would count the retained proofs; the
    // full_run rule must not. A tampered row claiming a retained status is still NOT PASS.
    const forged = structuredClone(byMal.get(CASE.regressionSize))
    forged.status = 'verified_retained_evidence'
    assert.equal(fullRunLedgerRowVerdict(forged).state, 'NOT_PASS')
    forged.currentSourceCertified = true
    assert.equal(fullRunLedgerRowVerdict(forged).state, 'NOT_PASS', 'currentSource must agree')
    assert.equal(fullRunLedgerRowVerdict({ anilistId: 1, status: 'verified_retained_evidence', currentSourceCertified: true }).reason,
      'current_source_missing')
  })

  const refuses = async (name, report, pattern, overrides = {}) => {
    await check(`refuses ${name}`, async () => {
      await assert.rejects(reconcileTargetedLedger(configFor(report, overrides)), pattern)
    })
  }
  {
    const report = baseReport(); report.rows.pop()
    await refuses('a report missing a row', report, /report coverage/)
  }
  {
    const report = baseReport(); delete report.rows[3].verdict
    await refuses('a report row without a binary verdict', report, /without a binary verdict/)
  }
  {
    const report = baseReport(); report.rows[0].verdict = 'NOT_PASS'
    await refuses('a report whose verdict contradicts its counts', report, /contradicts its counts/)
  }
  {
    const report = baseReport(); report.library.sha256 = '0'.repeat(64)
    await refuses('a report over another library', report, /invalid targeted report scope/)
  }
  {
    const report = baseReport(); report.run.requireCurrentSource = false
    await refuses('a report that is not current-source strict', report, /not strict and complete/)
  }
  {
    const report = baseReport(); report.run.requireMalUniverse = false
    await refuses('a report without the MAL universe requirement', report, /must require the MAL universe/)
  }
  await refuses('a queue filter', baseReport(), /full_run takes no scope parent/, { allowedQueues: ['faulty_match_verification'] })
  await refuses('a promotion subset', baseReport(), /full_run takes no scope parent/, { promotionIds: [500001] })
  {
    const partialIds = write('partial-ids.json', JSON.stringify(ids.slice(1)))
    await refuses('a scope that is not the whole mapped catalog', baseReport(), /every mapped library entry/, { ids: partialIds })
  }
  {
    const otherParent = structuredClone(parent); otherParent.rows[0].reasons = ['edited']
    await refuses('a parent ledger changed after the scope was written', baseReport(), /scope\/parent changed/,
      { parentLedger: write('parent-edited.json', otherParent) })
  }
  {
    const brokenParent = structuredClone(parent); brokenParent.rows[1].anilistId = 1
    await refuses('a parent ledger whose mapping disagrees with the library', baseReport(), /parent universe mismatch/,
      { parentLedger: write('parent-broken.json', brokenParent) })
  }
  // A run-level integrity entry names no row, so integrityIssuesForRow lands it on every row and
  // every retained proof would read as a regression at once: refused, not filed per row.
  {
    const report = baseReport(); report.integrity.malformedProbeFiles = ['probe-123.json']
    await refuses('a report with a malformed probe file (run-level integrity)', report, /run-level integrity issues \(malformedProbeFiles\)/)
  }
  {
    const report = baseReport(); report.integrity.runManifestIssues = ['benchmark_run_lock_present']
    await refuses('a report with a run-manifest issue', report, /run-level integrity issues \(runManifestIssues\)/)
  }
  {
    const report = baseReport(); delete report.integrity
    await refuses('a report without an integrity block', report, /run-level integrity issues \(missing_report_integrity\)/)
  }
  await check('fresh UNREACHABLE unaired/cancelled/music needs a row the report excluded', () => {
    const unaired = fullRunRowVerdict({ id: 1, verdict: 'UNREACHABLE', verdictReason: 'unaired', counts: {} }, 'unproven', [])
    assert.deepEqual(unaired.verdict, { state: 'NOT_PASS', reason: 'integrity_issue', group: unaired.verdict.group })
    for (const reason of ['cancelled', 'music']) {
      assert.equal(fullRunRowVerdict({ id: 1, verdict: 'UNREACHABLE', verdictReason: reason, counts: {} }, 'no_selection', []).verdict.state, 'NOT_PASS')
      assert.equal(fullRunRowVerdict({ id: 1, verdict: 'UNREACHABLE', verdictReason: reason, counts: {} }, 'excluded', []).verdict.state, 'UNREACHABLE')
    }
    assert.equal(fullRunRowVerdict({ id: 1, verdict: 'UNREACHABLE', verdictReason: 'no_seeders', counts: {} }, 'no_selection', []).verdict.state, 'UNREACHABLE')
    assert.equal(fullRunRowVerdict({ id: 1, verdict: 'UNREACHABLE', verdictReason: 'no_seeders', counts: {} }, 'excluded', []).verdict.state, 'NOT_PASS')
    assert.equal(fullRunRowVerdict({ id: 1, verdict: 'UNREACHABLE', verdictReason: 'no_seeders', counts: {} }, 'no_selection', ['x']).verdict.state, 'NOT_PASS')
  })
  await check('a report NOT PASS keeps its reason; integrity_issue only for an unsupported PASS or UNREACHABLE', () => {
    for (const [reason, list] of [['source_timeout', 'unprovenSourceFailureIds'], ['metadata_unavailable', 'unprovenMetadataFailureIds'],
      ['seeders_unmeasured', 'selectedOperationalFinalityUnprovenIds'], ['no_match', 'strictReplayCascadeMismatchIds']]) {
      const { verdict } = fullRunRowVerdict({ id: 1, verdict: 'NOT_PASS', verdictReason: reason, counts: {} }, 'unproven', [list])
      assert.deepEqual(verdict, { state: 'NOT_PASS', reason, group: notPassVerdict(reason).group }, list)
    }
    assert.equal(fullRunRowVerdict({ id: 1, verdict: 'PASS', verdictReason: null, counts: certifiedCounts }, 'unproven',
      ['verdictComputationFailureIds']).verdict.reason, 'integrity_issue')
    assert.equal(fullRunRowVerdict({ id: 1, verdict: 'UNREACHABLE', verdictReason: 'no_seeders', counts: {} }, 'no_selection',
      ['strictReplayCascadeMismatchIds']).verdict.reason, 'integrity_issue')
  })

  // A full_run ledger is the parent only of another full run.
  const fullRunParentPath = write('full-run-ledger.json', ledger)
  const fullRunParentBytes = fs.readFileSync(fullRunParentPath)
  await check('a full_run ledger cannot be the parent of a targeted reconcile', async () => {
    await assert.rejects(reconcileTargetedLedger({ ...template, mode: 'selection_promotion', parentLedger: fullRunParentPath,
      allowedQueues: ['faulty_match_verification'], report: write('report-targeted.json', baseReport()),
      output: path.join(dir, 'targeted-ledger.json'), summaryOutput: path.join(dir, 'targeted-summary.json') }),
    /selection_promotion cannot take a full_run ledger/)
    assert.throws(() => reconcileConfig({ parentLedgerBytes: fullRunParentBytes, ids: [500000 + CASE.unchangedNotPass], workspace, gitHead,
      ledgerPath: fullRunParentPath, libraryPath, idsPath, runDir: dir, reportPath: 'r', prefix: path.join(dir, 'y') }),
    /parent only of another full run/)
    assert.throws(() => promotableIds(ledger, library), /parent only of another full run/)
  })
  await check('a second full run over a full_run ledger compares against its current-source verdicts', async () => {
    const second = reconcileConfig({ parentLedgerBytes: fullRunParentBytes, ids, workspace, gitHead, ledgerPath: fullRunParentPath,
      libraryPath, idsPath, runDir: dir, reportPath: path.join(dir, 'report-2.json'), prefix: path.join(dir, 'full2'), mode: 'full_run' })
    write('full2-scope.json', second.scope)
    write('full2-READY.json', second.ready)
    const report = baseReport()
    const dead = report.rows.findIndex(row => row.id === 500000 + CASE.noSeeders)
    report.rows[dead] = { ...report.rows[dead], verdict: 'NOT_PASS', verdictReason: 'no_match' }
    const { ledger: again, summary: againSummary } = await reconcileTargetedLedger({ ...second.config,
      report: write('report-2.json', report), output: path.join(dir, 'ledger-2b.json'), summaryOutput: path.join(dir, 'summary-2b.json') })
    const row = new Map(again.rows.map(r => [r.malId, r]))
    assert.equal(again.parentLedgerSha256, sha(fullRunParentBytes))
    assert.equal(againSummary.regressions, 0, 'rows the first run did not certify have no PASS to lose')
    assert.equal(againSummary.unchanged.pass, 3)
    assert.equal(againSummary.promotions, 0)
    assert.deepEqual(row.get(CASE.noSeeders).fullRunPreviousVerdict, { state: 'UNREACHABLE', reason: 'no_seeders' })
    assert.equal(row.get(CASE.noSeeders).fullRunChange, 'now_reachable')
    assert.deepEqual(againSummary.nowReachable.byPreviousReason, { no_seeders: 1 })
    assert.equal(row.get(CASE.regressionSize).fullRunChange, 'unchanged')
    assert.equal(row.get(CASE.regressionSize).fullRunRegression, undefined, 'the first run\'s regression record moves into history')
    assert.equal(row.get(CASE.regressionSize).history.length, 3)
    assert.equal(row.get(CASE.regressionSize).history[2].previous.fullRunRegression.reason, 'over_size_band')
  })

  await check('the CLI writes new files and never overwrites them', () => {
    const config = configFor(baseReport())
    const configPath = write('reconcile.json', config)
    const run = () => spawnSync(process.execPath, ['--experimental-default-type=module', path.join(scripts, 'benchmark-targeted-ledger-reconcile.mjs'), configPath], { encoding: 'utf8' })
    const first = run()
    assert.equal(first.status, 0, first.stderr)
    assert.equal(JSON.parse(fs.readFileSync(config.output, 'utf8')).version, FULL_RUN_LEDGER_VERSION)
    assert.equal(JSON.parse(fs.readFileSync(config.summaryOutput, 'utf8')).promotions, 2)
    const before = fs.readFileSync(config.output)
    const second = run()
    assert.notEqual(second.status, 0)
    assert.match(second.stderr, /outputs must be distinct new paths/)
    assert.ok(before.equals(fs.readFileSync(config.output)))
    const headline = spawnSync(process.execPath, ['--experimental-default-type=module', path.join(scripts, 'benchmark-ledger-headline.mjs'),
      '--ledger', config.output, '--library', libraryPath], { encoding: 'utf8' })
    assert.equal(headline.status, 0, headline.stderr)
    assert.match(headline.stdout, /PASS 3 \/ reachable 9652/)
  })
} finally { fs.rmSync(dir, { recursive: true, force: true }) }
console.log(`${passed} full-run reconcile checks passed`)
