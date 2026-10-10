import { net } from 'electron'
import Debug from 'debug'
import { parseNyaaHtml, parseNyaaRssXml, nyaaHtmlUrl } from './nyaaHtmlParse.js'
import { createHostCircuitBreaker } from './providerHealth.js'
import {
  ANIMETOSHO_HOST_BREAKER,
  NYAA_CACHE_BREAKER_KEY,
  nyaaIdentity,
  nyaaRssUrl,
  nyaaSearchHost,
  nyaaSearchWithCacheFallback
} from '../../../../common/modules/seasonal/grab/nyaaCache.js'
import { NYAA_EXISTENCE_TIMEOUT_MS } from '../../../../common/modules/seasonal/grab/nyaaExistence.js'
const debug = Debug('ui:seasonal:nyaa')

/**
 * One-shot GET (no retries: nyaa.si answers or it does not, and a failed search falls back
 * to the cache rather than hammering the origin).
 * @param {string} url
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<string>}
 */
function fetchText (url, opts = {}) {
  return new Promise((resolve, reject) => {
    const request = net.request({ url, method: 'GET' })
    request.setHeader('User-Agent', 'Shiru-Seasonal-AutoGrab/0.1')
    let body = ''
    let settled = false
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      fn(value)
    }
    if (Number(opts.timeoutMs) > 0) {
      timer = setTimeout(() => {
        try { request.abort() } catch (_) {}
        finish(reject, new Error(`timeout ${opts.timeoutMs}ms`))
      }, Number(opts.timeoutMs))
    }
    request.on('response', (response) => {
      if (response.statusCode && response.statusCode >= 400) {
        finish(reject, new Error(`HTTP ${response.statusCode}`))
        return
      }
      response.on('data', (chunk) => { if (!settled) body += chunk.toString() })
      response.on('end', () => finish(resolve, body))
      response.on('error', (error) => finish(reject, error))
    })
    request.on('error', (error) => finish(reject, error))
    request.end()
  })
}

/**
 * NyaaCacheV2 health, shared by nyaa and sukebei (one host). Three consecutive failures skip
 * the cache for ten minutes: a nyaa.si failure in that window is simply a failed search.
 */
const cacheBreaker = createHostCircuitBreaker(ANIMETOSHO_HOST_BREAKER)

const CACHE_TTL_MS = 5 * 60 * 1000
const CACHE_MAX = 80

/**
 * Request-URL length Nyaa still answers.
 *
 * Measured against `?page=rss`: the same realistically shaped query returned 200 on every
 * attempt at 1 067 characters and 400 on every attempt at 1 153. This sits below the
 * observed cliff and above anything `MAX_ENCODED_QUERY` can produce, so it is a backstop
 * for unbudgeted callers rather than the primary bound.
 */
const NYAA_MAX_URL = 1100
/** @type {Map<string, { at: number, items: import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[] }>} */
const responseCache = new Map()

function cacheGet (key) {
  const hit = responseCache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    responseCache.delete(key)
    return null
  }
  return hit.items
}

function cacheSet (key, items) {
  if (responseCache.size >= CACHE_MAX) {
    const oldest = responseCache.keys().next().value
    if (oldest != null) responseCache.delete(oldest)
  }
  responseCache.set(key, { at: Date.now(), items })
}

/**
 * One nyaa / sukebei RSS search.
 *
 * nyaa.si answers, for every episode age; its rows (an empty list included) are the result.
 * Only when nyaa.si itself fails for this query — network error, HTTP error, unparseable body,
 * or no answer within `NYAA_ORIGIN_TIMEOUT_MS` (tightened to the cascade's `deadlineAt`) — is
 * NyaaCacheV2 asked the identical query, and only while enough of that deadline is left for
 * its answer to be used (see `nyaaSearchWithCacheFallback`). Cache rows are normalised to the canonical nyaa
 * identity (`normalizeNyaaCacheItem`): the nyaa.si view URL as guid, the stale seeder count
 * demoted to `seedersHint` so the live scrape measures the row, and AutoGrab's deletion check
 * asks nyaa about the torrent before it is ever delivered.
 *
 * @param {string} query
 * @param {{
 *   trustedOnly?: boolean,
 *   domain?: 'nyaa.si' | 'sukebei.nyaa.si',
 *   category?: string,
 *   deadlineAt?: number,
 *   cacheFallback?: boolean
 * }} [opts]  `cacheFallback: false` (every caller that lists or delivers rows without the
 *   deletion check: the manual search modal, the per-show search wizard) leaves a nyaa.si
 *   failure standing instead of asking NyaaCacheV2. The prior-episode probe keeps the
 *   fallback: its rows only infer numbering and are never listed or delivered.
 */
