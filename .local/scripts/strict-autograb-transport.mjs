/**
 * Node-side implementation of the narrow `window.seasonal` search IPC surface used by
 * `cascadeSearch`.  It exists so the certified benchmark can execute the production
 * cascade rather than a lookalike search ladder.
 *
 * This module deliberately does only bounded HTTP index requests.  It never opens a
 * torrent client, follows a magnet, writes a payload, or requests torrent content.
 *
 * Install it on `window.seasonal` before dynamically importing cascadeSearch:
 *
 *   const transport = createStrictAutoGrabTransport()
 *   transport.install()
 *   const { cascadeSearch } = await import('../../common/modules/seasonal/grab/cascadeSearch.js')
 *   const run = transport.beginRun({ targetId: target.anilistId })
 *   const result = await cascadeSearch(target, settings, { serial: true })
 *   const requestTrace = transport.endRun(run)
 *
 * `bridge.js` captures `window.seasonal` at module evaluation time, so installation must
 * happen before importing the cascade; doing it later would silently benchmark the no-op
 * browser fallback instead.
 */

import { createHash } from 'node:crypto'
import { parseNyaaHtml, parseNyaaRssXml, nyaaHtmlUrl } from '../../electron/src/main/seasonal/nyaaHtmlParse.js'
import {
  animetoshoRows,
  archiveWorthAsking,
  dominantAid,
  mapAnimetoshoRow,
  withNzbVariants
} from '../../electron/src/main/seasonal/animetoshoParse.js'
import { mapTorrentioStream, torrentioUrl } from '../../electron/src/main/seasonal/torrentioParse.js'
import { parseTokyoToshoFeed, tokyoToshoUrl } from '../../electron/src/main/seasonal/tokyotoshoParse.js'
import { expandTsukihimeRows } from '../../electron/src/main/seasonal/tsukihimeParse.js'

/** Matches the Electron Nyaa client backstop. */
export const STRICT_NYAA_MAX_URL = 1100
/** Electron's ordinary host request deadline.  The benchmark may lower, never remove it. */
export const STRICT_TRANSPORT_DEFAULT_TIMEOUT_MS = 15_000
/** Search index responses should be tiny; this prevents a hostile/broken endpoint from growing memory. */
export const STRICT_TRANSPORT_DEFAULT_MAX_RESPONSE_BYTES = 4 * 1024 * 1024
export const STRICT_AUTOGRAB_TRANSPORT_VERSION = 'strict-autograb-transport-v1'

const USER_AGENT = 'Shiru-Seasonal-AutoGrab/0.1'
const SECRET_KEY = /(?:api[-_]?key|token|secret|password|authorization|auth)/i

/** @param {unknown} value */
function errorMessage (value) {
  return String(value?.message || value || 'unknown_error').replace(/\s+/g, ' ').slice(0, 300)
}

/** @param {Uint8Array} bytes */
function sha256Bytes (bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/** Remove credentials but keep the concrete endpoint and non-secret query semantics replayable. */
function redactUrl (raw) {
  try {
    const url = new URL(String(raw))
    for (const key of [...url.searchParams.keys()]) {
      if (SECRET_KEY.test(key)) url.searchParams.set(key, '[REDACTED]')
    }
    return url.toString()
  } catch {
    return String(raw || '').replace(/([?&](?:api[-_]?key|token|secret|password|authorization|auth)[^=]*=)[^&\s]*/gi, '$1[REDACTED]')
  }
}

/**
 * Preserve the request shape in the trace without accidentally serialising credentials.
 * @param {any} value
 * @param {string} [key]
 * @param {number} [depth]
 */
function redactValue (value, key = '', depth = 0) {
  if (SECRET_KEY.test(key)) return '[REDACTED]'
  if (value == null || typeof value === 'boolean' || typeof value === 'number') return value
  if (typeof value === 'string') return value.length > 1_000 ? `${value.slice(0, 1_000)}…` : value
  if (depth >= 5) return '[TRUNCATED]'
  if (Array.isArray(value)) return value.slice(0, 50).map((entry) => redactValue(entry, '', depth + 1))
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).slice(0, 100).map(([k, v]) => [k, redactValue(v, k, depth + 1)]))
  }
  return String(value)
}

