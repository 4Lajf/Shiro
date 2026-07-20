<script>
  import Helper from '@/modules/providers/helper.js'
  import { STATUSES } from '@/modules/library/index.js'

  /** @type {Record<string, number>} */
  export let buckets = {}
  export let active = 'CURRENT'
  export let onSelect = () => {}
</script>

<div class='status-tabs' role='tablist'>
  {#each STATUSES as statusKey (statusKey)}
    {@const count = buckets?.[statusKey] || 0}
    <button
      type='button'
      role='tab'
      class='tab'
      class:active={active === statusKey}
      class:empty={!count}
      aria-selected={active === statusKey}
      on:click={() => onSelect(statusKey)}
    >
      <span class='label'>{Helper.statusName[statusKey] || statusKey}</span>
      <span class='count'>{count}</span>
    </button>
  {/each}
</div>

<style>
  .status-tabs {
    display: flex;
    flex-direction: row;
    align-items: stretch;
    justify-content: center;
    width: 100%;
    gap: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .status-tabs::-webkit-scrollbar {
    display: none;
  }
  .tab {
    /* Avoid .btn — global hover scale + borders create fake side outlines and bad hitboxes */
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.55rem;
    flex: 1 1 0;
    min-width: 0;
    padding: 0.75rem 0.4rem;
    margin: 0;
    border: 0;
    border-bottom: 0.2rem solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--text-color, #fff);
    font: inherit;
    font-weight: 700;
    font-size: 1.3rem;
    white-space: nowrap;
    cursor: pointer;
    outline: none;
    box-shadow: none;
    scale: 1 !important;
    transform: none !important;
  }
  .tab:hover,
  .tab:focus-visible {
    outline: none;
    box-shadow: none;
    border-left: 0;
    border-right: 0;
    border-top: 0;
    scale: 1 !important;
    transform: none !important;
    color: #fff;
    background: transparent;
    border-bottom-color: rgba(255, 255, 255, 0.45);
  }
  .tab:hover .count,
  .tab:focus-visible .count {
    opacity: 0.9;
  }
  .tab.empty {
    opacity: 0.5;
  }
  .tab.empty:hover,
  .tab.empty:focus-visible {
    opacity: 0.85;
  }
  .tab.active {
    border-bottom-color: var(--highlight-color, var(--primary-color, #3b82f6));
    opacity: 1;
  }
  .tab.active:hover,
  .tab.active:focus-visible {
    background: transparent;
    border-bottom-color: var(--highlight-color, var(--primary-color, #3b82f6));
  }
  .label {
    pointer-events: none;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .count {
    opacity: 0.6;
    font-weight: 500;
    font-size: 1.2rem;
    pointer-events: none;
    flex-shrink: 0;
  }
</style>
