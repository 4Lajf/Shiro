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

const PLAYER_TRANSPORT = {
  [WEBOS_KEYS.PLAY]: 'play',
  [WEBOS_KEYS.PAUSE]: 'pause',
  [WEBOS_KEYS.REWIND]: 'rewind',
  [WEBOS_KEYS.FAST_FORWARD]: 'forward'
}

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
      const handled = triggerBackButton() === true
      const stillAtRootHome =
        !handled &&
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
      // Route LG hardware Play/Pause/Rewind/FastForward through PlayerPage/Html5PlayerAdapter so replay-after-end,
      // Watch Together state, and immerse/sleep timers stay in sync even when a HUD button has focus
      // (an arrow key would move the focus there instead of the video).
      const action = onPlayer && PLAYER_TRANSPORT[code]
      if (action) {
        try {
          window.dispatchEvent(new CustomEvent('shiro-player-transport', { detail: { action, repeat: e.repeat === true } }))
        } catch {}
        return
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
