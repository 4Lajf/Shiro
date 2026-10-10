/**
 * Nyaa search fallback over NyaaCacheV2 (Anime Tosho's nyaa.si mirror), shared by the
 * Electron client, the strict benchmark transport and the benchmark report.
 *
 * nyaa.si (and sukebei.nyaa.si) stay the primary title search for every episode age. The
 * cache is NOT a drop-in replacement: measured 2026-10-10 over 753 real queries it only holds
 * torrents from 2017 on, its search engine misses queries nyaa answers, and 40% of its
 * cache-only rows are torrents nyaa deleted. So it is asked only when nyaa.si errors or times
 * out for that exact query — never because nyaa.si answered with zero rows.
 *
 * Pure: no Electron, no network. Everything that decides *when* the cache answers, what a
 * cache row must look like once it reaches the cascade, and which URLs a recorded search
 * request may legitimately carry lives here, so the app and the benchmark cannot drift.
 */
import { NYAA_CACHE_ROOTS, ANIMETOSHO_FEED } from './animetoshoHosts.js'

/**
 * nyaa.si's own request deadline. Electron's ordinary host deadline (and the strict
 * transport's default): past it the query counts as timed out and the cache answers it.
 */
export const NYAA_ORIGIN_TIMEOUT_MS = 15_000
/** The cache answers in ~0.3s; a slower answer is a failed fallback, not a slow success. */
export const NYAA_CACHE_TIMEOUT_MS = 5000
/** `discoveredVia` value on rows the cache answered. */
export const NYAA_CACHE_PROVENANCE = 'nyaa_cache'
/**
 * Circuit breaker for the Anime Tosho hosts (cache and feed): after this many consecutive
 * failures a host is skipped for `openMs`, and the fallback path answers instead.
 */
export const ANIMETOSHO_HOST_BREAKER = Object.freeze({ threshold: 3, openMs: 10 * 60 * 1000 })
export const NYAA_CACHE_BREAKER_KEY = 'nyaa_cache'
export const ANIMETOSHO_FEED_BREAKER_KEY = 'animetosho_feed'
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
 * One nyaa search with the cache as its error fallback. Both the Electron client and the
 * strict benchmark transport run their requests through this, so the routing is identical.
 *
 * - `origin()` performs the nyaa.si request and resolves to parsed rows. Its rows, including
 *   an empty list, are the answer.
 * - Only when it throws (and `nyaaCacheFallbackEligible`) is `cache()` asked — unless
 *   `cacheAllowed()` says the cache's breaker is open. Cache rows come back normalised
 *   (`normalizeNyaaCacheItem`).
 * - When the cache fails too, the ORIGINAL nyaa.si error is rethrown: the search failed.
 *
 * @template T
 * @param {{ origin: () => Promise<T[]>, cache: () => Promise<T[]>, cacheAllowed?: () => boolean }} routes
 * @returns {Promise<{ items: any[], via: 'nyaa' | 'nyaa_cache', originError: any }>}
 */
export async function nyaaSearchWithCacheFallback ({ origin, cache, cacheAllowed = () => true }) {
  try {
    return { items: await origin(), via: 'nyaa', originError: null }
  } catch (originError) {
    if (!nyaaCacheFallbackEligible(originError) || !cacheAllowed()) throw originError
    let rows
    try {
      rows = await cache()
    } catch {
      throw originError
    }
    return { items: rows.map(normalizeNyaaCacheItem), via: 'nyaa_cache', originError }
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
 * True when a failed nyaa.si `searchNyaa` record was answered by its cache fallback: the
 * record names (`recoveredBy`) a later, successful `searchNyaa` request to NyaaCacheV2 for the
 * same tracker, category, filter and query. Such a failure is a routing event, not a missing
 * source. Only that direction exists — the cache is never primary — so a failed cache request
 * or a fallback to anything else never recovers anything.
 *
 * @param {any} request
 * @param {any[]} requests
 */
export function nyaaSearchRecovered (request, requests) {
  const id = request?.recoveredBy
  if (request?.transportMethod !== 'searchNyaa' || request?.skipped || !Number.isSafeInteger(id) || id <= Number(request?.id)) return false
  if (request.ok === true && request.timeout !== true && !String(request.error || '')) return false
  const fallback = (Array.isArray(requests) ? requests : []).find((entry) => Number(entry?.id) === id)
  if (!fallback || fallback.transportMethod !== 'searchNyaa' || fallback.ok !== true || fallback.skipped ||
      fallback.timeout === true || String(fallback.error || '') || fallback.host !== request.host ||
      fallback.recoveredBy != null) return false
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
