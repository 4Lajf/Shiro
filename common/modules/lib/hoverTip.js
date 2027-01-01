import { createHold, HELD_TIP_MS } from './pressHold.js'
import { actsOnClick, keyShowsTip, needsFocusStop, ownsItsClick, FOCUS_STOP, holdsControl } from './tipPress.js'
import { hasNoHover } from './noHover.js'
import { raiseMenu, dropNativeEcho, MENU_OWNER } from './heldMenu.js'

/**
 * Where there is no hover (owner 2026-11-10: Android/TV matters; 2026-11-11: hover text stays the desktop way and the same words
 * must be reachable on touch and TV), both kinds of tip below are shown two more ways:
 * - touch: a press held in place (pressHold.js) shows the tip beside the finger for a few seconds; the tap that would follow does
 *   nothing, so reading a button's text does not press it;
 * - a keyboard or a TV remote: moving focus onto the element shows the tip under it until focus moves on.
 * And one more way everywhere (owner 2026-11-12: "include the same type of click to show hover text on pv etc"; the rule is
 * tipPress.js): a click or a tap on plain text or an icon shows its tip at once, as does Enter or Space when it has focus, and
 * where there is no hover such an element is put in the focus order so a remote reaches it. Something a click already acts on (a
 * button, a clickable row) keeps its click: its tip shows on hover, on a held press and on key focus.
 */

/**
 * Focus can arrive while the pop-up of the element it just left is still closing (a poster's progress pop-up). One pop-up at a
 * time holds, so the tip is tried once more after this long, if focus is still there.
 */
const FOCUS_RETRY_MS = 400
/** Dwell delay before a focus tooltip opens on TV so rapid D-pad navigation stays completely clean while R145/R152 still hold. */
const TV_FOCUS_DWELL_MS = 700

/** Whether the app runs on a TV (a remote, no keyboard): the `tv` class on the page, or a screen with neither hover nor a pointer. */
function onTV () {
  try {
    if (document.documentElement?.classList?.contains('tv')) return true
    return !!globalThis.matchMedia?.('(hover: none) and (pointer: none)')?.matches
  } catch {
    return false
  }
}

/** A key hint at the end of a hover text ("Fullscreen [F]", "Seek [Shift+Right]"): key names only, so the tags at the end of a
 * release name ("[1080p]", "[F02B9CEE]") stay (review of 4 Dec). */
