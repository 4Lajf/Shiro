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
import Debug from 'debug'
import { fetchText, createTtlCache } from './http.js'
import { readJsonKept, writeJsonAtomic } from '../atomicJson.js'
import { stripApiKey, createIndexerBudget, reportIndexerDownload, INDEXER_DAILY_LIMIT, indexerForUrl,
  keyedNzbUrl } from '../../../../common/modules/seasonal/grab/usenetIndexers.js'

const debug = Debug('ui:seasonal:newznab')
/** NZBs fetched from an indexer, by link without key: the screen's read and the enqueue cost one download. */
const nzbCache = createTtlCache(60 * 60 * 1000, 40)
const redact = (/** @type {any} */ text) => String(text ?? '').replace(/apikey=[^&\s"]+/gi, 'apikey=***')

const usagePath = () => join(app.getPath('userData'), 'seasonal', 'indexer-usage.json')
/** The day's use as last read or counted, for when the file is there but cannot be read: it is then counted here, never written over. @type {any} */
let usage = null
let usageUnread = false
export const indexerBudget = createIndexerBudget({
  load: () => {
    const { data, unread } = readJsonKept(usagePath(), { tries: 3 })
    const late = usageUnread && !unread ? usage : null
    usageUnread = unread
    if (unread) return usage
    usage = data
    // Counted while it could not be read: the higher count of each stands.
    if (late && data?.used && late.day === data.day) {
      for (const [id, counts] of Object.entries(late.used)) {
        const kept = data.used[id] || {}
        data.used[id] = { ...kept, ...Object.fromEntries(Object.entries(counts).map(([kind, n]) => [kind, Math.max(Number(n) || 0, Number(kept[kind]) || 0)])) }
      }
    }
    return usage
  },
  save: (state) => {
    usage = state
    if (!usageUnread) writeJsonAtomic(usagePath(), state)
  }
})

/** A request the day's budget refuses. */
function dailyLimit (/** @type {string} */ indexer, /** @type {string} */ kind) {
  const err = new Error(`${indexer} daily ${kind === 'nzb' ? 'NZB download' : 'API request'} limit reached; Shiro waits for 00:00 UTC`)
  // @ts-ignore
  err.code = INDEXER_DAILY_LIMIT
  return err
}

/** Whether a text lists any file at all: an NZB always does; a site's error, a page or an empty answer does not. @param {any} text */
export const listsFiles = (text) => /<file[\s>]/i.test(String(text || ''))
/** The site turned the viewer's key down (`seasonal/ipc.js` tells it apart from a download that cannot be read). */
export const INDEXER_KEY_REFUSED = 'indexer_key_refused'
/** The site says that it has no such download (any more). Anything else it answers in place of one says nothing of the download. */
export const INDEXER_POST_GONE = 'indexer_post_gone'
const keyRefused = (/** @type {string} */ indexer) => Object.assign(new Error(`${indexer} did not accept the key`), { code: INDEXER_KEY_REFUSED })

/**
 * What a Newznab site says in place of an NZB, mostly with "200 OK": `<error code="100" description="..."/>`. 100 to 102 are the key or the
 * account, 300 that it has no such download, 500 and 501 the site's own limit for the day; null when it is no such answer.
 * @param {string} text @param {string} indexer
 * @returns {Error | null}
 */
function siteError (text, indexer) {
  const tag = /<error\b[^>]*>/i.exec(text)?.[0]
  if (!tag) return null
  const code = Number(/\bcode\s*=\s*["']?(\d+)/i.exec(tag)?.[1])
  if (code >= 100 && code <= 102) return keyRefused(indexer)
  if (code === 500 || code === 501) return dailyLimit(indexer, code === 501 ? 'nzb' : 'api')
  return Object.assign(new Error(`${indexer} answered with error ${code || 'unknown'}`), code === 300 ? { code: INDEXER_POST_GONE } : {})
}

/**
 * Fetch NZB XML body from a Newznab get link / nzb url.
 *
 * The key is appended only for the indexer's own host (`keyedNzbUrl`): an NZB of any other host (Anime Tosho's) is fetched without
 * it, so a caller handing over the wrong key cannot send it there. An indexer's NZB counts as one of the day's downloads unless it was
 * fetched within the hour. Only an NZB is kept for that hour: an error kept in its place would outlast a key put right.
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
    if (listsFiles(xml)) nzbCache.set(key, xml)
    else {
      const error = siteError(xml, indexer.id)
      if (error) throw error
    }
    return xml
  } catch (e) {
    if (/^HTTP 401\b/.test(String(e?.message || ''))) throw keyRefused(indexer.id)
    throw Object.assign(new Error(redact(e?.message || e)), e?.code ? { code: e.code } : {})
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
