<script>
  import { createEventDispatcher, getContext } from 'svelte'
  import { TABS } from '@/components/tabs/Tabs.svelte'
  import { click } from '@/modules/lib/click.js'
  import { prefersReducedMotion } from '@/modules/motion.js'

  const dispatch = createEventDispatcher()
  const tab = {}
  export let name = ''
  export let action = null
  export let sidebar = false
  export let substitute = false
  /** Select this tab now (another screen asked for it). */
  export let select = false
  const { registerTab, selectTab, selectedTab } = getContext(TABS)

  let el = null
  registerTab(tab)
  $: if (select) selectTab(tab)
  $: if ($selectedTab === tab && name) dispatch('active', name)
  function activate () {
    ;(action ?? (() => selectTab(tab)))()
    el?.scrollIntoView?.({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', inline: 'nearest', block: 'nearest' })
  }
</script>

<!-- The open tab is marked, so an arrow move into the tab row or entering Settings with no focus lands on it (dpadChoice.js openTabFor, 2.52). -->
<div data-dpad-active={$selectedTab === tab ? '' : undefined} class='tab-label pointer mx-auto pl-lg-20 w-lg-full {sidebar ? `d-none d-lg-block` : ``} {substitute ? `d-sm-h-block d-sm-none` : ``}' aria-selected={$selectedTab === tab ? 'true' : 'false'} bind:this={el} data-dpad-entry={$selectedTab === tab ? '' : undefined} aria-label={name} use:click={activate}>
  <span class='d-flex align-items-center rounded'>
    <slot active={$selectedTab === tab}/>
  </span>
</div>

<style>
  .tab-label > span {
    color: var(--highlight-color);
    border-radius: 0.65rem;
    transition: background-color 0.16s ease, color 0.16s ease;
  }
  .tab-label[data-dpad-active] > span {
    background: hsla(var(--white-color-hsl), 0.09);
  }
  .tab-label:active > span {
    background: hsla(var(--white-color-hsl), 0.16);
    color: var(--highlight-color);
  }
  @media (hover: hover) and (pointer: fine) {
    .tab-label:hover > span {
      background: hsla(var(--white-color-hsl), 0.08);
      color: var(--highlight-color);
    }
    .tab-label[data-dpad-active]:hover > span {
      background: hsla(var(--white-color-hsl), 0.13);
    }
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .tab-label:focus-visible > span {
    background: hsla(var(--white-color-hsl), 0.12);
    color: var(--highlight-color);
    box-shadow: inset 0 0 0 2px var(--white-color) !important;
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .tab-label:focus-visible {
    outline: none !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .tab-label > span,
  :global(:root.gamepad-nav) .tab-label > span {
    border-radius: var(--base-border-radius, 0.4rem) !important;
  }
  /* Native Android TV & gamepad Tier 4 rail focus: cohesive solid white rectangle + dark ink (shadow-free inside scrolling tab rail). */
  :global(:root.tv) .tab-label:focus > span,
  :global(:root.gamepad-nav) .tab-label:focus > span {
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    outline: none !important;
    box-shadow: none !important;
    border-radius: var(--base-border-radius, 0.4rem) !important;
  }
  :global(:root.tv) .tab-label:focus > span :global(svg),
  :global(:root.tv) .tab-label:focus > span :global(div),
  :global(:root.gamepad-nav) .tab-label:focus > span :global(svg),
  :global(:root.gamepad-nav) .tab-label:focus > span :global(div) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .tab-label:focus,
  :global(:root.gamepad-nav) .tab-label:focus {
    outline: none !important;
    background-color: transparent !important;
    box-shadow: none !important;
  }
  .tab-label {
    font-size: 1.4rem;
    padding: 0.75rem;
    height: 5.5rem;
    min-width: 0;
  }
</style>