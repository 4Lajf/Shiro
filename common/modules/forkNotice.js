/**
 * The app's side of the fork note (forkNoticeCore.js has the rule: only on a press of Donate): drawn as a pop-up message with its
 * two buttons like the app's other notes. A second press while it is on screen shows the same note, not a second one.
 */
import { toast } from 'svelte-sonner'
import { COMMON } from '@/modules/bridge.js'
import { createForkNotice, ORIGINAL_SUPPORT_URL } from '@/modules/forkNoticeCore.js'

/** How long the note stays by itself: it is not a question. */
const NOTE_MS = 30_000

const notice = createForkNotice({
  show: (note) => toast(note.title, { id: 'fork-note', description: note.text, duration: NOTE_MS, class: 'toast-stacked', action: { label: note.support, onClick: note.onSupport }, cancel: { label: note.close, onClick: () => {} } }),
  open: (url) => COMMON.openURI(url)
})

/** Opens the original author's support page (the Settings card's button; the pop-up's button does the same). */
export function openOriginalSupport () {
  COMMON.openURI(ORIGINAL_SUPPORT_URL)
}

/** Every Donate entry of the app calls this. */
export function donatePressed () {
  notice.donate()
}
