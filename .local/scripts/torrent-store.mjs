/*
 * Cross-run `.torrent` content store (SPEC-CONCURRENCY.md C2).
 *
 * A `.torrent` file is immutable per info hash, so each one needs to cross the egress pool
 * once across ALL runs (measured: ~557 files / 59 MB per 360-show run, about 3/4 of pool
 * traffic). The store is content-addressed:
 *
 *   <root>/v1/<first two hex>/<40-hex sha1>.torrent
 *   <root>/v2/<first two hex>/<64-hex sha256>.torrent
 *
 * `put(infoHash, bytes)` parses the bencoded metainfo with the repo's `bencode` package
 * (the same parser `seederScrape.js` uses), takes the RAW byte span of the top-level `info`
 * value (BEP 3: the hash is over the bytes as stored, not over a re-encoding), and accepts
 * the file only if SHA-1 of that span equals a 40-hex key, or SHA-256 equals a 64-hex key and
 * the info dict declares `meta version: 2` (BEP 52). A hybrid torrent is filed under both
 * of its hashes. Writes go to a unique temp file, are fsynced, then renamed into place, so a
 * reader never sees a partial file; concurrent puts of the same hash (in this process or in
 * another) all end with one verified file. `get` re-verifies every read and returns null
 * for a missing or corrupt entry (a corrupt one is moved aside, never served).
 *
 * URL index. A caller that knows the info hash it expects (the delivery walk's metadata resolver)
 * asks by hash. A caller that only has a URL (curated sizes fetch `nyaa.si/download/<id>.torrent`)
 * asks `lookupUrl`: for an immutable torrent-file route only (`immutableTorrentUrl`: a nyaa or
 * sukebei download, whose file never changes after upload), the store remembers which info hash
 * that URL served (`<root>/urls/<sha256(url)>.json`), and the body is still verified against that
 * hash on every read.
 */
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import bencode from 'bencode'

export const TORRENT_STORE_VERSION = 'torrent-store-v1'
export const DEFAULT_TORRENT_STORE_ROOT = 'D:/Projekty/Shiru/.local/torrent-store'
export const MAX_TORRENT_BYTES = 32 * 1024 * 1024

export const TORRENT_STORE_BAD_KEY = 'TORRENT_STORE_BAD_KEY'
export const TORRENT_STORE_NOT_TORRENT = 'TORRENT_STORE_NOT_TORRENT'
export const TORRENT_STORE_HASH_MISMATCH = 'TORRENT_STORE_HASH_MISMATCH'
export const TORRENT_STORE_TOO_LARGE = 'TORRENT_STORE_TOO_LARGE'

export class TorrentStoreError extends Error {
  /** @param {string} code @param {string} message */
  constructor (code, message) {
    super(`${code}: ${message}`)
    this.name = 'TorrentStoreError'
    this.code = code
  }
}

const D = 0x64 // 'd'
const E = 0x65 // 'e'

/**
 * Normalise an info hash key: 40 hex (v1) or 64 hex (v2), lower case.
 * @param {unknown} value
 * @returns {{ version: 1 | 2, hash: string }}
 */
export function parseInfoHashKey (value) {
  const hash = String(value ?? '').trim().toLowerCase()
  if (/^[0-9a-f]{40}$/.test(hash)) return { version: 1, hash }
  if (/^[0-9a-f]{64}$/.test(hash)) return { version: 2, hash }
  throw new TorrentStoreError(TORRENT_STORE_BAD_KEY, 'info hash must be 40 hex (v1) or 64 hex (v2)')
}

/**
 * Whether `url` is an immutable torrent-file route: a nyaa.si or sukebei.nyaa.si download
 * (`/download/<id>.torrent`). Only such URLs are remembered by URL.
 * @param {unknown} url
 */
export function immutableTorrentUrl (url) {
  try {
    const parsed = new URL(String(url))
    return parsed.protocol === 'https:' && ['nyaa.si', 'sukebei.nyaa.si'].includes(parsed.hostname.toLowerCase()) &&
      /^\/download\/\d+(?:\.torrent)?$/.test(parsed.pathname) && !parsed.search
  } catch { return false }
}

/**
 * Decode one bencoded value at `start` with the repo's parser; returns its absolute end.
 * @param {Uint8Array} bytes
 * @param {number} start
 */
function valueEnd (bytes, start) {
  const value = bencode.decode(bytes, start, bytes.length)
  return { value, end: start + bencode.decode.position }
}

