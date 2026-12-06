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

function dispatchSyntheticKey (keyCode) {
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

  const downEv = new KeyboardEvent('keydown', {
    key: spec.key,
    code: spec.code,
    bubbles: true,
    cancelable: true
  })
  target.dispatchEvent(downEv)

  // If Enter wasn't consumed by a keydown handler on a focused button/link, trigger click cleanly.
  if (keyCode === 'Enter' && !downEv.defaultPrevented && document.activeElement instanceof HTMLElement) {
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
  const repeatable = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])

  function hasConnectedGamepad () {
    try {
      const pads = navigator.getGamepads()
      for (let i = 0; i < pads.length; i += 1) {
        if (pads[i]?.connected) return true
      }
    } catch {}
    return false
  }

  function tick () {
    if (!running) return
    if (!hasConnectedGamepad()) {
      running = false
      heldUntil.clear()
      rafId = 0
      return
    }
    const now = performance.now()
    const inPlayer = Boolean(isInPlayer())
    const activeNow = new Set()
    try {
      const pads = navigator.getGamepads()
      for (let i = 0; i < pads.length; i += 1) {
        const gp = pads[i]
        if (!gp || !gp.connected) continue
        for (const k of readGamepadPressedKeys(gp, { inPlayer })) activeNow.add(k)
      }
    } catch {}

    for (const k of [...heldUntil.keys()]) {
      if (!activeNow.has(k)) heldUntil.delete(k)
    }
    for (const k of activeNow) {
      if (!heldUntil.has(k)) {
        dispatchSyntheticKey(k)
        heldUntil.set(k, repeatable.has(k) ? now + REPEAT_INITIAL_MS : Infinity)
      } else if (repeatable.has(k) && now >= (heldUntil.get(k) || Infinity)) {
        dispatchSyntheticKey(k)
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
      heldUntil.clear()
    }
  }

  window.addEventListener('gamepadconnected', onConnect)
  window.addEventListener('gamepaddisconnected', onDisconnect)
  if (hasConnectedGamepad()) startLoop()

  return () => {
    running = false
    if (rafId) cancelAnimationFrame(rafId)
    heldUntil.clear()
    window.removeEventListener('gamepadconnected', onConnect)
    window.removeEventListener('gamepaddisconnected', onDisconnect)
  }
}
