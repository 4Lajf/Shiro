import { navigateDPad as moveFocus, setDpadRepeat } from './dpadNavigate.js'
import { keepsArrowKey, keepsRemoteArrowKey } from './dpadChoice.js'
import { innerControl } from './tipPress.js'
import { raiseMenu, MENU_OWNER } from './heldMenu.js'
import { isGamepadPress } from './gamepadNavigate.js'
import { SUPPORTS } from '@/modules/support.js'
import { ANDROID, ELECTRON } from '@/modules/bridge.js'

let lastTapElement = null
let lastTapTarget = null
let lastTapCurrent = null
let lastHoverElement = null
let lastInteractionMethod = 'mouse'
let contextSelectionRegion = null

const noop = _ => {}

document.addEventListener('mousedown', () => lastInteractionMethod = 'mouse')
document.addEventListener('touchstart', () => lastInteractionMethod = 'touch', { passive: true })
document.addEventListener('focusin', (e) => {
  if (lastInteractionMethod !== 'dpad') return
  const activeEl = document.activeElement
  const isTextInput = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable)
  if (!isTextInput && !e.target?.closest('.select-all')) window.getSelection()?.removeAllRanges()
  if (lastTapTarget !== e.target && (!lastTapCurrent || !e.target || !lastTapCurrent.contains(e.target))) {
    lastTapElement?.(false)
    lastTapElement = null
    lastHoverElement?.(false)
    lastHoverElement = null
    lastTapCurrent = null
    lastTapTarget = null
  }
})

document.addEventListener('pointercancel', (e) => {
  if (lastTapTarget !== e.target && (!lastTapCurrent || !e.target || !lastTapCurrent.contains(e.target))) {
    lastTapElement?.(false)
    lastTapElement = null
    lastHoverElement?.(false)
    lastHoverElement = null
    lastTapCurrent = null
    lastTapTarget = null
  }
})

document.addEventListener('selectionchange', () => {
  const activeEl = document.activeElement
  const isTextInput = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable)
  if (!isTextInput && (window.getSelection()?.toString()?.trim() === '')) window.getSelection()?.removeAllRanges()
})
// handles text selection/deselection
if (!SUPPORTS.isAndroid) {
  ELECTRON?.onSelectContextText?.(() => {
    if (!contextSelectionRegion?.isConnected) return
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.selectAllChildren(contextSelectionRegion)
  })
  document.addEventListener('contextmenu', (e) => {
    if (!ELECTRON?.showTextContextMenu || !e.target?.closest) return
    const textField = e.target.closest(`input:not(:is([type='button'], [type='submit'], [type='reset'], [type='checkbox'], [type='radio'], [type='range'], [type='color'], [type='file'], [type='image'])), textarea, [contenteditable]:not([contenteditable='false'])`)
    const selectionRegion = textField || e.target.closest('.select-text')
    if (!selectionRegion) return
    if (!textField) {
      const excludedTarget = e.target.closest(`a[href], button, input, label, select, option, summary, [role='button'], [role='menuitem'], [draggable='true'], [controls], .pointer, .grab, .touch-none, img, svg`)
      if (excludedTarget && selectionRegion.contains(excludedTarget) && excludedTarget !== selectionRegion) return
    }

    let hasSelection
    if (textField instanceof HTMLInputElement || textField instanceof HTMLTextAreaElement) {
      hasSelection = textField.selectionStart !== null && textField.selectionEnd > textField.selectionStart
    } else {
      const selection = window.getSelection()
      hasSelection = Boolean(selection?.toString().trim() && Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index)).some(range => range.intersectsNode(e.target)))
    }

    const editable = textField && !textField.matches(`:disabled, [readonly], [contenteditable='false']`)
    contextSelectionRegion = textField ? null : selectionRegion

    e.preventDefault()
    e.stopPropagation()
    ELECTRON.showTextContextMenu({
      editable: Boolean(editable),
      textField: Boolean(textField),
      hasSelection,
      canUndo: Boolean(editable && document.queryCommandEnabled('undo')),
      canRedo: Boolean(editable && document.queryCommandEnabled('redo'))
    })
  }, true)
}

