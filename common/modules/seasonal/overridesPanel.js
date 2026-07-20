import { writable } from 'simple-store-svelte'

/** Centered Fix the search panel. */
export const overridesPanelOpen = writable(false)

/** Optional AniList id to focus when opening. */
export const overridesFocusId = writable(/** @type {number | null} */ (null))

/** Optional season-relative episode for Nyaa wizard mapping. */
export const overridesFocusEpisode = writable(/** @type {number | null} */ (null))

/**
 * @param {{ anilistId?: number | null, seasonEpisode?: number | null }} [opts]
 */
export function openOverridesPanel ({ anilistId = null, seasonEpisode = null } = {}) {
  overridesFocusId.value = anilistId != null ? Number(anilistId) : null
  overridesFocusEpisode.value = seasonEpisode != null && Number.isFinite(Number(seasonEpisode))
    ? Number(seasonEpisode)
    : null
  overridesPanelOpen.value = true
}
