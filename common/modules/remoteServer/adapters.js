/**
 * Multi-protocol NAS & Media Server adapters for Shiro.
 *
 * Lets anyone connect their existing home media server or NAS with zero extra server software:
 * - Jellyfin (`mode: 'jellyfin'`) — API key or username/password sign-in, ProviderIds + title matching, direct stream & external subs
 * - Emby (`mode: 'emby'`) — API key or username/password sign-in, ProviderIds + title matching, direct stream & external subs
 * - Plex (`mode: 'plex'`) — X-Plex-Token, show & movie sections, Guid + title matching, direct Part stream & external subs
 * - WebDAV (`mode: 'webdav'`) — Synology, QNAP, TrueNAS, Nextcloud, AList/OpenList, Caddy, rclone (optional Basic Auth)
 * - HTTP Directory Index (`mode: 'http-index'`) — Nginx autoindex, Apache, Caddy browse, rclone serve http, seedboxes
 * - Auto-detect (`detectServerProtocol`) — probes any URL to identify the server protocol & name automatically
 *
 * Zero browser/Electron/Node imports so plain-Node selftests cover every protocol directly.
 */
import { normalizeServerUrl } from './protocol.js'
import { VIDEO_FILE_EXTENSIONS } from '../anime/videoFiles.js'
import { AUDIO_EXT_SET, IGNORE_MARKER_FILES, isSeasonSubfolder, isSidecarStemMatch, parseAudioTrackMeta, seasonNumberFromFolder } from '../library/mediaServerLayout.js'
import { seasonFolderNumbers } from '../library/folderSeason.js'

const VIDEO_EXTS = new Set(VIDEO_FILE_EXTENSIONS.map((ext) => `.${ext}`))
const SUB_EXTS = new Set(['.ass', '.ssa', '.srt', '.vtt'])
const AUDIO_EXTS = AUDIO_EXT_SET

const JELLYFIN_AUTH_HEADER = 'MediaBrowser Client="Shiro", Device="Shiro", DeviceId="shiro-media-client", Version="1.0.0"'
const WEBDAV_PROPFIND_BODY = '<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/><D:getcontentlength/><D:getlastmodified/></D:prop></D:propfind>'

/**
 * Deterministic URL-safe ID (16 hex chars, safe for `SAFE_EPISODE_ID_RX` and filenames).
 * @param {string} prefix
 * @param {string} input
 * @returns {string}
 */
