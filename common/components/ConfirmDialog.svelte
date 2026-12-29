<script>
  // App-wide confirmation dialog: replaces Electron/Chromium's native `window.confirm` with Shiro's own
  // dialog matching DeleteFilesDialog and DownloadFolderDialog.
  import { confirmDialog, resolveConfirm } from '@/modules/confirmDialog.js'
  import { modal } from '@/modules/navigation.js'
  import { focusFirst } from '@/modules/lib/dialogActions.js'
  import DialogShell from '@/components/DialogShell.svelte'

  // Back (Android, mouse back button) closes the dialog through the modal store as a cancel.
  $: if ($confirmDialog && !$modal[modal.CONFIRM_DIALOG]) {
    resolveConfirm(false)
  }

  // Escape cancels this dialog only: caught in capture phase before underlying modals or menus hear it.
  function onKey (/** @type {KeyboardEvent} */ e) {
    if ($confirmDialog && e.key === 'Escape') {
      e.stopImmediatePropagation()
      e.preventDefault()
      resolveConfirm(false)
    }
  }
</script>

<svelte:window on:keydown|capture={onKey} />
{#if $confirmDialog}
  <DialogShell
    modalShow={true}
    zIndex={100001}
    ariaLabel={$confirmDialog.title}
    scrimLabel={$confirmDialog.cancelLabel}
    onScrimClick={() => resolveConfirm(false)}
  >
    <div class='font-size-18 font-weight-semi-bold mb-10 dialog-title'>{$confirmDialog.title}</div>
    {#if $confirmDialog.messageParts?.length}
      <div class='text-muted font-size-14 dialog-body'>
        {#each $confirmDialog.messageParts as part}{#if part.bold}<strong class='text-white font-weight-bold'>{part.text}</strong>{:else}{part.text}{/if}{/each}
      </div>
    {:else if $confirmDialog.message}
      <div class='text-muted font-size-14 dialog-body'>{$confirmDialog.message}</div>
    {/if}
    {#if $confirmDialog.detail}
      <div class='text-muted font-size-13 mt-10 dialog-body'>{$confirmDialog.detail}</div>
    {/if}
    <div class='dialog-actions d-flex justify-content-end align-items-center flex-wrap mt-20 gap-10'>
      <button type='button' class='ui-btn ui-btn-quiet' on:click={() => resolveConfirm(false)} use:focusFirst>{$confirmDialog.cancelLabel}</button>
      {#if $confirmDialog.mode === 'choice' && $confirmDialog.secondaryLabel}
        <button type='button' class='ui-btn ui-btn-quiet' on:click={() => resolveConfirm('secondary')}>{$confirmDialog.secondaryLabel}</button>
      {/if}
      <button type='button' class='ui-btn' class:ui-btn-danger={$confirmDialog.danger} class:ui-btn-primary={!$confirmDialog.danger} on:click={() => resolveConfirm($confirmDialog.mode === 'choice' ? 'primary' : true)}>{$confirmDialog.confirmLabel}</button>
    </div>
  </DialogShell>
{/if}
