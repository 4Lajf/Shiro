<script>
  import { ChevronUp, ChevronDown, RefreshCw, Play, Server, Download } from 'lucide-svelte'
  import { fastPrettyBytes } from '@/modules/util.js'
  import { mediaCache } from '@/modules/cache.js'
  import {
    remoteServerEnabled,
    remoteServerLabel,
    remoteServerState,
    remoteLibraryEpisodes,
    remoteActiveDownloads,
    refreshRemoteLibrary,
    playRemoteEpisode
  } from '@/modules/remoteServer/client.js'

  let expanded = false
  let refreshing = false

  $: activeList = $remoteActiveDownloads || []
  $: savedList = [...($remoteLibraryEpisodes || [])]
    .sort((a, b) => (Number(b.mtime) || 0) - (Number(a.mtime) || 0))
    .slice(0, 24)
  $: label = $remoteServerLabel || 'PC'
  $: connected = $remoteServerState?.status === 'connected'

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
        {#if expanded}
          <ChevronDown size='1.8rem' class='flex-shrink-0 ml-auto' />
        {:else}
          <ChevronUp size='1.8rem' class='flex-shrink-0 ml-auto' />
        {/if}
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
      <div class='remote-panel'>
        {#if activeList.length}
          <div class='remote-group'>
            <div class='remote-group-head'>
              <Download size='1.4rem' />
              <span>Downloading on {label}</span>
            </div>
            {#each activeList as dl (dl.id || dl.hash || dl.name)}
              {@const pct = Math.min(100, Math.max(0, Math.round((Number(dl.progress) || 0) * 100)))}
              <div class='remote-row'>
                <div class='remote-row-info mw-0 flex-1'>
                  <div class='remote-row-name text-truncate'>{dl.name || `Episode ${dl.episode ?? ''}`}</div>
                  <div class='remote-progress-track'>
                    <div class='remote-progress-fill' style='width: {pct}%'></div>
                  </div>
                </div>
                <span class='remote-row-meta flex-shrink-0'>
                  {pct}%{#if dl.speed > 0} · {fastPrettyBytes(dl.speed)}/s{/if}
                </span>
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
              <button type='button' class='remote-row remote-row-btn' on:click={() => playSaved(ep)}>
                <Play size='1.6rem' class='flex-shrink-0' />
                <span class='remote-row-name text-truncate flex-1'>{displayTitle(ep)}</span>
                {#if ep.size > 0}
                  <span class='remote-row-meta flex-shrink-0'>{fastPrettyBytes(ep.size)}</span>
                {/if}
              </button>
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
</style>
