import { append, element } from 'svelte/internal'
import { writable } from 'simple-store-svelte'
import { settings } from '@/modules/settings.js'
import { SUPPORTS } from '@/modules/support.js'
import { ANDROID } from '@/modules/bridge.js'

const style = element('style')
style.id = 'customThemes'
append(document.head, style)

const VALID_PRESET_THEMES = new Set(['default-dark', 'default-amoled', 'default-light'])

export const variables = writable(settings.value.customCSS || '')

variables.subscribe(value => {
  setScale()
  setStyle(value)
})

export function setStyle(value) {
  settings.update(s => ({ ...s, customCSS: value ?? s.customCSS }))
  const preset = VALID_PRESET_THEMES.has(settings.value.presetTheme) ? settings.value.presetTheme : 'default-dark'
  const isLight = preset === 'default-light'
  document.documentElement.setAttribute('data-theme', preset)
  // Quartermoon tooltips/controls use `.dark-mode` for dark palette vars (e.g. --dm-tooltip-*).
  document.documentElement.classList.toggle('dark-mode', !isLight)
  document.querySelector('meta[name="theme-color"]').setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--theme-color').trim())
  style.textContent = `:root[data-theme='${preset}']{${(value || variables.value).replace(/{|}/g, '')}}`
  if (SUPPORTS.isAndroid) {
    if (isLight) ANDROID.setSystemStyle('LIGHT') // Future light theme handling for Android.
    else ANDROID.setSystemStyle('DARK')
  }
}

export function setScale() {
  document.documentElement.style.setProperty('--ui-scale', settings.value.uiScale)
  // A phone's bottom bar has its own fixed sizes (css.css `:root.phone`): a value set here on the element would win over them,
  // and drew four of its five icons at the tablet's size next to a small More.
  if (SUPPORTS.isAndroid && SUPPORTS.isPhone && !SUPPORTS.isTV) {
    document.documentElement.style.removeProperty('--nav-button-size')
    document.documentElement.style.removeProperty('--default-bottombar-height')
  } else if (SUPPORTS.isAndroid) {
    document.documentElement.style.setProperty('--nav-button-size', '3.6rem')
    document.documentElement.style.setProperty('--default-bottombar-height', settings.value.showLabels ? '7.5rem' : '7rem')
  }
}