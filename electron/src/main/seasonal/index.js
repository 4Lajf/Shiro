import { registerSeasonalIpc } from './ipc.js'
import { registerIdentityApi } from './identityApi.js'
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
  appCtx.seasonal = {
    running: false,
    lastPollAt: null,
    nextPollAt: null,
    quiet: false,
    settings: null
  }
  registerSeasonalIpc(appCtx)
  registerIdentityApi(appCtx)
  debug('Seasonal AutoGrab attached')
}
