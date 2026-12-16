import { append, element } from 'svelte/internal'
import { writable } from 'simple-store-svelte'
import { settings } from '@/modules/settings.js'
import { SUPPORTS } from '@/modules/support.js'
import { ANDROID } from '@/modules/bridge.js'

const style = element('style')
style.id = 'customThemes'
append(document.head, style)

export const VALID_PRESET_THEMES = new Set(['default-dark', 'default-amoled'])

export const variables = writable(settings.value.customCSS || '')

variables.subscribe(value => {
  setScale()
  setStyle(value)
})

export function setStyle(value) {
  settings.update(s => ({ ...s, customCSS: value ?? s.customCSS }))
  const preset = VALID_PRESET_THEMES.has(settings.value.presetTheme) ? settings.value.presetTheme : 'default-dark'
  document.documentElement.setAttribute('data-theme', preset)
  // Base styles use `.dark-mode` for dark palette vars (e.g. --dm-*).
  document.documentElement.classList.add('dark-mode')
  const rawCss = String(value ?? variables.value ?? '')
  // Strip comments, backslashes, braces, and !important so user customCSS cleanly overrides themes at (0,5,0)
  // without bypassing (0,6,0)-(0,7,0) safety/layout/reduced-motion overrides in common/styles/themes.css.
  const safeCss = rawCss
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\\/g, '')
    .replace(/[{}]/g, '')
    .replace(/!\s*important\b/gi, '')
  style.textContent = `:root:root:root:root[data-theme='${preset}']{${safeCss}}`
  document.querySelector('meta[name="theme-color"]').setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--theme-color').trim())
  if (SUPPORTS.isAndroid) ANDROID.setSystemStyle('DARK')
}

export function setScale() {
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