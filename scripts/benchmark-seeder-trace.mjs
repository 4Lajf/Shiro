import { PUBLIC_SCRAPE_VERSION, validateSeederScrapeReceipt } from '../common/modules/seasonal/grab/seederScrape.js'

/** Bind the initial picker's raw scrape receipts to its independently captured HTTP ledger. */
export async function validateBenchmarkSeederTrace (trace, receipts, profileVersion) {
  const issues = []
  const requests = (trace?.requests || []).filter(row => row?.runtimeInput?.kind === 'seeder_scrape')
  if (!['all_content_verified_selection_v4', 'all_content_verified_selection_v5', 'all_content_verified_selection_v6', 'all_content_verified_selection_v7', 'all_content_verified_selection_v8', 'all_content_verified_selection_v9', 'all_content_verified_selection_v10', 'all_content_verified_selection_v11', 'all_content_verified_selection_v12', 'all_content_verified_selection_v13', 'all_content_verified_selection_v14', 'all_content_verified_selection_v15', 'all_content_verified_selection_v16', 'all_content_verified_selection_v17', 'all_content_verified_selection_v18', 'all_content_verified_selection_v23', 'all_content_verified_selection_v24', 'all_content_verified_selection_v28', 'all_content_verified_selection_v30', 'all_content_verified_selection_v34', 'all_content_verified_selection_v43', 'all_content_verified_selection_v44', 'all_content_verified_selection_v46', 'all_content_verified_selection_v35', 'all_content_verified_selection_v47', 'all_content_verified_selection_v41', 'all_content_verified_selection_v52', 'all_content_verified_selection_v37', 'all_content_verified_selection_v59', 'all_content_verified_selection_v40', 'all_content_verified_selection_v49', 'all_content_verified_selection_v60', 'all_content_verified_selection_v36', 'all_content_verified_selection_v50', 'all_content_verified_selection_v62', 'all_content_verified_selection_v42', 'all_content_verified_selection_v54', 'all_content_verified_selection_v48', 'all_content_verified_selection_v61', 'all_content_verified_selection_v63', 'all_content_verified_selection_v38', 'all_content_verified_selection_v53', 'all_content_verified_selection_v64', 'all_content_verified_selection_v65', 'all_content_verified_selection_v66', 'all_content_verified_selection_v67', 'all_content_verified_selection_v69', 'all_content_verified_selection_v68', 'all_content_verified_selection_v73', 'all_content_verified_selection_v74', 'all_content_verified_selection_v75', 'all_content_verified_selection_v76', 'all_content_verified_selection_v77', 'all_content_verified_selection_v80', 'all_content_verified_selection_v78', 'all_content_verified_selection_v79', 'all_content_verified_selection_v81', 'all_content_verified_selection_v85', 'all_content_verified_selection_v86', 'all_content_verified_selection_v83', 'all_content_verified_selection_v92', 'all_content_verified_selection_v84', 'all_content_verified_selection_v91', 'all_content_verified_selection_v90', 'all_content_verified_selection_v82', 'all_content_verified_selection_v89', 'all_content_verified_selection_v87', 'all_content_verified_selection_v93', 'all_content_verified_selection_v94', 'all_content_verified_selection_v95', 'all_content_verified_selection_v96', 'all_content_verified_selection_v97', 'all_content_verified_selection_v98'].includes(profileVersion)) {
    return requests.length || receipts?.length ? ['seeder_trace_unsupported_profile'] : []
  }
  if (!Array.isArray(receipts)) return ['seeder_trace_receipts_invalid']
  // v11 (answer-driven): one logical request may carry several attempts (scripts/strict-transport-v11.mjs).
  const served = trace?.version === 'strict-autograb-transport-v11'
  const attemptCountValid = row => served
    ? Number.isSafeInteger(row?.attemptCount) && row.attemptCount >= 1 && row.attempts?.length === row.attemptCount
    : row?.attemptCount === 1 && row?.attempts?.length === 1
  const runStart = Date.parse(trace?.startedAt)
  const runEnd = Date.parse(trace?.endedAt)
  let cursor = 0
  let previousReceiptEnd = -Infinity
  for (const receipt of receipts) {
    const validated = await validateSeederScrapeReceipt(receipt, receipt?.hashes)
    if (!validated.ok) { issues.push(`seeder_trace_${validated.reason}`); continue }
    const receiptStart = Date.parse(receipt.startedAt)
    const receiptEnd = Date.parse(receipt.finishedAt)
    if (!Number.isFinite(runStart) || !Number.isFinite(runEnd) || receiptStart < runStart || receiptEnd > runEnd) issues.push('seeder_trace_receipt_outside_run')
    if (receiptStart < previousReceiptEnd) issues.push('seeder_trace_receipt_order')
    previousReceiptEnd = Date.parse(receipt.finishedAt)
    // v24's public-tracker receipt (seeder-scrape-v5) is built from out-of-run served answers (`transport.outOfRun`), one per
    // tracker and hash, which the re-execution (R6) serves back from the store; it has no cascade HTTP batches to bind here.
    if (receipt.version === PUBLIC_SCRAPE_VERSION) {
      if (!['all_content_verified_selection_v24', 'all_content_verified_selection_v28', 'all_content_verified_selection_v30', 'all_content_verified_selection_v34', 'all_content_verified_selection_v43', 'all_content_verified_selection_v44', 'all_content_verified_selection_v46', 'all_content_verified_selection_v35', 'all_content_verified_selection_v47', 'all_content_verified_selection_v41', 'all_content_verified_selection_v52', 'all_content_verified_selection_v37', 'all_content_verified_selection_v59', 'all_content_verified_selection_v40', 'all_content_verified_selection_v49', 'all_content_verified_selection_v60', 'all_content_verified_selection_v36', 'all_content_verified_selection_v50', 'all_content_verified_selection_v62', 'all_content_verified_selection_v42', 'all_content_verified_selection_v54', 'all_content_verified_selection_v48', 'all_content_verified_selection_v61', 'all_content_verified_selection_v63', 'all_content_verified_selection_v38', 'all_content_verified_selection_v53', 'all_content_verified_selection_v64', 'all_content_verified_selection_v65', 'all_content_verified_selection_v66', 'all_content_verified_selection_v67', 'all_content_verified_selection_v69', 'all_content_verified_selection_v68', 'all_content_verified_selection_v73', 'all_content_verified_selection_v74', 'all_content_verified_selection_v75', 'all_content_verified_selection_v76', 'all_content_verified_selection_v77', 'all_content_verified_selection_v80', 'all_content_verified_selection_v78', 'all_content_verified_selection_v79', 'all_content_verified_selection_v81', 'all_content_verified_selection_v85', 'all_content_verified_selection_v86', 'all_content_verified_selection_v83', 'all_content_verified_selection_v92', 'all_content_verified_selection_v84', 'all_content_verified_selection_v91', 'all_content_verified_selection_v90', 'all_content_verified_selection_v82', 'all_content_verified_selection_v89', 'all_content_verified_selection_v87', 'all_content_verified_selection_v93', 'all_content_verified_selection_v94', 'all_content_verified_selection_v95', 'all_content_verified_selection_v96', 'all_content_verified_selection_v97', 'all_content_verified_selection_v98'].includes(profileVersion)) issues.push('seeder_trace_public_receipt_unexpected')
      continue
    }
    let deadlineObserved = false
    for (const batch of receipt.requests) {
      const start = Date.parse(batch.startedAt)
      const end = Date.parse(batch.finishedAt)
      const row = requests[cursor]
      const rowStart = Date.parse(row?.startedAt)
      const rowEnd = Date.parse(row?.finishedAt)
      const matches = row?.url === batch.url && rowStart >= start && rowEnd <= end
      // After the shared deadline fires, the scraper records remaining batches without
      // invoking fetch. Never treat an arbitrary missing early request as such a batch.
      if (!matches && batch.status === 'unavailable' && batch.reason === 'deadline' &&
          batch.httpStatus === null && batch.bodyBase64 === null && batch.bodySha256 === null &&
          deadlineObserved) continue
      if (!matches) { issues.push('seeder_trace_request_missing_or_reordered'); continue }
      cursor++
      // v74: a nyaa scrape that missed its tracker deadline (or whose tracker was skipped as an outage) answered the receipt
      // with the stored non-answer (HTTP 410): the batch reads it so, and has no served attempt to match.
      if (['tracker_deadline', 'tracker_outage'].includes(row.unanswered?.reason)) {
        if (row.source !== 'cascade_runtime_input' || row.transportMethod !== 'globalFetch' || row.request?.payload?.inputKind !== 'seeder_scrape' ||
            row.runtimeInput?.runId !== trace.runId || batch.status !== 'unavailable' || batch.httpStatus !== 410 || batch.bodyBase64 !== null) {
          issues.push('seeder_trace_tracker_unanswered_mismatch')
        }
        continue
      }
      if (row.source !== 'cascade_runtime_input' || row.transportMethod !== 'globalFetch' ||
          row.method !== 'GET' || row.runtimeInput.binding !== 'strict_cascade_run' ||
          row.runtimeInput.runId !== trace.runId || row.request?.payload?.inputKind !== 'seeder_scrape' ||
          row.request?.payload?.caller !== 'globalThis.fetch' || rowEnd < rowStart ||
          !attemptCountValid(row)) issues.push('seeder_trace_request_binding')
      // Transport v11 retries a scrape until served: its final attempt is the answer the receipt saw.
      const attempt = served ? row.attempts?.at(-1) : row.attempts?.[0]
      if (!attempt || attempt.status !== row.status || attempt.sha256 !== row.sha256 ||
          attempt.byteLength !== row.byteLength) issues.push('seeder_trace_attempt_mismatch')
      if (batch.httpStatus !== null && batch.httpStatus !== row.status) issues.push('seeder_trace_status_mismatch')
      if (batch.httpStatus === null && row.status !== null && batch.reason !== 'deadline') issues.push('seeder_trace_status_mismatch')
      if (batch.bodyBase64 !== null && (row.sha256 !== batch.bodySha256 ||
          row.byteLength !== Buffer.from(batch.bodyBase64, 'base64').length)) issues.push('seeder_trace_body_mismatch')
      if (batch.status === 'fetched' && (row.ok !== true || row.error !== null || row.status !== 200)) issues.push('seeder_trace_success_mismatch')
      if (batch.reason === 'too_large' && !(row.byteLength > 1024 * 1024)) issues.push('seeder_trace_size_failure_unwitnessed')
      // The tracer reads a clone before returning the original response. A nonempty
      // successfully captured body cannot then be described as unavailable by its caller.
      if (batch.reason === 'body_unavailable' && !(row.byteLength === 0 ||
          (row.ok === false && /body|clone/i.test(row.error || '')))) issues.push('seeder_trace_body_failure_unwitnessed')
      if (batch.reason === 'deadline') {
        const witnessed = rowEnd >= receiptStart + receipt.budgetMs || row.timeout === true || /abort|deadline/i.test(row.error || '')
        if (!witnessed) issues.push('seeder_trace_deadline_unwitnessed')
        deadlineObserved ||= witnessed
      }
    }
  }
  if (cursor !== requests.length) issues.push('seeder_trace_unclaimed_request')
  return [...new Set(issues)]
}
