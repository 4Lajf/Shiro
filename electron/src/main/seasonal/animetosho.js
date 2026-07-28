/**
 * AnimeTosho.xyz JSON API (AniDB eid path).
 */
import Debug from 'debug'
import { fetchText, createTtlCache } from './http.js'

const debug = Debug('ui:seasonal:animetosho')
const cache = createTtlCache(5 * 60 * 1000)

/**
 * @param {any} row
 * @returns {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem | null}
 */
export function mapAnimetoshoRow (row) {
  if (!row || typeof row !== 'object') return null
  const infoHash = String(row.info_hash || row.torrent_hash || '').trim().toLowerCase()
  const magnet = String(row.magnet || row.magnet_uri || '')
  const title = String(row.title || row.torrent_name || row.name || '').trim()
  if (!title && !infoHash) return null
  const nzbUrl = row.nzb_url || row.nzb || null
  const link = magnet || (infoHash ? `magnet:?xt=urn:btih:${infoHash}` : String(row.link || ''))
  return {
    title: title || infoHash,
    link,
    guid: String(row.id || infoHash || link),
    pubDate: String(row.timestamp || row.date || ''),
    seeders: Number(row.seeders || row.seeders_count || 0) || 0,
    trusted: true,
    remake: false,
    infoHash,
    size: row.size_bytes != null ? String(row.size_bytes) : String(row.total_size || ''),
    kind: 'torrent',
    nzbUrl: nzbUrl ? String(nzbUrl) : undefined,
    host: 'animetosho',
    releaseGroup: String(row.release_group || row.group || '')
  }
}

/**
 * @param {number} eid
 * @returns {Promise<import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]>}
 */
export async function searchAnimetoshoByEid (eid) {
  const id = Number(eid)
  if (!Number.isFinite(id) || id <= 0) return []
  const cacheKey = `eid|${id}`
  const cached = cache.get(cacheKey)
  if (cached) return cached

  const url = `https://feed.animetosho.xyz/json/v1/episodes/${id}`
  debug(`fetch ${url}`)
  try {
    const text = await fetchText(url)
    const data = JSON.parse(text)
    const rows = Array.isArray(data) ? data : (data?.torrents || data?.results || data?.data || [])
    const items = rows.map(mapAnimetoshoRow).filter(Boolean)
    // Also emit NZB peers when nzb_url present
    /** @type {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]} */
    const out = []
    for (const it of items) {
      out.push(it)
      if (it.nzbUrl) {
        out.push({
          ...it,
          kind: 'nzb',
          link: it.nzbUrl,
          guid: `nzb:${it.guid}`,
          host: 'animetosho'
        })
      }
    }
    cache.set(cacheKey, out)
    return out
  } catch (e) {
    debug('eid search failed', e?.message || e)
    return []
  }
}

/**
 * Title fallback when no eid.
 * @param {{ title: string, episode?: number, resolution?: string }} q
 */
export async function searchAnimetoshoByTitle (q) {
  const title = String(q?.title || '').trim()
  if (!title) return []
  const ep = q.episode != null ? Number(q.episode) : ''
  const res = q.resolution || ''
  const cacheKey = `title|${title}|${ep}|${res}`
  const cached = cache.get(cacheKey)
  if (cached) return cached
  const params = new URLSearchParams({ title })
  if (ep) params.set('episode', String(ep))
  if (res) params.set('resolution', String(res))
  const url = `https://feed.animetosho.xyz/json/v1/shiru?${params}`
  try {
    const text = await fetchText(url)
    const data = JSON.parse(text)
    const rows = Array.isArray(data) ? data : (data?.torrents || data?.results || [])
    const items = rows.map(mapAnimetoshoRow).filter(Boolean)
    cache.set(cacheKey, items)
    return items
  } catch (e) {
    debug('title search failed', e?.message || e)
    return []
  }
}
