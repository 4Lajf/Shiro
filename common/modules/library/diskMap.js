import { writable } from 'simple-store-svelte'
import { cache, caches } from '@/modules/cache.js'
import { withoutWrongFiles } from './wrongEpisode.js'
import { episodeNumber } from '@/modules/anime/joinedFile.js'
import { verifyMapEntries, mergeDiskEntries, setAsideUnfinished, groupFilesByMedia, matchByViewer, undoMatchByViewer, matchAutomaticallyAgain, sameFolderSameShow, viewerMatches, episodeInMap, placeByViewer, listedPath } from './diskMapVerify.js'

/** @typedef {import('./diskMapVerify.js').DiskMapEntry} DiskMapEntry */

/**
 * path -> { mediaId, episode, mtime, size } for files discovered on disk during a library scan.
 * Persisted to the GENERAL cache under 'libraryDiskMap', a sibling of 'settings'.
 *
 * @type {import('simple-store-svelte').Writable<Record<string, DiskMapEntry>>}
 */
export const libraryDiskMap = writable({})

/** Loads the persisted disk map from the GENERAL cache into {@link libraryDiskMap}. */
export function loadDiskMap () {
  libraryDiskMap.value = cache.getEntry(caches.GENERAL, 'libraryDiskMap') || {}
}

/** Persists the current {@link libraryDiskMap} value to the GENERAL cache. */
export function persistDiskMap () {
  cache.setEntry(caches.GENERAL, 'libraryDiskMap', libraryDiskMap.value)
}

/**
 * Merges scanned files into the disk map and persists the result, when the scan found something new or changed.
 *
 * @param {Array<{ path: string, mediaId: number, episode: number, mtime?: number, size?: number }>} entries
 */
export function upsertDiskEntries (entries = []) {
  // A file marked as not that episode ("Wrong episode", wrongEpisode.js) is not listed as it again.
  const { next, changed } = mergeDiskEntries(libraryDiskMap.value, withoutWrongFiles(entries))
  if (changed) {
    libraryDiskMap.value = next
    persistDiskMap()
  }
}

/**
 * Removes the given paths from the disk map and persists the result.
 *
 * @param {string[]} paths
 */
export function removeDiskPaths (paths = []) {
  if (!paths?.length) return
  const next = { ...libraryDiskMap.value }
  let changed = false
  for (const p of paths) {
    if (p in next) {
      delete next[p]
      changed = true
    }
  }
  if (changed) {
    libraryDiskMap.value = next
    persistDiskMap()
  }
}

/**
 * Whether the file the viewer placed is still to come with a download that is in one of the app's lists (torrent.js keeps them, also while
 * the engine is not up yet). Once the download is removed, the entry goes like that of any file that is not there.
 * @param {DiskMapEntry} entry
 */
export function isToCome (entry) {
  if (!entry?.unseen || !entry.download) return false
  const listed = ['stagingTorrents', 'seedingTorrents', 'completedTorrents'].flatMap((list) => cache.getEntry(caches.GENERAL, list) || [])
  return [...listed, cache.getEntry(caches.GENERAL, 'loadedTorrent')?.infoHash].some((hash) => String(hash || '').toLowerCase() === entry.download)
}

/** The GENERAL store's entry for what was known of files that are unfinished now (`hideUnfinished`). */
const UNFINISHED_ENTRY = 'libraryDiskMapUnfinished'

/**
 * A file of a download that is not whole (or whose pieces are being checked again) is no episode on disk, but it is not gone: its
 * entry leaves the list and is kept aside, so the viewer's own match of it ("Wrong show") comes back with it. It is forgotten only
 * when the file is.
 *
 * @param {{ unfinished: string[], whole: string[], isGone: (path: string) => boolean }} scan what a scan found: the files that are
 *   unfinished, those that are whole, and whether a file is gone from a folder it read
 */
export function hideUnfinished ({ unfinished, whole, isGone }) {
  const kept = cache.getEntry(caches.GENERAL, UNFINISHED_ENTRY) || {}
  const { map, aside, changed, asideChanged } = setAsideUnfinished(libraryDiskMap.value, kept, { unfinished, whole, isGone })
  // Kept aside before it leaves the list, so it is never in neither.
  if (asideChanged) cache.setEntry(caches.GENERAL, UNFINISHED_ENTRY, aside)
  if (changed) {
    libraryDiskMap.value = map
    persistDiskMap()
  }
}

/**
 * "Wrong show": the viewer says which show the given files are (diskMapVerify.js `matchByViewer`). Kept at once.
 * @param {string[]} paths @param {{ mediaId: number, episode?: number | null, from?: number | null }} to
 * @returns {string[]} the paths that changed
 */
export function setShowByViewer (paths, to) {
  const { next, changed } = matchByViewer(libraryDiskMap.value, paths, { ...to, at: Date.now() })
  if (changed.length) {
    libraryDiskMap.value = next
    persistDiskMap()
  }
  return changed
}

/** What the viewer set for a file from the disk in the player (diskMapVerify.js `placeByViewer`). Kept at once. @param {Parameters<typeof placeByViewer>[1]} file */
export function placeFromPlayer (file) {
  const next = placeByViewer(libraryDiskMap.value, { at: Date.now(), ...file })
  if (!next) return false
  libraryDiskMap.value = next
  persistDiskMap()
  return true
}

