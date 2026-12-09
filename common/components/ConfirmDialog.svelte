<script>
  // App-wide confirmation dialog: replaces Electron/Chromium's native `window.confirm` with Shiru's own
  // dialog matching DeleteFilesDialog and DownloadFolderDialog.
  import { confirmDialog, resolveConfirm } from '@/modules/confirmDialog.js'
  import { modal } from '@/modules/navigation.js'
  import { scrimFade, modalPop } from '@/modules/motion.js'

  // The dialog remembers what had the focus when it opened and hands the focus back to it when it closes (left on the page's
  // body, a remote's next press had nothing to start from; review of 3 Dec).
  function portal (node) {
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

  /** Keyboard and TV remote start on Cancel, not on the destructive action or the page behind. */
  // Focused on the next frame, once the portal has moved the dialog to the page's body (focused before that, the focus was lost
  // and a remote's first press had nothing to start from; review of 3 Dec).
  function focusFirst (node) {
    requestAnimationFrame(() => {
      if (node.isConnected) node.focus()
    })
  }

  // Back (Android, mouse back button) closes the dialog through the modal store as a cancel.
  $: if ($confirmDialog && !$modal[modal.CONFIRM_DIALOG]) {
    resolveConfirm(false)
  }

  // Escape cancels this dialog only: caught in capture phase before underlying modals or menus hear it.
  function onKey (/** @type {KeyboardEvent} */ e) {
    if ($confirmDialog && e.key === 'Escape') {
      e.stopImmediatePropagation()
      e.preventDefault()
      resolveConfirm(false)
    }
  }
</script>

<svelte:window on:keydown|capture={onKey} />
{#if $confirmDialog}
  <!-- 'modal show': keeps TV-remote / keyboard arrow focus inside this dialog (click.js). -->
  <div class='dialog-layer modal show' use:portal>
    <button
      type='button'
      class='dialog-scrim'
      tabindex='-1'
      aria-label={$confirmDialog.cancelLabel}
      in:scrimFade|global={{ duration: 180 }}
      out:scrimFade|global={{ duration: 140 }}
      on:click={() => resolveConfirm(false)}
    ></button>
    <div
      class='dialog'
      role='dialog'
      aria-modal='true'
      aria-label={$confirmDialog.title}
      in:modalPop|global={{ duration: 200 }}
      out:modalPop|global={{ duration: 150, out: true }}
    >
      <div class='font-size-18 font-weight-semi-bold mb-10 dialog-title'>{$confirmDialog.title}</div>
      {#if $confirmDialog.message}
        <div class='text-muted font-size-14 dialog-body'>{$confirmDialog.message}</div>
      {/if}
      {#if $confirmDialog.detail}
        <div class='text-muted font-size-13 mt-10 dialog-body'>{$confirmDialog.detail}</div>
      {/if}
      <div class='d-flex justify-content-end align-items-center flex-wrap mt-20 gap-10'>
        <button type='button' class='dialog-btn dialog-btn-cancel' on:click={() => resolveConfirm(false)} use:focusFirst>{$confirmDialog.cancelLabel}</button>
        <button type='button' class='dialog-btn' class:dialog-btn-danger={$confirmDialog.danger} class:dialog-btn-primary={!$confirmDialog.danger} on:click={() => resolveConfirm(true)}>{$confirmDialog.confirmLabel}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .dialog-layer.modal.show {
    background: none;
    transition: none;
    overflow: visible;
  }
  .dialog-layer {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 100001;
    display: flex;
    align-items: center;
    justify-content: center;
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
    width: min(46rem, calc(100vw - 4rem));
    max-height: calc(100vh - 8rem);
    overflow-y: auto;
    padding: 2rem 2.2rem;
    background: var(--dark-color-light, #202327);
    border: 0.1rem solid rgba(255, 255, 255, 0.1);
    border-radius: 0.75rem;
    box-shadow: 0 1.4rem 4rem rgba(0, 0, 0, 0.62);
  }
  .dialog-title {
    color: #fff;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .dialog-body {
    white-space: pre-line;
    overflow-wrap: anywhere;
    line-height: 1.45;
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
  .dialog-btn-cancel {
    background: rgba(255, 255, 255, 0.07);
    border-color: rgba(255, 255, 255, 0.08);
    color: rgba(232, 232, 234, 0.9);
  }
  .dialog-btn-cancel:hover {
    background: rgba(255, 255, 255, 0.13);
    border-color: rgba(255, 255, 255, 0.15);
    color: #fff;
  }
  .dialog-btn-primary {
    background: rgba(255, 255, 255, 0.14);
    border-color: rgba(255, 255, 255, 0.18);
    color: #fff;
  }
  .dialog-btn-primary:hover {
    background: rgba(255, 255, 255, 0.21);
    border-color: rgba(255, 255, 255, 0.26);
    color: #fff;
  }
  .dialog-btn-danger {
    background: hsl(352, 68%, 42%);
    border-color: hsla(352, 85%, 64%, 0.35);
    color: #fff;
  }
  .dialog-btn-danger:hover {
    background: hsl(352, 74%, 48%);
    border-color: hsla(352, 88%, 70%, 0.5);
    color: #fff;
  }
  /* Native Android TV Tier 2 dialog buttons (overrides transform: none !important and inverts dark translucent primary CTA). */
  :global(:root.tv) .dialog-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .dialog-btn-cancel:focus {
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
  :global(:root.tv) .dialog-btn-danger:focus {
    outline: none !important;
    border-color: transparent !important;
    background: #e53953 !important;
    color: #ffffff !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
  }
</style>
