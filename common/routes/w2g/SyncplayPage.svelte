<script context='module'>
  export {
    syncplayEmitter as w2gEmitter,
    syncplayState as state,
    syncplayEmitter,
    syncplayState
  } from '@/modules/syncplay/session.js'
</script>

<script>
  import { onMount, afterUpdate, tick } from 'svelte'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import ErrorDetails from '@/components/ErrorDetails.svelte'
  import { status } from '@/modules/networking.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { page } from '@/modules/navigation.js'
  import { COMMON } from '@/modules/bridge.js'
  import { loadedTorrent, completedTorrents, seedingTorrents } from '@/modules/torrent.js'
  import { libraryDiskMap } from '@/modules/library/diskMap.js'
  import { mediaCache } from '@/modules/cache.js'
  import { files as playerFiles, nowPlaying } from '@/components/MediaHandler.svelte'
  import { settings } from '@/modules/settings.js'
  import { toast } from 'svelte-sonner'
  import { askConfirm } from '@/modules/confirmDialog.js'
  import { plainSyncplayError } from '@/modules/plainWords.js'
  import {
    Plug,
    DoorOpen,
    Link2,
    CircleAlert,
    ClipboardPaste,
    SendHorizontal,
    Check,
    Shield,
    ArrowRightLeft,
    Plus,
    Trash2,
    FolderOpen,
    Library,
    Play,
    Search,
    X
  } from 'lucide-svelte'
  import SyncplayCombobox from '@/routes/w2g/components/SyncplayCombobox.svelte'
  import {
    connectSyncplay,
    disconnectSyncplay,
    syncplayState,
    syncplayClock,
    pendingSyncplayInvite,
    buildInviteLink,
    parseInviteQuery,
    defaultUsername,
    refreshSyncplayState,
    sendSyncplayChat,
    setSyncplayReady,
    changeSyncplayRoom,
    authenticateSyncplayController,
    setSyncplayPlaylist,
    setSyncplayPlaylistIndex,
    pickLocalVideoInShiru,
    openDroppedVideoInShiru,
    playEpisodeInShiru
  } from '@/modules/syncplay/session.js'
  import {
    collectLocalEpisodes,
    findBestLocalMatch,
    isSameEpisodeFile,
    evaluatePeerMismatch
  } from '@/modules/syncplay/episodeMatch.js'
  import {
    mergeServerList,
    mergeStringList,
    parseServerAddress,
    formatServerAddress,
    rememberInList,
    removeFromList
  } from '@/modules/syncplay/presets.js'

  /** Inside the Watch Together page (WatchTogether.svelte), which shows the title and the title-bar space. */
  export let bare = false
  /** Inside the Watch Together page, not connected: only the framed connect panel, under the page's own kind cards. */
  export let embedded = false

  function initialServer () {
    return $settings.syncplayServer || 'syncplay.pl:8997'
  }

  let server = initialServer()
  let room = $settings.syncplayRoom || ''
  let username = $settings.syncplayUsername || defaultUsername()
  let password = passwordForServer(initialServer())
  let busy = false
  let joinText = ''
  let serverError = ''
  let roomError = ''
  let inviteError = ''
  let connectError = ''
  let connectErrorRaw = ''
  let switchError = ''
  let authError = ''
  /** @type {HTMLInputElement | null} */
  let serverInputEl = null
  /** @type {HTMLInputElement | null} */
  let roomInputEl = null
  /** @type {HTMLInputElement | null} */
  let inviteInputEl = null

  function onServerChange () { serverError = ''; connectError = ''; connectErrorRaw = '' }
  function onRoomChange () { roomError = ''; connectError = ''; connectErrorRaw = '' }
  function onCredentialsChange () { connectError = ''; connectErrorRaw = '' }
  function onSwitchDraftChange () { switchError = '' }
  function onControllerPassChange () { authError = '' }
  $: onServerChange(server)
  $: onRoomChange(room)
  $: onCredentialsChange(username, password)
  $: onSwitchDraftChange(switchRoomDraft)
  $: onControllerPassChange(controllerPassword)

  // Connected room controls
  let chatDraft = ''
  /** @type {'all' | 'chat' | 'log'} */
  let logFilter = 'all'
  let logEl = null
  let lastLogId = 0

  export let showRoomSwitch = false
  let switchRoomDraft = ''
  export let showControllerAuth = false
  let controllerPassword = ''
  let playlistInput = ''
  let showLibraryPicker = false
  let libraryQuery = ''
  let openingVideo = false
  /** @type {HTMLButtonElement | null} */
  export let roomSwitchBtnEl = null
  /** @type {HTMLButtonElement | null} */
  export let controllerBtnEl = null
  /** @type {HTMLButtonElement | null} */
  let libraryBtnEl = null
  /** @type {HTMLInputElement | null} */
  let switchRoomInputEl = null
  /** @type {HTMLInputElement | null} */
  let controllerPassInputEl = null
  /** @type {HTMLInputElement | null} */
  let librarySearchInputEl = null

  onMount(() => {
    refreshSyncplayState()
  })

  // The public servers, plus the last server used when it is another one.
  $: serverOptions = mergeServerList([$settings.syncplayServer].filter(Boolean))
  $: roomOptions = mergeStringList($settings.syncplayCustomRooms || [])
  $: userOptions = mergeStringList($settings.syncplayCustomUsernames || [])

  function passwordForServer (serverValue) {
    const parsed = parseServerAddress(serverValue)
    if (!parsed) return ''
    const map = settings.value.syncplayServerPasswords || {}
    return map[parsed.value] || ''
  }

  $: hasOpenLocalFile = Array.isArray($playerFiles) && $playerFiles.some((f) => f?.localFile)
  $: complete = (!!$loadedTorrent?.infoHash) && (
    $loadedTorrent.done === true ||
    Number($loadedTorrent.progress) >= 1 ||
    ($completedTorrents || []).some((x) => x.infoHash === $loadedTorrent.infoHash) ||
    ($seedingTorrents || []).some((x) => x.infoHash === $loadedTorrent.infoHash && (x.done === true || Number(x.progress) >= 1))
  )
  $: torrentName = $loadedTorrent?.name || $loadedTorrent?.files?.[0]?.name || ''
  $: hasPlayableInShiru = !!(ownFile || hasOpenLocalFile || (Array.isArray($playerFiles) && $playerFiles.length > 0))
  $: activeShowLabel = $nowPlaying?.title
    ? ($nowPlaying.episode != null ? `${$nowPlaying.title} · Ep ${$nowPlaying.episode}` : $nowPlaying.title)
    : ''
  $: connected = !!$syncplayState?.connected || !!$syncplayState?.reconnecting
  $: if (!connected) {
    showRoomSwitch = false
    showControllerAuth = false
    showLibraryPicker = false
  }
  $: users = Object.entries($syncplayState?.users || {})
    .filter(([, info]) => {
      const userRoom = typeof info?.room === 'string' ? info.room : info?.room?.name
      return !userRoom || userRoom === $syncplayState?.room
    })
    .map(([name, info]) => ({
      name,
      file: info?.file?.name || '',
      duration: Number(info?.file?.duration) || 0,
      size: Number(info?.file?.size) || 0,
      isReady: typeof info?.isReady === 'boolean' ? info.isReady : null,
      controller: !!info?.controller
    }))
    .sort((a, b) => (b.name === $syncplayState?.username) - (a.name === $syncplayState?.username) || a.name.localeCompare(b.name))
  $: ownFile = $syncplayState?.file?.name || ''
  $: ownDuration = Number($syncplayState?.file?.duration) || 0
  $: ownSize = Number($syncplayState?.file?.size) || 0
  $: isReady = $syncplayState?.isReady === true
  $: chatEnabled = $syncplayState?.serverFeatures?.chat !== false
  $: playlistsEnabled = $syncplayState?.serverFeatures?.sharedPlaylists !== false
  $: maxChatLen = Number($syncplayState?.serverFeatures?.maxChatMessageLength) || 150
  $: managedRoom = String($syncplayState?.room || '').startsWith('+')
  $: if (!managedRoom && showControllerAuth) {
    showControllerAuth = false
    authError = ''
  }
  $: playlist = $syncplayState?.playlist || []
  $: playlistIndex = $syncplayState?.playlistIndex ?? null
  $: activePlaylistFile = playlistIndex != null && playlist[playlistIndex] ? playlist[playlistIndex] : ''
  $: allLogs = $syncplayState?.logs || []
  $: filteredLogs = logFilter === 'all'
    ? allLogs
    : logFilter === 'chat'
      ? allLogs.filter((entry) => entry.kind === 'chat')
      : allLogs.filter((entry) => entry.kind !== 'chat')

  $: activeLocalPath = Array.isArray($playerFiles) ? ($playerFiles.find((f) => f?.localFile)?.path || '') : ''
  $: localEpisodes = collectLocalEpisodes({
    diskMap: $libraryDiskMap,
    completedTorrents: $completedTorrents,
    seedingTorrents: $seedingTorrents,
    mediaCache: $mediaCache
  })
  // Never suggest re-opening the file that is already open in Shiru.
  $: matchableLocalEpisodes = localEpisodes.filter((item) => item.name !== ownFile && (!activeLocalPath || item.path !== activeLocalPath))
  $: matchingLocalEpisodes = (() => {
    const q = libraryQuery.trim().toLowerCase()
    if (!q) return localEpisodes
    return localEpisodes.filter((item) => item.name.toLowerCase().includes(q) || (item.title && item.title.toLowerCase().includes(q)))
  })()
  $: filteredLocalEpisodes = matchingLocalEpisodes.slice(0, 40)

  // Honest one-line readiness + genuine mismatch summary across the room.
  $: roomSummary = (() => {
    const total = users.length
    if (!total) return { text: '', tone: 'quiet' }
    const readyCount = users.filter((u) => u.isReady === true).length
    const mismatchCount = users.filter((u) => mismatchInfo(u).warn).length
    if (mismatchCount > 0) {
      return {
        text: `${readyCount} of ${total} ready · ${mismatchCount} ${mismatchCount === 1 ? 'mismatch' : 'mismatches'}`,
        tone: 'amber'
      }
    }
    if (readyCount === total && total > 0 && ownFile) {
      return { text: total === 1 ? 'Ready' : `All ${total} ready`, tone: 'green' }
    }
    return { text: `${readyCount} of ${total} ready`, tone: 'quiet' }
  })()

  // Smart suggestion: iterate all peers (skipping already-matched episode by filename), then active shared playlist item.
  $: suggestedTarget = (() => {
    for (const u of users) {
      if (u.name === $syncplayState?.username || !u.file || isSameEpisodeFile(u.file, ownFile)) continue
      const match = findBestLocalMatch(u.file, matchableLocalEpisodes, u.size)
      if (match) return { ...match, reason: `${u.name} opened`, targetName: u.file }
    }
    if (activePlaylistFile && !isSameEpisodeFile(activePlaylistFile, ownFile)) {
      const match = findBestLocalMatch(activePlaylistFile, matchableLocalEpisodes)
      if (match) return { ...match, reason: 'Room playlist', targetName: activePlaylistFile }
    }
    return null
  })()

  function setLogFilter (next) {
    logFilter = next
    lastLogId = 0
  }

  afterUpdate(() => {
    const newest = filteredLogs[filteredLogs.length - 1]?.id || 0
    if (logEl && newest !== lastLogId) {
      lastLogId = newest
      logEl.scrollTop = logEl.scrollHeight
    }
  })

  function formatClock (sec) {
    const total = Math.max(0, Math.floor(Number(sec) || 0))
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    const s = total % 60
    return h > 0
      ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
      : `${m}:${String(s).padStart(2, '0')}`
  }

  function formatSize (bytes) {
    const n = Number(bytes) || 0
    if (n <= 0) return ''
    if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
    if (n >= 1024 * 1024) return `${Math.round(n / (1024 * 1024))} MB`
    if (n >= 1024) return `${Math.round(n / 1024)} KB`
    return `${n} B`
  }

  function formatServerHost (host, port) {
    if (!host) return ''
    return Number(port) && Number(port) !== 8997 ? `${host}:${port}` : host
  }

  function formatLogTime (ts) {
    const d = new Date(ts || Date.now())
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
  }

  function mismatchInfo (user) {
    return evaluatePeerMismatch({
      user,
      selfUsername: $syncplayState?.username || '',
      ownFile,
      ownDuration,
      ownSize
    })
  }

  function peerMatchFor (user) {
    if (!user?.file || user.name === $syncplayState?.username || isSameEpisodeFile(user.file, ownFile)) return null
    return findBestLocalMatch(user.file, matchableLocalEpisodes, user.size)?.candidate || null
  }

  function persistLists ({ serverValue, roomValue, userValue, passwordValue } = {}) {
    const parsed = parseServerAddress(serverValue ?? server)
    settings.update((s) => {
      let customRooms = [...(s.syncplayCustomRooms || [])]
      let customUsernames = [...(s.syncplayCustomUsernames || [])]
      const passwords = { ...(s.syncplayServerPasswords || {}) }

      if (roomValue?.trim()) customRooms = rememberInList(customRooms, roomValue)
      if (userValue?.trim()) customUsernames = rememberInList(customUsernames, userValue)

      if (parsed && passwordValue !== undefined) {
        const pass = String(passwordValue || '')
        if (pass) passwords[parsed.value] = pass
        else delete passwords[parsed.value]
      }

      return {
        ...s,
        syncplayServer: parsed?.value || s.syncplayServer,
        syncplayRoom: (roomValue ?? room).trim(),
        syncplayUsername: (userValue ?? username).trim(),
        syncplayCustomRooms: customRooms,
        syncplayCustomUsernames: customUsernames,
        syncplayServerPasswords: passwords
      }
    })
  }

  function rememberServer (value) {
    const parsed = parseServerAddress(value)
    if (!parsed) return
    settings.update((s) => ({ ...s, syncplayServer: parsed.value }))
    password = passwordForServer(parsed.value)
  }

  function rememberRoom (value) {
    const v = String(value || '').trim()
    if (!v) return
    settings.update((s) => ({
      ...s,
      syncplayRoom: v,
      syncplayCustomRooms: rememberInList(s.syncplayCustomRooms || [], v)
    }))
  }

  function rememberUsername (value) {
    const v = String(value || '').trim()
    if (!v) return
    settings.update((s) => ({
      ...s,
      syncplayUsername: v,
      syncplayCustomUsernames: rememberInList(s.syncplayCustomUsernames || [], v)
    }))
  }

  function onServerSelect (value) {
    rememberServer(value)
    password = passwordForServer(value)
  }

  function deleteServer (value) {
    settings.update((s) => {
      const passwords = { ...(s.syncplayServerPasswords || {}) }
      delete passwords[value]
      return {
        ...s,
        syncplayServer: s.syncplayServer === value ? 'syncplay.pl:8997' : s.syncplayServer,
        syncplayServerPasswords: passwords
      }
    })
    if (server === value) {
      server = 'syncplay.pl:8997'
      password = passwordForServer(server)
    }
  }

  function deleteRoom (value) {
    settings.update((s) => ({
      ...s,
      syncplayCustomRooms: removeFromList(s.syncplayCustomRooms || [], value)
    }))
    if (room === value) room = ''
  }

  function deleteUsername (value) {
    settings.update((s) => ({
      ...s,
      syncplayCustomUsernames: removeFromList(s.syncplayCustomUsernames || [], value)
    }))
    if (username === value) username = defaultUsername()
  }

  $: if ($pendingSyncplayInvite) {
    const parsed = $pendingSyncplayInvite
    if (parsed.host) {
      server = formatServerAddress(parsed.host, parsed.port || 8997)
      password = passwordForServer(server)
    }
    if (parsed.room) room = parsed.room
    if (parsed.username) username = parsed.username
    pendingSyncplayInvite.set(null)
    toast.message(
      connected
        ? 'Invite received. Leave your current room to join it.'
        : 'Invite filled in. Check it and press Connect.'
    )
  }

  async function connect () {
    if (SUPPORTS.isAndroid) {
      toast.error('Watch Together with Syncplay works only in the desktop app.')
      return
    }
    if (busy) return
    serverError = ''
    roomError = ''
    connectError = ''
    connectErrorRaw = ''
    const parsed = parseServerAddress(server)
    if (!parsed) {
      serverError = 'Enter a server address, like syncplay.pl:8997.'
      serverInputEl?.focus()
      return
    }
    if (!room.trim()) {
      roomError = 'Enter a room name.'
      roomInputEl?.focus()
      return
    }

    busy = true
    try {
      const connectOpts = {
        host: parsed.host,
        port: parsed.port,
        room: room.trim(),
        username: username.trim() || defaultUsername(),
        password
      }
      let res = await connectSyncplay(connectOpts)
      if (!res?.ok && /cleartext/i.test(String(res?.error || '')) && password) {
        const allow = await askConfirm({
          title: 'Unencrypted Syncplay server',
          message: `${parsed.host}:${parsed.port} does not support TLS encryption. Send your room password without encryption anyway?`,
          confirmLabel: 'Connect without TLS',
          cancelLabel: 'Cancel'
        })
        if (allow) {
          res = await connectSyncplay({ ...connectOpts, allowCleartext: true })
        }
      }
      if (!res?.ok) {
        console.error('Syncplay connect failed', res?.error)
        connectError = plainSyncplayError(res?.error) || 'Could not connect to that server.'
        connectErrorRaw = String(res?.error || '')
        return
      }
      connectError = ''
      connectErrorRaw = ''
      persistLists({
        serverValue: parsed.value,
        roomValue: room,
        userValue: username.trim() || defaultUsername(),
        passwordValue: password
      })
      toast.success(`Joined ${room.trim()}`)
      page.navigateTo(page.PLAYER)
    } finally {
      busy = false
    }
  }

  export async function disconnect () {
    await disconnectSyncplay()
    showRoomSwitch = false
    showControllerAuth = false
    showLibraryPicker = false
    toast.message('Disconnected from Syncplay')
  }

  export function copyInvite () {
    invite()
  }

  function invite () {
    if (!$syncplayState?.connected) return
    const link = buildInviteLink({
      host: $syncplayState.host,
      port: $syncplayState.port,
      room: $syncplayState.room
    })
    copyToClipboard(link, 'Syncplay invite')
  }

  const DROP_VIDEO_RX = /\.(mkv|mp4|webm|avi|mov|m4v|ts|m2ts|wmv|flv)$/i
  let roomDragDepth = 0
  let playlistDragDepth = 0
  $: isDraggingRoom = roomDragDepth > 0
  $: isDraggingPlaylist = playlistDragDepth > 0

  function hasDraggedFiles (e) {
    return Array.from(e?.dataTransfer?.types || []).includes('Files')
  }

  function onRoomDragEnter (e) {
    if (!connected || SUPPORTS.isAndroid || !hasDraggedFiles(e)) return
    e.preventDefault()
    roomDragDepth += 1
  }

  function onRoomDragOver (e) {
    if (!connected || SUPPORTS.isAndroid || !hasDraggedFiles(e)) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  }

  function onRoomDragLeave (e) {
    if (!connected || SUPPORTS.isAndroid || !hasDraggedFiles(e)) return
    roomDragDepth = Math.max(0, roomDragDepth - 1)
  }

  async function onRoomDrop (e) {
    roomDragDepth = 0
    playlistDragDepth = 0
    if (!connected || SUPPORTS.isAndroid) return
    e.preventDefault()
    const files = Array.from(e.dataTransfer?.files || [])
    if (!files.length) return
    const videos = files.filter((f) => DROP_VIDEO_RX.test(f?.name || ''))
    if (!videos.length) {
      toast.error('Drop a video file (.mkv, .mp4, .webm, etc.).')
      return
    }
    if (openingVideo) return
    openingVideo = true
    try {
      const res = await openDroppedVideoInShiru(videos[0], { navigate: true })
      if (!res?.ok) {
        toast.error(res?.error || 'Could not open dropped video file')
        return
      }
      showLibraryPicker = false
    } finally {
      openingVideo = false
    }
  }

  function onPlaylistDragEnter (e) {
    if (!connected || !playlistsEnabled || SUPPORTS.isAndroid || !hasDraggedFiles(e)) return
    e.preventDefault()
    playlistDragDepth += 1
  }

  function onPlaylistDragOver (e) {
    if (!connected || !playlistsEnabled || SUPPORTS.isAndroid || !hasDraggedFiles(e)) return
    e.preventDefault()
    e.stopPropagation()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  }

  function onPlaylistDragLeave (e) {
    if (!connected || !playlistsEnabled || SUPPORTS.isAndroid || !hasDraggedFiles(e)) return
    playlistDragDepth = Math.max(0, playlistDragDepth - 1)
  }

  async function onPlaylistDrop (e) {
    roomDragDepth = 0
    playlistDragDepth = 0
    if (!connected || !playlistsEnabled || SUPPORTS.isAndroid) return
    e.preventDefault()
    e.stopPropagation()
    const files = Array.from(e.dataTransfer?.files || [])
    const videos = files.filter((f) => DROP_VIDEO_RX.test(f?.name || ''))
    if (!videos.length) {
      toast.error('Drop video files to add them to the shared playlist.')
      return
    }
    const names = videos.map((f) => f.name).filter(Boolean)
    const res = await setSyncplayPlaylist([...playlist, ...names])
    if (!res?.ok) {
      toast.error(res?.error || 'Could not update playlist')
      return
    }
    toast.success(names.length === 1 ? `Added "${names[0]}" to playlist` : `Added ${names.length} episodes to playlist`)
  }

  async function handleBrowseVideo () {
    if (openingVideo) return
    openingVideo = true
    try {
      const res = await pickLocalVideoInShiru({ navigate: true })
      if (!res?.ok && !res?.cancelled) {
        toast.error(res?.error || 'Could not open that video file')
      }
    } finally {
      openingVideo = false
    }
  }

  async function handleOpenCandidate (candidate) {
    if (!candidate || openingVideo) return
    openingVideo = true
    try {
      const res = await playEpisodeInShiru(candidate, { navigate: true })
      if (!res?.ok) {
        toast.error(res?.error || 'Could not open episode')
        return
      }
      showLibraryPicker = false
    } finally {
      openingVideo = false
    }
  }

  function openPlayer () {
    page.navigateTo(page.PLAYER)
  }

  async function submitChat () {
    const text = chatDraft.trim()
    if (!text) return
    const res = await sendSyncplayChat(text)
    if (!res?.ok) {
      toast.error(res?.error || 'Could not send message')
      return
    }
    chatDraft = ''
  }

  function onChatKey (e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submitChat()
    }
  }

  async function toggleReady () {
    const res = await setSyncplayReady(!isReady)
    if (!res?.ok) toast.error(res?.error || 'Could not update readiness')
  }

  async function submitRoomSwitch () {
    const next = switchRoomDraft.trim()
    if (!next) {
      switchError = 'Enter a room name.'
      switchRoomInputEl?.focus()
      return
    }
    switchError = ''
    const res = await changeSyncplayRoom(next)
    if (!res?.ok) {
      switchError = res?.error || 'Could not switch rooms.'
      switchRoomInputEl?.focus()
      return
    }
    room = next
    rememberRoom(next)
    switchRoomDraft = ''
    closeRoomSwitch()
  }

  async function submitControllerAuth () {
    const pass = controllerPassword.trim()
    if (!pass) {
      authError = 'Enter the operator password.'
      controllerPassInputEl?.focus()
      return
    }
    authError = ''
    const res = await authenticateSyncplayController(pass, $syncplayState?.room)
    if (!res?.ok) {
      authError = res?.error || 'Authentication failed.'
      controllerPassInputEl?.focus()
      return
    }
    controllerPassword = ''
    closeControllerAuth()
  }

  async function addPlaylistItem () {
    const name = (playlistInput.trim() || ownFile || torrentName).trim()
    if (!name) return
    const next = [...playlist, name]
    const res = await setSyncplayPlaylist(next)
    if (!res?.ok) {
      toast.error(res?.error || 'Could not update playlist')
      return
    }
    playlistInput = ''
  }

  async function addSpecificPlaylistItem (name) {
    const clean = String(name || '').trim()
    if (!clean || !$syncplayState?.connected || !playlistsEnabled) return
    const res = await setSyncplayPlaylist([...playlist, clean])
    if (!res?.ok) {
      toast.error(res?.error || 'Could not update playlist')
      return
    }
    toast.success(`Added "${clean}" to playlist`)
  }

  async function removePlaylistItem (idx) {
    if (!$syncplayState?.connected) return
    const next = playlist.filter((_, i) => i !== idx)
    const res = await setSyncplayPlaylist(next)
    if (!res?.ok) toast.error(res?.error || 'Could not update playlist')
  }

  async function selectPlaylistItem (idx) {
    if (!$syncplayState?.connected || openingVideo) return
    const res = await setSyncplayPlaylistIndex(idx)
    if (!res?.ok) {
      toast.error(res?.error || 'Could not select playlist item')
      return
    }
    const filename = playlist[idx]
    if (!filename || isSameEpisodeFile(filename, ownFile)) return
    const matched = findBestLocalMatch(filename, matchableLocalEpisodes)
    if (matched?.candidate) {
      await handleOpenCandidate(matched.candidate)
    } else {
      toast.message(`Selected "${filename}"`, { description: 'Not found in your Library. Use Open video file to load it.' })
    }
  }

  const LOG_FILTERS = ['all', 'chat', 'log']
  function onLogFilterKey (e, index) {
    let next = -1
    if (e.key === 'ArrowRight') next = (index + 1) % LOG_FILTERS.length
    else if (e.key === 'ArrowLeft') next = (index - 1 + LOG_FILTERS.length) % LOG_FILTERS.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = LOG_FILTERS.length - 1
    if (next < 0) return
    e.preventDefault()
    e.stopPropagation()
    setLogFilter(LOG_FILTERS[next])
    e.currentTarget.parentElement?.querySelectorAll('[role="tab"]')?.[next]?.focus()
  }

  export async function toggleRoomSwitch () {
    if (showRoomSwitch) {
      closeRoomSwitch()
      return
    }
    showControllerAuth = false
    switchError = ''
    switchRoomDraft = $syncplayState?.room || ''
    showRoomSwitch = true
    await tick()
    switchRoomInputEl?.focus()
    switchRoomInputEl?.select?.()
  }

  function closeRoomSwitch () {
    showRoomSwitch = false
    switchError = ''
    roomSwitchBtnEl?.focus()
  }

  export async function toggleControllerAuth () {
    if (showControllerAuth) {
      closeControllerAuth()
      return
    }
    showRoomSwitch = false
    authError = ''
    showControllerAuth = true
    await tick()
    controllerPassInputEl?.focus()
  }

  function closeControllerAuth () {
    showControllerAuth = false
    authError = ''
    controllerBtnEl?.focus()
  }

  async function toggleLibraryPicker () {
    if (showLibraryPicker) {
      closeLibraryPicker()
      return
    }
    showLibraryPicker = true
    await tick()
    librarySearchInputEl?.focus()
  }

  function closeLibraryPicker () {
    showLibraryPicker = false
    libraryBtnEl?.focus()
  }

  function markSyncplaySide () {
    if (typeof document === 'undefined') return {}
    document.body.classList.add('has-sp-room-side')
    return {
      destroy () {
        if (!document.querySelector('.sp-room-side')) {
          document.body.classList.remove('has-sp-room-side')
        }
      }
    }
  }

  function onWindowKey (e) {
    if (e.defaultPrevented || !connected || e.key !== 'Escape') return
    if (typeof document !== 'undefined' && document.querySelector('.menu-layer, .bs-layer:not(.is-closing), .modal-soft, [role="dialog"][aria-modal="true"]')) return
    if (showRoomSwitch) { e.preventDefault(); closeRoomSwitch(); return }
    if (showControllerAuth) { e.preventDefault(); closeControllerAuth(); return }
    if (showLibraryPicker) { e.preventDefault(); closeLibraryPicker() }
  }

  function applyPaste (allowShort = false, showInvalid = false) {
    const text = String(joinText || '').trim()
    if (!text) {
      if (showInvalid) {
        inviteError = 'Paste a shiru://syncplay/ link or server/room.'
        inviteInputEl?.focus()
      }
      return
    }
    const m = text.match(/shiru:\/\/syncplay\/(.+)/i)
    if (m) {
      const parsed = parseInviteQuery(m[1])
      if (parsed.host) {
        server = formatServerAddress(parsed.host, parsed.port || 8997)
        password = passwordForServer(server)
      }
      if (parsed.room) room = parsed.room
      joinText = ''
      inviteError = ''
      toast.message('Invite fields filled in')
      return
    }
    if (!allowShort) return
    const short = text.match(/^([^/\s]+)\/(.+)$/)
    if (short) {
      server = short[1].includes(':') ? short[1] : `${short[1]}:8997`
      password = passwordForServer(server)
      room = short[2]
      joinText = ''
      inviteError = ''
      toast.message('Invite fields filled in')
      return
    }
    if (showInvalid) {
      inviteError = 'Use a shiru://syncplay/ link or server/room.'
      inviteInputEl?.focus()
    }
  }

  function onInviteKey (e) {
    if (e.key === 'Enter') {
      e.preventDefault()
      applyPaste(true, true)
    }
  }

  function onInvitePaste () {
    inviteError = ''
    setTimeout(() => applyPaste(true, Boolean(String(joinText || '').trim())), 0)
  }

  function onJoinTextChange (val) {
    inviteError = ''
    if (val) applyPaste(false, false)
  }

  // Track only `joinText` (never `inviteError`) so setting an inline error on Enter never clears itself.
  $: onJoinTextChange(joinText)
