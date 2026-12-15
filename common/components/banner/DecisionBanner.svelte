<script>
  /**
   * One app-level notice for every episode automatic downloads could not take.
   *
   * Styled with Shiru's shared Design Canvas tokens (Dark & AMOLED reactive, outline-less
   * rounded-rectangle controls, plain lighter-fill highlights, crisp popover entrance without
   * bottom gradient fade overlays). Clicking any show unfolds full plain-language error details
   * and per-episode controls inline.
   *
   * Rendered in compact app-native layouts so there are never two stacked bottom bars:
   * - `mode="inline"`: an alert button inside the Downloads bar when that bar is visible.
   * - `mode="floating"`: a compact bottom-right floating alert button when the Downloads bar is hidden.
   * - `mode="bar"`: full-width bar fallback (only if mounted standalone).
   */
  import { onDestroy, onMount } from 'svelte'
  import { cubicOut } from 'svelte/easing'
  import { ChevronDown, ChevronUp, Lock, RotateCw, Search, Wrench, X } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { prefersReducedMotion, popoverPop, smoothSlide } from '@/modules/motion.js'
  import { modal, registerBackOverlay } from '@/modules/navigation.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { cache, mediaCache } from '@/modules/cache.js'
  import { settings } from '@/modules/settings.js'
  import { humanDayTime } from '@/modules/humanDate.js'
  import { decisionReasonText, eventReasonInfo, reasonInfo } from '@/modules/seasonal/grab/reasons.js'
  import { privatelyAvailableNote } from '@/modules/seasonal/grab/privateAvailability.js'
  import { openOverridesPanel } from '@/modules/seasonal/overridesPanel.js'
  import { retryGrab } from '@/modules/seasonal/grab/client.js'
  import { decisionQueue, dismissDecision, dismissAllDecisions, startDecisionQueue } from '@/modules/seasonal/grab/decisionQueue.js'
  import ErrorDetails from '@/components/ErrorDetails.svelte'

  /** @type {'inline' | 'floating' | 'bar'} */
  export let mode = 'bar'

  const FIX_SEARCH_CODES = new Set(['wrong_group', 'no_result', 'no_match', 'wrong_episode', 'wrong_season', 'parse_failed', 'disabled'])

  let open = false
  let retryingAll = false
  /** @type {Set<number>} */
  let retryingShows = new Set()
  /** @type {Set<string>} */
  let retryingKeys = new Set()
  /** @type {Set<number>} */
  let expandedShows = new Set()
  /** @type {HTMLElement | null} */
  let root = null
  /** @type {HTMLButtonElement | null} */
  let triggerEl = null
  /** @type {(() => void) | null} */
  let unregBack = null

  // Deliberately never stopped: the queue is app-level state and this component is mounted
  // once for the life of the window. Tearing it down would leave a remount with an empty list
  // until the next ledger change.
  onMount(startDecisionQueue)

  $: decisions = $decisionQueue || []
  $: count = decisions.length
  $: if (!count) open = false
  $: if (!open && expandedShows.size) expandedShows = new Set()
  $: fullSentence = `${count} episode${count === 1 ? '' : 's'} could not be downloaded automatically`
  $: grouped = groupByShow(decisions, $mediaCache)
  $: showCount = grouped.length
  $: countSubline = showCount === count
    ? `${showCount} show${showCount === 1 ? '' : 's'}`
    : `${count} episode${count === 1 ? '' : 's'} · ${showCount} show${showCount === 1 ? '' : 's'}`

  $: if (open) {
    if (!unregBack) unregBack = registerBackOverlay(() => { closePanel(false); return true })
  } else if (unregBack) {
    unregBack()
    unregBack = null
  }
  onDestroy(() => { unregBack?.(); unregBack = null })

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

  function rawDetailOf (decision) {
    const ev = decision?.event
    if (!ev) return ''
    const parts = []
    if (ev.reason) parts.push(`reason: ${ev.reason}`)
    if (ev.detail?.cause && ev.detail.cause !== ev.reason) parts.push(`cause: ${ev.detail.cause}`)
    if (ev.detail?.error) parts.push(String(ev.detail.error))
    else if (ev.detail?.message && !ev.detail?.served && !ev.detail?.ranked) parts.push(String(ev.detail.message))
    if (ev.hash || ev.detail?.hash) parts.push(`hash: ${ev.hash || ev.detail.hash}`)
    return parts.join(' · ')
  }

  function decisionItemDetail (decision) {
    const ev = decision?.event || { reason: decision?.reason, status: 'failed' }
    const info = eventReasonInfo(ev)
    const defaultLabel = reasonInfo(decision?.reason).label
    const narrowed = Boolean(info.label && info.label !== defaultLabel)
    const headline = narrowed ? info.label : decisionReasonText(decision?.reason)
    const releaseTitle = String(ev?.title || '').trim()
    const rawGroup = String(ev?.group || '').trim()
    const groupName = rawGroup && !releaseTitle.toLowerCase().includes(`[${rawGroup.toLowerCase()}]`) ? rawGroup : ''
    const privateNote = info.code === 'private_tracker_only' ? '' : privatelyAvailableNote(ev?.privatelyAvailable)
    const deadRetries = Number(ev?.deadRetries) || 0
    const lastTriedAt = Number(ev?.updatedAt) || Number(decision?.since) || 0
    return {
      code: info.code || decision?.reason || '',
      headline,
      summary: info.summary || '',
      detailMessage: info.detailMessage || '',
      releaseTitle,
      groupName,
      privateNote,
      deadRetries,
      lastTriedAt,
      raw: rawDetailOf(decision),
      canFixSearch: FIX_SEARCH_CODES.has(info.code || decision?.reason || '')
    }
  }

  function formatTriedShort (ts) {
    if (!ts) return ''
    return humanDayTime(ts, { weekday: false, shortMonth: true })
  }

  function formatTriedFull (ts) {
    if (!ts) return ''
    return humanDayTime(ts, { weekday: true, relative: false })
  }

  function groupByShow (list, cache) {
    /** @type {Map<number, any>} */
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
          oldest: d.since || 0,
          canFixSearch: false
        }
        map.set(id, g)
      }
      const detail = decisionItemDetail(d)
      g.items.push({ ...d, detail })
      if (detail.headline) g.reasons.add(detail.headline)
      if (detail.canFixSearch) g.canFixSearch = true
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

  function toggleExpanded (anilistId) {
    const next = new Set(expandedShows)
    if (next.has(anilistId)) next.delete(anilistId)
    else next.add(anilistId)
    expandedShows = next
  }

  function closePanel (restoreFocus = false) {
    if (!open) return
    const wasInside = Boolean(root && document.activeElement && root.contains(document.activeElement))
    open = false
    if (restoreFocus && wasInside) triggerEl?.focus({ preventScroll: true })
  }

  async function openSearch (decision) {
    const media = $mediaCache[decision.anilistId] || await cache.requestMedia(decision.anilistId).catch(() => null)
    if (!media) return
    open = false
    modal.open(modal.TORRENT_MENU, { media, episode: decision.episode })
  }

  function openFixSearch (anilistId) {
    open = false
    openOverridesPanel({ anilistId })
  }

  function dismissShow (group) {
    if (expandedShows.has(group.anilistId)) {
      const next = new Set(expandedShows)
      next.delete(group.anilistId)
      expandedShows = next
    }
    for (const d of group.items) {
      dismissDecision(d.anilistId, d.episode, d.reason)
    }
  }

  function dismissSingle (item) {
    dismissDecision(item.anilistId, item.episode, item.reason)
  }

  async function retrySingle (item) {
    if (retryingKeys.has(item.key) || retryingShows.has(item.anilistId)) return
    retryingKeys = new Set([...retryingKeys, item.key])
    try {
      await retryGrab({ anilistId: item.anilistId, episode: item.episode }).catch(() => {})
    } finally {
      const next = new Set(retryingKeys)
      next.delete(item.key)
      retryingKeys = next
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

  function outside (event) {
    if (open && root && !root.contains(event.target)) open = false
  }

  function onWindowKey (event) {
    if (!open || event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    closePanel(true)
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

  function rowMotion (node, { duration = 180, easing = cubicOut, out = false } = {}) {
    if (prefersReducedMotion() || SUPPORTS.isTV) return { duration: 0 }
    const style = getComputedStyle(node)
    const opacity = +style.opacity || 1
    const height = parseFloat(style.height) || 0
    return {
      duration,
      easing,
      css: (t) => `
        overflow: hidden;
        min-height: 0;
        opacity: ${(t * opacity).toFixed(4)};
        height: ${(t * height).toFixed(2)}px;
        ${out ? 'pointer-events: none;' : ''}
      `
    }
  }
</script>

<svelte:window on:pointerdown={outside} on:keydown={onWindowKey} />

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
    {#if open}
      <div
        class='decision-panel'
        role='region'
        aria-label={fullSentence}
        in:popoverPop={{ duration: 150, y: 8, startScale: 0.97 }}
        out:popoverPop={{ duration: 110, y: 6, startScale: 0.97, out: true }}
      >
        <div class='decision-panel-head'>
          <div class='head-left'>
            <span class='status-dot' aria-hidden='true' />
            <div class='head-title-group'>
              <span class='decision-panel-title'>Failed downloads</span>
              <span class='decision-panel-sub'>{countSubline}</span>
            </div>
          </div>
          <div class='head-actions'>
            <button
              type='button'
              class='panel-btn quiet tv-focus-pill'
              title={`Retry all ${count} failed episode${count === 1 ? '' : 's'}`}
              disabled={retryingAll}
              use:click={retryAll}
            >
              <RotateCw size='1.3rem' class={retryingAll ? 'spin' : ''} />
              <span>Retry all</span>
            </button>
            <button
              type='button'
              class='panel-btn danger-quiet tv-focus-danger tv-focus-flat'
              title={`Dismiss all ${count} failed download notice${count === 1 ? '' : 's'}`}
              use:click={markAllRead}
            >
              <span>Dismiss all</span>
            </button>
          </div>
        </div>

        <ul class='decision-list'>
          {#each grouped as group (group.anilistId)}
            {@const first = group.items[0]}
            {@const single = group.items.length === 1 ? first : null}
            {@const busy = retryingShows.has(group.anilistId)}
            {@const expanded = expandedShows.has(group.anilistId)}
            <li
              class='decision-item'
              class:expanded
              in:rowMotion|local={{ duration: 180, easing: cubicOut }}
              out:rowMotion|local={{ duration: 150, easing: cubicOut, out: true }}
            >
              <div class='decision-row'>
                <button
                  type='button'
                  class='row-hit'
                  aria-expanded={expanded}
                  aria-label={expanded ? `Hide error details for ${group.title}` : `Show error details for ${group.title}`}
                  use:click={() => toggleExpanded(group.anilistId)}
                >
                  {#if group.cover}
                    <img class='decision-cover' src={group.cover} alt='' loading='lazy' />
                  {:else}
                    <span class='decision-cover decision-cover-empty' aria-hidden='true' />
                  {/if}
                  <div class='row-text'>
                    <div class='decision-title' class:expanded>{group.title}</div>
                    <div class='decision-sub'>
                      {#if group.epRange}
                        <span class='ep-chip'>{group.epRange}</span>
                      {/if}
                      <span class='reason-inline'>{group.reasonSummary}</span>
                    </div>
                  </div>
                  <ChevronDown size='1.5rem' class={expanded ? 'row-chevron open' : 'row-chevron'} />
                </button>

                <div class='row-actions'>
                  <button
                    type='button'
                    class='row-icon-btn tv-focus-pill'
                    title={single ? `Retry Episode ${single.episode}` : `Retry all ${group.items.length} episodes`}
                    aria-label={single ? `Retry Episode ${single.episode}` : `Retry all ${group.items.length} episodes`}
                    disabled={busy}
                    use:click={() => retryShow(group)}
                  >
                    <RotateCw size='1.45rem' class={busy ? 'spin' : ''} />
                  </button>
                  <button
                    type='button'
                    class='row-icon-btn tv-focus-pill'
                    title={single ? `Pick release for Episode ${single.episode}` : `Pick release for Episode ${first.episode}`}
                    aria-label={single ? `Pick release for Episode ${single.episode}` : `Pick release for Episode ${first.episode}`}
                    use:click={() => openSearch(first)}
                  >
                    <Search size='1.45rem' />
                  </button>
                  <button
                    type='button'
                    class='row-icon-btn dismiss tv-focus-danger tv-focus-flat'
                    title={single ? `Dismiss Episode ${single.episode}` : `Dismiss all ${group.items.length} episodes`}
                    aria-label={single ? `Dismiss Episode ${single.episode}` : `Dismiss all ${group.items.length} episodes`}
                    use:click={() => dismissShow(group)}
                  >
                    <X size='1.45rem' />
                  </button>
                </div>
              </div>

              {#if expanded}
                <div class='decision-detail' transition:smoothSlide|local={{ duration: 170 }}>
                  <div class='detail-episodes'>
                    {#each group.items as item (item.key)}
                      {@const d = item.detail}
                      {@const epBusy = busy || retryingKeys.has(item.key)}
                      {@const triedShort = formatTriedShort(d.lastTriedAt)}
                      {@const triedFull = formatTriedFull(d.lastTriedAt)}
                      <div class='detail-ep'>
                        <div class='detail-ep-head'>
                          <span class='detail-ep-tag'>Ep {item.episode}</span>
                          <span class='detail-ep-reason'>{d.headline}</span>
                          {#if group.items.length > 1}
                            <div class='detail-ep-actions'>
                              <button
                                type='button'
                                class='detail-icon-btn tv-focus-pill'
                                title={`Retry Episode ${item.episode}`}
                                aria-label={`Retry Episode ${item.episode}`}
                                disabled={epBusy}
                                use:click={() => retrySingle(item)}
                              >
                                <RotateCw size='1.3rem' class={epBusy ? 'spin' : ''} />
                              </button>
                              <button
                                type='button'
                                class='detail-icon-btn tv-focus-pill'
                                title={`Pick release for Episode ${item.episode}`}
                                aria-label={`Pick release for Episode ${item.episode}`}
                                use:click={() => openSearch(item)}
                              >
                                <Search size='1.3rem' />
                              </button>
                              <button
                                type='button'
                                class='detail-icon-btn dismiss tv-focus-danger tv-focus-flat'
                                title={`Dismiss Episode ${item.episode}`}
                                aria-label={`Dismiss Episode ${item.episode}`}
                                use:click={() => dismissSingle(item)}
                              >
                                <X size='1.3rem' />
                              </button>
                            </div>
                          {/if}
                        </div>

                        {#if d.summary}
                          <p class='detail-summary'>{d.summary}</p>
                        {/if}
                        {#if d.detailMessage}
                          <p class='detail-meta'>{d.detailMessage}</p>
                        {/if}
                        {#if d.groupName}
                          <div class='detail-meta'>Group: {d.groupName}</div>
                        {/if}
                        {#if d.releaseTitle}
                          <div class='detail-file select-text'>{d.releaseTitle}</div>
                        {/if}
                        {#if d.privateNote}
                          <div class='detail-private'>
                            <Lock size='1.2rem' class='flex-shrink-0' />
                            <span>{d.privateNote}</span>
                          </div>
                        {/if}
                        {#if d.deadRetries > 1 || triedShort}
                          <div class='detail-footnote'>
                            {#if d.deadRetries > 1}
                              <span>Tried {d.deadRetries} releases</span>
                            {/if}
                            {#if d.deadRetries > 1 && triedShort}
                              <span aria-hidden='true'>·</span>
                            {/if}
                            {#if triedShort}
                              <span title={triedFull && triedFull !== triedShort ? triedFull : undefined}>Last tried {triedShort}</span>
                            {/if}
                          </div>
                        {/if}
                        {#if $settings.showErrorDetails && d.raw}
                          <div class='detail-raw'>
                            <ErrorDetails raw={d.raw} line={d.summary || d.headline} />
                          </div>
                        {/if}
                      </div>
                    {/each}
                  </div>

                  {#if group.canFixSearch}
                    <div class='detail-footer'>
                      <button
                        type='button'
                        class='detail-action-btn tv-focus-pill'
                        title={`Adjust search settings for ${group.title}`}
                        use:click={() => openFixSearch(group.anilistId)}
                      >
                        <Wrench size='1.3rem' />
                        <span>Fix the search…</span>
                      </button>
                    </div>
                  {/if}
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      </div>
    {/if}

    {#if mode === 'bar'}
      <button
        type='button'
        bind:this={triggerEl}
        class='banner-bar tv-focus-pill d-flex align-items-center w-full text-start bg-transparent border-0 px-20'
        aria-expanded={open}
        title={open ? undefined : fullSentence}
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
        bind:this={triggerEl}
        class='banner-btn tv-focus-pill d-flex align-items-center'
        class:floating-btn={mode === 'floating'}
        aria-expanded={open}
        aria-label={fullSentence}
        title={open ? undefined : fullSentence}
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
    right: max(1.8rem, calc(var(--safe-area-right, 0px) + 1.4rem));
    bottom: calc(var(--bottombar-height, 0px) + max(1.4rem, calc(max(var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) + 1.2rem)));
    z-index: 40;
  }

  .status-dot {
    flex: none;
    width: 0.8rem;
    height: 0.8rem;
    border-radius: 50%;
    background: var(--dropped-color);
  }

  .banner-bar {
    gap: 0.85rem;
    height: 3.6rem;
    color: hsla(var(--white-color-hsl), 0.9);
    font-size: 1.25rem;
    font-weight: 600;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .banner-bar:hover,
  .banner-bar[aria-expanded='true'] {
    background: var(--dark-color-very-light) !important;
    color: hsl(var(--white-color-hsl));
  }

  .banner-btn {
    gap: 0.8rem;
    height: 3.2rem;
    padding: 0 1rem 0 1.15rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.92);
    font-size: 1.25rem;
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
    white-space: nowrap;
    max-width: min(30rem, 52vw);
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .banner-btn:hover,
  .banner-btn[aria-expanded='true'] {
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
  }
  .banner-btn.floating-btn {
    height: 3.6rem;
    padding: 0 1.1rem 0 1.25rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
    border: 0;
    box-shadow: var(--tip-shadow);
  }
  .banner-btn.floating-btn:hover {
    background: var(--dark-color-very-light);
  }
  .banner-btn.floating-btn[aria-expanded='true'] {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }

  .banner-btn:focus:not(:focus-visible),
  .banner-bar:focus:not(:focus-visible),
  .panel-btn:focus:not(:focus-visible),
  .row-hit:focus:not(:focus-visible),
  .row-icon-btn:focus:not(:focus-visible),
  .detail-icon-btn:focus:not(:focus-visible),
  .detail-action-btn:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none;
  }

  .banner-count {
    color: hsl(var(--white-color-hsl));
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .decision-banner :global(.banner-chevron) {
    color: hsla(var(--white-color-hsl), 0.6);
    transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .decision-banner :global(.banner-chevron.flipped) {
    transform: rotate(180deg);
    color: hsl(var(--white-color-hsl));
  }

  /* Floating popover panel aligned with Shiru's Design Canvas (DialogShell / AnimeNoteModal). */
  .decision-panel {
    position: absolute;
    right: 0;
    bottom: calc(100% + 0.8rem);
    z-index: 45;
    width: min(48rem, calc(100vw - 3.2rem));
    max-height: min(64vh, 56rem);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    white-space: normal;
    text-align: left;
    transform-origin: bottom right;
    border-radius: 0.75rem;
    background: var(--dark-color-light);
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.1);
    box-shadow: 0 1.4rem 4rem hsla(var(--black-color-hsl), 0.62);
    color: hsla(var(--white-color-hsl), 0.9);
  }
  .mode-bar .decision-panel {
    right: 1.6rem;
    bottom: calc(100% + 0.6rem);
  }

  .decision-panel-head {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1rem;
    padding: 1.25rem 1.3rem 1.1rem 1.5rem;
    border-bottom: 1px solid hsla(var(--white-color-hsl), 0.08);
  }
  .head-left {
    display: flex;
    align-items: center;
    gap: 0.95rem;
    min-width: 0;
  }
  .head-title-group {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    min-width: 0;
  }
  .decision-panel-title {
    font-size: 1.5rem;
    font-weight: 700;
    line-height: 1.2;
    color: hsl(var(--white-color-hsl));
    white-space: nowrap;
  }
  .decision-panel-sub {
    font-size: 1.2rem;
    line-height: 1.2;
    color: hsla(var(--white-color-hsl), 0.6);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .head-actions {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    flex: none;
  }
  .panel-btn {
    height: 3rem;
    padding: 0 1.05rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.14s ease, color 0.14s ease, opacity 0.14s ease;
  }
  .panel-btn.quiet {
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.9);
  }
  .panel-btn.quiet:not(:disabled):hover,
  .panel-btn.quiet:not(:disabled):focus-visible {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .panel-btn.danger-quiet {
    background: hsla(var(--danger-fill-hsl), 0.16);
    color: var(--danger-ink);
  }
  .panel-btn.danger-quiet:not(:disabled):hover,
  .panel-btn.danger-quiet:not(:disabled):focus-visible {
    background: hsla(var(--danger-fill-hsl), 0.28);
    color: hsl(var(--white-color-hsl));
  }
  .panel-btn:disabled {
    opacity: 0.5;
    cursor: wait;
  }

  .decision-list {
    list-style: none;
    margin: 0;
    padding: 0.65rem;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    scrollbar-color: hsla(var(--white-color-hsl), 0.2) transparent;
  }
  .decision-list::-webkit-scrollbar {
    width: 0.5rem;
  }
  .decision-list::-webkit-scrollbar-track {
    background: transparent;
  }
  .decision-list::-webkit-scrollbar-thumb {
    background: hsla(var(--white-color-hsl), 0.2);
    border-radius: 999px;
  }

  .decision-item {
    border-radius: var(--base-border-radius, 0.4rem);
    transition: background-color 0.14s ease;
  }
  .decision-item:hover {
    background: hsla(var(--white-color-hsl), 0.045);
  }
  .decision-item.expanded {
    background: hsla(var(--white-color-hsl), 0.045);
  }

  .decision-row {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    padding: 0.55rem 0.65rem 0.55rem 0.7rem;
  }

  .row-hit {
    display: flex;
    align-items: center;
    gap: 1.05rem;
    flex: 1;
    min-width: 0;
    padding: 0.15rem 0.35rem 0.15rem 0;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: inherit;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
  }
  .decision-cover {
    flex: none;
    width: 4rem;
    height: 5.6rem;
    border-radius: var(--base-border-radius, 0.4rem);
    object-fit: cover;
    background: var(--dark-color-very-light);
  }
  .decision-cover-empty {
    display: inline-block;
  }
  .row-text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .decision-title {
    color: hsl(var(--white-color-hsl));
    font-size: 1.35rem;
    font-weight: 600;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .decision-title.expanded {
    white-space: normal;
    overflow: visible;
    overflow-wrap: anywhere;
  }
  .decision-sub {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    min-width: 0;
    font-size: 1.2rem;
    line-height: 1.3;
  }
  .ep-chip {
    flex: none;
    padding: 0.15rem 0.5rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.9);
    font-size: 1.1rem;
    font-weight: 600;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .reason-inline {
    min-width: 0;
    color: hsla(var(--white-color-hsl), 0.65);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .decision-banner :global(.row-chevron) {
    flex: none;
    color: hsla(var(--white-color-hsl), 0.45);
    transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1), color 0.14s ease;
  }
  .row-hit:hover :global(.row-chevron) {
    color: hsla(var(--white-color-hsl), 0.85);
  }
  .decision-banner :global(.row-chevron.open) {
    transform: rotate(180deg);
    color: hsl(var(--white-color-hsl));
  }

  .row-actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 0.35rem;
  }
  .row-icon-btn {
    width: 3rem;
    height: 3rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.06);
    color: hsla(var(--white-color-hsl), 0.78);
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.14s ease, color 0.14s ease, opacity 0.14s ease;
  }
  .row-icon-btn:not(:disabled):hover,
  .row-icon-btn:not(:disabled):focus-visible {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .row-icon-btn.dismiss {
    color: hsla(var(--white-color-hsl), 0.58);
  }
  .row-icon-btn.dismiss:not(:disabled):hover,
  .row-icon-btn.dismiss:not(:disabled):focus-visible {
    background: hsla(var(--danger-fill-hsl), 0.24);
    color: var(--danger-ink);
  }
  .row-icon-btn:disabled {
    opacity: 0.42;
    cursor: default;
  }

  /* Inline expanded error details (recessed --dark-color card, dark & AMOLED safe). */
  .decision-detail {
    margin: 0 0.65rem 0.65rem;
    padding: 0.85rem 1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color);
  }
  .detail-episodes {
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
  }
  .detail-ep + .detail-ep {
    padding-top: 0.85rem;
    border-top: 1px solid hsla(var(--white-color-hsl), 0.07);
  }
  .detail-ep-head {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
  }
  .detail-ep-tag {
    flex: none;
    padding: 0.15rem 0.55rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
    font-size: 1.12rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .detail-ep-reason {
    flex: 1;
    min-width: 0;
    font-size: 1.25rem;
    font-weight: 600;
    line-height: 1.3;
    color: var(--danger-ink);
    overflow-wrap: anywhere;
  }
  .detail-ep-actions {
    flex: none;
    display: flex;
    align-items: center;
    gap: 0.3rem;
  }
  .detail-icon-btn {
    width: 2.6rem;
    height: 2.6rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.78);
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.14s ease, color 0.14s ease, opacity 0.14s ease;
  }
  .detail-icon-btn:not(:disabled):hover,
  .detail-icon-btn:not(:disabled):focus-visible {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .detail-icon-btn.dismiss:not(:disabled):hover,
  .detail-icon-btn.dismiss:not(:disabled):focus-visible {
    background: hsla(var(--danger-fill-hsl), 0.24);
    color: var(--danger-ink);
  }
  .detail-icon-btn:disabled {
    opacity: 0.42;
    cursor: default;
  }

  .detail-summary {
    margin: 0.55rem 0 0;
    font-size: 1.25rem;
    line-height: 1.45;
    color: hsla(var(--white-color-hsl), 0.86);
    overflow-wrap: anywhere;
  }
  .detail-meta {
    margin: 0.4rem 0 0;
    font-size: 1.18rem;
    line-height: 1.4;
    color: hsla(var(--white-color-hsl), 0.65);
    overflow-wrap: anywhere;
  }
  .detail-file {
    margin-top: 0.5rem;
    padding: 0.45rem 0.7rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
    font-size: 1.15rem;
    line-height: 1.4;
    color: hsla(var(--white-color-hsl), 0.78);
    word-break: break-word;
    user-select: text;
  }
  .detail-private {
    margin-top: 0.45rem;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 1.18rem;
    line-height: 1.35;
    color: var(--warning-color);
  }
  .detail-footnote {
    margin-top: 0.5rem;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.45rem;
    font-size: 1.12rem;
    line-height: 1.3;
    color: hsla(var(--white-color-hsl), 0.52);
    font-variant-numeric: tabular-nums;
  }
  .detail-raw {
    margin-top: 0.5rem;
  }
  .detail-raw:empty {
    display: none;
  }
  .detail-raw :global(.error-details) {
    justify-content: space-between;
    font-size: 1.12rem;
    color: hsla(var(--white-color-hsl), 0.56);
    margin-top: 0;
  }
  .detail-raw :global(.error-details-copy) {
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.9);
    font-weight: 600;
    scale: 1 !important;
    transform: none !important;
  }
  .detail-raw :global(.error-details-copy:hover),
  .detail-raw :global(.error-details-copy:focus-visible) {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .detail-footer {
    margin-top: 0.85rem;
    padding-top: 0.75rem;
    border-top: 1px solid hsla(var(--white-color-hsl), 0.07);
    display: flex;
    align-items: center;
    gap: 0.55rem;
  }
  .detail-action-btn {
    height: 3rem;
    padding: 0 1.05rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.55rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.9);
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .detail-action-btn:hover,
  .detail-action-btn:focus-visible {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }

  /* Android Phone: respect gutter, bottom nav clearance, landscape left rail, and minimum touch targets. */
  :global(:root.phone) .decision-banner.mode-floating {
    right: max(var(--phone-gutter, 14px), var(--safe-area-right, 0px));
    bottom: calc(var(--bottombar-height, 0px) + max(var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) + 10px);
  }
  :global(:root.phone) .decision-panel {
    width: min(44rem, calc(100vw - 2 * var(--phone-gutter, 14px)));
    max-width: calc(100vw - 2 * var(--phone-gutter, 14px));
    max-height: min(66vh, 56rem);
    max-height: min(66dvh, 56rem);
  }
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone:not(.tv)) .decision-panel {
      width: min(44rem, calc(100vw - 64px - 2 * var(--phone-gutter, 14px) - var(--safe-area-left, 0px) - var(--safe-area-right, 0px)));
      max-height: calc(100vh - 76px);
      max-height: calc(100dvh - 76px);
    }
  }
  @media (max-width: 380px) {
    :global(:root.phone) .decision-row {
      flex-wrap: wrap;
    }
    :global(:root.phone) .row-actions {
      width: 100%;
      justify-content: flex-end;
      padding-top: 4px;
    }
  }
  :global(:root.phone) .banner-btn,
  :global(:root.phone) .banner-btn.floating-btn,
  :global(:root.phone) .panel-btn,
  :global(:root.phone) .detail-action-btn {
    min-height: var(--phone-touch-min, 36px);
  }
  :global(:root.phone) .row-icon-btn,
  :global(:root.phone) .detail-icon-btn {
    width: var(--phone-touch-min, 36px);
    height: var(--phone-touch-min, 36px);
  }

  /* Native Android TV & gamepad focus treatments. */
  :global(:root.tv) .panel-btn,
  :global(:root.tv) .row-icon-btn,
  :global(:root.tv) .detail-icon-btn,
  :global(:root.tv) .detail-action-btn,
  :global(:root.tv) .banner-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .banner-btn:focus .banner-count,
  :global(:root.tv) .banner-bar:focus .banner-count,
  :global(:root.gamepad-nav) .banner-btn:focus .banner-count,
  :global(:root.gamepad-nav) .banner-bar:focus .banner-count {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .panel-btn:not(:disabled):focus,
  :global(:root.tv) .detail-action-btn:not(:disabled):focus,
  :global(:root.gamepad-nav) .panel-btn:not(:disabled):focus,
  :global(:root.gamepad-nav) .detail-action-btn:not(:disabled):focus {
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
  }
  :global(:root.tv) .row-icon-btn:not(:disabled):focus,
  :global(:root.tv) .detail-icon-btn:not(:disabled):focus,
  :global(:root.gamepad-nav) .row-icon-btn:not(:disabled):focus,
  :global(:root.gamepad-nav) .detail-icon-btn:not(:disabled):focus {
    border-radius: var(--base-border-radius, 0.4rem) !important;
    box-shadow: var(--tv-shadow-disc) !important;
    transform: scale(var(--tv-scale-icon, 1.12)) !important;
  }
  :global(:root.tv) .row-hit:focus,
  :global(:root.gamepad-nav) .row-hit:focus {
    outline: none !important;
    border-radius: var(--base-border-radius, 0.4rem);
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
    .decision-banner :global(.row-chevron) {
      transition: none;
    }
  }
</style>
