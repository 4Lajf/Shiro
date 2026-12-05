/**
 * The move an arrow key makes (TV remote, and the keyboard outside text fields). click.js (the original author's file) calls this
 * in place of its own navigateDPad, a two-line seam (item p2-2-49-arrow-keys-reach-all); the controls it looks at and the focus
 * and scroll it does are the original's, copied (it also skips controls hidden by visibility, which the original did not); the open window it stays in and the first press into
 * it are windowFocus.js's (item p2-2-49-release-search-keys, carried over from click.js's navigateDPad); which control it picks is
 * dpadChoice.js.
 */
import { chooseNext, CLOSE_CONTROL_SELECTOR, closeLeadsToEntry, openTabFor } from './dpadChoice.js'
import { CONTROL_SELECTOR, OPEN_WINDOW_SELECTOR, topWindow, entryControl, stackZ } from './windowFocus.js'

/** Controls that take the focus (click.js getKeyboardFocusableElements). @param {Element} root */
function focusableIn (root) {
  return [...root.querySelectorAll(CONTROL_SELECTOR)].filter(el => !el.getAttribute('aria-hidden'))
}

/** The open window on top ('.modal.show' or a SoftModal's '.modal-soft.show'), or null: the arrows stay inside it. */
export function openWindow () {
  // Shown ones only: the side rail's More menu stays in the page, hidden, on a phone, and a closed ⋮ menu stays in it invisible.
  const shown = [...document.querySelectorAll(OPEN_WINDOW_SELECTOR)].filter((el) => shownByStyle(el))
  return topWindow(shown, (el) => stackZ(el, (p) => getComputedStyle(p).zIndex))
}

/**
 * Focus a control. As click.js: a text field is made read-only while it takes the focus, so a TV keyboard does not open. One named
 * field, not two lines that each begin with "(element)": without semicolons those were read as one call, `element.readOnly(element)`,
 * which threw on every press onto a text field and left the focus where it was (TV walk of 3 Dec).
 * @param {HTMLElement} element
 */
function focusControl (element) {
  const field = /** @type {HTMLInputElement} */ (element)
  const isInput = element.matches('input[type=text], input[type=search], input[type=url], input[type=number], textarea')
  const wasReadOnly = isInput && field.readOnly
  if (isInput) field.readOnly = true
  element.focus()
  if (isInput && !wasReadOnly) setTimeout(() => { field.readOnly = false })
}

/** Shown, its own or a parent's display and visibility both counted (WebView 105-120 knows the option only as checkVisibilityCSS).
 * @param {Element} el */
const shownByStyle = (el) => el.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true })

/**
 * A control's box as the arrows see it: one scrolled out of sight inside another list (not the one the focus is in) counts as at that
 * list's edge, where it comes into view, not past it: rows scrolled below the bulk-download question's list counted as below its
 * Download button, so Down from that button went back up into the list (review of 3 Dec). Also used by popover.js, so the time
 * picker's Left and Right go to the other column's minute in sight (review of 3 Dec). The same across: in a row that scrolls sideways
 * (not the one the focus is in) a control counts as the part of it in sight, or as at the row's edge when none is, so a first card
 * scrolled off to the left behind the side rail no longer takes Left from the rail's Schedule (Home's Trending, review of 4 Dec).
 * `rows` keeps the rows found in this press (sideRowsOf).
 * @param {Element} el @param {{ el: Element | null, floating: boolean }} info @param {Element} current
 * @param {Map<Element, Array<{ el: Element, scrolls: boolean }>>} [rows]
 */
export function clippedBox (el, info, current, rows = new Map()) {
  const box = acrossClipped(boxOf(el), el, current, rows)
  if (!info.el || info.floating || info.el.contains(current)) return box
  const edge = info.el.getBoundingClientRect()
  if (box.top >= edge.bottom) return { ...box, top: edge.bottom - 1, bottom: edge.bottom }
  if (box.bottom <= edge.top) return { ...box, top: edge.top, bottom: edge.top + 1 }
  return box
}

