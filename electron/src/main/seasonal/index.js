import { registerSeasonalIpc } from './ipc.js'
import Debug from 'debug'
const debug = Debug('ui:seasonal:main')

/**
 * Attach seasonal AutoGrab services to the Electron App instance.
 * Idempotent.
 * @param {import('../app.js').default} appCtx
 */
export function attachSeasonal (appCtx) {
  if (appCtx.seasonalAttached) return
  appCtx.seasonalAttached = true
  registerSeasonalIpc(appCtx)
  debug('Seasonal AutoGrab attached')
}
