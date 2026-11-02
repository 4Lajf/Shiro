/**
 * Pure nyaa.si *HTML* listing handling (no Electron imports, unit testable).
 *
 * Why a second transport when `nyaa.js` already speaks RSS: the two endpoints do
 * not behave the same. `?page=rss` silently ignores `s=`/`o=` (sort) and `p=`
 * (paging) — every request returns the newest 75 rows and nothing else. The HTML
 * listing honours both. That matters because our binding constraint has never
 * been query length, it is the 75-row cap: a saturated query (a one-word title, a
 * franchise with newer seasons) fills those 75 rows with the wrong thing and the
 * release we want never reaches the response at all. Sorting by seeders server
 * side reorders *before* the cap is applied, so the popular release survives.
 *
 * Same `q=` grammar as RSS — the phrase/OR builder in `baselineOrSearch.js`
 * applies unchanged.
 */

import { measuredSeederCount } from './providerSeeders.js'

/**
 * @param {{
 *   q: string,
 *   domain?: 'nyaa.si' | 'sukebei.nyaa.si',
 *   category?: string,
 *   trustedOnly?: boolean,
 *   sort?: 'seeders' | 'size' | 'id' | 'comments' | 'downloads',
 *   order?: 'desc' | 'asc',
 *   page?: number
 * }} opts
 */
export function nyaaHtmlUrl (opts = {}) {
  const q = String(opts.q || '').trim()
  if (!q) return ''
  const domain = opts.domain || 'nyaa.si'
  const category = opts.category || (domain.includes('sukebei') ? '1_1' : '1_2')
  const filter = opts.trustedOnly ? '2' : '0'
  const params = [
    `f=${filter}`,
    `c=${category}`,
    `q=${encodeURIComponent(q)}`
  ]
  // Omitting sort entirely is *not* the same as `s=id`: nyaa's default listing is
  // newest-first, which is what RSS gives us. Only append when we want otherwise.
  if (opts.sort) {
    params.push(`s=${opts.sort}`, `o=${opts.order === 'asc' ? 'asc' : 'desc'}`)
  }
  const page = Math.max(1, Math.floor(Number(opts.page) || 1))
  if (page > 1) params.push(`p=${page}`)
  return `https://${domain}/?${params.join('&')}`
}

/**
 * Nyaa RSS/HTML both entity-encode apostrophes (`Don&#39;t`). Leaving them encoded
 * makes title gates and anitomy see a different string than the release actually uses.
 */
export function decodeEntities (s) {
  return String(s || '')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    // Ampersand last, so "&amp;lt;" does not become "<".
    .replace(/&amp;/gi, '&')
}

function stripTags (s) {
  return decodeEntities(String(s || '').replace(/<[^>]+>/g, '')).trim()
}

/**
 * Nyaa's own category id for a row (`1_2` English-translated, `1_3` non-English, `1_4` raw).
 *
 * A search scope is not a classification: the all-anime `1_0` fallback returns every one of
 * these, and only the row's own id says which it is. Anything not shaped like an id is
 * dropped rather than passed on as evidence.
 *
 * nyaa.si only: sukebei reuses the same ids for unrelated things (`1_2` is doujinshi there,
 * not English-translated), so its rows carry no category at all.
 * @param {string | undefined} value
 * @returns {string}
 */
export function nyaaCategory (value) {
  const id = String(value || '').trim()
  return /^\d_\d$/.test(id) ? id : ''
}

function invalidNyaaResponse (kind) {
  const error = new Error(`invalid_nyaa_${kind}_response`)
  error.code = 'INVALID_PROVIDER_RESPONSE'
  return error
}

/**
 * Minimal RSS item extraction for Nyaa / Sukebei.
 *
 * Lives next to the HTML parser so the Electron host and the Node probe bridge share
 * one implementation — a private copy in the bridge previously skipped entity decoding
 * and quietly disagreed with production on every apostrophe-bearing title.
 *
 * @param {string} xml
 * @param {{ host?: string }} [meta]
 * @returns {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]}
 */
