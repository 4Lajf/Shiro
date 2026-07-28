/**
 * Per-show title overrides from Seasonal settings (Fix the search).
 * Global remote title-overrides.jsonc was removed.
 */
import { getSeasonalSettings } from '../settings.js'

/**
 * Extra search/match title strings for a media id (user per-show only).
 * @param {number} anilistId
 * @returns {string[]}
 */
export function overrideTitlesFor (anilistId) {
  const settings = getSeasonalSettings()
  const per = settings.perShow?.[anilistId]?.titleOverrides || []
  return [...new Set((per || []).map((s) => String(s || '').trim()).filter(Boolean))]
}
