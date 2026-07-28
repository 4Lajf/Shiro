<script>
  import { Plus, Minus } from 'lucide-svelte'
  import { barWidths, episodeBarDiskRuns, resolveBarTotal } from '@/modules/library/episodeMath.js'

  export let watched = 0
  /** Episode numbers available on disk or via torrent. */
  export let availableEpisodes = []
  export let aired = 0
  export let total = 0
  /** @type {(delta: number) => void} */
  export let onEpisodeDelta = () => {}
  export let disabled = false

  $: barTotal = resolveBarTotal({ total, aired, watched })
  $: widths = barWidths({ watched, onDisk: 0, aired, total: barTotal })
  $: airedPct = widths.aired * 100
  $: watchedPct = widths.watched * 100
  $: ({ runs: diskRuns } = episodeBarDiskRuns({ availableEpisodes, aired, total, watched }))
  $: maxEp = barTotal
  $: canDec = !disabled && watched > 0
  $: canInc = !disabled && watched < maxEp
  $: diskLabel = diskRuns.length
    ? `On disk: ${diskRuns.map(r => r.start === r.end ? `${r.start}` : `${r.start}–${r.end}`).join(', ')}`
    : 'Nothing on disk'

  function bump (e, delta) {
    e?.stopPropagation?.()
    onEpisodeDelta(delta)
  }
</script>

<div class='episode-bar d-flex align-items-center w-full'>
  <button
    type='button'
    class='ep-btn'
    disabled={!canDec}
    aria-label='Decrease progress'
    on:click={(e) => bump(e, -1)}
  >
    <Minus size='1.4rem' strokeWidth='2.5' />
  </button>

  <div class='bar-wrap flex-1 mw-0'>
    <div
      class='bar-track position-relative w-full overflow-hidden'
      role='img'
      aria-label='Episode progress'
      title={`Watched ${watched} · Aired ${aired} / ${total || '?'} · ${diskLabel}`}
    >
      <div class='bar-fill bar-aired position-absolute top-0 left-0 h-full' style='width: {airedPct}%'></div>
      <div class='bar-fill bar-watched position-absolute top-0 left-0 h-full' style='width: {watchedPct}%'></div>
      <div class='disk-strip position-absolute left-0 right-0 bottom-0' aria-hidden='true'>
        {#each diskRuns as run (`${run.start}-${run.end}`)}
          <div
            class='disk-run position-absolute bottom-0 h-full'
            style='left: {run.left * 100}%; width: {run.width * 100}%'
          ></div>
        {/each}
      </div>
    </div>
  </div>

  <button
    type='button'
    class='ep-btn'
    disabled={!canInc}
    aria-label='Increase progress'
    on:click={(e) => bump(e, 1)}
  >
    <Plus size='1.4rem' strokeWidth='2.5' />
  </button>
</div>

<style>
  .episode-bar {
    gap: 0.45rem;
    min-height: 2.4rem;
    width: 100%;
  }
  .ep-btn {
    width: 2rem;
    height: 2rem;
    flex-shrink: 0;
    display: grid;
    place-items: center;
    border: 0.1rem solid rgba(255, 255, 255, 0.14);
    border-radius: 0.35rem;
    background: rgba(0, 0, 0, 0.35);
    color: #fff;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.12s ease;
    padding: 0;
    scale: 1 !important;
    transform: none !important;
  }
  :global(.library-row:hover) .ep-btn,
  :global(.library-row.selected) .ep-btn {
    opacity: 1;
    pointer-events: auto;
  }
  :global(.library-row:hover) .ep-btn:disabled,
  :global(.library-row.selected) .ep-btn:disabled {
    opacity: 0.25;
    cursor: not-allowed;
  }
  .ep-btn:hover:not(:disabled),
  .ep-btn:focus-visible:not(:disabled) {
    scale: 1 !important;
    transform: none !important;
  }
  .bar-wrap {
    min-width: 0;
  }
  .bar-track {
    height: 1.55rem;
    border-radius: 0.25rem;
    background: rgba(255, 255, 255, 0.08);
    box-shadow: inset 0 0 0 0.1rem rgba(255, 255, 255, 0.06);
  }
  .bar-fill {
    transition: width 0.2s ease;
  }
  .bar-aired {
    background: #3d7a9e;
  }
  .bar-watched {
    background: #2f6f4e;
  }
  .disk-strip {
    height: 0.28rem;
    pointer-events: none;
  }
  .disk-run {
    background: #5eb0ef;
    border-radius: 0 0 0.12rem 0.12rem;
  }
</style>
