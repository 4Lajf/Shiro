/**
 * The app's side of the extensions' waiting questions (extensionQuestionsCore.js has the rules): the list as a store for
 * Settings > Extensions, and each question as a pop-up message with its two buttons, two minutes on screen.
 */
import { writable } from 'simple-store-svelte'
import { toast } from 'svelte-sonner'
import { createExtensionQuestions } from '@/modules/extensions/extensionQuestionsCore.js'

/** The class of an extension question's pop-up: shiru.css's stacked pop-up, the text in full lines and the two buttons under it.
 * Beside the text, long labels ("Use the new code") left it a word or two a line (app-68's look, 20 Nov 02:18). */
export const QUESTION_TOAST_CLASS = 'toast-stacked'

/** The questions that wait for an answer, oldest first. @type {import('simple-store-svelte').Writable<import('./extensionQuestionsCore.js').WaitingQuestion[]>} */
export const waitingQuestions = writable([])

export const extensionQuestions = createExtensionQuestions({
  publish: (waiting) => waitingQuestions.set(waiting),
  // Routine extension updates use a brief, low-prominence toast (15 s) — less prominent than the full app update modal —
  // while remaining answerable anytime in Settings > Extensions. Security warnings ('changed', 'loads') stay for 2 minutes.
  show: ({ kind, title, description, yes, no }, onYes) => toast(title, { description, duration: kind === 'update' ? 15_000 : 120_000, class: QUESTION_TOAST_CLASS, action: { label: yes, onClick: onYes }, cancel: { label: no, onClick: () => {} } }),
  hide: (handle) => { if (handle != null) toast.dismiss?.(handle) }
})
