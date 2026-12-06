/**
 * Renderer-side bridge for Shiru PC acting as a Remote Companion Host (`REMOTE_HOST`).
 *
 * - Syncs the PC's scanned library (`libraryDiskMap`) and active downloads (`stagingTorrents`)
 *   to the main-process HTTP server so a paired TV can browse and stream saved episodes.
 * - Accepts incoming remote download requests from a TV and hands them to Shiru's own
 *   `stage(...)` or AutoGrab `grabShow(...)` pipeline.
 */
import { writable } from 'simple-store-svelte'
import { toast } from 'svelte-sonner'
import { REMOTE_HOST } from '@/modules/bridge.js'
import { libraryDiskMap } from '@/modules/library/diskMap.js'
import { stagingTorrents, stage } from '@/modules/torrent.js'
import { getId } from '@/modules/anime/animehash.js'
import { mediaCache } from '@/modules/cache.js'
import { getAllAnimeProgress, mergeRemoteAnimeProgress, onAnimeProgressSaved } from '@/modules/anime/animeprogress.js'
import { buildLocalSyncedProfile, applyRemoteSyncedProfile } from './client.js'
import Debug from 'debug'

const debug = Debug('ui:remote-host')

/** Live status of the embedded Shiru PC Remote Host server (Electron desktop only). */
export const remoteHostStatus = writable({
  supported: false,
  running: false,
  port: 8789,
  exposeMode: 'lan',
  serverName: '',
  token: '',
  allowRemoteDelete: false,
  localUrl: '',
  lanIp: null,
  lanUrl: null,
  tailscaleIp: null,
  tailscaleUrl: null,
  tailscaleAttached: false,
  pairing: null,
  episodesCount: 0,
  activeDownloadsCount: 0,
  portInUse: false,
  lastError: null,
  config: { enabled: false }
})

let initialized = false
let syncTimer = null
let progressSyncTimer = null

function scheduleProgressSync (singleEntry = null) {
  if (!REMOTE_HOST.supported) return
  if (singleEntry) {
    REMOTE_HOST.syncProgress([singleEntry]).catch(() => {})
    return
  }
  if (progressSyncTimer) clearTimeout(progressSyncTimer)
  progressSyncTimer = setTimeout(() => {
    progressSyncTimer = null
    REMOTE_HOST.syncProgress(getAllAnimeProgress()).catch(() => {})
  }, 800)
  progressSyncTimer.unref?.()
}

