/*
 * Benchmark-only egress pool over Decodo datacenter fixed IPs (SPEC-CONCURRENCY.md C2).
 *
 * The strict benchmark reaches nyaa.si, sukebei.nyaa.si and feed.animetosho.net through K
 * fixed egress IPs (`dc.decodo.com` ports first..first+K-1; each port 10001-10100 is one
 * fixed IP, port 10000 rotates per request and is never used). Each egress carries the
 * laptop's own politeness per host, so K egresses give K times the polite rate and no
 * single IP is asked for more than the laptop asks for today. Nothing else is proxied: any
 * other host gets a `{ routed: false }` answer and the caller keeps its direct path.
 *
 * The Electron app and the default cascade never import this file. It is opt-in for the
 * benchmark (`--egress-pool decodo-dc --egress-size K`) once it is wired in.
 *
 * Secrets. The credentials file (gitignored) is read once into a closure. The username,
 * password, proxy token, proxy URL and every egress IP address never leave it: egresses are
 * named only by label (`dc-10003`), every error that leaves the pool is rebuilt from
 * redacted parts (no `cause` chain, no raw undici message), `summary()`/`toJSON()` are
 * checked by `assertRedacted`, and `redact()` is exported for callers that store traces.
 *
 * Per egress, per operator there is one politeness lane (`HostPolicy.lane`):
 * - nyaa.si and sukebei.nyaa.si are one operator and share ONE lane per egress: at most 2 in
 *   flight and 600 ms between request starts across both hosts, exactly the serial ladder pacing
 *   of `cascadeSearch.js` (SERIAL_REQUEST_GAP_MS 600, `runPooled(specs, 2, runOne, gap)` and
 *   `runPacedExtendedHosts`) and the run pacer's `nyaa` group.
 * - feed.animetosho.net: at most 3 in flight, token bucket of 3 that refills one token per
 *   1000 ms. Today's code has NO explicit Anime Tosho pacing: each show sends its Torznab,
 *   eid and aid routes at once (`cascadeSearch.js` ~l.1125-1135, 3 parallel requests, then
 *   at most two title-route requests serially, l.1038-1053) and the transport retries JSON
 *   routes at 400/800 ms (`electron_http_fetchText_v1`). Serial benchmark runs therefore send
 *   a burst of up to 3 and average ~0.3 req/s. The measured limit (perf REPORT 2026-10-19
 *   §10-11) is a burst bucket that refills at ~1 req/s (4 req/s sustained gave 47.5% 429,
 *   1 req/s 486/498 ok). A bucket of 3 refilling at 1/s keeps today's 3-route burst intact
 *   and holds each IP at or under the measured clean sustained rate.
 *
 * Backoff. A 429/5xx answer backs off that egress's lane for that host; a proxy-level
 * failure backs off the whole egress. The wait is max(Retry-After, exponential with
 * deterministic jitter), capped at 60 s. Jitter is derived from sha256(request key, level),
 * never Math.random, so the same request sequence waits the same.
 *
 * Retirement. `retireAfter` consecutive proxy-level failures on one egress (connect, tunnel
 * or reset before any HTTP answer; an origin answer of any status resets the count) retire
 * it for the run. Only https URLs are routed, so every HTTP status the pool sees comes from
 * the origin through the tunnel, never from the proxy. `bindingFor(showId)` is a pure
 * function of the show id and the set of retired ports.
 *
 * Starts. A caller that paces attempts itself (the strict transport's run pacer) passes
 * `onStart`, called when the wire attempt actually begins (after the lane granted it), so its
 * own start gap counts from the real send, not from when it handed the request to the pool.
 *
 * Size. `maxResponseBytes` (pool-wide, and per request: the smaller wins) bounds both the wire
 * body and the decoded body (`maxOutputLength` on every decompressor), so a compressed body can
 * never expand past it in memory; either is a final EGRESS_RESPONSE_TOO_LARGE, never retried.
 *
 * Traffic. A meter counts wire bytes (request line and headers, response status line and
 * headers, raw body bytes as received, still compressed) per egress and per host. TLS and
 * CONNECT overhead are not visible here, so the meter under-counts the provider's figure by
 * a few percent. When the run total reaches the cap (default 300 MB, decimal), new requests
 * reject with `EGRESS_TRAFFIC_CAP` (the caller defers the row; the run is resumable). A
 * response already in flight finishes, bounded by `maxResponseBytes`.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import util from 'node:util'
import zlib from 'node:zlib'

export const EGRESS_POOL_VERSION = 'egress-pool-v1'
export const EGRESS_POOL_KIND = 'decodo-dc'
export const DEFAULT_EGRESS_SIZE = 10
export const DEFAULT_TRAFFIC_CAP_BYTES = 300 * 1000 * 1000
export const DEFAULT_RETIRE_AFTER = 5
export const DEFAULT_MAX_ATTEMPTS = 4
export const DEFAULT_ATTEMPT_TIMEOUT_MS = 30000
export const DEFAULT_MAX_RESPONSE_BYTES = 16 * 1024 * 1024
export const BACKOFF_CAP_MS = 60000
export const THROTTLE_BACKOFF_BASE_MS = 1000
export const PROXY_BACKOFF_BASE_MS = 2000

/** Typed error codes. `EGRESS_TRAFFIC_CAP` means "defer this row", never "the row failed". */
export const EGRESS_TRAFFIC_CAP = 'EGRESS_TRAFFIC_CAP'
export const EGRESS_POOL_EXHAUSTED = 'EGRESS_POOL_EXHAUSTED'
export const EGRESS_RETIRED = 'EGRESS_RETIRED'
export const EGRESS_REQUEST_FAILED = 'EGRESS_REQUEST_FAILED'
export const EGRESS_TIMEOUT = 'EGRESS_TIMEOUT'
export const EGRESS_ABORTED = 'EGRESS_ABORTED'
export const EGRESS_RESPONSE_TOO_LARGE = 'EGRESS_RESPONSE_TOO_LARGE'
export const EGRESS_BAD_REQUEST = 'EGRESS_BAD_REQUEST'
export const EGRESS_CREDENTIALS_INVALID = 'EGRESS_CREDENTIALS_INVALID'
export const EGRESS_SECRET_LEAK = 'EGRESS_SECRET_LEAK'

