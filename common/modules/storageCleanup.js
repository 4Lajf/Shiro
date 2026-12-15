/**
 * Renderer coordinator for Shiru PC's smart storage auto-cleanup rules.
 * Runs safely on desktop only (when `settings.storageCleanupEnabled` is on) and supports
 * dry-run preview & one-click manual cleanup from Settings → Client.
 */
import { REMOTE_HOST } from '@/modules/bridge.js'
import { settings } from '@/modules/settings.js'
import { libraryDiskMap, removeDiskPaths } from '@/modules/library/diskMap.js'
import { stagingTorrents, seedingTorrents, completedTorrents, loadedTorrent, untrack as untrackTorrent, pause as pauseTorrent } from '@/modules/torrent.js'
import { files as activePlayerFiles } from '@/modules/navigation.js'
import { getAllAnimeProgress } from '@/modules/anime/animeprogress.js'
import { mediaCache } from '@/modules/cache.js'

let timer = null
let initialized = false

function buildCleanupPayload ({ dryRun = false } = {}) {
  const s = settings.value || {}
  const map = libraryDiskMap.value || {}
  const progressList = getAllAnimeProgress()
  const watchedById = new Map()
  for (const p of progressList) {
    if (!p?.mediaId || p.episode == null || !p.safeduration || p.estimatedDuration) continue
    if (p.currentTime / p.safeduration >= 0.85) {
      watchedById.set(`${p.mediaId}:${p.episode}`, Number(p.updatedAt) || 0)
    }
  }

  const activePaths = []
  for (const t of [...(stagingTorrents.value || []), ...(seedingTorrents.value || []), loadedTorrent.value].filter(Boolean)) {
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
    const media = mId ? mediaCache.value?.[mId] : null
    const listProgress = Number(media?.mediaListEntry?.progress) || 0
    const watchedByList = spanLast != null && listProgress >= Math.max(1, spanLast)
    episodes.push({
      path: filePath,
      mediaId: mId,
      episode: ep,
      name: entry.name || filePath.split(/[\\/]/).pop() || '',
      size: Number(entry.size) || 0,
      mtime: Number(entry.mtime) || 0,
      watched: Boolean(watchedAt || watchedByList),
      watchedAt: watchedAt || (watchedByList ? Number(entry.mtime) || 0 : 0)
    })
  }

  return {
    episodes,
    activePaths,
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

export function handleDeletedPathsForShelvedTorrents (deletedPaths) {
  if (!deletedPaths.length) return
  const normDeleted = deletedPaths.map(normalizeForCompare).filter(Boolean)
  const pool = [...(seedingTorrents.value || []), ...(completedTorrents.value || [])]
  const seen = new Set()
  for (const t of pool) {
    if (!t?.infoHash || seen.has(t.infoHash)) continue
    seen.add(t.infoHash)
    const isCompleted = !(seedingTorrents.value || []).some((s) => s?.infoHash === t.infoHash)
    if ((!t.stopped && !isCompleted) || !t.folder || !t.name) continue
    const base = normalizeForCompare(`${t.folder}/${t.name}`)
    const sanitizedBase = normalizeForCompare(`${t.folder}/${sanitizeFilename(t.name)}`)
    if (!base) continue
    const exactHit = normDeleted.some((p) => p === base || (sanitizedBase && p === sanitizedBase))
    if (exactHit) {
      untrackTorrent(t.infoHash, { destroyStore: false }).catch(() => {})
      continue
    }
    const insideHit = normDeleted.some((p) => p.startsWith(`${base}/`) || (sanitizedBase && p.startsWith(`${sanitizedBase}/`)))
    if (insideHit && !t.paused) {
      // Pause shelved multi-file batch so FinishedShelf rebalance won't re-load and re-download the deleted file.
      pauseTorrent(t.infoHash).catch(() => {})
    }
  }
}

export async function runSmartStorageCleanup ({ dryRun = false } = {}) {
  if (!REMOTE_HOST.supported || typeof REMOTE_HOST.runStorageCleanup !== 'function') {
    return { ok: false, dryRun, deleted: [], freedBytes: 0 }
  }
  const payload = buildCleanupPayload({ dryRun })
  const res = await REMOTE_HOST.runStorageCleanup(payload)
  if (!dryRun && res?.ok && Array.isArray(res.deleted) && res.deleted.length) {
    const deletedPaths = res.deleted.map((item) => item?.path).filter(Boolean)
    if (deletedPaths.length) {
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
  timer = setInterval(maybeRun, 6 * 3600_000)
  timer.unref?.()
}
