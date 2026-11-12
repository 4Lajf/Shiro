/**
 * Is a download's file, or its saved entry, there, gone, or just not reachable right now?
 *
 * The engine asked "does it exist" and took every failure for "no": a drive that is not plugged in, a network folder that is not
 * connected yet, a file another program holds. At start that dropped every download kept there from the app's lists, for good,
 * and AutoGrab then fetched their episodes a second time (owner 2026-11-11: "doing anything as final is scary maybe we should
 * likmit those cases to minimum, across the whole app?").
 *
 * - 'there': it can be reached.
 * - 'gone':  its folder can be reached and does not hold it. Only this lets a download leave the lists by itself.
 * - 'away':  no answer: its folder cannot be reached, or the read failed some other way. Nothing is forgotten; the next start asks again.
 *
 * Not told apart: a download folder that was deleted, and one whose drive is not there. Both are 'away', so a download whose
 * whole folder was deleted stays listed (as "Folder not found") until the viewer removes it.
 *
 * Test: scripts/download-engine-selftest.mjs "folder-away-at-start".
 */
import { access, stat } from 'fs/promises'
import { join } from 'path'

const NOT_THERE = new Set(['ENOENT', 'ENOTDIR'])

/**
 * @param {string} folder the folder it should be in
 * @param {string} name its name in that folder
 * @param {{ accessImpl?: (path: string) => Promise<any>, statImpl?: (path: string) => Promise<{ isDirectory: () => boolean }> }} [o] (a test's own)
 * @returns {Promise<'there' | 'gone' | 'away'>}
 */
export async function placeState (folder, name, { accessImpl = access, statImpl = stat } = {}) {
  if (!folder || !name) return 'away'
  try {
    await accessImpl(join(String(folder), String(name)))
    return 'there'
  } catch (error) {
    if (!NOT_THERE.has(error?.code)) return 'away'
  }
  try {
    // The folder itself has to be there, as a folder: only then does "not in it" mean gone.
    return (await statImpl(String(folder))).isDirectory() ? 'gone' : 'away'
  } catch {
    return 'away'
  }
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
