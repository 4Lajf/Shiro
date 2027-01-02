import Helper from '@/modules/providers/helper.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { aniListMediaByMalId } from '@/modules/providers/malAniListIds.js'
import { LIST_NOT_LOADED } from '@/modules/providers/userListAnswer.js'
import { mediaCache } from '@/modules/cache.js'
import { localList, buildFallbackMediaFromEntry } from '@/modules/localList/index.js'
import { getSeasonalSettings } from './settings.js'
import { settings } from '@/modules/settings.js'
import { shownByAdult } from '@/modules/anime/adultContent.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:listTargets')

/**
 * Whether a show is on the viewer's list, whatever its status there (the statuses below are only those the Seasonal sections show).
 * Throws when the list cannot be loaded, as `getSeasonalListEntries`. A MyAnimeList list goes by its own ids, so nothing is asked of AniList.
 * @returns {Promise<(media: any) => boolean>}
 */
export async function listedShows () {
  if (!Helper.hasList()) return () => false
  if (!Helper.isAuthorized()) return (media) => !!localList.get(media?.id)
  const lists = Helper.requireUserListBuckets(await Helper.userLists({}))
  const ids = new Set(Helper.isAniAuth() ? lists.flatMap((list) => (list.entries || []).map((entry) => entry.media?.id)) : lists.map((row) => row.node?.id))
  return (media) => ids.has(Helper.isAniAuth() ? media?.id : media?.idMal)
}

/**
 * Flatten account list entries for configured seasonal statuses.
 * Throws when the user is signed in but their list cannot be loaded — callers must surface that
 * instead of treating it as an empty list.
 *
 * Every entry's `media` is AniList media, keyed by its AniList id, for either sign-in: AutoGrab asks the release index by
 * `media.id` (workQueue.js `workTarget` -> `target.anilistId`). A MyAnimeList row is used through the AniList entry whose `idMal`
 * is its MAL id (malAniListIds.js); its progress and status stay MyAnimeList's. A MAL row with no AniList entry is skipped, never
 * passed on with its MAL id in the AniList id's place.
 * @param {{ statuses?: string[] | null, misses?: Map<number, string>, stored?: boolean }} [o] `stored`: to be shown, so shows the Adult content
 *   setting hides are left out, and the MyAnimeList list read last will do at once; without it the site is waited for, and when it cannot be read that throws, as nothing is downloaded or forgotten by it. `misses`: filled with the MAL rows left out and why
 *   (malAniListIds.js: 'unanswered' when AniList could not be asked)
 * @returns {Promise<Array<{ media: import('@/modules/providers/anilist/al.d.ts').Media, progress: number, status: string }>>}
 */
export async function getSeasonalListEntries (o = {}) {
  const entries = await readListEntries(o)
  return o.stored ? shownByAdult(entries, settings.value.adult, ({ media }) => media) : entries
}

/** @type {typeof getSeasonalListEntries} */
async function readListEntries ({ statuses = null, misses, stored = false } = {}) {
  if (!Helper.hasList()) return []

  // `statuses`: other lists than AutoGrab's own (waitingForRelease.js reads the whole list: a waited-for episode of a Planning or
  // Paused show, and Completed / Dropped shows left out).
  const listStatuses = Array.isArray(statuses) ? statuses : getSeasonalSettings().listStatuses
  // Signed-out local list: entries already carry AniList IDs directly — read them without dropping shows
  // lacking `idMal` or making an unnecessary MAL->AniList round-trip, and hydrate missing cover art/metadata
  // from AniList in one batched query when online so synced entries never stick on "NO IMAGE".
  if (!Helper.isAuthorized()) {
    const matched = []
    const seen = new Set()
    const missingIds = []
    for (const entry of localList.entries()) {
      if (!listStatuses.includes(entry.status)) continue
      const id = Number(entry.mediaId)
      if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue
      seen.add(id)
      matched.push({ entry, id })
      const cached = mediaCache?.value?.[id]
      if (!cached || (!cached.coverImage?.extraLarge && !cached.coverImage?.medium)) {
        missingIds.push(id)
      }
    }
    if (missingIds.length) {
      for (let i = 0; i < missingIds.length; i += 50) {
        const batch = missingIds.slice(i, i + 50)
        try {
          await anilistClient.searchIDS({ id: batch, anyRating: true, perPage: batch.length })
        } catch (err) {
          debug('signed-out localList AniList hydration skipped:', err?.message || err)
          break
        }
      }
    }
    const out = []
    for (const { entry, id } of matched) {
      const base = mediaCache?.value?.[id] || buildFallbackMediaFromEntry(entry)
      if (!base?.id) continue
      out.push({
        media: {
          ...base,
          mediaListEntry: {
            ...(base.mediaListEntry || {}),
            ...entry,
            customLists: (entry.customLists || []).map((name) => ({ name, enabled: true }))
          }
        },
        progress: Number(entry.progress) || 0,
        status: entry.status
      })
    }
    return out
  }

  const res = await Helper.userLists({}, { isRead: !stored })
  // Authorized but lists unavailable → real failure (do not pretend the list is empty).
  const targetLists = Helper.requireUserListBuckets(res)

  /** @type {Array<{ media: any, progress: number, status: string }>} */
  const entries = []

  if (Helper.isAniAuth()) {
    for (const list of targetLists) {
      if (!listStatuses.includes(list.status)) continue
      for (const entry of list.entries || []) {
        const media = entry.media
        if (!media?.id) continue
        entries.push({
          media,
          progress: entry.progress ?? media.mediaListEntry?.progress ?? 0,
          status: list.status
        })
      }
    }
  } else {
    if (res.fromStale && !stored) throw new Error(LIST_NOT_LOADED)
    /** @type {Array<{ node: any, progress: number, status: string }>} */
    const rows = []
    for (const row of targetLists) {
      const node = row.node
      if (!node?.id) continue
      const malStatus = node.my_list_status?.status
      const isRewatching = !!node.my_list_status?.is_rewatching
      let status = Helper.statusMap(malStatus)
      if (isRewatching) status = 'REPEATING'
      if (!listStatuses.includes(status)) continue
      rows.push({ node, progress: node.my_list_status?.num_episodes_watched ?? 0, status })
    }
    const byMal = await aniListMediaByMalId(rows.map(({ node }) => node.id), { misses })
    for (const { node, progress, status } of rows) {
      const media = byMal.get(Number(node.id))
      if (!media) {
        debug(`MAL ${node.id} (${node.title || 'untitled'}) skipped: no AniList entry maps to it, so nothing is asked for it`)
        continue
      }
      // MyAnimeList's list update time, as AniList's `mediaListEntry.updatedAt` (unix seconds): missed.js sorts Continue Watching by it.
      const updatedAt = Date.parse(node.my_list_status?.updated_at || '')
      entries.push({
        media: {
          ...media,
          mediaListEntry: {
            ...(media.mediaListEntry || {}),
            progress,
            status,
            ...(Number.isFinite(updatedAt) ? { updatedAt: Math.floor(updatedAt / 1000) } : {})
          }
        },
        progress,
        status
      })
    }
  }

  // Dedupe by AniList media id
  const seen = new Set()
  return entries.filter(({ media }) => {
    const key = media.id
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
