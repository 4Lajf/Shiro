import { append, element } from 'svelte/internal'
import { writable } from 'simple-store-svelte'
import { settings } from '@/modules/settings.js'
import { SUPPORTS } from '@/modules/support.js'
import { ANDROID, ELECTRON } from '@/modules/bridge.js'

const style = element('style')
style.id = 'customThemes'
append(document.head, style)

export const VALID_PRESET_THEMES = new Set(['default-dark', 'default-amoled'])
const THEME_STORAGE_KEY = 'shiro:presetTheme'

export const variables = writable(settings.value.customCSS || '')

variables.subscribe(value => {
  setScale()
  setStyle(value)
})

function sanitizeCustomCss (raw) {
  // Strip comments, backslashes, braces, and !important so user customCSS cleanly overrides themes at (0,5,0)
  // without bypassing (0,6,0)-(0,7,0) safety/layout/reduced-motion overrides in common/styles/themes.css.
  return String(raw ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\\/g, '')
    .replace(/[{}]/g, '')
    .replace(/!\s*important\b/gi, '')
}

function rgbStringToHex (rgb) {
  const m = String(rgb || '').match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i)
  if (!m) return ''
  return '#' + [Number(m[1]), Number(m[2]), Number(m[3])]
    .map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0'))
    .join('')
}

function resolveThemeHex (preset, rawThemeColor) {
  const fallback = preset === 'default-amoled' ? '#000000' : '#17191c'
  if (/^#[0-9a-f]{6}$/i.test(rawThemeColor)) return rawThemeColor.toLowerCase()
  const directRgb = rgbStringToHex(rawThemeColor)
  if (directRgb) return directRgb
  try {
    const bodyBg = document.body ? getComputedStyle(document.body).backgroundColor : ''
    const parsedBody = rgbStringToHex(bodyBg)
    if (parsedBody && !document.documentElement.classList.contains('mpv-transparent-surface')) return parsedBody
  } catch {}
  return fallback
}

function applyThemeDom (preset, rawCss, persist) {
  document.documentElement.setAttribute('data-theme', preset)
  // Base styles use `.dark-mode` for dark palette vars (e.g. --dm-*).
  document.documentElement.classList.add('dark-mode')
  const safeCss = sanitizeCustomCss(rawCss)
  style.textContent = `:root:root:root:root[data-theme='${preset}']{${safeCss}}`
  const rawThemeColor = getComputedStyle(document.documentElement).getPropertyValue('--theme-color').trim()
  const resolvedHex = resolveThemeHex(preset, rawThemeColor)
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', resolvedHex)
  if (persist) {
    try { localStorage.setItem(THEME_STORAGE_KEY, preset) } catch {}
  }
  if (SUPPORTS.isAndroid) {
    ANDROID.setSystemStyle('DARK')
    ANDROID.setThemeBackground(preset, resolvedHex)
  } else {
    ELECTRON.setTheme(preset, resolvedHex)
  }
}

export function previewTheme (preset) {
  const validPreset = VALID_PRESET_THEMES.has(preset) ? preset : 'default-dark'
  applyThemeDom(validPreset, variables.value, false)
}

export function setStyle (value) {
  settings.update(s => ({ ...s, customCSS: value ?? s.customCSS }))
  const preset = VALID_PRESET_THEMES.has(settings.value.presetTheme) ? settings.value.presetTheme : 'default-dark'
  applyThemeDom(preset, value ?? variables.value ?? '', true)
}

export function setScale () {
  document.documentElement.style.setProperty('--ui-scale', settings.value.uiScale)
  // A phone's bottom bar has its own fixed sizes (common/styles/themes.css `:root.phone`): a value set here on the element would win over them,
  // and drew four of its five icons at the tablet's size next to a small More.
  if (SUPPORTS.isAndroid && SUPPORTS.isPhone && !SUPPORTS.isTV) {
    document.documentElement.style.removeProperty('--nav-button-size')
    document.documentElement.style.removeProperty('--default-bottombar-height')
  } else if (SUPPORTS.isAndroid) {
    document.documentElement.style.setProperty('--nav-button-size', '3.6rem')
    document.documentElement.style.setProperty('--default-bottombar-height', settings.value.showLabels ? '7.5rem' : '7rem')
  }
}