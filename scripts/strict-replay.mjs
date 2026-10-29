/**
 * Offline re-execution of strict benchmark rows (transport v11, requirement R6), and the stored
 * answers that are not HTTP exchanges (R7).
 *
 * A v11 row records, for every request its probe made, the answer it was served: the body
 * digest of a stored answer (`store.bodySha256`), or the refusal / abandonment it ended in. The
 * strict report re-executes the row's probe (ani.zip lookup, cascade, delivery walk) with the
 * network blocked and a replay-only answer store that serves each request exactly what the row
 * recorded for it, then requires the same candidate pool, pick, skips, walk and status. A request
 * the row did not record, a stored body that is missing or does not hash to its digest, or any
 * difference in the outcome is an integrity failure: the row's verdict did not come from its
 * recorded answers alone.
 *
 * R7: two answers a probe gets outside HTTP are stored like any other answer, keyed by what they
 * answer: a seeder-scrape-v4 receipt (every public tracker the torrent announces to) by the
 * torrent's info hash, its raw-byte digest and the client trackers asked; magnet (BEP-9)
 * metadata by the info hash. A pinned rerun, a resumed row and the report's re-execution serve
 * them from the store.
 *
 * Nothing here is used by the Electron app.
 */
import { createHash } from 'node:crypto'
import { responseStoreKey } from './strict-response-store.mjs'
import { CALLER_ABORT_TERMINAL, CASCADE_ABORT_TERMINAL, STRICT_AUTOGRAB_TRANSPORT_V11, answerDrivenRowDeferred } from './strict-transport-v11.mjs'
import { ANNOUNCE_SCRAPE_VERSION, PUBLIC_SCRAPE_VERSION } from '../common/modules/seasonal/grab/seederScrape.js'

export const STRICT_REEXECUTION_VERSION = 'strict-reexecution-v1'
/** How long a replayed request whose row recorded it as abandoned waits for its caller (or the run) to end it. */
export const REPLAY_ABANDONED_WAIT_MS = 120_000

/**
 * The pacing clock of a re-executed row (cascadeSearch.js `opts.pacing`, and the probe's other
 * request-spacing waits). In a re-execution every answer is served from the row's recording, so
 * a start gap only spaces requests that never reach a host: it decides nothing (R3) and costs
 * only wall time. This clock keeps the gaps' arithmetic (a paced start is still `gap` after the
 * last one, in the same order) on virtual time: a wait advances the clock by its length and
 * resumes at once, after one turn of the event loop. Recorded outcomes are not timed by it: a
 * stored silence or refusal is served from the store as recorded, and an abandoned request still
 * waits for whatever ended it (`REPLAY_ABANDONED_WAIT_MS`). Never used by a probe.
 * @param {number} [startMs]
 * @returns {{ virtual: true, now: () => number, sleep: (ms: number) => Promise<void>, waitedMs: () => number }}
 */
export function createReplayPacingClock (startMs = Date.now()) {
  let at = Number(startMs) || 0
  let waited = 0
  return Object.freeze({
    virtual: /** @type {const} */ (true),
    now: () => at,
    sleep: (/** @type {number} */ ms) => {
      const step = Math.max(0, Number(ms) || 0)
      at += step
      waited += step
      return new Promise(resolve => setImmediate(() => resolve(undefined)))
    },
    /** Virtual milliseconds this clock skipped. */
    waitedMs: () => waited
  })
}

const sha256Hex = value => createHash('sha256').update(value).digest('hex')

/**
 * The store identity of a seeder-scrape-v4 receipt (R7).
 * @param {{ hash: string, torrentSha256: string, clientTrackers: string[] }} receipt
 */
export function announceScrapeStoreRequest ({ hash, torrentSha256, clientTrackers }) {
  const url = `announce-scrape:${String(hash).toLowerCase()}?torrent=${String(torrentSha256).toLowerCase()}` +
    `&client=${encodeURIComponent([...(clientTrackers || [])].join(' '))}`
  return { method: 'SCRAPE', url, key: responseStoreKey({ method: 'SCRAPE', url }) }
}

/** The store identity of a torrent's magnet (BEP-9) metadata (R7). @param {string} hash */
export function magnetMetadataStoreRequest (hash) {
  const url = `magnet:?xt=urn:btih:${String(hash).toLowerCase()}`
  return { method: 'MAGNET', url, key: responseStoreKey({ method: 'MAGNET', url }) }
}

/** The stored body of a seeder-scrape-v4 receipt. @param {any} receipt */
export function announceScrapeStoreBody (receipt) {
  return Buffer.from(JSON.stringify(receipt), 'utf8')
}

