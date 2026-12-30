/**
 * Renderer-side bridge for Shiro PC acting as a Remote Companion Host (`REMOTE_HOST`).
 *
 * - Syncs the PC's scanned library (`libraryDiskMap`) and active downloads (`stagingTorrents`)
 *   to the main-process HTTP server so a paired TV can browse and stream saved episodes.
 * - Accepts incoming remote download requests from a TV and hands them to Shiro's own
 *   `stage(...)` or AutoGrab `grabShow(...)` pipeline.
 */
import { writable } from 'simple-store-svelte'
import { toast } from 'svelte-sonner'
import { REMOTE_HOST, ELECTRON, TORRENT } from '@/modules/bridge.js'
import { settings, profiles, sync, buildLocalAccountsSnapshot } from '@/modules/settings.js'
import { libraryDiskMap, removeDiskPaths } from '@/modules/library/diskMap.js'
import { libraryAudioMap } from '@/modules/library/sidecarAudio.js'
import { stagingTorrents, loadedTorrent, stage, stagedTargetMemory, pause as pauseTorrent, resume as resumeTorrent, untrack as untrackTorrent } from '@/modules/torrent.js'
import { getId } from '@/modules/anime/animehash.js'
import { mediaCache } from '@/modules/cache.js'
import { getAllAnimeProgress, mergeRemoteAnimeProgress, onAnimeProgressSaved, onAnimeProgressReset } from '@/modules/anime/animeprogress.js'
import { localList } from '@/modules/localList/index.js'
import { calendarSyncBridge } from '@/modules/seasonal/watchCalendarStore.js'
import { onLocalNotesChange } from '@/modules/animeNotes.js'
import { handleDeletedPathsForShelvedTorrents } from '@/modules/storageCleanup.js'
import { buildLocalSyncedProfile, applyRemoteSyncedProfile, isApplyingRemoteProfile, syncedSettingsFingerprint } from './client.js'
import Debug from 'debug'

const debug = Debug('ui:remote-host')

