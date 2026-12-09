/**
 * Standard Gamepad / Controller Navigation for Desktop & Android TV.
 * Polls `navigator.getGamepads()` ONLY while at least one gamepad is connected
 * (zero idle CPU overhead when no controller is attached), translating stick/D-pad
 * and face/shoulder buttons into standard keyboard events consumed by Shiru's
 * spatial D-pad navigator and libmpv player hotkeys.
 */

const AXIS_DEADZONE = 0.55
const REPEAT_INITIAL_MS = 320
const REPEAT_RATE_MS = 115
const STALE_GAMEPAD_MS = 650

const REMOTE_ID_RE = /\b(remote|rc|ir\b|consumer\s*control|tv\s*keypad|hdmi[\s_-]*cec|virtual[\s_-]*search)\b/i

function isAndroidRuntime () {
  if (typeof document !== 'undefined' && (document.documentElement?.classList?.contains('tv') || document.documentElement?.classList?.contains('phone'))) {
    return true
  }
  return typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent || '')
}

/**
 * Filter out Android TV remotes that advertise SOURCE_JOYSTICK (e.g. Xiaomi RC Consumer Control)
 * so WebView's gamepad subsystem never hijacks or loops D-pad presses after IME focus transitions.
 * @param {Gamepad | null | undefined} gp
 */
export function isNavigableGamepad (gp) {
  if (!gp || !gp.connected) return false
  const id = String(gp.id || '')
  if (REMOTE_ID_RE.test(id)) return false
  if (isAndroidRuntime() && gp.mapping !== 'standard') return false
  return true
}

