<script>
  import { onDestroy, tick } from 'svelte'
  import { modal, registerBackOverlay } from '@/modules/navigation.js'
  import { openWindow } from '@/modules/lib/dpadNavigate.js'
  import { isElementShown } from '@/modules/lib/windowFocus.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { prefersReducedMotion } from '@/modules/motion.js'
  import { escapePopover, closedPopover } from '@/modules/lib/popover.js'
  import { portal } from '@/modules/lib/contextMenu.js'
  import { createDragDismiss, dragBackdropOpacity } from '@/modules/lib/dragDismiss.js'
  import { scrollFade } from '@/modules/lib/scrollFade.js'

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

  let rendered = false
  let shown = false
  let lastOpen = false
  /** @type {HTMLElement | null} */
  let sheetEl = null
  /** @type {Element | null} */
  let openerEl = null
  let openRaf = 0
  let closeTimer = null

  let dragOffsetY = 0
  let dragging = false
  let unregBack = null
  let pressStartedOnScrim = false

  function close () {
    dragging = false
    onClose?.()
  }

  async function handleOpen () {
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null }
    if (openRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(openRaf); openRaf = 0 }
    dragOffsetY = 0
    dragging = false
    sheetDrag.reset()
    rendered = true
    if (typeof window !== 'undefined' && !unregBack) {
      openerEl = document.activeElement && document.activeElement !== document.body ? document.activeElement : null
      unregBack = registerBackOverlay(() => {
        const topWin = openWindow()
        if (topWin && sheetEl && !sheetEl.contains(topWin)) return false
        close()
        return true
      })
      window.addEventListener('keydown', onEscapeCapture, true)
      window.addEventListener('keydown', onKeydown)
    }
    if (prefersReducedMotion() || SUPPORTS.isTV || typeof requestAnimationFrame !== 'function') {
      shown = true
      await tick()
      if (open && sheetEl && !sheetEl.contains(document.activeElement)) {
        sheetEl.focus({ preventScroll: true })
      }
      return
    }
    await tick()
    if (!open) return
    if (sheetEl && !sheetEl.contains(document.activeElement)) {
      sheetEl.focus({ preventScroll: true })
    }
    void sheetEl?.offsetHeight
    openRaf = requestAnimationFrame(() => {
      openRaf = 0
      if (open) shown = true
    })
  }

  async function handleClose () {
    if (openRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(openRaf); openRaf = 0 }
    if (unregBack) {
      unregBack()
      unregBack = null
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', onEscapeCapture, true)
      window.removeEventListener('keydown', onKeydown)
    }
    const prev = openerEl
    openerEl = null
    dragging = false
    // Restore focus synchronously before any caller's tick().then(...) modal captures a soon-detached sheet button.
    let restored = false
    if (sheetEl?.contains(document.activeElement) && !hasCoveringOverlay(prev) && prev instanceof HTMLElement && prev.isConnected) {
      prev.focus({ preventScroll: true })
      restored = true
    }
    if (dragOffsetY > 0) {
      await tick()
      if (open) return
      void sheetEl?.offsetHeight
      dragOffsetY = 0
    }
    shown = false
    // Do not yank focus back behind a modal or drawer that this sheet just opened (e.g. Pick random anime),
    // while still restoring focus to an opener inside the details drawer (e.g. EpisodeContextMenu).
    tick().then(() => {
      if (!restored && !hasCoveringOverlay(prev) && prev instanceof HTMLElement && prev.isConnected) prev.focus({ preventScroll: true })
    })
    if (closeTimer) clearTimeout(closeTimer)
    const delay = (prefersReducedMotion() || SUPPORTS.isTV) ? 0 : 250
    if (delay === 0) {
      rendered = false
    } else {
      closeTimer = setTimeout(() => {
        closeTimer = null
        if (!open) rendered = false
      }, delay)
    }
  }

  const sheetDrag = createDragDismiss({
    onUpdate: (s) => { dragging = s.dragging; dragOffsetY = s.offsetY },
    onDismiss: () => {
      close()
      // If the parent refused close (e.g. a busy delete sheet), snap back cleanly instead of sticking mid-air.
      tick().then(() => { if (open) dragOffsetY = 0 })
    },
    onTapDismiss: (e) => {
      if (closedPopover(e)) return
      close()
    }
  })
  const onHandleTouchStart = sheetDrag.onTouchStart
  const onHandleTouchMove = sheetDrag.onTouchMove
  const onHandleTouchEnd = sheetDrag.onTouchEnd
  const onHandleClick = sheetDrag.onClick

  function onEscapeCapture (e) {
    if (!open || e.key !== 'Escape' || e.defaultPrevented) return
    const top = openWindow()
    if (top && top !== sheetEl && !sheetEl?.contains(top)) return
    if (escapePopover()) {
      e.preventDefault()
      e.stopImmediatePropagation()
      return
    }
    e.preventDefault()
    e.stopImmediatePropagation()
    close()
  }

  function onKeydown (e) {
    if (!open || e.defaultPrevented) return
    const top = openWindow()
    if (top && top !== sheetEl && !sheetEl?.contains(top)) return
    if (e.key === 'Tab' && sheetEl) {
      const focusables = [...sheetEl.querySelectorAll('button:not([disabled]):not([tabindex="-1"]), [href]:not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])')]
        .filter((el) => el instanceof HTMLElement && isElementShown(el))
      if (!focusables.length) {
        e.preventDefault()
        sheetEl.focus()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === sheetEl || !sheetEl.contains(document.activeElement))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (document.activeElement === last || !sheetEl.contains(document.activeElement))) {
        e.preventDefault()
        first.focus()
      }
    }
  }

  function hasCoveringOverlay (prev) {
    if (typeof document === 'undefined') return false
    return [...document.querySelectorAll('.modal.show, .modal-soft.show, .details-drawer-layer:not(.under-window)')]
      .some((el) => !(prev instanceof Node && el.contains(prev)))
  }

  $: scrimOpacity = dragBackdropOpacity(dragOffsetY)
  $: maxHeightVh = String(maxHeight || '82vh').replace(/([0-9.])[dsl]vh\b/g, '$1vh')

  $: if (open && ($modal[modal.UPDATE_PROMPT] || $modal[modal.MINIMIZE_PROMPT])) {
    close()
  }

  $: if (open !== lastOpen) {
    lastOpen = open
    if (open) handleOpen()
    else handleClose()
  }

  onDestroy(() => {
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null }
    if (openRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(openRaf); openRaf = 0 }
    if (unregBack) { unregBack(); unregBack = null }
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', onEscapeCapture, true)
      window.removeEventListener('keydown', onKeydown)
    }
    const prev = openerEl
    openerEl = null
    if (prev instanceof HTMLElement) {
      tick().then(() => {
        if (prev.isConnected && !hasCoveringOverlay(prev)) prev.focus({ preventScroll: true })
      })
    }
  })
