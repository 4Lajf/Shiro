<script>
  import { Trash2 } from 'lucide-svelte'

  export let episode = 1
  export let title = ''
  export let watched = false
  export let onDisk = false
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
  /** @type {() => void} right click — configured in Settings → Client */
  export let onContextInfo = () => {}
  /** @type {() => void} delete this episode's on-disk file(s) */
  export let onDelete = () => {}

  let clickTimer = null
  const CLICK_DELAY_MS = 280

  function handleClick () {
    if (blank || !aired) return
    if (clickTimer) clearTimeout(clickTimer)
    clickTimer = setTimeout(() => {
      clickTimer = null
      onSelect()
    }, CLICK_DELAY_MS)
  }

  function handleDblClick () {
    if (blank || !aired) return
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
    onContextInfo()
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
  $: downloadLabel = statusText || (progressPct > 0 ? `Downloading ${progressPct.toFixed(0)}%` : 'Grabbing…')
  // The torrent modal's chip palette: green good (on disk), amber in progress, red missing; watched in the
  // progress bar's blue.
  /** @type {Array<{ text: string, kind: string }>} */
  $: chips = notAired
    ? [{ text: 'Not aired', kind: 'neutral' }]
    : downloading
      ? [{ text: downloadLabel, kind: 'warn' }]
      : [
          ...(watched ? [{ text: 'Watched', kind: 'watched' }] : []),
          ...(onDisk ? [{ text: 'On disk', kind: 'good' }] : []),
          ...(!watched && !onDisk ? [{ text: 'Missing', kind: 'bad' }] : [])
        ]
</script>

<div
  class='ep-card'
  class:watched={watched && !notAired}
  class:downloading
  class:dim={!aired && !blank}
  class:blank
  class:disabled={notAired}
>
  <button
    type='button'
    class='ep-main'
    disabled={notAired}
    on:click={handleClick}
    on:dblclick|preventDefault={handleDblClick}
    on:mousedown={handleMouseDown}
    on:auxclick={handleAuxClick}
    on:contextmenu={handleContextMenu}
  >
    <div class='ep-num font-weight-bold'>{episode}</div>
    <div class='ep-body mw-0 flex-1'>
      <div class='ep-title text-truncate'>
        <!-- The number column already names the episode: a row without a title shows only its number. -->
        {#if !blank}{title || ''}{/if}
      </div>
      {#if downloading}
        <div class='ep-progress' aria-hidden='true'>
          <div class='ep-progress-fill' style='width: {progressPct > 0 ? progressPct : 12}%'></div>
        </div>
      {/if}
    </div>
    <div class='ep-chips d-flex align-items-center flex-shrink-0'>
      {#each chips as chip (chip.text)}
        <span class='chip chip-{chip.kind} rounded'>{chip.text}</span>
      {/each}
    </div>
  </button>
  {#if canDelete}
    <button
      type='button'
      class='btn btn-square bg-dark-very-light rounded-2 d-flex align-items-center justify-content-center flex-shrink-0 ep-delete'
      title='Delete file'
      aria-label='Delete episode {episode} file'
      on:click={handleDelete}
    >
      <Trash2 size='1.4rem' />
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
    background: hsla(0, 0%, 100%, 0.03);
    color: rgba(255, 255, 255, 0.9);
    min-height: 3.8rem;
    transition: background 0.12s ease;
  }
  .ep-card:hover:not(.disabled) {
    background: hsla(0, 0%, 100%, 0.07);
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
  .ep-num {
    width: 2.8rem;
    flex-shrink: 0;
    font-size: 1.4rem;
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: rgba(255, 255, 255, 0.6);
  }
  .ep-card.watched .ep-num {
    color: color-mix(in srgb, var(--current-color, #3db4f2) 70%, #ffffff);
  }
  .ep-title {
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1.25;
  }
  .ep-chips {
    gap: 0.35rem;
  }
  .ep-delete {
    width: 2.8rem;
    height: 2.8rem;
  }
  .ep-delete:hover {
    color: #fca5a5;
  }
  .ep-progress {
    margin-top: 0.35rem;
    height: 0.3rem;
    border-radius: 999px;
    background: hsla(0, 0%, 100%, 0.1);
    overflow: hidden;
  }
  .ep-progress-fill {
    height: 100%;
    border-radius: inherit;
    background: #fbbf24;
    transition: width 0.25s ease;
  }
  /* The torrent modal's label chip (TorrentCard .chip); each kind sets only `--chip`. */
  .chip {
    padding: 0.3rem 0.6rem;
    font-size: 1.1rem;
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    background: color-mix(in srgb, var(--chip, #ffffff) 20%, transparent);
    color: color-mix(in srgb, var(--chip, #ffffff) 55%, #ffffff);
  }
  .chip-good { --chip: #4ade80; }
  .chip-warn { --chip: #fbbf24; }
  .chip-bad { --chip: #f87171; }
  .chip-neutral { --chip: #94a3b8; }
  .chip-watched { --chip: var(--current-color, #3db4f2); }
</style>
