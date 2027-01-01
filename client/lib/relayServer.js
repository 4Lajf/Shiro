/**
 * Download Server client for self-hosted pass-authenticated download servers.
 *
 * Uses Node's `node:http` / `node:https` by default so requests work identically in:
 * - Packaged Electron builds (`background.html` has `webSecurity: true` + `nodeIntegration: true`,
 *   where Chromium `window.fetch` would block cross-origin servers without CORS headers)
 * - Electron dev builds
 * - Android Capacitor (`nodejs-mobile`)
 * - Plain Node selftests
 */
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { lookup as dnsLookup } from 'node:dns/promises'
import { lstatSync } from 'node:fs'
import { link, mkdir, open, rename, stat, unlink } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { parseRelayServerInput, plainRelayError } from '@/modules/relayServerConfig.js'
import { downloadRanges, isAboutSize } from './rangeDownload.js'
import { onceFree } from './busyFiles.js'

export const RELAY_DEFAULT_TIMEOUT_MS = 20_000
export const RELAY_DOWNLOAD_STREAMS = 8
const RELAY_MIN_PARALLEL_BYTES = 16 * 1024 * 1024
const MAX_REDIRECTS = 5
const DEFAULT_POLL_INTERVAL_MS = 2_000
const DEFAULT_READY_TIMEOUT_MS = 15 * 60_000
const RELAY_DL_PATH_RX = /^\/d\/[A-Za-z0-9_-]{6,64}(?:\/\d{1,5})?$/

function canonicalHost (hostname) {
  return String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '')
}

