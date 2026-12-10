/**
 * Pure protocol and URL helpers for Shiru's Remote Companion API (`/remote/v1/...`).
 *
 * Shared by:
 * - Shiru PC as a Remote Host (`electron/src/main/remoteHost/server.js`)
 * - Custom servers built from `anime-release-index` (`src/live/remote-companion.mjs`)
 * - Shiru clients (Android TV, phones, desktop) sending downloads and streaming saved episodes back.
 *
 * Zero browser/Electron imports so it can be unit-tested directly in plain Node.
 */

/** Supported remote server protocol modes. */
export const REMOTE_SERVER_MODES = Object.freeze([
  'pc',
  'custom',
  'jellyfin',
  'emby',
  'plex',
  'webdav',
  'http-index'
])

const REMOTE_SERVER_MODE_SET = new Set(REMOTE_SERVER_MODES)
const VALID_SERVER_KINDS = new Set(['shiru-pc', 'anime-release-index', 'jellyfin', 'emby', 'plex', 'webdav', 'http-index'])

/** True when the mode speaks Shiru's own `/remote/v1/...` companion protocol. */
export function isShiruCompanionMode (mode) {
  return mode === 'pc' || mode === 'custom'
}

/** True when the mode requires an auth token / API key to connect. */
export function modeRequiresToken (mode) {
  return mode !== 'webdav' && mode !== 'http-index'
}

/** True when the mode uses optional HTTP Basic Auth (username + password). */
export function modeSupportsBasicAuth (mode) {
  return mode === 'webdav' || mode === 'http-index'
}

export const DEFAULT_REMOTE_SERVER_SETTINGS = Object.freeze({
  enabled: false,
  /** @type {'pc' | 'custom' | 'jellyfin' | 'emby' | 'plex' | 'webdav' | 'http-index'} */
  mode: 'pc',
  url: '',
  fallbackUrl: '',
  mac: '',
  wakeUrl: '',
  token: '',
  username: '',
  password: '',
  userId: '',
  serverName: '',
  serverKind: '',
  preferRemoteStream: true,
  syncProfile: true,
  syncSettings: false
})

/**
 * Validate an optional Remote Wake webhook/relay URL (`http://` or `https://`), preserving query params.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeWakeUrl (raw) {
  const text = String(raw || '').trim()
  if (!text) return ''
  try {
    const u = new URL(text)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    if (!u.hostname) return ''
    u.username = ''
    u.password = ''
    u.hash = ''
    return u.toString()
  } catch {
    return ''
  }
}

/**
 * Normalize a MAC address to `AA:BB:CC:DD:EE:FF` or return `''` if invalid.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeMacAddress (raw) {
  const hex = String(raw || '').trim().replace(/[^a-fA-F0-9]/g, '').toUpperCase()
  if (hex.length !== 12 || hex === '000000000000' || hex === 'FFFFFFFFFFFF') return ''
  return hex.match(/.{2}/g).join(':')
}

/**
 * Normalize and validate a remote server base URL (`http://` or `https://`).
 * Returns `''` for invalid or unsupported schemes.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeServerUrl (raw) {
  const text = String(raw || '').trim()
  if (!text) return ''
  try {
    const u = new URL(text)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    if (!u.hostname) return ''
    // Strip credentials, query, hash, and trailing slashes so paths compose cleanly.
    u.username = ''
    u.password = ''
    u.search = ''
    u.hash = ''
    const pathname = u.pathname.replace(/\/+$/, '')
    return `${u.origin}${pathname}`
  } catch {
    return ''
  }
}

/**
 * Normalize the persisted `settings.remoteServer` object with safe defaults.
 * @param {unknown} raw
 */
export function normalizeRemoteServerConfig (raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const mode = REMOTE_SERVER_MODE_SET.has(src.mode) ? src.mode : 'pc'
  const url = normalizeServerUrl(src.url)
  const rawFallback = normalizeServerUrl(src.fallbackUrl)
  const fallbackUrl = rawFallback && rawFallback !== url ? rawFallback : ''
  const mac = normalizeMacAddress(src.mac)
  const wakeUrl = normalizeWakeUrl(src.wakeUrl)
  const token = String(src.token || '').trim()
  const username = String(src.username || '').trim().slice(0, 120)
  const password = String(src.password || '').slice(0, 240)
  const userId = String(src.userId || '').trim().slice(0, 120)
  const serverName = String(src.serverName || '').trim().slice(0, 80)
  const serverKind = VALID_SERVER_KINDS.has(src.serverKind) ? src.serverKind : ''
  const deviceName = String(src.deviceName || '').trim().slice(0, 80)
  return {
    enabled: src.enabled === true,
    mode,
    url,
    fallbackUrl,
    mac,
    wakeUrl,
    token,
    username,
    password,
    userId,
    serverName,
    serverKind,
    deviceName,
    preferRemoteStream: src.preferRemoteStream !== false,
    autoWakeOnOpen: src.autoWakeOnOpen === true,
    syncProfile: src.syncProfile !== false,
    syncSettings: src.syncSettings === true,
    tvWolRelay: src.tvWolRelay === true
  }
}