/**
 * Politeness per egress, per host. `maxInFlight` caps concurrent requests, `minStartGapMs`
 * spaces request starts, `bucket` (optional) is a token bucket of `capacity` tokens that
 * refills one token every `refillMs`.
 * `lane` names the per-egress lane (one per operator: nyaa.si and sukebei.nyaa.si share `nyaa`).
 * @typedef {{ host: string, lane?: string, maxInFlight: number, minStartGapMs: number, bucket: null | { capacity: number, refillMs: number } }} HostPolicy
 */
/** @type {Readonly<Record<string, HostPolicy>>} */
export const HOST_POLICIES = Object.freeze({
  'nyaa.si': Object.freeze({ host: 'nyaa.si', lane: 'nyaa', maxInFlight: 2, minStartGapMs: 600, bucket: null }),
  'sukebei.nyaa.si': Object.freeze({ host: 'sukebei.nyaa.si', lane: 'nyaa', maxInFlight: 2, minStartGapMs: 600, bucket: null }),
  'feed.animetosho.net': Object.freeze({
    host: 'feed.animetosho.net', lane: 'feed.animetosho.net', maxInFlight: 3, minStartGapMs: 0, bucket: Object.freeze({ capacity: 3, refillMs: 1000 })
  })
})
/** Diagnostic hosts, routed only with `diagnosticHosts` (the live IP check). */
export const DIAGNOSTIC_HOST_POLICIES = Object.freeze({
  'ip.decodo.com': Object.freeze({ host: 'ip.decodo.com', maxInFlight: 1, minStartGapMs: 1000, bucket: null })
})

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const MAIN_REPO_CREDENTIALS = 'D:/Projekty/Shiru/.local/decodo/credentials-dc.json'

/** Error whose message, fields and JSON are built only from redacted parts. */
export class EgressPoolError extends Error {
  /**
   * @param {string} code
   * @param {string} message already redacted
   * @param {{ egress?: string, host?: string, causeCode?: string, retryAfterMs?: number }} [details]
   */
  constructor (code, message, details = {}) {
    super(`${code}: ${message}`)
    this.name = 'EgressPoolError'
    this.code = code
    if (details.egress) this.egress = details.egress
    if (details.host) this.host = details.host
    if (details.causeCode) this.causeCode = details.causeCode
    if (Number.isFinite(details.retryAfterMs)) this.retryAfterMs = details.retryAfterMs
  }

  toJSON () {
    const out = { name: this.name, code: this.code, message: this.message }
    for (const key of ['egress', 'host', 'causeCode', 'retryAfterMs']) if (this[key] != null) out[key] = this[key]
    return out
  }
}

/** @param {unknown} error @returns {boolean} */
export function isTrafficCapError (error) {
  return error?.code === EGRESS_TRAFFIC_CAP
}

// ---------------------------------------------------------------- redaction

// An address may end a sentence or a file name ("... 198.51.100.7." / "198.51.100.7.html"): only a
// digit, or a dot followed by a digit (a longer dotted number), rules a match out on either side.
const IPV4 = /(?<!\d)(?<!\d\.)(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?!\d)(?!\.\d)/g
const IPV6 = /(?<![0-9a-z:.])(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){7}|(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?)(?![0-9a-z:])/gi

/**
 * Build a redactor for one credential set. It removes the username, password, Basic token,
 * proxy host and proxy URLs, and every IPv4/IPv6 literal (egress addresses).
 * @param {{ host?: string, username?: string, password?: string }} credentials
 */
export function createRedactor (credentials = {}) {
  const secrets = new Set()
  const add = (value) => {
    const text = String(value ?? '')
    if (text.length < 3) return
    secrets.add(text)
    secrets.add(encodeURIComponent(text))
  }
  const { host, username, password } = credentials
  add(username)
  add(password)
  if (username != null && password != null) {
    add(`${username}:${password}`)
    add(Buffer.from(`${username}:${password}`).toString('base64'))
  }
  add(host)
  const ordered = [...secrets].sort((a, b) => b.length - a.length)
  /** @param {unknown} value @returns {string} */
  function redact (value) {
    let text = String(value ?? '')
    for (const secret of ordered) text = text.split(secret).join('[redacted]')
    return text.replace(IPV4, '[ip]').replace(IPV6, '[ip]')
  }
  /** True when `text` holds no secret and no IP literal. */
  function isClean (value) {
    const text = String(value ?? '')
    IPV4.lastIndex = 0
    IPV6.lastIndex = 0
    return !ordered.some((secret) => text.includes(secret)) && !IPV4.test(text) && !IPV6.test(text)
  }
  /** Throw (without echoing the text) when `text` leaks a secret or an IP literal. */
  function assertRedacted (value, where = 'output') {
    if (!isClean(value)) throw new EgressPoolError(EGRESS_SECRET_LEAK, `${where} would expose a credential or an egress address`)
    return value
  }
  /** True when `text` holds a credential or the proxy host (never an IP check). */
  function holdsSecret (value) {
    const text = String(value ?? '')
    return ordered.some((secret) => text.includes(secret))
  }
  return { redact, isClean, assertRedacted, holdsSecret }
}

/**
 * Fix pass 2 (F2): an IP address in its one canonical spelling (IPv4 octets without leading zeros,
 * IPv6 as the URL parser writes it), or null when `text` is not an address.
 * @param {unknown} text
 */
export function canonicalAddress (text) {
  const value = String(text ?? '').trim()
  const kind = net.isIP(value)
  if (kind === 4) return value.split('.').map(Number).join('.')
  if (kind === 6) {
    try { return new URL(`http://[${value}]/`).hostname.slice(1, -1).toLowerCase() } catch { return null }
  }
  return null
}

/**
 * Every address token in `text` (IPv4 and IPv6 literals, on the redactor's token boundaries), canonical.
 * @param {unknown} value @returns {Set<string>}
 */
export function addressTokens (value) {
  const text = String(value ?? '')
  const out = new Set()
  IPV4.lastIndex = 0
  for (const match of text.matchAll(IPV4)) out.add(match[0].split('.').map(Number).join('.'))
  IPV6.lastIndex = 0
  for (const match of text.matchAll(IPV6)) {
    const canonical = canonicalAddress(match[0])
    if (canonical) out.add(canonical)
  }
  return out
}

