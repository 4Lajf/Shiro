/**
 * Shared Player Keybinds registry & persistence helper.
 * Single source of truth used by BOTH Settings > Player (desktop Keybinds configurator)
 * and PlayerPage.svelte (`svelte-keybinds` live shortcut handler + `` ` `` keyboard overlay).
 *
 * Pure helpers (`resolveKeybindMap`, `computeRemapResult`, `formatKeyCode`) are import-free
 * so plain-Node selftests verify persistence and conflict-swapping directly.
 */

export const KEYBINDS_STORAGE_KEY = 'thaunknown/svelte-keybinds'

export const KEYBIND_CATEGORIES = Object.freeze([
  'Playback',
  'Navigation',
  'Audio & Subtitles',
  'Capture & Clips',
  'Video & Overlays'
])

/**
 * Full catalog of remappable desktop player keybinds.
 * Every entry has a unique `id` and unique `defaultCode`. `repeats`: holding the key goes on doing it.
 */
export const PLAYER_KEYBIND_CATALOG = Object.freeze([
  // Playback
  { id: 'play_arrow', defaultCode: 'Space', category: 'Playback', desc: 'Play / Pause (Hold to Speed Up)' },
  { id: 'fast_rewind', repeats: true, defaultCode: 'ArrowLeft', category: 'Playback', desc: 'Rewind' },
  { id: 'fast_forward', repeats: true, defaultCode: 'ArrowRight', category: 'Playback', desc: 'Fast Forward' },
  { id: '+90', defaultCode: 'KeyS', category: 'Playback', desc: 'Skip Intro / 90s' },
  { id: 'history', repeats: true, defaultCode: 'BracketLeft', category: 'Playback', desc: 'Decrease Playback Speed' },
  { id: 'update', repeats: true, defaultCode: 'BracketRight', category: 'Playback', desc: 'Increase Playback Speed' },
  { id: 'schedule', defaultCode: 'Backslash', category: 'Playback', desc: 'Reset Playback Speed (1x)' },
  { id: 'frame_prev_or_sub_delay', repeats: true, defaultCode: 'Comma', category: 'Playback', desc: 'Previous Frame (Shift: Subtitle Delay -0.1s)' },
  { id: 'frame_next_or_sub_delay', repeats: true, defaultCode: 'Period', category: 'Playback', desc: 'Next Frame (Shift: Subtitle Delay +0.1s)' },
  { id: 'ab_loop', defaultCode: 'KeyL', category: 'Playback', desc: 'Cycle A-B Loop' },

  // Navigation
  { id: 'skip_next', defaultCode: 'KeyN', category: 'Navigation', desc: 'Next Episode' },
  { id: 'skip_previous', defaultCode: 'KeyB', category: 'Navigation', desc: 'Previous Episode' },
  { id: 'prev_chapter', defaultCode: 'PageUp', category: 'Navigation', desc: 'Previous Chapter' },
  { id: 'next_chapter', defaultCode: 'PageDown', category: 'Navigation', desc: 'Next Chapter' },
  { id: 'episode_drawer', defaultCode: 'KeyE', category: 'Navigation', desc: 'Toggle Episode List' },
  { id: 'chapters_drawer', defaultCode: 'KeyU', category: 'Navigation', desc: 'Toggle Chapters List' },
  { id: 'eye', defaultCode: 'KeyO', category: 'Navigation', desc: 'Toggle Anime Details' },
  { id: 'squarepen', defaultCode: 'KeyH', category: 'Navigation', desc: 'Toggle File Manager' },

  // Audio & Subtitles
  { id: 'volume_up', repeats: true, defaultCode: 'ArrowUp', category: 'Audio & Subtitles', desc: 'Volume Up' },
  { id: 'volume_down', repeats: true, defaultCode: 'ArrowDown', category: 'Audio & Subtitles', desc: 'Volume Down' },
  { id: 'mpv_vol_down', repeats: true, defaultCode: 'Digit9', category: 'Audio & Subtitles', desc: 'Volume Down (Key 9)' },
  { id: 'mpv_vol_up', repeats: true, defaultCode: 'Digit0', category: 'Audio & Subtitles', desc: 'Volume Up (Key 0)' },
  { id: 'volume_off', defaultCode: 'KeyM', category: 'Audio & Subtitles', desc: 'Toggle Mute' },
  { id: 'toggle_gain', defaultCode: 'KeyV', category: 'Audio & Subtitles', desc: 'Toggle Volume Boost' },
  { id: 'cycle_audio', defaultCode: 'KeyJ', category: 'Audio & Subtitles', desc: 'Cycle Audio Track' },
  { id: 'cycle_night_mode', defaultCode: 'KeyG', category: 'Audio & Subtitles', desc: 'Cycle Night Mode (Audio Leveling)' },
  { id: 'subtitles', defaultCode: 'KeyC', category: 'Audio & Subtitles', desc: 'Cycle Subtitles' },
  { id: 'toggle_subtitles', defaultCode: 'KeyT', category: 'Audio & Subtitles', desc: 'Toggle Subtitles On / Off' },
  { id: 'audio_delay_down', repeats: true, defaultCode: 'Minus', category: 'Audio & Subtitles', desc: 'Audio Delay -0.1s (Shift: Smaller Subtitles)' },
  { id: 'audio_delay_up', repeats: true, defaultCode: 'Equal', category: 'Audio & Subtitles', desc: 'Audio Delay +0.1s (Shift: Larger Subtitles)' },

  // Capture & Clips
  { id: 'screenshot_monitor', defaultCode: 'KeyX', category: 'Capture & Clips', desc: 'Take Screenshot (With Subtitles)' },
  { id: 'screenshot_clean', defaultCode: 'KeyZ', category: 'Capture & Clips', desc: 'Take Clean Screenshot (No Subtitles)' },
  { id: 'clip_recorder', defaultCode: 'KeyR', category: 'Capture & Clips', desc: 'Clip & GIF Recorder (Shift: Mark Start/End)' },
  { id: 'copy_subtitle', defaultCode: 'KeyK', category: 'Capture & Clips', desc: 'Copy Current Subtitle Line' },

  // Video & Overlays
  { id: 'fullscreen', defaultCode: 'KeyF', category: 'Video & Overlays', desc: 'Toggle Fullscreen' },
  { id: 'picture_in_picture', defaultCode: 'KeyP', category: 'Video & Overlays', desc: 'Toggle Picture in Picture' },
  { id: 'fit_width', defaultCode: 'KeyW', category: 'Video & Overlays', desc: 'Toggle Fill Screen' },
  { id: 'cycle_aspect', defaultCode: 'KeyY', category: 'Video & Overlays', desc: 'Cycle Zoom / Aspect Ratio' },
  { id: 'deblur', defaultCode: 'KeyA', category: 'Video & Overlays', desc: 'Toggle Video Debanding' },
  { id: 'cycle_shader', defaultCode: 'KeyD', category: 'Video & Overlays', desc: 'Cycle Enhancement Preset (Shift: Compare Original)' },
  { id: 'list', defaultCode: 'KeyI', category: 'Video & Overlays', desc: 'Toggle Playback Stats' },
  { id: 'help_outline', defaultCode: 'Backquote', category: 'Video & Overlays', desc: 'Toggle Keybinds Overlay' }
])

