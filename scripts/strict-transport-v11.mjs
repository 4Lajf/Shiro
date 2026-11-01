/**
 * Strict benchmark transport v11: answer-driven requests.
 *
 * One retry policy for every request a strict probe makes (`retry_until_served_v1`), shared by
 * the transport that records it (`.local/scripts/strict-autograb-transport.mjs`) and the report
 * that checks it (`scripts/seasonal-benchmark-report.mjs`), so the two cannot drift.
 *
 * A request is retried until it is SERVED: a 2xx whose body parses, or a definitive answer the
 * caller interprets itself (a nyaa view 404 is "deleted", any other 4xx but 429 is the host's
 * answer). Timeouts, network errors, 429, 5xx and
 * a 2xx body that fails to parse are retried with exponential backoff (1, 2, 4 ... seconds,
 * capped at 60 s, upward jitter only) that honours `Retry-After`. Each attempt has its own
 * generous timeout; a request whose next retry would end past its patience window is
 * DEFERRED: the probe files the whole row as a retryable hole instead of giving it a verdict
 * from a missing answer.
 *
 * Nothing here is used by the Electron app.
 */
import { animetoshoTorznabUrl } from '../electron/src/main/seasonal/torznabParse.js'
import { classifyNyaaSearchUrl, isAnimetoshoSearchUrl } from '../common/modules/seasonal/grab/nyaaCache.js'
import { NYAA_UNAVAILABLE_REASON } from '../common/modules/seasonal/grab/nyaaRetry.js'
import { RESPONSE_STORE_RECORD_ORIGINS, RESPONSE_STORE_VERSION, responseStoreKey, storableAnswerStatus, nyaaBackendErrorAnswer } from './strict-response-store.mjs'
import { TRACKER_ATTEMPT_MS, TRACKER_CHECK_DEADLINE_MS, TRACKER_OUTAGE_COOLDOWN_MS, TRACKER_OUTAGE_MISSES, TRACKER_OUTAGE_REASON } from '../common/modules/seasonal/grab/trackerHealth.js'

/** A nyaa 400 that is its search backend failing (`nyaaBackendErrorAnswer`) is not an answer: retried, never stored. */
export { nyaaBackendErrorAnswer }
export const NYAA_BACKEND_ERROR = 'nyaa_backend_error'

export const STRICT_AUTOGRAB_TRANSPORT_V11 = 'strict-autograb-transport-v11'
/** v3 (transport v11): no NyaaCacheV2 recoveries and no breaker skips exist; a deferred request is a hole. */
export const STRICT_SOURCE_HEALTH_V3 = 'strict-search-source-health-v3'
/** Requests a probe makes outside its cascade run (ani.zip before it, verification after it). */
export const STRICT_OUT_OF_RUN_TRANSPORT_VERSION = 'strict-out-of-run-transport-v1'
export const SERVED_RETRY_POLICY_KIND = 'retry_until_served_v1'
export const SERVED_RETRY_POLICY = Object.freeze({
  kind: SERVED_RETRY_POLICY_KIND,
  // Per attempt: generous enough that a slow but valid answer is never cut.
  attemptTimeoutMs: 30_000,
  // Per logical request: past this the row is deferred, never decided.
  patienceMs: 15 * 60_000,
  baseDelayMs: 1_000,
  maxDelayMs: 60_000,
  // Upward only: a delay is never shorter than its exponential step.
  jitterRatio: 0.25
})
export const REQUEST_DEFERRED_REASON = 'patience_exhausted'
/** A request not sent because an earlier request of the same row was already deferred. */
export const RUN_DEFERRED_SKIP_REASON = 'run_deferred'
/** Terminal closure appended by `endRun` when it lands in a retry delay. */
export const CASCADE_ABORT_TERMINAL = 'cascade_deadline_aborted'
/** The caller's own abort signal ended the request (a caller that keeps its own budget). */
export const CALLER_ABORT_TERMINAL = 'caller_aborted'
const TERMINALS = new Set([CASCADE_ABORT_TERMINAL, CALLER_ABORT_TERMINAL])
/** Sanity bound for a recorded chain; 15 minutes of 1 s..60 s backoff is far below it. */
export const MAX_SERVED_ATTEMPTS = 1_000
export const SERVED_ATTEMPT_KEYS = Object.freeze([
  'attempt', 'maxAttempts', 'startedAt', 'finishedAt', 'durationMs', 'status', 'byteLength', 'sha256',
  'ok', 'timeout', 'error', 'retryable', 'retryDelayMs', 'backoffMs', 'retryAfterMs'
])
export const SERVED_TERMINAL_ATTEMPT_KEYS = Object.freeze([...SERVED_ATTEMPT_KEYS, 'terminal'])
export const REQUEST_DEFERRAL_KEYS = Object.freeze(['reason', 'patienceMs', 'elapsedMs', 'nextDelayMs'])
/**
 * Out-of-run operations whose silence is a recorded, stored outcome (`unanswered`) instead of a
 * row deferral, and the window each is asked for: a BEP-9 magnet join (three 20 s joins), and a
 * v4 tracker scrape (two 10 s attempts). One table, shared by the probe that sets the windows
 * (`.local/scripts/library-search-audit.mjs`) and the report that checks them.
 *
 * The window is served time, not wall time: the attempts' own durations plus the delays the
 * served policy scheduled between them (`servedChainMs`). Time spent waiting for the host's
 * cross-row back-off or a persisted Retry-After pause (the host pacer) never counts, so whether
 * a tracker's answer on its second attempt is served never depends on what earlier rows saw.
 */