</script>

<svelte:window on:keydown={onWindowKey} />

{#if embedded && !connected}
  <!-- Inside the Watch Together stage under its mode switch: one compact card (invite, then the four fields and Connect). -->
  <section class='frame embedded-connect' aria-label='Syncplay'>
    {#if SUPPORTS.isAndroid}
      <div class='text-muted py-20 text-center'>Syncplay is available on the desktop app only.</div>
    {:else}
      <div class='paste-col embedded-paste-col'>
        <div class='paste-wrap embedded-paste'>
          <ClipboardPaste size='1.5rem' strokeWidth='2' class='paste-icon' aria-hidden='true' />
          <input
            bind:this={inviteInputEl}
            class='form-control text-truncate paste-field embedded-paste-input'
            class:is-invalid={!!inviteError}
            bind:value={joinText}
            aria-label='Paste a Syncplay invite'
            aria-invalid={inviteError ? 'true' : undefined}
            aria-describedby={inviteError ? 'sp-invite-error' : undefined}
            placeholder='Paste an invite'
            autocomplete='off'
            spellcheck='false'
            on:paste={onInvitePaste}
            on:keydown={onInviteKey} />
        </div>
        {#if inviteError}
          <div id='sp-invite-error' class='invite-error' role='alert'>{inviteError}</div>
        {/if}
      </div>
      <div class='embedded-or' aria-hidden='true'><span>or</span></div>
      <form class='connect embedded-form' on:submit|preventDefault={connect} novalidate>
        <div class='connect-row embedded-row'>
          <SyncplayCombobox
            id='sp-server'
            label='Server'
            initialFocus={true}
            bind:value={server}
            bind:inputEl={serverInputEl}
            error={serverError}
            placeholder='syncplay.pl:8997'
            options={serverOptions}
            onDelete={deleteServer}
            onSelect={onServerSelect}
            onCommit={rememberServer} />
          <SyncplayCombobox
            id='sp-room'
            label='Room'
            bind:value={room}
            bind:inputEl={roomInputEl}
            error={roomError}
            placeholder='Room name'
            options={roomOptions}
            onDelete={deleteRoom}
            onSelect={rememberRoom}
            onCommit={rememberRoom} />
          <SyncplayCombobox
            id='sp-user'
            label='Nickname'
            bind:value={username}
            placeholder={defaultUsername()}
            options={userOptions}
            onDelete={deleteUsername}
            onSelect={rememberUsername}
            onCommit={rememberUsername} />
          <div class='field'>
            <label class='field-label' for='sp-pass'>Password</label>
            <input
              id='sp-pass'
              class='form-control recessed-input h-40'
              type='password'
              placeholder='Optional'
              bind:value={password}
              autocomplete='off'
              on:blur={() => {
                const parsed = parseServerAddress(server)
                if (parsed) {
                  persistLists({ serverValue: parsed.value, passwordValue: password })
                }
              }} />
          </div>
        </div>
        <button
          class='btn btn-secondary sp-cta connect-btn embedded-connect-btn'
          type='submit'
          aria-disabled={busy ? 'true' : undefined}>
          <Plug size='1.55rem' />
          <span>{busy ? 'Connecting…' : 'Connect'}</span>
        </button>
        {#if connectError}
          <div class='error-line connect-error d-flex flex-column font-size-12' role='alert'>
            <div class='d-flex align-items-center connect-error-head'>
              <CircleAlert size='1.5rem' class='flex-shrink-0' />
              <span>{connectError}</span>
            </div>
            {#if connectErrorRaw}
              <ErrorDetails raw={connectErrorRaw} line={connectError} />
            {/if}
          </div>
        {/if}
      </form>
    {/if}
  </section>
  {#if !SUPPORTS.isAndroid}
    <div class='embedded-foot text-muted'>For downloaded files. Friends can join from mpv, VLC or MPC.</div>
  {/if}
{:else}
<div
  class='wt-page bg-dark d-flex flex-column h-full w-full overflow-hidden'
  role='none'
  on:dragenter={onRoomDragEnter}
  on:dragover={onRoomDragOver}
  on:dragleave={onRoomDragLeave}
  on:drop={onRoomDrop}
>
  <div class='room-shell d-flex flex-column flex-1 min-h-0' class:bare-shell={bare} class:standalone={!bare}>
    <!-- Standalone header bar (hidden in bare mode, where WatchTogetherLobby renders the single unified page toolbar). -->
    {#if !bare}
    <div class='toolbar d-flex align-items-center flex-wrap flex-shrink-0' class:pt-28px={!$status.match(/offline/i)} class:pt-15={$status.match(/offline/i)}>
      <h2 class='m-0 font-weight-semi-bold font-size-24 flex-shrink-0'>Watch Together</h2>
      {#if connected}
        <div class='room-identity flex-1 mw-0 d-flex flex-column'>
          <div class='room-title-row d-flex align-items-center flex-wrap'>
            <span class='room-name font-weight-semi-bold text-truncate'>{$syncplayState.room}</span>
            {#if $syncplayState.reconnecting}
              <span class='status-flag status-amber'>Reconnecting…</span>
            {:else}
              <span class='playback-meta d-inline-flex align-items-center' class:is-playing={!$syncplayClock.paused}>
                <span class='state-dot' aria-hidden='true'></span>
                <span>{$syncplayClock.paused ? 'Paused' : 'Playing'}</span>
                <span class='tabular-clock'>{formatClock($syncplayClock.position)}</span>
              </span>
            {/if}
          </div>
          <div class='room-submeta d-flex align-items-center flex-wrap text-muted font-size-12'>
            <span class='text-truncate'>{formatServerHost($syncplayState.host, $syncplayState.port)}</span>
          </div>
        </div>
        <div class='room-actions d-flex align-items-center flex-wrap flex-shrink-0'>
          <button
            type='button'
            bind:this={roomSwitchBtnEl}
            class='form-control bg-dark-very-light control pointer d-flex align-items-center tool-btn'
            class:active-toggle={showRoomSwitch}
            aria-expanded={showRoomSwitch}
            disabled={!$syncplayState?.connected}
            on:click={toggleRoomSwitch}
          >
            <ArrowRightLeft size='1.45rem' /><span>Switch room</span>
          </button>
          {#if managedRoom}
            <button
              type='button'
              bind:this={controllerBtnEl}
              class='form-control bg-dark-very-light control pointer d-flex align-items-center tool-btn'
              class:active-toggle={showControllerAuth}
              aria-expanded={showControllerAuth}
              disabled={!$syncplayState?.connected}
              on:click={toggleControllerAuth}
            >
              <Shield size='1.45rem' /><span>Operator</span>
            </button>
          {/if}
          <button type='button' class='form-control bg-dark-very-light control pointer d-flex align-items-center tool-btn' disabled={!$syncplayState?.connected} on:click={invite}>
            <Link2 size='1.45rem' /><span>Copy invite</span>
          </button>
          <button type='button' class='form-control bg-dark-very-light control pointer d-flex align-items-center tool-btn leave-btn' on:click={disconnect}>
            <DoorOpen size='1.45rem' /><span>Leave</span>
          </button>
        </div>
      {:else if !SUPPORTS.isAndroid}
        <div class='flex-1' />
        <div class='paste-col flex-shrink-0'>
          <div class='paste-wrap paste-input'>
            <ClipboardPaste size='1.5rem' strokeWidth='2' class='paste-icon' aria-hidden='true' />
            <input
              bind:this={inviteInputEl}
              class='form-control paste-field h-40 text-truncate'
              class:is-invalid={!!inviteError}
              bind:value={joinText}
              aria-label='Paste a Syncplay invite'
              aria-invalid={inviteError ? 'true' : undefined}
              aria-describedby={inviteError ? 'sp-invite-error-standalone' : undefined}
              placeholder='Paste an invite'
              autocomplete='off'
              spellcheck='false'
              on:paste={onInvitePaste}
              on:keydown={onInviteKey} />
          </div>
          {#if inviteError}
            <div id='sp-invite-error-standalone' class='invite-error' role='alert'>{inviteError}</div>
          {/if}
        </div>
      {/if}
    </div>
    {/if}

    {#if connected && (showRoomSwitch || showControllerAuth)}
      <div class='inline-bar d-flex align-items-center flex-wrap flex-shrink-0'>
        {#if showRoomSwitch}
          <form class='inline-form d-flex flex-column' on:submit|preventDefault={submitRoomSwitch} novalidate>
            <div class='inline-form-row d-flex align-items-center flex-wrap'>
              <input
                bind:this={switchRoomInputEl}
                type='text'
                class='form-control recessed-input h-36 inline-input'
                class:is-invalid={!!switchError}
                aria-label='Room name'
                aria-invalid={switchError ? 'true' : undefined}
                aria-describedby={switchError ? 'sp-switch-error' : undefined}
                placeholder='Room name'
                bind:value={switchRoomDraft}
              />
              <button type='submit' class='form-control control pointer bg-dark-very-light h-36 inline-submit-btn' class:is-ready={!!switchRoomDraft.trim()} disabled={!$syncplayState?.connected}>Switch room</button>
              <button type='button' class='picker-close-btn' title='Cancel' aria-label='Cancel' on:click={closeRoomSwitch}>
                <X size='1.45rem' />
              </button>
            </div>
            {#if switchError}
              <div id='sp-switch-error' class='invite-error' role='alert'>{switchError}</div>
            {/if}
          </form>
        {/if}
        {#if showControllerAuth}
          <form class='inline-form d-flex flex-column' on:submit|preventDefault={submitControllerAuth} novalidate>
            <div class='inline-form-row d-flex align-items-center flex-wrap'>
              <input
                bind:this={controllerPassInputEl}
                type='password'
                class='form-control recessed-input h-36 inline-input'
                class:is-invalid={!!authError}
                aria-label='Room operator password'
                aria-invalid={authError ? 'true' : undefined}
                aria-describedby={authError ? 'sp-auth-error' : undefined}
                placeholder='Room operator password'
                bind:value={controllerPassword}
              />
              <button type='submit' class='form-control control pointer bg-dark-very-light h-36 inline-submit-btn' class:is-ready={!!controllerPassword.trim()} disabled={!$syncplayState?.connected}>Authenticate</button>
              <button type='button' class='picker-close-btn' title='Cancel' aria-label='Cancel' on:click={closeControllerAuth}>
                <X size='1.45rem' />
              </button>
            </div>
            {#if authError}
              <div id='sp-auth-error' class='invite-error' role='alert'>{authError}</div>
            {/if}
          </form>
        {/if}
      </div>
    {/if}

    <!-- `wt-content`, not `content`: the UI library gives `.content` a side margin. -->
    <div class='wt-content flex-1 min-h-0 overflow-hidden d-flex flex-column'>
      {#if SUPPORTS.isAndroid}
        <div class='text-muted py-40 text-center'>Watch Together with Syncplay is available on the desktop app only.</div>
      {:else if !connected}
        <form class='frame connect' on:submit|preventDefault={connect} novalidate>
          <div class='connect-row'>
            <SyncplayCombobox
              id='sp-server'
              label='Server'
              bind:value={server}
              bind:inputEl={serverInputEl}
              error={serverError}
              placeholder='syncplay.pl:8997'
              options={serverOptions}
              onDelete={deleteServer}
              onSelect={onServerSelect}
              onCommit={rememberServer} />
            <SyncplayCombobox
              id='sp-room'
              label='Room'
              bind:value={room}
              bind:inputEl={roomInputEl}
              error={roomError}
              placeholder='Room name'
              options={roomOptions}
              onDelete={deleteRoom}
              onSelect={rememberRoom}
              onCommit={rememberRoom} />
            <SyncplayCombobox
              id='sp-user'
              label='Nickname'
              bind:value={username}
              placeholder={defaultUsername()}
              options={userOptions}
              onDelete={deleteUsername}
              onSelect={rememberUsername}
              onCommit={rememberUsername} />
            <div class='field'>
              <label class='field-label' for='sp-pass'>Password</label>
              <input
                id='sp-pass'
                class='form-control recessed-input h-40'
                type='password'
                placeholder='Optional'
                bind:value={password}
                autocomplete='off'
                on:blur={() => {
                  const parsed = parseServerAddress(server)
                  if (parsed) {
                    persistLists({ serverValue: parsed.value, passwordValue: password })
                  }
                }} />
            </div>
            <button
              class='btn btn-secondary sp-cta d-flex align-items-center justify-content-center h-40 connect-btn'
              type='submit'
              aria-disabled={busy ? 'true' : undefined}>
              <Plug size='1.55rem' />
              <span>{busy ? 'Connecting…' : 'Connect'}</span>
            </button>
          </div>
          {#if connectError}
            <div class='error-line connect-error d-flex flex-column font-size-12' role='alert'>
              <div class='d-flex align-items-center connect-error-head'>
                <CircleAlert size='1.5rem' class='flex-shrink-0' />
                <span>{connectError}</span>
              </div>
              {#if connectErrorRaw}
                <ErrorDetails raw={connectErrorRaw} line={connectError} />
              {/if}
            </div>
          {/if}
          <div class='hint text-muted font-size-12'>For downloaded files. Friends can join from mpv, VLC or MPC.</div>
        </form>
      {:else}
        <div class='room-grid flex-1 min-h-0'>
          <!-- Left primary column: Chat & Room Activity Log -->
          <section class='frame chat-pane d-flex flex-column min-h-0' aria-label='Syncplay chat and room log'>
            <div class='pane-head justify-content-between chat-pane-head'>
              <div class='d-flex align-items-center flex-wrap pane-head-left mw-0'>
                {#if bare}
                  <span class='pane-room-name text-truncate' title={$syncplayState.room}>{$syncplayState.room}</span>
                  {#if $syncplayState.reconnecting}
                    <span class='status-flag status-amber'>Reconnecting…</span>
                  {:else}
                    <span class='playback-meta d-inline-flex align-items-center' class:is-playing={!$syncplayClock.paused}>
                      <span class='state-dot' aria-hidden='true'></span>
                      <span>{$syncplayClock.paused ? 'Paused' : 'Playing'}</span>
                      <span class='tabular-clock'>{formatClock($syncplayClock.position)}</span>
                    </span>
                  {/if}
                  {#if $syncplayState.host}
                    <span class='meta-quiet text-truncate'>· {formatServerHost($syncplayState.host, $syncplayState.port)}</span>
                  {/if}
                {:else}
                  <span>Chat &amp; log</span>
                {/if}
              </div>
              <div class='log-filters d-flex align-items-center flex-shrink-0' role='tablist' aria-label='Filter room log'>
                <button type='button' role='tab' aria-selected={logFilter === 'all'} tabindex={logFilter === 'all' ? 0 : -1} class='filter-btn' class:active={logFilter === 'all'} on:click={() => setLogFilter('all')} on:keydown={(e) => onLogFilterKey(e, 0)}>All</button>
                <button type='button' role='tab' aria-selected={logFilter === 'chat'} tabindex={logFilter === 'chat' ? 0 : -1} class='filter-btn' class:active={logFilter === 'chat'} on:click={() => setLogFilter('chat')} on:keydown={(e) => onLogFilterKey(e, 1)}>Chat</button>
                <button type='button' role='tab' aria-selected={logFilter === 'log'} tabindex={logFilter === 'log' ? 0 : -1} class='filter-btn' class:active={logFilter === 'log'} on:click={() => setLogFilter('log')} on:keydown={(e) => onLogFilterKey(e, 2)}>Log</button>
              </div>
            </div>

            <div class='log-scroll flex-1 min-h-0 overflow-y-auto' bind:this={logEl}>
              {#if !filteredLogs.length}
                <div class='log-empty text-muted font-size-13'>
                  {logFilter === 'chat' ? 'No chat messages yet.' : 'No room events yet.'}
                </div>
              {:else}
                {#each filteredLogs as entry (entry.id)}
                  <div class='log-row log-{entry.kind}' class:own-chat={entry.kind === 'chat' && entry.username === $syncplayState?.username}>
                    <span class='log-time text-muted'>{formatLogTime(entry.ts)}</span>
                    {#if entry.kind === 'chat'}
                      <span class='log-user font-weight-semi-bold'>{entry.username}:</span>
                      <span class='log-text'>{entry.text}</span>
                    {:else}
                      <span class='log-text log-sys-text'>{entry.text}</span>
                    {/if}
                  </div>
                {/each}
              {/if}
            </div>

            <div class='chat-bar d-flex align-items-center'>
              <input
                type='text'
                class='form-control recessed-input chat-input flex-1 mw-0'
                aria-label='Send a chat message'
                bind:value={chatDraft}
                maxlength={maxChatLen}
                disabled={!$syncplayState?.connected || !chatEnabled}
                placeholder={chatEnabled ? 'Send a chat message…' : 'Chat is disabled on this server'}
                autocomplete='off'
                on:keydown={onChatKey}
              />
              <button
                type='button'
                class='form-control control pointer bg-dark-very-light send-btn d-inline-flex align-items-center justify-content-center'
                class:is-ready={!!($syncplayState?.connected && chatEnabled && chatDraft.trim())}
                title='Send'
                aria-label='Send'
                disabled={!$syncplayState?.connected || !chatEnabled || !chatDraft.trim()}
                on:click={submitChat}
              >
                <SendHorizontal size='1.55rem' />
              </button>
            </div>
          </section>

          <!-- Right column: Playback first, then People in room, then Shared playlist. -->
          <aside use:markSyncplaySide class='side-col sp-room-side d-flex flex-column min-h-0 overflow-y-auto'>
            <!-- 1. Episode / Shiru Player Focal Card (sole solid primary CTA on screen) -->
            <section class='frame episode-pane flex-shrink-0' class:drop-active={isDraggingRoom && !isDraggingPlaylist} aria-label='Your episode'>
              <div class='pane-head justify-content-between'>
                <span>{isDraggingRoom && !isDraggingPlaylist ? 'Drop video to play' : 'Episode'}</span>
                {#if !hasOpenLocalFile && $loadedTorrent?.infoHash && !complete}
                  <span class='status-inline status-amber'>Downloading</span>
                {:else if roomSummary.text}
                  <span
                    class='tabular-clock'
                    class:meta-quiet={roomSummary.tone === 'quiet'}
                    class:status-inline={roomSummary.tone !== 'quiet'}
                    class:status-green={roomSummary.tone === 'green'}
                    class:status-amber={roomSummary.tone === 'amber'}
                  >{roomSummary.text}</span>
                {/if}
              </div>

              <div class='episode-body'>
                {#if suggestedTarget}
                  <div class='match-banner'>
                    <div class='match-copy'>
                      <div class='match-label'>{suggestedTarget.reason}</div>
                      <div class='match-name text-truncate' title={suggestedTarget.candidate.name} data-tip-overflow>{suggestedTarget.candidate.name}</div>
                    </div>
                    <button
                      type='button'
                      class='match-btn'
                      disabled={openingVideo}
                      on:click={() => handleOpenCandidate(suggestedTarget.candidate)}
                    >
                      <Play size='1.3rem' /><span>Open match</span>
                    </button>
                  </div>
                {/if}

                {#if ownFile || hasPlayableInShiru}
                  <div class='now-playing-info'>
                    {#if activeShowLabel}
                      <div class='episode-show text-truncate'>{activeShowLabel}</div>
                    {/if}
                    <div class='episode-filename text-truncate' title={ownFile || $nowPlaying?.parseObject?.file_name || $playerFiles?.[0]?.name || torrentName} data-tip-overflow>
                      {ownFile || $nowPlaying?.parseObject?.file_name || $playerFiles?.[0]?.name || torrentName || 'Episode loaded'}
                    </div>
                    {#if ownDuration > 0}
                      <div class='episode-meta text-muted font-size-12 tabular-clock'>Length {formatClock(ownDuration)}</div>
                    {:else if $loadedTorrent?.infoHash && !complete}
                      <div class='episode-meta text-muted font-size-12'>The room sees this episode once the download finishes.</div>
                    {/if}
                  </div>
                  <div class='episode-actions'>
                    <button type='button' class='btn btn-secondary sp-cta episode-primary-btn flex-1' on:click={openPlayer}>
                      <Play size='1.5rem' /><span>Open player</span>
                    </button>
                    <button
                      type='button'
                      class='form-control control pointer episode-sec-btn'
                      class:ready-active={isReady}
                      class:bg-dark-very-light={!isReady}
                      aria-pressed={isReady}
                      disabled={!$syncplayState?.connected}
                      on:click={toggleReady}
                    >
                      <Check size='1.5rem' /><span>{isReady ? 'Ready' : 'Mark ready'}</span>
                    </button>
                  </div>
                  <div class='episode-actions'>
                    <button
                      type='button'
                      class='form-control bg-dark-very-light control pointer episode-sec-btn flex-1'
                      disabled={openingVideo}
                      on:click={handleBrowseVideo}
                    >
                      <FolderOpen size='1.5rem' /><span>Change file</span>
                    </button>
                    <button
                      type='button'
                      bind:this={libraryBtnEl}
                      class='form-control bg-dark-very-light control pointer episode-sec-btn'
                      class:active-toggle={showLibraryPicker}
                      aria-expanded={showLibraryPicker}
                      on:click={toggleLibraryPicker}
                    >
                      <Library size='1.5rem' /><span>Library</span>
                    </button>
                  </div>
                {:else}
                  <p class='episode-empty-copy text-muted'>Open or drop a video file here to play in Shiru and sync with this room.</p>
                  <div class='episode-actions'>
                    <button
                      type='button'
                      class='btn btn-secondary sp-cta episode-primary-btn flex-1'
                      disabled={openingVideo}
                      on:click={handleBrowseVideo}
                    >
                      <FolderOpen size='1.5rem' /><span>{openingVideo ? 'Opening…' : 'Open video file'}</span>
                    </button>
                    <button
                      type='button'
                      bind:this={libraryBtnEl}
                      class='form-control bg-dark-very-light control pointer episode-sec-btn'
                      class:active-toggle={showLibraryPicker}
                      aria-expanded={showLibraryPicker}
                      on:click={toggleLibraryPicker}
                    >
                      <Library size='1.5rem' /><span>Library</span>
                    </button>
                  </div>
                  <button
                    type='button'
                    class='form-control control pointer episode-sec-btn w-full'
                    class:ready-active={isReady}
                    class:bg-dark-very-light={!isReady}
                    aria-pressed={isReady}
                    disabled={!$syncplayState?.connected}
                    on:click={toggleReady}
                  >
                    <Check size='1.5rem' /><span>{isReady ? 'Ready' : 'Mark ready'}</span>
                  </button>
                {/if}

                {#if showLibraryPicker}
                  <div class='library-picker'>
                    <div class='picker-search-row'>
                      <Search size='1.4rem' class='picker-search-icon' />
                      <input
                        bind:this={librarySearchInputEl}
                        type='text'
                        class='form-control recessed-input picker-search-input'
                        aria-label='Filter downloaded episodes'
                        placeholder='Filter downloaded episodes…'
                        bind:value={libraryQuery}
                        autocomplete='off'
                      />
                      <button type='button' class='picker-close-btn' aria-label='Close library picker' on:click={closeLibraryPicker}>
                        <X size='1.4rem' />
                      </button>
                    </div>
                    <div class='picker-list overflow-y-auto'>
                      {#if filteredLocalEpisodes.length}
                        {#each filteredLocalEpisodes as item (item.id)}
                          <div class='picker-row-wrap'>
                            <button
                              type='button'
                              class='picker-row'
                              disabled={openingVideo}
                              on:click={() => handleOpenCandidate(item)}
                            >
                              <span class='picker-row-title text-truncate' title={item.title ? `${item.title}${item.episode != null ? ` · Ep ${item.episode}` : ''}` : item.name} data-tip-overflow>
                                {#if item.title}{item.title}{#if item.episode != null} · Ep {item.episode}{/if}{:else}{item.name}{/if}
                              </span>
                              {#if item.title}
                                <span class='picker-row-sub text-muted text-truncate' title={item.name} data-tip-overflow>{item.name}</span>
                              {/if}
                            </button>
                            {#if playlistsEnabled && $syncplayState?.connected}
                              <button
                                type='button'
                                class='picker-add-btn'
                                title='Add to shared playlist'
                                aria-label='Add to shared playlist'
                                on:click={() => addSpecificPlaylistItem(item.name)}
                              >
                                <Plus size='1.35rem' />
                              </button>
                            {/if}
                          </div>
                        {/each}
                        {#if matchingLocalEpisodes.length > filteredLocalEpisodes.length}
                          <div class='picker-empty text-muted font-size-12'>
                            Showing {filteredLocalEpisodes.length} of {matchingLocalEpisodes.length} episodes. Type to filter.
                          </div>
                        {/if}
                      {:else}
                        <div class='picker-empty text-muted font-size-12'>
                          {localEpisodes.length ? 'No matching episodes.' : 'No downloaded episodes in Library yet.'}
                        </div>
                      {/if}
                    </div>
                  </div>
                {/if}

                {#if $syncplayState?.lastError && (!$syncplayState?.connected || $syncplayState?.reconnecting)}
                  <div class='error-line d-flex align-items-center font-size-13'>
                    <CircleAlert class='flex-shrink-0' size='1.6rem' />
                    <span>{plainSyncplayError($syncplayState.lastError)}</span>
                  </div>
                  <ErrorDetails raw={$syncplayState.lastError} line={plainSyncplayError($syncplayState.lastError)} />
                {/if}
              </div>
            </section>

            <!-- 2. People in room -->
            <section class='frame people-pane flex-shrink-0' aria-label='In room'>
              <div class='pane-head'>In room<span class='head-count'>{users.length}</span></div>
              <div class='people-scroll overflow-y-auto'>
                {#if users.length}
                  {#each users as user (user.name)}
                    {@const mm = mismatchInfo(user)}
                    {@const peerMatch = peerMatchFor(user)}
                    <div class='person d-flex align-items-center'>
                      <span class='avatar flex-shrink-0'>
                        {user.name.slice(0, 1).toUpperCase()}
                      </span>
                      <div class='mw-0 flex-1'>
                        <div class='person-head d-flex align-items-center flex-wrap'>
                          <span class='person-name font-weight-semi-bold text-truncate'>{user.name}</span>
                          {#if user.name === $syncplayState?.username}<span class='meta-quiet'>You</span>{/if}
                          {#if user.controller}<span class='status-inline status-blue'>Operator</span>{/if}
                          {#if user.isReady === true}
                            <span class='status-inline status-green'>Ready</span>
                          {:else if user.isReady === false}
                            <span class='status-inline status-red'>Not ready</span>
                          {/if}
                          {#if mm.text}
                            <span class={mm.warn ? 'status-flag status-amber' : 'meta-quiet'}>{mm.text}</span>
                          {/if}
                        </div>
                        <div class='person-file text-muted font-size-12 text-truncate' title={user.file || ''} data-tip-overflow>
                          {user.file || 'No episode open'}{#if user.size > 0} · {formatSize(user.size)}{/if}{#if user.duration > 0} · {formatClock(user.duration)}{/if}
                        </div>
                      </div>
                      {#if peerMatch && peerMatch.id !== suggestedTarget?.candidate?.id}
                        <button
                          type='button'
                          class='peer-open-btn flex-shrink-0'
                          title={`Open ${peerMatch.name}`}
                          disabled={openingVideo}
                          on:click={() => handleOpenCandidate(peerMatch)}
                        >
                          Open
                        </button>
                      {/if}
                    </div>
                  {/each}
                {:else}
                  <div class='text-muted font-size-13 sp-empty-pad'>Waiting for the room list…</div>
                {/if}
              </div>
            </section>

            <!-- 3. Shared playlist -->
            <section
              class='frame playlist-pane flex-shrink-0'
              class:drop-active={isDraggingPlaylist}
              aria-label='Shared playlist'
              on:dragenter={onPlaylistDragEnter}
              on:dragover={onPlaylistDragOver}
              on:dragleave={onPlaylistDragLeave}
              on:drop={onPlaylistDrop}
            >
              <div class='pane-head'>
                <span>{isDraggingPlaylist ? 'Drop videos to queue' : 'Shared playlist'}</span>
                <span class='head-count'>{playlist.length}</span>
              </div>
              <div class='playlist-body'>
                {#if playlist.length}
                  <div class='playlist-items overflow-y-auto'>
                    {#each playlist as item, idx (`${idx}:${item}`)}
                      <div class='playlist-row d-flex align-items-center' class:active={idx === playlistIndex}>
                        <button type='button' class='playlist-select flex-1 mw-0 text-truncate' aria-current={idx === playlistIndex ? 'true' : undefined} disabled={!$syncplayState?.connected || !playlistsEnabled || openingVideo} on:click={() => selectPlaylistItem(idx)} title={item} data-tip-overflow>
                          <span class='text-muted sp-idx-gap tabular-clock'>{idx + 1}.</span>{item}
                        </button>
                        <button type='button' class='btn btn-square btn-link text-muted playlist-del' title='Remove' aria-label='Remove' disabled={!$syncplayState?.connected || !playlistsEnabled || openingVideo} on:click={() => removePlaylistItem(idx)}>
                          <Trash2 size='1.3rem' />
                        </button>
                      </div>
                    {/each}
                  </div>
                {:else}
                  <div class='text-muted font-size-12'>No episodes queued yet.</div>
                {/if}
                <form class='playlist-add d-flex align-items-center' on:submit|preventDefault={addPlaylistItem}>
                  <input
                    type='text'
                    class='form-control recessed-input h-32 flex-1 mw-0 font-size-12'
                    aria-label='Add filename to playlist'
                    disabled={!$syncplayState?.connected || !playlistsEnabled}
                    placeholder={playlistsEnabled ? (ownFile || torrentName || 'Add filename to playlist…') : 'Shared playlists are disabled on this server'}
                    bind:value={playlistInput}
                  />
                  <button
                    type='submit'
                    class='btn btn-square bg-dark-very-light h-32 playlist-add-btn'
                    title='Add to playlist'
                    aria-label='Add to playlist'
                    disabled={!$syncplayState?.connected || !playlistsEnabled || !(playlistInput.trim() || ownFile || torrentName)}
                  >
                    <Plus size='1.4rem' />
                  </button>
                </form>
              </div>
            </section>
          </aside>
        </div>
      {/if}
    </div>
  </div>
</div>
{/if}

<style>
  .wt-page {
    white-space: normal;
  }
  /* Standalone uses a 112rem rail; bare mode inside WatchTogetherLobby aligns full-width to its 2rem toolbar gutter. */
  .room-shell {
    width: 100%;
    max-width: 112rem;
    margin: 0 auto;
    padding: 0 2rem 4.8rem;
    gap: 1.4rem;
  }
  .room-shell.bare-shell {
    max-width: none;
    margin: 0;
    padding-bottom: 2rem;
  }
  .room-shell.bare-shell .inline-bar {
    justify-content: flex-end;
  }
  .toolbar {
    gap: 1rem 1.4rem;
    padding: 0.4rem 0 0;
  }
  .paste-col {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    max-width: 100%;
  }
  .paste-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }
  .paste-wrap :global(.paste-icon) {
    position: absolute;
    left: 1rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.56));
    pointer-events: none;
    z-index: 1;
  }
  .paste-field {
    width: 100%;
    padding-left: 3.2rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background-color: var(--dark-color, #17191c) !important;
    border: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.12) !important;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
  }
  .paste-field:focus {
    border-color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.3) !important;
  }
  .paste-field.is-invalid {
    border-color: var(--danger-color-light, #e53953) !important;
  }
  .invite-error {
    font-size: 1.15rem;
    font-weight: 500;
    line-height: 1.35;
    color: var(--danger-ink, hsl(352, 90%, 76%));
  }
  .paste-input {
    width: min(30rem, 30vw);
  }
  .room-identity {
    gap: 0.25rem;
    min-width: 0;
  }
  .room-title-row {
    gap: 1rem;
  }
  .room-name {
    font-size: 1.8rem;
    line-height: 1.2;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
  }
  .room-submeta {
    gap: 0.8rem;
    line-height: 1.3;
  }
  .playback-meta {
    gap: 0.55rem;
    font-size: 1.25rem;
    font-weight: 500;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.65));
  }
  .playback-meta.is-playing {
    color: var(--completed-color, #67d453);
  }
  .state-dot {
    width: 0.65rem;
    height: 0.65rem;
    border-radius: 50%;
    background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.32);
    flex-shrink: 0;
  }
  .playback-meta.is-playing .state-dot {
    background: var(--completed-color, #67d453);
  }
  .tabular-clock {
    font-variant-numeric: tabular-nums;
  }
  .room-actions {
    gap: 0.6rem;
  }
  .tool-btn {
    gap: 0.55rem;
    width: auto;
    height: var(--button-height, 3.2rem);
    flex-shrink: 0;
    padding: 0 1.2rem;
    font-size: 1.3rem;
    font-weight: 500;
    border: 0 !important;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .ready-active {
    background: hsla(var(--completed-hsl, 110deg, 60%, 58%), 0.16) !important;
    color: var(--completed-color, #67d453) !important;
    border: 0 !important;
  }
  .inline-bar {
    gap: 1rem;
  }
  .inline-form {
    gap: 0.35rem;
    width: 100%;
    max-width: 44rem;
  }
  .inline-form-row {
    gap: 0.6rem;
    width: 100%;
  }
  .inline-input {
    width: min(24rem, 100%);
    flex: 1 1 16rem;
    min-width: 0;
  }
  .inline-submit-btn {
    width: auto;
    padding: 0 1.4rem;
    font-size: 1.3rem;
    font-weight: 600;
    flex-shrink: 0;
    border: 0 !important;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .inline-submit-btn.is-ready {
    background: var(--gray-color-light, #3a3d44) !important;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%)) !important;
  }
  .inline-submit-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .h-36 { height: 3.6rem; }
  .h-32 { height: 3.2rem; }

  .recessed-input {
    border-radius: var(--base-border-radius, 0.4rem);
    background-color: var(--dark-color, #17191c) !important;
    border: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.12) !important;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    transition: border-color 0.14s ease;
  }
  .recessed-input:focus {
    border-color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.3) !important;
  }
  .recessed-input.is-invalid {
    border-color: var(--danger-color-light, #e53953) !important;
  }

  .frame {
    background: var(--dark-color-light, #202327);
    border: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .connect {
    padding: 1.8rem 2rem 1.6rem;
  }
  /* Compact card on the centred Watch Together stage, same width and rhythm as the Online lobby card. */
  .embedded-connect {
    overflow: visible;
    display: flex;
    flex-direction: column;
    gap: 1.4rem;
    padding: 2.4rem;
  }
  .embedded-paste-col {
    width: 100%;
  }
  .embedded-paste {
    width: 100%;
  }
  .embedded-paste-input {
    height: max(var(--input-height, 0px), 4rem);
    font-size: 1.4rem;
  }
  .embedded-or {
    display: flex;
    align-items: center;
    gap: 1.2rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.62));
    font-size: 1.2rem;
    font-weight: 600;
  }
  .embedded-or::before,
  .embedded-or::after {
    content: '';
    flex: 1;
    height: 0.1rem;
    background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
  }
  .connect.embedded-form {
    display: flex;
    flex-direction: column;
    gap: 1.4rem;
    padding: 0;
  }
  .connect-row.embedded-row {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 1.2rem;
  }
  .connect-btn.embedded-connect-btn {
    width: 100%;
    margin-top: 0.2rem;
  }
  .embedded-connect .connect-error {
    margin-top: 0;
  }
  .embedded-foot {
    display: flex;
    justify-content: center;
    font-size: 1.25rem;
    line-height: 1.4;
    text-align: center;
  }
  .embedded-connect :global(button:hover),
  .embedded-connect :global(input:hover),
  .embedded-connect :global(.form-control:hover) {
    scale: 1 !important;
  }
  .connect-row {
    display: grid;
    grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) auto;
    gap: 1rem;
    align-items: start;
  }
  .connect-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-top: 2.25rem;
    gap: 0.6rem;
    padding: 0 2rem;
  }
  /* Primary call to action (Connect, Open player, Open video file): Shiru's white button with dark ink, never a blue fill. */
  .sp-cta {
    height: max(var(--input-height, 0px), 4rem);
    border: 0 !important;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsl(var(--white-color-hsl, 0, 0%, 100%)) !important;
    color: var(--dark-color, #17191c) !important;
    font-size: 1.4rem;
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    box-shadow: none;
    transition: background-color 0.14s ease, opacity 0.14s ease;
  }
  .sp-cta :global(svg) { color: inherit; }
  .sp-cta:disabled { opacity: 0.5; cursor: default; }
  @media (hover: hover) {
    .sp-cta:hover:not(:disabled):not([aria-disabled='true']) {
      background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.86) !important;
    }
  }
  /* Android TV: the white CTA rests in translucent slate and turns solid white only when focused (css.css TV primary rule). */
  :global(:root.tv) .sp-cta {
    background: var(--tv-primary-rest-bg, rgba(255, 255, 255, 0.2)) !important;
    color: #ffffff !important;
    border: 1px solid var(--tv-primary-rest-border, transparent) !important;
  }
  :global(:root.tv) .sp-cta:focus {
    outline: none !important;
    background: #ffffff !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .sp-cta.embedded-connect-btn:focus {
    transform: none !important;
  }
  .connect-btn[aria-disabled='true'] {
    opacity: 0.65;
    cursor: default;
  }
  .connect-error {
    margin-top: 1rem;
    gap: 0.5rem;
  }
  .connect-error-head {
    gap: 0.7rem;
  }
  :global(:root:not(.tv):not(.phone)) .connect-btn:focus-visible,
  :global(:root:not(.tv):not(.phone)) .episode-primary-btn:focus-visible {
    box-shadow: 0 0 0 0.2rem var(--dark-color-light, #202327), 0 0 0 0.4rem hsla(var(--white-color-hsl, 0, 0%, 100%), 0.84) !important;
  }
  @media (max-width: 1100px) {
    .connect-row {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
    .connect-btn {
      grid-column: 1 / -1;
      margin-top: 0.4rem;
    }
  }
  @media (max-width: 560px) {
    .connect-row,
    .connect-row.embedded-row {
      grid-template-columns: minmax(0, 1fr);
    }
    .embedded-connect {
      padding: 1.8rem;
    }
  }
  .field-label {
    display: block;
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1.5;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.65));
    margin-bottom: 0.45rem;
  }
  .hint {
    margin-top: 1.2rem;
  }

  /* Connected 2-column workspace: chat/log on left, 35rem Episode -> In room -> Playlist on right (matches Online lobby). */
  .room-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 35rem;
    gap: 1.6rem;
    min-height: 0;
  }
  .side-col {
    gap: 1.4rem;
  }
  .chat-pane,
  .people-pane,
  .episode-pane,
  .playlist-pane {
    overflow: hidden;
  }
  .pane-head {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.9rem 1.4rem;
    font-size: 1.3rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.88);
    background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.025);
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
    flex-shrink: 0;
  }
  .chat-pane-head {
    flex-wrap: wrap;
    row-gap: 0.5rem;
  }
  .pane-head-left {
    gap: 0.65rem;
  }
  .pane-room-name {
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    max-width: 28rem;
  }
  .head-count {
    font-size: 1.2rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.6));
    font-variant-numeric: tabular-nums;
  }
  .log-filters {
    gap: 0.3rem;
  }
  .filter-btn {
    border: 0;
    background: transparent;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.6));
    font-size: 1.2rem;
    font-weight: 600;
    padding: 0.35rem 0.8rem;
    border-radius: var(--base-border-radius, 0.4rem);
    cursor: pointer;
  }
  @media (hover: hover) {
    .filter-btn:hover {
      color: hsl(var(--white-color-hsl, 0, 0%, 100%));
      background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.06);
    }
  }
  .filter-btn.active {
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    background: var(--gray-color-light, #3a3d44);
  }

  .log-scroll {
    padding: 1.2rem 1.4rem;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    user-select: text;
  }
  .log-empty {
    margin: auto;
    text-align: center;
  }
  .log-row {
    display: flex;
    align-items: baseline;
    gap: 0.65rem;
    font-size: 1.35rem;
    line-height: 1.45;
    word-break: break-word;
  }
  .log-time {
    font-size: 1.15rem;
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .log-user {
    color: var(--tertiary-color-very-light, #b7d7fd);
    flex-shrink: 0;
  }
  .log-row.own-chat .log-user {
    color: var(--completed-color, #67d453);
  }
  .log-text {
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.92);
    white-space: pre-wrap;
  }
  .log-sys-text {
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.64));
    font-size: 1.25rem;
  }
  .log-sync .log-sys-text { color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.84); }
  .log-ready .log-sys-text { color: var(--completed-color, #67d453); }
  .log-unready .log-sys-text { color: var(--danger-ink, hsl(352, 90%, 76%)); }
  .log-error .log-sys-text { color: var(--danger-ink, hsl(352, 90%, 76%)); }
  .log-motd .log-sys-text { color: var(--warning-color, #d4b017); }

  .chat-bar {
    gap: 0.8rem;
    padding: 1rem 1.2rem;
    border-top: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
    flex-shrink: 0;
  }
  .chat-input {
    height: 3.6rem;
  }
  .send-btn {
    width: 4rem;
    height: 3.6rem;
    padding: 0;
    flex-shrink: 0;
    border: 0 !important;
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.72);
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .send-btn.is-ready {
    background-color: var(--gray-color-light, #3a3d44) !important;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%)) !important;
  }
  .send-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  /* Episode focal card */
  .frame.drop-active {
    border-color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.4);
    border-style: dashed;
    background: var(--dark-color-very-light, #26282e);
  }
  .episode-body {
    padding: 1.4rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .match-banner {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.9rem 1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light, #26282e);
    border: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.12);
  }
  .match-copy {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .match-label {
    font-size: 1.15rem;
    font-weight: 600;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.65));
  }
  .match-name {
    font-size: 1.25rem;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
  }
  .match-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    height: 3.2rem;
    padding: 0 1.1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: var(--gray-color-light, #3a3d44);
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    font-size: 1.25rem;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
  }
  @media (hover: hover) {
    .match-btn:hover:not(:disabled) {
      background-image: linear-gradient(hsla(var(--white-color-hsl, 0, 0%, 100%), 0.1), hsla(var(--white-color-hsl, 0, 0%, 100%), 0.1));
    }
  }
  .tool-btn:disabled,
  .episode-sec-btn:disabled,
  .match-btn:disabled,
  .picker-row:disabled,
  .picker-add-btn:disabled,
  .peer-open-btn:disabled,
  .playlist-select:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .now-playing-info {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    min-width: 0;
  }
  .episode-show {
    font-size: 1.45rem;
    font-weight: 600;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
  }
  .episode-filename {
    font-size: 1.28rem;
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.86);
  }
  .episode-empty-copy {
    margin: 0;
    font-size: 1.3rem;
    line-height: 1.45;
  }
  .episode-actions {
    display: flex;
    align-items: center;
    gap: 0.7rem;
  }
  .episode-primary-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.6rem;
    height: 3.6rem;
    padding: 0 1.4rem;
    font-size: 1.35rem;
  }
  .episode-sec-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.55rem;
    width: auto;
    height: 3.6rem;
    padding: 0 1.2rem;
    font-size: 1.3rem;
    font-weight: 500;
    flex-shrink: 0;
    border: 0 !important;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .active-toggle {
    background: var(--gray-color-light, #3a3d44) !important;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%)) !important;
  }

  /* Inline Library picker */
  .library-picker {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    padding-top: 0.9rem;
    border-top: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
  }
  .picker-search-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    position: relative;
  }
  .picker-search-row :global(.picker-search-icon) {
    position: absolute;
    left: 1rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.5));
    pointer-events: none;
  }
  .picker-search-input {
    height: 3.2rem;
    padding-left: 3.1rem;
    font-size: 1.25rem;
    flex: 1;
    min-width: 0;
  }
  .picker-close-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 3.2rem;
    height: 3.2rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.65));
    cursor: pointer;
    flex-shrink: 0;
  }
  @media (hover: hover) {
    .picker-close-btn:hover {
      background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
      color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    }
  }
  .picker-list {
    max-height: 18rem;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .picker-row-wrap {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    width: 100%;
  }
  .picker-row {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    text-align: left;
    padding: 0.65rem 0.85rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    cursor: pointer;
    flex: 1;
    min-width: 0;
  }
  @media (hover: hover) {
    .picker-row:hover:not(:disabled) {
      background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.07);
    }
  }
  .picker-add-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.8rem;
    height: 2.8rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.6));
    cursor: pointer;
    flex-shrink: 0;
  }
  @media (hover: hover) {
    .picker-add-btn:hover:not(:disabled) {
      background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.09);
      color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    }
  }
  .picker-row-title {
    font-size: 1.25rem;
    font-weight: 500;
  }
  .picker-row-sub {
    font-size: 1.15rem;
  }
  .picker-empty {
    padding: 0.8rem 0.4rem;
    text-align: center;
  }

  /* In room members */
  .people-scroll {
    max-height: 22rem;
  }
  .person {
    gap: 1rem;
    padding: 0.9rem 1.4rem;
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.05);
  }
  .person:last-child {
    border-bottom: 0;
  }
  .person-head {
    gap: 0.6rem;
    font-size: 1.35rem;
  }
  .person-name {
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
  }
  .person-file {
    margin-top: 0.15rem;
  }
  .avatar {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 3.2rem;
    height: 3.2rem;
    border-radius: 50%;
    font-weight: 700;
    font-size: 1.3rem;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    background: var(--dark-color-very-light, #26282e);
    border: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.1);
  }
  .meta-quiet {
    font-size: 1.15rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.56));
  }
  .status-inline {
    font-size: 1.15rem;
    font-weight: 600;
  }
  .status-green { color: var(--completed-color, #67d453); }
  .status-red { color: var(--danger-ink, hsl(352, 90%, 76%)); }
  .status-blue { color: var(--tertiary-color-very-light, #b7d7fd); }
  .status-amber { color: var(--warning-color, #d4b017); }
  .status-flag {
    display: inline-block;
    padding: 0.2rem 0.55rem;
    border-radius: 0.3rem;
    font-size: 1.15rem;
    font-weight: 600;
    line-height: 1.2;
    background: hsla(var(--warning-color-hsl, 48, 80%, 46%), 0.18);
    color: var(--warning-color, #d4b017);
  }
  .peer-open-btn {
    height: 2.8rem;
    padding: 0 0.9rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light, #26282e);
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    font-size: 1.2rem;
    font-weight: 600;
    cursor: pointer;
  }
  @media (hover: hover) {
    .peer-open-btn:hover:not(:disabled) {
      background: var(--gray-color-light, #3a3d44);
    }
  }

  .error-line {
    gap: 0.8rem;
    padding: 0.85rem 1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--error-hsl, 0deg, 89%, 15%), 0.72);
    border: 0.1rem solid var(--danger-border, hsla(352, 74%, 58%, 0.36));
    color: var(--danger-ink, hsl(352, 90%, 76%));
  }

  /* Shared playlist */
  .playlist-body {
    padding: 1rem 1.4rem 1.2rem;
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
  }
  .playlist-items {
    max-height: 13rem;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .playlist-row {
    gap: 0.4rem;
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 0.25rem 0.45rem;
  }
  .playlist-row.active {
    background: var(--dark-color-very-light, #26282e);
  }
  .playlist-row.active .playlist-select {
    font-weight: 600;
  }
  .playlist-select {
    border: 0;
    background: transparent;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    text-align: left;
    font-size: 1.25rem;
    padding: 0.25rem 0.35rem;
    cursor: pointer;
  }
  .playlist-del {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.8rem;
    height: 2.8rem;
    padding: 0;
  }
  .playlist-add {
    gap: 0.5rem;
  }
  .playlist-add-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 3.2rem;
    padding: 0;
    flex-shrink: 0;
    border: 0;
    transition: background-color 0.14s ease, color 0.14s ease;
  }

  @media (hover: hover) {
    .tool-btn:not(.leave-btn):hover:not(:disabled),
    .episode-sec-btn:not(.ready-active):hover:not(:disabled),
    .inline-submit-btn:hover:not(:disabled),
    .send-btn:hover:not(:disabled),
    .playlist-add-btn:hover:not(:disabled) {
      background: var(--gray-color-light, #3a3d44) !important;
      color: hsl(var(--white-color-hsl, 0, 0%, 100%)) !important;
    }
    .inline-submit-btn.is-ready:hover:not(:disabled),
    .send-btn.is-ready:hover:not(:disabled) {
      background-color: var(--gray-color-light, #3a3d44) !important;
      background-image: linear-gradient(hsla(var(--white-color-hsl, 0, 0%, 100%), 0.1), hsla(var(--white-color-hsl, 0, 0%, 100%), 0.1)) !important;
    }
    .ready-active:hover:not(:disabled) {
      background: hsla(var(--completed-hsl, 110deg, 60%, 58%), 0.24) !important;
    }
    .leave-btn:hover:not(:disabled) {
      background: hsla(var(--error-hsl, 0deg, 89%, 15%), 0.72) !important;
      color: var(--danger-ink, hsl(352, 90%, 76%)) !important;
    }
    .playlist-del:hover:not(:disabled) {
      color: var(--danger-ink, hsl(352, 90%, 76%)) !important;
    }
    .playlist-row:hover {
      background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.05);
    }
  }

  @media (max-width: 900px) {
    .room-grid {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: minmax(0, 46%) minmax(12rem, 1fr);
    }
    .side-col {
      order: -1;
    }
  }
  .room-shell :global(button:hover),
  .room-shell :global(input:hover),
  .room-shell :global(.form-control:hover) {
    scale: 1 !important;
  }
  .sp-idx-gap { margin-right: 0.4rem; }
  .sp-empty-pad { padding: 1.2rem 1.5rem; }
  .min-h-0 { min-height: 0; }
</style>
