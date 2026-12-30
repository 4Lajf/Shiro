/**
 * Embedded Remote Companion HTTP server for Shiro PC (runs inside Electron's main process).
 *
 * Implements the shared `/remote/v1/...` protocol so an Android TV (or phone) running Shiro can:
 * - Discover & pair with this PC (one-time 6-digit pairing code or Bearer token)
 * - Send downloads to this PC's Shiro download engine (`POST /remote/v1/downloads`)
 * - Browse saved library episodes & active downloads (`GET /remote/v1/library`)
 * - Stream saved episodes back over LAN or Tailscale with full HTTP Range seeking (`GET /remote/v1/stream/{id}`)
 * - Fetch sidecar subtitles (`.ass`, `.ssa`, `.srt`, `.vtt`) beside a saved episode (`GET /remote/v1/stream/{id}/subtitles/{index}`)
 *
 * Security invariants:
 * - Zero unauthenticated access to library files, streams, or downloads (only `/remote/v1/info` and `/remote/v1/pair` are unauthenticated).
 * - Constant-time token & pairing-code verification; pairing is single-use, 5-minute TTL, rate-limited per IP.
 * - Filesystem paths are NEVER exposed in JSON responses and NEVER accepted from HTTP requests; files are addressed only by opaque IDs from the synced library snapshot.
 */
import { decodeSubtitleBytes } from '../../../../common/modules/player/subtitleEncoding.js'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import os from 'node:os'
import { detectNetworkAddresses, sanitizePort, sanitizeExposeMode, buildServerUrls, isTailscaleIPv4 } from '../localIndex/network.js'
import { listenHttpServer, closeHttpServer, readJsonBody as readJsonBodyShared } from '../lib/httpServer.js'
import { videoMimeType, listSiblingSubtitles } from '../../../../client/lib/localFileServer.js'
import {
  MAX_PROGRESS_ENTRIES,
  MAX_PROGRESS_RESETS,
  UNSAFE_KEYS,
  progressKey,
  sanitizeProgressResets,
  sanitizeWatchCalendar,
  mergeWatchCalendars,
  sanitizeLocalNotes,
  mergeLocalNotes
} from '../../../../common/modules/lanSync/protocol.js'
import { createLanDiscoveryResponder } from './discovery.js'
import { detectLanMacAddress } from './wol.js'
import {
  detectFfmpegPath,
  streamTranscodedEpisode,
  killAllTranscodes,
  probeEpisodeMedia,
  extractEmbeddedSubtitle,
  extractEmbeddedAttachment,
  ensureHlsSession,
  rewriteHlsPlaylist,
  resolveHlsSegmentPath,
  stopHlsSession,
  cleanupOrphanHlsDirs
} from './transcode.js'
import { validateExtensionFetchUrl } from '../extensionFetch.js'
import { renderDropPageHtml, renderDropExpiredHtml } from './dropPage.js'

export { videoMimeType, listSiblingSubtitles }

const PROTOCOL_VERSION = 1
const MAX_JSON_BODY_BYTES = 8 * 1024 * 1024
const MAX_DROP_BODY_BYTES = 10 * 1024 * 1024
const PAIR_FAIL_WINDOW_MS = 5 * 60_000
const PAIR_MAX_FAILS = 5
const DROP_SESSION_TTL_MS = 10 * 60_000
const MAX_DROP_SESSIONS = 16
const DROP_SEND_WINDOW_MS = 5 * 60_000
const DROP_SEND_MAX_REQS = 60
const SUB_NAME_RX = /\.(ass|ssa|srt|vtt|sub|txt)$/i
const FONT_NAME_RX = /\.(ttf|otf|ttc)$/i

const SUBTITLE_PROXY_ALLOWED_SUFFIXES = [
  'opensubtitles-v3.strem.io',
  'opensubtitles.org',
  'opensubtitles.com',
  'animetosho.net',
  'subdl.com',
  'jimaku.cc'
]

/**
 * Strict allowlist for PC Host online-subtitle proxy (`/remote/v1/subtitles/fetch`).
 * Prevents using the PC Host as a generic open proxy while unblocking LG webOS / TV CORS.
 * @param {string} rawUrl
 */
export function isAllowedSubtitleProxyUrl (rawUrl) {
  const clean = String(rawUrl || '').trim()
  if (!clean || clean.length > 4096) return { ok: false, error: 'Invalid subtitle URL' }
  const check = validateExtensionFetchUrl(clean)
  if (!check?.ok) return { ok: false, error: check?.error || 'Subtitle URL blocked' }
  let parsed
  try {
    parsed = new URL(clean)
  } catch {
    return { ok: false, error: 'Invalid subtitle URL' }
  }
  const host = parsed.hostname.toLowerCase()
  const allowed = SUBTITLE_PROXY_ALLOWED_SUFFIXES.some((dom) => host === dom || host.endsWith(`.${dom}`))
  if (!allowed) return { ok: false, error: 'Subtitle host is not in allowlist' }
  return { ok: true, url: parsed.toString(), host }
}

/**
 * Validate and sanitize payloads for `addSubtitle`, `pasteText`, and `importConfig`.
 * @param {'addSubtitle' | 'pasteText' | 'importConfig'} command
 * @param {any} raw
 */