export function parseNyaaRssXml (xml, meta = {}) {
  if (!xml || typeof xml !== 'string') throw invalidNyaaResponse('rss')
  const host = meta.host || 'nyaa'
  const items = []
  const itemRe = /<item>([\s\S]*?)<\/item>/gi
  let itemBlocks = 0
  let m
  while ((m = itemRe.exec(xml)) !== null) {
    itemBlocks++
    const block = m[1]
    const tag = (name) => {
      const re = new RegExp(`<${name}[^>]*>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))<\\/${name}>`, 'i')
      const hit = re.exec(block)
      return decodeEntities((hit?.[1] ?? hit?.[2] ?? '').trim())
    }
    const attrTag = (name, attr) => {
      const re = new RegExp(`<${name}[^>]*${attr}="([^"]*)"[^>]*>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))?<\\/${name}>`, 'i')
      const hit = re.exec(block)
      if (hit?.[2] || hit?.[3]) return decodeEntities((hit[2] ?? hit[3]).trim())
      return tag(name)
    }

    const title = tag('title')
    const infoHash = tag('nyaa:infoHash') || ''
    const category = host === 'nyaa' ? nyaaCategory(tag('nyaa:categoryId')) : ''
    const torrentLink = tag('link')
    if (!title || (!torrentLink && !/^[a-f0-9]{40}$/i.test(infoHash))) continue
    items.push({
      title,
      link: torrentLink || (infoHash ? `magnet:?xt=urn:btih:${infoHash}` : ''),
      guid: attrTag('guid', 'isPermaLink') || tag('guid') || torrentLink || infoHash,
      pubDate: tag('pubDate'),
      seeders: measuredSeederCount(tag('nyaa:seeders')),
      // The listing's completed count, shown in the modal's Raw list; unknown stays null.
      downloads: measuredSeederCount(tag('nyaa:downloads')),
      trusted: /^yes$/i.test(tag('nyaa:trusted')),
      remake: /^yes$/i.test(tag('nyaa:remake')),
      infoHash,
      size: tag('nyaa:size') || '',
      kind: 'torrent',
      host,
      ...(category ? { category } : {})
    })
  }
  const validEnvelope = /<rss(?:\s|>)/i.test(xml) &&
    /<channel(?:\s|>)/i.test(xml) &&
    /<\/channel\s*>/i.test(xml) &&
    /<\/rss\s*>/i.test(xml)
  // A genuine empty feed still has the RSS/channel envelope. If item tags exist but none
  // can be decoded into a torrent, the provider schema changed and zero is not evidence.
  if (!validEnvelope || items.length !== itemBlocks ||
      (items.length === 0 && /<item(?:\s|>)/i.test(xml))) {
    throw invalidNyaaResponse('rss')
  }
  return items
}

/**
 * @param {string} html
 * @param {{ host?: string }} [meta]
 * @returns {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]}
 */
export function parseNyaaHtml (html, meta = {}) {
  if (!html || typeof html !== 'string') throw invalidNyaaResponse('html')
  const host = meta.host || 'nyaa'
  /** @type {any[]} */
  const out = []
  // `success` marks a trusted upload, `danger` a remake — the same two flags RSS
  // exposes as <nyaa:trusted>/<nyaa:remake>.
  const rowRe = /<tr class="(default|success|danger)">([\s\S]*?)<\/tr>/gi
  let rowBlocks = 0
  let row
  while ((row = rowRe.exec(html)) !== null) {
    rowBlocks++
    const rowClass = row[1].toLowerCase()
    const block = row[2]

    // A comments link shares the /view/ prefix but carries a #comments fragment and
    // a "6 comments" title — anchor on the bare view href so it cannot win.
    const titleHit = /<a href="\/view\/(\d+)"[^>]*title="([^"]*)"/i.exec(block)
    if (!titleHit) continue
    const viewId = titleHit[1]
    const title = decodeEntities(titleHit[2])
    if (!title) continue

    const magnet = decodeEntities((/href="(magnet:\?[^"]+)"/i.exec(block) || [])[1] || '')
    const infoHash = ((magnet.match(/btih:([0-9a-fA-F]{40})/) || [])[1] || '').toLowerCase()

    const cells = [...block.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => stripTags(m[1]))
    // Trailing columns are fixed: … size, date, seeders, leechers, completed.
    const seedersCell = cells.at(-3)
    const sizeCell = cells.at(-5)
    const seederText = String(seedersCell || '').trim()
    const seeders = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(seederText) ? Number(seederText.replace(/,/g, '')) : null
    const completedText = String(cells.at(-1) || '').trim()
    const completed = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(completedText) ? Number(completedText.replace(/,/g, '')) : null

    const timestamp = Number((/data-timestamp="(\d+)"/i.exec(block) || [])[1] || 0)
    // The first cell links the row's own category (`/?c=1_2`), the same id RSS states.
    const category = host === 'nyaa' ? nyaaCategory((/href="\/\?c=(\d+_\d+)"/i.exec(block) || [])[1]) : ''

    out.push({
      title,
      // RSS puts the .torrent URL in <link>; keep the shape identical so downstream
      // enqueue logic (which special-cases /download/<id>.torrent) is unchanged.
      link: `https://${host === 'sukebei' ? 'sukebei.nyaa.si' : 'nyaa.si'}/download/${viewId}.torrent`,
      magnet,
      guid: viewId,
      pubDate: timestamp ? new Date(timestamp * 1000).toUTCString() : '',
      seeders: measuredSeederCount(seeders),
      // The listing's completed count, shown in the modal's Raw list; unknown stays null.
      downloads: measuredSeederCount(completed),
      trusted: rowClass === 'success',
      remake: rowClass === 'danger',
      infoHash,
      size: sizeCell || '',
      kind: 'torrent',
      host,
      ...(category ? { category } : {})
    })
  }
  if (out.length !== rowBlocks) throw invalidNyaaResponse('html')
  if (out.length === 0) {
    const listingEnvelope = /<table[^>]*class=["'][^"']*\btorrent-list\b[^"']*["'][^>]*>/i.test(html)
    const nyaaPage = /<title[^>]*>[^<]*nyaa/i.test(html)
    const explicitEmpty = /\bno\s+(?:results|torrents)(?:\s+were)?\s+found\b/i.test(stripTags(html))
    const advertisedTorrent = /<a[^>]+href=["']\/view\/\d+/i.test(html)
    if (advertisedTorrent || (!listingEnvelope && !(nyaaPage && explicitEmpty))) {
      throw invalidNyaaResponse('html')
    }
  }
  return out
}
