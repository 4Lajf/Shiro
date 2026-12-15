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

export const VIDEO_EXT = new Set(['.mkv', '.mp4', '.avi', '.mov', '.wmv', '.flv', '.webm', '.m4v', '.ts', '.m2ts'])
export const EXTENSION_EXT = new Set(['.js', '.mjs', '.json'])

// Files explicitly chosen by the user through the native video picker (`common:pickVideoFile`).
// Kept in-memory only and checked alongside `registeredRoots` for read-only local playback.
const pickedVideoFiles = new Set()

// Main-owned allowlist. The renderer's `allowedRoots` argument to deleteFiles is NOT
// trusted for authorization (a compromised/malicious renderer could pass e.g. 'C:\\').
// Roots are added ONLY via `addLibraryRoots`, which is only ever called by main-process
// code after a successful native folder-picker selection (`common:pickFolder` in
// dialog.js), and via `loadLibraryRoots`, which reads back the folders picked in earlier
// runs. No renderer-reachable IPC may add to this set — `listVideoFiles` walks
// whatever roots the renderer asks it to scan, but must never widen this allowlist.
const registeredRoots = new Set()
// Main-owned allowlist for local extension directories chosen via `common:pickExtensionFolder`.
// Kept strictly separate from `registeredRoots` so video/download folders are never code-loading roots.
const extensionRoots = new Set()
// Main-owned allowlist for external video player binaries chosen via `common:pickFile`.
const allowedPlayers = new Set()
const allowlistListeners = new Set()
// Where the picked folders are kept between runs, so deleting still works after a restart: the main process's own
// persist.json (`loadLibraryRoots`). A file the renderer cannot write.
let rootStore = null
const ROOTS_KEY = 'libraryRoots'
const EXTENSION_ROOTS_KEY = 'extensionRoots'
const ALLOWED_PLAYERS_KEY = 'allowedPlayers'
const UPGRADE_SEEDED_KEY = 'webtorrentAllowlistSeeded'
// The app's own download folder when none is picked (the engine writes there: client/lib/defaultDownloadDir.js), allowed from the
// start and never saved: a viewer who set no folder still sees and frees what the app downloaded (coordinator 2026-11-10).
export const DEFAULT_DOWNLOAD_DIR = path.resolve(defaultDownloadDir())
registeredRoots.add(DEFAULT_DOWNLOAD_DIR)

