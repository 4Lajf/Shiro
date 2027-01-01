import { writable } from 'simple-store-svelte'
import { malTook, malRefused } from '@/modules/providers/lib/refusedUpdates.js'
import { tellDroppedUpdate } from '@/modules/providers/lib/refusedUpdateNotice.js'
import Bottleneck from 'bottleneck'

import { malToken, refreshMalToken, settings } from '@/modules/settings.js'
import { MAL_REFRESH_LATER, MAL_REFRESH_RETRY_MS, createAskAgain, isMalListPage, hasMalList } from '@/modules/providers/signInVerdict.js'
import { mergeSavedEntry, siteIsFailing } from '@/modules/providers/listSyncRules.js'
import { sortMalList } from '@/modules/providers/malListSort.js'
import { LIST_NOT_LOADED } from '@/modules/providers/userListAnswer.js'
import { cache, caches, mediaCache } from '@/modules/cache.js'
import { sleep, uniqueStore } from '@/modules/util.js'
import { printError, status } from '@/modules/networking.js'
import { MutationQueue } from '@/modules/providers/lib/mutationqueue.js'
import { createWriteLine } from '@/modules/providers/lib/writeLine.js'
import { alreadyHolds, afterNoAnswer } from '@/modules/providers/lib/changes.js'
import Helper from '@/modules/providers/helper.js'
import Debug from 'debug'
const debug = Debug('ui:myanimelist')
const trace = Debug('net:myanimelist')

export const clientID = atob('NzlmYzkzYWU3MTZjNjBmZjc1ZDczNDRkMTUwZTE4Mzk=') // app type MUST be set to other, do not generate a seed.

const queryFields =  [
  'synopsis',
  'alternative_titles',
  'mean',
  'rank',
  'popularity',
  'num_list_users',
  'num_scoring_users',
  'related_anime',
  'media_type',
  'num_episodes',
  'status',
  'my_list_status{status,score,num_episodes_watched,is_rewatching,updated_at,start_date,finish_date,num_times_rewatched,comments}',
  'start_date',
  'end_date',
  'start_season',
  'broadcast',
  'studios',
  'authors{first_name,last_name}',
  'source',
  'genres',
  'average_episode_duration',
  'rating'
]

/** Edits within this window share one list refresh (#scheduleListRefresh). */
const LIST_REFRESH_GAP_MS = 5_000

/** MyAnimeList's fields of a list entry, as its list answers them. */
const STATUS_FIELDS = ['status', 'score', 'num_episodes_watched', 'is_rewatching', 'updated_at', 'start_date', 'finish_date', 'num_times_rewatched', 'comments']
/** An entry as MyAnimeList has it after a save: what was sent, and over it what it answered. `at`: when the change was made */
function savedStatus ({ num_watched_episodes, ...sent }, answer, at = Date.now()) {
  return {
    ...sent,
    ...(num_watched_episodes != null ? { num_episodes_watched: num_watched_episodes } : {}),
    updated_at: new Date(at).toISOString(),
    ...Object.fromEntries(STATUS_FIELDS.filter((field) => answer?.[field] != null).map((field) => [field, answer[field]]))
  }
}

/** Milliseconds until a failed request is sent again; null after three more tries. Only a 429 holds the others (`limiter`). @param {any} error @param {number} retryCount */
function retryMs (error, retryCount) {
  if (retryCount >= 3) return null
  if (error?.status === 429) {
    const after = Number(error?.headers?.get?.('retry-after'))
    return ((Number.isFinite(after) && after > 0 ? Math.min(after, 300) : 5) + 1) * 1_000
  }
  return (error?.status >= 500 && error?.status <= 504 ? 1_000 : 2_000) * (retryCount + 1)
}
/** Whether a list was read from MyAnimeList just now: the stored one is shown, and nothing is decided or sent by it. */
const isJustRead = (lists) => hasMalList(lists) && !lists.fromStale
const seconds = (date) => Math.floor(Date.parse(date || '') / 1_000) || 0

class MALClient {
  limiter = new Bottleneck({
    reservoir: 20,
    reservoirRefreshAmount: 20,
    reservoirRefreshInterval: 4 * 1_000,
    maxConcurrent: 2,
    minTime: 1_000
  })

  rateLimitPromise = null

  #listPromise = Promise.resolve()

  /** In-flight getUserLists promises keyed by sort — prevents duplicate full-list fetches. */
  #userListsInflight = new Map()

  /** @type {import('simple-store-svelte').Writable<ReturnType<MALClient['getUserLists']>>} */
  userLists = writable()

  mutationQueue = new MutationQueue('syncQueueMal', !!malToken)

  userID = malToken

