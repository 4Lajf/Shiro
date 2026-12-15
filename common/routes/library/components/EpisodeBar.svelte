<script>
  import { tick } from 'svelte'
  import { Plus, Minus } from 'lucide-svelte'
  import { SUPPORTS } from '@/modules/support.js'
  import { barWidths, episodeBarDiskRuns, episodeBarSlots, pixelCells, resolveBarTotal } from '@/modules/library/episodeMath.js'

  // Past this many episodes a cell per episode gets too thin to read; the strip then draws merged on-disk runs.
  const SEGMENT_MAX = 52
  /** The space between cells, as a share of one cell. */
  const CELL_GAP = 0.12

  export let watched = 0
  /** Episode numbers available on disk or via torrent. */
  export let availableEpisodes = []
  export let aired = 0
  export let total = 0
  /** Optional pre-measured strip width in CSS px from the parent list's single ResizeObserver. */
  export let barWidth = 0
  /** @type {(delta: number) => void} */
  export let onEpisodeDelta = () => {}
  export let disabled = false
  /** Optional explicit overrides from resolveCardProgressState so unknown-total shows never render dead-click buttons. @type {boolean | null} */
  export let canDec = null
  /** @type {boolean | null} */
  export let canInc = null

  $: barTotal = resolveBarTotal({ total, aired, watched })
  $: widths = barWidths({ watched, onDisk: 0, aired, total: barTotal })
  $: airedPct = widths.aired * 100
  $: watchedPct = widths.watched * 100
  $: hasAvailable = Array.isArray(availableEpisodes) ? availableEpisodes.length > 0 : !!availableEpisodes?.size
  $: diskRuns = hasAvailable ? episodeBarDiskRuns({ availableEpisodes, aired, total, watched }).runs : []
  $: segmented = barTotal <= SEGMENT_MAX
  $: slots = segmented ? episodeBarSlots({ watched, availableEpisodes, aired, total }).slots : []
  // The strip's width, measured once by the parent table (zero per-row observers/iframes), or via a
  // lightweight ResizeObserver fallback when EpisodeBar is rendered standalone.
  let measuredWidth = 0
  function observeWidth (node, active) {
    /** @type {ResizeObserver | null} */
    let ro = null
    function start () {
      if (ro || typeof ResizeObserver === 'undefined') return
      measuredWidth = node.clientWidth
      ro = new ResizeObserver((entries) => {
        const w = entries[0]?.contentRect?.width ?? node.clientWidth
        if (w !== measuredWidth) measuredWidth = w
      })
      ro.observe(node)
    }
    function stop () {
      if (!ro) return
      ro.disconnect()
      ro = null
    }
    if (active) start()
    return {
      update (nextActive) {
        if (nextActive) start()
        else stop()
      },
      destroy () {
        stop()
      }
    }
  }
  $: stripWidth = barWidth > 0 ? barWidth : measuredWidth
  $: cellLayout = segmented ? pixelCells(slots.length, stripWidth, typeof window !== 'undefined' ? window.devicePixelRatio : 1, CELL_GAP) : null
  $: maxEp = barTotal
  $: decAllowed = !disabled && (canDec != null ? canDec : watched > 0)
  $: incAllowed = !disabled && (canInc != null ? canInc : watched < maxEp)
  // What the bar's colours stand for; the watched count is already in the Episodes column.
  $: barTip = diskRuns.length
    ? `Downloaded: ${diskRuns.map(r => r.start === r.end ? `${r.start}` : `${r.start}–${r.end}`).join(', ')}`
    : 'Nothing downloaded'

  /** @type {HTMLButtonElement | null} */
  let decBtnEl = null
  /** @type {HTMLButtonElement | null} */
  let incBtnEl = null

  async function bump (e, delta) {
    e?.stopPropagation?.()
    const targetEl = e?.currentTarget
    let isKeyFocused = SUPPORTS.isTV
    if (!isKeyFocused && targetEl instanceof HTMLElement) {
      try { isKeyFocused = targetEl.matches(':focus-visible') } catch {}
    }
    const hadFocus = typeof document !== 'undefined' && document.activeElement === targetEl && isKeyFocused
    onEpisodeDelta(delta)
    if (!hadFocus) return
    await tick()
    if (targetEl?.disabled) {
      const sibling = delta > 0 ? decBtnEl : incBtnEl
      const fallback = (sibling && !sibling.disabled) ? sibling : targetEl.closest?.('.library-row')
      if (fallback instanceof HTMLElement) fallback.focus({ preventScroll: true })
    }
  }
</script>