/** @param {number} value @param {number} fallback @param {number} max */
function boundedPositiveInt (value, fallback, max) {
  const n = Math.floor(Number(value))
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback
}

/** @param {any} response @param {number} maxBytes @param {AbortController} controller */
async function readBoundedResponseBytes (response, maxBytes, controller) {
  const declared = Number(response?.headers?.get?.('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    controller.abort()
    const error = new Error(`response_too_large:${declared}>${maxBytes}`)
    error.code = 'response_too_large'
    throw error
  }

  const reader = response?.body?.getReader?.()
  if (!reader) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > maxBytes) {
      const error = new Error(`response_too_large:${bytes.byteLength}>${maxBytes}`)
      error.code = 'response_too_large'
      throw error
    }
    return bytes
  }

  /** @type {Uint8Array[]} */
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value)
      total += chunk.byteLength
      if (total > maxBytes) {
        controller.abort()
        const error = new Error(`response_too_large:${total}>${maxBytes}`)
        error.code = 'response_too_large'
        throw error
      }
      chunks.push(chunk)
    }
  } finally {
    try { reader.releaseLock?.() } catch (_) {}
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/** @param {any} trace */
function cloneTrace (trace) {
  return JSON.parse(JSON.stringify(trace))
}

/**
 * A Node transport object shaped exactly like the seasonal preload search methods.
 *
 * Each method resolves to `{ ok, items }`; `searchAnimetosho` additionally preserves the
 * preload's `anidbAid` enrichment.  Error behaviour follows the Electron clients: Nyaa
 * itself reports `ok:false`; the other host clients convert ordinary network errors into
 * an empty successful response, while the full evidence is retained in `getTrace()`.
 *
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   timeoutMs?: number,
 *   maxResponseBytes?: number,
 *   userAgent?: string,
 *   now?: () => number
 * }} [opts]
 */
export function createStrictAutoGrabTransport (opts = {}) {
  const fetchImpl = opts.fetchImpl || globalThis.fetch
  if (typeof fetchImpl !== 'function') throw new Error('strict_transport_fetch_unavailable')
  const timeoutMs = boundedPositiveInt(opts.timeoutMs, STRICT_TRANSPORT_DEFAULT_TIMEOUT_MS, 60_000)
  const maxResponseBytes = boundedPositiveInt(
    opts.maxResponseBytes,
    STRICT_TRANSPORT_DEFAULT_MAX_RESPONSE_BYTES,
    64 * 1024 * 1024
  )
  const userAgent = String(opts.userAgent || USER_AGENT)
  const now = typeof opts.now === 'function' ? opts.now : Date.now
  /** @type {Map<string, any>} */
  const runs = new Map()
  let activeRunId = null
  let nextRun = 0

  function beginRun (meta = {}) {
    if (activeRunId) throw new Error(`strict_transport_run_already_active:${activeRunId}`)
    const id = String(meta?.runId || `strict-${now()}-${++nextRun}`)
    if (runs.has(id)) throw new Error(`strict_transport_duplicate_run_id:${id}`)
    const trace = {
      version: STRICT_AUTOGRAB_TRANSPORT_VERSION,
      runId: id,
      startedAt: new Date(now()).toISOString(),
      endedAt: null,
      meta: redactValue(meta),
      requestDeadlineMs: timeoutMs,
      maxResponseBytes,
      requests: []
    }
    runs.set(id, trace)
    activeRunId = id
    return id
  }

  function activeTrace () {
    if (!activeRunId) beginRun({ implicit: true })
    return runs.get(activeRunId)
  }

  /** @param {string} [runId] */
  function getTrace (runId = activeRunId || undefined) {
    const trace = runs.get(runId)
    return trace ? cloneTrace(trace) : null
  }

  /** @param {string} [runId] */
  function endRun (runId = activeRunId || undefined) {
    const id = String(runId || '')
    const trace = runs.get(id)
    if (!trace) throw new Error(`strict_transport_unknown_run:${id || '(none)'}`)
    if (!trace.endedAt) trace.endedAt = new Date(now()).toISOString()
    if (activeRunId === id) activeRunId = null
    return cloneTrace(trace)
  }

  /**
   * Execute a bounded, evidence-recorded HTTP GET.  The returned body is held only long
   * enough to invoke the shared production parser; normal traces retain its digest, never
   * the body itself.
   */
  async function getText ({ host, transportMethod, url, payload = {}, options = {} }) {
    const trace = activeTrace()
    const record = {
      id: trace.requests.length + 1,
      host,
      method: 'GET',
      transportMethod,
      url: redactUrl(url),
      request: {
        payload: redactValue(payload),
        options: redactValue(options)
      },
      startedAt: new Date(now()).toISOString(),
      finishedAt: null,
      durationMs: null,
      status: null,
      byteLength: null,
      sha256: null,
      parsedItemCount: null,
      ok: false,
      timeout: false,
      error: null
    }
    trace.requests.push(record)
    const started = now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error(`timeout:${timeoutMs}ms`)), timeoutMs)
    timer.unref?.()
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        headers: {
          'User-Agent': userAgent,
          Accept: 'application/json, application/rss+xml, application/xml, text/plain, */*'
        },
        signal: controller.signal
      })
      record.status = Number.isFinite(Number(response?.status)) ? Number(response.status) : null
      const bytes = await readBoundedResponseBytes(response, maxResponseBytes, controller)
      record.byteLength = bytes.byteLength
      record.sha256 = sha256Bytes(bytes)
      if (!response?.ok) throw new Error(`HTTP ${response?.status || 0}`)
      record.ok = true
      return { text: new TextDecoder().decode(bytes), record }
    } catch (error) {
      const message = errorMessage(error)
      record.timeout = controller.signal.aborted && (/timeout/i.test(message) || /abort/i.test(message))
      record.error = message
      throw error
    } finally {
      clearTimeout(timer)
      record.finishedAt = new Date(now()).toISOString()
      record.durationMs = Math.max(0, now() - started)
    }
  }

  /** @param {any} record @param {() => any} parser */
  function parseWithTrace (record, parser) {
    try {
      const parsed = parser()
      record.parsedItemCount = Array.isArray(parsed) ? parsed.length : 0
      return parsed
    } catch (error) {
      record.error = `parse:${errorMessage(error)}`
      throw error
    }
  }

  /** @param {string} host @param {string} transportMethod @param {string} reason @param {any} payload */
  function recordSkipped (host, transportMethod, reason, payload = {}) {
    const trace = activeTrace()
    trace.requests.push({
      id: trace.requests.length + 1,
      host,
      method: 'GET',
      transportMethod,
      url: null,
      request: { payload: redactValue(payload), options: {} },
      startedAt: new Date(now()).toISOString(),
      finishedAt: new Date(now()).toISOString(),
      durationMs: 0,
      status: null,
      byteLength: null,
      sha256: null,
      parsedItemCount: 0,
      ok: true,
      skipped: reason,
      timeout: false,
      error: null
    })
  }

  async function searchNyaa (query, searchOpts = {}) {
    const q = String(query || '').trim()
    if (!q) return { ok: true, items: [] }
    const domain = String(searchOpts?.domain || 'nyaa.si')
    const category = String(searchOpts?.category || (domain.includes('sukebei') ? '1_1' : '1_2'))
    const host = domain.includes('sukebei') ? 'sukebei' : 'nyaa'
    const filter = searchOpts?.trustedOnly ? '2' : '0'
    const url = `https://${domain}/?page=rss&c=${encodeURIComponent(category)}&f=${filter}&q=${encodeURIComponent(q)}`
    if (url.length > STRICT_NYAA_MAX_URL) {
      recordSkipped(host, 'searchNyaa', `url_too_long:${url.length}>${STRICT_NYAA_MAX_URL}`, { query: q, options: searchOpts })
      return { ok: true, items: [] }
    }
    try {
      const { text, record } = await getText({
        host,
        transportMethod: 'searchNyaa',
        url,
        payload: { query: q },
        options: searchOpts
      })
      const items = parseWithTrace(record, () => parseNyaaRssXml(text, { host }))
      return { ok: true, items }
    } catch (error) {
      return { ok: false, error: errorMessage(error), items: [] }
    }
  }

  async function searchNyaaTop (query, searchOpts = {}) {
    const q = String(query || '').trim()
    if (!q) return { ok: true, items: [] }
    const domain = String(searchOpts?.domain || 'nyaa.si')
    const category = String(searchOpts?.category || (domain.includes('sukebei') ? '1_1' : '1_2'))
    const host = domain.includes('sukebei') ? 'sukebei' : 'nyaa'
    const page = Math.max(1, Math.floor(Number(searchOpts?.page) || 1))
    const url = nyaaHtmlUrl({
      q,
      domain: /** @type {'nyaa.si'|'sukebei.nyaa.si'} */ (domain),
      category,
      trustedOnly: !!searchOpts?.trustedOnly,
      sort: 'seeders',
      order: 'desc',
      page
    })
    try {
      const { text, record } = await getText({
        host,
        transportMethod: 'searchNyaaTop',
        url,
        payload: { query: q },
        options: searchOpts
      })
      const items = parseWithTrace(record, () => parseNyaaHtml(text, { host }))
      return { ok: true, items }
    } catch (_) {
      // Electron's searchNyaaTop catches its own host errors before IPC sees them.
      return { ok: true, items: [] }
    }
  }

  /** @param {string} url @param {any} payload */
  async function fetchAnimetoshoItems (url, payload) {
    const { text, record } = await getText({
      host: 'animetosho',
      transportMethod: 'searchAnimetosho',
      url,
      payload,
      options: {}
    })
    return parseWithTrace(record, () => animetoshoRows(JSON.parse(text)).map(mapAnimetoshoRow).filter(Boolean))
  }

  /** @param {unknown} eid */
  async function searchAnimetoshoByEid (eid) {
    const id = Number(eid)
    if (!Number.isFinite(id) || id <= 0) return []
    const rows = await fetchAnimetoshoItems(`https://feed.animetosho.xyz/json/v1/episodes/${id}`, { route: 'eid', eid: id })
    return withNzbVariants(rows.map((item) => ({ ...item, episodeAddressed: true })))
  }

  /** @param {unknown} aid @param {{ limit?: unknown }} [searchOpts] */
  async function searchAnimetoshoByAid (aid, searchOpts = {}) {
    const id = Number(aid)
    if (!Number.isFinite(id) || id <= 0) return []
    const limit = Math.min(Math.max(Number(searchOpts?.limit) || 100, 1), 100)
    const rows = await fetchAnimetoshoItems(
      `https://feed.animetosho.xyz/json/v1/anime/${id}?limit=${limit}`,
      { route: 'aid', aid: id, limit }
    )
    return withNzbVariants(rows)
  }

  /** @param {{ eid?: unknown, aid?: unknown }} searchOpts */
  async function searchAnimetoshoArchive (searchOpts = {}) {
    const eid = Number(searchOpts?.eid)
    const aid = Number(searchOpts?.aid)
    const id = eid || aid
    if (!Number.isFinite(id) || id <= 0) return []
    const param = eid > 0 ? 'eid' : 'aid'
    const rows = await fetchAnimetoshoItems(
      `https://feed.animetosho.org/json?${param}=${id}`,
      { route: 'archive', [param]: id }
    )
    const out = withNzbVariants(rows)
    return param === 'eid' ? out.map((item) => ({ ...item, episodeAddressed: true })) : out
  }

  /** @param {{ title?: unknown, episode?: unknown, resolution?: unknown }} searchOpts */
  async function searchAnimetoshoByTitle (searchOpts = {}) {
    const title = String(searchOpts?.title || '').trim()
    if (!title) return { items: [], anidbAid: null }
    const episode = searchOpts?.episode != null ? Number(searchOpts.episode) : ''
    const resolution = String(searchOpts?.resolution || '')
    const params = new URLSearchParams({
      q: [title, episode ? String(episode).padStart(2, '0') : '', resolution].filter(Boolean).join(' ')
    })
    const flat = await fetchAnimetoshoItems(
      `https://feed.animetosho.xyz/json?${params}`,
      { route: 'title', title, episode: episode || null, resolution: resolution || null }
    )
    const anidbAid = dominantAid(flat)
    if (anidbAid) {
      const rich = await searchAnimetoshoByAid(anidbAid, { limit: 100 })
      if (rich.length) return { items: rich, anidbAid }
    }
    return { items: withNzbVariants(flat), anidbAid }
  }

  async function searchAnimetosho (searchOpts = {}) {
    try {
      // Keep this route order identical to the Electron IPC handler.
      if (searchOpts?.archive) {
        if (!archiveWorthAsking(searchOpts.year)) {
          recordSkipped('animetosho', 'searchAnimetosho', 'archive_year_gate', searchOpts)
          return { ok: true, items: [] }
        }
        return { ok: true, items: await searchAnimetoshoArchive(searchOpts) }
      }
      if (searchOpts?.eid) return { ok: true, items: await searchAnimetoshoByEid(searchOpts.eid) }
      if (searchOpts?.aid) return { ok: true, items: await searchAnimetoshoByAid(searchOpts.aid, { limit: searchOpts.limit }) }
      const { items, anidbAid } = await searchAnimetoshoByTitle(searchOpts)
      return { ok: true, items, anidbAid }
    } catch (_) {
      // Each production AnimeTosho route absorbs fetch/parse failures and IPC then returns
      // an empty, otherwise successful result.  The trace above retains the failure.
      return { ok: true, items: [] }
    }
  }

  async function searchTorrentio (searchOpts = {}) {
    const url = torrentioUrl(searchOpts)
    if (!url) return { ok: true, items: [] }
    try {
      const { text, record } = await getText({
        host: 'torrentio',
        transportMethod: 'searchTorrentio',
        url,
        payload: searchOpts,
        options: {}
      })
      const streams = parseWithTrace(record, () => {
        const payload = JSON.parse(text)
        return Array.isArray(payload?.streams) ? payload.streams : []
      })
      const items = streams.map(mapTorrentioStream).filter(Boolean)
      record.parsedItemCount = items.length
      return { ok: true, items }
    } catch (_) {
      // Mirrors `electron/src/main/seasonal/torrentio.js`.
      return { ok: true, items: [] }
    }
  }

  async function searchTokyoTosho (searchOpts = {}) {
    const url = tokyoToshoUrl(searchOpts)
    if (!url) return { ok: true, items: [] }
    try {
      const { text, record } = await getText({
        host: 'tokyotosho',
        transportMethod: 'searchTokyoTosho',
        url,
        payload: searchOpts,
        options: {}
      })
      const items = parseWithTrace(record, () => parseTokyoToshoFeed(text))
      return { ok: true, items }
    } catch (_) {
      // Mirrors `electron/src/main/seasonal/tokyotosho.js`.
      return { ok: true, items: [] }
    }
  }

  /**
   * Exactly one cascade ladder payload.  The cascade itself owns iteration/fallback;
   * this mirrors a single Electron IPC call rather than duplicating that policy here.
   */
  async function searchTsukihime (searchOpts = {}) {
    try {
      const adult = !!searchOpts?.adult
      if (searchOpts?.anilistId) {
        const id = Number(searchOpts.anilistId)
        const episode = Number(searchOpts.episode)
        if (!Number.isFinite(id) || !Number.isFinite(episode)) return { ok: true, items: [] }
        const animeUrl = `https://api.tsukihime.org/v1/animes/anilist/${id}`
        const animeResponse = await getText({
          host: 'tsukihime',
          transportMethod: 'searchTsukihime',
          url: animeUrl,
          payload: { ...searchOpts, route: 'anilist_lookup' },
          options: {}
        })
        const anime = parseWithTrace(animeResponse.record, () => JSON.parse(animeResponse.text))
        const internalId = anime?.id || anime?.data?.id
        if (!internalId) return { ok: true, items: [] }
        let episodeUrl = `https://api.tsukihime.org/v1/animes/${internalId}/episodes/${episode}`
        if (adult) episodeUrl += '?is_adult=1'
        const episodeResponse = await getText({
          host: 'tsukihime',
          transportMethod: 'searchTsukihime',
          url: episodeUrl,
          payload: { ...searchOpts, route: 'anilist_episode', internalId },
          options: {}
        })
        const data = parseWithTrace(episodeResponse.record, () => JSON.parse(episodeResponse.text))
        const rows = data?.torrents || data?.data?.torrents || (Array.isArray(data) ? data : [])
        const items = expandTsukihimeRows(Array.isArray(rows) ? rows : [])
        episodeResponse.record.parsedItemCount = items.length
        return { ok: true, items }
      }

      if (searchOpts?.anidbAid) {
        const id = Number(searchOpts.anidbAid)
        const episode = Number(searchOpts.episode)
        if (!Number.isFinite(id) || !Number.isFinite(episode)) return { ok: true, items: [] }
        const animeUrl = `https://api.tsukihime.org/v1/animes/anidb/${id}`
        const animeResponse = await getText({
          host: 'tsukihime',
          transportMethod: 'searchTsukihime',
          url: animeUrl,
          payload: { ...searchOpts, route: 'anidb_lookup' },
          options: {}
        })
        const anime = parseWithTrace(animeResponse.record, () => JSON.parse(animeResponse.text))
        const internalId = anime?.id || anime?.data?.id
        if (!internalId) return { ok: true, items: [] }
        let episodeUrl = `https://api.tsukihime.org/v1/animes/${internalId}/episodes/${episode}`
        if (adult) episodeUrl += '?is_adult=1'
        const episodeResponse = await getText({
          host: 'tsukihime',
          transportMethod: 'searchTsukihime',
          url: episodeUrl,
          payload: { ...searchOpts, route: 'anidb_episode', internalId },
          options: {}
        })
        const data = parseWithTrace(episodeResponse.record, () => JSON.parse(episodeResponse.text))
        const rows = data?.torrents || data?.data?.torrents || (Array.isArray(data) ? data : [])
        const items = expandTsukihimeRows(Array.isArray(rows) ? rows : [])
        episodeResponse.record.parsedItemCount = items.length
        return { ok: true, items }
      }

      const query = String(searchOpts?.q || '').trim()
      if (!query) return { ok: true, items: [] }
      const params = new URLSearchParams({ q: query })
      if (adult) params.set('is_adult', '1')
      const { text, record } = await getText({
        host: 'tsukihime',
        transportMethod: 'searchTsukihime',
        url: `https://api.tsukihime.org/v1/search/torrents?${params}`,
        payload: { ...searchOpts, route: 'title' },
        options: {}
      })
      const data = parseWithTrace(record, () => JSON.parse(text))
      const rows = data?.torrents || data?.results || data?.data || (Array.isArray(data) ? data : [])
      const items = expandTsukihimeRows(Array.isArray(rows) ? rows : [])
      record.parsedItemCount = items.length
      return { ok: true, items }
    } catch (_) {
      // The main-process TsukiHime client turns a failed ladder rung into an empty answer.
      return { ok: true, items: [] }
    }
  }

  // The canonical strict profile disables Usenet.  Keep the method present so a profile
  // mistake fails closed instead of making the real cascade throw before it records debug.
  async function searchNewznab () {
    return { ok: false, items: [], error: 'strict_transport_usenet_not_configured' }
  }

  const seasonal = {
    searchNyaa,
    searchNyaaTop,
    searchAnimetosho,
    searchTorrentio,
    searchTokyoTosho,
    searchTsukihime,
    searchNewznab
  }

  /**
   * Install before importing `bridge.js`/`cascadeSearch`.  Returns a restore callback for
   * short-lived selftests; do not restore while a cascade invocation is still running.
   * @param {any} [windowTarget]
   */
  function install (windowTarget = globalThis.window || globalThis) {
    if (!windowTarget || typeof windowTarget !== 'object') throw new Error('strict_transport_window_unavailable')
    const prior = windowTarget.seasonal
    windowTarget.seasonal = seasonal
    return () => { windowTarget.seasonal = prior }
  }

  return {
    version: STRICT_AUTOGRAB_TRANSPORT_VERSION,
    seasonal,
    beginRun,
    endRun,
    getTrace,
    install
  }
}

