/*
 * SeaDex, whole database once per run (SPEC-CONCURRENCY.md C2). Benchmark only.
 *
 * The shared cascade asks SeaDex once per show (`common/modules/anime/seadex.js`:
 * `entries/records?expand=trs&filter=alID=<id>&perPage=50`). With `--seadex-whole-db` (implied by
 * `--egress-pool`) the run instead lists the whole `entries` collection once, page by page
 * (`?expand=trs&perPage=500&page=<n>`, ~6 requests, each a served, stored answer of the run's
 * response store), and answers each show's request from it: the entries whose `alID` is the
 * show's, in the listing's order, in the same PocketBase list shape (`page`, `perPage`,
 * `totalItems`, `totalPages`, `items`). The show's request is still recorded once in its trace
 * and its synthesised answer stored under its own key, so a resumed row, a pinned rerun and the
 * report's re-execution read it exactly like a per-show answer. `seadexTorrentsFromResponse`
 * reads only `items[].alID` and `items[].expand.trs`, which the listing carries verbatim.
 *
 * Loads. A load that fails (a page out of patience, a page that does not parse) fails the per-show
 * requests waiting on it, which retry under their own served policy; the next call starts a new
 * load. Each load runs in its own session (`openLoad`), so nothing a failed load left behind (a
 * transport's deferred out-of-run log) can fail a later one: `createTransportSeadexDatabase` gives
 * every load a fresh transport and hands its out-of-run trace to `onLoad` for provenance.
 *
 * Nothing in the Electron app uses this file.
 */

export const SEADEX_ENTRIES_URL = 'https://releases.moe/api/collections/entries/records'
export const SEADEX_DATABASE_PAGE_SIZE = 500
/** The per-show request's page size (seadex.js). */
export const SEADEX_SHOW_PAGE_SIZE = 50
/** Never page past this (a malformed `totalPages` must not loop forever). */
const MAX_PAGES = 200

/** @param {number} page */
export function seadexDatabasePageUrl (page) {
  return `${SEADEX_ENTRIES_URL}?expand=trs&perPage=${SEADEX_DATABASE_PAGE_SIZE}&page=${page}`
}

/**
 * The AniList id of a per-show SeaDex request exactly as seadex.js spells it, else null.
 * @param {string} rawUrl
 */
