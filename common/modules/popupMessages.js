/**
 * The app's side of Settings -> App -> Pop-up messages (popupMessagesCore.js holds the rules): every `toast.error`, `toast.success`
 * and so on goes through it, so a place that shows one need not ask for the setting. Loaded with networking.js, after errorDetails.js:
 * the Copy button that one adds is no question to the viewer.
 */
import '@/modules/errorDetails.js'
import { toast } from 'svelte-sonner'
import { settings } from '@/modules/settings.js'
import { applyPopupChoice } from '@/modules/popupMessagesCore.js'

let pressedAt = -Infinity
if (typeof window !== 'undefined') for (const press of ['pointerdown', 'keydown', 'click', 'drop', 'paste']) window.addEventListener?.(press, () => { pressedAt = Date.now() }, { capture: true, passive: true })

applyPopupChoice(toast, { level: () => settings.value?.toasts, sincePress: () => Date.now() - pressedAt })
