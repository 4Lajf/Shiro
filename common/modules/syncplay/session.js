/**
 * Renderer-side Syncplay session state + player bridge (chat, readiness, room logs,
 * managed rooms, shared playlists, continuous position tracking, OSD feed, and local playback).
 */
import { writable } from 'simple-store-svelte'
import { SYNCPLAY } from '@/modules/bridgeShiro.js'
import { COMMON, TORRENT } from '@/modules/bridge.js'
import { SUPPORTS } from '@/modules/support.js'
import { page, playPage, files as navFiles, registerPlayerKeepAlive } from '@/modules/navigation.js'
import { settings } from '@/modules/settings.js'
import { add as addTorrent, loadedTorrent, completedTorrents, seedingTorrents } from '@/modules/torrent.js'
import { nowPlaying } from '@/components/MediaHandler.svelte'
import { askConfirm } from '@/modules/confirmDialog.js'
import Helper from '@/modules/providers/helper.js'
import Debug from 'debug'
import { toast } from 'svelte-sonner'
import { plainSyncplayError } from '@/modules/plainWords.js'
import { parseServerAddress, formatServerAddress } from '@/modules/syncplay/presets.js'
import { registerLeave, claimWatchTogether } from '@/modules/watchTogetherKind.js'
import { takePlayTurn } from '@/modules/playTurn.js'
import { createSyncGuard } from '@/modules/syncplay/syncGuard.js'

const debug = Debug('ui:syncplay:session')

/** Shared with PlayerPage for remote playstate commands (`playerupdate`). */
export const syncplayEmitter = new EventTarget()

/** Shared with PlayerPage's SyncplayOverlay for transient OSD toasts (`osd`). */
export const syncplayOsdEmitter = new EventTarget()

/** Target-aware guard preventing slow remote seeks / audio nudges / scrubbing from echoing back. */
export const syncplayGuard = createSyncGuard()

/** One-shot Syncplay invite received from `shiro://syncplay/...` on any page; consumed by SyncplayPage. */
export const pendingSyncplayInvite = writable(null)

/** @type {import('simple-store-svelte').Writable<null | {
 *   connected: boolean,
 *   reconnecting?: boolean,
 *   tls?: boolean,
 *   host: string,
 *   port: number,
 *   room: string,
 *   username: string,
 *   motd: string,
 *   lastError: string,
 *   rttMs?: number,
 *   isReady?: boolean | null,
 *   serverVersion?: string,
 *   serverFeatures?: Record<string, any>,
 *   users: Record<string, any>,
 *   playstate: { paused: boolean, position: number, setBy?: string | null },
 *   file: { duration: number, name: string, size: number } | null,
 *   playlist?: string[],
 *   playlistIndex?: number | null,
 *   logs?: Array<{ id: number, ts: number, kind: string, username?: string, text: string }>
 * }>} */
export const syncplayState = writable(null)

/** Dedicated lightweight clock store updated on 1s position ticks so room/player UI never re-runs Library matching every second. */
export const syncplayClock = writable({ position: 0, paused: true })

let unsubEvent = null
let lastPositionTickAt = 0
let lastSeenLogId = 0
let localOsdSeq = -1
let lastConnectOpts = null
let syncplayPipActive = false
let awayDisconnectTimer = null
/** The room was empty and takes its place from the video open here, whose player has not said yet that it plays. */
let isRoomWaitingForPlayer = false
const AWAY_TOAST_ID = 'syncplay-away-disconnect'
const AWAY_DISCONNECT_MS = 10_000

registerPlayerKeepAlive(() => !!(syncplayState.value?.connected || syncplayState.value?.reconnecting))

function clearAwayDisconnect () {
  if (awayDisconnectTimer) {
    clearTimeout(awayDisconnectTimer)
    awayDisconnectTimer = null
  }
  toast.dismiss(AWAY_TOAST_ID)
}

function showDisconnectedWithRejoin (roomName) {
  const label = roomName ? `Disconnected from Syncplay (${roomName})` : 'Disconnected from Syncplay'
  if (lastConnectOpts) {
    toast.warning(label, {
      duration: 8_000,
      action: { label: 'Rejoin', onClick: () => { rejoinLastSyncplay() } }
    })
  } else {
    toast.warning(label, { duration: 5_000 })
  }
}

