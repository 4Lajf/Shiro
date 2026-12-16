<script>
  import { onDestroy } from 'svelte'
  import { Trash2, Server, MoreVertical } from 'lucide-svelte'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'

  export let episode = 1
  export let title = ''
  export let watched = false
  export let onDisk = false
  export let remoteReady = false
  export let remoteLabel = 'PC'
  export let aired = true
  /** Placeholder slot for episodes that have not aired yet */
  export let blank = false
  /** AutoGrab / torrent download in progress for this episode */
  export let downloading = false
  /** 0–1 torrent progress when known */
  export let progress = 0
  /** Status line override while grabbing/downloading */
  export let statusText = ''
  /** Show per-episode delete when a real on-disk file exists */
  export let canDelete = false
  /** @type {() => void} single click — configured in Settings → Client */
  export let onSelect = () => {}
  /** @type {() => void} double click — configured in Settings → Client */
  export let onAutoGrab = () => {}
  /** @type {() => void} middle click — configured in Settings → Client */
  export let onMiddleClick = () => {}
  /** @type {(e: MouseEvent) => void} right click: the episode's menu, which names what each gesture does */
  export let onContextInfo = (_e) => {}
  /** @type {() => void} delete this episode's on-disk file(s) */
  export let onDelete = () => {}

  let clickTimer = null
  const CLICK_DELAY_MS = 280

  onDestroy(() => {
    if (clickTimer) {
      clearTimeout(clickTimer)
      clickTimer = null
    }
  })

  function handleClick () {
    if (blank || !aired) return
    if ($phoneLayout || SUPPORTS.isTV) {
      onSelect()
      return
    }
    if (clickTimer) clearTimeout(clickTimer)
    clickTimer = setTimeout(() => {
      clickTimer = null
      onSelect()
    }, CLICK_DELAY_MS)
  }

  function handleDblClick () {
    if (blank || !aired || $phoneLayout) return
    if (clickTimer) {
      clearTimeout(clickTimer)
      clickTimer = null
    }
    onAutoGrab()
  }

  function handleMouseDown (e) {
    // Prevent middle-click autoscroll while keeping middle-click actions.
    if (e.button === 1) e.preventDefault()
  }

  function handleAuxClick (e) {
    if (blank || !aired) return
    if (e.button !== 1) return
    e.preventDefault()
    if (clickTimer) {
      clearTimeout(clickTimer)
      clickTimer = null
    }
    onMiddleClick()
  }

  function handleContextMenu (e) {
    e.preventDefault()
    e.stopPropagation()
    if (clickTimer) {
      clearTimeout(clickTimer)
      clickTimer = null
    }
    onContextInfo(e)
  }

  function handleDelete (e) {
    e.preventDefault()
    e.stopPropagation()
    if (clickTimer) {
      clearTimeout(clickTimer)
      clickTimer = null
    }
    if (!canDelete) return
    onDelete()
  }

  $: progressPct = Math.min(100, Math.max(0, (Number(progress) || 0) * 100))
  $: notAired = blank || !aired
  $: downloadLabel = statusText || (progressPct > 0 ? `Downloading ${progressPct.toFixed(0)}%` : 'Looking for it…')
  // Two cues, each always shown (owner 2026-11-03: not two badges; 2026-11-09: the dots came and went): the number turns blue when
  // watched; every aired episode has a dot, filled amber when its file is on disk, an empty ring when it is not.
  // A TV keeps nothing (R528): its episode rows show no downloaded or not-downloaded dot (review of 4 Dec).
  $: missing = !SUPPORTS.isTV && !notAired && !downloading && !onDisk
</script>

<div
  class='ep-card'
  class:watched={watched && !notAired}
  class:downloading
  class:dim={!aired && !blank}
  class:blank
  class:disabled={notAired}
