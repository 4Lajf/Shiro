#!/usr/bin/env node

// Add one strict targeted report to a 10,000-row MAL ledger. The config names
// immutable inputs and new outputs; per-row evidence decides which rows pass.
// A complete report can be NOT READY when some targeted rows remain unproven.
//
// Modes:
//   selection_promotion      promote verified targets; a retained control that fails to
//                            re-verify aborts the whole reconcile.
//   runtime_mapping_refresh  add runtime-mapping proofs to retained rows.
//   full_run                 a strict report over every mapped library entry (9,655). Every
//                            mapped row's status comes from that fresh run. A retained proof
//                            that now fails is a regression with its reason; the old proof
//                            moves into the row's `history`, nothing is dropped. Each row
//                            carries `currentSourceCertified` and `currentSource`, and the
//                            summary counts promotions, regressions (lost_evidence vs
//                            stricter_bar), unchanged, unreachable and now-reachable rows.
//                            A report with run-level integrity issues is refused, and a
//                            full_run ledger is the parent only of another full_run.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { renameWithRetry } from './windows-fs-retry.mjs'
import { parseJsonBytes } from './benchmark-targeted-scope.mjs'
import { FULL_RUN_LEDGER_VERSION, STATE, fullRunLedgerRowVerdict, ledgerRowVerdict, notPassVerdict, unreachableVerdict } from './benchmark-verdict.mjs'

const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const readBytes = file => fs.readFileSync(file)
// parseJsonBytes tolerates the UTF-8 BOM Windows PowerShell 5.1 writes; hashes stay over raw bytes.
const read = file => parseJsonBytes(readBytes(file))
const check = (ok, message) => { if (!ok) throw Error(message) }
const sameIds = (actual, expected) => {
  const wanted = new Set(expected)
  return actual.length === expected.length && wanted.size === expected.length &&
    new Set(actual).size === expected.length && actual.every(id => wanted.has(id))
}

// A strict report may have been scoped before disjoint ledger corrections. Its
// targeted rows must still be byte-for-byte equivalent as JSON, while every
// other row may advance only within the same sealed MAL/identity universe.
export function assertScopedSelectionParent (parent, scopeParent, ids) {
  check(scopeParent?.diagnosticOnly === true && scopeParent.finalResolved === false &&
    Array.isArray(scopeParent.rows) && scopeParent.rows.length === parent.rows.length,
  'invalid scope parent ledger')
  const earlierByMal = new Map(scopeParent.rows.map(row => [row.malId, row]))
  check(earlierByMal.size === parent.rows.length, 'scope parent MAL universe changed')
  for (const row of parent.rows) {
    const earlier = earlierByMal.get(row.malId)
    check(earlier && row.rank === earlier.rank && row.title === earlier.title &&
      row.malType === earlier.malType && row.format === earlier.format &&
      row.anilistId === earlier.anilistId,
    `scope parent MAL universe changed: ${row.malId}`)
  }
  const currentById = new Map(parent.rows.filter(row => row.anilistId != null)
    .map(row => [row.anilistId, row]))
  const earlierById = new Map(scopeParent.rows.filter(row => row.anilistId != null)
    .map(row => [row.anilistId, row]))
  check(currentById.size === earlierById.size, 'scope parent mapped IDs changed')
  for (const id of ids) {
    check(JSON.stringify(currentById.get(id)) === JSON.stringify(earlierById.get(id)),
      `targeted row changed since scoped report: ${id}`)
  }
}

function selectedIdentity (probe) {
  const selection = probe?.productionSelection
  const hash = selection?.selected?.infoHash?.toLowerCase()
  const proof = selection?.selectedFileVerification
  const indexes = proof?.verification?.selectedFileIndexes
  const files = proof?.verification?.selectedFiles
  if (!/^[a-f0-9]{40}$/.test(hash || '') ||
    proof?.manifest?.infoHash?.toLowerCase() !== hash ||
    proof?.verification?.verdict !== 'verified' ||
    !Array.isArray(indexes) || !indexes.length ||
    !Array.isArray(files) || files.length !== indexes.length ||
    new Set(indexes).size !== indexes.length) return null
  const entries = files.map(file => ({ index: file.index, path: file.path, length: file.length }))
  if (entries.some((file, i) => file.index !== indexes[i] ||
    !Number.isSafeInteger(file.index) || typeof file.path !== 'string' || !file.path ||
    !Number.isSafeInteger(file.length) || file.length <= 0)) return null
  return { hash, files: entries }
}