<div class='episode-bar d-flex align-items-center w-full'>
  <button
    type='button'
    bind:this={decBtnEl}
    class='btn btn-square border-0 shadow-none d-flex align-items-center justify-content-center flex-shrink-0 ep-btn'
    disabled={!decAllowed}
    aria-label='Decrease progress'
    on:click={(e) => bump(e, -1)}
  >
    <Minus size='1.4rem' strokeWidth='2.5' />
  </button>

  <div class='bar-wrap flex-1 mw-0'>
    <!-- Two lanes (owner 2026-11-02: "track what was watched and what is on disk"): one tall watched bar, and under it a thin
         strip with one cell per episode, filled where that episode is on disk, so missing episodes show as gaps
         (owner 2026-11-03: "one progress bar but tall ... the second progress bar smaller but visible"). -->
    <div class='bar-track w-full' role='img' aria-label='Episode progress' title={SUPPORTS.isTV ? undefined : barTip}>
      <div class='lane lane-main position-relative w-full overflow-hidden'>
        <div class='bar-fill bar-aired position-absolute top-0 left-0 h-full' style='width: {airedPct}%'></div>
        <div class='bar-fill bar-watched position-absolute top-0 left-0 h-full' style='width: {watchedPct}%'></div>
      </div>
      {#if !SUPPORTS.isTV}
        {#if segmented}
          <!-- One drawing scaled to the width, so every cell is the same width: boxes laid out in whole pixels came out a pixel
               apart on long series (owner 2026-11-09: "In longer series the section are not equeal"). -->
          <!-- Laid out in whole screen pixels once the strip is measured (equal gaps, flush with the bar's ends); until then, the
               old even split. -->
          <div class='lane-cells-wrap w-full' use:observeWidth={!(barWidth > 0)}>
            {#if cellLayout}
              <svg class='lane-disk lane-cells w-full' viewBox='0 0 {cellLayout.width} 1' preserveAspectRatio='none' shape-rendering='crispEdges' aria-hidden='true'>
                {#each slots as slot, i (slot.episode)}
                  <rect x={cellLayout.cells[i].x} y='0' width={cellLayout.cells[i].w} height='1' class='disk-cell' class:on-disk={slot.onDisk} class:unaired={slot.blank} />
                {/each}
              </svg>
            {:else}
              <svg class='lane-disk lane-cells w-full' viewBox='0 0 {slots.length} 1' preserveAspectRatio='none' aria-hidden='true'>
                {#each slots as slot, i (slot.episode)}
                  <rect x={i + CELL_GAP / 2} y='0' width={1 - CELL_GAP} height='1' class='disk-cell' class:on-disk={slot.onDisk} class:unaired={slot.blank} />
                {/each}
              </svg>
            {/if}
          </div>
        {:else}
          <div class='lane-disk position-relative w-full overflow-hidden'>
            <div class='bar-fill disk-aired position-absolute top-0 left-0 h-full' style='width: {airedPct || 100}%'></div>
            {#each diskRuns as run (`${run.start}-${run.end}`)}
              <div class='bar-fill bar-disk position-absolute top-0 h-full' style='left: {run.left * 100}%; width: {run.width * 100}%'></div>
            {/each}
          </div>
        {/if}
      {/if}
    </div>
  </div>

  <button
    type='button'
    bind:this={incBtnEl}
    class='btn btn-square border-0 shadow-none d-flex align-items-center justify-content-center flex-shrink-0 ep-btn'
    disabled={!incAllowed}
    aria-label='Increase progress'
    on:click={(e) => bump(e, 1)}
  >
    <Plus size='1.4rem' strokeWidth='2.5' />
  </button>
</div>

<style>
  .episode-bar {
    gap: 0.6rem;
    min-height: 2.6rem;
  }
  /* Hidden with visibility, not opacity: the theme's `.btn:disabled { opacity: 0.3 !important }` would show a disabled
     button on every idle row. Shown on the hovered, selected or focused row (disabled ones at the theme's 0.3). */
  .ep-btn {
    width: 2.6rem;
    height: 2.6rem;
    min-height: 0;
    padding: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
    color: hsla(var(--white-color-hsl), 0.85);
    transition: background-color 0.14s ease, color 0.14s ease;
    visibility: hidden;
  }
  @media (hover: hover) {
    .ep-btn:not(:disabled):hover {
      background: var(--gray-color-light);
      color: hsl(var(--white-color-hsl));
    }
  }
  :global(.library-row:hover) .ep-btn,
  :global(.library-row.selected) .ep-btn,
  :global(.library-row:focus-within) .ep-btn {
    visibility: visible;
  }
  .ep-btn:disabled {
    cursor: default;
  }
  /* A touch screen: the minus and plus are a finger's size, on the same row beside the bar (they were 22 pixels square on
     a phone; review of 3 Dec). The app's button height, as 3.6rem was still 31 pixels (review of 4 Dec). */
  @media (pointer: coarse) {
    .ep-btn {
      width: var(--button-height);
      height: var(--button-height);
    }
  }
  /* A TV: the minus and plus were 25 pixels square, the smallest stops for the remote's focus (review of 4 Dec). */
  :global(:root.tv) .ep-btn {
    width: 3.2rem;
    height: 3.2rem;
  }
  @media (hover: none) and (pointer: none) {
    .ep-btn {
      width: 3.2rem;
      height: 3.2rem;
    }
  }
  /* Solid colours on a visible track, so the bar stands off the dark row (owner 2026-11-02: it was "blending in to the background"). */
  .bar-track {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }
  .lane-main {
    height: 1rem;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.1);
  }
  .lane-disk {
    height: 0.4rem;
    gap: 1px;
    border-radius: 999px;
    overflow: hidden;
    background: hsla(var(--white-color-hsl), 0.07);
  }
  .bar-fill {
    transition: width 0.2s ease;
  }
  .bar-aired,
  .disk-aired {
    background: hsla(var(--white-color-hsl), 0.24);
  }
  .lane-cells {
    display: block;
    background: transparent;
  }
  .lane-cells-wrap {
    line-height: 0;
  }
  .disk-cell {
    fill: hsla(var(--white-color-hsl), 0.24);
  }
  .disk-cell.unaired {
    fill: hsla(var(--white-color-hsl), 0.07);
  }
  .bar-watched {
    background: var(--current-color);
  }
  .bar-disk {
    background: var(--disk-color, var(--warning-color));
  }
  .disk-cell.on-disk {
    fill: var(--disk-color, var(--warning-color));
  }
</style>
