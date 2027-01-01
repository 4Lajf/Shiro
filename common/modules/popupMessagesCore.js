/**
 * Which pop-up messages the viewer sees (Settings -> App -> Pop-up messages), for every `toast` of the app (popupMessages.js).
 *
 * "All" shows each of them. Any other choice leaves out what the app says by itself, but for the kinds it names. Three things always
 * reach the viewer: a message with a button or a question, one that stays until it is closed, and what answers something they just
 * pressed that did not work. Good news after a press ("List updated") is not among them. Plain and info messages mostly say why a press
 * did nothing ("Not saved on this device"), so they count as such an answer.
 *
 * Pure: no imports, no app state.
 */

/** How long after a press a message can still be its answer: a request that is not answered takes up to half a minute. */
export const ANSWER_MS = 30_000

/** The kinds a choice shows without a press. */
const SHOWN = { 'Warnings / Successes': ['warning', 'success'], Errors: ['error'], None: [] }

/**
 * @param {string} kind 'error' | 'warning' | 'success' | 'info' | 'message' | 'loading'
 * @param {Record<string, any> | undefined} opts the message's options; `always`: the viewer has to know, whatever they chose
 * @param {{ level?: string, sincePress?: number, isResult?: boolean }} [now] `isResult`: it ends something whose progress was left out
 */
export function showsPopup (kind, opts, { level = 'All', sincePress = Infinity, isResult = false } = {}) {
  const shown = SHOWN[level]
  if (!shown || shown.includes(kind)) return true
  if (opts?.action || opts?.cancel || opts?.always) return true
  if (kind === 'error' && (isResult || opts?.duration === Infinity)) return true
  return !['success', 'loading'].includes(kind) && sincePress <= ANSWER_MS
}

/**
 * The same `toast` with the choice applied to each of its kinds.
 * @param {any} toast @param {{ level: () => string | undefined, sincePress: () => number }} now
 */
export function applyPopupChoice (toast, { level, sincePress }) {
  let count = 0
  /** Messages left out whose end may still have to be told. @type {Set<string | number>} */
  const leftOut = new Set()
  for (const kind of ['error', 'warning', 'success', 'info', 'message', 'loading']) {
    const show = toast[kind]
    toast[kind] = (title, opts) => {
      const isShown = showsPopup(kind, opts, { level: level(), sincePress: sincePress(), isResult: leftOut.has(opts?.id) })
      if (kind !== 'loading') leftOut.delete(opts?.id)
      if (isShown) {
        if (!opts || !('always' in opts)) return show(title, opts)
        const { always, ...rest } = opts
        return show(title, rest)
      }
      // One it would have replaced is over. And always an id: closing "no id" closes every message on the screen.
      const id = opts?.id ?? `left-out-${++count}`
      if (opts?.id != null) toast.dismiss(id)
      if (kind === 'loading') leftOut.add(id)
      return id
    }
  }
  const promise = toast.promise
  toast.promise = (work, opts) => {
    const allows = (kind) => showsPopup(kind, opts, { level: level(), sincePress: sincePress(), isResult: true })
    return promise(work, opts && { ...opts, loading: allows('loading') ? opts.loading : undefined, success: allows('success') ? opts.success : undefined })
  }
}
