import { derived } from 'svelte/store'
import { settings } from '@/modules/settings.js'
import { DEFAULT_SEASONAL } from './defaults.js'
import { KEEPS_DOWNLOAD_RECORDS } from '@/modules/bridgeShiro.js'

/**
 * The settings as they hold on this system: where no record of automatic downloads is kept (Android, the web page) they read
 * as off, whatever is stored. The stored value is left alone (settings carried over from a desktop keep their switch there).
 * @template {{ autoGrab?: boolean }} T @param {T} raw @param {boolean} [keeps] @returns {T}
 */
export function hereOnly (raw, keeps = KEEPS_DOWNLOAD_RECORDS) {
  if (!keeps && raw.autoGrab) raw.autoGrab = false
  return raw
}

const LEGACY_DEFAULT_GROUPS = ['SubsPlease', 'Erai-raws', 'ASW', 'New-raws']

function stripLegacyNewRaws (groups) {
  if (!Array.isArray(groups) || groups.length !== LEGACY_DEFAULT_GROUPS.length) return groups
  const matches = LEGACY_DEFAULT_GROUPS.every((g, i) => String(groups[i] || '').toLowerCase() === g.toLowerCase())
  return matches ? [...DEFAULT_SEASONAL.groups] : groups
}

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
  merged.groups = stripLegacyNewRaws(merged.groups)
  if (merged.allowRemake == null) merged.allowRemake = true
  if (!current || JSON.stringify(current) !== JSON.stringify(merged)) {
    settings.value = { ...settings.value, seasonal: merged }
  }
  return merged
}

/** The settings as stored (what a change is made on, so nothing a system reads differently is written back). @returns {import('./types.js').SeasonalSettings} */
export function storedSeasonalSettings () {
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

/** The settings as they hold on this system (`hereOnly`). @returns {import('./types.js').SeasonalSettings} */
export function getSeasonalSettings () {
  return hereOnly(storedSeasonalSettings())
}

/**
 * Patch seasonal settings without clobbering unrelated keys.
 * @param {Partial<import('./types.js').SeasonalSettings>} patch
 */
export function updateSeasonalSettings (patch) {
  const next = { ...storedSeasonalSettings(), ...patch }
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
  return hereOnly(raw)
})
