/**
 * The search modal's comparator: AutoGrab's prelude, then the group standing, then the score.
 *
 * Out of `TorrentResults.svelte` so a selftest can hold the rule the owner set for it
 * (2026-10-30): a no-name release is never put first because it is smaller. The prelude is
 * AutoGrab's own (`compareSortPrelude`: alive, season, resolution, last played, SeaDex, pinned
 * group), called rather than restated; the standing (`knownGroup.js`) sits between it and the
 * score, so `sizeEfficiency` can reorder rows only *within* a standing, never across one.
 */
import { compareSortPrelude } from './sortEngine.js'
import { compareReleaseCandidates } from './rankCandidates.js'
import { compareGroupStanding } from './knownGroup.js'

/**
 * @param {any} a rank candidate
 * @param {any} b rank candidate
 * @param {{ trustedFirst?: boolean, sortEngine?: any, settings?: any, target?: any, lastPlayedGroup?: string, preferredGroup?: string }} [opts]
 * @returns {number}
 */
export function compareModalCandidates (a, b, opts = {}) {
  const prelude = compareSortPrelude(a, b, opts)
  if (prelude) return prelude
  const standing = compareGroupStanding(a, b)
  if (standing) return standing
  return compareReleaseCandidates(a, b, opts)
}
