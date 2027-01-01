import { cache, caches } from '@/modules/cache.js'
import { storableAnswer } from '@/modules/notFinal.js'
import { codes, getRandomInt, sleep, isValidNumber } from '@/modules/util.js'
import { printError, status, isOffline } from '@/modules/networking.js'
import Bottleneck from 'bottleneck'
import { malPageFirst } from '@/modules/malEpisodesDirect.js'
import { connectionHold } from '@/modules/connectionHold.js'
import Debug from 'debug'
const debug = Debug('ui:episodes')

// Jikan out of reach: its callers don't each wait on a connection that won't come.
const jikanHold = connectionHold({ holdMs: 10 * 60 * 1000 })

/*
 * MyAnimeList episode information, from MyAnimeList's own page (malEpisodesDirect.js) and, when that has none or without Electron, from
 * api.jikan.moe: filler and recap marks, the episode count, air dates and titles when AniList's and ani.zip's fall short, and the show
 * record (only on Jikan). One page per 100 episodes, cached 1-3 days.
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
        this.limiter.on('failed', async (error, jobInfo) => {
            if (error?.held) return // eslint-disable-line indent
            // A network error is not a Response: reading its body would throw inside the handler.
            const info = (typeof error?.json === 'function' ? await error.json().catch(() => null) : null) || error
            if (await isOffline(info)) throw new Error('Failed making episode request, network is offline... not retrying.')
            // At most three retries per request: without a cap a failing request is retried forever.
            const hasStored = Boolean(jobInfo?.args?.[0]?.hasStored)
            const retryCount = jobInfo?.retryCount ?? 0
            const errStatus = error?.status ?? info?.status
            if (errStatus === 429) {
                const after = Number(error?.headers?.get?.('retry-after'))
                const time = ((Number.isFinite(after) && after > 0 ? Math.min(after, 300) : 2) + 1) * 1000
                if (!this.rateLimitPromise) this.rateLimitPromise = sleep(time).then(() => { this.rateLimitPromise = null })
                if (hasStored || retryCount >= 3) return
                return time
            }
            // When a stored copy exists, fall back immediately instead of stalling behind 6 s of retries.
            if (hasStored || retryCount >= 3) return
            if (errStatus >= 500 && errStatus <= 504) return 1_000 * (retryCount + 1)
            return 2_000 * (retryCount + 1)
        })
    }

    async getEpisodeData(idMal) {
        if (!idMal) return []
        let page = 1
        const res = await this.requestEpisodes(idMal, page)
        if (res && res.pagination?.has_next_page && res.pagination?.last_visible_page) {
            const lastRes = await this.requestEpisodes(idMal, res.pagination.last_visible_page * 100)
            const arr = lastRes?.data?.map(e => ({
                filler: e.filler,
                recap: e.recap,
                episode_id: e.mal_id, // mal_id is the episode_id in the v4 API very stupid
                title: e.title || e.title_romanji || e.title_japanese,
                aired: e.aired,
            }))
            return arr || []
        } else {
            return res?.data?.map(e => ({
                filler: e.filler,
                recap: e.recap,
                episode_id: e.mal_id, // mal_id is the episode_id in the v4 API very stupid
                title: e.title || e.title_romanji || e.title_japanese,
                aired: e.aired,
            })) || []
        }
    }

    async getSingleEpisode(idMal, episode) {
        if (!idMal) return []
        const res = await this.requestEpisodes(idMal, Number(episode || 1) !== 0 ? (episode || 1) : 1)
        const singleEpisode = res?.data?.find(e => (e.mal_id === episode) || (e.mal_id === Number(episode || 1)))
        return singleEpisode ? {
            filler: singleEpisode.filler,
            recap: singleEpisode.recap,
            episode_id: singleEpisode.mal_id, // mal_id is the episode_id in the v4 API very stupid
            title: singleEpisode.title || singleEpisode.title_romanji || singleEpisode.title_japanese,
            aired: singleEpisode.aired
        } : []
    }

    async getMedia(idMal) {
        if (!idMal) return []
        return this.requestEpisodes(idMal, 1, true)
    }

    /**
     * The run of episodes a release holds, or null. A file name's own run counts only where it can be one: `Kaiju No. 8 - 10` and `Season 2 - 05`
     * are a name's number and then the episode, and a run that leaves the known episode out (`2-5 Jigen no Ririsa - 01`) is the name's.
     */
    handleArray(episodes, fileName) {
        const episodeArray  = (Array.isArray(episodes) && episodes?.length && episodes)
        const fileMatch = !episodeArray && fileName?.match(/(?<!Part\s)(?<!Cour\s)\b(?:(\d+)(?:-|\s*~\s*)(\d+)|(0*[1-9]\d*)\s*-\s*(\d+)(?<=\b0\d+\s*-\s*\d+))\b/i)?.slice(1)?.filter(n => n != null)?.map(n => +n.trim())?.filter(n => isValidNumber(n))
        const known = episodes == null || episodes === '' ? NaN : Number(episodes)
        if (fileMatch && (known < fileMatch[0] || known > fileMatch[1])) return null
        const episodeParts = episodeArray || (typeof episodes === 'string' && episodes.match(/^\d+\s*~\s*\d+$/) && episodes.split(/~\s*/)?.map(n => +n.trim())?.filter(n => isValidNumber(n))) || (fileMatch?.length && fileMatch)
        if (episodeParts?.length && ((Number(episodeParts[0]) || episodeParts[0]) < (Number(episodeParts[1]) || episodeParts[1]))) return { first: (Number(episodeParts[0]) || episodeParts[0]), last: (Number(episodeParts[1]) || episodeParts[1]) }
        return null
    }

    async requestEpisodes(id, episode, root) {
        const page = Math.ceil(episode / 100)
        const cachedEntry = cache.cachedEntry(caches.QUERY_EPISODES, `${id}:${page}:${root}`, status.value === 'offline')
        if (cachedEntry) return cachedEntry
        else if (status.value === 'offline') return
        const hasStored = !!cache.peekEntry(caches.QUERY_EPISODES, `${id}:${page}:${root}`)
        if (this.rateLimitPromise && hasStored) return cache.cachedEntry(caches.QUERY_EPISODES, `${id}:${page}:${root}`, true)
        if (this.concurrentRequests.has(`${id}:${page}:${root}`)) return this.concurrentRequests.get(`${id}:${page}:${root}`)
        const requestPromise = malPageFirst({ id, page, root }, () => this.limiter.wrap(async (_meta) => { // eslint-disable-line indent
            if (this.rateLimitPromise && _meta?.hasStored) throw Object.assign(new Error('Episode API is holding back; using stored answer'), { held: true })
            await this.rateLimitPromise
            debug(`Fetching Episode ${episode} for ${id} with Page ${page}`)
            let res = {}
            try {
                res = await jikanHold(() => fetch(`https://api.tenrai.org/v4/anime/${id}${!root ? `/episodes?page=${page}` : ``}`, { signal: AbortSignal.timeout(25_000) })) // eslint-disable-line indent, quotes
                // res = await fetch(jikan ? `https://api.jikan.moe/v4/anime/${id}${!root ? `/episodes?page=${page}` : ``}` : `https://kitsu.app/api/edge/anime/${id}/episodes`)
            } catch (e) {
                if (!res || res.status !== 404) throw e
            }
            if (!res.ok && (res.status === 429 || (res.status >= 500 && res.status <= 504))) {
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
            // Only a page (or the site's own "not known") is stored as the show's episode page: an error was kept 1 to 3 days (notFinal.js).
            if (!storableAnswer(res, json, { needs: (page) => page.data != null })) return cache.cachedEntry(caches.QUERY_EPISODES, `${id}:${page}:${root}`, true) || json
            return cache.cacheEntry(caches.QUERY_EPISODES, `${id}:${page}:${root}`, {}, json, Date.now() + getRandomInt(1, 3) * 24 * 60 * 60 * 1000)
        })({ hasStored }).catch((error) => {
            const cachedEntry = cache.cachedEntry(caches.QUERY_EPISODES, `${id}:${page}:${root}`, true)
            if (cachedEntry) {
                debug(`Failed to request episode data, returning cached episode data if available`, error)
                return cachedEntry
            }
            throw new Error(error)
        })).finally(() => { // eslint-disable-line indent
            this.concurrentRequests.delete(`${id}:${page}:${root}`)
        }) // eslint-disable-line indent
        this.concurrentRequests.set(`${id}:${page}:${root}`, requestPromise)
        return requestPromise
    }

    checkError(error, silent) {
        if (!error || error.status === 404 || error.status === 521) {  // api is likely down, we don't need to spam the user with toasts.
            debug(`Error (API Down): ${error.status || 429} - ${error.message || codes[error.status || 429]}`)
            return
        }
        if (!silent) printError('Episode Fetching Failed', `Failed to fetch tenrai anime episodes!`, error)
    }
}

export const episodesList = new Episodes()

/** How long a surface waits for MyAnimeList's episode row: a slow or missing page costs the filler mark, never the list or the player. */
export const MAL_WAIT_MS = 3000

/**
 * MyAnimeList's row for an episode (`{ filler, recap, episode_id, title, aired }`), or null on an outage, a miss or after `waitMs`
 * (the request goes on and lands in the cache).
 * @param {number} idMal
 * @param {number} episode
 */
export function malEpisode (idMal, episode, waitMs = MAL_WAIT_MS) {
  return Promise.race([
    Promise.resolve(episodesList.getSingleEpisode(idMal, episode)).then((row) => (row && !Array.isArray(row) ? row : null)).catch(() => null),
    new Promise((resolve) => setTimeout(() => resolve(null), waitMs))
  ])
}