import fs from 'node:fs'
import path from 'node:path'

/**
 * Places inside the download folder a release must not write to (security audit 2026-11-12, third re-attack):
 * - the app's own cache folder, which sits in the download folder (`shiro-cache`, torrentcache.js): a release could name its top
 *   folder like it and plant or replace the app's saved records;
 * - on Windows, anything that already exists there, reached by another spelling of its name. Windows keeps a short name beside
 *   a long one (`SHIRO-~1` for `shiro-cache`, `SHOW-0~1.MKV` for another download's `Show - 01 [1080p].mkv`), so a check of the
 *   written text sees a different name while the system opens the same folder or file.
 * Both are judged by what is on disk, not by the text: the cache folder by real path (so its short name, another letter case
 * and a link to it are the same place), another spelling by the folder's own listing (a name that opens but is not listed is
 * an alias). A link inside the download folder that is listed under its own name is the viewer's own and is left alone.
 *
 * The cache folder is not only the one under the folder a release is written to. AutoGrab can have a folder of its own, and
 * when that is a parent of the download folder from Settings (D:\Anime and D:\Anime\Downloads) a release written under the
 * parent reaches the cache as "Downloads/shiro-cache/..." (security audit 2026-11-12, fourth pass). So the engine tells this
 * module every cache folder it makes, by its whole path (`protectWritePlace`, called by torrentcache.js), and a release is
 * kept out of each of them wherever it is written from.
 *
 * And the look is taken twice: when a release's store is made, and again right before the first bytes go into each file
 * (unsafeFileStore.js). A place that was not there at the first look (a folder that came to be a link since, a short name
 * that has come to open another download's folder) is seen at the second.
 *
 * What it costs, when a release's store is made: one look per file (does it exist already), and per FOLDER of the release its
 * real path once and, on Windows, one look and one listing per level that exists. Measured 2026-11-12 on this PC while it was
 * busy: see scripts/write-places-selftest.mjs, which prints the time for 2,000 files.
 */

/** The app's cache folder inside the download folder (torrentcache.js). */
export const CACHE_FOLDER_NAME = 'shiro-cache'

/** @type {Set<string>} The app's own folders no release writes into, by whole path: every cache folder the engine made. */
const protectedPlaces = new Set()

/**
 * Keep every release out of this folder of the app's own. It stays kept out of for as long as the app runs: a cache folder
 * the viewer has moved away from in Settings still holds the records of the downloads made there.
 * @param {string} folder a whole path
 */
export function protectWritePlace (folder) {
  if (typeof folder === 'string' && folder.trim() && path.isAbsolute(folder)) protectedPlaces.add(path.resolve(folder))
}

/** The folders registered so far (for tests and for a look at what the engine told). */
export const protectedWritePlaces = () => [...protectedPlaces]

/** A path as the disk has it: the real path of its deepest part that exists, plus the rest as written. Null when nothing of it exists. */
export function realOf (target) {
  let rest = []
  let at = path.resolve(target)
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(at), ...rest)
    } catch (_) {
      const parent = path.dirname(at)
      if (parent === at) return null
      rest = [path.basename(at), ...rest]
      at = parent
    }
  }
}

/** Whether `inner` is `outer` or lies inside it, letters compared without case (as Windows and macOS file systems do). */
function isInside (inner, outer) {
  const a = path.resolve(inner).toLowerCase()
  const b = path.resolve(outer).toLowerCase()
  return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep)
}

/** Whether a path from one folder to a place (`path.relative`) leads out of that folder. A name can begin with dots: "...And Yet the Town Moves". */
export const leadsOut = (relative) => relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)

const folded = (name) => name.normalize('NFC').toLowerCase()

/**
 * The indexes of the files a release must not write, by place.
 * @param {string[]} filePaths the paths the store made for the release's files
 * @param {string} downloadFolder the folder the release is written under
 * @param {{ cacheName?: string, platform?: string, protectedFolders?: string[] }} [o] `protectedFolders`: the app's own
 *   folders by whole path (default: the ones the engine registered)
 * @returns {number[]}
 */
export function refusedWritePlaces (filePaths, downloadFolder, { cacheName = CACHE_FOLDER_NAME, platform = process.platform, protectedFolders = [...protectedPlaces] } = {}) {
  if (!downloadFolder || !Array.isArray(filePaths) || !filePaths.length) return []
  const base = path.resolve(downloadFolder)
  // The cache under this very folder, and every cache folder the engine made, each as the disk has it now.
  const caches = [...new Set([path.join(base, cacheName), ...protectedFolders].map((folder) => realOf(folder)).filter(Boolean))]
  /** @type {Map<string, Set<string> | null>} a folder's own listing, folded; null when it cannot be read */
  const listings = new Map()
  const listed = (folder) => {
    if (!listings.has(folder)) {
      let names = null
      try { names = new Set(fs.readdirSync(folder).map(folded)) } catch (_) { names = null }
      listings.set(folder, names)
    }
    return listings.get(folder)
  }
  /**
   * What is known of one folder of the release, found once: its real path, and whether it is there under these very names
   * ('own'), reached through a name some folder on the way does not list ('alias'), or not there yet ('missing').
   * @type {Map<string, { real: string | null, state: 'own' | 'alias' | 'missing' }>}
   */
  const folders = new Map()
  const folderOf = (dir) => {
    if (folders.has(dir)) return folders.get(dir)
    /** @type {'own' | 'alias' | 'missing'} */
    let state = 'own'
    const relative = path.relative(base, dir)
    if (relative && !leadsOut(relative)) {
      let at = base
      for (const part of relative.split(path.sep)) {
        const next = path.join(at, part)
        // Not there yet: the release makes it, and everything below it, itself.
        if (!fs.existsSync(next)) { state = 'missing'; break }
        const names = platform === 'win32' ? listed(at) : null
        if (names && !names.has(folded(part))) { state = 'alias'; break }
        at = next
      }
    }
    const known = { real: realOf(dir), state }
    folders.set(dir, known)
    return known
  }
  return filePaths.flatMap((filePath, index) => {
    const target = path.resolve(filePath)
    const dir = path.dirname(target)
    const folder = folderOf(dir)
    if (folder.state === 'alias') return [index]
    // The file itself: only one that is there already can be a link or be reached by its short name.
    const there = folder.state === 'own' && fs.existsSync(target)
    const real = there ? realOf(target) : folder.real && path.join(folder.real, path.basename(target))
    if (real && caches.some((cache) => isInside(real, cache))) return [index]
    if (there && platform === 'win32') {
      const names = listed(dir)
      if (names && !names.has(folded(path.basename(target)))) return [index]
    }
    return []
  })
}