export function stableAdapterId (prefix, input) {
  const s = String(input || '')
  let h1 = 0x811c9dc5 >>> 0
  let h2 = 0x01000193 >>> 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 ^= c
    h1 = Math.imul(h1, 0x01000193) >>> 0
    h2 ^= (c + i) & 0xff
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0
  }
  const cleanPrefix = String(prefix || 'ext').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 8) || 'ext'
  return `${cleanPrefix}_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
}

/**
 * Sanitize an upstream item ID (Jellyfin/Emby/Plex) into a safe offline/stream episode ID.
 * @param {string} prefix
 * @param {string} rawId
 * @returns {string}
 */
export function safeItemEpisodeId (prefix, rawId) {
  const clean = String(rawId || '').replace(/[^A-Za-z0-9_-]/g, '')
  if (clean && clean.length <= 110) return `${prefix}_${clean}`
  return stableAdapterId(prefix, String(rawId || ''))
}

/**
 * Like `safeItemEpisodeId`, for servers that only number their items (Plex, Emby): item 1234 of another server is another episode,
 * so the server is part of the ID. `server` is its configured address, also while the backup address is used.
 * @param {string} prefix
 * @param {string} server
 * @param {string} rawId
 * @returns {string}
 */
export function serverItemEpisodeId (prefix, server, rawId) {
  const clean = String(rawId || '').replace(/[^A-Za-z0-9_-]/g, '')
  if (!clean || clean.length > 100) return stableAdapterId(prefix, `${server}|${rawId}`)
  return `${prefix}_${stableAdapterId('', server).split('_').pop()}_${clean}`
}

/**
 * Encode `username:password` as an HTTP Basic Authorization header value.
 * Returns `''` when both username and password are empty.
 * @param {string} [username]
 * @param {string} [password]
 * @returns {string}
 */
export function encodeBasicAuth (username = '', password = '') {
  const u = String(username || '')
  const p = String(password || '')
  if (!u && !p) return ''
  const raw = `${u}:${p}`
  if (typeof globalThis.Buffer === 'function') {
    return `Basic ${globalThis.Buffer.from(raw, 'utf8').toString('base64')}`
  }
  if (typeof globalThis.btoa === 'function') {
    const bytes = new TextEncoder().encode(raw)
    let bin = ''
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
    return `Basic ${globalThis.btoa(bin)}`
  }
  return ''
}

function getHeader (headers, name) {
  if (!headers) return ''
  const target = String(name || '').toLowerCase()
  if (typeof headers.get === 'function') return String(headers.get(target) || '')
  for (const [k, v] of Object.entries(headers)) {
    if (String(k).toLowerCase() === target) return String(v || '')
  }
  return ''
}

function decodeXmlEntities (text) {
  return String(text || '').replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, ent) => {
    const low = ent.toLowerCase()
    if (low === 'amp') return '&'
    if (low === 'lt') return '<'
    if (low === 'gt') return '>'
    if (low === 'quot') return '"'
    if (low === 'apos') return "'"
    const cp = low[1] === 'x' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10)
    if (!Number.isInteger(cp) || cp < 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return match
    return String.fromCodePoint(cp)
  })
}

function friendlyMediaServerError (err) {
  const raw = String(err?.message || err || '').trim()
  if (!raw) return 'Could not reach the server. Check the address and that the server is running.'
  if (/abort|timeout|timed out/i.test(raw) || err?.name === 'AbortError') {
    return 'Could not reach the server (timed out). Check the address and try again.'
  }
  if (/fetch failed|failed to fetch|networkerror|econnrefused|enotfound|ehostunreach|enetunreach|econnreset|socket|ssl|tls|certificate|err_connection/i.test(raw)) {
    return 'Could not reach the server. Check the address and that the server is running.'
  }
  if (/json|unexpected token/i.test(raw)) {
    return 'The server returned an unexpected response.'
  }
  return raw
}

function fileExtLower (name) {
  const clean = String(name || '')
  const slash = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'))
  const base = slash >= 0 ? clean.slice(slash + 1) : clean
  const dot = base.lastIndexOf('.')
  if (dot < 0) return ''
  return base.slice(dot).toLowerCase()
}

function fileStemLower (name) {
  const clean = String(name || '')
  const slash = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'))
  const base = slash >= 0 ? clean.slice(slash + 1) : clean
  const dot = base.lastIndexOf('.')
  return (dot > 0 ? base.slice(0, dot) : base).toLowerCase()
}

function baseNameFromUrlPath (urlOrPath) {
  const clean = String(urlOrPath || '').split(/[?#]/)[0].replace(/\/+$/, '')
  const seg = clean.slice(clean.lastIndexOf('/') + 1)
  try { return decodeURIComponent(seg) } catch { return seg }
}

function folderContextFromUrlPath (urlOrPath) {
  const clean = String(urlOrPath || '').split(/[?#]/)[0].replace(/\/+$/, '')
  let pathname = clean
  try { pathname = new URL(clean).pathname } catch {}
  const parts = pathname.split('/').filter(Boolean).map((seg) => {
    try { return decodeURIComponent(seg) } catch { return seg }
  })
  if (parts.length < 2) return { folder: '', season: null }
  let idx = parts.length - 2
  let season = null
  // In standard `Show Name/Season 02/01.mkv` or `Show Name/Specials/01.mkv` layouts,
  // extract the show folder AND preserve the numeric season (0 = Specials, 2 = Season 2, etc.).
  if (idx >= 1 && isSeasonSubfolder(parts[idx])) {
    season = seasonNumberFromFolder(parts[idx])
    idx--
  }
  return { folder: parts[idx] || '', season }
}

function extractAnilistIdFromStrings (values = []) {
  for (const raw of values) {
    if (raw == null) continue
    const s = String(raw).trim()
    const direct = s.match(/^anilist:\/\/(\d+)$/i) || s.match(/^anilist:(\d+)$/i)
    if (direct) return Number(direct[1])
  }
  return null
}

function extractAnilistIdFromProviderIds (providerIds) {
  if (!providerIds || typeof providerIds !== 'object') return null
  for (const [k, v] of Object.entries(providerIds)) {
    if (/^anilist$/i.test(String(k))) {
      const n = Number(v)
      if (Number.isSafeInteger(n) && n > 0) return n
    }
  }
  return null
}

/**
 * Pair sibling sidecar subtitle files with a video file in the same directory.
 * @param {string} videoName
 * @param {Array<{ name: string, url: string, ext: string, headers?: Record<string, string> }>} dirSubs
 */
function matchSiblingSubtitles (videoName, dirSubs) {
  if (!dirSubs?.length) return []
  const stem = fileStemLower(videoName)
  if (!stem) return []
  const matched = []
  for (const sub of dirSubs) {
    const subStem = fileStemLower(sub.name)
    if (isSidecarStemMatch(stem, subStem)) {
      matched.push({
        index: matched.length,
        name: sub.name,
        ext: sub.ext,
        url: sub.url,
        ...(sub.headers && Object.keys(sub.headers).length ? { headers: sub.headers } : {})
      })
    }
  }
  return matched
}

/**
 * Pair sibling sidecar audio files with a video file in the same directory using standard stem matching.
 * @param {string} videoName
 * @param {Array<{ name: string, url: string, ext: string, headers?: Record<string, string> }>} dirAudio
 */
function matchSiblingAudio (videoName, dirAudio) {
  if (!dirAudio?.length) return []
  const stem = fileStemLower(videoName)
  if (!stem) return []
  const matched = []
  for (const aud of dirAudio) {
    const audStem = fileStemLower(aud.name)
    if (isSidecarStemMatch(stem, audStem)) {
      const meta = parseAudioTrackMeta(aud.name)
      matched.push({
        index: matched.length,
        name: aud.name,
        ext: aud.ext,
        language: meta.language,
        label: meta.label,
        url: aud.url,
        ...(aud.headers && Object.keys(aud.headers).length ? { headers: aud.headers } : {})
      })
    }
  }
  return matched
}

/**
 * Default fetch adapter using standard `fetch` when no native bridge proxy is supplied.
 * @param {string} url
 * @param {{ method?: string, headers?: Record<string, string>, body?: string, timeoutMs?: number }} [opts]
 */
export async function defaultRequestFn (url, { method = 'GET', headers = {}, body = undefined, timeoutMs = 12_000 } = {}) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
  try {
    const res = await fetch(url, {
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
      ...(controller ? { signal: controller.signal } : {})
    })
    const text = await res.text()
    const hdrs = {}
    res.headers?.forEach?.((v, k) => { hdrs[String(k).toLowerCase()] = v })
    return {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText || '',
      headers: hdrs,
      text
    }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function normalizeDavComparePath (pathname) {
  let decoded = String(pathname || '/')
  try { decoded = decodeURIComponent(decoded) } catch {}
  return decoded.replace(/\/+/g, '/').replace(/\/+$/, '') || '/'
}

/**
 * Parse a WebDAV `PROPFIND` `207 Multi-Status` XML response into entries scoped strictly inside `rootDirUrl`.
 * Handles arbitrary DAV namespace prefixes (`D:`, `d:`, `dav:`, or default namespace).
 *
 * @param {string} xml
 * @param {string} currentDirUrl
 * @param {string} [rootDirUrl]
 * @returns {Array<{ href: string, url: string, name: string, isDir: boolean, size: number, mtime: number }>}
 */
export function parseWebDavPropfindXml (xml, currentDirUrl, rootDirUrl = currentDirUrl) {
  const text = String(xml || '')
  if (!text) return []
  let baseUrlObj
  let rootUrlObj
  try {
    baseUrlObj = new URL(currentDirUrl.endsWith('/') ? currentDirUrl : `${currentDirUrl}/`)
    rootUrlObj = new URL((rootDirUrl || currentDirUrl).endsWith('/') ? (rootDirUrl || currentDirUrl) : `${rootDirUrl || currentDirUrl}/`)
  } catch {
    return []
  }
  const currentNormPath = normalizeDavComparePath(baseUrlObj.pathname)
  const currentFoldPath = currentNormPath.toLowerCase()
  const rootNormPath = normalizeDavComparePath(rootUrlObj.pathname)
  const rootFoldPath = rootNormPath.toLowerCase()
  const out = []
  const respRx = /<(?:[a-zA-Z0-9_-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?response>/gi
  let m
  while ((m = respRx.exec(text)) !== null) {
    const block = m[1]
    const hrefMatch = block.match(/<(?:[a-zA-Z0-9_-]+:)?href\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?href>/i)
    if (!hrefMatch) continue
    const rawHref = decodeXmlEntities(hrefMatch[1]).trim()
    if (!rawHref) continue
    let resolved
    try {
      resolved = new URL(rawHref, baseUrlObj)
    } catch {
      continue
    }
    if (resolved.origin !== rootUrlObj.origin) continue
    const entryNormPath = normalizeDavComparePath(resolved.pathname)
    const entryFoldPath = entryNormPath.toLowerCase()
    // Enforce strict confinement inside the configured WebDAV root folder (never escape to parent or sibling collections).
    if (rootFoldPath !== '/' && entryFoldPath !== rootFoldPath && !entryFoldPath.startsWith(`${rootFoldPath}/`)) continue
    // Skip self directory entry (including percent-encoding and case-folding variants on Windows/IIS/SMB servers).
    if (entryNormPath === currentNormPath || entryFoldPath === currentFoldPath) continue

    const isCollection = /<(?:[a-zA-Z0-9_-]+:)?collection\b/i.test(block) || rawHref.endsWith('/')
    const lenMatch = block.match(/<(?:[a-zA-Z0-9_-]+:)?getcontentlength\b[^>]*>\s*(\d+)\s*<\/(?:[a-zA-Z0-9_-]+:)?getcontentlength>/i)
    const modMatch = block.match(/<(?:[a-zA-Z0-9_-]+:)?getlastmodified\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?getlastmodified>/i)
    const size = lenMatch ? Number(lenMatch[1]) || 0 : 0
    const mtimeParsed = modMatch ? Date.parse(decodeXmlEntities(modMatch[1]).trim()) : NaN
    const mtime = Number.isFinite(mtimeParsed) ? mtimeParsed : 0
    const name = baseNameFromUrlPath(resolved.pathname)
    if (!name || name === '.' || name === '..') continue

    out.push({
      href: rawHref,
      url: resolved.toString(),
      name,
      isDir: isCollection,
      size,
      mtime
    })
  }
  return out
}

/**
 * Parse an HTML directory listing (Nginx `autoindex`, Apache, Caddy `file_server browse`, `rclone serve http`)
 * into child file & directory links scoped strictly inside `currentDirUrl`.
 *
 * @param {string} html
 * @param {string} currentDirUrl
 * @returns {Array<{ url: string, name: string, isDir: boolean }>}
 */
export function parseHttpIndexLinks (html, currentDirUrl) {
  const text = String(html || '')
  if (!text) return []
  let baseUrlObj
  try {
    baseUrlObj = new URL(currentDirUrl.endsWith('/') ? currentDirUrl : `${currentDirUrl}/`)
  } catch {
    return []
  }
  const basePath = baseUrlObj.pathname
  const seen = new Set()
  const out = []
  const linkRx = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi
  let m
  while ((m = linkRx.exec(text)) !== null) {
    const rawHref = decodeXmlEntities(m[1] ?? m[2] ?? m[3] ?? '').trim()
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('?') || /^javascript:/i.test(rawHref) || /^mailto:/i.test(rawHref)) continue
    let resolved
    try {
      resolved = new URL(rawHref, baseUrlObj)
    } catch {
      continue
    }
    if (resolved.origin !== baseUrlObj.origin) continue
    if (resolved.search) continue
    // Only descend strictly inside the current directory (prevents parent `../` escape loops)
    if (!resolved.pathname.startsWith(basePath) || resolved.pathname === basePath) continue
    const rel = resolved.pathname.slice(basePath.length)
    // Only direct children of this directory
    const trimmedRel = rel.replace(/\/+$/, '')
    if (!trimmedRel || trimmedRel.includes('/')) continue
    const urlStr = resolved.toString()
    if (seen.has(urlStr)) continue
    seen.add(urlStr)
    const isDir = resolved.pathname.endsWith('/') || rawHref.endsWith('/')
    const name = baseNameFromUrlPath(resolved.pathname)
    if (!name || name === '.' || name === '..') continue
    out.push({ url: urlStr, name, isDir })
  }
  return out
}

/**
 * Auto-detect what media server or NAS protocol is listening at `rawUrl`.
 *
 * @param {string} rawUrl
 * @param {{ requestFn?: typeof defaultRequestFn, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: boolean, mode?: string, serverName?: string, serverKind?: string, detail?: string, isGuess?: boolean, error?: string }>} `isGuess`: the server
 * only asked for a password, which a WebDAV server and a web file folder both do.
 */
export async function detectServerProtocol (rawUrl, { requestFn = defaultRequestFn, timeoutMs = 6_000 } = {}) {
  const base = normalizeServerUrl(rawUrl)
  if (!base) return { ok: false, error: 'Enter a valid server address first.' }

  // 1. Shiro PC / anime-release-index (`/remote/v1/info`)
  try {
    const r = await requestFn(`${base}/remote/v1/info`, { method: 'GET', timeoutMs })
    if (r.ok && r.text) {
      const json = JSON.parse(r.text)
      if (json && (json.protocolVersion || json.serverKind === 'shiro-pc' || json.serverKind === 'anime-release-index')) {
        const mode = json.serverKind === 'shiro-pc' ? 'pc' : 'custom'
        return {
          ok: true,
          mode,
          serverKind: json.serverKind || (mode === 'pc' ? 'shiro-pc' : 'anime-release-index'),
          serverName: String(json.serverName || (mode === 'pc' ? 'Shiro PC' : 'Shiro Server')),
          detail: mode === 'pc' ? 'Shiro PC companion server' : 'Shiro remote server'
        }
      }
    }
  } catch {}

  // 2. Jellyfin / Emby (`/System/Info/Public` and `/emby/System/Info/Public`)
  for (const prefix of ['', '/emby']) {
    try {
      const r = await requestFn(`${base}${prefix}/System/Info/Public`, { method: 'GET', timeoutMs })
      if (r.ok && r.text) {
        const json = JSON.parse(r.text)
        if (json && (json.ServerName || json.ProductName || json.Id)) {
          const prod = String(json.ProductName || '').toLowerCase()
          const isEmby = prefix === '/emby' || prod.includes('emby')
          return {
            ok: true,
            mode: isEmby ? 'emby' : 'jellyfin',
            serverKind: isEmby ? 'emby' : 'jellyfin',
            serverName: String(json.ServerName || (isEmby ? 'Emby' : 'Jellyfin')),
            detail: `${json.ProductName || (isEmby ? 'Emby' : 'Jellyfin')}${json.Version ? ` ${json.Version}` : ''}`
          }
        }
      }
    } catch {}
  }

  // 3. Plex (`/identity`)
  try {
    const r = await requestFn(`${base}/identity`, { method: 'GET', headers: { Accept: 'application/json' }, timeoutMs })
    if (r.text && (r.text.includes('machineIdentifier') || getHeader(r.headers, 'x-plex-protocol'))) {
      let name = 'Plex'
      try {
        const json = JSON.parse(r.text)
        if (json?.MediaContainer?.friendlyName) name = String(json.MediaContainer.friendlyName)
      } catch {}
      return {
        ok: true,
        mode: 'plex',
        serverKind: 'plex',
        serverName: name,
        detail: 'Plex Media Server'
      }
    }
  } catch {}

  // 4. WebDAV (`PROPFIND` Depth: 0)
  try {
    const r = await requestFn(base.endsWith('/') ? base : `${base}/`, {
      method: 'PROPFIND',
      headers: { Depth: '0', 'Content-Type': 'application/xml; charset=utf-8' },
      body: WEBDAV_PROPFIND_BODY,
      timeoutMs
    })
    const davHdr = getHeader(r.headers, 'dav')
    if (r.status === 207 || davHdr || /multistatus/i.test(r.text || '') || (r.status === 401 && /basic|digest/i.test(getHeader(r.headers, 'www-authenticate')))) {
      // Distinguish WebDAV from plain HTTP Basic Auth using OPTIONS DAV header if 401
      if (r.status === 207 || davHdr || /multistatus/i.test(r.text || '')) {
        return {
          ok: true,
          mode: 'webdav',
          serverKind: 'webdav',
          serverName: 'WebDAV NAS',
          detail: 'WebDAV file server'
        }
      }
      try {
        const opt = await requestFn(base.endsWith('/') ? base : `${base}/`, { method: 'OPTIONS', timeoutMs: Math.min(timeoutMs, 3_000) })
        if (getHeader(opt.headers, 'dav') || /PROPFIND/i.test(getHeader(opt.headers, 'allow'))) {
          return {
            ok: true,
            mode: 'webdav',
            serverKind: 'webdav',
            serverName: 'WebDAV NAS',
            detail: 'WebDAV file server (requires sign-in)'
          }
        }
      } catch {}
    }
  } catch {}

  // 5. HTTP Directory Index (`GET`)
  try {
    const r = await requestFn(base.endsWith('/') ? base : `${base}/`, { method: 'GET', timeoutMs })
    if (r.ok && r.text && /<a\b[^>]*href=/i.test(r.text)) {
      const links = parseHttpIndexLinks(r.text, base)
      if (links.length > 0) {
        return {
          ok: true,
          mode: 'http-index',
          serverKind: 'http-index',
          serverName: 'Web file folder',
          detail: `Web file folder (${links.length} entries)`
        }
      }
    }
    if (r.status === 401) {
      return {
        ok: true,
        mode: 'webdav',
        isGuess: true,
        serverKind: 'webdav',
        serverName: 'NAS',
        detail: 'Protected server (try WebDAV or web file folder with username & password)'
      }
    }
  } catch {}

  return { ok: false, error: 'Could not detect a supported media server at that address. Pick a server type manually.' }
}

/**
 * Sign in to Jellyfin or Emby with username + password to obtain an access token & userId.
 *
 * @param {{ baseUrl: string, mode?: 'jellyfin' | 'emby', username: string, password?: string, requestFn?: typeof defaultRequestFn }} input
 */
function embyApiPrefix (base, mode) {
  if (mode !== 'emby') return ''
  try {
    const pathname = new URL(base).pathname.replace(/\/+$/, '').toLowerCase()
    if (pathname === '/emby' || pathname.endsWith('/emby')) return ''
  } catch {}
  return '/emby'
}

export async function authenticateJellyfin ({ baseUrl, mode = 'jellyfin', username = '', password = '', requestFn = defaultRequestFn } = {}) {
  const base = normalizeServerUrl(baseUrl)
  if (!base) return { ok: false, error: 'Enter a valid server address first.' }
  if (!String(username || '').trim()) return { ok: false, error: 'Enter your username.' }
  const prefix = embyApiPrefix(base, mode)
  try {
    const res = await requestFn(`${base}${prefix}/Users/AuthenticateByName`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Emby-Authorization': JELLYFIN_AUTH_HEADER
      },
      body: JSON.stringify({ Username: String(username).trim(), Pw: String(password || '') }),
      timeoutMs: 10_000
    })
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: 'Invalid username or password.' }
    }
    if (!res.ok) return { ok: false, error: 'The server could not sign you in. Try again.' }
    const data = JSON.parse(res.text || '{}')
    const token = String(data?.AccessToken || '').trim()
    const userId = String(data?.User?.Id || '').trim()
    if (!token) return { ok: false, error: 'Server did not return an access key.' }
    let serverName = mode === 'emby' ? 'Emby' : 'Jellyfin'
    try {
      const pub = await requestFn(`${base}${prefix}/System/Info/Public`, { method: 'GET', timeoutMs: 5_000 })
      if (pub.ok && pub.text) {
        const info = JSON.parse(pub.text)
        if (info?.ServerName) serverName = String(info.ServerName)
      }
    } catch {}
    return { ok: true, token, userId, serverName }
  } catch (err) {
    return { ok: false, error: friendlyMediaServerError(err) }
  }
}

/**
 * Test connection to Jellyfin or Emby with an existing API key / access token.
 */
export async function testJellyfin ({ baseUrl, mode = 'jellyfin', token = '', requestFn = defaultRequestFn } = {}) {
  const base = normalizeServerUrl(baseUrl)
  if (!base || !token) return { ok: false, error: 'Enter server address and API key (or sign in).' }
  const prefix = embyApiPrefix(base, mode)
  const headers = {
    Accept: 'application/json',
    'X-Emby-Token': token,
    'X-Emby-Authorization': `${JELLYFIN_AUTH_HEADER}, Token="${token}"`
  }
  try {
    const res = await requestFn(`${base}${prefix}/System/Info`, { method: 'GET', headers, timeoutMs: 8_000 })
    if (res.status === 401) return { ok: false, error: 'API key or access key was refused.' }
    if (res.ok && res.text) {
      const info = JSON.parse(res.text)
      return {
        ok: true,
        serverName: String(info?.ServerName || (mode === 'emby' ? 'Emby' : 'Jellyfin')),
        serverKind: mode === 'emby' ? 'emby' : 'jellyfin',
        version: String(info?.Version || '')
      }
    }
    // Non-admin user tokens cannot read `/System/Info`, fall back to `/Users/Me` + `/System/Info/Public`
    const me = await requestFn(`${base}${prefix}/Users/Me`, { method: 'GET', headers, timeoutMs: 8_000 })
    if (me.status === 401 || me.status === 403) return { ok: false, error: 'API key or access key was refused.' }
    if (!me.ok) return { ok: false, error: 'The server could not complete this request.' }
    const meData = JSON.parse(me.text || '{}')
    let serverName = mode === 'emby' ? 'Emby' : 'Jellyfin'
    try {
      const pub = await requestFn(`${base}${prefix}/System/Info/Public`, { method: 'GET', timeoutMs: 5_000 })
      if (pub.ok && pub.text) {
        const pubInfo = JSON.parse(pub.text)
        if (pubInfo?.ServerName) serverName = String(pubInfo.ServerName)
      }
    } catch {}
    return {
      ok: true,
      serverName,
      serverKind: mode === 'emby' ? 'emby' : 'jellyfin',
      userId: String(meData?.Id || '')
    }
  } catch (err) {
    return { ok: false, error: friendlyMediaServerError(err) }
  }
}

/**
 * Fetch episodes & movies from a Jellyfin or Emby server and map them to Shiro RemoteEpisode entries.
 *
 * @param {{
 *   baseUrl: string,
 *   mode?: 'jellyfin' | 'emby',
 *   token: string,
 *   userId?: string,
 *   requestFn?: typeof defaultRequestFn,
 *   resolveMedia?: (probe: { title?: string, filename?: string, folder?: string, episode?: number | null }) => Promise<{ mediaId: number, episode: number } | null>
 * }} input
 */
export async function fetchJellyfinLibrary ({ baseUrl, mode = 'jellyfin', token, userId = '', server = '', requestFn = defaultRequestFn, resolveMedia = null, onIncomplete = () => {} } = {}) {
  const base = normalizeServerUrl(baseUrl)
  if (!base || !token) return []
  const prefix = embyApiPrefix(base, mode)
  const headers = {
    Accept: 'application/json',
    'X-Emby-Token': token,
    'X-Emby-Authorization': `${JELLYFIN_AUTH_HEADER}, Token="${token}"`
  }

  let uid = String(userId || '').trim()
  if (!uid) {
    try {
      const me = await requestFn(`${base}${prefix}/Users/Me`, { method: 'GET', headers, timeoutMs: 6_000 })
      if (me.ok && me.text) uid = String(JSON.parse(me.text)?.Id || '')
    } catch {}
  }

  const fields = 'ProviderIds,Path,MediaSources,DateCreated,MediaStreams,SeriesName,ParentIndexNumber,IndexNumber'
  const itemsBase = uid
    ? `${prefix}/Users/${encodeURIComponent(uid)}/Items?IncludeItemTypes=Episode,Movie&Recursive=true&Fields=${fields}`
    : `${prefix}/Items?IncludeItemTypes=Episode,Movie&Recursive=true&Fields=${fields}`

  // Paginate in 500-item pages so large libraries stay well below the 16 MB JSON bridge cap
  // and do not silently truncate past 5,000 episodes.
  const PAGE_SIZE = 500
  const MAX_ITEMS = 25_000
  const items = []
  for (let startIndex = 0; startIndex < MAX_ITEMS; startIndex += PAGE_SIZE) {
    const res = await requestFn(`${base}${itemsBase}&StartIndex=${startIndex}&Limit=${PAGE_SIZE}`, { method: 'GET', headers, timeoutMs: 20_000 })
    if (res.status === 401 || res.status === 403) {
      throw Object.assign(new Error('API key or access key was refused.'), { status: res.status })
    }
    if (!res.ok) {
      if (startIndex === 0) throw Object.assign(new Error('The server could not complete this request.'), { status: res.status })
      onIncomplete()
      break
    }
    const payload = JSON.parse(res.text || '{}')
    if (!Array.isArray(payload?.Items)) { // not a list: an empty one would be taken for an empty library
      if (startIndex === 0) throw new Error('The server returned an unexpected response.')
      onIncomplete()
      break
    }
    const pageItems = payload.Items
    items.push(...pageItems)
    const total = Number(payload?.TotalRecordCount) || 0
    if (pageItems.length < PAGE_SIZE || (total > 0 && startIndex + pageItems.length >= total)) break
  }

  const seriesIdCache = new Map()
  const out = []

  // First pass: collect Series-level ProviderIds if present via a lightweight paginated Series fetch
  try {
    const seriesBase = uid
      ? `${prefix}/Users/${encodeURIComponent(uid)}/Items?IncludeItemTypes=Series&Recursive=true&Fields=ProviderIds`
      : `${prefix}/Items?IncludeItemTypes=Series&Recursive=true&Fields=ProviderIds`
    const SERIES_PAGE = 1000
    for (let sStart = 0; sStart < 10_000; sStart += SERIES_PAGE) {
      const sRes = await requestFn(`${base}${seriesBase}&StartIndex=${sStart}&Limit=${SERIES_PAGE}`, { method: 'GET', headers, timeoutMs: 12_000 })
      if (!sRes.ok || !sRes.text) {
        onIncomplete()
        break
      }
      const sData = JSON.parse(sRes.text)
      const sItems = Array.isArray(sData?.Items) ? sData.Items : []
      for (const s of sItems) {
        const alId = extractAnilistIdFromProviderIds(s?.ProviderIds)
        if (s?.Id && alId) seriesIdCache.set(String(s.Id), alId)
      }
      const sTotal = Number(sData?.TotalRecordCount) || 0
      if (sItems.length < SERIES_PAGE || (sTotal > 0 && sStart + sItems.length >= sTotal)) break
    }
  } catch {
    onIncomplete()
  }

  const titleCache = new Map()
  const countedCache = new Map()
  const idPrefix = mode === 'emby' ? 'em' : 'jf'

  for (const item of items) {
    if (!item?.Id) continue
    const isMovie = item.Type === 'Movie'
    const rawName = item.Path ? baseNameFromUrlPath(item.Path.replace(/\\/g, '/')) : String(item.Name || '')
    const seriesName = isMovie ? String(item.Name || '') : String(item.SeriesName || '')
    const seasonNum = isMovie ? null : (item.ParentIndexNumber != null && Number.isFinite(Number(item.ParentIndexNumber)) ? Number(item.ParentIndexNumber) : null)
    const epNum = isMovie ? 1 : (item.IndexNumber != null && Number.isFinite(Number(item.IndexNumber)) && Number(item.IndexNumber) >= 0 ? Number(item.IndexNumber) : null)

    const ownId = extractAnilistIdFromProviderIds(item.ProviderIds)
    const seriesId = (!ownId && item.SeriesId && (seasonNum == null || seasonNum === 1) && seriesIdCache.get(String(item.SeriesId))) || null
    let anilistId = ownId || seriesId
    let resolvedEp = epNum

    // A season AniList divides (SPY x FAMILY, 25 episodes) is tagged as its first part: what counts on past that part is the next one's.
    // Only where the name leads to the tagged show itself: a tag that corrects the name stands.
    if (seriesId && seriesName && epNum > 1 && typeof resolveMedia === 'function') {
      const askFor = async (episode) => {
        const key = `title:${seriesName.toLowerCase()}|e:${episode}`
        // No answer leaves the tag as it is, and is not kept as "no such show" for the others.
        if (!countedCache.has(key)) countedCache.set(key, await resolveMedia({ title: seriesName, filename: rawName, folder: seriesName, season: seasonNum, episode }).catch(() => null))
        return countedCache.get(key)
      }
      const counted = (await askFor(1))?.mediaId === seriesId ? await askFor(epNum) : null
      if (counted?.mediaId && counted.mediaId !== seriesId && counted.episode != null && counted.episode !== epNum) {
        anilistId = counted.mediaId
        resolvedEp = counted.episode
      }
    }

    if (!anilistId && typeof resolveMedia === 'function') {
      // Never file Season 0 Specials under the main Season 1 series unless explicitly tagged with an AniList ID.
      if (seasonNum === 0) continue
      const seasonTag = seasonNum != null && seasonNum > 1 ? ` S${String(seasonNum).padStart(2, '0')}` : ''
      const lookupTitle = seriesName ? `${seriesName}${seasonTag}` : ''
      const lookupKey = (lookupTitle && epNum != null) ? `title:${lookupTitle.toLowerCase()}|e:${epNum}` : `file:${rawName.toLowerCase()}`
      if (titleCache.has(lookupKey)) {
        const cached = titleCache.get(lookupKey)
        if (cached?.mediaId) {
          anilistId = cached.mediaId
          if (cached.episode != null) resolvedEp = cached.episode
        }
      } else {
        const hit = await resolveMedia({
          title: lookupTitle,
          filename: rawName,
          folder: lookupTitle,
          season: seasonNum,
          episode: epNum
        }).catch(() => { onIncomplete(); return null })
        titleCache.set(lookupKey, hit || null)
        if (hit?.mediaId) {
          anilistId = hit.mediaId
          if (hit.episode != null) resolvedEp = hit.episode
        }
      }
    }

    if (!anilistId || resolvedEp == null) continue

    const mediaSource = Array.isArray(item.MediaSources) ? item.MediaSources[0] : null
    const sourceId = String(mediaSource?.Id || item.Id)
    const size = Number(mediaSource?.Size) || 0
    const mtimeParsed = item.DateCreated ? Date.parse(item.DateCreated) : NaN
    const mtime = Number.isFinite(mtimeParsed) ? mtimeParsed : 0

    const streamPath = `${prefix}/Videos/${encodeURIComponent(item.Id)}/stream?static=true&MediaSourceId=${encodeURIComponent(sourceId)}&api_key=${encodeURIComponent(token)}`
    const streamUrl = `${base}${streamPath}`
    const subtitles = []
    const streams = Array.isArray(mediaSource?.MediaStreams) ? mediaSource.MediaStreams : (Array.isArray(item.MediaStreams) ? item.MediaStreams : [])
    for (const st of streams) {
      if (st?.Type !== 'Subtitle' || !st?.IsExternal) continue
      const idx = Number(st.Index)
      if (!Number.isInteger(idx) || idx < 0) continue
      const codec = String(st.Codec || 'srt').toLowerCase().replace(/[^a-z0-9]/g, '') || 'srt'
      subtitles.push({
        index: subtitles.length,
        name: String(st.DisplayTitle || st.Language || `Subtitle ${subtitles.length + 1}`),
        ext: codec,
        url: `${base}${prefix}/Videos/${encodeURIComponent(item.Id)}/${encodeURIComponent(sourceId)}/Subtitles/${idx}/Stream.${codec}?api_key=${encodeURIComponent(token)}`,
        headers: { 'X-Emby-Token': token }
      })
    }

    out.push({
      id: mode === 'emby' ? serverItemEpisodeId(idPrefix, server || base, String(item.Id)) : safeItemEpisodeId(idPrefix, String(item.Id)),
      anilistId,
      episode: resolvedEp,
      name: rawName || (seriesName ? `${seriesName} - Episode ${resolvedEp}` : `Episode ${resolvedEp}`),
      size,
      mtime,
      streamUrl,
      externalUrl: streamUrl,
      headers: { 'X-Emby-Token': token },
      subtitles
    })
  }
  return out
}

/**
 * Test connection to a Plex Media Server using `X-Plex-Token`.
 */
export async function testPlex ({ baseUrl, token = '', requestFn = defaultRequestFn } = {}) {
  const base = normalizeServerUrl(baseUrl)
  if (!base || !token) return { ok: false, error: 'Enter your Plex server address and access key.' }
  try {
    const res = await requestFn(`${base}/`, {
      method: 'GET',
      headers: { Accept: 'application/json', 'X-Plex-Token': token },
      timeoutMs: 8_000
    })
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'Plex access key was refused.' }
    if (!res.ok) return { ok: false, error: 'The server could not complete this request.' }
    const data = JSON.parse(res.text || '{}')
    const mc = data?.MediaContainer || {}
    return {
      ok: true,
      serverName: String(mc.friendlyName || 'Plex'),
      serverKind: 'plex',
      version: String(mc.version || '')
    }
  } catch (err) {
    return { ok: false, error: friendlyMediaServerError(err) }
  }
}

/**
 * Fetch show episodes & movies from a Plex Media Server and map them to Shiro RemoteEpisode entries.
 */
export async function fetchPlexLibrary ({ baseUrl, token, server = '', requestFn = defaultRequestFn, resolveMedia = null, onIncomplete = () => {} } = {}) {
  const base = normalizeServerUrl(baseUrl)
  if (!base || !token) return []
  const headers = { Accept: 'application/json', 'X-Plex-Token': token }
  const secRes = await requestFn(`${base}/library/sections`, { method: 'GET', headers, timeoutMs: 12_000 })
  if (secRes.status === 401 || secRes.status === 403) {
    throw Object.assign(new Error('Plex access key was refused.'), { status: secRes.status })
  }
  if (!secRes.ok) throw Object.assign(new Error('Plex server could not complete this request.'), { status: secRes.status })

  const secData = JSON.parse(secRes.text || '{}')
  if (!secData?.MediaContainer) throw new Error('The server returned an unexpected response.')
  const sections = Array.isArray(secData?.MediaContainer?.Directory) ? secData.MediaContainer.Directory : []
  const titleCache = new Map()
  const out = []

  for (const sec of sections) {
    if (!sec?.key || (sec.type !== 'show' && sec.type !== 'movie')) continue
    const typeNum = sec.type === 'show' ? 4 : 1
    // Paginate Plex sections in 500-item slices so large libraries stay well below the 16 MB JSON bridge cap.
    const PLEX_PAGE = 500
    const MAX_PLEX_ITEMS = 25_000
    const metas = []
    for (let start = 0; start < MAX_PLEX_ITEMS; start += PLEX_PAGE) {
      const itemsRes = await requestFn(
        `${base}/library/sections/${encodeURIComponent(sec.key)}/all?type=${typeNum}&includeGuids=1&X-Plex-Container-Start=${start}&X-Plex-Container-Size=${PLEX_PAGE}`,
        {
          method: 'GET',
          headers,
          timeoutMs: 20_000
        }
      )
      if (!itemsRes.ok || !itemsRes.text) {
        onIncomplete()
        break
      }
      const itemsData = JSON.parse(itemsRes.text)
      const mc = itemsData?.MediaContainer || {}
      const pageMetas = Array.isArray(mc.Metadata) ? mc.Metadata : []
      metas.push(...pageMetas)
      const totalSize = Number(mc.totalSize) || 0
      if (pageMetas.length < PLEX_PAGE || (totalSize > 0 && start + pageMetas.length >= totalSize)) break
    }

    for (const meta of metas) {
      const part = meta?.Media?.[0]?.Part?.[0]
      if (!meta?.ratingKey || !part?.key) continue
      const isMovie = sec.type === 'movie'
      const showTitle = isMovie ? String(meta.title || '') : String(meta.grandparentTitle || '')
      const rawFile = part.file ? baseNameFromUrlPath(String(part.file).replace(/\\/g, '/')) : String(meta.title || '')
      const seasonNum = isMovie ? null : (meta.parentIndex != null && Number.isFinite(Number(meta.parentIndex)) ? Number(meta.parentIndex) : null)
      const epNum = isMovie ? 1 : (meta.index != null && Number.isFinite(Number(meta.index)) && Number(meta.index) >= 0 ? Number(meta.index) : null)

      const guidIds = [meta.guid, ...(Array.isArray(meta.Guid) ? meta.Guid.map((g) => g?.id) : [])]
      let anilistId = extractAnilistIdFromStrings(guidIds)
      let resolvedEp = epNum

      if (!anilistId && typeof resolveMedia === 'function') {
        if (seasonNum === 0) continue
        const seasonTag = seasonNum != null && seasonNum > 1 ? ` S${String(seasonNum).padStart(2, '0')}` : ''
        const lookupTitle = showTitle ? `${showTitle}${seasonTag}` : ''
        const lookupKey = (lookupTitle && epNum != null) ? `title:${lookupTitle.toLowerCase()}|e:${epNum}` : `file:${rawFile.toLowerCase()}`
        if (titleCache.has(lookupKey)) {
          const cached = titleCache.get(lookupKey)
          if (cached?.mediaId) {
            anilistId = cached.mediaId
            if (cached.episode != null) resolvedEp = cached.episode
          }
        } else {
          const hit = await resolveMedia({
            title: lookupTitle,
            filename: rawFile,
            folder: lookupTitle,
            season: seasonNum,
            episode: epNum
          }).catch(() => { onIncomplete(); return null })
          titleCache.set(lookupKey, hit || null)
          if (hit?.mediaId) {
            anilistId = hit.mediaId
            if (hit.episode != null) resolvedEp = hit.episode
          }
        }
      }
      if (!anilistId || resolvedEp == null) continue

      const sep = String(part.key).includes('?') ? '&' : '?'
      const streamUrl = `${base}${part.key}${sep}download=1&X-Plex-Token=${encodeURIComponent(token)}`
      const subtitles = []
      for (const st of Array.isArray(part.Stream) ? part.Stream : []) {
        if (Number(st?.streamType) !== 3 || !st?.key) continue
        const sSep = String(st.key).includes('?') ? '&' : '?'
        subtitles.push({
          index: subtitles.length,
          name: String(st.displayTitle || st.language || `Subtitle ${subtitles.length + 1}`),
          ext: String(st.codec || 'srt').toLowerCase(),
          url: `${base}${st.key}${sSep}X-Plex-Token=${encodeURIComponent(token)}`,
          headers: { 'X-Plex-Token': token }
        })
      }

      const addedSec = Number(meta.addedAt || meta.updatedAt)
      out.push({
        id: serverItemEpisodeId('px', server || base, String(meta.ratingKey)),
        anilistId,
        episode: resolvedEp,
        name: rawFile || (showTitle ? `${showTitle} - Episode ${resolvedEp}` : `Episode ${resolvedEp}`),
        size: Number(part.size) || 0,
        mtime: Number.isFinite(addedSec) && addedSec > 0 ? addedSec * 1000 : 0,
        streamUrl,
        externalUrl: streamUrl,
        headers: { 'X-Plex-Token': token },
        subtitles
      })
    }
  }
  return out
}

/** A success without a folder list is no WebDAV answer, but a sign-in page or the like: taken for one, it would be an empty folder. */
const isDavAnswer = (res) => res.status === 207 || (res.ok && /multistatus/i.test(res.text || ''))

/**
 * Test connection to a WebDAV share.
 */
export async function testWebDav ({ baseUrl, username = '', password = '', requestFn = defaultRequestFn } = {}) {
  const base = normalizeServerUrl(baseUrl)
  if (!base) return { ok: false, error: 'Enter a valid server address first.' }
  const auth = encodeBasicAuth(username, password)
  const headers = {
    Depth: '0',
    'Content-Type': 'application/xml; charset=utf-8',
    ...(auth ? { Authorization: auth } : {})
  }
  try {
    const res = await requestFn(base.endsWith('/') ? base : `${base}/`, {
      method: 'PROPFIND',
      headers,
      body: WEBDAV_PROPFIND_BODY,
      timeoutMs: 8_000
    })
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'Username or password was refused.' }
    if (!isDavAnswer(res)) return { ok: false, error: 'WebDAV server could not complete this request.' }
    const host = new URL(base).hostname
    return {
      ok: true,
      serverName: host ? `WebDAV (${host})` : 'WebDAV',
      serverKind: 'webdav'
    }
  } catch (err) {
    return { ok: false, error: friendlyMediaServerError(err) }
  }
}

/**
 * Crawl a WebDAV share (bounded depth & file count) and match discovered video files to AniList episodes.
 */
export async function fetchWebDavLibrary ({ baseUrl, username = '', password = '', requestFn = defaultRequestFn, resolveMedia = null, maxDepth = 4, maxFiles = 3000, onIncomplete = () => {} } = {}) {
  const base = normalizeServerUrl(baseUrl)
  if (!base) return []
  const auth = encodeBasicAuth(username, password)
  const authHeaders = auth ? { Authorization: auth } : {}
  const rootUrl = base.endsWith('/') ? base : `${base}/`

  const visited = new Set([normalizeDavComparePath(new URL(rootUrl).pathname).toLowerCase()])
  const queue = [{ url: rootUrl, depth: 0 }]
  const videoFiles = []

  while (queue.length && videoFiles.length < maxFiles) {
    const { url, depth } = queue.shift()
    let res
    try {
      res = await requestFn(url, {
        method: 'PROPFIND',
        headers: {
          ...authHeaders,
          Depth: '1',
          'Content-Type': 'application/xml; charset=utf-8'
        },
        body: WEBDAV_PROPFIND_BODY,
        timeoutMs: 15_000
      })
    } catch (err) {
      if (depth === 0) throw err
      onIncomplete()
      continue
    }
    if (res.status === 401 || res.status === 403) {
      if (depth === 0) throw Object.assign(new Error('Username or password was refused.'), { status: res.status })
      continue
    }
    if (!isDavAnswer(res)) {
      if (depth === 0) throw Object.assign(new Error('WebDAV server could not complete this request.'), { status: res.status })
      if (res.status !== 404) onIncomplete()
      continue
    }

    const entries = parseWebDavPropfindXml(res.text, url, rootUrl)
    if (depth > 0 && entries.some((ent) => !ent.isDir && IGNORE_MARKER_FILES.has(String(ent.name || '').toLowerCase()))) {
      continue
    }
    const dirSubs = []
    const dirAudio = []
    const dirVideos = []
    for (const ent of entries) {
      if (ent.isDir) {
        const dirUrl = ent.url.endsWith('/') ? ent.url : `${ent.url}/`
        let visitKey = dirUrl.toLowerCase()
        try { visitKey = normalizeDavComparePath(new URL(dirUrl).pathname).toLowerCase() } catch {}
        if (depth < maxDepth && !visited.has(visitKey)) {
          visited.add(visitKey)
          queue.push({ url: dirUrl, depth: depth + 1 })
        }
        continue
      }
      const ext = fileExtLower(ent.name)
      if (SUB_EXTS.has(ext)) {
        dirSubs.push({ name: ent.name, url: ent.url, ext: ext.slice(1), headers: authHeaders })
      } else if (AUDIO_EXTS.has(ext)) {
        dirAudio.push({ name: ent.name, url: ent.url, ext: ext.slice(1), headers: authHeaders })
      } else if (VIDEO_EXTS.has(ext)) {
        dirVideos.push(ent)
      }
    }
    for (const vid of dirVideos) {
      if (videoFiles.length >= maxFiles) break
      const ctx = folderContextFromUrlPath(vid.url)
      videoFiles.push({
        ...vid,
        folder: ctx.folder,
        season: ctx.season,
        subtitles: matchSiblingSubtitles(vid.name, dirSubs),
        audioTracks: matchSiblingAudio(vid.name, dirAudio)
      })
    }
  }

  return resolveCrawledVideos('dav', videoFiles, authHeaders, resolveMedia, onIncomplete)
}

/**
 * Test connection to an HTTP Directory Index (Nginx, Apache, Caddy, rclone serve http, seedbox).
 */
export async function testHttpIndex ({ baseUrl, username = '', password = '', requestFn = defaultRequestFn } = {}) {
  const base = normalizeServerUrl(baseUrl)
  if (!base) return { ok: false, error: 'Enter a valid server address first.' }
  const auth = encodeBasicAuth(username, password)
  const headers = auth ? { Authorization: auth } : {}
  try {
    const res = await requestFn(base.endsWith('/') ? base : `${base}/`, { method: 'GET', headers, timeoutMs: 8_000 })
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'Username or password was refused.' }
    if (!res.ok) return { ok: false, error: 'The server could not complete this request.' }
    const host = new URL(base).hostname
    return {
      ok: true,
      serverName: host ? `NAS (${host})` : 'Web file folder',
      serverKind: 'http-index'
    }
  } catch (err) {
    return { ok: false, error: friendlyMediaServerError(err) }
  }
}

/**
 * Crawl an HTTP Directory Index (bounded depth & file count) and match video files to AniList episodes.
 */
export async function fetchHttpIndexLibrary ({ baseUrl, username = '', password = '', requestFn = defaultRequestFn, resolveMedia = null, maxDepth = 4, maxFiles = 3000, onIncomplete = () => {} } = {}) {
  const base = normalizeServerUrl(baseUrl)
  if (!base) return []
  const auth = encodeBasicAuth(username, password)
  const authHeaders = auth ? { Authorization: auth } : {}
  const rootUrl = base.endsWith('/') ? base : `${base}/`

  const visited = new Set([rootUrl])
  const queue = [{ url: rootUrl, depth: 0 }]
  const videoFiles = []

  while (queue.length && videoFiles.length < maxFiles) {
    const { url, depth } = queue.shift()
    let res
    try {
      res = await requestFn(url, { method: 'GET', headers: authHeaders, timeoutMs: 15_000 })
    } catch (err) {
      if (depth === 0) throw err
      onIncomplete()
      continue
    }
    if (res.status === 401 || res.status === 403) {
      if (depth === 0) throw Object.assign(new Error('Username or password was refused.'), { status: res.status })
      continue
    }
    if (!res.ok) {
      if (depth === 0) throw Object.assign(new Error('The server could not complete this request.'), { status: res.status })
      if (res.status !== 404) onIncomplete()
      continue
    }

    const entries = parseHttpIndexLinks(res.text, url)
    if (depth > 0 && entries.some((ent) => !ent.isDir && IGNORE_MARKER_FILES.has(String(ent.name || '').toLowerCase()))) {
      continue
    }
    const dirSubs = []
    const dirAudio = []
    const dirVideos = []
    for (const ent of entries) {
      if (ent.isDir) {
        const dirUrl = ent.url.endsWith('/') ? ent.url : `${ent.url}/`
        if (depth < maxDepth && !visited.has(dirUrl)) {
          visited.add(dirUrl)
          queue.push({ url: dirUrl, depth: depth + 1 })
        }
        continue
      }
      const ext = fileExtLower(ent.name)
      if (SUB_EXTS.has(ext)) {
        dirSubs.push({ name: ent.name, url: ent.url, ext: ext.slice(1), headers: authHeaders })
      } else if (AUDIO_EXTS.has(ext)) {
        dirAudio.push({ name: ent.name, url: ent.url, ext: ext.slice(1), headers: authHeaders })
      } else if (VIDEO_EXTS.has(ext)) {
        dirVideos.push(ent)
      }
    }
    for (const vid of dirVideos) {
      if (videoFiles.length >= maxFiles) break
      const ctx = folderContextFromUrlPath(vid.url)
      videoFiles.push({
        ...vid,
        size: 0,
        mtime: 0,
        folder: ctx.folder,
        season: ctx.season,
        subtitles: matchSiblingSubtitles(vid.name, dirSubs),
        audioTracks: matchSiblingAudio(vid.name, dirAudio)
      })
    }
  }

  return resolveCrawledVideos('http', videoFiles, authHeaders, resolveMedia, onIncomplete)
}

function canonicalCrawledPathKey (rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''))
    // Hash only the server-relative pathname so switching between home LAN and backup/Tailscale addresses
    // keeps identical episode IDs and never triggers false "new episodes ready" notifications.
    return decodeURIComponent(u.pathname || '/').replace(/\/+/g, '/')
  } catch {
    return String(rawUrl || '')
  }
}

async function resolveCrawledVideos (prefix, videoFiles, authHeaders, resolveMedia, onIncomplete) {
  if (!videoFiles.length || typeof resolveMedia !== 'function') return []
  const out = []
  // Which numbers lie together in a season's folder says whether a 13 there is its own or counted on from the season before.
  const numbers = seasonFolderNumbers(videoFiles.map((vid) => canonicalCrawledPathKey(vid.url)))
  for (const vid of videoFiles) {
    const hit = await resolveMedia({
      filename: vid.name,
      folder: vid.folder,
      season: vid.season ?? null,
      episode: null,
      path: canonicalCrawledPathKey(vid.url),
      numbers
    }).catch(() => { onIncomplete(); return null })
    if (!hit?.mediaId || hit.episode == null) continue
    out.push({
      id: stableAdapterId(prefix, canonicalCrawledPathKey(vid.url)),
      anilistId: Number(hit.mediaId),
      episode: Number(hit.episode),
      ...(hit.span ? { span: hit.span } : {}),
      name: vid.name,
      size: Number(vid.size) || 0,
      mtime: Number(vid.mtime) || 0,
      streamUrl: vid.url,
      externalUrl: vid.url,
      headers: authHeaders,
      subtitles: vid.subtitles || [],
      ...(vid.audioTracks?.length ? { audioTracks: vid.audioTracks } : {})
    })
  }
  return out
}

/**
 * Unified connection test for any external NAS / media server mode.
 */
export async function testExternalServer (cfg, { baseUrl, requestFn = defaultRequestFn } = {}) {
  const url = normalizeServerUrl(baseUrl || cfg?.url)
  switch (cfg?.mode) {
    case 'jellyfin':
    case 'emby':
      return testJellyfin({ baseUrl: url, mode: cfg.mode, token: cfg.token, requestFn })
    case 'plex':
      return testPlex({ baseUrl: url, token: cfg.token, requestFn })
    case 'webdav':
      return testWebDav({ baseUrl: url, username: cfg.username, password: cfg.password, requestFn })
    case 'http-index':
      return testHttpIndex({ baseUrl: url, username: cfg.username, password: cfg.password, requestFn })
    default:
      return { ok: false, error: `Unsupported external mode: ${cfg?.mode}` }
  }
}

/**
 * Unified library fetch for any external NAS / media server mode.
 * `onIncomplete` is called when a page or folder could not be read, or `resolveMedia` failed (it got no answer; null means no such
 * show), so the answer may lack episodes the server has.
 * A folder that is gone or not allowed for this account is no such failure.
 */
export async function fetchExternalLibrary (cfg, { baseUrl, requestFn = defaultRequestFn, resolveMedia = null, onIncomplete = () => {} } = {}) {
  const url = normalizeServerUrl(baseUrl || cfg?.url)
  const server = normalizeServerUrl(cfg?.url)
  switch (cfg?.mode) {
    case 'jellyfin':
    case 'emby':
      return fetchJellyfinLibrary({ baseUrl: url, mode: cfg.mode, token: cfg.token, userId: cfg.userId, server, requestFn, resolveMedia, onIncomplete })
    case 'plex':
      return fetchPlexLibrary({ baseUrl: url, token: cfg.token, server, requestFn, resolveMedia, onIncomplete })
    case 'webdav':
      return fetchWebDavLibrary({ baseUrl: url, username: cfg.username, password: cfg.password, requestFn, resolveMedia, onIncomplete })
    case 'http-index':
      return fetchHttpIndexLibrary({ baseUrl: url, username: cfg.username, password: cfg.password, requestFn, resolveMedia, onIncomplete })
    default:
      return []
  }
}
