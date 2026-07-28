/**
 * Generic Newznab client (ameNZB / aninzb).
 */
import Debug from 'debug'
import { fetchText, createTtlCache } from './http.js'

const debug = Debug('ui:seasonal:newznab')
const cache = createTtlCache(5 * 60 * 1000)

/**
 * @param {string} xml
 * @returns {Array<{ title: string, guid: string, link: string, size: number, pubDate: string, nzbUrl: string, infoHash?: string }>}
 */
export function parseNewznabXml (xml) {
  if (!xml || typeof xml !== 'string') return []
  if (/error.?code=["']?100/i.test(xml) || /API Key Incorrect|IP Address/i.test(xml)) {
    const err = new Error('Newznab error 100: API key invalid or IP not pinned')
    err.code = 100
    throw err
  }
  const items = []
  const itemRe = /<item>([\s\S]*?)<\/item>/gi
  let m
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1]
    const tag = (name) => {
      const re = new RegExp(`<${name}[^>]*>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))<\\/${name}>`, 'i')
      const hit = re.exec(block)
      return (hit?.[1] ?? hit?.[2] ?? '').trim()
    }
    const attr = (name, attrName) => {
      const re = new RegExp(`<${name}[^>]*${attrName}="([^"]*)"`, 'i')
      return re.exec(block)?.[1] || ''
    }
    const title = tag('title')
    if (!title) continue
    const link = tag('link') || attr('enclosure', 'url') || ''
    const guid = tag('guid') || link || title
    const size = Number(attr('enclosure', 'length') || tag('size') || 0) || 0
    // Newznab attrs
    let infoHash = ''
    const attrRe = /<newznab:attr[^>]*name="([^"]+)"[^>]*value="([^"]*)"/gi
    let am
    while ((am = attrRe.exec(block)) !== null) {
      if (/infohash|info_hash/i.test(am[1])) infoHash = am[2].toLowerCase()
    }
    items.push({
      title,
      guid,
      link,
      size,
      pubDate: tag('pubDate'),
      nzbUrl: link,
      infoHash
    })
  }
  return items
}

/**
 * @param {any} row
 * @param {string} host
 * @returns {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem}
 */
export function mapNewznabItem (row, host) {
  return {
    title: row.title,
    link: row.nzbUrl || row.link,
    guid: row.guid,
    pubDate: row.pubDate || '',
    seeders: 0,
    trusted: true,
    remake: false,
    infoHash: row.infoHash || '',
    size: row.size != null ? String(row.size) : '',
    kind: 'nzb',
    nzbUrl: row.nzbUrl || row.link,
    host
  }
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
  const base = String(opts.baseUrl || '').replace(/\/$/, '')
  if (!base) return []
  const params = new URLSearchParams({ t: 'search', o: 'xml' })
  if (opts.apikey) params.set('apikey', opts.apikey)
  if (opts.infoHash) {
    params.set('info_hash', opts.infoHash)
  } else if (opts.animeId) {
    params.set('anime_id', String(opts.animeId))
    if (opts.q) params.set('q', opts.q)
  } else if (opts.q) {
    params.set('q', opts.q)
  } else {
    return []
  }
  if (opts.cat) params.set('cat', opts.cat)

  const cacheKey = `${base}|${params}`
  const cached = cache.get(cacheKey)
  if (cached) return cached

  const url = `${base}/api?${params}`
  debug(`search ${url.replace(/apikey=[^&]+/, 'apikey=***')}`)
  try {
    const xml = await fetchText(url)
    const rows = parseNewznabXml(xml)
    const host = opts.host || 'newznab'
    const items = rows.map((r) => mapNewznabItem(r, host))
    cache.set(cacheKey, items)
    return items
  } catch (e) {
    debug('search failed', e?.message || e)
    if (e?.code === 100) throw e
    return []
  }
}

/**
 * Fetch NZB XML body from a Newznab get link / nzb url.
 * @param {string} url
 * @param {string} [apikey]
 */
export async function fetchNzbContent (url, apikey) {
  let u = String(url || '')
  if (!u) throw new Error('missing nzb url')
  if (apikey && !/[?&]apikey=/.test(u)) {
    u += (u.includes('?') ? '&' : '?') + `apikey=${encodeURIComponent(apikey)}`
  }
  return fetchText(u)
}

export const AMENZB_BASE = 'https://amenzb.moe'
export const ANINZB_BASE = 'https://aninzb.moe'
