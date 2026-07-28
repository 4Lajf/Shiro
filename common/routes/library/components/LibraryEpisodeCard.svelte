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
  // Watched wins over on-disk for the status line; still hint when a file exists.
  $: metaLabel = blank || !aired
    ? 'Not aired'
    : statusText
      || (downloading
        ? (progressPct > 0 ? `Downloading ${progressPct.toFixed(0)}%` : 'Grabbing…')
        : watched
          ? (onDisk ? 'Watched · On disk' : 'Watched')
          : onDisk
            ? 'On disk'
            : 'Missing')
</script>

<div
  class='ep-card'
  class:watched
  class:on-disk={onDisk && !downloading && !watched}
  class:downloading
  class:dim={!aired && !blank}
  class:blank
  class:disabled={blank || !aired}
>
  <button
    type='button'
    class='ep-main'
    disabled={blank || !aired}
    on:click={handleClick}
    on:dblclick|preventDefault={handleDblClick}
    on:mousedown={handleMouseDown}
    on:auxclick={handleAuxClick}
    on:contextmenu={handleContextMenu}
  >
    <div class='ep-num font-weight-bold'>{episode}</div>
    <div class='ep-body mw-0 flex-1'>
      <div class='ep-title text-truncate'>
        {#if blank}
          —
        {:else}
          {title || `Episode ${episode}`}
        {/if}
      </div>
      <div class='ep-meta' class:meta-watched={watched && !blank}>{metaLabel}</div>
      {#if downloading}
        <div class='ep-progress' aria-hidden='true'>
          <div class='ep-progress-fill' style='width: {progressPct > 0 ? progressPct : 12}%'></div>
        </div>
      {/if}
    </div>
  </button>
  {#if canDelete}
    <button
      type='button'
      class='ep-delete'
      title='Delete this episode file'
      aria-label='Delete episode {episode} file'
      on:click={handleDelete}
    >
      <Trash2 size='1.35rem' />
    </button>
  {/if}
</div>

<style>
  .ep-card {
    display: flex;
    align-items: stretch;
    gap: 0.35rem;
    width: 100%;
    border: 0.1rem solid rgba(255, 255, 255, 0.1);
    border-radius: 0.65rem;
    background: rgba(255, 255, 255, 0.04);
    color: #e8e8ea;
    min-height: 4.6rem;
    overflow: hidden;
  }
  .ep-card:hover:not(.disabled) {
    background: rgba(255, 255, 255, 0.08);
    border-color: rgba(255, 255, 255, 0.16);
  }
  .ep-card.blank {
    background: rgba(255, 255, 255, 0.03);
    border-color: rgba(255, 255, 255, 0.06);
    border-style: dashed;
    opacity: 0.55;
  }
  .ep-card.dim {
    opacity: 0.45;
  }
  .ep-card.on-disk {
    border-color: rgba(94, 176, 239, 0.4);
    background: rgba(94, 176, 239, 0.08);
  }
  /* Watched is dominant over on-disk, but keep the green as muted as on-disk blue */
  .ep-card.watched {
    border-color: rgba(76, 175, 122, 0.4);
    background: rgba(47, 111, 78, 0.14);
    box-shadow: none;
  }
  .ep-card.watched.on-disk {
    border-color: rgba(76, 175, 122, 0.4);
    background: rgba(47, 111, 78, 0.14);
  }
  .ep-card.downloading {
    border-color: rgba(245, 180, 72, 0.55);
    background: rgba(245, 180, 72, 0.1);
  }
  .ep-main {
    display: flex;
    align-items: center;
    gap: 1.1rem;
    flex: 1 1 auto;
    min-width: 0;
    text-align: left;
    border: 0;
    background: transparent;
    color: inherit;
    padding: 1rem 0.85rem 1rem 1.15rem;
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
  .ep-delete {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 3.6rem;
    border: 0;
    border-left: 0.1rem solid rgba(255, 255, 255, 0.1);
    background: rgba(229, 32, 76, 0.08);
    color: rgba(255, 150, 160, 0.9);
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    padding: 0;
  }
  .ep-delete:hover {
    color: #fff;
    background: rgba(229, 32, 76, 0.28);
    scale: 1 !important;
    transform: none !important;
  }
  .ep-num {
    width: 3.2rem;
    flex-shrink: 0;
    font-size: 1.65rem;
    color: #fff;
  }
  .ep-card.blank .ep-num {
    color: rgba(255, 255, 255, 0.35);
  }
  .ep-card.watched .ep-num {
    color: rgba(180, 220, 195, 0.95);
  }
  .ep-title {
    font-size: 1.4rem;
    font-weight: 700;
    line-height: 1.25;
  }
  .ep-meta {
    font-size: 1.15rem;
    margin-top: 0.2rem;
    color: rgba(255, 255, 255, 0.45);
  }
  .ep-meta.meta-watched {
    color: rgba(140, 200, 165, 0.75);
    font-weight: 500;
  }
  .ep-progress {
    margin-top: 0.45rem;
    height: 0.28rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.1);
    overflow: hidden;
  }
  .ep-progress-fill {
    height: 100%;
    border-radius: inherit;
    background: rgba(245, 180, 72, 0.9);
    transition: width 0.25s ease;
  }
</style>