export function seadexShowRequestAnilistId (rawUrl) {
  let url
  try { url = new URL(String(rawUrl)) } catch (_) { return null }
  if (`${url.origin}${url.pathname}` !== SEADEX_ENTRIES_URL) return null
  const keys = [...url.searchParams.keys()]
  if (keys.length !== 3 || url.searchParams.get('expand') !== 'trs' || url.searchParams.get('perPage') !== String(SEADEX_SHOW_PAGE_SIZE)) return null
  const filters = url.searchParams.getAll('filter')
  const match = filters.length === 1 ? /^alID=(\d+)$/.exec(filters[0]) : null
  const id = match ? Number(match[1]) : NaN
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/** @param {Uint8Array} bytes @param {number} page */
function parsePage (bytes, page) {
  const data = JSON.parse(Buffer.from(bytes).toString('utf8'))
  if (!data || !Array.isArray(data.items) || Number(data.page) !== page || !Number.isSafeInteger(Number(data.totalPages))) {
    throw new Error('seadex_database_page_invalid')
  }
  return data
}

/**
 * @param {{
 *   fetchPage?: (url: string) => Promise<Uint8Array>,
 *   openLoad?: () => { fetchPage: (url: string) => Promise<Uint8Array>, close?: (outcome: { ok: boolean, error?: unknown }) => unknown }
 * }} opts `fetchPage` gets one listing page through the run's served policy and store; `openLoad`
 *   instead opens one session per load (its own `fetchPage`, and `close` once the load ends).
 */
export function createSeadexDatabase ({ fetchPage = null, openLoad = null } = {}) {
  if (typeof fetchPage !== 'function' && typeof openLoad !== 'function') throw new Error('seadex_database_fetch_required')
  const begin = typeof openLoad === 'function' ? openLoad : () => ({ fetchPage })
  /** @type {Promise<Map<number, any[]>> | null} */
  let loading = null
  let pages = 0
  let entries = 0
  let answered = 0
  let loads = 0
  let failedLoads = 0

  async function load () {
    loads++
    const session = begin()
    const byAnilistId = new Map()
    const seen = new Set()
    let totalPages = 1
    let loadEntries = 0
    try {
      for (let page = 1; page <= totalPages && page <= MAX_PAGES; page++) {
        const data = parsePage(await session.fetchPage(seadexDatabasePageUrl(page)), page)
        if (page === 1) totalPages = Math.max(1, Number(data.totalPages))
        pages = page
        for (const entry of data.items) {
          // An entry listed twice (the collection changed between two pages) counts once.
          const key = entry?.id != null ? String(entry.id) : null
          if (key != null) {
            if (seen.has(key)) continue
            seen.add(key)
          }
          const id = Number(entry?.alID)
          if (!Number.isSafeInteger(id) || id <= 0) continue
          if (!byAnilistId.has(id)) byAnilistId.set(id, [])
          byAnilistId.get(id).push(entry)
          loadEntries++
        }
      }
    } catch (error) {
      failedLoads++
      try { await session.close?.({ ok: false, error }) } catch (_) {}
      throw error
    }
    entries = loadEntries
    try { await session.close?.({ ok: true }) } catch (_) {}
    return byAnilistId
  }

  return Object.freeze({
    /** Whether this database answers `rawUrl` (a per-show request). */
    handles: (rawUrl) => seadexShowRequestAnilistId(rawUrl) != null,
    /**
     * The per-show answer's bytes, from the whole listing (loaded once; a failed load is retried
     * by the next call).
     * @param {string} rawUrl
     */
    async responseFor (rawUrl) {
      const id = seadexShowRequestAnilistId(rawUrl)
      if (id == null) throw new Error('seadex_database_request_not_per_show')
      if (!loading) {
        loading = load()
        loading.catch(() => { loading = null })
      }
      const byAnilistId = await loading
      const all = byAnilistId.get(id) || []
      const items = all.slice(0, SEADEX_SHOW_PAGE_SIZE)
      answered++
      return Buffer.from(JSON.stringify({
        page: 1, perPage: SEADEX_SHOW_PAGE_SIZE, totalItems: all.length,
        totalPages: all.length ? Math.ceil(all.length / SEADEX_SHOW_PAGE_SIZE) : 0, items
      }), 'utf8')
    },
    summary: () => ({ pages, entries, answered, loads, failedLoads })
  })
}

/**
 * The run's listing over strict transports: every load gets a FRESH transport from `newTransport`
 * (its own out-of-run log; the run's answer store and host pacer), so a page that ran out of
 * patience defers that load only and a later load asks again (stored pages are served from the
 * store, never refetched). `onLoad({ ok, error, trace })` receives each load's out-of-run trace.
 * @param {{ newTransport: () => any, headers?: Record<string, string>, onLoad?: (load: { ok: boolean, error: string | null, trace: any }) => void }} opts
 */
export function createTransportSeadexDatabase ({ newTransport, headers = {}, onLoad = null }) {
  if (typeof newTransport !== 'function') throw new Error('seadex_database_transport_required')
  return createSeadexDatabase({
    openLoad: () => {
      const transport = newTransport()
      return {
        fetchPage: async (url) => {
          const response = await transport.fetchPostCascadeVerification(url, { headers })
          if (!response?.ok) throw new Error(`seadex_listing_http_${response?.status}`)
          return new Uint8Array(await response.arrayBuffer())
        },
        close: ({ ok, error = null }) => {
          const trace = transport.takeOutOfRunTrace()
          onLoad?.({ ok, error: error == null ? null : String(error?.code || error?.message || error).slice(0, 200), trace })
        }
      }
    }
  })
}