/**
 * A box cut to the rows around its control that scroll sideways and do not hold the focused control: the part in sight, or a sliver
 * at the row's edge when it is all out of sight (clippedBox, review of 4 Dec).
 * @param {{ left: number, top: number, right: number, bottom: number }} box @param {Element} el @param {Element} current
 * @param {Map<Element, Array<{ el: Element, scrolls: boolean }>>} rows
 */
function acrossClipped (box, el, current, rows) {
  let cut = box
  for (const row of sideRowsOf(el, rows)) {
    if (row.el.contains(current)) continue
    const edge = row.el.getBoundingClientRect()
    const left = Math.max(cut.left, edge.left)
    const right = Math.min(cut.right, edge.right)
    if (right > left) cut = { ...cut, left, right }
    else if (cut.right <= edge.left) cut = { ...cut, left: edge.left, right: edge.left + 1 }
    else cut = { ...cut, left: edge.right - 1, right: edge.right }
  }
  return cut
}

/**
 * The containers around a control that cut it off at the sides (overflow-x auto, scroll or hidden, wider inside than shown),
 * nearest first, each with whether it scrolls sideways (auto or scroll: a row of cards). One fixed over the page ends the walk:
 * what is around it does not cut it. `rows` keeps each walked container's answer for this press.
 * @param {Element} el @param {Map<Element, Array<{ el: Element, scrolls: boolean }>>} rows
 * @returns {Array<{ el: Element, scrolls: boolean }>}
 */
export function sideRowsOf (el, rows) {
  if (getComputedStyle(el).position === 'fixed') return []
  const walk = (p) => {
    if (!p) return []
    if (rows.has(p)) return rows.get(p)
    const style = getComputedStyle(p)
    const overflowX = style.overflowX || ''
    const cuts = /auto|scroll|hidden/.test(overflowX) && p.scrollWidth > p.clientWidth + 1
    const outer = style.position === 'fixed' ? [] : walk(p.parentElement)
    const found = cuts ? [{ el: p, scrolls: /auto|scroll/.test(overflowX) }, ...outer] : outer
    rows.set(p, found)
    return found
  }
  return walk(el.parentElement)
}

/**
 * The nearest row that scrolls sideways around a control (Home's poster rows), or null.
 * @param {Element} el @param {Map<Element, Array<{ el: Element, scrolls: boolean }>>} rows
 */
export function sideRowOf (el, rows) {
  return sideRowsOf(el, rows).find((row) => row.scrolls)?.el ?? null
}

/**
 * Whether a control is all out of sight in a row that scrolls sideways (not the one the focus is in): it counts as off screen, so
 * Right from the side rail's Schedule takes Trending's card in sight, not its first card scrolled off behind the rail (review of
 * 4 Dec). @param {Element} el @param {Element} current @param {Map<Element, Array<{ el: Element, scrolls: boolean }>>} rows
 */
export function outOfSightAcross (el, current, rows) {
  const { left, right } = el.getBoundingClientRect()
  return sideRowsOf(el, rows).some((row) => {
    if (row.el.contains(current)) return false
    const edge = row.el.getBoundingClientRect()
    return right <= edge.left || left >= edge.right
  })
}

/** A column the arrows walk up and down inside (the Schedule's days). */
export const COLUMN_SELECTOR = '[data-dpad-column]'

/**
 * The controls Up and Down look at, in the order they are tried: inside the focused control's column (data-dpad-column), then
 * those in no column at all (the bar above, a link below); Left and Right, and a control in no column, look at all of them. Down at
 * the end of a Schedule day went across to another day's show (Saturday's seventh, or back to Wednesday, review of 4 Dec).
 * @param {Element} current @param {Element[]} others @param {'up' | 'down' | 'left' | 'right'} direction
 * @returns {Element[][]}
 */
