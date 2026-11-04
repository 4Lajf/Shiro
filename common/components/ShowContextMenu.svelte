<script>
  // The one right-click menu of a show, wherever a show is shown (owner 2026-11-02: "unify the context menus so they are
  // the same in the same places"): the seasonal poster's menu, item for item. A surface adds its own items only below,
  // in the `extra` slot, and says through `hints` which items its own mouse clicks also do.
  import { tick } from 'svelte'
  import { Search, Download, Play, MonitorPlay } from 'lucide-svelte'
  import { toast } from 'svelte-sonner'
  import MouseHint from '@/components/MouseHint.svelte'
  import { modal } from '@/modules/navigation.js'
  import { openAnimeDetails } from '@/modules/seasonal/hooks.js'
  import { grabShow, grabMissing, openGrabDebug } from '@/modules/seasonal/grab/client.js'
  import { reasonLabel } from '@/modules/seasonal/grab/reasons.js'
  import { updateSeasonalSettings, seasonalSettings } from '@/modules/seasonal/settings.js'
  import { openOverridesPanel } from '@/modules/seasonal/overridesPanel.js'
  import { effectivePreferredGroup, clearGroup, groupAffinityVersion } from '@/modules/seasonal/grab/groupAffinity.js'

  /** @type {import('@/modules/seasonal/types.js').MissedCard & { targetEpisode?: number | null }} */
  export let card
  /** @type {{ search?: string, downloadBest?: string, streamBest?: string, details?: string }} the card's own mouse action per item ('left' | 'dbl' | 'middle') */
  export let hints = {}
  /** True while a download this menu started is being looked for (the card can show it too). */
  export let grabbing = false
  export let menuOpen = false

  $: media = card?.media
  $: airedCount = Math.max(0, card?.latestAired || 0)
  $: watchedCount = Math.min(Math.max(0, card?.progress || 0), airedCount || card?.progress || 0)
  $: behindCount = Math.max(0, card?.behind || (airedCount - watchedCount))
  /** The episode the menu acts on: the card's own episode, else the next unwatched aired one. */
  $: grabTargetEp = card?.targetEpisode ?? (behindCount > 0 ? (Number(card?.nextEpisode) || watchedCount + 1) : null)
  $: hasAiredActions = grabTargetEp != null
  $: showEnabled = $seasonalSettings.perShow?.[media?.id]?.enabled !== false
  $: groupPref = ($groupAffinityVersion, effectivePreferredGroup(media?.id, $seasonalSettings.perShow?.[media?.id]?.preferredGroup))
  $: hasLearnedGroup = ($groupAffinityVersion, !!groupPref && groupPref.source === 'learned')

  let menuX = 0
  let menuY = 0
  let menuEl = null
  let menuLayerEl = null

  /** Keep overlays on document.body — card scale/filter break position:fixed. */
  function ensureBody (node) {
    if (node && node.parentNode !== document.body) document.body.appendChild(node)
  }

  function portal (node) {
    ensureBody(node)
    return {
      update () { ensureBody(node) },
      destroy () {
        if (node.parentNode) node.parentNode.removeChild(node)
      }
    }
  }

  /**
   * Place a fixed menu at viewport (clientX, clientY), then correct if a
   * transformed/filtered ancestor still skews getBoundingClientRect.
   */
  function clampMenu (clientX, clientY) {
    if (!menuEl) return
    const pad = 8
    const w = menuEl.offsetWidth || 220
    const h = menuEl.offsetHeight || 200
    let x = Math.min(Math.max(pad, clientX), Math.max(pad, window.innerWidth - w - pad))
    let y = Math.min(Math.max(pad, clientY), Math.max(pad, window.innerHeight - h - pad))

    menuEl.style.left = `${x}px`
    menuEl.style.top = `${y}px`

    const rect = menuEl.getBoundingClientRect()
    const dx = x - rect.left
    const dy = y - rect.top
    if (dx || dy) {
      x += dx
      y += dy
      menuEl.style.left = `${x}px`
      menuEl.style.top = `${y}px`
    }

    menuX = x
    menuY = y
  }

  /** Open the menu at a mouse event's position (a card's `contextmenu`). */
  export async function open (e) {
    e?.preventDefault?.()
    e?.stopPropagation?.()
    const clientX = e?.clientX ?? 0
    const clientY = e?.clientY ?? 0
    menuX = clientX
    menuY = clientY
    menuOpen = true
    await tick()
    ensureBody(menuLayerEl)
    clampMenu(clientX, clientY)
    requestAnimationFrame(() => {
      ensureBody(menuLayerEl)
      clampMenu(clientX, clientY)
    })
  }

  export function close () {
    menuOpen = false
  }

  /** Esc closes the menu, as the release card's menu does (owner 2026-11-01: "the context meni doesnt close on ESC"). */
  function onWindowKey (/** @type {KeyboardEvent} */ e) {
    if (menuOpen && e.key === 'Escape') {
      e.stopPropagation()
      close()
    }
  }

  /** Episode to search / grab / watch for this card. */
  function targetEpisode () {
    if (grabTargetEp != null) return grabTargetEp
    const latest = Number(card?.latestAired)
    return Number.isFinite(latest) && latest >= 1 ? latest : null
  }

  /** @param {{ autoplayBest?: boolean }} [opts] */
  export function search (opts = {}) {
    close()
    if (!media?.id) return
    const ep = targetEpisode()
    if (ep == null) {
      openAnimeDetails(media)
      return
    }
    modal.open(modal.TORRENT_MENU, { media, episode: ep, autoplayBest: !!opts.autoplayBest })
  }

  export function streamBest () {
    search({ autoplayBest: true })
  }

  /**
   * A hand grab that took nothing for its episode (`grabShow`'s `picker`): the user picks, in
   * the search modal for that episode, rather than AutoGrab falling back to another group.
   * @param {{ episode: number, reason: string }} picker
   */
  function openGrabPicker (picker) {
    if (!media?.id) return
    toast.message(reasonLabel(picker.reason))
    modal.open(modal.TORRENT_MENU, { media, episode: picker.episode })
  }

  async function runGrab (fn, okMsg, debug = false) {
    close()
    if (!media?.id || grabbing) return
    grabbing = true
    try {
      const res = await fn(debug)
      if (debug) {
        toast.message('Debug run finished')
        console.info('[AutoGrab debug]', res?.debug || res)
        openGrabDebug({ anilistId: media?.id })
        return
      }
      if (res?.picker) openGrabPicker(res.picker)
      else if (res?.ok) toast.success(okMsg)
      else toast.message(reasonLabel(res?.reason || 'no_match'))
    } catch (err) {
      toast.error(err?.message || 'Grab failed')
    } finally {
      grabbing = false
    }
  }

  /** @param {{ shiftKey?: boolean }} [e] Shift: a debug grab. */
  export function downloadBest (e) {
    if (grabTargetEp == null) return
    const ep = grabTargetEp
    return runGrab(
      // A click, not a poll: ask every host and wait, and fall through to the extended
      // mirrors rather than reporting nothing found.
      (dbg) => grabShow({ anilistId: media.id, episode: ep, debug: dbg, thorough: true }),
      `Episode ${ep} queued`,
      !!e?.shiftKey
    )
  }

  function downloadMissing () {
    if (!airedCount || behindCount < 1) return
    const count = behindCount
    return runGrab(
      () => grabMissing({ anilistId: media.id, progress: card.progress, latestAired: card.latestAired }),
      `Downloading ${count || 1} missing episode${count === 1 ? '' : 's'}`
    )
  }

  function openDetails () {
    close()
    openAnimeDetails(media)
  }

  function toggleAutoGrabForShow (enabled) {
    close()
    if (!media?.id) return
    const cur = $seasonalSettings
    const perShow = { ...(cur.perShow || {}) }
    perShow[media.id] = { ...(perShow[media.id] || {}), enabled }
    updateSeasonalSettings({ perShow })
    toast.message(enabled ? 'AutoGrab on for this show' : 'AutoGrab off for this show')
  }

  function resetGroupPreference () {
    close()
    if (!clearGroup(media?.id)) return
    toast.success('Group reset')
  }

  function openFixTheSearch () {
    close()
    openOverridesPanel({ anilistId: media?.id })
  }