export function mappingSelectionContinuity (priorProbe, currentProbe) {
  const prior = selectedIdentity(priorProbe)
  const current = selectedIdentity(currentProbe)
  if (!prior) return { ok: false, reason: 'prior_selected_file_identity_unproven' }
  if (!current) return { ok: false, reason: 'current_selected_file_identity_unproven' }
  if (prior.hash !== current.hash) return { ok: false, reason: 'selected_hash_changed' }
  if (JSON.stringify(prior.files) !== JSON.stringify(current.files))
    return { ok: false, reason: 'selected_file_or_index_changed' }
  return { ok: true, hash: prior.hash, files: prior.files }
}

function reportProbePath (config, report, id) {
  const name = `probe-${id}.json`
  const dir = path.dirname(config.report)
  const candidates = [config.reportProbeDir, dir]
  if (typeof report.corpus === 'string' && path.basename(report.corpus) === report.corpus)
    candidates.push(path.join(dir, report.corpus))
  const matches = candidates.filter(Boolean).map(candidate => path.join(candidate, name)).filter(fs.existsSync)
  if (matches.length === 0) return null
  const digests = new Set(matches.map(file => sha(readBytes(file))))
  return digests.size === 1 ? matches[0] : null
}

const reportIndexCache = new Map()
function sealedPriorReport (config, row) {
  const expected = row.independent?.reportSha256
  if (!/^[a-f0-9]{64}$/.test(expected || '')) return null
  const direct = row.independent?.runtimeMappingProof?.reportPath
  if (direct && fs.existsSync(direct) && sha(readBytes(direct)) === expected)
    return { path: direct, report: read(direct) }
  const root = path.dirname(config.parentLedger)
  if (!reportIndexCache.has(root)) {
    const candidates = []
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('report.json')) candidates.push(path.join(root, entry.name))
      if (entry.isDirectory() && /^(saved-|selected-|independent-)/.test(entry.name)) {
        for (const child of fs.readdirSync(path.join(root, entry.name), { withFileTypes: true })) {
          if (child.isFile() && child.name.endsWith('report.json')) candidates.push(path.join(root, entry.name, child.name))
        }
      }
    }
    const index = new Map()
    for (const file of candidates) {
      const digest = sha(readBytes(file))
      if (!index.has(digest)) index.set(digest, [])
      index.get(digest).push(file)
    }
    reportIndexCache.set(root, index)
  }
  const matches = reportIndexCache.get(root).get(expected) || []
  return matches.length === 1 ? { path: matches[0], report: read(matches[0]) } : null
}

export function sealedPriorProbe (config, row) {
  const prior = sealedPriorReport(config, row)
  if (!prior || prior.report.rows?.find(item => item.id === row.anilistId)?.independentVerdict !== 'verified') return null
  const pathFromReport = reportProbePath({ report: prior.path }, prior.report, row.anilistId)
  if (pathFromReport) return { path: pathFromReport, reportSha256: row.independent.reportSha256 }
  const baselinePath = row.baseline?.probePath
  if (baselinePath && fs.existsSync(baselinePath) &&
    path.basename(path.dirname(baselinePath)) === prior.report.corpus &&
    sha(readBytes(baselinePath)) === row.baseline.probeSha256)
    return { path: baselinePath, reportSha256: row.independent.reportSha256 }
  return null
}

