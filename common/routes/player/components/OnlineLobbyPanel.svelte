<script>
  import { onDestroy, afterUpdate } from 'svelte'
  import { page } from '@/modules/navigation.js'
  import { files as playerFiles } from '@/components/MediaHandler.svelte'
  import {
    state as lobbyState,
    directShareStatus,
    leaveLobby,
    invite,
    shareLocalVideoInLobby,
    shareCurrentLocalVideoInLobby,
    openLocalVideoInLobby,
    openLocalEpisodeInLobby,
    switchToHostCopyInLobby,
    stopDirectShareInLobby,
    retryDirectShareInLobby
  } from '@/routes/w2g/WatchTogetherPage.svelte'
  import { DIRECT_SHARE_NOTICE_BODY } from '@/modules/w2g/directShare.js'
  import { completedTorrents, seedingTorrents } from '@/modules/torrent.js'
  import { remoteLibraryEpisodes, playRemoteEpisode } from '@/modules/remoteServer/client.js'
  import { offlineEpisodes } from '@/modules/remoteServer/offlineCache.js'
  import { libraryDiskMap } from '@/modules/library/diskMap.js'
  import { mediaCache } from '@/modules/cache.js'
  import { collectLocalEpisodes, findBestLocalMatch, evaluatePeerMismatch } from '@/modules/syncplay/episodeMatch.js'
  import { humanTime } from '@/modules/humanDate.js'
  import {
    LOBBY_HOST_EVENTS,
    isLobbyHost,
    noLobbyHostKnown,
    canMakeLobbyHost,
    peerInitials as initials,
    peerAvatarUrl as avatarUrl,
    openPeerProfile as openProfile
  } from '@/modules/w2g/lobbyUi.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { drawerSlide } from '@/modules/motion.js'
  import {
    drawerSide,
    focusPanelFirstControl,
    restorePanelFocus,
    stopUnlessArrow,
    markSidePanel
  } from '@/modules/player/sidePanel.js'
  import {
    HOST_MARK,
    MAKE_HOST,
    NOT_DOWNLOADED_LINE,
    NOT_DOWNLOADED_BUTTON,
    FINDING_HOST
  } from '@/modules/lobbyHostWords.js'
  import { SendHorizontal, DoorOpen, Link2, ExternalLink, X, FolderOpen, TriangleAlert, RefreshCcw, Library, Film, Play, Search } from 'lucide-svelte'

  export let open = false
  export let miniplayer = false
  export let isFullscreen = false
  export let unreadCount = 0

  let draft = ''
  let chatEl = null
  let panelEl = null
  let lastSeenMsgCount = 0
  let lastScrolledCount = 0
  let hostChanges = 0
  let listening = null
  let previousFocus = null
  let wasOpen = false
  let libraryPickerOpen = false
  let libraryQuery = ''
  let openingLocalFile = false

  function restorePreviousFocus () {
    const target = previousFocus
    previousFocus = null
    restorePanelFocus(target)
  }

  function trackOpenChange (isOpen) {
    if (isOpen && !wasOpen) {
      previousFocus = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
      if (SUPPORTS.isTV || (typeof document !== 'undefined' && document.documentElement?.classList?.contains('gamepad-nav'))) focusPanelFirstControl(panelEl)
    }
    wasOpen = isOpen
  }
  $: trackOpenChange(Boolean(client && !miniplayer && open))

  function closePanel () {
    open = false
    restorePreviousFocus()
  }

  $: client = $lobbyState
  $: peersStore = client?.peers
  $: messagesStore = client?.messages
  $: declinedStore = client?.declinedPick
  $: transportStore = client?.transport
  $: peerFilesStore = client?.peerFiles
  $: hostPickStore = client?.hostPick
  $: useOwnCopyStore = client?.useOwnCopy
  $: peers = peersStore ? $peersStore : {}
  $: messages = messagesStore ? $messagesStore : []
  $: declined = declinedStore ? $declinedStore : null
  $: transportMode = transportStore ? $transportStore : 'connecting'
  $: peerFiles = peerFilesStore ? $peerFilesStore : {}
  $: hostPick = hostPickStore ? $hostPickStore : null
  $: useOwnCopy = useOwnCopyStore ? $useOwnCopyStore : false
  $: transportLabel = transportMode === 'p2p'
    ? 'Peer-to-peer fallback'
    : transportMode === 'connecting'
      ? 'Connecting…'
      : 'Connected'
  $: peerCount = Object.keys(peers).length
  $: isSelfHost = hostChanges >= 0 && client?.isHost === true
  $: canShareLocalFile = !SUPPORTS.isAndroid && isSelfHost
  $: hasOpenLocalFile = Array.isArray($playerFiles) && $playerFiles.some((f) => f?.localFile && f?.url)
  $: activeLocalPath = Array.isArray($playerFiles) ? ($playerFiles.find((f) => f?.localFile)?.path || '') : ''
  $: selfPeerKey = String(client?.self?.id ?? '')
  $: ownFile = peerFiles[selfPeerKey] || null
  $: directStatus = $directShareStatus
  $: directPathLabel = directStatus.role === 'host'
    ? (directStatus.connectedPeers > 0
      ? (directStatus.path === 'relay'
        ? `Sharing · ${directStatus.connectedPeers} via relay`
        : `Sharing · ${directStatus.connectedPeers} connected`)
      : 'Sharing · waiting for peers')
    : directStatus.state === 'available'
      ? 'Using your own copy'
      : directStatus.state === 'connecting'
        ? 'Connecting to host…'
        : directStatus.state === 'connected'
          ? (directStatus.path === 'relay' ? 'Streaming via relay' : 'Direct stream')
          : directStatus.state === 'failed'
            ? 'Direct stream failed'
            : ''
  $: localEpisodes = (open && !miniplayer && client)
    ? (() => {
        const base = collectLocalEpisodes({
          diskMap: $libraryDiskMap,
          completedTorrents: $completedTorrents,
          seedingTorrents: $seedingTorrents,
          mediaCache: $mediaCache
        })
        const seen = new Set(base.map((item) => item.id))
        const extras = []
        for (const rec of Object.values($offlineEpisodes || {})) {
          if (!rec?.id || !rec?.path) continue
          const cid = `offline:${rec.id}`
          if (seen.has(cid)) continue
          seen.add(cid)
          const m = rec.anilistId ? ($mediaCache || {})[rec.anilistId] : null
          extras.push({
            id: cid,
            kind: 'offline',
            name: rec.name || `Episode ${rec.episode ?? ''}`.trim(),
            title: rec.title || m?.title?.userPreferred || m?.title?.english || m?.title?.romaji || '',
            episode: rec.episode != null ? Number(rec.episode) : null,
            mediaId: Number(rec.anilistId) || null,
            size: Number(rec.size) || 0,
            offlineRecord: rec
          })
        }
        for (const ep of ($remoteLibraryEpisodes || [])) {
          if (!ep?.id) continue
          const cid = `remote:${ep.id}`
          if (seen.has(cid)) continue
          seen.add(cid)
          const m = ep.anilistId ? ($mediaCache || {})[ep.anilistId] : null
          extras.push({
            id: cid,
            kind: 'remote',
            name: ep.name || `Episode ${ep.episode ?? ''}`.trim(),
            title: ep.title || m?.title?.userPreferred || m?.title?.english || m?.title?.romaji || '',
            episode: ep.episode != null ? Number(ep.episode) : null,
            mediaId: Number(ep.anilistId) || null,
            size: Number(ep.size) || 0,
            remoteEpisode: ep
          })
        }
        return [...base, ...extras]
      })()
    : []
  $: filteredLibrary = (() => {
    const q = libraryQuery.trim().toLowerCase()
    const list = q
      ? localEpisodes.filter((item) => item.name.toLowerCase().includes(q) || (item.title && item.title.toLowerCase().includes(q)))
      : localEpisodes
    return list.slice(0, 24)
  })()
  $: localMatchForHost = (() => {
    if (!open || miniplayer || !client || isSelfHost || !localEpisodes.length) return null
    const candidates = localEpisodes.filter((item) => item.name !== ownFile?.name && (!activeLocalPath || item.path !== activeLocalPath))
    if (!candidates.length) return null
    const targets = []
    if (directStatus.file?.name) targets.push({ name: directStatus.file.name, size: Number(directStatus.file.size) || 0 })
    if (hostPick?.name) targets.push({ name: hostPick.name, size: 0 })
    for (const [peerId, info] of Object.entries(peerFiles || {})) {
      if (peerId === selfPeerKey || !info?.name) continue
      if (isHost(peerId, hostChanges)) targets.unshift({ name: info.name, size: Number(info.size) || 0 })
      else targets.push({ name: info.name, size: Number(info.size) || 0 })
    }
    for (const target of targets) {
      const hit = findBestLocalMatch(target.name, candidates, target.size)
      if (hit?.candidate) return hit
    }
    return null
  })()

  function peerMismatch (peerId, file, myFile = ownFile) {
    if (!file?.name || !myFile?.name || peerId === selfPeerKey) return { text: '', warn: false }
    return evaluatePeerMismatch({
      user: { name: peerId, file: file.name, duration: Number(file.duration) || 0, size: Number(file.size) || 0 },
      selfUsername: selfPeerKey,
      ownFile: myFile.name,
      ownDuration: Number(myFile.duration) || 0,
      ownSize: Number(myFile.size) || 0
    })
  }

  async function handleOpenOwnFile () {
    if (openingLocalFile) return
    openingLocalFile = true
    try {
      await openLocalVideoInLobby({ navigate: false })
    } finally {
      openingLocalFile = false
    }
  }

  async function handleOpenCandidate (candidate) {
    if (!candidate || openingLocalFile) return
    openingLocalFile = true
    try {
      if (candidate.kind === 'offline' && candidate.offlineRecord) {
        const m = candidate.mediaId ? ($mediaCache || {})[candidate.mediaId] : null
        await playRemoteEpisode(candidate.offlineRecord, { media: m, episode: candidate.episode, navigate: false })
        libraryPickerOpen = false
        return
      }
      if (candidate.kind === 'remote' && candidate.remoteEpisode) {
        const m = candidate.mediaId ? ($mediaCache || {})[candidate.mediaId] : null
        await playRemoteEpisode(candidate.remoteEpisode, { media: m, episode: candidate.episode, navigate: false })
        libraryPickerOpen = false
        return
      }
      const res = await openLocalEpisodeInLobby(candidate, { navigate: false })
      if (res?.ok) libraryPickerOpen = false
    } finally {
      openingLocalFile = false
    }
  }

  async function handleHostShareClick () {
    if (hasOpenLocalFile && directStatus.role !== 'host') {
      await shareCurrentLocalVideoInLobby()
    } else {
      await shareLocalVideoInLobby()
    }
  }

  const hostChanged = () => { hostChanges++ }
  function listenTo (nextClient) {
    if (nextClient === listening) return
    for (const type of LOBBY_HOST_EVENTS) listening?.removeEventListener?.(type, hostChanged)
    listening?.shownInPage?.(false)
    listening = nextClient
    for (const type of LOBBY_HOST_EVENTS) listening?.addEventListener?.(type, hostChanged)
    hostChanges++
    lastSeenMsgCount = 0
    lastScrolledCount = 0
  }
  $: listenTo(client)
  $: listening?.shownInPage?.(open && !miniplayer && $page === page.PLAYER)
  onDestroy(() => listenTo(null))

  $: if (!client && open) open = false
  $: if (!open) {
    lastScrolledCount = 0
    libraryPickerOpen = false
  }
  $: if (open) {
    unreadCount = 0
    lastSeenMsgCount = messages.length
  } else if (client && messages.length > lastSeenMsgCount) {
    const incoming = messages.slice(lastSeenMsgCount).filter((m) => m.type === 'incoming').length
    if (incoming > 0) unreadCount += incoming
    lastSeenMsgCount = messages.length
  }

  afterUpdate(() => {
    if (open && chatEl && messages.length !== lastScrolledCount) {
      lastScrolledCount = messages.length
      chatEl.scrollTop = chatEl.scrollHeight
    }
  })

  const isHost = (peerId, _changes) => isLobbyHost(client, peerId)
  const noHostKnown = (_changes) => noLobbyHostKnown(client)
  const canMakeHost = (peerId, _changes) => canMakeLobbyHost(client, peerId)

  function groupMessages (list) {
    if (!list?.length) return []
    const grouped = []
    for (const { message, user, memberId, type, date } of list.slice(-60)) {
      const senderKey = memberId ?? user?.id
      const last = grouped[grouped.length - 1]
      if (last && last.type === type && last.senderKey === senderKey) {
        last.messages.push(message)
      } else {
        grouped.push({ user, senderKey, messages: [message], type, date })
      }
    }
    return grouped
  }

  function sendMessage () {
    const text = draft.trim()
    if (!text || !client) return
    client.message(text)
    draft = ''
  }

  // Arrow keys go on to the app's remote handler, so a TV remote can leave the chat field and move between the panel's
  // buttons; only a caret move inside typed text keeps them, and on Android never, as everywhere else in the app (look of 3 Dec).
  function onDraftKey (e) {
    stopUnlessArrow(e)
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      closePanel()
    }
  }

  function onPanelKey (e) {
    stopUnlessArrow(e)
    if (e.key === 'Escape') {
      e.preventDefault()
      closePanel()
    }
  }

  function onWindowKey (e) {
    if (e.defaultPrevented) return
    if (typeof document !== 'undefined' && document.querySelector('.menu-layer, .bs-layer:not(.is-closing), .modal-soft, [role="dialog"][aria-modal="true"]')) return
    if (client && open && !miniplayer && e.key === 'Escape') {
      e.preventDefault()
      closePanel()
    }
  }

  function handleLeave () {
    leaveLobby()
    open = false
    if (!Array.isArray($playerFiles) || $playerFiles.length === 0) {
      previousFocus = null
      page.navigateTo(page.WATCH_TOGETHER)
    } else {
      restorePreviousFocus()
    }
  }
