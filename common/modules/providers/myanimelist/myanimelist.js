import { writable } from 'simple-store-svelte'
import { malTook, malRefused } from '@/modules/providers/lib/refusedUpdates.js'
import { tellDroppedUpdate } from '@/modules/providers/lib/refusedUpdateNotice.js'
import Bottleneck from 'bottleneck'

import { malToken, refreshMalToken, settings } from '@/modules/settings.js'
import { MAL_REFRESH_LATER, MAL_REFRESH_RETRY_MS, createAskAgain, isMalListPage, hasMalList } from '@/modules/providers/signInVerdict.js'
import { LIST_NOT_LOADED } from '@/modules/providers/userListAnswer.js'
import { mediaCache } from '@/modules/cache.js'
import { sleep, uniqueStore } from '@/modules/util.js'
import { printError, status } from '@/modules/networking.js'
import { MutationQueue } from '@/modules/providers/lib/mutationqueue.js'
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
      const retryCount = jobInfo?.retryCount ?? 0
      if (error?.status === 429) {
        const after = Number(error?.headers?.get?.('retry-after'))
        const time = ((Number.isFinite(after) && after > 0 ? Math.min(after, 300) : 5) + 1) * 1_000
        if (!this.rateLimitPromise) this.rateLimitPromise = sleep(time).then(() => { this.rateLimitPromise = null })
        if (retryCount >= 3) {
          printError('Search Failed', 'Failed making request to MyAnimeList!\nTry again in a minute.\n', error)
          return
        }
        return time
      }
      if (retryCount >= 3) {
        printError('Search Failed', 'Failed making request to MyAnimeList!\nTry again in a minute.\n', error)
        return
      }
      if (error?.status >= 500 && error?.status <= 504) return 1_000 * (retryCount + 1)
      return 2_000 * (retryCount + 1)
    })

    if (this.userID?.viewer?.data?.Viewer) {
      this.userLists.value = this.getUserLists({ sort: 'list_updated_at' })
      //  update userLists every 15 mins
      setInterval(async () => {
        this.getUserLists({ sort: 'list_updated_at' }).then(updatedLists => {
          if (!hasMalList(updatedLists)) return debug('The scheduled list read failed: the list the app has is kept')
          this.userLists.value = Promise.resolve(updatedLists) // no need to have userLists await the entire query process while we already have previous values, (it's awful to wait 15+ seconds for the query to succeed with large lists)
        }).catch(error => debug('Failed to update user lists at the scheduled interval, this is likely a temporary connection issue:', error))
      }, 1_000 * 60 * 15)
      // update userLists and flush queued offline mutations when back online
      uniqueStore(status).subscribe(value => {
        if (value !== 'online') return
        debug(`Back online${this.mutationQueue.hasPending ? ' with pending mutations' : ''}, refreshing user lists`)
        this.getUserLists({ sort: 'list_updated_at' }).then(updatedLists => {
          if (hasMalList(updatedLists)) this.userLists.value = Promise.resolve(updatedLists)
          else debug('The list read after coming online failed: the list the app has is kept')
          if (this.mutationQueue.hasPending) this.#flushMutationQueue()
        }).catch(error => debug('Failed to refresh user lists after coming online:', error))
      })
    } else {
      uniqueStore(status).subscribe(value => {
        if (value !== 'online' || !this.mutationQueue.hasPending) return
        debug('Back online with pending mutations, flushing mutation queue...')
        this.#flushMutationQueue()
      })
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
    return this.handleRequest(query, options)
  }

  failedRefresh = []
  // A refresh MyAnimeList gave no answer to (offline, busy) is no verdict on the sign-in: tried again after a minute, never stored.
  refreshAgain = createAskAgain({ pauseMs: MAL_REFRESH_RETRY_MS })
  // A sign-in marked "sign in again" is asked about once more per start: a mark made by a bad moment undoes itself.
  secondLooks = new Set()
  numberOfQueries = 0

  /**
   * @param {Record<string, any>} query
   * @param {Record<string, any>} options
   * @returns {Promise<import('../myanimelist/mal.d.ts').Query<any>>}
   */
  handleRequest = this.limiter.wrap(async (query, options) => {
    for (let tokenAttempt = 0; tokenAttempt < 2; tokenAttempt++) {
      await this.rateLimitPromise
      trace(`[${this.numberOfQueries}] requesting`, `query: ${JSON.stringify({ ...query, token: query.token ? '[redacted]' : undefined })}`, `options: ${JSON.stringify({ ...options, headers: { ...options.headers, Authorization: options.headers?.Authorization ? '[redacted]' : undefined } })}`)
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
      return json
    }
    return {}
  })

  async refreshToken(query) {
    const signIn = query.token ? query.token : this.userID?.token
    if (!signIn) return null
    let oauth
    try {
      oauth = await refreshMalToken(signIn) // refresh authorization token as it typically expires every 31 days. Refresh token also expires every 31 days, so we refresh every two weeks.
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

  async malEntry (media, variables) {
    variables.idMal = media.idMal
    const res = await this.entry(variables)
    if (!variables.token && res?.data?.SaveMediaListEntry) {
      mediaCache.update(medias => ({ ...medias, [media.id]: { ...(medias[media.id] || media), mediaListEntry: res.data.SaveMediaListEntry } }))
    }
    return res
  }

  #listRefreshTimer = null
  /**
   * Re-read the whole list once, LIST_REFRESH_GAP_MS after the last of a run of edits (each read pages the full list, 1,000 rows a
   * request): marking five episodes in a row costs one download, not five. The value is set only when the read succeeds.
   */
  #scheduleListRefresh () {
    clearTimeout(this.#listRefreshTimer)
    this.#listRefreshTimer = setTimeout(async () => {
      try {
        const lists = await this.getUserLists({ sort: 'list_updated_at' }, true) // awaited first: no re-render while it loads
        if (hasMalList(lists)) this.userLists.value = Promise.resolve(lists)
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
          if (!isMalListPage(res)) return { errors: [{ message: LIST_NOT_LOADED }] }
          allMediaList = allMediaList.concat(res.data)

          if ((res?.data?.length < limit) || !res?.data) {
            hasNextPage = false
          } else {
            offset += limit
          }
        }
        // Custom sorting based on original vars.sort value
        if (vars.originalSort === 'list_start_date_nan') {
          allMediaList?.sort((a, b) => {
            return new Date(b.node.my_list_status.start_date) - new Date(a.node.my_list_status.start_date)
          })
        } else if (vars.originalSort === 'list_finish_date_nan') {
          allMediaList?.sort((a, b) => {
            return new Date(b.node.my_list_status.finish_date) - new Date(a.node.my_list_status.finish_date)
          })
        } else if (vars.originalSort === 'list_progress_nan') {
          allMediaList?.sort((a, b) => {
            const getSortValue = (item) => {
              const watched = item.node.my_list_status.num_episodes_watched ?? 0
              if (watched === 0) return Infinity
              if ((item.node.num_episodes ?? 0) === 0) return -watched
              const distance = (item.node.num_episodes ?? 0) - watched
              if (distance <= 0) return -Infinity - watched
              return distance + watched / 100_000
            }
            return getSortValue(a) - getSortValue(b)
          })
        }

        return { data: { MediaList: allMediaList } }
      } finally {
        if (this.#userListsInflight.get(inflightKey) === job) this.#userListsInflight.delete(inflightKey)
      }
    })()
    if (!skipList) this.#userListsInflight.set(inflightKey, job)
    return job
  }

  /** @returns {Promise<import('../myanimelist/mal.d.ts').Query<{ Viewer: import('../myanimelist/mal.d.ts').Viewer }>>} */
  async viewer (token) {
    debug('Getting viewer')
    const query = {
      type: 'GET',
      path: 'users/@me',
      eToken: token
    }
    const res = await this.malRequest(query)
    const viewer = { data: { Viewer: res } }
    if (viewer?.data?.Viewer && !viewer?.data?.Viewer?.picture) {
      viewer.data.Viewer.picture = 'https://cdn.myanimelist.net/images/kaomoji_mal_white.png' // set default image if user doesn't have an image, viewer doesn't return the default image if none is set for whatever reason...
    }
    return viewer
  }

  async entry (variables) {
    debug(`Updating entry for ${variables.idMal}`)

    const query = {
      type: 'PUT',
      path: `anime/${variables.idMal}/my_list_status`,
      token: variables.token,
      refresh_in: variables.refresh_in
    }
    const padNumber = (num) => num != null ? String(num).padStart(2, '0') : null
    let start_date = variables.startedAt?.year && variables.startedAt.month && variables.startedAt.day ? `${variables.startedAt.year}-${padNumber(variables.startedAt.month)}-${padNumber(variables.startedAt.day)}` : null
    let finish_date = variables.completedAt?.year && variables.completedAt.month && variables.completedAt.day ? `${variables.completedAt.year}-${padNumber(variables.completedAt.month)}-${padNumber(variables.completedAt.day)}` : null
    if (start_date && finish_date && start_date > finish_date) {
      const currentDate = new Date()
      const dayAgo = new Date(currentDate)
      dayAgo.setDate(currentDate.getDate() - 1)
      finish_date = `${currentDate.getFullYear()}-${padNumber(currentDate.getMonth() + 1)}-${padNumber(currentDate.getDate())}`
      start_date = `${dayAgo.getFullYear()}-${padNumber(dayAgo.getMonth() + 1)}-${padNumber(dayAgo.getDate())}`
    }
    const mappedStatus = Helper.statusMap(variables.status)
    const updateData = {
      ...(mappedStatus ? { status: mappedStatus } : {}),
      is_rewatching: Boolean(variables.status?.includes('REPEATING')),
      num_watched_episodes: variables.episode || 0,
      num_times_rewatched: variables.repeat || 0,
      score: variables.score || 0
    }
    if (start_date) updateData.start_date = start_date
    if (finish_date) updateData.finish_date = finish_date
    if (variables.notes !== undefined) updateData.comments = String(variables.notes).slice(0, 2000)

    const entryData = {
      data: {
        SaveMediaListEntry: {
          id: variables.id,
          status: variables.status,
          progress: variables.episode,
          score: variables.score,
          repeat: variables.repeat,
          startedAt: variables.startedAt,
          completedAt: variables.completedAt,
          ...(variables.notes !== undefined ? { notes: String(variables.notes).slice(0, 2000) } : {}),
          customLists: []
        }
      }
    }
    if (status.value.match(/offline/i) && settings.value.offlineSync) {
      debug(`We are offline and offline syncing is enabled, queuing entry update for media ${variables.idMal}`)
      this.mutationQueue.enqueue('entry', variables.idMal, variables, null, this.mutationQueue.getProgressBefore(variables.idMal) ?? variables.episode ?? null, false)
      return entryData
    }
    const result = this.#listPromise.then(async () => {
      const res = await this.malRequest(query, updateData)
      if (!variables.token) this.#scheduleListRefresh()
      // A refusal answers like a save for everyone who reads `data`; the mark is for the queue of changes made offline, which
      // must not count a refused one as sent (refusedUpdates.js).
      return res ? (malRefused(res) ? { ...entryData, refusedBySite: true } : entryData) : res
    })
    this.#listPromise = result.catch(() => {})
    return await result
  }

  async delete (variables) {
    debug(`Deleting entry for ${variables.idMal}`)

    if (status.value.match(/offline/i) && settings.value.offlineSync) {
      debug(`We are offline and offline syncing is enabled, queuing entry deletion for media ${variables.idMal}`)
      this.mutationQueue.enqueue('delete', variables.idMal, variables, null, null, false)
      return []
    }

    const query = {
      type: 'DELETE',
      path: `anime/${variables.idMal}/my_list_status`,
      token: variables.token,
      refresh_in: variables.refresh_in
    }
    const result = this.#listPromise.then(async () => {
      const res = await this.malRequest(query)
      if (!variables.token) this.#scheduleListRefresh()
      return res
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
        const offline = !!status.value.match(/offline/i)
        if (mutation.type === 'entry') return malTook('entry', await this.entry(mutation.variables), { offline })
        else if (mutation.type === 'delete') return malTook('delete', await this.delete(mutation.variables), { offline })
      },
      (mutation) => tellDroppedUpdate('MyAnimeList', mutation)
    )
  }
}

export const malClient = new MALClient()