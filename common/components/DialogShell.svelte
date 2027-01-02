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
  export let padless = false
  export let layerClass = ''
  export let dialogClass = ''
  /** Optional element ref for Tab focus trapping. @type {HTMLElement | null} */
  export let dialogEl = null
  /** @type {(e?: MouseEvent) => void} */
  export let onScrimClick = () => {}

  let pressStartedOnScrim = false
</script>

<div
  class='dialog-layer {layerClass}'
  class:modal={modalShow}
  class:show={modalShow}
  class:is-kit={isKit}
  class:sheet-on-phone={sheetOnPhone}
  style:z-index={isKit ? 10 : zIndex}
  use:dialogPortal={!isKit}
>
  <button
    type='button'
    class='ui-scrim dialog-scrim'
    tabindex='-1'
    data-focus-keep-bg
    data-focus-tier='none'
    aria-label={scrimLabel}
    in:scrimFade|global={{ duration: isKit ? 0 : 180 }}
    out:scrimFade|global={{ duration: isKit ? 0 : 140 }}
    on:pointerdown={(e) => { pressStartedOnScrim = e.target === e.currentTarget }}
    on:click={(e) => {
      const fromScrim = pressStartedOnScrim
      pressStartedOnScrim = false
      if (fromScrim) onScrimClick(e)
    }}
  ></button>
  <div
    class='dialog {dialogClass}'
    class:flex-col={flexColumn}
    class:clip-overflow={overflowHidden}
    class:padless={padless}
    style:--dialog-max-width={maxWidth}
    bind:this={dialogEl}
    role='dialog'
    aria-modal='true'
    aria-label={ariaLabel}
    tabindex='-1'
    data-focus-keep-bg
    in:modalPop|global={{ duration: isKit ? 0 : (sheetOnPhone ? 210 : 200), sheetOnPhone }}
    out:modalPop|global={{ duration: isKit ? 0 : (sheetOnPhone ? 160 : 150), sheetOnPhone, out: true }}
  >
    {#if sheetOnPhone}
      <button type='button' class='sheet-handle-row not-reactive' tabindex='-1' data-focus-tier='none' aria-label={scrimLabel} on:click={onScrimClick}>
        <span class='sheet-handle-pill' aria-hidden='true'></span>
      </button>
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
  }
  .dialog {
    position: relative;
    width: min(var(--dialog-max-width, 46rem), calc(100vw - 4rem));
    max-height: calc(100vh - 8rem);
    overflow-y: auto;
    padding: 2rem 2.2rem;
    background: var(--surface-card);
    border: var(--overlay-border);
    border-radius: var(--overlay-radius, var(--radius-modal, 0.75rem));
    box-shadow: var(--tip-shadow);
    outline: none;
  }
  .dialog:focus {
    outline: none;
    box-shadow: var(--tip-shadow);
  }
  .dialog.flex-col {
    display: flex;
    flex-direction: column;
  }
  .dialog.clip-overflow {
    overflow: hidden;
  }
  .dialog.padless {
    padding: 0;
  }
  .dialog :global(.dialog-title) {
    color: var(--ink-strong);
    line-height: 1.3;
    overflow-wrap: anywhere;
    text-wrap: balance;
  }
  .dialog :global(.dialog-body) {
    white-space: pre-line;
    overflow-wrap: anywhere;
    line-height: 1.45;
    text-wrap: pretty;
  }
  .dialog :global(.gap-10) {
    gap: 1rem;
  }
  .dialog :global(.ui-btn) {
    --ui-btn-height: max(3.4rem, var(--button-height, 3.4rem));
    --ui-btn-px: 1.4rem;
    --ui-btn-font-size: 1.35rem;
    --ui-btn-font-weight: 600;
  }
  .sheet-handle-row {
    display: none;
    width: 100%;
    border: 0;
    background: transparent;
    justify-content: center;
    padding: 0 0 12px;
    flex-shrink: 0;
    cursor: pointer;
  }
  .sheet-handle-pill {
    display: block;
    width: var(--sheet-handle-width, 38px);
    height: var(--sheet-handle-height, 4px);
    border-radius: 999px;
    background: var(--sheet-handle-bg);
  }
  :global(:root.phone:not(.tv)) .dialog-layer {
    padding: max(12px, var(--safe-area-top, 0px)) max(12px, var(--safe-area-right, 0px)) max(12px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) max(12px, var(--safe-area-left, 0px));
  }
  :global(:root.phone:not(.tv)) .dialog {
    width: min(var(--dialog-max-width, 46rem), 100%);
    max-height: 100%;
    padding: 16px;
  }
  :global(:root.phone:not(.tv)) .dialog.padless {
    padding: 0;
  }
  :global(:root.phone:not(.tv)) .dialog-layer.sheet-on-phone {
    align-items: flex-end;
    padding: max(16px, var(--safe-area-top, 0px)) 0 0;
  }
  :global(:root.phone:not(.tv)) .dialog-layer.sheet-on-phone .sheet-handle-row {
    display: flex;
  }
  :global(:root.phone:not(.tv)) .dialog-layer.sheet-on-phone .dialog.padless .sheet-handle-row {
    padding: 10px 0 4px;
  }
  :global(:root.phone:not(.tv)) .dialog-layer.sheet-on-phone .dialog {
    width: 100%;
    max-width: 560px;
    max-height: calc(100vh - max(16px, var(--safe-area-top, 0px)));
    border-radius: var(--sheet-radius-top, 14px) var(--sheet-radius-top, 14px) 0 0;
    border-bottom: 0;
    padding: 10px max(16px, var(--safe-area-right, 0px)) max(16px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) max(16px, var(--safe-area-left, 0px));
  }
  @supports (height: 100dvh) {
    :global(:root.phone:not(.tv)) .dialog-layer.sheet-on-phone .dialog {
      max-height: calc(100dvh - max(16px, var(--safe-area-top, 0px)));
    }
  }
  :global(:root.phone:not(.tv)) .dialog-layer.sheet-on-phone .dialog.padless {
    padding: 0 0 max(var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px));
  }
  :global(:root.phone:not(.tv)) .dialog :global(.dialog-actions) {
    display: grid !important;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    gap: 8px !important;
  }
  :global(:root.phone:not(.tv)) .dialog :global(.dialog-actions .ui-btn) {
    --ui-btn-height: 44px;
    --ui-btn-px: 14px;
    --ui-btn-font-size: 14px;
    min-height: 44px;
    height: auto;
    padding-top: 10px;
    padding-bottom: 10px;
  }
  :global(:root.phone:not(.tv):not(.gamepad-nav)) .dialog :global(.ui-btn:focus) {
    outline: none !important;
    box-shadow: none !important;
  }
</style>
