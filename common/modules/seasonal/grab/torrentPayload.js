/**
 * What AutoGrab hands the torrent engine for a picked release: the release's own .torrent when a link answers with it, else a
 * magnet for the picked info hash.
 *
 * A link is only a place: a redirect or a swapped answer can lead to any swarm. So what a link answers with is taken only when
 * its info hash is the picked one, and the engine checks the same again on its side (`validateAutoGrabStagePayload`).
 */
import parseTorrent from 'parse-torrent'
import Debug from 'debug'
import { isHttpTorrentMetadataUrl } from './torrentId.js'
import { isPublicInternetHost } from '../../publicHost.js'

const debug = Debug('ui:seasonal:payload')

const V1_INFO_HASH = /^[a-f0-9]{40}$/
/** A link that does not answer must not hold an AutoGrab check for long. */
const TIMEOUT_MS = 8_000
/** Room for a large pack's piece hashes; an answer longer than this is no .torrent. */
const MAX_BYTES = 12 * 1024 * 1024
/** Tries per link when the failure may pass (no answer, a network error, 408, 429, 5xx), with a growing pause between them. */
const TRIES = 3
const RETRY_DELAY_MS = 400
const MAX_MAGNET_LENGTH = 16 * 1024

/**
 * The v1 (SHA-1, hexadecimal) info hash in its one spelling, or null.
 * @param {unknown} value
 * @returns {string | null}
 */
export function normalizeTorrentInfoHash (value) {
  const hash = String(value || '').trim().toLowerCase()
  return V1_INFO_HASH.test(hash) ? hash : null
}

/** @param {unknown} value */
function asBytes (value) {
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  return null
}

/** The info hash of .torrent bytes or of a magnet, read here without asking anyone; null when none can be read. */
async function infoHashOf (payload) {
  try {
    return normalizeTorrentInfoHash((await parseTorrent(payload))?.infoHash)
  } catch {
    return null
  }
}

/**
 * A magnet whose only swarm is the picked hash, with the release's name and the given trackers.
 * @param {unknown} expectedInfoHash
 * @param {{ title?: unknown, trackers?: unknown }} [opts]
 */
export function expectedInfoHashMagnet (expectedInfoHash, opts = {}) {
  const expected = normalizeTorrentInfoHash(expectedInfoHash)
  if (!expected) return ''
  let magnet = `magnet:?xt=urn:btih:${expected}`
  const add = (parameter) => {
    if (magnet.length + parameter.length > MAX_MAGNET_LENGTH) return false
    magnet += parameter
    return true
  }
  const title = String(opts?.title || '').trim().slice(0, 512)
  if (title) add(`&dn=${encodeURIComponent(title)}`)
  let trackers = 0
  for (const tracker of Array.isArray(opts?.trackers) ? opts.trackers : []) {
    const value = String(tracker || '').trim()
    if (trackers >= 24) break
    if (value && value.length <= 1024 && add(`&tr=${encodeURIComponent(value)}`)) trackers++
  }
  return magnet
}

/**
 * Whether what is about to be staged is the picked release: .torrent bytes or a magnet whose info hash is the picked one. A link
 * or any other text is refused, because the engine would fetch it without knowing what comes back. The engine runs this on
 * every AutoGrab stage (client/core/webtorrent.js); a release queued by hand does not pass through here.
 *
 * @param {unknown} payload
 * @param {unknown} expectedInfoHash
 * @returns {Promise<{ ok: boolean, kind: 'torrent_bytes' | 'magnet' | 'unverified', reason?: string }>}
 */
export async function validateAutoGrabStagePayload (payload, expectedInfoHash) {
  const expected = normalizeTorrentInfoHash(expectedInfoHash)
  if (!expected) return { ok: false, kind: 'unverified', reason: String(expectedInfoHash || '').trim() ? 'expected_infohash_invalid' : 'expected_infohash_missing' }
  const bytes = asBytes(payload)
  const text = bytes ? '' : String(payload || '').trim()
  if (!bytes && !/^magnet:\?/i.test(text)) return { ok: false, kind: 'unverified', reason: 'stage_payload_unverified' }
  const kind = bytes ? 'torrent_bytes' : 'magnet'
  if (text.length > MAX_MAGNET_LENGTH) return { ok: false, kind, reason: 'magnet_payload_too_large' }
  const observed = await infoHashOf(bytes || text)
  if (observed === expected) return { ok: true, kind }
  return { ok: false, kind, reason: `${bytes ? 'torrent' : 'magnet'}_infohash_${observed ? 'mismatch' : 'unreadable'}` }
}