  constructor () {
    debug('Initializing MyAnimeList Client for ID ' + this.userID?.viewer?.data?.Viewer?.id)
    this.limiter.on('failed', async (error, jobInfo) => {
      if (status.value.match(/offline/i)) throw new Error('Failed making request to MyAnimeList, network is offline... not retrying')
      // At most three retries per request: without a cap a failing request is retried forever.
      const time = retryMs(error, jobInfo?.retryCount ?? 0)
      if (error?.status === 429 && !this.rateLimitPromise) this.rateLimitPromise = sleep(retryMs(error, 0)).then(() => { this.rateLimitPromise = null })
      if (jobInfo?.args?.[0]?.ownRetry) return // asked again, and said, by who sent it (`#writes`)
      if (time == null) printError('Search Failed', 'Failed making request to MyAnimeList!\nTry again in a minute.\n', error)
      else return time
    })

    if (this.userID?.viewer?.data?.Viewer) {
      // Changes waiting in the queue are sent whenever the list was read, the one at the start included: they can be from an earlier session.
      const flushWaiting = (lists) => { if (isJustRead(lists) && this.mutationQueue.hasPending) this.#flushMutationQueue() }
      this.userLists.value = this.getUserLists({ sort: 'list_updated_at' })
      this.userLists.value.then(flushWaiting).catch(error => debug('Failed to get user lists on init:', error))
      //  update userLists every 15 mins
      setInterval(async () => {
        this.getUserLists({ sort: 'list_updated_at' }).then(updatedLists => {
          if (!isJustRead(updatedLists)) return debug('The scheduled list read failed: the list the app has is kept')
          this.userLists.value = Promise.resolve(updatedLists) // no need to have userLists await the entire query process while we already have previous values, (it's awful to wait 15+ seconds for the query to succeed with large lists)
          flushWaiting(updatedLists)
        }).catch(error => debug('Failed to update user lists at the scheduled interval, this is likely a temporary connection issue:', error))
      }, 1_000 * 60 * 15)
      // update userLists and flush queued offline mutations when back online
      uniqueStore(status).subscribe(value => {
        if (value !== 'online') return
        debug(`Back online${this.mutationQueue.hasPending ? ' with pending mutations' : ''}, refreshing user lists`)
        this.getUserLists({ sort: 'list_updated_at' }).then(updatedLists => {
          if (isJustRead(updatedLists)) this.userLists.value = Promise.resolve(updatedLists)
          else debug('The list read after coming online failed: the list the app has is kept')
          flushWaiting(updatedLists)
        }).catch(error => debug('Failed to refresh user lists after coming online:', error))
      })
    } else {
      uniqueStore(status).subscribe(value => {
        if (value !== 'online' || !this.mutationQueue.hasPending) return
        debug('Back online with pending mutations, flushing mutation queue...')
        this.#flushMutationQueue()
      })
      // What an earlier session left waiting for linked MyAnimeList profiles is sent at the start too, and tried again every 15 mins.
      const flushWaiting = () => { if (!status.value.match(/offline/i) && this.mutationQueue.hasPending) this.#flushMutationQueue() }
      setTimeout(flushWaiting, 0)
      setInterval(flushWaiting, 1_000 * 60 * 15).unref?.()
    }
  }

  /**
   * @param {Record<string, any>} query
   * @param {Record<string, any>} body
   * @returns {Promise<import('../myanimelist/mal.d.ts').Query<any>>}
   */
  malRequest (query, body = {}) {
    /** @type {RequestInit} */
    const options = {
      method: `${query.type}`,
      headers: {
        'Authorization': `Bearer ${query.eToken ? query.eToken : query.token ? query.token : (this.userID?.token || '')}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    }
    if (Object.keys(body).length > 0) {
      options.body = new URLSearchParams(body)
    }
    return query.direct ? this.#request(query, options) : this.handleRequest(query, options)
  }

  failedRefresh = []
  // A refresh MyAnimeList gave no answer to (offline, busy) is no verdict on the sign-in: tried again after a minute, never stored.
  refreshAgain = createAskAgain({ pauseMs: MAL_REFRESH_RETRY_MS })
  // A sign-in marked "sign in again" is asked about once more per start: a mark made by a bad moment undoes itself.
  secondLooks = new Set()
  numberOfQueries = 0

  /**
   * @param {Record<string, any>} query `direct`: sent without waiting for a turn, for a request made by one that holds its turn
   *   (the refresh): with both turns held by requests waiting for theirs, nothing was sent any more until a restart
   * @param {Record<string, any>} options
   * @returns {Promise<import('../myanimelist/mal.d.ts').Query<any>>}
   */
  #request = async (query, options) => {
    for (let tokenAttempt = 0; tokenAttempt < 2; tokenAttempt++) {
      await this.rateLimitPromise
      trace(`[${this.numberOfQueries}] requesting`, `query: ${JSON.stringify({ ...query, token: query.token ? '[redacted]' : undefined, eToken: query.eToken ? '[redacted]' : undefined })}`, `options: ${JSON.stringify({ ...options, headers: { ...options.headers, Authorization: options.headers?.Authorization ? '[redacted]' : undefined } })}`)
      this.numberOfQueries++
      let res = {}
      const signIn = query.token ? query.token : this.userID?.token
      if (!query.eToken && (!signIn || this.failedRefresh.includes(signIn))) return {}
      // A sign-in marked "sign in again": nothing is sent with it, except one more refresh per start (a minute apart while
      // MyAnimeList gives no answer). MyAnimeList takes the refresh: the mark is gone (settings.js refreshMalToken).
      const marked = !query.eToken && !query.token && !!this.userID?.reauth
      if (marked && (this.secondLooks.has(signIn) || !this.userID?.refresh || this.refreshAgain.waiting(signIn))) return {}
      try {
        const due = tokenAttempt === 0 && (marked || (!query.eToken && (Math.floor(Date.now() / 1_000) >= ((query.token ? query.refresh_in : this.userID?.refresh_in) || 0))))
        if (due && !this.refreshAgain.waiting(signIn)) {
          const oauth = await this.refreshToken(query)
          if (oauth) {
            if (query.token) query.token = oauth.access_token
            options.headers = {
              'Authorization': `Bearer ${oauth.access_token}`,
              'Content-Type': 'application/x-www-form-urlencoded'
            }
          } else if (oauth !== null || marked) return {}
          // else: MyAnimeList gave no answer about the sign-in; this request goes with the token it has.
        }
        res = await fetch(`https://api.myanimelist.net/v2/${query.path}`, { ...options, signal: options.signal || AbortSignal.timeout(45_000) })
      } catch (e) {
        if (!res || res.status !== 404) throw e
      }
      if (!res?.ok && (res?.status === 429 || (res?.status >= 500 && res?.status <= 504))) {
        throw res
      }
      let json = null
      try {
        if (typeof res?.text === 'function') {
          const rawText = await res.text()
          if (!rawText || !rawText.trim()) {
            json = res?.ok ? { deleted: true } : null
          } else {
            json = JSON.parse(rawText)
          }
        } else {
          json = await res.json()
        }
      } catch (error) {
        if (res?.ok) printError('Search Failed', 'Failed making request to MyAnimeList!\nTry again in a minute.\n', error)
      }
      let retryWithNewToken = false
      if (!res?.ok && res?.status !== 404) {
        if (json) {
          for (const error of json?.errors || [json?.error] || []) {
            let code = error
            switch (error) {
              case 'forbidden':
                code = 403
                break
              case 'invalid_token':
                code = 401
                if (tokenAttempt > 0 || this.refreshAgain.waiting(signIn)) return {}
                const oauth = await this.refreshToken(query)
                if (oauth) {
                  if (query.token) query.token = oauth.access_token
                  options.headers = {
                    'Authorization': `Bearer ${oauth.access_token}`,
                    'Content-Type': 'application/x-www-form-urlencoded'
                  }
                  retryWithNewToken = true
                  break
                } else return {}
              case 'invalid_content':
                code = 422
                break
              default:
                code = res?.status
            }
            if (retryWithNewToken) break
            printError('Search Failed', 'Failed making request to MyAnimeList!\nTry again in a minute.\n', code)
          }
        } else {
          printError('Search Failed', 'Failed making request to MyAnimeList!\nTry again in a minute.\n', res)
        }
      }
      if (retryWithNewToken) continue
      if (!res?.ok && res?.status && json && typeof json === 'object' && !Array.isArray(json) && json.status == null) {
        return { ...json, status: res.status }
      }
      return json || (!res?.ok && res?.status ? { error: 'request_failed', status: res.status } : json)
    }
    return {}
  }

  handleRequest = this.limiter.wrap(this.#request)

  /** Refreshes running or done, by the sign-in they replaced: a refresh can be made once, and requests overlap. */
  #refreshes = new Map()
  #refreshOnce (signIn) {
    if (!this.#refreshes.has(signIn)) {
      this.#refreshes.set(signIn, refreshMalToken(signIn).then((oauth) => {
        if (!oauth || oauth === MAL_REFRESH_LATER) this.#refreshes.delete(signIn)
        return oauth
      }, (error) => {
        this.#refreshes.delete(signIn)
        throw error
      }))
    }
    return this.#refreshes.get(signIn)
  }

  async refreshToken(query) {
    const signIn = query.token ? query.token : this.userID?.token
    if (!signIn) return null
    let oauth
    try {
      oauth = await this.#refreshOnce(signIn) // refresh authorization token as it typically expires every 31 days. Refresh token also expires every 31 days, so we refresh every two weeks.
    } catch (error) {
      // The request itself failed (no network): no answer about the sign-in either.
      this.refreshAgain.noAnswer(signIn)
      throw error
    }
    if (oauth === MAL_REFRESH_LATER) {
      this.refreshAgain.noAnswer(signIn)
      return null
    }
    this.refreshAgain.answered(signIn)
    this.secondLooks.add(signIn)
    if (oauth) {
      if (!query.token) {
        this.userID = malToken || (this.userID ? { ...this.userID, token: oauth.access_token, refresh: oauth.refresh_token, reauth: false } : null)
      }
      return oauth
    }
    const failedToken = query.token ? query.token : this.userID?.token
    if (failedToken) this.failedRefresh.push(failedToken)
    return oauth
  }

  /** @param {any} media @param {Record<string, any>} variables @param {{ madeAt?: number, heldAt?: number }} [o] as for `entry` */
  async malEntry (media, variables, o) {
    variables.idMal = media.idMal
    const res = await this.entry(variables, o)
    if (!variables.token && res?.data?.SaveMediaListEntry && res?.refusedBySite !== true) {
      mediaCache.update(medias => ({ ...medias, [media.id]: { ...(medias[media.id] || media), mediaListEntry: mergeSavedEntry(medias[media.id]?.mediaListEntry, res.data.SaveMediaListEntry) } }))
    }
    return res
  }

  /** Goes up with every change of the signed-in account's list MyAnimeList took: a list read across one may lack it. */
  #edits = 0
  /** The changes themselves, by MyAnimeList id: the fields saved since this start, null for a show taken off. @type {Map<number, { edit: number, id: number, saved: Record<string, any> | null }>} */
  #edited = new Map()
  #listRefreshTimer = null
  /**
   * MyAnimeList took a change: it is put on the list the app holds at once. AniList's answers are filled from that list, and until the
   * next read they put the entry from before the change back on the show.
   * @param {number|string} idMal @param {Record<string, any> | null} saved @param {number} [id] the show's AniList id
   * @param {{ isWaiting?: boolean }} [o] `isWaiting`: it is still to be sent, so the stored list, which is what MyAnimeList has, is left alone
   */
  #listChanged (idMal, saved, id, { isWaiting = false } = {}) {
    const key = Number(idMal)
    const before = this.#edited.get(key)?.saved
    const since = this.#edits++
    this.#edited.delete(key) // the newest last
    this.#edited.set(key, { edit: this.#edits, id, saved: saved && { ...before, ...saved } })
    this.userLists.value = Promise.resolve(this.userLists.value).then((lists) => hasMalList(lists)
      ? { ...lists, data: { ...lists.data, MediaList: this.#withEdits(lists.data.MediaList, since) } }
      : lists)
    if (isWaiting) return
    this.#storing = this.#storing.then(async () => {
      const list = await this.#storedList()
      if (list) await this.#storeList(this.#putOn(list, key, { id, saved }))
    }).catch((error) => debug('The stored list could not take a change:', error))
  }

  /**
   * A change that waits in the queue (made offline, or while MyAnimeList fails) is on the list shown at once.
   * @param {Record<string, any>} variables @param {{ isDelete?: boolean }} [o]
   */
  showWaiting (variables, { isDelete = false } = {}) {
    this.#listChanged(variables.idMal, isDelete ? null : savedStatus(this.#asSent(variables).updateData), variables.id, { isWaiting: true })
  }

  /** Writes to the stored list, one after the other. */
  #storing = Promise.resolve()
  /** In the account's own storage, and named by the account besides. */
  #listKey () {
    return `myanimelist:${this.userID?.viewer?.data?.Viewer?.id ?? ''}`
  }

  /** @param {any[]} list as MyAnimeList has it, the last changed first */
  async #storeList (list) {
    const MediaList = list.map(({ node: { synopsis, ...node }, ...row }) => ({ ...row, node })) // the longest text of a row, which nothing shows
    await cache.cacheEntry(caches.USER_LISTS, this.#listKey(), {}, { data: { MediaList } }, Date.now(), { own: true })
  }

  /** @returns {Promise<any[] | null>} */
  async #storedList () {
    const list = (await cache.cachedEntry(caches.USER_LISTS, this.#listKey(), true))?.data?.MediaList
    return Array.isArray(list) ? list : null
  }

  /**
   * In place of a list that could not be read: the one read last, with the changes still waiting to be sent on it. `fromStale` says so.
   * @param {Record<string, any>} vars
   */
  async #unreadLists (vars) {
    try {
      await this.#storing
      const list = await this.#storedList()
      if (list) {
        for (const { type, mediaId, variables, changedAt, queuedAt } of this.mutationQueue.waitingOwn) {
          this.#putOn(list, Number(mediaId), { id: variables.id, saved: type === 'delete' ? null : savedStatus(this.#asSent(variables).updateData, null, changedAt ?? queuedAt) })
        }
        return { data: { MediaList: sortMalList(list, vars.originalSort || vars.sort) }, fromStale: true }
      }
    } catch (error) {
      debug('The stored list could not be read:', error)
    }
    return { errors: [{ message: LIST_NOT_LOADED }] }
  }

  /** A list with the changes made after `since` on it. @param {any[]} list @param {number} since @param {boolean} [newestFirst] */
  #withEdits (list, since, newestFirst = true) {
    const out = [...list]
    for (const [idMal, edited] of this.#edited) if (edited.edit > since) this.#putOn(out, idMal, edited, newestFirst)
    return out
  }

  /** One show's change put on a list, which it changes. @param {any[]} out @param {number} idMal @param {{ id?: number, saved: Record<string, any> | null }} change */
  #putOn (out, idMal, { id, saved }, newestFirst = true) {
    const at = out.findIndex(({ node }) => node?.id === idMal)
    const [row] = at === -1 ? [] : out.splice(at, 1)
    if (!saved || (!row && !saved.status)) return out
    const media = row ? null : cache.getMedia(id)
    const node = row?.node || { id: idMal, title: media?.title?.userPreferred || media?.title?.romaji || '', num_episodes: media?.episodes || 0 }
    out.splice(newestFirst || at === -1 ? 0 : at, 0, { ...row, node: { ...node, my_list_status: { ...node.my_list_status, ...saved } } })
    return out
  }

  /**
   * Re-read the whole list once, LIST_REFRESH_GAP_MS after the last of a run of edits (each read pages the full list, 1,000 rows a
   * request): marking five episodes in a row costs one download, not five. The value is set only when the read succeeds.
   */
  #scheduleListRefresh () {
    clearTimeout(this.#listRefreshTimer)
    this.#listRefreshTimer = setTimeout(async () => {
      try {
        const lists = await this.getUserLists({ sort: 'list_updated_at' }, true) // awaited first: no re-render while it loads
        if (isJustRead(lists)) this.userLists.value = Promise.resolve(lists)
      } catch (error) {
        debug('Failed to refresh user lists after an edit:', error)
      }
    }, LIST_REFRESH_GAP_MS)
    this.#listRefreshTimer.unref?.()
  }

  /** @returns {Promise<import('../myanimelist/mal.d.ts').Query<{ MediaList: import('../myanimelist/mal.d.ts').MediaList }>>} */
  async getUserLists (variables, skipList = false) {
    debug('Getting user lists')
    if (!skipList) await this.#listPromise
    const limit = 1_000 // max possible you can fetch
    const vars = { ...variables }

    // Check and replace specific sort values
    const customSorts = ['list_start_date_nan', 'list_finish_date_nan', 'list_progress_nan']
    if (customSorts.includes(vars.sort)) {
      vars.originalSort = vars.sort
      vars.sort = 'list_updated_at'
    }
    const accountId = this.userID?.viewer?.data?.Viewer?.id ?? ''
    const inflightKey = `${accountId}:${vars.sort || 'list_updated_at'}:${vars.originalSort || ''}`
    if (!skipList && this.#userListsInflight.has(inflightKey)) return this.#userListsInflight.get(inflightKey)

    const job = (async () => {
      try {
        const edits = this.#edits
        let offset = 0
        let allMediaList = []
        let hasNextPage = true
        while (hasNextPage) {
          const query = {
            type: 'GET',
            path: `users/@me/animelist?fields=${queryFields}&nsfw=true&limit=${limit}&offset=${offset}&sort=${vars.sort}`
          }
          const res = await this.malRequest(query)
          // A later page failing would otherwise drop every row already fetched (the list would read as emptied): the refresh fails
          // instead and the caller keeps the list it had.
          if (!isMalListPage(res) && offset > 0) throw new Error(`MyAnimeList list page at offset ${offset} failed`)
          // A first page that failed is a failed read, never an empty list (the viewer's list looked emptied, with no error): the answer
          // says so, the callers keep the list they had, and the list is asked for again (helper.js userLists, listRecovery.js).
          if (!isMalListPage(res)) return await this.#unreadLists(vars)
          allMediaList = allMediaList.concat(res.data)

          if ((res?.data?.length < limit) || !res?.data) {
            hasNextPage = false
          } else {
            offset += limit
          }
        }
        // A change made while it was read may be missing from it.
        if (edits !== this.#edits) allMediaList = this.#withEdits(allMediaList, edits, vars.sort === 'list_updated_at')
        if (vars.sort === 'list_updated_at') {
          const list = [...allMediaList] // before it is put in another order
          this.#storing = this.#storing.then(() => this.#storeList(list)).catch((error) => debug('The list could not be stored:', error))
        }
        // Custom sorting based on original vars.sort value
        sortMalList(allMediaList, vars.originalSort)
        // MyAnimeList's list holds no AniList shows: its entries are put on the shows the app already has.
        cache.fillListEntries({ data: { MediaList: allMediaList } })

        return { data: { MediaList: allMediaList } }
      } catch (error) {
        // Answered like a first page that failed, never thrown: `userLists` holds this promise, and everything filled from it (every
        // AniList answer, cache.js) failed with it while MyAnimeList was down.
        debug('The list could not be read:', error)
        return await this.#unreadLists(vars)
      } finally {
        if (this.#userListsInflight.get(inflightKey) === job) this.#userListsInflight.delete(inflightKey)
      }
    })()
    if (!skipList) this.#userListsInflight.set(inflightKey, job)
    return job
  }

  /**
   * Reads the viewer's (or a linked MAL profile's) list status for a single anime. `null` is MyAnimeList's own answer that the show
   * is not on the list; a read that failed throws, so no caller takes it for an empty entry and writes over the real one.
   * @param {number|string} idMal
   * @param {{ token?: string, refresh_in?: number, ownRetry?: boolean }} [opts] `ownRetry`: who asks tries again itself
   * @returns {Promise<{ status: string, progress: number, score: number, repeat: number, updatedAt?: number } | null>}
   */
  async getAnimeListStatus (idMal, { token, refresh_in, ownRetry } = {}) {
    if (!idMal) return null
    const res = await this.malRequest({
      type: 'GET',
      path: `anime/${encodeURIComponent(String(idMal))}?fields=my_list_status{status,score,num_episodes_watched,is_rewatching,num_times_rewatched,start_date,finish_date,comments,updated_at}`,
      ...(token ? { token, refresh_in } : {}),
      ...(ownRetry ? { ownRetry } : {})
    })
    if (res?.error !== 'not_found' && (malRefused(res) || Number(res.id) !== Number(idMal))) throw Object.assign(new Error('MyAnimeList gave no answer about this list entry'), res?.status ? { status: res.status } : {})
    const st = res?.my_list_status
    if (!st || typeof st !== 'object') return null
    const parseMalDate = (raw) => {
      const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(String(raw || '').trim())
      if (!m) return undefined
      return {
        year: Number(m[1]),
        month: m[2] ? Number(m[2]) : undefined,
        day: m[3] ? Number(m[3]) : undefined
      }
    }
    const startedAt = parseMalDate(st.start_date)
    const completedAt = parseMalDate(st.finish_date)
    return {
      status: st.is_rewatching ? 'REPEATING' : Helper.statusMap(st.status),
      progress: Number(st.num_episodes_watched) || 0,
      score: Number(st.score) || 0,
      repeat: Number(st.num_times_rewatched ?? st.number_times_rewatched) || 0,
      ...(startedAt ? { startedAt } : {}),
      ...(completedAt ? { completedAt } : {}),
      ...(st.comments !== undefined ? { notes: st.comments } : {}),
      ...(seconds(st.updated_at) ? { updatedAt: seconds(st.updated_at) } : {})
    }
  }

  /** @returns {Promise<import('../myanimelist/mal.d.ts').Query<{ Viewer: import('../myanimelist/mal.d.ts').Viewer }>>} */
  async viewer (token, { direct = false } = {}) {
    debug('Getting viewer')
    const query = {
      type: 'GET',
      path: 'users/@me',
      eToken: token,
      direct
    }
    const res = await this.malRequest(query)
    const viewer = { data: { Viewer: res } }
    if (viewer?.data?.Viewer && !viewer?.data?.Viewer?.picture) {
      viewer.data.Viewer.picture = 'https://cdn.myanimelist.net/images/kaomoji_mal_white.png' // set default image if user doesn't have an image, viewer doesn't return the default image if none is set for whatever reason...
    }
    return viewer
  }

  /**
   * @param {Record<string, any>} variables
   * @param {{ queued?: boolean, madeAt?: number, heldAt?: number }} [o] `queued`: sent from the queue of changes made offline; `madeAt`: when
   *   the viewer made it; `heldAt`: `updatedAt` of the account's entry, read just now (0: it has none)
   */
  async entry (variables, { queued = false, madeAt = Date.now(), heldAt } = {}) {
    if (!variables?.idMal) {
      return { data: null, error: 'not_found', status: 404, refusedBySite: true }
    }
    debug(`Updating entry for ${variables.idMal}`)

    if (status.value.match(/offline/i) && settings.value.offlineSync) {
      debug(`We are offline and offline syncing is enabled, queuing entry update for media ${variables.idMal}`)
      const progressBefore = this.mutationQueue.getProgressBefore(variables.idMal, variables.token)
        ?? (!variables.token && variables.id != null ? cache.getMedia(variables.id)?.mediaListEntry?.progress : null)
        ?? null
      const isWaiting = this.mutationQueue.enqueue('entry', variables.idMal, variables, null, progressBefore, false, { madeAt })
      if (isWaiting && !variables.token) this.showWaiting(variables)
      return this.#asSent(variables).entryData
    }
    const res = await this.#inLine({ type: 'entry', change: variables, madeAt, queued, heldAt })
    if (res && !res.refusedBySite && !res.errors && !res.isTakenOff) this.mutationQueue.sent('entry', variables.idMal, variables, { isOwn: queued, madeAt })
    return res
  }

  /** The changes of each show, sent in the order they were made (writeLine.js). */
  #writes = createWriteLine({
    send: (write) => this.#send(write),
    waitOf: (error, tries) => status.value.match(/offline/i) ? null : retryMs(error, tries),
    isRefused: (type, answer) => !malTook(type, answer)
  })
  /**
   * A save or removal that failed is answered with `errors`, as AniList's client does: whoever asked tells the viewer. The queue gets the
   * failure itself, which is no refusal there.
   * @param {{ type: 'entry' | 'delete', change: Record<string, any>, madeAt: number, queued: boolean, heldAt?: number }} write
   */
  #inLine (write) {
    return this.#writes.add(`${write.change.token || ''}:${write.change.idMal}`, write).catch((error) => {
      if (!status.value.match(/offline/i)) printError('Search Failed', 'Failed making request to MyAnimeList!\nTry again in a minute.\n', error)
      if (write.queued) throw error
      return { data: null, errors: [{ message: String(error?.message || error?.statusText || error), status: error?.status }] }
    })
  }

  /**
   * One try. A change that got no answer the time before may have been taken all the same, and another device may have changed the show
   * since, so the account is asked first: it is not sent blindly over something newer.
   */
  async #send ({ type, change, items, ownAt, sending }) {
    const { idMal, token, refresh_in } = change
    let variables = change
    // Changes laid over each other can name dates only for an entry without any.
    if (items.some((item) => item.sent.length) || (items.length > 1 && (change.watched || change.guessedDates))) {
      const live = await this.getAnimeListStatus(idMal, { token, refresh_in, ownRetry: true })
      const isByPlayback = !!change.watched
      if (type === 'entry' && (isByPlayback || change.guessedDates)) variables = Helper.waitingNow(live, change) // playback goes by its own rules
      const isSame = (entry, sent) => type === 'entry' && alreadyHolds(entry, this.#asKept(sent), 'score')
      if (type === 'delete' ? !live : live && (!variables || isSame(live, variables))) return this.#took(type, variables || change, live)
      const { taken, isNewer } = afterNoAnswer(live, { items, ownAt, isSame })
      if (taken.length) return { taken, answer: this.#took(type, taken.at(-1).change, live) }
      if (isNewer && !isByPlayback) {
        if (!token) this.#scheduleListRefresh()
        return type === 'delete' ? { error: 'changed_elsewhere' } : { ...this.#asSent(variables).entryData, refusedBySite: true, error: 'changed_elsewhere' }
      }
    }
    sending(variables)
    return type === 'delete' ? this.#sendDelete(variables) : this.#sendEntry(variables)
  }

  /** What MyAnimeList can have of a change: no cleared date, no private mark and no custom lists. */
  #asKept (variables) {
    const { startedAt, completedAt, notes } = this.#asSent(variables).entryData.data.SaveMediaListEntry
    return { ...variables, startedAt, completedAt, notes, private: undefined, customLists: undefined }
  }

  /** What MyAnimeList turned out to have taken already. */
  #took (type, variables, live) {
    if (!variables.token) this.#scheduleListRefresh()
    if (type === 'delete') {
      if (!variables.token) this.#listChanged(variables.idMal, null)
      return { deleted: true }
    }
    const { entryData } = this.#asSent(variables)
    entryData.data.SaveMediaListEntry = { ...entryData.data.SaveMediaListEntry, ...live }
    return entryData
  }

  /** A change as MyAnimeList takes it, and as it is answered once it did. */
  #asSent (variables) {
    const padNumber = (num) => num != null ? String(num).padStart(2, '0') : null
    let start_date = variables.startedAt?.year && variables.startedAt.month && variables.startedAt.day ? `${variables.startedAt.year}-${padNumber(variables.startedAt.month)}-${padNumber(variables.startedAt.day)}` : null
    let finish_date = variables.completedAt?.year && variables.completedAt.month && variables.completedAt.day ? `${variables.completedAt.year}-${padNumber(variables.completedAt.month)}-${padNumber(variables.completedAt.day)}` : null
    if (start_date && finish_date && start_date > finish_date) {
      // Both dates are the list's own: left as MyAnimeList has them.
      start_date = finish_date = null
    }
    const mappedStatus = Helper.statusMap(variables.status)
    const updateData = {
      ...(mappedStatus ? { status: mappedStatus } : {}),
      // With no status named, a rewatch stays one.
      ...(variables.status ? { is_rewatching: variables.status.includes('REPEATING') } : {}),
      // Left out when the caller does not know them: MyAnimeList then keeps what it has.
      ...(variables.episode != null ? { num_watched_episodes: variables.episode || 0 } : {}),
      ...(variables.repeat != null ? { num_times_rewatched: variables.repeat || 0 } : {}),
      ...(variables.score != null ? { score: variables.score || 0 } : {})
    }
    if (start_date) updateData.start_date = start_date
    if (finish_date) updateData.finish_date = finish_date
    if (variables.notes !== undefined) updateData.comments = String(variables.notes).slice(0, 2000)

    // A date with nothing in it asks for it to be cleared. How MyAnimeList wants that is not known, so it is not sent: the date stays
    // there, the answer does not say otherwise, and `datesKept` names it for the viewer.
    const datesKept = ['startedAt', 'completedAt'].filter((field) => variables[field] && !variables[field].year)
    const entryData = {
      ...(datesKept.length ? { datesKept } : {}),
      data: {
        SaveMediaListEntry: {
          id: variables.id,
          status: variables.status,
          progress: variables.episode,
          score: variables.score,
          repeat: variables.repeat,
          // Only a date that was sent: the entry shown keeps the one MyAnimeList has.
          startedAt: start_date ? variables.startedAt : undefined,
          completedAt: finish_date ? variables.completedAt : undefined,
          ...(variables.notes !== undefined ? { notes: String(variables.notes).slice(0, 2000) } : {}),
          customLists: []
        }
      }
    }
    return { updateData, entryData }
  }

  async #sendEntry (variables) {
    const { updateData, entryData } = this.#asSent(variables)
    const query = {
      type: 'PUT',
      path: `anime/${variables.idMal}/my_list_status`,
      token: variables.token,
      refresh_in: variables.refresh_in,
      ownRetry: true
    }
    const result = this.#listPromise.then(async () => {
      const res = await this.malRequest(query, updateData)
      if (!variables.token) this.#scheduleListRefresh()
      // A refusal answers like a save for everyone who reads `data`; the mark is for the queue of changes made offline, which
      // must not count a refused one as sent (refusedUpdates.js).
      if (!res) return res
      if (malRefused(res)) {
        const status = Number(res?.status) || (res?.error === 'not_found' ? 404 : res?.error === 'forbidden' ? 403 : res?.error === 'invalid_token' ? 401 : 0)
        return { ...entryData, refusedBySite: true, ...(status ? { status } : {}), ...(res?.error ? { error: res.error } : {}) }
      }
      if (!variables.token) this.#listChanged(variables.idMal, savedStatus(updateData, res), variables.id)
      if (seconds(res.updated_at)) entryData.data.SaveMediaListEntry.updatedAt = seconds(res.updated_at)
      return entryData
    })
    this.#listPromise = result.catch(() => {})
    return await result
  }

  /** @param {Record<string, any>} variables @param {{ queued?: boolean, madeAt?: number }} [o] as for `entry` */
  async delete (variables, { queued = false, madeAt = Date.now() } = {}) {
    if (!variables?.idMal) {
      return { error: 'not_found', status: 404 }
    }
    debug(`Deleting entry for ${variables.idMal}`)

    if (status.value.match(/offline/i) && settings.value.offlineSync) {
      debug(`We are offline and offline syncing is enabled, queuing entry deletion for media ${variables.idMal}`)
      const isWaiting = this.mutationQueue.enqueue('delete', variables.idMal, variables, null, null, false, { madeAt })
      if (isWaiting && !variables.token) this.showWaiting(variables, { isDelete: true })
      return []
    }
    const res = await this.#inLine({ type: 'delete', change: variables, madeAt, queued })
    if (malTook('delete', res)) this.mutationQueue.sent('delete', variables.idMal, variables, { isOwn: queued, madeAt })
    return res
  }

  async #sendDelete (variables) {
    const query = {
      type: 'DELETE',
      path: `anime/${variables.idMal}/my_list_status`,
      token: variables.token,
      refresh_in: variables.refresh_in,
      ownRetry: true
    }
    const result = this.#listPromise.then(async () => {
      const res = await this.malRequest(query)
      if (!variables.token) this.#scheduleListRefresh()
      const gone = res?.error === 'not_found' // not on the list (any more): done
      if (malRefused(res) && !gone) return res
      if (!variables.token) this.#listChanged(variables.idMal, null)
      return gone ? { deleted: true } : res
    })
    this.#listPromise = result.catch(() => {})
    return await result
  }

  /**
   * Flush offline mutations against the current userlist for validation.
   * MAL has no isFetchingList race condition so there are never any executed mutations to re-apply, only offline ones to execute.
   */
  async #flushMutationQueue() {
    const lists = (await this.userLists.value)?.data?.MediaList ?? null
    await this.mutationQueue.flush(
      lists,
      async () => {}, // no executed mutations for MAL
      async (mutation) => {
        // Whether MyAnimeList took it is answered, so a refusal is not counted as sent (refusedUpdates.js).
        // Offline again meanwhile: nothing is sent, and it is no refusal either.
        const offline = !!status.value.match(/offline/i)
        if (offline) throw new Error('Went offline before the change was sent')
        const made = { queued: true, madeAt: mutation.changedAt ?? mutation.queuedAt }
        if (mutation.type === 'entry') {
          let { variables } = mutation
          if (variables.watched || variables.guessedDates) {
            let entry
            try {
              entry = await this.getAnimeListStatus(variables.idMal, variables)
            } catch (error) {
              // Its own refusal counts as one (dropped after 7 days); a site that fails, or a sign-in to renew, keeps it waiting.
              if (error?.status && error.status !== 401 && !siteIsFailing(error)) return false
              throw error
            }
            variables = Helper.waitingNow(entry, variables)
            if (!variables) return true // the account is past it already
          }
          return malTook('entry', await this.entry(variables, made), { offline })
        }
        else if (mutation.type === 'delete') return malTook('delete', await this.delete(mutation.variables, made), { offline })
      },
      (mutation, why) => tellDroppedUpdate('MyAnimeList', mutation, why)
    )
  }
}

export const malClient = new MALClient()