export function columnSteps (current, others, direction) {
  const column = direction === 'up' || direction === 'down' ? current.closest?.(COLUMN_SELECTOR) : null
  if (!column) return [others]
  return [others.filter(el => column.contains(el)), others.filter(el => !el.closest?.(COLUMN_SELECTOR))]
}

/** As click.js isInViewport. */
function inViewport ({ top, left, bottom, right, width, height }) {
  return top + height >= 0 && left + width >= 0 && bottom - height <= window.innerHeight && right - width <= window.innerWidth
}

/** @param {Element} element */
function boxOf (element) {
  // A switch or tick box hides its real box (0 by 0): it is where its drawn one is, or the arrows lined nothing up with it and
  // stuck on it (Settings, TV walk of 3 Dec).
  // A tick box in a list row (the bulk-download question's episodes) is where its row is: lined up with the buttons above and below.
  const drawn = element.matches('.custom-switch input, .custom-checkbox input, .episode-label input') ? element.closest('.custom-switch, .custom-checkbox, .episode-label') : null
  const { left, top, right, bottom } = (drawn || element).getBoundingClientRect()
  return { left, top, right, bottom }
}

/**
 * The layer a control is in (dpadChoice.js chooseNext): its nearest container fixed over the page (`floating: true`),
 * else the nearest one that scrolls up and down (`floating: false`), else `{ el: null, floating: false }`.
 * `seen` keeps the answer of every container already walked in this press.
 * Only containers inside `stop` count: in an open window that is the window, so a dialog drawn in a layer fixed over the page
 * keeps its buttons and its scrolling list in one view, and Up or Down from a button reaches the list's rows instead of skipping
 * the whole list (the bulk-download question, review of 3 Dec). One `seen` serves one `stop` (one press).
 * @param {Element} element @param {Map<Element, { el: Element | null, floating: boolean }>} seen @param {Element} [stop]
 */
