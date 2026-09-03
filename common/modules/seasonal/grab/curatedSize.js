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

/** JSON wire shape version for the offline picker replay cache. */
export const CURATED_SIZE_REPLAY_SNAPSHOT_VERSION = 1
const MAX_REPLAY_SIZE_CACHE_ENTRIES = 100_000
const MAX_REPLAY_SIZE_CACHE_KEY_LENGTH = 8_192

/**
 * Sizes already read out of a `.torrent`, keyed by the URL fetched.
 *
 * An AutoGrab poll re-runs the whole cascade, so without this the same handful of curated
 * rows cost a fresh download every few minutes for a number that cannot change — a torrent
 * is immutable under its infohash. Failures are cached as `0` on purpose: a mirror that
 * 404s or times out will do it again, and retrying on every poll is how a 4-second timeout
 * turns into a permanent tax on grabbing.
 *
 * @type {Map<string, number>}
 */
const sizeCache = new Map()
// A timed-out/aborted hydrate can still settle after a benchmark has moved to its next
// independent row. Revision-guard every eventual write so a late zero failure cannot poison
// that later row's restored preflight state.
let sizeCacheRevision = 0

/** Test seam — the cache is process-lifetime and would leak between cases otherwise. */
export function resetCuratedSizeCacheForTest () {
  sizeCacheRevision++
  sizeCache.clear()
}

/** @param {unknown} value */
function canonicalCuratedSizeCacheSnapshot (value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    value.version !== CURATED_SIZE_REPLAY_SNAPSHOT_VERSION || !Array.isArray(value.entries) ||
    value.entries.length > MAX_REPLAY_SIZE_CACHE_ENTRIES) return null

  const seen = new Set()
  /** @type {Array<[string, number]>} */
  const entries = []
  for (const rawEntry of value.entries) {
    if (!Array.isArray(rawEntry) || rawEntry.length !== 2) return null
    const [key, bytes] = rawEntry
    if (typeof key !== 'string' || !key || key.length > MAX_REPLAY_SIZE_CACHE_KEY_LENGTH ||
      key.includes('\u0000') || seen.has(key) || typeof bytes !== 'number' ||
      !Number.isSafeInteger(bytes) || bytes < 0) return null
    seen.add(key)
    entries.push([key, bytes])
  }
  // A Map's insertion order is an implementation detail of the live process. Sorting makes
  // a captured artifact byte-stable while preserving exactly the same key → size outcome.
  entries.sort(([a], [b]) => a.localeCompare(b))
  return { version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION, entries }
}

/**
 * Take a JSON-safe deterministic copy of the in-process curated size cache. Zero-valued
 * entries are intentionally retained: they record a bounded metadata attempt that failed
 * and must suppress a retry during an offline replay just like a measured byte count does.
 */
export function snapshotCuratedSizeCacheForReplay () {
  return canonicalCuratedSizeCacheSnapshot({
    version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
    entries: [...sizeCache.entries()]
  })
}

/**
 * Install a saved curated-size outcome without fetching any metadata. Validation is atomic:
 * an invalid artifact leaves the live cache untouched, while a valid install replaces every
 * entry so each independent replay row can begin from its own recorded preflight state.
 *
 * @param {unknown} snapshot
 * @returns {{ ok: true, snapshot: { version: number, entries: Array<[string, number]> } } | { ok: false, reason: 'curated_size_snapshot_invalid' }}
 */
export function installCuratedSizeCacheSnapshotForReplay (snapshot) {
  const canonical = canonicalCuratedSizeCacheSnapshot(snapshot)
  if (!canonical) return { ok: false, reason: 'curated_size_snapshot_invalid' }
  const next = new Map(canonical.entries)
  sizeCacheRevision++
  sizeCache.clear()
  for (const [key, bytes] of next) sizeCache.set(key, bytes)
  return { ok: true, snapshot: canonical }
}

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

/** Filename without its directories, lower-cased, for comparing a row title to a file. */
function basenameKey (name) {
  return String(name || '').split(/[\\/]/).pop().trim().toLowerCase()
}

/**
 * Bytes the given title stands for inside a parsed torrent.
 *
 * A curated row is often named after *one* file in a season pack, and downstream that row
 * counts as a single episode. Handing it the pack total is the same mismatch
 * `seadexRowSize` exists to prevent, so match the title against the torrent's file list
 * first and only fall back to the total when the title names the torrent rather than a
 * file inside it.
 *
 * @param {Uint8Array | Buffer | ArrayBuffer} buf
 * @param {string} [title] the row's title, when it may name a single file
 * @returns {Promise<number>}
 */
export async function parseTorrentTotalLength (buf, title = '') {
  const parsed = await parseTorrent(buf)
  const files = Array.isArray(parsed?.files) ? parsed.files : []
  const wanted = basenameKey(title)
  if (wanted && files.length > 1) {
    const hit = files.find((f) => basenameKey(f?.name) === wanted || basenameKey(f?.path) === wanted)
    const bytes = Number(hit?.length)
    if (Number.isFinite(bytes) && bytes > 0) return bytes
    // Named a file we cannot find in the torrent — the total would describe something
    // else entirely, so stay unmeasured rather than report a number for the wrong thing.
    return 0
  }
  const direct = Number(parsed?.length)
  if (Number.isFinite(direct) && direct > 0) return direct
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
 * @param {string} title row title, so a pack yields the named file's length
 * @param {{ fetch?: typeof fetch, timeoutMs?: number }} [opts]
 * @returns {Promise<number>}
 */
async function sizeFromTorrentUrl (url, title, opts = {}) {
  const doFetch = opts.fetch || globalThis.fetch
  const timeoutMs = opts.timeoutMs ?? HYDRATE_TIMEOUT_MS
  if (!doFetch || !url) return 0
  const cacheKey = `${url} :: ${basenameKey(title)}`
  if (sizeCache.has(cacheKey)) return sizeCache.get(cacheKey)
  const startedAtRevision = sizeCacheRevision
  const remember = (bytes) => {
    if (startedAtRevision === sizeCacheRevision) sizeCache.set(cacheKey, bytes)
    return bytes
  }
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null
  try {
    const res = await doFetch(url, { redirect: 'follow', signal: ctrl?.signal })
    if (!res?.ok) {
      return remember(0)
    }
    const buf = new Uint8Array(await res.arrayBuffer())
    if (buf.byteLength < 16) {
      return remember(0)
    }
    const bytes = await parseTorrentTotalLength(buf, title)
    return remember(bytes)
  } catch (e) {
    debug('torrent size fetch failed', url, e?.message || e)
    return remember(0)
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
      const bytes = await sizeFromTorrentUrl(url, item?.title || '', opts)
      if (bytes > 0) item.size = bytes
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, () => worker()))
  return list
}
