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

import { ANILIST_TO_MAL } from '../providers/statusMap.js'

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
// Mappings imported from `../providers/statusMap.js`.

/**
 * Attaches an AniList-shaped `mediaListEntry` to a raw MAL `node` (`{ id, my_list_status, ... }`),
 * mirroring the normalization `getSeasonalListEntries` does in `../seasonal/listTargets.js` —
 * the same "wrap MAL's `my_list_status` as `mediaListEntry`" shape `Scoring.svelte` and
 * card components already expect from AniList media. Without this, consumers that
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
function parseMalDate (raw) {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(String(raw || '').trim())
  if (!m) return undefined
  return {
    year: Number(m[1]),
    month: m[2] ? Number(m[2]) : undefined,
    day: m[3] ? Number(m[3]) : undefined
  }
}

function normalizeMalNode (node, status) {
  const myListStatus = node?.my_list_status
  const parsedUpdated = Date.parse(myListStatus?.updated_at || '')
  const startedAt = parseMalDate(myListStatus?.start_date)
  const completedAt = parseMalDate(myListStatus?.finish_date)
  return {
    ...node,
    mediaListEntry: {
      progress: myListStatus?.num_episodes_watched ?? 0,
      status,
      score: myListStatus?.score ?? 0,
      repeat: myListStatus?.num_times_rewatched ?? myListStatus?.number_times_rewatched ?? 0,
      ...(startedAt ? { startedAt } : {}),
      ...(completedAt ? { completedAt } : {}),
      ...(Number.isFinite(parsedUpdated) ? { updatedAt: Math.floor(parsedUpdated / 1000) } : {}),
      ...(myListStatus?.comments !== undefined ? { notes: myListStatus.comments } : {})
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
        .filter(({ node } = {}) => {
          const st = node?.my_list_status
          if (!st) return false
          // Match listTargets.js: any MAL entry with is_rewatching=true belongs to REPEATING exclusively.
          if (status === 'REPEATING') return st.status === malStatus || !!st.is_rewatching
          if (st.is_rewatching) return false
          return st.status === malStatus
        })
        .map(({ node }) => normalizeMalNode(node, status))
    }
  }

  return buckets
}

/** Last flattened library lists in memory so re-entering the Library page renders instantly. */
let cachedSourceRes = null
/** @type {Record<string, any[]> | null} */
let cachedLists = null
/** @type {string | null} */
let cachedAccountKey = null

/**
 * Returns the last loaded & flattened library lists for the current account (or null if none yet).
 * @param {string | null} [accountKey]
 * @returns {Record<string, any[]> | null}
 */
export function getCachedLibraryLists (accountKey = null) {
  if (!cachedLists) return null
  if (accountKey != null && accountKey !== cachedAccountKey) return null
  return cachedLists
}

/**
 * Updates the in-memory cached library lists (e.g. after an inline progress update without a full refetch).
 * @param {Record<string, any[]> | null} next
 * @param {string | null} [accountKey]
 */
export function setCachedLibraryLists (next, accountKey = undefined) {
  cachedLists = next || null
  if (accountKey !== undefined) cachedAccountKey = accountKey
}

/** How long the first look at the Library waits for shows the app holds no data of; after it they are drawn with what the list has of them. */
const SHOWS_WAIT_MS = 2_500
/** A long lookup shows what came this often. */
const SHOWS_REDRAW_MS = 5_000
/** @type {Promise<void> | null} */
let showsLookup = null

/** Looks up shows of the list kept on this device, 50 at a time and once at a time, and tells the list's listeners what came. @param {number[]} ids */
function lookUpShows (ids) {
  if (showsLookup) return showsLookup
  showsLookup = (async () => {
    const { localList } = await import('@/modules/localList/index.js')
    const { mediaCache } = await import('@/modules/cache.js')
    const { anilistClient } = await import('@/modules/providers/anilist/anilist.js')
    let isUntold = false
    let toldAt = Date.now()
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50)
      const res = await Promise.resolve(anilistClient.searchIDS({ page: 1, perPage: chunk.length, id: chunk })).catch(() => null)
      if (chunk.some((id) => mediaCache.value?.[id])) isUntold = true
      if (isUntold && Date.now() - toldAt >= SHOWS_REDRAW_MS) {
        isUntold = false
        toldAt = Date.now()
        localList.showsArrived()
      }
      if (!res?.data || res.fromFallback || res.errors?.length) break // AniList is not answering: the rest is asked for at the next look
    }
    if (isUntold) localList.showsArrived()
  })().catch(() => {}).finally(() => { showsLookup = null })
  return showsLookup
}

/**
 * Fetches the current user's lists (AniList, MyAnimeList, or this device's offline library when signed out)
 * and flattens them by status. Throws the first GraphQL/REST error when the fetch itself failed.
 *
 * @returns {Promise<Record<string, any[]>>}
 */
