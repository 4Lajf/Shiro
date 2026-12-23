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
  class="ov-modal-sheet m-0 w-full mh-full bg-dark-light pt-0 mx-20"
  overflowY="auto"
  sheetOnPhone={true}
  showModal={$overridesPanelOpen}
  {close}
  id="fix_search"
>
  <PerShowOverridesPanel mode="soft" forceOpen={true} {close} />
</SoftModal>

<style>
  :global(.ov-modal-sheet) {
    max-width: 72rem !important;
    background: var(--surface-card) !important;
    border: 1px solid var(--hairline-control);
    border-radius: var(--radius-modal, 0.75rem) !important;
    box-shadow: var(--tip-shadow);
  }
  :global(:root.phone:not(.tv)) :global(.ov-modal-sheet) {
    width: 100% !important;
    max-width: 560px !important;
    max-height: 88vh !important;
    max-height: 88dvh !important;
    margin: 0 !important;
    border-radius: 14px 14px 0 0 !important;
    border-bottom: 0 !important;
    padding-bottom: max(12px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) !important;
  }
</style>