const KEY_HINT = /\s*\[(?:(?:Shift|Ctrl|Alt)\+)?(?:[A-Z0-9`]|Space|Left|Right|Up|Down|Enter|Esc|[←→↑↓]|PgUp|PgDn|PgUp \/ PgDn)\]\s*$/

/**
 * The words a tip shows. A TV has a remote, not a keyboard, so a key letter at the end means nothing there and is left out; the
 * hover text itself is kept as it is, and a PC shows it whole (review of 4 Dec).
 * @param {string} text @param {boolean} [tv]
 */
export function shownTipText (text, tv = onTV()) {
  const words = String(text || '')
  if (!tv) return words
  return words.replace(KEY_HINT, '') || words
}

/**
 * Where a tip shown by focus goes: under the element, or above it when there is no room below, moved sideways only as far as it
 * must to stay on screen. Never beside it on the same row, where it would cover the buttons next to it (on the TV player the
 * focused Fullscreen button's tip covered Popout and More; review of 4 Dec).
 * @param {{ width: number, height: number }} box the tip's size
 * @param {{ left: number, top: number, bottom: number }} rect the element's box
 * @param {{ width: number, height: number }} view the window's size
 * @param {number} gap
 * @returns {{ left: number, top: number }}
 */
export function focusTipSpot (box, rect, view, gap) {
  const below = rect.bottom + gap
  const top = below + box.height > view.height - gap ? rect.top - gap - box.height : below
  const left = Math.min(rect.left, view.width - gap - box.width)
  return { left: Math.max(gap, left), top: Math.max(gap, top) }
}

/**
 * Where a touch popout goes on mobile: centered horizontally over the anchor (or touch point) and placed ABOVE both
 * the element and the user's finger so the thumb never covers the text; falls back below only when near the top edge.
 * @param {{ width: number, height: number }} box
 * @param {{ left: number, top: number, right: number, bottom: number, width: number, height: number } | null} anchor
 * @param {{ x: number, y: number } | null} touch
 * @param {{ width: number, height: number }} view
 * @param {{ gap?: number, fingerClearance?: number, safeTop?: number }} [opts]
 * @returns {{ left: number, top: number }}
 */
export function touchTipSpot (box, anchor, touch, view, { gap = 12, fingerClearance = 44, safeTop = 0 } = {}) {
  const edge = 12
  const centerX = anchor ? (anchor.left + anchor.width / 2) : (touch?.x ?? view.width / 2)
  const left = Math.max(edge, Math.min(centerX - box.width / 2, view.width - edge - box.width))
  const minTop = Math.max(edge, safeTop + 8)
  const maxTop = Math.max(minTop, view.height - edge - box.height)
  const aboveRef = Math.min(
    anchor ? anchor.top - gap : Infinity,
    touch ? touch.y - fingerClearance : Infinity
  )
  const aboveTop = (Number.isFinite(aboveRef) ? aboveRef : (view.height / 2)) - box.height
  if (aboveTop >= minTop) return { left: Math.round(left), top: Math.round(aboveTop) }
  const belowRef = Math.max(
    anchor ? anchor.bottom + gap : -Infinity,
    touch ? touch.y + fingerClearance : -Infinity
  )
  const belowTop = Number.isFinite(belowRef) ? belowRef : minTop
  return { left: Math.round(left), top: Math.round(Math.max(minTop, Math.min(belowTop, maxTop))) }
}

function readSafeTop () {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--safe-area-top')
    const n = parseFloat(raw)
    return Number.isFinite(n) && n > 0 ? n : 0
  } catch {
    return 0
  }
}

function isPhoneViewport () {
  try {
    return document.documentElement?.classList?.contains('phone') ||
      (!!globalThis.matchMedia?.('(pointer: coarse)')?.matches && !onTV())
  } catch {
    return false
  }
}

/** Puts a touch popout above the anchor/finger so the hand never obstructs it. */
function placeForTouch (tip, anchorEl, touchPoint = null) {
  if (!tip) return
  tip.classList.add('shiro-hover-tip-touch')
  const box = tip.getBoundingClientRect()
  const anchorRect = anchorEl?.getBoundingClientRect ? anchorEl.getBoundingClientRect() : null
  const view = { width: window.innerWidth, height: window.innerHeight }
  const spot = touchTipSpot(box, anchorRect, touchPoint, view, { safeTop: readSafeTop() })
  tip.style.left = `${spot.left}px`
  tip.style.top = `${spot.top}px`
}

let activeTouchTip = null
let activeTouchTipTimer = null
let activeTouchTipCleanup = null

/** Shows a finger-clear mobile popout for an info icon/badge (e.g. Batch, SeaDex, Trusted) without triggering card actions. */
export function showTouchTip (anchorEl, text, { touchX = null, touchY = null, duration = HELD_TIP_MS } = {}) {
  const words = shownTipText(text)
  if (!words || !anchorEl) return
  hideTouchTip()
  hideHoverTips()
  const tip = document.createElement('div')
  tip.className = 'shiro-hover-tip shiro-hover-tip-touch'
  tip.setAttribute('role', 'tooltip')
  tip.textContent = words
  document.body.appendChild(tip)
  const pt = (Number.isFinite(touchX) && Number.isFinite(touchY)) ? { x: touchX, y: touchY } : null
  placeForTouch(tip, anchorEl, pt)
  activeTouchTip = tip
  const dismiss = () => hideTouchTip()
  window.addEventListener('pointerdown', dismiss, true)
  window.addEventListener('scroll', dismiss, true)
  window.addEventListener('keydown', dismiss, true)
  activeTouchTipCleanup = () => {
    window.removeEventListener('pointerdown', dismiss, true)
    window.removeEventListener('scroll', dismiss, true)
    window.removeEventListener('keydown', dismiss, true)
  }
  activeTouchTipTimer = setTimeout(dismiss, duration)
}

export function hideTouchTip () {
  if (activeTouchTipTimer) { clearTimeout(activeTouchTipTimer); activeTouchTipTimer = null }
  activeTouchTipCleanup?.()
  activeTouchTipCleanup = null
  activeTouchTip?.remove()
  activeTouchTip = null
}

/** Puts a tip shown by focus at its spot under or above `rect`. @param {HTMLElement | null} tip @param {DOMRect} rect @param {number} gap @param {boolean} [preferTop] */
function placeForFocus (tip, rect, gap, preferTop = false) {
  if (!tip) return
  const box = tip.getBoundingClientRect()
  const view = { width: window.innerWidth, height: window.innerHeight }
  const spot = focusTipSpot(box, rect, view, gap)
  let left = spot.left
  let top = spot.top
  if (preferTop) {
    if (rect.top - gap - box.height >= gap) {
      top = rect.top - gap - box.height
    } else if (rect.right + gap * 2 + box.width <= view.width - gap) {
      left = rect.right + gap * 2
      top = Math.max(gap, Math.round(rect.top + (rect.height - box.height) / 2))
    }
  }
  tip.style.left = `${left}px`
  tip.style.top = `${top}px`
}

/** Puts plain text with a hover text in the focus order where there is no hover. On TV, plain labels/countdowns
 * inside cards skip extra D-pad stops (cards surface their tips on card focus so navigation stays 1 card = 1 stop),
 * while standalone plain-text tips outside cards (e.g. Details stats/spoiler tags) remain reachable per R145/R152.
 * @param {Element} el */
function giveFocusStop (el) {
  if (onTV() && el.closest?.(`${MENU_OWNER}, .small-card-ct, .episode-card, .full-card-ct, .week-entry, .hero-facts, .hero-meta, .hero-kicker`)) {
    if (el.hasAttribute(FOCUS_STOP)) {
      el.removeAttribute('tabindex')
      el.removeAttribute(FOCUS_STOP)
    }
    return
  }
  // A stop given before its control showed up inside it is taken back: the remote goes to the control (review of 4 Dec).
  if (el.hasAttribute(FOCUS_STOP) && holdsControl(el)) {
    el.removeAttribute('tabindex')
    el.removeAttribute(FOCUS_STOP)
    return
  }
  if (!needsFocusStop(el, { noHover: hasNoHover() })) return
  el.setAttribute('tabindex', '0')
  el.setAttribute(FOCUS_STOP, '')
}

/** After a held press: the click it would end in is swallowed once. */
function swallowNextClick () {
  const stop = (/** @type {Event} */ e) => { e.preventDefault(); e.stopPropagation() }
  document.addEventListener('click', stop, { capture: true, once: true })
  setTimeout(() => document.removeEventListener('click', stop, true), 700)
}

/** Whether focus came by keyboard or remote (not by a click or a tap). @param {EventTarget | null} target */
function focusedByKeys (target) {
  try {
    if (!(target instanceof Element)) return false
    if (onTV() && target === document.activeElement) return true
    return target.matches(':focus-visible')
  } catch {
    return false
  }
}

/**
 * Delayed hover tooltip.
 *
 * The native `title` attribute would be simpler, but it cannot be used here: the cards
 * that need this already set `title` for their own text, and on the seasonal poster a
 * hover opens a preview popup that the OS tooltip renders on top of. This also lets the
 * delay be deliberate — the tip explains something the user is not looking for, so it
 * should appear only once they have clearly settled on the card, not on a pass-through.
 *
 * Usage:
 *   <div use:hoverTip={text}>            // default delay
 *   <div use:hoverTip={{ text, delay }}>
 *   <div use:hoverTip={{ lines: [{ text, bold: true }, { text }], delay }}>
 *
 * Passing a falsy text (and no lines) disables it, so a card with nothing to say costs one comparison.
 *
 * @param {HTMLElement} node
 * @param {string | { text?: string, lines?: Array<{ text: string, bold?: boolean }>, delay?: number } | null} [param]
 */
/**
 * One popover at a time (owner 2026-11-09: "Do not trigger popover when another popover exists like hovering over the error
 * icon"). A popover is an open menu, a hover card (`role="tooltip"` other than these tips) or anything marked `data-popover`.
 */
const POPOVER = '[role="menu"], [role="tooltip"]:not(.shiro-hover-tip), [data-popover]'

/** Whether a popover other than these tips is on screen. */
export function popoverOpen () {
  return !!document.querySelector(POPOVER)
}

/** Whether the pointer is over something that opens its own popover (`data-popover-trigger`) or over a popover. @param {EventTarget | null} target */
function overPopover (target) {
  return target instanceof Element && !!target.closest(`${POPOVER}, [data-popover-trigger]`)
}

/** Removes every tip on screen, for a popover that is opening. */
export function hideHoverTips () {
  for (const tip of document.querySelectorAll('.shiro-hover-tip')) tip.remove()
}

export function hoverTip (node, param) {
  /** Long enough that it never fires while the pointer is crossing the card. */
  const DEFAULT_DELAY = 1400
  const GAP = 8

  let text = ''
  /** @type {Array<{ text: string, bold?: boolean }>} */
  let lines = []
  let delay = DEFAULT_DELAY
  let timer = null
  /** Takes a tip away that a held press or focus put up. */
  let heldTimer = null
  /** @type {HTMLElement | null} */
  let tip = null

  const hasContent = () => Boolean(text || lines.length)

  /** @param {HTMLElement} target */
  function fillTip (target) {
    if (lines.length) {
      target.textContent = ''
      for (const line of lines) {
        const row = document.createElement('div')
        // On a TV a key letter at the end of a line is left out (review of 4 Dec).
        if (line.bold) {
          const strong = document.createElement('strong')
          strong.textContent = shownTipText(line.text)
          row.appendChild(strong)
        } else {
          row.textContent = shownTipText(line.text)
        }
        target.appendChild(row)
      }
    } else {
      target.textContent = shownTipText(text)
    }
  }

  function apply (next) {
    if (typeof next === 'string' || next == null) {
      text = String(next || '')
      lines = []
      delay = DEFAULT_DELAY
    } else {
      text = String(next.text || '')
      lines = Array.isArray(next.lines)
        ? next.lines
          .map((l) => ({ text: String(l?.text || ''), bold: Boolean(l?.bold) }))
          .filter((l) => l.text)
        : []
      delay = Number(next.delay) > 0 ? Number(next.delay) : DEFAULT_DELAY
    }
    if (hasContent()) giveFocusStop(node)
    // Text can change while the tip is up (the preference was just reset from the menu
    // underneath it); an open tip showing the old value would be actively misleading.
    if (tip) {
      if (!hasContent()) hide()
      else fillTip(tip)
    }
  }

  function place (x, y) {
    if (!tip) return
    const rect = tip.getBoundingClientRect()
    // Flip rather than clamp: a tip pinned to the edge covers the thing it describes.
    const left = x + GAP + rect.width > window.innerWidth ? x - GAP - rect.width : x + GAP
    const top = y + GAP + rect.height > window.innerHeight ? y - GAP - rect.height : y + GAP
    tip.style.left = `${Math.max(GAP, left)}px`
    tip.style.top = `${Math.max(GAP, top)}px`
  }

  function show (x, y) {
    if (!hasContent() || tip || popoverOpen()) return
    // A title tip drawn by `installTitleTips` gives way to this one.
    for (const other of document.querySelectorAll('.shiro-hover-tip[data-shiro-global-tip]')) other.remove()
    tip = document.createElement('div')
    tip.className = 'shiro-hover-tip'
    tip.setAttribute('role', 'tooltip')
    fillTip(tip)
    document.body.appendChild(tip)
    place(x, y)
  }

  function hide () {
    clearTimeout(timer)
    timer = null
    clearTimeout(heldTimer)
    heldTimer = null
    if (tip?.parentNode) tip.parentNode.removeChild(tip)
    tip = null
  }

  let x = 0
  let y = 0
  /** Clicked since the pointer came in: no tip until it leaves. */
  let clicked = false

  /** No hover: shown at once, taken away by itself; on touch phones placed above the finger/element so the hand never covers it. */
  function showFor (atX, atY, { touch = isPhoneViewport() } = {}) {
    hide()
    show(atX, atY)
    if (tip) {
      if (touch) placeForTouch(tip, node, (Number.isFinite(atX) && Number.isFinite(atY)) ? { x: atX, y: atY } : null)
      heldTimer = setTimeout(hide, HELD_TIP_MS)
    }
  }
  const hold = createHold({ onHold: (press) => { showFor(press.x, press.y, { touch: true }); if (tip) swallowNextClick() } })

  function onFocusIn (e) {
    if (!hasContent() || !focusedByKeys(e.target)) return
    clearTimeout(timer)
    // Under the element (or below the whole card on TV so the tip never covers the focused show's title),
    // or above it when there is no room below; never beside it over its neighbours (review of 4 Dec + council review).
    const showUnder = () => {
      if (!node.isConnected || !node.contains(document.activeElement)) return
      const anchor = onTV() ? (node.closest?.('.small-card-ct, .episode-card, .full-card-ct') ?? node) : node
      const rect = anchor.getBoundingClientRect()
      const preferTop = onTV() && node.dataset?.shiroTipPlace === 'top'
      showFor(rect.left - GAP, rect.bottom, { touch: false })
      placeForFocus(tip, rect, GAP, preferTop)
    }
    if (onTV()) {
      timer = setTimeout(() => { timer = null; showUnder() }, TV_FOCUS_DWELL_MS)
      return
    }
    showUnder()
    if (!tip && popoverOpen()) timer = setTimeout(() => { timer = null; if (node.contains(document.activeElement)) showUnder() }, FOCUS_RETRY_MS)
  }

  // A click or a tap on plain text, or Enter on it: the tip at once. Where the click acts (a button inside, a clickable card), it keeps its job.
  function onClick (e) {
    if (!hasContent() || actsOnClick(e.target)) return
    showFor(e.clientX, e.clientY)
  }
  function onKey (e) {
    if (!hasContent() || e.target !== node || !keyShowsTip(e.key, node)) return
    e.preventDefault()
    const rect = node.getBoundingClientRect()
    showFor(rect.left - GAP, rect.bottom, { touch: false })
    // Shown by a key, like focus: under or above the element, not beside it (review of 4 Dec).
    placeForFocus(tip, rect, GAP)
  }

  function onEnter (e) {
    if (e.pointerType === 'touch' || !hasContent()) return
    clearTimeout(timer)
    clicked = false
    x = e.clientX
    y = e.clientY
    if (!overPopover(e.target)) timer = setTimeout(() => show(x, y), delay)
  }

  function onMove (e) {
    x = e.clientX
    y = e.clientY
    // Over a part of the card with its own popover (the poster's AutoGrab mark): no tip, and the wait starts again on leaving it.
    if (overPopover(e.target)) {
      hide()
      return
    }
    if (tip) place(x, y)
    else if (!timer && !clicked && hasContent() && e.pointerType !== 'touch') timer = setTimeout(() => show(x, y), delay)
  }

  let trackingTouchHold = false
  function stopTouchHoldTracking () {
    if (!trackingTouchHold) return
    trackingTouchHold = false
    window.removeEventListener('pointerup', onUp, true)
    window.removeEventListener('pointercancel', onCancel, true)
  }
  function onDown (e) {
    clicked = true
    hide()
    if (e.pointerType === 'touch' && hasContent()) {
      hold.down(e.clientX, e.clientY, null)
      if (!trackingTouchHold) {
        trackingTouchHold = true
        window.addEventListener('pointerup', onUp, true)
        window.addEventListener('pointercancel', onCancel, true)
      }
    }
  }
  function onTouchMove (e) {
    if (e.pointerType === 'touch') hold.move(e.clientX, e.clientY)
  }
  function onLeave (e) {
    // A finger lifting "leaves" too: a tip a hold put up stays for its few seconds.
    if (e.pointerType === 'touch') return
    hide()
  }
  const onUp = () => {
    stopTouchHoldTracking()
    hold.up()
  }
  const onCancel = () => {
    stopTouchHoldTracking()
    hold.cancel()
  }

  // Any click means the user has moved on to doing something; a tip left hanging over a
  // context menu they just opened is pure obstruction.
  node.addEventListener('pointerenter', onEnter)
  node.addEventListener('pointermove', onMove)
  node.addEventListener('pointermove', onTouchMove)
  node.addEventListener('pointerleave', onLeave)
  node.addEventListener('pointerdown', onDown, true)
  node.addEventListener('pointerup', onUp, true)
  node.addEventListener('pointercancel', onCancel, true)
  node.addEventListener('focusin', onFocusIn)
  node.addEventListener('focusout', hide)
  node.addEventListener('click', onClick)
  node.addEventListener('keydown', onKey)
  window.addEventListener('scroll', hide, { capture: true, passive: true })

  apply(param)

  return {
    update: apply,
    destroy () {
      hide()
      stopTouchHoldTracking()
      hold.cancel()
      node.removeEventListener('pointerenter', onEnter)
      node.removeEventListener('pointermove', onMove)
      node.removeEventListener('pointermove', onTouchMove)
      node.removeEventListener('pointerleave', onLeave)
      node.removeEventListener('pointerdown', onDown, true)
      node.removeEventListener('pointerup', onUp, true)
      node.removeEventListener('pointercancel', onCancel, true)
      node.removeEventListener('focusin', onFocusIn)
      node.removeEventListener('focusout', hide)
      node.removeEventListener('click', onClick)
      node.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', hide, true)
    }
  }
}

/** Marks a tip drawn by `installTitleTips`, so a `hoverTip` action's own tip can replace it. */
const GLOBAL_TIP = 'data-shiro-global-tip'
/** Where a `title` goes once the native tooltip is taken away from it. */
export const TITLE_STASH = 'data-shiro-tip'
/** Marks a tip that only reveals truncated text: suppressed when the element's text already fits on screen. */
export const OVERFLOW_TIP = 'data-tip-overflow'
/** Cut texts that move right now (cutText.js): their scroll size says nothing about being cut. */
export const movingText = new WeakSet()

/**
 * Whether an element's text is visibly clipped horizontally (`text-truncate`) or vertically (`-webkit-line-clamp`).
 * Single-line `white-space: nowrap` elements check horizontal overflow only so font descenders never trigger false positives.
 * @param {any} el
 */
export function isOverflowing (el) {
  if (!el) return false
  if (movingText.has(el)) return true
  const sw = Number(el.scrollWidth) || 0
  const cw = Number(el.clientWidth) || 0
  const sh = Number(el.scrollHeight) || 0
  const ch = Number(el.clientHeight) || 0
  if (cw > 0 && sw > cw + 1) return true
  let whiteSpace = ''
  try {
    whiteSpace = (typeof getComputedStyle === 'function' && el instanceof Element ? getComputedStyle(el).whiteSpace : el.style?.whiteSpace) || ''
  } catch {
    whiteSpace = ''
  }
  if (whiteSpace === 'nowrap') return false
  if (ch > 0 && sh > ch + 2) return true
  return false
}

/**
 * Whether a tooltip merely repeats the element's own fully visible text (e.g. `<button title="Trailer">Trailer</button>`).
 * Icon-only controls (no visible text), tips that add new words, and truncated elements are never treated as redundant.
 * @param {any} el
 * @param {string} text
 * @param {(node: any) => boolean} checkOverflow
 */
export function isRedundantTip (el, text, checkOverflow = isOverflowing) {
  if (!el || !text) return false
  const visible = String(el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase()
  if (!visible) return false
  const normalized = String(text).replace(/\s+/g, ' ').trim().toLowerCase()
  if (visible !== normalized) return false
  if (checkOverflow(el)) return false
  if (typeof el.querySelectorAll === 'function') {
    for (const child of el.querySelectorAll('*')) {
      if (checkOverflow(child)) return false
    }
  }
  return true
}

/**
 * Find the nearest ancestor (starting at `target`) that carries a non-empty tooltip and should currently display it.
 * Elements marked `data-tip-overflow` are skipped when their text is not overflowing, and tips that merely repeat
 * fully visible label text are suppressed so buttons never pop up useless echoes of their own label.
 * @param {any} target
 * @param {{ textOf?: (el: any) => string, checkOverflow?: (el: any) => boolean }} [opts]
 */
export function findTipOwner (target, { textOf, checkOverflow = isOverflowing } = {}) {
  let cur = target
  while (cur && typeof cur.getAttribute === 'function') {
    const hasTip = cur.hasAttribute?.('title') || cur.hasAttribute?.(TITLE_STASH)
    if (hasTip) {
      const text = textOf ? textOf(cur) : (cur.getAttribute(TITLE_STASH) || cur.getAttribute('title') || '').trim()
      if (text && (!cur.hasAttribute?.(OVERFLOW_TIP) || checkOverflow(cur)) && !isRedundantTip(cur, text, checkOverflow)) return cur
    }
    cur = cur.parentElement
  }
  return null
}

/** Each element's own `removeAttribute`, for one whose `title` was taken off it. @type {WeakMap<object, (name: string) => void>} */
const ownRemove = new WeakMap()

/** The names given here to icons: what each element was given. @type {WeakMap<object, string>} */
const givenNames = new WeakMap()

/** Whether something else already names the element: words on it, a picture's description, a label. @param {any} el */
function hasOwnName (el) {
  if (el.hasAttribute?.('aria-labelledby') || el.getAttribute('alt') || el.labels?.length) return true
  if (String(el.textContent || '').trim()) return true
  return [...(el.querySelectorAll?.('[aria-label], img[alt]') || [])].some((inner) => inner.getAttribute('aria-label') || inner.getAttribute('alt'))
}

/**
 * A `title` names an icon for a screen reader, and the name went when the title was taken off: the same words are its name then
 * (without the key at their end). What already has a name keeps it.
 * @param {any} el @param {string} text '' when the component took its text away
 */
function keepName (el, text) {
  const given = givenNames.get(el)
  const label = el.getAttribute('aria-label')
  if (label && label !== given) return
  if (text && !hasOwnName(el)) {
    const name = text.replace(KEY_HINT, '') || text
    givenNames.set(el, name)
    if (label !== name) el.setAttribute('aria-label', name)
  } else if (given != null) {
    givenNames.delete(el)
    if (label) el.removeAttribute('aria-label')
  }
}

/** Takes the kept text off an element, and the focus stop it was given for it. @param {any} el @returns {boolean} whether there was one */
function dropTip (el) {
  if (!el.getAttribute(TITLE_STASH)) return false
  el.removeAttribute(TITLE_STASH)
  keepName(el, '')
  if (el.hasAttribute?.(FOCUS_STOP)) {
    el.removeAttribute('tabindex')
    el.removeAttribute(FOCUS_STOP)
  }
  return true
}

/**
 * Takes the `title` off an element, and from then on notices when its component does. A component that has nothing to say any more
 * (`title={undefined}`) removes an attribute that is already gone, which no MutationObserver reports: the old text stayed.
 * @param {any} el @param {((el: any) => void) | null} onTipGone
 */
function takeTitle (el, onTipGone) {
  if (!ownRemove.has(el)) {
    const remove = el.removeAttribute
    ownRemove.set(el, remove)
    el.removeAttribute = (name) => {
      remove.call(el, name)
      if (String(name).toLowerCase() === 'title' && dropTip(el)) onTipGone?.(el)
    }
  }
  ownRemove.get(el)?.call(el, 'title')
}

/**
 * Strip a native `title` attribute (or `<svg><title>`) from an element so Chromium never renders an OS tooltip.
 * Moves tooltip text into `data-shiro-tip` for Shiro's in-app tooltip (or `aria-label` on `<iframe>` so embedded
 * frames do not pop a hover box over video content). Never touches `<head><title>`.
 * @param {any} el
 * @param {{ justStripped?: WeakSet<object> | null, onFocusStop?: ((el: any) => void) | null, onTipGone?: ((el: any) => void) | null, fromAttributeMutation?: boolean }} [opts]
 *   `onTipGone`: the component took the text away later
 * @returns {{ changed: boolean, text: string, target: any }}
 */
export function absorbTitleElement (el, { justStripped = null, onFocusStop = null, onTipGone = null, fromAttributeMutation = false } = {}) {
  if (!el || typeof el.getAttribute !== 'function') return { changed: false, text: '', target: null }
  const tag = String(el.tagName || '').toUpperCase()
  if (tag === 'TITLE') {
    const parent = el.parentElement
    if (parent && String(parent.tagName || '').toUpperCase() === 'SVG') {
      const svgText = String(el.textContent || '').trim()
      el.remove?.()
      if (svgText) {
        const prev = parent.getAttribute(TITLE_STASH) || ''
        parent.setAttribute(TITLE_STASH, svgText)
        if (onFocusStop) onFocusStop(parent)
        return { changed: prev !== svgText, text: svgText, target: parent }
      }
      return { changed: false, text: '', target: parent }
    }
    return { changed: false, text: '', target: null }
  }

  const title = el.getAttribute('title')
  if (title == null) {
    if (justStripped?.has(el)) {
      justStripped.delete(el)
      return { changed: false, text: el.getAttribute(TITLE_STASH) || '', target: el }
    }
    if (fromAttributeMutation && dropTip(el)) return { changed: true, text: '', target: el }
    return { changed: false, text: el.getAttribute(TITLE_STASH) || '', target: el }
  }

  const trimmed = title.trim()
  if (tag === 'IFRAME') {
    if (trimmed && !el.getAttribute('aria-label')) el.setAttribute('aria-label', trimmed)
    justStripped?.add(el)
    takeTitle(el, onTipGone)
    return { changed: false, text: '', target: el }
  }

  const prev = el.getAttribute(TITLE_STASH) || ''
  if (trimmed) {
    el.setAttribute(TITLE_STASH, trimmed)
    keepName(el, trimmed)
    if (onFocusStop) onFocusStop(el)
  } else {
    dropTip(el)
  }
  justStripped?.add(el)
  takeTitle(el, onTipGone)
  return { changed: prev !== trimmed, text: trimmed, target: el }
}

/**
 * Eagerly strip every native `title` attribute and `<svg><title>` child within `root`.
 * @param {any} root
 * @param {{ justStripped?: WeakSet<object> | null, onFocusStop?: ((el: any) => void) | null, onTipGone?: ((el: any) => void) | null }} [opts]
 * @returns {Array<{ changed: boolean, text: string, target: any }>}
 */
export function absorbTitlesInTree (root, opts = {}) {
  const results = []
  if (!root || typeof root.getAttribute !== 'function') return results
  const tag = String(root.tagName || '').toUpperCase()
  if (root.hasAttribute?.('title') || tag === 'TITLE') {
    results.push(absorbTitleElement(root, opts))
  }
  if (typeof root.querySelectorAll === 'function') {
    for (const el of root.querySelectorAll('[title], svg > title')) {
      results.push(absorbTitleElement(el, opts))
    }
  }
  return results
}

/**
 * Every native `title` tooltip in the app, drawn as the styled tip instead (owner 2026-11-01: "remove the native unstyled
 * tooltips from every point of the app").
 *
 * One delegated listener + MutationObserver for the whole document rather than an action on each element: every `title`
 * attribute (and `<svg><title>`) is stripped eagerly into `data-shiro-tip` on initial mount, subtree insertion, and
 * reactive updates so Chromium never sees a live `title` attribute even when a click mutates `title` or opens a modal
 * underneath a stationary cursor. A `hoverTip` action's tip wins over this one.
 * @returns {() => void} uninstall
 */
export function installTitleTips () {
  const DELAY = 450
  const GAP = 8
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null
  /** @type {HTMLElement | null} */
  let tip = null
  /** @type {Element | null} */
  let owner = null
  /** Element clicked on last `pointerdown`: stays quiet until the cursor moves to another target or its tip text changes. */
  /** @type {Element | null} */
  let clickedOwner = null
  let x = 0
  let y = 0
  let hasPointer = false
  const justStripped = new WeakSet()
  const absorbOpts = { justStripped, onFocusStop: giveFocusStop, onTipGone: (/** @type {Element} */ el) => syncAfterAbsorb({ changed: true, text: '', target: el }) }

  /** @param {Element} el */
  function textOf (el) {
    return absorbTitleElement(el, absorbOpts).text
  }

  function place () {
    if (!tip) return
    const rect = tip.getBoundingClientRect()
    const left = x + GAP + rect.width > window.innerWidth ? x - GAP - rect.width : x + GAP
    const top = y + GAP + rect.height > window.innerHeight ? y - GAP - rect.height : y + GAP
    tip.style.left = `${Math.max(GAP, left)}px`
    tip.style.top = `${Math.max(GAP, top)}px`
  }

  function show () {
    timer = null
    if (!owner || !owner.isConnected) return
    // An element's own hoverTip is up: it says more than a title does. Another popover is up: one at a time.
    if (document.querySelector(`.shiro-hover-tip:not([${GLOBAL_TIP}])`) || popoverOpen()) return
    const text = owner.getAttribute(TITLE_STASH)
    if (!text) return
    tip = document.createElement('div')
    tip.className = 'shiro-hover-tip'
    tip.setAttribute('role', 'tooltip')
    tip.setAttribute(GLOBAL_TIP, '')
    // On a TV a key letter at the end is left out (review of 4 Dec).
    tip.textContent = shownTipText(text)
    document.body.appendChild(tip)
    place()
  }

  /** @type {ReturnType<typeof setTimeout> | null} */
  let heldTimer = null
  /** @type {Element | null} */
  let lastMoveTarget = null

  function hide () {
    if (timer) clearTimeout(timer)
    timer = null
    if (heldTimer) clearTimeout(heldTimer)
    heldTimer = null
    tip?.remove()
    tip = null
    owner = null
    lastMoveTarget = null
  }

  /** @param {Element} el */
  function arm (el) {
    if (!el || !el.getAttribute(TITLE_STASH)) return
    hide()
    owner = el
    timer = setTimeout(show, DELAY)
  }

  /** @param {Element | null} el */
  function isHovered (el) {
    try {
      return !!el && el.isConnected && el.matches(':hover')
    } catch {
      return false
    }
  }

  /** The element whose `title` (taken off it, as on hover) an event is about, or null. @param {EventTarget | null} target */
  function titled (target) {
    return target instanceof Element ? findTipOwner(target, { textOf }) : null
  }

  /** No hover: the tip at once, at this spot, taken away by itself; on touch phones placed above the finger/element. @param {Element} el @param {number} atX @param {number} atY */
  function showFor (el, atX, atY, { touch = isPhoneViewport() } = {}) {
    hide()
    owner = el
    x = atX
    y = atY
    show()
    if (tip) {
      if (touch) placeForTouch(tip, el, (Number.isFinite(atX) && Number.isFinite(atY)) ? { x: atX, y: atY } : null)
      heldTimer = setTimeout(hide, HELD_TIP_MS)
    }
  }

  // Touch: a press held in place opens the element's own menu when it has one (heldMenu.js: the right-click event, which a held
  // finger does not raise by itself); otherwise, on anything with a hover text, it shows the text. The tap that would follow
  // does nothing.
  const hold = createHold({
    onHold: (press) => {
      const { el, target } = press.data
      if (raiseMenu(target, press.x, press.y)) {
        dropNativeEcho(document)
        swallowNextClick()
        return
      }
      if (!el || !el.isConnected) return
      showFor(el, press.x, press.y, { touch: true })
      if (tip) swallowNextClick()
    }
  })

  /** @param {PointerEvent} e */
  function onDown (e) {
    lastMoveTarget = null
    const target = e.target instanceof Element ? e.target : null
    clickedOwner = target ? findTipOwner(target, { textOf }) : null
    if (e.pointerType !== 'touch') {
      x = e.clientX
      y = e.clientY
      hasPointer = true
    }
    hide()
    if (e.pointerType !== 'touch' || !target) return
    hold.down(e.clientX, e.clientY, { el: titled(target), target })
  }
  /** @param {PointerEvent} e */
  const onUp = (e) => { if (e.pointerType === 'touch') hold.up() }
  const onCancel = () => hold.cancel()
  // A held press (or the menu key) that opens the element's own menu: the menu is what was asked for, no tip over it.
  const onMenu = () => { hold.cancel(); hide() }

  // A keyboard or a TV remote: focus on an element with a hover text shows it under the element until focus moves on.
  /** @param {FocusEvent} e */
  function onFocusIn (e) {
    if (!focusedByKeys(e.target)) return
    const el = titled(e.target)
    if (!el) return
    clearTimeout(timer)
    // Under the element, or above it when there is no room below; never beside it over its neighbours (review of 4 Dec).
    const showUnder = () => {
      if (!el.isConnected || !el.contains(document.activeElement)) return
      const rect = el.getBoundingClientRect()
      showFor(el, rect.left - GAP, rect.bottom, { touch: false })
      placeForFocus(tip, rect, GAP)
    }
    if (onTV()) {
      timer = setTimeout(() => { timer = null; showUnder() }, TV_FOCUS_DWELL_MS)
      return
    }
    showUnder()
    if (!tip && popoverOpen()) timer = setTimeout(() => { timer = null; if (el.isConnected && el.contains(document.activeElement)) showUnder() }, FOCUS_RETRY_MS)
  }

  // A click or a tap on plain text or an icon with a hover text: the tip at once (a control, or a clickable row, keeps its click).
  /** @param {MouseEvent} e */
  function onClick (e) {
    const el = titled(e.target)
    if (!el || actsOnClick(e.target)) return
    // A hover text that answers its own click inside a clickable row: the row does not act for this click.
    if (ownsItsClick(e.target)) e.stopPropagation()
    showFor(el, e.clientX, e.clientY)
  }

  // Any key takes a tip away; Enter or Space on focused plain text with a hover text shows it again.
  /** @param {KeyboardEvent} e */
  function onKey (e) {
    hide()
    const focused = document.activeElement
    if (!(focused instanceof Element) || !keyShowsTip(e.key, focused)) return
    if (!focused.matches(`[title], [${TITLE_STASH}]`) || !textOf(focused)) return
    if (focused.hasAttribute(OVERFLOW_TIP) && !isOverflowing(focused)) return
    if (isRedundantTip(focused, focused.getAttribute(TITLE_STASH) || '', isOverflowing)) return
    e.preventDefault()
    if (ownsItsClick(focused)) e.stopPropagation()
    const rect = focused.getBoundingClientRect()
    showFor(focused, rect.left - GAP, rect.bottom, { touch: false })
    // Shown by a key, like focus: under or above the element, not beside it (review of 4 Dec).
    placeForFocus(tip, rect, GAP)
  }

  /** Sync an active or hovered tooltip after a `title` attribute is absorbed from a DOM mutation. */
  function syncAfterAbsorb (res) {
    const target = res?.target
    if (!target) return
    if (res.changed) lastMoveTarget = null
    if (owner === target) {
      if (!res.text) hide()
      else if (tip) tip.textContent = shownTipText(res.text)
      return
    }
    // If a click mutated the hovered element's tooltip text (e.g. toggling hero logo JP <-> EN or Favourite),
    // re-arm the in-app tip so leaving the pointer over it shows the updated app tooltip (never a native one).
    if (res.changed && res.text && hasPointer && isHovered(target) && (!target.hasAttribute?.(OVERFLOW_TIP) || isOverflowing(target)) && !isRedundantTip(target, res.text, isOverflowing)) {
      if (clickedOwner === target) clickedOwner = null
      arm(target)
    }
  }

  // Eagerly strip every native `title` attribute (and `<svg><title>`) on startup and on every DOM addition/update,
  // so Chromium can never render an OS tooltip even when a modal mounts or `title` updates under a stationary pointer.
  const observer = typeof MutationObserver === 'function'
    ? new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes') {
          syncAfterAbsorb(absorbTitleElement(record.target, { ...absorbOpts, fromAttributeMutation: true }))
        } else {
          for (const added of record.addedNodes) {
            for (const res of absorbTitlesInTree(added, absorbOpts)) syncAfterAbsorb(res)
          }
        }
      }
    })
    : null
  observer?.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] })
  absorbTitlesInTree(document.documentElement, absorbOpts)

  /** @param {PointerEvent} e */
  function onOver (e) {
    if (e.pointerType === 'touch') return
    lastMoveTarget = null
    const target = /** @type {Element | null} */ (e.target instanceof Element ? e.target : null)
    // Strip every `title` along the hovered chain as a belt-and-suspenders guard in case a mutation queued synchronously.
    for (let cur = target; cur; cur = cur.parentElement) {
      if (cur.hasAttribute('title')) textOf(cur)
    }
    const el = target ? findTipOwner(target, { textOf }) : null
    if (el !== clickedOwner) clickedOwner = null
    if (el === owner) return
    hide()
    if (!el || !el.getAttribute(TITLE_STASH)) return
    x = e.clientX
    y = e.clientY
    hasPointer = true
    arm(el)
  }

  /** @param {PointerEvent} e */
  function onMove (e) {
    if (e.pointerType === 'touch') {
      hold.move(e.clientX, e.clientY)
      return
    }
    x = e.clientX
    y = e.clientY
    hasPointer = true
    if (tip) {
      place()
      return
    }
    // If a new modal or element mounted under the pointer after a click, moving over it arms the in-app tip.
    // Skip re-walking the ancestor chain on every mousemove pixel while still over the same checked element.
    if (!owner && !timer && e.target instanceof Element && e.target !== lastMoveTarget) {
      lastMoveTarget = e.target
      const el = findTipOwner(e.target, { textOf })
      if (el && el !== clickedOwner && el.getAttribute(TITLE_STASH)) {
        clickedOwner = null
        arm(el)
      }
    }
  }

  /** @param {PointerEvent} e */
  function onOut (e) {
    // A finger lifting is a "pointer out" too: a tip a hold put up stays for its few seconds.
    if (e.pointerType === 'touch') return
    const to = /** @type {Node | null} */ (e.relatedTarget)
    if (clickedOwner && (!to || !clickedOwner.contains(to))) clickedOwner = null
    if (!owner) return
    if (!to || !owner.contains(to)) hide()
  }

  document.addEventListener('pointerover', onOver, true)
  document.addEventListener('pointermove', onMove, true)
  document.addEventListener('pointerout', onOut, true)
  document.addEventListener('pointerdown', onDown, true)
  document.addEventListener('pointerup', onUp, true)
  document.addEventListener('pointercancel', onCancel, true)
  document.addEventListener('contextmenu', onMenu, true)
  document.addEventListener('focusin', onFocusIn, true)
  document.addEventListener('focusout', hide, true)
  document.addEventListener('wheel', hide, { capture: true, passive: true })
  document.addEventListener('scroll', hide, { capture: true, passive: true })
  document.addEventListener('keydown', onKey, true)
  document.addEventListener('click', onClick, true)
  window.addEventListener('blur', hide)
  return () => {
    hide()
    hold.cancel()
    observer?.disconnect()
    document.removeEventListener('click', onClick, true)
    document.removeEventListener('pointerover', onOver, true)
    document.removeEventListener('pointermove', onMove, true)
    document.removeEventListener('pointerout', onOut, true)
    document.removeEventListener('pointerdown', onDown, true)
    document.removeEventListener('pointerup', onUp, true)
    document.removeEventListener('pointercancel', onCancel, true)
    document.removeEventListener('contextmenu', onMenu, true)
    document.removeEventListener('focusin', onFocusIn, true)
    document.removeEventListener('focusout', hide, true)
    document.removeEventListener('wheel', hide, true)
    document.removeEventListener('scroll', hide, true)
    document.removeEventListener('keydown', onKey, true)
    window.removeEventListener('blur', hide)
  }
}
