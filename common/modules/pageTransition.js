import { cubicIn, cubicOut } from 'svelte/easing'
import { prefersReducedMotion } from '@/modules/motion.js'
import { SUPPORTS } from '@/modules/support.js'

/** Soft fade-in for full app page changes (instant on Android TV per R256). */
export function pageFadeIn (node, { delay = 0, duration = 300, easing = cubicOut } = {}) {
  if (prefersReducedMotion() || SUPPORTS.isTV) return { delay: 0, duration: 0, css: () => '' }
  return {
    delay,
    duration,
    easing,
    css: (t) => 'opacity:' + t + ';will-change:opacity;'
  }
}

/** Soft fade-out for full app page changes (instant on Android TV per R256). */
export function pageFadeOut (node, { delay = 0, duration = 200, easing = cubicIn } = {}) {
  if (prefersReducedMotion() || SUPPORTS.isTV) return { delay: 0, duration: 0, css: () => '' }
  return {
    delay,
    duration,
    easing,
    css: (t) => 'opacity:' + t + ';will-change:opacity;'
  }
}
