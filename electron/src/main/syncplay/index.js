import { registerSyncplayIpc } from './ipc.js'

/**
 * @param {import('../app.js').default} appCtx
 */
export function attachSyncplay (appCtx) {
  registerSyncplayIpc(appCtx)
}
