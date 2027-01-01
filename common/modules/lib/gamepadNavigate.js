/**
 * Standard Gamepad / Controller Navigation for Desktop, Phone & Android TV.
 * Polls `navigator.getGamepads()` ONLY while at least one gamepad is connected
 * (zero idle CPU overhead when no controller is attached), porting Shiro's exact
 * native Android TV spatial D-pad & remote control schema (D-pad / Left Stick,
 * fast-nav repeat glide, OK / Hold-OK context menu, Back / history fallback,
 * Menu / ContextMenu, Right Stick smooth scroll, and full player controls).
 */

import { focusPageEntry, exitTextFieldEditMode, openWindow } from './dpadNavigate.js'
import { MENU_OWNER } from './heldMenu.js'

const AXIS_DEADZONE = 0.55
const SCROLL_AXIS_DEADZONE = 0.25
import { SUPPORTS } from '../support.js'
import { eventCodeOfAction } from '../player/keybindRegistry.js'

const REPEAT_INITIAL_MS = 320
const REPEAT_RATE_MS = 115
const HOLD_OK_MS = 480
const STALE_GAMEPAD_MS = 650

/** The key presses made here. @type {WeakSet<Event>} */
const gamepadPresses = new WeakSet()
/** Whether a key press came from a controller. @param {Event | null | undefined} event */
export const isGamepadPress = (event) => !!event && gamepadPresses.has(event)

/** In the player a button does its action whatever key the viewer gave that action. */
const PLAYER_ACTIONS = {
  ArrowLeft: 'fast_rewind',
  ArrowRight: 'fast_forward',
  ArrowUp: 'volume_up',
  ArrowDown: 'volume_down',
  VolumeUp: 'volume_up',
  VolumeDown: 'volume_down',
  Space: 'play_arrow',
  PageUp: 'prev_chapter',
  PageDown: 'next_chapter',
  KeyE: 'episode_drawer'
}

const REMOTE_ID_RE = /\b(remote|rc|ir\b|consumer\s*control|tv\s*keypad|hdmi[\s_-]*cec|virtual[\s_-]*search)\b/i
const TV_UA_RE = /Leanback|Android TV|\bAFT[A-Z]|\bTV\b/

function isAndroidRuntime () {
  if (SUPPORTS.isAndroid) return true
  if (typeof document !== 'undefined' && document.documentElement?.classList?.contains('tv')) {
    return true
  }
  return typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent || '')
}

