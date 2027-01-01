import { debounce, uniqueStore } from '@/modules/util.js'
import { cache, caches } from '@/modules/cache.js'
import { profiles } from '@/modules/settings.js'
import { writable } from 'simple-store-svelte'
import { afterRefusal } from './refusedUpdates.js'
import { MAL_TO_ANILIST } from '../statusMap.js'
import { mergeVariables, stillNamed, namedParts, notOvertaken, noteTaken } from './changes.js'
import Debug from 'debug'
const debug = Debug('ui:mutationqueue')

/**
 * @typedef {'entry' | 'delete' | 'favourite'} MutationType
 */

/** What of a change still stands when the list has moved past its episode: what the viewer wrote or rated, and the dates they chose. */
const STILL_STANDS = ['score', 'notes', 'private', 'customLists', 'startedAt', 'completedAt']
const withoutOutdated = ({ episode, status, repeat, guessedDates, ...rest }) => STILL_STANDS.some((name) => rest[name] !== undefined) ? rest : null

/**
 * @typedef {object} QueuedMutation
 * @property {MutationType} type
 * @property {number} mediaId
 * @property {Record<string, any>} variables
 * @property {any} result
 * @property {number | null} progressBefore Progress value at the time of queueing, used for stale-write detection.
 * @property {boolean} executed True if the API call already succeeded this session; false if offline/pending.
 * @property {number} queuedAt Unix timestamp (ms) when this mutation was enqueued.
 * @property {number} [changedAt] When the viewer made the newest change in it.
 */

export class MutationQueue {
  /** @type {'AniList' | 'MyAnimeList'} */
  #provider
  /** @type {import('simple-store-svelte').Writable<QueuedMutation[]>} */
  #queue = writable([])
  /** @type {boolean} True while the user lists are being fetched, used to decide whether to queue or apply immediately. */
  isFetchingList = false
  /** @type {QueuedMutation | null} The waiting change being sent now. */
  #sending = null
  /** A waiting change -> the one being sent that it took the place of when a newer one was taken meanwhile (`sent`). @type {WeakMap<QueuedMutation, QueuedMutation>} */
  #inPlaceOf = new WeakMap()
  /** What the site took of each show in this run: a save that failed can be put in the queue after it. @type {Map<string, { parts: Record<string, number>, deletedAt: number }>} */
  #taken = new Map()
  /** @type {boolean} True while waiting changes are being sent: a second flush does not send them twice. */
  #executing = false
  /**
   * @type {{ AniList: { perMinute: number, delayMs: number }, MyAnimeList: { perMinute: number, delayMs: number } }}
   * Rate limits per provider.
   */
  RATE_LIMITS = {
    AniList:     { perMinute: 8,  delayMs: 500 },
    MyAnimeList: { perMinute: 30, delayMs: 1_500 }
  }

