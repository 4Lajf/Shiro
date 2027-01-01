import log from 'electron-log'

/**
 * One step of closing the app. Whatever goes wrong in it is written to the log and the next step follows: a full disk or a file held
 * by another program stopped the exit half-way, and the app stayed behind with no window, no answer and its engine never told.
 * @template T
 * @param {string} name for the log
 * @param {() => T | Promise<T>} step
 * @param {number} [ms] the longest it may hold the exit back; 0 for as long as it takes
 * @returns {Promise<T | undefined>} what the step gave, or nothing when it failed or took too long
 */
export async function exitStep (name, step, ms = 10_000) {
  let timer
  try {
    const late = ms ? new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error(`not done after ${ms} ms`)), ms) }) : null
    const done = Promise.resolve(step())
    return await (late ? Promise.race([done, late]) : done)
  } catch (error) {
    try { log.warn(`[exit] ${name}:`, error?.message || error) } catch {}
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Asks a window to save what it has and waits for its answer: until it says so, until its page is gone (it can no longer answer, and
 * the exit stood still for the whole time), or for `ms` at most.
 * @param {{ contents: any, ipc: any, answer: string, ask: () => void, ms?: number }} o `contents`: the window's page; `answer`: the message it answers with
 * @returns {Promise<void>}
 */
export function askToSave ({ contents, ipc, answer, ask, ms = 5_000 }) {
  return new Promise((resolve) => {
    const gone = ['destroyed', 'render-process-gone']
    const done = () => {
      clearTimeout(timer)
      ipc.removeListener(answer, done)
      for (const event of gone) try { contents.removeListener?.(event, done) } catch {}
      resolve()
    }
    const timer = setTimeout(done, ms)
    ipc.once(answer, done)
    for (const event of gone) contents.once?.(event, done)
    try { ask() } catch { done() }
  })
}
