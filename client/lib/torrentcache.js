import { join, resolve, sep } from 'path'
import { mkdir, readFile, writeFile, unlink, access, readdir, rename } from 'fs/promises'
import { randomBytes } from 'crypto'
import parseTorrent from 'parse-torrent'
import bencode from 'bencode'
import { protectWritePlace } from './writePlaces.js'
import { onceFree } from './busyFiles.js'

function resolveSafeKeyPath (baseDir, key) {
  if (typeof key !== 'string' || !key || key === '.' || key === '..' || key.includes('/') || key.includes('\\') || key.includes('\0')) {
    return null
  }
  const base = resolve(baseDir)
  const target = resolve(base, key)
  if (!target.startsWith(base + sep)) return null
  return target
}

export default class Cache {

  /**
   * Creates a new TorrentStore instance with a cache folder inside the given torrent path.
   * @param {string} torrentPath - Base path where the cache folder will be created, this SHOULD be where WebTorrent is storing its files!
   */
  constructor(torrentPath) {
    const targetPath = join(torrentPath, 'shiro-cache')
    protectWritePlace(targetPath) // No release writes into it, wherever the release itself is written (writePlaces.js).
    this.cacheFolder = mkdir(targetPath, { recursive: true }).then(() => targetPath)
    /** @type {Map<string, Promise<boolean>>} */
    this._writeLocks = new Map()
  }

  /**
   * Reads and decodes a stored torrent entry by key.
   * @param {string} key - The key (filename) to read.
   * @returns {Promise<Object|null>} Decoded stored object or null if not found/error.
   */
  async get(key) {
    if (!key) return null
    try {
      const target = resolveSafeKeyPath(await this.cacheFolder, key)
      if (!target) return null
      const data = await onceFree(() => readFile(target))
      if (!data.length) return null
      const parsed = await parseTorrent(data)
      const customFields = {}
      for (const [k, value] of Object.entries(bencode.decode(data))) {
        if (!(k in parsed)) customFields[k] = value
      }
      const { announce, urlList, ...safeParsed } = { ...parsed, ...customFields }
      return safeParsed
    } catch {
      return null
    }
  }

  /**
   * The entry of a magnet that was closed before its data came (`savePendingTorrent`). There is no torrent in it yet, so `get` knows nothing of it.
   * @param {string} key - The key (filename) to read.
   * @returns {Promise<Object|null>} Stored fields with the magnet and the hash as text, or null when it is no such entry.
   */
  async getPending(key) {
    if (!key) return null
    try {
      const target = resolveSafeKeyPath(await this.cacheFolder, key)
      if (!target) return null
      const entry = bencode.decode(await onceFree(() => readFile(target)))
      if (entry?.info || !entry?.pendingMagnet) return null
      return { ...entry, pendingMagnet: Buffer.from(entry.pendingMagnet).toString('utf8'), infoHash: key }
    } catch {
      return null
    }
  }

  /**
   * Reads a plain JSON entry by key, for values that aren't torrents and so can't go through `get`.
   * @param {string} key - The key (filename) to read.
   * @returns {Promise<any|null>} Parsed value, or null if missing/unreadable/corrupt.
   */
  async getJSON(key) {
    if (!key) return null
    try {
      const target = resolveSafeKeyPath(await this.cacheFolder, key)
      if (!target) return null
      const data = await onceFree(() => readFile(target, 'utf8'))
      return data.length ? JSON.parse(data) : null
    } catch {
      return null
    }
  }

  /**
   * Encodes and writes a value to storage by key atomically, serialized per key.
   * @param {string} key - The key (filename) to write.
   * @param {Object} value - The value to encode and store.
   * @param {boolean} bencoded - Whether the data should be bencoded or not, bencode is used by default.
   * @returns {Promise<boolean>} Whether it is on disk.
   */
  async set(key, value, bencoded = true) {
    const buffer = bencoded ? bencode.encode(value) : Buffer.from(JSON.stringify(value))
    if (!buffer.length) return false
    const dir = await this.cacheFolder
    const target = resolveSafeKeyPath(dir, key)
    if (!target) return false
    const prev = this._writeLocks.get(key) || Promise.resolve()
    const next = prev.catch(() => {}).then(async () => {
      const tmp = `${target}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`
      try {
        await writeFile(tmp, buffer, { mode: 0o666 })
        await onceFree(() => rename(tmp, target))
        return true
      } catch (error) {
        await unlink(tmp).catch(() => {})
        console.debug(error)
        return false
      }
    })
    this._writeLocks.set(key, next)
    try {
      return await next
    } finally {
      if (this._writeLocks.get(key) === next) this._writeLocks.delete(key)
    }
  }

  /**
   * Deletes a stored entry by key.
   * @param {string} key - The key (filename) to delete.
   * @param {string|Promise<string>} [path] - Optional path to override the default cache folder, typically for the WebTorrent folder.
   * @returns {Promise<void|null>}
   */
  async delete(key, path = null) {
    try {
      const base = await path ?? await this.cacheFolder
      const target = resolveSafeKeyPath(base, key)
      if (!target) return null
      return await unlink(target)
    } catch {
      return null
    }
  }

  /**
   * Checks if a stored entry exists by key.
   * @param {string} key - The key (filename) to check.
   * @param {string|Promise<string>} [path] - Optional path to override the default cache folder, typically for the WebTorrent folder.
   * @returns {Promise<boolean>} True if exists, false otherwise.
   */
  async exists(key, path = null) {
    try {
      const base = await path ?? await this.cacheFolder
      const target = resolveSafeKeyPath(base, key)
      if (!target) return false
      await access(target)
      return true
    } catch {
      return false
    }
  }

  /**
   * Async generator yielding all stored entries.
   * @yields {Object} Each decoded stored entry.
   */
  async *entries() {
    try {
      for (const file of (await readdir(await this.cacheFolder, { withFileTypes: true }))) {
        if (!file.isDirectory() && !file.name.includes('.tmp.')) {
          const res = await this.get(file.name)
          if (res) yield res
        }
      }
    } catch (error) {
      console.debug(error)
    }
  }

  /**
   * Lists all keys (filenames) in the cache folder.
   * @returns {Promise<string[]>} Array of keys.
   */
  async list() {
    try {
      return (await readdir(await this.cacheFolder, { withFileTypes: true }))
        .filter(item => !item.isDirectory() && !item.name.includes('.tmp.'))
        .map(({ name }) => name)
    } catch {
      return []
    }
  }
}