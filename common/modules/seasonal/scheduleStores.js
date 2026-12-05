import { writable } from 'simple-store-svelte'
import { buildWeekSchedule, startOfLocalDay, startOfWeekMonday } from './weekSchedule.js'
import { page } from '@/modules/navigation.js'
import { SUPPORTS } from '@/modules/support.js'
import Helper from '@/modules/providers/helper.js'
import Debug from 'debug'
const debug = Debug('ui:seasonal:schedule')

/** @typedef {'show' | 'hide' | 'all'} ScheduleListMode */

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

/**
 * @param {{ force?: boolean, weekAnchor?: Date | number, listMode?: ScheduleListMode }} [opts]
 */
export async function refreshWeekSchedule ({ force = false, weekAnchor, listMode } = {}) {
  if (weekPromise && !force && weekAnchor == null && listMode == null) return weekPromise

  if (listMode != null) weekListMode.value = listMode

  const anchor = weekAnchor != null ? weekAnchor : weekStart.value
  const start = startOfWeekMonday(anchor)
  weekStart.value = start
  weekStatus.value = 'loading'

  weekPromise = (async () => {
    try {
      const mode = weekListMode.value
      const result = await buildWeekSchedule(start, {
        listOnly: mode === 'show',
        excludeList: mode === 'hide'
      })
      weekColumns.value = result.columns
      weekStart.value = result.weekStart
      weekStatus.value = 'ready'
      debug(`Week schedule: ${result.entries.length} entries (${mode})`)
      return result
    } catch (error) {
      debug('Failed to refresh week schedule', error)
      weekStatus.value = 'error'
      weekColumns.value = []
      return null
    } finally {
      weekPromise = null
    }
  })()

  return weekPromise
}

/**
 * @param {number} deltaWeeks
 */
export async function shiftWeek (deltaWeeks) {
  const next = new Date(weekStart.value)
  next.setDate(next.getDate() + deltaWeeks * 7)
  selectedScheduleDay.value = null
  return refreshWeekSchedule({ force: true, weekAnchor: next })
}

export async function goToThisWeek () {
  selectedScheduleDay.value = startOfLocalDay(Date.now()).getTime()
  return refreshWeekSchedule({ force: true, weekAnchor: Date.now() })
}

/**
 * Open the Schedule page with a specific local calendar day pre-selected (and its week loaded).
 * @param {Date | number} dateOrMs
 */
export function openScheduleForDay (dateOrMs) {
  const target = startOfLocalDay(dateOrMs)
  selectedScheduleDay.value = target.getTime()
  weekStart.value = startOfWeekMonday(target)
  if (page.value === page.SCHEDULE) {
    refreshWeekSchedule({ force: true, weekAnchor: target })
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
    if (weekStatus.value === 'ready') {
      /** @type {HTMLElement | null} */
      const head = document.querySelector('.week-schedule .col-head-btn[data-dpad-entry]') || document.querySelector('.week-schedule .week-col.selected .col-head-btn')
      if (head) {
        head.focus({ preventScroll: true })
        return
      }
    } else if (weekStatus.value === 'error') return
    // The week may still be loading: try again for up to about ten seconds.
    if (tries < 100) focusScheduleDay(from, tries + 1)
  }, tries ? 100 : 0)
}
