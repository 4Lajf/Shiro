/**
 * Pure protocol & CRDT/LWW merge helpers for Shiro's automatic LAN Library Sync (`SHIRO-LIBSYNC-V1`).
 *
 * Syncs ONLY library data between Shiro devices on the same local network:
 * - Offline / local library entries (shows, status, episode count progress, score, repeat, dates, custom lists, notes, deletions, clears, compact display metadata)
 * - Per-episode playback timestamps in seconds/minutes (`animeEpisodeProgress`)
 * - Per-show progress resets (`animeEpisodeProgressResets`)
 * - "My calendar" watch schedules (`watchCalendar`: `{ version: 1, plans, deleted }`, merged per schedule with
 *   last-write-wins core fields, independent per-exception / `nextEpisode` / `group` registers, and delete tombstones)
 *
 * App settings, themes, player configs, folders, and OAuth tokens are NEVER included or accepted.
 *
 * Zero Node/Electron/browser dependencies so it can be shared across Electron main, renderer, and plain-Node selftests.
 */

import { VALID_LIST_STATUSES as VALID_STATUSES } from '../providers/statusMap.js'

export const LAN_SYNC_PORT = 41236
export const LAN_SYNC_MULTICAST = '239.255.77.88'
export const LAN_SYNC_MAGIC = 'SHIRO-LIBSYNC-V1'
export const MAX_UDP_PACKET_BYTES = 1200
export const MAX_SNAPSHOT_BYTES = 4 * 1024 * 1024
export const MAX_PROGRESS_ENTRIES = 5000
export const MAX_PROGRESS_RESETS = 2000
export const MAX_CALENDAR_PLANS = 200
export const MAX_CALENDAR_EXCEPTIONS = 60
export const MAX_CALENDAR_DELETED = 500
export const MAX_LOCAL_NOTES = 2000
export const MAX_LOCAL_NOTE_LENGTH = 2000

export const UNSAFE_KEYS = Object.freeze(new Set(['__proto__', 'constructor', 'prototype']))

/**
 * Strictly verify that an IP address belongs to a private LAN, Tailscale CGNAT, link-local, or loopback network.
 * Public internet addresses are always rejected.
 * @param {unknown} rawIp
 * @returns {boolean}
 */
export function isPrivateLanOrLoopback (rawIp) {
  let ip = String(rawIp || '').trim().toLowerCase()
  if (!ip) return false
  if (ip === '::1') return true
  if (ip.startsWith('::ffff:')) ip = ip.slice(7)
  // IPv6 ULA fc00::/7 or link-local fe80::/10
  if (ip.includes(':')) {
    return ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')
  }
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (!m) return false
  const [a, b, c, d] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]
  if (a > 255 || b > 255 || c > 255 || d > 255) return false
  if (a === 10 || a === 127) return true
  if (a === 192 && b === 168) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 169 && b === 254) return true
  return false
}

/**
 * Strip IPv4-mapped IPv6 prefix (`::ffff:192.168.1.5` -> `192.168.1.5`).
 * @param {unknown} rawIp
 * @returns {string}
 */
export function normalizePeerIp (rawIp) {
  const s = String(rawIp || '').trim()
  if (s.toLowerCase().startsWith('::ffff:')) return s.slice(7)
  return s
}

/**
 * Sanitize a single per-episode playback progress entry (seconds/minutes position).
 * @param {any} raw
 */
export function sanitizeProgressEntry (raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 300) : ''
  const mNum = Number(raw.mediaId)
  const mediaId = Number.isSafeInteger(mNum) && mNum > 0 ? mNum : null
  const epNum = raw.episode != null && raw.episode !== '' ? Number(raw.episode) : null
  const episode = epNum != null && Number.isFinite(epNum) && epNum >= 0 ? epNum : null
  const currentTime = Number(raw.currentTime)
  const safeduration = Number(raw.safeduration ?? raw.duration)
  const maxMs = Date.now()
  const updatedAt = Math.min(maxMs, Math.max(0, Math.floor(Number(raw.updatedAt) || 0)))
  if ((!name && (mediaId == null || episode == null)) || !Number.isFinite(currentTime) || currentTime < 0 || !Number.isFinite(safeduration) || safeduration <= 0 || updatedAt <= 0) {
    return null
  }
  return {
    name,
    mediaId,
    episode,
    currentTime: Math.min(currentTime, safeduration),
    safeduration,
    updatedAt,
    ...(raw.estimatedDuration === true ? { estimatedDuration: true } : {})
  }
}

export function progressKey (entry) {
  if (entry?.mediaId != null && entry?.episode != null) return `id:${entry.mediaId}:${entry.episode}`
  return entry?.name ? `name:${entry.name}` : ''
}

function sanitizeFuzzy (d) {
  if (!d || typeof d !== 'object') return null
  const year = Number.isFinite(Number(d.year)) ? Math.max(0, Math.floor(Number(d.year))) : 0
  if (!year) return null
  const month = Number.isFinite(Number(d.month)) ? Math.max(0, Math.floor(Number(d.month))) : 0
  const day = Number.isFinite(Number(d.day)) ? Math.max(0, Math.floor(Number(d.day))) : 0
  return { year, month, day }
}

