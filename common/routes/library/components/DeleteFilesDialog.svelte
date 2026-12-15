<script>
  // The one question before files of several shows are deleted (space tools, owner 2026-11-10): what goes, how much space it
  // frees, and what stays. Replaces the system's own confirm window for this delete.
  import { onDestroy } from 'svelte'
  import { formatBytes } from '@/modules/library/storage.js'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { focusFirst } from '@/modules/lib/dialogActions.js'
  import BottomSheet from '@/components/BottomSheet.svelte'
  import DialogShell from '@/components/DialogShell.svelte'

  /** @type {Array<{ title: string, bytes: number }>} the shows, with what deleting frees for each */
  export let shows = []
  /** Bytes that stay because they were downloaded together with another show. */
  export let keptBytes = 0
  export let busy = false
  /** @type {() => void} */
  export let onConfirm = () => {}
  /** @type {() => void} */
  export let onCancel = () => {}

  const SHOWN = 8
  $: freed = shows.reduce((sum, s) => sum + (s.bytes || 0), 0)
  $: dialogTitle = freed > 0
    ? (shows.length === 1 ? 'Delete downloaded files?' : `Delete files from ${shows.length} shows?`)
    : 'No files can be deleted'
  $: confirmLabel = busy ? 'Deleting…' : (freed > 0 ? 'Delete files' : 'Nothing to delete')
  $: summaryNote = freed > 0
    ? `Frees ${formatBytes(freed)}. Your list does not change.`
    : 'Your list does not change.'
  /** @type {HTMLElement | null} */
  let dialogEl = null
  let unregBack = null
  $: if (!$phoneLayout) {
    if (!unregBack) {
      unregBack = registerBackOverlay(() => {
        if (!busy) onCancel()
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
    // On phone layout, BottomSheet already handles Escape and Tab for this dialog.
    if ($phoneLayout) return
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (!busy) onCancel()
      return
    }
    if (e.key === 'Tab' && dialogEl) {
      const focusables = [...dialogEl.querySelectorAll('button:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        .filter((el) => el instanceof HTMLElement && el.getClientRects().length > 0)
      if (!focusables.length) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && (document.activeElement === first || !dialogEl.contains(document.activeElement))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (document.activeElement === last || !dialogEl.contains(document.activeElement))) {
        e.preventDefault()
        first.focus()
      }
    }
  }
</script>

<svelte:window on:keydown|capture={onKey} />
{#if $phoneLayout}
  <BottomSheet
    open={true}
    title={dialogTitle}
    onClose={() => { if (!busy) onCancel() }}
  >
    {#if shows.length}
      <div class='m-delete-list'>
        {#each shows.slice(0, SHOWN) as show}
          <div class='m-delete-row'>
            <span class='m-delete-title'>{show.title}</span>
            <span class='m-delete-size'>{formatBytes(show.bytes)}</span>
          </div>
        {/each}
        {#if shows.length > SHOWN}
          <div class='m-delete-more'>and {shows.length - SHOWN} more</div>
        {/if}
      </div>
    {/if}
    {#if keptBytes > 0}
      <div class='m-delete-note'>Episodes downloaded together with another show stay: {formatBytes(keptBytes)}.</div>
    {/if}
    <div class='m-delete-note'>{summaryNote}</div>
    <svelte:fragment slot='footer'>
      <div class='m-delete-footer'>
        <button type='button' class='m-delete-btn' disabled={busy} on:click={onCancel}>Cancel</button>
        <button type='button' class='m-delete-btn is-danger' disabled={busy || !freed} on:click={onConfirm}>{confirmLabel}</button>
      </div>
    </svelte:fragment>
  </BottomSheet>
{:else}
<DialogShell
  modalShow={true}
  flexColumn={true}
  overflowHidden={true}
  bind:dialogEl
  ariaLabel='Delete files'
  scrimLabel='Cancel'
  onScrimClick={() => !busy && onCancel()}
>
    <div class='dialog-title font-size-18 font-weight-semi-bold mb-10'>{dialogTitle}</div>
    {#if shows.length}
      <div class='show-list'>
        {#each shows.slice(0, SHOWN) as show}
          <div class='show-line d-flex align-items-center'><span class='text-truncate flex-1 mw-0'>{show.title}</span><span class='show-size text-muted ml-15'>{formatBytes(show.bytes)}</span></div>
        {/each}
        {#if shows.length > SHOWN}
          <div class='show-more text-muted'>and {shows.length - SHOWN} more</div>
        {/if}
      </div>
    {/if}
    {#if keptBytes > 0}
      <div class='text-muted font-size-13 mt-10'>Episodes downloaded together with another show stay: {formatBytes(keptBytes)}.</div>
    {/if}
    <div class='text-muted font-size-13 mt-10'>{summaryNote}</div>
    <div class='dialog-actions d-flex justify-content-end align-items-center flex-wrap mt-20 gap-10'>
      <button type='button' class='dialog-btn dialog-btn-cancel' disabled={busy} on:click={onCancel} use:focusFirst>Cancel</button>
      <button type='button' class='dialog-btn dialog-btn-danger' disabled={busy || !freed} on:click={onConfirm}>{confirmLabel}</button>
    </div>
</DialogShell>
{/if}

<style>
  .show-list {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    font-size: 1.35rem;
    line-height: 1.5;
  }
  .show-line {
    padding: 0.35rem 0;
  }
  .show-line + .show-line {
    border-top: 0.1rem solid hsla(var(--white-color-hsl), 0.06);
  }
  .show-size {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .show-more {
    font-size: 1.2rem;
    padding-top: 0.35rem;
  }
  /* On a phone "and 3 more" at the phone's reading size (review of 4 Dec). */
  @media (pointer: coarse) {
    .show-more {
      font-size: 1.3rem;
    }
  }
  .m-delete-list {
    display: flex;
    flex-direction: column;
  }
  .m-delete-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 0;
    font-size: 14px;
    line-height: 20px;
    color: hsla(var(--white-color-hsl), 0.94);
  }
  .m-delete-row + .m-delete-row {
    border-top: 1px solid var(--phone-hairline, hsla(var(--white-color-hsl), 0.07));
  }
  .m-delete-title {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .m-delete-size {
    flex-shrink: 0;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.56);
    white-space: nowrap;
  }
  .m-delete-more {
    padding-top: 6px;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.56);
  }
  .m-delete-note {
    margin-top: 10px;
    font-size: 13px;
    line-height: 18px;
    color: hsla(var(--white-color-hsl), 0.56);
    font-variant-numeric: tabular-nums;
  }
  .m-delete-footer {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .m-delete-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 44px;
    padding: 0 12px;
    border: 0;
    border-radius: 0.4rem;
    background: var(--phone-surface-2, var(--dark-color-very-light));
    color: hsla(var(--white-color-hsl), 0.94);
    font-size: 14px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
    scale: 1 !important;
    transition: background-color 0.12s ease;
  }
  .m-delete-btn:active:not(:disabled) {
    background: var(--gray-color-light);
  }
  .m-delete-btn.is-danger {
    background: var(--phone-danger-bg, var(--danger-fill));
    color: hsl(var(--white-color-hsl));
  }
  .m-delete-btn.is-danger:active:not(:disabled) {
    background: var(--phone-danger-bg-press, var(--danger-fill-hover));
  }
  .m-delete-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
</style>