export const STRICT_UNANSWERED_WINDOWS = Object.freeze({ magnet_metadata: 60_000, announce_scrape: 20_000 })
/** A silence is recorded only after at least this many network attempts. */
export const STRICT_UNANSWERED_MIN_ATTEMPTS = 2
/**
 * Fix pass 2 (F1): a tracker whose every attempt failed at the connection level, definitively (nothing
 * listens: ECONNREFUSED; no such name; a TLS handshake refused), is labelled `tracker_refused` when its
 * kind's window ends. The refusal must persist across the SAME served window as a silence (at least
 * `STRICT_UNANSWERED_MIN_ATTEMPTS` attempts, until the served time plus the next delay passes the window):
 * a tracker that restarts or refuses for a second is asked again and its later answer is used. Only the
 * stored reason differs from a silence (`patience_exhausted`). It is never retried until the row's
 * patience runs out (live 360 at 47b1f666: anidex.moe refused every connection and 33 rows waited 15-29
 * minutes for it, 15 of them deferred). Only the kinds listed here opt in; search hosts (nyaa, Anime
 * Tosho) keep retry-until-served. A lost route (ENETUNREACH / EHOSTUNREACH) is usually this machine's own
 * network, so it is never a refusal.
 */
export const STRICT_REFUSED_REASON = 'tracker_refused'
export const STRICT_REFUSAL_KINDS = Object.freeze(['announce_scrape'])
/**
 * Profile v74 (owner 2026-11-01: "dont wait, dont wait on any source just note the outage and return 0"): a tracker scrape is
 * never a wait. Every tracker request (a v4 / v5 operation, `announce_scrape`; nyaa's own scrape, `seeder_scrape`, in the run
 * or prefetched) gets a wall-clock deadline for the whole check, pacer and back-off waits included, and each attempt its own
 * cap. A tracker that misses it is recorded as unanswered (`tracker_deadline`): its count is unknown, never 0. A tracker
 * that missed `STRICT_TRACKER_OUTAGE_MISSES` checks in a row is skipped for `STRICT_TRACKER_OUTAGE_COOLDOWN_MS`, each skip
 * recorded as `tracker_outage` with no attempt, and noted in the run log. No host is named anywhere.
 *
 * Measured on the final live run full-3828646d (last 600 probes, `.local/seeder-liveness/tracker_latency.py` in the
 * seeder-checks worktree): 3,768 network-answered tracker attempts, p50 76 ms, p90 329 ms, p99 3,006 ms, p99.9 8,648 ms, max
 * 17,874 ms (the slowest host's p99 7,554 ms); while one host's requests took up to 872,453 ms of wall time (p99 696,884 ms,
 * 183,042 s in all), its 429s growing a back-off every row waited behind and the served-time window never counted.
 */
export const STRICT_TRACKER_ATTEMPT_MS = TRACKER_ATTEMPT_MS
export const STRICT_TRACKER_DEADLINE_MS = TRACKER_CHECK_DEADLINE_MS
export const STRICT_TRACKER_OUTAGE_MISSES = TRACKER_OUTAGE_MISSES
export const STRICT_TRACKER_OUTAGE_COOLDOWN_MS = TRACKER_OUTAGE_COOLDOWN_MS
export const STRICT_TRACKER_DEADLINE_REASON = 'tracker_deadline'
export const STRICT_TRACKER_OUTAGE_REASON = TRACKER_OUTAGE_REASON
/** The request kinds the tracker deadline and breaker govern. */
export const STRICT_TRACKER_KINDS = Object.freeze(['announce_scrape', 'seeder_scrape'])
const CONNECTION_REFUSAL_CODES = /\b(?:ECONNREFUSED|ENOTFOUND|EAI_NONAME|EPROTO|CERT_[A-Z_]+|ERR_TLS_[A-Z_]+|ERR_SSL_[A-Z_]+|UNABLE_TO_[A-Z_]+|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN)\b/
/**
 * Whether one recorded attempt error is a connection-level, definitive refusal (see
 * `STRICT_REFUSED_REASON`). A timeout, a lost packet, a reset connection, a lost route or an HTTP
 * status never is. (A UDP tracker with nothing listening is not a refusal on Windows: libuv drops the
 * ICMP port-unreachable there, so it times out and is bounded by the 20 s silence window instead.)
 * @param {unknown} error the attempt's recorded `error` @param {string} [_method] the request's method (`UDP`, `GET`)
 */
export function servedRefusalError (error, _method = 'GET') {
  const text = String(error || '')
  if (!/^network: (?:http|udp|dns) /.test(text)) return false
  return CONNECTION_REFUSAL_CODES.test(text)
}
const NO_REPLY_TIMEOUTS = /^network: (?:http|udp) (?:deadline|ABORT_ERR|TimeoutError|ETIMEDOUT|timeout\b|.*aborted due to timeout)/
/**
 * Fix pass 3: whether a tracker attempt got no reply at all within its attempt time: a definitive
 * refusal (`servedRefusalError`) or a timeout (the transport's own attempt timeout, a UDP deadline, an
 * HTTP scrape's timeout). A timeout is bounded to two asks per row by the 20 s window, and a refusal
 * (about five fast asks per row: 1+2+4+8 s of served delays) costs the tracker no accepted connection,
 * so only these leave the host's back-off as it was (`neutral`): growing it would only queue every row
 * behind it. A fast reset, a broken pipe, a lost route or any HTTP answer still grows it (politeness
 * towards a host that is visibly failing).
 * @param {{ error?: unknown, timeout?: boolean, status?: unknown }} attempt @param {string} [method]
 */
export function servedNoReplyAttempt (attempt, method = 'GET') {
  if (attempt?.status != null) return false
  if (attempt?.timeout === true) return true
  return servedRefusalError(attempt?.error, method) || NO_REPLY_TIMEOUTS.test(String(attempt?.error || ''))
}

/**
 * Served time of a recorded attempt chain: every network attempt's duration plus the delay the
 * policy scheduled after each attempt that was followed by another (host pacer waits excluded).
 * @param {any[]} attempts
 */
export function servedChainMs (attempts) {
  let total = 0
  for (const attempt of Array.isArray(attempts) ? attempts : []) {
    if (attempt?.terminal != null) continue
    total += Math.max(0, Number(attempt?.durationMs) || 0)
    if (attempt?.retryDelayMs != null) total += Math.max(0, Number(attempt.retryDelayMs) || 0)
  }
  return total
}
/**
 * Out-of-run answers that are not fetches (R2/R7), recorded as `outOfRunOperation` requests: BEP-9
 * magnet metadata, a BEP-15 UDP tracker scrape, a raw HTTP tracker scrape, and a peer-seed-v1 receipt (`PEER`: the
 * swarm's peers asked for their pieces). Each record's URL names what was asked (an info hash; a public tracker's scrape
 * address) and nothing else.
 */
