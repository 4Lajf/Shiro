/**
 * Tells the viewer that a change made offline was dropped after the list site refused it for 7 days (refusedUpdates.js): one
 * line in the app's notices, which stays until read, naming the show and the episode. The rest of the app is loaded when the
 * line is needed, so the list clients that call this do not depend on it at load.
 * @param {'AniList' | 'MyAnimeList'} site
 * @param {{ type: string, mediaId: number, variables?: Record<string, any> }} mutation the dropped change
 * @param {{ outdated?: boolean }} [why] `outdated`: not refused, the list had moved on (mutationqueue.js)
 */
import { droppedNotice, outdatedNotice } from './refusedUpdates.js'

export async function tellDroppedUpdate (site, mutation, { outdated = false } = {}) {
  try {
    const [{ queueNotification }, { cache }] = await Promise.all([import('@/modules/notification/manager.js'), import('@/modules/cache.js')])
    // AniList's queue is keyed by the AniList id; MyAnimeList's by its own, with the AniList id beside it.
    const anilistId = Number(site === 'AniList' ? mutation?.mediaId : mutation?.variables?.id) || null
    const media = anilistId ? cache.getMedia(anilistId) : null
    const show = media?.title?.userPreferred || media?.title?.english || media?.title?.romaji || null
    const { title, message } = outdated ? outdatedNotice({ site, show, status: mutation?.variables?.status }) : droppedNotice({ site, type: mutation?.type, show, episode: mutation?.variables?.episode ?? null })
    queueNotification({
      ...(anilistId ? { id: anilistId } : {}),
      title,
      message,
      icon: media?.coverImage?.medium,
      iconXL: media?.coverImage?.extraLarge,
      timestamp: Math.floor(Date.now() / 1000),
      format: media?.format,
      ...(anilistId ? { click_action: 'VIEW', button: [{ text: 'View Anime', activation: `shiro://anime/${anilistId}` }], activation: { type: 'protocol', launch: `shiro://anime/${anilistId}` } } : {})
    })
  } catch {
    // The notice could not be made: the change is dropped all the same (it was refused for 7 days).
  }
}
