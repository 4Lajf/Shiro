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
 * @typedef {{ text: string, bold?: boolean }} ConfirmMessagePart
 *
 * @typedef {{
 *   title: string,
 *   message?: string,
 *   messageParts?: ConfirmMessagePart[] | null,
 *   detail?: string,
 *   confirmLabel?: string,
 *   secondaryLabel?: string,
 *   cancelLabel?: string,
 *   danger?: boolean,
 *   mode?: 'confirm' | 'choice',
 *   resolve: (result: any) => void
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
 * Ask the user a yes/no confirmation question using Shiro's own in-app dialog.
 *
 * @param {{
 *   title: string,
 *   message?: string,
 *   messageParts?: ConfirmMessagePart[],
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
  const messageParts = Array.isArray(spec.messageParts) && spec.messageParts.length
    ? spec.messageParts.map((p) => ({ text: String(p?.text ?? ''), bold: Boolean(p?.bold) }))
    : null
  const fallbackMessage = messageParts ? messageParts.map((p) => p.text).join('') : ''
  return new Promise((resolve) => {
    /** @type {ConfirmRequest} */
    const request = {
      title: String(spec.title || 'Are you sure?'),
      message: (spec.message ?? spec.body) ? String(spec.message ?? spec.body) : fallbackMessage,
      messageParts,
      detail: spec.detail ? String(spec.detail) : '',
      confirmLabel: String(spec.confirmLabel || 'Confirm'),
      secondaryLabel: '',
      cancelLabel: String(spec.cancelLabel || 'Cancel'),
      danger: !!spec.danger,
      mode: 'confirm',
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
 * Ask the user to pick between two concrete actions (plus Cancel) using Shiro's in-app dialog.
 * Returns `'primary'`, `'secondary'`, or `null` when cancelled/dismissed.
 *
 * @param {{
 *   title: string,
 *   message?: string,
 *   detail?: string,
 *   primaryLabel: string,
 *   secondaryLabel: string,
 *   cancelLabel?: string
 * }} opts
 * @returns {Promise<'primary' | 'secondary' | null>}
 */
export function askChoice (opts) {
  if (typeof window === 'undefined') return Promise.resolve('secondary')
  const spec = opts || {}
  return new Promise((resolve) => {
    /** @type {ConfirmRequest} */
    const request = {
      title: String(spec.title || 'Choose an option'),
      message: (spec.message ?? spec.body) ? String(spec.message ?? spec.body) : '',
      messageParts: null,
      detail: spec.detail ? String(spec.detail) : '',
      confirmLabel: String(spec.primaryLabel || 'Confirm'),
      secondaryLabel: String(spec.secondaryLabel || 'Other'),
      cancelLabel: String(spec.cancelLabel || 'Cancel'),
      danger: false,
      mode: 'choice',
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
 * Resolve the currently shown confirmation/choice dialog and advance to any queued one.
 * @param {boolean | 'primary' | 'secondary' | null} result
 */
export function resolveConfirm (result) {
  const active = confirmDialog.value
  if (!active) return
  confirmDialog.value = null
  const out = active.mode === 'choice'
    ? (result === 'primary' || result === true ? 'primary' : (result === 'secondary' ? 'secondary' : null))
    : !!result
  try { active.resolve(out) } finally { showNext() }
}
