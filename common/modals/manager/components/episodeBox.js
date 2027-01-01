/**
 * The "Ep" box of a file in the File Manager (FileCard.svelte): what it shows, and what the viewer typed in it. Pure.
 */

/** A file's episode: the one it is set to, a prologue's 0 included, else the one in its name. @param {any} media the file's `media` */
export const episodeOf = (media) => media?.episode ?? media?.parseObject?.episode_number

/** What the box shows: a number, a run as text ("1~2"), or nothing. @param {any} media the file's `media` */
export function shownEpisode (media) {
  const { episode, episodeRange } = media || {}
  const text = episodeRange ? `${episodeRange.first}~${episodeRange.last}` : Array.isArray(episode) ? `${episode[0]}~${episode[1]}` : episode
  return /^\d+$/.test(text) ? Number(text) : text
}

/** @param {unknown} text @returns {{ episode: number } | { episodeRange: { first: number, last: number } } | null} null: no episode in it */
function readEpisode (text) {
  const value = String(text ?? '').replace(/,/g, '.').replace(/[^0-9.~-]/g, '').replace(/[~-]+/g, '~').replace(/^\.+|\.+$/g, '')
  if (/^\d+(\.\d+)?$/.test(value)) return { episode: Number(value) }
  const [, first, last] = /^(\d+)~(\d+)$/.exec(value) || []
  return Number(last) ? { episodeRange: { first: Number(first), last: Number(last) } } : null
}

/**
 * What the viewer typed in the box, or null when there is nothing to save: it was only walked over, emptied, holds no number, or holds
 * what the file has already.
 * @param {unknown} text @param {any} media the file's `media`
 */
export function typedEpisode (text, media) {
  const typed = readEpisode(text)
  return typed && JSON.stringify(typed) !== JSON.stringify(readEpisode(shownEpisode(media))) ? typed : null
}