const REPORT_STATES = new Set([STATE.PASS, STATE.NOT_PASS, STATE.UNREACHABLE])
// Top-level evidence that described an earlier run. A full run moves it into the row's
// history; the row's live fields then describe only the fresh run.
const SUPERSEDED_EVIDENCE_FIELDS = Object.freeze(['independent', 'runtimeMappingProof', 'latestStrictCheck',
  'latestFaultyReplay', 'latestMappingCheck', 'dispute', 'mappingDispute', 'currentSourceRegression',
  'fullRunRegression', 'fullRunChange', 'fullRunPreviousVerdict'])

/**
 * One full_run row verdict from the fresh report row. PASS needs the per-row evidence a
 * promotion needs (freshStatus verified, so no integrity issue on the row, plus runtime
 * mapping); a report PASS without it is NOT PASS. Unreachable is accepted only for reasons a
 * fresh strict report can prove: a library exclusion (unaired, cancelled, music) on a row the
 * report itself excluded, or no seeders on a non-excluded row with no integrity issue. A
 * report that calls a row it did not exclude unaired/cancelled/music contradicts itself, so
 * that row stays in the denominator as NOT PASS integrity_issue.
 *
 * A report NOT PASS keeps the report's own reason. The report computed it from the same
 * per-row integrity lists (reportRowVerdict takes them as `issues`), and several of those
 * lists are outcomes, not replay failures: unprovenSourceFailureIds is source_timeout,
 * unprovenMetadataFailureIds is metadata_unavailable, selectedOperationalFinalityUnprovenIds
 * is seeders_unmeasured. Relabelling such a row integrity_issue would misfile a lost proof's
 * regression reason and drop the source_timeout group from the headline. integrity_issue is
 * kept for a report PASS or UNREACHABLE that the row's own evidence does not support; the
 * row's integrity lists stay on currentSource.integrityIssues either way.
 */
export function fullRunRowVerdict (result, status, integrityIssues) {
  check(REPORT_STATES.has(result?.verdict), `report row without a binary verdict: ${result?.id}`)
  const runtimeMappingVerified = status === 'verified' && !result.counts?.selectedRuntimeFileMappingUnproven
  // freshStatus 'verified' requires certifiedSelections === 1, which the report turns into
  // PASS. Anything else is a report whose rows contradict their own counts.
  check(status !== 'verified' || result.verdict === STATE.PASS, `report verdict contradicts its counts: ${result.id}`)
  if (runtimeMappingVerified) return { certified: true, runtimeMappingVerified, verdict: { state: STATE.PASS, reason: null, group: null } }
  const reason = result.verdictReason || null
  let verdict
  if (status === 'excluded' && result.verdict === STATE.UNREACHABLE && ['unaired', 'cancelled', 'music'].includes(reason)) {
    verdict = unreachableVerdict(reason)
  } else if (result.verdict === STATE.UNREACHABLE && reason === 'no_seeders' && status !== 'excluded' && !integrityIssues.length) {
    verdict = unreachableVerdict(reason)
  } else if (status === 'verified') {
    verdict = notPassVerdict('runtime_mapping_unproven')
  } else if (result.verdict !== STATE.NOT_PASS) {
    verdict = notPassVerdict('integrity_issue', [reason].filter(Boolean))
  } else {
    verdict = notPassVerdict(reason || 'no_pick')
  }
  return { certified: false, runtimeMappingVerified, verdict: { state: verdict.state, reason: verdict.reason, group: verdict.group } }
}