/** Marks the pool's own exit-address lookup (`learnExitAddresses`): it alone may use the diagnostic host unasked. */
const EXIT_LOOKUP = Symbol('egressExitAddressLookup')
/** The diagnostic URL an egress's exit address is learned from (one request per egress at pool start). */
export const EXIT_ADDRESS_LOOKUP_URL = 'https://ip.decodo.com/json'
/** How often one egress's exit-address lookup is tried before its answers keep the strict check. */
export const EXIT_ADDRESS_LOOKUP_TRIES = 3
/** The pause between two tries of one egress's exit-address lookup. */
export const EXIT_ADDRESS_LOOKUP_RETRY_MS = 1000

/**
 * The exit addresses an ip.decodo.com answer names: every string value of its JSON that is a usable
 * address (not the unspecified one). Never logged.
 * @param {Uint8Array | string} body @returns {Set<string>}
 */
export function exitAddressesOfLookup (body) {
  const out = new Set()
  let parsed
  try { parsed = JSON.parse(Buffer.from(body || []).toString('utf8')) } catch { return out }
  const walk = (value, depth) => {
    if (depth > 8 || value == null) return
    if (typeof value === 'string') {
      const canonical = canonicalAddress(value)
      if (canonical && canonical !== '0.0.0.0' && canonical !== '::') out.add(canonical)
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1)
    } else if (typeof value === 'object') {
      for (const item of Object.values(value)) walk(item, depth + 1)
    }
  }
  walk(parsed, 0)
  return out
}

/** Only the short error code of a low-level error survives (`ECONNREFUSED`, `UND_ERR_...`). */
function safeCauseCode (error) {
  for (const candidate of [error?.code, error?.cause?.code, error?.name]) {
    const code = String(candidate || '')
    if (/^[A-Za-z_][A-Za-z0-9_]{1,40}$/.test(code)) return code
  }
  return 'unknown'
}

// ---------------------------------------------------------------- credentials

/** Resolve the credentials path: explicit, env, repo-relative, then the main checkout. */
export function defaultCredentialsPath () {
  const candidates = [
    process.env.SHIRU_DECODO_DC_CREDENTIALS,
    path.resolve(SCRIPT_DIR, '../decodo/credentials-dc.json'),
    MAIN_REPO_CREDENTIALS
  ].filter(Boolean)
  return candidates.find((candidate) => fs.existsSync(candidate)) || candidates[candidates.length - 1]
}

/**
 * Read and validate the credentials file. Every failure is a generic typed error: the
 * file's content (or a JSON parser's excerpt of it) never reaches a message.
 * @param {string} credentialsPath
 */
function loadCredentials (credentialsPath) {
  let parsed
  try {
    parsed = JSON.parse(fs.readFileSync(credentialsPath, 'utf8'))
  } catch {
    throw new EgressPoolError(EGRESS_CREDENTIALS_INVALID, 'the credentials file is missing or is not valid JSON')
  }
  return validateCredentials(parsed)
}

function validateCredentials (value) {
  const ok = value && typeof value === 'object' &&
    typeof value.host === 'string' && value.host &&
    typeof value.username === 'string' && value.username &&
    typeof value.password === 'string' && value.password &&
    Number.isSafeInteger(value.stickyPorts?.first) && Number.isSafeInteger(value.stickyPorts?.last) &&
    value.stickyPorts.first <= value.stickyPorts.last
  if (!ok) throw new EgressPoolError(EGRESS_CREDENTIALS_INVALID, 'the credentials need host, username, password and stickyPorts{first,last}')
  return Object.freeze({
    host: value.host,
    username: value.username,
    password: value.password,
    rotatingPort: Number.isSafeInteger(value.rotatingPort) ? value.rotatingPort : null,
    stickyPorts: Object.freeze({ first: value.stickyPorts.first, last: value.stickyPorts.last })
  })
}

/**
 * The fixed-IP port range of a credential set, without any secret (S3: the port-block allocator needs
 * it before a pool is opened). Tests pass `credentials` (fake values).
 * @param {{ credentialsPath?: string, credentials?: object }} [opts]
 * @returns {{ first: number, last: number, rotatingPort: number | null }}
 */
export function egressPortRange ({ credentialsPath, credentials } = {}) {
  const checked = credentials ? validateCredentials(credentials) : loadCredentials(credentialsPath || defaultCredentialsPath())
  return Object.freeze({ first: checked.stickyPorts.first, last: checked.stickyPorts.last, rotatingPort: checked.rotatingPort })
}

// ---------------------------------------------------------------- pure helpers

/**
 * The politeness policy of a URL's host, or null when the pool does not route it.
 * @param {string} hostname
 * @param {{ diagnosticHosts?: string[] }} [opts]
 * @returns {HostPolicy | null}
 */
export function routeFor (hostname, { diagnosticHosts = [] } = {}) {
  const host = String(hostname || '').toLowerCase()
  if (Object.hasOwn(HOST_POLICIES, host)) return HOST_POLICIES[host]
  if (diagnosticHosts.includes(host) && Object.hasOwn(DIAGNOSTIC_HOST_POLICIES, host)) return DIAGNOSTIC_HOST_POLICIES[host]
  return null
}

/** Deterministic jitter fraction in [0, 1) from the request key and the backoff level. */
export function jitterFraction (key, level) {
  const digest = crypto.createHash('sha256').update(`${key}\u0000${level}`).digest()
  return digest.readUInt32BE(0) / 0x100000000
}

/**
 * Backoff for one failure: exponential in `level` (1 = first failure) with "equal jitter"
 * (half fixed, half from `jitterFraction`), at least Retry-After, capped at `capMs`.
 * @param {{ key: string, level: number, baseMs: number, retryAfterMs?: number | null, capMs?: number }} opts
 */
export function backoffDelayMs ({ key, level, baseMs, retryAfterMs = null, capMs = BACKOFF_CAP_MS }) {
  const exponent = Math.min(Math.max(1, level), 30) - 1
  const expo = Math.min(capMs, baseMs * 2 ** exponent)
  const jittered = Math.round(expo / 2 + (expo / 2) * jitterFraction(key, level))
  const floor = Number.isFinite(retryAfterMs) && retryAfterMs > 0 ? retryAfterMs : 0
  return Math.min(capMs, Math.max(jittered, floor))
}