export async function searchNyaa (query, opts = {}) {
  const q = String(query || '').trim()
  if (!q) return []
  const domain = opts.domain || 'nyaa.si'
  const category = opts.category || (domain.includes('sukebei') ? '1_1' : '1_2')
  const host = nyaaSearchHost(domain)
  const filter = opts.trustedOnly ? '2' : '0'
  const cacheKey = `search|${domain}|${category}|${filter}|${q}`
  const cached = cacheGet(cacheKey)
  if (cached) {
    debug(`cache hit ${cacheKey}`)
    return cached
  }
  const url = nyaaRssUrl({ via: 'origin', domain, category, filter, q })
  // Nyaa refuses a request URL past roughly 1 100 characters with a bare HTTP 400 — no
  // 429, no Retry-After, nothing that reads as "try again smaller". Query construction
  // budgets for this (`MAX_ENCODED_QUERY`), so reaching here means some path built a
  // query without going through that budget. Say so once, loudly, instead of spending a
  // request to be refused: a silent 400 is indistinguishable from "this show has no
  // releases", which is how the miscalibrated budget hid for so long.
  if (url.length > NYAA_MAX_URL) {
    console.error(
      `[Nyaa] refusing to send an over-long query host=${host} url=${url.length} chars ` +
      `(limit ${NYAA_MAX_URL}); this query was built without a length budget`
    )
    return []
  }
  let answer
  try {
    answer = await nyaaSearchWithCacheFallback({
      deadlineAt: Number.isFinite(opts.deadlineAt) ? opts.deadlineAt : undefined,
      // No fallback (the modal): nyaa.si is not cut short to make room for a cache answer.
      cacheFallback: opts.cacheFallback !== false,
      origin: async (timeoutMs) => {
        debug(`search ${url}`)
        return parseNyaaRssXml(await fetchText(url, { timeoutMs }), { host })
      },
      cacheAllowed: () => opts.cacheFallback !== false && cacheBreaker.allow(NYAA_CACHE_BREAKER_KEY),
      cache: async (timeoutMs) => {
        const cacheUrl = nyaaRssUrl({ via: 'cache', domain, category, filter, q })
        debug(`search fallback ${cacheUrl}`)
        try {
          const rows = parseNyaaRssXml(await fetchText(cacheUrl, { timeoutMs }), { host })
          cacheBreaker.success(NYAA_CACHE_BREAKER_KEY)
          return rows
        } catch (error) {
          cacheBreaker.failure(NYAA_CACHE_BREAKER_KEY, error)
          throw error
        }
      }
    })
  } catch (error) {
    console.error(`[Nyaa] main search failed host=${host} q="${q}"`, error?.message || error)
    throw error
  }
  if (answer.originError) {
    console.warn(`[Nyaa] nyaa.si failed, answered by NyaaCacheV2 host=${host} q="${q}"`, answer.originError?.message || answer.originError)
  }
  // Only nyaa.si's own answer is remembered. A mirror answer is a stand-in for one failed
  // request: caching it under the same key would serve the mirror's view (deleted torrents
  // included) for five minutes after nyaa.si recovers.
  if (answer.via === 'nyaa') cacheSet(cacheKey, answer.items)
  console.log(`[Nyaa] main search ok host=${host} via=${answer.via} q="${q}" hits=${answer.items.length}`)
  return answer.items
}

/**
 * Whether nyaa still lists one torrent: a single GET of its canonical view page, answered by
 * the status line alone (the body is never read). Feeds AutoGrab's deletion check
 * (`createNyaaExistenceChecker`), which turns the status into exists / deleted / unknown.
 *
 * @param {string} viewUrl must be exactly `https://(sukebei.)nyaa.si/view/<id>`
 * @returns {Promise<{ ok: boolean, status: number | null, error: string | null }>}
 */
