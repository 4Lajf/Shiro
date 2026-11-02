<script>
  import { onMount, onDestroy, tick } from 'svelte'
  import { debounce, resizeObserver } from '@/modules/util.js'
  import MissedPosterCard from './MissedPosterCard.svelte'

  /** @type {import('@/modules/seasonal/types.js').MissedCard[]} */
  export let cards = []
  /** @type {'show' | 'episode'} */
  export let previewMode = 'show'
  /** When false, cards zoom on hover instead of opening a preview. */
  export let enablePreview = false

  let gallery

  /** Same approach as SearchPage / ToggleList — shift previews away from edges */
  function updateRowMarkers () {
    if (!gallery) return
    const cardEls = Array.from(gallery.querySelectorAll('.small-card'))
    cardEls.forEach((el) => el.classList.remove('first-in-row', 'last-in-row'))

    const rows = new Map()
    for (const card of cardEls) {
      const top = Math.round(card.getBoundingClientRect().top)
      if (!rows.has(top)) rows.set(top, [])
      rows.get(top).push(card)
    }
    for (const cardsInRow of rows.values()) {
      if (!cardsInRow.length) continue
      cardsInRow[0].classList.add('first-in-row')
      if (cardsInRow.length > 1) cardsInRow[cardsInRow.length - 1].classList.add('last-in-row')
    }
  }

  const updateRows = debounce(updateRowMarkers, 15)
  const trackLayout = resizeObserver(() => updateRows())

  $: if (cards) {
    tick().then(updateRowMarkers)
  }

  onMount(() => {
    window.addEventListener('resize', updateRows)
    updateRowMarkers()
  })
  onDestroy(() => {
    window.removeEventListener('resize', updateRows)
  })
</script>

{#if cards.length}
  <div
    bind:this={gallery}
    use:trackLayout
    class="seasonal-gallery d-flex flex-row flex-wrap justify-content-start pl-15 pl-sm-10 pl-md-0"
  >
    {#each cards as card (`${card.media.id}-${card.nextEpisode ?? card.upcomingEpisode ?? 'x'}-${previewMode}-${enablePreview}`)}
      <MissedPosterCard {card} {previewMode} {enablePreview} />
    {/each}
  </div>
{/if}

<style>
  .seasonal-gallery {
    margin: 0 -0.5rem;
  }
  .seasonal-gallery :global(.item.small-card) {
    width: 19rem !important;
  }
  /* Stock home / search: shift first/last previews so they stay inside the content area */
  .seasonal-gallery :global(.small-card-ct:has(.first-in-row) .absolute-container) {
    left: -45% !important;
  }
  .seasonal-gallery :global(.small-card-ct:has(.last-in-row) .absolute-container) {
    right: -45% !important;
  }
  @media (max-width: 768px) {
    .seasonal-gallery :global(.small-card-ct:has(.first-in-row) .absolute-container) {
      left: -35% !important;
    }
    .seasonal-gallery :global(.small-card-ct:has(.last-in-row) .absolute-container) {
      right: -35% !important;
    }
  }
</style>
