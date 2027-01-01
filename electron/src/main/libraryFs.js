import fs from 'fs/promises'
import path from 'path'
import { defaultDownloadDir } from '../../../client/lib/defaultDownloadDir.js'
import { AUDIO_EXT_SET, IGNORE_MARKER_FILES, isIgnoredMediaDirName } from '../../../common/modules/library/mediaServerLayout.js'
import { VIDEO_FILE_EXTENSIONS } from '../../../common/modules/anime/videoFiles.js'
// Imported lazily inside revealInFolder so this module (and its allowlist/delete logic)
// can be exercised by a plain-node selftest without needing the Electron runtime.
let _shell
async function getShell () {
  if (!_shell) _shell = (await import('electron')).shell
  return _shell
}

/** The videos a download can bring (videoFiles.js): what the Library lists, watches for, plays and may delete. */
export const VIDEO_EXT = new Set(VIDEO_FILE_EXTENSIONS.map((ext) => `.${ext}`))
export const AUDIO_EXT = new Set(AUDIO_EXT_SET)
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
/** The saved player and folders that could not be reached when they were to be allowed (an unplugged drive): asked for again at the next start. */
const UPGRADE_AWAY_KEY = 'webtorrentAllowlistAway'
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
/** Why a delete failed when the file's drive is away: nothing is known of the file, so it is never told as deleted. */
export const NOT_CONNECTED = 'not-connected'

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
  rootStore?.get(ALLOWED_PLAYERS_KEY)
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
 * installation (gated by main-owned `persist.json`), refuses UNC/device paths and drive roots. What was away then is kept in
 * the same file and allowed at a later start that finds it; the page's settings are not asked a second time.
 */
export async function seedWebTorrentAllowlistOnce (settings) {
  if (!rootStore) return
  const seeded = rootStore.get(UPGRADE_SEEDED_KEY)
  if (rootStore.unread) return // not known whether it was done: a later start knows
  const before = rootStore.get(UPGRADE_AWAY_KEY)
  const away = { playerPath: '', folders: [] }
  if (seeded && !before) return
  let changed = false
  const wantedPlayer = seeded ? before.playerPath : settings?.playerPath
  const playerPath = typeof wantedPlayer === 'string' ? wantedPlayer.trim() : ''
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
      } catch {
        away.playerPath = resolved
      }
    }
  }
  const candidateDirs = seeded ? (Array.isArray(before.folders) ? before.folders : []) : [settings?.torrentPathNew, settings?.seasonal?.downloadPath]
  const addedDirs = []
  for (const raw of candidateDirs) {
    const clean = typeof raw === 'string' ? raw.trim() : ''
    if (!clean) continue
    const resolved = path.resolve(clean)
    try {
      const st = await fs.stat(resolved)
      if (st.isDirectory()) addedDirs.push(resolved)
    } catch {
      if (!away.folders.includes(resolved)) away.folders.push(resolved)
    }
  }
  if (addedDirs.length) {
    for (const r of addedDirs) registeredRoots.add(r)
    rootStore.set(ROOTS_KEY, [...registeredRoots].filter((r) => r !== DEFAULT_DOWNLOAD_DIR))
    changed = true
  }
  const stillAway = away.playerPath || away.folders.length ? away : null
  if (JSON.stringify(stillAway) !== JSON.stringify(before ?? null)) rootStore.set(UPGRADE_AWAY_KEY, stillAway)
  if (!seeded) rootStore.set(UPGRADE_SEEDED_KEY, true)
  if (changed) notifyAllowlistListeners()
}

export function addLibraryRoots (roots = []) {
  rootStore?.get(ROOTS_KEY) // a file that could not be read before gives its folders first, so the list saved below holds them
  for (const r of resolveRoots(roots)) registeredRoots.add(r)
  rootStore?.set(ROOTS_KEY, [...registeredRoots].filter((r) => r !== DEFAULT_DOWNLOAD_DIR))
  notifyAllowlistListeners()
}

/**
 * Merges picked local extension folders into the main-owned extension allowlist.
 * Only call from trusted native picker paths (`common:pickExtensionFolder`).
 */
export function addExtensionRoots (roots = []) {
  rootStore?.get(EXTENSION_ROOTS_KEY)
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
  readSavedRoots(store)
  // The file could not be read at this start: its folders are allowed as soon as it can be.
  store.onReadLate?.(() => {
    readSavedRoots(store)
    notifyAllowlistListeners()
  })
}

