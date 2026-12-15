/**
 * Cellular data warning guard for mobile streaming.
 * Checks `navigator.connection` (Network Information API on Android WebView / Chromium)
 * and asks once per session before starting a large stream on mobile data.
 */
import { SUPPORTS } from '@/modules/support.js'
import { settings } from '@/modules/settings.js'
import { askConfirm } from '@/modules/confirmDialog.js'

let cellularApprovedThisSession = false

if (typeof window !== 'undefined') {
  try {
    const conn = navigator?.connection || navigator?.mozConnection || navigator?.webkitConnection
    conn?.addEventListener?.('change', () => { cellularApprovedThisSession = false })
    window.addEventListener?.('online', () => { cellularApprovedThisSession = false })
  } catch {}
}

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
 * Async check that also queries native Android `ConnectivityManager.isActiveNetworkMetered()`
 * so metered 4G/5G connections stay detected even when a VPN (such as Tailscale) is active.
 */
export async function isMeteredCellularAsync () {
  if (isMeteredCellular()) return true
  if (SUPPORTS.isAndroid && typeof window !== 'undefined') {
    const plugin = window.Capacitor?.Plugins?.RemoteDiscovery
    if (plugin && typeof plugin.isNetworkMetered === 'function') {
      try {
        const res = await plugin.isNetworkMetered()
        if (res?.metered === true) return true
      } catch {}
    }
  }
  return false
}

const LARGE_CELLULAR_BYTES = 500 * 1024 * 1024 // 500 MB: re-confirm large single/bulk downloads on cellular

/**
 * Ask before streaming or downloading over cellular data when `warnOnCellular` is enabled on mobile.
 * Returns `true` to proceed, `false` if the user cancelled.
 * @param {{ action?: 'stream' | 'download', sizeBytes?: number }} [opts]
 */
export async function confirmCellularMedia ({ action = 'stream', sizeBytes = 0 } = {}) {
  if (!SUPPORTS.isAndroid || SUPPORTS.isTV) return true
  if (settings.value?.warnOnCellular === false) return true
  const isLarge = Number(sizeBytes) >= LARGE_CELLULAR_BYTES
  if (cellularApprovedThisSession && !isLarge) return true
  if (!(await isMeteredCellularAsync())) return true
  const isDownload = action === 'download'
  const ok = await askConfirm({
    title: isDownload ? 'Download on mobile data?' : 'Stream on mobile data?',
    message: isDownload
      ? 'You are on a cellular connection. Downloading anime episodes can use 500 MB to 1.5 GB per episode.'
      : 'You are on a cellular connection. Streaming anime can use 500 MB to 1.5 GB per episode.',
    confirmLabel: isDownload ? 'Download anyway' : 'Stream anyway',
    cancelLabel: 'Cancel'
  })
  if (ok && !isLarge) cellularApprovedThisSession = true
  return !!ok
}

/**
 * Ask once per session before streaming over cellular data when `warnOnCellular` is enabled on mobile.
 * Returns `true` to proceed with playback, `false` if the user cancelled.
 */
export async function confirmCellularStream () {
  return confirmCellularMedia({ action: 'stream' })
}
