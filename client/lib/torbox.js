import { createHash } from 'node:crypto'
import { createReadStream, lstatSync } from 'node:fs'
import { link, mkdir, open, rename, stat, unlink } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { diskPath } from './torrentFiles.js'
import { downloadRanges, isAboutSize } from './rangeDownload.js'
import { onceFree } from './busyFiles.js'
import { refusedWritePlaces } from './writePlaces.js'
import { isPrivateOrLoopbackHost, nodeHttpFetch } from './relayServer.js'

export const TORBOX_API_BASE = 'https://api.torbox.app/v1/api'
export const ANIMETOSHO_JSON_BASE = 'https://feed.animetosho.net/json'
const TORBOX_MAX_NZB_BYTES = 25 * 1024 * 1024

/** Returns true only for credential-free http/https URLs pointing to public internet hosts. */
function isSafePublicHttpUrl (raw) {
  if (typeof raw !== 'string' || !raw.trim()) return false
  try {
    const u = new URL(raw.trim())
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
    if (u.username || u.password) return false
    return !isPrivateOrLoopbackHost(u.hostname)
  } catch {
    return false
  }
}

// TorBox CDN download URLs remain valid for 3 hours to start (unlimited once started).
// Caching for 2 hours prevents seeking/multi-connection downloads from burning the 300 req/min API limit.
export const TORBOX_DL_URL_TTL_MS = 2 * 60 * 60 * 1000
export const TORBOX_CHECK_CACHED_TTL_MS = 60 * 1000
export const TORBOX_ITEM_CACHE_TTL_MS = 10 * 60 * 1000
export const TORBOX_DEFAULT_TIMEOUT_MS = 20_000
export const TORBOX_DOWNLOAD_STREAMS = 8
const TORBOX_MIN_PARALLEL_BYTES = 16 * 1024 * 1024
/** At so many places, and so much at each, a file without a sum is held against what the server has. */
const SAMPLES = 8
const SAMPLE_BYTES = 64 * 1024

const PLAN_LABELS = {
  0: 'Free',
  1: 'Essential',
  2: 'Pro',
  3: 'Standard'
}

/**
 * Normalize a 40-char hex infohash (lowercase). Returns '' if invalid.
 * @param {unknown} value
 */
export function normalizeHexInfoHash (value) {
  const s = String(value || '').trim().toLowerCase()
  return /^[a-f0-9]{40}$/.test(s) ? s : ''
}

/**
 * Extract a lowercase 40-hex infohash from a magnet URI or bare hash string.
 * Base32 32-char btih magnets are decoded to 40-char hex.
 * @param {unknown} input
 */
export function extractInfoHashFromText (input) {
  if (typeof input !== 'string') return ''
  const trimmed = input.trim()
  if (/^[a-f0-9]{40}$/i.test(trimmed)) return trimmed.toLowerCase()
  const hexMatch = /urn:btih:([a-f0-9]{40})(?:[&#\s]|$)/i.exec(trimmed)
  if (hexMatch) return hexMatch[1].toLowerCase()
  const b32Match = /urn:btih:([A-Z2-7]{32})(?:[&#\s]|$)/i.exec(trimmed)
  if (b32Match) return base32ToHex(b32Match[1])
  return ''
}

function base32ToHex (b32) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0
  let value = 0
  const bytes = []
  for (const ch of String(b32).toUpperCase()) {
    const idx = alphabet.indexOf(ch)
    if (idx < 0) return ''
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes.push((value >>> bits) & 0xff)
    }
  }
  if (bytes.length !== 20) return ''
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Normalize a TorBox file list item into the shape Shiro's selection/player expects.
 * @param {any} raw
 */
function normalizeTorboxFile (raw) {
  const rawPath = String(raw?.name || raw?.short_name || '').replace(/\\/g, '/').replace(/^\/+/, '')
  const shortName = String(raw?.short_name || basename(rawPath) || 'video.mkv')
  const size = Math.max(0, Math.floor(Number(raw?.size) || 0))
  return {
    id: raw?.id,
    name: shortName,
    path: rawPath || shortName,
    size,
    length: size,
    md5: raw?.md5 || ''
  }
}

/**
 * AbortSignal timeout helper compatible across Node 18+/24.
 * @param {number} ms
 * @param {AbortSignal} [parentSignal]
 */
function withTimeoutSignal (ms, parentSignal) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error(`Request timed out after ${ms}ms`)), ms)
  timer.unref?.()
  const onParentAbort = () => controller.abort(parentSignal?.reason || new Error('Aborted'))
  if (parentSignal) {
    if (parentSignal.aborted) onParentAbort()
    else parentSignal.addEventListener('abort', onParentAbort, { once: true })
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer)
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort)
    }
  }
}

