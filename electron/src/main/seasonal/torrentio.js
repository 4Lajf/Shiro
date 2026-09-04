/**
 * Torrentio (Stremio addon) — addressed by Kitsu id, never by title.
 *
 * The only source here that is both broad and id-addressed: ani.zip already carries the
 * Kitsu id, so there is no query to build, nothing to flood, and no 75-row feed cap. It
 * aggregates trackers Nyaa alone does not reach — NEW GAME! returns 11 streams where
 * AnimeTosho's episode index returns none, and it is the only source that finds
 * Seimei no Kagaku at all (as its Italian and French releases).
 */
import Debug from 'debug'
import { fetchText, createTtlCache } from './http.js'
import { mapTorrentioStream, torrentioStreams, torrentioUrl } from './torrentioParse.js'

const debug = Debug('ui:seasonal:torrentio')
const cache = createTtlCache(5 * 60 * 1000)

export { mapTorrentioStream, torrentioUrl } from './torrentioParse.js'

/**
 * @param {{ kitsuId?: number|string, imdbId?: string, episode?: number, mappedEpisode?: number, season?: number, movie?: boolean }} opts
 * @returns {Promise<import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]>}
 */
export async function searchTorrentio (opts = {}) {
  const url = torrentioUrl(opts)
  if (!url) return []
  const cached = cache.get(url)
  if (cached) return cached
  try {
    const json = JSON.parse(await fetchText(url))
    const out = torrentioStreams(json).map(mapTorrentioStream).filter(Boolean)
    cache.set(url, out)
    return out
  } catch (e) {
    debug('torrentio failed', e?.message || e)
    throw e
  }
}
