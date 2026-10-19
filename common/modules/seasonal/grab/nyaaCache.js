/**
 * Nyaa search identity and URLs (shared by the Electron client, the strict benchmark transport
 * and the benchmark report), plus the NyaaCacheV2 (Anime Tosho's nyaa.si mirror) error
 * fallback that ONLY the strict benchmark transport and its report still use.
 *
 * The app no longer asks the cache: a failed nyaa.si search is retried with backoff and
 * otherwise waits for the next poll (nyaaRetry.js, cascadeSearch's `createNyaaHealth`). The
 * cache router below (`nyaaSearchWithCacheFallback` and its timeouts, `normalizeNyaaCacheItem`,
 * the `via: 'cache'` URL, `NYAA_CACHE_BREAKER_KEY`, the recovery checks) stays only until the
 * benchmark transport drops it too.
 *
 * nyaa.si (and sukebei.nyaa.si) stay the primary title search for every episode age. The
 * cache is NOT a drop-in replacement: measured 2026-10-10 over 753 real queries it only holds
 * torrents from 2017 on, its search engine misses queries nyaa answers, and 40% of its
 * cache-only rows are torrents nyaa deleted. So it is asked only when nyaa.si errors or times
 * out for that exact query — never because nyaa.si answered with zero rows.
 *
 * Pure: no Electron, no network.
 */
import { NYAA_CACHE_ROOTS, ANIMETOSHO_FEED } from './animetoshoHosts.js'

/**
 * nyaa.si's own per-request deadline, past which the query counts as timed out and the cache
 * answers it. It has to sit well inside the cascade's nyaa host budget
 * (`LADDER_HOST_TIMEOUT_MS`, 15s): at 15s a hanging nyaa.si only reached the cache once the
 * cascade had already abandoned the host, so only fast errors were ever recovered. nyaa.si's
 * RSS answers in ~0.9-4s (p95); 6s leaves the fallback most of the budget even when the very
 * first query of a serial ladder hangs. A caller's `deadlineAt` tightens it further
 * (`nyaaOriginTimeoutMs`). The cap exists only to leave the cache room to answer: a search
 * with no cache fallback (the manual search modal) keeps nyaa.si's whole wait.
 */
export const NYAA_ORIGIN_TIMEOUT_MS = 6000
/** The cache answers in ~0.3s; a slower answer is a failed fallback, not a slow success. */
export const NYAA_CACHE_TIMEOUT_MS = 5000
/**
 * Least budget left (before the caller's `deadlineAt`) for the cache fallback to start. Below
 * it the cache could only answer after the cascade has stopped listening, so the nyaa.si
 * failure stands: a late answer would be a recovery nobody used.
 */
export const NYAA_CACHE_MIN_BUDGET_MS = 750

/**
 * The nyaa.si request timeout for a search that must finish by `deadlineAt` (when given).
 *
 * With a cache fallback it is `NYAA_ORIGIN_TIMEOUT_MS`, or less when the deadline is nearer.
 * Without one (`cacheFallback: false`) nothing could answer a timed-out nyaa.si, so a slow
 * answer is still the answer: the caller's deadline alone bounds it, and with no deadline the
 * request sets no timer of its own (`0`), as nyaa.si searches always did.
 * @param {unknown} deadlineAt epoch ms, or nothing
 * @param {number} [nowMs]
 * @param {{ cacheFallback?: boolean }} [opts]
 * @returns {number} milliseconds; `0` means no timeout of its own
 */
export function nyaaOriginTimeoutMs (deadlineAt, nowMs = Date.now(), { cacheFallback = true } = {}) {
  const hasDeadline = typeof deadlineAt === 'number' && Number.isFinite(deadlineAt)
  if (!cacheFallback) return hasDeadline ? Math.max(1, deadlineAt - nowMs) : 0
  if (!hasDeadline) return NYAA_ORIGIN_TIMEOUT_MS
  return Math.max(1, Math.min(NYAA_ORIGIN_TIMEOUT_MS, deadlineAt - nowMs))
}

