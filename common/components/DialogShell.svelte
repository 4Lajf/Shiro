<script>
  // Shared modal confirmation/action dialog chrome used by ConfirmDialog, DownloadFolderDialog,
  // BulkGrabConfirmDialog, and DeleteFilesDialog (Desktop, Android Phone, Android TV).
  import { scrimFade, modalPop } from '@/modules/motion.js'
  import { dialogPortal } from '@/modules/lib/dialogActions.js'

  /** Inline UI Kit seam (no body portal, zero transitions). */
  export let isKit = false
  /** Add Quartermoon's `modal show` class so TV D-pad arrow focus stays trapped inside the dialog (click.js). */
  export let modalShow = false
  export let ariaLabel = ''
  export let scrimLabel = 'Close'
  export let maxWidth = '46rem'
  export let zIndex = 100000
  export let sheetOnPhone = false
  export let flexColumn = false
  export let overflowHidden = false
  /** Optional element ref for Tab focus trapping. @type {HTMLElement | null} */
  export let dialogEl = null
  /** @type {() => void} */
  export let onScrimClick = () => {}
</script>

<div
  class='dialog-layer'
  class:modal={modalShow}
  class:show={modalShow}
  class:is-kit={isKit}
  style:z-index={isKit ? 10 : zIndex}
  use:dialogPortal={!isKit}
>
  <button
    type='button'
    class='dialog-scrim'
    tabindex='-1'
    aria-label={scrimLabel}
    in:scrimFade|global={{ duration: isKit ? 0 : 180 }}
    out:scrimFade|global={{ duration: isKit ? 0 : 140 }}
    on:click={onScrimClick}
  ></button>
  <div
    class='dialog'
    class:flex-col={flexColumn}
    class:clip-overflow={overflowHidden}
    style:--dialog-max-width={maxWidth}
    bind:this={dialogEl}
    role='dialog'
    aria-modal='true'
    aria-label={ariaLabel}
    in:modalPop|global={{ duration: isKit ? 0 : (sheetOnPhone ? 210 : 200), sheetOnPhone }}
    out:modalPop|global={{ duration: isKit ? 0 : (sheetOnPhone ? 160 : 150), sheetOnPhone, out: true }}
  >
    <slot />
  </div>
</div>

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
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .dialog-layer.is-kit {
    position: absolute;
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
    width: min(var(--dialog-max-width, 46rem), calc(100vw - 4rem));
    max-height: calc(100vh - 8rem);
    overflow-y: auto;
    padding: 2rem 2.2rem;
    background: var(--dark-color-light, #202327);
    border: 0.1rem solid rgba(255, 255, 255, 0.1);
    border-radius: 0.75rem;
    box-shadow: 0 1.4rem 4rem rgba(0, 0, 0, 0.62);
  }
  .dialog.flex-col {
    display: flex;
    flex-direction: column;
  }
  .dialog.clip-overflow {
    overflow: hidden;
  }
  .dialog :global(.dialog-title) {
    color: #fff;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .dialog :global(.dialog-body) {
    white-space: pre-line;
    overflow-wrap: anywhere;
    line-height: 1.45;
  }
  .dialog :global(.gap-10) {
    gap: 1rem;
  }
  .dialog :global(.dialog-btn) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: max(3.4rem, var(--button-height, 3.4rem));
    padding: 0 1.4rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    font-size: 1.35rem;
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.15s ease, color 0.15s ease;
  }
  .dialog :global(.dialog-btn:focus:not(:focus-visible)) {
    outline: none;
    box-shadow: none !important;
  }
  .dialog :global(.dialog-btn:disabled) {
    opacity: 0.4;
    cursor: default;
  }
  .dialog :global(.dialog-btn-cancel) {
    background: hsla(var(--white-color-hsl), 0.07);
    color: hsla(var(--white-color-hsl), 0.9);
  }
  .dialog :global(.dialog-btn-cancel:hover:not(:disabled)) {
    background: hsla(var(--white-color-hsl), 0.13);
    color: hsl(var(--white-color-hsl));
  }
  .dialog :global(.dialog-btn-ghost) {
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.68);
  }
  .dialog :global(.dialog-btn-ghost:hover:not(:disabled)) {
    background: hsla(var(--white-color-hsl), 0.06);
    color: hsl(var(--white-color-hsl));
  }
  .dialog :global(.dialog-btn-primary) {
    background: hsla(var(--white-color-hsl), 0.14);
    color: hsl(var(--white-color-hsl));
  }
  .dialog :global(.dialog-btn-primary:hover:not(:disabled)) {
    background: hsla(var(--white-color-hsl), 0.21);
    color: hsl(var(--white-color-hsl));
  }
  .dialog :global(.dialog-btn-danger) {
    background: hsl(352, 68%, 42%);
    color: #fff;
  }
  .dialog :global(.dialog-btn-danger:hover:not(:disabled)) {
    background: hsl(352, 74%, 48%);
    color: #fff;
  }
  /* Native Android TV Tier 2 dialog buttons (overrides transform: none !important and inverts dark translucent primary CTA). */
  :global(:root.tv) .dialog :global(.dialog-btn) {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .dialog :global(.dialog-btn-cancel:focus),
  :global(:root.tv) .dialog :global(.dialog-btn-ghost:focus) {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
  }
  :global(:root.tv) .dialog :global(.dialog-btn-primary:focus) {
    outline: none !important;
    border-color: transparent !important;
    opacity: 1 !important;
    background: #ffffff !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-cta, 1.07)) !important;
  }
  :global(:root.tv) .dialog :global(.dialog-btn-danger:focus) {
    outline: none !important;
    border-color: transparent !important;
    background: #e53953 !important;
    color: #ffffff !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
  }
</style>
