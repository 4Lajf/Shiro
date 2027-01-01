/**
 * The show a link, a notification or the Inbox names, and the viewer's words for each way it cannot be opened: the click did nothing
 * and said nothing. One rule for AniList's and MyAnimeList's numbers: a show the adult setting hides stays closed, but for one on the
 * viewer's own list.
 */
import { toast } from 'svelte-sonner'
import { mediaCache } from '@/modules/cache.js'
import { settings } from '@/modules/settings.js'
import { status } from '@/modules/networking.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'

const WHY = {
  offline: 'You are offline, and Shiro has not loaded this show before. Connect to the internet and try again.',
  unanswered: 'AniList is not answering right now. Try again in a few minutes.',
  unknown: 'This show could not be found on AniList.',
  hidden: 'Your Adult content setting hides this show. You can change it in Settings, under Interface.'
}

/** Whether the adult setting hides a show, as the searches leave it out (anilist.js). @param {any} media */
const isHidden = (media) => !media.mediaListEntry &&
  ((settings.value.adult === 'none' && !!media.isAdult) || (settings.value.adult !== 'hentai' && !!media.genres?.includes('Hentai')))

/**
 * @param {number | string} id @param {boolean} [isMal] `id` is MyAnimeList's number
 * @returns {Promise<any | null>} the show; null when it cannot be opened, which the viewer was told
 */
export async function showToOpen (id, isMal = false) {
  const number = Number(/^\/*(\d+)(?:[/?#]|$)/.exec(String(id ?? '').trim())?.[1])
  let media = null
  let why = 'unknown'
  if (number > 0) {
    const held = mediaCache.value || {}
    media = (isMal ? Object.values(held).find((show) => show?.idMal === number) : held[number]) || null
    if (!media && status.value === 'offline') why = 'offline'
    else if (!media) {
      // Not the stored answer: it only points at a show the app no longer holds.
      const res = await Promise.resolve(anilistClient.searchIDSingle({ ...(isMal ? { idMal: number } : { id: number }), skipCache: true })).catch(() => null)
      const found = res?.data?.Media
      media = found?.id ? mediaCache.value?.[found.id] || found : null // the one held has the viewer's own entry too
      const isUnknown = res?.errors?.some((error) => Number(error?.status) === 404 || /not found/i.test(error?.message || ''))
      if (!isUnknown) why = status.value === 'offline' ? 'offline' : 'unanswered'
    }
    if (media && !isHidden(media)) return media
    if (media) why = 'hidden'
  }
  toast.error('Could not open this show', { description: WHY[why], duration: 9_000, always: true })
  return null
}
