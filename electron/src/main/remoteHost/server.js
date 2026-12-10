/**
 * Embedded Remote Companion HTTP server for Shiru PC (runs inside Electron's main process).
 *
 * Implements the shared `/remote/v1/...` protocol so an Android TV (or phone) running Shiru can:
 * - Discover & pair with this PC (one-time 6-digit pairing code or Bearer token)
 * - Send downloads to this PC's Shiru download engine (`POST /remote/v1/downloads`)
 * - Browse saved library episodes & active downloads (`GET /remote/v1/library`)
 * - Stream saved episodes back over LAN or Tailscale with full HTTP Range seeking (`GET /remote/v1/stream/{id}`)
 * - Fetch sidecar subtitles (`.ass`, `.ssa`, `.srt`, `.vtt`) beside a saved episode (`GET /remote/v1/stream/{id}/subtitles/{index}`)
 *
 * Security invariants:
 * - Zero unauthenticated access to library files, streams, or downloads (only `/remote/v1/info` and `/remote/v1/pair` are unauthenticated).
 * - Constant-time token & pairing-code verification; pairing is single-use, 5-minute TTL, rate-limited per IP.
 * - Filesystem paths are NEVER exposed in JSON responses and NEVER accepted from HTTP requests; files are addressed only by opaque IDs from the synced library snapshot.
 */
import http from 'node:http'
import fs from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import os from 'node:os'
import { detectNetworkAddresses, sanitizePort, sanitizeExposeMode, buildServerUrls } from '../localIndex/network.js'
import { createLanDiscoveryResponder } from './discovery.js'
import { detectLanMacAddress } from './wol.js'
import { detectFfmpegPath, streamTranscodedEpisode, killAllTranscodes } from './transcode.js'
import { renderRemoteWebUiHtml } from './webUi.js'
import { validateExtensionFetchUrl } from '../extensionFetch.js'

const PROTOCOL_VERSION = 1
const MAX_JSON_BODY_BYTES = 8 * 1024 * 1024
const MAX_SIDECAR_SUB_BYTES = 25 * 1024 * 1024
const PAIR_FAIL_WINDOW_MS = 5 * 60_000
const PAIR_MAX_FAILS = 5

const MIME_BY_EXT = Object.freeze({
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.ts': 'video/mp2t',
  '.m2ts': 'video/mp2t',
  '.wmv': 'video/x-ms-wmv',
  '.flv': 'video/x-flv'
})

const SUB_EXTS = new Set(['.ass', '.ssa', '.srt', '.vtt'])

/** @param {string} filename */
export function videoMimeType (filename) {
  return MIME_BY_EXT[path.extname(String(filename || '')).toLowerCase()] || 'application/octet-stream'
}

/** Generate a strong URL-safe Bearer token. */
export function generateRemoteToken () {
  return `shiru-${crypto.randomBytes(18).toString('base64url')}`
}

/**
 * Constant-time UTF-8 string comparison. Empty strings never match.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function constantTimeEqual (a, b) {
  const sA = String(a || '')
  const sB = String(b || '')
  if (!sA || !sB) return false
  const bufA = Buffer.from(sA, 'utf8')
  const bufB = Buffer.from(sB, 'utf8')
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

/** Stable opaque episode ID derived from a file path (never leaks the path itself). */
export function episodeIdForPath (filePath) {
  return crypto.createHash('sha256').update(String(filePath || '')).digest('hex').slice(0, 24)
}

/**
 * Find sibling sidecar subtitle files next to a video file on disk.
 * @param {string} videoPath
 * @returns {Promise<Array<{ index: number, name: string, ext: string, path: string, size: number }>>}
 */
export async function listSiblingSubtitles (videoPath) {
  const dir = path.dirname(videoPath)
  const extVideo = path.extname(videoPath)
  const stem = path.basename(videoPath, extVideo).toLowerCase()
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const found = []
  for (const ent of entries) {
    if (!ent.isFile()) continue
    const ext = path.extname(ent.name).toLowerCase()
    if (!SUB_EXTS.has(ext)) continue
    const subStem = path.basename(ent.name, ext).toLowerCase()
    if (subStem === stem || subStem.startsWith(stem + '.') || subStem.startsWith(stem + ' ') || subStem.startsWith(stem + '_')) {
      try {
        const subPath = path.join(dir, ent.name)
        const info = await stat(subPath)
        if (!info.isFile() || info.size > MAX_SIDECAR_SUB_BYTES) continue
        found.push({ name: ent.name, ext: ext.slice(1), path: subPath, size: info.size })
      } catch {}
    }
  }
  found.sort((a, b) => a.name.localeCompare(b.name))
  return found.map((s, index) => ({ index, ...s }))
}

/**
 * Validate and sanitize an incoming `POST /remote/v1/downloads` JSON payload.
 * @param {any} raw
 */
export function sanitizeDownloadRequest (raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'JSON object body required' }
  }
  const anilistId = Number(raw.anilistId)
  const hasMediaId = Number.isSafeInteger(anilistId) && anilistId > 0
  const episodeNum = raw.episode != null && raw.episode !== '' ? Number(raw.episode) : null
  const hasEpisode = episodeNum != null && Number.isInteger(episodeNum) && episodeNum >= 0 && episodeNum <= 100000

  const magnet = typeof raw.magnet === 'string' && /^magnet:\?xt=urn:btih:/i.test(raw.magnet.trim())
    ? raw.magnet.trim().slice(0, 8192)
    : ''
  const rawTorrentUrl = typeof raw.torrentUrl === 'string' && /^https?:\/\/[^\s]{4,4096}$/i.test(raw.torrentUrl.trim())
    ? raw.torrentUrl.trim()
    : ''
  const torrentUrl = rawTorrentUrl && validateExtensionFetchUrl(rawTorrentUrl).ok ? rawTorrentUrl : ''
  const rawNzbUrl = typeof raw.nzbUrl === 'string' && /^https?:\/\/[^\s]{4,4096}$/i.test(raw.nzbUrl.trim())
    ? raw.nzbUrl.trim()
    : ''
  const nzbUrl = rawNzbUrl && validateExtensionFetchUrl(rawNzbUrl).ok ? rawNzbUrl : ''
  const torrentBase64 = typeof raw.torrentBase64 === 'string' && /^[A-Za-z0-9+/=\r\n]{16,}$/.test(raw.torrentBase64.trim())
    ? raw.torrentBase64.replace(/\s+/g, '')
    : ''
  const hash = typeof raw.hash === 'string' && /^[a-fA-F0-9]{40}$/.test(raw.hash.trim())
    ? raw.hash.trim().toLowerCase()
    : ''

  const hasDirectSource = !!(magnet || torrentUrl || torrentBase64 || nzbUrl || hash)
  if (!hasDirectSource && !(hasMediaId && hasEpisode)) {
    return { error: 'Provide a magnet/torrentUrl/hash or both anilistId and episode' }
  }

  const route = raw.route === 'nzb' || raw.route === 'torrent' ? raw.route : 'auto'
  const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 240) : ''
  const releaseName = typeof raw.releaseName === 'string' ? raw.releaseName.trim().slice(0, 400) : ''
  const episodes = Array.isArray(raw.episodes)
    ? [...new Set(raw.episodes.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 100000))].slice(0, 200)
    : undefined
  const fileIndexHints = Array.isArray(raw.fileIndexHints)
    ? raw.fileIndexHints
      .filter((h) => h && typeof h === 'object' && Number.isInteger(Number(h.index)) && Number(h.index) >= 0)
      .slice(0, 64)
      .map((h) => ({
        index: Number(h.index),
        ...(typeof h.path === 'string' ? { path: h.path.slice(0, 500) } : {}),
        ...(typeof h.source === 'string' ? { source: h.source.slice(0, 40) } : {}),
        ...(h.span && typeof h.span === 'object' ? { span: h.span } : {})
      }))
    : undefined

  return {
    payload: {
      ...(hasMediaId ? { anilistId } : {}),
      ...(hasEpisode ? { episode: episodeNum } : {}),
      ...(title ? { title } : {}),
      ...(releaseName ? { releaseName } : {}),
      ...(magnet ? { magnet } : {}),
      ...(torrentUrl ? { torrentUrl } : {}),
      ...(torrentBase64 ? { torrentBase64 } : {}),
      ...(nzbUrl ? { nzbUrl } : {}),
      ...(hash ? { hash } : {}),
      route,
      ...(episodes?.length ? { episodes } : {}),
      ...(fileIndexHints?.length ? { fileIndexHints } : {}),
      ...(raw.extrasTarget === true ? { extrasTarget: true, ...(typeof raw.extrasKind === 'string' ? { extrasKind: raw.extrasKind.slice(0, 40) } : {}) } : {}),
      ...(Number.isInteger(Number(raw.seasonHint)) && Number(raw.seasonHint) > 0 ? { seasonHint: Number(raw.seasonHint) } : {})
    }
  }
}

