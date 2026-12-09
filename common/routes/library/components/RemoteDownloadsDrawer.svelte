<script>
  import { ChevronUp, ChevronDown, RefreshCw, Play, Pause, Server, Download, Trash2, Check, HardDriveDownload, X } from 'lucide-svelte'
  import { fastPrettyBytes } from '@/modules/util.js'
  import { smoothSlide } from '@/modules/motion.js'
  import { settings } from '@/modules/settings.js'
  import { mediaCache } from '@/modules/cache.js'
  import { askConfirm } from '@/modules/confirmDialog.js'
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
    if (show) return `${show} · Ep ${ep.episode}`
    return ep?.name || `Episode ${ep?.episode ?? ''}`
  }
</script>

{#if $remoteServerEnabled}
  <section class='remote-drawer' class:expanded aria-label='Downloads on {label}'>
    <div class='remote-bar'>
      <button
        type='button'
        class='remote-bar-toggle'
        aria-expanded={expanded}
        on:click={() => { expanded = !expanded }}
      >
        <Server size='1.7rem' class='flex-shrink-0' />
        <span class='remote-bar-title text-truncate'>
          {label}:
          {#if activeList.length}
            {activeList.length} downloading
            {#if savedList.length} · {$remoteLibraryEpisodes.length} ready{/if}
          {:else if savedList.length}
            {$remoteLibraryEpisodes.length} saved episode{$remoteLibraryEpisodes.length === 1 ? '' : 's'} ready to stream
          {:else if connected}
            Connected · no downloads yet
          {:else}
            Reconnecting…
          {/if}
        </span>
        <span class='remote-chev-wrap flex-shrink-0 ml-auto d-inline-flex' class:rotated={expanded} aria-hidden='true'>
          <ChevronUp size='1.8rem' />
        </span>
      </button>
      <button
        type='button'
        class='remote-bar-refresh'
        aria-label='Refresh remote downloads'
        disabled={refreshing}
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
                <span>Phone offline cache: {fastPrettyBytes(offlineUsedBytes)} / {offlineCapGb} GB ({offlineSavedList.length} ep{offlineSavedList.length === 1 ? '' : 's'})</span>
              </div>
              <div class='d-flex align-items-center' style='gap: 0.4rem;'>
                {#if offlineQueueList.length > 1}
                  <button type='button' class='btn btn-sm btn-secondary py-2 px-8' on:click={cancelAllOfflineDownloads}>Cancel all</button>
                {/if}
                {#if offlineSavedList.length > 0}
                  <button type='button' class='btn btn-sm btn-danger py-2 px-8' on:click={async () => {
                    const ok = await askConfirm({ title: 'Clear offline cache?', message: `Delete all ${offlineSavedList.length} offline episodes from this phone?`, confirmLabel: 'Clear', cancelLabel: 'Cancel', danger: true })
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
                <button type='button' class='remote-action-btn remote-action-danger' title='Cancel transfer' aria-label='Cancel transfer' on:click={() => cancelOfflineDownload(q.id)}>
                  <X size='1.4rem' />
                </button>
              </div>
            {/each}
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
                  <button
                    type='button'
                    class='remote-action-btn'
                    title={isPaused ? 'Resume download on PC' : 'Pause download on PC'}
                    aria-label={isPaused ? 'Resume download' : 'Pause download'}
                    on:click={() => handleRemoteDownloadAction(dl, isPaused ? 'resume' : 'pause')}
                  >
                    {#if isPaused}<Play size='1.35rem' />{:else}<Pause size='1.35rem' />{/if}
                  </button>
                  <button
                    type='button'
                    class='remote-action-btn remote-action-danger'
                    title='Cancel download on PC'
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
                <button type='button' class='remote-row remote-row-btn flex-1 mw-0' on:click={() => playSaved(ep)}>
                  <Play size='1.6rem' class='flex-shrink-0' />
                  <span class='remote-row-name text-truncate flex-1'>{displayTitle(ep)}</span>
                  {#if ep.size > 0}
                    <span class='remote-row-meta flex-shrink-0'>{fastPrettyBytes(ep.size)}</span>
                  {/if}
                </button>
                {#if canCacheOffline}
                  <button
                    type='button'
                    class='remote-action-btn'
                    title={isSavedOffline ? 'Remove offline copy' : 'Save to phone for offline viewing'}
                    disabled={!!offlineDl}
                    on:click={() => toggleOffline(ep)}
                  >
                    {#if offlineDl}
                      <span class='font-size-12'>{Math.round((offlineDl.progress || 0) * 100)}%</span>
                    {:else if isSavedOffline}
                      <Check size='1.5rem' class='text-success' />
                    {:else}
                      <HardDriveDownload size='1.5rem' />
                    {/if}
                  </button>
                {/if}
                {#if canDeleteRemote}
                  <button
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
          </div>
        {:else if !activeList.length}
          <div class='remote-empty text-muted'>
            No active downloads or saved episodes on {label} yet. Pick any episode and choose "Download on {label}".
          </div>
        {/if}
      </div>
    {/if}
  </section>
{/if}

<style>
  .remote-drawer {
    background: var(--dark-color, #17191c);
    border-top: 0.1rem solid hsla(0, 0%, 100%, 0.12);
    color: rgba(255, 255, 255, 0.92);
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
    border-radius: 0.5rem;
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
  .remote-bar-toggle:hover,
  .remote-bar-toggle:focus-visible {
    background: hsla(0, 0%, 100%, 0.08);
  }
  .remote-bar-refresh {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 3.6rem;
    height: 3.6rem;
    border: 0;
    border-radius: 0.5rem;
    background: hsla(0, 0%, 100%, 0.06);
    color: inherit;
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color 0.14s ease, transform var(--phone-tap, 95ms) ease;
  }
  .remote-bar-refresh:hover,
  .remote-bar-refresh:focus-visible {
    background: hsla(0, 0%, 100%, 0.14);
  }
  .remote-panel {
    max-height: 38vh;
    overflow-y: auto;
    padding: 0.8rem 1.6rem 1.4rem;
    border-top: 0.1rem solid hsla(0, 0%, 100%, 0.08);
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
    gap: 0.6rem;
    font-size: 1.25rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: rgba(255, 255, 255, 0.65);
  }
  .remote-row {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.7rem 1rem;
    border-radius: 0.5rem;
    background: hsla(0, 0%, 100%, 0.04);
    font-size: 1.35rem;
  }
  .remote-row-btn {
    width: 100%;
    border: 0;
    color: inherit;
    cursor: pointer;
    text-align: left;
  }
  .remote-row-btn:hover,
  .remote-row-btn:focus-visible {
    background: hsla(0, 0%, 100%, 0.12);
  }
  .remote-row-wrap {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .remote-action-btn {
    width: 3.4rem;
    height: 3.4rem;
    flex-shrink: 0;
    border: 0;
    border-radius: 0.5rem;
    background: hsla(0, 0%, 100%, 0.06);
    color: rgba(255, 255, 255, 0.85);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }
  .remote-action-btn:hover,
  .remote-action-btn:focus-visible {
    background: hsla(0, 0%, 100%, 0.14);
  }
  .remote-action-danger:hover,
  .remote-action-danger:focus-visible {
    background: hsla(0, 75%, 52%, 0.25);
    color: #ff8080;
  }
  .remote-row-name {
    font-weight: 500;
  }
  .remote-row-meta {
    font-size: 1.25rem;
    color: rgba(255, 255, 255, 0.68);
  }
  .remote-progress-track {
    margin-top: 0.45rem;
    height: 0.45rem;
    border-radius: 999px;
    background: hsla(0, 0%, 100%, 0.12);
    overflow: hidden;
  }
  .remote-progress-fill {
    height: 100%;
    background: var(--tertiary-color, #60a5fa);
    transition: width 0.22s ease;
  }
  .remote-empty {
    font-size: 1.35rem;
    padding: 0.6rem 0.2rem;
  }
  :global(.spin) {
    animation: remote-spin 0.9s linear infinite;
  }
  @keyframes remote-spin {
    to { transform: rotate(360deg); }
  }
  /* Native Android TV Tier 5/2/3 focus treatments for RemoteDownloadsDrawer (paired TV). */
  :global(:root.tv) .remote-bar-toggle:focus,
  :global(:root.tv) .remote-row-btn:focus {
    outline: none !important;
    background: var(--tv-fill-row, rgba(255, 255, 255, 0.2)) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .remote-bar-refresh,
  :global(:root.tv) .remote-action-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .remote-bar-refresh:focus,
  :global(:root.tv) .remote-action-btn:not(.remote-action-danger):focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-disc) !important;
    transform: scale(var(--tv-scale-icon, 1.12));
  }
  :global(:root.tv) .remote-bar-refresh:focus :global(svg),
  :global(:root.tv) .remote-action-btn:not(.remote-action-danger):focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .remote-action-btn.remote-action-danger:focus {
    outline: none !important;
    background: #e53953 !important;
    color: #ffffff !important;
    box-shadow: var(--tv-shadow-disc) !important;
    transform: scale(var(--tv-scale-icon, 1.12));
  }
  :global(:root.tv) .remote-action-btn.remote-action-danger:focus :global(svg) {
    color: #ffffff !important;
  }
</style>
