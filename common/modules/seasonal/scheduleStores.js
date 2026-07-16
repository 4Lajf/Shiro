import { writable } from 'simple-store-svelte'
import { buildWeekSchedule, startOfWeekMonday } from './weekSchedule.js'
import Helper from '@/modules/providers/helper.js'
import Debug from 'debug'
const debug = Debug('ui:seasonal:schedule')

/** @typedef {'show' | 'hide' | 'all'} ScheduleListMode */

/** @type {import('simple-store-svelte').Writable<import('./types.js').WeekColumn[]>} */
export const weekColumns = writable([])

/** @type {import('simple-store-svelte').Writable<Date>} */
export const weekStart = writable(startOfWeekMonday(Date.now()))

/** @type {import('simple-store-svelte').Writable<'idle' | 'loading' | 'ready' | 'error'>} */
export const weekStatus = writable('idle')

/** @type {import('simple-store-svelte').Writable<string | null>} */
export const weekError = writable(null)

/**
 * Global schedule list filter: show = my list, hide = exclude my list, all = everything.
 * @type {import('simple-store-svelte').Writable<ScheduleListMode>}
 */
export const weekListMode = writable(Helper.isAuthorized() ? 'show' : 'all')

/** @deprecated use weekListMode — true when mode is 'show' */
export const weekListOnly = {
  get value () { return weekListMode.value === 'show' },
  set value (v) { weekListMode.value = v ? 'show' : 'all' },
  subscribe: weekListMode.subscribe
}

let weekPromise = null

/**
 * @param {{ force?: boolean, weekAnchor?: Date | number, listMode?: ScheduleListMode, listOnly?: boolean }} [opts]
 */
export async function refreshWeekSchedule ({ force = false, weekAnchor, listMode, listOnly } = {}) {
  if (weekPromise && !force && weekAnchor == null && listMode == null && listOnly == null) return weekPromise

  if (listMode != null) weekListMode.value = listMode
  else if (listOnly != null) weekListMode.value = listOnly ? 'show' : 'all'

  const anchor = weekAnchor != null ? weekAnchor : weekStart.value
  const start = startOfWeekMonday(anchor)
  weekStart.value = start
  weekStatus.value = 'loading'
  weekError.value = null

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
      weekError.value = error?.message || String(error)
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
 * Cycle Show All → Hide My Anime → Show My Anime (same as stock Schedule).
 */
export function cycleWeekListMode () {
  if (!Helper.isAuthorized()) {
    weekListMode.value = 'all'
    return refreshWeekSchedule({ force: true, listMode: 'all' })
  }
  const cur = weekListMode.value
  const next = cur === 'all' ? 'hide' : cur === 'hide' ? 'show' : 'all'
  return refreshWeekSchedule({ force: true, listMode: next })
}

/**
 * @param {number} deltaWeeks
 */
export async function shiftWeek (deltaWeeks) {
  const next = new Date(weekStart.value)
  next.setDate(next.getDate() + deltaWeeks * 7)
  return refreshWeekSchedule({ force: true, weekAnchor: next })
}

export async function goToThisWeek () {
  return refreshWeekSchedule({ force: true, weekAnchor: Date.now() })
}
