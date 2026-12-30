/**
 * Mobile Offline Cache — downloads already-saved episodes from the paired Shiro PC or
 * `anime-release-index` server over fast LAN/Tailscale HTTP into local Android storage
 * so phones/tablets can watch offline on commutes/flights with zero mobile torrenting.
 *
 * Strictly disabled on Android TV (`SUPPORTS.isTV`) to preserve R528 stream-only rules.
 */
import { decodeSubtitleBytes } from '@/modules/player/subtitleEncoding.js'
import { writable } from 'simple-store-svelte'
import { toast } from 'svelte-sonner'
import { cache, caches } from '@/modules/cache.js'
import { settings } from '@/modules/settings.js'
import { SUPPORTS } from '@/modules/support.js'
import { ANDROID } from '@/modules/bridge.js'
import { normalizeRemoteServerConfig, normalizeServerUrl, remoteServerConfigured } from './protocol.js'
import { confirmCellularMedia, isMeteredCellularAsync } from '@/modules/cellularGuard.js'
import Debug from 'debug'

const debug = Debug('ui:offline-cache')
const CACHE_KEY = 'offlineRemoteEpisodes'
const OFFLINE_DIR = 'ShiroOffline'
const SAFE_EPISODE_ID_RX = /^[A-Za-z0-9_-]{1,128}$/
const ALLOWED_VIDEO_EXTS = new Set(['.mkv', '.mp4', '.webm', '.avi', '.mov', '.m4v', '.ts'])
const ALLOWED_SUB_EXTS = new Set(['ass', 'ssa', 'srt', 'vtt', 'sub'])

/** @type {import('simple-store-svelte').Writable<Record<string, any>>} */
export const offlineEpisodes = writable({})
/** Active offline HTTP downloads keyed by remoteEpisodeId: `{ id, name, progress, receivedBytes, totalBytes }`. */
export const offlineDownloads = writable({})

const activeAborts = new Map()
let loaded = false
let partSweepPromise = null
let mapMutationChain = Promise.resolve()

function withMapLock (fn) {
  const next = mapMutationChain.then(fn, fn)
  mapMutationChain = next.catch(() => {})
  return next
}

export function isValidOfflineEpisodeId (id) {
  return typeof id === 'string' && SAFE_EPISODE_ID_RX.test(id)
}

function isSafeOfflineRelPath (relPath) {
  if (typeof relPath !== 'string' || !relPath.startsWith(`${OFFLINE_DIR}/`)) return false
  if (relPath.includes('\\') || relPath.includes('..') || relPath.includes('\0')) return false
  const rest = relPath.slice(OFFLINE_DIR.length + 1)
  return Boolean(rest) && !rest.includes('/') && rest !== '.' && rest !== '..'
}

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
  // Sweep orphaned `.part` files left behind if the app was killed mid-download (never touching active downloads).
  partSweepPromise = loadCapacitorFs().then(async (fsApi) => {
    if (!fsApi?.Filesystem) return
    const { Filesystem, Directory } = fsApi
    try {
      // Ensure the offline directory exists first so fresh installs do not log a noisy native readdir error.
      await Filesystem.mkdir({ path: OFFLINE_DIR, directory: Directory.Data, recursive: true }).catch(() => {})
      const listing = await Filesystem.readdir({ path: OFFLINE_DIR, directory: Directory.Data })
      for (const entry of listing?.files || []) {
        const name = typeof entry === 'string' ? entry : entry?.name
        if (typeof name === 'string' && name.endsWith('.part')) {
          const epId = name.replace(/\.[^.]+\.part$/, '')
          if (activeAborts.has(epId)) continue
          const rel = `${OFFLINE_DIR}/${name}`
          if (isSafeOfflineRelPath(rel)) {
            try { await Filesystem.deleteFile({ path: rel, directory: Directory.Data }) } catch {}
          }
        }
      }
    } catch {}
  }).catch(() => {})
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
  const ext = match ? match[1].toLowerCase() : '.mkv'
  return ALLOWED_VIDEO_EXTS.has(ext) ? ext : '.mkv'
}

