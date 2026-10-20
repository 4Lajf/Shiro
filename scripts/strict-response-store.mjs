/**
 * Durable response store of a strict benchmark run (transport v11, requirement R5/R7).
 *
 * `<Progress>/responses/` holds every answer a probe was SERVED:
 *   - `bodies/<aa>/<sha256>.gz`: the body bytes, content-addressed by the sha256 of the
 *     uncompressed bytes, gzip on disk. Written to a temp file, fsynced, then renamed, so a
 *     body file is either absent or complete.
 *   - `index-<lane>.jsonl`: append-only, one writer per file (one probe process or lane worker),
 *     one JSON line per answer, fsynced after every line and written only after its body is
 *     durable. A crash can leave at most one torn last line; readers skip it and the next
 *     writer seals it with a newline before appending.
 *   - `store.json`: the store's mode, written once (atomic) when the run creates it. A resumed
 *     run must ask for the same mode, `--reuse-from` and age bound.
 *
 * A request's key is sha256(METHOD \n canonical URL \n sha256(body)). Lookup order:
 *   1. this run's store (every lane's index), so a resumed or deferred row never refetches an
 *      answered request;
 *   2. the `--reuse-from` store (pinned mode), bounded by `--max-response-age` against a cutoff
 *      fixed when the run's store was created; a reused answer is copied into this run's store;
 *   3. the network (the transport stores what it was served).
 *
 * Only answers are stored: a 2xx whose body the caller's parser accepted, a redirect, and the
 * definitive 404 / 410. Timeouts, 429, 5xx, unparsable bodies and other 4xx are never stored,
 * so a later pass asks again.
 *
 * Nothing here is used by the Electron app.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import { renameWithRetry } from './windows-fs-retry.mjs'

export const RESPONSE_STORE_VERSION = 'strict-response-store-v1'
export const RESPONSE_STORE_DIRECTORY = 'responses'
export const RESPONSE_STORE_META_FILE = 'store.json'
export const RESPONSE_STORE_ENTRY_VERSION = 1
/** Response headers a stored answer keeps (the ones callers read); everything else is dropped. */
export const STORED_RESPONSE_HEADERS = Object.freeze(['content-type', 'content-disposition', 'location', 'etag', 'last-modified'])
/** Where a request record's answer came from. */
export const RESPONSE_STORE_ORIGINS = Object.freeze(['network', 'run', 'reuse'])
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])
const LANE_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/
const SHA256 = /^[a-f0-9]{64}$/

const sha256Hex = bytes => createHash('sha256').update(bytes).digest('hex')
const isIso = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value

/** Statuses that are an answer worth keeping besides a parsed 2xx: redirects and "gone". */
export function storableAnswerStatus (status) {
  const code = Number(status)
  return (code >= 200 && code < 400) || code === 404 || code === 410
}

/**
 * The URL a key is computed from: WHATWG-normalised, fragment dropped, query parameters in a
 * stable order. Only the key uses it; the request itself is sent exactly as the caller built it.
 * @param {unknown} raw
 */
export function canonicalRequestUrl (raw) {
  try {
    const url = new URL(String(raw))
    url.hash = ''
    const params = [...url.searchParams.entries()]
    params.sort(([a, av], [b, bv]) => (a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0))
    url.search = ''
    for (const [key, value] of params) url.searchParams.append(key, value)
    return url.href
  } catch {
    return String(raw ?? '')
  }
}

/**
 * @param {{ method?: string, url: unknown, body?: string | Uint8Array | null }} request
 * @returns {string} sha256 hex
 */
export function responseStoreKey ({ method = 'GET', url, body = null }) {
  const payload = body == null ? '' : sha256Hex(typeof body === 'string' ? Buffer.from(body) : Buffer.from(body))
  return sha256Hex(Buffer.from(`${String(method).toUpperCase()}\n${canonicalRequestUrl(url)}\n${payload}`))
}

/**
 * `--max-response-age`: plain milliseconds or a number with s / m / h / d.
 * @param {unknown} value
 * @returns {number}
 */
export function parseMaxResponseAge (value) {
  const match = /^(\d+)(ms|s|m|h|d)?$/.exec(String(value ?? '').trim().toLowerCase())
  if (!match) throw new Error('--max-response-age must be an integer with an optional unit (ms, s, m, h, d), e.g. 7d')
  const unit = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2] || 'ms']
  const ms = Number(match[1]) * unit
  if (!Number.isSafeInteger(ms) || ms <= 0) throw new Error('--max-response-age must be positive')
  return ms
}

