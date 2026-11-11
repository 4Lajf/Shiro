/**
 * A press held in place: how a hover text is read where there is no hover (a touch screen). The finger goes down, stays within a
 * few pixels for a moment, and the hold fires; moving away or lifting before that is an ordinary tap or a scroll. Used by
 * hoverTip.js for every hover text of the app (owner 2026-11-10: Android/TV matters; 2026-11-11: hover text stays the desktop
 * way, the same words must be reachable on touch and TV).
 *
 * No DOM: the caller feeds it pointer positions. Selftest: scripts/press-hold-selftest.mjs.
 */

/** How long a finger rests before the hold fires: longer than a tap, shorter than the system's own long-press menu feels slow. */
export const HOLD_MS = 500
/** A finger is never perfectly still: movement within this many pixels is still a hold. */
export const HOLD_SLOP_PX = 10
/** A tip shown by a hold (or by focus) stays this long by itself: there is no "pointer left" on a touch screen. */
export const HELD_TIP_MS = 4_000

/**
 * @template T
 * @param {{ onHold: (press: { x: number, y: number, data: T }) => void, delay?: number, slop?: number,
 *   setTimer?: (fn: () => void, ms: number) => any, clearTimer?: (id: any) => void }} o
 */
export function createHold ({ onHold, delay = HOLD_MS, slop = HOLD_SLOP_PX, setTimer = setTimeout, clearTimer = clearTimeout }) {
  /** @type {{ x: number, y: number, data: T } | null} */
  let press = null
  let timer = null
  let held = false

  function cancel () {
    if (timer != null) clearTimer(timer)
    timer = null
    press = null
  }

  return {
    /** The finger went down. @param {number} x @param {number} y @param {T} data what the hold is about (handed to `onHold`) */
    down (x, y, data) {
      cancel()
      held = false
      press = { x, y, data }
      timer = setTimer(() => {
        timer = null
        const fired = press
        press = null
        if (!fired) return
        held = true
        onHold(fired)
      }, delay)
    },
    /** The finger moved: too far, and it is a scroll or a drag, not a hold. @param {number} x @param {number} y */
    move (x, y) {
      if (press && Math.hypot(x - press.x, y - press.y) > slop) cancel()
    },
    /** The finger lifted. @returns {boolean} whether this press was a hold (its tap must then do nothing) */
    up () {
      cancel()
      const was = held
      held = false
      return was
    },
    cancel
  }
}