const hasOpenVideo = () => Array.isArray(navFiles.value) && navFiles.value.length > 0

/** Whether the room's player is up: its page, picture-in-picture, or a video open in the small player beside any other page. */
export function isViewingSyncplayPlayer () {
  return page.value === page.PLAYER || syncplayPipActive || hasOpenVideo()
}

/** Whether the viewer is still watching: on a page that belongs to the room, or the video plays on in the small player, unless that is switched off. */
function isStillWatching (currentPage = page.value) {
  return currentPage === page.PLAYER || currentPage === page.WATCH_TOGETHER || syncplayPipActive ||
    (hasOpenVideo() && !playPage.value && syncplayState.value?.playstate?.paused === false)
}

/** Called by PlayerPage when Picture-in-Picture activates/deactivates. */
export function setSyncplayPipActive (active) {
  syncplayPipActive = !!active
  evaluateSyncplayPagePresence(page.value)
}

/** Called when the user explicitly unloads/exits playback while connected to Syncplay. */
export async function onSyncplayPlayerUnload () {
  const cur = syncplayState.value
  if (!cur?.connected && !cur?.reconnecting) return
  const roomName = cur.room
  clearAwayDisconnect()
  await disconnectSyncplay()
  showDisconnectedWithRejoin(roomName)
}

/** Reconnect to the last Syncplay room and open the player. */
export async function rejoinLastSyncplay () {
  if (!lastConnectOpts) return { ok: false, error: 'No previous Syncplay room' }
  const res = await connectSyncplay(lastConnectOpts)
  if (res?.ok) {
    page.navigateTo(page.PLAYER)
    toast.success(`Rejoined ${lastConnectOpts.room}`)
  } else if (res?.error) {
    toast.error(plainSyncplayError(res.error) || 'Could not reconnect to Syncplay.')
  }
  return res
}

function evaluateSyncplayPagePresence (currentPage) {
  const cur = syncplayState.value
  if (!cur?.connected && !cur?.reconnecting) {
    clearAwayDisconnect()
    return
  }
  if (isStillWatching(currentPage)) {
    clearAwayDisconnect()
    return
  }

  // Leaving the player tab: immediately clear Ready so peers are never held up by an away user.
  if (cur.connected && cur.isReady === true) {
    setSyncplayReady(false).catch(() => {})
  }

  const hasLoadedVideo = hasOpenVideo() || !!cur.file?.name
  const roomName = cur.room || ''

  // No video loaded yet (e.g. left the empty Syncplay drop screen): disconnect immediately.
  if (!hasLoadedVideo) {
    clearAwayDisconnect()
    disconnectSyncplay().then(() => showDisconnectedWithRejoin(roomName))
    return
  }

  // Video is loaded: allow a short grace period to return before disconnecting cleanly so the room stays in sync.
  if (awayDisconnectTimer) return
  toast.warning(`Left Syncplay room "${roomName}"`, {
    id: AWAY_TOAST_ID,
    description: 'Disconnecting in 10s so your room stays in sync.',
    duration: AWAY_DISCONNECT_MS + 1000,
    class: 'toast-stacked',
    action: {
      label: 'Back to player',
      onClick: () => {
        clearAwayDisconnect()
        page.navigateTo(page.PLAYER)
      }
    },
    cancel: {
      label: 'Leave now',
      onClick: () => {
        clearAwayDisconnect()
        disconnectSyncplay().then(() => showDisconnectedWithRejoin(roomName))
      }
    }
  })
  awayDisconnectTimer = setTimeout(() => {
    awayDisconnectTimer = null
    toast.dismiss(AWAY_TOAST_ID)
    const active = syncplayState.value
    if ((active?.connected || active?.reconnecting) && !isStillWatching()) {
      const name = active.room || roomName
      disconnectSyncplay().then(() => showDisconnectedWithRejoin(name))
    }
  }, AWAY_DISCONNECT_MS)
  awayDisconnectTimer?.unref?.()
}

let lastTrackedPage = page.value
page.subscribe((nextPage) => {
  if (nextPage === lastTrackedPage) return
  lastTrackedPage = nextPage
  evaluateSyncplayPagePresence(nextPage)
})
// The small player was put away or is back.
playPage.subscribe(() => evaluateSyncplayPagePresence(page.value))

