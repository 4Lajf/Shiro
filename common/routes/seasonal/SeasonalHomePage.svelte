<script>
  import { onMount } from 'svelte'
  import { RefreshCw, ChevronLeft, ChevronRight, Download } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import Helper from '@/modules/providers/helper.js'
  import MissedPosterGrid from './components/MissedPosterGrid.svelte'
  import GrabDebugPanel from './components/GrabDebugPanel.svelte'
  import PerShowOverridesPanel from './components/PerShowOverridesPanel.svelte'
  import {
    airingCards,
    catchUpCards,
    missedStatus,
    missedError,
    refreshMissedCards,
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
   * Manual Grab for this day's shows (Nyaa search + queue).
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
  $: dayLabel = formatDayLabel($todayDayStart)
  $: isToday = startOfDayMs($todayDayStart) === startOfDayMs(Date.now())
  $: dayIds = new Set(($todayCards || []).map((c) => c?.media?.id).filter(Boolean))
  $: dayGrabCount = ($grabQueue || []).filter((ev) => dayIds.has(ev.anilistId)).length
  $: autoOn = !!$seasonalSettings?.autoGrab
  $: grabBusy = checking || $grabStatus === 'running'

  $: catchUpSort = $seasonalSettings?.catchUpSort || 'recent'
  $: sortedCatchUp = sortCatchUpCards($catchUpCards || [], {
    mode: catchUpSort,
    grabQueue: $grabQueue || [],
    diskMap: $localDiskMap || {}
  })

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
  <div class="d-flex align-items-center justify-content-between px-20 pt-20 pb-10">
    <h2 class="m-0 font-weight-semi-bold font-size-24">Seasonal</h2>
    <div class="d-flex align-items-center">
      <button
        type="button"
        class="btn btn-square btn-link text-muted d-flex align-items-center p-5"
        use:click={refresh}
        disabled={refreshing || $missedStatus === 'loading' || $todayStatus === 'loading'}
        title="Refresh list (Today / Airing / Continue Watching)"
      >
        <RefreshCw size="1.8rem" class={refreshing || $missedStatus === 'loading' || $todayStatus === 'loading' ? 'spin' : ''} />
      </button>
    </div>
  </div>

  <div class="px-20 pb-100">
    {#if !Helper.isAuthorized()}
      <div class="text-muted py-40 text-center">
        Sign in with AniList or MyAnimeList to see your seasonal list.
      </div>
    {:else if loadingEmpty}
      <div class="text-muted py-40 text-center">Loading your list…</div>
    {:else if $missedStatus === 'error'}
      <div class="text-danger py-40 text-center">
        Failed to load seasonal home.
        {#if $missedError}<div class="font-size-12 mt-5">{$missedError}</div>{/if}
      </div>
    {:else}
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
              title={isToday ? 'Today' : 'Jump to today'}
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
          <div class="d-flex align-items-center day-header-right">
            <span class="text-muted font-size-12" title="Shows airing this day">{$todayCards.length}</span>
            {#if !autoOn}
              <span class="status-chip muted" title="Enable AutoGrab in Settings → Seasonal">AutoGrab off</span>
            {:else if $grabMeta.quiet}
              <span class="status-chip muted" title="Quiet hours — auto polls paused; manual grab still works">Quiet</span>
            {:else if grabBusy}
              <span class="status-chip active">Searching Nyaa…</span>
            {:else if dayGrabCount}
              <span class="status-chip" title="Grab events for shows on this day">{dayGrabCount} grab{dayGrabCount === 1 ? '' : 's'}</span>
            {/if}
            <button
              type="button"
              class="btn btn-sm btn-link text-muted d-flex align-items-center px-5"
              on:click={runGrabCheck}
              disabled={grabBusy}
              title="Grab: search Nyaa & queue missing episodes for this day"
            >
              <Download size="1.5rem" class="mr-5 {grabBusy ? 'spin' : ''}" />
              <span class="font-size-12">{grabBusy ? 'Grabbing…' : 'Grab'}</span>
            </button>
          </div>
        </div>
        {#if $todayStatus === 'loading' && !$todayCards.length}
          <div class="text-muted font-size-14 py-10">Loading…</div>
        {:else if $todayCards.length}
          <MissedPosterGrid cards={$todayCards} previewMode="episode" enablePreview={false} />
        {:else}
          <div class="text-muted font-size-14 py-10">Nothing on your list airs this day.</div>
        {/if}
      </section>

      <section class="mb-30">
        <div class="d-flex align-items-baseline justify-content-between mb-10">
          <h3 class="m-0 font-weight-semi-bold font-size-20">Airing</h3>
          <span class="text-muted font-size-12">{$airingCards.length}</span>
        </div>
        {#if $airingCards.length}
          <MissedPosterGrid cards={$airingCards} enablePreview={false} />
        {:else}
          <div class="text-muted font-size-14 py-10">No currently airing shows on your list.</div>
        {/if}
      </section>

      <section class="mb-30">
        <div class="d-flex align-items-center justify-content-between mb-10 flex-wrap catchup-head">
          <div class="d-flex align-items-baseline">
            <h3 class="m-0 font-weight-semi-bold font-size-20">Continue Watching</h3>
            <span class="text-muted font-size-12 ml-10">{$catchUpCards.length}</span>
          </div>
          {#if $catchUpCards.length}
            <div class="d-flex align-items-center catchup-controls">
              <select
                class="form-control bg-dark catchup-sort"
                value={catchUpSort}
                on:change={(e) => setCatchUpSort(/** @type {'recent' | 'behind' | 'title' | 'watched'} */ (e.currentTarget.value))}
                title="Sort Continue Watching"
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
          <p class="text-muted font-size-13 mb-10">Shows you’re behind on that aren’t airing anymore. Default order: downloaded next episode first, then last watched.</p>
          <MissedPosterGrid cards={sortedCatchUp} enablePreview={false} />
        {:else}
          <div class="text-muted font-size-14 py-10">You’re caught up on finished shows.</div>
        {/if}
      </section>
    {/if}
  </div>
</div>

<GrabDebugPanel />
<PerShowOverridesPanel />

<style>
  .pb-100 {
    padding-bottom: 10rem;
  }
  .mx-5 {
    margin-left: 0.5rem;
    margin-right: 0.5rem;
  }
  .ml-10 {
    margin-left: 1rem;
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
  :global(.spin) {
    animation: seasonal-spin 1s linear infinite;
  }
  @keyframes seasonal-spin {
    to { transform: rotate(360deg); }
  }
</style>
