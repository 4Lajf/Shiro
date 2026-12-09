<script>
  // The one question before files of several shows are deleted (space tools, owner 2026-11-10): what goes, how much space it
  // frees, and what stays. Replaces the system's own confirm window for this delete.
  import { formatBytes } from '@/modules/library/storage.js'
  import { scrimFade, modalPop } from '@/modules/motion.js'
  import { SUPPORTS } from '@/modules/support.js'
  import BottomSheet from '@/components/BottomSheet.svelte'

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

  // The dialog remembers what had the focus when it opened and hands the focus back to it when it closes (left on the page's
  // body, a remote's next press had nothing to start from; review of 3 Dec).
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
  /** Keyboard and remote start on Cancel, not on the page behind. */
  // Focused on the next frame, once the portal has moved the dialog to the page's body (focused before that, the focus was lost
  // and a remote's first press had nothing to start from; review of 3 Dec).
  function focusFirst (node) {
    requestAnimationFrame(() => {
      if (node.isConnected) node.focus()
    })
  }
  function onKey (/** @type {KeyboardEvent} */ e) {
    // On phone, BottomSheet already handles Escape for this dialog.
    if (!SUPPORTS.isPhone && e.key === 'Escape' && !busy) { e.stopPropagation(); onCancel() }
  }
</script>

