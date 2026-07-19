import fs from 'fs/promises'
import path from 'path'
import { shell } from 'electron'

const VIDEO_EXT = new Set(['.mkv', '.mp4', '.avi', '.mov', '.wmv', '.flv', '.webm', '.m4v', '.ts', '.m2ts'])

// Main-owned allowlist. The renderer's `allowedRoots` argument to deleteFiles is NOT
// trusted for authorization (a compromised/malicious renderer could pass e.g. 'C:\\');
// only roots registered here via registerLibraryRoots/addLibraryRoots are honored.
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

/** Replaces the registered root allowlist with the given roots (resolved, falsy filtered). */
export function registerLibraryRoots (roots = []) {
  registeredRoots.clear()
  for (const r of resolveRoots(roots)) registeredRoots.add(r)
}

/** Merges the given roots into the existing allowlist without clearing it. */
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

export async function listVideoFiles (roots = []) {
  const files = []
  const errors = []
  const unique = resolveRoots(roots)
  if (unique.length) registerLibraryRoots(unique)
  for (const root of unique) await walk(root, files, errors)
  return { files, errors }
}

/**
 * `allowedRoots` is accepted for renderer API compatibility only and is NOT used for
 * authorization — deletion is restricted to `registeredRoots` (set via
 * registerLibraryRoots/addLibraryRoots), which only the main process controls.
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
  shell.showItemInFolder(filePath)
}
