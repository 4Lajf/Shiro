<script>
  import { onMount } from 'svelte'
  import { ArrowLeft, RefreshCw, Search, X } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { SUPPORTS } from '@/modules/support.js'
  import Spinner from '@/components/Spinner.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import { status } from '@/modules/networking.js'
  import { page, goBack, canGoBack } from '@/modules/navigation.js'
  import { formatMap } from '@/modules/anime/anime.js'
  import MissedPosterGrid from '@/routes/seasonal/components/MissedPosterGrid.svelte'
  import SmallCardSk from '@/components/skeletons/SmallCardSk.svelte'
  import {
    catchUpCards,
    missedStatus,
    refreshMissedCards,
    seasonalSettings,
    updateSeasonalSettings
  } from '@/modules/seasonal/index.js'
  import { grabQueue } from '@/modules/seasonal/grab/client.js'
  import { localDiskMap } from '@/modules/seasonal/grab/localDisk.js'
  import { sortCatchUpCards } from '@/modules/seasonal/grab/sortCatchUp.js'
  import { filterCatchUpCards, catchUpFilterOptions } from '@/modules/seasonal/grab/filterCatchUp.js'

  const AVAILABILITY_TABS = [
    { id: 'all', label: 'All' },
    { id: 'ready', label: 'Downloaded' },
    { id: 'missing', label: 'Not downloaded' }
  ]
  const CATCH_UP_SORT_OPTIONS = [
    { value: 'recent', label: 'Latest list update' },
    { value: 'ready', label: 'Downloaded first' },
    { value: 'behind', label: 'Most behind' },
    { value: 'title', label: 'A–Z' },
    { value: 'watched', label: 'Episodes watched' }
  ]
  // A TV keeps nothing (R528), so it is not offered a "Downloaded first" order (review of 4 Dec).
  const SORT_CHOICES = SUPPORTS.isTV ? CATCH_UP_SORT_OPTIONS.filter((o) => o.value !== 'ready') : CATCH_UP_SORT_OPTIONS

  /** Optional fixture card list (used by UI Kit; null uses live `$catchUpCards`). @type {import('@/modules/seasonal/types.js').MissedCard[] | null} */
  export let cards = null
  /** Optional back handler (used by UI Kit). @type {(() => void) | null} */
  export let onBack = null

  let refreshing = false
  let query = ''
  /** @type {'all' | 'ready' | 'missing'} */
  let availability = 'all'
  let format = ''
  let genre = ''
  let year = ''
  /** Local sort state when rendering fixture `cards` so UI Kit never mutates real settings. */
  let localSort = 'recent'

  onMount(() => {
    if (cards === null && !$catchUpCards.length) refreshMissedCards()
  })

  async function refresh () {
    if (refreshBusy || cards !== null) return
    refreshing = true
    try {
      await refreshMissedCards({ force: true })
    } finally {
      refreshing = false
    }
  }

  function back () {
    if (onBack) return onBack()
    if ($canGoBack) goBack()
    else page.navigateTo(page.HOME)
  }

  function setSort (mode) {
    if (cards !== null) {
      localSort = mode
      return
    }
    updateSeasonalSettings({ catchUpSort: mode })
  }

  function clearFilters () {
    query = ''
    availability = 'all'
    format = ''
    genre = ''
    year = ''
  }

  $: sourceCards = cards !== null ? cards : ($catchUpCards || [])
  $: refreshBusy = cards === null && (refreshing || $missedStatus === 'loading')
  $: savedSort = cards !== null ? localSort : ($seasonalSettings?.catchUpSort || 'recent')
  // A "Downloaded first" order saved on another device reads as the default one on a TV (R528).
  $: catchUpSort = SUPPORTS.isTV && savedSort === 'ready' ? 'recent' : savedSort
  $: options = catchUpFilterOptions(sourceCards)
  $: hasActiveFilters = !!(query.trim() || availability !== 'all' || format || genre || year)
  $: sorted = sortCatchUpCards(sourceCards, {
    mode: catchUpSort,
    grabQueue: $grabQueue || [],
    diskMap: $localDiskMap || {}
  })
  // A TV keeps no episodes, so it has no Downloaded / Not downloaded tabs and always lists every show (R528; review of 4 Dec).
  $: filtered = filterCatchUpCards(
    sorted,
    { query, availability: SUPPORTS.isTV ? 'all' : availability, format, genre, year },
    { grabQueue: $grabQueue || [], diskMap: $localDiskMap || {} }
  )
