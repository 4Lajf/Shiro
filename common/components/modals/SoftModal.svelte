<script>
  import { tick, onDestroy } from 'svelte'
  import { page, modal } from '@/modules/navigation.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { prefersReducedMotion } from '@/modules/motion.js'
  import { windowControls, windowFocusKeeper } from '@/modules/lib/windowFocus.js'
  import { openedByKeys } from '@/modules/lib/contextMenu.js'
  import { closedPopover } from '@/modules/lib/popover.js'

  export let id
  export let showModal
  export let shouldRender = false
  export let close
  export let css = ''
  export let innerCss = ''
  export let sheetOnPhone = false
  export let isKit = false
  /** 'scroll' (default) always reserves the scrollbar track; 'auto' shows it only when the content overflows, for a shell that is as tall
   *  as its content (OverridesModal), where a reserved track is an empty gutter. ReleaseSearch finds its scroller by `.overflow-y-scroll`,
   *  so the default stays. */
  export let overflowY = 'scroll'

  // Keep slot content mounted through the close transition so modals fade/slide out smoothly instead of vanishing on frame 0.
  let renderOpen = !!showModal
  let closeTimer = null
  $: instantHideForPlayer = !showModal && $page === page.PLAYER
  $: if (showModal) {
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null }
    renderOpen = true
  } else if (renderOpen) {
    if (closeTimer) clearTimeout(closeTimer)
    const delay = (prefersReducedMotion() || SUPPORTS.isTV || $page === page.PLAYER) ? 0 : ($phoneLayout ? 210 : 210)
    if (delay === 0) {
      renderOpen = false
    } else {
      closeTimer = setTimeout(() => {
        renderOpen = false
        closeTimer = null
      }, delay)
    }
  }
  onDestroy(() => {
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null }
  })

  function handleKeydown(event) {
    if (!showModal || event.defaultPrevented || event.key !== 'Escape' || document.fullscreenElement || !modal.focused || modal.focused !== id) return
    const target = event.target
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
      target.blur()
      event.preventDefault()
    } else {
      event.preventDefault()
      close()
    }
  }

  // A finger beside the window closes it when it lifts, not when it lands: the rest of the tap went on to what was under the window.
  let touchedBeside = false
  function pressedBeside (event) {
    touchedBeside = event.pointerType === 'touch'
    if (!touchedBeside) close()
  }
  function clickedBeside (event) {
    const closes = touchedBeside && showModal && !closedPopover(event)
    touchedBeside = false
    if (closes) close()
  }

  // The focus moves into the window when it opens and goes back where it was when it closes, so the arrow keys (click.js, which
  // stays inside the open window) start in it, never on the page behind (the release window opened with Watch Now: arrows walk of
  // 20 Nov, item p2-2-49-walk-rest). A control the window focuses itself (an input with autofocus) keeps the focus.
  // How, and why the retries: windowFocus.js windowFocusKeeper (tested: scripts/window-focus-selftest.mjs).
  let dialogEl
  const openChanged = windowFocusKeeper({
    active: () => (document.activeElement === document.body ? null : document.activeElement),
    frame: () => dialogEl,
    isOpen: () => !!showModal,
    controls: (el) => ($phoneLayout && !openedByKeys() ? [] : windowControls(el)),
    later: (fn, ms) => tick().then(() => setTimeout(fn, ms))
  })
  $: openChanged(!!showModal)
</script>

<svelte:window on:keydown={handleKeydown} />