</script>

<svelte:window on:keydown={onWindowKey} />

{#if client && !miniplayer && open}
  <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
  <aside
    bind:this={panelEl}
    use:markSidePanel
    class='ol-panel wt-side-panel'
    class:is-fullscreen={isFullscreen}
    aria-label='Watch Together lobby'
    in:drawerSlide={{ side: drawerSide(), duration: 240 }}
    out:drawerSlide={{ side: drawerSide(), duration: 180, out: true }}
    on:click|stopPropagation
    on:dblclick|stopPropagation
    on:wheel|stopPropagation
    on:keydown={onPanelKey}
  >
    <header class='ol-head'>
      <div class='ol-head-info'>
        <div class='ol-title-row'>
          <span class='ol-live-dot' class:is-connecting={transportMode !== 'server'} aria-hidden='true'></span>
          <span class='ol-title text-truncate'>Online lobby</span>
        </div>
        <div class='ol-sub text-truncate' class:is-warn={transportMode !== 'server'}>{transportLabel}</div>
      </div>
      <div class='ol-head-actions'>
        <button type='button' class='ol-icon-btn tv-focus-flat' title='Copy invite link' aria-label='Copy invite link' on:click={invite}>
          <Link2 size='1.5rem' />
        </button>
        <button type='button' class='ol-icon-btn ol-icon-danger tv-focus-danger tv-focus-flat' title='Leave lobby' aria-label='Leave lobby' on:click={handleLeave}>
          <DoorOpen size='1.5rem' />
        </button>
        <button type='button' class='ol-icon-btn tv-focus-flat' title='Close panel' aria-label='Close panel' on:click={closePanel}>
          <X size='1.6rem' />
        </button>
      </div>
    </header>

    <section class='ol-section' aria-label='Lobby members'>
      <div class='ol-section-head'>
        <span>Members <span class='ol-count'>{peerCount}</span></span>
        <div class='ol-head-tools'>
          {#if !SUPPORTS.isAndroid}
            <button type='button' class='ol-small-btn ol-share-btn tv-focus-flat' title='Open your own local video file and stay in sync' disabled={openingLocalFile} on:click={handleOpenOwnFile}>
              <Film size='1.25rem' /><span>Own file</span>
            </button>
          {/if}
          <button type='button' class='ol-small-btn ol-share-btn tv-focus-flat' class:is-active={libraryPickerOpen} title='Pick a local episode from your Library' on:click={() => { libraryPickerOpen = !libraryPickerOpen }}>
            <Library size='1.25rem' /><span>Library</span>
          </button>
          {#if canShareLocalFile}
            <button type='button' class='ol-small-btn ol-share-btn tv-focus-flat' title={hasOpenLocalFile && directStatus.role !== 'host' ? 'Stream your currently open local file to guests' : 'Choose a local file to stream to guests'} on:click={handleHostShareClick}>
              <FolderOpen size='1.25rem' /><span>{hasOpenLocalFile && directStatus.role !== 'host' ? 'Share open' : 'Share'}</span>
            </button>
          {/if}
        </div>
      </div>
      {#if libraryPickerOpen}
        <div class='ol-lib-picker'>
          <div class='ol-lib-search-row'>
            <Search size='1.3rem' class='ol-lib-ico' aria-hidden='true' />
            <input
              type='text'
              class='form-control ol-lib-input tv-focus-input'
              aria-label='Filter Library episodes'
              placeholder='Filter downloaded episodes…'
              bind:value={libraryQuery}
              autocomplete='off'
              on:keydown={stopUnlessArrow}
            />
          </div>
          <div class='ol-lib-list'>
            {#if filteredLibrary.length}
              {#each filteredLibrary as item (item.id)}
                <button type='button' class='ol-lib-row tv-focus-flat' disabled={openingLocalFile} on:click={() => handleOpenCandidate(item)}>
                  <span class='ol-lib-title text-truncate'>
                    {#if item.title}{item.title}{#if item.episode != null} · Ep {item.episode}{/if}{:else}{item.name}{/if}
                  </span>
                  {#if item.title}
                    <span class='ol-lib-sub text-truncate'>{item.name}</span>
                  {/if}
                </button>
              {/each}
            {:else}
              <div class='ol-lib-empty'>{localEpisodes.length ? 'No matching episodes.' : 'No downloaded episodes in Library yet.'}</div>
            {/if}
          </div>
        </div>
      {/if}
      {#if noHostKnown(hostChanges)}
        <div class='ol-status' role='status'>{FINDING_HOST}</div>
      {/if}
      <div class='ol-members'>
        {#each Object.entries(peers) as [peerId, { user }] (peerId)}
          {@const pFile = peerFiles[peerId]}
          {@const mismatch = peerMismatch(peerId, pFile, ownFile)}
          <div class='ol-member'>
            {#if avatarUrl(user)}
              <img class='ol-avatar' src={avatarUrl(user)} alt='' />
            {:else}
              <span class='ol-avatar ol-avatar-fallback'>{initials(user)}</span>
            {/if}
            <div class='ol-member-info'>
              <div class='ol-member-top'>
                <span class='ol-member-name text-truncate'>{user?.name || 'Anonymous'}</span>
                {#if isHost(peerId, hostChanges)}
                  <span class='ol-chip'>{HOST_MARK}</span>
                {/if}
                {#if mismatch.text}
                  <span class='ol-file-tag' class:is-warn={mismatch.warn}>{mismatch.text}</span>
                {/if}
              </div>
              {#if pFile?.name}
                <div class='ol-member-file text-truncate' title={pFile.name}>{pFile.name}</div>
              {/if}
            </div>
            <div class='ol-member-actions'>
              {#if canMakeHost(peerId, hostChanges)}
                <button type='button' class='ol-small-btn tv-focus-flat' on:click={() => client?.makeHost(client.memberIdOf(peerId))}>{MAKE_HOST}</button>
              {/if}
              {#if !SUPPORTS.isTV && user?.name && (user?.avatar?.medium || user?.picture)}
                <button type='button' class='ol-icon-btn ol-icon-sm tv-focus-flat' title='Open profile' aria-label='Open profile' on:click={() => openProfile(user)}>
                  <ExternalLink size='1.35rem' />
                </button>
              {/if}
            </div>
          </div>
        {/each}
      </div>
    </section>

    {#if directStatus.role !== 'idle' && directStatus.file}
      <section class='ol-section ol-direct-box' aria-label='Direct file sharing'>
        <div class='ol-direct-row'>
          <div class='ol-direct-meta'>
            <div class='ol-direct-name text-truncate' title={directStatus.file.name}>{directStatus.file.name}</div>
            <div class='ol-direct-state' class:is-ok={directStatus.state === 'connected' || directStatus.state === 'available' || (directStatus.role === 'host' && directStatus.connectedPeers > 0)} class:is-fail={directStatus.state === 'failed'}>
              {directPathLabel}
            </div>
          </div>
          <div class='ol-direct-actions'>
            {#if directStatus.role === 'host'}
              <button type='button' class='ol-small-btn tv-focus-flat' on:click={stopDirectShareInLobby}>Stop</button>
            {:else if directStatus.state === 'available'}
              <button type='button' class='ol-small-btn ol-share-btn tv-focus-flat' on:click={switchToHostCopyInLobby}>
                <Play size='1.2rem' /><span>Stream host</span>
              </button>
            {:else}
              {#if directStatus.state === 'failed'}
                <button type='button' class='ol-small-btn ol-share-btn tv-focus-flat' on:click={retryDirectShareInLobby}>
                  <RefreshCcw size='1.2rem' /><span>Retry</span>
                </button>
              {/if}
              {#if localMatchForHost}
                <button type='button' class='ol-small-btn ol-share-btn tv-focus-flat' disabled={openingLocalFile} on:click={() => handleOpenCandidate(localMatchForHost.candidate)}>
                  <Play size='1.2rem' /><span>Local copy</span>
                </button>
              {/if}
            {/if}
          </div>
        </div>
        {#if directStatus.error}
          <div class='ol-direct-error' role='alert'>{directStatus.error}</div>
        {/if}
        {#if directStatus.role === 'host' || directStatus.state !== 'available'}
          <div class='ol-direct-notice' role='note'>
            <TriangleAlert size='1.35rem' class='ol-direct-warn-ico' aria-hidden='true' />
            <span>{DIRECT_SHARE_NOTICE_BODY}</span>
          </div>
        {/if}
      </section>
    {:else if !isSelfHost && hostPick?.magnet && useOwnCopy}
      <section class='ol-section ol-direct-box' aria-label='Host media'>
        <div class='ol-direct-row'>
          <div class='ol-direct-meta'>
            <div class='ol-direct-name text-truncate' title={hostPick.name || 'Host episode'}>{hostPick.name || 'Host episode'}</div>
            <div class='ol-direct-state is-ok'>Using your own copy</div>
          </div>
          <div class='ol-direct-actions'>
            <button type='button' class='ol-small-btn ol-share-btn tv-focus-flat' on:click={switchToHostCopyInLobby}>
              <Play size='1.2rem' /><span>Use host's copy</span>
            </button>
          </div>
        </div>
      </section>
    {/if}

    {#if localMatchForHost && (directStatus.role === 'idle' || directStatus.state === 'available')}
      <section class='ol-section ol-direct-box' aria-label='Matching local episode'>
        <div class='ol-direct-row'>
          <div class='ol-direct-meta'>
            <div class='ol-direct-name text-truncate' title={localMatchForHost.candidate.name}>{localMatchForHost.candidate.name}</div>
            <div class='ol-direct-state is-ok'>Matching local copy found</div>
          </div>
          <div class='ol-direct-actions'>
            <button type='button' class='ol-small-btn ol-share-btn tv-focus-flat' disabled={openingLocalFile} on:click={() => handleOpenCandidate(localMatchForHost.candidate)}>
              <Play size='1.2rem' /><span>Use local</span>
            </button>
          </div>
        </div>
      </section>
    {/if}

    <div class='ol-section-head'><span>Chat</span></div>

    <div class='ol-chat-log' bind:this={chatEl}>
      {#if !messages.length}
        <div class='ol-chat-empty'>No messages yet.</div>
      {/if}
      {#each groupMessages(messages) as group, groupIndex (groupIndex)}
        {#if group.type === 'notice'}
          {#each group.messages as line, lineIndex (lineIndex)}
            <div class='ol-notice' role='status'>{line}</div>
          {/each}
        {:else}
          <div class='ol-msg' class:outgoing={group.type === 'outgoing'}>
            {#if avatarUrl(group.user)}
              <img class='ol-avatar ol-avatar-sm' src={avatarUrl(group.user)} alt='' />
            {:else}
              <span class='ol-avatar ol-avatar-sm ol-avatar-fallback'>{initials(group.user)}</span>
            {/if}
            <div class='ol-msg-col'>
              <div class='ol-msg-head'>
                <span class='ol-msg-author'>{group.user?.name || 'Anonymous'}</span>
                <span class='ol-msg-time'>{humanTime(group.date)}</span>
              </div>
              {#each group.messages as text, textIndex (textIndex)}
                <div class='ol-msg-bubble'>{text}</div>
              {/each}
            </div>
          </div>
        {/if}
      {/each}
      {#if declined}
        <div class='ol-declined' role='status'>
          <span>{NOT_DOWNLOADED_LINE}{declined.name ? ` ${declined.name}` : ''}</span>
          <button type='button' class='ol-small-btn tv-focus-flat' on:click={() => client?.downloadDeclined()}>{NOT_DOWNLOADED_BUTTON}</button>
        </div>
      {/if}
    </div>

    <form class='ol-chat-form' on:submit|preventDefault={sendMessage}>
      <input
        type='text'
        class='form-control ol-chat-input tv-focus-input'
        aria-label='Message lobby'
        bind:value={draft}
        maxlength='2048'
        autocomplete='off'
        placeholder='Message lobby…'
        on:keydown={onDraftKey}
      />
      <button type='submit' class='form-control control pointer bg-dark-very-light ol-send-btn tv-focus-flat' class:is-ready={!!draft.trim()} title='Send' aria-label='Send' disabled={!draft.trim()}>
        <SendHorizontal size='1.5rem' />
      </button>
    </form>
  </aside>
{/if}

<style>
  .ol-panel {
    width: 35rem;
    max-width: 42vw;
    min-width: 28rem;
    height: 100%;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    background: var(--dark-color);
    border-left: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    padding-top: var(--titlebar-clearance, 4.2rem);
    color: hsl(var(--white-color-hsl));
    white-space: normal;
    user-select: text;
    cursor: default;
    overflow: hidden;
    z-index: 50;
  }
  .ol-panel.is-fullscreen {
    padding-top: 0;
  }
  /* On a narrow upright screen the panel sits under the video at full width and half the height, so a phone keeps a
     full-width picture (look of 3 Dec). */
  @media (max-width: 768px) and (orientation: portrait) {
    .ol-panel {
      width: 100%;
      max-width: none;
      min-width: 0;
      height: 50%;
      border-left: none;
      border-top: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
      padding-top: 0;
    }
  }
  .ol-panel :global(button:hover),
  .ol-panel :global(input:hover) {
    scale: 1 !important;
  }

  .ol-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    padding: 1rem 1.2rem 1rem 1.4rem;
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    background: var(--dark-color-light);
    flex-shrink: 0;
  }
  .ol-head-info {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .ol-title-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .ol-live-dot {
    width: 0.7rem;
    height: 0.7rem;
    border-radius: 50%;
    background: var(--completed-color);
    flex-shrink: 0;
  }
  .ol-live-dot.is-connecting {
    background: var(--warning-color);
  }
  .ol-title {
    font-size: 1.5rem;
    font-weight: 600;
    line-height: 1.2;
  }
  .ol-sub {
    font-size: 1.2rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.6));
  }
  .ol-sub.is-warn {
    color: var(--warning-color);
  }
  .ol-head-actions {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    flex-shrink: 0;
  }
  .ol-icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 3rem;
    height: 3rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.72);
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .ol-icon-btn.ol-icon-sm {
    width: 2.8rem;
    height: 2.8rem;
  }
  @media (hover: hover) {
    .ol-icon-btn:hover {
      background: hsla(var(--white-color-hsl), 0.08);
      color: hsl(var(--white-color-hsl));
    }
    .ol-icon-btn.ol-icon-danger:hover {
      background: var(--danger-surface-strong);
      color: var(--danger-ink);
    }
  }

  .ol-section {
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    flex-shrink: 0;
  }
  .ol-section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.75rem 1.4rem;
    font-size: 1.25rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.84);
    background: hsla(var(--white-color-hsl), 0.025);
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.07);
    flex-shrink: 0;
  }
  .ol-count {
    font-variant-numeric: tabular-nums;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.6));
    margin-left: 0.35rem;
  }
  .ol-status {
    padding: 0.65rem 1.4rem 0;
    font-size: 1.2rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.6));
  }
  .ol-members {
    max-height: 18rem;
    overflow-y: auto;
  }
  .ol-member {
    display: flex;
    align-items: center;
    gap: 0.85rem;
    padding: 0.8rem 1.4rem;
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.05);
  }
  .ol-member:last-child {
    border-bottom: 0;
  }
  .ol-avatar {
    width: 3rem;
    height: 3rem;
    border-radius: 50%;
    object-fit: cover;
    flex-shrink: 0;
  }
  .ol-avatar-sm {
    width: 2.6rem;
    height: 2.6rem;
  }
  .ol-avatar-fallback {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--dark-color-very-light);
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    font-size: 1.2rem;
    font-weight: 700;
  }
  .ol-member-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .ol-member-top {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    min-width: 0;
  }
  .ol-member-file {
    font-size: 1.12rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.58));
  }
  .ol-file-tag {
    display: inline-block;
    padding: 0.15rem 0.5rem;
    border-radius: var(--base-border-radius, 0.4rem);
    font-size: 1.05rem;
    font-weight: 600;
    line-height: 1.15;
    background: var(--dark-color-very-light);
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.72));
    flex-shrink: 0;
  }
  .ol-file-tag.is-warn {
    color: var(--warning-color);
  }
  .ol-head-tools {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .ol-small-btn.is-active {
    background: var(--gray-color-light);
  }
  .ol-lib-picker {
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
    padding: 0.75rem 1.2rem;
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.07);
    background: var(--dark-color-light);
  }
  .ol-lib-search-row {
    position: relative;
    display: flex;
    align-items: center;
  }
  .ol-lib-search-row :global(.ol-lib-ico) {
    position: absolute;
    left: 0.85rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.55));
    pointer-events: none;
  }
  .ol-lib-input {
    width: 100%;
    height: 3.2rem;
    padding: 0 0.85rem 0 2.8rem;
    font-size: 1.25rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background-color: var(--dark-color) !important;
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.12) !important;
    color: hsl(var(--white-color-hsl));
  }
  .ol-lib-list {
    max-height: 14rem;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .ol-lib-row {
    width: 100%;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.15rem;
    padding: 0.55rem 0.75rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
    text-align: left;
    cursor: pointer;
  }
  @media (hover: hover) {
    .ol-lib-row:hover:not(:disabled) {
      background: var(--gray-color-light);
    }
  }
  .ol-lib-title {
    width: 100%;
    font-size: 1.22rem;
    font-weight: 600;
  }
  .ol-lib-sub {
    width: 100%;
    font-size: 1.08rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.58));
  }
  .ol-lib-empty {
    padding: 0.65rem 0.4rem;
    font-size: 1.18rem;
    text-align: center;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.55));
  }
  .ol-member-name {
    font-size: 1.3rem;
    font-weight: 600;
  }
  .ol-chip {
    display: inline-block;
    padding: 0.2rem 0.55rem;
    border-radius: 0.3rem;
    font-size: 1.1rem;
    font-weight: 600;
    line-height: 1.15;
    background: hsla(var(--tertiary-color-hsl), 0.18);
    color: var(--tertiary-color-very-light);
    flex-shrink: 0;
  }
  .ol-member-actions {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    flex-shrink: 0;
  }
  .ol-small-btn {
    height: 2.8rem;
    padding: 0 0.85rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
    font-size: 1.15rem;
    font-weight: 600;
    cursor: pointer;
  }
  .ol-share-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
  }
  .ol-direct-box {
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
    padding: 0.85rem 1.4rem;
    background: var(--dark-color-light);
  }
  .ol-direct-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    min-width: 0;
  }
  .ol-direct-meta {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .ol-direct-name {
    font-size: 1.25rem;
    font-weight: 600;
    color: hsl(var(--white-color-hsl));
  }
  .ol-direct-state {
    font-size: 1.15rem;
    color: var(--warning-color);
  }
  .ol-direct-state.is-ok {
    color: var(--completed-color);
  }
  .ol-direct-state.is-fail {
    color: var(--danger-ink);
  }
  .ol-direct-actions {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .ol-direct-error {
    font-size: 1.15rem;
    line-height: 1.35;
    color: var(--danger-ink);
  }
  .ol-direct-notice {
    display: flex;
    align-items: flex-start;
    gap: 0.55rem;
    padding: 0.65rem 0.8rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    font-size: 1.12rem;
    line-height: 1.4;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.72));
  }
  .ol-direct-notice :global(.ol-direct-warn-ico) {
    flex-shrink: 0;
    margin-top: 0.1rem;
    color: var(--warning-color);
  }
  @media (hover: hover) {
    .ol-small-btn:hover {
      background: var(--gray-color-light);
    }
  }

  .ol-chat-log {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 1rem 1.4rem;
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
  }
  .ol-chat-empty {
    margin: auto;
    max-width: 24rem;
    text-align: center;
    font-size: 1.25rem;
    line-height: 1.45;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.55));
  }
  .ol-notice {
    text-align: center;
    font-size: 1.2rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.58));
    padding: 0.2rem 0.6rem;
  }
  .ol-msg {
    display: flex;
    align-items: flex-end;
    gap: 0.75rem;
  }
  .ol-msg.outgoing {
    flex-direction: row-reverse;
  }
  .ol-msg-col {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.3rem;
    max-width: 82%;
    min-width: 0;
  }
  .ol-msg.outgoing .ol-msg-col {
    align-items: flex-end;
  }
  .ol-msg-head {
    display: flex;
    align-items: baseline;
    gap: 0.55rem;
    padding: 0 0.2rem;
  }
  .ol-msg-author {
    font-size: 1.2rem;
    font-weight: 600;
  }
  .ol-msg-time {
    font-size: 1.1rem;
    font-variant-numeric: tabular-nums;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.52));
  }
  .ol-msg-bubble {
    padding: 0.6rem 0.95rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    font-size: 1.28rem;
    line-height: 1.4;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .ol-msg.outgoing .ol-msg-bubble {
    background: var(--gray-color-light);
    border: 0;
    color: hsl(var(--white-color-hsl));
  }
  .ol-declined {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    padding: 0.75rem 1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    font-size: 1.2rem;
    color: hsla(var(--white-color-hsl), 0.84);
  }

  .ol-chat-form {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    padding: 0.95rem 1.2rem 1.1rem;
    border-top: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    background: var(--dark-color-light);
    flex-shrink: 0;
  }
  .ol-chat-input {
    height: 3.6rem;
    flex: 1;
    min-width: 0;
    font-size: 1.3rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background-color: var(--dark-color) !important;
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.12) !important;
    color: hsl(var(--white-color-hsl));
  }
  .ol-chat-input:focus {
    border-color: hsla(var(--white-color-hsl), 0.3) !important;
  }
  .ol-send-btn {
    width: 3.6rem;
    height: 3.6rem;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    background-color: var(--dark-color-very-light);
    border: 0 !important;
    color: hsla(var(--white-color-hsl), 0.72);
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .ol-send-btn.is-ready {
    background-color: var(--gray-color-light) !important;
    color: hsl(var(--white-color-hsl)) !important;
  }
  .ol-send-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  @media (hover: hover) {
    :global(:root:not(.tv):not(.gamepad-nav)) .ol-send-btn:hover:not(:disabled) {
      background-color: var(--gray-color-light) !important;
      color: hsl(var(--white-color-hsl)) !important;
    }
    :global(:root:not(.tv):not(.gamepad-nav)) .ol-send-btn.is-ready:hover:not(:disabled) {
      background-image: linear-gradient(hsla(var(--white-color-hsl), 0.1), hsla(var(--white-color-hsl), 0.1)) !important;
    }
  }

  /* Android Phone (:root.phone:not(.tv)) touch ergonomics, landscape/portrait safe areas, and chat breathing room */
  :global(:root.phone:not(.tv)) .ol-panel {
    padding-top: var(--safe-area-top, 0px);
    padding-right: var(--safe-area-right, 0px);
  }
  @media (max-width: 768px) and (orientation: portrait) {
    :global(:root.phone:not(.tv)) .ol-panel {
      padding-top: 0;
      padding-right: 0;
      overflow-y: auto;
    }
    :global(:root.phone:not(.tv)) .ol-members {
      max-height: min(10rem, 22vh);
    }
    :global(:root.phone:not(.tv)) .ol-lib-list {
      max-height: 96px;
    }
    :global(:root.phone:not(.tv)) .ol-chat-log {
      min-height: 96px;
    }
  }
  @media (max-height: 500px) {
    .ol-panel {
      overflow-y: auto;
    }
    .ol-members {
      max-height: min(9rem, 22vh);
    }
    .ol-lib-list {
      max-height: 92px;
    }
    .ol-chat-log {
      min-height: 92px;
    }
  }
  :global(:root.phone:not(.tv)) .ol-icon-btn {
    width: 40px;
    height: 40px;
  }
  :global(:root.phone:not(.tv)) .ol-icon-btn.ol-icon-sm {
    width: 36px;
    height: 36px;
  }
  :global(:root.phone:not(.tv)) .ol-small-btn {
    height: 36px;
    padding: 0 12px;
    font-size: 13px;
  }
  :global(:root.phone:not(.tv)) .ol-chat-form {
    padding: 10px 12px max(10px, var(--safe-area-bottom, 0px));
  }
  :global(:root.phone:not(.tv)) .ol-chat-input {
    height: 42px !important;
    min-height: 42px !important;
    font-size: 16px !important;
  }
  :global(:root.phone:not(.tv)) .ol-lib-input {
    height: 38px !important;
    min-height: 38px !important;
    font-size: 15px !important;
  }
  :global(:root.phone:not(.tv)) .ol-lib-row {
    min-height: 40px;
    padding: 8px 10px;
  }
  :global(:root.phone:not(.tv)) .ol-member-file,
  :global(:root.phone:not(.tv)) .ol-file-tag {
    font-size: 11.5px;
  }
  :global(:root.phone:not(.tv)) .ol-title {
    font-size: 15px;
  }
  :global(:root.phone:not(.tv)) .ol-sub,
  :global(:root.phone:not(.tv)) .ol-chip,
  :global(:root.phone:not(.tv)) .ol-msg-time,
  :global(:root.phone:not(.tv)) .ol-notice,
  :global(:root.phone:not(.tv)) .ol-status {
    font-size: 12px;
  }
  :global(:root.phone:not(.tv)) .ol-section-head,
  :global(:root.phone:not(.tv)) .ol-member-name,
  :global(:root.phone:not(.tv)) .ol-msg-author,
  :global(:root.phone:not(.tv)) .ol-msg-bubble,
  :global(:root.phone:not(.tv)) .ol-chat-empty,
  :global(:root.phone:not(.tv)) .ol-declined {
    font-size: 13.5px;
  }
  :global(:root.phone:not(.tv)) .ol-send-btn {
    width: 42px;
    height: 42px !important;
    min-height: 42px !important;
  }

  /* Native Android TV layout override (focus styling comes from shared .tv-focus-* classes in common/styles/platforms.css). */
  :global(:root.tv) .ol-panel {
    padding-top: 0;
  }
</style>