// The video was paused for this viewer alone while it was nowhere on the screen, and the room went on: it takes the room's place again.
syncplayEmitter.addEventListener('comeback', async () => {
  const { playstate } = await SYNCPLAY.getState().catch(() => null) || {}
  if (!playstate || !syncplayState.value) return
  syncplayEmitter.dispatchEvent(new CustomEvent('playerupdate', { detail: { time: playstate.position, paused: playstate.paused, doSeek: true, sentAt: Date.now() } }))
})

// Register Syncplay deep-link invite handler once at module scope so invites work from any route without listener leaks.
if (typeof COMMON.onLobbyInvite === 'function') {
  COMMON.onLobbyInvite(async (payload, fromApp) => {
    if (!payload || typeof payload !== 'object' || !payload.syncplay) return
    if (SUPPORTS.isAndroid) {
      toast.error('Syncplay is only available on PC.')
      return
    }
    const enabled = settings.value.syncplay || COMMON.getPlatformInfo().development
    if (!enabled) return
    const parsed = parseInviteQuery(payload.query)
    if (fromApp !== true && parsed.room) {
      const serverLabel = parsed.host ? ` on ${parsed.host}` : ''
      const confirmed = await askConfirm({
        title: 'Join Syncplay room?',
        message: `A link outside Shiro asked to join room "${parsed.room}"${serverLabel}.`,
        confirmLabel: 'Join',
        cancelLabel: "Don't join"
      })
      if (!confirmed) return
    }
    pendingSyncplayInvite.set(parsed)
    page.navigateTo(page.WATCH_TOGETHER)
  })
}

/**
 * Current torrent is fully downloaded / seeding complete.
 */
export function isLoadedTorrentComplete () {
  const t = loadedTorrent.value
  if (!t?.infoHash) return false
  if (t.done === true || Number(t.progress) >= 1) return true
  const hash = t.infoHash
  if ((completedTorrents.value || []).some((x) => x.infoHash === hash)) return true
  const seeding = (seedingTorrents.value || []).find((x) => x.infoHash === hash)
  if (seeding && (seeding.done === true || Number(seeding.progress) >= 1)) return true
  return false
}

/**
 * Emit a quiet local-only OSD line in the player (e.g. "Synced to room (paused at 0:00)").
 * @param {string} text
 * @param {'sync' | 'system' | 'ready' | 'file'} [kind]
 */
export function pushSyncplayOsd (text, kind = 'sync') {
  if (!text) return
  syncplayOsdEmitter.dispatchEvent(new CustomEvent('osd', {
    detail: { id: localOsdSeq--, ts: Date.now(), kind, text }
  }))
}

export function defaultUsername () {
  const user = Helper.getUser?.() || null
  return (
    settings.value.syncplayUsername ||
    user?.name ||
    user?.userPreferred ||
    'Shiro'
  )
}

export function buildInviteLink ({ host, port, room }) {
  const q = new URLSearchParams()
  q.set('host', formatServerAddress(host, port || 8997))
  if (room) q.set('room', room)
  return `shiro://syncplay/${q.toString()}`
}

/**
 * @param {string} query
 */
export function parseInviteQuery (query) {
  const raw = String(query || '').replace(/^\?/, '')
  const params = new URLSearchParams(raw)
  let host = params.get('host') || ''
  let port = Number(params.get('port')) || 8997
  const room = params.get('room') || ''
  const username = params.get('username') || ''
  if (host && !params.get('port')) {
    const parsed = parseServerAddress(host)
    if (parsed) {
      host = parsed.host
      port = parsed.port
    }
  }
  return { host, port, room, username }
}

function emitNewOsdLogs (state) {
  const logs = state?.logs
  if (!Array.isArray(logs) || !logs.length) return
  if (lastSeenLogId === 0) {
    lastSeenLogId = logs[logs.length - 1]?.id || 0
    return
  }
  for (const entry of logs) {
    if (!entry || entry.id <= lastSeenLogId) continue
    lastSeenLogId = entry.id
    if (entry.kind === 'motd' || entry.noOsd) continue
    syncplayOsdEmitter.dispatchEvent(new CustomEvent('osd', { detail: entry }))
  }
}

