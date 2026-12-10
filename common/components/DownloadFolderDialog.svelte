<script>
  // Asked once, before the first download the viewer starts (owner 2026-11-10: the user is asked where downloads go; the temporary
  // folder is only the fallback and is named as temporary). The look of the Library's delete dialog.
  import { onDestroy } from 'svelte'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { folderQuestion, temporaryFolder, pickDownloadFolder, keepTemporaryFolder, dismissFolderQuestion } from '@/modules/downloadFolder.js'
  import { focusFirst } from '@/modules/lib/dialogActions.js'
  import DialogShell from '@/components/DialogShell.svelte'

  /**
   * Inline UI Kit seam (R339): renders the real dialog full-stage inside its host container (no body portal) with fixture state
   * and zero writes to real settings. The app leaves `kit` unset.
   * @type {null | { temporaryFolder?: string | null, busy?: boolean, onAction?: (action: 'choose' | 'temporary' | 'close') => void }}
   */
  export let kit = null

  let busy = false
  $: isKit = !!kit
  $: isBusy = kit ? !!kit.busy : busy
  $: tempPath = kit ? (kit.temporaryFolder ?? null) : $temporaryFolder

  async function choose () {
    if (kit) {
      if (isBusy) return
      kit.onAction?.('choose')
      return
    }
    busy = true
    try {
      if (await pickDownloadFolder()) $folderQuestion?.done()
    } finally {
      busy = false
    }
  }
  function temporary () {
    if (kit) {
      if (isBusy) return
      kit.onAction?.('temporary')
      return
    }
    keepTemporaryFolder()
    $folderQuestion?.done()
  }
  function close () {
    if (isBusy) return
    if (kit) {
      kit.onAction?.('close')
      return
    }
    dismissFolderQuestion()
    $folderQuestion?.done()
  }

  let unregBack = null
  $: if (!kit && $folderQuestion) {
    if (!unregBack) unregBack = registerBackOverlay(() => { close(); return true })
  } else if (unregBack) {
    unregBack()
    unregBack = null
  }
  onDestroy(() => { unregBack?.(); unregBack = null })

  // Escape closes this question only: caught before the window behind it (a release search, a show page) hears the key.
  function onKey (/** @type {KeyboardEvent} */ e) {
    if (!kit && $folderQuestion && e.key === 'Escape') { e.stopImmediatePropagation(); close() }
  }
</script>

<svelte:window on:keydown|capture={onKey} />
{#if isKit || $folderQuestion}
  <DialogShell
    {isKit}
    maxWidth='48rem'
    ariaLabel='Download folder'
    scrimLabel='Close'
    onScrimClick={close}
  >
    <div class='font-size-18 font-weight-semi-bold mb-10'>Where should downloads go?</div>
    <div class='text-muted font-size-14'>
      Without a chosen folder, downloads go to a temporary folder{#if tempPath}&nbsp;(<span class='text-white path'>{tempPath}</span>){/if}. Files there are not kept safely: your system or a clean-up tool can delete them. You can choose a folder later in Settings.
    </div>
    <div class='d-flex justify-content-end align-items-center flex-wrap mt-20 gap-10'>
      <button type='button' class='dialog-btn dialog-btn-ghost' disabled={isBusy} on:click={temporary}>Use the temporary folder for now</button>
      <button type='button' class='dialog-btn dialog-btn-primary' disabled={isBusy} on:click={choose} use:focusFirst={!isKit}>Choose folder…</button>
    </div>
  </DialogShell>
{/if}

<style>
  .path {
    word-break: break-all;
  }
</style>
