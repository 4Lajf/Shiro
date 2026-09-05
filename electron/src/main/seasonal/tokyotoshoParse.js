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

function magnetInfoHash (text) {
  const hashes = new Set()
  for (const match of text.matchAll(/\bbtih:([a-z0-9]+)/gi)) {
    const token = match[1].toLowerCase()
    if (/^[a-f0-9]{40}$/.test(token)) hashes.add(token)
    else if (/^[a-z2-7]{32}$/.test(token)) {
      let bits = 0, value = 0, hex = ''
      for (const char of token) {
        value = (value << 5) | 'abcdefghijklmnopqrstuvwxyz234567'.indexOf(char)
        bits += 5
        if (bits >= 8) {
          bits -= 8
          hex += ((value >>> bits) & 255).toString(16).padStart(2, '0')
          value &= (1 << bits) - 1
        }
      }
      hashes.add(hex)
    }
  }
  return hashes.size === 1 ? [...hashes][0] : ''
}

// The feed can include other media even when its URL requests anime. Exclude
// only explicit non-anime categories; absent or unfamiliar categories remain usable.
const NON_ANIME_CATEGORIES = new Set(['music', 'music video', 'manga', 'drama', 'hentai (games)'])

/**
 * @param {string} xml
 * @returns {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]}
 */
export function parseTokyoToshoFeed (xml) {
  if (!xml || typeof xml !== 'string') throw invalidTokyoToshoResponse()
  /** @type {any[]} */
  const out = []
  let validItems = 0
  const blocks = xml.split('<item>').slice(1)
  for (const block of blocks) {
    const title = decode(tag(block, 'title'))
    if (!title) continue
    const link = decode(tag(block, 'link'))
    // The description carries "Size: 1.4GB | Authorized: Yes" and sometimes the hash.
    const description = decode(tag(block, 'description'))
    // Tokyo's RSS embeds base32 BTIH magnets in its description alongside direct
    // torrent URLs. They encode the same 20-byte SHA-1 as ordinary 40-digit hashes.
    const magnetText = `${link} ${description}`
    const infoHash = /\bbtih:/i.test(magnetText)
      ? magnetInfoHash(magnetText)
      : ((description.match(/\b([0-9a-f]{40})\b/i) || [])[1] || '').toLowerCase()
    if (!link && !infoHash) continue
    validItems++
    const category = decode(tag(block, 'category')).toLowerCase().replace(/\s+/g, ' ')
    if (NON_ANIME_CATEGORIES.has(category)) continue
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
  if (!validEnvelope || validItems !== blocks.length ||
      (validItems === 0 && /<item(?:\s|>)/i.test(xml))) {
    throw invalidTokyoToshoResponse()
  }
  return out
}
