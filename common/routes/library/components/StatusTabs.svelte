<script>
  import Helper from '@/modules/providers/helper.js'
  import { STATUSES } from '@/modules/library/index.js'
  import { click } from '@/modules/lib/click.js'

  /** @type {Record<string, number>} */
  export let buckets = {}
  export let active = 'CURRENT'
  export let onSelect = () => {}
</script>

<div class='status-tabs d-flex flex-row overflow-x-auto flex-shrink-0 px-20'>
  {#each STATUSES as statusKey (statusKey)}
    {@const count = buckets?.[statusKey] || 0}
    <button
      type='button'
      class='tab btn bg-transparent border-0 rounded-0 d-flex align-items-center font-weight-bold flex-shrink-0'
      class:active={active === statusKey}
      class:text-muted={!count}
      use:click={() => onSelect(statusKey)}
    >
      <span>{Helper.statusName[statusKey] || statusKey}</span>
      <span class='count ml-8'>{count}</span>
    </button>
  {/each}
</div>

<style>
  .status-tabs {
    scrollbar-width: none;
  }
  .status-tabs::-webkit-scrollbar {
    display: none;
  }
  .tab {
    padding: 1rem 1.5rem;
    color: var(--text-color, #fff);
    border-bottom: 0.2rem solid transparent;
    opacity: 1;
    white-space: nowrap;
  }
  .tab.text-muted {
    opacity: 0.5;
  }
  .tab.active {
    border-bottom-color: var(--highlight-color);
    opacity: 1;
  }
  .count {
    opacity: 0.6;
    font-weight: 500;
    font-size: 1.3rem;
  }
  .ml-8 {
    margin-left: 0.8rem;
  }
</style>
