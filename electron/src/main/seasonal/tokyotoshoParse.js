/**
 * Pure Tokyo Toshokan RSS handling (no Electron imports, unit testable).
 */

/** `type=1` is the anime category; `type=10` is raws. */
export function tokyoToshoUrl (opts = {}) {
  const q = String(opts.q || '').trim()
  if (!q) return ''
  const type = opts.raws ? '10' : '1'
  return `https://www.tokyotosho.info/rss.php?terms=${encodeURIComponent(q)}&type=${type}`
}

function tag (block, name) {
  const m = new RegExp(`<${name}>([\\s\\S]*?)<\\/${name}>`, 'i').exec(block)
  return (m?.[1] || '').trim()
}

function decode (s) {
  return String(s || '')
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .trim()
}

function invalidTokyoToshoResponse () {
  const error = new Error('invalid_tokyotosho_rss_response')
  error.code = 'INVALID_PROVIDER_RESPONSE'
  return error
}

/**
 * @param {string} xml
 * @returns {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]}
 */
export function parseTokyoToshoFeed (xml) {
  if (!xml || typeof xml !== 'string') throw invalidTokyoToshoResponse()
  /** @type {any[]} */
  const out = []
  const blocks = xml.split('<item>').slice(1)
  for (const block of blocks) {
    const title = decode(tag(block, 'title'))
    if (!title) continue
    const link = decode(tag(block, 'link'))
    // The description carries "Size: 1.4GB | Authorized: Yes" and sometimes the hash.
    const description = decode(tag(block, 'description'))
    const infoHash = (
      (link.match(/btih:([0-9a-f]{40})/i) || [])[1] ||
      (description.match(/\b([0-9a-f]{40})\b/i) || [])[1] ||
      ''
    ).toLowerCase()
    if (!link && !infoHash) continue
    const size = (description.match(/Size:\s*([\d.]+\s*[KMGT]i?B)/i) || [])[1] || ''
    out.push({
      title,
      link: link || (infoHash ? `magnet:?xt=urn:btih:${infoHash}` : ''),
      guid: decode(tag(block, 'guid')) || infoHash || title,
      pubDate: decode(tag(block, 'pubDate')),
      // No seeder count in this feed. null means *unknown*, which is not the same as
      // zero: 0 is a measured "nobody is seeding this", null is "nobody has looked".
      // Sorting them together would bury a healthy 40 GB remux under dead torrents.
      seeders: null,
      trusted: false,
      remake: false,
      infoHash,
      size,
      kind: 'torrent',
      host: 'tokyotosho',
      releaseGroup: ''
    })
  }
  const validEnvelope = /<rss(?:\s|>)/i.test(xml) &&
    /<channel(?:\s|>)/i.test(xml) &&
    /<\/channel\s*>/i.test(xml) &&
    /<\/rss\s*>/i.test(xml)
  if (!validEnvelope || out.length !== blocks.length ||
      (out.length === 0 && /<item(?:\s|>)/i.test(xml))) {
    throw invalidTokyoToshoResponse()
  }
  return out
}
