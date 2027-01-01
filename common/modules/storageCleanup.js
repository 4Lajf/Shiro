/**
 * Renderer coordinator for Shiro PC's smart storage auto-cleanup rules.
 * Runs safely on desktop only (when `settings.storageCleanupEnabled` is on) and supports
 * dry-run preview & one-click manual cleanup from Settings → Client.
 */
import { REMOTE_HOST } from '@/modules/bridge.js'
import { settings } from '@/modules/settings.js'
import { libraryDiskMap, removeDiskPaths } from '@/modules/library/diskMap.js'
import { stagingTorrents, seedingTorrents, completedTorrents, loadedTorrent, untrack as untrackTorrent, dropDeletedPaths } from '@/modules/torrent.js'
import { files as activePlayerFiles } from '@/modules/navigation.js'
import { getAllAnimeProgress } from '@/modules/anime/animeprogress.js'
import { mediaCache, cache, caches } from '@/modules/cache.js'

const LAST_CLEANUP_RUN_KEY = 'storageCleanupLastRunAt'
const CLEANUP_INTERVAL_MS = 6 * 3600_000

let timer = null
let startupTimer = null
let initialized = false

/** The files of the downloads in progress and of what is playing: never deleted. They change while a cleanup runs. */
function activePathsNow () {
  const activePaths = []
  // Only protect actively downloading (`stagingTorrents`) and currently loaded/playing torrents here.
  // Finished `seedingTorrents` are eligible for age/cap cleanup and are cleanly untracked or pruned
  // via `handleDeletedPathsForShelvedTorrents` -> `dropDeletedPaths` after deletion.
  for (const t of [...(stagingTorrents.value || []), loadedTorrent.value].filter(Boolean)) {
    for (const p of t.activePaths || []) {
      if (typeof p === 'string' && p) activePaths.push(p)
    }
    for (const f of t.files || []) {
      if (f?.path) activePaths.push(f.path)
    }
  }
  for (const pf of activePlayerFiles.value || []) {
    if (typeof pf?.localPath === 'string' && pf.localPath) activePaths.push(pf.localPath)
    if (typeof pf?.path === 'string' && pf.path) activePaths.push(pf.path)
  }
  return activePaths
}

function buildCleanupPayload ({ dryRun = false } = {}) {
  const s = settings.value || {}
  const map = libraryDiskMap.value || {}
  const progressList = getAllAnimeProgress()
  const watchedById = new Map()
  for (const p of progressList) {
    if (!p?.mediaId || p.episode == null || !p.safeduration || p.estimatedDuration || p.unauthenticatedLan) continue
    if (p.currentTime / p.safeduration >= 0.85) {
      watchedById.set(`${p.mediaId}:${p.episode}`, Number(p.updatedAt) || 0)
    }
  }

  const pinnedMediaIds = []
  for (const [idStr, m] of Object.entries(mediaCache.value || {})) {
    if (m?.isFavourite) pinnedMediaIds.push(Number(idStr))
  }

  const episodes = []
  for (const [filePath, entry] of Object.entries(map)) {
    if (!filePath || !entry) continue
    const mId = Number(entry.mediaId) || null
    const ep = entry.episode != null ? Number(entry.episode) : null
    const spanLast = entry.span && Number.isFinite(Number(entry.span.last)) && ep != null && Number(entry.span.last) >= ep
      ? Number(entry.span.last)
      : ep
    let watchedAt = 0
    if (mId && ep != null && spanLast != null) {
      if (spanLast === ep) {
        const key = `${mId}:${ep}`
        watchedAt = watchedById.has(key) ? watchedById.get(key) : 0
      } else {
        let allWatched = true
        let latestAt = 0
        for (let e = ep; e <= spanLast; e++) {
          const key = `${mId}:${e}`
          if (!watchedById.has(key)) {
            allWatched = false
            break
          }
          latestAt = Math.max(latestAt, watchedById.get(key) || 0)
        }
        if (allWatched) watchedAt = latestAt
      }
    }
    const fileMtime = Number(entry.mtime) || 0
    // Only trust actual Shiro playback completion (`watchedAt` >= 85% watched) written AFTER the file arrived on disk.
    // Never infer watched dates from AniList/MAL list `updatedAt` (which changes on score/note edits) so newly downloaded
    // rewatch/upgrade files are never silently deleted (R9).
    // A match made while AniList could not be asked is a guess: whether this very file was watched is not known.
    // A copied file keeps its old date, so this is only the first look: when the file came to this disk is read from the disk itself
    // before anything is deleted (the main process's storageCleanup.js `isWatchedFile`).
    const watchedAfterFile = !entry.unsure && watchedAt > 0 && fileMtime > 0 && watchedAt >= fileMtime - 60_000
    episodes.push({
      path: filePath,
      mediaId: mId,
      episode: ep,
      name: entry.name || filePath.split(/[\\/]/).pop() || '',
      size: Number(entry.size) || 0,
      mtime: fileMtime,
      ...(entry.unsure ? { unsure: true } : {}),
      watched: watchedAfterFile,
      watchedAt: watchedAfterFile ? Math.max(watchedAt, fileMtime) : 0
    })
  }

  return {
    episodes,
    activePaths: activePathsNow(),
    pinnedMediaIds,
    maxGb: Math.max(0, Number(s.storageMaxGb) || 0),
    deleteWatchedDays: Math.max(0, Number(s.storageDeleteWatchedDays) || 0),
    keepFavorites: s.storageKeepFavorites !== false,
    dryRun: !!dryRun
  }
}

