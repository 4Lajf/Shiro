import { writable } from 'simple-store-svelte'
import { buildSeasonalHomeCards, buildDayCards } from './missed.js'
import { startOfLocalDay } from './weekSchedule.js'
import { scheduleLocalDiskScan, startLocalDiskWatch } from './grab/localDisk.js'
import Helper from '@/modules/providers/helper.js'
import Debug from 'debug'
const debug = Debug('ui:seasonal')

/** @type {import('simple-store-svelte').Writable<import('./types.js').MissedCard[]>} */
export const airingCards = writable([])

/** @type {import('simple-store-svelte').Writable<import('./types.js').MissedCard[]>} */
export const catchUpCards = writable([])

/** @type {import('simple-store-svelte').Writable<'idle' | 'loading' | 'ready' | 'error'>} */
export const missedStatus = writable('idle')

/** @type {import('simple-store-svelte').Writable<string | null>} */
export const missedError = writable(null)

/** Cards airing on the selected calendar day (release order) */
export const todayCards = writable([])

/** Start of the day currently shown in the Today section */
export const todayDayStart = writable(startOfLocalDay(Date.now()))

/** @type {import('simple-store-svelte').Writable<'idle' | 'loading' | 'ready' | 'error'>} */
export const todayStatus = writable('idle')

/** @type {import('simple-store-svelte').Writable<string | null>} */
export const todayError = writable(null)

let refreshPromise = null
let todayPromise = null
/** The newest Today load asked for: an older one that answers later (day arrows pressed quickly) is dropped. */
let todayAsk = 0

/** @param {any} error */
function formatListError (error) {
  return error?.message || (typeof error === 'string' ? error : null) || String(error)
}

/**
 * Refresh seasonal home sections. Concurrent callers share one in-flight request.
 * `quiet`: a rebuild behind the shown cards (the list changed, an episode aired): no loading state, and a failure leaves them as they are.
 * @param {{ force?: boolean, quiet?: boolean }} [opts]
 */
export async function refreshMissedCards ({ force = false, quiet = false } = {}) {
  if (refreshPromise && !force) return refreshPromise

  if (!quiet) {
    missedStatus.value = 'loading'
    missedError.value = null
  }

  refreshPromise = (async () => {
    try {
      const { airing, catchUp } = await buildSeasonalHomeCards()
      airingCards.value = airing
      catchUpCards.value = catchUp
      missedStatus.value = 'ready'
      missedError.value = null
      armAirTimer()
      scheduleLocalDiskScan([...airing, ...catchUp, ...(todayCards.value || [])])
      startLocalDiskWatch().catch(() => {})
      debug(`Seasonal home refreshed: ${airing.length} airing, ${catchUp.length} catch-up`)
      return { airing, catchUp }
    } catch (error) {
      debug('Failed to refresh seasonal home', error)
      // Cards already on screen stay: a failed re-read is no reason to empty the page.
      if (quiet || airingCards.value.length || catchUpCards.value.length) return { airing: airingCards.value, catchUp: catchUpCards.value }
      missedError.value = formatListError(error)
      missedStatus.value = 'error'
      return { airing: [], catchUp: [] }
    } finally {
      refreshPromise = null
    }
  })()

  return refreshPromise
}

/**
 * @param {{ force?: boolean, dayAnchor?: Date | number, quiet?: boolean }} [opts]
 */
export async function refreshTodayCards ({ force = false, dayAnchor, quiet = false } = {}) {
  if (todayPromise && !force && dayAnchor == null) return todayPromise

  const start = startOfLocalDay(dayAnchor ?? todayDayStart.value)
  const ask = ++todayAsk
  todayDayStart.value = start
  if (!quiet) {
    todayStatus.value = 'loading'
    todayError.value = null
  }

  const mine = todayPromise = (async () => {
    try {
      const cards = await buildDayCards(start)
      if (ask !== todayAsk) return cards
      todayCards.value = cards
      todayStatus.value = 'ready'
      todayError.value = null
      armAirTimer()
      scheduleLocalDiskScan([...(airingCards.value || []), ...(catchUpCards.value || []), ...cards])
      startLocalDiskWatch().catch(() => {})
      debug(`Today section: ${cards.length} cards for ${start.toDateString()}`)
      return cards
    } catch (error) {
      debug('Failed to refresh today cards', error)
      if (ask !== todayAsk || quiet) return todayCards.value
      todayError.value = formatListError(error)
      todayStatus.value = 'error'
      todayCards.value = []
      return []
    } finally {
      if (todayPromise === mine) todayPromise = null
    }
  })()

  return todayPromise
}

let airTimer = null
let keeping = false

function rebuildQuietly () {
  refreshMissedCards({ force: true, quiet: true })
  refreshTodayCards({ force: true, quiet: true })
}

/** One timer for the next episode to air among the shown cards: the home is rebuilt just after it, so its counts and target episode move on by themselves. */
function armAirTimer () {
  clearTimeout(airTimer)
  airTimer = null
  if (!keeping) return
  const now = Date.now()
  const times = [...(airingCards.value || []), ...(todayCards.value || [])].map((card) => card.airsAtMs).filter((t) => t != null && t > now)
  if (!times.length) return
  airTimer = setTimeout(rebuildQuietly, Math.min(Math.min(...times) - now + 30_000, 2 ** 31 - 1))
}

/**
 * While the Seasonal home is open, keep it current without the Refresh button: rebuilt when the account's list changes (the app serves last
 * session's list at start and swaps the fresh one in seconds later, then re-reads it every 15 minutes) and when the next episode airs.
 * @returns {() => void} stop
 */
export function keepSeasonalHomeCurrent () {
  keeping = true
  const lists = Helper.getClient()?.userLists
  let seen = lists?.value
  const unsubscribe = lists?.subscribe?.((value) => {
    if (value === seen) return
    seen = value
    rebuildQuietly()
  })
  armAirTimer()
  return () => {
    keeping = false
    unsubscribe?.()
    clearTimeout(airTimer)
    airTimer = null
  }
}

/** @param {number} deltaDays */
export async function shiftTodayDay (deltaDays) {
  const next = new Date(todayDayStart.value)
  next.setDate(next.getDate() + deltaDays)
  return refreshTodayCards({ force: true, dayAnchor: next })
}

export async function goToToday () {
  return refreshTodayCards({ force: true, dayAnchor: Date.now() })
}