function isTvRuntime () {
  if (SUPPORTS.isTV) return true
  if (typeof document !== 'undefined' && document.documentElement?.classList?.contains('tv')) {
    return true
  }
  return typeof navigator !== 'undefined' && TV_UA_RE.test(navigator.userAgent || '')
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
 * Decode an 8-way DirectInput HAT axis value (commonly axes[9] on raw Bluetooth DualShock 4 on Windows).
 * Neutral is typically > 1.1 (e.g. 3.2857); directions run -1.0 (Up) clockwise in 2/7 steps to +1.0 (Up-Left).
 * @param {number} hat
 * @param {string[]} pressed
 */
function readDirectInputHat (hat, pressed) {
  if (!Number.isFinite(hat) || hat > 1.1 || hat < -1.1) return
  if (hat < -0.85 || hat > 0.85) pressed.push('ArrowUp')
  if (hat > -0.85 && hat < -0.05) pressed.push('ArrowRight')
  if (hat > -0.25 && hat < 0.55) pressed.push('ArrowDown')
  if (hat > 0.35 && hat <= 1.05) pressed.push('ArrowLeft')
}

/**
 * Detect whether a gamepad is a raw DirectInput PlayStation/DualShock controller (Windows Bluetooth without standard mapping).
 * @param {any} gp
 */
function isRawSonyDirectInput (gp) {
  if (!gp || gp.mapping === 'standard') return false
  const id = String(gp.id || '')
  return /(054c|wireless controller|dualshock|dualsense)/i.test(id) && Array.isArray(gp.axes) && gp.axes.length >= 10
}

/**
 * Pure button/axis state interpreter exported for deterministic unit testing.
 * Mirrors Shiro's Android TV remote schema across both menus and player.
 * @param {{ id?: string, mapping?: string, buttons?: Array<{ pressed?: boolean, value?: number }>, axes?: number[] } | null} gp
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
  const rawSony = isRawSonyDirectInput(gp)

  if (rawSony) {
    readDirectInputHat(Number(axes[9]), pressed)
    if (axY < -AXIS_DEADZONE) pressed.push('ArrowUp')
    else if (axY > AXIS_DEADZONE) pressed.push('ArrowDown')
    if (axX < -AXIS_DEADZONE) pressed.push('ArrowLeft')
    else if (axX > AXIS_DEADZONE) pressed.push('ArrowRight')

    // Raw Sony DirectInput face buttons: 1=Cross, 2=Circle, 0=Square, 3=Triangle, 4=L1, 5=R1, 6=L2, 7=R2, 8=Share, 9=Options
    if (isDown(1)) pressed.push('Enter') // Cross
    if (isDown(2)) pressed.push('Escape') // Circle
    if (isDown(0)) pressed.push(inPlayer ? 'Space' : 'ContextMenu') // Square -> Play/Pause in player, Menu outside
    if (isDown(3) && inPlayer) pressed.push('PlayerMenu') // Triangle -> Player Settings in player
    if (isDown(4)) pressed.push(inPlayer ? 'PageUp' : 'GamepadPrevTab') // L1
    if (isDown(5)) pressed.push(inPlayer ? 'PageDown' : 'GamepadNextTab') // R1
    if (isDown(6) && inPlayer) pressed.push('VolumeDown') // L2 -> Volume Down
    if (isDown(7) && inPlayer) pressed.push('VolumeUp') // R2 -> Volume Up
    if (isDown(8) && inPlayer) pressed.push('KeyE') // Share -> Episodes
    if (isDown(9)) pressed.push(inPlayer ? 'Space' : 'ContextMenu') // Options -> Play/Pause in player, Menu outside
    return [...new Set(pressed)]
  }

  if (isDown(12) || axY < -AXIS_DEADZONE) pressed.push('ArrowUp')
  else if (isDown(13) || axY > AXIS_DEADZONE) pressed.push('ArrowDown')

  if (isDown(14) || axX < -AXIS_DEADZONE) pressed.push('ArrowLeft')
  else if (isDown(15) || axX > AXIS_DEADZONE) pressed.push('ArrowRight')

  if (isDown(0)) pressed.push('Enter') // A / Cross (OK; hold 480ms on card = ContextMenu)
  if (isDown(1)) pressed.push('Escape') // B / Circle (Back)
  if (isDown(2)) pressed.push(inPlayer ? 'Space' : 'ContextMenu') // X / Square -> Play/Pause in player, Context Menu outside
  if (isDown(3) && inPlayer) pressed.push('PlayerMenu') // Y / Triangle -> Player Settings in player
  if (isDown(4)) pressed.push(inPlayer ? 'PageUp' : 'GamepadPrevTab') // LB / L1
  if (isDown(5)) pressed.push(inPlayer ? 'PageDown' : 'GamepadNextTab') // RB / R1
  if (isDown(6) && inPlayer) pressed.push('VolumeDown') // LT / L2 -> Volume Down
  if (isDown(7) && inPlayer) pressed.push('VolumeUp') // RT / R2 -> Volume Up
  if (isDown(8) && inPlayer) pressed.push('KeyE') // Back / Select / Share -> Episodes Drawer
  if (isDown(9)) pressed.push(inPlayer ? 'Space' : 'ContextMenu') // Start / Options -> Play/Pause in player, Context Menu outside

  return [...new Set(pressed)]
}

function cycleVisibleTab (dir) {
  if (typeof document === 'undefined') return false
  const scope = openWindow() ?? document
  const tablists = [...scope.querySelectorAll('[role="tablist"]')]
  for (const list of tablists) {
    const btns = [...list.querySelectorAll('[role="tab"], button')].filter((el) => {
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && !el.disabled
    })
    if (btns.length < 2) continue
    let idx = btns.findIndex((b) =>
      b.getAttribute('aria-selected') === 'true' ||
      b.getAttribute('aria-pressed') === 'true' ||
      b.classList.contains('active') ||
      b.classList.contains('is-active')
    )
    if (idx < 0) idx = 0
    const next = btns[(idx + dir + btns.length) % btns.length]
    if (next) {
      next.click()
      try { next.focus({ preventScroll: true }) } catch {}
      return true
    }
  }
  const fallbackGroups = [
    '.status-tabs button',
    '.tab-container [role="tab"], .tab-container .tab-label, .tab-container button'
  ]
  for (const sel of fallbackGroups) {
    const btns = [...scope.querySelectorAll(sel)].filter((el) => {
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && !el.disabled
    })
    if (btns.length < 2) continue
    let idx = btns.findIndex((b) =>
      b.getAttribute('aria-selected') === 'true' ||
      b.getAttribute('aria-pressed') === 'true' ||
      b.classList.contains('active') ||
      b.classList.contains('is-active')
    )
    if (idx < 0) idx = 0
    const next = btns[(idx + dir + btns.length) % btns.length]
    if (next) {
      next.click()
      try { next.focus({ preventScroll: true }) } catch {}
      return true
    }
  }
  return false
}

function findScrollableForRightStick () {
  let el = document.activeElement instanceof HTMLElement ? document.activeElement : null
  while (el && el !== document.body && el !== document.documentElement) {
    const cs = getComputedStyle(el)
    const isHorizontalRow = el.scrollHeight <= el.clientHeight + 64 &&
      ((/auto|scroll/.test(cs.overflowX || '') && el.scrollWidth > el.clientWidth + 1) ||
        el.matches?.('.tv-carousel-row, .seasonal-row, .gallery'))
    if (!isHorizontalRow && (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 20) {
      return el
    }
    el = el.parentElement
  }
  return document.querySelector('.content-wrapper, .router-slot, main') || document.scrollingElement || document.documentElement
}

function dispatchSyntheticKey (keyCode, type = 'keydown', { repeat = false, inPlayer = false, onBack = null } = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  if (type === 'keydown' && (keyCode === 'GamepadPrevTab' || keyCode === 'GamepadNextTab')) {
    cycleVisibleTab(keyCode === 'GamepadNextTab' ? 1 : -1)
    return
  }

  // Inside the player, pressing A/Cross when no HUD button is focused acts as Play/Pause (matching TV remote OK).
  let resolvedKey = keyCode
  if (inPlayer && keyCode === 'Enter') {
    const ae = document.activeElement
    const isInteractiveHud = ae instanceof HTMLElement && ae !== document.body &&
      (ae.tagName === 'BUTTON' || ae.tagName === 'A' || ae.tagName === 'INPUT' || ae.getAttribute('role') === 'button' || ae.getAttribute('role') === 'menuitem' || ae.getAttribute('role') === 'option')
    if (!isInteractiveHud) resolvedKey = 'Space'
  }

  const keyMap = {
    ArrowUp: { key: 'ArrowUp', code: 'ArrowUp' },
    ArrowDown: { key: 'ArrowDown', code: 'ArrowDown' },
    ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft' },
    ArrowRight: { key: 'ArrowRight', code: 'ArrowRight' },
    Enter: { key: 'Enter', code: 'Enter' },
    Escape: { key: 'Escape', code: 'Escape' },
    ContextMenu: { key: 'ContextMenu', code: 'ContextMenu' },
    Space: { key: ' ', code: 'Space' },
    PlayerMenu: { key: 'PlayerMenu', code: 'PlayerMenu' },
    VolumeUp: { key: 'AudioVolumeUp', code: 'AudioVolumeUp' },
    VolumeDown: { key: 'AudioVolumeDown', code: 'AudioVolumeDown' },
    KeyE: { key: 'e', code: 'KeyE' },
    PageUp: { key: 'PageUp', code: 'PageUp' },
    PageDown: { key: 'PageDown', code: 'PageDown' }
  }
  const spec = keyMap[resolvedKey]
  if (!spec) return
  const target = document.activeElement && document.activeElement !== document.body
    ? document.activeElement
    : document.body || window

  const ev = new KeyboardEvent(type, {
    key: spec.key,
    code: (inPlayer && PLAYER_ACTIONS[resolvedKey] && eventCodeOfAction(PLAYER_ACTIONS[resolvedKey])) || spec.code,
    repeat,
    bubbles: true,
    cancelable: true
  })
  gamepadPresses.add(ev)
  target.dispatchEvent(ev)

  // If Enter wasn't consumed by a keydown handler on a focused button/link/checkbox/tab, trigger click cleanly.
  if (type === 'keydown' && resolvedKey === 'Enter' && !ev.defaultPrevented && document.activeElement instanceof HTMLElement) {
    const ae = document.activeElement
    const tag = ae.tagName
    const role = ae.getAttribute('role')
    const isToggleInput = tag === 'INPUT' && (ae.type === 'checkbox' || ae.type === 'radio')
    if (tag === 'BUTTON' || tag === 'A' || isToggleInput || role === 'button' || role === 'tab' || role === 'radio' || role === 'switch' || role === 'menuitem') {
      ae.click()
    }
  }

  // Synthetic keyboard events do not natively step <input type="range">; step smoothly on Left/Right for Settings sliders.
  if (type === 'keydown' && (resolvedKey === 'ArrowLeft' || resolvedKey === 'ArrowRight') && !ev.defaultPrevented && document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'range' && !document.activeElement.disabled) {
    const slider = document.activeElement
    const min = Number.isFinite(Number(slider.min)) && slider.min !== '' ? Number(slider.min) : 0
    const max = Number.isFinite(Number(slider.max)) && slider.max !== '' ? Number(slider.max) : 100
    const rawStep = slider.step && slider.step !== 'any' ? Number(slider.step) : NaN
    const step = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : (max - min) / 20
    const cur = Number(slider.value)
    const next = Math.min(max, Math.max(min, (Number.isFinite(cur) ? cur : min) + (resolvedKey === 'ArrowRight' ? step : -step)))
    if (next !== cur) {
      slider.value = String(next)
      slider.dispatchEvent(new Event('input', { bubbles: true }))
      slider.dispatchEvent(new Event('change', { bubbles: true }))
    }
  }

  // Native TV Back behavior: if Escape wasn't consumed by a modal/menu/popover or the player, run Shiro's Back handler.
  if (type === 'keydown' && resolvedKey === 'Escape' && !ev.defaultPrevented) {
    if (typeof onBack === 'function') onBack()
    else if (window.history.length > 1) window.history.back()
  }
}

/**
 * Start gamepad polling lifecycle. Returns a cleanup function.
 * @param {{ isInPlayer?: () => boolean, onBack?: () => void, onPrevRoute?: () => void }} [opts]
 */
export function initGamepadNavigation ({ isInPlayer = () => false, onBack = null } = {}) {
  if (typeof window === 'undefined' || typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
    return () => {}
  }
  // On Android TV, even registering a passive `gamepadconnected` listener triggers Blink's
  // NavigatorGamepad::DidAddEventListener -> GamepadList.setGamepadAPIActive(true), causing
  // Chromium WebView to swallow KEYCODE_DPAD_* from Bluetooth TV remotes that advertise
  // SOURCE_JOYSTICK (e.g. Xiaomi RC Consumer Control) before DOM keydown ever fires.
  if (isTvRuntime()) {
    return () => {}
  }

  let rafId = 0
  let running = false
  let gamepadVisualActive = false
  let lastMouseX = -1
  let lastMouseY = -1
  let okHoldTimer = null
  let okHeldTriggeredMenu = false
  let okPendingTap = false
  /** @type {Map<string, number>} next fire timestamp for held keys */
  const heldUntil = new Map()
  /** @type {Map<number, { ts: number, seenAt: number }>} */
  const padClock = new Map()
  const repeatable = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'VolumeUp', 'VolumeDown'])

  function setGamepadVisualMode (active) {
    if (typeof document === 'undefined') return
    if (document.documentElement?.classList?.contains('tv')) return
    if (gamepadVisualActive === active) return
    gamepadVisualActive = active
    if (active) {
      lastMouseX = -1
      lastMouseY = -1
    }
    document.documentElement?.classList?.toggle('gamepad-nav', active)
  }

  /** Leave gamepad visual mode cleanly on pointer/mouse activity and drop any residual `:focus-visible` ring (R54). */
  function exitGamepadToPointer (e = null) {
    if (!gamepadVisualActive) return
    lastMouseX = -1
    lastMouseY = -1
    setGamepadVisualMode(false)
    const active = document.activeElement
    if (!(active instanceof HTMLElement) || active === document.body || active === document.documentElement) return
    if (isEditableTarget(active) && (!e?.target || active === e.target || active.contains?.(e.target))) return
    try { active.blur() } catch {}
  }

  function clearOkHold () {
    if (okHoldTimer) {
      clearTimeout(okHoldTimer)
      okHoldTimer = null
    }
    okHeldTriggeredMenu = false
    okPendingTap = false
  }

  function dispatchKey (k, type = 'keydown', opts = {}) {
    dispatchSyntheticKey(k, type, { ...opts, onBack })
  }

  function clearHeld () {
    clearOkHold()
    for (const k of [...heldUntil.keys()]) {
      heldUntil.delete(k)
      dispatchKey(k, 'keyup')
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

  function ensureInitialFocus () {
    if (typeof document === 'undefined') return false
    const ae = document.activeElement
    if (!ae || ae === document.body || ae === document.documentElement) {
      return Boolean(focusPageEntry())
    }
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
      setGamepadVisualMode(false)
      rafId = 0
      return
    }
    const now = performance.now()
    const inPlayer = Boolean(isInPlayer())
    const activeNow = new Set()
    const onAndroid = isAndroidRuntime()
    let rightStickY = 0
    try {
      const pads = navigator.getGamepads()
      for (let i = 0; i < pads.length; i += 1) {
        const gp = pads[i]
        if (!isNavigableGamepad(gp)) continue
        const keys = readGamepadPressedKeys(gp, { inPlayer })
        if (!inPlayer && Array.isArray(gp.axes)) {
          const ry = Number(isRawSonyDirectInput(gp) ? gp.axes[5] : gp.axes[3]) || 0
          if (Math.abs(ry) > SCROLL_AXIS_DEADZONE && Math.abs(ry) > Math.abs(rightStickY)) {
            rightStickY = ry
          }
        }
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

    // Smooth vertical scroll via right stick outside player.
    if (!inPlayer && Math.abs(rightStickY) > SCROLL_AXIS_DEADZONE) {
      setGamepadVisualMode(true)
      const scroller = findScrollableForRightStick()
      if (scroller && typeof scroller.scrollBy === 'function') {
        scroller.scrollBy(0, Math.round(rightStickY * 18))
      }
    }

    // Never auto-repeat synthetic navigation keys into an actively editing text field,
    // EXCEPT: inside a dropdown filter box (.menu-panel) let Up/Down/Enter/Escape drive the list,
    // and on regular text inputs let B / Circle (Escape) exit edit mode without kicking the user off the page.
    if (isEditableTarget(document.activeElement)) {
      const activeInput = /** @type {HTMLElement} */ (document.activeElement)
      const inMenuPanel = Boolean(activeInput.closest?.('.menu-panel'))
      if (inMenuPanel) {
        const menuKeys = ['ArrowUp', 'ArrowDown', 'Enter', 'Escape']
        for (const k of [...heldUntil.keys()]) {
          if (!activeNow.has(k)) {
            heldUntil.delete(k)
            if (menuKeys.includes(k)) dispatchKey(k, 'keyup', { repeat: false, inPlayer })
          }
        }
        for (const k of menuKeys) {
          if (!activeNow.has(k)) continue
          if (!heldUntil.has(k)) {
            dispatchKey(k, 'keydown', { repeat: false, inPlayer })
            heldUntil.set(k, (k === 'ArrowUp' || k === 'ArrowDown') ? now + REPEAT_INITIAL_MS : Infinity)
          } else if ((k === 'ArrowUp' || k === 'ArrowDown') && now >= (heldUntil.get(k) || Infinity)) {
            dispatchKey(k, 'keydown', { repeat: true, inPlayer })
            heldUntil.set(k, now + REPEAT_RATE_MS)
          }
        }
        rafId = requestAnimationFrame(tick)
        return
      }
      if (activeNow.has('Escape') && !heldUntil.has('Escape')) {
        exitTextFieldEditMode(activeInput)
        heldUntil.set('Escape', Infinity)
      } else if (!activeNow.has('Escape') && heldUntil.has('Escape')) {
        heldUntil.delete('Escape')
      } else if (heldUntil.size && !activeNow.has('Escape')) {
        clearHeld()
      }
      rafId = requestAnimationFrame(tick)
      return
    }

    if (activeNow.size > 0) {
      setGamepadVisualMode(true)
      const wantsInitialFocus = [...activeNow].some((k) => k !== 'Escape')
      if (!inPlayer && wantsInitialFocus && ensureInitialFocus()) {
        // Consume the very first directional press that landed initial focus on the page entry (e.g. Watch Now),
        // while letting a lone B / Escape press go back immediately even when focus is on document.body.
        for (const k of activeNow) {
          if (repeatable.has(k)) heldUntil.set(k, now + REPEAT_INITIAL_MS)
        }
        rafId = requestAnimationFrame(tick)
        return
      }
    }

    for (const k of [...heldUntil.keys()]) {
      if (!activeNow.has(k)) {
        heldUntil.delete(k)
        if (k === 'Enter' && okPendingTap) {
          const shouldTap = !okHeldTriggeredMenu
          clearOkHold()
          if (shouldTap) {
            dispatchKey('Enter', 'keydown', { repeat: false, inPlayer })
            dispatchKey('Enter', 'keyup', { repeat: false, inPlayer })
          }
          continue
        }
        dispatchKey(k, 'keyup', { repeat: false, inPlayer })
      }
    }
    for (const k of activeNow) {
      if (!heldUntil.has(k)) {
        // Port Android TV remote Hold-OK -> ContextMenu when focused on a card/episode menu owner outside player.
        const focusedHasMenu = !inPlayer && k === 'Enter' && document.activeElement instanceof HTMLElement && Boolean(document.activeElement.closest?.(MENU_OWNER))
        if (focusedHasMenu) {
          clearOkHold()
          okPendingTap = true
          okHoldTimer = setTimeout(() => {
            okHoldTimer = null
            okHeldTriggeredMenu = true
            dispatchKey('ContextMenu', 'keydown', { repeat: false, inPlayer: false })
          }, HOLD_OK_MS)
          heldUntil.set(k, Infinity)
          continue
        }
        if (okPendingTap && k !== 'Enter') clearOkHold()
        dispatchKey(k, 'keydown', { repeat: false, inPlayer })
        heldUntil.set(k, repeatable.has(k) ? now + REPEAT_INITIAL_MS : Infinity)
      } else if (repeatable.has(k) && now >= (heldUntil.get(k) || Infinity)) {
        dispatchKey(k, 'keydown', { repeat: true, inPlayer })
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
      exitGamepadToPointer()
    }
  }
  const onBlurOrHide = () => {
    if (heldUntil.size) clearHeld()
  }
  const onFocusIn = (e) => {
    if (heldUntil.size && isEditableTarget(e?.target)) clearHeld()
  }
  const onMouseDown = (e) => {
    exitGamepadToPointer(e)
  }
  const onWheel = () => {
    exitGamepadToPointer()
  }
  const onMouseMove = (e) => {
    if (!gamepadVisualActive) return
    if (lastMouseX < 0) {
      lastMouseX = e.clientX
      lastMouseY = e.clientY
      return
    }
    if (Math.hypot(e.clientX - lastMouseX, e.clientY - lastMouseY) > 6) {
      exitGamepadToPointer(e)
    }
  }

  window.addEventListener('gamepadconnected', onConnect)
  window.addEventListener('gamepaddisconnected', onDisconnect)
  window.addEventListener('blur', onBlurOrHide)
  document.addEventListener('visibilitychange', onBlurOrHide)
  document.addEventListener('focusin', onFocusIn, true)
  document.addEventListener('mousedown', onMouseDown, true)
  document.addEventListener('mousemove', onMouseMove, { passive: true })
  document.addEventListener('wheel', onWheel, { passive: true })
  // On Android TV, calling navigator.getGamepads() eagerly enables Chromium's joystick capture for
  // remotes advertising SOURCE_JOYSTICK; wait for an actual gamepadconnected event on Android.
  if (!isAndroidRuntime() && hasConnectedGamepad()) startLoop()

  return () => {
    running = false
    if (rafId) cancelAnimationFrame(rafId)
    clearHeld()
    exitGamepadToPointer()
    window.removeEventListener('gamepadconnected', onConnect)
    window.removeEventListener('gamepaddisconnected', onDisconnect)
    window.removeEventListener('blur', onBlurOrHide)
    document.removeEventListener('visibilitychange', onBlurOrHide)
    document.removeEventListener('focusin', onFocusIn, true)
    document.removeEventListener('mousedown', onMouseDown, true)
    document.removeEventListener('mousemove', onMouseMove)
    document.removeEventListener('wheel', onWheel)
  }
}
