/**
 * Pure formatting and browser helpers for the standalone release index web UI.
 * Kept separate from common/modules/util.js so the web bundle stays tiny (no desktop player / WASM graph).
 */

const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB']

/** @param {number | null | undefined} bytes */
export function formatBytes (bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return '–'
  let v = n
  let i = 0
  while (v >= 1024 && i < UNITS.length - 1) { v /= 1024; i++ }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(v >= 10 ? 1 : 2)} ${UNITS[i]}`
}

/** @param {Date | string | number | null | undefined} value */
export function timeAgo (value) {
  const d = value instanceof Date ? value : new Date(value ?? NaN)
  const t = d.getTime()
  if (!Number.isFinite(t)) return '–'
  const diff = Math.max(0, Math.floor((Date.now() - t) / 1000))
  if (diff < 60) return 'just now'
  const mins = Math.floor(diff / 60)
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d ago`
  const months = Math.floor(days / 30)
  if (months < 12) return `${months}mo ago`
  const years = Math.floor(days / 365)
  return `${years}y ago`
}

/** @param {Date | string | number | null | undefined} value */
export function formatDateTime (value) {
  const d = value instanceof Date ? value : new Date(value ?? NaN)
  if (!Number.isFinite(d.getTime())) return '–'
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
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
 * Parse a direct AniList ID or AniList URL from the search box.
 * Returns the numeric AniList ID or null for normal title search text.
 * @param {string} raw
 * @returns {number | null}
 */
export function parseDirectAnilistId (raw) {
  const s = String(raw || '').trim()
  if (!s) return null
  if (/^\d{1,8}$/.test(s)) {
    const id = Number(s)
    return Number.isSafeInteger(id) && id > 0 ? id : null
  }
  const m = /anilist\.co\/anime\/(\d+)/i.exec(s)
  if (m) {
    const id = Number(m[1])
    return Number.isSafeInteger(id) && id > 0 ? id : null
  }
  return null
}

/** @param {string | null | undefined} status */
export function formatShowStatus (status) {
  switch (String(status || '').toUpperCase()) {
    case 'RELEASING': return 'Airing'
    case 'FINISHED': return 'Finished'
    case 'NOT_YET_RELEASED': return 'Upcoming'
    case 'CANCELLED': return 'Cancelled'
    case 'HIATUS': return 'Hiatus'
    default: return ''
  }
}

/** @param {string | null | undefined} format */
export function formatShowType (format) {
  switch (String(format || '').toUpperCase()) {
    case 'TV': return 'TV'
    case 'TV_SHORT': return 'TV Short'
    case 'MOVIE': return 'Movie'
    case 'SPECIAL': return 'Special'
    case 'OVA': return 'OVA'
    case 'ONA': return 'ONA'
    case 'MUSIC': return 'Music'
    default: return format || ''
  }
}
