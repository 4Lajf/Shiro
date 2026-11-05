import { derived } from 'svelte/store'
import { settings } from '@/modules/settings.js'
import { DEFAULT_SEASONAL } from './defaults.js'

/**
 * Saved keys nothing reads any more, dropped quietly on load (owner 2026-11-03: "delete leftovers"): the per-host timeout of the
 * removed cascade, the trust level (one trust rule now, listedTrust.js), the retired aniNZB, the user's own Newznab indexers
 * (owner 2026-11-05: "drop it"; release search is the server's, nothing asked them), and the app's own sort engine (the server
 * ranks; no setting edits it and `POST /rank` never received it). The user's ameNZB key stays: it downloads an NZB the release
 * index names (owner 2026-11-03, R15).
 */
const RETIRED_KEYS = ['hostTimeoutMs', 'trustLevel', 'identityApi', 'sortEngine']
const RETIRED_USENET_KEYS = ['aninzb', 'aninzbApiKey', 'indexers']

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
    }
  }
  // Trusted releases always sort first: the one trust setting is Untrusted Downloads (owner 2026-11-03).
  raw.trustedFirst = true
  if (raw.allowRemake == null) raw.allowRemake = true
  return raw
})
