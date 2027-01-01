import { chooseNext, keepsArrowKey } from './dpadChoice.js'
import { layerInfoOf, clippedBox } from './dpadNavigate.js'
import { isElementShown } from './windowFocus.js'
import { registerBackOverlay } from '@/modules/navigation.js'
import { cutTextDisabled } from './cutText.js'

/**
 * A panel that opens from a control (the list editor's calendar and its status menu): drawn at the top of the page so no window
 * clips it, placed under its control, or above it when there is more room there, and kept inside the screen. A press outside closes
 * it, Escape goes to it before the window under it, and the Tab and arrow keys stay inside it while it is open.
 */

/** The panels that are open, the last one on top. @type {{ node: HTMLElement, escape: () => void }[]} */
const open = []
/** The clicks whose press only closed a panel: the window under the panel must not also act on them. @type {WeakSet<Event>} */
const closingClicks = new WeakSet()

const CONTROLS = 'button:not([disabled]):not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"]):not([disabled])'
const ARROWS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }
/** The bars a phone keeps at the foot of the screen: the bottom navigation and the downloads bar above it. */
const BOTTOM_BARS = '.navbar-fixed-bottom, .app-bottom-dock'

/**
 * Where the screen's free room ends at the bottom on a touch screen: above the bottom navigation and the downloads bar, so a panel
 * that opens downwards is not drawn over them, and turns upwards when they leave it too little room (review of 4 Dec). A mouse
 * screen, a TV, or a bar the control itself sits in keeps the whole height, as before.
 * @param {HTMLElement} anchor
 * @param {number} screenHeight
 */
function freeBottom (anchor, screenHeight) {
  if (!window.matchMedia?.('(pointer: coarse)')?.matches) return screenHeight
  const bars = /** @type {HTMLElement[]} */ ([...document.querySelectorAll(BOTTOM_BARS)])
    .filter((bar) => !bar.contains(anchor))
    .map((bar) => bar.getBoundingClientRect())
    // An opened downloads list fills much of the screen and is no bar: it is left out.
    .filter((box) => box.height > 0 && box.height < screenHeight * 0.4)
    .sort((a, b) => b.bottom - a.bottom)
  let edge = screenHeight
  // A bar that reaches down to the screen's foot, or to the bar under it (the phone's own buttons may lie below them), lifts it.
  for (const box of bars) {
    if (box.bottom >= edge - 64 && box.top < edge) edge = box.top
  }
  return edge
}

/**
 * Escape goes to the panel on top, if one is open: a window that catches Escape itself asks here first, and closes only when
 * this answers false.
 * @returns {boolean} whether a panel took it
 */
export function escapePopover () {
  const top = open[open.length - 1]
  if (!top) return false
  top.escape()
  return true
}

/** Whether this click's press closed a panel (and so is not a press on what lies under the panel). @param {Event} event */
export function closedPopover (event) {
  return closingClicks.has(event)
}

/**
 * @typedef {Object} PopoverOptions
 * @property {HTMLElement} anchor the control the panel opens from; a press on it is not a press outside
 * @property {(how: { outside?: boolean }) => void} close closes the panel
 * @property {() => void} [escape] Escape was pressed (default: close)
 * @property {boolean} [matchWidth] the panel is at least as wide as its control
 * @property {number} [gap] px between the control and the panel
 * @property {number} [margin] px kept free at the screen's edges
 * @property {boolean} [overlap] when neither side has the room, the panel may lie over its control (default true; false for a field
 * the viewer types in, whose text must stay in sight)
 */

/**
 * Svelte action for the panel's own element.
 * @param {HTMLElement} node
 * @param {PopoverOptions} options
 */
