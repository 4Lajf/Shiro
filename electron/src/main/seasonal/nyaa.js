import { net } from 'electron'
import Debug from 'debug'
import { parseNyaaHtml, parseNyaaRssXml, nyaaHtmlUrl } from './nyaaHtmlParse.js'
import {
  nyaaIdentity,
  nyaaRssUrl,
  nyaaSearchHost
} from '../../../../common/modules/seasonal/grab/nyaaCache.js'
import {
  NYAA_HTML_RETRY_POLICY,
  NYAA_RETRY_POLICY,
  createNyaaHostGate,
  createNyaaSlowQueryLog,
  nyaaQueryRefused,
  nyaaQueryTooSlow,
  nyaaSearchWithRetry,
  parseRetryAfterMs
} from '../../../../common/modules/seasonal/grab/nyaaRetry.js'
import { NYAA_EXISTENCE_TIMEOUT_MS } from '../../../../common/modules/seasonal/grab/nyaaExistence.js'
const debug = Debug('ui:seasonal:nyaa')

/**
 * One GET attempt. A failure rejects with `status` (HTTP status) and `retryAfterMs` (a
 * `Retry-After` the response carried) set when known, so `nyaaSearchWithRetry` can decide
 * whether and when to try again.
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
        finish(reject, Object.assign(new Error(`timeout ${opts.timeoutMs}ms`), { code: 'NYAA_TIMEOUT' }))
      }, Number(opts.timeoutMs))
    }
    request.on('response', (response) => {
      if (response.statusCode && response.statusCode >= 400) {
        const headers = response.headers || {}
        const retryAfterMs = parseRetryAfterMs(headers['retry-after'] ?? headers['Retry-After'])
        finish(reject, Object.assign(new Error(`HTTP ${response.statusCode}`), {
          status: response.statusCode,
          ...(retryAfterMs != null ? { retryAfterMs } : {})
        }))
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
 * One pacing gate per nyaa host for the whole process (`createNyaaHostGate`): retries keep the
 * ladder's start gap, a `Retry-After` holds back every search at that host, and once a search
 * has given up on a failing host the next ones fail at once instead of retrying it again.
 */
const hostGate = createNyaaHostGate()
/**
 * Queries nyaa answered only with attempt timeouts (`createNyaaSlowQueryLog`): the next search
 * of one gets a single long attempt, and one nyaa keeps failing to answer in time while it
 * answers others is read as no rows (`refusedQuery`) instead of deferring its show every poll.
 */
const slowQueries = createNyaaSlowQueryLog()

/** Test seam: the retry loop's clock, sleep and jitter (the real ones by default). */
const retryDeps = { now: Date.now, sleep: undefined, random: Math.random }
/**
 * Also forgets the host gate's state, which is timed on the old clock.
 * @param {{ now?: () => number, sleep?: (ms: number, why?: 'backoff' | 'gate') => Promise<void>, random?: () => number }} [deps]
 */
export function setNyaaRetryDepsForTest (deps = {}) {
  retryDeps.now = deps.now || Date.now
  retryDeps.sleep = deps.sleep
  retryDeps.random = deps.random || Math.random
  hostGate.reset()
  slowQueries.reset()
}

/** Test seam: forget the host gate's state (pacing, Retry-After, open gate). */
export function resetNyaaHostGateForTest () {
  hostGate.reset()
}

/** Test seam: forget which queries nyaa answered too slowly. */
export function resetNyaaSlowQueriesForTest () {
  slowQueries.reset()
}

/** Test seam: the host gate's state for one host ('nyaa' | 'sukebei'). @param {string} host */
export function nyaaHostGateSnapshotForTest (host) {
  return hostGate.snapshot(host)
}

/**
 * `fetchText` + `parse` under nyaa's retry policy (`nyaaSearchWithRetry`) and the host gate.
 * @param {string} url
 * @param {(text: string) => any[]} parse
 * @param {{ deadlineAt?: number, policy?: typeof NYAA_RETRY_POLICY, label: string, host: string }} opts
 */
function fetchWithRetry (url, parse, { deadlineAt, policy = NYAA_RETRY_POLICY, label, host }) {
  return nyaaSearchWithRetry({
    deadlineAt,
    policy,
    gate: hostGate,
    host,
    slowQueries,
    query: url,
    now: retryDeps.now,
    random: retryDeps.random,
    ...(retryDeps.sleep ? { sleep: retryDeps.sleep } : {}),
    attempt: async (timeoutMs) => {
      debug(`${label} ${url}`)
      return parse(await fetchText(url, { timeoutMs }))
    },
    onRetry: ({ attempt, delayMs, error }) => {
      console.warn(`[Nyaa] ${label} attempt ${attempt} failed (${error?.message || error}); retrying in ${delayMs}ms url=${url}`)
    }
  })
}

