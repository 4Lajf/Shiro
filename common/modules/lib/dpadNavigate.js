/**
 * The move an arrow key makes (TV remote, and the keyboard outside text fields). click.js (the original author's file) calls this
 * in place of its own navigateDPad, a two-line seam (item p2-2-49-arrow-keys-reach-all); the controls it looks at and the focus
 * and scroll it does are the original's, copied (it also skips controls hidden by visibility, which the original did not); the open window it stays in and the first press into
 * it are windowFocus.js's (item p2-2-49-release-search-keys, carried over from click.js's navigateDPad); which control it picks is
 * dpadChoice.js.
 */
import { chooseNext, CLOSE_CONTROL_SELECTOR, closeLeadsToEntry, openTabFor } from './dpadChoice.js'
import { CONTROL_SELECTOR, OPEN_WINDOW_SELECTOR, topWindow, entryControl, stackZ, isElementShown } from './windowFocus.js'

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

const TEXT_INPUT_SELECTOR = 'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button]):not([type=submit]):not([type=reset]):not([type=file]):not([type=color]), textarea'

/**
 * Unlock a TV D-pad focused text input only when the user explicitly presses OK/Enter or clicks it,
 * so walking through Settings or Search with a remote never pops up the Android TV keyboard or traps Down.
 * @param {HTMLInputElement | HTMLTextAreaElement} field
 */
function armTvDeferredEdit (field) {
  if (field.dataset.tvNavArmed === '1') return
  const hadOriginalReadOnly = field.readOnly && field.dataset.tvNavTempRo !== '1'
  if (hadOriginalReadOnly) return
  field.dataset.tvNavArmed = '1'
  field.dataset.tvNavTempRo = '1'
  field.readOnly = true

  const cleanup = () => {
    field.removeEventListener('keydown', onActivate, true)
    field.removeEventListener('click', onClick, true)
    field.removeEventListener('blur', onBlur)
    delete field.dataset.tvNavArmed
    if (field.dataset.tvNavTempRo === '1') {
      field.readOnly = false
      delete field.dataset.tvNavTempRo
    }
  }
  const unlockForEdit = () => {
    if (field.dataset.tvNavTempRo === '1') {
      field.readOnly = false
      delete field.dataset.tvNavTempRo
    }
    delete field.dataset.tvNavArmed
    field.removeEventListener('keydown', onActivate, true)
    field.removeEventListener('click', onClick, true)
    field.removeEventListener('blur', onBlur)
    // Re-focus cleanly now that the user explicitly asked to edit.
    try { field.focus({ preventScroll: true }) } catch { field.focus() }
  }
  const onActivate = (ev) => {
    if (ev.key === 'Enter' || ev.key === ' ' || ev.code === 'Enter') {
      ev.preventDefault()
      ev.stopPropagation()
      unlockForEdit()
    }
  }
  const onClick = () => unlockForEdit()
  const onBlur = () => cleanup()

  field.addEventListener('keydown', onActivate, true)
  field.addEventListener('click', onClick, true)
  field.addEventListener('blur', onBlur)
}

/**
 * Re-lock an actively edited text field back into deferred TV/gamepad navigation mode on B/Escape
 * so focus stays right on the field (ready for D-pad moves) instead of kicking the user off the page.
 * @param {HTMLElement | null | undefined} element
 */
export function exitTextFieldEditMode (element) {
  if (!element || typeof element.matches !== 'function' || !element.matches(TEXT_INPUT_SELECTOR)) return false
  const field = /** @type {HTMLInputElement | HTMLTextAreaElement} */ (element)
  if (!isTvMode()) {
    try { field.blur() } catch {}
    return true
  }
  delete field.dataset.tvNavArmed
  armTvDeferredEdit(field)
  try { field.setSelectionRange?.(field.value.length, field.value.length) } catch {}
  return true
}

/**
 * Focus a control. As click.js: a text field is made read-only while it takes the focus, so a TV keyboard does not open. One named
 * field, not two lines that each begin with "(element)": without semicolons those were read as one call, `element.readOnly(element)`,
 * which threw on every press onto a text field and left the focus where it was (TV walk of 3 Dec).
 * @param {HTMLElement} element
 */
