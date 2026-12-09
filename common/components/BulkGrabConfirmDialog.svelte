<script>
  import { onDestroy, onMount } from 'svelte'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { bulkGrabPrompt, registerBulkConfirmUi, resolveBulkGrab } from '@/modules/seasonal/grab/bulkConfirm.js'
  import { scrimFade, modalPop } from '@/modules/motion.js'

  /** @type {Set<string>} */
  let selectedKeys = new Set()
  let lastPrompt = null

  const keyOf = (t) => `${t.anilistId}:${t.nextEpisode}`

  onMount(() => registerBulkConfirmUi())

  $: if ($bulkGrabPrompt !== lastPrompt) {
    lastPrompt = $bulkGrabPrompt
    selectedKeys = new Set(($bulkGrabPrompt?.targets || []).map(keyOf))
  }

  $: targets = $bulkGrabPrompt?.targets || []
  $: totalCount = targets.length
  $: overflowCount = $bulkGrabPrompt?.overflowCount || 0
  $: selectedTargets = targets.filter((t) => selectedKeys.has(keyOf(t)))
  $: selectedCount = selectedTargets.length
  $: allSelected = totalCount > 0 && selectedCount === totalCount

  function toggleTarget (target) {
    const k = keyOf(target)
    const next = new Set(selectedKeys)
    if (next.has(k)) next.delete(k)
    else next.add(k)
    selectedKeys = next
  }

  function toggleAll () {
    selectedKeys = allSelected ? new Set() : new Set(targets.map(keyOf))
  }

  function confirm () {
    resolveBulkGrab(selectedTargets)
  }

  function cancel () {
    resolveBulkGrab([])
  }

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

  let unregBack = null
  $: if ($bulkGrabPrompt) {
    if (!unregBack) unregBack = registerBackOverlay(() => { cancel(); return true })
  } else if (unregBack) {
    unregBack()
    unregBack = null
  }
  onDestroy(() => { unregBack?.(); unregBack = null })

  function onKey (/** @type {KeyboardEvent} */ e) {
    if ($bulkGrabPrompt && e.key === 'Escape') {
      e.stopImmediatePropagation()
      cancel()
    }
  }

  // The question opens with its Download button focused: on the next frame, once the portal has moved the dialog to the page's
  // body (focused before that, the focus was lost and a remote's first press had nothing to start from; review of 3 Dec).
  function focusFirst (node) {
    requestAnimationFrame(() => {
      if (node.isConnected) node.focus()
    })
  }
</script>

<svelte:window on:keydown|capture={onKey} />