/** An empty room has no place of its own: the video open here keeps its own, and the room is told it. */
async function tellEmptyRoom () {
  isRoomWaitingForPlayer = true
  const { localPlaybackSnapshot } = await import('@/modules/remoteServer/tvCast.js').catch(() => ({}))
  const time = Number(localPlaybackSnapshot?.value?.getCurrentTime?.()) || 0
  if (isRoomWaitingForPlayer && time > 1) forceReportPlaystate({ time, paused: true })
}

function ensureListener () {
  if (unsubEvent || typeof SYNCPLAY.onEvent !== 'function') return
  unsubEvent = SYNCPLAY.onEvent((data) => {
    const event = data?.event
    const payload = data?.payload
    if (event === 'disconnected') {
      const wasActive = !!syncplayState.value
      clearAwayDisconnect()
      syncplayState.value = null
      syncplayClock.set({ position: 0, paused: true })
      lastSeenLogId = 0
      syncplayGuard.reset()
      if (wasActive && payload && payload.intentional === false) {
        const reason = payload.error ? plainSyncplayError(payload.error) : ''
        toast.error(reason ? `Lost the Syncplay room. ${reason}` : 'Lost the Syncplay room.')
      }
      return
    }
    if (event === 'position' && payload && syncplayState.value) {
      const pos = Number(payload.position) || 0
      const nextPaused = typeof payload.paused === 'boolean' ? payload.paused : (syncplayState.value.playstate?.paused ?? true)
      syncplayClock.set({ position: pos, paused: nextPaused })
      // Keep syncplayState.value.playstate fresh in-place without churning subscribers on 1s ticks unless paused flipped.
      const prevPaused = syncplayState.value.playstate?.paused
      if (syncplayState.value.playstate) {
        syncplayState.value.playstate.position = pos
        syncplayState.value.playstate.paused = nextPaused
      }
      if (prevPaused !== nextPaused) {
        syncplayState.update((cur) => cur ? ({ ...cur, playstate: { ...(cur.playstate || {}), position: pos, paused: nextPaused } }) : cur)
      }
      return
    }
    if (event === 'remotePlaystate' && payload) {
      isRoomWaitingForPlayer = false
      if (payload.isEmptyRoom && Array.isArray(navFiles.value) && navFiles.value.length > 0) {
        tellEmptyRoom()
        return
      }
      syncplayClock.set({ position: Number(payload.position) || 0, paused: !!payload.paused })
      syncplayEmitter.dispatchEvent(new CustomEvent('playerupdate', {
        detail: {
          time: payload.position,
          paused: payload.paused,
          doSeek: !!payload.doSeek,
          driftOnly: !!payload.driftOnly,
          setBy: payload.setBy,
          sentAt: payload.sentAt
        }
      }))
      return
    }
    if (event === 'syncHeartbeat' && payload) {
      syncplayEmitter.dispatchEvent(new CustomEvent('syncheartbeat', {
        detail: {
          time: payload.position,
          paused: !!payload.paused,
          setBy: payload.setBy,
          sentAt: payload.sentAt,
          rttMs: payload.rttMs
        }
      }))
      return
    }
    if (event === 'playlistIndex' && payload) {
      syncplayEmitter.dispatchEvent(new CustomEvent('playlistindex', { detail: payload }))
      return
    }
    if (event === 'chat' && payload?.state) {
      syncplayState.value = payload.state
      syncplayClock.set({
        position: Number(payload.state?.playstate?.position) || 0,
        paused: payload.state?.playstate?.paused ?? true
      })
      emitNewOsdLogs(payload.state)
      return
    }
    if (payload && typeof payload === 'object' && 'connected' in payload) {
      if (payload.connected || payload.reconnecting) {
        syncplayState.value = payload
        syncplayClock.set({
          position: Number(payload?.playstate?.position) || 0,
          paused: payload?.playstate?.paused ?? true
        })
        emitNewOsdLogs(payload)
      }
    }
  })
}

/**
 * Hydrate renderer store from the main process (e.g. after HMR or window reload while connected).
 */
