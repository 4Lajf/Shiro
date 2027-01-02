<script>
  import { onDestroy, tick } from 'svelte'
  import { toast } from 'svelte-sonner'
  import { ChevronUp, ChevronRight, RefreshCw, Play, Pause, Power, Monitor, Server, Download, Trash2, Check, Search, X } from 'lucide-svelte'
  import Spinner from '@/components/Spinner.svelte'
  import { fastPrettyBytes } from '@/modules/util.js'
  import { formatBytes } from '@/modules/library/storage.js'
  import { prefersReducedMotion } from '@/modules/motion.js'
  import { settings } from '@/modules/settings.js'
  import { shownByAdult } from '@/modules/anime/adultContent.js'
  import { percentDone } from './downloadWords.js'
  import { mediaCache } from '@/modules/cache.js'
  import { askConfirm } from '@/modules/confirmDialog.js'
  import { page, registerBackOverlay } from '@/modules/navigation.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { openWindow } from '@/modules/lib/dpadNavigate.js'
  import { escapePopover } from '@/modules/lib/popover.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { formatRemoteItem, groupRemoteEpisodes } from '@/modules/remoteServer/displayLabel.js'
  import {
    remoteServerConfig,
    remoteServerEnabled,
    remoteServerLabel,
    remoteServerState,
    remoteServerNetworkAccess,
    remoteEventsConnected,
    remoteLibraryEpisodes,
    remoteActiveDownloads,
    refreshRemoteLibrary,
    playRemoteEpisode,
    deleteRemoteEpisode,
    controlRemoteDownload
  } from '@/modules/remoteServer/client.js'
  import { remoteServerConfigured } from '@/modules/remoteServer/protocol.js'
  import { startRemoteShiro, wakeRemoteHostPc } from '@/modules/remoteServer/wakeActions.js'
  import {
    isOfflineCacheSupported,
    offlineEpisodes,
    offlineDownloads,
    saveRemoteEpisodeOffline,
    removeOfflineEpisode,
    cancelOfflineDownload,
    cancelAllOfflineDownloads,
    clearAllOfflineEpisodes
  } from '@/modules/remoteServer/offlineCache.js'
  import { cutText } from '@/modules/lib/cutText.js'

  const INITIAL_GROUP_LIMIT = 25
  const GROUP_STEP = 25
  const INITIAL_EP_LIMIT = 24

  let expanded = false
  let refreshing = false
  let startingApp = false
  let waking = false
  let savedFilter = ''
  let groupLimit = INITIAL_GROUP_LIMIT
  /** @type {Record<string, boolean>} */
  let openGroups = {}
  /** @type {Record<string, boolean>} */
  let fullGroups = {}
  /** @type {HTMLElement | null} */
  let drawerEl = null
  /** @type {HTMLButtonElement | null} */
  let toggleBtnEl = null
  let unregBack = null

  // Smooth CSS grid-row shell & panel lifecycles:
  // - On route changes (e.g. Library -> Home or Home -> Library), mount/unmount synchronously in lockstep with
  //   DownloadDrawer so strips never linger, clip, or reflow the incoming page during heavy mobile route mounts.
  // - On in-place show/hide (same route, e.g. folding on Home when nothing is downloading), glide smoothly via
  //   grid-template-rows and unmount on `transitionend` (with a safety fallback) instead of snapping off abruptly.
  let mountedVisible = false
  let shellOpen = false
  let panelMounted = false
  let panelOpen = false
  /** @type {HTMLElement | null} */
  let shellEl = null
  let hideShellTimer = null
  let hidePanelTimer = null
  let openFrameA = null
  let openFrameB = null
  let panelFrameA = null
  let panelFrameB = null
  let lastShellPage = null

  function clearShellTimers () {
    if (hideShellTimer) { clearTimeout(hideShellTimer); hideShellTimer = null }
    if (openFrameA != null && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(openFrameA); openFrameA = null }
    if (openFrameB != null && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(openFrameB); openFrameB = null }
  }

  function clearPanelTimers () {
    if (hidePanelTimer) { clearTimeout(hidePanelTimer); hidePanelTimer = null }
    if (panelFrameA != null && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(panelFrameA); panelFrameA = null }
    if (panelFrameB != null && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(panelFrameB); panelFrameB = null }
  }

  function onShellTransitionEnd (/** @type {TransitionEvent} */ e) {
    if (e.target !== shellEl || e.propertyName !== 'grid-template-rows') return
    if (!showDrawer && !shellOpen && mountedVisible) {
      clearShellTimers()
      clearPanelTimers()
      mountedVisible = false
      panelOpen = false
      panelMounted = false
    }
  }

  function instantMotion () {
    return SUPPORTS.isTV || prefersReducedMotion()
  }

  function hasOverlayAbove () {
    const topWin = openWindow()
    return !!(topWin && (!drawerEl || !drawerEl.contains(topWin)))
  }

  function collapse () {
    const hadFocus = !!(drawerEl && document.activeElement && drawerEl.contains(document.activeElement) && document.activeElement !== toggleBtnEl)
    expanded = false
    if (hadFocus) {
      tick().then(() => {
        if (toggleBtnEl?.isConnected && shellOpen) toggleBtnEl.focus({ preventScroll: true })
      })
    }
  }

  function onWindowKey (/** @type {KeyboardEvent} */ e) {
    if (!expanded || e.key !== 'Escape' || e.defaultPrevented) return
    if (escapePopover()) {
      e.preventDefault()
      e.stopImmediatePropagation()
      return
    }
    if (hasOverlayAbove()) return
    e.preventDefault()
    e.stopImmediatePropagation()
    collapse()
  }

  $: activeList = $remoteActiveDownloads || []
  $: offlineQueueList = Object.values($offlineDownloads || {})
  $: offlineSavedList = Object.values($offlineEpisodes || {})
  $: offlineUsedBytes = offlineSavedList.reduce((sum, r) => sum + (Number(r?.size) || 0), 0)
  $: offlineCapGb = Math.max(1, Math.min(100, Number($settings?.offlineMaxGb) || 5))
  $: offlineCapBytes = offlineCapGb * 1024 * 1024 * 1024
  $: offlineUsedPct = Math.min(100, Math.round((offlineUsedBytes / Math.max(1, offlineCapBytes)) * 100))

  $: visibleSaved = shownByAdult($remoteLibraryEpisodes, $settings.adult, (ep) => $mediaCache?.[ep?.anilistId])
  $: totalSavedCount = visibleSaved.length
  $: showFilterBar = totalSavedCount > 8
  $: groupedSaved = groupRemoteEpisodes(visibleSaved, $mediaCache, { query: savedFilter })
  $: shownGroups = groupedSaved.slice(0, groupLimit)
  $: remainingGroups = Math.max(0, groupedSaved.length - shownGroups.length)
  $: filtering = savedFilter.trim().length > 0

  $: label = $remoteServerLabel || 'PC'
  $: serverKind = $remoteServerState?.serverKind || ''
  $: isPcHost = !serverKind || serverKind === 'shiro-pc'
  $: cfg = $remoteServerConfig
  $: netAccess = $remoteServerNetworkAccess
  $: configured = remoteServerConfigured(cfg)
  $: canWakeNow = Boolean((cfg?.mac && netAccess?.canLocalWol) || (cfg?.wakeUrl && netAccess?.canRemoteWake))
  $: connected = $remoteServerState?.status === 'connected'
  $: standby = $remoteServerState?.status === 'standby'
  $: checking = $remoteServerState?.status === 'checking'
  $: away = $remoteServerState?.status === 'away'
  $: awayReason = $remoteServerState?.awayReason || ''
  $: showStandbyAction = configured && !netAccess?.away && standby
  $: showWakeAction = !showStandbyAction && configured && canWakeNow && !netAccess?.away && !away && ($remoteServerState?.status === 'error' || (checking && !$remoteEventsConnected))
  $: statusText = connected ? 'Online' : (standby ? 'Shiro closed' : (checking ? 'Connecting' : (away ? 'Not on Wi-Fi' : 'Offline')))
  $: canDeleteRemote = Boolean($remoteServerState?.capabilities?.delete)
  $: canControlDownloads = Boolean($remoteServerState?.capabilities?.downloadControl)
  const canCacheOffline = isOfflineCacheSupported()

  let prevOnLibrary = false
  $: onLibrary = $page === page.TORRENT_MANAGER
  $: hiddenRoute = $page === page.PLAYER || $page === page.SETTINGS
  $: {
    if (prevOnLibrary && !onLibrary && expanded) {
      expanded = false
    }
    prevOnLibrary = onLibrary
  }
  $: if (!expanded && (savedFilter || groupLimit !== INITIAL_GROUP_LIMIT)) {
    savedFilter = ''
    groupLimit = INITIAL_GROUP_LIMIT
  }
  $: hasActiveTransfer = activeList.length > 0 || offlineQueueList.length > 0
  // Keep the idle PC connection bar off Home, Search, Schedule, Watch Together, and Settings (Settings > Client shows full status).
  $: showDrawer = $remoteServerEnabled && !hiddenRoute && (
    hasActiveTransfer ||
    expanded ||
    (onLibrary && (!$phoneLayout || connected || showStandbyAction || showWakeAction || offlineSavedList.length > 0))
  )
  $: if (!showDrawer && expanded) {
    collapse()
  }
  $: {
    const routeChanged = lastShellPage !== null && lastShellPage !== $page
    lastShellPage = $page
    if (showDrawer) {
      clearShellTimers()
      if (!mountedVisible) {
        mountedVisible = true
        if (routeChanged || instantMotion() || typeof requestAnimationFrame !== 'function') {
          shellOpen = true
        } else {
          shellOpen = false
          openFrameA = requestAnimationFrame(() => {
            openFrameA = null
            openFrameB = requestAnimationFrame(() => {
              openFrameB = null
              if (showDrawer) shellOpen = true
            })
          })
        }
      } else {
        shellOpen = true
      }
    } else if (mountedVisible) {
      clearShellTimers()
      if (routeChanged || instantMotion()) {
        clearPanelTimers()
        shellOpen = false
        mountedVisible = false
        panelOpen = false
        panelMounted = false
      } else {
        shellOpen = false
        hideShellTimer = setTimeout(() => {
          hideShellTimer = null
          if (!showDrawer) {
            clearPanelTimers()
            mountedVisible = false
            panelOpen = false
            panelMounted = false
          }
        }, 550)
      }
    }
  }
  $: {
    if (expanded) {
      clearPanelTimers()
      if (!panelMounted) {
        panelMounted = true
        if (instantMotion()) {
          panelOpen = true
        } else if (typeof requestAnimationFrame === 'function') {
          panelOpen = false
          panelFrameA = requestAnimationFrame(() => {
            panelFrameA = null
            panelFrameB = requestAnimationFrame(() => {
              panelFrameB = null
              if (expanded) panelOpen = true
            })
          })
        } else {
          panelOpen = true
        }
      } else {
        panelOpen = true
      }
    } else if (panelMounted) {
      clearPanelTimers()
      if (!mountedVisible || instantMotion()) {
        panelOpen = false
        panelMounted = false
      } else {
        panelOpen = false
        hidePanelTimer = setTimeout(() => {
          hidePanelTimer = null
          if (!expanded) panelMounted = false
        }, 320)
      }
    }
  }
  $: if (expanded && !unregBack) {
    unregBack = registerBackOverlay(() => {
      if (hasOverlayAbove()) return false
      collapse()
      return true
    })
  } else if (!expanded && unregBack) {
    unregBack()
    unregBack = null
  }

  onDestroy(() => {
    clearShellTimers()
    clearPanelTimers()
    unregBack?.()
    unregBack = null
  })

  function toggleGroup (key) {
    openGroups = { ...openGroups, [key]: !openGroups[key] }
  }

  function showAllInGroup (key) {
    fullGroups = { ...fullGroups, [key]: true }
  }

  async function handleRemoteDownloadAction (dl, action) {
    if (!dl?.hash) return
    if (action === 'cancel') {
      const info = formatRemoteItem(dl, $mediaCache)
      const ok = await askConfirm({
        title: `Cancel download on ${label}?`,
        messageParts: [
          { text: 'Stop and remove ' },
          { text: info.fullLabel, bold: true },
          { text: ` from ${label}'s download queue?` }
        ],
        confirmLabel: 'Cancel download',
        cancelLabel: 'Keep',
        danger: true
      })
      if (!ok) return
    }
    const res = await controlRemoteDownload(dl.hash, action)
    if (!res?.ok) {
      toast.error('Could not update download', { description: res?.error || `Could not reach ${label}.` })
    }
  }

  async function handleDeleteRemote (ep) {
    const info = formatRemoteItem(ep, $mediaCache)
    const ok = await askConfirm({
      title: `Delete from ${label}?`,
      messageParts: [
        { text: 'Remove ' },
        { text: info.fullLabel, bold: true },
        { text: ` permanently from ${label}?` }
      ],
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true
    })
    if (ok) await deleteRemoteEpisode(ep.id)
  }

  async function toggleOffline (ep) {
    if ($offlineEpisodes?.[ep.id]) {
      await removeOfflineEpisode(ep.id)
    } else {
      const info = formatRemoteItem(ep, $mediaCache)
      await saveRemoteEpisodeOffline(ep, { title: info.fullLabel })
    }
  }

  async function refresh () {
    if (refreshing) return
    refreshing = true
    try {
      await refreshRemoteLibrary({ quiet: false })
    } finally {
      refreshing = false
    }
  }

  async function handleStartShiro () {
    if (startingApp) return
    startingApp = true
    try {
      await startRemoteShiro()
    } finally {
      startingApp = false
    }
  }

  async function handleWakePc () {
    if (waking) return
    waking = true
    try {
      await wakeRemoteHostPc(label)
    } finally {
      waking = false
    }
  }

  async function playSaved (ep) {
    const media = ep?.anilistId ? ($mediaCache?.[ep.anilistId] || null) : null
    expanded = false
    await playRemoteEpisode(ep, { media, episode: ep.episode, navigate: true })
  }
