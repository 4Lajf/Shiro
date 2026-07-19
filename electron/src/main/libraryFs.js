import fs from 'fs/promises'
import path from 'path'
import { shell } from 'electron'

const VIDEO_EXT = new Set(['.mkv', '.mp4', '.avi', '.mov', '.wmv', '.flv', '.webm', '.m4v', '.ts', '.m2ts'])

function isInsideRoot (filePath, root) {
  const resolved = path.resolve(filePath)
  const rootResolved = path.resolve(root)
  return resolved === rootResolved || resolved.startsWith(rootResolved + path.sep)
}

function assertAllowed (filePath, allowedRoots) {
  if (!allowedRoots?.length) throw new Error('No allowed roots')
  if (!allowedRoots.some(r => isInsideRoot(filePath, r))) {
    throw new Error('Path not under an allowed library root')
  }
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
  const unique = [...new Set((roots || []).filter(Boolean).map(r => path.resolve(r)))]
  for (const root of unique) await walk(root, files, errors)
  return { files, errors }
}

export async function deleteFiles (paths = [], allowedRoots = []) {
  const deleted = []
  const failed = []
  for (const p of paths) {
    try {
      assertAllowed(p, allowedRoots)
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
