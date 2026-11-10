/**
 * The time limit of a connection check, one the app cannot trip by itself. A plain `setTimeout(() => controller.abort(), ms)` measures
 * the app as much as the network: while the window is busy (start-up, a big page being built) the answer waits to be read, the timer
 * fires the moment the window is free again, and the check is cut off with its answer already there. The app then decided it was
 * offline with the network up (2026-11-10: 2 of 4 starts on a busy PC, Home left with empty rows).
 *
 * When the timer fires late the window was busy, so the check gets its time again (at most `maxExtra` times); fired on time, it
 * aborts as before.
 * @param {{ abort: () => void }} controller
 * @param {number} ms
 * @param {{ now?: () => number, set?: (fn: () => void, ms: number) => any, clear?: (timer: any) => void, lateMs?: number, maxExtra?: number }} [o]
 * @returns {() => void} cancel
 */
export function patientAbort (controller, ms, { now = () => performance.now(), set = setTimeout, clear = clearTimeout, lateMs = 100, maxExtra = 3 } = {}) {
  let timer
  let extra = 0
  let due = now() + ms
  const fire = () => {
    if (now() - due > lateMs && extra < maxExtra) {
      extra++
      due = now() + ms
      timer = set(fire, ms)
      return
    }
    controller.abort()
  }
  timer = set(fire, ms)
  return () => clear(timer)
}
