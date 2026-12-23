/**
 * Pure formatting and grouping helpers for RemoteDownloadsDrawer & offline cache.
 * Strips release-group/codec/CRC filename bloat, keeps shortened `Ep N` labels always
 * visible, and groups multi-episode shows cleanly so 4, 20, 50, or 100+ saved episodes
 * remain fast, scannable, and reachable without vertical overflow.
 */

const VIDEO_EXT_RX = /\.(mkv|mp4|avi|mov|wmv|flv|webm|m4v|mpeg|mpg|ts)$/i
const LEADING_TAG_RX = /^(?:\s*(?:\[[^\]]+\]|\([^)]+\))\s*)+/
const BRACKET_TAG_RX = /\s*\[[^\]]*\]\s*/g
const PAREN_META_RX = /\s*\((?:[^)]*\b(?:2160p|1080p|720p|480p|4k|web-?dl|webrip|bdrip|bluray|blu-ray|hevc|avc|x264|x265|h\.?264|h\.?265|aac|flac|opus|multisub|dual[- ]?audio|10bit|8bit|cr|nf|amzn|hidive|b-global|bilibili|uncensored|repack)\b[^)]*|\d{3,4}x\d{3,4})\)\s*/gi
const TRAILING_TECH_RX = /\s+\b(?:2160p|1080p|720p|480p|web-?dl|webrip|bdrip|bluray|blu-ray|hevc|x264|x265|h\.?264|h\.?265|10bit|aac\d*(?:\.\d)?|flac|multisub|dual[- ]?audio)\b.*$/i
const TRAILING_EP_DASH_RX = /\s+[-–]\s*(\d{1,4})(?:v\d+)?(?:\s*\([^)]*\))?\s*$/
const TRAILING_EP_WORD_RX = /\s+(?:s\d{1,2}\s*e(\d{1,4})|episodes?\s*(\d{1,4})|ep\.?\s*(\d{1,4})|e(\d{2,4}))(?:\b.*)?$/i
const STORED_TITLE_EP_SUFFIX_RX = /\s*[·\-]\s*(?:episode|ep\.?)\s*\d+(?:\s*[-–~]\s*\d+)?\s*$/i

/**
 * Try extracting a positive episode number from a raw release filename.
 * @param {string} raw
 * @returns {number | null}
 */
export function extractEpisodeFromName (raw) {
  const s = String(raw || '')
    .replace(VIDEO_EXT_RX, '')
    .replace(LEADING_TAG_RX, '')
    .replace(BRACKET_TAG_RX, ' ')
    .replace(PAREN_META_RX, ' ')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!s) return null

  const dash = s.match(TRAILING_EP_DASH_RX)
  if (dash?.[1]) {
    const n = Number(dash[1])
    if (Number.isFinite(n) && n >= 0) return n
  }
  const word = s.match(TRAILING_EP_WORD_RX)
  const wordNum = word?.[1] || word?.[2] || word?.[3] || word?.[4]
  if (wordNum) {
    const n = Number(wordNum)
    if (Number.isFinite(n) && n >= 0) return n
  }
  // Dot-separated scene naming like "Cowboy.Bebop.S01E01.1080p.BluRay"
  const scene = s.match(/\bS\d{1,2}E(\d{1,4})\b/i)
  if (scene?.[1]) {
    const n = Number(scene[1])
    if (Number.isFinite(n) && n >= 0) return n
  }
  return null
}

/**
 * Strip release group, resolution, codec, CRC hash, file extension, and trailing episode number
 * from a raw torrent/file name so UI rows and confirmation dialogs read cleanly.
 * @param {string} rawName
 * @returns {string}
 */
export function cleanReleaseTitle (rawName) {
  let s = String(rawName || '').trim()
  if (!s) return ''
  s = s.replace(VIDEO_EXT_RX, '')
  s = s.replace(LEADING_TAG_RX, '')
  s = s.replace(BRACKET_TAG_RX, ' ')
  s = s.replace(PAREN_META_RX, ' ')
  // Convert dots used as word separators (when there are no spaces) or underscores.
  if (!/\s/.test(s) && s.includes('.')) s = s.replace(/\./g, ' ')
  s = s.replace(/_/g, ' ')
  s = s.replace(TRAILING_TECH_RX, '')
  s = s.replace(TRAILING_EP_WORD_RX, '')
  s = s.replace(TRAILING_EP_DASH_RX, '')
  s = s.replace(/\s*[-–·:]\s*$/, '').replace(/\s+/g, ' ').trim()
  return s
}

