import { derived } from 'svelte/store'
import { settings } from '@/modules/settings.js'
import { DEFAULT_SEASONAL } from './defaults.js'

/**
 * Saved keys nothing reads any more, dropped quietly on load (owner 2026-11-03: "delete leftovers"): the per-host timeout of the
 * removed cascade, the trust level (one trust rule now, listedTrust.js), and the retired aniNZB. The user's own indexer keys stay
 * (ameNZB, Newznab): they download an NZB the release index names (owner 2026-11-03, R15).
 */
const RETIRED_KEYS = ['hostTimeoutMs', 'trustLevel', 'identityApi']
const RETIRED_USENET_KEYS = ['aninzb', 'aninzbApiKey']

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
  if (merged.allowRemake == null) merged.allowRemake = true
  for (const key of RETIRED_KEYS) delete merged[key]
  for (const key of RETIRED_USENET_KEYS) delete merged.usenet[key]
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
  // Trusted releases always sort first: the one trust setting is Untrusted Downloads (owner 2026-11-03).
  raw.trustedFirst = true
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
  // Trusted releases always sort first: the one trust setting is Untrusted Downloads (owner 2026-11-03).
  raw.trustedFirst = true
  if (raw.allowRemake == null) raw.allowRemake = true
  return raw
})
