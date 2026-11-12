// The app's own part of a download card's episode rows. torrentEpisodes.js is shared with the release index server and copied
// from it byte for byte (scripts/shared-with-server.json); what only the app's cards use lives here.
import { isEpisodeNumber } from './torrentEpisodes.js'
import { recordSpan } from './anime/joinedFile.js'

/**
 * A card's rows with what a joined file holds: a row whose file the server proved to hold several catalogue episodes gets that
 * `span` (anime/joinedFile.js). The row's `episode` stays the first of them (`mergeEpisodeRows` takes the proven record's).
 * @param {any[]} rows effective rows (`episodeRowsForCard`) @param {any[] | null | undefined} mappingFiles the download's file records
 */
export function rowsWithSpans (rows, mappingFiles) {
  const spans = new Map()
  for (const file of Array.isArray(mappingFiles) ? mappingFiles : []) {
    const span = file?.fileHash ? recordSpan(file) : null
    if (span) spans.set(String(file.fileHash), span)
  }
  const list = Array.isArray(rows) ? rows : []
  if (!spans.size) return list
  return list.map((row) => (row?.fileHash && spans.has(String(row.fileHash)) ? { ...row, span: spans.get(String(row.fileHash)) } : row))
}

/** The episodes a row holds: its span's, else its one episode, else none. @param {any} row @returns {number[]} */
export function rowEpisodes (row) {
  if (row?.span) return Array.from({ length: row.span.last - row.span.first + 1 }, (_, i) => row.span.first + i)
  return isEpisodeNumber(row?.episode) ? [Number(row.episode)] : []
}

const two = (n) => String(n).padStart(2, '0')

/**
 * A file's own line in a card's list: "ep 07"; "ep 06 ~ 10" for a file that holds several; its name when no episode is known.
 * @param {any} row
 */
export function rowLabel (row) {
  if (row?.span) return `ep ${two(row.span.first)} ~ ${two(row.span.last)}`
  if (row?.episode != null) return `ep ${two(row.episode)}`
  const name = String(row?.name || '')
  return name.length > 42 ? `${name.slice(0, 41)}…` : name
}

/** The same in a sentence: "episode 7", "episodes 6 to 10", or the file's name. @param {any} row */
export function rowSaid (row) {
  if (row?.span) return `episodes ${row.span.first} to ${row.span.last}`
  return row?.episode != null ? `episode ${row.episode}` : String(row?.name || '')
}

/**
 * The episode badge of a download card when its mapping names no episode: the wanted episodes of the card's own show.
 *
 * A pack can hold files of several shows; a row carries its show once its file is identified (`mergeEpisodeRows`). Episodes of
 * another show are left out: a range across shows named episodes that are not there ("Elfen Lied 2 ~ 3" for a pack holding
 * Elfen Lied 03 and Katanagatari 02, seen 2026-11-10). One episode gives its number; a run gives "first ~ last"; episodes that
 * do not follow each other are listed ("1, 5"), and more than four of those fall back to "first ~ last". A file that holds
 * several episodes counts with all of them (`rowsWithSpans`): one such file gives "6 ~ 10".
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
    .flatMap(rowEpisodes))].sort((a, b) => a - b)
  if (!numbers.length) return ''
  if (numbers.length === 1) return String(numbers[0])
  const run = numbers.every((n, i) => i === 0 || n === numbers[i - 1] + 1)
  if (!run && numbers.length <= 4) return numbers.join(', ')
  return `${numbers[0]} ~ ${numbers[numbers.length - 1]}`
}
