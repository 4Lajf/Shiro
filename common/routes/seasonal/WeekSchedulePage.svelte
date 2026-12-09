<script>
  import { onMount, onDestroy, tick } from 'svelte'
  import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import Spinner from '@/components/Spinner.svelte'
  import { status } from '@/modules/networking.js'
  import { modal } from '@/modules/navigation.js'
  import { humanDayRange } from '@/modules/humanDate.js'
  import Helper from '@/modules/providers/helper.js'
  import WeekColumn from './components/WeekColumn.svelte'
  import {
    weekColumns,
    weekStart,
    weekStatus,
    weekListMode,
    selectedScheduleDay,
    refreshWeekSchedule,
    shiftWeek,
    goToThisWeek
  } from '@/modules/seasonal/scheduleStores.js'
  import { startOfLocalDay, startOfWeekMonday } from '@/modules/seasonal/weekSchedule.js'
  import { requestScheduleDelays } from '@/modules/seasonal/scheduleDelays.js'
  import { scheduleCredited } from '@/modules/seasonal/delayNotice.js'
  import { COMMON } from '@/modules/bridge.js'
  import { SUPPORTS } from '@/modules/support.js'

  /** The list filter as tabs, all three in view. */
  const LIST_MODES = [
    { id: 'show', label: 'My anime' },
    { id: 'hide', label: 'Not on my list' },
    { id: 'all', label: 'All' }
  ]

  let refreshing = false
  let nowMs = Date.now()
  let nowTimer
  /** @type {HTMLElement} */
  let frame

  onMount(() => {
    // AnimeSchedule.net's delays for the entries' Delayed chips (one list for every show).
    requestScheduleDelays()
    weekListMode.value = Helper.hasList() ? 'show' : 'all'
    refreshWeekSchedule({ force: true })
    nowTimer = setInterval(() => { nowMs = Date.now() }, 30_000)
    nowTimer.unref?.()
  })
  onDestroy(() => clearInterval(nowTimer))

  async function refresh () {
    refreshing = true
    try {
      await refreshWeekSchedule({ force: true })
    } finally {
      refreshing = false
    }
  }

  function selectMode (mode) {
    if (mode === $weekListMode) return
    refreshWeekSchedule({ force: true, listMode: mode })
  }

  // A narrow window scrolls the week sideways: bring the selected day (or today) into view when the week loads.
  $: if (frame && $weekColumns.length) revealFocus($selectedScheduleDay)
  async function revealFocus (_selected) {
    await tick()
    const target = frame?.querySelector('.week-col.selected') || frame?.querySelector('.week-col.today')
    if (target && frame.scrollWidth > frame.clientWidth) target.scrollIntoView({ block: 'nearest', inline: 'center' })
  }

  function isColumnSelected (column, selectedMs) {
    if (selectedMs == null || !column?.date) return false
    return startOfLocalDay(column.date).getTime() === selectedMs
  }

  let phonePlaceNonce = 0

  function selectDay (column) {
    if (!column?.date) return
    const ms = startOfLocalDay(column.date).getTime()
    if (SUPPORTS.isPhone) {
      selectedScheduleDay.value = ms
      if (column.isToday) phonePlaceNonce += 1
      return
    }
    selectedScheduleDay.value = $selectedScheduleDay === ms ? null : ms
  }

  function handleTodayClick () {
    goToThisWeek()
    if (SUPPORTS.isPhone) {
      selectedScheduleDay.value = startOfLocalDay(Date.now()).getTime()
      phonePlaceNonce += 1
    }
  }

  $: phoneActiveColumn = (() => {
    if (!SUPPORTS.isPhone || !$weekColumns.length) return null
    return $weekColumns.find(c => isColumnSelected(c, $selectedScheduleDay))
      || $weekColumns.find(c => c.isToday)
      || $weekColumns[0]
  })()

  const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  function dayShortName (col) {
    if (!col?.date) return ''
    return SHORT_DAYS[new Date(col.date).getDay()] || ''
  }
  function dayNum (col) {
    if (!col?.date) return ''
    return new Date(col.date).getDate()
  }

  // On a TV the remote's first press lands on the day the page brings into view (the chosen day, else today), not on the
  // previous-week arrow; Down from there went to Saturday instead of today (review of 4 Dec). A PC keeps its first press as it was.
  $: entryDayKey = SUPPORTS.isTV
    ? ($weekColumns.find(column => isColumnSelected(column, $selectedScheduleDay)) ?? $weekColumns.find(column => column.isToday))?.dayKey ?? null
    : null

  $: loading = refreshing || $weekStatus === 'loading'
  $: isThisWeek = $weekStart && startOfWeekMonday(nowMs).getTime() === $weekStart.getTime()
  $: emptyWeek = $weekStatus === 'ready' && $weekColumns.every(column => !column.entries.length)

  $: weekLabel = (() => {
    const start = $weekStart
    if (!start) return ''
    const end = new Date(start)
    end.setDate(end.getDate() + 6)
    // "Nov 9 – Nov 15, 2026", in the viewer's own order (humanDate.js).
    return humanDayRange(start, end)
  })()
