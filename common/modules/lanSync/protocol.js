/**
 * Pure protocol & CRDT/LWW merge helpers for Shiru's automatic LAN Library Sync (`SHIRU-LIBSYNC-V1`).
 *
 * Syncs ONLY library data between Shiru devices on the same local network:
 * - Offline / local library entries (shows, status, episode count progress, score, repeat, dates, custom lists, notes, deletions, clears, compact display metadata)
 * - Per-episode playback timestamps in seconds/minutes (`animeEpisodeProgress`)
 * - Per-show progress resets (`animeEpisodeProgressResets`)
 *
 * App settings, themes, player configs, folders, and OAuth tokens are NEVER included or accepted.
 *
 * Zero Node/Electron/browser dependencies so it can be shared across Electron main, renderer, and plain-Node selftests.
 */

export const LAN_SYNC_PORT = 41236
export const LAN_SYNC_MULTICAST = '239.255.77.88'
export const LAN_SYNC_MAGIC = 'SHIRU-LIBSYNC-V1'
export const MAX_UDP_PACKET_BYTES = 1200
export const MAX_SNAPSHOT_BYTES = 4 * 1024 * 1024
export const MAX_PROGRESS_ENTRIES = 5000
export const MAX_PROGRESS_RESETS = 2000

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const VALID_STATUSES = new Set(['CURRENT', 'REPEATING', 'COMPLETED', 'PAUSED', 'DROPPED', 'PLANNING'])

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
  const updatedAt = Math.max(0, Math.floor(Number(raw.updatedAt) || 0))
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
  const clearedAt = Math.max(0, Math.floor(Number(raw.clearedAt) || 0))
  const entries = Object.create(null)
  if (raw.entries && typeof raw.entries === 'object' && !Array.isArray(raw.entries)) {
    for (const [k, v] of Object.entries(raw.entries)) {
      if (UNSAFE_KEYS.has(k) || !v || typeof v !== 'object') continue
      const mediaId = Number(v.mediaId ?? v.id ?? k)
      if (!Number.isSafeInteger(mediaId) || mediaId <= 0) continue
      if (!VALID_STATUSES.has(v.status)) continue
      const updatedAt = Math.max(0, Math.floor(Number(v.updatedAt) || 0))
      const progress = Math.max(0, Math.floor(Number(v.progress) || 0))
      const repeat = Math.max(0, Math.floor(Number(v.repeat) || 0))
      const score = Number.isFinite(Number(v.score)) ? Math.max(0, Math.min(10, Number(v.score))) : 0
      const customLists = Array.isArray(v.customLists)
        ? v.customLists.filter((x) => typeof x === 'string' && x.trim()).slice(0, 30).map((x) => x.trim().slice(0, 80))
        : []
      const hasNotes = typeof v.notes === 'string'
      const notes = hasNotes ? v.notes.slice(0, 2000) : undefined
      const notesAt = Math.max(0, Math.floor(Number(v.notesAt) || 0))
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
  if (raw.deleted && typeof raw.deleted === 'object' && !Array.isArray(raw.deleted)) {
    for (const [k, v] of Object.entries(raw.deleted)) {
      if (UNSAFE_KEYS.has(k)) continue
      const mediaId = Number(k)
      const sec = Math.max(0, Math.floor(Number(v) || 0))
      if (Number.isSafeInteger(mediaId) && mediaId > 0 && sec > 0) deleted[String(mediaId)] = sec
    }
  }
  const hasAny = Object.keys(entries).length > 0 || Object.keys(deleted).length > 0 || clearedAt > 0
  if (!hasAny) return null
  return { entries: { ...entries }, deleted: { ...deleted }, clearedAt }
}

function sanitizeProgressResets (raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const list = []
  for (const [k, v] of Object.entries(raw)) {
    if (UNSAFE_KEYS.has(k)) continue
    const id = Number(k)
    const ts = Math.max(0, Math.floor(Number(v) || 0))
    if (Number.isSafeInteger(id) && id > 0 && ts > 0) list.push([String(id), ts])
  }
  list.sort((a, b) => b[1] - a[1])
  return Object.fromEntries(list.slice(0, MAX_PROGRESS_RESETS))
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
  return {
    localList,
    progress,
    progressResets
  }
}

export function emptyLibrarySyncSnapshot () {
  return {
    localList: null,
    progress: [],
    progressResets: {}
  }
}

function mergeLocalLists (prev, incoming) {
  if (!incoming) return { localList: prev || null, changed: false }
  if (!prev) return { localList: incoming, changed: true }
  let changed = false
  const clearedAt = Math.max(Number(prev.clearedAt) || 0, Number(incoming.clearedAt) || 0)
  if (clearedAt !== (Number(prev.clearedAt) || 0)) changed = true

  const deleted = Object.create(null)
  for (const [id, ts] of Object.entries(prev.deleted || {})) {
    if (!UNSAFE_KEYS.has(id) && ts > clearedAt) deleted[id] = ts
    else if (ts <= clearedAt) changed = true
  }
  for (const [id, ts] of Object.entries(incoming.deleted || {})) {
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
  for (const [id, raw] of Object.entries(incoming.entries || {})) {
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
  return { localList: nextList, changed }
}

/**
 * Deterministically merge two sanitized library sync snapshots using last-write-wins timestamps.
 * @param {ReturnType<typeof emptyLibrarySyncSnapshot>} base
 * @param {any} rawIncoming
 */
export function mergeLibrarySyncPayloads (base, rawIncoming) {
  const safeBase = sanitizeLibrarySyncPayload(base) || emptyLibrarySyncSnapshot()
  const incoming = sanitizeLibrarySyncPayload(rawIncoming)
  if (!incoming) return { snapshot: safeBase, changed: false }

  let changed = false

  // 1. Merge progressResets
  const resets = { ...(safeBase.progressResets || {}) }
  for (const [id, ts] of Object.entries(incoming.progressResets || {})) {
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

  return {
    snapshot: {
      localList: listRes.localList,
      progress,
      progressResets: trimmedResets
    },
    changed
  }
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
    const deviceName = typeof obj.deviceName === 'string' ? obj.deviceName.trim().slice(0, 80) : 'Shiru Device'
    const rawKind = typeof obj.deviceKind === 'string' ? obj.deviceKind.trim().toLowerCase() : 'desktop'
    const deviceKind = rawKind === 'tv' || rawKind === 'mobile' || rawKind === 'desktop' ? rawKind : 'desktop'
    const syncPort = Number(obj.syncPort)
    const validPort = Number.isInteger(syncPort) && syncPort >= 1 && syncPort <= 65535 ? syncPort : 0
    const revision = Math.max(0, Math.floor(Number(obj.revision) || 0))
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
      ...(delta ? { delta } : {})
    }
  } catch {
    return null
  }
}
