import { createHold, HELD_TIP_MS } from './pressHold.js'
import { actsOnClick, keyShowsTip, needsFocusStop, ownsItsClick } from './tipPress.js'
import { hasNoHover } from './noHover.js'
import { raiseMenu, dropNativeEcho } from './heldMenu.js'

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

/** Marks an element this file put in the focus order (it had no `tabindex` of its own). */
const FOCUS_STOP = 'data-shiru-tip-stop'

/** Puts plain text with a hover text in the focus order where there is no hover. @param {Element} el */
function giveFocusStop (el) {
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
    return target instanceof Element && target.matches(':focus-visible')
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
 *
 * Passing a falsy text disables it, so a card with nothing to say costs one comparison.
 *
 * @param {HTMLElement} node
 * @param {string | { text?: string, delay?: number } | null} [param]
 */
/**
 * One popover at a time (owner 2026-11-09: "Do not trigger popover when another popover exists like hovering over the error
 * icon"). A popover is an open menu, a hover card (`role="tooltip"` other than these tips) or anything marked `data-popover`.
 */
const POPOVER = '[role="menu"], [role="tooltip"]:not(.shiru-hover-tip), [data-popover]'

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
  for (const tip of document.querySelectorAll('.shiru-hover-tip')) tip.remove()
}

