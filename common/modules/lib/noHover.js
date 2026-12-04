/**
 * Whether this screen has no hover: a touch screen or a TV remote (the same test as css.css's `@media (hover: none), (pointer:
 * coarse)`). Hover text is the desktop way to say more (owner 2026-11-11, on a line under a download: "wouldnt that make it take
 * more space and disturb the UI"); where there is no hover the same words are shown on the screen or on a tap, so nothing is
 * readable on a desktop only (owner 2026-11-10: Android/TV matters).
 */
import { readable } from 'svelte/store'

const QUERY = '(hover: none), (pointer: coarse)'

/** Read now (for code that runs on a tap). */
export function hasNoHover () {
  try {
    // A TV the Android app recognises by its name (capacitor main.js) has no hover even when it reports a pointer.
    return globalThis.document?.documentElement?.classList?.contains('tv') === true || globalThis.matchMedia?.(QUERY)?.matches === true
  } catch {
    return false
  }
}

/** The same as a store, following the device (a tablet that gets a mouse, a window moved to a touch screen). */
export const noHover = readable(hasNoHover(), (set) => {
  let media = null
  try { media = globalThis.matchMedia?.(QUERY) } catch {}
  if (!media?.addEventListener) return () => {}
  const on = () => set(hasNoHover())
  on()
  media.addEventListener('change', on)
  return () => media.removeEventListener('change', on)
})