/**
 * `HTTP 503 (4 attempts)`, `HTTP 403 (not retried)`: the IPC answer carries only the message,
 * and the AutoGrab log shows it.
 */
function withAttempts (error) {
  if (!(error instanceof Error)) return error
  const attempts = Number(error?.attempts)
  if (attempts > 1 && !/\(\d+ attempts\)$/.test(error.message)) {
    error.message = `${error.message} (${attempts} attempts)`
  } else if (error.gaveUp === 'not_retryable' && Number(error.status) > 0 && !/\(not retried\)$/.test(error.message)) {
    error.message = `${error.message} (not retried)`
  }
  return error
}

/**
 * nyaa refused this one query (HTTP 400 / 404, `nyaaQueryRefused`): that is its answer about
 * the query, read as no rows, and said loudly, like the over-long-URL guard below. Without
 * this, one malformed query would defer its show as "nyaa unavailable" on every poll. A query
 * nyaa has not answered in time on several polls running, while it answered others
 * (`nyaaQueryTooSlow`), is read the same way, as loudly.
 * @param {any} error @param {string} what @param {string} url
 */
function refusedQuery (error, what, url) {
  if (nyaaQueryTooSlow(error)) {
    console.error(`[Nyaa] ${what} timed out on ${slowQueries.policy.maxStrikes} polls running while nyaa answered other ` +
      `queries: read as no rows; this query is too slow for nyaa (${error?.message || error}) url=${url}`)
    return true
  }
  if (!nyaaQueryRefused(error)) return false
  console.error(`[Nyaa] ${what} refused with HTTP ${error.status}: read as no rows; this query is malformed url=${url}`)
  return true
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

/** Test seam: forget every remembered answer. */
export function resetNyaaResponseCacheForTest () {
  responseCache.clear()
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
 * Nothing else answers a nyaa search. A request that times out, errors, or answers 429/5xx is
 * retried with backoff (`nyaaSearchWithRetry`: 1 s, 2 s, 4 s with jitter, never sooner than a
 * `Retry-After`), inside the caller's `deadlineAt`. When it still fails, the error is thrown:
 * the IPC answer is `{ ok: false }`, and AutoGrab defers the show to the next poll
 * (`NYAA_UNAVAILABLE_REASON`). Only successful answers enter the 5-minute response cache.
 *
 * @param {string} query
 * @param {{
 *   trustedOnly?: boolean,
 *   domain?: 'nyaa.si' | 'sukebei.nyaa.si',
 *   category?: string,
 *   deadlineAt?: number
 * }} [opts]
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
  const url = nyaaRssUrl({ domain, category, filter, q })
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
    answer = await fetchWithRetry(url, (text) => parseNyaaRssXml(text, { host }), {
      deadlineAt: Number.isFinite(opts.deadlineAt) ? opts.deadlineAt : undefined,
      label: 'search',
      host
    })
  } catch (error) {
    if (refusedQuery(error, `search host=${host}`, url)) return []
    console.error(`[Nyaa] main search failed host=${host} q="${q}"`, error?.message || error)
    throw withAttempts(error)
  }
  cacheSet(cacheKey, answer.items)
  console.log(`[Nyaa] main search ok host=${host} q="${q}" hits=${answer.items.length}` +
    (answer.attempts > 1 ? ` attempts=${answer.attempts}` : ''))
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
 * Retried like `searchNyaa`, with a longer per-attempt timeout (it is a rendered page).
 *
 * @param {string} query
 * @param {{ trustedOnly?: boolean, domain?: string, category?: string, page?: number, deadlineAt?: number }} [opts]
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
  try {
    const { items } = await fetchWithRetry(url, (text) => parseNyaaHtml(text, { host }), {
      deadlineAt: Number.isFinite(opts.deadlineAt) ? opts.deadlineAt : undefined,
      policy: NYAA_HTML_RETRY_POLICY,
      label: 'top',
      host
    })
    cacheSet(cacheKey, items)
    console.log(`[Nyaa] top-seeded ok host=${host} q="${q}" hits=${items.length}`)
    return items
  } catch (error) {
    if (refusedQuery(error, `top-seeded host=${host}`, url)) return []
    console.error(`[Nyaa] top-seeded failed host=${host} q="${q}"`, error?.message || error)
    throw withAttempts(error)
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
