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
 * Only answers are stored: a 2xx whose body the caller's parser accepted, a redirect, and a
 * definitive 4xx the caller judges (404 / 410 "gone", a mirror's 403). Timeouts, 408, 425, 429,
 * 5xx and unparsable bodies are never stored, so a later pass asks again.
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
/**
 * C2 (benchmark egress pool): a request record's `store.from` may also say `torrent-store`: an
 * immutable nyaa `.torrent` this run stored from the cross-run torrent store (the bytes an earlier
 * run was served for that URL, verified against their info hash) instead of the network. Never an
 * index entry's origin (the entry itself is a `network` write of this run).
 */
export const RESPONSE_STORE_RECORD_ORIGINS = Object.freeze([...RESPONSE_STORE_ORIGINS, 'torrent-store'])
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])
const LANE_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/
const SHA256 = /^[a-f0-9]{64}$/

const sha256Hex = bytes => createHash('sha256').update(bytes).digest('hex')
const isIso = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value

/**
 * Statuses that are an answer worth keeping besides a parsed 2xx: redirects, "gone" and every
 * other definitive refusal (4xx but 408 / 425 / 429, which are a host that has not answered yet).
 * A refusal the caller judges (a mirror's 403, a 401) is kept like any answer, so a resumed row,
 * a pinned rerun and the report's re-execution get the same refusal instead of asking again.
 */
export function storableAnswerStatus (status) {
  const code = Number(status)
  return code >= 200 && code < 500 && code !== 408 && code !== 425 && code !== 429
}

/** The text nyaa's search page answers with when its Elasticsearch backend fails (HTTP 400). */
export const NYAA_BACKEND_ERROR_PREFIX = 'Elasticsearch has encountered an error:'

/**
 * Whether a nyaa / sukebei answer is its search BACKEND failing, not nyaa answering the query:
 * a 4xx whose body is nyaa's Elasticsearch error page (`NYAA_BACKEND_ERROR_PREFIX`), for any error
 * but the one that names the query itself (`RequestError(400, ...)` / `TransportError(4xx, ...)`,
 * 429 excepted). Live (speed pass, 2026-10-20): at ~6 nyaa starts/s across the pool, 33 of 450
 * searches got "ConnectionTimeout ... Read timed out" with HTTP 400, and the same URLs were 200 in
 * another run. Such an answer has not been given yet: it is retried, never stored, never served.
 * `url` (optional): another host's answer is never one.
 * @param {{ url?: string | null, status: unknown, bytes: Uint8Array | null | undefined }} answer
 */
export function nyaaBackendErrorAnswer ({ url = null, status, bytes }) {
  const code = Number(status)
  if (!(code >= 400 && code <= 499) || !bytes || !bytes.byteLength) return false
  if (url != null) {
    let host = ''
    try { host = new URL(String(url)).hostname.toLowerCase() } catch (_) {}
    if (host !== 'nyaa.si' && host !== 'sukebei.nyaa.si') return false
  }
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 4096)).toString('utf8').replace(/^﻿/, '').trim()
  if (!head.startsWith(NYAA_BACKEND_ERROR_PREFIX)) return false
  const error = head.slice(NYAA_BACKEND_ERROR_PREFIX.length).trim()
  return !/^(?:RequestError|TransportError)\(\s*4(?!29)\d\d\b/.test(error)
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
  // v74: a stored non-answer (HTTP 410, `unansweredBody`) may have asked nothing: a tracker skipped as an outage, or one whose
  // deadline passed before its first attempt could start.
  if (!Number.isSafeInteger(entry.attempts) || entry.attempts < (entry.status === 410 ? 0 : 1)) return 'entry_attempts_invalid'
  if (entry.scope !== undefined && !RESPONSE_STORE_SCOPE.test(String(entry.scope))) return 'entry_scope_invalid'
  return null
}

/**
 * The row an answer about the present (an existence check, a tracker's seeders) was measured for.
 * Such an answer is stored with its row's scope and served to that row only (`lookup`'s `scope`),
 * in the run that measured it and in a pinned run of it.
 */
export const RESPONSE_STORE_SCOPE = /^[A-Za-z0-9:._-]{1,64}$/

/**
 * One index over a store's entries: per key the latest answer (`entryOrder`), and per (key, scope)
 * the latest answer measured for that row. A scoped lookup reads only its own row's answer; a key
 * no row scoped (an older store, or an answer that is not about the present) keeps its latest.
 */
