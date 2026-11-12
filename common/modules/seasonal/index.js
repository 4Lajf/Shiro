import { ensureSeasonalSettings } from './settings.js'
import { startAutomaticDownloads } from './start.js'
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
  // (start.js: not on a system that keeps no record of automatic downloads.)
  startAutomaticDownloads()
  debug('Seasonal feature pack registered')
}

export { seasonalSettings, updateSeasonalSettings } from './settings.js'
export {
  airingCards,
  catchUpCards,
  missedStatus,
  refreshMissedCards,
  keepSeasonalHomeCurrent,
  todayCards,
  todayDayStart,
  todayStatus,
  refreshTodayCards,
  shiftTodayDay,
  goToToday
} from './stores.js'