</script>

<svelte:window on:keydown={onWindowKey} />
{#if menuOpen}
  <div class='menu-layer' bind:this={menuLayerEl} use:portal>
    <button type='button' class='menu-backdrop' aria-label='Close menu' on:click={close} on:contextmenu|preventDefault={close}></button>
    <div bind:this={menuEl} class='card-menu' style='left: {menuX}px; top: {menuY}px;' role='menu'>
      <button type='button' class='card-menu-item' on:click={() => search()} disabled={grabbing || !hasAiredActions}>
        <Search size='1.4rem' class='menu-icon' />
        <span class='menu-item-text'>{grabTargetEp != null ? `Search episode ${grabTargetEp}` : 'Search'}</span>
        {#if hints.search}<MouseHint button={hints.search} />{/if}
      </button>
      <button type='button' class='card-menu-item' on:click={downloadBest} disabled={grabbing || !hasAiredActions}>
        <Download size='1.4rem' class='menu-icon' />
        <span class='menu-item-text'>{grabTargetEp != null ? `Download episode ${grabTargetEp}` : 'Download best'}</span>
        {#if hints.downloadBest}<MouseHint button={hints.downloadBest} />{/if}
      </button>
      <button type='button' class='card-menu-item' on:click={downloadMissing} disabled={grabbing || behindCount < 1}>
        <Download size='1.4rem' class='menu-icon' />
        <span class='menu-item-text'>Download missing</span>
      </button>
      <button type='button' class='card-menu-item' on:click={streamBest} disabled={grabbing || !hasAiredActions}>
        <Play size='1.4rem' class='menu-icon' />
        <span class='menu-item-text'>{grabTargetEp != null ? `Play episode ${grabTargetEp}` : 'Play best'}</span>
        {#if hints.streamBest}<MouseHint button={hints.streamBest} />{/if}
      </button>
      <button type='button' class='card-menu-item' disabled title='Coming soon'>
        <MonitorPlay size='1.4rem' class='menu-icon' />
        <span class='menu-item-text'>Watch online</span>
      </button>
      <div class='menu-sep'></div>
      <button type='button' class='card-menu-item' on:click={openDetails}>
        <span class='menu-item-text'>Open details</span>
        {#if hints.details}<MouseHint button={hints.details} />{/if}
      </button>
      <button type='button' class='card-menu-item' on:click={() => toggleAutoGrabForShow(!showEnabled)}>
        {showEnabled ? 'Disable AutoGrab for this show' : 'Enable AutoGrab for this show'}
      </button>
      <!-- Sits next to Fix the search because it answers the same question ("why did it
           pick that?"), and naming the group in the label means the user does not have to
           open a panel to find out what they are about to clear. -->
      {#if hasLearnedGroup}
        <button type='button' class='card-menu-item' on:click={resetGroupPreference}>
          Reset group ({groupPref.group})
        </button>
      {/if}
      <button type='button' class='card-menu-item' on:click={openFixTheSearch}>Fix the search…</button>
      {#if $$slots.extra}
        <div class='menu-sep'></div>
        <slot name='extra' {close} />
      {/if}
    </div>
  </div>
{/if}

<style>
  /* Portaled to body — keep layer out of any transformed/filtered ancestors. */
  .menu-layer {
    position: fixed;
    inset: 0;
    z-index: 100000;
    pointer-events: none;
  }
  .menu-backdrop {
    position: fixed;
    inset: 0;
    z-index: 0;
    background: transparent;
    border: none;
    padding: 0;
    pointer-events: auto;
  }
  .card-menu {
    position: fixed;
    z-index: 1;
    min-width: 22rem;
    max-width: 28rem;
    padding: 0.4rem 0;
    /* The app's dropdown panel, the same surface as its tooltips and modal menus. */
    background: var(--tip-bg);
    border: var(--tip-border);
    border-radius: var(--tip-radius);
    box-shadow: var(--tip-shadow);
    pointer-events: auto;
  }
  .card-menu :global(.card-menu-item) {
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
  .card-menu :global(.card-menu-item:hover:not(:disabled)) {
    background: rgba(255, 255, 255, 0.08);
  }
  .card-menu :global(.card-menu-item:disabled) {
    opacity: 0.45;
    cursor: default;
  }
  .card-menu :global(.menu-icon) {
    flex-shrink: 0;
    opacity: 0.9;
  }
  .card-menu :global(.menu-item-text) {
    flex: 1;
    min-width: 0;
  }
  .menu-sep {
    height: 1px;
    margin: 0.35rem 0;
    background: var(--tip-divider);
  }
</style>