/**
 * Whether a remote server is enabled and has the required address and credentials for its mode.
 * @param {unknown} raw
 * @returns {boolean}
 */
export function remoteServerConfigured (raw) {
  const cfg = normalizeRemoteServerConfig(raw)
  if (!cfg.enabled || !cfg.url) return false
  if (modeRequiresToken(cfg.mode)) return !!cfg.token
  return true
}

/**
 * Short display label for buttons & toasts ("PC", "Jellyfin", "Plex", "WebDAV", or the server name).
 * @param {unknown} rawCfg
 * @param {{ serverName?: string, serverKind?: string } | null} [liveState]
 * @returns {string}
 */
export function remoteServerDisplayLabel (rawCfg, liveState = null) {
  const cfg = normalizeRemoteServerConfig(rawCfg)
  const kind = liveState?.serverKind || cfg.serverKind || ''
  const name = String(liveState?.serverName || cfg.serverName || '').trim()
  if (kind === 'shiru-pc' || cfg.mode === 'pc') {
    return name && !/^shiru\b/i.test(name) ? name : 'PC'
  }
  if (name) return name
  if (cfg.mode === 'jellyfin' || kind === 'jellyfin') return 'Jellyfin'
  if (cfg.mode === 'emby' || kind === 'emby') return 'Emby'
  if (cfg.mode === 'plex' || kind === 'plex') return 'Plex'
  if (cfg.mode === 'webdav' || kind === 'webdav') return 'WebDAV'
  if (cfg.mode === 'http-index' || kind === 'http-index') return 'NAS'
  return 'server'
}

/**
 * Build an authenticated video stream URL for HTML5 `<video>` or libmpv/external players.
 * Optionally appends `&quality=720p|480p` (and `&start=<sec>`) for bandwidth-adaptive transcoding.
 * @param {string} baseUrl
 * @param {string} episodeId
 * @param {string} token
 * @param {{ quality?: 'original' | '720p' | '480p', startSec?: number }} [opts]
 * @returns {string}
 */
export function buildRemoteStreamUrl (baseUrl, episodeId, token, opts = {}) {
  const base = normalizeServerUrl(baseUrl)
  const id = encodeURIComponent(String(episodeId || '').trim())
  const tok = encodeURIComponent(String(token || '').trim())
  if (!base || !id || !tok) return ''
  let url = `${base}/remote/v1/stream/${id}?token=${tok}`
  const q = String(opts?.quality || '').toLowerCase()
  if (q === '720p' || q === '480p' || q === 'tv-compat') url += `&quality=${q}`
  const start = Number(opts?.startSec)
  if (Number.isFinite(start) && start > 0) url += `&start=${Math.floor(start)}`
  return url
}

/**
 * Build an authenticated sidecar subtitle URL for a remote episode.
 * @param {string} baseUrl
 * @param {string} episodeId
 * @param {number} subIndex
 * @param {string} token
 * @returns {string}
 */
export function buildRemoteSubtitleUrl (baseUrl, episodeId, subIndex, token) {
  const base = normalizeServerUrl(baseUrl)
  const id = encodeURIComponent(String(episodeId || '').trim())
  const idx = Number(subIndex)
  const tok = encodeURIComponent(String(token || '').trim())
  if (!base || !id || !Number.isInteger(idx) || idx < 0 || !tok) return ''
  return `${base}/remote/v1/stream/${id}/subtitles/${idx}?token=${tok}`
}