/**
 * Build the short episode token (`Ep 1`, `Ep 1-12`, or `''`).
 * @param {any} item
 * @returns {string}
 */
export function formatRemoteEpisodeLabel (item) {
  if (!item || typeof item !== 'object') return ''
  const spanFirst = Number(item.span?.first)
  const spanLast = Number(item.span?.last)
  if (Number.isFinite(spanFirst) && Number.isFinite(spanLast) && spanLast > spanFirst) {
    return `Ep ${spanFirst}-${spanLast}`
  }
  if (item.episode != null && item.episode !== '' && Number.isFinite(Number(item.episode))) {
    return `Ep ${Number(item.episode)}`
  }
  const parsed = extractEpisodeFromName(item.name)
  if (parsed != null) return `Ep ${parsed}`
  return ''
}

/**
 * Resolve clean display parts `{ title, epLabel, fullLabel }` for a remote saved episode,
 * active remote download, or offline transfer item.
 * @param {any} item
 * @param {Record<string | number, any> | null} [mediaById]
 * @returns {{ title: string, epLabel: string, fullLabel: string }}
 */
export function formatRemoteItem (item, mediaById = null) {
  const epLabel = formatRemoteEpisodeLabel(item)
  const id = item?.anilistId != null ? Number(item.anilistId) : null
  const cached = id && mediaById ? (mediaById[id] || mediaById[String(id)] || null) : null
  let title = String(
    cached?.title?.userPreferred ||
    cached?.title?.english ||
    cached?.title?.romaji ||
    ''
  ).trim()

  if (!title && typeof item?.title === 'string' && item.title.trim()) {
    title = item.title.trim().replace(STORED_TITLE_EP_SUFFIX_RX, '').trim()
  }
  if (!title && typeof item?.name === 'string' && item.name.trim()) {
    title = cleanReleaseTitle(item.name)
  }
  if (!title && epLabel) {
    return { title: epLabel, epLabel: '', fullLabel: epLabel }
  }
  if (!title) {
    return { title: 'Episode', epLabel: '', fullLabel: 'Episode' }
  }
  const fullLabel = epLabel ? `${title} · ${epLabel}` : title
  return { title, epLabel, fullLabel }
}

/**
 * Group and filter remote library episodes by show for scalable rendering (4 to 100+ episodes).
 * Single-episode shows stay 1-tap rows; multi-episode shows group under one compact collapsible row
 * with episodes ordered ascending by episode number.
 *
 * @param {Array<any>} episodes
 * @param {Record<string | number, any> | null} [mediaById]
 * @param {{ query?: string }} [opts]
 * @returns {Array<{
 *   key: string,
 *   title: string,
 *   anilistId: number | null,
 *   latestMtime: number,
 *   episodes: Array<{ ep: any, title: string, epLabel: string, fullLabel: string }>
 * }>}
 */
export function groupRemoteEpisodes (episodes = [], mediaById = null, { query = '' } = {}) {
  const q = String(query || '').trim().toLowerCase()
  /** @type {Map<string, { key: string, title: string, anilistId: number | null, latestMtime: number, episodes: Array<{ ep: any, title: string, epLabel: string, fullLabel: string }> }>} */
  const groups = new Map()

  for (const ep of episodes || []) {
    if (!ep) continue
    const formatted = formatRemoteItem(ep, mediaById)
    if (q) {
      const hay = `${formatted.title} ${formatted.epLabel} ${ep.name || ''}`.toLowerCase()
      if (!hay.includes(q)) continue
    }
    const id = Number(ep.anilistId)
    const hasId = Number.isSafeInteger(id) && id > 0
    const key = hasId ? `id:${id}` : `t:${formatted.title.toLowerCase()}`
    const mtime = Number(ep.mtime) || 0
    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        title: formatted.title,
        anilistId: hasId ? id : null,
        latestMtime: mtime,
        episodes: []
      }
      groups.set(key, group)
    } else if (mtime > group.latestMtime) {
      group.latestMtime = mtime
    }
    group.episodes.push({ ep, ...formatted })
  }

  const result = [...groups.values()]
  for (const group of result) {
    group.episodes.sort((a, b) => {
      const ea = Number(a.ep?.episode)
      const eb = Number(b.ep?.episode)
      const aOk = Number.isFinite(ea)
      const bOk = Number.isFinite(eb)
      if (aOk && bOk && ea !== eb) return ea - eb
      return (Number(b.ep?.mtime) || 0) - (Number(a.ep?.mtime) || 0)
    })
  }
  result.sort((a, b) => b.latestMtime - a.latestMtime || a.title.localeCompare(b.title))
  return result
}