</script>

{#if rendered}
  <div class='bs-layer' class:bs-open={shown} use:portal>
    <button
      type='button'
      class='bs-scrim not-reactive'
      class:bs-dragging={dragging}
      tabindex='-1'
      data-focus-keep-bg
      data-focus-tier='none'
      aria-label='Close sheet'
      style:opacity={dragOffsetY > 0 ? scrimOpacity : null}
      on:pointerdown={(e) => { pressStartedOnScrim = e.target === e.currentTarget }}
      on:click={(e) => {
        const fromScrim = pressStartedOnScrim
        pressStartedOnScrim = false
        if (fromScrim && !closedPopover(e)) close()
      }}
    ></button>
    <div
      bind:this={sheetEl}
      class='bs-sheet'
      class:bs-dragging={dragging}
      role='dialog'
      aria-modal={shown ? 'true' : undefined}
      aria-label={ariaLabel || title || 'Sheet'}
      tabindex='-1'
      data-focus-keep-bg
      style:--bs-max-height-vh={maxHeightVh}
      style:--bs-max-height={maxHeight}
      style:transform={dragOffsetY > 0 ? `translate3d(0, ${dragOffsetY}px, 0)` : null}
    >
      <div
        class='bs-drag-zone'
        on:touchstart|passive={onHandleTouchStart}
        on:touchmove|passive={onHandleTouchMove}
        on:touchend={onHandleTouchEnd}
        on:touchcancel={onHandleTouchEnd}
      >
        <button
          type='button'
          class='bs-handle-hit not-reactive'
          tabindex='-1'
          data-focus-tier='none'
          aria-label='Drag down to close'
          on:click={onHandleClick}
        >
          <span class='bs-handle' aria-hidden='true'></span>
        </button>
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
      <div class='bs-body-wrap'>
        <div class='bs-body' use:scrollFade={{ active: shown }}>
          <slot {close} />
        </div>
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
  .bs-layer:not(.bs-open) {
    pointer-events: none;
  }
  .bs-scrim {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    border: 0;
    padding: 0;
    background: var(--surface-scrim);
    cursor: default;
    opacity: 0;
    transition: opacity 220ms ease;
  }
  .bs-layer.bs-open .bs-scrim {
    opacity: 1;
  }
  .bs-layer:not(.bs-open) .bs-scrim {
    transition: opacity 180ms ease;
  }
  .bs-scrim.bs-dragging {
    transition: none;
  }
  .bs-sheet {
    position: relative;
    z-index: 1;
    width: 100%;
    max-width: 520px;
    margin: 0 auto;
    max-height: min(var(--bs-max-height-vh, 82vh), calc(100vh - max(var(--safe-area-top, 0px), 24px)));
    display: flex;
    flex-direction: column;
    background: var(--phone-sheet, var(--dark-color-light));
    border-radius: var(--sheet-radius-top, 14px) var(--sheet-radius-top, 14px) 0 0;
    box-shadow: inset 0 1px 0 var(--phone-hairline, hsla(var(--white-color-hsl), 0.07)), 0 -10px 30px hsla(var(--black-color-hsl), 0.55);
    padding-left: max(0px, calc(var(--safe-area-left, 0px) - max(0px, 100vw - 520px) / 2));
    padding-right: max(0px, calc(max(var(--safe-area-right, 0px), var(--safe-area-navigation-right, 0px)) - max(0px, 100vw - 520px) / 2));
    padding-bottom: max(10px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px));
    transform: translate3d(0, 100%, 0);
    transition: transform 320ms cubic-bezier(0.32, 0.72, 0, 1);
    overflow: hidden;
    outline: none;
  }
  :global(:root.tv) .bs-sheet:focus,
  :global(:root.gamepad-nav) .bs-sheet:focus {
    outline: none !important;
    box-shadow: none !important;
    background: var(--phone-sheet, var(--dark-color-light)) !important;
  }
  @supports (height: 100dvh) {
    .bs-sheet {
      max-height: min(var(--bs-max-height, 82dvh), calc(100dvh - max(var(--safe-area-top, 0px), 24px)));
    }
  }
  .bs-layer.bs-open .bs-sheet {
    transform: translate3d(0, 0, 0);
  }
  .bs-layer:not(.bs-open) .bs-sheet {
    transition: transform 220ms cubic-bezier(0.4, 0, 1, 1);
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
  .bs-drag-zone {
    flex-shrink: 0;
    touch-action: none;
  }
  .bs-sheet.bs-dragging {
    transition: none;
  }
  :global(:root.tv) .bs-sheet,
  :global(:root.tv) .bs-scrim {
    transition: none !important;
  }
  @media (prefers-reduced-motion: reduce) {
    .bs-sheet, .bs-scrim {
      transition: none !important;
    }
  }
  .bs-handle-hit {
    width: 100%;
    min-height: 36px;
    padding: 10px 0 8px;
    border: 0;
    background: transparent;
    display: flex;
    justify-content: center;
    align-items: center;
    flex-shrink: 0;
    touch-action: none;
    cursor: grab;
  }
  .bs-handle {
    display: block;
    width: var(--sheet-handle-width, 38px);
    height: var(--sheet-handle-height, 4px);
    border-radius: 999px;
    background: var(--sheet-handle-bg);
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
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.94);
  }
  .bs-body-wrap {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
  }
  .bs-body-wrap::before,
  .bs-body-wrap::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    z-index: 4;
    pointer-events: none;
    opacity: 0;
    transition: opacity 0.18s ease;
  }
  .bs-body-wrap::before {
    top: 0;
    height: min(36px, 16%);
    background: linear-gradient(
      0deg,
      hsla(var(--dark-color-light-hsl), 0) 0%,
      hsla(var(--dark-color-light-hsl), 0.35) 38%,
      hsla(var(--dark-color-light-hsl), 0.82) 76%,
      hsl(var(--dark-color-light-hsl)) 100%
    );
  }
  .bs-body-wrap::after {
    bottom: 0;
    height: min(52px, 20%);
    background: linear-gradient(
      180deg,
      hsla(var(--dark-color-light-hsl), 0) 0%,
      hsla(var(--dark-color-light-hsl), 0.35) 38%,
      hsla(var(--dark-color-light-hsl), 0.82) 76%,
      hsl(var(--dark-color-light-hsl)) 100%
    );
  }
  .bs-body-wrap[data-fade-top]::before,
  .bs-body-wrap[data-fade-bottom]::after {
    opacity: 1;
  }
  .bs-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
    scrollbar-width: none;
    scroll-padding-top: min(36px, 16%);
    scroll-padding-bottom: min(52px, 20%);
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
