/**
 * "Wrong show…" in the Library (owner 2026-11-12, on files the Library lists under a show they are not: "so what about it should
 * we do something as according to the mission and goals of this app"): the words, and the small rules of the screens. What the
 * viewer's answer does to the Library's store is diskMap.js (`setShowByViewer`, `setShowAutomatically`); the screens are opened by
 * wrongShowFlow.js. Pure: nothing here reads app state.
 */
import { holdsEpisode } from '../anime/joinedFile.js'

/** The item in the Library's episode menu, and what its hover text says about how long the answer holds. */
export const WRONG_SHOW = 'Wrong show…'
export const WRONG_SHOW_TIP = 'Stays until the file is moved, renamed or replaced.'
/** The undo, shown on a file the viewer matched. */
export const MATCH_AGAIN = 'Match automatically again'
/** The first window's heading (the series picker), and the second's (the episode grid). */
export const WHICH_SHOW = 'Which show is this file?'
export const WHICH_EPISODE = 'Which episode is this?'
/** After the undo. */
export const MATCHING_AGAIN = 'Shiro will match this file by itself again.'
/** The button on the line after the answer. */
export const UNDO = 'Undo'
/** Said in the window before the answer: how long the answer holds (coordinator's wording, 2026-11-12). */
export const MOVE_NOTE = 'If you move or rename this file later, Shiro matches it again by itself.'

/** The Library's standing line for the files the viewer placed. @param {number} count */
export function placedCountLabel (count) {
  return `Files you placed yourself: ${Number(count) || 0}`
}

/**
 * Under a placed file's name in that list: where the viewer put it.
 * @param {{ showName?: string, episode?: number | null }} o `showName`: '' when the app does not hold that show's name
 */
export function placedUnderLine ({ showName = '', episode = null } = {}) {
  const name = String(showName || '').trim() || 'a show that is not loaded yet'
  return Number.isInteger(episode) && episode >= 0 ? `Listed under ${name}, episode ${episode}` : `Listed under ${name}`
}

/**
 * Said before the answer when the chosen show is on none of the viewer's lists: the Library has a card only for shows on a
 * list, so the file would be listed nowhere (it stays on disk).
 * @param {string} showName
 */
export function notOnListLine (showName) {
  return `${String(showName || '').trim() || 'This show'} is not on your list. The Library lists only shows on your list, so this file will not appear until it is.`
}

/**
 * The files on this disk the Library lists as that episode of the card's show.
 * @param {{ files?: Array<{ path?: string, episode?: number }> } | null | undefined} card @param {unknown} episode
 * @returns {string[]}
 */
export function episodePaths (card, episode) {
  const ep = Number(episode)
  if (!Number.isFinite(ep)) return []
  return (card?.files || []).filter((file) => file?.path && (Number(file.episode) === ep || holdsEpisode(file, ep))).map((file) => String(file.path))
}

/** A file's own name, without its folders. @param {unknown} path */
export function fileName (path) {
  return String(path || '').split(/[\\/]/).filter(Boolean).pop() || ''
}

/**
 * What to put in the picker's search box: the show's name as the file name states it, roughly. The group and the details in
 * brackets, the episode number and what follows it, and the extension are left out; the viewer can type over it.
 * @param {unknown} path
 */
export function titleFromPath (path) {
  let name = fileName(path).replace(/\.[a-z0-9]{2,4}$/i, '')
  name = name.replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ').replace(/[._]+/g, ' ')
  // The episode marker and everything after it: " - 05", "S01E05", "E05", "Episode 5", "#05", a bare number at the end.
  name = name.replace(/\s+-\s+\d{1,4}(v\d)?(\s.*)?$/i, ' ').replace(/\bS\d{1,2}\s*E\d{1,4}\b.*$/i, ' ').replace(/\b(E|EP|Episode)\s*\d{1,4}\b.*$/i, ' ').replace(/#\d{1,4}\b.*$/, ' ').replace(/\s\d{1,4}(v\d)?\s*$/i, ' ')
  name = name.replace(/\b(2160p|1080p|720p|480p|BD|BluRay|WEB|WEBRip|HEVC|x26[45]|AAC|FLAC)\b.*$/i, ' ')
  return name.replace(/\s+/g, ' ').replace(/[\s-]+$/, '').trim()
}

/**
 * The checkbox beside the episode grid: a wrong match usually takes a whole folder.
 * @param {number} count how many other files @param {string} showName the show they are listed under now
 */
export function alsoLabel (count, showName) {
  const n = Number(count) || 0
  if (n < 1) return ''
  return `Also the other ${n} file${n === 1 ? '' : 's'} in this folder listed under ${String(showName || '').trim() || 'the same show'}`
}

/**
 * Said in the window when the Library lists more than one file as this episode: the answer moves them all, and the window's
 * heading names only the first (seen in a look, 2026-11-12: a second file of the same episode, in another folder, went along
 * unannounced). Up to three are named; '' when the episode has one file.
 * @param {string[]} otherNames the other files' names
 */
export function sameEpisodeLine (otherNames) {
  const names = (Array.isArray(otherNames) ? otherNames : []).map((name) => String(name || '').trim()).filter(Boolean)
  if (!names.length) return ''
  if (names.length === 1) return `Your answer also moves ${names[0]}: it is listed as this episode too.`
  const more = names.length - 3
  return `Your answer also moves ${names.length} other files listed as this episode: ${names.slice(0, 3).join(', ')}${more > 0 ? ` and ${more} more` : ''}.`
}

/**
 * The line after the viewer's answer.
 * @param {{ showName?: string, episode?: number | null, files?: number }} o `files`: how many files moved in all
 */
export function listedLine ({ showName = '', episode = null, files = 1 } = {}) {
  const name = String(showName || '').trim() || 'the show you chose'
  if (Number(files) > 1) return `${files} files are now listed under ${name}.`
  return Number.isInteger(episode) && episode >= 0 ? `Listed under ${name}, episode ${episode}.` : `Listed under ${name}.`
}
