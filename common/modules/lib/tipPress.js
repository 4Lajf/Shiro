/**
 * When a click, a tap or Enter shows an element's hover text (owner 2026-11-12: "include the same type of click to show hover
 * text on pv etc", after the countdown line whose date a click shows). Hover text is the desktop way to say more; the same words
 * must be readable with a finger or a TV remote. The rule, used by every hover text of the app (hoverTip.js):
 *
 * - plain text or an icon with a hover text: a click or a tap shows it at once, and so does Enter or Space when it has focus;
 *   where the screen has no hover it is also put in the focus order, so a remote can reach it;
 * - something a click already acts on (a button, a link, a row that downloads): the click keeps its job. Its hover text shows on
 *   hover, on a held press, and when focus reaches it by keys.
 *
 * - one exception, asked for by the element itself (`data-tip-own-click`): a hover text inside a clickable row that must be
 *   readable by a click on a PC too (owner 2026-11-13, on why a finished download is not shared: "Shown on click or press
 *   everywhere, like the countdown line"). A click or Enter on it shows its text, and the row around it does not act for it.
 *
 * No DOM of its own: the caller hands in the element and how to read its cursor. Selftest: scripts/tip-press-selftest.mjs.
 */

/** Controls: a click on one of these, or on anything inside one, is theirs. */
export const CONTROLS = 'button, a[href], input, select, textarea, label, summary, [role="button"], [role="menuitem"], [role="tab"], [role="option"], [role="link"], [role="switch"], [role="checkbox"], [contenteditable=""], [contenteditable="true"]'

/**
 * Whether a key pressed inside `node` is for a control of its own in there (a button in a clickable row), not for `node`.
 * @param {any} node @param {any} target the element the key was pressed on
 */
export function innerControl (node, target) {
  const control = target === node ? null : target?.closest?.(CONTROLS)
  return !!control && control !== node && node.contains(control)
}

/** An element that answers its own click and Enter with its hover text, whatever it sits in. */
export const OWN_CLICK = '[data-tip-own-click]'
/** @param {any} target the element clicked or focused */
export const ownsItsClick = (target) => !!target && typeof target.closest === 'function' && !!target.closest(OWN_CLICK)

/** Never a stop of their own: a frame takes focus itself, and a picture's title is its name. */
const NO_STOP = 'iframe, img, svg, video'

/** Marks an element hoverTip.js put in the focus order (it had no `tabindex` of its own). */
export const FOCUS_STOP = 'data-shiro-tip-stop'

/** What a remote can stop on inside a titled wrapper: the controls (a label is only words) and anything placed in the focus order. */
const INNER_STOPS = CONTROLS.split(',').map((s) => s.trim()).filter((s) => s !== 'label').concat('[tabindex]').join(', ')

/**
 * Whether a titled wrapper holds something the remote stops on (the Downloads sort menu, the release window's Episode box and
 * Refresh button): that control takes focus and Enter, and its wrapper's hover text shows while it has focus (review of 4 Dec).
 * Not counted: one taken out of the focus order (`tabindex="-1"`), a hidden input, and plain text this file put in the order.
 * @param {any} el
 */
export function holdsControl (el) {
  if (!el || typeof el.querySelectorAll !== 'function') return false
  for (const inner of el.querySelectorAll(INNER_STOPS)) {
    const attr = (/** @type {string} */ name) => (typeof inner.getAttribute === 'function' ? inner.getAttribute(name) : null)
    if (attr('tabindex') === '-1' || attr(FOCUS_STOP) != null) continue
    if (String(inner.tagName || '').toUpperCase() === 'INPUT' && String(attr('type') || '').toLowerCase() === 'hidden') continue
    return true
  }
  return false
}

/** @param {any} el @returns {string} the cursor the element shows */
function cursorOfElement (el) {
  try {
    return globalThis.getComputedStyle?.(el)?.cursor || ''
  } catch {
    return ''
  }
}

/**
 * Whether a click on `target` already does something: it is a control or inside one, or it shows the hand cursor (the app's
 * clickable rows and cards are plain elements with that cursor).
 * @param {any} target the element clicked or focused
 * @param {(el: any) => string} [cursorOf]
 */
export function actsOnClick (target, cursorOf = cursorOfElement) {
  if (!target || typeof target.closest !== 'function') return false
  if (ownsItsClick(target)) return false
  if (target.closest(CONTROLS)) return true
  return cursorOf(target) === 'pointer'
}

/**
 * Whether this key on the focused element shows its hover text: Enter or Space on something that is not a control.
 * @param {string} key @param {any} focused @param {(el: any) => string} [cursorOf]
 */
export function keyShowsTip (key, focused, cursorOf = cursorOfElement) {
  return (key === 'Enter' || key === ' ') && !!focused && typeof focused.closest === 'function' && !actsOnClick(focused, cursorOf)
}

/**
 * Whether an element with a hover text is put in the focus order: only where there is no hover, only plain text or an icon that
 * is not inside a control, and never one a component already placed (any `tabindex` of its own is kept).
 * @param {any} el @param {{ noHover: boolean }} o
 */
export function needsFocusStop (el, { noHover }) {
  if (!noHover || !el || typeof el.closest !== 'function') return false
  if (typeof el.hasAttribute === 'function' && (el.hasAttribute('tabindex') || el.hasAttribute('data-tip-overflow'))) return false
  if (typeof el.matches === 'function' && el.matches(NO_STOP)) return false
  if (el.closest(CONTROLS)) return false
  // A wrapper around a control is no stop of its own: the remote lands on the control inside, not on an empty box around it (review of 4 Dec).
  return !holdsControl(el)
}
