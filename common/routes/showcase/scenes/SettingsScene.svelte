<script>
  // Every Settings tab (R339; the Settings reviewers read them at four widths), mounted as the Settings page mounts them, on a COPY
  // of this install's settings: a switch moved here is not kept. A tab that writes through a module of its own can still change
  // this development profile's settings.
  import { writable } from 'simple-store-svelte'
  import SceneShell from '../SceneShell.svelte'
  import { settings } from '@/modules/settings.js'
  import PlayerTab from '@/routes/settings/tabs/PlayerTab.svelte'
  import ClientTab from '@/routes/settings/tabs/ClientTab.svelte'
  import InterfaceTab from '@/routes/settings/tabs/InterfaceTab.svelte'
  import ExtensionTab from '@/routes/settings/tabs/ExtensionTab.svelte'
  import ReleasesTab from '@/routes/seasonal/settings/ReleasesTab.svelte'
  import SeasonalTab from '@/routes/seasonal/settings/SeasonalTab.svelte'
  import AppTab from '@/routes/settings/tabs/AppTab.svelte'

  const TABS = [
    { id: 'player', label: 'Player', component: PlayerTab },
    { id: 'client', label: 'Client', component: ClientTab },
    { id: 'interface', label: 'Interface', component: InterfaceTab },
    { id: 'extensions', label: 'Extensions', component: ExtensionTab },
    { id: 'releases', label: 'Download choice', component: ReleasesTab },
    { id: 'seasonal', label: 'Seasonal', component: SeasonalTab },
    { id: 'app', label: 'App', component: AppTab }
  ]
  const WIDTHS = [{ id: 'full', px: null }, { id: '900', px: 900 }, { id: '600', px: 600 }, { id: '320', px: 320 }]

  export let state = 'player'
  let width = 'full'
  let copy = structuredClone(settings.value)
  const debugStore = writable('')
  $: tab = TABS.find((t) => t.id === state) || TABS[0]
  $: px = WIDTHS.find((w) => w.id === width)?.px
</script>

<SceneShell title='Settings' hint='Each tab as the Settings page shows it, on a copy of the settings (changes here are not kept).' states={TABS} {state} onState={(id) => { state = id }}>
  <div class='settings-scene h-full overflow-y-auto'>
    <div class='width-bar d-inline-flex' role='group' aria-label='Width'>
      {#each WIDTHS as w (w.id)}
        <button type='button' class='width-chip' class:active={width === w.id} on:click={() => { width = w.id }}>{w.px ? `${w.px} px` : 'Full width'}</button>
      {/each}
    </div>
    <div class='tab-frame page settings-quiet-buttons' style={px ? `width: ${px}px` : ''}>
      {#key tab.id}
        {#if tab.id === 'app'}
          <AppTab version='0.0.0-showcase' {debugStore} bind:settings={copy} />
        {:else}
          <svelte:component this={tab.component} bind:settings={copy} requestFileAccess={() => {}} />
        {/if}
      {/key}
    </div>
  </div>
</SceneShell>

<style>
  .settings-scene {
    padding: 1.4rem 2rem 2.4rem;
  }
  .width-bar {
    gap: 0.35rem;
    padding: 0.25rem;
    margin-bottom: 1.2rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
  }
  .width-chip {
    height: 2.7rem;
    padding: 0 1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.7);
    font-size: 1.2rem;
    font-weight: 600;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .width-chip:hover {
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsl(var(--white-color-hsl));
  }
  .width-chip.active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .width-chip:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }
  .tab-frame {
    container-type: inline-size;
    max-width: 100%;
    border: 0.1rem dashed hsla(var(--white-color-hsl), 0.12);
    border-radius: 0.65rem;
    padding: 1.4rem;
    overflow: hidden;
  }
</style>