export class TorBoxClient {
  /** Sums TorBox told that are not those of its files, and how many of them came in a row: after a few no file is loaded twice for one. */
  #wrongSums = new Set()
  #wrongInRow = 0
  /** Known to be, that is: of one not seen yet nothing is known, however many others were. @param {string} md5 */
  isSumWrong (md5) { return this.#wrongSums.has(String(md5).toLowerCase()) }

  /**
   * @param {{
   *   apiKey?: string,
   *   apiBase?: string,
   *   fetchImpl?: typeof fetch,
   *   now?: () => number,
   *   dlUrlTtlMs?: number,
   *   checkCachedTtlMs?: number,
   *   patience?: { headMs?: number, retryMs?: number, silenceMs?: number, stallMs?: number, startMs?: number }
   * }} [opts]
   */
  constructor ({
    apiKey = '',
    apiBase = TORBOX_API_BASE,
    fetchImpl = null,
    now = () => Date.now(),
    patience = {},
    dlUrlTtlMs = TORBOX_DL_URL_TTL_MS,
    checkCachedTtlMs = TORBOX_CHECK_CACHED_TTL_MS
  } = {}) {
    this.apiKey = String(apiKey || '').trim()
    this.apiBase = String(apiBase || TORBOX_API_BASE).replace(/\/+$/, '')
    this._usesDefaultFetch = typeof fetchImpl !== 'function' || fetchImpl === globalThis.fetch
    const rawFetch = fetchImpl || globalThis.fetch
    this.fetchImpl = typeof rawFetch === 'function'
      ? (...args) => rawFetch(...args)
      : (...args) => globalThis.fetch(...args)
    this.now = now
    this.patience = patience
    this.dlUrlTtlMs = Math.max(60_000, Number(dlUrlTtlMs) || TORBOX_DL_URL_TTL_MS)
    this.checkCachedTtlMs = Math.max(5_000, Number(checkCachedTtlMs) || TORBOX_CHECK_CACHED_TTL_MS)

    /** @type {Map<string, { url: string, expiresAt: number }>} */
    this._dlCache = new Map()
    /** @type {Map<string, Promise<string | null>>} */
    this._dlInflight = new Map()
    /** @type {Map<string, { cached: boolean, expiresAt: number }>} */
    this._cachedStatus = new Map()
    /** @type {Map<string, { item: any, expiresAt: number }>} */
    this._itemCache = new Map()
  }

  setApiKey (apiKey) {
    const clean = String(apiKey || '').trim()
    if (clean === this.apiKey) return
    this.apiKey = clean
    this.clearCaches()
  }

  clearCaches () {
    this._dlCache.clear()
    this._dlInflight.clear()
    this._cachedStatus.clear()
    this._itemCache.clear()
  }

  isConfigured () {
    return this.apiKey.length >= 8
  }

  /**
   * Fetch a public HTTP(S) URL (CDN file, subtitle, or NZB) with SSRF/DNS-pinning protection:
   * rejects private/loopback/link-local hosts, blocks redirects to private hosts, and blocks HTTPS->HTTP downgrades.
   */
  async fetchPublicUrl (url, init = {}) {
    if (!isSafePublicHttpUrl(url)) {
      throw new Error('Blocked request to private or invalid URL')
    }
    if (this._usesDefaultFetch) {
      return nodeHttpFetch(url, { ...(init || {}), _requirePublic: true })
    }
    return this.fetchImpl(url, init)
  }

  /**
   * Fetch bytes from a public HTTP(S) URL with a strict streaming byte cap to prevent worker OOM.
   * @param {string} url
   * @param {{ maxBytes: number, signal?: AbortSignal }} opts
   * @returns {Promise<Uint8Array | null>}
   */
  async fetchPublicBytes (url, { maxBytes = TORBOX_MAX_NZB_BYTES, signal } = {}) {
    const res = await this.fetchPublicUrl(url, { signal })
    if (!res?.ok) return null
    const declaredLen = Number(res.headers?.get?.('content-length') || 0)
    if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
      try { await res.body?.cancel?.() } catch {}
      throw new Error(`Response exceeded maximum allowed size (${maxBytes} bytes)`)
    }
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader()
      const chunks = []
      let total = 0
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (!value?.byteLength) continue
          total += value.byteLength
          if (total > maxBytes) {
            try { await reader.cancel() } catch {}
            throw new Error(`Response exceeded maximum allowed size (${maxBytes} bytes)`)
          }
          chunks.push(Buffer.from(value))
        }
      } finally {
        try { reader.releaseLock() } catch {}
      }
      return total ? new Uint8Array(Buffer.concat(chunks, total)) : null
    }
    const buf = new Uint8Array(await res.arrayBuffer())
    if (buf.byteLength > maxBytes) {
      throw new Error(`Response exceeded maximum allowed size (${maxBytes} bytes)`)
    }
    return buf.byteLength ? buf : null
  }

  async _apiJson (path, { method = 'GET', body, headers = {}, timeoutMs = TORBOX_DEFAULT_TIMEOUT_MS, signal } = {}) {
    if (!this.isConfigured()) return { ok: false, status: 0, error: 'TorBox API key is not configured', data: null }
    const url = `${this.apiBase}${path.startsWith('/') ? path : '/' + path}`
    const { signal: reqSignal, cleanup } = withTimeoutSignal(timeoutMs, signal)
    try {
      const res = await this.fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          ...headers
        },
        body,
        signal: reqSignal
      })
      let payload = null
      try {
        payload = await res.json()
      } catch {
        payload = null
      }
      if (!res.ok || (payload && payload.success === false)) {
        const msg = payload?.detail || payload?.error || `HTTP ${res.status}`
        return { ok: false, status: res.status, error: String(msg), data: payload?.data ?? null, raw: payload }
      }
      return { ok: true, status: res.status, error: '', data: payload?.data ?? null, raw: payload }
    } catch (err) {
      return { ok: false, status: 0, error: err?.message || String(err), data: null }
    } finally {
      cleanup()
    }
  }

  /**
   * Verify API key and return plan details (used by Settings "Test key").
   */
  async getUserInfo () {
    const res = await this._apiJson('/user/me?settings=false', { timeoutMs: 12_000 })
    if (!res.ok || !res.data) {
      return { ok: false, error: res.error || 'Could not reach TorBox' }
    }
    const d = res.data
    const planNum = Number(d.plan)
    return {
      ok: true,
      email: String(d.email || ''),
      plan: Number.isFinite(planNum) ? planNum : 0,
      planLabel: PLAN_LABELS[planNum] || `Plan ${d.plan ?? '?'}`,
      isSubscribed: Boolean(d.is_subscribed),
      premiumExpiresAt: d.premium_expires_at || null,
      totalDownloaded: Number(d.total_bytes_downloaded ?? d.total_downloaded) || 0
    }
  }

  /**
   * Batch-check whether infohashes are cached on TorBox.
   * Uses a 60s cache and 100-hash batching to stay well below TorBox's 300 req/min limit.
   * @param {string[]} hashes
   * @returns {Promise<Record<string, boolean>>}
   */
  async checkCached (hashes) {
    /** @type {Record<string, boolean>} */
    const out = {}
    if (!this.isConfigured() || !Array.isArray(hashes) || !hashes.length) return out

    const now = this.now()
    const toQuery = []
    const seen = new Set()
    for (const raw of hashes) {
      const h = normalizeHexInfoHash(raw)
      if (!h || seen.has(h)) continue
      seen.add(h)
      const cached = this._cachedStatus.get(h)
      if (cached && cached.expiresAt > now) {
        if (cached.cached) out[h] = true
      } else {
        toQuery.push(h)
      }
    }

    const BATCH_SIZE = 100
    for (let i = 0; i < toQuery.length; i += BATCH_SIZE) {
      const batch = toQuery.slice(i, i + BATCH_SIZE)
      const res = await this._apiJson(`/torrents/checkcached?hash=${encodeURIComponent(batch.join(','))}&format=object`, { timeoutMs: 10_000 })
      if (!res.ok) continue
      const data = res.data && typeof res.data === 'object' ? res.data : {}
      const expiresAt = this.now() + this.checkCachedTtlMs
      for (const h of batch) {
        const hit = Boolean(data[h] || data[h.toUpperCase()])
        this._cachedStatus.set(h, { cached: hit, expiresAt })
        if (hit) out[h] = true
      }
    }
    return out
  }

  /**
   * Resolve a cached public torrent on TorBox (add_only_if_cached=true, seed=3, allow_zip=false).
   * Never sends private torrents. Returns normalized item with `files[]` or `null` if uncached.
   * @param {{ infoHash: string, isPrivate?: boolean }} opts
   */
  async resolveCachedTorrent ({ infoHash, isPrivate = false }) {
    if (!this.isConfigured() || isPrivate) return null
    const hash = normalizeHexInfoHash(infoHash)
    if (!hash) return null

    const now = this.now()
    const memo = this._itemCache.get(hash)
    if (memo && memo.expiresAt > now && memo.item?.files?.length) {
      return memo.item
    }

    // Fast pre-check so uncached torrents never consume a createtorrent call.
    const cachedMap = await this.checkCached([hash])
    if (!cachedMap[hash]) return null

    const form = new FormData()
    // Only the hash is sent. The viewer's own link or file can carry a tracker's private key, and a release TorBox already
    // holds needs neither.
    form.append('magnet', `magnet:?xt=urn:btih:${hash}`)
    form.append('seed', '3')
    form.append('allow_zip', 'false')
    form.append('add_only_if_cached', 'true')

    const created = await this._apiJson('/torrents/createtorrent', {
      method: 'POST',
      body: form,
      timeoutMs: 15_000
    })
    if (!created.ok) return null

    const tid = created.data?.torrent_id ?? created.data?.id
    if (tid == null) return null

    const listed = await this._apiJson(`/torrents/mylist?id=${encodeURIComponent(String(tid))}&bypass_cache=true`, { timeoutMs: 15_000 })
    if (!listed.ok || !listed.data) return null

    const info = Array.isArray(listed.data) ? listed.data[0] : listed.data
    if (!info || !Array.isArray(info.files) || !info.files.length) return null

    const files = info.files.map(normalizeTorboxFile).filter((f) => f.id != null)
    if (!files.length) return null

    const item = {
      kind: 'torrent',
      itemId: info.id ?? tid,
      infoHash: hash,
      name: String(info.name || hash),
      size: Math.max(0, Math.floor(Number(info.size) || files.reduce((s, f) => s + f.size, 0))),
      files
    }
    this._itemCache.set(hash, { item, expiresAt: this.now() + TORBOX_ITEM_CACHE_TTL_MS })
    return item
  }

  /**
   * Look up an AnimeTosho NZB link for a given torrent infohash.
   * @param {string} infoHash
   */
  async lookupAnimeToshoNzb (infoHash) {
    const hash = normalizeHexInfoHash(infoHash)
    if (!hash) return null
    const { signal, cleanup } = withTimeoutSignal(12_000)
    try {
      const res = await this.fetchImpl(`${ANIMETOSHO_JSON_BASE}?show=torrent&hash=${encodeURIComponent(hash)}`, { signal })
      if (!res.ok) return null
      const payload = await res.json()
      const nzbUrl = isSafePublicHttpUrl(payload?.nzb_url) ? payload.nzb_url.trim() : ''
      if (!nzbUrl) return null
      return {
        nzbUrl,
        title: String(payload?.title || payload?.torrent_name || hash),
        toshoId: payload?.id ?? null
      }
    } catch {
      return null
    } finally {
      cleanup()
    }
  }

  /**
   * Tier 2 fallback (TorBox Pro): fetch NZB from AnimeTosho and materialize it on TorBox Usenet.
   * @param {string} infoHash
   * @param {{ maxWaitMs?: number, signal?: AbortSignal, onPoll?: (info: { progress: number, speed: number, state: string }) => void }} [opts]
   */
  async resolveUsenetViaAnimeTosho (infoHash, { maxWaitMs = 90_000, signal, onPoll } = {}) {
    if (!this.isConfigured()) return null
    const hash = normalizeHexInfoHash(infoHash)
    if (!hash) return null

    const nzbInfo = await this.lookupAnimeToshoNzb(hash)
    if (!nzbInfo?.nzbUrl) return null

    const nzbFetch = withTimeoutSignal(15_000, signal)
    let nzbBytes = null
    try {
      nzbBytes = await this.fetchPublicBytes(nzbInfo.nzbUrl, { maxBytes: TORBOX_MAX_NZB_BYTES, signal: nzbFetch.signal })
      if (!nzbBytes?.byteLength) return null
    } catch {
      return null
    } finally {
      nzbFetch.cleanup()
    }

    const form = new FormData()
    form.append('file', new Blob([nzbBytes], { type: 'application/x-nzb' }), `${hash}.nzb`)
    form.append('name', nzbInfo.title || hash)
    form.append('post_processing', '-1')

    const created = await this._apiJson('/usenet/createusenetdownload', {
      method: 'POST',
      body: form,
      timeoutMs: 20_000,
      signal
    })
    if (!created.ok) return null
    const uid = created.data?.usenetdownload_id ?? created.data?.id
    if (uid == null) return null

    const deadline = this.now() + Math.max(10_000, Number(maxWaitMs) || 90_000)
    while (this.now() < deadline) {
      if (signal?.aborted) return null
      const listed = await this._apiJson(`/usenet/mylist?id=${encodeURIComponent(String(uid))}&bypass_cache=true`, { timeoutMs: 15_000, signal })
      const info = listed.ok && listed.data ? (Array.isArray(listed.data) ? listed.data[0] : listed.data) : null
      if (info) {
        const state = String(info.download_state || '').toLowerCase()
        if (info.download_finished && Array.isArray(info.files) && info.files.length) {
          const files = info.files.map(normalizeTorboxFile).filter((f) => f.id != null)
          if (files.length) {
            return {
              kind: 'usenet',
              itemId: info.id ?? uid,
              infoHash: hash,
              name: String(info.name || nzbInfo.title || hash),
              size: Math.max(0, Math.floor(Number(info.size) || files.reduce((s, f) => s + f.size, 0))),
              files
            }
          }
        }
        if (state.includes('fail') || state.includes('error')) return null
        onPoll?.({
          progress: Math.max(0, Math.min(1, Number(info.progress) || 0)),
          speed: Math.max(0, Number(info.download_speed) || 0),
          state
        })
      }
      await new Promise((resolve) => {
        if (signal?.aborted) {
          resolve()
          return
        }
        const onAbort = () => {
          clearTimeout(t)
          resolve()
        }
        const t = setTimeout(() => {
          signal?.removeEventListener?.('abort', onAbort)
          resolve()
        }, 1_500)
        t.unref?.()
        signal?.addEventListener?.('abort', onAbort, { once: true })
      })
    }
    return null
  }

  /**
   * Resolve and cache a TorBox CDN download URL for 2 hours.
   * Deduplicates concurrent requests for the same (kind, itemId, fileId).
   * @param {'torrent' | 'usenet'} kind
   * @param {string | number} itemId
   * @param {string | number} fileId
   * @param {{ forceRefresh?: boolean }} [opts]
   * @returns {Promise<string | null>}
   */
  async requestDownloadUrl (kind, itemId, fileId, { forceRefresh = false } = {}) {
    if (!this.isConfigured() || itemId == null || fileId == null) return null
    const k = kind === 'usenet' ? 'usenet' : 'torrent'
    const cacheKey = `${k}:${itemId}:${fileId}`
    const now = this.now()

    if (!forceRefresh) {
      const hit = this._dlCache.get(cacheKey)
      if (hit && hit.expiresAt > now && hit.url) return hit.url
    } else {
      this._dlCache.delete(cacheKey)
    }

    const inflight = this._dlInflight.get(cacheKey)
    if (inflight) return inflight

    const endpoint = k === 'usenet'
      ? `/usenet/requestdl?token=${encodeURIComponent(this.apiKey)}&usenet_id=${encodeURIComponent(String(itemId))}&file_id=${encodeURIComponent(String(fileId))}&redirect=false`
      : `/torrents/requestdl?token=${encodeURIComponent(this.apiKey)}&torrent_id=${encodeURIComponent(String(itemId))}&file_id=${encodeURIComponent(String(fileId))}&redirect=false`

    const reqPromise = (async () => {
      const res = await this._apiJson(endpoint, { timeoutMs: 15_000 })
      const url = res.ok && isSafePublicHttpUrl(res.data) ? res.data.trim() : null
      if (url) {
        this._dlCache.set(cacheKey, { url, expiresAt: this.now() + this.dlUrlTtlMs })
      }
      return url
    })().finally(() => {
      if (this._dlInflight.get(cacheKey) === reqPromise) this._dlInflight.delete(cacheKey)
    })

    this._dlInflight.set(cacheKey, reqPromise)
    return reqPromise
  }

  invalidateDownloadUrl (kind, itemId, fileId) {
    const k = kind === 'usenet' ? 'usenet' : 'torrent'
    this._dlCache.delete(`${k}:${itemId}:${fileId}`)
  }

  /**
   * Download a file from TorBox CDN directly to `destPath` using atomic `.part` rename
   * and parallel Range streams (8 connections by default for files >= 16 MB) to saturate fiber.
   *
   * @param {{
   *   getUrl: (forceRefresh?: boolean) => Promise<string | null>,
   *   destPath: string,
   *   totalSize?: number,
   *   md5?: string,
   *   streams?: number,
   *   signal?: AbortSignal,
   *   onProgress?: (info: { downloaded: number, total: number, speed: number }) => void,
   *   onTaken?: () => Promise<any>,
   *   onLeft?: () => Promise<any>
   * }} opts `onTaken`: the place is this download's from here, until `onLeft`
   */
  async downloadFileToDisk ({
    getUrl,
    destPath,
    totalSize = 0,
    md5 = '',
    streams = TORBOX_DOWNLOAD_STREAMS,
    signal,
    onProgress,
    onTaken,
    onLeft
  }) {
    const place = resolve(destPath).toLowerCase()
    if (placesInUse.has(place)) throw new Error('Another TorBox download is writing this file')
    placesInUse.add(place)
    try {
      await onTaken?.()
      return await this.#writeFile({ getUrl, destPath, totalSize, md5, streams, signal, onProgress })
    } finally {
      await onLeft?.()
      placesInUse.delete(place)
    }
  }

  /**
   * A companion that lies there whole and is not what its sum says: it is the server's all the same when that sends the very same, for then
   * the sum is wrong. Otherwise the place is taken by something else.
   * @param {{ getUrl: (forceRefresh?: boolean) => Promise<string | null>, destPath: string, totalSize?: number, md5?: string, signal?: AbortSignal, onTaken?: () => Promise<any>, onLeft?: () => Promise<any> }} o
   */
  async checkInPlace ({ getUrl, destPath, totalSize, md5, signal, onTaken, onLeft }) {
    const again = `${destPath}.shiro-tb.again`
    const place = resolve(destPath).toLowerCase()
    if (placesInUse.has(place)) throw new Error('Another TorBox download is writing this file')
    placesInUse.add(place)
    try {
      await onTaken?.()
      await unlink(again).catch(() => {}) // from a time that was cut short
      await this.downloadFileToDisk({ getUrl, destPath: again, totalSize, md5, signal })
      if (await sumOf(again, signal) !== await sumOf(destPath, signal)) throw new Error('A TorBox file would land on a place that is taken')
    } finally {
      await unlink(again).catch(() => {})
      await onLeft?.()
      placesInUse.delete(place)
    }
  }

  /**
   * Whether the server sends the same at a few places all over the file as lies on the disk. When it went over to another file while this one
   * was loaded, the first bytes of the parts are of the old one. A server that does not answer that says nothing against the file.
   * @param {string} path @param {string} url @param {AbortSignal} [signal]
   */
  #downloadFetch (targetUrl, init = {}) {
    if (this._usesDefaultFetch && isSafePublicHttpUrl(targetUrl)) {
      return nodeHttpFetch(targetUrl, { ...(init || {}), _requirePublic: true })
    }
    return this.fetchImpl(targetUrl, init)
  }

  async #isStillTheSame (path, url, signal) {
    const file = await open(path, 'r')
    try {
      const { size } = await file.stat()
      if (!size) return true
      const length = Math.min(SAMPLE_BYTES, size)
      const places = [...new Set(Array.from({ length: SAMPLES }, (_, i) => Math.min(Math.ceil(size / SAMPLES) * i, size - length)))]
      const answers = await Promise.all(places.map(async (from) => {
        const limit = withTimeoutSignal(this.patience.headMs ?? 10_000, signal)
        try {
          const res = await this.#downloadFetch(url, { headers: { Range: `bytes=${from}-${from + length - 1}` }, signal: limit.signal })
          if (res.status !== 206) { res.body?.cancel().catch(() => {}); return true }
          const now = Buffer.from(await res.arrayBuffer())
          const [, first] = /^bytes (\d+)-/.exec(res.headers.get('content-range') || '') || []
          if (now.length !== length || (first && Number(first) !== from)) return true
          const here = Buffer.alloc(length)
          await file.read(here, 0, length, from)
          return here.equals(now)
        } catch { return true } finally { limit.cleanup() }
      }))
      signal?.throwIfAborted()
      return !answers.includes(false)
    } finally {
      await file.close()
    }
  }

  async #writeFile ({ getUrl, destPath, totalSize, md5, streams, signal, onProgress }) {
    let url = await getUrl(false)
    if (!url) throw new Error('Could not obtain TorBox download URL')

    await mkdir(dirname(destPath), { recursive: true })
    const partPath = `${destPath}.shiro-tb.part`

    // Probe Range capability & authoritative size (also catches stale CDN links immediately).
    const listedSize = Math.max(0, Math.floor(Number(totalSize) || 0))
    let toldSize = 0
    let supportsRange = false
    const ask = async () => {
      const limit = withTimeoutSignal(this.patience.headMs ?? 10_000, signal) // without an answer it is downloaded in one part
      try { return await this.#downloadFetch(url, { method: 'HEAD', signal: limit.signal }) } catch { return null } finally { limit.cleanup() }
    }
    if (streams > 1) {
      let probeRes = await ask()
      if (probeRes && (probeRes.status === 403 || probeRes.status === 410)) {
        const refreshed = await getUrl(true)
        if (refreshed) {
          url = refreshed
          probeRes = await ask()
        }
      }
      if (probeRes?.ok) {
        refusePage(probeRes, destPath)
        toldSize = sizeTold(listedSize, probeRes)
        const ar = String(probeRes.headers.get('accept-ranges') || '').toLowerCase()
        supportsRange = ar.includes('bytes')
      }
    }

    const useParallel = supportsRange && toldSize >= TORBOX_MIN_PARALLEL_BYTES && streams > 1
    let downloaded = 0
    let lastReportAt = this.now()
    let lastReportBytes = 0
    const emitProgress = (force = false) => {
      if (!onProgress) return
      const now = this.now()
      const dt = (now - lastReportAt) / 1000
      if (!force && dt < 0.35) return
      const speed = dt > 0.05 ? Math.max(0, Math.round((downloaded - lastReportBytes) / dt)) : 0
      lastReportAt = now
      lastReportBytes = downloaded
      onProgress({ downloaded, total: Math.max(toldSize || listedSize, downloaded), speed })
    }

    try {
      // One left from an earlier time can be a second name of a finished film (see publishWithoutReplacing): never written into.
      await onceFree(() => unlink(partPath)).catch((err) => { if (err?.code !== 'ENOENT') throw err })
      let isInPieces = false // an answer with all of the file always starts it again, so only parts can be of two files
      const load = async (flags) => {
        isInPieces = false
        const fh = await onceFree(() => open(partPath, flags))
        try {
          await downloadRanges({
            fetchImpl: async (...asked) => {
              const res = await this.#downloadFetch(...asked)
              if (res.status === 206) isInPieces = true
              return res
            },
            url,
            getNewUrl: async () => {
              const fresh = await getUrl(true)
              if (fresh) url = fresh // also for the next time it is loaded
              return fresh
            },
            fh,
            size: toldSize,
            about: listedSize,
            parts: useParallel ? Math.min(Math.max(2, Math.floor(streams)), 12) : 1,
            refuse: (res) => refusePage(res, destPath),
            sizeOf: (res) => {
              const told = sizeTold(listedSize, res)
              if (told) toldSize = told // what was said before still holds for an answer that says nothing of it
              return told
            },
            onBytes: (count) => {
              downloaded += count
              emitProgress(false)
            },
            signal,
            ...this.patience
          })
          await fh.close() // a disk can also say here that it had no room
        } finally {
          await fh.close().catch(() => {})
        }
        const { size } = await stat(partPath)
        if (size !== downloaded) throw new Error(`Only ${size} of ${downloaded} bytes are on the disk`)
      }
      await load('wx')
      // In its full size it can still be of two files, when the server went over to another one on the way.
      const told = String(md5).toLowerCase()
      if (/^[\da-f]{32}$/.test(told) && !this.#wrongSums.has(told)) {
        const first = await sumOf(partPath, signal)
        let last = first
        if (first !== told && this.#wrongInRow < 3) {
          downloaded = 0
          await load('w')
          last = await sumOf(partPath, signal)
          // The very same twice is what the server has: then it is the sum that is wrong.
          if (last !== first && last !== told) throw new Error('The server sent another file')
        }
        if (last === told) this.#wrongInRow = 0
        else {
          this.#wrongSums.add(told)
          this.#wrongInRow++
        }
      } else if (!/^[\da-f]{32}$/.test(told) && isInPieces && !await this.#isStillTheSame(partPath, url, signal)) {
        // Without a sum, what came in parts is held against what the server has now.
        downloaded = 0
        await load('w')
        if (isInPieces && !await this.#isStillTheSame(partPath, url, signal)) throw new Error('The server sent another file')
      }
      await publish(partPath, destPath)
      toldSize = downloaded
      emitProgress(true)
      return { destPath, bytes: downloaded }
    } catch (err) {
      await unlink(partPath).catch(() => {})
      throw err
    }
  }
}

