// The app's own part of a download card's episode rows. torrentEpisodes.js is shared with the release index server and copied
// from it byte for byte (scripts/shared-with-server.json); what only the app's cards use lives here.
import { isEpisodeNumber } from './torrentEpisodes.js'

/**
 * The episode badge of a download card when its mapping names no episode: the wanted episodes of the card's own show.
 *
 * A pack can hold files of several shows; a row carries its show once its file is identified (`mergeEpisodeRows`). Episodes of
 * another show are left out: a range across shows named episodes that are not there ("Elfen Lied 2 ~ 3" for a pack holding
 * Elfen Lied 03 and Katanagatari 02, seen 2026-11-10). One episode gives its number; a run gives "first ~ last"; episodes that
 * do not follow each other are listed ("1, 5"), and more than four of those fall back to "first ~ last".
 *
 * @param {any[]} rows effective rows (`mergeEpisodeRows`)
 * @param {unknown} mediaId the card's show
 * @returns {string}
 */
export function rowEpisodeLabelFor (rows, mediaId) {
  const own = Number(mediaId)
  const numbers = [...new Set((Array.isArray(rows) ? rows : [])
    .filter((row) => row?.wanted && isEpisodeNumber(row.episode))
    .filter((row) => row.mediaId == null || !Number.isFinite(own) || own <= 0 || Number(row.mediaId) === own)
    .map((row) => Number(row.episode)))].sort((a, b) => a - b)
  if (!numbers.length) return ''
  if (numbers.length === 1) return String(numbers[0])
  const run = numbers.every((n, i) => i === 0 || n === numbers[i - 1] + 1)
  if (!run && numbers.length <= 4) return numbers.join(', ')
  return `${numbers[0]} ~ ${numbers[numbers.length - 1]}`
}