if (SUPPORTS.isAndroid) {
  // On phones, keep the edge-to-edge status bar visible during normal browsing (only hidden in fullscreen player).
  if (!SUPPORTS.isPhone) document.addEventListener('touchstart', ANDROID.hideStatusBar, { passive: true })
} else {
  // don't focus what we can't even tab to, fixes function keys being used to focus.
  document.addEventListener('focusin', (e) => {
    const role = e.target.getAttribute('role')
    if (e.target.getAttribute('tabindex') === '-1' && !e.target.draggable && role !== 'tab' && role !== 'dialog') e.target.blur()
  }, true)
}

/** Enter (a remote's OK) on a control inside a clickable row is that control's: the row took it, and the control's own press was cancelled. */
const pressedInside = (node, e) => innerControl(node, e.target)

/** Tags the browser itself presses on Enter, and a button on Space. */
const NATIVE_TAGS = ['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA']

/**
 * A key held down repeats: one press is one click, or a question ("You're at Episode 3") was answered by the press that asked it. A
 * control that goes on while it is held (the player's Rewind and Forward) says so with `data-repeat-held`.
 * @param {HTMLElement} node @param {KeyboardEvent} e @returns {boolean} whether this was a repeat, now dropped
 */
function dropHeld (node, e) {
  if (!e.repeat || node.hasAttribute('data-repeat-held')) return false
  e.preventDefault()
  e.stopPropagation()
  return true
}

/**
 * Space presses what only looks like a button (the browser does it for a real one). Not in the player, where Space is Play / Pause
 * whatever was clicked last. The element's own Space handler, where it has one, does not run as well. Nor from a controller: its Play / Pause
 * is Space while the player is open, and under a window it started the episode the focus was on.
 * @param {HTMLElement} node @param {KeyboardEvent} e
 */
function spacePresses (node, e) {
  if (e.key !== ' ' || e.ctrlKey || e.altKey || e.metaKey || isGamepadPress(e) || pressedInside(node, e)) return false
  if (NATIVE_TAGS.includes(String(node.tagName || '').toUpperCase()) || node.closest?.('.player')) return false
  e.preventDefault()
  e.stopImmediatePropagation()
  return !e.repeat
}

/** @typedef {{element: Element, x: number, y: number, inViewport: boolean}} ElementPosition  */

/**
 * Adds click event listener to the specified node.
 * @param {HTMLElement} node - The node to attach the click event listener to.
 * @param {Function} [cb=noop] - The callback function to be executed on click.
 */
export function click(node, cb = noop) {
  if (!node.hasAttribute('tabindex')) node.tabIndex = 0
  node.role = 'button'
  node.addEventListener('click', e => {
    e.stopPropagation()
    navigator.vibrate(15)
    cb(e)
  })
  node.addEventListener('pointerup', e => {
    e.stopPropagation()
  })
  node.addEventListener('pointerleave', e => {
    e.stopPropagation()
  })
  if (!SUPPORTS.isAndroid || SUPPORTS.isTV) {
    node.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        if (pressedInside(node, e)) return
        if (dropHeld(node, e)) return
        // Native interactive tags already synthesize click on Enter; avoid double-firing on TV remotes.
        if (SUPPORTS.isTV && NATIVE_TAGS.includes(String(node.tagName || '').toUpperCase())) return
        e.preventDefault()
        e.stopPropagation()
        cb(e)
      } else if (spacePresses(node, e)) cb(e)
    })
  }
}

/**
 * Adds blur (focus lost) event listener to the specified node.
 * @param {HTMLElement} node - The node to attach the blur event listener to.
 * @param {Function} [onBlur=noop] - The callback function to be executed on blur.
 */