const SPECIAL_KEY_LABELS = Object.freeze({
  Space: 'Space',
  Backquote: '`',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Minus: '-',
  Equal: '=',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Enter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Bksp',
  Delete: 'Del',
  Home: 'Home',
  End: 'End'
})

const DISALLOWED_REMAP_CODES = new Set([
  'Escape', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
  'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'CapsLock', 'NumLock', 'ScrollLock'
])

export function isRemappableKeyCode (code) {
  const c = String(code || '').trim()
  return Boolean(c) && !DISALLOWED_REMAP_CODES.has(c)
}

/** What each key types on the viewer's keyboard (its place on the keyboard -> the character), empty while not known. @type {Map<string, string>} */
let keyboardLayout = new Map()

/** @param {Map<string, string> | null | undefined} layout */
export function setKeyboardLayout (layout) {
  keyboardLayout = new Map(layout || [])
}

/** Settles once the keyboard has been read: at once where the browser does not tell. */
export const keyboardLayoutRead = (async () => {
  try {
    const layout = await globalThis.navigator?.keyboard?.getLayoutMap?.()
    if (layout) setKeyboardLayout(layout)
  } catch {}
})()

const CODE_OF_MARK = Object.freeze({
  '-': 'Minus', '=': 'Equal', '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash', ';': 'Semicolon', "'": 'Quote', '`': 'Backquote', ',': 'Comma', '.': 'Period', '/': 'Slash'
})