export function sanitizeCompanionDropPayload (command, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'Payload object required' }
  }
  if (command === 'addSubtitle') {
    const content = typeof raw.content === 'string' ? raw.content : ''
    if (!content.trim() || content.length > 6 * 1024 * 1024 || content.includes('\0')) {
      return { error: 'Subtitle file must be non-empty UTF-8 text (max 6 MB)' }
    }
    const rawName = path.basename(String(raw.name || 'Subtitle.srt').trim()).replace(/[\r\n\0<>:"/\\|?*]/g, '_').slice(0, 180)
    const name = SUB_NAME_RX.test(rawName) ? rawName : `${rawName || 'Subtitle'}.srt`
    const remoteEpisodeId = typeof raw.remoteEpisodeId === 'string' ? raw.remoteEpisodeId.trim().slice(0, 64) : ''
    return {
      payload: {
        name,
        content,
        ...(raw.asSecondary === true ? { asSecondary: true } : {}),
        ...(raw.saveSidecar === true ? { saveSidecar: true } : {}),
        ...(remoteEpisodeId ? { remoteEpisodeId } : {})
      }
    }
  }
  if (command === 'pasteText') {
    const text = typeof raw.text === 'string' ? raw.text : ''
    if (!text || text.length > 4096 || text.includes('\0')) {
      return { error: 'Text must be 1 to 4096 characters' }
    }
    return {
      payload: {
        text,
        submit: raw.submit === true
      }
    }
  }
  if (command === 'importConfig') {
    const out = {}
    if (typeof raw.jimakuApiKey === 'string' && raw.jimakuApiKey.trim()) {
      out.jimakuApiKey = raw.jimakuApiKey.trim().slice(0, 256)
    }
    if (typeof raw.subdlApiKey === 'string' && raw.subdlApiKey.trim()) {
      out.subdlApiKey = raw.subdlApiKey.trim().slice(0, 256)
    }
    if (typeof raw.extensionSource === 'string' && raw.extensionSource.trim()) {
      out.extensionSource = raw.extensionSource.trim().slice(0, 512)
    }
    if (raw.settingsBackup && typeof raw.settingsBackup === 'object' && !Array.isArray(raw.settingsBackup)) {
      let serialized = ''
      try { serialized = JSON.stringify(raw.settingsBackup) } catch { return { error: 'Invalid settings backup JSON' } }
      if (serialized.length > 512 * 1024) return { error: 'Settings backup exceeds 512 KB limit' }
      out.settingsBackup = JSON.parse(serialized)
    }
    if (typeof raw.fontName === 'string' && typeof raw.fontBase64 === 'string' && raw.fontName.trim() && raw.fontBase64.trim()) {
      const cleanName = path.basename(raw.fontName.trim()).replace(/[\r\n\0<>:"/\\|?*]/g, '_').slice(0, 140)
      if (!FONT_NAME_RX.test(cleanName)) return { error: 'Font must be .ttf, .otf, or .ttc' }
      const b64 = raw.fontBase64.replace(/\s+/g, '')
      if (!/^[A-Za-z0-9+/=]{16,}$/.test(b64) || b64.length > 8.5 * 1024 * 1024) {
        return { error: 'Invalid or oversized font payload (max 6 MB)' }
      }
      out.fontName = cleanName
      out.fontBase64 = b64
    }
    if (!Object.keys(out).length) {
      return { error: 'Provide at least one key, extension URL, backup, or font' }
    }
    return { payload: out }
  }
  return { error: 'Unsupported drop command' }
}

/** Generate a strong URL-safe Bearer token. */
export function generateRemoteToken () {
  return `shiro-${crypto.randomBytes(18).toString('base64url')}`
}

/**
 * Derive a read/search-only sub-token for proxying the PC's embedded Local Search Index
 * to paired TV/mobile clients without exposing the master Remote Host admin token to
 * sandboxed extension workers.
 * @param {string} masterToken
 */
export function deriveIndexProxyToken (masterToken) {
  const key = String(masterToken || '').trim()
  if (!key) return ''
  return crypto.createHmac('sha256', key).update('shiro-remote-index-v1').digest('hex').slice(0, 32)
}

/**
 * Derive a read-only stream-scoped token from the PC's master admin token so HLS `.m3u8` playlists
 * and `<video src="...?token=">` URLs never expose full Remote Host admin access.
 * @param {string} masterToken
 */
export function deriveStreamToken (masterToken) {
  const key = String(masterToken || '').trim()
  if (!key) return ''
  return crypto.createHmac('sha256', key).update('shiro-remote-stream-v1').digest('hex').slice(0, 32)
}

function isAllowedIndexProxyRequest (method, subPath) {
  const m = String(method || '').toUpperCase()
  const p = String(subPath || '')
  if (m === 'POST') return p === '/requests' || p === '/rank' || p === '/rank/stream'
  if (m === 'GET' || m === 'HEAD') {
    if (p === '/health.json' || p === '/site.json' || p === '/index.json' || p === '/latest.json') return true
    return /^\/anime\/anilist\/[0-9]{1,9}(?:\/[A-Za-z0-9._-]{1,40})?\.(?:json|stream)$/.test(p)
  }
  return false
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
 * Create Shiro PC's embedded Remote Companion HTTP server.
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
  let serverName = String(opts.serverName || os.hostname() || 'Shiro PC').trim().slice(0, 80)
  let token = String(opts.token || '').trim() || generateRemoteToken()
  let allowRemoteDelete = opts.allowRemoteDelete !== false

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
  /** Synced library snapshot (offline watchlist, in-app notes, watch calendar, deletions, progress resets). */
  let profileSnapshot = { updatedAt: 0, settings: {}, localList: null, progressResets: {}, watchCalendar: null, localNotes: null }
  /** Active authenticated SSE connections (`GET /remote/v1/events`). */
  /** @type {Map<string, { id: string, res: http.ServerResponse, deviceId: string, deviceName: string, deviceKind: string, connectedAt: number, heartbeat: any }>} */
  const sseClients = new Map()
  const MAX_SSE_CLIENTS = 24
  /** Short-lived QR companion drop sessions (`POST /remote/v1/drop/sessions`). */
  /** @type {Map<string, { token: string, targetDeviceId: string, deviceName: string, deviceKind: string, mode: 'subtitle' | 'all', episodeId: string, episodeLabel: string, supportsFontImport: boolean, createdAt: number, expiresAt: number }>} */
  const dropSessions = new Map()
  /** @type {Map<string, { count: number, resetAt: number }>} */
  const dropSendRates = new Map()
  /** Last reported active playback for 1-tap cross-device handoff ("Continue from TV/PC"). */
  let lastHandoff = null
  const ALLOWED_CAST_COMMANDS = new Set([
    'play', 'pause', 'toggle', 'seek', 'seekRelative', 'volume', 'mute',
    'next', 'prev', 'stop', 'search', 'openShow', 'playEpisode',
    'playRelease', 'dpad', 'subtitles', 'audioTrack', 'menu',
    'addSubtitle', 'pasteText', 'importConfig'
  ])

  function cleanupDropSessions () {
    const now = nowFn()
    for (const [k, s] of dropSessions) {
      if (!s || now >= s.expiresAt) dropSessions.delete(k)
    }
  }

  function findDropSession (rawToken) {
    cleanupDropSessions()
    const clean = String(rawToken || '').trim()
    if (!clean) return null
    for (const [tok, sess] of dropSessions) {
      if (constantTimeEqual(clean, tok)) return sess
    }
    return null
  }

  function createDropSession (raw = {}) {
    cleanupDropSessions()
    while (dropSessions.size >= MAX_DROP_SESSIONS) {
      const oldest = dropSessions.keys().next().value
      if (oldest) dropSessions.delete(oldest)
      else break
    }
    const dropToken = crypto.randomBytes(18).toString('base64url')
    const now = nowFn()
    const ttlMs = Math.max(60_000, Math.min(30 * 60_000, Number(raw.ttlMs) || DROP_SESSION_TTL_MS))
    const session = {
      token: dropToken,
      targetDeviceId: typeof raw.targetDeviceId === 'string' ? raw.targetDeviceId.trim().slice(0, 80) : '',
      deviceName: String(raw.deviceName || 'TV').trim().slice(0, 80) || 'TV',
      deviceKind: ['tv', 'mobile', 'desktop'].includes(String(raw.deviceKind || '').toLowerCase())
        ? String(raw.deviceKind).toLowerCase()
        : 'tv',
      mode: raw.mode === 'all' ? 'all' : 'subtitle',
      episodeId: typeof raw.episodeId === 'string' ? raw.episodeId.trim().slice(0, 64) : '',
      episodeLabel: typeof raw.episodeLabel === 'string' ? raw.episodeLabel.trim().slice(0, 160) : '',
      supportsFontImport: raw.supportsFontImport === true,
      createdAt: now,
      expiresAt: now + ttlMs
    }
    dropSessions.set(dropToken, session)
    return session
  }

  const MAX_LOCAL_LIST_BYTES = 2 * 1024 * 1024
  const MAX_SSE_BUFFER_BYTES = 4 * 1024 * 1024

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
    'titleLang', 'presetTheme', 'chineseAnime',
    'adult', 'cards', 'cardAudio', 'homeSections',
    'spoilers', 'spoilerStatus',
    'rssAutoplay', 'rssAutofile', 'torrentAutoScrape',
    'aniNotify',
    'seasonal'
  ])
  const ALLOWED_SYNC_SEASONAL_KEYS = new Set([
    'listStatuses', 'groups', 'groupPriority', 'groupLadderStepMins',
    'lastGroupWaitMins', 'blacklistGroups', 'trustedGroups',
    'untrustedDownloads', 'allowRemake', 'resolution', 'autoGrabSize',
    'catchUpSort'
  ])
  const MAX_SYNC_SETTINGS_BYTES = 128 * 1024
  const MAX_SHOW_TRACK_PREFS = 500

  function sanitizeStringArray (arr, maxItems = 100, maxLen = 80) {
    if (!Array.isArray(arr)) return null
    return arr.filter((x) => typeof x === 'string' && x.trim()).slice(0, maxItems).map((x) => x.trim().slice(0, maxLen))
  }

  function sanitizeSyncedSeasonal (raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const out = Object.create(null)
    for (const [k, v] of Object.entries(raw)) {
      if (UNSAFE_KEYS.has(k) || !ALLOWED_SYNC_SEASONAL_KEYS.has(k) || v === undefined) continue
      if (k === 'listStatuses' || k === 'groups' || k === 'blacklistGroups' || k === 'trustedGroups') {
        const clean = sanitizeStringArray(v)
        if (clean) out[k] = clean
      } else if (k === 'groupLadderStepMins' || k === 'lastGroupWaitMins') {
        const n = Number(v)
        if (Number.isFinite(n) && n >= 0 && n <= 10080) out[k] = Math.round(n)
      } else if (k === 'allowRemake') {
        if (typeof v === 'boolean') out[k] = v
      } else if (typeof v === 'string' && v.length <= 64) {
        out[k] = v
      }
    }
    return Object.keys(out).length ? out : null
  }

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
      if (k === 'seasonal') {
        const s = sanitizeSyncedSeasonal(v)
        if (s) out[k] = s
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
    const watchCalendar = sanitizeWatchCalendar(raw.watchCalendar)
    const localNotes = sanitizeLocalNotes(raw.localNotes)
    return { updatedAt, settings, localList, progressResets, watchCalendar, localNotes }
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
    const mergedWatchCalendar = mergeWatchCalendars(profileSnapshot.watchCalendar, clean.watchCalendar).watchCalendar
    const mergedLocalNotes = mergeLocalNotes(profileSnapshot.localNotes, clean.localNotes).localNotes
    const nextUpdatedAt = preserveTimestamp
      ? clean.updatedAt
      : Math.max(nowFn(), profileSnapshot.updatedAt + 1)
    profileSnapshot = {
      updatedAt: nextUpdatedAt,
      settings: mergedSettings,
      localList: mergedLocalList,
      progressResets: mergedProgressResets,
      watchCalendar: mergedWatchCalendar,
      localNotes: mergedLocalNotes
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
        serverKind: 'shiro-pc',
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
    dropSessions.clear()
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
      const mimeType = videoMimeType(filePath)
      if (mimeType === 'application/octet-stream') continue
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
        mimeType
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
      handoff: lastHandoff,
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
    if (constantTimeEqual(provided, token)) return true
    if (allowQueryToken) {
      const streamTok = deriveStreamToken(token)
      if (streamTok && constantTimeEqual(provided, streamTok)) return true
    }
    return false
  }

  function getLocalIndexBaseUrl () {
    if (typeof opts.getLocalIndexUrl !== 'function') return ''
    try {
      const raw = String(opts.getLocalIndexUrl() || '').trim().replace(/\/+$/, '')
      if (!raw) return ''
      const u = new URL(raw)
      if (u.protocol !== 'http:') return ''
      const isLoopback = u.hostname === '127.0.0.1' || u.hostname === 'localhost'
      if (!isLoopback && !isTailscaleIPv4(u.hostname)) return ''
      if (u.pathname !== '/') return '' // a private server with a key in its path, while the index here is not running: without the path it answers nothing
      return u.origin
    } catch {
      return ''
    }
  }

  function getLocalIndexDescriptor () {
    const base = getLocalIndexBaseUrl()
    const idxTok = base ? deriveIndexProxyToken(token) : ''
    return {
      available: Boolean(base && idxTok),
      proxyPath: (base && idxTok) ? `/remote/v1/index/${idxTok}` : ''
    }
  }

  function proxyLocalIndexRequest (req, res, urlObj, subPath, localBase) {
    return new Promise((resolve) => {
      let targetUrl
      try {
        targetUrl = new URL(`${subPath}${urlObj.search || ''}`, `${localBase}/`)
      } catch {
        sendJson(req, res, 400, { ok: false, error: 'Invalid index path' })
        return resolve()
      }
      const method = String(req.method || 'GET').toUpperCase()
      const headers = { accept: req.headers.accept || '*/*' }
      if (method === 'POST' && req.headers['content-type']) {
        headers['content-type'] = req.headers['content-type']
      }
      if (req.headers['x-shiro-index']) headers['x-shiro-index'] = String(req.headers['x-shiro-index']) // which indexes it has come through

      const forward = (bodyBuf = null) => {
        if (bodyBuf) headers['content-length'] = String(bodyBuf.length)
        const transport = targetUrl.protocol === 'https:' ? https : http
        const upstream = transport.request({
          protocol: targetUrl.protocol,
          hostname: targetUrl.hostname,
          port: targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80),
          path: `${targetUrl.pathname}${targetUrl.search}`,
          method,
          headers,
          timeout: 65_000
        }, (upRes) => {
          setCorsHeaders(req, res)
          res.setHeader('Access-Control-Expose-Headers', 'x-local-stale, x-local-source, x-local-built-at, x-local-seed-at')
          const outHeaders = {}
          const passHeaders = ['content-type', 'content-length', 'cache-control', 'x-local-stale', 'x-local-source', 'x-local-built-at', 'x-local-seed-at', 'x-accel-buffering']
          for (const h of passHeaders) {
            if (upRes.headers[h] != null) outHeaders[h] = upRes.headers[h]
          }
          res.writeHead(upRes.statusCode || 502, outHeaders)
          if (method === 'HEAD') {
            upRes.resume()
            res.end()
            return resolve()
          }
          upRes.pipe(res)
          upRes.on('end', resolve)
          upRes.on('error', () => {
            try { if (!res.writableEnded) res.end() } catch {}
            resolve()
          })
        })
        upstream.on('timeout', () => {
          upstream.destroy(new Error('Upstream local index timed out'))
        })
        upstream.on('error', () => {
          if (!res.headersSent) sendJson(req, res, 502, { ok: false, error: 'PC search index is unavailable' })
          else { try { res.end() } catch {} }
          resolve()
        })
        res.on('close', () => {
          try { if (!res.writableEnded) upstream.destroy() } catch {}
        })
        if (bodyBuf && bodyBuf.length) upstream.write(bodyBuf)
        upstream.end()
      }

      if (method === 'POST') {
        const chunks = []
        let total = 0
        const MAX_PROXY_POST = 512 * 1024
        req.on('data', (chunk) => {
          total += chunk.length
          if (total > MAX_PROXY_POST) {
            req.destroy()
            if (!res.headersSent) sendJson(req, res, 413, { ok: false, error: 'Request body too large' })
            resolve()
            return
          }
          chunks.push(chunk)
        })
        req.on('end', () => {
          if (res.headersSent) return
          forward(Buffer.concat(chunks))
        })
        req.on('error', () => {
          if (!res.headersSent) sendJson(req, res, 400, { ok: false, error: 'Invalid request body' })
          resolve()
        })
      } else {
        forward(null)
      }
    })
  }

  const readJsonBody = (req, maxBytes = MAX_JSON_BODY_BYTES) => readJsonBodyShared(req, maxBytes, 'Invalid JSON body')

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

      if (parts[0] !== 'remote' || parts[1] !== 'v1') {
        return sendJson(req, res, 404, { ok: false, error: 'not found' })
      }

      // 1. Unauthenticated discovery / info (non-identifying metadata only; LAN/Tailscale/MAC live on authenticated /status & /pair)
      if ((req.method === 'GET' || req.method === 'HEAD') && parts.length === 3 && parts[2] === 'info') {
        const st = getStatus()
        return sendJson(req, res, 200, {
          ok: true,
          protocol: PROTOCOL_VERSION,
          serverKind: 'shiro-pc',
          serverName,
          appState: 'running',
          capabilities: {
            wakeApp: true,
            download: typeof opts.onDownloadRequest === 'function',
            downloadControl: typeof opts.onDownloadAction === 'function',
            screenshots: typeof opts.onSaveScreenshot === 'function',
            stream: true,
            pairing: true,
            progress: true,
            events: true,
            profile: true,
            accounts: true,
            cast: true,
            drop: true,
            subtitleProxy: true,
            subtitleSync: typeof opts.hasSubtitleSync === 'function' ? Boolean(opts.hasSubtitleSync()) : typeof opts.onSyncSubtitle === 'function',
            saveSidecar: typeof opts.onSaveSidecarSubtitle === 'function',
            wol: Boolean(st.mac),
            transcode: Boolean(detectFfmpegPath()),
            fmp4: Boolean(detectFfmpegPath()),
            hls: Boolean(detectFfmpegPath()),
            embeddedSubtitles: Boolean(detectFfmpegPath()),
            localIndex: Boolean(getLocalIndexBaseUrl()),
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
          serverKind: 'shiro-pc',
          serverName,
          token,
          lanUrl: st.lanUrl || null,
          tailscaleUrl: st.tailscaleAttached ? st.tailscaleUrl : null,
          mac: st.mac || null
        })
      }

      // 2b. Capability-scoped QR Companion Drop web page & upload (`GET /remote/v1/drop/:token`, `POST /remote/v1/drop/:token/send`)
      if (parts[2] === 'drop' && parts[3] && parts[3] !== 'sessions') {
        const dropTok = decodeURIComponent(parts[3])
        if ((req.method === 'GET' || req.method === 'HEAD') && parts.length === 4) {
          const session = findDropSession(dropTok)
          const html = session
            ? renderDropPageHtml({ ...session, serverName })
            : renderDropExpiredHtml({ serverName })
          const buf = Buffer.from(html, 'utf8')
          res.writeHead(session ? 200 : 410, {
            'content-type': 'text/html; charset=utf-8',
            'content-length': buf.length,
            'cache-control': 'no-store',
            'referrer-policy': 'no-referrer',
            'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'"
          })
          if (req.method === 'HEAD') res.end()
          else res.end(buf)
          return
        }
        if (req.method === 'POST' && parts.length === 5 && parts[4] === 'send') {
          const clientKey = String(req.socket?.remoteAddress || 'unknown')
          const now = nowFn()
          if (dropSendRates.size > 100) {
            for (const [k, v] of dropSendRates) {
              if (!v || now >= v.resetAt) dropSendRates.delete(k)
            }
          }
          const rate = dropSendRates.get(clientKey)
          if (rate && now < rate.resetAt && rate.count >= DROP_SEND_MAX_REQS) {
            return sendJson(req, res, 429, { ok: false, error: 'Too many requests. Wait a moment and try again.' })
          }
          const session = findDropSession(dropTok)
          if (!session) {
            return sendJson(req, res, 410, { ok: false, error: 'This link has expired. Open Send from Phone on your TV for a fresh code.' })
          }
          dropSendRates.set(clientKey, rate && now < rate.resetAt
            ? { count: rate.count + 1, resetAt: rate.resetAt }
            : { count: 1, resetAt: now + DROP_SEND_WINDOW_MS })
          const body = await readJsonBody(req, MAX_DROP_BODY_BYTES)
          const kind = String(body?.kind || '').trim()
          const command = kind === 'subtitle' ? 'addSubtitle' : (kind === 'pasteText' ? 'pasteText' : (kind === 'importConfig' ? 'importConfig' : ''))
          if (!command) {
            return sendJson(req, res, 400, { ok: false, error: 'Unsupported upload kind' })
          }
          const checked = sanitizeCompanionDropPayload(command, {
            ...body,
            ...(command === 'addSubtitle' && session.episodeId ? { remoteEpisodeId: session.episodeId } : {})
          })
          if (checked.error) return sendJson(req, res, 400, { ok: false, error: checked.error })

          let savedSidecar = false
          if (command === 'addSubtitle' && checked.payload.saveSidecar && session.episodeId && typeof opts.onSaveSidecarSubtitle === 'function') {
            const epEntry = episodesById.get(session.episodeId)
            if (epEntry) {
              const saveRes = await opts.onSaveSidecarSubtitle({
                entry: epEntry,
                name: checked.payload.name,
                content: checked.payload.content
              }).catch(() => null)
              if (saveRes?.ok) savedSidecar = true
            }
          }

          const castEvent = {
            id: crypto.randomUUID(),
            fromDeviceName: 'Phone Browser',
            command,
            payload: checked.payload,
            sentAt: nowFn()
          }
          const delivered = broadcastSse('cast', castEvent, (c) => {
            if (session.targetDeviceId) return c.deviceId === session.targetDeviceId
            return c.deviceKind === session.deviceKind
          })
          if (!delivered) {
            return sendJson(req, res, 404, { ok: false, error: `${session.deviceName} is not connected right now. Keep Shiro open on your TV.` })
          }
          return sendJson(req, res, 200, { ok: true, delivered, savedSidecar, id: castEvent.id })
        }
        return sendJson(req, res, 404, { ok: false, error: 'not found' })
      }

      // 3a. HLS session teardown (`DELETE /remote/v1/stream/{id}/hls?session=...` or `POST .../hls/stop`)
      if (
        ((req.method === 'DELETE' && parts.length === 5 && parts[4] === 'hls') ||
          (req.method === 'POST' && parts.length === 6 && parts[4] === 'hls' && parts[5] === 'stop')) &&
        parts[2] === 'stream' && parts[3]
      ) {
        if (!isAuthorized(req, urlObj, true)) {
          return sendJson(req, res, 401, { ok: false, error: 'Unauthorized' })
        }
        const sessionId = String(urlObj.searchParams.get('session') || '').trim()
        const stopped = stopHlsSession(sessionId, parts[3])
        return sendJson(req, res, 200, { ok: true, stopped })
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
          const format = String(urlObj.searchParams.get('format') || '').toLowerCase() === 'mp4' ? 'mp4' : 'matroska'
          const rawAudio = Number(urlObj.searchParams.get('audioTrack'))
          const audioTrack = Number.isInteger(rawAudio) && rawAudio >= 0 && rawAudio < 64 ? rawAudio : 0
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
            const ok = streamTranscodedEpisode(req, res, safePath, { quality, startSec, format, audioTrack, onDone: releaseTranscode })
            if (ok) {
              if (req.method === 'HEAD') releaseTranscode()
              return
            }
            releaseTranscode()
          }
          return await serveStream(req, res, entry)
        }
        if (parts.length === 6 && parts[4] === 'hls') {
          const leaf = parts[5]
          if (leaf === 'index.m3u8') {
            const rawQ = String(urlObj.searchParams.get('quality') || 'tv-compat').toLowerCase()
            const quality = (rawQ === '720p' || rawQ === '480p' || rawQ === 'tv-compat') ? rawQ : 'tv-compat'
            const rawAudio = Number(urlObj.searchParams.get('audioTrack'))
            const audioTrack = Number.isInteger(rawAudio) && rawAudio >= 0 && rawAudio < 64 ? rawAudio : 0
            const rawStart = Number(urlObj.searchParams.get('start'))
            const startSec = Number.isFinite(rawStart) && rawStart > 0 ? Math.min(Math.floor(rawStart), 86400) : 0
            if (!detectFfmpegPath()) return sendJson(req, res, 503, { ok: false, error: 'FFmpeg unavailable for HLS transcoding' })
            const safePath = await resolveAllowedVideoPath(entry.path)
            if (!safePath) return sendJson(req, res, 404, { ok: false, error: 'File no longer available' })
            // Never spawn an FFmpeg transcode session just to answer a HEAD probe.
            if (req.method === 'HEAD') {
              setCorsHeaders(req, res)
              res.writeHead(200, {
                'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
                'cache-control': 'no-store',
                'x-shiro-transcode': quality,
                'x-shiro-format': 'hls'
              })
              res.end()
              return
            }
            const releaseHls = acquireStreamPath(safePath)
            const hls = await ensureHlsSession(safePath, { episodeId: parts[3], quality, startSec, audioTrack, onDone: releaseHls }).catch(() => null)
            if (!hls) {
              releaseHls()
              return sendJson(req, res, 502, { ok: false, error: 'Failed to start HLS transcoding session' })
            }
            // Emit read-only stream-scoped token in rewritten segment URLs (never leaks PC master admin token, works for Bearer-header callers too).
            const streamTok = deriveStreamToken(token)
            const rewritten = rewriteHlsPlaylist(hls.playlist, { sessionId: hls.session.sessionId, token: streamTok })
            const buf = Buffer.from(rewritten, 'utf8')
            setCorsHeaders(req, res)
            res.writeHead(200, {
              'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
              'content-length': buf.length,
              'cache-control': 'no-store',
              'access-control-expose-headers': 'x-shiro-hls-session, x-shiro-format, x-shiro-encoder',
              'x-shiro-transcode': hls.session.quality,
              'x-shiro-format': 'hls',
              'x-shiro-encoder': hls.session.encoder,
              'x-shiro-hls-session': hls.session.sessionId
            })
            res.end(buf)
            return
          }
          const sessionId = String(urlObj.searchParams.get('session') || '').trim()
          const resolved = resolveHlsSegmentPath(sessionId, leaf, parts[3])
          if (!resolved) return sendJson(req, res, 404, { ok: false, error: 'HLS segment not found' })
          const segStat = await stat(resolved.filePath).catch(() => null)
          if (!segStat || !segStat.isFile()) return sendJson(req, res, 404, { ok: false, error: 'HLS segment unavailable' })
          setCorsHeaders(req, res)
          res.writeHead(200, {
            'content-type': 'video/mp2t',
            'content-length': segStat.size,
            'cache-control': 'private, max-age=3600'
          })
          if (req.method === 'HEAD') {
            res.end()
            return
          }
          const rs = fs.createReadStream(resolved.filePath)
          req.on('close', () => { try { rs.destroy() } catch {} })
          rs.on('error', () => { try { res.end() } catch {} })
          rs.pipe(res)
          return
        }
        if (parts.length === 5 && parts[4] === 'probe') {
          const safePath = await resolveAllowedVideoPath(entry.path)
          if (!safePath) return sendJson(req, res, 404, { ok: false, error: 'File no longer available' })
          const [probe, sidecars] = await Promise.all([
            probeEpisodeMedia(safePath).catch(() => null),
            listSiblingSubtitles(safePath).catch(() => [])
          ])
          return sendJson(req, res, 200, {
            ok: true,
            probed: Boolean(probe),
            duration: probe?.duration || 0,
            container: probe?.container || '',
            video: probe?.video || [],
            audio: probe?.audio || [],
            subtitles: probe?.subtitles || [],
            fonts: probe?.fonts || [],
            chapters: probe?.chapters || [],
            sidecarSubtitles: sidecars.map((s) => ({ index: s.index, name: s.name, ext: s.ext }))
          })
        }
        if (parts.length === 6 && parts[4] === 'embedded-sub') {
          const idx = Number(parts[5])
          if (!Number.isInteger(idx) || idx < 0 || idx >= 128) return sendJson(req, res, 400, { ok: false, error: 'Invalid subtitle index' })
          const safePath = await resolveAllowedVideoPath(entry.path)
          if (!safePath) return sendJson(req, res, 404, { ok: false, error: 'File no longer available' })
          const fmt = String(urlObj.searchParams.get('format') || 'ass').toLowerCase() === 'vtt' ? 'webvtt' : 'ass'
          const text = await extractEmbeddedSubtitle(safePath, idx, { format: fmt }).catch(() => null)
          if (text == null) return sendJson(req, res, 404, { ok: false, error: 'Embedded subtitle unavailable' })
          const buf = Buffer.from(text, 'utf8')
          setCorsHeaders(req, res)
          res.writeHead(200, {
            'content-type': fmt === 'webvtt' ? 'text/vtt; charset=utf-8' : 'text/plain; charset=utf-8',
            'content-length': buf.length,
            'cache-control': 'private, max-age=3600'
          })
          if (req.method === 'HEAD') res.end()
          else res.end(buf)
          return
        }
        if (parts.length === 6 && parts[4] === 'attachment') {
          const idx = Number(parts[5])
          if (!Number.isInteger(idx) || idx < 0 || idx >= 512) return sendJson(req, res, 400, { ok: false, error: 'Invalid attachment index' })
          const safePath = await resolveAllowedVideoPath(entry.path)
          if (!safePath) return sendJson(req, res, 404, { ok: false, error: 'File no longer available' })
          const buf = await extractEmbeddedAttachment(safePath, idx).catch(() => null)
          if (!buf) return sendJson(req, res, 404, { ok: false, error: 'Attachment unavailable' })
          setCorsHeaders(req, res)
          res.writeHead(200, {
            'content-type': 'application/octet-stream',
            'content-length': buf.length,
            'cache-control': 'private, max-age=3600'
          })
          if (req.method === 'HEAD') res.end()
          else res.end(buf)
          return
        }
        if (parts.length === 6 && parts[4] === 'subtitles') {
          const idx = Number(parts[5])
          if (!Number.isInteger(idx) || idx < 0) return sendJson(req, res, 400, { ok: false, error: 'Invalid subtitle index' })
          const safePath = await resolveAllowedVideoPath(entry.path)
          if (!safePath) return sendJson(req, res, 404, { ok: false, error: 'File no longer available' })
          const subs = await listSiblingSubtitles(safePath)
          const sub = subs[idx]
          if (!sub) return sendJson(req, res, 404, { ok: false, error: 'Subtitle not found' })
          // Sent as UTF-8 whatever the file was saved in: every player reads this answer as plain UTF-8 text.
          const buf = Buffer.from(decodeSubtitleBytes(await readFile(sub.path)), 'utf8')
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
        const deviceName = String(urlObj.searchParams.get('deviceName') || 'Shiro Device').trim().slice(0, 80)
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
          serverKind: 'shiro-pc',
          deviceId,
          updatedAt: libraryUpdatedAt,
          localIndex: getLocalIndexDescriptor(),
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

      // 3b. Capability-scoped Local Search Index proxy (`/remote/v1/index/:indexToken/...`)
      // Allows paired TV/mobile Release Matcher workers to query this PC's embedded local index
      // over the existing LAN/Tailscale Remote Host port without exposing the master admin token.
      if (parts.length >= 5 && parts[2] === 'index') {
        const expectedIndexToken = deriveIndexProxyToken(token)
        if (!expectedIndexToken || !constantTimeEqual(parts[3], expectedIndexToken)) {
          return sendJson(req, res, 401, { ok: false, error: 'Unauthorized' })
        }
        const subPath = '/' + parts.slice(4).join('/')
        if (!isAllowedIndexProxyRequest(req.method, subPath)) {
          return sendJson(req, res, 403, { ok: false, error: 'Endpoint not allowed on index proxy' })
        }
        const localBase = getLocalIndexBaseUrl()
        if (!localBase) {
          return sendJson(req, res, 503, { ok: false, error: 'PC search index is not running' })
        }
        return await proxyLocalIndexRequest(req, res, urlObj, subPath, localBase)
      }

      // 4. All other endpoints require Authorization: Bearer <token>
      if (!isAuthorized(req, urlObj, false)) {
        return sendJson(req, res, 401, { ok: false, error: 'Unauthorized' })
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && parts.length === 3 && parts[2] === 'status') {
        const st = getStatus()
        const localIndexDesc = getLocalIndexDescriptor()
        return sendJson(req, res, 200, {
          ok: true,
          protocol: PROTOCOL_VERSION,
          serverKind: 'shiro-pc',
          serverName,
          appState: 'running',
          lanUrl: st.lanUrl || null,
          tailscaleUrl: st.tailscaleAttached ? st.tailscaleUrl : null,
          mac: st.mac || null,
          localIndex: localIndexDesc,
          capabilities: {
            wakeApp: true,
            download: typeof opts.onDownloadRequest === 'function',
            downloadControl: typeof opts.onDownloadAction === 'function',
            screenshots: typeof opts.onSaveScreenshot === 'function',
            stream: true,
            pairing: true,
            progress: true,
            events: true,
            profile: true,
            accounts: true,
            cast: true,
            drop: true,
            subtitleProxy: true,
            subtitleSync: typeof opts.hasSubtitleSync === 'function' ? Boolean(opts.hasSubtitleSync()) : typeof opts.onSyncSubtitle === 'function',
            saveSidecar: typeof opts.onSaveSidecarSubtitle === 'function',
            wol: Boolean(st.mac),
            transcode: Boolean(detectFfmpegPath()),
            fmp4: Boolean(detectFfmpegPath()),
            hls: Boolean(detectFfmpegPath()),
            embeddedSubtitles: Boolean(detectFfmpegPath()),
            localIndex: localIndexDesc.available,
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
          emitStatus()
          return sendJson(req, res, 200, { ok: true, handoff: null })
        }
        const remoteEpisodeId = typeof body?.remoteEpisodeId === 'string' ? body.remoteEpisodeId.trim().slice(0, 64) : ''
        lastHandoff = {
          mediaId,
          episode: Number.isFinite(episode) && episode >= 0 ? episode : 1,
          title: String(body?.title || '').trim().slice(0, 140),
          ...(remoteEpisodeId ? { remoteEpisodeId } : {}),
          currentTime: Math.max(0, Number(body?.currentTime) || 0),
          duration: Math.max(0, Number(body?.duration) || 0),
          paused: Boolean(body?.paused),
          deviceId: String(body?.deviceId || '').trim().slice(0, 80),
          deviceName: String(body?.deviceName || 'Shiro Device').trim().slice(0, 80),
          deviceKind: String(body?.deviceKind || 'desktop').trim().slice(0, 24),
          updatedAt: nowFn()
        }
        broadcastSse('handoff', { handoff: lastHandoff }, (c) => !lastHandoff.deviceId || c.deviceId !== lastHandoff.deviceId)
        emitStatus()
        return sendJson(req, res, 200, { ok: true, handoff: lastHandoff })
      }

      if (req.method === 'POST' && parts.length === 4 && parts[2] === 'drop' && parts[3] === 'sessions') {
        const body = await readJsonBody(req, 16 * 1024)
        const session = createDropSession(body || {})
        const st = getStatus()
        const reachableTailscale = st.tailscaleAttached ? st.tailscaleUrl : ''
        const primaryBase = st.lanUrl || reachableTailscale || st.localUrl
        const tailscaleBase = reachableTailscale && reachableTailscale !== primaryBase ? reachableTailscale : ''
        const dropPath = `/remote/v1/drop/${encodeURIComponent(session.token)}`
        return sendJson(req, res, 200, {
          ok: true,
          token: session.token,
          url: `${primaryBase}${dropPath}`,
          fallbackUrl: tailscaleBase ? `${tailscaleBase}${dropPath}` : '',
          expiresAt: session.expiresAt
        })
      }

      if (req.method === 'DELETE' && parts.length === 5 && parts[2] === 'drop' && parts[3] === 'sessions') {
        const existing = findDropSession(decodeURIComponent(parts[4]))
        if (existing) dropSessions.delete(existing.token)
        return sendJson(req, res, 200, { ok: true })
      }

      if (req.method === 'POST' && parts.length === 4 && parts[2] === 'subtitles' && parts[3] === 'fetch') {
        const body = await readJsonBody(req, 16 * 1024)
        const checked = isAllowedSubtitleProxyUrl(body?.url)
        if (!checked.ok) return sendJson(req, res, 400, { ok: false, error: checked.error })
        const outHeaders = { accept: '*/*' }
        if (body?.headers && typeof body.headers === 'object') {
          for (const [k, v] of Object.entries(body.headers)) {
            const lk = String(k || '').trim().toLowerCase()
            const val = String(v ?? '').trim()
            if (!val || /[\r\n\0]/.test(val)) continue
            if (lk === 'accept') outHeaders.accept = val.slice(0, 120)
            else if (lk === 'authorization' && (checked.host === 'jimaku.cc' || checked.host.endsWith('.jimaku.cc'))) {
              outHeaders.authorization = val.slice(0, 512)
            }
          }
        }
        const fetchImpl = typeof opts.subtitleFetch === 'function' ? opts.subtitleFetch : globalThis.fetch
        try {
          const upRes = await fetchImpl(checked.url, {
            method: 'GET',
            headers: outHeaders,
            signal: AbortSignal.timeout(15_000)
          })
          const buf = Buffer.from(await upRes.arrayBuffer())
          if (buf.byteLength > 15 * 1024 * 1024) {
            return sendJson(req, res, 413, { ok: false, error: 'Subtitle response exceeds 15 MB limit' })
          }
          return sendJson(req, res, 200, {
            ok: upRes.ok,
            status: upRes.status,
            statusText: upRes.statusText || '',
            contentType: String(upRes.headers?.get?.('content-type') || 'application/octet-stream'),
            bodyBase64: buf.toString('base64')
          })
        } catch (err) {
          return sendJson(req, res, 502, { ok: false, error: String(err?.message || err) })
        }
      }

      if (req.method === 'POST' && parts.length === 5 && parts[2] === 'stream' && parts[4] === 'sync-subtitle') {
        if (typeof opts.onSyncSubtitle !== 'function') {
          return sendJson(req, res, 501, { ok: false, error: 'Remote subtitle auto-sync is not enabled on this host' })
        }
        const entry = episodesById.get(parts[3])
        if (!entry) return sendJson(req, res, 404, { ok: false, error: 'Episode not found' })
        const safePath = await resolveAllowedVideoPath(entry.path)
        if (!safePath) return sendJson(req, res, 404, { ok: false, error: 'File no longer available' })
        const body = await readJsonBody(req, 7 * 1024 * 1024)
        const checked = sanitizeCompanionDropPayload('addSubtitle', {
          name: body?.subtitleName || 'Subtitle.ass',
          content: body?.subtitleContent || ''
        })
        if (checked.error) return sendJson(req, res, 400, { ok: false, error: checked.error })
        const result = await opts.onSyncSubtitle({
          videoPath: safePath,
          subtitleContent: checked.payload.content,
          subtitleName: checked.payload.name
        })
        if (!result?.ok) {
          return sendJson(req, res, 422, { ok: false, error: result?.error || 'Could not auto-sync subtitle', installHint: result?.installHint || '' })
        }
        return sendJson(req, res, 200, { ok: true, tool: result.tool || 'auto', content: result.content })
      }

      if (req.method === 'POST' && parts.length === 3 && parts[2] === 'cast') {
        const body = await readJsonBody(req, MAX_DROP_BODY_BYTES)
        const command = String(body?.command || '').trim()
        if (!ALLOWED_CAST_COMMANDS.has(command)) {
          return sendJson(req, res, 400, { ok: false, error: 'Unsupported cast command' })
        }
        const targetDeviceId = typeof body?.targetDeviceId === 'string' ? body.targetDeviceId.trim() : ''
        const targetKind = typeof body?.targetKind === 'string' ? body.targetKind.trim().toLowerCase() : ''
        const fromDeviceName = String(body?.fromDeviceName || 'Remote').trim().slice(0, 80)
        let payload = body?.payload && typeof body.payload === 'object' ? body.payload : {}
        let savedSidecar = false
        if (command === 'addSubtitle' || command === 'pasteText' || command === 'importConfig') {
          const checked = sanitizeCompanionDropPayload(command, payload)
          if (checked.error) return sendJson(req, res, 400, { ok: false, error: checked.error })
          payload = checked.payload
          if (command === 'addSubtitle' && payload.saveSidecar && payload.remoteEpisodeId && typeof opts.onSaveSidecarSubtitle === 'function') {
            const epEntry = episodesById.get(payload.remoteEpisodeId)
            if (epEntry) {
              const saveRes = await opts.onSaveSidecarSubtitle({
                entry: epEntry,
                name: payload.name,
                content: payload.content
              }).catch(() => null)
              if (saveRes?.ok) savedSidecar = true
            }
          }
        }
        const castEvent = {
          id: crypto.randomUUID(),
          fromDeviceName,
          command,
          payload,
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
        return sendJson(req, res, 200, { ok: true, delivered, savedSidecar, id: castEvent.id })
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
      if (res.headersSent) {
        try { res.end() } catch {}
        return
      }
      const code = Number(err?.status) || 500
      return sendJson(req, res, code, { ok: false, error: String(err?.message || err) })
    }
  }

  const listenOn = (bindHost, targetPort) =>
    listenHttpServer(handleRequest, bindHost, targetPort, (err) => log('server error:', err?.message || err))

  const closeServer = closeHttpServer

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
    cleanupOrphanHlsDirs().catch(() => {})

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
    dropSessions.clear()
    dropSendRates.clear()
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

  function notifyLocalIndexChange () {
    broadcastSse('localIndex', { localIndex: getLocalIndexDescriptor() })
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
    syncTailscaleListener,
    notifyLocalIndexChange
  }
}