export async function refreshSyncplayState () {
  ensureListener()
  try {
    const snap = await SYNCPLAY.getState()
    if (snap?.connected || snap?.reconnecting) {
      syncplayState.value = snap
      syncplayClock.set({ position: Number(snap?.playstate?.position) || 0, paused: snap?.playstate?.paused ?? true })
      const logs = snap.logs || []
      lastSeenLogId = logs[logs.length - 1]?.id || 0
    }
    return snap
  } catch (e) {
    debug('getState failed', e)
    return null
  }
}

/**
 * @param {{ host: string, port?: number, room: string, username?: string, password?: string }} opts
 */
export async function connectSyncplay (opts) {
  ensureListener()
  clearAwayDisconnect()
  lastSeenLogId = 0
  syncplayGuard.reset()
  const resolvedOpts = {
    host: opts.host,
    port: opts.port || 8997,
    room: opts.room,
    username: opts.username || defaultUsername(),
    password: opts.password || '',
    allowCleartext: Boolean(opts.allowCleartext)
  }
  const res = await SYNCPLAY.connect(resolvedOpts)
  if (res?.ok) {
    lastConnectOpts = resolvedOpts
    // Connected: now leave the online lobby, if in one (only after success: a failed connect keeps the lobby).
    await claimWatchTogether('syncplay')
    const snap = await SYNCPLAY.getState()
    syncplayState.value = snap
    syncplayClock.set({ position: Number(snap?.playstate?.position) || 0, paused: snap?.playstate?.paused ?? true })
    const logs = snap?.logs || []
    lastSeenLogId = logs[logs.length - 1]?.id || 0
    settings.update((s) => ({
      ...s,
      syncplayServer: `${opts.host}:${opts.port || 8997}`,
      syncplayRoom: opts.room,
      syncplayUsername: opts.username || defaultUsername()
    }))
  }
  return res
}

export async function disconnectSyncplay () {
  clearAwayDisconnect()
  await SYNCPLAY.disconnect()
  syncplayState.value = null
  syncplayClock.set({ position: 0, paused: true })
  lastSeenLogId = 0
  syncplayGuard.reset()
}

registerLeave('syncplay', async () => {
  if (!syncplayState.value?.connected && !syncplayState.value?.reconnecting) return false
  await disconnectSyncplay()
  return true
})

/**
 * Open an authorized local video file (Library folder or native file picker) inside Shiro's built-in player.
 * Never clears `mediaFiles` after IPC return (the worker replaces `files` atomically via MessagePort), so
 * a fast worker reply can never be wiped out into a blank screen, and Ready stays intact when switching episodes.
 * @param {string} filePath
 * @param {{ navigate?: boolean, media?: any, episode?: number | null, noPicker?: boolean }} [opts]
 */
export async function openLocalVideoInShiro (filePath, { navigate = true, media = null, episode = null, noPicker = false } = {}) {
  if (!filePath) return { ok: false, error: 'No video file selected' }
  takePlayTurn()
  try {
    await TORRENT.whenPortReady?.(5000)
  } catch {
    // Background worker still replays via activeLocalFile in background.js.
  }

  // Seed nowPlaying BEFORE asking main to open the file so a fast worker 'files' reply
  // never inherits a previous show's metadata on bare-named files (e.g. `04.mkv`).
  const prevNowPlaying = nowPlaying.value
  nowPlaying.set({
    localFile: true,
    libraryPath: filePath, // as the Library lists it: the player gets the file's real place, which differs behind a link
    ...(media ? { media } : {}),
    ...(episode != null ? { episode } : {})
  })

  let res = await COMMON.openLocalVideo(filePath)
  if (!res?.ok && res?.code === 'not-allowed' && !noPicker) {
    const picked = await COMMON.pickVideoFile('Confirm video file to open', filePath)
    if (!picked || picked.cancelled || !picked.path) {
      nowPlaying.set(prevNowPlaying)
      return { ok: false, cancelled: true, error: '' }
    }
    nowPlaying.set({ ...nowPlaying.value, libraryPath: picked.path })
    res = await COMMON.openLocalVideo(picked.path)
  }
  if (!res?.ok) {
    nowPlaying.set(prevNowPlaying)
    return { ok: false, code: res?.code, error: res?.error || 'Could not open video file' }
  }

  if (navigate) page.navigateTo(page.PLAYER)
  return res
}

/**
 * Open the native OS video picker and play the selected video inside Shiro's built-in player.
 * @param {{ navigate?: boolean, defaultPath?: string }} [opts]
 */
