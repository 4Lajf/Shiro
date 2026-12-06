/**
 * Cellular data warning guard for mobile streaming.
 * Checks `navigator.connection` (Network Information API on Android WebView / Chromium)
 * and asks once per session before starting a large stream on mobile data.
 */
import { SUPPORTS } from '@/modules/support.js'
import { settings } from '@/modules/settings.js'
import { askConfirm } from '@/modules/confirmDialog.js'

let cellularApprovedThisSession = false

/**
 * Pure check whether the current connection looks like metered cellular data.
 * @param {any} [conn]
 * @returns {boolean}
 */
export function isMeteredCellular (conn = typeof navigator !== 'undefined' ? (navigator.connection || navigator.mozConnection || navigator.webkitConnection) : null) {
  if (!conn) return false
  if (conn.type === 'cellular') return true
  if (conn.saveData === true) return true
  return false
}

/**
 * Ask once per session before streaming over cellular data when `warnOnCellular` is enabled on mobile.
 * Returns `true` to proceed with playback, `false` if the user cancelled.
 */
export async function confirmCellularStream () {
  if (!SUPPORTS.isAndroid || SUPPORTS.isTV) return true
  if (settings.value?.warnOnCellular === false) return true
  if (cellularApprovedThisSession) return true
  if (!isMeteredCellular()) return true
  const ok = await askConfirm({
    title: 'Stream on mobile data?',
    message: 'You are on a cellular connection. Streaming anime can use 500 MB–1.5 GB per episode.',
    confirmLabel: 'Stream anyway',
    cancelLabel: 'Cancel'
  })
  if (ok) cellularApprovedThisSession = true
  return !!ok
}

export function resetCellularSessionApproval () {
  cellularApprovedThisSession = false
}