function base64ToUint8Array (b64) {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function buildSnapshot () {
  const map = libraryDiskMap.value || {}
  const episodes = []
  for (const [filePath, entry] of Object.entries(map)) {
    if (!filePath || !entry?.mediaId || entry.episode == null) continue
    episodes.push({
      path: filePath,
      anilistId: Number(entry.mediaId),
      episode: Number(entry.episode),
      ...(entry.span ? { span: entry.span } : {}),
      size: Number(entry.size) || 0,
      mtime: Number(entry.mtime) || 0
    })
  }
  const activeDownloads = []
  for (const t of stagingTorrents.value || []) {
    if (!t?.infoHash) continue
    const hashInfo = getId(t.infoHash, {}, true)
    activeDownloads.push({
      hash: t.infoHash,
      name: t.name || '',
      progress: Number(t.progress) || 0,
      speed: Number(t.downloadSpeed) || 0,
      status: t.paused ? 'paused' : 'downloading',
      anilistId: Number(hashInfo?.mediaId) || null,
      episode: hashInfo?.episode != null ? Number(hashInfo.episode) : null
    })
  }
  return { episodes, activeDownloads }
}

function scheduleSync () {
  if (!REMOTE_HOST.supported) return
  if (syncTimer) clearTimeout(syncTimer)
  syncTimer = setTimeout(() => {
    syncTimer = null
    REMOTE_HOST.syncLibrary(buildSnapshot()).catch(() => {})
  }, 1200)
  syncTimer.unref?.()
}

async function resolveMediaForRemote (anilistId, title) {
  if (!anilistId) return null
  const cached = mediaCache.value?.[anilistId]
  if (cached) return cached
  try {
    const { anilistClient } = await import('@/modules/providers/anilist/anilist.js')
    const res = await anilistClient.searchIDSingle({ id: anilistId })
    if (res?.data?.Media) return res.data.Media
  } catch {}
  return { id: anilistId, title: { userPreferred: title || `Anime #${anilistId}` } }
}

async function handleIncomingDownload ({ jobId, payload }) {
  try {
    const media = payload?.anilistId ? await resolveMediaForRemote(payload.anilistId, payload.title) : null
    const ep = payload?.episode != null ? Number(payload.episode) : null
    const showName = payload?.title || media?.title?.userPreferred || media?.title?.romaji || payload?.releaseName || 'Episode'
    const epText = ep != null ? ` · Episode ${ep}` : ''

    const hasTorrentSource = !!(payload?.torrentBase64 || payload?.magnet || payload?.torrentUrl || payload?.hash)
    if (hasTorrentSource) {
      const torrentID = payload.torrentBase64
        ? base64ToUint8Array(payload.torrentBase64)
        : (payload.magnet || payload.torrentUrl || payload.hash)
      const search = media || ep != null ? { ...(media ? { media } : {}), ...(ep != null ? { episode: ep } : {}) } : null
      const stageOpts = {
        ...(payload.fileIndexHints?.length ? { fileIndexHints: payload.fileIndexHints } : {}),
        ...(payload.extrasTarget ? { extrasTarget: true, ...(payload.extrasKind ? { extrasKind: payload.extrasKind } : {}) } : {}),
        ...(payload.seasonHint ? { seasonHint: payload.seasonHint } : {}),
        ...(payload.anilistId && ep != null ? { targetMediaId: payload.anilistId, targetEpisode: ep } : {})
      }
      await stage(
        torrentID,
        search,
        payload.hash || false,
        undefined,
        payload.episodes || (ep != null ? [ep] : undefined),
        Object.keys(stageOpts).length ? stageOpts : undefined
      )
      toast.success('Queued from remote device', { description: `${showName}${epText}` })
      REMOTE_HOST.sendDownloadResult({ jobId, result: { ok: true, status: 'queued', message: `${showName}${epText}` } })
      scheduleSync()
      return
    }

    if (payload?.anilistId && ep != null) {
      const { grabShow } = await import('@/modules/seasonal/grab/client.js')
      const res = await grabShow({ anilistId: payload.anilistId, episode: ep, media })
      if (res?.ok) {
        toast.success('Queued from remote device', { description: `${showName}${epText}` })
        REMOTE_HOST.sendDownloadResult({ jobId, result: { ok: true, status: 'queued', message: `${showName}${epText}` } })
        scheduleSync()
      } else {
        REMOTE_HOST.sendDownloadResult({
          jobId,
          result: { ok: false, statusCode: 422, error: res?.reason || 'No suitable release found for this episode' }
        })
      }
      return
    }

    REMOTE_HOST.sendDownloadResult({
      jobId,
      result: { ok: false, statusCode: 400, error: 'Unsupported remote download payload' }
    })
  } catch (err) {
    debug('Remote download request failed:', err)
    REMOTE_HOST.sendDownloadResult({
      jobId,
      result: { ok: false, statusCode: 500, error: String(err?.message || err) }
    })
  }
}

export async function refreshRemoteHostStatus () {
  if (!REMOTE_HOST.supported) return remoteHostStatus.value
  const st = await REMOTE_HOST.getStatus().catch(() => null)
  if (st && typeof st === 'object') remoteHostStatus.set(st)
  return st
}

export async function configureRemoteHost (next) {
  if (!REMOTE_HOST.supported) return null
  const st = await REMOTE_HOST.configure(next)
  if (st && typeof st === 'object') remoteHostStatus.set(st)
  if (st?.running) scheduleSync()
  return st
}

export async function createRemotePairingCode () {
  if (!REMOTE_HOST.supported) return null
  const st = await REMOTE_HOST.createPairingCode()
  if (st && typeof st === 'object') remoteHostStatus.set(st)
  return st
}

export async function regenerateRemoteToken () {
  if (!REMOTE_HOST.supported) return null
  const st = await REMOTE_HOST.regenerateToken()
  if (st && typeof st === 'object') remoteHostStatus.set(st)
  return st
}

/**
 * Initialize the desktop Remote Host bridge once at app startup.
 * Safe no-op on Android/web where `REMOTE_HOST.supported` is false.
 */
export function initRemoteHostBridge () {
  if (initialized || !REMOTE_HOST.supported) return
  initialized = true

  REMOTE_HOST.onStatus((st) => {
    if (st && typeof st === 'object') remoteHostStatus.set(st)
  })
  REMOTE_HOST.onDownloadRequest((req) => {
    if (req?.jobId) handleIncomingDownload(req)
  })
  REMOTE_HOST.onProgressUpdate((entries) => {
    if (Array.isArray(entries) && entries.length) {
      mergeRemoteAnimeProgress(entries)
    }
  })
  REMOTE_HOST.onProfileUpdate((profile) => {
    if (profile && typeof profile === 'object') {
      applyRemoteSyncedProfile(profile)
    }
  })
  REMOTE_HOST.onEpisodeDeleted((info) => {
    if (info?.path) {
      libraryDiskMap.update((m) => {
        const copy = { ...(m || {}) }
        delete copy[info.path]
        return copy
      })
      scheduleSync()
    }
  })

  libraryDiskMap.subscribe(() => scheduleSync())
  stagingTorrents.subscribe(() => scheduleSync())
  onAnimeProgressSaved((entry) => scheduleProgressSync(entry))

  refreshRemoteHostStatus().then((st) => {
    if (st?.running) {
      scheduleSync()
      scheduleProgressSync()
      REMOTE_HOST.syncProfile(buildLocalSyncedProfile()).catch(() => {})
    }
  }).catch(() => {})
}

export async function getWolStatus () {
  if (!REMOTE_HOST.supported || typeof REMOTE_HOST.getWolStatus !== 'function') {
    return { ok: false, mac: '', osReady: false, steps: [] }
  }
  return REMOTE_HOST.getWolStatus()
}

export async function autoConfigureWol () {
  if (!REMOTE_HOST.supported || typeof REMOTE_HOST.autoConfigureWol !== 'function') {
    return { ok: false, error: 'Desktop only' }
  }
  return REMOTE_HOST.autoConfigureWol()
}
