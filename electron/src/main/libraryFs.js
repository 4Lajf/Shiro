import fs from 'fs/promises'
import path from 'path'
import { defaultDownloadDir } from '../../../client/lib/defaultDownloadDir.js'
// Imported lazily inside revealInFolder so this module (and its allowlist/delete logic)
// can be exercised by a plain-node selftest without needing the Electron runtime.
let _shell
async function getShell () {
  if (!_shell) _shell = (await import('electron')).shell
  return _shell
}

const VIDEO_EXT = new Set(['.mkv', '.mp4', '.avi', '.mov', '.wmv', '.flv', '.webm', '.m4v', '.ts', '.m2ts'])

// Main-owned allowlist. The renderer's `allowedRoots` argument to deleteFiles is NOT
// trusted for authorization (a compromised/malicious renderer could pass e.g. 'C:\\').
// Roots are added ONLY via `addLibraryRoots`, which is only ever called by main-process
// code after a successful native folder-picker selection (`common:pickFolder` in
// dialog.js), and via `loadLibraryRoots`, which reads back the folders picked in earlier
// runs. No renderer-reachable IPC may add to this set — `listVideoFiles` walks
// whatever roots the renderer asks it to scan, but must never widen this allowlist.
const registeredRoots = new Set()
// Where the picked folders are kept between runs, so deleting still works after a restart: the main process's own
// persist.json (`loadLibraryRoots`). A file the renderer cannot write.
let rootStore = null
const ROOTS_KEY = 'libraryRoots'
// The app's own download folder when none is picked (the engine writes there: client/lib/defaultDownloadDir.js), allowed from the
// start and never saved: a viewer who set no folder still sees and frees what the app downloaded (coordinator 2026-11-10).
export const DEFAULT_DOWNLOAD_DIR = path.resolve(defaultDownloadDir())
registeredRoots.add(DEFAULT_DOWNLOAD_DIR)

function isInsideRoot (filePath, root) {
  const resolved = path.resolve(filePath)
  const rootResolved = path.resolve(root)
  return resolved === rootResolved || resolved.startsWith(rootResolved + path.sep)
}

/** Why a delete was refused, for the page to tell apart from a file the system would not let go of. */
export const NOT_ALLOWED = 'not-allowed'

function assertAllowed (filePath) {
  if (![...registeredRoots].some(r => isInsideRoot(filePath, r))) {
    throw Object.assign(new Error('Path not under a registered library root'), { code: NOT_ALLOWED })
  }
}

function resolveRoots (roots = []) {
  return [...new Set((roots || []).filter(Boolean).map(r => path.resolve(r)))]
}

/**
 * Merges the given roots into the existing allowlist without clearing it.
 * Only call this from main-process code after a trusted event — currently just the
 * `common:pickFolder` success path in dialog.js. Never wire this to a renderer-callable
 * IPC channel; doing so would let a compromised renderer grant itself delete access to
 * arbitrary paths (e.g. `addLibraryRoots(['C:\\'])`).
 */
export function addLibraryRoots (roots = []) {
  for (const r of resolveRoots(roots)) registeredRoots.add(r)
  rootStore?.set(ROOTS_KEY, [...registeredRoots].filter((r) => r !== DEFAULT_DOWNLOAD_DIR))
}

/**
 * Called once at start by the main process: the folders picked in earlier runs are allowed again, and every later pick is
 * saved to the same store.
 * @param {{ get: (key: string) => any, set: (key: string, value: any) => void }} store
 */
export function loadLibraryRoots (store) {
  rootStore = store
  const saved = store.get(ROOTS_KEY)
  for (const r of resolveRoots(Array.isArray(saved) ? saved.filter(s => typeof s === 'string') : [])) registeredRoots.add(r)
}

/** The app's own download folder when none is set, for the Library to scan (read-only: it adds nothing). */
export function defaultDownloadFolder () {
  return DEFAULT_DOWNLOAD_DIR
}

export function getRegisteredRoots () {
  return [...registeredRoots]
}

