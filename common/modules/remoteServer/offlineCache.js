/**
 * Mobile Offline Cache — downloads already-saved episodes from the paired Shiru PC or
 * `anime-release-index` server over fast LAN/Tailscale HTTP into local Android storage
 * so phones/tablets can watch offline on commutes/flights with zero mobile torrenting.
 *
 * Strictly disabled on Android TV (`SUPPORTS.isTV`) to preserve R528 stream-only rules.
 */
import { writable } from 'simple-store-svelte'
import { toast } from 'svelte-sonner'
import { cache, caches } from '@/modules/cache.js'
import { settings } from '@/modules/settings.js'
import { SUPPORTS } from '@/modules/support.js'
import { buildRemoteStreamUrl, buildRemoteSubtitleUrl, normalizeRemoteServerConfig, remoteServerConfigured } from './protocol.js'
import Debug from 'debug'

const debug = Debug('ui:offline-cache')
const CACHE_KEY = 'offlineRemoteEpisodes'
const OFFLINE_DIR = 'ShiruOffline'

/** @type {import('simple-store-svelte').Writable<Record<string, any>>} */
export const offlineEpisodes = writable({})
/** Active offline HTTP downloads keyed by remoteEpisodeId: `{ id, name, progress, receivedBytes, totalBytes }`. */
export const offlineDownloads = writable({})

const activeAborts = new Map()
let loaded = false

export function isOfflineCacheSupported () {
  return Boolean(SUPPORTS.isAndroid && !SUPPORTS.isTV)
}

function readStoredMap () {
  const raw = cache.getEntry(caches.GENERAL, CACHE_KEY)
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {}
}

function persistMap (map) {
  offlineEpisodes.set({ ...map })
  try {
    cache.setEntry(caches.GENERAL, CACHE_KEY, map)
  } catch {}
}

export function initOfflineCache () {
  if (loaded) return
  loaded = true
  if (!isOfflineCacheSupported()) {
    offlineEpisodes.set({})
    return
  }
  offlineEpisodes.set(readStoredMap())
}

export function getOfflineEpisodeById (episodeId) {
  if (!isOfflineCacheSupported() || !episodeId) return null
  initOfflineCache()
  return offlineEpisodes.value?.[String(episodeId)] || null
}

export function getOfflineEpisode (anilistId, episode) {
  if (!isOfflineCacheSupported()) return null
  initOfflineCache()
  const mId = Number(anilistId)
  const ep = Number(episode)
  if (!Number.isSafeInteger(mId) || mId <= 0 || !Number.isFinite(ep)) return null
  for (const item of Object.values(offlineEpisodes.value || {})) {
    if (Number(item?.anilistId) === mId && Number(item?.episode) === ep) return item
  }
  return null
}

function safeExt (name) {
  const match = String(name || '').match(/(\.[a-z0-9]{2,5})$/i)
  return match ? match[1].toLowerCase() : '.mkv'
}

async function loadCapacitorFs () {
  try {
    const mod = await import('@capacitor/filesystem')
    return { Filesystem: mod.Filesystem, Directory: mod.Directory, Encoding: mod.Encoding }
  } catch {
    return null
  }
}