export function nyaaViewStatus (viewUrl) {
  const identity = nyaaIdentity({ nyaaUrl: viewUrl })
  if (!identity || identity.viewUrl !== viewUrl) {
    return Promise.resolve({ ok: false, status: null, error: 'invalid_nyaa_view_url' })
  }
  return new Promise((resolve) => {
    let settled = false
    const request = net.request({ url: identity.viewUrl, method: 'GET', redirect: 'manual' })
    /** @param {{ ok: boolean, status: number | null, error: string | null }} value */
    const finish = (value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { request.abort() } catch (_) {}
      resolve(value)
    }
    const timer = setTimeout(() => finish({ ok: false, status: null, error: `timeout ${NYAA_EXISTENCE_TIMEOUT_MS}ms` }),
      NYAA_EXISTENCE_TIMEOUT_MS)
    request.setHeader('User-Agent', 'Shiru-Seasonal-AutoGrab/0.1')
    // A redirect is neither "listed" nor "deleted": report its status and the verdict says unknown.
    request.on('redirect', (statusCode) => finish({ ok: true, status: Number(statusCode) || null, error: null }))
    request.on('response', (response) => finish({ ok: true, status: Number(response.statusCode) || null, error: null }))
    request.on('error', (error) => finish({ ok: false, status: null, error: String(error?.message || error) }))
    request.end()
  })
}

/**
 * Same query, seeder-sorted, over the HTML listing instead of RSS.
 *
 * RSS ignores `s=`/`o=`, so a query matching more than 75 rows always returns the
 * newest 75 and the rest are unreachable. The HTML listing honours the sort, which
 * reorders *before* the cap — so for a saturated query this reaches releases RSS
 * structurally cannot. It is an escalation, never the default: newest-first is the
 * better ordering for airing shows, where the episode we want is the freshest row
 * and has had no time to accumulate seeders.
 *
 * @param {string} query
 * @param {{ trustedOnly?: boolean, domain?: string, category?: string, page?: number }} [opts]
 */
export async function searchNyaaTop (query, opts = {}) {
  const q = String(query || '').trim()
  if (!q) return []
  const domain = opts.domain || 'nyaa.si'
  const category = opts.category || (domain.includes('sukebei') ? '1_1' : '1_2')
  const host = domain.includes('sukebei') ? 'sukebei' : 'nyaa'
  const page = Math.max(1, Math.floor(Number(opts.page) || 1))
  const url = nyaaHtmlUrl({
    q,
    domain: /** @type {any} */ (domain),
    category,
    trustedOnly: !!opts.trustedOnly,
    sort: 'seeders',
    order: 'desc',
    page
  })
  const cacheKey = `top|${url}`
  const cached = cacheGet(cacheKey)
  if (cached) {
    debug(`cache hit ${cacheKey}`)
    return cached
  }
  debug(`top ${url}`)
  try {
    const items = parseNyaaHtml(await fetchText(url), { host })
    cacheSet(cacheKey, items)
    console.log(`[Nyaa] top-seeded ok host=${host} q="${q}" hits=${items.length}`)
    return items
  } catch (error) {
    console.error(`[Nyaa] top-seeded failed host=${host} q="${q}"`, error?.message || error)
    throw error
  }
}

/**
 * Global recent anime RSS (bonus skim) — SFW Nyaa only.
 */
export async function fetchNyaaAnimeRss (opts = {}) {
  const filter = opts.trustedOnly ? '2' : '0'
  const cacheKey = `rss|${filter}`
  const cached = cacheGet(cacheKey)
  if (cached) {
    debug(`cache hit ${cacheKey}`)
    return cached
  }
  const url = `https://nyaa.si/?page=rss&c=1_2&f=${filter}`
  debug(`global ${url}`)
  const xml = await fetchText(url)
  const items = parseNyaaRssXml(xml, { host: 'nyaa' })
  cacheSet(cacheKey, items)
  return items
}

/**
 * fetchFirstResults: try queries until one returns non-empty.
 * @param {string[]} queries
 * @param {{ domain?: string, category?: string, trustedOnly?: boolean, maxQueries?: number }} [opts]
 */
export async function searchNyaaFirstHit (queries, opts = {}) {
  const max = Math.max(1, Number(opts.maxQueries) || 2)
  const list = (queries || []).map((q) => String(q || '').trim()).filter(Boolean).slice(0, max)
  for (const q of list) {
    try {
      const items = await searchNyaa(q, opts)
      if (items.length) return { items, query: q }
    } catch (_) {}
  }
  return { items: [], query: list[0] || '' }
}
