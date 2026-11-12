/**
 * Pure helpers for verifying the library disk map against filesystem existence checks.
 * Kept dependency-free (no cache/svelte imports) so it can run under plain Node for selftest.mjs.
 */

/**
 * @typedef {Object} DiskMapEntry
 * @property {number} mediaId
 * @property {number} episode
 * @property {number} mtime
 * @property {number} size
 * @property {boolean} [unsure] matched while AniList could not be asked: looked up again when it can (scanMemory.js)
 */

/**
 * Splits a disk map into entries that still exist on disk and paths that no longer do.
 *
 * @param {Record<string, DiskMapEntry>} map
 * @param {Record<string, boolean>} existsResults Maps each path in `map` to whether it still exists on disk.
 * @returns {{ removed: string[], kept: Record<string, DiskMapEntry> }}
 */
export function verifyMapEntries (map, existsResults) {
  const removed = []
  const kept = {}
  for (const [path, entry] of Object.entries(map || {})) {
    if (existsResults?.[path]) kept[path] = entry
    else removed.push(path)
  }
  return { removed, kept }
}

/**
 * A disk map with scanned entries merged in, and whether anything in it changed. A rescan that finds the same files again
 * changes nothing, and then nothing is saved or redrawn.
 *
 * @param {Record<string, DiskMapEntry>} map
 * @param {Array<{ path: string, mediaId: number, episode: number, mtime?: number, size?: number }>} entries
 * @returns {{ next: Record<string, DiskMapEntry>, changed: boolean }}
 */
export function mergeDiskEntries (map, entries = []) {
  const next = { ...map }
  let changed = false
  for (const e of entries) {
    if (!e?.path || !e.mediaId || !e.episode) continue
    const entry = { mediaId: e.mediaId, episode: e.episode, mtime: e.mtime || 0, size: e.size || 0, ...(e.unsure ? { unsure: true } : {}) }
    const old = next[e.path]
    if (old && old.mediaId === entry.mediaId && old.episode === entry.episode && old.mtime === entry.mtime && old.size === entry.size && !!old.unsure === !!entry.unsure) continue
    next[e.path] = entry
    changed = true
  }
  return { next, changed }
}

/**
 * Every tracked file grouped by show, in the shape `buildLibraryCard` reads: one pass over the map for all the Library's rows.
 *
 * @param {Record<string, DiskMapEntry>} map
 * @returns {Map<number, Array<{ path: string, episode: number, mtime: number, size: number, source: 'scan' }>>}
 */
export function groupFilesByMedia (map) {
  const out = new Map()
  for (const [path, v] of Object.entries(map || {})) {
    const file = { path, episode: v.episode, mtime: v.mtime, size: v.size, source: 'scan' }
    const list = out.get(v.mediaId)
    if (list) list.push(file)
    else out.set(v.mediaId, [file])
  }
  return out
}
