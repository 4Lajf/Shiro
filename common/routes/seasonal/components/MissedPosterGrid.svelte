<script>
  import MissedPosterCard from './MissedPosterCard.svelte'

  /** @type {import('@/modules/seasonal/types.js').MissedCard[]} */
  export let cards = []
  /** @type {'show' | 'episode'} */
  export let previewMode = 'show'
</script>

{#if cards.length}
  <div class="seasonal-gallery d-flex flex-row flex-wrap justify-content-start pl-15 pl-sm-10 pl-md-0">
    {#each cards as card (`${card.media.id}-${card.nextEpisode ?? card.upcomingEpisode ?? 'x'}-${previewMode}`)}
      <MissedPosterCard {card} {previewMode} />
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
</style>
