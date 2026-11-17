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
  // Set only by this scene, and only when the engine had already sent its lists: then it is put back to false.
  let forcedLoading = false

  /** @param {string} id */
  function apply (id) {
    if (id === 'loading' && !loadingSession.value) {
      forcedLoading = true
      loadingSession.set(true)
    } else if (id !== 'loading' && forcedLoading) {
      forcedLoading = false
      loadingSession.set(false)
    }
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