/**
 * The key a press counts as. The shortcuts go by what a key types (svelte-keybinds maps.js, the same rule): M is M on every keyboard,
 * wherever it sits. A key that types none of their characters goes by its place.
 * @param {string} code `event.code`
 */
export function pressedKeyCode (code) {
  const typed = keyboardLayout.get(code)
  if (!typed) return code
  if (/^[a-z]$/.test(typed)) return `Key${typed.toUpperCase()}`
  if (/^[0-9]$/.test(typed)) return `Digit${typed}`
  return CODE_OF_MARK[typed] || code
}

/** The `event.code` of the key on this keyboard that counts as `code`. @param {string} code */
function placeOfKeyCode (code) {
  for (const place of keyboardLayout.keys()) if (pressedKeyCode(place) === code) return place
  return code
}

export function formatKeyCode (code) {
  const c = String(code || '').trim()
  if (!c) return 'Unbound'
  // A key known by its place is called what this keyboard has printed there; letters and digits are printed on every keyboard.
  const typed = keyboardLayout.get(c)
  if (typed && !/^(?:Key[A-Z]|Digit[0-9])$/.test(c) && placeOfKeyCode(c) === c && !CODE_OF_MARK[typed]) {
    const upper = typed.toUpperCase()
    return upper.length === typed.length ? upper : typed
  }
  if (SPECIAL_KEY_LABELS[c]) return SPECIAL_KEY_LABELS[c]
  if (/^Key[A-Z]$/.test(c)) return c.slice(3)
  if (/^Digit[0-9]$/.test(c)) return c.slice(5)
  if (/^Numpad(.+)$/.test(c)) return `Num ${c.slice(6)}`
  return c
}

/**
 * Resolve effective `id -> code` map from catalog defaults + saved remaps,
 * preserving user remaps without letting duplicate codes collide.
 * @param {Record<string, { code?: string }> | null | undefined} savedMap
 * @param {readonly Array<{ id: string, defaultCode: string }>} [catalog]
 * @returns {Record<string, string>}
 */
export function resolveKeybindMap (savedMap = null, catalog = PLAYER_KEYBIND_CATALOG) {
  /** @type {Record<string, string>} */
  const result = {}
  const usedCodes = new Set()

  // First honor valid user-remapped codes.
  if (savedMap && typeof savedMap === 'object') {
    for (const item of catalog) {
      const savedCode = typeof savedMap[item.id]?.code === 'string' ? savedMap[item.id].code.trim() : ''
      if (savedCode && isRemappableKeyCode(savedCode) && !usedCodes.has(savedCode)) {
        result[item.id] = savedCode
        usedCodes.add(savedCode)
      }
    }
  }

  // Fill remaining actions with their default codes if free; otherwise leave unbound only if impossible.
  for (const item of catalog) {
    if (result[item.id]) continue
    if (!usedCodes.has(item.defaultCode)) {
      result[item.id] = item.defaultCode
      usedCodes.add(item.defaultCode)
    } else {
      result[item.id] = item.defaultCode
    }
  }

  return result
}

