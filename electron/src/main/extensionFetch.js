import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import zlib from 'node:zlib'

/**
 * Main-process CORS-free fetch proxy for extension Web Workers in packaged production Electron
 * builds (`webSecurity: true`).
 *
 * Security invariants:
 * - Only `http:` and `https:` URLs are permitted.
 * - Blocks loopback, RFC 1918 private LAN, link-local, CGNAT/Tailscale (100.64.0.0/10),
 *   IPv6 ULA/link-local/loopback/IPv4-mapped private addresses, and single-label hostnames.
 * - Resolves DNS before connecting to block DNS rebinding to private/local IPs.
 * - Follows redirects manually (up to 5 hops), re-validating URL + DNS on every hop.
 * - Caps response body size and enforces a hard timeout so extensions cannot exhaust memory.
 */

const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH'])
const STRIPPED_REQ_HEADERS = new Set(['cookie', 'host', 'origin', 'connection', 'content-length', 'transfer-encoding'])
const MAX_REDIRECTS = 5
const MAX_BODY_BYTES = 16 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 30_000

/**
 * True if a numeric IPv4 or IPv6 address belongs to a private, loopback, link-local,
 * CGNAT/Tailscale, multicast, or unspecified range.
 * @param {string} rawIp
 * @returns {boolean}
 */
