import { expose, proxy } from 'comlink'

// Lock down same-origin storage & cross-context channels (both own properties and prototype getters)
// before any third-party extension module is imported so extension code running inside this Web Worker
// cannot read or tamper with Shiru's IndexedDB settings/caches.
const BLOCKED_WORKER_APIS = [
  'indexedDB',
  'webkitIndexedDB',
  'IDBFactory',
  'IDBDatabase',
  'IDBOpenDBRequest',
  'caches',
  'CacheStorage',
  'BroadcastChannel',
  'Worker',
  'SharedWorker',
  'XMLHttpRequest',
  'EventSource',
  'WebSocket',
  'importScripts'
]
for (const apiName of BLOCKED_WORKER_APIS) {
  let target = globalThis
  while (target && target !== Object.prototype) {
    if (Object.prototype.hasOwnProperty.call(target, apiName)) {
      try {
        Object.defineProperty(target, apiName, { value: undefined, writable: false, configurable: false })
      } catch {}
    }
    target = Object.getPrototypeOf(target)
  }
  try {
    Object.defineProperty(globalThis, apiName, { value: undefined, writable: false, configurable: false })
  } catch {}
}
// Guard globalThis.fetch before any extension module code evaluates so extension top-level
// imports cannot hit Capacitor's local file/HTTP proxy routes (including percent-encoded paths).
if (typeof globalThis.fetch === 'function') {
  const rawWorkerFetch = globalThis.fetch.bind(globalThis)
  const CAP_INTERNAL_RX = /^\/_capacitor_(file|content|https?_interceptor)_/i
  const isBlockedCapacitorPath = (pathname) => {
    let cur = String(pathname || '')
    for (let i = 0; i < 3; i++) {
      if (CAP_INTERNAL_RX.test(cur)) return true
      let decoded = cur
      try { decoded = decodeURIComponent(cur) } catch { break }
      if (decoded === cur) break
      cur = decoded
    }
    return false
  }
  const workerOrigin = (() => {
    try {
      const loc = globalThis.location?.href || ''
      if (!loc || loc.startsWith('blob:')) return ''
      return new URL(loc).origin
    } catch {
      return ''
    }
  })()
  globalThis.fetch = (input, init) => {
    const rawUrl = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : String(input || ''))
    try {
      const parsed = new URL(rawUrl, globalThis.location?.href || 'https://localhost/')
      if (isBlockedCapacitorPath(parsed.pathname)) {
        return Promise.reject(new Error('Blocked Capacitor internal route from extension worker'))
      }
      if (workerOrigin && parsed.origin === workerOrigin && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') && !parsed.port) {
        return Promise.reject(new Error('Blocked same-origin app route from extension worker'))
      }
    } catch {}
    return rawWorkerFetch(input, init)
  }
}
try {
  if (globalThis.navigator) {
    let navTarget = globalThis.navigator
    while (navTarget && navTarget !== Object.prototype) {
      if (Object.prototype.hasOwnProperty.call(navTarget, 'storage')) {
        try {
          Object.defineProperty(navTarget, 'storage', { value: undefined, writable: false, configurable: false })
        } catch {}
      }
      navTarget = Object.getPrototypeOf(navTarget)
    }
    Object.defineProperty(globalThis.navigator, 'storage', { value: undefined, writable: false, configurable: false })
  }
} catch {}

/** @typedef {import('../../../extensions').TorrentQuery} Options */
/** @typedef {import('../../../extensions').TorrentResult} Result */
/** @typedef {import('../../../extensions/sources/abstract.js').default} AbstractSource */

/**
 * Checks whether a module consists only of re-exports or placeholders.
 * Stub modules typically contain no executable logic such as classes, functions, or arrow functions.
 *
 * @param {string} module The module source code.
 * @returns {boolean} True if the module appears to be a stub, otherwise false.
 */
function isStubModule(module) {
  const stripped = module.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').trim()
  return (!/(class|function|async\s+function|=>)/.test(stripped))
}

class Worker {
  id
  source
  module
  type
  cache = new Map()
  #abortController = new AbortController()

