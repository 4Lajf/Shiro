/**
 * Pure Anime Tosho NEW Torznab handling (no Electron imports, unit testable).
 *
 * `feed.animetosho.net/api?t=tvsearch&malid=<id>&ep=<n>` (and `t=movie&malid=<id>`) answers
 * by MyAnimeList id, which every library entry and AniList media carries — so it reaches a
 * show's releases even when ani.zip has no AniDB mapping. Its AniDB tagging is imperfect, so
 * its rows are candidates like any other index row: nothing here marks them as addressed to
 * the episode, and the usual identity checks decide them.
 */
import { ANIMETOSHO_TORZNAB } from '../../../../common/modules/seasonal/grab/animetoshoHosts.js'
import { nyaaIdentity } from '../../../../common/modules/seasonal/grab/nyaaCache.js'
import { decodeEntities } from './nyaaHtmlParse.js'
import { measuredSeederCount } from './providerSeeders.js'

/** One request covers a long-runner's episode with room to spare; AT caps the page itself. */
export const ANIMETOSHO_TORZNAB_LIMIT = 200
export const ANIMETOSHO_TORZNAB_PROVENANCE = 'animetosho_torznab'

/**
 * @param {{ malId?: unknown, episode?: unknown, movie?: boolean }} opts
 * @returns {string} empty when there is no usable MAL id
 */
export function animetoshoTorznabUrl ({ malId, episode, movie } = {}) {
  const id = Number(malId)
  if (!Number.isSafeInteger(id) || id <= 0) return ''
  if (movie) return `${ANIMETOSHO_TORZNAB}?t=movie&malid=${id}&limit=${ANIMETOSHO_TORZNAB_LIMIT}`
  const ep = Number(episode)
  const epParam = Number.isSafeInteger(ep) && ep > 0 ? `&ep=${ep}` : ''
  return `${ANIMETOSHO_TORZNAB}?t=tvsearch&malid=${id}${epParam}&limit=${ANIMETOSHO_TORZNAB_LIMIT}`
}

function invalidTorznabResponse (detail = '') {
  const error = new Error(`invalid_animetosho_torznab_response${detail ? `:${detail}` : ''}`)
  error.code = 'INVALID_PROVIDER_RESPONSE'
  return error
}

/**
 * @param {string} block
 * @param {string} name
 */
function tagText (block, name) {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))<\\/${name}>`, 'i')
  const hit = re.exec(block)
  return decodeEntities((hit?.[1] ?? hit?.[2] ?? '').trim())
}

/**
 * @param {string} block
 * @param {string} name
 * @param {string} attr
 */
function tagAttr (block, name, attr) {
  const re = new RegExp(`<${name}\\s[^>]*\\b${attr}="([^"]*)"`, 'i')
  const hit = re.exec(block)
  return hit ? decodeEntities(hit[1]).trim() : ''
}

/**
 * `<torznab:attr name="seeders" value="5"/>` — the first value per name. Newznab repeats
 * the same facts under `newznab:attr`; those are read only when the torznab copy is absent.
 * @param {string} block
 */
function torznabAttrs (block) {
  /** @type {Map<string, string>} */
  const out = new Map()
  for (const prefix of ['torznab', 'newznab']) {
    for (const match of block.matchAll(new RegExp(`<${prefix}:attr\\s+name="([^"]+)"\\s+value="([^"]*)"\\s*\\/?>`, 'gi'))) {
      const name = match[1].toLowerCase()
      if (!out.has(name)) out.set(name, decodeEntities(match[2]).trim())
    }
  }
  return out
}

/**
 * Every `<enclosure>` of one item, by kind. Anime Tosho lists a torrent file
 * (`application/x-bittorrent`), an NZB (`application/x-nzb`), both, or only the NZB (a fresh
 * release whose torrent file is not stored yet still has an infohash and a magnet).
 * @param {string} block
 * @returns {{ torrent: string, nzb: string }}
 */
function enclosures (block) {
  let torrent = ''
  let nzb = ''
  for (const match of block.matchAll(/<enclosure\s[^>]*>/gi)) {
    const tag = match[0]
    const url = decodeEntities(/\burl="([^"]*)"/i.exec(tag)?.[1] || '').trim()
    if (!/^https?:\/\//i.test(url)) continue
    const type = (/\btype="([^"]*)"/i.exec(tag)?.[1] || '').trim().toLowerCase()
    if (type === 'application/x-bittorrent' && !torrent) torrent = url
    else if (type === 'application/x-nzb' && !nzb) nzb = url
  }
  return { torrent, nzb }
}