</script>

<div class='root continue-watching-page bg-dark d-flex flex-column h-full w-full overflow-hidden'>
  <div
    class='toolbar w-full status-transition px-20 pb-10 flex-shrink-0 d-flex align-items-center flex-wrap'
    class:pt-28px={!$status.match(/offline/i)}
    class:pt-15={$status.match(/offline/i)}
  >
    <div class='d-flex align-items-center title-group'>
      <button
        type='button'
        class='form-control control pointer bg-dark-very-light icon-control'
        aria-label='Back'
        title='Back'
        use:click={back}
      >
        <ArrowLeft size='1.8rem' />
      </button>
      <h2 class='m-0 font-weight-semi-bold font-size-24 text-nowrap'>Continue Watching</h2>
      <span class='count-num'>
        {#if hasActiveFilters}
          {filtered.length} / {sourceCards.length}
        {:else}
          {sourceCards.length}
        {/if}
      </span>
    </div>

    <div class='toolbar-right d-flex align-items-center flex-wrap'>
      <div class='search-wrap position-relative'>
        <Search size='1.6rem' class='search-icon text-muted pointer-events-none' />
        <input
          type='search'
          class='form-control control bg-dark-very-light search-input'
          placeholder='Filter shows…'
          autocomplete='off'
          spellcheck='false'
          bind:value={query}
        />
      </div>

      <SelectMenu
        variant='control'
        class='control bg-dark-very-light filter-select'
        label='Sort'
        options={SORT_CHOICES}
        value={catchUpSort}
        on:change={(e) => setSort(/** @type {'recent' | 'ready' | 'behind' | 'title' | 'watched'} */ (e.detail))}
      />

      <button
        type='button'
        class='form-control control pointer bg-dark-very-light icon-control'
        aria-label='Refresh'
        title='Refresh'
        use:click={refresh}
        disabled={refreshBusy}
      >
        {#if refreshBusy}
          <Spinner size='1.6rem' />
        {:else}
          <RefreshCw size='1.6rem' />
        {/if}
      </button>
    </div>
  </div>

  <div class='filter-bar px-20 pb-15 flex-shrink-0 d-flex align-items-center flex-wrap'>
    <!-- A TV keeps no episodes, so it shows no Downloaded / Not downloaded tabs (R528; review of 4 Dec). -->
    {#if !SUPPORTS.isTV}
      <div class='avail-tabs d-flex flex-nowrap align-items-center' role='tablist' aria-label='Availability'>
        {#each AVAILABILITY_TABS as tab (tab.id)}
          <button
            type='button'
            role='tab'
            class='form-control control pointer text-nowrap avail-tab'
            class:bg-dark-very-light={availability !== tab.id}
            class:active={availability === tab.id}
            aria-selected={availability === tab.id}
            on:click={() => { availability = /** @type {'all' | 'ready' | 'missing'} */ (tab.id) }}
          >{tab.label}</button>
        {/each}
      </div>
    {/if}

    <div class='select-filters d-flex align-items-center flex-wrap'>
      {#if options.formats.length > 1}
        <SelectMenu
          variant='control'
          class='control bg-dark-very-light filter-select'
          label='Format'
          placeholder='All formats'
          options={[{ value: '', label: 'All formats', empty: true }, ...options.formats.map((f) => ({ value: f, label: formatMap[f] || f }))]}
          bind:value={format}
        />
      {/if}

      {#if options.genres.length}
        <SelectMenu
          variant='control'
          class='control bg-dark-very-light filter-select'
          label='Genre'
          placeholder='All genres'
          options={[{ value: '', label: 'All genres', empty: true }, ...options.genres.map((g) => ({ value: g, label: g }))]}
          bind:value={genre}
        />
      {/if}

      {#if options.years.length > 1}
        <SelectMenu
          variant='control'
          class='control bg-dark-very-light filter-select'
          label='Year'
          placeholder='All years'
          options={[{ value: '', label: 'All years', empty: true }, ...options.years.map((y) => ({ value: String(y), label: String(y) }))]}
          bind:value={year}
        />
      {/if}

      {#if hasActiveFilters}
        <button type='button' class='btn btn-sm btn-link text-muted d-inline-flex align-items-center clear-btn' use:click={clearFilters}>
          <X size='1.4rem' />
          <span>Clear filters</span>
        </button>
      {/if}
    </div>
  </div>

  <div class='content flex-1 overflow-y-auto overflow-x-hidden px-20 pb-30 min-h-0'>
    {#if cards === null && $missedStatus === 'loading' && !sourceCards.length}
      <div class='sk-seasonal-grid' aria-busy='true'>
        {#each Array.from({ length: 12 }) as _, i (i)}
          <SmallCardSk airingLine grid />
        {/each}
      </div>
    {:else if filtered.length}
      <MissedPosterGrid cards={filtered} />
    {:else if hasActiveFilters}
      <div class='py-40 text-center'>
        <div class='text-muted font-size-14 mb-10'>No shows match your filters.</div>
        <button type='button' class='btn btn-sm bg-dark-light shadow-none border-0' use:click={clearFilters}>Reset filters</button>
      </div>
    {:else}
      <div class='text-muted py-40 text-center font-size-14'>You’re caught up on finished shows.</div>
    {/if}
  </div>
</div>

<style>
  .min-h-0 {
    min-height: 0;
  }
  .toolbar {
    gap: 1.2rem;
    justify-content: space-between;
  }
  .title-group {
    gap: 1rem;
  }
  .count-num {
    font-size: 1.5rem;
    font-weight: 500;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.4);
    padding-top: 0.25rem;
    white-space: nowrap;
  }
  .toolbar-right {
    gap: 0.6rem;
    margin-left: auto;
  }
  .search-wrap {
    width: min(24rem, 48vw);
  }
  .search-wrap :global(.search-icon) {
    position: absolute;
    left: 1rem;
    top: 50%;
    transform: translateY(-50%);
  }
  .search-input {
    padding-left: 3.2rem;
  }
  .filter-bar {
    gap: 0.8rem 1.2rem;
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.06);
  }
  .avail-tabs {
    gap: 0.4rem;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .avail-tabs::-webkit-scrollbar {
    display: none;
  }
  .avail-tab {
    display: inline-flex;
    align-items: center;
    width: auto;
    flex-shrink: 0;
    padding: 0 1.3rem;
  }
  /* Plain lighter fill, no coloured bar or underline (R6). */
  .avail-tab.active {
    background: var(--gray-color-light);
    color: #fff;
  }
  .select-filters {
    gap: 0.5rem;
  }
  /* The select's own class is named too, so its "width: 100%" never wins over this whatever order the styles load in (on a TV the
     Sort select stretched across the toolbar; review of 4 Dec). */
  .toolbar-right :global(.menu-main.filter-select),
  .select-filters :global(.menu-main.filter-select) {
    width: auto;
    min-width: 12rem;
  }
  .toolbar-right :global(.filter-select),
  .select-filters :global(.filter-select) {
    padding: 0 1rem;
  }
  .icon-control {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: auto;
    aspect-ratio: 1;
    padding: 0;
  }
  .clear-btn {
    gap: 0.3rem;
    white-space: nowrap;
  }
  /* Mirrors MissedPosterGrid.svelte .seasonal-grid while Continue Watching loads. */
  .sk-seasonal-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 17.5rem), 1fr));
    column-gap: 1.4rem;
    row-gap: 1.4rem;
    padding-top: 0.6rem;
  }
  .sk-seasonal-grid :global(.seasonal-card-ct) {
    width: 100%;
    min-width: 0;
    padding: 0 !important;
  }
  .sk-seasonal-grid :global(.item.small-card) {
    width: 100% !important;
    max-width: none !important;
  }
  :global(:root.tv) .sk-seasonal-grid {
    padding: 2rem 1.8rem 5rem;
    column-gap: 2rem;
    row-gap: 2.2rem;
  }
  /* A phone: the search box gives up room so Sort and Refresh stay on one row with it, instead of Refresh sitting alone on a row
     of its own (review of 4 Dec). */
  @media (pointer: coarse) {
    .toolbar-right {
      flex-wrap: nowrap !important;
      min-width: 0;
    }
    .search-wrap {
      flex: 0 1 auto;
      min-width: 9rem;
    }
    .toolbar-right :global(.menu-main.filter-select),
    .toolbar-right .icon-control {
      flex-shrink: 0;
    }
  }
</style>
