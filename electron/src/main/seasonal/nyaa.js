import { net } from 'electron'
import Debug from 'debug'
const debug = Debug('ui:seasonal:nyaa')

/**
 * Minimal RSS item extraction for Nyaa (avoids xml2js dependency).
 * @param {string} xml
 * @returns {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]}
 */
export function parseNyaaRssXml (xml) {
  if (!xml || typeof xml !== 'string') return []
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
    const attrTag = (name, attr) => {
      const re = new RegExp(`<${name}[^>]*${attr}="([^"]*)"[^>]*>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))?<\\/${name}>`, 'i')
      const hit = re.exec(block)
      if (hit?.[2] || hit?.[3]) return (hit[2] ?? hit[3]).trim()
      // guid sometimes is text content only
      return tag(name)
    }

    const title = tag('title')
    if (!title) continue
    const infoHash = tag('nyaa:infoHash') || ''
    const torrentLink = tag('link')
    items.push({
      title,
      link: torrentLink || (infoHash ? `magnet:?xt=urn:btih:${infoHash}` : ''),
      guid: attrTag('guid', 'isPermaLink') || tag('guid') || torrentLink || infoHash,
      pubDate: tag('pubDate'),
      seeders: Number(tag('nyaa:seeders') || 0) || 0,
      trusted: /^yes$/i.test(tag('nyaa:trusted')),
      remake: /^yes$/i.test(tag('nyaa:remake')),
      infoHash,
      size: tag('nyaa:size') || ''
    })
  }
  return items
}

/**
 * @param {string} url
 * @returns {Promise<string>}
 */
function fetchText (url) {
  return new Promise((resolve, reject) => {
    const request = net.request({ url, method: 'GET' })
    request.setHeader('User-Agent', 'Shiru-Seasonal-AutoGrab/0.1')
    let body = ''
    request.on('response', (response) => {
      if (response.statusCode && response.statusCode >= 400) {
        reject(new Error(`HTTP ${response.statusCode}`))
        return
      }
      response.on('data', (chunk) => { body += chunk.toString() })
      response.on('end', () => resolve(body))
      response.on('error', reject)
    })
    request.on('error', reject)
    request.end()
  })
}

/**
 * Nyaa anime English-translated search RSS.
 * @param {string} query
 * @param {{ trustedOnly?: boolean }} [opts]
 */
export async function searchNyaa (query, opts = {}) {
  const q = String(query || '').trim()
  if (!q) return []
  // c=1_2 anime - english-translated; f=2 trusted only optional via filter later
  const filter = opts.trustedOnly ? '2' : '0'
  const url = `https://nyaa.si/?page=rss&c=1_2&f=${filter}&q=${encodeURIComponent(q)}`
  debug(`search ${url}`)
  const xml = await fetchText(url)
  return parseNyaaRssXml(xml)
}

/**
 * Global recent anime RSS (bonus skim).
 */
export async function fetchNyaaAnimeRss (opts = {}) {
  const filter = opts.trustedOnly ? '2' : '0'
  const url = `https://nyaa.si/?page=rss&c=1_2&f=${filter}`
  debug(`global ${url}`)
  const xml = await fetchText(url)
  return parseNyaaRssXml(xml)
}