function safeSubExt (ext) {
  const clean = String(ext || '').replace(/^\./, '').toLowerCase()
  return ALLOWED_SUB_EXTS.has(clean) ? clean : 'ass'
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
  const id = String(remoteEp?.id || '')
  if (!isValidOfflineEpisodeId(id)) return { ok: false, error: 'Invalid remote episode ID' }
  if (activeAborts.has(id)) return { ok: false, error: 'Already downloading' }
  if (!meta?.autoPrefetch && !(await confirmCellularMedia({ action: 'download', sizeBytes: Number(remoteEp?.size) || 0 }))) {
    return { ok: false, cancelled: true, error: 'Cancelled on mobile data' }
  }
  initOfflineCache()
  if (partSweepPromise) {
    try { await partSweepPromise } catch {}
  }
  if (activeAborts.has(id)) return { ok: false, error: 'Already downloading' }

  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg)) return { ok: false, error: 'Remote server not configured' }

  const fsApi = await loadCapacitorFs()
  if (!fsApi?.Filesystem) return { ok: false, error: 'Android filesystem plugin unavailable' }

  let activeBase = cfg.url
  try {
    const clientMod = await import('./client.js')
    if (typeof clientMod?.getActiveBaseUrl === 'function') {
      activeBase = clientMod.getActiveBaseUrl(cfg) || cfg.url
    }
  } catch {}

  const safeBase = normalizeServerUrl(activeBase)
  const hasExternalStream = typeof remoteEp.streamUrl === 'string' && /^https?:\/\//i.test(remoteEp.streamUrl)
  const streamUrl = hasExternalStream
    ? remoteEp.streamUrl
    : (safeBase && id ? `${safeBase}/remote/v1/stream/${encodeURIComponent(id)}` : '')
  const reqHeaders = hasExternalStream
    ? ((remoteEp.headers && typeof remoteEp.headers === 'object') ? { ...remoteEp.headers } : {})
    : { authorization: `Bearer ${cfg.token}` }
  if (!streamUrl) return { ok: false, error: 'Invalid stream URL' }

  const maxGb = Math.max(1, Math.min(100, Number(settings.value?.offlineMaxGb) || 5))
  const capBytes = maxGb * 1024 * 1024 * 1024
  const expectedBytes = Number(remoteEp.size) || 0
  if (expectedBytes > capBytes) {
    return { ok: false, error: `Episode exceeds the ${maxGb} GB offline cache limit` }
  }

  const { Filesystem, Directory, Encoding } = fsApi
  const relVideoPath = `${OFFLINE_DIR}/${id}${safeExt(remoteEp.name)}`
  const partVideoPath = `${relVideoPath}.part`
  const controller = new AbortController()
  if (activeAborts.has(id)) return { ok: false, error: 'Already downloading' }
  const displayName = String(meta.title || remoteEp.name || `Episode ${remoteEp.episode ?? ''}`).trim()
  activeAborts.set(id, controller)
  offlineDownloads.update((m) => ({
    ...m,
    [id]: {
      id,
      anilistId: Number(remoteEp.anilistId) || null,
      episode: remoteEp.episode != null ? Number(remoteEp.episode) : null,
      name: displayName,
      title: meta.title || '',
      progress: 0,
      receivedBytes: 0,
      totalBytes: expectedBytes
    }
  }))

  const savedSubs = []
  const priorRecord = readStoredMap()[id] || null
  const hadPriorRecord = Boolean(priorRecord)
  let renamed = false
  try {
    try {
      await Filesystem.mkdir({ path: OFFLINE_DIR, directory: Directory.Data, recursive: true })
    } catch {}
    // Remove any leftover partial temp file
    try {
      await Filesystem.deleteFile({ path: partVideoPath, directory: Directory.Data })
    } catch {}

    let receivedBytes = 0
    let totalBytes = expectedBytes || 0
    const useNativeDownload = typeof ANDROID?.mediaServerDownloadFile === 'function'
    if (useNativeDownload) {
      const unsubProgress = ANDROID.onMediaServerDownloadProgress?.((ev) => {
        if (!ev || ev.downloadId !== id) return
        const rec = Number(ev.receivedBytes) || 0
        const tot = Number(ev.totalBytes) || totalBytes || 0
        offlineDownloads.update((m) => ({
          ...m,
          [id]: {
            id,
            anilistId: Number(remoteEp.anilistId) || null,
            episode: remoteEp.episode != null ? Number(remoteEp.episode) : null,
            name: displayName,
            title: meta.title || '',
            progress: tot > 0 ? Math.min(1, rec / tot) : 0,
            receivedBytes: rec,
            totalBytes: tot
          }
        }))
      })
      const onAbort = () => { ANDROID.cancelMediaServerDownload?.(id) }
      controller.signal.addEventListener('abort', onAbort, { once: true })
      try {
        const dl = await ANDROID.mediaServerDownloadFile({
          url: streamUrl,
          headers: reqHeaders,
          relativePath: partVideoPath,
          downloadId: id,
          maxBytes: capBytes
        })
        if (controller.signal.aborted || dl?.cancelled) {
          const abortErr = new Error('Offline download cancelled')
          abortErr.name = 'AbortError'
          throw abortErr
        }
        if (!dl?.ok) throw new Error(dl?.error || 'Offline download failed')
        receivedBytes = Number(dl.size) || 0
        totalBytes = Number(dl.totalBytes) || receivedBytes
      } finally {
        controller.signal.removeEventListener('abort', onAbort)
        unsubProgress?.()
      }
    } else {
      const res = await fetch(streamUrl, {
        headers: reqHeaders,
        signal: controller.signal
      })
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)

      totalBytes = Number(res.headers.get('content-length')) || expectedBytes || 0
      if (totalBytes > capBytes) {
        try { controller.abort() } catch {}
        throw new Error(`Episode exceeds the ${maxGb} GB offline cache limit`)
      }
      const reader = res.body.getReader()
      let firstWrite = true
      let buffer = new Uint8Array(0)
      const FLUSH_BYTES = 1024 * 1024 // 1 MiB chunks keep JS memory flat on Android

      const flushChunk = async (chunkBytes) => {
        if (!chunkBytes.byteLength) return
        const b64 = uint8ToBase64(chunkBytes)
        if (firstWrite) {
          await Filesystem.writeFile({ path: partVideoPath, directory: Directory.Data, data: b64 })
          firstWrite = false
        } else {
          await Filesystem.appendFile({ path: partVideoPath, directory: Directory.Data, data: b64 })
        }
      }

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value || !value.byteLength) continue
        receivedBytes += value.byteLength
        if (receivedBytes > capBytes) {
          try { await reader.cancel() } catch {}
          throw new Error(`Download exceeded the ${maxGb} GB offline cache limit`)
        }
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
            anilistId: Number(remoteEp.anilistId) || null,
            episode: remoteEp.episode != null ? Number(remoteEp.episode) : null,
            name: displayName,
            title: meta.title || '',
            progress: totalBytes > 0 ? Math.min(1, receivedBytes / totalBytes) : 0,
            receivedBytes,
            totalBytes
          }
        }))
      }
      if (buffer.byteLength) await flushChunk(buffer)
    }

    if (controller.signal.aborted) {
      const abortErr = new Error('Offline download cancelled')
      abortErr.name = 'AbortError'
      throw abortErr
    }
    if (receivedBytes <= 0 || (totalBytes > 0 && receivedBytes !== totalBytes)) {
      throw new Error('Incomplete download')
    }

    // Atomically swap completed .part file into place
    try { await Filesystem.deleteFile({ path: relVideoPath, directory: Directory.Data }) } catch {}
    await Filesystem.rename({ from: partVideoPath, to: relVideoPath, directory: Directory.Data })
    renamed = true
    if (priorRecord?.relPath && priorRecord.relPath !== relVideoPath && isSafeOfflineRelPath(priorRecord.relPath)) {
      try { await Filesystem.deleteFile({ path: priorRecord.relPath, directory: Directory.Data }) } catch {}
    }

    const uriRes = await Filesystem.getUri({ path: relVideoPath, directory: Directory.Data })
    const localUri = uriRes?.uri || ''
    const localPath = localUri.startsWith('file://') ? decodeURIComponent(localUri.replace(/^file:\/\//, '')) : localUri

    // Download sidecar subtitles alongside the video
    for (const sub of remoteEp.subtitles || []) {
      const subIdx = Number(sub?.index)
      if (!Number.isInteger(subIdx) || subIdx < 0 || subIdx > 255) continue
      const hasSubUrl = typeof sub?.url === 'string' && /^https?:\/\//i.test(sub.url)
      const subUrl = hasSubUrl
        ? sub.url
        : (safeBase && id ? `${safeBase}/remote/v1/stream/${encodeURIComponent(id)}/subtitles/${subIdx}` : '')
      const subHeaders = hasSubUrl
        ? ((sub.headers && typeof sub.headers === 'object') ? { ...sub.headers } : reqHeaders)
        : reqHeaders
      if (!subUrl) continue
      try {
        let subText = ''
        if (typeof ANDROID?.mediaServerFetch === 'function') {
          const nativeSub = await ANDROID.mediaServerFetch({ url: subUrl, method: 'GET', headers: subHeaders, timeoutMs: 15_000, bytes: true })
          if (!nativeSub?.ok) continue
          // Bytes, so that old encodings can be told apart; a text would already have lost their letters.
          subText = typeof nativeSub.base64 === 'string' ? decodeSubtitleBytes(Uint8Array.from(atob(nativeSub.base64), (c) => c.charCodeAt(0))) : (nativeSub.text || '')
        } else {
          const subRes = await fetch(subUrl, { headers: subHeaders, signal: controller.signal })
          if (!subRes.ok) continue
          subText = decodeSubtitleBytes(await subRes.arrayBuffer())
        }
        const relSubPath = `${OFFLINE_DIR}/${id}.sub${subIdx}.${safeSubExt(sub.ext)}`
        await Filesystem.writeFile({ path: relSubPath, directory: Directory.Data, data: subText, encoding: Encoding.UTF8 })
        const subUriRes = await Filesystem.getUri({ path: relSubPath, directory: Directory.Data })
        const subPath = (subUriRes?.uri || '').replace(/^file:\/\//, '')
        savedSubs.push({ name: sub.name, relPath: relSubPath, path: decodeURIComponent(subPath) })
      } catch (subErr) {
        if (subErr?.name === 'AbortError' || controller.signal.aborted) throw subErr
      }
    }

    if (controller.signal.aborted) {
      const abortErr = new Error('Offline download cancelled')
      abortErr.name = 'AbortError'
      throw abortErr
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
    await withMapLock(() => {
      if (controller.signal.aborted) return
      const next = readStoredMap()
      next[id] = record
      persistMap(next)
    })
    if (controller.signal.aborted) {
      const abortErr = new Error('Offline download cancelled')
      abortErr.name = 'AbortError'
      throw abortErr
    }
    await enforceOfflineStorageCap(id)
    toast.success('Saved for offline viewing', { description: record.title || record.name })
    return { ok: true, record }
  } catch (err) {
    if (activeAborts.get(id) === controller) {
      try { await Filesystem.deleteFile({ path: partVideoPath, directory: Directory.Data }) } catch {}
      if (renamed && !hadPriorRecord) {
        try { await Filesystem.deleteFile({ path: relVideoPath, directory: Directory.Data }) } catch {}
      }
      for (const s of savedSubs) {
        if (isSafeOfflineRelPath(s?.relPath)) {
          try { await Filesystem.deleteFile({ path: s.relPath, directory: Directory.Data }) } catch {}
        }
      }
    }
    const aborted = err?.name === 'AbortError' || controller.signal.aborted
    if (!aborted) {
      debug('saveRemoteEpisodeOffline failed:', err)
      toast.error('Offline save failed', { description: String(err?.message || err) })
    }
    return { ok: false, ...(aborted ? { cancelled: true } : {}), error: String(err?.message || err) }
  } finally {
    if (activeAborts.get(id) === controller) {
      activeAborts.delete(id)
      offlineDownloads.update((m) => {
        const copy = { ...m }
        delete copy[id]
        return copy
      })
    }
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
}

/**
 * Enforce the phone offline storage cap (`settings.offlineMaxGb`) by pruning the oldest saved
 * episodes (never deleting `protectId`) until total size fits under the cap.
 * @param {string} [protectId]
 */
async function deleteRecordFiles (rec) {
  if (!rec) return
  const fsApi = await loadCapacitorFs()
  if (!fsApi?.Filesystem) return
  const { Filesystem, Directory } = fsApi
  if (isSafeOfflineRelPath(rec.relPath)) {
    try { await Filesystem.deleteFile({ path: rec.relPath, directory: Directory.Data }) } catch {}
  }
  for (const s of rec.subtitles || []) {
    if (isSafeOfflineRelPath(s?.relPath)) {
      try { await Filesystem.deleteFile({ path: s.relPath, directory: Directory.Data }) } catch {}
    }
  }
}

export async function enforceOfflineStorageCap (protectId = '') {
  if (!isOfflineCacheSupported()) return 0
  const maxGb = Math.max(1, Math.min(100, Number(settings.value?.offlineMaxGb) || 5))
  const capBytes = maxGb * 1024 * 1024 * 1024
  return withMapLock(async () => {
    const map = readStoredMap()
    const list = Object.values(map).sort((a, b) => (Number(a?.savedAt) || 0) - (Number(b?.savedAt) || 0))
    let total = list.reduce((sum, r) => sum + (Number(r?.size) || 0), 0)
    let removed = 0
    for (const rec of list) {
      if (total <= capBytes) break
      if (!rec?.id || rec.id === protectId) continue
      await deleteRecordFiles(rec)
      delete map[rec.id]
      total -= Number(rec.size) || 0
      removed++
    }
    if (removed > 0) persistMap(map)
    return removed
  })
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
  return withMapLock(async () => {
    const latest = readStoredMap()
    const rec = latest[id]
    if (!rec) return false
    await deleteRecordFiles(rec)
    delete latest[id]
    persistMap(latest)
    return true
  })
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
  if (isMeteredCellularConnection() || await isMeteredCellularAsync()) return { ok: false, queued: 0, reason: 'cellular' }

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
    if (isMeteredCellularConnection() || await isMeteredCellularAsync()) break
    const res = await saveRemoteEpisodeOffline(item, { title, autoPrefetch: true })
    if (res?.ok) queued++
  }
  return { ok: true, queued }
}
