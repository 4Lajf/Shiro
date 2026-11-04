import { cache, caches } from '@/modules/cache.js'
import { codes, getRandomInt, sleep, isValidNumber } from '@/modules/util.js'
import { printError, status, isOffline } from '@/modules/networking.js'
import Bottleneck from 'bottleneck'
import Debug from 'debug'
const debug = Debug('ui:episodes')

/*
 * Episode ranges, and MyAnimeList's show record (its trailer, for a preview card AniList gave none) from api.jikan.moe.
 * Episode titles, filler and recap marks are precomputed on the index server: the app never asks a source per episode
 * (owner 2026-11-04: "all pre-computed so all of the clients wont send hunderds of requests").
 */
class Episodes {
    limiter = new Bottleneck({
        reservoir: 60,
        reservoirRefreshAmount: 60,
        reservoirRefreshInterval: 60 * 1000,
        maxConcurrent: 3,
        minTime: 333
    })

    rateLimitPromise = null
    concurrentRequests = new Map()

    constructor() {
        this.limiter.on('failed', async (error) => {
            let info = (await error.json()) || error
            if (await isOffline(info)) throw new Error('Failed making episode request, network is offline... not retrying.')
            if (info.status === 500) return 1

            const time = ((error.headers.get('retry-after') || 2) + 1) * 1000
            if (!this.rateLimitPromise) this.rateLimitPromise = sleep(time).then(() => { this.rateLimitPromise = null })
            return time
        })
    }

    async getMedia(idMal) {
        if (!idMal) return []
        return this.requestAnime(idMal)
    }

    handleArray(episodes, fileName) {
        const episodeArray  = (Array.isArray(episodes) && episodes?.length && episodes)
        const fileMatch = !episodeArray && fileName?.match(/(?<!Part\s)(?<!Cour\s)\b(\d+)\s*[-~]\s*(\d+)\b/i)?.slice(1)?.map(n => +n.trim())?.filter(n => isValidNumber(n))
        const episodeParts = episodeArray || (typeof episodes === 'string' && episodes.match(/^\d+\s*~\s*\d+$/) && episodes.split(/~\s*/)?.map(n => +n.trim())?.filter(n => isValidNumber(n))) || (fileMatch?.length && fileMatch)
        if (episodeParts?.length && ((Number(episodeParts[0]) || episodeParts[0]) < (Number(episodeParts[1]) || episodeParts[1]))) return { first: (Number(episodeParts[0]) || episodeParts[0]), last: (Number(episodeParts[1]) || episodeParts[1]) }
        return null
    }

    async requestAnime(id) {
        const key = `${id}:1:true`
        const cachedEntry = cache.cachedEntry(caches.QUERY_EPISODES, key, status.value === 'offline')
        if (cachedEntry) return cachedEntry
        else if (status.value === 'offline') return
        if (this.concurrentRequests.has(key)) return this.concurrentRequests.get(key)
        const requestPromise = this.limiter.wrap(async () => {
            await this.rateLimitPromise
            debug(`Fetching MyAnimeList record for ${id}`)
            let res = {}
            try {
                res = await fetch(`https://api.jikan.moe/v4/anime/${id}`)
            } catch (e) {
                if (!res || res.status !== 404) throw e
            }
            if (!res.ok && (res.status === 429 || res.status === 500)) {
                throw res
            }
            let json = null
            try {
                json = await res.json()
            } catch (error) {
                if (res.ok) this.checkError(error)
            }
            if (!res.ok) {
                if (json) {
                    for (const error of json?.errors || []) {
                        this.checkError(error, true)
                    }
                } else {
                    this.checkError(res)
                }
            }
            return cache.cacheEntry(caches.QUERY_EPISODES, key, {}, json, Date.now() + getRandomInt(1, 3) * 24 * 60 * 60 * 1000)
        })().catch((error) => {
            if (status.value === 'offline') {
                debug(`Network offline, returning cached record if available`, error)
                const cachedEntry = cache.cachedEntry(caches.QUERY_EPISODES, key, true)
                if (cachedEntry) return cachedEntry
            } else throw new Error(error)
        }).finally(() => {
            this.concurrentRequests.delete(key)
        })
        this.concurrentRequests.set(key, requestPromise)
        return requestPromise
    }

    checkError(error, silent) {
        if (!error || error.status === 404 || error.status === 521) {  // api is likely down, we don't need to spam the user with toasts.
            debug(`Error (API Down): ${error.status || 429} - ${error.message || codes[error.status || 429]}`)
            return
        }
        if (!silent) printError('MyAnimeList Fetching Failed', `Failed to fetch the MyAnimeList record!`, error)
    }
}

export const episodesList = new Episodes()
