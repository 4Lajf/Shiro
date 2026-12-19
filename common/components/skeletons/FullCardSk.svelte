<script>
  export let variables = null
  $: showAiring = Boolean(variables?.scheduleList)
</script>

<div class='d-flex px-md-15 px-sm-10 px-5 py-10 position-relative content-visibility-auto justify-content-center full-card-ct' aria-hidden='true'>
  <div class='card load-in m-0 p-0 overflow-hidden full-card'>
    <div class='skeloader poster-col' />
    <div class='card-body-col'>
      <div class='card-head'>
        <div class='skeloader sk-title' />
        <div class='sk-meta-row'>
          <div class='skeloader sk-score' />
          <div class='skeloader sk-fact sk-fact-a' />
          <div class='skeloader sk-fact sk-fact-b' />
        </div>
      </div>
      {#if showAiring}
        <div class='skeloader sk-airing' />
      {/if}
      <div class='sk-desc'>
        <div class='skeloader sk-line' />
        <div class='skeloader sk-line sk-line-mid' />
        <div class='skeloader sk-line sk-line-near' />
        <div class='skeloader sk-line short' />
      </div>
      <div class='sk-genres'>
        <div class='skeloader sk-pill' />
        <div class='skeloader sk-pill narrow' />
        <div class='skeloader sk-pill mid' />
      </div>
    </div>
  </div>
</div>

<style>
  .full-card {
    display: flex;
    flex-direction: row;
    width: min(52rem, 88vw) !important;
    height: 27rem !important;
    contain-intrinsic-height: 27rem;
    border-radius: var(--media-radius, 0px);
    background: var(--dark-color-light);
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.07);
    box-shadow: none;
  }
  :global(:root.tv) .full-card {
    border-radius: var(--media-radius, 0px) !important;
  }
  .poster-col {
    flex: none;
    height: 100%;
    aspect-ratio: 230 / 331;
    max-width: 38%;
    background: var(--dark-color-very-light);
  }
  @supports not (aspect-ratio: 1) {
    .poster-col {
      width: 18.7rem;
    }
  }
  .card-body-col {
    flex: 1 1 0;
    min-width: 0;
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
    padding: 1.6rem 1.8rem 1.5rem;
  }
  .card-head {
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
    flex-shrink: 0;
  }
  .sk-title {
    width: 82%;
    height: 2rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
  }
  .sk-meta-row {
    display: flex;
    align-items: center;
    gap: 0.9rem;
  }
  .sk-score {
    width: 5rem;
    height: 2.2rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    flex-shrink: 0;
  }
  .sk-fact {
    height: 1.3rem;
    border-radius: 0.3rem;
    background: var(--dark-color-very-light);
  }
  .sk-fact-a { width: 6.4rem; }
  .sk-fact-b { width: 8.2rem; }
  .sk-airing {
    width: 54%;
    height: 1.5rem;
    border-radius: 0.35rem;
    background: var(--dark-color-very-light);
    flex-shrink: 0;
  }
  .sk-desc {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    overflow: hidden;
  }
  .sk-line {
    width: 100%;
    height: 1.25rem;
    border-radius: 0.3rem;
    background: var(--dark-color-very-light);
  }
  .sk-line-mid { width: 96%; }
  .sk-line-near { width: 88%; }
  .sk-line.short { width: 62%; }
  .sk-genres {
    margin-top: auto;
    padding-top: 0.2rem;
    display: flex;
    gap: 0.55rem;
    flex-shrink: 0;
  }
  .sk-pill {
    width: 7.4rem;
    height: 2.5rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
  }
  .sk-pill.narrow { width: 6rem; }
  .sk-pill.mid { width: 6.8rem; }

  @media (max-width: 576px) {
    .card-body-col {
      padding: 1.3rem 1.4rem 1.2rem;
      gap: 0.7rem;
    }
    .sk-pill.mid {
      display: none;
    }
  }
</style>