/** The headers a stored answer keeps, lower-cased, from a fetch `Headers` (or plain object). */
export function storedResponseHeaders (headers) {
  const out = {}
  for (const name of STORED_RESPONSE_HEADERS) {
    const value = typeof headers?.get === 'function' ? headers.get(name) : headers?.[name]
    if (value != null && String(value) !== '') out[name] = String(value)
  }
  return out
}

/**
 * A fresh, unread `Response` carrying a stored answer, with `url` (and `redirected`) as the
 * network gave them, so callers that compare `response.url` see the same value.
 * @param {any} entry @param {Uint8Array} bytes @param {string} requestUrl
 */
export function storedResponse (entry, bytes, requestUrl) {
  const status = Number(entry.status)
  const response = new Response(NULL_BODY_STATUSES.has(status) ? null : bytes, { status, headers: entry.headers || {} })
  Object.defineProperty(response, 'url', { value: entry.finalUrl || String(requestUrl), enumerable: true })
  Object.defineProperty(response, 'redirected', { value: !!entry.finalUrl, enumerable: true })
  return response
}

/** The first defect of one index line (an entry), or null. */
export function responseStoreEntryIssue (entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return 'entry_malformed'
  if (entry.v !== RESPONSE_STORE_ENTRY_VERSION) return 'entry_version_invalid'
  if (!SHA256.test(entry.key || '') || !SHA256.test(entry.bodySha256 || '')) return 'entry_digest_invalid'
  if (typeof entry.method !== 'string' || typeof entry.url !== 'string' || !entry.url) return 'entry_request_invalid'
  if (!Number.isSafeInteger(entry.status) || !storableAnswerStatus(entry.status)) return 'entry_status_invalid'
  if (!Number.isSafeInteger(entry.byteLength) || entry.byteLength < 0) return 'entry_size_invalid'
  if (!isIso(entry.fetchedAt)) return 'entry_time_invalid'
  if (!entry.headers || typeof entry.headers !== 'object' || Array.isArray(entry.headers) ||
      Object.keys(entry.headers).some(name => !STORED_RESPONSE_HEADERS.includes(name) || typeof entry.headers[name] !== 'string')) return 'entry_headers_invalid'
  if (entry.finalUrl != null && typeof entry.finalUrl !== 'string') return 'entry_request_invalid'
  if (!['network', 'reuse'].includes(entry.origin)) return 'entry_origin_invalid'
  if (!Number.isSafeInteger(entry.attempts) || entry.attempts < 1) return 'entry_attempts_invalid'
  return null
}

function bodyPath (dir, sha) {
  return path.join(dir, 'bodies', sha.slice(0, 2), `${sha}.gz`)
}

function fsyncPath (target) {
  let fd = null
  try { fd = fs.openSync(target, 'r'); fs.fsyncSync(fd) } catch (_) {} finally { if (fd != null) try { fs.closeSync(fd) } catch (_) {} }
}