export const SERVED_OPERATION_METHODS = Object.freeze(['MAGNET', 'UDP', 'GET', 'PEER'])

/** Whether an out-of-run record's method and URL are a known operation (or a plain GET fetch). */
function outOfRunRequestShapeValid (request) {
  const url = String(request?.url || '')
  if (request?.transportMethod === 'outOfRunFetch' || request?.transportMethod == null) return request?.method === 'GET'
  if (request?.transportMethod !== 'outOfRunOperation' || !SERVED_OPERATION_METHODS.includes(request?.method)) return false
  if (request.method === 'MAGNET') return /^magnet:\?xt=urn:btih:[a-f0-9]{40}$/.test(url)
  if (request.method === 'UDP') return /^udp:\/\/[^/?#\s]+:\d+\/scrape\?info_hash=[a-f0-9]{40}$/.test(url)
  if (request.method === 'PEER') return /^peer:\/\/[a-f0-9]{40}\/seed\?torrent=[a-f0-9]{64}&files=\d+(?:,\d+)*$/.test(url)
  return /^https?:\/\//i.test(url)
}

/**
 * The policy a transport runs. Tests may shrink it; a certified trace must carry exactly
 * `SERVED_RETRY_POLICY` (the report refuses anything else).
 * @param {Partial<typeof SERVED_RETRY_POLICY>} [overrides]
 */
export function servedRetryPolicy (overrides = {}) {
  const policy = { ...SERVED_RETRY_POLICY, ...overrides, kind: SERVED_RETRY_POLICY_KIND }
  for (const key of ['attemptTimeoutMs', 'patienceMs', 'baseDelayMs', 'maxDelayMs']) {
    if (!Number.isSafeInteger(policy[key]) || policy[key] <= 0) throw new Error(`served_retry_policy_invalid:${key}`)
  }
  if (policy.maxDelayMs < policy.baseDelayMs) throw new Error('served_retry_policy_invalid:maxDelayMs')
  if (!(Number.isFinite(policy.jitterRatio) && policy.jitterRatio >= 0 && policy.jitterRatio <= 1)) {
    throw new Error('served_retry_policy_invalid:jitterRatio')
  }
  return Object.freeze(policy)
}

/** Exponential step before attempt `number + 1`: base, 2·base, 4·base ... capped. */
export function servedBackoffMs (policy, attemptNumber) {
  const n = Math.max(1, Math.floor(Number(attemptNumber) || 1))
  return Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** Math.min(n - 1, 40))
}

/**
 * `Retry-After` in milliseconds: delta-seconds or an HTTP date, else null.
 * @param {unknown} value
 * @param {number} nowMs
 */
export function parseRetryAfterMs (value, nowMs) {
  if (value == null) return null
  const text = String(value).trim()
  if (!text) return null
  if (/^\d+$/.test(text)) return Number(text) * 1000
  const at = Date.parse(text)
  return Number.isFinite(at) ? Math.max(0, at - nowMs) : null
}

/**
 * The delay before the next attempt. Jitter only lengthens the exponential step and never past
 * `maxDelayMs`; a `Retry-After` longer than that is honoured as given.
 * @param {ReturnType<typeof servedRetryPolicy>} policy
 * @param {number} attemptNumber the attempt that just failed (1-based)
 * @param {number | null} retryAfterMs
 * @param {() => number} [random]
 */
export function servedRetryDelay (policy, attemptNumber, retryAfterMs = null, random = Math.random) {
  const backoffMs = servedBackoffMs(policy, attemptNumber)
  const r = Math.min(Math.max(Number(random()) || 0, 0), 1)
  const jittered = Math.min(policy.maxDelayMs, Math.round(backoffMs * (1 + policy.jitterRatio * r)))
  const retryAfter = Number.isFinite(retryAfterMs) && retryAfterMs >= 0 ? Math.ceil(retryAfterMs) : null
  return { backoffMs, retryAfterMs: retryAfter, delayMs: Math.max(jittered, retryAfter ?? 0) }
}

/** Whether a recorded delay is one `servedRetryDelay` can produce for that attempt. */
export function servedRetryDelayValid (policy, attemptNumber, { backoffMs, retryAfterMs, delayMs }) {
  if (backoffMs !== servedBackoffMs(policy, attemptNumber)) return false
  if (retryAfterMs != null && !(Number.isSafeInteger(retryAfterMs) && retryAfterMs >= 0)) return false
  if (!Number.isSafeInteger(delayMs) || delayMs <= 0) return false
  const low = backoffMs
  const high = Math.min(policy.maxDelayMs, Math.round(backoffMs * (1 + policy.jitterRatio)))
  if (retryAfterMs != null && retryAfterMs > high) return delayMs === retryAfterMs
  return delayMs >= Math.max(low, retryAfterMs ?? 0) && delayMs <= high
}

/**
 * 408, 425, 429 and 5xx are a host that has not answered yet, and so is a Cloudflare challenge
 * (a 403 carrying `cf-mitigated`): the edge refusing for now, not the origin's answer. Any other
 * status is the host's answer.
 * @param {unknown} status @param {any} [headers] the response's headers (a `Headers` or a plain object)
 */
export function isServedRetryableStatus (status, headers = null) {
  const code = Number(status)
  if (code === 408 || code === 425 || code === 429 || (code >= 500 && code <= 599)) return true
  if (code === 403 && headers) {
    const challenge = typeof headers.get === 'function' ? headers.get('cf-mitigated') : headers['cf-mitigated']
    if (challenge != null && String(challenge) !== '') return true
  }
  return false
}

