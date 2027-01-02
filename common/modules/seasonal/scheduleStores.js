import { writable } from 'simple-store-svelte'
import { buildWeekSchedule, startOfLocalDay, startOfWeekMonday } from './weekSchedule.js'
import { addLocalDays, startOfLocalWeek } from './watchCalendarCore.js'
import { page } from '@/modules/navigation.js'
import { SUPPORTS } from '@/modules/support.js'
import Helper from '@/modules/providers/helper.js'
import { settings } from '@/modules/settings.js'
import { shownByAdult } from '@/modules/anime/adultContent.js'
import Debug from 'debug'
const debug = Debug('ui:seasonal:schedule')

/** @typedef {'show' | 'hide' | 'all'} ScheduleListMode */
/** @typedef {'airing' | 'calendar'} ScheduleView */

const VIEW_KEY = 'shiro-schedule-view'

function readStoredView () {
  try {
    const v = globalThis.localStorage?.getItem(VIEW_KEY)
    return v === 'calendar' || v === 'airing' ? v : 'airing'
  } catch {
    return 'airing'
  }
}

/**
 * Which week the Schedule shows: what airs (`'airing'`) or the viewer's own sessions (`'calendar'`, "My calendar").
 * Kept across visits only when picked with its tab (`setScheduleView`); Home's day arrows may open one view for one visit.
 * @type {import('simple-store-svelte').Writable<ScheduleView>}
 */
export const scheduleView = writable(readStoredView())

/** Local Monday (ms) of the last week the Airing view finished loading, or null: switching back fetches only when it differs. */
let airingLoadedWeekMs = null
/** The week (local Monday, ms) and list the newest Airing load is for, while it runs. @type {{ weekMs: number, mode: ScheduleListMode } | null} */
let airingLoading = null
/** The view was set for one visit (Home), not by its tab: the page puts the kept one back when it closes. */
let scheduleViewOverride = false

export function getAiringLoadedWeekMs () {
  return airingLoadedWeekMs
}

/** Whether the week and list the page shows are the ones being loaded now (a load left from an earlier visit may be for others). */
export function isAiringWeekLoading () {
  return airingLoading != null && airingLoading.weekMs === weekStart.value?.getTime() && airingLoading.mode === weekListMode.value
}

export function resetAiringLoadedWeek () {
  airingLoadedWeekMs = null
}

/** The viewer picked a view with its tab: it is kept for the next visits. @param {ScheduleView} view */
export function setScheduleView (view) {
  const next = view === 'calendar' ? 'calendar' : 'airing'
  scheduleViewOverride = false
  try { globalThis.localStorage?.setItem(VIEW_KEY, next) } catch {}
  if (scheduleView.value !== next) scheduleView.value = next
}

/** The Schedule page closed: a view set for one visit goes back to the one kept. */
export function restoreScheduleViewIfOverridden () {
  if (!scheduleViewOverride) return
  scheduleViewOverride = false
  const kept = readStoredView()
  if (scheduleView.value !== kept) scheduleView.value = kept
}

/** @type {import('simple-store-svelte').Writable<import('./types.js').WeekColumn[]>} */
export const weekColumns = writable([])

/** @type {import('simple-store-svelte').Writable<Date>} */
export const weekStart = writable(startOfWeekMonday(Date.now()))

/** Local-midnight timestamp of the day pre-selected on the Schedule page, or null for none. @type {import('simple-store-svelte').Writable<number | null>} */
export const selectedScheduleDay = writable(null)

// This week and today move on with the time, in an app left open for days. A week or a day the viewer picked stays.
let isOnThisWeek = true
let isOnToday = false
let seenWeekMs = null
weekStart.subscribe((start) => {
  const ms = start?.getTime()
  if (ms === seenWeekMs) return // loaded again, not picked
  seenWeekMs = ms
  isOnThisWeek = ms === startOfWeekMonday(Date.now()).getTime()
})
selectedScheduleDay.subscribe((ms) => { isOnToday = ms != null && ms === startOfLocalDay(Date.now()).getTime() })

/**
 * Move the week and the day on when they were this week and today. The page asks for it when it opens and while it is open.
 * @returns {boolean} whether another week is shown now
 */
export function moveScheduleToNow () {
  const today = startOfLocalDay(Date.now()).getTime()
  if (isOnToday && selectedScheduleDay.value !== today) selectedScheduleDay.value = today
  const week = startOfWeekMonday(Date.now())
  if (!isOnThisWeek || week.getTime() === weekStart.value?.getTime()) return false
  if (selectedScheduleDay.value !== today) selectedScheduleDay.value = null // a day of the week that is over
  weekStart.value = week
  return true
}

/** @type {import('simple-store-svelte').Writable<'idle' | 'loading' | 'ready' | 'error'>} */
export const weekStatus = writable('idle')

/** The week shown is made of the shows the app had stored, because its source did not answer: the page says so and offers another try. */
export const weekIncomplete = writable(false)


/**
 * Global schedule list filter: show = my list, hide = exclude my list, all = everything.
 * @type {import('simple-store-svelte').Writable<ScheduleListMode>}
 */
export const weekListMode = writable(Helper.hasList() ? 'show' : 'all')

/** What the Adult content setting hides goes at once; what it shows again comes with the next load. */
let adult = settings.value.adult
settings.subscribe((value) => {
  if (value.adult === adult) return
  adult = value.adult
  airingLoadedWeekMs = null
  weekColumns.value = weekColumns.value.map((column) => ({ ...column, entries: shownByAdult(column.entries, adult, (entry) => entry.media) }))
})

let weekPromise = null
let fetchSeq = 0

