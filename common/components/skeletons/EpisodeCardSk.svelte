<div class='d-flex p-20 pb-10 position-relative episode-card' aria-hidden='true'>
  <div class='item load-in d-flex flex-column h-full content-visibility-auto'>
    <div class='image h-200 w-full skeloader bg-ske' />
    <div class='row pt-15 flex-nowrap ep-sk-row'>
      <div class='col pr-10 min-w-0 d-flex flex-column'>
        <div class='skeloader bg-ske rounded sk-show-title' />
        <div class='skeloader bg-ske rounded sk-ep-title' />
      </div>
      <div class='col-auto d-flex flex-column align-items-end mt-3'>
        <div class='skeloader bg-ske rounded sk-ep-num' />
        <div class='skeloader bg-ske rounded sk-ep-meta' />
      </div>
    </div>
  </div>
</div>

<style>
  .item {
    width: 36rem;
    max-width: 100%;
    margin: 0 auto;
    contain-intrinsic-height: 25.7rem;
  }
  .ep-sk-row {
    min-height: 5.7rem;
  }
  .min-w-0 {
    min-width: 0;
  }
  .mt-3 {
    margin-top: 0.3rem;
  }
  .sk-show-title {
    width: 82%;
    height: 1.65rem;
    margin-bottom: 0.65rem;
  }
  .sk-ep-title {
    width: 58%;
    height: 1.15rem;
  }
  .sk-ep-num {
    width: 7.4rem;
    height: 1.45rem;
    margin-bottom: 0.65rem;
  }
  .sk-ep-meta {
    width: 6.2rem;
    height: 1.15rem;
  }

  :global(:root.tv) .episode-card {
    padding-left: 1.5rem !important;
    padding-right: 1.5rem !important;
  }
  .image {
    border-radius: var(--media-radius, 0px);
  }
  :global(:root.tv) .image {
    border-radius: var(--media-radius, 0px) !important;
  }

  /* Android Phone: matches EpisodeCard.svelte 256x144 landscape rail cards and crisp 0.4rem radius. */
  :global(:root.phone) .episode-card {
    padding: 6px 5px 10px !important;
  }
  :global(:root.phone) .item {
    width: 256px !important;
    contain-intrinsic-height: 196px;
  }
  :global(:root.phone) .item .image {
    height: 144px !important;
    border-radius: var(--media-radius, 0px) !important;
  }
  :global(:root.phone) .ep-sk-row {
    min-height: 52px;
  }
  :global(:root.phone) .sk-show-title {
    height: 14px;
    margin-bottom: 6px;
  }
  :global(:root.phone) .sk-ep-title {
    height: 11px;
  }
  :global(:root.phone) .sk-ep-num {
    width: 62px;
    height: 13px;
    margin-bottom: 6px;
  }
  :global(:root.phone) .sk-ep-meta {
    width: 50px;
    height: 11px;
  }
</style>