function fullRunLedger ({ parent, parentBytes, report, reportSha256, librarySha256, idsSha256, byId, libraryById, freshStatus, integrityIssuesForRow }) {
  const summary = {
    total: parent.rows.length,
    mapped: 0,
    currentSourceCertified: 0,
    promotions: 0,
    regressions: 0,
    unchanged: { total: 0, pass: 0, notPass: 0 },
    unreachable: { total: 0, byReason: {} },
    nowReachable: { total: 0, byPreviousReason: {}, ids: [] },
    regressionReasons: {},
    regressionKinds: { lost_evidence: 0, stricter_bar: 0 },
    promotionIds: [],
    regressionIds: []
  }
  const bump = (counts, key) => { counts[key] = (counts[key] || 0) + 1 }
  // The parent row's own verdict, under the rules of the ledger it came from: a later full
  // run over a full_run ledger compares against that run's current-source verdicts.
  const parentIsFullRun = parent.version === FULL_RUN_LEDGER_VERSION
  const previousVerdictOf = row => parentIsFullRun
    ? fullRunLedgerRowVerdict(row) : ledgerRowVerdict(row, libraryById.get(row.anilistId) || null)
  const rows = parent.rows.map(row => {
    if (row.anilistId == null) {
      summary.unreachable.total++
      bump(summary.unreachable.byReason, 'unmapped')
      return { ...row, currentSourceCertified: false, currentSource: null, fullRunChange: 'unreachable' }
    }
    summary.mapped++
    const result = byId.get(row.anilistId)
    check(result, `report row missing: ${row.anilistId}`)
    const integrityIssues = integrityIssuesForRow(report.integrity, result.id)
    const status = freshStatus(result, integrityIssues)
    const { certified, runtimeMappingVerified, verdict } = fullRunRowVerdict(result, status, integrityIssues)
    const wasVerified = row.status === 'verified_retained_evidence'
    const previousVerdict = previousVerdictOf(row)
    const currentSource = {
      reportSha256, manifestFingerprint: report.run.manifestFingerprint, generatedAt: report.generatedAt,
      wholeCatalogReady: report.strictReady, freshStatus: status, certified, runtimeMappingVerified,
      verdict: verdict.state, verdictReason: verdict.reason, verdictGroup: verdict.group,
      reportVerdict: result.verdict, reportVerdictReason: result.verdictReason ?? null,
      counts: result.counts, issues: result.issues, integrityIssues
    }
    // Nothing is dropped: the whole previous row (its proofs included) becomes a history entry.
    const { history: earlierHistory, ...previous } = row
    const next = Object.fromEntries(Object.entries(previous).filter(([key]) => !SUPERSEDED_EVIDENCE_FIELDS.includes(key)))
    next.currentSourceCertified = certified
    next.currentSource = currentSource
    next.fullRunPreviousVerdict = { state: previousVerdict.state, reason: previousVerdict.reason ?? null }
    next.history = [...(Array.isArray(earlierHistory) ? earlierHistory : []),
      { supersededByReportSha256: reportSha256, supersededAt: report.generatedAt ?? null, previous }]
    if (certified) {
      next.status = 'verified_retained_evidence'
      next.queue = 'preserve_verified'
      next.reasons = []
      next.independent = { verdict: 'verified', counts: result.counts, reportSha256,
        manifestFingerprint: report.run.manifestFingerprint, evidenceScope: 'full_run_current_source_episode_one' }
      next.runtimeMappingProof = { reportSha256, manifestFingerprint: report.run.manifestFingerprint,
        generatedAt: report.generatedAt, runtimeMappingVerified: true, evidenceScope: 'full_run_current_source' }
      summary.currentSourceCertified++
      if (wasVerified) {
        next.fullRunChange = 'unchanged'
        summary.unchanged.total++
        summary.unchanged.pass++
      } else {
        next.fullRunChange = 'promotion'
        summary.promotions++
        summary.promotionIds.push(row.anilistId)
      }
      return next
    }
    next.status = status === 'excluded' || status === 'no_selection' ? status : 'unproven'
    next.queue = next.status === 'excluded'
      ? (row.status === 'excluded' ? row.queue : 'excluded_policy_review')
      : 'faulty_match_verification'
    next.reasons = verdict.reason ? [verdict.reason] : []
    if (wasVerified) {
      // The old proof stays in history; the row now says why the fresh run did not repeat it.
      // A retained proof that never had a runtime-mapping proof, and fails now only for want
      // of one, lost nothing it had: it is filed as stricter_bar, apart from lost_evidence.
      const previousRuntimeMappingVerified = row.runtimeMappingProof?.runtimeMappingVerified === true
      const kind = verdict.reason === 'runtime_mapping_unproven' && !previousRuntimeMappingVerified
        ? 'stricter_bar' : 'lost_evidence'
      next.fullRunChange = 'regression'
      next.fullRunRegression = { reason: verdict.reason, kind, verdict: verdict.state, verdictGroup: verdict.group,
        previousStatus: row.status, previousQueue: row.queue, previousRuntimeMappingVerified,
        previousIndependentReportSha256: row.independent?.reportSha256 ?? null,
        previousEvidenceScope: row.independent?.evidenceScope ?? null, reportSha256 }
      summary.regressions++
      summary.regressionIds.push(row.anilistId)
      bump(summary.regressionReasons, verdict.reason || 'unknown')
      summary.regressionKinds[kind]++
    } else if (verdict.state === STATE.UNREACHABLE) {
      next.fullRunChange = 'unreachable'
      summary.unreachable.total++
      bump(summary.unreachable.byReason, verdict.reason)
    } else if (previousVerdict.state === STATE.UNREACHABLE) {
      // Unreachable before (an exclusion, a no-seeders verdict of an earlier full run), NOT
      // PASS now: the row joined the denominator, which is a change, not 'unchanged'.
      next.fullRunChange = 'now_reachable'
      summary.nowReachable.total++
      bump(summary.nowReachable.byPreviousReason, previousVerdict.reason || 'unknown')
      summary.nowReachable.ids.push(row.anilistId)
    } else {
      next.fullRunChange = 'unchanged'
      summary.unchanged.total++
      summary.unchanged.notPass++
    }
    return next
  })
  check(summary.promotions + summary.regressions + summary.unchanged.total + summary.unreachable.total +
    summary.nowReachable.total === rows.length,
    'full_run categories do not cover every row')
  summary.statuses = rows.reduce((counts, row) => { bump(counts, row.status); return counts }, {})
  summary.wholeCatalogReady = report.strictReady
  // Certified means every row the run could reach passed on current source.
  const reachableMapped = rows.filter(row => row.currentSource && row.currentSource.verdict !== STATE.UNREACHABLE).length
  summary.fullCatalogCertified = report.strictReady === true && summary.currentSourceCertified === reachableMapped
  summary.limitation = 'currentSourceCertified marks rows this run certified on current source (episode one: selected file, live availability, runtime mapping). Earlier proofs the run did not repeat are kept in history and are not PASS.'
  const ledger = { version: FULL_RUN_LEDGER_VERSION, diagnosticOnly: true, finalResolved: false,
    parentLedgerSha256: sha(parentBytes), reportSha256, librarySha256, idsSha256, summary, rows }
  return { ledger, summary }
}

