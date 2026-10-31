/**
 * Generic Newznab client (ameNZB / aninzb).
 */
import Debug from 'debug'
import { fetchText, createTtlCache } from './http.js'
import { parseNewznabXml, mapNewznabItem, newznabSearchUrl } from './newznabParse.js'
import { nzbIndexerOf } from '../../../../common/modules/seasonal/grab/usenetIndexers.js'

export { AMENZB_BASE, ANINZB_BASE } from './newznabParse.js'

const debug = Debug('ui:seasonal:newznab')
const cache = createTtlCache(5 * 60 * 1000)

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
  debug(`search ${url.replace(/apikey=[^&]+/, 'apikey=***')}`)
  try {
    const xml = await fetchText(url)
    const rows = parseNewznabXml(xml)
    const host = opts.host || 'newznab'
    const items = rows.map((r) => mapNewznabItem(r, host))
    cache.set(url, items)
    return items
  } catch (e) {
    debug('search failed', e?.message || e)
    if (e?.code === 100) throw e
    return []
  }
}

/**
 * Fetch NZB XML body from a Newznab get link / nzb url.
 *
 * The key is appended only for the indexer's own host (usenetIndexers.js `nzbIndexerOf`): an NZB of any other host (Anime Tosho's)
 * is fetched without it, so a caller handing over the wrong key cannot send it there.
 * @param {string} url
 * @param {string} [apikey]
 */
export async function fetchNzbContent (url, apikey) {
  let u = String(url || '')
  if (!u) throw new Error('missing nzb url')
  if (apikey && nzbIndexerOf(u) && !/[?&]apikey=/.test(u)) {
    u += (u.includes('?') ? '&' : '?') + `apikey=${encodeURIComponent(apikey)}`
  }
  return fetchText(u)
}

