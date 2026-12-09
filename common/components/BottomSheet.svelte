<script>
  import { onDestroy, tick } from 'svelte'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { escapePopover, closedPopover } from '@/modules/lib/popover.js'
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
  /** @type {HTMLElement | null} */
  let sheetEl = null
  /** @type {Element | null} */
  let openerEl = null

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
    dragging = false
    onClose?.()
  }

  function sheetSlideOut (node) {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return { duration: 0 }
    }
    const startY = dragOffsetY
    const endY = Math.max(node.offsetHeight || 240, startY + 120)
    return {
      duration: 150,
      css: (t) => {
        const u = 1 - t
        const y = startY + (endY - startY) * (u * u)
        return `transform: translateY(${Math.round(y)}px); opacity: ${t};`
      }
    }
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
    if (dragOffsetY > 72) {
      close()
      // If the parent refused close (e.g. a busy delete sheet), snap back cleanly instead of sticking mid-air.
      tick().then(() => { if (open) dragOffsetY = 0 })
    } else {
      dragOffsetY = 0
    }
  }

  function onKeydown (e) {
    if (!open) return
    if (e.key === 'Escape') {
      if (escapePopover()) return
      e.stopPropagation()
      close()
      return
    }
    if (e.key === 'Tab' && sheetEl) {
      const focusables = [...sheetEl.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        .filter((el) => el instanceof HTMLElement && el.offsetParent !== null)
      if (!focusables.length) {
        e.preventDefault()
        sheetEl.focus()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === sheetEl)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }

  $: if (typeof window !== 'undefined') {
    if (open && !unregBack) {
      openerEl = document.activeElement && document.activeElement !== document.body ? document.activeElement : null
      unregBack = registerBackOverlay(() => { close(); return true })
      window.addEventListener('keydown', onKeydown)
      tick().then(() => {
        if (open && sheetEl && !sheetEl.contains(document.activeElement)) {
          sheetEl.focus({ preventScroll: true })
        }
      })
    } else if (!open && unregBack) {
      unregBack()
      unregBack = null
      window.removeEventListener('keydown', onKeydown)
      const prev = openerEl
      openerEl = null
      tick().then(() => {
        dragOffsetY = 0
        dragging = false
        // Do not yank focus back behind a modal or drawer that this sheet just opened (e.g. Pick random anime).
        const hasOverlay = typeof document !== 'undefined' && !!document.querySelector('.modal.show, .details-drawer-layer')
        if (!hasOverlay && prev instanceof HTMLElement && prev.isConnected) prev.focus({ preventScroll: true })
      })
    }
  }

  onDestroy(() => {
    if (unregBack) { unregBack(); unregBack = null }
    if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeydown)
    const prev = openerEl
    openerEl = null
    if (prev instanceof HTMLElement && prev.isConnected) {
      const hasOverlay = typeof document !== 'undefined' && !!document.querySelector('.modal.show, .details-drawer-layer')
      if (!hasOverlay) prev.focus({ preventScroll: true })
    }
  })
</script>

{#if open}
  <div class='bs-layer' use:portal>
    <button
      type='button'
      class='bs-scrim not-reactive'
      aria-label='Close sheet'
      in:fadeIn={{ y: 0, startScale: 1, duration: 180 }}
      out:fadeOut={{ y: 0, endScale: 1, duration: 140 }}
      on:click={(e) => { if (!closedPopover(e)) close() }}
    ></button>
    <div
      bind:this={sheetEl}
      class='bs-sheet'
      class:bs-dragging={dragging}
      role='dialog'
      aria-modal='true'
      aria-label={ariaLabel || title || 'Sheet'}
      tabindex='-1'
      out:sheetSlideOut
      style='--bs-max-height: {maxHeight}; transform: translateY({dragOffsetY}px);'
    >
      <div
        class='bs-drag-zone'
        on:touchstart|passive={onHandleTouchStart}
        on:touchmove|passive={onHandleTouchMove}
        on:touchend={onHandleTouchEnd}
        on:touchcancel={onHandleTouchEnd}
      >
        <div
          class='bs-handle-hit'
          aria-hidden='true'
          on:click={(e) => { if (!closedPopover(e)) close() }}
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
      </div>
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
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 120;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
  }
  .bs-scrim {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    border: 0;
    padding: 0;
    background: rgba(0, 0, 0, 0.62);
    cursor: default;
  }
  .bs-sheet {
    position: relative;
    z-index: 1;
    width: 100%;
    max-width: 520px;
    margin: 0 auto;
    max-height: min(82vh, calc(100vh - max(var(--safe-area-top, 0px), 24px)));
    display: flex;
    flex-direction: column;
    background: var(--phone-sheet, var(--dark-color-light));
    border-radius: 1rem 1rem 0 0;
    box-shadow: inset 0 1px 0 var(--phone-hairline, hsla(var(--white-color-hsl), 0.07)), 0 -10px 30px rgba(0, 0, 0, 0.55);
    padding-left: max(0px, calc(var(--safe-area-left, 0px) - max(0px, 100vw - 520px) / 2));
    padding-right: max(0px, calc(max(var(--safe-area-right, 0px), var(--safe-area-navigation-right, 0px)) - max(0px, 100vw - 520px) / 2));
    padding-bottom: max(10px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px));
    transition: transform 0.24s cubic-bezier(0.32, 0.72, 0, 1);
    animation: bs-slide-up 0.2s cubic-bezier(0.32, 0.72, 0, 1);
    overflow: hidden;
    outline: none;
  }
  @supports (height: 100dvh) {
    .bs-sheet {
      max-height: min(var(--bs-max-height, 82dvh), calc(100dvh - max(var(--safe-area-top, 0px), 24px)));
    }
  }
  @media (max-height: 500px) and (orientation: landscape) {
    .bs-sheet {
      max-height: calc(100vh - max(var(--safe-area-top, 0px), 12px));
    }
    @supports (height: 100dvh) {
      .bs-sheet {
        max-height: calc(100dvh - max(var(--safe-area-top, 0px), 12px));
      }
    }
  }
  @keyframes bs-slide-up {
    from { transform: translateY(28px); opacity: 0.75; }
    to { transform: translateY(0); opacity: 1; }
  }
  @media (prefers-reduced-motion: reduce) {
    .bs-sheet {
      animation: none;
      transition: none;
    }
  }
  .bs-drag-zone {
    flex-shrink: 0;
    touch-action: none;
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
    border-radius: 0.4rem;
    background: hsla(var(--white-color-hsl), 0.24);
  }
  .bs-header {
    padding: 2px 16px 8px;
    flex-shrink: 0;
  }
  .bs-title {
    margin: 0;
    font-size: 17px;
    line-height: 24px;
    font-weight: 700;
    color: hsla(var(--white-color-hsl), 0.94);
  }
  .bs-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
    scrollbar-width: none;
    padding: 4px 16px 12px;
  }
  .bs-body::-webkit-scrollbar {
    display: none;
  }
  .bs-footer {
    flex-shrink: 0;
    padding: 10px 16px 4px;
    background: var(--phone-sheet, var(--dark-color-light));
  }
</style>