/**
 * Load the Airing week. Only the newest call's answer is applied; one that arrives after the viewer moved to "My calendar"
 * is dropped too, and the next visit to Airing loads again.
 * @param {{ force?: boolean, weekAnchor?: Date | number, listMode?: ScheduleListMode }} [opts]
 */
export async function refreshWeekSchedule ({ force = false, weekAnchor, listMode } = {}) {
  if (weekPromise && !force && weekAnchor == null && listMode == null) return weekPromise

  if (listMode != null) weekListMode.value = listMode

  const anchor = weekAnchor != null ? weekAnchor : weekStart.value
  const start = startOfWeekMonday(anchor)
  weekStart.value = start
  weekStatus.value = 'loading'
  const seq = ++fetchSeq
  const mode = weekListMode.value
  airingLoading = { weekMs: start.getTime(), mode }
  // Another view, or another week or list chosen since without a load of its own (the page opens on it next): this answer is not it.
  const movedOn = () => scheduleView.value !== 'airing' || !isAiringWeekLoading()

  const job = (async () => {
    try {
      const result = await buildWeekSchedule(start, {
        listOnly: mode === 'show',
        excludeList: mode === 'hide'
      })
      if (seq !== fetchSeq) return null
      if (movedOn()) {
        weekStatus.value = 'idle'
        airingLoadedWeekMs = null
        return null
      }
      // Nothing came at all: that is a failed load, not a week with nothing in it.
      if (result.unanswered && !result.entries.length) throw new Error('the schedule did not load')
      weekColumns.value = result.columns
      weekIncomplete.value = result.unanswered
      weekStart.value = result.weekStart
      weekStatus.value = 'ready'
      // An incomplete week does not count as loaded: the next visit asks again.
      airingLoadedWeekMs = result.unanswered ? null : result.weekStart.getTime()
      debug(`Week schedule: ${result.entries.length} entries (${mode})`)
      return result
    } catch (error) {
      if (seq !== fetchSeq) return null
      debug('Failed to refresh week schedule', error)
      if (movedOn()) {
        weekStatus.value = 'idle'
        airingLoadedWeekMs = null
        return null
      }
      weekStatus.value = 'error'
      weekColumns.value = []
      weekIncomplete.value = false
      airingLoadedWeekMs = null
      return null
    } finally {
      if (seq === fetchSeq) {
        weekPromise = null
        airingLoading = null
      }
    }
  })()
  weekPromise = job
  return job
}

/**
 * The week before or after. "My calendar" draws its weeks itself: only the week moves (local days, so a clock change never
 * shifts it), with no Airing fetch.
 * @param {number} deltaWeeks
 */
export async function shiftWeek (deltaWeeks) {
  const next = addLocalDays(weekStart.value, Number(deltaWeeks || 0) * 7)
  selectedScheduleDay.value = null
  if (scheduleView.value === 'calendar') {
    weekStart.value = startOfLocalWeek(next)
    return null
  }
  return refreshWeekSchedule({ force: true, weekAnchor: next })
}

export async function goToThisWeek () {
  selectedScheduleDay.value = startOfLocalDay(Date.now()).getTime()
  if (scheduleView.value === 'calendar') {
    weekStart.value = startOfLocalWeek(Date.now())
    return null
  }
  return refreshWeekSchedule({ force: true, weekAnchor: Date.now() })
}

/**
 * Open the Schedule page with a specific local calendar day pre-selected (and its week loaded). `view` opens that view for
 * this one visit (it is not kept).
 * @param {Date | number} dateOrMs
 * @param {{ view?: ScheduleView }} [opts]
 */
export function openScheduleForDay (dateOrMs, { view = 'airing' } = {}) {
  const target = startOfLocalDay(dateOrMs)
  const nextView = view === 'calendar' ? 'calendar' : 'airing'
  if (scheduleView.value !== nextView) {
    scheduleView.value = nextView
    scheduleViewOverride = true
  }
  selectedScheduleDay.value = target.getTime()
  weekStart.value = startOfWeekMonday(target)
  if (page.value === page.SCHEDULE) {
    if (nextView === 'airing') refreshWeekSchedule({ force: true, weekAnchor: target })
  } else {
    const from = typeof document !== 'undefined' ? document.activeElement : null
    page.navigateTo(page.SCHEDULE)
    if (SUPPORTS.isTV) focusScheduleDay(from)
  }
}

// On a TV the Schedule opened from Home with nothing focused: once the week is drawn, the remote lands on the day's head the page
// marks (data-dpad-entry: the chosen day, else today), else the chosen day's head (review of 4 Dec).
/** @param {Element | null} from the control the Schedule was opened from */
function focusScheduleDay (from, tries = 0) {
  setTimeout(() => {
    if (page.value !== page.SCHEDULE) return
    // Not when the focus already went somewhere on its own (a press of the remote while the week loads).
    const now = document.activeElement
    if (now && now !== document.body && now !== from && now.isConnected) return
    const calendar = scheduleView.value === 'calendar'
    if (calendar || weekStatus.value === 'ready') {
      /** @type {HTMLElement | null} */
      const head = document.querySelector('.week-schedule .col-head-btn[data-dpad-entry]') ||
        document.querySelector('.week-schedule .week-col.selected .col-head-btn') ||
        // An empty "My calendar": its one button.
        document.querySelector('.week-schedule [data-dpad-entry]')
      if (head) {
        head.focus({ preventScroll: true })
        return
      }
    } else if (weekStatus.value === 'error') return
    // The week may still be loading: try again for up to about ten seconds.
    if (tries < 100) focusScheduleDay(from, tries + 1)
  }, tries ? 100 : 0)
}
