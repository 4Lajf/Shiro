/**
 * The info page's videos (owner 2026-11-03: official streams are "reserved for the anime info page, the same thing with trailers (on
 * anilist the trailer can be like the entire thing itself like in case of music videos) - combine them with trailers from MAL and let
 * users switch between them"): AniList's trailer, MyAnimeList's promotional videos (read from MAL itself, not Jikan), and AniList's
 * STREAMING links. Pure: the page fetch is the main process's (`common:malTrailers`, one read per opened info page).
 */

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/

/** @param {string} text */
const decodeEntities = (text) => String(text || '')
  .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
  .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
  .replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

/**
 * MyAnimeList's trailers from its `/anime/{id}/_/video` page: the "Trailers" block's YouTube videos, as MAL orders them, `{ id, title }`.
 * Episode videos and music videos elsewhere on the page are left out.
 * @param {unknown} html
 * @returns {Array<{ id: string, title: string }>}
 */
export function parseMalTrailers (html) {
  const text = String(html || '')
  const start = text.indexOf('video-block promotional-video')
  if (start < 0) return []
  const next = text.indexOf('class="video-block', start + 1)
  const block = text.slice(start, next > 0 ? next : undefined)
  /** @type {Array<{ id: string, title: string }>} */
  const out = []
  const unit = /href="https?:\/\/www\.youtube(?:-nocookie)?\.com\/embed\/([A-Za-z0-9_-]{11})[^"]*"[\s\S]*?<span class="title">([^<]*)<\/span>/g
  for (const m of block.matchAll(unit)) {
    if (out.some((video) => video.id === m[1])) continue
    out.push({ id: m[1], title: decodeEntities(m[2]).trim() || 'Trailer' })
  }
  return out
}

/** A link's YouTube video id, or null. @param {unknown} url */
export function youtubeIdOf (url) {
  try {
    const u = new URL(String(url || ''))
    const host = u.hostname.replace(/^www\./, '').replace(/^m\./, '')
    const id = host === 'youtu.be' ? u.pathname.slice(1).split('/')[0]
      : /(^|\.)youtube(-nocookie)?\.com$/.test(host) ? (u.searchParams.get('v') || /^\/(?:embed|shorts|live)\/([^/?#]+)/.exec(u.pathname)?.[1] || '')
        : ''
    return YOUTUBE_ID.test(id) ? id : null
  } catch {
    return null
  }
}

/**
 * Every video the info page can switch between, in order: AniList's trailer, MAL's trailers (one entry per video, a video AniList
 * already gave is not repeated), then the official streams: a YouTube stream plays in the page, any other opens in the browser.
 * @param {any} media an AniList media (`trailer`, `externalLinks`)
 * @param {Array<{ id: string, title: string }>} [malTrailers]
 * @returns {Array<{ key: string, label: string, youtubeId?: string, url?: string, source: 'anilist' | 'mal' | 'stream' }>}
 */
export function showVideoSources (media, malTrailers = []) {
  /** @type {Array<{ key: string, label: string, youtubeId?: string, url?: string, source: 'anilist' | 'mal' | 'stream' }>} */
  const out = []
  const seen = new Set()
  const add = (entry) => {
    const key = entry.youtubeId || entry.url
    if (!key || seen.has(key)) return
    seen.add(key)
    out.push({ ...entry, key })
  }
  const trailer = media?.trailer
  if (trailer?.site === 'youtube' && YOUTUBE_ID.test(String(trailer.id || ''))) add({ label: 'Trailer', youtubeId: trailer.id, source: 'anilist' })
  for (const video of Array.isArray(malTrailers) ? malTrailers : []) {
    if (YOUTUBE_ID.test(String(video?.id || ''))) add({ label: String(video.title || 'Trailer'), youtubeId: video.id, source: 'mal' })
  }
  for (const link of Array.isArray(media?.externalLinks) ? media.externalLinks : []) {
    if (link?.type !== 'STREAMING' || !/^https?:\/\//i.test(String(link?.url || ''))) continue
    const youtubeId = youtubeIdOf(link.url)
    const site = String(link.site || 'Stream')
    add(youtubeId ? { label: site, youtubeId, source: 'stream' } : { label: site, url: link.url, source: 'stream' })
  }
  return out
}
