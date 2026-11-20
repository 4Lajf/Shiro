/**
 * Which open window the arrow keys stay in, and where the focus goes when it is not yet inside that window.
 *
 * The arrow-key move (click.js navigateDPad) looked only inside a '.modal.show'. The app's other windows are SoftModal shells
 * ('.modal-soft.show': the release window, Air dates, Profiles, the episode picker, Notifications, the update window, ...), so
 * behind one of them the arrows picked controls on the page underneath: the controls there are still "visible" under the
 * dimmed backdrop. Found by the arrow-keys walk of 20 Nov (item p2-2-49-walk-rest: the release window opened with Watch Now,
 * 0 of its 53 controls reached, the focus moving on Home behind it).
 *
 * Kept free of the DOM's globals so it can be tested with stand-ins (scripts/window-focus-selftest.mjs).
 */

/** The controls the arrow keys move between: the same list as click.js getKeyboardFocusableElements (the original's, kept there). */
export const CONTROL_SELECTOR = 'a[href], button:not([disabled], [tabindex="-1"]), fieldset:not([disabled]), input:not([disabled]), optgroup:not([disabled]), option:not([disabled]), select:not([disabled]), textarea:not([disabled]), details, [tabindex]:not([tabindex="-1"], [disabled]), [contenteditable], [controls]'

/** Every open window the arrows must stay inside. */
export const OPEN_WINDOW_SELECTOR = '.modal.show, .modal-soft.show'

/**
 * The window on top: the highest z-index, and of equal ones the last in the page (it is painted over the earlier ones).
 * @template T
 * @param {T[]} windows in document order
 * @param {(w: T) => number} zOf its z-index (NaN or 'auto' counts as 0)
 * @returns {T | null}
 */
export function topWindow (windows, zOf) {
  let best = null
  let bestZ = -Infinity
  for (const w of windows || []) {
    const z = Number(zOf(w)) || 0
    if (z >= bestZ) { best = w; bestZ = z }
  }
  return best
}

/**
 * When an arrow is pressed: the control to focus first because the focus is not on a control of the open window (it is behind
 * the window, on nothing, or on the window's own frame), or null when the normal move applies.
 * @param {{ contains: (el: any) => boolean } | null} root the open window, or null when none is open
 * @param {any} active document.activeElement
 * @param {any[]} controls the window's controls, in the arrow code's order (click.js getKeyboardFocusableElements)
 * @param {(el: any) => boolean} [isShown] whether a control can be seen (default: always)
 * @returns {any | null}
 */
export function entryControl (root, active, controls, isShown = () => true) {
  if (!root) return null
  const list = controls || []
  const onControl = !!active && root.contains(active) && list.includes(active)
  if (onControl) return null
  // Inside the window but on something the arrows do not list (a row the pointer clicked): the normal move starts from there.
  if (active && root.contains(active) && active !== root && !isFrame(active)) return null
  return list.find((c) => isShown(c)) ?? null
}

/**
 * The window's controls the arrows count, in their order, visible ones only (for SoftModal's move into a window that opens).
 * @param {Element} root
 * @returns {HTMLElement[]}
 */
export function windowControls (root) {
  if (!root) return []
  return /** @type {HTMLElement[]} */ ([...root.querySelectorAll(CONTROL_SELECTOR)])
    .filter((el) => !el.getAttribute('aria-hidden') && el.checkVisibility())
}

/**
 * A window's focus on opening and closing (SoftModal): on opening, the focus goes to the window's first control unless it is
 * already inside (a control the window focuses itself keeps it), tried again later because the window takes no focus while it is
 * still hidden at the first frame of its fade-in; the focus is moved to a control, not to the window's frame, because click.js
 * blurs an element with tabindex -1 (the frame) as soon as it is focused on a desktop. On closing, the focus goes back where it
 * was before the window opened, when that is still in the page and the focus is on nothing or was left inside the window.
 * `active` gives the focused element, or null when it is on nothing (the page body).
 * @param {{ active: () => any, frame: () => any, isOpen: () => boolean, controls: (frame: any) => any[],
 *   later: (fn: () => void, ms: number) => void, retries?: number[] }} o
 * @returns {(open: boolean) => void} to call whenever the window's open state may have changed
 */
export function windowFocusKeeper ({ active, frame, isOpen, controls, later, retries = [0, 250, 600] }) {
  let wasOpen = false
  let returnTo = null
  const inside = (el) => { const f = frame(); return !!(f && el && f.contains(el)) }
  return (open) => {
    if (open === wasOpen) return
    wasOpen = open
    if (open) {
      const a = active()
      returnTo = a && !inside(a) ? a : null
      const into = () => {
        if (!isOpen() || !frame() || inside(active())) return
        controls(frame())[0]?.focus({ preventScroll: true })
      }
      for (const ms of retries) later(into, ms)
    } else {
      const back = returnTo
      returnTo = null
      const a = active()
      if (back?.isConnected && (!a || inside(a))) back.focus({ preventScroll: true })
    }
  }
}

/** The window's own frame (SoftModal's dialog layer, a '.modal' itself): not a control. */
function isFrame (el) {
  try { return !!el.matches?.('.modal-soft, .modal-soft-dialog, .modal') } catch { return false }
}
