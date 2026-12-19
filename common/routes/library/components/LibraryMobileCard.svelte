<script>
  import { tick, onDestroy } from 'svelte'
  import { Play, Plus, Minus, MoreVertical, Trash2, PanelRight, ListVideo, Star } from 'lucide-svelte'
  import ShowContextMenu from '@/components/ShowContextMenu.svelte'
  import { showCardFromMedia } from '@/modules/seasonal/showCard.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import Helper from '@/modules/providers/helper.js'
  import { formatMap } from '@/modules/anime/anime.js'
  import { formatMediaSeason, availableEpisodes, barWidths, resolveBarTotal, resolveCardProgressState, createProgressSaveQueue } from '@/modules/library/index.js'
  import { episodeBarDiskRuns, episodeBarSlots, pixelCells } from '@/modules/library/episodeMath.js'
  import { formatBytes, showBytes } from '@/modules/library/storage.js'
  import { UNLINKED_NOTES } from '@/modules/library/lists.js'
  import { status } from '@/modules/networking.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import AnimeNoteBadge from '@/components/AnimeNoteBadge.svelte'
  import MediaSourceBadge from '@/components/MediaSourceBadge.svelte'

  // Match PC EpisodeBar: per-episode cells up to 52 episodes, merged on-disk runs beyond that.
  const SEGMENT_MAX = 52
  const CELL_GAP = 0.12

  /** @type {import('@/modules/library/types.js').LibraryCard} */
  export let card
  export let selected = false
  export let selectable = false
  export let checked = false
  export let scoreFormat = undefined
  export let cardBytes = undefined
  /** @type {Set<number> | null} */
  export let offlineEpisodeSet = null

  export let onSelect = () => {}
  export let onPlay = () => {}
  export let onRemove = () => {}
  /** @type {(card: any, nextEpisode: number) => void | Promise<void>} */
  export let onEpisodeChange = () => {}
  /** @type {(card: any, on: boolean, e?: MouseEvent) => void} */
  export let onCheck = () => {}

  $: bytes = cardBytes !== undefined ? cardBytes : showBytes(card)
  $: media = card?.media
  $: title = media ? anilistClient.title(media) : ''
  $: offline = !!$status.match(/offline/i)
  $: unlinkedNote = media?.unlinked ? UNLINKED_NOTES[media.unlinked] || UNLINKED_NOTES.none : ''
  $: resolvedScoreFormat = scoreFormat !== undefined ? scoreFormat : Helper.getUser()?.mediaListOptions?.scoreFormat
  $: userScoreLabel = Helper.formatListScore(media?.mediaListEntry?.score, resolvedScoreFormat)
  $: seasonLabel = formatMediaSeason(media)
  $: available = availableEpisodes(card)

  /** @type {number | null} */
  let pendingWatched = null
  const progressQueue = createProgressSaveQueue({
    delayMs: 600,
    getSaved: () => card?.watched || 0,
    save: (target) => onEpisodeChange(card, target),
    onPendingChange: (next) => { pendingWatched = next }
  })
  $: watched = pendingWatched ?? (card?.watched || 0)

  $: progressState = resolveCardProgressState(card, {
    watched,
    offline,
    isAuthorized: Helper.isAuthorized(),
    available,
    offlineEpisodes: offlineEpisodeSet
  })
  $: barTotal = resolveBarTotal({ total: progressState.total, aired: progressState.aired, watched: progressState.watched })
  $: widths = barWidths({ watched: progressState.watched, onDisk: card?.onDisk || 0, aired: progressState.aired, total: barTotal })
  $: watchedPct = widths.watched * 100
  $: airedPct = widths.aired * 100
  $: localEpisodes = offlineEpisodeSet?.size ? new Set([...available, ...offlineEpisodeSet]) : available
  $: diskRuns = localEpisodes.size
    ? episodeBarDiskRuns({ availableEpisodes: localEpisodes, aired: progressState.aired, total: progressState.total, watched: progressState.watched }).runs
    : []
  $: segmented = barTotal <= SEGMENT_MAX
  $: slots = segmented
    ? episodeBarSlots({ watched: progressState.watched, availableEpisodes: localEpisodes, aired: progressState.aired, total: progressState.total }).slots
    : []
  let stripWidth = 0
  function observeStripWidth (node) {
    if (typeof ResizeObserver === 'undefined') return {}
    stripWidth = node.clientWidth
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width ?? node.clientWidth
      if (Math.abs(w - stripWidth) >= 0.5) stripWidth = w
    })
    ro.observe(node)
    return { destroy () { ro.disconnect() } }
  }
  $: cellLayout = segmented
    ? pixelCells(slots.length, stripWidth, typeof window !== 'undefined' ? window.devicePixelRatio : 1, CELL_GAP)
    : null
  $: downloadedAria = diskRuns.length
    ? `, downloaded ${diskRuns.map((r) => (r.start === r.end ? `${r.start}` : `${r.start}-${r.end}`)).join(', ')}`
    : ''
  $: episodeLabel = `${progressState.watched} / ${progressState.total || '-'}`

  let hasNote = false

  $: formatLabel = formatMap[media?.format] || ''
  $: sizeLabel = bytes ? formatBytes(bytes) : ''

  /** @type {ShowContextMenu} */
  let showMenu
  let menuMounted = false
  $: menuCard = media && !media.unlinked
    ? {
        ...showCardFromMedia(media, { progress: progressState.watched, aired: progressState.aired || null }),
        targetEpisode: progressState.canPlayNext ? progressState.nextEp : null,
        playDisabledWhy: progressState.canPlayNext ? '' : (progressState.statusText || 'Completed')
      }
    : null
  $: hasFiles = (card?.files || []).some((f) => f?.path) || !!(card?.torrentEpisodes || []).length || !!(card?.torrentHashes || []).length

  async function openMenu (e) {
    if (selectable) {
      e?.preventDefault?.()
      e?.stopPropagation?.()
      return
    }
    if (!menuCard) return
    e?.preventDefault?.()
    e?.stopPropagation?.()
    const at = { clientX: e?.clientX || 0, clientY: e?.clientY || 0 }
    if (!menuMounted) {
      menuMounted = true
      await tick()
    }
    showMenu?.open(at)
  }

  function closeMenu () {
    showMenu?.close()
  }

  /** @type {HTMLButtonElement | null} */
  let cardHitEl = null
  /** @type {HTMLButtonElement | null} */
  let decBtnEl = null
  /** @type {HTMLButtonElement | null} */
  let incBtnEl = null

  async function bumpEpisode (e, delta) {
    e?.stopPropagation?.()
    if (progressState.locked || !media) return
    const next = Math.max(0, Math.min(progressState.maxEpisode, progressState.watched + delta))
    if (next === progressState.watched) return
    const targetEl = e?.currentTarget
    let isKeyFocused = false
    if (targetEl instanceof HTMLElement) {
      try { isKeyFocused = targetEl.matches(':focus-visible') } catch {}
    }
    const hadFocus = typeof document !== 'undefined' && document.activeElement === targetEl && isKeyFocused
    progressQueue.schedule(next)
    if (!hadFocus) return
    await tick()
    if (targetEl?.disabled) {
      const sibling = delta > 0 ? decBtnEl : incBtnEl
      const fallback = (sibling && !sibling.disabled) ? sibling : cardHitEl
      if (fallback instanceof HTMLElement) fallback.focus({ preventScroll: true })
    }
  }

  onDestroy(() => {
    progressQueue.flush()
  })

  function handleCardTap () {
    if (selectable) {
      if (bytes > 0) onCheck(card, !checked)
      return
    }
    // Flush any pending optimistic +/- bump and pass the optimistic count so the drawer matches immediately.
    progressQueue.flush()
    onSelect(card, pendingWatched)
  }

  function handlePrimaryAction (e) {
    e?.stopPropagation?.()
    progressQueue.flush()
    if (!progressState.canPlayNext) {
      onSelect(card, pendingWatched)
      return
    }
    onPlay({ ...card, watched: progressState.watched }, progressState.nextEp)
  }