/**
 * Parse a Retry-After header (delta seconds or an HTTP date) into milliseconds.
 * @param {unknown} value
 * @param {number} nowMs
 * @returns {number | null}
 */
export function parseRetryAfterMs (value, nowMs) {
  const text = String(Array.isArray(value) ? value[0] : value ?? '').trim()
  if (!text) return null
  if (/^\d+$/.test(text)) return Number(text) * 1000
  const at = Date.parse(text)
  if (!Number.isFinite(at)) return null
  return Math.max(0, at - nowMs)
}

/**
 * Pure show-to-egress rule. A show's home egress is `ports[showId mod K]`. While it is live
 * the show stays there; when it is retired the show moves to `live[showId mod live.length]`,
 * so retiring one egress moves only its own shows and the move depends on nothing but the
 * show id and the retired set.
 * @param {number} showId
 * @param {number[]} ports all ports in order
 * @param {ReadonlySet<number>} retired
 * @returns {number} port
 */
export function bindPort (showId, ports, retired) {
  const id = Number(showId)
  if (!Number.isSafeInteger(id) || id < 0) throw new EgressPoolError(EGRESS_BAD_REQUEST, 'showId must be a non-negative integer')
  const home = ports[id % ports.length]
  if (!retired.has(home)) return home
  const live = ports.filter((port) => !retired.has(port))
  if (!live.length) throw new EgressPoolError(EGRESS_POOL_EXHAUSTED, 'every egress is retired')
  return live[id % live.length]
}

/** @param {number} port */
export const egressLabel = (port) => `dc-${port}`

function headerBytes (headers) {
  let bytes = 0
  for (const [name, value] of Object.entries(headers || {})) {
    for (const item of Array.isArray(value) ? value : [value]) bytes += Buffer.byteLength(`${name}: ${item}\r\n`)
  }
  return bytes + 2
}

/**
 * Decode a body, never past `maxOutputLength` bytes (a body that would expand further throws a
 * RangeError, `ERR_BUFFER_TOO_LARGE`: the caller's response_too_large).
 * @param {Buffer} raw @param {unknown} encoding @param {number} maxOutputLength
 */
export function decodeBody (raw, encoding, maxOutputLength) {
  const kind = String(encoding || '').trim().toLowerCase()
  if (!kind || kind === 'identity') return raw
  const options = { maxOutputLength: Math.max(1, Math.floor(maxOutputLength)) }
  if (kind === 'gzip' || kind === 'x-gzip') return zlib.gunzipSync(raw, options)
  if (kind === 'deflate') return zlib.inflateSync(raw, options)
  if (kind === 'br') return zlib.brotliDecompressSync(raw, options)
  throw new Error(`unsupported content-encoding ${kind.slice(0, 20)}`)
}

/** Whether an error is a decompressor's output limit (the decoded body would be too large). */
function outputTooLarge (error) {
  return error?.code === 'ERR_BUFFER_TOO_LARGE' || (error instanceof RangeError && /too large|maxOutputLength|buffer/i.test(String(error?.message)))
}

/** Real clock. Tests pass a virtual one with the same three methods. */
const systemClock = Object.freeze({
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle)
})

// ---------------------------------------------------------------- traffic meter

/**
 * Wire-byte meter with a hard run cap. `usedBytes` is what earlier passes of the same run already
 * carried (a resumed run keeps one cap across its passes).
 * @param {{ capBytes?: number, usedBytes?: number }} [opts]
 */
export function createTrafficMeter ({ capBytes = DEFAULT_TRAFFIC_CAP_BYTES, usedBytes = 0 } = {}) {
  if (!Number.isSafeInteger(capBytes) || capBytes <= 0) throw new EgressPoolError(EGRESS_BAD_REQUEST, 'capBytes must be a positive integer')
  if (!Number.isSafeInteger(usedBytes) || usedBytes < 0) throw new EgressPoolError(EGRESS_BAD_REQUEST, 'usedBytes must be a non-negative integer')
  const earlierBytes = usedBytes
  let totalBytes = usedBytes
  let capRejections = 0
  const byEgress = new Map()
  const byHost = new Map()
  const bucket = (map, key) => {
    let row = map.get(key)
    if (!row) map.set(key, row = { requests: 0, requestBytes: 0, responseHeaderBytes: 0, bodyWireBytes: 0, decodedBytes: 0 })
    return row
  }
  return {
    get capBytes () { return capBytes },
    get totalBytes () { return totalBytes },
    get capReached () { return totalBytes >= capBytes },
    /** Admission check: reject new work once the cap is reached. */
    assertOpen (context = {}) {
      if (totalBytes < capBytes) return
      capRejections++
      throw new EgressPoolError(EGRESS_TRAFFIC_CAP, `run traffic cap of ${capBytes} bytes reached; defer the row`, context)
    },
    /**
     * @param {string} egress label
     * @param {string} host
     * @param {'requests' | 'requestBytes' | 'responseHeaderBytes' | 'bodyWireBytes' | 'decodedBytes'} field
     * @param {number} amount
     */
    add (egress, host, field, amount) {
      bucket(byEgress, egress)[field] += amount
      bucket(byHost, host)[field] += amount
      if (field === 'requestBytes' || field === 'responseHeaderBytes' || field === 'bodyWireBytes') totalBytes += amount
    },
    summary () {
      const rows = (map) => Object.fromEntries([...map.keys()].sort().map((key) => {
        const row = map.get(key)
        return [key, { ...row, wireBytes: row.requestBytes + row.responseHeaderBytes + row.bodyWireBytes }]
      }))
      return { capBytes, earlierPassesWireBytes: earlierBytes, thisPassWireBytes: totalBytes - earlierBytes, totalWireBytes: totalBytes,
        capReached: totalBytes >= capBytes, capRejections, byEgress: rows(byEgress), byHost: rows(byHost) }
    }
  }
}

// ---------------------------------------------------------------- politeness lane

/**
 * One egress's queue for one host: FIFO, at most `maxInFlight`, starts spaced by
 * `minStartGapMs`, an optional token bucket, and a `blockedUntil` set by backoff (its own
 * and the egress-wide one).
 */
