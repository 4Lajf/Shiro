/**
 * MyAnimeList's own episode page when Jikan fails or is late (`malEpisodePage.js` `withMalDirectFallback`): one call from
 * `episodes.js` `requestEpisodes`, which otherwise keeps upstream's shape. The page is read by the Electron main process
 * (`COMMON.malEpisodes`, as the trailers are; the renderer has no CORS for myanimelist.net) and lands in the same cache entry
 * Jikan's would have (1-3 days). One read a second at most, a human's pace (MyAnimeList's terms 4(E)). Without Electron there is no
 * fallback.
 */
import Bottleneck from 'bottleneck'
import { cache, caches } from '@/modules/cache.js'
import { COMMON } from '@/modules/bridge.js'
import { getRandomInt } from '@/modules/util.js'
import { withMalDirectFallback } from '@/modules/anime/malEpisodePage.js'

const DAY = 24 * 60 * 60 * 1000
const limiter = new Bottleneck({ maxConcurrent: 1, minTime: 1000 })

/**
 * @param {{ id: number, page: number, root?: boolean }} key the `episodes.js` request (`root`: the show record, no fallback)
 * @param {Promise<any>} jikan the Jikan request
 */
export function malDirectFallback (key, jikan) {
  return withMalDirectFallback(key, jikan, {
    direct: (id, page) => limiter.schedule(() => Promise.resolve(COMMON.malEpisodes?.(id, page))),
    save: (json) => cache.cacheEntry(caches.QUERY_EPISODES, `${key.id}:${key.page}:${key.root}`, {}, json, Date.now() + getRandomInt(1, 3) * DAY)
  })
}
