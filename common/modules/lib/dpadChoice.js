/**
 * Which control an arrow key moves to (click.js navigateDPad; TV remote, and the keyboard outside text fields). Pure: it reads only
 * the boxes it is given, so it is tested without a page (scripts/dpad-choice-selftest.mjs).
 *
 * A control lined up with the focused one in the pressed direction (their boxes overlap across it) is taken first, the nearest edge
 * first. Comparing centres alone let a small control beside a tall or wide one win: on Home the sidebar's links took the up and down
 * presses meant for the banner's buttons and the posters, and from the sidebar those were "down", never "right"; in the Downloads
 * drawer the full-width bar sat "to the right" of the filter box, so up from it left the drawer (arrow-keys walk of 20 Nov 00:37,
 * item p2-2-49-arrow-keys-reach-all). With nothing lined up the earlier rule is kept: the nearest centre within a quarter turn.
 */

/** @typedef {{ left: number, top: number, right: number, bottom: number }} Box */
/** @typedef {'up' | 'down' | 'left' | 'right'} Direction */

const QUARTER = { up: 1, right: 2, down: 3, left: 4 }
const EDGE = 1 // px: boxes that touch or overlap by this much still count as side by side

/** @param {Box} b */
export function centreOf (b) {
  return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }
}

/** The quarter turn one centre lies in from another: 1 up, 2 right, 3 down, 4 left (the earlier rule). */
export function quarterOf (from, to) {
  return Math.round((Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI + 180) / 90) || 4
}

/**
 * Whether `b` lies in `direction` from `a`: its centre is past `a`'s, and neither of its edges on that axis is behind `a`'s (so a box
 * holding the focused one is not "below" it, and one inside it at its bottom is). A control inside the focused one (the release
 * window's rows hold their own Website links, seeders and age) only needs its centre past: no edge of it lies past the row's.
 * @param {Box} a @param {Box} b @param {Direction} direction
 */
export function liesToward (a, b, direction) {
  const ca = centreOf(a)
  const cb = centreOf(b)
  if (inside(b, a)) {
    switch (direction) {
      case 'down': return cb.y > ca.y
      case 'up': return cb.y < ca.y
      case 'right': return cb.x > ca.x
      case 'left': return cb.x < ca.x
      default: return false
    }
  }
  switch (direction) {
    case 'down': return cb.y > ca.y && b.top >= a.top - EDGE && b.bottom >= a.bottom - EDGE
    case 'up': return cb.y < ca.y && b.bottom <= a.bottom + EDGE && b.top <= a.top + EDGE
    case 'right': return cb.x > ca.x && b.left >= a.left - EDGE && b.right >= a.right - EDGE
    case 'left': return cb.x < ca.x && b.right <= a.right + EDGE && b.left <= a.left + EDGE
    default: return false
  }
}

/** Whether box `b` lies within box `a`. @param {Box} b @param {Box} a */
export function inside (b, a) {
  return b.left >= a.left - EDGE && b.right <= a.right + EDGE && b.top >= a.top - EDGE && b.bottom <= a.bottom + EDGE
}

/** Whether the two boxes overlap across the pressed direction (side by side for left/right, one above the other for up/down). */
export function linedUp (a, b, direction) {
  const across = direction === 'up' || direction === 'down'
    ? Math.min(a.right, b.right) - Math.max(a.left, b.left)
    : Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
  return across > 0
}

/** The gap between the two boxes along the pressed direction (0 when they touch or overlap). */
export function gapAlong (a, b, direction) {
  switch (direction) {
    case 'down': return Math.max(0, b.top - a.bottom)
    case 'up': return Math.max(0, a.top - b.bottom)
    case 'right': return Math.max(0, b.left - a.right)
    case 'left': return Math.max(0, a.left - b.right)
    default: return Infinity
  }
}

/**
 * Whether an arrow key belongs to the focused control on desktop (moving the caret inside text, or changing a select/range)
 * rather than moving focus to the next control. Single-line text and number inputs release Up/Down and boundary Left/Right
 * (11.40: otherwise the release window's search box traps Down and its episode number input traps Left away from Autoplay).
 * @param {{ tagName?: string, type?: string, value?: string, selectionStart?: number | null, selectionEnd?: number | null, isContentEditable?: boolean } | null | undefined} el
 * @param {string} key
 * @returns {boolean}
 */
