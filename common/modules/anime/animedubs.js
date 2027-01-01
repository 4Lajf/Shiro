/* eslint-disable indent -- this file keeps upstream's 4-space indentation; a changed line in its class reads wrong at 2 */
import { getRandomInt, matchPhrase } from '@/modules/util.js'
import { printError,  status } from '@/modules/networking.js'
import { cache, caches } from '@/modules/cache.js'
import { writable } from 'simple-store-svelte'
import Debug from 'debug'
const debug = Debug('ui:animedubs')

/**
 * Dub information is returned as MyAnimeList ids.
 */
class MALDubs {
    /** @type {import('simple-store-svelte').Writable<ReturnType<MALDubs['getDubs']>>} */
     dubLists = writable(Promise.resolve([]))

    constructor() {
        // A first load that fails with nothing stored (a new profile offline, or the app deciding it is offline while it loads) is no
        // dub information, not an error nobody catches: "AbortedOffline: client is offline" reached the window uncaught (smoke, 2026-11-10).
        this.dubLists.value = this.getMALDubs().catch((error) => {
            debug('Failed to load the dubbed anime list at start, trying again in a few minutes:', error?.message || error)
            return []
        })
        // update dubLists every hour, and every 5 minutes while there is none
        let updatedAt = Date.now()
        setInterval(async () => {
            if (Date.now() - updatedAt < 1000 * 60 * 60 && await this.#hasList()) return
            updatedAt = Date.now()
            await this.#update()
        }, 1000 * 60 * 5).unref?.()
        // Back online: a start without a connection left every show without its dub for up to an hour.
        let wasOffline = status.value === 'offline'
        status.subscribe(async (value) => {
            const isBack = wasOffline && value !== 'offline'
            wasOffline = value === 'offline'
            if (isBack && !await this.#hasList()) await this.#update()
        })
    }

    async #hasList() {
        return Array.isArray((await Promise.resolve(this.dubLists.value).catch(() => null))?.dubbed)
    }

    async #update() {
        try {
            const updatedLists = await this.getMALDubs()
            if (Array.isArray(updatedLists?.dubbed)) this.dubLists.value = Promise.resolve(updatedLists)
        } catch (error) {
            debug('Failed to update dubbed anime list, this is likely a temporary connection issue:', error?.message || error)
        }
    }

    async isDubMedia(media) {
        if ((await this.dubLists.value)?.dubbed) {
            if (media?.idMal) {
                return (await this.dubLists.value).dubbed.includes(media.idMal) || (await this.dubLists.value).incomplete.includes(media.idMal)
            } else if (media?.language || media?.file_name) {
                return matchPhrase(media?.language, 'English', 3) || matchPhrase(media?.file_name, ['Multi Audio', 'Dual Audio', 'English Audio', 'English Dub'], 3) || matchPhrase(media?.file_name, ['Dual', 'Dub'], 1)
            }
        }
    }

    #inFlight = null

    async getMALDubs() {
        debug('Getting MyAnimeList Dubs IDs')
        const freshEntry = await cache.cachedEntry(caches.QUERY_RSS, 'MALDubs', status.value === 'offline')
        if (freshEntry) return freshEntry
        if (this.#inFlight) return this.#inFlight
        const job = (async () => {
            try {
                const cachedEntry = await cache.cachedEntry(caches.QUERY_RSS, 'MALDubs', true)
                let res = {}
                try {
                    res = await fetch(atob('aHR0cHM6Ly9yYXcuZ2l0aHVidXNlcmNvbnRlbnQuY29tL01BTC1EdWJzL01BTC1EdWJzL21haW4vZGF0YS9kdWJJbmZvLmpzb24='), { cache: 'no-cache', signal: AbortSignal.timeout(10_000) })
                } catch (error) {
                    if (!res || res.status !== 404) throw error
                }
                if (!res.ok && (res.status === 429 || res.status === 500 || res.status === 502 || res.status === 503 || res.status === 504)) throw res
                let json = null
                try {
                    json = await res.json()
                } catch (error) {
                    if (res.ok && !cachedEntry) printError('Dub Caching Failed', 'Failed to load dub information!', error)
                }
                if (!res.ok) {
                    if (json) {
                        for (const error of json?.errors || []) {
                            if (!cachedEntry) printError('Dub Caching Failed', 'Failed to load dub information!', error)
                        }
                    } else if (!cachedEntry) printError('Dub Caching Failed', 'Failed to load dub information!', res)
                } else if (json) return await cache.cacheEntry(caches.QUERY_RSS, 'MALDubs', { mappings: true }, json, Date.now() + getRandomInt(100, 200) * 60 * 1000)
                else throw res
                if (cachedEntry) return cachedEntry
            } catch (error) {
                const cachedEntry = await cache.cachedEntry(caches.QUERY_RSS, 'MALDubs', true)
                if (cachedEntry) {
                    debug(`Failed to request MALDubs RSS, this is likely due to an outage... falling back to cached data.`)
                    return cachedEntry
                }
                else throw error
            } finally {
                this.#inFlight = null
            }
        })()
        this.#inFlight = job
        return job
    }
}

export const malDubs = new MALDubs()