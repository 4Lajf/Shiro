<script>
  import WeekEntry from './WeekEntry.svelte'

  /** @type {import('@/modules/seasonal/types.js').WeekColumn} */
  export let column
  export let nowMs = Date.now()

  $: showNow = column.isToday
  /** Split entries into before/after now for placing the marker */
  $: before = showNow ? column.entries.filter((e) => e.airsAtMs <= nowMs) : column.entries
  $: after = showNow ? column.entries.filter((e) => e.airsAtMs > nowMs) : []
</script>

<div class="week-col d-flex flex-column" class:is-today={column.isToday}>
  <header class="col-head text-center pb-10 mb-5">
    <div class="label font-weight-bold" class:text-primary={column.isToday}>{column.label}</div>
    <div class="date text-muted font-size-12">{column.dateLabel}</div>
  </header>

  <div class="col-body flex-grow-1 position-relative">
    {#if column.entries.length === 0}
      <div class="empty text-muted font-size-12 text-center py-20">Nothing scheduled</div>
    {:else}
      {#each before as entry (entry.id)}
        <WeekEntry {entry} />
      {/each}
      {#if showNow}
        <div class="now-marker d-flex align-items-center my-5" aria-hidden="true">
          <span class="now-dot"></span>
          <span class="now-line flex-grow-1"></span>
          <span class="now-label font-size-10 text-danger font-weight-bold ml-5">NOW</span>
        </div>
      {/if}
      {#each after as entry (entry.id)}
        <WeekEntry {entry} />
      {/each}
    {/if}
  </div>
</div>

<style>
  .week-col {
    min-width: 0;
    flex: 1 1 0;
    border-right: 1px solid rgba(255, 255, 255, 0.1);
    padding: 0.35rem 0.75rem 0.75rem;
    overflow: hidden;
  }
  .week-col:last-child {
    border-right: none;
  }
  .week-col.is-today {
    background: rgba(229, 32, 76, 0.09);
    border-radius: 0.65rem;
    box-shadow: inset 0 0 0 1px rgba(229, 32, 76, 0.18);
  }
  .label {
    font-size: 1.55rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .date {
    font-size: 1.25rem !important;
    margin-top: 0.15rem;
  }
  .col-head {
    border-bottom: 1px solid rgba(255, 255, 255, 0.1);
    margin-bottom: 0.9rem !important;
    padding-bottom: 0.75rem !important;
  }
  .col-body {
    padding-top: 0.2rem;
    min-width: 0;
    overflow: hidden;
  }
  .empty {
    font-size: 1.25rem !important;
    opacity: 0.7;
  }
  .now-marker {
    pointer-events: none;
  }
  .now-dot {
    width: 0.55rem;
    height: 0.55rem;
    border-radius: 50%;
    background: var(--danger-color, #e5204c);
    flex-shrink: 0;
  }
  .now-line {
    height: 1px;
    background: var(--danger-color, #e5204c);
    margin-left: 0.35rem;
    opacity: 0.85;
  }
  .ml-5 {
    margin-left: 0.5rem;
  }
  .my-5 {
    margin-top: 0.5rem;
    margin-bottom: 0.5rem;
  }
</style>
