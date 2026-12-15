<script context='module'>
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import { Minimize2, SquareX, X } from 'lucide-svelte'
  import { COMMON, ELECTRON } from '@/modules/bridge.js'
  import { settings } from '@/modules/settings.js'
  import { modal } from '@/modules/navigation.js'
  import { click } from '@/modules/lib/click.js'
</script>
<script>
  let rememberChoice = true
  let wasOpen = false
  $: {
    const entry = $modal[modal.MINIMIZE_PROMPT]
    if (entry && !wasOpen) rememberChoice = Boolean(entry.data)
    wasOpen = Boolean(entry)
  }

  function minimizeTray() {
    if (rememberChoice) $settings.closeAction = 'Minimize'
    ELECTRON.hideWindow()
    close()
  }
  async function exitApp() {
    if (rememberChoice) {
      ELECTRON.hideWindow()
      $settings.closeAction = 'Close'
    }
    ELECTRON.exit()
  }
  function close() {
    modal.close(modal.MINIMIZE_PROMPT)
  }
  ELECTRON.onExitIntent(() => {
    if ($settings.closeAction === 'Prompt') modal.toggle(modal.MINIMIZE_PROMPT, true)
    else if ($settings.closeAction === 'Minimize') minimizeTray()
    else exitApp()
  })
</script>

<SoftModal class='m-0 w-600 mw-0 mh-full d-flex flex-column rounded bg-very-dark pt-25 pb-25 pl-25 pr-25 mx-20 scrollbar-none' css='z-110 m-0 p-0 modal-soft-ellipse' innerCss='m-0 p-0' showModal={$modal[modal.MINIMIZE_PROMPT]} {close} id={modal.MINIMIZE_PROMPT}>
  <div class='d-flex align-items-start justify-content-between gap-10 mb-10'>
    <p class='my-0 text-white font-scale-24 font-weight-semi-bold'>Minimize or Exit?</p>
    <button type='button' class='btn bg-dark-very-light border-0 text-white btn-square d-flex align-items-center justify-content-center rounded flex-shrink-0' aria-label='Close' use:click={close}><X size='1.7rem' strokeWidth='3'/></button>
  </div>
  <p class='mt-0 mb-15 text-muted text-wrap'>Minimizing keeps Shiru running in the {COMMON.getPlatformInfo().platform !== 'darwin' ? 'system tray' : 'dock and menu bar'} to keep getting notifications and keep sharing your downloads.</p>
  <div class='mb-20 modal-body d-flex flex-column align-items-start'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='remember-choice' bind:checked={rememberChoice} />
      <label for='remember-choice'>{'Don\'t ask again'}</label>
    </div>
  </div>
  <div class='mt-10 d-flex justify-content-end flex-wrap gap-10 w-auto'>
    <button type='button' class='btn btn-secondary text-dark font-weight-bold border-0 d-flex justify-content-center align-items-center w-130' on:click={minimizeTray}>
      <Minimize2 size='1.7rem' />
      <span class='ml-10 mr-5'>Minimize</span>
    </button>
    <button type='button' class='btn btn-danger border-0 d-flex justify-content-center align-items-center w-130' on:click={exitApp}>
      <SquareX size='1.7rem' />
      <span class='ml-10 mr-5'>Exit</span>
    </button>
  </div>
</SoftModal>