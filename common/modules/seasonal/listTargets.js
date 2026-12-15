import Helper from '@/modules/providers/helper.js'
import { aniListMediaByMalId } from '@/modules/providers/malAniListIds.js'
import { mediaCache } from '@/modules/cache.js'
import { localList, buildFallbackMediaFromEntry } from '@/modules/localList/index.js'
import { getSeasonalSettings } from './settings.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:listTargets')

/**
 * Flatten account list entries for configured seasonal statuses.
 * Throws when the user is signed in but their list cannot be loaded — callers must surface that
 * instead of treating it as an empty list.
 *
 * Every entry's `media` is AniList media, keyed by its AniList id, for either sign-in: AutoGrab asks the release index by
 * `media.id` (workQueue.js `workTarget` -> `target.anilistId`). A MyAnimeList row is used through the AniList entry whose `idMal`
 * is its MAL id (malAniListIds.js); its progress and status stay MyAnimeList's. A MAL row with no AniList entry is skipped, never
 * passed on with its MAL id in the AniList id's place.
 * @param {{ statuses?: string[] | null }} [o]
 * @returns {Promise<Array<{ media: import('@/modules/providers/anilist/al.d.ts').Media, progress: number, status: string }>>}
 */
export async function getSeasonalListEntries ({ statuses = null } = {}) {
  if (!Helper.hasList()) return []

  // `statuses`: other lists than AutoGrab's own (waitingForRelease.js reads the whole list: a waited-for episode of a Planning or
  // Paused show, and Completed / Dropped shows left out).
  const listStatuses = Array.isArray(statuses) ? statuses : getSeasonalSettings().listStatuses
  // Signed-out local list: entries already carry AniList IDs directly — read them without dropping shows
  // lacking `idMal` or making an unnecessary MAL->AniList round-trip.
  if (!Helper.isAuthorized()) {
    const out = []
    const seen = new Set()
    for (const entry of localList.entries()) {
      if (!listStatuses.includes(entry.status)) continue
      const id = Number(entry.mediaId)
      if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue
      seen.add(id)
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

  const res = await Helper.userLists({})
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
    const byMal = await aniListMediaByMalId(rows.map(({ node }) => node.id))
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