async function walk (root, out, errors) {
  let entries
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch (e) {
    errors.push({ root, message: e.message })
    return
  }
  for (const ent of entries) {
    const full = path.join(root, ent.name)
    try {
      if (ent.isDirectory()) await walk(full, out, errors)
      else if (ent.isFile() && VIDEO_EXT.has(path.extname(ent.name).toLowerCase())) {
        const st = await fs.stat(full)
        out.push({ path: full, size: st.size, mtime: st.mtimeMs })
      }
    } catch (e) {
      errors.push({ root: full, message: e.message })
    }
  }
}

// `listVideoFiles` intentionally does NOT call addLibraryRoots/registeredRoots — listing
// (scanning) is separate from delete authorization. The renderer may ask to scan any
// path (e.g. a library folder from settings), but that must never grant delete rights
// over it; only a successful native folder-picker selection does that (see dialog.js).
export async function listVideoFiles (roots = []) {
  const files = []
  const errors = []
  const unique = resolveRoots(roots)
  for (const root of unique) await walk(root, files, errors)
  return { files, errors }
}

/**
 * Deletes files inside the picked folders only (`registeredRoots`, which only the main process controls). A file that is
 * already gone counts as deleted. `failed[].code` is `NOT_ALLOWED` for a path outside the picked folders, else the system's
 * own code (EBUSY, EPERM, ...).
 */
export async function deleteFiles (paths = []) {
  const deleted = []
  const failed = []
  for (const p of paths) {
    try {
      assertAllowed(p)
      await fs.unlink(p)
      deleted.push(p)
    } catch (e) {
      if (e.code === 'ENOENT') deleted.push(p)
      else failed.push({ path: p, message: e.message, code: e.code || '' })
    }
  }
  return { deleted, failed }
}

/**
 * Free and total space on each drive that holds a picked folder (the registered roots only: the window cannot name a path).
 * One entry per drive, with the picked folders on it, for the Library's storage line.
 *
 * @returns {Promise<Array<{ drive: string, roots: string[], free: number, total: number }>>}
 */
export async function diskSpace () {
  const byDrive = new Map()
  for (const root of registeredRoots) {
    const drive = path.parse(path.resolve(root)).root || root
    if (!byDrive.has(drive)) byDrive.set(drive, { drive, roots: [] })
    byDrive.get(drive).roots.push(root)
  }
  const out = []
  for (const entry of byDrive.values()) {
    try {
      // A folder that does not exist yet (nothing downloaded): its drive's figures.
      const st = await fs.statfs(entry.roots[0]).catch(() => fs.statfs(entry.drive))
      out.push({ ...entry, free: st.bavail * st.bsize, total: st.blocks * st.bsize })
    } catch {}
  }
  return out
}

export async function revealInFolder (filePath) {
  const shell = await getShell()
  shell.showItemInFolder(filePath)
}

/**
 * Cheap existence check used by `verifyDiskMap` to drop disk-map entries whose files were
 * moved/deleted outside the app, without re-walking the whole library.
 *
 * Answers false only for a file that is gone from a folder that is there. A file that cannot be reached for another reason (its
 * drive is not plugged in, a network folder is not connected, the read was refused) is not known to be gone and answers true:
 * the Library forgot such files at every start with the drive away and looked every one up again afterwards (owner 2026-11-11:
 * "doing anything as final is scary maybe we should likmit those cases to minimum, across the whole app?").
 *
 * @param {string} filePath
 * @param {{ access?: (p: string) => Promise<any>, stat?: (p: string) => Promise<{ isDirectory: () => boolean }> }} [io] (a test's own)
 * @returns {Promise<boolean>}
 */
export async function pathExists (filePath, { access = fs.access, stat = fs.stat } = {}) {
  try {
    await access(filePath)
    return true
  } catch (error) {
    if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') return true
  }
  try {
    return !(await stat(path.dirname(filePath))).isDirectory()
  } catch {
    return true
  }
}
