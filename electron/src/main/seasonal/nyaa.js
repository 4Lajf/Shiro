import { net } from 'electron'
import Debug from 'debug'
import { parseNyaaHtml, parseNyaaRssXml, nyaaHtmlUrl } from './nyaaHtmlParse.js'
const debug = Debug('ui:seasonal:nyaa')

export { parseNyaaRssXml }

/**
 * @param {string} url
 * @returns {Promise<string>}
 */
function fetchText (url) {
  return new Promise((resolve, reject) => {
    const request = net.request({ url, method: 'GET' })
    request.setHeader('User-Agent', 'Shiru-Seasonal-AutoGrab/0.1')
    let body = ''
    request.on('response', (response) => {
      if (response.statusCode && response.statusCode >= 400) {
        reject(new Error(`HTTP ${response.statusCode}`))
        return
      }
      response.on('data', (chunk) => { body += chunk.toString() })
      response.on('end', () => resolve(body))
      response.on('error', reject)
    })
    request.on('error', reject)
    request.end()
  })
}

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
 * @param {string} query
 * @param {{
 *   trustedOnly?: boolean,
 *   domain?: 'nyaa.si' | 'sukebei.nyaa.si',
 *   category?: string
 * }} [opts]
 */
export async function searchNyaa (query, opts = {}) {
  const q = String(query || '').trim()
  if (!q) return []
  const domain = opts.domain || 'nyaa.si'
  const category = opts.category || (domain.includes('sukebei') ? '1_1' : '1_2')
  const host = domain.includes('sukebei') ? 'sukebei' : 'nyaa'
  const filter = opts.trustedOnly ? '2' : '0'
  const cacheKey = `search|${domain}|${category}|${filter}|${q}`
  const cached = cacheGet(cacheKey)
  if (cached) {
    debug(`cache hit ${cacheKey}`)
    return cached
  }
  const url = `https://${domain}/?page=rss&c=${category}&f=${filter}&q=${encodeURIComponent(q)}`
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
  debug(`search ${url}`)
  try {
    const xml = await fetchText(url)
    const items = parseNyaaRssXml(xml, { host })
    cacheSet(cacheKey, items)
    console.log(`[Nyaa] main search ok host=${host} q="${q}" hits=${items.length}`)
    return items
  } catch (error) {
    console.error(`[Nyaa] main search failed host=${host} q="${q}"`, error?.message || error)
    throw error
  }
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