function createAnswerIndex () {
  /** @type {Map<string, any>} */
  const byKey = new Map()
  /** @type {Map<string, any>} */
  const byScope = new Map()
  /** Keys some row scoped. @type {Set<string>} */
  const scopedKeys = new Set()
  const scopedKey = (key, scope) => `${key}|${scope}`
  return {
    byKey,
    size: () => byKey.size,
    /** @param {string} key @param {any} entry the compact entry (with `scope` when it has one) */
    add (key, entry) {
      const known = byKey.get(key)
      if (!known || entryOrder(entry, known) < 0) byKey.set(key, entry)
      if (entry.scope != null) {
        scopedKeys.add(key)
        const id = scopedKey(key, entry.scope)
        const mine = byScope.get(id)
        if (!mine || entryOrder(entry, mine) < 0) byScope.set(id, entry)
      }
    },
    /** @param {string} key @param {string | null} [scope] */
    get (key, scope = null) {
      const latest = byKey.get(key) || null
      if (scope == null || latest == null) return latest
      const mine = byScope.get(scopedKey(key, scope))
      if (mine) return mine
      // Another row's measurement is never this row's; only a key no row scoped is shared.
      return scopedKeys.has(key) ? null : latest
    },
    entries: () => [...byKey.values()]
  }
}

/**
 * Whether `lookup`'s `askAgain` turns a stored entry into a miss: its status is the one asked
 * again and it was fetched before the retry began.
 * @param {any} entry @param {{ status: number, before: string } | null} askAgain
 */
function askedAgain (entry, askAgain) {
  return askAgain != null && Number(entry?.status) === Number(askAgain.status) && String(entry?.fetchedAt) < String(askAgain.before)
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

/** How much of an index file is read at once: a full run's index is far larger than any one read. */
const INDEX_READ_CHUNK_BYTES = 4 * 1024 * 1024

/**
 * Index lines of every `index-*.jsonl` in `dir`, read incrementally in bounded chunks: only
 * complete lines (ending in a newline) are consumed, and a line that does not parse or validate
 * is skipped. Each entry carries where its line is (`indexFile`, `indexOffset`, `indexLength`), so
 * a reader that keeps only a compact entry can read the full line back when it needs it.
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
      let from = offsets.get(name) || 0
      if (size <= from) continue
      const fd = fs.openSync(file, 'r')
      try {
        let carry = Buffer.alloc(0)
        let carryAt = from
        while (from < size) {
          const chunk = Buffer.alloc(Math.min(INDEX_READ_CHUNK_BYTES, size - from))
          const read = fs.readSync(fd, chunk, 0, chunk.length, from)
          if (read <= 0) break
          from += read
          const data = carry.length ? Buffer.concat([carry, chunk.subarray(0, read)]) : chunk.subarray(0, read)
          let lineStart = 0
          for (let newline = data.indexOf(0x0a); newline >= 0; newline = data.indexOf(0x0a, lineStart)) {
            const line = data.subarray(lineStart, newline).toString('utf8')
            const at = carryAt + lineStart
            lineStart = newline + 1
            if (!line.trim()) continue
            let entry
            try { entry = JSON.parse(line) } catch (_) { continue }
            if (responseStoreEntryIssue(entry) == null) fresh.push({ ...entry, indexFile: name, indexOffset: at, indexLength: newline - (at - carryAt) })
          }
          carry = Buffer.from(data.subarray(lineStart))
          carryAt += lineStart
        }
        // A torn last line (no newline yet) is read again next time, from its start.
        offsets.set(name, carryAt)
      } finally { fs.closeSync(fd) }
    }
    return fresh
  }
}

/** Read one index line back (a compact entry's full record). Null when it is gone or no longer valid. */
function readIndexLine (dir, entry) {
  if (!entry?.indexFile || !Number.isSafeInteger(entry.indexOffset) || !Number.isSafeInteger(entry.indexLength)) return null
  let fd = null
  try {
    fd = fs.openSync(path.join(dir, entry.indexFile), 'r')
    const bytes = Buffer.alloc(entry.indexLength)
    fs.readSync(fd, bytes, 0, bytes.length, entry.indexOffset)
    const full = JSON.parse(bytes.toString('utf8'))
    return responseStoreEntryIssue(full) == null ? full : null
  } catch (_) {
    return null
  } finally {
    if (fd != null) try { fs.closeSync(fd) } catch (_) {}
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
    indexFile: intern(entry.indexFile),
    indexOffset: entry.indexOffset ?? null,
    indexLength: entry.indexLength ?? null,
    ...(entry.scope != null ? { scope: intern(String(entry.scope)) } : {})
  })
}