function readSavedRoots (store) {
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
 * A path written so that other programs open exactly it. Windows drops a dot at the end of a folder's name for most programs
 * ("Show.\01.mkv" becomes "Show\01.mkv", which is not there); this app makes and reads such folders under their own name.
 * @param {string} filePath a whole path @param {string} [platform]
 */
export function exactPath (filePath, platform = process.platform) {
  return platform === 'win32' && /[. ][\\/]/.test(filePath) ? path.win32.toNamespacedPath(filePath) : filePath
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

/**
 * Symlink/junction-safe async check for sidecar external audio playback (`audio-add`):
 * allows recognized audio extensions inside a registered Library root, or sitting beside
 * a file explicitly picked via `common:pickVideoFile`.
 * @param {string} filePath
 * @returns {Promise<{ allowed: boolean, realPath?: string, notFound?: boolean }>}
 */
export async function isAllowedAudioPathReal (filePath) {
  if (!filePath || typeof filePath !== 'string') return { allowed: false }
  const resolved = path.resolve(filePath)
  if (!AUDIO_EXT.has(path.extname(resolved).toLowerCase())) return { allowed: false }
  const inRegisteredLexically = [...registeredRoots].some((root) => isInsideRoot(resolved, root))
  const inPickedDirLexically = [...pickedVideoFiles].some((vp) => normalizeForCompare(path.dirname(resolved)) === normalizeForCompare(path.dirname(vp)))
  if ((isUncOrDevicePath(filePath) || isUncOrDevicePath(resolved)) && !inRegisteredLexically && !inPickedDirLexically) {
    return { allowed: false }
  }
  let real
  try {
    real = await fs.realpath(resolved)
  } catch (err) {
    if (err?.code === 'ENOENT' && (inRegisteredLexically || inPickedDirLexically)) {
      return { allowed: false, notFound: true }
    }
    return { allowed: false }
  }
  if (!AUDIO_EXT.has(path.extname(real).toLowerCase())) return { allowed: false }
  for (const vp of pickedVideoFiles) {
    if (normalizeForCompare(path.dirname(real)) === normalizeForCompare(path.dirname(vp))) {
      return { allowed: true, realPath: real }
    }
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

/**
 * @param {string} root @param {Array<{ path: string, size: number, mtime: number }>} out
 * @param {Array<{ root: string, message: string }>} errors what could not be read, each by its own path
 * @param {string[]} skipped links that were not followed
 * @param {Set<string>} seen the files listed so far: one folder can lie inside another
 */
async function walk (root, out, errors, extSet = VIDEO_EXT, skipped = [], seen = new Set()) {
  const dirQueue = [{ dir: root, depth: 0 }]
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
    await runPool(batch, async ({ dir, depth }) => {
      let entries
      try {
        entries = await fs.readdir(dir, { withFileTypes: true })
      } catch (e) {
        errors.push({ root: dir, message: e.message })
        return
      }
      // Honor standard `.ignore` (Jellyfin/Emby), `.plexignore` (Plex), and `.nomedia` (Android/Kodi)
      // marker files inside any subdirectory (never blocks the explicitly chosen root itself).
      if (depth > 0 && entries.some((ent) => ent.isFile() && IGNORE_MARKER_FILES.has(ent.name.toLowerCase()))) {
        return
      }
      for (const ent of entries) {
        const full = path.join(dir, ent.name)
        if (ent.isDirectory()) {
          // Skip media-server utility directories at any depth and per-show extras folders (`Extras`, `Shorts`, etc.) nested under a show.
          if (!isIgnoredMediaDirName(ent.name, { depth })) dirQueue.push({ dir: full, depth: depth + 1 })
        } else if (!ent.isFile()) {
          skipped.push(full)
        } else if (extSet.has(path.extname(ent.name).toLowerCase()) && !seen.has(full)) {
          seen.add(full)
          fileQueue.push(full)
        }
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

/**
 * The folders a listing may read. A network folder that was not picked is never touched, and is named in `errors` as not looked at:
 * left out in silence it read as an empty folder, and the Library forgot every file in it (the saved folders can be unread at a start).
 * @param {string[]} roots @param {Array<{ root: string, message: string }>} errors
 */
function readableRoots (roots, errors) {
  return resolveRoots(roots).filter((root) => {
    if (!isUncOrDevicePath(root) || isLexicallyInRegisteredRoots(root)) return true
    errors.push({ root, message: 'Not a picked folder: not looked at' })
    return false
  })
}

// `listVideoFiles` intentionally does NOT call addLibraryRoots/registeredRoots — listing
// (scanning) is separate from delete authorization. The renderer may ask to scan any
// path (e.g. a library folder from settings), but that must never grant delete rights
// over it; only a successful native folder-picker selection does that (see dialog.js).
// `skipped`: links in those folders, which are not followed. What lies behind one is not known to be gone.
async function listFiles (roots, extSet) {
  const files = []
  const errors = []
  const skipped = []
  const seen = new Set()
  for (const root of readableRoots(roots, errors)) await walk(root, files, errors, extSet, skipped, seen)
  return { files, errors, skipped: [...new Set(skipped)] }
}

export async function listVideoFiles (roots = []) {
  return listFiles(roots, VIDEO_EXT)
}

/**
 * List standalone sidecar audio files (`.m4a`, `.mka`, `.flac`, `.opus`, etc.) under the given roots.
 * Same read-only security model as `listVideoFiles`: never widens `registeredRoots`.
 * @param {string[]} roots
 */
export async function listAudioFiles (roots = []) {
  return listFiles(roots, AUDIO_EXT)
}

/**
 * Whether the place a missing file was in can be read, so "not there" means it is gone: its drive answers, and the nearest folder
 * above it that is there is no link to a place that is away. A whole show folder removed from a connected drive is gone.
 * @param {string} filePath an absolute path
 */
async function isPlaceConnected (filePath) {
  const there = (p) => fs.stat(p).then(() => true, () => false)
  if (process.platform === 'win32') {
    if (!(await there(path.parse(filePath).root))) return false
  } else {
    // A drive is a folder like any other here: the picked folder itself has to be there.
    const root = [...registeredRoots].find((r) => r !== DEFAULT_DOWNLOAD_DIR && isInsideRoot(filePath, r))
    if (root && !(await there(root))) return false
  }
  for (let folder = path.dirname(filePath); ; folder = path.dirname(folder)) {
    try {
      return (await fs.lstat(folder)).isSymbolicLink() ? await there(folder) : true
    } catch (err) {
      if ((err?.code !== 'ENOENT' && err?.code !== 'ENOTDIR') || folder === path.dirname(folder)) return false
    }
  }
}

/**
 * Symlink/junction-safe async check for delete/cleanup authorization: strictly requires the resolved
 * realpath to be a video file inside a main-owned `registeredRoots` folder (never `pickedVideoFiles`).
 * @param {string} filePath
 * @returns {Promise<{ allowed: boolean, realPath?: string, notFound?: boolean, notConnected?: boolean }>} `notFound`: gone from a
 *   place that is there; `notConnected`: its drive is away
 */
export async function isAllowedDeletePathReal (filePath) {
  if (!filePath || typeof filePath !== 'string') return { allowed: false }
  const resolved = path.resolve(filePath)
  if (!VIDEO_EXT.has(path.extname(resolved).toLowerCase())) return { allowed: false }
  let real
  try {
    real = await fs.realpath(resolved)
  } catch (err) {
    if ([...registeredRoots].some((root) => isInsideRoot(resolved, root))) {
      if (!(await isPlaceConnected(resolved))) return { allowed: false, notConnected: true }
      if (err?.code === 'ENOENT') return { allowed: false, notFound: true }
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
 * already gone counts as deleted; one on a drive that is not connected does not. `failed[].code` is `NOT_ALLOWED` for a path
 * outside the picked folders, `NOT_CONNECTED` for a drive that is away, else the system's own code (EBUSY, EPERM, ...).
 */
export async function deleteFiles (paths = []) {
  const list = Array.isArray(paths) ? paths : []
  const deleted = []
  const failed = []
  const CONCURRENCY = 16
  const notConnected = () => Object.assign(new Error('The drive this file is on is not connected'), { code: NOT_CONNECTED })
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
        if (check.notConnected) throw notConnected()
        if (check.notFound) {
          deleted.push(p)
          return
        }
        if (!check.allowed || !check.realPath) {
          throw Object.assign(new Error('Path not under a registered library root'), { code: NOT_ALLOWED })
        }
        await fs.unlink(check.realPath)
        deleted.push(p)
      } catch (err) {
        // Gone between the look and the delete; or the drive was pulled out in between.
        const gone = err.code === 'ENOENT' && await isPlaceConnected(path.resolve(p))
        const e = err.code === 'ENOENT' && !gone ? notConnected() : err
        if (gone) deleted.push(p)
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
  try { await fs.access(target) } catch { return false } // gone, or its drive is away: nothing would open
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
