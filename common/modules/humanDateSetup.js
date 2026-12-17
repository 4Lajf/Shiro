/**
 * The app's start hands the viewer's hand-set Windows date and time patterns to the one place that writes dates (humanDate.js
 * `setDatePatterns`; owner 2026-11-13). Asked of the main process once and answered at once (electron/src/main/datePatterns.js),
 * so the first dates on screen are already written by them. Anywhere else (Android, a browser) there are none, and the
 * language and region decide as before.
 */
import { COMMON, ANDROID } from '@/modules/bridge.js'
import { SUPPORTS } from '@/modules/support.js'
import { setDatePatterns } from '@/modules/humanDate.js'

let raw = null
try { raw = COMMON.datePatterns?.() ?? null } catch (_) { raw = null }
setDatePatterns(raw)

// On Android, honor the system "Use 24-hour format" setting even when WebView's Intl locale defaults to 12-hour.
if (!raw && SUPPORTS.isAndroid && typeof ANDROID?.getDeviceSetupStatus === 'function') {
  Promise.resolve(ANDROID.getDeviceSetupStatus()).then((status) => {
    if (status && typeof status.is24Hour === 'boolean') {
      setDatePatterns({ shortTime: status.is24Hour ? 'HH:mm' : 'h:mm tt' })
    }
  }).catch(() => {})
}