function normalizeForCompare (p) {
  const resolved = path.resolve(p)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function isInsideRoot (filePath, root) {
  const resolved = normalizeForCompare(filePath)
  const rootResolved = normalizeForCompare(root)
  if (resolved === rootResolved) return true
  const prefix = rootResolved.endsWith(path.sep) ? rootResolved : rootResolved + path.sep
  return resolved.startsWith(prefix)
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
function notifyAllowlistListeners () {
  const snap = getWebTorrentAllowlist()
  for (const fn of allowlistListeners) {
    try { fn(snap) } catch {}
  }
}

export function onAllowlistChange (fn) {
  if (typeof fn !== 'function') return () => {}
  allowlistListeners.add(fn)
  return () => allowlistListeners.delete(fn)
}

export function getWebTorrentAllowlist () {
  return {
    roots: [...registeredRoots],
    players: [...allowedPlayers]
  }
}

export function addAllowedPlayer (filePath) {
  if (!filePath || typeof filePath !== 'string') return ''
  const trimmed = filePath.trim()
  if (!trimmed || isUncOrDevicePath(trimmed)) return ''
  const resolved = path.resolve(trimmed)
  if (isUncOrDevicePath(resolved)) return ''
  allowedPlayers.add(resolved)
  rootStore?.set(ALLOWED_PLAYERS_KEY, [...allowedPlayers])
  notifyAllowlistListeners()
  return resolved
}

export function getAllowedPlayers () {
  return [...allowedPlayers]
}

/**
 * One-time upgrade migration for users who already configured a custom external player or
 * download folder before the main-owned WebTorrent allowlist existed. Runs at most once per
 * installation (gated by main-owned `persist.json`), refuses UNC/device paths and drive roots.
 */
export async function seedWebTorrentAllowlistOnce (settings) {
  if (!rootStore || rootStore.get(UPGRADE_SEEDED_KEY)) return
  rootStore.set(UPGRADE_SEEDED_KEY, true)
  let changed = false
  const playerPath = typeof settings?.playerPath === 'string' ? settings.playerPath.trim() : ''
  if (playerPath && !isUncOrDevicePath(playerPath)) {
    const resolved = path.resolve(playerPath)
    if (!isUncOrDevicePath(resolved)) {
      try {
        const st = await fs.stat(resolved)
        if (st.isFile()) {
          allowedPlayers.add(resolved)
          rootStore.set(ALLOWED_PLAYERS_KEY, [...allowedPlayers])
          changed = true
        }
      } catch {}
    }
  }
  const candidateDirs = [settings?.torrentPathNew, settings?.seasonal?.downloadPath]
  const addedDirs = []
  for (const raw of candidateDirs) {
    const clean = typeof raw === 'string' ? raw.trim() : ''
    if (!clean) continue
    const resolved = path.resolve(clean)
    try {
      const st = await fs.stat(resolved)
      if (st.isDirectory()) addedDirs.push(resolved)
    } catch {}
  }
  if (addedDirs.length) {
    for (const r of addedDirs) registeredRoots.add(r)
    rootStore.set(ROOTS_KEY, [...registeredRoots].filter((r) => r !== DEFAULT_DOWNLOAD_DIR))
    changed = true
  }
  if (changed) notifyAllowlistListeners()
}

export function addLibraryRoots (roots = []) {
  for (const r of resolveRoots(roots)) registeredRoots.add(r)
  rootStore?.set(ROOTS_KEY, [...registeredRoots].filter((r) => r !== DEFAULT_DOWNLOAD_DIR))
  notifyAllowlistListeners()
}

/**
 * Merges picked local extension folders into the main-owned extension allowlist.
 * Only call from trusted native picker paths (`common:pickExtensionFolder`).
 */
export function addExtensionRoots (roots = []) {
  for (const r of resolveRoots(roots)) extensionRoots.add(r)
  rootStore?.set(EXTENSION_ROOTS_KEY, [...extensionRoots])
}

export function getExtensionRoots () {
  return [...extensionRoots]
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
  const savedExt = store.get(EXTENSION_ROOTS_KEY)
  for (const r of resolveRoots(Array.isArray(savedExt) ? savedExt.filter(s => typeof s === 'string') : [])) extensionRoots.add(r)
  const savedPlayers = store.get(ALLOWED_PLAYERS_KEY)
  for (const p of resolveRoots(Array.isArray(savedPlayers) ? savedPlayers.filter(s => typeof s === 'string' && !isUncOrDevicePath(s)) : [])) {
    if (!isUncOrDevicePath(p)) allowedPlayers.add(p)
  }
}

/** The app's own download folder when none is set, for the Library to scan (read-only: it adds nothing). */
export function defaultDownloadFolder () {
  return DEFAULT_DOWNLOAD_DIR
}

export function getRegisteredRoots () {
  return [...registeredRoots]
}

/**
 * Remember one video file chosen through the native OS file picker so read-only local playback can stream it.
 * Never grants delete access (that still requires `registeredRoots`).
 * @param {string} filePath
 */
export function registerPickedVideoFile (filePath) {
  if (!filePath || typeof filePath !== 'string') return ''
  const resolved = path.resolve(filePath)
  if (!VIDEO_EXT.has(path.extname(resolved).toLowerCase())) return ''
  pickedVideoFiles.add(normalizeForCompare(resolved))
  return resolved
}

/**
 * Whether `filePath` is an allowed video file for local playback (inside a registered Library/download root,
 * or explicitly chosen by the user via `common:pickVideoFile`).
 * @param {string} filePath
 */
export function isAllowedVideoPath (filePath) {
  if (!filePath || typeof filePath !== 'string') return false
  const resolved = path.resolve(filePath)
  if (!VIDEO_EXT.has(path.extname(resolved).toLowerCase())) return false
  if (pickedVideoFiles.has(normalizeForCompare(resolved))) return true
  return [...registeredRoots].some((root) => isInsideRoot(resolved, root))
}

export function isUncOrDevicePath (filePath) {
  if (typeof filePath !== 'string') return false
  return /^(?:\\\\|\/\/)/.test(filePath.trim())
}

/**
 * Symlink/junction-safe async check for local video playback: resolves realpath of both the target
 * file and each registered root so junctioned Library folders stay allowed while links pointing
 * outside allowed roots are rejected.
 * @param {string} filePath
 * @returns {Promise<{ allowed: boolean, realPath?: string }>}
 */
export async function isAllowedVideoPathReal (filePath) {
  if (!filePath || typeof filePath !== 'string') return { allowed: false }
  const resolved = path.resolve(filePath)
  if (!VIDEO_EXT.has(path.extname(resolved).toLowerCase())) return { allowed: false }
  // Gate UNC/device paths before touching disk so untrusted paths cannot trigger outbound SMB/NTLMv2 auth.
  if ((isUncOrDevicePath(filePath) || isUncOrDevicePath(resolved)) && !isAllowedVideoPath(resolved)) {
    return { allowed: false }
  }
  let real
  try {
    real = await fs.realpath(resolved)
  } catch (err) {
    // Distinguish missing files inside allowed roots from unauthorized paths without leaking existence outside roots.
    if (err?.code === 'ENOENT' && isAllowedVideoPath(resolved)) {
      return { allowed: false, notFound: true }
    }
    return { allowed: false }
  }
  if (!VIDEO_EXT.has(path.extname(real).toLowerCase())) return { allowed: false }
  if (pickedVideoFiles.has(normalizeForCompare(resolved)) || pickedVideoFiles.has(normalizeForCompare(real))) {
    return { allowed: true, realPath: real }
  }
  for (const root of registeredRoots) {
    if (isInsideRoot(real, root)) return { allowed: true, realPath: real }
    try {
      const realRoot = await fs.realpath(root)
      if (isInsideRoot(real, realRoot)) return { allowed: true, realPath: real }
    } catch {}
  }
  return { allowed: false }
}

const WALK_CONCURRENCY = 16

async function walk (root, out, errors) {
  const dirQueue = [root]
  const fileQueue = []

  const runPool = async (items, worker) => {
    let idx = 0
    const runners = Array.from({ length: Math.min(WALK_CONCURRENCY, items.length) }, async () => {
      while (idx < items.length) {
        const current = idx++
        await worker(items[current], current)
      }
    })
    await Promise.all(runners)
  }

  // Breadth-first concurrent directory listing avoids serial I/O stalls on large libraries while bounding open handles.
  while (dirQueue.length) {
    const batch = dirQueue.splice(0, dirQueue.length)
    await runPool(batch, async (dir) => {
      let entries
      try {
        entries = await fs.readdir(dir, { withFileTypes: true })
      } catch (e) {
        errors.push({ root: dir, message: e.message })
        return
      }
      for (const ent of entries) {
        const full = path.join(dir, ent.name)
        if (ent.isDirectory()) dirQueue.push(full)
        else if (ent.isFile() && VIDEO_EXT.has(path.extname(ent.name).toLowerCase())) fileQueue.push(full)
      }
    })
  }

  if (fileQueue.length) {
    // Sort paths and place stat results by index so concurrent listing keeps deterministic output order.
    fileQueue.sort()
    const results = new Array(fileQueue.length)
    await runPool(fileQueue, async (full, i) => {
      try {
        const st = await fs.stat(full)
        results[i] = { path: full, size: st.size, mtime: st.mtimeMs }
      } catch (e) {
        errors.push({ root: full, message: e.message })
      }
    })
    for (let i = 0; i < results.length; i++) {
      if (results[i]) out.push(results[i])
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
  const unique = resolveRoots(roots).filter((root) => !isUncOrDevicePath(root) || isLexicallyInRegisteredRoots(root))
  for (const root of unique) await walk(root, files, errors)
  return { files, errors }
}

/**
 * Symlink/junction-safe async check for delete/cleanup authorization: strictly requires the resolved
 * realpath to be a video file inside a main-owned `registeredRoots` folder (never `pickedVideoFiles`).
 * @param {string} filePath
 * @returns {Promise<{ allowed: boolean, realPath?: string, notFound?: boolean }>}
 */
export async function isAllowedDeletePathReal (filePath) {
  if (!filePath || typeof filePath !== 'string') return { allowed: false }
  const resolved = path.resolve(filePath)
  if (!VIDEO_EXT.has(path.extname(resolved).toLowerCase())) return { allowed: false }
  let real
  try {
    real = await fs.realpath(resolved)
  } catch (err) {
    if (err?.code === 'ENOENT' && [...registeredRoots].some((root) => isInsideRoot(resolved, root))) {
      return { allowed: false, notFound: true }
    }
    return { allowed: false }
  }
  if (!VIDEO_EXT.has(path.extname(real).toLowerCase())) return { allowed: false }
  for (const root of registeredRoots) {
    if (isInsideRoot(real, root)) return { allowed: true, realPath: real }
    try {
      const realRoot = await fs.realpath(root)
      if (isInsideRoot(real, realRoot)) return { allowed: true, realPath: real }
    } catch {}
  }
  return { allowed: false }
}

/**
 * Symlink/junction-safe check for `extension://` local extension file loads.
 * Only permits `.js`, `.mjs`, or `.json` files inside `extensionRoots` or explicitly provided extra roots.
 * Video/download folders (`registeredRoots`) are intentionally excluded.
 * @param {string} filePath
 * @param {string[]} [extraRoots]
 * @returns {Promise<{ allowed: boolean, realPath?: string, notFound?: boolean }>}
 */
export async function isAllowedExtensionPathReal (filePath, extraRoots = []) {
  if (!filePath || typeof filePath !== 'string') return { allowed: false }
  const resolved = path.resolve(filePath)
  if (!EXTENSION_EXT.has(path.extname(resolved).toLowerCase())) return { allowed: false }
  const roots = [...extensionRoots, ...resolveRoots(extraRoots)]
  let real
  try {
    real = await fs.realpath(resolved)
  } catch (err) {
    if (err?.code === 'ENOENT' && roots.some((root) => isInsideRoot(resolved, root))) {
      return { allowed: false, notFound: true }
    }
    return { allowed: false }
  }
  if (!EXTENSION_EXT.has(path.extname(real).toLowerCase())) return { allowed: false }
  for (const root of roots) {
    if (isInsideRoot(real, root)) return { allowed: true, realPath: real }
    try {
      const realRoot = await fs.realpath(root)
      if (isInsideRoot(real, realRoot)) return { allowed: true, realPath: real }
    } catch {}
  }
  return { allowed: false }
}

function isSameOrInsideRoot (targetPath, root) {
  return normalizeForCompare(path.resolve(targetPath)) === normalizeForCompare(path.resolve(root)) || isInsideRoot(targetPath, root)
}

/**
 * Synchronous lexical check against `registeredRoots`.
 * Allows UNC paths only when the user explicitly registered a UNC library root.
 * Safe to call when a drive or network share might currently be unplugged.
 * @param {string} filePath
 */
export function isLexicallyInRegisteredRoots (filePath) {
  if (!filePath || typeof filePath !== 'string') return false
  const resolved = path.resolve(filePath)
  return [...registeredRoots].some((root) => isSameOrInsideRoot(resolved, root))
}

/**
 * Check whether a file or directory path resolves inside (or equals) one of `registeredRoots`
 * (resolving symlinks/junctions on the nearest existing ancestor when the leaf does not exist yet).
 * @param {string} filePath
 * @returns {Promise<{ allowed: boolean, resolvedPath?: string }>}
 */
export async function isPathInRegisteredRoots (filePath) {
  if (!filePath || typeof filePath !== 'string') return { allowed: false }
  const resolved = path.resolve(filePath)
  if (![...registeredRoots].some((root) => isSameOrInsideRoot(resolved, root))) return { allowed: false }
  // Walk up to the nearest existing ancestor to catch symlink/junction escapes before creation.
  let probe = resolved
  const tail = []
  let ancestorReal = null
  for (let i = 0; i < 64; i++) {
    try {
      ancestorReal = await fs.realpath(probe)
      break
    } catch (err) {
      if (err?.code !== 'ENOENT' && err?.code !== 'ENOTDIR') return { allowed: false }
      const parent = path.dirname(probe)
      if (parent === probe) return { allowed: false }
      tail.unshift(path.basename(probe))
      probe = parent
    }
  }
  if (!ancestorReal) return { allowed: false }
  const effective = tail.length ? path.join(ancestorReal, ...tail) : ancestorReal
  for (const root of registeredRoots) {
    if (isSameOrInsideRoot(effective, root)) return { allowed: true, resolvedPath: effective }
    try {
      const realRoot = await fs.realpath(root)
      if (isSameOrInsideRoot(effective, realRoot)) return { allowed: true, resolvedPath: effective }
    } catch {}
  }
  return { allowed: false }
}

/**
 * Deletes files inside the picked folders only (`registeredRoots`, which only the main process controls). A file that is
 * already gone counts as deleted. `failed[].code` is `NOT_ALLOWED` for a path outside the picked folders, else the system's
 * own code (EBUSY, EPERM, ...).
 */
export async function deleteFiles (paths = []) {
  const list = Array.isArray(paths) ? paths : []
  const deleted = []
  const failed = []
  const CONCURRENCY = 16
  for (let i = 0; i < list.length; i += CONCURRENCY) {
    const chunk = list.slice(i, i + CONCURRENCY)
    await Promise.all(chunk.map(async (p) => {
      try {
        assertAllowed(p)
        const resolved = path.resolve(p)
        const lst = await fs.lstat(resolved).catch(() => null)
        if (lst?.isSymbolicLink?.()) {
          // Broken or valid symlink directly inside a registered root: verify its parent directory is inside a root and unlink the link itself.
          const parentReal = await fs.realpath(path.dirname(resolved)).catch(() => null)
          const parentCheck = parentReal ? await isPathInRegisteredRoots(parentReal) : null
          if (!parentCheck?.allowed) {
            throw Object.assign(new Error('Path not under a registered library root'), { code: NOT_ALLOWED })
          }
          await fs.unlink(resolved)
          deleted.push(p)
          return
        }
        const check = await isAllowedDeletePathReal(p)
        if (check.notFound) {
          deleted.push(p)
          return
        }
        if (!check.allowed || !check.realPath) {
          throw Object.assign(new Error('Path not under a registered library root'), { code: NOT_ALLOWED })
        }
        await fs.unlink(check.realPath)
        deleted.push(p)
      } catch (e) {
        if (e.code === 'ENOENT') deleted.push(p)
        else failed.push({ path: p, message: e.message, code: e.code || '' })
      }
    }))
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

/**
 * Free and total space for the specific folder where a download will be written (either a registered root or
 * the app's default temporary download folder). Returns `null` if the folder is not allowed or `statfs` fails.
 * @param {string} [folderPath]
 * @returns {Promise<{ drive: string, path: string, free: number, total: number, isTemp: boolean } | null>}
 */
export async function diskSpaceFor (folderPath = '') {
  const defaultDir = defaultDownloadFolder()
  const raw = String(folderPath || '').trim()
  const isTemp = !raw || (defaultDir && path.resolve(raw).toLowerCase() === path.resolve(defaultDir).toLowerCase())
  let target = isTemp ? defaultDir : path.resolve(raw)
  if (!target) return null
  if (!isTemp && !isLexicallyInRegisteredRoots(target)) {
    const check = await isPathInRegisteredRoots(target).catch(() => ({ allowed: false }))
    if (!check.allowed) return null
  }
  const drive = path.parse(path.resolve(target)).root || target
  let probe = target
  while (probe) {
    try {
      const st = await fs.statfs(probe)
      return { drive, path: target, free: st.bavail * st.bsize, total: st.blocks * st.bsize, isTemp: !!isTemp }
    } catch {}
    const parent = path.dirname(probe)
    if (parent === probe) break
    probe = parent
  }
  return null
}

export async function revealInFolder (filePath) {
  if (!filePath || typeof filePath !== 'string') return false
  const videoCheck = await isAllowedVideoPathReal(filePath)
  let target = videoCheck.allowed && videoCheck.realPath ? videoCheck.realPath : ''
  if (!target) {
    const rootCheck = await isPathInRegisteredRoots(filePath)
    if (rootCheck.allowed && rootCheck.resolvedPath) target = rootCheck.resolvedPath
  }
  if (!target) return false
  const shell = await getShell()
  shell.showItemInFolder(target)
  return true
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
  if (!filePath || typeof filePath !== 'string') return true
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
