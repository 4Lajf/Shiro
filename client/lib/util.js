import { createHash } from 'crypto'
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { isOwnNetworkHost } from '@/modules/linkDownload.js'
import querystring from 'querystring'
import parseTorrent from 'parse-torrent'
import { defaultDownloadDir } from './defaultDownloadDir.js'
import { ADDRESS_ATTEMPT_MS, lookupOf } from './relayServer.js'

/**
 * Temporary directory path for WebTorrent usage (used for fallback): the download folder when none is set, the same one the
 * Library counts (defaultDownloadDir.js).
 */
export const TMP = defaultDownloadDir()

/**
 * Converts an object into a URL query string with safe encoding for special characters.
 * @param {Object} obj - Object to convert.
 * @returns {string} Encoded query string.
 */
export const stringifyQuery = obj => {
  let ret = querystring.stringify(obj, null, null, { encodeURIComponent: escape })
  ret = ret.replace(/[@*/+]/g, char => // `escape` doesn't encode the characters @*/+ so we do it manually
      `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
  return ret
}

/**
 * Converts an Error/Event/unknown value into a human-readable string.
 * @param {any} e - Error, Event, or any value.
 * @returns {string} String representation of the error.
 */
export function errorToString (e) {
  if (typeof Event !== 'undefined' && e instanceof Event) {
    if (e.error) return errorToString(e.error)
    if (e.message) return errorToString(e.message)
    if (e.reason) return errorToString(e.reason)
    return JSON.stringify(e)
  }
  if (typeof Error !== 'undefined' && e instanceof Error) {
    if (e.message) return errorToString(e.message)
    if (e.cause) return errorToString(e.cause)
    if (e.reason) return errorToString(e.reason)
    if (e.name) return errorToString(e.name)
    return JSON.stringify(e)
  }
  if (typeof e !== 'string') return JSON.stringify(e)
  return e
}

/**
 * Creates a SHA-1 hash from the given data.
 * @param {ArrayBuffer|Uint8Array|string} data - Data to hash.
 * @returns {string} Hex-encoded SHA-1 hash.
 */
export function makeHash(data) {
  return createHash('sha1').update(data).digest('hex')
}

/**
 * The identity one file inside a torrent is known by everywhere else in the app.
 *
 * `animehash` keys its per-file episode mappings by this, so anything that wants to *re-point*
 * a mapping — the file manager's episode field, the download list's "wrong episode?" — has to
 * arrive at the same string the file list was published under. It is a pure derivation, which
 * is the whole reason that is possible; extracted so the two producers cannot drift apart.
 *
 * @param {string} infoHash
 * @param {string} name file's own name, not its path within the torrent
 * @param {number} size
 * @returns {string}
 */
export function fileHashFor(infoHash, name, size) {
  return makeHash(`${infoHash}:${name}:${size}`)
}

/**
 * Extracts or computes the info hash from a magnet URI, torrent URL, or torrent file buffer.
 * @param {string|Uint8Array|Buffer} input - Magnet link, torrent URL, or torrent file data.
 * @returns {Promise<string>} Hex-encoded info hash.
 * @throws {Error} If format is unsupported or data is invalid.
 */
const MAX_TORRENT_DOWNLOAD_BYTES = 10 * 1024 * 1024
const STRIPPED_MAGNET_PARAM_RX = /^(?:xs|as|ws|x\.pe)(?:\.\d+)?$/i

export function isUnsafeNetworkUrl (rawUrl) {
  try {
    const clean = String(rawUrl || '').trim()
    const u = new URL(clean)
    if (!['http:', 'https:'].includes(u.protocol) || !u.hostname || u.username || u.password) return true
    const written = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?(\[[^\]]*\]|[^:/?#]*)/i.exec(clean)?.[1] || ''
    return isOwnNetworkHost(u.hostname) || isOwnNetworkHost(written)
  } catch {
    return true
  }
}

export function sanitizeMagnetUri (raw) {
  const trimmed = String(raw || '').trim()
  if (!/^magnet:\?/i.test(trimmed)) return trimmed
  const query = trimmed.slice(trimmed.indexOf('?') + 1)
  const kept = []
  for (const part of query.split('&')) {
    if (!part) continue
    const eq = part.indexOf('=')
    const key = eq === -1 ? part : part.slice(0, eq)
    if (STRIPPED_MAGNET_PARAM_RX.test(key)) continue
    kept.push(part)
  }
  return `magnet:?${kept.join('&')}`
}

async function pinnedTorrentHop (urlObj, pinned, maxBytes, timeoutMs = 15_000) {
  const isHttps = urlObj.protocol === 'https:'
  const mod = isHttps ? https : http
  const cleanHost = urlObj.hostname.replace(/^\[|\]$/g, '')
  return await new Promise((resolve, reject) => {
    let settled = false
    const done = (err, val) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (err) reject(err)
      else resolve(val)
    }
    const req = mod.request({
      protocol: urlObj.protocol,
      hostname: cleanHost,
      port: urlObj.port || (isHttps ? 443 : 80),
      path: `${urlObj.pathname}${urlObj.search}`,
      method: 'GET',
      headers: { Host: urlObj.host, 'User-Agent': 'Shiro/1.0' },
      ...(isHttps ? { servername: net.isIP(cleanHost) ? undefined : cleanHost } : {}),
      lookup: lookupOf(pinned),
      autoSelectFamily: true,
      autoSelectFamilyAttemptTimeout: ADDRESS_ATTEMPT_MS
    }, (res) => {
      const status = res.statusCode || 0
      const loc = Array.isArray(res.headers.location) ? res.headers.location[0] : res.headers.location
      if (status >= 300 && status < 400) {
        res.resume()
        res.destroy()
        done(null, { status, location: loc || '' })
        return
      }
      if (status < 200 || status >= 300) {
        res.resume()
        res.destroy()
        done(new Error(`Failed to fetch: ${status}`))
        return
      }
      const contentLen = Number(res.headers['content-length'] || 0)
      if (Number.isFinite(contentLen) && contentLen > maxBytes) {
        res.destroy()
        done(new Error('Torrent file exceeds 10 MB limit'))
        return
      }
      const chunks = []
      let total = 0
      res.on('data', (chunk) => {
        total += chunk.length
        if (total > maxBytes) {
          try { res.destroy() } catch {}
          done(new Error('Torrent file exceeds 10 MB limit'))
          return
        }
        chunks.push(chunk)
      })
      res.on('end', () => {
        done(null, { status, bytes: new Uint8Array(Buffer.concat(chunks, total)) })
      })
      res.on('error', (err) => done(err))
    })
    const timer = setTimeout(() => {
      try { req.destroy() } catch {}
      done(new Error('Torrent fetch timed out'))
    }, timeoutMs)
    timer.unref?.()
    req.on('error', (err) => done(err))
    req.end()
  })
}

export async function fetchSafeTorrentBytes (rawUrl, { fetchImpl = null, lookupImpl = null, maxRedirects = 3 } = {}) {
  let currentUrl = String(rawUrl || '').trim()
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (isUnsafeNetworkUrl(currentUrl)) throw new Error('Refused torrent URL targeting a private or invalid host')
    if (typeof fetchImpl === 'function') {
      const res = await fetchImpl(currentUrl, { redirect: 'manual', signal: AbortSignal.timeout(15_000) })
      if (res.status >= 300 && res.status < 400) {
        res.body?.cancel?.().catch(() => {})
        const loc = res.headers?.get?.('location')
        if (!loc || hop === maxRedirects) throw new Error(`Torrent URL redirect blocked (${res.status})`)
        currentUrl = new URL(loc, currentUrl).href
        continue
      }
      if (!res.ok) throw new Error(`Failed to fetch: ${res.status}`)
      const contentLen = Number(res.headers?.get?.('content-length'))
      if (Number.isFinite(contentLen) && contentLen > MAX_TORRENT_DOWNLOAD_BYTES) {
        res.body?.cancel?.().catch(() => {})
        throw new Error('Torrent file exceeds 10 MB limit')
      }
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader()
        const chunks = []
        let total = 0
        try {
          while (true) {
            const { value, done } = await reader.read()
            if (done) break
            if (!value) continue
            total += value.byteLength
            if (total > MAX_TORRENT_DOWNLOAD_BYTES) {
              await reader.cancel().catch(() => {})
              throw new Error('Torrent file exceeds 10 MB limit')
            }
            chunks.push(value)
          }
        } finally {
          try { reader.releaseLock() } catch {}
        }
        const merged = new Uint8Array(total)
        let offset = 0
        for (const chunk of chunks) {
          merged.set(chunk, offset)
          offset += chunk.byteLength
        }
        return merged
      }
      const buf = new Uint8Array(await res.arrayBuffer())
      if (buf.byteLength > MAX_TORRENT_DOWNLOAD_BYTES) throw new Error('Torrent file exceeds 10 MB limit')
      return buf
    }
    const urlObj = new URL(currentUrl)
    const host = urlObj.hostname.replace(/^\[|\]$/g, '')
    /** @type {Array<{ address: string, family: number }>} */
    let pinned = []
    if (net.isIP(host)) {
      pinned = [{ address: host, family: net.isIP(host) }]
    } else {
      const resolver = typeof lookupImpl === 'function' ? lookupImpl : (h, o) => dns.lookup(h, o)
      const addrs = await resolver(host, { all: true })
      if (!Array.isArray(addrs) || !addrs.length) throw new Error('DNS resolution returned no addresses')
      if (addrs.some((a) => !a?.address || isOwnNetworkHost(a.address))) {
        throw new Error('Refused torrent URL resolving to a private or local IP')
      }
      pinned = addrs.map(({ address }) => ({ address: String(address), family: net.isIP(address) === 6 ? 6 : 4 }))
    }
    const res = await pinnedTorrentHop(urlObj, pinned, MAX_TORRENT_DOWNLOAD_BYTES)
    if (res.status >= 300 && res.status < 400) {
      if (!res.location || hop === maxRedirects) throw new Error(`Torrent URL redirect blocked (${res.status})`)
      currentUrl = new URL(res.location, currentUrl).href
      continue
    }
    return res.bytes
  }
  throw new Error('Too many redirects fetching torrent')
}

/**
 * Validate and normalize any torrent input before handing it to `parse-torrent` or WebTorrent:
 * - Magnets have `xs`/`as`/`ws`/`x.pe` stripped (prevents blind SSRF / DoS fetches).
 * - `http(s)` `.torrent` URLs are fetched once with non-private-host + 10 MiB / 15 s caps and returned as bytes.
 * - Bare 40-hex / 32-base32 hashes become clean magnet URIs.
 * - Arbitrary strings (local/UNC paths) are rejected so `parse-torrent` never calls `fs.readFile`.
 */
export async function normalizeTorrentInput (input, opts) {
  if (!input) return null
  if (input instanceof Uint8Array || Buffer.isBuffer(input)) return input
  if (typeof input === 'object' && typeof input.__shiroB64Bytes === 'string') {
    return Buffer.from(input.__shiroB64Bytes, 'base64')
  }
  if (typeof input === 'object') return input
  if (typeof input !== 'string') throw new Error('Unsupported torrent input')
  const trimmed = input.trim()
  if (!trimmed) return null
  if (/^magnet:\?/i.test(trimmed)) return sanitizeMagnetUri(trimmed)
  if (/^[a-f0-9]{40}$/i.test(trimmed) || /^[a-z2-7]{32}$/i.test(trimmed)) {
    return `magnet:?xt=urn:btih:${trimmed.toLowerCase()}`
  }
  if (/^https?:\/\//i.test(trimmed)) return await fetchSafeTorrentBytes(trimmed, opts)
  throw new Error('Unsupported torrent source')
}

export async function getInfoHash(input) {
  if (!input?.length) return null
  try {
    if (typeof input === 'string') {
      input = await normalizeTorrentInput(input)
      if (!input) return null
    }
    const parsed = await parseTorrent(input)
    if (!parsed.infoHash) throw new Error('Invalid torrent data or magnet link')
    return parsed.infoHash.toLowerCase()
  } catch (error) {
    console.debug(error)
    return null
  }
}

/**
 * Inspect normalized torrent input (magnet or .torrent bytes) and return its lowercase
 * 40-hex infohash and whether the torrent is marked private (`private: 1`).
 * Private torrents must never be sent to third-party debrid services.
 * @param {string|Uint8Array|Buffer|object} input
 * @returns {Promise<{ infoHash: string | null, isPrivate: boolean, name: string }>}
 */
export async function inspectTorrentInput (input) {
  if (!input) return { infoHash: null, isPrivate: false, name: '' }
  try {
    let target = input
    if (typeof target === 'string') {
      target = await normalizeTorrentInput(target)
      if (!target) return { infoHash: null, isPrivate: false, name: '' }
    }
    const parsed = await parseTorrent(target)
    const infoHash = typeof parsed?.infoHash === 'string' ? parsed.infoHash.toLowerCase() : null
    const isPrivate = Boolean(parsed?.private || parsed?.info?.private)
    const name = typeof parsed?.name === 'string' ? parsed.name : ''
    return { infoHash, isPrivate, name }
  } catch {
    return { infoHash: null, isPrivate: false, name: '' }
  }
}