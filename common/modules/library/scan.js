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
import { cache, caches } from '@/modules/cache.js'
import { status as networkStatus } from '@/modules/networking.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { rememberedAnswer, nextUnmatched } from './scanMemory.js'
import { provenFileLookup } from '@/modules/anime/animehash.js'
const debug = Debug('ui:library:scan')

/** Normalize a filesystem path for case-insensitive cross-slash matching against torrent incomplete-path sets. */
function normIncompletePath (p) {
  return String(p || '').replace(/\\/g, '/').replace(/\/+/g, '/').toLowerCase()
}

/**
 * Collect normalized paths of files that belong to known torrents and are NOT complete on disk
 * (unwanted sparse boundary-piece pack neighbors + actively downloading files).
 * Skipping these stops Library from counting sparse stubs as "On disk" and prevents AutoGrab from
 * skipping undownloaded neighbor episodes as `already_local`.
 */
async function collectIncompleteTorrentPaths () {
  const out = new Set()
  try {
    const mod = await import('@/modules/torrent.js')
    const pools = [
      mod.loadedTorrent?.value,
      ...(mod.stagingTorrents?.value || []),
      ...(mod.seedingTorrents?.value || []),
      ...(mod.completedTorrents?.value || [])
    ]
    for (const t of pools) {
      for (const p of t?.incompletePaths || []) {
        const n = normIncompletePath(p)
        if (n) out.add(n)
      }
    }
  } catch {}
  return out
}

const UPSERT_BATCH_SIZE = 50
/** The GENERAL store's entry for files a scan looked up and matched to nothing (scanMemory.js). */
const UNMATCHED_ENTRY = 'libraryScanUnmatched'
/**
 * A lookup made now is no answer: the app is offline, AniList is down (the app's "AniList is unreachable" state, which the plain
 * `=== 'offline'` missed), or AniList is refusing requests and holding them back.
 */
const lookupUncertain = () => /offline/i.test(String(networkStatus.value)) || !!anilistClient.rateLimitPromise
/** How many of the resolver's AniList lookups came back with no answer so far (animeresolver.js counts them). */
const unanswered = () => Number(AnimeResolver.lookupsUnanswered) || 0

/** The app's own download folder when none is set (the main process names it; null where there is none, as on Android). */
let defaultDownloadFolder = null
/** Asks the main process once, at start (initLibrary), before any scan. */
export async function loadDefaultDownloadFolder () {
  try { defaultDownloadFolder = (await COMMON.defaultDownloadFolder?.()) || null } catch { defaultDownloadFolder = null }
  return defaultDownloadFolder
}

/**
 * @returns {string[]} Unique, non-empty library root folders: the download folder (the app's own when none is set: a viewer
 * who never picked one still sees what the app downloaded, coordinator 2026-11-10), the folder for automatic downloads when one
 * is set, and the folders the user added.
 */
