<script>
  // Settings -> App's release-picker bench (ours; AppTab.svelte is upstream's and shows it with one line). A developer tool: only a
  // development build shows it.
  import { COMMON } from '@/modules/bridge.js'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  export let settings
  // The release-picker bench is a developer tool: only a development build carries it.
  const openPickerBench = process.env.NODE_ENV === 'development' ? () => import('@/modules/debug/pickerBench.js').then(m => m.openBench()) : null
</script>

{#if COMMON.getPlatformInfo().development}
  <SettingCard title='Release Picker Bench' description='Opens the search modal for twenty test shows, one at a time; Alt+← / Alt+→ switch between them and the bar shows the expected pick (some should come back empty).'>
    <div class='d-flex align-items-center justify-content-end' style='gap: 10px'>
      <div class='custom-switch fit-content'>
        <input type='checkbox' id='debug-picker-bench' bind:checked={settings.debugPickerBench} />
        <label for='debug-picker-bench'>{settings.debugPickerBench ? 'On' : 'Off'}</label>
      </div>
      {#if settings.debugPickerBench}
        <button type='button' class='btn btn-secondary' on:click={() => openPickerBench?.()}>Open bench</button>
      {/if}
    </div>
  </SettingCard>
{/if}
