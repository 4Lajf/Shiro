/**
 * The app's side of the extensions' waiting questions (extensionQuestionsCore.js has the rules): the list as a store for
 * Settings > Extensions, and each question as a pop-up message with its two buttons, two minutes on screen.
 */
import { writable } from 'simple-store-svelte'
import { toast } from 'svelte-sonner'
import { createExtensionQuestions } from '@/modules/extensions/extensionQuestionsCore.js'

/** The class of an extension question's pop-up: shiro.css's stacked pop-up, the text in full lines and the two buttons under it.
 * Beside the text, long labels ("Use the new code") left it a word or two a line (app-68's look, 20 Nov 02:18). */
export const QUESTION_TOAST_CLASS = 'toast-stacked'

/** The questions that wait for an answer, oldest first. @type {import('simple-store-svelte').Writable<import('./extensionQuestionsCore.js').WaitingQuestion[]>} */
export const waitingQuestions = writable([])

/** Number of approved extension updates currently downloading/reloading. */
export const updatingExtensionCount = writable(0)

function updateTitles (title) {
  const subject = String(title || '').replace(/^Update\s+/i, '').replace(/\?+$/, '').trim()
  return {
    loading: subject ? `Updating ${subject}…` : 'Updating extension…',
    done: subject ? `Updated ${subject}` : 'Extension updated'
  }
}

const core = createExtensionQuestions({
  publish: (waiting) => waitingQuestions.set(waiting),
  // Routine extension updates use a brief, low-prominence toast (15 s) with inline desktop/TV buttons (stacked on Phone),
  // while remaining answerable anytime in Settings > Extensions. Security warnings ('changed', 'loads') stay stacked for 2 minutes.
  show: ({ kind, title, description, yes, no }, onYes) => toast(title, { description, duration: kind === 'update' ? 15_000 : 120_000, type: kind === 'update' ? 'info' : 'warning', class: kind === 'update' ? 'toast-pair' : QUESTION_TOAST_CLASS, action: { label: yes, onClick: onYes }, cancel: { label: no, onClick: () => {} } }),
  hide: (handle) => { if (handle != null) toast.dismiss?.(handle) }
})

export const extensionQuestions = {
  ...core,
  put (question) {
    if (question?.kind !== 'update' || typeof question.onYes !== 'function') return core.put(question)
    const titles = updateTitles(question.title)
    const originalOnYes = question.onYes
    return core.put({
      ...question,
      onYes: async () => {
        updatingExtensionCount.update((n) => n + 1)
        const loadingId = toast.loading(titles.loading, { description: question.description, duration: Infinity })
        const securityBefore = waitingQuestions.value.filter((q) => q.kind !== 'update').length
        try {
          const result = await originalOnYes()
          const securityAfter = waitingQuestions.value.filter((q) => q.kind !== 'update').length
          if (securityAfter > securityBefore) {
            toast.dismiss?.(loadingId)
          } else if (result === 'later') {
            toast.message('The update is not ready yet', { id: loadingId, description: 'It is installed by itself once it is, within a day or so.', duration: 8_000 })
          } else if (result === false) {
            toast.error('Extension update failed', {
              id: loadingId,
              description: 'Could not download the update. Try again later.',
              duration: 6_000
            })
          } else {
            toast.success(titles.done, { id: loadingId, description: question.description, duration: 4_000 })
          }
          return result
        } catch (err) {
          toast.error('Extension update failed', {
            id: loadingId,
            description: err?.message || 'Could not update extension.',
            duration: 6_000
          })
          throw err
        } finally {
          updatingExtensionCount.update((n) => Math.max(0, n - 1))
        }
      }
    })
  }
}