function createLane ({ policy, clock, egressState, meter, label }) {
  const waiters = []
  let inFlight = 0
  let lastStartAt = -Infinity
  let blockedUntil = 0
  let throttleLevel = 0
  let tokens = policy.bucket ? policy.bucket.capacity : Infinity
  let tokensAt = clock.now()
  let timer = null
  let timerAt = Infinity
  const stats = { started: 0, maxInFlightSeen: 0, minGapSeenMs: Infinity }

  function refill (now) {
    if (!policy.bucket) return
    tokens = Math.min(policy.bucket.capacity, tokens + (now - tokensAt) / policy.bucket.refillMs)
    tokensAt = now
  }

  function earliestStart (now) {
    let at = Math.max(lastStartAt + policy.minStartGapMs, blockedUntil, egressState.blockedUntil)
    if (policy.bucket) {
      refill(now)
      if (tokens < 1) at = Math.max(at, now + Math.ceil((1 - tokens) * policy.bucket.refillMs))
    }
    return at
  }

  function rejectAll (error) {
    while (waiters.length) waiters.shift().reject(error)
  }

  function pump () {
    if (egressState.retired) {
      rejectAll(new EgressPoolError(EGRESS_RETIRED, 'egress retired for this run', { egress: label, host: policy.host }))
      return
    }
    while (waiters.length && inFlight < policy.maxInFlight) {
      const now = clock.now()
      if (meter.capReached) {
        try { meter.assertOpen({ egress: label, host: policy.host }) } catch (error) { waiters.shift().reject(error) }
        continue
      }
      const at = earliestStart(now)
      if (at > now) {
        if (timer !== null && timerAt <= at) return
        if (timer !== null) clock.clearTimeout(timer)
        timerAt = at
        timer = clock.setTimeout(() => { timer = null; timerAt = Infinity; pump() }, at - now)
        return
      }
      const waiter = waiters.shift()
      if (Number.isFinite(lastStartAt)) stats.minGapSeenMs = Math.min(stats.minGapSeenMs, now - lastStartAt)
      lastStartAt = now
      if (policy.bucket) tokens -= 1
      inFlight++
      stats.started++
      stats.maxInFlightSeen = Math.max(stats.maxInFlightSeen, inFlight)
      let released = false
      waiter.resolve(() => {
        if (released) return
        released = true
        inFlight--
        pump()
      })
    }
  }

  return {
    policy,
    stats,
    /**
     * Wait for a start slot. Resolves to a release function.
     * @param {AbortSignal} [signal]
     * @returns {Promise<() => void>}
     */
    acquire (signal) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(new EgressPoolError(EGRESS_ABORTED, 'request aborted', { egress: label, host: policy.host }))
        const waiter = { resolve, reject }
        if (signal) {
          const onAbort = () => {
            const index = waiters.indexOf(waiter)
            if (index >= 0) waiters.splice(index, 1)
            reject(new EgressPoolError(EGRESS_ABORTED, 'request aborted', { egress: label, host: policy.host }))
          }
          signal.addEventListener('abort', onAbort, { once: true })
          waiter.resolve = (release) => { signal.removeEventListener('abort', onAbort); resolve(release) }
          waiter.reject = (error) => { signal.removeEventListener('abort', onAbort); reject(error) }
        }
        waiters.push(waiter)
        pump()
      })
    },
    /** A 429/5xx/timeout on this lane: back the lane off. Returns the delay. */
    onThrottle (key, retryAfterMs) {
      throttleLevel++
      const delay = backoffDelayMs({ key, level: throttleLevel, baseMs: THROTTLE_BACKOFF_BASE_MS, retryAfterMs })
      blockedUntil = Math.max(blockedUntil, clock.now() + delay)
      return delay
    },
    onSuccess () { throttleLevel = 0 },
    wake: pump,
    summary () {
      return {
        started: stats.started,
        maxInFlightSeen: stats.maxInFlightSeen,
        minStartGapSeenMs: Number.isFinite(stats.minGapSeenMs) ? stats.minGapSeenMs : null,
        throttleLevel,
        queued: waiters.length
      }
    }
  }
}

// ---------------------------------------------------------------- the pool

/**
 * @typedef {object} EgressRequest
 * @property {string} url https URL on a routed host
 * @property {string} [method] GET (default) or HEAD
 * @property {Record<string, string>} [headers]
 * @property {number} [showId] bind by show (re-bound after a retirement)
 * @property {string} [egress] pin to one label instead (fails if it is retired)
 * @property {string} [key] request key for deterministic jitter (default `METHOD url`)
 * @property {'text' | 'binary'} [kind] text asks for gzip; binary asks for identity
 * @property {number} [maxAttempts]
 * @property {number} [timeoutMs] per attempt
 * @property {AbortSignal} [signal]
 * @property {number} [maxResponseBytes] this request's own size limit (the pool's applies too; the smaller wins)
 * @property {() => void} [onStart] called when each wire attempt actually begins
 */

/**
 * Create the pool. Tests pass `credentials` (fake values), `requestImpl` (shaped like
 * undici's `request`: resolves `{ statusCode, headers, body: AsyncIterable<Uint8Array> }`),
 * `dispatcherFactory({ port, label })` and a virtual `clock`. Without them it reads the
 * credentials file and uses undici's `request` with one `ProxyAgent` per egress.
 * @param {object} [opts]
 * @param {number} [opts.size]
 * @param {number} [opts.firstPort]
 * @param {number[]} [opts.ports] explicit fixed-IP ports (S3: a leased block); overrides size and firstPort
 * @param {string} [opts.credentialsPath]
 * @param {{ host: string, username: string, password: string, stickyPorts: { first: number, last: number } }} [opts.credentials]
 * @param {Function} [opts.requestImpl]
 * @param {Function} [opts.fetchImpl] alias of requestImpl
 * @param {(egress: { port: number, label: string }) => unknown} [opts.dispatcherFactory]
 * @param {{ now(): number, setTimeout(fn: Function, ms: number): unknown, clearTimeout(handle: unknown): void }} [opts.clock]
 * @param {number} [opts.trafficCapBytes]
 * @param {number} [opts.trafficUsedBytes] bytes earlier passes of this run already carried
 * @param {number} [opts.retireAfter]
 * @param {number} [opts.maxAttempts]
 * @param {number} [opts.attemptTimeoutMs]
 * @param {number} [opts.maxResponseBytes]
 * @param {string[]} [opts.diagnosticHosts]
 */
