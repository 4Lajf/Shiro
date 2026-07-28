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

<!-- Same outer shell as TorrentModal so Fix-the-search / torrent results share size & skin. -->
<SoftModal
  class="m-0 w-full wm-1150 h-full rounded bg-very-dark pt-0 mx-20"
  showModal={$overridesPanelOpen}
  {close}
  id="fix_search"
>
  <PerShowOverridesPanel mode="soft" forceOpen={true} {close} />
</SoftModal>