export async function pickLocalVideoInShiro ({ navigate = true, defaultPath } = {}) {
  const picked = await COMMON.pickVideoFile('Choose a video file for Syncplay', defaultPath)
  if (!picked || picked.cancelled || !picked.path) {
    return { ok: false, cancelled: true, error: picked?.error || '' }
  }
  return openLocalVideoInShiro(picked.path, { navigate })
}

/**
 * Open a user-dropped video `File` directly inside Shiro's built-in player (trusted OS drop via preload `webUtils`).
 * @param {File} file
 * @param {{ navigate?: boolean }} [opts]
 */
export async function openDroppedVideoInShiro (file, { navigate = true } = {}) {
  if (!file) return { ok: false, error: 'No video file dropped' }
  takePlayTurn()
  try {
    await TORRENT.whenPortReady?.(5000)
  } catch {
    // Background worker still replays via activeLocalFile in background.js.
  }

  const prevNowPlaying = nowPlaying.value
  nowPlaying.set({ localFile: true })

  const res = await COMMON.openDroppedVideo(file)
  if (!res?.ok) {
    nowPlaying.set(prevNowPlaying)
    return { ok: false, code: res?.code, error: res?.error || 'Could not open dropped video file' }
  }

  if (navigate) page.navigateTo(page.PLAYER)
  return res
}

/**
 * Play a local episode candidate (from `collectLocalEpisodes`) directly inside Shiro's player.
 * @param {{ source: 'disk' | 'torrent', path?: string, infoHash?: string, fileHash?: string, media?: any, episode?: number | null }} candidate
 * @param {{ navigate?: boolean, noPicker?: boolean }} [opts]
 */
export async function playEpisodeInShiro (candidate, { navigate = true, noPicker = false } = {}) {
  if (!candidate) return { ok: false, error: 'No episode selected' }
  if (candidate.source === 'disk' && candidate.path) {
    return openLocalVideoInShiro(candidate.path, {
      navigate,
      media: candidate.media || null,
      episode: candidate.episode ?? null,
      noPicker
    })
  }
  if (candidate.source === 'torrent' && candidate.infoHash) {
    const prevNowPlaying = nowPlaying.value
    if (!candidate.media) {
      // Clear previous show metadata so torrent.js never carries an unrelated Show A into Show B (even on batch episodes).
      nowPlaying.set({ torrent: true })
    }
    const ours = nowPlaying.value
    const search = {
      ...(candidate.media ? { media: candidate.media } : {}),
      ...(candidate.episode != null ? { episode: candidate.episode } : {}),
      ...(candidate.fileHash ? { fileHash: candidate.fileHash } : {}),
      clearFiles: false,
      navigate
    }
    if (await addTorrent(candidate.infoHash, search, candidate.infoHash) === false) {
      // The viewer said no to a question on the way: what played goes on, as the show it is.
      if (nowPlaying.value === ours) nowPlaying.set(prevNowPlaying)
      return { ok: false, cancelled: true, error: '' }
    }
    return { ok: true }
  }
  return { ok: false, error: 'Unsupported episode source' }
}

/**
 * Local player explicit play/pause/seek -> Syncplay (suppressed when matching a remote apply, scrub, or internal audio seek).
 * Also forwards play/pause while reconnecting so the client re-asserts it once reconnected.
 * @param {{ type?: string, time: number, paused: boolean, doSeek?: boolean, skipGuard?: boolean }} detail
 * @returns {boolean} true if actually reported to Syncplay (false if suppressed or inactive)
 */
export function reportLocalPlayer (detail) {
  if (!syncplayState.value?.connected && !syncplayState.value?.reconnecting) return false
  if (!isViewingSyncplayPlayer()) return false
  isRoomWaitingForPlayer = false
  const type = detail.type || (detail.doSeek ? 'seeked' : (detail.paused ? 'pause' : 'play'))
  if (!detail.skipGuard && syncplayGuard.shouldSuppress({ type, time: detail.time, paused: detail.paused })) return false
  const exactPos = Math.round(Math.max(0, Number(detail.time) || 0) * 1000) / 1000
  SYNCPLAY.setPlaystate({
    paused: !!detail.paused,
    position: exactPos,
    doSeek: !!detail.doSeek
  })
  return true
}

