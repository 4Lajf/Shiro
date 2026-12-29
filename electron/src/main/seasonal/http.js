/**
 * Shared electron.net text fetch for seasonal host clients.
 */
import { net } from 'electron'
import { performExtensionFetch } from '../extensionFetch.js'

/**
 * @param {number} ms
 */
function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * @param {any} err
 * @returns {boolean}
 */
function isRetryableError (err) {
  const msg = String(err?.message || err || '')
  if (/timeout/i.test(msg)) return true
  if (/HTTP 5\d\d/.test(msg)) return true
  if (/HTTP 429/.test(msg)) return true
  if (/ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket|network/i.test(msg)) return true
  return false
}

/**
 * @template T
 * @param {() => Promise<T>} fn
 * @param {{ retries?: number, delayMs?: number }} [opts]
 * @returns {Promise<T>}
 */
async function withRetries (fn, opts = {}) {
  const retries = opts.retries ?? 2
  const delayMs = opts.delayMs ?? 400
  let last
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn()
    } catch (e) {
      last = e
      if (attempt >= retries || !isRetryableError(e)) throw e
      await sleep(delayMs * (attempt + 1))
    }
  }
  throw last
}

/**
 * @param {string} url
 * @param {{ headers?: Record<string, string>, timeoutMs?: number, maxResponseBytes?: number }} [opts] `maxResponseBytes`: an answer
 *   longer than this is given up while it arrives (`provider_response_too_large`), never kept whole in memory
 * @returns {Promise<string>}
 */
const DEFAULT_MAX_RESPONSE_BYTES = 16 * 1024 * 1024

async function fetchTextOnce (url, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 15000
  const maxResponseBytes = opts.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES
  const publicOnly = opts.publicOnly === true
  if (publicOnly) {
    const res = await performExtensionFetch(url, {
      method: 'GET',
      headers: { 'User-Agent': 'Shiro-Seasonal-AutoGrab/0.1', ...(opts.headers || {}) },
      timeoutMs,
      maxBodyBytes: maxResponseBytes
    }).catch((err) => {
      if (/exceeds maximum allowed size/i.test(String(err?.message || ''))) {
        throw new Error('provider_response_too_large')
      }
      throw err
    })
    if (res.status >= 400) throw new Error(`HTTP ${res.status}`)
    return Buffer.from(res.body || new Uint8Array(0)).toString('utf8')
  }
  const maxRedirects = 5
  let currentUrl = url
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const result = await new Promise((resolve, reject) => {
      const request = net.request({ url: currentUrl, method: 'GET' })
      request.setHeader('User-Agent', 'Shiro-Seasonal-AutoGrab/0.1')
      for (const [k, v] of Object.entries(opts.headers || {})) {
        request.setHeader(k, v)
      }
      const chunks = []
      let bodyBytes = 0
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        try { request.abort() } catch (_) {}
        reject(new Error(`timeout ${timeoutMs}ms`))
      }, timeoutMs)

      if (publicOnly) {
        request.on('redirect', (_statusCode, _method, redirectUrl) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          try { request.abort() } catch (_) {}
          resolve({ redirectUrl })
        })
      }

      request.on('response', (response) => {
        if (publicOnly && response.statusCode && response.statusCode >= 300 && response.statusCode < 400 && response.headers?.location) {
          if (!settled) {
            settled = true
            clearTimeout(timer)
            const loc = Array.isArray(response.headers.location) ? response.headers.location[0] : response.headers.location
            resolve({ redirectUrl: new URL(String(loc), currentUrl).toString() })
          }
          return
        }
        if (response.statusCode && response.statusCode >= 400) {
          if (!settled) {
            settled = true
            clearTimeout(timer)
            reject(new Error(`HTTP ${response.statusCode}`))
          }
          return
        }
        response.on('data', (chunk) => {
          if (settled) return
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          bodyBytes += buf.length
          if (maxResponseBytes != null && bodyBytes > maxResponseBytes) {
            settled = true
            clearTimeout(timer)
            try { request.abort() } catch (_) {}
            reject(new Error('provider_response_too_large'))
            return
          }
          chunks.push(buf)
        })
        response.on('end', () => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve({ text: Buffer.concat(chunks).toString('utf8') })
        })
        response.on('error', (err) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          reject(err)
        })
      })
      request.on('error', (err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(err)
      })
      request.end()
    })
    if (result.redirectUrl) {
      if (hop === maxRedirects) throw new Error('Too many redirects')
      currentUrl = new URL(result.redirectUrl, currentUrl).toString()
      continue
    }
    return result.text
  }
  throw new Error('Too many redirects')
}

