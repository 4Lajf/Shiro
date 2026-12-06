import { writable } from 'simple-store-svelte'
import { modal } from '@/modules/navigation.js'

/**
 * App-wide confirmation dialog queue, replacing Electron/Chromium's native `window.confirm`.
 *
 * Callers `await askConfirm({ title, message, detail, confirmLabel, cancelLabel })` and get a boolean.
 * Mounted once in `App.svelte` (`ConfirmDialog.svelte`). Integrated with `modal.CONFIRM_DIALOG` so
 * Android / mouse Back closes it as a cancellation, matching `DeleteFilesDialog.svelte`.
 */

/**
 * @typedef {{
 *   title: string,
 *   message?: string,
 *   detail?: string,
 *   confirmLabel?: string,
 *   cancelLabel?: string,
 *   danger?: boolean,
 *   resolve: (confirmed: boolean) => void
 * }} ConfirmRequest
 */

/** @type {import('simple-store-svelte').Writable<ConfirmRequest | null>} */
export const confirmDialog = writable(null)

/** @type {ConfirmRequest[]} */
const queue = []

function showNext () {
  const next = queue.shift() || null
  confirmDialog.value = next
  if (next) modal.open(modal.CONFIRM_DIALOG, { title: next.title })
  else modal.close(modal.CONFIRM_DIALOG)
}

/**
 * Ask the user a yes/no confirmation question using Shiru's own in-app dialog.
 *
 * @param {{
 *   title: string,
 *   message?: string,
 *   detail?: string,
 *   confirmLabel?: string,
 *   cancelLabel?: string,
 *   danger?: boolean
 * } | string} opts
 * @returns {Promise<boolean>}
 */
export function askConfirm (opts) {
  if (typeof window === 'undefined') return Promise.resolve(true)
  const spec = typeof opts === 'string' ? { title: opts } : (opts || {})
  return new Promise((resolve) => {
    /** @type {ConfirmRequest} */
    const request = {
      title: String(spec.title || 'Are you sure?'),
      message: (spec.message ?? spec.body) ? String(spec.message ?? spec.body) : '',
      detail: spec.detail ? String(spec.detail) : '',
      confirmLabel: String(spec.confirmLabel || 'Confirm'),
      cancelLabel: String(spec.cancelLabel || 'Cancel'),
      danger: !!spec.danger,
      resolve
    }
    if (!confirmDialog.value) {
      confirmDialog.value = request
      modal.open(modal.CONFIRM_DIALOG, { title: request.title })
    } else {
      queue.push(request)
    }
  })
}

/**
 * Resolve the currently shown confirmation dialog and advance to any queued one.
 * @param {boolean} confirmed
 */
export function resolveConfirm (confirmed) {
  const active = confirmDialog.value
  if (!active) return
  confirmDialog.value = null
  try { active.resolve(!!confirmed) } finally { showNext() }
}
