/**
 * Export the top N MyAnimeList anime by member count into the library-search-audit shape.
 *
 * This is the headline coverage corpus. The per-user lists (`goge`, `cyndninja`) measure
 * whether the matcher can serve one person's taste; this measures whether it can serve the
 * thing everybody actually watches, ordered by how many people watch it. A miss at rank 40
 * is a different kind of failure from a miss at rank 9,800, and only this corpus can tell
 * them apart — so entries keep their MAL rank and member count and stay in that order.
 *
 * Every media type MAL lists is included: TV, MOVIE, OVA, ONA, SPECIAL, MUSIC, CM, PV, TV
 * SPECIAL. No format filter, because the popularity list has no format filter — anything
 * dropped here would be a coverage number quietly measured against a smaller denominator.
 *
 * Flow: MAL `topanime.php?type=bypopularity` → AniList `idMal_in` batches → ani.zip for the
 * leftovers → library-*.json. Jikan is a fallback, not the source: it proxies MAL, so using
 * it adds a second service that has to be up, and on 2026-08-15 it was the one that wasn't.
 *
 * Mapping goes through AniList's own `idMal_in` rather than ani.zip per id, which is the
 * whole difference between three minutes and twenty: 10,000 ids is 200 batched GraphQL
 * requests, against 10,000 sequential ani.zip lookups. ani.zip is still consulted, but only
 * for the handful AniList does not answer for.
 *
 * Usage (from repo root):
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/export-mal-top.mjs
 *   … --limit 10000                 how many MAL ids to take (default 10000)
 *   … --progress <dir>              default .local/downloads/mal-top-coverage
 *   … --out <file>                  default <progress>/library-all.json
 *   … --refresh                     re-crawl instead of reusing the cached pages
 *   … --source mal|jikan|auto       ranking source (default auto: MAL direct, Jikan if short)
 *
 * Then probe it with the ordinary audit:
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs \
 *     --library .local/downloads/mal-top-coverage/library-all.json \
 *     --progress .local/downloads/mal-top-coverage --reset --probe-all
 *
 * A full probe of 10,000 entries is an overnight job and it hammers the indexers. Do not
 * start one casually; `--probe-ids` against this library answers most questions.
 *
 * Auth for AniList: AL_TOKEN / ANILIST_TOKEN env, or downloads/library-search-audit/.al-token
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const DEFAULT_PROGRESS = path.join(ROOT, 'downloads', 'library-search-audit')
const JIKAN = 'https://api.jikan.moe/v4'
const ANIZIP = 'https://api.ani.zip'
const UA = 'Shiru-MAL-Top-Export/1.0'
/** Jikan caps `limit` at 25 per page, so N ids is ceil(N/25) requests. */
const JIKAN_PAGE_SIZE = 25
/** Jikan v4 allows 3 req/s and 60 req/min — the minute budget is the binding one. */
const JIKAN_SLEEP_MS = 1100

function parseArgs (argv) {
  const out = { limit: 10_000, progress: '', out: '', refresh: false, source: 'auto' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--limit') out.limit = Math.max(1, Number(argv[++i]) || 10_000)
    else if (a === '--progress') out.progress = path.resolve(argv[++i] || '')
    else if (a === '--out') out.out = path.resolve(argv[++i] || '')
    else if (a === '--refresh') out.refresh = true
    else if (a === '--source') out.source = String(argv[++i] || 'auto').toLowerCase()
  }
  if (!out.progress) out.progress = path.join(ROOT, 'downloads', 'mal-top-coverage')
  if (!out.out) out.out = path.join(out.progress, 'library-all.json')
  return out
}

function sleep (ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function readToken () {
  const env = process.env.AL_TOKEN || process.env.ANILIST_TOKEN
  if (env) return env.trim()
  const p = path.join(DEFAULT_PROGRESS, '.al-token')
  if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8').trim()
  throw new Error('Missing AniList token (AL_TOKEN or downloads/library-search-audit/.al-token)')
}

async function fetchJson (url, { retries = 8, headers = {} } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': UA, ...headers }
    })
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      const wait = Math.min(90_000, 1500 * (2 ** attempt))
      console.warn(`  ${res.status} ${url} — sleep ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/${retries})`)
      await sleep(wait)
      continue
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new Error(`HTTP ${res.status} ${url}: ${body.slice(0, 200)}`)
    }
    return res.json()
  }
}

