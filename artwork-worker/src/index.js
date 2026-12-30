/**
 * First-party TMDB hero artwork proxy for Shiro (`https://artwork.anithing.moe`).
 *
 * Maps AniList IDs to TMDB via Fribb's `anime-list-mini.json` (with optional title+year TMDB
 * search fallback for brand-new seasonal anime), fetches `/images?include_image_language=en,ja,null`,
 * normalizes `file_path` to full `https://image.tmdb.org/t/p/original...` URLs matching
 * `api.ani.zip/v2/images/tmdb`, and caches responses at Cloudflare's edge.
 */

const FRIBB_URL = 'https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-mini.json'
const TMDB_API_BASE = 'https://api.themoviedb.org/3'
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/original'
const FRIBB_TTL_MS = 6 * 60 * 60 * 1000
const FRIBB_FAIL_COOLDOWN_MS = 60 * 1000
const UPSTREAM_TIMEOUT_MS = 8_000
const SEARCH_RATE_WINDOW_MS = 60_000
const SEARCH_RATE_MAX_PER_IP = 30
const CACHE_VERSION = 'v2'

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, HEAD, OPTIONS',
  'access-control-allow-headers': 'accept, content-type'
}

/** @type {Map<number, { id: number, mediaType: 'tv' | 'movie', explicit?: boolean }> | null} */
let idMap = null
let idMapAt = 0
let idMapFailedAt = 0
/** @type {Promise<void> | null} */
let idMapPromise = null
/** @type {Map<string, { count: number, resetAt: number }>} */
const searchRateByIp = new Map()

function allowSearchFallback (request) {
  const ip = String(request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'local').split(',')[0].trim().slice(0, 64)
  const now = Date.now()
  if (searchRateByIp.size > 2000) {
    for (const [k, v] of searchRateByIp) {
      if (now >= v.resetAt) searchRateByIp.delete(k)
    }
  }
  let bucket = searchRateByIp.get(ip)
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + SEARCH_RATE_WINDOW_MS }
    searchRateByIp.set(ip, bucket)
  }
  bucket.count++
  return bucket.count <= SEARCH_RATE_MAX_PER_IP
}

/**
 * Parse lookup query/path parameters from an incoming request URL.
 * Supports:
 *   - `/v2/images/tmdb?anilist_id=154587&title=...&year=2023&format=TV`
 *   - `/?anilist_id=154587`
 *   - `/artwork/154587`
 * @param {URL} url
 */
export function parseLookupParams (url) {
  const pathMatch = url.pathname.match(/^\/artwork\/(\d+)\/?$/)
  const rawId = url.searchParams.get('anilist_id') || pathMatch?.[1] || ''
  const anilistId = Number(rawId)
  const title = (url.searchParams.get('title') || '').trim().slice(0, 160)
  const rawYear = Number(url.searchParams.get('year') || '')
  const year = Number.isInteger(rawYear) && rawYear >= 1950 && rawYear <= 2100 ? rawYear : null
  const rawFormat = (url.searchParams.get('format') || '').trim().toUpperCase()
  const preferMovie = rawFormat === 'MOVIE'
  return {
    anilistId: Number.isSafeInteger(anilistId) && anilistId > 0 ? anilistId : null,
    title,
    year,
    preferMovie
  }
}

/**
 * Build a TMDB v3 API URL and request headers supporting both v4 Read Access Tokens (Bearer JWT)
 * and legacy v3 API keys (`?api_key=...`).
 * @param {string} path
 * @param {Record<string, string | number | null | undefined>} params
 * @param {string} token
 */
export function buildTmdbRequest (path, params, token) {
  const trimmed = String(token || '').trim()
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params || {})) {
    if (v != null && v !== '') qs.set(k, String(v))
  }
  const headers = { accept: 'application/json' }
  const isBearer = trimmed.includes('.') || trimmed.length > 64
  if (isBearer) {
    headers.Authorization = `Bearer ${trimmed}`
  } else if (trimmed) {
    qs.set('api_key', trimmed)
  }
  const query = qs.toString()
  return {
    url: `${TMDB_API_BASE}${path}${query ? `?${query}` : ''}`,
    headers
  }
}

