import { writable } from 'simple-store-svelte'
import { SUPPORTS } from '@/modules/support.js'

/**
 * Shared mobile-viewport breakpoint matching Bootstrap/base.css `d-md-none` / `d-md-block`
 * and `@media (max-width: 768px)` rules across the app.
 */
export const MOBILE_VIEWPORT_MAX_WIDTH = 768

function isTvEnvironment () {
  return SUPPORTS.isTV || (typeof document !== 'undefined' && !!document.documentElement?.classList?.contains('tv'))
}

function matchesMobileViewport () {
  if (typeof window === 'undefined') return false
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia(`(max-width: ${MOBILE_VIEWPORT_MAX_WIDTH}px)`).matches
  }
  return Number(window.innerWidth) > 0 && window.innerWidth <= MOBILE_VIEWPORT_MAX_WIDTH
}

/**
 * True whenever the UI should render the mobile/phone presentation:
 * - Always true on real Android phones and `SHIRU_EMULATE=mobile` (`SUPPORTS.isPhone`).
 * - Always false on Android TV (`SUPPORTS.isTV` / `:root.tv`).
 * - True on Desktop/WebView whenever the viewport enters mobile width (`<= 768px`),
 *   so resizing into a mobile viewport renders the exact same UI as launching on mobile.
 */
export function computePhoneLayout () {
  if (isTvEnvironment()) return false
  if (SUPPORTS.isPhone) return true
  return matchesMobileViewport()
}

export const phoneLayout = writable(computePhoneLayout())

/** Keep `:root.phone` (and `:root.desktop-window` for frameless desktop titlebar clearance) in sync. */
export function syncPhoneRootClass (active = phoneLayout.value) {
  if (typeof document === 'undefined' || !document.documentElement) return
  const root = document.documentElement
  const isTv = isTvEnvironment()
  root.classList.toggle('desktop-window', !SUPPORTS.isAndroid && !isTv)
  if (isTv) {
    root.classList.remove('phone')
    return
  }
  root.classList.toggle('phone', Boolean(active))
}

let initialized = false
export function initPhoneLayoutSync () {
  const next = computePhoneLayout()
  if (phoneLayout.value !== next) phoneLayout.set(next)
  syncPhoneRootClass(next)

  if (initialized || typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
  initialized = true
  if (isTvEnvironment() || SUPPORTS.isPhone) return

  const mq = window.matchMedia(`(max-width: ${MOBILE_VIEWPORT_MAX_WIDTH}px)`)
  const onChange = () => {
    const active = computePhoneLayout()
    if (phoneLayout.value !== active) phoneLayout.set(active)
    syncPhoneRootClass(active)
  }
  if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange)
  else if (typeof mq.addListener === 'function') mq.addListener(onChange)
}

if (typeof document !== 'undefined') {
  initPhoneLayoutSync()
}
