<script>
  /**
   * One app-level notice for every episode automatic downloads could not take.
   *
   * Trigger: Shiru-native dark rounded rectangle with a single red status dot (`N failed downloads`).
   * Popover list: One flat dark panel with hairline dividers between shows, grey reason text, and
   * borderless icon actions (Retry, Pick release, Dismiss) that stay quiet until hovered.
   *
   * Rendered in compact app-native layouts so there are never two stacked bottom bars:
   * - `mode="inline"`: an alert button inside the Downloads bar when that bar is visible.
   * - `mode="floating"`: a compact bottom-right floating alert button when the Downloads bar is hidden.
   * - `mode="bar"`: full-width bar fallback (only if mounted standalone).
   */
  import { onMount, tick } from 'svelte'
  import { cubicOut } from 'svelte/easing'
  import { ChevronUp, RotateCw, Search, X } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { modal } from '@/modules/navigation.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { mediaCache } from '@/modules/cache.js'
  import { decisionReasonText } from '@/modules/seasonal/grab/reasons.js'
  import { retryGrab } from '@/modules/seasonal/grab/client.js'
  import { decisionQueue, dismissDecision, dismissAllDecisions, startDecisionQueue } from '@/modules/seasonal/grab/decisionQueue.js'

  /** @type {'inline' | 'floating' | 'bar'} */
  export let mode = 'bar'

  let open = false
  let panelSettled = false
  let retryingAll = false
  let showScrollFade = false
  /** @type {Set<number>} */
  let retryingShows = new Set()
  /** @type {HTMLElement} */
  let root
  /** @type {HTMLElement | null} */
  let listEl = null

  // Deliberately never stopped: the queue is app-level state and this component is mounted
  // once for the life of the window. Tearing it down would leave a remount with an empty list
  // until the next ledger change.
  onMount(startDecisionQueue)

  $: decisions = $decisionQueue || []
  $: count = decisions.length
  $: if (!count) open = false
  $: if (!open) {
    panelSettled = false
    showScrollFade = false
  } else if (prefersReducedMotion() || SUPPORTS.isTV) {
    panelSettled = true
  }
  $: fullSentence = `${count} episode${count === 1 ? '' : 's'} could not be downloaded automatically`
  $: grouped = groupByShow(decisions, $mediaCache)
  $: showCount = grouped.length
  $: if (open && panelSettled && listEl && grouped) tick().then(syncScrollFade)

  function formatEpisodeRange (items) {
    const eps = [...new Set((items || []).map((d) => Number(d.episode)).filter((n) => Number.isFinite(n)))].sort((a, b) => a - b)
    if (!eps.length) return ''
    const out = []
    let a = null
    let b = null
    const push = () => out.push(a === b ? `${a}` : `${a}–${b}`)
    for (const n of eps) {
      if (a === null) {
        a = b = n
      } else if (n === b + 1) {
        b = n
      } else {
        push()
        a = b = n
      }
    }
    if (a !== null) push()
    return `Ep ${out.join(', ')}`
  }

  function groupByShow (list, cache) {
    /** @type {Map<number, { anilistId: number, title: string, cover: string, items: any[], reasons: Set<string>, oldest: number, reasonSummary?: string, epRange?: string }>} */
    const map = new Map()
    for (const d of list || []) {
      const id = Number(d.anilistId)
      let g = map.get(id)
      if (!g) {
        g = {
          anilistId: id,
          title: d.title || cache?.[id]?.title?.userPreferred || `#${id}`,
          cover: d.cover || cache?.[id]?.coverImage?.medium || '',
          items: [],
          reasons: new Set(),
          oldest: d.since || 0
        }
        map.set(id, g)
      }
      g.items.push(d)
      g.reasons.add(decisionReasonText(d.reason))
      if (d.since && (!g.oldest || d.since < g.oldest)) g.oldest = d.since
    }
    const groups = [...map.values()]
    for (const g of groups) {
      g.items.sort((a, b) => Number(a.episode) - Number(b.episode))
      g.reasonSummary = [...g.reasons].join(' · ')
      g.epRange = formatEpisodeRange(g.items)
    }
    groups.sort((a, b) => a.oldest - b.oldest || a.title.localeCompare(b.title))
    return groups
  }

  function openSearch (decision) {
    const media = $mediaCache[decision.anilistId]
    if (!media) return
    open = false
    modal.open(modal.TORRENT_MENU, { media, episode: decision.episode })
  }

  function dismissShow (group) {
    for (const d of group.items) {
      dismissDecision(d.anilistId, d.episode, d.reason)
    }
  }

  async function retryShow (group) {
    if (retryingShows.has(group.anilistId)) return
    retryingShows = new Set([...retryingShows, group.anilistId])
    try {
      for (const d of group.items) {
        await retryGrab({ anilistId: d.anilistId, episode: d.episode }).catch(() => {})
      }
    } finally {
      const next = new Set(retryingShows)
      next.delete(group.anilistId)
      retryingShows = next
    }
  }

  async function retryAll () {
    if (retryingAll || !grouped.length) return
    retryingAll = true
    try {
      await Promise.all(grouped.map((g) => retryShow(g)))
    } finally {
      retryingAll = false
    }
  }

  function markAllRead () {
    open = false
    dismissAllDecisions()
  }

  function syncScrollFade () {
    if (!listEl) { showScrollFade = false; return }
    showScrollFade = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight > 6
  }

  function trackList (node) {
    listEl = node
    syncScrollFade()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncScrollFade) : null
    observer?.observe(node)
    return {
      destroy () {
        observer?.disconnect()
        if (listEl === node) listEl = null
      }
    }
  }

  function outside (event) {
    if (open && root && !root.contains(event.target)) open = false
  }

  function prefersReducedMotion () {
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  }

  function onPanelTransitionEnd (event) {
    if (event.target !== event.currentTarget || event.propertyName !== 'grid-template-rows') return
    if (open) {
      panelSettled = true
      syncScrollFade()
    }
  }

  function bannerMotion (node, { duration = 220, y = 0.7, scale = 0.96, easing = cubicOut, out = false } = {}) {
    if (prefersReducedMotion() || SUPPORTS.isTV) return { duration: 0 }
    return {
      duration,
      easing,
      css: (t, u) => `
        opacity: ${t.toFixed(4)};
        transform: translateY(${(u * y).toFixed(3)}rem) scale(${(scale + (1 - scale) * t).toFixed(4)});
        transform-origin: bottom right;
        will-change: transform, opacity;
        ${out ? 'pointer-events: none;' : ''}
      `
    }
  }

  function rowMotion (node, { duration = 200, easing = cubicOut, out = false } = {}) {
    if (prefersReducedMotion() || SUPPORTS.isTV) return { duration: 0 }
    const style = getComputedStyle(node)
    const opacity = +style.opacity || 1
    const height = parseFloat(style.height) || 0
    const paddingTop = parseFloat(style.paddingTop) || 0
    const paddingBottom = parseFloat(style.paddingBottom) || 0
    const borderTopWidth = parseFloat(style.borderTopWidth) || 0
    return {
      duration,
      easing,
      css: (t) => `
        overflow: hidden;
        min-height: 0;
        opacity: ${(t * opacity).toFixed(4)};
        height: ${(t * height).toFixed(2)}px;
        padding-top: ${(t * paddingTop).toFixed(2)}px;
        padding-bottom: ${(t * paddingBottom).toFixed(2)}px;
        border-top-width: ${(t * borderTopWidth).toFixed(2)}px;
        ${out ? 'pointer-events: none;' : ''}
      `
    }
  }