export function hoverTip (node, param) {
  /** Long enough that it never fires while the pointer is crossing the card. */
  const DEFAULT_DELAY = 1400
  const GAP = 8

  let text = ''
  let delay = DEFAULT_DELAY
  let timer = null
  /** Takes a tip away that a held press or focus put up. */
  let heldTimer = null
  /** @type {HTMLElement | null} */
  let tip = null

  function apply (next) {
    if (typeof next === 'string' || next == null) {
      text = String(next || '')
      delay = DEFAULT_DELAY
    } else {
      text = String(next.text || '')
      delay = Number(next.delay) > 0 ? Number(next.delay) : DEFAULT_DELAY
    }
    if (text) giveFocusStop(node)
    // Text can change while the tip is up (the preference was just reset from the menu
    // underneath it); an open tip showing the old value would be actively misleading.
    if (tip) {
      if (!text) hide()
      else tip.textContent = text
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
    if (!text || tip || popoverOpen()) return
    // A title tip drawn by `installTitleTips` gives way to this one.
    for (const other of document.querySelectorAll('.shiru-hover-tip[data-shiru-global-tip]')) other.remove()
    tip = document.createElement('div')
    tip.className = 'shiru-hover-tip'
    tip.setAttribute('role', 'tooltip')
    tip.textContent = text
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

  /** No hover: shown at once, taken away by itself. */
  function showFor (atX, atY) {
    hide()
    show(atX, atY)
    if (tip) heldTimer = setTimeout(hide, HELD_TIP_MS)
  }
  const hold = createHold({ onHold: (press) => { showFor(press.x, press.y); if (tip) swallowNextClick() } })

  function onFocusIn (e) {
    if (!text || !focusedByKeys(e.target)) return
    const showUnder = () => { const rect = node.getBoundingClientRect(); showFor(rect.left - GAP, rect.bottom) }
    showUnder()
    if (!tip && popoverOpen()) timer = setTimeout(() => { timer = null; if (node.contains(document.activeElement)) showUnder() }, FOCUS_RETRY_MS)
  }

  // A click or a tap on plain text, or Enter on it: the tip at once. Where the click acts (a button inside, a clickable card), it keeps its job.
  function onClick (e) {
    if (!text || actsOnClick(e.target)) return
    showFor(e.clientX, e.clientY)
  }
  function onKey (e) {
    if (!text || e.target !== node || !keyShowsTip(e.key, node)) return
    e.preventDefault()
    const rect = node.getBoundingClientRect()
    showFor(rect.left - GAP, rect.bottom)
  }

  function onEnter (e) {
    if (e.pointerType === 'touch' || !text) return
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
    else if (!timer && !clicked && text && e.pointerType !== 'touch') timer = setTimeout(() => show(x, y), delay)
  }

  function onDown (e) {
    clicked = true
    hide()
    if (e.pointerType === 'touch' && text) hold.down(e.clientX, e.clientY, null)
  }
  function onTouchMove (e) {
    if (e.pointerType === 'touch') hold.move(e.clientX, e.clientY)
  }
  function onLeave (e) {
    // A finger lifting "leaves" too: a tip a hold put up stays for its few seconds.
    if (e.pointerType === 'touch') return
    hide()
  }
  const onUp = () => { hold.up() }
  const onCancel = () => hold.cancel()

  // Any click means the user has moved on to doing something; a tip left hanging over a
  // context menu they just opened is pure obstruction.
  node.addEventListener('pointerenter', onEnter)
  node.addEventListener('pointermove', onMove)
  node.addEventListener('pointermove', onTouchMove)
  node.addEventListener('pointerleave', onLeave)
  node.addEventListener('pointerdown', onDown)
  node.addEventListener('pointerup', onUp)
  node.addEventListener('pointercancel', onCancel)
  node.addEventListener('focusin', onFocusIn)
  node.addEventListener('focusout', hide)
  node.addEventListener('click', onClick)
  node.addEventListener('keydown', onKey)

  apply(param)

  return {
    update: apply,
    destroy () {
      hide()
      hold.cancel()
      node.removeEventListener('pointerenter', onEnter)
      node.removeEventListener('pointermove', onMove)
      node.removeEventListener('pointermove', onTouchMove)
      node.removeEventListener('pointerleave', onLeave)
      node.removeEventListener('pointerdown', onDown)
      node.removeEventListener('pointerup', onUp)
      node.removeEventListener('pointercancel', onCancel)
      node.removeEventListener('focusin', onFocusIn)
      node.removeEventListener('focusout', hide)
      node.removeEventListener('click', onClick)
      node.removeEventListener('keydown', onKey)
    }
  }
}

/** Marks a tip drawn by `installTitleTips`, so a `hoverTip` action's own tip can replace it. */
const GLOBAL_TIP = 'data-shiru-global-tip'
/** Where a `title` goes once the native tooltip is taken away from it. */
const TITLE_STASH = 'data-shiru-tip'

/**
 * Every native `title` tooltip in the app, drawn as the styled tip instead (owner 2026-11-01: "remove the native unstyled
 * tooltips from every point of the app").
 *
 * One delegated listener for the whole document rather than an action on each element: a `title` can come from any
 * component, including ones that set it later. On hover the element's `title` moves to `data-shiru-tip` (so Chromium never
 * draws its own box) and the same `.shiru-hover-tip` the `hoverTip` action uses appears after a short delay. A `title` a
 * component writes again later is picked up on the next hover. A `hoverTip` action's tip wins over this one.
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
  let x = 0
  let y = 0

  /** @param {Element} el */
  function textOf (el) {
    const title = el.getAttribute('title')
    if (title != null) {
      if (title.trim()) el.setAttribute(TITLE_STASH, title)
      el.removeAttribute('title')
    }
    return el.getAttribute(TITLE_STASH) || ''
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
    if (document.querySelector(`.shiru-hover-tip:not([${GLOBAL_TIP}])`) || popoverOpen()) return
    const text = owner.getAttribute(TITLE_STASH)
    if (!text) return
    tip = document.createElement('div')
    tip.className = 'shiru-hover-tip'
    tip.setAttribute('role', 'tooltip')
    tip.setAttribute(GLOBAL_TIP, '')
    tip.textContent = text
    document.body.appendChild(tip)
    place()
  }

  /** @type {ReturnType<typeof setTimeout> | null} */
  let heldTimer = null

  function hide () {
    if (timer) clearTimeout(timer)
    timer = null
    if (heldTimer) clearTimeout(heldTimer)
    heldTimer = null
    tip?.remove()
    tip = null
    owner = null
  }

  /** The element whose `title` (taken off it, as on hover) an event is about, or null. @param {EventTarget | null} target */
  function titled (target) {
    const el = target instanceof Element ? target.closest(`[title], [${TITLE_STASH}]`) : null
    return el && textOf(el) ? el : null
  }

  /** No hover: the tip at once, at this spot, taken away by itself. @param {Element} el @param {number} atX @param {number} atY */
  function showFor (el, atX, atY) {
    hide()
    owner = el
    x = atX
    y = atY
    show()
    heldTimer = setTimeout(hide, HELD_TIP_MS)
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
      showFor(el, press.x, press.y)
      if (tip) swallowNextClick()
    }
  })

  /** @param {PointerEvent} e */
  function onDown (e) {
    hide()
    if (e.pointerType !== 'touch' || !(e.target instanceof Element)) return
    hold.down(e.clientX, e.clientY, { el: titled(e.target), target: e.target })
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
    const showUnder = () => { const rect = el.getBoundingClientRect(); showFor(el, rect.left - GAP, rect.bottom) }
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
    e.preventDefault()
    if (ownsItsClick(focused)) e.stopPropagation()
    const rect = focused.getBoundingClientRect()
    showFor(focused, rect.left - GAP, rect.bottom)
  }

  // Where there is no hover: every plain text with a hover text, now and as components add them, is put in the focus order.
  /** @param {Node} root */
  function giveStops (root) {
    if (!(root instanceof Element) || !hasNoHover()) return
    if (root.matches('[title]')) giveFocusStop(root)
    for (const el of root.querySelectorAll('[title]')) giveFocusStop(el)
  }
  const observer = typeof MutationObserver === 'function'
    ? new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes') giveStops(record.target)
        else for (const added of record.addedNodes) giveStops(added)
      }
    })
    : null
  observer?.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] })
  giveStops(document.documentElement)

  /** @param {PointerEvent} e */
  function onOver (e) {
    if (e.pointerType === 'touch') return
    const target = /** @type {Element | null} */ (e.target instanceof Element ? e.target : null)
    // Always strip the native title first, even where no tip is shown, so Chromium has nothing to draw.
    const el = target?.closest(`[title], [${TITLE_STASH}]`) || null
    if (el && el.hasAttribute('title')) textOf(el)
    if (el === owner) return
    hide()
    if (!el || !el.getAttribute(TITLE_STASH)) return
    owner = el
    x = e.clientX
    y = e.clientY
    timer = setTimeout(show, DELAY)
  }

  /** @param {PointerEvent} e */
  function onMove (e) {
    if (e.pointerType === 'touch') {
      hold.move(e.clientX, e.clientY)
      return
    }
    x = e.clientX
    y = e.clientY
    if (tip) place()
  }

  /** @param {PointerEvent} e */
  function onOut (e) {
    // A finger lifting is a "pointer out" too: a tip a hold put up stays for its few seconds.
    if (e.pointerType === 'touch') return
    if (!owner) return
    const to = /** @type {Node | null} */ (e.relatedTarget)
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
    document.removeEventListener('keydown', onKey, true)
    window.removeEventListener('blur', hide)
  }
}