function isEditableTarget (el) {
  if (!el || typeof el !== 'object') return false
  if (el.isContentEditable) return true
  const tag = String(el.tagName || '').toUpperCase()
  if (tag === 'TEXTAREA') return !el.readOnly && !el.disabled
  if (tag === 'INPUT') {
    const type = String(el.type || 'text').toLowerCase()
    if (['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'file', 'color'].includes(type)) return false
    return !el.readOnly && !el.disabled
  }
  return false
}

/**
 * Pure button/axis state interpreter exported for deterministic unit testing.
 * @param {{ buttons?: Array<{ pressed?: boolean, value?: number }>, axes?: number[] } | null} gp
 * @param {{ inPlayer?: boolean }} [ctx]
 * @returns {string[]} logical action keys currently pressed
 */
export function readGamepadPressedKeys (gp, { inPlayer = false } = {}) {
  if (!gp) return []
  const pressed = []
  const b = Array.isArray(gp.buttons) ? gp.buttons : []
  const axes = Array.isArray(gp.axes) ? gp.axes : []
  const isDown = (idx) => Boolean(b[idx]?.pressed || (Number(b[idx]?.value) || 0) > 0.5)

  const axX = Number(axes[0]) || 0
  const axY = Number(axes[1]) || 0

  if (isDown(12) || axY < -AXIS_DEADZONE) pressed.push('ArrowUp')
  else if (isDown(13) || axY > AXIS_DEADZONE) pressed.push('ArrowDown')

  if (isDown(14) || axX < -AXIS_DEADZONE) pressed.push('ArrowLeft')
  else if (isDown(15) || axX > AXIS_DEADZONE) pressed.push('ArrowRight')

  if (isDown(0)) pressed.push('Enter') // A / Cross
  if (isDown(1)) pressed.push('Escape') // B / Circle
  if (isDown(2)) pressed.push(inPlayer ? 'Space' : 'Enter') // X / Square
  if (isDown(3) && inPlayer) pressed.push('KeyQ') // Y / Triangle -> Quick Actions in player
  if (isDown(4) && inPlayer) pressed.push('PageUp') // LB -> Previous Chapter in player
  if (isDown(5) && inPlayer) pressed.push('PageDown') // RB -> Next Chapter in player
  if (isDown(6) && inPlayer) pressed.push('ArrowDown') // LT -> Volume Down
  if (isDown(7) && inPlayer) pressed.push('ArrowUp') // RT -> Volume Up
  if (isDown(8) && inPlayer) pressed.push('KeyE') // Back/Select -> Episodes Drawer
  if (isDown(9) && inPlayer) pressed.push('Space') // Start -> Play/Pause

  return [...new Set(pressed)]
}

function dispatchSyntheticKey (keyCode, type = 'keydown') {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const keyMap = {
    ArrowUp: { key: 'ArrowUp', code: 'ArrowUp' },
    ArrowDown: { key: 'ArrowDown', code: 'ArrowDown' },
    ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft' },
    ArrowRight: { key: 'ArrowRight', code: 'ArrowRight' },
    Enter: { key: 'Enter', code: 'Enter' },
    Escape: { key: 'Escape', code: 'Escape' },
    Space: { key: ' ', code: 'Space' },
    KeyQ: { key: 'q', code: 'KeyQ' },
    KeyE: { key: 'e', code: 'KeyE' },
    PageUp: { key: 'PageUp', code: 'PageUp' },
    PageDown: { key: 'PageDown', code: 'PageDown' }
  }
  const spec = keyMap[keyCode]
  if (!spec) return
  const target = document.activeElement && document.activeElement !== document.body
    ? document.activeElement
    : document.body || window

  const ev = new KeyboardEvent(type, {
    key: spec.key,
    code: spec.code,
    bubbles: true,
    cancelable: true
  })
  target.dispatchEvent(ev)

  // If Enter wasn't consumed by a keydown handler on a focused button/link, trigger click cleanly.
  if (type === 'keydown' && keyCode === 'Enter' && !ev.defaultPrevented && document.activeElement instanceof HTMLElement) {
    const tag = document.activeElement.tagName
    if (tag === 'BUTTON' || tag === 'A' || document.activeElement.getAttribute('role') === 'button') {
      document.activeElement.click()
    }
  }
}

/**
 * Start gamepad polling lifecycle. Returns a cleanup function.
 * @param {{ isInPlayer?: () => boolean }} [opts]
 */
export function initGamepadNavigation ({ isInPlayer = () => false } = {}) {
  if (typeof window === 'undefined' || typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
    return () => {}
  }

  let rafId = 0
  let running = false
  /** @type {Map<string, number>} next fire timestamp for held keys */
  const heldUntil = new Map()
  /** @type {Map<number, { ts: number, seenAt: number }>} */
  const padClock = new Map()
  const repeatable = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])

  function clearHeld () {
    for (const k of [...heldUntil.keys()]) {
      heldUntil.delete(k)
      dispatchSyntheticKey(k, 'keyup')
    }
    padClock.clear()
  }

  function hasConnectedGamepad () {
    try {
      const pads = navigator.getGamepads()
      for (let i = 0; i < pads.length; i += 1) {
        if (isNavigableGamepad(pads[i])) return true
      }
    } catch {}
    return false
  }

  function tick () {
    if (!running) return
    if (document.hidden || document.documentElement?.classList?.contains('ime-open')) {
      if (heldUntil.size) clearHeld()
      rafId = requestAnimationFrame(tick)
      return
    }
    if (!hasConnectedGamepad()) {
      running = false
      clearHeld()
      rafId = 0
      return
    }
    const now = performance.now()
    const inPlayer = Boolean(isInPlayer())
    const activeNow = new Set()
    const onAndroid = isAndroidRuntime()
    try {
      const pads = navigator.getGamepads()
      for (let i = 0; i < pads.length; i += 1) {
        const gp = pads[i]
        if (!isNavigableGamepad(gp)) continue
        const keys = readGamepadPressedKeys(gp, { inPlayer })
        if (!keys.length) {
          padClock.delete(i)
          continue
        }
        // On Android, a dropped button-up leaves the gamepad timestamp frozen forever; stop repeating if stale.
        const ts = Number(gp.timestamp) || 0
        const prev = padClock.get(i)
        if (!prev || prev.ts !== ts) {
          padClock.set(i, { ts, seenAt: now })
        } else if (onAndroid && now - prev.seenAt > STALE_GAMEPAD_MS) {
          continue
        }
        for (const k of keys) activeNow.add(k)
      }
    } catch {}

    // Never auto-repeat synthetic navigation keys into an actively editing text field.
    if (isEditableTarget(document.activeElement)) {
      if (heldUntil.size) clearHeld()
      rafId = requestAnimationFrame(tick)
      return
    }

    for (const k of [...heldUntil.keys()]) {
      if (!activeNow.has(k)) {
        heldUntil.delete(k)
        dispatchSyntheticKey(k, 'keyup')
      }
    }
    for (const k of activeNow) {
      if (!heldUntil.has(k)) {
        dispatchSyntheticKey(k, 'keydown')
        heldUntil.set(k, repeatable.has(k) ? now + REPEAT_INITIAL_MS : Infinity)
      } else if (repeatable.has(k) && now >= (heldUntil.get(k) || Infinity)) {
        dispatchSyntheticKey(k, 'keydown')
        heldUntil.set(k, now + REPEAT_RATE_MS)
      }
    }

    rafId = requestAnimationFrame(tick)
  }

  function startLoop () {
    if (running || !hasConnectedGamepad()) return
    running = true
    rafId = requestAnimationFrame(tick)
  }

  const onConnect = () => startLoop()
  const onDisconnect = () => {
    if (!hasConnectedGamepad() && running) {
      running = false
      cancelAnimationFrame(rafId)
      rafId = 0
      clearHeld()
    }
  }
  const onBlurOrHide = () => {
    if (heldUntil.size) clearHeld()
  }
  const onFocusIn = (e) => {
    if (heldUntil.size && isEditableTarget(e?.target)) clearHeld()
  }

  window.addEventListener('gamepadconnected', onConnect)
  window.addEventListener('gamepaddisconnected', onDisconnect)
  window.addEventListener('blur', onBlurOrHide)
  document.addEventListener('visibilitychange', onBlurOrHide)
  document.addEventListener('focusin', onFocusIn, true)
  // On Android TV, calling navigator.getGamepads() eagerly enables Chromium's joystick capture for
  // remotes advertising SOURCE_JOYSTICK; wait for an actual gamepadconnected event on Android.
  if (!isAndroidRuntime() && hasConnectedGamepad()) startLoop()

  return () => {
    running = false
    if (rafId) cancelAnimationFrame(rafId)
    clearHeld()
    window.removeEventListener('gamepadconnected', onConnect)
    window.removeEventListener('gamepaddisconnected', onDisconnect)
    window.removeEventListener('blur', onBlurOrHide)
    document.removeEventListener('visibilitychange', onBlurOrHide)
    document.removeEventListener('focusin', onFocusIn, true)
  }
}