export function blurExit(node, onBlur = noop) {
  if (SUPPORTS.isAndroid) {
    if (!node.hasAttribute('tabindex')) node.tabIndex = 0
    node.role = 'button'
    node.addEventListener('blur', e => onBlur())
  }
}

/**
 * Adds hover event listener to the specified node.
 * @param {HTMLElement} node - The node to attach the click event listener to.
 * @param {Function} [hoverUpdate=noop] - The callback function to be executed on hover.
 */
export function hoverExit(node, hoverUpdate = noop) {
  if (!node.hasAttribute('tabindex')) node.tabIndex = 0
  node.role = 'button'
  node.addEventListener('pointerleave', e => {
    hoverUpdate()
  })
}

/**
 * Adds focus event listeners to the specified node.
 * @param {HTMLElement} node - The node to attach the event listeners to.
 * @param {Function} [focusUpdate=noop] - The callback function to be executed on focus.
 */
export function focus(node, focusUpdate = noop) {
  if (!node.hasAttribute('tabindex')) node.tabIndex = 0
  node.role = 'button'
  let focusTimeout
  let blurTimeout
  function clearTimeouts() {
    clearTimeout(focusTimeout)
    clearTimeout(blurTimeout)
  }
  function handleOutsideClick(e) {
    const focused = e.target
    if (node && focused?.offsetParent != null && !node.contains(focused)) {
      clearTimeouts()
      focusUpdate(false)
      lastTapElement = null
      lastTapCurrent = null
      document.removeEventListener('pointerup', handleOutsideClick)
    }
  }
  node.addEventListener('pointerleave', clearTimeouts)
  node.addEventListener('focus', () => {
    clearTimeouts()
    document.addEventListener('pointerup', handleOutsideClick)
    focusTimeout = setTimeout(() => focusUpdate(true), 800)
    focusTimeout.unref?.()
  })
  node.addEventListener('focusout', () => {
    clearTimeouts()
    blurTimeout = setTimeout(() => {
      const focused = document.activeElement
      if (node && focused?.offsetParent != null && !node.contains(focused)) {
        focusUpdate(false)
        lastTapElement = null
        lastTapCurrent = null
        document.removeEventListener('pointerup', handleOutsideClick)
      }
    })
    blurTimeout.unref?.()
  })
  return {
    destroy () {
      clearTimeouts()
      document.removeEventListener('pointerup', handleOutsideClick)
    }
  }
}

/**
 * Adds hover event listeners to the specified node.
 * @param {HTMLElement} node - The node to attach the event listeners to.
 * @param {Function} [hoverUpdate=noop] - The callback function to be executed on hover.
 */
export function hover(node, hoverUpdate = noop) {
  let pointerType = 'touch'
  if (!node.hasAttribute('tabindex')) node.tabIndex = 0
  node.role = 'button'
  node.addEventListener('pointerenter', e => {
    if (e.pointerType !== 'touch') {
      if (!node.contains(e.target)) {
        lastHoverElement?.(false)
        lastTapElement?.(false)
      }
      hoverUpdate(true)
      lastHoverElement = hoverUpdate
      lastTapCurrent = e.currentTarget
      pointerType = e.pointerType
    }
  })
  node.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !pressedInside(node, e) && !dropHeld(node, e)) {
      e.preventDefault()
      e.stopPropagation()
      lastTapElement?.(false)
      if (lastTapElement === hoverUpdate) {
        lastTapElement = null
      } else {
        hoverUpdate(true, true)
        if (!SUPPORTS.isAndroid) lastTapElement = hoverUpdate
      }
    }
  })
  node.addEventListener('pointerleave', e => {
    lastHoverElement = hoverUpdate
    if (e.pointerType === 'mouse') hoverUpdate(false)
  })
  node.addEventListener('pointerup', e => {
    if (e.pointerType === 'touch' && (!lastTapCurrent || !lastTapCurrent.contains(e.target))) {
      e.stopPropagation()
      lastHoverElement?.(false)
      lastTapElement?.(false)
      if (lastTapElement === hoverUpdate) {
        hoverUpdate(false, true)
        lastTapElement = null
        lastTapCurrent = null
      } else {
        hoverUpdate(true, true)
        lastTapElement = hoverUpdate
        lastTapCurrent = e.currentTarget
      }
    }
  })
}