/** Timeouts and connection failures are retried; a local refusal (oversize body, bad URL) is not. */
export function isServedRetryableError (error) {
  if (error?.servedRetryable === true) return true
  if (error?.servedRetryable === false) return false
  const text = [error?.message, error?.code, error?.name, error?.cause?.message, error?.cause?.code, error]
    .filter(Boolean).map(String).join(' ')
  if (/response_too_large|strict_transport_|Invalid URL|ERR_INVALID_URL|unsupported protocol/i.test(text)) return false
  return /timeout|timed out|abort|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPIPE|EHOSTUNREACH|ENETUNREACH|socket|network|fetch failed|UND_ERR|other side closed|terminated/i.test(text)
}

const isRecord = value => value != null && typeof value === 'object' && !Array.isArray(value)
const isIso = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
const isSha256 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const nonNegInt = value => Number.isSafeInteger(value) && value >= 0
const exactKeys = (value, keys) => isRecord(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
const samePolicy = (value, policy) => exactKeys(value, Object.keys(policy)) && Object.keys(policy).every(key => value[key] === policy[key])

/**
 * v74: a tracker request recorded as unanswered by its wall-clock deadline (`tracker_deadline`) or skipped by the breaker
 * (`tracker_outage`, no attempt). Its kind is a tracker kind; a deadline ran its wall time (at least its served time) to the
 * deadline, every attempt a retryable failure on the policy's delays; an outage asked nothing.
 * @param {any} request @param {any} policy
 */
function trackerUnansweredIssue (request, policy) {
  const window = request.unanswered
  const attempts = request.attempts
  const kind = String(request?.runtimeInput?.kind || request?.request?.payload?.kind || '')
  if (!STRICT_TRACKER_KINDS.includes(kind) || request.deferred != null || request.ok || !exactKeys(window, REQUEST_DEFERRAL_KEYS) ||
      window.patienceMs !== STRICT_TRACKER_DEADLINE_MS || !nonNegInt(window.elapsedMs) || !nonNegInt(window.nextDelayMs)) {
    return 'transport_request_unanswered_invalid'
  }
  if (window.reason === STRICT_TRACKER_OUTAGE_REASON) {
    const askedNothing = attempts.length === 0 && window.elapsedMs === 0 && window.nextDelayMs === 0 && request.status == null &&
      request.error === STRICT_TRACKER_OUTAGE_REASON
    return askedNothing ? null : 'transport_request_unanswered_invalid'
  }
  if (attempts.length > MAX_SERVED_ATTEMPTS || window.elapsedMs + window.nextDelayMs < window.patienceMs ||
      window.elapsedMs < servedChainMs(attempts)) return 'transport_request_unanswered_invalid'
  for (const [index, attempt] of attempts.entries()) {
    if (!exactKeys(attempt, SERVED_ATTEMPT_KEYS) || attempt.attempt !== index + 1 || attempt.maxAttempts !== null) return 'transport_attempt_malformed'
    if (!isIso(attempt.startedAt) || !isIso(attempt.finishedAt) || !nonNegInt(attempt.durationMs) ||
        Date.parse(attempt.finishedAt) < Date.parse(attempt.startedAt)) return 'transport_attempt_timing_invalid'
    if (attempt.ok || !attempt.retryable || (attempt.error != null && typeof attempt.error !== 'string')) return 'transport_request_unanswered_invalid'
    if (attempt.retryDelayMs != null && !servedRetryDelayValid(policy, attempt.attempt, {
      backoffMs: attempt.backoffMs, retryAfterMs: attempt.retryAfterMs, delayMs: attempt.retryDelayMs
    })) return 'transport_retry_chain_invalid'
  }
  const final = attempts.at(-1)
  if (final ? (request.status !== final.status || request.error !== final.error) : (request.status != null || request.error !== STRICT_TRACKER_DEADLINE_REASON)) {
    return 'transport_final_attempt_mismatch'
  }
  return null
}

/**
 * The first defect in one recorded request's attempt chain under the served policy, or null.
 * Checks the policy, every attempt's shape, that every non-final attempt was a retryable
 * failure followed by a delay the policy can produce, that a deferral really ran out of
 * patience, and that the request mirrors its final attempt.
 * @param {any} request
 * @param {{ policy?: ReturnType<typeof servedRetryPolicy> }} [opts]
 */
export function servedRequestIssue (request, { policy = SERVED_RETRY_POLICY, unansweredWindows = STRICT_UNANSWERED_WINDOWS } = {}) {
  if (!samePolicy(request?.retryPolicy, policy)) return 'transport_retry_policy_invalid'
  const attempts = request.attempts
  if (!Array.isArray(attempts) || request.attemptCount !== attempts.length) return 'transport_attempt_count_invalid'
  if (request.skipped) {
    return attempts.length === 0 && request.deferred == null ? null : 'transport_skipped_attempts_invalid'
  }
  const trackerReason = request.unanswered?.reason
  if (trackerReason === STRICT_TRACKER_DEADLINE_REASON || trackerReason === STRICT_TRACKER_OUTAGE_REASON) return trackerUnansweredIssue(request, policy)
  if (!attempts.length || attempts.length > MAX_SERVED_ATTEMPTS + 1) return 'transport_attempts_missing_or_excessive'
  const last = attempts.at(-1)
  const terminal = isRecord(last) && last.terminal != null
  const networkCount = attempts.length - (terminal ? 1 : 0)
  for (const [index, attempt] of attempts.entries()) {
    const isTerminal = terminal && index === attempts.length - 1
    if (!exactKeys(attempt, isTerminal ? SERVED_TERMINAL_ATTEMPT_KEYS : SERVED_ATTEMPT_KEYS)) return 'transport_attempt_malformed'
    if (attempt.attempt !== index + 1 || attempt.maxAttempts !== null) return 'transport_attempt_sequence_invalid'
    if (!isIso(attempt.startedAt) || !isIso(attempt.finishedAt) || !nonNegInt(attempt.durationMs) ||
        Date.parse(attempt.finishedAt) < Date.parse(attempt.startedAt)) return 'transport_attempt_timing_invalid'
    if (typeof attempt.ok !== 'boolean' || typeof attempt.timeout !== 'boolean' ||
        (attempt.status != null && !Number.isSafeInteger(attempt.status)) ||
        (attempt.byteLength != null && !nonNegInt(attempt.byteLength)) ||
        (attempt.sha256 != null && !isSha256(attempt.sha256)) ||
        (attempt.error != null && typeof attempt.error !== 'string') ||
        typeof attempt.retryable !== 'boolean') return 'transport_attempt_outcome_invalid'
    if (attempt.ok && (attempt.error != null || !isSha256(attempt.sha256) || !nonNegInt(attempt.byteLength) ||
        !(attempt.status >= 200 && attempt.status < 300))) return 'transport_attempt_outcome_invalid'
    if (isTerminal) {
      if (!TERMINALS.has(attempt.terminal) || attempt.status != null || attempt.byteLength != null ||
          attempt.sha256 != null || attempt.ok || attempt.timeout !== (attempt.terminal === CASCADE_ABORT_TERMINAL) ||
          attempt.error !== attempt.terminal ||
          attempt.retryable || attempt.retryDelayMs != null || attempt.backoffMs != null || attempt.retryAfterMs != null) {
        return 'transport_terminal_abort_invalid'
      }
      continue
    }
    if (attempt.terminal !== undefined) return 'transport_terminal_abort_invalid'
    const lastNetwork = index === networkCount - 1
    const scheduled = !lastNetwork || terminal
    if (scheduled) {
      // Every attempt that was followed by another (or whose delay the run's close cut) was a
      // retryable failure, and its delay is one the policy produces.
      if (!attempt.retryable || attempt.ok ||
          !servedRetryDelayValid(policy, attempt.attempt, {
            backoffMs: attempt.backoffMs, retryAfterMs: attempt.retryAfterMs, delayMs: attempt.retryDelayMs
          })) return 'transport_retry_chain_invalid'
      continue
    }
    if (attempt.retryDelayMs != null) return 'transport_final_attempt_retry_delay_invalid'
    if (request.unanswered != null) {
      // A recorded non-answer (an opted-in out-of-run operation): it ran out of its kind's own
      // window (`STRICT_UNANSWERED_WINDOWS`, served time: `servedChainMs`), after at least
      // `STRICT_UNANSWERED_MIN_ATTEMPTS` network attempts, the last a retryable failure.
      const window = request.unanswered
      const kind = String(request?.request?.payload?.kind || '')
      const expectedWindow = Object.hasOwn(unansweredWindows || {}, kind) ? unansweredWindows[kind] : null
      // A refusal (F1, `tracker_refused`) ends exactly as a silence does (the same window, attempts and
      // delays); it is only labelled so, for a refusing kind, when every network attempt was a
      // definitive connection-level refusal.
      const refusal = window?.reason === STRICT_REFUSED_REASON && STRICT_REFUSAL_KINDS.includes(kind) &&
        attempts.slice(0, networkCount).every(each => each.status == null && servedRefusalError(each.error, request.method))
      if (request.deferred != null || request.transportMethod !== 'outOfRunOperation' ||
          !exactKeys(window, REQUEST_DEFERRAL_KEYS) || !(window.reason === REQUEST_DEFERRED_REASON || refusal) ||
          !(Number.isSafeInteger(expectedWindow) && expectedWindow > 0 && expectedWindow <= policy.patienceMs) ||
          window.patienceMs !== expectedWindow || networkCount < STRICT_UNANSWERED_MIN_ATTEMPTS ||
          !nonNegInt(window.elapsedMs) || window.elapsedMs !== servedChainMs(attempts) || !attempt.retryable || attempt.ok ||
          !servedRetryDelayValid(policy, attempt.attempt, {
            backoffMs: attempt.backoffMs, retryAfterMs: attempt.retryAfterMs, delayMs: window.nextDelayMs
          }) ||
          window.elapsedMs + window.nextDelayMs <= window.patienceMs) return 'transport_request_unanswered_invalid'
    } else if (request.deferred != null) {
      const deferral = request.deferred
      if (!exactKeys(deferral, REQUEST_DEFERRAL_KEYS) || deferral.reason !== REQUEST_DEFERRED_REASON ||
          deferral.patienceMs !== policy.patienceMs || !nonNegInt(deferral.elapsedMs) ||
          !attempt.retryable || attempt.ok ||
          !servedRetryDelayValid(policy, attempt.attempt, {
            backoffMs: attempt.backoffMs, retryAfterMs: attempt.retryAfterMs, delayMs: deferral.nextDelayMs
          }) ||
          deferral.elapsedMs + deferral.nextDelayMs <= policy.patienceMs) return 'transport_request_deferral_invalid'
    } else if (attempt.retryable || attempt.backoffMs != null || attempt.retryAfterMs != null) {
      // A final attempt that could have been retried within patience was abandoned.
      return 'transport_retry_abandoned'
    }
  }
  if (request.deferred != null && (terminal || request.ok)) return 'transport_request_deferral_invalid'
  if (request.unanswered != null && (terminal || request.ok)) return 'transport_request_unanswered_invalid'
  const final = attempts.at(-1)
  if (request.status !== final.status || request.byteLength !== final.byteLength || request.sha256 !== final.sha256 ||
      request.ok !== final.ok || request.timeout !== final.timeout || request.error !== final.error) {
    return 'transport_final_attempt_mismatch'
  }
  return null
}

/**
 * nyaa's answer about one query: HTTP 400 (a malformed or over-long query) or 404 to a search.
 * The app reads it as no rows, loudly (nyaaRetry.js `nyaaQueryRefused`), so one malformed query
 * cannot defer a show on every poll; transport v11 does the same: the refusal is a recorded,
 * stored answer (the search resolves with no rows), never a hole. Any other non-retryable
 * status (403, 410, 451 ...) is nyaa not serving us at all, and stays a failure.
 */
export const NYAA_QUERY_REFUSED_STATUSES = Object.freeze([400, 404])

/**
 * Whether a recorded v11 nyaa search ended in nyaa refusing its query (`NYAA_QUERY_REFUSED_STATUSES`):
 * a definitive, non-retried final answer, not a deferral or a closure.
 * @param {any} request
 */
export function nyaaSearchQueryRefused (request) {
  if (!['searchNyaa', 'searchNyaaTop'].includes(String(request?.transportMethod || ''))) return false
  if (!['nyaa', 'sukebei'].includes(String(request?.host || ''))) return false
  if (request?.skipped || request?.deferred != null || request?.unanswered != null) return false
  const final = Array.isArray(request?.attempts) ? request.attempts.at(-1) : null
  return NYAA_QUERY_REFUSED_STATUSES.includes(request?.status) && request.ok === false && request.timeout === false &&
    final != null && final.terminal == null && final.retryable === false && final.status === request.status
}

/**
 * Source health v3 failure reason of one search request (transport v11). Every search either
 * was served, answered definitively, or is a hole: there is no cache recovery and no breaker.
 * @param {any} request
 */
export function answerDrivenSearchFailureReason (request) {
  if (request?.skipped === RUN_DEFERRED_SKIP_REASON) return RUN_DEFERRED_SKIP_REASON
  if (request?.skipped) return null
  if (request?.deferred != null) return REQUEST_DEFERRED_REASON
  // nyaa refused the query itself: its answer (no rows), as in the app.
  if (nyaaSearchQueryRefused(request)) return null
  if (request?.timeout === true) return 'timeout'
  if (request?.ok !== true) return String(request?.error || `http_${request?.status ?? 'failure'}`)
  if (String(request?.error || '')) return String(request.error)
  if (request?.runtimeInput?.kind === 'seadex_api' && request?.sourceValidation?.valid !== true) {
    return String(request?.sourceValidation?.reason || 'seadex_source_unvalidated')
  }
  return null
}

/**
 * Transport v11's search routes: v9's hosts and URLs, with nyaa.si never answered by NyaaCacheV2
 * (no `recoveredBy`, no cache route, no cache URL) and a search skipped only for its URL length or
 * because an earlier request of the row was deferred. The retry chain is `servedRequestIssue`'s;
 * the report applies its removed-host rule first.
 * @param {any} request
 * @returns {string | null}
 */
export function answerDrivenSearchRouteIssue (request) {
  const method = String(request?.transportMethod || '')
  const payload = request?.request?.payload
  if (request?.recoveredBy != null || payload?.route === 'nyaa_cache_fallback') return 'transport_cache_route_forbidden'
  if (request?.skipped) {
    if (request.skipped === RUN_DEFERRED_SKIP_REASON) return null
    const urlTooLong = /^url_too_long:\d+>\d+$/.test(String(request.skipped))
    return urlTooLong && method === 'searchNyaa' && ['nyaa', 'sukebei'].includes(request.host)
      ? null : 'transport_skip_reason_invalid'
  }
  if (method === 'searchNyaa') {
    const route = classifyNyaaSearchUrl(request.url)
    if (!route || route.kind !== 'rss' || route.host !== request.host) return 'transport_nyaa_url_invalid'
    return route.via === 'origin' && payload?.route == null ? null : 'transport_cache_route_forbidden'
  }
  if (method === 'searchNyaaTop') {
    const route = classifyNyaaSearchUrl(request.url)
    return route && route.via === 'origin' && route.kind === 'html' && route.host === request.host
      ? null : 'transport_nyaa_url_invalid'
  }
  if (method === 'searchAnimetosho') {
    if (!isAnimetoshoSearchUrl(request.url)) return 'transport_animetosho_url_invalid'
    const torznab = payload?.route === 'torznab'
    if (torznab !== (new URL(request.url).pathname === '/api')) return 'transport_animetosho_url_invalid'
    if (torznab && request.url !== animetoshoTorznabUrl({ malId: payload.malId, episode: payload.episode, movie: payload.movie === true })) {
      return 'transport_animetosho_url_invalid'
    }
  }
  return null
}

/** Shape of the `responseStore` a v11 trace or out-of-run log declares (R5): never its path. */
export function responseStoreDeclarationIssue (declared) {
  if (declared == null) return null
  if (!exactKeys(declared, ['version', 'mode', 'maxResponseAgeMs']) || declared.version !== RESPONSE_STORE_VERSION ||
      !['live', 'pinned'].includes(declared.mode) ||
      !(declared.maxResponseAgeMs === null || (Number.isSafeInteger(declared.maxResponseAgeMs) && declared.maxResponseAgeMs > 0)) ||
      (declared.mode === 'live' && declared.maxResponseAgeMs !== null)) return 'transport_response_store_invalid'
  return null
}

const STORE_RECORD_KEYS = ['version', 'key', 'bodySha256', 'from', 'fetchedAt']

/**
 * Whether a recorded request ended in an answer the transport keeps: a served 2xx, or (for the
 * global-fetch callers that judge statuses themselves: cascade runtime inputs and out-of-run
 * fetches) a definitive redirect / 404 / 410.
 * @param {any} request
 */
function storedAnswerExpected (request) {
  if (request?.skipped || request?.deferred != null) return false
  if (request?.ok === true) return true
  if (nyaaSearchQueryRefused(request)) return true
  const final = Array.isArray(request?.attempts) ? request.attempts.at(-1) : null
  return ['out_of_run', 'cascade_runtime_input'].includes(request?.source) && storableAnswerStatus(request?.status) &&
    final != null && final.terminal == null && final.retryable === false && final.status === request.status
}

/**
 * The first defect of one request's stored-answer binding (R5), or null. With a declared store,
 * every answered request carries `store`: its body digest is the request's, its key is the
 * request's own (method + URL; a redacted URL cannot be re-keyed), and an answer taken from the
 * store is one attempt that took no network time. `reuse` exists only in pinned mode.
 * @param {any} request
 * @param {any} declared the trace's (or log's) `responseStore`, or null
 */
export function storedAnswerIssue (request, declared) {
  const store = request?.store
  if (store == null) {
    if (declared != null && storedAnswerExpected(request)) return 'transport_stored_answer_missing'
    return null
  }
  if (declared == null) return 'transport_stored_answer_undeclared'
  if (!exactKeys(store, STORE_RECORD_KEYS) || store.version !== RESPONSE_STORE_VERSION ||
      !isSha256(store.key) || !isSha256(store.bodySha256) || !isIso(store.fetchedAt) ||
      !RESPONSE_STORE_RECORD_ORIGINS.includes(store.from)) return 'transport_stored_answer_malformed'
  // A cross-run torrent-store answer (C2) names the info hash it was verified against, and only it does.
  if ((store.from === 'torrent-store') !== (request.torrentStore != null) ||
      (request.torrentStore != null && !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(String(request.torrentStore.infoHash || '')))) {
    return 'transport_stored_answer_malformed'
  }
  if (store.from === 'reuse' && declared.mode !== 'pinned') return 'transport_stored_answer_reuse_unpinned'
  // A recorded non-answer stores what its last attempt saw, not a body the host sent.
  const unanswered = request.unanswered != null && store.from === 'network'
  if (request.skipped || request.deferred != null || (!unanswered && store.bodySha256 !== request.sha256)) return 'transport_stored_answer_mismatch'
  const method = String(request.method || 'GET').toUpperCase()
  if (!String(request.url || '').includes('[REDACTED]') && store.key !== responseStoreKey({ method, url: request.url })) {
    return 'transport_stored_answer_key_mismatch'
  }
  if (store.from !== 'network' && store.from !== 'torrent-store') {
    const attempts = Array.isArray(request.attempts) ? request.attempts : []
    if (attempts.length !== 1 || attempts[0]?.durationMs !== 0 || attempts[0]?.retryable !== false) return 'transport_stored_answer_mismatch'
  }
  return null
}

/** Whether a v11 search request counts toward source health (a URL-length skip asked nothing). */
export function answerDrivenSearchCounted (request) {
  return !request?.skipped || request.skipped === RUN_DEFERRED_SKIP_REASON
}

/**
 * Structural defects of a v11 trace beyond the per-request chain: no host deadline may ride on
 * any request (answer-driven runs have none), no cache route, no breaker skip, and a deferred
 * run names the request that ran out of patience. Returns issue codes.
 * @param {any} trace
 * @param {{ policy?: ReturnType<typeof servedRetryPolicy>, requireStore?: boolean, storedBody?: ((sha256: string) => Uint8Array | null) | null }} [opts]
 *   `policy`: tests only; a certified trace carries the default. `requireStore`: the report's rule that a certified row's
 *   answers are stored (R5). `storedBody`: the run store's body reader; with it, a nyaa search kept as a final
 *   refusal must be nyaa answering the query, not its backend failing (`nyaaBackendErrorAnswer`).
 */
export function answerDrivenTraceIssues (trace, { policy = SERVED_RETRY_POLICY, requireStore = false, storedBody = null } = {}) {
  const issues = []
  const requests = Array.isArray(trace?.requests) ? trace.requests : []
  if (!samePolicy(trace?.retryPolicy, policy)) issues.push('transport_retry_policy_invalid')
  if (trace?.requestDeadlineMs !== policy.attemptTimeoutMs) issues.push('transport_deadline_invalid')
  const declared = trace?.responseStore ?? null
  const declarationIssue = responseStoreDeclarationIssue(declared)
  if (declarationIssue) issues.push(declarationIssue)
  if (requireStore && declared == null) issues.push('transport_response_store_missing')
  for (const request of requests) {
    const storeIssue = declarationIssue ? null : storedAnswerIssue(request, declared)
    if (storeIssue) { issues.push(storeIssue); break }
  }
  for (const request of requests) {
    if (request?.request?.options?.deadlineAt != null) { issues.push('transport_host_deadline_invalid'); break }
    if (request?.recoveredBy != null || request?.request?.payload?.route === 'nyaa_cache_fallback' ||
        /^https?:\/\/cache\.animetosho\.net\//i.test(String(request?.url || ''))) { issues.push('transport_cache_route_forbidden'); break }
    if (request?.skipped && request.skipped !== RUN_DEFERRED_SKIP_REASON && !/^url_too_long:\d+>\d+$/.test(String(request.skipped))) {
      issues.push('transport_skip_reason_invalid'); break
    }
    if (request?.attempts?.some?.(attempt => attempt?.terminal === 'host_deadline_aborted' || attempt?.error === 'host_deadline_aborted')) {
      issues.push('transport_host_deadline_invalid'); break
    }
  }
  if (typeof storedBody === 'function') {
    // A final refusal is nyaa answering the query, never its search backend failing (a 400 whose body is
    // the Elasticsearch error page is retried until served): the stored body decides, and one that
    // cannot be read is not taken on trust.
    for (const request of requests) {
      if (!nyaaSearchQueryRefused(request)) continue
      let bytes = null
      try { bytes = storedBody(String(request.store?.bodySha256 || request.sha256 || '')) } catch (_) { bytes = null }
      if (!bytes) { issues.push('transport_nyaa_refusal_body_missing'); break }
      if (nyaaBackendErrorAnswer({ url: request.url, status: request.status, bytes })) { issues.push('transport_nyaa_backend_error_final'); break }
    }
  }
  const deferred = requests.filter(request => request?.deferred != null)
  const skippedAfterDeferral = requests.filter(request => request?.skipped === RUN_DEFERRED_SKIP_REASON)
  if (trace?.deferred != null) {
    const first = deferred[0]
    if (!exactKeys(trace.deferred, ['requestId', 'host', 'reason']) || !first ||
        trace.deferred.requestId !== first.id || trace.deferred.host !== first.host ||
        trace.deferred.reason !== REQUEST_DEFERRED_REASON) issues.push('transport_run_deferral_invalid')
    else if (skippedAfterDeferral.some(request => Number(request.id) < Number(first.id))) issues.push('transport_run_deferral_invalid')
  } else if (deferred.length || skippedAfterDeferral.length) {
    issues.push('transport_run_deferral_invalid')
  }
  return [...new Set(issues)]
}

/**
 * Defects of a probe's out-of-run log (ani.zip before the cascade, verification after it):
 * every record follows the served policy, ids are sequential, and a deferral is named.
 * @param {any} log
 * @param {{ cascadeRunId?: string | null, policy?: ReturnType<typeof servedRetryPolicy> }} [opts]
 */
export function outOfRunTransportIssues (log, { cascadeRunId = null, policy = SERVED_RETRY_POLICY, requireStore = false,
  unansweredWindows = STRICT_UNANSWERED_WINDOWS } = {}) {
  if (!isRecord(log)) return ['out_of_run_transport_missing']
  const logKeys = ['version', 'retryPolicy', 'requests', 'deferred']
  if (!exactKeys(log, logKeys) && !exactKeys(log, [...logKeys, 'responseStore'])) return ['out_of_run_transport_malformed']
  const issues = []
  const declared = log.responseStore ?? null
  if (responseStoreDeclarationIssue(declared)) issues.push('out_of_run_transport_response_store_invalid')
  if (requireStore && declared == null) issues.push('out_of_run_transport_response_store_missing')
  if (log.version !== STRICT_OUT_OF_RUN_TRANSPORT_VERSION) issues.push('out_of_run_transport_version_invalid')
  if (!samePolicy(log.retryPolicy, policy)) issues.push('out_of_run_transport_policy_invalid')
  if (!Array.isArray(log.requests)) return [...issues, 'out_of_run_transport_malformed']
  for (const [index, request] of log.requests.entries()) {
    if (!isRecord(request) || request.id !== index + 1) { issues.push('out_of_run_transport_request_id_invalid'); break }
    if (request.source !== 'out_of_run' || !outOfRunRequestShapeValid(request) || !String(request.url || '').trim() ||
        !(request.cascadeRunId === null || typeof request.cascadeRunId === 'string') ||
        (request.cascadeRunId != null && cascadeRunId != null && request.cascadeRunId !== cascadeRunId)) {
      issues.push('out_of_run_transport_request_identity_invalid'); break
    }
    const issue = servedRequestIssue(request, { policy, unansweredWindows }) ||
      (issues.includes('out_of_run_transport_response_store_invalid') ? null : storedAnswerIssue(request, declared))
    if (issue) { issues.push(`out_of_run_${issue}`); break }
  }
  const deferred = log.requests.filter(request => request?.deferred != null)
  if (log.deferred != null) {
    if (!exactKeys(log.deferred, ['requestId', 'host', 'reason']) || !deferred.length ||
        log.deferred.requestId !== deferred[0].id || log.deferred.reason !== REQUEST_DEFERRED_REASON) {
      issues.push('out_of_run_transport_deferral_invalid')
    }
  } else if (deferred.length || log.requests.some(request => request?.skipped === RUN_DEFERRED_SKIP_REASON)) {
    issues.push('out_of_run_transport_deferral_invalid')
  }
  return [...new Set(issues)]
}

/**
 * A v11 row whose cascade scheduled SeaDex must have asked it, for its own target, in its own run.
 * An empty SeaDex answer and a lookup that was never sent (an offline-gated module returning []
 * without a request) leave the same pool; only the trace tells them apart. Returns the issue code,
 * or null.
 * @param {any} replay a row's `strictReplay` (cascade + transport) @param {number} targetAnilistId
 */
export function answerDrivenSeadexLookupIssue (replay, targetAnilistId) {
  const transport = replay?.transport
  if (transport?.version !== STRICT_AUTOGRAB_TRANSPORT_V11) return null
  const target = Number(targetAnilistId)
  if (!Number.isSafeInteger(target) || target <= 0) return null
  const debug = replay?.cascade?.debug
  const scheduled = Array.isArray(debug?.hostsScheduled) && debug.hostsScheduled.includes('seadex') &&
    !(Array.isArray(debug?.hostsSkipped) && debug.hostsSkipped.some(skip => skip?.host === 'seadex' || skip?.host === 'all'))
  if (!scheduled) return null
  const forTarget = (request) => {
    try { return new URL(request.url).searchParams.getAll('filter').includes(`alID=${target}`) } catch { return false }
  }
  const asked = (Array.isArray(transport.requests) ? transport.requests : []).some(request => isRecord(request) && !request.skipped &&
    request.source === 'cascade_runtime_input' && request.runtimeInput?.kind === 'seadex_api' &&
    request.runtimeInput?.runId === transport.runId && forTarget(request))
  return asked ? null : 'candidate_pool_seadex_lookup_missing'
}

/** Whether a v11 row has a request that was never served (in its cascade run or outside it). */
export function answerDrivenRowDeferred (trace) {
  return trace?.deferred != null || trace?.outOfRun?.deferred != null
}

/** The status a strict probe files a row under when its answers leave it undecided (retried, then deferred). */
export const ANSWER_DRIVEN_UNDECIDED_STATUS = 'unproven_source_failure'

/**
 * Whether a recorded strict cascade ended `nyaa_unavailable`: a nyaa search failed after its
 * transport's retries (in v11 only a status nyaa will not serve, such as 403; a refused query is
 * an answer), so the shared cascade picked nothing. @param {any} cascade a row's `strictReplay.cascade`
 */
export function answerDrivenCascadeNyaaUnavailable (cascade) {
  return cascade?.debug?.deferred === NYAA_UNAVAILABLE_REASON || cascade?.pick?.deferred === NYAA_UNAVAILABLE_REASON
}

/**
 * The report's integrity issues for a v11 row that was given a verdict although its answers leave
 * it undecided: a request that ran out of patience (`transport_deferred_row_decided`), or the shared
 * cascade's `nyaa_unavailable` (`cascade_nyaa_unavailable_row_decided`). Such a row must be filed as
 * `ANSWER_DRIVEN_UNDECIDED_STATUS`. Rows of other transports have none.
 * @param {any} row a probe row
 * @returns {string[]}
 */
export function answerDrivenUndecidedRowIssues (row) {
  const replay = row?.strictReplay
  if (replay?.transport?.version !== STRICT_AUTOGRAB_TRANSPORT_V11 || row?.status === ANSWER_DRIVEN_UNDECIDED_STATUS) return []
  return [
    ...(answerDrivenRowDeferred(replay.transport) ? ['transport_deferred_row_decided'] : []),
    ...(answerDrivenCascadeNyaaUnavailable(replay.cascade) ? ['cascade_nyaa_unavailable_row_decided'] : [])
  ]
}
