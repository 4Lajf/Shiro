import Helper from '@/modules/providers/helper.js'
import { getSeasonalSettings } from './settings.js'

/**
 * Flatten account list entries for configured seasonal statuses.
 * @returns {Promise<Array<{ media: import('@/modules/providers/anilist/al.d.ts').Media, progress: number, status: string }>>}
 */
export async function getSeasonalListEntries () {
  if (!Helper.isAuthorized()) return []

  const { listStatuses } = getSeasonalSettings()
  const res = await Helper.userLists({})
  if (!res?.data) return []

  /** @type {Array<{ media: any, progress: number, status: string }>} */
  const entries = []

  if (Helper.isAniAuth()) {
    const lists = res.data.MediaListCollection?.lists || []
    for (const list of lists) {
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
    const mediaList = res.data.MediaList || []
    for (const row of mediaList) {
      const node = row.node
      if (!node?.id) continue
      const malStatus = node.my_list_status?.status
      const isRewatching = !!node.my_list_status?.is_rewatching
      let status = Helper.statusMap(malStatus)
      if (isRewatching) status = 'REPEATING'
      if (!listStatuses.includes(status)) continue
      entries.push({
        media: {
          ...node,
          id: node.id, // MAL id used as idMal in AL-shaped caches elsewhere; keep as-is for MAL auth
          mediaListEntry: {
            progress: node.my_list_status?.num_episodes_watched ?? 0,
            status
          }
        },
        progress: node.my_list_status?.num_episodes_watched ?? 0,
        status
      })
    }
  }

  // Dedupe by media id (AniList) / idMal
  const seen = new Set()
  return entries.filter(({ media }) => {
    const key = media.id
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
