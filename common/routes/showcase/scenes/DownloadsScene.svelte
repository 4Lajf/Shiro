<script>
  // The download drawer as the app shows it outside the Library (R339: the same code drives the kit): the app's own
  // DownloadDrawer, fed by the made-up downloads seed.js puts into the torrent lists (downloading, paused, seeding, incomplete,
  // completed). Each state below is made through the app's own stores, and put back when the state changes or the kit is left.
  import { onDestroy } from 'svelte'
  import { loadingSession } from '@/modules/torrent.js'
  import { waitingShows } from '@/modules/seasonal/grab/waitingForRelease.js'
  import DownloadDrawer from '@/routes/library/components/DownloadDrawer.svelte'
  import SceneShell from '../SceneShell.svelte'
  import { waitingDemoRows } from '../fixtures.js'

  /** @type {string} */
  export let state = 'rows'

  const STATES = [
    { id: 'rows', label: 'Expanded' },
    { id: 'waiting', label: 'Still looking for' },
    { id: 'loading', label: 'Loading downloads…' }
  ]

  const isDemo = (row) => waitingDemoRows.some((d) => d.anilistId === row.anilistId)
  // `loadingSession`: true while the download engine has not sent its lists. The scene shows the drawer loaded in its first two
  // states and starting in the third, whatever the engine is doing (a development app with no download folder yet never finishes
  // starting: its drawer stayed greyed out, the look of 23:00). Leaving sets it to loaded: an engine still starting sets it again
  // when its lists come (torrent.js), and putting back "starting" could leave the drawer greyed out for good.
  /** @param {string} id */
  function apply (id) {
    loadingSession.set(id === 'loading')
    const others = (waitingShows.value || []).filter((row) => !isDemo(row))
    waitingShows.set(id === 'waiting' ? [...waitingDemoRows, ...others] : others)
  }

  $: apply(state)

  onDestroy(() => apply('rows'))
</script>

<SceneShell
  title='Downloads drawer'
  hint='Same torrent cards as the real download drawer. Pause / priority / menus hit live torrent APIs.'
  states={STATES}
  {state}
  onState={(id) => { state = id }}
>
  <div class='drawer-env h-full w-full d-flex flex-column justify-content-end overflow-hidden'>
    <div class='flex-grow-1' aria-hidden='true'></div>
    <DownloadDrawer />
  </div>
</SceneShell>

<style>
  .drawer-env {
    background: linear-gradient(180deg, transparent, rgba(0, 0, 0, 0.25));
  }
</style>
