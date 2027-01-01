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
import { libraryDiskMap, upsertDiskEntries, removeDiskPaths, hideUnfinished, isToCome } from './diskMap.js'
import { libraryAudioMap, upsertAudioEntries, removeAudioPaths } from './sidecarAudio.js'
import { showProbeFromPath, parseAudioTrackMeta, audioFileProbeName, isSoundtrackAudioPath } from './mediaServerLayout.js'
import { resolveScanMatch, namedRun } from './episodeMath.js'
import Debug from 'debug'
import { fileNameOf } from './paths.js'
import { cache, caches } from '@/modules/cache.js'
import { status as networkStatus } from '@/modules/networking.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { rememberedAnswer, nextUnmatched } from './scanMemory.js'
import { withFolderSeason, seasonFolderNumbers, folderSaysMore } from './folderSeason.js'
import { provenFileLookup } from '@/modules/anime/animehash.js'
import { episodeNumber } from '@/modules/anime/joinedFile.js'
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
/** What a scan found is stored at once, and then together this often: each time the whole list is copied and every show that lists it redrawn. */
const STORE_EVERY_MS = 500
/** Found and not stored yet. @type {Array<{ path: string, mediaId: number, episode: number, mtime?: number, size?: number }>} */
const found = []
let storedAt = 0
let storeTimer = null
function storeFound () {
  clearTimeout(storeTimer)
  storeTimer = null
  if (!found.length) return
  upsertDiskEntries(found.splice(0, found.length))
  storedAt = Date.now()
}
/** @param {typeof found[number]} entry */
function keepFound (entry) {
  found.push(entry)
  const wait = storedAt + STORE_EVERY_MS - Date.now()
  if (wait <= 0 || wait > STORE_EVERY_MS) storeFound() // (the clock was set back)
  else if (!storeTimer) storeTimer = setTimeout(storeFound, wait) // the next look-up can take long
}
cache.onBeforeFlush?.(storeFound) // the app closing in between loses none of it
/** The GENERAL store's entry for files a scan looked up and matched to nothing (scanMemory.js). */
const UNMATCHED_ENTRY = 'libraryScanUnmatched'
const UNMATCHED_AUDIO_ENTRY = 'libraryAudioScanUnmatched'

const AUDIO_TITLE_NOISE_RX = /\b(?:1080p|720p|2160p|480p|4k|uhd|bd|bdrip|webrip|web|dl|x264|x265|hevc|av1|flac|aac|opus|ac3|eac3|dts|m4a|mka|mkv|mp4|dual|audio|dub|dubbed|multi|sub|subs|vpl|pol|polish|eng|english|jpn|japanese|ger|fre|spa|rus|kor|chi|v[1-4]|repack|proper|uncensored|raw)\b/gi
const AUDIO_STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'part', 'season', 'episode', 'ep', 'ova', 'ona', 'special'])

function audioTitleTokens (text) {
  let clean = String(text || '').replace(/\.[^.]+$/, '')
  clean = clean.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ')
  clean = clean.replace(/(?:^|[\s._-])(?:s\d{1,2}\s*e\d{1,4}|ep?\.?\s*\d{1,4}|-\s*\d{1,4}(?:v\d)?)(?:$|[\s._-].*)$/i, ' ')
  clean = clean.replace(AUDIO_TITLE_NOISE_RX, ' ')
  return clean.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2 && !/^\d+$/.test(t) && !AUDIO_STOP_WORDS.has(t))
}

function audioMatchesFolderShow (fileName, showFolder, meta) {
  // Explicit SxxExx / Episode marker or parsed dub language tag is a strong episode-audio signal.
  if (meta?.language || /\b(?:S\d{1,2}\s*E\d{1,4}|(?:EP|Episode)[\s._-]*\d{1,4})\b/i.test(fileName)) return true
  const aTokens = audioTitleTokens(fileName)
  if (!aTokens.length) return true // Purely numbered file like `05.m4a` inside the show folder
  const fTokens = audioTitleTokens(showFolder)
  if (!fTokens.length) return false
  const fSet = new Set(fTokens)
  return aTokens.some((t) => fSet.has(t))
}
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
 * Whether a listing says something of a path: it lies in one of the folders, and not in a part of them that could not be read or
 * behind a link that was not followed. One closed folder says nothing of the rest of its drive.
 * @param {string[]} roots @param {Array<{ root: string }>} errors @param {string[]} skipped
 * @returns {(path: string) => boolean}
 */
