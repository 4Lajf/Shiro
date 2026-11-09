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

export { seasonalSettings, updateSeasonalSettings } from './settings.js'
export {
  airingCards,
  catchUpCards,
  missedStatus,
  missedError,
  refreshMissedCards,
  keepSeasonalHomeCurrent,
  todayCards,
  todayDayStart,
  todayStatus,
  todayError,
  refreshTodayCards,
  shiftTodayDay,
  goToToday
} from './stores.js'
