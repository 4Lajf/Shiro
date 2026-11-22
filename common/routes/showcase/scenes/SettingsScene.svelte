<script>
  // Every Settings tab (R339; the Settings reviewers read them at four widths), mounted as the Settings page mounts them, on a COPY
  // of this install's settings: a switch moved here is not kept. A tab that writes through a module of its own can still change
  // this development profile's settings.
  import SceneShell from '../SceneShell.svelte'
  import { settings } from '@/modules/settings.js'
  import PlayerTab from '@/routes/settings/tabs/PlayerTab.svelte'
  import ClientTab from '@/routes/settings/tabs/ClientTab.svelte'
  import InterfaceTab from '@/routes/settings/tabs/InterfaceTab.svelte'
  import ExtensionTab from '@/routes/settings/tabs/ExtensionTab.svelte'
  import ReleasesTab from '@/routes/seasonal/settings/ReleasesTab.svelte'
  import SeasonalTab from '@/routes/seasonal/settings/SeasonalTab.svelte'

  const TABS = [
    { id: 'player', label: 'Player', component: PlayerTab },
    { id: 'client', label: 'Client', component: ClientTab },
    { id: 'interface', label: 'Interface', component: InterfaceTab },
    { id: 'extensions', label: 'Extensions', component: ExtensionTab },
    { id: 'releases', label: 'Download choice', component: ReleasesTab },
    { id: 'seasonal', label: 'Seasonal', component: SeasonalTab }
  ]
  const WIDTHS = [{ id: 'full', px: null }, { id: '900', px: 900 }, { id: '600', px: 600 }, { id: '320', px: 320 }]

  export let state = 'player'
  let width = 'full'
  let copy = structuredClone(settings.value)
  $: tab = TABS.find((t) => t.id === state) || TABS[0]
  $: px = WIDTHS.find((w) => w.id === width)?.px
</script>

<SceneShell title='Settings' hint='Each tab as the Settings page shows it, on a copy of the settings (changes here are not kept).' states={TABS} {state} onState={(id) => { state = id }}>
  <div class='h-full overflow-y-auto px-15 pb-20'>
    <div class='d-flex mb-10' role='group' aria-label='Width'>
      {#each WIDTHS as w (w.id)}
        <button type='button' class='btn btn-sm shadow-none border-0 mr-5' class:bg-dark-light={width !== w.id} class:btn-primary={width === w.id} on:click={() => { width = w.id }}>{w.px ? `${w.px} px` : 'Full width'}</button>
      {/each}
    </div>
    <div class='tab-frame' style={px ? `width: ${px}px` : ''}>
      {#key tab.id}
        <svelte:component this={tab.component} bind:settings={copy} requestFileAccess={() => {}} />
      {/key}
    </div>
  </div>
</SceneShell>

<style>
  .tab-frame { container-type: inline-size; max-width: 100%; border: 0.1rem dashed hsla(0, 0%, 100%, 0.12); padding: 1rem; overflow: hidden; }
</style>
