<script>
  import { onMount, onDestroy } from 'svelte'
  import { ChevronLeft, ChevronRight, RefreshCw, Eye, EyeOff, Hourglass } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import Helper from '@/modules/providers/helper.js'
  import WeekColumn from './components/WeekColumn.svelte'
  import {
    weekColumns,
    weekStart,
    weekStatus,
    weekError,
    weekListMode,
    refreshWeekSchedule,
    cycleWeekListMode,
    shiftWeek,
    goToThisWeek
  } from '@/modules/seasonal/scheduleStores.js'

  let refreshing = false
  let nowMs = Date.now()
  let nowTimer

  onMount(() => {
    weekListMode.value = Helper.isAuthorized() ? 'show' : 'all'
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

  $: modeLabel = $weekListMode === 'show' ? 'My anime' : $weekListMode === 'hide' ? 'Hide my anime' : 'Show all'
  $: ModeIcon = $weekListMode === 'show' ? Hourglass : $weekListMode === 'hide' ? EyeOff : Eye

  $: weekLabel = (() => {
    const start = $weekStart
    if (!start) return ''
    const end = new Date(start)
    end.setDate(end.getDate() + 6)
    const a = start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    const b = end.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    return `${a} – ${b}`
  })()
</script>

<div class="h-full w-full overflow-y-scroll root overflow-x-hidden week-schedule">
  <div class="d-flex align-items-center justify-content-between px-20 pt-20 pb-10 flex-wrap">
    <div class="d-flex align-items-center">
      <h2 class="m-0 font-weight-semi-bold font-size-24 mr-15">Schedule</h2>
      <span class="text-muted font-size-14">{weekLabel}</span>
    </div>
    <div class="d-flex align-items-center">
      {#if Helper.isAuthorized()}
        <button
          type="button"
          class="btn btn-sm mr-10 d-flex align-items-center"
          class:btn-primary={$weekListMode === 'show'}
          class:text-primary={$weekListMode === 'hide'}
          class:btn-link={$weekListMode !== 'show'}
          class:text-muted={$weekListMode === 'all'}
          use:click={cycleWeekListMode}
          title="Cycle: Show all → Hide my anime → Show my anime"
        >
          <svelte:component this={ModeIcon} size="1.5rem" class="mr-5" />
          {modeLabel}
        </button>
      {/if}
      <button type="button" class="btn btn-square btn-link text-muted p-5" use:click={() => shiftWeek(-1)} title="Previous week">
        <ChevronLeft size="2rem" />
      </button>
      <button type="button" class="btn btn-sm btn-link text-muted px-5" use:click={goToThisWeek}>Today</button>
      <button type="button" class="btn btn-square btn-link text-muted p-5" use:click={() => shiftWeek(1)} title="Next week">
        <ChevronRight size="2rem" />
      </button>
      <button
        type="button"
        class="btn btn-square btn-link text-muted p-5 ml-5"
        use:click={refresh}
        disabled={refreshing || $weekStatus === 'loading'}
        title="Refresh"
      >
        <RefreshCw size="1.8rem" class={refreshing || $weekStatus === 'loading' ? 'spin' : ''} />
      </button>
    </div>
  </div>

  <div class="px-15 pb-100">
    {#if $weekStatus === 'loading' && !$weekColumns.length}
      <div class="text-muted py-40 text-center">Loading week schedule…</div>
    {:else if $weekStatus === 'error'}
      <div class="list-error py-40 text-center px-10">
        <div class="font-weight-semi-bold font-size-18 text-danger mb-5">Couldn’t load schedule</div>
        <div class="text-muted font-size-14 mb-15">
          {$weekError || 'The request failed or your anime list could not be loaded.'}
        </div>
        <button
          type="button"
          class="btn btn-primary"
          use:click={refresh}
          disabled={refreshing || $weekStatus === 'loading'}
        >
          Try again
        </button>
      </div>
    {:else if $weekListMode === 'show' && !Helper.isAuthorized()}
      <div class="text-muted py-40 text-center">Sign in to see your list schedule, or switch to Show all.</div>
    {:else}
      <div class="week-grid d-flex flex-row">
        {#each $weekColumns as column (column.dayKey)}
          <WeekColumn {column} {nowMs} />
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .pb-100 {
    padding-bottom: 10rem;
  }
  .mr-15 {
    margin-right: 1.5rem;
  }
  .mr-10 {
    margin-right: 1rem;
  }
  .mr-5 {
    margin-right: 0.5rem;
  }
  .ml-5 {
    margin-left: 0.5rem;
  }
  .week-grid {
    min-height: 40rem;
    align-items: stretch;
    gap: 0.25rem;
  }
  @media (max-width: 1280px) {
    .week-grid {
      overflow-x: auto;
      padding-bottom: 0.5rem;
    }
    .week-grid :global(.week-col) {
      flex: 0 0 18.5rem;
    }
  }
  :global(.spin) {
    animation: week-spin 1s linear infinite;
  }
  @keyframes week-spin {
    to { transform: rotate(360deg); }
  }
</style>