export function popover (node, options) {
  let current = options
  const entry = { node, escape: () => (current.escape || current.close)({}) }
  const onTop = () => open[open.length - 1] === entry

  function safeInsetPx (name) {
    try {
      const val = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name))
      return Number.isFinite(val) && val > 0 ? val : 0
    } catch { return 0 }
  }

  function place () {
    const anchor = current.anchor
    if (!anchor?.isConnected) return
    const gap = current.gap ?? 6
    const margin = current.margin ?? 8
    const topMargin = Math.max(margin, safeInsetPx('--safe-area-top') + 4)
    const leftMargin = Math.max(margin, safeInsetPx('--safe-area-left') + 4)
    const rightMargin = Math.max(margin, safeInsetPx('--safe-area-right') + 4)
    const bottomSafe = safeInsetPx('--safe-area-bottom')
    const from = anchor.getBoundingClientRect()
    const screenWidth = document.documentElement.clientWidth
    // On a phone the room ends above the bottom navigation and the downloads bar (review of 4 Dec),
    // and never overlaps the system bottom bar / gesture pill when bars are hidden.
    const barBottom = freeBottom(anchor, window.innerHeight)
    const screenHeight = Math.min(barBottom, window.innerHeight - bottomSafe)
    node.style.minWidth = current.matchWidth ? `${Math.min(from.width, screenWidth - leftMargin - rightMargin)}px` : ''
    node.style.maxHeight = ''
    // The layout size, not the on-screen one: the panel opens slightly scaled.
    const width = node.offsetWidth
    const height = node.offsetHeight
    const below = screenHeight - from.bottom - gap - margin
    const above = from.top - gap - topMargin
    const up = height > below && above > below
    let top
    if ((current.overlap ?? true) && height > below && height > above) {
      // Neither side has the room (a phone held sideways, a small TV): the panel is moved up over its control as far as it needs,
      // so it is seen whole, and scrolls only when the screen itself is shorter than it (look of 3 Dec).
      const full = Math.max(0, screenHeight - topMargin - margin)
      const shown = Math.min(height, full)
      if (height > full) node.style.maxHeight = `${full}px`
      const wanted = up ? from.top - gap - shown : from.bottom + gap
      top = Math.max(topMargin, Math.min(wanted, screenHeight - margin - shown))
    } else {
      const room = Math.max(0, up ? above : below)
      // Neither side has the room (a very short window): the panel takes what there is and scrolls.
      if (height > room) node.style.maxHeight = `${room}px`
      top = up ? from.top - gap - Math.min(height, room) : from.bottom + gap
    }
    const left = Math.max(leftMargin, Math.min(from.left, screenWidth - width - rightMargin))
    node.style.left = `${Math.round(left)}px`
    node.style.top = `${Math.round(top)}px`
    node.dataset.side = up ? 'top' : 'bottom'
  }

  let frame = 0
  function placeSoon () {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(place)
  }

  /** A press anywhere but on the panel or its control closes the panel, and only the panel. @param {PointerEvent} event */
  function pressed (event) {
    if (!onTop()) return
    const target = /** @type {Node} */ (event.target)
    if (node.contains(target) || current.anchor?.contains(target)) return
    // The click this press ends in is marked; a press that ends in none (a drag) is forgotten at the next press.
    const mark = (/** @type {Event} */ click) => { closingClicks.add(click); forget() }
    const forget = () => {
      window.removeEventListener('click', mark, true)
      window.removeEventListener('pointerdown', forget, true)
    }
    window.addEventListener('click', mark, true)
    window.addEventListener('pointerdown', forget, true)
    current.close({ outside: true })
  }

  const controls = () => /** @type {HTMLElement[]} */ ([...node.querySelectorAll(CONTROLS)]).filter((el) => isElementShown(el))

  /** Escape, wherever the focus is (a window that asks escapePopover first never lets it come this far). @param {KeyboardEvent} event */
  function escaped (event) {
    if (event.key !== 'Escape' || !onTop()) return
    event.stopImmediatePropagation()
    event.preventDefault()
    entry.escape()
  }

  /** Tab goes round the panel's controls, and an arrow key no control of the panel took for itself moves between them. @param {KeyboardEvent} event */
  function key (event) {
    if (event.key === 'Tab') {
      event.preventDefault()
      event.stopPropagation()
      const list = controls()
      if (!list.length) return
      const at = list.indexOf(/** @type {HTMLElement} */ (document.activeElement))
      const next = at === -1 ? (event.shiftKey ? list.length - 1 : 0) : (at + (event.shiftKey ? -1 : 1) + list.length) % list.length
      focusInSight(list[next])
    } else if (ARROWS[event.key]) {
      const active = /** @type {HTMLElement} */ (document.activeElement)
      // Left and Right move the caret of a text field in the panel; with nowhere to go in its text they stay in the panel too, or
      // the focus went to a control behind it and the panel was left open.
      if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && keepsArrowKey(active, event.key)) {
        event.stopPropagation()
        return
      }
      event.preventDefault()
      event.stopPropagation()
      const list = controls()
      if (!node.contains(active)) {
        if (list[0]) focusInSight(list[0])
        return
      }
      const others = list.filter((el) => el !== active)
      // A list that scrolls inside the panel (the time picker's Hour and Min columns) is its own column: Up and Down stay in it,
      // and Left or Right go to the other column's item shown at about the same height, its hidden items counted at its edge.
      // Down from hour 23 went across to a minute scrolled out of sight (review of 3 Dec).
      const seen = new Map()
      const own = layerInfoOf(active, seen, node)
      const next = chooseNext(active.getBoundingClientRect(), others.map((el) => {
        const info = layerInfoOf(el, seen, node)
        return { box: clippedBox(el, info, active), inViewport: true, visible: true, layer: info.el, floating: info.floating }
      }), ARROWS[event.key], own.el)
      if (next !== -1) focusInSight(others[next])
    }
  }

  /** The control the keys move to is scrolled into its list's view, so the viewer sees where the focus is (review of 3 Dec).
   * @param {HTMLElement} el */
  function focusInSight (el) {
    el.focus({ preventScroll: true })
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  if (cutTextDisabled(current.anchor)) node.setAttribute('data-no-cut-text', '')
  document.body.appendChild(node)
  open.push(entry)
  const unregBack = registerBackOverlay(() => {
    if (!onTop()) return false
    entry.escape()
    return true
  })
  place()
  const resized = new ResizeObserver(place)
  resized.observe(node)
  node.addEventListener('keydown', key)
  window.addEventListener('keydown', escaped, true)
  window.addEventListener('pointerdown', pressed, true)
  window.addEventListener('resize', placeSoon)
  // Whatever scrolls under the panel (the window's own body) moves its control: the panel follows.
  window.addEventListener('scroll', placeSoon, true)

  return {
    /** @param {PopoverOptions} next */
    update (next) {
      current = next
      place()
    },
    destroy () {
      unregBack()
      cancelAnimationFrame(frame)
      resized.disconnect()
      node.removeEventListener('keydown', key)
      window.removeEventListener('keydown', escaped, true)
      window.removeEventListener('pointerdown', pressed, true)
      window.removeEventListener('resize', placeSoon)
      window.removeEventListener('scroll', placeSoon, true)
      const at = open.indexOf(entry)
      if (at !== -1) open.splice(at, 1)
      node.parentNode?.removeChild(node)
    }
  }
}
