<div class='ep-item content-visibility-auto' aria-hidden='true'>
  <div class='ep-card load-in'>
    <div class='ep-thumb skeloader' />
    <div class='ep-body'>
      <div class='ep-head'>
        <div class='skeloader sk-title' />
      </div>
      <div class='sk-track'>
        <div class='skeloader sk-track-bar' />
      </div>
      <div class='sk-summary'>
        <div class='skeloader sk-sum-line' />
        <div class='skeloader sk-sum-line short' />
      </div>
      <div class='ep-meta'>
        <div class='skeloader sk-meta-chip' />
        <div class='skeloader sk-meta-sub' />
      </div>
    </div>
  </div>
</div>

<style>
  /* Mirrors EpisodeList.svelte (.ep-item / .ep-card / .ep-thumb / .ep-body) across PC, TV, narrow viewports, and Phone. */
  .ep-item {
    width: 100%;
    padding: 0 1.4rem;
    margin: .9rem 0;
  }
  .ep-card {
    position: relative;
    display: flex;
    flex-direction: row;
    align-items: stretch;
    width: 100%;
    min-height: 11.4rem;
    overflow: hidden;
    border-radius: var(--base-border-radius, .4rem);
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
    background: var(--dark-color-light);
  }
  .ep-thumb {
    flex: none;
    width: 19rem;
    height: 10.7rem;
    align-self: center;
    margin: .5rem 0 .5rem .5rem;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color-very-light);
  }
  .ep-body {
    flex: 1 1 0;
    min-width: 0;
    padding: 1rem 1.3rem;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: .65rem;
  }
  .ep-head {
    display: flex;
    align-items: center;
    gap: .6rem;
    min-width: 0;
  }
  .sk-title {
    width: min(32rem, 66%);
    height: 1.6rem;
    border-radius: .35rem;
    background: var(--dark-color-very-light);
  }
  .sk-track {
    display: none;
  }
  .sk-summary {
    display: flex;
    flex-direction: column;
    gap: .45rem;
  }
  .sk-sum-line {
    width: 94%;
    height: 1.15rem;
    border-radius: .3rem;
    background: var(--dark-color-very-light);
  }
  .sk-sum-line.short {
    width: 68%;
  }
  .ep-meta {
    display: flex;
    align-items: center;
    gap: .55rem;
    margin-top: auto;
  }
  .sk-meta-chip {
    width: 8.6rem;
    height: 1.25rem;
    border-radius: .3rem;
    background: var(--dark-color-very-light);
  }
  .sk-meta-sub {
    width: 5.4rem;
    height: 1.25rem;
    border-radius: .3rem;
    background: var(--dark-color-very-light);
  }

  :global(:root.tv) .ep-item {
    content-visibility: visible;
  }

  @media (max-width: 576px) {
    .ep-item {
      padding: 0;
      margin: 6px 0;
    }
    .ep-card {
      min-height: 70px;
    }
    .ep-thumb {
      width: 112px;
      min-width: 112px;
      height: 63px;
      margin: 5px 0 5px 5px;
    }
    .ep-body {
      padding: 6px 9px;
      gap: 6px;
    }
    .sk-title {
      width: 78%;
      height: 14px;
    }
    .sk-summary {
      display: none;
    }
    .sk-meta-chip {
      width: 68px;
      height: 11px;
    }
    .sk-meta-sub {
      width: 40px;
      height: 11px;
    }
  }

  :global(:root.phone) .ep-item {
    padding: 0;
    margin: 6px 0;
  }
  :global(:root.phone) .ep-card {
    min-height: 68px;
    border: 0;
    background: var(--dark-color-light);
  }
  :global(:root.phone) .ep-thumb {
    width: 120px;
    min-width: 120px;
    height: auto;
    min-height: 68px;
    align-self: stretch;
    margin: 0;
    border-radius: var(--base-border-radius, 0.4rem) 0 0 var(--base-border-radius, 0.4rem);
  }
  :global(:root.phone) .ep-body {
    padding: 8px 8px 8px 10px;
    gap: 6px;
    justify-content: center;
  }
  :global(:root.phone) .sk-title {
    width: 78%;
    height: 14px;
  }
  :global(:root.phone) .sk-track {
    display: block;
    height: 3px;
    width: 100%;
    border-radius: var(--base-border-radius, 0.4rem);
    overflow: hidden;
  }
  :global(:root.phone) .sk-track-bar {
    width: 100%;
    height: 100%;
    background: var(--dark-color-very-light);
  }
  :global(:root.phone) .sk-summary {
    display: none;
  }
  :global(:root.phone) .ep-meta {
    margin-top: 0;
  }
  :global(:root.phone) .sk-meta-chip {
    width: 72px;
    height: 11px;
  }
  :global(:root.phone) .sk-meta-sub {
    width: 34px;
    height: 11px;
  }
</style>
