/**
 * Parse and resolve anime database links (AniList, MyAnimeList, AniDB, Kitsu, Anime-Planet,
 * LiveChart, AniSearch, TVDB, TMDB, IMDb, Notify.moe) to an AniList ID using `api.ani.zip`.
 *
 * Pure browser + Node module with zero desktop-only imports.
 */

import { fetchWithin } from '../timeLimit.js'

const ANIZIP_BASE = 'https://api.ani.zip/mappings'
const KITSU_API = 'https://kitsu.app/api/edge/anime'

/** @type {Map<string, Promise<any>>} */
const resolveCache = new Map()

function posInt (raw) {
  const n = Number(raw)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

function slugToQuery (slug) {
  return String(slug || '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()
}

/** A part of a link's path, decoded; as it is when its `%` starts no code ("100%"). */
function decodePart (part) {
  try { return decodeURIComponent(part) } catch { return part }
}

function parseOptionalEpisode (str) {
  const m = /(?:\/episodes?\/|[?&](?:ep|episode)=)(\d{1,5})(?:[/?#&]|$)/i.exec(String(str || ''))
  return m ? posInt(m[1]) : null
}

/**
 * Parse a pasted anime website URL or explicit prefix (`#id`, `anilist:id`, `mal:id`, `anidb:id`, `kitsu:id`, `imdb:tt...`).
 * Bare numbers like "86" return `null` so anime with numeric titles remain searchable.
 * @param {string | null | undefined} raw
 * @returns {{ site: string, label: string, id: string, anizipParam: string | null, anilistId?: number, episode: number | null, slug?: string, fallbackQuery?: string } | null}
 */
export function parseAnimeSiteLink (raw) {
  const s = String(raw || '').trim()
  if (!s) return null

  // Explicit shorthand prefixes (#154587, anilist:154587, mal:52991, anidb:17617, kitsu:46474, imdb:tt22248376)
  const alPrefix = /^(?:#|anilist:)(\d{1,8})(?:\/(\d{1,5}))?$/i.exec(s)
  if (alPrefix) {
    const id = posInt(alPrefix[1])
    if (id) return { site: 'anilist', label: 'AniList', id: String(id), anizipParam: 'anilist_id', anilistId: id, episode: alPrefix[2] ? posInt(alPrefix[2]) : null }
  }
  const malPrefix = /^mal:(\d{1,8})(?:\/(\d{1,5}))?$/i.exec(s)
  if (malPrefix) {
    const id = posInt(malPrefix[1])
    if (id) return { site: 'mal', label: 'MyAnimeList', id: String(id), anizipParam: 'mal_id', episode: malPrefix[2] ? posInt(malPrefix[2]) : null }
  }
  const anidbPrefix = /^anidb:a?(\d{1,8})(?:\/(\d{1,5}))?$/i.exec(s)
  if (anidbPrefix) {
    const id = posInt(anidbPrefix[1])
    if (id) return { site: 'anidb', label: 'AniDB', id: String(id), anizipParam: 'anidb_id', episode: anidbPrefix[2] ? posInt(anidbPrefix[2]) : null }
  }
  const kitsuPrefix = /^kitsu:(\d{1,8})(?:\/(\d{1,5}))?$/i.exec(s)
  if (kitsuPrefix) {
    const id = posInt(kitsuPrefix[1])
    if (id) return { site: 'kitsu', label: 'Kitsu', id: String(id), anizipParam: 'kitsu_id', episode: kitsuPrefix[2] ? posInt(kitsuPrefix[2]) : null }
  }
  const imdbPrefix = /^imdb:(tt\d{5,10})$/i.exec(s)
  if (imdbPrefix) {
    return { site: 'imdb', label: 'IMDb', id: imdbPrefix[1].toLowerCase(), anizipParam: 'imdb_id', episode: null }
  }

  // Must look like a URL or domain/path to avoid false positives on normal anime titles
  if (!/(?:^https?:\/\/|\.(?:co|net|org|com|app|io|me|de|moe)\/)/i.test(s)) return null

  let url
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`)
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase().replace(/^(?:www\.|m\.)/, '')
  const path = url.pathname
  const ep = parseOptionalEpisode(path + url.search)

  // Local self-link (localhost/#/154587/8 or 127.0.0.1/#/154587/8)
  const selfHash = /^#\/(\d{1,8})(?:\/(\d{1,5}))?/.exec(url.hash || '')
  if (selfHash && (host === 'localhost' || host === '127.0.0.1')) {
    const id = posInt(selfHash[1])
    if (id) return { site: 'anilist', label: 'AniList', id: String(id), anizipParam: 'anilist_id', anilistId: id, episode: selfHash[2] ? posInt(selfHash[2]) : null }
  }

  // AniList: anilist.co/anime/154587/...
  if (host === 'anilist.co') {
    const m = /^\/anime\/(\d{1,8})(?:\/|$)/i.exec(path)
    const id = m && posInt(m[1])
    if (id) return { site: 'anilist', label: 'AniList', id: String(id), anizipParam: 'anilist_id', anilistId: id, episode: ep }
  }

  // MyAnimeList: myanimelist.net/anime/52991/... or myanimelist.net/anime.php?id=52991
  if (host === 'myanimelist.net') {
    const m = /^\/anime\/(\d{1,8})(?:\/|$)/i.exec(path)
    const id = posInt(m?.[1] || (/^\/anime\.php$/i.test(path) ? url.searchParams.get('id') : null)) // manga.php?id= counts manga
    if (id) return { site: 'mal', label: 'MyAnimeList', id: String(id), anizipParam: 'mal_id', episode: ep }
  }

  // AniDB: anidb.net/anime/17617, anidb.net/a17617, anidb.net/perl-bin/animedb.pl?show=anime&aid=17617
  if (host === 'anidb.net') {
    const m = /^\/(?:anime\/|a)(\d{1,8})(?:\/|$)/i.exec(path)
    const id = posInt(m?.[1] || url.searchParams.get('aid'))
    if (id) return { site: 'anidb', label: 'AniDB', id: String(id), anizipParam: 'anidb_id', episode: ep }
  }

  // Kitsu: kitsu.app/anime/46474 or kitsu.io/anime/sousou-no-frieren
  if (host === 'kitsu.app' || host === 'kitsu.io') {
    const m = /^\/anime\/([^/?#]+)(?:\/|$)/i.exec(path)
    if (m?.[1]) {
      const seg = decodePart(m[1]).trim()
      if (/^\d{1,8}$/.test(seg)) {
        const id = posInt(seg)
        if (id) return { site: 'kitsu', label: 'Kitsu', id: String(id), anizipParam: 'kitsu_id', episode: ep }
      }
      if (seg) {
        return { site: 'kitsu', label: 'Kitsu', id: seg, slug: seg, anizipParam: null, fallbackQuery: slugToQuery(seg), episode: ep }
      }
    }
  }

  // Anime-Planet: anime-planet.com/anime/frieren-beyond-journeys-end
  if (host === 'anime-planet.com') {
    const m = /^\/anime\/([^/?#]+)(?:\/|$)/i.exec(path)
    if (m?.[1] && !/^(?:all|top-anime|seasons|tags|studios|videos|watch-online)$/i.test(m[1])) {
      const slug = decodePart(m[1]).trim()
      return { site: 'animeplanet', label: 'Anime-Planet', id: slug, slug, anizipParam: 'animeplanet_id', fallbackQuery: slugToQuery(slug), episode: ep }
    }
  }

  // LiveChart: livechart.me/anime/11428
  if (host === 'livechart.me') {
    const m = /^\/anime\/(\d{1,8})(?:\/|$)/i.exec(path)
    const id = m && posInt(m[1])
    if (id) return { site: 'livechart', label: 'LiveChart', id: String(id), anizipParam: 'livechart_id', episode: ep }
  }

  // AniSearch: anisearch.com/anime/17700,... or anisearch.de/anime/17700
  if (host === 'anisearch.com' || host === 'anisearch.de') {
    const m = /^\/anime\/(\d{1,8})(?:[,/]|$)/i.exec(path)
    const id = m && posInt(m[1])
    if (id) return { site: 'anisearch', label: 'AniSearch', id: String(id), anizipParam: 'anisearch_id', episode: ep }
  }

  // TheTVDB: thetvdb.com/series/424536, thetvdb.com/series/frieren-beyond-journeys-end, thetvdb.com/movies/..., or ?tab=series&id=424536
  if (host === 'thetvdb.com') {
    // Under another tab `id` is a season's or an episode's number.
    const isSeries = /^(?:series)?$/i.test(url.searchParams.get('tab') || '')
    const numId = posInt(url.searchParams.get(isSeries ? 'id' : 'seriesid'))
    if (numId) return { site: 'tvdb', label: 'TVDB', id: String(numId), anizipParam: 'thetvdb_id', episode: ep }
    const m = /^\/(?:series|movies)\/([^/?#]+)(?:\/|$)/i.exec(path)
    if (m?.[1]) {
      const seg = decodePart(m[1]).trim()
      if (/^\d{1,8}$/.test(seg)) {
        const id = posInt(seg)
        if (id) return { site: 'tvdb', label: 'TVDB', id: String(id), anizipParam: 'thetvdb_id', episode: ep }
      }
      if (seg && !/^(?:search|browse|genres|networks|lists|people|companies)$/i.test(seg)) {
        return { site: 'tvdb', label: 'TVDB', id: seg, slug: seg, anizipParam: null, fallbackQuery: slugToQuery(seg), episode: ep }
      }
    }
  }

  // TMDB: themoviedb.org/tv/209867-frieren or themoviedb.org/movie/916224-...
  if (host === 'themoviedb.org') {
    const m = /^\/(?:tv|movie)\/(\d{1,8})(?:[-/]|$)/i.exec(path)
    const id = m && posInt(m[1])
    if (id) return { site: 'tmdb', label: 'TMDB', id: String(id), anizipParam: 'themoviedb_id', episode: ep }
  }

  // IMDb: imdb.com/title/tt22248376/...
  if (host === 'imdb.com') {
    const m = /^\/title\/(tt\d{5,10})(?:\/|$)/i.exec(path)
    if (m?.[1]) return { site: 'imdb', label: 'IMDb', id: m[1].toLowerCase(), anizipParam: 'imdb_id', episode: ep }
  }

  // Notify.moe: notify.moe/anime/<id>
  if (host === 'notify.moe') {
    const m = /^\/anime\/([^/?#]+)(?:\/|$)/i.exec(path)
    if (m?.[1]) return { site: 'notifymoe', label: 'Notify.moe', id: decodePart(m[1]).trim(), anizipParam: 'notifymoe_id', episode: ep }
  }

  return null
}

/**
 * Resolve any supported anime website link to an AniList ID using `api.ani.zip/mappings`
 * (plus optional MAL GraphQL and slug fallbacks). Cached per session.
 * @param {string} raw
 * @param {{ fetchImpl?: typeof fetch, resolveMalToAnilist?: (malId: number) => Promise<number | null>, searchByTitle?: (title: string) => Promise<number | null>, timeoutMs?: number }} [opts]
 */
export async function resolveAnimeSiteLink (raw, { fetchImpl = globalThis.fetch, resolveMalToAnilist = null, searchByTitle = null, timeoutMs = 10_000 } = {}) {
  const parsed = parseAnimeSiteLink(raw)
  if (!parsed) return null
  if (parsed.anilistId) return { ...parsed, anilistId: parsed.anilistId, malId: null, matched: true }

  const cacheKey = `${parsed.site}:${parsed.id}`
  if (!resolveCache.has(cacheKey)) {
    const job = (async () => {
      let anilistId = null
      let malId = parsed.site === 'mal' ? posInt(parsed.id) : null
      let anizipParam = parsed.anizipParam
      let lookupId = parsed.id

      // Kitsu slug URLs (e.g. kitsu.app/anime/sousou-no-frieren): try Kitsu API for numeric kitsu_id first
      if (parsed.site === 'kitsu' && !anizipParam && parsed.slug && typeof fetchImpl === 'function') {
        try {
          const res = await fetchWithin(timeoutMs, `${KITSU_API}?filter[slug]=${encodeURIComponent(parsed.slug)}&fields[anime]=id`, {
            headers: { accept: 'application/vnd.api+json, application/json' }
          }, fetchImpl)
          if (res.ok) {
            const body = await res.json().catch(() => null)
            const kId = posInt(body?.data?.[0]?.id)
            if (kId) {
              anizipParam = 'kitsu_id'
              lookupId = String(kId)
            }
          }
        } catch {}
      }

      // Primary resolution: api.ani.zip/mappings (CORS: *)
      if (anizipParam && typeof fetchImpl === 'function') {
        try {
          const res = await fetchWithin(timeoutMs, `${ANIZIP_BASE}?${anizipParam}=${encodeURIComponent(lookupId)}`, {
            headers: { accept: 'application/json' }
          }, fetchImpl)
          if (res.ok) {
            const body = await res.json().catch(() => null)
            const m = body?.mappings
            if (m && typeof m === 'object') {
              anilistId = posInt(m.anilist_id)
              if (!malId) malId = posInt(m.mal_id)
            }
          }
        } catch {}
      }

      // Fallback 1: direct AniList lookup by idMal (covers brand-new MAL entries not yet in ani.zip)
      if (!anilistId && malId && typeof resolveMalToAnilist === 'function') {
        try { anilistId = posInt(await resolveMalToAnilist(malId)) } catch {}
      }

      // Fallback 2: slug title search (e.g. Kitsu slug if Kitsu blocks CORS in browser, or unmapped Anime-Planet slug)
      if (!anilistId && parsed.fallbackQuery && typeof searchByTitle === 'function') {
        try { anilistId = posInt(await searchByTitle(parsed.fallbackQuery)) } catch {}
      }

      return { anilistId, malId }
    })()

    // Don't permanently cache misses in case of transient network hiccups
    job.then((r) => { if (!r?.anilistId) resolveCache.delete(cacheKey) }).catch(() => resolveCache.delete(cacheKey))
    resolveCache.set(cacheKey, job)
  }

  const found = await resolveCache.get(cacheKey)
  return {
    ...parsed,
    anilistId: found?.anilistId || null,
    malId: found?.malId || null,
    matched: !!found?.anilistId
  }
}
