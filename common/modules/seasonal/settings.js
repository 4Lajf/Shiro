import { derived } from 'svelte/store'
import { settings } from '@/modules/settings.js'
import { DEFAULT_SEASONAL } from './defaults.js'

/**
 * Ensures `settings.seasonal` exists and is merged with defaults.
 * Safe to call multiple times.
 */
export function ensureSeasonalSettings () {
  const current = settings.value?.seasonal
  const merged = { ...DEFAULT_SEASONAL, ...(current || {}), perShow: { ...DEFAULT_SEASONAL.perShow, ...(current?.perShow || {}) } }
  if (!current || JSON.stringify(current) !== JSON.stringify(merged)) {
    settings.value = { ...settings.value, seasonal: merged }
  }
  return merged
}

/** @returns {import('./types.js').SeasonalSettings} */
export function getSeasonalSettings () {
  return { ...DEFAULT_SEASONAL, ...(settings.value?.seasonal || {}) }
}

/**
 * Patch seasonal settings without clobbering unrelated keys.
 * @param {Partial<import('./types.js').SeasonalSettings>} patch
 */
export function updateSeasonalSettings (patch) {
  const next = { ...getSeasonalSettings(), ...patch }
  settings.value = { ...settings.value, seasonal: next }
}

/** Reactive seasonal settings slice */
export const seasonalSettings = derived(settings, ($settings) => ({
  ...DEFAULT_SEASONAL,
  ...($settings?.seasonal || {})
}))
