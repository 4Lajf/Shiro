<script>
  // The right-click menu of an episode row in a show's Library panel. Every gesture the row answers to is in it, named beside
  // its entry (owner 2026-11-10: hidden gestures are fine "as long as context menu documents this").
  import { tick } from 'svelte'
  import { Search, Download, Play, Trash2, Info, FileQuestion, RotateCcw, RefreshCw } from 'lucide-svelte'
  import { WRONG_SHOW, WRONG_SHOW_TIP, MATCH_AGAIN } from '@/modules/library/wrongShow.js'
  import { WRONG_EPISODE } from '@/modules/library/wrongEpisodeCore.js'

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
    menuOpen = true
    await tick()
    ensureBody(menuLayerEl)
    clampMenu(e?.clientX ?? 0, e?.clientY ?? 0)
  }
  export function close () {
    menuOpen = false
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

  $: label = (action) => (gestures[action] || []).join(', ')
</script>

<svelte:window on:keydown={onWindowKey} />
{#if menuOpen}
  <div class='menu-layer' bind:this={menuLayerEl} use:portal>
    <button type='button' class='menu-backdrop' aria-label='Close menu' on:click={close} on:contextmenu|preventDefault={close}></button>
    <div bind:this={menuEl} class='card-menu' style='left: {menuX}px; top: {menuY}px;' role='menu'>
      <button type='button' class='card-menu-item' on:click={() => run('torrentSearch')}>
        <Search size='1.4rem' class='menu-icon' /><span class='menu-item-text'>Find downloads for episode {episode}</span>
        {#if label('torrentSearch')}<span class='menu-gesture'>{label('torrentSearch')}</span>{/if}
      </button>
      <button type='button' class='card-menu-item' on:click={() => run('download')}>
        <Download size='1.4rem' class='menu-icon' /><span class='menu-item-text'>Download episode {episode}</span>
        {#if label('download')}<span class='menu-gesture'>{label('download')}</span>{/if}
      </button>
      <button type='button' class='card-menu-item' on:click={() => run('playOnline')}>
        <Play size='1.4rem' class='menu-icon' /><span class='menu-item-text'>Play episode {episode}</span>
        {#if label('playOnline')}<span class='menu-gesture'>{label('playOnline')}</span>{/if}
      </button>
      {#if canDelete}
        <button type='button' class='card-menu-item' on:click={() => run('delete')}>
          <Trash2 size='1.4rem' class='menu-icon' /><span class='menu-item-text'>Delete this episode's file</span>
        </button>
      {/if}
      {#if canReport}
        <button type='button' class='card-menu-item' on:click={() => run('wrongEpisode')}>
          <RefreshCw size='1.4rem' class='menu-icon' /><span class='menu-item-text'>{WRONG_EPISODE}</span>
        </button>
      {/if}
      {#if canCorrect}
        <button type='button' class='card-menu-item' title={WRONG_SHOW_TIP} on:click={() => run('wrongShow')}>
          <FileQuestion size='1.4rem' class='menu-icon' /><span class='menu-item-text'>{WRONG_SHOW}</span>
        </button>
      {/if}
      {#if byViewer}
        <button type='button' class='card-menu-item' on:click={() => run('matchAgain')}>
          <RotateCcw size='1.4rem' class='menu-icon' /><span class='menu-item-text'>{MATCH_AGAIN}</span>
        </button>
      {/if}
      <div class='menu-sep'></div>
      <button type='button' class='card-menu-item' on:click={() => run('animeInfo')}>
        <Info size='1.4rem' class='menu-icon' /><span class='menu-item-text'>Open show page</span>
        {#if label('animeInfo')}<span class='menu-gesture'>{label('animeInfo')}</span>{/if}
      </button>
    </div>
  </div>
{/if}

<style>
  .menu-layer {
    position: fixed;
    inset: 0;
    z-index: 100000;
    pointer-events: none;
  }
  .menu-backdrop {
    position: fixed;
    inset: 0;
    background: transparent;
    border: none;
    padding: 0;
    pointer-events: auto;
  }
  .card-menu {
    position: fixed;
    z-index: 1;
    min-width: 26rem;
    max-width: 34rem;
    padding: 0.4rem 0;
    background: var(--tip-bg);
    border: var(--tip-border);
    border-radius: var(--tip-radius);
    box-shadow: var(--tip-shadow);
    pointer-events: auto;
  }
  .card-menu-item {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    width: 100%;
    border: none;
    background: transparent;
    color: inherit;
    text-align: left;
    padding: 0.55rem 1rem;
    font-size: 1.3rem;
    cursor: pointer;
    scale: 1 !important;
  }
  .card-menu-item:hover {
    background: rgba(255, 255, 255, 0.08);
  }
  .card-menu :global(.menu-icon) {
    flex-shrink: 0;
    opacity: 0.9;
  }
  .menu-item-text {
    flex: 1;
    min-width: 0;
  }
  /* The gesture that does the same thing, named the way the Settings cards name it. */
  .menu-gesture {
    flex-shrink: 0;
    margin-left: 1.5rem;
    font-size: 1.2rem;
    color: var(--dm-muted-text-color);
  }
  .menu-sep {
    height: 1px;
    margin: 0.35rem 0;
    background: var(--tip-divider);
  }
</style>
