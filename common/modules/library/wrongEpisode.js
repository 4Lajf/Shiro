/**
 * The marks of "Wrong episode: get another download" (wrongEpisodeCore.js), kept in the GENERAL cache under
 * 'wrongEpisodeMarks' (this install, this profile). Read from the cache each time, so a profile switch needs nothing here;
 * `wrongEpisodeChanged` only tells the screens to look again.
 *
 * Imports nothing of the download engine or the picker. The engine's lookup reads the marks from here; the picker asks through
 * seasonal/grab/wrongMarks.js, which this module answers for from the moment the app loads it.
 */
import { writable } from 'simple-store-svelte'
import { cache, caches } from '@/modules/cache.js'
import { setWrongHashesReader } from '@/modules/seasonal/grab/wrongMarks.js'
import { addMark, removeMark, isMarked, markedHashes, marksOf, withoutMarked, dropMarkedEntries } from './wrongEpisodeCore.js'

const KEY = 'wrongEpisodeMarks'

/** Goes up by one at every change of the marks. */
export const wrongEpisodeChanged = writable(0)

/** @returns {import('./wrongEpisodeCore.js').WrongMarks} */
function marks () {
  try { return cache.getEntry(caches.GENERAL, KEY) || {} } catch { return {} }
}
function keep (next) {
  cache.setEntry(caches.GENERAL, KEY, next)
  wrongEpisodeChanged.value = (wrongEpisodeChanged.value || 0) + 1
}

/** @param {{ mediaId: number, episode: number, hash: string, name?: string, paths?: string[] }} mark */
export function markWrong (mark) {
  keep(addMark(marks(), mark))
}

/** @param {{ mediaId: number, episode: number, hash: string }} mark @returns {string[]} the files that may be listed again */
export function unmarkWrong (mark) {
  const all = marks()
  const paths = all?.[`${Number(mark?.mediaId)}:${Number(mark?.episode)}`]?.[String(mark?.hash || '').trim().toLowerCase()]?.paths || []
  keep(removeMark(all, mark))
  return paths
}

/** Whether that download is marked as not that episode of that show. */
export const markedWrong = (hash, mediaId, episode) => isMarked(marks(), hash, mediaId, episode)
/** The downloads marked as not that episode: left out of every pick for it. @returns {string[]} */
export const wrongHashesFor = (mediaId, episode) => markedHashes(marks(), mediaId, episode)
setWrongHashesReader(wrongHashesFor)
/** What a download is marked as not being. */
export const wrongMarksOf = (hash) => marksOf(marks(), hash)
/** A download's record without the episodes it is marked as not being (the stored record is not changed). */
export const withoutWrong = (hash, item) => withoutMarked(marks(), hash, item)
/** The scan's files without the ones marked. */
export const withoutWrongFiles = (entries) => dropMarkedEntries(marks(), entries)
