/**
 * How a show with an episode 0 is numbered, in one place. There are two ways to count:
 * - the show's own numbers, on its files and everywhere the app names an episode to play, download or look for: 0 is the prologue;
 * - AniList's count, which has the prologue as its first: the list's progress, the aired count, the air dates, and the release index
 *   (its episodes are AniList's schedule's, so it has no 0 and keeps the prologue under 1).
 * `fileEpisode` and `listEpisode` go from one to the other, where such a value comes in or goes out. For any other show both are the same.
 * After 5 counted the next is episode 5, not 6.
 */

/** @type {Map<number, { has: boolean, at: number }>} */
const known = new Map()
/** @type {Map<number, Promise<void>>} */
const asking = new Map()
/** A show found to have none is looked at again after this (its first lookup can have failed unseen), as MediaHandler does. */
const ASK_AGAIN_MS = 30 * 60_000

/** @param {unknown} progress the episodes the list counts as watched @param {boolean} hasZero the show has an episode 0 */
export const episodeToGoOnWith = (progress, hasZero) => Math.max(0, Number(progress) || 0) + (hasZero ? 0 : 1)

/** Whether a show is known to have an episode 0. Not known yet reads as none. @param {unknown} mediaId */
export const hasEpisodeZero = (mediaId) => known.get(Number(mediaId))?.has === true

/** AniList's count of an episode as the show's own number: -1 for "none watched" of a show with an episode 0. @param {unknown} count @param {unknown} mediaId */
export const fileEpisode = (count, mediaId) => Number(count) - (hasEpisodeZero(mediaId) ? 1 : 0)

/** An episode as AniList and the release index count it. Episode 0 is the first there, known or not. @param {unknown} episode @param {unknown} mediaId */
export const listEpisode = (episode, mediaId) => Number(episode) + (hasEpisodeZero(mediaId) || Number(episode) === 0 ? 1 : 0)

/** The number a show starts at. @param {unknown} mediaId */
export const firstEpisode = (mediaId) => hasEpisodeZero(mediaId) ? 0 : 1

/**
 * A card's next episode as the show is known to be numbered now: a card made before that was known (`isFromZero`) is one too high.
 * @param {{ media?: { id?: number }, nextEpisode?: number | null, isFromZero?: boolean, handoff?: any } | null | undefined} card
 * @returns {number | null}
 */
export function cardEpisode (card) {
  if (card?.nextEpisode == null) return null
  return Number(card.nextEpisode) - (card.isFromZero === false && !card.handoff && hasEpisodeZero(card.media?.id) ? 1 : 0)
}

let version = 0
/** @type {Set<(version: number) => void>} */
const readers = new Set()
/** A store that changes when a show is found to have an episode 0: an answer can come after what it numbers is drawn. */
export const episodeZeroVersion = {
  /** @param {(version: number) => void} run */
  subscribe (run) {
    readers.add(run)
    run(version)
    return () => { readers.delete(run) }
  }
}

/** A show found to have one keeps it: a later "none" can be a lookup that failed. @param {unknown} mediaId @param {unknown} has */
export function noteEpisodeZero (mediaId, has) {
  const id = Number(mediaId)
  if (!(id > 0) || hasEpisodeZero(id)) return
  known.set(id, { has: !!has, at: Date.now() })
  if (!has) return
  version++
  for (const run of [...readers]) run(version)
}

/** The lookup the app makes, with the show's whole data where it is held: a list's own copy can lack what tells. @param {any} media */
async function askApp (media) {
  const [{ hasZeroEpisode }, { cache }] = await Promise.all([import('@/modules/anime/anime.js'), import('@/modules/cache.js')])
  const held = cache.getMedia(media.id)
  return hasZeroEpisode(held?.id ? held : media)
}

/**
 * Finds out which of these shows have an episode 0 (anime.js `hasZeroEpisode`), for `hasEpisodeZero`. Waits at most `waitMs`: a
 * slow answer is noted when it comes and never holds up a page.
 * @param {any[]} medias @param {{ ask?: (media: any) => Promise<unknown>, waitMs?: number }} [o]
 * @returns {Promise<void>}
 */
export async function learnEpisodeZero (medias, { ask = askApp, waitMs = 2000 } = {}) {
  const asked = []
  for (const media of medias || []) {
    const id = Number(media?.id)
    const seen = known.get(id)
    if (!(id > 0) || seen?.has || (seen && Date.now() - seen.at < ASK_AGAIN_MS)) continue
    if (!asking.has(id)) asking.set(id, Promise.resolve().then(() => ask(media)).then((has) => noteEpisodeZero(id, has)).catch(() => {}).finally(() => asking.delete(id)))
    asked.push(asking.get(id))
  }
  if (!asked.length) return
  let timer
  await Promise.race([Promise.all(asked), new Promise((resolve) => { timer = setTimeout(resolve, waitMs) })])
  clearTimeout(timer)
}