<svelte:window on:keydown={onKey} />
{#if SUPPORTS.isPhone}
  <BottomSheet
    open={true}
    title={`Delete ${formatBytes(freed)} from ${shows.length} ${shows.length === 1 ? 'show' : 'shows'}?`}
    onClose={() => { if (!busy) onCancel() }}
  >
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
    {#if keptBytes > 0}
      <div class='m-delete-note'>Episodes downloaded together with another show stay: {formatBytes(keptBytes)}.</div>
    {/if}
    <div class='m-delete-note'>Your list does not change.</div>
    <svelte:fragment slot='footer'>
      <div class='m-delete-footer'>
        <button type='button' class='m-delete-btn' disabled={busy} on:click={onCancel}>Cancel</button>
        <button type='button' class='m-delete-btn is-danger' disabled={busy || !freed} on:click={onConfirm}>{busy ? 'Deleting…' : `Delete ${formatBytes(freed)}`}</button>
      </div>
    </svelte:fragment>
  </BottomSheet>
{:else}
<!-- 'modal show': the remote's arrows stay inside an open '.modal.show' (click.js), so OK and arrows no longer act on the Library
     behind (TV audit 2026-11-10). Their look stays this dialog's own (the rule below). -->
<div class='dialog-layer modal show' use:portal>
  <button
    type='button'
    class='dialog-scrim'
    tabindex='-1'
    aria-label='Cancel'
    in:scrimFade|global={{ duration: 180 }}
    out:scrimFade|global={{ duration: 140 }}
    on:click={() => !busy && onCancel()}
  ></button>
  <div
    class='dialog'
    role='dialog'
    aria-modal='true'
    aria-label='Delete files'
    in:modalPop|global={{ duration: 200 }}
    out:modalPop|global={{ duration: 150, out: true }}
  >
    <div class='dialog-title font-size-18 font-weight-semi-bold mb-10'>Delete {formatBytes(freed)} from {shows.length} {shows.length === 1 ? 'show' : 'shows'}?</div>
    <div class='show-list'>
      {#each shows.slice(0, SHOWN) as show}
        <div class='show-line d-flex align-items-center'><span class='text-truncate flex-1 mw-0'>{show.title}</span><span class='show-size text-muted ml-15'>{formatBytes(show.bytes)}</span></div>
      {/each}
      {#if shows.length > SHOWN}
        <div class='show-more text-muted'>and {shows.length - SHOWN} more</div>
      {/if}
    </div>
    {#if keptBytes > 0}
      <div class='text-muted font-size-13 mt-10'>Episodes downloaded together with another show stay: {formatBytes(keptBytes)}.</div>
    {/if}
    <div class='text-muted font-size-13 mt-10'>Your list does not change.</div>
    <div class='dialog-actions d-flex justify-content-end align-items-center flex-wrap mt-20 gap-10'>
      <button type='button' class='dialog-btn dialog-btn-cancel' disabled={busy} on:click={onCancel} use:focusFirst>Cancel</button>
      <button type='button' class='dialog-btn dialog-btn-danger' disabled={busy || !freed} on:click={onConfirm}>{busy ? 'Deleting…' : `Delete ${formatBytes(freed)}`}</button>
    </div>
  </div>
</div>
{/if}

<style>
  .dialog-layer.modal.show {
    background: none;
    transition: none;
    overflow: visible;
  }
  .dialog-layer {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 100000;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .dialog-scrim {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    border: none;
    padding: 0;
    background: hsla(0, 0%, 0%, 0.62);
  }
  .dialog {
    position: relative;
    width: min(46rem, calc(100vw - 4rem));
    max-height: calc(100vh - 8rem);
    /* Only the list of shows scrolls when the dialog is too tall (a phone held sideways): the question, the notes and Cancel/Delete
       stay in view, where the whole dialog scrolled and pushed the buttons out (844x390 look of 3 Dec). */
    display: flex;
    flex-direction: column;
    overflow: hidden;
    padding: 2rem 2.2rem;
    background: var(--dark-color-light, #202327);
    border: 0.1rem solid rgba(255, 255, 255, 0.1);
    border-radius: 0.75rem;
    box-shadow: 0 1.4rem 4rem rgba(0, 0, 0, 0.62);
  }
  .dialog-title {
    color: #fff;
    line-height: 1.3;
  }
  .dialog > * {
    flex-shrink: 0;
  }
  .dialog > .show-list {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
  }
  .show-list {
    font-size: 1.35rem;
    line-height: 1.5;
  }
  .show-line {
    padding: 0.35rem 0;
  }
  .show-line + .show-line {
    border-top: 0.1rem solid rgba(255, 255, 255, 0.06);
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
  .dialog-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: max(3.4rem, var(--button-height, 3.4rem));
    padding: 0 1.4rem;
    border-radius: 0.5rem;
    border: 0.1rem solid transparent;
    font-size: 1.35rem;
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, opacity 0.15s ease;
  }
  .dialog-btn:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }
  .dialog-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .dialog-btn-cancel {
    background: rgba(255, 255, 255, 0.07);
    border-color: rgba(255, 255, 255, 0.08);
    color: rgba(232, 232, 234, 0.9);
  }
  .dialog-btn-cancel:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.13);
    border-color: rgba(255, 255, 255, 0.15);
    color: #fff;
  }
  .dialog-btn-danger {
    background: hsl(352, 68%, 42%);
    border-color: hsla(352, 85%, 64%, 0.35);
    color: #fff;
  }
  .dialog-btn-danger:hover:not(:disabled) {
    background: hsl(352, 74%, 48%);
    border-color: hsla(352, 88%, 70%, 0.5);
    color: #fff;
  }
  /* Native Android TV Tier 2 dialog buttons (overrides transform: none !important and preserves red danger cue). */
  :global(:root.tv) .dialog-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .dialog-btn-cancel:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
  }
  :global(:root.tv) .dialog-btn-danger:focus {
    outline: none !important;
    border-color: transparent !important;
    background: #e53953 !important;
    color: #ffffff !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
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
    white-space: nowrap;
    cursor: pointer;
    scale: 1 !important;
    transition: background-color 0.12s ease;
  }
  .m-delete-btn:active:not(:disabled) {
    background: var(--gray-color-light);
  }
  .m-delete-btn.is-danger {
    background: var(--phone-danger-bg, hsl(352, 68%, 42%));
    color: hsl(var(--white-color-hsl));
  }
  .m-delete-btn.is-danger:active:not(:disabled) {
    background: var(--phone-danger-bg-press, hsl(352, 74%, 50%));
  }
  .m-delete-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
</style>