/**
 * Compute a new `id -> code` map after binding `targetId` to `nextCode`.
 * If another action already holds `nextCode`, swaps their bindings cleanly.
 * @param {Record<string, string>} currentById
 * @param {string} targetId
 * @param {string} nextCode
 * @returns {{ ok: boolean, nextById: Record<string, string>, swappedWithId: string | null }}
 */
export function computeRemapResult (currentById, targetId, nextCode) {
  if (!isRemappableKeyCode(nextCode) || !currentById?.[targetId]) {
    return { ok: false, nextById: { ...(currentById || {}) }, swappedWithId: null }
  }
  const nextById = { ...currentById }
  const prevCode = nextById[targetId]
  let swappedWithId = null
  for (const [id, code] of Object.entries(nextById)) {
    if (id !== targetId && code === nextCode) {
      swappedWithId = id
      nextById[id] = prevCode
      break
    }
  }
  nextById[targetId] = nextCode
  return { ok: true, nextById, swappedWithId }
}

const SEEK_ACTIONS = Object.freeze({ fast_rewind: 'Rewind', fast_forward: 'Fast Forward' })

/**
 * What a key does, for the viewer: Rewind and Fast Forward with the seconds they move.
 * @param {{ id?: string, desc?: string } | null | undefined} item
 * @param {number} [seekSeconds]
 * @returns {string}
 */
export function keybindDesc (item, seekSeconds = 0) {
  const seconds = Number(seekSeconds)
  return SEEK_ACTIONS[item?.id] && seconds > 0 ? `${SEEK_ACTIONS[item.id]} ${seconds}s` : (item?.desc || '')
}

