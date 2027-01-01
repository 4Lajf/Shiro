<script>
  import { FileQuestion } from 'lucide-svelte'
  export let name = null
  export let icon = null
  /** `'default'` for release cards; `'raw'` for one row of ReleaseSearch's All Releases table. */
  export let type = 'default'
</script>

{#if type === 'raw'}
  <div class='raw-row' aria-hidden='true'>
    <span class='raw-cell'><span class='skeloader bg-ske rounded sk-raw-source' /></span>
    <span class='raw-cell'><span class='skeloader bg-ske rounded sk-raw-name' /></span>
    <span class='raw-cell raw-num'><span class='skeloader bg-ske rounded sk-raw-num' /></span>
    <span class='raw-cell raw-num'><span class='skeloader bg-ske rounded sk-raw-date' /></span>
    <span class='raw-cell raw-num'><span class='skeloader bg-ske rounded sk-raw-sm' /></span>
    <span class='raw-cell raw-num'><span class='skeloader bg-ske rounded sk-raw-sm' /></span>
  </div>
{:else}
  <div class='card bg-dark-light p-15 d-flex mx-0 overflow-hidden mb-10 mt-0 rounded' aria-hidden='true'>
    <div class='d-flex pl-10 flex-column justify-content-between w-full card-column'>
      <div class='d-flex w-full align-items-center'>
        <div class='skeloader bg-ske rounded-circle sk-badge mr-10 flex-shrink-0' />
        <div class='skeloader bg-ske rounded sk-group' />
        <div class='d-flex ml-auto align-items-center sk-actions'>
          {#if icon && icon !== 'none'}
            <img class='wh-25' src={(!icon.startsWith('http') && !icon.startsWith('data:image') ? 'data:image/png;base64,' : '') + icon} alt={name} title={name}>
          {:else if icon === 'none'}
            <FileQuestion size='2.5rem' />
          {:else}
            <div class='skeloader bg-ske rounded sk-ext-icon' />
          {/if}
        </div>
      </div>
      <div class='py-5 d-flex align-items-center'>
        <div class='skeloader bg-ske rounded sk-filename' />
      </div>
      <div class='metadata-container d-flex w-full align-items-start'>
        <div class='primary-metadata py-5 d-flex flex-row align-items-center'>
          <div class='skeloader bg-ske rounded sk-size' />
          <div class='skeloader bg-ske sk-seeders' />
          <div class='skeloader bg-ske rounded sk-age' />
        </div>
        <div class='secondary-metadata d-flex flex-wrap ml-auto justify-content-end'>
          <div class='skeloader bg-ske rounded sk-chip sk-chip-a' />
          <div class='skeloader bg-ske rounded sk-chip sk-chip-b' />
          <div class='skeloader bg-ske rounded sk-chip sk-chip-c' />
          <div class='skeloader bg-ske rounded sk-chip sk-chip-d' />
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .card-column {
    min-height: 10rem;
    min-width: 0;
    container-type: inline-size;
  }
  :global(:root.tv) .card {
    border-radius: var(--tv-radius-card, 0.4rem) !important;
  }
  .sk-badge {
    width: 2.2rem;
    height: 2.2rem;
  }
  .sk-group {
    width: min(19rem, 52%);
    height: 2.2rem;
  }
  .sk-actions {
    gap: 0.8rem;
  }
  .sk-ext-icon {
    width: 2.4rem;
    height: 2.4rem;
  }
  .sk-filename {
    width: min(44rem, 84%);
    height: 1.35rem;
  }
  .primary-metadata {
    flex-shrink: 0;
    gap: 0.8rem;
  }
  .sk-size {
    width: 5.6rem;
    height: 1.3rem;
  }
  .sk-seeders {
    width: 8.2rem;
    height: 2rem;
    border-radius: 0.35rem;
  }
  .sk-age {
    width: 6.4rem;
    height: 1.3rem;
  }
  .secondary-metadata {
    min-width: 0;
    padding-left: 1rem;
    gap: 0.5rem;
  }
  .sk-chip {
    height: 2.2rem;
  }
  .sk-chip-a { width: 5.4rem; }
  .sk-chip-b { width: 4.8rem; }
  .sk-chip-c { width: 5.8rem; }
  .sk-chip-d { width: 4.4rem; }

  /* Raw table row skeleton matching TorrentCard.svelte .raw-row */
  .raw-row {
    display: grid;
    grid-template-columns: var(--raw-cols);
    align-items: center;
    min-height: 2.6rem;
    border-top: 1px solid hsla(var(--white-color-hsl), 0.05);
  }
  .raw-row:nth-child(even) {
    background: hsla(var(--white-color-hsl), 0.025);
  }
  .raw-cell {
    display: flex;
    align-items: center;
    padding: 0.35rem 0.8rem;
    min-width: 0;
  }
  .raw-num {
    justify-content: flex-end;
  }
  .sk-raw-source { width: 72%; height: 1.15rem; display: block; }
  .sk-raw-name { width: 78%; height: 1.15rem; display: block; }
  .sk-raw-num { width: 4.8rem; height: 1.15rem; display: block; }
  .sk-raw-date { width: 6.2rem; height: 1.15rem; display: block; }
  .sk-raw-sm { width: 2.6rem; height: 1.15rem; display: block; }

  @container (max-width: 400px) {
    .metadata-container {
      flex-direction: column;
      align-items: flex-start;
    }
    .secondary-metadata {
      margin-left: 0;
      padding-left: 0;
      margin-top: 0.5rem;
      justify-content: flex-start;
    }
  }
  @media (max-width: 35rem) {
    .metadata-container {
      flex-direction: column !important;
      align-items: flex-start !important;
    }
    .secondary-metadata {
      margin-left: 0 !important;
      padding-left: 0 !important;
      margin-top: 0.5rem;
      justify-content: flex-start !important;
    }
  }
</style>
