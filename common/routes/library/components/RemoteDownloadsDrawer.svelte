<script>
  import { onDestroy, tick } from 'svelte'
  import { ChevronUp, RefreshCw, Play, Pause, Server, Download, Trash2, Check, HardDriveDownload, X } from 'lucide-svelte'
  import { fastPrettyBytes } from '@/modules/util.js'
  import { smoothSlide } from '@/modules/motion.js'
  import { settings } from '@/modules/settings.js'
  import { mediaCache } from '@/modules/cache.js'
  import { askConfirm } from '@/modules/confirmDialog.js'
  import { page, registerBackOverlay } from '@/modules/navigation.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { openWindow } from '@/modules/lib/dpadNavigate.js'
  import { escapePopover } from '@/modules/lib/popover.js'
  import { SUPPORTS } from '@/modules/support.js'
  import {
    remoteServerEnabled,
    remoteServerLabel,
    remoteServerState,
    remoteLibraryEpisodes,
    remoteActiveDownloads,
    refreshRemoteLibrary,
    playRemoteEpisode,
    deleteRemoteEpisode,
    controlRemoteDownload
  } from '@/modules/remoteServer/client.js'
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

  let expanded = false
  let refreshing = false
  /** @type {HTMLElement | null} */
  let drawerEl = null
  /** @type {HTMLButtonElement | null} */
  let toggleBtnEl = null
  let unregBack = null

  function hasOverlayAbove () {
    const topWin = openWindow()
    return !!(topWin && (!drawerEl || !drawerEl.contains(topWin)))
  }

  function collapse () {
    const hadFocus = !!(drawerEl && document.activeElement && drawerEl.contains(document.activeElement) && document.activeElement !== toggleBtnEl)
    expanded = false
    if (hadFocus) {
      tick().then(() => {
        if (toggleBtnEl?.isConnected) toggleBtnEl.focus({ preventScroll: true })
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

  let prevOnLibrary = false
  $: onLibrary = $page === page.TORRENT_MANAGER
  $: {
    if (prevOnLibrary && !onLibrary && expanded) {
      expanded = false
    }
    prevOnLibrary = onLibrary
  }
  $: hasActiveTransfer = activeList.length > 0 || offlineQueueList.length > 0
  // Keep the idle PC connection bar off Home, Search, Schedule, Watch Together, and Settings (Settings > Client shows full status).
  $: showDrawer = $remoteServerEnabled && (
    hasActiveTransfer ||
    expanded ||
    (onLibrary && (!$phoneLayout || connected || offlineSavedList.length > 0))
  )
  $: if (!showDrawer && expanded) {
    collapse()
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
    unregBack?.()
    unregBack = null
  })

  $: activeList = $remoteActiveDownloads || []
  $: offlineQueueList = Object.values($offlineDownloads || {})
  $: offlineSavedList = Object.values($offlineEpisodes || {})
  $: offlineUsedBytes = offlineSavedList.reduce((sum, r) => sum + (Number(r?.size) || 0), 0)
  $: offlineCapGb = Math.max(1, Math.min(100, Number($settings?.offlineMaxGb) || 5))
  $: offlineCapBytes = offlineCapGb * 1024 * 1024 * 1024
  $: offlineUsedPct = Math.min(100, Math.round((offlineUsedBytes / Math.max(1, offlineCapBytes)) * 100))
  $: savedList = [...($remoteLibraryEpisodes || [])]
    .sort((a, b) => (Number(b.mtime) || 0) - (Number(a.mtime) || 0))
    .slice(0, 24)
  $: label = $remoteServerLabel || 'PC'
  $: connected = $remoteServerState?.status === 'connected'
  $: checking = $remoteServerState?.status === 'checking'
  $: away = $remoteServerState?.status === 'away'
  $: awayReason = $remoteServerState?.awayReason || ''
  $: statusText = connected ? 'Online' : (checking ? 'Connecting' : (away ? 'Not on Wi-Fi' : 'Offline'))
  $: canDeleteRemote = Boolean($remoteServerState?.capabilities?.delete)
  $: canControlDownloads = Boolean($remoteServerState?.capabilities?.downloadControl)
  const canCacheOffline = isOfflineCacheSupported()

  async function handleRemoteDownloadAction (dl, action) {
    if (!dl?.hash) return
    if (action === 'cancel') {
      const ok = await askConfirm({
        title: `Cancel download on ${label}?`,
        message: `Stop and remove "${dl.name || `Episode ${dl.episode ?? ''}`}" from ${label}'s download queue?`,
        confirmLabel: 'Cancel download',
        cancelLabel: 'Keep',
        danger: true
      })
      if (!ok) return
    }
    await controlRemoteDownload(dl.hash, action)
  }

  async function handleDeleteRemote (ep) {
    const ok = await askConfirm({
      title: `Delete from ${label}?`,
      message: `Remove "${displayTitle(ep)}" permanently from ${label}?`,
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
      await saveRemoteEpisodeOffline(ep, { title: displayTitle(ep) })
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

  async function playSaved (ep) {
    const media = ep?.anilistId ? ($mediaCache?.[ep.anilistId] || null) : null
    expanded = false
    await playRemoteEpisode(ep, { media, episode: ep.episode, navigate: true })
  }

  function displayTitle (ep) {
    const cached = ep?.anilistId ? $mediaCache?.[ep.anilistId] : null
    const show = cached?.title?.userPreferred || cached?.title?.english || cached?.title?.romaji || ''
    if (show) return `${show} · Episode ${ep.episode}`
    return ep?.name || `Episode ${ep?.episode ?? ''}`
  }
</script>

<svelte:window on:keydown|capture={onWindowKey} />
{#if showDrawer}
  <section class='remote-drawer' class:expanded bind:this={drawerEl} aria-label='Downloads on {label}'>
    <div class='remote-bar'>
      <button data-focus-tier='row'
        type='button'
        bind:this={toggleBtnEl}
        class='remote-bar-toggle'
        aria-expanded={expanded}
        on:click={() => { if (expanded) collapse(); else expanded = true }}
      >
        <Server size='1.7rem' class='flex-shrink-0' />
        <span class='remote-bar-title'>
          <span class='remote-bar-name text-truncate'>{label}</span>
          <span
            class='remote-status-dot'
            class:is-online={connected}
            class:is-checking={checking}
            class:is-away={away}
            title={statusText}
            aria-label={statusText}
          />
          <span class='remote-bar-summary'>
            {#if !connected}
              {#if offlineSavedList.length}
                {offlineSavedList.length} offline
              {:else if away}
                Not on Wi-Fi
              {:else}
                {checking ? 'Connecting…' : 'Offline'}
              {/if}
            {:else if activeList.length}
              {activeList.length} downloading{#if savedList.length} · {$remoteLibraryEpisodes.length} saved{/if}
            {:else if savedList.length}
              {$remoteLibraryEpisodes.length} saved
            {:else}
              0 downloads
            {/if}
          </span>
        </span>
        <span class='remote-chev-wrap flex-shrink-0 ml-auto d-inline-flex' class:rotated={expanded} aria-hidden='true'>
          <ChevronUp size='1.8rem' />
        </span>
      </button>
      <button data-focus-tier='pill'
        type='button'
        class='remote-bar-refresh'
        aria-label='Refresh remote downloads'
        disabled={!SUPPORTS.isTV && refreshing}
        aria-disabled={refreshing}
        on:click={refresh}
      >
        <RefreshCw size='1.6rem' class={refreshing ? 'spin' : ''} />
      </button>
    </div>

    {#if expanded}
      <div class='remote-panel' transition:smoothSlide={{ duration: 220 }}>
        {#if canCacheOffline && (offlineQueueList.length > 0 || offlineSavedList.length > 0)}
          <div class='remote-group'>
            <div class='remote-group-head justify-content-between'>
              <div class='d-flex align-items-center' style='gap: 0.45rem;'>
                <HardDriveDownload size='1.4rem' />
                <span>Offline cache: {fastPrettyBytes(offlineUsedBytes)} / {offlineCapGb} GB ({offlineSavedList.length} episode{offlineSavedList.length === 1 ? '' : 's'})</span>
              </div>
              <div class='remote-head-actions'>
                {#if offlineQueueList.length > 1}
                  <button type='button' class='remote-head-btn' on:click={cancelAllOfflineDownloads}>Cancel all</button>
                {/if}
                {#if offlineSavedList.length > 0}
                  <button type='button' data-focus-tier='danger' class='remote-head-btn is-danger' on:click={async () => {
                    const ok = await askConfirm({ title: 'Clear offline cache?', message: `Delete all ${offlineSavedList.length} offline episodes from this device?`, confirmLabel: 'Clear', cancelLabel: 'Cancel', danger: true })
                    if (ok) await clearAllOfflineEpisodes()
                  }}>Clear</button>
                {/if}
              </div>
            </div>
            <div class='remote-progress-track mb-5'>
              <div class='remote-progress-fill' style='width: {offlineUsedPct}%'></div>
            </div>
            {#each offlineQueueList as q (q.id)}
              {@const pct = Math.min(100, Math.max(0, Math.round((Number(q.progress) || 0) * 100)))}
              <div class='remote-row'>
                <div class='remote-row-info mw-0 flex-1'>
                  <div class='remote-row-name text-truncate'>Saving: {q.name}</div>
                  <div class='remote-progress-track'>
                    <div class='remote-progress-fill' style='width: {pct}%'></div>
                  </div>
                </div>
                <span class='remote-row-meta flex-shrink-0'>{pct}%</span>
                <button data-focus-tier='danger' type='button' class='remote-action-btn remote-action-danger' title='Cancel transfer' aria-label='Cancel transfer' on:click={() => cancelOfflineDownload(q.id)}>
                  <X size='1.4rem' />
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
              <Download size='1.4rem' />
              <span>Downloading on {label}</span>
            </div>
            {#each activeList as dl (dl.id || dl.hash || dl.name)}
              {@const pct = Math.min(100, Math.max(0, Math.round((Number(dl.progress) || 0) * 100)))}
              {@const isPaused = dl.status === 'paused'}
              <div class='remote-row'>
                <div class='remote-row-info mw-0 flex-1'>
                  <div class='remote-row-name text-truncate'>{dl.name || `Episode ${dl.episode ?? ''}`}</div>
                  <div class='remote-progress-track'>
                    <div class='remote-progress-fill' style='width: {pct}%'></div>
                  </div>
                </div>
                <span class='remote-row-meta flex-shrink-0'>
                  {isPaused ? 'Paused' : `${pct}%`}{#if !isPaused && dl.speed > 0} · {fastPrettyBytes(dl.speed)}/s{/if}
                </span>
                {#if canControlDownloads && dl.hash}
                  <button data-focus-tier='pill'
                    type='button'
                    class='remote-action-btn'
                    title={isPaused ? `Resume download on ${label}` : `Pause download on ${label}`}
                    aria-label={isPaused ? 'Resume download' : 'Pause download'}
                    on:click={() => handleRemoteDownloadAction(dl, isPaused ? 'resume' : 'pause')}
                  >
                    {#if isPaused}<Play size='1.35rem' />{:else}<Pause size='1.35rem' />{/if}
                  </button>
                  <button data-focus-tier='danger'
                    type='button'
                    class='remote-action-btn remote-action-danger'
                    title={`Cancel download on ${label}`}
                    aria-label='Cancel download'
                    on:click={() => handleRemoteDownloadAction(dl, 'cancel')}
                  >
                    <X size='1.35rem' />
                  </button>
                {/if}
              </div>
            {/each}
          </div>
        {/if}

        {#if savedList.length}
          <div class='remote-group'>
            <div class='remote-group-head'>
              <Play size='1.4rem' />
              <span>Ready to stream from {label}</span>
            </div>
            {#each savedList as ep (ep.id)}
              {@const isSavedOffline = Boolean($offlineEpisodes?.[ep.id])}
              {@const offlineDl = $offlineDownloads?.[ep.id]}
              <div class='remote-row-wrap'>
                <button data-focus-tier='row' type='button' class='remote-row remote-row-btn flex-1 mw-0' on:click={() => playSaved(ep)}>
                  <Play size='1.6rem' class='flex-shrink-0' />
                  <span class='remote-row-name text-truncate flex-1'>{displayTitle(ep)}</span>
                  {#if ep.size > 0}
                    <span class='remote-row-meta flex-shrink-0'>{fastPrettyBytes(ep.size)}</span>
                  {/if}
                </button>
                {#if canCacheOffline}
                  <button data-focus-tier='pill'
                    type='button'
                    class='remote-action-btn'
                    title={isSavedOffline ? 'Remove offline copy' : 'Save to this device for offline viewing'}
                    aria-label={isSavedOffline ? 'Remove offline copy' : 'Save to this device for offline viewing'}
                    disabled={!!offlineDl}
                    on:click={() => toggleOffline(ep)}
                  >
                    {#if offlineDl}
                      <span class='remote-row-pct'>{Math.round((offlineDl.progress || 0) * 100)}%</span>
                    {:else if isSavedOffline}
                      <Check size='1.5rem' class='text-success' />
                    {:else}
                      <HardDriveDownload size='1.5rem' />
                    {/if}
                  </button>
                {/if}
                {#if canDeleteRemote}
                  <button data-focus-tier='danger'
                    type='button'
                    class='remote-action-btn remote-action-danger'
                    title='Delete from {label}'
                    aria-label='Delete {displayTitle(ep)} from {label}'
                    on:click={() => handleDeleteRemote(ep)}
                  >
                    <Trash2 size='1.5rem' />
                  </button>
                {/if}
              </div>
            {/each}
            {#if $remoteLibraryEpisodes.length > savedList.length}
              <div class='remote-more-note'>Showing {savedList.length} most recent of {$remoteLibraryEpisodes.length}</div>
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
  </section>
{/if}

<style>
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
  .remote-chev-wrap {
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
  @media (max-width: 420px) {
    .remote-row {
      flex-wrap: wrap;
      row-gap: 6px;
    }
    .remote-row-meta {
      order: 2;
      flex: 1 0 100%;
    }
  }
  .remote-bar-toggle:active {
    background: hsla(var(--white-color-hsl), 0.08);
  }
  .remote-bar-toggle:focus-visible {
    background: hsla(var(--white-color-hsl), 0.08);
  }
  .remote-bar-refresh {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 3.6rem;
    height: 3.6rem;
    border: 0;
    border-radius: 0.4rem;
    background: hsla(var(--white-color-hsl), 0.06);
    color: inherit;
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color 0.14s ease, transform var(--phone-tap, 95ms) ease;
  }
  .remote-bar-refresh:active {
    background: hsla(var(--white-color-hsl), 0.14);
  }
  .remote-bar-refresh:focus-visible {
    background: hsla(var(--white-color-hsl), 0.14);
  }
  .remote-panel {
    max-height: 38vh;
    overflow-y: auto;
    padding: 0.8rem 1.6rem 1.4rem;
    border-top: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    display: flex;
    flex-direction: column;
    gap: 1.2rem;
  }
  .remote-group {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .remote-group-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.6rem;
    font-size: 1.25rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: hsla(var(--white-color-hsl), 0.65);
    font-variant-numeric: tabular-nums;
  }
  .remote-head-actions {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .remote-head-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0.4rem 0.9rem;
    border: 0;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
    color: hsla(var(--white-color-hsl), 0.9);
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1.2;
    cursor: pointer;
    scale: 1 !important;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .remote-head-btn:active {
    background: var(--dark-color-very-light);
  }
  .remote-head-btn:focus-visible {
    background: var(--dark-color-very-light);
  }
  .remote-head-btn.is-danger {
    color: var(--danger-ink);
    background: hsla(var(--danger-fill-hsl), 0.16);
  }
  .remote-head-btn.is-danger:active {
    background: var(--phone-danger-bg, var(--danger-fill));
    color: hsl(var(--white-color-hsl));
  }
  .remote-head-btn.is-danger:focus-visible {
    background: var(--phone-danger-bg, var(--danger-fill));
    color: hsl(var(--white-color-hsl));
  }
  .remote-row {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.7rem 1rem;
    border-radius: 0.4rem;
    background: hsla(var(--white-color-hsl), 0.04);
    font-size: 1.35rem;
  }
  .remote-row-btn {
    width: 100%;
    border: 0;
    color: inherit;
    cursor: pointer;
    text-align: left;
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
    gap: 0.4rem;
  }
  .remote-action-btn {
    position: relative;
    width: 3.4rem;
    height: 3.4rem;
    flex-shrink: 0;
    border: 0;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
    color: hsla(var(--white-color-hsl), 0.88);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }
  .remote-row .remote-action-btn {
    background: var(--dark-color-very-light);
  }
  .remote-action-btn:not(:disabled):active {
    background: var(--gray-color-light);
  }
  .remote-action-btn:focus-visible {
    background: var(--gray-color-light);
  }
  .remote-action-danger {
    color: var(--danger-ink);
  }
  .remote-action-danger:not(:disabled):active {
    background: var(--phone-danger-bg, hsla(var(--danger-fill-hsl), 0.4));
    color: hsl(var(--white-color-hsl));
  }
  .remote-action-danger:focus-visible {
    background: var(--phone-danger-bg, hsla(var(--danger-fill-hsl), 0.4));
    color: hsl(var(--white-color-hsl));
  }
  @media (hover: hover) {
    .remote-head-btn:hover {
      background: var(--dark-color-very-light);
    }
    .remote-head-btn.is-danger:hover {
      background: hsla(var(--danger-fill-hsl), 0.36);
      color: hsl(var(--white-color-hsl));
    }
    .remote-bar-toggle:hover {
      background: hsla(var(--white-color-hsl), 0.08);
    }
    .remote-bar-refresh:hover {
      background: var(--dark-color-very-light);
    }
    .remote-row-btn:hover {
      background: var(--dark-color-very-light);
    }
    .remote-action-btn:hover {
      background: var(--gray-color-light);
    }
    .remote-action-danger:hover {
      background: hsla(var(--danger-fill-hsl), 0.35);
      color: var(--danger-ink);
    }
  }
  .remote-row-name {
    font-weight: 500;
  }
  .remote-row-meta,
  .remote-row-pct {
    font-size: 1.25rem;
    color: hsla(var(--white-color-hsl), 0.68);
    font-variant-numeric: tabular-nums;
  }
  .remote-more-note {
    font-size: 1.2rem;
    color: hsla(var(--white-color-hsl), 0.56);
    padding: 0.2rem 0.2rem 0;
    font-variant-numeric: tabular-nums;
  }
  .remote-progress-track {
    margin-top: 0.45rem;
    height: 0.45rem;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.12);
    overflow: hidden;
  }
  .remote-progress-fill {
    height: 100%;
    background: var(--tertiary-color);
    transition: width 0.22s ease;
  }
  .remote-empty {
    font-size: 1.35rem;
    padding: 0.6rem 0.2rem;
  }
  /* Phone adaptation: Shiru Dark/AMOLED tokens, >=44px hit areas, integer px typography, tabular numerals, reverse-landscape safe area. */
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
  :global(:root.phone) .remote-bar-refresh {
    width: 36px;
    height: 36px;
    min-height: 36px;
    border-radius: 0.4rem;
    background: var(--phone-surface-1, var(--dark-color-light));
    transition: background-color 0.12s ease;
  }
  :global(:root.phone) .remote-bar-refresh::after {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  :global(:root.phone) .remote-bar-refresh:not(:disabled):active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  :global(:root.phone) .remote-bar-refresh :global(svg) {
    width: 16px;
    height: 16px;
  }
  :global(:root.phone) .remote-panel {
    max-height: 44vh;
    padding: 10px calc(var(--phone-gutter, 14px) + max(0px, calc(var(--safe-area-right, 0px) - var(--safe-area-navigation-right, 0px)))) 14px var(--phone-gutter, 14px);
    border-top: 1px solid var(--phone-hairline, hsla(var(--white-color-hsl), 0.08));
    gap: 12px;
  }
  @supports (height: 100dvh) {
    :global(:root.phone) .remote-panel {
      max-height: 44dvh;
    }
  }
  :global(:root.phone) .remote-group {
    gap: 8px;
  }
  :global(:root.phone) .remote-group-head {
    gap: 8px;
    font-size: 11px;
    line-height: 16px;
    color: hsla(var(--white-color-hsl), 0.6);
  }
  :global(:root.phone) .remote-group-head :global(svg) {
    width: 14px;
    height: 14px;
  }
  :global(:root.phone) .remote-head-actions {
    gap: 8px;
  }
  :global(:root.phone) .remote-head-btn {
    height: 36px;
    min-height: 36px;
    padding: 0 10px;
    border-radius: 0.4rem;
    background: var(--phone-surface-1, var(--dark-color-light));
    color: hsla(var(--white-color-hsl), 0.9);
    font-size: 12px;
    line-height: 16px;
  }
  :global(:root.phone) .remote-head-btn:active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  :global(:root.phone) .remote-head-btn.is-danger {
    background: hsla(var(--danger-fill-hsl), 0.16);
    color: var(--phone-danger-text, var(--danger-ink));
  }
  :global(:root.phone) .remote-head-btn.is-danger:active {
    background: var(--phone-danger-bg, var(--danger-fill));
    color: hsl(var(--white-color-hsl));
  }
  :global(:root.phone) .remote-head-btn.is-danger:focus-visible {
    background: var(--phone-danger-bg, var(--danger-fill));
    color: hsl(var(--white-color-hsl));
  }
  :global(:root.phone) .remote-head-btn::after {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  :global(:root.phone) .remote-row {
    gap: 10px;
    min-height: 44px;
    padding: 8px 10px;
    border-radius: 0.4rem;
    background: var(--phone-surface-1, var(--dark-color-light));
    font-size: 13px;
    line-height: 18px;
    transition: background-color 0.12s ease;
  }
  :global(:root.phone) .remote-row-btn:active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  :global(:root.phone) .remote-row-btn :global(svg) {
    width: 16px;
    height: 16px;
  }
  :global(:root.phone) .remote-row-wrap {
    gap: 8px;
  }
  :global(:root.phone) .remote-action-btn {
    width: 36px;
    height: 36px;
    min-height: 36px;
    border-radius: 0.4rem;
    background: var(--phone-surface-1, var(--dark-color-light));
    color: hsla(var(--white-color-hsl), 0.88);
    transition: background-color 0.12s ease;
  }
  :global(:root.phone) .remote-action-btn::after {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  :global(:root.phone) .remote-action-btn:not(:disabled):active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  :global(:root.phone) .remote-row .remote-action-btn {
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  :global(:root.phone) .remote-row .remote-action-btn:not(:disabled):active {
    background: var(--gray-color-light);
  }
  :global(:root.phone) .remote-action-danger {
    color: var(--phone-danger-text, var(--danger-ink));
  }
  :global(:root.phone) .remote-action-danger:not(:disabled):active {
    background: var(--phone-danger-bg, var(--danger-fill));
    color: hsl(var(--white-color-hsl));
  }
  :global(:root.phone) .remote-action-btn :global(svg) {
    width: 16px;
    height: 16px;
  }
  :global(:root.phone) .remote-row-meta,
  :global(:root.phone) .remote-row-pct {
    font-size: 12px;
    line-height: 16px;
    color: hsla(var(--white-color-hsl), 0.64);
  }
  :global(:root.phone) .remote-more-note {
    font-size: 12px;
    line-height: 16px;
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
      padding-bottom: calc(14px + var(--safe-area-gesture-bottom, 0px));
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
      width: 32px;
      height: 32px;
      min-height: 32px;
    }
  }
  :global(.spin) {
    animation: remote-spin 0.9s linear infinite;
  }
  @keyframes remote-spin {
    to { transform: rotate(360deg); }
  }
  /* Native Android TV Tier 5/2/3 focus treatments for RemoteDownloadsDrawer (paired TV). */
  :global(:root.tv) .remote-bar-toggle:focus,
  :global(:root.tv) .remote-row-btn:focus,
  :global(:root.gamepad-nav) .remote-bar-toggle:focus,
  :global(:root.gamepad-nav) .remote-row-btn:focus {
    outline: none !important;
    background: var(--tv-fill-row) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .remote-bar-refresh,
  :global(:root.tv) .remote-action-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .remote-bar-refresh:focus,
  :global(:root.tv) .remote-action-btn:not(.remote-action-danger):focus,
  :global(:root.gamepad-nav) .remote-bar-refresh:focus,
  :global(:root.gamepad-nav) .remote-action-btn:not(.remote-action-danger):focus {
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: var(--tv-shadow-disc) !important;
    transform: scale(var(--tv-scale-icon, 1.12));
  }
  :global(:root.tv) .remote-bar-refresh:focus :global(svg),
  :global(:root.tv) .remote-action-btn:not(.remote-action-danger):focus :global(svg),
  :global(:root.gamepad-nav) .remote-bar-refresh:focus :global(svg),
  :global(:root.gamepad-nav) .remote-action-btn:not(.remote-action-danger):focus :global(svg) {
    color: var(--tv-ink-focus) !important;
  }
  :global(:root.tv) .remote-action-btn.remote-action-danger:focus,
  :global(:root.gamepad-nav) .remote-action-btn.remote-action-danger:focus {
    outline: none !important;
    background: var(--tv-danger-focus) !important;
    color: #ffffff !important;
    box-shadow: var(--tv-shadow-disc) !important;
    transform: scale(var(--tv-scale-icon, 1.12));
  }
  :global(:root.tv) .remote-action-btn.remote-action-danger:focus :global(svg),
  :global(:root.gamepad-nav) .remote-action-btn.remote-action-danger:focus :global(svg) {
    color: #ffffff !important;
  }
</style>
