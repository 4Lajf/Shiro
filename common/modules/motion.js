import { cubicIn, cubicOut } from 'svelte/easing'
import { slide } from 'svelte/transition'
import { SUPPORTS } from '@/modules/support.js'
import { phoneLayout } from '@/modules/layout.js'

/** Returns true when the user or OS requests reduced motion. */
export function prefersReducedMotion () {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

/** Pure-opacity scrim / overlay fade (compositor-only, respects prefers-reduced-motion; disabled on Android TV per R256). */
export function scrimFade (node, { delay = 0, duration = 180, easing = cubicOut } = {}) {
  if (prefersReducedMotion() || SUPPORTS.isTV) return { delay: 0, duration: 0, css: () => '' }
  return {
    delay,
    duration,
    easing,
    css: (t) => `opacity: ${t};`
  }
}

/**
 * Native-feeling bottom sheet slide (GPU transform-only).
 * Pass `fromY` on `out:` when dismissing via drag so the sheet continues smoothly downward
 * from the finger release point instead of snapping back up.
 */
export function sheetSlide (node, { delay = 0, duration = 290, fromY = 0, easing = cubicOut, out = false } = {}) {
  if (prefersReducedMotion() || SUPPORTS.isTV) return { delay: 0, duration: 0, css: () => '' }
  const rect = typeof node?.getBoundingClientRect === 'function' ? node.getBoundingClientRect() : null
  const height = Math.max(120, rect?.height || (typeof window !== 'undefined' ? window.innerHeight * 0.6 : 400))
  const startPx = Math.max(0, Math.min(Number(fromY) || 0, height))
  const effectiveDuration = startPx > 0
    ? Math.max(90, Math.round(duration * (1 - startPx / height)))
    : duration
  const effectiveEasing = out ? cubicIn : easing
  return {
    delay,
    duration: effectiveDuration,
    easing: effectiveEasing,
    css: (t, u) => {
      if (startPx > 0) {
        const y = startPx + (height - startPx) * u
        return `transform: translate3d(0, ${y}px, 0);`
      }
      return `transform: translate3d(0, ${u * 100}%, 0);`
    }
  }
}

/** Side or bottom drawer slide (GPU transform-only; instant on Android TV per R256). */
export function drawerSlide (node, { delay = 0, duration = 260, side = 'right', easing = cubicOut, out = false } = {}) {
  if (prefersReducedMotion() || SUPPORTS.isTV) return { delay: 0, duration: 0, css: () => '' }
  const effectiveEasing = out ? cubicIn : easing
  return {
    delay,
    duration,
    easing: effectiveEasing,
    css: (t, u) => {
      if (side === 'left') return `transform: translate3d(${-u * 100}%, 0, 0);`
      if (side === 'bottom') return `transform: translate3d(0, ${u * 100}%, 0);`
      return `transform: translate3d(${u * 100}%, 0, 0);`
    }
  }
}

/**
 * Clean dialog / modal entrance & exit (compositor-only opacity + subtle scale/lift).
 * When `sheetOnPhone` is true on a phone, slides up/down like a native bottom sheet.
 * Disabled on Android TV per R256.
 */
export function modalPop (node, { delay = 0, duration = 180, y = 10, startScale = 0.96, sheetOnPhone = false, easing = cubicOut, out = false } = {}) {
  if (prefersReducedMotion() || SUPPORTS.isTV) return { delay: 0, duration: 0, css: () => '' }
  if (sheetOnPhone && phoneLayout.value) {
    return sheetSlide(node, { delay, duration: out ? 210 : 290, easing: out ? cubicIn : cubicOut, out })
  }
  const effectiveEasing = out ? cubicIn : easing
  return {
    delay,
    duration,
    easing: effectiveEasing,
    css: (t, u) => `opacity: ${t}; transform: translate3d(0, ${u * y}px, 0) scale(${startScale + (1 - startScale) * t});`
  }
}

/** Crisp popover / dropdown / menu entrance & exit (compositor-only, does not override transform-origin; disabled on Android TV per R256). */
export function popoverPop (node, { delay = 0, duration = 140, y = -4, startScale = 0.97, easing = cubicOut, out = false } = {}) {
  if (prefersReducedMotion() || SUPPORTS.isTV) return { delay: 0, duration: 0, css: () => '' }
  const effectiveEasing = out ? cubicIn : easing
  return {
    delay,
    duration,
    easing: effectiveEasing,
    css: (t, u) => `opacity: ${t}; transform: translate3d(0, ${u * y}px, 0) scale(${startScale + (1 - startScale) * t});`
  }
}

/** Reduced-motion-aware wrapper around Svelte's slide transition for accordions / collapsible sections. */
export function smoothSlide (node, params = {}) {
  if (prefersReducedMotion() || SUPPORTS.isTV) return { delay: 0, duration: 0, css: () => '' }
  return slide(node, { duration: 190, easing: cubicOut, ...params })
}

/** Compositor-only crossfade + subtle vertical shift for in-place panel swaps. Disabled on TV/reduced-motion. */
export function panelSwap (node, { delay = 0, duration = 180, y = 6, easing = cubicOut, out = false } = {}) {
  if (prefersReducedMotion() || SUPPORTS.isTV) return { delay: 0, duration: 0, css: () => '' }
  const effectiveEasing = out ? cubicIn : easing
  return {
    delay,
    duration,
    easing: effectiveEasing,
    css: (t, u) => `${out ? 'pointer-events: none; ' : ''}opacity: ${t.toFixed(3)}; transform: translate3d(0, ${(u * y).toFixed(2)}px, 0);`
  }
}
