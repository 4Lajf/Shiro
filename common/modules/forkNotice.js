/**
 * The app's side of the fork note (forkNoticeCore.js has the rules): remembered in this install's own storage, drawn as a pop-up
 * message with its two buttons like the app's other questions, and never over a question that is already on screen.
 */
import { toast } from 'svelte-sonner'
import { COMMON } from '@/modules/bridge.js'
import { createForkNotice, ORIGINAL_SUPPORT_URL } from '@/modules/forkNoticeCore.js'

const SEEN_KEY = 'shiru.forkNoticeSeen'

/** Opens the original author's support page (the Donate entries' page). */
export function openOriginalSupport () {
  COMMON.openURI(ORIGINAL_SUPPORT_URL)
}

const notice = createForkNotice({
  seen: () => { try { return localStorage.getItem(SEEN_KEY) === '1' } catch { return true } },
  markSeen: () => { try { localStorage.setItem(SEEN_KEY, '1') } catch {} },
  // A window that asks something, or any pop-up message, is on screen.
  busy: () => !!document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"], [data-sonner-toast]'),
  show: (words) => toast(words.title, { description: words.text, duration: 120_000, class: 'toast-stacked', action: { label: words.support, onClick: openOriginalSupport }, cancel: { label: words.close, onClick: () => {} } })
})

/** Called once when the app starts. */
export function startForkNotice () {
  notice.start()
}
