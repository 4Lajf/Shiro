<script>
  import { createEventDispatcher, getContext } from 'svelte'
  import { TABS } from '@/components/tabs/Tabs.svelte'
  import { click } from '@/modules/lib/click.js'

  const dispatch = createEventDispatcher()
  const tab = {}
  export let name = ''
  export let action = null
  export let sidebar = false
  export let substitute = false
  /** Select this tab now (another screen asked for it). */
  export let select = false
  const { registerTab, selectTab, selectedTab } = getContext(TABS)

  registerTab(tab)
  $: if (select) selectTab(tab)
  $: if ($selectedTab === tab && name) dispatch('active', name)
</script>

<!-- The open tab is marked, so an arrow move into the tab row or entering Settings with no focus lands on it (dpadChoice.js openTabFor, 2.52). -->
<div data-dpad-active={$selectedTab === tab ? '' : undefined} aria-selected={$selectedTab === tab ? 'true' : 'false'} class='tab-label pointer mx-auto pl-lg-20 w-lg-full {sidebar ? `d-none d-lg-block` : ``} {substitute ? `d-sm-h-block d-sm-none` : ``}' data-dpad-entry={$selectedTab === tab ? '' : undefined} aria-label={name} use:click={() => (action ?? (() => selectTab(tab)))()}>
  <span class='d-flex align-items-center rounded'>
    <slot active={$selectedTab === tab}/>
  </span>
</div>

<style>
  .tab-label > span {
    color: var(--highlight-color);
    border-radius: 0.3rem;
  }
  .tab-label > span {
    color: var(--highlight-color);
    transition: background .8s cubic-bezier(0.25, 0.8, 0.25, 1), color .8s cubic-bezier(0.25, 0.8, 0.25, 1);
  }
  .tab-label:active > span {
    background: var(--highlight-color);
    color: var(--dark-color);
  }
  @media (hover: hover) and (pointer: fine) {
    .tab-label:hover > span {
      background: var(--highlight-color);
      color: var(--dark-color);
    }
  }
  .tab-label:focus-visible > span {
    background: var(--highlight-color);
    color: var(--dark-color);
  }
  .tab-label:focus-visible {
    outline: none !important;
    box-shadow: none !important;
  }
  /* Native Android TV focus presentation: crisp outer white ring + subtle light fill on both :focus and :focus-visible. */
  :global(:root.tv) .tab-label:focus > span,
  :global(:root.tv) .tab-label:focus-visible > span {
    background: rgba(255, 255, 255, 0.14);
    color: var(--highlight-color);
    outline: 3px solid #ffffff !important;
    outline-offset: 2px !important;
    box-shadow: 0 0 0 6px rgba(255, 255, 255, 0.18), 0 8px 22px rgba(0, 0, 0, 0.45) !important;
    border-radius: 0.6rem;
  }
  :global(:root.tv) .tab-label:focus,
  :global(:root.tv) .tab-label:focus-visible {
    outline: none !important;
    box-shadow: none !important;
  }
  @media (hover: none) and (pointer: none) {
    .tab-label:focus > span,
    .tab-label:focus-visible > span {
      background: rgba(255, 255, 255, 0.14);
      color: var(--highlight-color);
      outline: 3px solid #ffffff !important;
      outline-offset: 2px !important;
      box-shadow: 0 0 0 6px rgba(255, 255, 255, 0.18), 0 8px 22px rgba(0, 0, 0, 0.45) !important;
      border-radius: 0.6rem;
    }
    .tab-label:focus,
    .tab-label:focus-visible {
      outline: none !important;
      box-shadow: none !important;
    }
  }
  .tab-label {
    font-size: 1.4rem;
    padding: 0.75rem;
    height: 5.5rem;
    min-width: 0;
  }
</style>