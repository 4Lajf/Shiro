import { writable } from 'simple-store-svelte'
import { buildSeasonalHomeCards, buildDayCards } from './missed.js'
import { startOfLocalDay, addLocalDays } from './weekSchedule.js'
import { scheduleLocalDiskScan, startLocalDiskWatch } from './grab/localDisk.js'
import { localList } from '@/modules/localList/index.js'
import Helper from '@/modules/providers/helper.js'
import { settings } from '@/modules/settings.js'
import { shownByAdult } from '@/modules/anime/adultContent.js'
import Debug from 'debug'
const debug = Debug('ui:seasonal')

/** @type {import('simple-store-svelte').Writable<import('./types.js').MissedCard[]>} */
export const airingCards = writable([])

/** @type {import('simple-store-svelte').Writable<import('./types.js').MissedCard[]>} */
export const catchUpCards = writable([])

/** @type {import('simple-store-svelte').Writable<'idle' | 'loading' | 'ready' | 'error'>} */
export const missedStatus = writable('idle')


/** Cards airing on the selected calendar day (release order) */
export const todayCards = writable([])

/** Start of the day currently shown in the Today section */
export const todayDayStart = writable(startOfLocalDay(Date.now()))

/** @type {import('simple-store-svelte').Writable<'idle' | 'loading' | 'ready' | 'error'>} */
export const todayStatus = writable('idle')


let refreshPromise = null
/** The newest home load asked for: an older one that answers later is dropped. */
let homeAsk = 0
let todayPromise = null
/** The newest Today load asked for: an older one that answers later (day arrows pressed quickly) is dropped. */
let todayAsk = 0
/** The section shows today, not a day picked with the arrows: past midnight it moves on to the new day. */
let followsToday = true


/**
 * Refresh seasonal home sections. Concurrent callers share one in-flight request.
 * `quiet`: a rebuild behind the shown cards (the list changed, an episode aired): no loading state, and a failure leaves them as they are.
 * @param {{ force?: boolean, quiet?: boolean }} [opts]
 */
export async function refreshMissedCards ({ force = false, quiet = false } = {}) {
  if (refreshPromise && !force) return refreshPromise

  const ask = ++homeAsk
  // It takes the place of a load the page is showing: then it is the one that has to end that.
  if (missedStatus.value === 'loading') quiet = false
  if (!quiet) {
    missedStatus.value = 'loading'
  }

  const mine = refreshPromise = (async () => {
    try {
      const { airing, catchUp } = await buildSeasonalHomeCards()
      if (ask !== homeAsk) return { airing, catchUp }
      airingCards.value = airing
      catchUpCards.value = catchUp
      missedStatus.value = 'ready'
      armAirTimer()
      scheduleLocalDiskScan([...airing, ...catchUp, ...(todayCards.value || [])])
      startLocalDiskWatch().catch(() => {})
      debug(`Seasonal home refreshed: ${airing.length} airing, ${catchUp.length} catch-up`)
      return { airing, catchUp }
    } catch (error) {
      debug('Failed to refresh seasonal home', error)
      // Cards already on screen stay: a failed re-read is no reason to empty the page.
      if (ask !== homeAsk || quiet || airingCards.value.length || catchUpCards.value.length) {
        if (ask === homeAsk && !quiet) missedStatus.value = 'ready'
        return { airing: airingCards.value, catchUp: catchUpCards.value }
      }
      missedStatus.value = 'error'
      return { airing: [], catchUp: [] }
    } finally {
      if (refreshPromise === mine) refreshPromise = null
    }
  })()

  return refreshPromise
}

/**
 * @param {{ force?: boolean, dayAnchor?: Date | number, quiet?: boolean }} [opts]
 */
export async function refreshTodayCards ({ force = false, dayAnchor, quiet = false } = {}) {
  if (todayPromise && !force && dayAnchor == null) return todayPromise

  const today = startOfLocalDay(Date.now()).getTime()
  if (dayAnchor != null) followsToday = startOfLocalDay(dayAnchor).getTime() === today
  const start = startOfLocalDay(dayAnchor ?? (followsToday ? today : todayDayStart.value))
  // Another day than the one shown: its cards are not this day's, so they do not stand in for a failed load.
  if (start.getTime() !== todayDayStart.value.getTime()) quiet = false
  const ask = ++todayAsk
  todayDayStart.value = start
  if (todayStatus.value === 'loading') quiet = false
  if (!quiet) {
    todayStatus.value = 'loading'
  }

  const mine = todayPromise = (async () => {
    try {
      const cards = await buildDayCards(start)
      if (ask !== todayAsk) return cards
      todayCards.value = cards
      todayStatus.value = 'ready'
      armAirTimer()
      scheduleLocalDiskScan([...(airingCards.value || []), ...(catchUpCards.value || []), ...cards])
      startLocalDiskWatch().catch(() => {})
      debug(`Today section: ${cards.length} cards for ${start.toDateString()}`)
      return cards
    } catch (error) {
      debug('Failed to refresh today cards', error)
      if (ask !== todayAsk || quiet) return todayCards.value
      todayStatus.value = 'error'
      todayCards.value = []
      return []
    } finally {
      if (todayPromise === mine) todayPromise = null
    }
  })()

  return todayPromise
}

/** What the Adult content setting hides goes at once; what it shows again comes with the next build. */
let adult = settings.value.adult
settings.subscribe((value) => {
  if (value.adult === adult) return
  adult = value.adult
  for (const store of [airingCards, catchUpCards, todayCards]) store.value = shownByAdult(store.value, adult, (card) => card.media)
  if (missedStatus.value !== 'idle') rebuildQuietly()
})

let airTimer = null
let keeping = false

function rebuildQuietly () {
  refreshMissedCards({ force: true, quiet: true })
  refreshTodayCards({ force: true, quiet: true })
}

/** One timer for the next episode to air among the shown cards, or the end of the day: the home is rebuilt just after it, so its counts, target episode and day move on by themselves. */
function armAirTimer () {
  clearTimeout(airTimer)
  airTimer = null
  if (!keeping) return
  const now = Date.now()
  const times = [...(airingCards.value || []), ...(todayCards.value || [])].map((card) => card.airsAtMs).filter((t) => t != null && t > now)
  times.push(addLocalDays(now, 1).getTime())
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
  const unsubLocal = localList.onChange?.(() => {
    if (!Helper.isAuthorized()) rebuildQuietly()
  })
  armAirTimer()
  return () => {
    keeping = false
    unsubscribe?.()
    unsubLocal?.()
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