/**
 * The cache fallback's timeout, or `null` when too little of the caller's budget is left for
 * it to start at all (`NYAA_CACHE_MIN_BUDGET_MS`).
 * @param {unknown} deadlineAt
 * @param {number} [nowMs]
 * @returns {number | null}
 */
export function nyaaCacheTimeoutMs (deadlineAt, nowMs = Date.now()) {
  if (typeof deadlineAt !== 'number' || !Number.isFinite(deadlineAt)) return NYAA_CACHE_TIMEOUT_MS
  const left = deadlineAt - nowMs
  return left >= NYAA_CACHE_MIN_BUDGET_MS ? Math.min(NYAA_CACHE_TIMEOUT_MS, left) : null
}
/** `discoveredVia` value on rows the cache answered. */
export const NYAA_CACHE_PROVENANCE = 'nyaa_cache'
/**
 * Circuit breaker for the Anime Tosho hosts (cache and feed): after this many consecutive
 * failures a host is skipped for `openMs`, and the fallback path answers instead.
 */
export const ANIMETOSHO_HOST_BREAKER = Object.freeze({ threshold: 3, openMs: 10 * 60 * 1000 })
export const NYAA_CACHE_BREAKER_KEY = 'nyaa_cache'
export const ANIMETOSHO_FEED_BREAKER_KEY = 'animetosho_feed'
/**
 * Per-attempt timeout of a feed.animetosho.net JSON search (eid / aid / title). It must sit
 * well under the cascade's Anime Tosho host budget (15s): with the request timeout equal to
 * that budget, every stalled request lost to the caller's own deadline first, which the breaker
 * rightly ignores, so a host that accepts connections and never answers could never open it.
 * Recorded answers: p50 0.3s, p99 1.9s, max 3.0s (live-full-v3, 427 attempts).
 */
export const ANIMETOSHO_FEED_TIMEOUT_MS = 6000
/**
 * The Torznab route is one attempt with its own, tighter timeout: it runs alongside the eid
 * and aid routes as an extra route, so a stalled `/api` gives up long before the host budget
 * and leaves the JSON routes' answer standing (live: 0.3-0.5s).
 */
export const ANIMETOSHO_TORZNAB_TIMEOUT_MS = 5000
/** `skipped` reason of a recorded request the breaker refused; it counts as a failed source. */
export const HOST_BREAKER_SKIP_REASON = 'host_breaker_open'

/**
 * @param {unknown} domain
 * @returns {'nyaa' | 'sukebei'}
 */
export function nyaaSearchHost (domain) {
  return String(domain || '').includes('sukebei') ? 'sukebei' : 'nyaa'
}

/**
 * The RSS URL for one nyaa search, on nyaa.si itself (`via: 'origin'`) or on the cache.
 * Both sides take the identical query string.
 *
 * @param {{ via: 'origin' | 'cache', domain?: string, category: string, filter: string, q: string }} opts
 */
export function nyaaRssUrl ({ via, domain = 'nyaa.si', category, filter, q }) {
  const params = `?page=rss&c=${encodeURIComponent(category)}&f=${filter}&q=${encodeURIComponent(q)}`
  if (via === 'cache') return `${NYAA_CACHE_ROOTS[nyaaSearchHost(domain)]}${params}`
  return `https://${nyaaSearchHost(domain) === 'sukebei' ? 'sukebei.nyaa.si' : 'nyaa.si'}/${params}`
}

/**
 * Whether a failed nyaa.si search may be answered by the cache. Every failure of nyaa.si
 * itself qualifies (network error, timeout, HTTP error, an unparseable body); the caller's own
 * deadline running out does not — nothing may start after it.
 *
 * @param {any} error
 */
export function nyaaCacheFallbackEligible (error) {
  const code = String(error?.code || '')
  if (code === 'HOST_DEADLINE_ABORTED' || code === 'CASCADE_DEADLINE_ABORTED') return false
  return !/^(?:host|cascade)_deadline_aborted$/.test(String(error?.message || ''))
}

