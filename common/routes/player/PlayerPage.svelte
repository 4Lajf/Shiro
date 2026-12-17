<script>
  import { settings } from '@/modules/settings.js'
  import { cache, caches, mediaCache } from '@/modules/cache.js'
  import { page, modal, playPage, registerBackOverlay } from '@/modules/navigation.js'
  import { getAnimeProgress, setAnimeProgress } from '@/modules/anime/animeprogress.js'
  import { playAnime } from '@/modals/torrent/TorrentModal.svelte'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import AnimeResolver from '@/modules/anime/animeresolver.js'
  import { malEpisode } from '@/modules/episodes.js'
  import { durationMap, getMediaMaxEp, getAniMappings } from '@/modules/anime/anime.js'
  import { lastEpisodePlaying } from '@/modules/anime/joinedFile.js'
  import { createEventDispatcher, onDestroy, onMount, tick } from 'svelte'
  import { createPlayerEngine } from '@/modules/player/engine.js'
  import { attachClipboardSubtitles } from '@/modules/player/externalSubtitles.js'
  import { pickPreferredAudioTrack, pickPreferredSubtitleTrack, formatRememberedSubtitleKey, formatRememberedAudioKey } from '@/modules/player/trackMatcher.js'
  import { is51AudioTrack } from '@/modules/player/audioChannels.js'
  import { searchOnlineSubtitles, downloadOnlineSubtitle, resolveExternalIdsFromMappings } from '@/modules/player/subtitleSearch.js'
  import PiP from '@/modules/player/pip.js'
  import HoldSpeed from '@/modules/player/holdspeed.js'
  import Thumbnails from '@/modules/player/thumbnails.js'
  import Chapters from '@/modules/player/chapters.js'
  import Volume from '@/modules/player/volume.js'
  import { createTouchGestureHandler } from '@/modules/player/touchGestures.js'
  import { scrimFade, drawerSlide, modalPop, popoverPop } from '@/modules/motion.js'
  import { remoteServerEnabled, remoteLibraryEpisodes, remoteEpisodesByMedia, syncRemoteProgress, flushRemoteProgressPush, remoteConnectedDevices, buildRemoteEpisodeUrl, publishPlaybackHandoff, tryPlayRemoteEpisode } from '@/modules/remoteServer/client.js'
  import { remoteHostStatus } from '@/modules/remoteServer/hostBridge.js'
  import { onTvCastPlayerCommand, tvRemoteOpen, localPlaybackSnapshot, handoffPlaybackToDevice } from '@/modules/remoteServer/tvCast.js'
  import { cleanupWatchedOfflineEpisode, smartPrefetchNextEpisodes } from '@/modules/remoteServer/offlineCache.js'
  import { updateDiscordRPC, screenshot, trackLabelAt } from '@/modules/player/util.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { toTS, videoRx, subRx, isValidNumber } from '@/modules/util.js'
  import { toast } from 'svelte-sonner'
  import Seekbar from '@/routes/player/components/Seekbar.svelte'
  import Stats, { stats, toggleStats } from '@/routes/player/components/Stats.svelte'
  import TorrentStats from '@/routes/player/components/TorrentStats.svelte'
  import { click } from '@/modules/lib/click.js'
  import NestedDropdown from '@/components/overlays/NestedDropdown.svelte'
  import Spinner from '@/components/Spinner.svelte'
  import Helper from '@/modules/providers/helper.js'

  import { syncplayEmitter as w2gEmitter, syncplayState as state, syncplayGuard, reportLocalPlayer, forceReportPlaystate, reportPlayerPosition, reportFile, clearSyncplayFile, pushSyncplayOsd, setSyncplayReady, setSyncplayPlaylistIndex, playEpisodeInShiru, pickLocalVideoInShiru, openDroppedVideoInShiru, isLoadedTorrentComplete, setSyncplayPipActive, onSyncplayPlayerUnload } from '@/modules/syncplay/session.js'
  import { createSyncGuard, EXPLICIT_REMOTE_SEEK_DELTA_SEC, computeDriftRateNudge } from '@/modules/syncplay/syncGuard.js'
  import { createLocalSyncController } from '@/modules/syncplay/localSyncController.js'
  import { collectLocalEpisodes, findBestLocalMatch, isSameEpisodeFile, decideNextPlaylistStep, decideMetadataSync } from '@/modules/syncplay/episodeMatch.js'
  import { libraryDiskMap } from '@/modules/library/diskMap.js'
  import SyncplayOverlay from '@/routes/player/components/SyncplayOverlay.svelte'
  import OnlineLobbyPanel from '@/routes/player/components/OnlineLobbyPanel.svelte'
  // The online lobby (upstream's Watch Together, back beside Syncplay: owner 2026-11-10 "we can have both").
  import {
    w2gEmitter as lobbyEmitter,
    state as lobbyState,
    directShareStatus,
    invite as inviteLobby,
    shareLocalVideoInLobby,
    shareDroppedVideoInLobby,
    openLocalVideoInLobby,
    openDroppedVideoInLobby,
    openLocalEpisodeInLobby,
    switchToHostCopyInLobby,
    retryDirectShareInLobby
  } from '@/routes/w2g/WatchTogetherPage.svelte'
  import { DIRECT_SHARE_NOTICE_BODY } from '@/modules/w2g/directShare.js'
  import ManagerModal from '@/modals/manager/ManagerModal.svelte'
  import Keybinds, { binds, condition } from 'svelte-keybinds'
  import { registerPlayerKeybinds } from '@/modules/player/keybindRegistry.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { ELECTRON, ANDROID, TORRENT, MPV } from '@/modules/bridge.js'
  import { getShaderPreset, getVisibleShaderPresets, isAdvancedShaderPreset, normalizeShaderPresetId } from '@/modules/player/shaders.js'
  import { unload, loadedTorrent, completedTorrents, seedingTorrents } from '@/modules/torrent.js'
  import { Settings, Gauge, Timer, X, Minus, Captions, CaptionsOff, CircleHelp, Contrast, FastForward, Keyboard, EllipsisVertical, SquareArrowOutUpRight, List, Eye, FilePlus2, ListMusic, ListVideo, Maximize, Minimize, Pause, PictureInPicture, PictureInPicture2, Play, Proportions, RefreshCcw, Rewind, RotateCcw, RotateCw, ScreenShare, SkipBack, SkipForward, Volume1, Volume2, VolumeX, SlidersVertical, SquarePen, Milestone, ClockArrowDown, ClockArrowUp, Info, CheckCircle2, XCircle, FolderOpen, Library, PanelRight, Film, Search, UserPlus, Tv, Moon, Lock, Unlock, Sparkles, Cpu, Send, Star, ListOrdered, Headphones, Sun, Wand2, Copy, Camera, ArrowRight, TriangleAlert } from 'lucide-svelte'
  import Debug from 'debug'
  const debug = Debug('ui:player')

  const emit = createEventDispatcher()

  let syncplayDrawerOpen = false
  let syncplayUnread = 0
  let prevSyncplayActive = false
  let lobbyPanelOpen = false
  let lobbyUnread = 0
  let prevLobbyActive = false
  let playerDragDepth = 0
  let emptyLibraryOpen = false
  let emptyLibraryQuery = ''
  let openingEmptyFile = false
  let metadataLoadedFor = null
  let activeHwdec = 'no'

  function isTvHardwareDecode () {
    if (!SUPPORTS.isTV) return false
    if (engine?.hwdecMode === 'software') return false
    const h = String(activeHwdec || '').toLowerCase()
    return Boolean(h && h !== 'no' && h !== 'none' && h !== 'software')
  }
  let lastAnnouncedFileKey = ''
  let lastSyncplayEpisodeName = ''
  $: syncplayActive = !!$state?.connected || !!$state?.reconnecting
  $: syncplayReady = $state?.isReady === true
  $: lobbyActive = !!$lobbyState
  $: emptyWatchStage = !miniplayer && !current && !src && (syncplayActive || lobbyActive)
  $: if (syncplayActive && !prevSyncplayActive) {
    syncplayDrawerOpen = true
  }
  $: prevSyncplayActive = syncplayActive
  $: if (lobbyActive && !prevLobbyActive) {
    lobbyPanelOpen = true
  }
  $: prevLobbyActive = lobbyActive
  $: if (!syncplayActive) {
    lastAnnouncedFileKey = ''
    lastSyncplayEpisodeName = ''
    clearSyncplayDriftNudge()
  }
  $: if (!syncplayActive && !lobbyActive) {
    emptyLibraryOpen = false
    playerDragDepth = 0
  }
  export let engineFactory = null
  const engine = typeof engineFactory === 'function' ? engineFactory() : createPlayerEngine()
  export function getEngine () { return engine }

  let viewportEl = null
  let engineMounted = false
  let engineMountPromise = null
  let videoTracks = []
  let audioTracks = []
  let subTracks = []
  let activeSubId = 'no'
  let videoAspect = '16 / 9'
  let userPickedSub = false
  let pendingSidecarSubs = []
  let progressLoadedFor = null
  let progressRestoredFor = null

  function setPaused (nextPaused) {
    const flag = !!nextPaused
    paused = flag
    if (externalPlayback) return
    if (flag) engine.pause().catch(() => {})
    else engine.play().catch(() => {})
  }

  function setRate (nextRate) {
    clearSyncplayDriftNudge()
    const clamped = Math.max(0.1, Math.min(16, Number(nextRate) || 1))
    playbackRate = clamped
    engine.setRate(clamped).catch(() => {})
    return clamped
  }

  let transcodeBaseTime = 0
  let transcodeFullDuration = 0
  let transcodeSeekTimer = null
  let transcodeSeekSeq = 0
  let transcodeSeekPending = null
  $: isTranscodedStream = Boolean(current?.remoteFile && current?.remoteEpisodeId && current?.remoteStreamQuality && current.remoteStreamQuality !== 'original')

  function getEffectiveTime () {
    const raw = Number(engine.currentTime)
    if (isTranscodedStream) {
      if (transcodeSeekPending != null) return transcodeSeekPending
      return transcodeBaseTime + (Number.isFinite(raw) && raw >= 0 ? raw : 0)
    }
    return Number.isFinite(raw) ? raw : (Number(currentTime) || 0)
  }

  function requeueCurrentSubtitles (file) {
    if (!file) return
    pendingSidecarSubs = []
    if (Array.isArray(file.remoteSubtitles) && file.remoteSubtitles.length) {
      for (const sub of file.remoteSubtitles) {
        if (sub?.url) pendingSidecarSubs.push({ url: sub.url, headers: sub.headers || file.headers || null, name: sub.name || 'Subtitle.ass' })
        else if (sub?.path) pendingSidecarSubs.push({ path: sub.path, name: sub.name || 'Subtitle.ass' })
      }
    }
    if (lastExternalSub?.content) {
      pendingSidecarSubs.push({ content: lastExternalSub.content, name: lastExternalSub.name || 'Subtitle.ass' })
    }
  }

  function seekTo (seconds, mode = 'exact', { remote = false } = {}) {
    const target = Math.max(0, Number(seconds) || 0)
    const clamped = safeduration > 0 ? Math.min(safeduration, target) : target
    if (!remote) localSync.noteLocalSeekStarted()
    currentTime = clamped
    targetTime = clamped
    if (isTranscodedStream && !externalPlayback && current?.remoteEpisodeId) {
      transcodeSeekPending = clamped
      const seq = ++transcodeSeekSeq
      const quality = current.remoteStreamQuality
      const episodeId = current.remoteEpisodeId
      const targetFile = current
      const shouldResume = !paused
      clearTimeout(transcodeSeekTimer)
      transcodeSeekTimer = setTimeout(async () => {
        if (seq !== transcodeSeekSeq || current !== targetFile) return
        const nextUrl = buildRemoteEpisodeUrl(episodeId, { quality, startSec: Math.floor(clamped), includeToken: !targetFile.headers })
        if (!nextUrl) {
          if (seq === transcodeSeekSeq) transcodeSeekPending = null
          return
        }
        transcodeBaseTime = clamped
        transcodeSeekPending = null
        showBuffering(true)
        requeueCurrentSubtitles(targetFile)
        try {
          await engine.load({ url: nextUrl, localPath: '', headers: targetFile.headers || null, startTime: 0 })
          if (seq === transcodeSeekSeq && current === targetFile && shouldResume) {
            engine.play().catch(() => {})
          }
        } catch {}
      }, 120)
      return clamped
    }
    engine.seek(clamped, mode).catch(() => {})
    return clamped
  }

  $: if (syncplayActive && playbackRate !== 1) {
    setRate(1)
  }
  $: emptyLocalEpisodes = emptyWatchStage && (syncplayActive || lobbyActive)
    ? collectLocalEpisodes({
        diskMap: $libraryDiskMap,
        completedTorrents: $completedTorrents,
        seedingTorrents: $seedingTorrents,
        mediaCache: $mediaCache
      })
    : []
  $: filteredEmptyLibrary = (() => {
    const q = emptyLibraryQuery.trim().toLowerCase()
    const list = q
      ? emptyLocalEpisodes.filter((item) => item.name.toLowerCase().includes(q) || (item.title && item.title.toLowerCase().includes(q)))
      : emptyLocalEpisodes
    return list.slice(0, 30)
  })()
  $: emptyPeerMatch = (() => {
    if (!emptyWatchStage || !syncplayActive || !emptyLocalEpisodes.length) return null
    for (const [name, info] of Object.entries($state?.users || {})) {
      if (name === $state?.username) continue
      const userRoom = typeof info?.room === 'string' ? info.room : info?.room?.name
      if (userRoom && userRoom !== $state?.room) continue
      const peerFile = info?.file?.name || ''
      if (!peerFile) continue
      const hit = findBestLocalMatch(peerFile, emptyLocalEpisodes, Number(info?.file?.size) || 0)
      if (hit?.candidate) return { candidate: hit.candidate, label: `${name} is watching` }
    }
    return null
  })()
  $: lobbyPeerFilesStore = $lobbyState?.peerFiles
  $: lobbyPeerFiles = lobbyPeerFilesStore ? $lobbyPeerFilesStore : {}
  $: lobbyHostPickStore = $lobbyState?.hostPick
  $: lobbyHostPick = lobbyHostPickStore ? $lobbyHostPickStore : null
  $: lobbyUseOwnCopyStore = $lobbyState?.useOwnCopy
  $: lobbyUseOwnCopy = lobbyUseOwnCopyStore ? $lobbyUseOwnCopyStore : false
  let lobbyHostTick = 0
  const onLobbyHostChanged = () => { lobbyHostTick += 1 }
  $: lobbyIsHost = (lobbyHostTick >= 0) && Boolean($lobbyState?.isHost)
  $: lobbyHostHasCopy = Boolean(!lobbyIsHost && ($directShareStatus.file || lobbyHostPick?.magnet))
  $: lobbyPeerMatch = (() => {
    if (!emptyWatchStage || !lobbyActive || !emptyLocalEpisodes.length) return null
    const selfId = String($lobbyState?.self?.id ?? '')
    const candidates = []
    if ($directShareStatus.file?.name) {
      candidates.push({ name: $directShareStatus.file.name, size: Number($directShareStatus.file.size) || 0, label: 'Host is sharing' })
    }
    if (lobbyHostPick?.name) {
      candidates.push({ name: lobbyHostPick.name, size: 0, label: 'Host picked' })
    }
    for (const [peerId, info] of Object.entries(lobbyPeerFiles || {})) {
      if (peerId === selfId || !info?.name) continue
      const peerName = $lobbyState?.peers?.value?.[peerId]?.user?.name || 'Peer'
      candidates.push({ name: info.name, size: Number(info.size) || 0, label: `${peerName} is watching` })
    }
    for (const target of candidates) {
      const hit = findBestLocalMatch(target.name, emptyLocalEpisodes, target.size)
      if (hit?.candidate) return { candidate: hit.candidate, label: target.label }
    }
    return null
  })()

  async function toggleSyncplayReady () {
    if (!$state?.connected) return
    const res = await setSyncplayReady(!syncplayReady)
    if (!res?.ok) toast.error(res?.error || 'Could not update readiness')
  }

  async function handleEmptyPickVideo () {
    if (openingEmptyFile) return
    openingEmptyFile = true
    try {
      const res = await pickLocalVideoInShiru({ navigate: false })
      if (!res?.ok && !res?.cancelled) toast.error(res?.error || 'Could not open video file')
    } finally {
      openingEmptyFile = false
    }
  }

  async function handleEmptyOpenCandidate (candidate) {
    if (!candidate || openingEmptyFile) return
    openingEmptyFile = true
    try {
      const res = lobbyActive
        ? await openLocalEpisodeInLobby(candidate, { navigate: false })
        : await playEpisodeInShiru(candidate, { navigate: false })
      if (!res?.ok && !lobbyActive) toast.error(res?.error || 'Could not open episode')
      if (res?.ok) emptyLibraryOpen = false
    } finally {
      openingEmptyFile = false
    }
  }

  async function handleLobbyPickLocalVideo () {
    if (openingEmptyFile) return
    openingEmptyFile = true
    try {
      const res = await openLocalVideoInLobby({ navigate: false })
      if (!res?.ok && !res?.cancelled) toast.error(res?.error || 'Could not open video file')
    } finally {
      openingEmptyFile = false
    }
  }

  function formatSyncClock (sec) {
    const total = Math.max(0, Math.floor(Number(sec) || 0))
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    const s = total % 60
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
  }

  let followingPlaylistSwitch = false
  let queuedPlaylistDetail = null
  let lastPlaylistSwitchAt = 0
  let openingPlaylistTarget = ''
  let syncplayDriftRateTimer = null
  let syncplayDriftActive = false
  let syncplayActiveRate = 1

  function clearSyncplayDriftNudge () {
    if (syncplayDriftRateTimer) {
      clearTimeout(syncplayDriftRateTimer)
      syncplayDriftRateTimer = null
    }
    syncplayActiveRate = Number(playbackRate) || 1
    if (syncplayDriftActive) {
      syncplayDriftActive = false
      if (engine.ready) engine.setRate(Number(playbackRate) || 1).catch(() => {})
    }
  }

  function clearPendingLocalSeekReports () {
    localSync.clearPending()
  }

  function hasPendingLocalSeek () {
    return localSync.hasPendingLocalSeek()
  }

  function applySyncplayPlaystate (detail) {
    if (!detail || !current || !src || !engine.ready || metadataLoadedFor !== current) return
    if (detail.driftOnly && (buffering || syncplayGuard.isBusy() || hasPendingLocalSeek())) return
    if (!detail.doSeek && detail.setBy && detail.setBy === $state?.username && hasPendingLocalSeek()) return
    clearSyncplayDriftNudge()
    clearPendingLocalSeekReports()
    localSync.clearScrubReleaseGuard()
    const nextPaused = !!detail.paused
    const ipcDelay = (!nextPaused && Number.isFinite(detail.sentAt))
      ? Math.min(0.5, Math.max(0, (Date.now() - detail.sentAt) / 1000))
      : 0
    const rawTarget = Math.max(0, (Number(detail.time) || 0) + ipcDelay)
    const dur = Number.isFinite(engine.duration) && engine.duration > 1 ? engine.duration : 0

    // Briefly ignore a faster peer's reset-to-0:00 pause right during a shared-playlist binge switch (~5s window)
    // so our still-finishing old episode doesn't jump to 0:00 before we follow, without blocking later genuine restarts.
    if (nextPaused && rawTarget <= 1 && detail.setBy && detail.setBy !== $state?.username) {
      if (followingPlaylistSwitch || (lastPlaylistSwitchAt > 0 && (Date.now() - lastPlaylistSwitchAt) < 5_000)) {
        return
      }
    }

    // Read live engine.currentTime directly so Syncplay drift thresholds stay exact even between property pushes.
    const liveTime = Number(engine.currentTime ?? currentTime) || 0

    // If we are in the final ~1.5s of playback and a peer pauses at EOF without seeking,
    // let our playback finish naturally so `ended` triggers `tryPlayNext` instead of trapping us before EOF.
    if (!engine.paused && nextPaused && !detail.doSeek && dur > 5 && liveTime >= dur - 1.5 && rawTarget >= dur - 2.5) {
      return
    }

    const maxTarget = dur > 1 ? Math.max(0, dur - 0.5) : rawTarget
    const target = Math.min(rawTarget, maxTarget)
    const nearEndAtSameSpot = dur > 5 && liveTime >= dur - 1.5 && rawTarget >= dur - 1.5
    // Explicit remote pause/play/seek commands snap to within ~1 frame (35ms), matching Watch Together;
    // drift-only hard seeks keep wider bounds so slow peers never ping-pong.
    const minGap = detail.driftOnly ? (nextPaused ? 0.5 : 1.0) : EXPLICIT_REMOTE_SEEK_DELTA_SEC
    const willSeek = !nearEndAtSameSpot && syncplayGuard.shouldSeek(liveTime, target, minGap)
    const pauseWillChange = engine.paused !== nextPaused
    if (!willSeek && !pauseWillChange) return
    syncplayGuard.noteRemoteApply({
      willSeek,
      targetTime: target,
      ...(pauseWillChange ? { paused: nextPaused } : {})
    })
    // Freeze first when pausing so libmpv never advances 1-2 extra frames while the exact seek executes.
    if (nextPaused && pauseWillChange) setPaused(true)
    if (willSeek) {
      currentTime = target
      targetTime = target
      if (Number.isFinite(target)) {
        engine.seek(target, 'exact').catch(() => {})
      }
    }
    if (!nextPaused && pauseWillChange) setPaused(false)
  }

  function onSyncplayPlayerUpdate ({ detail }) {
    applySyncplayPlaystate(detail)
  }

  function onSyncplayHeartbeat ({ detail }) {
    if (!detail || detail.paused || paused || buffering || !engine.ready || !current || !src || metadataLoadedFor !== current || syncplayGuard.isBusy() || hasPendingLocalSeek()) return
    const ipcDelay = Number.isFinite(detail.sentAt)
      ? Math.min(0.5, Math.max(0, (Date.now() - detail.sentAt) / 1000))
      : 0
    const target = Number(detail.time) + ipcDelay
    if (!Number.isFinite(target) || target < 0) return
    const dur = Number.isFinite(engine.duration) && engine.duration > 1 ? engine.duration : 0
    const liveTime = Number(engine.currentTime ?? currentTime) || 0
    if (dur > 5 && liveTime >= dur - 2.0) return
    const drift = target - liveTime
    const baseRate = Number(playbackRate) || 1
    const plan = computeDriftRateNudge(drift, baseRate, syncplayDriftActive)
    if (plan.action === 'nudge') {
      syncplayDriftActive = true
      syncplayActiveRate = plan.rate
      engine.setRate(plan.rate).catch(() => {})
      if (syncplayDriftRateTimer) clearTimeout(syncplayDriftRateTimer)
      syncplayDriftRateTimer = setTimeout(() => {
        syncplayDriftRateTimer = null
        clearSyncplayDriftNudge()
      }, plan.holdMs)
    } else if (plan.action === 'clear') {
      clearSyncplayDriftNudge()
    }
  }

  async function onSyncplayPlaylistIndex ({ detail }) {
    if (!detail || detail.isSelf || !detail.filename || !$state?.connected || !current) return
    lastPlaylistSwitchAt = Date.now()
    if (followingPlaylistSwitch) {
      queuedPlaylistDetail = detail
      return
    }
    if (current?.name && isSameEpisodeFile(detail.filename, current.name)) return
    if (openingPlaylistTarget && isSameEpisodeFile(detail.filename, openingPlaylistTarget)) return
    const catalog = collectLocalEpisodes({
      diskMap: $libraryDiskMap,
      completedTorrents: $completedTorrents,
      seedingTorrents: $seedingTorrents,
      mediaCache: $mediaCache
    })
    const matched = findBestLocalMatch(detail.filename, catalog, 0, { minScore: 80 })
    if (!matched?.candidate) {
      pushSyncplayOsd(`${detail.user} switched playlist to ${detail.filename}`, 'file')
      return
    }
    followingPlaylistSwitch = true
    openingPlaylistTarget = detail.filename
    try {
      const openRes = await playEpisodeInShiru(matched.candidate, { navigate: false, noPicker: true })
      if (openRes?.ok) {
        pushSyncplayOsd(`${detail.user} switched to ${matched.candidate.name}`, 'file')
      } else {
        openingPlaylistTarget = ''
        pushSyncplayOsd(`${detail.user} switched playlist to ${detail.filename} (open it from Syncplay room)`, 'file')
      }
    } finally {
      followingPlaylistSwitch = false
      if (queuedPlaylistDetail) {
        const next = queuedPlaylistDetail
        queuedPlaylistDetail = null
        onSyncplayPlaylistIndex({ detail: next })
      }
    }
  }

  const lobbyGuard = createSyncGuard()
  const localSync = createLocalSyncController({
    syncplayGuard,
    lobbyGuard,
    getToken: () => current,
    isReady: () => Boolean(current && src && engine.ready && metadataLoadedFor === current),
    isScrubbing: () => wasPaused != null,
    getLiveTime: () => Number(engine.currentTime ?? currentTime) || 0,
    getPaused: () => paused,
    onEmit: (detail) => emitLocalRoomPlaystate(detail)
  })
  let lobbyDriftRateTimer = null
  let lobbyDriftActive = false
  let lobbyHeartbeatTimer = null
  let boundLobbyClient = null

  function clearLobbyDriftNudge () {
    if (lobbyDriftRateTimer) {
      clearTimeout(lobbyDriftRateTimer)
      lobbyDriftRateTimer = null
    }
    if (lobbyDriftActive) {
      lobbyDriftActive = false
      if (engine.ready) engine.setRate(Number(playbackRate) || 1).catch(() => {})
    }
  }

  const onLobbyPlayerUpdate = ({ detail }) => {
    clearLobbyDriftNudge()
    clearPendingLocalSeekReports()
    localSync.clearScrubReleaseGuard()
    if (!engine.ready || !current || !src) return
    const liveTime = Number(engine.currentTime ?? currentTime) || 0
    const dur = Number.isFinite(engine.duration) && engine.duration > 1 ? engine.duration : 0
    const rawTarget = Number(detail.time)
    const targetTime = Number.isFinite(rawTarget)
      ? Math.max(0, dur > 1 ? Math.min(rawTarget, Math.max(0, dur - 0.5)) : rawTarget)
      : NaN
    const targetPaused = !!detail.paused
    const delta = Number.isFinite(targetTime) ? Math.abs(liveTime - targetTime) : 0
    const tvHw = isTvHardwareDecode()
    const seekThreshold = tvHw ? 0.4 : 0.035
    const willSeek = Number.isFinite(targetTime) && delta >= seekThreshold
    const willTogglePause = engine.paused !== targetPaused || paused !== targetPaused
    if (!willSeek && !willTogglePause) return
    lobbyGuard.noteRemoteApply({
      willSeek,
      targetTime: Number.isFinite(targetTime) ? targetTime : liveTime,
      paused: willTogglePause ? targetPaused : undefined
    })
    // Freeze first when pausing so libmpv/Android OMX never stalls or advances extra frames while seeking.
    if (targetPaused && willTogglePause) setPaused(true)
    // Only fall back to keyframe seeks on TV when hardware MediaCodec/OMX decode is active; software decode
    // on TV (e.g. 32-bit MiTV hwdec=no) completes exact seeks in ~120ms and gets full sub-frame sync.
    const seekMode = tvHw ? 'keyframes' : 'exact'
    if (willSeek) seekTo(targetTime, seekMode, { remote: true })
    if (!targetPaused && willTogglePause) setPaused(false)
  }

  const onLobbySyncHeartbeat = ({ detail }) => {
    if (!detail || detail.paused || paused || buffering || !engine.ready || !current || !src || lobbyGuard.isBusy() || hasPendingLocalSeek()) return
    const rawTarget = Number(detail.time)
    if (!Number.isFinite(rawTarget) || rawTarget < 0) return
    const dur = Number.isFinite(engine.duration) && engine.duration > 1 ? engine.duration : 0
    const targetTime = dur > 1 ? Math.min(rawTarget, Math.max(0, dur - 0.5)) : rawTarget
    const liveTime = Number(engine.currentTime ?? currentTime) || 0
    const drift = targetTime - liveTime
    if (Math.abs(drift) >= 1.2) {
      onLobbyPlayerUpdate({ detail: { ...detail, time: targetTime } })
      return
    }
    if (Math.abs(drift) >= 0.12) {
      const baseRate = Number(playbackRate) || 1
      const factor = Math.max(-0.06, Math.min(0.06, drift * 0.22))
      const nudgedRate = Math.round(baseRate * (1 + factor) * 1000) / 1000
      lobbyDriftActive = true
      engine.setRate(nudgedRate).catch(() => {})
      if (lobbyDriftRateTimer) clearTimeout(lobbyDriftRateTimer)
      const holdMs = Math.min(3200, Math.max(800, Math.round((Math.abs(drift) / Math.max(0.01, Math.abs(factor))) * 1000)))
      lobbyDriftRateTimer = setTimeout(() => {
        lobbyDriftRateTimer = null
        clearLobbyDriftNudge()
      }, holdMs)
    } else if (lobbyDriftActive && Math.abs(drift) < 0.08) {
      clearLobbyDriftNudge()
    }
  }

  function bindLobbyClient (client) {
    if (boundLobbyClient === client) return
    if (boundLobbyClient) {
      boundLobbyClient.removeEventListener('sync-heartbeat', onLobbySyncHeartbeat)
      boundLobbyClient.removeEventListener('host', onLobbyHostChanged)
    }
    if (lobbyHeartbeatTimer) {
      clearInterval(lobbyHeartbeatTimer)
      lobbyHeartbeatTimer = null
    }
    lobbyGuard.reset()
    clearLobbyDriftNudge()
    boundLobbyClient = client || null
    lobbyHostTick += 1
    if (boundLobbyClient) {
      boundLobbyClient.addEventListener('sync-heartbeat', onLobbySyncHeartbeat)
      boundLobbyClient.addEventListener('host', onLobbyHostChanged)
      lobbyHeartbeatTimer = setInterval(() => {
        if (!boundLobbyClient?.isHost || !current || !src || !engine.ready || paused || buffering || lobbyGuard.isBusy() || hasPendingLocalSeek()) return
        const liveTime = Math.round((Number(engine.currentTime ?? currentTime) || 0) * 1000) / 1000
        boundLobbyClient.playerStateChanged({ time: liveTime, paused: false, rate: Number(playbackRate) || 1, heartbeat: true })
      }, 3500)
    }
  }
  $: bindLobbyClient($lobbyState)

  const onLobbySetIndex = ({ detail }) => {
    if (lobbyState.value?.useOwnCopy?.value) return
    if (Number.isInteger(detail) && detail >= 0 && detail < (videos?.length || 0)) {
      playFile(detail)
    }
  }
  w2gEmitter.addEventListener('playerupdate', onSyncplayPlayerUpdate)
  w2gEmitter.addEventListener('syncheartbeat', onSyncplayHeartbeat)
  w2gEmitter.addEventListener('playlistindex', onSyncplayPlaylistIndex)
  lobbyEmitter.addEventListener('playerupdate', onLobbyPlayerUpdate)
  lobbyEmitter.addEventListener('setindex', onLobbySetIndex)
  let unsubMinimize = null
  let playerDestroyed = false
  onDestroy(() => {
    playerDestroyed = true
    clearSyncplayDriftNudge()
    localSync.destroy()
    bindLobbyClient(null)
    unsubMinimize?.()
    unsubMinimize = null
    clearSleepTimer()
    w2gEmitter.removeEventListener('playerupdate', onSyncplayPlayerUpdate)
    w2gEmitter.removeEventListener('syncheartbeat', onSyncplayHeartbeat)
    w2gEmitter.removeEventListener('playlistindex', onSyncplayPlaylistIndex)
    lobbyEmitter.removeEventListener('playerupdate', onLobbyPlayerUpdate)
    lobbyEmitter.removeEventListener('setindex', onLobbySetIndex)
    window.removeEventListener('fileEdit', onFileEdit)
    document.removeEventListener('fullscreenchange', onFullscreenChange)
    clearInterval(progressSaveInterval)
    clearTimeout(immerseTimeout)
    clearTimeout(immerseMicroTimer)
    clearTimeout(bufferTimeout)
    clearTimeout(transcodeSeekTimer)
    if (chapters) {
      chapters.destroy()
      chapters = null
    }
    thumbnails.clear()
    engine.destroy().catch(() => {})
  })

  export function playFile (file) {
    if (isValidNumber(file)) handleCurrent(videos?.[file])
    else handleCurrent(file)
  }

  function syncplayAnnounceFile () {
    if (!syncplayActive || !current || metadataLoadedFor !== current) return
    const isLocalFile = !!current?.localFile
    if (!isLocalFile && !isLoadedTorrentComplete()) return
    const dur = Number.isFinite(engine.duration) && engine.duration > 1 ? engine.duration : (Number.isFinite(duration) && duration > 1 ? duration : 0)
    if (!engine.ready || dur <= 1) return
    const name = current?.name || media?.title || loadedTorrent.value?.name || 'episode'
    const size = Number(current?.size) || Number(current?.length) || Number(loadedTorrent.value?.size) || Number(loadedTorrent.value?.length) || Number(loadedTorrent.value?.files?.[0]?.length) || 0
    const key = `${name}|${Math.round(dur)}|${size}`
    if (key === lastAnnouncedFileKey) return
    lastAnnouncedFileKey = key
    if (!lastSyncplayEpisodeName && current?.name) lastSyncplayEpisodeName = current.name
    reportFile({ name, duration: dur, size }, { allowLocal: isLocalFile })
  }

  // Announce an already-open episode on connect/reconnect, or once a downloading torrent finishes (deduped via lastAnnouncedFileKey).
  $: if (syncplayActive && current && metadataLoadedFor === current && ($loadedTorrent || $completedTorrents || $seedingTorrents)) {
    syncplayAnnounceFile()
  }

  function lobbyAnnounceFile () {
    const client = lobbyState.value
    if (!client || !current || metadataLoadedFor !== current) return
    if (!engine.ready) return
    const dur = Number.isFinite(engine.duration) && engine.duration > 1 ? engine.duration : (Number.isFinite(duration) && duration > 1 ? duration : 0)
    const name = current?.name || media?.title || loadedTorrent.value?.name || 'episode'
    const size = Number(current?.size) || Number(current?.length) || Number(loadedTorrent.value?.size) || Number(loadedTorrent.value?.length) || 0
    const source = current?.directShare ? 'direct' : (current?.localFile ? 'local' : (current?.remoteFile ? 'remote' : 'torrent'))
    client.setLocalFile({ name, duration: dur, size, source })
  }

  $: if ($lobbyState && current && metadataLoadedFor === current && (duration >= 0)) {
    lobbyAnnounceFile()
  }
  $: if ($lobbyState && !current) {
    $lobbyState.setLocalFile(null)
  }

  function syncplayOnMetadata () {
    metadataLoadedFor = current
    if (SUPPORTS.isTV && engine?.getStats) {
      engine.getStats().then((st) => {
        if (st?.hwdec != null) activeHwdec = String(st.hwdec).toLowerCase()
      }).catch(() => {})
    }
    if (lobbyActive) {
      lobbyAnnounceFile()
      const client = lobbyState.value
      if (client && !client.isHost) {
        const live = client.getLivePlayerState?.()
        if (live?.hasState) {
          onLobbyPlayerUpdate({ detail: { time: live.time, paused: live.paused } })
        }
      }
    }
    if (!syncplayActive) return
    syncplayAnnounceFile()
    const ps = $state?.playstate
    const currentName = current?.name || ''
    const dur = Number.isFinite(engine.duration) && engine.duration > 1 ? engine.duration : 0
    const prevEpisode = lastSyncplayEpisodeName
    lastSyncplayEpisodeName = currentName
    const decision = decideMetadataSync({
      currentName,
      prevEpisode,
      duration: dur,
      playstate: ps,
      users: $state?.users || {},
      selfUsername: $state?.username || '',
      room: $state?.room || ''
    })
    if (!decision) return

    applySyncplayPlaystate({
      time: decision.targetTime,
      paused: decision.paused
    })
    if (decision.forceResetRoom) {
      forceReportPlaystate({ time: 0, paused: true, doSeek: true })
    }
    if (decision.paused) {
      pushSyncplayOsd(`Synced to room (paused at ${formatSyncClock(decision.targetTime)})`, 'sync')
    }
  }

  function syncplayTimeTick () {
    if (!$state?.connected || !current || metadataLoadedFor !== current || !engine.ready || buffering || syncplayGuard.isBusy()) return
    const liveTime = Number(engine.currentTime ?? currentTime) || 0
    const activeRate = syncplayDriftActive ? syncplayActiveRate : (Number(playbackRate) || 1)
    reportPlayerPosition({ time: liveTime, paused, rate: activeRate })
  }

  function emitLocalRoomPlaystate ({ type, liveTime, evtPaused, doSeek, syncplayAllowed, lobbyAllowed, skipSyncplayGuard = false }) {
    if (syncplayAllowed && current && src && metadataLoadedFor === current) {
      const reported = reportLocalPlayer({ type, time: liveTime, paused: evtPaused, doSeek, skipGuard: skipSyncplayGuard })
      if (reported) {
        clearSyncplayDriftNudge()
      }
      if (reported && type === 'play' && $state?.connected) {
        const unreadyPeer = Object.entries($state.users || {}).some(([name, info]) => {
          if (name === $state.username) return false
          const userRoom = typeof info?.room === 'string' ? info.room : info?.room?.name
          return (!userRoom || userRoom === $state.room) && info?.isReady === false
        })
        if (unreadyPeer) pushSyncplayOsd('Not everyone is ready yet', 'unready')
      }
    }
    const exactTime = Math.round(liveTime * 1000) / 1000
    if (lobbyAllowed && current && src && engine.ready && metadataLoadedFor === current) {
      clearLobbyDriftNudge()
      lobbyEmitter.dispatchEvent(new CustomEvent('player', { detail: { time: exactTime, paused: evtPaused, rate: Number(playbackRate) || 1 } }))
    }
  }

  function updatew2g (e) {
    saveAnimeProgress()
    const liveTime = Number(engine.currentTime ?? currentTime) || 0
    const doSeek = e?.type === 'seeked'
    const evtPaused = e?.type === 'pause' ? true : (e?.type === 'play' ? false : paused)
    const isEofPause = e?.type === 'pause' && (engine.ended || (Number.isFinite(engine.duration) && engine.duration > 5 && liveTime >= engine.duration - 1.0))
    const exactTime = Math.round(liveTime * 1000) / 1000
    const evtType = e?.type || (doSeek ? 'seeked' : (evtPaused ? 'pause' : 'play'))
    const readyForRoom = Boolean(current && src && engine.ready && metadataLoadedFor === current && !isEofPause)

    localSync.onEngineEvent({ type: evtType, liveTime, exactTime, evtPaused, readyForRoom })
    syncplayAnnounceFile()
    lobbyAnnounceFile()
  }

  export let miniplayer = false
  $: viewAnime = $modal[modal.ANIME_DETAILS]
  // Not while a Watch Together or Syncplay panel or Quick Actions / Episode Drawer / Series Rating / TV Remote overlay is open: arrows move controls, not seek.
  let moreMenuOpen = false
  let audioMenuOpen = false
  let videoMenuOpen = false
  let subMenuOpen = false
  $: playerMenuOpen = moreMenuOpen || audioMenuOpen || videoMenuOpen || subMenuOpen
  let topBarEl = null
  let bottomBarEl = null
  $: {
    const barsHidden = Boolean(immersed && !emptyWatchStage)
    if (topBarEl) topBarEl.inert = barsHidden
    if (bottomBarEl) bottomBarEl.inert = barsHidden
    if (barsHidden && typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      if (topBarEl?.contains(document.activeElement) || bottomBarEl?.contains(document.activeElement)) {
        document.activeElement.blur()
      }
    }
  }

  $condition = () => SUPPORTS.keybinds && $page === page.PLAYER && !playerMenuOpen && !quickActionsOpen && !episodeDrawerOpen && !seriesRateOpen && !clipRecorderOpen && !upNextVisible && !tvCompatBanner && !$tvRemoteOpen && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA' && !document.activeElement?.closest?.('.wt-side-panel') && (((!miniplayer && (!$modal || !modal.length) && !document.querySelector('.modal.show') && (!SUPPORTS.isAndroid || immersed))) || viewAnime)

  export let files = []
  export let playableFiles = []
  export let updateCurrent
  export let paused = true
  export let miniplayerShelved = false
  $: updateFiles(files)
  let src = null
  let container = null
  let current = null
  const errorToasts = new Set()
  let chapters = null
  let duration = 0.1
  let wasPaused = null
  let videos = []
  let immersed = false
  let buffering = false
  let immerseTimeout = null
  let bufferTimeout = null
  let appActive = true
  let isFullscreen = false
  let ended = false
  let playbackRate = 1
  let externalPlayerReady = false
  let launchedExternal = false
  $: externalPlayback = !syncplayActive && ($settings.enableExternal || launchedExternal) && (SUPPORTS.isAndroid || $settings.playerPath)
  $: fallbackMediaDuration = ((current?.media?.media?.duration || media?.media?.duration || ((current?.media?.media?.format || media?.media?.format) && durationMap[current?.media?.media?.format || media?.media?.format]) || 24) * 60)
  $: safeduration = externalPlayback
    ? fallbackMediaDuration
    : (isTranscodedStream
        ? (transcodeFullDuration > 60
            ? transcodeFullDuration
            : ((isFinite(duration) && duration > 60 && transcodeBaseTime === 0) ? duration : Math.max(fallbackMediaDuration, transcodeBaseTime + (isFinite(duration) ? duration : 0))))
        : (isFinite(duration) ? duration : currentTime))
  $: {
    if (hidden) setDiscordRPC(media, engine.currentTime)
    else setDiscordRPC(media, (paused && ($page !== page.PLAYER)))
  }
  function setDiscordRPC (np = media, browsing) {
    updateDiscordRPC(np, browsing, { hidden, safeduration, targetTime, paused, syncplay: state.value })
  }

  const pictureInPicture = new PiP(resetImmerse)
  const holdSpeed = new HoldSpeed(playPause, { onHoldActivate: () => touchGestures?.cancelPending?.() })
  let lastHoldSpeedText = ''
  $: if ($holdSpeed) lastHoldSpeedText = $holdSpeed
  const thumbnails = new Thumbnails()
  const volume = new Volume()

  // Keep native libmpv properties synced with Shiru reactive stores.
  let compareOriginalShader = false
  let activeAudioNormEffective = 'off'
  let touchLocked = false
  let quickActionsOpen = false
  let episodeDrawerOpen = false
  let drawerTab = 'episodes'
  let seriesRateOpen = false
  let clipRecorderOpen = false
  let clipEngineInstalled = false
  let clipEngineInstalling = false
  let clipEnginePercent = 0
  let clipEngineError = ''
  let clipStartSec = 0
  let clipEndSec = 10
  let clipFormat = $settings.clipDefaultFormat || 'mp4'
  let clipIncludeSubs = $settings.clipIncludeSubs !== false
  let clipGifWidth = Number($settings.clipGifWidth) || 640
  let clipGifFps = Number($settings.clipGifFps) || 15
  let clipExporting = false
  let clipMarkingLive = false
  let clipLiveStartSec = null
  let lastEnabledSubId = null
  let seriesRateStars = 0
  let seriesRateHover = 0
  let seriesRateSaving = false
  let nextSequelMedia = null
  let nextSequelLoading = false
  const ratedSeriesPrompted = new Set()
  let audioDevices = []
  let lastExternalSub = { content: '', name: '' }
  let subSyncBusy = false
  let subSyncTool = ''
  let tvCompatBanner = false
  let tvCompatReason = ''
  let videoHeightPx = 1080

  const TONE_MAPPING_LABELS = { auto: 'Auto', 'bt.2446a': 'BT.2446a', spline: 'Spline', reinhard: 'Reinhard', clip: 'Clip' }
  const AUDIO_CHANNELS_LABELS = { auto: 'Auto', stereo: 'Stereo (2.0)', mono: 'Mono' }
  const AUDIO_EQ_LABELS = { flat: 'Flat', vocal: 'Vocal', bass: 'Bass', cinema: 'Cinema', soft: 'Soft' }
  const EQ_STEPS = [-20, -10, -5, 0, 5, 10, 20]
  const SERIES_SCORE_LABELS = {
    0: 'Not rated',
    1: '1 / 10 (Appalling)',
    2: '2 / 10 (Horrible)',
    3: '3 / 10 (Very Bad)',
    4: '4 / 10 (Bad)',
    5: '5 / 10 (Average)',
    6: '6 / 10 (Fine)',
    7: '7 / 10 (Good)',
    8: '8 / 10 (Very Good)',
    9: '9 / 10 (Great)',
    10: '10 / 10 (Masterpiece)'
  }

  async function refreshAudioDevices () {
    if (SUPPORTS.isAndroid || !engineMounted) return
    try {
      const list = await engine.getAudioDevices()
      if (Array.isArray(list) && list.length) audioDevices = list
    } catch {}
  }

  function resetVideoEq () {
    $settings.playerVideoBrightness = 0
    $settings.playerVideoContrast = 0
    $settings.playerVideoSaturation = 0
    $settings.playerVideoGamma = 0
    $settings.playerToneMapping = 'auto'
    showGestureOsd('Picture settings reset')
  }

  $: activeAudioDeviceLabel = (() => {
    const id = $settings.playerAudioDevice || 'auto'
    if (id === 'auto') return 'Auto'
    const match = audioDevices.find((d) => d.name === id)
    return match?.description || id
  })()

  $: hasCustomPictureEq = Boolean(
    Number($settings.playerVideoBrightness) ||
    Number($settings.playerVideoContrast) ||
    Number($settings.playerVideoSaturation) ||
    Number($settings.playerVideoGamma) ||
    (($settings.playerToneMapping || 'auto') !== 'auto')
  )

  // Keep fitWidth cleanly derived from unified Zoom / Aspect setting (prevents panscan fights on Android/TV).
  $: fitWidth = ($settings.playerVideoAspect || 'auto') === 'fill'

  $: if (engineMounted) {
    engine.setVolume($volume.effectivePercent).catch(() => {})
    engine.setMute($volume.muted).catch(() => {})
  }
  $: if (engineMounted) {
    engine.setDeband($settings.playerDeband && Boolean(src) && !externalPlayback).catch(() => {})
  }
  $: if (engineMounted) {
    engine.setSubtitleStyle({
      font: SUPPORTS.isAndroid ? ($settings.androidSubtitleFont || '') : ($settings.font?.family || $settings.font?.name || ''),
      missingFont: $settings.missingFont !== false,
      disableBlur: !!$settings.disableSubtitleBlur,
      scale: Number($settings.subtitleScale) || 1,
      pos: Number.isFinite(Number($settings.subtitlePos)) ? Number($settings.subtitlePos) : 100,
      bgOpacity: Number($settings.subtitleBgOpacity) || 0,
      assOverride: $settings.subtitleAssOverride || 'no'
    }).catch(() => {})
  }
  $: if (engineMounted) {
    engine.setVideoEq({
      brightness: Number($settings.playerVideoBrightness) || 0,
      contrast: Number($settings.playerVideoContrast) || 0,
      saturation: Number($settings.playerVideoSaturation) || 0,
      gamma: Number($settings.playerVideoGamma) || 0
    }).catch(() => {})
  }
  $: if (engineMounted) {
    engine.setToneMapping($settings.playerToneMapping || 'auto').catch(() => {})
  }
  $: if (engineMounted && !SUPPORTS.isAndroid) {
    engine.setAudioDevice($settings.playerAudioDevice || 'auto').catch(() => {})
  }
  $: if (engineMounted) {
    engine.setAudioChannels($settings.playerAudioChannels || 'auto').catch(() => {})
  }
  $: if (engineMounted) {
    engine.setAudioEq((Boolean(src) && !externalPlayback) ? ($settings.playerAudioEq || 'flat') : 'flat').catch(() => {})
  }
  $: if (engineMounted) {
    engine.setSecondarySubStyle({
      pos: Number.isFinite(Number($settings.secondarySubPos)) ? Number($settings.secondarySubPos) : 5,
      assOverride: $settings.secondarySubAssOverride || 'no'
    }).catch(() => {})
  }
  $: activeAudioTrack = audioTracks.find((t) => t.selected) || null
  $: activeAudioIs51 = is51AudioTrack(activeAudioTrack)

  $: if (engineMounted) {
    const requestedAudioNorm = (Boolean(src) && !externalPlayback) ? ($settings.audioNormMode || 'off') : 'off'
    const requestedDialogueBoost = Boolean(src) && !externalPlayback && Boolean($settings.audioDialogueBoost)
    engine.setAudioNormMode(requestedAudioNorm, { dialogueBoost: requestedDialogueBoost })
      .then((res) => { activeAudioNormEffective = res?.effective || (requestedAudioNorm === 'auto-night' ? 'off' : requestedAudioNorm) })
      .catch(() => { activeAudioNormEffective = 'off' })
  }
  $: if (engineMounted) {
    engine.setVideoAspect((Boolean(src) && !externalPlayback) ? ($settings.playerVideoAspect || 'auto') : 'auto').catch(() => {})
  }
  $: if (engineMounted) {
    engine.setHwdecMode($settings.playerHwdecMode || 'auto').catch(() => {})
  }
  $: if (engineMounted && !SUPPORTS.isAndroid) {
    engine.setSmoothMotion(Boolean(src) && !externalPlayback && Boolean($settings.playerSmoothMotion)).catch(() => {})
  }
  $: if (!src) videoHeightPx = 1080
  $: if (engineMounted) {
    const requestedShader = (Boolean(src) && !externalPlayback && !compareOriginalShader) ? ($settings.playerShaderPreset || 'off') : 'off'
    engine.setShaderPreset(
      requestedShader,
      Array.isArray($settings.playerCustomShaders) ? $settings.playerCustomShaders : [],
      { quality: $settings.playerShaderQuality || (SUPPORTS.isAndroid ? 'fast' : 'hq'), videoHeight: videoHeightPx || 1080 }
    ).catch(() => {})
  }
  $: if (media?.media?.id && src && !externalPlayback) {
    localPlaybackSnapshot.set({
      media: media.media,
      episode: media.episode ?? 1,
      currentTime,
      duration: safeduration,
      getCurrentTime: () => getEffectiveTime(),
      pause: () => setPaused(true),
      saveProgressNow: () => saveAnimeProgress()
    })
  } else {
    localPlaybackSnapshot.set(null)
  }

  $: if (engineMounted && SUPPORTS.isAndroid) {
    engine.setMatchFrameRate($settings.playerMatchFrameRate !== false).catch(() => {})
    engine.setAutoPiP?.(Boolean($settings.playerAutoPiP)).catch(() => {})
  }

  let pip = false
  $: pip = $pictureInPicture
  $: setSyncplayPipActive(pip)
  $: if (!pip && $pictureInPicture) pictureInPicture.setActive(false)
  function togglePopout () {
    pictureInPicture.togglePopout()
    pip = pictureInPicture.active
  }

  function onFileEdit () {
    if (current) {
      debug('Detected a user update to the parsed file(s), now updating the media...')
      const index = videos.indexOf(current)
      updateCurrent({ detail: current })
      current = videos[index]
    }
  }
  window.addEventListener('fileEdit', onFileEdit)

  function dismissErrorToasts () {
    for (const id of errorToasts) toast.dismiss(id)
    errorToasts.clear()
  }

  function mediaTrackMemoryKey () {
    return `${media?.media?.id || media?.title || media?.parseObject?.title || media?.parseObject?.file_name || ''}`
  }

  function setLastAudio (key) {
    const showKey = mediaTrackMemoryKey()
    if (!showKey || !key) return
    cache.setEntry(caches.HISTORY, 'lastAudio', { ...(cache.getEntry(caches.HISTORY, 'lastAudio') || {}), [showKey]: key })
    if (media?.media?.id) {
      const idKey = String(media.media.id)
      const prev = ($settings.showTrackPrefs && typeof $settings.showTrackPrefs === 'object') ? $settings.showTrackPrefs : {}
      $settings.showTrackPrefs = { ...prev, [idKey]: { ...(prev[idKey] || {}), audio: key, updatedAt: Date.now() } }
    }
  }

  function checkAudio () {
    volume.restore(engine, media)
    if (src && audioTracks.length > 1) {
      const idKey = media?.media?.id ? String(media.media.id) : ''
      const syncedAudio = idKey ? $settings.showTrackPrefs?.[idKey]?.audio : null
      const lastAudio = syncedAudio || cache.getEntry(caches.HISTORY, 'lastAudio')?.[mediaTrackMemoryKey()] || null
      const preferredId = pickPreferredAudioTrack(audioTracks, $settings.audioLanguage, lastAudio)
      if (preferredId != null) selectAudio(preferredId, false)
    }
  }

  function setLastSubtitle (label) {
    const showKey = mediaTrackMemoryKey()
    if (!showKey) return
    cache.setEntry(caches.HISTORY, 'lastSubtitle', { ...(cache.getEntry(caches.HISTORY, 'lastSubtitle') || {}), [showKey]: label })
    if (media?.media?.id) {
      const idKey = String(media.media.id)
      const prev = ($settings.showTrackPrefs && typeof $settings.showTrackPrefs === 'object') ? $settings.showTrackPrefs : {}
      $settings.showTrackPrefs = { ...prev, [idKey]: { ...(prev[idKey] || {}), sub: label, updatedAt: Date.now() } }
    }
  }

  function selectSubtitle (idOrNo, track = null) {
    userPickedSub = true
    engine.selectSubtitleTrack(idOrNo).catch(() => {})
    if (idOrNo === 'no' || idOrNo === -1 || idOrNo == null) {
      activeSubId = 'no'
      setLastSubtitle('OFF')
    } else {
      activeSubId = Number(idOrNo)
      lastEnabledSubId = Number(idOrNo)
      const chosen = track || subTracks.find((t) => t.id === Number(idOrNo))
      if (chosen) setLastSubtitle(formatRememberedSubtitleKey(chosen, subTracks))
    }
  }

  function checkSubtitle () {
    if (userPickedSub || !subTracks.length) return
    const idKey = media?.media?.id ? String(media.media.id) : ''
    const syncedSub = idKey ? $settings.showTrackPrefs?.[idKey]?.sub : null
    const lastSubtitle = syncedSub || cache.getEntry(caches.HISTORY, 'lastSubtitle')?.[mediaTrackMemoryKey()]
    const picked = pickPreferredSubtitleTrack(subTracks, {
      lastSubtitle: lastSubtitle || null,
      preferredLang: $settings.subtitleLanguage
    })
    if (picked == null) return
    if (picked === 'no') {
      if (engine.activeSubId !== 'no') engine.selectSubtitleTrack('no').catch(() => {})
    } else if (engine.activeSubId !== picked) {
      engine.selectSubtitleTrack(picked).catch(() => {})
    }
  }

  // document.fullscreenElement isn't reactive
  let orientationLockable = true // might as well stop trying to lock the orientation when the device doesn't support it.
  function onFullscreenChange () {
    isFullscreen = !!document.fullscreenElement
    if (document.fullscreenElement) {
      if (SUPPORTS.isAndroid) {
        window.AndroidFullScreen?.immersiveMode()
        ANDROID.hideStatusBar()
      }
      if (orientationLockable) screen.orientation.lock('landscape').then(success => debug(success), failure => { if (!failure?.toString()?.includes('NotSupportedError')) { debug(failure) } else { orientationLockable = false } })
    } else {
      if (SUPPORTS.isAndroid) {
        window.AndroidFullScreen?.showSystemUI()
        if (SUPPORTS.isPhone) ANDROID.showStatusBar()
        else ANDROID.hideStatusBar()
      }
      if (orientationLockable) screen.orientation.unlock()
    }
    syncAndroidViewport()
    if (SUPPORTS.isAndroid) {
      requestAnimationFrame(() => syncAndroidViewport())
      setTimeout(() => syncAndroidViewport(), 160)
    }
  }
  document.addEventListener('fullscreenchange', onFullscreenChange)

  // Keep phone status bar hidden only while viewing the full player, and restore it on every other screen.
  $: if (SUPPORTS.isPhone) {
    if ($page === page.PLAYER && !miniplayer) ANDROID.hideStatusBar()
    else if (!isFullscreen) ANDROID.showStatusBar()
  }

  function updateFiles (files) {
    if (files?.length) {
      videos = files.filter(file => videoRx.test(file.name))
    } else {
      localSync.reset()
      wasPaused = null
      dismissErrorToasts()
      holdSpeed.reset()
      if (syncplayActive) syncplayGuard.suppressLocal(500)
      src = ''
      buffering = true
      current = null
      metadataLoadedFor = null
      progressLoadedFor = null
      lastAnnouncedFileKey = ''
      duration = 0
      currentTime = 0
      targetTime = 0
      videoTracks = []
      audioTracks = []
      subTracks = []
      activeSubId = 'no'
      pendingSidecarSubs = []
      userPickedSub = false
      clearSyncplayFile()
      engine.stop().catch(() => {})
      if (chapters) {
        chapters.destroy()
        chapters = null
      }
      thumbnails.clear()
      syncAndroidViewport()
    }
  }

  const MAX_SIDECAR_SUB_BYTES = 15 * 1024 * 1024
  async function readCappedSubtitleText (res) {
    const len = Number(res.headers?.get?.('content-length') || 0)
    if (Number.isFinite(len) && len > MAX_SIDECAR_SUB_BYTES) return ''
    if (!res.body?.getReader) {
      const text = await res.text()
      return text.length > MAX_SIDECAR_SUB_BYTES ? '' : text
    }
    const reader = res.body.getReader()
    const chunks = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value?.byteLength) continue
        total += value.byteLength
        if (total > MAX_SIDECAR_SUB_BYTES) {
          await reader.cancel().catch(() => {})
          return ''
        }
        chunks.push(value)
      }
    } finally {
      try { reader.releaseLock() } catch {}
    }
    const out = new Uint8Array(total)
    let offset = 0
    for (const c of chunks) {
      out.set(c, offset)
      offset += c.byteLength
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(out)
  }

  async function flushPendingSidecarSubs (file) {
    if (!file || current !== file || !engine.ready) return
    const queued = pendingSidecarSubs
    pendingSidecarSubs = []
    for (const sub of queued) {
      if (current !== file) return
      try {
        let payload = sub
        if (!sub?.content && sub?.url) {
          const fetchOpts = {
            ...(sub.headers ? { headers: sub.headers } : {}),
            ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(15_000) } : {})
          }
          const res = await fetch(sub.url, fetchOpts)
          if (!res.ok) continue
          const content = await readCappedSubtitleText(res)
          if (!content?.trim() || current !== file) continue
          payload = { content, name: sub.name || 'Subtitle.ass' }
          if (!lastExternalSub.content) lastExternalSub = { content, name: payload.name }
        }
        await engine.addExternalSubtitle(payload, false)
      } catch (e) {
        debug('Failed to attach sidecar subtitle:', e)
      }
    }
  }

  async function handleCurrent (file) {
    clearPendingLocalSeekReports()
    dismissErrorToasts()
    holdSpeed.reset()
    if (syncplayActive) {
      openingPlaylistTarget = ''
      syncplayGuard.reset()
      syncplayGuard.suppressLocal(800)
    }
    paused = true
    canPlay = false
    ended = false
    duration = 0
    metadataLoadedFor = null
    progressLoadedFor = null
    progressRestoredFor = null
    videoTracks = []
    audioTracks = []
    subTracks = []
    activeSubId = 'no'
    userPickedSub = false
    pendingSidecarSubs = []
    onlineSubResults = []
    filler = null
    recap = null
    resolvePrompt = false
    skipPrompt = false
    engine.pause().catch(() => {})
    externalPlayerReady = false
    showBuffering(true)
    if (file) {
      thumbnails.clear()
      buffer = (file.localFile || file.remoteFile || file.directShare) ? 100 : 0
      clearTimeout(transcodeSeekTimer)
      transcodeSeekSeq += 1
      transcodeSeekPending = null
      transcodeBaseTime = Number(file.transcodeStartSec) > 0 ? Number(file.transcodeStartSec) : 0
      transcodeFullDuration = 0
      currentTime = transcodeBaseTime
      targetTime = transcodeBaseTime
      skipNextProgress = false
      currentSkippable = null
      completed = false
      offlineThresholdHandled = false
      subDelay = 0
      subDelayText = ''
      audioDelay = 0
      activeSecondarySubId = 'no'
      lastExternalSub = { content: '', name: '' }
      abLoopState = { a: null, b: null }
      compareOriginalShader = false
      tvCompatBanner = false
      tvCompatReason = ''
      lastDropSample = { dropped: 0, presented: 0, at: 0 }
      upNextDismissed = false
      seriesRateOpen = false
      clipRecorderOpen = false
      clipMarkingLive = false
      clipLiveStartSec = null
      nextSequelMedia = null
      clearUpNext()
      if (chapters) {
        chapters.destroy()
        chapters = null
      }
      current = file
      setCurrent(file)
    }
  }

  async function reloadCurrent () {
    if (!current || externalPlayback) return
    await setCurrent(current, false)
  }

  async function setCurrent (file, launchExternal = false) {
    if ((externalPlayback || launchExternal) && document.fullscreenElement) document.exitFullscreen()
    const useExternal = !syncplayActive && (settings.value.enableExternal || launchExternal)
    launchedExternal = !syncplayActive && launchExternal
    if (!externalPlayback && !launchedExternal) {
      chapters = new Chapters()
      if (!file.remoteFile) TORRENT.setPlayback(file, useExternal)
      // Load sidecar subtitles for BOTH remote streams (url) AND offline-cached mobile episodes (local path).
      if (Array.isArray(file.remoteSubtitles) && file.remoteSubtitles.length) {
        for (const sub of file.remoteSubtitles) {
          if (sub?.url) pendingSidecarSubs.push({ url: sub.url, headers: sub.headers || file.headers || null, name: sub.name || 'Subtitle.ass' })
          else if (sub?.path) pendingSidecarSubs.push({ path: sub.path, name: sub.name || 'Subtitle.ass' })
        }
      }
      src = file.url || file.path || ''
      if (engineMountPromise) await engineMountPromise
      if (current !== file) return
      // Decision #4: pass validated local file paths directly to libmpv on Desktop (skipping loopback HTTP overhead).
      const localPath = (!SUPPORTS.isAndroid && file.localFile && file.path) ? file.path : ''
      await engine.load({
        url: file.url || '',
        localPath,
        headers: file.headers || null,
        startTime: Number(file.startTime) > 0 ? Number(file.startTime) : 0
      })
      if (current !== file) return
      syncAndroidViewport()
    } else {
      engine.stop().catch(() => {})
      externalPlaying = false
      if ((file.remoteFile || file.offlineCached) && (file.externalUrl || file.url || file.path)) {
        hideBuffering()
        externalPlayerReady = true
        setTimeout(() => {
          if (current === file && externalPlayerReady && !externalPlaying) autoPlay()
        }, 1_500)
      } else if (!file.remoteFile) {
        TORRENT.onExternalReady(() => {
          if (current !== file) return
          hideBuffering()
          externalPlayerReady = true
          setTimeout(() => {
            if (current === file && externalPlayerReady && !externalPlaying) autoPlay()
          }, 1_500)
        })
        TORRENT.setPlayback(file, useExternal)
      }
    }
    if (current !== file) return
    emit('current', current) // #handleCurrent in MediaHandler TODO: Change this...
    if (!syncplayActive && metadataLoadedFor !== file) {
      paused = true
      if (!launchExternal) {
        currentTime = transcodeBaseTime
        targetTime = transcodeBaseTime
      }
    }
  }

  export let media

  $: checkAvail(media, current, syncplayActive, $state?.playlist, $state?.playlistIndex)
  const SYNCPLAY_DROP_VIDEO_RX = /\.(mkv|mp4|webm|avi|mov|m4v|ts|m2ts|wmv|flv)$/i
  $: canDropVideoInPlayer = !SUPPORTS.isAndroid && (syncplayActive || lobbyActive)
  function onPlayerDragEnter (e) {
    if (!canDropVideoInPlayer) return
    if (!Array.from(e?.dataTransfer?.types || []).includes('Files')) return
    e.preventDefault()
    playerDragDepth += 1
  }
  function onPlayerDragOver (e) {
    if (!canDropVideoInPlayer) return
    if (!Array.from(e?.dataTransfer?.types || []).includes('Files')) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  }
  function onPlayerDragLeave (e) {
    if (!Array.from(e?.dataTransfer?.types || []).includes('Files')) return
    playerDragDepth = Math.max(0, playerDragDepth - 1)
  }
  async function onPlayerDrop (e) {
    playerDragDepth = 0
    if (!canDropVideoInPlayer) return
    const files = Array.from(e?.dataTransfer?.files || [])
    if (!files.length) return
    e.preventDefault()
    const videoFile = files.find((f) => SYNCPLAY_DROP_VIDEO_RX.test(f?.name || ''))
    if (!videoFile) {
      toast.error('Drop a video file (.mkv, .mp4, .webm, etc.).')
      return
    }
    if (syncplayActive) {
      const res = await openDroppedVideoInShiru(videoFile, { navigate: false })
      if (!res?.ok) {
        toast.error(res?.error || 'Could not open dropped video file')
      }
    } else if (lobbyActive && $lobbyState?.isHost) {
      await shareDroppedVideoInLobby(videoFile)
    } else if (lobbyActive) {
      await openDroppedVideoInLobby(videoFile, { navigate: false })
    }
  }

  let hasNext = false
  let hasLast = false
  function checkAvail (media, current, inSyncplay = syncplayActive, spPlaylist = $state?.playlist, spIndex = $state?.playlistIndex) {
    if (inSyncplay) {
      const step = decideNextPlaylistStep({ currentName: current?.name || '', playlist: spPlaylist || [], roomIndex: spIndex ?? null })
      hasNext = step.action !== 'none'
      hasLast = false
      return
    }
    if ((((media?.media?.nextAiringEpisode?.episode - 1 || getMediaMaxEp(media?.media)) - (media?.zeroEpisode ? 1 : 0)) > lastEpisodePlaying(media)) || ((media?.media && !media.media.nextAiringEpisode?.episode && !media.media.airingSchedule?.nodes?.[0]?.episode && !media.media.episodes))) hasNext = true
    else hasNext = videos.indexOf(current) !== videos.length - 1
    if (media?.media && (media?.episode > 1 || (media?.zeroEpisode && media?.episode === 1))) hasLast = true
    else hasLast = videos.indexOf(current) > 0
  }

  async function loadAnimeProgress () {
    if (!current) return
    if (syncplayActive || $lobbyState) {
      progressRestoredFor = current
      return
    }
    if (progressLoadedFor === current) return
    progressLoadedFor = current
    const file = current
    try {
      const pullMediaId = current?.media?.media?.id || media?.media?.id
      const pullEp = isValidNumber(current?.media?.episode) ? current.media.episode : (isValidNumber(media?.episode) ? media.episode : null)
      if (remoteServerEnabled.value && pullMediaId && pullEp != null) {
        await syncRemoteProgress({ mediaId: pullMediaId, episode: pullEp }).catch(() => {})
      }
      if (current !== file) return
      let animeProgress
      if (!current?.media?.media?.id || !isValidNumber(current?.media?.episode) || current?.media?.failed || !media?.media?.id || !isValidNumber(media?.episode)) animeProgress = await getAnimeProgress({ name: current?.media?.parseObject?.anime_title ? (current?.media?.parseObject?.anime_title + ((media?.season || current?.media?.parseObject?.anime_season ? ` S${media?.season || current?.media?.parseObject?.anime_season}` : '') + ((media?.episode || current?.media?.parseObject?.episode_number ? ` E${media?.episode || current?.media?.parseObject?.episode_number}` : '')))) : current?.name })
      else animeProgress = await getAnimeProgress({ name: current?.media?.parseObject?.anime_title ? (current?.media?.parseObject?.anime_title + ((media?.season || current?.media?.parseObject?.anime_season ? ` S${media?.season || current?.media?.parseObject?.anime_season}` : '') + ((media?.episode || current?.media?.parseObject?.episode_number ? ` E${media?.episode || current?.media?.parseObject?.episode_number}` : '')))) : current?.name, mediaId: current.media.media.id, episode: current.media.episode })
      if (!animeProgress || current !== file) return

      skipNextProgress = true
      const resumeAt = Math.max(animeProgress.currentTime - 5, 0) // Load 5 seconds before
      if (Math.abs(resumeAt - getEffectiveTime()) > (isTranscodedStream ? 8 : 1)) {
        seekTo(resumeAt, isTvHardwareDecode() ? 'keyframes' : 'exact')
      }
    } finally {
      if (current === file) progressRestoredFor = file
    }
  }

  let skipNextProgress = false
  function saveAnimeProgress (error = false) {
    if (!error && (buffering || !engine.ready)) return
    if (!error && !syncplayActive && progressRestoredFor !== current) return
    if (skipNextProgress) {
      skipNextProgress = false
      return
    }
    if (error) {
      if (syncplayActive) syncplayGuard.suppressLocal(1000)
      currentTime = 0
      targetTime = 0
      if (engine.ready) seekTo(0, 'exact')
    }
    const pos = error ? 0 : getEffectiveTime()
    const epRange = current?.media?.episodeRange || media?.episodeRange || null
    const rawParsedEp = media?.episode || current?.media?.parseObject?.episode_number
    const parsedEpLabel = Array.isArray(rawParsedEp) ? rawParsedEp.join('-') : rawParsedEp
    if (!current?.media?.media?.id || !isValidNumber(current?.media?.episode) || current?.media?.failed || !media?.media?.id || !isValidNumber(media?.episode)) setAnimeProgress({ name: current?.media?.parseObject?.anime_title ? (current?.media?.parseObject?.anime_title + ((media?.season || current?.media?.parseObject?.anime_season ? ` S${media?.season || current?.media?.parseObject?.anime_season}` : '') + (parsedEpLabel ? ` E${parsedEpLabel}` : ''))) : current?.name, ...(epRange ? { episodeRange: epRange } : {}), currentTime: pos, safeduration })
    else setAnimeProgress({ mediaId: current.media.media.id, episode: current.media.episode, ...(epRange ? { episodeRange: epRange } : {}), currentTime: pos, safeduration })
    if (paused || error) cache.flush?.().catch?.(() => {})
  }
  const progressSaveInterval = setInterval(() => {
    if (!paused) saveAnimeProgress()
  }, 10_000)

  function cycleSubtitles () {
    if (!current || !subTracks.length) return
    if (activeSubId === 'no') {
      selectSubtitle(subTracks[0].id, subTracks[0])
      return
    }
    const idx = subTracks.findIndex((t) => t.id === activeSubId)
    if (idx < 0 || idx + 1 >= subTracks.length) {
      selectSubtitle('no')
    } else {
      selectSubtitle(subTracks[idx + 1].id, subTracks[idx + 1])
    }
  }

  let activeSecondarySubId = 'no'
  function selectSecondarySubtitle (idOrNo) {
    activeSecondarySubId = (idOrNo === 'no' || idOrNo === -1 || idOrNo == null) ? 'no' : Number(idOrNo)
    engine.selectSecondarySubtitleTrack(activeSecondarySubId).catch(() => {})
  }

  let subDelay = 0
  let subDelayText = ''
  let subDelayVisible = false
  let subDelayTimeout
  $: if (engineMounted) engine.setSubtitleDelay(subDelay).catch(() => {})
  function setSubDelay (delay, remember = true) {
    const rounded = Number((Number(delay) || 0).toFixed(2))
    subDelay = rounded
    subDelayText = subDelay > 0 ? `+${subDelay}s` : `${subDelay}s`
    showGestureOsd(`Subtitle delay ${subDelayText}`)
    if (remember && media?.media?.id) {
      const idKey = String(media.media.id)
      const prev = ($settings.showSubtitleDelays && typeof $settings.showSubtitleDelays === 'object') ? { ...$settings.showSubtitleDelays } : {}
      if (rounded === 0) delete prev[idKey]
      else prev[idKey] = rounded
      $settings.showSubtitleDelays = prev
    }
  }

  function restoreShowSubtitleDelay () {
    const idKey = media?.media?.id ? String(media.media.id) : ''
    const saved = idKey ? Number($settings.showSubtitleDelays?.[idKey]) : 0
    if (Number.isFinite(saved) && saved !== 0) {
      subDelay = saved
    }
  }

  let audioDelay = 0
  $: if (engineMounted) engine.setAudioDelay(audioDelay).catch(() => {})

  // Sleep Timer ('off' | 'episode' | minutes number) with gentle 20s volume fade-out.
  let sleepTimerMode = 'off'
  let sleepEndsAt = 0
  let sleepRemainingMin = 0
  let sleepInterval = null
  let sleepPreFadeVol = null

  function clearSleepTimer () {
    sleepTimerMode = 'off'
    sleepEndsAt = 0
    sleepRemainingMin = 0
    if (sleepInterval) {
      clearInterval(sleepInterval)
      sleepInterval = null
    }
    if (sleepPreFadeVol != null && engineMounted) {
      engine.setVolume(sleepPreFadeVol).catch(() => {})
      sleepPreFadeVol = null
    }
  }

  function setSleepTimer (mode) {
    clearSleepTimer()
    if (!mode || mode === 'off') {
      showGestureOsd('Sleep timer: Off')
      return
    }
    sleepTimerMode = mode
    if (mode === 'episode') {
      showGestureOsd('Sleep timer: End of episode')
      return
    }
    const mins = Math.max(1, Number(mode) || 30)
    sleepEndsAt = Date.now() + mins * 60_000
    sleepRemainingMin = mins
    showGestureOsd(`Sleep timer: ${mins} min`)
    sleepInterval = setInterval(() => {
      const leftMs = sleepEndsAt - Date.now()
      if (leftMs <= 0) {
        const restoreVol = sleepPreFadeVol
        clearSleepTimer()
        if (!paused) setPaused(true)
        if (restoreVol != null && engineMounted) engine.setVolume(restoreVol).catch(() => {})
        showGestureOsd('Sleep timer ended: playback paused')
      } else {
        sleepRemainingMin = Math.max(1, Math.ceil(leftMs / 60_000))
        // Gently fade audio down over the last 20 seconds so playback does not cut abruptly.
        if (leftMs <= 20_000 && !paused && engineMounted) {
          if (sleepPreFadeVol == null) sleepPreFadeVol = $volume.effectivePercent
          const factor = Math.max(0.05, leftMs / 20_000)
          engine.setVolume(Math.round(sleepPreFadeVol * factor)).catch(() => {})
        }
      }
    }, 2_000)
    sleepInterval.unref?.()
  }

  $: sleepTimerLabel = sleepTimerMode === 'episode'
    ? 'End of ep'
    : (sleepEndsAt > 0 ? `${sleepRemainingMin}m` : 'Off')

  // A-B Loop & Frame-step
  let abLoopState = { a: null, b: null }
  async function triggerAbLoop (action = 'cycle') {
    const next = await engine.setAbLoop(action).catch(() => ({ a: null, b: null }))
    abLoopState = next || { a: null, b: null }
    if (abLoopState.a != null && abLoopState.b != null) {
      showGestureOsd(`A-B Loop: ${toTS(abLoopState.a)} to ${toTS(abLoopState.b)}`)
    } else if (abLoopState.a != null) {
      showGestureOsd(`Loop start (A): ${toTS(abLoopState.a)}`)
    } else {
      showGestureOsd('A-B Loop cleared')
    }
  }

  async function stepFrame (dir = 1) {
    if (!engineMounted || externalPlayback) return
    if (current && src && metadataLoadedFor === current) localSync.onFrameStepStart()
    await engine.frameStep(dir).catch(() => {})
    if (!current || !src || metadataLoadedFor !== current) return
    localSync.onFrameStep()
  }

  // Online subtitle search (AnimeTosho + OpenSubtitles + optional SubDL + optional Jimaku)
  let onlineSubsLoading = false
  let onlineSubResults = []
  async function subtitleFetchImpl (url, init = {}) {
    try {
      return await fetch(url, init)
    } catch (err) {
      if (typeof window !== 'undefined' && typeof window.common?.extensionFetch === 'function') {
        const proxied = await window.common.extensionFetch(url, {
          method: init?.method || 'GET',
          headers: init?.headers || {},
          timeoutMs: 15_000,
          maxBodyBytes: 15 * 1024 * 1024
        })
        if (proxied && !proxied.error && proxied.body) {
          const headers = new Headers(Array.isArray(proxied.headers) ? proxied.headers : undefined)
          return new Response(proxied.body, {
            status: Number(proxied.status) || 200,
            statusText: proxied.statusText || '',
            headers
          })
        }
      }
      throw err
    }
  }
  async function runOnlineSubSearch () {
    if (onlineSubsLoading) return
    const targetFile = current
    onlineSubsLoading = true
    showGestureOsd('Searching online subtitles...')
    try {
      const title = media?.media?.title?.romaji || media?.media?.title?.english || media?.title || ''
      const epNum = media?.episode ?? null
      const mappings = media?.media ? await getAniMappings(media.media).catch(() => null) : null
      if (current !== targetFile) return
      const mapped = resolveExternalIdsFromMappings(mappings, epNum, media?.media?.format)
      const res = await searchOnlineSubtitles({
        anilistId: media?.media?.id || null,
        title,
        episode: epNum,
        preferredLang: $settings.subtitleLanguage || 'eng',
        imdbId: mapped.imdbId,
        tmdbId: mapped.tmdbId,
        isMovie: mapped.isMovie,
        seasonNumber: mapped.seasonNumber,
        episodeNumber: mapped.episodeNumber,
        jimakuApiKey: $settings.jimakuApiKey || '',
        subdlApiKey: $settings.subdlApiKey || '',
        fetchImpl: subtitleFetchImpl
      })
      if (current !== targetFile) return
      onlineSubResults = res.results || []
      if (!onlineSubResults.length) {
        showGestureOsd('No online subtitles found')
        const missingHints = []
        if (!res.hasSubdlKey) missingHints.push('SubDL (multi-language)')
        if (!res.hasJimakuKey) missingHints.push('Jimaku (Japanese)')
        toast.message('No online subtitles found for this episode', {
          description: missingHints.length
            ? `Tip: Add optional API keys in Settings > Player for ${missingHints.join(' or ')} subtitles.`
            : 'Try local Add Subtitles instead.'
        })
      } else {
        showGestureOsd(`Found ${onlineSubResults.length} online sub${onlineSubResults.length === 1 ? '' : 's'}`)
      }
    } finally {
      onlineSubsLoading = false
    }
  }

  async function applyOnlineSubtitle (item, asSecondary = false) {
    if (!item?.url) return
    const targetFile = current
    showGestureOsd('Downloading subtitle...')
    const dl = await downloadOnlineSubtitle(item.url, {
      episode: media?.episode ?? null,
      fetchImpl: subtitleFetchImpl
    })
    if (current !== targetFile) return
    if (!dl.ok || !dl.content) {
      showGestureOsd('Could not download subtitle')
      toast.error('Could not download subtitle', { description: dl.error || 'Try another result.' })
      return
    }
    const subName = dl.filename || item.name || 'Online.srt'
    if (!asSecondary) userPickedSub = true
    const added = await engine.addExternalSubtitle({ content: dl.content, name: subName }, !asSecondary).catch(() => null)
    if (current !== targetFile) return
    if (!asSecondary && added) {
      lastExternalSub = { content: dl.content, name: subName }
    }
    if (asSecondary && added?.id) {
      selectSecondarySubtitle(added.id)
      showGestureOsd(`Dual sub loaded: ${subName}`)
    } else if (added) {
      showGestureOsd(`Subtitle loaded: ${subName}`)
    } else {
      showGestureOsd('Could not load subtitle track')
    }
  }

  async function autoSyncSubtitleTiming () {
    if (SUPPORTS.isAndroid || subSyncBusy) return
    if (!lastExternalSub.content) {
      toast.info('Load an external or online subtitle first', {
        description: 'Add a subtitle file or download one from Online Subtitles, then run Auto-Sync.'
      })
      return
    }
    if (!current?.path) {
      toast.info('Auto-sync requires a local video file on disk', {
        description: 'You can still fine-tune timing with Subtitle Delay (Shift + , / .).'
      })
      return
    }
    subSyncBusy = true
    const targetFile = current
    showGestureOsd('Auto-syncing subtitles...')
    try {
      const res = await MPV.syncSubtitle({
        videoPath: targetFile.path,
        subtitleContent: lastExternalSub.content,
        subtitleName: lastExternalSub.name || 'Subtitle.srt'
      })
      if (current !== targetFile) return
      if (res?.ok && res?.content) {
        const syncedName = lastExternalSub.name ? `[Synced] ${lastExternalSub.name}` : 'Synced.srt'
        lastExternalSub = { content: res.content, name: syncedName }
        subDelay = 0
        await engine.addExternalSubtitle({ content: res.content, name: syncedName }, true)
        showGestureOsd(`Subtitles synced (${res.tool || 'auto'})`)
        toast.success('Subtitles auto-synced', {
          description: `Aligned timing with ${res.tool || 'auto-sync tool'}.`,
          duration: 5_000
        })
      } else {
        showGestureOsd('Auto-sync unavailable')
        toast.warning('Could not auto-sync subtitles', {
          description: res?.error || 'Install ffsubsync or alass on your PC to enable automatic subtitle timing sync.',
          duration: 9_000
        })
      }
    } catch (e) {
      toast.error('Auto-sync failed', { description: e?.message || 'Unexpected error' })
    } finally {
      subSyncBusy = false
    }
  }

  const AUDIO_NORM_LABELS = { off: 'Off', balanced: 'Balanced', night: 'Night', 'auto-night': 'Auto Night' }
  const ASPECT_LABELS = { auto: 'Fit', fill: 'Fill', '16:9': '16:9', '4:3': '4:3' }

  function cycleAudioTrack () {
    if (!audioTracks.length) return
    const idx = audioTracks.findIndex((t) => t.selected)
    const nextIdx = (idx + 1) % audioTracks.length
    const next = audioTracks[nextIdx]
    if (next) {
      selectAudio(next.id, true)
      showGestureOsd(`Audio: ${trackLabelAt(audioTracks, nextIdx, 'language', 'label')}`)
    }
  }

  function cycleAudioNorm () {
    const order = ['off', 'balanced', 'night', 'auto-night']
    const next = order[(order.indexOf($settings.audioNormMode || 'off') + 1) % order.length]
    $settings.audioNormMode = next
    showGestureOsd(`Night Mode: ${AUDIO_NORM_LABELS[next]}`)
  }

  function toggleDialogueBoost () {
    $settings.audioDialogueBoost = !$settings.audioDialogueBoost
    const osd = !$settings.audioDialogueBoost
      ? 'Dialogue Boost: Off'
      : (activeAudioIs51 ? 'Dialogue Boost: On (5.1)' : 'Dialogue Boost: On (5.1 tracks only)')
    showGestureOsd(osd)
  }

  function cycleAudioChannels () {
    const order = ['auto', 'stereo', 'mono']
    const next = order[(order.indexOf($settings.playerAudioChannels || 'auto') + 1) % order.length]
    $settings.playerAudioChannels = next
    showGestureOsd(`Channel Mix: ${AUDIO_CHANNELS_LABELS[next]}`)
  }

  function cycleAudioEq () {
    const order = ['flat', 'vocal', 'bass', 'cinema', 'soft']
    const next = order[(order.indexOf($settings.playerAudioEq || 'flat') + 1) % order.length]
    $settings.playerAudioEq = next
    showGestureOsd(`Audio EQ: ${AUDIO_EQ_LABELS[next]}`)
  }

  function cycleToneMapping () {
    const order = ['auto', 'bt.2446a', 'spline', 'reinhard', 'clip']
    const next = order[(order.indexOf($settings.playerToneMapping || 'auto') + 1) % order.length]
    $settings.playerToneMapping = next
    showGestureOsd(`HDR Tone-Mapping: ${TONE_MAPPING_LABELS[next]}`)
  }

  function setAudioNorm (id) {
    $settings.audioNormMode = id
    showGestureOsd(`Night Mode: ${AUDIO_NORM_LABELS[id]}`)
  }

  function setAudioChannels (id) {
    $settings.playerAudioChannels = id
    showGestureOsd(`Channel Mix: ${AUDIO_CHANNELS_LABELS[id]}`)
  }

  function setAudioEq (id) {
    $settings.playerAudioEq = id
    showGestureOsd(`Audio EQ: ${AUDIO_EQ_LABELS[id]}`)
  }

  function setAudioDevice (dev) {
    const id = typeof dev === 'string' ? dev : (dev?.name || 'auto')
    const label = typeof dev === 'string' ? (id === 'auto' ? 'Auto (System Default)' : id) : (dev?.description || dev?.name || 'Auto')
    $settings.playerAudioDevice = id
    showGestureOsd(`Audio Output: ${label}`)
  }

  function setAudioDelayValue (value) {
    audioDelay = Number(value) || 0
  }

  $: activeAudioSummary = (() => {
    if (($settings.audioNormMode || 'off') !== 'off') return AUDIO_NORM_LABELS[$settings.audioNormMode] || 'Off'
    if ($settings.audioDialogueBoost && activeAudioIs51) return '5.1 Boost'
    if (($settings.playerAudioChannels || 'auto') !== 'auto') return AUDIO_CHANNELS_LABELS[$settings.playerAudioChannels] || 'Auto'
    if (($settings.playerAudioEq || 'flat') !== 'flat') return AUDIO_EQ_LABELS[$settings.playerAudioEq] || 'Flat'
    return 'Default'
  })()

  $: activeShaderPresetMeta = getShaderPreset($settings.playerShaderPreset || 'off')

  $: audioSettingsMenuItems = [
    {
      icon: Moon,
      label: 'Night Mode',
      value: AUDIO_NORM_LABELS[$settings.audioNormMode || 'off'] || 'Off',
      children: [
        { id: 'off', label: 'Off (original mix)' },
        { id: 'balanced', label: 'Balanced (even dialogue)' },
        { id: 'night', label: 'Night (quiet rooms)' },
        { id: 'auto-night', label: 'Auto (10 PM to 7 AM)' }
      ].map((mode) => ({
        label: mode.label,
        value: ($settings.audioNormMode || 'off') === mode.id ? '✓' : undefined,
        valueCSS: 'text-white font-size-18 font-weight-very-bold',
        onSelect: () => setAudioNorm(mode.id)
      }))
    },
    {
      icon: Volume2,
      label: '5.1 Dialogue Boost',
      value: $settings.audioDialogueBoost ? (activeAudioIs51 ? 'On (5.1)' : 'On (5.1 only)') : 'Off',
      onSelect: () => toggleDialogueBoost()
    },
    {
      icon: SlidersVertical,
      label: 'Volume Boost (300%)',
      value: ($volume.boosted && $volume.gain > 1) ? `${$volume.effectivePercent}%` : 'Off',
      children: [100, 150, 200, 250, 300].map((pct) => ({
        label: pct === 100 ? 'Off (100%)' : `${pct}%`,
        value: (($volume.boosted && $volume.gain > 1) ? Math.round($volume.gain * 100) : 100) === pct ? '✓' : undefined,
        valueCSS: 'text-white font-size-18 font-weight-very-bold',
        onSelect: () => {
          volume.setBoostPercent(pct, media)
          showGestureOsd(pct === 100 ? 'Volume Boost: Off' : `Volume Boost: ${pct}%`)
        }
      }))
    },
    {
      icon: Volume1,
      label: 'Channel Mix',
      value: AUDIO_CHANNELS_LABELS[$settings.playerAudioChannels || 'auto'] || 'Auto',
      children: [
        { id: 'auto', label: 'Auto (original)' },
        { id: 'stereo', label: 'Stereo (2.0 downmix)' },
        { id: 'mono', label: 'Mono (single earbud)' }
      ].map((opt) => ({
        label: opt.label,
        value: ($settings.playerAudioChannels || 'auto') === opt.id ? '✓' : undefined,
        valueCSS: 'text-white font-size-18 font-weight-very-bold',
        onSelect: () => setAudioChannels(opt.id)
      }))
    },
    {
      icon: SlidersVertical,
      label: 'Equalizer Preset',
      value: AUDIO_EQ_LABELS[$settings.playerAudioEq || 'flat'] || 'Flat',
      children: [
        { id: 'flat', label: 'Flat (Off)' },
        { id: 'vocal', label: 'Vocal Clarity' },
        { id: 'bass', label: 'Bass Boost' },
        { id: 'cinema', label: 'Cinema' },
        { id: 'soft', label: 'Soft (Late Night)' }
      ].map((opt) => ({
        label: opt.label,
        value: ($settings.playerAudioEq || 'flat') === opt.id ? '✓' : undefined,
        valueCSS: 'text-white font-size-18 font-weight-very-bold',
        onSelect: () => setAudioEq(opt.id)
      }))
    },
    {
      icon: Timer,
      label: 'Audio Offset',
      value: audioDelay ? `${audioDelay > 0 ? '+' : ''}${audioDelay}s` : '0s',
      children: [
        {
          type: 'input',
          icon: Timer,
          label: 'Delay (sec)',
          inputmode: 'numeric',
          pattern: '-?[0-9]*.?[0-9]*',
          step: '0.05',
          min: -10,
          max: 10,
          value: audioDelay,
          onInput: (/** @type {number} */ value) => setAudioDelayValue(value)
        },
        {
          label: 'Reset to 0s',
          onSelect: () => setAudioDelayValue(0)
        }
      ]
    },
    ...(!SUPPORTS.isAndroid ? [{
      icon: Headphones,
      label: 'Audio Output',
      value: activeAudioDeviceLabel.slice(0, 18),
      children: [
        ...(audioDevices.length
          ? audioDevices.map((dev) => ({
              label: dev.description || dev.name,
              value: ($settings.playerAudioDevice || 'auto') === dev.name ? '✓' : undefined,
              valueCSS: 'text-white font-size-18 font-weight-very-bold',
              onSelect: () => setAudioDevice(dev)
            }))
          : [{
              label: 'Auto (System Default)',
              value: '✓',
              valueCSS: 'text-white font-size-18 font-weight-very-bold',
              onSelect: () => setAudioDevice('auto')
            }]),
        {
          label: 'Refresh Audio Devices',
          onSelect: () => { refreshAudioDevices(); showGestureOsd('Refreshing audio devices...') }
        }
      ]
    }] : [])
  ]

  function toggleCompareOriginal () {
    if (normalizeShaderPresetId($settings.playerShaderPreset || 'off') === 'off') {
      showGestureOsd('Enhancement is already Off')
      return
    }
    compareOriginalShader = !compareOriginalShader
    showGestureOsd(compareOriginalShader ? 'Comparing: Original (Off)' : `Comparing: ${getShaderPreset($settings.playerShaderPreset).shortLabel}`)
  }

  function selectPlayerShader (presetId) {
    compareOriginalShader = false
    $settings.playerShaderPreset = presetId
    const preset = getShaderPreset(presetId)
    showGestureOsd(`Enhancement: ${preset.shortLabel}`)
  }

  let customShaderCount = 0
  function refreshPlayerShaderInventory () {
    MPV.listShaders().then((res) => {
      customShaderCount = Array.isArray(res?.customShaders) ? res.customShaders.length : 0
    }).catch(() => {})
  }
  $: if ($page === page.PLAYER) refreshPlayerShaderInventory()
  $: playerShaderMenuPresets = getVisibleShaderPresets({
    showAdvanced: Boolean($settings.playerShaderAdvanced || isAdvancedShaderPreset($settings.playerShaderPreset)),
    hasCustomShaders: customShaderCount > 0 || ($settings.playerShaderPreset === 'custom')
  })
  $: activeShaderDisplay = (() => {
    if (compareOriginalShader) return 'Compare: Off'
    const p = getShaderPreset($settings.playerShaderPreset || 'off')
    return p.shortLabel
  })()

  // "Up Next in 10s" overlay: NEVER shown during ED! Only after ED finishes,
  // or when no ED chapter exists in the final 10s, or right when user chooses to skip ED.
  let upNextVisible = false
  let upNextCountdown = 10
  let upNextDismissed = false
  let upNextTimer = null

  function clearUpNext () {
    upNextVisible = false
    upNextCountdown = 10
    if (upNextTimer) {
      clearInterval(upNextTimer)
      upNextTimer = null
    }
  }

  function cancelUpNext () {
    upNextDismissed = true
    clearUpNext()
  }

  function triggerUpNext (seconds = 10) {
    if (upNextDismissed || upNextVisible || !hasNext || syncplayActive || lobbyState.value || sleepTimerMode === 'episode') return
    upNextVisible = true
    upNextCountdown = Math.max(3, Math.round(seconds))
    if (SUPPORTS.isTV) {
      immersed = false
      tick().then(() => {
        const entry = container?.querySelector?.('.up-next-card [data-dpad-entry]')
        if (entry instanceof HTMLElement) entry.focus({ preventScroll: true })
      })
    }
    if (upNextTimer) clearInterval(upNextTimer)
    upNextTimer = setInterval(() => {
      if (paused || !upNextVisible) return
      upNextCountdown -= 1
      if (upNextCountdown <= 0) {
        clearUpNext()
        playNext()
      }
    }, 1000)
    upNextTimer.unref?.()
  }

  function checkUpNextOverlay () {
    if (upNextDismissed || upNextVisible || !hasNext || !$settings.playerAutoplay || syncplayActive || lobbyState.value || sleepTimerMode === 'episode') return
    if (!safeduration || safeduration < 60) return
    const live = Number(currentTime) || 0
    const remaining = safeduration - live
    const curCh = chapters?.findChapter(live)
    const curSkipKind = curCh ? chapters?.isChapterSkippable(curCh) : null
    // NEVER show Up Next while inside an Ending / Outro / Credits chapter!
    if (curSkipKind === 'Ending' || curSkipKind === 'Outro' || curSkipKind === 'Credits') return
    const rawChapters = Array.isArray($chapters) ? $chapters : []
    const edChapter = rawChapters.find((c) => {
      const k = chapters?.isChapterSkippable(c)
      return k === 'Ending' || k === 'Outro' || k === 'Credits'
    })
    if (edChapter) {
      const edEndSec = (Number(edChapter.end) || 0) / 1000
      if (live >= edEndSec && remaining <= 15 && remaining > 1) {
        triggerUpNext(Math.min(10, Math.ceil(remaining)))
      }
    } else if (remaining <= 10 && remaining > 1) {
      triggerUpNext(Math.min(10, Math.ceil(remaining)))
    }
  }

  // Switch current remote episode between Original, 720p, 480p, or TV-Compatible stream at the exact timestamp.
  async function switchRemoteStreamQuality (quality = 'tv-compat') {
    if (!current?.remoteEpisodeId) return
    const resumeAt = Math.max(0, Math.floor(getEffectiveTime()))
    const isTranscode = quality !== 'original'
    const nextUrl = buildRemoteEpisodeUrl(current.remoteEpisodeId, { quality, startSec: isTranscode ? resumeAt : 0, includeToken: !current.headers })
    if (!nextUrl) return
    tvCompatBanner = false
    clearTimeout(transcodeSeekTimer)
    transcodeSeekSeq += 1
    transcodeSeekPending = null
    transcodeBaseTime = isTranscode ? resumeAt : 0
    // Mutate current in place so videos.indexOf(current) and progressLoadedFor === current stay valid.
    current.url = nextUrl
    if (current.headers) {
      current.externalUrl = buildRemoteEpisodeUrl(current.remoteEpisodeId, { quality, startSec: isTranscode ? resumeAt : 0, includeToken: true }) || nextUrl
    }
    current.remoteStreamQuality = quality
    current.transcodeStartSec = isTranscode ? resumeAt : 0
    current = current
    requeueCurrentSubtitles(current)
    const labelMap = { original: 'Original quality', '720p': '720p stream', '480p': '480p stream', 'tv-compat': 'TV-friendly stream' }
    showGestureOsd(`Switching to ${labelMap[quality] || quality}...`)
    await engine.load({ url: nextUrl, localPath: '', headers: current.headers || null, startTime: isTranscode ? 0 : resumeAt })
  }

  async function reloadTvCompatibleStream () {
    return switchRemoteStreamQuality('tv-compat')
  }

  // In-player Episode Switcher Drawer
  $: drawerEpisodes = (() => {
    const curMedia = media?.media || null
    const watchedProgress = Number((curMedia?.id ? ($mediaCache[curMedia.id] || curMedia) : curMedia)?.mediaListEntry?.progress) || 0
    if (Array.isArray(videos) && videos.length > 1) {
      return videos.map((file, idx) => {
        const parsedEp = Number(file?.media?.episode)
        const epNum = Number.isFinite(parsedEp) && parsedEp >= 0 ? parsedEp : (idx + 1)
        const isCurrent = file === current
        const epTitle = (isCurrent && media?.episodeTitle) || file?.media?.episodeTitle || ''
        const cleanedName = AnimeResolver.cleanFileName(file?.name || '')
        const looksLikeRawRelease = !cleanedName || /^\[[^\]]+\]/.test(cleanedName) || /\b(?:1080p|720p|2160p|480p|hevc|x264|x265|10bit|web-?dl|bluray|bdrip|dual[\s-]?audio|multi[\s-]?sub)\b/i.test(cleanedName)
        return {
          key: `file-${idx}-${file?.name || idx}`,
          ep: epNum,
          title: epTitle || (looksLikeRawRelease ? `Episode ${epNum}` : cleanedName),
          active: isCurrent,
          watched: watchedProgress > 0 && epNum <= watchedProgress,
          onPc: Boolean(file?.remoteFile || file?.localFile),
          file
        }
      })
    }
    if (!curMedia?.id) return []
    const remoteList = $remoteEpisodesByMedia?.get?.(curMedia.id) || []
    const remoteEpSet = new Set(remoteList.map((r) => Number(r.episode)).filter((n) => Number.isFinite(n)))
    const maxRemoteEp = remoteEpSet.size ? Math.max(...remoteEpSet) : 0
    const airedMax = Number(curMedia?.nextAiringEpisode?.episode) > 1 ? (Number(curMedia.nextAiringEpisode.episode) - 1) : 0
    const total = Math.max(
      Number(getMediaMaxEp(curMedia)) || 0,
      Number(curMedia?.episodes) || 0,
      airedMax,
      maxRemoteEp,
      Number(media?.episode) || 0
    )
    const cap = Math.min(Math.max(total, 0), 2000)
    const items = []
    const curEp = Number(media?.episode)
    for (let ep = 1; ep <= cap; ep += 1) {
      items.push({
        key: `ep-${curMedia.id}-${ep}`,
        ep,
        title: `Episode ${ep}`,
        active: Number.isFinite(curEp) && curEp === ep,
        watched: watchedProgress > 0 && ep <= watchedProgress,
        onPc: remoteEpSet.has(ep),
        file: null
      })
    }
    return items
  })()

  function openPlayerDrawer (tab = 'episodes') {
    quickActionsOpen = false
    drawerTab = tab === 'chapters' && orderedChapters.length ? 'chapters' : (drawerEpisodes.length ? 'episodes' : 'chapters')
    episodeDrawerOpen = true
  }

  function closeEpisodeDrawer () {
    if (!episodeDrawerOpen) return
    episodeDrawerOpen = false
    resetImmerse()
  }

  function selectDrawerEpisode (item) {
    if (!item) return
    closeEpisodeDrawer()
    if (item.file) {
      if (item.file !== current) handleCurrent(item.file)
      return
    }
    if (!media?.media) return
    if (Number(media?.episode) === item.ep) return
    if (!tryPlayRemoteEpisode(media.media, item.ep)) {
      playAnime(media.media, item.ep)
    }
  }

  // End-of-Series Full Rating Screen (AniList / MAL / Local List)
  $: seriesCompletedTodayLabel = (() => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  })()

  function shouldPromptSeriesRating () {
    if (miniplayer || syncplayActive || lobbyState.value || !Helper.keepsList()) return false
    const targetMedia = media?.media
    if (!targetMedia?.id || ratedSeriesPrompted.has(targetMedia.id)) return false
    const totalEps = Number(targetMedia.episodes) || 0
    const finishedEp = Number(lastEpisodePlaying(media) || media?.episode || 0)
    const isFinalEpisode = (totalEps > 0 && finishedEp >= totalEps && targetMedia.status !== 'RELEASING') ||
      (targetMedia.format === 'MOVIE' && totalEps <= 1)
    if (!isFinalEpisode) return false
    const cached = $mediaCache[targetMedia.id] || targetMedia
    const entry = cached?.mediaListEntry
    if (entry?.status === 'COMPLETED' && Number(entry?.score) > 0) return false
    return true
  }

  function openSeriesRatingScreen (force = false) {
    const targetMedia = media?.media
    if (!targetMedia?.id) return
    if (!force && !shouldPromptSeriesRating()) return
    ratedSeriesPrompted.add(targetMedia.id)
    const cached = $mediaCache[targetMedia.id] || targetMedia
    const existingScore = Number(cached?.mediaListEntry?.score) || 0
    seriesRateStars = existingScore > 10 ? Math.round(existingScore / 10) : Math.max(0, Math.min(10, Math.round(existingScore)))
    seriesRateHover = 0
    seriesRateSaving = false
    nextSequelMedia = null
    quickActionsOpen = false
    episodeDrawerOpen = false
    seriesRateOpen = true
    immersed = false
    resolveNextSequel(cached)
  }

  function findSequelNode (mediaObj) {
    const edges = mediaObj?.relations?.edges
    if (!Array.isArray(edges)) return null
    const hit = edges.find((e) => e?.relationType === 'SEQUEL' && e?.node?.type === 'ANIME')
    return hit?.node || null
  }

  async function resolveNextSequel (mediaObj) {
    if (!mediaObj?.id) return
    const immediate = findSequelNode(mediaObj)
    if (immediate) {
      nextSequelMedia = immediate
      return
    }
    nextSequelLoading = true
    try {
      const res = await anilistClient.searchIDSingle({ id: mediaObj.id })
      const full = res?.data?.Media
      if (full && media?.media?.id === mediaObj.id) {
        nextSequelMedia = findSequelNode(full)
      }
    } catch {} finally {
      nextSequelLoading = false
    }
  }

  async function startNextSequel () {
    const seq = nextSequelMedia
    if (!seq?.id) return
    if (seriesRateStars > 0 && Helper.keepsList()) {
      await saveSeriesRating()
    } else {
      closeSeriesRatingScreen()
    }
    const fullSeq = $mediaCache?.[seq.id] || (await anilistClient.searchIDSingle({ id: seq.id }).catch(() => null))?.data?.Media || seq
    if (fullSeq?.status === 'NOT_YET_RELEASED') {
      modal.open(modal.ANIME_DETAILS, fullSeq)
      return
    }
    if (!tryPlayRemoteEpisode(fullSeq, 1)) {
      playAnime(fullSeq, 1)
    }
  }

  // Chapter Jump List & Hotkeys
  $: orderedChapters = (() => {
    const raw = Array.isArray($chapters) ? $chapters : []
    return raw
      .map((c, idx) => {
        const startMs = Number(c?.start)
        const startSec = Number.isFinite(startMs) ? Math.max(0, startMs / 1000) : 0
        const title = String(c?.title || c?.text || c?.name || `Chapter ${idx + 1}`).trim()
        return { index: idx, startSec, title }
      })
      .sort((a, b) => a.startSec - b.startSec)
  })()

  $: activeChapterIndex = (() => {
    if (!orderedChapters.length) return -1
    const now = Number(currentTime) || 0
    let idx = 0
    for (let i = 0; i < orderedChapters.length; i += 1) {
      if (orderedChapters[i].startSec <= now + 0.5) idx = i
    }
    return idx
  })()

  function jumpChapter (delta = 1) {
    if (!orderedChapters.length || externalPlayback) return
    const now = getEffectiveTime()
    let currentIdx = 0
    for (let i = 0; i < orderedChapters.length; i += 1) {
      if (orderedChapters[i].startSec <= now + 0.5) currentIdx = i
    }
    let nextIdx = currentIdx + delta
    if (delta < 0 && (now - orderedChapters[currentIdx].startSec) > 3) {
      nextIdx = currentIdx
    }
    nextIdx = Math.max(0, Math.min(orderedChapters.length - 1, nextIdx))
    const target = orderedChapters[nextIdx]
    if (target) {
      seekTo(target.startSec, 'exact')
      showGestureOsd(`Chapter: ${target.title} (${toTS(target.startSec)})`)
    }
  }

  function takePlayerScreenshot ({ includeSubs } = {}) {
    return screenshot(engine, {
      includeSubs,
      title: media?.title || media?.media?.title?.userPreferred || AnimeResolver.cleanFileName(current?.name || '') || 'Shiru',
      episode: media?.episode ?? null,
      timeSec: getEffectiveTime()
    })
  }

  async function copyCurrentSubtitle () {
    if (!engineMounted || externalPlayback) return
    const res = await engine.getSubtitleText().catch(() => ({ primary: '', secondary: '' }))
    const text = (res?.primary || res?.secondary || '').trim()
    if (!text) {
      showGestureOsd('No active subtitle line')
      return
    }
    const clean = text.replace(/\r?\n+/g, ' ').trim()
    try {
      await copyToClipboard(clean, 'subtitle line')
      showGestureOsd(`Copied: ${clean.slice(0, 36)}${clean.length > 36 ? '...' : ''}`)
    } catch {
      try {
        await navigator.clipboard?.writeText?.(clean)
        toast.success('Copied subtitle line', { description: clean.slice(0, 120) })
      } catch {
        toast.error('Could not copy subtitle line')
      }
    }
  }

  function toggleSubtitlesVisibility () {
    if (!subTracks.length || externalPlayback) return
    if (activeSubId !== 'no') {
      lastEnabledSubId = activeSubId
      selectSubtitle('no')
      showGestureOsd('Subtitles: Off')
    } else {
      const target = subTracks.find((t) => t.id === lastEnabledSubId) || subTracks[0]
      if (target) {
        selectSubtitle(target.id, target)
        showGestureOsd(`Subtitles: ${target.name || target.language || `Track #${target.id}`}`)
      }
    }
  }

  function cycleShaderPreset () {
    if (externalPlayback) return
    const order = playerShaderMenuPresets.map((p) => p.id)
    const cur = normalizeShaderPresetId($settings.playerShaderPreset || 'off')
    const next = order[(order.indexOf(cur) + 1) % order.length] || 'off'
    selectPlayerShader(next)
  }

  function cycleVideoAspect () {
    if (externalPlayback) return
    const modes = ['auto', 'fill', '16:9', '4:3']
    const labels = { auto: 'Fit (Auto)', fill: 'Fill Screen', '16:9': '16:9', '4:3': '4:3' }
    const cur = $settings.playerVideoAspect || 'auto'
    const next = modes[(modes.indexOf(cur) + 1) % modes.length] || 'auto'
    $settings.playerVideoAspect = next
    showGestureOsd(`Aspect / Zoom: ${labels[next] || next}`)
  }

  function adjustSubtitleScale (delta = 0.05) {
    const cur = Number($settings.subtitleScale) || 1
    const next = Math.max(0.5, Math.min(2.5, Number((cur + delta).toFixed(2))))
    $settings.subtitleScale = next
    showGestureOsd(`Subtitle size: ${Math.round(next * 100)}%`)
  }

  function adjustAudioDelay (delta = 0.1) {
    const next = Math.max(-10, Math.min(10, Number((Number(audioDelay || 0) + delta).toFixed(2))))
    audioDelay = next
    showGestureOsd(`Audio delay: ${next > 0 ? `+${next}s` : `${next}s`}`)
  }

  async function refreshClipEngineState () {
    if (SUPPORTS.isAndroid) return false
    try {
      const st = await MPV.getRecorderStatus()
      clipEngineInstalled = Boolean(st?.installed || st?.available)
      clipEngineInstalling = Boolean(st?.installing)
      return clipEngineInstalled
    } catch {
      return false
    }
  }

  async function enableAndInstallClipMaker () {
    if (SUPPORTS.isAndroid || clipEngineInstalling) return
    $settings.clipRecorderEnabled = true
    clipEngineInstalling = true
    clipEnginePercent = 0
    clipEngineError = ''
    try {
      const res = await MPV.installClipEngine()
      await refreshClipEngineState()
      if (res?.ok) {
        clipEngineInstalled = true
        toast.success('Clip Maker ready')
      } else if (!res?.cancelled) {
        clipEngineError = res?.error || 'Could not download Clip Maker add-on. Check your internet connection and try again.'
      }
    } finally {
      clipEngineInstalling = false
    }
  }

  function openClipRecorder () {
    if (SUPPORTS.isAndroid || externalPlayback || !src || miniplayer) return
    const live = Number(getEffectiveTime().toFixed(2))
    const maxDur = Number(safeduration) > 1 ? Number(safeduration) : live + 10
    clipFormat = ['mp4', 'webm', 'gif'].includes($settings.clipDefaultFormat) ? $settings.clipDefaultFormat : 'mp4'
    clipIncludeSubs = $settings.clipIncludeSubs !== false
    clipGifWidth = Number($settings.clipGifWidth) || 640
    clipGifFps = Number($settings.clipGifFps) || 15
    clipEngineError = ''
    if (abLoopState.a != null && abLoopState.b != null && abLoopState.b > abLoopState.a + 0.3) {
      clipStartSec = Number(abLoopState.a.toFixed(2))
      clipEndSec = Number(abLoopState.b.toFixed(2))
    } else if (clipLiveStartSec != null && live > clipLiveStartSec + 0.3) {
      clipStartSec = Number(clipLiveStartSec.toFixed(2))
      clipEndSec = live
      clipMarkingLive = false
      clipLiveStartSec = null
    } else {
      clipEndSec = Math.min(maxDur, Math.max(1, live))
      clipStartSec = Math.max(0, Number((clipEndSec - 10).toFixed(2)))
    }
    quickActionsOpen = false
    episodeDrawerOpen = false
    seriesRateOpen = false
    clipRecorderOpen = true
    immersed = false
    refreshClipEngineState()
  }

  function closeClipRecorder () {
    if (!clipRecorderOpen) return
    clipRecorderOpen = false
    resetImmerse()
  }

  function toggleQuickRecord () {
    if (SUPPORTS.isAndroid || externalPlayback || !src || miniplayer) return
    if (!$settings.clipRecorderEnabled || !clipEngineInstalled) {
      openClipRecorder()
      return
    }
    const live = Number(getEffectiveTime().toFixed(2))
    if (!clipMarkingLive) {
      clipLiveStartSec = live
      clipMarkingLive = true
      showGestureOsd(`Clip IN marked at ${toTS(live)} (Shift+R again to finish)`)
    } else {
      const start = Math.min(clipLiveStartSec ?? live, live)
      const end = Math.max(clipLiveStartSec ?? live, live)
      clipMarkingLive = false
      clipLiveStartSec = null
      clipStartSec = Number(start.toFixed(2))
      clipEndSec = Number(Math.max(start + 1, end).toFixed(2))
      quickActionsOpen = false
      episodeDrawerOpen = false
      seriesRateOpen = false
      clipRecorderOpen = true
      immersed = false
      showGestureOsd(`Clip range: ${toTS(clipStartSec)} to ${toTS(clipEndSec)}`)
    }
  }

  function setClipPresetLast (seconds = 10) {
    const live = Number(getEffectiveTime().toFixed(2))
    const maxDur = Number(safeduration) > 1 ? Number(safeduration) : live
    clipEndSec = Math.min(maxDur, Math.max(1, live))
    clipStartSec = Math.max(0, Number((clipEndSec - seconds).toFixed(2)))
  }

  function nudgeClipBound (bound, delta) {
    const maxDur = Number(safeduration) > 1 ? Number(safeduration) : 99999
    if (bound === 'start') {
      clipStartSec = Math.max(0, Math.min(Math.max(0, clipEndSec - 0.5), Number((Number(clipStartSec) + delta).toFixed(2))))
    } else {
      clipEndSec = Math.min(maxDur, Math.max(Number(clipStartSec) + 0.5, Number((Number(clipEndSec) + delta).toFixed(2))))
    }
  }

  async function runClipExport () {
    if (SUPPORTS.isAndroid || clipExporting) return
    const start = Math.max(0, Number(clipStartSec) || 0)
    const end = Math.max(0, Number(clipEndSec) || 0)
    if (end <= start + 0.2) {
      toast.error('End time must be after start time')
      return
    }
    const rawTitle = media?.title || media?.media?.title?.userPreferred || AnimeResolver.cleanFileName(current?.name || '') || 'Shiru'
    const epTag = media?.episode != null ? ` Ep ${media.episode}` : ''
    const tsTag = toTS(start).replace(/:/g, '-')
    const filename = `${rawTitle}${epTag} ${tsTag}.${clipFormat}`
    clipExporting = true
    try {
      const res = await MPV.exportClip({
        videoPath: current?.localFile && current?.path ? current.path : (current?.url || ''),
        startSec: start,
        endSec: end,
        format: clipFormat,
        includeSubs: clipIncludeSubs,
        subtitleContent: lastExternalSub?.content || '',
        subtitleName: lastExternalSub?.name || '',
        gifFps: clipGifFps,
        gifWidth: clipGifWidth,
        filename
      })
      if (res?.ok) {
        const formatLabel = clipFormat === 'gif' ? 'GIF' : clipFormat.toUpperCase()
        const subNote = res.fallbackNoSubs ? ' (no text subtitles found; exported clean)' : (clipIncludeSubs ? ' with subtitles' : ' without subtitles')
        toast.success(`Saved ${formatLabel} clip`, {
          description: `${res.filename}${subNote}`,
          duration: 7_000,
          action: {
            label: 'Open Folder',
            onClick: () => { MPV.openClipsFolder().catch(() => {}) }
          }
        })
        clipRecorderOpen = false
        resetImmerse()
      } else if (res?.needsInstall) {
        clipEngineInstalled = false
      } else {
        toast.error('Clip export failed', { description: res?.error || 'Could not export clip. Try again in a moment.' })
      }
    } catch (err) {
      toast.error('Clip export failed', { description: String(err?.message || err) })
    } finally {
      clipExporting = false
    }
  }

  async function cancelClipExport () {
    await MPV.cancelClipExport().catch(() => {})
    clipExporting = false
    toast.message('Clip export cancelled')
  }

  function closeSeriesRatingScreen () {
    if (!seriesRateOpen) return
    seriesRateOpen = false
    resetImmerse()
  }

  async function saveSeriesRating () {
    const targetMedia = media?.media
    if (!targetMedia?.id || seriesRateSaving) return
    seriesRateSaving = true
    try {
      const now = new Date()
      const finalEp = Number(targetMedia.episodes) || Number(lastEpisodePlaying(media) || media?.episode || 1) || 1
      const score10 = Math.max(0, Math.min(10, Math.round(Number(seriesRateStars) || 0)))
      const variables = {
        id: targetMedia.id,
        idMal: targetMedia.idMal,
        status: 'COMPLETED',
        episode: finalEp,
        score: Helper.isAniAuth() ? score10 * 10 : score10,
        completedAt: {
          year: now.getFullYear(),
          month: now.getMonth() + 1,
          day: now.getDate()
        }
      }
      const res = await Helper.entry(targetMedia, variables)
      if (res) {
        const scoreLabel = score10 > 0 ? ` (${score10}/10)` : ''
        toast.success(`Marked Completed${scoreLabel}`, {
          description: `${anilistClient.title(targetMedia)} · Completed on ${seriesCompletedTodayLabel}`,
          duration: 6_000
        })
        seriesRateOpen = false
        resetImmerse()
      } else {
        toast.error('Could not save rating to list', {
          description: 'Please check your connection or list login and try again.'
        })
      }
    } catch (e) {
      toast.error('Could not save rating to list', { description: e?.message || 'Unexpected error' })
    } finally {
      seriesRateSaving = false
    }
  }

  // Periodic health check: auto-fallback heavy Anime4K if frames drop, and detect Hi10P on TV.
  let lastDropSample = { dropped: 0, presented: 0, at: 0 }
  async function checkPlaybackHealth () {
    if (!engineMounted || paused || !src || externalPlayback) return
    try {
      const st = await engine.getStats()
      if (!st) return
      if (st.hwdec != null) activeHwdec = String(st.hwdec).toLowerCase()
      const now = Date.now()
      // 1. Detect Hi10P H.264 on Android TV remote streams (MediaTek chips struggle with 10-bit H.264).
      if (SUPPORTS.isTV && current?.remoteFile && current?.remoteEpisodeId && current?.remoteStreamQuality !== 'tv-compat' && !tvCompatBanner) {
        const isHi10p = /h264|avc/i.test(String(st.videoCodec || '')) && /10/i.test(String(st.pixelFormat || ''))
        if (isHi10p) {
          tvCompatReason = '10-bit H.264 video detected (often stutters on TV hardware)'
          tvCompatBanner = true
          if (SUPPORTS.isTV) {
            immersed = false
            tick().then(() => {
              const entry = container?.querySelector?.('.tv-compat-banner [data-dpad-entry]')
              if (entry instanceof HTMLElement) entry.focus({ preventScroll: true })
            })
          }
        }
      }
      // 2. Dropped-frame auto-fallback for heavy Anime4K presets (>5% dropped over ~10s).
      if (lastDropSample.at && (now - lastDropSample.at) >= 9_500) {
        const dDropped = Math.max(0, (Number(st.dropped) || 0) - lastDropSample.dropped)
        let dPresented = Math.max(0, (Number(st.presented) || 0) - lastDropSample.presented)
        if (dPresented === 0) {
          const fps = Number(st.fps) || 0
          const elapsedSec = (now - lastDropSample.at) / 1000
          const speed = Number(st.speed) || 1
          if (fps > 0 && elapsedSec > 0) {
            dPresented = Math.max(0, Math.round(fps * elapsedSec * speed) - dDropped)
          }
        }
        const total = dDropped + dPresented
        if (total >= 120 && (dDropped / total) > 0.05) {
          const curPreset = getShaderPreset($settings.playerShaderPreset || 'off')
          if (curPreset.requiresAnime4K && !compareOriginalShader) {
            $settings.playerShaderPreset = 'light-sharpen'
            showGestureOsd('Switched to Light Sharpen (dropped frames)')
          } else if (SUPPORTS.isTV && current?.remoteFile && current?.remoteEpisodeId && current?.remoteStreamQuality !== 'tv-compat' && !tvCompatBanner) {
            tvCompatReason = 'Dropped frames detected on TV'
            tvCompatBanner = true
            immersed = false
            tick().then(() => {
              const entry = container?.querySelector?.('.tv-compat-banner [data-dpad-entry]')
              if (entry instanceof HTMLElement) entry.focus({ preventScroll: true })
            })
          }
        }
        lastDropSample = { dropped: Number(st.dropped) || 0, presented: Number(st.presented) || 0, at: now }
      } else if (!lastDropSample.at) {
        lastDropSample = { dropped: Number(st.dropped) || 0, presented: Number(st.presented) || 0, at: now }
      }
    } catch {}
  }

  let currentTime = 0
  let targetTime = 0
  $: targetTime = (!paused && currentTime) || targetTime
  function handleMouseDown ({ detail }) {
    if (wasPaused == null) {
      wasPaused = paused
      clearSyncplayDriftNudge()
      clearLobbyDriftNudge()
      localSync.onScrubStart()
      setPaused(true)
    }
    targetTime = detail / 100 * safeduration
  }
  function handleMouseUp () {
    clearSyncplayDriftNudge()
    clearLobbyDriftNudge()
    const resumePaused = wasPaused == null ? paused : wasPaused
    wasPaused = null
    const seekTarget = targetTime
    const willSeek = Number.isFinite(seekTarget) && Math.abs(seekTarget - getEffectiveTime()) > 0.05
    if (willSeek) {
      seekTo(seekTarget, 'exact')
    } else {
      currentTime = seekTarget
    }
    setPaused(resumePaused)
    localSync.onScrubEnd({
      seekTarget,
      willSeek,
      resumePaused,
      readyForRoom: Boolean(current && src && metadataLoadedFor === current)
    })
  }
  $: pagePause($page, $playPage, $modal)
  let pagePaused = 0
  function pagePause (_page, _playPage, _modal) {
    if (externalPlayback) return
    if (syncplayActive) {
      pagePaused = 0
      return
    }
    // Decision #5: Android TV stays clean full-screen only — leaving the player pauses and hides video.
    if (SUPPORTS.isTV && !$pictureInPicture && _page !== page.PLAYER) {
      if (!paused) {
        pagePaused = 2
        setPaused(true)
        syncAndroidViewport()
      }
      return
    }
    if (buffer === 0 && pagePaused) {
      pagePaused = 1
      return
    }
    const updateRequest = _modal[modal.UPDATE_PROMPT]
    const playerPage = _page === page.PLAYER || (!_playPage && updateRequest)
    const playPage = _playPage || updateRequest
    const viewDetails = Object.keys(_modal).length === 1 && _modal[modal.ANIME_DETAILS]
    const overlayCount = Object.keys(_modal).length
    if (!engine.ended) {
      if ((!playerPage || viewDetails || updateRequest) && !paused && playPage && !$pictureInPicture) {
        pagePaused = 2
        playPause()
      } else if (playerPage && paused && pagePaused === 2 && !overlayCount && playPage && !$pictureInPicture) {
        pagePaused = 1
        playPause()
      } else if (overlayCount && ((!viewDetails && !updateRequest && !playerPage) || overlayCount > 1) && !paused && !playPage && !$pictureInPicture) {
        pagePaused = 2
        playPause()
      } else if ((!overlayCount || viewDetails || updateRequest) && paused && pagePaused === 2 && !playPage && !$pictureInPicture) {
        pagePaused = 1
        playPause()
      } else if ((!playerPage || overlayCount) && paused && pagePaused && pagePaused !== 2) {
        pagePaused = 3
      }
    }
    if (!pagePaused) pagePaused = 1
  }
  async function promptFiller () {
    const targetFile = current
    emit('duration', { current: targetFile, duration })
    // MyAnimeList's filler and recap marks (the episode's cached page); a slow or missing page waits at most 3 s and marks nothing.
    const fillerEpisode = media?.media?.idMal && Number(media?.episode) > 0 ? await malEpisode(media.media.idMal, Number(media.episode)) : null
    if (current !== targetFile) return
    filler = fillerEpisode?.filler && 'Filler'
    recap = fillerEpisode?.recap && 'Recap'
    resolvePrompt = !syncplayActive && !targetFile?.localFile && !targetFile?.directShare && (targetFile?.failed || targetFile?.media?.failed || targetFile?.parseObject?.failed)
    skipPrompt = !syncplayActive && (filler || recap)
  }
  async function autoPlay (promptSkip = false) {
    if (syncplayActive || (lobbyActive && !$lobbyState?.isHost && $lobbyState?.getLivePlayerState?.()?.hasState)) {
      // Syncplay / joined Online lobby playstate is owned synchronously by syncplayOnMetadata; emit duration for ranged-episode detection only.
      if (!promptSkip) emit('duration', { current, duration })
      return
    }
    if (!promptSkip) await promptFiller()
    if ((($page === page.PLAYER && modal.length === 0) || $pictureInPicture) && !resolvePrompt && !skipPrompt) {
      if (externalPlayback) playPause()
      else if (!hidden) {
        setPaused(false)
        resetImmerse()
      }
    } else if (!externalPlayback) setPaused(true)
  }

  let externalPlaying = false
  function playPause () {
    if (hidden) return
    if (externalPlayback) {
      const duration = current.media?.media?.duration || durationMap[current.media?.media?.format]
      const file = current
      const startTime = Date.now()
      const externalWatched = (watchTime = (Date.now() - startTime) / 1_000) => {
        if (!duration || current !== file) return
        const watchDuration = duration * 60
        checkCompletionByTime(watchTime, watchDuration)
        currentTime = watchTime > watchDuration ? watchDuration : watchTime
        targetTime = watchTime > watchDuration ? watchDuration : watchTime
        launchedExternal = false
      }
      if (SUPPORTS.isAndroid && (file.remoteFile || file.offlineCached)) {
        const rawTarget = file.externalUrl || file.url || file.path || ''
        if (rawTarget) {
          let intentUrl = rawTarget
          try {
            const parsed = new URL(rawTarget)
            if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
              const scheme = parsed.protocol.slice(0, -1)
              intentUrl = `intent://${parsed.host}${parsed.pathname}${parsed.search}#Intent;type=video/any;scheme=${scheme};end;`
            }
          } catch {}
          externalPlaying = true
          Promise.resolve(ANDROID.launchExternal?.(intentUrl)).then(() => externalWatched()).catch(() => {})
        }
      } else {
        TORRENT.onExternalWatched(watchTime => externalWatched(watchTime))
        TORRENT.onAndroidExternal(url => {
          if (SUPPORTS.isAndroid && url && current === file) {
            externalPlaying = true
            ANDROID.launchExternal?.(url)?.then?.(() => externalWatched())
          }
        })
        externalPlaying = true
        TORRENT.launchExternal(current)
      }
    } else {
      localSync.onExplicitPlayPause()
      setPaused(!paused)
    }
    resetImmerse()
  }
  let hidden = false
  let visibilityPaused = true
  const handleVisibility = visible => {
    if (syncplayActive) return
    if ($settings.playerPause && !$pictureInPicture) {
      hidden = !visible
      if (!engine.ended) {
        if (hidden) {
          holdSpeed.cancelHold()
          visibilityPaused = paused
          setPaused(true)
        } else if (!visibilityPaused) setPaused(false)
      }
    }
  }
  // R483: picture-in-picture by itself when the window loses focus (setting playerAutoPiP, off at first; told by the main process as a user gesture), closed again on coming back if it opened by itself; a refused one is put back.
  let autoPip = false; $: if (!pip) autoPip = false
  function autoPopout (focused) { if (!$settings.playerAutoPiP || !engine.ready) return; if (!focused && !pip && !paused && !document.pictureInPictureElement) { togglePopout(); autoPip = pip; setTimeout(() => { if (autoPip && !document.pictureInPictureElement) pip = false }, 2000) } else if (focused && autoPip && pip) { autoPip = false; togglePopout() } }
  ELECTRON.isMinimized().then(isMinimized => {
    if (playerDestroyed) return
    handleVisibility(!isMinimized)
    const unsub = ELECTRON.onMinimize(handleVisibility)
    if (typeof unsub === 'function') unsubMinimize = unsub
  })
  async function tryPlayNext () {
    currentSkippable = null
    clearUpNext()
    if (sleepTimerMode === 'episode') {
      clearSleepTimer()
      if (!paused) setPaused(true)
      showGestureOsd('Sleep timer ended: stopped after episode')
      return
    }
    if ($state?.connected) {
      if (followingPlaylistSwitch) return
      const step = decideNextPlaylistStep({
        currentName: current?.name || '',
        playlist: $state.playlist || [],
        roomIndex: $state.playlistIndex ?? null
      })
      if (step.action !== 'none' && step.targetIndex != null && step.targetName) {
        if (openingPlaylistTarget && isSameEpisodeFile(step.targetName, openingPlaylistTarget)) return
        followingPlaylistSwitch = true
        lastPlaylistSwitchAt = Date.now()
        openingPlaylistTarget = step.targetName
        try {
          if (step.action === 'advance') {
            await setSyncplayPlaylistIndex(step.targetIndex)
          }
          const catalog = collectLocalEpisodes({
            diskMap: $libraryDiskMap,
            completedTorrents: $completedTorrents,
            seedingTorrents: $seedingTorrents,
            mediaCache: $mediaCache
          })
          const matched = findBestLocalMatch(step.targetName, catalog, 0, { minScore: 80 })
          if (matched?.candidate) {
            const openRes = await playEpisodeInShiru(matched.candidate, { navigate: false, noPicker: true })
            if (!openRes?.ok) {
              openingPlaylistTarget = ''
              pushSyncplayOsd(`Next playlist item: ${step.targetName} (open from Syncplay room)`, 'file')
            }
          } else {
            openingPlaylistTarget = ''
            pushSyncplayOsd(`Next playlist item: ${step.targetName}`, 'file')
          }
        } finally {
          followingPlaylistSwitch = false
          if (queuedPlaylistDetail) {
            const next = queuedPlaylistDetail
            queuedPlaylistDetail = null
            onSyncplayPlaylistIndex({ detail: next })
          }
        }
      }
      return
    }
    if ($settings.playerAutoplay && !syncplayActive && !lobbyState.value && hasNext) {
      playNext()
      return
    }
    if (!hasNext && shouldPromptSeriesRating()) {
      openSeriesRatingScreen(false)
    }
  }
  function playNext (fromAutoSkip = false) {
    clearUpNext()
    if (fromAutoSkip && sleepTimerMode === 'episode') {
      clearSleepTimer()
      if (!paused) setPaused(true)
      showGestureOsd('Sleep timer ended: stopped after episode')
      return
    }
    if (syncplayActive) {
      tryPlayNext()
      return
    }
    if (hasNext) {
      const index = videos.indexOf(current)
      if (index + 1 < videos.length) {
        const target = (index + 1) % videos.length
        handleCurrent(videos[target])
        lobbyEmitter.dispatchEvent(new CustomEvent('index', { detail: target }))
      } else if (media?.media?.nextAiringEpisode?.episode - 1 || ((media?.media?.episodes || getMediaMaxEp(media?.media)) > lastEpisodePlaying(media))) {
        // Past the whole file when it holds several catalogue episodes (joinedFile.js): the next of 6 to 10 is 11.
        playAnime(media.media, lastEpisodePlaying(media) + 1)
      }
    }
  }
  function playLast () {
    if (syncplayActive) return
    if (hasLast) {
      const index = videos.indexOf(current)
      if (index > 0) {
        handleCurrent(videos[index - 1])
        lobbyEmitter.dispatchEvent(new CustomEvent('index', { detail: index - 1 }))
      } else if (media?.episode > 1 || (media?.zeroEpisode && media?.episode === 1)) {
        playAnime(media.media, media.episode - 1)
      }
    }
  }
  function handleWheel (event) {
    const onPlayerPage = $page === page.PLAYER
    const onDropdown = event.target?.closest('.dropdown') || event.target?.closest('.nd-panel') // checks for dropdowns like subtitles or audio tracks as they can be scrollable.
    const onOverflow = event.target?.closest('.overflow-auto') || event.target?.closest('.overflow-y-auto') || event.target?.closest('.overflow-y-scroll') // checks for potentially scrollable containers
    const hasFileModal = modal.exists(modal.FILE_MANAGER) || modal.exists(modal.FILE_EDITOR)
    if (onPlayerPage ? hasFileModal || onDropdown || onOverflow || (modal.length && miniplayerShelved) : !miniplayer || miniplayerShelved) return
    event.preventDefault()
    volume.handleWheel(event, engine, media)
  }
  function toggleFullscreen () {
    if (!externalPlayback) document.fullscreenElement ? document.exitFullscreen() : document.querySelector('.content-wrapper').requestFullscreen()
  }
  function skip (isAuto = false) {
    const liveTime = getEffectiveTime()
    const ch = chapters?.findChapter(liveTime)
    let nextTime
    if (ch) {
      const skipKind = chapters?.isChapterSkippable(ch)
      if (!skipKind && ((ch.end - ch.start) / 1_000) > 100) {
        nextTime = liveTime + 85
      } else {
        const endtime = ch.end / 1_000
        const nearEnd = (safeduration - endtime) <= 15
        if (!syncplayActive && nearEnd && hasNext && (skipKind === 'Ending' || skipKind === 'Outro' || skipKind === 'Credits')) {
          if (isAuto) {
            if (settings.value.playerAutoplay) return playNext(true)
          } else {
            // User explicitly chose to skip the ED: seek past ED and show Up Next overlay cleanly.
            currentSkippable = null
            if (safeduration - endtime <= 2 && settings.value.playerAutoplay) {
              triggerUpNext(5)
            } else {
              seekTo(endtime, 'exact')
              triggerUpNext(Math.min(10, Math.max(4, Math.ceil(safeduration - endtime))))
            }
            return
          }
        }
        if (!syncplayActive && (safeduration - endtime | 0) === 0 && hasNext && settings.value.playerAutoplay) return playNext(isAuto)
        nextTime = endtime
        currentSkippable = null
      }
    } else if (liveTime < 10) {
      nextTime = 90
    } else if (safeduration - liveTime < 90) {
      nextTime = safeduration
    } else {
      nextTime = liveTime + 85
    }
    seekTo(nextTime, 'exact')
  }
  function seek (time) {
    if (externalPlayback) return
    const liveTime = getEffectiveTime()
    seekTo(Math.max(0, liveTime + time), 'exact')
  }
  function forward () {
    seek(settings.value.playerSeek)
  }
  function rewind () {
    seek(-settings.value.playerSeek)
  }
  function selectAudio (id, remember = true) {
    if (id == null) return
    if (remember) {
      const chosen = audioTracks.find((t) => t.id === Number(id))
      if (chosen) setLastAudio(formatRememberedAudioKey(chosen))
    }
    if (engine.activeAudioId === Number(id)) return
    engine.selectAudioTrack(id).catch(() => {})
  }
  function selectVideo (id) {
    if (id == null || engine.activeVideoId === Number(id)) return
    engine.selectVideoTrack(id).catch(() => {})
  }
  function toggleFitWidth (value = fitWidth) {
    const nextCover = !value
    $settings.playerVideoAspect = nextCover ? 'fill' : 'auto'
    showGestureOsd(nextCover ? 'Fill screen' : 'Fit video')
    return value
  }

  function handlePlayerClick (event) {
    if (holdSpeed.consumeClick(event.currentTarget)) return
    if ($page === page.PLAYER && modal.length === 0) playPause()
    else if (!miniplayerShelved) page.navigateTo(page.PLAYER)
  }

  let playerBrightness = 1
  let brightnessHudVisible = false
  let brightnessHudTimer = null
  let seekFeedbackSide = null
  let seekFeedbackText = ''
  let seekFeedbackVisible = false
  let seekFeedbackTimer = null
  let gestureOsdText = ''
  let gestureOsdVisible = false
  let gestureOsdTimer = null
  let suppressMobileClickUntil = 0

  function showGestureOsd (text) {
    gestureOsdText = text
    gestureOsdVisible = true
    clearTimeout(gestureOsdTimer)
    gestureOsdTimer = setTimeout(() => { gestureOsdVisible = false }, 1200)
  }

  function showSeekFeedback (side, text) {
    seekFeedbackSide = side
    seekFeedbackText = text
    seekFeedbackVisible = true
    clearTimeout(seekFeedbackTimer)
    seekFeedbackTimer = setTimeout(() => { seekFeedbackVisible = false }, 700)
  }

  function showBrightnessHud () {
    brightnessHudVisible = true
    clearTimeout(brightnessHudTimer)
    brightnessHudTimer = setTimeout(() => { brightnessHudVisible = false }, 1100)
  }

  const touchGestures = createTouchGestureHandler({
    getSeekSeconds: () => Number(settings.value?.playerSeek) || 5,
    onSeek: (delta, total, side) => {
      if (!src || externalPlayback || touchLocked) return
      seek(delta)
      const sign = total >= 0 ? '+' : ''
      const rounded = Math.abs(total % 1) < 0.05 ? Math.round(total) : Number(total.toFixed(1))
      showSeekFeedback(side || (delta < 0 ? 'left' : 'right'), `${sign}${rounded}s`)
    },
    onVolumeDelta: (delta) => {
      if (touchLocked) return
      volume.adjust(delta, media)
    },
    onBrightnessDelta: (delta) => {
      if (touchLocked) return
      playerBrightness = Math.min(1, Math.max(0.05, playerBrightness + delta))
      if (SUPPORTS.isAndroid && engineMounted) {
        engine.setScreenBrightness(playerBrightness).catch(() => {})
      }
      showBrightnessHud()
    },
    onPinchFit: (cover) => {
      if (touchLocked) return
      if (fitWidth !== cover) {
        $settings.playerVideoAspect = cover ? 'fill' : 'auto'
      }
      showGestureOsd(cover ? 'Fill screen' : 'Fit video')
    },
    onSingleTap: () => {
      if (touchLocked) {
        showGestureOsd('Screen locked (tap Unlock)')
        return
      }
      toggleImmerse()
    },
    onCancelHold: () => {
      holdSpeed.cancelHold()
    }
  })

  function onMobileTouchStart (event) {
    if (miniplayer || SUPPORTS.isTV || !src || externalPlayback || touchLocked) return
    const rect = event.currentTarget.getBoundingClientRect()
    const res = touchGestures.onTouchStart(event.touches, rect)
    if (res.handled) event.preventDefault()
  }

  function onMobileTouchMove (event) {
    if (miniplayer || SUPPORTS.isTV || !src || externalPlayback || touchLocked) return
    const rect = event.currentTarget.getBoundingClientRect()
    const res = touchGestures.onTouchMove(event.touches, rect)
    if (res.handled) event.preventDefault()
  }

  function onMobileTouchEnd (event) {
    if (miniplayer || SUPPORTS.isTV || !src || externalPlayback || touchLocked) return
    const rect = event.currentTarget.getBoundingClientRect()
    const res = touchGestures.onTouchEnd(event.changedTouches, event.touches.length, rect)
    if (res.consumedClick) suppressMobileClickUntil = Date.now() + 450
    if (res.handled) event.preventDefault()
  }

  function handleMobilePlayerClick (event) {
    if (touchLocked) {
      showGestureOsd('Screen locked (tap Unlock)')
      return
    }
    if (Date.now() < suppressMobileClickUntil) return
    if (holdSpeed.consumeClick(event.currentTarget)) return
    toggleImmerse()
  }

  function handleMiniplayerClick (event) {
    if (holdSpeed.consumeClick(event.currentTarget)) return
    page.navigateTo(page.PLAYER)
  }

  let showKeybinds = false
  registerPlayerKeybinds({
    KeyX: {
      fn: () => !viewAnime && takePlayerScreenshot(),
      id: 'screenshot_monitor',
      icon: Camera,
      type: 'icon',
      desc: 'Take Screenshot (With Subtitles)'
    },
    KeyZ: {
      fn: () => !viewAnime && takePlayerScreenshot({ includeSubs: false }),
      id: 'screenshot_clean',
      icon: ScreenShare,
      type: 'icon',
      desc: 'Take Clean Screenshot (No Subtitles)'
    },
    KeyR: {
      fn: (e) => {
        if (viewAnime || SUPPORTS.isAndroid || externalPlayback) return
        if (e.shiftKey) toggleQuickRecord()
        else if (clipRecorderOpen) closeClipRecorder()
        else openClipRecorder()
      },
      id: 'clip_recorder',
      icon: Film,
      type: 'icon',
      desc: 'Clip & GIF Recorder (Shift: Mark Start/End)'
    },
    KeyK: {
      fn: () => !viewAnime && copyCurrentSubtitle(),
      id: 'copy_subtitle',
      icon: Copy,
      type: 'icon',
      desc: 'Copy Current Subtitle Line'
    },
    KeyU: {
      fn: () => {
        if (viewAnime || miniplayer || !orderedChapters.length) return
        if (episodeDrawerOpen && drawerTab === 'chapters') closeEpisodeDrawer()
        else openPlayerDrawer('chapters')
      },
      id: 'chapters_drawer',
      icon: Milestone,
      type: 'icon',
      desc: 'Toggle Chapters List'
    },
    KeyJ: {
      fn: () => !viewAnime && cycleAudioTrack(),
      id: 'cycle_audio',
      icon: ListMusic,
      type: 'icon',
      desc: 'Cycle Audio Track'
    },
    KeyT: {
      fn: () => !viewAnime && toggleSubtitlesVisibility(),
      id: 'toggle_subtitles',
      icon: CaptionsOff,
      type: 'icon',
      desc: 'Toggle Subtitles On / Off'
    },
    KeyD: {
      fn: (e) => {
        if (viewAnime || externalPlayback) return
        if (e.shiftKey) toggleCompareOriginal()
        else cycleShaderPreset()
      },
      id: 'cycle_shader',
      icon: Sparkles,
      type: 'icon',
      desc: 'Cycle Enhancement Preset (Shift: Compare Original)'
    },
    KeyG: {
      fn: () => !viewAnime && cycleAudioNorm(),
      id: 'cycle_night_mode',
      icon: Moon,
      type: 'icon',
      desc: 'Cycle Night Mode (Audio Leveling)'
    },
    KeyY: {
      fn: () => !viewAnime && cycleVideoAspect(),
      id: 'cycle_aspect',
      icon: Proportions,
      type: 'icon',
      desc: 'Cycle Zoom / Aspect Ratio'
    },
    Minus: {
      fn: (e) => {
        if (viewAnime || externalPlayback) return
        if (e.shiftKey) adjustSubtitleScale(-0.05)
        else adjustAudioDelay(-0.1)
      },
      id: 'audio_delay_down',
      icon: Minus,
      type: 'icon',
      desc: 'Audio Delay -0.1s (Shift: Smaller Subtitles)'
    },
    Equal: {
      fn: (e) => {
        if (viewAnime || externalPlayback) return
        if (e.shiftKey) adjustSubtitleScale(0.05)
        else adjustAudioDelay(0.1)
      },
      id: 'audio_delay_up',
      icon: Timer,
      type: 'icon',
      desc: 'Audio Delay +0.1s (Shift: Larger Subtitles)'
    },
    Digit9: {
      fn: () => !viewAnime && volume.adjust(-0.05, media),
      id: 'mpv_vol_down',
      icon: Volume1,
      type: 'icon',
      desc: 'Volume Down (Key 9)'
    },
    Digit0: {
      fn: () => !viewAnime && volume.adjust(0.05, media),
      id: 'mpv_vol_up',
      icon: Volume2,
      type: 'icon',
      desc: 'Volume Up (Key 0)'
    },
    PageUp: {
      fn: () => !viewAnime && jumpChapter(-1),
      id: 'prev_chapter',
      icon: SkipBack,
      type: 'icon',
      desc: 'Previous Chapter'
    },
    PageDown: {
      fn: () => !viewAnime && jumpChapter(1),
      id: 'next_chapter',
      icon: SkipForward,
      type: 'icon',
      desc: 'Next Chapter'
    },
    KeyI: {
      fn: () => !viewAnime && toggleStats(),
      icon: List,
      id: 'list',
      type: 'icon',
      desc: 'Toggle Playback Stats'
    },
    KeyO: {
      fn: () => { if (media?.media) modal.toggle(modal.ANIME_DETAILS, media.media) },
      icon: Eye,
      id: 'eye',
      type: 'icon',
      desc: 'Toggle Anime Details'
    },
    KeyE: {
      fn: () => {
        if (viewAnime || miniplayer || (!drawerEpisodes.length && !orderedChapters.length)) return
        if (episodeDrawerOpen && drawerTab === 'episodes') closeEpisodeDrawer()
        else openPlayerDrawer('episodes')
      },
      icon: ListOrdered,
      id: 'episode_drawer',
      type: 'icon',
      desc: 'Toggle Episode List'
    },
    KeyH: {
      fn: () => {
        if (!viewAnime) {
          resolvePrompt = false
          modal.toggle(modal.FILE_MANAGER)
        }
      },
      icon: SquarePen,
      id: 'squarepen',
      type: 'icon',
      desc: 'Toggle File Manager'
    },
    Backquote: {
      fn: () => !viewAnime && (showKeybinds = !showKeybinds),
      id: 'help_outline',
      icon: CircleHelp,
      type: 'icon',
      desc: 'Toggle Keybinds Overlay'
    },
    Space: {
      fn: event => !viewAnime && (syncplayActive ? playPause() : holdSpeed.handleKeyDown(event)),
      id: 'play_arrow',
      icon: Play,
      type: 'icon',
      desc: 'Play / Pause (Hold to Speed Up)'
    },
    KeyN: {
      fn: () => !viewAnime && playNext(),
      id: 'skip_next',
      icon: SkipForward,
      type: 'icon',
      desc: 'Next Episode'
    },
    KeyB: {
      fn: () => !viewAnime && playLast(),
      id: 'skip_previous',
      icon: SkipBack,
      type: 'icon',
      desc: 'Previous Episode'
    },
    KeyA: {
      fn: () => !viewAnime && ($settings.playerDeband = !$settings.playerDeband),
      id: 'deblur',
      icon: Contrast,
      type: 'icon',
      desc: 'Toggle Video Debanding'
    },
    KeyM: {
      fn: () => !viewAnime && volume.toggleMute() && volume.showTemporarily(),
      id: 'volume_off',
      icon: VolumeX,
      type: 'icon',
      desc: 'Toggle Mute'
    },
    KeyP: {
      fn: () => !viewAnime && !SUPPORTS.isTV && togglePopout(),
      id: 'picture_in_picture',
      icon: PictureInPicture2,
      type: 'icon',
      desc: 'Toggle Picture in Picture'
    },
    KeyF: {
      fn: () => !viewAnime && toggleFullscreen(),
      id: 'fullscreen',
      icon: Maximize,
      type: 'icon',
      desc: 'Toggle Fullscreen'
    },
    KeyS: {
      fn: () => !viewAnime && skip(),
      id: '+90',
      desc: 'Skip Intro / 90s'
    },
    KeyW: {
      fn: () => !viewAnime && toggleFitWidth(),
      id: 'fit_width',
      icon: Proportions,
      type: 'icon',
      desc: 'Toggle Fill Screen'
    },
    KeyC: {
      fn: () => !viewAnime && cycleSubtitles(),
      id: 'subtitles',
      icon: Captions,
      type: 'icon',
      desc: 'Cycle Subtitles'
    },
    KeyV: {
      fn: () => !viewAnime && volume.toggleGain(engine, media) && volume.showTemporarily(),
      id: 'toggle_gain',
      icon: SlidersVertical,
      type: 'icon',
      desc: 'Toggle Volume Boost'
    },
    KeyL: {
      fn: () => !viewAnime && triggerAbLoop('cycle'),
      id: 'ab_loop',
      desc: 'Cycle A-B Loop'
    },
    KeyQ: {
      fn: () => { if (!viewAnime && !externalPlayback) quickActionsOpen = !quickActionsOpen },
      id: 'quick_actions',
      desc: 'Quick Actions Overlay'
    },
    ContextMenu: {
      fn: () => { if (!viewAnime && !externalPlayback) quickActionsOpen = !quickActionsOpen },
      id: 'tv_menu_quick',
      desc: 'Quick Actions (Menu Key)'
    },
    MediaTrackNext: {
      fn: () => !viewAnime && playNext(),
      id: 'tv_next',
      desc: 'Next Episode (Remote)'
    },
    MediaTrackPrevious: {
      fn: () => !viewAnime && playLast(),
      id: 'tv_prev',
      desc: 'Previous Episode (Remote)'
    },
    ColorF0Red: {
      fn: () => !viewAnime && skip(),
      id: 'tv_red_skip',
      desc: 'Skip Intro (Remote Red)'
    },
    ColorF1Green: {
      fn: () => !viewAnime && cycleSubtitles(),
      id: 'tv_green_sub',
      desc: 'Cycle Subtitles (Remote Green)'
    },
    ColorF2Yellow: {
      fn: () => !viewAnime && cycleAudioTrack(),
      id: 'tv_yellow_audio',
      desc: 'Cycle Audio (Remote Yellow)'
    },
    ColorF3Blue: {
      fn: () => !viewAnime && cycleAudioNorm(),
      id: 'tv_blue_night',
      desc: 'Cycle Night Mode (Remote Blue)'
    },
    Enter: {
      fn: e => {
        if (!SUPPORTS.isTV || !immersed || viewAnime) return
        const active = document.activeElement
        if (active && active !== document.body && active !== document.documentElement) return
        e.stopImmediatePropagation()
        e.preventDefault()
        playPause()
      },
      id: 'tv_enter_play_pause',
      desc: 'Play/Pause (TV Remote OK)'
    },
    ArrowLeft: {
      fn: e => {
        if (viewAnime) return
        e.stopImmediatePropagation()
        e.preventDefault()
        rewind()
      },
      id: 'fast_rewind',
      icon: Rewind,
      type: 'icon',
      desc: 'Rewind'
    },
    ArrowRight: {
      fn: e => {
        if (viewAnime) return
        e.stopImmediatePropagation()
        e.preventDefault()
        forward()
      },
      id: 'fast_forward',
      icon: FastForward,
      type: 'icon',
      desc: 'Fast Forward'
    },
    ArrowUp: {
      fn: e => {
        if (viewAnime) return
        if (SUPPORTS.isTV && immersed && !quickActionsOpen && !externalPlayback) {
          e.stopImmediatePropagation()
          e.preventDefault()
          immersed = false
          resetImmerse()
          return
        }
        e.stopImmediatePropagation()
        e.preventDefault()
        volume.adjust(0.05, media)
      },
      id: 'volume_up',
      icon: Volume2,
      type: 'icon',
      desc: 'Volume Up'
    },
    ArrowDown: {
      fn: e => {
        if (viewAnime) return
        if (SUPPORTS.isTV && immersed && !quickActionsOpen && !externalPlayback) {
          e.stopImmediatePropagation()
          e.preventDefault()
          quickActionsOpen = true
          immersed = false
          return
        }
        e.stopImmediatePropagation()
        e.preventDefault()
        volume.adjust(-0.05, media)
      },
      id: 'volume_down',
      icon: Volume1,
      type: 'icon',
      desc: 'Volume Down'
    },
    BracketLeft: {
      fn: () => !viewAnime && !externalPlayback && !syncplayActive && setRate(Math.max(0.1, Number((playbackRate - 0.1).toFixed(1)))),
      id: 'history',
      icon: RotateCcw,
      type: 'icon',
      desc: 'Decrease Playback Speed'
    },
    BracketRight: {
      fn: () => !viewAnime && !externalPlayback && !syncplayActive && setRate(Math.min(16, Number((playbackRate + 0.1).toFixed(1)))),
      id: 'update',
      icon: RotateCw,
      type: 'icon',
      desc: 'Increase Playback Speed'
    },
    Backslash: {
      fn: () => !viewAnime && !externalPlayback && !syncplayActive && setRate(1),
      id: 'schedule',
      icon: RefreshCcw,
      type: 'icon',
      desc: 'Reset Playback Speed (1x)'
    },
    Comma: {
      fn: (e) => {
        if (viewAnime || document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') return
        if (e.shiftKey) setSubDelay(Number((Number(subDelay) - 0.1).toFixed(1)))
        else stepFrame(-1)
      },
      id: 'frame_prev_or_sub_delay',
      icon: ClockArrowDown,
      type: 'icon',
      desc: 'Previous Frame (Shift: Subtitle Delay -0.1s)'
    },
    Period: {
      fn: (e) => {
        if (viewAnime || document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') return
        if (e.shiftKey) setSubDelay(Number((Number(subDelay) + 0.1).toFixed(1)))
        else stepFrame(1)
      },
      id: 'frame_next_or_sub_delay',
      icon: ClockArrowUp,
      type: 'icon',
      desc: 'Next Frame (Shift: Subtitle Delay +0.1s)'
    }
  }, binds)

  function closeQuickActions () {
    if (!quickActionsOpen) return
    quickActionsOpen = false
    resetImmerse()
  }

  function immersePlayer () {
    if (emptyWatchStage || playerMenuOpen || quickActionsOpen || episodeDrawerOpen || seriesRateOpen || clipRecorderOpen || upNextVisible || tvCompatBanner) return
    if ((safeduration - currentTime) !== 0) {
      immersed = true
      immerseTimeout = undefined
    }
  }

  let immerseToken = 0
  let immerseMicroTimer = null
  function resetImmerse () {
    clearTimeout(immerseTimeout)
    clearTimeout(immerseMicroTimer)
    const token = ++immerseToken
    const scheduleHide = () => {
      if (!paused || miniplayer) {
        const activeSeconds = $phoneLayout ? 3.5 : 1.5
        immerseTimeout = setTimeout(() => {
          if (token === immerseToken) immersePlayer()
        }, (paused ? 5 : activeSeconds) * 1_000)
      }
    }
    // Fast path when controls are already shown: avoid allocating an extra 0ms setTimeout on every mousemove pixel.
    if (!immersed) {
      scheduleHide()
      return
    }
    const wasImmersed = immersed
    immerseMicroTimer = setTimeout(() => {
      immerseMicroTimer = null
      if (token !== immerseToken || wasImmersed !== immersed) return
      immersed = false
      scheduleHide()
    })
  }

  function toggleImmerse () {
    if (immersed) resetImmerse()
    else {
      clearTimeout(immerseTimeout)
      immersed = !immersed
    }
  }

  let canPlay = !!src
  function hideBuffering () {
    canPlay = !!src
    if (bufferTimeout) {
      clearTimeout(bufferTimeout)
      bufferTimeout = null
    }
    buffering = false
  }

  function showBuffering (skipCheck = false) {
    if (bufferTimeout) clearTimeout(bufferTimeout)
    bufferTimeout = setTimeout(() => {
      if (((skipCheck || engine.buffering || !engine.ready) && !externalPlayback) || (externalPlayback && !externalPlayerReady)) {
        buffering = true
        resetImmerse()
      }
    }, 150)
  }
  function syncVideoTime () {
    if (externalPlayback) return
    const next = getEffectiveTime()
    if (Number.isFinite(next) && next !== currentTime) currentTime = next
  }

  function syncMediaSessionPosition () {
    if (!navigator.mediaSession?.setPositionState) return
    const dur = Math.max(0, Number(safeduration) || 0)
    const pos = Math.max(0, Math.min(dur, getEffectiveTime()))
    // MediaSession.setPositionState rejects playbackRate === 0 with a TypeError; use playbackState for paused.
    const rate = Math.max(0.01, Number(playbackRate) || 1)
    try {
      navigator.mediaSession.playbackState = paused ? 'paused' : 'playing'
      navigator.mediaSession.setPositionState({ duration: dur, playbackRate: rate, position: pos })
    } catch (_) {}
  }

  // Update OS media session state only when duration, play/pause, or rate changes (not 60-144x/sec).
  $: if (safeduration >= 0) { void paused; void playbackRate; syncMediaSessionPosition() }

  // Freeze seekbar progress while controls are hidden in fullscreen so Chromium skips Seekbar layout/paint during playback.
  let seekbarProgress = 0
  $: if (!immersed || miniplayer || paused || wasPaused != null) {
    seekbarProgress = safeduration ? (currentTime / safeduration) * 100 : 0
  }
  $: updateAndroidMediaSession(media, !!src && !externalPlayback && ((((!$playPage && !SUPPORTS.isTV) || $page === page.PLAYER) && appActive) || $pictureInPicture), $page === page.PLAYER && !Object.keys($modal || {}).length, paused, safeduration, playbackRate, hasLast, hasNext)

  function updateAndroidMediaSession (np = media, active = !!src && !externalPlayback && ((((!$playPage && !SUPPORTS.isTV) || $page === page.PLAYER) && appActive) || $pictureInPicture), playerOnScreen = $page === page.PLAYER && !Object.keys($modal || {}).length, isPaused = paused, mediaDuration = safeduration, rate = playbackRate, last = hasLast, next = hasNext) {
    const liveTime = getEffectiveTime()
    ANDROID.setMediaSession?.({
      active,
      playerOnScreen,
      playing: active && !isPaused,
      title: np?.title || 'Shiru',
      subtitle: np?.media?.format === 'MOVIE' && (np.media?.episodes ?? 0) <= 1 ? 'The Movie' : [np?.episode === 0 || np?.episode ? `Episode ${np.episode}${np.media?.episodes ? ` of ${np.media.episodes}` : ''}` : '', np?.episodeTitle].filter(Boolean).join(' - ') || 'Watching',
      artwork: np?.artwork || np?.thumbnail || '',
      position: liveTime,
      duration: mediaDuration,
      playbackRate: rate || 1,
      hasLast: last,
      hasNext: next
    })
  }

  function syncAndroidViewport () {
    if (!SUPPORTS.isAndroid || !engineMounted) return
    const hasVideo = Boolean(src) && !externalPlayback && !emptyWatchStage
    const inPiP = $pictureInPicture
    if (!hasVideo) {
      engine.setViewport({ x: 0, y: 0, width: 0, height: 0, visible: false, mode: 'full', cornerRadius: 0 })
      return
    }
    if (inPiP) {
      engine.setViewport({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight, visible: true, mode: 'pip', cornerRadius: 0 })
      return
    }
    if (miniplayer) {
      if (SUPPORTS.isTV || miniplayerShelved || !viewportEl) {
        engine.setViewport({ x: 0, y: 0, width: 0, height: 0, visible: false, mode: 'mini', cornerRadius: 10 })
        return
      }
      const rect = viewportEl.getBoundingClientRect()
      const visible = rect.width > 4 && rect.height > 4 && !container?.closest?.('.invisible')
      engine.setViewport({
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        visible,
        mode: 'mini',
        cornerRadius: 10
      })
      return
    }
    const onPlayer = $page === page.PLAYER && !$modal[modal.TORRENT_MENU] && !$modal[modal.NOTIFICATIONS] && !$modal[modal.PROFILE] && !$modal[modal.MINIMIZE_PROMPT] && !$modal[modal.TRAILER]
    if (!onPlayer || !viewportEl) {
      engine.setViewport({ x: 0, y: 0, width: 0, height: 0, visible: false, mode: 'full', cornerRadius: 0 })
      return
    }
    const rect = viewportEl.getBoundingClientRect()
    engine.setViewport({
      x: rect.left,
      y: rect.top,
      width: rect.width || window.innerWidth,
      height: rect.height || window.innerHeight,
      visible: true,
      mode: 'full',
      cornerRadius: 0
    })
  }
  $: if (SUPPORTS.isAndroid && engineMounted) {
    void $page; void miniplayer; void miniplayerShelved; void $pictureInPicture; void emptyWatchStage; void src; void externalPlayback; void $modal
    requestAnimationFrame(syncAndroidViewport)
  }

  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', playPause)
    navigator.mediaSession.setActionHandler('pause', playPause)
    navigator.mediaSession.setActionHandler('nexttrack', playNext)
    navigator.mediaSession.setActionHandler('previoustrack', playLast)
    navigator.mediaSession.setActionHandler('seekforward', forward)
    navigator.mediaSession.setActionHandler('seekbackward', rewind)
  }
  let filler = null
  let recap = null
  let skipPrompt = false
  function skipResponse (skip) {
    skipPrompt = false
    if (skip) playNext()
    else autoPlay(true)
  }
  let resolvePrompt = false
  function resolveResponse (resolve) {
    resolvePrompt = false
    if (resolve) modal.open(modal.FILE_MANAGER)
    else autoPlay(true)
  }
  // A prompt (the unknown-file or the skip question) covers Previous, Play and Next in the middle, so they hide under it; on a TV the
  // focus left on the player is let go, so the remote's first press lands on the prompt's first button (review of 4 Dec).
  $: promptCovers = (resolvePrompt || skipPrompt) && !miniplayer
  $: if (promptCovers && SUPPORTS.isTV) releasePlayerFocus()
  function releasePlayerFocus () {
    const active = /** @type {HTMLElement | null} */ (document.activeElement)
    if (active && container?.contains(active) && !active.closest('.player-prompt')) active.blur()
  }
  let buffer = 0
  TORRENT.onProgress(progress => {
    buffer = progress * 100
  })

  let currentSkippable = null
  $: currentSkippable && $settings.playerSkip && !syncplayActive && skip(true)
  function checkSkippableChapters () {
    const current = chapters?.findChapter(currentTime)
    currentSkippable = current ? chapters?.isChapterSkippable(current) : null
  }

  let completed = false
  let offlineThresholdHandled = false

  function completionThreshold () {
    const threshold = (Number($settings.playerAutocompleteThreshold) || 85) / 100
    return externalPlayerReady && threshold > 0.7 ? 0.7 : threshold // accommodates skipping op/ed in external player.
  }

  function checkCompletion () {
    if (!completed || !offlineThresholdHandled) {
      checkCompletionByTime(currentTime, safeduration)
    }
  }

  function checkCompletionByTime (currentTime, safeduration) {
    const threshold = completionThreshold()
    if (safeduration && currentTime && (engine.ready || externalPlayerReady) && (currentTime >= safeduration * threshold)) {
      if (!offlineThresholdHandled && media?.media?.id && media?.episode != null) {
        offlineThresholdHandled = true
        cleanupWatchedOfflineEpisode(media.media.id, media.episode).catch(() => {})
        smartPrefetchNextEpisodes({
          anilistId: media.media.id,
          afterEpisode: media.episode,
          episodes: $remoteLibraryEpisodes || [],
          title: media?.media?.title?.userPreferred || media?.title || '',
          maxCount: Number($settings.smartPrefetchCount) || 2
        }).catch(() => {})
      }
      if (!completed && $settings.playerAutocomplete && (media?.media?.episodes || (media?.media?.nextAiringEpisode?.episode >= (media.episodeRange?.last || media.episode)))) {
        debug(`Marking current episode as completed as it has met the ${$settings.playerAutocompleteThreshold}% threshold.`)
        completed = true
        externalPlayerReady = false
        const _media = media.episodeRange ? structuredClone(media) : media
        if (media.episodeRange) _media.episode = media.episodeRange.last
        Helper.updateEntry(_media)
        if (externalPlayback) tryPlayNext()
      }
    }
  }
  function checkError (detail) {
    // nothing is playing... skip showing a toast.
    if (!current || !src) {
      debug('Ignoring playback error after playback was cleared.', detail)
      return
    }
    const err = detail || { code: 'unknown', message: 'Unknown playback error' }
    let toastId
    switch (err.code) {
      case 'network':
        debug('A network error caused playback to fail part-way.', err)
        toastId = toast.error('The video stopped loading', {
          raw: err,
          description: 'Close this message to try again.',
          duration: Infinity,
          onDismiss: () => {
            errorToasts.delete(toastId)
            reloadCurrent()
          }
        })
        break
      case 'decode':
        debug('Playback was aborted due to a decode or corruption error.', err)
        toastId = toast.error('This video stopped playing', {
          raw: err,
          description: 'Part of the file is damaged. Close this message to try again.',
          duration: Infinity,
          onDismiss: () => {
            errorToasts.delete(toastId)
            reloadCurrent()
          }
        })
        break
      case 'unsupported':
      case 'init':
        debug('The video could not be loaded.', err)
        errorToasts.add(toast.error('This video cannot be played', {
          raw: err,
          description: err.code === 'init'
            ? (err.message || 'The built-in libmpv engine could not start.')
            : 'It could not be loaded, or its format is not supported. Try another one, or turn off "Play the best one without asking" in Settings → Extensions.',
          duration: 30_000
        }))
        break
      default:
        debug('An unknown video playback error occurred.', err)
        break
    }
    if (toastId) errorToasts.add(toastId)
  }

  function handleSeekbarKey (e) {
    if (e.key === 'ArrowLeft') {
      e.stopPropagation()
      e.stopImmediatePropagation()
      e.preventDefault()
      rewind()
    } else if (e.key === 'ArrowRight') {
      e.stopPropagation()
      e.stopImmediatePropagation()
      e.preventDefault()
      forward()
    } else if (e.key === 'ArrowDown') {
      // This player's own Fullscreen button: the first one in the page was the small player's, hidden (TV walk of 3 Dec).
      let el = e.currentTarget
      let fullscreen = null
      while (el && !(fullscreen = el.querySelector?.('[data-name=\'toggleFullscreen\']'))) el = el.parentElement
      // Fullscreen is hidden while an external player is on, so Down goes to the More menu instead; with neither shown, the normal arrow move happens (review of 4 Dec).
      const shown = node => !!node && (node.checkVisibility ? node.checkVisibility() : node.offsetParent !== null)
      const more = el?.querySelector?.('.bottom .nd-trigger-wrap')
      const target = shown(fullscreen) ? fullscreen : shown(more) ? more : null
      if (!target) return
      e.stopPropagation()
      e.stopImmediatePropagation()
      e.preventDefault()
      target.focus()
    }
  }

  // A TV remote's Left on the bottom row's first button stays there: it jumped up to the seek bar, and the next Left then moved the
  // video back (review of 4 Dec).
  function handleBottomRowKey (e) {
    if (!SUPPORTS.isTV || miniplayer || e.key !== 'ArrowLeft') return
    const shown = node => node.checkVisibility ? node.checkVisibility() : node.offsetParent !== null
    const first = Array.from(e.currentTarget.querySelectorAll('a[href], button:not([disabled]):not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"]):not([disabled])')).find(shown)
    if (!first || e.target !== first) return
    e.preventDefault()
    e.stopPropagation()
  }

  let fileInput
  async function handleFile (event) {
    const file = event.target.files[0]
    if (!file) return
    if (!subRx.test(file.name)) return toast.error('Not a subtitle file')
    try {
      const content = await file.text()
      if (!content?.trim()) return toast.error('Not a subtitle file')
      userPickedSub = true
      lastExternalSub = { content, name: file.name }
      await engine.addExternalSubtitle({ content, name: file.name }, true)
      toast.success('Subtitles added')
    } catch {
      toast.error('Not a subtitle file')
    } finally {
      if (event.target) event.target.value = ''
    }
  }

  onMount(() => {
    refreshPlayerShaderInventory()
    let destroyed = false
    let mediaActionListener
    let appStateListener
    let viewportResizeObserver

    const onLoadedMetadata = () => {
      if (destroyed) return
      if (Number.isFinite(engine.duration) && engine.duration > 0) {
        duration = engine.duration
        if (isTranscodedStream && transcodeBaseTime === 0 && engine.duration > 60) {
          transcodeFullDuration = engine.duration
        }
      }
      if (engine.videoWidth > 0 && engine.videoHeight > 0) {
        videoAspect = `${engine.videoWidth} / ${engine.videoHeight}`
        videoHeightPx = engine.videoHeight
      }
      videoTracks = engine.tracks.video
      audioTracks = engine.tracks.audio
      subTracks = engine.tracks.sub
      activeSubId = engine.activeSubId
      const effectiveDuration = (Number.isFinite(engine.duration) && engine.duration > 0) ? engine.duration : safeduration
      syncVideoTime()
      syncMediaSessionPosition()
      hideBuffering()
      checkAudio()
      flushPendingSidecarSubs(current)
      syncplayOnMetadata()
      thumbnails.start()
      chapters?.load(current, effectiveDuration)
      autoPlay()
      checkSubtitle()
      restoreShowSubtitleDelay()
      loadAnimeProgress()
      syncAndroidViewport()
    }
    const onDurationChange = ({ detail }) => {
      if (destroyed) return
      if (Number.isFinite(detail?.duration) && detail.duration > 0) duration = detail.duration
    }
    const onTimeUpdate = () => {
      if (destroyed) return
      syncVideoTime()
      checkCompletion()
      checkSkippableChapters()
      checkUpNextOverlay()
      syncplayTimeTick()
    }
    const onPlay = () => {
      if (destroyed) return
      paused = false
      ended = false
      syncVideoTime()
      updatew2g({ type: 'play' })
      syncMediaSessionPosition()
      if (SUPPORTS.isAndroid && !SUPPORTS.isTV && media?.media?.id) {
        const showName = media.title || media.media?.title?.userPreferred || ''
        ANDROID.updateResumeShortcut?.({
          mediaId: media.media.id,
          title: showName,
          episode: media.episode ?? 1
        }).catch?.(() => {})
      }
    }
    const onPlaying = () => {
      if (destroyed) return
      hideBuffering()
      syncMediaSessionPosition()
    }
    const onPause = () => {
      if (destroyed) return
      // Drop stale delayed async `pause` callbacks emitted from a brief seekbar click-scrub once playback resumed.
      if (localSync.shouldIgnoreStalePause(paused)) return
      paused = true
      immersed = false
      syncVideoTime()
      updatew2g({ type: 'pause' })
      holdSpeed.stopHold()
      saveAnimeProgress()
      flushRemoteProgressPush().catch(() => {})
      if (media?.media?.id) {
        publishPlaybackHandoff({
          mediaId: media.media.id,
          episode: media.episode ?? 1,
          title: media.title || media.media?.title?.userPreferred || '',
          currentTime: getEffectiveTime(),
          duration: safeduration || 0,
          paused: true
        }).catch(() => {})
      }
      syncMediaSessionPosition()
    }
    const onSeeked = () => {
      if (destroyed) return
      ended = engine.ended
      syncVideoTime()
      updatew2g({ type: 'seeked' })
      syncMediaSessionPosition()
      updateAndroidMediaSession()
    }
    const onRateChange = () => {
      if (destroyed) return
      playbackRate = engine.playbackRate
      syncMediaSessionPosition()
    }
    const onBuffering = ({ detail }) => {
      if (destroyed) return
      if (detail?.buffering) showBuffering(true)
      else hideBuffering()
    }
    const onEnded = () => {
      if (destroyed) return
      ended = true
      paused = true
      syncVideoTime()
      holdSpeed.stopHold()
      tryPlayNext()
    }
    const onTracksChange = () => {
      if (destroyed) return
      videoTracks = engine.tracks.video
      audioTracks = engine.tracks.audio
      subTracks = engine.tracks.sub
      activeSubId = engine.activeSubId
      checkSubtitle()
    }
    const onChaptersChange = ({ detail }) => {
      if (destroyed) return
      if (Array.isArray(detail) && detail.length) chapters?.setEmbedded(detail)
    }
    const onEngineError = ({ detail }) => {
      if (destroyed) return
      checkError(detail)
    }

    const onVideoResize = ({ detail }) => {
      if (destroyed) return
      const w = Number(detail?.videoWidth) || 0
      const h = Number(detail?.videoHeight) || 0
      if (w > 0 && h > 0) {
        videoAspect = `${w} / ${h}`
        videoHeightPx = h
      }
    }
    const onMiniplayerAction = ({ detail }) => {
      if (destroyed) return
      const action = detail?.action
      if (action === 'expand') {
        if (modal.exists(modal.ANIME_DETAILS)) modal.close(modal.ANIME_DETAILS)
        if (modal.exists(modal.TORRENT_MENU)) modal.close(modal.TORRENT_MENU)
        page.navigateTo(page.PLAYER)
      } else if (action === 'close') {
        unload(null, null, true)
        onSyncplayPlayerUnload()
        if ($page === page.PLAYER) page.navigateTo(page.HOME)
      }
    }
    const engineListeners = [
      ['loadedmetadata', onLoadedMetadata],
      ['videoresize', onVideoResize],
      ['durationchange', onDurationChange],
      ['timeupdate', onTimeUpdate],
      ['play', onPlay],
      ['playing', onPlaying],
      ['pause', onPause],
      ['seeked', onSeeked],
      ['ratechange', onRateChange],
      ['buffering', onBuffering],
      ['ended', onEnded],
      ['trackschange', onTracksChange],
      ['chapterschange', onChaptersChange],
      ['error', onEngineError],
      ['miniplayer-action', onMiniplayerAction]
    ]
    for (const [evName, fn] of engineListeners) engine.addEventListener(evName, fn)

    // Wire sidecar subtitle files discovered by WebTorrent / localFileServer into libmpv.
    const textDecoder = new TextDecoder()
    TORRENT.onSubtitles((subFile) => {
      if (destroyed || !subFile?.data) return
      try {
        const content = typeof subFile.data === 'string' ? subFile.data : textDecoder.decode(subFile.data)
        const item = { content, name: subFile.name || 'Subtitle.ass' }
        if (engine.ready) {
          engine.addExternalSubtitle(item, false).catch(() => {})
        } else {
          pendingSidecarSubs.push(item)
        }
      } catch {}
    })

    const clipboardSubs = attachClipboardSubtitles(async (source, select = true) => {
      if (destroyed || !src || externalPlayback) return
      userPickedSub = true
      if (typeof source?.content === 'string' && source.content.trim()) {
        lastExternalSub = { content: source.content, name: source.name || 'Clipboard.srt' }
      }
      await engine.addExternalSubtitle(source, select)
      toast.success('Subtitles added')
    })

    engineMountPromise = Promise.resolve(engine.mount(viewportEl, { canvasId: 'shiru-mpv-canvas' })).then(() => {
      if (destroyed) return
      engineMounted = true
      syncAndroidViewport()
      refreshAudioDevices()
    }).catch((err) => {
      debug('libmpv mount failed:', err)
    })
    let unsubClipProgress = null
    if (!SUPPORTS.isAndroid) {
      MPV.checkSubSync().then((res) => {
        if (!destroyed && res?.available) subSyncTool = res.tool || 'auto'
      }).catch(() => {})
      refreshClipEngineState()
      unsubClipProgress = MPV.onClipEngineProgress((p) => {
        if (destroyed || !p || typeof p !== 'object') return
        if (p.state === 'downloading' || p.state === 'installing') {
          clipEngineInstalling = true
          clipEnginePercent = Number(p.percent) || 0
        } else if (p.state === 'ready') {
          clipEngineInstalling = false
          clipEngineInstalled = true
          clipEnginePercent = 100
          clipEngineError = ''
        } else if (p.state === 'removed') {
          clipEngineInstalling = false
          clipEngineInstalled = false
          clipEnginePercent = 0
        } else if (p.state === 'error') {
          clipEngineInstalling = false
          clipEngineError = p.error || 'Download failed.'
        }
      })
    }

    if (SUPPORTS.isAndroid && typeof ResizeObserver !== 'undefined' && viewportEl) {
      viewportResizeObserver = new ResizeObserver(() => syncAndroidViewport())
      viewportResizeObserver.observe(viewportEl)
    }
    window.addEventListener('shiru-miniplayer-layout', syncAndroidViewport)
    window.addEventListener('resize', syncAndroidViewport)

    ANDROID.onAppStateChange?.(isActive => {
      appActive = isActive
      syncAndroidViewport()
    })?.then?.(listener => {
      if (destroyed) listener?.remove()
      else appStateListener = listener
    })
    ANDROID.onMediaAction?.((action, position) => {
      if (!src || externalPlayback) return
      if (action === 'last') playLast()
      else if (action === 'next') playNext()
      else if (action === 'rewind') rewind()
      else if (action === 'forward') forward()
      else if (action === 'toggle') playPause()
      else if (action === 'stop') { if (!paused) playPause() }
      else if (action === 'seek' && isValidNumber(position)) {
        seekTo(Math.max(0, Math.min(safeduration || position, position)), 'exact')
        updateAndroidMediaSession()
      } else if ((action === 'play' && paused) || (action === 'pause' && !paused)) playPause()
    })?.then?.(listener => {
      if (destroyed) listener?.remove()
      else mediaActionListener = listener
    })
    const unsubTvCast = onTvCastPlayerCommand(({ command, payload }) => {
      if (!src || externalPlayback) return
      if (command === 'toggle') playPause()
      else if (command === 'play') setPaused(false)
      else if (command === 'pause') setPaused(true)
      else if (command === 'next') playNext()
      else if (command === 'prev') playLast()
      else if (command === 'stop') { setPaused(true); page.navigateTo(page.HOME) }
      else if (command === 'seek' && Number.isFinite(Number(payload?.position))) seekTo(Number(payload.position))
      else if (command === 'seekRelative' && Number.isFinite(Number(payload?.delta))) seek(Number(payload.delta))
      else if (command === 'mute') volume.toggleMute()
      else if (command === 'volume' && Number.isFinite(Number(payload?.delta))) volume.adjust(Number(payload.delta) / 100, media)
      else if (command === 'subtitles') cycleSubtitles()
      else if (command === 'audioTrack') cycleAudioTrack()
      else if (command === 'menu') {
        if (quickActionsOpen) closeQuickActions()
        else quickActionsOpen = true
      }
    })
    const onOverlayEscape = (e) => {
      const target = e.target
      const inEditable = target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (clipRecorderOpen && (e.key === 'Escape' || (!inEditable && e.code === 'KeyR' && !e.shiftKey))) {
        e.preventDefault()
        e.stopImmediatePropagation()
        closeClipRecorder()
        return
      }
      if (seriesRateOpen && e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        closeSeriesRatingScreen()
        return
      }
      if (episodeDrawerOpen && (e.key === 'Escape' || (!inEditable && (e.code === 'KeyE' || e.code === 'KeyU')))) {
        e.preventDefault()
        e.stopImmediatePropagation()
        closeEpisodeDrawer()
        return
      }
      if (quickActionsOpen && (e.key === 'Escape' || (!inEditable && e.code === 'KeyQ') || e.key === 'ContextMenu')) {
        e.preventDefault()
        e.stopImmediatePropagation()
        closeQuickActions()
      }
    }
    window.addEventListener('keydown', onOverlayEscape, true)
    const unregQuickActionsBack = registerBackOverlay(() => {
      if (clipRecorderOpen) {
        closeClipRecorder()
        return true
      }
      if (seriesRateOpen) {
        closeSeriesRatingScreen()
        return true
      }
      if (episodeDrawerOpen) {
        closeEpisodeDrawer()
        return true
      }
      if (quickActionsOpen) {
        closeQuickActions()
        return true
      }
      if (lobbyPanelOpen) {
        lobbyPanelOpen = false
        return true
      }
      if (syncplayDrawerOpen) {
        syncplayDrawerOpen = false
        return true
      }
      if ($stats) {
        toggleStats()
        return true
      }
      return false
    })
    const onPlayerActivityKeydown = () => {
      if ($page === page.PLAYER && !miniplayer && !emptyWatchStage && !immersed && (!$modal || !modal.length)) resetImmerse()
    }
    window.addEventListener('keydown', onPlayerActivityKeydown)
    const healthInterval = setInterval(() => { checkPlaybackHealth() }, 5_000)
    healthInterval.unref?.()
    return () => {
      destroyed = true
      unsubClipProgress?.()
      window.removeEventListener('keydown', onOverlayEscape, true)
      window.removeEventListener('keydown', onPlayerActivityKeydown)
      unregQuickActionsBack()
      clearInterval(healthInterval)
      clearUpNext()
      clearSleepTimer()
      localPlaybackSnapshot.set(null)
      if (SUPPORTS.isAndroid && engineMounted) engine.setScreenBrightness(-1).catch(() => {})
      unsubTvCast()
      for (const [evName, fn] of engineListeners) engine.removeEventListener(evName, fn)
      TORRENT.offSubtitles?.()
      clipboardSubs.destroy()
      viewportResizeObserver?.disconnect()
      window.removeEventListener('shiru-miniplayer-layout', syncAndroidViewport)
      window.removeEventListener('resize', syncAndroidViewport)
      clearTimeout(gestureOsdTimer)
      clearTimeout(brightnessHudTimer)
      clearTimeout(seekFeedbackTimer)
      touchGestures.destroy()
      flushRemoteProgressPush().catch(() => {})
      appStateListener?.remove()
      mediaActionListener?.remove()
      ANDROID.setMediaSession?.({ active: false })
    }
  })
</script>

<svelte:window on:shiru-window-focus={(e) => autoPopout(e.detail)} />
<div class='player-workspace w-full h-full d-flex overflow-hidden position-relative' class:miniplayer>
<div
  class='player flex-1 mw-0 h-full d-flex flex-column overflow-hidden position-relative'
  class:ratio-16-9={!canPlay || !src || externalPlayback}
  class:pointer={miniplayer}
  class:rounded-top-10={miniplayer}
  class:miniplayer
  class:pip={$pictureInPicture && !SUPPORTS.isAndroid}
  class:immersed={immersed && !emptyWatchStage}
  class:buffering={($page === page.PLAYER || miniplayer) && buffering && !emptyWatchStage}
  class:fitWidth
  bind:this={container}
  role='none'
  on:mousemove={resetImmerse}
  on:keypress={resetImmerse}
  on:keydown={resetImmerse}
  on:mouseleave={immersePlayer}
  on:wheel={handleWheel}
  on:dragenter={onPlayerDragEnter}
  on:dragover={onPlayerDragOver}
  on:dragleave={onPlayerDragLeave}
  on:drop={onPlayerDrop}>
  {#if showKeybinds && !miniplayer}
    <div class='position-absolute bg-tp w-full h-full z-10 font-size-12 p-20 d-flex align-items-center justify-content-center' on:pointerup|self={() => (showKeybinds = false)} tabindex='-1' data-focus-keep-bg role='button'>
      <Keybinds let:prop={item} autosave={true} clickable={true}>
        {#if item?.type}
          <div class='bind icon' title={item?.desc} style='pointer-events: all !important;'>
            {#if item?.icon}
              <svelte:component this={item.icon} size='2rem' />
            {/if}
          </div>
        {:else}
          <div class='bind font-weight-normal' title={item?.desc} style='pointer-events: all !important;'>{item?.id || ''}</div>
        {/if}
      </Keybinds>
    </div>
  {/if}
  <div
    class='mpv-viewport position-absolute h-full w-full'
    style:--mpv-aspect={videoAspect}
    bind:this={viewportEl}
    use:pictureInPicture={{ engine, paused }}
    use:holdSpeed={{ engine, src, externalPlayback: externalPlayback || syncplayActive, miniplayer }}
    use:thumbnails={{ engine, current, safeduration, externalPlayback, buffer }}>
    <canvas id='shiru-mpv-canvas' class='mpv-canvas w-full h-full' class:d-none={SUPPORTS.isAndroid} />
  </div>
  <div class='buffering-position position-absolute top-0 left-0 w-full h-full d-none align-items-center justify-content-center pointer-events-none z-10' class:d-flex={SUPPORTS.isAndroid && $pictureInPicture}>
    <div class='bufferingDisplay'><Spinner size='48px' /></div>
  </div>
  <Stats {engine} {paused} {miniplayer} {current} {playableFiles} {playFile} />
  <SyncplayOverlay mode='osd' bind:open={syncplayDrawerOpen} {miniplayer} {isFullscreen} bind:unreadCount={syncplayUnread} />
  <ManagerModal playing={current} files={playableFiles} {playFile} />
  {#if emptyWatchStage}
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
    <div class='empty-stage' class:drop-active={playerDragDepth > 0 && canDropVideoInPlayer} on:click|stopPropagation>
      {#if syncplayActive}
        <div
          class='empty-drop-card'
          role='button'
          tabindex='0'
          on:click={handleEmptyPickVideo}
          on:keydown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); handleEmptyPickVideo() } }}
        >
          <h2 class='empty-drop-title'>
            {playerDragDepth > 0 ? 'Drop video file to play' : 'Open a video file'}
          </h2>
          <p class='empty-drop-sub'>
            Drop a video file here, or pick one below.
          </p>
          <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
          <div class='empty-drop-actions' on:click|stopPropagation>
            <button type='button' class='ui-btn ui-btn-primary empty-btn' disabled={openingEmptyFile} on:click={handleEmptyPickVideo}>
              <FolderOpen size='1.55rem' />
              <span>{openingEmptyFile ? 'Opening…' : 'Choose video file'}</span>
            </button>
            <button data-focus-tier='pill' type='button' class='empty-btn empty-btn-sec' class:active={emptyLibraryOpen} on:click={() => { emptyLibraryOpen = !emptyLibraryOpen }}>
              <Library size='1.55rem' />
              <span>Pick from Library</span>
            </button>
          </div>

          {#if emptyPeerMatch}
            <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
            <div class='empty-peer-match' on:click|stopPropagation>
              <div class='empty-peer-copy'>
                <span class='empty-peer-label'>{emptyPeerMatch.label}</span>
                <span class='empty-peer-name text-truncate' title={emptyPeerMatch.candidate.name}>{emptyPeerMatch.candidate.name}</span>
              </div>
              <button type='button' class='ui-btn ui-btn-primary empty-peer-btn' disabled={openingEmptyFile} on:click={() => handleEmptyOpenCandidate(emptyPeerMatch.candidate)}>
                <Play size='1.35rem' /><span>Open</span>
              </button>
            </div>
          {/if}

          {#if emptyLibraryOpen}
            <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
            <div class='empty-library' on:click|stopPropagation>
              <div class='empty-lib-search-row'>
                <Search size='1.4rem' class='empty-lib-ico' />
                <input
                  type='text'
                  class='form-control bg-dark-very-light empty-lib-input'
                  placeholder='Filter downloaded episodes…'
                  bind:value={emptyLibraryQuery}
                  autocomplete='off'
                />
              </div>
              <div class='empty-lib-list'>
                {#if filteredEmptyLibrary.length}
                  {#each filteredEmptyLibrary as item (item.id)}
                    <button data-focus-tier='flat' type='button' class='empty-lib-row' disabled={openingEmptyFile} on:click={() => handleEmptyOpenCandidate(item)}>
                      <span class='empty-lib-title text-truncate'>
                        {#if item.title}{item.title}{#if item.episode != null} · Ep {item.episode}{/if}{:else}{item.name}{/if}
                      </span>
                      {#if item.title}
                        <span class='empty-lib-sub text-truncate'>{item.name}</span>
                      {/if}
                    </button>
                  {/each}
                {:else}
                  <div class='empty-lib-empty'>{emptyLocalEpisodes.length ? 'No matching episodes.' : 'No downloaded episodes in Library yet.'}</div>
                {/if}
              </div>
            </div>
          {/if}
        </div>
      {:else if lobbyActive}
        <div class='empty-drop-card empty-lobby-card'>
          <h2 class='empty-drop-title'>
            {#if lobbyIsHost}
              {playerDragDepth > 0 ? 'Drop video file to play or share' : 'Pick an episode to watch together'}
            {:else if playerDragDepth > 0}
              Drop a video file to open your own copy
            {:else if $directShareStatus.role === 'guest' && $directShareStatus.state === 'connecting'}
              Connecting to the host's video…
            {:else if $directShareStatus.role === 'guest' && $directShareStatus.state === 'failed'}
              Could not stream from the host
            {:else}
              Waiting for the host
            {/if}
          </h2>
          {#if !lobbyIsHost}
            <p class='empty-drop-sub'>
              {#if $directShareStatus.role === 'guest' && $directShareStatus.state === 'failed'}
                {$directShareStatus.error || 'Could not connect to the host. Retry or open your own copy below.'}
              {:else if $directShareStatus.role === 'guest' && $directShareStatus.state === 'connecting' && $directShareStatus.file?.name}
                Connecting to {$directShareStatus.file.name}…
              {:else}
                The host's episode will start automatically, or open your own copy to stay in sync.
              {/if}
            </p>
          {/if}
          <div class='empty-drop-actions'>
            {#if lobbyIsHost}
              <button type='button' class='ui-btn ui-btn-primary empty-btn' on:click={() => page.navigateTo(page.TORRENT_MANAGER)}>
                <Library size='1.55rem' /><span>Browse Library</span>
              </button>
              <button data-focus-tier='pill' type='button' class='empty-btn empty-btn-sec' on:click={() => page.navigateTo(page.SEARCH)}>
                <Search size='1.55rem' /><span>Search anime</span>
              </button>
              {#if !SUPPORTS.isAndroid}
                <button data-focus-tier='pill' type='button' class='empty-btn empty-btn-sec' disabled={openingEmptyFile} on:click={handleLobbyPickLocalVideo}>
                  <Film size='1.55rem' /><span>Open local file</span>
                </button>
                <button data-focus-tier='pill' type='button' class='empty-btn empty-btn-sec' on:click={shareLocalVideoInLobby}>
                  <FolderOpen size='1.55rem' /><span>Share video file</span>
                </button>
              {/if}
            {:else}
              {#if $directShareStatus.role === 'guest' && $directShareStatus.state === 'failed'}
                <button type='button' class='ui-btn ui-btn-primary empty-btn' on:click={retryDirectShareInLobby}>
                  <RefreshCcw size='1.55rem' /><span>Retry stream</span>
                </button>
              {:else if lobbyHostHasCopy && ($directShareStatus.state === 'available' || lobbyUseOwnCopy)}
                <button type='button' class='ui-btn ui-btn-primary empty-btn' on:click={switchToHostCopyInLobby}>
                  <Play size='1.55rem' /><span>{$directShareStatus.file ? 'Stream from host' : "Use host's copy"}</span>
                </button>
              {/if}
              {#if !SUPPORTS.isAndroid}
                <button data-focus-tier='pill' type='button' class='empty-btn empty-btn-sec' disabled={openingEmptyFile} on:click={handleLobbyPickLocalVideo}>
                  <FolderOpen size='1.55rem' /><span>{openingEmptyFile ? 'Opening…' : 'Open local file'}</span>
                </button>
              {/if}
              <button data-focus-tier='pill' type='button' class='empty-btn empty-btn-sec' class:active={emptyLibraryOpen} on:click={() => { emptyLibraryOpen = !emptyLibraryOpen }}>
                <Library size='1.55rem' /><span>Pick from Library</span>
              </button>
            {/if}
            <button data-focus-tier='pill' type='button' class='empty-btn empty-btn-sec' on:click={inviteLobby}>
              <UserPlus size='1.55rem' /><span>Copy invite</span>
            </button>
          </div>
          {#if lobbyPeerMatch}
            <div class='empty-peer-match'>
              <div class='empty-peer-copy'>
                <span class='empty-peer-label'>{lobbyPeerMatch.label}</span>
                <span class='empty-peer-name text-truncate' title={lobbyPeerMatch.candidate.name}>{lobbyPeerMatch.candidate.name}</span>
              </div>
              <button type='button' class='ui-btn ui-btn-primary empty-peer-btn' disabled={openingEmptyFile} on:click={() => handleEmptyOpenCandidate(lobbyPeerMatch.candidate)}>
                <Play size='1.35rem' /><span>Use local copy</span>
              </button>
            </div>
          {/if}
          {#if emptyLibraryOpen}
            <div class='empty-library'>
              <div class='empty-lib-search-row'>
                <Search size='1.4rem' class='empty-lib-ico' />
                <input
                  type='text'
                  class='form-control bg-dark-very-light empty-lib-input'
                  placeholder='Filter downloaded episodes…'
                  bind:value={emptyLibraryQuery}
                  autocomplete='off'
                />
              </div>
              <div class='empty-lib-list'>
                {#if filteredEmptyLibrary.length}
                  {#each filteredEmptyLibrary as item (item.id)}
                    <button data-focus-tier='flat' type='button' class='empty-lib-row' disabled={openingEmptyFile} on:click={() => handleEmptyOpenCandidate(item)}>
                      <span class='empty-lib-title text-truncate'>
                        {#if item.title}{item.title}{#if item.episode != null} · Ep {item.episode}{/if}{:else}{item.name}{/if}
                      </span>
                      {#if item.title}
                        <span class='empty-lib-sub text-truncate'>{item.name}</span>
                      {/if}
                    </button>
                  {/each}
                {:else}
                  <div class='empty-lib-empty'>{emptyLocalEpisodes.length ? 'No matching episodes.' : 'No downloaded episodes in Library yet.'}</div>
                {/if}
              </div>
            </div>
          {/if}
          {#if $directShareStatus.role === 'host' || ($directShareStatus.role === 'guest' && $directShareStatus.state !== 'available')}
            <div class='empty-direct-notice' role='note'>
              <TriangleAlert size='1.45rem' class='empty-direct-warn-ico' aria-hidden='true' />
              <span>{DIRECT_SHARE_NOTICE_BODY}</span>
            </div>
          {/if}
        </div>
      {/if}
    </div>
  {/if}
  <div bind:this={topBarEl} class='top z-40 top-bar-grid' class:has-top-title={$settings.playerTitleTop && (!SUPPORTS.isAndroid || !$pictureInPicture)} class:player-menu-open={playerMenuOpen}>
    {#if $settings.playerTitleTop && (!SUPPORTS.isAndroid || !$pictureInPicture)}
      <div class='stats pl-20 top-title-slot mw-0'>
        <div class='font-weight-bold overflow-hidden text-truncate font-scale-23'>
          {#if media?.title}
            {media?.title}
          {:else if media?.media?.title} <!-- useful when a torrent is EXTREMELY slow at loading... -->
            {anilistClient.title(media?.media)}
          {:else if current}
            {AnimeResolver.cleanFileName(current?.name)}
          {/if}
        </div>
        <div class='font-weight-normal overflow-hidden text-truncate text-muted font-scale-16'>
          {#if (media?.episode === 0 || media?.episode) && media?.media?.episodes !== 1 && media?.media?.format !== 'MOVIE' && (!media?.episodeTitle || !new RegExp(`(?<![\\d.])${media.episode}(?![\\d.])`).test(media.episodeTitle))}
            {@const maxEpisodes = getMediaMaxEp(media.media) - (media.zeroEpisode ? 1 : 0)}
            Episode {media.episodeRange ? `${media.episodeRange.first} ~ ${media.episodeRange.last}` : media.episode}
            {#if maxEpisodes && (Number(maxEpisodes) > 1)} of {maxEpisodes}{:else if !maxEpisodes && videos && (videos.length > 1)} of {videos.length}{/if} <!-- for when the media fails to resolve, we can predict that the file length is likely the episode count. -->
          {:else if current && (videos?.length > 1)}
            Episode {videos.indexOf(current) + 1} of {videos.length} <!-- fallback for when the media fails to resolve and we also fail to resolve the episode numbers, best to indicate what file we are currently on. -->
          {/if}
          {#if (media?.episode === 0 || media?.episode) && media?.media?.format !== 'MOVIE' && (media?.episodeTitle && !new RegExp(`(?<![\\d.])${media.episode}(?![\\d.])`).test(media.episodeTitle) && media?.media?.episodes !== 1)} - {/if}
          {#if media?.episodeTitle}{media.episodeTitle}{/if}
        </div>
      </div>
    {/if}
    <div class='d-flex justify-content-center align-items-center bottom-0 top-stats-slot d-filler'>
      <TorrentStats visible={!current?.localFile && !current?.directShare && $settings.playerTorrentStats !== false && (!SUPPORTS.isAndroid || !$pictureInPicture)} />
      {#if resolvePrompt}
        <div class='player-prompt position-absolute z-50' role='dialog' aria-label='Unknown show'>
          <div class='player-prompt-body'>
            <div class='player-prompt-icon' aria-hidden='true'><CircleHelp size='1.7rem' /></div>
            <div class='player-prompt-copy'>
              <div class='player-prompt-title'>Couldn’t identify this file</div>
              <div class='player-prompt-text'>Shiru couldn’t tell which show this file is. Choose it manually, or keep watching as-is.</div>
            </div>
          </div>
          <div class='player-prompt-actions'>
            <!-- On a TV the remote's first press lands here, not on the player's controls (review of 4 Dec). -->
            <button data-focus-tier='none' class='prompt-btn prompt-btn-quiet' type='button' data-dpad-entry={SUPPORTS.isTV ? '' : undefined} use:click={() => resolveResponse(false)}>Watch anyway</button>
            <button data-focus-tier='cta' class='prompt-btn prompt-btn-primary' type='button' use:click={() => resolveResponse(true)}>Choose show</button>
          </div>
        </div>
      {:else if skipPrompt}
        <div class='player-prompt position-absolute z-50' role='dialog' aria-label={filler ? 'Filler episode' : 'Recap episode'}>
          <div class='player-prompt-body'>
            <div class='player-prompt-icon' aria-hidden='true'><SkipForward size='1.7rem' /></div>
            <div class='player-prompt-copy'>
              <div class='player-prompt-title'>{filler ? 'Filler episode' : 'Recap episode'}</div>
              <div class='player-prompt-text'>
                {#if filler}This episode isn’t part of the main story. Skip to the next one?{:else}This episode is a recap. Skip to the next one?{/if}
              </div>
            </div>
          </div>
          <div class='player-prompt-actions'>
            <!-- On a TV the remote's first press lands here, not on the player's controls (review of 4 Dec). -->
            <button data-focus-tier='none' class='prompt-btn prompt-btn-quiet' type='button' data-dpad-entry={SUPPORTS.isTV ? '' : undefined} use:click={() => skipResponse(false)}>Keep watching</button>
            <button data-focus-tier='cta' class='prompt-btn prompt-btn-primary' type='button' use:click={() => skipResponse(true)}>Skip episode</button>
          </div>
        </div>
      {/if}
    </div>
  </div>
  <div class='middle d-flex align-items-center justify-content-center flex-grow-1 position-relative' class:d-none={emptyWatchStage} class:player-menu-open={playerMenuOpen}>
    {#if !SUPPORTS.isAndroid && playerBrightness < 0.99}
      <div aria-hidden='true' class='position-absolute w-full h-full pointer-events-none' style='top: 0; right: 0; bottom: 0; left: 0; background: #000; opacity: {(1 - playerBrightness).toFixed(2)}; z-index: 2;' />
    {/if}
    {#if touchLocked && !SUPPORTS.isTV && !miniplayer}
      <button type='button' class='touch-unlock-pill ui-btn ui-btn-quiet position-absolute z-50' class:is-phone-unlock={$phoneLayout} in:popoverPop|global={{ duration: 170, y: 8 }} out:popoverPop|global={{ duration: 130, y: 8, out: true }} on:click|stopPropagation={() => { touchLocked = false; showGestureOsd('Screen unlocked') }}>
        <Unlock size='1.6rem' />
        <span>Unlock</span>
      </button>
    {/if}
    {#if tvCompatBanner && !miniplayer}
      <div class='tv-compat-banner position-absolute z-50 d-flex align-items-center flex-wrap' in:popoverPop|global={{ duration: 170, y: -8 }} out:popoverPop|global={{ duration: 130, y: -8, out: true }}>
        <span class='font-size-13 font-weight-semi-bold'>{tvCompatReason || 'Video may stutter on this TV'}</span>
        <button type='button' class='ui-btn ui-btn-primary ui-btn-sm' data-dpad-entry={SUPPORTS.isTV ? '' : undefined} on:click|stopPropagation={reloadTvCompatibleStream}>
          Stream TV-friendly version from PC
        </button>
        <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click|stopPropagation={() => { tvCompatBanner = false }}>
          Dismiss
        </button>
      </div>
    {/if}
    {#if upNextVisible && !miniplayer && hasNext}
      <div class='up-next-card position-absolute z-50 d-flex flex-column' in:popoverPop|global={{ duration: 200, y: 12 }} out:popoverPop|global={{ duration: 150, y: 12, out: true }} role='dialog' aria-label='Up Next'>
        <div class='font-size-12 text-muted font-weight-semi-bold'>Up Next in {upNextCountdown}s</div>
        <div class='font-size-14 font-weight-bold text-white text-truncate'>
          {media?.title || media?.media?.title?.userPreferred || 'Next Episode'}{#if media?.episode != null} · Ep {Number(lastEpisodePlaying(media)) + 1}{/if}
        </div>
        <div class='d-flex align-items-center' style='gap: 0.6rem;'>
          <button type='button' class='ui-btn ui-btn-primary ui-btn-sm' data-dpad-entry={SUPPORTS.isTV ? '' : undefined} on:click|stopPropagation={() => playNext()}>
            <Play size='1.4rem' fill='currentColor' /><span>Play Now</span>
          </button>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click|stopPropagation={cancelUpNext}>
            Stay
          </button>
        </div>
      </div>
    {/if}
    {#if clipMarkingLive && !clipRecorderOpen && !SUPPORTS.isAndroid && !miniplayer}
      <button type='button' class='clip-live-pill ui-btn ui-btn-danger ui-btn-sm position-absolute z-50' in:popoverPop|global={{ duration: 170, y: -6 }} out:popoverPop|global={{ duration: 130, y: -6, out: true }} on:click|stopPropagation={toggleQuickRecord}>
        <Film size='1.4rem' />
        <span>Clip IN {toTS(clipLiveStartSec || 0)} · Finish [Shift+R]</span>
      </button>
    {/if}
    <div aria-hidden='true' class='w-full h-full position-absolute toggle-fullscreen' on:dblclick={toggleFullscreen} use:holdSpeed on:click|self={handlePlayerClick} />
    <div aria-hidden='true' class='w-full h-full position-absolute toggle-immerse d-none' use:holdSpeed on:touchstart|nonpassive={onMobileTouchStart} on:touchmove|nonpassive={onMobileTouchMove} on:touchend={onMobileTouchEnd} on:click|self={handleMobilePlayerClick} />
    <div aria-hidden='true' class='w-full h-full position-absolute mobile-focus-target d-none' use:holdSpeed on:click|self={handleMiniplayerClick} />
    <!-- The big Rewind and Fast Forward are buttons like Previous, Play and Next beside them, so a TV remote can reach them (it skipped
         both, review of 3 Dec). A mouse never sees them: they show only on a TV or a touch screen. -->
    <span class='icon ctrl align-items-center justify-content-end w-150 mw-full mr-auto' title='Rewind' class:hidden={externalPlayback || (SUPPORTS.isAndroid && $pictureInPicture)} class:mb-50={!miniplayer} use:click={rewind}><Rewind size='3rem' /></span>
    <!-- miniplayer buttons (on Android phones/tablets they live in Miniplayer.svelte's footer below the native TextureView) -->
    {#if miniplayer && !miniplayerShelved && !SUPPORTS.isAndroid}
      <span class='position-absolute rounded-10 top-0 right-0 m-10 btn-shadow button mini-minimize ctrl mr-40' title='Minimize' data-name='playPause' use:click={() => (playPage.set(!playPage.value))}>
        <Minus size='1.9rem' strokeWidth='3'/>
      </span>
      <span class='position-absolute rounded-10 top-0 right-0 m-10 btn-shadow button mini-exit ctrl' title='Exit' data-name='playPause' use:click={() => { unload(null, null, true); onSyncplayPlayerUnload(); if ($page === page.PLAYER) page.navigateTo(page.HOME) }}>
        <X size='1.9rem' strokeWidth='3'/>
      </span>
    {/if}
    {#if !miniplayer || !miniplayerShelved}
      <div class='d-flex align-items-center position-relative' class:mb-50={!miniplayer} style='width: 100%;'>
        <div class='position-absolute bufferingDisplay' style='left: 50%; margin-left: -2.5rem;' class:d-none={SUPPORTS.isAndroid && $pictureInPicture}><Spinner size='48px' /></div>
        <!-- Previous, Play and Next hide under a prompt that covers them: the remote stopped on them unseen (review of 4 Dec). -->
        <span class='icon ctrl middle-prev-btn position-absolute rounded-10 text-white' style={externalPlayback ? `left: 5%` : `left: 15%`} title='{hasLast ? `Last` : `No Previous Episode`}' data-name='playPause' disabled={!hasLast || null} class:not-allowed={!hasLast} class:text-very-muted={!hasLast} class:hidden={promptCovers || (SUPPORTS.isAndroid && $pictureInPicture)} use:click={playLast}>
          <SkipBack size='3rem' fill='currentColor' />
        </span>
        <!-- On a TV the big Play shows its name when the remote reaches it, like Last and Next beside it (review of 4 Dec); a mouse sees no
             new hover text. -->
        <span class='icon ctrl position-absolute rounded-10 text-white' data-name='playPause' style='left: 50%; margin-left: -3rem;' title={SUPPORTS.isTV ? 'Play/Pause' : undefined} class:hidden={promptCovers || (SUPPORTS.isAndroid && $pictureInPicture)} use:click={playPause}>
          {#if ended}
            <RotateCw size='3rem' />
          {:else}
            {#if paused}
              <Play size='3rem' fill='currentColor' />
            {:else}
              <Pause size='3rem' fill='currentColor' />
            {/if}
          {/if}
        </span>
        <span class='ui-volume position-absolute z-10 font-weight-bold font-scale-40 rounded-10 pointer-events-none bg-blur px-15 py-6px opacity-90 opacity-ts-3' style='left: 50%; transform: translateX(-50%);' class:transparent={!$volume.visible} class:text-white={$volume.boosted || !$volume.boostCount} class:boosting={!$volume.boosted && $volume.boostCount} class:muted={$volume.level === 0}>{$volume.text}</span>
        <span class='playback-rate-display position-absolute z-10 font-weight-bold font-scale-40 text-white rounded-10 pointer-events-none bg-blur px-15 py-6px opacity-90 opacity-ts-3' style='left: 50%; transform: translateX(-50%);' class:transparent={!$holdSpeed}>{$holdSpeed || lastHoldSpeedText}</span>
        <span class='position-absolute z-10 font-weight-bold font-scale-34 text-white rounded-10 pointer-events-none bg-blur px-15 py-6px opacity-90 opacity-ts-3' style='left: 50%; transform: translateX(-50%);' class:transparent={!gestureOsdVisible || !gestureOsdText}>{gestureOsdText}</span>
        <span class='seek-feedback-pill position-absolute z-10 pointer-events-none bg-blur rounded-10 font-weight-bold text-white' class:seek-left={seekFeedbackSide === 'left'} class:seek-right={seekFeedbackSide === 'right'} class:transparent={!seekFeedbackVisible || !seekFeedbackText}>
          {seekFeedbackText}
        </span>
        <div class='brightness-hud position-absolute z-10 pointer-events-none bg-blur rounded-10 d-flex flex-column align-items-center' class:transparent={!brightnessHudVisible}>
          <div class='brightness-hud-track'><div class='brightness-hud-fill' style='height: {Math.round(playerBrightness * 100)}%;'></div></div>
          <span class='brightness-hud-pct'>{Math.round(playerBrightness * 100)}%</span>
        </div>
        <span class='icon ctrl middle-next-btn position-absolute rounded-10 text-white' style={externalPlayback ? `right: 5%` : `right: 15%`} title='{hasNext ? `Next` : `No Next Episode`}' data-name='playPause' disabled={!hasNext || null} class:not-allowed={!hasNext} class:text-very-muted={!hasNext} class:hidden={promptCovers || (SUPPORTS.isAndroid && $pictureInPicture)} use:click={playNext}>
          <SkipForward size='3rem' fill='currentColor' />
        </span>
      </div>
      <span class='icon ctrl align-items-center w-150 mw-full ml-auto' title='Fast Forward' class:hidden={externalPlayback || (SUPPORTS.isAndroid && $pictureInPicture)} class:mb-50={!miniplayer} use:click={forward}><FastForward size='3rem' /></span>
      {#if currentSkippable}
        <button type='button' class='skip ui-btn ui-btn-primary position-absolute bottom-0 right-0 mr-20 mb-5 font-weight-bold z-30' in:popoverPop|global={{ duration: 180, y: 10 }} out:popoverPop|global={{ duration: 130, y: 10, out: true }} class:hidden={SUPPORTS.isAndroid && $pictureInPicture} use:click={skip}>
          <FastForward size='1.8rem' fill='currentColor' /><span>Skip {currentSkippable}</span>
        </button>
      {/if}
    {/if}
  </div>
  <div bind:this={bottomBarEl} class='bottom d-flex z-40 flex-column px-20' class:player-menu-open={playerMenuOpen} class:hidden={SUPPORTS.isAndroid && $pictureInPicture}>
    {#if !$settings.playerTitleTop}
      <div class='stats pl-5 d-title'>
        <div class='font-weight-bold overflow-hidden text-truncate font-scale-23'>
          {#if media?.title}
            {media?.title}
          {:else if media?.media?.title} <!-- useful when a torrent is EXTREMELY slow at loading... -->
            {anilistClient.title(media?.media)}
          {:else if current}
            {AnimeResolver.cleanFileName(current?.name)}
          {/if}
        </div>
        <div class='font-weight-normal overflow-hidden text-truncate text-muted font-scale-16'>
          {#if (media?.episode === 0 || media?.episode) && media?.media?.episodes !== 1 && media?.media?.format !== 'MOVIE' && (!media?.episodeTitle || !new RegExp(`(?<![\\d.])${media.episode}(?![\\d.])`).test(media.episodeTitle))}
            {@const maxEpisodes = getMediaMaxEp(media.media) - (media.zeroEpisode ? 1 : 0)}
            Episode {media.episodeRange ? `${media.episodeRange.first} ~ ${media.episodeRange.last}` : media.episode}
            {#if maxEpisodes && (Number(maxEpisodes) > 1)} of {maxEpisodes}{:else if !maxEpisodes && videos && (videos.length > 1)} of {videos.length}{/if} <!-- for when the media fails to resolve, we can predict that the file length is likely the episode count. -->
          {:else if current && (videos?.length > 1)}
            Episode {videos.indexOf(current) + 1} of {videos.length} <!-- fallback for when the media fails to resolve and we also fail to resolve the episode numbers, best to indicate what file we are currently on. -->
          {/if}
          {#if (media?.episode === 0 || media?.episode) && media?.media?.format !== 'MOVIE' && (media?.episodeTitle && !new RegExp(`(?<![\\d.])${media.episode}(?![\\d.])`).test(media.episodeTitle) && media?.media?.episodes !== 1)} - {/if}
          {#if media?.episodeTitle}{media.episodeTitle}{/if}
        </div>
      </div>
    {/if}
    <!-- The slider inside (Seekbar.svelte) is the one focus stop and its keys still reach this handler: two stops made a TV remote
         press twice on the same bar (3 Dec). -->
    <div class='w-full d-flex align-items-center h-20 mb-5 seekbar' role='presentation' on:keydown={handleSeekbarKey}>
      <Seekbar
        accentColor='{completed || (media?.media && ((($mediaCache[media.media.id] || media.media)?.mediaListEntry?.progress - (media?.zeroEpisode ? 1 : 0)) >= (media.episodeRange ? media.episodeRange.last : media.episode))) ? `var(--completed-color-dim)` : `var(--accent-color)`}'
        class='font-size-20'
        length={safeduration}
        {buffer}
        progress={seekbarProgress}
        on:seeking={handleMouseDown}
        on:seeked={handleMouseUp}
        chapters={chapters?.sanitise($chapters, safeduration) || []}
        getThumbnail={thumbnails.get}
      />
    </div>
    <!-- On a TV, Left on the row's first button keeps it there (review of 4 Dec). -->
    <div class='d-flex player-bottom-row' role='presentation' on:keydown={handleBottomRowKey}>
      <span class='icon ctrl m-5 text-white' title='Play/Pause [Space]' data-name='playPause' use:click={playPause}>
        {#if ended}
          <RotateCw size='2rem' />
        {:else}
          {#if paused}
            <Play size='2rem' fill='currentColor' />
          {:else}
            <Pause size='2rem' fill='currentColor' />
          {/if}
        {/if}
      </span>
      <button data-focus-tier='pill' type='button' class='icon ctrl m-5 d-btn text-white bg-transparent border-0 no-scale' title='{hasLast ? `Last [B]` : `No Previous Episode`}' disabled={!hasLast} class:not-allowed={!hasLast} class:text-very-muted={!hasLast} use:click={playLast}>
        <SkipBack size='2rem' fill='currentColor' />
      </button>
      <button data-focus-tier='pill' type='button' class='icon ctrl m-5 d-btn text-white bg-transparent border-0 no-scale' title='{hasNext ? `Next [N]` : `No Next Episode`}' disabled={!hasNext} class:not-allowed={!hasNext} class:text-very-muted={!hasNext} use:click={playNext}>
        <SkipForward size='2rem' fill='currentColor' />
      </button>
      <div class='d-none w-auto volume' class:d-flex={!externalPlayback}>
        <span class='icon ctrl m-5 text-white' title='Mute [M]' data-name='toggleMute' use:click={() => volume.toggleMute()}>
          {#if $volume.muted}
            <VolumeX size='2rem' fill='currentColor' />
          {:else}
            <Volume2 size='2rem' fill='currentColor' />
          {/if}
        </span>
        {#if !$volume.boosted}
          <input class='ctrl h-full custom-range' tabindex='-1' type='range' min='0' max='1' step='any' data-name='setVolume' bind:value={$volume.level} />
        {:else}
          <input class='ctrl h-full custom-range' class:boost-color={$volume.gain > 1} tabindex='-1' type='range' min='0' max='3' step='any' data-name='setVolume' bind:value={$volume.gain} on:input={event => volume.setGain(event, media)}/>
        {/if}
        {#if ($volume.level === 1) || $volume.boosted}
          <span class='icon ctrl boost p-0 mt-15 d-flex align-items-center justify-content-center text-white' class:boost-color={$volume.boosted} title='Increase Volume Limit [V]' data-name='toggleGain' use:click={() => volume.toggleGain(engine, media)}>
            <SlidersVertical size='1.4rem' fill='currentColor' />
          </span>
        {/if}
      </div>
      <div class='ts font-scale-20' class:mr-auto={playbackRate === 1}>{toTS(targetTime, safeduration > 3600 ? 2 : 3)} / {toTS(safeduration - targetTime, safeduration > 3600 ? 2 : 3)}</div>
      {#if playbackRate !== 1}
        <div class='ts mr-auto font-scale-20'>{playbackRate.toFixed(1)}x</div>
      {/if}
      {#if !externalPlayback && !miniplayer}
        <div class='player-status-pills d-flex align-items-center' style='gap: 0.45rem; margin-right: 0.6rem;'>
          {#if $volume.boosted && $volume.gain > 1}
            <button data-focus-tier='pill' type='button' class='status-pill' title='Reset volume boost' on:click={() => { volume.setBoostPercent(100, media); showGestureOsd('Volume Boost: Off') }}>
              <SlidersVertical size='1.25rem' /><span>{$volume.effectivePercent}%</span>
            </button>
          {/if}
          {#if activeAudioNormEffective !== 'off'}
            <button data-focus-tier='pill' type='button' class='status-pill' title='Cycle Night Mode' on:click={cycleAudioNorm}>
              <Moon size='1.25rem' /><span>{activeAudioNormEffective === 'night' ? 'Night' : 'Balanced'}</span>
            </button>
          {/if}
          {#if sleepTimerMode !== 'off'}
            <button data-focus-tier='pill' type='button' class='status-pill' title='Cancel sleep timer' on:click={() => setSleepTimer('off')}>
              <Timer size='1.25rem' /><span>{sleepTimerLabel}</span>
            </button>
          {/if}
          {#if normalizeShaderPresetId($settings.playerShaderPreset || 'off') !== 'off'}
            <button data-focus-tier='pill' type='button' class='status-pill' title='Compare original' on:click={toggleCompareOriginal}>
              <Sparkles size='1.25rem' /><span>{compareOriginalShader ? 'Orig' : getShaderPreset($settings.playerShaderPreset).shortLabel}</span>
            </button>
          {/if}
          {#if ($settings.playerHwdecMode || 'auto') === 'software'}
            <button data-focus-tier='pill' type='button' class='status-pill' title='Software decoding' on:click={() => { $settings.playerHwdecMode = 'auto'; showGestureOsd('Decoding: Auto (Hardware)') }}>
              <Cpu size='1.25rem' /><span>SW</span>
            </button>
          {/if}
          {#if abLoopState.a != null}
            <button data-focus-tier='pill' type='button' class='status-pill' title='Clear A-B Loop' on:click={() => triggerAbLoop('clear')}>
              <RefreshCcw size='1.25rem' /><span>{abLoopState.b != null ? 'A-B' : 'A'}</span>
            </button>
          {/if}
        </div>
      {/if}
      {#if !externalPlayback && !miniplayer && drawerEpisodes.length}
        <span class='icon text-white ctrl d-flex align-items-center h-full' title={orderedChapters.length ? 'Episodes & Chapters [E]' : 'Episodes [E]'} use:click={() => { if (episodeDrawerOpen && drawerTab === 'episodes') closeEpisodeDrawer(); else openPlayerDrawer('episodes') }}>
          <ListOrdered size='2.2rem' strokeWidth={2.2} />
        </span>
      {:else if !externalPlayback && !miniplayer && orderedChapters.length}
        <span class='icon text-white ctrl d-flex align-items-center h-full' title='Chapters [PgUp / PgDn]' use:click={() => { if (episodeDrawerOpen && drawerTab === 'chapters') closeEpisodeDrawer(); else openPlayerDrawer('chapters') }}>
          <Milestone size='2.2rem' strokeWidth={2.2} />
        </span>
      {/if}
      {#if !externalPlayback && !miniplayer && !$phoneLayout}
        <span class='icon text-white ctrl d-flex align-items-center h-full phone-compact-hide' title='Quick Actions [Q]' use:click={() => { if (quickActionsOpen) closeQuickActions(); else { episodeDrawerOpen = false; quickActionsOpen = true } }}>
          <SlidersVertical size='2.2rem' strokeWidth={2.2} />
        </span>
      {/if}
      <input type='file' class='d-none' id='search-subtitle' accept='.srt,.vtt,.ass,.ssa,.sub,.txt' on:input|preventDefault|stopPropagation={handleFile} bind:this={fileInput}/>
      <span class='icon text-white ctrl d-flex align-items-center keybinds' title='Keybinds [`]' use:click={() => (showKeybinds = true)}>
        <Keyboard size='2.5rem' strokeWidth={2.5} />
      </span>
      {#if !SUPPORTS.isTV && (($remoteHostStatus?.connectedDevices || []).some((d) => d.deviceKind === 'tv') || ($remoteConnectedDevices || []).some((d) => d.deviceKind === 'tv'))}
        <span class='icon text-white ctrl d-flex align-items-center' title='Send to TV / TV Remote' use:click={() => tvRemoteOpen.set(true)}>
          <Tv size='2.3rem' strokeWidth={2.3} />
        </span>
      {/if}
      {#if $playPage && media?.media}
        <span class='icon text-white ctrl d-flex align-items-center' title='Now Playing [O]' use:click={() => modal.toggle(modal.ANIME_DETAILS, media.media)}>
          <Eye size='2.5rem' strokeWidth={2.5} />
        </span>
      {/if}
      {#if audioTracks.length && !externalPlayback}
        <NestedDropdown bind:isOpen={audioMenuOpen} title='Audio' direction='top' compact={$phoneLayout} panelWidth={$phoneLayout ? 36 : 30} panelHeight={$phoneLayout ? 34 : 42} panelHeightPadding={$phoneLayout ? 2 : 5} panelColor='var(--dm-dropdown-menu-bg-color)' containerEl={container} items={[
          {
            icon: Settings,
            label: 'Options',
            value: activeAudioSummary !== 'Default' ? activeAudioSummary : undefined,
            children: audioSettingsMenuItems
          },
          { type: 'separator' },
          ...audioTracks.map((track, i, list) => ({
            label: trackLabelAt(list, i, 'language', 'label'),
            value: track.selected ? '✓' : undefined,
            valueCSS: 'text-white font-size-18 font-weight-very-bold',
            onSelect: () => selectAudio(track.id)
          }))
        ]}>
          <span class='icon text-white ctrl d-flex align-items-center h-full' title='Audio & Options'>
            <ListMusic size='2.5rem' strokeWidth={2.5} />
          </span>
        </NestedDropdown>
      {/if}
      {#if videoTracks.length > 1 && !externalPlayback}
        <NestedDropdown bind:isOpen={videoMenuOpen} title='Video Tracks' direction='top' compact={$phoneLayout} panelWidth={$phoneLayout ? 36 : 30} panelHeight={$phoneLayout ? 34 : 42} panelHeightPadding={$phoneLayout ? 2 : 5} panelColor='var(--dm-dropdown-menu-bg-color)' containerEl={container} items={videoTracks.map((track, i, list) => ({
          label: trackLabelAt(list, i, 'language', 'label'),
          value: track.selected ? '✓' : undefined,
          valueCSS: 'text-white font-size-18 font-weight-very-bold',
          onSelect: () => selectVideo(track.id)
        }))}>
          <span class='icon text-white ctrl d-flex align-items-center h-full' title='Video Tracks'>
            <ListVideo size='2.5rem' strokeWidth={2.5} />
          </span>
        </NestedDropdown>
      {/if}
      {#if subTracks.length && !externalPlayback}
        <NestedDropdown bind:isOpen={subMenuOpen} title='Subtitles/CC' direction='top' compact={$phoneLayout} panelWidth={$phoneLayout ? 36 : 30} panelHeight={$phoneLayout ? 34 : 42} panelHeightPadding={$phoneLayout ? 2 : 3} panelColor='var(--dm-dropdown-menu-bg-color)' containerEl={container} items={[
            {
              icon: Settings,
              label: 'Options',
              children: [
                ...(!$phoneLayout ? [{
                  type: 'input',
                  icon: Timer,
                  label: 'Offset (sec)',
                  inputmode: 'numeric',
                  pattern: '-?[0-9]*.?[0-9]*',
                  step: '0.1',
                  min: -9999,
                  max: 9999,
                  value: subDelay,
                  onInput: (/** @type {number} */ value) => setSubDelay(Number(value) || 0)
                }] : []),
                {
                  label: 'Timing Nudge',
                  value: subDelay ? `${subDelay > 0 ? '+' : ''}${subDelay.toFixed(2)}s` : '0s',
                  children: [
                    { label: '-0.25s (Earlier)', onSelect: () => setSubDelay(Math.round((subDelay - 0.25) * 100) / 100) },
                    { label: '-0.10s (Earlier)', onSelect: () => setSubDelay(Math.round((subDelay - 0.1) * 100) / 100) },
                    { label: 'Reset to 0s', onSelect: () => setSubDelay(0) },
                    { label: '+0.10s (Later)', onSelect: () => setSubDelay(Math.round((subDelay + 0.1) * 100) / 100) },
                    { label: '+0.25s (Later)', onSelect: () => setSubDelay(Math.round((subDelay + 0.25) * 100) / 100) }
                  ]
                },
                {
                  label: 'Background Box',
                  value: Number($settings.subtitleBgOpacity) > 0 ? `${Math.round(Number($settings.subtitleBgOpacity) * 100)}%` : 'Off',
                  children: [
                    { label: 'None', op: 0 },
                    { label: 'Light (35%)', op: 0.35 },
                    { label: 'Dark (65%)', op: 0.65 },
                    { label: 'Solid (85%)', op: 0.85 }
                  ].map((opt) => ({
                    label: opt.label,
                    value: Math.abs((Number($settings.subtitleBgOpacity) || 0) - opt.op) < 0.05 ? '✓' : undefined,
                    valueCSS: 'text-white font-size-18 font-weight-very-bold',
                    onSelect: () => { $settings.subtitleBgOpacity = opt.op }
                  }))
                },
                {
                  label: 'ASS Styling',
                  value: $settings.subtitleAssOverride === 'force' ? 'Plain' : ($settings.subtitleAssOverride === 'scale' ? 'Scaled' : 'Original'),
                  children: [
                    { label: 'Keep original styling', v: 'no' },
                    { label: 'Scale with size', v: 'scale' },
                    { label: 'Force plain style', v: 'force' }
                  ].map((opt) => ({
                    label: opt.label,
                    value: ($settings.subtitleAssOverride || 'no') === opt.v ? '✓' : undefined,
                    valueCSS: 'text-white font-size-18 font-weight-very-bold',
                    onSelect: () => { $settings.subtitleAssOverride = opt.v }
                  }))
                },
                {
                  label: 'Online Subtitles',
                  value: onlineSubsLoading ? 'Searching…' : (onlineSubResults.length ? `${onlineSubResults.length}` : 'Search'),
                  children: [
                    {
                      label: onlineSubsLoading ? 'Searching…' : 'Search Online Subtitles',
                      onSelect: () => runOnlineSubSearch()
                    },
                    ...onlineSubResults.slice(0, 16).map((item) => ({
                      label: `[${item.source}${item.langTag ? ` · ${item.langTag}` : ''}] ${item.label.slice(0, 34)}`,
                      children: [
                        { label: 'Load as Primary Subtitle', close: true, onSelect: () => applyOnlineSubtitle(item, false) },
                        { label: 'Load as Secondary (Dual Sub)', close: true, onSelect: () => applyOnlineSubtitle(item, true) }
                      ]
                    }))
                  ]
                },
                {
                  icon: SlidersVertical,
                  label: 'Size',
                  value: `${Math.round((Number($settings.subtitleScale) || 1) * 100)}%`,
                  children: [
                    { label: 'Small (80%)', scale: 0.8 },
                    { label: 'Normal (100%)', scale: 1 },
                    { label: 'Large (115%)', scale: 1.15 },
                    { label: 'TV Large (130%)', scale: 1.3 },
                    { label: 'Extra Large (150%)', scale: 1.5 }
                  ].map((opt) => ({
                    label: opt.label,
                    value: Math.abs((Number($settings.subtitleScale) || 1) - opt.scale) < 0.02 ? '✓' : undefined,
                    valueCSS: 'text-white font-size-18 font-weight-very-bold',
                    onSelect: () => { $settings.subtitleScale = opt.scale }
                  }))
                },
                {
                  icon: Proportions,
                  label: 'Position',
                  value: `${Number.isFinite(Number($settings.subtitlePos)) ? Number($settings.subtitlePos) : 100}%`,
                  children: [
                    { label: 'Bottom (100%)', pos: 100 },
                    { label: 'Raised (92%)', pos: 92 },
                    { label: 'High (84%)', pos: 84 }
                  ].map((opt) => ({
                    label: opt.label,
                    value: (Number.isFinite(Number($settings.subtitlePos)) ? Number($settings.subtitlePos) : 100) === opt.pos ? '✓' : undefined,
                    valueCSS: 'text-white font-size-18 font-weight-very-bold',
                    onSelect: () => { $settings.subtitlePos = opt.pos }
                  }))
                },
                ...(subTracks.length > 1 ? [{
                  icon: Captions,
                  label: 'Dual Subtitles',
                  value: activeSecondarySubId === 'no' ? 'Off' : 'On',
                  children: [
                    {
                      label: 'Off',
                      icon: CaptionsOff,
                      value: activeSecondarySubId === 'no' ? '✓' : undefined,
                      valueCSS: 'text-white font-size-18 font-weight-very-bold',
                      onSelect: () => selectSecondarySubtitle('no')
                    },
                    ...subTracks.map((track, i, list) => ({
                      label: trackLabelAt(list, i, 'language', 'name'),
                      value: track.id === activeSecondarySubId ? '✓' : undefined,
                      valueCSS: 'text-white font-size-18 font-weight-very-bold',
                      onSelect: () => selectSecondarySubtitle(track.id)
                    })),
                    { type: 'separator' },
                    {
                      label: 'Position: Top (5%)',
                      value: Number($settings.secondarySubPos ?? 5) === 5 ? '✓' : undefined,
                      valueCSS: 'text-white font-size-18 font-weight-very-bold',
                      onSelect: () => { $settings.secondarySubPos = 5 }
                    },
                    {
                      label: 'Position: Upper (12%)',
                      value: Number($settings.secondarySubPos ?? 5) === 12 ? '✓' : undefined,
                      valueCSS: 'text-white font-size-18 font-weight-very-bold',
                      onSelect: () => { $settings.secondarySubPos = 12 }
                    },
                    {
                      label: 'Position: Above Primary (85%)',
                      value: Number($settings.secondarySubPos ?? 5) === 85 ? '✓' : undefined,
                      valueCSS: 'text-white font-size-18 font-weight-very-bold',
                      onSelect: () => { $settings.secondarySubPos = 85 }
                    },
                    {
                      label: 'Force Plain Style',
                      value: $settings.secondarySubAssOverride === 'force' ? 'On' : 'Off',
                      onSelect: () => { $settings.secondarySubAssOverride = $settings.secondarySubAssOverride === 'force' ? 'no' : 'force' }
                    }
                  ]
                }] : []),
                {
                  icon: Copy,
                  label: SUPPORTS.keybinds ? 'Copy Current Subtitle Line [K]' : 'Copy Current Subtitle Line',
                  close: true,
                  onSelect: () => copyCurrentSubtitle()
                },
                ...(!SUPPORTS.isAndroid ? [{
                  icon: Wand2,
                  label: subSyncBusy ? 'Auto-syncing...' : 'Auto-Sync Timing',
                  value: subSyncTool || undefined,
                  close: true,
                  onSelect: () => autoSyncSubtitleTiming()
                }] : []),
                {
                  icon: FilePlus2,
                  label: 'Add Subtitles',
                  close: true,
                  onSelect: () => fileInput.click()
                }
              ]
            },
            {
              label: 'Off',
              icon: CaptionsOff,
              value: activeSubId === 'no' ? '✓' : undefined,
              valueCSS: 'text-white font-size-18 font-weight-very-bold',
              onSelect: () => selectSubtitle('no')
            },
            { type: 'separator' },
            ...subTracks.map((track, i, list) => ({
              label: trackLabelAt(list, i, 'language', 'name'),
              value: track.id === activeSubId ? '✓' : undefined,
              valueCSS: 'text-white font-size-18 font-weight-very-bold',
              onSelect: () => selectSubtitle(track.id, track)
            }))
          ]}>
          <span class='icon text-white ctrl d-flex align-items-center h-full' title='Subtitles [C]'>
            <Captions size='2.5rem' strokeWidth={2.5} />
          </span>
        </NestedDropdown>
      {/if}
      <!-- Grouped Player Settings menu (Video, Audio, Playback, Tools) instead of a 17-item flat list. -->
      <NestedDropdown bind:isOpen={moreMenuOpen} direction='top' compact={$phoneLayout} panelWidth={$phoneLayout ? 36 : 30} panelHeight={$phoneLayout ? 34 : 42} panelHeightPadding={$phoneLayout ? 2 : 5} panelColor='var(--dm-dropdown-menu-bg-color)' containerEl={container} triggerTitle='Player Settings' items={[
          ...(!externalPlayback ? [{
            icon: Sparkles,
            label: 'Video',
            value: activeShaderDisplay !== 'Off' ? activeShaderDisplay : (ASPECT_LABELS[$settings.playerVideoAspect || 'auto'] || 'Fit'),
            children: [
              {
                icon: Sparkles,
                label: 'Enhancement',
                value: activeShaderDisplay,
                children: [
                  ...playerShaderMenuPresets.map((preset) => ({
                    label: preset.shortLabel,
                    value: normalizeShaderPresetId($settings.playerShaderPreset || 'off') === preset.id ? '✓' : preset.costDots,
                    valueCSS: normalizeShaderPresetId($settings.playerShaderPreset || 'off') === preset.id ? 'text-white font-size-18 font-weight-very-bold' : 'text-muted font-size-12',
                    onSelect: () => selectPlayerShader(preset.id)
                  })),
                  ...(activeShaderPresetMeta.requiresAnime4K && !SUPPORTS.isTV ? [{
                    label: 'Performance Tier',
                    value: ($settings.playerShaderQuality || (SUPPORTS.isAndroid ? 'fast' : 'hq')) === 'hq' ? 'High Quality' : 'Fast',
                    children: [
                      { id: 'fast', label: 'Fast (recommended)' },
                      { id: 'hq', label: 'High Quality (heavy GPU)' }
                    ].map((tier) => ({
                      label: tier.label,
                      value: ($settings.playerShaderQuality || (SUPPORTS.isAndroid ? 'fast' : 'hq')) === tier.id ? '✓' : undefined,
                      valueCSS: 'text-white font-size-18 font-weight-very-bold',
                      onSelect: () => { $settings.playerShaderQuality = tier.id; showGestureOsd(`Enhancement Tier: ${tier.id === 'hq' ? 'High Quality' : 'Fast'}`) }
                    }))
                  }] : []),
                  ...(normalizeShaderPresetId($settings.playerShaderPreset || 'off') !== 'off' ? [{
                    label: compareOriginalShader ? 'Show Enhanced' : 'Compare Original',
                    onSelect: () => toggleCompareOriginal()
                  }] : [])
                ]
              },
              {
                icon: Proportions,
                label: 'Zoom & Aspect',
                value: ASPECT_LABELS[$settings.playerVideoAspect || 'auto'] || 'Fit',
                children: [
                  { id: 'auto', label: 'Fit (original)' },
                  { id: 'fill', label: 'Fill screen (crop)' },
                  { id: '16:9', label: 'Stretch 16:9' },
                  { id: '4:3', label: 'Stretch 4:3' }
                ].map((asp) => ({
                  label: asp.label,
                  value: ($settings.playerVideoAspect || 'auto') === asp.id ? '✓' : undefined,
                  valueCSS: 'text-white font-size-18 font-weight-very-bold',
                  onSelect: () => {
                    $settings.playerVideoAspect = asp.id
                    showGestureOsd(`Zoom: ${asp.label}`)
                  }
                }))
              },
              {
                icon: Sun,
                label: 'Picture & HDR',
                value: hasCustomPictureEq ? 'Custom' : 'Default',
                children: [
                  {
                    label: 'HDR Tone-Mapping',
                    value: TONE_MAPPING_LABELS[$settings.playerToneMapping || 'auto'] || 'Auto',
                    children: [
                      { id: 'auto', label: 'Auto (mpv default)' },
                      { id: 'bt.2446a', label: 'BT.2446a (accurate HDR)' },
                      { id: 'spline', label: 'Spline (balanced)' },
                      { id: 'reinhard', label: 'Reinhard (brighter)' },
                      { id: 'clip', label: 'Clip (off)' }
                    ].map((opt) => ({
                      label: opt.label,
                      value: ($settings.playerToneMapping || 'auto') === opt.id ? '✓' : undefined,
                      valueCSS: 'text-white font-size-18 font-weight-very-bold',
                      onSelect: () => { $settings.playerToneMapping = opt.id; showGestureOsd(`Tone-Mapping: ${TONE_MAPPING_LABELS[opt.id]}`) }
                    }))
                  },
                  {
                    label: 'Brightness',
                    value: Number($settings.playerVideoBrightness) ? `${Number($settings.playerVideoBrightness) > 0 ? '+' : ''}${Number($settings.playerVideoBrightness)}` : '0',
                    children: EQ_STEPS.map((val) => ({
                      label: val === 0 ? '0 (Default)' : `${val > 0 ? '+' : ''}${val}`,
                      value: (Number($settings.playerVideoBrightness) || 0) === val ? '✓' : undefined,
                      valueCSS: 'text-white font-size-18 font-weight-very-bold',
                      onSelect: () => { $settings.playerVideoBrightness = val; showGestureOsd(`Brightness: ${val > 0 ? '+' : ''}${val}`) }
                    }))
                  },
                  {
                    label: 'Contrast',
                    value: Number($settings.playerVideoContrast) ? `${Number($settings.playerVideoContrast) > 0 ? '+' : ''}${Number($settings.playerVideoContrast)}` : '0',
                    children: EQ_STEPS.map((val) => ({
                      label: val === 0 ? '0 (Default)' : `${val > 0 ? '+' : ''}${val}`,
                      value: (Number($settings.playerVideoContrast) || 0) === val ? '✓' : undefined,
                      valueCSS: 'text-white font-size-18 font-weight-very-bold',
                      onSelect: () => { $settings.playerVideoContrast = val; showGestureOsd(`Contrast: ${val > 0 ? '+' : ''}${val}`) }
                    }))
                  },
                  {
                    label: 'Saturation',
                    value: Number($settings.playerVideoSaturation) ? `${Number($settings.playerVideoSaturation) > 0 ? '+' : ''}${Number($settings.playerVideoSaturation)}` : '0',
                    children: EQ_STEPS.map((val) => ({
                      label: val === 0 ? '0 (Default)' : `${val > 0 ? '+' : ''}${val}`,
                      value: (Number($settings.playerVideoSaturation) || 0) === val ? '✓' : undefined,
                      valueCSS: 'text-white font-size-18 font-weight-very-bold',
                      onSelect: () => { $settings.playerVideoSaturation = val; showGestureOsd(`Saturation: ${val > 0 ? '+' : ''}${val}`) }
                    }))
                  },
                  {
                    label: 'Gamma',
                    value: Number($settings.playerVideoGamma) ? `${Number($settings.playerVideoGamma) > 0 ? '+' : ''}${Number($settings.playerVideoGamma)}` : '0',
                    children: EQ_STEPS.map((val) => ({
                      label: val === 0 ? '0 (Default)' : `${val > 0 ? '+' : ''}${val}`,
                      value: (Number($settings.playerVideoGamma) || 0) === val ? '✓' : undefined,
                      valueCSS: 'text-white font-size-18 font-weight-very-bold',
                      onSelect: () => { $settings.playerVideoGamma = val; showGestureOsd(`Gamma: ${val > 0 ? '+' : ''}${val}`) }
                    }))
                  },
                  {
                    label: 'Reset Picture Settings',
                    onSelect: () => resetVideoEq()
                  }
                ]
              },
              {
                icon: Contrast,
                label: 'Deband Video',
                value: $settings.playerDeband ? 'On' : 'Off',
                onSelect: () => { $settings.playerDeband = !$settings.playerDeband; showGestureOsd(`Deband: ${$settings.playerDeband ? 'On' : 'Off'}`) }
              },
              {
                icon: Cpu,
                label: 'Decoding',
                value: ($settings.playerHwdecMode || 'auto') === 'software' ? 'Software' : 'Auto HW',
                children: [
                  { id: 'auto', label: 'Auto (hardware)' },
                  { id: 'software', label: 'Software (fix glitches)' }
                ].map((m) => ({
                  label: m.label,
                  value: ($settings.playerHwdecMode || 'auto') === m.id ? '✓' : undefined,
                  valueCSS: 'text-white font-size-18 font-weight-very-bold',
                  onSelect: () => { $settings.playerHwdecMode = m.id; showGestureOsd(`Decoding: ${m.label}`) }
                }))
              },
              ...(!SUPPORTS.isAndroid ? [{
                icon: Film,
                label: 'Smooth Motion',
                value: $settings.playerSmoothMotion ? 'On' : 'Off',
                onSelect: () => { $settings.playerSmoothMotion = !$settings.playerSmoothMotion; showGestureOsd(`Smooth Motion: ${$settings.playerSmoothMotion ? 'On' : 'Off'}`) }
              }] : []),
              ...(SUPPORTS.isAndroid ? [{
                icon: Tv,
                label: 'Match Refresh Rate',
                value: $settings.playerMatchFrameRate !== false ? 'On' : 'Off',
                onSelect: () => { $settings.playerMatchFrameRate = $settings.playerMatchFrameRate === false; showGestureOsd(`Match Refresh Rate: ${$settings.playerMatchFrameRate ? 'On' : 'Off'}`) }
              }] : []),
              ...(current?.remoteFile && current?.remoteEpisodeId ? [{
                icon: Tv,
                label: 'Stream Quality',
                value: current.remoteStreamQuality === 'tv-compat' ? 'TV-Friendly' : (current.remoteStreamQuality || 'original'),
                children: [
                  { id: 'original', label: 'Original (direct)' },
                  { id: '720p', label: '720p (transcode)' },
                  { id: '480p', label: '480p (low data)' },
                  { id: 'tv-compat', label: 'TV-Friendly (8-bit H.264)' }
                ].map((q) => ({
                  label: q.label,
                  value: (current.remoteStreamQuality || 'original') === q.id ? '✓' : undefined,
                  valueCSS: 'text-white font-size-18 font-weight-very-bold',
                  close: true,
                  onSelect: () => switchRemoteStreamQuality(q.id)
                }))
              }] : [])
            ]
          }] : []),
          ...(!externalPlayback ? [{
            icon: Volume2,
            label: 'Audio',
            value: activeAudioSummary,
            children: audioSettingsMenuItems
          }] : []),
          ...(!externalPlayback ? [{
            icon: Gauge,
            label: 'Playback',
            value: sleepTimerMode !== 'off' ? sleepTimerLabel : (playbackRate === 1 ? 'Normal' : `${playbackRate.toFixed(1)}x`),
            children: [
              ...(!syncplayActive ? [{
                icon: Gauge,
                label: 'Playback speed',
                value: playbackRate === 1 ? 'Normal' : `${playbackRate.toFixed(1)}x`,
                children: [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8].map(rate => ({
                  label: rate === 1 ? 'Normal' : `${rate}x`,
                  value: playbackRate === rate ? '✓' : undefined,
                  valueCSS: 'text-white font-size-18 font-weight-very-bold',
                  onSelect: () => setRate(rate)
                }))
              }] : []),
              {
                icon: Timer,
                label: 'Sleep Timer',
                value: sleepTimerLabel,
                children: [
                  { label: 'Off', mode: 'off' },
                  { label: 'End of this episode', mode: 'episode' },
                  { label: '15 minutes', mode: 15 },
                  { label: '30 minutes', mode: 30 },
                  { label: '45 minutes', mode: 45 },
                  { label: '60 minutes', mode: 60 }
                ].map((opt) => ({
                  label: opt.label,
                  value: sleepTimerMode === opt.mode ? '✓' : undefined,
                  valueCSS: 'text-white font-size-18 font-weight-very-bold',
                  onSelect: () => setSleepTimer(opt.mode)
                }))
              },
              {
                icon: RefreshCcw,
                label: 'A-B Loop & Frame Step',
                value: abLoopState.a != null ? (abLoopState.b != null ? 'Active' : 'A set') : 'Off',
                children: [
                  { label: 'Set Loop Start (A)', onSelect: () => triggerAbLoop('set-a') },
                  { label: 'Set Loop End (B)', onSelect: () => triggerAbLoop('set-b') },
                  { label: 'Clear A-B Loop', onSelect: () => triggerAbLoop('clear') },
                  { label: SUPPORTS.keybinds ? 'Step Back 1 Frame (,)' : 'Step Back 1 Frame', onSelect: () => stepFrame(-1) },
                  { label: SUPPORTS.keybinds ? 'Step Forward 1 Frame (.)' : 'Step Forward 1 Frame', onSelect: () => stepFrame(1) }
                ]
              },
              ...(orderedChapters.length ? [{
                icon: Milestone,
                label: 'Chapters',
                value: `${orderedChapters.length}`,
                children: orderedChapters.map((ch) => ({
                  label: ch.title.slice(0, 32),
                  value: toTS(ch.startSec),
                  valueCSS: 'text-muted font-size-12',
                  close: true,
                  onSelect: () => {
                    seekTo(ch.startSec, 'exact')
                    showGestureOsd(`Chapter: ${ch.title}`)
                  }
                }))
              }] : []),
              {
                icon: Milestone,
                label: 'Chapter Source',
                value: $settings.playerChapterSkip === 'embedded' ? 'Video file' : 'AniSkip',
                children: [
                  {
                    label: 'Video file',
                    value: $settings.playerChapterSkip === 'embedded' ? '✓' : undefined,
                    valueCSS: 'text-white font-size-18 font-weight-very-bold',
                    onSelect: () => { $settings.playerChapterSkip = 'embedded'; chapters?.useEmbedded() }
                  },
                  {
                    label: 'AniSkip',
                    value: $settings.playerChapterSkip === 'aniskip' ? '✓' : undefined,
                    valueCSS: 'text-white font-size-18 font-weight-very-bold',
                    onSelect: () => { $settings.playerChapterSkip = 'aniskip'; chapters?.load(current, safeduration) }
                  }
                ]
              }
            ]
          }] : []),
          {
            icon: Settings,
            label: 'Tools',
            children: [
              ...(SUPPORTS.isAndroid && !SUPPORTS.isTV && !externalPlayback ? [{
                icon: Lock,
                label: 'Lock Screen Touches',
                close: true,
                onSelect: () => { touchLocked = true; immersed = true; showGestureOsd('Screen locked') }
              }] : []),
              ...(!externalPlayback ? [{
                icon: SlidersVertical,
                label: 'Quick Actions',
                close: true,
                onSelect: () => { quickActionsOpen = true }
              }, {
                icon: Camera,
                label: SUPPORTS.isAndroid && $remoteServerEnabled ? 'Screenshot (Send to PC)' : 'Screenshot',
                close: true,
                onSelect: () => takePlayerScreenshot()
              }, {
                icon: Camera,
                label: 'Clean Screenshot (No Subs)',
                close: true,
                onSelect: () => takePlayerScreenshot({ includeSubs: false })
              }] : []),
              ...(!SUPPORTS.isAndroid && !externalPlayback ? [{
                icon: Film,
                label: 'Clip & GIF Recorder [R]',
                value: clipExporting ? 'Exporting...' : (clipMarkingLive ? 'IN marked' : 'MP4 / GIF'),
                close: true,
                onSelect: () => openClipRecorder()
              }] : []),
              ...(!externalPlayback ? [{
                icon: FilePlus2,
                label: 'Add Subtitles',
                close: true,
                onSelect: () => fileInput.click()
              }, {
                icon: Search,
                label: onlineSubsLoading ? 'Searching…' : 'Search Online Subtitles',
                close: true,
                onSelect: () => runOnlineSubSearch()
              }] : []),
              ...(!SUPPORTS.isAndroid && !externalPlayback && subSyncTool ? [{
                icon: Wand2,
                label: subSyncBusy ? 'Auto-syncing...' : 'Auto-Sync Subtitles',
                value: subSyncTool,
                close: true,
                onSelect: () => autoSyncSubtitleTiming()
              }] : []),
              {
                icon: SquarePen,
                label: 'File Manager',
                close: true,
                onSelect: () => { resolvePrompt = false; modal.toggle(modal.FILE_MANAGER) }
              },
              ...(!syncplayActive && (!externalPlayback || launchedExternal) && (SUPPORTS.isAndroid || $settings.playerPath) ? [{
                icon: SquareArrowOutUpRight,
                label: 'External Player',
                close: true,
                onSelect: () => setCurrent(current, true)
              }] : [])
            ]
          },
          {
            icon: List,
            label: 'Stats',
            value: $stats ? 'On' : 'Off',
            children: [
              {
                icon: List,
                label: 'Player Stats',
                value: $stats ? 'On' : 'Off',
                onSelect: () => toggleStats()
              },
              {
                icon: Info,
                label: 'Transfer Stats',
                value: $settings.playerTorrentStats !== false ? 'On' : 'Off',
                onSelect: () => { $settings.playerTorrentStats = $settings.playerTorrentStats === false }
              }
            ]
          }
        ]}>
        <span class='icon text-white ctrl d-flex align-items-center h-full' title='Player Settings'>
          <EllipsisVertical size='2.5rem' strokeWidth={2.5} />
        </span>
      </NestedDropdown>
      {#if syncplayActive && !miniplayer}
        <button data-focus-tier='pill'
          type='button'
          class='sp-bar-ready-btn ctrl d-inline-flex align-items-center'
          class:is-ready={syncplayReady}
          class:not-ready={!syncplayReady}
          disabled={!$state?.connected}
          title={syncplayReady ? 'Mark not ready' : 'Mark ready'}
          aria-label={syncplayReady ? 'Ready' : 'Not ready'}
          on:click={(e) => { e.currentTarget?.blur?.(); toggleSyncplayReady() }}
        >
          {#if syncplayReady}
            <CheckCircle2 size='1.65rem' />
            <span>Ready</span>
          {:else}
            <XCircle size='1.65rem' />
            <span>Not ready</span>
          {/if}
        </button>
        <button data-focus-tier='pill'
          type='button'
          class='icon text-white ctrl d-flex align-items-center bg-transparent border-0 position-relative sp-player-btn'
          class:sp-active={syncplayDrawerOpen}
          title='{syncplayDrawerOpen ? "Hide" : "Show"} Syncplay panel ({$state?.room || ""})'
          aria-label='Toggle Syncplay room panel'
          on:click={(e) => { syncplayDrawerOpen = !syncplayDrawerOpen; e.currentTarget?.blur?.() }}
        >
          <PanelRight size='2.3rem' strokeWidth={2.3} />
          <span class='sp-btn-dot' class:sp-btn-ready={syncplayReady} class:sp-btn-unready={!syncplayReady} aria-hidden='true'></span>
          {#if syncplayUnread > 0 && !syncplayDrawerOpen}
            <span class='sp-btn-unread'>{syncplayUnread > 9 ? '9+' : syncplayUnread}</span>
          {/if}
        </button>
      {:else if lobbyActive && !miniplayer}
        <button data-focus-tier='pill'
          type='button'
          class='icon text-white ctrl d-flex align-items-center bg-transparent border-0 position-relative sp-player-btn'
          class:sp-active={lobbyPanelOpen}
          title='{lobbyPanelOpen ? "Hide" : "Show"} Watch Together panel'
          aria-label='Toggle Watch Together panel'
          on:click={(e) => { lobbyPanelOpen = !lobbyPanelOpen; e.currentTarget?.blur?.() }}
        >
          <PanelRight size='2.3rem' strokeWidth={2.3} />
          <span class='sp-btn-dot sp-btn-ready' aria-hidden='true'></span>
          {#if lobbyUnread > 0 && !lobbyPanelOpen}
            <span class='sp-btn-unread'>{lobbyUnread > 9 ? '9+' : lobbyUnread}</span>
          {/if}
        </button>
      {/if}
      {#if SUPPORTS.isAndroid && !SUPPORTS.isTV && !miniplayer && !externalPlayback}
        <span class='icon text-white ctrl d-flex align-items-center h-full phone-compact-hide' title='Lock Screen Touches' use:click={() => { touchLocked = true; immersed = true; showGestureOsd('Screen locked') }}>
          <Lock size='2rem' strokeWidth={2.2} />
        </span>
      {/if}
      {#if SUPPORTS.isAndroid ? !SUPPORTS.isTV : ('pictureInPictureEnabled' in document)}
        <span class='icon text-white ctrl d-none align-items-center' class:d-flex={!externalPlayback} title='Popout Window [P]' data-name='togglePopout' use:click={togglePopout}>
          {#if $pictureInPicture}
            <PictureInPicture size='2.5rem' strokeWidth={2.5} />
          {:else}
            <PictureInPicture2 size='2.5rem' strokeWidth={2.5} />
          {/if}
        </span>
      {/if}
      <span class='icon text-white ctrl d-none align-items-center' class:d-flex={!externalPlayback} title='Fullscreen [F]' data-name='toggleFullscreen' use:click={toggleFullscreen}>
        {#if isFullscreen}
          <Minimize size='2.5rem' strokeWidth={2.5} />
        {:else}
          <Maximize size='2.5rem' strokeWidth={2.5} />
        {/if}
      </span>
    </div>
  </div>
  {#if quickActionsOpen && !miniplayer && !externalPlayback}
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-noninteractive-element-interactions -->
    <div class='quick-actions-backdrop position-absolute z-50 d-flex align-items-center justify-content-center' in:scrimFade|global={{ duration: 180 }} out:scrimFade|global={{ duration: 140 }} role='dialog' aria-modal='true' aria-label='Quick Actions' on:click|self={closeQuickActions}>
      <div class='quick-actions-panel' in:modalPop|global={{ duration: 210, sheetOnPhone: true }} out:modalPop|global={{ duration: 160, sheetOnPhone: true, out: true }}>
        <div class='d-flex align-items-center justify-content-between mb-10'>
          <strong class='font-size-16 text-white'>Quick Actions</strong>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm ui-btn-icon' aria-label='Close Quick Actions' on:click={closeQuickActions}>
            <X size='1.6rem' />
          </button>
        </div>
        <div class='qa-section-label'>Audio</div>
        <div class='quick-actions-grid'>
          <button data-focus-tier='none' type='button' class='qa-tile' data-dpad-entry={SUPPORTS.isTV ? '' : undefined} on:click={() => cycleAudioTrack()}>
            <ListMusic size='2rem' />
            <span class='qa-title'>Audio Track</span>
            <span class='qa-val'>{audioTracks.length ? `${audioTracks.findIndex((t) => t.selected) + 1}/${audioTracks.length}` : 'Default'}</span>
          </button>
          <button data-focus-tier='none' type='button' class='qa-tile' class:qa-active={activeAudioNormEffective !== 'off'} on:click={() => cycleAudioNorm()}>
            <Moon size='2rem' />
            <span class='qa-title'>Night Mode</span>
            <span class='qa-val'>{AUDIO_NORM_LABELS[$settings.audioNormMode || 'off'] || 'Off'}</span>
          </button>
          <button data-focus-tier='none' type='button' class='qa-tile' class:qa-active={Boolean($settings.audioDialogueBoost) && activeAudioIs51} on:click={() => toggleDialogueBoost()}>
            <Volume2 size='2rem' />
            <span class='qa-title'>5.1 Dialogue Boost</span>
            <span class='qa-val'>{$settings.audioDialogueBoost ? (activeAudioIs51 ? 'On (5.1)' : 'On (5.1 only)') : 'Off'}</span>
          </button>
          <button data-focus-tier='none' type='button' class='qa-tile' class:qa-active={$volume.boosted && $volume.gain > 1} on:click={() => {
            const pct = volume.cycleBoost(media)
            showGestureOsd(pct <= 100 ? 'Volume Boost: Off' : `Volume Boost: ${pct}%`)
          }}>
            <SlidersVertical size='2rem' />
            <span class='qa-title'>Volume Boost</span>
            <span class='qa-val'>{($volume.boosted && $volume.gain > 1) ? `${$volume.effectivePercent}%` : 'Off'}</span>
          </button>
          <button data-focus-tier='none' type='button' class='qa-tile' class:qa-active={($settings.playerAudioChannels || 'auto') !== 'auto'} on:click={() => cycleAudioChannels()}>
            <Volume1 size='2rem' />
            <span class='qa-title'>Channel Mix</span>
            <span class='qa-val'>{AUDIO_CHANNELS_LABELS[$settings.playerAudioChannels || 'auto'] || 'Auto'}</span>
          </button>
          <button data-focus-tier='none' type='button' class='qa-tile' class:qa-active={($settings.playerAudioEq || 'flat') !== 'flat'} on:click={() => cycleAudioEq()}>
            <SlidersVertical size='2rem' />
            <span class='qa-title'>Equalizer</span>
            <span class='qa-val'>{AUDIO_EQ_LABELS[$settings.playerAudioEq || 'flat'] || 'Flat'}</span>
          </button>
        </div>
        <div class='qa-section-label'>Video</div>
        <div class='quick-actions-grid'>
          <button data-focus-tier='none' type='button' class='qa-tile' class:qa-active={normalizeShaderPresetId($settings.playerShaderPreset || 'off') !== 'off' && !compareOriginalShader} on:click={() => {
            const order = playerShaderMenuPresets.map((p) => p.id)
            const cur = normalizeShaderPresetId($settings.playerShaderPreset || 'off')
            const next = order[(order.indexOf(cur) + 1) % order.length] || 'off'
            selectPlayerShader(next)
          }}>
            <Sparkles size='2rem' />
            <span class='qa-title'>Enhancement</span>
            <span class='qa-val'>{activeShaderDisplay}</span>
          </button>
          <button data-focus-tier='none' type='button' class='qa-tile' class:qa-active={compareOriginalShader} on:click={() => toggleCompareOriginal()}>
            <Eye size='2rem' />
            <span class='qa-title'>Compare</span>
            <span class='qa-val'>{compareOriginalShader ? 'Showing Original' : 'Enhanced'}</span>
          </button>
          <button data-focus-tier='none' type='button' class='qa-tile' class:qa-active={($settings.playerVideoAspect || 'auto') !== 'auto'} on:click={() => cycleVideoAspect()}>
            <Proportions size='2rem' />
            <span class='qa-title'>Zoom &amp; Aspect</span>
            <span class='qa-val'>{ASPECT_LABELS[$settings.playerVideoAspect || 'auto'] || 'Fit'}</span>
          </button>
          <button data-focus-tier='none' type='button' class='qa-tile' class:qa-active={($settings.playerToneMapping || 'auto') !== 'auto'} on:click={() => cycleToneMapping()}>
            <Sun size='2rem' />
            <span class='qa-title'>HDR Tone-Map</span>
            <span class='qa-val'>{TONE_MAPPING_LABELS[$settings.playerToneMapping || 'auto'] || 'Auto'}</span>
          </button>
          <button data-focus-tier='none' type='button' class='qa-tile' class:qa-active={Boolean($settings.playerDeband)} on:click={() => {
            $settings.playerDeband = !$settings.playerDeband
            showGestureOsd(`Deband: ${$settings.playerDeband ? 'On' : 'Off'}`)
          }}>
            <Contrast size='2rem' />
            <span class='qa-title'>Deband Video</span>
            <span class='qa-val'>{$settings.playerDeband ? 'On' : 'Off'}</span>
          </button>
          <button data-focus-tier='none' type='button' class='qa-tile' class:qa-active={($settings.playerHwdecMode || 'auto') === 'software'} on:click={() => {
            const next = ($settings.playerHwdecMode || 'auto') === 'software' ? 'auto' : 'software'
            $settings.playerHwdecMode = next
            showGestureOsd(`Decoding: ${next === 'software' ? 'Software' : 'Auto (Hardware)'}`)
          }}>
            <Cpu size='2rem' />
            <span class='qa-title'>Decoding</span>
            <span class='qa-val'>{($settings.playerHwdecMode || 'auto') === 'software' ? 'Software' : 'Auto HW'}</span>
          </button>
          {#if !SUPPORTS.isAndroid}
            <button data-focus-tier='none' type='button' class='qa-tile' class:qa-active={Boolean($settings.playerSmoothMotion)} on:click={() => {
              $settings.playerSmoothMotion = !$settings.playerSmoothMotion
              showGestureOsd(`Smooth Motion: ${$settings.playerSmoothMotion ? 'On' : 'Off'}`)
            }}>
              <Film size='2rem' />
              <span class='qa-title'>Smooth Motion</span>
              <span class='qa-val'>{$settings.playerSmoothMotion ? 'On' : 'Off'}</span>
            </button>
          {/if}
          {#if SUPPORTS.isAndroid}
            <button data-focus-tier='none' type='button' class='qa-tile' class:qa-active={$settings.playerMatchFrameRate !== false} on:click={() => {
              $settings.playerMatchFrameRate = $settings.playerMatchFrameRate === false
              showGestureOsd(`Match Refresh Rate: ${$settings.playerMatchFrameRate ? 'On' : 'Off'}`)
            }}>
              <Tv size='2rem' />
              <span class='qa-title'>Match Refresh Rate</span>
              <span class='qa-val'>{$settings.playerMatchFrameRate !== false ? 'On' : 'Off'}</span>
            </button>
          {/if}
        </div>
        <div class='qa-section-label'>Playback &amp; Tools</div>
        <div class='quick-actions-grid'>
          <button data-focus-tier='none' type='button' class='qa-tile' on:click={() => cycleSubtitles()}>
            <Captions size='2rem' />
            <span class='qa-title'>Subtitles</span>
            <span class='qa-val'>{activeSubId === 'no' ? 'Off' : `Track #${activeSubId}`}</span>
          </button>
          <button data-focus-tier='none' type='button' class='qa-tile' class:qa-active={sleepTimerMode !== 'off'} on:click={() => {
            const order = ['off', 'episode', 15, 30, 45, 60]
            const next = order[(order.indexOf(sleepTimerMode) + 1) % order.length]
            setSleepTimer(next)
          }}>
            <Timer size='2rem' />
            <span class='qa-title'>Sleep Timer</span>
            <span class='qa-val'>{sleepTimerLabel}</span>
          </button>
          <button data-focus-tier='none' type='button' class='qa-tile' on:click={() => setSubDelay(Number((Number(subDelay) - 0.1).toFixed(1)))}>
            <ClockArrowDown size='2rem' />
            <span class='qa-title'>Sub Delay -0.1s</span>
            <span class='qa-val'>{subDelay > 0 ? `+${subDelay}s` : `${subDelay}s`}</span>
          </button>
          <button data-focus-tier='none' type='button' class='qa-tile' on:click={() => setSubDelay(Number((Number(subDelay) + 0.1).toFixed(1)))}>
            <ClockArrowUp size='2rem' />
            <span class='qa-title'>Sub Delay +0.1s</span>
            <span class='qa-val'>{subDelay > 0 ? `+${subDelay}s` : `${subDelay}s`}</span>
          </button>
          {#if drawerEpisodes.length}
            <button data-focus-tier='none' type='button' class='qa-tile' on:click={() => openPlayerDrawer('episodes')}>
              <ListOrdered size='2rem' />
              <span class='qa-title'>Episodes</span>
              <span class='qa-val'>{media?.episode != null ? `Ep ${media.episode} / ${drawerEpisodes.length}` : `${drawerEpisodes.length} files`}</span>
            </button>
          {/if}
          {#if orderedChapters.length}
            <button data-focus-tier='none' type='button' class='qa-tile' on:click={() => openPlayerDrawer('chapters')}>
              <Milestone size='2rem' />
              <span class='qa-title'>Chapters</span>
              <span class='qa-val'>{activeChapterIndex >= 0 ? orderedChapters[activeChapterIndex].title : `${orderedChapters.length} chapters`}</span>
            </button>
          {/if}
          <button data-focus-tier='none' type='button' class='qa-tile' on:click={() => { closeQuickActions(); takePlayerScreenshot() }}>
            <Camera size='2rem' />
            <span class='qa-title'>Screenshot</span>
            <span class='qa-val'>{SUPPORTS.isAndroid && $remoteServerEnabled ? 'Send to PC' : ($settings.screenshotIncludeSubs === false ? 'No subs' : 'With subs')}</span>
          </button>
          <button data-focus-tier='none' type='button' class='qa-tile' on:click={() => { closeQuickActions(); takePlayerScreenshot({ includeSubs: false }) }}>
            <ScreenShare size='2rem' />
            <span class='qa-title'>Clean Shot</span>
            <span class='qa-val'>{SUPPORTS.isAndroid && $remoteServerEnabled ? 'No subs to PC' : (SUPPORTS.keybinds ? 'No subtitles [Z]' : 'No subtitles')}</span>
          </button>
          {#if !SUPPORTS.isAndroid}
            <button data-focus-tier='none' type='button' class='qa-tile' class:qa-active={clipMarkingLive} on:click={() => { closeQuickActions(); openClipRecorder() }}>
              <Film size='2rem' />
              <span class='qa-title'>Clip / GIF</span>
              <span class='qa-val'>{clipMarkingLive ? 'Recording IN...' : 'MP4 / GIF [R]'}</span>
            </button>
          {/if}
          {#if activeSubId !== 'no'}
            <button data-focus-tier='none' type='button' class='qa-tile' on:click={() => { closeQuickActions(); copyCurrentSubtitle() }}>
              <Copy size='2rem' />
              <span class='qa-title'>Copy Sub Line</span>
              <span class='qa-val'>{SUPPORTS.keybinds ? '[K]' : 'To clipboard'}</span>
            </button>
          {/if}
          {#if !SUPPORTS.isTV && (($remoteHostStatus?.connectedDevices || []).some((d) => d.deviceKind === 'tv') || ($remoteConnectedDevices || []).some((d) => d.deviceKind === 'tv'))}
            <button data-focus-tier='none' type='button' class='qa-tile' on:click={() => { closeQuickActions(); handoffPlaybackToDevice() }}>
              <Send size='2rem' />
              <span class='qa-title'>Continue on TV</span>
            </button>
          {/if}
        </div>
      </div>
    </div>
  {/if}
  {#if episodeDrawerOpen && !miniplayer}
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-noninteractive-element-interactions -->
    <div class='episode-drawer-backdrop position-absolute z-50 d-flex justify-content-end' in:scrimFade|global={{ duration: 180 }} out:scrimFade|global={{ duration: 150 }} role='dialog' aria-modal='true' aria-label={drawerTab === 'chapters' ? 'Chapters' : 'Episodes'} on:click|self={closeEpisodeDrawer}>
      <div class='episode-drawer d-flex flex-column' in:drawerSlide|global={{ side: 'right', duration: 260 }} out:drawerSlide|global={{ side: 'right', duration: 200, out: true }}>
        <div class='episode-drawer-head d-flex align-items-center justify-content-between pb-10 mb-10'>
          <div class='mw-0'>
            <strong class='font-size-16 text-white d-block text-truncate'>{media?.title || media?.media?.title?.userPreferred || (drawerTab === 'chapters' ? 'Chapters' : 'Episodes')}</strong>
            <span class='font-size-12 text-muted'>
              {#if drawerTab === 'chapters'}
                {orderedChapters.length} chapter{orderedChapters.length === 1 ? '' : 's'}
              {:else}
                {drawerEpisodes.length} episode{drawerEpisodes.length === 1 ? '' : 's'}
              {/if}
            </span>
          </div>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm ui-btn-icon flex-shrink-0' aria-label='Close drawer' on:click={closeEpisodeDrawer}>
            <X size='1.6rem' />
          </button>
        </div>
        {#if drawerEpisodes.length && orderedChapters.length}
          <div class='d-flex mb-10' style='gap: 0.45rem;'>
            <button type='button' class='ui-tab pl-tab-sm flex-grow-1' class:active={drawerTab === 'episodes'} on:click={() => { drawerTab = 'episodes' }}>
              Episodes ({drawerEpisodes.length})
            </button>
            <button type='button' class='ui-tab pl-tab-sm flex-grow-1' class:active={drawerTab === 'chapters'} on:click={() => { drawerTab = 'chapters' }}>
              Chapters ({orderedChapters.length})
            </button>
          </div>
        {/if}
        <div class='episode-drawer-list d-flex flex-column flex-grow-1 overflow-y-auto' style='gap: 0.45rem;'>
          {#key drawerTab}
          <div class='d-flex flex-column' style:gap='0.45rem' in:scrimFade|global={{ duration: 140 }}>
          {#if drawerTab === 'chapters' && orderedChapters.length}
            {#each orderedChapters as ch, idx (ch.index)}
              <button data-focus-tier='none'
                type='button'
                class='episode-row d-flex align-items-center justify-content-between text-left'
                class:ep-active={idx === activeChapterIndex}
                data-dpad-entry={idx === activeChapterIndex && SUPPORTS.isTV ? '' : undefined}
                on:click={() => { seekTo(ch.startSec, 'exact'); showGestureOsd(`Chapter: ${ch.title}`); closeEpisodeDrawer() }}
              >
                <div class='d-flex align-items-center mw-0' style='gap: 0.7rem;'>
                  <span class='ep-num flex-shrink-0'>{toTS(ch.startSec)}</span>
                  <span class='font-size-13 text-truncate'>{ch.title}</span>
                </div>
                {#if idx === activeChapterIndex}
                  <span class='pl-chip pl-chip-active font-size-10 flex-shrink-0'>Now</span>
                {/if}
              </button>
            {/each}
          {:else}
            {#each drawerEpisodes as item (item.key)}
              <button data-focus-tier='none'
                type='button'
                class='episode-row d-flex align-items-center justify-content-between text-left'
                class:ep-active={item.active}
                data-dpad-entry={item.active && SUPPORTS.isTV ? '' : undefined}
                on:click={() => selectDrawerEpisode(item)}
              >
                <div class='d-flex align-items-center mw-0' style='gap: 0.7rem;'>
                  <span class='ep-num flex-shrink-0'>Ep {item.ep}</span>
                  <span class='font-size-13 text-truncate'>{item.title}</span>
                </div>
                <div class='d-flex align-items-center flex-shrink-0' style='gap: 0.4rem;'>
                  {#if item.onPc}
                    <span class='pl-chip font-size-10'>Ready</span>
                  {/if}
                  {#if item.active}
                    <span class='pl-chip pl-chip-active font-size-10'>Playing</span>
                  {:else if item.watched}
                    <CheckCircle2 size='1.4rem' class='text-success' />
                  {/if}
                </div>
              </button>
            {/each}
          {/if}
          </div>
          {/key}
        </div>
      </div>
    </div>
  {/if}
  {#if seriesRateOpen && !miniplayer && media?.media}
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-noninteractive-element-interactions -->
    <div class='quick-actions-backdrop position-absolute z-50 d-flex align-items-center justify-content-center' in:scrimFade|global={{ duration: 180 }} out:scrimFade|global={{ duration: 140 }} role='dialog' aria-modal='true' aria-label='Rate Completed Series' on:click|self={closeSeriesRatingScreen}>
      <div class='series-rate-card d-flex flex-column align-items-center text-center' in:modalPop|global={{ duration: 210, sheetOnPhone: true }} out:modalPop|global={{ duration: 160, sheetOnPhone: true, out: true }}>
        <div class='d-flex align-items-center justify-content-between w-full mb-10'>
          <span class='pl-chip pl-chip-success font-size-12 px-10 py-5'>Series Completed</span>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm ui-btn-icon' aria-label='Close rating screen' on:click={closeSeriesRatingScreen}>
            <X size='1.6rem' />
          </button>
        </div>
        {#if media.media.coverImage?.large || media.media.coverImage?.medium}
          <img
            src={media.media.coverImage.large || media.media.coverImage.medium}
            alt={anilistClient.title(media.media)}
            class='series-rate-poster mb-10'
          />
        {/if}
        <h4 class='font-weight-bold text-white mb-15 text-truncate mw-full'>{anilistClient.title(media.media)}</h4>
        <div class='series-stars-row d-flex align-items-center justify-content-center flex-wrap mb-10' role='radiogroup' aria-label='Score from 1 to 10 stars'>
          {#each [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as starVal (starVal)}
            {@const filled = (seriesRateHover || seriesRateStars) >= starVal}
            <button data-focus-tier='pill'
              type='button'
              class='series-star-btn'
              class:star-filled={filled}
              role='radio'
              aria-checked={seriesRateStars === starVal}
              aria-label={`${starVal} of 10 stars`}
              data-dpad-entry={starVal === (seriesRateStars || 8) && SUPPORTS.isTV ? '' : undefined}
              on:mouseenter={() => { seriesRateHover = starVal }}
              on:mouseleave={() => { seriesRateHover = 0 }}
              on:focus={() => { seriesRateHover = starVal }}
              on:blur={() => { seriesRateHover = 0 }}
              on:click={() => { seriesRateStars = starVal }}
            >
              <Star size='2.2rem' fill={filled ? 'currentColor' : 'none'} />
              <span class='font-size-10'>{starVal}</span>
            </button>
          {/each}
        </div>
        <div class='font-size-14 font-weight-semi-bold text-white mb-15'>
          {SERIES_SCORE_LABELS[seriesRateHover || seriesRateStars] || SERIES_SCORE_LABELS[0]}
        </div>
        <div class='d-flex flex-wrap align-items-center justify-content-center mb-15 font-size-12 text-muted' style='gap: 0.75rem;'>
          <span class='pl-chip px-10 py-5'>Completed: {seriesCompletedTodayLabel}</span>
          {#if media.media.episodes}
            <span class='pl-chip px-10 py-5'>Episodes: {media.media.episodes} / {media.media.episodes}</span>
          {/if}
        </div>
        <div class='d-flex align-items-center justify-content-center w-full' style='gap: 0.85rem;'>
          <button type='button' class='ui-btn ui-btn-primary px-20' disabled={seriesRateSaving} on:click={saveSeriesRating}>
            {seriesRateSaving ? 'Saving...' : (seriesRateStars > 0 ? `Save ${seriesRateStars}/10 & Complete` : 'Mark Completed')}
          </button>
          <button type='button' class='ui-btn ui-btn-quiet px-15' disabled={seriesRateSaving} on:click={closeSeriesRatingScreen}>
            Skip
          </button>
        </div>
        {#if nextSequelMedia}
          <div class='sequel-card d-flex align-items-center justify-content-between w-full mt-15 text-left'>
            <div class='d-flex align-items-center mw-0' style='gap: 0.9rem;'>
              {#if nextSequelMedia.coverImage?.medium || nextSequelMedia.coverImage?.large}
                <img src={nextSequelMedia.coverImage.medium || nextSequelMedia.coverImage.large} alt='' class='sequel-thumb flex-shrink-0' />
              {/if}
              <div class='mw-0'>
                <div class='font-size-11 text-muted font-weight-bold text-uppercase'>Up Next: Sequel</div>
                <div class='font-size-14 font-weight-bold text-white text-truncate'>{anilistClient.title(nextSequelMedia)}</div>
                <div class='font-size-12 text-muted'>
                  {nextSequelMedia.format || 'ANIME'}{#if nextSequelMedia.episodes} · {nextSequelMedia.episodes} eps{/if}{#if nextSequelMedia.status === 'NOT_YET_RELEASED'} · Upcoming{/if}
                </div>
              </div>
            </div>
            <button type='button' class='ui-btn ui-btn-primary ui-btn-sm flex-shrink-0' on:click={startNextSequel}>
              <span>{nextSequelMedia.status === 'NOT_YET_RELEASED' ? 'View Sequel' : 'Start Sequel'}</span>
              <ArrowRight size='1.4rem' />
            </button>
          </div>
        {/if}
      </div>
    </div>
  {/if}
  {#if clipRecorderOpen && !SUPPORTS.isAndroid && !miniplayer}
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-noninteractive-element-interactions -->
    <div class='quick-actions-backdrop position-absolute z-50 d-flex align-items-center justify-content-center' in:scrimFade|global={{ duration: 180 }} out:scrimFade|global={{ duration: 140 }} role='dialog' aria-modal='true' aria-label='Clip and GIF Recorder' on:click|self={closeClipRecorder}>
      <div class='clip-recorder-card d-flex flex-column' in:modalPop|global={{ duration: 200 }} out:modalPop|global={{ duration: 150, out: true }}>
        <div class='d-flex align-items-center justify-content-between mb-10'>
          <div class='d-flex align-items-center' style='gap: 0.6rem;'>
            <Film size='1.9rem' class='text-white' />
            <strong class='text-white' style='font-size: 1.7rem;'>Clip &amp; GIF Recorder</strong>
          </div>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm ui-btn-icon' aria-label='Close Clip Recorder' on:click={closeClipRecorder}>
            <X size='1.6rem' />
          </button>
        </div>
        {#if !$settings.clipRecorderEnabled || !clipEngineInstalled}
          <div class='d-flex flex-column' style='gap: 1rem;'>
            <div class='font-size-13 text-muted' style='line-height: 1.5;'>
              Downloads the Clip Maker add-on (~45 MB). Turn it off in Settings &gt; Player to remove it.
            </div>
            {#if clipEngineInstalling}
              <div class='d-flex flex-column' style='gap: 0.45rem;'>
                <div class='font-size-12 text-white font-weight-semi-bold'>
                  {clipEnginePercent >= 99 ? 'Finishing setup...' : `Downloading Clip Maker add-on... ${clipEnginePercent}%`}
                </div>
                <div class='clip-install-bar'>
                  <div class='clip-install-bar-fill' style='width: {Math.max(5, clipEnginePercent)}%;'></div>
                </div>
              </div>
            {/if}
            {#if clipEngineError}
              <div class='font-size-12 text-danger'>{clipEngineError}</div>
            {/if}
            <div class='d-flex align-items-center justify-content-end pt-10 clip-foot-sep' style='gap: 0.65rem;'>
              <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click={closeClipRecorder}>Not now</button>
              <button type='button' class='ui-btn ui-btn-primary ui-btn-sm px-15' disabled={clipEngineInstalling} on:click={enableAndInstallClipMaker}>
                {clipEngineInstalling ? 'Downloading...' : 'Enable & Download Clip Maker'}
              </button>
            </div>
          </div>
        {:else}
        <div class='d-flex flex-wrap align-items-center mb-10' style='gap: 0.45rem;'>
          <span class='font-size-12 text-muted mr-5'>Quick grab:</span>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' disabled={clipExporting} on:click={() => setClipPresetLast(10)}>Last 10s</button>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' disabled={clipExporting} on:click={() => setClipPresetLast(15)}>Last 15s</button>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' disabled={clipExporting} on:click={() => setClipPresetLast(30)}>Last 30s</button>
          {#if abLoopState.a != null && abLoopState.b != null}
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' disabled={clipExporting} on:click={() => { clipStartSec = Number(abLoopState.a.toFixed(2)); clipEndSec = Number(abLoopState.b.toFixed(2)) }}>Use A-B Loop</button>
          {/if}
        </div>
        <div class='clip-bounds-grid mb-10'>
          <div class='clip-bound-box'>
            <div class='d-flex align-items-center justify-content-between mb-5'>
              <span class='font-size-12 text-muted font-weight-semi-bold'>Start ({toTS(clipStartSec)})</span>
              <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm font-size-11' style='--ui-btn-height: 2.4rem; --ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => { clipStartSec = Number(getEffectiveTime().toFixed(2)); if (clipEndSec <= clipStartSec) clipEndSec = Number((clipStartSec + 5).toFixed(2)) }}>Mark Now</button>
            </div>
            <div class='d-flex align-items-center' style='gap: 0.35rem;'>
              <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => nudgeClipBound('start', -1)}>-1s</button>
              <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => nudgeClipBound('start', -0.25)}>-0.25</button>
              <input type='number' class='form-control form-control-sm bg-dark-light text-center' step='0.1' min='0' max={safeduration || 99999} disabled={clipExporting} bind:value={clipStartSec} />
              <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => nudgeClipBound('start', 0.25)}>+0.25</button>
              <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => nudgeClipBound('start', 1)}>+1s</button>
            </div>
          </div>
          <div class='clip-bound-box'>
            <div class='d-flex align-items-center justify-content-between mb-5'>
              <span class='font-size-12 text-muted font-weight-semi-bold'>End ({toTS(clipEndSec)})</span>
              <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm font-size-11' style='--ui-btn-height: 2.4rem; --ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => { clipEndSec = Number(getEffectiveTime().toFixed(2)); if (clipEndSec <= clipStartSec) clipStartSec = Math.max(0, Number((clipEndSec - 5).toFixed(2))) }}>Mark Now</button>
            </div>
            <div class='d-flex align-items-center' style='gap: 0.35rem;'>
              <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => nudgeClipBound('end', -1)}>-1s</button>
              <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => nudgeClipBound('end', -0.25)}>-0.25</button>
              <input type='number' class='form-control form-control-sm bg-dark-light text-center' step='0.1' min='0.2' max={safeduration || 99999} disabled={clipExporting} bind:value={clipEndSec} />
              <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => nudgeClipBound('end', 0.25)}>+0.25</button>
              <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => nudgeClipBound('end', 1)}>+1s</button>
            </div>
          </div>
        </div>
        <div class='d-flex flex-wrap align-items-center justify-content-between mb-10' style='gap: 0.75rem;'>
          <div class='d-flex align-items-center' style='gap: 0.4rem;'>
            <span class='font-size-12 text-muted mr-5'>Format:</span>
            <button type='button' class='ui-tab pl-tab-sm' class:active={clipFormat === 'mp4'} disabled={clipExporting} on:click={() => { clipFormat = 'mp4' }}>MP4 Clip</button>
            <button type='button' class='ui-tab pl-tab-sm' class:active={clipFormat === 'webm'} disabled={clipExporting} on:click={() => { clipFormat = 'webm' }}>WebM</button>
            <button type='button' class='ui-tab pl-tab-sm' class:active={clipFormat === 'gif'} disabled={clipExporting} on:click={() => { clipFormat = 'gif' }}>GIF</button>
          </div>
          <div class='custom-checkbox d-flex align-items-center mb-0'>
            <input type='checkbox' id='clip-burn-subs' disabled={clipExporting} bind:checked={clipIncludeSubs} />
            <label for='clip-burn-subs' class='font-size-13 text-white mb-0 pointer'>Burn in subtitles</label>
          </div>
        </div>
        {#if clipFormat === 'gif'}
          <div class='d-flex flex-wrap align-items-center mb-10' style='gap: 0.75rem;'>
            <div class='d-flex align-items-center' style='gap: 0.35rem;'>
              <span class='font-size-12 text-muted'>Width:</span>
              {#each [480, 640, 720] as w}
                <button type='button' class='ui-tab pl-tab-sm' class:active={clipGifWidth === w} disabled={clipExporting} on:click={() => { clipGifWidth = w; $settings.clipGifWidth = w }}>{w}p</button>
              {/each}
            </div>
            <div class='d-flex align-items-center' style='gap: 0.35rem;'>
              <span class='font-size-12 text-muted'>FPS:</span>
              {#each [15, 24] as f}
                <button type='button' class='ui-tab pl-tab-sm' class:active={clipGifFps === f} disabled={clipExporting} on:click={() => { clipGifFps = f; $settings.clipGifFps = f }}>{f} fps</button>
              {/each}
            </div>
          </div>
        {/if}
        <div class='d-flex align-items-center justify-content-between flex-wrap pt-10 clip-foot-sep' style='gap: 0.65rem;'>
          <div class='font-size-12 text-muted'>
            Duration: <strong class='text-white'>{Math.max(0, Number(clipEndSec) - Number(clipStartSec)).toFixed(1)}s</strong>
            {#if clipFormat === 'gif' && (Number(clipEndSec) - Number(clipStartSec)) > 30}
              <span class='text-warning ml-5'>(GIF capped at 30s)</span>
            {/if}
          </div>
          <div class='d-flex align-items-center' style='gap: 0.55rem;'>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' disabled={clipExporting} on:click={() => { MPV.openClipsFolder().catch(() => {}) }}>
              <FolderOpen size='1.4rem' />
              <span>Open Folder</span>
            </button>
            {#if clipExporting}
              <button type='button' class='ui-btn ui-btn-danger ui-btn-sm' on:click={cancelClipExport}>Cancel Export</button>
            {:else}
              <button type='button' class='ui-btn ui-btn-primary ui-btn-sm px-15' disabled={Number(clipEndSec) <= Number(clipStartSec) + 0.2} on:click={runClipExport}>
                Export {clipFormat.toUpperCase()}
              </button>
            {/if}
          </div>
        </div>
        {/if}
      </div>
    </div>
  {/if}
</div>
<SyncplayOverlay mode='panel' bind:open={syncplayDrawerOpen} {miniplayer} {isFullscreen} bind:unreadCount={syncplayUnread} />
<OnlineLobbyPanel bind:open={lobbyPanelOpen} {miniplayer} {isFullscreen} bind:unreadCount={lobbyUnread} />
</div>

<style>
  .mpv-viewport {
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    pointer-events: none;
  }
  .mpv-canvas {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
    pointer-events: none;
  }
  .fitWidth .mpv-canvas {
    object-fit: cover !important;
  }
  .custom-range {
    color: var(--accent-color);
    --thumb-height: 0px;
    --track-height: 3px;
    --track-color: hsla(var(--white-color-hsl), 0.2);
    --brightness-hover: 120%;
    --brightness-down: 80%;
    --clip-edges: 2px;
    --target-height: max(var(--track-height), var(--thumb-height));
    position: relative;
    background: hsla(var(--white-color-hsl), 0);
    overflow: hidden;
    transition: all ease 100ms;
    appearance: none;
  }
  .custom-range:hover {
    --thumb-height: 12px;
  }

  .custom-range:active {
    cursor: grabbing;
  }
  .custom-range::-webkit-slider-runnable-track {
    height: var(--target-height);
    position: relative;
        background: linear-gradient(var(--track-color) 0 0) scroll no-repeat center /
      100% calc(var(--track-height));
  }

  .custom-range::-webkit-slider-thumb {
    position: relative;
    height: var(--thumb-height);
    width: var(--thumb-width, var(--thumb-height));
    -webkit-appearance: none;
    --thumb-radius: calc((var(--target-height) * 0.5) - 1px);
    --clip-top: calc((var(--target-height) - var(--track-height)) * 0.5);
    --clip-bottom: calc(var(--target-height) - var(--clip-top));
    --clip-further: calc(100% + 1px);
    --box-fill: calc(-100vmax - var(--thumb-width, var(--thumb-height))) 0 0
      100vmax currentColor;

    background: linear-gradient(currentColor 0 0) scroll no-repeat left center /
      50% calc(var(--track-height) + 1px);
    background-color: currentColor;
    box-shadow: var(--box-fill);
    border-radius: var(--thumb-width, var(--thumb-height));

    filter: brightness(100%);
    clip-path: polygon(
      100% -1px,
      var(--clip-edges) -1px,
      0 var(--clip-top),
      -100vmax var(--clip-top),
      -100vmax var(--clip-bottom),
      0 var(--clip-bottom),
      var(--clip-edges) 100%,
      var(--clip-further) var(--clip-further)
    );
  }

  .custom-range:hover::-webkit-slider-thumb {
    filter: brightness(var(--brightness-hover));
    cursor: grab;
  }

  .custom-range:active::-webkit-slider-thumb {
    filter: brightness(var(--brightness-down));
    cursor: grabbing;
  }

  .custom-range:focus {
    outline: none;
  }

  .bind {
    font-size: 1.8rem;
    font-weight: bold;
    display: flex;
    justify-content: center;
    align-items: center;
    height: 100%;
  }
  .stats {
    font-size: 2.3rem;
    padding-top: 1.5rem;
    white-space: nowrap;
    font-weight: 600;
    font-family: Roboto, Arial, Helvetica, sans-serif;
  }
  .player-prompt {
    top: 0;
    margin-top: 7.4rem;
    width: min(44rem, calc(100vw - 3.2rem));
    padding: 1.5rem 1.7rem;
    border-radius: 0.85rem;
    background: var(--dark-color);
    background: color-mix(in srgb, var(--dark-color) 94%, transparent);
    backdrop-filter: blur(12px);
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.12);
    box-shadow: 0 1.4rem 3.4rem hsla(var(--black-color-hsl), 0.6);
    font-family: Nunito, 'Nunito Sans', Roboto, sans-serif;
    text-align: left;
    pointer-events: auto;
  }
  .player-prompt-body {
    display: flex;
    align-items: flex-start;
    gap: 1rem;
  }
  .player-prompt-icon {
    flex: 0 0 auto;
    padding-top: 0.15rem;
    color: hsla(var(--white-color-hsl), 0.8);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .player-prompt-copy {
    min-width: 0;
    flex: 1 1 auto;
  }
  .player-prompt-title {
    font-size: 1.48rem;
    font-weight: 700;
    color: var(--white-color);
    line-height: 1.25;
  }
  .player-prompt-text {
    margin-top: 0.35rem;
    font-size: 1.28rem;
    line-height: 1.45;
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .player-prompt-actions {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 0.8rem;
    margin-top: 1.4rem;
  }
  .prompt-btn {
    height: 3.2rem;
    padding: 0 1.35rem;
    border-radius: 0.5rem;
    font-size: 1.28rem;
    font-weight: 600;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    scale: 1 !important;
    transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
  }
  /* A finger: the prompt's buttons are 36 pixels tall (28 before, review of 4 Dec). */
  @media (pointer: coarse) {
    .prompt-btn {
      height: max(3.2rem, var(--button-height));
    }
  }
  /* On a TV the prompt's text and buttons read from the sofa: 1.28rem was 12 pixels (review of 4 Dec). */
  :global(:root.tv) .player-prompt-text {
    font-size: 1.35rem;
  }
  :global(:root.tv) .prompt-btn {
    font-size: 1.35rem;
    white-space: nowrap;
  }
  @media (hover: none) and (pointer: none) {
    .player-prompt-text {
      font-size: 1.35rem;
    }
    .prompt-btn {
      font-size: 1.35rem;
      white-space: nowrap;
    }
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .prompt-btn:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }
  .prompt-btn-quiet {
    background: hsla(var(--white-color-hsl), 0.08);
    border: 0;
    color: hsla(var(--white-color-hsl), 0.9);
  }
  .prompt-btn-quiet:hover {
    background: hsla(var(--white-color-hsl), 0.15);
    color: hsl(var(--white-color-hsl));
  }
  .prompt-btn-primary {
    background: hsl(var(--white-color-hsl));
    border: 0;
    color: hsl(var(--dark-color-hsl));
  }
  .prompt-btn-primary:hover {
    background: hsla(var(--white-color-hsl), 0.86);
    color: hsl(var(--dark-color-hsl));
  }
  :global(:root.tv) .prompt-btn-primary {
    background: var(--tv-primary-rest-bg);
    color: #ffffff;
  }
  :global(:root.tv) .prompt-btn-primary:focus,
  :global(:root.tv) .prompt-btn-quiet:focus,
  :global(:root.gamepad-nav) .prompt-btn-primary:focus,
  :global(:root.gamepad-nav) .prompt-btn-quiet:focus {
    outline: none !important;
    background: #ffffff !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  .miniplayer {
    height: auto !important;
    cursor: pointer !important;
  }
  .miniplayer .top,
  .miniplayer .bottom, .miniplayer .skip {
    display: none !important;
  }
  .miniplayer .mpv-viewport {
    position: relative !important;
    width: 100%;
    height: auto !important;
    aspect-ratio: var(--mpv-aspect, 16 / 9);
  }
  @supports not (aspect-ratio: 1) {
    .miniplayer .mpv-viewport {
      height: 0 !important;
      padding-top: 56.25%;
    }
  }
  .miniplayer .mpv-canvas {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
  }
  .bg-tp {
    background: hsla(var(--black-color-hsl), 0.73);
    backdrop-filter: blur(10px);
  }

  .player {
    user-select: none;
    font-family: Roboto, Arial, Helvetica, sans-serif;
    background: var(--black-color);
  }
  :global(html.mpv-transparent-surface) .player-workspace:not(.miniplayer),
  :global(html.mpv-transparent-surface) .player:not(.miniplayer) {
    background: transparent !important;
  }

  .pip .mpv-viewport {
    opacity: 0.1%;
  }

  .icon {
    font-size: 2.8rem;
    padding: 1.5rem;
    display: flex;
  }

  .immersed {
    cursor: none;
  }

  .immersed .middle .ctrl,
  .immersed .top,
  .immersed .bottom, .immersed .skip {
    pointer-events: none;
    opacity: 0;
  }
  /* Phone: Keep Skip Intro/Outro visible & tappable throughout its active window even when HUD immerses, and pad HUD safely around cutouts. */
  :global(:root.phone) .immersed .skip {
    pointer-events: auto !important;
    opacity: 0.92 !important;
  }
  :global(:root.phone) .skip {
    min-height: 38px;
    padding: 0 14px;
    border-radius: var(--base-border-radius, 0.4rem);
    bottom: max(20px, var(--safe-area-bottom, 0px)) !important;
    right: max(16px, var(--safe-area-right, 0px)) !important;
  }
  :global(:root.phone) .top {
    padding-top: max(10px, var(--safe-area-top, 0px)) !important;
    padding-left: max(12px, var(--safe-area-left, 0px)) !important;
    padding-right: max(12px, var(--safe-area-right, 0px)) !important;
  }
  :global(:root.phone) .bottom {
    padding-bottom: max(10px, var(--safe-area-bottom, 0px)) !important;
    padding-left: max(12px, var(--safe-area-left, 0px)) !important;
    padding-right: max(12px, var(--safe-area-right, 0px)) !important;
  }

  .bufferingDisplay {
    display: flex;
    color: var(--white-color);
    opacity: 0;
    visibility: hidden;
    transition: opacity 0.2s ease, visibility 0s linear 0.2s;
    filter: drop-shadow(0 0 8px var(--black-color));
  }

  .buffering .bufferingDisplay {
    opacity: 1 !important;
    visibility: visible !important;
    transition: opacity 0.2s ease, visibility 0s linear 0s;
  }
  .pip .bufferingDisplay {
    display: none;
  }

  .middle.player-menu-open .ctrl,
  .middle.player-menu-open .skip {
    opacity: 0 !important;
    pointer-events: none !important;
  }
  .middle .ctrl {
    font-size: 4rem;
    z-index: 3;
    display: none;
    transition: opacity 0.2s ease, transform 0.14s ease;
  }
  .seek-feedback-pill {
    padding: 0.7rem 1.5rem;
    font-size: 2.2rem;
    line-height: 1.1;
    transition: opacity 0.22s ease, transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
    transform: scale(1);
  }
  .seek-feedback-pill.seek-left {
    left: 16%;
  }
  .seek-feedback-pill.seek-right {
    right: 16%;
  }
  .seek-feedback-pill.transparent {
    transform: scale(0.9);
  }
  .brightness-hud {
    left: 2.4rem;
    padding: 0.9rem 0.75rem;
    gap: 0.6rem;
    transition: opacity 0.2s ease;
  }
  .brightness-hud-track {
    width: 0.45rem;
    height: 10rem;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.22);
    display: flex;
    align-items: flex-end;
    overflow: hidden;
  }
  .brightness-hud-fill {
    width: 100%;
    border-radius: 999px;
    background: hsl(var(--white-color-hsl));
    transition: height 60ms linear;
  }
  .brightness-hud-pct {
    font-size: 1.15rem;
    font-weight: 700;
    color: hsla(var(--white-color-hsl), 0.92);
    font-variant-numeric: tabular-nums;
  }
  :global(html:not(.mpv-transparent-surface)) :fullscreen {
    background: var(--black-color) !important;
  }

  @media (pointer: none), (pointer: coarse) {
    .middle .ctrl {
      display: flex;
    }
  }
  .miniplayer .middle {
    transition: background 0.2s ease;
    position: absolute !important;
    width: 100%;
    height: 100%;
  }
  .miniplayer .middle .ctrl[data-name='playPause'] {
    display: flex;
    font-size: 2.8rem;
  }
  .miniplayer .middle .ctrl[data-name='playPause'] {
    font-size: 5.625rem;
  }
  .miniplayer:hover .middle {
    background: hsla(var(--black-color-hsl), 0.4);
  }
  .middle .ctrl[data-name='playPause'] {
    font-size: 6.75rem;
  }

  .middle .ctrl,
  .bottom .ctrl:hover,
  .bottom .ts:hover,
  .bottom .hover .ts {
    filter: drop-shadow(0 0 8px var(--black-color));
  }
  .skip {
    transition: 0.2s opacity ease 0s;
    background: hsla(var(--white-color-hsl), 0.92);
  }
  .skip:hover {
    background-color: hsl(var(--white-color-hsl));
  }

  .bottom {
    background: linear-gradient(to top, hsla(var(--black-color-hsl), 0.8), hsla(var(--black-color-hsl), 0.6) 25%, hsla(var(--black-color-hsl), 0.4) 50%, hsla(var(--black-color-hsl), 0.1) 75%, transparent);
    transition: 0.2s opacity ease 0s;
  }
  .bottom.player-menu-open {
    z-index: 70 !important;
  }
  .top {
    background: linear-gradient(to bottom, hsla(var(--black-color-hsl), 0.8), hsla(var(--black-color-hsl), 0.4) 25%, hsla(var(--black-color-hsl), 0.2) 50%, hsla(var(--black-color-hsl), 0.1) 75%, transparent);
    transition: 0.2s opacity ease 0s;
  }
  :global(:root.phone) .top.player-menu-open {
    opacity: 0 !important;
    pointer-events: none !important;
  }
  .top-bar-grid {
    display: flex;
    justify-content: center;
    align-items: center;
    width: 100%;
  }
  .top-bar-grid.has-top-title {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: start;
    column-gap: 1.2rem;
  }
  .top-title-slot {
    grid-column: 1;
    min-width: 0;
  }
  .top-stats-slot {
    position: relative;
    grid-column: 2;
    justify-self: center;
    min-width: 0;
  }
  .mb-50 {
    margin-bottom: 5rem !important;
  }

  .ctrl {
    cursor: pointer;
  }

  .boost-color {
    color: var(--octonary-color) !important;
  }

  .bottom .volume:hover .boost,
  .bottom .volume:focus-within .boost {
    width: 3rem;
    height: 3rem;
  }

  .bottom .volume .boost {
    width: 0;
    height: 0;
    transition: width 0.1s ease, height 0.1s ease;
  }

  .bottom .volume:hover .custom-range,
  .bottom .volume:focus-within .custom-range {
    width: 5vw;
    display: inline-block;
    margin-right: 1.125rem;
  }

  .bottom .volume .custom-range {
    width: 0;
    transition: width 0.1s ease;
    height: 100%;
  }

  .h-20 {
    height: 2rem;
  }
  .rounded-10 {
    border-radius: 1rem;
  }

  @keyframes boostPulse {
    0%, 100% { color: var(--white-color); }
    50% { color: var(--octonary-color); }
  }
  .ui-volume.muted, .ui-volume.boosting {
    transition: opacity .3s ease-in-out, color .7s ease-in-out !important;
  }
  .ui-volume.boosting {
    animation: boostPulse 1.5s ease-in-out infinite !important;
  }
  .ui-volume.muted {
    color: var(--paused-color) !important;
  }

  .btn-shadow {
    filter: drop-shadow(0rem 0rem 0.5rem hsla(var(--black-color-hsl), 0.9));
  }

  .bottom .ts {
    color: hsla(var(--white-color-hsl), 0.92);
    white-space: nowrap;
    align-self: center;
    line-height: var(--base-line-height);
    padding: 0 1.56rem;
    font-weight: 600;
  }

  .seekbar {
    font-size: 2rem !important;
  }
  /* A finger: the seekbar takes touches over 4.2rem instead of 25 pixels. It grows upward and its track stays the same distance
     above the time and buttons (review of 3 Dec). */
  @media (pointer: coarse) {
    .h-20.seekbar {
      height: 4.2rem !important;
      align-items: flex-end !important;
    }
    .h-20.seekbar > :global(.seekbar) {
      margin-bottom: calc((2rem - 25px) / 2);
    }
  }
  .player-workspace {
    background: var(--black-color);
  }
  .player-workspace.miniplayer {
    height: auto !important;
  }
  /* While an episode loads (or plays in another app) the full player keeps its 16:9 shape only up to the screen's height, so on a
     wide phone held sideways the seekbar, time and buttons stay on screen (they were pushed 51 to 85 pixels below it, review of
     3 Dec). The small player keeps its shape as before. */
  .player.ratio-16-9:not(.miniplayer) {
    max-height: 100%;
  }
  /* On a narrow upright screen the Watch Together and Syncplay panels sit under the video instead of beside it (look of 3 Dec). */
  @media (max-width: 768px) and (orientation: portrait) {
    .player-workspace:not(.miniplayer) {
      flex-direction: column;
    }
  }
  /* Empty player stage when connected to Syncplay / Online Lobby without a loaded episode */
  .empty-stage {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 35;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 5.5rem 2.4rem 9.5rem;
    background: var(--dark-color);
  }
  .empty-drop-card {
    width: min(48rem, 100%);
    max-height: 100%;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    text-align: left;
    gap: 1rem;
    padding: 2.2rem 2.4rem;
    border-radius: 0.75rem;
    background: var(--dark-color-light);
    border: 0.1rem dashed hsla(var(--white-color-hsl), 0.16);
    cursor: pointer;
    transition: border-color 0.16s ease, background-color 0.16s ease;
  }
  .empty-drop-card:hover {
    border-color: hsla(var(--white-color-hsl), 0.28);
  }
  .empty-stage.drop-active .empty-drop-card {
    border-color: hsla(var(--white-color-hsl), 0.45);
    background: var(--dark-color-very-light);
  }
  .empty-lobby-card {
    border-style: solid;
    border-color: hsla(var(--white-color-hsl), 0.1);
    cursor: default;
  }
  .empty-lobby-card:hover {
    border-color: hsla(var(--white-color-hsl), 0.1);
  }
  .empty-direct-notice {
    display: flex;
    align-items: flex-start;
    gap: 0.7rem;
    margin-top: 0.8rem;
    padding: 0.9rem 1.15rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    text-align: left;
    font-size: 1.2rem;
    line-height: 1.45;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.72));
  }
  .empty-direct-notice :global(.empty-direct-warn-ico) {
    flex-shrink: 0;
    margin-top: 0.15rem;
    color: var(--warning-color);
  }
  .empty-drop-title {
    margin: 0;
    font-size: 1.9rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
    line-height: 1.25;
  }
  .empty-drop-sub {
    margin: 0;
    font-size: 1.38rem;
    line-height: 1.45;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.66));
  }
  .empty-drop-actions {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    flex-wrap: wrap;
    gap: 0.8rem;
    margin-top: 0.6rem;
  }
  .empty-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.6rem;
    height: 3.6rem;
    padding: 0 1.5rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    font-size: 1.35rem;
    font-weight: 600;
    cursor: pointer;
    scale: 1 !important;
  }
  .empty-btn-sec {
    background: var(--dark-color-very-light);
    border: 0;
    color: hsla(var(--white-color-hsl), 0.9);
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .empty-btn-sec:hover,
  .empty-btn-sec.active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .empty-peer-match {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 1rem;
    margin-top: 0.8rem;
    padding: 1rem 1.2rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    border: 0;
    text-align: left;
  }
  .empty-peer-copy {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  .empty-peer-label {
    font-size: 1.15rem;
    font-weight: 700;
    color: hsla(var(--white-color-hsl), 0.7);
  }
  .empty-peer-name {
    font-size: 1.28rem;
    color: hsl(var(--white-color-hsl));
  }
  .empty-peer-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    height: 3.1rem;
    padding: 0 1.1rem;
    font-size: 1.25rem;
    font-weight: 600;
    flex-shrink: 0;
    scale: 1 !important;
  }
  .empty-library {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    margin-top: 0.6rem;
    padding-top: 1.1rem;
    border-top: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    text-align: left;
  }
  .empty-lib-search-row {
    position: relative;
    display: flex;
    align-items: center;
  }
  .empty-lib-search-row :global(.empty-lib-ico) {
    position: absolute;
    left: 1rem;
    color: hsla(var(--white-color-hsl), 0.45);
    pointer-events: none;
  }
  .empty-lib-input {
    width: 100%;
    height: 3.4rem;
    padding-left: 3.2rem;
    font-size: 1.28rem;
  }
  .empty-lib-list {
    max-height: 18rem;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .empty-lib-row {
    display: flex;
    flex-direction: column;
    gap: 0.12rem;
    padding: 0.6rem 0.85rem;
    border: 0;
    border-radius: 0.45rem;
    background: transparent;
    color: hsl(var(--white-color-hsl));
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
  }
  .empty-lib-row:hover {
    background: hsla(var(--white-color-hsl), 0.08);
  }
  .empty-lib-title {
    font-size: 1.28rem;
    font-weight: 600;
  }
  .empty-lib-sub {
    font-size: 1.12rem;
    color: hsla(var(--white-color-hsl), 0.5);
  }
  .empty-lib-empty {
    padding: 1rem 0.5rem;
    text-align: center;
    font-size: 1.25rem;
    color: hsla(var(--white-color-hsl), 0.48);
  }

  /* Player bar Syncplay Ready / Not ready toggle button */
  .sp-bar-ready-btn {
    align-self: center;
    gap: 0.55rem;
    height: 3.2rem;
    margin: 0 0.5rem;
    padding: 0 1.15rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    font-size: 1.28rem;
    font-weight: 700;
    white-space: nowrap;
    scale: 1 !important;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .sp-bar-ready-btn.not-ready {
    background: hsla(var(--danger-fill-hsl), 0.2);
    color: var(--danger-ink);
  }
  .sp-bar-ready-btn.not-ready:hover:not(:disabled) {
    background: hsla(var(--danger-fill-hsl), 0.32);
    color: hsl(var(--white-color-hsl));
  }
  .sp-bar-ready-btn.is-ready {
    background: hsla(var(--completed-hsl), 0.18);
    color: var(--completed-color);
  }
  .sp-bar-ready-btn.is-ready:hover:not(:disabled) {
    background: hsla(var(--completed-hsl), 0.28);
    color: var(--completed-color);
  }
  .sp-bar-ready-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .sp-player-btn {
    padding: 1.5rem 1.4rem;
    scale: 1 !important;
  }
  .sp-player-btn.sp-active {
    color: var(--accent-color) !important;
  }
  .sp-btn-dot {
    position: absolute;
    top: 1.2rem;
    right: 1rem;
    width: 0.75rem;
    height: 0.75rem;
    border-radius: 50%;
    background: hsla(var(--white-color-hsl), 0.45);
    border: 0.15rem solid var(--dark-color);
  }
  .sp-btn-dot.sp-btn-ready {
    background: var(--completed-color);
  }
  .sp-btn-dot.sp-btn-unready {
    background: var(--danger-ink);
  }
  .sp-btn-unread {
    position: absolute;
    bottom: 1rem;
    right: 0.6rem;
    min-width: 1.6rem;
    height: 1.6rem;
    padding: 0 0.35rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsl(var(--white-color-hsl));
    color: hsl(var(--dark-color-hsl));
    font-size: 1rem;
    font-weight: 700;
    line-height: 1.6rem;
    text-align: center;
  }
  .miniplayer .mobile-focus-target {
    display: block !important;
  }
  .miniplayer .mobile-focus-target:focus-visible {
    background: hsla(var(--white-color-hsl), .15);
  }

  @media (max-width: 30rem) {
    .d-btn {
      display: none !important;
    }
  }

  @media (max-width: 575px) {
    .top-bar-grid.has-top-title {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 4px;
    }
    .top-stats-slot {
      order: -1;
      width: 100%;
      justify-content: center;
    }
    .top-title-slot {
      order: 1;
      padding-left: 0 !important;
      width: 100%;
    }
    .player-prompt {
      margin-top: 5.8rem;
    }
  }

  @media (pointer: none), (pointer: coarse) {
    .bottom .ctrl[data-name='playPause'],
    .bottom .volume,
    .bottom .keybinds {
      display: none !important;
    }
    /* Previous and Next show once, big in the middle: the small pair beside the time was the same two buttons again (review of
       3 Dec). */
    .player:not(.miniplayer) .bottom .d-btn {
      display: none !important;
    }
    @media (orientation: portrait) {
      .top {
        padding-top: var(--safe-area-top) !important;
      }
    }
    .middle .ctrl {
      display: flex !important;
    }
    .miniplayer .middle .ctrl {
      display: none !important;
    }
    .toggle-immerse {
      display: block !important;
    }
    .toggle-fullscreen {
      display: none !important;
    }
  }
  /* A phone held upright: the rewind and forward areas at the sides are narrower, so Previous, Play and Next in the middle do not
     overlap (they did by 10 pixels at 360, 3 Dec). */
  @media (max-width: 575px) {
    .middle > .icon.ctrl.w-150 {
      width: 6rem !important;
    }
    .player-status-pills {
      display: none !important;
    }
  }
  @media (max-width: 420px) {
    .middle .icon {
      padding: 0.9rem !important;
    }
    .middle .middle-prev-btn {
      left: 4% !important;
    }
    .middle .middle-next-btn {
      right: 4% !important;
    }
  }
  :global(:root.phone:not(.tv)) .bottom .keybinds {
    display: none !important;
  }
  :global(:root.phone:not(.tv)) .mini-minimize,
  :global(:root.phone:not(.tv)) .mini-exit {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 4.2rem;
    min-height: 4.2rem;
  }
  :global(:root.phone:not(.tv)) .mini-minimize {
    margin-right: 5.8rem !important;
  }
  /* Phone HUD ergonomics: clean left-timestamp / right-controls spacing, >= 38px touch targets, and centered transport controls. */
  :global(:root.phone:not(.tv)) .middle .mb-50 {
    margin-bottom: 0 !important;
  }
  :global(:root.phone:not(.tv)) .top-title-slot {
    padding-left: 0 !important;
  }
  :global(:root.phone:not(.tv)) .top-title-slot .font-scale-23 {
    font-size: 16px !important;
    line-height: 1.25;
  }
  :global(:root.phone:not(.tv)) .top-title-slot .font-scale-16 {
    font-size: 12px !important;
    line-height: 1.3;
  }
  :global(:root.phone:not(.tv)) .player-bottom-row {
    overflow-x: auto;
    overflow-y: hidden;
    align-items: center;
    gap: 4px;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
  }
  @media (max-width: 420px) {
    :global(:root.phone:not(.tv)) .player-bottom-row {
      gap: 2px;
    }
    :global(:root.phone:not(.tv)) .player-bottom-row .phone-compact-hide {
      display: none !important;
    }
    :global(:root.phone:not(.tv)) .player-bottom-row .ts {
      font-size: 11.5px !important;
      padding: 0 4px 0 0 !important;
    }
    :global(:root.phone:not(.tv)) .player-bottom-row .icon {
      padding: 6px 4px;
      margin: 0 !important;
      min-width: 36px;
      min-height: 36px;
    }
  }
  :global(:root.phone:not(.tv)) .player-bottom-row::-webkit-scrollbar {
    display: none;
  }
  :global(:root.phone:not(.tv)) .player-bottom-row .icon {
    padding: 7px 6px;
    margin: 0 !important;
    min-width: 38px;
    min-height: 38px;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  :global(:root.phone:not(.tv)) .player-bottom-row .icon :global(svg) {
    width: 21px;
    height: 21px;
  }
  :global(:root.phone:not(.tv)) .player-bottom-row .ts {
    font-size: 1.3rem !important;
    margin-left: 0 !important;
    padding-left: 0 !important;
    padding-right: 8px !important;
    flex-shrink: 0;
  }
  :global(:root.phone:not(.tv)) .status-pill {
    min-height: var(--phone-touch-min, 36px);
    padding: 0 10px;
    font-size: 12px;
    display: inline-flex;
    align-items: center;
  }
  :global(:root.phone:not(.tv)) .bottom .ts {
    padding: 0 6px;
    font-size: 12px;
    flex-shrink: 0;
  }
  :global(:root.phone:not(.tv)) .empty-stage {
    padding: max(12px, var(--safe-area-top, 0px)) max(14px, var(--safe-area-right, 0px)) max(12px, var(--safe-area-bottom, 0px)) max(14px, var(--safe-area-left, 0px));
  }
  :global(:root.phone:not(.tv)) .empty-drop-card {
    padding: 14px;
  }
  :global(:root.phone:not(.tv)) .empty-btn,
  :global(:root.phone:not(.tv)) .empty-peer-btn,
  :global(:root.phone:not(.tv)) .empty-lib-input,
  :global(:root.phone:not(.tv)) .empty-lib-row {
    min-height: 38px;
  }
  :global(:root.phone:not(.tv)) .quick-actions-panel,
  :global(:root.phone:not(.tv)) .episode-drawer,
  :global(:root.phone:not(.tv)) .up-next-card {
    padding-top: max(12px, var(--safe-area-top, 0px));
    padding-bottom: max(12px, var(--safe-area-bottom, 0px));
    padding-left: max(12px, var(--safe-area-left, 0px));
    padding-right: max(12px, var(--safe-area-right, 0px));
  }
  :global(:root.phone:not(.tv)) .quick-actions-panel .ui-btn-sm,
  :global(:root.phone:not(.tv)) .episode-drawer .ui-btn-sm,
  :global(:root.phone:not(.tv)) .series-rate-card .ui-btn-sm,
  :global(:root.phone:not(.tv)) .up-next-card .ui-btn-sm,
  :global(:root.phone:not(.tv)) .sequel-card .ui-btn-sm,
  :global(:root.phone:not(.tv)) .series-star-btn,
  :global(:root.phone:not(.tv)) .episode-row {
    min-height: 36px;
    min-width: 36px;
  }
  :global(:root.phone:not(.tv)) .qa-title {
    font-size: 13px;
  }
  :global(:root.phone:not(.tv)) .qa-val {
    font-size: 11.5px;
  }
  :global(:root.phone:not(.tv)) .sequel-card {
    flex-wrap: wrap;
  }
  @media (max-height: 500px) {
    .middle .mb-50 {
      margin-bottom: 0 !important;
    }
    .empty-stage {
      padding: max(10px, var(--safe-area-top, 0px)) 16px max(10px, var(--safe-area-bottom, 0px));
    }
    .empty-drop-card {
      padding: 14px;
    }
  }
  /* The big Previous and Next are spans: an enabled one has no disabled attribute at all (`|| null`), or the remote's list of
     controls skipped them (it read disabled="false"), 3 Dec. A finger: the small player's Minimize and Exit are 36 pixels
     (16 by 21 before). */
  @media (pointer: coarse) {
    .mini-minimize, .mini-exit {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 4.2rem;
      min-height: 4.2rem;
    }
    .mini-minimize {
      margin-right: 5.8rem !important;
    }
  }
  /* A TV: the small player's Minimize and Exit get the same size as for a finger (they were 18 by 23 pixels, review of 3 Dec). */
  :global(:root.tv) .mini-minimize, :global(:root.tv) .mini-exit {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 4.2rem;
    min-height: 4.2rem;
  }
  :global(:root.tv) .mini-minimize {
    margin-right: 5.8rem !important;
  }
  @media (hover: none) and (pointer: none) {
    .mini-minimize, .mini-exit {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 4.2rem;
      min-height: 4.2rem;
    }
    .mini-minimize {
      margin-right: 5.8rem !important;
    }
  }
  /* A TV the Android app recognises by its name (css.css :root.tv) gets the remote's layout of a TV that reports no pointer: the big
     controls in the middle, no keyboard-shortcuts button and no volume (a TV remote opened the desktop keyboard map, 3 Dec). */
  :global(:root.tv) .middle .ctrl {
    display: flex !important;
  }
  :global(:root.tv) .miniplayer .middle .ctrl {
    display: none !important;
  }
  :global(:root.tv) .bottom .ctrl[data-name='playPause'],
  :global(:root.tv) .player:not(.miniplayer) .bottom .d-btn,
  :global(:root.tv) .bottom .volume,
  :global(:root.tv) .bottom .keybinds,
  :global(:root.tv) .toggle-fullscreen {
    display: none !important;
  }
  :global(:root.tv) .toggle-immerse {
    display: block !important;
  }
  /* A TV: the bottom row stands off the screen's edges, so the last button's ring is not cut off at the bottom and a TV that crops
     its edges still shows the row; both sides alike keep the seek bar centred over the row (review of 4 Dec). */
  :global(:root.tv) .player:not(.miniplayer) .bottom {
    padding-bottom: var(--tv-safe-y, 3.2rem) !important;
    padding-left: var(--tv-safe-x, 4.5rem) !important;
    padding-right: var(--tv-safe-x, 4.5rem) !important;
  }
  @media (hover: none) and (pointer: none) {
    .player:not(.miniplayer) .bottom {
      padding-bottom: var(--tv-safe-y, 3.2rem) !important;
      padding-left: var(--tv-safe-x, 4.5rem) !important;
      padding-right: var(--tv-safe-x, 4.5rem) !important;
    }
  }
  /* Native Android TV Tier 3 Player transport & icon controls: crisp rectangular solid-white focus surfaces matching app tokens. */
  :global(:root.tv) .player .ctrl.icon,
  :global(:root.tv) .player :global(.nd-trigger-wrap) {
    border-radius: var(--base-border-radius, 0.4rem) !important;
    min-width: 4.4rem;
    min-height: 4.4rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: transform var(--tv-out, 120ms) var(--tv-ease-out, cubic-bezier(0.4, 0, 1, 1)), background-color var(--tv-color-dur, 110ms) ease, color var(--tv-color-dur, 110ms) ease, opacity 0.2s ease;
  }
  :global(:root.tv) .status-pill,
  :global(:root.tv) .touch-unlock-pill,
  :global(:root.tv) .clip-live-pill {
    border-radius: var(--base-border-radius, 0.4rem) !important;
  }
  :global(:root.tv) .player .bottom .ctrl.icon,
  :global(:root.tv) .player .bottom :global(.nd-trigger-wrap) {
    width: 4.4rem !important;
    height: 4.4rem !important;
  }
  :global(:root.tv) .player .ctrl.icon:focus,
  :global(:root.tv) .player :global(.nd-trigger-wrap:focus),
  :global(:root.gamepad-nav) .player .ctrl.icon:focus,
  :global(:root.gamepad-nav) .player :global(.nd-trigger-wrap:focus) {
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.22, 1, 0.36, 1)), background-color var(--tv-color-dur, 110ms) ease, color var(--tv-color-dur, 110ms) ease, opacity 0.2s ease;
    transform: scale(var(--tv-scale-icon, 1.12));
    box-shadow: var(--tv-shadow-disc) !important;
  }
  :global(:root.tv) .player .ctrl.icon:focus :global(svg),
  :global(:root.tv) .player :global(.nd-trigger-wrap:focus svg),
  :global(:root.tv) .player :global(.nd-trigger-wrap:focus .ctrl),
  :global(:root.gamepad-nav) .player .ctrl.icon:focus :global(svg),
  :global(:root.gamepad-nav) .player :global(.nd-trigger-wrap:focus svg),
  :global(:root.gamepad-nav) .player :global(.nd-trigger-wrap:focus .ctrl) {
    color: var(--tv-ink-focus) !important;
  }
  :global(:root.tv) .player .sp-bar-ready-btn {
    border-radius: var(--base-border-radius, 0.4rem) !important;
    transition: transform var(--tv-in, 170ms) var(--tv-ease, ease), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .player .sp-bar-ready-btn:focus,
  :global(:root.gamepad-nav) .player .sp-bar-ready-btn:focus {
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    transform: scale(var(--tv-scale-btn, 1.04));
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .player .skip.ui-btn {
    transition: opacity 0.2s ease, transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .player .skip.ui-btn:focus,
  :global(:root.gamepad-nav) .player .skip.ui-btn:focus {
    outline: none !important;
    opacity: 1 !important;
    background: #ffffff !important;
    color: var(--tv-ink-focus) !important;
    transform: scale(var(--tv-scale-cta, 1.07)) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .middle > .icon.ctrl.w-150 {
    flex-shrink: 0;
    width: 6rem !important;
    height: 6rem !important;
    justify-content: center !important;
  }
  :global(:root.tv) .middle > .icon.ctrl.w-150.mr-auto {
    margin-left: 5.5rem;
  }
  :global(:root.tv) .middle > .icon.ctrl.w-150.ml-auto {
    margin-right: 5.5rem;
  }
  /* Avoid backdrop-filter blur overhead over native video surface on Android TV. */
  :global(:root.tv) .quick-actions-backdrop,
  :global(:root.tv) .episode-drawer-backdrop,
  :global(:root.tv) .player-prompt,
  :global(:root.tv) .bg-tp {
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
  }
  :global(:root.tv) .bg-tp {
    background: var(--dark-color);
  }
  :global(:root.tv) .player-prompt {
    background: var(--dark-color-light);
  }
  :global(:root.tv) .quick-actions-backdrop {
    background: hsla(var(--black-color-hsl), 0.78);
  }
  :global(:root.tv) .episode-drawer-backdrop {
    background: hsla(var(--black-color-hsl), 0.7);
  }
  /* Unify TV focus inside Player Quick Actions, Episode Drawer, Status Pills & Rating card. */
  :global(:root.tv) .status-pill,
  :global(:root.tv) .qa-tile,
  :global(:root.tv) .series-star-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .status-pill:focus,
  :global(:root.tv) .qa-tile:focus,
  :global(:root.tv) .series-star-btn:focus,
  :global(:root.gamepad-nav) .status-pill:focus,
  :global(:root.gamepad-nav) .qa-tile:focus,
  :global(:root.gamepad-nav) .series-star-btn:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04));
  }
  /* Episode drawer rows live in overflow-y-auto with zero side padding: use crisp inset white inversion with no horizontal scale. */
  :global(:root.tv) .episode-row:focus,
  :global(:root.gamepad-nav) .episode-row:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: none !important;
    transform: none !important;
  }
  :global(:root.tv) .qa-tile:focus .qa-val,
  :global(:root.tv) .episode-row:focus .ep-num,
  :global(:root.gamepad-nav) .qa-tile:focus .qa-val,
  :global(:root.gamepad-nav) .episode-row:focus .ep-num {
    color: var(--tv-ink-focus-muted) !important;
  }
  :global(:root.tv) .episode-row:focus .pl-chip,
  :global(:root.gamepad-nav) .episode-row:focus .pl-chip {
    background: var(--tv-chip-on-focus-bg) !important;
    color: var(--tv-ink-focus) !important;
  }
  :global(:root.tv) .empty-btn-sec {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .empty-btn-sec:focus,
  :global(:root.gamepad-nav) .empty-btn-sec:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
  }
  :global(:root.tv) .empty-btn-sec:focus :global(svg),
  :global(:root.gamepad-nav) .empty-btn-sec:focus :global(svg) {
    color: var(--tv-ink-focus) !important;
  }
  :global(:root.tv) .empty-lib-row:focus,
  :global(:root.gamepad-nav) .empty-lib-row:focus {
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .empty-lib-row:focus *,
  :global(:root.gamepad-nav) .empty-lib-row:focus * {
    color: var(--tv-ink-focus) !important;
  }
  @media (hover: none) and (pointer: none) {
    .middle > .icon.ctrl.w-150 {
      flex-shrink: 0;
      width: 6rem !important;
      justify-content: center !important;
    }
    .middle > .icon.ctrl.w-150.mr-auto {
      margin-left: 5.5rem;
    }
    .middle > .icon.ctrl.w-150.ml-auto {
      margin-right: 5.5rem;
    }
  }
  .pl-tab-sm {
    --ui-tab-height: var(--small-button-height);
    padding: 0 1rem;
    font-size: var(--small-button-font-size);
  }
  .pl-chip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0.22rem 0.55rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.82);
    font-weight: 600;
    line-height: 1.2;
  }
  .pl-chip-active {
    background: hsla(var(--white-color-hsl), 0.16);
    color: hsl(var(--white-color-hsl));
  }
  .pl-chip-success {
    background: hsla(var(--completed-hsl), 0.18);
    color: var(--completed-color);
  }
  .clip-foot-sep {
    border-top: 1px solid hsla(var(--white-color-hsl), 0.08);
  }
  .player-status-pills {
    flex-shrink: 0;
  }
  .status-pill {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.3rem 0.7rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: hsla(var(--dark-color-light-hsl), 0.86);
    color: hsl(var(--white-color-hsl));
    font-size: 1.15rem;
    font-weight: 600;
    cursor: pointer;
    line-height: 1;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .status-pill:hover, .status-pill:focus-visible {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .touch-unlock-pill {
    top: 1.4rem;
    right: 1.4rem;
    gap: 0.5rem;
    background: hsla(var(--dark-color-light-hsl), 0.9);
    color: hsl(var(--white-color-hsl));
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 0.55rem 1.1rem;
    transition: background-color 0.14s ease, transform 0.1s ease;
  }
  .touch-unlock-pill.is-phone-unlock {
    top: auto;
    right: 0;
    left: 0;
    bottom: max(24px, var(--safe-area-bottom, 0px));
    margin: 0 auto;
    width: max-content;
    min-height: 38px;
    padding: 0 14px;
    border-radius: var(--base-border-radius, 0.4rem);
    gap: 0.6rem;
  }
  .clip-live-pill {
    top: 1.4rem;
    left: 1.6rem;
    gap: 0.5rem;
  }
  .tv-compat-banner {
    top: 1.4rem;
    left: 0;
    right: 0;
    margin: 0 auto;
    width: max-content;
    max-width: calc(100% - 2.4rem);
    gap: 0.75rem;
    background: var(--dark-color-light);
    border: 0;
    border-radius: 0.6rem;
    padding: 0.7rem 1.1rem;
    box-shadow: 0 8px 24px hsla(var(--black-color-hsl), 0.45);
  }
  .up-next-card {
    bottom: 1.4rem;
    right: 1.6rem;
    gap: 0.65rem;
    width: min(30rem, calc(100% - 3rem));
    background: var(--dark-color-light);
    border: 1px solid hsla(var(--white-color-hsl), 0.1);
    border-radius: 0.6rem;
    padding: 1rem 1.2rem;
    box-shadow: 0 10px 28px hsla(var(--black-color-hsl), 0.55);
  }
  .quick-actions-backdrop {
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 80 !important;
    background: hsla(var(--black-color-hsl), 0.68);
    backdrop-filter: blur(6px);
  }
  .quick-actions-panel {
    width: min(56rem, calc(100% - 3rem));
    max-height: calc(100% - 3rem);
    overflow-y: auto;
    overscroll-behavior: contain;
    touch-action: pan-y;
    -webkit-overflow-scrolling: touch;
    background: var(--dark-color-light);
    border: 1px solid hsla(var(--white-color-hsl), 0.1);
    border-radius: 0.75rem;
    padding: 1.4rem;
    box-shadow: 0 16px 40px hsla(var(--black-color-hsl), 0.6);
  }
  .qa-section-label {
    font-size: 1.15rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: hsla(var(--white-color-hsl), 0.55);
    margin: 1rem 0 0.55rem;
    text-align: left;
  }
  .qa-section-label:first-of-type {
    margin-top: 0.2rem;
  }
  .quick-actions-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(11.5rem, 1fr));
    gap: 0.85rem;
  }
  .qa-tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    padding: 1.05rem 0.75rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
    cursor: pointer;
    text-align: center;
    transition: background-color 0.14s ease, transform 0.1s ease;
  }
  .qa-tile:hover, .qa-tile:focus-visible {
    background: var(--gray-color-light);
    outline: none;
  }
  .qa-tile.qa-active {
    background: var(--gray-color-light);
  }
  .qa-title {
    font-size: 1.25rem;
    font-weight: 700;
    line-height: 1.15;
  }
  .qa-val {
    font-size: 1.1rem;
    color: hsla(var(--white-color-hsl), 0.7);
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .episode-drawer-backdrop {
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 80 !important;
    background: hsla(var(--black-color-hsl), 0.56);
    backdrop-filter: blur(4px);
  }
  .episode-drawer {
    width: min(36rem, 88vw);
    height: 100%;
    background: var(--dark-color-light);
    border-left: 1px solid hsla(var(--white-color-hsl), 0.1);
    padding: 1.4rem;
    box-shadow: -12px 0 36px hsla(var(--black-color-hsl), 0.6);
  }
  .episode-drawer-list {
    overscroll-behavior: contain;
    touch-action: pan-y;
    -webkit-overflow-scrolling: touch;
  }
  .episode-drawer-head {
    border-bottom: 1px solid hsla(var(--white-color-hsl), 0.08);
  }
  .episode-row {
    width: 100%;
    padding: 0.75rem 0.9rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
    cursor: pointer;
    gap: 0.6rem;
    transition: background-color 0.14s ease, transform 0.1s ease;
  }
  .episode-row:hover, .episode-row:focus-visible {
    background: var(--gray-color-light);
    outline: none;
  }
  .episode-row.ep-active {
    background: var(--gray-color-light);
  }
  .ep-num {
    font-size: 1.2rem;
    font-weight: 700;
    color: hsla(var(--white-color-hsl), 0.7);
    min-width: 4.2rem;
  }
  .series-rate-card {
    width: min(50rem, calc(100% - 3rem));
    max-height: calc(100% - 3rem);
    overflow-y: auto;
    background: var(--dark-color-light);
    border: 1px solid hsla(var(--white-color-hsl), 0.1);
    border-radius: 0.75rem;
    padding: 1.8rem;
    box-shadow: 0 20px 50px hsla(var(--black-color-hsl), 0.68);
  }
  .series-rate-poster {
    width: 9.5rem;
    height: 13.5rem;
    object-fit: cover;
    border-radius: var(--base-border-radius, 0.4rem);
    box-shadow: 0 8px 20px hsla(var(--black-color-hsl), 0.5);
  }
  .series-stars-row {
    gap: 0.35rem;
  }
  .series-star-btn {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.15rem;
    padding: 0.45rem 0.55rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.45);
    cursor: pointer;
    min-width: 3.6rem;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .series-star-btn.star-filled {
    color: var(--warning-color);
    background: hsla(var(--warning-color-hsl), 0.16);
  }
  .series-star-btn:hover, .series-star-btn:focus-visible {
    color: var(--warning-color);
    background: hsla(var(--warning-color-hsl), 0.26);
    outline: none;
  }
  .sequel-card {
    background: var(--dark-color-very-light);
    border: 0;
    border-radius: 0.6rem;
    padding: 0.9rem 1rem;
    gap: 0.8rem;
  }
  .sequel-thumb {
    width: 4rem;
    height: 5.6rem;
    object-fit: cover;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .clip-recorder-card {
    width: min(54rem, calc(100% - 3rem));
    max-height: calc(100% - 3rem);
    overflow-y: auto;
    background: var(--dark-color-light);
    border: 1px solid hsla(var(--white-color-hsl), 0.1);
    border-radius: 0.75rem;
    padding: 1.5rem;
    box-shadow: 0 20px 50px hsla(var(--black-color-hsl), 0.68);
  }
  .clip-bounds-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(22rem, 1fr));
    gap: 0.85rem;
  }
  .clip-bound-box {
    background: var(--dark-color);
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 0.75rem;
  }
  .clip-live-pill {
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 0.45rem 1rem;
    box-shadow: 0 6px 20px hsla(var(--black-color-hsl), 0.55);
  }
  .clip-install-bar {
    height: 0.65rem;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.14);
    overflow: hidden;
  }
  .clip-install-bar-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--tertiary-color);
    transition: width 160ms ease;
  }
</style>
