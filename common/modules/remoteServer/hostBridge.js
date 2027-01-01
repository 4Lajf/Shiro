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
import { libraryDiskMap, loadDiskMap, removeDiskPaths } from '@/modules/library/diskMap.js'
import { libraryAudioMap, loadAudioMap } from '@/modules/library/sidecarAudio.js'
import { stagingTorrents, loadedTorrent, stage, stagedTargetMemory, pause as pauseTorrent, resume as resumeTorrent, untrack as untrackTorrent } from '@/modules/torrent.js'
import { files as activePlayerFiles } from '@/modules/navigation.js'
import { getId } from '@/modules/anime/animehash.js'
import { cache, mediaCache } from '@/modules/cache.js'
import { getAllAnimeProgress, mergeRemoteAnimeProgress, onAnimeProgressSaved, onAnimeProgressReset } from '@/modules/anime/animeprogress.js'
import { localList } from '@/modules/localList/index.js'
import { calendarSyncBridge } from '@/modules/seasonal/watchCalendarStore.js'
import { onLocalNotesChange } from '@/modules/animeNotes.js'
import { handleDeletedPathsForShelvedTorrents } from '@/modules/storageCleanup.js'
import { markedWrong } from '@/modules/library/wrongEpisode.js'
import { OWN_HOST, buildLocalSyncedProfile, applyRemoteSyncedProfile, isApplyingRemoteProfile, syncedSettingsFingerprint, markLocalSyncedSettingsBaseline, sharesWatchProgress, takeRemoteHandoff } from './client.js'
import { extractMagnetInfoHashHex } from './protocol.js'
import { signInNews } from './signInNews.js'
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
    if (!remoteHostStatus.value?.running || !sharesWatchProgress()) return // all of it is sent when the switch is on again
    REMOTE_HOST.syncProgress([singleEntry]).catch(() => {})
    return
  }
  if (progressSyncTimer) clearTimeout(progressSyncTimer)
  progressSyncTimer = setTimeout(() => {
    progressSyncTimer = null
    if (!remoteHostStatus.value?.running && sharesWatchProgress()) return // off: only that nothing is shared is noted there
    REMOTE_HOST.syncProgress(sharesWatchProgress() ? getAllAnimeProgress() : null).catch(() => {}) // null: the server keeps and gives out none
  }, 800)
  progressSyncTimer.unref?.()
}

function base64ToUint8Array (b64) {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** The lists the server has taken: they are replaced when they change, so the same ones need not be sent again. */
let takenFiles = null
let takenAudio = null

function buildLibrary () {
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
      mtime: Number(entry.mtime) || 0,
      ...(entry.unsure ? { unsure: true } : {}) // which show it is, is a guess: not deleted on a device's request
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
  return { episodes, audioTracks }
}

function buildDownloads () {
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
      canPause: !(t.torbox || t.relay),
      ...(t.noSpace ? { noSpace: true } : {}),
      anilistId,
      episode
    })
  }
  const protectedPaths = []
  for (const t of [...(stagingTorrents.value || []), loadedTorrent.value].filter(Boolean)) {
    for (const p of t.activePaths || []) {
      if (typeof p === 'string' && p) protectedPaths.push(p)
    }
    for (const f of t.files || []) {
      if (typeof f?.path === 'string' && f.path) protectedPaths.push(f.path)
    }
  }
  for (const pf of activePlayerFiles.value || []) {
    if (typeof pf?.localPath === 'string' && pf.localPath) protectedPaths.push(pf.localPath)
    if (typeof pf?.path === 'string' && pf.path) protectedPaths.push(pf.path)
  }
  return { activeDownloads, protectedPaths }
}

/** What the server serves. A download reports every few seconds: with 10,000 files the whole library each time held the app up. */
async function sendLibrary () {
  if (!remoteHostStatus.value?.running) return
  const files = libraryDiskMap.value
  const audio = libraryAudioMap.value
  const isSame = !!files && files === takenFiles && audio === takenAudio
  const taken = await REMOTE_HOST.syncLibrary({ ...(isSame ? { sameLibrary: true } : buildLibrary()), ...buildDownloads() })
  if (isSame && taken === false) { // it has started again, or other folders are allowed
    takenFiles = takenAudio = null
    return sendLibrary()
  }
  takenFiles = taken === false ? null : files
  takenAudio = audio
}

