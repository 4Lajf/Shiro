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
import { planRemoval } from './actions.js'
import { COMMON } from '@/modules/bridge.js'
import { settings } from '@/modules/settings.js'
import { SUPPORTS } from '@/modules/support.js'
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
 * `mediaId` matches.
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
 * Torrent hashes currently tracked for a specific media + episode.
 * @param {number} mediaId
 * @param {number} episode
 * @returns {string[]}
 */
export function torrentHashesForEpisode (mediaId, episode) {
  const ep = Number(episode)
  if (!mediaId || !Number.isFinite(ep) || ep < 1) return []

  const hashSet = new Set()
  for (const hash of currentTorrentHashes()) {
    const item = getId(hash, {}, true)
    if (!item) continue

    if (Array.isArray(item.files) && item.files.length) {
      if (item.files.some(f => f.mediaId === mediaId && Number(f.episode) === ep)) hashSet.add(hash)
    } else if (item.mediaId === mediaId && Number(item.episode) === ep) {
      hashSet.add(hash)
    }
  }
  return [...hashSet]
}

/**
 * What deleting a show's downloads from the Library (or, with `episode`, one episode's) removes and what stays
 * (`actions.js#planRemoval`): the show's scanned files and its downloads, except a download that also holds another show.
 *
 * @param {import('./types.js').LibraryCard} card
 * @param {number | null} [episode]
 */
export function removalPlanFor (card, episode = null) {
  const mediaId = card?.media?.id
  const hashes = episode == null ? card?.torrentHashes || [] : torrentHashesForEpisode(mediaId, episode)
  const names = new Map()
  for (const torrent of [loadedTorrent.value, ...stagingTorrents.value, ...seedingTorrents.value, ...completedTorrents.value]) {
    if (torrent?.infoHash && torrent.name) names.set(torrent.infoHash, torrent.name)
  }
  return planRemoval({
    mediaId,
    episode,
    files: card?.files || [],
    torrents: hashes.map(hash => ({ hash, name: names.get(hash), item: getId(hash, {}, true) }))
  })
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
    lastLibraryOpenScanAt = Date.now()
    debug(`Startup scan: ${matched} matched, ${unmatched} unmatched, ${errors.length} error(s)`)
  }
}

/** Minimum gap between automatic scans when opening the Library tab (ms). */
const LIBRARY_OPEN_SCAN_COOLDOWN_MS = 5 * 60 * 1000

let lastLibraryOpenScanAt = 0
let libraryOpenScanInFlight = false

/**
 * Quiet background scan when the Library tab is opened.
 * Skips if a scan is already running, no roots are configured, or the cooldown has not elapsed
 * (avoids re-walking large libraries on every tab switch). Does not toast or block the UI.
 *
 * @returns {Promise<{ ran: boolean, matched?: number, unmatched?: number, skipped?: string }>}
 */
export async function scanLibraryOnOpen () {
  const roots = getLibraryRoots()
  if (!roots.length) return { ran: false, skipped: 'no-roots' }
  if (libraryOpenScanInFlight) return { ran: false, skipped: 'in-flight' }
  const elapsed = Date.now() - lastLibraryOpenScanAt
  if (lastLibraryOpenScanAt && elapsed < LIBRARY_OPEN_SCAN_COOLDOWN_MS) {
    return { ran: false, skipped: 'cooldown' }
  }

  libraryOpenScanInFlight = true
  try {
    const { matched, unmatched, errors } = await scanLibraryFolders()
    if (!SUPPORTS.isAndroid) await verifyDiskMap((p) => COMMON.pathExists(p))
    lastLibraryOpenScanAt = Date.now()
    debug(`Open scan: ${matched} matched, ${unmatched} unmatched, ${errors.length} error(s)`)
    return { ran: true, matched, unmatched }
  } catch (err) {
    debug('Open scan failed:', err?.message || err)
    return { ran: false, skipped: 'error' }
  } finally {
    libraryOpenScanInFlight = false
  }
}

export { getLibraryRoots, scanLibraryFolders } from './scan.js'
export { loadLibraryLists, flattenUserLists, STATUSES, BUCKET_STATUSES, watchingMedia, mediaForLibraryTab, libraryTabCounts } from './lists.js'
export {
  libraryDiskMap,
  loadDiskMap,
  persistDiskMap,
  upsertDiskEntries,
  removeDiskPaths,
  filesForMedia,
  verifyDiskMap
} from './diskMap.js'
export { buildLibraryCard, mediaSortTitle, formatMediaSeason } from './aggregate.js'
export {
  resolveAiredCount,
  resolveTotalCount,
  resolveBarTotal,
  UNKNOWN_EPISODE_TOTAL,
  uniqueEpisodeCount,
  barWidths,
  episodeRanges,
  nextEpisodeRange
} from './episodeMath.js'
export { nextPlayEpisode, nextDownloadEpisode, availableEpisodes, episodeHasDownload, episodesGone } from './actions.js'
