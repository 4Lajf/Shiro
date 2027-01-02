/**
 * Library module barrel: folder scanning (`scan.js`), disk map persistence (`diskMap.js`),
 * user-list flattening (`lists.js`), card math (`aggregate.js`/`episodeMath.js`), and the
 * torrent <-> media/episode lookup used to enrich cards with in-flight/seeding torrents.
 *
 * Depends on browser-only modules (cache/torrent stores/animehash), so — like `scan.js` — this
 * is verified by code review rather than a plain-Node selftest.
 */
import { getId } from '@/modules/anime/animehash.js'
import { loadedTorrent, stagingTorrents, seedingTorrents, completedTorrents, episodeRowMemory } from '@/modules/torrent.js'
import { planRemoval, torrentInfoByMedia } from './actions.js'
import { holdsEpisode, episodeNumber } from '@/modules/anime/joinedFile.js'
import { learnEpisodeZero } from '@/modules/anime/nextEpisode.js'
import { COMMON } from '@/modules/bridge.js'
import { SUPPORTS } from '@/modules/support.js'
import { cache, caches } from '@/modules/cache.js'
import { getLibraryRoots, scanLibraryFolders, loadDefaultDownloadFolder } from './scan.js'
import { libraryDiskMap, loadDiskMap, verifyDiskMap } from './diskMap.js'
import { downloadedBytes, heldBytes } from './storage.js'
import { loadAudioMap, verifyAudioMap } from './sidecarAudio.js'
import { withoutWrong } from './wrongEpisode.js'
import { startLibraryWatch } from './folderWatch.js'
import { withPlayedFile } from './playedFiles.js'
import { settings } from '@/modules/settings.js'
import Debug from 'debug'
const debug = Debug('ui:library:index')

/**
 * Every torrent hash the client currently knows about: the loaded torrent plus whatever's in
 * the staging/seeding/completed lists. This is the live set `torrentInfoForAllMedia` resolves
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
 * Each show's episodes and torrent hashes among the torrents the client currently knows, for the library cards'
 * `torrentEpisodes`/`torrentHashes` (`actions.js#torrentInfoByMedia`, `aggregate.js#buildLibraryCard`).
 *
 * @returns {Map<number, { episodes: number[], hashes: string[] }>}
 */
export function torrentInfoForAllMedia () {
  // Without the episodes a download is marked as not being ("Wrong episode", wrongEpisode.js).
  // A file only played from the release window counts for every episode its proven file holds (playedFiles.js, R325).
  const byMedia = torrentInfoByMedia(currentTorrentHashes().map(hash => ({ hash, item: withoutWrong(hash, withPlayedFile(hash, getId(hash, {}, true))) })))
  const sizeByHash = new Map()
  for (const t of [loadedTorrent.value, ...(stagingTorrents.value || []), ...(seedingTorrents.value || []), ...(completedTorrents.value || [])]) {
    const h = String(t?.infoHash || '').toLowerCase()
    if (!h || sizeByHash.has(h)) continue
    sizeByHash.set(h, Math.round(heldBytes(episodeRowMemory.recall(h)?.rows) || downloadedBytes(t)))
  }
  for (const info of byMedia.values()) {
    let bytes = 0
    for (const h of info.hashes || []) {
      bytes += sizeByHash.get(String(h).toLowerCase()) || 0
    }
    info.bytes = bytes
  }
  return byMedia
}

/**
 * Torrent hashes currently tracked for a specific media + episode.
 * @param {number} mediaId
 * @param {number} episode
 * @returns {string[]}
 */