/**
 * Hashes of a metainfo file: the raw `info` span's SHA-1 and SHA-256, and whether the info
 * dict is v2 (`meta version` 2) or hybrid (v2 plus v1 `pieces`). Throws for anything that is
 * not a single bencoded dictionary with an `info` dictionary and no trailing bytes.
 * @param {Uint8Array} bytes
 * @returns {{ v1: string | null, v2: string | null, infoBytes: number }}
 */
export function torrentInfoHashes (bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 2 || bytes[0] !== D) {
    throw new TorrentStoreError(TORRENT_STORE_NOT_TORRENT, 'not a bencoded dictionary')
  }
  let infoStart = -1
  let infoEnd = -1
  let info = null
  try {
    let pos = 1
    while (pos < bytes.length && bytes[pos] !== E) {
      const key = valueEnd(bytes, pos)
      if (!(key.value instanceof Uint8Array)) throw new Error('dictionary key is not a string')
      const name = Buffer.from(key.value).toString('latin1')
      const item = valueEnd(bytes, key.end)
      if (name === 'info') {
        if (infoStart >= 0) throw new Error('duplicate info key')
        infoStart = key.end
        infoEnd = item.end
        info = item.value
      }
      pos = item.end
    }
    if (pos !== bytes.length - 1) throw new Error('unterminated dictionary or trailing bytes')
  } catch (error) {
    if (error instanceof TorrentStoreError) throw error
    throw new TorrentStoreError(TORRENT_STORE_NOT_TORRENT, 'bencode does not parse as one metainfo dictionary')
  }
  if (infoStart < 0 || !info || typeof info !== 'object' || info instanceof Uint8Array || Array.isArray(info)) {
    throw new TorrentStoreError(TORRENT_STORE_NOT_TORRENT, 'metainfo has no info dictionary')
  }
  const span = bytes.subarray(infoStart, infoEnd)
  const metaVersion = Number(info['meta version'] ?? 1)
  const hasV1 = info.pieces instanceof Uint8Array
  const isV2 = metaVersion === 2
  return {
    // A pure v2 torrent has no v1 identity of its own; it is stored under its v2 hash only.
    v1: hasV1 || !isV2 ? crypto.createHash('sha1').update(span).digest('hex') : null,
    v2: isV2 ? crypto.createHash('sha256').update(span).digest('hex') : null,
    infoBytes: span.length
  }
}

/**
 * Verify `bytes` against `infoHash`; returns every key the file is valid under.
 * @param {string} infoHash
 * @param {Uint8Array} bytes
 * @returns {string[]}
 */
export function verifyTorrent (infoHash, bytes) {
  const key = parseInfoHashKey(infoHash)
  const hashes = torrentInfoHashes(bytes)
  const matches = key.version === 1 ? hashes.v1 === key.hash : hashes.v2 === key.hash
  if (!matches) throw new TorrentStoreError(TORRENT_STORE_HASH_MISMATCH, `info dict does not hash to v${key.version} key ${key.hash}`)
  return [hashes.v1, hashes.v2].filter(Boolean)
}

/**
 * @param {object} [opts]
 * @param {string} [opts.root] store directory (created on first put)
 * @param {number} [opts.maxBytes]
 */