</script>

<div class='root week-schedule bg-dark d-flex flex-column h-full w-full overflow-hidden'>
  <!-- One toolbar row, as on the Library: title, list tabs, then the week and its arrows. -->
  <div class='toolbar w-full status-transition px-20 pb-10 flex-shrink-0 d-flex align-items-center' class:pt-28px={!SUPPORTS.isAndroid && !SUPPORTS.isPhone && !$status.match(/offline/i)} class:pt-15={!SUPPORTS.isAndroid && !SUPPORTS.isPhone && $status.match(/offline/i)}>
    <h2 class='m-0 font-weight-semi-bold font-size-24 flex-shrink-0'>Schedule</h2>
    <div class='tabs-slot flex-1 mw-0'>
      {#if Helper.hasList()}
        <div class='mode-tabs d-flex flex-nowrap align-items-center' role='tablist'>
          {#each LIST_MODES as mode (mode.id)}
            <button
              type='button'
              role='tab'
              class='form-control control pointer text-nowrap mode-tab'
              class:bg-dark-very-light={$weekListMode !== mode.id}
              class:active={$weekListMode === mode.id}
              aria-selected={$weekListMode === mode.id}
              on:click={() => selectMode(mode.id)}
            >{mode.label}</button>
          {/each}
        </div>
      {/if}
    </div>
    <div class='week-nav d-flex align-items-center flex-shrink-0'>
      <button type='button' class='form-control control pointer bg-dark-very-light icon-control' aria-label='Previous week' use:click={() => shiftWeek(-1)}>
        <ChevronLeft size='1.8rem' />
      </button>
      <span class='week-label text-nowrap'>{weekLabel}</span>
      <button type='button' class='form-control control pointer bg-dark-very-light icon-control' aria-label='Next week' use:click={() => shiftWeek(1)}>
        <ChevronRight size='1.8rem' />
      </button>
      <button type='button' class='form-control control pointer bg-dark-very-light text-nowrap today-btn' class:current={isThisWeek} use:click={handleTodayClick}>Today</button>
      <button type='button' class='form-control control pointer bg-dark-very-light icon-control' aria-label='Refresh' use:click={refresh} disabled={loading}>
        {#if loading}
          <Spinner size='1.6rem' />
        {:else}
          <RefreshCw size='1.6rem' />
        {/if}
      </button>
    </div>
  </div>

  {#if SUPPORTS.isPhone && $weekColumns.length}
    <div class='phone-day-strip' role='tablist' aria-label='Day of week'>
      {#each $weekColumns as column (column.dayKey)}
        {@const isActive = phoneActiveColumn?.dayKey === column.dayKey}
        <button
          type='button'
          role='tab'
          class='phone-day-pill'
          class:active={isActive}
          class:is-today={column.isToday}
          aria-selected={isActive}
          on:click={() => selectDay(column)}
        >
          <span class='phone-day-dow'>{dayShortName(column)}</span>
          <span class='phone-day-num'>{dayNum(column)}</span>
          <span class='phone-day-dot' class:has-shows={column.entries?.length > 0}></span>
        </button>
      {/each}
    </div>
  {/if}

  <div class='content flex-1 overflow-hidden px-20 pb-20 d-flex flex-column min-h-0'>
    {#if $weekStatus === 'loading' && !$weekColumns.length}
      {#if SUPPORTS.isPhone}
        <div class='phone-sched-skeletons'>
          {#each Array(5) as _}
            <div class='phone-sched-sk-row'>
              <div class='phone-sched-sk-thumb'></div>
              <div class='phone-sched-sk-lines'>
                <div class='phone-sched-sk-line lg'></div>
                <div class='phone-sched-sk-line sm'></div>
              </div>
            </div>
          {/each}
        </div>
      {:else}
        <div class='text-muted py-40 text-center'>Loading the week&hellip;</div>
      {/if}
    {:else if $weekStatus === 'error'}
      <div class='py-40 text-center px-10'>
        <div class='font-weight-semi-bold font-size-18 text-danger mb-5'>Couldn’t load the schedule</div>
        <div class='text-muted font-size-14 mb-15'>Your connection, AniList or MyAnimeList may be having trouble. Try again in a moment.</div>
        <button type='button' class='btn btn-primary' use:click={refresh} disabled={loading}>Try again</button>
      </div>
    {:else if $weekListMode === 'show' && !Helper.hasList()}
      <div class='text-muted py-40 text-center'>
        <div class='mb-15'>Add shows to your list or sign in to see your schedule here.</div>
        <button type='button' class='btn btn-primary' use:click={() => modal.open(modal.PROFILE)}>Sign in</button>
      </div>
    {:else if SUPPORTS.isPhone && phoneActiveColumn}
      <div class='phone-day-timeline flex-1 min-h-0' class:loading>
        <WeekColumn column={phoneActiveColumn} {nowMs} selected={true} onSelect={selectDay} entry={false} placeNonce={phonePlaceNonce} />
        {#if !phoneActiveColumn.entries?.length}
          <div class='week-empty text-muted'>Nothing airing on this day.</div>
        {/if}
      </div>
      {#if Object.keys($scheduleCredited).length}
        <div class='text-muted font-size-12 pt-10'>
          Some delays from <button type='button' class='btn btn-link p-0 font-size-12 align-baseline' on:click={() => COMMON.openURI('https://animeschedule.net')}>AnimeSchedule.net</button>
        </div>
      {/if}
    {:else}
      <!-- The Library's framed table: one border, a sticky shaded head, the days as columns down to the bottom. -->
      <div class='week-frame flex-1 min-h-0' class:loading bind:this={frame}>
        <div class='week-grid'>
          {#each $weekColumns as column (column.dayKey)}
            <WeekColumn {column} {nowMs} selected={isColumnSelected(column, $selectedScheduleDay)} onSelect={selectDay} entry={entryDayKey != null && column.dayKey === entryDayKey} />
          {/each}
        </div>
        {#if emptyWeek}
          <div class='week-empty text-muted'>Nothing airing this week.</div>
        {/if}
      </div>
      {#if Object.keys($scheduleCredited).length}
        <!-- AnimeSchedule.net's API terms ask for a visible credit where its data shows (some Delayed chips above). -->
        <div class='text-muted font-size-12 pt-10'>
          Some delays from <button type='button' class='btn btn-link p-0 font-size-12 align-baseline' on:click={() => COMMON.openURI('https://animeschedule.net')}>AnimeSchedule.net</button>
        </div>
      {/if}
    {/if}
  </div>
</div>

<style>
  .toolbar {
    gap: 1.6rem;
  }
  .min-h-0 {
    min-height: 0;
  }
  /* The Library's status tabs (torrent modal .section-tab): a narrow window scrolls them rather than adding a row. */
  .mode-tabs {
    gap: 0.4rem;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .mode-tabs::-webkit-scrollbar {
    display: none;
  }
  .mode-tab {
    display: inline-flex;
    align-items: center;
    width: auto;
    flex-shrink: 0;
    padding: 0 1.4rem;
  }
  /* A plain lighter fill, no underline (owner 2026-11-02: plain highlights only). */
  .mode-tab.active {
    background: var(--gray-color-light);
    color: #fff;
  }
  .week-nav {
    gap: 0.4rem;
  }
  .icon-control {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: auto;
    aspect-ratio: 1;
    padding: 0;
  }
  .today-btn {
    width: auto;
    padding: 0 1.4rem;
  }
  /* Already on this week: the button stays, quieter. */
  .today-btn.current {
    opacity: 0.55;
  }
  .week-label {
    min-width: 12rem;
    padding: 0 0.6rem;
    text-align: center;
    font-size: 1.4rem;
    font-variant-numeric: tabular-nums;
    color: rgba(255, 255, 255, 0.85);
  }
  .week-frame {
    position: relative;
    overflow: auto;
    border: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    border-radius: 0.4rem;
    transition: opacity 0.15s ease;
  }
  /* Switching weeks or lists keeps the old week on screen, dimmed, until the new one arrives. */
  .week-frame.loading {
    opacity: 0.5;
  }
  .week-grid {
    display: grid;
    grid-template-columns: repeat(7, minmax(19rem, 1fr));
    min-height: 100%;
  }
  /* A phone shows one day at a time, with the edge of the next one in view; a swipe moves a whole day. */
  @media (max-width: 575px) {
    /* The week's arrows, Today and Refresh go under the title when they do not fit beside it (a 360-pixel phone cut Refresh). */
    .toolbar {
      flex-wrap: wrap;
      row-gap: 0.8rem;
    }
    .week-nav {
      margin-left: auto;
    }
  }
  /* A phone (touch only: a narrow PC window keeps its columns) shows one day at a time with the edge of the next one in view. */
  @media (max-width: 575px) and (pointer: coarse) {
    /* The week's controls and the days start in line with the title: they sat a second gutter further in, and a day was
       254 of a 360-pixel phone's width (review of 4 Dec). */
    .week-nav {
      margin-left: 0;
    }
    .content {
      margin-left: 0;
      margin-right: 0;
    }
    .week-grid {
      grid-template-columns: repeat(7, 88%);
    }
    .week-frame {
      scroll-snap-type: x mandatory;
    }
    .week-grid > :global(*) {
      scroll-snap-align: start;
    }
  }
  /* A tablet or a phone held sideways: wider days than a desktop window that size (at a touch screen's text size they were 163
     pixels, titles four lines deep); the week scrolls sideways. */
  @media (pointer: coarse) and (min-width: 576px) {
    .week-grid {
      grid-template-columns: repeat(7, minmax(25rem, 1fr));
    }
  }
  /* At 0.64vw (156rem wide), all 7 days of the week fit side-by-side (~21rem per column) identically to PC,
     while respecting PC's 19rem column floor if text scale is increased. */
  :global(:root.tv) .week-grid {
    grid-template-columns: repeat(7, minmax(19rem, 1fr));
  }
  @media (hover: none) and (pointer: none) {
    .week-grid {
      grid-template-columns: repeat(7, minmax(19rem, 1fr));
    }
  }
  .week-empty {
    position: absolute;
    top: 8rem;
    left: 0;
    right: 0;
    text-align: center;
    font-size: 1.4rem;
    pointer-events: none;
  }

  /* A phone's Schedule: the title, then the week on one row, then the seven days as one borderless strip; the picked day a plain
     lighter fill (R6). One day's entries fill the rest and scroll with no scrollbar. */
  :global(:root.phone) .toolbar {
    flex-wrap: wrap;
    padding-top: max(10px, var(--safe-area-top, 0px)) !important;
    padding-left: 14px !important;
    padding-right: 14px !important;
    padding-bottom: 8px !important;
    gap: 8px !important;
  }
  :global(:root.phone) .toolbar h2 {
    font-size: 19px !important;
    font-weight: 700 !important;
    line-height: 26px;
  }
  :global(:root.phone) .mode-tab {
    height: 28px !important;
    min-height: 28px !important;
    padding: 0 10px !important;
    border-radius: 0.4rem !important;
    font-size: 12px !important;
  }
  :global(:root.phone) .mode-tab:not(.active) {
    background: var(--dark-color-light) !important;
  }
  :global(:root.phone) .week-nav {
    flex: 1 1 100%;
    margin-left: 0 !important;
    gap: 6px !important;
  }
  :global(:root.phone) .week-nav .control {
    height: 32px !important;
    min-height: 32px !important;
    border: 0 !important;
    border-radius: 0.4rem !important;
    background: var(--dark-color-light) !important;
    box-shadow: none !important;
    font-size: 12.5px !important;
    font-weight: 600;
    padding: 0 12px !important;
  }
  :global(:root.phone) .week-nav .icon-control {
    width: 32px !important;
    padding: 0 !important;
    flex-shrink: 0;
  }
  :global(:root.phone) .week-nav .icon-control :global(svg) {
    width: 16px !important;
    height: 16px !important;
  }
  :global(:root.phone) .week-label {
    flex: 1 1 auto;
    min-width: 0 !important;
    font-size: 13px !important;
    font-weight: 600;
    padding: 0 2px !important;
    color: hsla(0, 0%, 100%, 0.92);
  }
  :global(:root.phone) .content {
    margin: 0 !important;
    padding-left: 14px !important;
    padding-right: 14px !important;
    padding-bottom: 0 !important;
  }
  .phone-day-strip {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 2px;
    margin: 0 14px 10px;
    padding: 3px;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
    flex-shrink: 0;
  }
  .phone-day-pill {
    min-height: 44px;
    padding: 4px 0 3px;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: hsla(0, 0%, 100%, 0.56);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1px;
  }
  .phone-day-pill.is-today {
    color: #ffffff;
  }
  .phone-day-pill.active {
    background: var(--gray-color-light);
    color: #ffffff;
  }
  .phone-day-dow {
    font-size: 10.5px;
    font-weight: 600;
    line-height: 13px;
  }
  .phone-day-num {
    font-size: 14px;
    font-weight: 700;
    line-height: 17px;
    font-variant-numeric: tabular-nums;
  }
  .phone-day-dot {
    width: 4px;
    height: 4px;
    margin-top: 1px;
    border-radius: 50%;
    background: transparent;
  }
  .phone-day-dot.has-shows {
    background: hsla(0, 0%, 100%, 0.3);
  }
  .phone-day-pill.is-today .phone-day-dot.has-shows,
  .phone-day-pill.active .phone-day-dot.has-shows {
    background: rgba(255, 255, 255, 0.9);
  }
  .phone-day-timeline {
    position: relative;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
    scrollbar-width: none;
    border: 0;
    background: transparent;
    padding-bottom: 12px;
    transition: opacity 0.15s ease;
  }
  .phone-day-timeline::-webkit-scrollbar {
    display: none;
  }
  .phone-day-timeline.loading {
    opacity: 0.5;
  }
  .phone-day-timeline :global(.week-col) {
    border-right: 0 !important;
    min-width: 0 !important;
    width: 100% !important;
    background: transparent !important;
    box-shadow: none !important;
  }
  /* The picked day in the strip already says which day this is. */
  .phone-day-timeline :global(.col-head) {
    display: none !important;
  }
  .phone-day-timeline :global(.col-body) {
    padding: 0 !important;
    gap: 6px !important;
  }
  .phone-sched-skeletons {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .phone-sched-sk-row {
    height: 76px;
    padding: 8px;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .phone-sched-sk-thumb {
    width: 42px;
    height: 60px;
    border-radius: 0.4rem;
    background: var(--dark-color-very-light);
    flex-shrink: 0;
  }
  .phone-sched-sk-lines {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .phone-sched-sk-line {
    height: 12px;
    border-radius: 0.4rem;
    background: var(--dark-color-very-light);
  }
  .phone-sched-sk-line.lg { width: 72%; }
  .phone-sched-sk-line.sm { width: 42%; }
  :global(:root.tv) .mode-tabs {
    padding-top: 0.35rem;
    padding-bottom: 0.35rem;
  }
  :global(:root.tv) .mode-tab:focus,
  :global(:root.tv) .today-btn:focus {
    outline: none !important;
    opacity: 1 !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .icon-control {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, ease), background-color 120ms ease, color 120ms ease;
  }
  :global(:root.tv) .icon-control:focus {
    outline: none !important;
    border-radius: var(--base-border-radius, 0.4rem) !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-disc) !important;
    transform: scale(var(--tv-scale-icon, 1.12));
  }
  :global(:root.tv) .icon-control:focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
</style>
