/*
 * The strict benchmark's egress pool wiring (SPEC-CONCURRENCY.md C2). Benchmark only: the Electron
 * app and the default cascade never import this file (scripts/egress-pool-app-isolation-selftest.mjs
 * proves it); `library-search-audit.mjs` loads it only for `--egress-pool`.
 *
 * - `createStrictEgress` opens the pool (`egress-pool.mjs`): `decodo-dc` reads the gitignored
 *   credentials file; `simulated` exists only inside the fake-network harness, which installs a
 *   simulator under `STRICT_EGRESS_SIMULATOR` (without one it refuses to start, so a live run can
 *   never send pooled traffic out of the laptop's own IP).
 * - Machine-wide port leases (`acquireEgressPortLeases`): a `decodo-dc` pool first takes an
 *   exclusive lease on each of its ports (`<credentials dir>/leases/dc-<port>.lease`, dead owners
 *   reclaimed, anything else fail-closed), so two pooled runs on this machine can never drive the
 *   same IP at once (each would otherwise run that IP at the laptop's full politeness). Several
 *   pooled processes use disjoint port ranges (`firstPort`, the probe's `--egress-first-port`).
 * - Speed pass S3: without an explicit range a `decodo-dc` pool leases the NEXT free block of K ports
 *   (`allocateEgressPortBlock`, a machine-wide cursor in the lease directory, wrapping around), so
 *   consecutive runs and passes use different IPs; a child probe process (S2) runs on the block its
 *   coordinator leased (`heldLeases`, checked, never re-leased).
 * - `forShow(showId)` is one show's view: `choices(host)` (speed pass S1) gives the egresses a pooled
 *   request may go out through, and the run's pacer grants the one whose per-IP schedule can start it
 *   soonest (any free IP serves the next pooled request; the IP is only the recorded egress label), and
 *   `fetch()` sends one attempt through the chosen label, returning a fetch `Response`.
 *   `noteOutcome` feeds the adaptive back-off (S4, `createEgressAdaptiveControl`), which lowers and
 *   raises the number of active IPs. (`route(host)`, the old `showId mod K` binding, is kept for callers
 *   that still pass a single label.) The transport keeps its
 *   own served retry policy, store and per-egress pacing; the pool makes ONE wire attempt per call
 *   and reports when it actually starts (`onStart`). A redirect to a pooled https host stays on the
 *   egress; any other hop (another host, or a downgrade to http) leaves the pool and goes out
 *   direct through the caller's `directHop` (the transport paces it like any direct request).
 * - A response over the request's size limit is final (`response_too_large`, as on the direct
 *   path), never retried through the metered pool.
 * - A pooled answer must not carry a proxy exit address into the run's store. Fix pass 2 (F2): the pool
 *   learns each egress's exit address once at start (one ip.decodo.com request through it, kept in
 *   memory only) and refuses an answer whose stored headers or body hold one of those exact addresses
 *   as a token (`EGRESS_IP_IN_ANSWER`, retried, never stored); other dotted quads and "::" are ordinary
 *   text. An egress whose exit address could not be learned keeps the strict check (any IP literal in a
 *   stored header or a non-2xx body). Only the egress label is recorded.
 * - A traffic cap or an exhausted pool is a run stop: the call throws `STRICT_EGRESS_STOP` (the row
 *   is deferred, never decided), `stopped` is set and the scan launches no new show.
 * - The traffic ledger (`<progress>/egress-traffic.json`) is persisted AS THE METER GROWS (every
 *   256 KB or second, on a 2 s timer, and synchronously from `persistTrafficSync`, which the probe
 *   calls from its signal handler), so a pass that is killed, runs out of memory or loses power
 *   still counts what it carried up to its last write; the next pass starts from that total (a
 *   pass without `endedAt` is marked `interrupted`). An unreadable ledger fails closed: the pool
 *   refuses to start rather than assume nothing was used. The ledger records the true total, even
 *   past the cap.
 * - `createStrictTorrentCache` adapts the cross-run `.torrent` store (`torrent-store.mjs`) for the
 *   transport: a torrent crosses the pool once across all runs.
 *
 * Secrets: only egress labels leave this file; error messages are rebuilt from error codes.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  createEgressPool, routeFor, defaultCredentialsPath, egressPortRange, EGRESS_POOL_KIND, EGRESS_TRAFFIC_CAP, EGRESS_POOL_EXHAUSTED,
  EGRESS_BAD_REQUEST, EGRESS_ABORTED, EGRESS_RESPONSE_TOO_LARGE, EGRESS_RETIRED, DEFAULT_TRAFFIC_CAP_BYTES
} from './egress-pool.mjs'
import { createTorrentStore, torrentInfoHashes, immutableTorrentUrl } from './torrent-store.mjs'

export const STRICT_EGRESS_VERSION = 'strict-egress-v2'
export const STRICT_EGRESS_KINDS = Object.freeze([EGRESS_POOL_KIND, 'simulated'])
/** The fake-network harness installs `{ requestImpl }` here; nothing else ever does. */
export const STRICT_EGRESS_SIMULATOR = Symbol.for('shiru.benchmark.egressSimulator')
/** `<progress>/egress-traffic.json`: the run's wire bytes through the pool, across its passes. */
export const STRICT_EGRESS_TRAFFIC_FILE = 'egress-traffic.json'
export const STRICT_EGRESS_TRAFFIC_VERSION = 'strict-egress-traffic-v2'
/** The probe's exit code when the pool stopped the run (traffic cap or every egress retired). */
export const STRICT_EGRESS_STOP_EXIT_CODE = 76
export const STRICT_EGRESS_STOP = 'STRICT_EGRESS_STOP'
/** A pooled answer that would carry an IP literal into the store or a trace. */
export const STRICT_EGRESS_IP_IN_ANSWER = 'EGRESS_IP_IN_ANSWER'
export const STRICT_EGRESS_LEASE_VERSION = 'strict-egress-lease-v1'
/** The ledger is rewritten once this many new bytes went through the pool, or this long passed. */
export const TRAFFIC_PERSIST_BYTES = 256 * 1024
export const TRAFFIC_PERSIST_MS = 1000
const TRAFFIC_PERSIST_TIMER_MS = 2000
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])
/** fetch's own redirect limit (undici: 20), so a pooled request ends exactly as a direct one. */
const MAX_REDIRECTS = 20
/** Response headers a decoded body no longer matches. */
const DROPPED_RESPONSE_HEADERS = new Set(['content-encoding', 'content-length', 'transfer-encoding'])
/** The response headers a run stores (scripts/strict-response-store.mjs STORED_RESPONSE_HEADERS). */
const STORED_HEADER_NAMES = Object.freeze(['content-type', 'content-disposition', 'location', 'etag', 'last-modified'])

