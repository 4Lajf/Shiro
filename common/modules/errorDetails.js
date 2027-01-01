/**
 * The app's side of the "Show error details" switch (Settings -> App -> Troubleshooting; errorDetailsCore.js holds the rules).
 *
 * Pop-up messages: every `toast.error` and `toast.warning` of the app takes the raw error as `raw` in its options. With the switch off the option is dropped; with it on the raw text goes under the app's
 * own line with a Copy button. So a place that words an error only adds `raw: error` to the message it already shows.
 * Lines on a page: components/ErrorDetails.svelte.
 */
import { toast } from 'svelte-sonner'
import { settings } from '@/modules/settings.js'
import { copyToClipboard } from '@/modules/lib/clipboard.js'
import { popupOptions } from '@/modules/errorDetailsCore.js'

/** Whether the viewer switched error details on. */
export const errorDetailsOn = () => settings.value?.showErrorDetails === true

/** Copies error details, saying so. @param {string} text */
export function copyErrorDetails (text) {
  if (!text) return
  copyToClipboard(text)
}

// Installed when this file is first loaded. It is loaded with networking.js, which every screen loads and which is itself loaded
// after the settings are (settings.js reads the stored settings as it loads, so nothing here may run before the app's data is open).
for (const kind of ['error', 'warning']) {
  const show = toast[kind]
  toast[kind] = (title, opts) => show(title, popupOptions(title, opts, { on: errorDetailsOn(), copy: copyErrorDetails }))
}
