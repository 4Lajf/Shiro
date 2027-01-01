<script>
  import { resizeObserver } from '@/modules/util.js'
  import { settings } from '@/modules/settings.js'
  import { click } from '@/modules/lib/click.js'
  import ToggleTitle from '@/modals/details/components/ToggleTitle.svelte'
  import ToggleFooter from '@/modals/details/components/ToggleFooter.svelte'
  import SectionEmpty from '@/modals/details/components/SectionEmpty.svelte'

  export let title
  export let promise
  export let list
  export let emptyTitle = ''
  export let emptySubtitle = ''
  export let emptyIcon = null
  export let emptyBusy = false
  /** @type {(() => void) | null} */
  export let onRetry = null

  let showMore = false
  function toggleList() {
    showMore = !showMore
  }

  let previewLength = 4
  function updateRowLength(node) {
    if (!settings.value.toggleList) return
    const firstItem = node.querySelector('.small-card')
    if (firstItem) previewLength = Math.floor(node.offsetWidth / firstItem.offsetWidth) || 1
  }

  const trackLayout = resizeObserver((node) => {
    updateRowLength(node)
  })
</script>

{#if list?.length}
  {@const canToggle = settings.value.toggleList && list.length > previewLength}
  {#if canToggle}
    <button type='button' data-focus-tier='row' class='toggle-heading position-relative d-flex align-items-end w-full mt-20 p-0 border-0 bg-transparent text-left pointer' aria-expanded={showMore} use:click={toggleList}>
      <ToggleTitle title={title} class='more' />
    </button>
  {:else}
    <div class='position-relative d-flex align-items-end mt-20'>
      <ToggleTitle title={title} />
    </div>
  {/if}
  <div class='pt-10 text-capitalize d-flex gallery'
       class:justify-content-center={list.length <= 2 || settings.value.toggleList}
       class:justify-content-start={list.length > 2 && !settings.value.toggleList}
       class:scroll={!settings.value.toggleList && list.length > 2}
       class:flex-row={!settings.value.toggleList}
       class:flex-wrap={settings.value.toggleList}
       use:trackLayout>
    {#each !settings.value.toggleList ? list : (showMore ? list : list.slice(0, previewLength)) as item}
      <slot {item} {promise} />
    {/each}
  </div>
  <ToggleFooter {showMore} {toggleList} size={settings.value.toggleList && list.length} rowSize={previewLength} />
{:else if emptyTitle}
  <div class='position-relative d-flex align-items-end mt-20'>
    <ToggleTitle title={title} />
  </div>
  <div class='mt-15'>
    <SectionEmpty icon={emptyIcon} title={emptyTitle} subtitle={emptySubtitle} busy={emptyBusy} {onRetry} />
  </div>
{/if}

<style>
  .toggle-heading {
    color: inherit;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .scroll {
    overflow-x: scroll;
    flex-shrink: 0;
    scroll-behavior: smooth;
  }
  .scroll::-webkit-scrollbar {
    display: none;
  }

  .gallery :global(.item.small-card) {
    width: 19rem !important;
  }
  .gallery :global(.small-card-ct) {
    height: 100% !important;
  }
  /* Native Android TV: prevent clipping of zoomed SmallCards & shadows, and avoid smooth-scroll fighting easeScroll. */
  :global(:root.tv) .gallery.scroll {
    scroll-behavior: auto;
    padding: 2.2rem var(--tv-row-edge, 9.5rem) 3.4rem 1.6rem !important;
    margin-top: -1rem;
    margin-bottom: -1.6rem;
  }
  :global(:root.phone) .gallery {
    gap: 10px;
  }
  :global(:root.phone) .gallery :global(.item.small-card) {
    width: 136px !important;
  }
</style>