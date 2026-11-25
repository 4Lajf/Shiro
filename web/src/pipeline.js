/**
 * Release Index data pipeline: 100% shared client-side `.list.json` local ordering, `/rank` fallback,
 * mirrors lookup, and AniList metadata — zero drift with the desktop app (`loadRankedModal` + `releaseIndexClient`).
 *
 * Notice: no desktop `cache.js` or `settings.js` is imported here so the web bundle stays light and standalone.
 */
import { writable } from 'svelte/store'
import { queryObjects, mediaTitle } from '@/modules/providers/anilist/mediaQuery.js'
import { resolveAnimeSiteLink } from '@/modules/anime/animeLink.js'
import { connectReleaseIndex, releaseIndexClient, RELEASE_INDEX_DEFAULT_URL } from '@/modules/seasonal/grab/releaseIndexClient.js'
import { loadRankedModal, rankQueueLine } from '@/modules/seasonal/grab/rankedModal.js'
import { modalResolution } from '@/modules/seasonal/grab/modalView.js'

const ANILIST = 'https://graphql.anilist.co'

/** Resolve the index origin: `RELEASE_INDEX_URL=same-origin` (production build) uses `location.origin`, else default live URL. */
export function indexBaseUrl () {
  // Injected at build time by webpack.DefinePlugin (`web/webpack.config.cjs`).
  // @ts-ignore
  const configured = typeof __RELEASE_INDEX_URL__ === 'string' ? __RELEASE_INDEX_URL__.trim() : ''
  if (configured === 'same-origin') {
    const origin = globalThis.location?.origin
    if (origin && /^https?:\/\//i.test(origin)) return origin
  }
  if (configured && /^https?:\/\//i.test(configured)) return configured.replace(/\/+$/, '')
  return RELEASE_INDEX_DEFAULT_URL
}

/**
 * Rewrite desktop-specific copy (including `possiblyInaccurate.js` staleWhy() and `rankedModal.js` status messages)
 * into standalone Anime Release Index wording with clean sentence casing.
 * @param {string | null | undefined} text
 */
export function standaloneText (text) {
  if (!text) return ''
  const out = String(text)
    .replace(/Shiru cannot look for episodes right now because the search service is unavailable\./gi, 'The release index is unavailable right now.')
    .replace(/at Shiru's search service/g, 'in the release index queue')
    .replace(/^Shiru's search service/g, 'The release index')
    .replace(/Shiru's search service/g, 'the release index')
    .replace(/\bsearch service\b/gi, 'release index')
    .replace(/but Shiru's latest search/g, 'but the latest index run')
    .replace(/Shiru's latest search/g, 'The latest index run')
    .replace(/Shiru chose this on /g, 'Previously picked on ')
    .replace(/Shiru cannot/g, 'The release index cannot')
    .replace(/Shiru could not/g, 'Could not')
    .replace(/Shiru is still/g, 'The release index is still')
    .replace(/\bShiru\b/g, 'the release index')
    .trim()
  return out ? out.charAt(0).toUpperCase() + out.slice(1) : ''
}

const MIRROR_FAIL_WEB = Object.freeze({
  'used-up': 'Daily website-link lookup limit reached. Try again tomorrow.',
  busy: 'Too many website-link lookups right now. Try again in a minute.',
  tosho: 'Anime Tosho did not answer. Try again shortly.',
  'still-asking': 'Still waiting on Anime Tosho for website links. Try again in a moment.',
  'not-served': 'Website-link lookups are not available for this release.',
  unreachable: 'Could not reach the release index to look up website links. Check your connection and try again.'
})

/** @param {string} query @param {Record<string, any>} variables */
async function anilist (query, variables) {
  const res = await fetch(ANILIST, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ query, variables })
  })
  if (!res.ok) throw new Error(`AniList HTTP ${res.status}`)
  const body = await res.json()
  if (body?.errors?.length) throw new Error(body.errors[0]?.message || 'AniList error')
  return body.data
}

/** @param {{ app?: { adult?: string } }} webState */
function adultVariables (webState) {
  const adult = webState?.app?.adult || 'none'
  return { ...(adult === 'none' ? { isAdult: false } : {}), ...(adult !== 'hentai' ? { genre_not: ['Hentai'] } : {}) }
}

/** Client-side equivalent of `adultVariables` for cached / Kitsu-resolved media records. */
function passesAdultFilter (media, webState) {
  if (!media || media.format === 'MUSIC') return false
  const adult = webState?.app?.adult || 'none'
  const isHentai = Array.isArray(media.genres) && media.genres.includes('Hentai')
  if (adult === 'none') return !media.isAdult && !isHentai
  if (adult !== 'hentai') return !isHentai
  return true
}

/** Substring/prefix search across already-loaded anime summaries (recent, trending, airing, popular, prior searches). */
function searchLocalSummaries (q, webState) {
  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (!tokens.length) return []
  const scored = []
  for (const m of summaryById.values()) {
    if (!passesAdultFilter(m, webState)) continue
    const titles = [m.title?.romaji, m.title?.english, m.title?.userPreferred, m.title?.native]
      .filter(Boolean)
      .map((t) => String(t).toLowerCase())
    if (!titles.length) continue
    let best = 0
    for (const t of titles) {
      if (!tokens.every((tok) => t.includes(tok))) continue
      const score = t.startsWith(tokens[0]) ? 3 : (tokens.every((tok) => t.includes(` ${tok}`) || t.startsWith(tok)) ? 2 : 1)
      if (score > best) best = score
    }
    if (best > 0) scored.push({ m, score: best })
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.map((x) => x.m)
}

/** @type {Map<string, Promise<Array<{ kitsuId: string, canonicalTitle: string }>>>} */
const kitsuSearchCache = new Map()
/** @type {Map<string, Promise<number | null>>} */
const kitsuToAnilistCache = new Map()

/** Prefix/fuzzy anime search via Kitsu (Algolia-backed, CORS `*`) used when AniList full-word search returns few/no matches. */
async function searchKitsuPrefix (q) {
  const key = q.toLowerCase()
  if (!kitsuSearchCache.has(key)) {
    const job = (async () => {
      try {
        const res = await fetch(
          `https://kitsu.app/api/edge/anime?filter[text]=${encodeURIComponent(q)}&page[limit]=6&fields[anime]=canonicalTitle,subtype`,
          { headers: { accept: 'application/vnd.api+json, application/json' } }
        )
        if (!res.ok) return []
        const body = await res.json().catch(() => null)
        return (Array.isArray(body?.data) ? body.data : [])
          .filter((d) => d?.id && String(d?.attributes?.subtype || '').toLowerCase() !== 'music')
          .map((d) => ({ kitsuId: String(d.id), canonicalTitle: String(d?.attributes?.canonicalTitle || '').trim() }))
      } catch {
        return []
      }
    })()
    job.then((list) => { if (!list.length) kitsuSearchCache.delete(key) }).catch(() => kitsuSearchCache.delete(key))
    kitsuSearchCache.set(key, job)
  }
  return /** @type {Promise<Array<{ kitsuId: string, canonicalTitle: string }>>} */ (kitsuSearchCache.get(key))
}

/** Resolve a Kitsu anime ID to its AniList ID via `api.ani.zip/mappings`. */
function kitsuIdToAnilistId (kitsuId) {
  if (!kitsuToAnilistCache.has(kitsuId)) {
    const job = (async () => {
      try {
        const res = await fetch(`https://api.ani.zip/mappings?kitsu_id=${encodeURIComponent(kitsuId)}`, {
          headers: { accept: 'application/json' }
        })
        if (!res.ok) return null
        const body = await res.json().catch(() => null)
        const id = Number(body?.mappings?.anilist_id)
        return Number.isSafeInteger(id) && id > 0 ? id : null
      } catch {
        return null
      }
    })()
    job.then((id) => { if (!id) kitsuToAnilistCache.delete(kitsuId) }).catch(() => kitsuToAnilistCache.delete(kitsuId))
    kitsuToAnilistCache.set(kitsuId, job)
  }
  return /** @type {Promise<number | null>} */ (kitsuToAnilistCache.get(kitsuId))
}

async function queryAnilistSearch (q, webState) {
  const data = await anilist(`query ($search: String, $isAdult: Boolean, $genre_not: [String]) {
    Page(page: 1, perPage: 12) {
      media(type: ANIME, search: $search, isAdult: $isAdult, genre_not_in: $genre_not, format_not: MUSIC, sort: SEARCH_MATCH) {
        id, title { romaji, english, native, userPreferred }, format, episodes, status, seasonYear,
        isAdult, genres, coverImage { medium, large, color }, nextAiringEpisode { episode, airingAt }
      }
    }
  }`, { search: q, ...adultVariables(webState) })
  const list = data?.Page?.media || []
  for (const m of list) summaryById.set(m.id, m)
  return list
}

/**
 * Search anime by title: combines AniList GraphQL full-text search with local substring hits and
 * Kitsu prefix/fuzzy fallback (resolved back to AniList IDs via `api.ani.zip`) so partial words
 * like `"nukita"` or `"friere"` still match.
 * @param {string} text
 * @param {any} webState
 */
export async function searchShows (text, webState) {
  const q = String(text || '').trim()
  if (!q) return []

  const localHits = searchLocalSummaries(q, webState)
  const alHits = await queryAnilistSearch(q, webState)

  const merged = []
  const seen = new Set()
  const add = (m) => {
    if (!m?.id || seen.has(m.id) || !passesAdultFilter(m, webState)) return
    seen.add(m.id)
    merged.push(m)
  }

  for (const m of alHits) add(m)

  // AniList's `search` only matches whole words — when results are sparse, fall back to Kitsu prefix/fuzzy search.
  if (alHits.length < 4 && q.length >= 2) {
    const kitsuHits = await searchKitsuPrefix(q)
    if (kitsuHits.length) {
      const mappedIds = (await Promise.all(kitsuHits.map((k) => kitsuIdToAnilistId(k.kitsuId)))).filter(Boolean)
      if (mappedIds.length) {
        const metas = await fetchMediaSummaries(mappedIds)
        for (const id of mappedIds) add(metas.get(id))
      }
      // If ani.zip lacked the top Kitsu hit (e.g. brand-new entry), retry AniList with Kitsu's full canonical title.
      if (merged.length < 2 && kitsuHits[0]?.canonicalTitle && kitsuHits[0].canonicalTitle.toLowerCase() !== q.toLowerCase()) {
        try {
          const retry = await queryAnilistSearch(kitsuHits[0].canonicalTitle, webState)
          for (const m of retry) add(m)
        } catch {}
      }
    }
  }

  for (const m of localHits) add(m)
  return merged.slice(0, 12)
}

/** Resolve a MyAnimeList ID directly via AniList GraphQL (fallback if api.ani.zip lacks the entry). @param {number} malId */
async function resolveMalViaAnilist (malId) {
  const data = await anilist(`query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { id } }`, { idMal })
  return Number(data?.Media?.id) || null
}

/**
 * Resolve any pasted anime website link (AniList, MAL, AniDB, Kitsu, Anime-Planet, LiveChart, AniSearch,
 * TVDB, TMDB, IMDb, Notify.moe) to its AniList media record via `api.ani.zip`.
 * @param {string} raw
 * @param {any} webState
 */
export async function resolveAnimeLink (raw, webState) {
  const resolved = await resolveAnimeSiteLink(raw, {
    resolveMalToAnilist: resolveMalViaAnilist,
    searchByTitle: async (title) => {
      const list = await searchShows(title, webState)
      return list[0]?.id || null
    }
  })
  if (!resolved) return null
  if (!resolved.anilistId) return { link: resolved, media: null, episode: resolved.episode || null }
  let media = null
  try { media = await fetchMedia(resolved.anilistId) } catch {}
  return { link: resolved, media, episode: resolved.episode || null }
}

/** @type {Map<number, Promise<any>>} */
const mediaById = new Map()

/** Fetch full AniList media record (cached per session). Returns null when AniList reports 404 Not Found. @param {number} id */
export function fetchMedia (id) {
  if (!mediaById.has(id)) {
    const job = (async () => {
      const res = await fetch(ANILIST, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          query: `query ($id: Int) { Media(id: $id, type: ANIME) { ${queryObjects} } }`,
          variables: { id }
        })
      })
      if (res.status === 404) return null
      const body = await res.json().catch(() => null)
      if (!res.ok) {
        if (body?.errors?.some((err) => err?.status === 404 || /not found/i.test(err?.message || ''))) return null
        throw new Error(`AniList HTTP ${res.status}`)
      }
      if (body?.errors?.length) {
        if (body.errors.some((err) => err?.status === 404 || /not found/i.test(err?.message || ''))) return null
        throw new Error(body.errors[0]?.message || 'AniList error')
      }
      return body?.data?.Media || null
    })()
    job.catch(() => mediaById.delete(id))
    mediaById.set(id, job)
  }
  return /** @type {Promise<any>} */ (mediaById.get(id))
}

/** @type {Map<number, any>} lightweight card cache for Browse / Recently Indexed */
const summaryById = new Map()

/** Fetch lightweight card metadata for a batch of AniList IDs in a single GraphQL call. @param {number[]} ids */
export async function fetchMediaSummaries (ids) {
  const wanted = [...new Set(ids.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))]
  const missing = wanted.filter((id) => !summaryById.has(id))
  if (missing.length) {
    try {
      const data = await anilist(`query ($ids: [Int]) {
        Page(page: 1, perPage: 50) {
          media(type: ANIME, id_in: $ids) {
            id, title { romaji, english, native, userPreferred }, format, episodes, status, seasonYear,
            isAdult, genres, coverImage { large, medium, color }, nextAiringEpisode { episode, airingAt }
          }
        }
      }`, { ids: missing.slice(0, 50) })
      for (const m of data?.Page?.media || []) summaryById.set(m.id, m)
    } catch {}
  }
  return new Map(wanted.map((id) => [id, summaryById.get(id) || null]))
}

/** @type {Map<string, Promise<any[]>>} */
const browseCache = new Map()

/** Fetch AniList browse shelves (`trending` | `airing` | `popular`). @param {'trending' | 'airing' | 'popular'} kind @param {any} webState */
export function fetchBrowseShows (kind, webState) {
  const adult = webState?.app?.adult || 'none'
  const key = `${kind}:${adult}`
  if (!browseCache.has(key)) {
    const statusFilter = kind === 'airing' ? ', status: RELEASING' : ''
    const sort = kind === 'trending' ? 'TRENDING_DESC' : 'POPULARITY_DESC'
    const job = anilist(`query ($isAdult: Boolean, $genre_not: [String]) {
      Page(page: 1, perPage: 18) {
        media(type: ANIME, isAdult: $isAdult, genre_not_in: $genre_not, format_not: MUSIC${statusFilter}, sort: ${sort}) {
          id, title { romaji, english, native, userPreferred }, format, episodes, status, seasonYear,
          isAdult, genres, averageScore, coverImage { large, medium, color }, bannerImage, nextAiringEpisode { episode, airingAt }
        }
      }
    }`, adultVariables(webState)).then((d) => {
      const list = d?.Page?.media || []
      for (const m of list) summaryById.set(m.id, m)
      return list
    })
    job.catch(() => browseCache.delete(key))
    browseCache.set(key, job)
  }
  return /** @type {Promise<any[]>} */ (browseCache.get(key))
}

/** Fetch recently indexed episodes from `${INDEX_BASE}/latest.json` and enrich with AniList titles/covers. */
export async function fetchRecentReleases (webState) {
  try {
    const res = await fetch(`${indexBaseUrl()}/latest.json`, { headers: { accept: 'application/json' } })
    if (!res.ok) return []
    const body = await res.json()
    const raw = Array.isArray(body?.events) ? body.events : []
    const seen = new Set()
    const picked = []
    for (let i = raw.length - 1; i >= 0; i--) {
      const ev = raw[i]
      const id = Number(ev?.anilistId)
      const ep = Number(ev?.episode)
      if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(ep) || ep <= 0) continue
      const k = `${id}:${ep}`
      if (seen.has(k)) continue
      seen.add(k)
      picked.push({
        anilistId: id,
        episode: ep,
        at: ev.at || ev.release?.uploaded || null,
        name: ev.release?.name || '',
        size: ev.release?.size || null,
        trusted: ev.release?.nyaaTrusted === true
      })
      if (picked.length >= 12) break
    }
    if (!picked.length) return []
    const metas = await fetchMediaSummaries(picked.map((p) => p.anilistId))
    const allowAdult = webState?.app?.adult === 'hentai'
    return picked
      .map((p) => ({ ...p, media: metas.get(p.anilistId) || null }))
      .filter((p) => allowAdult || (!p.media?.isAdult && !(p.media?.genres || []).includes('Hentai')))
  } catch {
    return []
  }
}