async function fetchTorrentBytesViaBridge (url, { timeoutMs, maxBytes }) {
  const stop = (message, final) => Object.assign(new Error(message), { final })
  const win = typeof globalThis.window !== 'undefined' ? globalThis.window : null
  // Desktop Electron: DNS-pinned, SSRF-hardened main-process extensionFetch (blocks private redirects & downgrades).
  const desktopFetch = win && typeof win.common?.extensionFetch === 'function' ? win.common.extensionFetch : null
  if (desktopFetch) {
    const res = await desktopFetch(url, { method: 'GET' })
    if (!res || res.error) throw stop(res?.error || 'bridge fetch failed', false)
    const status = Number(res.status)
    if (!res.ok) throw stop(`HTTP ${status}`, !(status === 408 || status === 429 || status >= 500))
    const body = res.body instanceof Uint8Array
      ? res.body
      : (ArrayBuffer.isView(res.body) ? new Uint8Array(res.body.buffer, res.body.byteOffset, res.body.byteLength) : null)
    if (!body) throw stop('no bytes returned', true)
    if (body.byteLength > maxBytes) throw stop('longer than a .torrent', true)
    return body
  }
  // Android Capacitor: DNS-pinned native RemoteDiscovery.extensionFetch (single DNS lookup + IP-pinned socket).
  const androidFetch = win?.Capacitor?.Plugins?.RemoteDiscovery && typeof win.Capacitor.Plugins.RemoteDiscovery.extensionFetch === 'function'
    ? win.Capacitor.Plugins.RemoteDiscovery.extensionFetch.bind(win.Capacitor.Plugins.RemoteDiscovery)
    : null
  if (androidFetch) {
    let currentUrl = url
    for (let hop = 0; hop <= 5; hop++) {
      let parsedHop
      try { parsedHop = new URL(currentUrl) } catch { throw stop('invalid url', true) }
      if (!isPublicInternetHost(parsedHop.hostname)) throw stop('blocked private host', true)
      const res = await androidFetch({ url: currentUrl, method: 'GET', headers: {}, body: '', timeoutMs, maxBytes })
      if (!res || res.error) throw stop(res?.error || 'native fetch failed', false)
      const status = Number(res.status) || 0
      if (status >= 300 && status < 400) {
        const locKey = Object.keys(res?.headers || {}).find((k) => k.toLowerCase() === 'location')
        const loc = locKey ? res.headers[locKey] : ''
        if (loc && hop < 5) {
          const next = new URL(loc, currentUrl)
          if (next.protocol !== 'http:' && next.protocol !== 'https:') throw stop('blocked redirect protocol', true)
          if (parsedHop.protocol === 'https:' && next.protocol === 'http:') throw stop('blocked insecure downgrade', true)
          if (!isPublicInternetHost(next.hostname)) throw stop('blocked private redirect', true)
          currentUrl = next.toString()
          continue
        }
      }
      if (status < 200 || status >= 300) throw stop(`HTTP ${status}`, !(status === 408 || status === 429 || status >= 500))
      if (typeof res.bodyBase64 !== 'string' || !res.bodyBase64) throw stop('no bytes returned', true)
      const bin = atob(res.bodyBase64)
      if (bin.length > maxBytes) throw stop('longer than a .torrent', true)
      const out = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
      return out
    }
    throw stop('too many redirects', true)
  }
  return null
}

/**
 * The bytes one link answers with, at most `maxBytes` of them and within `timeoutMs`. Throws when it gives none; `error.final`
 * says another try of the same link would not help.
 * @param {string} url
 * @param {{ fetchImpl: typeof fetch, customFetch: boolean, timeoutMs: number, maxBytes: number }} opts
 */
async function fetchTorrentBytes (url, { fetchImpl, customFetch, timeoutMs, maxBytes }) {
  const stop = (message, final) => Object.assign(new Error(message), { final })
  let parsedUrl
  try { parsedUrl = new URL(url) } catch { throw stop('invalid url', true) }
  if (!isPublicInternetHost(parsedUrl.hostname)) throw stop('blocked private host', true)
  if (!customFetch) {
    const bridged = await fetchTorrentBytesViaBridge(url, { timeoutMs, maxBytes })
    if (bridged) return bridged
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    // Custom injected test fetchers keep `redirect: 'follow'`; browser/webOS fallback refuses unverified redirects.
    const response = await fetchImpl(url, { redirect: customFetch ? 'follow' : 'error', credentials: 'omit', signal: controller.signal })
    const status = Number(response?.status)
    if (!response?.ok) throw stop(`HTTP ${status}`, !(status === 408 || status === 429 || status >= 500))
    if (Number(response.headers?.get?.('content-length')) > maxBytes) throw stop('longer than a .torrent', true)
    // Without a stream the length would only be known once all of it was read.
    const reader = response.body?.getReader?.()
    if (!reader) throw stop('no stream to read', true)
    const chunks = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) throw stop('longer than a .torrent', true)
      chunks.push(value)
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    return bytes
  } catch (error) {
    if (typeof error?.final === 'boolean') throw error
    throw stop(controller.signal.aborted ? `no answer within ${timeoutMs} ms` : String(error?.message || error), false)
  } finally {
    clearTimeout(timer)
    // Ends a transfer that was cut short; nothing to end once the answer was read whole.
    controller.abort()
  }
}

