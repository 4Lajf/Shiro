<script>
  import { SUPPORTS } from '@/modules/support.js'
  export let index = 0
  const TITLE_WIDTHS = ['74%', '58%', '82%', '64%', '70%', '52%', '78%', '62%']
  const META_WIDTHS = ['48%', '42%', '54%', '46%', '50%', '40%', '52%', '44%']
  $: titleWidth = TITLE_WIDTHS[index % TITLE_WIDTHS.length]
  $: metaWidth = META_WIDTHS[index % META_WIDTHS.length]
</script>

<!-- Mirrors LibraryShowCard.svelte (.library-row) using the parent's --library-cols grid tracks. -->
<div class='library-row' aria-hidden='true'>
  <div class='col col-title'>
    <div class='title-cell d-flex align-items-center mw-0'>
      <div class='skeloader bg-ske poster-ct flex-shrink-0' />
      <div class='title-meta mw-0 flex-1'>
        <div class='skeloader bg-ske rounded sk-title' style='width: {titleWidth}' />
        <div class='skeloader bg-ske rounded sk-meta' style='width: {metaWidth}' />
      </div>
    </div>
  </div>
  <div class='col col-progress'>
    <div class='sk-ep-bar d-flex align-items-center w-full'>
      <div class='sk-step-spacer flex-shrink-0' aria-hidden='true' />
      <div class='sk-tracks flex-1 mw-0'>
        <div class='skeloader bg-ske sk-lane-main' />
        {#if !SUPPORTS.isTV}
          <div class='skeloader bg-ske sk-lane-disk' />
        {/if}
      </div>
      <div class='sk-step-spacer flex-shrink-0' aria-hidden='true' />
    </div>
  </div>
  <div class='col col-episodes d-flex justify-content-center'>
    <div class='skeloader bg-ske rounded sk-ep-num' />
  </div>
  {#if !SUPPORTS.isTV}
    <div class='col col-size d-flex justify-content-end'>
      <div class='skeloader bg-ske rounded sk-size' />
    </div>
  {/if}
  <div class='col col-score d-flex justify-content-end'>
    <div class='skeloader bg-ske rounded sk-score' />
  </div>
</div>

<style>
  .library-row {
    display: grid;
    grid-template-columns: var(--library-cols);
    align-items: center;
    width: 100%;
    height: 6.4rem;
    box-sizing: border-box;
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.05);
  }
  .col {
    min-width: 0;
    padding: 0.55rem 1rem;
  }
  .title-cell {
    gap: 1.1rem;
  }
  .poster-ct {
    width: 3.6rem;
    aspect-ratio: 152 / 220;
    border-radius: var(--media-radius, 0px);
  }
  @supports not (aspect-ratio: 1) {
    .poster-ct {
      height: 5.21rem;
    }
  }
  .sk-title {
    height: 1.4rem;
  }
  .sk-meta {
    height: 1.1rem;
    margin-top: 0.45rem;
  }
  .sk-ep-bar {
    gap: 0.6rem;
    min-height: 2.6rem;
  }
  /* Reserves the idle hidden +/- stepper button slots from EpisodeBar.svelte so bars stay aligned. */
  .sk-step-spacer {
    width: 2.6rem;
    height: 2.6rem;
  }
  @media (pointer: coarse) {
    .sk-step-spacer {
      width: var(--button-height);
      height: var(--button-height);
    }
  }
  :global(:root.tv) .sk-step-spacer {
    width: 3.2rem;
    height: 3.2rem;
  }
  .sk-tracks {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }
  .sk-lane-main {
    width: 100%;
    height: 1rem;
    border-radius: 999px;
  }
  .sk-lane-disk {
    width: 100%;
    height: 0.4rem;
    border-radius: 999px;
  }
  .sk-ep-num {
    width: 4.8rem;
    height: 1.3rem;
  }
  .sk-size {
    width: 5.2rem;
    height: 1.3rem;
  }
  .sk-score {
    width: 3.2rem;
    height: 1.3rem;
  }
</style>
