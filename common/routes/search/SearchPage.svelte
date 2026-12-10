<script>
  import SearchBar, { searchCleanup } from '@/routes/search/components/SearchBar.svelte'
  import { debounce, resizeObserver, mutationObserver } from '@/modules/util.js'
  import Card from '@/components/cards/Card.svelte'
  import { hasNextPage } from '@/modules/sections.js'
  import { status } from '@/modules/networking.js'
  import { onDestroy, onMount } from 'svelte'
  import { writable } from 'simple-store-svelte'
  import SectionsManager from '@/modules/sections.js'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import { SUPPORTS } from '@/modules/support.js'
  import { settings } from '@/modules/settings.js'

  /** @type {any} Reactive key, changing this triggers a fresh search */
  export let key
  /** @type {import('simple-store-svelte').Writable} Search state including filters, load function, and flags */
  export let search
  /** @type {import('simple-store-svelte').Writable<boolean>} Whether to clear the search */
  export let clearNow = writable(false)

  /** @type {number} Current page index for pagination */
  let page = 0
  /** @type {boolean} Whether scroll-triggered loading is allowed */
  let canScroll = true
  /** @type {HTMLElement} The scrollable container element */
  let container = null
  /** @type {HTMLElement} The key container element */
  let keyContainer = null
  /** @type {boolean} Skips the initial resize observer fire */
  let initialResize = true
  /** @type {import('simple-store-svelte').Writable<Array>} List of loaded card data items */
  const items = writable([])
  /** @type {number} Distance from bottom (px) at which the next page load is triggered */
  const scrollThreshold = 500

  $: if ($key) $items = []
  $: $clearNow = $search?.clearNow
  $: loadTillFull($key)

  /** Recalculates and applies first-in-row / last-in-row classes to all loaded cards */
  function updateRowMarkers() {
    if (!container || !keyContainer) return
    const cards = container.querySelectorAll('.small-card, .large-card, .episode-card')
    if (!cards.length) return
    // Phase 1 (read-only): measure all card positions before mutating any classList to prevent forced synchronous reflows.
    const containerRect = container.getBoundingClientRect()
    const scrollTop = container.scrollTop
    const isGrid = getComputedStyle(keyContainer).display === 'grid'
    const tops = new Array(cards.length)
    for (let i = 0; i < cards.length; i++) {
      tops[i] = cards[i].getBoundingClientRect().top - containerRect.top + scrollTop
    }
    // Phase 2 (write-only): compute row boundaries and toggle classes in one pass.
    const firstFlags = new Uint8Array(cards.length)
    const lastFlags = new Uint8Array(cards.length)
    let rowStart = 0
    let prevTop = null
    for (let i = 0; i < cards.length; i++) {
      const top = tops[i]
      if (prevTop !== null && !sameRow(top, prevTop)) {
        lastFlags[i - 1] = 1
        rowStart = i
      }
      if (prevTop === null || !sameRow(top, prevTop)) {
        firstFlags[i] = 1
      }
      prevTop = top
    }
    const lastRowLen = cards.length - rowStart
    if (lastRowLen > 0 && !(isGrid && lastRowLen === 1)) {
      lastFlags[cards.length - 1] = 1
    }
    for (let i = 0; i < cards.length; i++) {
      cards[i].classList.toggle('first-in-row', Boolean(firstFlags[i]))
      cards[i].classList.toggle('last-in-row', Boolean(lastFlags[i]))
    }
  }
  /**
   * @param {number} a First vertical position
   * @param {number} b Second vertical position
   * @returns {boolean} Whether the two positions are within 25px of each other (same row)
   */
  const sameRow = (a, b) => Math.abs(a - b) < 25
  /** Debounced updateRowMarkers for mutation observer (short delay) */
  const updateRows = debounce(updateRowMarkers, 5)
  /** Debounced updateRowMarkers for resize observer (long delay) */
  const resizeRows = debounce(updateRowMarkers, 150)

  /**
   * Loads the next page of results and appends them to items.
   * @returns {Promise|null} The last item's data promise, or null if no more pages
   */
  function loadSearchData() {
    if (!$hasNextPage) return null
    const load = $search?.load || SectionsManager.createFallbackLoad()
    const nextData = load(++page, undefined, searchCleanup($search))
    $items = [...$items, ...nextData]
    return nextData[nextData.length - 1].data
  }
  /** Debounced handler for search input, triggers a fresh load by resetting the key */
  const update = debounce((event) => {
    if (!event.target.classList.contains('no-bubbles')) {
      $key = {}
    }
  }, 500)

  /**
   * Resets state and loads pages until the viewport is full.
   * @param {any} _key Current search key, used to bail out if search changes mid-load
   */
  async function fillViewport(_key) {
    if (!container) return
    const cachedKey = $key
    page = 0
    $items = []
    canScroll = false
    hasNextPage.value = true
    await loadSearchData()
    while ($hasNextPage && container && cachedKey === $key && container.scrollTop + container.clientHeight > container.scrollHeight - scrollThreshold) {
      await loadSearchData()
    }
    canScroll = true
  }
  /** Debounced fillViewport, collapses duplicate calls from the reactive statement and onMount */
  const loadTillFull = debounce(fillViewport)

  /**
   * Scroll event handler to loads more pages when the user nears the bottom.
   * @param {any} _container Scroll event or container element
   */
  async function handleScroll(_container) {
    if (SUPPORTS.isPhone && document.activeElement instanceof HTMLInputElement) {
      document.activeElement.blur()
    }
    const cachedKey = $key
    const scrollContainer = _container?.currentTarget || _container
    if (scrollContainer && canScroll && $hasNextPage && scrollContainer.scrollTop + scrollContainer.clientHeight > scrollContainer.scrollHeight - scrollThreshold) {
      canScroll = false
      await loadSearchData()
      while ($hasNextPage && scrollContainer && cachedKey === $key && scrollContainer.scrollTop + scrollContainer.clientHeight > scrollContainer.scrollHeight - scrollThreshold) {
        await loadSearchData()
      }
      canScroll = true
    }
  }

  /** Debounced row marker update on container resize, skipping the initial observer fire. */
  const trackResize = resizeObserver(() => {
    if (initialResize) initialResize = false
    else resizeRows()
  })

  /** Updates row markers whenever card elements are added to the container. */
  const trackMutations = mutationObserver((mutations) => {
    if (mutations.some(mutation => [...mutation.addedNodes].some(node => node.classList?.contains('small-card') || node.classList?.contains('large-card') || node.classList?.contains('episode-card')))) updateRows()
  }, { subtree: true, childList: true })

  /** Triggers initial load */
  onMount(() => loadTillFull($key))

  $: searchVars = { ...$search }
  $: gridCardType = $items?.length ? ($items[0]?.type || $settings.cards || 'small') : null
  /** Resets search state if search was file-edit mode */
  onDestroy(() => {
    if ($search?.disableSearch) $search = { format: [], format_not: [], status: [], status_not: [] }
  })