export function getLibraryRoots () {
  const roots = []
  if (settings.value.torrentPathNew) roots.push(settings.value.torrentPathNew)
  // Also once a folder is chosen: what was downloaded before stays where it is (nothing is moved) and stays in the Library. Its
  // files are looked up on AniList once and remembered (scanMemory.js), not at every Library open.
  if (defaultDownloadFolder) roots.push(defaultDownloadFolder)
  // The "Folder for Automatic Downloads" (Settings, Seasonal) when it is set: what the app saved there is the Library's too.
  // Until 2026-11-13 it was left out, so an episode downloaded there counted in no size and was listed only while its download
  // was in the Downloads list (seen in a real automatic download: "Library: 0 B" beside a finished 391 MB file).
  const automatic = String(settings.value.seasonal?.downloadPath || '').trim()
  if (automatic) roots.push(automatic)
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
 * A file whose answer is remembered is not looked up again (scanMemory.js): matched files by the disk map, files that matched
 * nothing by their own stored list. `force` (the viewer's Rescan) asks again about the ones that matched nothing.
 *
 * @param {{ onProgress?: (progress: { current: number, total: number }) => void, force?: boolean }} [opts]
 * `noAnswer`: how many files were looked up with no answer (AniList was refusing requests, or the app was offline): nothing final
 * is stored for those, and they are looked up again by the next scan (the folder watch makes one later: folderWatch.js).
 *
 * @returns {Promise<{ matched: number, unmatched: number, lookedUp: number, noAnswer: number, errors: Array<{ root: string, message: string }> }>}
 */
export async function scanLibraryFolders ({ onProgress, force = false } = {}) {
  const roots = getLibraryRoots()
  const { files: rawFiles, errors } = await COMMON.listVideoFiles(roots)
  const incompletePaths = await collectIncompleteTorrentPaths()
  const files = incompletePaths.size
    ? rawFiles.filter((file) => !incompletePaths.has(normIncompletePath(file.path)))
    : rawFiles
  debug(`Scanning ${files.length} video file(s) across ${roots.length} root(s) (${rawFiles.length - files.length} incomplete/unwanted torrent file(s) excluded)`)

  let matched = 0
  let unmatched = 0
  let lookedUp = 0
  let noAnswer = 0
  /** @type {Array<{ path: string, mediaId: number, episode: number, mtime?: number, size?: number }>} */
  const batch = []
  const storedUnmatched = cache.getEntry(caches.GENERAL, UNMATCHED_ENTRY) || {}
  /** @type {Array<{ path: string, mtime?: number, size?: number }>} */
  const newUnmatched = []
  /** @type {string[]} */
  const nowMatched = []
  const now = Date.now()
  // What the app's stored proofs say each file is, read once for the scan.
  const provenAt = provenFileLookup()

  for (let i = 0; i < files.length; i++) {
    const file = files[i]
    onProgress?.({ current: i + 1, total: files.length })

    // A file the server proved (an automatic download's) is listed as what it was proved to be, before its name is read and
    // whatever an earlier scan made of it: the file named 02 of a show released five episodes to a file is episodes 6 to 10,
    // not episode 2 (anime/joinedFile.js). No lookup is made for it. The viewer's own match of the file still stands
    // (diskMapVerify.js `mergeDiskEntries`).
    const proven = provenAt(file.path)
    if (proven && proven.episode > 0) {
      matched++
      nowMatched.push(file.path)
      batch.push({ path: file.path, mediaId: proven.mediaId, episode: proven.episode, mtime: file.mtime, size: file.size, ...(proven.span ? { span: proven.span } : {}) })
      if (batch.length >= UPSERT_BATCH_SIZE) upsertDiskEntries(batch.splice(0, batch.length))
      continue
    }
    const known = rememberedAnswer(file, { diskMap: libraryDiskMap.value, unmatched: storedUnmatched, now, force, certain: !lookupUncertain() })
    if (known === 'matched') { matched++; continue }
    if (known === 'unmatched') { unmatched++; continue }
    lookedUp++
    let uncertain = lookupUncertain()
    // When AniList is already known to be offline or holding back, skip the immediate network lookup so
    // folderWatch schedules its 2-minute rescan instead of burning Bottleneck retries inline (11.26).
    if (uncertain) { noAnswer++; unmatched++; continue }
    const unansweredBefore = unanswered()

    // One look-up that fails (a thrown error, not an answer) is this file's alone: it is counted as looked up with no answer, nothing
    // final is stored for it, and the scan goes on to the next file (open work 5.39: it ended the scan before what it had
    // matched was stored).
    let fileResolved
    let folderResolved
    let threw = false
    const folder = parentFolderName(file.path)
    try {
      fileResolved = (await AnimeResolver.resolveFileAnime(fileNameOf(file.path)))?.[0]
      if ((!fileResolved?.media?.id || fileResolved?.failed) && folder) {
        // Taiga-style layout: identify the show from the parent folder using a synthetic probe
        // filename. This probe is ONLY for identifying the media — its "- 01" episode is fake and
        // must never be persisted; if the real file name had no valid episode, this file stays
        // unmatched even though the show was identified. See `resolveScanMatch`.
        folderResolved = (await AnimeResolver.resolveFileAnime(`${folder} - 01.mkv`))?.[0]
      }
    } catch (error) {
      debug(`look-up failed for ${fileNameOf(file.path)}: ${error?.message || error}`)
      threw = true
    }
    if (threw) { noAnswer++; unmatched++; continue }

    const match = resolveScanMatch({
      fileMediaId: fileResolved?.media?.id,
      fileFailed: fileResolved?.failed,
      fileEpisode: fileResolved?.episode,
      folderMediaId: folderResolved?.media?.id,
      folderFailed: folderResolved?.failed
    })
    // Also no answer: a lookup AniList answered with an error page or nothing at all while the app counted as online.
    uncertain = uncertain || lookupUncertain() || unanswered() !== unansweredBefore
    if (uncertain) noAnswer++
    if (!match) {
      unmatched++
      // Remembered only when it is an answer: not while AniList was refusing requests or the app was offline.
      if (!uncertain) newUnmatched.push(file)
      continue
    }

    matched++
    nowMatched.push(file.path)
    // A match made while AniList could not be asked is a guess: kept, and looked up again when it can be (scanMemory.js).
    // Stored at once: a file that needed a look-up shows as on the device as soon as it is matched, not when the whole scan ends
    // (look-ups are slow: a first scan, a folder just added). The quick ones above are still stored together.
    batch.push({ path: file.path, mediaId: match.mediaId, episode: match.episode, mtime: file.mtime, size: file.size, ...(uncertain ? { unsure: true } : {}) })
    upsertDiskEntries(batch.splice(0, batch.length))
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

  {
    const seenPaths = new Set(files.map(file => file.path))
    const erroredRoots = roots.filter(root => errors.some(err => isPathUnderRoot(err.root, root)))
    const walked = (path) => roots.some(root => !erroredRoots.includes(root) && isPathUnderRoot(path, root))
    const next = nextUnmatched(storedUnmatched, { add: newUnmatched, matched: nowMatched, seenPaths, walked, now })
    if (JSON.stringify(next) !== JSON.stringify(storedUnmatched)) cache.setEntry(caches.GENERAL, UNMATCHED_ENTRY, next)
  }

  debug(`Scan complete: ${matched} matched, ${unmatched} unmatched, ${lookedUp} looked up (${noAnswer} with no answer), ${errors.length} error(s)`)
  return { matched, unmatched, lookedUp, noAnswer, errors }
}