/**
 * "Undo" on the line after the viewer's answer: the files go back to exactly what they were (diskMapVerify.js `undoMatchByViewer`).
 * @param {string[]} paths @param {Record<string, DiskMapEntry>} before the list before the answer @param {Record<string, DiskMapEntry>} after right after it
 * @returns {string[]} the paths that changed
 */
export function undoShowByViewer (paths, before, after) {
  const { next, changed } = undoMatchByViewer(libraryDiskMap.value, paths, before, after)
  if (changed.length) {
    libraryDiskMap.value = next
    persistDiskMap()
  }
  return changed
}

/**
 * "Match automatically again": the viewer's match comes off; the next scan that can ask AniList, or a Rescan, looks the files up.
 * @param {string[]} paths @returns {string[]} the paths that changed
 */
export function setShowAutomatically (paths) {
  const { next, changed } = matchAutomaticallyAgain(libraryDiskMap.value, paths)
  if (changed.length) {
    libraryDiskMap.value = next
    persistDiskMap()
    const at = Date.now()
    cache.setEntry(caches.GENERAL, GIVEN_BACK_ENTRY, { ...cache.getEntry(caches.GENERAL, GIVEN_BACK_ENTRY), ...Object.fromEntries(changed.map((path) => [path, { at }])) })
  }
  return changed
}

/** The GENERAL store's entry for the files given back to the app ("Match automatically again") and when. A download's own record of the viewer's older word is let go by it at the next play. */
const GIVEN_BACK_ENTRY = 'libraryGivenBack'

/** When the viewer gave this file back to the app, 0 when they did not. @param {string} path */
export function givenBackAt (path) {
  const given = cache.getEntry(caches.GENERAL, GIVEN_BACK_ENTRY)
  return Number(given?.[listedPath(given, path) || '']?.at) || 0
}

/**
 * Whether the Library's list holds a file of this episode (diskMapVerify.js `episodeInMap`): a file in a Library folder, or one
 * the built-in Usenet downloader saved. The torrent engine knows nothing of such a file, so Home counted the episode missing
 * and an automatic download could fetch it again (half-built audit 2026-11-12, HB05).
 * @param {number} mediaId @param {number} episode
 */
export const libraryHasEpisode = (mediaId, episode) => episodeInMap(libraryDiskMap.value, mediaId, episode)

/**
 * A file the app itself has just saved for an episode outside the torrent engine (the built-in Usenet download): put on the
 * list at once, so the episode counts as here without waiting for a scan of the folder. A later scan reads the same file by
 * its name and keeps or corrects the entry; not a file saved for an episode the server proved it for (`proven`), which keeps
 * its show, episode and what it holds (`span`: a file of several episodes, 5.28) against a match by its name
 * (diskMapVerify.js `mergeDiskEntries`).
 * @param {{ path?: string | null, mediaId?: number | null, episode?: number | null, size?: number,
 *   span?: { first: number, last: number } | null, proven?: boolean }} file
 * @returns {boolean} whether it was recorded
 */
export function recordDownloadedFile ({ path, mediaId, episode, size = 0, span = null, proven = false } = {}) {
  if (!path || !mediaId || episodeNumber(episode) == null) return false
  // A file of several episodes is filed under the first it holds, as a torrent's proven file is (animehash.js).
  const first = episodeNumber(span?.first) ?? Number(episode)
  upsertDiskEntries([{ path: String(path), mediaId: Number(mediaId), episode: first, mtime: 0, size: Number(size) || 0, ...(span ? { span } : {}), ...(proven ? { proven: true } : {}) }])
  return true
}

/** Whether the viewer matched this file themselves. @param {string} path */
export const matchedByViewer = (path) => !!libraryDiskMap.value?.[path]?.byViewer

/** Every file the viewer matched themselves, as { path, mediaId, episode } (diskMapVerify.js `viewerMatches`). */
export const filesMatchedByViewer = () => viewerMatches(libraryDiskMap.value)

/** The other files in this file's folder matched to the same show (the "Wrong show…" window's checkbox). @param {string} path */
export const folderMates = (path) => sameFolderSameShow(libraryDiskMap.value, path)

/** Every tracked file grouped by show (`groupFilesByMedia`). */
export function filesByMedia () {
  return groupFilesByMedia(libraryDiskMap.value)
}

/**
 * Checks every tracked path against disk, dropping and persisting removal of any that no longer exist.
 *
 * @param {(path: string) => Promise<boolean>} existsFn
 * @returns {Promise<{ removed: string[] }>}
 */
export async function verifyDiskMap (existsFn) {
  const map = libraryDiskMap.value
  const paths = Object.keys(map)
  /** @type {Record<string, boolean>} */
  const existsResults = {}
  const CONCURRENCY = 32
  for (let i = 0; i < paths.length; i += CONCURRENCY) {
    const chunk = paths.slice(i, i + CONCURRENCY)
    const results = await Promise.all(chunk.map((p) => existsFn(p)))
    for (let j = 0; j < chunk.length; j++) existsResults[chunk[j]] = results[j]
  }
  const { removed } = verifyMapEntries(map, existsResults, isToCome)
  if (removed.length) removeDiskPaths(removed)
  return { removed }
}
