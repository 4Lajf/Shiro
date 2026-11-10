<script>
  import { onMount } from 'svelte'
  import { RefreshCw, ChevronLeft, ChevronRight, Download } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { status } from '@/modules/networking.js'
  import { modal } from '@/modules/navigation.js'
  import Spinner from '@/components/Spinner.svelte'
  import Helper from '@/modules/providers/helper.js'
  import MissedPosterGrid from './components/MissedPosterGrid.svelte'
  import { scheduleCredited } from '@/modules/seasonal/delayNotice.js'
  import { COMMON } from '@/modules/bridge.js'

  import {
    airingCards,
    catchUpCards,
    missedStatus,
    refreshMissedCards,
    keepSeasonalHomeCurrent,
    todayCards,
    todayDayStart,
    todayStatus,
    refreshTodayCards,
    shiftTodayDay,
    goToToday,
    seasonalSettings,
    updateSeasonalSettings
  } from '@/modules/seasonal/index.js'
  import {
    grabStatus,
    grabMeta,
    grabQueue,
    checkNow,
    refreshGrabQueue
  } from '@/modules/seasonal/grab/client.js'
  import { sortCatchUpCards } from '@/modules/seasonal/grab/sortCatchUp.js'
  import { localDiskMap } from '@/modules/seasonal/grab/localDisk.js'

  let refreshing = false
  let checking = false

  onMount(() => {
    refreshMissedCards()
    refreshTodayCards({ force: true, dayAnchor: Date.now() })
    return keepSeasonalHomeCurrent()
  })

  async function refresh () {
    refreshing = true
    try {
      await Promise.all([
        refreshMissedCards({ force: true }),
        refreshTodayCards({ force: true })
      ])
    } finally {
      refreshing = false
    }
  }

  /**
   * Manual Grab for this day's shows (the index server's answer + queue).
   * @param {MouseEvent} [_e]
   */
  async function runGrabCheck (_e) {
    checking = true
    try {
      await checkNow({ manual: true })
      await refreshGrabQueue()
    } finally {
      checking = false
    }
  }

  $: empty = !$airingCards.length && !$catchUpCards.length && !$todayCards.length
  $: loadingEmpty = ($missedStatus === 'loading' || $todayStatus === 'loading') && empty
  $: listLoadError = $missedStatus === 'error' || $todayStatus === 'error'

  $: dayLabel = formatDayLabel($todayDayStart)
  $: isToday = startOfDayMs($todayDayStart) === startOfDayMs(Date.now())
  $: autoOn = !!$seasonalSettings?.autoGrab
  // Automatic downloads start off on a new install and are offered here once (coordinator decision #130, 2026-11-10).
  $: offerAutoGrab = !autoOn && !$seasonalSettings?.autoGrabOffered
  $: grabBusy = checking || $grabStatus === 'running'

  $: catchUpSort = $seasonalSettings?.catchUpSort || 'recent'
  // Ordered when the cards or the sort change, never while a download finishes or a disk scan lands: posters do not move under the pointer.
  $: sortedCatchUp = orderCatchUp($catchUpCards, catchUpSort)

  function orderCatchUp (cards, mode) {
    return sortCatchUpCards(cards || [], { mode, grabQueue: grabQueue.value || [], diskMap: localDiskMap.value || {} })
  }

  function setCatchUpSort (mode) {
    updateSeasonalSettings({ catchUpSort: mode })
  }

  function startOfDayMs (d) {
    const x = new Date(d)
    x.setHours(0, 0, 0, 0)
    return x.getTime()
  }

  function formatDayLabel (d) {
    if (!d) return ''
    const date = new Date(d)
    const today = startOfDayMs(Date.now())
    const that = startOfDayMs(date)
    const day = 24 * 60 * 60 * 1000
    if (that === today) return 'Today'
    if (that === today - day) return 'Yesterday'
    if (that === today + day) return 'Tomorrow'
    return date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
  }
</script>