/** Whether the report re-executes this row: a v11 row with a trace that is not deferred. @param {any} row */
export function strictRowReexecutable (row) {
  const transport = row?.strictReplay?.transport
  return transport?.version === STRICT_AUTOGRAB_TRANSPORT_V11 && Array.isArray(transport.requests) &&
    !answerDrivenRowDeferred(transport) && !!row?.productionSelection
}

/**
 * The outcome one recorded request ended in, as the replay reproduces it: a stored answer (by
 * body digest), a refusal, or an abandonment (its caller or the run's close ended it unanswered).
 * @param {any} request
 */
function recordedOutcome (request) {
  if (!request || request.skipped || request.deferred != null) return null
  if (request.store && typeof request.store === 'object') {
    return { key: request.store.key, kind: 'answer', bodySha256: request.store.bodySha256, from: request.store.from }
  }
  const final = Array.isArray(request.attempts) ? request.attempts.at(-1) : null
  if (!final || !request.url) return null
  const key = responseStoreKey({ method: String(request.method || 'GET').toUpperCase(), url: request.url })
  if (final.terminal || final.error === CALLER_ABORT_TERMINAL || final.error === CASCADE_ABORT_TERMINAL) return { key, kind: 'abandoned' }
  // A served answer always carries `store`; one without it cannot be replayed (a missing answer).
  if (request.ok === true) return null
  return { key, kind: 'fail', status: Number.isSafeInteger(final.status) ? final.status : null,
    error: String(final.error || `HTTP ${final.status ?? 0}`) }
}

/** The delivery walk's inspections of a row, wherever its receipts sit. @param {any} row */
function walkInspections (row) {
  const selection = row?.productionSelection
  const out = []
  for (const attempt of selection?.deliverySelection?.attempts || []) {
    if (attempt?.selectedFileVerification) out.push(attempt.selectedFileVerification)
  }
  if (selection?.selectedFileVerification) out.push(selection.selectedFileVerification)
  return out
}

/**
 * What a row's re-execution may be served, per store key, in the order the row asked: every
 * request of its cascade trace and its out-of-run log, and its stored non-HTTP answers.
 * @param {any} row
 * @returns {Map<string, any[]>}
 */
export function strictReplayPlan (row) {
  const transport = row?.strictReplay?.transport
  const records = [...(transport?.requests || []), ...(transport?.outOfRun?.requests || [])]
    .map((request, index) => ({ request, index, at: Date.parse(request?.startedAt) }))
    .sort((a, b) => (Number.isFinite(a.at) && Number.isFinite(b.at) && a.at !== b.at ? a.at - b.at : a.index - b.index))
  /** @type {Map<string, any[]>} */
  const plan = new Map()
  const add = (outcome) => {
    if (!outcome?.key) return
    const queue = plan.get(outcome.key)
    if (queue) queue.push(outcome)
    else plan.set(outcome.key, [outcome])
  }
  for (const { request } of records) add(recordedOutcome(request))
  const seen = new Set()
  for (const inspection of walkInspections(row)) {
    const receipt = inspection?.seederScrape
    if (receipt?.version === ANNOUNCE_SCRAPE_VERSION && Array.isArray(receipt.hashes) && receipt.hashes.length === 1) {
      const { key } = announceScrapeStoreRequest({ hash: receipt.hashes[0], torrentSha256: receipt.torrentSha256,
        clientTrackers: receipt.clientTrackers })
      const bodySha256 = sha256Hex(announceScrapeStoreBody(receipt))
      if (!seen.has(`${key}:${bodySha256}`)) { seen.add(`${key}:${bodySha256}`); add({ key, kind: 'answer', bodySha256, from: 'run' }) }
    }
    if (inspection?.source === 'magnet_metadata' && inspection.fetchStatus === 'fetched' &&
        /^[a-f0-9]{64}$/.test(String(inspection.torrentSha256 || '')) && inspection.manifest?.infoHash) {
      const { key } = magnetMetadataStoreRequest(inspection.manifest.infoHash)
      if (!seen.has(`${key}:${inspection.torrentSha256}`)) {
        seen.add(`${key}:${inspection.torrentSha256}`)
        add({ key, kind: 'answer', bodySha256: inspection.torrentSha256, from: 'run' })
      }
    }
  }
  return plan
}

/**
 * The answer store a re-execution runs against: read-only, serving each request the outcome its
 * row recorded (in order, the last one again for any further asks). A key the row never asked,
 * or a stored body that is gone or altered, is a miss: the transport then reaches the blocked
 * network, which notes it.
 * @param {{ entriesFor: (key: string) => any[], readBody: (sha: string) => Uint8Array | null }} archive
 */
