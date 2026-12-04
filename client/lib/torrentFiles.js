import { lstat, unlink, rmdir } from 'fs/promises'
import path from 'path'
import { dangerousTorrentFileIndexes } from '@/modules/torrentSafety.js'

/** The characters the file store strips from a file's own name before writing it (fs-chunk-store, filename-reserved-regex). */
// eslint-disable-next-line no-control-regex
const RESERVED_NAME_CHARACTERS = /[<>:"/\\|?*\u0000-\u001F]/g

/**
 * Where the file store keeps one file of a torrent: its path inside the torrent, under the download folder. Null for a path that
 * would leave the download folder.
 * @param {string} folder the download folder
 * @param {string} filePath the file's path inside the torrent
 * @returns {string | null}
 */
export function diskPath (folder, filePath) {
  if (!folder || !filePath) return null
  const root = path.resolve(String(folder))
  const relative = String(filePath)
  const target = path.join(path.resolve(root, path.dirname(relative)), path.basename(relative).replace(RESERVED_NAME_CHARACTERS, ''))
  const inside = path.relative(root, target)
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) return null
  return target
}

/** Whether every folder from `root` down to `dir` is a real folder: a link on the way is never followed. */
async function realFolders (root, dir) {
  const parts = path.relative(root, dir).split(path.sep).filter(Boolean)
  let current = root
  for (const part of parts) {
    current = path.join(current, part)
    try {
      const stats = await lstat(current)
      if (stats.isSymbolicLink() || !stats.isDirectory()) return false
    } catch {
      return false
    }
  }
  return true
}

/**
 * Whether the given files of a torrent are on disk at their full size.
 * @param {string} folder @param {Array<{ path?: string, length?: number }>} files @param {Iterable<number>} indexes
 */
export async function filesOnDisk (folder, files, indexes) {
  for (const index of indexes) {
    const target = diskPath(folder, files?.[index]?.path)
    if (!target) return false
    try {
      if ((await lstat(target)).size !== Number(files[index].length)) return false
    } catch {
      return false
    }
  }
  return true
}

/**
 * Whether anything of a torrent is on disk.
 * @param {string} folder @param {Array<{ path?: string }>} files
 */
export async function anyFileOnDisk (folder, files) {
  for (const file of Array.isArray(files) ? files : []) {
    const target = diskPath(folder, file?.path)
    if (!target) continue
    try {
      if ((await lstat(target)).isFile()) return true
    } catch {}
  }
  return false
}

/**
 * Delete a torrent's files from the download folder, then the folders that held them once they are empty.
 *
 * Only the torrent's own file list is deleted, each as a plain file at its own path: nothing is removed recursively, a link is
 * never followed or removed, a folder that still holds anything else stays, and the download folder itself is never touched.
 * A dangerous file was never written by Shiru, so one found at its path is not Shiru's to delete.
 * @param {string} folder the download folder the torrent was saved in
 * @param {Array<{ path?: string }>} files the torrent's file list
 * @returns {Promise<{ removed: number, failed: string[] }>}
 */
export async function removeTorrentFiles (folder, files) {
  const result = { removed: 0, failed: [] }
  const list = Array.isArray(files) ? files : []
  if (!folder || !list.length) return result
  const root = path.resolve(String(folder))
  const refused = new Set(dangerousTorrentFileIndexes(list))
  const folders = new Set()
  const checkedDirs = new Map()
  const checkRealDir = (dir) => {
    if (!checkedDirs.has(dir)) checkedDirs.set(dir, realFolders(root, dir))
    return checkedDirs.get(dir)
  }
  const CONCURRENCY = 16
  for (let i = 0; i < list.length; i += CONCURRENCY) {
    await Promise.all(list.slice(i, i + CONCURRENCY).map(async (file, offset) => {
      const index = i + offset
      const target = diskPath(root, file?.path)
      if (!target) return
      const dir = path.dirname(target)
      if (!(await checkRealDir(dir))) return
      for (let d = dir; d !== root && d.startsWith(root + path.sep); d = path.dirname(d)) folders.add(d)
      if (refused.has(index)) return
      try {
        if (!(await lstat(target)).isFile()) return
        await unlink(target)
        result.removed++
      } catch (error) {
        if (error?.code !== 'ENOENT') result.failed.push(String(file.path))
      }
    }))
  }
  // Deepest first. `rmdir` removes an empty folder only, so anything else kept there keeps its folder.
  for (const dir of [...folders].sort((a, b) => b.length - a.length)) {
    try {
      const stats = await lstat(dir)
      if (stats.isDirectory() && !stats.isSymbolicLink()) await rmdir(dir)
    } catch {}
  }
  return result
}
