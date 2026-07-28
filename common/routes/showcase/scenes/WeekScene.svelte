<script>
  import WeekColumn from '@/routes/seasonal/components/WeekColumn.svelte'
  import SceneShell from '../SceneShell.svelte'
  import { createWeekColumns } from '../fixtures.js'

  /** @type {string} */
  export let state = 'populated'

  const STATES = [
    { id: 'populated', label: 'Full week' },
    { id: 'sparse', label: 'Sparse' },
    { id: 'empty', label: 'Empty' }
  ]

  $: columns = createWeekColumns(state === 'empty' ? 'empty' : state)
  $: nowMs = Date.now()
</script>

<SceneShell
  title='Week schedule'
  hint='Same WeekColumn / WeekEntry layout as the schedule page. Click an entry to play / open search.'
  states={STATES}
  {state}
  onState={(id) => { state = id }}
>
  <div class='week h-full w-full overflow-auto px-10 py-10'>
    <div class='week-row d-flex'>
      {#each columns as column (column.dayKey + column.dateLabel)}
        <WeekColumn {column} {nowMs} />
      {/each}
    </div>
  </div>
</SceneShell>

<style>
  .week-row {
    min-width: 90rem;
    min-height: 100%;
  }
</style>