/** The size the file's own server tells, 0 for none. It is right, also when the list is a little off; one far too small or too large is not that of the file. */
function sizeTold (listed, res) {
  const told = res.headers.get('content-encoding') ? 0 : Math.max(0, Number(res.headers.get('content-length')) || 0)
  if (told > 0 && !isAboutSize(told, listed)) throw new Error(`TorBox sends ${told} bytes for a file of ${listed}`)
  return told
}

/** A page or a message in place of the file comes with "200 OK" as well. No video, subtitles or font is called any of these. */
function refusePage (res, destPath) {
  if (/\b(?:html|json|problem)\b/i.test(res.headers.get('content-type') || '') && !/\.(?:html?|json)(?:\.shiro-tb\.again)?$/i.test(destPath)) throw new Error('TorBox sends a page in place of the file')
}

/** Files that were just written are often held by a virus scan: that is no reason to throw a whole download away. */
const publish = (partPath, destPath) => onceFree(() => publishWithoutReplacing(partPath, destPath))

/** Places a TorBox download is writing right now, folded. */
const placesInUse = new Set()

/**
 * Gives a finished download its name. Unlike a rename, a hard link never replaces a file that appeared there meanwhile; a disk
 * without hard links (exFAT, some phones) gets a last look and a rename.
 */
