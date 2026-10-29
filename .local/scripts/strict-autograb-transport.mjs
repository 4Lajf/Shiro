/**
 * Node-side implementation of the narrow `window.seasonal` search IPC surface used by
 * `cascadeSearch`.  It exists so the certified benchmark can execute the production
 * cascade rather than a lookalike search ladder.
 *
 * This module deliberately does only bounded HTTP index requests.  It never opens a
 * torrent client, follows a magnet, writes a payload, or downloads media.  The one
 * production exception is a bounded direct HTTP `.torrent` metadata read used by the
 * curated-size gate; it is traced as metadata evidence and never joins a swarm.
 *
 * Install it on `window.seasonal` before dynamically importing cascadeSearch:
 *
 *   const transport = createStrictAutoGrabTransport()
 *   transport.install()
 *   const { cascadeSearch } = await import('../../common/modules/seasonal/grab/cascadeSearch.js')
 *   const run = transport.beginRun({ targetId: target.anilistId })
 *   const result = await cascadeSearch(target, settings, { serial: true })
 *   const requestTrace = await transport.endRun(run)
 *
 * `bridge.js` captures `window.seasonal` at module evaluation time, so installation must
 * happen before importing the cascade; doing it later would silently benchmark the no-op
 * browser fallback instead.
 */

import { createHash } from 'node:crypto'
import { createHostCircuitBreaker, hostBreakerOpenError, tsukihimeRoute, tsukihimeSemantic404 } from '../../electron/src/main/seasonal/providerHealth.js'
import { createTsukihimeTextRequester, validTsukihimeRouteProof } from '../../electron/src/main/seasonal/tsukihimeResponse.js'
import { parseNyaaHtml, parseNyaaRssXml, nyaaHtmlUrl } from '../../electron/src/main/seasonal/nyaaHtmlParse.js'
import {
  animetoshoRows,
  dominantAid,
  mapAnimetoshoRow,
  withNzbVariants
} from '../../electron/src/main/seasonal/animetoshoParse.js'
import { mapTorrentioStream, torrentioStreams, torrentioUrl } from '../../electron/src/main/seasonal/torrentioParse.js'
import {
  expandTsukihimeRows,
  tsukihimeLookupId,
  tsukihimeTorrentRows
} from '../../electron/src/main/seasonal/tsukihimeParse.js'
import { animetoshoTorznabUrl, parseAnimetoshoTorznab } from '../../electron/src/main/seasonal/torznabParse.js'
import { ANIMETOSHO_FEED } from '../../common/modules/seasonal/grab/animetoshoHosts.js'
import {
  ANIMETOSHO_FEED_BREAKER_KEY,
  ANIMETOSHO_FEED_TIMEOUT_MS,
  ANIMETOSHO_HOST_BREAKER,
  ANIMETOSHO_TORZNAB_TIMEOUT_MS,
  HOST_BREAKER_SKIP_REASON,
  nyaaRssUrl,
  nyaaSearchRecovered
} from '../../common/modules/seasonal/grab/nyaaCache.js'
import {
  CALLER_ABORT_TERMINAL,
  CASCADE_ABORT_TERMINAL,
  REQUEST_DEFERRED_REASON,
  RUN_DEFERRED_SKIP_REASON,
  SERVED_OPERATION_METHODS,
  SERVED_RETRY_POLICY_KIND,
  STRICT_AUTOGRAB_TRANSPORT_V11,
  STRICT_OUT_OF_RUN_TRANSPORT_VERSION,
  STRICT_SOURCE_HEALTH_V3,
  STRICT_UNANSWERED_MIN_ATTEMPTS,
  STRICT_REFUSED_REASON,
  STRICT_REFUSAL_KINDS,
  servedRefusalError,
  servedNoReplyAttempt,
  answerDrivenSearchCounted,
  answerDrivenSearchFailureReason,
  NYAA_QUERY_REFUSED_STATUSES,
  NYAA_BACKEND_ERROR,
  nyaaBackendErrorAnswer,
  isServedRetryableError,
  isServedRetryableStatus,
  parseRetryAfterMs,
  servedChainMs,
  servedRetryDelay,
  servedRetryPolicy
} from '../../scripts/strict-transport-v11.mjs'
import {
  RESPONSE_STORE_VERSION,
  STORED_RESPONSE_HEADERS,
  responseStoreKey,
  storableAnswerStatus,
  storedResponse
} from '../../scripts/strict-response-store.mjs'
import { pacingHostOf } from '../../scripts/strict-host-pacing.mjs'

/** The Electron nyaa client's over-long URL backstop (electron/src/main/seasonal/nyaa.js `NYAA_MAX_URL`). */
export const STRICT_NYAA_MAX_URL = 1100
/** Electron's ordinary host request deadline.  The benchmark may lower, never remove it. */
export const STRICT_TRANSPORT_DEFAULT_TIMEOUT_MS = 15_000
/** Search index responses should be tiny; this prevents a hostile/broken endpoint from growing memory. */
export const STRICT_TRANSPORT_DEFAULT_MAX_RESPONSE_BYTES = 4 * 1024 * 1024
/**
 * Direct torrent metadata is a production runtime input for curated-size hydration.  Keep
 * its independently bounded evidence ceiling aligned with the selected-torrent verifier's
 * `TORRENT_METADATA_MAX_BYTES`; a legitimate 4–12 MiB torrent must not become an
 * artificial strict-benchmark failure merely because its clone is being hashed.
 */
export const STRICT_RUNTIME_INPUT_MAX_RESPONSE_BYTES = 12 * 1024 * 1024
export const STRICT_RUNTIME_INPUTS_VERSION = 'strict_runtime_inputs_v2'
/** `electron/src/main/seasonal/http.js`: initial try plus two retry attempts. */
export const STRICT_TRANSPORT_HTTP_RETRIES = 2
/** `electron/src/main/seasonal/http.js`: 400ms then 800ms. */
export const STRICT_TRANSPORT_RETRY_DELAY_MS = 400
/** A shutdown must never leave a logical request open beyond this small local grace period. */
export const STRICT_TRANSPORT_SHUTDOWN_WAIT_MS = 2_000
/** v11: the status a recorded non-answer is stored and served with (see `servedOperation`'s `unansweredAfterMs`). */
export const UNANSWERED_STATUS = 410
/**
 * The stored body of a recorded non-answer: what the last attempt saw, and (a refusal, F1) why it ended.
 * @param {unknown} lastError @param {string | null} [reason] `STRICT_REFUSED_REASON` for a refused tracker
 */
export function unansweredBody (lastError, reason = null) {
  return new TextEncoder().encode(JSON.stringify({ unanswered: REQUEST_DEFERRED_REASON, ...(reason ? { reason: String(reason) } : {}),
    lastError: String(lastError || 'not_served').slice(0, 200) }))
}
/** Whether a served operation's Response is a recorded non-answer. @param {Uint8Array} bytes @param {number} status */
export function isUnansweredOutcome (status, bytes) {
  if (Number(status) !== UNANSWERED_STATUS) return false
  try { return JSON.parse(new TextDecoder().decode(bytes))?.unanswered === REQUEST_DEFERRED_REASON } catch { return false }
}
/** v11: how often a lane waiting on another lane's claimed key looks for its stored answer. */
const STORE_CLAIM_POLL_MS = 100
/**
 * The egress pool's code for an origin answer it would not keep (an IP literal in it: strict-egress.mjs
 * `STRICT_EGRESS_IP_IN_ANSWER`). The origin DID answer, so it is not a proxy-level failure.
 */
const STRICT_EGRESS_IP_IN_ANSWER_CODE = 'EGRESS_IP_IN_ANSWER'
// v9: nyaa.si stays the primary search and NyaaCacheV2 answers only a failed nyaa.si request
// (the failed record names its fallback in `recoveredBy`); Anime Tosho NEW's Torznab route by
// MAL id runs first; the `.org` archive route is gone; the Anime Tosho hosts sit behind the
// app's circuit breaker, whose refusals are recorded as `host_breaker_open` source failures.
// A nyaa search carries the cascade's nyaa host deadline (`options.deadlineAt`): nyaa.si's own
// timeout (6s) is capped by it, the cache starts only with time left, and a recovery counts
// only when the cache answered before it (nyaaCache.js `nyaaSearchRecovered`).
// v10: Tokyo Toshokan is no longer a source (`searchTokyoTosho` is gone, with its provider
// backoff). Anime Tosho NEW mirrors its anime uploads, and its zero-result answer — a broken
// 17-byte `</channel></rss>` body — parsed as a source failure that deferred entries forever.
// Every other request is exactly v9's.
// v9/v10 routing mirrored the Electron client of master d8aa8c66 (one nyaa.si attempt, then
// NyaaCacheV2). The app no longer has either (auto/app-nocache: nyaaRetry.js retries nyaa.si
// with backoff and otherwise waits for the next poll), and no benchmark records v9/v10 any more:
// `library-search-audit.mjs` always runs v11. Without `deterministic` this transport is the
// legacy contrast its selftests and the R3 contrast use: nyaa.si alone, one attempt, as v10's
// cascade-facing behaviour was when its cache was down. The report still reads recorded v9/v10
// traces, cache routes included (nyaaCache.js `nyaaSearchRecovered`, `classifyNyaaSearchUrl`).
export const STRICT_AUTOGRAB_TRANSPORT_VERSION = 'strict-autograb-transport-v10'
// v11 (`deterministic: true`, what the certified benchmark runs): answer-driven. Every request
// — the search hosts, SeaDex, relations, curated size, scrapes, and the out-of-run fetches
// (ani.zip before the cascade, existence / metadata / scrapes after it) — goes through one
// retry-until-served policy (`scripts/strict-transport-v11.mjs`). nyaa.si is never answered by
// NyaaCacheV2, no host deadline cuts a request, the Anime Tosho breaker is off, the TsukiHime
// route proof lives for one run, and a request that runs out of patience defers its row.
// A caller that bounds its own requests in time (a scrape receipt's window, the metadata
// resolver's budget) first has each answer obtained with `prefetchAnswer` (recorded in the
// out-of-run log, `payload.prefetch`), so its bounded request is a store hit. The report's
// offline re-execution (scripts/strict-replay.mjs) runs this transport over a replay-only store:
// each request gets what its row recorded, refusals and abandoned requests included.
export { STRICT_AUTOGRAB_TRANSPORT_V11 }
// v2 (transport v9 and v10): a `host_breaker_open` skip is a failed source, and a failed nyaa.si
// search its NyaaCacheV2 fallback answered inside the host deadline is not.
export const STRICT_SOURCE_HEALTH_VERSION = 'strict-search-source-health-v2'
export { STRICT_SOURCE_HEALTH_V3 }

const USER_AGENT = 'Shiru-Seasonal-AutoGrab/0.1'
// A credential-bearing name: anywhere in it (api key, token, passkey ...), or exactly one of the
// short tracker/session ids (pid, uid, sid, key) that private trackers put in announce URLs.
const SECRET_KEY = /(?:api[-_]?key|token|secret|password|passkey|authorization|auth)|^(?:pid|uid|sid|key)$/i

/** @param {unknown} value */
function errorMessage (value) {
  return String(value?.message || value || 'unknown_error').replace(/\s+/g, ' ').slice(0, 300)
}

/** Exact retry classification used by Electron's shared seasonal HTTP client. */
function isElectronRetryableError (error) {
  // Electron's `net` exposes connection codes in `message`; Node fetch commonly keeps
  // the same code under `cause`, so include it without widening the production pattern.
  const message = [
    error?.message,
    error?.code,
    error?.cause?.message,
    error?.cause?.code,
    error
  ].filter(Boolean).map(String).join(' ')
  if (/timeout/i.test(message)) return true
  if (/HTTP 5\d\d/.test(message)) return true
  if (/HTTP 429/.test(message)) return true
  return /ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket|network/i.test(message)
}

/** @param {number} ms */
function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function cascadeDeadlineAbort () {
  const error = new Error('cascade_deadline_aborted')
  error.code = 'CASCADE_DEADLINE_ABORTED'
  return error
}

/**
 * Race an operation against an AbortSignal even when a test double ignores `signal`.
 * The real Node fetch also receives the signal, so this actively closes its socket.
 * @template T
 * @param {Promise<T>} promise
 * @param {AbortSignal} signal
 * @returns {Promise<T>}
 */
function abortable (promise, signal) {
  if (signal.aborted) return Promise.reject(signal.reason || cascadeDeadlineAbort())
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      fn(value)
    }
    const onAbort = () => finish(reject, signal.reason || cascadeDeadlineAbort())
    signal.addEventListener('abort', onAbort, { once: true })
    Promise.resolve(promise).then(
      (value) => finish(resolve, value),
      (error) => finish(reject, error)
    )
  })
}

/** @param {number} ms @param {AbortSignal} signal */
function sleepAbortable (ms, signal) {
  return abortable(sleep(ms), signal)
}

/** @param {Promise<any>[]} promises @param {number} ms */
function settleWithin (promises, ms) {
  return new Promise((resolve) => {
    let done = false
    const finish = (value) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => finish(false), ms)
    Promise.allSettled(promises).then(() => finish(true))
  })
}

/**
 * The in-flight and run-claim key of a stored request: its store key, or, for a row-scoped answer,
 * sha256 of (store key, scope), so rows never wait on each other's measurements.
 * @param {string} key @param {unknown} scope
 */
function scopedClaimKey (key, scope) {
  return typeof scope === 'string' && scope ? createHash('sha256').update(`${key}\u0000scope\u0000${scope}`).digest('hex') : key
}

/** @param {Uint8Array} bytes */
function sha256Bytes (bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/** Remove credentials but keep the concrete endpoint and non-secret query semantics replayable. */
function redactUrl (raw) {
  try {
    const url = new URL(String(raw))
    // A URL can carry credentials independently of its query string.  Preserve the
    // endpoint shape for replay without letting a malformed/custom mirror leak them.
    if (url.username) url.username = '[REDACTED]'
    if (url.password) url.password = '[REDACTED]'
    for (const key of [...url.searchParams.keys()]) {
      if (SECRET_KEY.test(key)) url.searchParams.set(key, '[REDACTED]')
    }
    return url.toString()
  } catch {
    return String(raw || '')
      .replace(/([?&](?:api[-_]?key|token|secret|password|passkey|authorization|auth)[^=]*=)[^&\s]*/gi, '$1[REDACTED]')
      .replace(/([?&](?:pid|uid|sid|key)=)[^&\s]*/gi, '$1[REDACTED]')
  }
}

/**
 * The response headers a stored answer keeps (scripts/strict-response-store.mjs), with a redirect
 * target redacted like any recorded URL: a signed or credentialed `Location` is never kept whole.
 * @param {any} headers a `Headers` or a plain object
 */
function storableResponseHeaders (headers) {
  const out = {}
  for (const name of STORED_RESPONSE_HEADERS) {
    const value = typeof headers?.get === 'function' ? headers.get(name) : headers?.[name]
    if (value == null || String(value) === '') continue
    out[name] = name === 'location' || name === 'content-location' ? redactUrl(String(value)) : String(value)
  }
  return out
}

/**
 * Preserve the request shape in the trace without accidentally serialising credentials.
 * @param {any} value
 * @param {string} [key]
 * @param {number} [depth]
 */
function redactValue (value, key = '', depth = 0) {
  if (SECRET_KEY.test(key)) return '[REDACTED]'
  if (value == null || typeof value === 'boolean' || typeof value === 'number') return value
  if (typeof value === 'string') return value.length > 1_000 ? `${value.slice(0, 1_000)}…` : value
  if (depth >= 5) return '[TRUNCATED]'
  if (Array.isArray(value)) return value.slice(0, 50).map((entry) => redactValue(entry, '', depth + 1))
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).slice(0, 100).map(([k, v]) => [k, redactValue(v, k, depth + 1)]))
  }
  return String(value)
}

/** @param {unknown} input */
function globalFetchUrl (input) {
  if (input && typeof input === 'object' && typeof input.url === 'string') return input.url
  return String(input || '')
}

/** @param {unknown} input @param {any} init */
function globalFetchMethod (input, init) {
  return String(init?.method || input?.method || 'GET').trim().toUpperCase() || 'GET'
}

