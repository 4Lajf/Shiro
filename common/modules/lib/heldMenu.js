/**
 * A held press asks for an element's own menu, as a right-click does (owner 2026-11-12, on the hover and menu design: "thats good
 * keep that": menus open on a held press or the remote's key). The app's menus (a show's menu on its poster, a release row's
 * menu) open on the right-click event. Measured in a build on 2026-11-12: the keyboard's menu key raises that event by itself, a
 * finger held in place does not. So the held press (pressHold.js, the same half second that shows a hover text) raises it here.
 *
 * Menus only (coordinator's ruling 2026-11-12): an element whose right-click opens a menu says so with `data-held-menu`, and the
 * held press raises the event only inside one. A right-click that does something else (opens a site, starts playback, an
 * alternate action) is never fired by a held finger: there the held press shows the hover text.
 *
 * No listeners of its own: hoverTip.js, which already watches every held press, calls `raiseMenu` first and shows a hover text
 * only when nothing took the menu. Selftest: scripts/held-menu-selftest.mjs.
 */

/** Marks an element whose right-click opens its own menu. */
export const MENU_OWNER = '[data-held-menu]'

/** A platform that raises its own right-click event for the same held press is not answered twice within this long. */
export const NATIVE_ECHO_MS = 800

/** @param {number} x @param {number} y */
function rightClickEvent (x, y) {
  return new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 2, view: window })
}

/**
 * Raises the right-click event on `target` at the press point.
 * @param {any} target the element under the finger
 * @param {number} x @param {number} y
 * @param {(x: number, y: number) => any} [makeEvent]
 * @returns {boolean} whether something took it (a menu's handler stopped the default); false, with nothing raised, outside a
 *   menu owner
 */
export function raiseMenu (target, x, y, makeEvent = rightClickEvent) {
  if (!target || typeof target.dispatchEvent !== 'function' || target.isConnected === false) return false
  if (typeof target.closest !== 'function' || !target.closest(MENU_OWNER)) return false
  // dispatchEvent answers false when a handler called preventDefault: that is a menu opening.
  return target.dispatchEvent(makeEvent(x, y)) === false
}

/**
 * After a menu was raised by a held press: the platform's own right-click event for the same press (some raise one, later) is
 * dropped once, so a menu that toggles is not closed again.
 * @param {{ addEventListener: Function, removeEventListener: Function }} doc
 * @param {(fn: () => void, ms: number) => any} [setTimer]
 */
export function dropNativeEcho (doc, setTimer = setTimeout) {
  const drop = (/** @type {any} */ e) => {
    if (!e.isTrusted) return
    e.preventDefault()
    e.stopImmediatePropagation()
    doc.removeEventListener('contextmenu', drop, true)
  }
  doc.addEventListener('contextmenu', drop, true)
  setTimer(() => doc.removeEventListener('contextmenu', drop, true), NATIVE_ECHO_MS)
}
