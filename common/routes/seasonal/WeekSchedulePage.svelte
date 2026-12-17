<script>
  import { onMount, onDestroy, tick } from 'svelte'
  import { ChevronLeft, ChevronRight, RefreshCw, Plus, SlidersHorizontal } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import Spinner from '@/components/Spinner.svelte'
  import BottomSheet from '@/components/BottomSheet.svelte'
  import { status } from '@/modules/networking.js'
  import { modal } from '@/modules/navigation.js'
  import { humanDayRange, humanMonthDay, humanWeekday } from '@/modules/humanDate.js'
  import Helper from '@/modules/providers/helper.js'
  import WeekColumn from './components/WeekColumn.svelte'
  import WeekEntry from './components/WeekEntry.svelte'
  import CalendarEntry, { calendarDelayOf } from './components/CalendarEntry.svelte'
  import CalendarNoteFilters from './components/CalendarNoteFilters.svelte'
  import WeekEntrySk from '@/components/skeletons/WeekEntrySk.svelte'
  import {
    weekColumns,
    weekStart,
    weekStatus,
    weekListMode,
    selectedScheduleDay,
    refreshWeekSchedule,
    shiftWeek,
    goToThisWeek,
    scheduleView,
    setScheduleView,
    getAiringLoadedWeekMs,
    resetAiringLoadedWeek,
    restoreScheduleViewIfOverridden
  } from '@/modules/seasonal/scheduleStores.js'
  import { startOfLocalDay, startOfWeekMonday } from '@/modules/seasonal/weekSchedule.js'
  import { scheduleCredited, scheduleDelaysByMedia } from '@/modules/seasonal/delayNotice.js'
  import { animeSchedule } from '@/modules/anime/animeschedule.js'
  import { settings } from '@/modules/settings.js'
  import { watchPlans, watchCalendarVersion, calendarConflicts, openWatchPlanEditor } from '@/modules/seasonal/watchCalendarStore.js'
  import { activeOwner, cursorInfoFor, getZeroOffsetForMedia, rebindAllLocalPlans, resolveCalendarConflict, resolveCalendarMedia } from '@/modules/seasonal/watchCalendar.js'
  import { canRebindLocalPlan, localDateKey, projectCalendarWeek } from '@/modules/seasonal/watchCalendarCore.js'
  import { notesVersion, liveNoteOf, parseAnimeNote, noteHueFor, matchesNoteFilter } from '@/modules/animeNotes.js'
  import { COMMON } from '@/modules/bridge.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'

  /** The list filter as tabs, all three in view. */
  const LIST_MODES = [
    { id: 'show', label: 'My anime' },
    { id: 'hide', label: 'Not on my list' },
    { id: 'all', label: 'All' }
  ]
  /** What the week shows: what airs, or the viewer's own sessions. */
  const VIEWS = [
    { id: 'airing', label: 'Airing' },
    { id: 'calendar', label: 'My calendar' }
  ]

  const dubAiring = animeSchedule.dubAiring
  const subAiring = animeSchedule.subAiring

  let refreshing = false
  let nowMs = Date.now()
  let nowTimer
  /** @type {HTMLElement} */
  let frame
  let mounted = false
  /** The Airing list tabs were set for this visit (the page opened on Airing, or switched to it). */
  let airingModeInitialized = false

  onMount(() => {
    resetAiringLoadedWeek()
    airingModeInitialized = false
    mounted = true
    nowTimer = setInterval(() => { nowMs = Date.now() }, 30_000)
    nowTimer.unref?.()
  })
  onDestroy(() => {
    clearInterval(nowTimer)
    restoreScheduleViewIfOverridden()
  })

  // Airing loads only when it is shown: on opening the page on it, or on switching to it (and then only for a week it lacks).
  $: if (mounted && $scheduleView === 'airing') showAiring()
  function showAiring () {
    if (!airingModeInitialized) {
      airingModeInitialized = true
      weekListMode.value = Helper.hasList() ? 'show' : 'all'
    }
    if (getAiringLoadedWeekMs() !== weekStart.value?.getTime() && weekStatus.value !== 'loading') refreshWeekSchedule({ force: true })
  }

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

  /** @param {'airing' | 'calendar'} view */
  function selectView (view) {
    if (view === $scheduleView) return
    setScheduleView(view)
  }

  // ---- My calendar --------------------------------------------------------------------------------------------------------

  let activeNoteFilter = 'all'
  let filterSheetOpen = false
  let batchMigrateDismissed = false
  /** @param {any} plan @param {any} media */
  const noteKeyOf = (plan, media) => parseAnimeNote(liveNoteOf(media)).key

  $: currentOwner = ($watchCalendarVersion, $watchPlans, activeOwner())
  $: rebindableLocalPlans = (!airing && currentOwner && currentOwner !== 'local')
    ? $watchPlans.filter((p) => canRebindLocalPlan(p, $watchPlans, currentOwner))
    : []
  $: showBatchMigrate = !airing && !batchMigrateDismissed && rebindableLocalPlans.length > 0
  $: activeConflicts = !airing ? ($calendarConflicts || []) : []

  function migrateAllLocal () {
    const res = rebindAllLocalPlans()
    if (res?.ok) batchMigrateDismissed = true
  }

  function conflictTitle (conflict) {
    const sample = conflict?.local || conflict?.remote
    const media = sample ? resolveCalendarMedia(sample) : null
    const t = media?.title || sample?.meta?.title || {}
    return t.userPreferred || t.english || t.romaji || `Show #${conflict?.mediaId || ''}`
  }

  $: calendarProjection = $scheduleView === 'calendar'
    ? ($watchPlans, $watchCalendarVersion, $notesVersion, projectCalendarWeek({
        plans: $watchPlans,
        weekStart: $weekStart,
        nowMs,
        activeOwner: activeOwner(),
        mediaOf: (plan) => resolveCalendarMedia(plan),
        cursorOf: cursorInfoFor,
        zeroOffsetOf: getZeroOffsetForMedia,
        noteKeyOf
      }))
    : null

  $: todayKey = localDateKey(nowMs)
  $: calendarColumns = (calendarProjection?.columns || []).map((col) => ({
    date: col.date,
    dayKey: col.dateKey,
    label: humanWeekday(col.date),
    dateLabel: humanMonthDay(col.date),
    isToday: col.dateKey === todayKey,
    // The note filter picks from the whole week's cards (the notes' counts come from the same, unfiltered week).
    entries: col.entries.filter((e) => matchesNoteFilter(e, activeNoteFilter)).map((e) => ({ ...e, id: e.key }))
  }))
  $: hasActivePlans = !!calendarProjection?.hasActivePlans

  // The notes of the shows on the calendar now (a schedule that ended and has nothing this week is not counted).
  $: noteSummary = (() => {
    const out = { items: /** @type {any[]} */ ([]), noNote: 0 }
    if (!calendarProjection) return out
    /** @type {Map<string, { key: string, label: string, count: number, hue: any }>} */
    const byKey = new Map()
    for (const plan of $watchPlans) {
      const st = calendarProjection.planStates.get(plan.id)
      if (!st || !(st.active || st.entriesInRange > 0)) continue
      const parsed = parseAnimeNote(liveNoteOf(resolveCalendarMedia(plan)))
      if (!parsed.key) {
        out.noNote++
        continue
      }
      const item = byKey.get(parsed.key)
      if (item) item.count++
      else byKey.set(parsed.key, { key: parsed.key, label: parsed.label, count: 1, hue: noteHueFor(parsed.label) })
    }
    out.items = [...byKey.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    return out
  })()
  $: hasNotedShows = noteSummary.items.length > 0
  // A filter whose note is gone goes back to All.
  $: if (calendarProjection && activeNoteFilter !== 'all' && !(activeNoteFilter.startsWith('label:')
    ? noteSummary.items.some((i) => `label:${i.key}` === activeNoteFilter)
    : (activeNoteFilter === 'no_note' && hasNotedShows && noteSummary.noNote > 0))) activeNoteFilter = 'all'
  $: filterLabel = activeNoteFilter === 'no_note'
    ? 'No note'
    : activeNoteFilter.startsWith('label:') ? (noteSummary.items.find((i) => `label:${i.key}` === activeNoteFilter)?.label || '') : ''

  /** @param {string} filter */
  function chooseNoteFilter (filter) {
    activeNoteFilter = filter !== 'all' && activeNoteFilter === filter ? 'all' : filter
    filterSheetOpen = false
  }

  $: visibleSessions = calendarColumns.reduce((n, c) => n + c.entries.filter((e) => e.state !== 'superseded' && e.state !== 'completed').length, 0)
  $: airingShowsCredited = $scheduleView === 'airing' && displayColumns.some((c) => c.entries?.some((e) => !!$scheduleCredited[e.media?.id]))
  $: calendarShowsDelayed = $scheduleView === 'calendar' && ($scheduleDelaysByMedia, $dubAiring, $subAiring, calendarColumns.some((c) => c.entries.some((e) => calendarDelayOf(e, { dub: !!$settings.preferDubs })?.via === 'animeschedule')))
  $: showCredit = airingShowsCredited || calendarShowsDelayed

  function addToCalendar () {
    const day = $selectedScheduleDay != null ? localDateKey($selectedScheduleDay) : localDateKey(nowMs)
    openWatchPlanEditor({ mode: 'add', defaultDate: day })
  }

  // ---- Both views ---------------------------------------------------------------------------------------------------------

  $: displayColumns = $scheduleView === 'calendar' ? calendarColumns : $weekColumns
  $: entryComponent = $scheduleView === 'calendar' ? CalendarEntry : WeekEntry

  // A narrow window scrolls the week sideways: bring the selected day (or today) into view when the week changes.
  $: revealKey = `${$scheduleView}:${displayColumns[0]?.dayKey ?? ''}:${displayColumns.length}`
  $: if (frame && displayColumns.length) revealFocus(revealKey, $selectedScheduleDay)
  async function revealFocus (_key, _selected) {
    await tick()
    const target = frame?.querySelector('.week-col.selected') || frame?.querySelector('.week-col.today')
    if (target && frame && frame.scrollWidth > frame.clientWidth) {
      const targetRect = target.getBoundingClientRect()
      const frameRect = frame.getBoundingClientRect()
      const left = frame.scrollLeft + (targetRect.left - frameRect.left) - (frame.clientWidth - targetRect.width) / 2
      frame.scrollTo({ left: Math.max(0, left), behavior: 'auto' })
    }
  }

  function isColumnSelected (column, selectedMs) {
    if (selectedMs == null || !column?.date) return false
    return startOfLocalDay(column.date).getTime() === selectedMs
  }

  let phonePlaceNonce = 0

  function selectDay (column) {
    if (!column?.date) return
    const ms = startOfLocalDay(column.date).getTime()
    if ($phoneLayout) {
      selectedScheduleDay.value = ms
      if (column.isToday) phonePlaceNonce += 1
      return
    }
    selectedScheduleDay.value = $selectedScheduleDay === ms ? null : ms
  }

  function handleTodayClick () {
    goToThisWeek()
    if ($phoneLayout) {
      selectedScheduleDay.value = startOfLocalDay(Date.now()).getTime()
      phonePlaceNonce += 1
    }
  }

  $: phoneActiveColumn = (() => {
    if (!$phoneLayout || !displayColumns.length) return null
    return displayColumns.find(c => isColumnSelected(c, $selectedScheduleDay))
      || displayColumns.find(c => c.isToday)
      || displayColumns[0]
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
    ? (displayColumns.find(column => isColumnSelected(column, $selectedScheduleDay)) ?? displayColumns.find(column => column.isToday))?.dayKey ?? null
    : null

  $: airing = $scheduleView === 'airing'
  $: loading = airing && (refreshing || $weekStatus === 'loading')
  $: isThisWeek = $weekStart && startOfWeekMonday(nowMs).getTime() === $weekStart.getTime()
  $: emptyWeek = airing
    ? ($weekStatus === 'ready' && $weekColumns.every(column => !column.entries.length))
    : calendarColumns.every(column => !column.entries.length)
  /** "My calendar" with nothing on it at all: one way in, the centred button. */
  $: emptyCalendar = !airing && !hasActivePlans && emptyWeek
  $: filtered = !airing && activeNoteFilter !== 'all'

  $: weekLabel = (() => {
    const start = $weekStart
    if (!start) return ''
    const end = new Date(start)
    end.setDate(end.getDate() + 6)
    if ($phoneLayout) {
      const sameYear = start.getFullYear() === new Date(nowMs).getFullYear() && end.getFullYear() === start.getFullYear()
      if (sameYear) {
        const sameMonth = start.getMonth() === end.getMonth()
        const startText = start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
        const endText = sameMonth ? String(end.getDate()) : end.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
        return `${startText} – ${endText}`
      }
    }
    // "Nov 9 – Nov 15, 2026", in the viewer's own order (humanDate.js).
    return humanDayRange(start, end)
  })()
</script>

<div class='root week-schedule bg-dark d-flex flex-column h-full w-full overflow-hidden'>
  <!-- One toolbar row, as on the Library: title, the two views, the list tabs, then the week and its arrows. -->
  <div class='toolbar w-full status-transition px-20 pb-10 flex-shrink-0 d-flex align-items-center' class:pt-28px={!SUPPORTS.isAndroid && !$phoneLayout && !$status.match(/offline/i)} class:pt-15={!SUPPORTS.isAndroid && !$phoneLayout && $status.match(/offline/i)}>
    <h2 class='m-0 font-weight-semi-bold font-size-24 flex-shrink-0'>Schedule</h2>
    <div class='view-tabs d-flex flex-nowrap align-items-center flex-shrink-0' role='tablist' aria-label='Schedule view'>
      {#each VIEWS as view (view.id)}
        <button
          type='button'
          role='tab'
          class='form-control control pointer text-nowrap mode-tab tv-focus-flat'
          class:bg-dark-light={$scheduleView !== view.id}
          class:active={$scheduleView === view.id}
          aria-selected={$scheduleView === view.id}
          on:click={() => selectView(view.id)}
        >{view.label}</button>
      {/each}
    </div>
    {#if $phoneLayout && !airing && !emptyCalendar}
      <button
        type='button'
        class='form-control control pointer bg-dark-light phone-cal-add flex-shrink-0'
        aria-label='Add to calendar'
        title='Add to calendar'
        on:click={addToCalendar}
      >
        <Plus size='1.8rem' />
      </button>
    {/if}
    <div class='tabs-slot flex-1 mw-0' class:has-tabs={airing && Helper.hasList()}>
      {#if airing && Helper.hasList()}
        <div class='mode-tabs d-flex flex-nowrap align-items-center' role='tablist' aria-label='Which shows'>
          {#each LIST_MODES as mode (mode.id)}
            <button
              type='button'
              role='tab'
              class='form-control control pointer text-nowrap mode-tab tv-focus-flat'
              class:bg-dark-light={$weekListMode !== mode.id}
              class:active={$weekListMode === mode.id}
              aria-selected={$weekListMode === mode.id}
              on:click={() => selectMode(mode.id)}
            >{mode.label}</button>
          {/each}
        </div>
      {/if}
    </div>
    <div class='week-nav d-flex align-items-center flex-shrink-0'>
      <button type='button' class='form-control control pointer bg-dark-light icon-control tv-focus-pill' aria-label='Previous week' use:click={() => shiftWeek(-1)}>
        <ChevronLeft size='1.8rem' />
      </button>
      <span class='week-label text-nowrap'>{weekLabel}</span>
      <button type='button' class='form-control control pointer bg-dark-light icon-control tv-focus-pill' aria-label='Next week' use:click={() => shiftWeek(1)}>
        <ChevronRight size='1.8rem' />
      </button>
      <button type='button' class='form-control control pointer bg-dark-light text-nowrap today-btn tv-focus-flat' class:current={isThisWeek} use:click={handleTodayClick}>Today</button>
      {#if airing}
        <button type='button' class='form-control control pointer bg-dark-light icon-control tv-focus-pill' aria-label='Refresh' use:click={refresh} disabled={loading}>
          {#if loading}
            <Spinner size='1.6rem' />
          {:else}
            <RefreshCw size='1.6rem' />
          {/if}
        </button>
      {:else if $phoneLayout && !emptyCalendar && hasNotedShows}
        <button data-focus-tier='pill'
          type='button'
          class='form-control control pointer bg-dark-light icon-control phone-filter-btn'
          class:filter-on={filtered}
          aria-label={filtered ? `Filter: ${filterLabel}` : 'Filter by note'}
          title={filtered ? `Filter: ${filterLabel}` : 'Filter by note'}
          on:click={() => { filterSheetOpen = true }}
        >
          <SlidersHorizontal size='1.6rem' />
        </button>
      {:else if !$phoneLayout && !emptyCalendar}
        <button type='button' class='form-control control pointer bg-dark-light text-nowrap today-btn cal-add tv-focus-flat' on:click={addToCalendar}>
          <Plus size='1.6rem' /><span>Add</span>
        </button>
      {/if}
    </div>
  </div>

  {#if !airing && !$phoneLayout && hasNotedShows && !emptyCalendar}
    <div class='note-bar px-20 pb-10 flex-shrink-0'>
      <CalendarNoteFilters variant='bar' items={noteSummary.items} noNoteCount={noteSummary.noNote} activeFilter={activeNoteFilter} onSelect={chooseNoteFilter} />
    </div>
  {/if}

  {#if showBatchMigrate}
    <div class='cal-notice-bar px-20 pb-10 flex-shrink-0'>
      <div class='cal-notice d-flex align-items-center flex-wrap'>
        <span class='cal-notice-text'>
          {rebindableLocalPlans.length === 1 ? '1 signed-out schedule can move to your account.' : `${rebindableLocalPlans.length} signed-out schedules can move to your account.`}
        </span>
        <div class='cal-notice-actions d-flex align-items-center'>
          <button type='button' class='ui-btn ui-btn-primary ui-btn-sm' on:click={migrateAllLocal}>Move all to my account</button>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click={() => { batchMigrateDismissed = true }}>Not now</button>
        </div>
      </div>
    </div>
  {/if}

  {#if activeConflicts.length}
    <div class='cal-notice-bar px-20 pb-10 flex-shrink-0'>
      {#each activeConflicts as conflict (conflict.planId)}
        <div class='cal-notice d-flex align-items-center flex-wrap'>
          <span class='cal-notice-text'>
            Schedule conflict for {conflictTitle(conflict)}: {conflict.kind === 'delete' ? 'edited on one device and removed on another.' : 'edited differently on two devices.'}
          </span>
          <div class='cal-notice-actions d-flex align-items-center'>
            <button type='button' class='ui-btn ui-btn-primary ui-btn-sm' on:click={() => resolveCalendarConflict(conflict.planId, 'keep-mine')}>Keep mine</button>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click={() => resolveCalendarConflict(conflict.planId, 'keep-theirs')}>Keep theirs</button>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click={() => resolveCalendarConflict(conflict.planId, 'dismiss')}>Dismiss</button>
          </div>
        </div>
      {/each}
    </div>
  {/if}

  {#if $phoneLayout && !emptyCalendar}
    {#if displayColumns.length}
      <div class='phone-day-strip' role='tablist' aria-label='Day of week'>
        {#each displayColumns as column (column.dayKey)}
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
    {:else if airing && $weekStatus === 'loading'}
      <div class='phone-day-strip' aria-hidden='true'>
        {#each [0, 1, 2, 3, 4, 5, 6] as idx (idx)}
          <div class='phone-day-pill sk-day-pill'>
            <span class='skeloader bg-ske rounded sk-day-dow'></span>
            <span class='skeloader bg-ske rounded sk-day-num'></span>
            <span class='phone-day-dot'></span>
          </div>
        {/each}
      </div>
    {/if}
  {/if}

  <div class='content flex-1 overflow-hidden px-20 pb-20 d-flex flex-column min-h-0'>
    {#if emptyCalendar}
      <div class='cal-empty d-flex flex-column align-items-center text-center'>
        <div class='cal-empty-title'>Nothing on your calendar yet</div>
        <button type='button' class='ui-btn ui-btn-primary font-weight-bold cal-empty-btn' data-dpad-entry on:click={addToCalendar}>Add to calendar</button>
      </div>
    {:else if airing && $weekStatus === 'loading' && !$weekColumns.length}
      {#if $phoneLayout}
        <div class='phone-sched-skeletons' aria-busy='true' aria-label='Loading the week'>
          {#each [0, 1, 2, 3, 4] as idx (idx)}
            <WeekEntrySk index={idx} />
          {/each}
        </div>
      {:else}
        <div class='week-frame flex-1 min-h-0' aria-busy='true' aria-label='Loading the week'>
          <div class='week-grid'>
            {#each [3, 4, 3, 5, 4, 4, 3] as count, dayIdx (dayIdx)}
              <div class='sk-week-col d-flex flex-column' aria-hidden='true'>
                <div class='sk-col-head'>
                  <span class='skeloader bg-ske rounded sk-col-label'></span>
                  <span class='skeloader bg-ske rounded sk-col-date'></span>
                </div>
                <div class='sk-col-body flex-grow-1'>
                  {#each Array.from({ length: count }) as _, rowIdx (rowIdx)}
                    <WeekEntrySk index={dayIdx + rowIdx} />
                  {/each}
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}
    {:else if airing && $weekStatus === 'error'}
      <div class='py-20 text-center px-10'>
        <div class='font-weight-semi-bold font-size-18 text-danger mb-5'>Couldn’t load the schedule</div>
        <div class='text-muted font-size-14 mb-15'>Your connection, AniList or MyAnimeList may be having trouble. Try again in a moment.</div>
        <button type='button' class='ui-btn ui-btn-primary font-weight-bold cal-empty-btn' use:click={refresh} disabled={loading}>Try again</button>
      </div>
    {:else if airing && $weekListMode === 'show' && !Helper.hasList()}
      <div class='text-muted py-20 text-center'>
        <div class='mb-15'>Add shows to your list or sign in to see your schedule here.</div>
        <button type='button' class='ui-btn ui-btn-primary font-weight-bold cal-empty-btn' use:click={() => modal.open(modal.PROFILE)}>Sign in</button>
      </div>
    {:else if $phoneLayout && phoneActiveColumn}
      <div class='phone-day-timeline flex-1 min-h-0' class:loading>
        <WeekColumn column={phoneActiveColumn} {nowMs} selected={true} onSelect={selectDay} entry={false} placeNonce={phonePlaceNonce} {entryComponent} />
        {#if !phoneActiveColumn.entries?.length}
          <div class='week-empty text-muted'>
            <div>{airing ? 'Nothing airing on this day.' : 'Nothing scheduled on this day.'}</div>
            {#if filtered}
              <button type='button' class='ui-btn ui-btn-ghost ui-btn-sm show-all' on:click={() => chooseNoteFilter('all')}>Show all</button>
            {/if}
          </div>
        {/if}
      </div>
      {#if showCredit}
        <div class='text-muted font-size-12 pt-10'>
          Some delays from <button type='button' class='ui-btn ui-btn-ghost ui-btn-sm text-muted p-0 font-size-12 align-baseline' style='--ui-btn-height: auto; --ui-btn-px: 0.3rem;' on:click={() => COMMON.openURI('https://animeschedule.net')}>AnimeSchedule.net</button>
        </div>
      {/if}
    {:else}
      <!-- The Library's framed table: one border, a sticky shaded head, the days as columns down to the bottom. -->
      <div class='week-frame flex-1 min-h-0' class:loading bind:this={frame}>
        <div class='week-grid'>
          {#each displayColumns as column (column.dayKey)}
            <WeekColumn {column} {nowMs} selected={isColumnSelected(column, $selectedScheduleDay)} onSelect={selectDay} entry={entryDayKey != null && column.dayKey === entryDayKey} {entryComponent} />
          {/each}
        </div>
        {#if emptyWeek}
          <div class='week-empty text-muted'>
            {#if airing}
              Nothing airing this week.
            {:else if filtered}
              <div>No sessions this week · {filterLabel}</div>
              <button type='button' class='ui-btn ui-btn-ghost ui-btn-sm show-all' on:click={() => chooseNoteFilter('all')}>Show all</button>
            {:else}
              Nothing scheduled this week.
            {/if}
          </div>
        {/if}
      </div>
      {#if showCredit}
        <!-- AnimeSchedule.net's API terms ask for a visible credit where its data shows (some Delayed chips above). -->
        <div class='text-muted font-size-12 pt-10'>
          {#if SUPPORTS.isTV}
            Some delays from <span>AnimeSchedule.net</span>
          {:else}
            Some delays from <button type='button' class='ui-btn ui-btn-ghost ui-btn-sm text-muted p-0 font-size-12 align-baseline' style='--ui-btn-height: auto; --ui-btn-px: 0.3rem;' on:click={() => COMMON.openURI('https://animeschedule.net')}>AnimeSchedule.net</button>
          {/if}
        </div>
      {/if}
    {/if}
  </div>
</div>

{#if $phoneLayout}
  <BottomSheet open={filterSheetOpen} title='Filter by note' onClose={() => { filterSheetOpen = false }}>
    <CalendarNoteFilters variant='sheet' items={noteSummary.items} noNoteCount={noteSummary.noNote} activeFilter={activeNoteFilter} onSelect={chooseNoteFilter} />
  </BottomSheet>
{/if}

<style>
  .toolbar {
    gap: 1.6rem;
  }
  .cal-notice-bar {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  .cal-notice {
    justify-content: space-between;
    gap: 0.8rem 1.2rem;
    padding: 0.8rem 1.2rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
  }
  .cal-notice-text {
    font-size: 1.3rem;
    color: var(--ink-control);
  }
  .cal-notice-actions {
    gap: 0.6rem;
    flex-wrap: wrap;
  }
  :global(:root.phone) .cal-notice-bar {
    padding-left: var(--phone-gutter, 14px) !important;
    padding-right: var(--phone-gutter, 14px) !important;
  }
  :global(:root.phone) .cal-notice {
    padding: 8px 10px;
  }
  :global(:root.phone) .cal-notice-text {
    font-size: 12.5px;
  }
  .min-h-0 {
    min-height: 0;
  }
  @supports (overflow: clip) {
    .week-schedule,
    .content {
      overflow: clip !important;
    }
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
    color: hsl(var(--white-color-hsl));
  }
  .week-nav {
    gap: 0.4rem;
  }
  .icon-control {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: auto;
    min-width: var(--input-height, 3.2rem);
    aspect-ratio: 1;
    padding: 0;
  }
  @supports not (aspect-ratio: 1) {
    .icon-control {
      width: var(--button-height, 3.2rem);
    }
    :global(:root.phone) .icon-control {
      width: var(--phone-touch-min, 36px);
      min-width: var(--phone-touch-min, 36px);
    }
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
    color: hsla(var(--white-color-hsl), 0.85);
  }
  .week-frame {
    position: relative;
    overflow: auto;
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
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
      flex-wrap: wrap;
      flex-shrink: 1;
      max-width: 100%;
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
    padding-top: max(10px, var(--safe-area-top, 0px), var(--phone-top-clearance, 0px)) !important;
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
    height: 36px !important;
    min-height: 36px !important;
    padding: 0 11px !important;
    border-radius: 0.4rem !important;
    font-size: 12.5px !important;
  }
  :global(:root.phone:not(.gamepad-nav)) .mode-tab:not(.active),
  :global(:root.phone.gamepad-nav) .mode-tab:not(.active):not(:focus) {
    background: var(--dark-color-light) !important;
  }
  :global(:root.phone) .week-nav {
    flex: 1 1 100%;
    flex-wrap: nowrap;
    max-width: 100%;
    margin-left: 0 !important;
    gap: 5px !important;
  }
  :global(:root.phone) .week-nav .control {
    height: 36px !important;
    min-height: 36px !important;
    border-radius: 0.4rem !important;
    font-size: 12.5px !important;
    font-weight: 600;
    padding: 0 10px !important;
    flex-shrink: 0;
  }
  :global(:root.phone:not(.gamepad-nav)) .week-nav .control,
  :global(:root.phone.gamepad-nav) .week-nav .control:not(:focus) {
    border: 0 !important;
    background: var(--dark-color-light) !important;
    box-shadow: none !important;
  }
  :global(:root.phone) .week-nav .icon-control {
    width: 36px !important;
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
    overflow: hidden;
    text-overflow: ellipsis;
    color: hsla(var(--white-color-hsl), 0.92);
  }
  @media (max-width: 360px) {
    :global(:root.phone) .week-nav .control {
      padding: 0 8px !important;
      font-size: 12px !important;
    }
    :global(:root.phone) .week-label {
      font-size: 12px !important;
    }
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
    color: hsla(var(--white-color-hsl), 0.56);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1px;
  }
  .phone-day-pill.is-today {
    color: hsl(var(--white-color-hsl));
  }
  .phone-day-pill.active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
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
    background: hsla(var(--white-color-hsl), 0.3);
  }
  .phone-day-pill.is-today .phone-day-dot.has-shows,
  .phone-day-pill.active .phone-day-dot.has-shows {
    background: hsla(var(--white-color-hsl), 0.9);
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
  .sk-day-pill {
    pointer-events: none;
  }
  .sk-day-dow {
    width: 22px;
    height: 10px;
    margin: 1.5px 0;
  }
  .sk-day-num {
    width: 18px;
    height: 13px;
    margin: 2px 0;
  }
  .sk-week-col {
    min-width: 0;
    border-right: 0.1rem solid hsla(var(--white-color-hsl), 0.05);
  }
  .sk-week-col:last-child {
    border-right: none;
  }
  .sk-col-head {
    position: sticky;
    top: 0;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 0.7rem;
    padding: 1rem 1.2rem;
    min-height: 4.1rem;
    background: var(--dark-color-light);
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
  }
  .sk-col-label {
    width: 5.2rem;
    height: 1.5rem;
  }
  .sk-col-date {
    width: 4.4rem;
    height: 1.25rem;
  }
  .sk-col-body {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.6rem;
    min-width: 0;
    container-type: inline-size;
    container-name: daycol;
  }
  :global(:root.tv) .mode-tabs {
    padding-top: 0.35rem;
    padding-bottom: 0.35rem;
  }
  :global(:root.tv) .today-btn:focus,
  :global(:root.gamepad-nav) .today-btn:focus {
    opacity: 1 !important;
  }
  :global(:root.tv) .icon-control {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, ease), background-color 120ms ease, color 120ms ease;
  }
  :global(:root.tv) .icon-control:focus,
  :global(:root.gamepad-nav) .icon-control:focus {
    border-radius: var(--base-border-radius, 0.4rem) !important;
    box-shadow: var(--tv-shadow-disc) !important;
    transform: scale(var(--tv-scale-icon, 1.12));
  }

  /* The two views: always in view, before the list tabs. */
  .view-tabs {
    gap: 0.4rem;
  }
  .tabs-slot.has-tabs {
    padding-left: 1.2rem;
    border-left: 0.1rem solid hsla(var(--white-color-hsl), 0.1);
  }
  .cal-copy,
  .cal-add {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
  }
  .cal-copy:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .note-bar {
    min-width: 0;
  }
  /* An empty "My calendar": one line and its one button, centred, nothing else. */
  .cal-empty {
    gap: 1.6rem;
    padding: 8rem 1rem 2rem;
  }
  .cal-empty-title {
    font-size: 1.6rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.8);
  }
  .cal-empty-btn {
    min-height: 3.8rem;
    padding: 0 2rem;
  }
  .show-all {
    pointer-events: auto;
    margin-top: 0.4rem;
    padding: 0.45rem 1.1rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    color: hsla(var(--white-color-hsl), 0.85);
    font-size: 1.4rem;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  /* A narrow PC window: the week's controls go under the title row rather than squeezing the tabs. */
  @media (max-width: 899px) {
    :global(:root:not(.phone)) .toolbar {
      flex-wrap: wrap;
      row-gap: 0.8rem;
    }
    :global(:root:not(.phone)) .week-nav {
      margin-left: auto;
    }
    /* The list tabs keep room to be read: the week goes to the next row before they shrink away. */
    :global(:root:not(.phone):not(.tv)) .tabs-slot.has-tabs {
      flex: 1 1 26rem;
    }
  }
  /* A TV at 960 x 540: everything stays on one row; the list tabs scroll inside their slot if they must. */
  :global(:root.tv) .toolbar {
    gap: 1rem;
    flex-wrap: nowrap;
  }
  :global(:root.tv) .tabs-slot.has-tabs {
    padding-left: 0.8rem;
  }
  :global(:root.tv) .view-tabs {
    padding-top: 0.35rem;
    padding-bottom: 0.35rem;
  }
  /* A phone: row one the title, view tabs, and Add button; row two optional list tabs; row three the week. */
  :global(:root.phone) .view-tabs {
    margin-left: auto;
  }
  :global(:root.phone) .phone-cal-add {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 36px !important;
    min-width: 36px !important;
    height: 36px !important;
    min-height: 36px !important;
    padding: 0 !important;
    border-radius: 0.4rem !important;
  }
  :global(:root.phone:not(.gamepad-nav)) .phone-cal-add:not(:active),
  :global(:root.phone.gamepad-nav) .phone-cal-add:not(:focus):not(:active) {
    border: 0 !important;
    background: var(--dark-color-light) !important;
    color: hsl(var(--white-color-hsl)) !important;
    box-shadow: none !important;
  }
  :global(:root.phone) .phone-cal-add:active {
    background: var(--gray-color-light) !important;
  }
  :global(:root.phone:not(.gamepad-nav)) .phone-filter-btn.filter-on,
  :global(:root.phone.gamepad-nav) .phone-filter-btn.filter-on:not(:focus) {
    background: var(--gray-color-light) !important;
    color: hsl(var(--white-color-hsl)) !important;
  }
  :global(:root.phone) .tabs-slot {
    order: 2;
    flex: 1 1 100%;
  }
  :global(:root.phone) .tabs-slot:not(.has-tabs) {
    display: none;
  }
  :global(:root.phone) .tabs-slot.has-tabs {
    padding-left: 0;
    border-left: 0;
  }
  :global(:root.phone) .week-nav {
    order: 3;
  }
  /* Tabs keep a finger-sized area (44 pixels) without growing their row. */
  :global(:root.phone) .mode-tab {
    position: relative;
  }
  :global(:root.phone) .mode-tab::after {
    content: '';
    position: absolute;
    top: -8px;
    right: 0;
    bottom: -8px;
    left: 0;
  }
  :global(:root.phone) .view-tabs .mode-tab {
    height: 36px !important;
    min-height: 36px !important;
  }
  :global(:root.phone) .cal-empty {
    padding-top: 5rem;
  }
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone:not(.tv)) .toolbar {
      padding-top: max(6px, var(--safe-area-top, 0px)) !important;
      padding-right: max(14px, var(--safe-area-right, 0px)) !important;
      padding-bottom: 6px !important;
      gap: 6px !important;
    }
    :global(:root.phone:not(.tv)) .tabs-slot,
    :global(:root.phone:not(.tv)) .week-nav {
      flex: 0 1 auto;
    }
    :global(:root.phone:not(.tv)) .week-nav {
      margin-left: auto !important;
    }
    :global(:root.phone:not(.tv)) .phone-day-strip {
      margin: 0 max(14px, var(--safe-area-right, 0px)) 6px 14px;
    }
    :global(:root.phone:not(.tv)) .phone-day-pill {
      min-height: 36px;
      flex-direction: row;
      gap: 4px;
      padding: 4px 2px;
    }
  }
</style>
