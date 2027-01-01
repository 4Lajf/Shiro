import { malDubs } from '@/modules/anime/animedubs.js'

/**
 * The dubbed shows, for "Dubbed only". The list that did not load at start is asked for again here; without one there is no answer, as
 * every show would pass for a dubbed one.
 * @returns {Promise<{ dubbed: number[] }>}
 */
export async function loadedDubs () {
  let lists = await Promise.resolve(malDubs.dubLists.value).catch(() => null)
  if (!Array.isArray(lists?.dubbed)) {
    lists = await malDubs.getMALDubs().catch(() => null)
    if (!Array.isArray(lists?.dubbed)) throw new Error('The list of dubbed shows is not answering.')
    malDubs.dubLists.value = Promise.resolve(lists)
  }
  return lists
}
