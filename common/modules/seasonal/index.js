import { ensureSeasonalSettings } from './settings.js'
import Debug from 'debug'
const debug = Debug('ui:seasonal')

let registered = false

/**
 * Boot the seasonal feature pack. Call once from App.svelte.
 * Idempotent and safe when seasonal is disabled.
 * AutoGrab is loaded lazily so torrent.js is not pulled into the initial App graph.
 */
export function registerSeasonal () {
  if (registered) return
  registered = true
  ensureSeasonalSettings()
  import('./grab/client.js')
    .then(({ startGrabClient }) => startGrabClient())
    .catch((e) => debug('grab client failed to start', e))
  debug('Seasonal feature pack registered')
}

export { seasonalEnabled, useSeasonalHome, useWeekSchedule } from './featureFlags.js'
export { seasonalSettings, getSeasonalSettings, updateSeasonalSettings, ensureSeasonalSettings } from './settings.js'
export {
  airingCards,
  catchUpCards,
  missedCards,
  missedStatus,
  missedError,
  refreshMissedCards,
  todayCards,
  todayDayStart,
  todayStatus,
  todayError,
  refreshTodayCards,
  shiftTodayDay,
  goToToday
} from './stores.js'
export {
  weekColumns,
  weekStart,
  weekStatus,
  weekError,
  weekListOnly,
  weekListMode,
  refreshWeekSchedule,
  cycleWeekListMode,
  shiftWeek,
  goToThisWeek
} from './scheduleStores.js'
export { buildMissedCards, buildSeasonalHomeCards, buildDayCards, isCurrentlyAiring } from './missed.js'
export { buildWeekSchedule, collectScheduleEntries } from './weekSchedule.js'
export { getSeasonalListEntries } from './listTargets.js'
export { openAnimeDetails, playMissedEpisode, mediaTitle, mediaCover } from './hooks.js'
