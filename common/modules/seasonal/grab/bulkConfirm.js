/**
 * Bulk auto-download confirmation gate (pure logic + UI store).
 *
 * When a sweep (startup, turning automatic downloads on, or "Download missing episodes") is about
 * to enqueue BULK_CONFIRM_THRESHOLD (5) or more episodes at once, ask the user first with the list
 * of episodes so they are not surprised by a wave of downloads starting at once.
 *
 * When no UI dialog is mounted (e.g. headless Node selftests), `confirmBulkGrab` approves all
 * targets immediately so automated tests never hang.
 */
import { writable } from 'simple-store-svelte'

export const BULK_CONFIRM_THRESHOLD = 5

/**
 * @typedef {{
 *   anilistId: number,
 *   nextEpisode: number,
 *   displayTitle?: string,
 *   cover?: string,
 *   airedAt?: number | null
 * }} BulkGrabTarget
 */

/**
 * @typedef {{
 *   targets: BulkGrabTarget[],
 *   overflowCount: number,
 *   source: 'auto' | 'manual',
 *   resolve: (selected: BulkGrabTarget[]) => void
 * }} BulkGrabPrompt
 */

/** @type {import('simple-store-svelte').Writable<BulkGrabPrompt | null>} */
export const bulkGrabPrompt = writable(null)

let uiMountCount = 0

/**
 * Called by `BulkGrabConfirmDialog.svelte` when mounted so `confirmBulkGrab` knows a user can answer.
 * @returns {() => void} unregister callback
 */
export function registerBulkConfirmUi () {
  uiMountCount++
  return () => {
    uiMountCount = Math.max(0, uiMountCount - 1)
  }
}

/** @returns {boolean} */
export function isBulkConfirmUiMounted () {
  return uiMountCount > 0
}

/**
 * Pure check for whether a batch of eligible targets should ask for confirmation.
 * @param {BulkGrabTarget[]} targets
 * @param {{ threshold?: number }} [opts]
 */
export function needsBulkConfirm (targets, { threshold = BULK_CONFIRM_THRESHOLD } = {}) {
  return Array.isArray(targets) && targets.length >= threshold
}

/**
 * Ask the user to confirm downloading `targets` when there are >= BULK_CONFIRM_THRESHOLD of them.
 * Resolves to the subset of `targets` the user chose to download (or `[]` if cancelled).
 *
 * @param {BulkGrabTarget[]} targets
 * @param {{ overflowCount?: number, source?: 'auto' | 'manual', forcePrompt?: boolean }} [opts]
 * @returns {Promise<BulkGrabTarget[]>}
 */
export function confirmBulkGrab (targets, { overflowCount = 0, source = 'auto', forcePrompt = false } = {}) {
  if (!Array.isArray(targets) || !targets.length) return Promise.resolve([])
  if (!forcePrompt && !needsBulkConfirm(targets)) return Promise.resolve(targets)
  if (!forcePrompt && uiMountCount <= 0) return Promise.resolve(targets)

  // If a dialog is already open, resolve it as cancelled before replacing so no caller hangs forever.
  if (bulkGrabPrompt.value?.resolve) {
    const prev = bulkGrabPrompt.value
    bulkGrabPrompt.value = null
    prev.resolve([])
  }

  return new Promise((resolve) => {
    bulkGrabPrompt.value = {
      targets,
      overflowCount: Math.max(0, Number(overflowCount) || 0),
      source,
      resolve
    }
  })
}

/**
 * Answer the currently open bulk confirmation prompt.
 * @param {BulkGrabTarget[]} selected
 */
export function resolveBulkGrab (selected) {
  const current = bulkGrabPrompt.value
  if (!current) return
  bulkGrabPrompt.value = null
  current.resolve(Array.isArray(selected) ? selected : [])
}
