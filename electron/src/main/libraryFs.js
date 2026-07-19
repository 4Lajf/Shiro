import fs from 'fs/promises'
import path from 'path'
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
// dialog.js). No renderer-reachable IPC may add to this set — `listVideoFiles` walks
// whatever roots the renderer asks it to scan, but must never widen this allowlist.
const registeredRoots = new Set()

function isInsideRoot (filePath, root) {
  const resolved = path.resolve(filePath)
  const rootResolved = path.resolve(root)
  return resolved === rootResolved || resolved.startsWith(rootResolved + path.sep)
}

function assertAllowed (filePath) {
  const roots = [...registeredRoots]
  if (!roots.length) throw new Error('No library roots registered; refusing to delete')
  if (!roots.some(r => isInsideRoot(filePath, r))) {
    throw new Error('Path not under a registered library root')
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
 * `allowedRoots` is accepted for renderer API compatibility only and is NOT used for
 * authorization — deletion is restricted to `registeredRoots` (populated only via
 * `addLibraryRoots` from the trusted `common:pickFolder` success path), which only the
 * main process controls.
 */
export async function deleteFiles (paths = [], allowedRoots = []) {
  const deleted = []
  const failed = []
  for (const p of paths) {
    try {
      assertAllowed(p)
      await fs.unlink(p)
      deleted.push(p)
    } catch (e) {
      failed.push({ path: p, message: e.message })
    }
  }
  return { deleted, failed }
}

export async function revealInFolder (filePath) {
  const shell = await getShell()
  shell.showItemInFolder(filePath)
}

/**
 * Cheap existence check used by `verifyDiskMap` to drop disk-map entries whose files were
 * moved/deleted outside the app, without re-walking the whole library.
 *
 * @param {string} filePath
 * @returns {Promise<boolean>}
 */
export async function pathExists (filePath) {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}
