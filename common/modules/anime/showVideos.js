/**
 * The info page's videos (owner: official streams are "reserved for the anime info page, the same thing with trailers (on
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

/** An opening/ending marker in a music entry's title: "OP", "ED 2", "Opening Theme", "(Ending)". "OP"/"ED" only in capitals ("Ed"). */
const MUSIC_TYPE = /[\s:\-–([]*\b(OP|ED|[Oo]pening|[Ee]nding|OPENING|ENDING)(?:\s+(?:[Tt]heme|[Ss]ong|[Mm]ovie|[Aa]nimation))?(?:\s*(\d{1,2}))?\b[\s)\]]*/

/**
 * A music entry's menu label: its title, led by "OP"/"ED" (and the number) when the title says which it is; the
 * marker is not repeated inside the title.
 * @param {string} title
 */
export function musicVideoLabel (title) {
  const text = String(title || '').trim()
  const m = MUSIC_TYPE.exec(text)
  if (!m) return text || 'Music video'
  const type = `${/^o/i.test(m[1]) ? 'OP' : 'ED'}${m[2] ? ` ${Number(m[2])}` : ''}`
  const rest = (text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length)).replace(/\s+/g, ' ').replace(/^[\s:\-–]+|[\s:\-–]+$/g, '').trim()
  return rest ? `${type} · ${rest}` : type
}

/** @param {any} node */
const startKey = (node) => {
  const d = node?.startDate
  return d?.year ? d.year * 10_000 + (d.month || 0) * 100 + (d.day || 0) : Infinity
}

/**
 * The show's related MUSIC entries (its openings, endings and music videos) as videos (owner: "music is actually on the
 * anime page in the trailers section"). AniList keeps a music entry's video as that entry's own `trailer`, so a related MUSIC entry
 * with a YouTube trailer is one video, in release order; one with no YouTube trailer has nothing to play and is left out. These are
 * videos only: a MUSIC entry is never a release-search target (`episodePickerChoices`, AutoGrab's queue and the searches skip it).
 * @param {any} relations an AniList media's `relations` ({ edges: [{ relationType, node }] })
 * @param {{ titleOf?: (node: any) => string, hideAdult?: boolean, hideHentai?: boolean }} [o]
 * @returns {Array<{ label: string, youtubeId: string, mediaId: number }>}
 */
export function musicVideos (relations, { titleOf, hideAdult = false, hideHentai = false } = {}) {
  const nameOf = titleOf || ((node) => node?.title?.userPreferred || node?.title?.english || node?.title?.romaji || node?.title?.native || '')
  const nodes = []
  for (const edge of Array.isArray(relations?.edges) ? relations.edges : []) {
    const node = edge?.node
    if (!node || node.format !== 'MUSIC' || (node.type && node.type !== 'ANIME')) continue
    if ((hideAdult && node.isAdult) || (hideHentai && node.genres?.includes('Hentai'))) continue
    if (node.trailer?.site !== 'youtube' || !YOUTUBE_ID.test(String(node.trailer.id || ''))) continue
    if (nodes.some((n) => n.id === node.id)) continue
    nodes.push(node)
  }
  return nodes.sort((a, b) => startKey(a) - startKey(b))
    .map((node) => ({ label: musicVideoLabel(nameOf(node)), youtubeId: node.trailer.id, mediaId: node.id }))
}

/**
 * The show's official streams (AniList's STREAMING links), one per site, web links only: what the release list names when no
 * download of an episode exists (coordinator 2026-11-10: 10 of 30 sampled episodes with no release exist only as official streams).
 * @param {any} media an AniList media (`externalLinks`)
 * @returns {Array<{ site: string, url: string }>}
 */