/** Fake credentials of the simulated pool: never a real proxy, never sent anywhere. */
const SIMULATED_CREDENTIALS = Object.freeze({
  host: 'simulated-egress.invalid', username: 'simulated-user', password: 'simulated-pass', stickyPorts: Object.freeze({ first: 10001, last: 10100 })
})

/** @param {unknown} headers @returns {Record<string, string>} */
export function plainRequestHeaders (headers) {
  const out = {}
  if (!headers) return out
  const entries = typeof headers.forEach === 'function' && !Array.isArray(headers)
    ? (() => { const list = []; headers.forEach((value, name) => list.push([name, value])); return list })()
    : Array.isArray(headers) ? headers : Object.entries(headers)
  for (const [name, value] of entries) {
    if (value == null) continue
    out[String(name).toLowerCase()] = String(value)
  }
  return out
}

/** A stop error: the row is deferred and the scan stops launching shows. @param {string} code */
function stopError (code) {
  return Object.assign(new Error(`strict_egress_stop:${code}`), { code: STRICT_EGRESS_STOP, egressStop: code, servedRetryable: false })
}

// ---------------------------------------------------------------- port leases

/** The machine-wide lease directory of the real egress ports: `<credentials dir>/leases` (or SHIRU_EGRESS_LEASE_DIR). */
export function defaultEgressLeaseDir (credentialsPath = null) {
  if (process.env.SHIRU_EGRESS_LEASE_DIR) return path.resolve(process.env.SHIRU_EGRESS_LEASE_DIR)
  return path.join(path.dirname(path.resolve(credentialsPath || defaultCredentialsPath())), 'leases')
}

/** true alive, false definitely gone, null unverifiable. @param {unknown} pid */
function ownerAlive (pid) {
  const numeric = Number(pid)
  if (!Number.isSafeInteger(numeric) || numeric <= 0) return null
  try {
    process.kill(numeric, 0)
    return true
  } catch (error) {
    if (error?.code === 'ESRCH') return false
    return null
  }
}

/** The parsed JSON of `file`; undefined when it does not exist, null when it cannot be read. */
function readJsonFile (file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch (error) { return error?.code === 'ENOENT' ? undefined : null }
}

function leaseError (port, message) {
  return Object.assign(new Error(`egress port dc-${port} ${message}`), { code: 'STRICT_EGRESS_PORT_LEASED' })
}

/**
 * Take an exclusive machine-wide lease on each egress port. A lease whose owner is definitely dead
 * is reclaimed (under a per-port recovery lease, so two resumptions cannot both act on one dead
 * owner); a live, unverifiable or unreadable one fails closed. On any failure nothing stays held.
 * Leases are released by `release()` and when the process exits.
 * @param {{ dir: string, ports: number[], owner?: Record<string, string> }} opts
 */
export function acquireEgressPortLeases ({ dir, ports, owner = {} }) {
  fs.mkdirSync(dir, { recursive: true })
  const token = crypto.randomBytes(16).toString('hex')
  const held = []
  const fileOf = port => path.join(dir, `dc-${port}.lease`)
  const valid = (lease, port) => !!lease && typeof lease === 'object' && lease.version === STRICT_EGRESS_LEASE_VERSION &&
    lease.port === port && /^[a-f0-9]{32}$/.test(String(lease.token || '')) && Number.isSafeInteger(lease.pid) && lease.pid > 0
  const releaseHeld = () => {
    for (const port of held.splice(0)) {
      const current = readJsonFile(fileOf(port))
      if (current?.token === token && current?.pid === process.pid) { try { fs.unlinkSync(fileOf(port)) } catch (_) {} }
    }
  }
  /** Remove the dead owner's lease on `port`, holding the port's recovery lease while deciding. */
  const reclaimDead = (port, prior) => {
    const recovery = `${fileOf(port)}.recovery`
    let fd = null
    try {
      fd = fs.openSync(recovery, 'wx')
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
      const holder = readJsonFile(recovery)
      if (holder && ownerAlive(holder.pid) === false) { try { fs.unlinkSync(recovery) } catch (_) {} ; return }
      throw leaseError(port, 'is being recovered by another process')
    }
    try {
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token }) + '\n')
      const confirmed = readJsonFile(fileOf(port))
      if (valid(confirmed, port) && confirmed.token === prior.token && ownerAlive(confirmed.pid) === false) {
        try { fs.unlinkSync(fileOf(port)) } catch (error) { if (error?.code !== 'ENOENT') throw error }
      }
    } finally {
      try { fs.closeSync(fd) } catch (_) {}
      try { fs.unlinkSync(recovery) } catch (_) {}
    }
  }
  try {
    for (const port of ports) {
      for (let round = 0; ; round++) {
        if (round >= 4) throw leaseError(port, 'lease could not be acquired')
        let fd = null
        try {
          fd = fs.openSync(fileOf(port), 'wx')
        } catch (error) {
          if (error?.code !== 'EEXIST') throw error
          const prior = readJsonFile(fileOf(port))
          if (prior === undefined) continue
          if (!valid(prior, port)) {
            throw leaseError(port, `has an unreadable lease (${fileOf(port)}); remove it once no pooled run uses this port`)
          }
          const alive = ownerAlive(prior.pid)
          if (alive === true) throw leaseError(port, `is in use by another pooled run (pid ${prior.pid}); use another --egress-first-port range`)
          if (alive !== false) throw leaseError(port, `is leased by pid ${prior.pid}, which cannot be verified as gone`)
          reclaimDead(port, prior)
          continue
        }
        try {
          fs.writeFileSync(fd, JSON.stringify({ version: STRICT_EGRESS_LEASE_VERSION, port, label: `dc-${port}`, pid: process.pid, token,
            startedAt: new Date().toISOString(), ...owner }) + '\n')
          fs.fsyncSync(fd)
        } finally {
          fs.closeSync(fd)
        }
        held.push(port)
        break
      }
    }
  } catch (error) {
    releaseHeld()
    throw error
  }
  const onExit = () => releaseHeld()
  process.once('exit', onExit)
  return Object.freeze({
    dir,
    ports: Object.freeze([...held]),
    /** The lease token (not a credential): a child process checks the leases it runs under by it. */
    token,
    release () {
      process.removeListener('exit', onExit)
      releaseHeld()
    }
  })
}

