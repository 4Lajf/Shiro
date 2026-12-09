<script>
  // Asked once, before the first download the viewer starts (owner 2026-11-10: the user is asked where downloads go; the temporary
  // folder is only the fallback and is named as temporary). The look of the Library's delete dialog.
  import { onDestroy } from 'svelte'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { folderQuestion, temporaryFolder, pickDownloadFolder, keepTemporaryFolder, dismissFolderQuestion } from '@/modules/downloadFolder.js'
  import { scrimFade, modalPop } from '@/modules/motion.js'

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
  // The dialog remembers what had the focus when it opened and hands the focus back to it when it closes (left on the page's
  // body, a remote's next press had nothing to start from; review of 3 Dec).
  function portal (node, enabled = true) {
    if (!enabled) return {}
    const active = document.activeElement
    const previousFocus = active instanceof HTMLElement && active !== document.body && !node.contains(active) ? active : null
    document.body.appendChild(node)
    return {
      destroy () {
        const focused = document.activeElement
        const lost = !focused || focused === document.body || node.contains(focused)
        node.parentNode?.removeChild(node)
        if (lost && previousFocus?.isConnected) {
          try { previousFocus.focus({ preventScroll: true }) } catch (_) {}
        }
      }
    }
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
  /** Keyboard and remote start on the dialog's own button, not on the page behind. */
  // Focused on the next frame, once the portal has moved the dialog to the page's body (focused before that, the focus was lost
  // and a remote's first press had nothing to start from; review of 3 Dec).
  function focusFirst (node, enabled = true) {
    if (!enabled) return
    requestAnimationFrame(() => {
      if (node.isConnected) node.focus()
    })
  }
</script>

<svelte:window on:keydown|capture={onKey} />
{#if isKit || $folderQuestion}
  <div class='dialog-layer' class:is-kit={isKit} use:portal={!isKit}>
    <button
      type='button'
      class='dialog-scrim'
      tabindex='-1'
      aria-label='Close'
      in:scrimFade|global={{ duration: isKit ? 0 : 180 }}
      out:scrimFade|global={{ duration: isKit ? 0 : 140 }}
      on:click={close}
    ></button>
    <div
      class='dialog'
      role='dialog'
      aria-modal='true'
      aria-label='Download folder'
      in:modalPop|global={{ duration: isKit ? 0 : 200 }}
      out:modalPop|global={{ duration: isKit ? 0 : 150, out: true }}
    >
      <div class='font-size-18 font-weight-semi-bold mb-10'>Where should downloads go?</div>
      <div class='text-muted font-size-14'>
        Without a chosen folder, downloads go to a temporary folder{#if tempPath}&nbsp;(<span class='text-white path'>{tempPath}</span>){/if}. Files there are not kept safely: your system or a clean-up tool can delete them. You can choose a folder later in Settings.
      </div>
      <div class='d-flex justify-content-end align-items-center flex-wrap mt-20 gap-10'>
        <button type='button' class='dialog-btn dialog-btn-ghost' disabled={isBusy} on:click={temporary}>Use the temporary folder for now</button>
        <button type='button' class='dialog-btn dialog-btn-primary' disabled={isBusy} on:click={choose} use:focusFirst={!isKit}>Choose folder…</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .dialog-layer {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 100000;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .dialog-layer.is-kit {
    position: absolute;
    z-index: 10;
  }
  .dialog-scrim {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    border: none;
    padding: 0;
    background: hsla(0, 0%, 0%, 0.62);
  }
  .dialog {
    position: relative;
    width: min(48rem, calc(100vw - 4rem));
    max-height: calc(100vh - 8rem);
    overflow-y: auto;
    padding: 2rem 2.2rem;
    background: var(--dark-color-light, #202327);
    border: 0.1rem solid rgba(255, 255, 255, 0.1);
    border-radius: 0.75rem;
    box-shadow: 0 1.4rem 4rem rgba(0, 0, 0, 0.62);
  }
  .path {
    word-break: break-all;
  }
  .gap-10 {
    gap: 1rem;
  }
  .dialog-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: max(3.4rem, var(--button-height, 3.4rem));
    padding: 0 1.4rem;
    border-radius: 0.5rem;
    border: 0.1rem solid transparent;
    font-size: 1.35rem;
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
  }
  .dialog-btn:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }
  .dialog-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .dialog-btn-ghost {
    background: transparent;
    color: rgba(232, 232, 234, 0.68);
  }
  .dialog-btn-ghost:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.06);
    color: #fff;
  }
  .dialog-btn-primary {
    background: rgba(255, 255, 255, 0.14);
    border-color: rgba(255, 255, 255, 0.18);
    color: #fff;
  }
  .dialog-btn-primary:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.21);
    border-color: rgba(255, 255, 255, 0.26);
    color: #fff;
  }
  /* Native Android TV Tier 2 dialog buttons (overrides transform: none !important and inverts dark translucent primary CTA). */
  :global(:root.tv) .dialog-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .dialog-btn-ghost:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
  }
  :global(:root.tv) .dialog-btn-primary:focus {
    outline: none !important;
    border-color: transparent !important;
    opacity: 1 !important;
    background: #ffffff !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-cta, 1.07)) !important;
  }
</style>
