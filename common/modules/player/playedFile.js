/**
 * Which episode a playing file is, and whether what the player shows ("now playing") is about that file yet: a file's title is
 * looked up after it starts, so for a moment the two are of different episodes. Pure: no store.
 */
import { provenSpan, recordSpan, spanHolds } from '../anime/joinedFile.js'

/**
 * The episodes a file holds when it is known to hold several: proven (joinedFile.js), or stated by its name ("- 03-04"), which the
 * resolver writes as `episode: '3 ~ 4'`. Null for a file of one episode, and for a range only guessed from its length.
 * @param {any} fileMedia @returns {{ first: number, last: number } | null}
 */
export function heldSpan (fileMedia) {
  const named = typeof fileMedia?.episode === 'string' && fileMedia.episode.match(/^(\d+) ~ (\d+)$/)
  return recordSpan(fileMedia) || (named ? provenSpan({ first: named[1], last: named[2] }) : null)
}

/** Whether a file is a special nobody has placed yet (library/folderSeason.js): none of its show's episodes, so never what plays next by itself. @param {any} file */
export const isUnplacedSpecial = (file) => !!file?.media?.isSpecial && !file.media.media?.id

/** The episode a file is filed under: of several its name states, the first. Any other value stays as it is. @param {any} fileMedia */
export function ownEpisode (fileMedia) {
  return typeof fileMedia?.episode === 'string' ? heldSpan(fileMedia)?.first ?? fileMedia.episode : fileMedia?.episode
}

/** Whether a file is this episode, or holds it among others. @param {any} fileMedia @param {number | null | undefined} episode */
export const playsEpisode = (fileMedia, episode) => ownEpisode(fileMedia) === episode || spanHolds(heldSpan(fileMedia), episode)

/**
 * The episode of a file, as "now playing" counts it: 0 for a prologue, null when none is known.
 * @param {{ episode?: any, parseObject?: any } | null | undefined} fileMedia @param {boolean} [zeroEpisode] the show has an episode 0
 * @returns {number | null}
 */
export function playedEpisode (fileMedia, zeroEpisode = false) {
  const episode = ownEpisode(fileMedia)
  const number = Number(episode || fileMedia?.parseObject?.episode_number)
  return number === 0 || (zeroEpisode && !episode) ? 0 : (number || null)
}

/**
 * Whether "now playing" is about this file. Until it is, the file's position says nothing about the episode shown.
 * @param {any} shown "now playing" @param {any} file
 */
export function isAbout (shown, file) {
  const own = file?.media
  return Boolean(own?.media?.id) && own.media.id === shown?.media?.id && playedEpisode(own, shown.zeroEpisode) === (shown.episode ?? null)
}
