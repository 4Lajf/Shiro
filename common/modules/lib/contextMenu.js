import { tick } from 'svelte'
import { windowControls, windowFocusKeeper } from '@/modules/lib/windowFocus.js'
import { prefersReducedMotion } from '@/modules/motion.js'

/** Keep overlays on document.body — card scale/filter ancestors break position:fixed. */
export function ensureBody (node) {
  if (node && typeof document !== 'undefined' && node.parentNode !== document.body) {
    document.body.appendChild(node)
  }
}

/** Svelte action that portals an overlay element directly under document.body. */
export function portal (node, enabled = true) {
  if (!enabled) return {}
  ensureBody(node)
  return {
    update (nextEnabled = true) { if (nextEnabled) ensureBody(node) },
    destroy () {
      if (node.parentNode) node.parentNode.removeChild(node)
    }
  }
}

/**
 * Clamp a fixed context menu to the viewport with padding, and compensate if a
 * transformed/filtered ancestor skews `getBoundingClientRect` before portaling completes.
 * @param {HTMLElement | null} menuEl
 * @param {HTMLElement | null} menuLayerEl
 * @param {number} clientX
 * @param {number} clientY
 * @param {number} [pad]
 * @returns {{ x: number, y: number } | null}
 */
export function clampMenuPosition (menuEl, menuLayerEl, clientX, clientY, pad = 8) {
  if (!menuEl?.style || typeof window === 'undefined') return null
  const w = menuEl.offsetWidth || 220
  const h = menuEl.offsetHeight || 200
  let padLeft = pad
  let padRight = pad
  let padTop = pad
  let padBottom = pad
  try {
    const rs = getComputedStyle(document.documentElement)
    const inset = (name) => {
      const v = parseFloat(rs.getPropertyValue(name))
      return Number.isFinite(v) && v > 0 ? v : 0
    }
    padLeft = Math.max(pad, inset('--safe-area-left') + 4)
    padRight = Math.max(pad, inset('--safe-area-right') + 4)
    padTop = Math.max(pad, inset('--safe-area-top') + 4)
    padBottom = Math.max(pad, inset('--safe-area-bottom') + 4)
  } catch {}
  let x = Math.min(Math.max(padLeft, clientX), Math.max(padLeft, window.innerWidth - w - padRight))
  let y = Math.min(Math.max(padTop, clientY), Math.max(padTop, window.innerHeight - h - padBottom))

  if (menuLayerEl && typeof document !== 'undefined' && menuLayerEl.parentNode !== document.body) {
    menuEl.style.left = `${x}px`
    menuEl.style.top = `${y}px`
    const rect = menuEl.getBoundingClientRect()
    const dx = x - rect.left
    const dy = y - rect.top
    if (dx || dy) {
      x += dx
      y += dy
    }
  }

  return { x, y }
}

/** True on TV, gamepad mode, or when a keyboard's `:focus-visible` element opened the menu (mouse/touch focus stays put). */
export function openedByKeys () {
  try {
    return document.documentElement.classList.contains('tv') ||
      document.documentElement.classList.contains('gamepad-nav') ||
      matchMedia('(hover: none) and (pointer: none)').matches ||
      !!document.activeElement?.matches(':focus-visible')
  } catch {
    return false
  }
}

/**
 * Shared focus keeper for context menus: moves focus into the menu only when opened via TV/keyboard,
 * and restores focus back to the opener on close.
 * @param {{ frame: () => HTMLElement | null, isOpen: () => boolean, isByKeys: () => boolean }} opts
 */
export function createMenuFocusKeeper ({ frame, isOpen, isByKeys }) {
  return windowFocusKeeper({
    active: () => (document.activeElement === document.body ? null : document.activeElement),
    frame,
    isOpen,
    controls: (el) => (isByKeys() ? windowControls(el) : []),
    later: (fn, ms) => tick().then(() => setTimeout(fn, ms))
  })
}

/** Close-unmount delay matching `.menu-layer` / `.phone-action-layer` CSS transitions (0 ms on TV / reduced motion). */
export function menuCloseDelayMs ({ isPhone = false, isTV = false } = {}) {
  if (prefersReducedMotion() || isTV) return 0
  return isPhone ? 230 : 120
}

/**
 * Shared animated mount/unmount lifecycle for portaled context menus (`ShowContextMenu`, `EpisodeContextMenu`).
 * Keeps the menu mounted during its close transition and avoids layout glitches on TV / reduced motion.
 */
export function createMenuLifecycle ({
  getOpen,
  getEl,
  getLayerEl,
  setRendered,
  setShown,
  getSupports,
  onBeforeOpen,
  onBeforeClose
}) {
  let openRaf = 0
  let closeTimer = null

  function cancelTimers () {
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null }
    if (openRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(openRaf); openRaf = 0 }
  }

  async function syncOpen () {
    cancelTimers()
    onBeforeOpen?.()
    setRendered(true)
    const supports = getSupports?.() || {}
    if (prefersReducedMotion() || supports.isTV || typeof requestAnimationFrame !== 'function') {
      setShown(true)
      return
    }
    await tick()
    if (!getOpen()) return
    ensureBody(getLayerEl?.())
    void getEl?.()?.offsetHeight
    openRaf = requestAnimationFrame(() => {
      openRaf = 0
      if (getOpen()) setShown(true)
    })
  }

  async function syncClose () {
    if (openRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(openRaf); openRaf = 0 }
    if (onBeforeClose) {
      const keepGoing = await onBeforeClose()
      if (keepGoing === false || getOpen()) return
    }
    setShown(false)
    if (closeTimer) clearTimeout(closeTimer)
    const delay = menuCloseDelayMs(getSupports?.() || {})
    if (delay === 0) {
      setRendered(false)
    } else {
      closeTimer = setTimeout(() => {
        closeTimer = null
        if (!getOpen()) setRendered(false)
      }, delay)
    }
  }

  return { syncOpen, syncClose, destroy: cancelTimers }
}