export async function reconcileTargetedLedger (config) {
  const mode = config?.mode || 'selection_promotion'
  check(['selection_promotion', 'runtime_mapping_refresh', 'full_run'].includes(mode), 'invalid reconciliation mode')
  const required = ['parentLedger', 'report', 'library', 'ids', 'scope', 'sourceReady', 'output', 'summaryOutput']
  for (const key of required) check(typeof config?.[key] === 'string' && config[key], `missing ${key}`)
  // A full run re-measures every mapped row against one report: no earlier scope parent,
  // no promotion subset and no queue filter can narrow or re-route it.
  if (mode === 'full_run') check(config.scopeParentLedger == null && config.promotionIds == null &&
    config.allowedQueues == null, 'full_run takes no scope parent, promotion IDs or allowed queues')
  const parentBytes = readBytes(config.parentLedger)
  const parent = parseJsonBytes(parentBytes)
  const reportBytes = readBytes(config.report)
  const report = parseJsonBytes(reportBytes)
  const libraryBytes = readBytes(config.library)
  const library = parseJsonBytes(libraryBytes)
  const idsBytes = readBytes(config.ids)
  const ids = parseJsonBytes(idsBytes)
  const scope = read(config.scope)
  const scopeParent = config.scopeParentLedger
    ? read(config.scopeParentLedger) : parent
  const scopeParentBytes = scopeParent === parent ? parentBytes : readBytes(config.scopeParentLedger)
  const ready = read(config.sourceReady)
  const { freshStatus, integrityIssuesForRow } = await import(pathToFileURL(path.join(ready.workspace, 'scripts/tv-remediation-ledger-finalize.mjs')).href)
  const { targetedScopeIssues } = await import(pathToFileURL(path.join(ready.workspace, 'scripts/benchmark-targeted-scope.mjs')).href)

  check(parent.diagnosticOnly === true && parent.finalResolved === false, 'invalid parent ledger')
  // A full_run ledger's PASS means certified by that run on current source; a targeted
  // reconcile would rewrite its version and silently judge it by the historical rules again.
  check(mode === 'full_run' || parent.version !== FULL_RUN_LEDGER_VERSION,
    `${mode} cannot take a full_run ledger (${FULL_RUN_LEDGER_VERSION}) as parent; only another full_run can`)
  check(Array.isArray(parent.rows) && parent.rows.length === 10000 &&
    new Set(parent.rows.map(row => row.malId)).size === 10000, 'invalid MAL ledger')
  check(Array.isArray(library.malRanking?.sourceRows) &&
    library.malRanking.sourceRows.length === 10000 &&
    Array.isArray(library.entries) && library.entries.length === 9655, 'invalid sealed library universe')
  const sourceByMal = new Map(library.malRanking.sourceRows.map(row => [row.malId, row]))
  const mappedByMal = new Map(library.entries.map(row => [row.idMal, row]))
  check(sourceByMal.size === 10000 && mappedByMal.size === library.entries.length, 'duplicate sealed library IDs')
  for (const row of parent.rows) {
    const source = sourceByMal.get(row.malId)
    const mapped = mappedByMal.get(row.malId)
    check(source && row.rank === source.rank && row.title === source.title &&
      row.malType === source.type && row.anilistId === (mapped?.id ?? null) &&
      row.format === (mapped?.format ?? null), `parent universe mismatch: ${row.malId}`)
  }
  check(Array.isArray(ids) && ids.length > 0 &&
    ids.every(id => Number.isSafeInteger(id) && id > 0) && new Set(ids).size === ids.length, 'invalid target IDs')
  if (mode === 'full_run') check(sameIds(ids, library.entries.map(row => row.id)), 'full_run scope must be every mapped library entry')
  const promotionIds = mode === 'selection_promotion' ? (config.promotionIds || ids) : ids
  check(Array.isArray(promotionIds) && promotionIds.length > 0 &&
    new Set(promotionIds).size === promotionIds.length &&
    promotionIds.every(id => ids.includes(id)), 'invalid promotion IDs')
  const promotions = new Set(promotionIds)
  if (config.scopeParentLedger && mode === 'selection_promotion')
    assertScopedSelectionParent(parent, scopeParent, ids)
  check(scope.parentLedgerSha256 === sha(scopeParentBytes) && sameIds(scope.ids, ids), 'scope/parent changed')
  check(!scope.frozenSourceHead || scope.frozenSourceHead === ready.gitHead, 'frozen source changed')
  if (config.scopeParentLedger && mode === 'selection_promotion') {
    check(scope.librarySha256 === sha(libraryBytes), 'scoped report library hash changed')
    check(/^[a-f0-9]{64}$/.test(scope.frozenSourceFilesSha256 || '') &&
      scope.frozenSourceFilesSha256 === sha(readBytes(path.join(path.dirname(config.sourceReady), 'source-files.json'))),
    'scoped report frozen source files changed')
    check(typeof scope.frozenSourceHead === 'string' && scope.frozenSourceHead === ready.gitHead,
      'scoped report frozen source head changed')
  }
  check(report.schemaVersion === 12 && typeof report.strictReady === 'boolean' &&
    report.run?.requireCurrentSource === true && report.run?.allowStaleSource === false &&
    report.run?.benchmarkRunLockPresent === false, 'report not strict and complete')
  if (mode === 'full_run') check(report.run?.requireMalUniverse === true, 'full_run report must require the MAL universe')
  check(report.library?.sha256 === sha(libraryBytes) &&
    targetedScopeIssues(report.run?.targetedScope, {
      library, librarySha256: sha(libraryBytes), ids, idsFileSha256: sha(idsBytes)
    }).length === 0, 'invalid targeted report scope')
  check(Array.isArray(report.rows) && sameIds(report.rows.map(row => row.id), ids), 'report coverage')
  const mapped = new Map(library.entries.map(row => [row.id, row.idMal]))
  const prior = new Map(parent.rows.map(row => [row.anilistId, row]))
  const allowedQueues = config.allowedQueues || ['faulty_match_verification']
  if (mode === 'selection_promotion') check(Array.isArray(allowedQueues) && allowedQueues.length > 0 &&
    allowedQueues.every(queue => ['faulty_match_verification', 'preserve_saved_pass'].includes(queue)), 'invalid allowed queues')
  const scopePrior = new Map(scopeParent.rows.map(row => [row.anilistId, row]))
  for (const id of ids) {
    const row = prior.get(id)
    check(row?.malId === mapped.get(id), `scope mapping mismatch: ${id}`)
    if (mode === 'selection_promotion') {
      if (promotions.has(id)) check(allowedQueues.includes(row.queue) &&
        row.status !== 'verified_retained_evidence', `scope includes preserved pass: ${id}`)
      else check(row.status === 'verified_retained_evidence' && row.queue === 'preserve_verified',
        `invalid retained control: ${id}`)
    }
    else if (mode === 'runtime_mapping_refresh') {
      const earlier = scopePrior.get(id)
      check(row.status === 'verified_retained_evidence' && row.queue === 'preserve_verified' &&
        earlier?.status === row.status && earlier?.independent?.reportSha256 === row.independent?.reportSha256 &&
        (row.latestStrictCheck?.runtimeMappingVerified === false ||
          row.independent?.counts?.selectedRuntimeFileMappingUnproven > 0) &&
        !row.runtimeMappingProof?.runtimeMappingVerified,
      `scope includes mapped or changed preserved row: ${id}`)
    }
  }

  const reportSha256 = sha(reportBytes)
  const byId = new Map(report.rows.map(row => [row.id, row]))
  if (mode === 'full_run') {
    // An integrity entry that names no row (a malformed probe file, a run-manifest or
    // relations-artifact issue, a missing integrity block) lands on every row and would
    // demote every retained proof at once. That is a fault of the run, not of the rows.
    const runLevelIntegrity = integrityIssuesForRow(report.integrity, 0)
    check(!runLevelIntegrity.length, `full_run report has run-level integrity issues (${runLevelIntegrity.join(', ')}); ` +
      'fix the run and regenerate the strict report instead of filing them against every row')
    return fullRunLedger({ parent, parentBytes, report, reportSha256, librarySha256: sha(libraryBytes),
      idsSha256: sha(idsBytes), byId, libraryById: new Map(library.entries.map(entry => [entry.id, entry])),
      freshStatus, integrityIssuesForRow })
  }
  let promoted = 0; let mappingProven = 0; let fileVerifiedButMappingUnproven = 0; let refreshed = 0
  let controlsVerified = 0
  const selectionContinuityRejected = []
  const rows = parent.rows.map(row => {
    const result = byId.get(row.anilistId)
    if (!result) return row
    const status = freshStatus(result, integrityIssuesForRow(report.integrity, result.id))
    const runtimeMappingVerified = status === 'verified' && !result.counts?.selectedRuntimeFileMappingUnproven
    if (mode === 'selection_promotion' && !promotions.has(result.id)) {
      check(runtimeMappingVerified, `retained control regressed: ${result.id}`)
      controlsVerified++
      return row
    }
    if (mode === 'runtime_mapping_refresh') {
      if (!runtimeMappingVerified) return row
      const prior = sealedPriorProbe(config, row)
      const currentPath = reportProbePath(config, report, result.id)
      let continuity = { ok: false, reason: 'sealed_probe_missing' }
      if (prior && currentPath) continuity = mappingSelectionContinuity(read(prior.path), read(currentPath))
      if (!continuity.ok) {
        selectionContinuityRejected.push({ id: result.id, malId: row.malId, reason: continuity.reason })
        return row
      }
      refreshed++
      return { ...row, latestStrictCheck: {
        reportSha256, manifestFingerprint: report.run.manifestFingerprint,
        generatedAt: report.generatedAt, verdict: status, counts: result.counts, issues: result.issues,
        runtimeMappingVerified: true, wholeCohortReady: report.strictReady, sourceValidatedAtReportTime: true
      }, runtimeMappingProof: { reportSha256, manifestFingerprint: report.run.manifestFingerprint,
        generatedAt: report.generatedAt, runtimeMappingVerified: true,
        evidenceScope: 'sealed_targeted_runtime_mapping_refresh' } }
    }
    const next = { ...row, latestStrictCheck: {
      reportSha256, manifestFingerprint: report.run.manifestFingerprint,
      generatedAt: report.generatedAt, verdict: status, counts: result.counts, issues: result.issues,
      runtimeMappingVerified, wholeCohortReady: report.strictReady, sourceValidatedAtReportTime: true
    } }
    if (status === 'verified' && !runtimeMappingVerified) fileVerifiedButMappingUnproven++
    if (status === 'verified' && runtimeMappingVerified) {
      promoted++
      if (runtimeMappingVerified) mappingProven++
      next.status = 'verified_retained_evidence'
      next.queue = 'preserve_verified'
      next.reasons = []
      next.independent = { verdict: 'verified', counts: result.counts, reportSha256,
        manifestFingerprint: report.run.manifestFingerprint, evidenceScope: 'sealed_targeted_episode_one' }
    }
    return next
  })
  const statuses = rows.reduce((counts, row) => {
    counts[row.status] = (counts[row.status] || 0) + 1
    return counts
  }, {})
  const summary = { total: rows.length, addedVerifiedSelections: promoted,
    addedSelectionsWithRuntimeMapping: mappingProven,
    targetedRuntimeMappingUnproven: fileVerifiedButMappingUnproven,
    targetedUnproven: promotionIds.length - promoted, controlsVerified, statuses,
    fullCatalogCertified: false,
    limitation: 'Verified selections are retained point-in-time evidence. Runtime mapping is an additional gate; the targeted cohort and full catalog are not fully certified.' }
  if (mode === 'runtime_mapping_refresh') {
    summary.addedRuntimeMappingProofs = refreshed
    summary.targetedRuntimeMappingUnproven = ids.length - refreshed
    summary.targetedUnproven = ids.length - refreshed
    summary.selectionContinuityRejected = selectionContinuityRejected
  }
  const ledger = { version: mode === 'runtime_mapping_refresh'
    ? 'full-mal-runtime-mapping-refresh-v1' : 'full-mal-targeted-reconciliation-v1', diagnosticOnly: true,
    finalResolved: false, parentLedgerSha256: sha(parentBytes), reportSha256, summary, rows }
  return { ledger, summary }
}

function writeNewJson (file, value) {
  check(!fs.existsSync(file), `output already exists: ${file}`)
  const temp = `${file}.tmp-${process.pid}`
  try {
    fs.writeFileSync(temp, JSON.stringify(value, null, 2), { flag: 'wx' })
    renameWithRetry(fs.renameSync.bind(fs), temp, file)
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const configFile = process.argv[2]
  check(configFile && process.argv.length === 3, 'usage: node benchmark-targeted-ledger-reconcile.mjs CONFIG.json')
  const config = read(configFile)
  const result = await reconcileTargetedLedger(config)
  check(config.output !== config.summaryOutput && !fs.existsSync(config.output) &&
    !fs.existsSync(config.summaryOutput), 'outputs must be distinct new paths')
  writeNewJson(config.output, result.ledger)
  writeNewJson(config.summaryOutput, result.summary)
  process.stdout.write(JSON.stringify(result.summary, null, 2) + '\n')
}
