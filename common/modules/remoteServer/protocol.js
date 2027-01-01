/**
 * Pure protocol and URL helpers for Shiro's Remote Companion API (`/remote/v1/...`).
 *
 * Shared by:
 * - Shiro PC as a Remote Host (`electron/src/main/remoteHost/server.js`)
 * - Custom servers built from `anime-release-index` (`src/live/remote-companion.mjs`)
 * - Shiro clients (Android TV, phones, desktop) sending downloads and streaming saved episodes back.
 *
 * Zero browser/Electron imports so it can be unit-tested directly in plain Node.
 */

import { sanitizeProgressEntry as sanitizeLanProgressEntry } from '../lanSync/protocol.js'
import { episodeNumber } from '../anime/joinedFile.js'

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
const VALID_SERVER_KINDS = new Set(['shiro-pc', 'anime-release-index', 'jellyfin', 'emby', 'plex', 'webdav', 'http-index'])

/** Longest list of names (release groups and the like) kept in sync between devices; a longer one stays on its device. */
export const MAX_SYNCED_LIST = 1000

/**
 * Whether the list on this device stays when another one arrives: it is too long to be synced, or the one that arrived is its
 * beginning as a PC with an older Shiro cuts it (100 names of 80 letters).
 * @param {unknown} local
 * @param {unknown} incoming
 * @returns {boolean}
 */
export function keepsLocalList (local, incoming) {
  if (!Array.isArray(local) || !Array.isArray(incoming)) return false
  if (local.length > MAX_SYNCED_LIST) return true
  return incoming.length === 100 && local.length > 100 && incoming.every((name, i) => String(local[i]).trim().slice(0, 80) === name)
}

/** True when the mode speaks Shiro's own `/remote/v1/...` companion protocol. */
export function isShiroCompanionMode (mode) {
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

/**
 * Whether the server type that was detected replaces the one in the settings. A type picked by hand stays unless the viewer asks for
 * the detection, and a guess (a server that only says it wants a password) never replaces a type that takes one.
 * @param {{ mode?: string, modeChosen?: boolean } | null | undefined} cfg
 * @param {{ mode?: string, isGuess?: boolean } | null | undefined} detected
 * @param {{ isAsked?: boolean }} [opts]
 * @returns {boolean}
 */
export function takesDetectedMode (cfg, detected, { isAsked = false } = {}) {
  if (!detected?.mode || (cfg?.modeChosen === true && !isAsked)) return false
  return !(detected.isGuess && modeSupportsBasicAuth(cfg?.mode))
}

/**
 * The Remote Wake address to keep with a server address: the saved one wakes the saved server's PC and no other.
 * @param {{ url?: string, wakeUrl?: string } | null | undefined} saved @param {string} url
 */
export function wakeUrlFor (saved, url) {
  const originOf = (raw) => { try { return new URL(String(raw || '')).origin } catch { return '' } }
  return originOf(url) && originOf(url) === originOf(saved?.url) ? String(saved?.wakeUrl || '') : ''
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
  useRemoteIndex: false,
  syncProfile: true,
  syncSettings: false
})

/**
 * Validate an optional Remote Wake webhook/relay URL (`http://` or `https://`), preserving query params.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeWakeUrl (raw) {
  let text = String(raw || '').trim()
  if (!text) return ''
  // Accept bare `host:port` / `host:port/path` (e.g. `100.64.0.5:8790` from the Settings placeholder)
  // while still rejecting non-HTTP schemes like `javascript:alert(1)`.
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    if (/^(?:\[[0-9a-f:]+\]|[a-z0-9.-]+):\d{1,5}(?:[/?#].*)?$/i.test(text)) {
      text = `http://${text}`
    }
  }
  try {
    const u = new URL(text)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    if (!u.hostname) return ''
    u.username = ''
    u.password = ''
    u.hash = ''
    if (u.port === '8790' && (u.pathname === '' || u.pathname === '/')) {
      u.pathname = '/wake'
    }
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
    useRemoteIndex: src.useRemoteIndex === true,
    autoWakeOnOpen: src.autoWakeOnOpen === true,
    syncProfile: src.syncProfile !== false,
    syncSettings: src.syncSettings === true,
    tvWolRelay: src.tvWolRelay === true,
    modeChosen: src.modeChosen === true // the server type was picked by hand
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
 * Strip OS-generated default hostname prefixes (e.g. `DESKTOP-1CSKRO8` -> `1CSKRO8`,
 * `LAPTOP-9K2M4N1` -> `9K2M4N1`, `WIN-A1B2C3D4` -> `A1B2C3D4`, `PC-8F3A21` -> `8F3A21`,
 * plus trailing `.local`/`.lan`/`.home` mDNS suffixes) while preserving human-given names
 * such as `"Anna's Desktop"`, `"Living Room Desktop"`, `"Desktop-Office"`, or `"Desktop"`.
 *
 * @param {unknown} raw
 * @returns {string}
 */
