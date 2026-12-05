<script>
  import Helper from '@/modules/providers/helper.js'
  import { STATUSES } from '@/modules/library/index.js'

  /** @type {Record<string, number>} */
  export let buckets = {}
  export let active = 'CURRENT'
  export let onSelect = () => {}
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
      on:click={() => onSelect(statusKey)}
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
  :global(:root.tv) .tab-count {
    font-size: 1.35rem;
  }
  @media (hover: none) and (pointer: none) {
    .tab-count {
      font-size: 1.35rem;
    }
  }
</style>
