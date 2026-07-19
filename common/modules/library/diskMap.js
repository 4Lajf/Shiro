import { writable } from 'simple-store-svelte'
import { cache, caches } from '@/modules/cache.js'
import { verifyMapEntries } from './diskMapVerify.js'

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
 * Merges scanned files into the disk map and persists the result.
 *
 * @param {Array<{ path: string, mediaId: number, episode: number, mtime?: number, size?: number }>} entries
 */
export function upsertDiskEntries (entries = []) {
  const next = { ...libraryDiskMap.value }
  let changed = false
  for (const e of entries) {
    if (!e?.path || !e.mediaId || !e.episode) continue
    next[e.path] = { mediaId: e.mediaId, episode: e.episode, mtime: e.mtime || 0, size: e.size || 0 }
    changed = true
  }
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
 * Returns disk files tracked for a given media, in the shape consumed by `buildLibraryCard`.
 *
 * @param {number} mediaId
 * @returns {Array<{ path: string, episode: number, mtime: number, size: number, source: 'scan' }>}
 */
export function filesForMedia (mediaId) {
  return Object.entries(libraryDiskMap.value)
    .filter(([, v]) => v.mediaId === mediaId)
    .map(([path, v]) => ({ path, episode: v.episode, mtime: v.mtime, size: v.size, source: 'scan' }))
}

/**
 * Checks every tracked path against disk, dropping and persisting removal of any that no longer exist.
 *
 * @param {(path: string) => Promise<boolean>} existsFn
 * @returns {Promise<{ removed: string[] }>}
 */
export async function verifyDiskMap (existsFn) {
  const map = libraryDiskMap.value
  /** @type {Record<string, boolean>} */
  const existsResults = {}
  for (const path of Object.keys(map)) {
    existsResults[path] = await existsFn(path)
  }
  const { removed } = verifyMapEntries(map, existsResults)
  if (removed.length) removeDiskPaths(removed)
  return { removed }
}
