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

/** Rows per listing page. Same cap as RSS, but here it is per page, not per query. */
export const NYAA_HTML_PAGE_SIZE = 75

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

function decodeEntities (s) {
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
 * @param {string} html
 * @param {{ host?: string }} [meta]
 * @returns {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]}
 */
export function parseNyaaHtml (html, meta = {}) {
  if (!html || typeof html !== 'string') return []
  const host = meta.host || 'nyaa'
  /** @type {any[]} */
  const out = []
  // `success` marks a trusted upload, `danger` a remake — the same two flags RSS
  // exposes as <nyaa:trusted>/<nyaa:remake>.
  const rowRe = /<tr class="(default|success|danger)">([\s\S]*?)<\/tr>/gi
  let row
  while ((row = rowRe.exec(html)) !== null) {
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
    const seeders = Number(String(seedersCell || '').replace(/[^\d]/g, ''))

    const timestamp = Number((/data-timestamp="(\d+)"/i.exec(block) || [])[1] || 0)

    out.push({
      title,
      // RSS puts the .torrent URL in <link>; keep the shape identical so downstream
      // enqueue logic (which special-cases /download/<id>.torrent) is unchanged.
      link: `https://${host === 'sukebei' ? 'sukebei.nyaa.si' : 'nyaa.si'}/download/${viewId}.torrent`,
      magnet,
      guid: viewId,
      pubDate: timestamp ? new Date(timestamp * 1000).toUTCString() : '',
      seeders: Number.isFinite(seeders) ? seeders : 0,
      trusted: rowClass === 'success',
      remake: rowClass === 'danger',
      infoHash,
      size: sizeCell || '',
      kind: 'torrent',
      host
    })
  }
  return out
}

/**
 * True when the listing advertises a page after this one. Used to decide whether a
 * second request could add anything, rather than always paying for one.
 * @param {string} html
 */
export function nyaaHtmlHasNextPage (html) {
  return /<li[^>]*class="[^"]*next[^"]*"(?![^>]*disabled)/i.test(String(html || '')) &&
    !/<li class="next disabled">/i.test(String(html || ''))
}
