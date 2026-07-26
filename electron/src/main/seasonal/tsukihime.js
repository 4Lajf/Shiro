/**
 * TsukiHime mirror API (Nyaa/Sukebei/NekoBT index).
 * @see https://api.tsukihime.org/v1/docs
 */
import Debug from 'debug'
import { fetchText, createTtlCache } from './http.js'

const debug = Debug('ui:seasonal:tsukihime')
const cache = createTtlCache(5 * 60 * 1000)
const BASE = 'https://api.tsukihime.org'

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
  return {
    title: title || btih,
    link: btih ? `magnet:?xt=urn:btih:${btih}` : String(row.link || ''),
    guid: String(row.id || row.nyaa_id || btih || title),
    pubDate: String(row.created_at || row.date || ''),
    seeders: Number(row.seeders || 0) || 0,
    trusted: !!(row.is_trusted || row.trusted),
    remake: !!(row.is_remake || row.remake),
    infoHash: btih,
    size: row.totalsize != null ? String(row.totalsize) : String(row.size || ''),
    kind: 'torrent',
    nzbUrl,
    host: 'tsukihime',
    releaseGroup: String(group)
  }
}

/**
 * Expand torrent rows into torrent + optional nzb candidates.
 * @param {any[]} rows
 */
function expandRows (rows) {
  /** @type {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]} */
  const out = []
  for (const row of rows) {
    const it = mapTsukihimeTorrent(row)
    if (!it) continue
    out.push(it)
    // Only emit NZB when we have a real NZB URL (has_nzb alone is not enough)
    if (it.nzbUrl) {
      out.push({
        ...it,
        kind: 'nzb',
        link: it.nzbUrl,
        guid: `nzb:${it.guid}`,
        host: 'tsukihime'
      })
    }
  }
  return out
}

/**
 * @param {number} alId
 * @param {number} episode
 * @param {{ adult?: boolean }} [opts]
 */
export async function searchTsukihimeByAnilist (alId, episode, opts = {}) {
  const id = Number(alId)
  const ep = Number(episode)
  if (!Number.isFinite(id) || !Number.isFinite(ep)) return []
  const cacheKey = `al|${id}|${ep}|${opts.adult ? 1 : 0}`
  const cached = cache.get(cacheKey)
  if (cached) return cached

  try {
    const animeUrl = `${BASE}/v1/animes/anilist/${id}`
    const animeText = await fetchText(animeUrl)
    const anime = JSON.parse(animeText)
    const internalId = anime?.id || anime?.data?.id
    if (!internalId) {
      cache.set(cacheKey, [])
      return []
    }
    let epUrl = `${BASE}/v1/animes/${internalId}/episodes/${ep}`
    if (opts.adult) epUrl += (epUrl.includes('?') ? '&' : '?') + 'is_adult=1'
    const epText = await fetchText(epUrl)
    const data = JSON.parse(epText)
    const torrents = data?.torrents || data?.data?.torrents || (Array.isArray(data) ? data : [])
    const items = expandRows(Array.isArray(torrents) ? torrents : [])
    cache.set(cacheKey, items)
    return items
  } catch (e) {
    debug('anilist search failed', e?.message || e)
    return []
  }
}

/**
 * @param {number} aid
 * @param {number} episode
 * @param {{ adult?: boolean }} [opts]
 */
export async function searchTsukihimeByAnidb (aid, episode, opts = {}) {
  const id = Number(aid)
  const ep = Number(episode)
  if (!Number.isFinite(id) || !Number.isFinite(ep)) return []
  const cacheKey = `aid|${id}|${ep}|${opts.adult ? 1 : 0}`
  const cached = cache.get(cacheKey)
  if (cached) return cached
  try {
    const animeUrl = `${BASE}/v1/animes/anidb/${id}`
    const animeText = await fetchText(animeUrl)
    const anime = JSON.parse(animeText)
    const internalId = anime?.id || anime?.data?.id
    if (!internalId) {
      cache.set(cacheKey, [])
      return []
    }
    let epUrl = `${BASE}/v1/animes/${internalId}/episodes/${ep}`
    if (opts.adult) epUrl += (epUrl.includes('?') ? '&' : '?') + 'is_adult=1'
    const epText = await fetchText(epUrl)
    const data = JSON.parse(epText)
    const torrents = data?.torrents || data?.data?.torrents || (Array.isArray(data) ? data : [])
    const items = expandRows(Array.isArray(torrents) ? torrents : [])
    cache.set(cacheKey, items)
    return items
  } catch (e) {
    debug('anidb search failed', e?.message || e)
    return []
  }
}

/**
 * @param {string} q
 * @param {{ adult?: boolean }} [opts]
 */
export async function searchTsukihimeTorrents (q, opts = {}) {
  const query = String(q || '').trim()
  if (!query) return []
  const cacheKey = `q|${query}|${opts.adult ? 1 : 0}`
  const cached = cache.get(cacheKey)
  if (cached) return cached
  try {
    const params = new URLSearchParams({ q: query })
    if (opts.adult) params.set('is_adult', '1')
    const url = `${BASE}/v1/search/torrents?${params}`
    const text = await fetchText(url)
    const data = JSON.parse(text)
    const rows = data?.torrents || data?.results || data?.data || (Array.isArray(data) ? data : [])
    const items = expandRows(Array.isArray(rows) ? rows : [])
    cache.set(cacheKey, items)
    return items
  } catch (e) {
    debug('torrent search failed', e?.message || e)
    return []
  }
}
