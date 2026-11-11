<script>
  // The one question before files of several shows are deleted (space tools, owner 2026-11-10): what goes, how much space it
  // frees, and what stays. Replaces the system's own confirm window for this delete.
  import { formatBytes } from '@/modules/library/storage.js'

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

  function portal (node) {
    document.body.appendChild(node)
    return { destroy () { node.parentNode?.removeChild(node) } }
  }
  /** Keyboard and remote start on Cancel, not on the page behind. */
  function focusFirst (node) {
    node.focus()
  }
  function onKey (/** @type {KeyboardEvent} */ e) {
    if (e.key === 'Escape' && !busy) { e.stopPropagation(); onCancel() }
  }
</script>

<svelte:window on:keydown={onKey} />
<!-- 'modal show': the remote's arrows stay inside an open '.modal.show' (click.js), so OK and arrows no longer act on the Library
     behind (TV audit 2026-11-10). Their look stays this dialog's own (the rule below). -->
<div class='dialog-layer modal show' use:portal>
  <button type='button' class='dialog-scrim' tabindex='-1' aria-label='Cancel' on:click={() => !busy && onCancel()}></button>
  <div class='dialog' role='dialog' aria-modal='true' aria-label='Delete files'>
    <div class='font-size-18 font-weight-semi-bold mb-10'>Delete {formatBytes(freed)} from {shows.length} {shows.length === 1 ? 'show' : 'shows'}?</div>
    <div class='show-list'>
      {#each shows.slice(0, SHOWN) as show}
        <div class='show-line d-flex'><span class='text-truncate flex-1 mw-0'>{show.title}</span><span class='text-muted ml-15'>{formatBytes(show.bytes)}</span></div>
      {/each}
      {#if shows.length > SHOWN}
        <div class='text-muted'>and {shows.length - SHOWN} more</div>
      {/if}
    </div>
    {#if keptBytes > 0}
      <div class='text-muted font-size-13 mt-10'>Episodes downloaded together with another show stay: {formatBytes(keptBytes)}.</div>
    {/if}
    <div class='text-muted font-size-13 mt-5'>Your list does not change.</div>
    <div class='d-flex justify-content-end mt-20 gap-10'>
      <!-- Muted, as the app's other dialogs: the brightest thing on screen was Cancel (owner 2026-11-09: no blinding buttons). -->
      <button type='button' class='btn bg-dark-light shadow-none border-0' disabled={busy} on:click={onCancel} use:focusFirst>Cancel</button>
      <button type='button' class='btn bg-dark-light shadow-none border-0' disabled={busy || !freed} on:click={onConfirm}>{busy ? 'Deleting…' : `Delete ${formatBytes(freed)}`}</button>
    </div>
  </div>
</div>

<style>
  .dialog-layer.modal.show {
    background: none;
    transition: none;
    overflow: visible;
  }
  .dialog-layer {
    position: fixed;
    inset: 0;
    z-index: 100000;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .dialog-scrim {
    position: absolute;
    inset: 0;
    border: none;
    padding: 0;
    background: hsla(0, 0%, 0%, 0.55);
  }
  .dialog {
    position: relative;
    width: min(48rem, calc(100vw - 4rem));
    max-height: calc(100vh - 8rem);
    overflow-y: auto;
    padding: 2rem 2.2rem;
    background: var(--tip-bg);
    border: var(--tip-border);
    border-radius: var(--tip-radius);
    box-shadow: var(--tip-shadow);
  }
  .show-list {
    font-size: 1.35rem;
    line-height: 2.2rem;
  }
  .show-line span:last-child {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
</style>