/** @param {unknown} rawUrl @param {unknown} method */
function runtimeInputKind (rawUrl, method) {
  let url
  try { url = new URL(String(rawUrl)) } catch { return 'unknown_global_fetch' }
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  if (host === 'nyaa.tracker.wf' || host === 'sukebei.tracker.wf') {
    const value = String(rawUrl)
    const canonical = value.length <= 1300 &&
      /^http:\/\/(?:nyaa\.tracker\.wf:7777|sukebei\.tracker\.wf:8888)\/scrape\?info_hash=(?:%[A-F\d]{2}){20}(?:&info_hash=(?:%[A-F\d]{2}){20})*$/.test(value)
    if (canonical && String(method || 'GET').trim().toUpperCase() === 'GET') {
      const hashes = value.slice(value.indexOf('?') + 1).split('&').map(term => term.slice('info_hash='.length).replace(/%/g, ''))
      if (hashes.every((hash, index) => index === 0 || hashes[index - 1] < hash)) return 'seeder_scrape'
    }
    return 'unknown_global_fetch'
  }
  if (host === 'releases.moe' && url.pathname === '/api/collections/entries/records') return 'seadex_api'
  if (host === 'raw.githubusercontent.com' &&
      url.pathname === '/erengy/anime-relations/master/anime-relations.txt') return 'anime_relations'
  // `hydrateCuratedUnknownSizes` deliberately only accepts direct torrent-metadata URLs.
  // Keep the trace classifier equally narrow so an unexpected global fetch cannot masquerade
  // as a permitted size hydrate.
  const isCuratedTorrentMetadata =
    /\.torrent(?:[?#]|$)/i.test(url.href) ||
    ((host === 'nyaa.si' || host === 'sukebei.nyaa.si') && /^\/download\/\d+\/?$/i.test(url.pathname)) ||
    ((host === 'animetosho.net' || host === 'animetosho.xyz' || host === 'animetosho.org') && /^\/download\/\d+\/torrent\/?$/i.test(url.pathname))
  // Hydration only performs a GET.  A same-looking endpoint used with a mutating or
  // otherwise unexpected method is not permitted evidence: record it as unknown so the
  // certificate's untraced-fetch gate fails closed rather than blessing it as metadata.
  if (isCuratedTorrentMetadata && String(method || 'GET').trim().toUpperCase() === 'GET') {
    return 'curated_torrent_metadata'
  }
  return 'unknown_global_fetch'
}

/** @param {unknown} headers */
function traceHeaders (headers) {
  if (!headers) return undefined
  try {
    if (typeof headers.entries === 'function') return Object.fromEntries(headers.entries())
    if (Array.isArray(headers)) return Object.fromEntries(headers)
    if (typeof headers === 'object') return headers
  } catch (_) {}
  return String(headers)
}

/** Preserve request intent in a JSON-safe trace without serialising a body or an AbortSignal. */
function traceGlobalFetchOptions (input, init) {
  const source = init && typeof init === 'object' ? init : {}
  const request = input && typeof input === 'object' ? input : {}
  const options = {
    method: globalFetchMethod(input, init),
    ...(source.redirect || request.redirect ? { redirect: source.redirect || request.redirect } : {}),
    ...(source.cache || request.cache ? { cache: source.cache || request.cache } : {}),
    ...(source.credentials || request.credentials ? { credentials: source.credentials || request.credentials } : {}),
    ...(source.mode || request.mode ? { mode: source.mode || request.mode } : {}),
    ...(source.referrerPolicy || request.referrerPolicy ? { referrerPolicy: source.referrerPolicy || request.referrerPolicy } : {}),
    ...((source.signal || request.signal) ? { signal: '[AbortSignal]' } : {})
  }
  const headers = traceHeaders(source.headers || request.headers)
  if (headers != null) options.headers = headers
  if (source.body != null) options.body = `[${typeof source.body}]`
  return redactValue(options)
}

/** @param {number} value @param {number} fallback @param {number} max */
function boundedPositiveInt (value, fallback, max) {
  const n = Math.floor(Number(value))
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback
}

/** @param {any} response @param {number} maxBytes @param {AbortController} controller */
async function readBoundedResponseBytes (response, maxBytes, controller) {
  const declared = Number(response?.headers?.get?.('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    controller.abort()
    const error = new Error(`response_too_large:${declared}>${maxBytes}`)
    error.code = 'response_too_large'
    throw error
  }

  const reader = response?.body?.getReader?.()
  if (!reader) {
    const bytes = new Uint8Array(await abortable(response.arrayBuffer(), controller.signal))
    if (bytes.byteLength > maxBytes) {
      const error = new Error(`response_too_large:${bytes.byteLength}>${maxBytes}`)
      error.code = 'response_too_large'
      throw error
    }
    return bytes
  }

  /** @type {Uint8Array[]} */
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await abortable(reader.read(), controller.signal)
      if (done) break
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value)
      total += chunk.byteLength
      if (total > maxBytes) {
        controller.abort()
        const error = new Error(`response_too_large:${total}>${maxBytes}`)
        error.code = 'response_too_large'
        throw error
      }
      chunks.push(chunk)
    }
  } finally {
    try { reader.releaseLock?.() } catch (_) {}
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/** @param {any} trace */
function cloneTrace (trace) {
  return JSON.parse(JSON.stringify(trace))
}

const SEARCH_TRANSPORT_METHODS = new Set([
  'searchNyaa',
  'searchNyaaTop',
  'searchAnimetosho',
  'searchTorrentio',
  'searchTsukihime',
  // Removed in v10; no current trace asks it. Traces recorded before then still did, and their
  // failures stay source failures rather than vanishing from the health replay.
  'searchTokyoTosho'
])

/** @param {any} request */
function isSearchSourceRequest (request) {
  return SEARCH_TRANSPORT_METHODS.has(String(request?.transportMethod || '')) ||
    (request?.source === 'cascade_runtime_input' && request?.runtimeInput?.kind === 'seadex_api')
}

/**
 * Validate the target binding inside a successful SeaDex body while its bounded response
 * bytes are still available. The production caller deliberately fails soft; the benchmark
 * still needs to distinguish a valid empty result from malformed/wrong-ID input.
 * @param {string} rawUrl
 * @param {Uint8Array} bytes
 */
function seadexSourceValidation (rawUrl, bytes) {
  let targetAnilistId = null
  try {
    const filters = new URL(rawUrl).searchParams.getAll('filter')
    const match = filters.length === 1 ? /^alID=(\d+)$/.exec(filters[0]) : null
    targetAnilistId = match ? Number(match[1]) : null
    if (!Number.isSafeInteger(targetAnilistId) || targetAnilistId <= 0) {
      return { version: 'seadex-source-validation-v1', targetAnilistId: null, valid: false, reason: 'request_target_invalid', entryCount: null }
    }
    const data = JSON.parse(Buffer.from(bytes).toString('utf8'))
    if (!Array.isArray(data?.items)) {
      return { version: 'seadex-source-validation-v1', targetAnilistId, valid: false, reason: 'items_missing', entryCount: null }
    }
    if (data.items.some((entry) => Number(entry?.alID) !== targetAnilistId)) {
      return { version: 'seadex-source-validation-v1', targetAnilistId, valid: false, reason: 'response_target_mismatch', entryCount: data.items.length }
    }
    return { version: 'seadex-source-validation-v1', targetAnilistId, valid: true, reason: null, entryCount: data.items.length }
  } catch (_) {
    return { version: 'seadex-source-validation-v1', targetAnilistId, valid: false, reason: 'invalid_json', entryCount: null }
  }
}

/** @param {any} request @param {any[]} [requests] */
function searchSourceFailureReason (request, requests = []) {
  // A breaker refusal is a skipped request that still left this source unasked.
  if (request?.skipped === HOST_BREAKER_SKIP_REASON) return HOST_BREAKER_SKIP_REASON
  if (request?.skipped) return null
  // A failed nyaa.si search its NyaaCacheV2 fallback answered is a routing event, not a hole.
  if (nyaaSearchRecovered(request, requests)) return null
  if (request?.semanticNotFound?.version === 'tsukihime-semantic-not-found-v1' && typeof request.semanticNotFound.body === 'string' &&
      validTsukihimeRouteProof(request.semanticNotFound.control, request.semanticNotFound.observedAt) &&
      request.status === 404 && request.semanticNotFound.url === request.url &&
      sha256Bytes(Buffer.from(request.semanticNotFound.body)) === request.sha256 &&
      tsukihimeSemantic404(request.url, request.status, request.semanticNotFound.body, { route: tsukihimeRoute(request.url), valid: true })) return null
  if (request?.timeout === true) return 'timeout'
  if (request?.ok !== true) return String(request?.error || `http_${request?.status ?? 'failure'}`)
  if (String(request?.error || '')) return String(request.error)
  if (request?.runtimeInput?.kind === 'seadex_api' && request?.sourceValidation?.valid !== true) {
    return String(request?.sourceValidation?.reason || 'seadex_source_unvalidated')
  }
  return null
}

/**
 * A healthy empty search is evidence. An empty pool assembled while even one attempted
 * source failed is not: it is a retryable observation about network health, not the matcher.
 * @param {any} trace
 */
export function strictSearchSourceHealth (trace) {
  const all = Array.isArray(trace?.requests) ? trace.requests : []
  if (trace?.version === STRICT_AUTOGRAB_TRANSPORT_V11) {
    const counted = all.filter((request) => isSearchSourceRequest(request) && answerDrivenSearchCounted(request))
    const failures = counted.flatMap((request) => {
      const reason = answerDrivenSearchFailureReason(request)
      return reason == null ? [] : [{ requestId: Number(request?.id), host: String(request?.host || ''), reason }]
    })
    if (counted.length === 0) failures.push({ requestId: null, host: null, reason: 'no_search_source_requests' })
    return {
      version: STRICT_SOURCE_HEALTH_V3,
      verdict: failures.length ? 'unproven' : 'healthy',
      requestIds: counted.map((request) => Number(request.id)),
      failures
    }
  }
  const requests = all.filter((request) => isSearchSourceRequest(request) &&
    (!request?.skipped || request.skipped === HOST_BREAKER_SKIP_REASON))
  const failures = requests.flatMap((request) => {
    const reason = searchSourceFailureReason(request, all)
    return reason == null
      ? []
      : [{ requestId: Number(request?.id), host: String(request?.host || ''), reason }]
  })
  if (requests.length === 0) {
    failures.push({ requestId: null, host: null, reason: 'no_search_source_requests' })
  }
  return {
    // Traces recorded before v9 (rebuilt by the report's fixtures) keep the v1 label they
    // were recorded with; neither of the v2 rules can occur in them.
    version: trace?.version === 'strict-autograb-transport-v8' ? 'strict-search-source-health-v1' : STRICT_SOURCE_HEALTH_VERSION,
    verdict: failures.length ? 'unproven' : 'healthy',
    requestIds: requests.map((request) => Number(request.id)),
    failures
  }
}

/**
 * A Node transport object shaped exactly like the seasonal preload search methods.
 *
 * Each method resolves to `{ ok, items }`; `searchAnimetosho` additionally preserves the
 * preload's `anidbAid` enrichment. Error behaviour follows the Electron IPC boundary:
 * fetch or parse failures report `ok:false`, while the full evidence is retained in
 * `getTrace()` for independent source-health replay.
 *
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   rawFetchImpl?: typeof fetch,
 *   timeoutMs?: number,
 *   maxResponseBytes?: number,
 *   userAgent?: string,
 *   now?: () => number,
 *   deterministic?: boolean,
 *   servedRetryPolicy?: Record<string, number>,
 *   sleepImpl?: (ms: number) => Promise<void>,
 *   random?: () => number,
 *   responseStore?: any,
 *   hostPacer?: { acquire: (host: string, signal?: AbortSignal | null) => Promise<() => void> } | null,
 *   egress?: { choices?: (host: string) => (() => string[]) | null, route?: (host: string) => string | null,
 *     noteOutcome?: (outcome: any) => void, fetch: (request: any) => Promise<Response> } | null,
 *   torrentCache?: { candidate: (url: string) => boolean, lookup: (url: string) => Promise<any>,
 *     remember: (url: string, bytes: Uint8Array) => Promise<boolean> } | null,
 *   seadexDatabase?: { handles: (url: string) => boolean, responseFor: (url: string) => Promise<Uint8Array> } | null
 * }} [opts]  `deterministic: true` records transport v11 (answer-driven, see the version
 *   notes above); without it the transport is exactly v10. `servedRetryPolicy`, `sleepImpl`
 *   and `random` are test seams for v11 (a certified trace must carry the default policy).
 *   `responseStore` (scripts/strict-response-store.mjs) and `hostPacer`
 *   (scripts/strict-host-pacing.mjs) are v11 only; `useAnswerStore` sets them later.
 *   Benchmark egress pool (C2 of SPEC-CONCURRENCY.md, v11 only, `--egress-pool`): `egress` is one
 *   show's view of the pool (`.local/scripts/strict-egress.mjs`): a network attempt to a pooled host
 *   goes out through one of `egress.choices(host)`, the one the run's pacer grants first (speed pass
 *   S1: any free IP; its label is recorded as the request's `egress`), and takes that egress's pacing
 *   slot (an egress with only `route(host)` keeps a single binding); `torrentCache` serves a `.torrent` from the cross-run store instead
 *   of the network; `seadexDatabase` answers a per-show SeaDex request from the run's one listing.
 *   The egress and the SeaDex listing never change which requests are made or which answers are
 *   used. The torrent store is the one documented deviation: an immutable nyaa `/download/<id>.torrent`
 *   is answered with the bytes an earlier run was served for that URL (verified against their info
 *   hash), even if nyaa has deleted the torrent since; such an answer is recorded with
 *   `store.from: 'torrent-store'` and `torrentStore.infoHash`, stored in this run's response store
 *   (so a resume, a pinned rerun and the re-execution read the same bytes), and whether the torrent
 *   still exists is the delivery walk's own fresh nyaa view check, which is never answered from it.
 */
export function createStrictAutoGrabTransport (opts = {}) {
  // Capture both before `install()` wraps global fetch. Adapter calls deliberately keep this
  // reference so their own IPC-shaped requests never recurse through the runtime-input
  // tracer. `rawFetchImpl` is a separate seam for no-network wrapper self-tests.
  const fetchImpl = opts.fetchImpl || globalThis.fetch
  const rawFetchImpl = opts.rawFetchImpl || globalThis.fetch
  if (typeof fetchImpl !== 'function') throw new Error('strict_transport_fetch_unavailable')
  if (typeof rawFetchImpl !== 'function') throw new Error('strict_transport_raw_fetch_unavailable')
  const timeoutMs = boundedPositiveInt(opts.timeoutMs, STRICT_TRANSPORT_DEFAULT_TIMEOUT_MS, 60_000)
  const maxResponseBytes = boundedPositiveInt(
    opts.maxResponseBytes,
    STRICT_TRANSPORT_DEFAULT_MAX_RESPONSE_BYTES,
    64 * 1024 * 1024
  )
  const userAgent = String(opts.userAgent || USER_AGENT)
  const now = typeof opts.now === 'function' ? opts.now : Date.now
  const deterministic = opts.deterministic === true
  const servedPolicy = deterministic ? servedRetryPolicy(opts.servedRetryPolicy || {}) : null
  const sleepImpl = typeof opts.sleepImpl === 'function' ? opts.sleepImpl : sleep
  const random = typeof opts.random === 'function' ? opts.random : Math.random
  const transportVersion = deterministic ? STRICT_AUTOGRAB_TRANSPORT_V11 : STRICT_AUTOGRAB_TRANSPORT_VERSION
  // The app's Anime Tosho feed breaker (electron/src/main/seasonal/animetosho.js): three
  // consecutive failures skip feed.animetosho.net for ten minutes. Process state, shared across target runs. Never
  // consulted by v11: a breaker carries one row's failures into the next.
  const hostBreaker = createHostCircuitBreaker({ ...ANIMETOSHO_HOST_BREAKER, now })
  // v11 (R5): the run's durable response store, consulted before the network and fed every
  // answer the network serves, and the run's per-host pacer for network attempts.
  if (!deterministic && (opts.responseStore || opts.hostPacer)) throw new Error('strict_transport_answer_store_requires_v11')
  let responseStore = opts.responseStore || null
  let hostPacer = opts.hostPacer || null
  if (!deterministic && (opts.egress || opts.torrentCache || opts.seadexDatabase)) throw new Error('strict_transport_egress_requires_v11')
  const egress = opts.egress || null
  const torrentCache = opts.torrentCache || null
  const seadexDatabase = opts.seadexDatabase || null
  /**
   * Network requests of this process in flight per store key (identical requests wait for the
   * first). One map per process: the in-process concurrent benchmark gives every show its own
   * transport and passes them all the run's one map (`opts.storeInflight`), so two shows asking
   * the same key at once still get exactly one network answer.
   */
  const storeInflight = opts.storeInflight instanceof Map ? opts.storeInflight : new Map()
  // v11: requests made outside a cascade run (ani.zip before it, verification after it), until
  // the probe takes them with `takeOutOfRunTrace()`.
  let outOfRun = null
  let lastClosedRunId = null
  const resetOutOfRun = () => {
    outOfRun = deterministic
      ? { version: STRICT_OUT_OF_RUN_TRANSPORT_VERSION, retryPolicy: { ...servedPolicy }, requests: [], deferred: null,
          ...(responseStore ? { responseStore: responseStore.describe() } : {}) }
      : null
    lastClosedRunId = null
  }
  resetOutOfRun()
  /** v11: one TsukiHime route-proof requester per run, so no proof outlives its row. */
  let runTsukihimeText = null
  /** v11, live store: answers about the present count only from this row's probe on (`freshLookup`). */
  let freshnessFloor = null
  /**
   * The row whose probe is running (`takeOutOfRunTrace({ rowStart, rowId })`). An answer about the
   * present (`freshLookup`) is stored for this row and served to this row only, in a live run and
   * in a pinned run of it: two rows that measure one tracker or one view each keep their own.
   */
  let freshnessScope = null
  /** @type {Map<string, any>} */
  const runs = new Map()
  /** @type {Map<string, Map<number, any>>} */
  const pendingByRun = new Map()
  let activeRunId = null
  // Once a run closes, late work abandoned by cascade's host timeout must not start a
  // fresh implicit trace (or, worse, send a second invisible request).
  let acceptingRequests = true
  let nextRun = 0
  /** The run number in a run id: this transport's own counter, or the process's (`opts.nextRunNumber`, one per show transport). */
  const nextRunNumber = typeof opts.nextRunNumber === 'function' ? opts.nextRunNumber : () => ++nextRun
  let installedGlobalFetch = null
  let globalFetchWrapper = null

  function beginRun (meta = {}) {
    if (activeRunId) throw new Error(`strict_transport_run_already_active:${activeRunId}`)
    const id = String(meta?.runId || `strict-${now()}-${nextRunNumber()}`)
    if (runs.has(id)) throw new Error(`strict_transport_duplicate_run_id:${id}`)
    const trace = {
      version: transportVersion,
      runId: id,
      startedAt: new Date(now()).toISOString(),
      endedAt: null,
      meta: redactValue(meta),
      // v11: the per-attempt timeout; no request carries a host deadline.
      requestDeadlineMs: deterministic ? servedPolicy.attemptTimeoutMs : timeoutMs,
      maxResponseBytes,
      ...(deterministic ? { retryPolicy: { ...servedPolicy }, deferred: null } : {}),
      ...(responseStore ? { responseStore: responseStore.describe() } : {}),
      requests: [],
      runtimeInputs: {
        version: STRICT_RUNTIME_INPUTS_VERSION,
        maxResponseBytes: STRICT_RUNTIME_INPUT_MAX_RESPONSE_BYTES,
        requestIds: [],
        untracedFetches: 0
      }
    }
    runs.set(id, trace)
    pendingByRun.set(id, new Map())
    activeRunId = id
    acceptingRequests = true
    if (deterministic) runTsukihimeText = createRunTsukihimeText()
    return id
  }

  function activeTrace () {
    if (!activeRunId) {
      if (!acceptingRequests) throw cascadeDeadlineAbort()
      beginRun({ implicit: true })
    }
    const trace = runs.get(activeRunId)
    if (!trace || trace.closing) throw cascadeDeadlineAbort()
    return trace
  }

  /** @param {string} [runId] */
  function getTrace (runId = activeRunId || undefined) {
    const trace = runs.get(runId)
    return trace ? cloneTrace(trace) : null
  }

  function releaseRun (runId) {
    const trace = runs.get(runId)
    if (!trace?.endedAt) throw new Error('strict_transport_release_requires_closed_run')
    runs.delete(runId)
    pendingByRun.delete(runId)
  }

  /** @param {any} state @param {Error} reason */
  function abortPendingRequest (state, reason) {
    if (state.shutdown.signal.aborted) return
    state.shutdown.abort(reason)
    try { state.attemptController?.abort(reason) } catch (_) {}
  }

  /** @param {any} state @param {string} reason */
  function terminalAbortAttempt (state, reason) {
    const { record } = state
    if (record.retryPolicy?.kind === SERVED_RETRY_POLICY_KIND) return servedTerminalAbortAttempt(state)
    const last = record.attempts.at(-1)
    // An active fetch has a real attempt to close.  Do not manufacture a second record
    // for it: the terminal result belongs to the request that was actually on the wire.
    if (last && !last.finishedAt) {
      const finishedAt = new Date(now()).toISOString()
      last.ok = false
      last.timeout = true
      last.error = reason
      last.retryable = false
      last.retryDelayMs = null
      last.finishedAt = finishedAt
      last.durationMs = Math.max(0, now() - state.attemptStarted)
      return last
    }
    // A cascade timeout can instead arrive in Electron's 400/800ms retry sleep.  Preserve
    // the completed 429/5xx response as evidence, then append one explicit non-network
    // terminal event.  `attempt` means the next attempted slot, not a fabricated request;
    // reporters can therefore distinguish it from a fourth HTTP retry.
    if (last?.terminal === reason && last.finishedAt) return last
    const finishedAt = new Date(now()).toISOString()
    const maxAttempts = Math.max(1, Number(record.retryPolicy?.retries || 0) + 1)
    const terminal = {
      terminal: reason,
      attempt: record.attempts.length + 1,
      maxAttempts,
      startedAt: finishedAt,
      finishedAt,
      durationMs: 0,
      status: null,
      byteLength: null,
      sha256: null,
      ok: false,
      timeout: true,
      error: reason,
      retryable: false,
      retryDelayMs: null
    }
    record.attempts.push(terminal)
    return terminal
  }

  /** @param {any} state @param {string} reason */
  function forceFinalizePendingRequest (state, reason) {
    if (state.sealed) return
    const finishedAt = new Date(now()).toISOString()
    const attempt = terminalAbortAttempt(state, reason)
    state.sealed = true
    state.record.status = attempt.status
    state.record.byteLength = attempt.byteLength
    state.record.sha256 = attempt.sha256
    state.record.ok = false
    state.record.timeout = true
    state.record.error = reason
    state.record.finishedAt = finishedAt
    state.record.durationMs = Math.max(0, now() - state.started)
    state.record.attemptCount = state.record.attempts.length
  }

  /**
   * Close a trace only after its in-flight transport work has been aborted and settled.
   * This is asynchronous by design: callers must `await endRun()` before persisting a
   * certified result, otherwise cascade's own host timeout can leave a live fetch behind.
   * @param {string} [runId]
   */
  async function endRun (runId = activeRunId || undefined) {
    const id = String(runId || '')
    const trace = runs.get(id)
    if (!trace) throw new Error(`strict_transport_unknown_run:${id || '(none)'}`)
    if (trace.endedAt) return cloneTrace(trace)
    trace.closing = true
    acceptingRequests = false
    const pending = [...(pendingByRun.get(id)?.values() || [])]
    const reason = cascadeDeadlineAbort()
    for (const state of pending) abortPendingRequest(state, reason)
    if (pending.length) {
      const completed = await settleWithin(
        pending.map((state) => state.promise),
        STRICT_TRANSPORT_SHUTDOWN_WAIT_MS
      )
      // A compliant Node fetch settles on AbortSignal immediately.  The force path is for
      // a broken test double/transport; sealing prevents it from mutating a saved trace if
      // it resolves after this bounded grace period.
      if (!completed) {
        for (const state of pending) forceFinalizePendingRequest(state, 'cascade_deadline_aborted')
      }
      // An abort can land during a retry delay, after an attempt has already finished.
      // It still needs a closed logical record even though there is no live HTTP attempt
      // to receive the timeout result.
      for (const state of pending) {
        if (!state.record.finishedAt) forceFinalizePendingRequest(state, 'cascade_deadline_aborted')
      }
    }
    // A raw fetch can be launched concurrently by the curated-size pool. Preserve a stable
    // manifest order independent of completion order, and make every listed ID auditable
    // against exactly one `source: cascade_runtime_input` request record.
    trace.runtimeInputs?.requestIds?.sort((a, b) => Number(a) - Number(b))
    trace.sourceHealth = strictSearchSourceHealth(trace)
    if (!trace.endedAt) trace.endedAt = new Date(now()).toISOString()
    if (activeRunId === id) activeRunId = null
    if (deterministic) {
      lastClosedRunId = id
      runTsukihimeText = null
    }
    return cloneTrace(trace)
  }

  /**
   * Execute a bounded, evidence-recorded HTTP GET.  The returned body is held only long
   * enough to invoke the shared production parser; normal traces retain its digest, never
   * the body itself.
   */
  async function getText ({ host, transportMethod, url, payload = {}, options = {}, retry = true, allowHttp404 = false, requestTimeoutCapMs = null }) {
    // `requestTimeoutCapMs`: a tighter per-request bound from the caller (a v10 nyaa search's host deadline).
    const requestTimeoutMs = Number(requestTimeoutCapMs) > 0
      ? Math.min(timeoutMs, Number(requestTimeoutCapMs))
      : timeoutMs
    const deadlineAt = host === 'animetosho' && Number.isFinite(options.deadlineAt)
      ? options.deadlineAt : null
    const hostDeadlineAbort = () => Object.assign(new Error('host_deadline_aborted'), { code: 'HOST_DEADLINE_ABORTED' })
    const trace = activeTrace()
    const record = {
      id: trace.requests.length + 1,
      host,
      method: 'GET',
      transportMethod,
      url: redactUrl(url),
      request: {
        payload: redactValue(payload),
        options: redactValue(options)
      },
      startedAt: new Date(now()).toISOString(),
      finishedAt: null,
      durationMs: null,
      status: null,
      byteLength: null,
      sha256: null,
      // A failed/unparsed index response proves zero usable rows; successful callers
      // replace this with the shared parser's mapped item count before endRun persists it.
      parsedItemCount: 0,
      ok: false,
      timeout: false,
      error: null,
      retryPolicy: retry
        ? {
            kind: 'electron_http_fetchText_v1',
            retries: STRICT_TRANSPORT_HTTP_RETRIES,
            baseDelayMs: STRICT_TRANSPORT_RETRY_DELAY_MS
          }
        : { kind: 'no_retry', retries: 0, baseDelayMs: 0 },
      attemptCount: 0,
      attempts: []
    }
    trace.requests.push(record)
    const started = now()
    const state = {
      started,
      attemptStarted: started,
      record,
      runId: trace.runId,
      shutdown: new AbortController(),
      attemptController: null,
      promise: null,
      sealed: false,
      settled: false
    }

    /** @param {any} attempt */
    const mirrorFinalAttempt = (attempt) => {
      if (state.sealed) return
      record.status = attempt.status
      record.byteLength = attempt.byteLength
      record.sha256 = attempt.sha256
      record.ok = attempt.ok
      record.timeout = attempt.timeout
      record.error = attempt.error
      record.attemptCount = record.attempts.length
    }

    /** @param {any} attempt */
    const finishLogicalRequest = (attempt) => {
      if (state.sealed) return
      mirrorFinalAttempt(attempt)
      record.finishedAt = new Date(now()).toISOString()
      record.durationMs = Math.max(0, now() - started)
    }

    /** @param {number} number @param {number} maxAttempts */
    const executeAttempt = async (number, maxAttempts) => {
      const attempt = {
        attempt: number,
        maxAttempts,
        startedAt: new Date(now()).toISOString(),
        finishedAt: null,
        durationMs: null,
        status: null,
        byteLength: null,
        sha256: null,
        ok: false,
        timeout: false,
        error: null,
        retryable: null,
        retryDelayMs: null
      }
      record.attempts.push(attempt)
      state.attemptStarted = now()
      const controller = new AbortController()
      state.attemptController = controller
      const abortForShutdown = () => controller.abort(state.shutdown.signal.reason || cascadeDeadlineAbort())
      state.shutdown.signal.addEventListener('abort', abortForShutdown, { once: true })
      const timer = setTimeout(() => controller.abort(new Error(`timeout:${requestTimeoutMs}ms`)), requestTimeoutMs)
      timer.unref?.()
      try {
        const response = await abortable(fetchImpl(url, {
          method: 'GET',
          headers: {
            'User-Agent': userAgent,
            Accept: 'application/json, application/rss+xml, application/xml, text/plain, */*'
          },
          signal: controller.signal
        }), controller.signal)
        if (state.sealed) throw cascadeDeadlineAbort()
        attempt.status = Number.isFinite(Number(response?.status)) ? Number(response.status) : null
        const bytes = await readBoundedResponseBytes(response, maxResponseBytes, controller)
        if (state.sealed) throw cascadeDeadlineAbort()
        if (deadlineAt != null && now() >= deadlineAt) {
          abortPendingRequest(state, hostDeadlineAbort())
          throw hostDeadlineAbort()
        }
        attempt.byteLength = bytes.byteLength
        attempt.sha256 = sha256Bytes(bytes)
        if (allowHttp404 && response?.status === 404) {
          attempt.error = 'HTTP 404'
          return { text: new TextDecoder().decode(bytes), attempt }
        }
        if (!response?.ok) throw new Error(`HTTP ${response?.status || 0}`)
        attempt.ok = true
        return { text: new TextDecoder().decode(bytes), attempt }
      } catch (error) {
        const shutdownError = state.shutdown.signal.aborted ? state.shutdown.signal.reason : error
        const cascadeAborted = shutdownError?.code === 'CASCADE_DEADLINE_ABORTED'
        const hostAborted = shutdownError?.code === 'HOST_DEADLINE_ABORTED'
        const finalError = hostAborted ? hostDeadlineAbort() : cascadeAborted ? cascadeDeadlineAbort() : error
        if (!state.sealed) {
          const message = errorMessage(finalError)
          attempt.timeout = hostAborted || cascadeAborted || (controller.signal.aborted && (/timeout/i.test(message) || /abort/i.test(message)))
          attempt.error = message
        }
        throw finalError
      } finally {
        clearTimeout(timer)
        state.shutdown.signal.removeEventListener('abort', abortForShutdown)
        if (state.attemptController === controller) state.attemptController = null
        if (!state.sealed) {
          attempt.finishedAt = new Date(now()).toISOString()
          attempt.durationMs = Math.max(0, now() - state.attemptStarted)
        }
      }
    }

    const maxAttempts = retry ? STRICT_TRANSPORT_HTTP_RETRIES + 1 : 1
    // The error an earlier attempt failed with on its own (its own timeout, a 5xx). A host
    // deadline that then cuts the retry short carries it as `hostFailure`, exactly like
    // electron http.js, so the Anime Tosho breaker counts a stalled host (providerHealth.js).
    let ownFailure = null
    const withOwnFailure = (error) => {
      if (error?.code === 'HOST_DEADLINE_ABORTED' && ownFailure && !error.hostFailure) error.hostFailure = ownFailure
      return error
    }
    const execute = async () => {
      try {
        let lastError = null
        for (let number = 1; number <= maxAttempts; number++) {
          if (deadlineAt != null && now() >= deadlineAt && !state.shutdown.signal.aborted) abortPendingRequest(state, hostDeadlineAbort())
          if (state.shutdown.signal.aborted) throw state.shutdown.signal.reason || cascadeDeadlineAbort()
          try {
            const result = await executeAttempt(number, maxAttempts)
            finishLogicalRequest(result.attempt)
            return { text: result.text, record }
          } catch (error) {
            lastError = error
            if (!['HOST_DEADLINE_ABORTED', 'CASCADE_DEADLINE_ABORTED'].includes(error?.code)) ownFailure = error
            const attempt = record.attempts.at(-1)
            const retryable = !state.shutdown.signal.aborted && isElectronRetryableError(error)
            if (attempt && !state.sealed) {
              attempt.retryable = retryable
              mirrorFinalAttempt(attempt)
            }
            if (retryable && number < maxAttempts) {
              const delay = STRICT_TRANSPORT_RETRY_DELAY_MS * number
              if (attempt && !state.sealed) attempt.retryDelayMs = delay
              await sleepAbortable(delay, state.shutdown.signal)
              continue
            }
            if (attempt) finishLogicalRequest(attempt)
            throw error
          }
        }
        throw lastError || new Error('strict_transport_request_failed')
      } catch (error) {
        // A cascade host timeout can abort during the 400/800ms retry pause.  There is no
        // active HTTP attempt in that instant, but the logical request must still close
        // explicitly rather than leaking null terminal fields into a persisted trace.
        if (!record.finishedAt && !state.sealed) {
          if (state.shutdown.signal.aborted || error?.code === 'CASCADE_DEADLINE_ABORTED') {
            finishLogicalRequest(terminalAbortAttempt(state, state.shutdown.signal.reason?.code === 'HOST_DEADLINE_ABORTED'
              ? 'host_deadline_aborted' : 'cascade_deadline_aborted'))
          } else {
            const attempt = record.attempts.at(-1)
            if (attempt) finishLogicalRequest(attempt)
          }
        }
        throw withOwnFailure(error)
      }
    }

    const hostTimer = deadlineAt == null ? null : setTimeout(() => abortPendingRequest(state, hostDeadlineAbort()), Math.max(0, deadlineAt - now()))
    hostTimer?.unref?.()
    state.promise = execute()
    pendingByRun.get(trace.runId)?.set(record.id, state)
    try {
      return await state.promise
    } finally {
      clearTimeout(hostTimer)
      state.settled = true
      pendingByRun.get(trace.runId)?.delete(record.id)
    }
  }

  // —— v11: retry until served ——————————————————————————————————————————————————————

  /** @param {number} number */
  function servedAttempt (number) {
    return {
      attempt: number,
      // Unbounded: patience, not a count, ends a request.
      maxAttempts: null,
      startedAt: new Date(now()).toISOString(),
      finishedAt: null,
      durationMs: null,
      status: null,
      byteLength: null,
      sha256: null,
      ok: false,
      timeout: false,
      error: null,
      retryable: false,
      retryDelayMs: null,
      backoffMs: null,
      retryAfterMs: null
    }
  }

  /**
   * `endRun` closing a served request: the live attempt is closed as aborted, or, when the
   * close lands in a retry delay, one explicit terminal entry is appended (never a fake retry).
   * @param {any} state
   */
  function servedTerminalAbortAttempt (state, reason = CASCADE_ABORT_TERMINAL) {
    const { record } = state
    const last = record.attempts.at(-1)
    const finishedAt = new Date(now()).toISOString()
    const timeout = reason === CASCADE_ABORT_TERMINAL
    if (last && !last.finishedAt) {
      Object.assign(last, { ok: false, timeout, error: reason, retryable: false,
        retryDelayMs: null, backoffMs: null, retryAfterMs: null, finishedAt,
        durationMs: Math.max(0, Math.round(now() - state.attemptStarted)) })
      return last
    }
    if (last?.terminal) return last
    // Nothing is live: the close landed before the first attempt or in a retry delay.
    if (last && last.retryDelayMs == null && record.attempts.length) return last
    const terminal = {
      ...servedAttempt(record.attempts.length + 1),
      terminal: reason,
      startedAt: finishedAt,
      finishedAt,
      durationMs: 0,
      timeout,
      error: reason
    }
    record.attempts.push(terminal)
    return terminal
  }

  function callerAbortError () {
    return Object.assign(new Error(CALLER_ABORT_TERMINAL), { code: 'CALLER_ABORTED', servedRetryable: false })
  }

  /** @param {any} record */
  function requestDeferredError (record) {
    return Object.assign(new Error(`request_deferred:${REQUEST_DEFERRED_REASON}`), {
      code: 'STRICT_REQUEST_DEFERRED', servedRetryable: false, requestId: record?.id ?? null
    })
  }

  function runDeferredError () {
    return Object.assign(new Error(`request_deferred:${RUN_DEFERRED_SKIP_REASON}`), {
      code: 'STRICT_RUN_DEFERRED', servedRetryable: false
    })
  }

  /** @param {any} log a run trace or the out-of-run log @param {any} record @param {string} [reason] */
  function markDeferred (log, record, reason = REQUEST_DEFERRED_REASON) {
    if (!log.deferred) log.deferred = { requestId: record.id, host: record.host, reason }
  }

  function newRequestState (record, runId) {
    const started = now()
    return { started, attemptStarted: started, record, runId, shutdown: new AbortController(),
      attemptController: null, promise: null, sealed: false, settled: false }
  }

  /**
   * One logical request under the served policy. `classify(response, bytes)` decides each
   * answered attempt: `served` (a 2xx that parsed), `answer` (a definitive non-2xx the caller
   * interprets), `fail` (a definitive answer the caller cannot use) or `retry` (with its error).
   * Timeouts and network errors retry; a delay that would end past patience defers the request.
   *
   * Two things end a request early, each recorded explicitly: the run closing (`endRun`, the
   * `cascade_deadline_aborted` terminal) and the caller's own abort signal (`caller_aborted`),
   * as in v10. Answer-driven callers pass no timeout signal; a caller that keeps its own budget
   * (a tracker scrape's) still owns it, and its receipt says so.
   * @param {{
   *   state: any,
   *   doFetch: (signal: AbortSignal) => Promise<any>,
   *   maxBytes: number,
   *   evidenceFromClone: boolean,
   *   classify: (response: any, bytes: Uint8Array) => { outcome: 'served'|'answer'|'fail'|'retry', error?: string|null, value?: any },
   *   onDeferred: (record: any) => void,
   *   callerSignal?: AbortSignal | null,
   *   storeRequest?: { key: string, method: string, rawUrl: string, url: string } | null,
   *   pacingHost?: string
   * }} spec  `storeRequest` makes the request a stored answer (R5): the run's store, then the
   *   reuse store, answer it before the network does, and a network answer worth keeping is
   *   stored. `pacingHost` names the host whose politeness budget each network attempt takes.
   * @returns {Promise<{ value: any, response: any, attempt: any }>}
   */
  async function servedExchange ({ state, doFetch, maxBytes, evidenceFromClone, classify, onDeferred, callerSignal = null,
    storeRequest = null, pacingHost = '', unansweredAfterMs = null, refusalIsOutcome = false, egressRequest = null }) {
    const { record } = state
    const caller = callerSignal && typeof callerSignal.addEventListener === 'function' ? callerSignal : null
    // A caller's own abort reaches it with its own reason, exactly as a v10 forwarded fetch
    // rejects, so its receipts do not change; the record names it `caller_aborted`.
    let callerAborted = false
    const callerError = () => {
      callerAborted = true
      return caller?.reason instanceof Error ? caller.reason : callerAbortError()
    }
    const mirror = (attempt) => {
      if (state.sealed) return
      record.status = attempt.status
      record.byteLength = attempt.byteLength
      record.sha256 = attempt.sha256
      record.ok = attempt.ok
      record.timeout = attempt.timeout
      record.error = attempt.error
      record.attemptCount = record.attempts.length
    }
    const finish = (attempt) => {
      if (state.sealed) return
      mirror(attempt)
      record.finishedAt = new Date(now()).toISOString()
      record.durationMs = Math.max(0, Math.round(now() - state.started))
    }
    const wakeSignal = () => caller ? AbortSignal.any([state.shutdown.signal, caller]) : state.shutdown.signal
    const rethrowWake = (error) => {
      if (!state.shutdown.signal.aborted && caller?.aborted) throw callerError()
      throw error
    }
    // R5: a stored answer is served exactly as the network served it: one attempt, its status
    // and body digest, parsed by the same `classify`. A stored body this commit's parser refuses
    // is not an answer for it; the network is asked instead.
    // Identical requests of this process in flight at once: the first claims the key and asks
    // the network; the others wait for it, then take its stored answer (or ask themselves when
    // it was not served). The claim is taken synchronously, before anything awaits.
    // A request whose answer is row-scoped (an answer about the present, `freshLookup`) can never
    // be served another row's answer, so it never waits for another row's request of the same URL:
    // its in-flight and run claims are keyed by (store key, scope).
    const inflightKey = storeRequest ? scopedClaimKey(storeRequest.key, storeRequest.lookup?.scope) : null
    let claim = null
    const claimKey = () => {
      if (!storeRequest || !responseStore || storeInflight.has(inflightKey)) return
      let done = () => {}
      const settled = new Promise(resolve => { done = resolve })
      claim = { settled, done }
      storeInflight.set(inflightKey, settled)
    }
    const releaseClaim = () => {
      if (!claim) return
      if (storeInflight.get(inflightKey) === claim.settled) storeInflight.delete(inflightKey)
      claim.done()
      claim = null
    }
    const pending = storeRequest && responseStore ? storeInflight.get(inflightKey) || null : null
    if (!pending) claimKey()
    // Across processes (lanes, R5): the run-wide claim on asking the network for this key. A
    // lane that misses a key another lane is asking waits for that lane's stored answer, so a
    // key has exactly one network answer, and every lane, pass and reader serves that one.
    let runClaimHeld = false
    const runClaims = !!storeRequest && !!responseStore && typeof responseStore.claim === 'function'
    const checkWake = () => {
      if (state.shutdown.signal.aborted) throw state.shutdown.signal.reason || cascadeDeadlineAbort()
      if (caller?.aborted) throw callerError()
    }
    const lookupOrClaim = async () => {
      for (;;) {
        checkWake()
        const hit = responseStore.lookup(storeRequest.key, storeRequest.lookup)
        if (hit || !runClaims || runClaimHeld) return hit
        if (responseStore.claim(inflightKey)) {
          runClaimHeld = true
          // Indexed between the miss and the claim: the other writer's answer is the key's.
          const late = responseStore.lookup(storeRequest.key, storeRequest.lookup)
          if (late) {
            responseStore.releaseClaim(inflightKey)
            runClaimHeld = false
          }
          return late
        }
        // Another live writer is asking: wait for its answer (or for its claim to go away).
        while (responseStore.claimHeld(inflightKey) && !responseStore.lookup(storeRequest.key, storeRequest.lookup)) {
          try { await abortable(sleep(STORE_CLAIM_POLL_MS), wakeSignal()) } catch (error) { rethrowWake(error) }
          checkWake()
        }
      }
    }
    const fromStore = async () => {
      if (!storeRequest || !responseStore) return null
      if (pending) {
        try { await abortable(pending, wakeSignal()) } catch (error) { rethrowWake(error) }
      }
      checkWake()
      const hit = await lookupOrClaim()
      if (!hit) {
        if (pending) claimKey()
        return null
      }
      if (hit.replay) return replayRecordedOutcome(hit.replay)
      const response = storedResponse(hit.entry, hit.bytes, storeRequest.rawUrl)
      let verdict = null
      try { verdict = classify(response, hit.bytes) } catch (_) { verdict = null }
      if (!verdict || (verdict.outcome !== 'served' && verdict.outcome !== 'answer')) return null
      const attempt = servedAttempt(1)
      Object.assign(attempt, {
        finishedAt: attempt.startedAt,
        durationMs: 0,
        status: hit.entry.status,
        byteLength: hit.bytes.byteLength,
        sha256: hit.entry.bodySha256,
        ok: verdict.outcome === 'served',
        error: verdict.outcome === 'served' ? null : String(verdict.error || `HTTP ${hit.entry.status}`)
      })
      record.attempts.push(attempt)
      record.store = { version: RESPONSE_STORE_VERSION, key: storeRequest.key, bodySha256: hit.entry.bodySha256,
        from: hit.from, fetchedAt: hit.entry.fetchedAt }
      finish(attempt)
      return { value: verdict.value, response, attempt }
    }
    // R6: the report's offline re-execution (a replay-only store) reproduces how a recorded request
    // that got no stored answer ended: the same refusal, or, for a request its caller (or the run's
    // close) abandoned, waiting until that happens again. Never used by a probe.
    const replayRecordedOutcome = async (outcome) => {
      const attempt = servedAttempt(1)
      record.attempts.push(attempt)
      record.attemptCount = record.attempts.length
      state.attemptStarted = now()
      if (outcome.kind === 'abandoned') {
        const waitMs = Number(responseStore.abandonedWaitMs) > 0 ? Number(responseStore.abandonedWaitMs) : 120_000
        let timer = null
        const unanswered = new Promise((resolve) => { timer = setTimeout(resolve, waitMs) })
        try {
          await abortable(unanswered, wakeSignal())
        } catch (error) {
          rethrowWake(error)
        } finally {
          clearTimeout(timer)
        }
        // Nobody ended it: the re-execution waits on an answer the row never got.
        responseStore.noteMiss?.({ url: storeRequest.url, method: storeRequest.method, reason: 'abandoned_request_awaited' })
        Object.assign(attempt, { ok: false, error: 'replay_abandoned_request_awaited', retryable: false })
        finish(attempt)
        throw Object.assign(new Error(attempt.error), { servedRetryable: false })
      }
      Object.assign(attempt, { finishedAt: attempt.startedAt, durationMs: 0, retryable: false })
      if (Number.isSafeInteger(outcome.status) && outcome.status >= 200 && outcome.status <= 599) {
        // A refusal (a 4xx kept as no answer) reaches the caller as it did: the same status,
        // judged by the same `classify` (a search fails, a verification fetch gets the response).
        const bytes = new Uint8Array(0)
        const response = new Response([204, 205, 304].includes(outcome.status) ? null : bytes, { status: outcome.status })
        let verdict = null
        try { verdict = classify(response, bytes) } catch (_) { verdict = null }
        Object.assign(attempt, { status: outcome.status, byteLength: 0, sha256: sha256Bytes(bytes) })
        if (verdict && (verdict.outcome === 'served' || verdict.outcome === 'answer')) {
          attempt.ok = verdict.outcome === 'served'
          attempt.error = attempt.ok ? null : String(verdict.error || outcome.error || `HTTP ${outcome.status}`)
          finish(attempt)
          return { value: verdict.value, response, attempt }
        }
      }
      Object.assign(attempt, { status: outcome.status ?? null, ok: false, error: String(outcome.error || 'replay_recorded_refusal') })
      finish(attempt)
      throw Object.assign(new Error(attempt.error), { servedRetryable: false })
    }
    const storeAnswer = (attempt, response, bytes, number, from = 'network') => {
      if (!storeRequest || !responseStore || !bytes || !storableAnswerStatus(attempt.status)) return
      let finalUrl = null
      try { if (response?.url && response.url !== storeRequest.rawUrl) finalUrl = redactUrl(response.url) } catch (_) {}
      const entry = responseStore.put({ key: storeRequest.key, method: storeRequest.method, url: storeRequest.url,
        status: attempt.status, headers: storableResponseHeaders(response?.headers), finalUrl, bytes, attempts: number, fetchedAt: attempt.finishedAt,
        ...storeScope(storeRequest) })
      record.store = { version: RESPONSE_STORE_VERSION, key: storeRequest.key, bodySha256: entry.bodySha256,
        from, fetchedAt: entry.fetchedAt }
    }
    // R6: a replay-only store (the report's re-execution) answers from the row's record or not
    // at all. A request it has no answer for never reaches a host, whatever carries it (fetch,
    // node:http, a UDP socket, a swarm): it is noted as missing and refused.
    const replayBlocked = responseStore?.replayOnly === true
    const blockedInReplay = () => {
      responseStore.noteMiss?.({ url: storeRequest?.url || record.url, method: storeRequest?.method || record.method })
      throw Object.assign(new Error('strict_replay_network_blocked'), { servedRetryable: false })
    }
    // C2: the run's pool stopped (traffic cap, every egress retired) while this request needed it:
    // the request ends unserved and its row is deferred (resumable), never decided without it.
    const egressStopped = (attempt, error) => {
      Object.assign(attempt, { ok: false, timeout: false, error: `egress_stopped:${error.egressStop}`, retryable: false })
      record.egressStop = error.egressStop
      finish(attempt)
      onDeferred(record, `egress_${String(error.egressStop).toLowerCase()}`)
      throw Object.assign(requestDeferredError(record), { egressStop: error.egressStop })
    }
    // C2: an immutable `.torrent` URL (a nyaa download) this run has not stored, but the cross-run
    // torrent store holds (the bytes it served before, verified against their info hash), is served
    // from there on the first attempt instead of the network.
    let torrentHit = null
    const torrentCandidate = !!torrentCache && !!storeRequest && storeRequest.method === 'GET' && !replayBlocked &&
      torrentCache.candidate(storeRequest.rawUrl)
    const loop = async () => {
      // Patience runs from this request's own first network attempt: time spent waiting on another
      // request's claim of the same key (another show asking, maybe over a throttled egress) is not
      // this request going unanswered, so it never decides whether this request is served.
      state.patienceStarted = now()
      if (torrentCandidate) torrentHit = await torrentCache.lookup(storeRequest.rawUrl)
      // No IP rotation around a throttle (owner's rule): once an attempt reached the origin through an
      // egress and was not served (a 429, a 5xx, a challenge, a Retry-After, a backend error, a timeout),
      // every later attempt of this request goes out on that same egress, after its back-off and pause,
      // for as long as it is live. Only a proxy-level failure (no answer from the origin) leaves the
      // choice free; a retired egress releases the pin.
      let pinnedEgress = null
      for (let number = 1; ; number++) {
        if (state.shutdown.signal.aborted) throw state.shutdown.signal.reason || cascadeDeadlineAbort()
        if (caller?.aborted) throw callerError()
        const fromTorrentStore = number === 1 && torrentHit != null
        // C2: the pool egress this attempt goes out through. Speed pass S1: any free IP serves it: the
        // egress names the IPs a pooled host's attempt may take (`choices`), and the run's pacer grants
        // the one whose per-IP schedule can start it soonest (`releaseSlot.egress`). The IP is only the
        // recorded label: it never decides an answer, a store key or a row. (An egress without
        // `choices` keeps the older single binding, `route`.)
        let egressLabel = null
        let egressChoices = null
        let egressError = null
        if (egress && egressRequest && pacingHost && !replayBlocked && !fromTorrentStore) {
          try {
            if (typeof egress.choices === 'function') egressChoices = egress.choices(pacingHost)
            else egressLabel = egress.route(pacingHost)
            if (egressChoices && pinnedEgress && (typeof egress.isLive !== 'function' || egress.isLive(pinnedEgress))) {
              egressLabel = pinnedEgress
              egressChoices = null
            }
          } catch (error) { egressError = error }
        }
        // R5: the run's per-host politeness (shared by every lane) gates each network attempt.
        let releaseSlot = null
        if (hostPacer && pacingHost && !fromTorrentStore && !egressError) {
          try {
            const egressOption = egressChoices ? { egress: egressChoices } : egressLabel ? { egress: egressLabel } : {}
            releaseSlot = await hostPacer.acquire(pacingHost, wakeSignal(), { reportsStart: true, ...egressOption })
          } catch (error) { rethrowWake(error) }
          // The grant's `notBefore` is in the clock this trace records (strict-host-pacing.mjs), per schedule
          // group (one egress IP's, or the direct one): the pacer's own clock (another process's, in a lane run)
          // may run a millisecond apart, so the start waits for this clock too.
          const notBefore = Number(releaseSlot?.notBefore)
          for (let waits = 0; Number.isFinite(notBefore) && now() < notBefore && waits < 1000 &&
              !state.shutdown.signal.aborted && !caller?.aborted; waits++) {
            try { await abortable(Promise.resolve().then(() => sleepImpl(Math.max(1, notBefore - now()))), wakeSignal()) } catch (_) { break }
          }
          if (state.shutdown.signal.aborted || caller?.aborted) {
            releaseSlot?.()
            if (state.shutdown.signal.aborted) throw state.shutdown.signal.reason || cascadeDeadlineAbort()
            throw callerError()
          }
        }
        if (egressChoices && !egressError) {
          // The pacer named the IP it granted; a pacer without per-egress choice (none, or a test's)
          // leaves it to the first of the current choices.
          const listed = typeof egressChoices === 'function' ? egressChoices() : egressChoices
          egressLabel = typeof releaseSlot?.egress === 'string' ? releaseSlot.egress : (Array.isArray(listed) && listed.length ? String(listed[0]) : null)
          if (!egressLabel) egressError = Object.assign(new Error('egress_failed:EGRESS_NO_CHOICE'), { servedRetryable: false })
        }
        const attempt = servedAttempt(number)
        record.attempts.push(attempt)
        record.attemptCount = record.attempts.length
        state.attemptStarted = now()
        if (egressError) {
          releaseSlot?.()
          if (egressError?.egressStop) egressStopped(attempt, egressError)
          Object.assign(attempt, { ok: false, error: errorMessage(egressError), retryable: false })
          finish(attempt)
          throw Object.assign(egressError, { servedRetryable: false })
        }
        if (egressLabel) record.egress = egressLabel
        // S1: each attempt may go out on another IP, so the label of every attempt is kept too (aligned
        // with `attempts`; null for one the pool did not carry): the per-IP politeness gate attributes each
        // attempt to the IP that sent it. Labels only; the decision canonicaliser drops them like `egress`.
        if (egressLabel || record.egressAttempts) {
          record.egressAttempts ||= record.attempts.slice(0, -1).map(() => null)
          record.egressAttempts.push(egressLabel)
        }
        if (fromTorrentStore) record.torrentStore = { version: 'strict-torrent-store-v1', infoHash: torrentHit.infoHash }
        const controller = new AbortController()
        state.attemptController = controller
        const abortForShutdown = () => controller.abort(state.shutdown.signal.reason || cascadeDeadlineAbort())
        const abortForCaller = () => controller.abort(caller?.reason instanceof Error ? caller.reason : callerAbortError())
        state.shutdown.signal.addEventListener('abort', abortForShutdown, { once: true })
        caller?.addEventListener('abort', abortForCaller, { once: true })
        // The pacer's gap runs from here: the attempt is sent now, not when the slot was granted. The start
        // this trace recorded goes with the report, so the next grant's `notBefore` counts from it.
        // Over the egress pool the pool reports the start itself (`onStart`), when its per-IP lane
        // lets the wire attempt begin, so the run pacer's gap holds between real sends on that IP;
        // the start it reports is still the one this trace recorded.
        const recordedStartMs = Date.parse(attempt.startedAt)
        if (!egressLabel) releaseSlot?.started?.(recordedStartMs)
        const timer = setTimeout(() => controller.abort(Object.assign(
          new Error(`timeout:${servedPolicy.attemptTimeoutMs}ms`), { code: 'ATTEMPT_TIMEOUT' })), servedPolicy.attemptTimeoutMs)
        timer.unref?.()
        let verdict = null
        let response = null
        let retryAfterMs = null
        let thrown = null
        let bytes = null
        /** The pooled send in flight: its pacer slot is held until it has settled, never released while the pool still holds the IP. */
        let pooledSend = null
        try {
          const send = () => {
            if (replayBlocked) return blockedInReplay()
            if (fromTorrentStore) {
              const stored = new Response(torrentHit.bytes, { status: 200, headers: { 'content-type': 'application/x-bittorrent' } })
              Object.defineProperty(stored, 'url', { value: storeRequest.rawUrl })
              return stored
            }
            if (egressLabel) {
              pooledSend = egress.fetch({ ...egressRequest, signal: controller.signal, label: egressLabel, maxResponseBytes: maxBytes,
                onStart: () => releaseSlot?.started?.(recordedStartMs), directHop: pacedDirectHop })
              return pooledSend
            }
            return doFetch(controller.signal)
          }
          response = await abortable(Promise.resolve().then(send), controller.signal)
          if (state.sealed) throw cascadeDeadlineAbort()
          attempt.status = Number.isSafeInteger(Number(response?.status)) ? Number(response.status) : null
          retryAfterMs = parseRetryAfterMs(response?.headers?.get?.('retry-after'), now())
          const source = evidenceFromClone ? response?.clone?.() : response
          if (!source) throw Object.assign(new Error('response_clone_unavailable'), { servedRetryable: false })
          bytes = await readBoundedResponseBytes(source, maxBytes, controller)
          if (state.sealed) throw cascadeDeadlineAbort()
          attempt.byteLength = bytes.byteLength
          attempt.sha256 = sha256Bytes(bytes)
          verdict = classify(response, bytes)
        } catch (error) {
          thrown = error
        } finally {
          clearTimeout(timer)
          state.shutdown.signal.removeEventListener('abort', abortForShutdown)
          caller?.removeEventListener('abort', abortForCaller)
          if (state.attemptController === controller) state.attemptController = null
          if (!state.sealed) {
            attempt.finishedAt = new Date(now()).toISOString()
            attempt.durationMs = Math.max(0, Math.round(now() - state.attemptStarted))
          }
          // After the attempt's end is recorded: a trace never shows the next grant's attempt
          // starting before this one finished (the in-flight bound holds in the record too).
          // A pooled attempt that timed out (or was aborted) keeps its slot until the pool has let
          // go of the IP too (the abort reaches the pool at once; its own timeout bounds the rest).
          if (pooledSend) {
            try { await pooledSend } catch (_) {}
          }
          // The recorded start (a pooled attempt the pool never sent still has one in the trace) and the
          // recorded end go with the release, so a later grant's `notBefore` is never before either.
          releaseSlot?.started?.(recordedStartMs)
          releaseSlot?.(attempt.finishedAt ? Date.parse(attempt.finishedAt) : undefined)
        }
        if (state.sealed) throw cascadeDeadlineAbort()
        if (thrown) {
          if (state.shutdown.signal.aborted) {
            Object.assign(attempt, { ok: false, timeout: true, error: CASCADE_ABORT_TERMINAL, retryable: false })
            finish(attempt)
            throw cascadeDeadlineAbort()
          }
          if (caller?.aborted) {
            Object.assign(attempt, { ok: false, timeout: false, error: CALLER_ABORT_TERMINAL, retryable: false })
            finish(attempt)
            throw callerError()
          }
          if (thrown?.egressStop) egressStopped(attempt, thrown)
          attempt.timeout = thrown?.code === 'ATTEMPT_TIMEOUT'
          attempt.error = errorMessage(thrown)
          if (!isServedRetryableError(thrown)) {
            attempt.retryable = false
            finish(attempt)
            throw thrown
          }
          verdict = { outcome: 'retry', error: attempt.error }
        }
        // The host as a whole (every request, every lane): an attempt it has not answered grows
        // the gap before anyone's next attempt to it, an answer resets it, and a Retry-After
        // pauses it. Only when attempts start changes, never which answers are used.
        const notServed = verdict.outcome === 'retry'
        // A 429 or a Retry-After: the host throttling this IP. Run-wide signal over the pool (the pacer holds
        // every new pooled request until this IP may start again; S4 steps the active IPs down at once).
        const throttled = notServed && (attempt.status === 429 || (Number.isFinite(retryAfterMs) && retryAfterMs > 0))
        // The origin (not the proxy) left this attempt unserved: the request stays on this IP from now on.
        // Fix pass 3: an answer refused only because it held one of the pool's own exit addresses
        // (EGRESS_IP_IN_ANSWER) is a property of that egress, not of the origin, so it does not pin the
        // request, unless that answer was itself a throttle (a 429 / 5xx / Retry-After block page naming
        // the IP: `egressThrottle`), which keeps the no-rotation rule.
        const ipInAnswer = thrown != null && thrown.egressCode === STRICT_EGRESS_IP_IN_ANSWER_CODE
        const proxyLevel = thrown != null && thrown.egressCode != null && !ipInAnswer
        if (egressLabel && notServed && !proxyLevel && (!ipInAnswer || thrown.egressThrottle === true)) pinnedEgress = egressLabel
        // F1: an opted-in tracker operation whose attempt got no reply at all (a definitive refusal or a
        // timeout: `servedNoReplyAttempt`) is `neutral` for the host's back-off: it neither grows nor resets
        // it. Its window bounds how often it is asked (served time, never pacer waits); the back-off only
        // queued every row behind a 60 s gap (live 360 at 47b1f666: up to 253 s for a silent
        // exodus.desync.com, 29 minutes for a refusing anidex.moe). Any other failure (a fast reset, a
        // broken pipe, a lost route, a 429 / 5xx / Retry-After) still backs the host off, and the direct
        // caps (in flight, start gap) always hold.
        const noReply = refusalIsOutcome && unansweredAfterMs != null && thrown != null && servedNoReplyAttempt(attempt, record.method)
        if (hostPacer?.noteOutcome && pacingHost && !fromTorrentStore) {
          try {
            hostPacer.noteOutcome(pacingHost, { failed: notServed, neutral: noReply, retryAfterMs: notServed ? retryAfterMs : null,
              ...(egressLabel ? { egress: egressLabel, throttled } : {}) })
          } catch (_) {}
        }
        // Speed pass S4: a pooled attempt's answer (or timeout) feeds the run's adaptive back-off,
        // which only changes how many IPs are in use and when attempts start. `served: false` with a status
        // is the origin not answering yet (429, 5xx, a backend-error 400, a challenge, an unparsable 200).
        if (egressLabel && typeof egress?.noteOutcome === 'function') {
          try {
            egress.noteOutcome({ host: pacingHost, status: attempt.status ?? null, timeout: attempt.timeout === true,
              served: !notServed, throttled })
          } catch (_) {}
        }
        if (verdict.outcome === 'served' || verdict.outcome === 'answer') {
          attempt.ok = verdict.outcome === 'served'
          attempt.error = attempt.ok ? null : String(verdict.error || `HTTP ${attempt.status ?? 0}`)
          attempt.retryable = false
          if (torrentCandidate && !fromTorrentStore && attempt.ok && bytes) {
            // Kept under its own info hash, by its URL, for every later run.
            await torrentCache.remember(storeRequest.rawUrl, bytes)
          }
          try {
            // A cross-run torrent-store answer keeps its own provenance (`torrent-store`), never `network`.
            storeAnswer(attempt, response, bytes, number, fromTorrentStore ? 'torrent-store' : 'network')
          } catch (error) {
            // An answer that cannot be made durable is not served: the row must not depend on it.
            Object.assign(attempt, { ok: false, error: `response_store_write_failed:${errorMessage(error)}` })
            finish(attempt)
            try { await response?.body?.cancel?.() } catch (_) {}
            throw Object.assign(new Error(attempt.error), { servedRetryable: false })
          }
          finish(attempt)
          return { value: verdict.value, response, attempt }
        }
        if (verdict.outcome === 'fail') {
          attempt.ok = false
          attempt.error = String(verdict.error || `HTTP ${attempt.status ?? 0}`)
          attempt.retryable = false
          finish(attempt)
          try { await response?.body?.cancel?.() } catch (_) {}
          throw Object.assign(new Error(attempt.error), { servedRetryable: false })
        }
        // Not served yet.
        attempt.ok = false
        attempt.error = String(verdict.error || attempt.error || 'not_served')
        attempt.retryable = true
        try { if (evidenceFromClone) await response?.body?.cancel?.() } catch (_) {}
        const delay = servedRetryDelay(servedPolicy, number, retryAfterMs, random)
        attempt.backoffMs = delay.backoffMs
        attempt.retryAfterMs = delay.retryAfterMs
        const elapsedMs = Math.max(0, Math.round(now() - (state.patienceStarted ?? state.started)))
        // The opted-in window counts served time only (attempt durations and the policy's own
        // delays, `servedChainMs`): a wait for the host's cross-row back-off is not this request
        // going unanswered, so it never decides whether an answer is used (R4).
        const servedMs = servedChainMs(record.attempts)
        // F1 (fix pass 3): a refusal must persist across the same served window as a silence; when the
        // window ends and every attempt was a definitive connection-level refusal, the stored outcome is
        // labelled `tracker_refused` (a tracker refusing for a second is asked again and its answer used).
        const refusedOutcome = refusalIsOutcome && unansweredAfterMs != null &&
          record.attempts.every(each => each.terminal == null && each.status == null && servedRefusalError(each.error, record.method))
        if (unansweredAfterMs != null && number >= STRICT_UNANSWERED_MIN_ATTEMPTS && servedMs + delay.delayMs > unansweredAfterMs &&
            storeRequest && responseStore && !responseStore.replayOnly) {
          // An opted-in operation (a v4 tracker) that never answered within its window: the
          // silence itself is recorded and stored as this request's outcome (`unanswered`), so a
          // resumed row, a pinned rerun and the re-execution get the same outcome, and a dead
          // tracker cannot defer every row that needs its count.
          record.unanswered = { reason: refusedOutcome ? STRICT_REFUSED_REASON : REQUEST_DEFERRED_REASON, patienceMs: unansweredAfterMs,
            elapsedMs: servedMs, nextDelayMs: delay.delayMs }
          finish(attempt)
          const bytes = unansweredBody(attempt.error, refusedOutcome ? STRICT_REFUSED_REASON : null)
          const entry = responseStore.put({ key: storeRequest.key, method: storeRequest.method, url: storeRequest.url,
            status: UNANSWERED_STATUS, bytes, attempts: number, fetchedAt: attempt.finishedAt, ...storeScope(storeRequest) })
          record.store = { version: RESPONSE_STORE_VERSION, key: storeRequest.key, bodySha256: entry.bodySha256,
            from: 'network', fetchedAt: entry.fetchedAt }
          return { value: new Response(bytes, { status: UNANSWERED_STATUS }), response: null, attempt }
        }
        if (elapsedMs + delay.delayMs > servedPolicy.patienceMs) {
          // Out of patience: the row is deferred, never decided from this missing answer.
          record.deferred = { reason: REQUEST_DEFERRED_REASON, patienceMs: servedPolicy.patienceMs, elapsedMs, nextDelayMs: delay.delayMs }
          finish(attempt)
          onDeferred(record)
          throw requestDeferredError(record)
        }
        attempt.retryDelayMs = delay.delayMs
        mirror(attempt)
        try {
          await abortable(Promise.resolve().then(() => sleepImpl(delay.delayMs)), wakeSignal())
        } catch (error) {
          rethrowWake(error)
        }
      }
    }
    try {
      return (await fromStore()) || await loop()
    } catch (error) {
      if (!record.finishedAt && !state.sealed) {
        if (state.shutdown.signal.aborted || error?.code === 'CASCADE_DEADLINE_ABORTED') {
          finish(servedTerminalAbortAttempt(state, CASCADE_ABORT_TERMINAL))
        } else if (callerAborted) {
          finish(servedTerminalAbortAttempt(state, CALLER_ABORT_TERMINAL))
        } else {
          const attempt = record.attempts.at(-1)
          if (attempt) finish(attempt)
        }
      }
      throw error
    } finally {
      if (runClaimHeld) responseStore.releaseClaim(inflightKey)
      releaseClaim()
    }
  }

  /**
   * R5: the store identity of a request, or null when it is not a stored answer (no store, a
   * method other than GET/HEAD, or a request body).
   * @param {string} method @param {string} rawUrl @param {unknown} [input] @param {any} [init]
   */
  function storeRequestFor (method, rawUrl, input = null, init = null, { fresh = false } = {}) {
    if (!responseStore) return null
    const verb = String(method || 'GET').toUpperCase()
    if (verb !== 'GET' && verb !== 'HEAD') return null
    if (init?.body != null || (input && typeof input === 'object' && input.body != null)) return null
    return { key: responseStoreKey({ method: verb, url: rawUrl }), method: verb, rawUrl: String(rawUrl), url: redactUrl(rawUrl),
      ...(fresh ? { lookup: freshLookup() } : {}) }
  }

  /** The `scope` a stored answer about the present is kept under (its row), else nothing. @param {any} storeRequest */
  function storeScope (storeRequest) {
    const scope = storeRequest?.lookup?.scope
    return typeof scope === 'string' && scope ? { scope } : {}
  }

  /**
   * R7, live mode: answers that state what is true NOW (a nyaa view's existence, a tracker's
   * seeders, a TsukiHime route control) are served from the run's store only when they were
   * fetched during this row's probe; an earlier pass's (or an earlier row's) measurement is asked
   * again. Every other answer (searches, metadata) is reused across passes as R5 requires, and a
   * pinned run freezes them all. The floor is set when the probe starts a row.
   */
  function freshLookup () {
    return {
      ...(responseStore?.mode === 'live' && freshnessFloor ? { notBefore: freshnessFloor } : {}),
      ...(freshnessScope ? { scope: freshnessScope } : {})
    }
  }

  /** Whether an out-of-run GET measures the present: a nyaa view (existence) or a tracker scrape. */
  function freshnessUrl (rawUrl) {
    if (runtimeInputKind(rawUrl, 'GET') === 'seeder_scrape') return true
    try {
      const url = new URL(String(rawUrl))
      return ['nyaa.si', 'sukebei.nyaa.si'].includes(url.hostname.toLowerCase()) && /^\/view\/\d+\/?$/.test(url.pathname)
    } catch (_) { return false }
  }

  /**
   * R5: give the transport the run's response store and host pacer (v11 only, between runs).
   * The probe opens the store once it knows its progress directory.
   * @param {{ store?: any, hostPacer?: any }} [config]
   */
  function useAnswerStore ({ store = null, hostPacer: pacer = null } = {}) {
    if (!deterministic) throw new Error('strict_transport_answer_store_requires_v11')
    if (activeRunId) throw new Error('strict_transport_answer_store_during_run')
    responseStore = store
    hostPacer = pacer
    resetOutOfRun()
  }

  /** @param {any} options v11 requests carry no host deadline, whatever the caller passed. */
  function withoutDeadline (options) {
    if (!options || typeof options !== 'object') return {}
    const { deadlineAt: _deadlineAt, ...rest } = options
    return rest
  }

  /**
   * C2: a redirect hop that leaves the egress pool (another host, or a downgrade to http) is a
   * direct request from this machine: it takes its own host's pacing slot, as any direct request
   * does, before it is sent. @param {string} url @param {any} init
   */
  async function pacedDirectHop (url, init) {
    const host = pacingHostOf(url)
    const release = hostPacer && host ? await hostPacer.acquire(host, init?.signal || null, { reportsStart: true }) : null
    try {
      // The hop is not an attempt of its own in the trace, but its start and end are reported in this
      // clock like one, so the direct group's `notBefore` (strict-host-pacing.mjs) counts from them too.
      const notBefore = Number(release?.notBefore)
      for (let waits = 0; Number.isFinite(notBefore) && now() < notBefore && waits < 1000 && !init?.signal?.aborted; waits++) {
        await sleepImpl(Math.max(1, notBefore - now()))
      }
      release?.started?.(Math.ceil(now()))
      return await rawFetchImpl.call(globalThis, url, init)
    } finally {
      release?.(Math.ceil(now()))
    }
  }

  /** The headers of a v11 search GET (direct or through the egress pool). */
  function SEARCH_REQUEST_HEADERS () {
    return { 'User-Agent': userAgent, Accept: 'application/json, application/rss+xml, application/xml, text/plain, */*' }
  }

  /**
   * C2: what the egress pool needs to send a GET/HEAD itself (its URL, method, headers and redirect
   * mode), or null when this transport has no egress or the request cannot be pooled (a body, another
   * method). Whether it is pooled is decided per attempt by the host (`egress.route`).
   * @param {string} rawUrl @param {string} method @param {any} headers @param {string} [redirect]
   */
  function egressRequestFor (rawUrl, method, headers, redirect = undefined) {
    if (!egress) return null
    const verb = String(method || 'GET').toUpperCase()
    if (verb !== 'GET' && verb !== 'HEAD') return null
    // The pool carries https only (its tunnel); an http URL on a pooled host stays direct, exactly
    // as it is without the pool, so which egress carries a request never changes its answer.
    let protocol = ''
    try { protocol = new URL(String(rawUrl)).protocol } catch (_) {}
    if (protocol !== 'https:') return null
    const plain = {}
    const add = (name, value) => { if (value != null) plain[String(name).toLowerCase()] = String(value) }
    if (headers && typeof headers.forEach === 'function' && !Array.isArray(headers)) headers.forEach((value, name) => add(name, value))
    else for (const [name, value] of Array.isArray(headers) ? headers : Object.entries(headers || {})) add(name, value)
    if (!plain['user-agent']) plain['user-agent'] = userAgent
    return { url: String(rawUrl), method: verb, headers: plain, ...(redirect ? { redirect: String(redirect) } : {}) }
  }

  /** The request's own init/Request field (`headers`, `redirect`), for the pooled copy of a fetch. */
  function fetchField (input, init, name) {
    if (init && typeof init === 'object' && init[name] != null) return init[name]
    return input && typeof input === 'object' ? input[name] ?? null : null
  }

  /**
   * v11's `getText`: one served GET whose 2xx body must pass `parse` (when given) to count as
   * served. Resolves `{ text, record, parsed }`; a TsukiHime 404 (`allowHttp404`) resolves with
   * its body for the route-proof requester to judge.
   */
  async function getTextServed ({ host, transportMethod, url, payload = {}, options = {}, allowHttp404 = false, parse = null,
    refusedStatuses = [] }) {
    const trace = activeTrace()
    if (trace.deferred) {
      recordSkipped(host, transportMethod, RUN_DEFERRED_SKIP_REASON, payload, url)
      throw runDeferredError()
    }
    const record = {
      id: trace.requests.length + 1,
      host,
      method: 'GET',
      transportMethod,
      url: redactUrl(url),
      request: {
        payload: redactValue(payload),
        options: redactValue(withoutDeadline(options))
      },
      startedAt: new Date(now()).toISOString(),
      finishedAt: null,
      durationMs: null,
      status: null,
      byteLength: null,
      sha256: null,
      parsedItemCount: 0,
      ok: false,
      timeout: false,
      error: null,
      retryPolicy: { ...servedPolicy },
      attemptCount: 0,
      attempts: []
    }
    trace.requests.push(record)
    const state = newRequestState(record, trace.runId)
    state.promise = servedExchange({
      state,
      maxBytes: maxResponseBytes,
      evidenceFromClone: false,
      storeRequest: storeRequestFor('GET', url, null, null, { fresh: payload?.routeProofControl === true }),
      pacingHost: pacingHostOf(url),
      egressRequest: egressRequestFor(url, 'GET', SEARCH_REQUEST_HEADERS()),
      doFetch: (signal) => fetchImpl(url, {
        method: 'GET',
        headers: SEARCH_REQUEST_HEADERS(),
        signal
      }),
      classify: (response, bytes) => {
        const status = Number(response?.status)
        if (status >= 200 && status < 300) {
          const text = new TextDecoder().decode(bytes)
          if (typeof parse !== 'function') return { outcome: 'served', value: { text, parsed: undefined } }
          try {
            return { outcome: 'served', value: { text, parsed: parse(text, record) } }
          } catch (error) {
            return { outcome: 'retry', error: `parse:${errorMessage(error)}` }
          }
        }
        if (isServedRetryableStatus(status, response?.headers)) return { outcome: 'retry', error: `HTTP ${status || 0}` }
        if (allowHttp404 && status === 404) return { outcome: 'answer', error: 'HTTP 404', value: { text: new TextDecoder().decode(bytes) } }
        // nyaa's search BACKEND failing (its Elasticsearch error page, sent as a 400) has not answered the
        // query yet: retried like a 5xx, never kept as "no rows" (it grows with the load on nyaa).
        if (refusedStatuses.length && nyaaBackendErrorAnswer({ url, status, bytes })) {
          return { outcome: 'retry', error: `HTTP ${status}:${NYAA_BACKEND_ERROR}` }
        }
        // A host's answer about this one request (nyaa refusing a query): stored, and read by the caller.
        if (refusedStatuses.includes(status)) return { outcome: 'answer', error: `HTTP ${status}`, value: { text: '', parsed: undefined, refused: status } }
        return { outcome: 'fail', error: `HTTP ${status || 0}` }
      },
      onDeferred: (deferredRecord, reason) => markDeferred(trace, deferredRecord, reason)
    })
    pendingByRun.get(trace.runId)?.set(record.id, state)
    try {
      const { value } = await state.promise
      // A served parse may have left a `parse:` error from an earlier attempt on the record.
      if (record.ok) record.error = null
      return { text: value.text, record, parsed: value.parsed, refused: value.refused ?? null }
    } finally {
      state.settled = true
      pendingByRun.get(trace.runId)?.delete(record.id)
    }
  }

  /**
   * v11: the TsukiHime requester of one run. It keeps no proof and no control cooldown
   * (`proofPerAnswer`): every semantic 404 asks its own same-route control, so whether a
   * control is sent depends on the answers alone, never on when an earlier one arrived.
   */
  function createRunTsukihimeText () {
    return createTsukihimeTextRequester({ now, proofPerAnswer: true,
      request: async (url, context) => {
        const result = await getTextServed({ ...context, url, host: 'tsukihime', allowHttp404: true,
          // A route-proof control is judged by the requester itself, never by the caller's parser.
          parse: context.routeProofControl ? null : context.parse,
          payload: { ...context.payload, ...(context.routeProofControl ? { routeProofControl: true } : {}) } })
        return { status: result.record.status, body: result.text, record: result.record }
      },
      onSemantic404: (response, receipt) => { response.record.semanticNotFound = receipt }
    })
  }

  /** Body checks that make a 2xx count as served for a cascade runtime input. */
  function runtimeInputParseError (kind, rawUrl, bytes) {
    if (kind === 'seadex_api') {
      const validation = seadexSourceValidation(rawUrl, bytes)
      return ['invalid_json', 'items_missing'].includes(validation.reason) ? `parse:${validation.reason}` : null
    }
    if (kind === 'seeder_scrape' || kind === 'curated_torrent_metadata') {
      // A bencoded dictionary; a 200 challenge / maintenance page is not an answer.
      return bytes.byteLength >= 2 && bytes[0] === 0x64 && bytes[bytes.byteLength - 1] === 0x65 ? null : 'parse:invalid_bencode'
    }
    if (kind === 'anime_relations') return bytes.byteLength > 0 ? null : 'parse:empty_body'
    return null
  }

  /**
   * v11's global-fetch tracer. Same record as v10, under the served policy: the caller gets
   * the final attempt's own Response (status, headers, url and an unread body). The transport
   * owns the per-attempt timeout; a caller's own abort signal still ends the request
   * (`caller_aborted`), as in v10.
   * @param {unknown} input @param {any} init
   */
  async function tracedGlobalFetchServed (input, init) {
    if (!activeRunId) {
      if (!acceptingRequests) throw cascadeDeadlineAbort()
      return rawFetchImpl.call(globalThis, input, init)
    }
    const trace = activeTrace()
    const rawUrl = globalFetchUrl(input)
    const record = runtimeInputRecord(trace, input, init)
    record.retryPolicy = { ...servedPolicy }
    if (trace.deferred) {
      Object.assign(record, { skipped: RUN_DEFERRED_SKIP_REASON, ok: true, startedAt: record.startedAt,
        finishedAt: new Date(now()).toISOString(), durationMs: 0 })
      throw runDeferredError()
    }
    const kind = record.runtimeInput.kind
    const fromSeadexDatabase = kind === 'seadex_api' && !!seadexDatabase && record.method === 'GET' && seadexDatabase.handles(rawUrl)
    if (fromSeadexDatabase) record.seadexDatabase = { version: 'strict-seadex-database-v1' }
    const state = newRequestState(record, trace.runId)
    state.promise = servedExchange({
      state,
      maxBytes: STRICT_RUNTIME_INPUT_MAX_RESPONSE_BYTES,
      evidenceFromClone: true,
      storeRequest: storeRequestFor(record.method, rawUrl, input, init, { fresh: kind === 'seeder_scrape' }),
      // A per-show SeaDex request answered from the run's whole listing (C2) asks no host itself.
      pacingHost: fromSeadexDatabase ? '' : pacingHostOf(rawUrl),
      egressRequest: fromSeadexDatabase || (input && typeof input === 'object' && input.body != null) || init?.body != null
        ? null
        : egressRequestFor(rawUrl, record.method, fetchField(input, init, 'headers'), fetchField(input, init, 'redirect')),
      callerSignal: init?.signal || (input && typeof input === 'object' ? input.signal : null),
      doFetch: fromSeadexDatabase
        ? async () => {
          let bytes
          try {
            bytes = await seadexDatabase.responseFor(rawUrl)
          } catch (error) {
            // A listing page not served yet: this request is retried (and deferred past patience).
            throw Object.assign(new Error(`seadex_database_unavailable:${errorMessage(error)}`), { servedRetryable: true })
          }
          const response = new Response(bytes, { status: 200, headers: { 'content-type': 'application/json' } })
          Object.defineProperty(response, 'url', { value: rawUrl })
          return response
        }
        : (signal) => rawFetchImpl.call(globalThis, input, { ...(init && typeof init === 'object' ? init : {}), signal }),
      classify: (response, bytes) => {
        const status = Number(response?.status)
        if (response?.ok) {
          const parseError = runtimeInputParseError(kind, rawUrl, bytes)
          if (parseError) return { outcome: 'retry', error: parseError }
          if (kind === 'seadex_api') record.sourceValidation = seadexSourceValidation(rawUrl, bytes)
          return { outcome: 'served', value: response }
        }
        if (isServedRetryableStatus(status, response?.headers)) return { outcome: 'retry', error: `HTTP ${status || 0}` }
        return { outcome: 'answer', error: `HTTP ${status || 0}`, value: response }
      },
      onDeferred: (deferredRecord, reason) => markDeferred(trace, deferredRecord, reason)
    })
    pendingByRun.get(trace.runId)?.set(record.id, state)
    try {
      return (await state.promise).value
    } finally {
      state.settled = true
      pendingByRun.get(trace.runId)?.delete(record.id)
    }
  }

  /** Body checks that make an out-of-run 2xx count as served (JSON APIs only; see below). */
  function outOfRunParseError (rawUrl, bytes) {
    let host = ''
    let pathname = ''
    try { ({ hostname: host, pathname } = new URL(rawUrl)) } catch (_) {}
    host = host.toLowerCase()
    const json = (host === 'api.ani.zip' && pathname === '/mappings') ||
      (host === 'feed.animetosho.net' && pathname.startsWith('/json')) ||
      // The whole SeaDex listing (C2, `--seadex-whole-db`): a page that does not parse is not served.
      (host === 'releases.moe' && pathname.startsWith('/api/'))
    if (json) {
      try { JSON.parse(Buffer.from(bytes).toString('utf8')) } catch (_) { return 'parse:invalid_json' }
      return null
    }
    if (runtimeInputKind(rawUrl, 'GET') === 'seeder_scrape') {
      return bytes.byteLength >= 2 && bytes[0] === 0x64 && bytes[bytes.byteLength - 1] === 0x65 ? null : 'parse:invalid_bencode'
    }
    // A selected torrent's metadata mirrors are judged by the metadata resolver, which has
    // other routes: a mirror serving a non-torrent body is that mirror's answer, not a hole.
    return null
  }

  /**
   * v11's explicit out-of-run GET (ani.zip before the cascade, existence / metadata / scrapes
   * after it): the served policy, recorded in the out-of-run log the probe takes and saves.
   * @param {unknown} input @param {any} init
   */
  async function fetchOutOfRunServed (input, init, { prefetch = false } = {}) {
    if (activeRunId && !prefetch) throw new Error('strict_transport_post_cascade_fetch_during_active_run')
    const method = globalFetchMethod(input, init)
    if (method !== 'GET') throw new Error('strict_transport_post_cascade_fetch_get_required')
    const log = outOfRun
    const rawUrl = globalFetchUrl(input)
    let host = 'out-of-run'
    try { host = new URL(rawUrl).hostname.toLowerCase() || host } catch (_) {}
    const record = {
      id: log.requests.length + 1,
      host,
      method,
      transportMethod: 'outOfRunFetch',
      source: 'out_of_run',
      cascadeRunId: prefetch && activeRunId ? activeRunId : lastClosedRunId,
      url: redactUrl(rawUrl),
      request: {
        payload: { kind: runtimeInputKind(rawUrl, method), ...(prefetch ? { prefetch: true } : {}) },
        options: traceGlobalFetchOptions(input, init)
      },
      startedAt: new Date(now()).toISOString(),
      finishedAt: null,
      durationMs: null,
      status: null,
      byteLength: null,
      sha256: null,
      ok: false,
      timeout: false,
      error: null,
      retryPolicy: { ...servedPolicy },
      attemptCount: 0,
      attempts: []
    }
    log.requests.push(record)
    if (log.deferred) {
      Object.assign(record, { skipped: RUN_DEFERRED_SKIP_REASON, ok: true, finishedAt: new Date(now()).toISOString(), durationMs: 0 })
      throw runDeferredError()
    }
    const state = newRequestState(record, null)
    state.promise = servedExchange({
      state,
      maxBytes: STRICT_RUNTIME_INPUT_MAX_RESPONSE_BYTES,
      evidenceFromClone: true,
      storeRequest: storeRequestFor(method, rawUrl, input, init, { fresh: freshnessUrl(rawUrl) }),
      pacingHost: pacingHostOf(rawUrl),
      egressRequest: (input && typeof input === 'object' && input.body != null) || init?.body != null
        ? null
        : egressRequestFor(rawUrl, method, fetchField(input, init, 'headers'), fetchField(input, init, 'redirect')),
      callerSignal: init?.signal || (input && typeof input === 'object' ? input.signal : null),
      doFetch: (signal) => rawFetchImpl.call(globalThis, input, { ...(init && typeof init === 'object' ? init : {}), signal }),
      classify: (response, bytes) => {
        const status = Number(response?.status)
        if (response?.ok) {
          const parseError = outOfRunParseError(rawUrl, bytes)
          return parseError ? { outcome: 'retry', error: parseError } : { outcome: 'served', value: response }
        }
        if (isServedRetryableStatus(status, response?.headers)) return { outcome: 'retry', error: `HTTP ${status || 0}` }
        // A nyaa view 404 is "deleted", a redirect is the host's own answer: the caller judges it.
        return { outcome: 'answer', error: `HTTP ${status || 0}`, value: response }
      },
      onDeferred: (deferredRecord, reason) => markDeferred(log, deferredRecord, reason)
    })
    return (await state.promise).value
  }

  /**
   * v11 (R2/R7): an out-of-run answer that is not a fetch: BEP-9 magnet metadata (`MAGNET`), a
   * BEP-15 UDP tracker scrape (`UDP`) or a raw HTTP tracker scrape (`GET`). Same served policy,
   * store, pacing, deferral and out-of-run record as `fetchOutOfRunServed`; one attempt is one
   * `operate(signal)` call, which resolves `{ status, bytes }` or throws (retried unless the
   * error says `servedRetryable: false`). A 2xx is served only when `validate(bytes)` returns
   * null (else it is retried, like an unparsable body); 408 / 425 / 429 / 5xx are retried; any
   * other status is a definitive answer the caller judges. Resolves the final Response.
   * @param {{ method: 'MAGNET' | 'UDP' | 'GET' | 'PEER', url: string, kind: string, pacingHost?: string,
   *   operate: (signal: AbortSignal) => Promise<{ status: number, bytes: Uint8Array }>,
   *   validate?: (bytes: Uint8Array) => string | null, callerSignal?: AbortSignal | null,
   *   freshness?: boolean, unansweredAfterMs?: number | null }} spec  `freshness`: a measurement of now (a
   *   scrape), see `freshLookup`. `unansweredAfterMs`: past this (at most the policy's patience) a request
   *   that was never answered resolves with a recorded, stored non-answer (`UNANSWERED_STATUS`,
   *   `unansweredBody`) instead of deferring the row; for answers whose absence is itself an outcome
   *   (a v4 tracker that never replies).
   */
  async function servedOperation ({ method, url, kind, pacingHost = '', operate, validate = () => null, callerSignal = null, freshness = false,
    unansweredAfterMs = null, refusalIsOutcome = false }) {
    // F1: a refusal is an outcome only for the kinds the report accepts it for (trackers), inside a window.
    if (refusalIsOutcome && (unansweredAfterMs == null || !STRICT_REFUSAL_KINDS.includes(String(kind)))) {
      throw new Error('strict_transport_refusal_outcome_invalid')
    }
    if (unansweredAfterMs != null && !(Number.isSafeInteger(unansweredAfterMs) && unansweredAfterMs > 0 && unansweredAfterMs <= servedPolicy.patienceMs)) {
      throw new Error('strict_transport_unanswered_window_invalid')
    }
    if (!deterministic) throw new Error('strict_transport_served_operation_requires_v11')
    const verb = String(method || '').toUpperCase()
    if (!SERVED_OPERATION_METHODS.includes(verb)) throw new Error(`strict_transport_served_operation_method_invalid:${verb}`)
    const log = outOfRun
    const rawUrl = String(url)
    let host = 'out-of-run'
    try { host = new URL(rawUrl).hostname.toLowerCase() || verb.toLowerCase() } catch (_) {}
    if (verb === 'MAGNET') host = 'magnet'
    if (verb === 'PEER') host = 'peer'
    const record = {
      id: log.requests.length + 1,
      host,
      method: verb,
      transportMethod: 'outOfRunOperation',
      source: 'out_of_run',
      cascadeRunId: activeRunId || lastClosedRunId,
      url: redactUrl(rawUrl),
      request: { payload: { kind: String(kind || 'unknown') }, options: { method: verb } },
      startedAt: new Date(now()).toISOString(),
      finishedAt: null,
      durationMs: null,
      status: null,
      byteLength: null,
      sha256: null,
      ok: false,
      timeout: false,
      error: null,
      retryPolicy: { ...servedPolicy },
      attemptCount: 0,
      attempts: []
    }
    log.requests.push(record)
    if (log.deferred) {
      Object.assign(record, { skipped: RUN_DEFERRED_SKIP_REASON, ok: true, finishedAt: new Date(now()).toISOString(), durationMs: 0 })
      throw runDeferredError()
    }
    const state = newRequestState(record, null)
    state.promise = servedExchange({
      state,
      maxBytes: STRICT_RUNTIME_INPUT_MAX_RESPONSE_BYTES,
      evidenceFromClone: true,
      storeRequest: responseStore
        ? { key: responseStoreKey({ method: verb, url: rawUrl }), method: verb, rawUrl, url: redactUrl(rawUrl), ...(freshness ? { lookup: freshLookup() } : {}) }
        : null,
      pacingHost,
      callerSignal,
      unansweredAfterMs,
      refusalIsOutcome,
      doFetch: async (signal) => {
        const answer = await operate(signal)
        const status = Number(answer?.status)
        if (!Number.isSafeInteger(status) || status < 200 || status > 599) {
          throw Object.assign(new Error('served_operation_status_invalid'), { servedRetryable: false })
        }
        return new Response([204, 205, 304].includes(status) ? null : (answer?.bytes ?? new Uint8Array(0)), { status })
      },
      classify: (response, bytes) => {
        const status = Number(response?.status)
        if (response?.ok) {
          let issue = null
          try { issue = validate(bytes) } catch (error) { issue = `parse:${errorMessage(error)}` }
          return issue ? { outcome: 'retry', error: String(issue) } : { outcome: 'served', value: response }
        }
        if (isServedRetryableStatus(status, response?.headers)) return { outcome: 'retry', error: `HTTP ${status || 0}` }
        return { outcome: 'answer', error: `HTTP ${status || 0}`, value: response }
      },
      onDeferred: (deferredRecord, reason) => markDeferred(log, deferredRecord, reason)
    })
    return (await state.promise).value
  }

  /**
   * v11: hand over (and reset) the out-of-run log. The probe calls it before its ani.zip
   * lookup to start a clean log and after its delivery walk to save it with the row.
   */
  function takeOutOfRunTrace ({ rowStart = false, rowId = null } = {}) {
    if (!deterministic) return null
    const log = cloneTrace(outOfRun)
    resetOutOfRun()
    if (rowStart) {
      freshnessFloor = new Date(now()).toISOString()
      freshnessScope = rowId != null && String(rowId) !== '' ? String(rowId) : null
    }
    return log
  }

  const tsukihimeText = createTsukihimeTextRequester({ now,
    request: async (url, context) => {
      const result = await getText({ ...context, url, host: 'tsukihime', allowHttp404: true,
        payload: { ...context.payload, ...(context.routeProofControl ? { routeProofControl: true } : {}) } })
      return { status: result.record.status, body: result.text, record: result.record }
    },
    onSemantic404: (response, receipt) => { response.record.semanticNotFound = receipt }
  })
  async function getTsukihimeText (context) {
    // v11: the run's own requester (route proofs never outlive a row); `context.parse` is the
    // caller's own parser, which a 2xx body must pass to count as served.
    const requester = deterministic ? (runTsukihimeText || (runTsukihimeText = createRunTsukihimeText())) : tsukihimeText
    const text = await requester(context.url, context)
    const record = activeTrace().requests.findLast(request => request.url === context.url && request.host === 'tsukihime')
    return { text, record }
  }

  /** @param {any} trace @param {unknown} input @param {any} init */
  function runtimeInputRecord (trace, input, init) {
    const rawUrl = globalFetchUrl(input)
    const method = globalFetchMethod(input, init)
    const kind = runtimeInputKind(rawUrl, method)
    let host = 'global-fetch'
    try { host = new URL(rawUrl).hostname.toLowerCase() || host } catch (_) {}
    const record = {
      id: trace.requests.length + 1,
      host,
      method,
      transportMethod: 'globalFetch',
      source: 'cascade_runtime_input',
      runtimeInput: {
        kind,
        binding: 'strict_cascade_run',
        runId: trace.runId
      },
      url: redactUrl(rawUrl),
      request: {
        payload: { caller: 'globalThis.fetch', inputKind: kind },
        options: traceGlobalFetchOptions(input, init)
      },
      startedAt: new Date(now()).toISOString(),
      finishedAt: null,
      durationMs: null,
      status: null,
      byteLength: null,
      sha256: null,
      // Runtime inputs are parsed by their production callers. Their immutable response
      // evidence is still replayable even where no row-count concept applies.
      parsedItemCount: 0,
      ok: false,
      timeout: false,
      error: null,
      retryPolicy: { kind: 'no_retry', retries: 0, baseDelayMs: 0 },
      attemptCount: 0,
      attempts: []
    }
    trace.requests.push(record)
    trace.runtimeInputs.requestIds.push(record.id)
    if (kind === 'unknown_global_fetch') trace.runtimeInputs.untracedFetches += 1
    return record
  }

  /**
   * Trace production code paths that use `globalThis.fetch` rather than the Seasonal IPC
   * surface. This intentionally performs exactly one forwarded fetch: SeaDex, relations,
   * and curated manifest hydration do not use Electron's retrying HTTP helper.
   *
   * The response is cloned solely for bounded evidence hashing; the original Response is
   * returned untouched to the production caller. A run-close abort reaches the underlying
   * socket and the clone, so neither can mutate a completed certificate later.
   * @param {unknown} input
   * @param {any} init
   */
  async function tracedGlobalFetch (input, init) {
    // The wrapper stays installed so late cascade continuations cannot slip through while
    // a trace is closing.  Once `endRun()` has begun, a raw fallback here would make a
    // post-deadline continuation both unbounded and invisible to the saved certificate.
    // Deliberate verification after the cascade must use `fetchPostCascadeVerification`;
    // keeping that escape hatch named and separate makes accidental use by production
    // cascade code impossible.
    if (!activeRunId) {
      if (!acceptingRequests) throw cascadeDeadlineAbort()
      return rawFetchImpl.call(globalThis, input, init)
    }
    const trace = activeTrace()
    const rawUrl = globalFetchUrl(input)
    const record = runtimeInputRecord(trace, input, init)
    const started = now()
    const state = {
      started,
      attemptStarted: started,
      record,
      runId: trace.runId,
      shutdown: new AbortController(),
      attemptController: null,
      promise: null,
      sealed: false,
      settled: false
    }

    const mirrorFinalAttempt = (attempt) => {
      if (state.sealed) return
      record.status = attempt.status
      record.byteLength = attempt.byteLength
      record.sha256 = attempt.sha256
      record.ok = attempt.ok
      record.timeout = attempt.timeout
      record.error = attempt.error
      record.attemptCount = record.attempts.length
    }
    const finishLogicalRequest = (attempt) => {
      if (state.sealed) return
      mirrorFinalAttempt(attempt)
      record.finishedAt = new Date(now()).toISOString()
      record.durationMs = Math.max(0, now() - started)
    }

    const execute = async () => {
      const attempt = {
        attempt: 1,
        maxAttempts: 1,
        startedAt: new Date(now()).toISOString(),
        finishedAt: null,
        durationMs: null,
        status: null,
        byteLength: null,
        sha256: null,
        ok: false,
        timeout: false,
        error: null,
        retryable: false,
        retryDelayMs: null
      }
      record.attempts.push(attempt)
      state.attemptStarted = now()
      const controller = new AbortController()
      state.attemptController = controller
      const sourceSignal = init?.signal || (input && typeof input === 'object' ? input.signal : null)
      const abortForShutdown = () => controller.abort(state.shutdown.signal.reason || cascadeDeadlineAbort())
      const abortForSource = () => controller.abort(sourceSignal?.reason || new Error('caller_aborted'))
      state.shutdown.signal.addEventListener('abort', abortForShutdown, { once: true })
      if (sourceSignal?.aborted) abortForSource()
      else sourceSignal?.addEventListener?.('abort', abortForSource, { once: true })
      const timer = setTimeout(() => controller.abort(new Error(`timeout:${timeoutMs}ms`)), timeoutMs)
      timer.unref?.()
      try {
        const forwardedInit = { ...(init && typeof init === 'object' ? init : {}), signal: controller.signal }
        const response = await abortable(
          Promise.resolve().then(() => rawFetchImpl.call(globalThis, input, forwardedInit)),
          controller.signal
        )
        if (state.sealed) throw cascadeDeadlineAbort()
        attempt.status = Number.isFinite(Number(response?.status)) ? Number(response.status) : null
        const evidenceResponse = response?.clone?.()
        if (!evidenceResponse) throw new Error('response_clone_unavailable')
        const bytes = await readBoundedResponseBytes(
          evidenceResponse,
          STRICT_RUNTIME_INPUT_MAX_RESPONSE_BYTES,
          controller
        )
        if (state.sealed) throw cascadeDeadlineAbort()
        attempt.byteLength = bytes.byteLength
        attempt.sha256 = sha256Bytes(bytes)
        attempt.ok = !!response?.ok
        if (!attempt.ok) attempt.error = `HTTP ${response?.status || 0}`
        if (record.runtimeInput?.kind === 'seadex_api' && attempt.ok) {
          record.sourceValidation = seadexSourceValidation(rawUrl, bytes)
        }
        finishLogicalRequest(attempt)
        return response
      } catch (error) {
        const cascadeAborted = state.shutdown.signal.aborted || error?.code === 'CASCADE_DEADLINE_ABORTED'
        const finalError = cascadeAborted ? cascadeDeadlineAbort() : error
        if (!state.sealed) {
          const message = errorMessage(finalError)
          attempt.timeout = cascadeAborted || (controller.signal.aborted && /timeout/i.test(message))
          attempt.error = message
          finishLogicalRequest(attempt)
        }
        throw finalError
      } finally {
        clearTimeout(timer)
        state.shutdown.signal.removeEventListener('abort', abortForShutdown)
        sourceSignal?.removeEventListener?.('abort', abortForSource)
        if (state.attemptController === controller) state.attemptController = null
        if (!state.sealed && !attempt.finishedAt) {
          attempt.finishedAt = new Date(now()).toISOString()
          attempt.durationMs = Math.max(0, now() - state.attemptStarted)
        }
      }
    }

    state.promise = execute()
    pendingByRun.get(trace.runId)?.set(record.id, state)
    try {
      return await state.promise
    } finally {
      state.settled = true
      pendingByRun.get(trace.runId)?.delete(record.id)
    }
  }

  /** v11 parse callbacks: record the parsed count of a served body. @param {any} record @param {any} parsed */
  function countParsed (record, parsed) {
    record.parsedItemCount = Array.isArray(parsed) ? parsed.length : 0
    return parsed
  }

  /** @param {any} record @param {() => any} parser */
  function parseWithTrace (record, parser) {
    try {
      const parsed = parser()
      record.parsedItemCount = Array.isArray(parsed) ? parsed.length : 0
      return parsed
    } catch (error) {
      record.error = `parse:${errorMessage(error)}`
      throw error
    }
  }

  /** @param {string} host @param {string} transportMethod @param {string} reason @param {any} payload */
  function recordSkipped (host, transportMethod, reason, payload = {}, url = null) {
    if (!activeRunId && !acceptingRequests) return
    const trace = activeTrace()
    trace.requests.push({
      id: trace.requests.length + 1,
      host,
      method: 'GET',
      transportMethod,
      // v11 names the request a deferred run did not send; v10 skips carry none.
      url: deterministic && url ? redactUrl(url) : null,
      request: { payload: redactValue(payload), options: {} },
      startedAt: new Date(now()).toISOString(),
      finishedAt: new Date(now()).toISOString(),
      durationMs: 0,
      status: null,
      byteLength: null,
      sha256: null,
      parsedItemCount: 0,
      ok: true,
      skipped: reason,
      timeout: false,
      error: null,
      retryPolicy: deterministic ? { ...servedPolicy } : { kind: 'no_retry', retries: 0, baseDelayMs: 0 },
      attemptCount: 0,
      attempts: []
    })
  }

  async function searchNyaa (query, searchOpts = {}) {
    const q = String(query || '').trim()
    if (!q) return { ok: true, items: [] }
    const domain = String(searchOpts?.domain || 'nyaa.si')
    const category = String(searchOpts?.category || (domain.includes('sukebei') ? '1_1' : '1_2'))
    const host = domain.includes('sukebei') ? 'sukebei' : 'nyaa'
    const filter = searchOpts?.trustedOnly ? '2' : '0'
    const url = nyaaRssUrl({ domain, category, filter, q })
    if (url.length > STRICT_NYAA_MAX_URL) {
      recordSkipped(host, 'searchNyaa', `url_too_long:${url.length}>${STRICT_NYAA_MAX_URL}`, { query: q, options: searchOpts })
      return { ok: true, items: [] }
    }
    if (deterministic) {
      // v11: nyaa.si answers, retried until served. NyaaCacheV2 is never asked, whatever the
      // caller passed: a cache answer would make the pool depend on when nyaa.si failed.
      try {
        const { parsed, refused } = await getTextServed({
          host,
          transportMethod: 'searchNyaa',
          url,
          payload: { query: q },
          options: searchOpts,
          parse: (text, record) => countParsed(record, parseNyaaRssXml(text, { host })),
          refusedStatuses: NYAA_QUERY_REFUSED_STATUSES
        })
        // nyaa refused this query (400/404): its answer is no rows, as in the app (`nyaaQueryRefused`).
        if (refused) {
          console.error(`[strict-transport] nyaa search host=${host} refused with HTTP ${refused}: read as no rows; this query is malformed url=${redactUrl(url)}`)
          return { ok: true, items: [] }
        }
        return { ok: true, items: parsed }
      } catch (error) {
        return { ok: false, error: errorMessage(error), items: [] }
      }
    }
    // Legacy (v10, not answer-driven): nyaa.si alone, one attempt bounded by the cascade's nyaa
    // host deadline when it carries one (`options.deadlineAt`); nothing starts past it. No
    // mirror answers a failed search (see the version notes above).
    const deadlineAt = Number.isFinite(searchOpts?.deadlineAt) ? Number(searchOpts.deadlineAt) : null
    if (deadlineAt != null && now() >= deadlineAt) return { ok: false, error: 'host_deadline_aborted', items: [] }
    try {
      const { text, record } = await getText({
        host,
        transportMethod: 'searchNyaa',
        url,
        payload: { query: q },
        options: searchOpts,
        retry: false,
        requestTimeoutCapMs: deadlineAt != null ? Math.max(1, deadlineAt - now()) : null
      })
      return { ok: true, items: parseWithTrace(record, () => parseNyaaRssXml(text, { host })) }
    } catch (error) {
      return { ok: false, error: errorMessage(error), items: [] }
    }
  }

  async function searchNyaaTop (query, searchOpts = {}) {
    const q = String(query || '').trim()
    if (!q) return { ok: true, items: [] }
    const domain = String(searchOpts?.domain || 'nyaa.si')
    const category = String(searchOpts?.category || (domain.includes('sukebei') ? '1_1' : '1_2'))
    const host = domain.includes('sukebei') ? 'sukebei' : 'nyaa'
    const page = Math.max(1, Math.floor(Number(searchOpts?.page) || 1))
    const url = nyaaHtmlUrl({
      q,
      domain: /** @type {'nyaa.si'|'sukebei.nyaa.si'} */ (domain),
      category,
      trustedOnly: !!searchOpts?.trustedOnly,
      sort: 'seeders',
      order: 'desc',
      page
    })
    if (deterministic) {
      try {
        const { parsed, refused } = await getTextServed({
          host,
          transportMethod: 'searchNyaaTop',
          url,
          payload: { query: q },
          options: searchOpts,
          parse: (text, record) => countParsed(record, parseNyaaHtml(text, { host })),
          refusedStatuses: NYAA_QUERY_REFUSED_STATUSES
        })
        if (refused) {
          console.error(`[strict-transport] nyaa top-seeded host=${host} refused with HTTP ${refused}: read as no rows; this query is malformed url=${redactUrl(url)}`)
          return { ok: true, items: [] }
        }
        return { ok: true, items: parsed }
      } catch (error) {
        return { ok: false, error: errorMessage(error), items: [] }
      }
    }
    try {
      // Legacy (v10): the seeder-sorted listing records no host deadline, as master's app sent it
      // (today's app bounds its retries by one, nyaaRetry.js); the cascade's shared tracker
      // options may carry one, which is not part of this request.
      const { deadlineAt: _deadlineAt, ...topOpts } = searchOpts || {}
      const { text, record } = await getText({
        host,
        transportMethod: 'searchNyaaTop',
        url,
        payload: { query: q },
        options: topOpts,
        // One attempt, as the legacy RSS route above.
        retry: false
      })
      const items = parseWithTrace(record, () => parseNyaaHtml(text, { host }))
      return { ok: true, items }
    } catch (error) {
      return { ok: false, error: errorMessage(error), items: [] }
    }
  }

  /**
   * One feed.animetosho.net request behind the app's breaker. A refusal is recorded as a
   * skipped `host_breaker_open` request, which source health counts as a failed source.
   * Same request timeouts as the app: JSON searches `ANIMETOSHO_FEED_TIMEOUT_MS` per attempt,
   * Torznab one `ANIMETOSHO_TORZNAB_TIMEOUT_MS` attempt, both well under the host deadline so
   * a stalled host fails as a timeout the breaker counts.
   *
   * `parse` runs inside the breaker, as in the app: the host is healthy only once its body
   * parsed, so a 200 maintenance / challenge page counts as a failure and three in a row
   * open the breaker.
   * @template T
   * @param {string} url @param {any} payload
   * @param {(text: string, record: any) => T} parse
   * @param {{ deadlineAt?: number }} [searchOpts]
   * @param {{ retry?: boolean, requestTimeoutCapMs?: number }} [requestOpts]
   * @returns {Promise<{ items: T, record: any }>}
   */
  async function getFeed (url, payload, parse, searchOpts = {}, { retry = true, requestTimeoutCapMs = ANIMETOSHO_FEED_TIMEOUT_MS } = {}) {
    if (deterministic) {
      // v11: no breaker, no host deadline, one served policy for the JSON and Torznab routes.
      const { record, parsed } = await getTextServed({ host: 'animetosho', transportMethod: 'searchAnimetosho', url, payload,
        options: {}, parse: (text, served) => parse(text, served) })
      return { items: parsed, record }
    }
    const options = Number.isFinite(searchOpts.deadlineAt) ? { deadlineAt: searchOpts.deadlineAt } : {}
    if (!hostBreaker.allow(ANIMETOSHO_FEED_BREAKER_KEY)) {
      recordSkipped('animetosho', 'searchAnimetosho', HOST_BREAKER_SKIP_REASON, payload)
      throw hostBreakerOpenError(ANIMETOSHO_FEED_BREAKER_KEY)
    }
    try {
      const { text, record } = await getText({ host: 'animetosho', transportMethod: 'searchAnimetosho', url, payload, options,
        retry, requestTimeoutCapMs })
      const items = parse(text, record)
      hostBreaker.success(ANIMETOSHO_FEED_BREAKER_KEY)
      return { items, record }
    } catch (error) {
      hostBreaker.failure(ANIMETOSHO_FEED_BREAKER_KEY, error)
      throw error
    }
  }

  /** @param {string} url @param {any} payload */
  async function fetchAnimetoshoItems (url, payload, searchOpts = {}) {
    return getFeed(url, payload,
      (text, record) => parseWithTrace(record, () => animetoshoRows(JSON.parse(text)).map(mapAnimetoshoRow).filter(Boolean)),
      searchOpts)
  }

  /**
   * Anime Tosho NEW's Torznab route by MAL id, as electron animetosho.js asks it.
   * @param {{ malId?: unknown, episode?: unknown, movie?: unknown }} searchOpts
   */
  async function searchAnimetoshoTorznab (searchOpts = {}) {
    const movie = !!searchOpts?.movie
    const url = animetoshoTorznabUrl({ malId: searchOpts?.malId, episode: searchOpts?.episode, movie })
    if (!url) return []
    const episode = !movie && Number.isSafeInteger(Number(searchOpts?.episode)) && Number(searchOpts.episode) > 0
      ? Number(searchOpts.episode) : null
    // NZB enclosures become NZB rows exactly as on the JSON routes (and in the app).
    const { items } = await getFeed(url, { route: 'torznab', malId: Number(searchOpts.malId), episode, movie },
      (text, record) => withNzbVariants(parseWithTrace(record, () => parseAnimetoshoTorznab(text))),
      searchOpts, { retry: false, requestTimeoutCapMs: ANIMETOSHO_TORZNAB_TIMEOUT_MS })
    return items
  }

  /** @param {unknown} eid */
  async function searchAnimetoshoByEid (eid, searchOpts = {}) {
    const id = Number(eid)
    if (!Number.isFinite(id) || id <= 0) return []
    const { items: rows } = await fetchAnimetoshoItems(`${ANIMETOSHO_FEED}/json/v1/episodes/${id}`, { route: 'eid', eid: id }, searchOpts)
    return withNzbVariants(rows.map((item) => ({ ...item, episodeAddressed: true })))
  }

  /** @param {unknown} aid @param {{ limit?: unknown }} [searchOpts] */
  async function searchAnimetoshoByAid (aid, searchOpts = {}) {
    const id = Number(aid)
    if (!Number.isFinite(id) || id <= 0) return []
    const limit = Math.min(Math.max(Number(searchOpts?.limit) || 100, 1), 100)
    const { items: rows } = await fetchAnimetoshoItems(
      `${ANIMETOSHO_FEED}/json/v1/anime/${id}?limit=${limit}`,
      { route: 'aid', aid: id, limit }, searchOpts
    )
    return withNzbVariants(rows)
  }

  /** @param {{ title?: unknown, episode?: unknown, resolution?: unknown }} searchOpts */
  async function searchAnimetoshoByTitle (searchOpts = {}) {
    const title = String(searchOpts?.title || '').trim()
    if (!title) return { items: [], anidbAid: null }
    const episode = searchOpts?.episode != null ? Number(searchOpts.episode) : ''
    const resolution = String(searchOpts?.resolution || '')
    const params = new URLSearchParams({
      q: [title, episode ? String(episode).padStart(2, '0') : '', resolution].filter(Boolean).join(' ')
    })
    const { items: flat, record: titleRecord } = await fetchAnimetoshoItems(
      `${ANIMETOSHO_FEED}/json?${params}`,
      { route: 'title', title, episode: episode || null, resolution: resolution || null }, searchOpts
    )
    const inferredAid = Number(dominantAid(flat))
    // This is the only production cascade response that can mutate the in-memory target.
    // Persist its safe scalar on the exact response record so the benchmark can prove a
    // later `target.anidbAid` came from this hash-pinned title lookup rather than a hidden
    // post-snapshot side effect.
    const anidbAid = Number.isInteger(inferredAid) && inferredAid > 0 ? inferredAid : null
    titleRecord.responseFacts = { anidbAid }
    if (anidbAid) {
      const rich = await searchAnimetoshoByAid(anidbAid, { ...searchOpts, limit: 100 })
      if (rich.length) return { items: rich, anidbAid }
    }
    return { items: withNzbVariants(flat), anidbAid }
  }

  async function searchAnimetosho (searchOpts = {}) {
    try {
      // Keep this route order identical to the Electron IPC handler.
      if (searchOpts?.torznab) return { ok: true, items: await searchAnimetoshoTorznab(searchOpts) }
      if (searchOpts?.eid) return { ok: true, items: await searchAnimetoshoByEid(searchOpts.eid, searchOpts) }
      if (searchOpts?.aid) return { ok: true, items: await searchAnimetoshoByAid(searchOpts.aid, searchOpts) }
      const { items, anidbAid } = await searchAnimetoshoByTitle(searchOpts)
      return { ok: true, items, anidbAid }
    } catch (error) {
      return { ok: false, error: errorMessage(error), items: [] }
    }
  }

  async function searchTorrentio (searchOpts = {}) {
    const url = torrentioUrl(searchOpts)
    if (!url) return { ok: true, items: [] }
    if (deterministic) {
      try {
        const { parsed: items } = await getTextServed({
          host: 'torrentio',
          transportMethod: 'searchTorrentio',
          url,
          payload: searchOpts,
          options: {},
          parse: (text, record) => countParsed(record, torrentioStreams(JSON.parse(text)).map(mapTorrentioStream).filter(Boolean))
        })
        return { ok: true, items }
      } catch (error) {
        return { ok: false, error: errorMessage(error), items: [] }
      }
    }
    try {
      const { text, record } = await getText({
        host: 'torrentio',
        transportMethod: 'searchTorrentio',
        url,
        payload: searchOpts,
        options: {}
      })
      const streams = parseWithTrace(record, () => {
        return torrentioStreams(JSON.parse(text))
      })
      const items = streams.map(mapTorrentioStream).filter(Boolean)
      record.parsedItemCount = items.length
      return { ok: true, items }
    } catch (error) {
      return { ok: false, error: errorMessage(error), items: [] }
    }
  }

  // v11: the parsers a served TsukiHime 2xx must pass (the same ones the routes below apply).
  const parseTsukihimeLookup = (text) => tsukihimeLookupId(JSON.parse(text))
  const parseTsukihimeRows = (text) => tsukihimeTorrentRows(JSON.parse(text))

  /**
   * Exactly one cascade ladder payload.  The cascade itself owns iteration/fallback;
   * this mirrors a single Electron IPC call rather than duplicating that policy here.
   */
  async function searchTsukihime (searchOpts = {}) {
    try {
      const adult = !!searchOpts?.adult
      if (searchOpts?.anilistId) {
        const id = Number(searchOpts.anilistId)
        const episode = Number(searchOpts.episode)
        if (!Number.isFinite(id) || !Number.isFinite(episode)) return { ok: true, items: [] }
        const animeUrl = `https://api.tsukihime.org/v1/animes/anilist/${id}`
        const animeResponse = await getTsukihimeText({
          host: 'tsukihime',
          transportMethod: 'searchTsukihime',
          url: animeUrl,
          payload: { ...searchOpts, route: 'anilist_lookup' },
          options: {},
          parse: parseTsukihimeLookup
        })
        const internalId = parseWithTrace(
          animeResponse.record,
          () => tsukihimeLookupId(JSON.parse(animeResponse.text))
        )
        if (!internalId) return { ok: true, items: [] }
        let episodeUrl = `https://api.tsukihime.org/v1/animes/${internalId}/episodes/${episode}`
        if (adult) episodeUrl += '?is_adult=1'
        const episodeResponse = await getTsukihimeText({
          host: 'tsukihime',
          transportMethod: 'searchTsukihime',
          url: episodeUrl,
          payload: { ...searchOpts, route: 'anilist_episode', internalId },
          options: {},
          parse: parseTsukihimeRows
        })
        const rows = parseWithTrace(
          episodeResponse.record,
          () => tsukihimeTorrentRows(JSON.parse(episodeResponse.text))
        )
        const items = expandTsukihimeRows(rows)
        episodeResponse.record.parsedItemCount = items.length
        return { ok: true, items }
      }

      if (searchOpts?.anidbAid) {
        const id = Number(searchOpts.anidbAid)
        const episode = Number(searchOpts.episode)
        if (!Number.isFinite(id) || !Number.isFinite(episode)) return { ok: true, items: [] }
        const animeUrl = `https://api.tsukihime.org/v1/animes/anidb/${id}`
        const animeResponse = await getTsukihimeText({
          host: 'tsukihime',
          transportMethod: 'searchTsukihime',
          url: animeUrl,
          payload: { ...searchOpts, route: 'anidb_lookup' },
          options: {},
          parse: parseTsukihimeLookup
        })
        const internalId = parseWithTrace(
          animeResponse.record,
          () => tsukihimeLookupId(JSON.parse(animeResponse.text))
        )
        if (!internalId) return { ok: true, items: [] }
        let episodeUrl = `https://api.tsukihime.org/v1/animes/${internalId}/episodes/${episode}`
        if (adult) episodeUrl += '?is_adult=1'
        const episodeResponse = await getTsukihimeText({
          host: 'tsukihime',
          transportMethod: 'searchTsukihime',
          url: episodeUrl,
          payload: { ...searchOpts, route: 'anidb_episode', internalId },
          options: {},
          parse: parseTsukihimeRows
        })
        const rows = parseWithTrace(
          episodeResponse.record,
          () => tsukihimeTorrentRows(JSON.parse(episodeResponse.text))
        )
        const items = expandTsukihimeRows(rows)
        episodeResponse.record.parsedItemCount = items.length
        return { ok: true, items }
      }

      const query = String(searchOpts?.q || '').trim()
      if (!query) return { ok: true, items: [] }
      const params = new URLSearchParams({ q: query })
      if (adult) params.set('is_adult', '1')
      const { text, record } = await getTsukihimeText({
        host: 'tsukihime',
        transportMethod: 'searchTsukihime',
        url: `https://api.tsukihime.org/v1/search/torrents?${params}`,
        payload: { ...searchOpts, route: 'title' },
        options: {},
        parse: parseTsukihimeRows
      })
      const rows = parseWithTrace(record, () => tsukihimeTorrentRows(JSON.parse(text)))
      const items = expandTsukihimeRows(rows)
      record.parsedItemCount = items.length
      return { ok: true, items }
    } catch (error) {
      return { ok: false, error: errorMessage(error), items: [] }
    }
  }

  // The canonical strict profile disables Usenet.  Keep the method present so a profile
  // mistake fails closed instead of making the real cascade throw before it records debug.
  async function searchNewznab () {
    return { ok: false, items: [], error: 'strict_transport_usenet_not_configured' }
  }

  const seasonal = {
    searchNyaa,
    searchNyaaTop,
    searchAnimetosho,
    searchTorrentio,
    searchTsukihime,
    searchNewznab
  }

  /**
   * Install before importing `bridge.js`/`cascadeSearch`.  Returns a restore callback for
   * short-lived selftests; do not restore while a cascade invocation is still running.
   * @param {any} [windowTarget]
   */
  function install (windowTarget = globalThis.window || globalThis) {
    if (!windowTarget || typeof windowTarget !== 'object') throw new Error('strict_transport_window_unavailable')
    const prior = windowTarget.seasonal
    const priorFetch = globalThis.fetch
    if (typeof priorFetch !== 'function') throw new Error('strict_transport_global_fetch_unavailable')
    if (!globalFetchWrapper) globalFetchWrapper = deterministic ? tracedGlobalFetchServed : tracedGlobalFetch
    if (globalThis.fetch !== globalFetchWrapper) {
      installedGlobalFetch = priorFetch
      globalThis.fetch = globalFetchWrapper
    }
    windowTarget.seasonal = seasonal
    return () => {
      windowTarget.seasonal = prior
      // Do not overwrite another owner that intentionally replaced fetch after us.
      if (globalThis.fetch === globalFetchWrapper && installedGlobalFetch) {
        globalThis.fetch = installedGlobalFetch
        installedGlobalFetch = null
      }
    }
  }

  /**
   * Explicit, narrowly scoped escape hatch for the benchmark's selected-torrent
   * verifier.  It is deliberately unavailable while a cascade trace is active: such
   * work must go through the traced global wrapper instead.  After `endRun()` closes a
   * cascade, callers may use this only for bounded GET verification requests that they
   * await before starting another cascade.  It never re-opens a run or mutates a trace.
   *
   * This is not a general replacement for global fetch.  Its purpose is to let the audit
   * resolve the already-selected torrent's direct/index metadata after the production
   * picker has finished, without allowing stale picker continuations to escape tracing.
   * @param {unknown} input
   * @param {any} init
   */
  /**
   * v11 (R2): obtain one GET's answer before a caller that bounds its own requests in time asks
   * for it (a scrape receipt's window, the metadata resolver's budget): retried until served,
   * never cut by that caller, and stored, so the caller's own request is served from the store at
   * once and its receipt depends on the answer alone. Recorded in the out-of-run log (bound to the
   * active run, if any). Resolves false when there is no store to keep the answer in.
   * @param {string} url
   */
  async function prefetchAnswer (url) {
    if (!deterministic || !responseStore) return false
    const response = await fetchOutOfRunServed(url, { method: 'GET' }, { prefetch: true })
    try { await response?.body?.cancel?.() } catch (_) {}
    return true
  }

  async function fetchPostCascadeVerification (input, init) {
    // v11: the same boundary, under the served policy and recorded in the out-of-run log.
    if (deterministic) return fetchOutOfRunServed(input, init)
    if (activeRunId) throw new Error('strict_transport_post_cascade_fetch_during_active_run')
    if (globalFetchMethod(input, init) !== 'GET') {
      throw new Error('strict_transport_post_cascade_fetch_get_required')
    }
    return rawFetchImpl.call(globalThis, input, init)
  }

  return {
    version: transportVersion,
    deterministic,
    seasonal,
    beginRun,
    endRun,
    getTrace,
    releaseRun,
    fetchPostCascadeVerification,
    /** The traced global-fetch wrapper `install` puts on globalThis (the in-process show facade calls it). */
    globalFetch: deterministic ? tracedGlobalFetchServed : tracedGlobalFetch,
    prefetchAnswer,
    servedOperation,
    freshLookup,
    takeOutOfRunTrace,
    useAnswerStore,
    get responseStore () { return responseStore },
    install
  }
}

/** Convenience installer for the benchmark's dynamic-import seam. */
export function installStrictAutoGrabTransport (opts = {}, windowTarget = globalThis.window || globalThis) {
  const transport = createStrictAutoGrabTransport(opts)
  const restore = transport.install(windowTarget)
  return { transport, restore }
}

/** A no-network contract check for parsers, retry policy, deadline closure, and trace evidence. */
export async function strictAutograbTransportSelftest () {
  const assert = (await import('node:assert/strict')).default
  /** @type {string[]} */
  const urls = []
  const h1 = '0123456789abcdef0123456789abcdef01234567'
  const h2 = '89abcdef0123456789abcdef0123456789abcdef'
  const fetchImpl = async (url) => {
    const textUrl = String(url)
    urls.push(textUrl)
    if (textUrl.includes('nyaa.si/?page=rss')) {
      return new Response(
        `<rss><channel><item><title>[Test] Example - 01</title><link>magnet:?xt=urn:btih:${h1}</link><guid>1</guid><nyaa:infoHash>${h1}</nyaa:infoHash><nyaa:seeders>5</nyaa:seeders></item></channel></rss>`,
        { status: 200 }
      )
    }
    if (textUrl.includes('/json/v1/anime/42')) {
      return new Response(JSON.stringify([{ id: 2, title: '[Test] Example - 01', info_hash: h2, anidb_aid: 42 }]), { status: 200 })
    }
    if (textUrl.includes('feed.animetosho.net/json?')) {
      return new Response(JSON.stringify([
        { id: 10, title: '[Flat] Example - 01', info_hash: h1, anidb_aid: 42 },
        { id: 11, title: '[Flat] Example - 02', info_hash: h2, anidb_aid: 42 }
      ]), { status: 200 })
    }
    throw new Error(`unexpected_selftest_url:${textUrl}`)
  }
  const transport = createStrictAutoGrabTransport({ fetchImpl })
  const run = transport.beginRun({ selftest: true })
  const nyaa = await transport.seasonal.searchNyaa('Example', { domain: 'nyaa.si', category: '1_2' })
  assert.equal(nyaa.ok, true)
  assert.equal(nyaa.items.length, 1)
  assert.equal(urls.filter((url) => url.includes('nyaa.si')).length, 1, 'RSS does not auto-escalate to HTML')
  const toshoDeadline = Date.now() + 10000
  const tosho = await transport.seasonal.searchAnimetosho({ title: 'Example', episode: 1, deadlineAt: toshoDeadline })
  assert.equal(tosho.ok, true)
  assert.equal(tosho.anidbAid, 42)
  assert.equal(tosho.items[0].infoHash, h2, 'title route pivots through rich AID endpoint')
  const trace = await transport.endRun(run)
  assert.equal(trace.requests.length, 3)
  assert.ok(trace.requests.filter(request => request.host === 'animetosho')
    .every(request => request.request.options.deadlineAt === toshoDeadline), 'title and inferred series share the same host deadline')
  assert.ok(trace.requests.every((request) => /^[a-f0-9]{64}$/.test(request.sha256 || '')))
  assert.ok(trace.requests.every((request) => request.byteLength > 0))
  assert.ok(trace.requests.every((request) => request.attempts.length === 1 && request.attemptCount === 1))
  const titleAidRecord = trace.requests.find((request) => request.request?.payload?.route === 'title')
  assert.ok(titleAidRecord?.id, 'AniTosho title request keeps a stable source request id')
  assert.deepEqual(titleAidRecord.responseFacts, { anidbAid: 42 })
  assert.deepEqual(trace.sourceHealth, {
    version: STRICT_SOURCE_HEALTH_VERSION,
    verdict: 'healthy',
    requestIds: [1, 2, 3],
    failures: []
  })

  // A CDN challenge, maintenance page, or JSON error envelope can still arrive with HTTP
  // 200. Those bodies are source failures, never proof that AutoGrab genuinely found zero.
  const softFailures = [
    ['nyaa-rss', '<html><title>Just a moment...</title></html>',
      (seasonal) => seasonal.searchNyaa('Example', { domain: 'nyaa.si', category: '1_2' }),
      /invalid_nyaa_rss_response/],
    ['nyaa-html', '<html><title>Just a moment...</title></html>',
      (seasonal) => seasonal.searchNyaaTop('Example', { domain: 'nyaa.si', category: '1_2' }),
      /invalid_nyaa_html_response/],
    ['animetosho', '{"error":"rate limited"}',
      (seasonal) => seasonal.searchAnimetosho({ title: 'Example', episode: 1 }),
      /invalid_animetosho_response/],
    ['torrentio', '{"error":"rate limited"}',
      (seasonal) => seasonal.searchTorrentio({ kitsuId: 42, episode: 1 }),
      /invalid_torrentio_response/],
    ['tsukihime', '{"error":"rate limited"}',
      (seasonal) => seasonal.searchTsukihime({ q: 'Example' }),
      /invalid_tsukihime_torrents_response/],
    ['nyaa-rss-malformed-item', '<rss><channel><item><title>Maintenance</title></item></channel></rss>',
      (seasonal) => seasonal.searchNyaa('Example', { domain: 'nyaa.si', category: '1_2' }),
      /invalid_nyaa_rss_response/],
    ['nyaa-html-schema-drift', '<html><head><title>Nyaa</title></head><table class="torrent-list"><tr class="changed"><td><a href="/view/42">row</a></td></tr></table></html>',
      (seasonal) => seasonal.searchNyaaTop('Example', { domain: 'nyaa.si', category: '1_2' }),
      /invalid_nyaa_html_response/],
    ['animetosho-malformed-row', '[{"notice":"maintenance"}]',
      (seasonal) => seasonal.searchAnimetosho({ title: 'Example', episode: 1 }),
      /invalid_animetosho_response/],
    ['torrentio-malformed-stream', '{"streams":[{"notice":"maintenance"}]}',
      (seasonal) => seasonal.searchTorrentio({ kitsuId: 42, episode: 1 }),
      /invalid_torrentio_response/],
    ['tsukihime-malformed-row', '{"data":[{"notice":"maintenance"}]}',
      (seasonal) => seasonal.searchTsukihime({ q: 'Example' }),
      /invalid_tsukihime_torrents_response/]
  ]
  for (const [label, body, invoke, expectedError] of softFailures) {
    const softTransport = createStrictAutoGrabTransport({
      fetchImpl: async () => new Response(body, { status: 200 })
    })
    const softRun = softTransport.beginRun({ selftest: `soft-http-200-${label}` })
    const softResult = await invoke(softTransport.seasonal)
    const softTrace = await softTransport.endRun(softRun)
    assert.equal(softResult.ok, false, `${label} reports a failed provider response`)
    // One audited request each: a failed nyaa.si RSS search is never asked of a mirror.
    assert.equal(softTrace.requests.length, 1, `${label} has its audited request`)
    assert.ok(softTrace.requests.every(request => !String(request.url).startsWith('https://cache.animetosho.net/')))
    assert.match(softTrace.requests[0].error || '', expectedError, `${label} records its soft failure`)
    assert.equal(softTrace.sourceHealth.verdict, 'unproven', `${label} cannot become a measured miss`)
  }

  const healthyEmptyResponses = [
    ['nyaa-rss', '<rss><channel></channel></rss>',
      (seasonal) => seasonal.searchNyaa('Example', { domain: 'nyaa.si', category: '1_2' })],
    ['nyaa-html', '<html><head><title>Nyaa - Browse</title></head><body><table class="torrent-list"><tbody></tbody></table></body></html>',
      (seasonal) => seasonal.searchNyaaTop('Example', { domain: 'nyaa.si', category: '1_2' })],
    ['animetosho', '{"data":[]}',
      (seasonal) => seasonal.searchAnimetosho({ title: 'Example', episode: 1 })],
    ['torrentio', '{"streams":[]}',
      (seasonal) => seasonal.searchTorrentio({ kitsuId: 42, episode: 1 })],
    ['tsukihime', '{"data":[]}',
      (seasonal) => seasonal.searchTsukihime({ q: 'Example' })]
  ]
  for (const [label, body, invoke] of healthyEmptyResponses) {
    const emptyTransport = createStrictAutoGrabTransport({
      fetchImpl: async () => new Response(body, { status: 200 })
    })
    const emptyRun = emptyTransport.beginRun({ selftest: `healthy-empty-${label}` })
    await invoke(emptyTransport.seasonal)
    const emptyTrace = await emptyTransport.endRun(emptyRun)
    assert.equal(emptyTrace.requests[0].error, null, `${label} valid empty envelope parses cleanly`)
    assert.equal(emptyTrace.sourceHealth.verdict, 'healthy', `${label} valid empty remains measured`)
  }

  // Tokyo Toshokan is gone from v10, but a trace recorded before then may still carry its
  // requests. Their failures stay source failures: a removed host never turns an outage
  // into a measured miss.
  assert.equal(createStrictAutoGrabTransport({ fetchImpl: async () => new Response('') }).seasonal.searchTokyoTosho, undefined)
  const legacyTokyoTosho = strictSearchSourceHealth({ version: 'strict-autograb-transport-v9', requests: [
    { id: 1, host: 'tokyotosho', transportMethod: 'searchTokyoTosho', ok: false, timeout: false, error: 'invalid_tokyotosho_rss_response' }
  ] })
  assert.equal(legacyTokyoTosho.verdict, 'unproven')
  assert.deepEqual(legacyTokyoTosho.failures, [{ requestId: 1, host: 'tokyotosho', reason: 'invalid_tokyotosho_rss_response' }])

  // SeaDex, anime-relations, and bounded curated manifest hydration call global fetch
  // directly in production. The strict adapter must preserve their one-shot response while
  // retaining a replay-bound digest rather than leaving an invisible input to the picker.
  let rawFetchCalls = 0
  const runtimeTransport = createStrictAutoGrabTransport({
    fetchImpl: async () => new Response('', { status: 200 }),
    rawFetchImpl: async (input, init) => {
      rawFetchCalls++
      assert.equal(init.method || 'GET', 'GET')
      assert.ok(init.signal, 'wrapper adds only a shutdown-capable signal')
      return new Response(String(input).includes('releases.moe') ? '{"items":[]}' : 'torrent metadata', { status: 200 })
    }
  })
  const restoreRuntimeFetch = runtimeTransport.install({})
  try {
    const runtimeRun = runtimeTransport.beginRun({ selftest: 'runtime-inputs' })
    const runtimeResponse = await globalThis.fetch('https://releases.moe/api/collections/entries/records?filter=alID=42', {
      method: 'GET',
      headers: { Accept: 'application/json' }
    })
    assert.equal(await runtimeResponse.text(), '{"items":[]}', 'evidence clone never consumes the caller response')
    const runtimeTrace = await runtimeTransport.endRun(runtimeRun)
    assert.equal(rawFetchCalls, 1)
    assert.deepEqual(runtimeTrace.runtimeInputs, {
      version: STRICT_RUNTIME_INPUTS_VERSION,
      maxResponseBytes: STRICT_RUNTIME_INPUT_MAX_RESPONSE_BYTES,
      requestIds: [1],
      untracedFetches: 0
    })
    const runtimeRecord = runtimeTrace.requests[0]
    assert.equal(runtimeRecord.source, 'cascade_runtime_input')
    assert.equal(runtimeRecord.transportMethod, 'globalFetch')
    assert.equal(runtimeRecord.runtimeInput.kind, 'seadex_api')
    assert.equal(runtimeRecord.runtimeInput.binding, 'strict_cascade_run')
    assert.equal(runtimeRecord.runtimeInput.runId, runtimeRun)
    assert.equal(runtimeRecord.method, 'GET')
    assert.equal(runtimeRecord.ok, true)
    assert.ok(/^[a-f0-9]{64}$/.test(runtimeRecord.sha256 || ''))
    assert.equal(runtimeRecord.attempts.length, 1)
    assert.equal(runtimeRecord.attempts[0].maxAttempts, 1)
    assert.equal(runtimeRecord.attempts[0].retryable, false)
    assert.deepEqual(runtimeRecord.sourceValidation, {
      version: 'seadex-source-validation-v1',
      targetAnilistId: 42,
      valid: true,
      reason: null,
      entryCount: 0
    })
    assert.equal(runtimeTrace.sourceHealth.verdict, 'healthy')

    const curatedRun = runtimeTransport.beginRun({ selftest: 'curated-runtime-input' })
    const curatedResponse = await globalThis.fetch('https://nyaa.si/download/42')
    assert.equal(await curatedResponse.text(), 'torrent metadata')
    const curatedTrace = await runtimeTransport.endRun(curatedRun)
    assert.equal(rawFetchCalls, 2)
    assert.deepEqual(curatedTrace.runtimeInputs.requestIds, [1])
    assert.equal(curatedTrace.runtimeInputs.untracedFetches, 0)
    assert.equal(curatedTrace.requests[0].runtimeInput.kind, 'curated_torrent_metadata')
  } finally {
    restoreRuntimeFetch()
  }

  // Curated-size hydration only ever reads metadata.  An endpoint that happens to look
  // like a torrent URL must not be certified if a caller uses a non-GET method: retain the
  // request record, but classify it as unknown so the strict report fails closed.
  const nonGetCuratedTransport = createStrictAutoGrabTransport({
    fetchImpl: async () => new Response('', { status: 200 }),
    rawFetchImpl: async () => new Response('not permitted as curated evidence', { status: 200 })
  })
  const restoreNonGetCuratedFetch = nonGetCuratedTransport.install({})
  try {
    const nonGetCuratedRun = nonGetCuratedTransport.beginRun({ selftest: 'non-get-curated-runtime-input' })
    const unexpectedMethods = [
      ['https://metadata.example.invalid/release.torrent', 'POST'],
      ['https://nyaa.si/download/42', 'HEAD'],
      ['https://animetosho.xyz/download/42/torrent', 'PUT']
    ]
    for (const [url, method] of unexpectedMethods) {
      const response = await globalThis.fetch(url, { method })
      assert.equal(response.status, 200)
    }
    const nonGetCuratedTrace = await nonGetCuratedTransport.endRun(nonGetCuratedRun)
    assert.equal(nonGetCuratedTrace.runtimeInputs.untracedFetches, unexpectedMethods.length)
    assert.deepEqual(
      nonGetCuratedTrace.requests.map((request) => request.runtimeInput.kind),
      Array(unexpectedMethods.length).fill('unknown_global_fetch')
    )
    assert.deepEqual(
      nonGetCuratedTrace.requests.map((request) => request.method),
      unexpectedMethods.map(([, method]) => method)
    )
  } finally {
    restoreNonGetCuratedFetch()
  }

  // Search-index responses retain their smaller 4 MiB cap, while runtime-input evidence
  // uses the same 12 MiB ceiling as selected torrent metadata.  Exercise both sides of the
  // boundary through headers so this contract check stays cheap and offline.
  const runtimeInputLimitTransport = createStrictAutoGrabTransport({
    fetchImpl: async () => new Response('', { status: 200 }),
    rawFetchImpl: async (input) => {
      const tooLarge = String(input).includes('too-large')
      return new Response('torrent metadata', {
        status: 200,
        headers: {
          'content-length': String(
            tooLarge
              ? STRICT_RUNTIME_INPUT_MAX_RESPONSE_BYTES + 1
              : STRICT_TRANSPORT_DEFAULT_MAX_RESPONSE_BYTES + 1
          )
        }
      })
    }
  })
  const restoreRuntimeInputLimitFetch = runtimeInputLimitTransport.install({})
  try {
    const withinRuntimeInputLimitRun = runtimeInputLimitTransport.beginRun({ selftest: 'runtime-input-12mib-ceiling' })
    const accepted = await globalThis.fetch('https://metadata.example.invalid/over-search-cap.torrent')
    assert.equal(await accepted.text(), 'torrent metadata')
    const withinRuntimeInputLimitTrace = await runtimeInputLimitTransport.endRun(withinRuntimeInputLimitRun)
    assert.equal(withinRuntimeInputLimitTrace.runtimeInputs.maxResponseBytes, STRICT_RUNTIME_INPUT_MAX_RESPONSE_BYTES)
    assert.equal(withinRuntimeInputLimitTrace.runtimeInputs.untracedFetches, 0)
    assert.equal(withinRuntimeInputLimitTrace.requests[0].runtimeInput.kind, 'curated_torrent_metadata')

    const tooLargeRuntimeInputRun = runtimeInputLimitTransport.beginRun({ selftest: 'runtime-input-over-12mib-ceiling' })
    await assert.rejects(
      globalThis.fetch('https://metadata.example.invalid/too-large.torrent'),
      /response_too_large/
    )
    const tooLargeRuntimeInputTrace = await runtimeInputLimitTransport.endRun(tooLargeRuntimeInputRun)
    assert.match(tooLargeRuntimeInputTrace.requests[0].error || '', /^response_too_large:/)
    assert.equal(tooLargeRuntimeInputTrace.requests[0].byteLength, null)
  } finally {
    restoreRuntimeInputLimitFetch()
  }

  // `endRun()` leaves the wrapper installed specifically to stop a continuation which
  // outlived the cascade deadline from silently reverting to untraced raw fetch.  The
  // selected-torrent verifier gets a separate, GET-only API after closure; it cannot use
  // that API to bypass an active cascade.
  let postCascadeRawCalls = 0
  const postCascadeTransport = createStrictAutoGrabTransport({
    fetchImpl: async () => new Response('', { status: 200 }),
    rawFetchImpl: async () => {
      postCascadeRawCalls++
      return new Response('selected metadata', { status: 200 })
    }
  })
  const restorePostCascadeFetch = postCascadeTransport.install({})
  try {
    const postCascadeRun = postCascadeTransport.beginRun({ selftest: 'post-cascade-fetch-boundary' })
    await globalThis.fetch('https://releases.moe/api/collections/entries/records?filter=alID=42')
    await postCascadeTransport.endRun(postCascadeRun)
    assert.equal(postCascadeRawCalls, 1)
    await assert.rejects(
      globalThis.fetch('https://releases.moe/api/collections/entries/records?filter=alID=42'),
      /cascade_deadline_aborted/
    )
    assert.equal(postCascadeRawCalls, 1, 'late global fetch never falls through to raw transport')

    const selectedMetadata = await postCascadeTransport.fetchPostCascadeVerification('https://nyaa.si/download/42')
    assert.equal(await selectedMetadata.text(), 'selected metadata')
    assert.equal(postCascadeRawCalls, 2, 'explicit post-cascade verifier fetch remains available')
    await assert.rejects(
      postCascadeTransport.fetchPostCascadeVerification('https://nyaa.si/download/42', { method: 'POST' }),
      /strict_transport_post_cascade_fetch_get_required/
    )

    const activePostCascadeRun = postCascadeTransport.beginRun({ selftest: 'post-cascade-fetch-active-run' })
    await assert.rejects(
      postCascadeTransport.fetchPostCascadeVerification('https://nyaa.si/download/42'),
      /strict_transport_post_cascade_fetch_during_active_run/
    )
    await postCascadeTransport.endRun(activePostCascadeRun)
    postCascadeTransport.releaseRun(postCascadeRun)
    assert.equal(postCascadeTransport.getTrace(postCascadeRun), null, 'persisted traces do not accumulate across 10000 targets')
    assert.ok(postCascadeTransport.getTrace(activePostCascadeRun), 'releasing one trace preserves the other')
  } finally {
    restorePostCascadeFetch()
  }

  // Runtime inputs intentionally preserve the production callers' one-shot behavior:
  // a 5xx remains a response for the caller to handle, with exactly one audited attempt.
  let oneShotCalls = 0
  const oneShotTransport = createStrictAutoGrabTransport({
    fetchImpl: async () => new Response('', { status: 200 }),
    rawFetchImpl: async () => {
      oneShotCalls++
      return new Response('temporarily unavailable', { status: 503 })
    }
  })
  const restoreOneShotFetch = oneShotTransport.install({})
  try {
    const oneShotRun = oneShotTransport.beginRun({ selftest: 'runtime-input-one-shot' })
    const unavailable = await globalThis.fetch('https://releases.moe/api/collections/entries/records?filter=alID=42')
    assert.equal(unavailable.status, 503, 'one-shot raw fetch returns the original non-OK response')
    const oneShotTrace = await oneShotTransport.endRun(oneShotRun)
    assert.equal(oneShotCalls, 1, 'runtime input does not inherit Electron retry escalation')
    assert.equal(oneShotTrace.requests[0].status, 503)
    assert.equal(oneShotTrace.requests[0].ok, false)
    assert.equal(oneShotTrace.requests[0].error, 'HTTP 503')
    assert.equal(oneShotTrace.requests[0].attempts.length, 1)
    assert.equal(oneShotTrace.requests[0].attempts[0].retryable, false)
    assert.deepEqual(oneShotTrace.sourceHealth.failures, [{
      requestId: 1,
      host: 'releases.moe',
      reason: 'HTTP 503'
    }])
  } finally {
    restoreOneShotFetch()
  }

  const wrongTargetTransport = createStrictAutoGrabTransport({
    fetchImpl: async () => new Response('', { status: 200 }),
    rawFetchImpl: async () => new Response('{"items":[{"alID":99,"expand":{"trs":[]}}]}', { status: 200 })
  })
  const restoreWrongTargetFetch = wrongTargetTransport.install({})
  try {
    const wrongTargetRun = wrongTargetTransport.beginRun({ selftest: 'seadex-wrong-target' })
    await globalThis.fetch('https://releases.moe/api/collections/entries/records?filter=alID=42')
    const wrongTargetTrace = await wrongTargetTransport.endRun(wrongTargetRun)
    assert.equal(wrongTargetTrace.requests[0].sourceValidation.reason, 'response_target_mismatch')
    assert.equal(wrongTargetTrace.sourceHealth.verdict, 'unproven')
  } finally {
    restoreWrongTargetFetch()
  }

  // Tracker keys are arbitrary twenty-byte strings: UTF-8 round-tripping would
  // corrupt valid bencoded responses. The tracer must hash the original binary clone.
  const scrapeHashA = '%00'.repeat(20)
  const scrapeHashB = '%FF'.repeat(20)
  const scrapeUrl = `http://nyaa.tracker.wf:7777/scrape?info_hash=${scrapeHashA}&info_hash=${scrapeHashB}`
  const sukebeiScrapeUrl = `http://sukebei.tracker.wf:8888/scrape?info_hash=${scrapeHashA}&info_hash=${scrapeHashB}`
  const scrapeBytes = Uint8Array.from([100, 53, 58, 102, 105, 108, 101, 115, 100, 50, 48, 58,
    ...Array(20).fill(255), 100, 56, 58, 99, 111, 109, 112, 108, 101, 116, 101, 105, 49, 101, 101, 101, 101])
  const scrapeTransport = createStrictAutoGrabTransport({
    fetchImpl: async () => new Response('', { status: 200 }),
    rawFetchImpl: async () => new Response(scrapeBytes, { status: 200 })
  })
  const restoreScrapeFetch = scrapeTransport.install({})
  try {
    const scrapeRun = scrapeTransport.beginRun({ selftest: 'seeder-scrape-binary-runtime-input' })
    const scrapeResponse = await globalThis.fetch(scrapeUrl, { method: 'GET' })
    assert.deepEqual(new Uint8Array(await scrapeResponse.arrayBuffer()), scrapeBytes)
    const scrapeTrace = await scrapeTransport.endRun(scrapeRun)
    const record = scrapeTrace.requests[0]
    assert.equal(record.runtimeInput.kind, 'seeder_scrape')
    assert.equal(record.url, scrapeUrl, 'binary query bytes remain canonical and unchanged')
    assert.equal(record.byteLength, scrapeBytes.byteLength)
    assert.equal(record.sha256, sha256Bytes(scrapeBytes))
    assert.equal(record.attempts[0].sha256, record.sha256)
    assert.notEqual(record.sha256, sha256Bytes(Buffer.from(Buffer.from(scrapeBytes).toString('utf8'))))
    assert.equal(scrapeTrace.runtimeInputs.untracedFetches, 0)
    assert.equal(scrapeTrace.sourceHealth.verdict, 'unproven', 'tracker counts cannot establish search source health')
    assert.deepEqual(scrapeTrace.sourceHealth.failures, [{ requestId: null, host: null, reason: 'no_search_source_requests' }])
    const sukebeiRun = scrapeTransport.beginRun({ selftest: 'sukebei-scrape-binary-runtime-input' })
    const sukebeiResponse = await globalThis.fetch(sukebeiScrapeUrl, { method: 'GET' })
    assert.deepEqual(new Uint8Array(await sukebeiResponse.arrayBuffer()), scrapeBytes)
    const sukebeiTrace = await scrapeTransport.endRun(sukebeiRun)
    assert.equal(sukebeiTrace.requests[0].runtimeInput.kind, 'seeder_scrape')
    assert.equal(sukebeiTrace.requests[0].url, sukebeiScrapeUrl)
    assert.equal(sukebeiTrace.requests[0].sha256, sha256Bytes(scrapeBytes))
    assert.equal(sukebeiTrace.runtimeInputs.untracedFetches, 0)
    for (const [url, method] of [
      [scrapeUrl, 'POST'], [scrapeUrl.replace('http:', 'https:'), 'GET'],
      [scrapeUrl.replace(':7777', ':7778'), 'GET'], [scrapeUrl.replace('/scrape?', '/announce?'), 'GET'],
      [scrapeUrl.replace('nyaa.tracker.wf', 'www.nyaa.tracker.wf'), 'GET'],
      [scrapeUrl.replace('%FF', '%ff'), 'GET'], [`${scrapeUrl}&token=x`, 'GET'],
      [`http://nyaa.tracker.wf:7777/scrape?info_hash=${scrapeHashA}&info_hash=${scrapeHashA}`, 'GET'],
      [`http://nyaa.tracker.wf:7777/scrape?info_hash=${scrapeHashB}&info_hash=${scrapeHashA}`, 'GET'],
      [`http://nyaa.tracker.wf:7777/scrape?info_hash=${'%00'.repeat(19)}`, 'GET'],
      [sukebeiScrapeUrl, 'POST'], [sukebeiScrapeUrl.replace(':8888', ':7777'), 'GET'],
      [sukebeiScrapeUrl.replace('/scrape?', '/announce?'), 'GET'],
      [sukebeiScrapeUrl.replace('sukebei.tracker.wf', 'evil.test'), 'GET'],
      [sukebeiScrapeUrl.replace('%FF', '%ff'), 'GET'], [`${sukebeiScrapeUrl}&token=x`, 'GET']
    ]) assert.equal(runtimeInputKind(url, method), 'unknown_global_fetch', `${method} ${url}`)
  } finally {
    restoreScrapeFetch()
  }

  // An unexpected raw endpoint is still recorded, but its explicit nonzero count makes a
  // certificate fail closed instead of silently treating it as a supported cascade input.
  const unknownTransport = createStrictAutoGrabTransport({
    fetchImpl: async () => new Response('', { status: 200 }),
    rawFetchImpl: async () => new Response('unexpected', { status: 200 })
  })
  const restoreUnknownFetch = unknownTransport.install({})
  try {
    const unknownRun = unknownTransport.beginRun({ selftest: 'unknown-runtime-input' })
    await globalThis.fetch('https://example.invalid/unexpected-input')
    const unknownTrace = await unknownTransport.endRun(unknownRun)
    assert.equal(unknownTrace.runtimeInputs.untracedFetches, 1)
    assert.deepEqual(unknownTrace.runtimeInputs.requestIds, [1])
    assert.equal(unknownTrace.requests[0].runtimeInput.kind, 'unknown_global_fetch')
  } finally {
    restoreUnknownFetch()
  }

  // Raw runtime inputs share the same close barrier as IPC-shaped host requests. A host
  // deadline must abort the actual forwarded fetch and leave a complete terminal attempt,
  // not a dangling SeaDex/relations request that can change cache state after reporting.
  let rawPendingSawAbort = false
  const rawPendingTransport = createStrictAutoGrabTransport({
    fetchImpl: async () => new Response('', { status: 200 }),
    rawFetchImpl: async (_input, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        rawPendingSawAbort = true
        reject(init.signal.reason || cascadeDeadlineAbort())
      }, { once: true })
    })
  })
  const restoreRawPendingFetch = rawPendingTransport.install({})
  try {
    const rawPendingRun = rawPendingTransport.beginRun({ selftest: 'runtime-input-deadline-close' })
    const rawPending = globalThis.fetch('https://raw.githubusercontent.com/erengy/anime-relations/master/anime-relations.txt')
    await Promise.resolve()
    const rawPendingTrace = await rawPendingTransport.endRun(rawPendingRun)
    await assert.rejects(rawPending, /cascade_deadline_aborted/)
    assert.equal(rawPendingSawAbort, true)
    const rawClosed = rawPendingTrace.requests[0]
    assert.equal(rawClosed.runtimeInput.kind, 'anime_relations')
    assert.equal(rawClosed.error, 'cascade_deadline_aborted')
    assert.equal(rawClosed.timeout, true)
    assert.ok(rawClosed.finishedAt)
    assert.equal(rawClosed.attempts.length, 1)
    assert.equal(rawClosed.attempts[0].error, 'cascade_deadline_aborted')
    assert.equal(rawClosed.attempts[0].timeout, true)
  } finally {
    restoreRawPendingFetch()
  }

  // The shared Electron HTTP helper retries retryable 5xx/429 failures twice, waiting
  // 400ms then 800ms.  Keep all attempts under one logical trace request so reporters
  // retain their stable request IDs while replay evidence stays complete.
  let retryCalls = 0
  const retryTransport = createStrictAutoGrabTransport({
    fetchImpl: async () => {
      retryCalls++
      if (retryCalls === 1) return new Response('temporarily unavailable', { status: 503 })
      if (retryCalls === 2) return new Response('rate limited', { status: 429 })
      return new Response(JSON.stringify({
        streams: [{
          infoHash: h1,
          title: '[Test] Retry Example - 01\n👤 5 💾 1.0 GB'
        }]
      }), { status: 200 })
    }
  })
  const retryRun = retryTransport.beginRun({ selftest: 'retry' })
  const retried = await retryTransport.seasonal.searchTorrentio({ kitsuId: 42, episode: 1 })
  assert.equal(retried.ok, true)
  assert.equal(retried.items.length, 1)
  const retryTrace = await retryTransport.endRun(retryRun)
  assert.equal(retryCalls, 3)
  assert.equal(retryTrace.requests.length, 1)
  assert.deepEqual(retryTrace.requests[0].attempts.map((attempt) => attempt.status), [503, 429, 200])
  assert.deepEqual(retryTrace.requests[0].attempts.map((attempt) => attempt.retryDelayMs), [400, 800, null])
  assert.equal(retryTrace.requests[0].status, 200)
  assert.equal(retryTrace.requests[0].error, null)
  assert.equal(retryTrace.requests[0].timeout, false)
  assert.equal(retryTrace.requests[0].attemptCount, 3)
  assert.ok(retryTrace.requests[0].attempts.every((attempt) => /^[a-f0-9]{64}$/.test(attempt.sha256 || '')))

  // If the cascade deadline lands between attempts, preserve the received 503 and append
  // one explicit terminal (non-network) abort entry.  A report must never see the 503 as
  // the logical final result when the run was actually closed during its retry backoff.
  let retrySleepCalls = 0
  let firstRetryableResponse
  const firstRetryableResponseSeen = new Promise((resolve) => { firstRetryableResponse = resolve })
  const retrySleepTransport = createStrictAutoGrabTransport({
    fetchImpl: async () => {
      retrySleepCalls++
      firstRetryableResponse()
      return new Response('temporarily unavailable', { status: 503 })
    }
  })
  const retrySleepRun = retrySleepTransport.beginRun({ selftest: 'deadline-during-retry-sleep' })
  const retrySleepSearch = retrySleepTransport.seasonal.searchTorrentio({ kitsuId: 42, episode: 1 })
  await firstRetryableResponseSeen
  // Let `getText` classify the 503 and enter its abortable 400ms sleep.
  await new Promise((resolve) => setTimeout(resolve, 0))
  const retrySleepTrace = await retrySleepTransport.endRun(retrySleepRun)
  const retrySleepResult = await retrySleepSearch
  assert.equal(retrySleepResult.ok, false)
  assert.equal(retrySleepCalls, 1, 'deadline abort prevents the scheduled second HTTP attempt')
  const retrySleepRequest = retrySleepTrace.requests[0]
  assert.equal(retrySleepRequest.attempts.length, 2)
  assert.equal(retrySleepRequest.attempts[0].status, 503)
  const retrySleepTerminal = retrySleepRequest.attempts.at(-1)
  assert.equal(retrySleepTerminal.terminal, 'cascade_deadline_aborted')
  assert.equal(retrySleepTerminal.attempt, 2)
  assert.equal(retrySleepTerminal.maxAttempts, 3)
  assert.equal(retrySleepTerminal.status, null)
  assert.equal(retrySleepTerminal.byteLength, null)
  assert.equal(retrySleepTerminal.sha256, null)
  assert.equal(retrySleepTerminal.ok, false)
  assert.equal(retrySleepTerminal.timeout, true)
  assert.equal(retrySleepTerminal.error, 'cascade_deadline_aborted')
  assert.equal(retrySleepTerminal.retryable, false)
  assert.equal(retrySleepTerminal.retryDelayMs, null)
  assert.equal(retrySleepRequest.status, retrySleepTerminal.status)
  assert.equal(retrySleepRequest.byteLength, retrySleepTerminal.byteLength)
  assert.equal(retrySleepRequest.sha256, retrySleepTerminal.sha256)
  assert.equal(retrySleepRequest.ok, retrySleepTerminal.ok)
  assert.equal(retrySleepRequest.timeout, retrySleepTerminal.timeout)
  assert.equal(retrySleepRequest.error, retrySleepTerminal.error)

  // `cascadeSearch` can time out a host while a transport fetch is still awaiting the
  // network.  endRun must abort it, await its closure, and persist a terminal result —
  // never a request with null timing/error fields that later mutates after reporting.
  let sawAbort = false
  const pendingTransport = createStrictAutoGrabTransport({
    fetchImpl: (_url, request) => new Promise((resolve, reject) => {
      request.signal.addEventListener('abort', () => {
        sawAbort = true
        reject(request.signal.reason || cascadeDeadlineAbort())
      }, { once: true })
    })
  })
  const pendingRun = pendingTransport.beginRun({ selftest: 'deadline-close' })
  const pendingSearch = pendingTransport.seasonal.searchTorrentio({ kitsuId: 42, episode: 1 })
  await Promise.resolve()
  const pendingTrace = await pendingTransport.endRun(pendingRun)
  const pendingResult = await pendingSearch
  assert.equal(pendingResult.ok, false, 'host client exposes the production IPC failure shape')
  assert.equal(sawAbort, true)
  assert.equal(pendingTrace.requests.length, 1)
  const closed = pendingTrace.requests[0]
  assert.equal(closed.error, 'cascade_deadline_aborted')
  assert.equal(closed.timeout, true)
  assert.ok(closed.finishedAt)
  assert.ok(Number.isFinite(closed.durationMs))
  assert.equal(closed.attempts.length, 1)
  assert.equal(closed.attempts[0].error, 'cascade_deadline_aborted')
  assert.ok(closed.attempts[0].finishedAt)
  assert.equal(pendingTrace.sourceHealth.verdict, 'unproven')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(JSON.stringify(pendingTransport.getTrace(pendingRun)), JSON.stringify(pendingTrace), 'closed trace cannot mutate later')
  for (const mode of ['expired', 'active', 'retry-delay']) {
    let calls = 0
    const deadlineAt = Date.now() + (mode === 'expired' ? -1 : 40)
    const bounded = createStrictAutoGrabTransport({ fetchImpl: async () => {
      calls++
      if (mode === 'active') await sleep(80)
      return new Response('[]', { status: mode === 'retry-delay' ? 503 : 200 })
    } })
    const run = bounded.beginRun({ selftest: `host-deadline-${mode}` })
    const result = await bounded.seasonal.searchAnimetosho({ aid: 42, deadlineAt })
    const trace = await bounded.endRun(run)
    assert.equal(result.ok, false)
    assert.equal(result.error, 'host_deadline_aborted')
    assert.equal(calls, mode === 'expired' ? 0 : 1, 'no request or retry may start after the host deadline')
    assert.equal(trace.sourceHealth.verdict, 'unproven')
    const request = trace.requests[0]
    assert.equal(request.request.options.deadlineAt, deadlineAt)
    assert.equal(request.error, 'host_deadline_aborted')
    // A timer may fire a few ms before the wall clock reaches it (libuv's cached loop time, seen on Linux).
    assert.ok(Date.parse(request.finishedAt) >= deadlineAt - 20, `finished ${deadlineAt - Date.parse(request.finishedAt)} ms before the deadline`)
    assert.equal(request.attempts.at(-1).retryable, false)
    assert.equal(request.attempts.at(-1).terminal, mode === 'active' ? undefined : 'host_deadline_aborted')
  }
  return { trace, retryTrace, pendingTrace }
}

if (process.argv[1] && new URL(import.meta.url).pathname === new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).pathname && process.argv.includes('--strict-autograb-transport-selftest')) {
  await strictAutograbTransportSelftest()
  console.log('strict AutoGrab transport self-test passed')
}
