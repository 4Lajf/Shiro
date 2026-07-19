/**
 * Library module barrel: folder scanning (`scan.js`), disk map persistence (`diskMap.js`),
 * user-list flattening (`lists.js`), card math (`aggregate.js`/`episodeMath.js`), and the
 * torrent <-> media/episode lookup used to enrich cards with in-flight/seeding torrents.
 *
 * Depends on browser-only modules (cache/torrent stores/animehash), so — like `scan.js` — this
 * is verified by code review rather than a plain-Node selftest.
 */
import { getId } from '@/modules/anime/animehash.js'
import { loadedTorrent, stagingTorrents, seedingTorrents, completedTorrents } from '@/modules/torrent.js'
import { isSafeToUntrack } from './actions.js'
import { COMMON } from '@/modules/bridge.js'
import { settings } from '@/modules/settings.js'
import { getLibraryRoots, scanLibraryFolders } from './scan.js'
import { loadDiskMap, verifyDiskMap } from './diskMap.js'
import Debug from 'debug'
const debug = Debug('ui:library:index')

/**
 * Every torrent hash the client currently knows about: the loaded torrent plus whatever's in
 * the staging/seeding/completed lists. This is the live set `torrentInfoForMedia` resolves
 * against — never an arbitrary probed range.
 *
 * @returns {string[]}
 */
function currentTorrentHashes () {
  const hashes = new Set()
  if (loadedTorrent.value?.infoHash) hashes.add(loadedTorrent.value.infoHash)
  for (const torrent of stagingTorrents.value) if (torrent?.infoHash) hashes.add(torrent.infoHash)
  for (const torrent of seedingTorrents.value) if (torrent?.infoHash) hashes.add(torrent.infoHash)
  for (const torrent of completedTorrents.value) if (torrent?.infoHash) hashes.add(torrent.infoHash)
  return [...hashes]
}

/**
 * Collects the episodes and torrent hashes currently relevant to a media, for building a
 * library card's `torrentEpisodes`/`torrentHashes` (see `aggregate.js#buildLibraryCard`).
 *
 * Walks every torrent hash the client currently knows about (loaded/staging/seeding/completed —
 * see `currentTorrentHashes`) and looks up its resolved anime-hash entry via `getId` from
 * `animehash.js` to see whether it belongs to this media: either the entry's own top-level
 * `mediaId`/`episode`, or — for batch releases recorded per-file — any `files[]` entry whose
 * `mediaId` matches. This replaces probing episodes 1..N through `getHash`, which could report
 * torrents for hashes no longer tracked by the client.
 *
 * @param {number} mediaId
 * @returns {{ episodes: number[], hashes: string[] }}
 */
export function torrentInfoForMedia (mediaId) {
  if (!mediaId) return { episodes: [], hashes: [] }

  const episodeSet = new Set()
  const hashSet = new Set()

  for (const hash of currentTorrentHashes()) {
    const item = getId(hash, {}, true)
    if (!item) continue

    if (Array.isArray(item.files) && item.files.length) {
      const matches = item.files.filter(file => file.mediaId === mediaId)
      if (!matches.length) continue
      hashSet.add(hash)
      for (const file of matches) {
        if (Number.isFinite(file.episode) && file.episode > 0) episodeSet.add(file.episode)
      }
    } else if (item.mediaId === mediaId) {
      hashSet.add(hash)
      if (Number.isFinite(item.episode) && item.episode > 0) episodeSet.add(item.episode)
    }
  }

  debug(`Found ${hashSet.size} torrent hash(es) across ${episodeSet.size} episode(s) for media ${mediaId}`)
  return { episodes: [...episodeSet].sort((a, b) => a - b), hashes: [...hashSet] }
}

/**
 * Whether a completed torrent hash is safe to `untrack` after removing `mediaId`'s files: looks
 * up the hash's resolved-hash entry (batch releases may map multiple mediaIds per hash) and
 * defers to `isSafeToUntrack` so a hash still relevant to another show is left tracked instead
 * of being blindly untracked alongside this card's other hashes.
 *
 * @param {string} hash
 * @param {number} mediaId
 * @param {{ deleteFailed?: boolean }} [opts]
 * @returns {boolean}
 */
export function isHashSafeToUntrack (hash, mediaId, { deleteFailed = false } = {}) {
  const hashItem = getId(hash, {}, true)
  return isSafeToUntrack({ hashItem, mediaId, deleteFailed })
}

/**
 * App-startup hook: loads the persisted disk map, drops entries whose files vanished outside
 * the app (via `COMMON.pathExists` — a no-op stub that returns `false` on Android/Capacitor,
 * so nothing is dropped there since there's nothing to verify against a real filesystem), and
 * — only if the user opted in via `libraryScanOnStartup` — runs a full folder rescan.
 *
 * Safe to call unconditionally on every platform: `getLibraryRoots`/`COMMON.listVideoFiles`
 * already no-op to an empty list on Android/Capacitor (see `commonDefaults` in bridge.js), so
 * this never throws when there's nothing to scan — cards there still populate from torrents via
 * `torrentInfoForMedia`.
 *
 * @returns {Promise<void>}
 */
export async function initLibrary () {
  loadDiskMap()

  const roots = getLibraryRoots()
  if (roots.length) {
    const { removed } = await verifyDiskMap((p) => COMMON.pathExists(p))
    if (removed.length) debug(`Startup verify dropped ${removed.length} missing disk-map entr${removed.length === 1 ? 'y' : 'ies'}`)
  }

  if (settings.value.libraryScanOnStartup) {
    const { matched, unmatched, errors } = await scanLibraryFolders()
    debug(`Startup scan: ${matched} matched, ${unmatched} unmatched, ${errors.length} error(s)`)
  }
}

export { getLibraryRoots, scanLibraryFolders } from './scan.js'
export { loadLibraryLists, flattenUserLists, STATUSES } from './lists.js'
export {
  libraryDiskMap,
  loadDiskMap,
  persistDiskMap,
  upsertDiskEntries,
  removeDiskPaths,
  filesForMedia,
  verifyDiskMap
} from './diskMap.js'
export { buildLibraryCard, mediaSortTitle } from './aggregate.js'
export { resolveAiredCount, resolveTotalCount, uniqueEpisodeCount, barWidths } from './episodeMath.js'
export { nextPlayEpisode, nextDownloadEpisode, diskPathsForCard, availableEpisodes } from './actions.js'
