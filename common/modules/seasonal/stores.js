import { writable } from 'simple-store-svelte'
import { buildSeasonalHomeCards, buildDayCards } from './missed.js'
import { startOfLocalDay } from './weekSchedule.js'
import { scheduleLocalDiskScan, startLocalDiskWatch } from './grab/localDisk.js'
import Debug from 'debug'
const debug = Debug('ui:seasonal')

/** @type {import('simple-store-svelte').Writable<import('./types.js').MissedCard[]>} */
export const airingCards = writable([])

/** @type {import('simple-store-svelte').Writable<import('./types.js').MissedCard[]>} */
export const catchUpCards = writable([])

/** Flat union kept for older callers */
export const missedCards = writable([])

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

/** @param {any} error */
function formatListError (error) {
  return error?.message || (typeof error === 'string' ? error : null) || String(error)
}

/**
 * Refresh seasonal home sections. Concurrent callers share one in-flight request.
 * @param {{ force?: boolean }} [opts]
 */
export async function refreshMissedCards ({ force = false } = {}) {
  if (refreshPromise && !force) return refreshPromise

  missedStatus.value = 'loading'
  missedError.value = null

  refreshPromise = (async () => {
    try {
      const { airing, catchUp } = await buildSeasonalHomeCards()
      airingCards.value = airing
      catchUpCards.value = catchUp
      missedCards.value = [...airing.filter((c) => c.behind > 0), ...catchUp]
      missedStatus.value = 'ready'
      scheduleLocalDiskScan([...airing, ...catchUp, ...(todayCards.value || [])])
      startLocalDiskWatch().catch(() => {})
      debug(`Seasonal home refreshed: ${airing.length} airing, ${catchUp.length} catch-up`)
      return { airing, catchUp }
    } catch (error) {
      debug('Failed to refresh seasonal home', error)
      missedError.value = formatListError(error)
      missedStatus.value = 'error'
      airingCards.value = []
      catchUpCards.value = []
      missedCards.value = []
      return { airing: [], catchUp: [] }
    } finally {
      refreshPromise = null
    }
  })()

  return refreshPromise
}

/**
 * @param {{ force?: boolean, dayAnchor?: Date | number }} [opts]
 */
export async function refreshTodayCards ({ force = false, dayAnchor } = {}) {
  if (todayPromise && !force && dayAnchor == null) return todayPromise

  const start = startOfLocalDay(dayAnchor ?? todayDayStart.value)
  todayDayStart.value = start
  todayStatus.value = 'loading'
  todayError.value = null

  todayPromise = (async () => {
    try {
      const cards = await buildDayCards(start)
      todayCards.value = cards
      todayStatus.value = 'ready'
      scheduleLocalDiskScan([...(airingCards.value || []), ...(catchUpCards.value || []), ...cards])
      startLocalDiskWatch().catch(() => {})
      debug(`Today section: ${cards.length} cards for ${start.toDateString()}`)
      return cards
    } catch (error) {
      debug('Failed to refresh today cards', error)
      todayError.value = formatListError(error)
      todayStatus.value = 'error'
      todayCards.value = []
      return []
    } finally {
      todayPromise = null
    }
  })()

  return todayPromise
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
