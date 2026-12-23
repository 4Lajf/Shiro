<script context='module'>
  import DialogShell from '@/components/DialogShell.svelte'
  import { Minimize2, Power, X } from 'lucide-svelte'
  import { COMMON, ELECTRON } from '@/modules/bridge.js'
  import { settings } from '@/modules/settings.js'
  import { modal } from '@/modules/navigation.js'
  import { click } from '@/modules/lib/click.js'
  import { focusFirst } from '@/modules/lib/dialogActions.js'
</script>
<script>
  let rememberChoice = true
  let wasOpen = false
  $: {
    const entry = $modal[modal.MINIMIZE_PROMPT]
    if (entry && !wasOpen) rememberChoice = Boolean(entry.data)
    wasOpen = Boolean(entry)
  }

  function minimizeTray () {
    if (rememberChoice) $settings.closeAction = 'Minimize'
    ELECTRON.hideWindow()
    close()
  }
  async function exitApp () {
    if (rememberChoice) {
      ELECTRON.hideWindow()
      $settings.closeAction = 'Close'
    }
    ELECTRON.exit()
  }
  function close () {
    modal.close(modal.MINIMIZE_PROMPT)
  }
  function onKey (/** @type {KeyboardEvent} */ e) {
    if ($modal[modal.MINIMIZE_PROMPT] && e.key === 'Escape') {
      e.stopImmediatePropagation()
      e.preventDefault()
      close()
    }
  }
  ELECTRON.onExitIntent(() => {
    if ($settings.closeAction === 'Prompt') modal.toggle(modal.MINIMIZE_PROMPT, true)
    else if ($settings.closeAction === 'Minimize') minimizeTray()
    else exitApp()
  })
</script>

<svelte:window on:keydown|capture={onKey} />
{#if $modal[modal.MINIMIZE_PROMPT]}
  <DialogShell
    modalShow={true}
    zIndex={110}
    maxWidth='48rem'
    ariaLabel='Minimize or Exit?'
    scrimLabel='Close'
    onScrimClick={close}
  >
    <div class='d-flex align-items-center justify-content-between gap-10 mb-10'>
      <div class='font-size-18 font-weight-semi-bold dialog-title'>Minimize or Exit?</div>
      <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon flex-shrink-0 minimize-close' aria-label='Close' use:click={close}>
        <X size='1.7rem' strokeWidth='2.3' />
      </button>
    </div>
    <p class='mt-0 mb-15 text-muted font-size-14 dialog-body'>
      Minimizing keeps Shiru running in the {COMMON.getPlatformInfo().platform !== 'darwin' ? 'system tray' : 'dock and menu bar'} to keep getting notifications and keep sharing your downloads.
    </p>
    <div class='mb-20 d-flex flex-column align-items-start'>
      <div class='custom-switch fit-content'>
        <input type='checkbox' id='remember-choice' bind:checked={rememberChoice} />
        <label for='remember-choice'>{"Don't ask again"}</label>
      </div>
    </div>
    <div class='dialog-actions d-flex justify-content-end align-items-center flex-wrap mt-10 gap-10'>
      <button type='button' class='ui-btn ui-btn-primary minimize-action' on:click={minimizeTray} use:focusFirst>
        <Minimize2 size='1.55rem' />
        <span>Minimize</span>
      </button>
      <button type='button' class='ui-btn ui-btn-danger minimize-action' on:click={exitApp}>
        <Power size='1.55rem' />
        <span>Exit</span>
      </button>
    </div>
  </DialogShell>
{/if}

<style>
  .minimize-close {
    --ui-btn-height: 3.2rem;
  }
  :global(:root.phone:not(.tv)) .minimize-close {
    --ui-btn-height: var(--phone-touch-min, 36px);
  }
  .minimize-action {
    --ui-btn-min-width: 11.5rem;
  }
</style>
