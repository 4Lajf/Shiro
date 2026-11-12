/**
 * Which file of a release the player starts on (MediaHandler.svelte `handleFiles`).
 *
 * Order: the file the viewer pinned (download list), then the file for the episode they asked for (the release list, a feed,
 * AutoGrab), then the old guesses (their list progress, episode 1, the first file). The asked episode is not skipped when the
 * server has not proven its file: One Piece 435 played from the "[Koten Gars] One Piece - Season 13 {S19 - Whole Cake}" pack
 * once opened episode 783.
 *
 * When the asked episode is known and the release is a pack whose files read as other episodes only, nothing is guessed: the
 * answer is `{ missing }` and the player says the episode isn't in this release. A single file, a release whose files carry no
 * episode numbers, or a play with no asked episode (opening a pack to browse it) keeps the old guesses.
 * The player then pauses that release's download (nothing plays, so nothing should download).
 */
import { provenFileOf } from './anime/joinedFile.js'

/**
 * @typedef {{ media?: { episode?: number | null, media?: { id?: number } | null } | null, fileHash?: string }} PlayFile
 * @param {{
 *   result: PlayFile[],
 *   videoFiles?: PlayFile[],
 *   pinned?: PlayFile | null,
 *   wantHash?: string,
 *   asked?: { mediaId?: number | null, episode?: number | null } | null,
 *   guessEpisode?: number | null
 * }} o
 * @returns {{ file: PlayFile | null, missing?: undefined } | { file: null, missing: number }}
 */
export function pickPlaybackFile ({ result, videoFiles = [], pinned = null, wantHash = '', asked = null, guessEpisode = null }) {
  if (pinned && (result.includes(pinned) || videoFiles.includes(pinned))) return { file: pinned }
  const hashed = wantHash ? result.find((f) => f.fileHash === wantHash) : null
  if (hashed) return { file: hashed }

  const episode = Number.isFinite(asked?.episode) ? Number(asked.episode) : null
  if (episode != null && !pinned && !wantHash) {
    const sameShow = (f) => !asked.mediaId || !f.media?.media?.id || f.media.media.id === asked.mediaId
    // The file known to be the episode (the server's proof, or the viewer's own choice) before any number read off a name: in
    // a release of five episodes to a file, episode 6 is in the file named 02, and the file named 06 holds 26 to 30.
    const known = asked.mediaId ? provenFileOf(result.map((f) => f.media).filter(Boolean), asked.mediaId, episode) : null
    const proven = known && result.find((f) => f.media === known)
    if (proven) return { file: proven }
    const numbered = result.filter((f) => sameShow(f) && Number.isFinite(f.media?.episode))
    const hit = numbered.find((f) => Number(f.media.episode) === episode)
    if (hit) return { file: hit }
    if (result.length > 1 && numbered.length) return { file: null, missing: episode }
  }

  const byGuess = Number.isFinite(guessEpisode) && (result.find((f) => f.media?.episode === guessEpisode) || result.find((f) => f.media?.episode === 1))
  return { file: byGuess || result[0] || null }
}

/** The viewer's notice for `{ missing }`: plain words, what to do next. @param {number} episode */
export function missingEpisodeNotice (episode) {
  return {
    title: `Episode ${episode} isn't in this download`,
    description: 'It is paused. Choose another one for this episode.'
  }
}