/**
 * Normalize TMDB `/images` response into `api.ani.zip/v2/images/tmdb`-compatible shape.
 * @param {any} raw
 * @param {{ id: number, mediaType: 'tv' | 'movie', source: 'fribb' | 'search' }} meta
 */
export function formatTmdbImages (raw, meta) {
  const fix = (arr) => (Array.isArray(arr) ? arr : [])
    .filter((x) => typeof x?.file_path === 'string' && x.file_path)
    .map((x) => ({
      ...x,
      file_path: x.file_path.startsWith('http') ? x.file_path : `${TMDB_IMAGE_BASE}${x.file_path}`
    }))
  return {
    id: meta.id,
    media_type: meta.mediaType,
    source: meta.source,
    logos: fix(raw?.logos),
    backdrops: fix(raw?.backdrops),
    posters: fix(raw?.posters)
  }
}

/**
 * Pick the best Japanese animation match from TMDB `/search/tv` or `/search/movie` results.
 * @param {any[]} results
 * @param {{ year?: number | null, mediaType: 'tv' | 'movie' }} opts
 */
export function pickSearchMatch (results, { year = null, mediaType }) {
  const list = Array.isArray(results) ? results : []
  if (!list.length) return null
  const isAnime = (item) => {
    const genres = Array.isArray(item?.genre_ids) ? item.genre_ids : []
    const countries = Array.isArray(item?.origin_country) ? item.origin_country : []
    return genres.includes(16) && (item?.original_language === 'ja' || countries.includes('JP'))
  }
  const animeOnly = list.filter(isAnime)
  const pool = animeOnly.length ? animeOnly : list.filter((i) => Array.isArray(i?.genre_ids) && i.genre_ids.includes(16))
  if (!pool.length) return null
  if (year) {
    const exactYear = pool.filter((item) => {
      const dateStr = mediaType === 'movie' ? item?.release_date : item?.first_air_date
      const y = Number(String(dateStr || '').slice(0, 4))
      return Number.isFinite(y) && Math.abs(y - year) <= 1
    })
    if (exactYear.length) return exactYear[0]
  }
  return pool[0]
}

function firstPositiveInt (val) {
  if (Array.isArray(val)) {
    for (const item of val) {
      const n = Number(item)
      if (Number.isSafeInteger(n) && n > 0) return n
    }
    return null
  }
  const n = Number(val)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

function parseFribbTmdbRefInternal (row) {
  const raw = row?.themoviedb_id
  if (raw == null) return null
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const tvId = firstPositiveInt(raw.tv)
    const movieId = firstPositiveInt(raw.movie)
    if (row.type === 'MOVIE') {
      if (movieId) return { id: movieId, mediaType: 'movie', explicit: true }
      if (tvId) return { id: tvId, mediaType: 'tv', explicit: true }
    } else {
      if (tvId) return { id: tvId, mediaType: 'tv', explicit: true }
      if (movieId) return { id: movieId, mediaType: 'movie', explicit: true }
    }
    return null
  }
  const id = firstPositiveInt(raw)
  if (!id) return null
  return { id, mediaType: row.type === 'MOVIE' ? 'movie' : 'tv', explicit: false }
}

/**
 * Parse Fribb's `themoviedb_id` field, which can be `{ tv: 209867 }`, `{ movie: [372058] }`,
 * `{ movie: 372058 }`, or a bare numeric ID.
 * @param {any} row
 * @returns {{ id: number, mediaType: 'tv' | 'movie' } | null}
 */
export function parseFribbTmdbRef (row) {
  const parsed = parseFribbTmdbRefInternal(row)
  return parsed ? { id: parsed.id, mediaType: parsed.mediaType } : null
}