export function createTorrentStore ({ root = process.env.SHIRU_TORRENT_STORE || DEFAULT_TORRENT_STORE_ROOT, maxBytes = MAX_TORRENT_BYTES } = {}) {
  const base = path.resolve(root)
  /** Same-hash puts in this process share one write. Instance state, not module state. */
  const pendingPuts = new Map()
  let tempSeq = 0
  const counters = { puts: 0, written: 0, alreadyStored: 0, rejected: 0, gets: 0, hits: 0, misses: 0, corrupt: 0 }

  /** @param {string} infoHash */
  function pathFor (infoHash) {
    const { version, hash } = parseInfoHashKey(infoHash)
    return path.join(base, `v${version}`, hash.slice(0, 2), `${hash}.torrent`)
  }

  async function readVerified (key, file) {
    let bytes
    try {
      bytes = await fs.readFile(file)
    } catch (error) {
      if (error?.code === 'ENOENT') return null
      throw error
    }
    try {
      verifyTorrent(key, bytes)
      return bytes
    } catch {
      return { corrupt: true }
    }
  }

  async function fsyncDir (dir) {
    // Windows cannot open a directory for fsync; the rename is still atomic there.
    let handle
    try {
      handle = await fs.open(dir, 'r')
      await handle.sync()
    } catch {} finally {
      await handle?.close().catch(() => {})
    }
  }

  async function writeAtomic (key, file, bytes) {
    const existing = await readVerified(key, file)
    if (Buffer.isBuffer(existing)) return 'already_stored'
    if (existing?.corrupt) await quarantine(file)
    const dir = path.dirname(file)
    await fs.mkdir(dir, { recursive: true })
    const temp = path.join(dir, `.${path.basename(file)}.${process.pid}.${++tempSeq}.${crypto.randomUUID()}.tmp`)
    const handle = await fs.open(temp, 'wx')
    try {
      await handle.writeFile(bytes)
      await handle.sync()
    } finally {
      await handle.close()
    }
    try {
      await fs.rename(temp, file)
    } catch (error) {
      // Another writer won the race (Windows refuses to replace a file another process has
      // open). Content addressing makes its file ours, provided it verifies.
      await fs.rm(temp, { force: true })
      const raced = await readVerified(key, file)
      if (Buffer.isBuffer(raced)) return 'already_stored'
      throw error
    }
    await fsyncDir(dir)
    return 'written'
  }

  async function quarantine (file) {
    counters.corrupt++
    const aside = `${file}.corrupt-${process.pid}-${++tempSeq}`
    await fs.rename(file, aside).catch(() => {})
  }

  /**
   * Store one `.torrent`. Rejects (typed `TorrentStoreError`) unless its info dict hashes to
   * `infoHash`. Resolves `{ keys, result: 'written' | 'already_stored' }`.
   * @param {string} infoHash
   * @param {Uint8Array} data
   */
  async function put (infoHash, data) {
    counters.puts++
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data ?? [])
    if (bytes.length > maxBytes) {
      counters.rejected++
      throw new TorrentStoreError(TORRENT_STORE_TOO_LARGE, `torrent exceeds ${maxBytes} bytes`)
    }
    let keys
    try {
      keys = verifyTorrent(infoHash, bytes)
    } catch (error) {
      counters.rejected++
      throw error
    }
    const results = []
    for (const key of keys) {
      let pending = pendingPuts.get(key)
      if (!pending) {
        pending = writeAtomic(key, pathFor(key), bytes).finally(() => pendingPuts.delete(key))
        pendingPuts.set(key, pending)
      } else {
        pending = pending.then(() => 'already_stored')
      }
      results.push(await pending)
    }
    const result = results[0]
    if (result === 'written') counters.written++
    else counters.alreadyStored++
    return { keys, result }
  }

  /**
   * The verified bytes for `infoHash`, or null when absent or corrupt.
   * @param {string} infoHash
   * @returns {Promise<Buffer | null>}
   */
  async function get (infoHash) {
    counters.gets++
    const { hash } = parseInfoHashKey(infoHash)
    const file = pathFor(hash)
    const bytes = await readVerified(hash, file)
    if (Buffer.isBuffer(bytes)) {
      counters.hits++
      return bytes
    }
    if (bytes?.corrupt) await quarantine(file)
    counters.misses++
    return null
  }

  /** @param {string} infoHash */
  async function has (infoHash) {
    return (await get(infoHash)) !== null
  }

  /** @param {string} url */
  function urlIndexPath (url) {
    const digest = crypto.createHash('sha256').update(String(url)).digest('hex')
    return path.join(base, 'urls', digest.slice(0, 2), `${digest}.json`)
  }

  /**
   * The info hash an immutable torrent URL served before, or null.
   * @param {string} url
   * @returns {Promise<string | null>}
   */
  async function lookupUrl (url) {
    if (!immutableTorrentUrl(url)) return null
    try {
      const entry = JSON.parse(await fs.readFile(urlIndexPath(url), 'utf8'))
      if (entry?.url !== String(url)) return null
      return parseInfoHashKey(entry.infoHash).hash
    } catch { return null }
  }

  /**
   * Remember that an immutable torrent URL served `infoHash` (whose file is already stored).
   * @param {string} url @param {string} infoHash
   */
  async function recordUrl (url, infoHash) {
    if (!immutableTorrentUrl(url)) return false
    const { hash } = parseInfoHashKey(infoHash)
    const file = urlIndexPath(url)
    await fs.mkdir(path.dirname(file), { recursive: true })
    const temp = `${file}.${process.pid}.${++tempSeq}.${crypto.randomUUID()}.tmp`
    await fs.writeFile(temp, `${JSON.stringify({ version: TORRENT_STORE_VERSION, url: String(url), infoHash: hash })}
`)
    try {
      await fs.rename(temp, file)
    } catch {
      await fs.rm(temp, { force: true })
    }
    return true
  }

  return Object.freeze({
    root: base,
    put,
    get,
    has,
    lookupUrl,
    recordUrl,
    pathFor,
    summary: () => ({ version: TORRENT_STORE_VERSION, ...counters }),
    toJSON () { return { version: TORRENT_STORE_VERSION, ...counters } }
  })
}