async function publishWithoutReplacing (partPath, destPath) {
  try {
    await link(partPath, destPath)
  } catch (err) {
    if (err?.code === 'EEXIST' || lstatSync(destPath, { throwIfNoEntry: false })) throw new Error('A file is already at this place')
    return rename(partPath, destPath)
  }
  await unlink(partPath).catch(() => {})
}

/** @param {string} path @param {AbortSignal} [signal] */
const sumOf = (path, signal) => onceFree(async () => {
  const sum = createHash('md5')
  for await (const part of createReadStream(path, { highWaterMark: 1024 * 1024, signal })) sum.update(part)
  return sum.digest('hex')
})

/**
 * A torrent that was stopped leaves files in their full size with nothing where a piece is missing. TorBox tells the sum of most files;
 * without one, a stretch of zeros is such a hole: no font or subtitles start with four or end with sixteen, and a piece is no smaller than 16 KB (a font can have 4 KB of them).
 * Read bit by bit: a sound track is a companion too, and nothing else would get its turn while hundreds of MB are gone through.
 * @param {string} path
 * @param {string} [md5]
 */
async function isWhole (path, md5) {
  const sum = /^[\da-f]{32}$/i.test(String(md5 || '')) ? createHash('md5') : null
  const isEmpty = (part) => part.every((byte) => byte === 0)
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    const block = Buffer.allocUnsafe(1024 * 1024)
    let inRow = 0
    for (let from = 0; from < size;) {
      let length = 0
      while (length < block.length) {
        const { bytesRead } = await file.read(block, length, block.length - length, from + length)
        if (!bytesRead) break
        length += bytesRead
      }
      if (!length) return false // it got shorter meanwhile
      const data = block.subarray(0, length)
      if (sum) sum.update(data)
      else {
        if (!from && isEmpty(data.subarray(0, 4))) return false
        for (let at = 0; at + 4096 <= length; at += 4096) {
          inRow = isEmpty(data.subarray(at, at + 4096)) ? inRow + 1 : 0
          if (inRow === 3) return false
        }
      }
      from += length
    }
    if (sum) return sum.digest('hex') === String(md5).toLowerCase()
    if (size < 16) return size > 0
    const { bytesRead } = await file.read(block, 0, 16, size - 16)
    return !isEmpty(block.subarray(0, bytesRead))
  } finally {
    await file.close()
  }
}

