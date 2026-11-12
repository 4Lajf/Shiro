/**
 * The show and episode a download was played for, written when Play is pressed, before any of its files is known (torrent.js
 * `add`). It is a guess: the release may not hold that episode at all, and the guess then stood for as long as the download
 * was listed, so the episode showed as downloaded and "download next" skipped it (audit row A24; owner 2026-11-11: "doing
 * anything as final is scary maybe we should likmit those cases to minimum, across the whole app?").
 *
 * Once the download's files are identified the guess is checked against them, and dropped when they refute it. Refuted means,
 * narrowly: every video file of the download was identified, each as an episode of the SAME show the guess names, each with a
 * plain episode number, and none of them is the guessed episode. Anything less sure keeps the guess: a file that could not be
 * identified could be the episode, and files identified as another show say nothing about this one's numbering (a second
 * season numbered on from the first).
 *
 * Never touched: a mapping the viewer set themselves (`locked`), and one read from the files (`parseObject`).
 *
 * Pure. Used by animehash.js `dropRefutedPlayGuess`; test: scripts/nothing-final-small-selftest.mjs.
 */

const plainEpisode = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))

/**
 * @param {{ mediaId?: number | null, episode?: number | string | null, locked?: boolean, parseObject?: any } | null | undefined} guess the
 *   download's own entry
 * @param {Array<{ mediaId?: number | null, episode?: number | string | null, episodeRange?: any, failed?: boolean }> | null | undefined} files
 *   its identified files
 * @param {number} videoCount how many video files the download has
 * @returns {boolean}
 */
export function playGuessRefuted (guess, files, videoCount) {
  if (!guess || guess.locked || guess.parseObject || guess.mediaId == null || !plainEpisode(guess.episode)) return false
  const list = Array.isArray(files) ? files : []
  if (!list.length || !(Number(videoCount) > 0) || list.length < Number(videoCount)) return false
  const sure = list.every((file) => file && !file.failed && !file.episodeRange && file.mediaId === guess.mediaId && plainEpisode(file.episode))
  if (!sure) return false
  return !list.some((file) => Number(file.episode) === Number(guess.episode))
}
