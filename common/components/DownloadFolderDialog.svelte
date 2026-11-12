<script>
  // Asked once, before the first download the viewer starts (owner 2026-11-10: the user is asked where downloads go; the temporary
  // folder is only the fallback and is named as temporary). The look of the Library's delete dialog.
  import { folderQuestion, temporaryFolder, pickDownloadFolder, keepTemporaryFolder, dismissFolderQuestion } from '@/modules/downloadFolder.js'

  let busy = false
  async function choose () {
    busy = true
    try {
      if (await pickDownloadFolder()) $folderQuestion?.done()
    } finally {
      busy = false
    }
  }
  function temporary () {
    keepTemporaryFolder()
    $folderQuestion?.done()
  }
  function close () {
    if (busy) return
    dismissFolderQuestion()
    $folderQuestion?.done()
  }
  function portal (node) {
    document.body.appendChild(node)
    return { destroy () { node.parentNode?.removeChild(node) } }
  }
  // Escape closes this question only: caught before the window behind it (a release search, a show page) hears the key.
  function onKey (/** @type {KeyboardEvent} */ e) {
    if ($folderQuestion && e.key === 'Escape') { e.stopImmediatePropagation(); close() }
  }
  /** Keyboard and remote start on the dialog's own button, not on the page behind. */
  function focusFirst (node) {
    node.focus()
  }
</script>

<svelte:window on:keydown|capture={onKey} />
{#if $folderQuestion}
  <div class='dialog-layer' use:portal>
    <button type='button' class='dialog-scrim' tabindex='-1' aria-label='Close' on:click={close}></button>
    <div class='dialog' role='dialog' aria-modal='true' aria-label='Download folder'>
      <div class='font-size-18 font-weight-semi-bold mb-10'>Where should downloads go?</div>
      <div class='text-muted font-size-14'>Choose a folder for the episodes you download.</div>
      <div class='text-muted font-size-14 mt-10'>
        Without one they go to a temporary folder{#if $temporaryFolder}&nbsp;(<span class='text-white path'>{$temporaryFolder}</span>){/if}. Files there are not kept safely: your system or a clean-up tool can delete them. You can choose a folder later in Settings.
      </div>
      <div class='d-flex justify-content-end align-items-center flex-wrap mt-20 gap-10'>
        <button type='button' class='btn btn-link text-muted' disabled={busy} on:click={temporary}>Use the temporary folder for now</button>
        <button type='button' class='btn bg-dark-light shadow-none border-0' disabled={busy} on:click={choose} use:focusFirst>Choose folder…</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .dialog-layer {
    position: fixed;
    inset: 0;
    z-index: 100000;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .dialog-scrim {
    position: absolute;
    inset: 0;
    border: none;
    padding: 0;
    background: hsla(0, 0%, 0%, 0.55);
  }
  .dialog {
    position: relative;
    width: min(48rem, calc(100vw - 4rem));
    max-height: calc(100vh - 8rem);
    overflow-y: auto;
    padding: 2rem 2.2rem;
    background: var(--tip-bg);
    border: var(--tip-border);
    border-radius: var(--tip-radius);
    box-shadow: var(--tip-shadow);
  }
  .path {
    word-break: break-all;
  }
  .gap-10 {
    gap: 1rem;
  }
</style>
