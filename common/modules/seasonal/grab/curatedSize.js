/**
 * Fill missing sizes on curated (SeaDex) releases so AutoGrab's size-band preference
 * can actually see them.
 *
 * Cascade used to ship every SeaDex row with `size: ''`. The size gate then treated
 * that as "unmeasured = in-band", and a curated remux with no published size beat a
 * measured standard encode — the opposite of what `autoGrabSize: 'standard'` says.
 *
 * Prefer the file lengths SeaDex already publishes. Only when those are absent do we
 * fetch a `.torrent` and read its metadata — and only for curated rows, never for the
 * whole Nyaa pool.
 */
import parseTorrent from 'parse-torrent'
import { sizeToBytes } from './rankCandidates.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:curatedSize')

/** Cap concurrent .torrent fetches during a single hydrate pass. */
const HYDRATE_CONCURRENCY = 3
/** Don't hang AutoGrab on a slow mirror. */
const HYDRATE_TIMEOUT_MS = 4000

/**
 * Total bytes across a SeaDex `files` list.
 * @param {{ length?: number }[] | null | undefined} files
 * @returns {number}
 */
export function torrentSizeFromSeadexFiles (files) {
  if (!Array.isArray(files) || !files.length) return 0
  let total = 0
  for (const f of files) {
    const n = Number(f?.length)
    if (Number.isFinite(n) && n > 0) total += n
  }
  return total
}

/**
 * Total length from a parsed torrent (single-file or multi-file).
 * @param {Uint8Array | Buffer | ArrayBuffer} buf
 * @returns {Promise<number>}
 */
export async function parseTorrentTotalLength (buf) {
  const parsed = await parseTorrent(buf)
  const direct = Number(parsed?.length)
  if (Number.isFinite(direct) && direct > 0) return direct
  const files = Array.isArray(parsed?.files) ? parsed.files : []
  return torrentSizeFromSeadexFiles(files)
}

/**
 * Whether this row is a curated SeaDex release with no usable size yet.
 * @param {import('./types.js').NyaaItem | null | undefined} item
 */
export function isCuratedUnknownSize (item) {
  if (!item) return false
  const curated = !!(item.seadex || item.seadexBest || item.host === 'seadex')
  if (!curated) return false
  return sizeToBytes(item.size) <= 0
}

/**
 * HTTP .torrent URL we can fetch for metadata — magnets need a swarm round-trip we
 * will not do at ranking time.
 * @param {import('./types.js').NyaaItem} item
 */
function httpTorrentUrl (item) {
  const candidates = [item?.link, item?.toshoUrl, item?.nyaaUrl]
  for (const raw of candidates) {
    const link = String(raw || '')
    if (!link) continue
    if (/^https?:\/\//i.test(link) && (/\.torrent(\?|#|$)/i.test(link) || /\/download\/\d+/i.test(link))) {
      return link
    }
    // SeaDex often stores the Nyaa view page; the download endpoint is predictable.
    const view = link.match(/^https?:\/\/(?:www\.)?nyaa\.si\/view\/(\d+)/i)
    if (view) return `https://nyaa.si/download/${view[1]}.torrent`
  }
  return ''
}

/**
 * @param {string} url
 * @param {{ fetch?: typeof fetch, timeoutMs?: number }} [opts]
 * @returns {Promise<number>}
 */
async function sizeFromTorrentUrl (url, opts = {}) {
  const doFetch = opts.fetch || globalThis.fetch
  const timeoutMs = opts.timeoutMs ?? HYDRATE_TIMEOUT_MS
  if (!doFetch || !url) return 0
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null
  try {
    const res = await doFetch(url, { redirect: 'follow', signal: ctrl?.signal })
    if (!res?.ok) return 0
    const buf = new Uint8Array(await res.arrayBuffer())
    if (buf.byteLength < 16) return 0
    return await parseTorrentTotalLength(buf)
  } catch (e) {
    debug('torrent size fetch failed', url, e?.message || e)
    return 0
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Fill `size` on curated rows that still lack one, by fetching their `.torrent`.
 * Mutates items in place; returns the same array.
 *
 * @param {import('./types.js').NyaaItem[]} items
 * @param {{ fetch?: typeof fetch, timeoutMs?: number, concurrency?: number }} [opts]
 * @returns {Promise<import('./types.js').NyaaItem[]>}
 */
export async function hydrateCuratedUnknownSizes (items, opts = {}) {
  const list = Array.isArray(items) ? items : []
  const pending = list.filter((it) => isCuratedUnknownSize(it) && httpTorrentUrl(it))
  if (!pending.length) return list

  const concurrency = Math.max(1, opts.concurrency ?? HYDRATE_CONCURRENCY)
  let i = 0
  async function worker () {
    while (i < pending.length) {
      const item = pending[i++]
      const url = httpTorrentUrl(item)
      const bytes = await sizeFromTorrentUrl(url, opts)
      if (bytes > 0) item.size = bytes
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, () => worker()))
  return list
}