export function shortDeviceLabel (raw) {
  let name = String(raw || '').trim()
  if (!name) return ''
  // Strip trailing mDNS/LAN domain suffix when a non-empty stem precedes it.
  const strippedDomain = name.replace(/\.(?:localdomain|local|lan|home)$/i, '').trim()
  if (strippedDomain) name = strippedDomain
  // Only strip single-token auto-generated OS machine IDs (no spaces).
  if (!/\s/.test(name)) {
    const match = /^(DESKTOP|LAPTOP|WIN|WORKSTATION|MININT|PC|ANDROID)[-_]([A-Za-z0-9]{4,16})$/i.exec(name)
    if (match) {
      const prefix = match[1]
      const suffix = match[2]
      const hasDigit = /\d/.test(suffix)
      const allCapsMachineCode = prefix === prefix.toUpperCase() && suffix === suffix.toUpperCase() && suffix.length >= 5 && suffix.length <= 12
      if (hasDigit || allCapsMachineCode) return suffix
    }
  }
  return name
}

/**
 * Short display label for buttons & toasts ("PC", "1CSKRO8", "Jellyfin", "Plex", "WebDAV", or the server name).
 * @param {unknown} rawCfg
 * @param {{ serverName?: string, serverKind?: string } | null} [liveState]
 * @returns {string}
 */
