import { writable } from 'simple-store-svelte'
import { buildWeekSchedule, startOfLocalDay, startOfWeekMonday } from './weekSchedule.js'
import { addLocalDays, startOfLocalWeek } from './watchCalendarCore.js'
import { page } from '@/modules/navigation.js'
import { SUPPORTS } from '@/modules/support.js'
import Helper from '@/modules/providers/helper.js'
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
/** The view was set for one visit (Home), not by its tab: the page puts the kept one back when it closes. */
let scheduleViewOverride = false

export function getAiringLoadedWeekMs () {
  return airingLoadedWeekMs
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

/** @type {import('simple-store-svelte').Writable<'idle' | 'loading' | 'ready' | 'error'>} */
export const weekStatus = writable('idle')


/**
 * Global schedule list filter: show = my list, hide = exclude my list, all = everything.
 * @type {import('simple-store-svelte').Writable<ScheduleListMode>}
 */
export const weekListMode = writable(Helper.hasList() ? 'show' : 'all')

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

  const job = (async () => {
    try {
      const mode = weekListMode.value
      const result = await buildWeekSchedule(start, {
        listOnly: mode === 'show',
        excludeList: mode === 'hide'
      })
      if (seq !== fetchSeq) return null
      if (scheduleView.value !== 'airing') {
        weekStatus.value = 'idle'
        airingLoadedWeekMs = null
        return null
      }
      weekColumns.value = result.columns
      weekStart.value = result.weekStart
      weekStatus.value = 'ready'
      airingLoadedWeekMs = result.weekStart.getTime()
      debug(`Week schedule: ${result.entries.length} entries (${mode})`)
      return result
    } catch (error) {
      if (seq !== fetchSeq) return null
      debug('Failed to refresh week schedule', error)
      if (scheduleView.value !== 'airing') {
        weekStatus.value = 'idle'
        airingLoadedWeekMs = null
        return null
      }
      weekStatus.value = 'error'
      weekColumns.value = []
      airingLoadedWeekMs = null
      return null
    } finally {
      if (seq === fetchSeq) weekPromise = null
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