/**
 * One nyaa search with the cache as its error fallback. Only the strict benchmark transport
 * runs its requests through this; the Electron client asks nyaa.si alone (nyaaRetry.js).
 *
 * - `origin(timeoutMs)` performs the nyaa.si request with that timeout
 *   (`nyaaOriginTimeoutMs`; `0` = no timer of its own) and resolves to parsed rows. Its rows,
 *   including an empty list, are the answer.
 * - `cacheFallback: false` (the manual search modal, which has no deletion check) never asks
 *   the cache, and so does not cut nyaa.si short to make room for it.
 * - Only when it throws (and `nyaaCacheFallbackEligible`) is `cache(timeoutMs)` asked —
 *   unless `cacheAllowed()` says the cache's breaker is open, or the caller's `deadlineAt`
 *   leaves less than `NYAA_CACHE_MIN_BUDGET_MS` (an answer then would arrive after the
 *   cascade stopped listening). Cache rows come back normalised (`normalizeNyaaCacheItem`);
 *   a row whose nyaa listing cannot be read (`nyaaIdentity` null) is dropped.
 * - When the cache fails too, the ORIGINAL nyaa.si error is rethrown: the search failed.
 *
 * @template T
 * @param {{
 *   origin: (timeoutMs: number) => Promise<T[]>,
 *   cache: (timeoutMs: number) => Promise<T[]>,
 *   cacheAllowed?: () => boolean,
 *   cacheFallback?: boolean,
 *   deadlineAt?: number,
 *   now?: () => number
 * }} routes
 * @returns {Promise<{ items: any[], via: 'nyaa' | 'nyaa_cache', originError: any }>}
 */
export async function nyaaSearchWithCacheFallback ({ origin, cache, cacheAllowed = () => true, cacheFallback = true, deadlineAt, now = Date.now }) {
  // Nothing starts once the caller's deadline has passed: its answer could not be used.
  if (typeof deadlineAt === 'number' && Number.isFinite(deadlineAt) && now() >= deadlineAt) {
    throw Object.assign(new Error('host_deadline_aborted'), { code: 'HOST_DEADLINE_ABORTED' })
  }
  try {
    return { items: await origin(nyaaOriginTimeoutMs(deadlineAt, now(), { cacheFallback })), via: 'nyaa', originError: null }
  } catch (originError) {
    if (!cacheFallback || !nyaaCacheFallbackEligible(originError)) throw originError
    const cacheTimeoutMs = nyaaCacheTimeoutMs(deadlineAt, now())
    if (cacheTimeoutMs == null || !cacheAllowed()) throw originError
    let rows
    try {
      rows = await cache(cacheTimeoutMs)
    } catch {
      throw originError
    }
    // A cache row whose nyaa listing cannot be read would reach delivery with nothing for the
    // deletion check to ask about (the cache is exactly where nyaa-deleted torrents live), so
    // it is dropped: the gate fails closed on an unexpected guid shape, never open.
    return { items: rows.map(normalizeNyaaCacheItem).filter(row => nyaaIdentity(row) != null), via: 'nyaa_cache', originError }
  }
}

