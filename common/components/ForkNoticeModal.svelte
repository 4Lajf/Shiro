<script>
  import { onDestroy } from 'svelte'
  import { Heart, ExternalLink } from 'lucide-svelte'
  import { forkNoticeDialog, closeForkNotice } from '@/modules/forkNotice.js'
  import { registerBackOverlay } from '@/modules/navigation.js'

  let unregBack = null
  $: if ($forkNoticeDialog) {
    if (!unregBack) {
      unregBack = registerBackOverlay(() => {
        if (!$forkNoticeDialog) return false
        closeForkNotice()
        return true
      })
    }
  } else if (unregBack) {
    unregBack()
    unregBack = null
  }
  onDestroy(() => {
    unregBack?.()
    unregBack = null
  })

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

  function focusFirst (node) {
    requestAnimationFrame(() => {
      if (node.isConnected) node.focus({ preventScroll: true })
    })
  }

  function onKey (/** @type {KeyboardEvent} */ e) {
    if ($forkNoticeDialog && e.key === 'Escape') {
      e.stopImmediatePropagation()
      e.preventDefault()
      closeForkNotice()
    }
  }

  function handleSupport () {
    const fn = $forkNoticeDialog?.onSupport
    closeForkNotice()
    fn?.()
  }
</script>

<svelte:window on:keydown|capture={onKey} />
{#if $forkNoticeDialog}
  <div class='fork-layer modal show' use:portal>
    <button type='button' class='fork-scrim' tabindex='-1' aria-label={$forkNoticeDialog.close} on:click={closeForkNotice}></button>
    <div class='fork-dialog' role='dialog' aria-modal='true' aria-label={$forkNoticeDialog.title}>
      <div class='fork-head'>
        <span class='fork-icon' aria-hidden='true'><Heart size='18' strokeWidth='2.2' /></span>
        <h3 class='fork-title'>{$forkNoticeDialog.title}</h3>
      </div>
      <p class='fork-body'>{$forkNoticeDialog.text}</p>
      <div class='fork-actions'>
        <button type='button' class='fork-btn fork-btn-secondary' on:click={closeForkNotice} use:focusFirst>
          {$forkNoticeDialog.close}
        </button>
        <button type='button' class='fork-btn fork-btn-primary' on:click={handleSupport}>
          <span>{$forkNoticeDialog.support}</span>
          <ExternalLink size='14' strokeWidth='2.3' />
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .fork-layer.modal.show {
    background: none;
    transition: none;
    overflow: visible;
  }
  .fork-layer {
    position: fixed;
    inset: 0;
    z-index: 100001;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1.6rem;
  }
  .fork-scrim {
    position: absolute;
    inset: 0;
    border: 0;
    padding: 0;
    background: rgba(0, 0, 0, 0.62);
    scale: 1 !important;
  }
  .fork-dialog {
    position: relative;
    width: min(44rem, calc(100vw - 3.2rem));
    max-height: calc(100vh - 6rem);
    overflow-y: auto;
    padding: 2rem;
    background: var(--dark-color-light, #202327);
    border: 0;
    border-radius: 0.4rem;
    box-shadow: 0 1.4rem 3.8rem rgba(0, 0, 0, 0.62);
    color: hsla(0, 0%, 100%, 0.92);
  }
  .fork-head {
    display: flex;
    align-items: center;
    gap: 1rem;
    margin-bottom: 1.1rem;
  }
  .fork-icon {
    width: 3.4rem;
    height: 3.4rem;
    border-radius: 0.4rem;
    background: var(--dark-color-very-light, #25282d);
    color: hsla(0, 0%, 100%, 0.9);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .fork-title {
    margin: 0;
    font-size: 1.75rem;
    font-weight: 700;
    line-height: 1.25;
    color: #fff;
  }
  .fork-body {
    margin: 0;
    font-size: 1.38rem;
    line-height: 1.5;
    color: var(--dm-muted-text-color, hsla(0, 0%, 100%, 0.66));
  }
  .fork-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 0.8rem;
    margin-top: 1.8rem;
  }
  .fork-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.6rem;
    height: max(3.4rem, var(--button-height, 3.4rem));
    padding: 0 1.4rem;
    border: 0;
    border-radius: 0.4rem;
    font-size: 1.3rem;
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.14s ease, opacity 0.14s ease;
  }
  .fork-btn:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }
  .fork-btn-secondary {
    background: var(--dark-color-very-light, #25282d);
    color: hsla(0, 0%, 100%, 0.88);
  }
  .fork-btn-secondary:hover {
    background: var(--gray-color-light, #3a3d44);
    color: #fff;
  }
  .fork-btn-primary {
    background: #ffffff;
    color: var(--dark-color, #111417);
  }
  .fork-btn-primary:hover {
    opacity: 0.9;
  }

  :global(:root.phone) .fork-dialog {
    width: calc(100vw - 28px);
    padding: 16px;
  }
  :global(:root.phone) .fork-icon {
    width: 32px;
    height: 32px;
  }
  :global(:root.phone) .fork-title {
    font-size: 16px;
  }
  :global(:root.phone) .fork-body {
    font-size: 13px;
    line-height: 1.45;
  }
  :global(:root.phone) .fork-actions {
    margin-top: 14px;
    gap: 8px;
  }
  :global(:root.phone) .fork-btn {
    height: 34px;
    min-height: 34px;
    padding: 0 12px;
    font-size: 13px;
  }
</style>
