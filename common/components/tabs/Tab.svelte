<script>
  import { getContext } from 'svelte'
  import { TABS } from '@/components/tabs/Tabs.svelte'
  import { scrimFade } from '@/modules/motion.js'

  const panel = {}
  const { registerPanel, selectedPanel } = getContext(TABS)

  registerPanel(panel)
</script>

{#if $selectedPanel === panel}
  <div class='tab-panel-fade' in:scrimFade|global={{ duration: 150 }}>
    <slot />
  </div>
{/if}

<style>
  .tab-panel-fade {
    display: contents;
  }
  @supports (display: block) {
    .tab-panel-fade {
      display: block;
    }
  }
</style>