export function torrentHashesForEpisode (mediaId, episode) {
  const ep = episodeNumber(episode)
  if (!mediaId || ep == null) return []

  const hashSet = new Set()
  for (const hash of currentTorrentHashes()) {
    const item = withoutWrong(hash, withPlayedFile(hash, getId(hash, {}, true)))
    if (!item) continue

    if (Array.isArray(item.files) && item.files.length) {
      // A file proved to hold several episodes is each one's download (anime/joinedFile.js).
      if (item.files.some(f => f.mediaId === mediaId && (Number(f.episode) === ep || holdsEpisode(f, ep)))) hashSet.add(hash)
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
  const known = new Map()
  for (const torrent of [loadedTorrent.value, ...stagingTorrents.value, ...seedingTorrents.value, ...completedTorrents.value]) {
    if (!torrent?.infoHash || !torrent.name || known.has(torrent.infoHash)) continue
    const held = heldBytes(episodeRowMemory.recall(torrent.infoHash)?.rows)
    known.set(torrent.infoHash, { name: torrent.name, bytes: Math.round(held || downloadedBytes(torrent)), whole: !held })
  }
  return planRemoval({
    mediaId,
    episode,
    files: card?.files || [],
    torrents: hashes.map(hash => ({ hash, ...known.get(hash), item: getId(hash, {}, true) })),
    others: Object.entries(libraryDiskMap.value || {}).filter(([, entry]) => entry?.mediaId !== mediaId).map(([path]) => path)
  })
}

/**
 * App-startup hook: loads the persisted disk map, drops entries whose files vanished outside
 * the app (via `COMMON.pathExists` — a no-op stub that returns `false` on Android/Capacitor,
 * so nothing is dropped there since there's nothing to verify against a real filesystem). No full folder rescan at start: the
 * folder watch (started here; folderWatch.js and the main process's libraryWatch.js) and the manual Rescan cover it.
 *
 * Safe to call unconditionally on every platform: `getLibraryRoots`/`COMMON.listVideoFiles`
 * already no-op to an empty list on Android/Capacitor (see `commonDefaults` in bridge.js), so
 * this never throws when there's nothing to scan — cards there still populate from torrents via
 * `torrentInfoForAllMedia`.
 *
 * @returns {Promise<void>}
 */
export async function initLibrary () {
  loadDiskMap()
  loadAudioMap()
  await loadDefaultDownloadFolder()

  const roots = getLibraryRoots()
  // Not on Android: `pathExists` is a stand-in there that says "missing" for everything, which emptied the Library's memory at every start.
  if (roots.length && !SUPPORTS.isAndroid) {
    const { removed } = await verifyDiskMap((p) => COMMON.pathExists(p))
    if (removed.length) debug(`Startup verify dropped ${removed.length} missing disk-map entr${removed.length === 1 ? 'y' : 'ies'}`)
    await verifyAudioMap((p) => COMMON.pathExists(p))
  }

  // A video that appears in a Library folder, or goes from it, is read without the Library being opened (half-built audit
  // 2026-11-12, HB23). Not on Android: its folders cannot be listed from here.
  if (!SUPPORTS.isAndroid) {
    libraryWatch = startLibraryWatch({ bridge: COMMON, roots: getLibraryRoots, scan: scanLibraryNow, onSettings: (changed) => settings.subscribe(() => changed()) })
    // Pick up files added, moved, or reorganized while Shiro was closed so PC Remote Host and Releases
    // immediately see the full library without requiring a manual Library tab visit.
    if (roots.length) {
      scanLibraryNow().then((res) => {
        if (res?.again) libraryWatch?.scheduleAgain?.({ reset: true })
      }).catch(() => {})
    }
  }
}

/** Goes up when files are judged by better rules: those listed before are then looked at anew once, as by a Rescan. */
const JUDGED_BY = 1
const JUDGED_ENTRY = 'libraryJudgedBy'

/** Active folder watch handle (used to schedule a 2-minute retry when an open/post-download scan got noAnswer). */
let libraryWatch = null

/**
 * Called when a download finishes (`onSeed` / `onComplete`): quietly scans the library folders so a hand-queued
 * single-episode torrent without server file hints is recognized on disk right away, and schedules the 2-minute
 * rescan if AniList was holding back during the scan (11.26).
 */
export async function notifyDownloadFinished () {
  if (SUPPORTS.isAndroid) return { ran: false }
  const res = await scanLibraryNow()
  if (res?.again) libraryWatch?.scheduleAgain?.({ reset: true })
  return res
}

/** The folder watch's scan is running (the Library's opening does not start a second one beside it). */
let libraryScanInFlight = false
/** Queued follow-up flag when another download finishes while a scan is already running. */
let libraryScanPending = false
/** Ends when the scan of the Library's opening has ended. */
let libraryOpenScan = Promise.resolve()

/**
 * The quiet scan the folder watch asks for: the folders are listed, new files looked up, files that went dropped. No pause
 * between two of these (the main process waits for a file to be finished, and at least a minute between two tellings). One
 * at a time: a scan of the Library's opening that is running is waited for first (it may have listed the folder before the
 * file was there).
 * `again`: something is still not known (a name look-up got no answer, or the scan failed): the folder watch makes the scan
 * again later (folderWatch.js), so the file does not wait for the Library to be opened.
 * @returns {Promise<{ ran: boolean, again?: boolean }>}
 */
export async function scanLibraryNow () {
  if (!getLibraryRoots().length) return { ran: false }
  if (libraryScanInFlight) {
    libraryScanPending = true
    return { ran: false }
  }
  libraryScanInFlight = true
  let lastResult = { ran: false, again: false }
  try {
    do {
      libraryScanPending = false
      await libraryOpenScan
      const isOutdated = cache.getEntry(caches.GENERAL, JUDGED_ENTRY) !== JUDGED_BY
      const { matched, unmatched, noAnswer, errors } = await scanLibraryFolders({ force: isOutdated })
      if (isOutdated && !noAnswer && !errors.length) cache.setEntry(caches.GENERAL, JUDGED_ENTRY, JUDGED_BY)
      if (!SUPPORTS.isAndroid) await verifyDiskMap((p) => COMMON.pathExists(p))
      debug(`Folder-watch scan: ${matched} matched, ${unmatched} unmatched, ${noAnswer} with no answer, ${errors.length} error(s)`)
      lastResult = { ran: true, again: noAnswer > 0 }
    } while (libraryScanPending && getLibraryRoots().length)
    return lastResult
  } catch (err) {
    debug('Folder-watch scan failed:', err?.message || err)
    return { ran: false, again: true }
  } finally {
    libraryScanInFlight = false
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
  if (libraryOpenScanInFlight || libraryScanInFlight) return { ran: false, skipped: 'in-flight' }
  const elapsed = Date.now() - lastLibraryOpenScanAt
  if (lastLibraryOpenScanAt && elapsed < LIBRARY_OPEN_SCAN_COOLDOWN_MS) {
    return { ran: false, skipped: 'cooldown' }
  }

  libraryOpenScanInFlight = true
  let ended = () => {}
  libraryOpenScan = new Promise((resolve) => { ended = resolve })
  try {
    const { matched, unmatched, noAnswer, errors } = await scanLibraryFolders()
    if (!SUPPORTS.isAndroid) await verifyDiskMap((p) => COMMON.pathExists(p))
    lastLibraryOpenScanAt = Date.now()
    if (noAnswer > 0) libraryWatch?.scheduleAgain?.({ reset: true })
    debug(`Open scan: ${matched} matched, ${unmatched} unmatched, ${noAnswer} with no answer, ${errors.length} error(s)`)
    return { ran: true, matched, unmatched, noAnswer }
  } catch (err) {
    debug('Open scan failed:', err?.message || err)
    return { ran: false, skipped: 'error' }
  } finally {
    libraryOpenScanInFlight = false
    ended()
  }
}

export { getLibraryRoots, scanLibraryFolders } from './scan.js'
export { loadLibraryLists, getCachedLibraryLists, setCachedLibraryLists, flattenUserLists, STATUSES, BUCKET_STATUSES, watchingMedia, mediaForLibraryTab, libraryTabCounts } from './lists.js'
export {
  libraryDiskMap,
  loadDiskMap,
  persistDiskMap,
  upsertDiskEntries,
  removeDiskPaths,
  filesByMedia,
  verifyDiskMap
} from './diskMap.js'
export { buildLibraryCard, mediaSortTitle, formatMediaSeason } from './aggregate.js'

/**
 * Finds out which of these Library shows have an episode 0, so the next episode is the right one (anime/nextEpisode.js). The page asks
 * for the rows on screen, on any tab: a whole Planning tab can be thousands of lookups. A completed show too: its episodes are listed.
 * @param {any[]} medias
 */
export function learnLibraryEpisodeZero (medias) {
  return learnEpisodeZero((medias || []).filter((media) => media && !media.unlinked))
}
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
export { nextPlayEpisode, nextDownloadEpisode, availableEpisodes, episodeHasDownload, episodesGone, removalAfterDelete, deleteQuestion, freedBytes } from './actions.js'
export { libraryRequest } from './libraryRequest.js'
export {
  VALID_SORT_KEYS,
  resolveCardActivityMs,
  indexLocalProgressMs,
  cardBehindCount,
  cardHasDownloaded,
  isMediaCurrentlyAiring,
  resolveNextPlayEpisode,
  resolveCardProgressState,
  steppedEntry,
  rebalanceLibraryListsByStatus,
  withHeldEntries,
  collectLibraryFilterOptions,
  filterByLibraryFacets,
  applyLibraryRequest,
  applyFrozenOrder,
  defaultSortAsc,
  defaultTabSort,
  mapCatchUpSortToLibrary,
  mapLibrarySortToCatchUp,
  compareLibraryCards
} from './filterSort.js'
export { createProgressSaveQueue } from './progressQueue.js'