export function keepsArrowKey (el, key) {
  if (!el) return false
  const tag = String(el.tagName || '').toUpperCase()
  if (tag === 'SELECT' || tag === 'TEXTAREA' || el.isContentEditable) return true
  if (tag !== 'INPUT') return false
  const type = String(el.type || 'text').toLowerCase()
  if (type === 'checkbox' || type === 'button' || type === 'submit' || type === 'reset' || type === 'file' || type === 'image') return false
  if (type === 'range') return key === 'ArrowLeft' || key === 'ArrowRight'
  if (type === 'radio') return true
  if (key === 'ArrowUp' || key === 'ArrowDown') return false
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return false
  const value = String(el.value ?? '')
  if (!value.length) return false
  const start = el.selectionStart
  const end = el.selectionEnd
  if (typeof start !== 'number' || typeof end !== 'number') return false
  if (key === 'ArrowLeft') return start > 0 || end > 0
  return start < value.length || end < value.length
}

/**
 * The control to move to, as an index into `candidates`, or -1 for none.
 *
 * With a real `layer` (`layer !== undefined && layer !== null`), controls of the same layer as the focused one are tried first
 * (the page that scrolls, or a bar fixed over it), and the others only when none lies that way: on Home the player's bar floats
 * over the bottom of the page, and down from a poster row took its Seek bar, nearer than the next row; from the bar the page does
 * not scroll, so the row under it was never reached (map of 20 Nov 03:04). When `layer === null` (unlayered page chrome such as
 * the Library's Downloads drawer bar), non-floating controls are chosen geometrically across layers so Up from the bar lands on
 * the Library list right above it rather than jumping past it to an unlayered button at the top (11.40).
 * @param {Box} current the focused control's box
 * @param {Array<{ box: Box, inViewport: boolean, visible: boolean, layer?: unknown, floating?: boolean }>} candidates every other control that takes
 *   the focus; `visible` is false for one that is not shown (its own or a parent's display or visibility hides it: the list-entry
 *   menu stays in the page while closed, 'invisible', and took presses from Home's day buttons and Show details' Videos, so the
 *   banner's buttons and the Copy link buttons were missed (check of 20 Nov 05:28)), on screen or off it
 * @param {Direction} direction
 * @param {unknown} [layer] the focused control's layer (dpadNavigate.js layerOf)
 */
export function chooseNext (current, candidates, direction, layer) {
  const usable = []
  candidates.forEach((c, i) => {
    if (!c.visible) return
    // Off-screen controls are not taken to the right (rows that scroll sideways bring the next one in as they scroll).
    if (!c.inViewport && direction === 'right') return
    usable.push({ ...c, i })
  })
  if (layer !== undefined) {
    const preferred = layer !== null
      ? usable.filter((c) => c.layer === layer)
      : usable.filter((c) => !c.floating)
    const own = pickAmong(current, preferred, direction)
    if (own !== -1) return own
  }
  return pickAmong(current, usable, direction)
}

/** @param {Box} current @param {Array<{ box: Box, i: number }>} usable @param {Direction} direction */
function pickAmong (current, usable, direction) {
  const from = centreOf(current)
  let best = -1
  let bestGap = Infinity
  let bestAcross = Infinity
  for (const c of usable) {
    if (!liesToward(current, c.box, direction) || !linedUp(current, c.box, direction)) continue
    const gap = gapAlong(current, c.box, direction)
    const to = centreOf(c.box)
    const across = direction === 'up' || direction === 'down' ? Math.abs(to.x - from.x) : Math.abs(to.y - from.y)
    if (gap < bestGap - 0.5 || (Math.abs(gap - bestGap) <= 0.5 && across < bestAcross)) {
      best = c.i
      bestGap = gap
      bestAcross = across
    }
  }
  if (best !== -1) return best
  let bestDistance = Infinity
  for (const c of usable) {
    const to = centreOf(c.box)
    if (quarterOf(from, to) !== QUARTER[direction]) continue
    const distance = Math.hypot(to.x - from.x, to.y - from.y)
    if (distance < bestDistance) {
      best = c.i
      bestDistance = distance
    }
  }
  return best
}
