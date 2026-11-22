/**
 * The move an arrow key makes (TV remote, and the keyboard outside text fields). click.js (the original author's file) calls this
 * in place of its own navigateDPad, a two-line seam (item p2-2-49-arrow-keys-reach-all); the controls it looks at and the focus
 * and scroll it does are the original's, copied (it also skips controls hidden by visibility, which the original did not); the open window it stays in and the first press into
 * it are windowFocus.js's (item p2-2-49-release-search-keys, carried over from click.js's navigateDPad); which control it picks is
 * dpadChoice.js.
 */
import { chooseNext } from './dpadChoice.js'
import { CONTROL_SELECTOR, OPEN_WINDOW_SELECTOR, topWindow, entryControl } from './windowFocus.js'

/** Controls that take the focus (click.js getKeyboardFocusableElements). @param {Element} root */
function focusableIn (root) {
  return [...root.querySelectorAll(CONTROL_SELECTOR)].filter(el => !el.getAttribute('aria-hidden'))
}

/** The open window on top ('.modal.show' or a SoftModal's '.modal-soft.show'), or null: the arrows stay inside it. */
export function openWindow () {
  return topWindow([...document.querySelectorAll(OPEN_WINDOW_SELECTOR)], (el) => parseInt(getComputedStyle(el).zIndex, 10))
}

/** As click.js isInViewport. */
function inViewport ({ top, left, bottom, right, width, height }) {
  return top + height >= 0 && left + width >= 0 && bottom - height <= window.innerHeight && right - width <= window.innerWidth
}

/** @param {Element} element */
function boxOf (element) {
  const { left, top, right, bottom } = element.getBoundingClientRect()
  return { left, top, right, bottom }
}

/**
 * The layer a control is in (dpadChoice.js chooseNext): its nearest container fixed over the page (`floating: true`),
 * else the nearest one that scrolls up and down (`floating: false`), else `{ el: null, floating: false }`.
 * `seen` keeps the answer of every container already walked in this press.
 * @param {Element} element @param {Map<Element, { el: Element | null, floating: boolean }>} seen
 */
export function layerInfoOf (element, seen) {
  const path = []
  let found = { el: null, floating: false }
  for (let p = element.parentElement; p && p !== document.body; p = p.parentElement) {
    if (seen.has(p)) { found = seen.get(p); break }
    path.push(p)
    const style = getComputedStyle(p)
    if (style.position === 'fixed') { found = { el: p, floating: true }; break }
    if (/auto|scroll/.test(style.overflowY) && p.scrollHeight > p.clientHeight + 1) { found = { el: p, floating: false }; break }
  }
  for (const p of path) seen.set(p, found)
  if (found.el === null && getComputedStyle(element).position === 'fixed') return { el: element, floating: true }
  return found
}

/**
 * The layer element a control is in (or null for unlayered page chrome).
 * @param {Element} element @param {Map<Element, { el: Element | null, floating: boolean }>} seen
 */
export function layerOf (element, seen) {
  return layerInfoOf(element, seen).el
}

/**
 * Move the focus one step in `direction`: in the focused control's own layer first, a control lined up in that direction, else the
 * nearest centre within a quarter turn; then the same over every layer (dpadChoice.js).
 * @param {'up' | 'down' | 'left' | 'right'} direction
 */
export function navigateDPad (direction = 'up') {
  // The focus is behind the open window (or on its frame): the first press moves it to the window's first control.
  const root = openWindow()
  if (root) {
    const entry = entryControl(root, document.activeElement, focusableIn(root), (el) => el.checkVisibility())
    if (entry) {
      entry.focus()
      entry.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' })
      return
    }
  }
  const all = focusableIn(root ?? document.body)
  const active = document.activeElement
  const current = !active || active === document.body ? all[0] : active
  if (!current) return
  const others = all.filter(el => el !== current)
  const seen = new Map()
  const index = chooseNext(boxOf(current), others.map(el => {
    const info = layerInfoOf(el, seen)
    return {
      box: boxOf(el),
      inViewport: inViewport(el.getBoundingClientRect()),
      // Hidden by visibility too (dpadChoice.js chooseNext): the original checked display only.
      get visible () { return el.checkVisibility({ visibilityProperty: true }) },
      layer: info.el,
      floating: info.floating
    }
  }), direction, layerOf(current, seen))
  if (index === -1) return

  /** @type {HTMLElement} */
  const element = /** @type {HTMLElement} */ (others[index])
  // As click.js: a text field is made read-only while it takes the focus, so a TV keyboard does not open.
  const isInput = element.matches('input[type=text], input[type=url], input[type=number], textarea')
  let wasReadOnly = false
  if (isInput) {
    wasReadOnly = /** @type {HTMLInputElement} */ (element).readOnly
    /** @type {HTMLInputElement} */ (element).readOnly = true
  }
  element.focus()
  if (isInput && !wasReadOnly) setTimeout(() => { /** @type {HTMLInputElement} */ (element).readOnly = false })
  element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' })
}