/**
 * Adds hover and click event listeners to the specified node.
 * @param {HTMLElement} node - The node to attach the event listeners to.
 * @param {Function} [cb=noop] - The callback function to be executed on click.
 * @param {Function} [hoverUpdate=noop] - The callback function to be executed on hover.
 * @param {Function} [rcb=noop] - The callback function to be executed on right-click (alt click).
 */
export function hoverClick(node, [cb = noop, hoverUpdate = noop, rcb = noop]) {
  let pointerType = 'touch'
  if (!node.hasAttribute('tabindex')) node.tabIndex = 0
  node.role = 'button'
  function handleOutsideClick(e) {
    const focused = e.target
    if (node && focused?.offsetParent != null && !node.contains(focused)) {
      hoverUpdate(false)
      lastTapElement = null
      lastHoverElement = null
      document.removeEventListener('pointerup', handleOutsideClick)
    }
  }
  node.addEventListener('pointerenter', e => {
    if (e.pointerType !== 'touch') {
      if (!node.contains(e.target)) {
        lastHoverElement?.(false)
        lastTapElement?.(false)
      }
      hoverUpdate(true)
      document.addEventListener('pointerup', handleOutsideClick)
      lastHoverElement = hoverUpdate
      lastTapCurrent = e.currentTarget
      pointerType = e.pointerType
    }
  })
  node.addEventListener('click', e => {
    e.stopPropagation()
    if (pointerType === 'mouse') return cb(e)
    lastTapElement?.(false)
    if (lastTapElement === hoverUpdate) {
      lastTapElement = null
      navigator.vibrate(15)
      hoverUpdate(false)
      document.removeEventListener('pointerup', handleOutsideClick)
      cb(e)
    } else {
      hoverUpdate(true, true)
      document.addEventListener('pointerup', handleOutsideClick)
      lastTapElement = hoverUpdate
      lastTapTarget = e.target
    }
  })
  node.addEventListener('contextmenu', e => {
    e.preventDefault()
    rcb(e)
  })
  node.addEventListener('keydown', e => {
    if ((e.key === 'Enter' && !pressedInside(node, e) && !dropHeld(node, e)) || spacePresses(node, e)) {
      e.preventDefault()
      e.stopPropagation()
      lastTapElement?.(false)
      if (lastTapElement === hoverUpdate) {
        lastTapElement = null
        cb(e)
      } else {
        hoverUpdate(true, true)
        document.addEventListener('pointerup', handleOutsideClick)
        if (!SUPPORTS.isAndroid) lastTapElement = hoverUpdate
      }
    }
  })
  node.addEventListener('pointerup', e => {
    if (e.pointerType === 'mouse') {
      e.stopPropagation()
      setTimeout(() => {
        hoverUpdate(false)
        document.removeEventListener('pointerup', handleOutsideClick)
      })
    }
  })
  node.addEventListener('pointerleave', e => {
    lastHoverElement = hoverUpdate
    if (e.pointerType === 'mouse') {
      hoverUpdate(false)
      document.removeEventListener('pointerup', handleOutsideClick)
    }
  })
  return {
    destroy () {
      document.removeEventListener('pointerup', handleOutsideClick)
    }
  }
}

/**
 * Adds drag event listener to the specified node.
 * @param {HTMLElement} node - The node to attach the drag event listener to.
 * @param {Function} [dp=noop] - The callback function to be executed on drag.
 */
