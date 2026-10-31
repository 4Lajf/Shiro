/**
 * The Newznab indexers AutoGrab can ask (ameNZB) and the user's own credentials, daily budget and download reports for each (pure).
 *
 * A key is a secret of one indexer: it is only ever sent to that indexer's own host. An NZB served anywhere else (Anime Tosho's)
 * is fetched without one. The keys live in the user's settings (`settings.seasonal.usenet`, one field per indexer), like the
 * download client's and the provider's credentials, and never in a row: the indexer writes the key into every link it answers, so
 * the parser strips it (`stripApiKey`) and the fetch adds it back for the indexer's own host only.
 *
 * Each indexer caps a day's use (ameNZB: 10,000 API requests and 100 NZB downloads, reset at 00:00 UTC). The app counts its own
 * use per UTC day (`createIndexerBudget`) and stops before the cap, keeping a margin for the user's own browsing.
 *
 * aniNZB (aninzb.moe) is retired: it no longer answers (owner, 2026-10-31). Its settings fields stay readable but nothing asks it.
 *
 * Shared by the renderer (which picks the key for a request) and the main process (which counts, and refuses to append a key to
 * any other host), so the two cannot disagree on what a key's host is.
 */

export const AMENZB_BASE = 'https://amenzb.moe'
/** Retired (no longer answers); kept so old settings and rows read, never asked. */
export const ANINZB_BASE = 'https://aninzb.moe'

/** @typedef {'amenzb'} UsenetIndexerId */
/** @typedef {'api' | 'nzb'} IndexerUseKind */

/**
 * Each indexer's API base, the settings field holding the user's key, its daily caps and where the app stops (`stop`, below the cap).
 * `statesInfoHash`: the indexer answers `info_hash=` with rows stating that torrent hash, so a dead torrent's post can be asked by its
 * hash. ameNZB does not (2026-10-31: `info_hash=` of file-proven dead releases answers nothing, and its rows carry no hash), so the
 * app never spends its budget asking.
 */
export const USENET_INDEXERS = Object.freeze({
  amenzb: Object.freeze({
    base: AMENZB_BASE,
    keyField: 'amenzbApiKey',
    statesInfoHash: false,
    limits: Object.freeze({ api: 10000, nzb: 100 }),
    stop: Object.freeze({ api: 9500, nzb: 90 })
  })
})

/** @type {readonly UsenetIndexerId[]} */
export const USENET_INDEXER_IDS = Object.freeze(/** @type {UsenetIndexerId[]} */ (Object.keys(USENET_INDEXERS)))

/** Indexers that no longer answer: never scheduled, never asked. */
export const RETIRED_INDEXERS = Object.freeze(['aninzb'])

/** Whether a row's host is one of the indexers. @param {any} host */
export function isUsenetIndexer (host) {
  return Object.prototype.hasOwnProperty.call(USENET_INDEXERS, String(host || ''))
}

/**
 * The user's key for one indexer, trimmed; '' when none is set.
 * @param {any} usenet `settings.seasonal.usenet`
 * @param {string} indexer
 */
export function indexerApiKey (usenet, indexer) {
  const spec = isUsenetIndexer(indexer) ? USENET_INDEXERS[/** @type {UsenetIndexerId} */ (indexer)] : null
  return spec ? String(usenet?.[spec.keyField] || '').trim() : ''
}

