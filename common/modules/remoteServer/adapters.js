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

const VIDEO_EXTS = new Set(['.mkv', '.mp4', '.webm', '.m4v', '.avi', '.mov', '.ts', '.m2ts', '.wmv', '.flv'])
const SUB_EXTS = new Set(['.ass', '.ssa', '.srt', '.vtt'])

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
  return String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
}

function fileExtLower (name) {
  const clean = String(name || '').split(/[?#]/)[0]
  const dot = clean.lastIndexOf('.')
  if (dot < 0) return ''
  return clean.slice(dot).toLowerCase()
}

function fileStemLower (name) {
  const clean = String(name || '').split(/[?#]/)[0]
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

function parentFolderFromUrlPath (urlOrPath) {
  const clean = String(urlOrPath || '').split(/[?#]/)[0].replace(/\/+$/, '')
  const parts = clean.split('/').filter(Boolean)
  if (parts.length < 2) return ''
  const raw = parts[parts.length - 2]
  try { return decodeURIComponent(raw) } catch { return raw }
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
    if (subStem === stem || subStem.startsWith(`${stem}.`) || subStem.startsWith(`${stem} `) || subStem.startsWith(`${stem}_`)) {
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

/**
 * Parse a WebDAV `PROPFIND` `207 Multi-Status` XML response into entries.
 * Handles arbitrary DAV namespace prefixes (`D:`, `d:`, `dav:`, or default namespace).
 *
 * @param {string} xml
 * @param {string} currentDirUrl
 * @returns {Array<{ href: string, url: string, name: string, isDir: boolean, size: number, mtime: number }>}
 */
export function parseWebDavPropfindXml (xml, currentDirUrl) {
  const text = String(xml || '')
  if (!text) return []
  let baseUrlObj
  try {
    baseUrlObj = new URL(currentDirUrl.endsWith('/') ? currentDirUrl : `${currentDirUrl}/`)
  } catch {
    return []
  }
  const currentNormPath = baseUrlObj.pathname.replace(/\/+$/, '') || '/'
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
    if (resolved.origin !== baseUrlObj.origin) continue
    const entryNormPath = resolved.pathname.replace(/\/+$/, '') || '/'
    // Skip self directory entry
    if (entryNormPath === currentNormPath) continue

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
 * @returns {Promise<{ ok: boolean, mode?: string, serverName?: string, serverKind?: string, detail?: string, error?: string }>}
 */
export async function detectServerProtocol (rawUrl, { requestFn = defaultRequestFn, timeoutMs = 6_000 } = {}) {
  const base = normalizeServerUrl(rawUrl)
  if (!base) return { ok: false, error: 'Enter a valid http:// or https:// address first.' }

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
          serverName: 'HTTP NAS',
          detail: `HTTP directory (${links.length} entries)`
        }
      }
    }
    if (r.status === 401) {
      return {
        ok: true,
        mode: 'webdav',
        serverKind: 'webdav',
        serverName: 'NAS',
        detail: 'Protected server (try WebDAV or HTTP Directory with username & password)'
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
export async function authenticateJellyfin ({ baseUrl, mode = 'jellyfin', username = '', password = '', requestFn = defaultRequestFn } = {}) {
  const base = normalizeServerUrl(baseUrl)
  if (!base) return { ok: false, error: 'Enter a valid server URL first.' }
  if (!String(username || '').trim()) return { ok: false, error: 'Enter your username.' }
  const prefix = mode === 'emby' ? '/emby' : ''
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
    if (!res.ok) return { ok: false, error: `Server returned HTTP ${res.status}` }
    const data = JSON.parse(res.text || '{}')
    const token = String(data?.AccessToken || '').trim()
    const userId = String(data?.User?.Id || '').trim()
    if (!token) return { ok: false, error: 'Server did not return an access token.' }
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
    return { ok: false, error: String(err?.message || err) }
  }
}

/**
 * Test connection to Jellyfin or Emby with an existing API key / access token.
 */
export async function testJellyfin ({ baseUrl, mode = 'jellyfin', token = '', requestFn = defaultRequestFn } = {}) {
  const base = normalizeServerUrl(baseUrl)
  if (!base || !token) return { ok: false, error: 'Enter server address and API key (or sign in).' }
  const prefix = mode === 'emby' ? '/emby' : ''
  const headers = {
    Accept: 'application/json',
    'X-Emby-Token': token,
    'X-Emby-Authorization': `${JELLYFIN_AUTH_HEADER}, Token="${token}"`
  }
  try {
    const res = await requestFn(`${base}${prefix}/System/Info`, { method: 'GET', headers, timeoutMs: 8_000 })
    if (res.status === 401) return { ok: false, error: 'API key or token was refused.' }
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
    if (me.status === 401 || me.status === 403) return { ok: false, error: 'API key or token was refused.' }
    if (!me.ok) return { ok: false, error: `HTTP ${me.status}` }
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
    return { ok: false, error: String(err?.message || err) }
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
export async function fetchJellyfinLibrary ({ baseUrl, mode = 'jellyfin', token, userId = '', requestFn = defaultRequestFn, resolveMedia = null } = {}) {
  const base = normalizeServerUrl(baseUrl)
  if (!base || !token) return []
  const prefix = mode === 'emby' ? '/emby' : ''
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
  const itemsPath = uid
    ? `${prefix}/Users/${encodeURIComponent(uid)}/Items?IncludeItemTypes=Episode,Movie&Recursive=true&Fields=${fields}&Limit=5000`
    : `${prefix}/Items?IncludeItemTypes=Episode,Movie&Recursive=true&Fields=${fields}&Limit=5000`

  const res = await requestFn(`${base}${itemsPath}`, { method: 'GET', headers, timeoutMs: 20_000 })
  if (res.status === 401 || res.status === 403) {
    throw Object.assign(new Error('API key or token was refused.'), { status: res.status })
  }
  if (!res.ok) throw Object.assign(new Error(`Server returned HTTP ${res.status}`), { status: res.status })

  const payload = JSON.parse(res.text || '{}')
  const items = Array.isArray(payload?.Items) ? payload.Items : []
  const seriesIdCache = new Map()
  const out = []

  // First pass: collect Series-level ProviderIds if present via a lightweight Series fetch
  try {
    const seriesPath = uid
      ? `${prefix}/Users/${encodeURIComponent(uid)}/Items?IncludeItemTypes=Series&Recursive=true&Fields=ProviderIds&Limit=2000`
      : `${prefix}/Items?IncludeItemTypes=Series&Recursive=true&Fields=ProviderIds&Limit=2000`
    const sRes = await requestFn(`${base}${seriesPath}`, { method: 'GET', headers, timeoutMs: 12_000 })
    if (sRes.ok && sRes.text) {
      const sData = JSON.parse(sRes.text)
      for (const s of sData?.Items || []) {
        const alId = extractAnilistIdFromProviderIds(s?.ProviderIds)
        if (s?.Id && alId) seriesIdCache.set(String(s.Id), alId)
      }
    }
  } catch {}

  const titleCache = new Map()
  const idPrefix = mode === 'emby' ? 'em' : 'jf'

  for (const item of items) {
    if (!item?.Id) continue
    const isMovie = item.Type === 'Movie'
    const rawName = item.Path ? baseNameFromUrlPath(item.Path.replace(/\\/g, '/')) : String(item.Name || '')
    const seriesName = isMovie ? String(item.Name || '') : String(item.SeriesName || '')
    const epNum = isMovie ? 1 : (Number.isFinite(Number(item.IndexNumber)) && Number(item.IndexNumber) >= 0 ? Number(item.IndexNumber) : null)

    let anilistId = extractAnilistIdFromProviderIds(item.ProviderIds) || (item.SeriesId ? seriesIdCache.get(String(item.SeriesId)) : null) || null
    let resolvedEp = epNum

    if (!anilistId && typeof resolveMedia === 'function') {
      const lookupKey = seriesName ? `title:${seriesName.toLowerCase()}` : `file:${rawName.toLowerCase()}`
      if (titleCache.has(lookupKey)) {
        const cached = titleCache.get(lookupKey)
        if (cached?.mediaId) {
          anilistId = cached.mediaId
          if (resolvedEp == null && cached.episode != null) resolvedEp = cached.episode
        }
      } else {
        const hit = await resolveMedia({
          title: seriesName,
          filename: rawName,
          folder: seriesName,
          episode: epNum
        }).catch(() => null)
        titleCache.set(lookupKey, hit || null)
        if (hit?.mediaId) {
          anilistId = hit.mediaId
          if (resolvedEp == null && hit.episode != null) resolvedEp = hit.episode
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
      id: safeItemEpisodeId(idPrefix, String(item.Id)),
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
  if (!base || !token) return { ok: false, error: 'Enter your Plex server URL and X-Plex-Token.' }
  try {
    const res = await requestFn(`${base}/`, {
      method: 'GET',
      headers: { Accept: 'application/json', 'X-Plex-Token': token },
      timeoutMs: 8_000
    })
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'Plex token was refused.' }
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
    const data = JSON.parse(res.text || '{}')
    const mc = data?.MediaContainer || {}
    return {
      ok: true,
      serverName: String(mc.friendlyName || 'Plex'),
      serverKind: 'plex',
      version: String(mc.version || '')
    }
  } catch (err) {
    return { ok: false, error: String(err?.message || err) }
  }
}

/**
 * Fetch show episodes & movies from a Plex Media Server and map them to Shiro RemoteEpisode entries.
 */
export async function fetchPlexLibrary ({ baseUrl, token, requestFn = defaultRequestFn, resolveMedia = null } = {}) {
  const base = normalizeServerUrl(baseUrl)
  if (!base || !token) return []
  const headers = { Accept: 'application/json', 'X-Plex-Token': token }
  const secRes = await requestFn(`${base}/library/sections`, { method: 'GET', headers, timeoutMs: 12_000 })
  if (secRes.status === 401 || secRes.status === 403) {
    throw Object.assign(new Error('Plex token was refused.'), { status: secRes.status })
  }
  if (!secRes.ok) throw Object.assign(new Error(`Plex returned HTTP ${secRes.status}`), { status: secRes.status })

  const secData = JSON.parse(secRes.text || '{}')
  const sections = Array.isArray(secData?.MediaContainer?.Directory) ? secData.MediaContainer.Directory : []
  const titleCache = new Map()
  const out = []

  for (const sec of sections) {
    if (!sec?.key || (sec.type !== 'show' && sec.type !== 'movie')) continue
    const typeNum = sec.type === 'show' ? 4 : 1
    const itemsRes = await requestFn(`${base}/library/sections/${encodeURIComponent(sec.key)}/all?type=${typeNum}&includeGuids=1`, {
      method: 'GET',
      headers,
      timeoutMs: 20_000
    })
    if (!itemsRes.ok || !itemsRes.text) continue
    const itemsData = JSON.parse(itemsRes.text)
    const metas = Array.isArray(itemsData?.MediaContainer?.Metadata) ? itemsData.MediaContainer.Metadata : []

    for (const meta of metas) {
      const part = meta?.Media?.[0]?.Part?.[0]
      if (!meta?.ratingKey || !part?.key) continue
      const isMovie = sec.type === 'movie'
      const showTitle = isMovie ? String(meta.title || '') : String(meta.grandparentTitle || '')
      const rawFile = part.file ? baseNameFromUrlPath(String(part.file).replace(/\\/g, '/')) : String(meta.title || '')
      const epNum = isMovie ? 1 : (Number.isFinite(Number(meta.index)) && Number(meta.index) >= 0 ? Number(meta.index) : null)

      const guidIds = [meta.guid, ...(Array.isArray(meta.Guid) ? meta.Guid.map((g) => g?.id) : [])]
      let anilistId = extractAnilistIdFromStrings(guidIds)
      let resolvedEp = epNum

      if (!anilistId && typeof resolveMedia === 'function') {
        const lookupKey = showTitle ? `title:${showTitle.toLowerCase()}` : `file:${rawFile.toLowerCase()}`
        if (titleCache.has(lookupKey)) {
          const cached = titleCache.get(lookupKey)
          if (cached?.mediaId) {
            anilistId = cached.mediaId
            if (resolvedEp == null && cached.episode != null) resolvedEp = cached.episode
          }
        } else {
          const hit = await resolveMedia({
            title: showTitle,
            filename: rawFile,
            folder: showTitle,
            episode: epNum
          }).catch(() => null)
          titleCache.set(lookupKey, hit || null)
          if (hit?.mediaId) {
            anilistId = hit.mediaId
            if (resolvedEp == null && hit.episode != null) resolvedEp = hit.episode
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
        id: safeItemEpisodeId('px', String(meta.ratingKey)),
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

/**
 * Test connection to a WebDAV share.
 */
export async function testWebDav ({ baseUrl, username = '', password = '', requestFn = defaultRequestFn } = {}) {
  const base = normalizeServerUrl(baseUrl)
  if (!base) return { ok: false, error: 'Enter a valid WebDAV URL.' }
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
    if (res.status !== 207 && !res.ok) return { ok: false, error: `WebDAV returned HTTP ${res.status}` }
    const host = new URL(base).hostname
    return {
      ok: true,
      serverName: host ? `WebDAV (${host})` : 'WebDAV',
      serverKind: 'webdav'
    }
  } catch (err) {
    return { ok: false, error: String(err?.message || err) }
  }
}

/**
 * Crawl a WebDAV share (bounded depth & file count) and match discovered video files to AniList episodes.
 */
export async function fetchWebDavLibrary ({ baseUrl, username = '', password = '', requestFn = defaultRequestFn, resolveMedia = null, maxDepth = 4, maxFiles = 3000 } = {}) {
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
    const res = await requestFn(url, {
      method: 'PROPFIND',
      headers: {
        ...authHeaders,
        Depth: '1',
        'Content-Type': 'application/xml; charset=utf-8'
      },
      body: WEBDAV_PROPFIND_BODY,
      timeoutMs: 15_000
    })
    if (res.status === 401 || res.status === 403) {
      throw Object.assign(new Error('Username or password was refused.'), { status: res.status })
    }
    if (res.status !== 207 && !res.ok) {
      if (depth === 0) throw Object.assign(new Error(`WebDAV returned HTTP ${res.status}`), { status: res.status })
      continue
    }

    const entries = parseWebDavPropfindXml(res.text, url)
    const dirSubs = []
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
      } else if (VIDEO_EXTS.has(ext)) {
        dirVideos.push(ent)
      }
    }
    for (const vid of dirVideos) {
      if (videoFiles.length >= maxFiles) break
      videoFiles.push({
        ...vid,
        folder: parentFolderFromUrlPath(vid.url),
        subtitles: matchSiblingSubtitles(vid.name, dirSubs)
      })
    }
  }

  return resolveCrawledVideos('dav', videoFiles, authHeaders, resolveMedia)
}

/**
 * Test connection to an HTTP Directory Index (Nginx, Apache, Caddy, rclone serve http, seedbox).
 */
export async function testHttpIndex ({ baseUrl, username = '', password = '', requestFn = defaultRequestFn } = {}) {
  const base = normalizeServerUrl(baseUrl)
  if (!base) return { ok: false, error: 'Enter a valid HTTP(S) directory URL.' }
  const auth = encodeBasicAuth(username, password)
  const headers = auth ? { Authorization: auth } : {}
  try {
    const res = await requestFn(base.endsWith('/') ? base : `${base}/`, { method: 'GET', headers, timeoutMs: 8_000 })
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'Username or password was refused.' }
    if (!res.ok) return { ok: false, error: `Server returned HTTP ${res.status}` }
    const host = new URL(base).hostname
    return {
      ok: true,
      serverName: host ? `NAS (${host})` : 'HTTP NAS',
      serverKind: 'http-index'
    }
  } catch (err) {
    return { ok: false, error: String(err?.message || err) }
  }
}

/**
 * Crawl an HTTP Directory Index (bounded depth & file count) and match video files to AniList episodes.
 */
export async function fetchHttpIndexLibrary ({ baseUrl, username = '', password = '', requestFn = defaultRequestFn, resolveMedia = null, maxDepth = 4, maxFiles = 3000 } = {}) {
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
    const res = await requestFn(url, { method: 'GET', headers: authHeaders, timeoutMs: 15_000 })
    if (res.status === 401 || res.status === 403) {
      throw Object.assign(new Error('Username or password was refused.'), { status: res.status })
    }
    if (!res.ok) {
      if (depth === 0) throw Object.assign(new Error(`Server returned HTTP ${res.status}`), { status: res.status })
      continue
    }

    const entries = parseHttpIndexLinks(res.text, url)
    const dirSubs = []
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
      } else if (VIDEO_EXTS.has(ext)) {
        dirVideos.push(ent)
      }
    }
    for (const vid of dirVideos) {
      if (videoFiles.length >= maxFiles) break
      videoFiles.push({
        ...vid,
        size: 0,
        mtime: 0,
        folder: parentFolderFromUrlPath(vid.url),
        subtitles: matchSiblingSubtitles(vid.name, dirSubs)
      })
    }
  }

  return resolveCrawledVideos('http', videoFiles, authHeaders, resolveMedia)
}

async function resolveCrawledVideos (prefix, videoFiles, authHeaders, resolveMedia) {
  if (!videoFiles.length || typeof resolveMedia !== 'function') return []
  const out = []
  for (const vid of videoFiles) {
    const hit = await resolveMedia({
      filename: vid.name,
      folder: vid.folder,
      episode: null
    }).catch(() => null)
    if (!hit?.mediaId || hit.episode == null) continue
    out.push({
      id: stableAdapterId(prefix, vid.url),
      anilistId: Number(hit.mediaId),
      episode: Number(hit.episode),
      name: vid.name,
      size: Number(vid.size) || 0,
      mtime: Number(vid.mtime) || 0,
      streamUrl: vid.url,
      externalUrl: vid.url,
      headers: authHeaders,
      subtitles: vid.subtitles || []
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
 */
export async function fetchExternalLibrary (cfg, { baseUrl, requestFn = defaultRequestFn, resolveMedia = null } = {}) {
  const url = normalizeServerUrl(baseUrl || cfg?.url)
  switch (cfg?.mode) {
    case 'jellyfin':
    case 'emby':
      return fetchJellyfinLibrary({ baseUrl: url, mode: cfg.mode, token: cfg.token, userId: cfg.userId, requestFn, resolveMedia })
    case 'plex':
      return fetchPlexLibrary({ baseUrl: url, token: cfg.token, requestFn, resolveMedia })
    case 'webdav':
      return fetchWebDavLibrary({ baseUrl: url, username: cfg.username, password: cfg.password, requestFn, resolveMedia })
    case 'http-index':
      return fetchHttpIndexLibrary({ baseUrl: url, username: cfg.username, password: cfg.password, requestFn, resolveMedia })
    default:
      return []
  }
}
