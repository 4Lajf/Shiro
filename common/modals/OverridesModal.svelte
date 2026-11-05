<script>
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import PerShowOverridesPanel from '@/routes/seasonal/components/PerShowOverridesPanel.svelte'
  import {
    overridesPanelOpen,
    overridesFocusId,
    overridesFocusEpisode
  } from '@/modules/seasonal/overridesPanel.js'

  function close () {
    overridesPanelOpen.value = false
    overridesFocusId.value = null
    overridesFocusEpisode.value = null
  }
</script>

<!-- Same width and skin as TorrentModal; the height follows the content (mh-full caps it at the screen, the shell scrolls beyond that). -->
<SoftModal
  class="m-0 w-full wm-1150 mh-full rounded bg-very-dark pt-0 mx-20"
  showModal={$overridesPanelOpen}
  {close}
  id="fix_search"
>
  <PerShowOverridesPanel mode="soft" forceOpen={true} {close} />
</SoftModal>
