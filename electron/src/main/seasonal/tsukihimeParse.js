/**
 * Pure TsukiHime row handling (no Electron imports, unit testable).
 *
 * Split out for the same reason `tokyotoshoParse.js` is: `tsukihime.js` reaches
 * `http.js`, which imports Electron's `net`, so anything running under plain Node —
 * the audit harness, the selftest — cannot touch the module at all. Mapping a row is
 * pure, and the harness has to map rows exactly the way production does or its coverage
 * numbers describe a pipeline nobody ships.
 */

import { measuredSeederCount } from './providerSeeders.js'
import { nyaaIdentity } from '../../../../common/modules/seasonal/grab/nyaaCache.js'

function invalidTsukihimeResponse (kind) {
  const error = new Error(`invalid_tsukihime_${kind}_response`)
  error.code = 'INVALID_PROVIDER_RESPONSE'
  throw error
}

function hasExplicitError (payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false
  if (payload.ok === false || payload.success === false) return true
  for (const key of ['error', 'errors']) {
    if (!Object.prototype.hasOwnProperty.call(payload, key)) continue
    const value = payload[key]
    if (value != null && value !== false && value !== '' &&
        (!Array.isArray(value) || value.length > 0)) return true
  }
  return false
}

/** Validate an id-lookup response and return its positive internal id, or an explicit miss. */
export function tsukihimeLookupId (payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || hasExplicitError(payload)) {
    return invalidTsukihimeResponse('lookup')
  }
  const id = Number(payload.id ?? payload.data?.id)
  if (Number.isSafeInteger(id) && id > 0) return id
  if (Object.prototype.hasOwnProperty.call(payload, 'data') && payload.data == null) return null
  return invalidTsukihimeResponse('lookup')
}

/** Validate a search/episode response and return only its documented torrent row array. */
export function tsukihimeTorrentRows (payload) {
  if (Array.isArray(payload)) {
    if (payload.some((row) => !row || typeof row !== 'object' || Array.isArray(row) ||
      !(row.btih || row.info_hash || row.hash || row.name || row.title))) {
      return invalidTsukihimeResponse('torrents')
    }
    return payload
  }
  if (!payload || typeof payload !== 'object' || hasExplicitError(payload)) {
    return invalidTsukihimeResponse('torrents')
  }
  for (const key of ['torrents', 'results', 'data']) {
    if (!Object.prototype.hasOwnProperty.call(payload, key)) continue
    const value = payload[key]
    if (Array.isArray(value)) return tsukihimeTorrentRows(value)
    if (value == null) return []
    if (key === 'data' && typeof value === 'object') {
      if (Object.keys(value).length === 0) return []
      return tsukihimeTorrentRows(value)
    }
    return invalidTsukihimeResponse('torrents')
  }
  return invalidTsukihimeResponse('torrents')
}

/**
 * @param {any} row
 * @returns {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem | null}
 */
export function mapTsukihimeTorrent (row) {
  if (!row || typeof row !== 'object') return null
  const btih = String(row.btih || row.info_hash || row.hash || '').trim().toLowerCase()
  const title = String(row.name || row.title || '').trim()
  if (!title && !btih) return null
  const group = row.group?.name || row.release_group || ''
  const nzbUrl = row.nzb_url ? String(row.nzb_url) : undefined
  const nyaaUrl = tsukihimeNyaaViewUrl(row)
  return {
    title: title || btih,
    link: btih ? `magnet:?xt=urn:btih:${btih}` : String(row.link || ''),
    guid: String(row.id || row.nyaa_id || btih || title),
    pubDate: String(row.created_at || row.date || ''),
    seeders: measuredSeederCount(row.seeders),
    trusted: !!(row.is_trusted || row.trusted),
    remake: !!(row.is_remake || row.remake),
    infoHash: btih,
    size: row.totalsize != null ? String(row.totalsize) : String(row.size || ''),
    kind: 'torrent',
    nzbUrl,
    ...(nyaaUrl ? { nyaaUrl } : {}),
    host: 'tsukihime',
    releaseGroup: String(group)
  }
}

/**
 * The Nyaa (or sukebei) listing a TsukiHime row mirrors, when the row names one.
 *
 * TsukiHime answers with a magnet, and a magnet's metadata has to come from peers — for an
 * old, thinly seeded release that wait is where inspection times out. Most rows also carry
 * `nyaa_id` (or `sukebei_id`), and that listing's `/download/<id>.torrent` serves the same
 * metadata over HTTP. The view URL is what the metadata path already turns into that
 * download (`directTorrentMetadataUrls`), and it is never trusted blindly: the bytes are
 * parsed and must carry this row's info hash before anything is staged.
 *
 * @param {any} row
 * @returns {string}
 */
function tsukihimeNyaaViewUrl (row) {
  const id = (/** @type {unknown} */ value) => {
    const n = Number(value)
    return Number.isSafeInteger(n) && n > 0 ? n : null
  }
  const nyaa = id(row?.nyaa_id)
  if (nyaa) return `https://nyaa.si/view/${nyaa}`
  const sukebei = id(row?.sukebei_id)
  if (sukebei) return `https://sukebei.nyaa.si/view/${sukebei}`
  return ''
}

/**
 * Expand torrent rows into torrent + optional nzb candidates.
 * @param {any[]} rows
 */
export function expandTsukihimeRows (rows) {
  /** @type {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]} */
  const out = []
  for (const row of rows || []) {
    const it = mapTsukihimeTorrent(row)
    if (!it) continue
    out.push(it)
    // Only emit NZB when we have a real NZB URL (has_nzb alone is not enough)
    if (it.nzbUrl) {
      // The Nyaa listing names the torrent, not the NZB — it does not come along.
      // It is a post of the same files, so the listing rides along for AutoGrab's deletion
      // check (`sourceNyaaUrl`), never as the NZB's own identity or metadata URL.
      const nzb = { ...it }
      delete nzb.nyaaUrl
      const source = nyaaIdentity(it)
      if (source) nzb.sourceNyaaUrl = source.viewUrl
      out.push({
        ...nzb,
        kind: 'nzb',
        link: it.nzbUrl,
        guid: `nzb:${it.guid}`,
        host: 'tsukihime'
      })
    }
  }
  return out
}
