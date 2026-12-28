<script>
  import { cutText } from '@/modules/lib/cutText.js'
  // Shared note filter chips (Library & Schedule "My calendar"): renders either a horizontally scrollable bar
  // (desktop/TV) or wrapped mobile sheet chips (`variant === 'sheet'`), using NOTE_HUES borderless tints.

  /** @type {Array<{ key: string, label: string, count: number, hue?: { hex: string } }>} */
  export let items = []
  /** Show the "Has note" aggregate chip (used in Library). */
  export let showHasNote = false
  /** Show the "No note" chip. */
  export let showNoNote = false
  /** Optional count shown inside the "No note" chip (null hides the count). @type {number | null} */
  export let noNoteCount = null
  /** In sheet variant, place "No note" right after "Has note" before label chips (Library order). */
  export let noNoteBeforeItems = false
  /** 'all', 'has_note', 'no_note' or 'label:<key>' (animeNotesCore `matchesNoteFilter`). */
  export let activeFilter = 'all'
  /** @type {'bar' | 'sheet'} */
  export let variant = 'bar'
  /** Optional extra classes on the bar container (e.g. 'mb-10'). */
  export let className = ''
  /** @type {(filter: string) => void} */
  export let onSelect = () => {}
</script>

{#if variant === 'sheet'}
  <div class='m-sheet-notes' role='group' aria-label='Filter by note'>
    <button type='button' class='m-sheet-chip' class:active={activeFilter === 'all'} aria-pressed={activeFilter === 'all'} on:click={() => onSelect('all')}>All</button>
    {#if showHasNote}
      <button type='button' class='m-sheet-chip' class:active={activeFilter === 'has_note'} aria-pressed={activeFilter === 'has_note'} on:click={() => onSelect('has_note')}>Has note</button>
    {/if}
    {#if showNoNote && noNoteBeforeItems}
      <button type='button' class='m-sheet-chip' class:active={activeFilter === 'no_note'} aria-pressed={activeFilter === 'no_note'} on:click={() => onSelect('no_note')}>
        <span class='m-sheet-chip-label'>No note</span>
        {#if noNoteCount != null}<span class='m-sheet-chip-count'>{noNoteCount}</span>{/if}
      </button>
    {/if}
    {#each items as item (item.key)}
      <button type='button' class='m-sheet-chip' class:ui-note-chip={!!item.hue?.hex} class:tinted={!!item.hue?.hex} class:active={activeFilter === `label:${item.key}`} style:--note-hue={item.hue?.hex} aria-pressed={activeFilter === `label:${item.key}`} on:click={() => onSelect(`label:${item.key}`)}>
        <span class='m-sheet-chip-label' use:cutText>{item.label}</span>
        <span class='m-sheet-chip-count'>{item.count}</span>
      </button>
    {/each}
    {#if showNoNote && !noNoteBeforeItems}
      <button type='button' class='m-sheet-chip' class:active={activeFilter === 'no_note'} aria-pressed={activeFilter === 'no_note'} on:click={() => onSelect('no_note')}>
        <span class='m-sheet-chip-label'>No note</span>
        {#if noNoteCount != null}<span class='m-sheet-chip-count'>{noNoteCount}</span>{/if}
      </button>
    {/if}
  </div>
{:else}
  <div class='note-filters d-flex align-items-center flex-shrink-0 {className}' role='group' aria-label='Filter by note'>
    <button data-focus-tier='pill' type='button' class='note-chip' class:on={activeFilter === 'all'} aria-pressed={activeFilter === 'all'} on:click={() => onSelect('all')}>All</button>
    {#if showHasNote}
      <button data-focus-tier='pill' type='button' class='note-chip' class:on={activeFilter === 'has_note'} aria-pressed={activeFilter === 'has_note'} on:click={() => onSelect('has_note')}>Has note</button>
    {/if}
    {#each items as item (item.key)}
      <button data-focus-tier='pill' type='button' class='ui-note-chip note-chip tinted' class:on={activeFilter === `label:${item.key}`} style:--note-hue={item.hue?.hex} aria-pressed={activeFilter === `label:${item.key}`} on:click={() => onSelect(`label:${item.key}`)}>
        <span class='note-chip-label text-truncate' use:cutText>{item.label}</span><span class='note-chip-count'>{item.count}</span>
      </button>
    {/each}
    {#if showNoNote}
      <button data-focus-tier='pill' type='button' class='note-chip' class:on={activeFilter === 'no_note'} aria-pressed={activeFilter === 'no_note'} on:click={() => onSelect('no_note')}>
        {#if noNoteCount != null}
          <span class='note-chip-label'>No note</span><span class='note-chip-count'>{noNoteCount}</span>
        {:else}
          No note
        {/if}
      </button>
    {/if}
  </div>
{/if}

<style>
  /* One row that scrolls sideways where it has no room. */
  .note-filters {
    gap: 0.6rem;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
    white-space: nowrap;
  }
  .note-filters::-webkit-scrollbar {
    display: none;
  }
  :global(:root.tv) .note-filters .note-chip:not(:disabled):focus,
  :global(:root.gamepad-nav) .note-filters .note-chip:not(:disabled):focus {
    transform: none;
  }
  .note-chip {
    --note-hue: var(--note-hue-default);
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 0.6rem;
    max-width: 24rem;
    height: 2.8rem;
    padding: 0 1rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
    color: hsla(var(--white-color-hsl), 0.78);
    font: inherit;
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1.3;
    cursor: pointer;
    scale: 1 !important;
    transition: background-color 0.14s ease, box-shadow 0.14s ease, color 0.14s ease;
  }
  @media (hover: hover) {
    .note-chip:hover {
      background: var(--dark-color-very-light);
      color: hsl(var(--white-color-hsl));
    }
    .note-chip.tinted:hover {
      background: hsla(var(--white-color-hsl), 0.14);
    }
  }
  .note-chip:focus-visible {
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
  }
  .note-chip.on {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  /* Plain borderless fills; fallbacks for WebView < 111 before color-mix. */
  .note-chip.tinted {
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsla(var(--white-color-hsl), 0.9);
  }
  .note-chip.tinted:focus-visible {
    background: hsla(var(--white-color-hsl), 0.14);
  }
  .note-chip.tinted.on {
    background: hsla(var(--white-color-hsl), 0.22);
    color: hsl(var(--white-color-hsl));
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .note-chip.tinted {
      background: color-mix(in srgb, var(--note-hue) 16%, transparent);
      color: color-mix(in srgb, var(--note-hue) 55%, hsl(var(--white-color-hsl)));
    }
    @media (hover: hover) {
      .note-chip.tinted:hover {
        background: color-mix(in srgb, var(--note-hue) 26%, transparent);
      }
    }
    .note-chip.tinted:focus-visible {
      background: color-mix(in srgb, var(--note-hue) 26%, transparent);
    }
    .note-chip.tinted.on {
      background: color-mix(in srgb, var(--note-hue) 38%, transparent);
      color: hsl(var(--white-color-hsl));
    }
  }
  .note-chip-label {
    min-width: 0;
  }
  .note-chip-count {
    flex: none;
    font-variant-numeric: tabular-nums;
    opacity: 0.7;
  }
  @media (pointer: coarse) {
    .note-chip {
      height: 3.8rem;
      padding: 0 1.3rem;
      font-size: 1.4rem;
    }
  }
  @media (max-height: 560px) {
    .note-filters {
      margin-bottom: 0.6rem !important;
    }
    .note-chip {
      height: 3.2rem;
    }
  }
  :global(:root.phone:not(.tv)) .note-chip {
    min-height: var(--phone-touch-min, 36px);
    height: 36px;
  }
  :global(:root.tv) .note-filters {
    padding-top: 0.35rem;
    padding-bottom: 0.35rem;
  }
  :global(:root.tv) .note-chip {
    font-size: 1.45rem;
    transition: background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .note-chip:focus,
  :global(:root.gamepad-nav) .note-chip:focus {
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .note-chip:focus .note-chip-count,
  :global(:root.gamepad-nav) .note-chip:focus .note-chip-count {
    color: var(--tv-ink-focus) !important;
    opacity: 0.8;
  }
  @media (hover: none) and (pointer: none) {
    .note-chip {
      font-size: 1.45rem;
    }
  }

  /* Phone filter sheet chips. */
  .m-sheet-notes {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .m-sheet-chip {
    --note-hue: var(--note-hue-default);
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-width: 44px;
    height: 44px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--phone-bg, var(--dark-color));
    color: hsla(var(--white-color-hsl), 0.72);
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
    max-width: 100%;
    cursor: pointer;
    scale: 1 !important;
    transition: background-color 0.12s ease, color 0.12s ease, transform 95ms ease;
  }
  @media (max-width: 359px) {
    .m-sheet-chip {
      padding: 0 8px;
    }
  }
  .m-sheet-chip-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .m-sheet-chip:active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
    color: hsla(var(--white-color-hsl), 0.94);
    transform: scale(0.96);
  }
  .m-sheet-chip.active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .m-sheet-chip.active:active {
    background: var(--phone-press-filled, var(--gray-color-light));
  }
  .m-sheet-chip.tinted {
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsla(var(--white-color-hsl), 0.9);
  }
  .m-sheet-chip.tinted:active {
    background: hsla(var(--white-color-hsl), 0.14);
  }
  .m-sheet-chip.tinted.active {
    background: hsla(var(--white-color-hsl), 0.22);
    color: hsl(var(--white-color-hsl));
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .m-sheet-chip.tinted {
      background: color-mix(in srgb, var(--note-hue) 16%, transparent);
      color: color-mix(in srgb, var(--note-hue) 55%, hsl(var(--white-color-hsl)));
    }
    .m-sheet-chip.tinted:active {
      background: color-mix(in srgb, var(--note-hue) 26%, transparent);
    }
    .m-sheet-chip.tinted.active {
      background: color-mix(in srgb, var(--note-hue) 38%, transparent);
      color: hsl(var(--white-color-hsl));
    }
  }
  .m-sheet-chip-count {
    flex: none;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    opacity: 0.72;
  }
  @media (prefers-reduced-motion: reduce) {
    .m-sheet-chip:active {
      transform: none;
    }
  }
</style>
