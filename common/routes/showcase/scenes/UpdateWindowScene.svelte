<script>
  import UpdateModal from '@/modals/UpdateModal.svelte'
  import SceneShell from '../SceneShell.svelte'
  import { UPDATE_WINDOW_STATES, updateWindowKit } from '../updateWindow.js'

  /** @type {string} */
  export let state = 'stable'

  const STATES = UPDATE_WINDOW_STATES.map(({ id, label }) => ({ id, label }))

  $: kit = updateWindowKit(state)

  function setState (id) {
    state = id
  }
</script>

<SceneShell
  title='Update window'
  hint="The app's own update window; only the update it is about is made up (updateWindow.js)."
  states={STATES}
  {state}
  onState={setState}
>
  {#key state}
    <UpdateModal {kit} />
  {/key}
</SceneShell>
