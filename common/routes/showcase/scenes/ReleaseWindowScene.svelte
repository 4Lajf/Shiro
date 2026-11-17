<script>
  import ReleaseSearch from '@/modals/torrent/components/ReleaseSearch.svelte'
  import SceneShell from '../SceneShell.svelte'
  import { media } from '../fixtures.js'
  import { RELEASE_WINDOW_STATES, standInIndex } from '../releaseWindow.js'

  /** @type {string} */
  export let state = 'all'

  const STATES = RELEASE_WINDOW_STATES.map(({ id, label }) => ({ id, label }))

  // A new window for each state, as opening it again would make: the list is asked once per window.
  $: client = standInIndex(state)
  $: search = { media, episode: 1 }

  function setState (id) {
    state = id
  }
</script>

<SceneShell
  title='Release window'
  hint="The app's own release window; only the server's answer is a stand-in (releaseWindow.js)."
  states={STATES}
  {state}
  onState={setState}
>
  <div class='h-full w-full d-flex align-items-stretch justify-content-center p-15 overflow-hidden'>
    <!-- The window's own frame (TorrentModal's SoftModal): the window finds its scroller by `.overflow-y-scroll`. -->
    <div class='overflow-hidden d-flex flex-column overflow-y-scroll m-0 w-full wm-1150 h-full rounded bg-very-dark pt-0'>
      {#key state}
        <ReleaseSearch {search} indexClient={client} close={() => {}} />
      {/key}
    </div>
  </div>
</SceneShell>
