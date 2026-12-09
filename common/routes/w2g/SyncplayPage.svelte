<script context='module'>
  export {
    syncplayEmitter as w2gEmitter,
    syncplayState as state,
    syncplayEmitter,
    syncplayState
  } from '@/modules/syncplay/session.js'
</script>

<script>
  import { onMount, afterUpdate } from 'svelte'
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
    UserPlus,
    CircleAlert,
    ClipboardPaste,
    SendHorizontal,
    Check,
    Shield,
    Lock,
    ArrowRightLeft,
    ListMusic,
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

  // Connected room controls
  let chatDraft = ''
  /** @type {'all' | 'chat' | 'log'} */
  let logFilter = 'all'
  let logEl = null
  let lastLogId = 0

  let showRoomSwitch = false
  let switchRoomDraft = ''
  let showControllerAuth = false
  let controllerPassword = ''
  let playlistInput = ''
  let showLibraryPicker = false
  let libraryQuery = ''
  let openingVideo = false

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
    const parsed = parseServerAddress(server)
    if (!parsed) {
      toast.error('Enter the server address, like syncplay.pl:8997')
      return
    }
    if (!room.trim()) {
      toast.error('Enter a room name')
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
        toast.error(plainSyncplayError(res?.error) || 'Could not connect to that server.', {
          raw: res?.error,
          duration: 12_000
        })
        return
      }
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

  async function disconnect () {
    await disconnectSyncplay()
    showRoomSwitch = false
    showControllerAuth = false
    showLibraryPicker = false
    toast.message('Disconnected from Syncplay')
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
    if (!next) return
    const res = await changeSyncplayRoom(next)
    if (!res?.ok) {
      toast.error(res?.error || 'Could not switch rooms')
      return
    }
    room = next
    rememberRoom(next)
    showRoomSwitch = false
    switchRoomDraft = ''
  }

  async function submitControllerAuth () {
    const pass = controllerPassword.trim()
    if (!pass) return
    const res = await authenticateSyncplayController(pass, $syncplayState?.room)
    if (!res?.ok) {
      toast.error(res?.error || 'Authentication failed')
      return
    }
    controllerPassword = ''
    showControllerAuth = false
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

  function applyPaste (allowShort = false) {
    const text = String(joinText || '').trim()
    if (!text) return
    const m = text.match(/shiru:\/\/syncplay\/(.+)/i)
    if (m) {
      const parsed = parseInviteQuery(m[1])
      if (parsed.host) {
        server = formatServerAddress(parsed.host, parsed.port || 8997)
        password = passwordForServer(server)
      }
      if (parsed.room) room = parsed.room
      joinText = ''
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
      toast.message('Invite fields filled in')
    }
  }

  function onInviteKey (e) {
    if (e.key === 'Enter') {
      e.preventDefault()
      applyPaste(true)
    }
  }

  function onInvitePaste () {
    setTimeout(() => applyPaste(true), 0)
  }

  $: if (joinText) applyPaste(false)
</script>

{#if embedded && !connected}
  <!-- Inside the Watch Together page under its kind cards: framed header + single-row connect form. -->
  <section class='frame embedded-connect' aria-label='Syncplay'>
    <div class='pane-head embedded-head'>
      <span class='text-nowrap'>Join a Syncplay room</span>
      {#if !SUPPORTS.isAndroid}
        <div class='input-group paste-input embedded-paste ml-auto flex-shrink-0'>
          <ClipboardPaste size='2.2rem' strokeWidth='2' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' />
          <input
            class='form-control bg-dark-very-light pl-40 rounded-1 text-truncate embedded-paste-input'
            bind:value={joinText}
            placeholder='Paste an invite'
            autocomplete='off'
            spellcheck='false'
            on:paste={onInvitePaste}
            on:keydown={onInviteKey} />
        </div>
      {/if}
    </div>
    {#if SUPPORTS.isAndroid}
      <div class='text-muted py-20 text-center'>Syncplay is available on the desktop app only.</div>
    {:else}
      <form class='connect' on:submit|preventDefault={connect}>
        <div class='connect-row'>
          <SyncplayCombobox
            id='sp-server'
            label='Server'
            bind:value={server}
            placeholder='syncplay.pl:8997'
            options={serverOptions}
            onDelete={deleteServer}
            onSelect={onServerSelect}
            onCommit={rememberServer} />
          <SyncplayCombobox
            id='sp-room'
            label='Room'
            bind:value={room}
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
              class='form-control bg-dark-very-light rounded-1 h-40 border'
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
            class='btn btn-primary d-flex align-items-center justify-content-center h-40 connect-btn'
            type='submit'
            disabled={busy || !server.trim() || !room.trim()}>
            <Plug size='1.6rem' />
            <span class='font-weight-semi-bold'>{busy ? 'Connecting…' : 'Connect'}</span>
          </button>
        </div>
      </form>
    {/if}
  </section>
{:else}
<div
  class='wt-page bg-dark d-flex flex-column h-full w-full overflow-hidden'
  role='none'
  on:dragenter={onRoomDragEnter}
  on:dragover={onRoomDragOver}
  on:dragleave={onRoomDragLeave}
  on:drop={onRoomDrop}
>
  <div class='room-shell d-flex flex-column flex-1 min-h-0' class:standalone={!bare}>
    <!-- Room header bar: centered on the exact same 112rem rail as the Watch Together title bar and workspace below. -->
    <div class='toolbar d-flex align-items-center flex-wrap flex-shrink-0' class:pt-28px={!bare && !$status.match(/offline/i)} class:pt-15={!bare && $status.match(/offline/i)}>
      {#if !bare}<h2 class='m-0 font-weight-semi-bold font-size-24 flex-shrink-0'>Watch Together</h2>{/if}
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
            class='btn btn-primary d-flex align-items-center tool-btn'
            on:click={openPlayer}
          >
            <Play size='1.5rem' /><span>Open player</span>
          </button>
          <button
            type='button'
            class='form-control bg-dark-very-light control pointer d-flex align-items-center tool-btn'
            disabled={!$syncplayState?.connected}
            on:click={() => { showRoomSwitch = !showRoomSwitch; showControllerAuth = false; switchRoomDraft = $syncplayState?.room || '' }}
          >
            <ArrowRightLeft size='1.5rem' /><span>Room</span>
          </button>
          {#if managedRoom}
            <button
              type='button'
              class='form-control bg-dark-very-light control pointer d-flex align-items-center tool-btn'
              disabled={!$syncplayState?.connected}
              on:click={() => { showControllerAuth = !showControllerAuth; showRoomSwitch = false }}
            >
              <Shield size='1.5rem' /><span>Operator</span>
            </button>
          {/if}
          <button type='button' class='form-control bg-dark-very-light control pointer d-flex align-items-center tool-btn' disabled={!$syncplayState?.connected} on:click={invite}>
            <UserPlus size='1.5rem' /><span>Copy invite</span>
          </button>
          <button type='button' class='form-control bg-dark-very-light control pointer d-flex align-items-center tool-btn' on:click={disconnect}>
            <DoorOpen size='1.5rem' /><span>Leave</span>
          </button>
        </div>
      {:else if !SUPPORTS.isAndroid}
        <div class='flex-1' />
        <div class='input-group paste-input h-40 flex-shrink-0'>
          <ClipboardPaste size='2.6rem' strokeWidth='2' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' />
          <input
            class='form-control bg-dark-very-light pl-40 rounded-1 h-40 text-truncate'
            bind:value={joinText}
            placeholder='Paste an invite'
            autocomplete='off'
            spellcheck='false'
            on:paste={onInvitePaste}
            on:keydown={onInviteKey} />
        </div>
      {/if}
    </div>

    {#if connected && (showRoomSwitch || showControllerAuth)}
      <div class='inline-bar d-flex align-items-center flex-wrap flex-shrink-0'>
        {#if showRoomSwitch}
          <form class='inline-form d-flex align-items-center' on:submit|preventDefault={submitRoomSwitch}>
            <input
              type='text'
              class='form-control bg-dark-very-light h-36 inline-input'
              placeholder='Room name'
              bind:value={switchRoomDraft}
            />
            <button type='submit' class='btn btn-primary h-36 px-15' disabled={!switchRoomDraft.trim()}>Switch room</button>
            <button type='button' class='btn btn-link text-muted h-36' on:click={() => { showRoomSwitch = false }}>Cancel</button>
          </form>
        {/if}
        {#if showControllerAuth}
          <form class='inline-form d-flex align-items-center' on:submit|preventDefault={submitControllerAuth}>
            <input
              type='password'
              class='form-control bg-dark-very-light h-36 inline-input'
              placeholder='Room operator password'
              bind:value={controllerPassword}
            />
            <button type='submit' class='btn btn-primary h-36 px-15' disabled={!controllerPassword.trim()}>Authenticate</button>
            <button type='button' class='btn btn-link text-muted h-36' on:click={() => { showControllerAuth = false }}>Cancel</button>
          </form>
        {/if}
      </div>
    {/if}

    <!-- `wt-content`, not `content`: the UI library gives `.content` a side margin. -->
    <div class='wt-content flex-1 min-h-0 overflow-hidden d-flex flex-column'>
      {#if SUPPORTS.isAndroid}
        <div class='text-muted py-40 text-center'>Watch Together is available on the desktop app only.</div>
      {:else if !connected}
        <form class='frame connect' on:submit|preventDefault={connect}>
          <div class='connect-row'>
            <SyncplayCombobox
              id='sp-server'
              label='Server'
              bind:value={server}
              placeholder='syncplay.pl:8997'
              options={serverOptions}
              onDelete={deleteServer}
              onSelect={onServerSelect}
              onCommit={rememberServer} />
            <SyncplayCombobox
              id='sp-room'
              label='Room'
              bind:value={room}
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
                class='form-control bg-dark-very-light rounded-1 h-40 border'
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
              class='btn btn-primary d-flex align-items-center justify-content-center h-40 connect-btn'
              type='submit'
              disabled={busy || !server.trim() || !room.trim()}>
              <Plug size='1.6rem' />
              <span class='font-weight-semi-bold'>{busy ? 'Connecting…' : 'Connect'}</span>
            </button>
          </div>
          <div class='hint text-muted font-size-12'>Plays pre-downloaded files directly in Shiru and syncs with friends on Shiru, mpv, VLC, or MPC.</div>
        </form>
      {:else}
        <div class='room-grid flex-1 min-h-0'>
          <!-- Left primary column: Chat & Room Activity Log -->
          <section class='frame chat-pane d-flex flex-column min-h-0' aria-label='Syncplay chat and room log'>
            <div class='pane-head justify-content-between'>
              <div class='d-flex align-items-center pane-head-left'>
                <span>Chat &amp; log</span>
              </div>
              <div class='log-filters d-flex align-items-center' role='tablist' aria-label='Filter room log'>
                <button type='button' role='tab' aria-selected={logFilter === 'all'} class='filter-btn' class:active={logFilter === 'all'} on:click={() => setLogFilter('all')}>All</button>
                <button type='button' role='tab' aria-selected={logFilter === 'chat'} class='filter-btn' class:active={logFilter === 'chat'} on:click={() => setLogFilter('chat')}>Chat</button>
                <button type='button' role='tab' aria-selected={logFilter === 'log'} class='filter-btn' class:active={logFilter === 'log'} on:click={() => setLogFilter('log')}>Log</button>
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
                class='form-control bg-dark-very-light chat-input flex-1 mw-0'
                bind:value={chatDraft}
                maxlength={maxChatLen}
                disabled={!$syncplayState?.connected || !chatEnabled}
                placeholder={chatEnabled ? 'Send a chat message…' : 'Chat is disabled on this server'}
                autocomplete='off'
                on:keydown={onChatKey}
              />
              <button
                type='button'
                class='btn btn-primary send-btn d-inline-flex align-items-center justify-content-center'
                title='Send'
                aria-label='Send'
                disabled={!$syncplayState?.connected || !chatEnabled || !chatDraft.trim()}
                on:click={submitChat}
              >
                <SendHorizontal size='1.6rem' />
              </button>
            </div>
          </section>

          <!-- Right column: Playback first, then People in room, then Shared playlist. -->
          <aside class='side-col d-flex flex-column min-h-0 overflow-y-auto'>
            <!-- 1. Episode / Shiru Player Focal Card -->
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
                      class='btn btn-primary match-btn'
                      disabled={openingVideo}
                      on:click={() => handleOpenCandidate(suggestedTarget.candidate)}
                    >
                      <Play size='1.35rem' /><span>Open match</span>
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
                    <button type='button' class='btn btn-primary episode-primary-btn flex-1' on:click={openPlayer}>
                      <Play size='1.5rem' /><span>Open player</span>
                    </button>
                    <button
                      type='button'
                      class='form-control control pointer episode-sec-btn'
                      class:ready-active={isReady}
                      class:bg-dark-very-light={!isReady}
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
                      class='form-control bg-dark-very-light control pointer episode-sec-btn'
                      class:active-toggle={showLibraryPicker}
                      on:click={() => { showLibraryPicker = !showLibraryPicker }}
                    >
                      <Library size='1.5rem' /><span>Library</span>
                    </button>
                  </div>
                {:else}
                  <p class='episode-empty-copy text-muted'>Open or drop a video file here to play directly in Shiru and sync with this room.</p>
                  <div class='episode-actions'>
                    <button
                      type='button'
                      class='btn btn-primary episode-primary-btn flex-1'
                      disabled={openingVideo}
                      on:click={handleBrowseVideo}
                    >
                      <FolderOpen size='1.5rem' /><span>{openingVideo ? 'Opening…' : 'Open video file'}</span>
                    </button>
                    <button
                      type='button'
                      class='form-control bg-dark-very-light control pointer episode-sec-btn'
                      class:active-toggle={showLibraryPicker}
                      on:click={() => { showLibraryPicker = !showLibraryPicker }}
                    >
                      <Library size='1.5rem' /><span>Library</span>
                    </button>
                  </div>
                  <button
                    type='button'
                    class='form-control control pointer episode-sec-btn w-full'
                    class:ready-active={isReady}
                    class:bg-dark-very-light={!isReady}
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
                        type='text'
                        class='form-control bg-dark-very-light picker-search-input'
                        placeholder='Filter downloaded episodes…'
                        bind:value={libraryQuery}
                        autocomplete='off'
                      />
                      <button type='button' class='picker-close-btn' aria-label='Close library picker' on:click={() => { showLibraryPicker = false }}>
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
                  <div class='error-line d-flex align-items-center font-size-13 rounded-1'>
                    <CircleAlert class='flex-shrink-0' size='1.6rem' />
                    <span>{plainSyncplayError($syncplayState.lastError)}</span>
                  </div>
                  <ErrorDetails raw={$syncplayState.lastError} line={plainSyncplayError($syncplayState.lastError)} />
                {/if}
              </div>
            </section>

            <!-- 2. People in room (natural compact height, no empty void) -->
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
                          <span class='font-weight-semi-bold text-white text-truncate'>{user.name}</span>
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
                  <div class='text-muted font-size-13 px-15 py-12'>Waiting for the room list…</div>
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
                <ListMusic size='1.4rem' />
                <span>{isDraggingPlaylist ? 'Drop videos to queue' : 'Shared playlist'}</span>
                <span class='head-count'>{playlist.length}</span>
              </div>
              <div class='playlist-body'>
                {#if playlist.length}
                  <div class='playlist-items overflow-y-auto'>
                    {#each playlist as item, idx (`${idx}:${item}`)}
                      <div class='playlist-row d-flex align-items-center' class:active={idx === playlistIndex}>
                        <button type='button' class='playlist-select flex-1 mw-0 text-truncate' disabled={!$syncplayState?.connected || !playlistsEnabled || openingVideo} on:click={() => selectPlaylistItem(idx)} title={item} data-tip-overflow>
                          <span class='text-muted mr-5 tabular-clock'>{idx + 1}.</span>{item}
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
                    class='form-control bg-dark-very-light h-32 flex-1 mw-0 font-size-12'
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
  /* Centered 112rem workspace rail matching WatchTogetherLobby toolbar & landing proportions. */
  .room-shell {
    width: 100%;
    max-width: 112rem;
    margin: 0 auto;
    padding: 0 2rem 5.2rem;
    gap: 1.4rem;
  }
  .toolbar {
    gap: 1rem 1.4rem;
    padding: 0.4rem 0 0;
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
    font-size: 1.9rem;
    line-height: 1.2;
    color: #fff;
  }
  .room-submeta {
    gap: 0.9rem;
    line-height: 1.3;
  }
  .meta-inline {
    gap: 0.35rem;
  }
  .playback-meta {
    gap: 0.55rem;
    font-size: 1.25rem;
    font-weight: 500;
    color: var(--dm-muted-text-color, hsla(0, 0%, 100%, 0.68));
  }
  .playback-meta.is-playing {
    color: #bbf7d0;
  }
  .state-dot {
    width: 0.65rem;
    height: 0.65rem;
    border-radius: 50%;
    background: hsla(0, 0%, 100%, 0.32);
    flex-shrink: 0;
  }
  .playback-meta.is-playing .state-dot {
    background: #4ade80;
  }
  .tabular-clock {
    font-variant-numeric: tabular-nums;
  }
  .room-actions {
    gap: 0.7rem;
  }
  .tool-btn {
    gap: 0.55rem;
    width: auto;
    height: 3.4rem;
    flex-shrink: 0;
    padding: 0 1.2rem;
  }
  .ready-active {
    background: rgba(74, 222, 128, 0.22);
    background: color-mix(in srgb, #4ade80 20%, var(--dark-color-very-light, #26282e));
    color: #bbf7d0;
    border-color: rgba(74, 222, 128, 0.42);
    border-color: color-mix(in srgb, #4ade80 42%, transparent);
  }
  .inline-bar {
    gap: 1rem;
  }
  .inline-form {
    gap: 0.6rem;
  }
  .inline-input {
    width: 24rem;
  }
  .h-36 { height: 3.6rem; }
  .h-32 { height: 3.2rem; }

  .frame {
    background: var(--dark-color, #17191c);
    border: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    border-radius: 0.4rem;
  }
  .connect {
    padding: 1.4rem 1.6rem 1.2rem;
  }
  .embedded-connect {
    overflow: visible;
  }
  .embedded-head {
    align-items: center;
    min-height: 4.6rem;
    padding-top: 0.6rem;
    padding-bottom: 0.6rem;
  }
  .embedded-paste {
    width: min(26rem, 40%);
    height: 3.2rem;
  }
  .embedded-paste-input {
    height: 3.2rem;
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
    align-items: end;
  }
  @media (max-width: 1100px) {
    .connect-row {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
    .connect-btn {
      grid-column: 1 / -1;
    }
  }
  :global(:root.tv) .connect-row {
    grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) auto;
  }
  :global(:root.tv) .connect-btn {
    grid-column: auto;
  }
  .field-label {
    display: block;
    font-size: 1.2rem;
    font-weight: 600;
    color: var(--dm-muted-text-color);
    margin-bottom: 0.4rem;
  }
  .connect-btn {
    gap: 0.6rem;
    padding: 0 2rem;
  }
  .hint {
    margin-top: 1rem;
  }

  /* Connected 2-column workspace: chat/log on left, Episode -> In room -> Playlist on right. */
  .room-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.55fr) minmax(32rem, 37rem);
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
    background: hsla(0, 0%, 100%, 0.03);
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    flex-shrink: 0;
  }
  .pane-head-left {
    gap: 0.6rem;
  }
  .head-count {
    font-size: 1.15rem;
    opacity: 0.65;
    font-variant-numeric: tabular-nums;
  }
  .log-filters {
    gap: 0.3rem;
  }
  .filter-btn {
    border: 0;
    background: transparent;
    color: var(--dm-muted-text-color, hsla(0, 0%, 100%, 0.6));
    font-size: 1.15rem;
    font-weight: 600;
    padding: 0.3rem 0.75rem;
    border-radius: 0.4rem;
    cursor: pointer;
  }
  .filter-btn:hover {
    color: #fff;
    background: hsla(0, 0%, 100%, 0.06);
  }
  .filter-btn.active {
    color: #fff;
    background: hsla(0, 0%, 100%, 0.12);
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
    font-size: 1.1rem;
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
    opacity: 0.6;
  }
  .log-user {
    color: #93c5fd;
    flex-shrink: 0;
  }
  .log-row.own-chat .log-user {
    color: #4ade80;
  }
  .log-text {
    color: rgba(255, 255, 255, 0.92);
    white-space: pre-wrap;
  }
  .log-sys-text {
    color: var(--dm-muted-text-color, hsla(0, 0%, 100%, 0.64));
    font-size: 1.25rem;
  }
  .log-sync .log-sys-text { color: rgba(255, 255, 255, 0.84); }
  .log-ready .log-sys-text { color: #86efac; }
  .log-unready .log-sys-text { color: #fca5a5; }
  .log-error .log-sys-text { color: #fca5a5; }
  .log-motd .log-sys-text { color: #fde68a; }

  .chat-bar {
    gap: 0.8rem;
    padding: 1rem 1.2rem;
    border-top: 0.1rem solid hsla(0, 0%, 100%, 0.08);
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
  }

  /* Episode focal card */
  .frame.drop-active {
    border-color: var(--primary-color, #2563eb);
    border-color: color-mix(in srgb, var(--primary-color, #2563eb) 72%, #fff 14%);
    border-style: dashed;
    background: var(--dark-color-light, #1e2024);
    background: color-mix(in srgb, var(--primary-color, #2563eb) 7%, var(--dark-color-light, #1e2024));
  }
  .episode-body {
    padding: 1.3rem 1.4rem 1.4rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .match-banner {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.9rem 1rem;
    border-radius: 0.4rem;
    background: rgba(37, 99, 235, 0.16);
    background: color-mix(in srgb, var(--primary-color, #2563eb) 14%, transparent);
    border: 0.1rem solid rgba(37, 99, 235, 0.36);
    border: 0.1rem solid color-mix(in srgb, var(--primary-color, #2563eb) 34%, transparent);
  }
  .match-copy {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .match-label {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 1.15rem;
    font-weight: 600;
    color: #93c5fd;
  }
  .match-name {
    font-size: 1.25rem;
    color: #fff;
  }
  .match-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    height: 3.2rem;
    padding: 0 1.1rem;
    font-size: 1.25rem;
    font-weight: 600;
    flex-shrink: 0;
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
    color: #fff;
  }
  .episode-filename {
    font-size: 1.28rem;
    color: rgba(255, 255, 255, 0.86);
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
    font-weight: 600;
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
  }
  .active-toggle {
    border-color: hsla(0, 0%, 100%, 0.24) !important;
    background: var(--gray-color-light, #3a3d44) !important;
  }

  /* Inline Library picker */
  .library-picker {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    padding-top: 0.9rem;
    border-top: 0.1rem solid hsla(0, 0%, 100%, 0.08);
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
    color: hsla(0, 0%, 100%, 0.45);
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
    width: 3rem;
    height: 3rem;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: hsla(0, 0%, 100%, 0.65);
    cursor: pointer;
    flex-shrink: 0;
  }
  .picker-close-btn:hover {
    background: hsla(0, 0%, 100%, 0.08);
    color: #fff;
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
    border-radius: 0.4rem;
    background: transparent;
    color: #fff;
    cursor: pointer;
    flex: 1;
    min-width: 0;
  }
  .picker-row:hover {
    background: hsla(0, 0%, 100%, 0.07);
  }
  .picker-add-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.8rem;
    height: 2.8rem;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: hsla(0, 0%, 100%, 0.6);
    cursor: pointer;
    flex-shrink: 0;
  }
  .picker-add-btn:hover {
    background: hsla(0, 0%, 100%, 0.09);
    color: #fff;
  }
  .picker-row-title {
    font-size: 1.25rem;
    font-weight: 500;
  }
  .picker-row-sub {
    font-size: 1.1rem;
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
    padding: 0.85rem 1.4rem;
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.05);
  }
  .person:last-child {
    border-bottom: 0;
  }
  .person-head {
    gap: 0.6rem;
    font-size: 1.35rem;
  }
  .person-file {
    margin-top: 0.15rem;
  }
  .avatar {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 3.1rem;
    height: 3.1rem;
    border-radius: 50%;
    font-weight: 700;
    font-size: 1.3rem;
    background: hsla(0, 0%, 100%, 0.08);
    border: 0.1rem solid hsla(0, 0%, 100%, 0.12);
  }
  .meta-quiet {
    font-size: 1.15rem;
    color: var(--dm-muted-text-color, hsla(0, 0%, 100%, 0.52));
  }
  .status-inline {
    font-size: 1.15rem;
    font-weight: 600;
  }
  .status-green { color: #86efac; }
  .status-red { color: #fca5a5; }
  .status-blue { color: #93c5fd; }
  .status-amber { color: #fde68a; }
  .status-flag {
    display: inline-block;
    padding: 0.2rem 0.55rem;
    border-radius: 0.4rem;
    font-size: 1.1rem;
    font-weight: 600;
    line-height: 1.2;
    background: rgba(251, 191, 36, 0.18);
    background: color-mix(in srgb, #fbbf24 18%, transparent);
    color: #fde68a;
  }
  .peer-open-btn {
    height: 2.6rem;
    padding: 0 0.85rem;
    border: 0.1rem solid hsla(0, 0%, 100%, 0.14);
    border-radius: 0.4rem;
    background: var(--dark-color-very-light, #26282e);
    color: #fff;
    font-size: 1.15rem;
    font-weight: 600;
    cursor: pointer;
  }
  .peer-open-btn:hover {
    background: hsla(0, 0%, 100%, 0.12);
  }

  .error-line {
    gap: 0.8rem;
    padding: 0.8rem 1rem;
    background: rgba(248, 113, 113, 0.15);
    background: color-mix(in srgb, #f87171 15%, transparent);
    color: #fca5a5;
    color: color-mix(in srgb, #f87171 55%, #ffffff);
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
    border-radius: 0.4rem;
    padding: 0.25rem 0.45rem;
  }
  .playlist-row.active {
    background: hsla(0, 0%, 100%, 0.08);
  }
  .playlist-select {
    border: 0;
    background: transparent;
    color: #fff;
    text-align: left;
    font-size: 1.25rem;
    padding: 0.2rem 0.3rem;
    cursor: pointer;
  }
  .playlist-del {
    width: 2.4rem;
    height: 2.4rem;
    padding: 0;
  }
  .playlist-add {
    gap: 0.5rem;
  }
  .playlist-add-btn {
    width: 3.2rem;
    padding: 0;
    flex-shrink: 0;
  }

  @media (max-width: 900px) {
    .room-grid {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: minmax(0, 46%) minmax(18rem, 1fr);
    }
    .side-col {
      order: -1;
    }
  }
  .wt-content :global(button:hover),
  .wt-content :global(input:hover),
  .wt-content :global(.form-control:hover),
  .toolbar :global(button:hover),
  .toolbar :global(input:hover) {
    scale: 1 !important;
  }
  .mr-5 { margin-right: 0.4rem; }
  .px-15 { padding-left: 1.5rem; padding-right: 1.5rem; }
  .py-12 { padding-top: 1.2rem; padding-bottom: 1.2rem; }
  .min-h-0 { min-height: 0; }
</style>
