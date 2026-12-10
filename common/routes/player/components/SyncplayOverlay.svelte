<script>
  import { onMount, onDestroy, afterUpdate, tick } from 'svelte'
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
    Link2,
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
  let switchError = ''
  let showControllerAuth = false
  let controllerPassword = ''
  let authError = ''
  let showLibraryPicker = false
  let libraryQuery = ''
  let playlistDragDepth = 0
  let panelEl = null
  let previousFocus = null
  let wasOpen = false
  let roomSwitchBtnEl = null
  let controllerBtnEl = null
  let libraryBtnEl = null
  let switchRoomInputEl = null
  let controllerPassInputEl = null
  let librarySearchInputEl = null

  function onSwitchDraftChange () { switchError = '' }
  function onControllerPassChange () { authError = '' }
  $: onSwitchDraftChange(switchRoomDraft)
  $: onControllerPassChange(controllerPassword)

  function drawerSide () {
    if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 768px) and (orientation: portrait)')?.matches) {
      return 'bottom'
    }
    return 'right'
  }

  async function focusPanelFirstControl () {
    await tick()
    panelEl?.querySelector('button:not(:disabled), input:not(:disabled)')?.focus?.()
  }

  function trackOpenChange (isOpen) {
    if (isOpen && !wasOpen) {
      previousFocus = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
      if (SUPPORTS.isTV) focusPanelFirstControl()
    }
    wasOpen = isOpen
  }
  $: trackOpenChange(Boolean(mode === 'panel' && inRoom && !miniplayer && open))
  $: if (!connected) {
    showRoomSwitch = false
    showControllerAuth = false
  }

  function restoreFocus (el) {
    if (el && el.isConnected) {
      try { el.focus() } catch {}
    }
  }

  function closePanel () {
    open = false
    const target = previousFocus
    previousFocus = null
    restoreFocus(target)
  }

  async function toggleRoomSwitch () {
    const next = !showRoomSwitch
    showRoomSwitch = next
    showControllerAuth = false
    switchError = ''
    if (next) {
      switchRoomDraft = $syncplayState?.room || ''
      await tick()
      switchRoomInputEl?.focus?.()
      switchRoomInputEl?.select?.()
    }
  }

  function closeRoomSwitch (refocus = true) {
    showRoomSwitch = false
    switchError = ''
    if (refocus) restoreFocus(roomSwitchBtnEl)
  }

  async function toggleControllerAuth () {
    const next = !showControllerAuth
    showControllerAuth = next
    showRoomSwitch = false
    authError = ''
    if (next) {
      await tick()
      controllerPassInputEl?.focus?.()
    }
  }

  function closeControllerAuth (refocus = true) {
    showControllerAuth = false
    authError = ''
    if (refocus) restoreFocus(controllerBtnEl)
  }

  async function toggleLibraryPicker (e) {
    const next = !showLibraryPicker
    showLibraryPicker = next
    if (next) {
      await tick()
      librarySearchInputEl?.focus?.()
    } else if (e?.detail > 0) {
      e.currentTarget?.blur?.()
    }
  }

  function closeLibraryPicker (refocus = true) {
    showLibraryPicker = false
    if (refocus) restoreFocus(libraryBtnEl)
  }

  $: connected = !!$syncplayState?.connected
  $: inRoom = connected || !!$syncplayState?.reconnecting
  $: isReady = $syncplayState?.isReady === true
  $: chatEnabled = $syncplayState?.serverFeatures?.chat !== false
  $: playlistsEnabled = $syncplayState?.serverFeatures?.sharedPlaylists !== false
  $: maxChatLen = Number($syncplayState?.serverFeatures?.maxChatMessageLength) || 150
  $: managedRoom = String($syncplayState?.room || '').startsWith('+')
  $: if (!managedRoom && showControllerAuth) {
    showControllerAuth = false
    authError = ''
  }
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

  function handleEscape (e) {
    e.preventDefault()
    if (showRoomSwitch) { closeRoomSwitch(true); return }
    if (showControllerAuth) { closeControllerAuth(true); return }
    if (showLibraryPicker) { closeLibraryPicker(true); return }
    closePanel()
  }

  function blurPointer (e) {
    // Only return focus to the player on pointer clicks so keyboard navigation never drops focus to <body>.
    if (e?.detail > 0) e.currentTarget?.blur?.()
  }

  const LOG_FILTERS = ['all', 'chat', 'log']
  function onLogFilterKey (e, index) {
    if (SUPPORTS.isTV) return
    let next = -1
    if (e.key === 'ArrowRight') next = (index + 1) % LOG_FILTERS.length
    else if (e.key === 'ArrowLeft') next = (index - 1 + LOG_FILTERS.length) % LOG_FILTERS.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = LOG_FILTERS.length - 1
    if (next < 0) return
    e.preventDefault()
    e.stopPropagation()
    logFilter = LOG_FILTERS[next]
    lastLogId = 0
    e.currentTarget.parentElement?.querySelectorAll('[role="tab"]')?.[next]?.focus()
  }

  function onWindowKey (e) {
    if (e.defaultPrevented) return
    if (typeof document !== 'undefined' && document.querySelector('.menu-layer, .bs-layer:not(.is-closing), .modal-soft, [role="dialog"][aria-modal="true"]')) return
    if (mode === 'panel' && inRoom && open && !miniplayer && e.key === 'Escape') {
      handleEscape(e)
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
      handleEscape(e)
    }
  }

  function onChatKey (e) {
    stopUnlessArrow(e)
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submitChat()
    } else if (e.key === 'Escape') {
      handleEscape(e)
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
    if (!next) {
      switchError = 'Enter a room name.'
      switchRoomInputEl?.focus?.()
      return
    }
    switchError = ''
    const res = await changeSyncplayRoom(next)
    if (!res?.ok) {
      switchError = res?.error || 'Could not switch rooms.'
      switchRoomInputEl?.focus?.()
      return
    }
    switchRoomDraft = ''
    closeRoomSwitch(true)
  }

  function markSidePanel () {
    document.body.classList.add('has-wt-side-panel')
    return {
      destroy () {
        if (!document.querySelector('.wt-side-panel')) document.body.classList.remove('has-wt-side-panel')
      }
    }
  }

  async function submitControllerAuth () {
    const pass = controllerPassword.trim()
    if (!pass) {
      authError = 'Enter the operator password.'
      controllerPassInputEl?.focus?.()
      return
    }
    authError = ''
    const res = await authenticateSyncplayController(pass, $syncplayState?.room)
    if (!res?.ok) {
      authError = res?.error || 'Authentication failed.'
      controllerPassInputEl?.focus?.()
      return
    }
    controllerPassword = ''
    closeControllerAuth(true)
  }

  async function leaveRoom () {
    await disconnectSyncplay()
    open = false
    toast.message('Disconnected from Syncplay')
    if (!Array.isArray($playerFiles) || $playerFiles.length === 0) {
      previousFocus = null
      page.navigateTo(page.WATCH_TOGETHER)
    } else {
      const target = previousFocus
      previousFocus = null
      restoreFocus(target)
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
      bind:this={panelEl}
      use:markSidePanel
      class='sp-panel wt-side-panel'
      class:is-fullscreen={isFullscreen}
      aria-label='Syncplay room'
      in:drawerSlide={{ side: drawerSide(), duration: 240 }}
      out:drawerSlide={{ side: drawerSide(), duration: 180, out: true }}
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
          </div>
          <div class='sp-meta-row'>
            {#if !connected}
              <span class='sp-reconnecting-text'>Reconnecting…</span>
            {:else}
              <span class='sp-clock-chip tabular' class:playing={!$syncplayClock.paused}>
                {$syncplayClock.paused ? 'Paused' : 'Playing'} · {formatDuration($syncplayClock.position) || '0:00'}
              </span>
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
            <Link2 size='1.5rem' />
          </button>
          <button
            type='button'
            bind:this={roomSwitchBtnEl}
            class='sp-icon-btn'
            class:active={showRoomSwitch}
            aria-expanded={showRoomSwitch}
            title='Switch room'
            aria-label='Switch room'
            disabled={!connected}
            on:click={toggleRoomSwitch}
          >
            <ArrowRightLeft size='1.45rem' />
          </button>
          {#if managedRoom}
            <button
              type='button'
              bind:this={controllerBtnEl}
              class='sp-icon-btn'
              class:active={showControllerAuth}
              aria-expanded={showControllerAuth}
              title='Room operator'
              aria-label='Room operator'
              disabled={!connected}
              on:click={toggleControllerAuth}
            >
              <Shield size='1.45rem' />
            </button>
          {/if}
          <button type='button' class='sp-icon-btn sp-icon-danger' title='Leave Syncplay room' aria-label='Leave Syncplay room' on:click={leaveRoom}>
            <DoorOpen size='1.5rem' />
          </button>
          <button type='button' class='sp-icon-btn' title='Close panel' aria-label='Close panel' on:click={closePanel}>
            <X size='1.6rem' />
          </button>
        </div>
      </header>

      {#if showRoomSwitch}
        <form class='sp-inline-form' on:submit|preventDefault={submitRoomSwitch} novalidate>
          <div class='sp-inline-row'>
            <input
              type='text'
              bind:this={switchRoomInputEl}
              class='form-control sp-inline-input'
              class:is-invalid={!!switchError}
              aria-label='Room name'
              aria-invalid={switchError ? 'true' : undefined}
              aria-describedby={switchError ? 'sp-ov-switch-error' : undefined}
              placeholder='Room name'
              bind:value={switchRoomDraft}
            />
            <button type='submit' class='form-control control pointer bg-dark-very-light sp-inline-btn' class:is-ready={!!switchRoomDraft.trim()} disabled={!connected}>Switch room</button>
            <button type='button' class='sp-icon-btn' title='Cancel' aria-label='Cancel' on:click={() => closeRoomSwitch(true)}>
              <X size='1.4rem' />
            </button>
          </div>
          {#if switchError}
            <div id='sp-ov-switch-error' class='sp-inline-error' role='alert'>{switchError}</div>
          {/if}
        </form>
      {:else if showControllerAuth}
        <form class='sp-inline-form' on:submit|preventDefault={submitControllerAuth} novalidate>
          <div class='sp-inline-row'>
            <input
              type='password'
              bind:this={controllerPassInputEl}
              class='form-control sp-inline-input'
              class:is-invalid={!!authError}
              aria-label='Operator password'
              aria-invalid={authError ? 'true' : undefined}
              aria-describedby={authError ? 'sp-ov-auth-error' : undefined}
              placeholder='Operator password'
              bind:value={controllerPassword}
            />
            <button type='submit' class='form-control control pointer bg-dark-very-light sp-inline-btn' class:is-ready={!!controllerPassword.trim()} disabled={!connected}>Authenticate</button>
            <button type='button' class='sp-icon-btn' title='Cancel' aria-label='Cancel' on:click={() => closeControllerAuth(true)}>
              <X size='1.4rem' />
            </button>
          </div>
          {#if authError}
            <div id='sp-ov-auth-error' class='sp-inline-error' role='alert'>{authError}</div>
          {/if}
        </form>
      {/if}

      {#if drawerMatch}
        <div class='sp-match-banner'>
          <div class='sp-match-copy'>
            <div class='sp-match-label'>{drawerMatch.label}</div>
            <div class='sp-match-name text-truncate' title={drawerMatch.candidate.name}>{drawerMatch.candidate.name}</div>
          </div>
          <button type='button' class='sp-match-btn' disabled={openingMatch} on:click={(e) => { blurPointer(e); openCandidate(drawerMatch.candidate) }}>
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
            {@const statusText = user.isReady === true ? 'Ready' : (user.isReady === false ? 'Not ready' : 'Status unknown')}
            <div class='sp-member-card' class:is-ready={user.isReady === true} class:not-ready={user.isReady === false}>
              <div class='sp-member-top'>
                <span class='sp-status-icon' role='img' aria-label={statusText} title={statusText}>
                  {#if user.isReady === true}
                    <CheckCircle2 size='1.5rem' aria-hidden='true' />
                  {:else if user.isReady === false}
                    <XCircle size='1.5rem' aria-hidden='true' />
                  {:else}
                    <span class='sp-unknown-dot' aria-hidden='true'></span>
                  {/if}
                </span>
                <span class='sp-member-name text-truncate' class:is-self={user.name === $syncplayState?.username}>{user.name}</span>
                {#if user.name === $syncplayState?.username}
                  <span class='sp-tag sp-tag-muted'>You</span>
                {/if}
                {#if user.controller}
                  <span class='sp-tag sp-tag-blue'>Operator</span>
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
                    on:click={(e) => { blurPointer(e); openCandidate(peerMatch) }}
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
                  <span class='sp-member-nofile'>No episode open</span>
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
            on:click={(e) => { blurPointer(e); playlistExpanded = !playlistExpanded }}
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
                        aria-current={idx === playlistIndex ? 'true' : undefined}
                        disabled={!connected || openingMatch}
                        on:click={(e) => { blurPointer(e); selectDrawerPlaylistItem(idx) }}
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
                  class='form-control sp-playlist-input'
                  aria-label='Add filename to playlist'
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
              bind:this={librarySearchInputEl}
              class='form-control sp-lib-search'
              aria-label='Filter Library episodes'
              placeholder='Filter Library episodes…'
              bind:value={libraryQuery}
              autocomplete='off'
            />
            <button type='button' class='sp-icon-btn' aria-label='Close library picker' on:click={() => closeLibraryPicker(true)}>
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
        <span>Chat &amp; log</span>
        <div class='sp-filter-group' role='tablist' aria-label='Filter room log' data-dpad-tabs>
          <button type='button' role='tab' aria-selected={logFilter === 'all'} data-dpad-active={logFilter === 'all' ? '' : undefined} tabindex={SUPPORTS.isTV || logFilter === 'all' ? 0 : -1} class='sp-filter-btn' class:active={logFilter === 'all'} on:click={() => { logFilter = 'all'; lastLogId = 0 }} on:keydown={(e) => onLogFilterKey(e, 0)}>All</button>
          <button type='button' role='tab' aria-selected={logFilter === 'chat'} data-dpad-active={logFilter === 'chat' ? '' : undefined} tabindex={SUPPORTS.isTV || logFilter === 'chat' ? 0 : -1} class='sp-filter-btn' class:active={logFilter === 'chat'} on:click={() => { logFilter = 'chat'; lastLogId = 0 }} on:keydown={(e) => onLogFilterKey(e, 1)}>Chat</button>
          <button type='button' role='tab' aria-selected={logFilter === 'log'} data-dpad-active={logFilter === 'log' ? '' : undefined} tabindex={SUPPORTS.isTV || logFilter === 'log' ? 0 : -1} class='sp-filter-btn' class:active={logFilter === 'log'} on:click={() => { logFilter = 'log'; lastLogId = 0 }} on:keydown={(e) => onLogFilterKey(e, 2)}>Log</button>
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
            aria-pressed={isReady}
            title={isReady ? 'You are ready (click to mark not ready)' : 'Mark yourself ready for synced playback'}
            on:click={(e) => { blurPointer(e); toggleReady() }}
          >
            {#if isReady}
              <CheckCircle2 size='1.5rem' />
              <span>Ready</span>
            {:else}
              <Check size='1.5rem' />
              <span>Mark ready</span>
            {/if}
          </button>
          <button
            type='button'
            class='sp-action-btn'
            title='Open video file from disk'
            aria-label='Open video file from disk'
            disabled={openingMatch}
            on:click={(e) => { blurPointer(e); handleBrowseVideo() }}
          >
            <FolderOpen size='1.5rem' />
          </button>
          <button
            type='button'
            bind:this={libraryBtnEl}
            class='sp-action-btn'
            class:active={showLibraryPicker}
            aria-expanded={showLibraryPicker}
            title='Pick from Library'
            aria-label='Pick from Library'
            on:click={toggleLibraryPicker}
          >
            <Library size='1.5rem' />
          </button>
        </div>

        <form class='sp-chat-form' on:submit|preventDefault={submitChat}>
          <input
            type='text'
            class='form-control sp-chat-input'
            aria-label='Message room'
            bind:value={chatDraft}
            maxlength={maxChatLen}
            disabled={!connected || !chatEnabled}
            placeholder={!connected ? 'Reconnecting…' : (chatEnabled ? 'Message room…' : 'Chat disabled')}
            autocomplete='off'
            on:keydown={onChatKey}
          />
          <button
            type='submit'
            class='form-control control pointer bg-dark-very-light sp-send-btn'
            class:is-ready={!!(connected && chatEnabled && chatDraft.trim())}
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
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--dark-color-hsl, 220deg, 10%, 10%), 0.88);
    border: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.11);
    backdrop-filter: blur(10px);
    box-shadow: 0 0.6rem 2rem rgba(0, 0, 0, 0.42);
    font-size: 1.28rem;
    line-height: 1.3;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    animation: spOsdIn 0.16s ease-out;
  }
  :global(:root.tv) .sp-osd-pill {
    background: hsla(var(--dark-color-hsl, 220deg, 10%, 10%), 0.94);
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    animation: none !important;
  }
  @keyframes spOsdIn {
    from { opacity: 0; transform: translateY(-0.35rem); }
    to { opacity: 1; transform: translateY(0); }
  }
  @media (prefers-reduced-motion: reduce) {
    .sp-osd-pill { animation: none; }
  }
  .sp-osd-pill :global(.sp-osd-ico) {
    flex-shrink: 0;
  }
  .sp-osd-user {
    font-weight: 600;
    color: var(--tertiary-color-very-light, #b7d7fd);
    flex-shrink: 0;
  }
  .sp-osd-ready {
    border-color: hsla(var(--completed-hsl, 110deg, 60%, 58%), 0.36);
  }
  .sp-osd-ready :global(.sp-osd-ico),
  .sp-osd-ready .sp-osd-text {
    color: var(--completed-color, #67d453);
  }
  .sp-osd-unready {
    border-color: var(--danger-border, hsla(352, 74%, 58%, 0.36));
  }
  .sp-osd-unready :global(.sp-osd-ico),
  .sp-osd-unready .sp-osd-text {
    color: var(--danger-ink, hsl(352, 90%, 76%));
  }
  .sp-osd-error {
    border-color: var(--danger-border, hsla(352, 74%, 58%, 0.36));
  }
  .sp-osd-error :global(.sp-osd-ico),
  .sp-osd-error .sp-osd-text {
    color: var(--danger-ink, hsl(352, 90%, 76%));
  }
  .sp-osd-chat :global(.sp-osd-ico) {
    color: var(--tertiary-color-very-light, #b7d7fd);
  }

  /* --- Docked right-hand Syncplay room panel (aligned with Shiru's surface & hairline tokens) --- */
  .sp-panel {
    width: 35rem;
    max-width: 42vw;
    min-width: 28rem;
    height: 100%;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    background: var(--dark-color, #17191c);
    border-left: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
    padding-top: var(--titlebar-clearance, 4.2rem);
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    white-space: normal;
    user-select: text;
    cursor: default;
    overflow: hidden;
    z-index: 50;
  }
  .sp-panel.is-fullscreen {
    padding-top: 0;
  }
  @media (max-width: 768px) and (orientation: portrait) {
    .sp-panel {
      width: 100%;
      max-width: none;
      min-width: 0;
      height: 50%;
      border-left: none;
      border-top: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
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
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
    background: var(--dark-color-light, #202327);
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
    background: var(--completed-color, #67d453);
    flex-shrink: 0;
  }
  .sp-live-dot.reconnecting {
    background: var(--warning-color, #d4b017);
  }
  .sp-room-name {
    font-size: 1.5rem;
    font-weight: 600;
    line-height: 1.2;
    min-width: 0;
  }
  .sp-clock-chip {
    font-size: 1.15rem;
    font-weight: 600;
    padding: 0.15rem 0.55rem;
    border-radius: 0.3rem;
    background: var(--dark-color-very-light, #26282e);
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.68));
    flex-shrink: 0;
  }
  .sp-clock-chip.playing {
    background: hsla(var(--completed-hsl, 110deg, 60%, 58%), 0.15);
    color: var(--completed-color, #67d453);
  }
  .sp-meta-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.35rem 0.45rem;
    font-size: 1.15rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.58));
    min-width: 0;
  }
  .sp-lock {
    display: inline-flex;
    align-items: center;
    opacity: 0.78;
    flex-shrink: 0;
  }
  .sp-reconnecting-text {
    color: var(--warning-color, #d4b017);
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
    width: 3rem;
    height: 3rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.72);
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .sp-icon-btn.active {
    background: var(--gray-color-light, #3a3d44);
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
  }
  @media (hover: hover) {
    .sp-icon-btn:hover:not(:disabled) {
      background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
      color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    }
    .sp-icon-btn.sp-icon-danger:hover:not(:disabled) {
      background: hsla(var(--error-hsl, 0deg, 89%, 15%), 0.72);
      color: var(--danger-ink, hsl(352, 90%, 76%));
    }
  }
  .sp-icon-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .sp-inline-form {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    padding: 0.8rem 1.2rem;
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
    background: var(--dark-color-light, #202327);
    flex-shrink: 0;
  }
  .sp-inline-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .sp-inline-input {
    flex: 1;
    min-width: 0;
    height: 3.2rem;
    font-size: 1.25rem;
    background-color: var(--dark-color, #17191c) !important;
    border: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.12) !important;
    transition: border-color 0.14s ease;
  }
  .sp-inline-input:focus {
    border-color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.3) !important;
  }
  .sp-inline-input.is-invalid {
    border-color: var(--danger-color-light, #e53953) !important;
  }
  .sp-inline-error {
    font-size: 1.15rem;
    line-height: 1.35;
    color: var(--danger-ink, hsl(352, 90%, 76%));
  }
  .sp-inline-btn {
    width: auto;
    height: 3.2rem;
    padding: 0 1.1rem;
    font-size: 1.2rem;
    font-weight: 600;
    flex-shrink: 0;
    border: 0 !important;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .sp-inline-btn.is-ready {
    background: var(--gray-color-light, #3a3d44) !important;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%)) !important;
  }
  .sp-inline-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .sp-match-banner {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    padding: 0.85rem 1.4rem;
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
    background: var(--dark-color-very-light, #26282e);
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
    font-size: 1.15rem;
    font-weight: 600;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.65));
  }
  .sp-match-name {
    font-size: 1.25rem;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
  }
  .sp-match-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    height: 2.8rem;
    padding: 0 1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: var(--gray-color-light, #3a3d44);
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    font-size: 1.2rem;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
  }
  @media (hover: hover) {
    .sp-match-btn:hover:not(:disabled) {
      background-image: linear-gradient(hsla(var(--white-color-hsl, 0, 0%, 100%), 0.1), hsla(var(--white-color-hsl, 0, 0%, 100%), 0.1));
    }
  }
  .sp-match-btn:disabled,
  .sp-peer-open:disabled,
  .sp-playlist-item:disabled,
  .sp-playlist-del:disabled,
  .sp-lib-row:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .sp-section {
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
    flex-shrink: 0;
  }
  .sp-section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    padding: 0.75rem 1.4rem;
    font-size: 1.25rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.84);
    background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.025);
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.07);
    flex-shrink: 0;
  }
  .sp-count {
    font-variant-numeric: tabular-nums;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.6));
    margin-left: 0.3rem;
  }
  .sp-ready-summary {
    font-size: 1.15rem;
    font-weight: 600;
    padding: 0.15rem 0.6rem;
    border-radius: 0.3rem;
  }
  .sp-ready-summary.all-ready {
    background: hsla(var(--completed-hsl, 110deg, 60%, 58%), 0.16);
    color: var(--completed-color, #67d453);
  }
  .sp-ready-summary.none-ready {
    background: var(--dark-color-very-light, #26282e);
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.68));
  }
  .sp-ready-summary.some-ready {
    background: hsla(var(--warning-color-hsl, 48, 80%, 46%), 0.16);
    color: var(--warning-color, #d4b017);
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
    padding: 0.85rem 1.4rem;
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.05);
  }
  .sp-member-card:last-child {
    border-bottom: 0;
  }
  .sp-member-top {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.35rem 0.55rem;
    min-width: 0;
  }
  .sp-status-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.42);
  }
  .sp-member-card.is-ready .sp-status-icon {
    color: var(--completed-color, #67d453);
  }
  .sp-member-card.not-ready .sp-status-icon {
    color: var(--danger-ink, hsl(352, 90%, 76%));
  }
  .sp-unknown-dot {
    width: 0.8rem;
    height: 0.8rem;
    border-radius: 50%;
    background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.25);
  }
  .sp-member-name {
    font-size: 1.3rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.94);
    min-width: 0;
  }
  .sp-member-name.is-self {
    font-weight: 700;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
  }
  .sp-tag {
    font-size: 1.1rem;
    font-weight: 600;
    padding: 0.1rem 0.5rem;
    border-radius: 0.3rem;
    flex-shrink: 0;
    line-height: 1.35;
  }
  .sp-tag-muted {
    background: var(--dark-color-very-light, #26282e);
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.65));
  }
  .sp-tag-blue {
    background: hsla(var(--tertiary-color-hsl, 217deg, 77%, 54%), 0.18);
    color: var(--tertiary-color-very-light, #b7d7fd);
  }
  .sp-tag-warn {
    background: hsla(var(--warning-color-hsl, 48, 80%, 46%), 0.18);
    color: var(--warning-color, #d4b017);
  }
  .sp-peer-open {
    margin-left: auto;
    height: 2.6rem;
    padding: 0 0.8rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light, #26282e);
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    font-size: 1.15rem;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
  }
  @media (hover: hover) {
    .sp-peer-open:hover:not(:disabled) {
      background: var(--gray-color-light, #3a3d44);
    }
  }
  .sp-member-file-row {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    padding-left: 2.05rem;
    min-width: 0;
  }
  .sp-member-filename {
    font-size: 1.2rem;
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.8);
    line-height: 1.3;
  }
  .sp-member-specs {
    font-size: 1.15rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.56));
  }
  .sp-member-nofile {
    font-size: 1.18rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.48));
  }

  /* Shared playlist */
  .sp-playlist {
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
    flex-shrink: 0;
  }
  .sp-playlist.drop-active {
    background: hsla(var(--tertiary-color-hsl, 217deg, 77%, 54%), 0.12);
  }
  .sp-playlist-toggle {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.75rem 1.4rem;
    border: 0;
    background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.025);
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.84);
    font-size: 1.25rem;
    font-weight: 600;
    cursor: pointer;
    text-align: left;
  }
  @media (hover: hover) {
    .sp-playlist-toggle:hover {
      color: hsl(var(--white-color-hsl, 0, 0%, 100%));
      background: var(--dark-color-very-light, #26282e);
    }
  }
  .sp-playlist-heading {
    flex: 1;
    min-width: 0;
  }
  .sp-playlist-body {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding: 0.6rem 1rem 0.85rem;
    border-top: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.05);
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
    border-radius: var(--base-border-radius, 0.4rem);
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
    padding: 0.45rem 0.6rem;
    border: 0;
    background: transparent;
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.86);
    font-size: 1.2rem;
    cursor: pointer;
    text-align: left;
  }
  @media (hover: hover) {
    .sp-playlist-item:hover:not(:disabled) {
      color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    }
  }
  .sp-playlist-row.active .sp-playlist-item {
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    font-weight: 600;
  }
  .sp-playlist-idx {
    font-size: 1.15rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.5));
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .sp-playlist-del {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.8rem;
    height: 2.8rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.55));
    cursor: pointer;
    flex-shrink: 0;
  }
  @media (hover: hover) {
    .sp-playlist-del:hover:not(:disabled) {
      color: var(--danger-ink, hsl(352, 90%, 76%));
      background: hsla(var(--error-hsl, 0deg, 89%, 15%), 0.65);
    }
  }
  .sp-playlist-empty {
    font-size: 1.2rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.55));
    padding: 0.35rem 0.3rem;
  }
  .sp-playlist-add {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .sp-playlist-input {
    flex: 1;
    min-width: 0;
    height: 3.2rem;
    font-size: 1.2rem;
    background-color: var(--dark-color, #17191c) !important;
    border: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.12) !important;
    transition: border-color 0.14s ease;
  }
  .sp-playlist-input:focus {
    border-color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.3) !important;
  }
  .sp-playlist-add-btn {
    width: 3.2rem;
    height: 3.2rem;
    background: var(--dark-color-very-light, #26282e);
    border: 0;
  }

  /* Inline library picker sheet */
  .sp-library-sheet {
    display: flex;
    flex-direction: column;
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
    background: var(--dark-color-light, #202327);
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
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.5));
    pointer-events: none;
  }
  .sp-lib-search {
    flex: 1;
    min-width: 0;
    height: 3.2rem;
    padding-left: 2.9rem;
    font-size: 1.2rem;
    background-color: var(--dark-color, #17191c) !important;
    border: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.12) !important;
    transition: border-color 0.14s ease;
  }
  .sp-lib-search:focus {
    border-color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.3) !important;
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
    padding: 0.6rem 0.75rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    text-align: left;
    cursor: pointer;
  }
  @media (hover: hover) {
    .sp-lib-row:hover:not(:disabled) {
      background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.07);
    }
  }
  .sp-lib-title {
    font-size: 1.25rem;
    font-weight: 600;
  }
  .sp-lib-sub {
    font-size: 1.15rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.56));
  }

  /* Activity & Chat */
  .sp-log-head {
    padding-top: 0.6rem;
    padding-bottom: 0.6rem;
  }
  .sp-filter-group {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
  }
  .sp-filter-btn {
    border: 0;
    background: transparent;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.6));
    font-size: 1.15rem;
    font-weight: 600;
    padding: 0.25rem 0.65rem;
    border-radius: var(--base-border-radius, 0.4rem);
    cursor: pointer;
  }
  @media (hover: hover) {
    .sp-filter-btn:hover {
      color: hsl(var(--white-color-hsl, 0, 0%, 100%));
      background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.06);
    }
  }
  .sp-filter-btn.active {
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    background: var(--gray-color-light, #3a3d44);
  }

  .sp-log {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0.9rem 1.4rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .sp-log-empty {
    margin: auto;
    font-size: 1.25rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.5));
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
    font-size: 1.1rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.48));
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .sp-log-user {
    font-weight: 600;
    color: var(--tertiary-color-very-light, #b7d7fd);
    flex-shrink: 0;
  }
  .sp-log-row.own .sp-log-user {
    color: var(--completed-color, #67d453);
  }
  .sp-log-text {
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.92);
  }
  .sp-log-sys {
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.64));
    font-size: 1.2rem;
  }
  .sp-log-sync .sp-log-sys {
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.82);
  }
  .sp-log-ready .sp-log-sys {
    color: var(--completed-color, #67d453);
  }
  .sp-log-unready .sp-log-sys {
    color: var(--danger-ink, hsl(352, 90%, 76%));
  }
  .sp-log-error .sp-log-sys {
    color: var(--danger-ink, hsl(352, 90%, 76%));
  }
  .sp-log-motd .sp-log-sys {
    color: var(--warning-color, #d4b017);
  }

  /* Intentional Footer: neutral Mark ready -> green Ready (never red on a proceeding verb). */
  .sp-footer {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    padding: 0.95rem 1.2rem 1.1rem;
    border-top: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
    background: var(--dark-color-light, #202327);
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
    height: 3.6rem;
    padding: 0 1.2rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    font-size: 1.3rem;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .sp-ready-toggle.not-ready {
    background: var(--dark-color-very-light, #26282e);
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
  }
  .sp-ready-toggle.is-ready {
    background: hsla(var(--completed-hsl, 110deg, 60%, 58%), 0.16);
    color: var(--completed-color, #67d453);
  }
  .sp-ready-toggle:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .sp-action-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 3.6rem;
    height: 3.6rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: var(--dark-color-very-light, #26282e);
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.82);
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .sp-action-btn.active {
    background: var(--gray-color-light, #3a3d44);
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
  }
  @media (hover: hover) {
    .sp-ready-toggle.not-ready:hover:not(:disabled) {
      background: var(--gray-color-light, #3a3d44);
    }
    .sp-ready-toggle.is-ready:hover:not(:disabled) {
      background: hsla(var(--completed-hsl, 110deg, 60%, 58%), 0.24);
    }
    .sp-action-btn:hover:not(:disabled) {
      background: var(--gray-color-light, #3a3d44);
      color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    }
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
    height: 3.6rem;
    flex: 1;
    min-width: 0;
    font-size: 1.3rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background-color: var(--dark-color, #17191c) !important;
    border: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.12) !important;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
  }
  .sp-chat-input:focus {
    border-color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.3) !important;
  }
  .sp-send-btn {
    width: 3.6rem;
    height: 3.6rem;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    background-color: var(--dark-color-very-light, #26282e);
    border: 0 !important;
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.72);
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .sp-send-btn.is-ready {
    background-color: var(--gray-color-light, #3a3d44) !important;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%)) !important;
  }
  .sp-send-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  @media (hover: hover) {
    .sp-inline-btn:hover:not(:disabled),
    .sp-playlist-add-btn:hover:not(:disabled),
    .sp-send-btn:hover:not(:disabled) {
      background: var(--gray-color-light, #3a3d44) !important;
      color: hsl(var(--white-color-hsl, 0, 0%, 100%)) !important;
    }
    .sp-inline-btn.is-ready:hover:not(:disabled),
    .sp-send-btn.is-ready:hover:not(:disabled) {
      background-color: var(--gray-color-light, #3a3d44) !important;
      background-image: linear-gradient(hsla(var(--white-color-hsl, 0, 0%, 100%), 0.1), hsla(var(--white-color-hsl, 0, 0%, 100%), 0.1)) !important;
    }
  }

  /* Android Phone (:root.phone:not(.tv)) touch ergonomics, landscape/portrait safe areas, and log breathing room */
  :global(:root.phone:not(.tv)) .sp-panel {
    padding-top: var(--safe-area-top, 0px);
    padding-right: var(--safe-area-right, 0px);
  }
  @media (max-width: 768px) and (orientation: portrait) {
    :global(:root.phone:not(.tv)) .sp-panel {
      padding-top: 0;
      padding-right: 0;
    }
    :global(:root.phone:not(.tv)) .sp-members {
      max-height: min(11rem, 24vh);
    }
  }
  @media (max-height: 500px) {
    .sp-members {
      max-height: min(10rem, 24vh);
    }
  }
  :global(:root.phone:not(.tv)) .sp-icon-btn {
    width: 40px;
    height: 40px;
  }
  :global(:root.phone:not(.tv)) .sp-footer {
    padding: 10px 12px max(10px, var(--safe-area-bottom, 0px));
  }
  :global(:root.phone:not(.tv)) .sp-ready-toggle,
  :global(:root.phone:not(.tv)) .sp-action-btn,
  :global(:root.phone:not(.tv)) .sp-send-btn {
    height: 42px !important;
    min-height: 42px !important;
  }
  :global(:root.phone:not(.tv)) .sp-action-btn,
  :global(:root.phone:not(.tv)) .sp-send-btn {
    width: 42px;
  }
  :global(:root.phone:not(.tv)) .sp-chat-input {
    height: 42px !important;
    min-height: 42px !important;
    font-size: 16px !important;
  }

  /* Native Android TV focus treatments for Syncplay panel controls & list rows. */
  :global(:root.tv) .sp-panel {
    padding-top: 0;
  }
  :global(:root.tv) .sp-icon-btn:not(.sp-icon-danger):focus,
  :global(:root.tv) .sp-ready-toggle:focus,
  :global(:root.tv) .sp-action-btn:focus,
  :global(:root.tv) .sp-filter-btn:focus,
  :global(:root.tv) .sp-playlist-toggle:focus,
  :global(:root.tv) .sp-peer-open:focus,
  :global(:root.tv) .sp-match-btn:focus,
  :global(:root.tv) .sp-inline-btn:focus,
  :global(:root.tv) .sp-send-btn:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    border-color: transparent !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .sp-chat-input:focus,
  :global(:root.tv) .sp-inline-input:focus,
  :global(:root.tv) .sp-playlist-input:focus,
  :global(:root.tv) .sp-lib-search:focus {
    outline: none !important;
    background-color: rgba(255, 255, 255, 0.28) !important;
    border-color: transparent !important;
    color: #ffffff !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .sp-icon-btn:not(.sp-icon-danger):focus :global(svg),
  :global(:root.tv) .sp-action-btn:focus :global(svg),
  :global(:root.tv) .sp-ready-toggle:focus :global(svg),
  :global(:root.tv) .sp-match-btn:focus :global(svg),
  :global(:root.tv) .sp-send-btn:focus :global(svg) {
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
