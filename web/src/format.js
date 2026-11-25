/**
 * Pure formatting and browser helpers for the standalone Anime Release Index web UI.
 * Kept separate from common/modules/util.js so the web bundle stays tiny (no desktop player / WASM graph).
 */

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']
const NYAA_TRACKER = 'http://nyaa.tracker.wf:7777/announce'

/** @param {number | null | undefined} bytes */
export function formatBytes (bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return '–'
  let v = n
  let i = 0
  while (v >= 1024 && i < UNITS.length - 1) { v /= 1024; i++ }
  const text = v >= 100 || i === 0 ? String(Math.round(v)) : v.toFixed(1).replace(/\.0$/, '')
  return `${text} ${UNITS[i]}`
}

/** Readable relative age for release rows ("2 years ago", "11 months ago", "6 days ago"). @param {Date | string | number | null | undefined} value */
export function timeAgo (value) {
  const d = value instanceof Date ? value : new Date(value ?? NaN)
  const t = d.getTime()
  if (!Number.isFinite(t)) return '–'
  const diff = Math.max(0, Math.floor((Date.now() - t) / 1000))
  if (diff < 60) return 'just now'
  const mins = Math.floor(diff / 60)
  if (mins < 60) return `${mins} ${mins === 1 ? 'min' : 'mins'} ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} ${days === 1 ? 'day' : 'days'} ago`
  if (days < 365) {
    const months = Math.max(1, Math.round(days / 30.4))
    return `${months} ${months === 1 ? 'month' : 'months'} ago`
  }
  const years = Math.max(1, Math.round(days / 365))
  return `${years} ${years === 1 ? 'year' : 'years'} ago`
}

/** Compact age for tight recent-arrival rows ("2h", "5d", "3mo"). @param {Date | string | number | null | undefined} value */
export function shortAge (value) {
  const d = value instanceof Date ? value : new Date(value ?? NaN)
  const t = d.getTime()
  if (!Number.isFinite(t)) return ''
  const diff = Math.max(0, Math.floor((Date.now() - t) / 1000))
  if (diff < 60) return 'now'
  const mins = Math.floor(diff / 60)
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d`
  if (days < 365) return `${Math.max(1, Math.round(days / 30.4))}mo`
  return `${Math.max(1, Math.round(days / 365))}y`
}

/** @param {Date | string | number | null | undefined} value */
export function formatDateTime (value) {
  const d = value instanceof Date ? value : new Date(value ?? NaN)
  if (!Number.isFinite(d.getTime())) return '–'
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Short human date for raw table ("Apr 26, 2024"). @param {Date | string | number | null | undefined} value */
export function formatShortDate (value) {
  const d = value instanceof Date ? value : new Date(value ?? NaN)
  if (!Number.isFinite(d.getTime())) return '–'
  try {
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  } catch {
    return formatDateTime(d).slice(0, 10)
  }
}

/** Build a magnet URI for a public torrent row, or '' if unavailable. @param {any} row */
export function magnetUriOf (row) {
  if (!row || row.kind === 'nzb' || row.privateTracker) return ''
  const hash = String(row.hash || row.infoHash || '').trim()
  if (!/^[0-9a-f]{40}$/i.test(hash)) return ''
  return `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(row.title || '')}&tr=${encodeURIComponent(NYAA_TRACKER)}`
}

/** Direct .torrent URL for a public torrent row, or '' if unavailable. @param {any} row */
export function torrentUrlOf (row) {
  if (!row || row.kind === 'nzb' || row.privateTracker) return ''
  const link = String(row.link || '').trim()
  return /^https?:\/\//i.test(link) ? link : ''
}

/** @returns {boolean} */
export function isMac () {
  try {
    return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '')
  } catch {
    return false
  }
}

/** @param {string} text @returns {Promise<boolean>} */
export async function copyToClipboard (text) {
  const value = String(text || '')
  if (!value) return false
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      return true
    }
  } catch {}
  try {
    const el = document.createElement('textarea')
    el.value = value
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.opacity = '0'
    document.body.appendChild(el)
    el.select()
    const ok = document.execCommand('copy')
    el.remove()
    return ok
  } catch {
    return false
  }
}

/**
 * Parse a direct AniList link or explicit `#id` / `anilist:id` from the search box.
 * Bare numbers like "86" stay normal title searches so anime titled with numbers remain searchable.
 * @param {string} raw
 * @returns {number | null}
 */
export function parseDirectAnilistId (raw) {
  const s = String(raw || '').trim()
  if (!s) return null
  const urlMatch = /anilist\.co\/anime\/(\d+)/i.exec(s)
  if (urlMatch) {
    const id = Number(urlMatch[1])
    return Number.isSafeInteger(id) && id > 0 ? id : null
  }
  const explicitMatch = /^(?:#|anilist:)(\d{1,8})$/i.exec(s)
  if (explicitMatch) {
    const id = Number(explicitMatch[1])
    return Number.isSafeInteger(id) && id > 0 ? id : null
  }
  return null
}

/** @param {string | null | undefined} status */
export function formatShowStatus (status) {
  switch (String(status || '').toUpperCase()) {
    case 'RELEASING': return 'Airing'
    case 'FINISHED': return 'finished'
    case 'NOT_YET_RELEASED': return 'upcoming'
    case 'CANCELLED': return 'cancelled'
    case 'HIATUS': return 'on hiatus'
    default: return ''
  }
}

/** @param {string | null | undefined} format */
export function formatShowType (format) {
  switch (String(format || '').toUpperCase()) {
    case 'TV': return 'TV'
    case 'TV_SHORT': return 'TV short'
    case 'MOVIE': return 'Movie'
    case 'SPECIAL': return 'Special'
    case 'OVA': return 'OVA'
    case 'ONA': return 'ONA'
    case 'MUSIC': return 'Music'
    default: return format || ''
  }
}

/** Extract release group tag like "[Erai-raws] ..." for recent arrival rows. @param {string | null | undefined} name */
export function extractGroupFromName (name) {
  const m = /^\[([^\]]+)\]/.exec(String(name || '').trim())
  return m ? m[1] : ''
}

/** Normalize raw engine label strings into user-facing release chip labels. @param {string | null | undefined} text */
export function mapLabelText (text) {
  const s = String(text || '').trim()
  if (s === 'Best') return 'Best match'
  if (s === 'Too big to auto-download') return 'Larger than preferred'
  if (s === 'Curated Best') return 'Curated best'
  if (s === 'Curated Alternative' || s === 'Curated Alt') return 'Curated alt'
  if (s === 're-encode') return 'Re-encode'
  return s
}
