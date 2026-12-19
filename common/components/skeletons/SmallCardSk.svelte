<script>
  export let variables = null
  /** Reserve the centered airing/episode line above the poster (Seasonal / Today / Continue Watching cards). */
  export let airingLine = false
  $: showAiringLine = airingLine || Boolean(variables?.scheduleList)
</script>

<div class='d-flex px-md-10 px-sm-5 px-5 py-10 position-relative small-card-ct content-visibility-auto' aria-hidden='true'>
  <div class='item load-in d-flex flex-column small-card'>
    {#if showAiringLine}
      <div class='d-flex justify-content-center align-items-center w-full sk-airing-wrap'>
        <div class='skeloader rounded bg-ske sk-airing' />
      </div>
    {/if}
    <div class='img w-full skeloader bg-ske mb-5' />
    <div class='sk-titles'>
      <div class='skeloader rounded bg-ske sk-title' />
      <div class='skeloader rounded bg-ske sk-title sk-title-short' />
    </div>
    <div class='sk-meta-row mt-auto d-flex align-items-center justify-content-between w-full'>
      <div class='skeloader rounded bg-ske sk-meta-left' />
      <div class='skeloader rounded bg-ske sk-meta-right' />
    </div>
  </div>
</div>

<style>
  .sk-airing-wrap {
    padding-bottom: 1rem;
    min-height: 2.44rem;
  }
  .sk-airing {
    width: 68%;
    height: 1.2rem;
  }
  .img {
    width: 100%;
    aspect-ratio: 230 / 331;
    border-radius: var(--media-radius, 0px);
    flex-shrink: 0;
  }
  .item {
    width: 100%;
    aspect-ratio: 152 / 296;
  }
  .sk-titles {
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
    padding-top: 0.25rem;
  }
  .sk-title {
    width: 88%;
    height: 1.45rem;
  }
  .sk-title-short {
    width: 58%;
  }
  .sk-meta-row {
    padding-top: 0.6rem;
    gap: 0.8rem;
  }
  .sk-meta-left {
    width: 34%;
    height: 1.2rem;
  }
  .sk-meta-right {
    width: 26%;
    height: 1.2rem;
  }

  :global(:root.tv) .small-card-ct {
    padding-left: 1.2rem !important;
    padding-right: 1.2rem !important;
  }
  :global(:root.tv) .img {
    border-radius: var(--media-radius, 0px) !important;
  }

  /* Android Phone: matches SmallCard.svelte & MissedPosterCard.svelte cover proportions, 0.4rem radius, and 34px/14px text slots. */
  :global(:root.phone) .small-card-ct {
    align-items: stretch;
  }
  :global(:root.phone) .item {
    overflow: hidden;
    aspect-ratio: auto !important;
    height: auto !important;
    align-self: stretch;
  }
  :global(:root.phone) .sk-airing-wrap {
    padding-bottom: 6px;
    min-height: 21px;
  }
  :global(:root.phone) .sk-airing {
    height: 11px;
  }
  :global(:root.phone) .img {
    aspect-ratio: 161 / 230;
    border-radius: var(--media-radius, 0px) !important;
  }
  @supports not (aspect-ratio: 1) {
    .img {
      height: 0;
      padding-top: 143.91%;
    }
    :global(:root.phone) .img {
      height: 0;
      padding-top: 142.86%;
    }
  }
  :global(:root.phone) .sk-titles {
    margin-top: 5px;
    padding-top: 2px;
    min-height: 34px;
    gap: 6px;
    flex-shrink: 0;
  }
  :global(:root.phone) .sk-title {
    height: 12px;
  }
  :global(:root.phone) .sk-meta-row {
    margin-top: 4px !important;
    padding-top: 0;
    min-height: 14px;
    flex-shrink: 0;
  }
  :global(:root.phone) .sk-meta-left,
  :global(:root.phone) .sk-meta-right {
    height: 11px;
  }
</style>