function readPlaces (roots, errors, skipped) {
  const unread = [...errors.map((error) => error.root), ...skipped]
  return (path) => roots.some((root) => isPathUnderRoot(path, root)) && !unread.some((place) => isPathUnderRoot(path, place))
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
  // The lists as they were before the folders are read: a file saved while the scan runs is not in what was read, and is not gone.
  const listedBefore = libraryDiskMap.value
  const audioListedBefore = libraryAudioMap.value || {}
  const { files: rawFiles, errors, skipped = [] } = await COMMON.listVideoFiles(roots)
  const incompletePaths = await collectIncompleteTorrentPaths()
  const files = incompletePaths.size
    ? rawFiles.filter((file) => !incompletePaths.has(normIncompletePath(file.path)))
    : rawFiles
  debug(`Scanning ${files.length} video file(s) across ${roots.length} root(s) (${rawFiles.length - files.length} incomplete/unwanted torrent file(s) excluded)`)
  const wasRead = readPlaces(roots, errors, skipped)
  const listedPaths = new Set(rawFiles.map(file => file.path))
  // Unfinished files leave the list but not the memory; on Android nothing was listed (see the pruning below).
  if (!SUPPORTS.isAndroid) {
    hideUnfinished({
      unfinished: rawFiles.filter((file) => incompletePaths.has(normIncompletePath(file.path))).map((file) => file.path),
      whole: files.map((file) => file.path),
      isGone: (path) => !listedPaths.has(path) && wasRead(path)
    })
  }

  let matched = 0
  let unmatched = 0
  let lookedUp = 0
  let noAnswer = 0
  const storedUnmatched = cache.getEntry(caches.GENERAL, UNMATCHED_ENTRY) || {}
  /** @type {Array<{ path: string, mtime?: number, size?: number }>} */
  const newUnmatched = []
  /** @type {string[]} */
  const nowMatched = []
  const now = Date.now()
  storedAt = 0 // the first one found is stored at once
  // What the app's stored proofs say each file is, read once for the scan.
  const provenAt = provenFileLookup()
  const folderNumbers = seasonFolderNumbers(rawFiles.map((file) => file.path))
  const resolveName = async (name) => (await AnimeResolver.resolveFileAnime(name))?.[0]

  for (let i = 0; i < files.length; i++) {
    const file = files[i]
    onProgress?.({ current: i + 1, total: files.length })

    // A file the server proved (an automatic download's) is listed as what it was proved to be, before its name is read and
    // whatever an earlier scan made of it: the file named 02 of a show released five episodes to a file is episodes 6 to 10,
    // not episode 2 (anime/joinedFile.js). No lookup is made for it. The viewer's own match of the file still stands
    // (diskMapVerify.js `mergeDiskEntries`).
    const proven = provenAt(file.path)
    if (proven) {
      matched++
      nowMatched.push(file.path)
      keepFound({ path: file.path, mediaId: proven.mediaId, episode: proven.episode, mtime: file.mtime, size: file.size, ...(proven.span ? { span: proven.span } : {}) })
      continue
    }
    const known = rememberedAnswer(file, { diskMap: libraryDiskMap.value, unmatched: storedUnmatched, now, force, certain: !lookupUncertain() })
    const listed = libraryDiskMap.value[file.path]
    // Given in the player, before the file's time was known: it gets it now (diskMapVerify.js `mergeDiskEntries`).
    if (listed?.byViewer && !listed.mtime && listed.size === file.size) {
      matched++
      nowMatched.push(file.path)
      keepFound({ path: file.path, mediaId: listed.mediaId, episode: listed.episode, mtime: file.mtime, size: file.size })
      continue
    }
    // A Rescan judges a listed file anew where its folder says more than its name.
    const isJudgedAnew = force && known === 'matched' && !listed.byViewer && !listed.proven && folderSaysMore(file.path)
    if (known === 'matched' && !isJudgedAnew) { matched++; continue }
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
    let isSpecial = false
    const folderProbe = showProbeFromPath(file.path)
    const isSpecialFile = folderProbe?.season === 0 || /(?:^|[\s._-])S00E\d+/i.test(fileNameOf(file.path))
    const folder = isSpecialFile ? '' : (folderProbe?.probeName || (parentFolderName(file.path) ? `${parentFolderName(file.path)} - 01.mkv` : ''))
    try {
      fileResolved = (await AnimeResolver.resolveFileAnime(fileNameOf(file.path)))?.[0]
      if ((!fileResolved?.media?.id || fileResolved?.failed) && folder) {
        // Jellyfin/Plex (`Show/Season 01/file.mkv`) and Taiga-style (`Show/file.mkv`) layout fallback:
        // identify the show from the containing show folder using a synthetic probe filename.
        // This probe is ONLY for identifying the media — its "- 01" episode is fake and must never
        // be persisted; if the real file name had no valid episode, this file stays unmatched.
        folderResolved = (await AnimeResolver.resolveFileAnime(folder))?.[0]
      } else ({ resolved: fileResolved, isSpecial } = await withFolderSeason({ path: file.path, resolved: fileResolved, resolve: resolveName, numbers: folderNumbers }))
    } catch (error) {
      debug(`look-up failed for ${fileNameOf(file.path)}: ${error?.message || error}`)
      threw = true
    }
    if (threw) { noAnswer++; unmatched++; continue }

    const match = isSpecial ? null : resolveScanMatch({
      fileMediaId: fileResolved?.media?.id,
      fileFailed: fileResolved?.failed,
      fileEpisode: fileResolved?.episode,
      folderMediaId: folderResolved?.media?.id,
      folderFailed: folderResolved?.failed
    })
    // Also no answer: a lookup AniList answered with an error page or nothing at all while the app counted as online.
    uncertain = uncertain || lookupUncertain() || unanswered() !== unansweredBefore
    if (uncertain) noAnswer++
    // A file judged anew keeps what it was listed as until there is an answer.
    if (uncertain && isJudgedAnew) { matched++; continue }
    if (!match) {
      unmatched++
      // A special that was listed as one of the show's episodes is none (the viewer's own word apart).
      if (isSpecial && !uncertain && listed && !listed.byViewer && libraryDiskMap.value[file.path] === listed) removeDiskPaths([file.path])
      // Remembered only when it is an answer: not while AniList was refusing requests or the app was offline.
      if (!uncertain) newUnmatched.push(file)
      continue
    }

    matched++
    nowMatched.push(file.path)
    // A match made while AniList could not be asked is a guess: kept, and looked up again when it can be (scanMemory.js).
    // A file that needed a look-up shows as on the device as soon as it is matched, not when the whole scan ends (look-ups are slow:
    // a first scan, a folder just added).
    keepFound({ path: file.path, mediaId: match.mediaId, episode: match.episode, mtime: file.mtime, size: file.size, ...(match.span ? { span: match.span } : {}), ...(uncertain ? { unsure: true } : {}) })
  }
  storeFound()

  // Prune stale disk-map entries where this walk read the folders: a tracked path there that was not in this listing
  // (`listedPaths` is every file `listVideoFiles` returned) was moved or deleted outside the app. What lies in a folder that could
  // not be read, or behind a link, is not known to be gone. Skipped on Android/Capacitor, where `COMMON.listVideoFiles`
  // is a no-op stub (`bridge.js#commonDefaults`) that always reports zero files: pruning would wipe disk-map entries that a
  // desktop scan (or a synced settings profile) populated.
  if (roots.length && !SUPPORTS.isAndroid) {
    const stale = Object.keys(libraryDiskMap.value).filter(path =>
      !listedPaths.has(path) && libraryDiskMap.value[path] === listedBefore[path] && wasRead(path) && !isToCome(libraryDiskMap.value[path])
    )
    if (stale.length) {
      removeDiskPaths(stale)
      debug(`Pruned ${stale.length} stale disk-map entr${stale.length === 1 ? 'y' : 'ies'} after scan`)
    }
  }

  {
    const next = nextUnmatched(storedUnmatched, { add: newUnmatched, matched: nowMatched, seenPaths: listedPaths, walked: wasRead, now })
    if (JSON.stringify(next) !== JSON.stringify(storedUnmatched)) cache.setEntry(caches.GENERAL, UNMATCHED_ENTRY, next)
  }

  // Also scan standalone sidecar audio tracks (e.g. external `.pol.m4a` dub packs like `Show/Season 01/Show - S01E01 [VPL].pol.m4a`)
  // so Shiro can surface them on the Releases tab and auto-attach them during local or streamed playback.
  if (roots.length && !SUPPORTS.isAndroid && typeof COMMON.listAudioFiles === 'function') {
    try {
      const { files: rawAudioFiles = [], errors: audioErrors = [], skipped: audioSkipped = [] } = await COMMON.listAudioFiles(roots)
      const rootForPath = (p) => roots.find((r) => isPathUnderRoot(p, r)) || ''
      const audioFiles = rawAudioFiles.filter((af) =>
        af?.path &&
        !isSoundtrackAudioPath(af.path, rootForPath(af.path)) &&
        !(incompletePaths.size && incompletePaths.has(normIncompletePath(af.path)))
      )
      const existingAudio = libraryAudioMap.value || {}
      const storedAudioUnmatched = cache.getEntry(caches.GENERAL, UNMATCHED_AUDIO_ENTRY) || {}
      const newAudioUnmatched = []
      const nowAudioMatched = []
      const audioBatch = []
      const seenAudioPaths = new Set()
      for (const af of audioFiles) {
        seenAudioPaths.add(af.path)
        const knownAudio = rememberedAnswer(af, {
          diskMap: existingAudio,
          unmatched: storedAudioUnmatched,
          now,
          force,
          certain: !lookupUncertain()
        })
        if (knownAudio === 'matched') continue
        if (knownAudio === 'unmatched') continue
        let audioUncertain = lookupUncertain()
        if (audioUncertain) { noAnswer++; continue }
        const audioUnansweredBefore = unanswered()
        const fileName = fileNameOf(af.path)
        const meta = parseAudioTrackMeta(fileName)
        const probeName = audioFileProbeName(fileName)
        const folderProbe = showProbeFromPath(af.path)
        const isSpecialAudio = folderProbe?.season === 0 || /(?:^|[\s._-])S00E\d+/i.test(fileName)
        const allowFolderFallback = !isSpecialAudio && Boolean(folderProbe?.probeName) && audioMatchesFolderShow(fileName, folderProbe.showFolder, meta)
        let fileRes = null
        let folderRes = null
        let audioThrew = false
        let isSpecialTrack = false
        try {
          fileRes = (await AnimeResolver.resolveFileAnime(probeName))?.[0]
          if ((!fileRes?.media?.id || fileRes?.failed) && allowFolderFallback) {
            folderRes = (await AnimeResolver.resolveFileAnime(folderProbe.probeName))?.[0]
          } else ({ resolved: fileRes, isSpecial: isSpecialTrack } = await withFolderSeason({ path: af.path, resolved: fileRes, resolve: resolveName, numbers: folderNumbers }))
        } catch (err) {
          debug(`audio look-up failed for ${fileName}: ${err?.message || err}`)
          audioThrew = true
        }
        if (audioThrew) { noAnswer++; continue }
        const resolvedEp = namedRun(fileRes?.episode) ? fileRes.episode : episodeNumber(fileRes?.episode) ?? meta.episode
        const audioMatch = isSpecialTrack ? null : resolveScanMatch({
          fileMediaId: fileRes?.media?.id,
          fileFailed: fileRes?.failed,
          fileEpisode: resolvedEp,
          folderMediaId: folderRes?.media?.id,
          folderFailed: folderRes?.failed
        })
        audioUncertain = audioUncertain || lookupUncertain() || unanswered() !== audioUnansweredBefore
        if (audioUncertain) noAnswer++
        if (audioMatch) {
          nowAudioMatched.push(af.path)
          audioBatch.push({
            path: af.path,
            mediaId: audioMatch.mediaId,
            episode: audioMatch.episode,
            ...(audioMatch.span ? { span: audioMatch.span } : {}),
            mtime: af.mtime,
            size: af.size,
            language: meta.language,
            languageLabel: meta.languageLabel,
            group: meta.group,
            label: meta.label,
            name: fileName,
            ...(audioUncertain ? { unsure: true } : {})
          })
          if (audioBatch.length >= UPSERT_BATCH_SIZE) upsertAudioEntries(audioBatch.splice(0, audioBatch.length))
        } else if (!audioUncertain) {
          newAudioUnmatched.push(af)
        }
      }
      if (audioBatch.length) upsertAudioEntries(audioBatch)
      const walkedAudio = readPlaces(roots, audioErrors, audioSkipped)
      const staleAudio = Object.keys(libraryAudioMap.value || {}).filter((p) =>
        !seenAudioPaths.has(p) && libraryAudioMap.value[p] === audioListedBefore[p] && walkedAudio(p)
      )
      if (staleAudio.length) removeAudioPaths(staleAudio)
      const nextAudioUnmatched = nextUnmatched(storedAudioUnmatched, {
        add: newAudioUnmatched,
        matched: nowAudioMatched,
        seenPaths: seenAudioPaths,
        walked: walkedAudio,
        now
      })
      if (JSON.stringify(nextAudioUnmatched) !== JSON.stringify(storedAudioUnmatched)) {
        cache.setEntry(caches.GENERAL, UNMATCHED_AUDIO_ENTRY, nextAudioUnmatched)
      }
    } catch (err) {
      debug('Sidecar audio scan failed:', err?.message || err)
    }
  }

  debug(`Scan complete: ${matched} matched, ${unmatched} unmatched, ${lookedUp} looked up (${noAnswer} with no answer), ${errors.length} error(s)`)
  return { matched, unmatched, lookedUp, noAnswer, errors }
}
