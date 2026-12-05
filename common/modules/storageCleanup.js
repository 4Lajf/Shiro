/**
 * Renderer coordinator for Shiru PC's smart storage auto-cleanup rules.
 * Runs safely on desktop only (when `settings.storageCleanupEnabled` is on) and supports
 * dry-run preview & one-click manual cleanup from Settings → Client.
 */
import { REMOTE_HOST } from '@/modules/bridge.js'
import { settings } from '@/modules/settings.js'
import { libraryDiskMap } from '@/modules/library/diskMap.js'
import { stagingTorrents, loadedTorrent } from '@/modules/torrent.js'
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
    if (!p?.mediaId || p.episode == null || !p.safeduration) continue
    if (p.currentTime / p.safeduration >= 0.85) {
      watchedById.set(`${p.mediaId}:${p.episode}`, Number(p.updatedAt) || 0)
    }
  }

  const activePaths = []
  for (const t of [...(stagingTorrents.value || []), loadedTorrent.value].filter(Boolean)) {
    for (const f of t.files || []) {
      if (f?.path) activePaths.push(f.path)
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
    const key = mId && ep != null ? `${mId}:${ep}` : ''
    const watchedAt = key && watchedById.has(key) ? watchedById.get(key) : 0
    const media = mId ? mediaCache.value?.[mId] : null
    const listProgress = Number(media?.mediaListEntry?.progress) || 0
    const watchedByList = ep != null && listProgress >= ep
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

export async function runSmartStorageCleanup ({ dryRun = false } = {}) {
  if (!REMOTE_HOST.supported || typeof REMOTE_HOST.runStorageCleanup !== 'function') {
    return { ok: false, dryRun, deleted: [], freedBytes: 0 }
  }
  const payload = buildCleanupPayload({ dryRun })
  const res = await REMOTE_HOST.runStorageCleanup(payload)
  if (!dryRun && res?.ok && Array.isArray(res.deleted) && res.deleted.length) {
    libraryDiskMap.update((m) => {
      const copy = { ...(m || {}) }
      for (const item of res.deleted) delete copy[item.path]
      return copy
    })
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
