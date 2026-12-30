/**
 * LG webOS Magic Remote & IR remote key handler.
 *
 * Maps LG-specific hardware keycodes to Shiro's existing TV navigation & player transport:
 * - 461 (LG Back / XF86Back) -> Shiro `triggerBackButton()` (falls back to `webOSSystem.platformBack()` at root)
 * - 415 (Play), 19 (Pause), 413 (Stop), 412 (Rewind), 417 (FastForward) -> standard media/player keys
 * - `cursorStateChange` -> toggles `:root.webos-pointer` when LG Magic Remote cursor appears/disappears
 */
import { triggerBackButton, page, modal, drawerOpen, quickSettingsOpen, sidePanelClose } from '@/modules/navigation.js'
import { WEBOS_KEYS, mapWebOsKeyCode } from './keyMap.js'

export { WEBOS_KEYS, mapWebOsKeyCode }

function isTextInput (el) {
  if (!el || typeof el.tagName !== 'string') return false
  const tag = el.tagName.toUpperCase()
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true
}

function hasOpenModals () {
  try {
    const val = modal?.value
    return Boolean(val && typeof val === 'object' && Object.keys(val).length > 0)
  } catch {
    return false
  }
}

function dispatchSyntheticKey (key, code, keyCode) {
  try {
    const ev = new KeyboardEvent('keydown', {
      key,
      code,
      keyCode,
      which: keyCode,
      bubbles: true,
      cancelable: true
    })
    ;(document.activeElement || document.body || window).dispatchEvent(ev)
  } catch {}
}

export function installWebOsRemoteKeys () {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}

  const onKeyDown = (e) => {
    const code = Number(e.keyCode || e.which) || 0
    const onPlayer = page?.value === page?.PLAYER
    const mapped = mapWebOsKeyCode(code, { inInput: isTextInput(document.activeElement), onPlayer })
    if (!mapped) return

    e.preventDefault()
    e.stopPropagation()

    if (mapped.action === 'back') {
      const wasAtRootHome =
        page?.value === page?.HOME &&
        !hasOpenModals() &&
        !drawerOpen?.value &&
        !quickSettingsOpen?.value &&
        !sidePanelClose?.value &&
        !document.fullscreenElement
      const prevActive = document.activeElement
      triggerBackButton()
      const stillAtRootHome =
        wasAtRootHome &&
        page?.value === page?.HOME &&
        !hasOpenModals() &&
        document.activeElement === prevActive
      if (stillAtRootHome && typeof window.webOSSystem?.platformBack === 'function') {
        try { window.webOSSystem.platformBack() } catch {}
      }
      return
    }

    if (mapped.action === 'synthetic' && mapped.synthetic) {
      // Handle LG hardware transport keys directly on the active HTML5 <video> so they work even when a HUD button has focus.
      if (onPlayer) {
        const video = document.querySelector('video.shiro-html5-video')
        if (video) {
          if (code === WEBOS_KEYS.PLAY) {
            if (video.paused) video.play().catch(() => {})
            return
          }
          if (code === WEBOS_KEYS.PAUSE) {
            if (!video.paused) video.pause()
            return
          }
        }
      }
      dispatchSyntheticKey(...mapped.synthetic)
    }
  }

  const onCursorState = (e) => {
    const visible = Boolean(e?.detail?.visibility)
    document.documentElement.classList.toggle('webos-pointer', visible)
  }

  const onRelaunch = () => {
    try { window.webOSSystem?.activate?.() } catch {}
  }

  window.addEventListener('keydown', onKeyDown, true)
  document.addEventListener('cursorStateChange', onCursorState)
  document.addEventListener('webOSRelaunch', onRelaunch)

  return () => {
    window.removeEventListener('keydown', onKeyDown, true)
    document.removeEventListener('cursorStateChange', onCursorState)
    document.removeEventListener('webOSRelaunch', onRelaunch)
  }
}
