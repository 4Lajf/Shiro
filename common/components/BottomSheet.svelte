<script>
  import { onDestroy } from 'svelte'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { fadeIn, fadeOut } from '@/modules/util.js'

  /** @type {boolean} */
  export let open = false
  /** @type {string} */
  export let title = ''
  /** @type {string} */
  export let ariaLabel = ''
  /** @type {string} */
  export let maxHeight = '82dvh'
  /** @type {() => void} */
  export let onClose = () => { open = false }

  let dragStartY = 0
  let dragOffsetY = 0
  let dragging = false
  let unregBack = null

  function portal (node) {
    if (typeof document !== 'undefined' && node.parentNode !== document.body) {
      document.body.appendChild(node)
    }
    return {
      destroy () {
        node.parentNode?.removeChild(node)
      }
    }
  }

  function close () {
    dragOffsetY = 0
    dragging = false
    onClose?.()
  }

  function onHandleTouchStart (e) {
    if (!e.touches?.length) return
    dragStartY = e.touches[0].clientY
    dragOffsetY = 0
    dragging = true
  }

  function onHandleTouchMove (e) {
    if (!dragging || !e.touches?.length) return
    const dy = e.touches[0].clientY - dragStartY
    dragOffsetY = dy > 0 ? dy : 0
  }

  function onHandleTouchEnd () {
    if (!dragging) return
    dragging = false
    if (dragOffsetY > 72) close()
    else dragOffsetY = 0
  }

  function onKeydown (e) {
    if (open && e.key === 'Escape') {
      e.stopPropagation()
      close()
    }
  }

  $: if (typeof window !== 'undefined') {
    if (open && !unregBack) {
      unregBack = registerBackOverlay(() => { close(); return true })
      window.addEventListener('keydown', onKeydown)
    } else if (!open && unregBack) {
      unregBack()
      unregBack = null
      window.removeEventListener('keydown', onKeydown)
      dragOffsetY = 0
      dragging = false
    }
  }

  onDestroy(() => {
    if (unregBack) { unregBack(); unregBack = null }
    if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeydown)
  })
</script>

{#if open}
  <div class='bs-layer' use:portal>
    <button
      type='button'
      class='bs-scrim'
      aria-label='Close sheet'
      in:fadeIn={{ y: 0, startScale: 1, duration: 180 }}
      out:fadeOut={{ y: 0, endScale: 1, duration: 140 }}
      on:click={close}
    ></button>
    <div
      class='bs-sheet'
      class:bs-dragging={dragging}
      role='dialog'
      aria-modal='true'
      aria-label={ariaLabel || title || 'Sheet'}
      style='--bs-max-height: {maxHeight}; transform: translateY({dragOffsetY}px);'
    >
      <div
        class='bs-handle-hit'
        role='button'
        tabindex='-1'
        aria-label='Drag down to close'
        on:touchstart|passive={onHandleTouchStart}
        on:touchmove|passive={onHandleTouchMove}
        on:touchend={onHandleTouchEnd}
        on:touchcancel={onHandleTouchEnd}
        on:click={close}
      >
        <div class='bs-handle'></div>
      </div>
      {#if title || $$slots.header}
        <div class='bs-header'>
          {#if $$slots.header}
            <slot name='header' {close} />
          {:else}
            <h3 class='bs-title'>{title}</h3>
          {/if}
        </div>
      {/if}
      <div class='bs-body'>
        <slot {close} />
      </div>
      {#if $$slots.footer}
        <div class='bs-footer'>
          <slot name='footer' {close} />
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .bs-layer {
    position: fixed;
    inset: 0;
    z-index: 120;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
  }
  .bs-scrim {
    position: absolute;
    inset: 0;
    border: 0;
    padding: 0;
    background: rgba(0, 0, 0, 0.62);
    cursor: default;
  }
  .bs-sheet {
    position: relative;
    z-index: 1;
    width: 100%;
    max-height: min(var(--bs-max-height, 82dvh), calc(100dvh - max(var(--safe-area-top, 0px), 24px)));
    display: flex;
    flex-direction: column;
    background: var(--phone-sheet, hsl(220, 10%, 13%));
    border-top: 1px solid hsla(0, 0%, 100%, 0.09);
    border-radius: 20px 20px 0 0;
    box-shadow: 0 -12px 36px rgba(0, 0, 0, 0.55);
    padding-bottom: max(12px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px));
    transition: transform 0.24s cubic-bezier(0.32, 0.72, 0, 1);
    overflow: hidden;
  }
  .bs-sheet.bs-dragging {
    transition: none;
  }
  .bs-handle-hit {
    width: 100%;
    padding: 10px 0 8px;
    display: flex;
    justify-content: center;
    align-items: center;
    flex-shrink: 0;
    touch-action: none;
    cursor: grab;
  }
  .bs-handle {
    width: 38px;
    height: 4px;
    border-radius: 999px;
    background: hsla(0, 0%, 100%, 0.24);
  }
  .bs-header {
    padding: 2px 16px 12px;
    flex-shrink: 0;
    border-bottom: 1px solid var(--phone-hairline, hsla(0, 0%, 100%, 0.06));
  }
  .bs-title {
    margin: 0;
    font-size: 18px;
    line-height: 24px;
    font-weight: 800;
    color: hsla(0, 0%, 100%, 0.94);
  }
  .bs-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
    padding: 12px 16px;
  }
  .bs-footer {
    flex-shrink: 0;
    padding: 10px 16px 4px;
    border-top: 1px solid var(--phone-hairline, hsla(0, 0%, 100%, 0.06));
    background: var(--phone-sheet, hsl(220, 10%, 13%));
  }
</style>
