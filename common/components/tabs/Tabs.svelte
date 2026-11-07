<script context='module'>
  export const TABS = {}
</script>

<script>
  import { setContext, onDestroy } from 'svelte'
  import { writable } from 'simple-store-svelte'
  import { createTabState } from '@/components/tabs/tabState.js'

  const state = createTabState(writable)

  // register* run while the label or panel initialises, so each onDestroy belongs to that child.
  setContext(TABS, {
    registerTab: tab => onDestroy(state.registerTab(tab)),
    registerPanel: panel => onDestroy(state.registerPanel(panel)),
    selectTab: state.selectTab,
    selectedTab: state.selectedTab,
    selectedPanel: state.selectedPanel
  })
</script>

<slot />