async function alGraphql (token, query, variables = {}, { retries = 8 } = {}) {
  for (let attempt = 0; ; attempt++) {
    let res
    try {
      res = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: token },
        body: JSON.stringify({ query, variables })
      })
    } catch (e) {
      if (attempt >= retries) throw e
      const wait = Math.min(90_000, 2500 * (2 ** attempt))
      console.warn(`  AniList network error — sleep ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/${retries})`)
      await sleep(wait)
      continue
    }
    let json = null
    try { json = await res.json() } catch { json = null }
    const errMsg = json?.errors?.map((e) => e.message).join('; ') || ''
    if ((res.status === 429 || res.status >= 500 || /too many requests/i.test(errMsg)) && attempt < retries) {
      const wait = Math.min(90_000, 2500 * (2 ** attempt))
      const why = res.status === 429 || /too many requests/i.test(errMsg) ? 'rate-limited' : `HTTP ${res.status}`
      console.warn(`  AniList ${why} — sleep ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/${retries})`)
      await sleep(wait)
      continue
    }
    if (!res.ok || json?.errors?.length) throw new Error(`AniList GraphQL failed: ${errMsg || res.status}`)
    return json
  }
}

const MEDIA_FIELDS = `
id
idMal
title { romaji english native userPreferred }
synonyms
format
status
episodes
duration
trailer { id site }
externalLinks { site type url }
isAdult
genres
coverImage { extraLarge large medium }
nextAiringEpisode { episode timeUntilAiring }
seasonYear
startDate { year month day }
relations { edges { relationType(version:2) node {
  id format episodes seasonYear startDate { year month day }
  title { romaji english native userPreferred }
  synonyms
} } }
`

/** Minimal entity decode for titles lifted out of MAL's HTML. */
function decodeEntities (s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .trim()
}

/**
 * MAL's Most Popular ranking, read from MyAnimeList itself.
 *
 * This is the primary source, and it is the same decision `export-mal-user.mjs` already made
 * for its own list ("Jikan's user animelist is unreliable; MAL's public load.json is what we
 * use"). Jikan is a proxy in front of MAL, so it adds a second thing that has to be up: on
 * 2026-08-15 every Jikan list route answered 504 `failed to connect to MyAnimeList` while
 * `topanime.php` served 200 and 244 KB of perfectly good HTML throughout.
 *
 * `topanime.php?type=bypopularity&limit=<offset>` pages 50 at a time — 200 requests for
 * 10,000, against Jikan's 400 at 25 — and its member counts are fresher than Jikan's cache.
 *
 * @param {number} limit
 * @param {(rows: any[]) => void} [onPage]
 * @param {any[]} [existing]
 * @returns {Promise<{ rows: any[], exhausted: boolean }>}
 */