function normalizeForCompare (p) {
  const s = String(p || '').replace(/\\/g, '/')
  const unc = s.startsWith('//')
  const collapsed = (unc ? '//' + s.slice(2).replace(/\/+/g, '/') : s.replace(/\/+/g, '/'))
  return collapsed.replace(/\/+$/, '').toLowerCase()
}

function sanitizeFilename (name) {
  return String(name || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '')
}

const VIDEO_PATH_RX = /\.(?:mkv|mp4|webm|avi|mov|m4v|ts|m2ts|ogm|flv|wmv)$/i

export function handleDeletedPathsForShelvedTorrents (deletedPaths) {
  if (!deletedPaths.length) return
  const normPairs = deletedPaths.map((raw) => ({ raw, norm: normalizeForCompare(raw) })).filter((p) => p.norm)
  const normDeleted = normPairs.map((p) => p.norm)
  const deletedSet = new Set(normDeleted)
  const pool = [...(seedingTorrents.value || []), ...(completedTorrents.value || [])]
  const seen = new Set()
  const partialHashes = new Set()
  for (const t of pool) {
    if (!t?.infoHash || seen.has(t.infoHash)) continue
    seen.add(t.infoHash)
    // Loaded seeding and kept TorBox/Relay entries report exact disk paths in `activePaths` (which may live outside `settings.torrentPathNew`).
    const activeNorm = (Array.isArray(t.activePaths) ? t.activePaths : []).map(normalizeForCompare).filter(Boolean)
    if (activeNorm.length) {
      const videoNorm = activeNorm.filter((ap) => VIDEO_PATH_RX.test(ap))
      const lifecyclePaths = videoNorm.length ? videoNorm : activeNorm
      const hitSet = new Set(lifecyclePaths.filter((ap) => deletedSet.has(ap)))
      if (hitSet.size) {
        const allDeleted = lifecyclePaths.every((ap) => deletedSet.has(ap))
        if (allDeleted && !t.incomplete) {
          untrackTorrent(t.infoHash, { destroyStore: false }).catch(() => {})
        } else {
          partialHashes.add(t.infoHash)
          const matchedRaw = normPairs.filter((p) => hitSet.has(p.norm)).map((p) => p.raw)
          if (matchedRaw.length) dropDeletedPaths(t.infoHash, matchedRaw)
        }
        continue
      }
    }
    const folder = t.folder || settings.value?.torrentPathNew || ''
    if (!folder || !t.name) continue
    const base = normalizeForCompare(`${folder}/${t.name}`)
    const sanitizedBase = normalizeForCompare(`${folder}/${sanitizeFilename(t.name)}`)
    if (!base) continue
    const exactMatches = normPairs.filter((p) => p.norm === base || (sanitizedBase && p.norm === sanitizedBase))
    if (exactMatches.length) {
      if (!t.incomplete) {
        untrackTorrent(t.infoHash, { destroyStore: false }).catch(() => {})
      } else {
        partialHashes.add(t.infoHash)
        dropDeletedPaths(t.infoHash, exactMatches.map((p) => p.raw))
      }
      continue
    }
    const matchedInside = normPairs
      .filter((p) => p.norm.startsWith(`${base}/`) || (sanitizedBase && p.norm.startsWith(`${sanitizedBase}/`)))
      .map((p) => p.raw)
    if (matchedInside.length) {
      // Permanently drop deleted episode files from the torrent's wanted selection so neither active seeding
      // nor FinishedShelf rebalance / resume re-downloads them.
      dropDeletedPaths(t.infoHash, matchedInside)
    }
  }
  if (partialHashes.size) {
    completedTorrents.update((list) => (Array.isArray(list) ? list : []).map((t) => {
      if (!t?.infoHash || !partialHashes.has(t.infoHash) || !Array.isArray(t.activePaths)) return t
      const remaining = t.activePaths.filter((p) => !deletedSet.has(normalizeForCompare(p)))
      return { ...t, activePaths: remaining }
    }))
  }
}

