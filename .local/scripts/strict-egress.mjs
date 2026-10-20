/*
 * The strict benchmark's egress pool wiring (SPEC-CONCURRENCY.md C2). Benchmark only: the Electron
 * app and the default cascade never import this file (scripts/egress-pool-app-isolation-selftest.mjs
 * proves it); `library-search-audit.mjs` loads it only for `--egress-pool`.
 *
 * - `createStrictEgress` opens the pool (`egress-pool.mjs`): `decodo-dc` reads the gitignored
 *   credentials file; `simulated` exists only inside the fake-network harness, which installs a
 *   simulator under `STRICT_EGRESS_SIMULATOR` (without one it refuses to start, so a live run can
 *   never send pooled traffic out of the laptop's own IP).
 * - `forShow(showId)` is one show's binding: `route(host)` names the egress its pooled requests go
 *   out through (`dc-<port>`: `showId mod K`, moved deterministically when an egress retires) and
 *   `fetch()` sends one attempt through it, returning a fetch `Response`. The transport keeps its
 *   own served retry policy, store and per-egress pacing; the pool makes ONE wire attempt per call.
 * - A traffic cap or an exhausted pool is a run stop: the call throws `STRICT_EGRESS_STOP` (the row
 *   is deferred, never decided), `stopped` is set and the scan launches no new show.
 * - `createStrictTorrentCache` adapts the cross-run `.torrent` store (`torrent-store.mjs`) for the
 *   transport: a torrent crosses the pool once across all runs.
 *
 * Secrets: only egress labels leave this file; error messages are rebuilt from error codes.
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  createEgressPool, routeFor, EGRESS_POOL_KIND, EGRESS_TRAFFIC_CAP, EGRESS_POOL_EXHAUSTED, EGRESS_BAD_REQUEST,
  EGRESS_ABORTED, DEFAULT_TRAFFIC_CAP_BYTES
} from './egress-pool.mjs'
import { createTorrentStore, torrentInfoHashes, immutableTorrentUrl, DEFAULT_TORRENT_STORE_ROOT } from './torrent-store.mjs'

export const STRICT_EGRESS_VERSION = 'strict-egress-v1'
export const STRICT_EGRESS_KINDS = Object.freeze([EGRESS_POOL_KIND, 'simulated'])
/** The fake-network harness installs `{ requestImpl }` here; nothing else ever does. */
export const STRICT_EGRESS_SIMULATOR = Symbol.for('shiru.benchmark.egressSimulator')
/** `<progress>/egress-traffic.json`: the run's wire bytes through the pool, across its passes. */
export const STRICT_EGRESS_TRAFFIC_FILE = 'egress-traffic.json'
/** The probe's exit code when the pool stopped the run (traffic cap or every egress retired). */
export const STRICT_EGRESS_STOP_EXIT_CODE = 76
export const STRICT_EGRESS_STOP = 'STRICT_EGRESS_STOP'
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])
const MAX_REDIRECTS = 5
/** Response headers a decoded body no longer matches. */
const DROPPED_RESPONSE_HEADERS = new Set(['content-encoding', 'content-length', 'transfer-encoding'])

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

/**
 * @param {object} opts
 * @param {'decodo-dc' | 'simulated'} opts.kind
 * @param {number} opts.size K egresses
 * @param {number} [opts.trafficCapBytes]
 * @param {number} [opts.trafficUsedBytes] what earlier passes of this run carried
 * @param {string} [opts.credentialsPath]
 * @param {(url: string, init: any) => Promise<Response>} opts.rawFetch direct fetch, for a redirect off the pooled hosts
 * @param {number} [opts.attemptTimeoutMs] the transport's own per-attempt timeout (the pool's is a little longer)
 * @param {Function} [opts.requestImpl] test seam (decodo-dc only)
 * @param {Function} [opts.dispatcherFactory] test seam
 * @param {object} [opts.credentials] test seam (fake values)
 * @param {number} [opts.retireAfter] consecutive proxy failures that retire an egress (the pool's default)
 */
