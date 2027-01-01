/**
 * Runtime Online Subtitle search & download orchestrator shared by:
 * - PlayerPage (Mobile Phone, Desktop, Android TV, LG webOS)
 * - TvRemoteModal (Phone & PC searching online subtitles to send straight to TV)
 */
import { settings } from '@/modules/settings.js'
import { SUPPORTS } from '@/modules/support.js'
import { getAniMappings } from '@/modules/anime/anime.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { remoteServerEnabled, proxyRemoteSubtitleFetch } from '@/modules/remoteServer/client.js'
import {
  searchOnlineSubtitles,
  downloadOnlineSubtitle,
  resolveExternalIdsFromMappings,
  normalizeSubtitleLang,
  SUBTITLE_SEARCH_LANGUAGES
} from './subtitleSearch.js'
import { friendlySearchError, friendlyDownloadError } from './subtitleErrors.js'

export { SUBTITLE_SEARCH_LANGUAGES, normalizeSubtitleLang, friendlySearchError, friendlyDownloadError }

function isBlockedSubtitleUrl (rawUrl) {
  let parsed
  try {
    parsed = new URL(String(rawUrl || '').trim())
  } catch {
    return true
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true
  const rawHost = parsed.hostname.toLowerCase().replace(/\.+$/, '')
  const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true
    return false
  }
  if (host.includes(':')) {
    if (host === '::' || host === '::1' || /^(?:fc|fd)[0-9a-f]{2}:/i.test(host) || /^fe[89ab][0-9a-f]:/i.test(host)) return true
    if (/^::ffff:/i.test(host) || /^64:ff9b:/i.test(host)) return true
  }
  return false
}

/**
 * Fetch implementation for online subtitle providers with SSRF protection and CORS fallbacks:
 * 1. Native Electron / Android `window.common.extensionFetch` (DNS-pinned, public-only, blocks https->http downgrade)
 * 2. Direct browser `fetch()` (only when `extensionFetch` is unavailable, e.g. webOS / plain browser, after literal private/loopback host validation)
 * 3. Paired PC Remote Host allowlisted subtitle proxy (`POST /remote/v1/subtitles/fetch`)
 */
export async function onlineSubtitleFetch (url, init = {}) {
  if (isBlockedSubtitleUrl(url)) {
    throw new Error('Subtitle URL host is not allowed')
  }
  if (typeof window !== 'undefined' && typeof window.common?.extensionFetch === 'function') {
    const proxied = await window.common.extensionFetch(url, {
      method: init?.method || 'GET',
      headers: init?.headers || {},
      timeoutMs: 15_000,
      maxBodyBytes: 15 * 1024 * 1024
    })
    if (proxied && !proxied.error) {
      const headers = new Headers(Array.isArray(proxied.headers) ? proxied.headers : undefined)
      const rawStatus = Number(proxied.status)
      const status = rawStatus >= 200 && rawStatus <= 599 ? rawStatus : 200
      const nullBody = status === 204 || status === 205 || status === 304
      return new Response(nullBody ? null : (proxied.body || new Uint8Array(0)), {
        status,
        statusText: proxied.statusText || '',
        headers
      })
    }
    throw new Error(proxied?.error || 'Subtitle request failed')
  }
  try {
    const res = await fetch(url, init)
    if (res && res.ok) return res
    if (SUPPORTS.isWebOS && remoteServerEnabled.value) {
      return await proxyRemoteSubtitleFetch(url, init)
    }
    return res
  } catch (err) {
    if (remoteServerEnabled.value) {
      return await proxyRemoteSubtitleFetch(url, init)
    }
    throw err
  }
}