export function isPrivateOrReservedIp (rawIp) {
  const ip = String(rawIp || '').trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase()
  if (!ip) return true

  // Unwrap IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (ip.startsWith('::ffff:')) {
    const tail = ip.slice('::ffff:'.length)
    if (net.isIPv4(tail)) return isPrivateOrReservedIp(tail)
    const hexM = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail)
    if (hexM) {
      const hi = parseInt(hexM[1], 16)
      const lo = parseInt(hexM[2], 16)
      return isPrivateOrReservedIp(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`)
    }
    return true
  }

  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split('.').map(Number)
    if (a === 0) return true // 0.0.0.0/8
    if (a === 10) return true // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 (CGNAT / Tailscale)
    if (a === 127) return true // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12
    if (a === 192 && b === 168) return true // 192.168.0.0/16
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true // 192.0.0.0/24 IETF, 192.0.2.0/24 TEST-NET-1
    if (a === 198 && (b === 18 || b === 19)) return true // benchmarking
    if (a >= 224) return true // multicast / reserved
    return false
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true
    if (/^f[cd][0-9a-f]{2}:/.test(ip)) return true // fc00::/7 unique local
    if (/^fe[89ab][0-9a-f]:/.test(ip)) return true // fe80::/10 link-local
    if (/^fe[c-f][0-9a-f]:/.test(ip)) return true // fec0::/10 deprecated site-local
    if (/^ff[0-9a-f]{2}:/.test(ip)) return true // multicast
    if (/^::[0-9a-f.:]+$/.test(ip)) return true // ::/96 IPv4-compatible / unspecified tail
    if (/^64:ff9b(?::1)?:/.test(ip)) return true // 64:ff9b::/96 & 64:ff9b:1::/48 NAT64
    if (/^2002:/.test(ip)) return true // 2002::/16 6to4
    if (/^2001:(?:0|0000)?(?:$|:)/.test(ip)) return true // 2001::/32 Teredo
    if (/^100:(?:$|:)/.test(ip)) return true // 100::/64 discard-only
    return false
  }

  return true
}

/**
 * Validate a URL synchronously before DNS lookup.
 * Returns `{ ok: true, url: URL }` or `{ ok: false, error: string }`.
 * @param {string} rawUrl
 */
export function validateExtensionFetchUrl (rawUrl) {
  let parsed
  try {
    parsed = new URL(String(rawUrl || '').trim())
  } catch {
    return { ok: false, error: 'Invalid URL' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http and https URLs are allowed' }
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase()
  if (!host) return { ok: false, error: 'Missing hostname' }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.lan') ||
    host.endsWith('.home.arpa')
  ) {
    return { ok: false, error: 'Access denied: private or local address' }
  }
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      return { ok: false, error: 'Access denied: private or local IP address' }
    }
    return { ok: true, url: parsed }
  }
  if (!host.includes('.')) {
    return { ok: false, error: 'Access denied: hostname must have a public domain' }
  }
  return { ok: true, url: parsed }
}

/**
 * Validate URL and resolve DNS (failing closed on lookup failure or any private/reserved IP).
 * Returns `{ url: string, parsed: URL, address: string | null }`.
 * @param {string} targetUrl
 * @param {{ lookupImpl?: (hostname: string, opts: { all: true }) => Promise<Array<{ address: string }>>, skipDnsCheck?: boolean }} [deps]
 */
export async function assertPublicHttpUrl (targetUrl, deps = {}) {
  const lookupImpl = deps.lookupImpl || ((host, o) => dns.lookup(host, o))
  const check = validateExtensionFetchUrl(targetUrl)
  if (!check.ok) throw new Error(check.error)
  const host = check.url.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '')
  if (net.isIP(host)) {
    return { url: check.url.toString(), parsed: check.url, address: host }
  }
  if (deps.skipDnsCheck) {
    return { url: check.url.toString(), parsed: check.url, address: null }
  }
  let resolved
  try {
    resolved = await lookupImpl(host, { all: true })
  } catch (err) {
    throw new Error(`DNS resolution failed for ${host}: ${err?.message || err}`)
  }
  if (!Array.isArray(resolved) || resolved.length === 0) {
    throw new Error(`DNS resolution returned no addresses for ${host}`)
  }
  if (resolved.some((r) => isPrivateOrReservedIp(r?.address))) {
    throw new Error('Access denied: hostname resolved to a private or local IP address')
  }
  const firstAddress = String(resolved[0]?.address || '').trim() || null
  return { url: check.url.toString(), parsed: check.url, address: firstAddress }
}

/**
 * Execute a single HTTP(S) hop pinned directly to a validated public IP address (eliminating DNS rebinding
 * and never touching Electron's default session cookies).
 * @param {URL} parsed
 * @param {string} pinnedAddress
 * @param {{ method: string, headers: Record<string, string>, body?: string | Uint8Array, signal: AbortSignal, maxBytes?: number }} init
 */
function pinnedHttpHop (parsed, pinnedAddress, init) {
  const maxBytes = init.maxBytes || MAX_BODY_BYTES
  const isHttps = parsed.protocol === 'https:'
  const mod = isHttps ? https : http
  const family = net.isIPv6(pinnedAddress) ? 6 : 4
  const cleanHost = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '')
  const reqHeaders = { ...init.headers }
  const lowerHeaderKeys = new Set(Object.keys(reqHeaders).map((k) => k.toLowerCase()))
  if (!lowerHeaderKeys.has('accept-encoding')) reqHeaders['Accept-Encoding'] = 'gzip, deflate, br'
  if (!lowerHeaderKeys.has('accept')) reqHeaders['Accept'] = '*/*'
  if (!lowerHeaderKeys.has('user-agent')) {
    reqHeaders['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
  }

  return new Promise((resolve, reject) => {
    let settled = false
    const done = (err, value) => {
      if (settled) return
      settled = true
      if (err) reject(err)
      else resolve(value)
    }

    const req = mod.request({
      protocol: parsed.protocol,
      hostname: cleanHost,
      port: parsed.port || (isHttps ? 443 : 80),
      path: `${parsed.pathname}${parsed.search}`,
      method: init.method,
      headers: reqHeaders,
      ...(isHttps ? { servername: net.isIP(cleanHost) ? undefined : cleanHost } : {}),
      lookup: (_host, opts, cb) => {
        if (typeof opts === 'function') return opts(null, pinnedAddress, family)
        if (opts && opts.all) return cb(null, [{ address: pinnedAddress, family }])
        return cb(null, pinnedAddress, family)
      },
      signal: init.signal
    }, (res) => {
      const status = res.statusCode || 0
      const statusText = res.statusMessage || ''
      const headers = new Headers()
      for (const [k, v] of Object.entries(res.headers || {})) {
        if (v == null) continue
        if (Array.isArray(v)) {
          for (const item of v) headers.append(k, String(item))
        } else {
          headers.set(k, String(v))
        }
      }

      if (status >= 300 && status < 400 && headers.get('location')) {
        res.resume()
        res.destroy()
        done(null, { ok: false, status, statusText, url: parsed.toString(), headers, bodyBytes: new Uint8Array(0) })
        return
      }

      const contentLen = Number(headers.get('content-length') || 0)
      if (contentLen > maxBytes) {
        res.destroy()
        done(new Error('Response body exceeds maximum allowed size'))
        return
      }

      const encoding = String(headers.get('content-encoding') || '').trim().toLowerCase()
      const hasEmptyBody = init.method === 'HEAD' || status === 204 || status === 304 || headers.get('content-length') === '0'
      let stream = res
      if (!hasEmptyBody) {
        if (encoding === 'gzip' || encoding === 'x-gzip') {
          stream = res.pipe(zlib.createGunzip())
        } else if (encoding === 'deflate') {
          stream = res.pipe(zlib.createInflate())
        } else if (encoding === 'br') {
          stream = res.pipe(zlib.createBrotliDecompress())
        }
      }

      const chunks = []
      let total = 0
      const onError = (err) => {
        try { res.destroy() } catch {}
        done(err)
      }
      res.on('error', onError)
      if (stream !== res) stream.on('error', onError)
      stream.on('data', (chunk) => {
        total += chunk.length
        if (total > maxBytes) {
          try { res.destroy() } catch {}
          if (stream !== res) try { stream.destroy() } catch {}
          done(new Error('Response body exceeds maximum allowed size'))
          return
        }
        chunks.push(chunk)
      })
      stream.on('end', () => {
        const bodyBytes = chunks.length ? new Uint8Array(Buffer.concat(chunks, total)) : new Uint8Array(0)
        done(null, {
          ok: status >= 200 && status < 300,
          status,
          statusText,
          url: parsed.toString(),
          headers,
          bodyBytes
        })
      })
    })

    req.on('error', (err) => done(err))
    if (init.body !== undefined && init.body !== null) {
      req.write(typeof init.body === 'string' ? init.body : Buffer.from(init.body))
    }
    req.end()
  })
}

/**
 * Perform a CORS-free public HTTP(S) fetch with SSRF + DNS-rebinding + redirect checks.
 *
 * @param {string} rawUrl
 * @param {{ method?: string, headers?: Record<string, string>, body?: string | Uint8Array | null, timeoutMs?: number }} [options]
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   lookupImpl?: (hostname: string, opts: { all: true }) => Promise<Array<{ address: string }>>,
 *   skipDnsCheck?: boolean
 * }} [deps]
 */
export async function performExtensionFetch (rawUrl, options = {}, deps = {}) {
  const fetchImpl = deps.fetchImpl || null
  const proxyCheck = typeof deps.proxyCheck === 'function' ? deps.proxyCheck : null
  const timeoutMs = Math.max(1000, Math.min(60_000, Number(options?.timeoutMs) || DEFAULT_TIMEOUT_MS))
  const maxBodyBytes = Math.max(1024, Math.min(64 * 1024 * 1024, Number(options?.maxBodyBytes) || MAX_BODY_BYTES))

  const rawMethod = String(options?.method || 'GET').toUpperCase()
  const method = ALLOWED_METHODS.has(rawMethod) ? rawMethod : 'GET'

  const cleanHeaders = {}
  if (options?.headers && typeof options.headers === 'object') {
    const entries = Array.isArray(options.headers) ? options.headers : Object.entries(options.headers)
    for (const [k, v] of entries) {
      const name = String(k || '').trim()
      if (!name || STRIPPED_REQ_HEADERS.has(name.toLowerCase())) continue
      if (typeof v === 'string') cleanHeaders[name] = v
    }
  }

  const body = (method === 'GET' || method === 'HEAD') ? undefined : (options?.body ?? undefined)

  let target = await assertPublicHttpUrl(rawUrl, deps)
  let currentUrl = target.url
  let currentMethod = method
  let currentBody = body
  let currentHeaders = { ...cleanHeaders }

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let res
    const signal = AbortSignal.timeout(timeoutMs)
    const shouldUseFetchImpl = fetchImpl && (!proxyCheck || await proxyCheck(currentUrl).catch(() => false))
    if (shouldUseFetchImpl) {
      res = await fetchImpl(currentUrl, {
        method: currentMethod,
        headers: currentHeaders,
        body: currentBody,
        redirect: 'manual',
        credentials: 'omit',
        signal
      })
    } else if (target.address) {
      res = await pinnedHttpHop(target.parsed, target.address, {
        method: currentMethod,
        headers: currentHeaders,
        body: currentBody,
        signal,
        maxBytes: maxBodyBytes
      })
    } else {
      const fallbackFetch = fetchImpl || fetch
      res = await fallbackFetch(currentUrl, {
        method: currentMethod,
        headers: currentHeaders,
        body: currentBody,
        redirect: 'manual',
        credentials: 'omit',
        signal
      })
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers?.get?.('location')
      if (loc) {
        try { await res.body?.cancel?.() } catch {}
        const trimmedLoc = String(loc).trim()
        if (options?.allowMagnetRedirect === true && /^magnet:\?(?:[^#]*&)?xt=urn:btih:[a-z0-9]{32,40}/i.test(trimmedLoc)) {
          return {
            ok: true,
            status: res.status,
            statusText: res.statusText || '',
            url: currentUrl,
            magnet: trimmedLoc.slice(0, 8192),
            headers: [],
            body: new Uint8Array(0)
          }
        }
        if (hop === MAX_REDIRECTS) throw new Error('Too many redirects')
        const prevParsed = new URL(currentUrl)
        const nextParsed = new URL(loc, currentUrl)
        if (prevParsed.protocol === 'https:' && nextParsed.protocol === 'http:') {
          throw new Error('Blocked insecure redirect from https to http')
        }
        const nextUrl = nextParsed.toString()
        target = await assertPublicHttpUrl(nextUrl, deps)
        currentUrl = target.url
        if (new URL(currentUrl).origin !== prevParsed.origin) {
          const stripped = {}
          for (const [k, v] of Object.entries(currentHeaders)) {
            const lower = k.toLowerCase()
            if (lower === 'authorization' || lower === 'proxy-authorization') continue
            stripped[k] = v
          }
          currentHeaders = stripped
        }
        if (res.status === 303 || ((res.status === 301 || res.status === 302) && currentMethod === 'POST')) {
          currentMethod = 'GET'
          currentBody = undefined
        }
        continue
      }
    }

    let buf
    if (res.bodyBytes instanceof Uint8Array) {
      buf = res.bodyBytes
    } else {
      const contentLen = Number(res.headers?.get?.('content-length') || 0)
      if (contentLen > maxBodyBytes) {
        try { await res.body?.cancel?.() } catch {}
        throw new Error('Response body exceeds maximum allowed size')
      }

      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader()
        const chunks = []
        let total = 0
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (!value || !value.byteLength) continue
          total += value.byteLength
          if (total > maxBodyBytes) {
            try { await reader.cancel() } catch {}
            throw new Error('Response body exceeds maximum allowed size')
          }
          chunks.push(value)
        }
        buf = new Uint8Array(total)
        let offset = 0
        for (const c of chunks) {
          buf.set(c, offset)
          offset += c.byteLength
        }
      } else {
        buf = new Uint8Array(await res.arrayBuffer())
        if (buf.byteLength > maxBodyBytes) {
          throw new Error('Response body exceeds maximum allowed size')
        }
      }
    }

    const headers = []
    if (res.headers && typeof res.headers.forEach === 'function') {
      res.headers.forEach((value, key) => {
        const lower = String(key).toLowerCase()
        if (lower === 'set-cookie' || lower === 'content-encoding' || lower === 'content-length') return
        headers.push([key, value])
      })
    }

    return {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText || '',
      url: res.url || currentUrl,
      headers,
      body: buf
    }
  }

  throw new Error('Too many redirects')
}

/**
 * Register the main-window-only `common:extensionFetch` IPC handler.
 * @param {{ ipcMain: { handle: Function }, fromApp: (event: any) => boolean, fetchImpl?: typeof fetch, lookupImpl?: Function, proxyCheck?: (url: string) => Promise<boolean> }} opts
 */
export function registerExtensionFetch ({ ipcMain, fromApp, fetchImpl, lookupImpl, proxyCheck }) {
  ipcMain.handle('common:extensionFetch', async (event, url, options) => {
    if (!fromApp(event)) return { error: 'Unauthorized sender' }
    try {
      return await performExtensionFetch(url, options, {
        ...(fetchImpl ? { fetchImpl } : {}),
        ...(lookupImpl ? { lookupImpl } : {}),
        ...(proxyCheck ? { proxyCheck } : {})
      })
    } catch (err) {
      return { error: String(err?.message || err) }
    }
  })
}
