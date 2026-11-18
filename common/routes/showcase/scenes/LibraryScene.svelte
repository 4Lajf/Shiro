<script>
  import LibraryPage from '@/routes/library/LibraryPage.svelte'
  import SceneShell from '../SceneShell.svelte'
  import { LIBRARY_STATES, standInLists } from '../libraryLists.js'

  /** @type {string} */
  export let state = 'populated'

  // A new page for each state, as opening the Library again would make: the lists are loaded once per page.
  $: source = standInLists(state)

  function setState (id) {
    state = id
  }
</script>

<SceneShell
  title='Library'
  hint="The app's own Library page; only the lists are made up (libraryLists.js)."
  states={LIBRARY_STATES}
  {state}
  onState={setState}
>
  {#key state}
    <LibraryPage listSource={source} />
  {/key}
</SceneShell>
