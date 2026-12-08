/**
 * The app's side of the fork note (forkNoticeCore.js has the rule: only on a press of Donate):
 * opens a centered modal dialog (ForkNoticeModal.svelte) instead of a toast notification.
 */
import { writable } from 'simple-store-svelte'
import { COMMON } from '@/modules/bridge.js'
import { createForkNotice, ORIGINAL_SUPPORT_URL } from '@/modules/forkNoticeCore.js'

/** Active fork-notice modal payload (`null` when closed). */
export const forkNoticeDialog = writable(null)

/** Closes the fork-notice modal if open. */
export function closeForkNotice () {
  forkNoticeDialog.set(null)
}

const notice = createForkNotice({
  show: (note) => { forkNoticeDialog.set(note) },
  open: (url) => COMMON.openURI(url)
})

/** Opens the original author's support page (the Settings card's button; the modal's button does the same). */
export function openOriginalSupport () {
  COMMON.openURI(ORIGINAL_SUPPORT_URL)
}

/** Every Donate entry of the app calls this. */
export function donatePressed () {
  notice.donate()
}
