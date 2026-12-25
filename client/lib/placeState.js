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
 * Where it looks (security audit 2026-11-12, tool secaudit-place-state.mjs): at the place the file store really writes to, not at
 * the release's raw name. A release of one file is written under a cleaned name (the store drops ? * : < > | " and control
 * characters from a file's name), so the raw name of "Re: Show - 01?.mkv" was never found: the download left the lists at the
 * next start and its saved entry was deleted, with its file still on disk. `placesOf` asks the store itself for that name. And
 * what is found must be the entry of that name: another download's file that merely answers to the name (its short 8.3 name on
 * Windows, a side stream written "file::$DATA") is not this release's.
 * Still read as 'there', because the store would write to that very file: a name that differs from a file's only in letter
 * case (Windows, macOS). Keeping two downloads out of one file is heldFiles.js's job. (A name ending in a dot or a space is
 * its own entry here: the app's file calls do not drop them, as Windows' own programs do.)
 *
 * Tests: scripts/download-engine-selftest.mjs "folder-away-at-start" and "cleaned-name-is-there".
 */
import { access, stat, lstat, realpath, readFile } from 'fs/promises'
import { join, dirname, basename, resolve, sep } from 'path'
import { storePaths } from './heldFiles.js'
import { sanitizeWebTorrentPath } from './torrentFiles.js'

const NOT_THERE = new Set(['ENOENT', 'ENOTDIR'])
/** Characters no entry's name holds on Windows (a name with ':' there opens another file's side stream). */
const NO_WINDOWS_NAME = /[<>:"|?*\u0000-\u001f]/

/** Whether two names are one entry of a folder: letter case and the form of accented letters do not tell names apart on Windows and macOS. */
function sameEntry (a, b, platform) {
  const plain = (name) => platform === 'win32' || platform === 'darwin' ? name.normalize('NFC').toLowerCase() : name
  return plain(a) === plain(b)
}

/**
 * Where a release called `name` has its files under `folder`: the places the file store writes to.
 * - a release of several files: a folder of the release's own name, as it is (the store cleans file names, not folders);
 * - a release of one file: that file under the store's cleaned name, asked of the store itself (heldFiles.js `storePaths`),
 *   so the look and the write cannot disagree.
 * As the torrent library builds a path from a release's name, ".." in it cannot climb out of the folder.
 * @param {string} folder @param {string} name
 * @param {{ platform?: string }} [o]
 * @returns {string[]}
 */
export function placesOf (folder, name, { platform = process.platform } = {}) {
  const inside = join(sep, String(name)).slice(1)
  if (!inside) return []
  const base = resolve(String(folder))
  const places = []
  const addPlace = (p) => {
    if (p && resolve(p) !== base && !places.includes(p)) places.push(p)
  }
  const sanitized = join(sep, sanitizeWebTorrentPath(inside)).slice(1)
  if (sanitized && !(platform === 'win32' && NO_WINDOWS_NAME.test(sanitized.split(sep).join('')))) {
    addPlace(join(base, sanitized))
  }
  if (sanitized) {
    try { addPlace(storePaths(base, [{ path: sanitized, length: 0 }])[0]) } catch {}
  }
  if (!(platform === 'win32' && NO_WINDOWS_NAME.test(inside.split(sep).join('')))) addPlace(join(base, inside))
  let oneFile = null
  try { oneFile = storePaths(base, [{ path: inside, length: 0 }])[0] } catch { oneFile = null }
  // A name the cleaning leaves nothing of would be the folder itself.
  addPlace(oneFile)
  return places
}

/**
 * Whether the entry of that name is at a place: 'yes', 'no', or 'unsure' when the look failed some other way.
 * @param {string} place
 * @param {{ accessImpl: (path: string) => Promise<any>, platform: string }} o
 */
async function entryAt (place, { accessImpl, platform }) {
  try {
    await accessImpl(place)
  } catch (error) {
    return NOT_THERE.has(error?.code) ? 'no' : 'unsure'
  }
  try {
    // A link the viewer put there (a folder moved to another drive) is theirs to name.
    if ((await lstat(place)).isSymbolicLink()) return 'yes'
    // Something answered. Its real name tells whether it is the entry asked for, or another file answering to the name.
    return sameEntry(basename(await realpath(place)), basename(place), platform) ? 'yes' : 'no'
  } catch {
    return 'yes' // reached, and its real name cannot be read: not known to be another's
  }
}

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
  const places = placesOf(folder, name, { platform })
  if (!places.length) return 'away'
  let unsure = false
  for (const place of places) {
    const found = await entryAt(place, { accessImpl, platform })
    if (found === 'yes') return 'there'
    if (found === 'unsure') unsure = true
  }
  if (unsure) return 'away'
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

/** Whether `dir` is one of `roots` or lies inside one. Names compare without case on Windows. Nothing is looked at on disk. */
export function insideOne (dir, roots, platform = process.platform) {
  const norm = (p) => { const r = resolve(String(p)); return platform === 'win32' ? r.toLowerCase() : r }
  const d = norm(dir)
  return (roots || []).filter(Boolean).some((root) => { const r = norm(root); return d === r || d.startsWith(r.endsWith(sep) ? r : r + sep) })
}

/**
 * A download's saved entry (client/lib/torrentcache.js keeps one file per download, named by its hash, in the `shiru-cache` folder
 * inside the download folder), or why there is none to be had: 'gone', 'away' as above, or 'held' when another program holds it. An
 * entry that is there but cannot be read as a torrent is 'gone': nothing could ever be loaded from it. Only 'gone' takes a download
 * off the lists.
 * @param {{ cacheFolder: Promise<string>, get: (key: string) => Promise<any>, getPending?: (key: string) => Promise<any> }} cache the worker's `torrentCache`
 * @param {string} hash
 * @param {{ accessImpl?: (path: string) => Promise<any> }} [o]
 * @returns {Promise<{ entry: any, pending?: any, state: 'there' | 'gone' | 'away' | 'held' }>} `entry` only with 'there', or `pending`: a
 *   magnet whose data never came
 */
export async function readSavedEntry (cache, hash, o = {}) {
  const none = (state) => ({ entry: null, state })
  let entry = await cache.get(hash)
  if (entry?.infoHash) return { entry, state: 'there' }
  let folder
  try {
    folder = await cache.cacheFolder
  } catch {
    return none('away') // the folder of saved entries could not even be made: its drive is not there
  }
  const state = await placeState(folder, hash, o)
  if (state !== 'there') return none(state)
  entry = await cache.get(hash) // another program may have let go of it by now
  if (entry?.infoHash) return { entry, state: 'there' }
  const pending = await cache.getPending?.(hash)
  if (pending) return { entry: null, pending, state: 'there' }
  try {
    await readFile(join(folder, hash))
    return none('gone')
  } catch (error) {
    return none(NOT_THERE.has(error?.code) ? 'gone' : 'held')
  }
}

/**
 * What the viewer is told, once per start, when downloads are not listed because their folder cannot be reached, or another program
 * holds what is saved of them.
 * @param {number} count @param {number} [held] how many of them are held
 */
export function awayNotice (count, held = 0) {
  if (held) {
    return count === 1
      ? "1 download isn't listed: another program is using its files. It will be back the next time Shiru starts."
      : `${count} downloads aren't listed: their files can't be read right now. They will be back when they can be read again.`
  }
  return count === 1
    ? "1 download isn't listed: its folder can't be reached. It will be back when the folder can be reached again."
    : `${count} downloads aren't listed: their folder can't be reached. They will be back when the folder can be reached again.`
}
