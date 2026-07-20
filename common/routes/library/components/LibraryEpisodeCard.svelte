<script>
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
  /** @type {() => void} single click — play if available, else torrent search */
  export let onSelect = () => {}
  /** @type {() => void} double click — AutoGrab best when missing */
  export let onAutoGrab = () => {}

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

  $: progressPct = Math.min(100, Math.max(0, (Number(progress) || 0) * 100))
  $: metaLabel = blank || !aired
    ? 'Not aired'
    : statusText
      || (downloading
        ? (progressPct > 0 ? `Downloading ${progressPct.toFixed(0)}%` : 'Grabbing…')
        : onDisk
          ? 'On disk'
          : watched
            ? 'Watched'
            : 'Missing')
</script>

<button
  type='button'
  class='ep-card'
  class:watched
  class:on-disk={onDisk && !downloading}
  class:downloading
  class:dim={!aired && !blank}
  class:blank
  disabled={blank || !aired}
  on:click={handleClick}
  on:dblclick|preventDefault={handleDblClick}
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
    <div class='ep-meta text-muted'>{metaLabel}</div>
    {#if downloading}
      <div class='ep-progress' aria-hidden='true'>
        <div class='ep-progress-fill' style='width: {progressPct > 0 ? progressPct : 12}%'></div>
      </div>
    {/if}
  </div>
</button>

<style>
  .ep-card {
    display: flex;
    align-items: center;
    gap: 1.1rem;
    width: 100%;
    text-align: left;
    border: 0.1rem solid rgba(255, 255, 255, 0.1);
    border-radius: 0.65rem;
    background: rgba(255, 255, 255, 0.04);
    color: #e8e8ea;
    padding: 1rem 1.15rem;
    cursor: pointer;
    min-height: 4.6rem;
    scale: 1 !important;
    transform: none !important;
    position: relative;
  }
  .ep-card:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.08);
    border-color: rgba(255, 255, 255, 0.16);
    scale: 1 !important;
    transform: none !important;
  }
  .ep-card:disabled {
    cursor: default;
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
    border-color: rgba(94, 176, 239, 0.45);
    background: rgba(94, 176, 239, 0.08);
  }
  .ep-card.watched {
    border-color: rgba(76, 175, 122, 0.5);
    background: rgba(47, 111, 78, 0.22);
  }
  .ep-card.watched.on-disk {
    border-color: rgba(94, 176, 239, 0.45);
    background: linear-gradient(
      90deg,
      rgba(47, 111, 78, 0.28) 0%,
      rgba(94, 176, 239, 0.12) 55%
    );
  }
  .ep-card.downloading {
    border-color: rgba(245, 180, 72, 0.55);
    background: rgba(245, 180, 72, 0.1);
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
  .ep-title {
    font-size: 1.4rem;
    font-weight: 700;
    line-height: 1.25;
  }
  .ep-meta {
    font-size: 1.15rem;
    margin-top: 0.2rem;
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