let syncFirstQueuedAt = 0
function scheduleSync () {
  if (!REMOTE_HOST.supported || !remoteHostStatus.value?.running) return // all of it is sent when it is switched on (syncHostOnRunning)
  const now = Date.now()
  if (!syncFirstQueuedAt) syncFirstQueuedAt = now
  const elapsed = now - syncFirstQueuedAt
  // Cap debounce starvation at 2.5s so rapid Relay/TorBox progress updates (~350-500ms)
  // still flush live download progress and newly finished episodes to paired devices.
  const delay = Math.max(100, Math.min(1200, 2500 - elapsed))
  if (syncTimer) clearTimeout(syncTimer)
  syncTimer = setTimeout(() => {
    syncTimer = null
    syncFirstQueuedAt = 0
    sendLibrary().catch(() => {})
  }, delay)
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
        : (payload.magnet || (rawHash ? `magnet:?xt=urn:btih:${rawHash}` : '') || payload.torrentUrl || '')
      // Verify torrent payload parses or has a valid magnet/40-hex hash before binding it to a target episode.
      const isValidDirectSource = (torrentID instanceof Uint8Array && torrentID.byteLength > 16)
        || (typeof torrentID === 'string' && /^magnet:\?(?:[^#]*&)?xt=urn:btih:[a-z0-9]{32,40}/i.test(torrentID))
      if (!isValidDirectSource) {
        REMOTE_HOST.sendDownloadResult({
          jobId,
          result: { ok: false, statusCode: 422, error: 'Unverifiable torrent payload' }
        })
        return
      }
      let derivedHash = rawHash
      if (typeof torrentID === 'string') {
        const magHash = extractMagnetInfoHashHex(torrentID)
        if (rawHash && magHash && magHash !== rawHash) {
          REMOTE_HOST.sendDownloadResult({
            jobId,
            result: { ok: false, statusCode: 422, error: 'Magnet infohash mismatch' }
          })
          return
        }
        if (!derivedHash && magHash) derivedHash = magHash
      }
      const search = media || ep != null ? { ...(media ? { media } : {}), ...(ep != null ? { episode: ep } : {}) } : null
      const stageOpts = {
        unattended: true, // nobody at the PC can answer a question
        askedByViewer: true, // and still a viewer's own wish: it lifts an earlier drop of the episode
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
        stageOpts
      )
      if (stageRes?.waiting === 'download_folder') {
        REMOTE_HOST.sendDownloadResult({
          jobId,
          result: { ok: false, statusCode: 422, error: 'Choose a download folder on your PC in Settings first' }
        })
        return
      }
      if (!stageRes?.queued) {
        REMOTE_HOST.sendDownloadResult({
          jobId,
          result: { ok: false, statusCode: 422, error: 'Download could not be queued on your PC right now' }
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
      const isTaken = Boolean(res?.ok && !res?.picker)
      if (isTaken && !(Number(res?.enqueued) > 0) && Number(res?.matched) > 0) {
        REMOTE_HOST.sendDownloadResult({ jobId, result: { ok: true, status: 'on_disk', message: `${showName}${epText}` } })
      } else if (isTaken && Number(res?.enqueued) > 0) {
        toast.success('Queued from remote device', { description: `${showName}${epText}` })
        REMOTE_HOST.sendDownloadResult({ jobId, result: { ok: true, status: 'queued', message: `${showName}${epText}` } })
        scheduleSync()
      } else {
        const rawCode = res?.picker?.reason || res?.reason || ''
        let plainErr = 'No suitable release found for this episode'
        if (rawCode) {
          try {
            const { reasonLabel } = await import('@/modules/seasonal/grab/reasons.js')
            plainErr = reasonLabel(rawCode) || plainErr
          } catch {}
        }
        REMOTE_HOST.sendDownloadResult({
          jobId,
          result: { ok: false, statusCode: 422, error: plainErr }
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

/** Sends the PC's own state to its server. Only what was in it counts as sent, and only once the server has taken it. */
function pushHostProfile () {
  const localProfile = buildLocalSyncedProfile()
  REMOTE_HOST.syncProfile({ ...localProfile, account: cache.cacheID })
    .then((taken) => {
      if (!(Number(taken?.updatedAt) >= localProfile.updatedAt)) return
      markLocalSyncedSettingsBaseline(localProfile.settings)
      try { calendarSyncBridge.markSynced?.(localProfile.watchCalendar) } catch {}
    })
    .catch(() => {})
}

/** What the server has. It is told whose watch history is shown here: of another account's it must not give the "started over" marks. */
const askHostProfile = () => REMOTE_HOST.syncProfile({ isQuestion: true, account: cache.cacheID })

let hostRunningSynced = false
let hostSyncGen = 0

async function syncHostOnRunning (st, { force = false } = {}) {
  if (!st?.running) {
    takenFiles = takenAudio = null
    hostRunningSynced = false
    hostSyncGen++
    return
  }
  if (hostRunningSynced && !force) return
  hostRunningSynced = true
  const gen = ++hostSyncGen
  scheduleSync()
  scheduleProgressSync()
  REMOTE_HOST.syncAccounts(buildLocalAccountsSnapshot()).catch(() => {})
  // Apply any persisted profile snapshot from the host disk BEFORE pushing local state so
  // updates made by paired devices while the PC was offline are never clobbered at startup.
  if (settings.value?.remoteServer?.syncProfile !== false || settings.value?.remoteServer?.syncSettings === true) {
    try {
      const persisted = await askHostProfile()
      if (gen !== hostSyncGen || !remoteHostStatus.value?.running) return
      if (persisted?.updatedAt) applyRemoteSyncedProfile(persisted, { serverKey: OWN_HOST })
    } catch {}
    if (gen !== hostSyncGen || !remoteHostStatus.value?.running) return
    pushHostProfile()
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
  if (st && typeof st === 'object') {
    remoteHostStatus.set(st)
    await syncHostOnRunning(st, { force: true })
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
  // The first library sent is taken for the whole one, so it must not go out before the Library itself (initLibrary) has read it.
  if (!Object.keys(libraryDiskMap.value || {}).length) loadDiskMap()
  if (!Object.keys(libraryAudioMap.value || {}).length) loadAudioMap()

  REMOTE_HOST.onStatus((st) => {
    if (st && typeof st === 'object') {
      remoteHostStatus.set(st)
      syncHostOnRunning(st).catch(() => {})
    }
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
      const lower = hash.toLowerCase()
      const matching = (stagingTorrents.value || []).find((t) => String(t?.infoHash || '').toLowerCase() === lower)
      if (action === 'pause') {
        if (matching?.torbox || matching?.relay) {
          REMOTE_HOST.sendDownloadActionResult({
            jobId: req.jobId,
            result: { ok: false, statusCode: 409, error: 'Server downloads cannot be paused; cancel them instead.' }
          })
          return
        }
        await pauseTorrent(hash)
      }
      else if (action === 'resume') resumeTorrent(hash)
      else if (action === 'cancel') {
        const isLoaded = String(loadedTorrent.value?.infoHash || '').toLowerCase() === lower
        if (!matching || isLoaded) {
          REMOTE_HOST.sendDownloadActionResult({
            jobId: req.jobId,
            result: { ok: false, statusCode: 409, error: 'Only active queued downloads can be cancelled remotely' }
          })
          return
        }
        // Never wipe already-completed episodes of a multi-episode pack or kept server/TorBox files on PC when cancelling remotely.
        const isFromServer = Boolean(matching.torbox || matching.relay)
        const hasFinishedEpisodes = (Array.isArray(matching.episodes) && matching.episodes.length > 1 && matching.episodes.some((e) => e?.done))
        // With the episode it was started for, known only until it is removed: one started by hand was fetched again by itself.
        const { mediaId, episode } = stagedTargetMemory.recall(hash) || {}
        const target = markedWrong(hash, mediaId, episode) ? null : { anilistId: mediaId, episode }
        import('@/modules/seasonal/grab/client.js')
          .then(({ declineGrabs }) => declineGrabs?.([{ infoHash: hash, reason: 'removed', target }]))
          .catch(() => {})
        // Taken off the list, the unfinished files beside the finished ones would count as episodes: such a download only stops.
        if (hasFinishedEpisodes && !isFromServer) await pauseTorrent(hash)
        else await untrackTorrent(hash, { destroyStore: !isFromServer, onlyOwn: true }) // the phone does not name the files: one that was there before stays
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
        if (t?.infoHash && !t.paused && !t.torbox && !t.relay) pauseTorrent(t.infoHash).catch(() => {})
      }
    } else if (action === 'resumeAllDownloads') {
      for (const t of list) {
        if (t?.infoHash && t.paused && !t.torbox && !t.relay) resumeTorrent(t.infoHash)
      }
    }
  })
  REMOTE_HOST.onProgressUpdate((entries) => {
    if (sharesWatchProgress() && Array.isArray(entries) && entries.length) {
      mergeRemoteAnimeProgress(entries)
    }
  })
  REMOTE_HOST.onProfileUpdate((profile) => {
    if (profile?.renewedSignIn) {
      signInNews.take(profile.renewedSignIn).then(pushHostAccounts).catch(() => {})
    } else if (profile && typeof profile === 'object') {
      const isOwn = profile.account === cache.cacheID // sent while the page changed accounts, it is the other one's
      applyRemoteSyncedProfile(isOwn ? profile : { ...profile, progressResets: null }, { serverKey: OWN_HOST })
    }
  })
  REMOTE_HOST.onEpisodeDeleted((info) => {
    if (info?.path) {
      const diskEntry = libraryDiskMap.value?.[info.path] || null
      const pairs = []
      const mId = Number(diskEntry?.mediaId ?? info.anilistId) || 0
      const ep = diskEntry?.episode != null ? Number(diskEntry.episode) : (info.episode != null ? Number(info.episode) : NaN)
      if (mId > 0 && Number.isFinite(ep) && ep >= 0) {
        const spanLast = diskEntry?.span && Number.isFinite(Number(diskEntry.span.last)) && Number(diskEntry.span.last) >= ep
          ? Number(diskEntry.span.last)
          : ep
        for (let e = ep; e <= spanLast; e++) pairs.push({ anilistId: mId, episode: e, reason: 'deleted' })
      }
      if (pairs.length) {
        import('@/modules/seasonal/grab/client.js')
          .then(({ declineGrabs }) => declineGrabs?.(pairs))
          .catch(() => {})
      }
      removeDiskPaths([info.path])
      handleDeletedPathsForShelvedTorrents([info.path])
      scheduleSync()
    }
  })

  libraryDiskMap.subscribe(() => scheduleSync())
  libraryAudioMap.subscribe(() => scheduleSync())
  loadedTorrent.subscribe(() => scheduleSync())
  activePlayerFiles.subscribe(() => scheduleSync())
  stagingTorrents.subscribe((list) => {
    scheduleSync()
    const items = Array.isArray(list) ? list : []
    const pausedDownloads = items.filter((t) => t?.paused).length
    ELECTRON.updateTrayStatus?.({ activeDownloads: items.length, pausedDownloads })
  })
  onAnimeProgressSaved((entry) => scheduleProgressSync(entry))

  // What a device connected to this PC plays, for "Continue here" on the PC's own Home. Each one is taken once: the status comes
  // again for other reasons after the viewer has continued it.
  let lastHandoffAt = 0
  remoteHostStatus.subscribe((st) => {
    const at = Number(st?.handoff?.updatedAt) || 0
    if (at === lastHandoffAt) return
    lastHandoffAt = at
    takeRemoteHandoff(st?.handoff)
  })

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
      const rs = settings.value?.remoteServer
      if (rs?.syncProfile === false && rs?.syncSettings !== true) return
      pushHostProfile()
    }, 1000)
    profilePushTimer.unref?.()
  }
  let wasSharing = sharesWatchProgress()
  settings.subscribe(() => {
    const isSharing = sharesWatchProgress()
    if (isSharing === wasSharing) return
    wasSharing = isSharing
    if (isSharing && remoteHostStatus.value?.running) syncHostOnRunning(remoteHostStatus.value, { force: true }).catch(() => {})
    else scheduleProgressSync()
  })
  let lastHostSettingsFp = syncedSettingsFingerprint(settings.value)
  let lastHostSyncSettingsOptIn = settings.value?.remoteServer?.syncSettings === true
  settings.subscribe((val) => {
    syncScreenshotFolder(val?.screenshotFolder)
    const optIn = val?.remoteServer?.syncSettings === true
    const fp = syncedSettingsFingerprint(val)
    if (optIn && !lastHostSyncSettingsOptIn) {
      lastHostSyncSettingsOptIn = true
      lastHostSettingsFp = fp
      if (!isApplyingRemoteProfile()) {
        // Mirror client opt-in: pull any already-synced paired preferences from the host snapshot BEFORE
        // pushing PC settings so turning on syncSettings on PC never overwrites paired devices' settings.
        if (remoteHostStatus.value?.running) {
          askHostProfile().then((persisted) => {
            if (persisted?.updatedAt) applyRemoteSyncedProfile(persisted, { forceApplySettings: true, serverKey: OWN_HOST })
            lastHostSettingsFp = syncedSettingsFingerprint(settings.value)
            scheduleHostProfilePush()
          }).catch(() => {
            scheduleHostProfilePush()
          })
        } else {
          scheduleHostProfilePush()
        }
      }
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
    if (source === 'local' && settings.value?.remoteServer?.syncProfile !== false) scheduleHostProfilePush()
  })
  calendarSyncBridge.onChange?.(({ source }) => {
    if (source === 'local' && settings.value?.remoteServer?.syncProfile !== false) scheduleHostProfilePush()
  })
  onLocalNotesChange?.(({ source }) => {
    if (source === 'local' && settings.value?.remoteServer?.syncProfile !== false) scheduleHostProfilePush()
  })
  onAnimeProgressReset(() => {
    if (settings.value?.remoteServer?.syncProfile !== false) scheduleHostProfilePush()
  })
  const pushHostAccounts = () => {
    if (!remoteHostStatus.value?.running) return
    REMOTE_HOST.syncAccounts(buildLocalAccountsSnapshot()).catch(() => {})
  }
  profiles.subscribe(() => pushHostAccounts())
  sync.subscribe(() => pushHostAccounts())
  signInNews.onRenewed(() => pushHostAccounts()) // a used-up one is no good to a TV

  refreshRemoteHostStatus().then((st) => {
    if (st && typeof st === 'object') return syncHostOnRunning(st)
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
