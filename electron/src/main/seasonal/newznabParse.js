import { stripApiKey, parseApiLimits } from '../../../../common/modules/seasonal/grab/usenetIndexers.js'

/**
 * Pure Newznab response parsing (ameNZB).
 *
 * Split from `newznab.js` so the audit harness can run it under plain Node — that file
 * pulls in `electron` for its HTTP layer. Same reason `animetoshoParse.js` exists: the
 * app and the coverage probes must share one parser or the numbers drift.
 */

/** XML character references and the five predefined entities, as a feed writes them in titles and links (`&amp;id=`, `&#39;`). */
export function decodeXmlText (text) {
  return String(text || '')
    .replace(/&#x([\da-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&(quot|apos|lt|gt);/g, (_, name) => ({ quot: '"', apos: "'", lt: '<', gt: '>' })[name])
    .replace(/&amp;/g, '&')
}

/**
 * Rows of a Newznab answer. Titles and links are decoded (`decodeXmlText`), and every link is stored without the `apikey` the indexer
 * writes into it (`stripApiKey`): the fetch adds the key back for that indexer's own host only.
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
    const title = decodeXmlText(tag('title'))
    if (!title) continue
    const link = stripApiKey(decodeXmlText(tag('link') || attr('enclosure', 'url') || ''))
    const guid = stripApiKey(decodeXmlText(tag('guid'))) || link || title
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

// One list of indexer hosts for the app, the main process and the harness (usenetIndexers.js).
export { AMENZB_BASE, ANINZB_BASE } from '../../../../common/modules/seasonal/grab/usenetIndexers.js'

/**
 * Build the Newznab search URL for a target. Shared so the harness cannot drift from
 * what the app actually requests. `t` picks the function (`search` by default; `caps`
 * asks only for the indexer's capabilities).
 * @param {{ baseUrl: string, apikey?: string, q?: string, infoHash?: string, animeId?: number, cat?: string, t?: string, limit?: number }} opts
 * @returns {string} empty when the options carry no searchable key
 */
export function newznabSearchUrl (opts) {
  const base = String(opts.baseUrl || '').replace(/\/$/, '')
  if (!base) return ''
  if (opts.t === 'caps') {
    const params = new URLSearchParams({ t: 'caps', o: 'xml' })
    if (opts.apikey) params.set('apikey', opts.apikey)
    return `${base}/api?${params}`
  }
  const params = new URLSearchParams({ t: opts.t === 'tvsearch' || opts.t === 'movie' ? opts.t : 'search', o: 'xml' })
  if (opts.apikey) params.set('apikey', opts.apikey)
  if (opts.infoHash) {
    params.set('info_hash', opts.infoHash)
  } else if (opts.animeId) {
    params.set('anime_id', String(opts.animeId))
    if (opts.q) params.set('q', opts.q)
  } else if (opts.q) {
    params.set('q', opts.q)
  } else {
    return ''
  }
  if (opts.cat) params.set('cat', opts.cat)
  if (Number(opts.limit) > 0) params.set('limit', String(Math.floor(Number(opts.limit))))
  return `${base}/api?${params}`
}

/** @param {string} attrs @param {string} name */
function attrOf (attrs, name) {
  const m = new RegExp(`\\b${name}="([^"]*)"`, 'i').exec(attrs)
  return m ? m[1] : null
}

/**
 * An indexer's capabilities (`t=caps`): its result limits, which search functions it serves and with which parameters, its
 * categories (and which one is anime), and the daily caps it states for the key, if any (`parseApiLimits`). null for an answer that
 * is not caps (an error page, an error code).
 * @param {string} xml
 * @returns {null | { limits: { max: number | null, default: number | null }, searching: Record<string, { available: boolean, params: string[] }>,
 *   categories: Array<{ id: string, name: string }>, animeCategory: string | null, apilimits: any }}
 */
export function parseNewznabCaps (xml) {
  const text = String(xml || '')
  if (!/<caps\b/i.test(text)) return null
  const limitsTag = /<limits\b([^>]*)\/?>/i.exec(text)?.[1] || ''
  const num = (/** @type {string} */ name) => {
    const value = attrOf(limitsTag, name)
    return value != null && /^\d+$/.test(value) ? Number(value) : null
  }
  /** @type {Record<string, { available: boolean, params: string[] }>} */
  const searching = {}
  const block = /<searching>([\s\S]*?)<\/searching>/i.exec(text)?.[1] || ''
  for (const m of block.matchAll(/<([\w-]+)\b([^>]*?)\/?>/g)) {
    searching[m[1]] = {
      available: attrOf(m[2], 'available') === 'yes',
      params: String(attrOf(m[2], 'supportedParams') || '').split(',').map((p) => p.trim()).filter(Boolean)
    }
  }
  const listed = (/** @type {RegExp} */ re) => [...text.matchAll(re)]
    .map((m) => ({ id: attrOf(m[1], 'id') || '', name: decodeXmlText(attrOf(m[1], 'name') || '') })).filter((c) => c.id)
  const categories = [...listed(/<category\b([^>]*)>/gi), ...listed(/<subcat\b([^>]*?)\/?>/gi)]
  const anime = categories.find((c) => /\banime\b/i.test(c.name) && /^\d{4}$/.test(c.id)) || categories.find((c) => /\banime\b/i.test(c.name))
  return { limits: { max: num('max'), default: num('default') }, searching, categories, animeCategory: anime ? anime.id : null,
    apilimits: parseApiLimits(text) }
}