/**
 * What the viewer is told when a cleanup has nothing to delete. Only watched episodes are ever deleted, so a library over its limit
 * can have nothing to clean up.
 * @param {{ totalBytesBefore?: number } | null | undefined} preview the answer of a dry run
 * @param {number} maxGb the "Maximum library size" setting, 0 for no limit
 * @param {(bytes: number) => string} sizeText
 */
export function nothingToCleanUpLine (preview, maxGb, sizeText) {
  const total = Number(preview?.totalBytesBefore) || 0
  const limit = Math.max(0, Number(maxGb) || 0)
  return limit > 0 && total > limit * 1024 ** 3
    ? `Your library is ${sizeText(total)}, over your limit of ${limit} GB. Only episodes you have watched are deleted, and none can be deleted right now.`
    : 'Your library is within the configured limits.'
}

/**
 * Deletes what a dry run chose, file by file: looking through a large library takes a while, and an episode started or downloaded meanwhile
 * is not deleted under the viewer.
 * @param {any} plan the dry run's answer @param {any[]} episodes what it was asked with
 */
async function deletePlanned (plan, episodes) {
  const byPath = new Map(episodes.map((episode) => [episode.path, episode]))
  const deleted = []
  let failed = 0
  for (const item of plan.deleted || []) {
    const res = await REMOTE_HOST.runStorageCleanup({ episodes: [byPath.get(item.path)].filter(Boolean), isPlanned: true, activePaths: activePathsNow(), dryRun: false }).catch(() => null)
    failed += res?.ok ? Number(res.failed) || 0 : 1
    for (const gone of res?.deleted || []) deleted.push({ ...gone, reason: item.reason })
  }
  const freedBytes = deleted.reduce((sum, { size }) => sum + (Number(size) || 0), 0)
  return { ...plan, dryRun: false, deleted, failed, freedBytes, totalBytesAfter: Math.max(0, (Number(plan.totalBytesBefore) || 0) - freedBytes) }
}

export async function runSmartStorageCleanup ({ dryRun = false } = {}) {
  if (!REMOTE_HOST.supported || typeof REMOTE_HOST.runStorageCleanup !== 'function') {
    return { ok: false, dryRun, deleted: [], freedBytes: 0 }
  }
  const payload = buildCleanupPayload({ dryRun: true })
  let res = await REMOTE_HOST.runStorageCleanup(payload)
  if (!dryRun && res?.ok) res = await deletePlanned(res, payload.episodes)
  if (!dryRun && res?.ok) {
    try { cache.setEntry(caches.GENERAL, LAST_CLEANUP_RUN_KEY, Date.now()) } catch {}
  }
  if (!dryRun && res?.ok && Array.isArray(res.deleted) && res.deleted.length) {
    const deletedPaths = res.deleted.map((item) => item?.path).filter(Boolean)
    if (deletedPaths.length) {
      const map = libraryDiskMap.value || {}
      const declinedPairs = []
      for (const item of res.deleted) {
        const p = item?.path
        const entry = p ? map[p] : null
        const mId = Number(entry?.mediaId ?? item?.mediaId) || 0
        const ep = entry?.episode != null ? Number(entry.episode) : (item?.episode != null ? Number(item.episode) : NaN)
        if (mId > 0 && Number.isFinite(ep) && ep >= 0) {
          const spanLast = entry?.span && Number.isFinite(Number(entry.span.last)) && Number(entry.span.last) >= ep
            ? Number(entry.span.last)
            : ep
          for (let e = ep; e <= spanLast; e++) declinedPairs.push({ anilistId: mId, episode: e, reason: 'deleted' })
        }
      }
      if (declinedPairs.length) {
        import('@/modules/seasonal/grab/client.js')
          .then(({ declineGrabs }) => declineGrabs?.(declinedPairs))
          .catch(() => {})
      }
      removeDiskPaths(deletedPaths)
      handleDeletedPathsForShelvedTorrents(deletedPaths)
    }
  }
  return res
}

export function initSmartStorageCleanup () {
  if (initialized || !REMOTE_HOST.supported) return
  initialized = true
  const maybeRun = () => {
    if (!settings.value?.storageCleanupEnabled) return
    runSmartStorageCleanup({ dryRun: false }).catch(() => {})
  }
  // Deferred startup check so sessions shorter than 6 hours still run periodic cleanup once due.
  startupTimer = setTimeout(() => {
    startupTimer = null
    const lastRunAt = Number(cache.getEntry(caches.GENERAL, LAST_CLEANUP_RUN_KEY)) || 0
    if ((Date.now() - lastRunAt) >= CLEANUP_INTERVAL_MS) maybeRun()
  }, 60_000)
  startupTimer.unref?.()
  timer = setInterval(maybeRun, CLEANUP_INTERVAL_MS)
  timer.unref?.()
}
