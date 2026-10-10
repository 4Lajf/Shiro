/** Node-safe provider failure policy shared by production adapters and the audit transport. */
import { validateSeederScrapeReceipt } from '../../../../common/modules/seasonal/grab/seederScrape.js'
export const PROVIDER_BACKOFF_VERSION = 'provider-backoff-v1'
export function providerFailureKind (error) {
  const message = String(error?.message || error || '')
  if (/timeout|deadline_aborted|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|network|socket/i.test(message)) return 'timeout_or_network'
  if (/HTTP (?:5\d\d|429)/.test(message)) return 'http_transient'
  if (/invalid_tokyotosho_rss_response/.test(message)) return 'malformed_response'
  return null
}

export const HOST_BREAKER_VERSION = 'host-breaker-v1'

/**
 * What counts against an Anime Tosho host's breaker: the provider-backoff classification
 * plus a malformed body (a mirror answering a maintenance page is down for our purposes).
 * The caller's own deadline running out is not the host's fault and counts for nothing —
 * unless an earlier attempt of that same request had already failed on its own (its own
 * request timeout, a 5xx) and the deadline only cut the retry short: that deadline abort
 * carries the attempt's error as `hostFailure`, and the request counts as that failure. This
 * is how a host that accepts connections and never answers opens the breaker, since a lone
 * attempt cut by the deadline proves nothing about the host.
 * @param {any} error
 * @returns {string | null}
 */
export function hostBreakerFailureKind (error) {
  const deadline = ['HOST_DEADLINE_ABORTED', 'CASCADE_DEADLINE_ABORTED'].includes(error?.code) ||
    /^(?:host|cascade)_deadline_aborted$/.test(String(error?.message || ''))
  if (deadline) {
    const cause = error?.hostFailure
    return cause && cause !== error && !['HOST_DEADLINE_ABORTED', 'CASCADE_DEADLINE_ABORTED'].includes(cause?.code)
      ? hostBreakerFailureKind(cause) : null
  }
  if (['PROVIDER_BACKOFF', 'HOST_BREAKER_OPEN'].includes(error?.code)) return null
  const kind = providerFailureKind(error)
  if (kind) return kind
  const text = `${error?.message || error || ''} ${error?.code || ''}`
  // The two runtimes word one outage differently, and both must count the same: Node's fetch
  // (the strict benchmark transport) says `fetch failed` / ECONNREFUSED / UND_ERR_*, Electron's
  // net.request (the app) says `net::ERR_CONNECTION_REFUSED`, `net::ERR_NAME_NOT_RESOLVED`,
  // `net::ERR_CERT_*`, ... Every `net::ERR_*` is a failure to talk to the host.
  if (/fetch failed|ECONNREFUSED|UND_ERR|net::ERR_/i.test(text)) return 'timeout_or_network'
  // A host refusing us outright is down for our purposes; a 400 (an over-long query) is ours.
  if (/HTTP 403\b/.test(text)) return 'http_refused'
  // A 200 maintenance page that is not JSON / XML: JSON.parse's SyntaxError or a parser's own
  // invalid-response code.
  if (error?.name === 'SyntaxError' || error instanceof SyntaxError) return 'malformed_response'
  return /invalid_(?:nyaa_rss|animetosho\w*)_response|INVALID_PROVIDER_RESPONSE/.test(text) ? 'malformed_response' : null
}

/**
 * Circuit breaker for the Anime Tosho hosts (NyaaCacheV2 and feed.animetosho.net).
 *
 * After `threshold` consecutive failures the host is skipped for a flat `openMs` and the
 * caller takes its fallback path. Once that window passes, requests are let through again
 * (half-open): one success closes the breaker, one more failure re-opens it for another
 * window. Errors that say nothing about the host (an HTTP 400 for an over-long query, the
 * caller's own deadline) neither count nor reset. No sleeping; state lives for the process.
 *
 * @param {{ now?: () => number, threshold?: number, openMs?: number }} [opts]
 */
export function createHostCircuitBreaker ({ now = Date.now, threshold = 3, openMs = 10 * 60_000 } = {}) {
  /** @type {Map<string, { failures: number, reason: string, openUntil: number | null }>} */
  const states = new Map()
  return {
    /** @param {string} host */
    allow (host) {
      const state = states.get(host)
      return !state || state.openUntil == null || now() >= state.openUntil
    },
    /** @param {string} host */
    snapshot (host) {
      const state = states.get(host)
      return { version: HOST_BREAKER_VERSION, host, failures: state?.failures || 0,
        reason: state?.reason || null, openUntil: state?.openUntil ?? null, open: !this.allow(host) }
    },
    /** @param {string} host */
    success (host) { states.delete(host) },
    /** @param {string} host @param {any} error */
    failure (host, error) {
      const reason = hostBreakerFailureKind(error)
      if (!reason) return
      const failures = (states.get(host)?.failures || 0) + 1
      states.set(host, { failures, reason, openUntil: failures >= threshold ? now() + openMs : null })
    }
  }
}