export function createReplayAnswerStore (archive, { abandonedWaitMs = REPLAY_ABANDONED_WAIT_MS } = {}) {
  /** @type {Map<string, any[]>} */
  let plan = new Map()
  let declared = null
  /** @type {any[]} */
  const misses = []
  return {
    replayOnly: true,
    mode: 'replay',
    abandonedWaitMs,
    /** The row's own `responseStore` declaration, so a replayed trace declares what the row did. */
    describe: () => declared,
    stats: () => ({ misses: misses.length }),
    /** @param {any} row */
    beginRow (row) {
      plan = strictReplayPlan(row)
      declared = row?.strictReplay?.transport?.responseStore ?? null
      misses.length = 0
    },
    /** @param {string} key */
    lookup (key) {
      const queue = plan.get(key)
      if (!queue?.length) return null
      const outcome = queue.length > 1 ? queue.shift() : queue[0]
      if (outcome.kind !== 'answer') return { replay: outcome }
      const entry = archive.entriesFor(key).find(candidate => candidate.bodySha256 === outcome.bodySha256)
      if (!entry) return null
      const bytes = archive.readBody(entry.bodySha256)
      if (!bytes || bytes.byteLength !== entry.byteLength) return null
      return { entry, bytes, from: outcome.from }
    },
    put () { throw new Error('replay_answer_store_read_only') },
    /** @param {{ url?: string, method?: string, reason?: string }} miss */
    noteMiss (miss) { misses.push({ url: String(miss?.url || ''), method: String(miss?.method || 'GET'), reason: String(miss?.reason || 'network_blocked') }) },
    takeMisses () { return misses.splice(0) },
    readBody: sha => archive.readBody(sha),
    close () {}
  }
}

// —— comparison ——————————————————————————————————————————————————————————————————————

/** Wall-clock fields a re-execution cannot (and need not) reproduce. */
const VOLATILE_KEYS = new Set(['updatedAt', 'checkedAt', 'startedAt', 'finishedAt', 'fetchedAt', 'durationMs', 'ms', 'at',
  'cascadeRunId', 'runId', 'cacheHit'])

/** A deep copy without wall-clock fields. @param {any} value */
export function withoutVolatile (value) {
  if (Array.isArray(value)) return value.map(withoutVolatile)
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, inner] of Object.entries(value)) if (!VOLATILE_KEYS.has(key)) out[key] = withoutVolatile(inner)
    return out
  }
  return value
}

const digest = value => sha256Hex(JSON.stringify(withoutVolatile(value ?? null)))

/** A receipt's measurement, without its timing. @param {any} receipt */
function scrapeMeasurement (receipt) {
  if (!receipt || typeof receipt !== 'object') return null
  const rows = receipt.version === ANNOUNCE_SCRAPE_VERSION ? receipt.trackers
    : receipt.version === PUBLIC_SCRAPE_VERSION && Array.isArray(receipt.entries)
      ? receipt.entries.flatMap(entry => Array.isArray(entry?.trackers) ? entry.trackers.map(row => ({ ...row, url: row?.url ?? `${row?.announce}#${entry.hash}` })) : [null])
      : receipt.requests
  return {
    version: receipt.version ?? null,
    hashes: receipt.hashes ?? null,
    rows: Array.isArray(rows)
      ? rows.map(row => ({ url: row?.url ?? row?.announce ?? null, status: row?.status ?? null, reason: row?.reason ?? null,
        httpStatus: row?.httpStatus ?? null, bodySha256: row?.bodySha256 ?? null }))
      : null
  }
}

/** The delivery walk's decisions, without timing or run identifiers. @param {any} walk */
export function strictWalkSummary (walk) {
  if (!walk || typeof walk !== 'object') return null
  return {
    version: walk.version ?? null,
    initialSelectedCandidateIndex: walk.initialSelectedCandidateIndex ?? null,
    finalAttemptIndex: walk.finalAttemptIndex ?? null,
    reason: walk.reason ?? null,
    continuationReason: walk.continuationReason ?? null,
    terminalPick: digest(walk.terminalPick),
    attempts: (walk.attempts || []).map(attempt => {
      const file = attempt?.selectedFileVerification || {}
      return {
        selectedCandidateIndex: attempt?.selectedCandidateIndex ?? null,
        selectedInfoHash: attempt?.selected?.infoHash ?? null,
        decision: attempt?.decision ?? null,
        reason: attempt?.reason ?? null,
        pick: digest(attempt?.pick),
        skips: digest(attempt?.skips),
        existence: attempt?.nyaaExistence ? { verdict: attempt.nyaaExistence.verdict ?? null, status: attempt.nyaaExistence.status ?? null } : null,
        fetchStatus: file.fetchStatus ?? null,
        fetchReason: file.fetchReason ?? null,
        manifestSha256: file.manifestSha256 ?? null,
        torrentSha256: file.torrentSha256 ?? null,
        verdict: file.verification?.verdict ?? null,
        deliverySelectedFileIndexes: file.deliverySelectedFileIndexes ?? null,
        scrape: scrapeMeasurement(file.seederScrape)
      }
    })
  }
}

