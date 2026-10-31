/**
 * Newznab client (ameNZB), budgeted per UTC day.
 *
 * Every request to an indexer is counted against its daily stop (usenetIndexers.js `createIndexerBudget`, kept in the app's data
 * folder): a search is one API request, an NZB fetched from the indexer is one download, a download report is one API request. Past
 * the stop nothing is sent until the next UTC day. An NZB read for the screen and fetched again to enqueue it is the same download:
 * fetched NZBs are kept for an hour.
 */
import { app } from 'electron'
import { join } from 'node:path'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import Debug from 'debug'
import { fetchText, createTtlCache } from './http.js'
import { parseNewznabXml, mapNewznabItem, newznabSearchUrl } from './newznabParse.js'
import { nzbIndexerOf, stripApiKey, createIndexerBudget, reportIndexerDownload, INDEXER_DAILY_LIMIT } from '../../../../common/modules/seasonal/grab/usenetIndexers.js'

export { AMENZB_BASE, ANINZB_BASE } from './newznabParse.js'

const debug = Debug('ui:seasonal:newznab')
const cache = createTtlCache(5 * 60 * 1000)
/** NZBs fetched from an indexer, by link without key: the screen's read and the enqueue cost one download. */
const nzbCache = createTtlCache(60 * 60 * 1000, 40)
const redact = (/** @type {any} */ text) => String(text ?? '').replace(/apikey=[^&\s"]+/gi, 'apikey=***')

const usagePath = () => join(app.getPath('userData'), 'seasonal', 'indexer-usage.json')
export const indexerBudget = createIndexerBudget({
  load: () => JSON.parse(readFileSync(usagePath(), 'utf8')),
  save: (state) => {
    mkdirSync(join(app.getPath('userData'), 'seasonal'), { recursive: true })
    writeFileSync(usagePath(), JSON.stringify(state), 'utf8')
  }
})

/** A request the day's budget refuses. */
function dailyLimit (/** @type {string} */ indexer, /** @type {string} */ kind) {
  const err = new Error(`${indexer} daily ${kind === 'nzb' ? 'NZB download' : 'API request'} limit reached; Shiru waits for 00:00 UTC`)
  // @ts-ignore
  err.code = INDEXER_DAILY_LIMIT
  return err
}

/**
 * @param {{
 *   baseUrl: string,
 *   apikey?: string,
 *   q?: string,
 *   infoHash?: string,
 *   animeId?: number,
 *   cat?: string,
 *   host?: string
 * }} opts
 */
export async function searchNewznab (opts) {
  const url = newznabSearchUrl(opts)
  if (!url) return []

  const cached = cache.get(url)
  if (cached) return cached
  const indexer = nzbIndexerOf(url)
  if (indexer && !indexerBudget.take(indexer, 'api')) throw dailyLimit(indexer, 'api')
  debug(`search ${redact(url)}`)
  try {
    const xml = await fetchText(url)
    const rows = parseNewznabXml(xml)
    const host = opts.host || 'newznab'
    const items = rows.map((r) => mapNewznabItem(r, host))
    cache.set(url, items)
    return items
  } catch (e) {
    debug('search failed', redact(e?.message || e))
    if (e?.code === 100) throw e
    return []
  }
}

/**
 * Fetch NZB XML body from a Newznab get link / nzb url.
 *
 * The key is appended only for the indexer's own host (usenetIndexers.js `nzbIndexerOf`): an NZB of any other host (Anime Tosho's)
 * is fetched without it, so a caller handing over the wrong key cannot send it there. An indexer's NZB counts as one of the day's
 * downloads unless it was fetched within the hour.
 * @param {string} url
 * @param {string} [apikey]
 */
export async function fetchNzbContent (url, apikey) {
  let u = String(url || '')
  if (!u) throw new Error('missing nzb url')
  const indexer = nzbIndexerOf(u)
  if (!indexer) return fetchText(u)
  const key = stripApiKey(u)
  const cached = nzbCache.get(key)
  if (cached) return cached
  if (!indexerBudget.take(indexer, 'nzb')) throw dailyLimit(indexer, 'nzb')
  if (apikey && !/[?&]apikey=/.test(u)) {
    u += (u.includes('?') ? '&' : '?') + `apikey=${encodeURIComponent(apikey)}`
  }
  try {
    const xml = await fetchText(u)
    nzbCache.set(key, xml)
    return xml
  } catch (e) {
    throw new Error(redact(e?.message || e))
  }
}

/**
 * Tell the indexer how its NZB downloaded (its download-client report, usenetIndexers.js `reportIndexerDownload`): success or
 * failure of the built-in downloader's result, one API request of the day's budget. Nothing for another host's NZB. Never throws.
 * @param {{ nzbUrl: string, nzb?: string, result: any, apikey?: string }} opts
 */
export async function reportNzbDownload ({ nzbUrl, nzb = '', result, apikey = '' }) {
  const report = await reportIndexerDownload({ nzbUrl, nzb, result, apikey, budget: indexerBudget, fetchText })
  debug(`report ${report.reported ? report.status : `skipped (${report.reason || report.error})`} id=${report.id || '-'}`)
  return report
}