  /**
   * Creates a promise that rejects once the worker is terminated.
   */
  #terminated() {
    const { signal } = this.#abortController
    return new Promise((_, reject) => {
      if (signal.aborted) return reject(new Error(`Worker ${this.id} was terminated`))
      signal.addEventListener('abort', () => reject(new Error(`Worker ${this.id} was terminated`)), { once: true })
    })
  }

  /**
   * Load and validate the source from code
   *
   * @param {string} id
   * @param {'torrent'} type
   * @param {object} module
   * @param {{settings: Record<string, any>, bypassCORS: boolean}} opts
   * @returns {Promise<{ validated: true } | { error: string } | { stub: boolean, error: string }>}
   */
  async initialize(id, type = 'torrent', module, opts) {
    this.type = type
    this.module = module
    try {
      let source
      if (id.startsWith('extension:')) source = (await Promise.race([import(/* webpackIgnore: true */ module), this.#terminated()])).default
      else {
        const blob = new Blob([module], { type: 'application/javascript' })
        const blobUrl = URL.createObjectURL(blob)
        try {
          source = (await Promise.race([import(/* webpackIgnore: true */ blobUrl), this.#terminated()])).default
        } finally {
          URL.revokeObjectURL(blobUrl)
        }
      }
      source.anitomyscript = (await Promise.race([import('anitomyscript'), this.#terminated()])).default
      if (Object.keys(opts.settings ?? {}).length) source.settings = opts.settings
      this.id = id
      this.source = source

      let validated = false
      if (opts.desktopFetchBridge && !opts.bypassCORS) {
        globalThis.fetch = createDesktopBridge(globalThis.fetch.bind(globalThis))
      }
      if (opts.bypassCORS) {
        try { validated = await Promise.race([this.source.validate(), this.#terminated()]) } catch {}
        if (!validated) {
          globalThis.fetch = createBridge() // hacky Android workaround for Access-Control-Allow-Origin error.
          validated = await Promise.race([this.source.validate(), this.#terminated()])
        }
      } else validated = await Promise.race([this.source.validate(), this.#terminated()])
      if (!validated) return { error: 'The content source appears to be unreachable.' }

      return { validated: true }
    } catch (err) {
      return { stub: isStubModule(module), error: err.message }
    }
  }

  /**
   * Updates the settings on the active source instance and clears the query cache.
   * Called by the extension manager when the user changes an extension setting.
   *
   * @param {Record<string, any>} settings The settings object to apply.
   * @returns {Promise<void>}
   */
  async updateSettings(settings = {}) {
    this.cache.clear()
    this.source.settings = settings
  }

  /**
   * Determines whether the currently loaded module is considered invalid.
   * A module is treated as "bad" when no source has been initialized and the module code is detected as a stub-only implementation.
   *
   * @returns {boolean} True if the module is missing a source and is a stub, otherwise false.
   */
  hasBadModule() {
    return !this.source
  }

  #setCache(cacheKey, query) {
    const now = Date.now()
    this.cache.delete(cacheKey)
    this.cache.set(cacheKey, { query, timestamp: now })
    // Prune expired or overflowing query results so worker memory stays bounded across long sessions.
    if (this.cache.size > 100) {
      for (const [k, entry] of this.cache) {
        if (now - entry.timestamp > 90_000 || this.cache.size > 100) this.cache.delete(k)
        if (this.cache.size <= 100) break
      }
    }
  }

  /**
   * @param {Options} options
   * @param {{ movie: boolean, batch: boolean }} types
   * @param {boolean} online
   * @param {{enabled: boolean}} sourceOptions
   */
  async query(options, types = {}, online, sourceOptions) {
    /** @type {Promise<{ results: Result[], errors: string[] }>[]} */
    const promises = []
    if (!sourceOptions?.enabled) return { results: [], errors: [{ message: 'Extension is not enabled.. skipping...' }] }

    const cacheKey = JSON.stringify({ options, types })
    const cached = this.cache.get(cacheKey)
    if (cached && (((Date.now() - cached.timestamp) <= 90000) || !online)) {
      console.debug(`worker:${this.id} The previously cached extension results are less than two minutes old, returning cached results...`)
      return cached.query
    }

    if (online) promises.push(this._querySource(this.source, options, types))
    /** @type {Result[]} */
    const results = []
    const errors = []
    for (const res of await Promise.race([Promise.all(promises), this.#terminated()])) {
      results.push(...res.results)
      errors.push(...res.errors)
    }
    const noResults = (!online || (!results?.length && !errors?.length)) ? [{ message: 'Source ' + this.id + ' found no results.' + (!online ? ' Network is offline.' : '') }] : null
    if (online && !errors?.length) this.#setCache(cacheKey, { results, errors: noResults || errors })
    return { results, errors: noResults || errors }
  }

  /**
   * @param {AbstractSource} source
   * @param {Options} options
   * @param {{ movie: boolean, batch: boolean }} types
   * @returns {Promise<{ results: Result[], errors: string[] }>}
   */
  async _querySource(source, options, { movie, batch } = {}) {
    const promises = []
    if (this.type === 'torrent') {
      promises.push(source.single(options))
      if (movie) promises.push(source.movie(options))
      if (batch) promises.push(source.batch(options))
    }

    const results = []
    const errors = []
    for (const result of await Promise.race([Promise.allSettled(promises), this.#terminated()])) {
      if (result.status === 'fulfilled') {
        results.push(...result.value)
      } else {
        console.debug(result)
        errors.push('Source ' + this.id + ' failed to load results:\n' + result.reason.message)
      }
    }

    return { results, errors }
  }

  /**
   * Whether the loaded extension implements the optional structured `list(options)` method
   * (returning a `.list.json` v2 or `RankResponse` for Shiru's local client-side ranker).
   *
   * @returns {Promise<boolean>}
   */
  async hasList() {
    return typeof this.source?.list === 'function'
  }

  /**
   * Query the extension's optional structured `list(options)` method.
   * Supports optional streaming callbacks via `onUpdate` (Comlink-proxied from the main thread) so slow
   * multi-source extensions can stream partial results and an approximate progress bar while searching.
   *
   * @param {Options} options
   * @param {boolean} online
   * @param {{ enabled?: boolean, fresh?: boolean }} sourceOptions
   * @param {((event: { type: 'progress', progress: number, stage?: string, found?: number } | { type: 'partial', list: any }) => void) | null} [onUpdate]
   * @returns {Promise<{ list: any, errors: Array<{ message: string }> }>}
   */
  async queryList(options, online, sourceOptions = {}, onUpdate = null) {
    if (!sourceOptions?.enabled) return { list: null, errors: [{ message: 'Extension is not enabled.. skipping...' }] }
    if (typeof this.source?.list !== 'function') return { list: null, errors: [] }

    const cacheKey = `list:${JSON.stringify(options)}`
    const cached = !sourceOptions.fresh ? this.cache.get(cacheKey) : null
    if (cached && (((Date.now() - cached.timestamp) <= 90000) || !online)) {
      console.debug(`worker:${this.id} Returning cached structured list...`)
      return cached.query
    }

    if (!online) return { list: null, errors: [{ message: 'Source ' + this.id + ' found no results. Network is offline.' }] }

    let finished = false
    const onProgress = typeof onUpdate === 'function'
      ? (evt) => {
          if (finished || this.#abortController.signal.aborted || !evt || typeof evt !== 'object') return
          const raw = Number(evt.progress)
          const progress = Number.isFinite(raw) ? Math.max(0, Math.min(1, raw > 1 ? raw / 100 : raw)) : 0
          const stage = typeof evt.stage === 'string' ? evt.stage.slice(0, 120) : ''
          const found = Number.isSafeInteger(evt.found) && evt.found >= 0 ? evt.found : undefined
          Promise.resolve(onUpdate({ type: 'progress', progress, stage, ...(found !== undefined ? { found } : {}) })).catch(() => {})
        }
      : undefined
    const onPartial = typeof onUpdate === 'function'
      ? (partialList) => {
          if (finished || this.#abortController.signal.aborted || !partialList || typeof partialList !== 'object') return
          Promise.resolve(onUpdate({ type: 'partial', list: partialList })).catch(() => {})
        }
      : undefined

    try {
      const list = await Promise.race([
        this.source.list(options, {
          fresh: sourceOptions.fresh === true,
          bypassIndex: sourceOptions.bypassIndex === true,
          ...(onProgress ? { onProgress } : {}),
          ...(onPartial ? { onPartial } : {})
        }),
        this.#terminated()
      ])
      finished = true
      const out = { list: list && typeof list === 'object' ? list : null, errors: [] }
      if (out.list) this.#setCache(cacheKey, out)
      return out
    } catch (error) {
      finished = true
      console.debug(error)
      return { list: null, errors: [{ message: 'Source ' + this.id + ' failed to load results:\n' + (error?.message || String(error)) }] }
    }
  }

  async validate() {
    return !!(await Promise.race([this.source.validate(), this.#terminated()]))
  }

  terminate() {
    this.#abortController.abort()
    self.close()
  }
}

/**
 * Creates a simple fetch bridge for workers that forwards requests to the main thread.
 * Used for bypassing CORS by letting the main thread perform the request.
 *
 * @returns {function(string, RequestInit=): Promise<{ok: boolean, status: number, text: function(): Promise<string>, json: function(): Promise<any>}>}
 * A function that works like fetch but runs through the main thread.
 */
function createBridge() {
  const pending = new Map()
  let counter = 0

  /**
   * Handles fetch results sent back from the main thread.
   * Matches them to pending requests and resolves/rejects accordingly.
   */
  self.addEventListener('message', (event) => {
    const { type, requestId, ok, status, text, json, error } = event.data || {}
    if (type !== 'RESULT') return
    if (!pending.has(requestId)) return
    const { resolve, reject } = pending.get(requestId)
    pending.delete(requestId)
    if (error) reject(new Error(error))
    else  resolve({ ok, status, text: async () => text, json: async () => json })
  })

  /** Sends a fetch request to the main thread and waits for the result. */
  return async function bridge(url, options = {}) {
    const requestId = `fetch-${++counter}`
    postMessage({ type: 'FETCH', requestId, url, options })
    return new Promise((resolve, reject) => pending.set(requestId, { resolve, reject }))
  }
}

/**
 * Desktop Electron fetch wrapper for packaged production builds (`webSecurity: true`):
 * - Uses native `fetch` directly for local/Tailscale/non-HTTP URLs (preserving live NDJSON streaming
 *   on local index servers which send `Access-Control-Allow-Origin: *`) and for public CORS-enabled APIs.
 * - Transparently falls back to Electron main's public-only `extensionFetch` proxy whenever a public
 *   origin fails native `fetch` with a CORS `TypeError`, remembering that origin for the session.
 * - Constructs a real Web Standard `Response` from the main-process bytes + headers.
 *
 * @param {typeof fetch} nativeFetch
 */
function createDesktopBridge(nativeFetch) {
  const pending = new Map()
  const proxiedOrigins = new Set()
  let counter = 0

  self.addEventListener('message', (event) => {
    const { type, requestId, status, statusText, url, headers, body, error } = event.data || {}
    if (type !== 'RESULT') return
    if (!pending.has(requestId)) return
    const { resolve, reject } = pending.get(requestId)
    pending.delete(requestId)
    if (error) {
      reject(new Error(error))
      return
    }
    const statusCode = Number(status) || 200
    const noBodyStatus = statusCode === 204 || statusCode === 205 || statusCode === 304
    const res = new Response(noBodyStatus ? null : (body || new Uint8Array(0)), {
      status: statusCode,
      statusText: statusText || '',
      headers: Array.isArray(headers) ? headers : undefined
    })
    if (url) {
      try { Object.defineProperty(res, 'url', { value: url }) } catch {}
    }
    resolve(res)
  })

  const isLocalHost = (hostname) => {
    const h = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase()
    if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true
    if (h === '::1' || h === '::' || /^fe80:/i.test(h) || /^f[cd]/i.test(h)) return true
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h)
    if (!m) return !h.includes('.')
    const a = Number(m[1]); const b = Number(m[2])
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
  }

  const serializeHeaders = (hdrs) => {
    if (!hdrs) return {}
    if (typeof Headers !== 'undefined' && hdrs instanceof Headers) {
      return Object.fromEntries(hdrs.entries())
    }
    if (Array.isArray(hdrs)) return Object.fromEntries(hdrs)
    if (typeof hdrs === 'object') return { ...hdrs }
    return {}
  }

  const proxyFetch = (urlStr, init = {}) => {
    const signal = init?.signal
    if (signal?.aborted) return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'))
    const requestId = `dfetch-${++counter}`
    const safeOpts = {
      method: init?.method || 'GET',
      headers: serializeHeaders(init?.headers),
      body: typeof init?.body === 'string' || init?.body instanceof Uint8Array ? init.body : undefined
    }
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        if (!pending.has(requestId)) return
        pending.delete(requestId)
        reject(new DOMException('The operation was aborted.', 'AbortError'))
      }
      if (signal) signal.addEventListener('abort', onAbort, { once: true })
      pending.set(requestId, {
        resolve: (val) => {
          if (signal) signal.removeEventListener('abort', onAbort)
          resolve(val)
        },
        reject: (err) => {
          if (signal) signal.removeEventListener('abort', onAbort)
          reject(err)
        }
      })
      postMessage({ type: 'FETCH', requestId, url: urlStr, options: safeOpts })
    })
  }

  return async function desktopFetch(input, init) {
    const urlStr = typeof input === 'string' ? input : (input instanceof URL ? input.toString() : String(input?.url || ''))
    let parsed
    try { parsed = new URL(urlStr) } catch { return nativeFetch(input, init) }
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || isLocalHost(parsed.hostname)) {
      return nativeFetch(input, init)
    }

    const reqInit = (typeof Request !== 'undefined' && input instanceof Request)
      ? { method: init?.method || input.method, headers: init?.headers || input.headers, body: init?.body, signal: init?.signal || input.signal }
      : (init || {})

    if (proxiedOrigins.has(parsed.origin)) {
      return proxyFetch(urlStr, reqInit)
    }

    try {
      return await nativeFetch(input, init)
    } catch (err) {
      if (reqInit?.signal?.aborted || err?.name === 'AbortError' || err?.name === 'TimeoutError') throw err
      if (err instanceof TypeError) {
        proxiedOrigins.add(parsed.origin)
        return proxyFetch(urlStr, reqInit)
      }
      throw err
    }
  }
}

expose(proxy(new Worker()))