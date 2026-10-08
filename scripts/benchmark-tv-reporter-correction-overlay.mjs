/** Preserve published historical reports and attach only independently replayed reporter deltas. */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const assert = (condition, message) => { if (!condition) throw new Error(message) }

export function overlayTvReporterCorrections (reportPath, deltaDirectories, outputPath) {
  assert(!fs.existsSync(outputPath), 'correction_overlay_output_exists')
  const sourceBytes = fs.readFileSync(reportPath), report = JSON.parse(sourceBytes)
  assert(report.version === 'tv-independent-continuation-report-v1', 'correction_overlay_report_version')
  const rows = new Map(report.rows.map(row => [row.id, structuredClone(row)]))
  const seenIds = new Set(), corrections = []
  const totals = { ...report.totals }
  for (const directory of deltaDirectories) {
    const receiptBytes = fs.readFileSync(path.join(directory, 'delta-receipt.json'))
    const receipt = JSON.parse(receiptBytes)
    const segment = report.segments.find(row => path.resolve(row.report) === path.resolve(receipt.originalReport))
    assert(segment && segment.reportSha256 === receipt.originalReportSha256, 'correction_original_report_binding')
    const originalBytes = fs.readFileSync(receipt.originalReport)
    assert(sha(originalBytes) === receipt.originalReportSha256, 'correction_original_report_digest')
    const oldReporter = fs.readFileSync(receipt.originalReporter)
    assert(sha(oldReporter) === receipt.originalReporterSha256, 'correction_original_reporter_digest')
    let expectedReporter = oldReporter.toString()
    const edits = receipt.corrections || [{ before: receipt.before, after: receipt.after }]
    const nl = /summary\.counts\.selectedOperationalFinalityUnproven\+\+(\r?\n)/.exec(expectedReporter)?.[1]
    const allowed = [
      { before: '} else if (retryableMetadataOutcome(attempt.status, attempt.reason)) {',
        after: "} else if (['candidate_direct_http', 'animetosho_exact_infohash_lookup', 'animetosho_exact_infohash_metadata'].includes(attempt.method) && retryableMetadataOutcome(attempt.status, attempt.reason)) {" },
      { before: '  const metadataProofRetryable = selectedMetadataFailureIsTransient(fileRecord)',
        after: `  let operationalFinalityVerified = true${nl}  const metadataProofRetryable = selectedMetadataFailureIsTransient(fileRecord)` },
      { before: `    summary.counts.selectedOperationalFinalityUnproven++${nl}    continue`,
        after: `    summary.counts.selectedOperationalFinalityUnproven++${nl}    operationalFinalityVerified = false` },
      { before: `    summary.counts.certifiedSelections++${nl}    summary.byRank[band].certified++`,
        after: `    if (operationalFinalityVerified) {${nl}      summary.counts.certifiedSelections++${nl}      summary.byRank[band].certified++${nl}    }` }
    ]
    assert(Array.isArray(edits) && [1, 4].includes(edits.length) &&
      JSON.stringify(edits) === JSON.stringify(allowed.slice(0, edits.length)), 'correction_edit_not_allowlisted')
    for (const edit of edits) {
      assert(typeof edit.before === 'string' && edit.before.length && typeof edit.after === 'string' &&
        expectedReporter.split(edit.before).length === 2, 'correction_edit_not_unique')
      expectedReporter = expectedReporter.replace(edit.before, edit.after)
    }
    assert(sha(expectedReporter) === receipt.correctedReporterSha256 &&
      sha(fs.readFileSync(path.join(directory, 'reporter.mjs'))) === receipt.correctedReporterSha256, 'correction_reporter_delta_digest')
    const deltaBytes = fs.readFileSync(path.join(directory, 'report.json')), delta = JSON.parse(deltaBytes)
    const original = JSON.parse(originalBytes)
    assert(delta.run.manifestFingerprint === segment.manifestFingerprint && delta.library.sha256 === original.library.sha256 &&
      delta.cohort.format === 'TV' && delta.counts.total === receipt.ids.length && delta.rows.length === receipt.ids.length &&
      new Set(delta.rows.map(row => row.id)).size === receipt.ids.length && delta.rows.every(row => receipt.ids.includes(row.id)),
    'correction_report_scope_mismatch')
    const changed = []
    for (const next of delta.rows) {
      assert(!seenIds.has(next.id), `overlapping_reporter_correction:${next.id}`)
      seenIds.add(next.id)
      const before = rows.get(next.id)
      assert(before && before.segment === segment.name && sha(fs.readFileSync(before.file)) === before.sha256, `correction_checkpoint_binding:${next.id}`)
      const counts = {}
      for (const key of new Set([...Object.keys(before.counts), ...Object.keys(next.counts)])) {
        const change = (next.counts[key] || 0) - (before.counts[key] || 0)
        if (change) { counts[key] = change; totals[key] = (totals[key] || 0) + change }
      }
      rows.set(next.id, { ...before, ...next, reporterCorrection: path.resolve(directory) })
      changed.push({ id: next.id, before: { counts: before.counts, issues: before.issues, independentVerdict: before.independentVerdict },
        after: { counts: next.counts, issues: next.issues, independentVerdict: next.independentVerdict }, countChanges: counts })
    }
    corrections.push({ directory: path.resolve(directory), receiptSha256: sha(receiptBytes), reportSha256: sha(deltaBytes),
      reporterSha256: receipt.correctedReporterSha256, scope: receipt.scope, changed })
  }
  const effectiveRows = [...rows.values()]
  const measuredAvailability = effectiveRows.reduce((sum, row) => sum + (row.counts.selectedAvailabilityVerified ??
    (row.counts.selected || 0) - (row.counts.selectedOperationalFinalityUnproven || 0)), 0)
  totals.selectedAvailabilityVerified = measuredAvailability
  const result = { ...report, reporterCorrections: {
    version: 'tv-independent-reporter-correction-overlay-v1', baseReport: path.resolve(reportPath), baseReportSha256: sha(sourceBytes),
    scope: 'The original published segment reports remain unchanged. Effective rows and totals incorporate only these bounded independent replays with frozen producer modules.',
    corrections, effectiveTotals: totals, effectiveStages: { ...report.stages,
      fileVerifiedIndependent: totals.selectedFileManifestVerified, measuredAvailabilityIndependent: measuredAvailability,
      deliveryVerifiedIndependent: totals.certifiedSelections }, effectiveRows
  } }
  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true })
  fs.writeFileSync(outputPath, JSON.stringify(result, null, 2), { flag: 'wx' })
  return result.reporterCorrections
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  assert(args.length >= 6 && args[0] === '--report' && args[2] === '--out' && args[4] === '--delta',
    'Usage: --report <combined.json> --out <new report.json> --delta <delta-directory> [more delta-directories]')
  const result = overlayTvReporterCorrections(args[1], args.slice(5), args[3])
  console.log(JSON.stringify({ effectiveTotals: result.effectiveTotals, effectiveStages: result.effectiveStages,
    correctedIds: result.corrections.flatMap(row => row.changed.map(change => change.id)) }, null, 2))
}
