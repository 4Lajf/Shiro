import { expose, proxy } from 'comlink'
import anitomyscript from 'anitomyscript'

// Pre-warm anitomyscript's WASM module before locking down XMLHttpRequest and same-origin
// localhost fetch: Emscripten loads `anitomyscript.wasm` via XHR on Electron `file://` URLs
// and via same-origin `fetch('http://localhost/...')` on Capacitor Android. Once instantiated,
// `anitomyscript` caches its WASM instance in closure memory and never touches XHR/fetch again.
// No third-party extension code is loaded until `initialize()` awaits `lockdownReady`.
let lockedDown = false
let fetchBridgeInstalled = false

function isPrivateOrLocalHost (rawHost) {
  const host = String(rawHost || '').trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase()
  if (!host) return true
  if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1' || host === '::') return true
  if (host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan') || host.endsWith('.home')) return true
  // Unwrap IPv4-mapped IPv6
  if (host.startsWith('::ffff:')) {
    const tail = host.slice('::ffff:'.length)
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(tail)) return isPrivateOrLocalHost(tail)
    const hexM = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail)
    if (hexM) {
      const hi = parseInt(hexM[1], 16)
      const lo = parseInt(hexM[2], 16)
      return isPrivateOrLocalHost(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`)
    }
    return true
  }
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (v4) {
    const a = Number(v4[1])
    const b = Number(v4[2])
    if (a === 0 || a === 10 || a === 127 || a >= 224) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true
    return false
  }
  if (host.includes(':')) {
    if (/^(fc|fd|fe[89ab]|ff)/i.test(host) || /^0*:0*:0*:0*:0*:0*:0*:[01]$/.test(host)) return true
    return false
  }
  // Single-label hostnames (mDNS/LAN/Docker service names) or integer/octal IP shorthands
  if (!host.includes('.') || /^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return true
  return false
}

function lockdownWorker () {
  if (lockedDown) return
  lockedDown = true
  // Lock down same-origin storage & cross-context channels (both own properties and prototype getters)
  // before any third-party extension module is imported so extension code running inside this Web Worker
  // cannot read or tamper with Shiro's IndexedDB settings/caches.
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
    const extractFetchUrl = (input) => {
      if (typeof input === 'string') return input
      if (input instanceof URL) return input.href
      if (typeof Request !== 'undefined' && input instanceof Request) return input.url
      return String(input ?? '')
    }
    globalThis.fetch = (input, init) => {
      const rawUrl = extractFetchUrl(input)
      let parsed
      try {
        parsed = new URL(rawUrl, globalThis.location?.href || 'https://localhost/')
      } catch {
        return Promise.reject(new TypeError('Invalid URL in extension worker fetch'))
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return Promise.reject(new Error('Only http and https URLs are permitted from extension workers.'))
      }
      if (isBlockedCapacitorPath(parsed.pathname)) {
        return Promise.reject(new Error('Blocked Capacitor internal route from extension worker'))
      }
      if (isPrivateOrLocalHost(parsed.hostname)) {
        return Promise.reject(new Error('Access denied: requests to private or local network addresses are not permitted.'))
      }
      if (workerOrigin && parsed.origin === workerOrigin && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
        return Promise.reject(new Error('Blocked same-origin app route from extension worker'))
      }
      // Normalize input to the validated URL string and strip spoofable referrer/credentials.
      const baseInit = (typeof Request !== 'undefined' && input instanceof Request)
        ? { method: init?.method || input.method, headers: init?.headers || input.headers, body: init?.body, signal: init?.signal || input.signal }
        : (init ? { ...init } : {})
      delete baseInit.referrer
      delete baseInit.referrerPolicy
      baseInit.credentials = 'omit'
      return rawWorkerFetch(parsed.toString(), baseInit)
    }
    // The browser's own fetch sits on the worker's prototype, where extension code could still take it: the guarded one goes there too.
    const guardedFetch = globalThis.fetch
    for (let target = Object.getPrototypeOf(globalThis); target && target !== Object.prototype; target = Object.getPrototypeOf(target)) {
      if (!Object.prototype.hasOwnProperty.call(target, 'fetch')) continue
      try { Object.defineProperty(target, 'fetch', { value: guardedFetch, writable: false, configurable: false }) } catch {}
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
}

const lockdownReady = Promise.resolve()
  .then(() => anitomyscript('[Shiro] Warmup - 01 [1080p].mkv'))
  .catch(() => null)
  .finally(() => { lockdownWorker() })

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
  indexSetting = ''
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
      await Promise.race([lockdownReady, this.#terminated()])
      lockdownWorker()
      // Install the main-thread fetch bridge BEFORE importing untrusted extension code so top-level
      // statements cannot capture an unbridged globalThis.fetch or bypass SSRF/DNS-pinning rules.
      if ((opts?.desktopFetchBridge || opts?.bypassCORS) && !fetchBridgeInstalled) {
        fetchBridgeInstalled = true
        globalThis.fetch = createFetchBridge(globalThis.fetch.bind(globalThis))
      }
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
      source.anitomyscript = anitomyscript
      if (Object.keys(opts.settings ?? {}).length) source.settings = opts.settings
      this.id = id
      this.source = source
      this.indexSetting = String(opts?.indexSetting || '')

      const validated = await this.#validateSource()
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
    if (!this.source) return // its code did not load yet: it is given the settings when it does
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
   * (returning a `.list.json` v2 or `RankResponse` for Shiro's local client-side ranker).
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

  async #validateSource() {
    let validated = !!(await Promise.race([this.source.validate(), this.#terminated()]))
    if (!validated && this.indexSetting && this.source?.settings && String(this.source.settings[this.indexSetting] || '').trim()) {
      // Extensions with an optional pre-built index URL (such as Release Matcher) fall back to
      // live search when the configured index server is offline (e.g. Tailscale off or PC asleep).
      // Re-check validate() without the index URL so an unreachable index never kills the worker.
      const savedSettings = this.source.settings
      try {
        this.source.settings = { ...savedSettings, [this.indexSetting]: '' }
        validated = !!(await Promise.race([this.source.validate(), this.#terminated()]))
      } catch {
        validated = false
      } finally {
        this.source.settings = savedSettings
      }
    }
    return validated
  }

  async validate() {
    return this.#validateSource()
  }

  terminate() {
    this.#abortController.abort()
    self.close()
  }
}

/**
 * CORS / Mixed-Content fallback fetch wrapper for packaged desktop Electron (`webSecurity: true`) and Android Capacitor:
 * - Uses native `fetch` directly first (preserving live NDJSON streaming on loopback local index servers
 *   and public CORS-enabled APIs).
 * - Transparently falls back to the main-thread `FETCH` bridge whenever `nativeFetch` throws a `TypeError`
 *   (CORS on public APIs, or Chromium Mixed-Content blocking cleartext LAN index URLs inside `blob:https://localhost`
 *   workers on Android), caching `parsed.origin` only after the bridged fetch succeeds.
 * - The main-thread bridge (`manager.js`) enforces strict public-only SSRF checks for general requests and a
 *   narrow path+origin allowlist for configured Shiro PC / standalone `anime-release-index` search endpoints.
 * - Constructs a real Web Standard `Response` from either `body` (`Uint8Array`) or `text` (`string`).
 *
 * @param {typeof fetch} nativeFetch
 */
function createFetchBridge(nativeFetch) {
  const pending = new Map()
  const proxiedOrigins = new Set()
  let counter = 0

  const safeResponseHeaders = (raw) => {
    const out = new Headers()
    if (!raw) return out
    const entries = Array.isArray(raw) ? raw : (typeof raw === 'object' ? Object.entries(raw) : [])
    for (const entry of entries) {
      if (!Array.isArray(entry) || entry.length < 2) continue
      const k = String(entry[0] || '').trim()
      const v = entry[1]
      if (!k || v == null) continue
      try { out.append(k, Array.isArray(v) ? v.join(', ') : String(v)) } catch {}
    }
    return out
  }

  self.addEventListener('message', (event) => {
    const { type, requestId, status, statusText, url, headers, body, text, error } = event.data || {}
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
    const payload = noBodyStatus ? null : (body !== undefined ? body : (typeof text === 'string' ? text : new Uint8Array(0)))
    const res = new Response(payload, {
      status: statusCode,
      statusText: statusText || '',
      headers: safeResponseHeaders(headers)
    })
    if (url) {
      try { Object.defineProperty(res, 'url', { value: url }) } catch {}
    }
    resolve(res)
  })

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
    const urlStr = typeof input === 'string'
      ? input
      : (input instanceof URL
          ? input.href
          : (typeof Request !== 'undefined' && input instanceof Request ? input.url : String(input ?? '')))
    let parsed
    try {
      parsed = new URL(urlStr, globalThis.location?.href || 'https://localhost/')
    } catch {
      return Promise.reject(new TypeError('Invalid URL in extension worker fetch'))
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return Promise.reject(new Error('Only http and https URLs are permitted from extension workers.'))
    }

    const reqInit = (typeof Request !== 'undefined' && input instanceof Request)
      ? { method: init?.method || input.method, headers: init?.headers || input.headers, body: init?.body, signal: init?.signal || input.signal }
      : (init || {})

    // Always route HTTP(S) extension requests through the main-thread SSRF/DNS-pinned bridge.
    return proxyFetch(parsed.toString(), reqInit)
  }
}

expose(proxy(new Worker()))