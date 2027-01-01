/**
 * Play an episode from its file on this computer: one the torrent engine does not hold (a finished Usenet download, a file in a
 * Library folder). A "ready to watch" note of such a file carries `saved` and, when known, `savedPath` (notify.js), and its button
 * `saved=1` (the main process's protocol.js).
 */
import { cache } from '@/modules/cache.js'
import { libraryDiskMap } from '@/modules/library/diskMap.js'
import { episodeInMap } from '@/modules/library/diskMapVerify.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:saved')

/**
 * @param {{ mediaId: number, episode: number, path?: string | null }} of `path`: where the file was saved; the Library's list is asked
 *   when it is not known, or the file is no longer there
 * @returns {Promise<boolean>} whether it plays; on false the caller opens the episode's downloads window as usual
 */
export async function playSavedEpisode ({ mediaId, episode, path = null }) {
  if (!mediaId || episode == null) return false
  const listed = Object.entries(libraryDiskMap.value || {})
    .filter(([file, entry]) => episodeInMap({ [file]: entry }, mediaId, episode))
    .map(([file]) => file)
  const files = [...new Set([...(path ? [path] : []), ...listed])]
  if (!files.length) return false
  const media = cache.getMedia(mediaId) || await cache.requestMedia(mediaId).catch(() => null)
  const { openLocalVideoInShiro } = await import('@/modules/syncplay/session.js')
  for (const file of files) {
    const res = await openLocalVideoInShiro(file, { media, episode: Number(episode), noPicker: true })
    if (res?.ok) return true
    debug('a saved episode did not open', res?.code || res?.error)
  }
  return false
}
