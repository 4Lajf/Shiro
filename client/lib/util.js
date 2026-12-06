import { createHash } from 'crypto'
import { videoRx } from '@/modules/util.js'
import querystring from 'querystring'
import parseTorrent from 'parse-torrent'
import { stat } from 'fs/promises'
import path from 'path'
import { defaultDownloadDir } from './defaultDownloadDir.js'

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
 * Calculates progress and total size from a cached torrent.
 * @param {Object} cache - Cached torrent object.
 * @param {Uint8Array} cache._bitfield - Bitfield indicating completed pieces.
 * @returns {Promise<{progress: number, size: number} | null>}
 */
export async function getProgressAndSize(cache) {
  if (!cache) return null
  try {
    if (!cache?.pieces?.length || !cache._bitfield) return { progress: 0, size: cache?.length || 0 }
    const bits = new Uint8Array(cache._bitfield)
    let pieces = 0
    for (let i = 0; i < cache.pieces.length; i++) {
      if (bits[i >> 3] & (1 << (7 - (i & 7)))) pieces++
    }
    return { progress: (pieces / cache.pieces.length) || 0, size: cache.length || 0 }
  } catch {
    return { progress: 0, size: 0}
  }
}

/**
 * Checks whether all video files in a torrent are fully downloaded and match expected sizes.
 * @param {Object} cache - Cached torrent object.
 * @param {string} torrentPath - Path to downloaded torrent content.
 * @returns {Promise<boolean|null>} True if complete, false if incomplete, null if invalid input.
 */
export async function hasIntegrity(cache, torrentPath) {
  if (!cache || torrentPath == null) return null
  try {
    if (cache.files && cache.files.length) {
      for (const file of cache.files?.filter(file => videoRx.test(file.name))) {
        const stats = await stat(path.join(torrentPath, file.path))
        if (stats.size !== file.length) return false
      }
    }
    return true
  } catch {
    return false
  }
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

export async function getInfoHash(input) {
  if (!input?.length) return null
  try {
    if (typeof input === 'string' && /^https?:\/\//i.test(input)) {
      const res = await fetch(input, { signal: AbortSignal.timeout(15_000) })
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
        input = merged
      } else {
        const buf = new Uint8Array(await res.arrayBuffer())
        if (buf.byteLength > MAX_TORRENT_DOWNLOAD_BYTES) throw new Error('Torrent file exceeds 10 MB limit')
        input = buf
      }
    }
    const parsed = await parseTorrent(input)
    if (!parsed.infoHash) throw new Error('Invalid torrent data or magnet link')
    return parsed.infoHash.toLowerCase()
  } catch (error) {
    console.debug(error)
    return null
  }
}