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
import { heldSpan, ownEpisode, playsEpisode } from './player/playedFile.js'

/**
 * @typedef {{ media?: { episode?: number | string | null, media?: { id?: number } | null } | null, fileHash?: string }} PlayFile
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
    const numbered = result.filter((f) => sameShow(f) && (Number.isFinite(f.media?.episode) || heldSpan(f.media)))
    const hit = numbered.find((f) => ownEpisode(f.media) === episode) || numbered.find((f) => playsEpisode(f.media, episode))
    if (hit) return { file: hit }
    if (result.length > 1 && numbered.length) return { file: null, missing: episode }
  }

  const byGuess = Number.isFinite(guessEpisode) && (result.find((f) => playsEpisode(f.media, guessEpisode)) || result.find((f) => playsEpisode(f.media, 1)))
  return { file: byGuess || result[0] || null }
}

/**
 * The file of the open release that is an episode of a show, or undefined. What a file was found to be goes before the number in its name:
 * a later season numbered on from the first has its episode 1 in the file named 13.
 * @param {PlayFile[]} files @param {{ id?: number, episodes?: number | null } | null | undefined} media @param {number | null | undefined} episode
 * @param {number | null | undefined} playingEpisode the episode that plays now
 */
export function openFileOf (files, media, episode, playingEpisode) {
  const ofShow = files.filter((f) => f.media?.media?.id === media?.id)
  // A file known to be this episode (the server's proof, or the viewer's own choice for it) before any name is read: episode 7
  // of a show released five to a file is in the file named 02 (joinedFile.js).
  const proven = provenFileOf(files.map((f) => f.media), media?.id, episode)
  const isOnly = media?.episodes === 1 || (!media?.episodes && (episode === 1 || !episode) && (playingEpisode === 1 || !playingEpisode)) // movie check
  return (proven && files.find((f) => f.media === proven)) ||
    ofShow.find((f) => ownEpisode(f.media) === episode) || ofShow.find((f) => playsEpisode(f.media, episode)) ||
    ofShow.find((f) => isOnly || (f.media.episode == null && Number(f.media.parseObject?.episode_number || 0) === episode))
}

/** The viewer's notice for `{ missing }`: plain words, what to do next. @param {number} episode */
export function missingEpisodeNotice (episode) {
  return {
    title: `Episode ${episode} isn't in this download`,
    description: 'It is paused. Choose another one for this episode.'
  }
}
