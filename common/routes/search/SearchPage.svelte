<script context='module'>
  /** The list without a search (New episodes, a feed) that was open when the viewer left the page. */
  let leftList = null
</script>

<script>
  import SearchBar, { searchCleanup } from '@/routes/search/components/SearchBar.svelte'
  import { debounce } from '@/modules/util.js'
  import Card from '@/components/cards/Card.svelte'
  import { status } from '@/modules/networking.js'
  import { onDestroy, onMount } from 'svelte'
  import { writable } from 'simple-store-svelte'
  import SectionsManager from '@/modules/sections.js'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import { phoneLayout } from '@/modules/layout.js'
  import { settings } from '@/modules/settings.js'
  import { page as route, canGoForward } from '@/modules/navigation.js'

  /** @type {any} Reactive key, changing this triggers a fresh search */
  export let key
  /** @type {import('simple-store-svelte').Writable} Search state including filters, load function, and flags */
  export let search
  /** @type {import('simple-store-svelte').Writable<boolean>} Whether to clear the search */
  const clearNow = writable(false)

  // Back shows that list again; Search opened from the menu begins afresh, as nothing can be typed in it.
  if (search.value?.disableSearch && search.value === leftList && !canGoForward.value) search.value = { format: [], format_not: [], status: [], status_not: [] }
  onDestroy(route.subscribe((value) => { if (value !== route.SEARCH && search.value?.disableSearch) leftList = search.value }))

  /** @type {number} Current page index for pagination */
  let page = 0
  /** @type {boolean} Whether the last page loaded for this search says that more follow */
  let more = true
  /** @type {boolean} Whether scroll-triggered loading is allowed */
  let canScroll = true
  /** @type {HTMLElement} The scrollable container element */
  let container = null
  /** @type {import('simple-store-svelte').Writable<Array>} List of loaded card data items */
  const items = writable([])
  /** @type {number} Distance from bottom (px) at which the next page load is triggered */
  const scrollThreshold = 500
  /** How long a page that failed is left alone before scrolling asks for it again: doubled with each failure, so a site that is down is not hammered */
  const RETRY_MIN_MS = 5_000
  const RETRY_MAX_MS = 60_000
  /** @type {number} The wait after the last failed page, 0 once a page has answered */
  let retryWait = 0
  /** @type {number} When a page may be asked for again after a failed one */
  let retryAt = 0
  /** @type {boolean} Whether the first page failed, or was made from the shows the app holds because AniList did not answer */
  let notReal = false

  $: if ($key) $items = []
  $: $clearNow = $search?.clearNow
  $: loadTillFull($key)

  /**
   * Whether a page is asked for now: more follow, and no failed page is waiting for its next try.
   * @returns {boolean}
   */
  function mayLoad() {
    return more && Date.now() >= retryAt
  }

  /**
   * Loads the next page of results and appends them to items. A later page that fails is taken off again and is the next one asked for.
   * @returns {Promise<void>} Resolved once the page has answered
   */
  async function loadSearchData() {
    if (!mayLoad()) return
    const cachedKey = $key
    const load = $search?.load || SectionsManager.createFallbackLoad()
    const asked = ++page
    const nextData = load(asked, undefined, searchCleanup($search))
    $items = [...$items, ...nextData]
    const [follows, answer] = await Promise.all([SectionsManager.hasMore(nextData), SectionsManager.answerOf(nextData)])
    if (cachedKey !== $key) return // an older search that answers late says nothing about this one
    if (asked === 1) notReal = answer !== 'real'
    else if (answer === 'failed' || (answer === 'standIn' && !notReal)) { // a stand-in page counts its own shows, not the ones above it
      const failed = new Set(nextData)
      $items = $items.filter((card) => !failed.has(card))
      page = asked - 1
      retryWait = Math.min(retryWait * 2 || RETRY_MIN_MS, RETRY_MAX_MS)
      retryAt = Date.now() + retryWait
      return
    } else if (answer === 'real' && notReal) await dropShown(nextData)
    if (cachedKey !== $key) return
    retryWait = 0
    more = follows
  }

  /**
   * Takes out of a page the shows already in the list: AniList's own page behind a stand-in one can hold them again.
   * @param {any[]} nextData
   */
  async function dropShown(nextData) {
    const cachedKey = $key
    const added = new Set(nextData)
    const idOf = async ({ data }) => (await Promise.resolve(data).catch(() => null))?.id
    const shown = new Set(await Promise.all($items.filter((card) => !added.has(card)).map(idOf)))
    const ids = await Promise.all(nextData.map(idOf))
    const twice = new Set(nextData.filter((_, i) => ids[i] != null && shown.has(ids[i])))
    if (twice.size && cachedKey === $key) $items = $items.filter((card) => !twice.has(card))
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
    more = true
    retryWait = 0
    retryAt = 0
    notReal = false
    await loadSearchData()
    while (mayLoad() && container && cachedKey === $key && container.scrollTop + container.clientHeight > container.scrollHeight - scrollThreshold) {
      await loadSearchData()
    }
    if (cachedKey === $key) canScroll = true
  }
  /** Debounced fillViewport, collapses duplicate calls from the reactive statement and onMount */
  const loadTillFull = debounce(fillViewport)

  /**
   * Scroll event handler to loads more pages when the user nears the bottom.
   * @param {any} _container Scroll event or container element
   */
  async function handleScroll(_container) {
    if ($phoneLayout && document.activeElement instanceof HTMLInputElement) {
      document.activeElement.blur()
    }
    await loadNearEnd(_container?.currentTarget || _container)
  }

  /**
   * Loads on while the end of the list is near.
   * @param {HTMLElement} scrollContainer
   */
  async function loadNearEnd(scrollContainer) {
    const cachedKey = $key
    if (scrollContainer && canScroll && mayLoad() && scrollContainer.scrollTop + scrollContainer.clientHeight > scrollContainer.scrollHeight - scrollThreshold) {
      canScroll = false
      await loadSearchData()
      while (mayLoad() && scrollContainer && cachedKey === $key && scrollContainer.scrollTop + scrollContainer.clientHeight > scrollContainer.scrollHeight - scrollThreshold) {
        await loadSearchData()
      }
      if (cachedKey === $key) canScroll = true
    }
  }

  // Back online: a page that failed is asked for again at once, and a search whose first page was no real answer is made anew.
  let wasOffline = /offline/i.test(status.value)
  onDestroy(status.subscribe((value) => {
    const offline = /offline/i.test(value)
    if (wasOffline && !offline) {
      if (notReal) $key = {}
      else if (retryWait) {
        retryAt = 0
        loadNearEnd(container)
      }
    }
    wasOffline = offline
  }))

  /** Triggers initial load */
  onMount(() => loadTillFull($key))

  $: searchVars = { ...$search }
  $: gridCardType = $items?.length ? ($items[0]?.type || $settings.cards || 'small') : null
