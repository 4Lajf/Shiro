<script>
  // The right-click menu of an episode row in a show's Library panel. Every gesture the row answers to is in it, named beside
  // its entry (owner 2026-11-10: hidden gestures are fine "as long as context menu documents this").
  import { onDestroy, tick } from 'svelte'
  import { modal, registerBackOverlay } from '@/modules/navigation.js'
  import { ensureBody, portal, clampMenuPosition, openedByKeys, createMenuFocusKeeper, createMenuLifecycle } from '@/modules/lib/contextMenu.js'
  import { Search, Download, Play, Trash2, Info, FileQuestion, RotateCcw, RefreshCw } from 'lucide-svelte'
  import { WRONG_SHOW, WRONG_SHOW_TIP, MATCH_AGAIN } from '@/modules/library/wrongShow.js'
  import { WRONG_EPISODE, WRONG_EPISODE_HINT } from '@/modules/library/wrongEpisodeCore.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { remoteServerCanDownload, remoteServerLabel } from '@/modules/remoteServer/client.js'
  import BottomSheet from '@/components/BottomSheet.svelte'
  import { cutText } from '@/modules/lib/cutText.js'

  /** @type {number | null} */
  export let episode = null
  export let canDelete = false
  /** A download counts as this episode: "Wrong episode: get another download" is offered. */
  export let canReport = false
  /** The Library lists a file on this disk as this episode: "Wrong show…" is offered. */
  export let canCorrect = false
  /** That file is where the viewer put it: "Match automatically again" is offered. */
  export let byViewer = false
  /** True while the device has no network connection. */
  export let offline = false
  /** True when this episode has a local/offline playable copy on this device. */
  export let isLocal = false
  /** @type {Record<string, string[]>} action -> gesture names ('Click', 'Double-click', 'Middle-click') */
  export let gestures = {}
  /** @type {(action: string) => void} */
  export let onAction = () => {}

  let menuOpen = false
  let menuX = 0
  let menuY = 0
  let menuEl = null
  let menuLayerEl = null

  function clampMenu (clientX, clientY) {
    const pos = clampMenuPosition(menuEl, menuLayerEl, clientX, clientY)
    if (pos) { menuX = pos.x; menuY = pos.y }
  }

  let menuRendered = false
  let menuShown = false
  let lastMenuOpen = false

  const menuLifecycle = createMenuLifecycle({
    getOpen: () => menuOpen,
    getEl: () => menuEl,
    getLayerEl: () => menuLayerEl,
    setRendered: (v) => { menuRendered = v },
    setShown: (v) => { menuShown = v },
    getSupports: () => SUPPORTS
  })

  $: if (menuOpen !== lastMenuOpen) {
    lastMenuOpen = menuOpen
    if (menuOpen) menuLifecycle.syncOpen()
    else menuLifecycle.syncClose()
  }

  /** @param {MouseEvent} e */
  export async function open (e) {
    e?.preventDefault?.()
    e?.stopPropagation?.()
    if ($phoneLayout) {
      try { navigator?.vibrate?.(12) } catch {}
    }
    menuX = e?.clientX ?? 0
    menuY = e?.clientY ?? 0
    menuByKeys = openedByKeys()
    menuOpen = true
    await tick()
    ensureBody(menuLayerEl)
    if (!$phoneLayout) clampMenu(e?.clientX ?? 0, e?.clientY ?? 0)
  }
  export function close () {
    menuOpen = false
  }
  // A keyboard or a TV remote: the menu opens on its first item, and closed (Esc, Back, or a pick that stays on the page) it gives
  // the focus back to what opened it; it fell to the page body, from where the remote had to find its way again (review of 3 Dec).
  // Opened with a mouse, the focus stays where it was.
  let menuByKeys = false
  const menuFocus = createMenuFocusKeeper({
    frame: () => menuEl,
    isOpen: () => menuOpen,
    isByKeys: () => menuByKeys
  })
  $: if (!$phoneLayout) menuFocus(menuOpen)
  function run (action) {
    close()
    tick().then(() => onAction(action))
  }
  function onWindowKey (/** @type {KeyboardEvent} */ e) {
    // On phone, BottomSheet already handles Escape for this sheet.
    if (!$phoneLayout && menuOpen && e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault()
      e.stopImmediatePropagation()
      close()
    }
  }

  $: if (!$phoneLayout && menuOpen && ($modal[modal.UPDATE_PROMPT] || $modal[modal.MINIMIZE_PROMPT])) {
    close()
  }

  let unregisterBack = null
  $: if (!$phoneLayout && menuOpen && !unregisterBack) {
    unregisterBack = registerBackOverlay(() => { close(); return true })
  } else if ((!menuOpen || $phoneLayout) && unregisterBack) {
    unregisterBack()
    unregisterBack = null
  }
  onDestroy(() => {
    menuLifecycle.destroy()
    unregisterBack?.()
    unregisterBack = null
    if (!$phoneLayout) menuFocus(false)
  })

  $: playDisabled = offline && !isLocal
  $: label = (action) => (SUPPORTS.isTV || $phoneLayout ? '' : (gestures[action] || []).join(', '))
