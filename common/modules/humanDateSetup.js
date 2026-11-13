/**
 * The app's start hands the viewer's hand-set Windows date and time patterns to the one place that writes dates (humanDate.js
 * `setDatePatterns`; owner 2026-11-13). Asked of the main process once and answered at once (electron/src/main/datePatterns.js),
 * so the first dates on screen are already written by them. Anywhere else (Android, a browser) there are none, and the
 * language and region decide as before.
 */
import { COMMON } from '@/modules/bridge.js'
import { setDatePatterns } from '@/modules/humanDate.js'

let raw = null
try { raw = COMMON.datePatterns?.() ?? null } catch (_) { raw = null }
setDatePatterns(raw)