/**
 * Search online subtitles for a show/episode.
 * When `anilistId` is omitted (e.g. manual title query on Mobile Remote or unmatched local file),
 * performs a best-effort AniList lookup so IMDb/TMDB (`ani.zip`) and Jimaku IDs still resolve.
 * @param {{
 *   title?: string,
 *   episode?: number | null,
 *   anilistId?: number | null,
 *   mediaFormat?: string,
 *   preferredLang?: string,
 *   mediaObj?: any,
 *   fetchImpl?: typeof fetch
 * }} opts
 */
export async function searchOnlineSubtitlesWithMetadata ({
  title = '',
  episode = null,
  anilistId = null,
  mediaFormat = '',
  preferredLang = '',
  mediaObj = null,
  fetchImpl = onlineSubtitleFetch
} = {}) {
  const cleanTitle = String(title || '').trim()
  const parsedEp = episode != null && String(episode).trim() !== '' && Number.isFinite(Number(episode)) && Number(episode) >= 0
    ? Math.trunc(Number(episode))
    : null
  let resolvedMedia = mediaObj && mediaObj.id ? mediaObj : null
  let resolvedId = Number.isSafeInteger(Number(anilistId)) && Number(anilistId) > 0 ? Number(anilistId) : (resolvedMedia?.id || null)
  let resolvedFormat = String(mediaFormat || resolvedMedia?.format || '').trim()

  if (!resolvedId && cleanTitle.length >= 2) {
    try {
      const alRes = await anilistClient.search({ search: cleanTitle, perPage: 1 })
      const hit = alRes?.data?.Page?.media?.[0]
      if (hit?.id) {
        resolvedMedia = hit
        resolvedId = hit.id
        if (!resolvedFormat && hit.format) resolvedFormat = hit.format
      }
    } catch {}
  }

  let mappings = null
  if (resolvedMedia || resolvedId) {
    try {
      mappings = await getAniMappings(resolvedMedia || { id: resolvedId })
    } catch {}
  }

  const mapped = resolveExternalIdsFromMappings(mappings, parsedEp, resolvedFormat)
  const s = settings.value || {}
  const lang = preferredLang || s.subtitleLanguage || 'eng'

  const res = await searchOnlineSubtitles({
    anilistId: resolvedId,
    title: cleanTitle || resolvedMedia?.title?.romaji || resolvedMedia?.title?.english || '',
    episode: parsedEp,
    preferredLang: lang,
    imdbId: mapped.imdbId,
    tmdbId: mapped.tmdbId,
    isMovie: mapped.isMovie,
    seasonNumber: mapped.seasonNumber,
    episodeNumber: mapped.episodeNumber,
    jimakuApiKey: s.jimakuApiKey || '',
    subdlApiKey: s.subdlApiKey || '',
    fetchImpl
  })

  const isFilm = mapped.isMovie || resolvedFormat.toUpperCase() === 'MOVIE'
  return {
    ...res,
    ...(isFilm && Array.isArray(res?.results) ? { results: res.results.map((item) => ({ ...item, isFilm })) } : {}),
    resolvedAnilistId: resolvedId,
    resolvedTitle: resolvedMedia?.title?.userPreferred || resolvedMedia?.title?.romaji || cleanTitle,
    imdbId: mapped.imdbId
  }
}

/**
 * Download an online subtitle result using Shiro's runtime CORS-safe fetch.
 * @param {any} item
 * @param {{ episode?: number | null, fetchImpl?: typeof fetch }} [opts]
 */
export async function downloadOnlineSubtitleResult (item, { episode = null, fetchImpl = onlineSubtitleFetch } = {}) {
  if (!item?.url) return { ok: false, error: 'Invalid subtitle result' }
  // A pack is numbered as the site it was found on counts, which for a later season may not be how AniList does.
  const dl = await downloadOnlineSubtitle(item.url, { episode: item.episode ?? episode, otherEpisode: episode, season: item.season ?? null, isFilm: item.isFilm === true, fetchImpl })
  if (!dl.ok || !dl.content) return dl
  return {
    ok: true,
    content: dl.content,
    filename: dl.filename || item.name || 'Online.srt'
  }
}