function uint8ToBase64 (bytes) {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/**
 * Download a saved episode (plus its sidecar subtitles) from the paired remote server into local Android storage.
 * @param {any} remoteEp
 * @param {{ title?: string }} [meta]
 */
export async function saveRemoteEpisodeOffline (remoteEp, meta = {}) {
  if (!isOfflineCacheSupported()) {
    return { ok: false, error: 'Offline caching is only available on mobile devices' }
  }
  if (!remoteEp?.id) return { ok: false, error: 'Invalid remote episode' }
  const id = String(remoteEp.id)
  if (activeAborts.has(id)) return { ok: false, error: 'Already downloading' }

  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg)) return { ok: false, error: 'Remote server not configured' }

  const fsApi = await loadCapacitorFs()
  if (!fsApi?.Filesystem) return { ok: false, error: 'Android filesystem plugin unavailable' }

  const streamUrl = buildRemoteStreamUrl(cfg.url, id, cfg.token)
  if (!streamUrl) return { ok: false, error: 'Invalid stream URL' }

  const { Filesystem, Directory, Encoding } = fsApi
  const relVideoPath = `${OFFLINE_DIR}/${id}${safeExt(remoteEp.name)}`
  const controller = new AbortController()
  activeAborts.set(id, controller)
  offlineDownloads.update((m) => ({
    ...m,
    [id]: { id, name: remoteEp.name || `Episode ${remoteEp.episode}`, progress: 0, receivedBytes: 0, totalBytes: Number(remoteEp.size) || 0 }
  }))

  try {
    try {
      await Filesystem.mkdir({ path: OFFLINE_DIR, directory: Directory.Data, recursive: true })
    } catch {}
    // Remove any partial previous file
    try {
      await Filesystem.deleteFile({ path: relVideoPath, directory: Directory.Data })
    } catch {}

    const res = await fetch(streamUrl, {
      headers: { authorization: `Bearer ${cfg.token}` },
      signal: controller.signal
    })
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)

    const totalBytes = Number(res.headers.get('content-length')) || Number(remoteEp.size) || 0
    const reader = res.body.getReader()
    let receivedBytes = 0
    let firstWrite = true
    let buffer = new Uint8Array(0)
    const FLUSH_BYTES = 1024 * 1024 // 1 MiB chunks keep JS memory flat on Android

    const flushChunk = async (chunkBytes) => {
      if (!chunkBytes.byteLength) return
      const b64 = uint8ToBase64(chunkBytes)
      if (firstWrite) {
        await Filesystem.writeFile({ path: relVideoPath, directory: Directory.Data, data: b64 })
        firstWrite = false
      } else {
        await Filesystem.appendFile({ path: relVideoPath, directory: Directory.Data, data: b64 })
      }
    }

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || !value.byteLength) continue
      receivedBytes += value.byteLength
      const combined = new Uint8Array(buffer.byteLength + value.byteLength)
      combined.set(buffer, 0)
      combined.set(value, buffer.byteLength)
      buffer = combined
      if (buffer.byteLength >= FLUSH_BYTES) {
        const toWrite = buffer
        buffer = new Uint8Array(0)
        await flushChunk(toWrite)
      }
      offlineDownloads.update((m) => ({
        ...m,
        [id]: {
          id,
          name: remoteEp.name || `Episode ${remoteEp.episode}`,
          progress: totalBytes > 0 ? Math.min(1, receivedBytes / totalBytes) : 0,
          receivedBytes,
          totalBytes
        }
      }))
    }
    if (buffer.byteLength) await flushChunk(buffer)

    const uriRes = await Filesystem.getUri({ path: relVideoPath, directory: Directory.Data })
    const localUri = uriRes?.uri || ''
    const localPath = localUri.startsWith('file://') ? decodeURIComponent(localUri.replace(/^file:\/\//, '')) : localUri

    // Download sidecar subtitles alongside the video
    const savedSubs = []
    for (const sub of remoteEp.subtitles || []) {
      const subUrl = buildRemoteSubtitleUrl(cfg.url, id, sub.index, cfg.token)
      if (!subUrl) continue
      try {
        const subRes = await fetch(subUrl, { headers: { authorization: `Bearer ${cfg.token}` }, signal: controller.signal })
        if (!subRes.ok) continue
        const subText = await subRes.text()
        const relSubPath = `${OFFLINE_DIR}/${id}.sub${sub.index}.${sub.ext || 'ass'}`
        await Filesystem.writeFile({ path: relSubPath, directory: Directory.Data, data: subText, encoding: Encoding.UTF8 })
        const subUriRes = await Filesystem.getUri({ path: relSubPath, directory: Directory.Data })
        const subPath = (subUriRes?.uri || '').replace(/^file:\/\//, '')
        savedSubs.push({ name: sub.name, relPath: relSubPath, path: decodeURIComponent(subPath) })
      } catch {}
    }

    const record = {
      id,
      anilistId: Number(remoteEp.anilistId) || null,
      episode: remoteEp.episode != null ? Number(remoteEp.episode) : null,
      name: remoteEp.name || `Episode ${remoteEp.episode}`,
      title: meta.title || '',
      size: receivedBytes || totalBytes,
      relPath: relVideoPath,
      localPath,
      subtitles: savedSubs,
      savedAt: Date.now()
    }
    const next = readStoredMap()
    next[id] = record
    persistMap(next)
    await enforceOfflineStorageCap(id)
    toast.success('Saved for offline viewing', { description: record.name })
    return { ok: true, record }
  } catch (err) {
    try { await Filesystem.deleteFile({ path: relVideoPath, directory: Directory.Data }) } catch {}
    if (err?.name !== 'AbortError') {
      debug('saveRemoteEpisodeOffline failed:', err)
      toast.error('Offline save failed', { description: String(err?.message || err) })
    }
    return { ok: false, error: String(err?.message || err) }
  } finally {
    activeAborts.delete(id)
    offlineDownloads.update((m) => {
      const copy = { ...m }
      delete copy[id]
      return copy
    })
  }
}

export function cancelOfflineDownload (episodeId) {
  const ctrl = activeAborts.get(String(episodeId || ''))
  if (ctrl) ctrl.abort()
}

export function cancelAllOfflineDownloads () {
  for (const ctrl of activeAborts.values()) {
    try { ctrl.abort() } catch {}
  }
  activeAborts.clear()
}

export function getOfflineCacheUsage () {
  const map = readStoredMap()
  const list = Object.values(map)
  const usedBytes = list.reduce((sum, r) => sum + (Number(r?.size) || 0), 0)
  const maxGb = Math.max(1, Math.min(100, Number(settings.value?.offlineMaxGb) || 5))
  return { count: list.length, usedBytes, capBytes: maxGb * 1024 * 1024 * 1024, maxGb }
}

/**
 * Enforce the phone offline storage cap (`settings.offlineMaxGb`) by pruning the oldest saved
 * episodes (never deleting `protectId`) until total size fits under the cap.
 * @param {string} [protectId]
 */
export async function enforceOfflineStorageCap (protectId = '') {
  if (!isOfflineCacheSupported()) return 0
  const maxGb = Math.max(1, Math.min(100, Number(settings.value?.offlineMaxGb) || 5))
  const capBytes = maxGb * 1024 * 1024 * 1024
  const list = Object.values(readStoredMap()).sort((a, b) => (Number(a?.savedAt) || 0) - (Number(b?.savedAt) || 0))
  let total = list.reduce((sum, r) => sum + (Number(r?.size) || 0), 0)
  let removed = 0
  for (const rec of list) {
    if (total <= capBytes) break
    if (!rec?.id || rec.id === protectId) continue
    const ok = await removeOfflineEpisode(rec.id)
    if (ok) {
      total -= Number(rec.size) || 0
      removed++
    }
  }
  return removed
}

export async function clearAllOfflineEpisodes () {
  cancelAllOfflineDownloads()
  const ids = Object.keys(readStoredMap())
  let removed = 0
  for (const id of ids) {
    if (await removeOfflineEpisode(id)) removed++
  }
  return removed
}

export async function removeOfflineEpisode (episodeId) {
  const id = String(episodeId || '')
  if (!id) return false
  cancelOfflineDownload(id)
  const map = readStoredMap()
  const rec = map[id]
  if (!rec) return false
  const fsApi = await loadCapacitorFs()
  if (fsApi?.Filesystem) {
    const { Filesystem, Directory } = fsApi
    try { await Filesystem.deleteFile({ path: rec.relPath, directory: Directory.Data }) } catch {}
    for (const s of rec.subtitles || []) {
      if (s?.relPath) {
        try { await Filesystem.deleteFile({ path: s.relPath, directory: Directory.Data }) } catch {}
      }
    }
  }
  delete map[id]
  persistMap(map)
  return true
}

/** Auto-delete local offline copy once an episode finishes when `autoDeleteOfflineWatched` is enabled. */
export async function cleanupWatchedOfflineEpisode (anilistId, episode) {
  if (!isOfflineCacheSupported() || settings.value?.autoDeleteOfflineWatched === false) return false
  const hit = getOfflineEpisode(anilistId, episode)
  if (!hit?.id) return false
  return removeOfflineEpisode(hit.id)
}

/** True when the browser/Android WebView reports a cellular or save-data metered connection. */
export function isMeteredCellularConnection () {
  try {
    const conn = navigator?.connection || navigator?.mozConnection || navigator?.webkitConnection
    if (!conn) return false
    if (conn.saveData) return true
    if (conn.type === 'cellular') return true
  } catch {}
  return false
}

/**
 * Smart Wi-Fi Next-Episode Pre-Fetch for mobile phones/tablets (strictly disabled on TV per R528).
 * Quietly caches the next `maxCount` unwatched episodes for `anilistId` that are already saved
 * on the connected remote server so commutes/flights are ready automatically.
 *
 * @param {{ anilistId: number, afterEpisode: number, episodes: Array<any>, title?: string, maxCount?: number }} opts
 */
export async function smartPrefetchNextEpisodes ({ anilistId, afterEpisode, episodes = [], title = '', maxCount = 2 } = {}) {
  if (!isOfflineCacheSupported()) return { ok: false, queued: 0, reason: 'not-mobile' }
  if (!settings.value?.smartPrefetchOffline) return { ok: false, queued: 0, reason: 'disabled' }
  if (isMeteredCellularConnection()) return { ok: false, queued: 0, reason: 'cellular' }

  const mId = Number(anilistId)
  const ep = Number(afterEpisode)
  const limit = Math.max(1, Math.min(5, Number(maxCount || settings.value?.smartPrefetchCount) || 2))
  if (!Number.isSafeInteger(mId) || mId <= 0 || !Number.isFinite(ep)) return { ok: false, queued: 0 }

  initOfflineCache()
  const candidates = (Array.isArray(episodes) ? episodes : [])
    .filter((e) => Number(e?.anilistId) === mId && Number(e?.episode) > ep)
    .sort((a, b) => (Number(a.episode) || 0) - (Number(b.episode) || 0))
    .filter((e) => !getOfflineEpisodeById(e.id) && !activeAborts.has(String(e.id)))
    .slice(0, limit)

  let queued = 0
  for (const item of candidates) {
    if (isMeteredCellularConnection()) break
    const res = await saveRemoteEpisodeOffline(item, { title })
    if (res?.ok) queued++
  }
  return { ok: true, queued }
}