/**
 * Parse one Torznab response into the AT row shape every other Anime Tosho route returns.
 *
 * Seeder counts are a discovery *hint* (Anime Tosho's figures are stale): `seeders` stays
 * unset so AutoGrab's live tracker scrape measures the row, and the feed's number is kept as
 * `seedersHint`. A nyaa source link becomes `nyaaUrl`, which names the torrent for the
 * deletion check.
 *
 * Only a `application/x-bittorrent` enclosure is ever a torrent link; otherwise the row's
 * link is its magnet (or a bare-hash magnet). An NZB enclosure (or `nzburl` attribute) is
 * `nzbUrl`, which `withNzbVariants` turns into the NZB row exactly as on the JSON routes. An
 * item with no infohash and no torrent file but an NZB is an NZB-only row; its nyaa source, if
 * any, rides along as `sourceNyaaUrl` for the deletion check.
 *
 * @param {string} xml
 * @returns {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]}
 */
export function parseAnimetoshoTorznab (xml) {
  if (!xml || typeof xml !== 'string') throw invalidTorznabResponse()
  const error = /<error\s[^>]*code="(\d+)"[^>]*>/i.exec(xml)
  if (error) throw invalidTorznabResponse(`error_${error[1]}`)
  const validEnvelope = /<rss(?:\s|>)/i.test(xml) && /<channel(?:\s|>)/i.test(xml) &&
    /<\/channel\s*>/i.test(xml) && /<\/rss\s*>/i.test(xml)
  if (!validEnvelope) throw invalidTorznabResponse()
  /** @type {any[]} */
  const items = []
  let blocks = 0
  for (const match of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    blocks++
    const block = match[1]
    const attrs = torznabAttrs(block)
    const title = tagText(block, 'title')
    const hash = String(attrs.get('infohash') || '').toLowerCase()
    const infoHash = /^[a-f0-9]{40}$/.test(hash) ? hash : ''
    const files = enclosures(block)
    const nzbAttr = String(attrs.get('nzburl') || '')
    const nzbUrl = files.nzb || (/^https?:\/\//i.test(nzbAttr) ? nzbAttr : '')
    const magnetAttr = String(attrs.get('magneturl') || '')
    const magnet = /^magnet:\?/i.test(magnetAttr) ? magnetAttr : ''
    if (!title || (!infoHash && !files.torrent && !nzbUrl)) continue
    const view = tagText(block, 'guid') || tagText(block, 'comments') || tagText(block, 'link')
    const viewId = /\/view\/(\d+)(?:[/?#]|$)/.exec(view)?.[1]
    const source = tagAttr(block, 'source', 'url')
    const nyaa = nyaaIdentity({ nyaaUrl: source })
    const sizeBytes = Number(attrs.get('size') || tagAttr(block, 'enclosure', 'length'))
    const fileCount = Number(attrs.get('files'))
    // The JSON API names a release by its numeric Anime Tosho id; use the same so a row
    // from either endpoint describes the release identically.
    const guid = viewId || view || infoHash
    const common = {
      title,
      pubDate: tagText(block, 'pubDate'),
      seeders: null,
      seedersHint: measuredSeederCount(attrs.get('seeders')),
      trustLevel: 0,
      trusted: false,
      ...(/^https?:\/\//i.test(view) ? { toshoUrl: view } : {}),
      remake: false,
      infoHash,
      size: Number.isSafeInteger(sizeBytes) && sizeBytes > 0 ? String(sizeBytes) : '',
      host: 'animetosho',
      animetoshoListed: true,
      ...(Number.isSafeInteger(fileCount) && fileCount > 0 ? { fileCount } : {}),
      discoveredVia: ANIMETOSHO_TORZNAB_PROVENANCE
    }
    if (!infoHash && !files.torrent) {
      // NZB only: nothing to hand a torrent client, and not the nyaa torrent either. It is a
      // post of that listing's files, though, so the listing rides along for the deletion
      // check (`sourceNyaaUrl`), exactly as on the `withNzbVariants` NZB rows.
      items.push({ ...common, link: nzbUrl, guid: `nzb:${guid}`, kind: 'nzb', ...(nyaa ? { sourceNyaaUrl: nyaa.viewUrl } : {}) })
      continue
    }
    items.push({
      ...common,
      link: files.torrent || magnet || `magnet:?xt=urn:btih:${infoHash}`,
      guid,
      kind: 'torrent',
      ...(nzbUrl ? { nzbUrl } : {}),
      ...(nyaa ? { nyaaUrl: nyaa.viewUrl } : {})
    })
  }
  if (items.length !== blocks) throw invalidTorznabResponse('malformed_item')
  return items
}