export function drag(node, dp = noop) {
  let startX = 0
  let endX = 0
  let isDragging = false
  let hasMoved = false
  node.role = 'presentation'
  node.addEventListener('touchstart', e => {
    startX = e.touches[0].clientX
    hasMoved = false
  }, { passive: true })
  node.addEventListener('touchmove', e => {
    endX = e.touches[0].clientX
    if (Math.abs(endX - startX) > 50) hasMoved = true
  }, { passive: true })
  node.addEventListener('touchend', () => {
    if (hasMoved) dp(endX - startX)
  })
  node.addEventListener('mousedown', e => {
    isDragging = true
    startX = e.clientX
    hasMoved = false
  })
  node.addEventListener('mousemove', e => {
    if (!isDragging) return
    endX = e.clientX
    if (Math.abs(endX - startX) > 50) hasMoved = true
  })
  node.addEventListener('mouseup', () => {
    if (isDragging && hasMoved) dp(endX - startX)
    isDragging = false
  })
}

/**
 * Handles smooth scrolling an element via drag scroll.
 * @param {HTMLElement} node - The node to attach the drag scroll event listener to.
 */
export function dragScroll(node) {
  let dragging = false
  let activePointer = null
  let threshold = 50
  let dragged = false
  let draggedX = 0
  let draggedY = 0
  let startX = 0
  let startY = 0
  let suppressClick = false
  const controller = new AbortController()
  const opts = { signal: controller.signal }
  const cleanupDrag = () => {
    if (dragging && activePointer != null) {
      node.style.removeProperty('cursor')
      try { node.releasePointerCapture(activePointer) } catch {}
    }
    dragging = false
    activePointer = null
  }
  node.addEventListener('pointerleave', cleanupDrag, opts)
  node.addEventListener('pointercancel', cleanupDrag, opts)
  node.addEventListener('lostpointercapture', cleanupDrag, opts)
  node.addEventListener('dragstart', (e) => {
    if (dragging) e.preventDefault()
  }, opts)
  node.addEventListener('click', (e) => {
    if (suppressClick) {
      e.preventDefault()
      e.stopPropagation()
    }
    dragging = false
  }, opts)
  node.addEventListener('mouseleave', cleanupDrag, opts)
  node.addEventListener('pointerdown', e => activePointer = e.pointerId, opts)
  node.addEventListener('mouseup', cleanupDrag, opts)
  node.addEventListener('pointerup', (e) => {
    if (dragging && dragged) {
      suppressClick = true
      e.stopPropagation()
      setTimeout(() => suppressClick = false).unref?.()
    }
    cleanupDrag()
  }, opts)
  node.addEventListener('mousedown', e => {
    if (e.button !== 0) return
    const target = e.target
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable) return
    if (target instanceof Element && target.closest('[role="dialog"], [role="menu"]')) return
    dragged = false
    dragging = true
    draggedX = 0
    draggedY = 0
    startX = e.clientX
    startY = e.clientY
  }, opts)
  node.addEventListener('mousemove', e => {
    if (!dragging) return true
    if ((e.buttons & 1) === 0 || isMouseLeave(node, e.clientX, e.clientY)) {
      cleanupDrag()
      return true
    }
    draggedX += Math.abs(e.clientX - startX)
    draggedY += Math.abs(e.clientY - startY)
    node.scrollBy(startX - e.clientX, startY - e.clientY)
    startX = e.clientX
    startY = e.clientY
    node.style.cursor = 'grabbing'
    if (draggedX > threshold || draggedY > threshold) {
      dragged = true
      if (activePointer != null) {
        try { node.setPointerCapture(activePointer) } catch {}
      }
    }
  }, opts)
  function isMouseLeave(node, x, y) {
    const rect = node.getBoundingClientRect()
    return x < rect.left || x > rect.right || y < rect.top || y > rect.bottom
  }
  return { destroy: () => { cleanupDrag(); controller.abort() } }
}