/** Fetch lightweight live coverage stats from `/scoreboard.json` (fails silently if offline or stubbed). */
export async function fetchIndexStats () {
  try {
    const res = await fetch(`${indexBaseUrl()}/scoreboard.json`, { headers: { accept: 'application/json' } })
    if (!res.ok) return null
    const body = await res.json()
    const totals = body?.totals
    const top1k = body?.malTop?.byRank?.['ranks 1-1,000']
    if (!totals) return null
    return {
      shows: Number(totals.shows) || 0,
      deliveredEpisodes: Number(totals.corrected?.good || 0) + Number(totals.corrected?.poor || 0),
      top1kDelivered: top1k?.deliveredShare != null ? Number(top1k.deliveredShare) : null,
      updatedAt: body?.at || body?.generatedAt || null
    }
  } catch {
    return null
  }
}

/** Display title using the viewer's chosen language (Romaji or English). @param {any} media @param {any} webState */
export function displayTitle (media, webState) {
  return mediaTitle(media, { signedIn: false, titleLang: webState?.app?.titleLang })
}

/** Connect the shared release index client once. */
export function indexClient () {
  return releaseIndexClient() || connectReleaseIndex({ url: indexBaseUrl() })
}

/**
 * Fetch & locally rank one episode's releases using the exact shared `loadRankedModal` pipeline.
 * Tries static `.list.json.gz` first (instant client-side re-ordering on preference changes), falling back to `/rank`.
 * @param {any} media
 * @param {number} episode
 * @param {{ seasonal: Record<string, any>, app: Record<string, any> }} webState
 * @param {{ fresh?: boolean, onLooking?: (info: { line: string, queueLine: string | null }) => void, stillWanted?: () => boolean }} [opts]
 */