/**
 * Create Shiru PC's embedded Remote Companion HTTP server.
 * @param {{
 *   port?: number,
 *   exposeMode?: 'local' | 'tailscale' | 'lan',
 *   serverName?: string,
 *   token?: string,
 *   allowRemoteDelete?: boolean,
 *   onDownloadRequest?: (payload: any) => Promise<{ ok: boolean, status?: string, message?: string, error?: string }>,
 *   onDeleteEpisode?: (entry: { id: string, path: string, anilistId: number, episode: number }) => Promise<{ ok: boolean, error?: string }>,
 *   detectNetwork?: () => ReturnType<typeof detectNetworkAddresses>,
 *   nowFn?: () => number,
 *   onStatusChange?: (status: any) => void,
 *   log?: (...args: any[]) => void
 * }} [opts]
 */
export function createRemoteHostServer (opts = {}) {
  let port = sanitizePort(opts.port, 8789)
  let exposeMode = sanitizeExposeMode(opts.exposeMode || 'lan')
  let serverName = String(opts.serverName || os.hostname() || 'Shiru PC').trim().slice(0, 80)
  let token = String(opts.token || '').trim() || generateRemoteToken()
  let allowRemoteDelete = opts.allowRemoteDelete === true

  const detectNetwork = opts.detectNetwork || detectNetworkAddresses
  const nowFn = opts.nowFn || (() => Date.now())
  const log = opts.log || (() => {})

  let running = false
  let boundPort = port
  let portInUse = false
  let lastError = null
  /** @type {http.Server[]} */
  let servers = []
  let tailscaleServer = null
  let attachedTailscaleIp = null
  let tailscaleWatchTimer = null

  /** @type {{ code: string, expiresAt: number, failedAttempts: number } | null} */
  let activePairing = null
  const PAIR_CODE_MAX_GLOBAL_FAILS = 10
  /** @type {Map<string, { count: number, resetAt: number }>} */
  const pairFailures = new Map()

  /** @type {Map<string, { id: string, path: string, anilistId: number, episode: number, span: any, name: string, size: number, mtime: number, mimeType: string }>} */
  let episodesById = new Map()
  /** @type {Array<{ id: string, anilistId: number | null, episode: number | null, name: string, hash: string, progress: number, status: string, speed: number }>} */
  let activeDownloads = []
  let libraryUpdatedAt = 0
  /** @type {Map<string, { name: string, mediaId: number | null, episode: number | null, currentTime: number, safeduration: number, updatedAt: number, receivedAt: number }>} */
  const progressByKey = new Map()
  let lastProgressReceiptAt = 0
  const MAX_PROGRESS_ENTRIES = 5000
  /** Ref-counted active stream / transcode file paths so cleanup & remote delete never unlink an active stream. */
  const activeStreamPaths = new Map()
  function acquireStreamPath (p) {
    if (!p) return () => {}
    activeStreamPaths.set(p, (activeStreamPaths.get(p) || 0) + 1)
    let released = false
    return () => {
      if (released) return
      released = true
      const next = (activeStreamPaths.get(p) || 1) - 1
      if (next <= 0) activeStreamPaths.delete(p)
      else activeStreamPaths.set(p, next)
    }
  }
  function getActiveStreamPaths () {
    return [...activeStreamPaths.keys()]
  }
  /** Synced library snapshot (offline watchlist, notes, deletions, progress resets). App settings are NEVER synced. */
  let profileSnapshot = { updatedAt: 0, settings: {}, localList: null, progressResets: {} }
  /** Active authenticated SSE connections (`GET /remote/v1/events`). */
  /** @type {Map<string, { id: string, res: http.ServerResponse, deviceId: string, deviceName: string, deviceKind: string, connectedAt: number, heartbeat: any }>} */
  const sseClients = new Map()
  const MAX_SSE_CLIENTS = 24
  /** Last reported active playback for 1-tap cross-device handoff ("Continue from TV/PC"). */
  let lastHandoff = null
  const ALLOWED_CAST_COMMANDS = new Set([
    'play', 'pause', 'toggle', 'seek', 'seekRelative', 'volume', 'mute',
    'next', 'prev', 'stop', 'search', 'openShow', 'playEpisode',
    'playRelease', 'dpad', 'subtitles', 'audioTrack', 'menu'
  ])

  const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
  const MAX_LOCAL_LIST_BYTES = 2 * 1024 * 1024
  const MAX_SSE_BUFFER_BYTES = 4 * 1024 * 1024
  const MAX_PROGRESS_RESETS = 2000

  function trimLocalListToCap (list) {
    if (!list || typeof list !== 'object') return list
    try {
      if (JSON.stringify(list).length <= MAX_LOCAL_LIST_BYTES) return list
      const deleted = Object.assign(Object.create(null), list.deleted && typeof list.deleted === 'object' ? list.deleted : {})
      const entries = Object.assign(Object.create(null), list.entries && typeof list.entries === 'object' ? list.entries : {})
      const out = { ...list, entries, deleted }
      const delKeys = Object.keys(deleted).sort((a, b) => (Number(deleted[a]) || 0) - (Number(deleted[b]) || 0))
      const BATCH = 32
      for (let i = 0; i < delKeys.length; i += BATCH) {
        for (let j = i; j < Math.min(i + BATCH, delKeys.length); j++) delete deleted[delKeys[j]]
        if (JSON.stringify(out).length <= MAX_LOCAL_LIST_BYTES) return out
      }
      const entryKeys = Object.keys(entries).sort((a, b) => (Number(entries[a]?.updatedAt) || 0) - (Number(entries[b]?.updatedAt) || 0))
      for (let i = 0; i < entryKeys.length; i += BATCH) {
        for (let j = i; j < Math.min(i + BATCH, entryKeys.length); j++) delete entries[entryKeys[j]]
        if (JSON.stringify(out).length <= MAX_LOCAL_LIST_BYTES) return out
      }
      return out
    } catch {
      return null
    }
  }

  function sanitizeProgressResets (raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const entries = []
    for (const [k, v] of Object.entries(raw)) {
      if (UNSAFE_KEYS.has(k)) continue
      const id = Number(k)
      const ts = Math.floor(Number(v) || 0)
      if (Number.isSafeInteger(id) && id > 0 && ts > 0) entries.push([String(id), ts])
    }
    entries.sort((a, b) => b[1] - a[1])
    return Object.fromEntries(entries.slice(0, MAX_PROGRESS_RESETS))
  }

  function mergeProgressResets (prevMap, nextMap) {
    const combined = Object.create(null)
    for (const [k, v] of Object.entries(sanitizeProgressResets(prevMap))) combined[k] = v
    for (const [k, v] of Object.entries(sanitizeProgressResets(nextMap))) {
      if (v > (combined[k] || 0)) combined[k] = v
    }
    const entries = Object.entries(combined).sort((a, b) => b[1] - a[1]).slice(0, MAX_PROGRESS_RESETS)
    return Object.fromEntries(entries)
  }

  const ALLOWED_SYNC_SETTING_KEYS = new Set([
    'rssQuality', 'audioLanguage', 'subtitleLanguage', 'preferDubs',
    'playerSeek', 'playerSkip', 'playerAutoplay', 'playerAutocomplete',
    'playerAutocompleteThreshold', 'playerDeband', 'subtitlePos',
    'playerChapterSkip', 'showTrackPrefs',
    'titleLang', 'presetTheme'
  ])
  const MAX_SYNC_SETTINGS_BYTES = 64 * 1024
  const MAX_SHOW_TRACK_PREFS = 500

  function sanitizeShowTrackPrefs (raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const entries = []
    for (const [id, v] of Object.entries(raw)) {
      if (UNSAFE_KEYS.has(id) || !v || typeof v !== 'object' || Array.isArray(v)) continue
      const clean = {
        ...(typeof v.audio === 'string' ? { audio: v.audio.slice(0, 120) } : {}),
        ...(typeof v.sub === 'string' ? { sub: v.sub.slice(0, 120) } : {}),
        updatedAt: Math.max(0, Math.floor(Number(v.updatedAt) || 0))
      }
      entries.push([String(id).slice(0, 32), clean])
    }
    entries.sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
    return Object.fromEntries(entries.slice(0, MAX_SHOW_TRACK_PREFS))
  }

  function sanitizeSyncedSettings (raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out = Object.create(null)
    for (const [k, v] of Object.entries(raw)) {
      if (UNSAFE_KEYS.has(k) || !ALLOWED_SYNC_SETTING_KEYS.has(k)) continue
      if (v === undefined) continue
      if (k === 'showTrackPrefs') {
        out[k] = sanitizeShowTrackPrefs(v)
        continue
      }
      out[k] = v
    }
    try {
      const serialized = JSON.stringify(out)
      if (serialized.length <= MAX_SYNC_SETTINGS_BYTES) return JSON.parse(serialized)
    } catch {}
    return {}
  }

  function mergeSyncedSettings (prev, incoming) {
    const base = sanitizeSyncedSettings(prev)
    const next = sanitizeSyncedSettings(incoming)
    const nextKeys = Object.keys(next)
    if (!nextKeys.length) return base
    const merged = { ...base, ...next }
    if (base.showTrackPrefs && next.showTrackPrefs && typeof base.showTrackPrefs === 'object' && typeof next.showTrackPrefs === 'object') {
      const combined = { ...base.showTrackPrefs }
      for (const [id, rv] of Object.entries(next.showTrackPrefs)) {
        if (UNSAFE_KEYS.has(id) || !rv || typeof rv !== 'object') continue
        const lv = combined[id]
        if (!lv || (Number(rv.updatedAt) || 0) >= (Number(lv.updatedAt) || 0)) {
          combined[id] = rv
        }
      }
      merged.showTrackPrefs = sanitizeShowTrackPrefs(combined)
    }
    return merged
  }

  function sanitizeProfile (raw, { allowOversizeLocalList = false } = {}) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const updatedAt = Math.max(0, Math.floor(Number(raw.updatedAt) || nowFn()))
    let localList = null
    if (raw.localList && typeof raw.localList === 'object' && !Array.isArray(raw.localList)) {
      try {
        const serialized = JSON.stringify(raw.localList)
        if (serialized.length <= MAX_LOCAL_LIST_BYTES) localList = JSON.parse(serialized)
        else if (allowOversizeLocalList) localList = trimLocalListToCap(JSON.parse(serialized))
      } catch {}
    }
    const progressResets = sanitizeProgressResets(raw.progressResets)
    const settings = sanitizeSyncedSettings(raw.settings)
    return { updatedAt, settings, localList, progressResets }
  }

  function listConnectedDevices () {
    const byId = new Map()
    for (const c of sseClients.values()) {
      byId.set(c.deviceId, {
        deviceId: c.deviceId,
        deviceName: c.deviceName,
        deviceKind: c.deviceKind,
        connectedAt: c.connectedAt
      })
    }
    return [...byId.values()]
  }

  function writeSse (res, eventName, data) {
    try {
      if (res.destroyed || res.writableEnded) return false
      if (Number(res.writableLength) > MAX_SSE_BUFFER_BYTES) return false
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`)
      return true
    } catch {
      return false
    }
  }

  function broadcastSse (eventName, data, filterFn = null) {
    let delivered = 0
    for (const [id, client] of sseClients.entries()) {
      if (filterFn && !filterFn(client)) continue
      if (writeSse(client.res, eventName, data)) {
        delivered++
      } else {
        clearInterval(client.heartbeat)
        try { client.res.destroy() } catch {}
        sseClients.delete(id)
      }
    }
    return delivered
  }

  function mergeLocalListSnapshots (prev, incoming) {
    if (!incoming || typeof incoming !== 'object') return prev || null
    if (!prev || typeof prev !== 'object') return trimLocalListToCap(incoming)
    const clearedAt = Math.max(Number(prev.clearedAt) || 0, Number(incoming.clearedAt) || 0)
    const deleted = Object.create(null)
    if (prev.deleted && typeof prev.deleted === 'object') {
      for (const [id, ts] of Object.entries(prev.deleted)) {
        if (!UNSAFE_KEYS.has(id)) deleted[id] = Number(ts) || 0
      }
    }
    if (incoming.deleted && typeof incoming.deleted === 'object') {
      for (const [id, ts] of Object.entries(incoming.deleted)) {
        if (UNSAFE_KEYS.has(id)) continue
        const nTs = Number(ts) || 0
        if (nTs > (Number(deleted[id]) || 0)) deleted[id] = nTs
      }
    }
    const entries = Object.create(null)
    const consider = (src) => {
      if (!src || typeof src !== 'object') return
      for (const [id, entry] of Object.entries(src)) {
        if (UNSAFE_KEYS.has(id) || !entry || typeof entry !== 'object') continue
        const eAt = Number(entry.updatedAt) || 0
        if (clearedAt > 0 && eAt <= clearedAt) continue
        if ((Number(deleted[id]) || 0) >= eAt && (Number(deleted[id]) || 0) > 0) continue
        const cur = entries[id]
        if (!cur) {
          entries[id] = { ...entry }
          continue
        }
        const curAt = Number(cur.updatedAt) || 0
        const base = eAt >= curAt ? { ...entry } : { ...cur }
        const other = eAt >= curAt ? cur : entry
        // Keep the newest note independently so a progress tick never clobbers a newer note.
        const baseNotesAt = Number(base.notesAt) || (typeof base.notes === 'string' ? (Number(base.updatedAt) || 0) : 0)
        const otherNotesAt = Number(other.notesAt) || (typeof other.notes === 'string' ? (Number(other.updatedAt) || 0) : 0)
        if (typeof other.notes === 'string' && otherNotesAt > baseNotesAt) {
          base.notes = other.notes
          base.notesAt = otherNotesAt
        }
        if (!base.meta && other.meta) base.meta = other.meta
        entries[id] = base
      }
    }
    consider(prev.entries)
    consider(incoming.entries)
    return trimLocalListToCap({ ...prev, ...incoming, entries: { ...entries }, deleted: { ...deleted }, ...(clearedAt > 0 ? { clearedAt } : {}) })
  }

  function setProfileSnapshot (raw, notifyHost = false, preserveTimestamp = false) {
    const clean = sanitizeProfile(raw, { allowOversizeLocalList: preserveTimestamp })
    if (!clean) return false
    if (preserveTimestamp && clean.updatedAt < profileSnapshot.updatedAt) return false
    const mergedLocalList = mergeLocalListSnapshots(profileSnapshot.localList, clean.localList)
    const mergedProgressResets = mergeProgressResets(profileSnapshot.progressResets, clean.progressResets)
    const mergedSettings = mergeSyncedSettings(profileSnapshot.settings, clean.settings)
    const nextUpdatedAt = preserveTimestamp
      ? clean.updatedAt
      : Math.max(nowFn(), profileSnapshot.updatedAt + 1)
    profileSnapshot = {
      updatedAt: nextUpdatedAt,
      settings: mergedSettings,
      localList: mergedLocalList,
      progressResets: mergedProgressResets
    }
    if (notifyHost) {
      try { opts.onProfileUpdate?.(profileSnapshot) } catch {}
    }
    if (!preserveTimestamp) {
      broadcastSse('profile', { updatedAt: profileSnapshot.updatedAt, profile: profileSnapshot })
    }
    return true
  }

  /**
   * In-memory-only snapshot of PC AniList / MyAnimeList OAuth accounts for paired TV sign-in.
   * Never persisted to remote-host disk state and never served without Bearer authentication.
   */
  let accountsSnapshot = { updatedAt: 0, alToken: null, malToken: null, profiles: [], sync: [] }
  const MAX_SYNCED_ACCOUNTS_BYTES = 128 * 1024

  function sanitizeOAuthAccount (raw) {
    if (!raw || typeof raw !== 'object') return null
    const tok = typeof raw.token === 'string' ? raw.token.trim() : ''
    if (!tok || tok.length > 8192) return null
    const viewer = raw.viewer && typeof raw.viewer === 'object' ? raw.viewer : null
    const viewerObj = viewer?.data?.Viewer
    if (!viewerObj || typeof viewerObj !== 'object' || !viewerObj.id) return null
    const out = {
      token: tok,
      reauth: Boolean(raw.reauth),
      viewer
    }
    if (Number.isFinite(Number(raw.expires_in)) && Number(raw.expires_in) > 0) out.expires_in = Number(raw.expires_in)
    if (typeof raw.refresh === 'string' && raw.refresh.trim() && raw.refresh.length <= 8192) out.refresh = raw.refresh.trim()
    if (Number.isFinite(Number(raw.refresh_in)) && Number(raw.refresh_in) > 0) out.refresh_in = Number(raw.refresh_in)
    return out
  }

  function setAccountsSnapshot (raw) {
    if (!raw || typeof raw !== 'object') {
      accountsSnapshot = { updatedAt: nowFn(), alToken: null, malToken: null, profiles: [], sync: [] }
      return true
    }
    const al = sanitizeOAuthAccount(raw.alToken)
    const mal = sanitizeOAuthAccount(raw.malToken)
    const list = []
    if (Array.isArray(raw.profiles)) {
      for (const item of raw.profiles.slice(0, 6)) {
        const clean = sanitizeOAuthAccount(item)
        if (clean) list.push(clean)
      }
    }
    const syncList = Array.isArray(raw.sync)
      ? raw.sync.filter((s) => typeof s === 'string' && s.trim() && s.length <= 120).slice(0, 12)
      : []
    const candidate = {
      updatedAt: Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : nowFn(),
      alToken: al,
      malToken: mal,
      profiles: list,
      sync: syncList
    }
    try {
      if (Buffer.byteLength(JSON.stringify(candidate), 'utf8') > MAX_SYNCED_ACCOUNTS_BYTES) return false
    } catch {
      return false
    }
    accountsSnapshot = candidate
    return true
  }
  const discoveryEnabled = opts.enableDiscovery !== false
  const discoveryPort = Number(opts.discoveryPort) || 41235
  const discovery = createLanDiscoveryResponder({
    port: discoveryPort,
    getAnnouncement: () => {
      if (!running) return null
      const st = getStatus()
      return {
        serverName: st.serverName,
        serverKind: 'shiru-pc',
        port: st.port,
        url: st.lanUrl || st.tailscaleUrl || st.localUrl
      }
    },
    log
  })

  function normalizeProgress (raw) {
    if (!raw || typeof raw !== 'object') return null
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 300) : ''
    const mNum = Number(raw.mediaId)
    const mediaId = Number.isSafeInteger(mNum) && mNum > 0 ? mNum : null
    const epNum = raw.episode != null && raw.episode !== '' ? Number(raw.episode) : null
    const episode = epNum != null && Number.isFinite(epNum) && epNum >= 0 ? epNum : null
    const currentTime = Number(raw.currentTime)
    const safeduration = Number(raw.safeduration ?? raw.duration)
    const updatedAt = Math.max(0, Math.floor(Number(raw.updatedAt) || nowFn()))
    if ((!name && (mediaId == null || episode == null)) || !Number.isFinite(currentTime) || currentTime < 0 || !Number.isFinite(safeduration) || safeduration <= 0) {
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

  function progressKey (entry) {
    if (entry.mediaId != null && entry.episode != null) return `id:${entry.mediaId}:${entry.episode}`
    return entry.name ? `name:${entry.name}` : ''
  }

  function mergeProgressEntries (entries = [], notifyHost = false) {
    const changed = []
    for (const raw of entries || []) {
      const entry = normalizeProgress(raw)
      if (!entry) continue
      const key = progressKey(entry)
      if (!key) continue
      const prev = progressByKey.get(key)
      if (!prev || entry.updatedAt > prev.updatedAt) {
        const receivedAt = Math.max(nowFn(), lastProgressReceiptAt + 1)
        lastProgressReceiptAt = receivedAt
        const stored = { ...entry, receivedAt }
        progressByKey.set(key, stored)
        changed.push(stored)
      }
    }
    if (progressByKey.size > MAX_PROGRESS_ENTRIES) {
      const sorted = [...progressByKey.entries()].sort((a, b) => b[1].updatedAt - a[1].updatedAt).slice(0, MAX_PROGRESS_ENTRIES)
      progressByKey.clear()
      for (const [k, v] of sorted) progressByKey.set(k, v)
    }
    if (notifyHost && changed.length) {
      try { opts.onProgressUpdate?.(changed) } catch {}
    }
    if (changed.length) {
      const SSE_CHUNK = 500
      for (let i = 0; i < changed.length; i += SSE_CHUNK) {
        broadcastSse('progress', { entries: changed.slice(i, i + SSE_CHUNK) })
      }
    }
    return changed
  }

  function setProgressSnapshot (entries = []) {
    mergeProgressEntries(entries, false)
  }

  function getActivePairingCode () {
    if (!activePairing) return null
    if (nowFn() >= activePairing.expiresAt) {
      activePairing = null
      return null
    }
    return { code: activePairing.code, expiresAt: activePairing.expiresAt }
  }

  function createPairingCode (ttlMs = 5 * 60_000) {
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
    activePairing = { code, expiresAt: nowFn() + Math.max(30_000, Number(ttlMs) || 300_000), failedAttempts: 0 }
    emitStatus()
    return { code: activePairing.code, expiresAt: activePairing.expiresAt }
  }

  function clearPairingCode () {
    activePairing = null
    emitStatus()
  }

  function closeAllSseClients () {
    for (const [, client] of sseClients) {
      clearInterval(client.heartbeat)
      try { client.res.end() } catch {}
    }
    sseClients.clear()
  }

  function setToken (nextToken) {
    const resolved = String(nextToken || '').trim() || generateRemoteToken()
    const changed = resolved !== token
    token = resolved
    activePairing = null
    if (changed) {
      closeAllSseClients()
      killAllTranscodes()
      for (const s of servers) {
        try { s.closeAllConnections?.() } catch {}
      }
    }
    emitStatus()
    return token
  }

  function updateConfig (overrides = {}) {
    if (typeof overrides.serverName === 'string' && overrides.serverName.trim()) {
      serverName = overrides.serverName.trim().slice(0, 80)
    }
    if (typeof overrides.allowRemoteDelete === 'boolean') {
      allowRemoteDelete = overrides.allowRemoteDelete
    }
    emitStatus()
    return getStatus()
  }

  /**
   * Replace the authorized library & download snapshot synced from the desktop renderer.
   * @param {{ episodes?: Array<any>, activeDownloads?: Array<any> }} snapshot
   */
  function setLibrarySnapshot (snapshot = {}) {
    const nextMap = new Map()
    for (const raw of snapshot.episodes || []) {
      const filePath = typeof raw?.path === 'string' ? raw.path.trim() : ''
      const anilistId = Number(raw?.anilistId ?? raw?.mediaId)
      const episode = Number(raw?.episode)
      if (!filePath || !Number.isSafeInteger(anilistId) || anilistId <= 0 || !Number.isFinite(episode) || episode < 0) continue
      const ext = path.extname(filePath).toLowerCase()
      if (!(ext in MIME_BY_EXT)) continue
      if (typeof opts.isPathInRegisteredRoots === 'function' && !opts.isPathInRegisteredRoots(filePath)) continue
      const id = episodeIdForPath(filePath)
      const name = path.basename(filePath)
      const span = raw?.span && Number.isFinite(Number(raw.span.first)) && Number.isFinite(Number(raw.span.last))
        ? { first: Number(raw.span.first), last: Number(raw.span.last) }
        : null
      nextMap.set(id, {
        id,
        path: filePath,
        anilistId,
        episode,
        span,
        name,
        size: Math.max(0, Number(raw?.size) || 0),
        mtime: Math.max(0, Number(raw?.mtime) || 0),
        mimeType: videoMimeType(name)
      })
    }
    episodesById = nextMap
    activeDownloads = Array.isArray(snapshot.activeDownloads)
      ? snapshot.activeDownloads.slice(0, 200).map((d) => ({
          id: String(d?.hash || d?.id || ''),
          anilistId: Number.isSafeInteger(Number(d?.anilistId)) ? Number(d.anilistId) : null,
          episode: Number.isFinite(Number(d?.episode)) ? Number(d.episode) : null,
          name: String(d?.name || '').slice(0, 300),
          hash: String(d?.hash || '').toLowerCase(),
          progress: Math.min(1, Math.max(0, Number(d?.progress) || 0)),
          status: String(d?.status || 'downloading').slice(0, 40),
          speed: Math.max(0, Number(d?.speed) || 0)
        }))
      : []
    libraryUpdatedAt = nowFn()
    broadcastSse('library', {
      updatedAt: libraryUpdatedAt,
      counts: { episodes: episodesById.size, activeDownloads: activeDownloads.length },
      activeDownloads
    })
  }

  function getStatus () {
    const net = detectNetwork()
    const tailscaleAttached = exposeMode === 'lan'
      ? (running && !!net.tailscaleIp)
      : (running && exposeMode === 'tailscale' && !!attachedTailscaleIp && attachedTailscaleIp === net.tailscaleIp)
    const urls = buildServerUrls({
      port: running ? boundPort : port,
      tailscaleIp: net.tailscaleIp,
      lanIp: net.lanIp,
      exposeMode,
      tailscaleAttached
    })
    return {
      running,
      port: running ? boundPort : port,
      exposeMode,
      serverName,
      token,
      allowRemoteDelete,
      localUrl: urls.localUrl,
      tailscaleIp: net.tailscaleIp,
      tailscaleInterface: net.tailscaleInterface,
      tailscaleUrl: net.tailscaleIp ? `http://${net.tailscaleIp}:${running ? boundPort : port}` : null,
      tailscaleAttached,
      lanIp: net.lanIp,
      lanUrl: urls.lanUrl,
      mac: detectLanMacAddress().mac || null,
      pairing: getActivePairingCode(),
      episodesCount: episodesById.size,
      activeDownloadsCount: activeDownloads.length,
      connectedDevices: listConnectedDevices(),
      portInUse,
      lastError
    }
  }

  function emitStatus () {
    try { opts.onStatusChange?.(getStatus()) } catch {}
  }

  function isAllowedCorsOrigin (origin) {
    if (!origin) return false
    if (origin === 'null' || origin === 'file://') return true
    if (/^(capacitor|ionic):\/\/localhost$/i.test(origin)) return true
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true
    return false
  }

  function setCorsHeaders (req, res) {
    const origin = req.headers.origin
    if (origin && isAllowedCorsOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, DELETE, OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
      if (origin !== 'null') res.setHeader('Access-Control-Allow-Private-Network', 'true')
    } else if (!origin) {
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, DELETE, OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
    }
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-store')
  }

  function sendJson (req, res, statusCode, body) {
    setCorsHeaders(req, res)
    const json = JSON.stringify(body)
    res.writeHead(statusCode, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(json)
    })
    if (req.method === 'HEAD') res.end()
    else res.end(json)
  }

  function extractToken (req, urlObj, allowQueryToken = false) {
    const auth = String(req.headers.authorization || '').trim()
    if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim()
    if (allowQueryToken) {
      const q = urlObj.searchParams.get('token')
      if (q) return q.trim()
    }
    return ''
  }

  function isAuthorized (req, urlObj, allowQueryToken = false) {
    const provided = extractToken(req, urlObj, allowQueryToken)
    return constantTimeEqual(provided, token)
  }

  function readJsonBody (req, maxBytes = MAX_JSON_BODY_BYTES) {
    return new Promise((resolve, reject) => {
      const chunks = []
      let total = 0
      req.on('data', (chunk) => {
        total += chunk.length
        if (total > maxBytes) {
          const err = new Error('Payload too large')
          err.status = 413
          req.destroy()
          reject(err)
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        if (!chunks.length) return resolve({})
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch {
          const err = new Error('Invalid JSON body')
          err.status = 400
          reject(err)
        }
      })
      req.on('error', (err) => reject(err))
    })
  }

  async function resolveAllowedVideoPath (rawPath) {
    if (typeof opts.isAllowedVideoPath === 'function') {
      const check = await opts.isAllowedVideoPath(rawPath).catch(() => ({ allowed: false }))
      return check?.allowed && check.realPath ? check.realPath : ''
    }
    return rawPath
  }

  async function serveStream (req, res, entry) {
    const safePath = await resolveAllowedVideoPath(entry.path)
    if (!safePath) return sendJson(req, res, 404, { ok: false, error: 'File no longer available' })
    let info
    try {
      info = await stat(safePath)
      if (!info.isFile()) return sendJson(req, res, 404, { ok: false, error: 'File no longer available' })
    } catch {
      return sendJson(req, res, 404, { ok: false, error: 'File no longer available' })
    }

    const total = info.size
    const rangeHeader = req.headers.range
    let start = 0
    let end = total > 0 ? total - 1 : 0
    let statusCode = 200

    setCorsHeaders(req, res)
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('Content-Type', entry.mimeType)
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(entry.name)}`)

    if (rangeHeader && total > 0) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(String(rangeHeader).trim())
      if (!match || (!match[1] && !match[2])) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` })
        res.end()
        return
      }
      if (!match[1]) {
        const suffix = Number(match[2])
        if (!Number.isFinite(suffix) || suffix <= 0) {
          res.writeHead(416, { 'Content-Range': `bytes */${total}` })
          res.end()
          return
        }
        start = Math.max(0, total - suffix)
        end = total - 1
      } else {
        start = Number(match[1])
        end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1
        if (!Number.isFinite(start) || !Number.isFinite(end) || start >= total || start > end) {
          res.writeHead(416, { 'Content-Range': `bytes */${total}` })
          res.end()
          return
        }
      }
      statusCode = 206
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`)
    }

    const length = total > 0 ? (end - start + 1) : 0
    res.setHeader('Content-Length', String(length))
    res.writeHead(statusCode)
    if (req.method === 'HEAD' || length === 0) {
      res.end()
      return
    }

    const releaseStream = acquireStreamPath(safePath)
    const rs = fs.createReadStream(safePath, { start, end })
    const cleanup = () => {
      releaseStream()
      try { rs.destroy() } catch {}
    }
    req.on('close', cleanup)
    res.on('close', cleanup)
    rs.on('end', releaseStream)
    rs.on('close', releaseStream)
    rs.on('error', () => {
      cleanup()
      if (!res.headersSent) res.writeHead(500)
      try { res.end() } catch {}
    })
    rs.pipe(res)
  }

  async function handleRequest (req, res) {
    try {
      setCorsHeaders(req, res)
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }

      const urlObj = new URL(req.url || '/', 'http://127.0.0.1')
      const parts = urlObj.pathname.split('/').filter(Boolean)

      // 0. Built-in lightweight Browser Web UI (zero secrets in HTML; pairs via 6-digit code or Bearer token)
      if ((req.method === 'GET' || req.method === 'HEAD') && (parts.length === 0 || (parts.length === 1 && parts[0] === 'web'))) {
        const html = renderRemoteWebUiHtml({ serverName })
        const bodyBuf = Buffer.from(html, 'utf8')
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-length': bodyBuf.length,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
          'content-security-policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'"
        })
        if (req.method === 'HEAD') res.end()
        else res.end(bodyBuf)
        return
      }

      if (parts[0] !== 'remote' || parts[1] !== 'v1') {
        return sendJson(req, res, 404, { ok: false, error: 'not found' })
      }

      // 1. Unauthenticated discovery / info (non-identifying metadata only; LAN/Tailscale/MAC live on authenticated /status & /pair)
      if ((req.method === 'GET' || req.method === 'HEAD') && parts.length === 3 && parts[2] === 'info') {
        const st = getStatus()
        return sendJson(req, res, 200, {
          ok: true,
          protocol: PROTOCOL_VERSION,
          serverKind: 'shiru-pc',
          serverName,
          capabilities: {
            download: typeof opts.onDownloadRequest === 'function',
            downloadControl: typeof opts.onDownloadAction === 'function',
            screenshots: typeof opts.onSaveScreenshot === 'function',
            webUi: true,
            stream: true,
            pairing: true,
            progress: true,
            events: true,
            profile: true,
            accounts: true,
            cast: true,
            wol: Boolean(st.mac),
            transcode: Boolean(detectFfmpegPath()),
            delete: allowRemoteDelete && typeof opts.onDeleteEpisode === 'function'
          }
        })
      }

      // 2. Unauthenticated one-time 6-digit pairing exchange
      if (req.method === 'POST' && parts.length === 3 && parts[2] === 'pair') {
        const ct = String(req.headers['content-type'] || '').toLowerCase()
        if (!ct.includes('application/json')) {
          return sendJson(req, res, 415, { ok: false, error: 'Content-Type must be application/json' })
        }
        const clientKey = String(req.socket?.remoteAddress || 'unknown')
        const now = nowFn()
        if (pairFailures.size > 100) {
          for (const [k, v] of pairFailures) {
            if (!v || now >= v.resetAt) pairFailures.delete(k)
          }
        }
        const rec = pairFailures.get(clientKey)
        if (rec && now < rec.resetAt && rec.count >= PAIR_MAX_FAILS) {
          return sendJson(req, res, 429, { ok: false, error: 'Too many pairing attempts. Try again in a few minutes.' })
        }
        const body = await readJsonBody(req, 4096)
        const nowAfter = nowFn()
        const recAfter = pairFailures.get(clientKey)
        if (recAfter && nowAfter < recAfter.resetAt && recAfter.count >= PAIR_MAX_FAILS) {
          return sendJson(req, res, 429, { ok: false, error: 'Too many pairing attempts. Try again in a few minutes.' })
        }
        const supplied = String(body?.code || '').replace(/\s+/g, '')
        const current = getActivePairingCode()
        if (!current || !constantTimeEqual(supplied, current.code)) {
          const next = recAfter && nowAfter < recAfter.resetAt
            ? { count: recAfter.count + 1, resetAt: recAfter.resetAt }
            : { count: 1, resetAt: nowAfter + PAIR_FAIL_WINDOW_MS }
          pairFailures.set(clientKey, next)
          if (activePairing) {
            activePairing.failedAttempts = (activePairing.failedAttempts || 0) + 1
            if (activePairing.failedAttempts >= PAIR_CODE_MAX_GLOBAL_FAILS) {
              activePairing = null
              emitStatus()
            }
          }
          return sendJson(req, res, 401, { ok: false, error: 'Invalid or expired pairing code.' })
        }
        activePairing = null
        pairFailures.delete(clientKey)
        emitStatus()
        const st = getStatus()
        return sendJson(req, res, 200, {
          ok: true,
          protocol: PROTOCOL_VERSION,
          serverKind: 'shiru-pc',
          serverName,
          token,
          lanUrl: st.lanUrl || null,
          tailscaleUrl: st.tailscaleAttached ? st.tailscaleUrl : null,
          mac: st.mac || null
        })
      }

      // 3. Stream & subtitle routes (accept Bearer header OR ?token= for HTML5 <video>)
      if ((req.method === 'GET' || req.method === 'HEAD') && parts[2] === 'stream' && parts[3]) {
        if (!isAuthorized(req, urlObj, true)) {
          return sendJson(req, res, 401, { ok: false, error: 'Unauthorized' })
        }
        const entry = episodesById.get(parts[3])
        if (!entry) return sendJson(req, res, 404, { ok: false, error: 'Episode not found' })

        if (parts.length === 4) {
          const quality = String(urlObj.searchParams.get('quality') || '').toLowerCase()
          const rawStart = Number(urlObj.searchParams.get('start'))
          const startSec = Number.isFinite(rawStart) && rawStart > 0 ? Math.min(rawStart, 86400) : 0
          if ((quality === '720p' || quality === '480p' || quality === 'tv-compat') && detectFfmpegPath()) {
            const safePath = await resolveAllowedVideoPath(entry.path)
            if (!safePath) return sendJson(req, res, 404, { ok: false, error: 'File no longer available' })
            try {
              const info = await stat(safePath)
              if (!info.isFile()) return sendJson(req, res, 404, { ok: false, error: 'File no longer available' })
            } catch {
              return sendJson(req, res, 404, { ok: false, error: 'File no longer available' })
            }
            const releaseTranscode = acquireStreamPath(safePath)
            const ok = streamTranscodedEpisode(req, res, safePath, { quality, startSec, onDone: releaseTranscode })
            if (ok) {
              if (req.method === 'HEAD') releaseTranscode()
              return
            }
            releaseTranscode()
          }
          return await serveStream(req, res, entry)
        }
        if (parts.length === 6 && parts[4] === 'subtitles') {
          const idx = Number(parts[5])
          if (!Number.isInteger(idx) || idx < 0) return sendJson(req, res, 400, { ok: false, error: 'Invalid subtitle index' })
          const safePath = await resolveAllowedVideoPath(entry.path)
          if (!safePath) return sendJson(req, res, 404, { ok: false, error: 'File no longer available' })
          const subs = await listSiblingSubtitles(safePath)
          const sub = subs[idx]
          if (!sub) return sendJson(req, res, 404, { ok: false, error: 'Subtitle not found' })
          const buf = await readFile(sub.path)
          setCorsHeaders(req, res)
          res.writeHead(200, {
            'content-type': 'text/plain; charset=utf-8',
            'content-length': buf.length
          })
          if (req.method === 'HEAD') res.end()
          else res.end(buf)
          return
        }
        return sendJson(req, res, 404, { ok: false, error: 'not found' })
      }

      if (req.method === 'GET' && parts.length === 3 && parts[2] === 'events') {
        if (!isAuthorized(req, urlObj, false)) {
          return sendJson(req, res, 401, { ok: false, error: 'Unauthorized' })
        }
        if (sseClients.size >= MAX_SSE_CLIENTS) {
          return sendJson(req, res, 503, { ok: false, error: 'Too many active event streams' })
        }
        const deviceId = String(urlObj.searchParams.get('deviceId') || crypto.randomUUID()).trim().slice(0, 80)
        const deviceName = String(urlObj.searchParams.get('deviceName') || 'Shiru Device').trim().slice(0, 80)
        const rawKind = String(urlObj.searchParams.get('deviceKind') || 'mobile').trim().toLowerCase()
        const deviceKind = ['tv', 'mobile', 'desktop'].includes(rawKind) ? rawKind : 'mobile'
        const clientId = crypto.randomUUID()
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no'
        })
        res.flushHeaders?.()
        const heartbeat = setInterval(() => {
          try { res.write(': keepalive\n\n') } catch {}
        }, 25_000)
        heartbeat.unref?.()
        const rec = { id: clientId, res, deviceId, deviceName, deviceKind, connectedAt: nowFn(), heartbeat }
        sseClients.set(clientId, rec)
        writeSse(res, 'connected', {
          ok: true,
          serverName,
          serverKind: 'shiru-pc',
          deviceId,
          updatedAt: libraryUpdatedAt,
          devices: listConnectedDevices()
        })
        broadcastSse('devices', { devices: listConnectedDevices() }, (c) => c.id !== clientId)
        emitStatus()
        const cleanupSse = () => {
          clearInterval(heartbeat)
          if (sseClients.delete(clientId)) {
            broadcastSse('devices', { devices: listConnectedDevices() })
            emitStatus()
          }
        }
        req.on('close', cleanupSse)
        res.on('close', cleanupSse)
        return
      }

      // 4. All other endpoints require Authorization: Bearer <token>
      if (!isAuthorized(req, urlObj, false)) {
        return sendJson(req, res, 401, { ok: false, error: 'Unauthorized' })
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && parts.length === 3 && parts[2] === 'status') {
        const st = getStatus()
        return sendJson(req, res, 200, {
          ok: true,
          protocol: PROTOCOL_VERSION,
          serverKind: 'shiru-pc',
          serverName,
          lanUrl: st.lanUrl || null,
          tailscaleUrl: st.tailscaleAttached ? st.tailscaleUrl : null,
          mac: st.mac || null,
          capabilities: {
            download: typeof opts.onDownloadRequest === 'function',
            downloadControl: typeof opts.onDownloadAction === 'function',
            screenshots: typeof opts.onSaveScreenshot === 'function',
            webUi: true,
            stream: true,
            pairing: true,
            progress: true,
            events: true,
            profile: true,
            accounts: true,
            cast: true,
            wol: Boolean(st.mac),
            transcode: Boolean(detectFfmpegPath()),
            delete: allowRemoteDelete && typeof opts.onDeleteEpisode === 'function'
          },
          counts: {
            episodes: episodesById.size,
            activeDownloads: activeDownloads.length
          },
          updatedAt: libraryUpdatedAt
        })
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && parts.length === 3 && parts[2] === 'library') {
        const filterId = Number(urlObj.searchParams.get('anilistId'))
        const hasFilter = Number.isSafeInteger(filterId) && filterId > 0
        const episodes = []
        for (const entry of episodesById.values()) {
          if (hasFilter && entry.anilistId !== filterId) continue
          const subs = await listSiblingSubtitles(entry.path)
          episodes.push({
            id: entry.id,
            anilistId: entry.anilistId,
            episode: entry.episode,
            ...(entry.span ? { span: entry.span } : {}),
            name: entry.name,
            size: entry.size,
            mtime: entry.mtime,
            mimeType: entry.mimeType,
            subtitles: subs.map((s) => ({ index: s.index, name: s.name, ext: s.ext }))
          })
        }
        episodes.sort((a, b) => a.anilistId - b.anilistId || a.episode - b.episode)
        const downloads = hasFilter
          ? activeDownloads.filter((d) => d.anilistId === filterId)
          : activeDownloads
        return sendJson(req, res, 200, {
          ok: true,
          updatedAt: libraryUpdatedAt,
          episodes,
          activeDownloads: downloads
        })
      }

      if (req.method === 'POST' && parts.length === 3 && parts[2] === 'downloads') {
        if (typeof opts.onDownloadRequest !== 'function') {
          return sendJson(req, res, 501, { ok: false, error: 'Remote downloads are not wired on this host' })
        }
        const body = await readJsonBody(req)
        const checked = sanitizeDownloadRequest(body)
        if (checked.error) return sendJson(req, res, 400, { ok: false, error: checked.error })
        const result = await opts.onDownloadRequest(checked.payload)
        if (!result?.ok) {
          return sendJson(req, res, result?.statusCode || 422, {
            ok: false,
            error: result?.error || 'Could not queue download on host'
          })
        }
        return sendJson(req, res, 202, {
          ok: true,
          status: result.status || 'queued',
          ...(result.message ? { message: result.message } : {})
        })
      }

      if (req.method === 'POST' && parts.length === 5 && parts[2] === 'downloads' && parts[4] === 'action') {
        if (typeof opts.onDownloadAction !== 'function') {
          return sendJson(req, res, 501, { ok: false, error: 'Remote download control is not enabled on this host' })
        }
        const hash = decodeURIComponent(parts[3] || '').trim()
        const body = await readJsonBody(req, 4096)
        const action = String(body?.action || '').trim().toLowerCase()
        if (!/^[a-f0-9]{40}$/i.test(hash) || !['pause', 'resume', 'cancel'].includes(action)) {
          return sendJson(req, res, 400, { ok: false, error: 'Invalid download hash or action (pause, resume, cancel)' })
        }
        const result = await opts.onDownloadAction({ hash, action })
        if (!result?.ok) {
          return sendJson(req, res, result?.statusCode || 422, { ok: false, error: result?.error || 'Could not update download' })
        }
        return sendJson(req, res, 200, { ok: true, hash, action })
      }

      if (req.method === 'POST' && parts.length === 3 && parts[2] === 'screenshots') {
        if (typeof opts.onSaveScreenshot !== 'function') {
          return sendJson(req, res, 501, { ok: false, error: 'Remote screenshots are not enabled on this host' })
        }
        const body = await readJsonBody(req, 24 * 1024 * 1024)
        const base64 = typeof body?.base64 === 'string' ? body.base64.trim() : ''
        const filename = typeof body?.filename === 'string' ? body.filename.trim() : ''
        if (!base64) return sendJson(req, res, 400, { ok: false, error: 'Missing screenshot image data' })
        const result = await opts.onSaveScreenshot({ base64, filename })
        if (!result?.ok) {
          return sendJson(req, res, result?.statusCode || 422, { ok: false, error: result?.error || 'Could not save screenshot' })
        }
        return sendJson(req, res, 200, {
          ok: true,
          filename: result.filename || ''
        })
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && parts.length === 3 && parts[2] === 'progress') {
        const filterMediaId = Number(urlObj.searchParams.get('mediaId'))
        const filterEpRaw = urlObj.searchParams.get('episode')
        const filterEp = filterEpRaw != null && filterEpRaw !== '' ? Number(filterEpRaw) : null
        const since = Number(urlObj.searchParams.get('since')) || 0
        const entries = []
        for (const entry of progressByKey.values()) {
          if (since > 0 && (entry.receivedAt || entry.updatedAt) <= since) continue
          if (Number.isSafeInteger(filterMediaId) && filterMediaId > 0 && entry.mediaId !== filterMediaId) continue
          if (filterEp != null && Number.isFinite(filterEp) && entry.episode !== filterEp) continue
          entries.push(entry)
        }
        entries.sort((a, b) => b.updatedAt - a.updatedAt)
        return sendJson(req, res, 200, { ok: true, entries, serverTime: lastProgressReceiptAt })
      }

      if (req.method === 'POST' && parts.length === 3 && parts[2] === 'progress') {
        const body = await readJsonBody(req)
        const list = Array.isArray(body?.entries) ? body.entries : [body]
        const updated = mergeProgressEntries(list, true)
        return sendJson(req, res, 200, { ok: true, updated: updated.length })
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && parts.length === 3 && parts[2] === 'profile') {
        return sendJson(req, res, 200, { ok: true, profile: profileSnapshot })
      }

      if (req.method === 'POST' && parts.length === 3 && parts[2] === 'profile') {
        const body = await readJsonBody(req)
        const payload = body?.profile && typeof body.profile === 'object' ? body.profile : body
        const applied = setProfileSnapshot(payload, true)
        return sendJson(req, res, 200, { ok: true, applied, profile: profileSnapshot })
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && parts.length === 3 && parts[2] === 'accounts') {
        return sendJson(req, res, 200, { ok: true, accounts: accountsSnapshot })
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && parts.length === 3 && parts[2] === 'devices') {
        return sendJson(req, res, 200, { ok: true, devices: listConnectedDevices(), handoff: lastHandoff })
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && parts.length === 3 && parts[2] === 'handoff') {
        return sendJson(req, res, 200, { ok: true, handoff: lastHandoff })
      }

      if (req.method === 'POST' && parts.length === 3 && parts[2] === 'handoff') {
        const body = await readJsonBody(req)
        const mediaId = Number(body?.mediaId)
        const episode = Number(body?.episode)
        if (!Number.isSafeInteger(mediaId) || mediaId <= 0) {
          lastHandoff = null
          broadcastSse('handoff', { handoff: null })
          return sendJson(req, res, 200, { ok: true, handoff: null })
        }
        lastHandoff = {
          mediaId,
          episode: Number.isFinite(episode) && episode >= 0 ? episode : 1,
          title: String(body?.title || '').trim().slice(0, 140),
          currentTime: Math.max(0, Number(body?.currentTime) || 0),
          duration: Math.max(0, Number(body?.duration) || 0),
          paused: Boolean(body?.paused),
          deviceId: String(body?.deviceId || '').trim().slice(0, 80),
          deviceName: String(body?.deviceName || 'Shiru Device').trim().slice(0, 80),
          deviceKind: String(body?.deviceKind || 'desktop').trim().slice(0, 24),
          updatedAt: nowFn()
        }
        broadcastSse('handoff', { handoff: lastHandoff }, (c) => !lastHandoff.deviceId || c.deviceId !== lastHandoff.deviceId)
        return sendJson(req, res, 200, { ok: true, handoff: lastHandoff })
      }

      if (req.method === 'POST' && parts.length === 3 && parts[2] === 'cast') {
        const body = await readJsonBody(req, 2 * 1024 * 1024)
        const command = String(body?.command || '').trim()
        if (!ALLOWED_CAST_COMMANDS.has(command)) {
          return sendJson(req, res, 400, { ok: false, error: 'Unsupported cast command' })
        }
        const targetDeviceId = typeof body?.targetDeviceId === 'string' ? body.targetDeviceId.trim() : ''
        const targetKind = typeof body?.targetKind === 'string' ? body.targetKind.trim().toLowerCase() : ''
        const fromDeviceName = String(body?.fromDeviceName || 'Remote').trim().slice(0, 80)
        const castEvent = {
          id: crypto.randomUUID(),
          fromDeviceName,
          command,
          payload: body?.payload && typeof body.payload === 'object' ? body.payload : {},
          sentAt: nowFn()
        }
        const delivered = broadcastSse('cast', castEvent, (c) => {
          if (targetDeviceId) return c.deviceId === targetDeviceId
          if (targetKind) return c.deviceKind === targetKind
          return c.deviceKind === 'tv'
        })
        if (!delivered) {
          return sendJson(req, res, 404, { ok: false, error: 'No matching target device is currently connected' })
        }
        return sendJson(req, res, 200, { ok: true, delivered, id: castEvent.id })
      }

      if (req.method === 'DELETE' && parts.length === 4 && parts[2] === 'library') {
        if (!allowRemoteDelete || typeof opts.onDeleteEpisode !== 'function') {
          return sendJson(req, res, 403, { ok: false, error: 'Remote delete is disabled on this host' })
        }
        const entry = episodesById.get(parts[3])
        if (!entry) return sendJson(req, res, 404, { ok: false, error: 'Episode not found' })
        const resDel = await opts.onDeleteEpisode(entry)
        if (!resDel?.ok) return sendJson(req, res, 500, { ok: false, error: resDel?.error || 'Delete failed' })
        episodesById.delete(parts[3])
        libraryUpdatedAt = nowFn()
        broadcastSse('library', {
          updatedAt: libraryUpdatedAt,
          deletedId: parts[3],
          counts: { episodes: episodesById.size, activeDownloads: activeDownloads.length },
          activeDownloads
        })
        return sendJson(req, res, 200, { ok: true })
      }

      return sendJson(req, res, 404, { ok: false, error: 'not found' })
    } catch (err) {
      const code = Number(err?.status) || 500
      return sendJson(req, res, code, { ok: false, error: String(err?.message || err) })
    }
  }

  function listenOn (bindHost, targetPort) {
    return new Promise((resolve, reject) => {
      const srv = http.createServer(handleRequest)
      const onError = (err) => {
        srv.removeListener('listening', onListening)
        reject(err)
      }
      const onListening = () => {
        srv.removeListener('error', onError)
        const addr = srv.address()
        resolve({ server: srv, port: typeof addr === 'object' && addr ? addr.port : targetPort })
      }
      srv.once('error', onError)
      srv.once('listening', onListening)
      srv.listen(targetPort, bindHost)
    })
  }

  async function closeServer (srv) {
    if (!srv) return
    await new Promise((resolve) => {
      try {
        srv.close(() => resolve())
        srv.closeAllConnections?.()
      } catch {
        resolve()
      }
    })
  }

  async function syncTailscaleListener () {
    if (!running || exposeMode !== 'tailscale') return
    const { tailscaleIp } = detectNetwork()
    if (tailscaleIp && attachedTailscaleIp === tailscaleIp && tailscaleServer) return
    if (tailscaleServer) {
      const old = tailscaleServer
      tailscaleServer = null
      attachedTailscaleIp = null
      servers = servers.filter((s) => s !== old)
      await closeServer(old)
    }
    if (tailscaleIp) {
      try {
        const res = await listenOn(tailscaleIp, boundPort)
        tailscaleServer = res.server
        attachedTailscaleIp = tailscaleIp
        servers.push(res.server)
        log(`attached Tailscale listener on http://${tailscaleIp}:${boundPort}`)
        emitStatus()
      } catch (err) {
        log(`could not bind Tailscale IP ${tailscaleIp}:${boundPort}:`, err?.message || err)
      }
    }
  }

  async function start (overrides = {}) {
    if (overrides.port !== undefined) port = sanitizePort(overrides.port, port)
    if (overrides.exposeMode !== undefined) exposeMode = sanitizeExposeMode(overrides.exposeMode)
    if (typeof overrides.serverName === 'string' && overrides.serverName.trim()) {
      serverName = overrides.serverName.trim().slice(0, 80)
    }
    if (typeof overrides.token === 'string' && overrides.token.trim()) token = overrides.token.trim()
    if (typeof overrides.allowRemoteDelete === 'boolean') allowRemoteDelete = overrides.allowRemoteDelete

    if (running) await stop()
    portInUse = false
    lastError = null

    try {
      if (exposeMode === 'lan') {
        const res = await listenOn('0.0.0.0', port)
        servers = [res.server]
        boundPort = res.port
      } else {
        const local = await listenOn('127.0.0.1', port)
        servers = [local.server]
        boundPort = local.port
        if (exposeMode === 'tailscale') {
          const { tailscaleIp } = detectNetwork()
          if (tailscaleIp) {
            try {
              const ts = await listenOn(tailscaleIp, boundPort)
              tailscaleServer = ts.server
              attachedTailscaleIp = tailscaleIp
              servers.push(ts.server)
            } catch (err) {
              log(`Tailscale bind skipped (${tailscaleIp}:${boundPort}):`, err?.message || err)
            }
          }
          tailscaleWatchTimer = setInterval(() => { syncTailscaleListener().catch(() => {}) }, 30_000)
          tailscaleWatchTimer.unref?.()
        }
      }
      running = true
      if (discoveryEnabled && exposeMode === 'lan') {
        discovery.start().catch(() => {})
      }
      emitStatus()
      return getStatus()
    } catch (err) {
      for (const s of servers) await closeServer(s)
      servers = []
      tailscaleServer = null
      attachedTailscaleIp = null
      running = false
      if (err?.code === 'EADDRINUSE') {
        portInUse = true
        lastError = `Port ${port} is already in use by another process.`
      } else {
        lastError = String(err?.message || err)
      }
      emitStatus()
      throw err
    }
  }

  async function stop () {
    running = false
    if (tailscaleWatchTimer) { clearInterval(tailscaleWatchTimer); tailscaleWatchTimer = null }
    closeAllSseClients()
    killAllTranscodes()
    await discovery.stop().catch(() => {})
    const active = servers
    servers = []
    tailscaleServer = null
    attachedTailscaleIp = null
    for (const s of active) await closeServer(s)
    emitStatus()
  }

  async function destroy () {
    activePairing = null
    pairFailures.clear()
    await stop()
  }

  return {
    start,
    stop,
    destroy,
    getStatus,
    updateConfig,
    setToken,
    createPairingCode,
    clearPairingCode,
    setLibrarySnapshot,
    setProgressSnapshot,
    setProfileSnapshot,
    getProfileSnapshot: () => profileSnapshot,
    setAccountsSnapshot,
    getAccountsSnapshot: () => accountsSnapshot,
    getActiveStreamPaths,
    listConnectedDevices,
    syncTailscaleListener
  }
}
