/**
 * Shared debounced, single-flight progress save queue used by desktop (`LibraryShowCard`)
 * and mobile (`LibraryMobileCard`) episode +/- steppers. Pure with injectable timers so
 * rapid taps, taps during an in-flight save, failure reverts, and unmount flushes are
 * unit-tested in plain Node.
 *
 * @param {{
 *   delayMs?: number,
 *   getSaved: () => number,
 *   save: (target: number) => void | Promise<void>,
 *   onPendingChange?: (pending: number | null) => void,
 *   setTimer?: typeof setTimeout,
 *   clearTimer?: typeof clearTimeout
 * }} opts
 */
export function createProgressSaveQueue ({
  delayMs = 600,
  getSaved,
  save,
  onPendingChange = () => {},
  setTimer = setTimeout,
  clearTimer = clearTimeout
}) {
  /** @type {number | null} */
  let pending = null
  /** @type {any} */
  let timer = 0
  let saving = false

  function setPending (next) {
    if (pending === next) return
    pending = next
    onPendingChange(pending)
  }

  async function drain () {
    if (saving) return
    saving = true
    try {
      while (!timer && pending != null) {
        const target = pending
        const saved = Math.max(0, Number(getSaved()) || 0)
        if (target !== saved) {
          await save(target)
        }
        if (pending === target) setPending(null)
      }
    } catch {
      // Caller handles error reporting (toast); revert optimistic count to saved value.
      if (!timer) setPending(null)
    } finally {
      saving = false
    }
  }

  /**
   * Queue an optimistic target episode count, debouncing rapid taps into one save.
   * @param {number} target
   */
  function schedule (target) {
    setPending(target)
    if (timer) clearTimer(timer)
    timer = setTimer(() => {
      timer = 0
      drain()
    }, delayMs)
  }

  /**
   * Flush any pending debounced tap immediately (e.g. on component destroy).
   * @returns {Promise<void>}
   */
  function flush () {
    if (!timer) return Promise.resolve()
    clearTimer(timer)
    timer = 0
    return drain()
  }

  return {
    schedule,
    flush,
    getPending: () => pending,
    isSaving: () => saving
  }
}
