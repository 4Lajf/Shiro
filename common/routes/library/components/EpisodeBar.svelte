<script>
  import { Plus, Minus } from 'lucide-svelte'
  import { episodeBarSlots, resolveBarTotal } from '@/modules/library/episodeMath.js'

  export let watched = 0
  /** Episode numbers available on disk or via torrent. */
  export let availableEpisodes = []
  export let aired = 0
  export let total = 0
  /** @type {(delta: number) => void} */
  export let onEpisodeDelta = () => {}
  export let disabled = false

  $: barTotal = resolveBarTotal({ total, aired, watched })
  $: ({ slots } = episodeBarSlots({ watched, availableEpisodes, aired, total }))
  $: maxEp = barTotal
  $: canDec = !disabled && watched > 0
  $: canInc = !disabled && watched < maxEp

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
    <div class='bar-track bar-segments w-full' role='img' aria-label='Episode availability'>
      {#each slots as slot (slot.episode)}
        <div
          class='seg'
          class:blank={slot.blank}
          class:aired={slot.aired && !slot.watched}
          class:watched={slot.watched}
          title={slot.blank ? `Episode ${slot.episode} — not aired` : `Episode ${slot.episode}${slot.onDisk ? ' · on disk' : ''}${slot.watched ? ' · watched' : ''}`}
        >
          {#if slot.onDisk && !slot.blank}
            <div class='seg-disk'></div>
          {/if}
        </div>
      {/each}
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
    box-shadow: inset 0 0 0 0.1rem rgba(255, 255, 255, 0.06);
  }
  .bar-segments {
    display: flex;
    gap: 0.12rem;
    padding: 0.12rem;
    background: rgba(255, 255, 255, 0.08);
  }
  .seg {
    position: relative;
    flex: 1 1 0;
    min-width: 0;
    height: 100%;
    border-radius: 0.15rem;
    background: rgba(255, 255, 255, 0.06);
  }
  .seg.aired {
    background: #3d7a9e;
  }
  .seg.watched {
    background: #2f6f4e;
  }
  .seg.blank {
    background: rgba(255, 255, 255, 0.05);
    opacity: 0.55;
  }
  .seg-disk {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 0.28rem;
    background: #5eb0ef;
    border-radius: 0 0 0.12rem 0.12rem;
  }
</style>