/** The breaker refusing a request, shaped like any other transport failure. */
export function hostBreakerOpenError (host) {
  return Object.assign(new Error(`host_breaker_open:${host}`), { code: 'HOST_BREAKER_OPEN' })
}

/** No sleeping and one half-open request. State survives individual title/run resets. */
export function createProviderBackoff ({ now = Date.now, threshold = 2, baseMs = 60_000, maxMs = 15 * 60_000 } = {}) {
  const states = new Map()
  return {
    enter (provider) {
      const state = states.get(provider)
      if (!state || state.failures < threshold) return null
      if (now() < state.retryAt || state.probing) {
        const error = Object.assign(new Error(`provider_backoff:${provider}`), { code: 'PROVIDER_BACKOFF',
          providerBackoff: { version: PROVIDER_BACKOFF_VERSION, provider, failures: state.failures,
            reason: state.reason, openedAt: state.openedAt, retryAt: state.retryAt, observedAt: now(), probing: !!state.probing } })
        throw error
      }
      state.probing = true
      return { halfOpen: true }
    },
    success (provider) { states.delete(provider) },
    failure (provider, error) {
      if (error?.code === 'PROVIDER_BACKOFF') return
      const reason = providerFailureKind(error)
      if (!reason) { states.delete(provider); return }
      const old = states.get(provider)
      const failures = (old?.failures || 0) + 1
      const delay = Math.min(maxMs, baseMs * 2 ** Math.min(10, Math.max(0, failures - threshold)))
      states.set(provider, { failures, reason, openedAt: now(), retryAt: now() + delay, probing: false })
    }
  }
}

/** A provider's optional failure cannot prove an empty search, or supply absent file evidence. */
export async function sourceDeliveryHealth (sourceHealth, selection, { torrentPayload = null } = {}) {
  if (sourceHealth?.verdict === 'healthy') return { version: 'source-delivery-health-v1', verdict: 'healthy', discoveryComplete: true, failures: [] }
  const file = selection?.selectedFileVerification
  const finality = selection?.operationalFinality
  const indexes = file?.deliverySelectedFileIndexes
  const hash = String(selection?.selected?.infoHash || '').toLowerCase()
  const fileProven = selection?.ok === true && /^[a-f\d]{40}$/.test(hash) && file?.verification?.verdict === 'verified' &&
    file?.fetchStatus === 'fetched' && String(file?.manifest?.infoHash || '').toLowerCase() === hash &&
    /^[a-f\d]{64}$/i.test(file?.torrentSha256 || '') && /^[a-f\d]{64}$/i.test(file?.manifestSha256 || '') &&
    Array.isArray(file?.manifest?.files) && Array.isArray(indexes) && indexes.length > 0 &&
    new Set(indexes).size === indexes.length && indexes.every(index => Number.isInteger(index) && index >= 0 && index < file.manifest.files.length)
  let measured = finality?.verdict === 'verified_measured_seeders' && finality.reason === 'source_measured_live_seeders' &&
    Number.isFinite(finality.seeders) && finality.seeders > 0 && selection?.selected?.seeders != null && Number(selection.selected.seeders) === finality.seeders
  if (!measured && selection?.selected?.seeders == null && finality?.verdict === 'verified_tracker_seeders' &&
      finality.reason === 'tracker_measured_live_seeders' && file?.seederScrape?.hashes?.includes(hash)) {
    const scrape = await validateSeederScrapeReceipt(file.seederScrape, file.seederScrape.hashes, { torrentPayload })
    measured = scrape.ok && scrape.counts.get(hash) > 0 && scrape.counts.get(hash) === finality.seeders
  }
  return { version: 'source-delivery-health-v1', verdict: fileProven && measured ? 'optional_source_degraded' : 'unproven',
    discoveryComplete: false, failures: sourceHealth?.failures || [], fileProven, measuredSeeders: measured }
}

/** The API uses an identical, path-specific JSON error for absent indexed works. An
 * independently successful response from the same route family is mandatory to distinguish
 * this from an unavailable route. Unknown/generic 404 responses never become empty results. */
export function tsukihimeRoute (rawUrl) {
  try {
    const url = new URL(rawUrl)
    if (url.origin !== 'https://api.tsukihime.org') return null
    if (/^\/v1\/animes\/anilist\/\d+$/.test(url.pathname)) return 'anilist'
    if (/^\/v1\/animes\/anidb\/\d+$/.test(url.pathname)) return 'anidb'
    if (/^\/v1\/animes\/\d+\/episodes\/\d+$/.test(url.pathname)) return 'episode'
  } catch {}
  return null
}
export function tsukihimeSemantic404 (url, status, text, control) {
  const route = tsukihimeRoute(url)
  if (status !== 404 || !route || !control || control.route !== route || control.valid !== true) return false
  try {
    const body = JSON.parse(text)
    return Object.keys(body).length === 1 && body.detail === `Tsukihime API Error: URL '/api${new URL(url).pathname}' does not exist.`
  } catch { return false }
}