/** Live status of the embedded Shiro PC Remote Host server (Electron desktop only). */
export const remoteHostStatus = writable({
  supported: false,
  running: false,
  port: 8789,
  exposeMode: 'lan',
  serverName: '',
  token: '',
  allowRemoteDelete: true,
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
  config: { enabled: false, allowRemoteDelete: true }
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
    const stagedTarget = (!hashInfo?.mediaId || hashInfo?.episode == null) ? stagedTargetMemory?.recall?.(t.infoHash) : null
    const anilistId = Number(hashInfo?.mediaId ?? stagedTarget?.mediaId) || null
    const episode = hashInfo?.episode != null ? Number(hashInfo.episode) : (stagedTarget?.episode != null ? Number(stagedTarget.episode) : null)
    activeDownloads.push({
      hash: t.infoHash,
      name: t.name || '',
      progress: Number(t.progress) || 0,
      speed: Number(t.downloadSpeed) || 0,
      status: t.noSpace ? 'no_space' : (t.paused ? 'paused' : 'downloading'),
      ...(t.noSpace ? { noSpace: true } : {}),
      anilistId,
      episode
    })
  }
  const audioTracks = []
  for (const [filePath, entry] of Object.entries(libraryAudioMap.value || {})) {
    if (!filePath || !entry?.mediaId || entry.episode == null) continue
    audioTracks.push({
      path: filePath,
      anilistId: Number(entry.mediaId),
      episode: Number(entry.episode),
      ...(entry.span ? { span: entry.span } : {}),
      size: Number(entry.size) || 0,
      mtime: Number(entry.mtime) || 0,
      language: String(entry.language || ''),
      languageLabel: String(entry.languageLabel || ''),
      group: String(entry.group || ''),
      label: String(entry.label || '')
    })
  }
  return { episodes, audioTracks, activeDownloads }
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
    if (payload?.route === 'nzb' || (payload?.nzbUrl && !hasTorrentSource)) {
      REMOTE_HOST.sendDownloadResult({
        jobId,
        result: { ok: false, statusCode: 422, error: 'Usenet hand-off is not supported' }
      })
      return
    }
    if (hasTorrentSource) {
      const rawHash = typeof payload.hash === 'string' && /^[a-f0-9]{40}$/i.test(payload.hash.trim()) ? payload.hash.trim().toLowerCase() : ''
      let torrentID = payload.torrentBase64
        ? base64ToUint8Array(payload.torrentBase64)
        : (payload.magnet || payload.torrentUrl || (rawHash ? `magnet:?xt=urn:btih:${rawHash}` : ''))
      // Verify torrent payload parses or has a valid magnet/40-hex hash before binding it to a target episode.
      const isValidDirectSource = (torrentID instanceof Uint8Array && torrentID.byteLength > 16)
        || (typeof torrentID === 'string' && /^magnet:\?xt=urn:btih:[a-z0-9]{32,40}/i.test(torrentID))
      if (!isValidDirectSource) {
        REMOTE_HOST.sendDownloadResult({
          jobId,
          result: { ok: false, statusCode: 422, error: 'Unverifiable torrent payload' }
        })
        return
      }
      let derivedHash = rawHash
      if (!derivedHash && typeof torrentID === 'string') {
        const m = torrentID.match(/xt=urn:btih:([a-f0-9]{40})/i)
        if (m) derivedHash = m[1].toLowerCase()
      }
      const search = media || ep != null ? { ...(media ? { media } : {}), ...(ep != null ? { episode: ep } : {}) } : null
      const stageOpts = {
        unattended: true,
        ...(payload.fileIndexHints?.length ? { fileIndexHints: payload.fileIndexHints } : {}),
        ...(payload.extrasTarget ? { extrasTarget: true, ...(payload.extrasKind ? { extrasKind: payload.extrasKind } : {}) } : {}),
        ...(payload.seasonHint ? { seasonHint: payload.seasonHint } : {}),
        ...(derivedHash && payload.anilistId && ep != null ? { targetMediaId: payload.anilistId, targetEpisode: ep } : {})
      }
      if (typeof TORRENT.whenPortReady === 'function') {
        try {
          await TORRENT.whenPortReady(8_000)
        } catch {
          REMOTE_HOST.sendDownloadResult({
            jobId,
            result: { ok: false, statusCode: 503, error: 'Download engine on PC is not ready yet' }
          })
          return
        }
      }
      const seasonalPath = String(settings.value?.seasonal?.downloadPath || '').trim() || undefined
      const stageRes = await stage(
        torrentID,
        search,
        derivedHash || false,
        seasonalPath,
        payload.episodes || (ep != null ? [ep] : undefined),
        Object.keys(stageOpts).length ? stageOpts : undefined
      )
      if (stageRes?.waiting === 'download_folder') {
        REMOTE_HOST.sendDownloadResult({
          jobId,
          result: { ok: false, statusCode: 422, error: 'Choose a download folder on your PC in Settings first' }
        })
        return
      }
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
  if (st?.running) {
    scheduleSync()
    scheduleProgressSync()
    REMOTE_HOST.syncAccounts(buildLocalAccountsSnapshot()).catch(() => {})
    if (settings.value?.remoteServer?.syncProfile !== false) {
      REMOTE_HOST.syncProfile(buildLocalSyncedProfile()).catch(() => {})
    }
  }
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
  REMOTE_HOST.onDownloadAction(async (req) => {
    if (!req?.jobId) return
    try {
      const hash = String(req.hash || '').trim()
      const action = String(req.action || '').trim().toLowerCase()
      if (!hash) {
        REMOTE_HOST.sendDownloadActionResult({ jobId: req.jobId, result: { ok: false, statusCode: 400, error: 'Missing download hash' } })
        return
      }
      if (action === 'pause') await pauseTorrent(hash)
      else if (action === 'resume') resumeTorrent(hash)
      else if (action === 'cancel') {
        const lower = hash.toLowerCase()
        const matching = (stagingTorrents.value || []).find((t) => String(t?.infoHash || '').toLowerCase() === lower)
        const isLoaded = String(loadedTorrent.value?.infoHash || '').toLowerCase() === lower
        if (!matching || isLoaded) {
          REMOTE_HOST.sendDownloadActionResult({
            jobId: req.jobId,
            result: { ok: false, statusCode: 409, error: 'Only active queued downloads can be cancelled remotely' }
          })
          return
        }
        // Never wipe already-completed episodes of a multi-episode pack on PC when cancelling remotely.
        const hasCompletedPackFiles = Array.isArray(matching.episodes) && matching.episodes.length > 1 && matching.episodes.some((e) => e?.done)
        await untrackTorrent(hash, { destroyStore: !hasCompletedPackFiles })
      }
      else {
        REMOTE_HOST.sendDownloadActionResult({ jobId: req.jobId, result: { ok: false, statusCode: 400, error: 'Unknown action' } })
        return
      }
      scheduleSync()
      REMOTE_HOST.sendDownloadActionResult({ jobId: req.jobId, result: { ok: true } })
    } catch (err) {
      REMOTE_HOST.sendDownloadActionResult({ jobId: req.jobId, result: { ok: false, statusCode: 500, error: String(err?.message || err) } })
    }
  })
  ELECTRON.onTrayAction?.(async (action) => {
    const list = stagingTorrents.value || []
    if (action === 'pauseAllDownloads') {
      for (const t of list) {
        if (t?.infoHash && !t.paused) pauseTorrent(t.infoHash).catch(() => {})
      }
    } else if (action === 'resumeAllDownloads') {
      for (const t of list) {
        if (t?.infoHash && t.paused) resumeTorrent(t.infoHash)
      }
    }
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
      removeDiskPaths([info.path])
      handleDeletedPathsForShelvedTorrents([info.path])
      scheduleSync()
    }
  })

  libraryDiskMap.subscribe(() => scheduleSync())
  libraryAudioMap.subscribe(() => scheduleSync())
  stagingTorrents.subscribe((list) => {
    scheduleSync()
    const items = Array.isArray(list) ? list : []
    const pausedDownloads = items.filter((t) => t?.paused).length
    ELECTRON.updateTrayStatus?.({ activeDownloads: items.length, pausedDownloads })
  })
  onAnimeProgressSaved((entry) => scheduleProgressSync(entry))

  let lastScreenshotFolder = null
  const syncScreenshotFolder = (folder) => {
    const clean = typeof folder === 'string' ? folder.trim() : ''
    if (clean === lastScreenshotFolder) return
    lastScreenshotFolder = clean
    REMOTE_HOST.setScreenshotFolder?.(clean).catch(() => {})
  }
  syncScreenshotFolder(settings.value?.screenshotFolder)

  let profilePushTimer = null
  const scheduleHostProfilePush = () => {
    if (!remoteHostStatus.value?.running) return
    if (profilePushTimer) clearTimeout(profilePushTimer)
    profilePushTimer = setTimeout(() => {
      profilePushTimer = null
      if (!remoteHostStatus.value?.running) return
      if (settings.value?.remoteServer?.syncProfile === false) return
      REMOTE_HOST.syncProfile(buildLocalSyncedProfile()).catch(() => {})
    }, 1000)
    profilePushTimer.unref?.()
  }
  let lastHostSettingsFp = syncedSettingsFingerprint(settings.value)
  let lastHostSyncSettingsOptIn = settings.value?.remoteServer?.syncSettings === true
  settings.subscribe((val) => {
    syncScreenshotFolder(val?.screenshotFolder)
    const optIn = val?.remoteServer?.syncSettings === true
    const fp = syncedSettingsFingerprint(val)
    if (optIn && !lastHostSyncSettingsOptIn) {
      lastHostSyncSettingsOptIn = true
      lastHostSettingsFp = fp
      if (!isApplyingRemoteProfile()) scheduleHostProfilePush()
      return
    }
    lastHostSyncSettingsOptIn = optIn
    if (!optIn) {
      lastHostSettingsFp = ''
      return
    }
    if (fp !== lastHostSettingsFp) {
      lastHostSettingsFp = fp
      if (!isApplyingRemoteProfile()) scheduleHostProfilePush()
    }
  })
  localList.onChange?.(({ source }) => {
    if (source === 'local') scheduleHostProfilePush()
  })
  calendarSyncBridge.onChange?.(({ source }) => {
    if (source === 'local') scheduleHostProfilePush()
  })
  onLocalNotesChange?.(({ source }) => {
    if (source === 'local') scheduleHostProfilePush()
  })
  onAnimeProgressReset(() => scheduleHostProfilePush())
  const pushHostAccounts = () => {
    if (!remoteHostStatus.value?.running) return
    REMOTE_HOST.syncAccounts(buildLocalAccountsSnapshot()).catch(() => {})
  }
  profiles.subscribe(() => pushHostAccounts())
  sync.subscribe(() => pushHostAccounts())

  refreshRemoteHostStatus().then(async (st) => {
    if (st?.running) {
      scheduleSync()
      scheduleProgressSync()
      REMOTE_HOST.syncAccounts(buildLocalAccountsSnapshot()).catch(() => {})
      // Apply any persisted profile snapshot from the host disk BEFORE pushing local state so
      // updates made by paired devices while the PC was offline are never clobbered at startup.
      if (settings.value?.remoteServer?.syncProfile !== false) {
        try {
          const persisted = await REMOTE_HOST.syncProfile(null)
          if (persisted?.updatedAt) applyRemoteSyncedProfile(persisted)
        } catch {}
        REMOTE_HOST.syncProfile(buildLocalSyncedProfile()).catch(() => {})
      }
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