/**
 * What a re-execution must reproduce of a row, as digests. Computed from the recorded row by the
 * report and from the replayed row by the re-execution.
 * @param {any} row
 */
export function strictReexecutionSummary (row) {
  const cascade = row?.strictReplay?.cascade
  const selection = row?.productionSelection
  const target = row?.targetSnapshot
  return {
    // The target's relation snapshot as the re-executed probe rebuilt it from the frozen library: its direct relations
    // (with an extra's parent's other `extras`, audit-target-v54), the sequel chain, and the media both were resolved
    // from (`sequelGraph`). The report replays the recorded snapshot from that frozen graph; the re-execution must build
    // the same one, or its pool and pick were reached through another target.
    targetRelations: target ? digest({ relationSnapshotSha256: target.relationSnapshotSha256 ?? null, relatedTitles: target.relatedTitles ?? null,
      sequelChain: target.sequelChain ?? null, sequelGraph: target.targetEvidence?.sequelGraph ?? null }) : null,
    status: row?.status ?? null,
    missClass: row?.missClass ?? null,
    candidatePoolSha256: cascade?.candidatePoolSha256 ?? null,
    candidatePoolCount: cascade?.candidatePoolCount ?? null,
    cascadePick: digest(cascade?.pick),
    cascadeSkips: digest(cascade?.skips),
    pick: digest(selection?.pick),
    skips: digest(selection?.skips),
    selectedInfoHash: selection?.selected?.infoHash ?? null,
    selectedCandidateIndex: selection?.selectedCandidateIndex ?? null,
    walk: digest(strictWalkSummary(selection?.deliverySelection)),
    operationalFinality: selection?.operationalFinality?.verdict ?? null,
    sourceDeliveryHealth: selection?.sourceDeliveryHealth?.verdict ?? null
  }
}

const SUMMARY_ISSUES = Object.freeze({
  targetRelations: 'reexecution_target_mismatch',
  status: 'reexecution_status_mismatch',
  missClass: 'reexecution_status_mismatch',
  candidatePoolSha256: 'reexecution_pool_mismatch',
  candidatePoolCount: 'reexecution_pool_mismatch',
  cascadePick: 'reexecution_pick_mismatch',
  cascadeSkips: 'reexecution_skips_mismatch',
  pick: 'reexecution_pick_mismatch',
  skips: 'reexecution_skips_mismatch',
  selectedInfoHash: 'reexecution_pick_mismatch',
  selectedCandidateIndex: 'reexecution_pick_mismatch',
  walk: 'reexecution_walk_mismatch',
  operationalFinality: 'reexecution_walk_mismatch',
  sourceDeliveryHealth: 'reexecution_status_mismatch'
})

/**
 * The integrity issues of one row's re-execution: what the report files when the replay did not
 * reproduce the row from its recorded answers.
 * @param {any} recordedRow the probe file
 * @param {any} replayed the re-execution's result for this row ({ summary, misses, error }), or null
 */
export function strictReexecutionIssues (recordedRow, replayed) {
  if (!replayed || typeof replayed !== 'object') return ['reexecution_missing']
  if (replayed.version !== STRICT_REEXECUTION_VERSION) return ['reexecution_version_invalid']
  if (replayed.error) return ['reexecution_failed']
  const issues = []
  if (!Array.isArray(replayed.misses)) issues.push('reexecution_malformed')
  else if (replayed.misses.length) issues.push('reexecution_answer_missing')
  const recorded = strictReexecutionSummary(recordedRow)
  const summary = replayed.summary
  if (!summary || typeof summary !== 'object') return [...issues, 'reexecution_malformed']
  for (const [field, issue] of Object.entries(SUMMARY_ISSUES)) {
    if (JSON.stringify(recorded[field] ?? null) !== JSON.stringify(summary[field] ?? null)) issues.push(issue)
  }
  return [...new Set(issues)]
}