async function fetchTopFromMal (limit, onPage, existing = []) {
  const PAGE = 50
  const rows = [...existing]
  const seen = new Set(rows.map((r) => r.malId))
  const startOffset = Math.floor(rows.length / PAGE) * PAGE
  if (startOffset > 0) console.log(`  resuming from offset ${startOffset} (${rows.length} ids cached)`)

  for (let offset = startOffset; rows.length < limit; offset += PAGE) {
    const url = `https://myanimelist.net/topanime.php?type=bypopularity&limit=${offset}`
    let html = null
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' } })
        if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        html = await res.text()
        break
      } catch (e) {
        const wait = Math.min(60_000, 2000 * (2 ** attempt))
        console.warn(`  ${e?.message || e} ${url} — sleep ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/5)`)
        await sleep(wait)
      }
    }
    if (html == null) {
      console.error(`  MyAnimeList unreachable at offset ${offset}. Keeping the ${rows.length} ids fetched so far.`)
      return { rows, exhausted: false }
    }

    const trs = html.match(/<tr class="ranking-list">[\s\S]*?<\/tr>/g) || []
    if (!trs.length) {
      console.warn(`  offset ${offset} has no ranking rows — MAL has no more entries; stopping at ${rows.length}`)
      return { rows, exhausted: true }
    }
    let added = 0
    for (const tr of trs) {
      const malId = Number((tr.match(/myanimelist\.net\/anime\/(\d+)\//) || [])[1])
      if (!Number.isFinite(malId) || malId <= 0 || seen.has(malId)) continue
      const info = (tr.match(/<div class="information di-ib[^"]*">([\s\S]*?)<\/div>/) || [])[1] || ''
      const text = info.replace(/<[^>]+>/g, '|').replace(/\s+/g, ' ').trim()
      seen.add(malId)
      rows.push({
        malId,
        rank: rows.length + 1,
        members: Number(String((text.match(/([\d,]+)\s*members/) || [])[1] || '0').replace(/,/g, '')) || 0,
        title: decodeEntities((tr.match(/anime_ranking_h3"><a[^>]*>([^<]+)<\/a>/) || [])[1] || ''),
        type: (text.match(/^\|?\s*([A-Za-z]+)/) || [])[1] || ''
      })
      added++
      if (rows.length >= limit) break
    }
    if (!added) {
      console.warn(`  offset ${offset} added nothing new — stopping at ${rows.length}`)
      return { rows, exhausted: true }
    }
    const page = offset / PAGE + 1
    if (page % 10 === 0 || rows.length >= limit) {
      console.log(`  MAL page ${page} (offset ${offset}) · ids=${rows.length}/${limit}`)
      onPage?.(rows)
    }
    if (rows.length < limit) await sleep(1000)
  }
  return { rows, exhausted: rows.length >= limit }
}

/**
 * MAL's popularity ranking, via Jikan. Fallback only — see fetchTopFromMal.
 *
 * `/top/anime?filter=bypopularity` is MAL's own "Most Popular" page — members descending —
 * and Jikan caches it, so it is both the right list and the cheap one. The plain `/anime`
 * search with `order_by=members` returns the same ordering and is kept as a second try,
 * because the two fail independently: Jikan proxies MAL live and either route can 504 for
 * a spell while the rest of the API is perfectly healthy.
 *
 * Ordered by *members*, not score. `/top/anime` with no filter is score-ordered, which is a
 * different list — a highly rated 12-episode OVA outranks shows a hundred times more people
 * have seen, and that is not what "headline coverage" should mean.
 *
 * @param {number} limit
 * @param {(rows: any[]) => void} [onPage] called after each page so a long crawl can be resumed
 * @param {any[]} [existing] rows from an interrupted crawl; the next page is derived from them
 * @returns {Promise<{ rows: any[], exhausted: boolean }>} `exhausted` means MAL genuinely ran
 *   out of entries, as opposed to the crawl being cut short — the caller must not treat a
 *   short-because-broken crawl as a finished corpus.
 */
async function fetchTopByMembers (limit, onPage, existing = []) {
  /** @type {Array<{ malId: number, rank: number, members: number, title: string, type: string }>} */
  const rows = [...existing]
  const seen = new Set(rows.map((r) => r.malId))
  const pages = Math.ceil(limit / JIKAN_PAGE_SIZE)
  // Whole pages only. A partial page would leave a hole rather than a resume point, so the
  // tail of an interrupted page is re-fetched and deduped by malId.
  const startPage = Math.floor(rows.length / JIKAN_PAGE_SIZE) + 1
  if (startPage > 1) console.log(`  resuming from page ${startPage} (${rows.length} ids cached)`)
  for (let page = startPage; page <= pages && rows.length < limit; page++) {
    const routes = [
      `${JIKAN}/top/anime?filter=bypopularity&limit=${JIKAN_PAGE_SIZE}&page=${page}`,
      `${JIKAN}/anime?order_by=members&sort=desc&limit=${JIKAN_PAGE_SIZE}&page=${page}`
    ]
    let data = null
    let lastErr = null
    for (const url of routes) {
      try {
        data = await fetchJson(url, { retries: 4 })
        break
      } catch (e) {
        lastErr = e
        console.warn(`  route failed (${String(e?.message || e).slice(0, 90)}) — trying next`)
      }
    }
    if (!data) {
      // Partial is useful: the cache is written by the caller, so the next run resumes here
      // instead of re-crawling everything that already succeeded.
      console.error(`  Jikan unreachable at page ${page}. Keeping the ${rows.length} ids fetched so far.`)
      console.error(`  ${lastErr?.message || lastErr}`)
      return { rows, exhausted: false }
    }
    const list = Array.isArray(data?.data) ? data.data : []
    if (!list.length) {
      console.warn(`  Jikan page ${page} empty — MAL has no more entries; stopping at ${rows.length}`)
      return { rows, exhausted: true }
    }
    for (const a of list) {
      const malId = Number(a?.mal_id)
      if (!Number.isFinite(malId) || malId <= 0 || seen.has(malId)) continue
      seen.add(malId)
      rows.push({
        malId,
        rank: rows.length + 1,
        members: Number(a?.members) || 0,
        title: String(a?.title || ''),
        type: String(a?.type || '')
      })
      if (rows.length >= limit) break
    }
    if (page % 10 === 0 || page === pages) {
      console.log(`  Jikan page ${page}/${pages} · ids=${rows.length}`)
      onPage?.(rows)
    }
    if (data?.pagination && data.pagination.has_next_page === false) {
      console.warn(`  Jikan reports no further pages at ${page} — stopping at ${rows.length}`)
      return { rows, exhausted: true }
    }
    if (page < pages) await sleep(JIKAN_SLEEP_MS)
  }
  return { rows, exhausted: rows.length >= limit }
}

/**
 * AniList answers `idMal_in` fifty at a time, so the whole mapping is 200 requests. Each
 * successful batch is cached independently: an upstream 5xx must never throw away the
 * first hundred requests of an overnight export.
 * @returns {Promise<Map<number, any>>} keyed by MAL id
 */
function batchCachePath (cacheDir, malIds, batchNumber) {
  const key = crypto.createHash('sha256').update(malIds.join(',')).digest('hex').slice(0, 16)
  return path.join(cacheDir, `batch-${String(batchNumber).padStart(3, '0')}-${key}.json`)
}

function readCachedAniListBatch (file, malIds) {
  try {
    const cached = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (
      cached?.version !== 1 ||
      !Array.isArray(cached.malIds) ||
      cached.malIds.length !== malIds.length ||
      !cached.malIds.every((id, i) => Number(id) === Number(malIds[i])) ||
      !Array.isArray(cached.media)
    ) return null
    const allowed = new Set(malIds.map(Number))
    if (!cached.media.every((m) => allowed.has(Number(m?.idMal)))) return null
    return cached.media
  } catch {
    return null
  }
}

function writeCachedAniListBatch (file, malIds, media) {
  const tmp = `${file}.${process.pid}.tmp`
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, savedAt: new Date().toISOString(), malIds, media }))
  fs.renameSync(tmp, file)
}

async function fetchAniListByMalIds (token, malIds, cacheDir = '') {
  /** @type {Map<number, any>} */
  const byMal = new Map()
  const chunk = 50
  const batches = Math.ceil(malIds.length / chunk)
  for (let i = 0; i < malIds.length; i += chunk) {
    const slice = malIds.slice(i, i + chunk)
    const n = Math.floor(i / chunk) + 1
    const cacheFile = cacheDir ? batchCachePath(cacheDir, slice, n) : ''
    let media = cacheFile ? readCachedAniListBatch(cacheFile, slice) : null
    const fromCache = !!media
    if (!media) {
      const res = await alGraphql(token, `
        query ($ids: [Int]) {
          Page(page: 1, perPage: 50) {
            media(idMal_in: $ids, type: ANIME) { ${MEDIA_FIELDS} }
          }
        }
      `, { ids: slice })
      media = res.data?.Page?.media || []
      if (cacheFile) writeCachedAniListBatch(cacheFile, slice, media)
    }
    for (const m of media) {
      if (m?.idMal) byMal.set(Number(m.idMal), m)
    }
    if (n % 10 === 0 || n === batches) {
      console.log(`  AniList batch ${n}/${batches} · mapped=${byMal.size}/${malIds.length}${fromCache ? ' (checkpoint)' : ''}`)
    }
    if (!fromCache && i + chunk < malIds.length) await sleep(700)
  }
  return byMal
}

/** ani.zip fallback for the ids AniList did not answer for. */
async function anizipFallback (malIds) {
  /** @type {Map<number, { anilistId: number, mappings: any }>} */
  const byMal = new Map()
  let i = 0
  for (const malId of malIds) {
    i++
    try {
      const json = await fetchJson(`${ANIZIP}/mappings?mal_id=${malId}`, { retries: 4 })
      const id = Number(json?.mappings?.anilist_id)
      if (Number.isFinite(id) && id > 0) byMal.set(malId, { anilistId: id, mappings: json })
    } catch (e) {
      console.warn(`  ani.zip fail mal=${malId}: ${e?.message || e}`)
    }
    if (i % 25 === 0) console.log(`  ani.zip fallback ${i}/${malIds.length} · recovered=${byMal.size}`)
    await sleep(120)
  }
  return byMal
}

/**
 * Nobody has watched anything here, and that is deliberate: the probe asks for episode 1
 * of every entry regardless (`probeEpisode` is a constant), so a synthetic list status only
 * has to be one that means "not started".
 */
function entryFromAni (m, popularity) {
  return {
    id: m.id,
    idMal: m.idMal ?? popularity.malId ?? null,
    format: m.format,
    mediaStatus: m.status || null,
    listStatus: 'PLANNING',
    progress: 0,
    episodes: m.episodes ?? null,
    duration: m.duration ?? null,
    trailer: m.trailer || null,
    externalLinks: Array.isArray(m.externalLinks) ? m.externalLinks : [],
    title: m.title || {},
    synonyms: m.synonyms || [],
    isAdult: !!m.isAdult,
    genres: m.genres || [],
    coverImage: m.coverImage || null,
    nextAiringEpisode: m.nextAiringEpisode || null,
    seasonYear: m.seasonYear ?? m.startDate?.year ?? null,
    startDate: m.startDate || null,
    relations: m.relations || null,
    // Kept so a coverage report can bucket by popularity — a miss in the top 100 and a miss
    // at 9,800 are not the same result and should never average together silently.
    malRank: popularity.rank,
    malMembers: popularity.members,
    malType: popularity.type
  }
}

function entryFromMappings (anilistId, mappings, popularity) {
  const titles = mappings?.titles || {}
  return {
    id: anilistId,
    idMal: popularity.malId,
    format: String(mappings?.mappings?.type || popularity.type || 'TV').toUpperCase(),
    mediaStatus: null,
    listStatus: 'PLANNING',
    progress: 0,
    episodes: Number(mappings?.episodeCount) || null,
    duration: null,
    trailer: null,
    externalLinks: [],
    title: {
      romaji: titles['x-jat'] || titles.en || popularity.title || String(anilistId),
      english: titles.en || '',
      native: titles.ja || '',
      userPreferred: titles.en || titles['x-jat'] || popularity.title || String(anilistId)
    },
    synonyms: [],
    isAdult: false,
    genres: [],
    coverImage: null,
    nextAiringEpisode: null,
    seasonYear: null,
    startDate: null,
    relations: null,
    malRank: popularity.rank,
    malMembers: popularity.members,
    malType: popularity.type
  }
}

async function main () {
  const args = parseArgs(process.argv.slice(2))
  fs.mkdirSync(args.progress, { recursive: true })
  const cachePath = path.join(args.progress, `top-members-${args.limit}.json`)

  /** @type {Array<{ malId: number, rank: number, members: number, title: string, type: string }>} */
  let top
  /** @type {any[]} */
  let cached = []
  let cacheComplete = false
  if (!args.refresh && fs.existsSync(cachePath)) {
    const j = JSON.parse(fs.readFileSync(cachePath, 'utf8'))
    cached = Array.isArray(j.rows) ? j.rows : []
    cacheComplete = !!j.complete && cached.length >= args.limit
  }
  if (cacheComplete) {
    top = cached
    console.log(`Reusing complete Jikan crawl: ${top.length} ids (${cachePath}) — pass --refresh to re-crawl`)
  } else {
    // An incomplete cache is a resume point, never the answer. Treating it as final is how a
    // 10,000-entry corpus quietly becomes a 25-entry one after an upstream hiccup.
    console.log(
      cached.length
        ? `Resuming crawl: ${cached.length}/${args.limit} ids cached`
        : `Crawling MAL top ${args.limit} by members…`
    )
    const writeCache = (rows) => fs.writeFileSync(
      cachePath,
      JSON.stringify({ fetchedAt: new Date().toISOString(), limit: args.limit, complete: rows.length >= args.limit, rows }, null, 2)
    )
    let crawl
    if (args.source === 'jikan') {
      crawl = await fetchTopByMembers(args.limit, writeCache, cached)
    } else {
      console.log('  source: myanimelist.net/topanime.php (direct)')
      crawl = await fetchTopFromMal(args.limit, writeCache, cached)
      if (!crawl.exhausted && crawl.rows.length < args.limit && args.source === 'auto') {
        console.warn('  MAL direct fell short — trying Jikan for the remainder')
        crawl = await fetchTopByMembers(args.limit, writeCache, crawl.rows)
      }
    }
    top = crawl.rows
    fs.writeFileSync(cachePath, JSON.stringify({
      fetchedAt: new Date().toISOString(),
      limit: args.limit,
      complete: crawl.exhausted || top.length >= args.limit,
      rows: top
    }, null, 2))
    console.log(`Cached ${top.length} ids → ${cachePath}`)
    if (!crawl.exhausted && top.length < args.limit) {
      // Non-zero so a launcher's retry loop keeps waiting instead of probing a stub corpus.
      console.error('')
      console.error(`Crawl incomplete: ${top.length}/${args.limit}. The ranking source is refusing.`)
      console.error('Progress is cached; re-run to resume from the next page.')
      process.exit(2)
    }
  }
  if (!top.length) {
    throw new Error(
      'No rows from either ranking source. MAL topanime.php and Jikan both failed — ' +
      'check myanimelist.net directly. A partial crawl is cached and will be resumed.'
    )
  }
  if (top.length < args.limit) {
    console.warn(`MAL has only ${top.length} entries for this ordering — using all of them.`)
  }

  const byMalPopularity = new Map(top.map((r) => [r.malId, r]))
  const token = readToken()
  const aniListCacheDir = path.join(args.progress, 'anilist-batches-v1')
  if (args.refresh) fs.rmSync(aniListCacheDir, { recursive: true, force: true })
  console.log(`Mapping ${top.length} MAL ids through AniList idMal_in…`)
  const aniByMal = await fetchAniListByMalIds(token, top.map((r) => r.malId), aniListCacheDir)

  const missing = top.filter((r) => !aniByMal.has(r.malId)).map((r) => r.malId)
  console.log(`AniList mapped ${aniByMal.size}/${top.length}; ${missing.length} left for ani.zip`)
  const fallback = missing.length ? await anizipFallback(missing) : new Map()

  /** @type {Map<number, any>} */
  const byId = new Map()
  for (const row of top) {
    const m = aniByMal.get(row.malId)
    if (m) {
      if (!byId.has(m.id)) byId.set(m.id, entryFromAni(m, row))
      continue
    }
    const hit = fallback.get(row.malId)
    if (hit && !byId.has(hit.anilistId)) byId.set(hit.anilistId, entryFromMappings(hit.anilistId, hit.mappings, row))
  }

  // Popularity order, so the report reads top-down and a regression near the head is
  // impossible to miss behind nine thousand rows of tail.
  const entries = [...byId.values()].sort((a, b) => (a.malRank || 1e9) - (b.malRank || 1e9))

  const unmapped = top.filter((r) => !aniByMal.has(r.malId) && !fallback.has(r.malId))
  const byType = {}
  for (const e of entries) byType[e.format || '?'] = (byType[e.format || '?'] || 0) + 1

  const payload = {
    exportedAt: new Date().toISOString(),
    viewer: { source: 'myanimelist-top-members+anilist+anizip', orderedBy: 'members desc' },
    seedId: null,
    statuses: ['PLANNING'],
    format: 'ALL',
    limit: args.limit,
    count: entries.length,
    malRows: top.length,
    anilistMapped: aniByMal.size,
    anizipRecovered: fallback.size,
    unmappedMalIds: unmapped.map((r) => r.malId),
    membersRange: entries.length
      ? { top: entries[0]?.malMembers ?? null, bottom: entries[entries.length - 1]?.malMembers ?? null }
      : null,
    formatCounts: byType,
    entries
  }
  fs.mkdirSync(path.dirname(args.out), { recursive: true })
  fs.writeFileSync(args.out, JSON.stringify(payload, null, 2))
  fs.writeFileSync(
    path.join(args.progress, 'mal-unmapped.json'),
    JSON.stringify({ count: unmapped.length, rows: unmapped }, null, 2)
  )

  console.log('')
  console.log(`Wrote ${entries.length} AniList entries → ${args.out}`)
  console.log(`  members: ${payload.membersRange?.top?.toLocaleString?.() ?? '?'} (rank 1) … ${payload.membersRange?.bottom?.toLocaleString?.() ?? '?'} (rank ${entries.length})`)
  console.log(`  formats: ${Object.entries(byType).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(' ')}`)
  console.log(`  unmapped MAL ids: ${unmapped.length} → ${path.join(args.progress, 'mal-unmapped.json')}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
