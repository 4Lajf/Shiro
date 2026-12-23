<script>
  import { tick } from 'svelte'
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
  /** Incrementing nonce from the parent (e.g. tapping Today again) to re-center on today's live line. */
  export let placeNonce = 0
  /** The card each entry is drawn with: an airing slot (`WeekEntry`) or a "My calendar" session (`CalendarEntry`). */
  export let entryComponent = WeekEntry

  $: showNow = column.isToday
  // Sessions with no time ("Anytime") lead the day and never sit around the line of now.
  $: untimed = column.entries.filter((e) => e.airsAtMs == null)
  $: timed = column.entries.filter((e) => e.airsAtMs != null)
  /** Split the timed entries into before/after now for placing the marker */
  $: before = showNow ? timed.filter((e) => e.airsAtMs <= nowMs) : timed
  $: after = showNow ? timed.filter((e) => e.airsAtMs > nowMs) : []
  // The same clock as every airing time on the page (humanDate.js, the viewer's own; the viewer walk once saw "12:16 AM" beside 13:25).
  $: nowClock = humanTime(nowMs)

  // A phone shows one day at a time in its own scrolling list (WeekSchedulePage .phone-day-timeline). Opening today starts at the
  // line of now, with what airs next right under it; with everything aired, at the end of the day.
  // Another day starts at its top. Re-places when switching list filters (My anime / All) or tapping Today again,
  // while leaving the list alone as the clock ticks.
  /** @type {HTMLElement} */
  let columnEl
  let placedFor = ''
  $: if (columnEl) placeDay(column.dayKey, column.isToday, column.entries.length, column.entries[0]?.id ?? '', column.entries[column.entries.length - 1]?.id ?? '', placeNonce, untimed.length)
  async function placeDay (dayKey, isToday, count, firstId, lastId, nonce, untimedCount) {
    const key = `${dayKey}:${isToday}:${count}:${firstId}:${lastId}:${nonce}:${untimedCount}`
    if (key === placedFor) return
    placedFor = key
    await tick()
    const scroller = /** @type {HTMLElement | null} */ (columnEl?.closest('.phone-day-timeline'))
    if (!scroller || placedFor !== key) return
    if (!isToday || !count) {
      scroller.scrollTop = 0
      return
    }
    // Today with "Anytime" sessions and nothing past yet: they are what is left to do, at the top.
    if (untimedCount > 0 && before.length === 0) {
      scroller.scrollTop = 0
      return
    }
    if (!after.length) {
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' })
      return
    }
    const marker = /** @type {HTMLElement | null} */ (columnEl.querySelector('.now-marker'))
    if (!marker) return
    const top = marker.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
    scroller.scrollTo({ top: Math.max(0, top - 6), behavior: 'smooth' })
  }
</script>

<!-- One column of the framed week table: a sticky shaded head (as the Library's), the day's entries below. An empty
     day stays empty: the date above it already says which day it is. The arrows' Up and Down stay in the day (data-dpad-column):
     Down at the end of a day went to another day's show (review of 4 Dec). -->
<div class='week-col d-flex flex-column' class:today={column.isToday} class:selected bind:this={columnEl} data-dpad-column>
  {#if onSelect}
    <!-- On a TV the remote's first press lands on this day's head (today, or the chosen day), not on the previous-week arrow
         (review of 4 Dec). -->
    <button type='button' class='col-head col-head-btn tv-focus-flat' data-dpad-entry={entry ? '' : undefined} on:click={() => onSelect(column)}>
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
    {#each untimed as entry (entry.id)}
      <svelte:component this={entryComponent} {entry} {nowMs} />
    {/each}
    {#each before as entry (entry.id)}
      <svelte:component this={entryComponent} {entry} {nowMs} />
    {/each}
    {#if showNow}
      <div class='now-marker d-flex align-items-center' aria-hidden='true'>
        <span class='now-dot'></span>
        <span class='now-line flex-grow-1'></span>
        <span class='now-clock'>{nowClock}</span>
      </div>
    {/if}
    {#each after as entry (entry.id)}
      <svelte:component this={entryComponent} {entry} {nowMs} />
    {/each}
  </div>
</div>

<style>
  .week-col {
    min-width: 0;
    border-right: 0.1rem solid hsla(var(--white-color-hsl), 0.05);
  }
  .week-col:last-child {
    border-right: none;
  }
  /* Today: a plain lighter fill, no coloured text or bar (owner 2026-11-02: plain highlights only). */
  .week-col.today {
    background: hsla(var(--white-color-hsl), 0.025);
  }
  /* Pre-selected day (e.g. navigated from Home's < Today > arrows or clicked column header): crisp plain highlight (R6). */
  .week-col.selected {
    background: hsla(var(--white-color-hsl), 0.065);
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
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    white-space: nowrap;
  }
  .col-head-btn {
    width: 100%;
    border: 0;
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    color: inherit;
    text-align: left;
    cursor: pointer;
    transform: none !important;
    transition: background 0.15s ease;
  }
  .col-head-btn:hover {
    background: hsla(var(--white-color-hsl), 0.08);
  }
  /* Native Android TV: brighten focused day column header and give day-head button a clean Tier 4 solid-white focus pill. */
  :global(:root.tv) .week-col:focus-within .label,
  :global(:root.tv) .week-col:focus-within .date,
  :global(:root.gamepad-nav) .week-col:focus-within .label,
  :global(:root.gamepad-nav) .week-col:focus-within .date {
    color: var(--tv-lit-text, hsl(var(--white-color-hsl)));
  }
  :global(:root.tv) .col-head-btn:focus .label,
  :global(:root.tv) .col-head-btn:focus .date,
  :global(:root.gamepad-nav) .col-head-btn:focus .label,
  :global(:root.gamepad-nav) .col-head-btn:focus .date {
    color: var(--tv-ink-focus) !important;
  }
  .label {
    font-size: 1.5rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.8);
  }
  .date {
    font-size: 1.35rem;
    font-variant-numeric: tabular-nums;
    color: var(--ink-muted);
  }
  .today .col-head {
    background: var(--gray-color-light);
  }
  .selected .col-head {
    background: var(--gray-color-light);
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .selected .col-head {
      background: color-mix(in srgb, var(--gray-color-light) 82%, hsl(var(--white-color-hsl)));
    }
  }
  .today .label,
  .today .date,
  .selected .label,
  .selected .date {
    color: hsl(var(--white-color-hsl));
  }
  .col-body {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    padding: 0.8rem;
    min-width: 0;
    container-type: inline-size;
    container-name: daycol;
  }
  :global(:root.tv) .col-head {
    padding: 1.2rem 1.4rem;
  }
  :global(:root.tv) .col-body {
    gap: 0.9rem;
    padding: 1rem;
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
    background: var(--danger-ink);
    flex-shrink: 0;
  }
  .now-line {
    height: 0.15rem;
    background: var(--danger-ink);
    opacity: 0.85;
  }
  .now-clock {
    font-size: 1.2rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--danger-ink);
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