export function layerInfoOf (element, seen, stop = document.body) {
  const path = []
  let found = { el: null, floating: false }
  for (let p = element.parentElement; p && p !== stop; p = p.parentElement) {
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
 * Whether two layers are scrolling areas one inside the other (neither fixed over the page).
 * @param {{ el: Element | null, floating: boolean }} a @param {{ el: Element | null, floating: boolean }} b
 */
function nestedScroll (a, b) {
  return !a.floating && !b.floating && !!a.el && !!b.el && a.el !== b.el && (a.el.contains(b.el) || b.el.contains(a.el))
}

/**
 * The layer element a control is in (or null for unlayered page chrome); `stop` as in layerInfoOf.
 * @param {Element} element @param {Map<Element, { el: Element | null, floating: boolean }>} seen @param {Element} [stop]
 */
export function layerOf (element, seen, stop = document.body) {
  return layerInfoOf(element, seen, stop).el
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
    // Shown counts visibility too, and a text field is focused as every other move does it (read-only for a moment, so a TV keyboard
    // does not open): a control hidden by visibility took the first press, and a field opened the keyboard (review of 3 Dec).
    const entry = entryControl(root, document.activeElement, focusableIn(root), (el) => shownByStyle(el))
    if (entry) {
      focusControl(entry)
      entry.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' })
      return
    }
  }
  const all = focusableIn(root ?? document.body)
  const active = document.activeElement
  // The focus is on nothing (the app has just opened): the first press shows where it is, on the page's main control (Home's
  // Watch Now, data-dpad-entry), else the page's first control on screen, else any; moving on from the side rail's first item took
  // Left nowhere and every other page's first press to the rail (TV walk of 3 Dec).
  if (!root && (!active || active === document.body)) {
    const shown = (el) => shownByStyle(el) && inViewport(el.getBoundingClientRect())
    const inPage = (el) => !!el.closest('.router-slot')
    const start = /** @type {HTMLElement | undefined} */ (all.find(el => /** @type {HTMLElement} */ (el).dataset?.dpadEntry !== undefined && shown(el)) ??
      all.find(el => inPage(el) && shown(el)) ?? all.find(shown))
    if (start) {
      focusControl(start)
      return
    }
  }
  const current = !active || active === document.body ? all[0] : active
  if (!current) return
  // Down or Right from a window's Close in its top corner goes to the window's main control below it (Show details' Watch Now): Down
  // went past Watch Now and its icon buttons to "More details" (review of 4 Dec).
  if (root && root.contains(current) && (direction === 'down' || direction === 'right') && current.matches(CLOSE_CONTROL_SELECTOR)) {
    const entry = /** @type {HTMLElement | undefined} */ (all.find(el => el !== current && /** @type {HTMLElement} */ (el).dataset?.dpadEntry !== undefined && shownByStyle(el)))
    if (entry && closeLeadsToEntry(boxOf(current), boxOf(entry), direction)) {
      focusControl(entry)
      entry.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' })
      return
    }
  }
  const others = all.filter(el => el !== current)
  const seen = new Map()
  // The rows that scroll sideways, found once for this press; the focused control's own row lets Right reach its next card off
  // screen (Home's "New episodes", review of 4 Dec).
  const rows = new Map()
  const ownRow = sideRowOf(current, rows)
  // In an open window the layers are the window's own (its list that scrolls, a bar fixed inside it), not the frame it is drawn
  // in: the bulk-download question's buttons and its episode list are one view, so Up and Down walk the rows (review of 3 Dec).
  const stop = root ?? document.body
  const own = layerInfoOf(current, seen, stop)
  /** @param {Element} el */
  const candidateOf = (el) => {
    const info = layerInfoOf(el, seen, stop)
    return {
      box: clippedBox(el, info, current, rows),
      inViewport: inViewport(el.getBoundingClientRect()) && !outOfSightAcross(el, current, rows),
      // In the focused control's own row that scrolls sideways (only that row, not another row or anything else off screen).
      get inOwnRow () { return ownRow !== null && sideRowOf(el, rows) === ownRow },
      // Hidden by visibility too (dpadChoice.js chooseNext): the original checked display only.
      get visible () { return shownByStyle(el) },
      // A list that scrolls inside the focused control's scrolling page (Show details' episodes inside the window) is that page:
      // down from the Episodes heading took the cast's "Show all" under the whole list (TV walk of 3 Dec).
      layer: nestedScroll(info, own) ? own.el : info.el,
      floating: info.floating
    }
  }
  // Up and Down stay in the focused control's column (a Schedule day) while it has one that way, then leave only to a control in
  // no column (review of 4 Dec). Whether the focused control floats is given too: from one that does not, Up and Down reach the
  // nearest control that way when none is lined up (the Schedule's day heads to the week's arrows, review of 4 Dec).
  let pool = others
  let index = -1
  for (const step of columnSteps(current, others, direction)) {
    pool = step
    index = chooseNext(boxOf(current), step.map(candidateOf), direction, layerOf(current, seen, stop), own.floating)
    if (index !== -1) break
  }
  if (index === -1) return

  const element = /** @type {HTMLElement} */ (pool[index])
  // A move into a row of tabs (or the side rail) from outside it lands on the open item while that is in sight: Up from the open
  // Client tab's first setting took "Download choice" (TV Settings, review of 4 Dec), and Left into the side rail lands on the open page (2.52).
  const inSight = (el) => all.includes(el) && shownByStyle(el) && inViewport(el.getBoundingClientRect()) && !outOfSightAcross(el, current, rows)
  const target = /** @type {HTMLElement} */ (openTabFor(current, element, inSight))
  focusControl(target)
  // Schedule's week grid: keep the chosen day's column anchored rather than re-centring the week on the first Right from the rail (2.52).
  target.scrollIntoView({ block: 'center', inline: target.closest?.('.week-grid') ? 'nearest' : 'center', behavior: 'smooth' })
}