/** Write `bytes` to `target` atomically: temp file in the same directory, fsync, rename. */
export function writeFileAtomicSync (target, bytes) {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const temp = `${target}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`
  const fd = fs.openSync(temp, 'wx')
  try {
    fs.writeSync(fd, bytes)
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  try {
    renameWithRetry(fs.renameSync, temp, target)
  } catch (error) {
    try { fs.unlinkSync(temp) } catch (_) {}
    throw error
  }
  // The rename itself lands in the directory; fsync it where the platform allows.
  fsyncPath(path.dirname(target))
}

/** Read and verify one stored body; null when it is missing or does not hash to `sha`. */
export function readStoredBody (dir, sha) {
  if (!SHA256.test(String(sha || ''))) return null
  let bytes
  try { bytes = gunzipSync(fs.readFileSync(bodyPath(dir, sha))) } catch (_) { return null }
  return sha256Hex(bytes) === sha ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null
}

function writeBody (dir, sha, bytes) {
  const target = bodyPath(dir, sha)
  if (readStoredBody(dir, sha)) return
  try {
    writeFileAtomicSync(target, gzipSync(Buffer.from(bytes)))
  } catch (error) {
    // Another lane may have published the same content at the same moment.
    if (!readStoredBody(dir, sha)) throw error
  }
}

/**
 * Index lines of every `index-*.jsonl` in `dir`, read incrementally: only complete lines
 * (ending in a newline) are consumed, and a line that does not parse or validate is skipped.
 */
function createIndexReader (dir) {
  /** @type {Map<string, number>} */
  const offsets = new Map()
  return function readNew () {
    const fresh = []
    let names = []
    try { names = fs.readdirSync(dir).filter(name => /^index-[a-z0-9][a-z0-9-]{0,31}\.jsonl$/.test(name)).sort() } catch (_) { return fresh }
    for (const name of names) {
      const file = path.join(dir, name)
      let size = 0
      try { size = fs.statSync(file).size } catch (_) { continue }
      const from = offsets.get(name) || 0
      if (size <= from) continue
      const fd = fs.openSync(file, 'r')
      let chunk
      try {
        chunk = Buffer.alloc(size - from)
        fs.readSync(fd, chunk, 0, chunk.length, from)
      } finally { fs.closeSync(fd) }
      const end = chunk.lastIndexOf(0x0a)
      if (end < 0) continue
      offsets.set(name, from + end + 1)
      for (const line of chunk.subarray(0, end).toString('utf8').split('\n')) {
        if (!line.trim()) continue
        let entry
        try { entry = JSON.parse(line) } catch (_) { continue }
        if (responseStoreEntryIssue(entry) == null) fresh.push({ ...entry, indexFile: name })
      }
    }
    return fresh
  }
}

/**
 * What a run keeps in memory per stored answer: only what serving it needs. A full run holds
 * hundreds of thousands of answers, so headers objects and index names are shared.
 */
function createEntryCompactor () {
  const shared = new Map()
  const intern = (value) => {
    const id = typeof value === 'string' ? `s:${value}` : `o:${JSON.stringify(value)}`
    let known = shared.get(id)
    if (known === undefined) { known = typeof value === 'string' ? value : Object.freeze({ ...value }); shared.set(id, known) }
    return known
  }
  return (entry) => ({
    status: entry.status,
    headers: intern(entry.headers),
    finalUrl: entry.finalUrl ?? null,
    bodySha256: entry.bodySha256,
    byteLength: entry.byteLength,
    fetchedAt: entry.fetchedAt,
    indexFile: intern(entry.indexFile)
  })
}

/** Order of entries for one key across lanes: earliest fetch first, then index file name. */
const entryOrder = (a, b) => (a.fetchedAt < b.fetchedAt ? -1 : a.fetchedAt > b.fetchedAt ? 1 : a.indexFile < b.indexFile ? -1 : a.indexFile > b.indexFile ? 1 : 0)

/**
 * `--reuse-from` accepts a store directory or the progress directory that holds one.
 * @param {string} raw
 */
export function resolveReuseStoreDir (raw) {
  const root = path.resolve(String(raw))
  if (fs.existsSync(path.join(root, RESPONSE_STORE_META_FILE))) return root
  const nested = path.join(root, RESPONSE_STORE_DIRECTORY)
  if (fs.existsSync(path.join(nested, RESPONSE_STORE_META_FILE))) return nested
  throw new Error(`--reuse-from: no response store at ${root} (expected ${RESPONSE_STORE_META_FILE} or ${RESPONSE_STORE_DIRECTORY}/${RESPONSE_STORE_META_FILE})`)
}

/**
 * Read-only view of a store directory (a `--reuse-from` source, or the report).
 * @param {string} dir
 * @param {{ notBefore?: number | null }} [opts] entries fetched before this epoch-ms are ignored
 */
export function openResponseStoreReader (dir, { notBefore = null } = {}) {
  const root = path.resolve(String(dir))
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`response store missing: ${root}`)
  const readNew = createIndexReader(root)
  /** @type {Map<string, any>} */
  const byKey = new Map()
  for (const entry of readNew()) {
    if (notBefore != null && Date.parse(entry.fetchedAt) < notBefore) continue
    const known = byKey.get(entry.key)
    if (!known || entryOrder(entry, known) < 0) byKey.set(entry.key, entry)
  }
  return {
    dir: root,
    size: () => byKey.size,
    get: key => byKey.get(key) || null,
    entries: () => [...byKey.values()],
    readBody: sha => readStoredBody(root, sha)
  }
}