</script>

<div bind:this={container} class='bg-dark h-full w-full overflow-y-scroll d-flex flex-wrap flex-row root overflow-x-hidden justify-content-center align-content-start' class:mt-safe-area={!SUPPORTS.isPhone && !$search?.fileEdit && !$status.match(/offline/i)} class:bg-very-dark={$search?.fileEdit} use:trackResize use:trackMutations on:scroll={handleScroll}>
  <SearchBar bind:search={$search} clearNow={$clearNow} on:input={update} />
  <div
    bind:this={keyContainer}
    class='w-full d-grid d-md-flex flex-wrap flex-row px-20 px-md-40 justify-content-center align-content-start pt-10'
    class:small-cards={gridCardType != null && gridCardType !== 'full' && gridCardType !== 'episode'}
    class:full-cards={gridCardType === 'full'}
  >
    {#key $key}
      {#each $items as card}
        <Card {card} variables={searchVars} />
      {/each}
      {#if $items?.length}
        <ErrorCard promise={$items[0].data} />
      {/if}
    {/key}
  </div>
</div>

<style>
  /* Explicit class fallbacks in separate rules so Chromium WebView < 105 (no :has()) still lays out poster/full grids cleanly. */
  .d-grid.small-cards {
    grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)) !important;
  }
  .d-grid:has(.item.small-card) {
    grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)) !important;
  }
  .d-grid.full-cards :global(.full-card) {
    width: min(52rem, 95vw) !important;
  }
  .d-grid:has(.card.full-card) :global(.full-card) {
    width: min(52rem, 95vw) !important;
  }
  .d-grid.full-cards {
    grid-template-columns: repeat(auto-fill, minmax(min(52rem, 95vw), 1fr)) !important;
  }
  .d-grid:has(.card.full-card) {
    grid-template-columns: repeat(auto-fill, minmax(min(52rem, 95vw), 1fr)) !important;
  }
  .d-grid {
    grid-template-columns: repeat(auto-fill, minmax(36rem, 1fr));
  }
  .d-grid :global(.small-card-ct:has(.first-in-row) .absolute-container) {
    left: -50% !important;
  }
  .d-grid :global(.small-card-ct:has(.last-in-row) .absolute-container) {
    right: -50% !important;
  }
  .d-grid :global(.item.small-card) {
    max-width: 19rem !important;
  }
  @media (min-width: 769px) {
    .d-grid :global(.item.small-card) {
      width: 19rem !important;
    }
  }
  @media (max-width: 768px) {
    .d-grid :global(.small-card-ct) {
      container-type: inline-size;
    }
    .d-grid :global(.small-card-ct .absolute-container) {
      width: min(35rem, 175cqi) !important;
    }
  }
  /* Android Phone: symmetric 14px gutters and clean 3-column poster grid (compact) or 2-column (large). */
  :global(:root.phone) .d-grid {
    padding-left: 14px !important;
    padding-right: 14px !important;
    padding-top: 10px !important;
    gap: 12px 10px !important;
  }
  :global(:root.phone) .d-grid.small-cards {
    grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
  }
  :global(:root.phone) .d-grid:has(.item.small-card) {
    grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
  }
  :global(:root.phone) .d-grid :global(.small-card-ct) {
    padding: 0 !important;
    width: 100% !important;
  }
  :global(:root.phone) .d-grid :global(.item.small-card) {
    width: 100% !important;
    max-width: 100% !important;
    padding: 0 !important;
    margin: 0 !important;
  }
  /* Native Android TV: generous zoom & shadow headroom around Search result grid cards + bottom overscan clearance. */
  :global(:root.tv) .d-grid {
    padding: 1.8rem 2rem 5.5rem !important;
    row-gap: 1.4rem;
  }
</style>