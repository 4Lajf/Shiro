import lavenshtein from 'js-levenshtein'
import { aniListTook } from '@/modules/providers/lib/refusedUpdates.js'
import { tellDroppedUpdate } from '@/modules/providers/lib/refusedUpdateNotice.js'
import { siteIsFailing } from '@/modules/providers/listSyncRules.js'
import { aniListNoAnswer } from '@/modules/notFinal.js'
import { writable } from 'simple-store-svelte'
import Bottleneck from 'bottleneck'

import { alToken, settings, profiles, validateToken, confirmRefusal } from '@/modules/settings.js'
import { isHiddenByAdult } from '@/modules/anime/adultContent.js'
import { malDubs } from '@/modules/anime/animedubs.js'
import { isSubbedProgress, getMediaMaxEp } from '@/modules/anime/anime.js'
import { filterChinesePageResponse } from '@/modules/anime/chineseFilter.js'
import { getRandomInt, sleep, debounce, uniqueStore, normalizeASCII } from '@/modules/util.js'
import { printError, status } from '@/modules/networking.js'
import { cache, caches, mediaCache } from '@/modules/cache.js'
import { MutationQueue } from '@/modules/providers/lib/mutationqueue.js'
import { createWriteLine } from '@/modules/providers/lib/writeLine.js'
import { alreadyHolds, afterNoAnswer } from '@/modules/providers/lib/changes.js'
import { malClient } from '@/modules/providers/myanimelist/myanimelist.js'
import { queueNotification } from '@/modules/notification/manager.js'
import { newestNotice } from '@/modules/notification/told.js'
import Helper from '@/modules/providers/helper.js'
import { queryObjects, mediaTitle, altMediaTitle } from './mediaQuery.js'
import { retryWait } from './retryWait.js'
import { signInDropped } from '@/modules/providers/signInVerdict.js'
import { withTicked } from '@/modules/providers/listEditor.js'
import { emptyCompoundAnswer } from './compoundAnswer.js'
import { withLatestAirTimes, mediasOf } from './latestAirTimes.js'
import { toast } from 'svelte-sonner'
import Debug from 'debug'
const debug = Debug('ui:anilist')
const trace = Debug('net:anilist')

/** The answer to what an expired sign-in cannot be told. */
const signInAgain = () => ({ data: null, errors: [{ message: 'Your AniList sign-in has expired. Open Profiles and sign in again.', status: 401 }] })

export const seasons = ['WINTER', 'SPRING', 'SUMMER', 'FALL']
/** The season and the year it is now: they move on while the app stays open (`keepSeason`), so they are read when they are needed. */
export let currentSeason
export let currentYear
function keepSeason () {
  const date = new Date()
  currentSeason = seasons[Math.floor((date.getMonth() / 12) * 4) % 4]
  currentYear = date.getFullYear()
}
keepSeason()
setInterval(keepSeason, 60_000).unref?.()

/**
 * @param {import('./al.d.ts').Media & {lavenshtein?: number}} media
 * @param {string} name
 */
export function getDistanceFromTitle(media, name) {
  if (media) {
    const titles = Object.values(media.title).filter(v => v).map(title => lavenshtein(title.toLowerCase(), name.toLowerCase()))
    const synonyms = media.synonyms.filter(v => v).map(title => lavenshtein(title.toLowerCase(), name.toLowerCase()) + 2)
    const distances = [...titles, ...synonyms]
    return { ...media, lavenshtein: distances.reduce((prev, curr) => prev < curr ? prev : curr) }
  }
}

/**
 * Lean media selection for MediaListCollection bulk fetches.
 * Omits heavy fields that explode payload size on large lists (descriptions, full episode
 * streams, score histograms, dense airing histories). Schedule views hydrate airing nodes
 * on demand for releasing titles when needed.
 * `synonyms` stays: AutoGrab's alias-ownership ledger (`listAliasOwnershipIndex`) is built
 * from these list entries, and the benchmark's ledger reads every entry's synonyms too.
 */
const queryListObjects = /* js */`
id,
idMal,
title {
  romaji,
  english,
  native,
  userPreferred
},
synonyms,
endDate {
  year,
  month,
  day
},
startDate {
  year,
  month,
  day
},
season,
seasonYear,
format,
status,
episodes,
duration,
genres,
isFavourite,
coverImage {
  extraLarge,
  medium,
  color
},
isAdult,
bannerImage,
nextAiringEpisode {
  timeUntilAiring,
  airingAt,
  episode
},
mediaListEntry {
  id,
  progress,
  repeat,
  status,
  notes,
  private,
  customLists(asArray: true),
  score(format: POINT_10),
  scoreRaw: score(format: POINT_100),
  updatedAt,
  startedAt {
    year,
    month,
    day
  },
  completedAt {
    year,
    month,
    day
  }
},
airingSchedule(page: 1, perPage: 50) {
  pageInfo { hasNextPage },
  nodes {
    episode,
    airingAt
  }
},
relations {
  edges {
    relationType(version:2),
    node {
      id,
      type,
      format,
      genres,
      isAdult,
      seasonYear,
      startDate { year, month, day },
      episodes,
      title {
        romaji,
        english,
        native,
        userPreferred
      },
      synonyms
    }
  }
}`

const queryComplexObjects = /* js */`
studios(sort: NAME, isMain: true) {
  nodes {
    name
  }
},
recommendations {
  edges {
    node {
      rating,
      mediaRecommendation {
        id,
        genres,
        isAdult,
      }
    }
  }
}`

class AnilistClient {
  limiter = new Bottleneck({
    reservoir: 90,
    reservoirRefreshAmount: 90,
    reservoirRefreshInterval: 60 * 1_000,
    maxConcurrent: 4,
    minTime: 200
  })

  rateLimitPromise = null

  #listPromise = Promise.resolve()

  /** In-flight getUserLists promises keyed by cache key — prevents duplicate full-list fetches. */
  #userListsInflight = new Map()
  /** In-flight alSearchCompound promises keyed by cache key. */
  #compoundInflight = new Map()
  /** In-flight searchAllIDS promises keyed by cache key. */
  #searchAllIdsInflight = new Map()
  /** Short cooldown (5 min) for media IDs that AniList answered as absent (not final, R125). */
  #missingMediaIds = new Map()

  /** @type {import('simple-store-svelte').Writable<ReturnType<AnilistClient['getUserLists']>>} */
  userLists = writable()

  mutationQueue = new MutationQueue('syncQueueAni')

  userID = alToken

