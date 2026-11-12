/**
 * The app's side of the fork note (forkNoticeCore.js has the rules): remembered in this install's own storage, drawn as a pop-up
 * message with its two buttons like the app's other questions, and never over a question that is already on screen.
 */
import { toast } from 'svelte-sonner'
import { COMMON } from '@/modules/bridge.js'
import { createForkNotice, ORIGINAL_SUPPORT_URL } from '@/modules/forkNoticeCore.js'

const SEEN_KEY = 'shiru.forkNoticeSeen'
/** How long the note stays by itself: it is not a question, and the same words stay in Settings → App. */
const NOTE_MS = 30_000

/** Opens the original author's support page (the Donate entries' page). */
export function openOriginalSupport () {
  COMMON.openURI(ORIGINAL_SUPPORT_URL)
}

const notice = createForkNotice({
  seen: () => { try { return localStorage.getItem(SEEN_KEY) === '1' } catch { return true } },
  markSeen: () => { try { localStorage.setItem(SEEN_KEY, '1') } catch {} },
  // A window that asks something, any pop-up message, or a page opened over the app (a show's page, the release window: the
  // note would sit on its first episode, seen in a build 2026-11-12) is on screen.
  busy: () => !!document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"], [data-sonner-toast], .modal.show'),
  show: (words) => toast(words.title, { description: words.text, duration: NOTE_MS, class: 'toast-stacked', action: { label: words.support, onClick: openOriginalSupport }, cancel: { label: words.close, onClick: () => {} } })
})

/** Called once when the app starts. */
export function startForkNotice () {
  notice.start()
}
