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
    usenet: { ...DEFAULT_SEASONAL.usenet, ...(current?.usenet || {}) },
    sortEngine: {
      ...DEFAULT_SEASONAL.sortEngine,
      ...(current?.sortEngine || {}),
      weights: {
        ...DEFAULT_SEASONAL.sortEngine.weights,
        ...(current?.sortEngine?.weights || {})
      },
      simpleOrder: current?.sortEngine?.simpleOrder || DEFAULT_SEASONAL.sortEngine.simpleOrder,
      preferredCodecs: current?.sortEngine?.preferredCodecs || DEFAULT_SEASONAL.sortEngine.preferredCodecs
    }
  }
  // Migrate deprecated trustedOnly → trustedFirst (sort, not filter)
  if (merged.trustedFirst == null && typeof /** @type {any} */ (merged).trustedOnly === 'boolean') {
    merged.trustedFirst = true
  }
  delete /** @type {any} */ (merged).trustedOnly
  // Removed: global Nyaa RSS skim is no longer supported
  delete /** @type {any} */ (merged).skimRss
  if (merged.allowRemake == null) merged.allowRemake = true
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
    },
    sortEngine: {
      ...DEFAULT_SEASONAL.sortEngine,
      ...(settings.value?.seasonal?.sortEngine || {}),
      weights: {
        ...DEFAULT_SEASONAL.sortEngine.weights,
        ...(settings.value?.seasonal?.sortEngine?.weights || {})
      }
    }
  }
  if (raw.trustedFirst == null) raw.trustedFirst = true
  if (raw.allowRemake == null) raw.allowRemake = true
  delete /** @type {any} */ (raw).trustedOnly
  delete /** @type {any} */ (raw).skimRss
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
    },
    sortEngine: {
      ...DEFAULT_SEASONAL.sortEngine,
      ...($settings?.seasonal?.sortEngine || {}),
      weights: {
        ...DEFAULT_SEASONAL.sortEngine.weights,
        ...($settings?.seasonal?.sortEngine?.weights || {})
      }
    }
  }
  if (raw.trustedFirst == null) raw.trustedFirst = true
  if (raw.allowRemake == null) raw.allowRemake = true
  delete /** @type {any} */ (raw).trustedOnly
  delete /** @type {any} */ (raw).skimRss
  return raw
})