/** @param {string} url */
function hostOf (url) {
  try {
    return new URL(String(url || '')).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/**
 * The indexer serving a URL (its own host or a subdomain of it, over https), or null.
 * @param {any} url
 * @returns {UsenetIndexerId | null}
 */
export function nzbIndexerOf (url) {
  if (!/^https:\/\//i.test(String(url || ''))) return null
  const host = hostOf(url)
  if (!host) return null
  for (const id of USENET_INDEXER_IDS) {
    const own = hostOf(USENET_INDEXERS[id].base)
    if (host === own || host.endsWith(`.${own}`)) return id
  }
  return null
}

/**
 * The key to fetch one NZB URL with: that URL's own indexer's key, '' for any other host.
 * @param {any} url
 * @param {any} usenet `settings.seasonal.usenet`
 */
export function nzbApiKeyFor (url, usenet) {
  const indexer = nzbIndexerOf(url)
  return indexer ? indexerApiKey(usenet, indexer) : ''
}

/**
 * A URL without its `apikey` parameter. An indexer writes the caller's key into every link it answers (guid, link, enclosure); a row
 * keeps the link without it, so no ledger, log or page ever holds the key.
 * @param {any} url
 */
export function stripApiKey (url) {
  const text = String(url || '')
  if (!/[?&]apikey=/i.test(text)) return text
  return text.replace(/([?&])apikey=[^&#]*(&?)/gi, (_, lead, tail) => (tail ? lead : '')).replace(/[?&]$/, '')
}

/**
 * The indexers the user set up: Usenet on and the indexer's key set (ameNZB needs one). Retired indexers are never listed.
 * @param {any} usenet
 * @returns {UsenetIndexerId[]}
 */
export function configuredIndexers (usenet) {
  if (!usenet?.enabled) return []
  return USENET_INDEXER_IDS.filter((id) => !!indexerApiKey(usenet, id))
}

/**
 * The configured indexers a dead torrent's post may be asked of by its hash (`statesInfoHash`).
 * @param {any} usenet
 * @returns {UsenetIndexerId[]}
 */
export function hashIndexers (usenet) {
  return configuredIndexers(usenet).filter((id) => USENET_INDEXERS[id].statesInfoHash === true)
}

/**
 * An indexer's rows for one torrent hash (`info_hash=`), as NZB rows of that torrent. Only a row the indexer itself states that
 * hash for is kept (an indexer that ignores the parameter answers other posts instead). Trust is the torrent's own, never granted by
 * the indexer: a post of an untrusted listing is as untrusted as the listing.
 * @param {any[]} rows the indexer's mapped rows
 * @param {string} hash
 * @param {UsenetIndexerId} indexer
 * @param {any[]} [pool] the rows the torrent itself came in
 */
export function indexerHashRows (rows, hash, indexer, pool = []) {
  const want = String(hash || '').toLowerCase()
  const torrent = (Array.isArray(pool) ? pool : [])
    .find((row) => row?.kind !== 'nzb' && String(row?.infoHash || '').toLowerCase() === want)
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => (row?.nzbUrl || row?.link) && String(row.infoHash || '').toLowerCase() === want)
    .map((row) => ({ ...row, kind: 'nzb', host: indexer, infoHash: want, nzbUrl: row.nzbUrl || row.link, trusted: !!torrent?.trusted }))
}

/** The UTC day a use is counted on (the indexers reset at 00:00 UTC). @param {number} now */
export function indexerUseDay (now) {
  return new Date(Number(now) || 0).toISOString().slice(0, 10)
}

/**
 * A daily budget of indexer use, counted per UTC day and kept in a store the caller owns (`load()` / `save(state)`; the main process
 * keeps it in the app's data folder). `take(indexer, kind)` counts one use and returns true, or returns false once the day's use has
 * reached the indexer's stop (`USENET_INDEXERS[i].stop`): nothing is counted then and the caller must not make the request.
 * @param {{ load?: () => any, save?: (state: any) => void, now?: () => number }} [store]
 */
export function createIndexerBudget ({ load = () => null, save = () => {}, now = () => Date.now() } = {}) {
  /** @returns {{ day: string, used: Record<string, { api: number, nzb: number }> }} */
  const today = () => {
    const day = indexerUseDay(now())
    let state = null
    try { state = load() } catch { state = null }
    return state && state.day === day && state.used && typeof state.used === 'object' ? state : { day, used: {} }
  }
  return {
    /** @param {string} indexer @param {IndexerUseKind} kind */
    used (indexer, kind) {
      return Number(today().used[indexer]?.[kind]) || 0
    },
    /** @param {string} indexer @param {IndexerUseKind} kind */
    allows (indexer, kind) {
      const spec = isUsenetIndexer(indexer) ? USENET_INDEXERS[/** @type {UsenetIndexerId} */ (indexer)] : null
      return !spec || this.used(indexer, kind) < spec.stop[kind]
    },
    /** @param {string} indexer @param {IndexerUseKind} kind */
    take (indexer, kind) {
      if (!isUsenetIndexer(indexer)) return true
      const state = today()
      const spec = USENET_INDEXERS[/** @type {UsenetIndexerId} */ (indexer)]
      const counts = { api: 0, nzb: 0, ...(state.used[indexer] || {}) }
      if (counts[kind] >= spec.stop[kind]) return false
      counts[kind]++
      const next = { day: state.day, used: { ...state.used, [indexer]: counts } }
      try { save(next) } catch {}
      return true
    }
  }
}

/** An indexer refused for the day: its daily stop is reached (`createIndexerBudget`). */
export const INDEXER_DAILY_LIMIT = 'indexer_daily_limit'

/**
 * The indexer's id of an NZB: the head's `<meta type="x-nzb-id">` (ameNZB writes it; the same id as the search row's guid), else the
 * `id` parameter of its `t=get` link. '' when neither says.
 * @param {any} xml
 * @param {any} [url]
 */
export function nzbIdOf (xml, url = '') {
  const meta = /<meta\s+type=["']x-nzb-id["']\s*>\s*([^<\s]+)\s*<\/meta>/i.exec(String(xml || ''))
  if (meta) return meta[1]
  const fromUrl = /[?&]id=([^&#]+)/.exec(String(url || ''))
  return fromUrl ? decodeURIComponent(fromUrl[1]) : ''
}

/**
 * What a finished Usenet download tells the indexer (its download-client report, which feeds the post's Health): `success` for a
 * download that completed, `repair` for one that completed after repair, `failure` for one the provider could not serve (missing or
 * corrupt articles). Anything else (no provider, cancelled, refused before download, network trouble) says nothing about the post:
 * null, not reported.
 * @param {any} result the downloader's result (`{ ok, reason, repaired? }`)
 * @returns {'success' | 'repair' | 'failure' | null}
 */
export function indexerReportStatus (result) {
  if (result?.ok === true) return result.repaired ? 'repair' : 'success'
  return ['incomplete', 'corrupt', 'missing_articles'].includes(String(result?.reason)) ? 'failure' : null
}

/**
 * The indexer's download-client report URL (`t=report`), without the key (the caller adds it for the indexer's own host only).
 * @param {string} indexer
 * @param {string} id
 * @param {'success' | 'repair' | 'failure'} status
 * @param {string} [base] the indexer's API base (tests point it at a fake server)
 */
export function indexerReportUrl (indexer, id, status, base = '') {
  const root = String(base || (isUsenetIndexer(indexer) ? USENET_INDEXERS[/** @type {UsenetIndexerId} */ (indexer)].base : '')).replace(/\/$/, '')
  if (!root || !id || !['success', 'repair', 'failure'].includes(status)) return ''
  return `${root}/api?${new URLSearchParams({ t: 'report', id: String(id), status })}`
}

/**
 * Report one finished download to the indexer that served its NZB (`indexerReportStatus`, `indexerReportUrl`). Counted as one API
 * request of the day's budget; nothing is sent for a URL of any other host, a result that says nothing about the post, an NZB with no
 * id, or a day whose budget is spent. Never throws.
 * @param {{ nzbUrl: string, nzb?: string, result: any, apikey?: string, budget?: ReturnType<typeof createIndexerBudget> | null,
 *   fetchText: (url: string) => Promise<string>, base?: string }} opts
 * @returns {Promise<{ reported: boolean, status?: string | null, id?: string, reason?: string, error?: string }>}
 */
export async function reportIndexerDownload ({ nzbUrl, nzb = '', result, apikey = '', budget = null, fetchText, base = '' }) {
  const indexer = base ? USENET_INDEXER_IDS[0] : nzbIndexerOf(nzbUrl)
  if (!indexer) return { reported: false, reason: 'not_an_indexer' }
  const status = indexerReportStatus(result)
  if (!status) return { reported: false, status: null, reason: 'nothing_to_report' }
  const id = nzbIdOf(nzb, nzbUrl)
  if (!id) return { reported: false, status, reason: 'no_nzb_id' }
  if (!apikey) return { reported: false, status, id, reason: 'no_api_key' }
  if (budget && !budget.take(indexer, 'api')) return { reported: false, status, id, reason: INDEXER_DAILY_LIMIT }
  const url = `${indexerReportUrl(indexer, id, status, base)}&apikey=${encodeURIComponent(apikey)}`
  try {
    await fetchText(url)
    return { reported: true, status, id }
  } catch (error) {
    return { reported: false, status, id, error: String(/** @type {any} */ (error)?.message || error).replace(/apikey=[^&\s]+/gi, 'apikey=***') }
  }
}
