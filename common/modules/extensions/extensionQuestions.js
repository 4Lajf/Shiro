/**
 * The app's side of the extensions' waiting questions (extensionQuestionsCore.js has the rules): the list as a store for
 * Settings > Extensions, and each question as a pop-up message with its two buttons, two minutes on screen.
 */
import { writable } from 'simple-store-svelte'
import { toast } from 'svelte-sonner'
import { createExtensionQuestions } from '@/modules/extensions/extensionQuestionsCore.js'

/** The questions that wait for an answer, oldest first. @type {import('simple-store-svelte').Writable<import('./extensionQuestionsCore.js').WaitingQuestion[]>} */
export const waitingQuestions = writable([])

export const extensionQuestions = createExtensionQuestions({
  publish: (waiting) => waitingQuestions.set(waiting),
  show: ({ title, description, yes, no }, onYes) => toast(title, { description, duration: 120_000, action: { label: yes, onClick: onYes }, cancel: { label: no, onClick: () => {} } }),
  hide: (handle) => { if (handle != null) toast.dismiss?.(handle) }
})