  /**
   * @param {string} cacheKey Cache key used to persist the queue across sessions.
   * @param {string | null} [malAuth] If user is logged into MAL, tightens the MyAnimeList rate limit to 15 req/min.
   */
  constructor(cacheKey, malAuth) {
    this.#provider = cacheKey === 'syncQueueAni' ? 'AniList' : 'MyAnimeList'
    if (malAuth) this.RATE_LIMITS.MyAnimeList = { perMinute: 15, delayMs: 3_000 }
    try {
      // A queue saved by the build before this one is a JSON string: read too, so list changes waiting at the update are still sent.
      const kept = cache.getEntry(caches.GENERAL, cacheKey)
      const stored = typeof kept === 'string' ? JSON.parse(kept) : kept
      if (Array.isArray(stored) && stored.length) {
        this.#queue.value = stored
        debug(`[${this.#provider}] loaded ${this.#queue.value.length} persisted mutation(s)`)
      }
    } catch (error) {
      debug(`[${this.#provider}] failed to load:`, error)
      this.#queue.value = []
    }

    const updateCache = debounce((value) => {
      debug(`[${this.#provider}] the number of mutations in the queue have changed, saving to cache...`)
      cache.setEntry(caches.GENERAL, cacheKey, value.filter(mutation => !mutation.executed))
    }, 20)
    uniqueStore(this.#queue).subscribe(value => updateCache(value))
  }

  /**
   * Adds a mutation to the queue.
   * Duplicate mutations use last-write-wins, preserving the original progressBefore and queuedAt. A favourite names the state the viewer chose
   * (`isFavourite`): AniList only offers a toggle, so the client reads the state it has before it sends one.
   * A delete takes the place of an entry waiting before it; an entry waits behind a delete, so the two are sent in the order they were made.
   * Returns false if executed=true and the list is not currently being fetched, signaling the caller to apply the result immediately instead.
   *
   * @param {MutationType} type
   * @param {number} mediaId
   * @param {Record<string, any>} variables
   * @param {any} result
   * @param {number | null} [progressBefore] Progress before this mutation, used for stale-write detection.
   * @param {boolean} [executed] Whether the API call has already been made. Defaults to true.
   * @param {{ isOwn?: boolean, madeAt?: number }} [o] `isOwn`: this queue sent it itself (`flush`); `madeAt`: when the viewer made it
   * @returns {boolean} false if the caller should apply the result immediately, or nothing of the change is left to send; true if queued.
   */
  enqueue(type, mediaId, variables, result, progressBefore = null, executed = true, { isOwn = false, madeAt = Date.now() } = {}) {
    const left = executed || type === 'favourite' ? variables : this.stillToSend(type, mediaId, variables, madeAt)
    if (!left && !executed) return false
    const updatedVariables = this.#withoutToken(left)
    const mutation = { type, mediaId, variables: updatedVariables, result, progressBefore, executed, queuedAt: Date.now(), changedAt: madeAt }
    if (type === 'favourite') this.#favouriteChosen(mutation)
    else if (executed) this.sent(type, mediaId, variables, { isOwn, madeAt })
    if (executed && !this.isFetchingList) return false
    const queue = [...this.#queue.value]

    if (!executed) {
      const index = queue.findIndex(queued => queued.type === type && !queued.executed && this.#sameShow(queued, mutation))
      if (index !== -1) {
        // The change made last wins, but preserve original progressBefore and queuedAt
        debug(`[${this.#provider}] replacing ${type} for media ${mediaId}`)
        const held = queue[index]
        const isLate = this.#madeAt(held) > madeAt // a save that failed after a newer change was put here
        queue[index] = { ...mutation, variables: isLate ? mergeVariables(updatedVariables, held.variables) : mergeVariables(held.variables, updatedVariables), progressBefore: held.progressBefore, queuedAt: held.queuedAt, changedAt: Math.max(this.#madeAt(held), madeAt) }
      } else {
        const putBack = type === 'delete' ? queue.findIndex(queued => queued.type === 'entry' && this.#sameShow(queued, mutation) && this.#madeAt(queued) > madeAt) : -1
        queue.splice(putBack === -1 ? queue.length : putBack, 0, mutation)
      }
      // A show taken off the list: what was to be saved for it before is not sent.
      this.#queue.value = type === 'delete' ? queue.filter(queued => queued.type !== 'entry' || !this.#sameShow(queued, mutation) || this.#madeAt(queued) > madeAt) : queue
      return true
    }

    debug(`[${this.#provider}] enqueuing ${type} for media ${mediaId} (executed=${executed})`)
    this.#queue.value = [...queue, mutation]
    return true
  }

  /**
   * What is left to send of a change that could not be: without what was overtaken by one made after it, taken by the site or waiting.
   * @param {'entry' | 'delete'} type @param {number} mediaId @param {Record<string, any>} variables @param {number} madeAt
   * @returns {Record<string, any> | null}
   */
  stillToSend(type, mediaId, variables, madeAt) {
    const mutation = { mediaId, variables: this.#withoutToken(variables) }
    if (type === 'entry' && this.#queue.value.some(queued => queued.type === 'delete' && !queued.executed && this.#sameShow(queued, mutation) && this.#madeAt(queued) > madeAt)) return null
    const taken = this.#taken.get(this.#showKey(mutation))
    return taken ? notOvertaken({ type, change: variables, madeAt }, taken) : variables
  }

  /**
   * The site has just taken a change: an older one of the same show and account still in the queue must not go over it. What an older
   * waiting entry names and the new one does not (a note, a rating) is still sent, with the new values. That holds for one being sent at
   * this moment too: refused or unanswered, it stayed as it was and went over the newer one at the next flush.
   *
   * @param {'entry' | 'delete'} type
   * @param {number} mediaId
   * @param {Record<string, any>} variables
   * @param {{ isOwn?: boolean, madeAt?: number }} [o] as for `enqueue`
   */
  sent(type, mediaId, variables, { isOwn = false, madeAt = Date.now() } = {}) {
    const latest = { mediaId, variables: this.#withoutToken(variables) }
    this.#taken.set(this.#showKey(latest), noteTaken(this.#taken.get(this.#showKey(latest)), { type, change: variables, madeAt }))
    if (!this.#queue.value.some(queued => queued.type !== 'favourite' && this.#sameShow(queued, latest))) return
    this.#queue.value = this.#queue.value.flatMap(queued => {
      if (queued.type === 'favourite' || !this.#sameShow(queued, latest)) return [queued]
      if (queued.executed) return []
      if (isOwn || this.#madeAt(queued) > madeAt) return [queued] // the flush takes out what it sent itself
      if (type === 'delete' || queued.type === 'delete' || !stillNamed(queued.variables, namedParts(latest.variables))) return []
      const left = { ...queued, variables: mergeVariables(queued.variables, latest.variables), progressBefore: latest.variables.episode ?? queued.progressBefore }
      if (this.#isSending(queued)) this.#inPlaceOf.set(left, this.#sending)
      return [left]
    })
  }

  /**
   * A favourite press takes the place of an already sent one of the same show kept for the list being read. Once sent, it also ends a waiting
   * press for the same state; a waiting one for the other state was made after it and stays.
   * @param {QueuedMutation} mutation
   */
  #favouriteChosen(mutation) {
    const done = (queued) => queued.type === 'favourite' && this.#sameShow(queued, mutation) && (queued.executed || (mutation.executed && queued.variables?.isFavourite === mutation.variables.isFavourite))
    if (this.#queue.value.some(done)) this.#queue.value = this.#queue.value.filter(queued => !done(queued))
  }

  /**
   * The favourite press still waiting to be sent for a show.
   * @param {number} mediaId
   * @returns {QueuedMutation | undefined}
   */
  waitingFavourite(mediaId) {
    return this.#queue.value.find(queued => queued.type === 'favourite' && !queued.executed && queued.mediaId === mediaId)
  }

  /** The signed-in account's own changes still waiting to be sent, in the order they go out: to show them on a list read before them. @returns {QueuedMutation[]} */
  get waitingOwn() {
    return this.#queue.value.filter(({ executed, variables }) => !executed && variables?.tokenUserId == null && !variables?.token)
  }

  /** The variables as they are kept: a linked profile is named by its id, never by its token. */
  #withoutToken(variables) {
    const kept = { ...(variables ? variables : {}) }
    const profile = kept.token && profiles.value.find(profile => profile?.token === kept.token && profile?.viewer?.data?.Viewer?.id)
    if (profile) {
      delete kept.refresh_in
      delete kept.token
      kept.tokenUserId = profile.viewer.data.Viewer.id
    }
    return kept
  }

  /** When the newest change in a waiting one was made; one kept by an older version does not say. @param {QueuedMutation} queued */
  #madeAt(queued) {
    return queued.changedAt ?? queued.queuedAt
  }

  /** @param {QueuedMutation} queued */
  #isSending(queued) {
    return !!this.#sending && (queued === this.#sending || this.#inPlaceOf.get(queued) === this.#sending)
  }

  /** Whether two changes are for the same show on the same account. */
  #sameShow(a, b) {
    return this.#showKey(a) === this.#showKey(b)
  }

  /** The show and the account a change is for. */
  #showKey({ mediaId, variables }) {
    return `${variables?.tokenUserId ?? variables?.token ?? ''}:${mediaId}`
  }

  /** The linked profile a kept change is for, among this site's profiles. */
  #profileOf(mutation) {
    return profiles.value.find(profile => profile?.viewer?.data?.Viewer?.id === mutation.variables?.tokenUserId && !!profile.viewer.data.Viewer.avatar === (this.#provider === 'AniList'))
  }

  /**
   * Returns the pre-mutation progress for a queued entry mutation, or null if none exists.
   * Used to avoid reading an already-optimistically-mutated cache value as the baseline.
   *
   * @param {number} mediaId
   * @param {string | null} [token]
   * @returns {number | null}
   */
  getProgressBefore(mediaId, token = null) {
    let accountKey = null
    if (token) {
      const profile = profiles.value.find(profile => profile?.token === token && profile?.viewer?.data?.Viewer?.id)
      accountKey = profile ? profile.viewer.data.Viewer.id : token
    }
    return this.#queue.value.find(mutation => mutation.type === 'entry' && !mutation.executed && mutation.mediaId === mediaId && (mutation?.variables?.tokenUserId ?? mutation?.variables?.token ?? null) === accountKey)?.progressBefore ?? null
  }

  /** @returns {boolean} Whether there are any pending mutations in the queue. */
  get hasPending() {
    return this.#queue.value.length > 0
  }

  /**
   * Flushes the queue after userLists.value has been set.
   * All executed mutations are applied to the local cache immediately via applyFn, while offline mutations are sent to the API via executeFn with rate limiting.
   * Offline mutations remain in the persisted queue until they succeed, so an app restart mid-flush will retry them on next launch.
   *
   * @param {import('../anilist/al.d.ts').MediaListCollection | import('../myanimelist/mal.d.ts').MediaList | null} resolvedLists Fresh list data from the API, used for stale-write validation.
   * @param {(mutation: QueuedMutation) => Promise<void>} applyFn Applies a mutation to the local cache.
   * @param {(mutation: QueuedMutation) => Promise<void | boolean>} executeFn Sends an offline mutation to the API. Answering `false`
   *   says the site refused it (refusedUpdates.js): it is kept and sent again, for 7 days.
   * @param {(mutation: QueuedMutation, why?: { outdated?: boolean }) => any} [onDropped] Told when a mutation the site kept refusing is
   *   dropped, and (`outdated`) when a status the viewer chose was not sent because the list had moved on.
   */
  async flush(resolvedLists, applyFn, executeFn, onDropped) {
    if (!this.#queue.value.length) return
    // A change for a linked profile that was logged out is dropped: no other sign-in may send it.
    const snapshot = this.#queue.value.filter(mutation => mutation.variables?.tokenUserId == null || this.#profileOf(mutation))
    this.#queue.value = snapshot.filter(mutation => !mutation.executed) // Clear only the executed (session-only race-condition) mutations upfront, offline mutations stay in the queue until they successfully execute.
    debug(`[${this.#provider}] flushing ${snapshot.length} mutation(s)`)
    const offline = snapshot.filter(mutation => !mutation.executed)
    // Apply all validated mutations to local cache immediately so the UI is up to date regardless of how long the rate-limited API calls take.
    for (const mutation of [...snapshot.filter(mutation => mutation.executed).reverse(), ...offline]) {
      if (!this.#validate(mutation, resolvedLists)) continue
      if (mutation.executed) await applyFn(this.#resolveTokenFields(mutation))
      else if (mutation.result != null) await applyFn(this.#resolveTokenFields(mutation))
    }
    if (this.#executing) return
    this.#executing = true
    try {
      await this.#executeRateLimited(offline, resolvedLists, executeFn, onDropped)
    } finally {
      this.#executing = false
    }
  }

  /**
   * Sends offline mutations to the API one-by-one, respecting the providers rate limit.
   * Each mutation is removed from the persisted queue only after it succeeds.
   * Failed mutations are left in the queue to be retried on the next flush.
   *
   * @param {QueuedMutation[]} mutations
   * @param {import('../anilist/al.d.ts').MediaListCollection | import('../myanimelist/mal.d.ts').MediaList | null} resolvedLists
   * @param {(mutation: QueuedMutation) => Promise<void>} executeFn
   */
  async #executeRateLimited(mutations, resolvedLists, executeFn, onDropped) {
    const { perMinute, delayMs } = this.RATE_LIMITS[this.#provider]
    let executedThisWindow = 0
    let windowStart = Date.now()
    const held = [] // not sent this time: a later change of the same show waits behind it
    for (const queued of mutations) {
      // The queue's own copy as it is now: a newer change may have replaced it, or taken it out, while the ones before it were sent.
      const waiting = () => this.#queue.value.find(mutation => !mutation.executed && mutation.type === queued.type && mutation.queuedAt === queued.queuedAt && this.#sameShow(mutation, queued))
      if (!waiting() || (queued.type !== 'favourite' && held.some(mutation => this.#sameShow(mutation, queued)))) continue
      // Put back on the list after a delete made offline: the list read before that delete says nothing about it.
      const readded = queued.type === 'entry' && mutations.some(mutation => mutation.type === 'delete' && this.#sameShow(mutation, queued))
      if (!readded && !this.#validate(waiting(), resolvedLists)) {
        // The list has moved past the episode of this change: that part is discarded, and a rating or a note made with it is still sent.
        const stale = waiting()
        const rest = withoutOutdated(stale.variables)
        this.#queue.value = this.#queue.value.flatMap(mutation => mutation !== stale ? [mutation] : rest ? [{ ...stale, variables: rest }] : [])
        const { status } = stale.variables
        if (status && status !== this.#findEntry(resolvedLists, stale.mediaId)?.status) await onDropped?.(stale, { outdated: true })
        if (!rest) continue
      }

      // If we have hit the rate limit for this window, wait until the window resets
      if (executedThisWindow >= perMinute) {
        const elapsed = Date.now() - windowStart
        const waitMs = 60_000 - elapsed
        if (waitMs > 0) {
          debug(`[${this.#provider}] rate limit reached (${perMinute}/min), waiting ${waitMs}ms`)
          await new Promise(resolve => setTimeout(resolve, waitMs).unref?.())
        }
        executedThisWindow = 0
        windowStart = Date.now()
      }

      const mutation = waiting()
      if (!mutation) continue
      try {
        debug(`[${this.#provider}] executing offline ${mutation.type} for media ${mutation.mediaId}`)
        this.#sending = mutation
        const took = await executeFn(this.#resolveTokenFields(mutation))
        if (took === false) {
          // The site refused it without throwing: not sent. Kept in its place, and sent again at the next flush; dropped after 7 days of
          // refusals, and the viewer is told which show and episode (refusedUpdates.js). It used to be removed as sent.
          const refused = afterRefusal(mutation)
          debug(`[${this.#provider}] offline ${mutation.type} for media ${mutation.mediaId} was refused, ${refused.drop ? 'dropping it after 7 days' : 'keeping it in the queue'}`)
          this.#queue.value = this.#queue.value.flatMap(_mutation => !this.#isSending(_mutation) ? [_mutation] : refused.drop ? [] : [{ ..._mutation, refusedSince: refused.mutation.refusedSince }])
          if (refused.drop) await onDropped?.(mutation)
          else if (mutation.type !== 'favourite') held.push(mutation)
        } else {
          // Successfully executed, remove from the persisted queue (a newer change made while it was being sent stays).
          this.#queue.value = this.#queue.value.filter(_mutation => !this.#isSending(_mutation))
        }
        executedThisWindow++
      } catch (error) {
        debug(`[${this.#provider}] offline ${mutation.type} for media ${mutation.mediaId} failed, keeping in queue:`, error)
        // Leave it in the queue, it will be retried on next flush
        if (mutation.type !== 'favourite') held.push(mutation)
      } finally {
        this.#sending = null
      }
      // Small delay between requests to avoid hammering the API
      if (delayMs > 0) await new Promise(resolve => setTimeout(resolve, delayMs).unref?.())
    }
  }

  /**
   * Validates a mutation against fresh server data to detect stale writes, delete and favourite mutations are always considered valid.
   * An entry mutation is invalid if the servers progress has already moved past the baseline recorded at queue time, indicating a newer write won;
   * a waiting one that is still further on than the server is not.
   * With no baseline (the show was not known to be on the list) it is invalid when it would move the servers progress back.
   * One that comes from playback alone (`watched`) is checked by the client against the account's own entry, right before it is sent.
   *
   * @param {QueuedMutation} mutation
   * @param {import('../anilist/al.d.ts').MediaListCollection | import('../myanimelist/mal.d.ts').MediaList | null} resolvedLists
   * @returns {boolean}
   */
  #validate(mutation, resolvedLists) {
    if (mutation.type === 'delete' || mutation.type === 'favourite') return true
    if (mutation.variables?.tokenUserId != null || (mutation.variables?.watched && !mutation.executed)) return true
    if (mutation.type === 'entry') {
      const targetProgress = mutation.executed ? mutation.result?.progress : mutation.variables?.episode
      if (targetProgress == null) return true
      const freshProgress = this.#findEntry(resolvedLists, mutation.mediaId)?.progress ?? null
      if (freshProgress == null || (!mutation.executed && targetProgress > freshProgress)) return true
      const progressBefore = mutation.progressBefore ?? targetProgress
      if (freshProgress > progressBefore) {
        debug(`[${this.#provider}] discard ${mutation.mediaId}: server (${freshProgress}) moved past start (${progressBefore})`)
        return false
      }
      return true
    }
    return true
  }

  /**
   * Looks up the current watch progress and status for a media entry from either an AniList or MAL list response.
   *
   * @param {import('../anilist/al.d.ts').MediaListCollection | import('../myanimelist/mal.d.ts').MediaList | null} lists
   * @param {number} mediaId
   * @returns {{ progress?: number, status?: string } | null}
   */
  #findEntry(lists, mediaId) {
    if (!lists) return null
    // AniList shape: { lists: [{ entries: [{ media: { id, mediaListEntry: { progress, status } } }] }] }
    if (lists.lists) {
      for (const list of lists.lists) {
        const entry = list.entries?.find(e => e.media?.id === mediaId)
        if (entry) return entry.media?.mediaListEntry ?? null
      }
      return null
    }
    // MAL shape: [{ node: { id, my_list_status: { num_episodes_watched, status, is_rewatching } } }]
    if (Array.isArray(lists)) {
      const entry = lists.find(e => e.node?.id === mediaId)?.node?.my_list_status
      return entry ? { progress: entry.num_episodes_watched, status: entry.is_rewatching ? 'REPEATING' : MAL_TO_ANILIST[entry.status] } : null
    }
    return null
  }

  /**
   * Restores the token and refresh_in fields to a mutations variables before execution.
   * At enqueue time these are replaced with tokenUserId to avoid persisting sensitive token data.
   *
   * @param {QueuedMutation} mutation
   * @returns {QueuedMutation}
   */
  #resolveTokenFields(mutation) {
    const { tokenUserId } = mutation.variables ?? {}
    if (tokenUserId == null) return mutation
    const profile = this.#profileOf(mutation)
    if (!profile) throw new Error('The linked profile this change is for is not signed in')
    const variables = { ...mutation.variables, token: profile.token, refresh_in: profile.refresh_in, userID: tokenUserId }
    delete variables.tokenUserId
    return { ...mutation, variables }
  }
}