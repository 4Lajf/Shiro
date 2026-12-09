<script>
  import { onMount, tick } from 'svelte'
  import { X, Tv, Play, Pause, SkipBack, SkipForward, Rewind, FastForward, Volume2, Volume1, VolumeX, Square, Search, Send } from 'lucide-svelte'
  import { settings } from '@/modules/settings.js'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { nowPlaying } from '@/components/MediaHandler.svelte'
  import { remoteConnectedDevices, refreshRemoteDevices } from '@/modules/remoteServer/client.js'
  import { remoteHostStatus } from '@/modules/remoteServer/hostBridge.js'
  import { tvRemoteOpen, castToTv, handoffPlaybackToDevice, localPlaybackSnapshot } from '@/modules/remoteServer/tvCast.js'
  import { scrimFade, modalPop } from '@/modules/motion.js'

  let selectedDeviceId = ''
  let searchQuery = ''
  let busy = false
  let cardEl = null
  let previousFocus = null
  let wasOpen = false

  $: hostDevices = $remoteHostStatus?.connectedDevices || []
  $: clientDevices = $remoteConnectedDevices || []
  $: allDevices = (() => {
    const map = new Map()
    for (const d of [...hostDevices, ...clientDevices]) {
      if (d?.deviceId) map.set(d.deviceId, d)
    }
    return [...map.values()]
  })()
  $: tvDevices = allDevices.filter((d) => d.deviceKind === 'tv')
  $: targetList = tvDevices.length ? tvDevices : allDevices
  $: if (!targetList.length) {
    selectedDeviceId = ''
  } else if (!targetList.some((d) => d.deviceId === selectedDeviceId)) {
    selectedDeviceId = targetList[0].deviceId
  }
  $: seekSec = Number($settings?.playerSeek) || 5
  $: activeMedia = $nowPlaying?.media || null
  $: activeEp = $nowPlaying?.episode ?? null

  $: if ($tvRemoteOpen && !wasOpen) {
    wasOpen = true
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    refreshRemoteDevices().catch(() => {})
    tick().then(() => {
      const target = cardEl?.querySelector('button:not([disabled]), input:not([disabled])')
      target?.focus?.({ preventScroll: true })
    })
  } else if (!$tvRemoteOpen && wasOpen) {
    wasOpen = false
    if (previousFocus && previousFocus.isConnected) {
      previousFocus.focus({ preventScroll: true })
    }
    previousFocus = null
  }

  function close () {
    tvRemoteOpen.set(false)
  }

  onMount(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && $tvRemoteOpen) {
        e.preventDefault()
        e.stopImmediatePropagation()
        close()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    const unregBack = registerBackOverlay(() => {
      if (!$tvRemoteOpen) return false
      close()
      return true
    })
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      unregBack()
    }
  })

  async function send (command, payload = {}) {
    if (busy) return
    busy = true
    try {
      await castToTv(command, payload, selectedDeviceId)
    } finally {
      busy = false
    }
  }

  async function sendSearch () {
    const q = searchQuery.trim()
    if (!q) return
    await send('search', { query: q })
    searchQuery = ''
  }

  async function sendCurrentEpisode () {
    if (busy) return
    if ($localPlaybackSnapshot?.media?.id) {
      busy = true
      try {
        await handoffPlaybackToDevice(selectedDeviceId)
      } finally {
        busy = false
      }
      return
    }
    if (!activeMedia?.id) return
    await send('playEpisode', {
      anilistId: activeMedia.id,
      episode: activeEp,
      title: activeMedia.title?.userPreferred || activeMedia.title?.romaji || ''
    })
  }
</script>

