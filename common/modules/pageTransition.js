import { cubicIn, cubicOut } from 'svelte/easing'

/** Soft fade-in for full app page changes. */
export function pageFadeIn (node, { delay = 0, duration = 300, easing = cubicOut } = {}) {
  return {
    delay,
    duration,
    easing,
    css: (t) => 'opacity:' + t + ';will-change:opacity;'
  }
}

/** Soft fade-out for full app page changes. */
export function pageFadeOut (node, { delay = 0, duration = 200, easing = cubicIn } = {}) {
  return {
    delay,
    duration,
    easing,
    css: (t) => 'opacity:' + t + ';will-change:opacity;'
  }
}