/**
 * A text of several lines being edited on a TV: an arrow that moved nothing in it (the caret was at the end that way) goes on to
 * the next control, or the remote could not leave the field.
 * @param {HTMLTextAreaElement} field @param {string} key
 */
function leaveWhenStill (field, key) {
  const { selectionStart, selectionEnd } = field
  setTimeout(() => {
    if (document.activeElement !== field || field.selectionStart !== selectionStart || field.selectionEnd !== selectionEnd) return
    lastInteractionMethod = 'dpad'
    moveFocus(DirectionKeyMap[key])
  })
}

const DirectionKeyMap = { ArrowDown: 'down', ArrowUp: 'up', ArrowLeft: 'left', ArrowRight: 'right' }

/**
 * Open the context menu for the currently focused TV/keyboard element (called by native Android TV Hold-OK / Menu key
 * in MainActivity.java, and by the ContextMenu key on keyboards/remotes).
 */
export function openFocusedContextMenu () {
  const active = document.activeElement
  if (!active || active === document.body) return false
  const owner = active.closest?.(MENU_OWNER)
  if (!owner) return false
  const rect = owner.getBoundingClientRect()
  const cx = Math.round(rect.left + rect.width * 0.5)
  const cy = Math.round(rect.top + Math.min(rect.height * 0.5, 80))
  return raiseMenu(owner, cx, cy)
}

if (typeof window !== 'undefined') {
  window.__shiroOpenContextMenu = openFocusedContextMenu
}

// hacky, but make sure keybinds system loads first so it can prevent this from running
queueMicrotask(() => {
  document.addEventListener('keydown', e => {
    if (e.key === 'ContextMenu') {
      if (openFocusedContextMenu()) {
        e.preventDefault()
        e.stopPropagation()
      }
      return
    }
    const spatialVisual = document.documentElement?.classList?.contains('tv') || document.documentElement?.classList?.contains('gamepad-nav')
    if (e.key === 'Enter' && !e.repeat && spatialVisual) {
      const pressedEl = document.activeElement
      if (pressedEl instanceof HTMLElement && !pressedEl.matches('input, textarea, select')) {
        pressedEl.classList.add('tv-pressed')
        setTimeout(() => pressedEl.classList.remove('tv-pressed'), 110)
      }
    }
    if (!DirectionKeyMap[e.key]) {
      lastInteractionMethod = 'keyboard'
      return
    }
    const activeEl = document.activeElement
    // With a keyboard, arrow keys move the caret inside text or change a chosen option, while single-line text and
    // number inputs release Up/Down and boundary Left/Right (11.40). A TV remote has only its arrows, so on Android
    // they always move focus: otherwise it could never leave a field. On webOS a field being edited keeps them while they move the
    // caret (Android's keyboard on the screen takes them itself there). A slider (Settings' Scale) keeps Left and Right there too, so
    // the remote changes it; Up and Down still leave it (review of 3 Dec).
    const isRangeArrows = activeEl?.tagName === 'INPUT' && activeEl.type === 'range' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
    const keeps = SUPPORTS.isTV && !isRangeArrows ? keepsRemoteArrowKey(activeEl, e.key) : keepsArrowKey(activeEl, e.key)
    if ((isRangeArrows || !SUPPORTS.isAndroid) && keeps) {
      lastInteractionMethod = 'keyboard'
      if (SUPPORTS.isTV && activeEl.tagName === 'TEXTAREA') leaveWhenStill(activeEl, e.key)
      return
    }
    const move = () => {
      e.preventDefault()
      setDpadRepeat(e.repeat)
      lastInteractionMethod = 'dpad'
      moveFocus(DirectionKeyMap[e.key])
    }
    // The player's shortcuts answer a made key press only after it has gone round: a controller's arrow that seeks must not move the focus too.
    if (isGamepadPress(e)) setTimeout(() => { if (!e.defaultPrevented) move() })
    else move()
  })
})