/**
 * Every answer of a store directory, all of them per key (R6: the report's offline re-execution
 * serves each request the exact body its row recorded, even when two lanes stored two answers for
 * one key). Read-only.
 * @param {string} dir
 */
export function openResponseStoreArchive (dir) {
  const root = path.resolve(String(dir))
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`response store missing: ${root}`)
  /** @type {Map<string, any[]>} */
  const byKey = new Map()
  for (const entry of createIndexReader(root)()) {
    const list = byKey.get(entry.key)
    if (list) list.push(entry)
    else byKey.set(entry.key, [entry])
  }
  let meta = null
  try { meta = JSON.parse(fs.readFileSync(path.join(root, RESPONSE_STORE_META_FILE), 'utf8')) } catch (_) {}
  return {
    dir: root,
    meta,
    size: () => byKey.size,
    /** @param {string} key */
    entriesFor: key => byKey.get(key) || [],
    readBody: sha => readStoredBody(root, sha)
  }
}

/**
 * Create this run's store (or check a resumed one): its mode, `--reuse-from` and age bound are
 * fixed by the first call and written once to `store.json`, with the reuse age cutoff, so every
 * pass and every lane of the run sees the same answers. A lane coordinator calls this before it
 * forks its workers. Returns the store's metadata.
 * @param {{ dir: string, reuseFrom?: string | null, maxResponseAgeMs?: number | null, now?: () => number }} opts
 */
export function prepareResponseStore ({ dir, reuseFrom = null, maxResponseAgeMs = null, now = Date.now }) {
  const root = path.resolve(String(dir))
  if (maxResponseAgeMs != null && !reuseFrom) throw new Error('--max-response-age needs --reuse-from')
  if (maxResponseAgeMs != null && !(Number.isSafeInteger(maxResponseAgeMs) && maxResponseAgeMs > 0)) throw new Error('--max-response-age must be positive')
  const reuseRoot = reuseFrom ? resolveReuseStoreDir(reuseFrom) : null
  if (reuseRoot && reuseRoot === root) throw new Error("--reuse-from must be another run's response store")
  fs.mkdirSync(path.join(root, 'bodies'), { recursive: true })
  const metaPath = path.join(root, RESPONSE_STORE_META_FILE)
  const requested = {
    version: RESPONSE_STORE_VERSION,
    mode: reuseRoot ? 'pinned' : 'live',
    reuseFrom: reuseRoot,
    maxResponseAgeMs: maxResponseAgeMs ?? null
  }
  let meta = null
  try { meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) } catch (error) {
    if (error?.code !== 'ENOENT') throw new Error(`response store metadata unreadable: ${metaPath}`)
  }
  if (meta) {
    const same = meta.version === requested.version && meta.mode === requested.mode &&
      meta.reuseFrom === requested.reuseFrom && meta.maxResponseAgeMs === requested.maxResponseAgeMs
    if (!same) {
      throw new Error(`response store mode differs from this run's (${meta.mode}${meta.reuseFrom ? ` from ${meta.reuseFrom}` : ''}); ` +
        'resume with the same --reuse-from / --max-response-age, or start a new progress directory')
    }
    return meta
  }
  meta = { ...requested, createdAt: new Date(now()).toISOString(),
    reuseNotBefore: maxResponseAgeMs != null ? new Date(now() - maxResponseAgeMs).toISOString() : null }
  writeFileAtomicSync(metaPath, Buffer.from(`${JSON.stringify(meta, null, 2)}\n`))
  return meta
}

/**
 * Open (or create) this run's store for one writer (`index-<lane>.jsonl`).
 * @param {{
 *   dir: string,
 *   lane?: string,
 *   reuseFrom?: string | null,
 *   maxResponseAgeMs?: number | null,
 *   now?: () => number
 * }} opts
 */
