/**
 * The web search's settings: resolution, what counts as trusted, and the preferred groups (owner 2026-11-02 brief). Kept in this
 * browser's localStorage and laid over the app's own defaults (`seasonal/defaults.js`) through the app's settings store, so an
 * unset value is exactly the app's default.
 */
import { ensureSeasonalSettings, updateSeasonalSettings } from '@/modules/seasonal/settings.js'

const KEY = 'shiru-web-search'
const KEYS = ['resolution', 'trustLevel', 'groups']

/** Read the saved choices and apply them over the defaults. Call once at start. */
export function loadWebSettings () {
  ensureSeasonalSettings()
  let saved = null
  try { saved = JSON.parse(localStorage.getItem(KEY) || 'null') } catch {}
  if (!saved || typeof saved !== 'object') return
  const patch = {}
  if (typeof saved.resolution === 'string') patch.resolution = saved.resolution
  if (saved.trustLevel === 'nyaa' || saved.trustLevel === 'verified') patch.trustLevel = saved.trustLevel
  if (Array.isArray(saved.groups)) patch.groups = saved.groups.filter((g) => typeof g === 'string' && g.trim())
  if (Object.keys(patch).length) updateSeasonalSettings(patch)
}

/** Save the three choices the page offers. @param {Record<string, any>} seasonal */
export function saveWebSettings (seasonal) {
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(KEYS.map((k) => [k, seasonal[k]])))) } catch {}
}
