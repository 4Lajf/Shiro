import Debug from 'debug'
import { KEEPS_DOWNLOAD_RECORDS } from '@/modules/bridgeShiro.js'
import { SUPPORTS } from '@/modules/support.js'

const debug = Debug('ui:seasonal')

/**
 * Starts the automatic-download client (its code is loaded only now, so torrent.js is not pulled into the app's first modules).
 *
 * Not where no record of a download is kept (Android, the web page: bridgeShiro.js `KEEPS_DOWNLOAD_RECORDS`). There the client
 * started all the same and, with the switch on, asked the server and handed torrents to the engine while their record went to a
 * stand-in that keeps nothing: no row on the Seasonal page, nothing to say "already taken" (half-built audit 2026-11-12, HB09).
 * On Android Phone, interrupted user-initiated bulk downloads still resume cleanly via `resumePendingBulkJobs()`.
 * @returns {boolean} whether the client was started
 */
export function startAutomaticDownloads () {
  if (!KEEPS_DOWNLOAD_RECORDS) {
    debug('automatic downloads are not started: this system keeps no record of them')
    if (!SUPPORTS.isTV) {
      import('./grab/bulkQueue.js')
        .then(({ resumePendingBulkJobs }) => resumePendingBulkJobs())
        .catch((e) => debug('bulk queue resume failed', e))
    }
    return false
  }
  import('./grab/client.js')
    .then(({ startGrabClient }) => startGrabClient())
    .catch((e) => debug('grab client failed to start', e))
  return true
}