export async function episodeReleases (media, episode, webState, { fresh = false, onLooking = null, stillWanted = () => true } = {}) {
  const client = indexClient()
  const wantRes = modalResolution({ seasonal: webState.seasonal })
  const epNum = Number(episode) || 1
  const got = await loadRankedModal({
    client,
    anilistId: media.id,
    episode: epNum,
    resolution: wantRes,
    seasonal: webState.seasonal,
    app: webState.app,
    lastUsed: null,
    lastSelected: null,
    checks: {},
    fresh,
    stillWanted,
    onLooking: async () => {
      if (!onLooking) return
      let qLine = null
      try {
        const target = { anilistId: media.id, nextEpisode: epNum }
        await client.prefetch(target)
        await client.asked?.(target)
        qLine = standaloneText(rankQueueLine(client.queuePlace?.(target))) || null
      } catch {}
      onLooking({ line: 'The release index is still looking for downloads of this episode.', queueLine: qLine })
    }
  })
  return got.status === 'ok'
    ? { status: 'ok', list: got.view, wantRes, source: got.source || 'list' }
    : { status: got.status, message: standaloneText(got.message) || null, list: null, wantRes, source: null }
}

/** What a mirror lookup found this session, by lowercase infohash (number of mirrors, or -1 while recently marked removed). */
export const lookedUpMirrors = writable(/** @type {Record<string, number>} */ ({}))

