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
  class="ov-modal-sheet m-0 w-full wm-720 mh-full rounded bg-dark-light pt-0 mx-20"
  overflowY="auto"
  showModal={$overridesPanelOpen}
  {close}
  id="fix_search"
>
  <PerShowOverridesPanel mode="soft" forceOpen={true} {close} />
</SoftModal>

<style>
  :global(.ov-modal-sheet) {
    max-width: 72rem !important;
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.1);
    border-radius: 0.75rem !important;
    box-shadow: 0 1.4rem 4rem hsla(var(--black-color-hsl), 0.62);
  }
  :global(:root.phone:not(.tv)) :global(#fix_search) {
    align-items: flex-end !important;
  }
  :global(:root.phone:not(.tv)) :global(.ov-modal-sheet) {
    width: 100% !important;
    max-width: 560px !important;
    max-height: 88vh !important;
    max-height: 88dvh !important;
    margin: 0 !important;
    border-radius: 14px 14px 0 0 !important;
    border-bottom: 0 !important;
  }
</style>
