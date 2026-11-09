/**
 * MyAnimeList's own episode page, the first source (`malEpisodePage.js` `malPageThenJikan`): one call from `episodes.js`
 * `requestEpisodes`, which otherwise keeps upstream's shape. The page is read by the Electron main process (`COMMON.malEpisodes`, as the
 * trailers are; the renderer has no CORS for myanimelist.net) and lands in the same cache entry Jikan's would have (1-3 days). One read
 * a second at most, a human's pace (MyAnimeList's terms 4(E)), and none for an hour after MyAnimeList refuses one
 * (`heldWhileBlocked`). Without Electron only Jikan is asked.
 */
import Bottleneck from 'bottleneck'
import { cache, caches } from '@/modules/cache.js'
import { COMMON } from '@/modules/bridge.js'
import { getRandomInt } from '@/modules/util.js'
import { malPageThenJikan, heldWhileBlocked } from '@/modules/anime/malEpisodePage.js'

const DAY = 24 * 60 * 60 * 1000
const limiter = new Bottleneck({ maxConcurrent: 1, minTime: 1000 })
const readPage = heldWhileBlocked((id, page) => Promise.resolve(COMMON.malEpisodes?.(id, page)), (job) => limiter.schedule(job))

/**
 * @param {{ id: number, page: number, root?: boolean }} key the `episodes.js` request (`root`: the show record, only on Jikan)
 * @param {() => Promise<any>} jikan makes the Jikan request
 */
export function malPageFirst (key, jikan) {
  return malPageThenJikan(key, jikan, {
    direct: window.common?.malEpisodes ? readPage : null,
    save: (json) => cache.cacheEntry(caches.QUERY_EPISODES, `${key.id}:${key.page}:${key.root}`, {}, json, Date.now() + getRandomInt(1, 3) * DAY)
  })
}
