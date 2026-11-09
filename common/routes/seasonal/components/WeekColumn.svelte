<script>
  import WeekEntry from './WeekEntry.svelte'

  /** @type {import('@/modules/seasonal/types.js').WeekColumn} */
  export let column
  export let nowMs = Date.now()

  $: showNow = column.isToday
  /** Split entries into before/after now for placing the marker */
  $: before = showNow ? column.entries.filter((e) => e.airsAtMs <= nowMs) : column.entries
  $: after = showNow ? column.entries.filter((e) => e.airsAtMs > nowMs) : []
  // 24-hour like every airing time on the page (formatAiringClock); the viewer walk saw "12:16 AM" beside 13:25.
  $: nowClock = new Date(nowMs).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })
</script>

<!-- One column of the framed week table: a sticky shaded head (as the Library's), the day's entries below. An empty
     day stays empty: the date above it already says which day it is. -->
<div class='week-col d-flex flex-column' class:today={column.isToday}>
  <header class='col-head'>
    <span class='label'>{column.label}</span>
    <span class='date'>{column.dateLabel}</span>
  </header>

  <div class='col-body flex-grow-1'>
    {#each before as entry (entry.id)}
      <WeekEntry {entry} {nowMs} />
    {/each}
    {#if showNow}
      <div class='now-marker d-flex align-items-center' aria-hidden='true'>
        <span class='now-dot'></span>
        <span class='now-line flex-grow-1'></span>
        <span class='now-clock'>{nowClock}</span>
      </div>
    {/if}
    {#each after as entry (entry.id)}
      <WeekEntry {entry} {nowMs} />
    {/each}
  </div>
</div>

<style>
  .week-col {
    min-width: 0;
    border-right: 0.1rem solid hsla(0, 0%, 100%, 0.05);
  }
  .week-col:last-child {
    border-right: none;
  }
  /* Today: a plain lighter fill, no coloured text or bar (owner 2026-11-02: plain highlights only). */
  .week-col.today {
    background: hsla(0, 0%, 100%, 0.025);
  }
  .col-head {
    position: sticky;
    top: 0;
    z-index: 2;
    display: flex;
    align-items: baseline;
    gap: 0.6rem;
    padding: 0.7rem 1rem;
    /* Opaque: the entries scroll under it. */
    background: var(--dark-color-light);
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    white-space: nowrap;
  }
  .label {
    font-size: 1.3rem;
    font-weight: 600;
    color: rgba(255, 255, 255, 0.75);
  }
  .date {
    font-size: 1.2rem;
    color: rgba(255, 255, 255, 0.45);
  }
  .today .col-head {
    background: var(--gray-color-light);
  }
  .today .label,
  .today .date {
    color: #fff;
  }
  .col-body {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    padding: 0.4rem;
    min-width: 0;
  }
  .now-marker {
    margin: 0.3rem 0.2rem;
    gap: 0.4rem;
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
    height: 0.1rem;
    background: var(--danger-color, #e5204c);
    opacity: 0.85;
  }
  .now-clock {
    font-size: 1.05rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--danger-color, #e5204c);
  }
</style>
