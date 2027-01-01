/**
 * The questions an extension's update or changed code puts to the viewer (extensionPins.js), kept while they wait for an answer.
 *
 * A question is shown as a pop-up message for two minutes. A viewer who was not looking then had no place to answer it until
 * the app's next start. So every question is also kept here until it is answered, and Settings > Extensions lists the waiting
 * ones with the same two buttons (components/ExtensionQuestions.svelte).
 *
 * - Yes, in the pop-up or in Settings: the question's own `onYes` runs once, and the question is gone from both places.
 * - No in the pop-up, or the pop-up going away by itself: the question stays in Settings.
 * - No in Settings: the question is gone for this run (`onNo`). The app asks again at its next start, or when the viewer looks for
 *   updates or starts the extension by hand.
 * - The same question put again (same kind and title) replaces the one that waits.
 *
 * Pure: the caller gives how the list is published (`publish`), how a pop-up is shown (`show`, returning a handle) and closed
 * (`hide`). extensionQuestions.js is the app's own.
 */

/**
 * @typedef {{ kind: 'update' | 'changed' | 'loads', title: string, description: string, yes: string, no: string, onYes: () => any, onNo?: () => void }} ExtensionQuestion
 * @typedef {{ id: number, kind: 'update' | 'changed' | 'loads', title: string, description: string, yes: string, no: string }} WaitingQuestion
 */

/**
 * @param {{
 *   publish: (waiting: WaitingQuestion[]) => void,
 *   show?: (question: WaitingQuestion, yes: () => any) => any,
 *   hide?: (handle: any) => void
 * }} deps
 */
export function createExtensionQuestions ({ publish, show, hide }) {
  let nextId = 1
  /** @type {Array<ExtensionQuestion & { id: number }>} */
  let waiting = []
  /** The pop-up of each waiting question, to close it when the question is answered elsewhere. @type {Map<number, any>} */
  const popups = new Map()
  /** @param {ExtensionQuestion & { id: number }} q @returns {WaitingQuestion} */
  const view = ({ id, kind, title, description, yes, no }) => ({ id, kind, title, description, yes, no })
  const tell = () => publish(waiting.map(view))

  /** @param {number} id */
  function close (id) {
    waiting = waiting.filter((q) => q.id !== id)
    if (popups.has(id)) {
      const handle = popups.get(id)
      popups.delete(id)
      try { hide?.(handle) } catch (_) { /* a pop-up that is already gone */ }
    }
  }

  /**
   * Answer a waiting question. A question that no longer waits (answered already) does nothing.
   * @param {number} id @param {boolean} yes
   * @returns {any} what the question's `onYes` returned, for a yes
   */
  function answer (id, yes) {
    const question = waiting.find((q) => q.id === id)
    if (!question) return undefined
    close(id)
    tell()
    if (yes) return question.onYes()
    question.onNo?.()
    return undefined
  }

  return {
    /**
     * Put a question: it waits in the list and is shown as a pop-up.
     * @param {ExtensionQuestion} question
     * @returns {number} its id
     */
    put (question) {
      for (const old of waiting.filter((q) => q.kind === question.kind && q.title === question.title)) close(old.id)
      const id = nextId++
      const kept = { ...question, id }
      waiting = [...waiting, kept]
      tell()
      const handle = show?.(view(kept), () => answer(id, true))
      if (waiting.some((q) => q.id === id)) popups.set(id, handle)
      return id
    },
    answer,
    /** The questions that wait, oldest first. @returns {WaitingQuestion[]} */
    waiting: () => waiting.map(view)
  }
}