function unwrapIpv4FromIpv6 (h) {
  const mappedDotted = /^(?:::(?:ffff:(?:0:)?)?|64:ff9b::|(?:0{1,4}:){5}ffff:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(h)
  if (mappedDotted) return mappedDotted[1]
  const mappedHex = /^(?:::(?:ffff:(?:0:)?)?|64:ff9b::|(?:0{1,4}:){5}ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h)
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16)
    const lo = parseInt(mappedHex[2], 16)
    return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`
  }
  return ''
}

export function isLoopbackHost (hostname) {
  const h = canonicalHost(hostname)
  if (!h) return true
  if (h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h === '::' || h === '0.0.0.0') return true
  if (/^(?:0{1,4}:){7}0{1,3}[01]$/.test(h)) return true
  const unwrapped = unwrapIpv4FromIpv6(h)
  if (unwrapped) return isLoopbackHost(unwrapped)
  if (/^127\./.test(h) || /^0\./.test(h)) return true
  return false
}

export function isLinkLocalHost (hostname) {
  const h = canonicalHost(hostname)
  if (!h) return false
  const unwrapped = unwrapIpv4FromIpv6(h)
  if (unwrapped) return isLinkLocalHost(unwrapped)
  if (/^169\.254\./.test(h)) return true
  if (/^fe[89ab][0-9a-f]:/i.test(h)) return true
  return false
}

export function isPrivateOrLoopbackHost (hostname) {
  const h = canonicalHost(hostname)
  if (!h) return true
  if (isLoopbackHost(h) || isLinkLocalHost(h)) return true
  if (/(?:^|\.)(?:local|lan|home|home\.arpa|internal|localdomain|corp|intranet|private|ts\.net)$/.test(h)) return true
  // IPv6 transition prefixes that can carry internal IPv4 endpoints (local NAT64, 6to4, Teredo, legacy site-local, multicast).
  if (/^64:ff9b:1:/i.test(h) || /^2002:/i.test(h) || /^2001:0?:/i.test(h) || /^fe[c-f][0-9a-f]:/i.test(h) || /^ff[0-9a-f]{2}:/i.test(h)) return true
  const unwrapped = unwrapIpv4FromIpv6(h)
  if (unwrapped) return isPrivateOrLoopbackHost(unwrapped)
  if (/^10\./.test(h) || /^192\.168\./.test(h)) return true
  const m100 = /^100\.(\d{1,3})\./.exec(h)
  if (m100 && Number(m100[1]) >= 64 && Number(m100[1]) <= 127) return true
  const m172 = /^172\.(\d{1,3})\./.exec(h)
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true
  const m198 = /^198\.(\d{1,3})\./.exec(h)
  if (m198 && (Number(m198[1]) === 18 || Number(m198[1]) === 19)) return true
  const firstOctet = /^(\d{1,3})\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.exec(h)
  if (firstOctet && Number(firstOctet[1]) >= 224) return true
  if (/^(?:fc|fd)[0-9a-f]{2}:/i.test(h)) return true
  // Single-label hostnames (e.g. `desktop-pc`, `router`, `nas`) resolve only on the local network.
  if (!h.includes(':') && !h.includes('.')) return true
  return false
}

/** For so long one address of a server is tried before the next: a network can have IPv6 that leads nowhere. */
export const ADDRESS_ATTEMPT_MS = 1_000

/**
 * The `lookup` of a connection that may only go to addresses that were checked. All of them are given: with the first alone, a server whose
 * IPv6 address cannot be reached was never asked at its IPv4 one. The name is not looked up again, so it cannot answer differently.
 * @param {Array<{ address: string, family: number }>} addresses
 */
export const lookupOf = (addresses) => (_host, opts, cb) => {
  const callback = typeof opts === 'function' ? opts : cb
  const given = addresses.map(({ address, family }) => ({ address, family }))
  if (opts && typeof opts === 'object' && opts.all) callback(null, given)
  else callback(null, given[0].address, given[0].family)
}

async function resolveNonLoopbackPinnedAddress (hostname) {
  const bare = canonicalHost(hostname)
  if (isLoopbackHost(bare) || isLinkLocalHost(bare)) {
    throw new Error('Blocked request to loopback or link-local network address')
  }
  const ipFamily = net.isIP(bare)
  if (ipFamily) return [{ address: bare, family: ipFamily }]
  const addrs = await dnsLookup(bare, { all: true, verbatim: true })
  if (!Array.isArray(addrs) || !addrs.length) {
    throw new Error(`Could not resolve host: ${bare}`)
  }
  for (const entry of addrs) {
    if (isLoopbackHost(entry?.address) || isLinkLocalHost(entry?.address)) {
      throw new Error('Blocked request to loopback or link-local network address')
    }
  }
  return addrs
}

async function resolvePublicPinnedAddress (hostname) {
  const bare = String(hostname || '').trim().replace(/^\[|\]$/g, '')
  if (isPrivateOrLoopbackHost(bare)) {
    throw new Error('Blocked redirect to private or local network address')
  }
  const ipFamily = net.isIP(bare)
  if (ipFamily) return [{ address: bare, family: ipFamily }]
  const addrs = await dnsLookup(bare, { all: true, verbatim: true })
  if (!Array.isArray(addrs) || !addrs.length) {
    throw new Error(`Could not resolve host: ${bare}`)
  }
  for (const entry of addrs) {
    if (isPrivateOrLoopbackHost(entry?.address)) {
      throw new Error('Blocked redirect to private or local network address')
    }
  }
  return addrs
}

/**
 * Classify a hostname's DNS resolution into:
 * - 'public': all resolved addresses are public internet IPs
 * - 'private': all resolved addresses are non-loopback, non-link-local private/Tailscale IPs
 * - 'loopback': all resolved addresses are loopback (only allowed when the hostname itself is syntactically loopback)
 * - 'mixed': DNS returned a mix of public and private/loopback/link-local addresses (reject)
 * - 'blocked': resolved to link-local or non-loopback hostname resolved to loopback (reject)
 */
async function classifyHostDns (hostname) {
  const bare = canonicalHost(hostname)
  if (!bare) return 'blocked'
  if (isLinkLocalHost(bare)) return 'blocked'
  const ipFamily = net.isIP(bare)
  if (ipFamily) {
    if (isLoopbackHost(bare)) return 'loopback'
    if (isPrivateOrLoopbackHost(bare)) return 'private'
    return 'public'
  }
  const syntacticallyLoopback = isLoopbackHost(bare)
  let addrs
  try {
    addrs = await dnsLookup(bare, { all: true, verbatim: true })
  } catch {
    return syntacticallyLoopback ? 'loopback' : 'blocked'
  }
  if (!Array.isArray(addrs) || !addrs.length) return 'blocked'
  let hasPublic = false
  let hasPrivate = false
  let hasLoopback = false
  for (const entry of addrs) {
    const ip = entry?.address
    if (!ip || isLinkLocalHost(ip)) return 'blocked'
    if (isLoopbackHost(ip)) hasLoopback = true
    else if (isPrivateOrLoopbackHost(ip)) hasPrivate = true
    else hasPublic = true
  }
  if (hasPublic && (hasPrivate || hasLoopback)) return 'mixed'
  if (hasLoopback) return syntacticallyLoopback ? 'loopback' : 'blocked'
  if (hasPrivate) return 'private'
  return 'public'
}

/** Places a relay download is writing right now, folded. */
const placesInUse = new Set()

/**
 * Lightweight Fetch-compatible Headers wrapper around Node's IncomingMessage headers.
 */
class NodeHeaders {
  /** @param {Record<string, string | string[] | undefined>} raw */
  constructor (raw = {}) {
    this._map = new Map()
    for (const [k, v] of Object.entries(raw || {})) {
      if (v === undefined) continue
      this._map.set(k.toLowerCase(), Array.isArray(v) ? v.join(', ') : String(v))
    }
  }
  /** @param {string} name */
  get (name) {
    return this._map.get(String(name || '').toLowerCase()) ?? null
  }
  /** @param {string} name */
  has (name) {
    return this._map.has(String(name || '').toLowerCase())
  }
}

/**
 * Wrap a Node IncomingMessage as a minimal Web ReadableStream-like object (`getReader()`)
 * compatible with both `downloadRanges` and `RemoteHttpFile`.
 * @param {import('node:http').IncomingMessage} res
 */
function toReadableStream (res) {
  let locked = false
  let ended = false
  let error = null
  /** @type {Uint8Array[]} */
  const chunks = []
  /** @type {Array<{ resolve: (v: { done: boolean, value?: Uint8Array }) => void, reject: (e: any) => void }>} */
  const waiters = []

  const flush = () => {
    while (waiters.length) {
      if (chunks.length) {
        const w = waiters.shift()
        w.resolve({ done: false, value: chunks.shift() })
        continue
      }
      if (error) {
        const w = waiters.shift()
        w.reject(error)
        continue
      }
      if (ended) {
        const w = waiters.shift()
        w.resolve({ done: true, value: undefined })
        continue
      }
      break
    }
  }

  res.on('data', (chunk) => {
    const buf = chunk instanceof Uint8Array ? chunk : Buffer.from(chunk)
    if (buf.byteLength) chunks.push(buf)
    if (chunks.length >= 16) res.pause()
    flush()
  })
  res.on('end', () => {
    ended = true
    flush()
  })
  res.on('close', () => {
    if (!ended && !error) error = new Error('Connection closed early')
    flush()
  })
  res.on('error', (err) => {
    error = err
    flush()
  })

  return {
    getReader () {
      if (locked) throw new TypeError('ReadableStream is locked')
      locked = true
      return {
        read () {
          if (chunks.length) {
            const value = chunks.shift()
            if (chunks.length < 8 && !ended && !error) res.resume()
            return Promise.resolve({ done: false, value })
          }
          if (error) return Promise.reject(error)
          if (ended) return Promise.resolve({ done: true, value: undefined })
          res.resume()
          return new Promise((resolveRead, rejectRead) => {
            waiters.push({ resolve: resolveRead, reject: rejectRead })
          })
        },
        async cancel () {
          ended = true
          chunks.length = 0
          try { res.destroy() } catch {}
          flush()
        },
        releaseLock () {
          locked = false
        }
      }
    },
    async cancel () {
      ended = true
      chunks.length = 0
      try { res.destroy() } catch {}
      flush()
    }
  }
}

/**
 * CORS-free Fetch-compatible HTTP/HTTPS client over Node's `http` / `https` modules.
 * Supports redirects, `AbortSignal`, streaming reads (`body.getReader()`), `json()`, `text()`, `arrayBuffer()`.
 * @param {string | URL} input
 * @param {{ method?: string, headers?: Record<string, string>, body?: string | Uint8Array | Buffer | null, signal?: AbortSignal }} [init]
 * @param {number} [redirectsLeft]
 */
export function nodeHttpFetch (input, init = {}, redirectsLeft = MAX_REDIRECTS) {
  return new Promise((resolveFetch, rejectFetch) => {
    const rawUrl = String(input || '')
    let parsed
    try {
      parsed = new URL(rawUrl)
    } catch {
      rejectFetch(new TypeError(`Invalid URL: ${rawUrl}`))
      return
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      rejectFetch(new TypeError(`Unsupported protocol: ${parsed.protocol}`))
      return
    }
    const signal = init?.signal
    if (signal?.aborted) {
      rejectFetch(signal.reason || new Error('Aborted'))
      return
    }

    const method = String(init?.method || 'GET').toUpperCase()
    const headers = {}
    if (init?.headers && typeof init.headers === 'object') {
      for (const [k, v] of Object.entries(init.headers)) {
        if (v !== undefined && v !== null) headers[k] = String(v)
      }
    }

    let payload = null
    if (init?.body != null && method !== 'GET' && method !== 'HEAD') {
      payload = typeof init.body === 'string'
        ? Buffer.from(init.body, 'utf8')
        : Buffer.isBuffer(init.body)
          ? init.body
          : Buffer.from(init.body)
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-length')) {
        headers['Content-Length'] = String(payload.byteLength)
      }
    }

    const transport = parsed.protocol === 'https:' ? https : http
    let settled = false
    const startRequest = (pinned = null) => {
      if (signal?.aborted) {
        if (!settled) {
          settled = true
          rejectFetch(signal.reason || new Error('Aborted'))
        }
        return
      }
      const reqOpts = { method, headers }
      if (pinned) Object.assign(reqOpts, { lookup: lookupOf(pinned), autoSelectFamily: true, autoSelectFamilyAttemptTimeout: ADDRESS_ATTEMPT_MS })
      const req = transport.request(parsed, reqOpts, (res) => {
        const status = Number(res.statusCode) || 0
        const location = res.headers?.location
        if (location && [301, 302, 303, 307, 308].includes(status) && redirectsLeft > 0) {
          res.resume()
          if (signal) signal.removeEventListener('abort', onAbort)
          let nextUrl
          let nextParsed
          try {
            nextParsed = new URL(location, parsed)
            nextUrl = nextParsed.toString()
          } catch {
            settled = true
            rejectFetch(new Error(`Invalid redirect location: ${location}`))
            return
          }
          if (nextParsed.protocol !== 'http:' && nextParsed.protocol !== 'https:') {
            settled = true
            rejectFetch(new Error(`Blocked redirect to unsupported protocol: ${nextParsed.protocol}`))
            return
          }
          if (parsed.protocol === 'https:' && nextParsed.protocol === 'http:') {
            settled = true
            rejectFetch(new Error('Blocked insecure redirect downgrade'))
            return
          }
          const nextMethod = (status === 303 || ((status === 301 || status === 302) && method === 'POST')) ? 'GET' : method
          const nextHeaders = { ...headers }
          try {
            const nextOrigin = nextParsed.origin
            if (nextOrigin !== parsed.origin) {
              for (const key of Object.keys(nextHeaders)) {
                if (/^(?:authorization|cookie|x-dashboard-token)$/i.test(key)) delete nextHeaders[key]
              }
            }
          } catch {}
          if (nextMethod === 'GET') {
            for (const key of Object.keys(nextHeaders)) {
              if (/^(?:content-length|content-type)$/i.test(key)) delete nextHeaders[key]
            }
          }
          settled = true
          ;(async () => {
            const currentHost = canonicalHost(parsed.hostname)
            const nextHost = canonicalHost(nextParsed.hostname)
            let requirePublic = Boolean(init?._requirePublic)
            let allowedPrivate = init?._allowedPrivateHost ? canonicalHost(init._allowedPrivateHost) : null
            if (!requirePublic && !allowedPrivate) {
              const currentKind = await classifyHostDns(currentHost)
              if (currentKind === 'mixed' || currentKind === 'blocked') {
                throw new Error('Blocked redirect from unsafe or mixed-DNS host')
              }
              if (currentKind === 'public') {
                requirePublic = true
              } else if (currentKind === 'private') {
                // Split-DNS or LAN/Tailscale host: lock redirects to this exact host or public internet hosts.
                allowedPrivate = currentHost
              } else if (currentKind === 'loopback') {
                if (isLinkLocalHost(nextHost)) {
                  throw new Error('Blocked redirect to link-local network address')
                }
                if (!isLoopbackHost(nextHost)) requirePublic = true
              }
            }
            if (allowedPrivate) {
              if (isLoopbackHost(nextHost) || isLinkLocalHost(nextHost)) {
                throw new Error('Blocked redirect to loopback or link-local network address')
              }
              if (nextHost !== allowedPrivate) requirePublic = true
            }
            if (requirePublic && isPrivateOrLoopbackHost(nextHost)) {
              throw new Error('Blocked redirect to private or local network address')
            }
            return nodeHttpFetch(nextUrl, {
              method: nextMethod,
              headers: nextHeaders,
              body: nextMethod === 'GET' ? undefined : payload,
              signal,
              ...(Number.isFinite(Number(init?.maxBytes)) && Number(init?.maxBytes) > 0 ? { maxBytes: Math.floor(Number(init.maxBytes)) } : {}),
              _requirePublic: requirePublic,
              ...(!requirePublic && allowedPrivate ? { _allowedPrivateHost: allowedPrivate } : {})
            }, redirectsLeft - 1)
          })().then(resolveFetch, rejectFetch)
          return
        }

        const bodyStream = method === 'HEAD' ? null : toReadableStream(res)
        if (method === 'HEAD') {
          res.on('error', () => {})
          res.resume()
        }
        const onResAbort = () => {
          try {
            if (method === 'HEAD') res.destroy()
            else res.destroy(signal?.reason || new Error('Aborted'))
          } catch {}
        }
        if (signal) {
          signal.removeEventListener('abort', onAbort)
          if (signal.aborted) onResAbort()
          else signal.addEventListener('abort', onResAbort, { once: true })
          res.once('close', () => signal.removeEventListener('abort', onResAbort))
          res.once('end', () => signal.removeEventListener('abort', onResAbort))
        }

        const maxBytes = Number.isFinite(Number(init?.maxBytes)) && Number(init?.maxBytes) > 0
          ? Math.floor(Number(init.maxBytes))
          : 0
        const declaredLen = Number(res.headers['content-length'] || 0)
        if (maxBytes > 0 && Number.isFinite(declaredLen) && declaredLen > maxBytes) {
          try { res.destroy() } catch {}
          if (!settled) {
            settled = true
            rejectFetch(new Error('Response body exceeds maximum allowed size'))
          }
          return
        }

        const readAll = async () => {
          if (!bodyStream) return Buffer.alloc(0)
          const reader = bodyStream.getReader()
          const parts = []
          let total = 0
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (value?.byteLength) {
              total += value.byteLength
              if (maxBytes > 0 && total > maxBytes) {
                try { await reader.cancel() } catch {}
                try { res.destroy() } catch {}
                throw new Error('Response body exceeds maximum allowed size')
              }
              parts.push(Buffer.from(value))
            }
          }
          return Buffer.concat(parts)
        }

        settled = true
        resolveFetch({
          status,
          ok: status >= 200 && status < 300,
          url: parsed.toString(),
          headers: new NodeHeaders(res.headers),
          body: bodyStream,
          async arrayBuffer () {
            const buf = await readAll()
            return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
          },
          async text () {
            return (await readAll()).toString('utf8')
          },
          async json () {
            return JSON.parse((await readAll()).toString('utf8'))
          }
        })
      })

      const onAbort = () => {
        try { req.destroy(signal?.reason || new Error('Aborted')) } catch {}
        if (!settled) {
          settled = true
          rejectFetch(signal?.reason || new Error('Aborted'))
        }
      }
      if (signal) signal.addEventListener('abort', onAbort, { once: true })

      req.on('error', (err) => {
        if (signal) signal.removeEventListener('abort', onAbort)
        if (!settled) {
          settled = true
          rejectFetch(err)
        }
      })
      if (payload && payload.byteLength) req.write(payload)
      req.end()
    }

    if (init?._requirePublic) {
      resolvePublicPinnedAddress(parsed.hostname).then(
        (pinned) => startRequest(pinned),
        (err) => {
          if (!settled) {
            settled = true
            rejectFetch(err)
          }
        }
      )
    } else if (init?._allowedPrivateHost) {
      resolveNonLoopbackPinnedAddress(parsed.hostname).then(
        (pinned) => startRequest(pinned),
        (err) => {
          if (!settled) {
            settled = true
            rejectFetch(err)
          }
        }
      )
    } else {
      startRequest(null)
    }
  })
}

/**
 * AbortSignal timeout helper.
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

/**
 * Normalize a relay job file entry returned by `GET /api/s/<shareToken>` or `POST /api/f/<token>/inspect`.
 * @param {any} raw
 * @param {number} index
 */
function normalizeRelayFile (raw, index) {
  const rel = String(raw?.rel || raw?.path || raw?.name || '').replace(/\\/g, '/').replace(/^\/+/, '')
  const name = String(raw?.name || basename(rel) || `file-${index + 1}`)
  const size = Math.max(0, Math.floor(Number(raw?.sizeBytes ?? raw?.size ?? raw?.length) || 0))
  return {
    idx: Number(raw?.idx) || (index + 1),
    rel: rel || name,
    path: rel || name,
    name,
    size,
    length: size,
    ready: raw?.ready === true,
    dlPath: typeof raw?.dlPath === 'string' ? raw.dlPath : '',
    streamable: Boolean(raw?.streamable)
  }
}

export class RelayServerClient {
  /**
   * @param {{
   *   url?: string,
   *   token?: string,
   *   fetchImpl?: typeof nodeHttpFetch,
   *   now?: () => number,
   *   patience?: { headMs?: number, retryMs?: number, silenceMs?: number, stallMs?: number, startMs?: number }
   * }} [opts]
   */
  constructor ({
    url = '',
    token = '',
    fetchImpl = nodeHttpFetch,
    now = () => Date.now(),
    patience = {}
  } = {}) {
    const parsed = parseRelayServerInput(url, token)
    this.url = parsed.url
    this.token = parsed.token
    const rawFetch = fetchImpl || nodeHttpFetch
    this._rawFetch = rawFetch
    this.fetchImpl = (targetUrl, reqInit = {}) => {
      // Enforce host-scope SSRF boundaries:
      // - Public relays may only follow cross-origin `directOrigin` / redirects to public hosts.
      // - Tailscale / LAN (non-loopback private) relays may only target their own host or public hosts,
      //   never client loopback (`127.0.0.1`/`::1`/`localhost`), link-local (`169.254.x.x`), or other private LAN hosts.
      let extraInit = reqInit
      try {
        if (this.url && targetUrl) {
          const base = new URL(this.url)
          const target = new URL(String(targetUrl))
          const baseHost = canonicalHost(base.hostname)
          const targetHost = canonicalHost(target.hostname)
          if (targetHost !== baseHost) {
            // Any cross-host redirect or directOrigin handoff must resolve to a public IP (even when the relay base URL is loopback).
            extraInit = { ...(reqInit || {}), _requirePublic: true }
          } else if (!isLoopbackHost(baseHost)) {
            // Allow the user's configured non-loopback host (including Split-DNS domains resolving to LAN/Tailscale IPs)
            // while still pinning DNS and blocking loopback/link-local targets (including 169.254.x.x and fe80::).
            extraInit = { ...(reqInit || {}), _allowedPrivateHost: baseHost }
          }
        }
      } catch {}
      return rawFetch(targetUrl, extraInit)
    }
    this.now = now
    this.patience = patience
  }

  /** @param {{ url?: string, token?: string }} [cfg] */
  configure ({ url = '', token = '' } = {}) {
    const parsed = parseRelayServerInput(url, token)
    this.url = parsed.url
    this.token = parsed.token
  }

  /**
   * Create an isolated snapshot bound to the current server URL and pass token
   * so mid-flight Settings edits never redirect or abort active jobs and streams.
   */
  clone () {
    return new RelayServerClient({
      url: this.url,
      token: this.token,
      fetchImpl: this._rawFetch,
      now: this.now,
      patience: { ...this.patience }
    })
  }

  isConfigured () {
    return Boolean(this.url && this.token)
  }

  /** Fetch helper suitable for passing into `RemoteHttpFile({ fetchImpl })`. */
  get fetch () {
    return this.fetchImpl
  }

  /**
   * Execute a JSON API call against the relay server.
   * @param {string} path
   * @param {{ method?: string, body?: any, timeoutMs?: number, signal?: AbortSignal }} [opts]
   */
  async _apiJson (path, { method = 'GET', body, timeoutMs = RELAY_DEFAULT_TIMEOUT_MS, signal } = {}) {
    if (!this.isConfigured()) {
      return { ok: false, status: 0, error: 'Download server is not configured', data: null }
    }
    const target = `${this.url}${path.startsWith('/') ? path : '/' + path}`
    const { signal: reqSignal, cleanup } = withTimeoutSignal(timeoutMs, signal)
    try {
      const headers = { Accept: 'application/json' }
      let encodedBody
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json'
        encodedBody = JSON.stringify(body)
      }
      const res = await this.fetchImpl(target, {
        method,
        headers,
        body: encodedBody,
        signal: reqSignal
      })
      let payload = null
      let parseFailed = false
      try {
        payload = await res.json()
      } catch {
        payload = null
        parseFailed = true
      }
      if (!res.ok) {
        const msg = payload?.error || payload?.detail || `HTTP ${res.status}`
        return { ok: false, status: res.status, code: '', transient: res.status >= 500 || res.status === 429, error: String(msg), data: payload }
      }
      if (parseFailed || payload == null) {
        return { ok: false, status: res.status, code: 'BAD_JSON', transient: true, error: 'Server returned an incomplete response', data: null }
      }
      return { ok: true, status: res.status, code: '', transient: false, error: '', data: payload }
    } catch (err) {
      const code = String(err?.code || err?.cause?.code || '').toUpperCase()
      const msg = err?.message || String(err)
      const transient = err?.name === 'AbortError' ||
        ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT'].includes(code) ||
        /timed?\s*out|timeout|network|fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ECONNRESET|socket hang up/i.test(msg)
      return { ok: false, status: 0, code, transient, error: msg, data: null }
    } finally {
      cleanup()
    }
  }

  /**
   * Verify server address and Friend Pass (`GET /api/f/<token>`).
   * @param {{ signal?: AbortSignal }} [opts] When it fails, `status`, `code` and `transient` say of it what they say of `addJob`.
   */
  async testPass ({ signal } = {}) {
    if (!this.url) return { ok: false, error: 'Enter a server address first.' }
    if (!this.token) return { ok: false, error: 'Enter a valid access pass first.' }
    const res = await this._apiJson(`/api/f/${encodeURIComponent(this.token)}`, { timeoutMs: 12_000, signal })
    if (!res.ok) {
      const { status, code, transient } = res
      if (status === 404) return { ok: false, status, code, transient, error: 'Access pass not found on this server.' }
      if (status === 403) return { ok: false, status, code, transient, error: 'This access pass is expired or no longer active.' }
      return { ok: false, status, code, transient, error: plainRelayError(res.error || 'Could not reach download server.') }
    }
    const p = res.data?.pass
    if (!p || typeof p !== 'object') {
      return { ok: false, transient: true, error: 'Server did not return a valid pass response.' }
    }
    if (p.revoked || p.expired || p.active === false) {
      return { ok: false, error: 'This access pass is expired or no longer active.' }
    }
    const maxJobs = Math.max(0, Number(p.maxJobs) || 0)
    const jobsCreated = Math.max(0, Number(p.jobsCreated) || 0)
    return {
      ok: true,
      label: String(p.label || 'Connected'),
      active: true,
      jobsCreated,
      maxJobs,
      jobsRemaining: maxJobs > 0 ? Math.max(0, maxJobs - jobsCreated) : 0,
      maxSizeGb: Math.max(0, Number(p.maxSizeGb) || 0),
      maxSizeBytes: Math.max(0, Number(p.maxSizeBytes) || 0),
      jobTtlHours: Math.max(0, Number(p.jobTtlHours) || 0),
      expiresAt: Number(p.expiresAt) || 0,
      remainingSec: p.remainingSec == null ? null : Math.max(0, Number(p.remainingSec) || 0),
      activeJobs: Array.isArray(res.data?.jobs) ? res.data.jobs.length : 0
    }
  }

  /**
   * Ask the server to inspect a magnet / `.torrent` file before adding (`POST /api/f/<token>/inspect`).
   * Useful for season packs so we can request only the needed episode + companions via `selectedFiles`.
   * @param {{ magnet?: string, torrentBase64?: string, torrentUrl?: string, signal?: AbortSignal }} opts
   */
  async inspectSource ({ magnet = '', torrentBase64 = '', torrentUrl = '', signal } = {}) {
    if (!this.isConfigured()) return null
    const body = {}
    if (torrentBase64) body.torrentBase64 = torrentBase64
    else if (torrentUrl) body.torrentUrl = torrentUrl
    else if (magnet) body.magnet = magnet
    else return null

    const res = await this._apiJson(`/api/f/${encodeURIComponent(this.token)}/inspect`, {
      method: 'POST',
      body,
      timeoutMs: 15_000,
      signal
    })
    if (!res.ok || !res.data?.ok) return null
    const files = Array.isArray(res.data.files) ? res.data.files.map(normalizeRelayFile) : []
    return {
      hash: String(res.data.hash || '').toLowerCase(),
      name: String(res.data.name || ''),
      totalSizeBytes: Math.max(0, Number(res.data.totalSizeBytes) || 0),
      files
    }
  }

  /**
   * Submit a magnet / `.torrent` to the Friend Pass relay (`POST /api/f/<token>/add`).
   * @param {{ magnet?: string, torrentBase64?: string, torrentUrl?: string, selectedFiles?: string[], signal?: AbortSignal }} opts
   */
  async addJob ({ magnet = '', torrentBase64 = '', torrentUrl = '', selectedFiles, signal } = {}) {
    if (!this.isConfigured()) return { ok: false, status: 0, error: 'Download server is not configured', job: null }
    const body = {}
    if (torrentBase64) body.torrentBase64 = torrentBase64
    else if (torrentUrl) body.torrentUrl = torrentUrl
    else if (magnet) body.magnet = magnet
    else return { ok: false, status: 400, error: 'Missing torrent source', job: null }

    if (Array.isArray(selectedFiles) && selectedFiles.length) {
      body.selectedFiles = selectedFiles
    }

    const res = await this._apiJson(`/api/f/${encodeURIComponent(this.token)}/add`, {
      method: 'POST',
      body,
      timeoutMs: 30_000,
      signal
    })
    if (!res.ok || !res.data?.job?.shareToken) {
      return {
        ok: false,
        status: res.status,
        code: res.code || '',
        transient: Boolean(res.transient),
        error: res.error || 'Could not add download to server',
        job: null
      }
    }
    return { ok: true, status: res.status, code: '', transient: false, error: '', job: res.data.job }
  }

  /**
   * Fetch live job status and file list (`GET /api/s/<shareToken>`).
   * @param {string} shareToken
   * @param {{ signal?: AbortSignal }} [opts]
   */
  async getJobStatus (shareToken, { signal } = {}) {
    const tok = String(shareToken || '').trim()
    if (!this.url || !tok) return { ok: false, status: 0, error: 'Missing share token', job: null }
    const res = await this._apiJson(`/api/s/${encodeURIComponent(tok)}`, {
      method: 'GET',
      timeoutMs: 15_000,
      signal
    })
    if (!res.ok || !res.data) {
      return {
        ok: false,
        status: res.status,
        code: res.code || '',
        transient: Boolean(res.transient),
        error: res.error || 'Could not fetch server job status',
        job: null
      }
    }
    const rawJob = res.data
    const files = Array.isArray(rawJob.files) ? rawJob.files.map(normalizeRelayFile) : []
    return {
      ok: true,
      status: res.status,
      code: '',
      transient: false,
      error: '',
      job: { ...rawJob, files }
    }
  }

  /**
   * Build the direct HTTPS download/stream URL for a ready file on the relay server.
   * @param {any} job
   * @param {{ dlPath?: string, idx?: number }} file
   * @returns {string | null}
   */
  fileDownloadUrl (job, file) {
    const shareToken = String(job?.shareToken || '').trim()
    const rawDlPath = typeof file?.dlPath === 'string' ? file.dlPath.trim() : ''
    let dlPath = RELAY_DL_PATH_RX.test(rawDlPath) ? rawDlPath : ''
    if (!dlPath && shareToken) {
      const count = Array.isArray(job?.files) ? job.files.length : 0
      dlPath = count === 1 ? `/d/${encodeURIComponent(shareToken)}` : `/d/${encodeURIComponent(shareToken)}/${Math.max(1, Number(file?.idx) || 1)}`
    }
    if (!dlPath) return null
    let baseParsed = null
    try { baseParsed = this.url ? new URL(this.url) : null } catch {}
    let origin = this.url
    if (typeof job?.directOrigin === 'string' && job.directOrigin.trim()) {
      try {
        const u = new URL(job.directOrigin.trim())
        const protoOk = (u.protocol === 'https:' || u.protocol === 'http:') && !(baseParsed?.protocol === 'https:' && u.protocol === 'http:')
        const baseHost = baseParsed ? canonicalHost(baseParsed.hostname) : ''
        const directHost = canonicalHost(u.hostname)
        let hostOk = !isPrivateOrLoopbackHost(directHost)
        if (!hostOk && baseHost) {
          if (isLoopbackHost(baseHost)) {
            hostOk = isLoopbackHost(directHost)
          } else if (isPrivateOrLoopbackHost(baseHost) && !isLinkLocalHost(baseHost)) {
            // Tailscale / LAN relays may only point `directOrigin` at their own host (never loopback, link-local, or another LAN IP).
            hostOk = !isLoopbackHost(directHost) && !isLinkLocalHost(directHost) && directHost === baseHost
          }
        }
        if (protoOk && hostOk) origin = u.origin
      } catch {}
    }
    if (!origin) return null
    return `${origin}${dlPath}`
  }

  /**
   * Poll `GET /api/s/<shareToken>` until the requested files (or full job) are ready on the server.
   * @param {string} shareToken
   * @param {{
   *   isReady?: (job: any) => boolean,
   *   timeoutMs?: number,
   *   pollIntervalMs?: number,
   *   signal?: AbortSignal,
   *   onPoll?: (info: { state: string, percent: number, downRate: number, etaSec: number | null, name: string, sizeBytes: number, job: any }) => void
   * }} [opts]
   */
  async waitForJobReady (shareToken, {
    isReady,
    timeoutMs = DEFAULT_READY_TIMEOUT_MS,
    maxTotalMs,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    signal,
    onPoll
  } = {}) {
    const stallMs = Math.max(5_000, Number(timeoutMs) || DEFAULT_READY_TIMEOUT_MS)
    const hardLimitMs = Math.max(
      stallMs,
      Number(maxTotalMs) || (stallMs >= 5 * 60_000 ? 6 * 60 * 60_000 : Math.max(stallMs * 6, 30 * 60_000))
    )
    const startedAt = this.now()
    let hardDeadline = startedAt + hardLimitMs
    let lastProgressAt = startedAt
    let prevLoopEndAt = startedAt
    let lastWaitMs = 0
    let lastPct = -1
    let lastState = ''
    const interval = pollIntervalMs === undefined ? DEFAULT_POLL_INTERVAL_MS : Math.max(0, Number(pollIntervalMs) || 0)
    const maxTransientErrors = stallMs >= 60_000 ? 30 : 8
    let consecutiveErrors = 0

    while (true) {
      if (signal?.aborted) throw signal.reason || new Error('Download aborted')
      const pollNow = this.now()
      // Detect genuine OS sleep/resume clock jumps (wall-clock gap far exceeding the scheduled sleep wait,
      // NOT an ordinary slow/timed-out poll request!) and extend both stall and hard deadlines past sleep time.
      const expectedSleepGap = lastWaitMs + 30_000
      const wallGap = pollNow - prevLoopEndAt
      if (wallGap > Math.max(60_000, expectedSleepGap)) {
        lastProgressAt = pollNow
        hardDeadline += wallGap
        consecutiveErrors = 0
      }
      if (pollNow >= hardDeadline) break
      if ((pollNow - lastProgressAt) >= stallMs) break

      const res = await this.getJobStatus(shareToken, { signal })
      if (!res.ok || !res.job) {
        if (res.status === 404 || res.status === 410) {
          throw new Error('Download job is no longer available on the server.')
        }
        if (res.status === 403) {
          throw new Error('This access pass is expired or no longer active.')
        }
        if (++consecutiveErrors >= maxTransientErrors) {
          throw Object.assign(new Error(res.error || 'Lost connection to download server.'), {
            status: res.status || 0,
            code: res.code || '',
            transient: res.transient !== false
          })
        }
      } else {
        consecutiveErrors = 0
        const job = res.job
        const state = String(job.state || '').toLowerCase()
        const bg = job.bgCache
        const pct = bg?.active && Number(bg.percent) > 0
          ? Math.max(0, Math.min(100, Number(bg.percent) || 0))
          : Math.max(0, Math.min(100, Number(job.percent) || 0))
        const speed = bg?.active && Number(bg.downRate) > 0
          ? Math.max(0, Number(bg.downRate) || 0)
          : Math.max(0, Number(job.downRate) || 0)
        if (pct > lastPct || speed > 0 || (state && state !== lastState)) {
          lastProgressAt = this.now()
          if (pct > lastPct) {
            lastPct = pct
            // Keep extending hard deadline while genuine percent progress is advancing on large transfers.
            hardDeadline = Math.max(hardDeadline, lastProgressAt + Math.min(hardLimitMs, 60 * 60_000))
          }
          lastState = state
        }
        onPoll?.({
          state,
          percent: pct / 100,
          downRate: speed,
          etaSec: job.etaSec ?? bg?.etaSec ?? null,
          name: String(job.name || ''),
          sizeBytes: Math.max(0, Number(job.sizeBytes) || 0),
          job
        })

        if (state === 'capped' || state === 'error' || state === 'missing') {
          throw new Error(job.note || `Download server stopped this transfer (${state}).`)
        }

        const files = Array.isArray(job.files) ? job.files : []
        const customReady = typeof isReady === 'function' ? isReady(job) : false
        const allReady = files.length > 0 && (state === 'ready' || files.every((f) => f.ready))
        if (customReady || allReady) {
          return job
        }
      }

      const waitMs = consecutiveErrors > 0
        ? Math.min(15_000, Math.max(interval, interval * Math.min(8, 2 ** Math.min(3, consecutiveErrors - 1))))
        : interval
      lastWaitMs = waitMs
      prevLoopEndAt = this.now()
      await new Promise((resolveWait) => {
        if (signal?.aborted) {
          resolveWait()
          return
        }
        const onAbort = () => {
          clearTimeout(t)
          resolveWait()
        }
        const t = setTimeout(() => {
          signal?.removeEventListener?.('abort', onAbort)
          resolveWait()
        }, waitMs)
        signal?.addEventListener?.('abort', onAbort, { once: true })
      })
    }
    throw Object.assign(new Error('Timed out waiting for download server to finish.'), {
      code: 'ETIMEDOUT',
      transient: true
    })
  }

  /**
   * Download a ready file from the relay server to `destPath` using parallel HTTP Range streams
   * (8 streams for files >= 16 MB) with atomic `.shiro-relay.part` publish and zero overwrite.
   * @param {{
   *   getUrl: (forceRefresh?: boolean) => Promise<string | null>,
   *   destPath: string,
   *   totalSize?: number,
   *   streams?: number,
   *   signal?: AbortSignal,
   *   onProgress?: (info: { downloaded: number, total: number, speed: number }) => void,
   *   onTaken?: () => Promise<any>,
   *   onLeft?: () => Promise<any>
   * }} opts
   */
  async downloadFileToDisk ({
    getUrl,
    destPath,
    totalSize = 0,
    streams = RELAY_DOWNLOAD_STREAMS,
    signal,
    onProgress,
    onTaken,
    onLeft
  }) {
    const place = resolve(destPath).toLowerCase()
    if (placesInUse.has(place)) throw new Error('Another download is already writing this file')
    placesInUse.add(place)
    try {
      await onTaken?.()
      return await this.#writeFile({ getUrl, destPath, totalSize, streams, signal, onProgress })
    } finally {
      await onLeft?.()
      placesInUse.delete(place)
    }
  }

  async #writeFile ({ getUrl, destPath, totalSize, streams, signal, onProgress }) {
    let url = await getUrl(false)
    if (!url) throw new Error('Could not obtain download URL from server')

    await mkdir(dirname(destPath), { recursive: true })
    const partPath = `${destPath}.shiro-relay.part`

    const listedSize = Math.max(0, Math.floor(Number(totalSize) || 0))
    let toldSize = 0
    let supportsRange = false
    const askHead = async () => {
      const limit = withTimeoutSignal(this.patience.headMs ?? 10_000, signal)
      try {
        return await this.fetchImpl(url, { method: 'HEAD', signal: limit.signal })
      } catch {
        return null
      } finally {
        limit.cleanup()
      }
    }
    if (streams > 1) {
      let probeRes = await askHead()
      if (probeRes && (probeRes.status === 403 || probeRes.status === 410)) {
        const refreshed = await getUrl(true)
        if (refreshed) {
          url = refreshed
          probeRes = await askHead()
        }
      }
      if (probeRes?.ok) {
        refuseRelayPage(probeRes, destPath)
        toldSize = relaySizeTold(listedSize, probeRes)
        const ar = String(probeRes.headers.get('accept-ranges') || '').toLowerCase()
        supportsRange = ar.includes('bytes')
      }
    }

    const useParallel = supportsRange && toldSize >= RELAY_MIN_PARALLEL_BYTES && streams > 1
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
      await onceFree(() => unlink(partPath)).catch((err) => { if (err?.code !== 'ENOENT') throw err })
      const fh = await onceFree(() => open(partPath, 'wx'))
      try {
        await downloadRanges({
          fetchImpl: (...asked) => this.fetchImpl(...asked),
          url,
          getNewUrl: async () => {
            const fresh = await getUrl(true)
            if (fresh) url = fresh
            return fresh
          },
          fh,
          size: toldSize,
          about: listedSize,
          parts: useParallel ? Math.min(Math.max(2, Math.floor(streams)), 12) : 1,
          refuse: (res) => refuseRelayPage(res, destPath),
          sizeOf: (res) => {
            const told = relaySizeTold(listedSize, res)
            if (told) toldSize = told
            return told
          },
          onBytes: (count) => {
            downloaded += count
            emitProgress(false)
          },
          signal,
          ...this.patience
        })
        await fh.close()
      } finally {
        await fh.close().catch(() => {})
      }
      const { size } = await stat(partPath)
      if (size !== downloaded) throw new Error(`Only ${size} of ${downloaded} bytes are on the disk`)
      await publishRelayFile(partPath, destPath)
      emitProgress(true)
      return { destPath, bytes: downloaded }
    } catch (err) {
      await unlink(partPath).catch(() => {})
      throw err
    }
  }
}

function relaySizeTold (listed, res) {
  const told = res.headers.get('content-encoding') ? 0 : Math.max(0, Number(res.headers.get('content-length')) || 0)
  if (told > 0 && !isAboutSize(told, listed)) throw new Error(`Download server sent ${told} bytes for a file of ${listed}`)
  return told
}

function refuseRelayPage (res, destPath) {
  if (/\b(?:html|json|problem)\b/i.test(res.headers.get('content-type') || '') && !/\.(?:html?|json)$/i.test(destPath)) {
    throw new Error('Download server sent a web page instead of the file')
  }
}

const publishRelayFile = (partPath, destPath) => onceFree(async () => {
  try {
    await link(partPath, destPath)
  } catch (err) {
    if (err?.code === 'EEXIST' || lstatSync(destPath, { throwIfNoEntry: false })) {
      throw new Error('A file is already at this place')
    }
    return rename(partPath, destPath)
  }
  await unlink(partPath).catch(() => {})
})
