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

export const BUCKET_STATUSES = ['CURRENT', 'REPEATING', 'PLANNING', 'PAUSED', 'COMPLETED', 'DROPPED']

/** Library tab keys — Watching includes rewatching entries. */
export const STATUSES = ['CURRENT', 'PLANNING', 'PAUSED', 'COMPLETED', 'DROPPED']

/**
 * Watching + rewatching media, deduped by id (MAL mirrors the same node into both buckets).
 *
 * @param {Record<string, any[]> | null | undefined} lists
 * @returns {any[]}
 */
export function watchingMedia (lists) {
  const seen = new Set()
  const out = []
  for (const media of [...(lists?.CURRENT || []), ...(lists?.REPEATING || [])]) {
    if (!media?.id || seen.has(media.id)) continue
    seen.add(media.id)
    out.push(media)
  }
  return out
}

/**
 * Media shown for a library tab.
 *
 * @param {string} status
 * @param {Record<string, any[]> | null | undefined} lists
 * @returns {any[]}
 */
export function mediaForLibraryTab (status, lists) {
  if (status === 'CURRENT') return watchingMedia(lists)
  return lists?.[status] || []
}

/**
 * Per-tab counts for the library status bar.
 *
 * @param {Record<string, any[]> | null | undefined} lists
 * @returns {Record<string, number>}
 */
export function libraryTabCounts (lists) {
  return Object.fromEntries(STATUSES.map(status => [
    status,
    status === 'CURRENT' ? watchingMedia(lists).length : (lists?.[status]?.length || 0)
  ]))
}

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
 * Attaches an AniList-shaped `mediaListEntry` to a raw MAL `node` (`{ id, my_list_status, ... }`),
 * mirroring the normalization `getSeasonalListEntries` does in `../seasonal/listTargets.js` —
 * the same "wrap MAL's `my_list_status` as `mediaListEntry`" shape `Scoring.svelte`,
 * `EpisodePreviewCard.svelte`, etc. already expect from AniList media. Without this, consumers that
 * only know the AniList shape (like `aggregate.js#buildLibraryCard`, which reads
 * `media.mediaListEntry?.progress`) see MAL library entries as always-unwatched.
 *
 * `status` is the bucket this node was matched into (already the correct AniList-equivalent
 * status for this entry — see the `ANILIST_TO_MAL` filter above), not re-derived here.
 *
 * @param {any} node
 * @param {string} status
 * @returns {any}
 */
function normalizeMalNode (node, status) {
  const myListStatus = node?.my_list_status
  return {
    ...node,
    mediaListEntry: {
      progress: myListStatus?.num_episodes_watched ?? 0,
      status,
      score: myListStatus?.score ?? 0
    }
  }
}

/**
 * Flattens a `Helper.userLists()`-shaped response into `{ CURRENT: media[], REPEATING: media[], ... }`.
 *
 * - AniList: reads `res.data.MediaListCollection.lists`, keyed by `list.status`, pushing `entry.media`.
 * - MyAnimeList: reads `res.data.MediaList` (`{ node }[]`), bucketed by `node.my_list_status.status`,
 *   pushing `node` with an AniList-shaped `mediaListEntry` attached (see `normalizeMalNode`) so
 *   downstream consumers (progress bars, `Scoring.svelte`, `buildLibraryCard`, ...) can read
 *   `media.mediaListEntry?.progress`/`status`/`score` the same way regardless of auth provider.
 *
 * @param {{ data?: { MediaListCollection?: { lists?: Array<{ status: string, entries?: Array<{ media?: any }> }> }, MediaList?: Array<{ node?: any }> } }} res
 * @returns {Record<string, any[]>}
 */
export function flattenUserLists (res) {
  const buckets = Object.fromEntries(BUCKET_STATUSES.map(status => [status, []]))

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
    for (const status of BUCKET_STATUSES) {
      const malStatus = ANILIST_TO_MAL[status]
      buckets[status] = malList
        .filter(({ node } = {}) => node?.my_list_status?.status === malStatus)
        .map(({ node }) => normalizeMalNode(node, status))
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
  Helper.requireUserListBuckets(res)
  const lists = flattenUserLists(res)
  return res?.data?.MediaList ? aniListLibraryLists(lists) : lists
}

/**
 * A MyAnimeList library as AniList media: the cards' menus, the torrent modal (POST /rank) and the disk map key a show by its
 * AniList id, and a MAL node's `id` is a MyAnimeList id. Each node becomes the AniList entry whose `idMal` is its id
 * (malAniListIds.js), carrying the node's MAL progress, status and score; a node with no AniList entry is left out, never shown
 * with its MAL id in the AniList id's place.
 * @param {Record<string, any[]>} lists `flattenUserLists` of a MyAnimeList response
 * @param {{ client?: { searchIDS: (variables: any) => any } }} [o]
 * @returns {Promise<Record<string, any[]>>}
 */
export async function aniListLibraryLists (lists, o = {}) {
  const { aniListMediaByMalId } = await import('@/modules/providers/malAniListIds.js')
  const byMal = await aniListMediaByMalId(Object.values(lists).flat().map((node) => node?.id), o)
  return Object.fromEntries(Object.entries(lists).map(([status, nodes]) => [status, nodes.flatMap((node) => {
    const media = byMal.get(Number(node?.id))
    return media ? [{ ...media, mediaListEntry: { ...(media.mediaListEntry || {}), ...node.mediaListEntry } }] : []
  })]))
}