export function remoteServerDisplayLabel (rawCfg, liveState = null) {
  const cfg = normalizeRemoteServerConfig(rawCfg)
  const kind = liveState?.serverKind || cfg.serverKind || ''
  const name = shortDeviceLabel(liveState?.serverName || cfg.serverName || '')
  if (kind === 'shiro-pc' || cfg.mode === 'pc') {
    return name && !/^shiro\b/i.test(name) ? name : 'PC'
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
 * Optionally appends `&quality=720p|480p|tv-compat`, `&format=mp4`, `&audioTrack=<idx>`, and `&start=<sec>`.
 * @param {string} baseUrl
 * @param {string} episodeId
 * @param {string} token
 * @param {{ quality?: 'original' | '720p' | '480p' | 'tv-compat', startSec?: number, format?: 'matroska' | 'mp4', audioTrack?: number }} [opts]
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
  if (String(opts?.format || '').toLowerCase() === 'mp4') url += '&format=mp4'
  const audioIdx = Number(opts?.audioTrack)
  if (Number.isInteger(audioIdx) && audioIdx > 0 && audioIdx < 64) url += `&audioTrack=${audioIdx}`
  const start = Number(opts?.startSec)
  if (Number.isFinite(start) && start > 0) url += `&start=${Math.floor(start)}`
  return url
}

/**
 * Build an authenticated MPEG-TS HLS playlist URL (`/remote/v1/stream/{id}/hls/index.m3u8`)
 * for LG webOS (`hls.js` / native Starfish HLS) and browser HTML5 playback.
 * @param {string} baseUrl
 * @param {string} episodeId
 * @param {string} token
 * @param {{ quality?: '720p' | '480p' | 'tv-compat', startSec?: number, audioTrack?: number }} [opts]
 * @returns {string}
 */
export function buildRemoteHlsUrl (baseUrl, episodeId, token, opts = {}) {
  const base = normalizeServerUrl(baseUrl)
  const id = encodeURIComponent(String(episodeId || '').trim())
  const tok = encodeURIComponent(String(token || '').trim())
  if (!base || !id || !tok) return ''
  const rawQ = String(opts?.quality || 'tv-compat').toLowerCase()
  const q = (rawQ === '720p' || rawQ === '480p' || rawQ === 'tv-compat') ? rawQ : 'tv-compat'
  let url = `${base}/remote/v1/stream/${id}/hls/index.m3u8?token=${tok}&quality=${q}`
  const audioIdx = Number(opts?.audioTrack)
  if (Number.isInteger(audioIdx) && audioIdx > 0 && audioIdx < 64) url += `&audioTrack=${audioIdx}`
  const start = Number(opts?.startSec)
  if (Number.isFinite(start) && start > 0) url += `&start=${Math.floor(start)}`
  return url
}

/**
 * Build an authenticated media probe URL (`/remote/v1/stream/{id}/probe`) for HTML5/webOS clients.
 */
export function buildRemoteProbeUrl (baseUrl, episodeId, token) {
  const base = normalizeServerUrl(baseUrl)
  const id = encodeURIComponent(String(episodeId || '').trim())
  const tok = encodeURIComponent(String(token || '').trim())
  if (!base || !id || !tok) return ''
  return `${base}/remote/v1/stream/${id}/probe?token=${tok}`
}

/**
 * Build an authenticated embedded subtitle extraction URL (`/remote/v1/stream/{id}/embedded-sub/{idx}`).
 */
export function buildRemoteEmbeddedSubUrl (baseUrl, episodeId, subIndex, token, { format = 'ass' } = {}) {
  const base = normalizeServerUrl(baseUrl)
  const id = encodeURIComponent(String(episodeId || '').trim())
  const idx = Number(subIndex)
  const tok = encodeURIComponent(String(token || '').trim())
  if (!base || !id || !Number.isInteger(idx) || idx < 0 || !tok) return ''
  const fmt = format === 'vtt' ? '&format=vtt' : ''
  return `${base}/remote/v1/stream/${id}/embedded-sub/${idx}?token=${tok}${fmt}`
}

/**
 * Build an authenticated embedded font attachment URL (`/remote/v1/stream/{id}/attachment/{streamIndex}`).
 */
export function buildRemoteAttachmentUrl (baseUrl, episodeId, streamIndex, token) {
  const base = normalizeServerUrl(baseUrl)
  const id = encodeURIComponent(String(episodeId || '').trim())
  const idx = Number(streamIndex)
  const tok = encodeURIComponent(String(token || '').trim())
  if (!base || !id || !Number.isInteger(idx) || idx < 0 || !tok) return ''
  return `${base}/remote/v1/stream/${id}/attachment/${idx}?token=${tok}`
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
 * - Auto-pick episode hand-over (`anilistId` + `episode`, letting Shiro PC or `anime-release-index` pick the best release).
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
/**
 * Extract a lowercase 40-char hex infohash from a `magnet:` URI supporting both
 * 40-char hex and 32-char RFC 4648 base32 `urn:btih:` values.
 * @param {string} magnet
 * @returns {string}
 */
export function extractMagnetInfoHashHex (magnet) {
  const s = String(magnet || '')
  const m = s.match(/(?:\?|&)xt=urn:btih:([a-z2-7]{32}|[a-f0-9]{40})(?:&|$)/i)
  if (!m) return ''
  const raw = m[1]
  if (/^[a-f0-9]{40}$/i.test(raw)) return raw.toLowerCase()
  if (raw.length === 32 && /^[a-z2-7]{32}$/i.test(raw)) {
    const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
    let bits = 0
    let value = 0
    let hex = ''
    for (const ch of raw.toUpperCase()) {
      const idx = alpha.indexOf(ch)
      if (idx < 0) return ''
      value = (value << 5) | idx
      bits += 5
      while (bits >= 8) {
        bits -= 8
        hex += ((value >>> bits) & 0xff).toString(16).padStart(2, '0')
      }
    }
    return hex.length === 40 ? hex : ''
  }
  return ''
}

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
  if (episodeNumber(entry.episode) === ep) return true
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
 * Find all matching remote episodes for `(anilistId, episode)`.
 * Prefers exact episode matches over multi-episode spans, and newest `mtime` on ties.
 * @param {Array<any>} episodes
 * @param {number} anilistId
 * @param {number} episode
 * @returns {Array<any>}
 */
export function findRemoteEpisodes (episodes, anilistId, episode) {
  const id = Number(anilistId)
  const ep = Number(episode)
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(ep) || ep < 0) return []
  const hits = (episodes || []).filter((e) => Number(e?.anilistId) === id && remoteEpisodeMatches(e, ep))
  if (!hits.length) return []
  hits.sort((a, b) => {
    const aExact = Number(a.episode) === ep && !a.span ? 0 : 1
    const bExact = Number(b.episode) === ep && !b.span ? 0 : 1
    if (aExact !== bExact) return aExact - bExact
    return (Number(b.mtime) || 0) - (Number(a.mtime) || 0)
  })
  return hits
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
  return findRemoteEpisodes(episodes, anilistId, episode)[0] || null
}

/**
 * Build a `shiro://pair?url=...&code=...` pairing URI for QR codes and clipboard hand-off.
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
  let uri = `shiro://pair?url=${encodeURIComponent(base)}&code=${cleanCode}`
  const fb = normalizeServerUrl(extra?.fallbackUrl)
  if (fb && fb !== base) uri += `&fallback=${encodeURIComponent(fb)}`
  const mac = normalizeMacAddress(extra?.mac)
  if (mac) uri += `&mac=${encodeURIComponent(mac)}`
  return uri
}

/**
 * Parse a `shiro://pair?url=...&code=...` URI.
 * @param {unknown} raw
 * @returns {{ url: string, code: string, fallbackUrl: string, mac: string } | null}
 */
export function parsePairingUri (raw) {
  const text = String(raw || '').trim()
  if (!/^shiro:\/\/pair\b/i.test(text)) return null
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
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const normalized = sanitizeLanProgressEntry({
    ...raw,
    updatedAt: Number(raw.updatedAt) || Date.now()
  })
  if (!normalized) return null
  return {
    name: normalized.name,
    mediaId: normalized.mediaId,
    episode: normalized.episode,
    currentTime: normalized.currentTime,
    safeduration: normalized.safeduration,
    updatedAt: normalized.updatedAt
  }
}

function classifyIpv4Octets (a, b) {
  if (a === 10 || a === 127) return 'lan'
  if (a === 192 && b === 168) return 'lan'
  if (a === 172 && b >= 16 && b <= 31) return 'lan'
  if (a === 169 && b === 254) return 'lan'
  if (a === 100 && b >= 64 && b <= 127) return 'tailscale'
  return 'public'
}

/**
 * Classify how a configured remote server or wake URL is reached:
 * - `'lan'`: private LAN / loopback / `.local` address (requires home Wi-Fi, Ethernet, or a home VPN)
 * - `'tailscale'`: Tailscale `100.64.0.0/10` or `*.ts.net` address (requires Tailscale / VPN)
 * - `'public'`: public IP or internet hostname (routable on cellular or Wi-Fi)
 * - `''`: invalid or empty URL
 * @param {unknown} rawUrl
 * @returns {'lan' | 'tailscale' | 'public' | ''}
 */
export function classifyRemoteHostReachability (rawUrl) {
  const text = String(rawUrl || '').trim()
  if (!text) return ''
  let host = ''
  try {
    const u = new URL(text)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    host = String(u.hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '')
  } catch {
    return ''
  }
  if (!host) return ''

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number)
    if (octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
      return classifyIpv4Octets(octets[0], octets[1])
    }
    return ''
  }

  if (host.includes(':')) {
    if (host === '::1') return 'lan'
    const mappedDot = host.match(/^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
    if (mappedDot) {
      const octets = mappedDot.slice(1).map(Number)
      if (octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
        return classifyIpv4Octets(octets[0], octets[1])
      }
    }
    const mappedHex = host.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16)
      return classifyIpv4Octets((hi >> 8) & 0xFF, hi & 0xFF)
    }
    if (/^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host)) return 'lan'
    return 'public'
  }

  if (host === 'localhost' || !host.includes('.')) return 'lan'
  if (host.endsWith('.ts.net')) return 'tailscale'
  if (
    host.endsWith('.local') ||
    host.endsWith('.lan') ||
    host.endsWith('.home') ||
    host.endsWith('.home.arpa') ||
    host.endsWith('.internal') ||
    host.endsWith('.localdomain')
  ) {
    return 'lan'
  }
  return 'public'
}

