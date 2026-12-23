<script>
  import { onDestroy } from 'svelte'
  import WeekColumn from '@/routes/seasonal/components/WeekColumn.svelte'
  import WeekEntry from '@/routes/seasonal/components/WeekEntry.svelte'
  import CalendarEntry from '@/routes/seasonal/components/CalendarEntry.svelte'
  import CalendarNoteFilters from '@/routes/seasonal/components/CalendarNoteFilters.svelte'
  import { scheduleDelaysByMedia } from '@/modules/seasonal/delayNotice.js'
  import { noteHueFor } from '@/modules/animeNotes.js'
  import { matchesNoteFilter } from '@/modules/animeNotesCore.js'
  import SceneShell from '../SceneShell.svelte'
  import { createWeekColumns, createCalendarColumns, demoScheduleDelays } from '../fixtures.js'

  /** @type {string} */
  export let state = 'populated'

  const STATES = [
    { id: 'populated', label: 'Full week' },
    { id: 'sparse', label: 'Sparse' },
    { id: 'empty', label: 'Empty' },
    { id: 'calendar', label: 'My calendar' },
    { id: 'calendar-empty', label: 'My calendar, empty' }
  ]

  $: calendar = state === 'calendar' || state === 'calendar-empty'
  $: rawColumns = calendar ? createCalendarColumns(state) : createWeekColumns(state === 'empty' ? 'empty' : state)
  $: columns = state === 'calendar'
    ? rawColumns.map((col) => ({ ...col, entries: col.entries.filter((e) => matchesNoteFilter(e, noteFilter)) }))
    : rawColumns
  $: nowMs = Date.now()

  // The Delayed card reads AnimeSchedule.net's list, as on the Schedule page: the kit adds its one demo show while it is shown.
  const seeded = demoScheduleDelays()
  $: if (calendar) scheduleDelaysByMedia.value = { ...scheduleDelaysByMedia.value, ...seeded }
  onDestroy(() => {
    const rest = { ...scheduleDelaysByMedia.value }
    for (const id of Object.keys(seeded)) delete rest[id]
    scheduleDelaysByMedia.value = rest
  })

  const NOTE_ITEMS = [{ key: 'with sarah', label: 'With Sarah', count: 1, hue: noteHueFor('With Sarah') }]
  let noteFilter = 'all'
</script>

<SceneShell
  title='Week schedule'
  hint='Same WeekColumn layout as the schedule page: airing slots (WeekEntry) or My calendar sessions (CalendarEntry).'
  states={STATES}
  {state}
  onState={(id) => { state = id }}
>
  <div class='week h-full w-full overflow-auto px-10 py-10 d-flex flex-column'>
    {#if state === 'calendar'}
      <div class='pb-10'>
        <CalendarNoteFilters variant='bar' items={NOTE_ITEMS} noNoteCount={4} activeFilter={noteFilter} onSelect={(f) => { noteFilter = f }} />
      </div>
    {/if}
    {#if state === 'calendar-empty'}
      <div class='cal-empty d-flex flex-column align-items-center text-center'>
        <div class='cal-empty-title'>Nothing on your calendar yet</div>
        <button type='button' class='ui-btn ui-btn-primary' style='--ui-btn-font-weight: 700;'>Add to calendar</button>
      </div>
    {:else}
      <div class='week-row d-flex'>
        {#each columns as column (column.dayKey + column.dateLabel)}
          <WeekColumn {column} {nowMs} entryComponent={calendar ? CalendarEntry : WeekEntry} />
        {/each}
      </div>
    {/if}
  </div>
</SceneShell>

<style>
  /* The schedule page's framed grid (WeekSchedulePage .week-grid). */
  .week-row {
    display: grid !important;
    grid-template-columns: repeat(7, minmax(19rem, 1fr));
    min-height: 100%;
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    border-radius: 0.4rem;
  }
  .cal-empty {
    gap: 1.6rem;
    padding: 8rem 1rem 2rem;
  }
  .cal-empty-title {
    font-size: 1.6rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.8);
  }
</style>