function readSavedStorage () {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(KEYBINDS_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : null
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function writeSavedStorage (idToCode) {
  try {
    if (typeof localStorage === 'undefined') return
    const existing = readSavedStorage() || {}
    const payload = { ...existing }
    for (const item of PLAYER_KEYBIND_CATALOG) {
      const code = idToCode[item.id] || item.defaultCode
      payload[item.id] = { ...(payload[item.id] || {}), id: item.id, desc: item.desc, code }
    }
    localStorage.setItem(KEYBINDS_STORAGE_KEY, JSON.stringify(payload))
  } catch {}
}

let liveBindsStore = null
/** The shortcuts as they are now, key -> action: a change made in Settings or on the player's own keyboard picture is in here. @type {Record<string, any>} */
let liveBinds = {}
let stopReadingBinds = null
let liveBindingsById = null
let liveStaticBindingsByCode = null

function syncLiveStore (idToCode) {
  if (!liveBindsStore || !liveBindingsById) return
  /** @type {Record<string, any>} */
  const keyMap = { ...(liveStaticBindingsByCode || {}) }
  for (const [id, entry] of Object.entries(liveBindingsById)) {
    const code = idToCode[id] || entry.defaultCode || entry.code
    if (code) {
      keyMap[code] = { ...entry, id, code }
    }
  }
  liveBindsStore.set(keyMap)
}

/**
 * Called by PlayerPage.svelte to register all player keybind handlers into `svelte-keybinds`'s
 * `binds` store while honoring user remaps saved in Settings or the player overlay.
 * @param {Record<string, any>} defaultsByCode
 * @param {import('svelte/store').Writable<any>} bindsStore
 */
export function registerPlayerKeybinds (defaultsByCode, bindsStore) {
  liveBindsStore = bindsStore
  stopReadingBinds?.()
  stopReadingBinds = bindsStore?.subscribe?.((map) => { liveBinds = map || {} }) || null
  const catalogById = new Map(PLAYER_KEYBIND_CATALOG.map((c) => [c.id, c]))
  const byId = {}
  const staticByCode = {}
  for (const [code, entry] of Object.entries(defaultsByCode || {})) {
    if (!entry?.id) continue
    const catalogMeta = catalogById.get(entry.id)
    if (catalogMeta) {
      byId[entry.id] = { ...entry, desc: catalogMeta.desc, defaultCode: code, code }
    } else {
      staticByCode[code] = { ...entry, code }
    }
  }
  liveBindingsById = byId
  liveStaticBindingsByCode = staticByCode
  const resolved = resolveKeybindMap(readSavedStorage())
  syncLiveStore(resolved)
  return resolved
}

/** The key an action has now. @param {string} id */
export function keyCodeOfAction (id) {
  return Object.keys(liveBinds).find((code) => liveBinds[code]?.id === id) || PLAYER_KEYBIND_CATALOG.find((c) => c.id === id)?.defaultCode || ''
}

/** The `event.code` a press of the action's key has on this keyboard. @param {string} id */
export function eventCodeOfAction (id) {
  return placeOfKeyCode(keyCodeOfAction(id))
}

/** The action a key press asks for. @param {{ code?: string } | null | undefined} event @returns {string} '' for none */
export function actionOfPress (event) {
  return liveBinds[pressedKeyCode(event?.code || '')]?.id || ''
}

/** Whether a press asks for one of these actions: once per press, or a held key that opened a panel closed it again. @param {{ code?: string, repeat?: boolean }} event @param {...string} ids */
export function asksOnce (event, ...ids) {
  return !event.repeat && ids.includes(actionOfPress(event))
}

/** Does what a key of the keyboard picture stands for. Its keys are named by what they type already, not by their place. @param {string} code @param {Event} event */
export function runPictureKey (code, event) {
  liveBinds[code]?.fn?.(event)
}

/** Whether a held key goes on doing what it does (seeking, volume), and not once per press (pause, next episode). @param {{ code?: string }} event */
export function repeatsWhenHeld (event) {
  const id = actionOfPress(event)
  return Boolean(PLAYER_KEYBIND_CATALOG.find((c) => c.id === id)?.repeats)
}

const ARROW_SIGNS = Object.freeze({ ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' })

/** What the key an action has now is called, for a button's hover text. @param {string} id */
export function keyNameOfAction (id) {
  const code = keyCodeOfAction(id)
  return ARROW_SIGNS[code] || formatKeyCode(code)
}

/** @param {{ seekSeconds?: number }} [opts] `seekSeconds`: how far the viewer's Rewind and Fast Forward move */
export function getEffectiveKeybinds ({ seekSeconds = 0 } = {}) {
  const map = resolveKeybindMap(readSavedStorage())
  return PLAYER_KEYBIND_CATALOG.map((item) => {
    const code = map[item.id] || item.defaultCode
    return {
      ...item,
      desc: keybindDesc(item, seekSeconds),
      code,
      label: formatKeyCode(code),
      defaultLabel: formatKeyCode(item.defaultCode),
      isCustom: code !== item.defaultCode
    }
  })
}

/** @param {string} targetId @param {string} pressed the `event.code` of the key the viewer pressed for it */
export function remapPlayerKeybind (targetId, pressed) {
  return bindPlayerKey(targetId, pressedKeyCode(pressed))
}

function bindPlayerKey (targetId, nextCode) {
  const current = resolveKeybindMap(readSavedStorage())
  const res = computeRemapResult(current, targetId, nextCode)
  if (!res.ok) return { ok: false, swappedWith: null }
  writeSavedStorage(res.nextById)
  syncLiveStore(res.nextById)
  const swappedMeta = res.swappedWithId ? PLAYER_KEYBIND_CATALOG.find((c) => c.id === res.swappedWithId) : null
  return {
    ok: true,
    code: nextCode,
    swappedWith: swappedMeta ? { id: swappedMeta.id, desc: swappedMeta.desc } : null
  }
}

export function resetPlayerKeybind (targetId) {
  const meta = PLAYER_KEYBIND_CATALOG.find((c) => c.id === targetId)
  if (!meta) return { ok: false }
  return bindPlayerKey(targetId, meta.defaultCode)
}

export function resetAllPlayerKeybinds () {
  const defaults = Object.fromEntries(PLAYER_KEYBIND_CATALOG.map((c) => [c.id, c.defaultCode]))
  writeSavedStorage(defaults)
  syncLiveStore(defaults)
  return { ok: true }
}