function focusControl (element) {
  const field = /** @type {HTMLInputElement} */ (element)
  const isInput = typeof element.matches === 'function' && element.matches(TEXT_INPUT_SELECTOR)
  if (isTvMode()) {
    if (isInput) armTvDeferredEdit(field)
    // On TV, suppress native instant jump-to-scroll so easeScroll glides cleanly in sync with card zoom.
    try { element.focus({ preventScroll: true }) } catch { element.focus() }
    return
  }
  const wasReadOnly = isInput && field.readOnly && field.dataset?.dpadTempRo !== '1'
  if (isInput && !wasReadOnly) {
    if (field.dataset) field.dataset.dpadTempRo = '1'
    field.readOnly = true
  }
  element.focus()
  if (isInput && !wasReadOnly) {
    setTimeout(() => {
      if (field.dataset?.dpadTempRo === '1') {
        field.readOnly = false
        delete field.dataset.dpadTempRo
      }
    })
  }
}

/** Shown, its own or a parent's display and visibility both counted (with fallback for WebView < 105).
 * @param {Element} el */
const shownByStyle = (el) => isElementShown(el)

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
/** Whether a container is a horizontal card carousel whose overflow-x:scroll forces overflow-y:auto with tiny hover/zoom vertical overhang. */
function isHorizontalScrollRow (p, style) {
  if (p.scrollHeight > p.clientHeight + 64) return false
  if (/auto|scroll/.test(style.overflowX || '') && p.scrollWidth > p.clientWidth + 1) return true
  return Boolean(p.matches?.('.tv-carousel-row, .seasonal-row, .gallery'))
}