</script>

<svelte:window on:keydown|capture={onWindowKey} />
{#if $phoneLayout}
  <BottomSheet open={menuOpen} title={episode != null ? `Episode ${episode}` : 'Episode actions'} onClose={close}>
    <div class='ep-phone-sheet-actions' role='menu'>
      <button type='button' role='menuitem' class='ep-sheet-item' data-focus-tier='row' disabled={offline} on:click={() => { if (!offline) run('torrentSearch') }}>
        <Search size='18' strokeWidth='2' /><span class='ep-sheet-text'>Find downloads for episode {episode}</span>
        {#if offline}<span class='ep-sheet-note'>Offline</span>{/if}
      </button>
      <button type='button' role='menuitem' class='ep-sheet-item' data-focus-tier='row' disabled={offline} on:click={() => { if (!offline) run('download') }}>
        <Download size='18' strokeWidth='2' /><span class='ep-sheet-text'>Download episode {episode}</span>
        {#if offline}<span class='ep-sheet-note'>Offline</span>{/if}
      </button>
      <button type='button' role='menuitem' class='ep-sheet-item' data-focus-tier='row' disabled={playDisabled} on:click={() => { if (!playDisabled) run('playOnline') }}>
        <Play size='18' strokeWidth='2' /><span class='ep-sheet-text'>Play episode {episode}</span>
        {#if playDisabled}<span class='ep-sheet-note'>Offline</span>{/if}
      </button>
      {#if canDelete}
        <button type='button' role='menuitem' class='ep-sheet-item is-danger' data-focus-tier='danger' on:click={() => run('delete')}>
          <Trash2 size='18' strokeWidth='2' /><span class='ep-sheet-text'>Delete this episode's file</span>
        </button>
      {/if}
      {#if canReport}
        <button type='button' role='menuitem' class='ep-sheet-item has-hint' data-focus-tier='row' disabled={offline} on:click={() => { if (!offline) run('wrongEpisode') }}>
          <RefreshCw size='18' strokeWidth='2' />
          <span class='ep-sheet-body'>
            <span class='ep-sheet-text'>{WRONG_EPISODE}</span>
            <span class='ep-sheet-hint'>{WRONG_EPISODE_HINT}</span>
          </span>
          {#if offline}<span class='ep-sheet-note'>Offline</span>{/if}
        </button>
      {/if}
      {#if canCorrect}
        <button type='button' role='menuitem' class='ep-sheet-item has-hint' data-focus-tier='row' on:click={() => run('wrongShow')}>
          <FileQuestion size='18' strokeWidth='2' />
          <span class='ep-sheet-body'>
            <span class='ep-sheet-text'>{WRONG_SHOW}</span>
            <span class='ep-sheet-hint'>{WRONG_SHOW_TIP}</span>
          </span>
        </button>
      {/if}
      {#if byViewer}
        <button type='button' role='menuitem' class='ep-sheet-item' data-focus-tier='row' on:click={() => run('matchAgain')}>
          <RotateCcw size='18' strokeWidth='2' /><span class='ep-sheet-text'>{MATCH_AGAIN}</span>
        </button>
      {/if}
      <div class='ep-sheet-sep'></div>
      <button type='button' role='menuitem' class='ep-sheet-item' data-focus-tier='row' on:click={() => run('animeInfo')}>
        <Info size='18' strokeWidth='2' /><span class='ep-sheet-text'>Open show page</span>
      </button>
    </div>
  </BottomSheet>
{:else if menuRendered}
  <div class='menu-layer' class:menu-open={menuShown} data-cut-text bind:this={menuLayerEl} use:portal>
    <button type='button' class='menu-backdrop not-reactive' aria-label='Close menu' on:click={close} on:contextmenu|preventDefault={close}></button>
    <div bind:this={menuEl} class='card-menu' style:left={`${menuX}px`} style:top={`${menuY}px`} role='menu'>
      <button type='button' role='menuitem' class='card-menu-item' disabled={offline} on:click={() => { if (!offline) run('torrentSearch') }}>
        <Search size='1.8rem' class='menu-icon' /><span class='menu-item-text'>Find downloads for episode {episode}</span>
        {#if offline}<span class='menu-gesture'>Offline</span>{:else if label('torrentSearch')}<span class='menu-gesture'>{label('torrentSearch')}</span>{/if}
      </button>
      <!-- An Android TV streams and keeps nothing locally (owner rule R528); when a remote server is configured (item 2.51),
           it offers downloading this episode to the PC or custom server. -->
      {#if !SUPPORTS.isTV || $remoteServerCanDownload}
        <button type='button' role='menuitem' class='card-menu-item' disabled={offline} on:click={() => { if (!offline) run('download') }}>
          <Download size='1.8rem' class='menu-icon' /><span class='menu-item-text' use:cutText>{SUPPORTS.isTV ? `Download episode ${episode} on ${$remoteServerLabel}` : `Download episode ${episode}`}</span>
          {#if offline}<span class='menu-gesture'>Offline</span>{:else if !SUPPORTS.isTV && label('download')}<span class='menu-gesture'>{label('download')}</span>{/if}
        </button>
      {/if}
      <button type='button' role='menuitem' class='card-menu-item' disabled={playDisabled} on:click={() => { if (!playDisabled) run('playOnline') }}>
        <Play size='1.8rem' class='menu-icon' /><span class='menu-item-text'>Play episode {episode}</span>
        {#if playDisabled}<span class='menu-gesture'>Offline</span>{:else if label('playOnline')}<span class='menu-gesture'>{label('playOnline')}</span>{/if}
      </button>
      {#if canDelete}
        <button type='button' role='menuitem' class='card-menu-item danger' on:click={() => run('delete')}>
          <Trash2 size='1.8rem' class='menu-icon' /><span class='menu-item-text'>Delete this episode's file</span>
        </button>
      {/if}
      {#if canReport}
        <button type='button' role='menuitem' class='card-menu-item has-hint' disabled={offline} title={WRONG_EPISODE_HINT} on:click={() => { if (!offline) run('wrongEpisode') }}>
          <RefreshCw size='1.8rem' class='menu-icon' />
          <span class='menu-item-body'>
            <span class='menu-item-text'>{WRONG_EPISODE}</span>
            <span class='menu-item-hint'>{WRONG_EPISODE_HINT}</span>
          </span>
          {#if offline}<span class='menu-gesture'>Offline</span>{/if}
        </button>
      {/if}
      {#if canCorrect}
        <button type='button' role='menuitem' class='card-menu-item has-hint' on:click={() => run('wrongShow')}>
          <FileQuestion size='1.8rem' class='menu-icon' />
          <span class='menu-item-body'>
            <span class='menu-item-text'>{WRONG_SHOW}</span>
            <span class='menu-item-hint'>{WRONG_SHOW_TIP}</span>
          </span>
        </button>
      {/if}
      {#if byViewer}
        <button type='button' role='menuitem' class='card-menu-item' on:click={() => run('matchAgain')}>
          <RotateCcw size='1.8rem' class='menu-icon' /><span class='menu-item-text'>{MATCH_AGAIN}</span>
        </button>
      {/if}
      <div class='menu-sep'></div>
      <button type='button' role='menuitem' class='card-menu-item' on:click={() => run('animeInfo')}>
        <Info size='1.8rem' class='menu-icon' /><span class='menu-item-text'>Open show page</span>
        {#if label('animeInfo')}<span class='menu-gesture'>{label('animeInfo')}</span>{/if}
      </button>
    </div>
  </div>
{/if}

<style>
  .ep-phone-sheet-actions {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-bottom: 4px;
  }
  .ep-sheet-item {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 44px;
    padding: 8px 12px;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.94);
    font-size: 14px;
    font-weight: 600;
    line-height: 20px;
    font-variant-numeric: tabular-nums;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.12s ease;
  }
  .ep-sheet-item:not(:disabled):active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  .ep-sheet-item:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .ep-sheet-note {
    flex-shrink: 0;
    font-size: 12px;
    font-weight: 500;
    color: var(--ink-muted, hsla(var(--white-color-hsl), 0.6));
  }
  .ep-sheet-item.is-danger {
    color: var(--phone-danger-text, var(--danger-ink));
  }
  .ep-sheet-item :global(svg) {
    flex-shrink: 0;
    opacity: 0.9;
  }
  .ep-sheet-text {
    flex: 1 1 auto;
    min-width: 0;
  }
  .ep-sheet-body,
  .menu-item-body {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    flex: 1 1 auto;
    min-width: 0;
  }
  .ep-sheet-hint,
  .menu-item-hint {
    font-size: 12px;
    font-weight: 400;
    line-height: 1.25;
    color: var(--ink-muted, hsla(var(--white-color-hsl), 0.6));
    white-space: normal;
  }
  .ep-sheet-item.has-hint,
  .card-menu-item.has-hint {
    align-items: flex-start;
    height: auto;
    padding-top: 9px;
    padding-bottom: 9px;
  }
  .ep-sheet-sep {
    height: 1px;
    margin: 6px 4px;
    background: var(--phone-hairline, hsla(var(--white-color-hsl), 0.07));
  }
</style>