async function getTmdbRef (anilistId, fetchImpl = fetch) {
  const now = Date.now()
  const needsRefresh = (!idMap || now - idMapAt > FRIBB_TTL_MS) && (now - idMapFailedAt > FRIBB_FAIL_COOLDOWN_MS)
  if (needsRefresh) {
    if (!idMapPromise) {
      idMapPromise = (async () => {
        try {
          const res = await fetchImpl(FRIBB_URL, {
            cf: { cacheTtl: 21600, cacheEverything: true },
            signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
          })
          if (res.ok) {
            const rows = await res.json()
            if (Array.isArray(rows)) {
              const next = new Map()
              for (const r of rows) {
                const aId = Number(r?.anilist_id)
                if (!Number.isSafeInteger(aId) || aId <= 0) continue
                const ref = parseFribbTmdbRefInternal(r)
                if (ref) next.set(aId, ref)
              }
              idMap = next
              idMapAt = Date.now()
              idMapFailedAt = 0
              return
            }
          }
          idMapFailedAt = Date.now()
        } catch {
          idMapFailedAt = Date.now()
        } finally {
          idMapPromise = null
        }
      })()
    }
    await idMapPromise
  }
  return {
    ref: idMap?.get(Number(anilistId)) || null,
    idMapAvailable: Boolean(idMap && idMap.size > 0)
  }
}

async function fetchTmdbImagesForRef (ref, token, fetchImpl = fetch) {
  // TMDB TV and Movie IDs are distinct numeric namespaces; only retry the opposite type
  // for untyped bare numeric legacy Fribb entries (explicit === false).
  const tryOrder = ref.explicit === false
    ? (ref.mediaType === 'movie' ? ['movie', 'tv'] : ['tv', 'movie'])
    : [ref.mediaType]
  for (const mediaType of tryOrder) {
    const { url, headers } = buildTmdbRequest(
      `/${mediaType}/${ref.id}/images`,
      { include_image_language: 'en,ja,null' },
      token
    )
    try {
      const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) })
      if (res.ok) {
        return { raw: await res.json(), mediaType }
      }
      if (res.status !== 404) {
        return { errorStatus: res.status }
      }
    } catch {
      return { errorStatus: 502 }
    }
  }
  return { notFound: true }
}

async function searchTmdbFallback ({ title, year, preferMovie }, token, fetchImpl = fetch) {
  if (!title) return null
  const mediaType = preferMovie ? 'movie' : 'tv'
  const params = { query: title, include_adult: 'false' }
  if (year) {
    if (mediaType === 'movie') params.year = year
    else params.first_air_date_year = year
  }
  const { url, headers } = buildTmdbRequest(`/search/${mediaType}`, params, token)
  try {
    const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) })
    if (!res.ok) return null
    const json = await res.json()
    const match = pickSearchMatch(json?.results, { year, mediaType })
    if (!match?.id) return null
    return { id: Number(match.id), mediaType, explicit: true }
  } catch {
    return null
  }
}

function jsonResponse (body, { status = 200, cacheControl = 'no-store' } = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': cacheControl,
      ...CORS_HEADERS
    }
  })
}

/**
 * Core Worker request handler (exported for unit testing with mock `env` and `fetchImpl`).
 * @param {Request} request
 * @param {{ TMDB_READ_TOKEN?: string }} env
 * @param {{ waitUntil?: (p: Promise<any>) => void }} [ctx]
 * @param {{ fetchImpl?: typeof fetch, cache?: Cache | null, lookupRef?: (id: number) => Promise<{ id: number, mediaType: 'tv' | 'movie' } | null> }} [deps]
 */
