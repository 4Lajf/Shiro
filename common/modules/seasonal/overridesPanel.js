import { writable } from 'simple-store-svelte'

/** Centered per-show overrides panel. */
export const overridesPanelOpen = writable(false)

/** Optional AniList id to focus when opening. */
export const overridesFocusId = writable(/** @type {number | null} */ (null))

/**
 * @param {{ anilistId?: number | null }} [opts]
 */
export function openOverridesPanel ({ anilistId = null } = {}) {
  overridesFocusId.value = anilistId != null ? Number(anilistId) : null
  overridesPanelOpen.value = true
}