function sanitizeMeta (raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const str = (v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
  const safeUrl = (u) => {
    const s = str(u, 400)
    return s && /^https?:\/\//i.test(s) ? s : null
  }
  const out = {}
  const idMal = Number(raw.idMal)
  if (Number.isSafeInteger(idMal) && idMal > 0) out.idMal = idMal
  if (raw.title && typeof raw.title === 'object') {
    const title = {
      ...(str(raw.title.userPreferred) ? { userPreferred: str(raw.title.userPreferred) } : {}),
      ...(str(raw.title.romaji) ? { romaji: str(raw.title.romaji) } : {}),
      ...(str(raw.title.english) ? { english: str(raw.title.english) } : {}),
      ...(str(raw.title.native) ? { native: str(raw.title.native) } : {})
    }
    if (Object.keys(title).length) out.title = title
  }
  if (raw.coverImage && typeof raw.coverImage === 'object') {
    const coverImage = {
      ...(safeUrl(raw.coverImage.extraLarge) ? { extraLarge: safeUrl(raw.coverImage.extraLarge) } : {}),
      ...(safeUrl(raw.coverImage.medium) ? { medium: safeUrl(raw.coverImage.medium) } : {}),
      ...(str(raw.coverImage.color, 24) ? { color: str(raw.coverImage.color, 24) } : {})
    }
    if (Object.keys(coverImage).length) out.coverImage = coverImage
  }
  const eps = Number(raw.episodes)
  if (Number.isSafeInteger(eps) && eps > 0) out.episodes = eps
  const dur = Number(raw.duration)
  if (Number.isSafeInteger(dur) && dur > 0) out.duration = dur
  const format = str(raw.format, 32)
  if (format) out.format = format
  const status = str(raw.status, 32)
  if (status) out.status = status
  return Object.keys(out).length ? out : null
}

function sanitizeLocalList (raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  // Unauthenticated LAN sync never honors destructive full-list `clearedAt` wipes (R9),
  // and clamps timestamps to at most +10 minutes of clock skew so forged future timestamps cannot poison LWW registers.
  const maxSec = Math.floor(Date.now() / 1000) + 600
  const clearedAt = 0
  const entries = Object.create(null)
  if (raw.entries && typeof raw.entries === 'object' && !Array.isArray(raw.entries)) {
    for (const [k, v] of Object.entries(raw.entries)) {
      if (UNSAFE_KEYS.has(k) || !v || typeof v !== 'object') continue
      const mediaId = Number(v.mediaId ?? v.id ?? k)
      if (!Number.isSafeInteger(mediaId) || mediaId <= 0) continue
      if (!VALID_STATUSES.has(v.status)) continue
      const updatedAt = Math.min(maxSec, Math.max(0, Math.floor(Number(v.updatedAt) || 0)))
      const progress = Math.max(0, Math.floor(Number(v.progress) || 0))
      const repeat = Math.max(0, Math.floor(Number(v.repeat) || 0))
      const score = Number.isFinite(Number(v.score)) ? Math.max(0, Math.min(10, Number(v.score))) : 0
      const customLists = Array.isArray(v.customLists)
        ? v.customLists.filter((x) => typeof x === 'string' && x.trim()).slice(0, 30).map((x) => x.trim().slice(0, 80))
        : []
      const hasNotes = typeof v.notes === 'string'
      const notes = hasNotes ? v.notes.slice(0, 2000) : undefined
      const notesAt = Math.min(maxSec, Math.max(0, Math.floor(Number(v.notesAt) || 0)))
      const meta = sanitizeMeta(v.meta)
      entries[String(mediaId)] = {
        id: mediaId,
        mediaId,
        status: v.status,
        progress,
        repeat,
        score,
        startedAt: sanitizeFuzzy(v.startedAt),
        completedAt: sanitizeFuzzy(v.completedAt),
        customLists,
        ...(hasNotes ? { notes } : {}),
        ...(notesAt > 0 ? { notesAt } : {}),
        ...(meta ? { meta } : {}),
        updatedAt
      }
    }
  }
  const deleted = Object.create(null)
  const nowSec = Math.floor(Date.now() / 1000)
  if (raw.deleted && typeof raw.deleted === 'object' && !Array.isArray(raw.deleted)) {
    for (const [k, v] of Object.entries(raw.deleted)) {
      if (UNSAFE_KEYS.has(k)) continue
      const mediaId = Number(k)
      // Never accept future-dated delete tombstones over unauthenticated LAN sync so re-adding a show is never suppressed.
      const sec = Math.min(nowSec, Math.max(0, Math.floor(Number(v) || 0)))
      if (Number.isSafeInteger(mediaId) && mediaId > 0 && sec > 0) deleted[String(mediaId)] = sec
    }
  }
  const hasAny = Object.keys(entries).length > 0 || Object.keys(deleted).length > 0
  if (!hasAny) return null
  return { entries: { ...entries }, deleted: { ...deleted }, clearedAt }
}

export function sanitizeProgressResets (raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const maxMs = Date.now()
  const list = []
  for (const [k, v] of Object.entries(raw)) {
    if (UNSAFE_KEYS.has(k)) continue
    const id = Number(k)
    const ts = Math.min(maxMs, Math.max(0, Math.floor(Number(v) || 0)))
    if (Number.isSafeInteger(id) && id > 0 && ts > 0) list.push([String(id), ts])
  }
  list.sort((a, b) => b[1] - a[1])
  return Object.fromEntries(list.slice(0, MAX_PROGRESS_RESETS))
}

export function sanitizeLocalNotes (raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const src = (raw.entries && typeof raw.entries === 'object' && !Array.isArray(raw.entries)) ? raw.entries : raw
  // saveAnimeNote stores updatedAt in Unix seconds; clamp in seconds (+60s clock skew) so a peer
  // cannot inject millisecond-scale timestamps that permanently pin blanked notes over local saves.
  const maxSec = Math.floor(Date.now() / 1000) + 60
  const list = []
  for (const [k, v] of Object.entries(src)) {
    if (UNSAFE_KEYS.has(k) || !v || typeof v !== 'object' || Array.isArray(v)) continue
    const mediaId = Number(k)
    if (!Number.isSafeInteger(mediaId) || mediaId <= 0) continue
    if (typeof v.text !== 'string') continue
    const updatedAt = Math.min(maxSec, Math.max(0, Math.floor(Number(v.updatedAt) || 0)))
    if (updatedAt <= 0) continue
    list.push([String(mediaId), { text: v.text.slice(0, MAX_LOCAL_NOTE_LENGTH), updatedAt }])
  }
  if (!list.length) return null
  list.sort((a, b) => (b[1].updatedAt - a[1].updatedAt) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  return { entries: Object.fromEntries(list.slice(0, MAX_LOCAL_NOTES)) }
}

/**
 * Refuse a single unauthenticated LAN note wave that would blank half or more of a non-trivial notes collection (>= 4 active notes).
 * @param {any} prevRaw
 * @param {any} incomingRaw
 */
export function filterMassClearLocalNotes (prevRaw, incomingRaw) {
  const incoming = sanitizeLocalNotes(incomingRaw)
  if (!incoming) return null
  const prev = sanitizeLocalNotes(prevRaw)
  const prevEntries = prev?.entries || {}
  const activeIds = Object.entries(prevEntries).filter(([, e]) => e && typeof e.text === 'string' && e.text.trim().length > 0)
  if (activeIds.length < 4) return incoming
  const wouldClearCount = activeIds.filter(([id, cur]) => {
    const inc = incoming.entries[id]
    return Boolean(inc && inc.text.trim().length === 0 && inc.updatedAt > cur.updatedAt)
  }).length
  if (wouldClearCount >= Math.max(4, Math.ceil(activeIds.length * 0.5))) {
    const nonEmpty = Object.fromEntries(Object.entries(incoming.entries).filter(([, e]) => e.text.trim().length > 0))
    return Object.keys(nonEmpty).length ? { entries: nonEmpty } : null
  }
  return incoming
}

/**
 * Deterministic LWW merge for Shiro's local in-app anime notes (`shiro-local-anime-notes`).
 * Empty `text: ''` with a newer `updatedAt` acts as a clear tombstone so cleared notes stay cleared across devices.
 * @param {any} prevRaw
 * @param {any} incomingRaw
 * @returns {{ localNotes: ReturnType<typeof sanitizeLocalNotes>, changed: boolean }}
 */
export function mergeLocalNotes (prevRaw, incomingRaw) {
  const prev = sanitizeLocalNotes(prevRaw)
  const incoming = sanitizeLocalNotes(incomingRaw)
  if (!incoming) return { localNotes: prev, changed: false }
  if (!prev) return { localNotes: incoming, changed: true }
  const merged = { ...prev.entries }
  let changed = false
  for (const [id, inc] of Object.entries(incoming.entries)) {
    const cur = merged[id]
    if (!cur) {
      merged[id] = { ...inc }
      changed = true
      continue
    }
    const wins = inc.updatedAt > cur.updatedAt || (
      inc.updatedAt === cur.updatedAt && (
        (inc.text.trim().length > 0 && cur.text.trim().length === 0) ||
        (Boolean(inc.text.trim()) === Boolean(cur.text.trim()) && inc.text > cur.text)
      )
    )
    if (wins && (cur.text !== inc.text || cur.updatedAt !== inc.updatedAt)) {
      merged[id] = { ...inc }
      changed = true
    }
  }
  const clean = sanitizeLocalNotes({ entries: merged })
  return { localNotes: clean, changed }
}

/**
 * Compact delta of changed in-app notes for a single UDP datagram.
 * @param {any} prevRaw
 * @param {any} nextRaw
 */
export function diffLocalNotesSnapshots (prevRaw, nextRaw) {
  const prev = sanitizeLocalNotes(prevRaw)?.entries || {}
  const next = sanitizeLocalNotes(nextRaw)?.entries || {}
  const entries = {}
  for (const [id, entry] of Object.entries(next)) {
    const old = prev[id]
    if (!old || old.text !== entry.text || old.updatedAt !== entry.updatedAt) {
      entries[id] = entry
    }
  }
  return Object.keys(entries).length ? { entries } : null
}

/**
 * Sanitize an incoming or outgoing LAN library sync payload.
 * Explicitly drops any app settings or unexpected fields.
 * @param {any} raw
 */
export function sanitizeLibrarySyncPayload (raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const localList = sanitizeLocalList(raw.localList)
  const progressMap = new Map()
  if (Array.isArray(raw.progress)) {
    for (const item of raw.progress) {
      const clean = sanitizeProgressEntry(item)
      if (!clean) continue
      const key = progressKey(clean)
      if (!key) continue
      const prev = progressMap.get(key)
      if (!prev || clean.updatedAt > prev.updatedAt) progressMap.set(key, clean)
    }
  }
  const progress = [...progressMap.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_PROGRESS_ENTRIES)
  const progressResets = sanitizeProgressResets(raw.progressResets)
  const watchCalendar = sanitizeWatchCalendar(raw.watchCalendar, { clampFuture: true })
  const localNotes = sanitizeLocalNotes(raw.localNotes)
  return {
    localList,
    progress,
    progressResets,
    watchCalendar,
    localNotes
  }
}

export function emptyLibrarySyncSnapshot () {
  return {
    localList: null,
    progress: [],
    progressResets: {},
    watchCalendar: null,
    localNotes: null
  }
}

/**
 * Refuse a single unauthenticated LAN tombstone wave that would delete half or more of a non-trivial library (>= 4 shows).
 * Used both in main-process LAN sync service and renderer `applyIncomingLanPayload` (R9).
 * @param {any} prev
 * @param {any} incoming
 */
export function filterMassDeleteLocalList (prev, incoming) {
  if (!incoming || typeof incoming !== 'object') return incoming
  const prevEntries = prev?.entries && typeof prev.entries === 'object' ? prev.entries : {}
  const prevEntryCount = Object.keys(prevEntries).length
  if (prevEntryCount < 4 || !incoming.deleted || typeof incoming.deleted !== 'object') return incoming
  const prevDeleted = prev?.deleted && typeof prev.deleted === 'object' ? prev.deleted : {}
  const wouldRemoveCount = Object.entries(incoming.deleted).filter(([id, ts]) => {
    if (UNSAFE_KEYS.has(id)) return false
    const numTs = Number(ts) || 0
    if (numTs <= (Number(prevDeleted[id]) || 0)) return false
    const cur = prevEntries[id]
    return Boolean(cur && numTs >= (Number(cur.updatedAt) || 0))
  }).length
  if (wouldRemoveCount >= Math.max(4, Math.ceil(prevEntryCount * 0.5))) {
    const hasEntries = incoming.entries && typeof incoming.entries === 'object' && Object.keys(incoming.entries).length > 0
    return hasEntries ? { ...incoming, deleted: {} } : null
  }
  return incoming
}

/** More progress resets than this within a day are no viewer starting rewatches. */
const MAX_RESETS_PER_DAY = 15
const RESET_WAVE_MS = 24 * 60 * 60_000

/**
 * Refuse an unauthenticated LAN progress-reset wave that would wipe resume positions across many shows at once: more than
 * `MAX_RESETS_PER_DAY` made within one day. Resets add up over the years and a device that joins late gets them all at once, so how
 * many are new here says nothing; when they were made does. The ones outside a wave are taken.
 * @param {Record<string, number> | null | undefined} incomingResets
 * @param {Record<string, number> | null | undefined} [prevResets]
 */
export function filterMassProgressResets (incomingResets, prevResets = {}) {
  if (!incomingResets || typeof incomingResets !== 'object') return {}
  const fresh = []
  for (const [id, ts] of Object.entries(incomingResets)) {
    if (UNSAFE_KEYS.has(id)) continue
    const n = Number(ts) || 0
    if (n > (Number(prevResets?.[id]) || 0)) fresh.push([id, n])
  }
  fresh.sort((a, b) => a[1] - b[1])
  const wave = new Set()
  for (let i = 0; i + MAX_RESETS_PER_DAY < fresh.length; i++) {
    if (fresh[i + MAX_RESETS_PER_DAY][1] - fresh[i][1] > RESET_WAVE_MS) continue
    for (let j = i; j <= i + MAX_RESETS_PER_DAY; j++) wave.add(fresh[j][0])
  }
  return Object.fromEntries(fresh.filter(([id]) => !wave.has(id)))
}

function mergeLocalLists (prev, incoming) {
  if (!incoming) return { localList: prev || null, changed: false, guardedIncoming: null }
  const guardedIncoming = filterMassDeleteLocalList(prev, incoming)
  if (!guardedIncoming) return { localList: prev || null, changed: false, guardedIncoming: null }
  if (!prev) return { localList: guardedIncoming, changed: true, guardedIncoming }
  let changed = false
  const clearedAt = Math.max(Number(prev.clearedAt) || 0, Number(guardedIncoming.clearedAt) || 0)
  if (clearedAt !== (Number(prev.clearedAt) || 0)) changed = true

  const deleted = Object.create(null)
  for (const [id, ts] of Object.entries(prev.deleted || {})) {
    if (!UNSAFE_KEYS.has(id) && ts > clearedAt) deleted[id] = ts
    else if (ts <= clearedAt) changed = true
  }
  for (const [id, ts] of Object.entries(guardedIncoming.deleted || {})) {
    if (UNSAFE_KEYS.has(id) || ts <= clearedAt) continue
    if (ts > (deleted[id] || 0)) {
      deleted[id] = ts
      changed = true
    }
  }

  const entries = Object.create(null)
  for (const [id, e] of Object.entries(prev.entries || {})) {
    if (UNSAFE_KEYS.has(id)) continue
    const eAt = Number(e.updatedAt) || 0
    if (clearedAt > 0 && eAt <= clearedAt) { changed = true; continue }
    if ((deleted[id] || 0) >= eAt && (deleted[id] || 0) > 0) { changed = true; continue }
    entries[id] = { ...e }
  }
  for (const [id, raw] of Object.entries(guardedIncoming.entries || {})) {
    if (UNSAFE_KEYS.has(id)) continue
    const rAt = Number(raw.updatedAt) || 0
    if (clearedAt > 0 && rAt <= clearedAt) continue
    if ((deleted[id] || 0) >= rAt && (deleted[id] || 0) > 0) continue
    const cur = entries[id]
    if (!cur) {
      entries[id] = { ...raw }
      delete deleted[id]
      changed = true
      continue
    }
    const curAt = Number(cur.updatedAt) || 0
    const next = rAt > curAt ? { ...raw } : { ...cur }
    const other = rAt > curAt ? cur : raw
    if (rAt > curAt) {
      delete deleted[id]
      changed = true
    }
    const nextNotesAt = Number(next.notesAt) || (typeof next.notes === 'string' ? (Number(next.updatedAt) || 0) : 0)
    const otherNotesAt = Number(other.notesAt) || (typeof other.notes === 'string' ? (Number(other.updatedAt) || 0) : 0)
    if (typeof other.notes === 'string' && otherNotesAt > nextNotesAt) {
      if (next.notes !== other.notes || next.notesAt !== otherNotesAt) {
        next.notes = other.notes
        next.notesAt = otherNotesAt
        changed = true
      }
    }
    if (!next.meta && other.meta) {
      next.meta = other.meta
      changed = true
    }
    entries[id] = next
  }

  const nextList = (Object.keys(entries).length || Object.keys(deleted).length || clearedAt > 0)
    ? { entries: { ...entries }, deleted: { ...deleted }, clearedAt }
    : null
  return { localList: nextList, changed, guardedIncoming }
}

/**
 * Deterministically merge two sanitized library sync snapshots using last-write-wins timestamps.
 * @param {ReturnType<typeof emptyLibrarySyncSnapshot>} base
 * @param {any} rawIncoming
 */
export function mergeLibrarySyncPayloads (base, rawIncoming) {
  const safeBase = sanitizeLibrarySyncPayload(base) || emptyLibrarySyncSnapshot()
  const incoming = sanitizeLibrarySyncPayload(rawIncoming)
  if (!incoming) return { snapshot: safeBase, changed: false, guardedIncoming: null }

  let changed = false

  // 1. Merge progressResets (guarded against bulk unauthenticated reset waves)
  const resets = { ...(safeBase.progressResets || {}) }
  const guardedResets = filterMassProgressResets(incoming.progressResets, resets)
  for (const [id, ts] of Object.entries(guardedResets)) {
    if (ts > (resets[id] || 0)) {
      resets[id] = ts
      changed = true
    }
  }

  // 2. Merge localList
  const listRes = mergeLocalLists(safeBase.localList, incoming.localList)
  if (listRes.changed) changed = true

  // 3. Merge per-episode progress (respecting progressResets)
  const progMap = new Map()
  for (const entry of safeBase.progress || []) {
    const resetAt = entry.mediaId != null ? (resets[String(entry.mediaId)] || 0) : 0
    if (resetAt && entry.updatedAt <= resetAt) {
      changed = true
      continue
    }
    const k = progressKey(entry)
    if (k) progMap.set(k, entry)
  }
  for (const entry of incoming.progress || []) {
    const resetAt = entry.mediaId != null ? (resets[String(entry.mediaId)] || 0) : 0
    if (resetAt && entry.updatedAt <= resetAt) continue
    const k = progressKey(entry)
    if (!k) continue
    const cur = progMap.get(k)
    if (!cur || entry.updatedAt > cur.updatedAt) {
      if (!cur || Math.abs(cur.currentTime - entry.currentTime) >= 0.5 || cur.safeduration !== entry.safeduration || cur.updatedAt !== entry.updatedAt) {
        progMap.set(k, entry)
        changed = true
      }
    }
  }
  const progress = [...progMap.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_PROGRESS_ENTRIES)

  const trimmedResets = Object.fromEntries(
    Object.entries(resets).sort((a, b) => b[1] - a[1]).slice(0, MAX_PROGRESS_RESETS)
  )

  // 4. Merge "My calendar" watch schedules (refuse unauthenticated single-wave mass deletes)
  const guardedCal = filterMassDeleteWatchCalendar(safeBase.watchCalendar, incoming.watchCalendar)
  const calRes = mergeWatchCalendars(safeBase.watchCalendar, guardedCal)
  if (calRes.changed) changed = true

  // 5. Merge Shiro in-app anime notes (refuse unauthenticated single-wave mass clears)
  const guardedNotes = filterMassClearLocalNotes(safeBase.localNotes, incoming.localNotes)
  const notesRes = mergeLocalNotes(safeBase.localNotes, guardedNotes)
  if (notesRes.changed) changed = true

  return {
    snapshot: {
      localList: listRes.localList,
      progress,
      progressResets: trimmedResets,
      watchCalendar: calRes.watchCalendar,
      localNotes: notesRes.localNotes
    },
    guardedIncoming: {
      localList: listRes.guardedIncoming,
      progress: incoming.progress,
      progressResets: guardedResets,
      watchCalendar: guardedCal,
      localNotes: guardedNotes
    },
    changed
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// "My calendar" watch schedules (`watchCalendar`)
// ---------------------------------------------------------------------------------------------------------------------

/** Permanent schedule id: `${owner}:${mediaId}` as first created (the owner part never changes on a rebind). */
const CAL_ID_RX = /^(?:ani:\d+|mal:\d+|local):(\d+)$/
const CAL_OWNER_RX = /^(?:ani:\d+|mal:\d+|local)$/
const CAL_DATE_RX = /^(\d{4})-(\d{2})-(\d{2})$/
const CAL_EX_KEY_RX = /^(add:)?(\d{4}-\d{2}-\d{2})$/
const CAL_TIME_RX = /^([01]\d|2[0-3]):([0-5]\d)$/
const CAL_ACTIONS = new Set(['skip', 'move', 'add', 'partial', 'done', 'cleared'])

/** Key-sorted JSON, so equal values always compare equal. */
function stableStringify (value) {
  if (value === undefined) return 'undefined'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`
}

function calDate (v) {
  const m = CAL_DATE_RX.exec(typeof v === 'string' ? v : '')
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const t = new Date(Date.UTC(y, mo - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? v : null
}
const calTs = (v, maxTs = 0) => {
  const n = Math.floor(Number(v))
  if (!Number.isSafeInteger(n) || n <= 0) return 0
  return maxTs > 0 ? Math.min(maxTs, n) : n
}
const calEp = (v) => {
  const n = Number(v)
  return Number.isSafeInteger(n) && n >= 1 && n <= 100000 ? n : null
}
const calSpan = (v) => {
  if (v === null) return null
  const n = Math.floor(Number(v))
  return Number.isFinite(n) ? Math.max(1, Math.min(12, n)) : 1
}

function sanitizeCalendarException (raw, maxTs = 0) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const action = typeof raw.action === 'string' ? raw.action : ''
  const updatedAt = calTs(raw.updatedAt, maxTs)
  if (!CAL_ACTIONS.has(action) || !updatedAt) return null
  const out = { action }
  const toDate = calDate(raw.toDate)
  if (toDate) out.toDate = toDate
  if (raw.toTime === null) out.toTime = null
  else if (typeof raw.toTime === 'string' && CAL_TIME_RX.test(raw.toTime)) out.toTime = raw.toTime
  if (raw.episodes === null) out.episodes = null
  else if (raw.episodes != null && Number.isFinite(Number(raw.episodes))) out.episodes = calSpan(raw.episodes)
  const epStart = calEp(raw.epStart)
  const epEnd = calEp(raw.epEnd)
  if (epStart != null && epEnd != null && epEnd >= epStart) {
    out.epStart = epStart
    out.epEnd = epEnd
  }
  out.updatedAt = updatedAt
  return out
}

/** Keep at most `MAX_CALENDAR_EXCEPTIONS`, newest effective day first, then key (deterministic on every device). */
function pruneCalendarExceptions (map) {
  const list = Object.entries(map)
  if (list.length <= MAX_CALENDAR_EXCEPTIONS) return map
  const dayOf = ([key, ex]) => ex.toDate || key.replace(/^add:/, '')
  list.sort((a, b) => {
    const da = dayOf(a)
    const db = dayOf(b)
    if (da !== db) return da < db ? 1 : -1
    return a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0
  })
  return Object.fromEntries(list.slice(0, MAX_CALENDAR_EXCEPTIONS))
}

/**
 * Sanitize one watch schedule. Null when a required core field is missing or wrong, including the permanent id
 * (`ani:<n>:<mediaId>`, `mal:<n>:<mediaId>` or `local:<mediaId>`, whose trailing number must be the show; its owner part
 * may differ from `owner` after a signed-out schedule moved to an account).
 * @param {any} raw
 */
export function sanitizeWatchPlan (raw, { clampFuture = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const maxTs = clampFuture ? (Date.now() + 60_000) : 0
  const id = typeof raw.id === 'string' ? raw.id : ''
  const idMatch = CAL_ID_RX.exec(id)
  if (!idMatch) return null
  const mediaId = Number(idMatch[1])
  if (!Number.isSafeInteger(mediaId) || mediaId <= 0 || Number(raw.mediaId) !== mediaId) return null
  const owner = typeof raw.owner === 'string' ? raw.owner : ''
  if (!CAL_OWNER_RX.test(owner)) return null
  const kind = raw.kind === 'weekly' || raw.kind === 'once' ? raw.kind : null
  if (!kind) return null
  const progressMode = raw.progressMode === 'list' || raw.progressMode === 'plan' ? raw.progressMode : null
  if (!progressMode) return null
  const startDate = calDate(raw.startDate)
  const createdAt = calTs(raw.createdAt, maxTs)
  const updatedAt = calTs(raw.updatedAt, maxTs)
  if (!startDate || !createdAt || !updatedAt) return null
  let time = null
  if (raw.time != null) {
    if (typeof raw.time !== 'string' || !CAL_TIME_RX.test(raw.time)) return null
    time = raw.time
  }
  const out = { id, mediaId, owner, kind }
  if (kind === 'weekly') {
    const days = Array.isArray(raw.weekdays) ? [...new Set(raw.weekdays.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b) : []
    if (!days.length) return null
    out.weekdays = days
  } else {
    const date = calDate(raw.date)
    if (!date) return null
    out.date = date
  }
  out.time = time
  out.episodesPerSession = calSpan(raw.episodesPerSession)
  out.progressMode = progressMode
  if (typeof raw.group === 'boolean') {
    out.group = raw.group
    out.groupUpdatedAt = calTs(raw.groupUpdatedAt, maxTs)
  }
  if (typeof raw.shared === 'boolean') {
    out.shared = raw.shared
    out.sharedUpdatedAt = calTs(raw.sharedUpdatedAt, maxTs)
  }
  if (progressMode === 'plan') {
    const next = calEp(raw.nextEpisode)
    if (next != null) {
      out.nextEpisode = next
      out.nextEpisodeUpdatedAt = calTs(raw.nextEpisodeUpdatedAt, maxTs)
    }
  }
  out.startDate = startDate
  const exceptions = {}
  if (raw.exceptions && typeof raw.exceptions === 'object' && !Array.isArray(raw.exceptions)) {
    for (const [key, ex] of Object.entries(raw.exceptions)) {
      if (UNSAFE_KEYS.has(key)) continue
      const km = CAL_EX_KEY_RX.exec(key)
      if (!km || !calDate(km[2])) continue
      const clean = sanitizeCalendarException(ex, maxTs)
      if (clean) exceptions[key] = clean
    }
  }
  out.exceptions = pruneCalendarExceptions(exceptions)
  if ('meta' in raw) out.meta = sanitizeMeta(raw.meta)
  out.createdAt = createdAt
  out.updatedAt = updatedAt
  return out
}

/**
 * Sanitize a whole `watchCalendar` (`{ version: 1, plans, deleted }`). Null when it holds nothing; kept (with no plans)
 * whenever it carries tombstones, so a delete-only delta still travels.
 * @param {any} raw
 * @param {{ clampFuture?: boolean }} [opts]
 */
export function sanitizeWatchCalendar (raw, { clampFuture = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const maxTs = clampFuture ? (Date.now() + 60_000) : 0
  const deletedList = []
  if (raw.deleted && typeof raw.deleted === 'object' && !Array.isArray(raw.deleted)) {
    for (const [id, ts] of Object.entries(raw.deleted)) {
      if (UNSAFE_KEYS.has(id) || !CAL_ID_RX.test(id)) continue
      const t = calTs(ts, maxTs)
      if (t) deletedList.push([id, t])
    }
  }
  deletedList.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  const deleted = Object.fromEntries(deletedList.slice(0, MAX_CALENDAR_DELETED))
  const byId = new Map()
  const rawPlans = Array.isArray(raw.plans) ? raw.plans : (raw.plans && typeof raw.plans === 'object' ? Object.values(raw.plans) : [])
  for (const item of rawPlans) {
    const plan = sanitizeWatchPlan(item, { clampFuture })
    if (!plan) continue
    if ((deleted[plan.id] || 0) >= plan.updatedAt) continue
    const prev = byId.get(plan.id)
    if (!prev || plan.updatedAt > prev.updatedAt) byId.set(plan.id, plan)
  }
  const planList = [...byId.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, MAX_CALENDAR_PLANS)
  if (!planList.length && !Object.keys(deleted).length) return null
  return { version: 1, plans: Object.fromEntries(planList.map((p) => [p.id, p])), deleted }
}

const CORE_FIELDS = ['id', 'mediaId', 'owner', 'kind', 'weekdays', 'date', 'time', 'episodesPerSession', 'progressMode', 'startDate', 'updatedAt']
const coreOf = (plan) => Object.fromEntries(CORE_FIELDS.filter((k) => plan[k] !== undefined).map((k) => [k, plan[k]]))

/** The newer of two values of one register (`[value, ts]`), ties broken by content so every device agrees. */
function pickRegister (a, b) {
  if (!a) return b
  if (!b) return a
  if (a.ts !== b.ts) return a.ts > b.ts ? a : b
  return stableStringify(a.value) >= stableStringify(b.value) ? a : b
}

/** Merge two live copies of one schedule. */
function mergeWatchPlanPair (a, b) {
  const coreWinner = a.updatedAt !== b.updatedAt
    ? (a.updatedAt > b.updatedAt ? a : b)
    : (stableStringify(coreOf(a)) >= stableStringify(coreOf(b)) ? a : b)
  const loser = coreWinner === a ? b : a
  const winningCreatedAt = Math.max(a.createdAt, b.createdAt)
  const out = { ...coreOf(coreWinner) }
  if (out.kind === 'weekly') delete out.date
  else delete out.weekdays

  const group = pickRegister(
    typeof a.group === 'boolean' && a.groupUpdatedAt >= winningCreatedAt ? { value: a.group, ts: a.groupUpdatedAt } : null,
    typeof b.group === 'boolean' && b.groupUpdatedAt >= winningCreatedAt ? { value: b.group, ts: b.groupUpdatedAt } : null
  )
  if (group) {
    out.group = group.value
    out.groupUpdatedAt = group.ts
  }
  const shared = pickRegister(
    typeof a.shared === 'boolean' && a.sharedUpdatedAt >= winningCreatedAt ? { value: a.shared, ts: a.sharedUpdatedAt } : null,
    typeof b.shared === 'boolean' && b.sharedUpdatedAt >= winningCreatedAt ? { value: b.shared, ts: b.sharedUpdatedAt } : null
  )
  if (shared) {
    out.shared = shared.value
    out.sharedUpdatedAt = shared.ts
  }
  if (out.progressMode === 'plan') {
    const next = pickRegister(
      a.nextEpisode != null && a.nextEpisodeUpdatedAt >= winningCreatedAt ? { value: a.nextEpisode, ts: a.nextEpisodeUpdatedAt } : null,
      b.nextEpisode != null && b.nextEpisodeUpdatedAt >= winningCreatedAt ? { value: b.nextEpisode, ts: b.nextEpisodeUpdatedAt } : null
    )
    if (next) {
      out.nextEpisode = next.value
      out.nextEpisodeUpdatedAt = next.ts
    }
  }

  const exceptions = {}
  for (const key of new Set([...Object.keys(a.exceptions || {}), ...Object.keys(b.exceptions || {})])) {
    const ea = a.exceptions?.[key]
    const eb = b.exceptions?.[key]
    const win = pickRegister(ea ? { value: ea, ts: ea.updatedAt } : null, eb ? { value: eb, ts: eb.updatedAt } : null)
    if (win && win.ts >= winningCreatedAt) exceptions[key] = win.value
  }
  out.exceptions = pruneCalendarExceptions(exceptions)
  const meta = coreWinner.meta || loser.meta || null
  if (meta || 'meta' in a || 'meta' in b) out.meta = meta
  out.createdAt = winningCreatedAt
  out.updatedAt = coreWinner.updatedAt
  return out
}

/**
 * Refuse a single unauthenticated LAN tombstone wave that would delete half or more of a non-trivial watch calendar (>= 4 schedules).
 * @param {any} prevRaw
 * @param {any} incomingRaw
 */
export function filterMassDeleteWatchCalendar (prevRaw, incomingRaw) {
  const incoming = sanitizeWatchCalendar(incomingRaw)
  if (!incoming) return null
  const prev = sanitizeWatchCalendar(prevRaw)
  const prevPlans = prev?.plans || {}
  const prevPlanCount = Object.keys(prevPlans).length
  if (prevPlanCount < 4 || !incoming.deleted || !Object.keys(incoming.deleted).length) return incoming
  const prevDeleted = prev?.deleted || {}
  const wouldRemoveCount = Object.entries(incoming.deleted).filter(([id, ts]) => {
    if (UNSAFE_KEYS.has(id)) return false
    const numTs = Number(ts) || 0
    if (numTs <= (Number(prevDeleted[id]) || 0)) return false
    const cur = prevPlans[id]
    return Boolean(cur && numTs >= (Number(cur.updatedAt) || 0))
  }).length
  if (wouldRemoveCount >= Math.max(4, Math.ceil(prevPlanCount * 0.5))) {
    const hasPlans = incoming.plans && Object.keys(incoming.plans).length > 0
    return hasPlans ? { ...incoming, deleted: {} } : null
  }
  return incoming
}

/**
 * Merge two `watchCalendar` snapshots: per-schedule core last-write-wins (`updatedAt`), independent registers per
 * exception, `nextEpisode` and `group`. A tombstone removes a schedule only when it is at least as new as that schedule's
 * own `updatedAt`; a schedule newer than its tombstone clears it (and drops exceptions no newer than it).
 * @param {any} prevRaw
 * @param {any} incomingRaw
 * @returns {{ watchCalendar: ReturnType<typeof sanitizeWatchCalendar>, changed: boolean }}
 */
export function mergeWatchCalendars (prevRaw, incomingRaw) {
  const prev = sanitizeWatchCalendar(prevRaw)
  const incoming = sanitizeWatchCalendar(incomingRaw)
  if (!incoming) return { watchCalendar: prev, changed: false }
  const base = prev || { version: 1, plans: {}, deleted: {} }

  const deleted = { ...base.deleted }
  for (const [id, ts] of Object.entries(incoming.deleted)) {
    if (ts > (deleted[id] || 0)) deleted[id] = ts
  }
  const plans = {}
  for (const id of new Set([...Object.keys(base.plans), ...Object.keys(incoming.plans)])) {
    const del = deleted[id] || 0
    const p = base.plans[id] && base.plans[id].updatedAt > del ? base.plans[id] : null
    const i = incoming.plans[id] && incoming.plans[id].updatedAt > del ? incoming.plans[id] : null
    let plan = p && i ? mergeWatchPlanPair(p, i) : (p || i)
    if (!plan) continue
    if (del > 0) {
      delete deleted[id]
      const kept = Object.fromEntries(Object.entries(plan.exceptions || {}).filter(([, ex]) => ex.updatedAt > del))
      plan = { ...plan, exceptions: kept }
    }
    plans[id] = plan
  }
  const merged = sanitizeWatchCalendar({ plans, deleted })
  return { watchCalendar: merged, changed: !prev ? Boolean(merged) : stableStringify(merged) !== stableStringify(prev) }
}

const CONFLICT_CORE_FIELDS = ['kind', 'weekdays', 'date', 'time', 'episodesPerSession', 'progressMode']
export const conflictCoreSig = (plan) => stableStringify(Object.fromEntries(CONFLICT_CORE_FIELDS.filter((k) => plan?.[k] !== undefined).map((k) => [k, plan[k]])))

/**
 * Detect genuine concurrent offline conflicts between a local calendar snapshot and an incoming remote snapshot:
 * - When `dirtyMap` (local unsynced edits/deletes keyed by planId with `{ kind, baseUpdatedAt, updatedAt }`) is provided,
 *   ONLY plans that actually have an unsynced local core edit or deletion AND a newer diverged remote edit/deletion since
 *   `baseUpdatedAt` are flagged, preventing false conflicts on normal sequential online edits or deletions.
 * - When `dirtyMap` is omitted (stateless pure mode), compares `updatedAt > createdAt` directly.
 * Never flags identical edits, exception-only progress marks, or fresh arrivals.
 * @param {any} prevRaw
 * @param {any} incomingRaw
 * @param {number} [now]
 * @param {Record<string, { kind: 'edit' | 'delete', baseUpdatedAt?: number, updatedAt?: number }> | null} [dirtyMap]
 * @returns {Array<{ planId: string, mediaId: number, kind: 'edit' | 'delete', local: any | null, remote: any | null, winner: 'local' | 'remote', detectedAt: number }>}
 */
export function detectWatchCalendarConflicts (prevRaw, incomingRaw, now = Date.now(), dirtyMap = null) {
  const prev = sanitizeWatchCalendar(prevRaw)
  const incoming = sanitizeWatchCalendar(incomingRaw)
  if (!prev || !incoming) return []
  const useDirtyTracking = dirtyMap != null && typeof dirtyMap === 'object'
  const conflicts = []
  for (const id of new Set([...Object.keys(prev.plans), ...Object.keys(incoming.plans)])) {
    const localPlan = prev.plans[id] || null
    const remotePlan = incoming.plans[id] || null
    const localDel = prev.deleted[id] || 0
    const remoteDel = incoming.deleted[id] || 0
    const dirty = useDirtyTracking ? dirtyMap[id] : null
    if (useDirtyTracking && !dirty) continue
    const baseUpdatedAt = useDirtyTracking ? (Number(dirty?.baseUpdatedAt) || 0) : 0
    if (localPlan && remotePlan) {
      const localEdited = useDirtyTracking
        ? dirty.kind === 'edit'
        : localPlan.updatedAt > localPlan.createdAt
      const remoteEdited = useDirtyTracking
        ? remotePlan.updatedAt > Math.max(remotePlan.createdAt, baseUpdatedAt)
        : remotePlan.updatedAt > remotePlan.createdAt
      if (localEdited && remoteEdited && localPlan.updatedAt !== remotePlan.updatedAt && conflictCoreSig(localPlan) !== conflictCoreSig(remotePlan)) {
        conflicts.push({
          planId: id,
          mediaId: localPlan.mediaId,
          kind: 'edit',
          local: localPlan,
          remote: remotePlan,
          winner: remotePlan.updatedAt > localPlan.updatedAt ? 'remote' : 'local',
          detectedAt: now
        })
      }
    } else if (localPlan && !remotePlan && remoteDel > 0) {
      const isConflict = useDirtyTracking
        ? (dirty.kind === 'edit' && remoteDel > baseUpdatedAt)
        : localPlan.updatedAt > localPlan.createdAt
      if (isConflict) {
        conflicts.push({
          planId: id,
          mediaId: localPlan.mediaId,
          kind: 'delete',
          local: localPlan,
          remote: null,
          winner: remoteDel >= localPlan.updatedAt ? 'remote' : 'local',
          detectedAt: now
        })
      }
    } else if (!localPlan && remotePlan && localDel > 0) {
      const isConflict = useDirtyTracking
        ? (dirty.kind === 'delete' && remotePlan.updatedAt > Math.max(remotePlan.createdAt, baseUpdatedAt))
        : remotePlan.updatedAt > remotePlan.createdAt
      if (isConflict) {
        conflicts.push({
          planId: id,
          mediaId: remotePlan.mediaId,
          kind: 'delete',
          local: null,
          remote: remotePlan,
          winner: remotePlan.updatedAt > localDel ? 'remote' : 'local',
          detectedAt: now
        })
      }
    }
  }
  return conflicts
}

/**
 * The part of `next` that `prev` lacks, small enough for one LAN datagram: changed tombstones, and for each changed
 * schedule its core fields with only the exceptions that changed (`meta` left out when unchanged). Null when nothing
 * changed.
 * @param {any} prevRaw
 * @param {any} nextRaw
 */
export function diffWatchCalendarSnapshots (prevRaw, nextRaw) {
  const prev = sanitizeWatchCalendar(prevRaw) || { version: 1, plans: {}, deleted: {} }
  const next = sanitizeWatchCalendar(nextRaw)
  if (!next) return null
  const deleted = {}
  for (const [id, ts] of Object.entries(next.deleted)) {
    if (prev.deleted[id] !== ts) deleted[id] = ts
  }
  const plans = {}
  for (const [id, plan] of Object.entries(next.plans)) {
    const old = prev.plans[id]
    if (old && stableStringify(old) === stableStringify(plan)) continue
    const compact = { ...plan }
    if (old) {
      if (stableStringify(old.meta ?? null) === stableStringify(plan.meta ?? null)) delete compact.meta
      compact.exceptions = Object.fromEntries(Object.entries(plan.exceptions || {})
        .filter(([key, ex]) => stableStringify(old.exceptions?.[key]) !== stableStringify(ex)))
    }
    plans[id] = compact
  }
  if (!Object.keys(plans).length && !Object.keys(deleted).length) return null
  return { version: 1, plans, deleted }
}

/**
 * Parse and validate an incoming UDP LAN sync datagram.
 * @param {string | Uint8Array} raw
 */
export function parseLanSyncPacket (raw) {
  try {
    const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw)
    if (!text || text.length > 8192) return null
    const obj = JSON.parse(text)
    if (!obj || typeof obj !== 'object' || obj.magic !== LAN_SYNC_MAGIC) return null
    const type = obj.type
    if (type !== 'hello' && type !== 'announce' && type !== 'delta' && type !== 'changed') return null
    const deviceId = typeof obj.deviceId === 'string' ? obj.deviceId.trim().slice(0, 80) : ''
    if (!deviceId) return null
    const packetId = typeof obj.packetId === 'string' ? obj.packetId.trim().slice(0, 64) : ''
    const deviceName = typeof obj.deviceName === 'string' ? obj.deviceName.trim().slice(0, 80) : 'Shiro Device'
    const rawKind = typeof obj.deviceKind === 'string' ? obj.deviceKind.trim().toLowerCase() : 'desktop'
    const deviceKind = rawKind === 'tv' || rawKind === 'mobile' || rawKind === 'desktop' ? rawKind : 'desktop'
    const syncPort = Number(obj.syncPort)
    const validPort = Number.isInteger(syncPort) && syncPort >= 1 && syncPort <= 65535 ? syncPort : 0
    const revision = Math.max(0, Math.floor(Number(obj.revision) || 0))
    const prevRevision = Math.max(0, Math.floor(Number(obj.prevRevision) || 0))
    const delta = type === 'delta' ? sanitizeLibrarySyncPayload(obj.delta) : null
    return {
      magic: LAN_SYNC_MAGIC,
      type,
      packetId,
      deviceId,
      deviceName,
      deviceKind,
      syncPort: validPort,
      revision,
      ...(prevRevision > 0 ? { prevRevision } : {}),
      ...(delta ? { delta } : {})
    }
  } catch {
    return null
  }
}
