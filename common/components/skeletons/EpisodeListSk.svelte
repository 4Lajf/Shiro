<script>
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
</script>

{#if $phoneLayout}
  <div class='ep-item content-visibility-auto' aria-hidden='true'>
    <div class='ep-card load-in'>
      <div class='ep-thumb skeloader' />
      <div class='ep-body'>
        <div class='ep-head'>
          <div class='skeloader sk-title' />
          <div class='skeloader sk-more' />
        </div>
        <div class='sk-track'>
          <div class='skeloader sk-track-bar' />
        </div>
        <div class='ep-meta'>
          <div class='skeloader sk-meta-chip' />
          <div class='skeloader sk-meta-sub' />
        </div>
      </div>
    </div>
  </div>
{:else}
  <div class='w-full px-20 my-20 content-visibility-auto sk-wrap h-150' class:h-165={SUPPORTS.isAndroid} aria-hidden='true'>
    <div class='load-in ep-sk-card w-full h-full overflow-hidden d-flex flex-xsm-column flex-row position-relative bg-dark-light'>
      <div class='h-full bg-ske flex-shrink-0'>
        <div class='skeloader bg-ske h-full w-266 overflow-hidden img-cover'/>
      </div>
      <div class='h-full w-full px-20 pt-15 d-flex flex-column'>
        <div class='w-full d-flex flex-row mb-20 mt-0 title'>
          <div class='skeloader episode-title w-full bg-ske h-25 rounded'/>
          <div class='skeloader ml-auto bg-ske w-30 h-25 rounded flex-shrink-0'/>
        </div>
        <div class='skeloader bg-ske w-full h-10 overflow-hidden rounded'/>
        <div class='skeloader description bg-ske w-full h-10 overflow-hidden rounded'/>
        <div class='skeloader n-description bg-ske w-full h-10 overflow-hidden rounded'/>
        <div class='skeloader n-description bg-ske w-full h-10 overflow-hidden rounded'/>
        <div class='skeloader bg-ske h-20 rounded mt-15 date'/>
      </div>
    </div>
  </div>
{/if}

<style>
  /* Restored PC & TV episode list skeleton. */
  .ep-sk-card {
    border-radius: var(--media-radius, 0px);
  }
  .w-266 {
    width: 26.6rem !important;
  }
  .episode-title {
    max-width: 40rem !important;
    margin-right: 4rem;
  }
  .n-description {
    margin-top: 0.8rem;
  }
  .description {
    margin-top: 0.8rem;
    display: none;
  }
  .date {
    max-width: 30rem !important;
  }
  :global(:root.tv) .sk-wrap {
    content-visibility: visible;
  }
  @media (max-width: 470px) {
    .flex-xsm-column {
      flex-direction: column !important;
    }
    .description {
      display: block !important;
    }
    .title {
      margin-top: .5rem !important;
    }
    .date {
      max-width: 100% !important;
      margin-bottom: 1rem !important;
    }
    .img-cover {
      width: 100% !important;
      height: 15rem !important;
    }
  }

  /* Compact Phone episode list skeleton. */
  .ep-item {
    width: 100%;
    padding: 0;
    margin: 6px 0;
  }
  .ep-card {
    position: relative;
    display: flex;
    flex-direction: row;
    align-items: stretch;
    width: 100%;
    min-height: 68px;
    overflow: hidden;
    border: 0;
    border-radius: var(--media-radius, 0px);
    background: var(--dark-color-light);
  }
  .ep-thumb {
    flex: none;
    width: 120px;
    min-width: 120px;
    height: auto;
    min-height: 68px;
    align-self: stretch;
    margin: 0;
    border-radius: var(--media-radius, 0px);
    background: var(--dark-color-very-light);
  }
  .ep-body {
    flex: 1 1 0;
    min-width: 0;
    padding: 8px 8px 8px 10px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 6px;
  }
  .ep-head {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 20px;
    min-width: 0;
  }
  .sk-title {
    width: 72%;
    height: 14px;
    border-radius: .35rem;
    background: var(--dark-color-very-light);
  }
  .sk-more {
    display: block;
    margin-left: auto;
    margin-right: 4px;
    width: 18px;
    height: 6px;
    border-radius: 3px;
    background: var(--dark-color-very-light);
    flex-shrink: 0;
  }
  .sk-track {
    display: block;
    height: 3px;
    width: 100%;
    border-radius: var(--base-border-radius, 0.4rem);
    overflow: hidden;
  }
  .sk-track-bar {
    width: 100%;
    height: 100%;
    background: var(--dark-color-very-light);
  }
  .ep-meta {
    display: flex;
    align-items: center;
    gap: .55rem;
    margin-top: 0;
  }
  .sk-meta-chip {
    width: 72px;
    height: 11px;
    border-radius: .3rem;
    background: var(--dark-color-very-light);
  }
  .sk-meta-sub {
    width: 34px;
    height: 11px;
    border-radius: .3rem;
    background: var(--dark-color-very-light);
  }
</style>
