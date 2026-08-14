/**
 * Per-show title overrides: shipped alias table plus Seasonal "Fix the search".
 * User strings append; they cannot delete a shipped alias from this merge.
 */
import { getSeasonalSettings } from '../settings.js'
import { shippedTitleOverridesFor } from './showAliases.js'

/**
 * Extra search/match title strings for a media id (shipped + user).
 * @param {number} anilistId
 * @returns {string[]}
 */
export function overrideTitlesFor (anilistId) {
  const settings = getSeasonalSettings()
  const user = settings.perShow?.[anilistId]?.titleOverrides || []
  const shipped = shippedTitleOverridesFor(anilistId)
  return [...new Set(
    [...shipped, ...(user || [])].map((s) => String(s || '').trim()).filter(Boolean)
  )]
}
