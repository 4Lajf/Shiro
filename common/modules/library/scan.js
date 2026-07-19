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
import AnimeResolver from '@/modules/anime/animeresolver.js'
import { upsertDiskEntries } from './diskMap.js'
import { resolveScanMatch } from './episodeMath.js'
import Debug from 'debug'
const debug = Debug('ui:library:scan')

const UPSERT_BATCH_SIZE = 50

/** @returns {string[]} Unique, non-empty library root folders configured by the user. */
export function getLibraryRoots () {
  const roots = []
  if (settings.value.torrentPathNew) roots.push(settings.value.torrentPathNew)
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

    const fileResolved = (await AnimeResolver.resolveFileAnime(file.path))?.[0]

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

  debug(`Scan complete: ${matched} matched, ${unmatched} unmatched, ${errors.length} error(s)`)
  return { matched, unmatched, errors }
}
