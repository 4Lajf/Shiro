/**
 * The name of a list, as Settings and the list pages call it, for a list's code (AniList's `MediaListStatus`). The coloured
 * circle on a card had the raw code as its hover text ("CURRENT"); a viewer reads the list's name.
 */
const NAMES = Object.freeze({
  CURRENT: 'Watching',
  PLANNING: 'Planning',
  COMPLETED: 'Completed',
  PAUSED: 'Paused',
  DROPPED: 'Dropped',
  REPEATING: 'Rewatching'
})

/**
 * @param {unknown} status a list's code
 * @returns {string | undefined} the list's name; undefined for a code with no name here (no hover text is better than a code)
 */
export function listStatusName (status) {
  return typeof status === 'string' && Object.hasOwn(NAMES, status) ? NAMES[/** @type {keyof typeof NAMES} */ (status)] : undefined
}