/** `<lease dir>/next-block.json`: where the next run's port block starts (S3). */
export const STRICT_EGRESS_BLOCK_CURSOR_FILE = 'next-block.json'
const STRICT_EGRESS_ALLOCATOR_LOCK_FILE = 'allocator.lock'
const STRICT_EGRESS_BLOCK_CURSOR_VERSION = 'strict-egress-block-cursor-v1'

const sleepSync = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } catch (_) {} }

/** Hold the allocator's own lock for `operation` (one allocation at a time machine-wide; a dead holder is reclaimed). */
function withAllocatorLock (dir, operation, { waitMs = 15000 } = {}) {
  const file = path.join(dir, STRICT_EGRESS_ALLOCATOR_LOCK_FILE)
  const token = crypto.randomBytes(16).toString('hex')
  const deadline = Date.now() + waitMs
  for (;;) {
    let fd = null
    try {
      fd = fs.openSync(file, 'wx')
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
      const holder = readJsonFile(file)
      if (holder && ownerAlive(holder.pid) === false) { try { fs.unlinkSync(file) } catch (_) {} ; continue }
      if (Date.now() > deadline) {
        throw Object.assign(new Error(`egress port allocator is busy (${file}); retry, or remove it once no pooled run is starting`), { code: 'STRICT_EGRESS_ALLOCATOR_BUSY' })
      }
      sleepSync(50)
      continue
    }
    try {
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token, at: new Date().toISOString() }) + '\n')
    } finally {
      fs.closeSync(fd)
    }
    try {
      return operation()
    } finally {
      const current = readJsonFile(file)
      if (current?.token === token) { try { fs.unlinkSync(file) } catch (_) {} }
    }
  }
}

/**
 * Speed pass S3: lease the NEXT free block of `size` fixed-IP ports for this run (or this resumed pass).
 * A machine-wide cursor (`<dir>/next-block.json`) remembers where the last block ended, so consecutive
 * runs use different IPs; the block wraps around the range (10001-10100), skips the rotating port and
 * every port another live run holds (or whose lease cannot be read: fail-closed), and is leased exactly
 * like `acquireEgressPortLeases` (dead owners reclaimed). Two live runs never share a port.
 * @param {{ dir: string, size: number, range: { first: number, last: number, rotatingPort?: number | null },
 *   owner?: Record<string, string> }} opts
 */
export function allocateEgressPortBlock ({ dir, size, range, owner = {} }) {
  if (!Number.isSafeInteger(size) || size < 1) throw new Error('strict_egress_block_size_invalid')
  fs.mkdirSync(dir, { recursive: true })
  return withAllocatorLock(dir, () => {
    const all = []
    for (let port = range.first; port <= range.last; port++) if (port !== range.rotatingPort) all.push(port)
    if (size > all.length) throw new Error(`egress block of ${size} ports exceeds the ${all.length} fixed-IP ports`)
    const cursorFile = path.join(dir, STRICT_EGRESS_BLOCK_CURSOR_FILE)
    const cursor = Number(readJsonFile(cursorFile)?.next)
    let start = Number.isFinite(cursor) ? all.findIndex(port => port >= cursor) : 0
    if (start < 0) start = 0
    const chosen = []
    for (let k = 0; k < all.length && chosen.length < size; k++) {
      const port = all[(start + k) % all.length]
      const lease = readJsonFile(path.join(dir, `dc-${port}.lease`))
      // Free, or held by a process that is definitely gone (the lease below reclaims it).
      if (lease === undefined || (lease && ownerAlive(lease.pid) === false)) chosen.push(port)
    }
    if (chosen.length < size) {
      throw Object.assign(new Error(`only ${chosen.length} of the ${size} egress ports needed are free (other pooled runs hold the rest)`),
        { code: 'STRICT_EGRESS_PORT_LEASED' })
    }
    const leases = acquireEgressPortLeases({ dir, ports: chosen, owner })
    const next = all[(all.indexOf(chosen.at(-1)) + 1) % all.length]
    try {
      const temp = `${cursorFile}.${process.pid}.tmp`
      fs.writeFileSync(temp, JSON.stringify({ version: STRICT_EGRESS_BLOCK_CURSOR_VERSION, next, lastBlock: chosen.map(port => `dc-${port}`),
        updatedAt: new Date().toISOString() }) + '\n')
      fs.renameSync(temp, cursorFile)
    } catch (error) {
      leases.release()
      throw error
    }
    return leases
  })
}

/**
 * A child probe process (S2) runs on ports its coordinator leased: every lease must name that
 * coordinator (its `token` and live `pid`) before any request goes out (fail-closed).
 * @param {{ dir: string, ports: number[], token: string, pid: number }} opts
 */
export function assertEgressPortLeasesHeld ({ dir, ports, token, pid }) {
  for (const port of ports) {
    const lease = readJsonFile(path.join(dir, `dc-${port}.lease`))
    if (!lease || !token || lease.token !== token || Number(lease.pid) !== Number(pid) || ownerAlive(lease.pid) !== true) {
      throw leaseError(port, 'is not leased by this run\'s live coordinator')
    }
  }
}

// ---------------------------------------------------------------- traffic ledger

/**
 * The wire bytes earlier passes of this run carried through the pool (0 for a new run).
 * `strict`: a ledger that exists but cannot be read throws (the pool fails closed).
 * @param {string} progressDir @param {{ strict?: boolean }} [opts]
 */
export function readEgressTraffic (progressDir, { strict = false, file: fileName = STRICT_EGRESS_TRAFFIC_FILE } = {}) {
  const file = path.join(progressDir, fileName)
  const empty = { totalWireBytes: 0, passes: [], exists: false }
  const raw = readJsonFile(file)
  if (raw === undefined) return empty
  const total = Number(raw?.totalWireBytes)
  if (raw && Number.isSafeInteger(total) && total >= 0 && Array.isArray(raw.passes)) {
    return { totalWireBytes: total, passes: raw.passes, exists: true }
  }
  if (strict) {
    throw Object.assign(new Error(`strict_egress_traffic_ledger_unreadable: ${file} exists but cannot be read, so the run's ` +
      'traffic so far is unknown; the pool refuses to start (repair the file, or move it aside deliberately)'), { code: 'STRICT_EGRESS_LEDGER_UNREADABLE' })
  }
  return empty
}

/**
 * The run's traffic ledger for one pass: the earlier passes' total (an interrupted pass counts what
 * it persisted), rewritten atomically as this pass's meter grows, and closed with its summary.
 * @param {string} progressDir @param {{ capBytes: number, now?: () => number }} opts
 */
