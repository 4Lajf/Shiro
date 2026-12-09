<script>
  import Helper from '@/modules/providers/helper.js'
  import { STATUSES } from '@/modules/library/index.js'
  import { prefersReducedMotion } from '@/modules/motion.js'

  /** @type {Record<string, number>} */
  export let buckets = {}
  export let active = 'CURRENT'
  export let onSelect = () => {}

  function pickTab (statusKey, e) {
    onSelect(statusKey)
    e?.currentTarget?.scrollIntoView?.({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', inline: 'nearest', block: 'nearest' })
  }
</script>

<!-- The torrent modal's section tabs (ReleaseSearch .section-tab), so both toolbars read as one control family. -->
<!-- A remote's move into the row lands on the open tab, not the nearest one (data-dpad-tabs / data-dpad-active, review of 4 Dec). -->
<div class='status-tabs d-flex flex-nowrap align-items-center' role='tablist' data-dpad-tabs>
  {#each STATUSES as statusKey (statusKey)}
    {@const count = buckets?.[statusKey] || 0}
    <button
      type='button'
      role='tab'
      class='form-control control pointer text-nowrap status-tab'
      class:bg-dark-very-light={active !== statusKey}
      class:active={active === statusKey}
      class:empty={!count}
      aria-selected={active === statusKey}
      data-dpad-active={active === statusKey ? '' : undefined}
      on:click={(e) => pickTab(statusKey, e)}
    >
      {Helper.statusName[statusKey] || statusKey}<span class='tab-count'>{count}</span>
    </button>
  {/each}
</div>

<style>
  /* A narrow window scrolls the tabs sideways rather than adding a toolbar row. */
  .status-tabs {
    gap: 0.4rem;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior-x: contain;
  }
  .status-tabs::-webkit-scrollbar {
    display: none;
  }
  .status-tab {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    width: auto;
    flex-shrink: 0;
    padding: 0 1.4rem;
    transition: background-color 0.15s ease, color 0.15s ease, opacity 0.15s ease;
  }
  :global(:root.phone) .status-tab:active {
    background: var(--phone-surface-2, hsl(220, 10%, 16%));
  }
  /* A plain lighter fill, as the modal's active tab: no underline (owner 2026-11-02: plain highlights only). */
  .status-tab.active {
    background: var(--gray-color-light);
    color: #fff;
  }
  .status-tab.empty:not(.active) {
    opacity: 0.55;
  }
  .tab-count {
    font-size: 1.15rem;
    opacity: 0.75;
    font-variant-numeric: tabular-nums;
  }
  /* A finger: each tab's count readable on a phone (it was 9.9 pixels; review of 4 Dec). */
  @media (pointer: coarse) {
    .tab-count {
      font-size: 1.3rem;
    }
  }
  /* A TV: each tab's count readable from the sofa (it was 11 pixels; review of 4 Dec). */
  :global(:root.tv) .status-tabs {
    padding-top: 0.4rem;
    padding-bottom: 0.4rem;
  }
  :global(:root.tv) .status-tab {
    transition: background-color 120ms ease, color 120ms ease;
  }
  :global(:root.tv) .status-tab:focus {
    outline: none !important;
    opacity: 1 !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .status-tab:focus .tab-count {
    color: rgba(14, 16, 21, 0.72) !important;
    opacity: 1;
  }
  :global(:root.tv) .tab-count {
    font-size: 1.35rem;
  }
  @media (hover: none) and (pointer: none) {
    .tab-count {
      font-size: 1.35rem;
    }
  }
</style>