/**
 * Which of a key's entries is its answer: the latest fetch, then the index file name. With per-key
 * claims (below) two lanes never both ask the network for a key, so a key has one network answer
 * per measurement; a second entry is a fresh re-measurement (a live run re-asks existence and
 * seeders for each row, see `lookup`'s `notBefore`), which replaces the older one.
 */
const entryOrder = (a, b) => (a.fetchedAt > b.fetchedAt ? -1 : a.fetchedAt < b.fetchedAt ? 1 : a.indexFile < b.indexFile ? -1 : a.indexFile > b.indexFile ? 1 : 0)

/** Directory of per-key network claims (one live file per key some process is asking the network for). */
export const RESPONSE_STORE_CLAIMS_DIRECTORY = 'claims'

const processAlive = (pid) => {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  if (pid === process.pid) return true
  try { process.kill(pid, 0); return true } catch (error) { return error?.code === 'EPERM' }
}

/** Host pauses (`Retry-After`) a run carries from one pass to the next: `{ group: epochMs }`. */
export const RESPONSE_STORE_HOST_PAUSES_FILE = 'host-pauses.json'

/** The host pauses an earlier pass of this run recorded (only those still ahead). @param {string} dir */
export function readHostPauses (dir, now = Date.now()) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(path.resolve(String(dir)), RESPONSE_STORE_HOST_PAUSES_FILE), 'utf8'))
    return Object.fromEntries(Object.entries(raw || {}).filter(([group, until]) =>
      typeof group === 'string' && Number.isFinite(until) && until > now))
  } catch (_) { return {} }
}

/** Record one host pause for the run's later passes (one writer: the coordinator or the single probe process). */
export function writeHostPause (dir, group, until) {
  const root = path.resolve(String(dir))
  const pauses = { ...readHostPauses(root), [group]: until }
  try { writeFileAtomicSync(path.join(root, RESPONSE_STORE_HOST_PAUSES_FILE), Buffer.from(`${JSON.stringify(pauses)}\n`)) } catch (_) {}
}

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
  // Compact entries (what serving needs): a pinned full-library run reuses ~1.5 M answers per
  // process; the full index line is read back only when an answer is copied into the run's store.
  const compact = createEntryCompactor()
  const index = createAnswerIndex()
  for (const entry of readNew()) {
    if (notBefore != null && Date.parse(entry.fetchedAt) < notBefore) continue
    index.add(entry.key, compact(entry))
  }
  return {
    dir: root,
    size: index.size,
    /** A key's answer; with `scope`, the answer measured for that row (see `createAnswerIndex`). */
    get: (key, scope = null) => index.get(key, scope),
    /** The full index record of a (compact) entry, read back from its line. */
    full: entry => readIndexLine(root, entry),
    entries: index.entries,
    readBody: sha => readStoredBody(root, sha)
  }
}

/**
 * Every answer of a store directory, all of them per key (R6: the report's offline re-execution
 * serves each request the exact body its row recorded, even when two lanes stored two answers for
 * one key). Read-only. Entries are compact; `keys` (a Set) limits it to the answers some rows can
 * ask for (the re-execution's replay plans), so a lane process holds only its rows' answers.
 * @param {string} dir
 * @param {{ keys?: Set<string> | null }} [opts]
 */
export function openResponseStoreArchive (dir, { keys = null } = {}) {
  const root = path.resolve(String(dir))
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`response store missing: ${root}`)
  const compact = createEntryCompactor()
  /** @type {Map<string, any[]>} */
  const byKey = new Map()
  for (const entry of createIndexReader(root)()) {
    if (keys && !keys.has(entry.key)) continue
    const list = byKey.get(entry.key)
    const kept = compact(entry)
    if (list) list.push(kept)
    else byKey.set(entry.key, [kept])
  }
  let meta = null
  try { meta = JSON.parse(fs.readFileSync(path.join(root, RESPONSE_STORE_META_FILE), 'utf8')) } catch (_) {}
  return {
    dir: root,
    meta,
    size: () => byKey.size,
    /** @param {string} key */
    entriesFor: key => byKey.get(key) || [],
    /** The full index record of a (compact) entry, read back from its line. */
    fullEntry: entry => readIndexLine(root, entry),
    readBody: sha => readStoredBody(root, sha)
  }
}

/**
 * Create this run's store (or check a resumed one): its mode, `--reuse-from` and age bound are
 * fixed by the first call and written once to `store.json`, with the reuse age cutoff, so every
 * pass and every lane of the run sees the same answers. A lane coordinator calls this before it
 * forks its workers. Returns the store's metadata. `runtimeClock` (pinned mode): the source
 * run's clock the run replays, recorded once; a resume on another clock is refused.
 * @param {{ dir: string, reuseFrom?: string | null, maxResponseAgeMs?: number | null, runtimeClock?: any, now?: () => number }} opts
 */
