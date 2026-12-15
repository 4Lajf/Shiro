<script>
  import { onDestroy } from 'svelte'
  import { Heart, ExternalLink } from 'lucide-svelte'
  import { forkNoticeDialog, closeForkNotice } from '@/modules/forkNotice.js'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { focusFirst } from '@/modules/lib/dialogActions.js'
  import DialogShell from '@/components/DialogShell.svelte'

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
  <DialogShell
    modalShow={true}
    maxWidth='44rem'
    zIndex={100001}
    ariaLabel={$forkNoticeDialog.title}
    scrimLabel={$forkNoticeDialog.close}
    onScrimClick={closeForkNotice}
  >
    <div class='fork-head'>
      <span class='fork-icon' aria-hidden='true'><Heart size='18' strokeWidth='2.2' /></span>
      <h3 class='fork-title dialog-title'>{$forkNoticeDialog.title}</h3>
    </div>
    <p class='fork-body dialog-body'>{$forkNoticeDialog.text}</p>
    <div class='fork-actions dialog-actions'>
      <button type='button' class='dialog-btn dialog-btn-cancel' on:click={closeForkNotice} use:focusFirst>
        {$forkNoticeDialog.close}
      </button>
      <button type='button' class='dialog-btn dialog-btn-primary fork-btn-support' on:click={handleSupport}>
        <span>{$forkNoticeDialog.support}</span>
        <ExternalLink size='14' strokeWidth='2.3' />
      </button>
    </div>
  </DialogShell>
{/if}

<style>
  .fork-head {
    display: flex;
    align-items: center;
    gap: 1rem;
    margin-bottom: 1.1rem;
  }
  .fork-icon {
    width: 3.4rem;
    height: 3.4rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.9);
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
  }
  .fork-body {
    margin: 0;
    font-size: 1.38rem;
    line-height: 1.5;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.66));
  }
  .fork-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 0.8rem;
    margin-top: 1.8rem;
  }
  .fork-btn-support {
    gap: 0.6rem;
    background: hsl(var(--white-color-hsl));
    color: hsl(var(--dark-color-hsl));
    font-weight: 700;
  }
  .fork-btn-support:hover:not(:disabled) {
    background: hsla(var(--white-color-hsl), 0.88);
    color: hsl(var(--dark-color-hsl));
  }
  :global(:root.tv) .fork-btn-support,
  :global(:root.gamepad-nav) .fork-btn-support {
    background: var(--tv-primary-rest-bg, rgba(255, 255, 255, 0.22));
    color: #ffffff;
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
</style>
