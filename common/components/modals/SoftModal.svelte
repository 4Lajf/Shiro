<script>
  import { modal } from '@/modules/navigation.js'

  export let id
  export let showModal
  export let shouldRender = false
  export let close
  export let css = ''
  export let innerCss = ''
  /** 'scroll' (default) always reserves the scrollbar track; 'auto' shows it only when the content overflows, for a shell that is as tall
   *  as its content (OverridesModal), where a reserved track is an empty gutter. TorrentResults finds its scroller by `.overflow-y-scroll`,
   *  so the default stays. */
  export let overflowY = 'scroll'

  function handleKeydown(event) {
    if (!showModal || event.key !== 'Escape' || !modal.focused || modal.focused !== id) return
    const target = event.target
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
      target.blur()
      event.preventDefault()
    } else close()
  }
</script>

<svelte:window on:keydown={handleKeydown} />

<div class='modal-soft position-absolute d-flex align-items-center justify-content-center z-50 w-full h-full {css}' class:hide={!showModal} class:show={showModal} id={`${id}_modal`}>
  <div class='modal-soft-dialog d-flex align-items-center justify-content-center pt-md-wh-40 {innerCss}' tabindex='-1' role='button' class:hide={!showModal} class:show={showModal} on:pointerdown|self={close}>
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
  .modal-soft-dialog:focus-visible {
    box-shadow: unset !important;
  }
</style>