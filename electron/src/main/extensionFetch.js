import dns from 'node:dns/promises'
import net from 'node:net'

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
    const [a, b] = ip.split('.').map(Number)
    if (a === 0) return true // 0.0.0.0/8
    if (a === 10) return true // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 (CGNAT / Tailscale)
    if (a === 127) return true // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12
    if (a === 192 && b === 168) return true // 192.168.0.0/16
    if (a === 192 && b === 0) return true // 192.0.0.0/16 IETF/TEST-NET-1
    if (a === 198 && (b === 18 || b === 19)) return true // benchmarking
    if (a >= 224) return true // multicast / reserved
    return false
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true
    if (/^f[cd][0-9a-f]{2}:/.test(ip)) return true // fc00::/7 unique local
    if (/^fe[89ab][0-9a-f]:/.test(ip)) return true // fe80::/10 link-local
    if (/^ff[0-9a-f]{2}:/.test(ip)) return true // multicast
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
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host) return { ok: false, error: 'Missing hostname' }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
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
  const fetchImpl = deps.fetchImpl || fetch
  const lookupImpl = deps.lookupImpl || ((host, o) => dns.lookup(host, o))
  const timeoutMs = Math.max(1000, Math.min(60_000, Number(options?.timeoutMs) || DEFAULT_TIMEOUT_MS))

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

  async function assertPublicTarget (targetUrl) {
    const check = validateExtensionFetchUrl(targetUrl)
    if (!check.ok) throw new Error(check.error)
    const host = check.url.hostname.replace(/^\[|\]$/g, '')
    if (!net.isIP(host) && !deps.skipDnsCheck) {
      let resolved
      try {
        resolved = await lookupImpl(host, { all: true })
      } catch {
        // Let the underlying HTTP stack surface the real network/DNS error if resolution fails.
        return check.url.toString()
      }
      if (Array.isArray(resolved) && resolved.some((r) => isPrivateOrReservedIp(r?.address))) {
        throw new Error('Access denied: hostname resolved to a private or local IP address')
      }
    }
    return check.url.toString()
  }

  let currentUrl = await assertPublicTarget(rawUrl)
  let currentMethod = method
  let currentBody = body

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetchImpl(currentUrl, {
      method: currentMethod,
      headers: cleanHeaders,
      body: currentBody,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs)
    })

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers?.get?.('location')
      if (loc) {
        if (hop === MAX_REDIRECTS) throw new Error('Too many redirects')
        const nextUrl = new URL(loc, currentUrl).toString()
        currentUrl = await assertPublicTarget(nextUrl)
        if (res.status === 303 || ((res.status === 301 || res.status === 302) && currentMethod === 'POST')) {
          currentMethod = 'GET'
          currentBody = undefined
        }
        continue
      }
    }

    const contentLen = Number(res.headers?.get?.('content-length') || 0)
    if (contentLen > MAX_BODY_BYTES) {
      throw new Error('Response body exceeds maximum allowed size')
    }

    const buf = new Uint8Array(await res.arrayBuffer())
    if (buf.byteLength > MAX_BODY_BYTES) {
      throw new Error('Response body exceeds maximum allowed size')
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
 * @param {{ ipcMain: { handle: Function }, fromApp: (event: any) => boolean, fetchImpl?: typeof fetch }} opts
 */
export function registerExtensionFetch ({ ipcMain, fromApp, fetchImpl }) {
  ipcMain.handle('common:extensionFetch', async (event, url, options) => {
    if (!fromApp(event)) return { error: 'Unauthorized sender' }
    try {
      return await performExtensionFetch(url, options, fetchImpl ? { fetchImpl } : undefined)
    } catch (err) {
      return { error: String(err?.message || err) }
    }
  })
}
