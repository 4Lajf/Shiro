/**
 * Newznab client (ameNZB), budgeted per UTC day.
 *
 * Every request to an indexer is counted against its daily stop (usenetIndexers.js `createIndexerBudget`, kept in the app's data
 * folder): a search or a caps read is one API request, an NZB fetched from the indexer is one download, a download report is one API
 * request. Past the stop nothing is sent until the next UTC day; an indexer that states its own count (`newznab:apilimits`) is stopped
 * by that too. An NZB read for the screen and fetched again to enqueue it is the same download: fetched NZBs are kept for an hour.
 *
 * Keys: a request is built on its indexer's own base URL, and an NZB link gets a key only when its host is that indexer's host
 * (usenetIndexers.js `keyedNzbUrl`), so a key handed over with another host's link goes nowhere.
 */
import { MAX_NZB_CHARS } from '@/modules/seasonal/grab/nzbLimits.js'
import { validateExtensionFetchUrl } from '../extensionFetch.js'
import { app } from 'electron'
import { join } from 'node:path'
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import Debug from 'debug'
import { fetchText, createTtlCache } from './http.js'
import { stripApiKey, createIndexerBudget, reportIndexerDownload, INDEXER_DAILY_LIMIT, indexerForUrl,
  keyedNzbUrl } from '../../../../common/modules/seasonal/grab/usenetIndexers.js'

const debug = Debug('ui:seasonal:newznab')
/** NZBs fetched from an indexer, by link without key: the screen's read and the enqueue cost one download. */
const nzbCache = createTtlCache(60 * 60 * 1000, 40)
const redact = (/** @type {any} */ text) => String(text ?? '').replace(/apikey=[^&\s"]+/gi, 'apikey=***')

const usagePath = () => join(app.getPath('userData'), 'seasonal', 'indexer-usage.json')
export const indexerBudget = createIndexerBudget({
  load: () => JSON.parse(readFileSync(usagePath(), 'utf8')),
  save: (state) => {
    const file = usagePath()
    mkdirSync(join(app.getPath('userData'), 'seasonal'), { recursive: true })
    const tmp = `${file}.tmp.${process.pid}`
    writeFileSync(tmp, JSON.stringify(state), 'utf8')
    renameSync(tmp, file)
  }
})

/** A request the day's budget refuses. */
function dailyLimit (/** @type {string} */ indexer, /** @type {string} */ kind) {
  const err = new Error(`${indexer} daily ${kind === 'nzb' ? 'NZB download' : 'API request'} limit reached; Shiro waits for 00:00 UTC`)
  // @ts-ignore
  err.code = INDEXER_DAILY_LIMIT
  return err
}

/**
 * Fetch NZB XML body from a Newznab get link / nzb url.
 *
 * The key is appended only for the indexer's own host (`keyedNzbUrl`): an NZB of any other host (Anime Tosho's) is fetched without
 * it, so a caller handing over the wrong key cannot send it there. An indexer's NZB counts as one of the day's downloads unless it was
 * fetched within the hour.
 * @param {string} url
 * @param {string} [apikey]
 */
export async function fetchNzbContent (url, apikey) {
  const u = String(url || '')
  if (!u) throw new Error('missing nzb url')
  const urlCheck = validateExtensionFetchUrl(u)
  if (!urlCheck.ok) throw new Error(urlCheck.error || 'invalid nzb url')
  const indexer = indexerForUrl(u)
  // An NZB longer than the app reads (nzbLimits.js) is given up while it arrives.
  if (!indexer) return fetchText(u, { maxResponseBytes: MAX_NZB_CHARS, publicOnly: true })
  const key = `${indexer.id}|${stripApiKey(u)}`
  const cached = nzbCache.get(key)
  if (cached) return cached
  if (!indexerBudget.take(indexer.id, 'nzb')) throw dailyLimit(indexer.id, 'nzb')
  try {
    // One request per budget unit: a retry here would spend the indexer's own daily cap (ameNZB 100 NZB/day) without being counted.
    const xml = await fetchText(keyedNzbUrl(u, apikey), { retries: 0, maxResponseBytes: MAX_NZB_CHARS, publicOnly: true })
    nzbCache.set(key, xml)
    return xml
  } catch (e) {
    throw new Error(redact(e?.message || e))
  }
}

/**
 * Tell the indexer how its NZB downloaded (its download-client report, usenetIndexers.js `reportIndexerDownload`): success or
 * failure of the built-in downloader's result, one API request of the day's budget. Only ameNZB takes one; nothing for another host's
 * NZB. Never throws.
 * @param {{ nzbUrl: string, nzb?: string, result: any, apikey?: string }} opts
 */
export async function reportNzbDownload ({ nzbUrl, nzb = '', result, apikey = '' }) {
  // One API request per budget unit (no retry): the report is counted once against ameNZB's 10k API/day.
  const report = await reportIndexerDownload({ nzbUrl, nzb, result, apikey, budget: indexerBudget, fetchText: (url) => fetchText(url, { retries: 0 }) })
  debug(`report ${report.reported ? report.status : `skipped (${report.reason || report.error})`} id=${report.id || '-'}`)
  return report
}
