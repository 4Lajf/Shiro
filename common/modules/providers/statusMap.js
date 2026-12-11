/**
 * Canonical MyAnimeList <-> AniList list-status mappings and valid AniList list status set.
 * Single source of truth shared by cache, library, local list, and LAN sync modules.
 */

export const MAL_TO_ANILIST = Object.freeze({
  watching: 'CURRENT',
  rewatching: 'REPEATING',
  plan_to_watch: 'PLANNING',
  completed: 'COMPLETED',
  dropped: 'DROPPED',
  on_hold: 'PAUSED'
})

/** Maps AniList statuses to MAL API statuses (`REPEATING` maps to `watching` + `is_rewatching`). */
export const ANILIST_TO_MAL = Object.freeze(
  Object.fromEntries(Object.entries(MAL_TO_ANILIST).map(([mal, ani]) => [ani, mal === 'rewatching' ? 'watching' : mal]))
)

export const VALID_LIST_STATUSES = Object.freeze(new Set(['CURRENT', 'REPEATING', 'COMPLETED', 'PAUSED', 'DROPPED', 'PLANNING']))