export function officialStreams (media) {
  /** @type {Array<{ site: string, url: string }>} */
  const out = []
  for (const link of Array.isArray(media?.externalLinks) ? media.externalLinks : []) {
    const url = String(link?.url || '')
    const site = String(link?.site || '').trim()
    if (link?.type !== 'STREAMING' || !/^https?:\/\//i.test(url) || !site) continue
    if (out.some((s) => s.site.toLowerCase() === site.toLowerCase())) continue
    out.push({ site, url })
  }
  return out
}

/**
 * Every video the info page can switch between, in order: AniList's trailer, MAL's trailers (one entry per video, a video AniList
 * already gave is not repeated), AnimeThemes embeddable openings & endings, the related MUSIC entries' videos (`musicVideos`),
 * then the official streams: a YouTube or AnimeThemes video plays in the page, any other opens in the browser.
 * @param {any} media an AniList media (`trailer`, `externalLinks`, `relations`)
 * @param {Array<{ id: string, title: string }>} [malTrailers]
 * @param {Parameters<typeof musicVideos>[1]} [musicOptions]
 * @param {Array<any>} [animeThemes]
 * @returns {Array<{ key: string, label: string, fullLabel?: string, youtubeId?: string, videoUrl?: string, url?: string, mediaId?: number, themeType?: 'OP' | 'ED', sequence?: number, tag?: string, songTitle?: string, artists?: string[], artistText?: string, episodes?: string, resolution?: number | null, nc?: boolean, spoiler?: boolean, pageUrl?: string | null, source: 'anilist' | 'mal' | 'animethemes' | 'music' | 'stream' }>}
 */
export function showVideoSources (media, malTrailers = [], musicOptions = {}, animeThemes = []) {
  /** @type {Array<{ key: string, label: string, fullLabel?: string, youtubeId?: string, videoUrl?: string, url?: string, mediaId?: number, themeType?: 'OP' | 'ED', sequence?: number, tag?: string, songTitle?: string, artists?: string[], artistText?: string, episodes?: string, resolution?: number | null, nc?: boolean, spoiler?: boolean, pageUrl?: string | null, source: 'anilist' | 'mal' | 'animethemes' | 'music' | 'stream' }>} */
  const out = []
  const seen = new Set()
  const add = (entry) => {
    const key = entry.key || entry.youtubeId || entry.videoUrl || entry.url
    if (!key || seen.has(key)) return
    seen.add(key)
    out.push({ ...entry, key })
  }
  const trailer = media?.trailer
  if (trailer?.site === 'youtube' && YOUTUBE_ID.test(String(trailer.id || ''))) add({ label: 'Trailer', youtubeId: trailer.id, source: 'anilist' })
  for (const video of Array.isArray(malTrailers) ? malTrailers : []) {
    if (YOUTUBE_ID.test(String(video?.id || ''))) add({ label: String(video.title || 'Trailer'), youtubeId: video.id, source: 'mal' })
  }
  for (const theme of Array.isArray(animeThemes) ? animeThemes : []) {
    if (!theme?.videoUrl || !/^https?:\/\//i.test(String(theme.videoUrl))) continue
    add({
      key: `at:${theme.videoUrl}`,
      label: theme.shortLabel || theme.tag || 'Theme',
      fullLabel: theme.fullLabel || theme.shortLabel || theme.tag || 'Theme',
      tag: theme.tag || theme.shortLabel || 'Theme',
      videoUrl: theme.videoUrl,
      themeType: theme.type,
      sequence: theme.sequence,
      songTitle: theme.songTitle || '',
      artists: Array.isArray(theme.artists) ? theme.artists : [],
      artistText: theme.artistText || '',
      episodes: theme.episodes || '',
      notes: theme.notes || '',
      resolution: theme.resolution || null,
      nc: Boolean(theme.nc),
      spoiler: Boolean(theme.spoiler),
      nsfw: Boolean(theme.nsfw),
      pageUrl: theme.pageUrl || null,
      source: 'animethemes'
    })
  }
  for (const video of musicVideos(media?.relations, musicOptions)) add({ ...video, source: 'music' })
  for (const link of Array.isArray(media?.externalLinks) ? media.externalLinks : []) {
    if (link?.type !== 'STREAMING' || !/^https?:\/\//i.test(String(link?.url || ''))) continue
    const youtubeId = youtubeIdOf(link.url)
    const site = String(link.site || 'Stream')
    add(youtubeId ? { label: site, youtubeId, source: 'stream' } : { label: site, url: link.url, source: 'stream' })
  }
  return out
}
