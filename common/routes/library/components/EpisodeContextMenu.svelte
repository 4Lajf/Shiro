<script>
  // The right-click menu of an episode row in a show's Library panel. Every gesture the row answers to is in it, named beside
  // its entry (owner 2026-11-10: hidden gestures are fine "as long as context menu documents this").
  import { onDestroy, tick } from 'svelte'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { windowControls, windowFocusKeeper } from '@/modules/lib/windowFocus.js'
  import { Search, Download, Play, Trash2, Info, FileQuestion, RotateCcw, RefreshCw } from 'lucide-svelte'
  import { WRONG_SHOW, WRONG_SHOW_TIP, MATCH_AGAIN } from '@/modules/library/wrongShow.js'
  import { WRONG_EPISODE } from '@/modules/library/wrongEpisodeCore.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { remoteServerEnabled, remoteServerLabel } from '@/modules/remoteServer/client.js'
  import { prefersReducedMotion } from '@/modules/motion.js'
  import BottomSheet from '@/components/BottomSheet.svelte'

  /** @type {number | null} */
  export let episode = null
  export let canDelete = false
  /** A download counts as this episode: "Wrong episode: get another download" is offered. */
  export let canReport = false
  /** The Library lists a file on this disk as this episode: "Wrong show…" is offered. */
  export let canCorrect = false
  /** That file is where the viewer put it: "Match automatically again" is offered. */
  export let byViewer = false
  /** @type {Record<string, string[]>} action -> gesture names ('Click', 'Double-click', 'Middle-click') */
  export let gestures = {}
  /** @type {(action: string) => void} */
  export let onAction = () => {}
  export let menuOpen = false

  let menuX = 0
  let menuY = 0
  let menuEl = null
  let menuLayerEl = null

  function ensureBody (node) {
    if (node && node.parentNode !== document.body) document.body.appendChild(node)
  }
  function portal (node) {
    ensureBody(node)
    return { update () { ensureBody(node) }, destroy () { if (node.parentNode) node.parentNode.removeChild(node) } }
  }
  function clampMenu (clientX, clientY) {
    if (!menuEl) return
    const pad = 8
    const x = Math.min(Math.max(pad, clientX), Math.max(pad, window.innerWidth - (menuEl.offsetWidth || 220) - pad))
    const y = Math.min(Math.max(pad, clientY), Math.max(pad, window.innerHeight - (menuEl.offsetHeight || 200) - pad))
    menuX = x
    menuY = y
  }

  let menuRendered = false
  let menuShown = false
  let lastMenuOpen = false
  let menuOpenRaf = 0
  let menuCloseTimer = null

  async function syncMenuOpen () {
    if (menuCloseTimer) { clearTimeout(menuCloseTimer); menuCloseTimer = null }
    if (menuOpenRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(menuOpenRaf); menuOpenRaf = 0 }
    sheetDragY = 0
    sheetDragging = false
    sheetDidDrag = false
    menuRendered = true
    if (prefersReducedMotion() || SUPPORTS.isTV || typeof requestAnimationFrame !== 'function') {
      menuShown = true
      return
    }
    await tick()
    if (!menuOpen) return
    ensureBody(menuLayerEl)
    void menuEl?.offsetHeight
    menuOpenRaf = requestAnimationFrame(() => {
      menuOpenRaf = 0
      if (menuOpen) menuShown = true
    })
  }

  async function syncMenuClose () {
    if (menuOpenRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(menuOpenRaf); menuOpenRaf = 0 }
    sheetDragging = false
    if (sheetDragY > 0) {
      await tick()
      if (menuOpen) return
      void menuEl?.offsetHeight
      sheetDragY = 0
    }
    menuShown = false
    if (menuCloseTimer) clearTimeout(menuCloseTimer)
    const delay = (prefersReducedMotion() || SUPPORTS.isTV) ? 0 : (SUPPORTS.isPhone ? 230 : 120)
    if (delay === 0) {
      menuRendered = false
    } else {
      menuCloseTimer = setTimeout(() => {
        menuCloseTimer = null
        if (!menuOpen) menuRendered = false
      }, delay)
    }
  }

  $: if (menuOpen !== lastMenuOpen) {
    lastMenuOpen = menuOpen
    if (menuOpen) syncMenuOpen()
    else syncMenuClose()
  }

  /** @param {MouseEvent} e */
  export async function open (e) {
    e?.preventDefault?.()
    e?.stopPropagation?.()
    if (SUPPORTS.isPhone) {
      try { navigator?.vibrate?.(12) } catch {}
    }
    menuX = e?.clientX ?? 0
    menuY = e?.clientY ?? 0
    menuByKeys = openedByKeys()
    sheetDragY = 0
    sheetDragging = false
    sheetDidDrag = false
    menuOpen = true
    await tick()
    ensureBody(menuLayerEl)
    if (!SUPPORTS.isPhone) clampMenu(e?.clientX ?? 0, e?.clientY ?? 0)
  }
  export function close () {
    menuOpen = false
  }
  let sheetDragStartY = 0
  let sheetDragStartTime = 0
  let sheetDragY = 0
  let sheetDragging = false
  let sheetDidDrag = false
  $: sheetScrimOpacity = sheetDragY > 0 ? Math.max(0.15, 1 - sheetDragY / 300) : 1
  function onSheetTouchStart (e) {
    if (!SUPPORTS.isPhone || !e.touches?.length) return
    sheetDragStartY = e.touches[0].clientY
    sheetDragStartTime = Date.now()
    sheetDragY = 0
    sheetDragging = true
    sheetDidDrag = false
  }
  function onSheetTouchMove (e) {
    if (!sheetDragging || !e.touches?.length) return
    const dy = e.touches[0].clientY - sheetDragStartY
    if (Math.abs(dy) > 6) sheetDidDrag = true
    sheetDragY = dy > 0 ? dy : 0
  }
  function onSheetTouchEnd () {
    if (!sheetDragging) return
    const elapsed = Math.max(1, Date.now() - sheetDragStartTime)
    const velocity = sheetDragY / elapsed
    sheetDragging = false
    if (sheetDragY > 68 || (sheetDragY > 24 && velocity > 0.45)) {
      close()
    } else {
      sheetDragY = 0
    }
  }
  function onSheetHandleClick () {
    if (sheetDidDrag) { sheetDidDrag = false; return }
    close()
  }
  // A keyboard or a TV remote: the menu opens on its first item, and closed (Esc, Back, or a pick that stays on the page) it gives
  // the focus back to what opened it; it fell to the page body, from where the remote had to find its way again (review of 3 Dec).
  // Opened with a mouse, the focus stays where it was.
  let menuByKeys = false
  const menuFocus = windowFocusKeeper({
    active: () => (document.activeElement === document.body ? null : document.activeElement),
    frame: () => menuEl,
    isOpen: () => menuOpen,
    controls: (frame) => (menuByKeys ? windowControls(frame) : []),
    later: (fn, ms) => tick().then(() => setTimeout(fn, ms))
  })
  $: menuFocus(menuOpen)
  /** A TV, or a keyboard's focus on what opened the menu (a mouse's or a finger's focus is not :focus-visible). */
  function openedByKeys () {
    try {
      return document.documentElement.classList.contains('tv') || matchMedia('(hover: none) and (pointer: none)').matches || !!document.activeElement?.matches(':focus-visible')
    } catch { return false }
  }
  function run (action) {
    close()
    onAction(action)
  }
  function onWindowKey (/** @type {KeyboardEvent} */ e) {
    // On phone, BottomSheet already handles Escape for this sheet.
    if (!SUPPORTS.isPhone && menuOpen && e.key === 'Escape') {
      e.stopPropagation()
      close()
    }
  }

  let unregisterBack = null
  $: if (!SUPPORTS.isPhone && menuOpen && !unregisterBack) {
    unregisterBack = registerBackOverlay(() => { close(); return true })
  } else if ((!menuOpen || SUPPORTS.isPhone) && unregisterBack) {
    unregisterBack()
    unregisterBack = null
  }
  onDestroy(() => {
    if (menuCloseTimer) { clearTimeout(menuCloseTimer); menuCloseTimer = null }
    if (menuOpenRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(menuOpenRaf); menuOpenRaf = 0 }
    unregisterBack?.()
    unregisterBack = null
  })

  $: label = (action) => (SUPPORTS.isTV || SUPPORTS.isPhone ? '' : (gestures[action] || []).join(', '))