/** Convenience installer for the benchmark's dynamic-import seam. */
export function installStrictAutoGrabTransport (opts = {}, windowTarget = globalThis.window || globalThis) {
  const transport = createStrictAutoGrabTransport(opts)
  const restore = transport.install(windowTarget)
  return { transport, restore }
}

/** A no-network contract check for parsers, title-to-AniDB enrichment, and trace evidence. */
export async function strictAutograbTransportSelftest () {
  const assert = (await import('node:assert/strict')).default
  /** @type {string[]} */
  const urls = []
  const h1 = '0123456789abcdef0123456789abcdef01234567'
  const h2 = '89abcdef0123456789abcdef0123456789abcdef'
  const fetchImpl = async (url) => {
    const textUrl = String(url)
    urls.push(textUrl)
    if (textUrl.includes('nyaa.si/?page=rss')) {
      return new Response(
        `<rss><channel><item><title>[Test] Example - 01</title><link>magnet:?xt=urn:btih:${h1}</link><guid>1</guid><nyaa:infoHash>${h1}</nyaa:infoHash><nyaa:seeders>5</nyaa:seeders></item></channel></rss>`,
        { status: 200 }
      )
    }
    if (textUrl.includes('/json/v1/anime/42')) {
      return new Response(JSON.stringify([{ id: 2, title: '[Test] Example - 01', info_hash: h2, anidb_aid: 42 }]), { status: 200 })
    }
    if (textUrl.includes('feed.animetosho.xyz/json?')) {
      return new Response(JSON.stringify([
        { id: 10, title: '[Flat] Example - 01', info_hash: h1, anidb_aid: 42 },
        { id: 11, title: '[Flat] Example - 02', info_hash: h2, anidb_aid: 42 }
      ]), { status: 200 })
    }
    throw new Error(`unexpected_selftest_url:${textUrl}`)
  }
  const transport = createStrictAutoGrabTransport({ fetchImpl })
  const run = transport.beginRun({ selftest: true })
  const nyaa = await transport.seasonal.searchNyaa('Example', { domain: 'nyaa.si', category: '1_2' })
  assert.equal(nyaa.ok, true)
  assert.equal(nyaa.items.length, 1)
  assert.equal(urls.filter((url) => url.includes('nyaa.si')).length, 1, 'RSS does not auto-escalate to HTML')
  const tosho = await transport.seasonal.searchAnimetosho({ title: 'Example', episode: 1 })
  assert.equal(tosho.ok, true)
  assert.equal(tosho.anidbAid, 42)
  assert.equal(tosho.items[0].infoHash, h2, 'title route pivots through rich AID endpoint')
  const trace = transport.endRun(run)
  assert.equal(trace.requests.length, 3)
  assert.ok(trace.requests.every((request) => /^[a-f0-9]{64}$/.test(request.sha256 || '')))
  assert.ok(trace.requests.every((request) => request.byteLength > 0))
  return trace
}

if (process.argv[1] && new URL(import.meta.url).pathname === new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).pathname && process.argv.includes('--strict-autograb-transport-selftest')) {
  await strictAutograbTransportSelftest()
  console.log('strict AutoGrab transport self-test passed')
}
