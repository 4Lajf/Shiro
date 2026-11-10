import { derived } from 'svelte/store'
import { settings } from '@/modules/settings.js'
import { DEFAULT_SEASONAL } from './defaults.js'

/**
 * Ensures `settings.seasonal` exists and is merged with defaults.
 * Safe to call multiple times.
 */
export function ensureSeasonalSettings () {
  const current = settings.value?.seasonal
  const merged = {
    ...DEFAULT_SEASONAL,
    ...(current || {}),
    perShow: { ...DEFAULT_SEASONAL.perShow, ...(current?.perShow || {}) },
    usenet: { ...DEFAULT_SEASONAL.usenet, ...(current?.usenet || {}) }
  }
  if (merged.allowRemake == null) merged.allowRemake = true
  // Settings the app no longer has (the cut of 2026-11-10): dropped from the stored copy.
  for (const key of ['homeMode', 'scheduleView', 'pollIntervalSec', 'backfillMax', 'allowUntrustedDownloads']) delete merged[key]
  if (!current || JSON.stringify(current) !== JSON.stringify(merged)) {
    settings.value = { ...settings.value, seasonal: merged }
  }
  return merged
}

/** @returns {import('./types.js').SeasonalSettings} */
export function getSeasonalSettings () {
  const raw = {
    ...DEFAULT_SEASONAL,
    ...(settings.value?.seasonal || {}),
    usenet: {
      ...DEFAULT_SEASONAL.usenet,
      ...(settings.value?.seasonal?.usenet || {})
    }
  }
  if (raw.allowRemake == null) raw.allowRemake = true
  return raw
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
export const seasonalSettings = derived(settings, ($settings) => {
  const raw = {
    ...DEFAULT_SEASONAL,
    ...($settings?.seasonal || {}),
    usenet: {
      ...DEFAULT_SEASONAL.usenet,
      ...($settings?.seasonal?.usenet || {})
    }
  }
  if (raw.allowRemake == null) raw.allowRemake = true
  return raw
})