</script>

<svelte:window on:keydown|capture={onWindowKey} />
{#if mountedVisible}
  <div class='remote-shell' class:open={shellOpen} aria-hidden={!shellOpen} bind:this={shellEl} on:transitionend={onShellTransitionEnd}>
    <div class='remote-shell-inner'>
      <section class='remote-drawer' class:expanded bind:this={drawerEl} aria-label='Downloads on {label}'>
        <div class='remote-bar'>
          <button data-focus-tier='row'
            type='button'
            bind:this={toggleBtnEl}
            class='remote-bar-toggle'
            aria-expanded={expanded}
            on:click={() => { if (expanded) collapse(); else expanded = true }}
          >
            {#if isPcHost}
              <Monitor size='1.6rem' class='remote-host-icon flex-shrink-0' />
            {:else}
              <Server size='1.6rem' class='remote-host-icon flex-shrink-0' />
            {/if}
            <span class='remote-bar-title'>
              <span class='remote-bar-name text-truncate' use:cutText>{label}</span>
              <span
                class='remote-status-dot'
                class:is-online={connected}
                class:is-standby={standby}
                class:is-checking={checking}
                class:is-away={away}
                aria-label={statusText}
              />
              <span class='remote-bar-summary' use:cutText>
                {#if !connected}
                  {#if standby}
                    Shiro closed{#if offlineSavedList.length} · {offlineSavedList.length} offline{/if}
                  {:else if offlineSavedList.length}
                    {offlineSavedList.length} offline
                  {:else if away}
                    Not on Wi-Fi
                  {:else}
                    {checking ? 'Connecting…' : 'Offline'}
                  {/if}
                {:else if activeList.length}
                  {activeList.length} downloading{#if totalSavedCount} · {totalSavedCount} saved{/if}
                {:else if totalSavedCount}
                  {totalSavedCount} saved
                {:else}
                  0 downloads
                {/if}
              </span>
            </span>
            <span class='remote-chev-wrap flex-shrink-0 ml-auto d-inline-flex' class:rotated={expanded} aria-hidden='true'>
              <ChevronUp size='1.8rem' />
            </span>
          </button>
          {#if showStandbyAction}
            <button data-focus-tier='cta'
              type='button'
              class='ui-btn ui-btn-primary ui-btn-sm remote-bar-power'
              disabled={startingApp}
              on:click={handleStartShiro}
            >
              <Play size='1.35rem' fill='currentColor' />
              <span>{startingApp ? 'Starting…' : 'Start Shiro'}</span>
            </button>
          {:else if showWakeAction}
            <button data-focus-tier='pill'
              type='button'
              class='ui-btn ui-btn-quiet ui-btn-sm remote-bar-power'
              disabled={waking}
              on:click={handleWakePc}
            >
              <Power size='1.35rem' />
              <span>{waking ? 'Waking…' : 'Wake PC'}</span>
            </button>
          {/if}
          <button data-focus-tier='pill'
            type='button'
            class='ui-btn ui-btn-quiet ui-btn-icon remote-bar-refresh'
            aria-label='Refresh remote downloads'
            disabled={!SUPPORTS.isTV && refreshing}
            aria-disabled={refreshing}
            on:click={refresh}
          >
            {#if refreshing}
              <Spinner size='1.55rem' />
            {:else}
              <RefreshCw size='1.55rem' />
            {/if}
          </button>
        </div>

        <div class='remote-panel-wrap' class:open={panelOpen} aria-hidden={!panelOpen}>
          <div class='remote-panel-inner'>
            {#if panelMounted}
              <div class='remote-panel'>
                {#if canCacheOffline && (offlineQueueList.length > 0 || offlineSavedList.length > 0)}
                  <div class='remote-group'>
                    <div class='remote-group-head justify-content-between'>
                      <span>Offline cache · {formatBytes(offlineUsedBytes)} / {offlineCapGb} GB ({offlineSavedList.length})</span>
                      <div class='remote-head-actions'>
                        {#if offlineQueueList.length > 1}
                          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm remote-head-btn' on:click={cancelAllOfflineDownloads}>Cancel all</button>
                        {/if}
                        {#if offlineSavedList.length > 0}
                          <button type='button' data-focus-tier='danger' class='ui-btn ui-btn-danger-quiet ui-btn-sm remote-head-btn is-danger' on:click={async () => {
                            const ok = await askConfirm({ title: 'Clear offline cache?', message: `Delete all ${offlineSavedList.length} offline episodes from this device?`, confirmLabel: 'Clear', cancelLabel: 'Cancel', danger: true })
                            if (ok) await clearAllOfflineEpisodes()
                          }}>Clear</button>
                        {/if}
                      </div>
                    </div>
                    <div class='remote-progress-track'>
                      <div class='remote-progress-fill' style='width: {offlineUsedPct}%'></div>
                    </div>
                    {#each offlineQueueList as q (q.id)}
                      {@const pct = percentDone(q.progress)}
                      {@const qInfo = formatRemoteItem(q, $mediaCache)}
                      <div class='remote-row remote-dl-row'>
                        <div class='remote-row-info mw-0 flex-1'>
                          <div class='remote-dl-top'>
                            <span class='remote-row-name text-truncate flex-1' use:cutText={'.remote-dl-row'}>Saving: {qInfo.title}</span>
                            {#if qInfo.epLabel}
                              <span class='remote-row-ep flex-shrink-0'>{qInfo.epLabel}</span>
                            {/if}
                          </div>
                          <div class='remote-dl-sub'>
                            <div class='remote-progress-track flex-1'>
                              <div class='remote-progress-fill' style='width: {pct}%'></div>
                            </div>
                            <span class='remote-row-meta flex-shrink-0'>{pct}%</span>
                          </div>
                        </div>
                        <button data-focus-tier='danger' type='button' class='ui-btn ui-btn-danger-quiet ui-btn-icon remote-action-btn remote-action-danger' title='Cancel transfer' aria-label='Cancel transfer' on:click={() => cancelOfflineDownload(q.id)}>
                          <X size='1.45rem' />
                        </button>
                      </div>
                    {/each}
                  </div>
                {/if}
                {#if away}
                  <div class='remote-empty text-muted'>
                    {awayReason === 'cellular_tailscale_off'
                      ? `You are on mobile data. Connect to home Wi-Fi or turn on Tailscale to reach ${label}.`
                      : `You are on mobile data. Connect to home Wi-Fi to reach ${label}.`}
                  </div>
                {/if}
                {#if activeList.length}
                  <div class='remote-group'>
                    <div class='remote-group-head'>
                      <span>Downloading on {label}</span>
                    </div>
                    {#each activeList as dl (dl.id || dl.hash || dl.name)}
                      {@const pct = percentDone(dl.progress)}
                      {@const isPaused = dl.status === 'paused'}
                      {@const dlInfo = formatRemoteItem(dl, $mediaCache)}
                      <div class='remote-row remote-dl-row'>
                        <div class='remote-row-info mw-0 flex-1'>
                          <div class='remote-dl-top'>
                            <span class='remote-row-name text-truncate flex-1' use:cutText={'.remote-dl-row'}>{dlInfo.title}</span>
                            {#if dlInfo.epLabel}
                              <span class='remote-row-ep flex-shrink-0'>{dlInfo.epLabel}</span>
                            {/if}
                          </div>
                          <div class='remote-dl-sub'>
                            <div class='remote-progress-track flex-1'>
                              <div class='remote-progress-fill' style='width: {pct}%'></div>
                            </div>
                            <span class='remote-row-meta flex-shrink-0'>
                              {isPaused ? 'Paused' : `${pct}%`}{#if !isPaused && dl.speed > 0} · {fastPrettyBytes(dl.speed)}/s{/if}
                            </span>
                          </div>
                        </div>
                        {#if canControlDownloads && dl.hash}
                          {#if dl.canPause !== false}
                          <button data-focus-tier='pill'
                            type='button'
                            class='ui-btn ui-btn-quiet ui-btn-icon remote-action-btn'
                            title={isPaused ? `Resume download on ${label}` : `Pause download on ${label}`}
                            aria-label={isPaused ? 'Resume download' : 'Pause download'}
                            on:click={() => handleRemoteDownloadAction(dl, isPaused ? 'resume' : 'pause')}
                          >
                            {#if isPaused}<Play size='1.35rem' fill='currentColor' strokeWidth={0} />{:else}<Pause size='1.35rem' />{/if}
                          </button>
                          {/if}
                          <button data-focus-tier='danger'
                            type='button'
                            class='ui-btn ui-btn-danger-quiet ui-btn-icon remote-action-btn remote-action-danger'
                            title={`Cancel download on ${label}`}
                            aria-label='Cancel download'
                            on:click={() => handleRemoteDownloadAction(dl, 'cancel')}
                          >
                            <X size='1.45rem' />
                          </button>
                        {/if}
                      </div>
                    {/each}
                  </div>
                {/if}

                {#if totalSavedCount}
                  <div class='remote-group'>
                    <div class='remote-group-head justify-content-between'>
                      <span>Ready to stream from {label}</span>
                      {#if totalSavedCount > 8}
                        <span class='remote-group-count'>{totalSavedCount}</span>
                      {/if}
                    </div>
                    {#if showFilterBar}
                      <div class='remote-filter-wrap'>
                        <Search size='1.45rem' class='remote-filter-icon' aria-hidden='true' />
                        <input
                          type='search'
                          class='ui-input remote-filter-input'
                          placeholder='Filter saved episodes…'
                          autocomplete='off'
                          spellcheck='false'
                          bind:value={savedFilter}
                        />
                        {#if savedFilter}
                          <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon remote-filter-clear' aria-label='Clear filter' on:click={() => { savedFilter = '' }}>
                            <X size='1.35rem' />
                          </button>
                        {/if}
                      </div>
                    {/if}

                    {#if shownGroups.length}
                      {#each shownGroups as group (group.key)}
                        {#if group.episodes.length === 1}
                          {@const item = group.episodes[0]}
                          {@const ep = item.ep}
                          {@const isSavedOffline = Boolean($offlineEpisodes?.[ep.id])}
                          {@const offlineDl = $offlineDownloads?.[ep.id]}
                          <div class='remote-row-wrap'>
                            <button data-focus-tier='row' type='button' class='remote-row remote-row-btn flex-1 mw-0' on:click={() => playSaved(ep)}>
                              <Play size='1.25rem' fill='currentColor' strokeWidth={0} class='remote-play-icon flex-shrink-0' />
                              <span class='remote-row-name text-truncate flex-1' use:cutText>{item.title}</span>
                              {#if item.epLabel}
                                <span class='remote-row-ep flex-shrink-0'>{item.epLabel}</span>
                              {/if}
                            </button>
                            {#if canCacheOffline}
                              <button data-focus-tier='pill'
                                type='button'
                                class='ui-btn ui-btn-quiet ui-btn-icon remote-action-btn'
                                class:is-offline-saved={isSavedOffline}
                                title={isSavedOffline ? 'Remove offline copy' : 'Save to this device for offline viewing'}
                                aria-label={isSavedOffline ? 'Remove offline copy' : 'Save to this device for offline viewing'}
                                disabled={!!offlineDl}
                                on:click={() => toggleOffline(ep)}
                              >
                                {#if offlineDl}
                                  <span class='remote-row-pct'>{percentDone(offlineDl.progress)}%</span>
                                {:else if isSavedOffline}
                                  <Check size='1.5rem' class='text-success' />
                                {:else}
                                  <Download size='1.5rem' />
                                {/if}
                              </button>
                            {/if}
                            {#if canDeleteRemote}
                              <button data-focus-tier='danger'
                                type='button'
                                class='ui-btn ui-btn-danger-quiet ui-btn-icon remote-action-btn remote-action-danger'
                                title='Delete from {label}'
                                aria-label='Delete {item.fullLabel} from {label}'
                                on:click={() => handleDeleteRemote(ep)}
                              >
                                <Trash2 size='1.45rem' />
                              </button>
                            {/if}
                          </div>
                        {:else}
                          {@const groupOpen = filtering || Boolean(openGroups[group.key])}
                          {@const showFull = Boolean(fullGroups[group.key])}
                          {@const visibleEps = showFull ? group.episodes : group.episodes.slice(0, INITIAL_EP_LIMIT)}
                          <div class='remote-show-group'>
                            <button
                              data-focus-tier='row'
                              type='button'
                              class='remote-row remote-row-btn remote-show-toggle'
                              aria-expanded={groupOpen}
                              on:click={() => toggleGroup(group.key)}
                            >
                              <span class='remote-group-chev flex-shrink-0 d-inline-flex' class:open={groupOpen} aria-hidden='true'>
                                <ChevronRight size='1.5rem' />
                              </span>
                              <span class='remote-row-name text-truncate flex-1' use:cutText>{group.title}</span>
                              <span class='remote-row-ep flex-shrink-0'>{group.episodes.length} eps</span>
                            </button>
                            {#if groupOpen}
                              <div class='remote-show-eps'>
                                {#each visibleEps as item (item.ep.id)}
                                  {@const ep = item.ep}
                                  {@const isSavedOffline = Boolean($offlineEpisodes?.[ep.id])}
                                  {@const offlineDl = $offlineDownloads?.[ep.id]}
                                  <div class='remote-row-wrap'>
                                    <button data-focus-tier='row' type='button' class='remote-row remote-row-btn remote-ep-row flex-1 mw-0' on:click={() => playSaved(ep)}>
                                      <Play size='1.15rem' fill='currentColor' strokeWidth={0} class='remote-play-icon flex-shrink-0' />
                                      <span class='remote-row-name text-truncate flex-1' use:cutText>{item.epLabel || item.title}</span>
                                    </button>
                                    {#if canCacheOffline}
                                      <button data-focus-tier='pill'
                                        type='button'
                                        class='ui-btn ui-btn-quiet ui-btn-icon remote-action-btn'
                                        class:is-offline-saved={isSavedOffline}
                                        title={isSavedOffline ? 'Remove offline copy' : 'Save to this device for offline viewing'}
                                        aria-label={isSavedOffline ? 'Remove offline copy' : 'Save to this device for offline viewing'}
                                        disabled={!!offlineDl}
                                        on:click={() => toggleOffline(ep)}
                                      >
                                        {#if offlineDl}
                                          <span class='remote-row-pct'>{percentDone(offlineDl.progress)}%</span>
                                        {:else if isSavedOffline}
                                          <Check size='1.5rem' class='text-success' />
                                        {:else}
                                          <Download size='1.5rem' />
                                        {/if}
                                      </button>
                                    {/if}
                                    {#if canDeleteRemote}
                                      <button data-focus-tier='danger'
                                        type='button'
                                        class='ui-btn ui-btn-danger-quiet ui-btn-icon remote-action-btn remote-action-danger'
                                        title='Delete from {label}'
                                        aria-label='Delete {item.fullLabel} from {label}'
                                        on:click={() => handleDeleteRemote(ep)}
                                      >
                                        <Trash2 size='1.45rem' />
                                      </button>
                                    {/if}
                                  </div>
                                {/each}
                                {#if !showFull && group.episodes.length > INITIAL_EP_LIMIT}
                                  <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm remote-more-btn' on:click={() => showAllInGroup(group.key)}>
                                    Show all {group.episodes.length} episodes
                                  </button>
                                {/if}
                              </div>
                            {/if}
                          </div>
                        {/if}
                      {/each}
                      {#if remainingGroups > 0}
                        <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm remote-more-btn' on:click={() => { groupLimit += GROUP_STEP }}>
                          Show more ({remainingGroups} remaining)
                        </button>
                      {/if}
                    {:else}
                      <div class='remote-empty text-muted'>No matching episodes.</div>
                    {/if}
                  </div>
                {:else if !activeList.length && !away}
                  <div class='remote-empty text-muted'>
                    {#if SUPPORTS.isTV}
                      No active downloads or saved episodes on {label} yet. Pick any episode and choose "Download on {label}".
                    {:else}
                      No downloads or saved episodes on {label} yet.
                    {/if}
                  </div>
                {/if}
              </div>
            {/if}
          </div>
        </div>
      </section>
    </div>
  </div>
{/if}

<style>
  .remote-shell {
    display: grid;
    grid-template-rows: 0fr;
    opacity: 0;
    pointer-events: none;
    transition: grid-template-rows 0.26s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease-out 0.04s;
  }
  .remote-shell.open {
    grid-template-rows: 1fr;
    opacity: 1;
    pointer-events: auto;
    transition: grid-template-rows 0.22s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.16s ease;
  }
  .remote-shell-inner {
    overflow: hidden;
    min-height: 0;
  }
  .remote-drawer {
    background: var(--dark-color);
    border-top: 0.1rem solid hsla(var(--white-color-hsl), 0.12);
    color: hsla(var(--white-color-hsl), 0.92);
    width: 100%;
  }
  .remote-bar {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.4rem 1.4rem;
    min-height: 4.2rem;
  }
  .remote-bar-toggle {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 0.8rem;
    padding: 0.6rem 0.8rem;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: inherit;
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
    text-align: left;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .remote-bar-toggle :global(.remote-host-icon) {
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .remote-chev-wrap {
    color: hsla(var(--white-color-hsl), 0.68);
    transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .remote-chev-wrap.rotated {
    transform: rotate(180deg);
  }
  .remote-bar-title {
    display: inline-flex;
    align-items: center;
    gap: 0.65rem;
    min-width: 0;
    flex: 1 1 auto;
    font-variant-numeric: tabular-nums;
  }
  .remote-bar-name {
    min-width: 0;
    flex: 0 1 auto;
  }
  .remote-status-dot {
    width: 0.75rem;
    height: 0.75rem;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--dropped-color);
  }
  .remote-status-dot.is-online {
    background: var(--completed-color);
  }
  .remote-status-dot.is-standby {
    background: var(--completed-color);
  }
  .remote-status-dot.is-checking {
    background: var(--warning-color);
  }
  .remote-status-dot.is-away {
    background: var(--ink-muted, hsla(var(--white-color-hsl), 0.45));
  }
  .remote-bar-summary {
    flex-shrink: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .remote-bar-toggle:active {
    background: hsla(var(--white-color-hsl), 0.08);
  }
  .remote-bar-toggle:focus-visible {
    background: hsla(var(--white-color-hsl), 0.08);
  }
  .remote-bar-power {
    flex-shrink: 0;
    --ui-btn-height: 3.4rem;
    --ui-btn-px: 1.15rem;
    --ui-btn-gap: 0.45rem;
  }
  .remote-bar-refresh {
    position: relative;
    --ui-btn-height: 3.6rem;
    flex-shrink: 0;
  }
  .remote-panel-wrap {
    display: grid;
    grid-template-rows: 0fr;
    transition: grid-template-rows 0.22s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .remote-panel-wrap.open {
    grid-template-rows: 1fr;
  }
  .remote-panel-inner {
    overflow: hidden;
    min-height: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .remote-shell,
    .remote-panel-wrap,
    .remote-chev-wrap,
    .remote-group-chev {
      transition: none;
    }
  }
  :global(:root.tv) .remote-shell,
  :global(:root.tv) .remote-panel-wrap {
    transition: none;
  }
  .remote-panel {
    max-height: 38vh;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0.8rem 1.6rem 1.4rem;
    border-top: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    display: flex;
    flex-direction: column;
    gap: 1.1rem;
  }
  .remote-group {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }
  .remote-group-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.6rem;
    font-size: 1.15rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: hsla(var(--white-color-hsl), 0.56);
    font-variant-numeric: tabular-nums;
  }
  .remote-group-count {
    color: hsla(var(--white-color-hsl), 0.48);
  }
  .remote-head-actions {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .remote-head-btn {
    position: relative;
    --ui-btn-height: 2.6rem;
    --ui-btn-px: 0.9rem;
    --ui-btn-font-size: 1.2rem;
    --ui-btn-font-weight: 600;
  }
  .remote-filter-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }
  .remote-filter-wrap :global(.remote-filter-icon) {
    position: absolute;
    left: 0.9rem;
    color: hsla(var(--white-color-hsl), 0.48);
    pointer-events: none;
  }
  .remote-filter-input {
    --ui-input-height: 3.2rem;
    padding: 0 3.2rem 0 3rem;
    background-color: var(--dark-color-light);
    font-size: 1.3rem;
  }
  .remote-filter-clear {
    position: absolute;
    right: 0.3rem;
    --ui-btn-height: 2.6rem;
  }
  .remote-row {
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 0.85rem;
    min-height: 3.6rem;
    padding: 0.55rem 0.95rem;
    border-radius: 0.4rem;
    background: hsla(var(--white-color-hsl), 0.045);
    font-size: 1.35rem;
  }
  .remote-dl-row {
    padding-top: 0.65rem;
    padding-bottom: 0.65rem;
  }
  .remote-dl-top {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    min-width: 0;
  }
  .remote-dl-sub {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    margin-top: 0.4rem;
  }
  .remote-dl-sub .remote-progress-track {
    margin-top: 0;
  }
  .remote-row-btn {
    width: 100%;
    border: 0;
    color: inherit;
    cursor: pointer;
    text-align: left;
  }
  .remote-row-btn :global(.remote-play-icon) {
    color: hsla(var(--white-color-hsl), 0.78);
  }
  .remote-row-btn:active {
    background: hsla(var(--white-color-hsl), 0.12);
  }
  .remote-row-btn:focus-visible {
    background: hsla(var(--white-color-hsl), 0.12);
  }
  .remote-row-wrap {
    display: flex;
    align-items: center;
    gap: 0.45rem;
  }
  .remote-show-group {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .remote-group-chev {
    color: hsla(var(--white-color-hsl), 0.6);
    transition: transform 0.16s ease;
  }
  .remote-group-chev.open {
    transform: rotate(90deg);
  }
  .remote-show-eps {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    padding-left: 1.4rem;
  }
  .remote-ep-row {
    background: hsla(var(--white-color-hsl), 0.03);
  }
  .remote-action-btn {
    position: relative;
    --ui-btn-height: 3.6rem;
    flex-shrink: 0;
  }
  @media (hover: hover) {
    .remote-bar-toggle:hover {
      scale: 1 !important;
      background: hsla(var(--white-color-hsl), 0.08);
    }
    .remote-row-btn:hover {
      scale: 1 !important;
      background: var(--dark-color-very-light);
    }
  }
  .remote-row-name {
    font-weight: 500;
    min-width: 0;
  }
  .remote-row-ep {
    font-size: 1.2rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.62);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .remote-row-meta,
  .remote-row-pct {
    font-size: 1.2rem;
    color: hsla(var(--white-color-hsl), 0.66);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .remote-more-btn {
    align-self: flex-start;
    --ui-btn-height: 2.8rem;
    --ui-btn-px: 0.9rem;
    --ui-btn-font-size: 1.2rem;
    --ui-btn-font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .remote-progress-track {
    margin-top: 0.35rem;
    height: 0.4rem;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.12);
    overflow: hidden;
  }
  .remote-progress-fill {
    height: 100%;
    background: hsl(var(--white-color-hsl));
    transition: width 0.22s ease;
  }
  .remote-empty {
    font-size: 1.35rem;
    padding: 0.6rem 0.2rem;
  }
  /* Phone adaptation: Shiro Dark/AMOLED tokens, flush single-line 40px rows, integer px typography, tabular numerals, reverse-landscape safe area. */
  :global(:root.phone) .remote-drawer {
    background: var(--phone-bg, var(--dark-color));
    border-top: 1px solid var(--phone-hairline, hsla(var(--white-color-hsl), 0.08));
    color: hsla(var(--white-color-hsl), 0.94);
  }
  :global(:root.phone) .remote-bar {
    gap: 8px;
    min-height: 44px;
    padding: 4px calc(var(--phone-gutter, 14px) + max(0px, calc(var(--safe-area-right, 0px) - var(--safe-area-navigation-right, 0px)))) 4px var(--phone-gutter, 14px);
  }
  :global(:root.phone) .remote-bar-toggle {
    min-height: 44px;
    padding: 8px 6px;
    border-radius: 0.4rem;
    font-size: 13px;
    line-height: 18px;
    transition: background-color 0.12s ease;
  }
  :global(:root.phone) .remote-bar-toggle:active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  :global(:root.phone) .remote-bar-toggle :global(svg) {
    width: 16px;
    height: 16px;
  }
  :global(:root.phone) .remote-bar-title {
    gap: 7px;
  }
  :global(:root.phone) .remote-status-dot {
    width: 7px;
    height: 7px;
  }
  :global(:root.phone) .remote-bar-power {
    --ui-btn-height: var(--phone-touch-min, 36px);
    --ui-btn-px: 10px;
    --ui-btn-font-size: 12.5px;
    --ui-btn-gap: 5px;
  }
  :global(:root.phone) .remote-bar-power :global(svg) {
    width: 13px;
    height: 13px;
  }
  :global(:root.phone) .remote-bar-refresh {
    --ui-btn-height: var(--phone-touch-min, 36px);
  }
  :global(:root.phone) .remote-bar-refresh::after {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  :global(:root.phone) .remote-bar-refresh :global(svg) {
    width: 16px;
    height: 16px;
  }
  :global(:root.phone) .remote-panel {
    max-height: 44vh;
    padding: 10px calc(var(--phone-gutter, 14px) + max(0px, calc(var(--safe-area-right, 0px) - var(--safe-area-navigation-right, 0px)))) 12px var(--phone-gutter, 14px);
    border-top: 1px solid var(--phone-hairline, hsla(var(--white-color-hsl), 0.08));
    gap: 10px;
  }
  @supports (height: 100dvh) {
    :global(:root.phone) .remote-panel {
      max-height: 44dvh;
    }
  }
  :global(:root.phone) .remote-group {
    gap: 6px;
  }
  :global(:root.phone) .remote-group-head {
    gap: 8px;
    font-size: 11px;
    line-height: 16px;
    color: hsla(var(--white-color-hsl), 0.56);
  }
  :global(:root.phone) .remote-head-actions {
    gap: 8px;
  }
  :global(:root.phone) .remote-head-btn {
    --ui-btn-height: 36px;
    --ui-btn-px: 10px;
    --ui-btn-font-size: 12px;
  }
  :global(:root.phone) .remote-head-btn::after {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  :global(:root.phone) .remote-filter-input {
    --ui-input-height: 36px;
    padding: 0 36px 0 32px;
    background-color: var(--phone-surface-1, var(--dark-color-light));
    font-size: 13px;
  }
  :global(:root.phone) .remote-filter-wrap :global(.remote-filter-icon) {
    left: 10px;
    width: 14px;
    height: 14px;
  }
  :global(:root.phone) .remote-filter-clear {
    right: 2px;
    --ui-btn-height: 36px;
  }
  :global(:root.phone) .remote-row {
    gap: 8px;
    min-height: 40px;
    padding: 0 10px;
    border-radius: 0.4rem;
    background: var(--phone-surface-1, var(--dark-color-light));
    font-size: 13px;
    line-height: 18px;
    transition: background-color 0.12s ease;
  }
  :global(:root.phone) .remote-dl-row {
    min-height: 48px;
    padding: 8px 10px;
  }
  :global(:root.phone) .remote-row-btn:active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  :global(:root.phone) .remote-row-btn :global(.remote-play-icon) {
    width: 11px;
    height: 11px;
  }
  :global(:root.phone) .remote-group-chev :global(svg) {
    width: 15px;
    height: 15px;
  }
  :global(:root.phone) .remote-row-wrap {
    gap: 6px;
  }
  :global(:root.phone) .remote-show-group {
    gap: 6px;
  }
  :global(:root.phone) .remote-show-eps {
    gap: 6px;
    padding-left: 12px;
  }
  :global(:root.phone) .remote-action-btn {
    --ui-btn-height: 40px;
  }
  :global(:root.phone) .remote-action-btn::after {
    content: '';
    position: absolute;
    top: -2px;
    right: -2px;
    bottom: -2px;
    left: -2px;
  }
  :global(:root.phone) .remote-row .remote-action-btn {
    --ui-btn-height: 36px;
  }
  :global(:root.phone) .remote-action-btn :global(svg) {
    width: 15px;
    height: 15px;
  }
  :global(:root.phone) .remote-row-ep {
    font-size: 12px;
    line-height: 16px;
    color: hsla(var(--white-color-hsl), 0.62);
  }
  :global(:root.phone) .remote-row-meta,
  :global(:root.phone) .remote-row-pct {
    font-size: 12px;
    line-height: 16px;
    color: hsla(var(--white-color-hsl), 0.64);
  }
  :global(:root.phone) .remote-more-btn {
    --ui-btn-height: 36px;
    --ui-btn-px: 10px;
    --ui-btn-font-size: 12px;
  }
  :global(:root.phone) .remote-empty {
    font-size: 13px;
    line-height: 18px;
  }
  @media (min-width: 769px), (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone) .remote-drawer:not(.expanded) .remote-bar {
      padding-bottom: calc(4px + var(--safe-area-gesture-bottom, 0px));
    }
    :global(:root.phone) .remote-panel {
      padding-bottom: calc(12px + var(--safe-area-gesture-bottom, 0px));
    }
  }
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone) .remote-bar {
      min-height: 36px;
      padding-top: 2px;
      padding-bottom: calc(2px + var(--safe-area-gesture-bottom, 0px));
    }
    :global(:root.phone) .remote-bar-toggle {
      min-height: 36px;
      padding: 4px 6px;
      font-size: 12px;
      line-height: 16px;
    }
    :global(:root.phone) .remote-bar-refresh {
      --ui-btn-height: var(--phone-touch-min, 36px);
    }
  }
  /* Native Android TV Tier 5 focus treatment for RemoteDownloadsDrawer rows (buttons inherit canonical .ui-btn TV focus). */
  :global(:root.tv) .remote-bar-toggle:focus,
  :global(:root.tv) .remote-row-btn:focus,
  :global(:root.gamepad-nav) .remote-bar-toggle:focus,
  :global(:root.gamepad-nav) .remote-row-btn:focus {
    outline: none !important;
    background: var(--tv-fill-row) !important;
    box-shadow: none !important;
  }
</style>