/**
 * What to stage for the picked release. Each of its direct .torrent links is asked in turn (`torrentID` first when it is one, then
 * `directUrls`); the first whose bytes carry the picked info hash wins. When none does: the release's own magnet if `torrentID`
 * is one, else a magnet built from the hash. A magnet naming another hash than the picked one is a row that contradicts itself:
 * nothing is staged.
 *
 * @param {unknown} torrentID the release's link: a direct .torrent link or a magnet
 * @param {unknown} expectedInfoHash the picked release's info hash
 * @param {{ directUrls?: unknown[], trackers?: unknown[], title?: unknown, fetchImpl?: typeof fetch, timeoutMs?: number,
 *   maxBytes?: number, sleepImpl?: (ms: number) => Promise<void> | void, tries?: number }} [deps] `tries`, `timeoutMs`: a click in
 *   the release window waits less than an unattended check (clickedRow.js); `fetchImpl`, `maxBytes`, `sleepImpl` are for tests
 * @returns {Promise<{ payload: Uint8Array | string, kind: 'torrent_bytes' | 'magnet' | 'rejected', error?: string }>}
 *   `payload` is '' when nothing may be staged, and `error` says why
 */
export async function resolveVerifiedTorrentStagePayload (torrentID, expectedInfoHash, deps = {}) {
  const id = String(torrentID || '').trim()
  if (!id) return { payload: '', kind: 'rejected', error: 'empty_id' }
  const expected = normalizeTorrentInfoHash(expectedInfoHash)
  if (!expected) return { payload: '', kind: 'rejected', error: String(expectedInfoHash || '').trim() ? 'expected_infohash_invalid' : 'expected_infohash_missing' }

  const customFetch = typeof deps.fetchImpl === 'function'
  const fetchImpl = customFetch ? deps.fetchImpl : globalThis.fetch
  const sleepImpl = deps.sleepImpl || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  const opts = { fetchImpl, customFetch, timeoutMs: deps.timeoutMs || TIMEOUT_MS, maxBytes: deps.maxBytes || MAX_BYTES }
  const tries = Number.isInteger(deps.tries) && deps.tries > 0 ? Math.min(deps.tries, TRIES) : TRIES
  const urls = [...new Set([id, ...(Array.isArray(deps.directUrls) ? deps.directUrls : [])].map((url) => String(url || '').trim()).filter(isHttpTorrentMetadataUrl))]
  // Links that answered with another release's .torrent (owner 2026-11-11: "if that s the caes user or we wont ever know that the
  // fingerprint doesnt match"): handed back with whatever is used instead, so the caller can say so.
  /** @type {Array<{ url: string, got: string | null }>} */
  const mismatches = []
  const seen = () => (mismatches.length ? { mismatches } : {})
  for (const url of typeof fetchImpl === 'function' ? urls : []) {
    for (let attempt = 1; attempt <= tries; attempt++) {
      try {
        const bytes = await fetchTorrentBytes(url, opts)
        const got = await infoHashOf(bytes)
        if (got === expected) return { payload: bytes, kind: 'torrent_bytes', ...seen() }
        mismatches.push({ url, got })
        debug(`${url} did not answer with the picked release's .torrent`)
        break
      } catch (error) {
        debug(`${url}: ${error.message} (try ${attempt} of ${tries})`)
        if (error.final || attempt === tries) break
        await sleepImpl(RETRY_DELAY_MS * attempt)
      }
    }
  }

  if (/^magnet:/i.test(id)) {
    const own = await validateAutoGrabStagePayload(id, expected)
    return own.ok ? { payload: id, kind: 'magnet', ...seen() } : { payload: '', kind: 'rejected', error: own.reason }
  }
  return { payload: expectedInfoHashMagnet(expected, { title: deps.title, trackers: deps.trackers }), kind: 'magnet', ...seen() }
}