export async function loadLibraryLists ({ force = false } = {}) {
  const { isAuthorized } = await import('@/modules/settings.js')
  if (!isAuthorized()) {
    const accountKey = 'local'
    const { localList, buildFallbackMediaFromEntry } = await import('@/modules/localList/index.js')
    const { mediaCache } = await import('@/modules/cache.js')
    const entries = localList.entries().sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
    const missingIds = []
    for (const entry of entries) {
      const id = Number(entry?.mediaId)
      if (Number.isInteger(id) && id > 0 && !mediaCache.value?.[id]) missingIds.push(id)
    }
    if (missingIds.length && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      const looking = lookUpShows(missingIds)
      if (!getCachedLibraryLists(accountKey)) {
        let timer
        await Promise.race([looking, new Promise((resolve) => { timer = setTimeout(resolve, SHOWS_WAIT_MS) })])
        clearTimeout(timer)
      }
    }
    const buckets = Object.fromEntries(BUCKET_STATUSES.map(status => [status, []]))
    for (const entry of entries) {
      const bucket = buckets[entry?.status]
      if (!bucket) continue
      const cached = mediaCache.value?.[entry.mediaId]
      const mediaListEntry = {
        ...entry,
        customLists: (entry.customLists || []).map((name) => ({ name, enabled: true }))
      }
      const media = cached
        ? { ...cached, mediaListEntry }
        : buildFallbackMediaFromEntry(entry)
      if (media) bucket.push(media)
    }
    if (!isAuthorized()) {
      cachedSourceRes = null
      cachedAccountKey = accountKey
      cachedLists = buckets
    }
    return buckets
  }
  const { default: Helper } = await import('@/modules/providers/helper.js')
  const activeKey = () => {
    if (!Helper.isAuthorized()) return 'local'
    const u = Helper.getUser?.()
    return `${Helper.isAniAuth() ? 'al' : 'mal'}:${u?.id ?? u?.name ?? ''}`
  }
  const accountKey = activeKey()
  const res = await Helper.userLists(force ? { force: true } : {})
  Helper.requireUserListBuckets(res)
  if (!force && cachedLists && cachedSourceRes === res && cachedAccountKey === accountKey) {
    return cachedLists
  }
  const flattened = flattenUserLists(res)
  const result = res?.data?.MediaList ? await aniListLibraryLists(flattened) : flattened
  if (activeKey() === accountKey) {
    // With shows AniList gave no answer about, the next load asks again.
    cachedSourceRes = Object.values(result).flat().some((media) => media?.unlinked === 'unanswered') ? null : res
    cachedAccountKey = accountKey
    cachedLists = result
  }
  return result
}

/**
 * A MyAnimeList library as AniList media: the cards' menus, the torrent modal (POST /rank) and the disk map key a show by its
 * AniList id, and a MAL node's `id` is a MyAnimeList id. Each node becomes the AniList entry whose `idMal` is its id
 * (malAniListIds.js), carrying the node's MAL progress, status and score. A node with no single AniList entry is shown with a
 * note instead (owner: "Show it, with a note"): `unlinkedMalMedia`, never with its MAL id in the AniList id's place.
 * @param {Record<string, any[]>} lists `flattenUserLists` of a MyAnimeList response
 * @param {{ client?: { searchIDS: (variables: any) => any } }} [o]
 * @returns {Promise<Record<string, any[]>>}
 */
export async function aniListLibraryLists (lists, o = {}) {
  const { aniListMediaByMalId } = await import('@/modules/providers/malAniListIds.js')
  /** @type {Map<number, 'none' | 'several' | 'unanswered'>} */
  const misses = new Map()
  const byMal = await aniListMediaByMalId(Object.values(lists).flat().map((node) => node?.id), { ...o, misses })
  return Object.fromEntries(Object.entries(lists).map(([status, nodes]) => [status, nodes.flatMap((node) => {
    const malId = Number(node?.id)
    const media = byMal.get(malId)
    if (media) return [{ ...media, mediaListEntry: { ...(media.mediaListEntry || {}), ...node.mediaListEntry } }]
    return Number.isSafeInteger(malId) && malId > 0 ? [unlinkedMalMedia(node, misses.get(malId) || 'none')] : []
  })]))
}

const MAL_FORMATS = { tv: 'TV', ova: 'OVA', ona: 'ONA', movie: 'MOVIE', special: 'SPECIAL', tv_special: 'SPECIAL', music: 'MUSIC' }
const MAL_STATUSES = { finished_airing: 'FINISHED', currently_airing: 'RELEASING', not_yet_aired: 'NOT_YET_RELEASED' }

/** What the library says under a show it cannot link to AniList. */
export const UNLINKED_NOTES = {
  none: "Shiro can't find this show on AniList, so it can't look for its episodes.",
  several: "This show matches more than one AniList show, so Shiro can't look for its episodes.",
  unanswered: "AniList is not answering right now, so Shiro can't look for this show's episodes yet."
}

/**
 * A MyAnimeList list row with no single AniList entry, as a library row: the MAL title, picture, episode count and the user's
 * progress, status and score. Its `id` is `mal-<MAL id>`, a string that no AniList-keyed lookup (disk map, torrents, the
 * release index, AutoGrab) can match, and `unlinked` says why; the library page offers no release actions for it.
 * @param {any} node a `flattenUserLists` MAL node (its `mediaListEntry` attached)
 * @param {'none' | 'several' | 'unanswered'} reason
 */
export function unlinkedMalMedia (node, reason) {
  const malId = Number(node?.id)
  const alt = node?.alternative_titles || {}
  const picture = node?.main_picture || {}
  const name = node?.title || alt.en || `MyAnimeList #${malId}`
  return {
    id: `mal-${malId}`,
    idMal: malId,
    unlinked: reason,
    title: { userPreferred: name, romaji: name, english: alt.en || null, native: alt.ja || null },
    coverImage: { extraLarge: picture.large || picture.medium || null, medium: picture.medium || picture.large || null },
    episodes: Number(node?.num_episodes) > 0 ? Number(node.num_episodes) : null,
    format: MAL_FORMATS[node?.media_type] || null,
    status: MAL_STATUSES[node?.status] || null,
    season: typeof node?.start_season?.season === 'string' ? node.start_season.season.toUpperCase() : null,
    seasonYear: node?.start_season?.year || null,
    mediaListEntry: node?.mediaListEntry
  }
}
