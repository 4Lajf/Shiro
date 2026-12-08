<script>
  import { tick } from 'svelte'
  import { modal } from '@/modules/navigation.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { windowControls, windowFocusKeeper } from '@/modules/lib/windowFocus.js'

  export let id
  export let showModal
  export let shouldRender = false
  export let close
  export let css = ''
  export let innerCss = ''
  /** 'scroll' (default) always reserves the scrollbar track; 'auto' shows it only when the content overflows, for a shell that is as tall
   *  as its content (OverridesModal), where a reserved track is an empty gutter. ReleaseSearch finds its scroller by `.overflow-y-scroll`,
   *  so the default stays. */
  export let overflowY = 'scroll'

  function handleKeydown(event) {
    if (!showModal || event.key !== 'Escape' || document.fullscreenElement || !modal.focused || modal.focused !== id) return
    const target = event.target
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
      target.blur()
      event.preventDefault()
    } else close()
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
    controls: windowControls,
    later: (fn, ms) => tick().then(() => setTimeout(fn, ms))
  })
  $: openChanged(!!showModal)
</script>

<svelte:window on:keydown={handleKeydown} />

<div class='modal-soft position-absolute d-flex align-items-center justify-content-center z-50 w-full h-full {css}' class:hide={!showModal} class:show={showModal} id={`${id}_modal`}>
  <div bind:this={dialogEl} class='modal-soft-dialog d-flex align-items-center justify-content-center pt-md-wh-40 {innerCss}' tabindex='-1' role='button' class:hide={!showModal} class:show={showModal} class:under-titlebar={!SUPPORTS.isAndroid} on:pointerdown|self={close}>
    <div class='overflow-hidden d-flex flex-column {overflowY === 'auto' ? 'overflow-y-auto' : 'overflow-y-scroll'} {$$restProps.class}'>
      {#if showModal || shouldRender}
        <slot />
      {/if}
    </div>
  </div>
</div>

<style>
  .modal-soft {
    background-color: hsla(var(--black-color-hsl), 0.85);
    transition: opacity .2s ease-in-out, visibility .2s ease-in-out;
  }
  .modal-soft.show {
    visibility: visible;
    opacity: 1;
  }
  .modal-soft.hide {
    visibility: hidden;
    opacity: 0;
  }
  .modal-soft-dialog {
    width: 100%;
    height: 100%;
    transition: transform .2s ease-in-out;
    transform-origin: bottom center;
  }
  /* Non-none transform while open breaks native <select> popups in Chromium/Electron */
  .modal-soft-dialog.show {
    transform: none;
  }
  .modal-soft-dialog.hide {
    transform: scale(0.95);
  }
  /* Below the medium size the window has no top padding (pt-md-wh-40), so on a desktop its header sat under the app's 28 px title
     bar and its window buttons, which covered the close button (release window at 375 and 600 px wide, 20 Nov look). */
  @media (max-width: 768px) and (pointer: fine), (max-height: 768px) and (pointer: fine) {
    .modal-soft-dialog.under-titlebar {
      padding-top: 28px; /* Menubar.svelte's .navbar height */
    }
  }
  .modal-soft-dialog:focus-visible {
    box-shadow: unset !important;
    outline: none;
  }
  /* On phone, DetailsModal (.modal-full) sits at z-index 90 above Bottombar (80); SoftModal (TorrentModal, Overrides, Profiles, etc.) must stack above it. */
  :global(:root.phone) .modal-soft {
    z-index: 100 !important;
  }
</style>