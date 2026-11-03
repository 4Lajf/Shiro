<script>
  /**
   * One app-level banner for every episode AutoGrab could not take.
   *
   * AutoGrab never falls back, so pending decisions accumulate — a week away on four airing
   * shows is up to 28 of them. One notice per episode is unusable at that number, so this is
   * a *queue*: one bar carrying a count, which opens the list. Each entry opens the search
   * modal for that episode, which is where the decision is actually made.
   */
  import { onMount } from 'svelte'
  import { ChevronUp, X } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { modal } from '@/modules/navigation.js'
  import { mediaCache } from '@/modules/cache.js'
  import { decisionReasonText } from '@/modules/seasonal/grab/reasons.js'
  import { decisionQueue, dismissDecision, startDecisionQueue } from '@/modules/seasonal/grab/decisionQueue.js'

  let open = false
  /** @type {HTMLElement} */
  let root

  // Deliberately never stopped: the queue is app-level state and this component is mounted
  // once for the life of the window. Tearing it down would leave a remount with an empty list
  // until the next ledger change.
  onMount(startDecisionQueue)

  $: decisions = $decisionQueue || []
  $: count = decisions.length
  $: if (!count) open = false

  function openSearch (decision) {
    const media = $mediaCache[decision.anilistId]
    if (!media) return
    open = false
    modal.open(modal.TORRENT_MENU, { media, episode: decision.episode })
  }

  function label (decision) {
    return decision.title || $mediaCache[decision.anilistId]?.title?.userPreferred || `#${decision.anilistId}`
  }

  function cover (decision) {
    return decision.cover || $mediaCache[decision.anilistId]?.coverImage?.medium || ''
  }

  function outside (event) {
    if (open && root && !root.contains(event.target)) open = false
  }
</script>

<svelte:window on:pointerdown={outside} on:keydown={(e) => { if (e.key === 'Escape') open = false }} />

{#if count}
  <div class='decision-banner bg-dark-light border-top flex-shrink-0 w-full' bind:this={root}>
    {#if open}
      <ul class='decision-panel'>
        {#each decisions as decision (decision.key)}
          <li class='decision-row'>
            <button type='button' class='decision-open' use:click={() => openSearch(decision)}>
              {#if cover(decision)}
                <img class='decision-cover' src={cover(decision)} alt='' loading='lazy' />
              {/if}
              <span class='decision-text'>
                <span class='decision-title text-truncate'>{label(decision)}</span>
                <span class='decision-line text-truncate'>Episode {decision.episode} · {decisionReasonText(decision.reason)}</span>
              </span>
            </button>
            <button
              type='button'
              class='decision-dismiss'
              title='Dismiss'
              aria-label='Dismiss'
              use:click={() => dismissDecision(decision.anilistId, decision.episode)}
            >
              <X size='1.4rem' />
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    <button
      type='button'
      class='banner-bar d-flex align-items-center w-full text-start bg-transparent border-0 px-20'
      aria-expanded={open}
      use:click={() => { open = !open }}
    >
      <!-- The count reads as part of the sentence, so it sits beside it rather than at the far edge of the bar. -->
      <span class='banner-label flex-1 text-truncate text-center'>
        <span class='banner-count'>{count}</span>{` episode${count === 1 ? '' : 's'} AutoGrab could not download`}
      </span>
      <ChevronUp size='1.6rem' class={open ? 'banner-chevron flex-shrink-0 flipped' : 'banner-chevron flex-shrink-0'} />
    </button>
  </div>
{/if}

<style>
  .decision-banner {
    position: relative;
  }
  .banner-bar {
    gap: 0.8rem;
    height: 3.6rem;
    color: rgba(232, 232, 234, 0.78);
    font-size: 1.3rem;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .banner-bar:hover,
  .banner-bar[aria-expanded='true'] {
    background: rgba(255, 255, 255, 0.04) !important;
    color: #fff;
  }
  .banner-count {
    display: inline-block;
    margin-right: 0.2rem;
    min-width: 2.2rem;
    padding: 0.1rem 0.6rem;
    border-radius: 1rem;
    background: rgba(255, 255, 255, 0.1);
    color: #fff;
    font-weight: 700;
    font-size: 1.2rem;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .banner-bar :global(.banner-chevron) {
    transition: rotate 0.15s ease;
  }
  .banner-bar :global(.banner-chevron.flipped) {
    rotate: 180deg;
  }
  .decision-panel {
    position: absolute;
    right: 1.6rem;
    bottom: calc(100% + 0.6rem);
    z-index: 45;
    width: min(46rem, calc(100% - 3.2rem));
    max-height: 50vh;
    margin: 0;
    padding: 0.4rem;
    overflow-y: auto;
    list-style: none;
    border-radius: var(--tip-radius);
    background: var(--tip-bg);
    border: var(--tip-border);
    box-shadow: var(--tip-shadow);
    white-space: normal;
  }
  .decision-row {
    display: flex;
    align-items: center;
    border-radius: 0.3rem;
  }
  .decision-row:hover {
    background: rgba(255, 255, 255, 0.06);
  }
  .decision-open {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    flex: 1;
    min-width: 0;
    padding: 0.45rem 0.6rem;
    border: 0;
    background: transparent;
    color: inherit;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
  }
  .decision-cover {
    width: 2.6rem;
    height: 3.6rem;
    flex-shrink: 0;
    border-radius: 0.25rem;
    object-fit: cover;
  }
  .decision-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
    line-height: 1.3;
  }
  .decision-title {
    color: #fff;
    font-size: 1.3rem;
  }
  .decision-line {
    color: rgba(232, 232, 234, 0.6);
    font-size: 1.15rem;
  }
  .decision-dismiss {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-right: 0.3rem;
    padding: 0.4rem;
    border: 0;
    border-radius: 0.3rem;
    background: transparent;
    color: rgba(255, 255, 255, 0.4);
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
  }
  .decision-dismiss:hover {
    background: rgba(255, 255, 255, 0.08);
    color: #fff;
  }
</style>
