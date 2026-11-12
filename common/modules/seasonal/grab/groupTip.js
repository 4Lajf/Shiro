/**
 * The one place that words "which release group will AutoGrab take for this show".
 *
 * The same sentence has to appear on the seasonal poster, in the library and in the
 * torrent modal. Written three times it would drift, and this is a claim about what the
 * app is about to *download* — three slightly different answers on the same screen would
 * be worse than none.
 *
 * Resolved through `configuredGroup`, the function AutoGrab itself ranks by, rather than
 * through `effectivePreferredGroup`, which is the *modal's* rule. Those two now differ:
 * browsing reads `perShow.preferredGroup` while unattended grabbing reads
 * `perShow.autoGrabGroup`, and a tooltip that answers "what will AutoGrab take" using the
 * modal's rule was wrong in exactly the case it exists to explain.
 */
import { configuredGroup } from './grabPrefs.js'
import { getSeasonalSettings } from '../settings.js'

/**
 * @param {number|string} mediaId
 * @param {string} [explicit] `perShow[id].autoGrabGroup` — the unattended pin
 * @returns {string} tooltip text, empty when there is nothing to say
 */
export function describeAutoGrabGroup (mediaId, explicit) {
  const settings = getSeasonalSettings()
  // A stand-in target carrying only what the resolution actually reads. Stating the scope is
  // the whole point: it is what selects the unattended preference over the browsing one.
  const group = configuredGroup(
    { anilistId: Number(mediaId), groupScope: 'autograb', preferredGroup: explicit },
    settings
  )
  // Owner 2026-11-01: "tooltip should just say the prefered group and maybe other info if user
  // needs to be notifed". Today the tip names the group (and "pinned") only; it has no path for a
  // notice the user must see. How the preference was learned is not repeated on every hover, and
  // a show with no group says nothing.
  if (!group) return ''
  const pinned = String(explicit || '').trim() || String(settings?.perShow?.[mediaId]?.autoGrabGroup || '').trim()
  return pinned ? `Downloads automatically from ${group} (your choice)` : `Downloads automatically from ${group}`
}