</script>

<div bind:this={container} class='bg-dark h-full w-full overflow-y-scroll d-flex flex-wrap flex-row root overflow-x-hidden justify-content-center align-content-start' class:mt-safe-area={!$phoneLayout && !$search?.fileEdit && !$status.match(/offline/i)} on:scroll={handleScroll}>
  <SearchBar bind:search={$search} clearNow={$clearNow} on:input={update} />
  <div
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
  /* Explicit gridCardType classes work on every Chromium/WebView version (no :has() needed). */
  .d-grid.small-cards {
    grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)) !important;
  }
  .d-grid.full-cards :global(.full-card) {
    width: min(52rem, 95vw) !important;
  }
  .d-grid.full-cards {
    grid-template-columns: repeat(auto-fill, minmax(min(52rem, 95vw), 1fr)) !important;
  }
  .d-grid {
    grid-template-columns: repeat(auto-fill, minmax(36rem, 1fr));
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
  }
  /* Android Phone: symmetric 14px gutters and clean 3-column poster grid (compact) or 1-col full / responsive episode grid. */
  :global(:root.phone) .d-grid {
    display: grid !important;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 256px), 1fr)) !important;
    padding-left: max(14px, var(--safe-area-left, 0px)) !important;
    padding-right: max(14px, var(--safe-area-right, 0px)) !important;
    padding-top: 10px !important;
    gap: 12px 10px !important;
  }
  :global(:root.phone) .d-grid.small-cards {
    grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
  }
  :global(:root.phone) .d-grid.full-cards {
    grid-template-columns: minmax(0, 1fr) !important;
  }
  :global(:root.phone) .d-grid :global(.full-card-ct) {
    padding: 0 !important;
    width: 100% !important;
    min-width: 0 !important;
  }
  :global(:root.phone) .d-grid :global(.full-card) {
    width: 100% !important;
    max-width: 100% !important;
  }
  :global(:root.phone) .d-grid :global(.episode-card) {
    padding: 0 !important;
    width: 100% !important;
  }
  :global(:root.phone) .d-grid :global(.episode-card .item) {
    width: 100% !important;
    max-width: 100% !important;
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
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone) .d-grid.small-cards {
      grid-template-columns: repeat(auto-fill, minmax(128px, 1fr)) !important;
    }
    :global(:root.phone) .d-grid.full-cards {
      grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)) !important;
    }
  }
  /* Native Android TV: generous zoom & shadow headroom around Search result grid cards + bottom overscan clearance. */
  :global(:root.tv) .d-grid {
    padding: 1.8rem 2rem 5.5rem !important;
    row-gap: 1.4rem;
  }
</style>