</script>

<article
  class='m-card'
  class:selected
  class:has-downloads={hasFiles || offlineEpisodeSet?.size > 0}
  class:is-checked={selectable && checked}
  on:contextmenu={openMenu}
  data-held-menu
>
  {#if menuCard && menuMounted}
    <ShowContextMenu bind:this={showMenu} card={menuCard}>
      <svelte:fragment slot='extra'>
        <button type='button' class='card-menu-item' on:click={async () => { const target = card; closeMenu(); await tick(); progressQueue.flush(); onSelect(target, pendingWatched) }}>
          <PanelRight size='1.8rem' class='menu-icon' /><span class='menu-item-text'>Show episodes</span>
        </button>
        {#if hasFiles}
          <button type='button' class='card-menu-item danger' on:click={async () => { const target = card; closeMenu(); await tick(); onRemove(target) }}>
            <Trash2 size='1.8rem' class='menu-icon' /><span class='menu-item-text'>Delete all files</span>
          </button>
        {/if}
      </svelte:fragment>
    </ShowContextMenu>
  {/if}

  <div class='m-card-main'>
    <!-- Flat sibling hit-surface button so inner action buttons are never nested inside role="button" and pressing +/- never flashes the card. -->
    <button data-focus-tier='row'
      type='button'
      bind:this={cardHitEl}
      class='m-card-hit not-reactive'
      role={selectable ? 'checkbox' : undefined}
      aria-checked={selectable ? checked : undefined}
      aria-label={selectable ? `Select ${title}` : `Open ${title} episodes`}
      on:click={handleCardTap}
    ></button>

    {#if selectable}
      <div class='m-check-wrap' aria-hidden='true'>
        <span class='m-check' class:is-checked={checked}></span>
      </div>
    {/if}

    <div class='m-poster'>
      <SmartImage
        class='cover-img cover-ratio w-full h-full d-block'
        color={media?.coverImage?.color || 'var(--tertiary-color)'}
        images={[media?.coverImage?.medium, media?.coverImage?.large, media?.coverImage?.extraLarge, './no_image_cover.jpg']}
      />
    </div>

    <div class='m-body'>
      <div class='m-head'>
        <h3 class='m-title'>{title}</h3>
        {#if !selectable && !unlinkedNote}
          <button
            type='button'
            class='m-icon-btn m-more-btn'
            aria-label='More options for {title}'
            on:click={openMenu}
          >
            <MoreVertical size='15' strokeWidth='2.2' />
          </button>
        {/if}
      </div>

      {#if unlinkedNote}
        <div class='m-unlinked'>{unlinkedNote}</div>
      {:else}
        <div class='m-meta'>
          {#if formatLabel}<span class='m-meta-item'>{formatLabel}</span>{/if}
          {#if seasonLabel}<span class='m-meta-item'>{seasonLabel}</span>{/if}
          {#if media?.status}<span class='m-meta-item text-capitalize'>{media.status.replace(/_/g, ' ').toLowerCase()}</span>{/if}
          {#if userScoreLabel != null}
            <span class='m-meta-item m-score' role='img' aria-label='Score {userScoreLabel}'>
              <Star size='11' strokeWidth='2.2' fill='currentColor' aria-hidden='true' />
              <span>{userScoreLabel}</span>
            </span>
          {/if}
          {#if sizeLabel}<span class='m-meta-item m-meta-size'>{sizeLabel}</span>{/if}
          <MediaSourceBadge mediaId={media?.id} variant='compact' includeLocal={false} />
        </div>
        <div class='m-note-row' class:is-hidden={!hasNote}>
          <AnimeNoteBadge {media} compact bind:present={hasNote} />
        </div>
      {/if}

      <div class='m-progress'>
        <div class='m-bars' role='img' aria-label='Episode progress {episodeLabel}{downloadedAria}'>
          <div class='m-lane-main'>
            <div class='m-fill-aired' style='width: {airedPct}%'></div>
            <div class='m-fill-watched' style='width: {watchedPct}%'></div>
          </div>
          {#if segmented}
            <div class='m-lane-cells-wrap' use:observeStripWidth>
              {#if cellLayout}
                <svg class='m-lane-cells' viewBox='0 0 {cellLayout.width} 1' preserveAspectRatio='none' shape-rendering='crispEdges' aria-hidden='true'>
                  {#each slots as slot, i (slot.episode)}
                    <rect x={cellLayout.cells[i].x} y='0' width={cellLayout.cells[i].w} height='1' class='m-disk-cell' class:on-disk={slot.onDisk} class:unaired={slot.blank} />
                  {/each}
                </svg>
              {:else}
                <svg class='m-lane-cells' viewBox='0 0 {slots.length} 1' preserveAspectRatio='none' aria-hidden='true'>
                  {#each slots as slot, i (slot.episode)}
                    <rect x={i + CELL_GAP / 2} y='0' width={1 - CELL_GAP} height='1' class='m-disk-cell' class:on-disk={slot.onDisk} class:unaired={slot.blank} />
                  {/each}
                </svg>
              {/if}
            </div>
          {:else}
            <div class='m-lane-disk'>
              <div class='m-disk-aired' style='width: {airedPct || 100}%'></div>
              {#each diskRuns as run (`${run.start}-${run.end}`)}
                <div class='m-fill-disk' style='left: {run.left * 100}%; width: {run.width * 100}%'></div>
              {/each}
            </div>
          {/if}
        </div>
        <div class='m-ep-nums'>
          <span class='m-ep-frac'>{episodeLabel}</span>
          {#if progressState.statusText}
            <span class='m-status-text'>{progressState.statusText}</span>
          {:else if progressState.behind > 0 && !progressState.isCompleted}
            <span class='m-behind'>{progressState.behind} left</span>
          {/if}
        </div>
      </div>

      {#if !selectable && !unlinkedNote}
        <div class='m-actions'>
          <button
            type='button'
            class='m-play-btn'
            class:is-ready={progressState.nextEpReady}
            class:is-quiet={!progressState.canPlayNext}
            aria-label={progressState.canPlayNext ? (progressState.nextEpReady ? `${progressState.playLabel}, downloaded` : progressState.playLabel) : `Open ${title} episodes`}
            on:click={handlePrimaryAction}
          >
            {#if progressState.canPlayNext}
              <span class='m-play-icon' aria-hidden='true'>
                <Play size='13' strokeWidth='2.4' fill='currentColor' />
              </span>
              <span class='m-play-label'>{progressState.playLabel}</span>
            {:else}
              <ListVideo size='14' strokeWidth='2.2' aria-hidden='true' />
              <span class='m-play-label'>{progressState.playLabel}</span>
            {/if}
          </button>

          <div class='m-stepper' role='group' aria-label='Adjust watched episodes'>
            <button
              type='button'
              bind:this={decBtnEl}
              class='m-icon-btn'
              disabled={!progressState.canDec}
              aria-label='Decrease progress'
              on:click={(e) => bumpEpisode(e, -1)}
            >
              <Minus size='15' strokeWidth='2.4' />
            </button>
            <button
              type='button'
              bind:this={incBtnEl}
              class='m-icon-btn'
              disabled={!progressState.canInc}
              aria-label='Increase progress'
              on:click={(e) => bumpEpisode(e, 1)}
            >
              <Plus size='15' strokeWidth='2.4' />
            </button>
          </div>
        </div>
      {/if}
    </div>
  </div>
</article>

<style>
  .m-card {
    position: relative;
    background: var(--phone-surface-1, var(--dark-color-light));
    border-radius: 0.4rem;
    transition: background-color 0.12s ease;
    -webkit-tap-highlight-color: transparent;
  }
  .m-card.has-downloads {
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  .m-card.selected,
  .m-card.is-checked {
    background: var(--gray-color-light);
  }
  .m-card-main {
    position: relative;
    display: flex;
    align-items: stretch;
    gap: 12px;
    padding: 10px 12px;
    min-width: 0;
    border-radius: 0.4rem;
  }
  .m-card-hit {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 0;
    border: 0;
    padding: 0;
    margin: 0;
    border-radius: 0.4rem;
    background: transparent;
    cursor: pointer;
    scale: 1 !important;
    outline: none;
    transition: background-color 0.12s ease;
  }
  .m-card-hit:active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  .m-card.is-checked .m-card-hit:active,
  .m-card.selected .m-card-hit:active {
    background: var(--gray-color-light);
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .m-card-hit:focus-visible {
    box-shadow: inset 0 0 0 2px var(--white-color) !important;
  }
  .m-check-wrap {
    position: relative;
    z-index: 1;
    pointer-events: none;
    display: flex;
    align-items: center;
    flex-shrink: 0;
    animation: m-check-in 160ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  @keyframes m-check-in {
    from { opacity: 0; transform: scale(0.78); }
    to { opacity: 1; transform: scale(1); }
  }
  .m-check {
    position: relative;
    display: block;
    width: 20px;
    height: 20px;
    border: 1.5px solid hsla(var(--white-color-hsl), 0.42);
    border-radius: 0.4rem;
    background: var(--phone-bg, var(--dark-color));
    flex-shrink: 0;
    transition: background-color 0.14s ease, border-color 0.14s ease, transform 120ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .m-check.is-checked {
    background: var(--tertiary-color);
    border-color: var(--tertiary-color);
    transform: scale(1.04);
  }
  .m-check.is-checked::after {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2.4 6.2l2.4 2.4 4.8-5' fill='none' stroke='%23ffffff' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center / 12px no-repeat;
  }
  .m-poster {
    position: relative;
    z-index: 1;
    pointer-events: none;
    width: 60px;
    height: 87px;
    flex-shrink: 0;
    align-self: flex-start;
    border-radius: var(--media-radius, 0px);
    overflow: hidden;
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  .m-poster :global(img) {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    pointer-events: none;
  }
  .m-body {
    position: relative;
    z-index: 1;
    pointer-events: none;
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .m-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 4px;
    min-width: 0;
  }
  .m-title {
    margin: 0;
    flex: 1 1 auto;
    font-size: 14px;
    line-height: 19px;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.94);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    min-width: 0;
  }
  .m-meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 8px;
    min-width: 0;
    font-size: 12px;
    line-height: 16px;
    color: hsla(var(--white-color-hsl), 0.56);
  }
  .m-meta-item {
    white-space: nowrap;
  }
  .m-score {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .m-score :global(svg) {
    opacity: 0.72;
  }
  .m-meta-size {
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .m-note-row {
    display: flex;
    align-items: center;
    min-width: 0;
    margin-top: -1px;
  }
  .m-note-row.is-hidden {
    display: none;
  }
  .m-unlinked {
    font-size: 12px;
    line-height: 16px;
    color: hsla(var(--white-color-hsl), 0.56);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .m-progress {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .m-bars {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .m-lane-main {
    position: relative;
    height: 7px;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.1);
    overflow: hidden;
  }
  .m-fill-aired {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    background: hsla(var(--white-color-hsl), 0.24);
    transition: width 0.2s ease;
  }
  .m-fill-watched {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    background: var(--current-color);
    transition: width 0.2s ease;
  }
  .m-lane-cells-wrap {
    width: 100%;
    line-height: 0;
  }
  .m-lane-cells {
    display: block;
    width: 100%;
    height: 4px;
    border-radius: 999px;
    overflow: hidden;
    background: transparent;
  }
  .m-disk-cell {
    fill: hsla(var(--white-color-hsl), 0.24);
  }
  .m-disk-cell.unaired {
    fill: hsla(var(--white-color-hsl), 0.07);
  }
  .m-disk-cell.on-disk {
    fill: var(--disk-color, var(--warning-color));
  }
  .m-lane-disk {
    position: relative;
    height: 4px;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.07);
    overflow: hidden;
  }
  .m-disk-aired {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    background: hsla(var(--white-color-hsl), 0.24);
  }
  .m-fill-disk {
    position: absolute;
    top: 0;
    bottom: 0;
    background: var(--disk-color, var(--warning-color));
    transition: width 0.2s ease;
  }
  .m-ep-nums {
    display: flex;
    align-items: baseline;
    gap: 6px;
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
  }
  .m-ep-frac {
    font-size: 12px;
    line-height: 16px;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.94);
  }
  .m-behind,
  .m-status-text {
    font-size: 12px;
    line-height: 16px;
    font-weight: 500;
    color: hsla(var(--white-color-hsl), 0.56);
  }
  .m-actions {
    position: relative;
    z-index: 2;
    pointer-events: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
    margin-top: 2px;
  }
  .m-play-btn {
    position: relative;
    pointer-events: auto;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex: 1 1 auto;
    min-width: 0;
    max-width: max-content;
    height: 36px;
    padding: 0 12px;
    border: 0;
    border-radius: 0.4rem;
    background: var(--phone-surface-2, var(--dark-color-very-light));
    color: hsla(var(--white-color-hsl), 0.94);
    font-size: 13px;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    scale: 1 !important;
    transition: background-color 0.12s ease, transform 95ms ease;
  }
  .m-play-btn:active {
    transform: scale(0.96);
  }
  .m-play-btn :global(svg) {
    flex-shrink: 0;
  }
  .m-play-icon {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
  }
  .m-play-btn.is-ready .m-play-icon {
    color: var(--disk-color, var(--warning-color));
  }
  .m-play-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
    font-variant-numeric: tabular-nums;
  }
  .m-play-btn::after,
  .m-icon-btn::after {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  .m-card.selected .m-play-btn:not(.is-ready),
  .m-card.has-downloads .m-play-btn:not(.is-ready) {
    background: var(--phone-surface-1, var(--dark-color-light));
  }
  .m-play-btn:active,
  .m-card.selected .m-play-btn:not(.is-ready):active,
  .m-card.has-downloads .m-play-btn:not(.is-ready):active {
    background: var(--gray-color-light);
  }
  .m-play-btn.is-ready {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .m-play-btn.is-ready:active {
    background: var(--phone-press-filled, var(--gray-color-light));
  }
  .m-play-btn.is-quiet {
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .m-stepper {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }
  .m-icon-btn {
    position: relative;
    z-index: 2;
    pointer-events: auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    padding: 0;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.72);
    cursor: pointer;
    scale: 1 !important;
    transition: background-color 0.12s ease, color 0.12s ease, transform 95ms ease;
  }
  .m-icon-btn:not(:disabled):active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
    color: hsla(var(--white-color-hsl), 0.94);
    transform: scale(0.9);
  }
  @media (prefers-reduced-motion: reduce) {
    .m-check-wrap {
      animation: none;
    }
    .m-play-btn:active,
    .m-icon-btn:not(:disabled):active,
    .m-check.is-checked {
      transform: none;
    }
  }
  .m-icon-btn:disabled {
    opacity: 0.3;
    cursor: default;
  }
  .m-more-btn {
    flex-shrink: 0;
    margin: -6px -6px -4px 0;
    color: hsla(var(--white-color-hsl), 0.56);
  }
  @media (max-width: 359px) {
    .m-card-main {
      gap: 10px;
      padding: 10px;
    }
    .m-play-btn {
      padding: 0 8px;
      gap: 5px;
      font-size: 12px;
    }
  }
</style>
