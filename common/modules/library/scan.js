/**
 * Scans the user's configured library folders for video files and resolves each one to an
 * AniList media + episode via Anitomy/AnimeResolver, persisting matches into the disk map.
 *
 * Depends on browser-only modules (bridge/settings/AnimeResolver/cache), so this is verified by
 * code review rather than a plain-Node selftest — see `episodeMath.js`/`aggregate.js`/
 * `diskMapVerify.js` (and their selftest.mjs) for the pure-testable half of this feature.
 */
import { COMMON } from '@/modules/bridge.js'
import { settings } from '@/modules/settings.js'
import { SUPPORTS } from '@/modules/support.js'
import AnimeResolver from '@/modules/anime/animeresolver.js'
import { libraryDiskMap, upsertDiskEntries, removeDiskPaths } from './diskMap.js'
import { resolveScanMatch } from './episodeMath.js'
import Debug from 'debug'
import { fileNameOf } from './paths.js'
const debug = Debug('ui:library:scan')

const UPSERT_BATCH_SIZE = 50

/** The app's own download folder when none is set (the main process names it; null where there is none, as on Android). */
let defaultDownloadFolder = null
/** Asks the main process once, at start (initLibrary), before any scan. */
export async function loadDefaultDownloadFolder () {
  try { defaultDownloadFolder = (await COMMON.defaultDownloadFolder?.()) || null } catch { defaultDownloadFolder = null }
  return defaultDownloadFolder
}

/**
 * @returns {string[]} Unique, non-empty library root folders: the download folder (the app's own when none is set: a viewer
 * who never picked one still sees what the app downloaded, coordinator 2026-11-10) and the folders the user added.
 */
export function getLibraryRoots () {
  const roots = []
  if (settings.value.torrentPathNew) roots.push(settings.value.torrentPathNew)
  // The temporary folder only while no folder is chosen (owner 2026-11-10: the default is only the fallback). Scanning it beside a
  // chosen folder looked up every file left there on AniList each time the Library opened: on this PC that is D:/tmp/webtorrent, and
  // the app check's next step ran into AniList's refusals three times in a row.
  else if (defaultDownloadFolder) roots.push(defaultDownloadFolder)
  for (const folder of settings.value.libraryFolders || []) {
    if (folder) roots.push(folder)
  }
  return [...new Set(roots)]
}

/**
 * Returns the name of the immediate parent folder for a file path, using string splitting only
 * (no Node `path` module — this runs in the renderer, which has no filesystem access).
 *
 * @param {string} filePath
 * @returns {string}
 */
function parentFolderName (filePath) {
  const normalized = String(filePath || '').replace(/\\/g, '/')
  const parts = normalized.split('/').filter(Boolean)
  return parts.length >= 2 ? parts[parts.length - 2] : ''
}

/**
 * Whether `filePath` is `root` itself or nested under it, via string-prefix comparison (no Node
 * `path` module — this runs in the renderer). Used only to scope post-scan disk-map pruning to
 * paths under the roots this walk actually covered.
 *
 * @param {string} filePath
 * @param {string} root
 * @returns {boolean}
 */
function isPathUnderRoot (filePath, root) {
  const normalize = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '')
  const normPath = normalize(filePath)
  const normRoot = normalize(root)
  if (!normRoot) return false
  return normPath === normRoot || normPath.startsWith(normRoot + '/')
}

/**
 * Walks the configured library roots, resolving each discovered video file to a media/episode
 * pair via Anitomy + AnimeResolver, and persists matches to the disk map in batches.
 *
 * Falls back to identifying the show from the parent folder name (Taiga-style, one-file-per-show
 * folder layouts) when the file name itself fails to resolve. Only the media identity comes from
 * that folder probe — the episode number must still come from the file name itself, otherwise
 * the file counts as unmatched even though the show was identified.
 *
 * @param {{ onProgress?: (progress: { current: number, total: number }) => void }} [opts]
 * @returns {Promise<{ matched: number, unmatched: number, errors: Array<{ root: string, message: string }> }>}
 */
export async function scanLibraryFolders ({ onProgress } = {}) {
  const roots = getLibraryRoots()
  const { files, errors } = await COMMON.listVideoFiles(roots)
  debug(`Scanning ${files.length} video file(s) across ${roots.length} root(s)`)

  let matched = 0
  let unmatched = 0
  /** @type {Array<{ path: string, mediaId: number, episode: number, mtime?: number, size?: number }>} */
  const batch = []

  for (let i = 0; i < files.length; i++) {
    const file = files[i]
    onProgress?.({ current: i + 1, total: files.length })

    const fileResolved = (await AnimeResolver.resolveFileAnime(fileNameOf(file.path)))?.[0]

    const folder = parentFolderName(file.path)
    let folderResolved
    if ((!fileResolved?.media?.id || fileResolved?.failed) && folder) {
      // Taiga-style layout: identify the show from the parent folder using a synthetic probe
      // filename. This probe is ONLY for identifying the media — its "- 01" episode is fake and
      // must never be persisted; if the real file name had no valid episode, this file stays
      // unmatched even though the show was identified. See `resolveScanMatch`.
      folderResolved = (await AnimeResolver.resolveFileAnime(`${folder} - 01.mkv`))?.[0]
    }

    const match = resolveScanMatch({
      fileMediaId: fileResolved?.media?.id,
      fileFailed: fileResolved?.failed,
      fileEpisode: fileResolved?.episode,
      folderMediaId: folderResolved?.media?.id,
      folderFailed: folderResolved?.failed
    })
    if (!match) {
      unmatched++
      continue
    }

    matched++
    batch.push({ path: file.path, mediaId: match.mediaId, episode: match.episode, mtime: file.mtime, size: file.size })
    if (batch.length >= UPSERT_BATCH_SIZE) upsertDiskEntries(batch.splice(0, batch.length))
  }
  if (batch.length) upsertDiskEntries(batch)

  // Prune stale disk-map entries for roots this walk fully covered: a tracked path under one of those roots that was not in
  // this listing (`seenPaths` is every file `listVideoFiles` returned) was moved or deleted outside the app. Roots that hit an
  // error are excluded, since a partial listing is not trustworthy. Skipped on Android/Capacitor, where `COMMON.listVideoFiles`
  // is a no-op stub (`bridge.js#commonDefaults`) that always reports zero files: pruning would wipe disk-map entries that a
  // desktop scan (or a synced settings profile) populated.
  if (roots.length && !SUPPORTS.isAndroid) {
    const seenPaths = new Set(files.map(file => file.path))
    const erroredRoots = new Set(roots.filter(root => errors.some(err => isPathUnderRoot(err.root, root))))
    const walkedRoots = roots.filter(root => !erroredRoots.has(root))
    if (walkedRoots.length) {
      const stale = Object.keys(libraryDiskMap.value).filter(path =>
        !seenPaths.has(path) && walkedRoots.some(root => isPathUnderRoot(path, root))
      )
      if (stale.length) {
        removeDiskPaths(stale)
        debug(`Pruned ${stale.length} stale disk-map entr${stale.length === 1 ? 'y' : 'ies'} after scan`)
      }
    }
  }

  debug(`Scan complete: ${matched} matched, ${unmatched} unmatched, ${errors.length} error(s)`)
  return { matched, unmatched, errors }
}
