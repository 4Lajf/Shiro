<script>
  import { onDestroy } from 'svelte'
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import PerShowOverridesPanel from '@/routes/seasonal/components/PerShowOverridesPanel.svelte'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import {
    overridesPanelOpen,
    overridesFocusId
  } from '@/modules/seasonal/overridesPanel.js'

  function close () {
    overridesPanelOpen.value = false
    overridesFocusId.value = null
  }

  let unregBack = null
  $: if ($overridesPanelOpen) {
    if (!unregBack) unregBack = registerBackOverlay(() => { close(); return true })
  } else if (unregBack) {
    unregBack()
    unregBack = null
  }
  onDestroy(() => { unregBack?.(); unregBack = null })
</script>

<!-- Same width and skin as TorrentModal; the height follows the content (mh-full caps it at the screen, the shell scrolls beyond that).
     overflowY auto: the scrollbar track shows only when the content is taller than the screen, never as an empty gutter. -->
<SoftModal
  class="m-0 w-full wm-1150 mh-full rounded bg-very-dark pt-0 mx-20"
  overflowY="auto"
  showModal={$overridesPanelOpen}
  {close}
  id="fix_search"
>
  <PerShowOverridesPanel mode="soft" forceOpen={true} {close} />
</SoftModal>