<div class="h-full w-full overflow-y-scroll root overflow-x-hidden seasonal-home">
  <!-- Clears the window buttons (a 28px title-bar overlay) the way Library and Schedule do, so the refresh button is never
       half under them. -->
  <div class="d-flex align-items-center justify-content-between px-20 pb-10 status-transition" class:pt-28px={!$status.match(/offline/i)} class:pt-15={$status.match(/offline/i)}>
    <h2 class="m-0 font-weight-semi-bold font-size-24">Seasonal</h2>
    <div class="d-flex align-items-center day-header-right">
      {#if Helper.isAuthorized()}
        {#if !autoOn}
          <span class="status-chip muted">AutoGrab off</span>
        {:else if $grabMeta.quiet}
          <span class="status-chip muted">Quiet hours</span>
        {:else if grabBusy}
          <span class="status-chip active">Searching…</span>
        {/if}
        <button
          type="button"
          class="btn btn-sm btn-link text-muted d-flex align-items-center px-5"
          on:click={runGrabCheck}
          disabled={grabBusy}
        >
          {#if grabBusy}
            <Spinner size="1.5rem" class="mr-5" />
          {:else}
            <Download size="1.5rem" class="mr-5" />
          {/if}
          <span class="font-size-12">Download missing</span>
        </button>
      {/if}
      <button
        type="button"
        class="btn btn-square btn-link text-muted d-flex align-items-center p-5"
        use:click={refresh}
        disabled={refreshing || $missedStatus === 'loading' || $todayStatus === 'loading'}
        title="Refresh"
      >
        {#if refreshing || $missedStatus === 'loading' || $todayStatus === 'loading'}
          <Spinner size="1.8rem" />
        {:else}
          <RefreshCw size="1.8rem" />
        {/if}
      </button>
    </div>
  </div>

  <div class="px-20 pb-100">
    {#if !Helper.isAuthorized()}
      <div class="text-muted py-40 text-center">
        <div class="mb-15">Sign in with AniList or MyAnimeList to see your seasonal list.</div>
        <button type="button" class="btn btn-primary" use:click={() => modal.open(modal.PROFILE)}>Sign in</button>
      </div>
    {:else if loadingEmpty}
      <div class="text-muted py-40 text-center">Loading your list…</div>
    {:else if listLoadError}
      <div class="list-error py-40 text-center px-10">
        <div class="font-weight-semi-bold font-size-18 text-danger mb-5">Couldn’t load your anime list</div>
        <div class="text-muted font-size-14 mb-15">Your connection, AniList or MyAnimeList may be having trouble. Try again in a moment.</div>
        <button
          type="button"
          class="btn btn-primary"
          use:click={refresh}
          disabled={refreshing || $missedStatus === 'loading' || $todayStatus === 'loading'}
        >
          Try again
        </button>
      </div>
    {:else}
      {#if offerAutoGrab}
        <div class="autograb-offer d-flex align-items-center flex-wrap mb-20">
          <span>Download new episodes of the shows you are watching as they come out?</span>
          <button type="button" class="btn btn-sm bg-dark-light shadow-none border-0" use:click={() => updateSeasonalSettings({ autoGrab: true, autoGrabOffered: true })}>Turn on</button>
          <button type="button" class="btn btn-sm btn-link text-muted" use:click={() => updateSeasonalSettings({ autoGrabOffered: true })}>Not now</button>
        </div>
      {/if}
      <section class="mb-30 day-section">
        <div class="d-flex align-items-center justify-content-between mb-10">
          <div class="d-flex align-items-center">
            <button
              type="button"
              class="btn btn-square btn-link text-muted p-5"
              use:click={() => shiftTodayDay(-1)}
              title="Previous day"
            >
              <ChevronLeft size="2rem" />
            </button>
            <button
              type="button"
              class="btn btn-link p-0 mx-5"
              use:click={goToToday}
              title={isToday ? undefined : 'Jump to today'}
            >
              <h3 class="m-0 font-weight-semi-bold font-size-20" class:text-muted={!isToday}>{dayLabel}</h3>
            </button>
            <button
              type="button"
              class="btn btn-square btn-link text-muted p-5"
              use:click={() => shiftTodayDay(1)}
              title="Next day"
            >
              <ChevronRight size="2rem" />
            </button>
          </div>
        </div>
        {#if $todayStatus === 'loading' && !$todayCards.length}
          <div class="text-muted font-size-14 py-10">Loading…</div>
        {:else if $todayCards.length}
          <MissedPosterGrid cards={$todayCards} previewMode="episode" />
        {:else}
          <div class="text-muted font-size-14 py-10">Nothing on your list airs this day.</div>
        {/if}
      </section>

      <section class="mb-30">
        <div class="d-flex align-items-baseline justify-content-between mb-10">
          <h3 class="m-0 font-weight-semi-bold font-size-20">Airing</h3>
        </div>
        {#if $airingCards.length}
          <MissedPosterGrid cards={$airingCards} />
        {:else}
          <div class="text-muted font-size-14 py-10">No currently airing shows on your list.</div>
        {/if}
      </section>

      {#if Object.keys($scheduleCredited).length}
        <!-- AnimeSchedule.net's API terms ask for a visible credit where its data shows (some delay banners above). -->
        <div class="text-muted font-size-12 mb-20 schedule-credit">
          Some delay dates from <button type="button" class="btn btn-link p-0 font-size-12 align-baseline" on:click={() => COMMON.openURI('https://animeschedule.net')}>AnimeSchedule.net</button>
        </div>
      {/if}

      <section class="mb-30">
        <div class="d-flex align-items-center justify-content-between mb-10 flex-wrap catchup-head">
          <div class="d-flex align-items-baseline">
            <h3 class="m-0 font-weight-semi-bold font-size-20">Continue Watching</h3>
          </div>
          {#if $catchUpCards.length}
            <div class="d-flex align-items-center catchup-controls">
              <select
                class="form-control bg-dark catchup-sort"
                value={catchUpSort}
                on:change={(e) => setCatchUpSort(/** @type {'recent' | 'behind' | 'title' | 'watched'} */ (e.currentTarget.value))}
                aria-label="Sort"
              >
                <option value="recent">On disk · recent</option>
                <option value="behind">Most behind</option>
                <option value="title">A–Z</option>
                <option value="watched">Episodes watched</option>
              </select>
            </div>
          {/if}
        </div>
        {#if $catchUpCards.length}
          <MissedPosterGrid cards={sortedCatchUp} />
        {:else}
          <div class="text-muted font-size-14 py-10">You’re caught up on finished shows.</div>
        {/if}
      </section>
    {/if}
  </div>
</div>


<style>
  .pb-100 {
    padding-bottom: 10rem;
  }
  .mx-5 {
    margin-left: 0.5rem;
    margin-right: 0.5rem;
  }
  .day-header-right {
    gap: 0.45rem;
  }
  .catchup-head {
    gap: 0.65rem;
  }
  .catchup-controls {
    gap: 0.5rem;
  }
  .catchup-sort {
    width: auto;
    min-width: 13rem;
    height: 2.6rem;
    padding: 0.2rem 0.55rem;
    font-size: 1.15rem;
  }
  .autograb-offer {
    gap: 0.5rem 1rem;
    padding: 0.8rem 1.2rem;
    border-radius: 0.6rem;
    background: rgba(255, 255, 255, 0.05);
    font-size: 1.4rem;
  }
  .status-chip {
    font-size: 1.1rem;
    font-weight: 600;
    padding: 0.15rem 0.55rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    color: rgba(255, 255, 255, 0.7);
    white-space: nowrap;
  }
  .status-chip.muted {
    opacity: 0.75;
  }
  .status-chip.active {
    background: color-mix(in srgb, var(--primary-color, #3db4f2) 25%, transparent);
    color: var(--primary-color, #3db4f2);
  }
</style>