/**
 * Evaluate whether the configured remote server and wake targets are reachable on the current network transport.
 * When a phone is on cellular data (no Wi-Fi/Ethernet) and only LAN or inactive-Tailscale URLs are configured,
 * marks `away: true` so Shiro shows "Not on Wi-Fi" instead of falsely claiming the PC is offline.
 *
 * @param {unknown} rawCfg
 * @param {{
 *   known?: boolean,
 *   connected?: boolean,
 *   wifi?: boolean,
 *   ethernet?: boolean,
 *   cellular?: boolean,
 *   vpn?: boolean,
 *   tailscaleConnected?: boolean
 * } | null} [netState]
 */
export function evaluateRemoteNetworkAccess (rawCfg, netState = null) {
  const cfg = normalizeRemoteServerConfig(rawCfg)
  const urls = [cfg.url, cfg.fallbackUrl].filter((u, idx, arr) => u && arr.indexOf(u) === idx)
  const kinds = urls.map((u) => ({ url: u, kind: classifyRemoteHostReachability(u) }))
  const hasTailscaleUrl = kinds.some((k) => k.kind === 'tailscale')
  const wakeKind = cfg.wakeUrl ? classifyRemoteHostReachability(cfg.wakeUrl) : ''

  if (!netState || netState.known !== true) {
    return {
      onCellularOnly: false,
      away: false,
      awayReason: '',
      reachableUrls: urls,
      hasTailscaleUrl,
      canLocalLanWol: true,
      canLocalWol: Boolean(cfg.mac),
      canRemoteWake: Boolean(cfg.wakeUrl)
    }
  }

  const onLocalLan = Boolean(netState.wifi || netState.ethernet)
  const hasVpn = Boolean(netState.vpn || netState.tailscaleConnected)
  const hasTailscale = Boolean(netState.tailscaleConnected || netState.vpn)
  const onCellularOnly = Boolean(netState.cellular && !onLocalLan)

  const canLocalWol = Boolean(cfg.mac && onLocalLan)
  const canRemoteWake = Boolean(
    cfg.wakeUrl && (
      wakeKind === 'public' ||
      (wakeKind === 'tailscale' && hasTailscale) ||
      (wakeKind === 'lan' && (onLocalLan || hasVpn))
    )
  )

  if (!onCellularOnly) {
    return {
      onCellularOnly: false,
      away: false,
      awayReason: '',
      reachableUrls: urls,
      hasTailscaleUrl,
      canLocalLanWol: onLocalLan,
      canLocalWol,
      canRemoteWake
    }
  }

  const reachable = kinds.filter((k) => {
    if (k.kind === 'public') return true
    if (k.kind === 'tailscale') return hasTailscale
    if (k.kind === 'lan') return hasVpn
    return false
  })

  // On cellular with VPN/Tailscale active, try Tailscale/public before LAN so failover does not stall on LAN.
  reachable.sort((a, b) => {
    const rank = (k) => (k === 'tailscale' ? 0 : (k === 'public' ? 1 : 2))
    return rank(a.kind) - rank(b.kind)
  })

  const reachableUrls = reachable.map((k) => k.url)
  const away = urls.length > 0 && reachableUrls.length === 0
  const awayReason = away
    ? (hasTailscaleUrl ? 'cellular_tailscale_off' : 'cellular_lan_only')
    : ''

  return {
    onCellularOnly: true,
    away,
    awayReason,
    reachableUrls,
    hasTailscaleUrl,
    canLocalLanWol: false,
    canLocalWol,
    canRemoteWake
  }
}

/**
 * Plain-language explanation when the paired server cannot be reached because the device is on mobile data.
 * @param {string} label
 * @param {string} awayReason
 * @returns {string}
 */
export function remoteServerAwayMessage (label = 'PC', awayReason = 'cellular_lan_only') {
  const name = String(label || 'PC').trim() || 'PC'
  if (awayReason === 'cellular_tailscale_off') {
    return `On mobile data. Connect to home Wi-Fi or turn on Tailscale to reach ${name}.`
  }
  return `On mobile data. Connect to home Wi-Fi to reach ${name}.`
}