/**
 * Where the chosen files of a TorBox release go, under the same rules as a torrent's own files: never into the app's folders,
 * never through an alias, never over a file that is already there. When one place is refused the whole release is left to the
 * torrent engine, which checks what is on disk and gives a clashing release its own folder. The one exception: a companion (a
 * font, subtitles) that lies there whole, in about its size, came with an earlier episode of the same pack and is left as it is. Not so
 * a video: a torrent takes its full size on disk before it is whole, and only the torrent engine can tell the two apart.
 * @param {Array<{ path: string }>} files
 * @param {number[]} indexes
 * @param {string} folder
 * @param {{ companions?: Set<number>, isSumWrong?: (md5: string) => boolean, isKept?: (path: string) => Promise<boolean> }} [o] `companions`: the indexes that only accompany the episode.
 *   `isKept`: whether the file there came whole from TorBox, for this release (torboxKept.js).
 *   `isSumWrong`: whether a sum is known not to be that of its file (see TorBoxClient)
 * @returns {Promise<Array<{ idx: number, f: any, destPath: string, isThere: boolean, isUnsure: boolean }>>} `isUnsure`: one lies there whole, but
 *   is not what the sum says: then either of the two is wrong (see TorBoxClient `checkInPlace`)
 */
export async function torboxWritePlaces (files, indexes, folder, { companions = new Set(), isSumWrong = () => false, isKept = async () => false } = {}) {
  const isThere = async (idx, path) => {
    if (path && await isKept(path)) return true
    if (!path || !companions.has(idx) || !(files[idx].size > 0)) return false
    try {
      const found = lstatSync(path)
      if (!found.isFile() || !isAboutSize(found.size, files[idx].size)) return false
      const md5 = isSumWrong(files[idx].md5) ? '' : files[idx].md5
      return await isWhole(path, md5) || (md5 && await isWhole(path) ? 'unsure' : false)
    } catch { return false }
  }
  const lookAt = async (idx, path) => {
    const seen = await isThere(idx, path)
    return { isThere: seen === true, isUnsure: seen === 'unsure' }
  }
  const paths = indexes.map((idx) => diskPath(folder, files[idx].path))
  if (!paths.length || paths.some((path) => !path)) throw new Error('A TorBox file has no safe place on disk')
  if (new Set(paths.map((path) => path.toLowerCase())).size !== paths.length || refusedWritePlaces(paths, folder).length) throw new Error('A TorBox file would land on a place that is taken')
  // Only now is anything read there: a place behind an alias is none of ours.
  const places = []
  for (const [i, idx] of indexes.entries()) places.push({ idx, f: files[idx], destPath: paths[i], ...await lookAt(idx, paths[i]) })
  if (places.some((place) => !place.isThere && !place.isUnsure && lstatSync(place.destPath, { throwIfNoEntry: false }))) throw new Error('A TorBox file would land on a place that is taken')
  return places
}