{#if $tvRemoteOpen}
  <!-- svelte-ignore a11y-click-events-have-key-events -->
  <div
    class='tv-remote-backdrop'
    role='dialog'
    aria-modal='true'
    aria-label='TV Remote Control'
    in:scrimFade|global={{ duration: 190 }}
    out:scrimFade|global={{ duration: 150 }}
    on:click|self={close}
  >
    <div
      class='tv-remote-card'
      bind:this={cardEl}
      in:modalPop|global={{ duration: 220, sheetOnPhone: true }}
      out:modalPop|global={{ duration: 170, sheetOnPhone: true, out: true }}
    >
      <div class='tv-remote-head'>
        <div class='d-flex align-items-center' style='gap: 0.7rem;'>
          <Tv size='2rem' />
          <span class='font-weight-bold font-size-16'>TV Remote & Cast</span>
        </div>
        <button type='button' class='tv-remote-close' aria-label='Close' on:click={close}>
          <X size='1.8rem' />
        </button>
      </div>

      {#if targetList.length > 1}
        <div class='tv-remote-targets'>
          {#each targetList as dev (dev.deviceId)}
            <button
              type='button'
              class='btn btn-sm {selectedDeviceId === dev.deviceId ? "btn-primary" : "btn-dark"}'
              on:click={() => { selectedDeviceId = dev.deviceId }}
            >
              {dev.deviceName}
            </button>
          {/each}
        </div>
      {:else if targetList.length === 1}
        <div class='tv-remote-status text-success'>
          Connected: {targetList[0].deviceName}
        </div>
      {:else}
        <div class='tv-remote-status text-muted'>
          No TV is currently connected. Open Shiru on your Android TV while paired to this server.
        </div>
      {/if}

      {#if activeMedia?.id}
        <button type='button' class='btn btn-primary w-full d-flex align-items-center justify-content-center' style='gap: 0.6rem;' disabled={!targetList.length || busy} on:click={sendCurrentEpisode}>
          <Send size='1.5rem' />
          <span class='text-truncate'>Continue on TV: {activeMedia.title?.userPreferred || activeMedia.title?.romaji || 'Current'}{#if activeEp != null} · Ep {activeEp}{/if}</span>
        </button>
      {/if}

      <div class='tv-remote-transport'>
        <button type='button' class='tv-btn' title='Previous Episode' disabled={!targetList.length} on:click={() => send('prev')}><SkipBack size='2rem' /></button>
        <button type='button' class='tv-btn' title='Rewind {seekSec}s' disabled={!targetList.length} on:click={() => send('seekRelative', { delta: -seekSec })}><Rewind size='2rem' /></button>
        <button type='button' class='tv-btn tv-btn-primary' title='Play / Pause' disabled={!targetList.length} on:click={() => send('toggle')}><Play size='2.2rem' /><Pause size='2.2rem' /></button>
        <button type='button' class='tv-btn' title='Forward {seekSec}s' disabled={!targetList.length} on:click={() => send('seekRelative', { delta: seekSec })}><FastForward size='2rem' /></button>
        <button type='button' class='tv-btn' title='Next Episode' disabled={!targetList.length} on:click={() => send('next')}><SkipForward size='2rem' /></button>
      </div>

      <div class='tv-remote-row'>
        <button type='button' class='tv-btn' title='Volume Down' disabled={!targetList.length} on:click={() => send('volume', { delta: -10 })}><Volume1 size='1.8rem' /><span>-10%</span></button>
        <button type='button' class='tv-btn' title='Mute / Unmute' disabled={!targetList.length} on:click={() => send('mute')}><VolumeX size='1.8rem' /><span>Mute</span></button>
        <button type='button' class='tv-btn' title='Volume Up' disabled={!targetList.length} on:click={() => send('volume', { delta: 10 })}><Volume2 size='1.8rem' /><span>+10%</span></button>
        <button type='button' class='tv-btn' title='Stop Playback' disabled={!targetList.length} on:click={() => send('stop')}><Square size='1.6rem' /><span>Stop</span></button>
      </div>

      <form class='tv-remote-search' on:submit|preventDefault={sendSearch}>
        <input type='text' class='form-control bg-dark flex-1' placeholder='Search anime on TV…' bind:value={searchQuery} />
        <button type='submit' class='btn btn-dark d-flex align-items-center' style='gap: 0.4rem;' disabled={!targetList.length || !searchQuery.trim()}>
          <Search size='1.5rem' /><span>Send</span>
        </button>
      </form>
    </div>
  </div>
{/if}

<style>
  .tv-remote-backdrop {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 1050;
    background: rgba(0, 0, 0, 0.68);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1.6rem;
  }
  .tv-remote-card {
    width: 100%;
    max-width: 42rem;
    background: var(--dark-color, #17191c);
    border: 0.1rem solid hsla(0, 0%, 100%, 0.14);
    border-radius: 1.2rem;
    padding: 1.8rem;
    display: flex;
    flex-direction: column;
    gap: 1.2rem;
    color: rgba(255, 255, 255, 0.94);
    box-shadow: 0 1.4rem 4rem rgba(0, 0, 0, 0.55);
  }
  .tv-remote-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .tv-remote-close {
    width: 3.4rem;
    height: 3.4rem;
    border-radius: 0.6rem;
    border: 0;
    background: transparent;
    color: inherit;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background-color 0.14s ease, transform var(--phone-tap, 95ms) ease;
  }
  .tv-remote-close:hover { background: hsla(0, 0%, 100%, 0.1); }
  .tv-remote-targets {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
  }
  .tv-remote-status {
    font-size: 1.3rem;
  }
  .tv-remote-transport {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 0.6rem;
  }
  .tv-remote-row {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 0.6rem;
  }
  .tv-btn {
    min-height: 4.4rem;
    border-radius: 0.8rem;
    border: 0.1rem solid hsla(0, 0%, 100%, 0.1);
    background: hsla(0, 0%, 100%, 0.06);
    color: inherit;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    font-size: 1.25rem;
    cursor: pointer;
    transition: background-color 0.14s ease, transform 0.1s ease, opacity 0.14s ease;
  }
  .tv-btn:hover:not(:disabled) { background: hsla(0, 0%, 100%, 0.14); }
  .tv-btn:active:not(:disabled) { background: hsla(0, 0%, 100%, 0.18); }
  .tv-btn:disabled { opacity: 0.4; cursor: not-allowed; }
  .tv-btn-primary {
    background: var(--accent-color, #4f8cff);
    color: #fff;
    border-color: transparent;
  }
  .tv-remote-search {
    display: flex;
    gap: 0.6rem;
  }
  :global(:root.phone) .tv-remote-backdrop {
    align-items: flex-end;
    padding: 0;
  }
  :global(:root.phone) .tv-remote-card {
    max-width: 100%;
    border: 0;
    border-top: 1px solid hsla(0, 0%, 100%, 0.09);
    border-radius: 20px 20px 0 0;
    background: var(--phone-sheet, hsl(220, 10%, 13%));
    padding: 18px 16px max(18px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px));
  }
</style>
