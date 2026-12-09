<script>
  import WeekEntry from './WeekEntry.svelte'
  import { humanTime } from '@/modules/humanDate.js'

  /** @type {import('@/modules/seasonal/types.js').WeekColumn} */
  export let column
  export let nowMs = Date.now()
  export let selected = false
  /** @type {((column: import('@/modules/seasonal/types.js').WeekColumn) => void) | null} */
  export let onSelect = null
  /** The day the remote's first press lands on (the page passes it only on a TV). */
  export let entry = false

  $: showNow = column.isToday
  /** Split entries into before/after now for placing the marker */
  $: before = showNow ? column.entries.filter((e) => e.airsAtMs <= nowMs) : column.entries
  $: after = showNow ? column.entries.filter((e) => e.airsAtMs > nowMs) : []
  // The same clock as every airing time on the page (humanDate.js, the viewer's own; the viewer walk once saw "12:16 AM" beside 13:25).
  $: nowClock = humanTime(nowMs)
</script>

<!-- One column of the framed week table: a sticky shaded head (as the Library's), the day's entries below. An empty
     day stays empty: the date above it already says which day it is. The arrows' Up and Down stay in the day (data-dpad-column):
     Down at the end of a day went to another day's show (review of 4 Dec). -->
<div class='week-col d-flex flex-column' class:today={column.isToday} class:selected data-dpad-column>
  {#if onSelect}
    <!-- On a TV the remote's first press lands on this day's head (today, or the chosen day), not on the previous-week arrow
         (review of 4 Dec). -->
    <button type='button' class='col-head col-head-btn' data-dpad-entry={entry ? '' : undefined} on:click={() => onSelect(column)}>
      <span class='label'>{column.label}</span>
      <span class='date'>{column.dateLabel}</span>
    </button>
  {:else}
    <header class='col-head'>
      <span class='label'>{column.label}</span>
      <span class='date'>{column.dateLabel}</span>
    </header>
  {/if}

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
  /* Pre-selected day (e.g. navigated from Home's < Today > arrows or clicked column header): crisp plain highlight (R6). */
  .week-col.selected {
    background: hsla(0, 0%, 100%, 0.055);
    box-shadow: inset 0 0 0 0.1rem hsla(0, 0%, 100%, 0.2);
  }
  .col-head {
    position: sticky;
    top: 0;
    z-index: 2;
    display: flex;
    align-items: baseline;
    gap: 0.7rem;
    padding: 1rem 1.2rem;
    /* Opaque: the entries scroll under it. */
    background: var(--dark-color-light);
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    white-space: nowrap;
  }
  .col-head-btn {
    width: 100%;
    border: 0;
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease;
  }
  .col-head-btn:hover {
    background: hsla(0, 0%, 100%, 0.08);
  }
  /* Native Android TV: brighten focused day column header and give day-head button a clean Tier 4 solid-white focus pill. */
  :global(:root.tv) .week-col:focus-within .label,
  :global(:root.tv) .week-col:focus-within .date {
    color: var(--tv-lit-text, #ffffff);
  }
  :global(:root.tv) .col-head-btn:focus {
    outline: none !important;
    box-shadow: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
  }
  :global(:root.tv) .col-head-btn:focus .label,
  :global(:root.tv) .col-head-btn:focus .date {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  .label {
    font-size: 1.5rem;
    font-weight: 600;
    color: rgba(255, 255, 255, 0.8);
  }
  .date {
    font-size: 1.35rem;
    color: rgba(255, 255, 255, 0.48);
  }
  .today .col-head {
    background: var(--gray-color-light);
  }
  .selected .col-head {
    background: var(--gray-color-light);
    background: color-mix(in srgb, var(--gray-color-light) 82%, #fff);
  }
  .today .label,
  .today .date,
  .selected .label,
  .selected .date {
    color: #fff;
  }
  .col-body {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.6rem;
    min-width: 0;
    container-type: inline-size;
    container-name: daycol;
  }
  .now-marker {
    margin: 0.2rem;
    gap: 0.5rem;
    pointer-events: none;
  }
  .now-dot {
    width: 0.7rem;
    height: 0.7rem;
    border-radius: 50%;
    background: var(--danger-color, #e5204c);
    flex-shrink: 0;
  }
  .now-line {
    height: 0.15rem;
    background: var(--danger-color, #e5204c);
    opacity: 0.85;
  }
  .now-clock {
    font-size: 1.2rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--danger-color, #e5204c);
  }
  /* The now-line's clock readable on a phone and from a sofa (11.2 and 13.4 pixels, review of 4 Dec). */
  @media (pointer: coarse) {
    .now-clock { font-size: 1.3rem; }
  }
  :global(:root.tv) .now-clock { font-size: 1.4rem; }
  @media (hover: none) and (pointer: none) {
    .now-clock { font-size: 1.4rem; }
  }
</style>