>
  <button data-focus-tier='none'
    type='button'
    class='ep-main'
    disabled={notAired}
    on:click={handleClick}
    on:dblclick|preventDefault={handleDblClick}
    on:mousedown={handleMouseDown}
    on:auxclick={handleAuxClick}
    on:contextmenu={handleContextMenu} data-held-menu
  >
    <div class='ep-num font-weight-bold'>{episode}</div>
    <div class='ep-body mw-0 flex-1'>
      <div class='ep-title text-truncate' class:ep-title-missing={!title && !notAired}>
        <!-- A row whose title no source has yet says so (owner 2026-11-09: "Display something if episodes titles are not avaliable"). -->
        {#if !blank}{title || (notAired ? '' : 'No title yet')}{/if}
      </div>
      {#if downloading}
        <div class='ep-progress' aria-hidden='true'>
          <div class='ep-progress-fill' style='width: {progressPct > 0 ? progressPct : 12}%'></div>
        </div>
      {/if}
    </div>
    {#if notAired}
      <span class='ep-note flex-shrink-0'>Not aired</span>
    {:else if downloading}
      <span class='ep-note ep-note-warn flex-shrink-0'>{downloadLabel}</span>
    {:else if onDisk && !SUPPORTS.isTV}
      <span class='ep-dot flex-shrink-0' role='img' aria-label='Downloaded' title='Downloaded'></span>
    {:else if remoteReady}
      <span class='ep-remote-pill flex-shrink-0' role='img' aria-label='Saved on {remoteLabel}' title='Saved on {remoteLabel}'>
        <Server size='1.1rem' strokeWidth={2.2} aria-hidden='true' />
        <span>{remoteLabel}</span>
      </span>
    {:else if missing}
      <span class='ep-dot ep-dot-empty flex-shrink-0' role='img' aria-label='Not downloaded' title='Not downloaded'></span>
    {/if}
  </button>
  {#if canDelete}
    <button
      type='button'
      data-focus-tier='danger'
      class='btn btn-square border-0 shadow-none d-flex align-items-center justify-content-center flex-shrink-0 ep-delete'
      title='Delete file'
      aria-label='Delete episode {episode} file'
      on:click={handleDelete}
    >
      <Trash2 size='1.4rem' />
    </button>
  {/if}
  {#if $phoneLayout && !blank && !notAired}
    <button
      type='button'
      class='btn btn-square border-0 shadow-none d-flex align-items-center justify-content-center flex-shrink-0 ep-more'
      aria-label='More options for episode {episode}'
      on:click={handleContextMenu}
    >
      <MoreVertical size='1.5rem' />
    </button>
  {/if}
</div>

<style>
  /* One dense line per episode, like a row of the torrent modal's Raw list. */
  .ep-card {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    padding-right: 0.5rem;
    border-radius: 0.4rem;
    background: hsla(var(--white-color-hsl), 0.03);
    color: hsla(var(--white-color-hsl), 0.9);
    min-height: 3.8rem;
    transition: background-color 0.12s ease, opacity 0.14s ease;
  }
  @media (hover: hover) {
    .ep-card:hover:not(.disabled) {
      background: hsla(var(--white-color-hsl), 0.07);
    }
  }
  :global(:root.phone) .ep-card:active:not(.disabled) {
    background: hsla(var(--white-color-hsl), 0.09);
  }
  .ep-card.blank {
    background: transparent;
    opacity: 0.5;
  }
  .ep-card.dim {
    opacity: 0.5;
  }
  .ep-main {
    display: flex;
    align-items: center;
    gap: 1rem;
    flex: 1 1 auto;
    min-width: 0;
    align-self: stretch;
    text-align: left;
    border: 0;
    background: transparent;
    color: inherit;
    padding: 0.5rem 0.5rem 0.5rem 1rem;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
  }
  .ep-main:disabled {
    cursor: default;
  }
  .ep-main:hover:not(:disabled) {
    scale: 1 !important;
    transform: none !important;
  }
  /* Native Android TV Tier 5 episode row inside LibraryDetailsPanel (lifts dimmed rows to full opacity on focus). */
  :global(:root.tv) .ep-card:focus-within,
  :global(:root.gamepad-nav) .ep-card:focus-within {
    opacity: 1 !important;
    background: var(--tv-fill-row);
    box-shadow: none;
  }
  :global(:root.tv) .ep-main:focus,
  :global(:root.gamepad-nav) .ep-main:focus {
    outline: none !important;
    box-shadow: none !important;
  }
  .ep-num {
    /* Set by the list for a show with four-digit episode numbers (LibraryDetailsPanel). */
    width: var(--ep-num-width, 2.8rem);
    flex-shrink: 0;
    font-size: 1.4rem;
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.6);
  }
  .ep-card.watched .ep-num {
    color: var(--current-color);
  }
  .ep-title {
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1.25;
  }
  .ep-title-missing {
    font-weight: 400;
    color: hsla(var(--white-color-hsl), 0.35);
  }
  .ep-delete {
    width: 2.8rem;
    height: 2.8rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
    color: var(--danger-ink);
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  /* A finger: taller episode rows and a bigger delete button, easy to hit apart (phone look of 3 Dec; rows were 33 pixels). */
  @media (pointer: coarse) {
    .ep-card {
      min-height: 4.4rem;
    }
    .ep-delete {
      width: 3.8rem;
      height: 3.8rem;
    }
  }
  @media (hover: hover) {
    .ep-delete:hover {
      background: var(--danger-fill);
      color: hsl(var(--white-color-hsl));
    }
  }
  :global(:root.tv) .ep-delete:focus,
  :global(:root.gamepad-nav) .ep-delete:focus {
    background: var(--tv-danger-focus) !important;
    color: #ffffff !important;
    box-shadow: var(--tv-shadow-disc) !important;
  }
  :global(:root.tv) .ep-delete:focus :global(svg),
  :global(:root.gamepad-nav) .ep-delete:focus :global(svg) {
    color: #ffffff !important;
  }
  .ep-progress {
    margin-top: 0.35rem;
    height: 0.3rem;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.1);
    overflow: hidden;
  }
  .ep-progress-fill {
    height: 100%;
    border-radius: inherit;
    background: var(--disk-color, var(--warning-color));
    transition: width 0.25s ease;
  }
  /* The progress bar's colours (EpisodeBar): amber on disk, the aired track's grey for an empty slot. */
  .ep-dot {
    width: 0.9rem;
    height: 0.9rem;
    margin: 0 0.5rem;
    border-radius: 50%;
    background: var(--disk-color, var(--warning-color));
  }
  .ep-dot-empty {
    background: transparent;
    box-shadow: inset 0 0 0 0.15rem hsla(var(--white-color-hsl), 0.24);
  }
  .ep-remote-pill {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0.22rem 0.55rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    font-size: 1.05rem;
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    background: hsla(var(--white-color-hsl), 0.14);
    background: color-mix(in srgb, var(--current-color) 20%, transparent);
    color: var(--current-color);
    color: color-mix(in srgb, var(--current-color) 55%, hsl(var(--white-color-hsl)));
  }
  .ep-note {
    font-size: 1.1rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    color: hsla(var(--white-color-hsl), 0.45);
  }
  .ep-note-warn {
    color: var(--disk-color, var(--warning-color));
  }
  /* A finger: "Not aired" readable on a phone (it was 9.5 pixels; review of 4 Dec). */
  @media (pointer: coarse) {
    .ep-note {
      font-size: 1.3rem;
    }
  }
  /* A TV: episode titles and "Not aired" readable from the sofa, still on one line (they were 12.5 and 10.6 pixels on a 960-wide
     TV; review of 4 Dec). */
  :global(:root.tv) .ep-title {
    font-size: 1.4rem;
  }
  :global(:root.tv) .ep-note {
    font-size: 1.35rem;
  }
  @media (hover: none) and (pointer: none) {
    .ep-title {
      font-size: 1.4rem;
    }
    .ep-note {
      font-size: 1.35rem;
    }
  }
  :global(:root.phone) .ep-card {
    gap: 6px;
    padding-right: 6px;
    min-height: 44px;
    border-radius: 0.4rem;
    transition: background-color 0.12s ease;
  }
  :global(:root.phone) .ep-card:not(.blank) {
    background: var(--phone-surface-1, var(--dark-color-light));
  }
  :global(:root.phone) .ep-main {
    border-radius: 0.4rem;
    transition: background-color 0.12s ease, transform 95ms ease;
  }
  :global(:root.phone) .ep-main:not(:disabled):active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
    transform: scale(0.985);
  }
  :global(:root.phone) .ep-dot {
    width: 8px;
    height: 8px;
    margin: 0 4px;
    transition: background-color 0.16s ease, border-color 0.16s ease;
  }
  :global(:root.phone) .ep-main {
    gap: 10px;
    padding: 8px 8px 8px 12px;
  }
  :global(:root.phone) .ep-num {
    font-size: 12px;
    line-height: 16px;
    color: hsla(var(--white-color-hsl), 0.6);
  }
  :global(:root.phone) .ep-card.watched .ep-num {
    color: var(--current-color);
  }
  :global(:root.phone) .ep-title {
    font-size: 13px;
    line-height: 18px;
    color: hsla(var(--white-color-hsl), 0.94);
  }
  :global(:root.phone) .ep-title-missing {
    color: hsla(var(--white-color-hsl), 0.42);
  }
  :global(:root.phone) .ep-note {
    font-size: 12px;
    line-height: 16px;
    color: hsla(var(--white-color-hsl), 0.56);
  }
  :global(:root.phone) .ep-progress-fill {
    background: var(--disk-color, var(--warning-color));
  }
  :global(:root.phone) .ep-note-warn {
    color: var(--disk-color, var(--warning-color));
  }
  :global(:root.phone) .ep-delete,
  :global(:root.phone) .ep-more {
    position: relative;
    width: 36px;
    height: 36px;
    margin-left: 2px;
    border-radius: 0.4rem !important;
    transform: scale(1);
    transition: background-color 0.12s ease, transform 95ms ease;
  }
  :global(:root.phone:not(.gamepad-nav)) .ep-delete:not(:active),
  :global(:root.phone:not(.gamepad-nav)) .ep-more:not(:active),
  :global(:root.phone.gamepad-nav) .ep-delete:not(:focus):not(:active),
  :global(:root.phone.gamepad-nav) .ep-more:not(:focus):not(:active) {
    background: transparent !important;
  }
  :global(:root.phone) .ep-delete {
    color: var(--phone-danger-text, var(--danger-ink));
  }
  :global(:root.phone) .ep-more {
    color: hsla(var(--white-color-hsl), 0.65);
  }
  :global(:root.phone) .ep-delete :global(svg),
  :global(:root.phone) .ep-more :global(svg) {
    width: 16px;
    height: 16px;
  }
  :global(:root.phone) .ep-delete:active,
  :global(:root.phone) .ep-more:active {
    background: var(--gray-color-light) !important;
    transform: scale(0.9);
  }
  @media (hover: hover) and (max-width: 768px) {
    .ep-delete:hover,
    .ep-more:hover {
      scale: 1 !important;
    }
  }
  :global(:root.phone) .ep-delete:active {
    color: var(--phone-danger-text, var(--danger-ink));
  }
  :global(:root.phone) .ep-more:active {
    color: hsl(var(--white-color-hsl));
  }
  @media (prefers-reduced-motion: reduce) {
    :global(:root.phone) .ep-main:not(:disabled):active,
    :global(:root.phone) .ep-delete:active,
    :global(:root.phone) .ep-more:active {
      transform: none;
    }
  }
  :global(:root.phone) .ep-delete::after,
  :global(:root.phone) .ep-more::after {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
</style>
