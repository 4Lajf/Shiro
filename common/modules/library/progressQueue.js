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
  /** @type {number | null} */
  let lastSaved = null
  /** @type {Promise<void> | null} */
  let drainPromise = null

  function setPending (next) {
    if (pending === next) return
    pending = next
    onPendingChange(pending)
  }

  function drain () {
    if (saving && drainPromise) return drainPromise
    saving = true
    drainPromise = (async () => {
      try {
        while (!timer && pending != null) {
          const target = pending
          const baseline = lastSaved !== null ? lastSaved : Math.max(0, Number(getSaved()) || 0)
          if (target !== baseline) {
            const res = await save(target)
            if (res === false) {
              if (!timer) setPending(null)
              break
            }
            lastSaved = target
          }
          if (pending === target) setPending(null)
        }
      } catch {
        // Caller handles error reporting (toast); revert optimistic count to saved value.
        if (!timer) setPending(null)
      } finally {
        saving = false
        lastSaved = null
        drainPromise = null
      }
    })()
    return drainPromise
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
    if (timer) {
      clearTimer(timer)
      timer = 0
      return drain()
    }
    return drainPromise || Promise.resolve()
  }

  return {
    schedule,
    flush,
    getPending: () => pending,
    isSaving: () => saving
  }
}