  constructor() {
    debug('Initializing Anilist Client for ID ' + this.userID?.viewer?.data?.Viewer?.id)
    this.limiter.on('failed', async (error, jobInfo) => {
      if (status.value.match(/offline/i)) throw new Error('Failed making request to Anilist, network is offline... not retrying')
      // At most three retries per request (as the ani.zip limiter): a run of failures otherwise retries forever, every 500 after 1 ms,
      // and spends the 90-a-minute allowance on the same failing query. Only AniList's 429 holds every request (retryWait.js).
      const meta = jobInfo?.args?.[1]
      const wait = retryWait(error, jobInfo?.retryCount ?? 0)
      if (wait?.holdAll && !this.rateLimitPromise) {
        this.rateLimitPromise = sleep(wait.ms).then(() => { this.rateLimitPromise = null })
      } else if (!wait && error?.status === 429 && !this.rateLimitPromise) {
        // Even on the final exhausted attempt, record AniList's 429 hold so queued requests pause too.
        const hold = retryWait(error, 0)
        if (hold?.holdAll) this.rateLimitPromise = sleep(hold.ms).then(() => { this.rateLimitPromise = null })
      }
      if (meta?.ownRetry) return // asked again, and said, by who sent it (`#writes`)
      const skipNonIdempotentRetry = Boolean(meta?.noRetry)
      // When a stored answer already exists, return it immediately instead of stalling UI behind 3x61s retries (11.29).
      // Only show the error toast once retries are exhausted (or skipped on non-idempotent ToggleFavourite), never on every attempt.
      if (!wait || meta?.hasStored || skipNonIdempotentRetry) {
        if (!meta?.hasStored) await printError('Search Failed', 'Failed making request to Anilist!\nTry again in a minute.', error)
        return
      }
      return wait.ms
    })

    if (this.userID?.viewer?.data?.Viewer) {
      validateToken(this.userID.token) // Check if token is expired on startup.
      // Serve cache immediately when possible, then refresh once after that settles (avoids dual full-list fetches on cold start).
      this.userLists.value = this.getUserLists({ sort: 'UPDATED_TIME_DESC' }, true).then(initialLists => {
        setTimeout(() => {
          this.getUserLists({ sort: 'UPDATED_TIME_DESC' }).then(updatedLists => {
            if (!this.#hasListData(updatedLists) || updatedLists?.fromStale) return // keep prior good value instead of poisoning the store or flushing on stale fallback
            this.userLists.value = Promise.resolve(updatedLists) // no need to have userLists await the whole query while we already have previous values (large lists take 15+ seconds)
            this.#flushMutationQueue()
          }).catch(error => debug('Failed to update user lists on init, this is likely a temporary connection issue:', error))
        }, this.#hasListData(initialLists) ? 5_000 : 0).unref?.()
        return initialLists
      })
      this.findNewNotifications().catch((error) => debug('Failed to get new anilist notifications at the scheduled interval, this is likely a temporary connection issue:', JSON.stringify(error)))
      // update userLists every 15 mins
      setInterval(() => {
        this.getUserLists({ sort: 'UPDATED_TIME_DESC' }).then(updatedLists => {
          if (!this.#hasListData(updatedLists) || updatedLists?.fromStale) return
          this.userLists.value = Promise.resolve(updatedLists) // no need to have userLists await the entire query process while we already have previous values, (it's awful to wait 15+ seconds for the query to succeed with large lists)
          this.#flushMutationQueue()
        }).catch(error => debug('Failed to update user lists at the scheduled interval, this is likely a temporary connection issue:', error))
      }, 1_000 * 60 * 15)
      // check notifications every 5 mins
      setInterval(() => this.findNewNotifications().catch((error) => debug('Failed to get new anilist notifications at the scheduled interval, this is likely a temporary connection issue:', JSON.stringify(error))), 1_000 * 60 * 5)
      // update userLists and flush queued offline mutations when back online
      uniqueStore(status).subscribe(value => {
        if (value !== 'online') return
        debug(`Back online${this.mutationQueue.hasPending ? ' with pending mutations' : ''}, refreshing user lists`)
        this.getUserLists({ sort: 'UPDATED_TIME_DESC' }, false, true).then(updatedLists => {
          if (!this.#hasListData(updatedLists) || updatedLists?.fromStale) return
          this.userLists.value = Promise.resolve(updatedLists)
          if (this.mutationQueue.hasPending) this.#flushMutationQueue()
        }).catch(error => debug('Failed to refresh user lists after coming online:', error))
      })
    } else {
      uniqueStore(status).subscribe(value => {
        if (value !== 'online' || !this.mutationQueue.hasPending) return
        debug('Back online with pending mutations, flushing mutation queue...')
        this.#flushMutationQueue()
      })
      // What an earlier session left waiting for linked AniList profiles is sent at the start too, and tried again every 15 mins.
      const flushWaiting = () => { if (!status.value.match(/offline/i) && this.mutationQueue.hasPending) this.#flushMutationQueue() }
      setTimeout(flushWaiting, 0)
      setInterval(flushWaiting, 1_000 * 60 * 15).unref?.()
    }
  }

  numberOfQueries = 0
  /**
   * @param {RequestInit} opts
   * @param {{ hasStored?: boolean, noRetry?: boolean, needsSignIn?: boolean }} [meta] `needsSignIn`: asks or changes what only the signed-in
   *   viewer may, so it is not sent without the sign-in
   * @param {boolean} [again] sent once more after AniList refused the sign-in
   */
  #request = async (opts, meta, again = false) => {
    if (this.rateLimitPromise && meta?.hasStored) throw new Error('AniList is holding back; using stored answer')
    await this.rateLimitPromise
    // Skip using token if its expired, causes fetch to fail for queries that do not need a token.
    if (opts.headers.Authorization && this.userID && this.userID.token === opts.headers.Authorization && this.tokenDropped()) delete opts.headers.Authorization
    const expired = !opts.headers.Authorization && this.tokenDropped()
    if (expired && meta?.needsSignIn) return signInAgain()
    const token = opts.headers.Authorization
    validateToken(token)
    const own = !!token && this.userID?.token === token
    if (token && !own && this.tokenDropped(token)) return signInAgain() // a linked profile's
    if (status.value.match(/offline/i)) throw new Error('AniList API is temporarily disabled or network is offline')
    trace(`[${this.numberOfQueries}] requesting`, JSON.stringify({ ...opts, headers: { ...opts.headers, Authorization: opts.headers.Authorization ? '[redacted]' : undefined } }))
    this.numberOfQueries++
    let res = {}
    try {
      res = await fetch('https://graphql.anilist.co', { ...opts, signal: opts.signal || AbortSignal.timeout(45_000) })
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
      if (res.ok) printError('Search Failed', 'Failed making request to Anilist!\nTry again in a minute.', error)
    }
    if (!res.ok && res.status !== 404) {
      if (json) {
        if (token && !again && json.errors?.some?.(error => error.status === 400 && error.message?.match(/invalid token/i))) {
          // A stray refusal is sent once more. A confirmed one goes on without the sign-in (above), a linked profile's has nothing to go on with.
          const verdict = await confirmRefusal(token)
          if (verdict === 'ok' || (verdict === 'refused' && own)) return this.#request(opts, meta, true)
          if (verdict === 'refused') return signInAgain()
        }
        for (const error of json?.errors || []) {
          printError('Search Failed', 'Failed making request to Anilist!\nTry again in a minute.', error)
        }
      } else {
        printError('Search Failed', 'Failed making request to Anilist!\nTry again in a minute.', res)
      }
    }
    // Without the sign-in AniList says of every show that the viewer has no entry and no favourite: no answer, so the saved ones stay.
    if (expired) for (const media of mediasOf(json)) { delete media.mediaListEntry; delete media.isFavourite }
    // No body that can be read (an error page): an error, so nothing empty is stored in its place (notFinal.js).
    return json || aniListNoAnswer(res)
  }
  /** @type {(options: RequestInit, meta?: { hasStored?: boolean, noRetry?: boolean, needsSignIn?: boolean }) => Promise<any>} */
  handleRequest = this.limiter.wrap((opts, meta) => this.#request(opts, meta))

  /**
   * @param {string} query
   * @param {Record<string, any>} variables
   * @param {{ hasStored?: boolean, noRetry?: boolean, ownRetry?: boolean, needsSignIn?: boolean }} [meta] `ownRetry`: who sends it asks again itself
   */
  alRequest (query, variables, meta) {
    const vars =  {
      variables: {
        page: 1,
        perPage: 50,
        sort: 'TRENDING_DESC',
        ...variables
      }
    }
    if (vars?.variables?.sort === 'OMIT') { delete vars.variables.sort }
    if (vars?.variables?.token) { delete vars.variables.token }

    /** @type {RequestInit} */
    const options = {
      method: 'POST',
      credentials: 'omit',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        query: query.replace(/\s/g, '').replaceAll('&nbsp;', ' '),
        ...vars
      })
    }
    if (variables?.token) options.headers.Authorization = variables.token
    else if (alToken?.token) options.headers.Authorization = alToken.token

    return this.handleRequest(options, meta)
  }

  /** @returns {Promise<import('./al.d.ts').Query<{ Viewer: import('./al.d.ts').Viewer }>>} */
  viewer (variables = {}) {
    debug('Getting viewer')
    const query = /* js */` 
    query {
      Viewer {
        avatar {
          medium,
          large
        },
        name,
        id,
        mediaListOptions {
          scoreFormat,
          animeList {
            customLists
          }
        }
      }
    }`

    return this.alRequest(query, variables)
  }

  /**
   * An expired sign-in (signInVerdict.js `signInDropped`): requests go without its token (handleRequest), so a query only a signed-in
   * viewer may make is not sent. The "Sign-in expired" message (settings.js markRefused) already told the viewer.
   * @param {string} [token] a linked profile's; the signed-in viewer's own without one
   */
  tokenDropped (token) {
    return signInDropped(token && token !== this.userID?.token ? profiles.value.find(profile => profile?.token === token) : this.userID)
  }

  /** Whether a change waits in the queue now: offline, or AniList refused the sign-in and the viewer has to sign in again first. @param {string} [token] */
  #changeWaits (token) {
    return !!(status.value.match(/offline/i) && settings.value.offlineSync) || this.tokenDropped(token)
  }

  #toldExpired = false
  /** Said once per start: the lists shown are the saved ones until the viewer signs in again. */
  #tellExpired () {
    if (this.#toldExpired) return
    this.#toldExpired = true
    toast.error('Sign-in expired', {
      id: `anilist-sign-in-${this.userID?.viewer?.data?.Viewer?.id}`,
      description: `Your AniList sign-in for ${this.userID?.viewer?.data?.Viewer?.name} has expired. Open Profiles and sign in again to keep your list up to date.`,
      duration: Infinity
    })
  }

  async findNewNotifications() {
    // Read after the block below, so both live at function scope.
    let lastNotified
    let notifications
    let newNotifications = []
    // Notifications need the sign-in: with an expired one the query only failed, "Search Failed ... 401 - Unauthorized" at every
    // launch and every 5 minutes (seen on the smoke account 2026-11-10).
    if (settings.value.aniNotify !== 'none' && !this.tokenDropped()) {
      debug('Checking for new AniList notifications')
      const res = await this.getNotifications()
      notifications = res?.data?.Page?.notifications
      lastNotified = cache.getEntry(caches.NOTIFICATIONS, 'lastAni')
      newNotifications = (lastNotified > 0) && notifications ? notifications.filter(({createdAt}) => createdAt > lastNotified) : []
      debug(`Found ${newNotifications?.length} new notifications`)
      for (const { media, episode, type, createdAt } of newNotifications) {
        // Never AniList's "aired in Japan": the viewer hears when the subs are out (the release feeds; owner 2026-11-09: "Notify only
        // when subs are out").
        if (type !== 'AIRING' && media.type === 'ANIME' && media.format !== 'MUSIC' && !isHiddenByAdult(media, settings.value.adult) && (!settings.value.preferDubs || (media?.status === 'FINISHED' && !['CURRENT', 'REPEATING']?.includes(media?.mediaListEntry?.status)) || !(await malDubs.isDubMedia(media)) || await isSubbedProgress(await cache.requestMedia(media?.id)))) {
          queueNotification({
            id: media?.id,
            title: media.title.userPreferred,
            message: type === 'AIRING' ? (media.format !== 'MOVIE' ? `Episode ${episode} (Sub) aired in Japan.` : 'The Movie (Sub) is out in cinemas in Japan. Cinema releases usually take a few months to reach streaming.') : 'Newly announced.',
            icon: media.coverImage.medium,
            iconXL: media.coverImage.extraLarge,
            heroImg: media?.bannerImage || (media?.trailer?.id && `https://i.ytimg.com/vi/${media?.trailer?.id}/hqdefault.jpg`),
            ...(type === 'AIRING' ? { episode: episode } : {}),
            timestamp: createdAt,
            format: media?.format,
            dub: false,
            click_action: (type === 'AIRING' ? 'PLAY' : 'VIEW'),
            button: [{ text: 'View Anime', activation: `shiro://anime/${media?.id}` }],
            activation: {
              type: 'protocol',
              launch: `shiro://anime/${media?.id}`
            }
          })
        }
      }
    }
    // AniList's own time, not this clock's: one made before this check by AniList's would never be told. No answer moves nothing.
    if (notifications && ((newNotifications.length > 0) || (lastNotified <= 1))) cache.setEntry(caches.NOTIFICATIONS, 'lastAni', newestNotice(lastNotified, notifications))
  }

  /** @returns {Promise<import('./al.d.ts').PagedQuery<{ notifications: { id: number, type: string, createdAt: number, episode: number, media: import('./al.d.ts').Media}[] }>>} */
  getNotifications(variables = {}) {
    debug('Getting notifications')
    const cachedEntry = cache.cachedEntry(caches.QUERY_NOTIFICATIONS, 'anilist_related_airing', status.value.match(/offline/i))
    if (cachedEntry) return cachedEntry
    const query = /* js */`
    query($page: Int, $perPage: Int) {
      Page(page: $page, perPage: $perPage) {
        notifications(resetNotificationCount: false, type_in: [RELATED_MEDIA_ADDITION]) {
          ...on&nbsp;RelatedMediaAdditionNotification {
            id,
            type,
            createdAt,
            media {
              id,
              idMal,
              type,
              format,
              status,
              isAdult,
              genres,
              title {
                userPreferred
              },
              coverImage {
                medium,
                extraLarge
              },
              bannerImage,
              trailer {
                id
              },
              mediaListEntry {
                status
              }
            }
          }
        }
      }
    }`
    return cache.cacheEntry(caches.QUERY_NOTIFICATIONS, 'anilist_related_airing', variables, this.alRequest(query, variables, { needsSignIn: true }), Date.now() + 4 * 60 * 1_000) // expire after 4 minutes as this will be re-cached by our 5-minute interval.
  }

  /** @param {any} res */
  #hasListData (res) {
    return !!res?.data?.MediaListCollection?.lists
  }

  /** @returns {Promise<import('./al.d.ts').Query<{ MediaListCollection: import('./al.d.ts').MediaListCollection }>>} */
  async getUserLists(variables = {}, ignoreExpiry = false, ignoreCache = false) {
    debug('Getting user lists')
    await this.#listPromise
    variables.id = variables.userID || this.userID?.viewer?.data?.Viewer?.id
    const userSort = variables.sort || 'UPDATED_TIME_DESC'
    if (!variables.sort || Helper.isUserSort(variables)) variables.sort = 'UPDATED_TIME_DESC'
    const { token, ...cacheVars } = variables
    const cacheKey = JSON.stringify(cacheVars)
    // A linked profile's list is read and handed back, never stored: the app's show data holds the signed-in viewer's own entries, and
    // storing a list puts its entries there.
    const linked = Boolean(token)
    if (!variables.id) {
      debug('Cannot fetch user lists: missing AniList user id')
      return { data: null, errors: [{ message: 'Not signed in to AniList. Open Profiles and sign in.' }] }
    }
    const cachedEntry = !ignoreCache && !linked && this.sortListEntries(userSort, await cache.cachedEntry(caches.USER_LISTS, cacheKey, ignoreExpiry || status.value.match(/offline/i)))
    if (this.#hasListData(cachedEntry)) return cachedEntry

    // Read without the sign-in, the list would come back with every entry empty: the saved one is shown instead, and nothing is stored.
    if (!linked && this.tokenDropped()) {
      this.#tellExpired()
      const saved = this.sortListEntries(userSort, await cache.cachedEntry(caches.USER_LISTS, cacheKey, true))
      return this.#hasListData(saved) ? { ...saved, fromStale: true } : signInAgain()
    }

    if (!ignoreCache && this.#userListsInflight.has(cacheKey)) {
      return this.sortListEntries(userSort, await this.#userListsInflight.get(cacheKey))
    }

    if (!linked) this.mutationQueue.isFetchingList = true
    const fetchPromise = (async () => {
      try {
        // Bulk list fetch must stay lean — full queryObjects + Complex recommendations time out on large lists.
        const query = /* js */` 
          query($id: Int, $sort: [MediaListSort]) {
            MediaListCollection(userId: $id, type: ANIME, sort: $sort, forceSingleCompletedList: true) {
              lists {
                status,
                entries {
                  media {
                    ${queryListObjects}
                  }
                }
              }
            }
          }`
        let res
        for (let attempt = 1; attempt <= 3; attempt++) { // VERY large user lists can sometimes result in a timeout, typically trying again succeeds.
          try {
            res = await this.alRequest(query, variables, { needsSignIn: true })
          } catch (error) {
            res = { data: null, errors: [{ message: String(error?.message || error?.statusText || error), status: error?.status }] }
            break
          }
          if (this.#hasListData(res)) break
          const nonRetryable = status.value.match(/offline/i) ||
            res?.errors?.some(e => e?.status === 400 || e?.status === 401 || e?.status === 403 || e?.status === 429) ||
            res?.status === 400 || res?.status === 401 || res?.status === 403 || res?.status === 429
          if (nonRetryable) break
          if (attempt < 3) {
            debug(`Error fetching user lists, attempt ${attempt} failed. Retrying in 5 seconds...`)
            await new Promise(resolve => setTimeout(resolve, 5_000).unref?.())
          } else {
            debug('Failed fetching user lists. Maximum of 3 attempts reached, giving up.')
          }
        }

        // Never cache or return a failed payload as the live list — fall back to expired cache first.
        if (!this.#hasListData(res)) {
          const fallback = linked ? null : this.sortListEntries(userSort, await cache.cachedEntry(caches.USER_LISTS, cacheKey, true))
          if (this.#hasListData(fallback)) {
            debug('Using expired cached user lists after fetch failure')
            return { ...fallback, fromStale: true }
          }
          const statusHint = res?.status ? ` (HTTP ${res.status})` : ''
          return res?.errors?.length
            ? res
            : { data: null, errors: [{ message: `Failed to load your AniList anime lists${statusHint}. The request timed out or returned no data. Try again shortly.` }] }
        }

        if (linked) return res
        const stored = await cache.cacheEntry(caches.USER_LISTS, cacheKey, cacheVars, await withLatestAirTimes(this, res), Date.now() + 14 * 60 * 1_000) // expire after 14 minutes as this will be re-cached by our 15-minute interval.
        // Whoever asked for it: what was saved while it was read goes back over it, once the reader has taken the list.
        setTimeout(() => this.#flushMutationQueue().catch(error => debug('Failed to put the edits made meanwhile back on the list:', error)), 0).unref?.()
        return stored
      } finally {
        if (this.#userListsInflight.get(cacheKey) === fetchPromise) this.#userListsInflight.delete(cacheKey)
        if (this.#userListsInflight.size === 0) this.mutationQueue.isFetchingList = false
      }
    })()

    this.#userListsInflight.set(cacheKey, fetchPromise)
    return this.sortListEntries(userSort, await fetchPromise)
  }

  /**
   * Sorts the media list entries based on the specified sorting criteria.
   * UPDATED_TIME_DESC should be the default sort for the data, so if this is used the list will not be sorted.
   *
   * @param {string} sort - The sorting type (e.g., 'STARTED_ON_DESC', 'FINISHED_ON_DESC').
   * @param {Object} data - The media list data containing the lists and entries.
   * @returns {Object} The reorganized media list with sorted entries.
   */
  sortListEntries(sort, data) {
    if (!data?.data?.MediaListCollection?.lists) return data
    const res = data
    debug('Sorting user lists based on custom sort order:', sort)
    const getSortValue = (entry) => {
      switch (sort) {
        case 'STARTED_ON_DESC':
          return entry?.media?.mediaListEntry?.startedAt ? (entry.media.mediaListEntry.startedAt.year || 0) * 10_000 + (entry.media.mediaListEntry.startedAt.month || 0) * 100 + (entry.media.mediaListEntry.startedAt.day || 0) : 0
        case 'FINISHED_ON_DESC':
          return entry?.media?.mediaListEntry?.completedAt ? (entry.media.mediaListEntry.completedAt.year || 0) * 10_000 + (entry.media.mediaListEntry.completedAt.month || 0) * 100 + (entry.media.mediaListEntry.completedAt.day || 0) : 0
        case 'PROGRESS_DESC':
          const totalEpisodes = entry?.media?.episodes ?? getMediaMaxEp(entry?.media) ?? 0
          const progress = entry?.media?.mediaListEntry?.progress ?? 0
          if (progress === 0) return Infinity
          if (totalEpisodes === 0) return -progress
          const distance = totalEpisodes - progress
          return distance <= 0 ? -Infinity : distance
        case 'USER_SCORE_DESC': // doesn't exist, AniList uses SCORE_DESC for both MediaSort and MediaListSort.
          return entry?.media?.mediaListEntry?.score || 0
        case 'UPDATED_TIME_DESC':
          return entry?.media?.mediaListEntry?.updatedAt || 0
        default:
          return 0
      }
    }
    res.data.MediaListCollection.lists.forEach(list => {
      list.entries = list.entries.filter(entry => entry.media).sort((a, b) => {
        const aValue = getSortValue(a)
        const bValue = getSortValue(b)
        if (sort === 'PROGRESS_DESC') return aValue - bValue
        if (aValue === 0 && bValue !== 0) return 1
        if (bValue === 0 && aValue !== 0) return -1
        return bValue - aValue // Descending order, this will need to change to implement different sort orders in the future.
      })
    })
    return res
  }

  /**
   * @param {Record<string, any>} change `watched`: it comes from playback alone (helper.js `updateEntry`), and `guessedDates`: dates for
   *   an entry that has none (`waitingNow`); both kept for when it has to wait
   * @param {{ queued?: boolean, madeAt?: number, heldAt?: number }} [o] `queued`: sent from the queue, which keeps it itself when the sign-in
   *   is refused; `madeAt`: when the viewer made it; `heldAt`: `updatedAt` of the account's entry, read just now (0: it has none)
   */
  async entry(change, { queued = false, madeAt = Date.now(), heldAt } = {}) {
    const { watched, isRewatch, guessedDates, ...variables } = change
    debug(`Updating entry for ${variables.id}`)

    const progressBefore = this.mutationQueue.getProgressBefore(variables.id, variables.token) ?? (!variables.token ? cache.getMedia(variables.id)?.mediaListEntry?.progress : null) ?? null
    const wait = async () => {
      debug(`Cannot be sent now, queuing entry update for media ${variables.id}`)
      this.mutationQueue.enqueue('entry', variables.id, change, null, progressBefore, false, { madeAt })
      return { data: { SaveMediaListEntry: { ...(await this.#applyEntry(variables)) } } }
    }
    if (!queued && this.#changeWaits(variables.token)) return wait()

    const res = await this.#inLine(variables.id, { type: 'entry', change, madeAt, queued, heldAt })
    const listEntry = res?.data?.SaveMediaListEntry
    if (!listEntry && !queued && this.tokenDropped(variables.token)) return wait() // refused just now
    if (listEntry && !variables.token) {
      this.mutationQueue.enqueue('entry', variables.id, change, listEntry, progressBefore, true, { isOwn: queued, madeAt })
      await this.updateListEntry(variables.id, listEntry)
    } else if (listEntry) this.mutationQueue.sent('entry', variables.id, change, { isOwn: queued, madeAt })
    //TODO: need to implement "else" for anilist syncing functionality. #updateListEntry
    return res
  }

  /** The changes of each show, sent in the order they were made (writeLine.js). */
  #writes = createWriteLine({
    send: (write) => write.type === 'entry' ? this.#sendEntry(write) : this.#sendDelete(write),
    waitOf: (error, tries) => status.value.match(/offline/i) ? null : retryWait(error, tries)?.ms ?? null,
    isRefused: (type, answer) => !aniListTook(type, answer)
  })
  /** @param {number} mediaId @param {{ type: 'entry' | 'delete', change: Record<string, any>, madeAt: number, queued: boolean, heldAt?: number }} write */
  async #inLine (mediaId, write) {
    try {
      return await this.#writes.add(`${write.change.token || ''}:${mediaId}`, write)
    } catch (error) {
      if (!status.value.match(/offline/i)) await printError('Search Failed', 'Failed making request to Anilist!\nTry again in a minute.', error)
      return { data: null, errors: [{ message: String(error?.message || error?.statusText || error), status: error?.status }] }
    }
  }

  /**
   * What is sent of a change that got no answer the time before. AniList may have taken it all the same, and another device may have
   * changed the show since, so the account is asked first: it is not sent blindly over something newer.
   * @returns {Promise<{ variables?: Record<string, any> | null, answer?: any }>} `answer`: nothing is to be sent, this is what came of it
   */
  async #lookedAt ({ change, items, ownAt }) {
    const { id, token } = change
    const live = (await this.listEntry({ id, token, userID: token && profiles.value.find(profile => profile?.token === token)?.viewer?.data?.Viewer?.id }, { ownRetry: true }))?.data?.MediaList
    if (live === undefined) throw new Error('The list entry could not be read')
    const isByPlayback = !!change.watched
    const variables = isByPlayback || change.guessedDates ? Helper.waitingNow(live, change) : change // playback goes by its own rules
    if (live && (!variables || alreadyHolds(live, variables, 'scoreRaw'))) return { answer: { data: { SaveMediaListEntry: live } } }
    const { taken, isNewer } = afterNoAnswer(live, { items, ownAt, isSame: (entry, sent) => alreadyHolds(entry, sent, 'scoreRaw') })
    if (taken.length) return { answer: { taken, answer: { data: { SaveMediaListEntry: live } } } }
    if (!isNewer || isByPlayback) return { variables }
    if (!token) await this.updateListEntry(id, live)
    return { answer: { data: null, errors: [{ message: 'AniList did not answer. The show was changed on another device meanwhile.' }] } }
  }

  async #sendEntry ({ change, items, ownAt, sending }) {
    let variables = change
    // Changes laid over each other can name dates only for an entry without any.
    if (items.some((item) => item.sent.length) || (items.length > 1 && (change.watched || change.guessedDates))) {
      const looked = await this.#lookedAt({ change, items, ownAt })
      if (looked.answer) return looked.answer
      variables = looked.variables
    }
    const { watched, isRewatch, guessedDates, ...sent } = variables

    // Notes, the private mark and the custom lists are sent only when the caller names them (the list editor): a variable left out
    // leaves that part of the entry as it is on AniList. The answer keeps the score on 10 like every other read of an entry, with
    // the exact one on 100 beside it.
    const query = /* js */`
      mutation($id: Int, $status: MediaListStatus, $episode: Int, $repeat: Int, $score: Int, $startedAt: FuzzyDateInput, $completedAt: FuzzyDateInput, $notes: String, $private: Boolean, $customLists: [String]) {
        SaveMediaListEntry(mediaId: $id, status: $status, progress: $episode, repeat: $repeat, scoreRaw: $score, startedAt: $startedAt, completedAt: $completedAt, notes: $notes, private: $private, customLists: $customLists) {
          id,
          status,
          progress,
          score(format: POINT_10),
          scoreRaw: score(format: POINT_100),
          repeat,
          notes,
          private,
          customLists(asArray: true),
          updatedAt,
          startedAt {
            year,
            month,
            day
          },
          completedAt {
            year,
            month,
            day
          }
        }
      }`
    sending(sent)
    return this.alRequest(query, sent, { needsSignIn: true, ownRetry: true })
  }

  /**
   * The signed-in viewer's own entry for one show, read fresh for the list editor: the notes, the private mark, the custom lists,
   * both dates and the exact score on 100 (every other read of an entry rounds the score to 10). Not stored: it is asked for once
   * when the editor opens on a show that is on the list.
   * Asked as a page of one: AniList answers a single entry that does not exist with a "Not Found" error, while a page with
   * nothing on it is an ordinary answer (both seen 2026-11-27).
   * @param {{ id: number }} variables the show's AniList id @param {{ ownRetry?: boolean }} [meta] as for `alRequest`
   * @returns {Promise<any>} `{ data: { MediaList } }`, MediaList null when the show is not on the list; no `MediaList` when it could not be read
   */
  async listEntry (variables, meta = {}) {
    const userId = variables?.userID || (!variables?.token && this.userID?.viewer?.data?.Viewer?.id)
    if (!userId || !variables?.id) return null
    if (!variables.token && this.tokenDropped()) return signInAgain()
    debug(`Getting the viewer's list entry for ${variables.id}`)
    const query = /* js */`
      query($id: Int, $userId: Int) {
        Page(page: 1, perPage: 1) {
          mediaList(mediaId: $id, userId: $userId) {
            id,
            status,
            progress,
            repeat,
            notes,
            private,
            score(format: POINT_10),
            scoreRaw: score(format: POINT_100),
            customLists(asArray: true),
            updatedAt,
            startedAt {
              year,
              month,
              day
            },
            completedAt {
              year,
              month,
              day
            }
          }
        }
      }`
    const reqVars = { id: variables.id, userId, sort: 'OMIT', ...(variables.token ? { token: variables.token } : {}) }
    const res = await this.alRequest(query, reqVars, { ...meta, needsSignIn: true })
    if (!Array.isArray(res?.data?.Page?.mediaList)) return { ...res, data: null }
    return { ...res, data: { MediaList: res.data.Page.mediaList[0] || null } }
  }

  /** @param {Record<string, any>} variables @param {{ queued?: boolean, madeAt?: number }} [o] as for `entry` */
  async delete(variables, { queued = false, madeAt = Date.now() } = {}) {
    debug(`Deleting entry for ${variables.id}`)

    const wait = async () => {
      debug(`Cannot be sent now, queuing entry deletion for media ${variables.id}`)
      this.mutationQueue.enqueue('delete', variables.idAni, variables, null, null, false, { madeAt })
      if (!variables.token) await this.deleteListEntry(variables.idAni)
      return { data: { DeleteMediaListEntry: { deleted: true } } }
    }
    if (!queued && this.#changeWaits(variables.token)) return wait()

    const res = await this.#inLine(variables.idAni, { type: 'delete', change: variables, madeAt, queued })
    if (!res?.data?.DeleteMediaListEntry?.deleted && !queued && this.tokenDropped(variables.token)) return wait() // refused just now
    if (res?.data?.DeleteMediaListEntry?.deleted && !variables.token) {
      this.mutationQueue.enqueue('delete', variables.idAni, variables, null, null, true, { isOwn: queued, madeAt })
      await this.deleteListEntry(variables.idAni)
    } else if (res?.data?.DeleteMediaListEntry?.deleted) this.mutationQueue.sent('delete', variables.idAni, variables, { isOwn: queued, madeAt })
    //TODO: need to implement "else" for anilist syncing functionality. #deleteListEntry
    return res
  }

  async #sendDelete ({ change, isAgain }) {
    const query = /* js */`
      mutation($id: Int) {
        DeleteMediaListEntry(id: $id) {
          deleted
        }
      }`
    const gone = { data: { DeleteMediaListEntry: { deleted: true } } } // not on the list: done
    let { id } = change
    if (!id) {
      // An entry made while offline has no id here: AniList is asked for the one it has now.
      const live = await this.listEntry({ id: change.idAni, userID: change.userID, token: change.token }, { ownRetry: true })
      if (live?.data?.MediaList === undefined) return { data: null, errors: live?.errors?.length ? live.errors : [{ message: 'The list entry could not be read' }] }
      id = live.data.MediaList?.id
      if (!id) return gone
    }
    const res = await this.alRequest(query, { ...change, id }, { needsSignIn: true, ownRetry: true })
    return isAgain && !res?.data?.DeleteMediaListEntry?.deleted && aniListTook('delete', res) ? gone : res // the try before this one did it
  }

  async updateListEntry(mediaId, listEntry) {
    const result = this.#listPromise.then(async () => {
      cache.updateMedia([{ ...(await cache.requestMedia(mediaId)), mediaListEntry: listEntry }], undefined, { isRead: false })
      const current = await this.userLists.value
      if (!this.#hasListData(current)) return
      const lists = current.data.MediaListCollection.lists?.map(list => ({ ...list, entries: list.entries.filter(entry => entry.media?.id !== mediaId) }))
      let targetList = lists.find(list => list.status === listEntry?.status)
      if (!targetList) {
        targetList = { status: listEntry?.status, entries: [] }
        lists.push(targetList)
      }
      targetList.entries.unshift({ media: await cache.requestMedia(mediaId) })
      const res = Promise.resolve({
        data: {
          MediaListCollection: {
            lists: lists
          }
        }
      })
      cache.cacheEntry(caches.USER_LISTS, JSON.stringify({ sort: 'UPDATED_TIME_DESC', id: this.userID?.viewer?.data?.Viewer?.id }), { sort: 'UPDATED_TIME_DESC', id: this.userID?.viewer?.data?.Viewer?.id }, res, cache.entryExpiry(caches.USER_LISTS, JSON.stringify({ sort: 'UPDATED_TIME_DESC', id: this.userID?.viewer?.data?.Viewer?.id })) || (Date.now() + 14 * 60 * 1_000), { own: true }) // an edit does not make the rest of the list any newer
      this.userLists.value = res
    })
    this.#listPromise = result.catch(() => {})
    return await result
  }

  async deleteListEntry(mediaId) {
    const result = this.#listPromise.then(async () => {
      cache.updateMedia([{ ...(await cache.requestMedia(mediaId)), mediaListEntry: null }], undefined, { isRead: false })
      const current = await this.userLists.value
      if (!this.#hasListData(current)) return
      const res = Promise.resolve({
        data: {
          MediaListCollection: {
            lists: current.data.MediaListCollection.lists?.map(list => {
              return { ...list, entries: list.entries.filter(entry => entry.media?.id !== mediaId) }
            })
          }
        }
      })
      cache.cacheEntry(caches.USER_LISTS, JSON.stringify({ sort: 'UPDATED_TIME_DESC', id: this.userID?.viewer?.data?.Viewer?.id }), { sort: 'UPDATED_TIME_DESC', id: this.userID?.viewer?.data?.Viewer?.id }, res, cache.entryExpiry(caches.USER_LISTS, JSON.stringify({ sort: 'UPDATED_TIME_DESC', id: this.userID?.viewer?.data?.Viewer?.id })) || (Date.now() + 14 * 60 * 1_000), { own: true }) // an edit does not make the rest of the list any newer
      this.userLists.value = res
    })
    this.#listPromise = result.catch(() => {})
    return await result
  }

  /**
   * @param {{key: string, title: string, year?: string, isAdult: boolean}[]} flattenedTitles
   **/
  async alSearchCompound(flattenedTitles) {
    debug(`Searching for ${flattenedTitles?.length} titles via compound search`)
    const cacheKey = JSON.stringify(flattenedTitles)
    const cachedEntry = cache.cachedEntry(caches.QUERY_COMPOUND, cacheKey, status.value.match(/offline/i))
    if (cachedEntry) return cachedEntry

    if (!flattenedTitles.length) return []
    if (this.#compoundInflight.has(cacheKey)) return this.#compoundInflight.get(cacheKey)
    const job = (async () => {
      // isAdult doesn't need an extra variable, as the title is the same regardless of type, so we re-use the same variable for adult and non-adult requests
      /** @type {Record<`v${number}`, string>} */
      const requestVariables = flattenedTitles.reduce((obj, { title, isAdult }, i) => {
        if (isAdult && i !== 0) return obj
        obj[`v${i}`] = normalizeASCII(title) // stupid fix because AniList search sucks.
        return obj
      }, {})

      const queryVariables = flattenedTitles.reduce((arr, { isAdult }, i) => {
        if (isAdult && i !== 0) return arr
        arr.push(`$v${i}: String`)
        return arr
      }, []).join(', ')
      const fragmentQueries = flattenedTitles.map(({ year, isAdult }, i) => /* js */`
      v${i}: Page(perPage: 10) {
        media(type: ANIME, search: $v${(isAdult && i !== 0) ? i - 1 : i}, status_not: CANCELLED, isAdult: ${!!isAdult} ${year ? `, seasonYear: ${year}` : ''}) {
          ...med
        }
      }`)

      const query = /* js */`
      query(${queryVariables}) {
        ${fragmentQueries}
      }
      
      fragment&nbsp;med&nbsp;on&nbsp;Media {
        id,
        title {
          romaji,
          english,
          native,
          userPreferred
        },
        synonyms
      }`

      /**
       * @type {import('./al.d.ts').Query<Record<string, {media: import('./al.d.ts').Media[]}>>}
       * @returns {Promise<[string, import('./al.d.ts').Media][]>}
       * */
      const res = await this.alRequest(query, requestVariables)
      if (!res?.data || Object.values(res.data).every(({ media }) => !media.length)) return emptyCompoundAnswer({ answered: !!res?.data, kept: cache.cachedEntry(caches.QUERY_COMPOUND, cacheKey, true) }) // if the query failed just return the potential cache... better to have something than nothing. (an answer that holds no show is an answer: compoundAnswer.js)

      /** @type {Record<string, number>} */
      const searchResults = {}
      for (const [variableName, { media }] of Object.entries(res.data)) {
        if (!media.length) continue
        const titleObject = flattenedTitles[Number(variableName.slice(1))]
        if (searchResults[titleObject.key]) continue
        searchResults[titleObject.key] = media.map(media => getDistanceFromTitle(media, titleObject.title)).reduce((prev, curr) => prev.lavenshtein <= curr.lavenshtein ? prev : curr).id
      }

      const ids = Object.values(searchResults)
      const search = await this.searchIDS({ id: ids, perPage: 50, sort: 'OMIT' })
      const mappedResults = Object.entries(searchResults)?.map(([filename, id]) => [filename, search?.data?.Page?.media?.find(media => media.id === id)])
      // AniList knows these titles but did not hand over every show: no answer for the missing ones, and nothing to store (the Library
      // kept such files as "matched nothing" for a week). What the app holds already is still used.
      if ((search?.fromFallback || search?.errors?.length || !Array.isArray(search?.data?.Page?.media)) && mappedResults.some(([, media]) => !media)) {
        return await cache.cachedEntry(caches.QUERY_COMPOUND, cacheKey, true) || Object.assign(mappedResults.filter(([, media]) => media), { unanswered: true })
      }
      return mappedResults ? cache.cacheEntry(caches.QUERY_COMPOUND, cacheKey, { mappings: true, ...(malClient.userID ? { fillLists: () => malClient.userLists.value } : {}) }, mappedResults, Date.now() + getRandomInt(60, 90) * 60 * 1_000) : cache.cachedEntry(caches.QUERY_COMPOUND, cacheKey, true)
    })()
    this.#compoundInflight.set(cacheKey, job)
    job.finally(() => { if (this.#compoundInflight.get(cacheKey) === job) this.#compoundInflight.delete(cacheKey) }).catch(() => {})
    return job
  }

  search(variables = {}) {
    const { filterChinese = false, ...queryVars } = variables || {}
    if (settings.value.adult === 'none') queryVars.isAdult = false
    if (settings.value.adult !== 'hentai' && (!queryVars.genre_not || !queryVars.genre_not.includes('Hentai'))) queryVars.genre_not = [ ...(queryVars.genre_not ? queryVars.genre_not : []), 'Hentai' ]
    if (queryVars.search) queryVars.search = normalizeASCII(queryVars.search) // stupid fix because AniList search sucks.

    debug(`Searching ${JSON.stringify(queryVars)}`)
    const explicitSearch = Boolean(String(queryVars.search || '').trim()) || Boolean(queryVars.id?.length) || Boolean(queryVars.idMal?.length)
    const applyChineseFilter = (resPromise) => filterChinese
      ? Promise.resolve(resPromise).then((res) => filterChinesePageResponse(res, settings.value.chineseAnime, { explicitSearch }))
      : resPromise
    const key = JSON.stringify(queryVars)
    const cachedEntry = cache.cachedEntry(caches.QUERY_SEARCH, key, Boolean(status.value.match(/offline/i) || this.rateLimitPromise))
    if (cachedEntry) return applyChineseFilter(cachedEntry)
    const hasStored = !!cache.peekEntry(caches.QUERY_SEARCH, key)
    const query = /* js */` 
    query($page: Int, $perPage: Int, $sort: [MediaSort], $search: String, $onList: Boolean, $status: [MediaStatus], $status_not: [MediaStatus], $season: MediaSeason, $year: Int, $genre: [String], $genre_not: [String], $tag: [String], $tag_not: [String], $format: [MediaFormat], $format_not: [MediaFormat], $id_not: [Int], $idMal_not: [Int], $id: [Int], $idMal: [Int], $isAdult: Boolean) {
      Page(page: $page, perPage: $perPage) {
        pageInfo {
          hasNextPage
        },
        media(id_not_in: $id_not, idMal_not_in: $idMal_not, id_in: $id, idMal_in: $idMal, type: ANIME, search: $search, sort: $sort, onList: $onList, status_in: $status, status_not_in: $status_not, season: $season, seasonYear: $year, genre_in: $genre, genre_not_in: $genre_not, tag_in: $tag, tag_not_in: $tag_not, format_in: $format, format_not: MUSIC, format_not_in: $format_not, isAdult: $isAdult) {
          ${queryObjects}${settings.value.queryComplexity === 'Complex' ? `, ${queryComplexObjects}` : ``}
        }
      }
    }`

    const request = (async () => {
      try {
        return await withLatestAirTimes(this, await this.alRequest(query, queryVars, { hasStored }))
      } catch {
        return this.fallbackSearch(queryVars)
      }
    })()

    return applyChineseFilter(cache.cacheEntry(caches.QUERY_SEARCH, key, { ...queryVars, ...(malClient.userID ? { fillLists: () => malClient.userLists.value } : {}) }, request, Date.now() + getRandomInt(75, 100) * 60 * 1_000))
  }

  searchIDSingle(variables) {
    const { skipCache, ...queryVars } = variables || {}
    queryVars.sort = queryVars.sort || 'OMIT'
    debug(`Searching for ID: ${queryVars?.id || queryVars?.idMal}`)
    const key = JSON.stringify(queryVars)
    const cachedEntry = !skipCache && cache.cachedEntry(caches.QUERY_SEARCH_IDS, key, Boolean(status.value.match(/offline/i) || this.rateLimitPromise))
    if (cachedEntry) return cachedEntry
    const hasStored = !skipCache && !!cache.peekEntry(caches.QUERY_SEARCH_IDS, key)
    const query = /* js */` 
    query($id: Int, $idMal: Int) { 
      Media(id: $id, idMal: $idMal, type: ANIME) {
        ${queryObjects}${settings.value.queryComplexity === 'Complex' ? `, ${queryComplexObjects}` : ``}
      }
    }`

    const request = (async () => {
      try {
        return await withLatestAirTimes(this, await this.alRequest(query, queryVars, { hasStored }))
      } catch {
        return this.fallbackSearch(queryVars, true)
      }
    })()

    return cache.cacheEntry(caches.QUERY_SEARCH_IDS, key, { ...queryVars, ...(malClient.userID ? { fillLists: () => malClient.userLists.value } : {}) }, request, Date.now() + getRandomInt(80, 100) * 60 * 1_000)
  }

  /**
   * `anyRating`: also shows the Adult content setting hides. For who looks up shows it already has the number of: they are left out where
   * they would be shown (adultContent.js).
   * returns {import('./al.d.ts').PagedQuery<{media: import('./al.d.ts').Media[]}>}
   */
  searchIDS({ anyRating = false, ...variables } = {}) {
    if (variables?.id?.length === 0) return
    const queryVars = { ...variables, sort: variables?.sort || 'OMIT' }
    if (settings.value.adult === 'none' && !anyRating) queryVars.isAdult = false
    if (settings.value.adult !== 'hentai' && !anyRating && (!queryVars.genre_not || !queryVars.genre_not.includes('Hentai'))) queryVars.genre_not = [ ...(queryVars.genre_not ? queryVars.genre_not : []), 'Hentai' ]
    if (queryVars.search) queryVars.search = normalizeASCII(queryVars.search) // stupid fix because AniList search sucks.
    if (Array.isArray(queryVars.id) && queryVars.id.length) queryVars.id = [...new Set(queryVars.id)].sort((a, b) => a - b)
    if (Array.isArray(queryVars.idMal) && queryVars.idMal.length) queryVars.idMal = [...new Set(queryVars.idMal)].sort((a, b) => a - b)

    debug(`Searching for IDs ${JSON.stringify(queryVars)}`)
    const key = JSON.stringify(queryVars)
    const cachedEntry = !queryVars.skipCache && cache.cachedEntry(caches.QUERY_SEARCH_IDS, key, Boolean(status.value.match(/offline/i) || this.rateLimitPromise))
    if (cachedEntry) return cachedEntry
    const hasStored = !queryVars.skipCache && !!cache.peekEntry(caches.QUERY_SEARCH_IDS, key)
    const query = /* js */` 
    query($id: [Int], $idMal: [Int], $id_not: [Int], $page: Int, $perPage: Int, $status: [MediaStatus], $onList: Boolean, $sort: [MediaSort], $search: String, $season: MediaSeason, $year: Int, $genre: [String], $genre_not: [String], $tag: [String], $tag_not: [String], $format: [MediaFormat], $isAdult: Boolean) { 
      Page(page: $page, perPage: $perPage) {
        pageInfo {
          hasNextPage
        },
        media(id_in: $id, idMal_in: $idMal, id_not_in: $id_not, type: ANIME, status_in: $status, onList: $onList, search: $search, sort: $sort, season: $season, seasonYear: $year, genre_in: $genre, genre_not_in: $genre_not, tag_in: $tag, tag_not_in: $tag_not, format_in: $format, isAdult: $isAdult) {
          ${queryObjects}${settings.value.queryComplexity === 'Complex' ? `, ${queryComplexObjects}` : ``}
        }
      }
    }`

    const request = (async () => {
      try {
        return await withLatestAirTimes(this, await this.alRequest(query, queryVars, { hasStored }))
      } catch {
        return this.fallbackSearch(queryVars)
      }
    })()

    return cache.cacheEntry(caches.QUERY_SEARCH_IDS, key, { ...queryVars, ...(malClient.userID ? { fillLists: () => malClient.userLists.value } : {}) }, request, Date.now() + getRandomInt(24, 30) * 60 * 1_000)
  }

  /** returns {import('./al.d.ts').PagedQuery<{media: import('./al.d.ts').Media[]}>} */
  async searchAllIDS({ anyRating = false, ...variables } = {}) {
    if (!variables?.id?.length && !variables?.idMal?.length) return { data: { Page: { pageInfo: { hasNextPage: false }, media: [] } } }
    variables.sort = variables.sort || 'OMIT'
    if (settings.value.adult === 'none' && !anyRating) variables.isAdult = false
    if (settings.value.adult !== 'hentai' && !anyRating && (!variables.genre_not || !variables.genre_not.includes('Hentai'))) variables.genre_not = [ ...(variables.genre_not ? variables.genre_not : []), 'Hentai' ]
    if (Array.isArray(variables.id) && variables.id.length) variables.id = [...new Set(variables.id)].sort((a, b) => a - b)
    if (Array.isArray(variables.idMal) && variables.idMal.length) variables.idMal = [...new Set(variables.idMal)].sort((a, b) => a - b)
    const cacheKey = JSON.stringify(variables)
    debug(`Searching for (ALL) IDs ${cacheKey}`)
    const cachedEntry = !variables.skipCache && cache.cachedEntry(caches.QUERY_SEARCH_IDS, cacheKey, Boolean(status.value.match(/offline/i) || this.rateLimitPromise))
    if (cachedEntry) return cachedEntry
    if (!variables.skipCache && this.#searchAllIdsInflight.has(cacheKey)) return this.#searchAllIdsInflight.get(cacheKey)
    const job = (async () => {
      let fetchedIDS = []
      let currentPage = 1
      let failedRes
      let fromFallback = false
      while (true) { // cycle until all paged ids are resolved.
        const res = await this.searchIDS({ ...variables, anyRating, page: currentPage, perPage: 50, ...( variables?.id && variables?.id?.length !== 0 ? { id: variables.id } : { idMal: variables.idMal }) })
        if (!res?.data && res?.errors) { failedRes = res }
        if (res?.fromFallback) fromFallback = true
        if (res?.data?.Page.media) fetchedIDS = fetchedIDS.concat(res?.data?.Page.media)
        if (!res?.data?.Page.pageInfo.hasNextPage) break
        currentPage++
      }
      return cache.cacheEntry(caches.QUERY_SEARCH_IDS, cacheKey, { ...variables, ...(malClient.userID ? { fillLists: () => malClient.userLists.value } : {}) }, ({ ...(failedRes || failedRes?.errors ? { errors: failedRes?.errors ? failedRes.errors : failedRes } : {}), data: { Page: { pageInfo: { hasNextPage: false }, media: fetchedIDS } }, ...(fromFallback ? { fromFallback } : {}) }), Date.now() + getRandomInt(34, 46) * 60 * 1_000)
    })()
    if (!variables.skipCache) {
      this.#searchAllIdsInflight.set(cacheKey, job)
      job.finally(() => { if (this.#searchAllIdsInflight.get(cacheKey) === job) this.#searchAllIdsInflight.delete(cacheKey) }).catch(() => {})
    }
    return job
  }

  /** @returns {Promise<import('./al.d.ts').PagedQuery<{ airingSchedules: { airingAt: number, episode: number }[]}>>} */
  episodes(variables = {}) {
    debug(`Getting episodes for ${variables.id}`)
    const cachedEntry = cache.cachedEntry(caches.QUERY_EPISODES, variables.id, status.value.match(/offline/i))
    if (cachedEntry) return cachedEntry
    const query = /* js */`
      query($id: Int) {
        Page(page: 1, perPage: 1000) {
          airingSchedules(mediaId: $id) {
            airingAt,
            episode
          }
        }
      }`
    return cache.cacheEntry(caches.QUERY_EPISODES, variables.id, variables, this.alRequest(query, variables), Date.now() + getRandomInt(75, 100) * 60 * 1_000)
  }

  /** @returns {Promise<import('./al.d.ts').Query<{ AiringSchedule: { airingAt: number }}>>} */
  episodeDate(variables) {
    debug(`Searching for episode date: ${variables.id}, ${variables.ep}`)
    const cachedEntry = cache.cachedEntry(caches.QUERY_EPISODES, JSON.stringify(variables), status.value.match(/offline/i))
    if (cachedEntry) return cachedEntry
    const query = /* js */`
      query($id: Int, $ep: Int) {
        AiringSchedule(mediaId: $id, episode: $ep) {
          airingAt
        }
      }`
    return cache.cacheEntry(caches.QUERY_EPISODES, JSON.stringify(variables), variables, this.alRequest(query, variables), Date.now() + getRandomInt(90, 100) * 60 * 1_000)
  }

  /** @returns {Promise<import('./al.d.ts').PagedQuery<{ mediaList: import('./al.d.ts').Following[]}>>} */
  following(variables) {
    debug('Getting following')
    const cachedEntry = cache.cachedEntry(caches.QUERY_FOLLOWING, JSON.stringify(variables), status.value.match(/offline/i))
    if (cachedEntry) return cachedEntry
    const query = /* js */`
      query($id: Int) {
        Page {
          mediaList(mediaId: $id, isFollowing: true, sort: UPDATED_TIME_DESC) {
            score(format: POINT_10),
            status,
            progress,
            repeat,
            notes,
            updatedAt,
            completedAt {
              year,
              month,
              day
            },
            user {
              id,
              name,
              about,
              siteUrl,
              createdAt,
              isBlocked,
              isFollowing,
              isFollower,
              bannerImage,
              donatorBadge,
              moderatorRoles,
              options {
                profileColor
              },
              avatar {
                large,
                medium
              },
              statistics {
                anime {
                  count,
                  meanScore,
                  minutesWatched,
                  episodesWatched
                }
              }
            }
          }
        }
      }`
    return cache.cacheEntry(caches.QUERY_FOLLOWING, JSON.stringify(variables), variables, this.alRequest(query, variables, { needsSignIn: true }), Date.now() + getRandomInt(200, 300) * 60 * 1_000)
  }

  /**
   * What the people the viewer follows did with one show lately (AniList's "Social Activity" on a show's page): the newest twenty
   * list updates. Kept with the following answers under its own key.
   * @param {{ id: number }} variables the show's AniList id
   * @returns {Promise<any>} `{ data: { Page: { activities } } }`
   */
  followingActivity (variables) {
    debug(`Getting following activity for ${variables?.id}`)
    const key = `activity:${variables.id}`
    const cachedEntry = cache.cachedEntry(caches.QUERY_FOLLOWING, key, status.value.match(/offline/i))
    if (cachedEntry) return cachedEntry
    // No `type` filter: a show's activities are all list activities already, and AniList answers the filter together with the
    // sort only after ten seconds, with an error (seen 2026-11-27; without the filter it answers at once).
    const query = /* js */`
      query($id: Int) {
        Page(page: 1, perPage: 20) {
          activities(mediaId: $id, isFollowing: true, sort: ID_DESC) {
            ...on&nbsp;ListActivity {
              id,
              status,
              progress,
              createdAt,
              siteUrl,
              user {
                id,
                name,
                siteUrl,
                avatar {
                  large,
                  medium
                }
              }
            }
          }
        }
      }`
    return cache.cacheEntry(caches.QUERY_FOLLOWING, key, { id: variables.id }, this.alRequest(query, { id: variables.id, sort: 'OMIT' }, { needsSignIn: true }), Date.now() + getRandomInt(20, 30) * 60 * 1_000)
  }

  /**
   * The rest of a show's page on AniList, in one request made when the show's page opens: its characters with their Japanese
   * voices, its staff, and the facts the media queries leave out (mean score, favourites, rankings, hashtag, every studio and
   * producer, and the links with their kind). Asked under the name `extra`, not `Media`, so the stored answer stays this small
   * object and is never merged into the app's show data. Kept with the recommendations under its own key.
   * @param {{ id: number }} variables the show's AniList id
   * @returns {Promise<any>} `{ data: { extra } }`
   */
  detailsExtra (variables) {
    debug(`Getting characters, staff and extra details for ${variables?.id}`)
    const key = `details_extra:${variables.id}`
    const cachedEntry = cache.cachedEntry(caches.QUERY_RECOMMENDATIONS, key, status.value.match(/offline/i))
    if (cachedEntry) return cachedEntry
    const person = /* js */`id, name { full, native }, image { medium, large }, siteUrl`
    const query = /* js */`
      query($id: Int) {
        extra: Media(id: $id, type: ANIME) {
          id,
          meanScore,
          favourites,
          hashtag,
          rankings {
            id,
            rank,
            type,
            format,
            year,
            season,
            allTime,
            context
          },
          studios {
            edges {
              isMain,
              node {
                id,
                name,
                siteUrl
              }
            }
          },
          externalLinks {
            id,
            site,
            url,
            type,
            language
          },
          characters(sort: [ROLE, RELEVANCE, ID], page: 1, perPage: 18) {
            edges {
              role,
              voiceActors(language: JAPANESE, sort: [RELEVANCE, ID]) {
                ${person},
                languageV2
              },
              node {
                ${person}
              }
            }
          },
          staff(sort: [RELEVANCE, ID], page: 1, perPage: 16) {
            edges {
              role,
              node {
                ${person}
              }
            }
          }
        }
      }`
    return cache.cacheEntry(caches.QUERY_RECOMMENDATIONS, key, { id: variables.id }, this.alRequest(query, { id: variables.id, sort: 'OMIT' }), Date.now() + getRandomInt(1_500, 2_000) * 60 * 1_000)
  }

  /** @returns {Promise<import('./al.d.ts').Query<{Media: import('./al.d.ts').Media}>>} */
  async recommendations(variables) {
    debug(`Getting recommendations for ${variables.id}`)
    const cachedMedia = settings.value.queryComplexity === 'Complex' ? await cache.requestMedia(variables?.id) : null
    if (cachedMedia?.studios && cachedMedia?.recommendations) {
      debug(`Complex queries are enabled, returning cached recommendations from media ${variables.id}`)
      return { data: { Media: { ...cachedMedia } } }
    }
    const cachedEntry = await cache.cachedEntry(caches.QUERY_RECOMMENDATIONS, variables.id, status.value.match(/offline/i))
    if (cachedEntry && (status.value.match(/offline/i) || (cachedEntry.data?.Media?.studios && cachedEntry.data?.Media?.recommendations))) return cachedEntry

    const query = /* js */`
      query($id: Int) {
        Media(id: $id, type: ANIME) {
          id,
          idMal,
          ${queryComplexObjects}
        }
      }`
    return cache.cacheEntry(caches.QUERY_RECOMMENDATIONS, variables.id, variables, this.alRequest(query, variables), Date.now() + getRandomInt(1_500, 2_000) * 60 * 1_000)
  }

  favourite(variables) {
    debug(`Toggling favourite for ${variables.id}`)
    const setCachedFavourite = (val) => {
      mediaCache.update((medias) => {
        if (!medias?.[variables.id]) return medias
        return { ...medias, [variables.id]: { ...medias[variables.id], isFavourite: val } }
      })
    }
    const hasExplicitFav = typeof variables.isFavourite === 'boolean'
    if (hasExplicitFav) setCachedFavourite(variables.isFavourite)
    if (this.#changeWaits()) {
      debug(`Cannot be sent now, queuing favourite for media ${variables.id}`)
      this.mutationQueue.enqueue('favourite', variables.id, variables, null, null, false)
      return variables.isFavourite
    }
    // A press made offline still waits: this one takes its place, and keeps waiting there if it cannot be sent now.
    if (this.mutationQueue.waitingFavourite(variables.id)) this.mutationQueue.enqueue('favourite', variables.id, variables, null, null, false)
    this.#sendFavourite(variables.id, variables.isFavourite).then(({ wanted, now }) => {
      if (now === wanted || this.mutationQueue.waitingFavourite(variables.id)) return
      if (this.tokenDropped()) return this.mutationQueue.enqueue('favourite', variables.id, { ...variables, isFavourite: wanted }, null, null, false) // refused just now
      if (hasExplicitFav) setCachedFavourite(now ?? !wanted)
      debug(`Failed to toggle favourite for ${variables.id}`)
    })
    return variables.isFavourite
  }

  /** What the viewer pressed last for a show, until it is sent. @type {Map<number, boolean>} */
  #favouriteWanted = new Map()
  /** The send running for each show. @type {Map<number, Promise<{ wanted: boolean, now: boolean | null }>>} */
  #favouriteSends = new Map()
  /**
   * Brings a show's favourite on AniList to what was pressed last. One send at a time for a show: a press made meanwhile is sent after it.
   * @param {number} id @param {boolean} wanted
   * @returns {Promise<{ wanted: boolean, now: boolean | null }>} the last press, and what AniList has now (null: not known)
   */
  #sendFavourite (id, wanted) {
    this.#favouriteWanted.set(id, wanted)
    if (!this.#favouriteSends.has(id)) {
      this.#favouriteSends.set(id, (async () => {
        let sent
        while (this.#favouriteWanted.has(id)) {
          const wanted = this.#favouriteWanted.get(id)
          this.#favouriteWanted.delete(id)
          sent = { wanted, now: await this.#setFavourite(id, wanted) }
          if (sent.now === wanted) this.mutationQueue.enqueue('favourite', id, { id, isFavourite: wanted }, wanted)
        }
        this.#favouriteSends.delete(id)
        return sent
      })())
    }
    return this.#favouriteSends.get(id)
  }

  /**
   * AniList only offers a toggle: what it has now is read first, and the toggle is sent only when that is not what is wanted.
   * @param {number} id @param {boolean} wanted
   * @returns {Promise<boolean | null>} what AniList has afterwards, null when it did not say
   */
  async #setFavourite (id, wanted) {
    const ask = (query) => this.alRequest(query, { id, sort: 'OMIT' }, { noRetry: true, needsSignIn: true }).catch((error) => { debug(`Favourite request for ${id} failed:`, error) })
    const read = async () => (await ask(/* js */`query($id: Int) { Media(id: $id, type: ANIME) { id, isFavourite } }`))?.data?.Media?.isFavourite ?? null
    const now = await read()
    if (now === null || now === wanted) return now
    const res = await ask(/* js */`
      mutation($id: Int) {
        ToggleFavourite(animeId: $id) { anime { nodes { id } } }
      }`)
    // A toggle with no answer may have been taken all the same.
    return aniListTook('favourite', res) ? wanted : read()
  }

  /** @param {import('./al.d.ts').Media} media */
  title(media) {
    return mediaTitle(mediaCache.value[media?.id || media] || media, { signedIn: !!alToken, titleLang: settings.value.titleLang })
  }

  /** @param {import('./al.d.ts').Media} media */
  altTitle(media) {
    const resolved = mediaCache.value[media?.id || media] || media
    return altMediaTitle(resolved, { signedIn: !!alToken, titleLang: settings.value.titleLang, shownTitle: this.title(resolved) })
  }

  /** @param {import('./al.d.ts').Media} media */
  reviews(media) {
    const totalReviewers = media.stats?.scoreDistribution?.reduce((total, score) => total + score.amount, 0)
    return media.averageScore && totalReviewers ? totalReviewers.toLocaleString() : '?'
  }

  /**
   * Flushes the mutation queue after userLists.value has been set.
   * Skips if a userlist fetch is in progress to avoid overwriting stale data.
   * Re-applies executed mutations to local cache and executes offline mutations against the API, both validated against the current resolved list.
   */
  async #flushMutationQueue() {
    if (this.mutationQueue.isFetchingList) return
    const mediaList = (await this.userLists.value)?.data?.MediaListCollection
    await this.mutationQueue.flush(
      mediaList,
      async (mutation) => {
        if (mutation.type === 'entry') await this.updateListEntry(mutation.mediaId, mutation.result)
        else if (mutation.type === 'delete') await this.deleteListEntry(mutation.mediaId)
        else if (mutation.type === 'favourite' && typeof mutation.result === 'boolean') {
          mediaCache.update((medias) => medias?.[mutation.mediaId]
            ? { ...medias, [mutation.mediaId]: { ...medias[mutation.mediaId], isFavourite: mutation.result } }
            : medias)
        }
      },
      async (mutation) => {
        // Whether AniList took it is answered, so a refusal is not counted as sent (refusedUpdates.js).
        // Offline again meanwhile: nothing is sent, and it is no refusal either.
        const offline = !!status.value.match(/offline/i)
        if (offline) throw new Error('Went offline before the change was sent')
        // Nor is anything sent with a sign-in AniList refused: the change is kept until the viewer signs in again.
        const took = (answer) => {
          if (!answer && this.tokenDropped(mutation.variables?.token)) throw new Error('AniList refused the sign-in')
          return answer
        }
        // A site that fails says nothing of the change: it is no refusal, and two of those a week apart dropped it.
        const answered = (type, answer) => {
          const isTaken = answer?.isTakenOff || aniListTook(type, answer, { offline })
          if (!isTaken && siteIsFailing(answer)) throw new Error('AniList did not take the change now')
          return took(isTaken)
        }
        took(false)
        if (mutation.type === 'entry') {
          let { variables } = mutation
          if (variables.watched || variables.guessedDates) {
            const live = await this.listEntry(variables)
            // AniList's own refusal counts as one (dropped after 7 days); a site that fails is asked again for as long as it takes.
            if (live?.data?.MediaList === undefined && live?.errors?.length && !siteIsFailing(live)) return took(false)
            if (live?.data?.MediaList === undefined) throw new Error('The list entry could not be read')
            variables = Helper.waitingNow(live.data.MediaList, variables)
            if (!variables) return true // the account is past it already
          }
          return answered('entry', await this.entry(variables, { queued: true, madeAt: mutation.changedAt ?? mutation.queuedAt }))
        }
        else if (mutation.type === 'delete') return answered('delete', await this.delete(mutation.variables, { queued: true, madeAt: mutation.changedAt ?? mutation.queuedAt }))
        else if (mutation.type === 'favourite') {
          const { id, isFavourite } = mutation.variables
          const { wanted, now } = await this.#sendFavourite(id, isFavourite)
          // The list read before this was sent still had the old state.
          if (now === wanted && (this.mutationQueue.waitingFavourite(id)?.variables.isFavourite ?? wanted) === wanted) {
            mediaCache.update((medias) => medias?.[id] ? { ...medias, [id]: { ...medias[id], isFavourite: wanted } } : medias)
          }
          return took(now === wanted)
        }
      },
      (mutation, why) => tellDroppedUpdate('AniList', mutation, why)
    )
  }

  /**
   * Builds and applies an optimistic local cache entry from raw mutation variables, merging with the existing mediaListEntry so unset fields are preserved.
   * Used to update the UI immediately when offline or before the API responds.
   * @param {Record<string, any>} variables The mutation variables from entry()
   * @returns {Promise<Record<string, any> | undefined>} The constructed list entry, or undefined if media not found
   */
  async #applyEntry(variables) {
    const existing = cache.getMedia(variables.id)
    if (!existing) return
    const updatedEntry = {
      ...(existing.mediaListEntry ?? {}),
      status: variables.status ?? existing.mediaListEntry?.status,
      progress: variables.episode ?? existing.mediaListEntry?.progress,
      repeat: variables.repeat ?? existing.mediaListEntry?.repeat,
      score: variables.score !== undefined ? Math.round(Number(variables.score) / 10) : existing.mediaListEntry?.score,
      scoreRaw: variables.score ?? existing.mediaListEntry?.scoreRaw,
      notes: variables.notes ?? existing.mediaListEntry?.notes,
      private: variables.private ?? existing.mediaListEntry?.private,
      ...(variables.customLists ? { customLists: withTicked(existing.mediaListEntry?.customLists, variables.customLists) } : {}),
      updatedAt: Math.floor(Date.now() / 1_000)
    }
    // A date the caller names is the entry's date (the list editor; one with no year clears it). Otherwise today's where the new
    // status asks for one, and what the entry already had is kept: a date is never dropped because this change did not name it.
    const fuzzy = Helper.getFuzzyDate(existing, variables.status)
    for (const key of ['startedAt', 'completedAt']) {
      if (variables[key] !== undefined) updatedEntry[key] = variables[key]?.year ? variables[key] : null
      else updatedEntry[key] = fuzzy[key] ?? existing.mediaListEntry?.[key]
    }
    if (!variables.token) await this.updateListEntry(variables.id, updatedEntry)
    return updatedEntry
  }

  /** @type {Set<number>} */
  queuedMediaIDs = new Set()
  /** @type {Map<number, { promise: Promise, resolve: Function, reject: Function }>} */
  mediaIDHandlers = new Map()
  /**
   * Processes all queued media IDs in a single batch.
   * Resolves or rejects the stored promises when the data is fetched or if an error occurs.
   * Debounced to avoid too frequent requests.
   */
  processQueuedMediaIDs = debounce(async () => {
    const ids = Array.from(this.queuedMediaIDs)
    this.queuedMediaIDs.clear()
    if (!ids.length) return
    let result
    try {
      result = await this.searchAllIDS({ id: ids, anyRating: true, skipCache: true })
    } catch (error) {
      for (const id of ids) {
        const handler = this.mediaIDHandlers.get(id) || {}
        handler?.reject(error)
        this.mediaIDHandlers.delete(id)
      }
      return
    }
    const mediaMap = new Map((result?.data?.Page?.media || []).map(media => [media.id, media]))
    const answered = !!result?.data && !result?.fromFallback && !(result?.errors?.length)
    for (const id of ids) {
      const media = mediaMap.get(id) ?? null
      if (media) this.#missingMediaIds.delete(id)
      else if (answered) {
        this.#missingMediaIds.delete(id)
        this.#missingMediaIds.set(id, Date.now() + 5 * 60_000)
        if (this.#missingMediaIds.size > 500) this.#missingMediaIds.delete(this.#missingMediaIds.keys().next().value)
      }
      const handler = this.mediaIDHandlers.get(id) || {}
      handler?.resolve(media)
      this.mediaIDHandlers.delete(id)
    }
    debug('Processed media IDs successfully:', ids)
  }, 1_500)

  /**
   * Returns a Promise for a given AniList media ID.
   * Deduplicates multiple requests for the same ID, returning the same promise.
   *
   * @param {number} id - AniList media ID
   * @returns {Promise<import('./al.d.ts').Media | null>}
   */
  requestMediaID(id) {
    debug(`Requesting media ID: ${id}`, `Current queue: ${Array.from(this.queuedMediaIDs)}`)
    // Offline or during an AniList outage there is nothing to ask: callers read what mediaCache already holds.
    if (status.value.match(/offline/i)) return Promise.resolve(null)
    const missingUntil = this.#missingMediaIds.get(id)
    if (missingUntil && missingUntil > Date.now()) return Promise.resolve(null)
    if (missingUntil) this.#missingMediaIds.delete(id)
    if (this.mediaIDHandlers.get(id)?.promise) return this.mediaIDHandlers.get(id).promise
    let resolveFn, rejectFn
    const promise = new Promise((resolve, reject) => { resolveFn = resolve; rejectFn = reject })
    this.mediaIDHandlers.set(id, { promise, resolve: resolveFn, reject: rejectFn })
    this.queuedMediaIDs.add(id)
    this.processQueuedMediaIDs()
    return promise
  }

  /**
   * Fallback search using mediaCache if the network/API fails (an AniList outage included): only what the app already loaded.
   * @param {object} variables - The query variables.
   * @param {boolean} [single=false] - Whether to return a single media object or a paged result.
   * @returns {Promise<import('./al.d.ts').Media | { data: { Page: { pageInfo: { hasNextPage: boolean }, media: import('./al.d.ts').Media[] } } }>}
   */
  fallbackSearch (variables, single = false) {
    debug('AniList search failed, falling back to searching the mediaCache...')
    let media = Object.values(mediaCache.value || {})

    if (single) {
      media = media.filter(_media => !(variables.id && _media.id !== variables.id) && !(variables.idMal && _media.idMal !== variables.idMal))
    } else {
      media = media.filter(_media => {
        if (variables.id && !variables.id.includes(_media.id)) return false
        if (variables.idMal && !variables.idMal.includes(_media.idMal)) return false
        if ([variables.id_not].flat().includes(_media.id)) return false // one id or several, as AniList takes them
        if (_media.idMal && [variables.idMal_not].flat().includes(_media.idMal)) return false

        if ((variables.onList === true && !_media.mediaListEntry) || (variables.onList === false && _media.mediaListEntry)) return false
        if (variables.isAdult === false && _media.isAdult) return false

        if (variables.status && !variables.status.includes(_media.status)) return false
        if (variables.status_not && variables.status_not.includes(_media.status)) return false

        if (variables.season && _media.season !== variables.season) return false
        if (variables.year && _media.seasonYear !== variables.year) return false

        if (variables.format && !variables.format.includes(_media.format)) return false
        if (variables.format_not && variables.format_not.includes(_media.format)) return false
        if (_media.format === 'MUSIC') return false

        if (variables.genre && !variables.genre.some(genre => _media.genres?.includes(genre))) return false
        if (variables.genre_not && variables.genre_not.some(genre => _media.genres?.includes(genre))) return false

        if (variables.tag && !variables.tag.some(tag => _media.tags?.some(mediaTag => mediaTag.name === tag))) return false
        if (variables.tag_not && variables.tag_not.some(tag => _media.tags?.some(mediaTag => mediaTag.name === tag))) return false

        if (variables.search) {
          const searchText = variables.search.toLowerCase()
          const titles = [_media.title?.romaji, _media.title?.english, _media.title?.native, _media.title?.userPreferred, ...(_media.synonyms || [])].filter(Boolean).map(t => t.toLowerCase())
          if (!titles.some(t => t.includes(searchText))) return false
        }
        return true
      })
    }

    if (variables.sort) {
      media.sort((a, b) => {
        switch (variables.sort) {
          case 'TRENDING_DESC':
            return (b.popularity || 0) - (a.popularity || 0)
          case 'POPULARITY_DESC':
            return (b.popularity ?? b.stats?.scoreDistribution?.reduce((acc, score) => acc + (score.amount || 0), 0) ?? 0) - (a.popularity ?? a.stats?.scoreDistribution?.reduce((acc, score) => acc + (score.amount || 0), 0) ?? 0)
          case 'TITLE_ROMAJI':
            return (a.title?.romaji || a.title?.userPreferred || '').localeCompare(b.title?.romaji || b.title?.userPreferred || '')
          case 'SCORE_DESC':
            return (b.averageScore || 0) - (a.averageScore || 0)
          case 'START_DATE_DESC':
            return ((b.startDate?.year || 0) * 10_000 + (b.startDate?.month || 0) * 100 + (b.startDate?.day || 0)) - ((a.startDate?.year || 0) * 10_000 + (a.startDate?.month || 0) * 100 + (a.startDate?.day || 0))
          case 'FINISHED_ON_DESC':
            return (b.mediaListEntry?.completedAt ? (b.mediaListEntry.completedAt.year || 0) * 10_000 + (b.mediaListEntry.completedAt.month || 0) * 100 + (b.mediaListEntry.completedAt.day || 0) : 0) - (a.mediaListEntry?.completedAt ? (a.mediaListEntry.completedAt.year || 0) * 10_000 + (a.mediaListEntry.completedAt.month || 0) * 100 + (a.mediaListEntry.completedAt.day || 0) : 0)
          case 'STARTED_ON_DESC':
            return (b.mediaListEntry?.startedAt ? (b.mediaListEntry.startedAt.year || 0) * 10_000 + (b.mediaListEntry.startedAt.month || 0) * 100 + (b.mediaListEntry.startedAt.day || 0) : 0) - (a.mediaListEntry?.startedAt ? (a.mediaListEntry.startedAt.year || 0) * 10_000 + (a.mediaListEntry.startedAt.month || 0) * 100 + (a.mediaListEntry.startedAt.day || 0) : 0)
          case 'UPDATED_TIME_DESC':
            return (b.mediaListEntry?.updatedAt || 0) - (a.mediaListEntry?.updatedAt || 0)
          case 'PROGRESS_DESC':
            const getSortValue = (media) => {
              const progress = media?.mediaListEntry?.progress ?? 0
              const totalEpisodes = media?.episodes ?? getMediaMaxEp(media) ?? 0
              if (progress === 0) return Infinity
              if (totalEpisodes === 0) return -progress
              const distance = totalEpisodes - progress
              return distance <= 0 ? -Infinity : distance
            }
            return getSortValue(a) - getSortValue(b)
          case 'USER_SCORE_DESC': // doesn't exist, AniList uses SCORE_DESC for both MediaSort and MediaListSort.
            return (b.mediaListEntry?.score || 0) - (a.mediaListEntry?.score || 0)
          default:
            return 0
        }
      })
    }

    const perPage = variables.perPage || 50
    const start = ((variables.page || 1) - 1) * perPage
    const end = start + perPage
    // `fromFallback`: shown in place of AniList's answer, never stored as one (cache.js cacheEntry). Stored for the query's 75-100
    // minutes, an empty fallback after a burst of refusals kept Home's rows at "Nothing here." even after a restart (2026-11-10).
    if (single) return Promise.resolve({ data: { Media: media[0] || null }, fromFallback: true })
    return Promise.resolve({
      data: {
        Page: {
          pageInfo: { hasNextPage: end < media.length },
          media: media.slice(start, end)
        }
      },
      fromFallback: true
    })
  }
}

export const anilistClient = new AnilistClient()