</script>

<svelte:window on:pointerdown={outside} on:keydown={(e) => { if (e.key === 'Escape') open = false }} />

{#if count}
  <div
    class='decision-banner'
    class:mode-bar={mode === 'bar'}
    class:mode-inline={mode === 'inline'}
    class:mode-floating={mode === 'floating'}
    class:bg-dark-light={mode === 'bar'}
    class:border-top={mode === 'bar'}
    class:flex-shrink-0={mode === 'bar' || mode === 'inline'}
    class:w-full={mode === 'bar'}
    bind:this={root}
    in:bannerMotion={{ duration: 220, y: mode === 'floating' ? 0.8 : 0.3, scale: 0.96, easing: cubicOut }}
    out:bannerMotion={{ duration: 180, y: mode === 'floating' ? 0.6 : 0.25, scale: 0.96, easing: cubicOut, out: true }}
  >
    <div
      class='decision-panel-shell'
      class:open
      aria-hidden={!open}
      inert={!open ? true : undefined}
      on:transitionend={onPanelTransitionEnd}
    >
      <div class='decision-panel-clip'>
        <div
          class='decision-panel'
          class:scroll-fade={open && panelSettled && showScrollFade}
          role='region'
          aria-label={fullSentence}
        >
        <div class='decision-panel-head'>
          <div class='head-left'>
            <span class='status-dot' aria-hidden='true' />
            <div class='head-title-group'>
              <span class='decision-panel-title'>Failed downloads</span>
              <span class='decision-panel-sub'>{showCount} show{showCount === 1 ? '' : 's'}</span>
            </div>
          </div>
          <div class='head-actions'>
            <button
              type='button'
              class='panel-text-btn'
              disabled={retryingAll}
              use:click={retryAll}
            >
              <RotateCw size='1.2rem' class={retryingAll ? 'spin' : ''} />
              <span>Retry all</span>
            </button>
            <button
              type='button'
              class='panel-text-btn'
              use:click={markAllRead}
            >
              <span>Dismiss all</span>
            </button>
          </div>
        </div>

        <ul class='decision-list' use:trackList on:scroll={syncScrollFade}>
          {#each grouped as group (group.anilistId)}
            {@const first = group.items[0]}
            {@const single = group.items.length === 1 ? first : null}
            {@const busy = retryingShows.has(group.anilistId)}
            <li
              class='decision-row'
              in:rowMotion={{ duration: 200, easing: cubicOut }}
              out:rowMotion={{ duration: 160, easing: cubicOut, out: true }}
              on:introend={syncScrollFade}
              on:outroend={syncScrollFade}
            >
              <button
                type='button'
                class='row-hit'
                use:click={() => openSearch(first)}
              >
                {#if group.cover}
                  <img class='decision-cover' src={group.cover} alt='' loading='lazy' />
                {:else}
                  <span class='decision-cover decision-cover-empty' aria-hidden='true' />
                {/if}
                <div class='row-text'>
                  <div class='decision-title' title={group.title} data-tip-overflow>{group.title}</div>
                  <div class='decision-sub' title={group.epRange ? `${group.epRange} · ${group.reasonSummary}` : group.reasonSummary} data-tip-overflow>
                    {#if group.epRange}<b>{group.epRange}</b> · {/if}{group.reasonSummary}
                  </div>
                </div>
              </button>

              <div class='row-actions'>
                <button
                  type='button'
                  class='row-icon-btn'
                  title={single ? `Retry Episode ${single.episode}` : `Retry ${group.items.length} episodes`}
                  aria-label='Retry'
                  disabled={busy}
                  use:click={() => retryShow(group)}
                >
                  <RotateCw size='1.45rem' class={busy ? 'spin' : ''} />
                </button>
                <button
                  type='button'
                  class='row-icon-btn'
                  title={`Pick release for Episode ${first.episode}`}
                  aria-label='Pick release'
                  use:click={() => openSearch(first)}
                >
                  <Search size='1.45rem' />
                </button>
                <button
                  type='button'
                  class='row-icon-btn dismiss'
                  title={single ? 'Dismiss' : `Dismiss all ${group.items.length} episodes`}
                  aria-label='Dismiss'
                  use:click={() => dismissShow(group)}
                >
                  <X size='1.45rem' />
                </button>
              </div>
            </li>
          {/each}
        </ul>
        </div>
      </div>
    </div>

    {#if mode === 'bar'}
      <button
        type='button'
        class='banner-bar d-flex align-items-center w-full text-start bg-transparent border-0 px-20'
        aria-expanded={open}
        use:click={() => { open = !open }}
      >
        <span class='status-dot' aria-hidden='true' />
        <span class='banner-label flex-1 text-truncate text-center'>
          <strong class='banner-count'>{count}</strong>{` failed download${count === 1 ? '' : 's'}`}
        </span>
        <ChevronUp size='1.55rem' class={open ? 'banner-chevron flex-shrink-0 flipped' : 'banner-chevron flex-shrink-0'} />
      </button>
    {:else}
      <button
        type='button'
        class='banner-btn d-flex align-items-center'
        class:floating-btn={mode === 'floating'}
        aria-expanded={open}
        aria-label={fullSentence}
        use:click={() => { open = !open }}
      >
        <span class='status-dot' aria-hidden='true' />
        <span class='banner-label text-truncate'>
          <strong class='banner-count'>{count}</strong>{` failed download${count === 1 ? '' : 's'}`}
        </span>
        <ChevronUp size='1.5rem' class={open ? 'banner-chevron flex-shrink-0 flipped' : 'banner-chevron flex-shrink-0'} />
      </button>
    {/if}
  </div>
{/if}

<style>
  .decision-banner {
    position: relative;
  }
  .decision-banner.mode-floating {
    position: fixed;
    right: 1.8rem;
    bottom: 1.4rem;
    z-index: 40;
  }

  .status-dot {
    flex: none;
    width: 0.8rem;
    height: 0.8rem;
    border-radius: 50%;
    background: #f8627a;
  }

  .banner-bar {
    gap: 0.85rem;
    height: 3.6rem;
    color: rgba(255, 255, 255, 0.9);
    font-size: 1.25rem;
    font-weight: 600;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .banner-bar:hover,
  .banner-bar[aria-expanded='true'] {
    background: rgba(255, 255, 255, 0.06) !important;
    color: #fff;
  }

  /* Transparent inline trigger on the Downloads bar; colour lives in the single status dot only (R6). */
  .banner-btn {
    gap: 0.85rem;
    height: 3rem;
    padding: 0 0.95rem 0 1.1rem;
    border-radius: 0.55rem;
    border: 0;
    background: transparent;
    color: #fff;
    font-size: 1.25rem;
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
    white-space: nowrap;
    max-width: min(30rem, 52vw);
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, border-color 0.15s ease;
  }
  .banner-btn:hover,
  .banner-btn[aria-expanded='true'] {
    background: rgba(255, 255, 255, 0.08);
  }
  .banner-btn.floating-btn {
    height: 3.6rem;
    padding: 0 1rem 0 1.2rem;
    border-radius: 0.6rem;
    background: var(--dark-color-light, #202327);
    border: 0.1rem solid rgba(255, 255, 255, 0.12);
    box-shadow: 0 0.6rem 2rem rgba(0, 0, 0, 0.5);
  }
  .banner-btn.floating-btn:hover,
  .banner-btn.floating-btn[aria-expanded='true'] {
    background: var(--dark-color-very-light, #25282d);
    border-color: rgba(255, 255, 255, 0.22);
  }

  .banner-btn:focus:not(:focus-visible),
  .banner-bar:focus:not(:focus-visible),
  .panel-text-btn:focus:not(:focus-visible),
  .row-hit:focus:not(:focus-visible),
  .row-icon-btn:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none;
  }

  .banner-count {
    color: #fff;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }
  .decision-banner :global(.banner-chevron) {
    color: #a7a8ac;
    transition: rotate 0.28s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .decision-banner :global(.banner-chevron.flipped) {
    rotate: 180deg;
  }

  /* Flat dark panel with hairline dividers between shows — folds/unfolds smoothly above the trigger */
  .decision-panel-shell {
    position: absolute;
    right: 0;
    bottom: calc(100% + 0.8rem);
    z-index: 45;
    width: min(44rem, calc(100vw - 3.2rem));
    display: grid;
    grid-template-rows: 0fr;
    opacity: 0;
    transform: translateY(1rem) scale(0.97);
    transform-origin: bottom right;
    border-radius: 0.75rem;
    box-shadow: 0 1.2rem 3.4rem rgba(0, 0, 0, 0.58);
    visibility: hidden;
    pointer-events: none;
    will-change: grid-template-rows, transform, opacity;
    transition:
      grid-template-rows 0.24s cubic-bezier(0.4, 0, 0.2, 1),
      transform 0.24s cubic-bezier(0.4, 0, 0.2, 1),
      opacity 0.18s ease-out,
      visibility 0s linear 0.24s;
  }
  .decision-panel-shell.open {
    grid-template-rows: 1fr;
    opacity: 1;
    transform: translateY(0) scale(1);
    visibility: visible;
    pointer-events: auto;
    transition:
      grid-template-rows 0.3s cubic-bezier(0.22, 1, 0.36, 1),
      transform 0.3s cubic-bezier(0.22, 1, 0.36, 1),
      opacity 0.2s ease-out,
      visibility 0s linear 0s;
  }
  :global(:root.tv) .decision-panel-shell,
  :global(:root.tv) .decision-panel-shell.open {
    transition: none !important;
  }
  .decision-panel-clip {
    overflow: hidden;
    min-height: 0;
    border-radius: 0.75rem;
    background: var(--dark-color-light, #202327);
    border: 0.1rem solid rgba(255, 255, 255, 0.1);
  }
  .decision-panel {
    position: relative;
    max-height: 54vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    white-space: normal;
  }
  .decision-panel::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 3.2rem;
    background: linear-gradient(rgba(32, 35, 39, 0), var(--dark-color-light, #202327));
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.15s ease;
  }
  .decision-panel.scroll-fade::after {
    opacity: 1;
  }
  .mode-bar .decision-panel-shell {
    right: 1.6rem;
    bottom: calc(100% + 0.6rem);
  }

  .decision-panel-head {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    min-height: 4.6rem;
    padding: 0.9rem 1.2rem;
    background: var(--dark-color, #17191c);
    border-bottom: 0.1rem solid rgba(255, 255, 255, 0.07);
  }
  .head-left {
    display: flex;
    align-items: center;
    gap: 0.9rem;
    min-width: 0;
  }
  .head-title-group {
    display: flex;
    align-items: baseline;
    gap: 0.8rem;
    min-width: 0;
  }
  .decision-panel-title {
    font-size: 1.35rem;
    font-weight: 700;
    line-height: 1.2;
    color: #fff;
    white-space: nowrap;
  }
  .decision-panel-sub {
    font-size: 1.15rem;
    line-height: 1.2;
    color: #a7a8ac;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .head-actions {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    flex: none;
  }
  .panel-text-btn {
    height: 2.6rem;
    padding: 0 0.75rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    border: 0;
    border-radius: 0.45rem;
    background: transparent;
    color: #d5d6da;
    font-size: 1.15rem;
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.14s ease, color 0.14s ease;
  }
  .panel-text-btn :global(svg) {
    display: block;
    flex: none;
    position: relative;
    top: -0.08rem;
  }
  .panel-text-btn:hover {
    background: rgba(255, 255, 255, 0.1);
    color: #fff;
  }
  .panel-text-btn:disabled {
    opacity: 0.55;
    cursor: wait;
  }

  .decision-list {
    list-style: none;
    margin: 0;
    padding: 0;
    min-height: 0;
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
  }
  .decision-list::-webkit-scrollbar {
    width: 0.5rem;
  }
  .decision-list::-webkit-scrollbar-track {
    background: transparent;
  }
  .decision-list::-webkit-scrollbar-thumb {
    background: rgba(255, 255, 255, 0.2);
    border-radius: 999px;
  }
  .decision-row {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    padding: 0.45rem 0.7rem 0.45rem 1.2rem;
    transition: background 0.14s ease;
  }
  .decision-row + .decision-row {
    border-top: 0.1rem solid rgba(255, 255, 255, 0.06);
  }
  .decision-row:hover {
    background: rgba(255, 255, 255, 0.028);
  }

  .row-hit {
    display: flex;
    align-items: center;
    gap: 1.2rem;
    flex: 1;
    min-width: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
  }
  .decision-cover {
    flex: none;
    width: 4.4rem;
    height: 6.2rem;
    border-radius: 0.4rem;
    object-fit: cover;
    background: rgba(255, 255, 255, 0.06);
  }
  .decision-cover-empty {
    display: inline-block;
  }
  .row-text {
    flex: 1;
    min-width: 0;
  }
  .decision-title {
    color: #fff;
    font-size: 1.35rem;
    font-weight: 700;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .decision-sub {
    margin-top: 0.35rem;
    font-size: 1.2rem;
    line-height: 1.3;
    color: #a7a8ac;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .decision-sub b {
    color: #d5d6da;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  /* Quiet borderless icons until hovered */
  .row-actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 0.2rem;
  }
  .row-icon-btn {
    width: 2.8rem;
    height: 2.8rem;
    display: grid;
    place-items: center;
    flex: none;
    border: 0;
    border-radius: 0.45rem;
    background: transparent;
    color: rgba(255, 255, 255, 0.6);
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.14s ease, color 0.14s ease;
  }
  .row-icon-btn:hover {
    background: rgba(255, 255, 255, 0.1);
    color: #fff;
  }
  .row-icon-btn.dismiss {
    color: rgba(255, 255, 255, 0.42);
  }
  .row-icon-btn.dismiss:hover {
    color: #fff;
  }
  .row-icon-btn:disabled {
    opacity: 0.5;
    cursor: wait;
  }
  /* Native Android TV Tier 2/3/5 focus treatments for DecisionBanner controls (overrides transform: none !important). */
  :global(:root.tv) .panel-text-btn,
  :global(:root.tv) .row-icon-btn,
  :global(:root.tv) .banner-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .banner-btn:focus,
  :global(:root.tv) .banner-bar:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .banner-btn:focus .banner-count,
  :global(:root.tv) .banner-bar:focus .banner-count,
  :global(:root.tv) .banner-btn:focus :global(svg),
  :global(:root.tv) .banner-bar:focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .panel-text-btn:not(:disabled):focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
  }
  :global(:root.tv) .row-icon-btn:not(:disabled):focus {
    outline: none !important;
    border-radius: var(--base-border-radius, 0.4rem) !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-disc) !important;
    transform: scale(var(--tv-scale-icon, 1.12)) !important;
  }
  :global(:root.tv) .panel-text-btn:not(:disabled):focus :global(svg),
  :global(:root.tv) .row-icon-btn:not(:disabled):focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .row-hit:focus {
    outline: none !important;
    border-radius: 0.6rem;
    background: var(--tv-fill-row, rgba(255, 255, 255, 0.2)) !important;
    box-shadow: none !important;
  }

  .decision-banner :global(.spin) {
    animation: decisionSpin 0.85s linear infinite;
  }
  @keyframes decisionSpin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }

  @media (prefers-reduced-motion: reduce) {
    .decision-banner :global(.banner-chevron),
    .decision-panel-shell,
    .decision-panel-shell.open,
    .decision-panel::after {
      transition: none;
    }
  }
</style>
