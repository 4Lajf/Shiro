<script>
  import { onMount } from 'svelte'
  import { humanDay } from '@/modules/humanDate.js'
  import { RefreshCw, ChevronLeft, ChevronRight, Download } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { modal } from '@/modules/navigation.js'
  import { status } from '@/modules/networking.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { KEEPS_DOWNLOAD_RECORDS } from '@/modules/bridgeShiru.js'
  import { tick } from 'svelte'
  import Spinner from '@/components/Spinner.svelte'
  import Helper from '@/modules/providers/helper.js'
  import MissedPosterGrid from '@/routes/seasonal/components/MissedPosterGrid.svelte'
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
    checkMissingNow,
    DOWNLOADS_PER_CHECK,
    refreshGrabQueue
  } from '@/modules/seasonal/grab/client.js'
  import { missingCheckWords } from '@/modules/seasonal/grab/missingCheckWords.js'
  import { toast } from 'svelte-sonner'
  import { sortCatchUpCards } from '@/modules/seasonal/grab/sortCatchUp.js'
  import { localDiskMap } from '@/modules/seasonal/grab/localDisk.js'

  let refreshing = false
  let checking = false
  /** The offer line removes itself when answered: a remote's focus moves to the day arrows instead of being lost. */
  let prevDayButton
  async function answerOffer (patch) {
    updateSeasonalSettings(patch)
    await tick()
    prevDayButton?.focus()
  }
  /** The Airing and Continue Watching rows, for their scroll buttons. */
  let airingRow
  let catchUpRow
  // Signed out these sections show what airs and what is popular now (owner 2026-11-10: the first screen works with no account).
  const signedIn = Helper.isAuthorized()

  onMount(() => {
    refreshMissedCards()
    refreshTodayCards({ force: true, dayAnchor: Date.now() })
    const stopKeeping = keepSeasonalHomeCurrent()
    // Back online: what was asked for while offline is asked for again (Home's own rows do the same in sections.js).
    let wasOffline = /offline/i.test(status.value)
    const stopStatus = status.subscribe((value) => {
      const offline = /offline/i.test(value)
      if (wasOffline && !offline) refresh()
      wasOffline = offline
    })
    return () => { stopKeeping?.(); stopStatus() }
  })

  // Busy buttons stay enabled and ignore presses: a disabled button drops the remote's focus (TV audit 2026-11-10).
  async function refresh () {
    if (refreshBusy) return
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
   * "Download missing episodes": every show on the list with an episode waiting (client.js `checkMissingNow`), and what came of
   * it is said (missingCheckWords.js).
   * @param {MouseEvent} [_e]
   */
  async function runGrabCheck (_e) {
    if (grabBusy) return
    checking = true
    try {
      const said = missingCheckWords(await checkMissingNow(), { limit: DOWNLOADS_PER_CHECK })
      await refreshGrabQueue()
      toast[said.kind]('Missing episodes', { description: said.text })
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
  $: offerAutoGrab = KEEPS_DOWNLOAD_RECORDS && !autoOn && !$seasonalSettings?.autoGrabOffered
  $: grabBusy = checking || $grabStatus === 'running'
  $: refreshBusy = refreshing || $missedStatus === 'loading' || $todayStatus === 'loading'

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
    // "Today", "Tomorrow", else the day as a person writes it (humanDate.js).
    return humanDay(new Date(d), { capital: true })
  }
</script>

<!-- The Seasonal sections at the top of Home, under the banner (owner 2026-11-10: one Home that works with no account; the
     original's rows follow). Signed out they show the public schedule and what is popular now, with one line to sign in. -->
<div class="seasonal-sections px-20 pt-20">
    {#if signedIn && listLoadError && empty}
      <div class="list-error py-20 text-center px-10">
        <div class="font-weight-semi-bold font-size-18 text-danger mb-5">Couldn’t load your anime list</div>
        <div class="text-muted font-size-14 mb-15">Your connection, AniList or MyAnimeList may be having trouble. Try again in a moment.</div>
        <button
          type="button"
          class="btn btn-sm bg-dark-light shadow-none border-0"
          use:click={refresh}
          aria-disabled={refreshBusy}
        >
          Try again
        </button>
      </div>
    {:else}
      {#if !signedIn}
        <div class="quiet-line d-flex align-items-center flex-wrap mb-20">
          <span>Sign in to see your own shows here.</span>
          <button type="button" class="btn btn-sm bg-dark-light shadow-none border-0" use:click={() => modal.open(modal.PROFILE)}>Sign in</button>
        </div>
      {:else if offerAutoGrab}
        <div class="quiet-line d-flex align-items-center flex-wrap mb-20">
          <span>Download new episodes of the shows you are watching as they come out?</span>
          <button type="button" class="btn btn-sm bg-dark-light shadow-none border-0" use:click={() => answerOffer({ autoGrab: true, autoGrabOffered: true })}>Turn on</button>
          <button type="button" class="btn btn-sm btn-link text-muted" use:click={() => answerOffer({ autoGrabOffered: true })}>Not now</button>
        </div>
      {/if}
      <section class="mb-30 day-section">
        <div class="d-flex align-items-center justify-content-between mb-10 day-header">
          <div class="d-flex align-items-center">
            <button
              type="button"
              class="btn btn-square btn-link text-muted p-5"
              bind:this={prevDayButton}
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
              <!-- Today is the brighter text, another day the muted one (owner 2026-11-02: plain highlights, no colour); it was the link's blue. -->
              <h3 class="m-0 font-weight-semi-bold font-size-20" class:text-white={isToday} class:text-muted={!isToday}>{dayLabel}</h3>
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
            {#if signedIn}
              {#if !autoOn}
                <!-- The feature's name in what the viewer reads is "automatic downloads" (the line above asks "Download new episodes ... as they come out?"). -->
                <span class="status-chip text-muted">Automatic downloads off</span>
              {:else if $grabMeta.quiet}
                <span class="status-chip text-muted">Quiet hours</span>
              {:else if grabBusy}
                <span class="status-chip active">Searching…</span>
              {/if}
              <button
                type="button"
                class="btn btn-sm btn-link text-muted d-flex align-items-center px-5"
                on:click={runGrabCheck}
                aria-disabled={grabBusy}
              >
                {#if grabBusy}
                  <Spinner size="1.5rem" class="mr-5" />
                {:else}
                  <Download size="1.5rem" class="mr-5" />
                {/if}
                <span class="font-size-12">Download missing episodes</span>
              </button>
            {/if}
            <button
              type="button"
              class="btn btn-square btn-link text-muted d-flex align-items-center p-5"
              use:click={refresh}
              aria-disabled={refreshBusy}
              title="Refresh"
            >
              {#if refreshBusy}
                <Spinner size="1.8rem" />
              {:else}
                <RefreshCw size="1.8rem" />
              {/if}
            </button>
          </div>
        </div>
        {#if $todayStatus === 'loading' && !$todayCards.length}
          <div class="text-muted font-size-14 py-10">Loading…</div>
        {:else if $todayCards.length}
          <MissedPosterGrid cards={$todayCards} previewMode="episode" row />
        {:else}
          <div class="text-muted font-size-14 py-10">{signedIn ? 'Nothing on your list airs this day.' : 'Nothing airs this day.'}</div>
        {/if}
      </section>

      <section class="mb-30">
        <div class="d-flex align-items-baseline justify-content-between mb-10">
          <h3 class="m-0 font-weight-semi-bold font-size-20">Airing</h3>
          {#if $airingCards.length}
            <div class="d-flex align-items-center row-arrows">
              <button type="button" tabindex="-1" aria-hidden="true" class="btn btn-square btn-link text-muted p-5" class:d-none={SUPPORTS.isAndroid} on:click={() => airingRow?.scroll('left')} title="Scroll left"><ChevronLeft size="2rem" /></button>
              <button type="button" tabindex="-1" aria-hidden="true" class="btn btn-square btn-link text-muted p-5" class:d-none={SUPPORTS.isAndroid} on:click={() => airingRow?.scroll('right')} title="Scroll right"><ChevronRight size="2rem" /></button>
            </div>
          {/if}
        </div>
        {#if $missedStatus === 'loading' && !$airingCards.length}
          <div class="text-muted font-size-14 py-10">Loading…</div>
        {:else if $airingCards.length}
          <MissedPosterGrid cards={$airingCards} row bind:this={airingRow} />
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

      {#if signedIn}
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
                <option value="recent">Recently downloaded</option>
                <option value="behind">Most behind</option>
                <option value="title">A–Z</option>
                <option value="watched">Episodes watched</option>
              </select>
              <button type="button" tabindex="-1" aria-hidden="true" class="btn btn-square btn-link text-muted p-5" class:d-none={SUPPORTS.isAndroid} on:click={() => catchUpRow?.scroll('left')} title="Scroll left"><ChevronLeft size="2rem" /></button>
              <button type="button" tabindex="-1" aria-hidden="true" class="btn btn-square btn-link text-muted p-5" class:d-none={SUPPORTS.isAndroid} on:click={() => catchUpRow?.scroll('right')} title="Scroll right"><ChevronRight size="2rem" /></button>
            </div>
          {/if}
        </div>
        {#if $catchUpCards.length}
          <MissedPosterGrid cards={sortedCatchUp} row bind:this={catchUpRow} />
        {:else}
          <div class="text-muted font-size-14 py-10">You’re caught up on finished shows.</div>
        {/if}
      </section>
      {/if}
    {/if}
</div>


<style>
  .mx-5 {
    margin-left: 0.5rem;
    margin-right: 0.5rem;
  }
  /* In a narrow window the buttons on the right go under the day, each one whole: no word of theirs is cut off by the window's
     edge or broken over two lines (owner 2026-11-13). */
  .day-header {
    flex-wrap: wrap;
    row-gap: 0.4rem;
  }
  .day-header-right {
    gap: 0.45rem;
    margin-left: auto;
    flex-wrap: wrap;
    justify-content: flex-end;
    white-space: nowrap;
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
  .quiet-line {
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
  /* A quiet chip takes the colour of the muted text beside it ("Download missing episodes"). Its class was "muted", which the app's own
     sheet also uses (css.css: a darker grey, and the highlight colour on hover): with the chip's own 0.75 it was barely readable. */
  .status-chip.active {
    background: color-mix(in srgb, var(--primary-color, #3db4f2) 25%, transparent);
    color: var(--primary-color, #3db4f2);
  }
</style>