/**
 * Unconditionally send a playstate change to Syncplay (e.g. explicit 0:00 reset when switching to a new episode),
 * bypassing `syncplayGuard` so fast local loads are never dropped by `handleCurrent`'s suppression window.
 * @param {{ time: number, paused: boolean, doSeek?: boolean }} detail
 */
export function forceReportPlaystate (detail) {
  if (!syncplayState.value?.connected && !syncplayState.value?.reconnecting) return
  const exactPos = Math.round(Math.max(0, Number(detail.time) || 0) * 1000) / 1000
  SYNCPLAY.setPlaystate({
    paused: !!detail.paused,
    position: exactPos,
    doSeek: !!detail.doSeek
  })
}

/**
 * Continuous playback position heartbeat (throttled ~250ms) so Syncplay pings carry the true live position.
 * @param {{ time: number, paused: boolean, rate?: number }} detail
 */
export function reportPlayerPosition (detail) {
  if (!syncplayState.value?.connected) return
  if (!isViewingSyncplayPlayer()) return
  if (isRoomWaitingForPlayer && !detail.paused) {
    isRoomWaitingForPlayer = false
    forceReportPlaystate(detail)
  }
  if (detail.paused && syncplayState.value.playstate?.paused === false) return // paused for this viewer alone: the room goes on
  const now = Date.now()
  if (now - lastPositionTickAt < 250) return
  lastPositionTickAt = now
  const exactPos = Math.round(Math.max(0, Number(detail.time) || 0) * 1000) / 1000
  const rate = Number(detail.rate)
  SYNCPLAY.updatePosition({
    position: exactPos,
    ...(Number.isFinite(rate) && rate > 0 ? { rate } : {})
  })
}

/**
 * Announce current file to the room when completed or played from a local file.
 * @param {{ name: string, duration: number, size: number }} file
 * @param {{ allowLocal?: boolean }} [opts]
 */
export function reportFile (file, { allowLocal = false } = {}) {
  if (!syncplayState.value?.connected && !syncplayState.value?.reconnecting) return
  if (!allowLocal && !isLoadedTorrentComplete()) {
    debug('skip setFile: torrent incomplete')
    return
  }
  SYNCPLAY.setFile(file)
}

/** Clear local file status when the player unloads (also during reconnects so no ghost file re-announces). */
export function clearSyncplayFile () {
  if (!syncplayState.value?.connected && !syncplayState.value?.reconnecting) return
  SYNCPLAY.setFile(null)
}

/** @param {string} message */
export async function sendSyncplayChat (message) {
  if (!syncplayState.value?.connected) return { ok: false, error: 'Not connected' }
  return SYNCPLAY.sendChat(message)
}

/** @param {boolean} isReady */
export async function setSyncplayReady (isReady) {
  if (!syncplayState.value?.connected) return { ok: false, error: 'Not connected' }
  return SYNCPLAY.setReady(!!isReady, true)
}

/** @param {string} room */
export async function changeSyncplayRoom (room) {
  if (!syncplayState.value?.connected) return { ok: false, error: 'Not connected' }
  const res = await SYNCPLAY.changeRoom(room)
  if (res?.ok) {
    if (lastConnectOpts) lastConnectOpts = { ...lastConnectOpts, room: String(room || '').trim() }
    settings.update((s) => ({ ...s, syncplayRoom: String(room || '').trim() }))
  }
  return res
}

/** @param {string} password @param {string} [room] */
export async function authenticateSyncplayController (password, room = '') {
  if (!syncplayState.value?.connected) return { ok: false, error: 'Not connected' }
  const res = await SYNCPLAY.authenticateController(password, room)
  return /TLS/.test(res?.error || '') ? { ...res, error: 'This server is not encrypted, so your password was not sent.' } : res
}

/** @param {string[]} files */
export async function setSyncplayPlaylist (files) {
  if (!syncplayState.value?.connected) return { ok: false, error: 'Not connected' }
  return SYNCPLAY.setPlaylist(files)
}

/** @param {number} index */
export async function setSyncplayPlaylistIndex (index) {
  if (!syncplayState.value?.connected) return { ok: false, error: 'Not connected' }
  return SYNCPLAY.setPlaylistIndex(index)
}
