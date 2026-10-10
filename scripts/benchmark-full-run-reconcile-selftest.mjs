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
import { reconcileTargetedLedger } from './benchmark-targeted-ledger-reconcile.mjs'
import { ledgerHeadline, formatLedgerHeadline } from './benchmark-ledger-headline.mjs'
import { reconcileConfig, fullCatalogIds } from './benchmark-certified-targets.mjs'
import { FULL_RUN_LEDGER_VERSION, fullRunLedgerRowVerdict } from './benchmark-verdict.mjs'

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
const entries = sourceRows.filter(row => !unmapped(row.malId))
  .map(row => ({ id: 500000 + row.malId, idMal: row.malId, format: 'TV', mediaStatus: 'FINISHED' }))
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
  savedPending: 10 // saved pending pass, fresh PASS                -> promotion
}
const verifiedParent = new Set([CASE.unchangedPass, CASE.regressionSize, CASE.regressionMapping, CASE.regressionDead])
const parentRow = source => {
  const malId = source.malId
  const base = { malId, anilistId: unmapped(malId) ? null : 500000 + malId, rank: source.rank, title: source.title,
    malType: source.type, format: unmapped(malId) ? null : 'TV', reasons: [], currentSourceCertified: false }
  if (unmapped(malId)) return { ...base, status: 'unmapped', queue: 'mapping_investigation', reasons: ['no_mapping'] }
  if (verifiedParent.has(malId)) {
    return { ...base, status: 'verified_retained_evidence', queue: 'preserve_verified',
      independent: { verdict: 'verified', reportSha256: 'f'.repeat(64), evidenceScope: 'historical_retained_episode_one' },
      runtimeMappingProof: { runtimeMappingVerified: true, reportSha256: 'e'.repeat(64) },
      latestFaultyReplay: null, history: [{ note: 'an earlier entry survives' }] }
  }
  if (malId === CASE.unaired) return { ...base, status: 'excluded', queue: 'excluded_policy_review' }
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
  if (malId === CASE.regressionMapping) return { ...pass, counts: { ...certifiedCounts, selectedRuntimeFileMappingUnproven: 1 } }
  if (malId === CASE.regressionSize) return notPass('over_size_band', 'blocked_by_size')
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
    integrity: { runManifestIssues: [], verdictComputationFailureIds: [500000 + CASE.integrity] },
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
    assert.equal(summary.regressions, 3)
    assert.deepEqual(summary.regressionReasons, { over_size_band: 1, runtime_mapping_unproven: 1, no_seeders: 1 })
    assert.deepEqual(summary.unreachable.byReason, { unmapped: 345, unaired: 1, no_seeders: 1 })
    assert.equal(summary.unchanged.pass, 1)
    assert.equal(summary.unchanged.notPass, 9655 - 2 - 3 - 1 - 2)
    assert.equal(summary.promotions + summary.regressions + summary.unchanged.total + summary.unreachable.total, 10000)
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
    const dead = byMal.get(CASE.regressionDead)
    assert.equal(dead.fullRunChange, 'regression', 'a lost PASS is a regression even when the row is now unreachable')
    assert.equal(dead.currentSource.verdict, 'UNREACHABLE')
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
    assert.deepEqual(result.fullRun.changes, { promotion: 2, regression: 3, unchanged: summary.unchanged.total, unreachable: 347, missing: 0 })
    const lines = formatLedgerHeadline(result)
    assert.match(lines[0], /^PASS 3 \/ reachable 9652 = 0\.03% \(full run: PASS only for current-source certified rows\)/)
    assert.ok(lines.some(line => /2 promoted, 3 regressed/.test(line)))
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
