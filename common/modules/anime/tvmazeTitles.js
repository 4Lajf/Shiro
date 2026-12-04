/**
 * TVmaze's episode titles for a show, fetched by the app itself and cached (`tvmazeEpisodes.js`): `{ [ani.zip key]: title }`.
 * Two requests the first time a show is opened (the show lookup, its episode list), one on a refresh (the show id is kept); airing
 * shows refresh after 12 hours, the rest after 7 days. `episodeTitle({ tvmaze: titles[row.episode], ... })` reads them.
 */
import Bottleneck from 'bottleneck'
import { cache, caches } from '@/modules/cache.js'
import { status } from '@/modules/networking.js'
import { fetchTvmazeTitles } from '@/modules/anime/tvmazeEpisodes.js'
import Debug from 'debug'
const debug = Debug('ui:tvmaze')

export { TVMAZE_CREDIT } from '@/modules/anime/tvmazeEpisodes.js'

// TVmaze allows 20 calls per 10 s per address.
const limiter = new Bottleneck({ maxConcurrent: 2, minTime: 500 })
const limitedFetch = (url) => limiter.schedule(() => fetch(url, { signal: AbortSignal.timeout(10_000) }))

const HOUR = 60 * 60 * 1000
const IN_HAND_MAX = 200
const key = (anilistId) => `tvmaze:${anilistId}`
/** Titles in hand, by AniList id: cards read these without a request or a cache copy. */
const inHand = new Map()
const pending = new Map()
function setInHand (anilistId, titles) {
  inHand.delete(anilistId)
  inHand.set(anilistId, titles)
  if (inHand.size > IN_HAND_MAX) inHand.delete(inHand.keys().next().value)
}

/** The titles in hand now, without a request: what cards read, so a page of cards never asks one show per card. */
export function tvmazeEpisodeTitles (anilistId) {
  if (!anilistId) return null
  if (inHand.has(anilistId)) return inHand.get(anilistId)
  const titles = cache.peekEntry(caches.QUERY_EPISODES, key(anilistId))?.titles || null
  if (titles) setInHand(anilistId, titles)
  return titles
}

/** How long a surface waits for TVmaze: a slow or down TVmaze costs its titles, never the list. */
export const TVMAZE_WAIT_MS = 1500

/**
 * The show's TVmaze titles, fetching them when the cache has none fresh. Never rejects; waits at most `waitMs` (the fetch goes on
 * and lands in the cache, so the next surface has the titles without a request).
 * @param {number} anilistId
 * @param {any} anizip the show's ani.zip `/mappings` response (its TVDB / IMDb ids and TVDB slots)
 */
export async function loadTvmazeEpisodeTitles (anilistId, anizip, { waitMs = TVMAZE_WAIT_MS } = {}) {
  if (!anilistId || !anizip?.episodes) return tvmazeEpisodeTitles(anilistId)
  // cachedEntry answers with a Promise (or null on a miss): awaited, so a miss is a miss and a hit carries its titles.
  const fresh = await cache.cachedEntry(caches.QUERY_EPISODES, key(anilistId), status.value === 'offline')
  if (fresh) {
    setInHand(anilistId, fresh.titles || {})
    return fresh.titles || {}
  }
  if (status.value === 'offline') return tvmazeEpisodeTitles(anilistId)
  if (!pending.has(anilistId)) {
    const stale = cache.peekEntry(caches.QUERY_EPISODES, key(anilistId))
    const airing = cache.getMedia?.(anilistId)?.status === 'RELEASING'
    const fetchWithFallback = async () => {
      try {
        return await fetchTvmazeTitles({ fetch: limitedFetch, anizip, show: stale?.show || null })
      } catch (err) {
        // If a stored TVmaze show id started returning 404, drop it and re-look-up the show once.
        if (stale?.show && /HTTP 404/.test(String(err?.message || ''))) {
          return await fetchTvmazeTitles({ fetch: limitedFetch, anizip, show: null })
        }
        throw err
      }
    }
    const read = fetchWithFallback()
      .then(async (doc) => {
        const ttl = !doc.show ? 6 * HOUR : (airing ? 12 : 7 * 24) * HOUR
        await cache.cacheEntry(caches.QUERY_EPISODES, key(anilistId), { mappings: true }, doc, Date.now() + ttl)
        setInHand(anilistId, doc.titles)
        return doc.titles
      })
      .catch((error) => {
        debug(`TVmaze titles for ${anilistId} failed`, error)
        return stale?.titles || null
      })
      .finally(() => pending.delete(anilistId))
    pending.set(anilistId, read)
  }
  return Promise.race([pending.get(anilistId), new Promise((resolve) => setTimeout(() => resolve(tvmazeEpisodeTitles(anilistId)), waitMs))])
}