const REMOVED_HIDES_MS = 10 * 60_000
/** @type {Map<string, number>} */
const removedMirrorsAt = new Map()

/** @param {any} row */
function rowOwnMirrors (row) {
  return Array.isArray(row?.mirrors) ? row.mirrors.filter((m) => /^https?:\/\//i.test(String(m?.url || ''))) : []
}

/** @param {any} row */
function torrentHashOf (row) {
  if (!row || row.kind === 'nzb' || row.privateTracker) return ''
  const h = String(row.hash || row.infoHash || '').toLowerCase()
  return /^[0-9a-f]{40}$/.test(h) ? h : ''
}

/**
 * How many website mirrors a release is known to have (own links, session lookup, or server `mirrorCount`);
 * null when unknown. Matches desktop `mirrorsLookup.js` `knownMirrorCount`.
 * @param {any} result
 * @param {Record<string, number>} [looked]
 * @param {number} [now]
 * @returns {number | null}
 */
export function knownMirrorCount (result, looked = null, now = Date.now()) {
  if (!result || result.kind === 'nzb' || result.privateTracker) return 0
  const own = rowOwnMirrors(result).length
  if (own) return own
  const hash = torrentHashOf(result)
  if (hash && removedMirrorsAt.has(hash) && now - Number(removedMirrorsAt.get(hash)) < REMOVED_HIDES_MS) return 0
  if (hash && looked && Number.isFinite(looked[hash]) && looked[hash] >= 0) return looked[hash]
  const served = Number(result?.mirrorCount)
  return result?.mirrorCount != null && result.mirrorCount !== 'unknown' && Number.isFinite(served) ? served : null
}

/**
 * Look up direct-download website mirrors for a release (`GET /releases/{btih}/mirrors`).
 * @param {any} result
 */
export async function lookupMirrors (result) {
  const own = rowOwnMirrors(result)
  const hash = torrentHashOf(result)
  if (own.length || !hash) {
    return { mirrors: own, removed: false, viewPage: result?.toshoUrl || null, failed: null }
  }
  let answer = null
  try { answer = await indexClient().mirrors(hash) } catch { answer = { status: 'failed', why: 'unreachable' } }
  if (answer?.status === 'deleted') {
    removedMirrorsAt.set(hash, Date.now())
    lookedUpMirrors.update((cur) => ({ ...cur, [hash]: -1 }))
    return { mirrors: [], removed: true, viewPage: null, failed: null }
  }
  if (answer?.status === 'ok' && Array.isArray(answer.mirrors)) {
    removedMirrorsAt.delete(hash)
    const mirrors = rowOwnMirrors(answer)
    lookedUpMirrors.update((cur) => ({ ...cur, [hash]: mirrors.length }))
    return {
      mirrors,
      removed: false,
      viewPage: typeof answer.viewPage === 'string' ? answer.viewPage : (result?.toshoUrl || null),
      failed: null
    }
  }
  const failed = answer?.status === 'failed' ? (MIRROR_FAIL_WEB[answer.why] || MIRROR_FAIL_WEB.unreachable) : null
  return { mirrors: [], removed: false, viewPage: result?.toshoUrl || null, failed }
}
