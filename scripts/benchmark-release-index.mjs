// How the strict report treats the release index's snapshot (spec audit item 3, 2026-11-01). Certified numbers count only
// deliveries the app can make, and the app connects no release index yet (releaseIndexProof.js `RELEASE_INDEX_APP_CONNECTED`), so a
// hash proof read from the benchmark's snapshot (SHIRU_RELEASE_INDEX_SNAPSHOT) is no proof the app has. The snapshot is connected
// for a certified report only once the app connects the hosted API; until then it is withheld, and a report run with
// `--with-release-index` connects it for a separate number labelled "with index" that never certifies.

import { RELEASE_INDEX_APP_CONNECTED } from '../common/modules/seasonal/grab/releaseIndexProof.js'

export const WITH_RELEASE_INDEX_FLAG = '--with-release-index'

/**
 * 'none': no snapshot named. 'app': the app connects the index, so the snapshot stands in for it and the report certifies as usual.
 * 'withheld': a snapshot is named but the app connects no index, so it is not connected. 'with_index': the app connects none and
 * the run asked for the labelled with-index number; the snapshot is connected and the report never certifies.
 * @param {{ snapshot?: string | null, withIndex?: boolean, appConnected?: boolean }} opts
 * @returns {'none' | 'app' | 'withheld' | 'with_index'}
 */
export function releaseIndexMode ({ snapshot = null, withIndex = false, appConnected = RELEASE_INDEX_APP_CONNECTED } = {}) {
  if (withIndex && !snapshot) throw new Error(`${WITH_RELEASE_INDEX_FLAG} needs SHIRU_RELEASE_INDEX_SNAPSHOT: a with-index number without the index is mislabelled`)
  if (!snapshot) return 'none'
  if (appConnected) return 'app'
  return withIndex ? 'with_index' : 'withheld'
}

/** Whether the report connects the snapshot in this mode (the proof source, and the re-executed walks through the env). */
export const releaseIndexConnected = (/** @type {string} */ mode) => mode === 'app' || mode === 'with_index'

/** The line the report prints for its mode, or null when no snapshot is named. */
export function releaseIndexModeLine (/** @type {string} */ mode) {
  if (mode === 'withheld') {
    return `release index: snapshot withheld (the app connects no release index), so these numbers count no hash-proof delivery; ${WITH_RELEASE_INDEX_FLAG} gives the separate with-index number`
  }
  if (mode === 'with_index') {
    return 'WITH INDEX (benchmark only): the release-index snapshot is connected, which the app does not do yet; this number counts hash-proof deliveries the app cannot make and is never certified'
  }
  if (mode === 'app') return 'release index: the app connects the index; the snapshot stands in for it'
  return null
}