export async function createStrictEgress ({
  kind, size, trafficCapBytes = DEFAULT_TRAFFIC_CAP_BYTES, trafficUsedBytes = 0, credentialsPath, rawFetch,
  attemptTimeoutMs = 30000, requestImpl, dispatcherFactory, credentials, retireAfter
}) {
  if (!STRICT_EGRESS_KINDS.includes(kind)) throw new Error(`--egress-pool must be one of ${STRICT_EGRESS_KINDS.join(', ')}`)
  if (typeof rawFetch !== 'function') throw new Error('strict_egress_raw_fetch_required')
  const common = { size, trafficCapBytes, trafficUsedBytes, maxAttempts: 1, attemptTimeoutMs: attemptTimeoutMs + 5000,
    ...(retireAfter != null ? { retireAfter } : {}) }
  let pool
  if (kind === 'simulated') {
    const simulator = globalThis[STRICT_EGRESS_SIMULATOR]
    if (!simulator || typeof simulator.requestImpl !== 'function') {
      throw new Error('--egress-pool simulated runs only inside the fake-network harness (no egress simulator installed)')
    }
    pool = await createEgressPool({ ...common, credentials: SIMULATED_CREDENTIALS, requestImpl: simulator.requestImpl,
      dispatcherFactory: ({ label }) => Object.freeze({ simulatedEgress: label }) })
  } else {
    pool = await createEgressPool({ ...common, credentialsPath, requestImpl, dispatcherFactory, credentials })
  }
  /** @type {null | { code: string }} */
  let stopped = null
  const stopListeners = new Set()
  const markStop = (code) => {
    if (!stopped) {
      stopped = { code }
      for (const listener of stopListeners) { try { listener(stopped) } catch (_) {} }
    }
    return stopError(code)
  }

  // Earlier passes of this run already used up its traffic cap: stopped before any request.
  if (pool.meter.capReached) markStop(EGRESS_TRAFFIC_CAP)

  /** One pooled wire attempt (redirects on pooled hosts stay on the egress). */
  async function send ({ url, method, headers, signal, label }) {
    try {
      return await pool.request({ url, method, headers, signal, egress: label, maxAttempts: 1, kind: 'text' })
    } catch (error) {
      if (error?.code === EGRESS_TRAFFIC_CAP || error?.code === EGRESS_POOL_EXHAUSTED) throw markStop(error.code)
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : Object.assign(new Error('aborted'), { name: 'AbortError' })
      const code = /^[A-Z_]{3,40}$/.test(String(error?.code || '')) ? error.code : 'EGRESS_UNKNOWN'
      const cause = /^[A-Za-z_][A-Za-z0-9_]{1,40}$/.test(String(error?.causeCode || '')) ? `:${error.causeCode}` : ''
      // A proxy-level failure, a timeout or a retired egress: the transport retries the request
      // (re-bound after a retirement); a request the pool refuses outright is not retried.
      throw Object.assign(new Error(`egress_failed:${code}${cause}`), {
        servedRetryable: code !== EGRESS_BAD_REQUEST && code !== EGRESS_ABORTED, egressCode: code
      })
    }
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

  /** @param {number} showId */
  function forShow (showId) {
    const id = Number(showId)
    if (!Number.isSafeInteger(id) || id < 0) throw new Error('strict_egress_show_id_invalid')
    return Object.freeze({
      showId: id,
      /** The egress label this show's request to `host` goes out through, or null (not pooled: direct). */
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
       * a hop to a pooled host stays on the egress, any other hop goes direct.
       * @param {{ url: string, method?: string, headers?: Record<string, string>, redirect?: string, signal?: AbortSignal, label: string }} request
       */
      async fetch ({ url, method = 'GET', headers = {}, redirect = 'follow', signal, label }) {
        let current = String(url)
        for (let hop = 0; ; hop++) {
          const result = await send({ url: current, method, headers, signal, label })
          const location = result.headers?.location
          if (redirect === 'manual' || !REDIRECT_STATUSES.has(Number(result.status)) || !location || hop >= MAX_REDIRECTS) {
            return toResponse(result, current)
          }
          if (redirect === 'error') throw Object.assign(new TypeError('fetch failed: redirect'), { servedRetryable: false })
          const next = new URL(String(Array.isArray(location) ? location[0] : location), current).href
          if (!routeFor(new URL(next).hostname) || new URL(next).protocol !== 'https:') {
            const direct = await rawFetch(next, { method, headers, signal, redirect })
            return direct
          }
          current = next
        }
      }
    })
  }

  return Object.freeze({
    kind,
    size,
    get stopped () { return stopped },
    onStop (listener) { stopListeners.add(listener); return () => stopListeners.delete(listener) },
    get labels () { return pool.labels },
    forShow,
    summary: () => ({ version: STRICT_EGRESS_VERSION, kind, ...pool.summary(), stopped }),
    get meter () { return pool.meter },
    close: () => pool.close()
  })
}

/** The wire bytes earlier passes of this run carried through the pool (0 for a new run). @param {string} progressDir */
export function readEgressTraffic (progressDir) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(progressDir, STRICT_EGRESS_TRAFFIC_FILE), 'utf8'))
    const total = Number(raw?.totalWireBytes)
    return { totalWireBytes: Number.isSafeInteger(total) && total >= 0 ? total : 0, passes: Array.isArray(raw?.passes) ? raw.passes : [] }
  } catch (_) {
    return { totalWireBytes: 0, passes: [] }
  }
}

/**
 * Record one pass's pool summary (labels and byte counts only) and the run's running total.
 * @param {string} progressDir @param {any} summary `createStrictEgress().summary()` @param {{ startedAt: string, endedAt: string }} pass
 */
export function writeEgressTraffic (progressDir, summary, pass) {
  const earlier = readEgressTraffic(progressDir)
  const out = {
    version: STRICT_EGRESS_VERSION,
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
 * @param {{ root?: string }} [opts]
 */
export function createStrictTorrentCache ({ root = DEFAULT_TORRENT_STORE_ROOT } = {}) {
  const store = createTorrentStore({ root })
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
