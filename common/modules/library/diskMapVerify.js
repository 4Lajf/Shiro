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
