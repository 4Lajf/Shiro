<script>
  import { onMount, tick } from 'svelte'
  import {
    X, Cast, RefreshCw, Send,
    ChevronUp, ChevronDown, ChevronLeft, ChevronRight,
    Undo2, House, Menu,
    Rewind, FastForward, Play, Pause, SkipBack, SkipForward, Square,
    Minus, Plus, VolumeX, Captions, AudioLines
  } from 'lucide-svelte'
  import { settings } from '@/modules/settings.js'
  import { page, registerBackOverlay } from '@/modules/navigation.js'
  import { nowPlaying } from '@/components/MediaHandler.svelte'
  import { refreshRemoteDevices } from '@/modules/remoteServer/client.js'
  import {
    tvRemoteOpen, tvCastBrowseMode, tvCastTargetId, onlineTvDevices,
    castToTv, handoffPlaybackToDevice, localPlaybackSnapshot
  } from '@/modules/remoteServer/tvCast.js'
  import { scrimFade, modalPop } from '@/modules/motion.js'

  let busy = false
  let refreshing = false
  let shellEl = null
  let previousFocus = null
  let wasOpen = false

  $: targetList = $onlineTvDevices || []
  $: connected = targetList.length > 0
  $: selectedId = targetList.some((d) => d.deviceId === $tvCastTargetId) ? $tvCastTargetId : (targetList[0]?.deviceId || '')
  $: selectedTv = targetList.find((d) => d.deviceId === selectedId) || null
  $: seekSec = Number($settings?.playerSeek) || 5

  // What "Send to TV" hands over: the local player first, else the last thing opened.
  $: snapMedia = $localPlaybackSnapshot?.media?.id ? $localPlaybackSnapshot.media : null
  $: sendMedia = snapMedia || ($nowPlaying?.media?.id ? $nowPlaying.media : null)
  $: sendEp = snapMedia ? ($localPlaybackSnapshot?.episode ?? null) : ($nowPlaying?.episode ?? null)
  $: sendTitle = sendMedia ? (sendMedia.title?.userPreferred || sendMedia.title?.romaji || 'Current episode') : ''

  $: if ($tvRemoteOpen && !wasOpen) {
    wasOpen = true
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    refreshRemoteDevices().catch(() => {})
    tick().then(() => {
      const target = shellEl?.querySelector('.rm-ok:not([disabled])') || shellEl?.querySelector('button:not([disabled])')
      target?.focus?.({ preventScroll: true })
    })
  } else if (!$tvRemoteOpen && wasOpen) {
    wasOpen = false
    if (previousFocus && previousFocus.isConnected) previousFocus.focus({ preventScroll: true })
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

  function selectTarget (id) {
    tvCastTargetId.set(id)
  }

  // Never gated on `busy`: a held or repeated D-pad / seek / volume press must reach the TV every time.
  function send (command, payload = {}) {
    if (!connected) return
    return castToTv(command, payload, selectedId)
  }
  const dpad = (key) => send('dpad', { key })

  async function refresh () {
    if (refreshing) return
    refreshing = true
    try { await refreshRemoteDevices() } catch {} finally { refreshing = false }
  }

  function openBrowseAndCast () {
    if (!connected) return
    tvCastBrowseMode.set(true)
    close()
    if (page.value !== page.SEARCH) page.navigateTo(page.SEARCH)
  }

  async function sendCurrentEpisode () {
    if (busy || !connected || !sendMedia) return
    busy = true
    try {
      if (snapMedia) {
        await handoffPlaybackToDevice(selectedId)
      } else {
        await castToTv('playEpisode', { anilistId: sendMedia.id, episode: sendEp, title: sendTitle }, selectedId)
      }
    } finally {
      busy = false
    }
  }
</script>

{#if $tvRemoteOpen}
  <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
  <div
    class='rm-scrim'
    in:scrimFade|global={{ duration: 190 }}
    out:scrimFade|global={{ duration: 150 }}
    on:click|self={close}
  >
    <div
      class='rm-shell'
      class:is-offline={!connected}
      role='dialog'
      aria-modal='true'
      aria-label='TV Remote'
      bind:this={shellEl}
      in:modalPop|global={{ duration: 220, sheetOnPhone: true }}
      out:modalPop|global={{ duration: 170, sheetOnPhone: true, out: true }}
    >
      <!-- Header strip -->
      <header class='rm-head'>
        <div class='rm-tv' aria-live='polite'>
          <span class='rm-led' data-state={connected ? 'on' : 'off'} aria-hidden='true' />
          <span class='rm-tv-name'>{selectedTv?.deviceName || 'No TV connected'}</span>
        </div>
        <button type='button' class='rm-cast-pill' title='Browse & Cast' disabled={!connected} on:click={openBrowseAndCast}>
          <Cast size='16' strokeWidth='2.2' />
          <span>Browse & Cast</span>
        </button>
        <button type='button' class='rm-close' aria-label='Close' title='Close' on:click={close}>
          <X size='20' strokeWidth='2.4' />
        </button>
      </header>

      {#if targetList.length > 1}
        <div class='rm-targets' role='radiogroup' aria-label='TV'>
          {#each targetList as dev (dev.deviceId)}
            <button
              type='button'
              role='radio'
              aria-checked={dev.deviceId === selectedId}
              class='rm-target'
              class:active={dev.deviceId === selectedId}
              on:click={() => selectTarget(dev.deviceId)}
            >{dev.deviceName}</button>
          {/each}
        </div>
      {/if}

      <!-- Context / now playing strip -->
      {#if !connected}
        <div class='rm-context rm-empty'>
          <div class='rm-empty-copy'>
            <div class='rm-empty-hint'>Open Shiru on your TV, then refresh.</div>
          </div>
          <button type='button' class='rm-refresh' title='Refresh' aria-label='Refresh' disabled={refreshing} on:click={refresh}>
            <RefreshCw size='16' strokeWidth='2.2' />
          </button>
        </div>
      {:else if sendMedia}
        <button type='button' class='rm-context rm-send' disabled={busy} on:click={sendCurrentEpisode}>
          <Send size='16' strokeWidth='2.2' />
          <span class='rm-send-label'>Send to TV: {sendTitle}{#if sendEp != null} · Ep {sendEp}{/if}</span>
        </button>
      {/if}

      <div class='rm-body'>
        <!-- D-pad + OK -->
        <div class='rm-dpad' role='group' aria-label='Direction pad'>
          <button type='button' class='rm-dir is-up' title='Up' aria-label='Up' disabled={!connected} on:click={() => dpad('up')}><ChevronUp size='26' strokeWidth='2.4' /></button>
          <button type='button' class='rm-dir is-right' title='Right' aria-label='Right' disabled={!connected} on:click={() => dpad('right')}><ChevronRight size='26' strokeWidth='2.4' /></button>
          <button type='button' class='rm-dir is-down' title='Down' aria-label='Down' disabled={!connected} on:click={() => dpad('down')}><ChevronDown size='26' strokeWidth='2.4' /></button>
          <button type='button' class='rm-dir is-left' title='Left' aria-label='Left' disabled={!connected} on:click={() => dpad('left')}><ChevronLeft size='26' strokeWidth='2.4' /></button>
          <button type='button' class='rm-ok' title='OK' aria-label='OK' disabled={!connected} on:click={() => dpad('ok')}>OK</button>
        </div>

        <!-- System navigation -->
        <div class='rm-grid3' role='group' aria-label='Navigation'>
          <button type='button' class='rm-key' title='Back' aria-label='Back' disabled={!connected} on:click={() => dpad('back')}><Undo2 size='21' strokeWidth='2.2' /></button>
          <button type='button' class='rm-key' title='Home' aria-label='Home' disabled={!connected} on:click={() => dpad('home')}><House size='21' strokeWidth='2.2' /></button>
          <button type='button' class='rm-key' title='Menu' aria-label='Menu' disabled={!connected} on:click={() => dpad('menu')}><Menu size='21' strokeWidth='2.2' /></button>
        </div>

        <!-- Media transport -->
        <div class='rm-transport' role='group' aria-label='Playback'>
          <div class='rm-grid3'>
            <button type='button' class='rm-key' title='Rewind {seekSec}s' aria-label='Rewind {seekSec}s' disabled={!connected} on:click={() => send('seekRelative', { delta: -seekSec })}><Rewind size='21' fill='currentColor' /></button>
            <button type='button' class='rm-key rm-play' title='Play / Pause' aria-label='Play / Pause' disabled={!connected} on:click={() => send('toggle')}>
              <span class='rm-pp' aria-hidden='true'><Play size='22' fill='currentColor' /><Pause size='22' fill='currentColor' /></span>
            </button>
            <button type='button' class='rm-key' title='Forward {seekSec}s' aria-label='Forward {seekSec}s' disabled={!connected} on:click={() => send('seekRelative', { delta: seekSec })}><FastForward size='21' fill='currentColor' /></button>
          </div>
          <div class='rm-grid3'>
            <button type='button' class='rm-chip' title='Previous Episode' aria-label='Previous Episode' disabled={!connected} on:click={() => send('prev')}><SkipBack size='17' fill='currentColor' /></button>
            <button type='button' class='rm-chip' title='Stop Playback' aria-label='Stop Playback' disabled={!connected} on:click={() => send('stop')}><Square size='14' fill='currentColor' /></button>
            <button type='button' class='rm-chip' title='Next Episode' aria-label='Next Episode' disabled={!connected} on:click={() => send('next')}><SkipForward size='17' fill='currentColor' /></button>
          </div>
        </div>

        <!-- Hardware row: track keys flank the volume rocker -->
        <div class='rm-hw' role='group' aria-label='Volume and tracks'>
          <div class='rm-hw-slot'>
            <button type='button' class='rm-key' title='Subtitles' aria-label='Subtitles' disabled={!connected} on:click={() => send('subtitles')}><Captions size='21' strokeWidth='2.2' /></button>
            <span class='rm-cap' aria-hidden='true'>Subtitles</span>
          </div>
          <div class='rm-hw-slot'>
            <div class='rm-rocker'>
              <button type='button' title='Volume Down' aria-label='Volume Down' disabled={!connected} on:click={() => send('volume', { delta: -10 })}><Minus size='20' strokeWidth='2.6' /></button>
              <button type='button' class='rm-mute' title='Mute / Unmute' aria-label='Mute / Unmute' disabled={!connected} on:click={() => send('mute')}><VolumeX size='18' strokeWidth='2.2' /></button>
              <button type='button' title='Volume Up' aria-label='Volume Up' disabled={!connected} on:click={() => send('volume', { delta: 10 })}><Plus size='20' strokeWidth='2.6' /></button>
            </div>
            <span class='rm-cap' aria-hidden='true'>Volume</span>
          </div>
          <div class='rm-hw-slot'>
            <button type='button' class='rm-key' title='Audio Track' aria-label='Audio Track' disabled={!connected} on:click={() => send('audioTrack')}><AudioLines size='21' strokeWidth='2.2' /></button>
            <span class='rm-cap' aria-hidden='true'>Audio</span>
          </div>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  /* ---------- Tokens (follow the theme: Dark, AMOLED, phone surfaces) ---------- */
  .rm-scrim {
    --rm-bg: var(--phone-bg, hsl(var(--dark-color-hsl)));
    --rm-shell: hsl(var(--dark-color-light-hsl));
    --rm-key: var(--phone-surface-2, hsl(var(--dark-color-very-light-hsl)));
    --rm-key-press: var(--gray-color-light);
    --rm-well: hsl(var(--dark-color-hsl));
    --rm-edge: hsla(var(--white-color-hsl), 0.08);
    --rm-edge-strong: hsla(var(--white-color-hsl), 0.14);
    --rm-ink: hsla(var(--white-color-hsl), 0.94);
    --rm-ink-dim: hsla(var(--white-color-hsl), 0.58);
    --rm-face: hsl(var(--white-color-hsl));
    --rm-face-ink: hsl(var(--dark-color-hsl));
    --rm-face-press: hsla(var(--white-color-hsl), 0.74);
    --rm-led-on: var(--completed-color);
    --rm-led-off: hsla(var(--white-color-hsl), 0.26);
    --rm-lift: inset 0 1px 0 hsla(var(--white-color-hsl), 0.05), 0 2px 4px hsla(var(--black-color-hsl), 0.45);
    --rm-tap: var(--phone-tap, 95ms);

    /* Sizes scale with the screen so a 360x640 phone and a 412x915 phone both fit without scrolling. */
    --rm-dpad: clamp(176px, min(62vw, 30vh), 248px);
    --rm-key-size: clamp(46px, 6.6vh, 58px);
    --rm-play-size: clamp(60px, 8.8vh, 76px);
    --rm-chip-h: clamp(36px, 5vh, 42px);
    --rm-cols: min(100%, 312px);

    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    width: 100%;
    height: 100vh;
    z-index: 1050;
    display: flex;
    align-items: stretch;
    justify-content: center;
    background: var(--rm-bg);
  }
  @supports (height: 100dvh) {
    .rm-scrim {
      --rm-dpad: clamp(176px, min(62vw, 30dvh), 248px);
      --rm-key-size: clamp(46px, 6.6dvh, 58px);
      --rm-play-size: clamp(60px, 8.8dvh, 76px);
      --rm-chip-h: clamp(36px, 5dvh, 42px);
      height: 100dvh;
    }
  }

  /* ---------- Shell: full-bleed handset (phone / narrow window) ---------- */
  .rm-shell {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: 100%;
    max-width: 480px;
    height: 100%;
    padding:
      calc(var(--safe-area-top, env(safe-area-inset-top, 0px)) + 10px)
      16px
      calc(max(var(--safe-area-bottom, env(safe-area-inset-bottom, 0px)), var(--safe-area-navigation-bottom, 0px)) + 16px);
    background: var(--rm-bg);
    color: var(--rm-ink);
    overflow-x: hidden;
    overflow-y: auto; /* only scrolls when it cannot fit (short landscape) */
    overscroll-behavior: contain;
    -webkit-user-select: none;
    user-select: none;
  }

  .rm-shell button {
    appearance: none;
    margin: 0;
    padding: 0;
    border: 0;
    font: inherit;
    color: inherit;
    background: transparent;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    touch-action: manipulation;
  }
  .rm-shell button:disabled { cursor: default; }
  :global(:root:not(.tv):not(.gamepad-nav)) .rm-shell button:focus-visible {
    outline: 2px solid var(--white-color);
    outline-offset: 2px;
    box-shadow: none !important;
  }

  /* ---------- Header ---------- */
  .rm-head {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    flex-shrink: 0;
  }
  .rm-tv {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    flex: 1 1 auto;
    padding-left: 4px;
  }
  .rm-led {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--rm-led-off);
    transition: background-color 0.2s ease;
  }
  .rm-led[data-state='on'] { background: var(--rm-led-on); }
  .rm-tv-name {
    font-size: 15px;
    line-height: 20px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .is-offline .rm-tv-name { color: var(--rm-ink-dim); font-weight: 500; }

  .rm-cast-pill {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    height: 36px;
    padding: 0 14px 0 12px !important;
    flex-shrink: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0 !important;
    background: var(--rm-key) !important;
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
    transition: background-color var(--rm-tap) ease, transform var(--rm-tap) ease;
  }
  .rm-cast-pill:active:not(:disabled) { transform: scale(0.96); background: var(--rm-key-press) !important; }
  .rm-cast-pill:disabled { opacity: 0.38; }

  .rm-close {
    width: 40px;
    height: 40px;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--base-border-radius, 0.4rem);
    color: var(--rm-ink-dim) !important;
    transition: background-color var(--rm-tap) ease, color var(--rm-tap) ease, transform var(--rm-tap) ease;
  }
  .rm-close:active { transform: scale(0.92); background: var(--rm-key) !important; color: var(--rm-ink) !important; }
  @media (hover: hover) {
    :global(:root:not(.tv):not(.gamepad-nav)) .rm-close:hover { background: var(--rm-key) !important; color: var(--rm-ink) !important; }
    :global(:root:not(.tv):not(.gamepad-nav)) .rm-cast-pill:hover:not(:disabled) { background: var(--rm-key-press) !important; }
  }

  /* ---------- TV switcher ---------- */
  .rm-targets {
    display: flex;
    gap: 6px;
    flex-shrink: 0;
    overflow-x: auto;
    scrollbar-width: none;
    margin: -4px -16px 0;
    padding: 0 16px;
  }
  .rm-targets::-webkit-scrollbar { display: none; }
  .rm-target {
    height: 36px;
    min-height: 36px;
    padding: 0 12px !important;
    flex-shrink: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0 !important;
    background: var(--rm-key) !important;
    font-size: 12.5px;
    font-weight: 600;
    white-space: nowrap;
    color: var(--rm-ink-dim) !important;
    transition: background-color var(--rm-tap) ease, color var(--rm-tap) ease;
  }
  .rm-target.active:not(:focus) {
    background: var(--rm-key-press) !important;
    color: var(--rm-ink) !important;
  }

  /* ---------- Context strip ---------- */
  .rm-context { flex-shrink: 0; min-height: 48px; }
  .rm-send {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    width: 100%;
    height: 48px;
    padding: 0 18px !important;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0 !important;
    background: var(--rm-key) !important;
    font-size: 14px;
    font-weight: 600;
    transition: background-color var(--rm-tap) ease, transform var(--rm-tap) ease;
  }
  .rm-send :global(svg) { flex-shrink: 0; }
  .rm-send:active:not(:disabled) { transform: scale(0.98); background: var(--rm-key-press) !important; }
  .rm-send:disabled { opacity: 0.6; }
  .rm-send-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .rm-empty {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 8px 10px 16px;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--rm-key);
    border: 1px solid var(--rm-edge);
  }
  .rm-empty-copy { flex: 1 1 auto; min-width: 0; }
  .rm-empty-title { font-size: 14px; line-height: 18px; font-weight: 600; }
  .rm-empty-hint { font-size: 12.5px; line-height: 16px; color: var(--rm-ink-dim); }
  .rm-refresh {
    width: 36px;
    height: 36px;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--rm-key-press) !important;
    transition: transform var(--rm-tap) ease, opacity 0.14s ease;
  }
  .rm-refresh:active:not(:disabled) { transform: scale(0.92); }
  .rm-refresh:disabled { opacity: 0.5; }

  /* ---------- Body ---------- */
  .rm-body {
    flex: 1 0 auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-evenly;
    gap: 10px;
    transition: opacity 0.2s ease;
  }
  .is-offline .rm-body { opacity: 0.38; }

  /* D-pad: one raised ring cut into four quarter-wedges, OK disc sitting in a recess. */
  .rm-dpad {
    position: relative;
    flex-shrink: 0;
    width: var(--rm-dpad);
    height: var(--rm-dpad);
    border-radius: 50%;
    background: linear-gradient(180deg, hsla(var(--white-color-hsl), 0.04), transparent 55%), var(--rm-key);
    border: 1px solid var(--rm-edge-strong);
    box-shadow:
      inset 0 1px 0 hsla(var(--white-color-hsl), 0.06),
      0 2px 4px hsla(var(--black-color-hsl), 0.4),
      0 14px 30px hsla(var(--black-color-hsl), 0.5);
    overflow: hidden;
    isolation: isolate;
  }
  .rm-dir {
    --pad: calc(var(--rm-dpad) * 0.075);
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    display: flex;
    color: var(--rm-ink-dim) !important;
    transition: background-color var(--rm-tap) ease, color var(--rm-tap) ease;
  }
  .rm-dir.is-up    { clip-path: polygon(50% 50%, 0 0, 100% 0);       align-items: flex-start; justify-content: center;     padding-top: var(--pad) !important; }
  .rm-dir.is-right { clip-path: polygon(50% 50%, 100% 0, 100% 100%); align-items: center;     justify-content: flex-end;   padding-right: var(--pad) !important; }
  .rm-dir.is-down  { clip-path: polygon(50% 50%, 100% 100%, 0 100%); align-items: flex-end;   justify-content: center;     padding-bottom: var(--pad) !important; }
  .rm-dir.is-left  { clip-path: polygon(50% 50%, 0 100%, 0 0);       align-items: center;     justify-content: flex-start; padding-left: var(--pad) !important; }
  .rm-dir:active:not(:disabled) {
    outline: none;
    background: var(--rm-key-press) !important;
    color: var(--rm-ink) !important;
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .rm-dir:focus-visible {
    outline: none;
    background: var(--rm-key-press) !important;
    color: var(--rm-ink) !important;
  }
  @media (hover: hover) {
    :global(:root:not(.tv):not(.gamepad-nav)) .rm-dir:hover:not(:disabled) { color: var(--rm-ink) !important; }
  }

  .rm-ok {
    position: absolute;
    top: 25%;
    right: 25%;
    bottom: 25%;
    left: 25%;
    z-index: 1;
    border-radius: 50%;
    border: calc(var(--rm-dpad) * 0.028) solid var(--rm-well) !important; /* the recess around the disc */
    background: linear-gradient(180deg, hsla(var(--white-color-hsl), 0.06), transparent 60%), var(--rm-key) !important;
    box-shadow: 0 0 0 1px var(--rm-edge), inset 0 1px 0 hsla(var(--white-color-hsl), 0.07);
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.08em;
    transition: transform var(--rm-tap) ease, background-color var(--rm-tap) ease;
  }
  .rm-ok:active:not(:disabled) { transform: scale(0.95); background: var(--rm-key-press) !important; }

  /* One 3-column system so Back/Home/Menu, the transport keys and the chips line up. */
  .rm-grid3 {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    justify-items: center;
    align-items: center;
    width: var(--rm-cols);
    flex-shrink: 0;
  }

  .rm-key {
    width: var(--rm-key-size);
    height: var(--rm-key-size);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    background: var(--rm-key) !important;
    border: 0 !important;
    box-shadow: var(--rm-lift);
    transition: transform var(--rm-tap) ease, background-color var(--rm-tap) ease, box-shadow var(--rm-tap) ease;
  }
  .rm-key:active:not(:disabled) { transform: scale(0.92); background: var(--rm-key-press) !important; box-shadow: none; }

  /* The one bright key on the remote. */
  .rm-play {
    width: var(--rm-play-size);
    height: var(--rm-play-size);
    background: var(--rm-face) !important;
    color: var(--rm-face-ink) !important;
    border-color: transparent !important;
    box-shadow: 0 6px 16px hsla(var(--black-color-hsl), 0.45);
  }
  .rm-play:active:not(:disabled) { background: var(--rm-face-press) !important; }
  .rm-pp { display: inline-flex; align-items: center; }
  .rm-pp :global(svg + svg) { margin-left: -5px; }

  .rm-transport {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    flex-shrink: 0;
  }
  .rm-chip {
    height: var(--rm-chip-h);
    min-width: 64px;
    padding: 0 16px !important;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0 !important;
    background: var(--rm-key) !important;
    color: var(--rm-ink-dim) !important;
    transition: transform var(--rm-tap) ease, background-color var(--rm-tap) ease, color var(--rm-tap) ease;
  }
  .rm-chip:active:not(:disabled) { transform: scale(0.94); background: var(--rm-key-press) !important; color: var(--rm-ink) !important; }

  /* Hardware row */
  .rm-hw {
    display: grid;
    grid-template-columns: var(--rm-key-size) 1fr var(--rm-key-size);
    column-gap: 16px;
    align-items: start;
    width: var(--rm-cols);
    flex-shrink: 0;
  }
  .rm-hw-slot {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .rm-cap {
    font-size: 10.5px;
    line-height: 12px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--rm-ink-dim);
    white-space: nowrap;
  }
  .rm-rocker {
    display: flex;
    width: 100%;
    height: var(--rm-key-size);
    border-radius: 0.6rem;
    background: var(--rm-key);
    border: 0;
    box-shadow: var(--rm-lift);
    overflow: hidden;
  }
  .rm-rocker button {
    flex: 1 1 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background-color var(--rm-tap) ease;
  }
  .rm-rocker button + button { box-shadow: inset 1px 0 0 var(--rm-edge); }
  .rm-rocker .rm-mute { flex: 0 0 48px; }
  .rm-rocker .rm-mute:not(:focus) { color: var(--rm-ink-dim) !important; }
  .rm-rocker button:active:not(:disabled) { background: var(--rm-key-press) !important; color: var(--rm-ink) !important; }

  /* ---------- Short screens (360x640 and similar) ---------- */
  @media (max-height: 680px) {
    .rm-shell { gap: 8px; }
    .rm-body { gap: 8px; }
    .rm-cap { display: none; }
  }
  @media (max-height: 520px) {
    .rm-body { justify-content: flex-start; }
  }

  /* ---------- Desktop / tablet: centred full-height handset ---------- */
  @media (min-width: 576px) and (min-height: 600px) {
    :global(:root:not(.phone)) .rm-scrim {
      align-items: center;
      padding: 24px;
      background: hsla(var(--black-color-hsl), 0.78);
    }
    :global(:root:not(.phone)) .rm-shell {
      --rm-dpad: clamp(176px, 28vh, 236px);
      --rm-key-size: clamp(46px, 6vh, 56px);
      --rm-play-size: clamp(60px, 8vh, 72px);
      width: 392px;
      max-width: 100%;
      height: min(880px, calc(100vh - 48px));
      padding: 20px 22px 26px;
      border-radius: 48px;
      background: var(--rm-shell);
      border: 1px solid var(--rm-edge-strong);
      box-shadow:
        inset 0 1px 0 hsla(var(--white-color-hsl), 0.06),
        0 30px 80px hsla(var(--black-color-hsl), 0.6);
    }
    @supports (height: 100dvh) {
      :global(:root:not(.phone)) .rm-shell {
        --rm-dpad: clamp(176px, 28dvh, 236px);
        --rm-key-size: clamp(46px, 6dvh, 56px);
        --rm-play-size: clamp(60px, 8dvh, 72px);
        height: min(880px, calc(100dvh - 48px));
      }
    }
    :global(:root:not(.phone)) .rm-targets { margin: -4px -22px 0; padding: 0 22px; }
  }

  @media (prefers-reduced-motion: reduce) {
    .rm-shell button { transition: none !important; }
  }
</style>