const NYAA_ID_RE = /^https?:\/\/(?:www\.)?(sukebei\.)?nyaa\.si\/(?:view|download)\/(\d+)(?:\.torrent)?\/?(?:[?#].*)?$/i
const CACHE_VIEW_RE = /^https:\/\/cache\.animetosho\.net\/(nyaasi|nyaasi-sukebei)\/view\/(\d+)\/?(?:[?#].*)?$/i

/**
 * The nyaa torrent a row *is*, when it is one: from a canonical (or cache) view URL in
 * `nyaaUrl`/`guid`, or a nyaa download link. Anime Tosho rows name it through `nyaaUrl`.
 *
 * @param {any} item
 * @returns {{ domain: 'nyaa.si' | 'sukebei.nyaa.si', id: number, viewUrl: string } | null}
 */
export function nyaaIdentity (item) {
  if (!item || item.kind === 'nzb') return null
  for (const value of [item.nyaaUrl, item.guid, item.link]) {
    const text = String(value || '').trim()
    let match = NYAA_ID_RE.exec(text)
    let sukebei = !!match?.[1]
    if (!match) {
      match = CACHE_VIEW_RE.exec(text)
      sukebei = match?.[1]?.toLowerCase() === 'nyaasi-sukebei'
    }
    if (!match) continue
    const id = Number(match[2])
    if (!Number.isSafeInteger(id) || id <= 0) continue
    const domain = sukebei ? 'sukebei.nyaa.si' : 'nyaa.si'
    return { domain, id, viewUrl: `https://${domain}/view/${id}` }
  }
  // The HTML listing names a row by its bare view id.
  const host = String(item.host || '').toLowerCase()
  if ((host === 'nyaa' || host === 'sukebei') && /^\d+$/.test(String(item.guid || '').trim())) {
    const id = Number(item.guid)
    const domain = host === 'sukebei' ? 'sukebei.nyaa.si' : 'nyaa.si'
    if (Number.isSafeInteger(id) && id > 0) return { domain, id, viewUrl: `https://${domain}/view/${id}` }
  }
  return null
}

/**
 * A cache row as downstream code must see it.
 *
 * - `guid` and `nyaaUrl` become the canonical `https://nyaa.si/view/<id>` (sukebei for
 *   sukebei), so identity, dedupe and the deletion check all read the real tracker;
 * - `link` keeps the cache's `storage.animetosho.net` `.torrent`, a direct metadata URL;
 * - `seeders` is unset: the cache's counts are stale (most rows read 0 while the tracker
 *   has peers), so the number survives only as `seedersHint` and the picker's live
 *   scrape measures the row;
 * - `discoveredVia: 'nyaa_cache'` records provenance for debug output.
 *
 * @template {Record<string, any>} T
 * @param {T} item
 * @returns {T & { seeders: null, seedersHint: number | null, discoveredVia: string }}
 */
export function normalizeNyaaCacheItem (item) {
  const identity = nyaaIdentity(item)
  return {
    ...item,
    ...(identity ? { guid: identity.viewUrl, nyaaUrl: identity.viewUrl } : {}),
    seeders: null,
    seedersHint: item?.seeders ?? null,
    discoveredVia: NYAA_CACHE_PROVENANCE
  }
}

/**
 * Which search URL shapes a recorded transport request may carry. Used by the strict
 * transport's selftests and by the report, so a trace naming any other host fails closed.
 *
 * @param {unknown} rawUrl
 * @returns {{ via: 'origin' | 'cache', host: 'nyaa' | 'sukebei', kind: 'rss' | 'html' } | null}
 */
export function classifyNyaaSearchUrl (rawUrl) {
  let url
  try { url = new URL(String(rawUrl)) } catch { return null }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
  const host = url.hostname.toLowerCase()
  const kind = url.searchParams.get('page') === 'rss' ? 'rss' : 'html'
  if ((host === 'nyaa.si' || host === 'sukebei.nyaa.si') && url.pathname === '/') {
    return { via: 'origin', host: host === 'nyaa.si' ? 'nyaa' : 'sukebei', kind }
  }
  if (host === 'cache.animetosho.net' && kind === 'rss') {
    if (url.pathname === '/nyaasi/') return { via: 'cache', host: 'nyaa', kind }
    if (url.pathname === '/nyaasi-sukebei/') return { via: 'cache', host: 'sukebei', kind }
  }
  return null
}

/**
 * Whether a recorded `searchAnimetosho` URL is one of Anime Tosho NEW's search routes.
 * @param {unknown} rawUrl
 */
export function isAnimetoshoSearchUrl (rawUrl) {
  let url
  try { url = new URL(String(rawUrl)) } catch { return false }
  if (`${url.protocol}//${url.host}` !== ANIMETOSHO_FEED || url.username || url.password) return false
  return url.pathname === '/json' || url.pathname === '/api' ||
    /^\/json\/v1\/(?:episodes|anime)\/\d+$/.test(url.pathname)
}

/**
 * True when a failed nyaa.si `searchNyaa` record names (`recoveredBy`) a later, successful
 * `searchNyaa` request to NyaaCacheV2 for the same tracker, category, filter and query, made
 * under the same recorded host deadline (or the same absence of one). This is the structural
 * link the transport records whenever the cache answered; whether that answer counted is
 * `nyaaSearchRecovered`. Only that direction exists — the cache is never primary — so a failed
 * cache request or a fallback to anything else links nothing.
 *
 * @param {any} request
 * @param {any[]} requests
 */
export function nyaaSearchRecoveryLinked (request, requests) {
  const id = request?.recoveredBy
  if (request?.transportMethod !== 'searchNyaa' || request?.skipped || !Number.isSafeInteger(id) || id <= Number(request?.id)) return false
  if (request.ok === true && request.timeout !== true && !String(request.error || '')) return false
  const fallback = (Array.isArray(requests) ? requests : []).find((entry) => Number(entry?.id) === id)
  if (!fallback || fallback.transportMethod !== 'searchNyaa' || fallback.ok !== true || fallback.skipped ||
      fallback.timeout === true || String(fallback.error || '') || fallback.host !== request.host ||
      fallback.recoveredBy != null) return false
  if ((request.request?.options?.deadlineAt ?? null) !== (fallback.request?.options?.deadlineAt ?? null)) return false
  const from = classifyNyaaSearchUrl(request.url)
  const to = classifyNyaaSearchUrl(fallback.url)
  if (!from || !to || from.kind !== 'rss' || to.kind !== 'rss' || from.via !== 'origin' || to.via !== 'cache' ||
      from.host !== to.host || from.host !== request.host) return false
  const query = (url) => {
    const params = new URL(url).searchParams
    return [params.get('c'), params.get('f'), params.get('q')].join('\u0000')
  }
  return query(request.url) === query(fallback.url)
}

/**
 * True when a failed nyaa.si `searchNyaa` record was answered by its cache fallback in time
 * for the cascade to use it. Such a failure is a routing event, not a missing source.
 *
 * Beyond the structural link (`nyaaSearchRecoveryLinked`), both records must carry the
 * cascade's nyaa host deadline (`request.options.deadlineAt`) and the cache answer must have
 * finished before it. An unbounded search (no recorded deadline) or an answer that landed
 * after the cascade gave up on the host stays a source failure: fail closed.
 *
 * @param {any} request
 * @param {any[]} requests
 */
export function nyaaSearchRecovered (request, requests) {
  if (!nyaaSearchRecoveryLinked(request, requests)) return false
  const deadlineAt = request.request?.options?.deadlineAt
  if (typeof deadlineAt !== 'number' || !Number.isFinite(deadlineAt) || deadlineAt <= 0) return false
  const fallback = requests.find((entry) => Number(entry?.id) === request.recoveredBy)
  const finishedAt = Date.parse(String(fallback?.finishedAt || ''))
  return Number.isFinite(finishedAt) && finishedAt < deadlineAt
}

/**
 * The Torznab request Anime Tosho NEW is asked first, or null when the target has no MAL id.
 * A film (`format: MOVIE`) is searched with `t=movie`; every other format by episode
 * (`t=tvsearch&ep=`). The IPC payload is the same for the Electron client and the strict
 * benchmark transport, which build the URL with `animetoshoTorznabUrl`.
 *
 * @param {{ idMal?: unknown, format?: unknown }} target
 * @param {number | undefined} ep
 * @returns {{ torznab: true, malId: number, episode?: number, movie: boolean } | null}
 */
export function animetoshoTorznabRequest (target, ep) {
  const malId = Number(target?.idMal)
  if (!Number.isSafeInteger(malId) || malId <= 0) return null
  const movie = String(target?.format || '').toUpperCase() === 'MOVIE'
  const episode = Number(ep)
  return {
    torznab: true,
    malId,
    ...(!movie && Number.isSafeInteger(episode) && episode > 0 ? { episode } : {}),
    movie
  }
}