export function openResponseStore ({ dir, lane = 'main', reuseFrom = null, maxResponseAgeMs = null, now = Date.now }) {
  const root = path.resolve(String(dir))
  if (!LANE_PATTERN.test(String(lane))) throw new Error(`response store lane invalid: ${lane}`)
  const meta = prepareResponseStore({ dir: root, reuseFrom, maxResponseAgeMs, now })
  const reuseRoot = meta.reuseFrom
  const reuse = reuseRoot
    ? openResponseStoreReader(reuseRoot, { notBefore: meta.reuseNotBefore ? Date.parse(meta.reuseNotBefore) : null })
    : null

  const readNew = createIndexReader(root)
  /** @type {Map<string, any>} */
  const byKey = new Map()
  const compact = createEntryCompactor()
  const absorb = () => {
    for (const entry of readNew()) {
      const known = byKey.get(entry.key)
      if (!known || entryOrder(entry, known) < 0) byKey.set(entry.key, compact(entry))
    }
  }
  absorb()

  // One writer per index file. Seal a torn last line (a crash mid-append) before appending.
  const indexName = `index-${lane}.jsonl`
  const indexPath = path.join(root, indexName)
  const fd = fs.openSync(indexPath, 'a+')
  const size = fs.fstatSync(fd).size
  if (size > 0) {
    const last = Buffer.alloc(1)
    fs.readSync(fd, last, 0, 1, size - 1)
    if (last[0] !== 0x0a) { fs.writeSync(fd, '\n'); fs.fsyncSync(fd) }
  }
  let closed = false
  const stats = { run: 0, reuse: 0, stored: 0 }

  function append (entry) {
    if (closed) throw new Error('response store closed')
    const line = JSON.stringify(entry) + '\n'
    fs.writeSync(fd, line)
    fs.fsyncSync(fd)
    const known = byKey.get(entry.key)
    const indexed = compact({ ...entry, indexFile: indexName })
    if (!known || entryOrder(indexed, known) < 0) byKey.set(entry.key, indexed)
  }

  /** @param {string} key */
  function runHit (key) {
    const entry = byKey.get(key)
    if (!entry) return null
    const bytes = readStoredBody(root, entry.bodySha256)
    return bytes && bytes.byteLength === entry.byteLength ? { entry, bytes } : null
  }

  return {
    version: RESPONSE_STORE_VERSION,
    dir: root,
    lane,
    mode: meta.mode,
    /** What a trace header records about the store (never its path). */
    describe: () => ({ version: RESPONSE_STORE_VERSION, mode: meta.mode, maxResponseAgeMs: meta.maxResponseAgeMs }),
    stats: () => ({ ...stats, entries: byKey.size }),
    /**
     * @param {string} key
     * @returns {{ entry: any, bytes: Uint8Array, from: 'run' | 'reuse' } | null}
     */
    lookup (key) {
      let hit = runHit(key)
      if (!hit) { absorb(); hit = runHit(key) }
      if (hit) { stats.run++; return { ...hit, from: 'run' } }
      if (!reuse) return null
      const source = reuse.get(key)
      if (!source) return null
      const bytes = reuse.readBody(source.bodySha256)
      if (!bytes || bytes.byteLength !== source.byteLength) return null
      writeBody(root, source.bodySha256, bytes)
      const { indexFile: _indexFile, ...copied } = source
      const entry = { ...copied, origin: 'reuse', lane }
      append(entry)
      stats.reuse++
      return { entry: byKey.get(key), bytes, from: 'reuse' }
    },
    /**
     * Store one served answer (body first, then its index line).
     * @param {{ key: string, method: string, url: string, status: number, headers?: any, finalUrl?: string | null,
     *   bytes: Uint8Array, attempts: number, fetchedAt?: string }} answer
     */
    put ({ key, method, url, status, headers = {}, finalUrl = null, bytes, attempts, fetchedAt = new Date(now()).toISOString() }) {
      const bodySha256 = sha256Hex(bytes)
      const entry = {
        v: RESPONSE_STORE_ENTRY_VERSION, key, method: String(method).toUpperCase(), url: String(url),
        status: Number(status), headers: storedResponseHeaders(headers), finalUrl: finalUrl || null,
        bodySha256, byteLength: bytes.byteLength, fetchedAt, attempts: Number(attempts), origin: 'network', lane
      }
      const issue = responseStoreEntryIssue(entry)
      if (issue) throw new Error(`response_store_${issue}`)
      writeBody(root, bodySha256, bytes)
      append(entry)
      stats.stored++
      return entry
    },
    readBody: sha => readStoredBody(root, sha),
    close () {
      if (closed) return
      closed = true
      try { fs.closeSync(fd) } catch (_) {}
    }
  }
}