/**
 * @param {string} url
 * @param {{ headers?: Record<string, string>, timeoutMs?: number, retries?: number }} [opts]
 * @returns {Promise<string>}
 */
export function fetchText (url, opts = {}) {
  const retries = opts.retries ?? 2
  return withRetries(() => fetchTextOnce(url, opts), { retries })
}

/**
 * @param {string} url
 * @param {{ headers?: Record<string, string>, body?: string, method?: string, timeoutMs?: number }} [opts]
 * @returns {Promise<{ status: number, body: string }>}
 */
function fetchRawOnce (url, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 15000
  const maxResponseBytes = opts.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES
  const method = opts.method || 'GET'
  return new Promise((resolve, reject) => {
    const request = net.request({ url, method })
    request.setHeader('User-Agent', 'Shiro-Seasonal-AutoGrab/0.1')
    for (const [k, v] of Object.entries(opts.headers || {})) {
      request.setHeader(k, v)
    }
    const chunks = []
    let bodyBytes = 0
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try { request.abort() } catch (_) {}
      reject(new Error(`timeout ${timeoutMs}ms`))
    }, timeoutMs)

    request.on('response', (response) => {
      const status = response.statusCode || 0
      response.on('data', (chunk) => {
        if (settled) return
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        bodyBytes += buf.length
        if (maxResponseBytes != null && bodyBytes > maxResponseBytes) {
          settled = true
          clearTimeout(timer)
          try { request.abort() } catch (_) {}
          reject(new Error('provider_response_too_large'))
          return
        }
        chunks.push(buf)
      })
      response.on('end', () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ status, body: Buffer.concat(chunks).toString('utf8') })
      })
      response.on('error', (err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(err)
      })
    })
    request.on('error', (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(err)
    })
    if (opts.body) request.write(opts.body)
    request.end()
  })
}

/**
 * @param {string} url
 * @param {{ headers?: Record<string, string>, body?: string, method?: string, timeoutMs?: number, retries?: number }} [opts]
 * @returns {Promise<{ status: number, body: string }>}
 */
export async function fetchRaw (url, opts = {}) {
  // A POST is not retried unless the caller asks: one that timed out may have landed, and a second would queue the NZB twice.
  const method = String(opts.method || (opts.body != null ? 'POST' : 'GET')).toUpperCase()
  const retries = opts.retries ?? (method === 'GET' || method === 'HEAD' ? 2 : 0)
  return withRetries(async () => {
    const res = await fetchRawOnce(url, opts)
    // Retry transient statuses the same way fetchText does
    if (res.status === 429 || (res.status >= 500 && res.status <= 599)) {
      throw new Error(`HTTP ${res.status}`)
    }
    return res
  }, { retries })
}

/**
 * Simple TTL cache.
 * @template T
 */
export function createTtlCache (ttlMs = 5 * 60 * 1000, max = 80) {
  /** @type {Map<string, { at: number, value: T }>} */
  const map = new Map()
  return {
    /** @param {string} key */
    get (key) {
      const hit = map.get(key)
      if (!hit) return null
      if (Date.now() - hit.at > ttlMs) {
        map.delete(key)
        return null
      }
      return hit.value
    },
    /**
     * @param {string} key
     * @param {T} value
     */
    set (key, value) {
      if (map.size >= max) {
        const oldest = map.keys().next().value
        if (oldest != null) map.delete(oldest)
      }
      map.set(key, { at: Date.now(), value })
    }
  }
}
