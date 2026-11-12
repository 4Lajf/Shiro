/**
 * Is a download's file, or its saved entry, there, gone, or just not reachable right now?
 *
 * The engine asked "does it exist" and took every failure for "no": a drive that is not plugged in, a network folder that is not
 * connected yet, a file another program holds. At start that dropped every download kept there from the app's lists, for good,
 * and AutoGrab then fetched their episodes a second time (owner 2026-11-11: "doing anything as final is scary maybe we should
 * likmit those cases to minimum, across the whole app?").
 *
 * - 'there': it can be reached.
 * - 'gone':  it is not where it should be, and that place can be reached: its folder is there without it, or its folder is
 *            missing (deleted, or never made) under a folder the app writes downloads into that is there (`roots`). Only this
 *            lets a download leave the lists by itself.
 * - 'away':  no answer: the place itself cannot be reached (walking up from its folder, no download folder of the app's is
 *            found: the drive, or the download folder itself, is missing), or the read failed some other way. Nothing is
 *            forgotten; the next start asks again.
 *
 * Not told apart: a whole download folder that was deleted, and one whose drive is not there. Both are 'away', so the downloads
 * of a deleted download folder stay as they are until the viewer removes them. A download's own subfolder that is missing under
 * a download folder that is there is 'gone' (coordinator 2026-11-12: a release kept apart in a folder of its own that never
 * fetched anything has no folder at all, and a rescan must still forget it).
 *
 * Test: scripts/download-engine-selftest.mjs "folder-away-at-start".
 */
import { access, stat } from 'fs/promises'
import { join, dirname, resolve, sep } from 'path'

const NOT_THERE = new Set(['ENOENT', 'ENOTDIR'])

/**
 * @param {string} folder the folder it should be in
 * @param {string} name its name in that folder
 * @param {{ roots?: Array<string | null | undefined>, accessImpl?: (path: string) => Promise<any>,
 *   statImpl?: (path: string) => Promise<{ isDirectory: () => boolean }>, platform?: string }} [o] `roots`: the folders the app
 *   writes downloads into (the download folder, AutoGrab's folder); the rest is a test's own
 * @returns {Promise<'there' | 'gone' | 'away'>}
 */
export async function placeState (folder, name, { roots = [], accessImpl = access, statImpl = stat, platform = process.platform } = {}) {
  if (!folder || !name) return 'away'
  try {
    await accessImpl(join(String(folder), String(name)))
    return 'there'
  } catch (error) {
    if (!NOT_THERE.has(error?.code)) return 'away'
  }
  // Up from its folder to the nearest folder that is there.
  let dir = String(folder)
  for (;;) {
    try {
      // Something that is no folder stands in the way: the place cannot be reached.
      if (!(await statImpl(dir)).isDirectory()) return 'away'
      // Its own folder is there without it: gone. A folder above is there: gone only when that is one of the app's download folders
      // or lies inside one (the missing part was deleted or never made); else the place itself is missing.
      return dir === String(folder) || insideOne(dir, roots, platform) ? 'gone' : 'away'
    } catch (error) {
      if (!NOT_THERE.has(error?.code)) return 'away'
    }
    const parent = dirname(dir)
    if (parent === dir) return 'away'
    dir = parent
  }
}

/** Whether `dir` is one of `roots` or lies inside one. Names compare without case on Windows. */
function insideOne (dir, roots, platform = process.platform) {
  const norm = (p) => { const r = resolve(String(p)); return platform === 'win32' ? r.toLowerCase() : r }
  const d = norm(dir)
  return (roots || []).filter(Boolean).some((root) => { const r = norm(root); return d === r || d.startsWith(r.endsWith(sep) ? r : r + sep) })
}

/**
 * The state of a download's saved entry (client/lib/torrentcache.js keeps one file per download, named by its hash, in the
 * `shiru-cache` folder inside the download folder). An entry that is there but cannot be read as a torrent is 'gone': nothing
 * could ever be loaded from it.
 * @param {{ cacheFolder: Promise<string>, get: (key: string) => Promise<any> }} cache the worker's `torrentCache`
 * @param {string} hash
 * @param {{ accessImpl?: (path: string) => Promise<any> }} [o]
 * @returns {Promise<'there' | 'gone' | 'away'>}
 */
export async function savedEntryState (cache, hash, o = {}) {
  let folder
  try {
    folder = await cache.cacheFolder
  } catch {
    return 'away' // the folder of saved entries could not even be made: its drive is not there
  }
  const state = await placeState(folder, hash, o)
  if (state !== 'there') return state
  return (await cache.get(hash))?.infoHash ? 'there' : 'gone'
}

/**
 * What the viewer is told, once per start, when downloads are not listed because their folder cannot be reached.
 * @param {number} count
 */
export function awayNotice (count) {
  return count === 1
    ? "1 download isn't listed: its folder can't be reached. It will be back when the folder is."
    : `${count} downloads aren't listed: their folder can't be reached. They will be back when the folder is.`
}