export async function handleRequest (request, env, ctx, deps = {}) {
  const fetchImpl = deps.fetchImpl || fetch
  const cache = deps.cache !== undefined ? deps.cache : (typeof caches !== 'undefined' ? caches.default : null)

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS })
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse({ error: 'method not allowed' }, { status: 405 })
  }

  const url = new URL(request.url)
  if (url.pathname === '/health') {
    return jsonResponse({ ok: true, service: 'anithing-artwork' }, { cacheControl: 'no-store' })
  }

  const { anilistId, title, year, preferMovie } = parseLookupParams(url)
  if (!anilistId) {
    return jsonResponse({ error: 'invalid anilist_id' }, { status: 400 })
  }

  const token = (env?.TMDB_READ_TOKEN || '').trim()
  if (!token) {
    return jsonResponse({ error: 'missing TMDB_READ_TOKEN secret' }, { status: 500 })
  }

  // Canonical Fribb mapping key (keyed strictly by anilist_id) vs query-scoped search-fallback key
  // so an unmapped/spoofed ?title= or title-less request can never poison the canonical anilist_id entry.
  const fribbCacheKey = new Request(`https://cache.anithing.local/${CACHE_VERSION}/images/tmdb?anilist_id=${anilistId}`)
  const searchParams = new URLSearchParams({
    anilist_id: String(anilistId),
    title: title.toLowerCase(),
    year: year ? String(year) : '',
    movie: preferMovie ? '1' : '0'
  })
  const searchCacheKey = new Request(`https://cache.anithing.local/${CACHE_VERSION}/images/tmdb/search?${searchParams.toString()}`)

  const putCache = async (key, response) => {
    if (!cache) return
    const put = cache.put(key, response.clone())
    if (ctx?.waitUntil) ctx.waitUntil(put)
    else await put
  }

  if (cache) {
    const hit = await cache.match(fribbCacheKey)
    if (hit) return hit
    if (title) {
      const searchHit = await cache.match(searchCacheKey)
      if (searchHit) return searchHit
    }
  }

  let ref = null
  let idMapAvailable = true
  if (deps.lookupRef) {
    ref = await deps.lookupRef(anilistId)
  } else {
    const looked = await getTmdbRef(anilistId, fetchImpl)
    ref = looked.ref
    idMapAvailable = looked.idMapAvailable
  }

  /** @type {'fribb' | 'search'} */
  let source = 'fribb'
  if (!ref && title) {
    if (!allowSearchFallback(request)) {
      return jsonResponse({ error: 'rate limited' }, { status: 429 })
    }
    ref = await searchTmdbFallback({ title, year, preferMovie }, token, fetchImpl)
    source = 'search'
  }

  if (!ref) {
    const canCacheMiss = idMapAvailable && Boolean(title)
    const empty = jsonResponse(
      { id: null, media_type: null, source: null, logos: [], backdrops: [], posters: [] },
      { cacheControl: canCacheMiss ? 'public, max-age=3600, s-maxage=3600' : 'no-store' }
    )
    if (canCacheMiss) {
      await putCache(searchCacheKey, empty)
    }
    return empty
  }

  const targetCacheKey = source === 'fribb' ? fribbCacheKey : searchCacheKey

  const imgResult = await fetchTmdbImagesForRef(ref, token, fetchImpl)
  if (imgResult.errorStatus) {
    return jsonResponse({ error: `tmdb ${imgResult.errorStatus}` }, { status: 502 })
  }
  if (imgResult.notFound) {
    const empty = jsonResponse(
      { id: ref.id, media_type: ref.mediaType, source, logos: [], backdrops: [], posters: [] },
      { cacheControl: 'public, max-age=3600, s-maxage=3600' }
    )
    await putCache(targetCacheKey, empty)
    return empty
  }

  const payload = formatTmdbImages(imgResult.raw, { id: ref.id, mediaType: imgResult.mediaType, source })
  const edgeTtl = source === 'fribb' ? 604800 : 86400
  const out = jsonResponse(payload, {
    cacheControl: `public, max-age=86400, s-maxage=${edgeTtl}`
  })
  await putCache(targetCacheKey, out)
  return out
}

export default {
  fetch (request, env, ctx) {
    return handleRequest(request, env, ctx)
  }
}
