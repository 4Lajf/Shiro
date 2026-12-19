<script>
  export let index = 0
  const TITLE_WIDTHS = ['86%', '72%', '92%', '68%', '80%']
  $: titleWidth = TITLE_WIDTHS[index % TITLE_WIDTHS.length]
  $: showStatus = index % 2 === 0
</script>

<!-- Mirrors WeekEntry.svelte inside a day column (desktop/TV grid and phone timeline). -->
<div class='week-entry w-full' aria-hidden='true'>
  <div class='poster-ct skeloader bg-ske' />
  <div class='body'>
    <div class='meta'>
      <span class='skeloader bg-ske rounded sk-clock' />
      <span class='skeloader bg-ske rounded sk-ep' />
    </div>
    <div class='skeloader bg-ske rounded sk-title' style='width: {titleWidth}' />
    <div class='skeloader bg-ske rounded sk-title sk-title-2' />
    {#if showStatus}
      <div class='status'>
        <span class='skeloader bg-ske rounded sk-chip' />
      </div>
    {/if}
  </div>
</div>

<style>
  .week-entry {
    --poster-w: 6.6rem;
    display: grid;
    grid-template-columns: var(--poster-w) minmax(0, 1fr);
    column-gap: 1rem;
    align-items: stretch;
    width: 100%;
    min-width: 0;
    padding: 0.6rem;
    border-radius: 0.55rem;
    background: hsla(var(--white-color-hsl), 0.025);
  }
  @container daycol (max-width: 21rem) {
    .week-entry {
      --poster-w: 5.6rem;
      column-gap: 0.8rem;
    }
  }
  .poster-ct {
    width: var(--poster-w);
    aspect-ratio: 152 / 220;
    border-radius: var(--media-radius, 0px);
    align-self: start;
    flex-shrink: 0;
  }
  @supports not (aspect-ratio: 1) {
    .poster-ct {
      height: calc(var(--poster-w) * 220 / 152);
    }
  }
  .body {
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.45rem;
    padding-top: 0.15rem;
  }
  .meta {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    width: 100%;
  }
  .sk-clock {
    width: 4.4rem;
    height: 1.35rem;
    flex-shrink: 0;
  }
  .sk-ep {
    width: 5.4rem;
    height: 1.15rem;
  }
  .sk-title {
    height: 1.25rem;
  }
  .sk-title-2 {
    width: 56%;
  }
  .status {
    margin-top: auto;
    display: flex;
    align-items: center;
  }
  .sk-chip {
    width: 5.8rem;
    height: 1.65rem;
  }

  /* Mirrors WeekEntry.svelte :root.phone borderless card geometry (6.6rem poster + 8px padding + 10px gap). */
  :global(:root.phone) .week-entry {
    column-gap: 10px;
    padding: 8px;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
  }
  :global(:root.phone) .body {
    gap: 5px;
    padding-top: 1px;
  }
  :global(:root.phone) .sk-clock {
    width: 42px;
    height: 14px;
  }
  :global(:root.phone) .sk-ep {
    width: 52px;
    height: 12px;
  }
  :global(:root.phone) .sk-title {
    height: 13px;
  }
  :global(:root.phone) .sk-chip {
    width: 56px;
    height: 17px;
  }
</style>