export function layerInfoOf (element, seen, stop = document.body) {
  const path = []
  let found = { el: null, floating: false }
  for (let p = element.parentElement; p && p !== stop; p = p.parentElement) {
    if (seen.has(p)) { found = seen.get(p); break }
    path.push(p)
    const style = getComputedStyle(p)
    if (style.position === 'fixed') { found = { el: p, floating: true }; break }
    if (!isHorizontalScrollRow(p, style) && /auto|scroll/.test(style.overflowY) && p.scrollHeight > p.clientHeight + 1) { found = { el: p, floating: false }; break }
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

/** Last focused control inside page content before entering the sidebar on TV. @type {HTMLElement | null} */
let lastContentFocus = null
/** Per-scroller active TV scroll animation frame handles and saved inline scroll-behavior so vertical and horizontal glides run cleanly without fighting CSS smooth scrolling. @type {WeakMap<Element, { raf: number, prevBehavior: string }>} */
const scrollerRafs = new WeakMap()

/** Remember a content control so pressing Right from the sidebar returns directly to it. @param {Element | null} el */
export function rememberContentFocus (el) {
  if (el && el.closest?.('.router-slot')) {
    lastContentFocus = /** @type {HTMLElement} */ (el)
  }
}

/** Whether the page is running in TV mode or active gamepad spatial-nav mode. */
function isTvMode () {
  if (typeof document === 'undefined') return false
  const cl = document.documentElement?.classList
  return Boolean(cl && (cl.contains('tv') || cl.contains('gamepad-nav')))
}

let fastNavTimer = null
let fastNavActive = false
let nextNavRepeat = false

/** Record whether the upcoming D-pad move came from a held-key repeat event. @param {boolean} isRepeat */
export function setDpadRepeat (isRepeat) {
  nextNavRepeat = !!isRepeat
}

/** Temporarily switch TV focus transitions & row glide to fast-nav mode while holding a D-pad arrow key. */
function updateFastNav (isRepeat) {
  if (typeof document === 'undefined' || !isTvMode()) return
  if (fastNavTimer) {
    clearTimeout(fastNavTimer)
    fastNavTimer = null
  }
  if (isRepeat) {
    fastNavActive = true
    document.documentElement.classList.add('tv-fast-nav')
    fastNavTimer = setTimeout(() => {
      fastNavActive = false
      fastNavTimer = null
      document.documentElement.classList.remove('tv-fast-nav')
    }, 160)
  } else if (fastNavActive) {
    fastNavActive = false
    document.documentElement.classList.remove('tv-fast-nav')
  }
}

/** Whether the user prefers reduced motion. */
function prefersReducedMotion () {
  try { return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false }
}

/** Smoothly ease a scroll container's scrollLeft/scrollTop (cancelling cleanly per scroller if another D-pad key arrives). */
function easeScroll (scroller, targetLeft, targetTop, durationMs = 190, linear = false) {
  const htmlScroller = /** @type {HTMLElement} */ (scroller)
  const prev = scrollerRafs.get(scroller)
  let prevBehavior = htmlScroller.style?.scrollBehavior ?? ''
  if (prev) {
    cancelAnimationFrame(prev.raf)
    prevBehavior = prev.prevBehavior
    scrollerRafs.delete(scroller)
  }
  const restoreBehavior = () => {
    if (htmlScroller.style) htmlScroller.style.scrollBehavior = prevBehavior
  }
  const startLeft = scroller.scrollLeft
  const startTop = scroller.scrollTop
  const dLeft = targetLeft - startLeft
  const dTop = targetTop - startTop
  if (Math.abs(dLeft) < 1 && Math.abs(dTop) < 1) {
    restoreBehavior()
    return
  }
  if (htmlScroller.style) htmlScroller.style.scrollBehavior = 'auto'
  if (prefersReducedMotion() || durationMs <= 0) {
    if (Math.abs(dLeft) >= 1) scroller.scrollLeft = targetLeft
    if (Math.abs(dTop) >= 1) scroller.scrollTop = targetTop
    restoreBehavior()
    return
  }
  const startTime = performance.now()
  const step = (now) => {
    const t = Math.max(0, Math.min(1, (now - startTime) / durationMs))
    const eased = linear ? t : (1 - Math.pow(1 - t, 3))
    if (Math.abs(dLeft) >= 1) scroller.scrollLeft = startLeft + dLeft * eased
    if (Math.abs(dTop) >= 1) scroller.scrollTop = startTop + dTop * eased
    if (t < 1) {
      scrollerRafs.set(scroller, { raf: requestAnimationFrame(step), prevBehavior })
    } else {
      scrollerRafs.delete(scroller)
      restoreBehavior()
    }
  }
  scrollerRafs.set(scroller, { raf: requestAnimationFrame(step), prevBehavior })
}

/** Read a rem/px TV CSS custom property in pixels (with safe fallback). */
function readTvPx (prop, fallbackPx) {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(prop).trim()
    if (!raw) return fallbackPx
    const n = parseFloat(raw)
    if (!Number.isFinite(n)) return fallbackPx
    if (raw.endsWith('rem')) {
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
      return Math.round(n * rootPx)
    }
    return Math.round(n)
  } catch { return fallbackPx }
}

/**
 * Compute desired horizontal `scrollLeft` inside a sideways-scrolling row with enough right-edge
 * clearance to stay completely clear of the 9.5rem row-end fade gradient on TV.
 * @param {HTMLElement} target
 * @param {Element} row
 */
function desiredHorizontalScroll (target, row) {
  const rowRect = row.getBoundingClientRect()
  const cardWrapper = target.closest?.('.small-card-ct, .seasonal-card-ct, .episode-card.zoom-hover, .full-card-ct')
  const visualTarget = cardWrapper ?? target
  const elRect = visualTarget.getBoundingClientRect()
  const maxLeft = Math.max(0, row.scrollWidth - row.clientWidth)
  if (maxLeft <= 0) return 0
  // For horizontal card carousels on TV (not Schedule week-grid), use Google TV / Netflix left-anchor
  // rail gliding (~4% inset from row left) so eyes stay calm instead of scanning all the way to the right edge.
  const isCardCarousel = !row.matches?.('.week-grid') && !!cardWrapper
  if (isCardCarousel) {
    const anchorX = Math.max(24, Math.round(rowRect.width * 0.04))
    const desired = row.scrollLeft + (elRect.left - (rowRect.left + anchorX))
    return Math.min(maxLeft, Math.max(0, desired))
  }
  const leftPad = Math.max(20, Math.round(rowRect.width * 0.03))
  const edgePx = readTvPx('--tv-row-edge', 120)
  const rightPad = row.matches?.('.week-grid') ? leftPad : Math.max(edgePx, Math.round(rowRect.width * 0.115))
  let nextLeft = row.scrollLeft
  if (elRect.left < rowRect.left + leftPad) {
    nextLeft -= (rowRect.left + leftPad) - elRect.left
  } else if (elRect.right > rowRect.right - rightPad) {
    nextLeft += elRect.right - (rowRect.right - rightPad)
  }
  return Math.min(maxLeft, Math.max(0, nextLeft))
}

/** A menu that opens from a button and closes when what is behind it scrolls (NestedDropdown.svelte). */
const DROPDOWN_SELECTOR = '.nd-panel'

/**
 * Scroll `target` cleanly into view with Netflix-style eased gliding on TV (cancels cleanly per scroller on rapid repeats).
 * - Moving Left/Right inside a horizontal row glides ONLY horizontally (never vertically yanking the page).
 * - Moving Up/Down anchors the focused card's whole row comfortably inside EVERY vertical scrolling ancestor
 *   (e.g. DetailsModal's inner episode list + outer modal scroller), snaps to top when returning to the Home hero,
 *   and aligns horizontally when landing inside a sideways-scrolling row without RAF collisions on 2D scrollers.
 * @param {HTMLElement} target
 * @param {'up' | 'down' | 'left' | 'right'} direction
 * @param {Element | null} ownRow
 * @param {Element | null} targetRow
 */
function scrollControlIntoView (target, direction, ownRow, targetRow) {
  if (!isTvMode()) {
    // A row of an open menu is in sight already, or its own list brings it there: centring it scrolled the window behind, which closes the menu.
    if (target.closest?.(DROPDOWN_SELECTOR)) target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    else target.scrollIntoView({ block: 'center', inline: target.closest?.('.week-grid') ? 'nearest' : 'center', behavior: 'smooth' })
    return
  }
  const hDur = fastNavActive ? 75 : 190
  const vDur = fastNavActive ? 85 : 220
  if ((direction === 'left' || direction === 'right') && ownRow && targetRow === ownRow) {
    easeScroll(ownRow, desiredHorizontalScroll(target, ownRow), ownRow.scrollTop, hDur, fastNavActive)
    return
  }
  const visualTarget = target.closest?.('.small-card-ct, .seasonal-card-ct, .episode-card.zoom-hover, .full-card-ct') ?? target
  const inHeroBanner = !!visualTarget.closest?.('.banner-shell')
  const desiredRowLeft = targetRow ? desiredHorizontalScroll(target, targetRow) : null
  // Walk all vertical scrolling ancestors (inner to outer) so nested scrollers (e.g. DetailsModal episode list + modal body)
  // both scroll cleanly and never leave a focused row off-screen. Skip horizontal-only poster rows whose overflow-x forces overflow-y:auto,
  // skip the scroller directly holding a sticky header (so focusing sticky headers doesn't yank the list below), and include a fixed scroller itself (e.g. long context menus) before stopping at fixed.
  const vScrollers = []
  let sawSticky = getComputedStyle(target).position === 'sticky'
  let node = getComputedStyle(target).position === 'fixed' ? null : target.parentElement
  while (node && node !== document.body) {
    const st = getComputedStyle(node)
    const isHorizontalCardRow = node === targetRow && /auto|scroll/.test(st.overflowX) && node.scrollHeight <= node.clientHeight + 64
    if (!isHorizontalCardRow && /auto|scroll/.test(st.overflowY) && node.scrollHeight > node.clientHeight + 2) {
      if (sawSticky) {
        sawSticky = false
      } else {
        vScrollers.push(node)
      }
    }
    if (st.position === 'fixed' || node.matches?.(DROPDOWN_SELECTOR)) break
    if (st.position === 'sticky') sawSticky = true
    node = node.parentElement
  }
  let rowScrolledIn2D = false
  if (vScrollers.length) {
    let shiftY = 0
    const initialRect = visualTarget.getBoundingClientRect()
    for (let i = 0; i < vScrollers.length; i++) {
      const scroller = vScrollers[i]
      const sRect = scroller.getBoundingClientRect()
      const isOutermost = i === vScrollers.length - 1
      // Only clamp against the viewport on the outermost vertical scroller; inner scrollers scroll
      // within their own bounds so partially off-screen inner lists never clip past their own top/bottom.
      let visTop = isOutermost ? Math.max(0, sRect.top) : sRect.top
      let visBottom = isOutermost ? Math.min(window.innerHeight, sRect.bottom) : sRect.bottom
      if (visBottom <= visTop) {
        visTop = sRect.top
        visBottom = sRect.bottom
      }
      const visHeight = Math.max(1, visBottom - visTop)
      const topPad = Math.round(visHeight * 0.16)
      const botPad = Math.round(visHeight * 0.22)
      const curTop = initialRect.top + shiftY
      const curBottom = initialRect.bottom + shiftY
      let nextTop = scroller.scrollTop
      const isCardRowTarget = isOutermost && !inHeroBanner && !!targetRow && !targetRow.matches?.('.week-grid')
      const sectionBox = isCardRowTarget ? (targetRow.closest?.('section, .section, .today-timeline, .today-row, .seasonal-section, .releases-slot-wrap') ?? targetRow.parentElement) : null
      if (inHeroBanner && scroller.contains(visualTarget.closest('.banner-shell'))) {
        nextTop = 0
      } else if (isCardRowTarget && sectionBox && (direction === 'up' || direction === 'down')) {
        // Native TV row anchoring: land the focused row's heading cleanly near the upper sweet spot (~12% from top)
        // so rows aren't sliced mid-thumbnail on entry.
        const secRect = sectionBox.getBoundingClientRect()
        const anchorTop = visTop + Math.round(visHeight * 0.12)
        nextTop = scroller.scrollTop + ((secRect.top + shiftY) - anchorTop)
      } else if (curTop < visTop + topPad) {
        nextTop -= (visTop + topPad) - curTop
      } else if (curBottom > visBottom - botPad) {
        nextTop += curBottom - (visBottom - botPad)
      }
      const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
      const clampedTop = Math.min(maxTop, Math.max(0, nextTop))
      shiftY -= (clampedTop - scroller.scrollTop)
      const nextLeft = (scroller === targetRow && desiredRowLeft != null) ? desiredRowLeft : scroller.scrollLeft
      if (scroller === targetRow) rowScrolledIn2D = true
      easeScroll(scroller, nextLeft, clampedTop, vDur, fastNavActive)
    }
  } else if (!targetRow) {
    target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' })
  }
  if (targetRow && desiredRowLeft != null && !rowScrolledIn2D) {
    easeScroll(targetRow, desiredRowLeft, targetRow.scrollTop, hDur, fastNavActive)
  }
}

/**
 * Focus the current page's (or modal's) primary D-pad entry control on TV so focus is always visible immediately.
 * @param {Element | null} [root]
 * @returns {boolean}
 */
export function focusPageEntry (root = null) {
  if (typeof document === 'undefined') return false
  const views = document.querySelectorAll('.router-slot > .page-view')
  const incomingView = views.length ? views[views.length - 1] : null
  const scope = root ?? openWindow() ?? incomingView ?? document.querySelector('.router-slot') ?? document.body
  if (!scope) return false
  const controls = focusableIn(scope)
  const shown = (el) => shownByStyle(el) && inViewport(el.getBoundingClientRect())
  const entry = /** @type {HTMLElement | undefined} */ (
    controls.find((el) => /** @type {HTMLElement} */ (el).dataset?.dpadEntry !== undefined && shown(el)) ??
    controls.find((el) => /** @type {HTMLElement} */ (el).dataset?.dpadEntry !== undefined && shownByStyle(el)) ??
    controls.find(shown) ??
    controls.find((el) => shownByStyle(el))
  )
  if (!entry) return false
  focusControl(entry)
  if (isTvMode()) {
    const targetRow = sideRowOf(entry, new Map())
    if (targetRow || !inViewport(entry.getBoundingClientRect())) {
      scrollControlIntoView(entry, 'down', null, targetRow)
    }
  }
  return true
}

/** Redundant pointer-only micro-chrome skipped by TV remote & gamepad spatial sweeps while keeping all section titles, More links, and header actions reachable. */
const SPATIAL_CHROME_SKIP_SELECTOR = [
  '[data-dpad-skip]',
  '.home-carousel-arrow',
  '.signin-dismiss',
  '.row-arrows button',
  '.divider-arrow-btn',
  '.progress-hit',
  '.grab-mark-wrap'
].join(', ')

/**
 * Pick the episode card in DetailsModal's `.ep-side` column to land on when jumping Right from Watch Now
 * on TV/gamepad: prefer the next-episode target (`.scale-target`) when in view or unscrolled, else the first visible card.
 * @param {Element} root
 * @returns {HTMLElement | null}
 */
function pickDetailsEpisodeTarget (root) {
  const epSide = root.querySelector('.ep-side')
  if (!epSide || !shownByStyle(epSide)) return null
  const epCards = [...epSide.querySelectorAll('.episode-card')].filter((el) => shownByStyle(el))
  if (!epCards.length) return null
  const targetEp = epCards.find((el) => el.closest?.('.scale-target')) ?? null
  const inView = epCards.filter((el) => inViewport(el.getBoundingClientRect()))
  const epScroller = epSide.querySelector('.episode-list')
  const atTop = !epScroller || (epScroller.scrollTop || 0) < 10
  const picked = targetEp && (inView.includes(targetEp) || atTop)
    ? targetEp
    : (inView[0] ?? targetEp ?? epCards[0])
  return /** @type {HTMLElement | null} */ (picked ?? null)
}

/**
 * Pick the rightmost visible hero action button beside Watch Now (Edit, Note, More, etc.) in DetailsModal's `.play` row
 * so pressing Left from the episode list returns through those buttons before Watch Now.
 * @param {Element} root
 * @returns {{ playRow: Element, target: HTMLElement } | null}
 */
function pickDetailsHeroActionTarget (root) {
  const main = root.querySelector('.details-main')
  const playRow = main?.querySelector('.play')
  if (!playRow || !shownByStyle(playRow) || !inViewport(playRow.getBoundingClientRect())) return null
  const playControls = focusableIn(playRow).filter((el) => shownByStyle(el) && inViewport(el.getBoundingClientRect()))
  if (!playControls.length) return null
  const otherButtons = playControls.filter((el) => /** @type {HTMLElement} */ (el).dataset?.dpadEntry === undefined)
  const pool = otherButtons.length ? otherButtons : playControls
  let best = null
  let bestRight = -Infinity
  let bestTop = Infinity
  for (const el of pool) {
    const b = boxOf(el)
    if (b.right > bestRight + 0.5 || (Math.abs(b.right - bestRight) <= 0.5 && b.top < bestTop)) {
      best = el
      bestRight = b.right
      bestTop = b.top
    }
  }
  return best ? { playRow, target: /** @type {HTMLElement} */ (best) } : null
}

/**
 * Move the focus one step in `direction`: in the focused control's own layer first, a control lined up in that direction, else the
 * nearest centre within a quarter turn; then the same over every layer (dpadChoice.js).
 * @param {'up' | 'down' | 'left' | 'right'} direction
 */
export function navigateDPad (direction = 'up') {
  const isRepeat = nextNavRepeat
  nextNavRepeat = false
  updateFastNav(isRepeat)
  // The focus is behind the open window (or on its frame): the first press moves it to the window's first control.
  const root = openWindow()
  if (root) {
    // Shown counts visibility too, and a text field is focused as every other move does it (read-only for a moment, so a TV keyboard
    // does not open): a control hidden by visibility took the first press, and a field opened the keyboard (review of 3 Dec).
    const entry = entryControl(root, document.activeElement, focusableIn(root), (el) => shownByStyle(el))
    if (entry) {
      focusControl(entry)
      scrollControlIntoView(entry, direction, null, sideRowOf(entry, new Map()))
      return
    }
  }
  const rawAll = focusableIn(root ?? document.body)
  const active = document.activeElement
  const all = (!root && isTvMode())
    ? rawAll.filter((el) => el === active || !el.matches?.(SPATIAL_CHROME_SKIP_SELECTOR))
    : rawAll
  // The focus is on nothing (the app has just opened): the first press shows where it is, on the page's main control (Home's
  // Watch Now, data-dpad-entry), else the page's first control on screen, else any; moving on from the side rail's first item took
  // Left nowhere and every other page's first press to the rail (TV walk of 3 Dec).
  const activeHidden = !active || active === document.body || active.isConnected === false || !shownByStyle(active)
  if (!root && activeHidden) {
    const shown = (el) => shownByStyle(el) && inViewport(el.getBoundingClientRect())
    const inPage = (el) => !!el.closest?.('.router-slot')
    const start = /** @type {HTMLElement | undefined} */ (all.find(el => /** @type {HTMLElement} */ (el).dataset?.dpadEntry !== undefined && shown(el)) ??
      all.find(el => inPage(el) && shown(el)) ?? all.find(shown))
    if (start) {
      focusControl(start)
      if (isTvMode()) {
        const targetRow = sideRowOf(start, new Map())
        if (targetRow) scrollControlIntoView(start, direction, null, targetRow)
      }
      return
    }
  }
  const current = activeHidden ? all[0] : active
  if (!current) return
  // Native TV sidebar return: pressing Right from the left rail moves within the sidebar first (e.g. Back -> Forward),
  // then returns straight to the last focused control on the active page view (or its entry control).
  const sidebarEl = !root && isTvMode() && direction === 'right' ? current.closest?.('.sidebar') : null
  if (sidebarEl) {
    const railOthers = focusableIn(sidebarEl).filter((el) => el !== current && shownByStyle(el))
    if (railOthers.length) {
      const railIdx = chooseNext(boxOf(current), railOthers.map((el) => ({
        box: boxOf(el),
        inViewport: inViewport(el.getBoundingClientRect()),
        inOwnRow: false,
        visible: true,
        layer: sidebarEl,
        floating: true
      })), 'right', sidebarEl, true)
      if (railIdx !== -1) {
        focusControl(/** @type {HTMLElement} */ (railOthers[railIdx]))
        return
      }
    }
    const views = document.querySelectorAll('.router-slot > .page-view')
    const activeScope = (views.length ? views[views.length - 1] : null) ?? document.querySelector('.router-slot')
    const remembered = lastContentFocus
    if (remembered && !remembered.isConnected) lastContentFocus = null
    if (remembered && remembered.isConnected && activeScope?.contains(remembered) && shownByStyle(remembered) && inViewport(remembered.getBoundingClientRect())) {
      focusControl(remembered)
      const targetRow = sideRowOf(remembered, new Map())
      if (targetRow) scrollControlIntoView(remembered, 'right', null, targetRow)
      return
    }
    if (activeScope) {
      const slotControls = focusableIn(activeScope)
      const shown = (el) => shownByStyle(el) && inViewport(el.getBoundingClientRect())
      const entry = /** @type {HTMLElement | undefined} */ (
        slotControls.find((el) => /** @type {HTMLElement} */ (el).dataset?.dpadEntry !== undefined && shown(el))
      )
      if (entry) {
        focusControl(entry)
        const targetRow = sideRowOf(entry, new Map())
        if (targetRow) scrollControlIntoView(entry, 'right', null, targetRow)
        return
      }
    }
  }
  // Down or Right from a window's Close in its top corner goes to the window's main control below it (Show details' Watch Now): Down
  // went past Watch Now and its icon buttons to "More details" (review of 4 Dec).
  // Exception: when pressing Down on a 2-column modal where an in-viewport control sits directly underneath Close and above `entry`
  // (e.g. DetailsModal's Episode List right under the top-right ×), let normal spatial choice return straight into that column.
  if (root && root.contains(current) && (direction === 'down' || direction === 'right') && current.matches(CLOSE_CONTROL_SELECTOR)) {
    const entry = /** @type {HTMLElement | undefined} */ (all.find(el => el !== current && /** @type {HTMLElement} */ (el).dataset?.dpadEntry !== undefined && shownByStyle(el)))
    if (entry) {
      const closeBox = boxOf(current)
      const entryBox = boxOf(entry)
      const hasDirectBelow = direction === 'down' && all.some((el) => {
        if (el === current || el === entry || !shownByStyle(el) || !el.closest?.('.ep-side')) return false
        const rect = el.getBoundingClientRect()
        if (!inViewport(rect)) return false
        const b = boxOf(el)
        return b.top >= closeBox.bottom - 2 && b.top < entryBox.top - 2
      })
      if (!hasDirectBelow && closeLeadsToEntry(closeBox, entryBox, direction)) {
        focusControl(entry)
        scrollControlIntoView(entry, direction, null, null)
        return
      }
    }
  }
  // On TV/gamepad in DetailsModal, pressing Right from Watch Now jumps straight to the episode list,
  // and pressing Left from the episode list (or Reverse button) returns to the other hero buttons (Edit, Note, More, etc.).
  if (root && isTvMode() && root.contains(current)) {
    if (direction === 'right' && /** @type {HTMLElement} */ (current).dataset?.dpadEntry !== undefined && current.closest?.('.details-main') && current.closest?.('.play')) {
      const epTarget = pickDetailsEpisodeTarget(root)
      if (epTarget) {
        focusControl(epTarget)
        scrollControlIntoView(epTarget, direction, null, null)
        return
      }
    }
    if (direction === 'left' && current.closest?.('.ep-side') && (current.matches?.('.episode-card') || current.matches?.('.order'))) {
      const hero = pickDetailsHeroActionTarget(root)
      if (hero?.target) {
        const curBox = boxOf(current)
        const playBox = boxOf(hero.playRow)
        if (current.matches?.('.order') || curBox.top <= playBox.bottom + 2) {
          focusControl(hero.target)
          scrollControlIntoView(hero.target, direction, null, null)
          return
        }
      }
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
  if (index === -1) {
    // In DetailsModal, pressing Right from the left column (.details-main) when the right-column episodes sit
    // above the 45-degree cone (e.g. a 1-2 episode movie/OVA) still crosses cleanly into the episode column.
    if (root && direction === 'right' && current.closest?.('.details-main')) {
      const epSide = root.querySelector('.ep-side')
      if (epSide && shownByStyle(epSide)) {
        const epCards = [...epSide.querySelectorAll('.episode-card')].filter((el) => shownByStyle(el))
        const epControls = epCards.length ? epCards : focusableIn(epSide).filter((el) => shownByStyle(el))
        const curY = (boxOf(current).top + boxOf(current).bottom) / 2
        const inView = epControls.filter((el) => inViewport(el.getBoundingClientRect()))
        const poolSide = inView.length ? inView : epControls
        let bestEp = null
        let bestDy = Infinity
        for (const el of poolSide) {
          const b = boxOf(el)
          const dy = Math.abs((b.top + b.bottom) / 2 - curY)
          if (dy < bestDy) { bestDy = dy; bestEp = el }
        }
        if (bestEp) {
          focusControl(/** @type {HTMLElement} */ (bestEp))
          scrollControlIntoView(/** @type {HTMLElement} */ (bestEp), direction, null, null)
          return
        }
      }
    }
    // In DetailsModal on TV/gamepad, pressing Left from a lower episode card beside non-focusable copy
    // still returns cleanly to the visible hero action buttons instead of stalling.
    if (root && isTvMode() && direction === 'left' && current.closest?.('.ep-side') && current.matches?.('.episode-card')) {
      const hero = pickDetailsHeroActionTarget(root)
      if (hero?.target) {
        focusControl(hero.target)
        scrollControlIntoView(hero.target, direction, null, null)
        return
      }
    }
    // On TV Settings' vertical tab rail, pressing Right from lower tabs (e.g. Seasonal, App, Changelog)
    // may have no control directly aligned horizontally; fall back to the first visible control in the open panel.
    if (!root && isTvMode() && direction === 'right' && current.closest?.('.tab-container')) {
      const panel = document.querySelector('.settings-pages')
      if (panel) {
        const panelControls = focusableIn(panel).filter((el) => shownByStyle(el))
        const first = /** @type {HTMLElement | undefined} */ (
          panelControls.find((el) => inViewport(el.getBoundingClientRect())) ?? panelControls[0]
        )
        if (first) {
          focusControl(first)
          scrollControlIntoView(first, direction, null, null)
          return
        }
      }
    }
    // If no focusable control lies further up/down inside a scrollable container that still has
    // unscrolled content in that direction, scroll the container so lazy rows / long text stay reachable.
    if ((direction === 'down' || direction === 'up') && own.el && !own.floating) {
      const scroller = /** @type {HTMLElement} */ (own.el)
      const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
      const step = Math.max(120, Math.round(scroller.clientHeight * 0.45))
      if (direction === 'down' && scroller.scrollTop < maxTop - 2) {
        const nextTop = Math.min(maxTop, scroller.scrollTop + step)
        if (isTvMode()) easeScroll(scroller, scroller.scrollLeft, nextTop, fastNavActive ? 85 : 190, fastNavActive)
        else scroller.scrollTo({ top: nextTop, behavior: 'smooth' })
      } else if (direction === 'up' && scroller.scrollTop > 2) {
        const nextTop = Math.max(0, scroller.scrollTop - step)
        if (isTvMode()) easeScroll(scroller, scroller.scrollLeft, nextTop, fastNavActive ? 85 : 190, fastNavActive)
        else scroller.scrollTo({ top: nextTop, behavior: 'smooth' })
      }
    }
    return
  }

  const element = /** @type {HTMLElement} */ (pool[index])
  // A move into a row of tabs (or the side rail) from outside it lands on the open item while that is in sight: Up from the open
  // Client tab's first setting took "Download choice" (TV Settings, review of 4 Dec), and Left into the side rail lands on the open page (2.52).
  const inSight = (el) => all.includes(el) && shownByStyle(el) && inViewport(el.getBoundingClientRect()) && !outOfSightAcross(el, current, rows)
  const target = /** @type {HTMLElement} */ (openTabFor(current, element, inSight))
  if (root && isTvMode() && direction === 'left' && current.closest?.('.ep-side') && target.dataset?.dpadEntry !== undefined && target.closest?.('.play')) {
    const hero = pickDetailsHeroActionTarget(root)
    if (hero?.target && hero.target !== target) {
      focusControl(hero.target)
      scrollControlIntoView(hero.target, direction, ownRow, sideRowOf(hero.target, rows))
      return
    }
  }
  if (!root && current.closest?.('.router-slot') && target.closest?.('.sidebar')) {
    lastContentFocus = /** @type {HTMLElement} */ (current)
  } else if (!root && target.closest?.('.router-slot')) {
    lastContentFocus = target
  }
  focusControl(target)
  const targetRow = sideRowOf(target, rows)
  scrollControlIntoView(target, direction, ownRow, targetRow)
}