export async function createEgressPool ({
  size = DEFAULT_EGRESS_SIZE,
  firstPort,
  ports: portList,
  credentialsPath,
  credentials: injectedCredentials,
  requestImpl,
  fetchImpl,
  dispatcherFactory,
  clock = systemClock,
  trafficCapBytes = DEFAULT_TRAFFIC_CAP_BYTES,
  trafficUsedBytes = 0,
  retireAfter = DEFAULT_RETIRE_AFTER,
  maxAttempts: defaultMaxAttempts = DEFAULT_MAX_ATTEMPTS,
  attemptTimeoutMs = DEFAULT_ATTEMPT_TIMEOUT_MS,
  maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
  diagnosticHosts = []
} = {}) {
  const credentials = injectedCredentials
    ? validateCredentials(injectedCredentials)
    : loadCredentials(credentialsPath || defaultCredentialsPath())
  const guard = createRedactor(credentials)

  // Speed pass S3: an explicit port list (a leased block, possibly wrapping around the range) instead of
  // first..first+size-1. Either way every port is a fixed-IP port and never the rotating one.
  const explicitPorts = Array.isArray(portList) ? portList.map(Number) : null
  if (explicitPorts) size = explicitPorts.length
  const first = explicitPorts ? explicitPorts[0] : firstPort ?? credentials.stickyPorts.first
  if (!Number.isSafeInteger(size) || size < 1) throw new EgressPoolError(EGRESS_BAD_REQUEST, 'size must be a positive integer')
  const ports = explicitPorts || Array.from({ length: size }, (_, index) => first + index)
  if (new Set(ports).size !== ports.length || ports.some(port => !Number.isSafeInteger(port) ||
      port < credentials.stickyPorts.first || port > credentials.stickyPorts.last)) {
    throw new EgressPoolError(EGRESS_BAD_REQUEST, `ports must be distinct and lie within the fixed-IP range ${credentials.stickyPorts.first}-${credentials.stickyPorts.last}`)
  }
  if (credentials.rotatingPort != null && ports.includes(credentials.rotatingPort)) {
    throw new EgressPoolError(EGRESS_BAD_REQUEST, 'the rotating port is never part of the pool')
  }
  if (!Number.isSafeInteger(retireAfter) || retireAfter < 1) throw new EgressPoolError(EGRESS_BAD_REQUEST, 'retireAfter must be a positive integer')

  let doRequest = requestImpl || fetchImpl
  let makeDispatcher = dispatcherFactory
  if (!doRequest || !makeDispatcher) {
    const undici = await import('undici')
    doRequest ||= undici.request
    // The proxy token lives only inside the ProxyAgent; the agent itself never leaves the pool.
    makeDispatcher ||= ({ port }) => new undici.ProxyAgent({
      uri: `http://${credentials.host}:${port}`,
      token: `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64')}`,
      connectTimeout: 15000
    })
  }

  const meter = createTrafficMeter({ capBytes: trafficCapBytes, usedBytes: trafficUsedBytes })
  const retired = new Set()
  const retirementOrder = []

  /** Internal per-egress state; never returned. */
  const egresses = new Map(ports.map((port) => {
    const label = egressLabel(port)
    const state = {
      port,
      label,
      retired: false,
      blockedUntil: 0,
      consecutiveProxyFailures: 0,
      proxyLevel: 0,
      counts: { attempts: 0, answers: 0, throttled: 0, proxyFailures: 0, timeouts: 0, transferFailures: 0 },
      dispatcher: null,
      lanes: new Map()
    }
    // One lane per operator (`policy.lane`): nyaa.si and sukebei.nyaa.si share one budget per egress.
    state.lane = (policy) => {
      const name = policy.lane || policy.host
      let lane = state.lanes.get(name)
      if (!lane) state.lanes.set(name, lane = createLane({ policy, clock, egressState: state, meter, label }))
      return lane
    }
    state.getDispatcher = () => (state.dispatcher ||= makeDispatcher({ port, label }))
    return [port, state]
  }))
  const byLabel = new Map([...egresses.values()].map((state) => [state.label, state]))

  function retire (state) {
    if (state.retired) return
    state.retired = true
    retired.add(state.port)
    retirementOrder.push(state.label)
    for (const lane of state.lanes.values()) lane.wake()
  }

  function onProxyFailure (state, key) {
    state.counts.proxyFailures++
    state.consecutiveProxyFailures++
    state.proxyLevel++
    const delay = backoffDelayMs({ key, level: state.proxyLevel, baseMs: PROXY_BACKOFF_BASE_MS })
    state.blockedUntil = Math.max(state.blockedUntil, clock.now() + delay)
    if (state.consecutiveProxyFailures >= retireAfter) retire(state)
    return delay
  }

  function onOriginAnswer (state) {
    state.consecutiveProxyFailures = 0
    state.proxyLevel = 0
  }

  /** @param {number} showId @returns {string} label */
  function bindingFor (showId) {
    return egressLabel(bindPort(showId, ports, retired))
  }

  function pickEgress (spec, host) {
    if (spec.egress != null) {
      const state = byLabel.get(String(spec.egress))
      if (!state) throw new EgressPoolError(EGRESS_BAD_REQUEST, 'unknown egress label', { host })
      if (state.retired) throw new EgressPoolError(EGRESS_RETIRED, 'egress retired for this run', { egress: state.label, host })
      return state
    }
    if (spec.showId == null) throw new EgressPoolError(EGRESS_BAD_REQUEST, 'a request needs showId or egress', { host })
    return egresses.get(bindPort(spec.showId, ports, retired))
  }

  /** One wire attempt. Never throws for network trouble: it classifies it. */
  async function attempt (state, policy, url, spec) {
    const method = String(spec.method || 'GET').toUpperCase()
    const headers = { ...(spec.headers || {}) }
    if (!Object.keys(headers).some((name) => name.toLowerCase() === 'accept-encoding')) {
      headers['accept-encoding'] = spec.kind === 'binary' ? 'identity' : 'gzip'
    }
    const label = state.label
    const host = policy.host
    const limit = Number.isSafeInteger(spec.maxResponseBytes) && spec.maxResponseBytes > 0 ? Math.min(spec.maxResponseBytes, maxResponseBytes) : maxResponseBytes
    const requestBytes = Buffer.byteLength(`${method} ${url.pathname}${url.search} HTTP/1.1\r\nhost: ${url.host}\r\n`) + headerBytes(headers)
    state.counts.attempts++
    meter.add(label, host, 'requests', 1)
    meter.add(label, host, 'requestBytes', requestBytes)
    const controller = new AbortController()
    let timedOut = false
    const timeoutMs = spec.timeoutMs ?? attemptTimeoutMs
    const timer = clock.setTimeout(() => { timedOut = true; controller.abort() }, timeoutMs)
    const onCallerAbort = () => controller.abort()
    spec.signal?.addEventListener('abort', onCallerAbort, { once: true })
    let gotHeaders = false
    let bodyWireBytes = 0
    try {
      // The wire attempt begins now (the lane granted it): a caller pacing its own starts counts from here.
      try { spec.onStart?.() } catch {}
      const response = await doRequest(url.href, { dispatcher: state.getDispatcher(), method, headers, signal: controller.signal })
      gotHeaders = true
      const status = Number(response.statusCode)
      meter.add(label, host, 'responseHeaderBytes', Buffer.byteLength(`HTTP/1.1 ${status}\r\n`) + headerBytes(response.headers))
      const chunks = []
      for await (const chunk of response.body) {
        bodyWireBytes += chunk.length
        meter.add(label, host, 'bodyWireBytes', chunk.length)
        if (bodyWireBytes > limit) {
          controller.abort()
          return { kind: 'too_large', bodyWireBytes }
        }
        chunks.push(Buffer.from(chunk))
      }
      const raw = Buffer.concat(chunks)
      let body
      try {
        body = method === 'HEAD' ? raw : decodeBody(raw, response.headers?.['content-encoding'], limit + 1)
      } catch (error) {
        if (outputTooLarge(error)) return { kind: 'too_large', bodyWireBytes }
        return { kind: 'transfer', causeCode: 'decode_failed', bodyWireBytes }
      }
      if (body.length > limit) return { kind: 'too_large', bodyWireBytes }
      meter.add(label, host, 'decodedBytes', body.length)
      return { kind: 'answer', status, headers: response.headers || {}, body, bodyWireBytes, requestBytes }
    } catch (error) {
      if (spec.signal?.aborted) return { kind: 'aborted' }
      if (timedOut) return { kind: 'timeout', gotHeaders, bodyWireBytes }
      // Before any HTTP answer the only party that can fail is the egress path (proxy
      // connect, CONNECT tunnel, TLS through it); after headers it is a transfer failure.
      return { kind: gotHeaders ? 'transfer' : 'proxy', causeCode: safeCauseCode(error), bodyWireBytes }
    } finally {
      clock.clearTimeout(timer)
      spec.signal?.removeEventListener('abort', onCallerAbort)
    }
  }

  /**
   * Send one request through the pool with per-egress politeness, backoff and retries.
   * Returns `{ routed: false, reason: 'host_not_routed', host }` for hosts the pool does not
   * carry. An origin answer (any status, including a final 429/5xx) resolves; a run of
   * proxy/timeout failures past `maxAttempts` rejects with a typed `EgressPoolError`.
   * @param {EgressRequest} spec
   */
  async function request (spec) {
    let url
    try {
      url = new URL(String(spec?.url || ''))
    } catch {
      throw new EgressPoolError(EGRESS_BAD_REQUEST, 'request url is not a URL')
    }
    // The pool's own exit-address lookup (F2) may use its diagnostic host whatever the caller enabled.
    const policy = routeFor(url.hostname, { diagnosticHosts: spec?.[EXIT_LOOKUP] === true ? [...diagnosticHosts, 'ip.decodo.com'] : diagnosticHosts })
    if (!policy) return { routed: false, reason: 'host_not_routed', host: url.hostname }
    if (url.protocol !== 'https:') throw new EgressPoolError(EGRESS_BAD_REQUEST, 'only https is routed', { host: policy.host })
    const method = String(spec.method || 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') throw new EgressPoolError(EGRESS_BAD_REQUEST, 'only GET and HEAD are routed', { host: policy.host })
    const key = String(spec.key ?? `${method} ${url.href}`)
    const maxAttempts = spec.maxAttempts ?? defaultMaxAttempts
    const attempts = []
    let last = null
    while (attempts.length < maxAttempts) {
      meter.assertOpen({ host: policy.host })
      const state = pickEgress(spec, policy.host)
      const lane = state.lane(policy)
      let release
      try {
        release = await lane.acquire(spec.signal)
      } catch (error) {
        // A show-bound request whose egress retired while it queued moves to its new binding.
        if (error?.code === EGRESS_RETIRED && spec.egress == null) continue
        throw error
      }
      let outcome
      try {
        outcome = await attempt(state, policy, url, spec)
      } finally {
        release()
      }
      const record = { egress: state.label, outcome: outcome.kind }
      attempts.push(record)
      last = { state, outcome }
      if (outcome.kind === 'aborted') throw new EgressPoolError(EGRESS_ABORTED, 'request aborted', { egress: state.label, host: policy.host })
      if (outcome.kind === 'too_large') {
        state.counts.transferFailures++
        throw new EgressPoolError(EGRESS_RESPONSE_TOO_LARGE, 'response_too_large: the response exceeded the size limit', { egress: state.label, host: policy.host })
      }
      if (outcome.kind === 'answer') {
        record.status = outcome.status
        onOriginAnswer(state)
        const throttled = outcome.status === 429 || outcome.status >= 500
        if (!throttled) {
          state.counts.answers++
          lane.onSuccess()
          break
        }
        state.counts.throttled++
        const retryAfterMs = parseRetryAfterMs(outcome.headers['retry-after'], clock.now())
        record.backoffMs = lane.onThrottle(key, retryAfterMs)
        if (retryAfterMs != null) record.retryAfterMs = retryAfterMs
        continue
      }
      if (outcome.kind === 'timeout') {
        state.counts.timeouts++
        record.backoffMs = lane.onThrottle(key, null)
        continue
      }
      if (outcome.kind === 'transfer') {
        state.counts.transferFailures++
        record.causeCode = outcome.causeCode
        record.backoffMs = lane.onThrottle(key, null)
        continue
      }
      record.causeCode = outcome.causeCode
      // Fix pass 3: the pool's own exit-address lookup never books a proxy failure (it would count toward
      // retirement and raise the egress's proxy back-off, so the first real request would wait for it);
      // a lookup that keeps failing only leaves the egress unlearned (taken out of service by its caller).
      if (spec?.[EXIT_LOOKUP] === true) continue
      record.backoffMs = onProxyFailure(state, key)
      if (state.retired) record.retired = true
    }
    const { state, outcome } = last || {}
    if (outcome?.kind === 'answer') {
      return {
        routed: true,
        egress: state.label,
        host: policy.host,
        url: url.href,
        status: outcome.status,
        headers: outcome.headers,
        body: outcome.body,
        bodyWireBytes: outcome.bodyWireBytes,
        attempts
      }
    }
    const code = outcome?.kind === 'timeout' ? EGRESS_TIMEOUT : EGRESS_REQUEST_FAILED
    throw new EgressPoolError(code, `no origin answer after ${attempts.length} attempt(s)`, {
      egress: state?.label, host: policy.host, causeCode: outcome?.causeCode
    })
  }

  /**
   * Fix pass 2 (F2): each egress's exit address, learned once (`learnExitAddresses`) and kept only in this
   * closure: never logged, returned, summarised or written. Label -> canonical addresses.
   * @type {Map<string, Set<string>>}
   */
  const exitAddresses = new Map()

  /**
   * Ask ip.decodo.com, through each live egress, which address it leaves from (at most
   * `EXIT_ADDRESS_LOOKUP_TRIES` tries per egress, `EXIT_ADDRESS_LOOKUP_RETRY_MS` apart). Resolves the labels
   * learned and the labels still unknown (a live run takes those out of service: `retireEgress`). Counts as
   * pool traffic, but a failed lookup never books a proxy failure or back-off on the egress.
   * @param {{ signal?: AbortSignal | null, tries?: number }} [opts]
   * @returns {Promise<{ learned: string[], unknown: string[] }>}
   */
  async function learnExitAddresses ({ signal = null, tries = EXIT_ADDRESS_LOOKUP_TRIES } = {}) {
    const labels = ports.filter((port) => !retired.has(port)).map(egressLabel)
    await Promise.all(labels.map(async (label) => {
      for (let attempt = 0; attempt < tries && !exitAddresses.has(label); attempt++) {
        if (signal?.aborted) return
        // A short pause between one egress's tries (a lookup failure books no proxy back-off).
        if (attempt > 0) await new Promise((resolve) => clock.setTimeout(resolve, EXIT_ADDRESS_LOOKUP_RETRY_MS))
        try {
          const result = await request({ url: EXIT_ADDRESS_LOOKUP_URL, egress: label, maxAttempts: 1, kind: 'text', signal,
            [EXIT_LOOKUP]: true })
          if (result?.routed && result.status === 200) {
            const found = exitAddressesOfLookup(result.body)
            if (found.size) exitAddresses.set(label, found)
          }
        } catch (error) {
          if (error?.code === EGRESS_TRAFFIC_CAP) throw error
        }
      }
    }))
    return { learned: labels.filter((label) => exitAddresses.has(label)), unknown: labels.filter((label) => !exitAddresses.has(label)) }
  }

  /**
   * Fix pass 3: take one egress out of service for this run (an egress whose exit address could not be
   * learned is never used: its answers could not be checked for its own address). Only the label is kept.
   * @param {string} label
   */
  function retireEgress (label) {
    const state = byLabel.get(String(label))
    if (!state) throw new EgressPoolError(EGRESS_BAD_REQUEST, 'unknown egress label')
    retire(state)
  }

  /**
   * Whether an answer's text would carry a pool secret or a pool exit address into a store or a trace.
   * A credential or the proxy host anywhere is always refused. When the answering egress's exit address
   * is known (F2), only the pool's own exit addresses refuse an answer, as whole tokens (a tracker URL,
   * a version number or a "::" in a title are normal); otherwise any IP literal does (the strict check).
   * @param {unknown} text @param {string | null} [label] the egress that carried the answer
   */
  function answerCarriesAddress (text, label = null) {
    if (guard.holdsSecret(text)) return true
    if (label == null || !exitAddresses.has(String(label))) return !guard.isClean(text)
    if (!exitAddresses.size) return false
    const tokens = addressTokens(text)
    for (const known of exitAddresses.values()) {
      for (const address of known) if (tokens.has(address)) return true
    }
    return false
  }

  function summary () {
    const out = {
      version: EGRESS_POOL_VERSION,
      kind: EGRESS_POOL_KIND,
      size,
      retireAfter,
      liveEgresses: ports.filter((port) => !retired.has(port)).map(egressLabel),
      retired: [...retirementOrder],
      egresses: [...egresses.values()].map((state) => ({
        egress: state.label,
        retired: state.retired,
        consecutiveProxyFailures: state.consecutiveProxyFailures,
        ...state.counts,
        hosts: Object.fromEntries([...state.lanes.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([host, lane]) => [host, lane.summary()]))
      })),
      meter: meter.summary()
    }
    guard.assertRedacted(JSON.stringify(out), 'egress pool summary')
    return out
  }

  async function close () {
    await Promise.all([...egresses.values()].map(async (state) => {
      const dispatcher = state.dispatcher
      state.dispatcher = null
      try { await dispatcher?.close?.() } catch {}
    }))
  }

  const pool = {
    request,
    bindingFor,
    summary,
    close,
    toJSON: summary,
    get labels () { return ports.map(egressLabel) },
    get liveLabels () { return ports.filter((port) => !retired.has(port)).map(egressLabel) },
    get meter () { return { totalBytes: meter.totalBytes, capBytes: meter.capBytes, capReached: meter.capReached } },
    /** Redact a string for a trace or a log line (credentials, proxy host, IP literals). */
    redact: guard.redact,
    assertRedacted: guard.assertRedacted,
    /** Whether a string holds no credential, proxy host or IP literal. */
    isClean: guard.isClean,
    learnExitAddresses,
    retireEgress,
    answerCarriesAddress,
    /** Whether the exit address of `label` is known (F2): its answers get the exact-address check. */
    exitAddressKnown: (label) => exitAddresses.has(String(label)),
    [util.inspect.custom] () { return `EgressPool<${EGRESS_POOL_KIND} ${ports.map(egressLabel).join(',')}>` }
  }
  return Object.freeze(pool)
}