</script>

<svelte:window on:keydown={onWindowKey} />
{#if SUPPORTS.isPhone}
  <BottomSheet open={menuOpen} title={episode != null ? `Episode ${episode}` : 'Episode actions'} onClose={close}>
    <div class='ep-phone-sheet-actions' role='menu'>
      <button type='button' role='menuitem' class='ep-sheet-item' on:click={() => run('torrentSearch')}>
        <Search size='18' strokeWidth='2' /><span class='ep-sheet-text'>Find downloads for episode {episode}</span>
      </button>
      <button type='button' role='menuitem' class='ep-sheet-item' on:click={() => run('download')}>
        <Download size='18' strokeWidth='2' /><span class='ep-sheet-text'>Download episode {episode}</span>
      </button>
      <button type='button' role='menuitem' class='ep-sheet-item' on:click={() => run('playOnline')}>
        <Play size='18' strokeWidth='2' /><span class='ep-sheet-text'>Play episode {episode}</span>
      </button>
      {#if canDelete}
        <button type='button' role='menuitem' class='ep-sheet-item is-danger' on:click={() => run('delete')}>
          <Trash2 size='18' strokeWidth='2' /><span class='ep-sheet-text'>Delete this episode's file</span>
        </button>
      {/if}
      {#if canReport}
        <button type='button' role='menuitem' class='ep-sheet-item' on:click={() => run('wrongEpisode')}>
          <RefreshCw size='18' strokeWidth='2' /><span class='ep-sheet-text'>{WRONG_EPISODE}</span>
        </button>
      {/if}
      {#if canCorrect}
        <button type='button' role='menuitem' class='ep-sheet-item' on:click={() => run('wrongShow')}>
          <FileQuestion size='18' strokeWidth='2' /><span class='ep-sheet-text'>{WRONG_SHOW}</span>
        </button>
      {/if}
      {#if byViewer}
        <button type='button' role='menuitem' class='ep-sheet-item' on:click={() => run('matchAgain')}>
          <RotateCcw size='18' strokeWidth='2' /><span class='ep-sheet-text'>{MATCH_AGAIN}</span>
        </button>
      {/if}
      <div class='ep-sheet-sep'></div>
      <button type='button' role='menuitem' class='ep-sheet-item' on:click={() => run('animeInfo')}>
        <Info size='18' strokeWidth='2' /><span class='ep-sheet-text'>Open show page</span>
      </button>
    </div>
  </BottomSheet>
{:else if menuRendered}
  <div class='menu-layer' class:menu-open={menuShown} bind:this={menuLayerEl} use:portal>
    <button type='button' class='menu-backdrop not-reactive' aria-label='Close menu' on:click={close} on:contextmenu|preventDefault={close}></button>
    <div bind:this={menuEl} class='card-menu' style:left={`${menuX}px`} style:top={`${menuY}px`} role='menu'>
      <button type='button' role='menuitem' class='card-menu-item' on:click={() => run('torrentSearch')}>
        <Search size='1.8rem' class='menu-icon' /><span class='menu-item-text'>Find downloads for episode {episode}</span>
        {#if label('torrentSearch')}<span class='menu-gesture'>{label('torrentSearch')}</span>{/if}
      </button>
      <!-- An Android TV streams and keeps nothing locally (owner rule R528); when a remote server is configured (item 2.51),
           it offers downloading this episode to the PC or custom server. -->
      {#if !SUPPORTS.isTV || $remoteServerEnabled}
        <button type='button' role='menuitem' class='card-menu-item' on:click={() => run('download')}>
          <Download size='1.8rem' class='menu-icon' /><span class='menu-item-text'>{SUPPORTS.isTV ? `Download episode ${episode} on ${$remoteServerLabel}` : `Download episode ${episode}`}</span>
          {#if !SUPPORTS.isTV && label('download')}<span class='menu-gesture'>{label('download')}</span>{/if}
        </button>
      {/if}
      <button type='button' role='menuitem' class='card-menu-item' on:click={() => run('playOnline')}>
        <Play size='1.8rem' class='menu-icon' /><span class='menu-item-text'>Play episode {episode}</span>
        {#if label('playOnline')}<span class='menu-gesture'>{label('playOnline')}</span>{/if}
      </button>
      {#if canDelete}
        <button type='button' role='menuitem' class='card-menu-item danger' on:click={() => run('delete')}>
          <Trash2 size='1.8rem' class='menu-icon' /><span class='menu-item-text'>Delete this episode's file</span>
        </button>
      {/if}
      {#if canReport}
        <button type='button' role='menuitem' class='card-menu-item' on:click={() => run('wrongEpisode')}>
          <RefreshCw size='1.8rem' class='menu-icon' /><span class='menu-item-text'>{WRONG_EPISODE}</span>
        </button>
      {/if}
      {#if canCorrect}
        <button type='button' role='menuitem' class='card-menu-item' title={WRONG_SHOW_TIP} on:click={() => run('wrongShow')}>
          <FileQuestion size='1.8rem' class='menu-icon' /><span class='menu-item-text'>{WRONG_SHOW}</span>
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
  .menu-layer:not(.menu-open) {
    pointer-events: none;
  }
  .menu-layer .card-menu {
    transform-origin: top left;
    opacity: 0;
    transform: translate3d(0, -4px, 0) scale(0.97);
    transition: opacity 140ms cubic-bezier(0.22, 1, 0.36, 1), transform 140ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .menu-layer.menu-open .card-menu {
    opacity: 1;
    transform: none;
  }
  .menu-layer:not(.menu-open) .card-menu {
    transition: opacity 105ms cubic-bezier(0.4, 0, 1, 1), transform 105ms cubic-bezier(0.4, 0, 1, 1);
  }
  :global(:root.tv) .menu-layer .card-menu,
  :global(:root.tv) .menu-layer .menu-backdrop {
    transition: none !important;
    transform: none !important;
    opacity: 1 !important;
  }
  @media (prefers-reduced-motion: reduce) {
    .menu-layer .card-menu,
    .menu-layer .menu-backdrop {
      transition: none !important;
    }
  }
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
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
    transition: background-color 0.12s ease;
  }
  .ep-sheet-item:active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  .ep-sheet-item.is-danger {
    color: var(--phone-danger-text, hsl(352, 90%, 76%));
  }
  .ep-sheet-item :global(svg) {
    flex-shrink: 0;
    opacity: 0.9;
  }
  .ep-sheet-text {
    flex: 1 1 auto;
    min-width: 0;
  }
  .ep-sheet-sep {
    height: 1px;
    margin: 6px 4px;
    background: var(--phone-hairline, hsla(var(--white-color-hsl), 0.07));
  }
</style>
