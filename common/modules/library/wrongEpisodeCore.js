/**
 * "Wrong episode: get another download" (owner 2026-11-13: "An entry in the right-click menu (not a button on every row) that
 * reports it and takes the next download."): the words and the small rules. Pure: nothing here reads app state.
 *
 * A mark says "this download is not that episode of that show". It is kept on this install only. A marked download:
 *   - is never taken for that episode again (the next pick is asked for without it, by hand or by itself);
 *   - no longer counts as that episode (the Library, a play of the episode, "is it already here");
 *   - is not deleted and its stored records are not changed: taking the mark off puts everything back as it was.
 *
 * Marks: { "<show id>:<episode>": { "<download>": { at, name, paths } } }, `paths` being the files the Library listed as that
 * episode inside the download when it was marked (they leave the Library's list and are not listed as it again).
 */
import { heldEpisodes } from '../anime/joinedFile.js'

/** The entry in the Library's episode menu and in a download's "More" menu, and the way back on a marked download. */
export const WRONG_EPISODE = 'Replace wrong episode'
export const WRONG_EPISODE_HINT = 'Pauses & skips this release, then grabs another'
export const NOT_WRONG = 'Not the wrong episode after all'

const keyOf = (mediaId, episode) => `${Number(mediaId)}:${Number(episode)}`
const hashOf = (hash) => String(hash || '').trim().toLowerCase()
const valid = (mediaId, episode) => Number.isInteger(Number(mediaId)) && Number(mediaId) > 0 && Number.isFinite(Number(episode)) && Number(episode) >= 0

/**
 * @typedef {Record<string, Record<string, { at: number, name?: string, paths?: string[] }>>} WrongMarks
 */

/**
 * @param {WrongMarks | null | undefined} marks
 * @param {{ mediaId: number, episode: number, hash: string, name?: string, paths?: string[], at?: number }} mark
 * @returns {WrongMarks} a new object; the same marks when the mark is not a valid one
 */
export function addMark (marks, { mediaId, episode, hash, name = '', paths = [], at = Date.now() } = /** @type {any} */ ({})) {
  const h = hashOf(hash)
  if (!h || !valid(mediaId, episode)) return { ...(marks || {}) }
  const key = keyOf(mediaId, episode)
  return { ...(marks || {}), [key]: { ...(marks?.[key] || {}), [h]: { at, ...(name ? { name: String(name) } : {}), ...(paths?.length ? { paths: paths.map(String) } : {}) } } }
}

/**
 * @param {WrongMarks | null | undefined} marks @param {{ mediaId: number, episode: number, hash: string }} mark
 * @returns {WrongMarks} a new object without that mark
 */
export function removeMark (marks, { mediaId, episode, hash } = /** @type {any} */ ({})) {
  const next = { ...(marks || {}) }
  const key = keyOf(mediaId, episode)
  if (!next[key]) return next
  const rest = { ...next[key] }
  delete rest[hashOf(hash)]
  if (Object.keys(rest).length) next[key] = rest
  else delete next[key]
  return next
}

/** Whether that download is marked as not that episode. */
export function isMarked (marks, hash, mediaId, episode) {
  const h = hashOf(hash)
  return !!(h && marks?.[keyOf(mediaId, episode)]?.[h])
}

/** The downloads marked as not that episode. @returns {string[]} */
export function markedHashes (marks, mediaId, episode) {
  return Object.keys(marks?.[keyOf(mediaId, episode)] || {})
}

/** What a download is marked as not being. @returns {Array<{ mediaId: number, episode: number }>} */
export function marksOf (marks, hash) {
  const h = hashOf(hash)
  const out = []
  if (!h) return out
  for (const [key, byHash] of Object.entries(marks || {})) {
    if (!byHash?.[h]) continue
    const [mediaId, episode] = key.split(':').map(Number)
    out.push({ mediaId, episode })
  }
  return out.sort((a, b) => a.mediaId - b.mediaId || a.episode - b.episode)
}

/**
 * A download's stored record as the Library may count it: without the episodes it is marked as not being. The stored record
 * itself is not changed (a copy is returned when something is left out). A file that holds several episodes and is marked for
 * one of them counts for none of them: the viewer said the file is not what it was taken for.
 * @param {WrongMarks | null | undefined} marks @param {string} hash the download
 * @param {any} item its record: { mediaId, episode, files: [{ mediaId, episode, span }] }
 */
export function withoutMarked (marks, hash, item) {
  if (!item || !marksOf(marks, hash).length) return item
  const wrong = (mediaId, episodes) => episodes.some((ep) => isMarked(marks, hash, mediaId, ep))
  const strip = (record) => {
    const { episode, episodeRange, span, joined, ...rest } = record
    return rest
  }
  let changed = false
  let next = item
  if (item.mediaId != null && wrong(item.mediaId, heldEpisodes(item))) {
    next = strip(item)
    changed = true
  }
  if (Array.isArray(item.files) && item.files.length) {
    const files = item.files.map((file) => {
      if (file?.mediaId == null || !wrong(file.mediaId, heldEpisodes(file))) return file
      changed = true
      return strip(file)
    })
    if (changed) next = { ...next, files }
  }
  return changed ? next : item
}

/**
 * The scan's files without the ones marked: a file that was listed as the episode inside a marked download is not listed as it
 * again (its name still reads as that episode). A file of several episodes marked for one of them is not listed at all, as above.
 * @template {{ path?: string, mediaId?: number, episode?: number }} T
 * @param {WrongMarks | null | undefined} marks @param {T[]} entries
 * @returns {T[]}
 */
export function dropMarkedEntries (marks, entries = []) {
  if (!marks || !Object.keys(marks).length) return entries
  return entries.filter((entry) => {
    return ![entry?.episode, ...heldEpisodes(entry)].some((episode) => Object.values(marks[keyOf(entry?.mediaId, episode)] || {})
      .some((mark) => (mark?.paths || []).includes(String(entry?.path))))
  })
}

/** The line under a marked download in the Downloads list. @param {number[]} episodes */
export function markedNote (episodes = []) {
  const list = [...new Set(episodes.map(Number).filter((n) => Number.isFinite(n)))].sort((a, b) => a - b)
  if (!list.length) return ''
  const which = list.length === 1 ? `episode ${list[0]}` : `episodes ${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`
  return `Marked as the wrong episode. Shiro will not take it for ${which} again.`
}

/**
 * The message after the entry was used.
 * @param {'taking' | 'choose' | 'none'} outcome another download was started / the viewer is asked to choose one / there is no other
 * @param {{ downloads?: number }} [o] how many downloads were marked (more than one when the episode had several)
 */
export function reportedLine (outcome, { downloads = 1 } = {}) {
  const kept = downloads > 1 ? `The ${downloads} wrong ones are paused and stay in Downloads.` : 'The wrong one is paused and stays in Downloads.'
  if (outcome === 'taking') return `Getting another download. ${kept}`
  if (outcome === 'choose') return `Choose another download. ${kept}`
  return `No other download yet. Shiro keeps looking. ${kept}`
}

/** After the way back. @param {number} episode */
export const countsAgainLine = (episode) => `This download counts as episode ${Number(episode)} again.`
