/**
 * Shared electron.net text fetch for seasonal host clients.
 */
import { net } from 'electron'

/**
 * @param {number} ms
 */
function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * The caller's deadline ran out. `hostFailure` is the error an earlier attempt of the same
 * request failed with on its own (its own timeout, a 5xx), when there was one: the deadline
 * only cut the retry short, so the host breaker counts that request as the host's failure.
 * @param {any} [hostFailure]
 */
function hostDeadlineError (hostFailure) {
  const error = new Error('host_deadline_aborted')
  error.code = 'HOST_DEADLINE_ABORTED'
  if (hostFailure && hostFailure.code !== 'HOST_DEADLINE_ABORTED') error.hostFailure = hostFailure
  return error
}

const remainingHostTime = opts => Number.isFinite(opts.deadlineAt) ? opts.deadlineAt - Date.now() : Infinity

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
 * @param {{ retries?: number, delayMs?: number, deadlineAt?: number }} [opts]
 * @returns {Promise<T>}
 */
async function withRetries (fn, opts = {}) {
  const retries = opts.retries ?? 2
  const delayMs = opts.delayMs ?? 400
  let last
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (remainingHostTime(opts) <= 0) throw hostDeadlineError(last)
    try {
      return await fn()
    } catch (e) {
      const prior = last
      last = e
      if (remainingHostTime(opts) <= 0 || e?.code === 'HOST_DEADLINE_ABORTED') {
        throw hostDeadlineError(e?.code === 'HOST_DEADLINE_ABORTED' ? prior : e)
      }
      if (attempt >= retries || !isRetryableError(e)) throw e
      const delay = delayMs * (attempt + 1)
      await sleep(Math.min(delay, remainingHostTime(opts)))
    }
  }
  throw last
}

/**
 * @param {string} url
 * @param {{ headers?: Record<string, string>, timeoutMs?: number, deadlineAt?: number }} [opts]
 * @returns {Promise<string>}
 */
function fetchTextOnce (url, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 15000
  const remaining = remainingHostTime(opts)
  if (remaining <= 0) return Promise.reject(hostDeadlineError())
  const deadlineLimited = remaining <= timeoutMs
  return new Promise((resolve, reject) => {
    const request = net.request({ url, method: 'GET' })
    request.setHeader('User-Agent', 'Shiru-Seasonal-AutoGrab/0.1')
    for (const [k, v] of Object.entries(opts.headers || {})) {
      request.setHeader(k, v)
    }
    let body = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try { request.abort() } catch (_) {}
      reject(deadlineLimited ? hostDeadlineError() : new Error(`timeout ${timeoutMs}ms`))
    }, Math.min(timeoutMs, remaining))

    request.on('response', (response) => {
      if (response.statusCode && response.statusCode >= 400) {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          reject(new Error(`HTTP ${response.statusCode}`))
        }
        return
      }
      response.on('data', (chunk) => { if (!settled) body += chunk.toString() })
      response.on('end', () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (remainingHostTime(opts) <= 0) reject(hostDeadlineError())
        else resolve(body)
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
}

/**
 * @param {string} url
 * @param {{ headers?: Record<string, string>, timeoutMs?: number, retries?: number, deadlineAt?: number }} [opts]
 * @returns {Promise<string>}
 */
export function fetchText (url, opts = {}) {
  const retries = opts.retries ?? 2
  return withRetries(() => fetchTextOnce(url, opts), { retries, deadlineAt: opts.deadlineAt })
}

/**
 * @param {string} url
 * @param {{ headers?: Record<string, string>, body?: string, method?: string, timeoutMs?: number }} [opts]
 * @returns {Promise<{ status: number, body: string }>}
 */
function fetchRawOnce (url, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 15000
  const method = opts.method || 'GET'
  return new Promise((resolve, reject) => {
    const request = net.request({ url, method })
    request.setHeader('User-Agent', 'Shiru-Seasonal-AutoGrab/0.1')
    for (const [k, v] of Object.entries(opts.headers || {})) {
      request.setHeader(k, v)
    }
    let body = ''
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
        bodyBytes += Buffer.byteLength(chunk)
        if (opts.maxResponseBytes != null && bodyBytes > opts.maxResponseBytes) {
          settled = true
          clearTimeout(timer)
          try { request.abort() } catch (_) {}
          reject(new Error('provider_response_too_large'))
          return
        }
        body += chunk.toString()
      })
      response.on('end', () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ status, body })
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
