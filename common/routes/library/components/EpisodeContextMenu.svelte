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

  /** @param {MouseEvent} e */
  export async function open (e) {
    e?.preventDefault?.()
    e?.stopPropagation?.()
    menuX = e?.clientX ?? 0
    menuY = e?.clientY ?? 0
    menuByKeys = openedByKeys()
    menuOpen = true
    await tick()
    ensureBody(menuLayerEl)
    clampMenu(e?.clientX ?? 0, e?.clientY ?? 0)
  }
  export function close () {
    menuOpen = false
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
    if (menuOpen && e.key === 'Escape') {
      e.stopPropagation()
      close()
    }
  }

  let unregisterBack = null
  $: if (menuOpen && !unregisterBack) {
    unregisterBack = registerBackOverlay(() => { close(); return true })
  } else if (!menuOpen && unregisterBack) {
    unregisterBack()
    unregisterBack = null
  }
  onDestroy(() => {
    unregisterBack?.()
    unregisterBack = null
  })

  $: label = (action) => (SUPPORTS.isTV ? '' : (gestures[action] || []).join(', '))
</script>

<svelte:window on:keydown={onWindowKey} />
{#if menuOpen}
  <div class='menu-layer' bind:this={menuLayerEl} use:portal>
    <button type='button' class='menu-backdrop' aria-label='Close menu' on:click={close} on:contextmenu|preventDefault={close}></button>
    <div bind:this={menuEl} class='card-menu' style='left: {menuX}px; top: {menuY}px;' role='menu'>
      <button type='button' class='card-menu-item' on:click={() => run('torrentSearch')}>
        <Search size='1.8rem' class='menu-icon' /><span class='menu-item-text'>Find downloads for episode {episode}</span>
        {#if label('torrentSearch')}<span class='menu-gesture'>{label('torrentSearch')}</span>{/if}
      </button>
      <!-- An Android TV streams and keeps nothing locally (owner rule R528); when a remote server is configured (item 2.51),
           it offers downloading this episode to the PC or custom server. -->
      {#if !SUPPORTS.isTV || $remoteServerEnabled}
        <button type='button' class='card-menu-item' on:click={() => run('download')}>
          <Download size='1.8rem' class='menu-icon' /><span class='menu-item-text'>{SUPPORTS.isTV ? `Download episode ${episode} on ${$remoteServerLabel}` : `Download episode ${episode}`}</span>
          {#if !SUPPORTS.isTV && label('download')}<span class='menu-gesture'>{label('download')}</span>{/if}
        </button>
      {/if}
      <button type='button' class='card-menu-item' on:click={() => run('playOnline')}>
        <Play size='1.8rem' class='menu-icon' /><span class='menu-item-text'>Play episode {episode}</span>
        {#if label('playOnline')}<span class='menu-gesture'>{label('playOnline')}</span>{/if}
      </button>
      {#if canDelete}
        <button type='button' class='card-menu-item danger' on:click={() => run('delete')}>
          <Trash2 size='1.8rem' class='menu-icon' /><span class='menu-item-text'>Delete this episode's file</span>
        </button>
      {/if}
      {#if canReport}
        <button type='button' class='card-menu-item' on:click={() => run('wrongEpisode')}>
          <RefreshCw size='1.8rem' class='menu-icon' /><span class='menu-item-text'>{WRONG_EPISODE}</span>
        </button>
      {/if}
      {#if canCorrect}
        <button type='button' class='card-menu-item' title={WRONG_SHOW_TIP} on:click={() => run('wrongShow')}>
          <FileQuestion size='1.8rem' class='menu-icon' /><span class='menu-item-text'>{WRONG_SHOW}</span>
        </button>
      {/if}
      {#if byViewer}
        <button type='button' class='card-menu-item' on:click={() => run('matchAgain')}>
          <RotateCcw size='1.8rem' class='menu-icon' /><span class='menu-item-text'>{MATCH_AGAIN}</span>
        </button>
      {/if}
      <div class='menu-sep'></div>
      <button type='button' class='card-menu-item' on:click={() => run('animeInfo')}>
        <Info size='1.8rem' class='menu-icon' /><span class='menu-item-text'>Open show page</span>
        {#if label('animeInfo')}<span class='menu-gesture'>{label('animeInfo')}</span>{/if}
      </button>
    </div>
  </div>
{/if}
