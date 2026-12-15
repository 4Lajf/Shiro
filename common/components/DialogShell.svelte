<script>
  // Shared modal confirmation/action dialog chrome used by ConfirmDialog, DownloadFolderDialog,
  // BulkGrabConfirmDialog, and DeleteFilesDialog (Desktop, Android Phone, Android TV).
  import { scrimFade, modalPop } from '@/modules/motion.js'
  import { dialogPortal } from '@/modules/lib/dialogActions.js'

  /** Inline UI Kit seam (no body portal, zero transitions). */
  export let isKit = false
  /** Add the `modal show` class so TV D-pad arrow focus stays trapped inside the dialog (click.js). */
  export let modalShow = false
  export let ariaLabel = ''
  export let scrimLabel = 'Close'
  export let maxWidth = '46rem'
  export let zIndex = 100000
  export let sheetOnPhone = true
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
  class:sheet-on-phone={sheetOnPhone}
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
    {#if sheetOnPhone}
      <div class='sheet-handle-row' aria-hidden='true'><span class='sheet-handle-pill'></span></div>
    {/if}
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
    background: hsla(var(--black-color-hsl), 0.62);
  }
  .dialog {
    position: relative;
    width: min(var(--dialog-max-width, 46rem), calc(100vw - 4rem));
    max-height: calc(100vh - 8rem);
    overflow-y: auto;
    padding: 2rem 2.2rem;
    background: var(--dark-color-light);
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.1);
    border-radius: 0.75rem;
    box-shadow: 0 1.4rem 4rem hsla(var(--black-color-hsl), 0.62);
  }
  .dialog.flex-col {
    display: flex;
    flex-direction: column;
  }
  .dialog.clip-overflow {
    overflow: hidden;
  }
  .dialog :global(.dialog-title) {
    color: hsl(var(--white-color-hsl));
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
    background: hsl(var(--white-color-hsl));
    color: hsl(var(--dark-color-hsl));
  }
  .dialog :global(.dialog-btn-primary:hover:not(:disabled)) {
    background: hsla(var(--white-color-hsl), 0.86);
    color: hsl(var(--dark-color-hsl));
  }
  .sheet-handle-row {
    display: none;
    justify-content: center;
    padding: 0 0 12px;
    flex-shrink: 0;
  }
  .sheet-handle-pill {
    width: 36px;
    height: 4px;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.22);
  }
  :global(:root.phone:not(.tv)) .dialog-layer {
    padding: max(12px, var(--safe-area-top, 0px)) max(12px, var(--safe-area-right, 0px)) max(12px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) max(12px, var(--safe-area-left, 0px));
  }
  :global(:root.phone:not(.tv)) .dialog {
    width: min(var(--dialog-max-width, 46rem), 100%);
    max-height: 100%;
    padding: 16px;
  }
  :global(:root.phone:not(.tv)) .dialog-layer.sheet-on-phone {
    align-items: flex-end;
    padding: max(16px, var(--safe-area-top, 0px)) 0 0;
  }
  :global(:root.phone:not(.tv)) .dialog-layer.sheet-on-phone .sheet-handle-row {
    display: flex;
  }
  :global(:root.phone:not(.tv)) .dialog-layer.sheet-on-phone .dialog {
    width: 100%;
    max-width: 560px;
    max-height: calc(100vh - max(16px, var(--safe-area-top, 0px)));
    max-height: calc(100dvh - max(16px, var(--safe-area-top, 0px)));
    border-radius: 14px 14px 0 0;
    border-bottom: 0;
    padding: 10px max(16px, var(--safe-area-right, 0px)) max(16px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) max(16px, var(--safe-area-left, 0px));
  }
  :global(:root.phone:not(.tv)) .dialog :global(.dialog-actions) {
    display: grid !important;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    gap: 8px !important;
  }
  :global(:root.phone:not(.tv)) .dialog :global(.dialog-btn) {
    min-height: 44px;
    height: auto;
    padding: 10px 14px;
    font-size: 14px;
  }
  :global(:root.phone:not(.tv)) .dialog :global(.dialog-btn:focus) {
    outline: none !important;
    box-shadow: none !important;
  }
  .dialog :global(.dialog-btn-danger) {
    background: var(--danger-fill);
    color: hsl(var(--white-color-hsl));
  }
  .dialog :global(.dialog-btn-danger:hover:not(:disabled)) {
    background: var(--danger-fill-hover);
    color: hsl(var(--white-color-hsl));
  }
  /* Native Android TV Tier 2 dialog buttons (overrides transform: none !important and inverts dark translucent primary CTA). */
  :global(:root.tv) .dialog :global(.dialog-btn) {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .dialog :global(.dialog-btn-cancel:focus),
  :global(:root.tv) .dialog :global(.dialog-btn-ghost:focus),
  :global(:root.gamepad-nav) .dialog :global(.dialog-btn-cancel:focus),
  :global(:root.gamepad-nav) .dialog :global(.dialog-btn-ghost:focus) {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
  }
  :global(:root.tv) .dialog :global(.dialog-btn-primary:focus),
  :global(:root.gamepad-nav) .dialog :global(.dialog-btn-primary:focus) {
    outline: none !important;
    border-color: transparent !important;
    opacity: 1 !important;
    background: #ffffff !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-cta, 1.07)) !important;
  }
  :global(:root.tv) .dialog :global(.dialog-btn-danger:focus),
  :global(:root.gamepad-nav) .dialog :global(.dialog-btn-danger:focus) {
    outline: none !important;
    border-color: transparent !important;
    background: #e53953 !important;
    color: #ffffff !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
  }
</style>
