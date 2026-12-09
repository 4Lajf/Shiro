<script>
  import { onMount, onDestroy, afterUpdate } from 'svelte'
  import { page } from '@/modules/navigation.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { libraryDiskMap } from '@/modules/library/diskMap.js'
  import { completedTorrents, seedingTorrents } from '@/modules/torrent.js'
  import { mediaCache } from '@/modules/cache.js'
  import { files as playerFiles } from '@/components/MediaHandler.svelte'
  import {
    syncplayState,
    syncplayClock,
    syncplayOsdEmitter,
    buildInviteLink,
    sendSyncplayChat,
    setSyncplayReady,
    changeSyncplayRoom,
    authenticateSyncplayController,
    disconnectSyncplay,
    setSyncplayPlaylist,
    setSyncplayPlaylistIndex,
    pickLocalVideoInShiru,
    playEpisodeInShiru
  } from '@/modules/syncplay/session.js'
  import {
    collectLocalEpisodes,
    findBestLocalMatch,
    isSameEpisodeFile,
    evaluatePeerMismatch
  } from '@/modules/syncplay/episodeMatch.js'
  import {
    Check,
    CheckCircle2,
    XCircle,
    SendHorizontal,
    X,
    UserPlus,
    ArrowRightLeft,
    Shield,
    DoorOpen,
    Lock,
    Play,
    ListMusic,
    ChevronDown,
    ChevronRight,
    FolderOpen,
    Library,
    Plus,
    Trash2,
    Search,
    MessageSquare,
    AlertCircle
  } from 'lucide-svelte'
  import { toast } from 'svelte-sonner'
  import { SUPPORTS } from '@/modules/support.js'
  import { drawerSlide, popoverPop } from '@/modules/motion.js'
  import { keepsArrowKey } from '@/modules/lib/dpadChoice.js'

  /** `'osd'` renders compact video-stage notifications; `'panel'` renders the docked right-hand room panel. */
  export let mode = 'panel'
  export let open = false
  export let miniplayer = false
  export let isFullscreen = false
  export let unreadCount = 0

  /** @type {Array<{ id: number, key: string, kind: string, username?: string, text: string }>} */
  let osdQueue = []
  /** @type {Map<string, any>} */
  const osdTimers = new Map()

  let chatDraft = ''
  /** @type {'all' | 'chat' | 'log'} */
  let logFilter = 'all'
  let logEl = null
  let lastLogId = 0
  let openingMatch = false
  let playlistExpanded = false
  let playlistInput = ''
  let showRoomSwitch = false
  let switchRoomDraft = ''
  let showControllerAuth = false
  let controllerPassword = ''
  let showLibraryPicker = false
  let libraryQuery = ''
  let playlistDragDepth = 0

  $: connected = !!$syncplayState?.connected
  $: inRoom = connected || !!$syncplayState?.reconnecting
  $: isReady = $syncplayState?.isReady === true
  $: chatEnabled = $syncplayState?.serverFeatures?.chat !== false
  $: playlistsEnabled = $syncplayState?.serverFeatures?.sharedPlaylists !== false
  $: maxChatLen = Number($syncplayState?.serverFeatures?.maxChatMessageLength) || 150
  $: managedRoom = String($syncplayState?.room || '').startsWith('+')
  $: ownFile = $syncplayState?.file?.name || ''
  $: ownDuration = Number($syncplayState?.file?.duration) || 0
  $: ownSize = Number($syncplayState?.file?.size) || 0
  $: activeLocalPath = Array.isArray($playerFiles) ? ($playerFiles.find((f) => f?.localFile)?.path || '') : ''
  $: playlist = $syncplayState?.playlist || []
  $: playlistIndex = $syncplayState?.playlistIndex ?? null
  $: activePlaylistFile = playlistIndex != null && playlist[playlistIndex] ? playlist[playlistIndex] : ''
  $: allLogs = $syncplayState?.logs || []
  $: filteredLogs = logFilter === 'all'
    ? allLogs
    : logFilter === 'chat'
      ? allLogs.filter((entry) => entry.kind === 'chat')
      : allLogs.filter((entry) => entry.kind !== 'chat')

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

  $: readyCount = users.filter((u) => u.isReady === true).length
  $: allUsersReady = users.length > 0 && readyCount === users.length

  $: allLocalCandidates = (mode === 'panel' && inRoom)
    ? collectLocalEpisodes({
        diskMap: $libraryDiskMap,
        completedTorrents: $completedTorrents,
        seedingTorrents: $seedingTorrents,
        mediaCache: $mediaCache
      })
    : []
  $: localCandidates = allLocalCandidates.filter((c) => c.name !== ownFile && (!activeLocalPath || c.path !== activeLocalPath))
  $: filteredLibrary = (() => {
    const q = libraryQuery.trim().toLowerCase()
    const list = q
      ? allLocalCandidates.filter((item) => item.name.toLowerCase().includes(q) || (item.title && item.title.toLowerCase().includes(q)))
      : allLocalCandidates
    return list.slice(0, 30)
  })()

  $: drawerMatch = (() => {
    if (mode !== 'panel') return null
    for (const u of users) {
      if (u.name === $syncplayState?.username || !u.file || isSameEpisodeFile(u.file, ownFile)) continue
      const hit = findBestLocalMatch(u.file, localCandidates, u.size)
      if (hit) return { ...hit, label: `${u.name} is watching` }
    }
    if (activePlaylistFile && !isSameEpisodeFile(activePlaylistFile, ownFile)) {
      const hit = findBestLocalMatch(activePlaylistFile, localCandidates)
      if (hit) return { ...hit, label: 'Room playlist' }
    }
    return null
  })()

  $: if (open || $page === page.WATCH_TOGETHER) unreadCount = 0
  $: if (!open) lastLogId = 0
  $: if (!inRoom && open) open = false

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
    return findBestLocalMatch(user.file, localCandidates, user.size)?.candidate || null
  }

  function formatSize (bytes) {
    const n = Number(bytes) || 0
    if (n <= 0) return ''
    if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
    if (n >= 1024 * 1024) return `${Math.round(n / (1024 * 1024))} MB`
    if (n >= 1024) return `${Math.round(n / 1024)} KB`
    return `${n} B`
  }

  function formatDuration (sec) {
    const total = Math.max(0, Math.floor(Number(sec) || 0))
    if (!total) return ''
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    const s = total % 60
    return h > 0
      ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
      : `${m}:${String(s).padStart(2, '0')}`
  }

  function formatLogTime (ts) {
    const d = new Date(ts || Date.now())
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }

  function formatServerHost (host, port) {
    if (!host) return ''
    return Number(port) && Number(port) !== 8997 ? `${host}:${port}` : host
  }

  /** Coalesce key so rapid status toggles or seeks from one peer replace in place instead of stacking. */
  function osdGroupKey (entry) {
    const kind = entry.kind || 'system'
    if (kind === 'ready' || kind === 'unready') {
      const user = entry.username || String(entry.text || '').split(' ')[0] || 'room'
      return `readiness:${user}`
    }
    if (kind === 'sync') {
      const user = entry.username || String(entry.text || '').split(' ')[0] || 'room'
      return `sync:${user}`
    }
    return `id:${entry.id}`
  }

  function pushOsd (entry) {
    if (!entry || mode !== 'osd') return
    if (!open && $page === page.PLAYER && entry.kind === 'chat' && entry.username !== $syncplayState?.username) {
      unreadCount += 1
    }
    if (miniplayer) return
    // When the docked side panel is already open, avoid spamming duplicate notifications over the video.
    if (open && entry.kind !== 'error') return

    const key = osdGroupKey(entry)
    const item = { id: entry.id, key, kind: entry.kind, username: entry.username, text: entry.text }
    const existingIdx = osdQueue.findIndex((x) => x.key === key)
    let next
    if (existingIdx >= 0) {
      next = [...osdQueue]
      next[existingIdx] = item
    } else {
      next = [...osdQueue, item]
      while (next.length > 3) {
        const evicted = next.shift()
        if (evicted) {
          clearTimeout(osdTimers.get(evicted.key))
          osdTimers.delete(evicted.key)
        }
      }
    }
    osdQueue = next
    clearTimeout(osdTimers.get(key))
    const ttl = entry.kind === 'chat' ? 4500 : 3200
    const timer = setTimeout(() => {
      osdQueue = osdQueue.filter((x) => x.key !== key)
      osdTimers.delete(key)
    }, ttl)
    osdTimers.set(key, timer)
  }

  function handleOsdEvent (e) {
    pushOsd(e?.detail)
  }

  onMount(() => {
    if (mode === 'osd') {
      syncplayOsdEmitter.addEventListener('osd', handleOsdEvent)
    }
  })

  onDestroy(() => {
    if (mode === 'osd') {
      syncplayOsdEmitter.removeEventListener('osd', handleOsdEvent)
    }
    for (const timer of osdTimers.values()) clearTimeout(timer)
    osdTimers.clear()
  })

  afterUpdate(() => {
    if (mode !== 'panel') return
    const newest = filteredLogs[filteredLogs.length - 1]?.id || 0
    if (open && logEl && newest !== lastLogId) {
      lastLogId = newest
      logEl.scrollTop = logEl.scrollHeight
    }
  })

  async function submitChat () {
    const text = chatDraft.trim()
    if (!text || !connected) return
    const res = await sendSyncplayChat(text)
    if (!res?.ok) {
      toast.error(res?.error || 'Could not send message')
      return
    }
    chatDraft = ''
  }

  function onWindowKey (e) {
    if (mode === 'panel' && open && !miniplayer && e.key === 'Escape') {
      if (showRoomSwitch) { showRoomSwitch = false; return }
      if (showControllerAuth) { showControllerAuth = false; return }
      if (showLibraryPicker) { showLibraryPicker = false; return }
      e.preventDefault()
      open = false
    }
  }

  // Arrow keys go on to the app's remote handler, so a TV remote can leave the chat field and move between the panel's
  // buttons; only a caret move inside typed text keeps them, and on Android never, as everywhere else in the app (look of 3 Dec).
  const ARROW_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
  function stopUnlessArrow (e) {
    if (ARROW_KEYS.includes(e.key) && (SUPPORTS.isAndroid || !keepsArrowKey(e.target, e.key))) return
    e.stopPropagation()
  }

  function onDrawerKey (e) {
    stopUnlessArrow(e)
    if (e.key === 'Escape') {
      e.preventDefault()
      if (showRoomSwitch) { showRoomSwitch = false; return }
      if (showControllerAuth) { showControllerAuth = false; return }
      if (showLibraryPicker) { showLibraryPicker = false; return }
      open = false
    }
  }

  function onChatKey (e) {
    stopUnlessArrow(e)
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submitChat()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      open = false
    }
  }

  async function toggleReady () {
    if (!connected) return
    const res = await setSyncplayReady(!isReady)
    if (!res?.ok) toast.error(res?.error || 'Could not update readiness')
  }

  async function handleBrowseVideo () {
    if (openingMatch) return
    openingMatch = true
    try {
      const res = await pickLocalVideoInShiru({ navigate: false })
      if (!res?.ok && !res?.cancelled) {
        toast.error(res?.error || 'Could not open that video file')
      }
    } finally {
      openingMatch = false
    }
  }

  async function openCandidate (candidate) {
    if (!candidate || openingMatch) return
    openingMatch = true
    try {
      const res = await playEpisodeInShiru(candidate, { navigate: false })
      if (!res?.ok) toast.error(res?.error || 'Could not open episode')
      else showLibraryPicker = false
    } finally {
      openingMatch = false
    }
  }

  async function selectDrawerPlaylistItem (index) {
    if (!connected || openingMatch) return
    const itemName = playlist[index]
    const res = await setSyncplayPlaylistIndex(index)
    if (!res?.ok) {
      toast.error(res?.error || 'Could not select playlist item')
      return
    }
    if (!itemName || isSameEpisodeFile(itemName, ownFile)) return
    const hit = findBestLocalMatch(itemName, localCandidates)
    if (!hit?.candidate) {
      toast.message(`Selected "${itemName}"`, { description: 'Not found in your Library. Drop or choose the file from disk.' })
      return
    }
    await openCandidate(hit.candidate)
  }

  async function addPlaylistItem () {
    const name = (playlistInput.trim() || ownFile).trim()
    if (!name || !connected) return
    const res = await setSyncplayPlaylist([...playlist, name])
    if (!res?.ok) {
      toast.error(res?.error || 'Could not update playlist')
      return
    }
    playlistInput = ''
  }

  async function removePlaylistItem (idx) {
    if (!connected) return
    const res = await setSyncplayPlaylist(playlist.filter((_, i) => i !== idx))
    if (!res?.ok) toast.error(res?.error || 'Could not update playlist')
  }

  const DROP_VIDEO_RX = /\.(mkv|mp4|webm|avi|mov|m4v|ts|m2ts|wmv|flv)$/i
  function onPlaylistDragEnter (e) {
    if (!connected || !playlistsEnabled || !Array.from(e?.dataTransfer?.types || []).includes('Files')) return
    e.preventDefault()
    playlistDragDepth += 1
  }
  function onPlaylistDragOver (e) {
    if (!connected || !playlistsEnabled || !Array.from(e?.dataTransfer?.types || []).includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  }
  function onPlaylistDragLeave (e) {
    if (!Array.from(e?.dataTransfer?.types || []).includes('Files')) return
    playlistDragDepth = Math.max(0, playlistDragDepth - 1)
  }
  async function onPlaylistDrop (e) {
    playlistDragDepth = 0
    if (!connected || !playlistsEnabled) return
    e.preventDefault()
    e.stopPropagation()
    const files = Array.from(e.dataTransfer?.files || [])
    const videos = files.filter((f) => DROP_VIDEO_RX.test(f?.name || ''))
    if (!videos.length) return
    const names = videos.map((f) => f.name).filter(Boolean)
    const res = await setSyncplayPlaylist([...playlist, ...names])
    if (!res?.ok) toast.error(res?.error || 'Could not update playlist')
    else toast.success(names.length === 1 ? `Queued "${names[0]}"` : `Queued ${names.length} files`)
  }

  function copyInvite () {
    if (!$syncplayState?.connected) return
    copyToClipboard(buildInviteLink({
      host: $syncplayState.host,
      port: $syncplayState.port,
      room: $syncplayState.room
    }), 'Syncplay invite')
  }

  async function submitRoomSwitch () {
    const next = switchRoomDraft.trim()
    if (!next) return
    const res = await changeSyncplayRoom(next)
    if (!res?.ok) {
      toast.error(res?.error || 'Could not switch rooms')
      return
    }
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

  async function leaveRoom () {
    await disconnectSyncplay()
    open = false
    toast.message('Disconnected from Syncplay')
    if (!Array.isArray($playerFiles) || $playerFiles.length === 0) {
      page.navigateTo(page.WATCH_TOGETHER)
    }
  }
</script>

<svelte:window on:keydown={onWindowKey} />

{#if inRoom && !miniplayer}
  {#if mode === 'osd'}
    {#if osdQueue.length}
      <div class='sp-osd' class:sp-osd-fullscreen={isFullscreen} aria-live='polite' aria-atomic='false'>
        {#each osdQueue as item (item.key)}
          <div class='sp-osd-pill sp-osd-{item.kind}' out:popoverPop={{ duration: 130, y: -4, out: true }}>
            {#if item.kind === 'ready'}
              <CheckCircle2 size='1.45rem' class='sp-osd-ico' />
            {:else if item.kind === 'unready'}
              <XCircle size='1.45rem' class='sp-osd-ico' />
            {:else if item.kind === 'error'}
              <AlertCircle size='1.45rem' class='sp-osd-ico' />
            {:else if item.kind === 'chat'}
              <MessageSquare size='1.35rem' class='sp-osd-ico' />
            {/if}
            {#if item.kind === 'chat'}
              <span class='sp-osd-user'>{item.username}</span>
              <span class='sp-osd-text'>{item.text}</span>
            {:else}
              <span class='sp-osd-text'>{item.text}</span>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  {:else if open}
    <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
    <aside
      class='sp-panel wt-side-panel'
      class:is-fullscreen={isFullscreen}
      aria-label='Syncplay room'
      in:drawerSlide={{ side: SUPPORTS.isPhone ? 'bottom' : 'right', duration: 240 }}
      out:drawerSlide={{ side: SUPPORTS.isPhone ? 'bottom' : 'right', duration: 180, out: true }}
      on:click|stopPropagation
      on:dblclick|stopPropagation
      on:wheel|stopPropagation
      on:keydown={onDrawerKey}
    >
      <!-- Header -->
      <header class='sp-head'>
        <div class='sp-head-info'>
          <div class='sp-room-row'>
            <span class='sp-live-dot' class:reconnecting={!connected} aria-hidden='true'></span>
            <span class='sp-room-name text-truncate' title={$syncplayState.room}>{$syncplayState.room}</span>
            {#if !$syncplayState.reconnecting}
              <span class='sp-clock-chip tabular' class:playing={!$syncplayClock.paused}>
                {$syncplayClock.paused ? 'Paused' : 'Playing'} · {formatDuration($syncplayClock.position) || '0:00'}
              </span>
            {/if}
          </div>
          <div class='sp-meta-row'>
            {#if !connected}
              <span class='sp-reconnecting-text'>Reconnecting…</span>
            {:else}
              <span class='text-truncate'>{formatServerHost($syncplayState.host, $syncplayState.port)}</span>
              {#if $syncplayState.tls}
                <span class='sp-lock' title='Encrypted connection'><Lock size='1.1rem' /></span>
              {/if}
              {#if Number($syncplayState.rttMs) > 0}
                <span class='tabular'>· {$syncplayState.rttMs} ms</span>
              {/if}
            {/if}
          </div>
        </div>
        <div class='sp-head-actions'>
          <button type='button' class='sp-icon-btn' title='Copy invite link' aria-label='Copy invite link' disabled={!connected} on:click={copyInvite}>
            <UserPlus size='1.5rem' />
          </button>
          <button
            type='button'
            class='sp-icon-btn'
            class:active={showRoomSwitch}
            title='Switch room'
            aria-label='Switch room'
            disabled={!connected}
            on:click={() => { showRoomSwitch = !showRoomSwitch; showControllerAuth = false; switchRoomDraft = $syncplayState?.room || '' }}
          >
            <ArrowRightLeft size='1.45rem' />
          </button>
          {#if managedRoom}
            <button
              type='button'
              class='sp-icon-btn'
              class:active={showControllerAuth}
              title='Room operator'
              aria-label='Room operator'
              disabled={!connected}
              on:click={() => { showControllerAuth = !showControllerAuth; showRoomSwitch = false }}
            >
              <Shield size='1.45rem' />
            </button>
          {/if}
          <button type='button' class='sp-icon-btn sp-icon-danger' title='Leave Syncplay room' aria-label='Leave Syncplay room' on:click={leaveRoom}>
            <DoorOpen size='1.5rem' />
          </button>
          <button type='button' class='sp-icon-btn' title='Close panel' aria-label='Close panel' on:click={() => { open = false }}>
            <X size='1.6rem' />
          </button>
        </div>
      </header>

      {#if showRoomSwitch}
        <form class='sp-inline-form' on:submit|preventDefault={submitRoomSwitch}>
          <input type='text' class='form-control bg-dark-very-light sp-inline-input' placeholder='Room name' bind:value={switchRoomDraft} />
          <button type='submit' class='btn btn-primary sp-inline-btn' disabled={!switchRoomDraft.trim()}>Switch</button>
        </form>
      {:else if showControllerAuth}
        <form class='sp-inline-form' on:submit|preventDefault={submitControllerAuth}>
          <input type='password' class='form-control bg-dark-very-light sp-inline-input' placeholder='Operator password' bind:value={controllerPassword} />
          <button type='submit' class='btn btn-primary sp-inline-btn' disabled={!controllerPassword.trim()}>Auth</button>
        </form>
      {/if}

      {#if drawerMatch}
        <div class='sp-match-banner'>
          <div class='sp-match-copy'>
            <div class='sp-match-label'>{drawerMatch.label}</div>
            <div class='sp-match-name text-truncate' title={drawerMatch.candidate.name}>{drawerMatch.candidate.name}</div>
          </div>
          <button type='button' class='btn btn-primary sp-match-btn' disabled={openingMatch} on:click={(e) => { e.currentTarget?.blur?.(); openCandidate(drawerMatch.candidate) }}>
            <Play size='1.25rem' /><span>Open</span>
          </button>
        </div>
      {/if}

      <!-- Room Members (Full Syncplay parity: ready/not-ready icon, filename, size, length, mismatch) -->
      <section class='sp-section' aria-label='In room'>
        <div class='sp-section-head'>
          <span>In room <span class='sp-count'>{users.length}</span></span>
          {#if users.length > 0}
            <span
              class='sp-ready-summary tabular'
              class:all-ready={allUsersReady}
              class:none-ready={readyCount === 0}
              class:some-ready={readyCount > 0 && !allUsersReady}
            >
              {allUsersReady ? (users.length === 1 ? 'Ready' : `All ${users.length} ready`) : `${readyCount}/${users.length} ready`}
            </span>
          {/if}
        </div>
        <div class='sp-members'>
          {#each users as user (user.name)}
            {@const mm = mismatchInfo(user)}
            {@const peerMatch = peerMatchFor(user)}
            {@const sizeLabel = formatSize(user.size)}
            {@const durLabel = formatDuration(user.duration)}
            <div class='sp-member-card' class:is-ready={user.isReady === true} class:not-ready={user.isReady === false}>
              <div class='sp-member-top'>
                <span class='sp-status-icon' title={user.isReady === true ? 'Ready' : (user.isReady === false ? 'Not ready' : 'Status unknown')}>
                  {#if user.isReady === true}
                    <CheckCircle2 size='1.5rem' />
                  {:else if user.isReady === false}
                    <XCircle size='1.5rem' />
                  {:else}
                    <span class='sp-unknown-dot'></span>
                  {/if}
                </span>
                <span class='sp-member-name text-truncate' class:is-self={user.name === $syncplayState?.username}>{user.name}</span>
                {#if user.name === $syncplayState?.username}
                  <span class='sp-tag sp-tag-muted'>You</span>
                {/if}
                {#if user.controller}
                  <span class='sp-tag sp-tag-blue'>Op</span>
                {/if}
                {#if mm.text}
                  <span class='sp-tag' class:sp-tag-warn={mm.warn} class:sp-tag-muted={!mm.warn}>{mm.text}</span>
                {/if}
                {#if peerMatch && peerMatch.id !== drawerMatch?.candidate?.id}
                  <button
                    type='button'
                    class='sp-peer-open'
                    title={`Open ${peerMatch.name}`}
                    disabled={openingMatch}
                    on:click={(e) => { e.currentTarget?.blur?.(); openCandidate(peerMatch) }}
                  >Open</button>
                {/if}
              </div>
              <div class='sp-member-file-row'>
                {#if user.file}
                  <span class='sp-member-filename text-truncate' title={user.file}>{user.file}</span>
                  {#if sizeLabel || durLabel}
                    <span class='sp-member-specs tabular'>
                      {#if sizeLabel}{sizeLabel}{/if}{#if sizeLabel && durLabel} · {/if}{#if durLabel}{durLabel}{/if}
                    </span>
                  {/if}
                {:else}
                  <span class='sp-member-nofile'>No video open</span>
                {/if}
              </div>
            </div>
          {/each}
        </div>
      </section>

      <!-- Shared Playlist (collapsible + drag-and-drop) -->
      {#if playlistsEnabled}
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <section
          class='sp-playlist'
          class:drop-active={playlistDragDepth > 0}
          on:dragenter={onPlaylistDragEnter}
          on:dragover={onPlaylistDragOver}
          on:dragleave={onPlaylistDragLeave}
          on:drop={onPlaylistDrop}
        >
          <button
            type='button'
            class='sp-playlist-toggle'
            aria-expanded={playlistExpanded}
            on:click={(e) => { e.currentTarget?.blur?.(); playlistExpanded = !playlistExpanded }}
          >
            <ListMusic size='1.35rem' />
            <span class='sp-playlist-heading'>
              {playlistDragDepth > 0 ? 'Drop videos to queue' : `Shared playlist`}
              <span class='sp-count'>{playlist.length}</span>
            </span>
            {#if playlistExpanded}
              <ChevronDown size='1.35rem' />
            {:else}
              <ChevronRight size='1.35rem' />
            {/if}
          </button>
          {#if playlistExpanded}
            <div class='sp-playlist-body'>
              {#if playlist.length > 0}
                <div class='sp-playlist-list'>
                  {#each playlist as item, idx (`${idx}:${item}`)}
                    <div class='sp-playlist-row' class:active={idx === playlistIndex}>
                      <button
                        type='button'
                        class='sp-playlist-item'
                        disabled={!connected || openingMatch}
                        on:click={(e) => { e.currentTarget?.blur?.(); selectDrawerPlaylistItem(idx) }}
                      >
                        <span class='sp-playlist-idx'>{idx + 1}.</span>
                        <span class='text-truncate' title={item}>{item}</span>
                      </button>
                      <button
                        type='button'
                        class='sp-playlist-del'
                        title='Remove'
                        aria-label='Remove'
                        disabled={!connected}
                        on:click={() => removePlaylistItem(idx)}
                      >
                        <Trash2 size='1.25rem' />
                      </button>
                    </div>
                  {/each}
                </div>
              {:else}
                <div class='sp-playlist-empty'>Drop video files here or add a filename below.</div>
              {/if}
              <form class='sp-playlist-add' on:submit|preventDefault={addPlaylistItem}>
                <input
                  type='text'
                  class='form-control bg-dark-very-light sp-playlist-input'
                  placeholder={ownFile || 'Add filename to playlist…'}
                  bind:value={playlistInput}
                  disabled={!connected}
                />
                <button
                  type='submit'
                  class='sp-icon-btn sp-playlist-add-btn'
                  title='Add to playlist'
                  aria-label='Add to playlist'
                  disabled={!connected || !(playlistInput.trim() || ownFile)}
                >
                  <Plus size='1.45rem' />
                </button>
              </form>
            </div>
          {/if}
        </section>
      {/if}

      <!-- Inline Library picker (when toggled from footer) -->
      {#if showLibraryPicker}
        <section class='sp-library-sheet' aria-label='Pick from Library'>
          <div class='sp-library-head'>
            <Search size='1.35rem' class='sp-lib-search-ico' />
            <input
              type='text'
              class='form-control bg-dark-very-light sp-lib-search'
              placeholder='Filter Library episodes…'
              bind:value={libraryQuery}
              autocomplete='off'
            />
            <button type='button' class='sp-icon-btn' aria-label='Close library picker' on:click={() => { showLibraryPicker = false }}>
              <X size='1.4rem' />
            </button>
          </div>
          <div class='sp-library-list'>
            {#if filteredLibrary.length}
              {#each filteredLibrary as item (item.id)}
                <button type='button' class='sp-lib-row' disabled={openingMatch} on:click={() => openCandidate(item)}>
                  <span class='sp-lib-title text-truncate'>
                    {#if item.title}{item.title}{#if item.episode != null} · Ep {item.episode}{/if}{:else}{item.name}{/if}
                  </span>
                  {#if item.title}
                    <span class='sp-lib-sub text-truncate'>{item.name}</span>
                  {/if}
                </button>
              {/each}
            {:else}
              <div class='sp-playlist-empty'>{allLocalCandidates.length ? 'No matching episodes.' : 'No downloaded episodes in Library.'}</div>
            {/if}
          </div>
        </section>
      {/if}

      <!-- Activity & Chat Log -->
      <div class='sp-section-head sp-log-head'>
        <span>Chat &amp; activity</span>
        <div class='sp-filter-group' role='tablist' aria-label='Filter activity'>
          <button type='button' role='tab' aria-selected={logFilter === 'all'} class='sp-filter-btn' class:active={logFilter === 'all'} on:click={() => { logFilter = 'all'; lastLogId = 0 }}>All</button>
          <button type='button' role='tab' aria-selected={logFilter === 'chat'} class='sp-filter-btn' class:active={logFilter === 'chat'} on:click={() => { logFilter = 'chat'; lastLogId = 0 }}>Chat</button>
          <button type='button' role='tab' aria-selected={logFilter === 'log'} class='sp-filter-btn' class:active={logFilter === 'log'} on:click={() => { logFilter = 'log'; lastLogId = 0 }}>Events</button>
        </div>
      </div>

      <div class='sp-log' bind:this={logEl}>
        {#if !filteredLogs.length}
          <div class='sp-log-empty'>
            {logFilter === 'chat' ? 'No messages yet.' : 'No room activity yet.'}
          </div>
        {:else}
          {#each filteredLogs.slice(-100) as entry (entry.id)}
            <div class='sp-log-row sp-log-{entry.kind}' class:own={entry.kind === 'chat' && entry.username === $syncplayState?.username}>
              <span class='sp-log-time'>{formatLogTime(entry.ts)}</span>
              {#if entry.kind === 'chat'}
                <span class='sp-log-user'>{entry.username}:</span>
                <span class='sp-log-text'>{entry.text}</span>
              {:else}
                <span class='sp-log-text sp-log-sys'>{entry.text}</span>
              {/if}
            </div>
          {/each}
        {/if}
      </div>

      <!-- Intentional Footer: Readiness Status + File Controls + Chat Composer -->
      <footer class='sp-footer'>
        <div class='sp-footer-controls'>
          <button
            type='button'
            class='sp-ready-toggle'
            class:is-ready={isReady}
            class:not-ready={!isReady}
            disabled={!connected}
            title={isReady ? 'You are ready (click to mark not ready)' : 'You are not ready (click to mark ready)'}
            on:click={(e) => { e.currentTarget?.blur?.(); toggleReady() }}
          >
            {#if isReady}
              <CheckCircle2 size='1.55rem' />
              <span>Ready</span>
            {:else}
              <XCircle size='1.55rem' />
              <span>Not ready</span>
            {/if}
          </button>
          <button
            type='button'
            class='sp-action-btn'
            title='Open video file from disk'
            aria-label='Open video file from disk'
            disabled={openingMatch}
            on:click={(e) => { e.currentTarget?.blur?.(); handleBrowseVideo() }}
          >
            <FolderOpen size='1.5rem' />
          </button>
          <button
            type='button'
            class='sp-action-btn'
            class:active={showLibraryPicker}
            title='Pick from Library'
            aria-label='Pick from Library'
            on:click={(e) => { e.currentTarget?.blur?.(); showLibraryPicker = !showLibraryPicker }}
          >
            <Library size='1.5rem' />
          </button>
        </div>

        <form class='sp-chat-form' on:submit|preventDefault={submitChat}>
          <input
            type='text'
            class='form-control bg-dark-very-light sp-chat-input'
            bind:value={chatDraft}
            maxlength={maxChatLen}
            disabled={!connected || !chatEnabled}
            placeholder={!connected ? 'Reconnecting…' : (chatEnabled ? 'Message room…' : 'Chat disabled')}
            autocomplete='off'
            on:keydown={onChatKey}
          />
          <button
            type='submit'
            class='btn btn-primary sp-send-btn'
            disabled={!connected || !chatEnabled || !chatDraft.trim()}
            aria-label='Send'
          >
            <SendHorizontal size='1.5rem' />
          </button>
        </form>
      </footer>
    </aside>
  {/if}
{/if}

<style>
  /* --- In-player OSD notifications (top-right of video stage, never colliding with title or subtitles) --- */
  .sp-osd {
    position: absolute;
    top: var(--titlebar-clearance, 4.4rem);
    right: 2rem;
    z-index: 45;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 0.55rem;
    max-width: min(38rem, 52vw);
    pointer-events: none;
    white-space: normal;
  }
  .sp-osd.sp-osd-fullscreen {
    top: 2rem;
  }
  .sp-osd-pill {
    display: inline-flex;
    align-items: center;
    gap: 0.65rem;
    padding: 0.55rem 1.05rem;
    border-radius: 0.55rem;
    background: rgba(18, 20, 24, 0.84);
    border: 0.1rem solid hsla(0, 0%, 100%, 0.11);
    backdrop-filter: blur(10px);
    box-shadow: 0 0.6rem 2rem rgba(0, 0, 0, 0.42);
    font-size: 1.28rem;
    line-height: 1.3;
    color: rgba(255, 255, 255, 0.94);
    animation: spOsdIn 0.16s ease-out;
  }
  :global(:root.tv) .sp-osd-pill {
    background: rgba(14, 16, 22, 0.94);
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    animation: none !important;
  }
  @keyframes spOsdIn {
    from { opacity: 0; transform: translateY(-0.35rem); }
    to { opacity: 1; transform: translateY(0); }
  }
  .sp-osd-pill :global(.sp-osd-ico) {
    flex-shrink: 0;
  }
  .sp-osd-user {
    font-weight: 600;
    color: #93c5fd;
    flex-shrink: 0;
  }
  .sp-osd-ready {
    border-color: rgba(74, 222, 128, 0.34);
  }
  .sp-osd-ready :global(.sp-osd-ico),
  .sp-osd-ready .sp-osd-text {
    color: #86efac;
  }
  .sp-osd-unready {
    border-color: rgba(248, 113, 113, 0.38);
  }
  .sp-osd-unready :global(.sp-osd-ico),
  .sp-osd-unready .sp-osd-text {
    color: #fca5a5;
  }
  .sp-osd-error {
    border-color: rgba(248, 113, 113, 0.45);
  }
  .sp-osd-error :global(.sp-osd-ico),
  .sp-osd-error .sp-osd-text {
    color: #fca5a5;
  }
  .sp-osd-chat :global(.sp-osd-ico) {
    color: #93c5fd;
  }

  /* --- Docked right-hand Syncplay room panel (aligned with Shiru's dark surface & hairline chrome) --- */
  .sp-panel {
    width: 35rem;
    max-width: 42vw;
    min-width: 28rem;
    height: 100%;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    background: var(--dark-color, #17191c);
    border-left: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    padding-top: var(--titlebar-clearance, 4.2rem);
    color: #fff;
    font-family: Nunito, 'Nunito Sans', Roboto, sans-serif;
    white-space: normal;
    user-select: text;
    cursor: default;
    overflow: hidden;
    z-index: 50;
  }
  .sp-panel.is-fullscreen {
    padding-top: 0;
  }
  /* On a narrow upright screen the panel sits under the video at full width and half the height, so a phone keeps a
     full-width picture (look of 3 Dec). */
  @media (max-width: 767px) and (orientation: portrait) {
    .sp-panel {
      width: 100%;
      max-width: none;
      min-width: 0;
      height: 50%;
      border-left: none;
      border-top: 0.1rem solid hsla(0, 0%, 100%, 0.08);
      padding-top: 0;
    }
  }
  .sp-panel :global(button:hover),
  .sp-panel :global(input:hover) {
    scale: 1 !important;
  }

  .sp-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    padding: 1rem 1.2rem 1rem 1.4rem;
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    background: hsla(0, 0%, 100%, 0.025);
    flex-shrink: 0;
  }
  .sp-head-info {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .sp-room-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
  }
  .sp-live-dot {
    width: 0.7rem;
    height: 0.7rem;
    border-radius: 50%;
    background: #4ade80;
    flex-shrink: 0;
  }
  .sp-live-dot.reconnecting {
    background: #fbbf24;
  }
  .sp-room-name {
    font-size: 1.5rem;
    font-weight: 700;
    line-height: 1.2;
    min-width: 0;
  }
  .sp-clock-chip {
    font-size: 1.1rem;
    font-weight: 600;
    padding: 0.15rem 0.55rem;
    border-radius: 0.35rem;
    background: hsla(0, 0%, 100%, 0.06);
    color: hsla(0, 0%, 100%, 0.68);
    flex-shrink: 0;
  }
  .sp-clock-chip.playing {
    background: rgba(74, 222, 128, 0.14);
    color: #86efac;
  }
  .sp-meta-row {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 1.15rem;
    color: var(--dm-muted-text-color, hsla(0, 0%, 100%, 0.56));
    min-width: 0;
  }
  .sp-lock {
    display: inline-flex;
    align-items: center;
    opacity: 0.75;
    flex-shrink: 0;
  }
  .sp-reconnecting-text {
    color: #fde68a;
  }
  .tabular {
    font-variant-numeric: tabular-nums;
  }
  .sp-head-actions {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    flex-shrink: 0;
  }
  .sp-icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.8rem;
    height: 2.8rem;
    border: 0.1rem solid transparent;
    border-radius: 0.4rem;
    background: transparent;
    color: hsla(0, 0%, 100%, 0.72);
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .sp-icon-btn:hover:not(:disabled) {
    background: hsla(0, 0%, 100%, 0.08);
    color: #fff;
  }
  .sp-icon-btn.active {
    background: hsla(0, 0%, 100%, 0.12);
    color: #fff;
  }
  .sp-icon-btn.sp-icon-danger:hover:not(:disabled) {
    background: rgba(248, 113, 113, 0.16);
    color: #fca5a5;
  }
  .sp-icon-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .sp-inline-form {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.8rem 1.2rem;
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    background: hsla(0, 0%, 100%, 0.02);
    flex-shrink: 0;
  }
  .sp-inline-input {
    flex: 1;
    min-width: 0;
    height: 3.1rem;
    font-size: 1.25rem;
  }
  .sp-inline-btn {
    height: 3.1rem;
    padding: 0 1.1rem;
    font-size: 1.2rem;
    font-weight: 600;
    flex-shrink: 0;
  }

  .sp-match-banner {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    padding: 0.8rem 1.3rem;
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    background: rgba(37, 99, 235, 0.16);
    background: color-mix(in srgb, var(--primary-color, #2563eb) 14%, transparent);
    flex-shrink: 0;
  }
  .sp-match-copy {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  .sp-match-label {
    font-size: 1.1rem;
    font-weight: 600;
    color: #93c5fd;
  }
  .sp-match-name {
    font-size: 1.22rem;
    color: #fff;
  }
  .sp-match-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    height: 2.8rem;
    padding: 0 0.95rem;
    font-size: 1.2rem;
    font-weight: 600;
    flex-shrink: 0;
  }

  .sp-section {
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    flex-shrink: 0;
  }
  .sp-section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    padding: 0.7rem 1.3rem;
    font-size: 1.18rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: hsla(0, 0%, 100%, 0.56);
    background: hsla(0, 0%, 100%, 0.02);
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.06);
    flex-shrink: 0;
  }
  .sp-count {
    font-variant-numeric: tabular-nums;
    opacity: 0.78;
    margin-left: 0.25rem;
  }
  .sp-ready-summary {
    text-transform: none;
    letter-spacing: 0;
    font-size: 1.15rem;
    font-weight: 600;
    padding: 0.15rem 0.6rem;
    border-radius: 0.35rem;
  }
  .sp-ready-summary.all-ready {
    background: rgba(74, 222, 128, 0.15);
    color: #86efac;
  }
  .sp-ready-summary.none-ready {
    background: rgba(248, 113, 113, 0.15);
    color: #fca5a5;
  }
  .sp-ready-summary.some-ready {
    background: rgba(251, 191, 36, 0.15);
    color: #fde68a;
  }

  .sp-members {
    display: flex;
    flex-direction: column;
    max-height: 22rem;
    overflow-y: auto;
  }
  .sp-member-card {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    padding: 0.8rem 1.3rem;
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.05);
  }
  .sp-member-card:last-child {
    border-bottom: 0;
  }
  .sp-member-top {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    min-width: 0;
  }
  .sp-status-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    color: hsla(0, 0%, 100%, 0.38);
  }
  .sp-member-card.is-ready .sp-status-icon {
    color: #4ade80;
  }
  .sp-member-card.not-ready .sp-status-icon {
    color: #f87171;
  }
  .sp-unknown-dot {
    width: 0.8rem;
    height: 0.8rem;
    border-radius: 50%;
    background: hsla(0, 0%, 100%, 0.25);
  }
  .sp-member-name {
    font-size: 1.3rem;
    font-weight: 600;
    color: rgba(255, 255, 255, 0.94);
    min-width: 0;
  }
  .sp-member-name.is-self {
    font-weight: 700;
    color: #fff;
  }
  .sp-tag {
    font-size: 1.05rem;
    font-weight: 600;
    padding: 0.1rem 0.5rem;
    border-radius: 0.3rem;
    flex-shrink: 0;
    line-height: 1.35;
  }
  .sp-tag-muted {
    background: hsla(0, 0%, 100%, 0.07);
    color: hsla(0, 0%, 100%, 0.62);
  }
  .sp-tag-blue {
    background: rgba(96, 165, 250, 0.18);
    color: #93c5fd;
  }
  .sp-tag-warn {
    background: rgba(251, 191, 36, 0.18);
    color: #fde68a;
  }
  .sp-peer-open {
    margin-left: auto;
    height: 2.2rem;
    padding: 0 0.7rem;
    border: 0.1rem solid hsla(0, 0%, 100%, 0.14);
    border-radius: 0.35rem;
    background: var(--dark-color-very-light, #26282e);
    color: #fff;
    font-size: 1.1rem;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
  }
  .sp-peer-open:hover:not(:disabled) {
    background: hsla(0, 0%, 100%, 0.14);
  }
  .sp-member-file-row {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    padding-left: 2.05rem;
    min-width: 0;
  }
  .sp-member-filename {
    font-size: 1.18rem;
    color: hsla(0, 0%, 100%, 0.78);
    line-height: 1.3;
  }
  .sp-member-specs {
    font-size: 1.1rem;
    color: hsla(0, 0%, 100%, 0.48);
  }
  .sp-member-nofile {
    font-size: 1.15rem;
    font-style: italic;
    color: hsla(0, 0%, 100%, 0.4);
  }

  /* Shared playlist */
  .sp-playlist {
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    flex-shrink: 0;
  }
  .sp-playlist.drop-active {
    background: rgba(37, 99, 235, 0.12);
    background: color-mix(in srgb, var(--primary-color, #2563eb) 10%, transparent);
  }
  .sp-playlist-toggle {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.7rem 1.3rem;
    border: 0;
    background: hsla(0, 0%, 100%, 0.02);
    color: hsla(0, 0%, 100%, 0.7);
    font-size: 1.18rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    cursor: pointer;
    text-align: left;
  }
  .sp-playlist-toggle:hover {
    color: #fff;
    background: hsla(0, 0%, 100%, 0.04);
  }
  .sp-playlist-heading {
    flex: 1;
    min-width: 0;
  }
  .sp-playlist-body {
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
    padding: 0.55rem 0.9rem 0.8rem;
    border-top: 0.1rem solid hsla(0, 0%, 100%, 0.05);
  }
  .sp-playlist-list {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    max-height: 12rem;
    overflow-y: auto;
  }
  .sp-playlist-row {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    border-radius: 0.4rem;
  }
  .sp-playlist-row.active {
    background: var(--dark-color-very-light, #26282e);
  }
  .sp-playlist-item {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex: 1;
    min-width: 0;
    padding: 0.42rem 0.6rem;
    border: 0;
    background: transparent;
    color: rgba(255, 255, 255, 0.84);
    font-size: 1.2rem;
    cursor: pointer;
    text-align: left;
  }
  .sp-playlist-item:hover:not(:disabled) {
    color: #fff;
  }
  .sp-playlist-row.active .sp-playlist-item {
    color: #fff;
    font-weight: 600;
  }
  .sp-playlist-idx {
    font-size: 1.1rem;
    color: hsla(0, 0%, 100%, 0.45);
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .sp-playlist-del {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.4rem;
    height: 2.4rem;
    border: 0;
    border-radius: 0.35rem;
    background: transparent;
    color: hsla(0, 0%, 100%, 0.45);
    cursor: pointer;
    flex-shrink: 0;
  }
  .sp-playlist-del:hover:not(:disabled) {
    color: #fca5a5;
    background: rgba(248, 113, 113, 0.14);
  }
  .sp-playlist-empty {
    font-size: 1.18rem;
    color: hsla(0, 0%, 100%, 0.48);
    padding: 0.35rem 0.3rem;
  }
  .sp-playlist-add {
    display: flex;
    align-items: center;
    gap: 0.45rem;
  }
  .sp-playlist-input {
    flex: 1;
    min-width: 0;
    height: 3rem;
    font-size: 1.2rem;
  }
  .sp-playlist-add-btn {
    width: 3rem;
    height: 3rem;
    background: var(--dark-color-very-light, #26282e);
  }

  /* Inline library picker sheet */
  .sp-library-sheet {
    display: flex;
    flex-direction: column;
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    background: hsla(0, 0%, 100%, 0.02);
    flex-shrink: 0;
  }
  .sp-library-head {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.7rem 0.9rem;
    position: relative;
  }
  .sp-library-head :global(.sp-lib-search-ico) {
    position: absolute;
    left: 1.7rem;
    color: hsla(0, 0%, 100%, 0.45);
    pointer-events: none;
  }
  .sp-lib-search {
    flex: 1;
    min-width: 0;
    height: 3rem;
    padding-left: 2.9rem;
    font-size: 1.2rem;
  }
  .sp-library-list {
    max-height: 16rem;
    overflow-y: auto;
    padding: 0 0.7rem 0.7rem;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .sp-lib-row {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    padding: 0.55rem 0.7rem;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: #fff;
    text-align: left;
    cursor: pointer;
  }
  .sp-lib-row:hover:not(:disabled) {
    background: hsla(0, 0%, 100%, 0.07);
  }
  .sp-lib-title {
    font-size: 1.22rem;
    font-weight: 600;
  }
  .sp-lib-sub {
    font-size: 1.1rem;
    color: hsla(0, 0%, 100%, 0.5);
  }

  /* Activity & Chat */
  .sp-log-head {
    padding-top: 0.55rem;
    padding-bottom: 0.55rem;
  }
  .sp-filter-group {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
  }
  .sp-filter-btn {
    border: 0;
    background: transparent;
    color: hsla(0, 0%, 100%, 0.56);
    font-size: 1.1rem;
    font-weight: 600;
    text-transform: none;
    letter-spacing: 0;
    padding: 0.22rem 0.6rem;
    border-radius: 0.35rem;
    cursor: pointer;
  }
  .sp-filter-btn:hover {
    color: #fff;
    background: hsla(0, 0%, 100%, 0.06);
  }
  .sp-filter-btn.active {
    color: #fff;
    background: hsla(0, 0%, 100%, 0.12);
  }

  .sp-log {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0.9rem 1.3rem;
    display: flex;
    flex-direction: column;
    gap: 0.48rem;
  }
  .sp-log-empty {
    margin: auto;
    font-size: 1.25rem;
    color: hsla(0, 0%, 100%, 0.42);
    text-align: center;
  }
  .sp-log-row {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    font-size: 1.25rem;
    line-height: 1.4;
    word-break: break-word;
  }
  .sp-log-time {
    font-size: 1.08rem;
    color: hsla(0, 0%, 100%, 0.4);
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .sp-log-user {
    font-weight: 700;
    color: #93c5fd;
    flex-shrink: 0;
  }
  .sp-log-row.own .sp-log-user {
    color: #4ade80;
  }
  .sp-log-text {
    color: rgba(255, 255, 255, 0.92);
  }
  .sp-log-sys {
    color: var(--dm-muted-text-color, hsla(0, 0%, 100%, 0.62));
    font-size: 1.2rem;
  }
  .sp-log-sync .sp-log-sys {
    color: hsla(0, 0%, 100%, 0.78);
  }
  .sp-log-ready .sp-log-sys {
    color: #86efac;
  }
  .sp-log-unready .sp-log-sys {
    color: #fca5a5;
  }
  .sp-log-error .sp-log-sys {
    color: #fca5a5;
  }
  .sp-log-motd .sp-log-sys {
    color: #fde68a;
  }

  /* Intentional Footer */
  .sp-footer {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    padding: 0.9rem 1.1rem 1.1rem;
    border-top: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    background: hsla(0, 0%, 100%, 0.02);
    flex-shrink: 0;
  }
  .sp-footer-controls {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .sp-ready-toggle {
    flex: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.6rem;
    height: 3.4rem;
    padding: 0 1.2rem;
    border-radius: 0.45rem;
    border: 0.1rem solid transparent;
    font-size: 1.3rem;
    font-weight: 700;
    cursor: pointer;
    transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
  }
  .sp-ready-toggle.not-ready {
    background: rgba(248, 113, 113, 0.14);
    border-color: rgba(248, 113, 113, 0.36);
    color: #fca5a5;
  }
  .sp-ready-toggle.not-ready:hover:not(:disabled) {
    background: rgba(248, 113, 113, 0.22);
    border-color: rgba(248, 113, 113, 0.5);
    color: #fecaca;
  }
  .sp-ready-toggle.is-ready {
    background: rgba(74, 222, 128, 0.16);
    border-color: rgba(74, 222, 128, 0.4);
    color: #86efac;
  }
  .sp-ready-toggle.is-ready:hover:not(:disabled) {
    background: rgba(74, 222, 128, 0.24);
    border-color: rgba(74, 222, 128, 0.55);
    color: #bbf7d0;
  }
  .sp-ready-toggle:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .sp-action-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 3.4rem;
    height: 3.4rem;
    border-radius: 0.45rem;
    border: 0.1rem solid hsla(0, 0%, 100%, 0.1);
    background: var(--dark-color-very-light, #26282e);
    color: hsla(0, 0%, 100%, 0.8);
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
  }
  .sp-action-btn:hover:not(:disabled),
  .sp-action-btn.active {
    background: var(--gray-color-light, #3a3d44);
    border-color: hsla(0, 0%, 100%, 0.2);
    color: #fff;
  }
  .sp-action-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .sp-chat-form {
    display: flex;
    align-items: center;
    gap: 0.65rem;
  }
  .sp-chat-input {
    height: 3.4rem;
    flex: 1;
    min-width: 0;
    font-size: 1.3rem;
  }
  .sp-send-btn {
    width: 3.6rem;
    height: 3.4rem;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  /* Native Android TV focus treatments for Syncplay panel controls & list rows. */
  :global(:root.tv) .sp-icon-btn:not(.sp-icon-danger):focus,
  :global(:root.tv) .sp-ready-toggle:focus,
  :global(:root.tv) .sp-action-btn:focus,
  :global(:root.tv) .sp-filter-btn:focus,
  :global(:root.tv) .sp-playlist-toggle:focus,
  :global(:root.tv) .sp-peer-open:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    border-color: transparent !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .sp-icon-btn:not(.sp-icon-danger):focus :global(svg),
  :global(:root.tv) .sp-action-btn:focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .sp-icon-btn.sp-icon-danger:focus,
  :global(:root.tv) .sp-playlist-del:focus {
    outline: none !important;
    background: #e53953 !important;
    color: #ffffff !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-disc) !important;
  }
  :global(:root.tv) .sp-icon-btn.sp-icon-danger:focus :global(svg),
  :global(:root.tv) .sp-playlist-del:focus :global(svg) {
    color: #ffffff !important;
  }
  :global(:root.tv) .sp-playlist-item:focus,
  :global(:root.tv) .sp-lib-row:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .sp-playlist-item:focus *,
  :global(:root.tv) .sp-lib-row:focus * {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
</style>
