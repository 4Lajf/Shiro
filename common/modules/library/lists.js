/**
 * Flattens the current user's AniList/MyAnimeList lists into per-status media arrays for the
 * library view. Mirrors the exact list-building branches in `../sections.js` (Watching List,
 * Rewatching List, Completed List, Planning List, Paused List, Dropped List) so the library
 * shows the same entries those sections would.
 *
 * `flattenUserLists` itself is a pure function of the `userLists` response shape and is kept
 * free of the app-wide settings/providers/cache import chain (which touches IndexedDB and
 * localStorage at module load) so it stays runnable under plain Node — see `selftest.mjs`.
 * `loadLibraryLists` is the impure wrapper that actually fetches via `Helper.userLists`.
 */

export const STATUSES = ['CURRENT', 'REPEATING', 'PLANNING', 'PAUSED', 'COMPLETED', 'DROPPED']

// Mirrors `mapStatus`/`ANILIST_TO_MAL` in `../cache.js`, duplicated locally (instead of imported)
// so this file has no browser-only dependencies. NOTE: like `../cache.js`, 'REPEATING' maps to
// the same MAL status ('watching') as 'CURRENT' — MyAnimeList has no separate rewatch list, it's
// only a boolean (`is_rewatching`) on the watching entry. This intentionally mirrors the existing
// (slightly redundant) 'Rewatching List' behavior in `../sections.js` rather than "fixing" it.
const MAL_TO_ANILIST = {
  watching: 'CURRENT',
  rewatching: 'REPEATING',
  plan_to_watch: 'PLANNING',
  completed: 'COMPLETED',
  dropped: 'DROPPED',
  on_hold: 'PAUSED'
}
const ANILIST_TO_MAL = Object.fromEntries(Object.entries(MAL_TO_ANILIST).map(([mal, ani]) => [ani, mal === 'rewatching' ? 'watching' : mal]))

/**
 * Flattens a `Helper.userLists()`-shaped response into `{ CURRENT: media[], REPEATING: media[], ... }`.
 *
 * - AniList: reads `res.data.MediaListCollection.lists`, keyed by `list.status`, pushing `entry.media`.
 * - MyAnimeList: reads `res.data.MediaList` (`{ node }[]`), bucketed by `node.my_list_status.status`,
 *   pushing `node` — the same media shape used elsewhere for MAL list entries (see `sections.js`).
 *
 * @param {{ data?: { MediaListCollection?: { lists?: Array<{ status: string, entries?: Array<{ media?: any }> }> }, MediaList?: Array<{ node?: any }> } }} res
 * @returns {Record<string, any[]>}
 */
export function flattenUserLists (res) {
  const buckets = Object.fromEntries(STATUSES.map(status => [status, []]))

  const aniLists = res?.data?.MediaListCollection?.lists
  const malList = res?.data?.MediaList

  if (aniLists) {
    for (const list of aniLists) {
      const bucket = buckets[list?.status]
      if (!bucket) continue
      for (const entry of list.entries || []) {
        if (entry?.media) bucket.push(entry.media)
      }
    }
  } else if (malList) {
    for (const status of STATUSES) {
      const malStatus = ANILIST_TO_MAL[status]
      buckets[status] = malList
        .filter(({ node } = {}) => node?.my_list_status?.status === malStatus)
        .map(({ node }) => node)
    }
  }

  return buckets
}

/**
 * Fetches the current user's lists (AniList or MyAnimeList, whichever is authorized) and
 * flattens them by status. Throws the first GraphQL/REST error when the fetch itself failed.
 *
 * @returns {Promise<Record<string, any[]>>}
 */
export async function loadLibraryLists () {
  const { default: Helper } = await import('@/modules/providers/helper.js')
  const res = await Helper.userLists({})
  if (!res?.data && res?.errors) throw res.errors[0]
  return flattenUserLists(res)
}