<!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
<div class='modal-soft position-absolute d-flex align-items-center justify-content-center z-50 w-full h-full {css}' class:sheet-on-phone={sheetOnPhone} class:is-kit={isKit} class:hide={!showModal} class:show={showModal} class:instant-hide={instantHideForPlayer} id={`${id}_modal`}>
  <div bind:this={dialogEl} class='modal-soft-dialog d-flex align-items-center justify-content-center pt-md-wh-40 {innerCss}' tabindex='-1' class:hide={!showModal} class:show={showModal} class:instant-hide={instantHideForPlayer} class:under-titlebar={!SUPPORTS.isAndroid} on:pointerdown={(e) => { if (e.target === e.currentTarget) pressedBeside(e); else touchedBeside = false }} on:click|self={clickedBeside}>
    <div class='overflow-hidden d-flex flex-column {overflowY === 'auto' ? 'overflow-y-auto' : 'overflow-y-scroll'} {$$restProps.class}' role='dialog' aria-modal={showModal ? 'true' : undefined}>
      {#if sheetOnPhone}
        <div class='soft-sheet-handle' aria-hidden='true'><span class='soft-sheet-handle-pill'></span></div>
      {/if}
      {#if renderOpen || shouldRender}
        <slot />
      {/if}
    </div>
  </div>
</div>

<style>
  .modal-soft {
    top: 0;
    left: 0;
    background-color: var(--surface-scrim, hsla(var(--black-color-hsl), 0.72));
    transition: opacity .2s cubic-bezier(0.22, 1, 0.36, 1), visibility .2s linear;
  }
  .modal-soft.show {
    visibility: visible;
    opacity: 1;
  }
  .modal-soft.hide {
    visibility: hidden;
    opacity: 0;
    pointer-events: none;
  }
  .modal-soft-dialog {
    width: 100%;
    height: 100%;
    transition: transform .2s cubic-bezier(0.22, 1, 0.36, 1);
    transform-origin: center center;
  }
  /* Non-none transform while open breaks native <select> popups in Chromium/Electron */
  .modal-soft-dialog.show {
    transform: none;
  }
  .modal-soft-dialog.hide {
    transform: scale(0.96) translate3d(0, 0.6rem, 0);
  }
  /* Phone: rise up smoothly like a native modal sheet instead of shrinking toward the center. */
  :global(:root.phone) .modal-soft {
    transition: opacity var(--phone-in, 240ms) var(--phone-ease, cubic-bezier(0.32, 0.72, 0, 1)), visibility var(--phone-out, 190ms) linear;
  }
  :global(:root.phone) .modal-soft-dialog {
    transition: transform var(--phone-in, 240ms) var(--phone-ease, cubic-bezier(0.32, 0.72, 0, 1));
  }
  :global(:root.phone) .modal-soft-dialog.hide {
    transition: transform var(--phone-out, 190ms) var(--phone-ease-out, cubic-bezier(0.4, 0, 1, 1));
    transform: translate3d(0, 20px, 0);
  }
  /* Android TV (R256): instant modal open/close without opacity or scale fade. */
  :global(:root.tv) .modal-soft,
  :global(:root.tv) .modal-soft-dialog {
    transition: none !important;
    animation: none !important;
  }
  :global(:root.tv) .modal-soft-dialog.hide {
    transform: none !important;
  }
  .modal-soft.instant-hide,
  .modal-soft-dialog.instant-hide,
  :global(:root.phone) .modal-soft.instant-hide,
  :global(:root.phone) .modal-soft-dialog.instant-hide {
    transition: none !important;
    animation: none !important;
    opacity: 0 !important;
    visibility: hidden !important;
  }
  @media (prefers-reduced-motion: reduce) {
    .modal-soft,
    .modal-soft-dialog,
    :global(:root.phone) .modal-soft,
    :global(:root.phone) .modal-soft-dialog {
      transition: none !important;
      transform: none !important;
    }
  }
  /* Below the medium size the window has no top padding (pt-md-wh-40), so on a desktop its header sat under the app's 28 px title
     bar and its window buttons, which covered the close button (release window at 375 and 600 px wide, 20 Nov look). */
  @media (max-width: 768px) and (pointer: fine), (max-height: 768px) and (pointer: fine) {
    .modal-soft-dialog.under-titlebar {
      padding-top: var(--titlebar-height, 28px);
    }
  }
  .modal-soft-dialog:focus-visible {
    box-shadow: unset !important;
    outline: none;
  }
  /* On phone, DetailsModal (.modal-full) sits at z-index 90 above Bottombar (80); SoftModal (TorrentModal, Overrides, Profiles, etc.) must stack above it and span the full viewport so the scrim covers the bottom bar too. */
  :global(:root.phone) .modal-soft:not(.is-kit) {
    position: fixed !important;
    top: 0 !important;
    right: 0 !important;
    bottom: 0 !important;
    left: 0 !important;
    width: 100% !important;
    height: 100% !important;
    align-items: stretch !important;
  }
  :global(:root.phone) .modal-soft:not(.is-kit):not(.z-105):not(.z-110) {
    z-index: 100 !important;
  }
  .soft-sheet-handle {
    display: none;
    justify-content: center;
    padding: 10px 0 4px;
    flex-shrink: 0;
  }
  .soft-sheet-handle-pill {
    width: 36px;
    height: 4px;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.22);
  }
  :global(:root.phone:not(.tv)) .modal-soft.sheet-on-phone .soft-sheet-handle {
    display: flex;
  }
  :global(:root.phone:not(.tv)) .modal-soft.sheet-on-phone .modal-soft-dialog {
    height: 100% !important;
    flex: 1 1 auto !important;
    align-self: stretch !important;
    align-items: flex-end !important;
    padding-top: max(16px, var(--safe-area-top, 0px), var(--phone-top-clearance, 0px)) !important;
  }
</style>