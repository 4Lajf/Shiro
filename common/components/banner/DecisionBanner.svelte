<script>
  /**
   * One app-level banner for every episode AutoGrab could not take.
   *
   * AutoGrab never falls back, so pending decisions accumulate — a week away on four airing
   * shows is up to 28 of them. One notice per episode is unusable at that number, so this is
   * a *queue*: one bar carrying a count, which opens the list. Each entry opens the search
   * modal for that episode, which is where the decision is actually made.
   */
  import { onMount, onDestroy } from 'svelte'
  import { TriangleAlert, ChevronDown, ChevronUp, X } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { modal } from '@/modules/navigation.js'
  import { mediaCache } from '@/modules/cache.js'
  import { reasonLabel, reasonInfo } from '@/modules/seasonal/grab/reasons.js'
  import { decisionQueue, dismissDecision, startDecisionQueue } from '@/modules/seasonal/grab/decisionQueue.js'

  let open = false

  onMount(startDecisionQueue)
  // Deliberately not stopped on destroy: the queue is app-level state and this component is
  // mounted once for the life of the window. Tearing it down here would leave a remount with
  // an empty list until the next ledger change.
  onDestroy(() => {})

  $: decisions = $decisionQueue || []
  $: count = decisions.length

  function openSearch (decision) {
    const media = $mediaCache[decision.anilistId]
    if (!media) return
    modal.open(modal.TORRENT_MENU, { media, episode: decision.episode })
  }

  function label (decision) {
    return decision.title || $mediaCache[decision.anilistId]?.title?.userPreferred || `#${decision.anilistId}`
  }
</script>

{#if count}
  <div class='decision-banner bg-dark-light border-top d-flex flex-column flex-shrink-0 w-full'>
    <button
      type='button'
      class='banner-bar d-flex align-items-center w-full text-start bg-transparent border-0 px-20 py-10'
      aria-expanded={open}
      use:click={() => { open = !open }}
    >
      <TriangleAlert size='1.8rem' class='mr-10 flex-shrink-0 text-warning' />
      <span class='banner-label flex-1 font-weight-bold text-truncate'>
        {count} episode{count === 1 ? '' : 's'} need{count === 1 ? 's' : ''} your decision
      </span>
      <svelte:component this={open ? ChevronDown : ChevronUp} size='1.8rem' class='flex-shrink-0 text-muted' />
    </button>
    {#if open}
      <ul class='decision-list px-20 pb-15'>
        {#each decisions as decision (decision.key)}
          <li class='decision-row'>
            <button
              type='button'
              class='decision-open'
              title={reasonInfo(decision.reason).summary}
              use:click={() => openSearch(decision)}
            >
              <span class='decision-title text-truncate'>{label(decision)}</span>
              <span class='decision-episode text-muted'>Episode {decision.episode}</span>
              <span class='decision-reason'>{reasonLabel(decision.reason)}</span>
            </button>
            <button
              type='button'
              class='decision-dismiss'
              title='Stop asking about this episode'
              aria-label={`Dismiss ${label(decision)} episode ${decision.episode}`}
              use:click={() => dismissDecision(decision.anilistId, decision.episode)}
            >
              <X size='1.5rem' />
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
{/if}

<style>
  .decision-banner {
    position: relative;
    box-shadow: 0 -0.4rem 1.6rem rgba(0, 0, 0, 0.25);
  }
  .banner-bar {
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease;
  }
  .banner-bar:hover {
    background: rgba(255, 255, 255, 0.04) !important;
  }
  .banner-label {
    scale: 1 !important;
    transform: none !important;
  }
  .decision-list {
    list-style: none;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    max-height: 40vh;
    overflow-y: auto;
  }
  .decision-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .decision-open {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 0.75rem;
    flex: 1;
    min-width: 0;
    padding: 0.45rem 0.6rem;
    border: 0.1rem solid rgba(255, 255, 255, 0.08);
    border-radius: 0.4rem;
    background: rgba(255, 255, 255, 0.03);
    color: inherit;
    font-size: 1.2rem;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
  }
  .decision-open:hover {
    background: rgba(255, 255, 255, 0.08);
    border-color: rgba(255, 255, 255, 0.16);
  }
  .decision-episode {
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
  }
  .decision-reason {
    flex-shrink: 0;
    padding: 0.1rem 0.4rem;
    border-radius: 0.3rem;
    background: hsla(30, 60%, 40%, 0.25);
    color: #e6c48f;
    font-size: 1.05rem;
    font-weight: 700;
    white-space: nowrap;
  }
  .decision-dismiss {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0.3rem;
    border: 0;
    border-radius: 0.3rem;
    background: transparent;
    color: rgba(255, 255, 255, 0.45);
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
  }
  .decision-dismiss:hover {
    background: rgba(255, 255, 255, 0.08);
    color: #fff;
  }
</style>