export function openEgressTrafficLedger (progressDir, { capBytes, now = Date.now, file: fileName = STRICT_EGRESS_TRAFFIC_FILE, runCapBytes = null }) {
  const earlier = readEgressTraffic(progressDir, { strict: true, file: fileName })
  const file = path.join(progressDir, fileName)
  const passes = earlier.passes.map(pass => pass && typeof pass === 'object' && pass.endedAt == null ? { ...pass, interrupted: true } : pass)
  const pass = { startedAt: new Date(now()).toISOString(), endedAt: null, pid: process.pid, wireBytes: 0 }
  let lastBytes = -1
  let lastAt = -Infinity
  let closed = false
  const write = (totalWireBytes, extra = {}) => {
    pass.wireBytes = Math.max(0, totalWireBytes - earlier.totalWireBytes)
    const out = { version: STRICT_EGRESS_TRAFFIC_VERSION, capBytes, ...(runCapBytes != null ? { runCapBytes } : {}), totalWireBytes,
      updatedAt: new Date(now()).toISOString(), passes: [...passes, { ...pass, ...extra }] }
    fs.mkdirSync(progressDir, { recursive: true })
    const temp = `${file}.${process.pid}.tmp`
    const fd = fs.openSync(temp, 'w')
    try {
      fs.writeFileSync(fd, `${JSON.stringify(out, null, 2)}\n`)
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(temp, file)
    lastBytes = totalWireBytes
    lastAt = now()
    return out
  }
  return {
    file,
    earlierBytes: earlier.totalWireBytes,
    interruptedPasses: passes.filter(entry => entry?.interrupted).length,
    /** Persist the running total when it grew by TRAFFIC_PERSIST_BYTES or TRAFFIC_PERSIST_MS passed (or `force`). */
    note (totalWireBytes, { force = false } = {}) {
      if (closed || totalWireBytes === lastBytes) return false
      if (!force && totalWireBytes - lastBytes < TRAFFIC_PERSIST_BYTES && now() - lastAt < TRAFFIC_PERSIST_MS) return false
      write(totalWireBytes)
      return true
    },
    /** The pass's end: its total and summary (labels and byte counts only). */
    close (totalWireBytes, summary) {
      if (closed) return null
      closed = true
      return write(totalWireBytes, { endedAt: new Date(now()).toISOString(), summary })
    }
  }
}

/** A child probe process's own ledger (S2): `egress-traffic.proc-<n>.json`, merged into the run's by its coordinator. */
export const processTrafficFile = (index) => `egress-traffic.proc-${Number(index)}.json`
const PROCESS_TRAFFIC_FILE_PATTERN = /^egress-traffic\.proc-\d+\.json$/

/**
 * S2: fold every child process's ledger (`egress-traffic.proc-<n>.json`) into the run's ledger
 * (`egress-traffic.json`) and remove it: each child pass becomes one pass of the run (marked
 * `interrupted` when it never closed: a crashed child still counts what it persisted). The coordinator
 * calls this before it forks (a crashed earlier pass's leftovers) and after its children exit.
 * Unreadable files fail closed. Returns the run's total.
 * @param {string} progressDir @param {{ capBytes?: number | null }} [opts] the run's cap, recorded in its ledger
 */
export function mergeProcessTrafficLedgers (progressDir, { capBytes = null } = {}) {
  const main = readEgressTraffic(progressDir, { strict: true })
  const children = fs.existsSync(progressDir) ? fs.readdirSync(progressDir).filter(name => PROCESS_TRAFFIC_FILE_PATTERN.test(name)).sort() : []
  if (!children.length) return { totalWireBytes: main.totalWireBytes, merged: 0 }
  let total = main.totalWireBytes
  const passes = [...main.passes]
  let runCap = capBytes
  for (const name of children) {
    const child = readEgressTraffic(progressDir, { strict: true, file: name })
    total += child.totalWireBytes
    for (const pass of child.passes) {
      passes.push({ ...pass, process: name.replace(/^egress-traffic\.|\.json$/g, ''), ...(pass && typeof pass === 'object' && pass.endedAt == null ? { interrupted: true } : {}) })
    }
    const raw = readJsonFile(path.join(progressDir, name))
    if (runCap == null && Number.isSafeInteger(raw?.runCapBytes)) runCap = raw.runCapBytes
  }
  const prior = readJsonFile(path.join(progressDir, STRICT_EGRESS_TRAFFIC_FILE))
  const out = { version: STRICT_EGRESS_TRAFFIC_VERSION, capBytes: runCap ?? prior?.capBytes ?? null, totalWireBytes: total,
    updatedAt: new Date().toISOString(), passes }
  const file = path.join(progressDir, STRICT_EGRESS_TRAFFIC_FILE)
  const temp = `${file}.${process.pid}.tmp`
  const fd = fs.openSync(temp, 'w')
  try {
    fs.writeFileSync(fd, `${JSON.stringify(out, null, 2)}\n`)
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  fs.renameSync(temp, file)
  for (const name of children) fs.unlinkSync(path.join(progressDir, name))
  return { totalWireBytes: total, merged: children.length }
}

// ---------------------------------------------------------------- adaptive back-off (S4)

/**
 * Speed pass S4: when nyaa's 429 / 5xx / timeout rate over a sliding window of pooled nyaa attempts
 * rises clearly above its baseline, the run lowers its number of ACTIVE egress IPs (and, through
 * `activeFraction`, the shows it keeps in flight) one step at a time, and raises it again one step
 * only after a clean window. Every change is logged and kept in the pool summary (the ledger). It
 * only changes which IPs carry requests and when: every request is still retried until served, so
 * no decision depends on it.
 *
 * Baseline from recorded traffic: the pooled smoke 50f40783 had 0 throttled or timed-out nyaa
 * attempts in 232 (the serial laptop run 0 in 236), so 2 % is a generous baseline; a window trips at
 * 10 % (5x) with at least 4 failures in at least 20 attempts. A clean window is a full window
 * (60 attempts) at or under the baseline. A step is a quarter of the pool (5 IPs of 20).
 */
export const STRICT_EGRESS_ADAPTIVE = Object.freeze({
  windowAttempts: 60, minAttempts: 20, minFailures: 4, tripRate: 0.10, baselineRate: 0.02, stepFraction: 0.25
})

/** @param {{ size: number, config?: typeof STRICT_EGRESS_ADAPTIVE, now?: () => number, log?: (line: string) => void }} opts */
export function createEgressAdaptiveControl ({ size, config = STRICT_EGRESS_ADAPTIVE, now = Date.now, log = () => {} }) {
  let active = size
  let window = []
  let throttles = 0
  /** Attempts noted since the last step down (a throttle steps down at most once per `minAttempts`). */
  let sinceStepDown = Infinity
  const changes = []
  const listeners = new Set()
  const step = Math.max(1, Math.ceil(size * config.stepFraction))
  const change = (to, why, failures, attempts) => {
    const from = active
    active = to
    window = []
    if (to < from) sinceStepDown = 0
    const record = { at: new Date(now()).toISOString(), from, to, size, reason: why, failures, attempts }
    changes.push(record)
    log(`[egress-adapt] nyaa not served ${failures}/${attempts} over the window (${why}): active IPs ${from} -> ${to} of ${size}`)
    for (const listener of listeners) { try { listener(record) } catch (_) {} }
  }
  return {
    get active () { return active },
    get size () { return size },
    /** The share of the pool in use (the scan scales its shows in flight by it). */
    get activeFraction () { return active / size },
    onChange (listener) { listeners.add(listener); return () => listeners.delete(listener) },
    /**
     * A throttle (a 429 or a Retry-After) on any IP, this process's or (relayed) another's: one step down
     * at once, without waiting for the window to fill. A burst of throttles steps once per `minAttempts`
     * attempts noted since the last change (the window restarts at each change), so one event does not
     * drive the pool to a single IP; a throttle that persists keeps stepping down.
     */
    throttle () {
      throttles++
      if (active <= 1 || sinceStepDown < config.minAttempts) return false
      const failures = window.reduce((sum, value) => sum + value, 0)
      change(Math.max(1, active - step), 'throttled (429 or Retry-After)', failures, window.length)
      return true
    },
    /** One pooled nyaa attempt: `failed` is not served (429, 5xx, a backend error, a timeout ...); a served answer is a success. */
    note (failed) {
      sinceStepDown++
      window.push(failed ? 1 : 0)
      if (window.length > config.windowAttempts) window.shift()
      const failures = window.reduce((sum, value) => sum + value, 0)
      const attempts = window.length
      if (active > 1 && attempts >= config.minAttempts && failures >= config.minFailures && failures / attempts >= config.tripRate) {
        change(Math.max(1, active - step), `above ${Math.round(config.tripRate * 100)} %`, failures, attempts)
      } else if (active < size && attempts >= config.windowAttempts && failures / attempts <= config.baselineRate) {
        change(Math.min(size, active + step), `clean window at or under ${Math.round(config.baselineRate * 100)} %`, failures, attempts)
      }
    },
    summary: () => ({ active, size, step, throttles, config: { ...config }, changes: changes.map(row => ({ ...row })) })
  }
}

// ---------------------------------------------------------------- the pool, per show

/**
 * @param {object} opts
 * @param {'decodo-dc' | 'simulated'} opts.kind
 * @param {number} opts.size K egresses
 * @param {number} [opts.firstPort] the first port of this process's range (disjoint ranges per process)
 * @param {number} [opts.trafficCapBytes]
 * @param {number} [opts.trafficUsedBytes] what earlier passes of this run carried (tests; a probe passes `trafficLedgerDir`)
 * @param {string} [opts.trafficLedgerDir] the run's progress directory: read the ledger (fail closed) and persist it as the meter grows
 * @param {string} [opts.credentialsPath]
 * @param {string | false} [opts.leaseDir] machine-wide port leases (default for real `decodo-dc` credentials:
 *   `defaultEgressLeaseDir`; `false` = none). Test seams (`credentials`) take no lease unless given one.
 * @param {(url: string, init: any) => Promise<Response>} opts.rawFetch direct fetch, for a redirect off the pooled hosts
 * @param {number} [opts.attemptTimeoutMs] the transport's own per-attempt timeout (the pool's is a little longer)
 * @param {Function} [opts.requestImpl] test seam (decodo-dc only)
 * @param {Function} [opts.dispatcherFactory] test seam
 * @param {object} [opts.credentials] test seam (fake values)
 * @param {number} [opts.retireAfter] consecutive proxy failures that retire an egress (the pool's default)
 * @param {boolean | null} [opts.learnExitAddresses] learn each egress's exit address at start (F2); default: a real
 *   `decodo-dc` pool does, a test pool (injected credentials) and the simulated pool do not
 */
export async function createStrictEgress ({
  kind, size, firstPort, ports = null, heldLeases = null, trafficCapBytes = DEFAULT_TRAFFIC_CAP_BYTES, trafficUsedBytes = 0,
  trafficLedgerDir = null, trafficLedgerFile = STRICT_EGRESS_TRAFFIC_FILE, trafficRunCapBytes = null, credentialsPath,
  leaseDir = undefined, rawFetch, attemptTimeoutMs = 30000, requestImpl, dispatcherFactory, credentials, retireAfter,
  adaptive = STRICT_EGRESS_ADAPTIVE, log = () => {}, learnExitAddresses = null
}) {
  if (!STRICT_EGRESS_KINDS.includes(kind)) throw new Error(`--egress-pool must be one of ${STRICT_EGRESS_KINDS.join(', ')}`)
  if (typeof rawFetch !== 'function') throw new Error('strict_egress_raw_fetch_required')
  if (ports != null && (!Array.isArray(ports) || !ports.length)) throw new Error('strict_egress_ports_invalid')
  // A pass that keeps the run's own ledger (a single-process pass, possibly resuming a multi-process run
  // whose coordinator crashed) first folds in any child ledger a crashed pass left behind (fail closed), so
  // its cap counts what those children carried. A child (S2) keeps its own file; its coordinator folds it.
  if (trafficLedgerDir && trafficLedgerFile === STRICT_EGRESS_TRAFFIC_FILE) {
    const { merged } = mergeProcessTrafficLedgers(trafficLedgerDir, { capBytes: trafficCapBytes })
    if (merged) log(`[egress] folded ${merged} child traffic ledger(s) of an earlier multi-process pass into the run's ledger`)
  }
  const ledger = trafficLedgerDir ? openEgressTrafficLedger(trafficLedgerDir, { capBytes: trafficCapBytes, file: trafficLedgerFile, runCapBytes: trafficRunCapBytes }) : null
  const usedBytes = ledger ? ledger.earlierBytes : trafficUsedBytes
  const common = { trafficCapBytes, trafficUsedBytes: usedBytes, maxAttempts: 1,
    attemptTimeoutMs: attemptTimeoutMs + 5000, ...(retireAfter != null ? { retireAfter } : {}) }
  const layout = ports ? { ports: ports.map(Number) } : { size, ...(firstPort != null ? { firstPort } : {}) }
  let pool
  let leases = null
  if (kind === 'simulated') {
    const simulator = globalThis[STRICT_EGRESS_SIMULATOR]
    if (!simulator || typeof simulator.requestImpl !== 'function') {
      throw new Error('--egress-pool simulated runs only inside the fake-network harness (no egress simulator installed)')
    }
    pool = await createEgressPool({ ...common, ...layout, credentials: SIMULATED_CREDENTIALS, requestImpl: simulator.requestImpl,
      dispatcherFactory: ({ label }) => Object.freeze({ simulatedEgress: label }) })
  } else {
    // Real IPs: one pooled run per IP on this machine (a test seam takes a lease only when given a directory).
    const dir = leaseDir === false ? null : leaseDir || (credentials ? null : defaultEgressLeaseDir(credentialsPath))
    let poolLayout = layout
    if (dir && heldLeases) {
      // S2: a child process runs on the block its coordinator leased (checked, never re-leased).
      if (!ports) throw new Error('strict_egress_held_leases_need_ports')
      assertEgressPortLeasesHeld({ dir, ports: layout.ports, token: heldLeases.token, pid: heldLeases.pid })
    } else if (dir && !ports && firstPort == null) {
      // S3: no explicit range: lease the next free block (consecutive runs and passes use different IPs).
      leases = allocateEgressPortBlock({ dir, size, range: egressPortRange({ credentialsPath, credentials }) })
      poolLayout = { ports: [...leases.ports] }
    }
    try {
      pool = await createEgressPool({ ...common, ...poolLayout, credentialsPath, requestImpl, dispatcherFactory, credentials })
    } catch (error) {
      leases?.release()
      throw error
    }
    if (dir && !leases && !heldLeases) {
      try {
        leases = acquireEgressPortLeases({ dir, ports: pool.labels.map(label => Number(label.slice(3))) })
      } catch (error) {
        await pool.close()
        throw error
      }
    }
  }
  // S4: the active share of the pool (all of it unless nyaa starts throttling).
  const adaptiveControl = adaptive ? createEgressAdaptiveControl({ size: pool.labels.length, config: adaptive, log }) : null
  /** @type {null | { code: string }} */
  let stopped = null
  const stopListeners = new Set()
  const persistTraffic = (force = false) => {
    try { ledger?.note(pool.meter.totalBytes, { force }) } catch (_) {}
  }
  const markStop = (code) => {
    if (!stopped) {
      stopped = { code }
      persistTraffic(true)
      for (const listener of stopListeners) { try { listener(stopped) } catch (_) {} }
    }
    return stopError(code)
  }
  const persistTimer = ledger ? setInterval(() => persistTraffic(false), TRAFFIC_PERSIST_TIMER_MS) : null
  persistTimer?.unref?.()
  persistTraffic(true)

  // Earlier passes of this run already used up its traffic cap: stopped before any request.
  if (pool.meter.capReached) markStop(EGRESS_TRAFFIC_CAP)

  // Fix pass 2 (F2): learn each egress's exit address once (one ip.decodo.com request through it), in
  // memory only, so an answer is refused only when it holds one of the pool's own exit addresses. A real
  // pool learns by default; a test pool (injected credentials) only when asked; the simulated pool never
  // (it has no exit). The probe learns eagerly before its first show (`learnExitAddresses`); otherwise it
  // happens before the first pooled request, so a pass that never needs the pool (a pinned rerun served
  // from its store) sends nothing. Only labels and counts are logged.
  // Fix pass 3: fail closed. An egress whose exit address could not be learned is taken out of service
  // before any pooled request (its answers could not be checked for its own address); when none was
  // learned, or the lookup itself failed, the pool is stopped (EGRESS_POOL_EXHAUSTED, resumable). The
  // strict any-IP-literal check remains only for pools that never learn (test pools, the simulator).
  const learn = (learnExitAddresses ?? (kind === EGRESS_POOL_KIND && !credentials)) && kind !== 'simulated'
  /** @type {Promise<void> | null} */
  let exitLearning = null
  const ensureExitAddresses = () => {
    if (!learn) return null
    exitLearning ||= (async () => {
      try {
        const { learned, unknown } = await pool.learnExitAddresses()
        for (const label of unknown) pool.retireEgress(label)
        log(`[egress] exit addresses learned for ${learned.length}/${learned.length + unknown.length} egress(es) (in memory only)` +
          (unknown.length ? `; not learned, taken out of service: ${unknown.join(',')}` : ''))
        if (!learned.length) {
          log('[egress] no egress exit address could be learned: the pool is stopped')
          markStop(EGRESS_POOL_EXHAUSTED)
        }
      } catch (error) {
        if (error?.code === EGRESS_TRAFFIC_CAP) markStop(EGRESS_TRAFFIC_CAP)
        else {
          log(`[egress] exit-address lookup failed (${/^[A-Z_]{3,40}$/.test(String(error?.code || '')) ? error.code : 'EGRESS_UNKNOWN'}): the pool is stopped`)
          markStop(EGRESS_POOL_EXHAUSTED)
        }
      }
    })()
    return exitLearning
  }

  /** One pooled wire attempt (redirects on pooled hosts stay on the egress). */
  async function send ({ url, method, headers, signal, label, maxResponseBytes, onStart }) {
    try {
      return await pool.request({ url, method, headers, signal, egress: label, maxAttempts: 1, kind: 'text',
        ...(Number.isSafeInteger(maxResponseBytes) && maxResponseBytes > 0 ? { maxResponseBytes } : {}),
        ...(typeof onStart === 'function' ? { onStart } : {}) })
    } catch (error) {
      if (error?.code === EGRESS_TRAFFIC_CAP || error?.code === EGRESS_POOL_EXHAUSTED) throw markStop(error.code)
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : Object.assign(new Error('aborted'), { name: 'AbortError' })
      const code = /^[A-Z_]{3,40}$/.test(String(error?.code || '')) ? error.code : 'EGRESS_UNKNOWN'
      const cause = /^[A-Za-z_][A-Za-z0-9_]{1,40}$/.test(String(error?.causeCode || '')) ? `:${error.causeCode}` : ''
      // An answer over the size limit is final, exactly as on the direct path (`response_too_large`).
      if (code === EGRESS_RESPONSE_TOO_LARGE) {
        throw Object.assign(new Error(`egress_failed:${code}:response_too_large`), { servedRetryable: false, egressCode: code })
      }
      // A proxy-level failure, a timeout or a retired egress: the transport retries the request
      // (re-bound after a retirement); a request the pool refuses outright is not retried.
      throw Object.assign(new Error(`egress_failed:${code}${cause}`), {
        servedRetryable: code !== EGRESS_BAD_REQUEST && code !== EGRESS_ABORTED, egressCode: code
      })
    } finally {
      persistTraffic(false)
    }
  }

  /**
   * Whether a pooled answer would carry a pool exit address (or a credential) into the store. Fix pass 2
   * (F2): once the egress's exit address is known, only the pool's own exit addresses count, as whole
   * tokens, in the stored headers and in the body of ANY status (nyaa's "404 Not Found :: Nyaa" title, a
   * tracker URL or a version string is an ordinary answer). A pool that learns never sends through an
   * egress it has not learned (fix pass 3: taken out of service); a pool that never learns (a test pool,
   * the simulator) keeps the strict check (any IP literal in a stored header or a non-2xx body).
   * @param {any} result @param {string} label
   */
  function carriesAddress (result, label) {
    const exact = typeof pool.exitAddressKnown === 'function' && pool.exitAddressKnown(label)
    const refused = (text) => typeof pool.answerCarriesAddress === 'function' ? pool.answerCarriesAddress(text, label) : !pool.isClean(text)
    for (const name of STORED_HEADER_NAMES) {
      const value = result.headers?.[name]
      if (value != null && refused(Array.isArray(value) ? value.join(', ') : String(value))) return true
    }
    const status = Number(result.status)
    if (!exact && status >= 200 && status <= 299) return false
    return refused(Buffer.from(result.body || []).toString('latin1'))
  }

  function toResponse (result, url) {
    const headers = new Headers()
    for (const [name, value] of Object.entries(result.headers || {})) {
      if (DROPPED_RESPONSE_HEADERS.has(name.toLowerCase()) || value == null) continue
      for (const item of Array.isArray(value) ? value : [value]) headers.append(name, String(item))
    }
    const status = Number(result.status)
    const response = new Response(NULL_BODY_STATUSES.has(status) ? null : result.body, { status, headers })
    Object.defineProperty(response, 'url', { value: url })
    return response
  }

  /** The live egresses in use now: the first `adaptive.active` of the live ones (S4), in label order. */
  const activeLabels = () => {
    const live = pool.liveLabels
    const limit = adaptiveControl ? Math.max(1, Math.min(adaptiveControl.active, live.length)) : live.length
    return live.slice(0, limit)
  }

  /**
   * S1: the egresses a pooled request to `host` may go out through, as a function the run's pacer
   * re-reads whenever it looks (retirements and S4 changes apply to requests already queued); the
   * pacer grants the one that can start soonest. null: `host` is not pooled (direct). Any free IP
   * serves the next request; which one is only the egress label (no decision, no store key).
   * @param {string} host
   */
  function choices (host) {
    if (!routeFor(host)) return null
    if (stopped) throw stopError(stopped.code)
    if (!pool.liveLabels.length) throw markStop(EGRESS_POOL_EXHAUSTED)
    return activeLabels
  }

  /**
   * S4: one pooled attempt's outcome. Only nyaa/sukebei attempts feed the adaptive window: a 429, a
   * 5xx or a timeout is a failure, any other answer a success; an attempt that never reached the
   * origin (a proxy failure) is neither.
   * @param {{ host: string, status?: number | null, timeout?: boolean }} outcome
   */
  function noteOutcome ({ host, status = null, timeout = false, served = null, throttled = false } = {}) {
    if (!adaptiveControl || routeFor(host)?.lane !== 'nyaa') return
    const code = Number(status)
    // A throttle (429 / Retry-After) on any IP is a run-wide signal: one step down at once.
    if (throttled || code === 429) adaptiveControl.throttle()
    if (timeout) adaptiveControl.note(true)
    else if (Number.isSafeInteger(code) && code > 0) {
      // The transport says whether the origin served the attempt (a backend-error 400, a challenge or an
      // unparsable 200 are not served either); a caller that does not say counts 429 and 5xx.
      adaptiveControl.note(served === false || (served == null && (code === 429 || code >= 500)))
    }
  }

  /** @param {number} showId */
  function forShow (showId) {
    const id = Number(showId)
    if (!Number.isSafeInteger(id) || id < 0) throw new Error('strict_egress_show_id_invalid')
    return Object.freeze({
      showId: id,
      choices,
      noteOutcome,
      /** Whether `label` is still a live egress of the pool (a request pinned to a retired one moves). */
      isLive: (label) => pool.liveLabels.includes(String(label)),
      /** Legacy binding (`showId mod K`): the transport now takes `choices` (S1); kept for older callers. */
      route (host) {
        if (!routeFor(host)) return null
        if (stopped) throw stopError(stopped.code)
        try {
          return pool.bindingFor(id)
        } catch (error) {
          if (error?.code === EGRESS_POOL_EXHAUSTED) throw markStop(error.code)
          throw error
        }
      },
      /**
       * One attempt through `label`. Follows redirects like fetch (`redirect: 'follow'`, the default):
       * a hop to a pooled https host stays on the egress; any other hop leaves the pool and is fetched
       * direct by `directHop` (the caller paces it as its own host's request), else `rawFetch`.
       * @param {{ url: string, method?: string, headers?: Record<string, string>, redirect?: string, signal?: AbortSignal,
       *   label: string, maxResponseBytes?: number, onStart?: () => void, directHop?: (url: string, init: any) => Promise<Response> }} request
       */
      async fetch ({ url, method = 'GET', headers = {}, redirect = 'follow', signal, label, maxResponseBytes, onStart, directHop }) {
        await ensureExitAddresses()
        if (stopped) throw stopError(stopped.code)
        // Fix pass 3 (fail closed): a learning pool never sends through an egress it has not learned (the
        // learning phase retired it; a request granted it before then moves, like any retired egress).
        if (learn && !pool.exitAddressKnown(String(label))) {
          throw Object.assign(new Error(`egress_failed:${EGRESS_RETIRED}`), { servedRetryable: true, egressCode: EGRESS_RETIRED })
        }
        let current = String(url)
        for (let hop = 0; ; hop++) {
          const result = await send({ url: current, method, headers, signal, label, maxResponseBytes, onStart })
          const location = result.headers?.location
          if (redirect === 'manual' || !REDIRECT_STATUSES.has(Number(result.status)) || !location) {
            if (carriesAddress(result, label)) {
              // Fix pass 3: whether the refused answer was itself a throttle (a 429 / 5xx / Retry-After page
              // naming the IP): the transport then keeps the request on this IP (no rotation around a throttle).
              const code = Number(result.status)
              const egressThrottle = code === 429 || code >= 500 || result.headers?.['retry-after'] != null
              throw Object.assign(new Error(`egress_failed:${STRICT_EGRESS_IP_IN_ANSWER}${egressThrottle ? ':throttle' : ''}`), { servedRetryable: true,
                egressCode: STRICT_EGRESS_IP_IN_ANSWER, egressThrottle })
            }
            return toResponse(result, current)
          }
          if (redirect === 'error') throw Object.assign(new TypeError('fetch failed: redirect'), { servedRetryable: false })
          // As fetch: past its redirect limit a request fails (a network error), it never returns the 3xx.
          if (hop >= MAX_REDIRECTS) throw Object.assign(new TypeError('fetch failed'), { cause: new Error('redirect count exceeded') })
          const next = new URL(String(Array.isArray(location) ? location[0] : location), current).href
          const nextUrl = new URL(next)
          if (!routeFor(nextUrl.hostname) || nextUrl.protocol !== 'https:') {
            const init = { method, headers, signal, redirect }
            return typeof directHop === 'function' ? directHop(next, init) : rawFetch(next, init)
          }
          current = next
        }
      }
    })
  }

  function poolSummary () {
    const { version: poolVersion, kind: _poolKind, ...rest } = pool.summary()
    return { version: STRICT_EGRESS_VERSION, poolVersion, kind, ...rest, stopped, choice: 'soonest_free_egress',
      adaptive: adaptiveControl ? adaptiveControl.summary() : null }
  }

  return Object.freeze({
    kind,
    size,
    get stopped () { return stopped },
    onStop (listener) { stopListeners.add(listener); return () => stopListeners.delete(listener) },
    get labels () { return pool.labels },
    get leasedPorts () { return leases ? leases.ports : null },
    /** F2: learn the exit addresses now (otherwise before the first pooled request); resolves when done. */
    learnExitAddresses: () => ensureExitAddresses() || Promise.resolve(),
    /** S4: the adaptive control (null when off): `active`, `activeFraction`, `onChange`. */
    adaptive: adaptiveControl,
    choices,
    noteOutcome,
    forShow,
    // The pool's own summary names its version (`poolVersion`) and real kind; this file's version and kind win.
    summary: () => poolSummary(),
    get meter () { return pool.meter },
    /** The run's earlier passes' bytes and interrupted passes (from the ledger), for the log. */
    ledger: ledger ? Object.freeze({ file: ledger.file, earlierBytes: ledger.earlierBytes, interruptedPasses: ledger.interruptedPasses }) : null,
    /** Write the ledger now (synchronously): the probe's signal handler calls this before exiting. */
    persistTrafficSync: () => persistTraffic(true),
    /**
     * End this pass: persist its total and summary in the ledger (when there is one), release the
     * port leases and close the pool. `extra` joins the summary (the torrent store, the SeaDex listing).
     * @param {Record<string, unknown>} [extra]
     */
    async close (extra = {}) {
      if (persistTimer) clearInterval(persistTimer)
      let written = null
      try {
        if (ledger) written = ledger.close(pool.meter.totalBytes, { ...poolSummary(), ...extra })
      } finally {
        leases?.release()
        await pool.close()
      }
      return written
    }
  })
}

/**
 * Record one pass's pool summary (labels and byte counts only) and the run's running total, for a
 * pool opened without a ledger directory (tests).
 * @param {string} progressDir @param {any} summary `createStrictEgress().summary()` @param {{ startedAt: string, endedAt: string }} pass
 */
export function writeEgressTraffic (progressDir, summary, pass) {
  const earlier = readEgressTraffic(progressDir, { strict: true })
  const out = {
    version: STRICT_EGRESS_TRAFFIC_VERSION,
    capBytes: summary?.meter?.capBytes ?? null,
    totalWireBytes: summary?.meter?.totalWireBytes ?? earlier.totalWireBytes,
    passes: [...earlier.passes, { ...pass, summary }]
  }
  const file = path.join(progressDir, STRICT_EGRESS_TRAFFIC_FILE)
  const temp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temp, `${JSON.stringify(out, null, 2)}\n`)
  fs.renameSync(temp, file)
  return out
}

/**
 * The transport's view of the cross-run `.torrent` store, for immutable torrent-file URLs only (a
 * nyaa or sukebei download, `immutableTorrentUrl`): `lookup(url)` returns the bytes that URL served
 * before (verified against the info hash it served, on every read), `remember(url, bytes)` keeps a
 * served body under its own info hash. It is keyed by the URL, never by the hash a caller hopes
 * for, so it serves exactly what the network would: a caller that expects another torrent still
 * gets (and refuses) this one. Every failure is swallowed: the store only saves traffic.
 *
 * Deviation (documented, owner C2 "each .torrent crosses the pool once across ALL runs"): a torrent
 * deleted from nyaa after an earlier run stored it is still answered 200 from here; the transport
 * records such an answer as `store.from: 'torrent-store'`. Existence is decided by the walk's own
 * fresh nyaa view check, never by this store. Root: `opts.root` (the probe's `--torrent-store`),
 * else `SHIRU_TORRENT_STORE`, else the shared `D:/Projekty/Shiru/.local/torrent-store`; a run family
 * that must not share history with other runs gives its own root.
 * @param {{ root?: string }} [opts]
 */
export function createStrictTorrentCache ({ root = undefined } = {}) {
  // No root: `createTorrentStore`'s own default (SHIRU_TORRENT_STORE, else the shared store).
  const store = createTorrentStore(root ? { root } : {})
  const counters = { lookups: 0, hits: 0, remembered: 0, notTorrent: 0 }
  return Object.freeze({
    root: store.root,
    /** Whether a request is an immutable torrent-file URL this cache can serve or keep. */
    candidate (url) { return immutableTorrentUrl(url) },
    /** @param {string} url @returns {Promise<null | { infoHash: string, bytes: Buffer }>} */
    async lookup (url) {
      counters.lookups++
      try {
        const key = await store.lookupUrl(url)
        if (!key) return null
        const bytes = await store.get(key)
        if (!bytes) return null
        counters.hits++
        return { infoHash: key, bytes }
      } catch (_) { return null }
    },
    /** @param {string} url @param {Uint8Array} bytes */
    async remember (url, bytes) {
      if (!immutableTorrentUrl(url)) return false
      try {
        let hashes
        try { hashes = torrentInfoHashes(Buffer.from(bytes)) } catch (_) { counters.notTorrent++; return false }
        const key = hashes.v1 || hashes.v2
        await store.put(key, bytes)
        await store.recordUrl(url, key)
        counters.remembered++
        return true
      } catch (_) { return false }
    },
    summary: () => ({ root: store.root, ...counters, store: store.summary() })
  })
}