{#if $bulkGrabPrompt}
  <div class='dialog-layer' use:portal>
    <button
      type='button'
      class='dialog-scrim'
      tabindex='-1'
      aria-label='Close'
      in:scrimFade|global={{ duration: 180 }}
      out:scrimFade|global={{ duration: 150 }}
      on:click={cancel}
    ></button>
    <div
      class='dialog'
      role='dialog'
      aria-modal='true'
      aria-label='Confirm multiple downloads'
      in:modalPop|global={{ duration: 210, sheetOnPhone: true }}
      out:modalPop|global={{ duration: 160, sheetOnPhone: true, out: true }}
    >
      <div class='font-size-18 font-weight-semi-bold mb-10'>
        Download {totalCount} episode{totalCount === 1 ? '' : 's'}?
      </div>
      <div class='text-muted font-size-14'>
        {#if $bulkGrabPrompt.source === 'manual'}
          Shiru is about to start {totalCount} episode{totalCount === 1 ? '' : 's'} at once. Choose which ones to download now.
        {:else}
          Automatic downloads are about to start {totalCount} episode{totalCount === 1 ? '' : 's'} at once. Choose which ones to download now.
        {/if}
      </div>
      {#if overflowCount > 0}
        <div class='text-muted font-size-12 mt-5'>
          +{overflowCount} more episode{overflowCount === 1 ? '' : 's'} waiting for the next check.
        </div>
      {/if}

      <div class='list-head d-flex align-items-center justify-content-between mt-15 mb-5'>
        <span class='text-muted font-size-12'>{selectedCount} of {totalCount} selected</span>
        <button type='button' class='btn btn-link btn-sm p-0 text-muted toggle-all' on:click={toggleAll}>
          {allSelected ? 'Deselect all' : 'Select all'}
        </button>
      </div>

      <ul class='episode-list'>
        {#each targets as target (keyOf(target))}
          {@const checked = selectedKeys.has(keyOf(target))}
          <li class='episode-row' class:unchecked={!checked}>
            <label class='episode-label'>
              <input
                type='checkbox'
                {checked}
                on:change={() => toggleTarget(target)}
              />
              {#if target.cover}
                <img class='episode-cover' src={target.cover} alt='' loading='lazy' />
              {/if}
              <span class='episode-info'>
                <span class='episode-title text-truncate'>{target.displayTitle || `#${target.anilistId}`}</span>
                <span class='episode-num text-muted'>Episode {target.nextEpisode}</span>
              </span>
            </label>
          </li>
        {/each}
      </ul>

      <div class='d-flex justify-content-end align-items-center flex-wrap mt-20 gap-10'>
        <button type='button' class='dialog-btn dialog-btn-cancel' on:click={cancel}>Not now</button>
        <button
          type='button'
          class='dialog-btn dialog-btn-primary'
          disabled={selectedCount === 0}
          on:click={confirm}
          use:focusFirst
          data-dpad-entry
        >
          Download {selectedCount} episode{selectedCount === 1 ? '' : 's'}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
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
    width: min(50rem, calc(100vw - 4rem));
    max-height: calc(100vh - 8rem);
    display: flex;
    flex-direction: column;
    padding: 2rem 2.2rem;
    background: var(--dark-color-light, #202327);
    border: 0.1rem solid rgba(255, 255, 255, 0.1);
    border-radius: 0.75rem;
    box-shadow: 0 1.4rem 4rem rgba(0, 0, 0, 0.62);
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
    transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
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
  .dialog-btn-cancel:hover {
    background: rgba(255, 255, 255, 0.13);
    border-color: rgba(255, 255, 255, 0.15);
    color: #fff;
  }
  .dialog-btn-primary {
    background: rgba(255, 255, 255, 0.14);
    border-color: rgba(255, 255, 255, 0.18);
    color: #fff;
  }
  .dialog-btn-primary:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.21);
    border-color: rgba(255, 255, 255, 0.26);
    color: #fff;
  }
  /* Native Android TV Tier 2 dialog buttons: override transform:none and invert dark translucent buttons to solid white pills. */
  :global(:root.tv) .dialog-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 120ms ease, color 120ms ease;
  }
  :global(:root.tv) .dialog-btn:focus,
  :global(:root.tv) .dialog-btn.dialog-btn-primary:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
  }
  .episode-list {
    margin: 0;
    padding: 0.35rem 0;
    list-style: none;
    overflow-y: auto;
    max-height: 36vh;
    border-top: 0.1rem solid rgba(255, 255, 255, 0.07);
    border-bottom: 0.1rem solid rgba(255, 255, 255, 0.07);
  }
  .episode-row {
    border-radius: 0.35rem;
    transition: background 0.12s ease, opacity 0.12s ease;
  }
  .episode-row:hover {
    background: rgba(255, 255, 255, 0.06);
  }
  .episode-row.unchecked {
    opacity: 0.55;
  }
  .episode-label {
    display: flex;
    align-items: center;
    gap: 0.85rem;
    padding: 0.5rem 0.7rem;
    margin: 0;
    cursor: pointer;
    user-select: none;
  }
  .episode-label input[type='checkbox'] {
    -webkit-appearance: none;
    appearance: none;
    flex-shrink: 0;
    position: relative;
    width: 1.6rem;
    height: 1.6rem;
    margin: 0;
    border: 1px solid hsla(var(--white-color-hsl), 0.28);
    border-radius: 0.35rem;
    background: var(--dark-color, #181a1f);
    cursor: pointer;
    transition: background-color 0.12s ease, border-color 0.12s ease;
  }
  .episode-label input[type='checkbox']:hover {
    border-color: hsla(var(--white-color-hsl), 0.5);
  }
  .episode-label input[type='checkbox']:checked {
    background: var(--primary-color, #3db4f2);
    border-color: var(--primary-color, #3db4f2);
  }
  .episode-label input[type='checkbox']:checked::after {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2.4 6.2l2.4 2.4 4.8-5' fill='none' stroke='%23ffffff' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center / 1.1rem no-repeat;
  }
  .episode-cover {
    width: 2.6rem;
    height: 3.6rem;
    flex-shrink: 0;
    border-radius: 0.25rem;
    object-fit: cover;
  }
  .episode-info {
    display: flex;
    flex-direction: column;
    min-width: 0;
    line-height: 1.3;
  }
  .episode-title {
    color: #fff;
    font-size: 1.3rem;
    font-weight: 600;
  }
  .episode-num {
    font-size: 1.15rem;
  }
  .gap-10 {
    gap: 1rem;
  }
  /* A keyboard or TV remote on an episode's tick box rings the whole row; a finger gets a row as tall as a touch button. */
  .episode-label:has(input:focus-visible) {
    border-radius: 0.5rem;
    box-shadow: inset 0 0 0 .4rem var(--tertiary-color);
  }
  :global(:root.tv) .episode-label:focus-within {
    border-radius: 0.6rem;
    background: var(--tv-fill-row, rgba(255, 255, 255, 0.2));
    box-shadow: none !important;
  }
  :global(:root.tv) .episode-label input:focus {
    outline: none !important;
    box-shadow: none !important;
  }
  /* A finger also gets a Select all / Deselect all as tall as a touch button, with room either side (review of 3 Dec). */
  @media (pointer: coarse) {
    .episode-label { min-height: 4.4rem; }
    .toggle-all {
      min-height: var(--button-height);
      padding: 0 .6rem !important;
    }
    /* The episode number and Select all / Deselect all at the phone's reading size (review of 4 Dec). */
    .episode-num { font-size: 1.3rem; }
    .toggle-all { font-size: 1.3rem !important; }
    /* The waiting and selected counts at the phone's reading size, over their small-text class (review of 4 Dec). */
    .dialog .text-muted.font-size-12 { font-size: 1.3rem !important; }
  }
  /* A TV: the show and episode lines read from a sofa (12.5 and 11 pixels at 960). */
  :global(:root.tv) .episode-title { font-size: 1.45rem; }
  /* The grey lines (the episode number, the waiting and selected counts, Select all) at the TV's reading size, also on a TV
     the app knows only by its remote (review of 4 Dec). */
  :global(:root.tv) .episode-num { font-size: 1.35rem; }
  :global(:root.tv) .dialog .text-muted.font-size-12, :global(:root.tv) .toggle-all { font-size: 1.35rem !important; }
  @media (hover: none) and (pointer: none) {
    .episode-title { font-size: 1.45rem; }
    .episode-num { font-size: 1.35rem; }
    .dialog .text-muted.font-size-12, .toggle-all { font-size: 1.35rem !important; }
  }
</style>