export function prepareResponseStore ({ dir, reuseFrom = null, maxResponseAgeMs = null, runtimeClock = null, now = Date.now }) {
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
    if (runtimeClock != null && JSON.stringify(meta.runtimeClock ?? null) !== JSON.stringify(runtimeClock)) {
      throw new Error('response store runtime clock differs from this run: a pinned run resumes only on the clock it started with')
    }
    return meta
  }
  meta = { ...requested, createdAt: new Date(now()).toISOString(),
    reuseNotBefore: maxResponseAgeMs != null ? new Date(now() - maxResponseAgeMs).toISOString() : null,
    // Pinned mode replays the source run's strict runtime clock too (ranking freshness, airing
    // date): identical answers on another day must still score identically.
    ...(reuseRoot && runtimeClock != null ? { runtimeClock } : {}) }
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
 *   runtimeClock?: any,
 *   now?: () => number
 * }} opts
 */
export function openResponseStore ({ dir, lane = 'main', reuseFrom = null, maxResponseAgeMs = null, runtimeClock = null, now = Date.now }) {
  const root = path.resolve(String(dir))
  if (!LANE_PATTERN.test(String(lane))) throw new Error(`response store lane invalid: ${lane}`)
  const meta = prepareResponseStore({ dir: root, reuseFrom, maxResponseAgeMs, runtimeClock, now })
  const reuseRoot = meta.reuseFrom
  const reuse = reuseRoot
    ? openResponseStoreReader(reuseRoot, { notBefore: meta.reuseNotBefore ? Date.parse(meta.reuseNotBefore) : null })
    : null

  const readNew = createIndexReader(root)
  const index = createAnswerIndex()
  const byKey = index.byKey
  const compact = createEntryCompactor()
  const absorb = () => {
    for (const entry of readNew()) index.add(entry.key, compact(entry))
  }
  absorb()
  const claimsDir = path.join(root, RESPONSE_STORE_CLAIMS_DIRECTORY)
  /** Claims this writer holds. @type {Set<string>} */
  const heldClaims = new Set()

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
    index.add(entry.key, compact({ ...entry, indexFile: indexName }))
  }

  const claimPath = key => path.join(claimsDir, key)
  /** The holder of a key's claim: { pid, lane } or null when there is none (or it is unreadable). */
  const readClaim = (key) => {
    try { return JSON.parse(fs.readFileSync(claimPath(key), 'utf8')) } catch (error) {
      return error?.code === 'ENOENT' ? null : { pid: null, lane: null, unreadable: true }
    }
  }
  /**
   * Take the run-wide claim on asking the network for `key` (a file created exclusively). One
   * claim per key across every lane and process of the run: a lane that misses a key another lane
   * is already asking waits for that lane's answer instead of asking too, so a key has exactly one
   * network answer and every lane, pass and reader serves that one. A claim whose holder died is
   * taken over. Returns true when this writer now holds it.
   * @param {string} key
   */
  function tryClaim (key) {
    if (!SHA256.test(String(key))) throw new Error('response_store_claim_key_invalid')
    if (heldClaims.has(key)) return true
    fs.mkdirSync(claimsDir, { recursive: true })
    for (let round = 0; round < 3; round++) {
      let fd = null
      try {
        fd = fs.openSync(claimPath(key), 'wx')
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error
        const holder = readClaim(key)
        if (holder == null) continue
        // A torn claim (its holder died between create and write) or a dead holder: take it over.
        if (holder.unreadable || !processAlive(Number(holder.pid))) {
          try { fs.unlinkSync(claimPath(key)) } catch (_) {}
          continue
        }
        return false
      }
      try {
        fs.writeSync(fd, JSON.stringify({ pid: process.pid, lane, at: new Date(now()).toISOString() }))
      } finally { fs.closeSync(fd) }
      heldClaims.add(key)
      return true
    }
    return false
  }
  /** @param {string} key */
  function releaseClaim (key) {
    if (!heldClaims.delete(key)) return
    try { fs.unlinkSync(claimPath(key)) } catch (_) {}
  }
  /** Whether some live writer (this one included) holds the claim on `key`. @param {string} key */
  function claimHeld (key) {
    if (heldClaims.has(key)) return true
    const holder = readClaim(key)
    return holder != null && !holder.unreadable && processAlive(Number(holder.pid))
  }

  /** @param {string} key @param {string | null} notBefore @param {string | null} scope @param {{ status: number, before: string } | null} askAgain */
  function runHit (key, notBefore = null, scope = null, askAgain = null) {
    const entry = index.get(key, scope)
    if (!entry || (notBefore != null && entry.fetchedAt < notBefore)) return null
    if (askedAgain(entry, askAgain)) return null
    const bytes = readStoredBody(root, entry.bodySha256)
    if (!bytes || bytes.byteLength !== entry.byteLength) return null
    // An older store may hold a nyaa backend failure kept as an answer: never served (asked again).
    return nyaaBackendErrorAnswer({ status: entry.status, bytes }) ? null : { entry, bytes }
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
     * `notBefore` (ISO time, live mode): the answer must have been fetched at or after it, else
     * it is a miss and the network is asked again. A live run passes it for answers that state
     * what is true now (a nyaa view's existence, a tracker's seeders),
     * so a row decided on a later pass or day never reads an earlier pass's measurement. Pinned
     * mode never passes it: its answers are frozen by design (R7).
     * `scope` (both modes): the row an answer about the present is for. Only that row's own
     * measurement is served (in a pinned run, the source run's measurement for that row), never
     * another row's, so two rows that ask one tracker or one view each replay what they saw.
     * `askAgain` (both modes): an answer with this status fetched before `before` is a miss, so
     * the network is asked again. The end-of-run transient retry passes it for a stored non-answer
     * (a magnet swarm's recorded silence) of the row it retries, never for a definitive answer.
     * @param {string} key @param {{ notBefore?: string | null, scope?: string | null, askAgain?: { status: number, before: string } | null }} [opts]
     * @returns {{ entry: any, bytes: Uint8Array, from: 'run' | 'reuse' } | null}
     */
    lookup (key, { notBefore = null, scope = null, askAgain = null } = {}) {
      let hit = runHit(key, notBefore, scope, askAgain)
      if (!hit) { absorb(); hit = runHit(key, notBefore, scope, askAgain) }
      if (hit) { stats.run++; return { ...hit, from: 'run' } }
      if (!reuse || notBefore != null) return null
      const source = reuse.get(key, scope)
      if (!source || askedAgain(source, askAgain)) return null
      const bytes = reuse.readBody(source.bodySha256)
      if (!bytes || bytes.byteLength !== source.byteLength) return null
      if (nyaaBackendErrorAnswer({ status: source.status, bytes })) return null
      const full = reuse.full(source)
      if (!full || full.bodySha256 !== source.bodySha256) return null
      writeBody(root, source.bodySha256, bytes)
      const entry = { ...full, origin: 'reuse', lane }
      append(entry)
      stats.reuse++
      return { entry: index.get(key, scope), bytes, from: 'reuse' }
    },
    /**
     * Store one served answer (body first, then its index line).
     * @param {{ key: string, method: string, url: string, status: number, headers?: any, finalUrl?: string | null,
     *   bytes: Uint8Array, attempts: number, fetchedAt?: string }} answer
     */
    put ({ key, method, url, status, headers = {}, finalUrl = null, bytes, attempts, fetchedAt = new Date(now()).toISOString(), scope = null }) {
      const bodySha256 = sha256Hex(bytes)
      const entry = {
        v: RESPONSE_STORE_ENTRY_VERSION, key, method: String(method).toUpperCase(), url: String(url),
        status: Number(status), headers: storedResponseHeaders(headers), finalUrl: finalUrl || null,
        bodySha256, byteLength: bytes.byteLength, fetchedAt, attempts: Number(attempts), origin: 'network', lane,
        ...(scope != null ? { scope: String(scope) } : {})
      }
      const issue = responseStoreEntryIssue(entry)
      if (issue) throw new Error(`response_store_${issue}`)
      // A nyaa search backend failure is not an answer (the transport retries it): never kept.
      if (nyaaBackendErrorAnswer({ url, status, bytes })) throw new Error('response_store_entry_backend_error')
      writeBody(root, bodySha256, bytes)
      append(entry)
      stats.stored++
      return entry
    },
    /**
     * The claim protocol (see `tryClaim`): `claim(key)` true = ask the network, then `put` (or
     * not) and `releaseClaim(key)`; false = another live writer is asking: poll `lookup(key)`
     * and `claimHeld(key)` until its answer is indexed or its claim is gone.
     */
    claim: tryClaim,
    releaseClaim,
    claimHeld,
    readBody: sha => readStoredBody(root, sha),
    close () {
      if (closed) return
      closed = true
      for (const key of [...heldClaims]) releaseClaim(key)
      try { fs.closeSync(fd) } catch (_) {}
    }
  }
}