/**
 * Build a JSON request body for `POST /remote/v1/downloads`.
 * Supports both:
 * - Specific release hand-over (magnet, torrent URL, base64 `.torrent`, hash, NZB URL, fileIndexHints)
 * - Auto-pick episode hand-over (`anilistId` + `episode`, letting Shiru PC or `anime-release-index` pick the best release).
 *
 * @param {{
 *   media?: any,
 *   anilistId?: number,
 *   episode?: number | null,
 *   title?: string,
 *   result?: any,
 *   payloadId?: string | Uint8Array | null,
 *   payloadBase64?: string | null,
 *   route?: 'torrent' | 'nzb' | 'auto',
 *   served?: { episodes?: number[], opts?: any } | null
 * }} input
 */
export function buildRemoteDownloadPayload ({ media = null, anilistId = null, episode = null, title = '', result = null, payloadId = null, payloadBase64 = null, route = 'auto', served = null } = {}) {
  const id = Number(anilistId ?? media?.id)
  const ep = episode != null && Number.isFinite(Number(episode)) ? Number(episode) : null
  const showTitle = String(
    title ||
    media?.title?.userPreferred ||
    media?.title?.english ||
    media?.title?.romaji ||
    ''
  ).trim()

  const payload = {
    ...(Number.isSafeInteger(id) && id > 0 ? { anilistId: id } : {}),
    ...(ep != null && ep >= 0 ? { episode: ep } : {}),
    ...(showTitle ? { title: showTitle } : {}),
    route: route === 'nzb' || route === 'torrent' ? route : 'auto'
  }

  if (result && typeof result === 'object') {
    const hash = String(result.hash || '').trim().toLowerCase()
    if (/^[a-f0-9]{40}$/.test(hash)) payload.hash = hash
    const releaseName = String(result.title || result.name || '').trim()
    if (releaseName) payload.releaseName = releaseName
    if (typeof result.nzbUrl === 'string' && /^https?:\/\//i.test(result.nzbUrl)) {
      payload.nzbUrl = result.nzbUrl
    }
    if (typeof result.link === 'string') {
      if (/^magnet:/i.test(result.link)) payload.magnet = result.link
      else if (/^https?:\/\//i.test(result.link)) payload.torrentUrl = result.link
    }
  }

  if (typeof payloadId === 'string') {
    if (/^magnet:/i.test(payloadId)) payload.magnet = payloadId
    else if (/^https?:\/\//i.test(payloadId)) payload.torrentUrl = payloadId
  }
  if (typeof payloadBase64 === 'string' && payloadBase64.trim()) {
    payload.torrentBase64 = payloadBase64.trim()
  }

  if (Array.isArray(served?.episodes) && served.episodes.length) {
    payload.episodes = served.episodes.map(Number).filter((n) => Number.isFinite(n) && n >= 0)
  }
  if (Array.isArray(served?.opts?.fileIndexHints) && served.opts.fileIndexHints.length) {
    payload.fileIndexHints = served.opts.fileIndexHints
  }
  if (served?.opts?.extrasTarget) {
    payload.extrasTarget = true
    if (served.opts.extrasKind) payload.extrasKind = served.opts.extrasKind
  }
  if (Number.isFinite(Number(served?.opts?.seasonHint)) && Number(served.opts.seasonHint) > 0) {
    payload.seasonHint = Number(served.opts.seasonHint)
  }

  return payload
}

/**
 * Whether a remote episode entry covers `episode` (direct match or multi-episode `span`).
 * @param {{ episode?: number, span?: { first?: number, last?: number } | null }} entry
 * @param {number} episode
 * @returns {boolean}
 */
export function remoteEpisodeMatches (entry, episode) {
  const ep = Number(episode)
  if (!entry || !Number.isFinite(ep) || ep < 0) return false
  if (Number(entry.episode) === ep) return true
  const first = Number(entry.span?.first)
  const last = Number(entry.span?.last)
  if (Number.isFinite(first) && Number.isFinite(last) && ep >= first && ep <= last) return true
  return false
}

/**
 * Group remote library episodes by AniList media ID.
 * @param {Array<any>} episodes
 * @returns {Map<number, Array<any>>}
 */
export function indexRemoteEpisodesByMedia (episodes = []) {
  /** @type {Map<number, Array<any>>} */
  const map = new Map()
  for (const ep of episodes || []) {
    const id = Number(ep?.anilistId)
    if (!Number.isSafeInteger(id) || id <= 0) continue
    let list = map.get(id)
    if (!list) {
      list = []
      map.set(id, list)
    }
    list.push(ep)
  }
  for (const list of map.values()) {
    list.sort((a, b) => (Number(a.episode) || 0) - (Number(b.episode) || 0) || (Number(b.mtime) || 0) - (Number(a.mtime) || 0))
  }
  return map
}

/**
 * Find the best matching remote episode for `(anilistId, episode)`.
 * Prefers exact episode match over a multi-episode span, and newest `mtime` on ties.
 * @param {Array<any>} episodes
 * @param {number} anilistId
 * @param {number} episode
 * @returns {any | null}
 */
export function findRemoteEpisode (episodes, anilistId, episode) {
  const id = Number(anilistId)
  const ep = Number(episode)
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(ep) || ep < 0) return null
  const hits = (episodes || []).filter((e) => Number(e?.anilistId) === id && remoteEpisodeMatches(e, ep))
  if (!hits.length) return null
  hits.sort((a, b) => {
    const aExact = Number(a.episode) === ep && !a.span ? 0 : 1
    const bExact = Number(b.episode) === ep && !b.span ? 0 : 1
    if (aExact !== bExact) return aExact - bExact
    return (Number(b.mtime) || 0) - (Number(a.mtime) || 0)
  })
  return hits[0]
}

/**
 * Build a `shiru://pair?url=...&code=...` pairing URI for QR codes and clipboard hand-off.
 * Optionally includes `fallback` (Tailscale URL) and `mac` (Wake-on-LAN) for zero-typing setup.
 * @param {string} baseUrl
 * @param {string} code
 * @param {{ fallbackUrl?: string | null, mac?: string | null }} [extra]
 * @returns {string}
 */
export function buildPairingUri (baseUrl, code, extra = {}) {
  const base = normalizeServerUrl(baseUrl)
  const cleanCode = String(code || '').replace(/\s+/g, '')
  if (!base || !/^\d{6}$/.test(cleanCode)) return ''
  let uri = `shiru://pair?url=${encodeURIComponent(base)}&code=${cleanCode}`
  const fb = normalizeServerUrl(extra?.fallbackUrl)
  if (fb && fb !== base) uri += `&fallback=${encodeURIComponent(fb)}`
  const mac = normalizeMacAddress(extra?.mac)
  if (mac) uri += `&mac=${encodeURIComponent(mac)}`
  return uri
}

/**
 * Parse a `shiru://pair?url=...&code=...` URI.
 * @param {unknown} raw
 * @returns {{ url: string, code: string, fallbackUrl: string, mac: string } | null}
 */
export function parsePairingUri (raw) {
  const text = String(raw || '').trim()
  if (!/^shiru:\/\/pair\b/i.test(text)) return null
  try {
    const u = new URL(text)
    const url = normalizeServerUrl(u.searchParams.get('url'))
    const code = String(u.searchParams.get('code') || '').replace(/\s+/g, '')
    if (!url || !/^\d{6}$/.test(code)) return null
    const rawFb = normalizeServerUrl(u.searchParams.get('fallback'))
    const fallbackUrl = rawFb && rawFb !== url ? rawFb : ''
    const mac = normalizeMacAddress(u.searchParams.get('mac'))
    return { url, code, fallbackUrl, mac }
  } catch {
    return null
  }
}

/**
 * Validate and normalize a cross-device playback progress entry.
 * @param {any} raw
 * @returns {{ name: string, mediaId: number | null, episode: number | null, currentTime: number, safeduration: number, updatedAt: number } | null}
 */
export function sanitizeProgressEntry (raw) {
  if (!raw || typeof raw !== 'object') return null
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 300) : ''
  const mediaIdNum = Number(raw.mediaId)
  const mediaId = Number.isSafeInteger(mediaIdNum) && mediaIdNum > 0 ? mediaIdNum : null
  const epNum = raw.episode != null && raw.episode !== '' ? Number(raw.episode) : null
  const episode = epNum != null && Number.isFinite(epNum) && epNum >= 0 ? epNum : null
  const currentTime = Number(raw.currentTime)
  const safeduration = Number(raw.safeduration ?? raw.duration)
  const updatedAt = Number(raw.updatedAt) || Date.now()
  if ((!name && (mediaId == null || episode == null)) || !Number.isFinite(currentTime) || currentTime < 0 || !Number.isFinite(safeduration) || safeduration <= 0) {
    return null
  }
  return {
    name,
    mediaId,
    episode,
    currentTime: Math.min(currentTime, safeduration),
    safeduration,
    updatedAt: Math.max(0, Math.floor(updatedAt))
  }
}
