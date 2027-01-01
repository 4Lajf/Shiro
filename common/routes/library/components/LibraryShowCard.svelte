<script>
  import { tick, onDestroy } from 'svelte'
  import { Trash2, FolderOpen, PanelRight } from 'lucide-svelte'
  import { seasonalSettings } from '@/modules/seasonal/settings.js'
  import { groupAffinityVersion } from '@/modules/seasonal/grab/groupAffinity.js'
  import ShowContextMenu from '@/components/ShowContextMenu.svelte'
  import { showCardFromMedia } from '@/modules/seasonal/showCard.js'
  import { describeAutoGrabGroup } from '@/modules/seasonal/grab/groupTip.js'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import Helper from '@/modules/providers/helper.js'
  import { formatMap } from '@/modules/anime/anime.js'
  import { formatMediaSeason, availableEpisodes, resolveCardProgressState, createProgressSaveQueue } from '@/modules/library/index.js'
  import { formatBytes, showBytes } from '@/modules/library/storage.js'
  import { UNLINKED_NOTES } from '@/modules/library/lists.js'
  import { status } from '@/modules/networking.js'
  import { COMMON } from '@/modules/bridge.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { remoteServerEnabled, remoteEpisodesByMedia } from '@/modules/remoteServer/client.js'
  import { remoteEpisodeNumbers } from '@/modules/mediaSources.js'
  import { CONTROL_SELECTOR } from '@/modules/lib/windowFocus.js'
  import { rememberContentFocus } from '@/modules/lib/dpadNavigate.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import AnimeNoteBadge from '@/components/AnimeNoteBadge.svelte'
  import MediaSourceBadge from '@/components/MediaSourceBadge.svelte'
  import { toast } from 'svelte-sonner'
  import EpisodeBar from './EpisodeBar.svelte'
  import { episodeZeroVersion, firstEpisode } from '@/modules/anime/nextEpisode.js'

  /** @type {import('@/modules/library/types.js').LibraryCard} */
  export let card
  export let selected = false

  export let onRemove = () => {}
  /** @type {(card: any) => void} */
  export let onSelect = () => {}
  /** @type {(card: any, nextEpisode: number) => void | Promise<void>} */
  export let onEpisodeChange = () => {}
  /** Select mode (space tools): a box before the title ticks the show for a delete of several. */
  export let selectable = false
  export let checked = false
  /** @type {(card: any, on: boolean, e?: MouseEvent) => void} */
  export let onCheck = () => {}
  /** Pre-measured progress strip width (CSS px) from LibraryPage's single ResizeObserver. */
  export let barWidth = 0
  /** Optional parent-supplied score format, bytes, and offline-saved episodes to avoid redundant per-row lookups. */
  export let scoreFormat = undefined
  export let cardBytes = undefined
  /** @type {Set<number> | null} */
  export let offlineEpisodeSet = null

  $: bytes = cardBytes !== undefined ? cardBytes : showBytes(card)

  $: media = card?.media
  $: title = media ? anilistClient.title(media) : ''
  $: offline = !!$status.match(/offline/i)
  // A MyAnimeList show with no single AniList entry: a note in place of the details line, no menu, a read-only bar.
  $: unlinkedNote = media?.unlinked ? UNLINKED_NOTES[media.unlinked] || UNLINKED_NOTES.none : ''
  // An unknown total is a dash, never a guess.
  $: episodeLabel = `${watched} / ${card?.total || '-'}`
  $: resolvedScoreFormat = scoreFormat !== undefined ? scoreFormat : Helper.getUser()?.mediaListOptions?.scoreFormat
  $: userScoreLabel = Helper.formatListScore(media?.mediaListEntry?.score, resolvedScoreFormat, media?.mediaListEntry?.scoreRaw)
  $: seasonLabel = formatMediaSeason(media)
  $: availSet = SUPPORTS.isTV ? new Set() : availableEpisodes(card)
  $: remoteEps = !offline && $remoteServerEnabled && media?.id ? remoteEpisodeNumbers($remoteEpisodesByMedia.get(Number(media.id))) : null
  $: episodeAvailability = (() => {
    const merged = new Set(availSet)
    if (!SUPPORTS.isTV && offlineEpisodeSet?.size) {
      for (const ep of offlineEpisodeSet) merged.add(ep)
    }
    if (remoteEps?.size) {
      for (const ep of remoteEps) merged.add(ep)
    }
    return [...merged]
  })()
  $: progressState = resolveCardProgressState(card, {
    watched,
    offline,
    isAuthorized: Helper.isAuthorized(),
    available: availSet,
    offlineEpisodes: offlineEpisodeSet
  })

  // Right-click: the show's menu, the same as everywhere a show is shown (owner 2026-11-02), with the row's own file
  // actions below it.
  /** @type {ShowContextMenu} */
  let showMenu
  $: menuCard = media && !media.unlinked
    ? {
        ...showCardFromMedia(media, { progress: progressState.watched, aired: progressState.aired || null }),
        targetEpisode: progressState.canPlayNext ? progressState.nextEp : null,
        playDisabledWhy: progressState.canPlayNext ? '' : (progressState.statusText || 'Completed')
      }
    : null
  $: hasFiles = (card?.files || []).some(f => f?.path) || !!(card?.torrentEpisodes || []).length || !!(card?.torrentHashes || []).length

  // The menu is built on the first right-click, not with the row: a Completed tab of 568 rows carried 568 menus, each listening to
  // the window and the settings (the Library took 7 s to switch tabs, owner 2026-11-09).
  let menuMounted = false
  async function openMenu (e) {
    if (!menuCard) return
    e.preventDefault()
    e.stopPropagation()
    const at = { clientX: e.clientX, clientY: e.clientY }
    if (!menuMounted) {
      menuMounted = true
      await tick()
    }
    showMenu?.open(at)
  }

  function closeMenu () {
    showMenu?.close()
  }

  async function revealInFolder () {
    closeMenu()
    const path = card?.files?.[0]?.path
    if (!path) return
    const isOpened = await Promise.resolve(COMMON.revealInFolder(path)).catch(() => false)
    if (isOpened === false) toast.error('Folder not opened', { description: 'The file is no longer there, or the drive it is on is not connected.' })
  }

  function openDetails () {
    progressQueue.flush()
    onSelect(card, pendingWatched)
  }

  async function runSelect () {
    closeMenu()
    await tick()
    openDetails()
  }

  async function runRemove () {
    const target = card
    closeMenu()
    if (!hasFiles) return
    await tick()
    onRemove(target)
  }

  // Each click on + or - counts on the row at once, and one save goes out when the clicks stop: saving per click, each
  // from the count the last save had not yet returned, turned three quick clicks into +1.
  /** @type {number | null} the count clicked to and not yet saved */
  let pendingWatched = null
  const progressQueue = createProgressSaveQueue({
    delayMs: 600,
    getSaved: () => card?.watched || 0,
    save: (target) => onEpisodeChange(card, target),
    onPendingChange: (next) => { pendingWatched = next }
  })
  $: watched = pendingWatched ?? (card?.watched || 0)

  function bumpEpisode (delta) {
    if (progressState.locked || !media) return
    const next = Math.max(0, Math.min(progressState.maxEpisode, progressState.watched + delta))
    if (next === progressState.watched) return
    progressQueue.schedule(next)
  }

  // A row that goes away (another tab, a filter) with clicks not yet saved saves them now.
  onDestroy(() => {
    progressQueue.flush()
  })

  function onKeydown (e) {
    // Only the row's own Enter or Space opens the panel: on the minus, plus or a menu item it cancelled that control's own
    // press (review of 4 Dec).
    if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
      e.preventDefault()
      openDetails()
    }
    // A TV remote: in narrow/drawer mode (no split .details-pane beside the list), Right from the row's last control stays in the row
    // instead of jumping up to the Score column heading (review of 4 Dec). In wide split mode, let Right enter .details-pane.
    if (SUPPORTS.isTV && e.key === 'ArrowRight' && e.target !== e.currentTarget) {
      const row = e.currentTarget
      const hasSplitPane = !!row.closest('.library-page')?.querySelector('.details-pane')
      if (!hasSplitPane) {
        const controls = [...row.querySelectorAll(CONTROL_SELECTOR)].filter((el) => row.contains(el.closest('.col')) && el.getClientRects().length)
        if (controls[controls.length - 1] === e.target) {
          e.preventDefault()
          e.stopPropagation()
        }
      }
    }
    // A TV remote: Left from the row goes to the side menu's item for this page; the minus counted as left of the row, and
    // Left from the minus came back to the row, so Left never left the list (review of 4 Dec).
    if (SUPPORTS.isTV && e.key === 'ArrowLeft' && e.target === e.currentTarget) {
      const railItem = [...document.querySelectorAll('.sidebar .nav-items .nav-link')].find((el) => !el.firstElementChild?.classList.contains('inactive') && el.getClientRects().length)
      if (railItem instanceof HTMLElement) {
        rememberContentFocus(e.currentTarget)
        e.preventDefault()
        e.stopPropagation()
        try { railItem.focus({ preventScroll: true }) } catch { railItem.focus() }
        return
      }
    }
    // A TV remote: Right from the row goes to its first control (the minus), and Left from that control back to the row; Right
    // skipped the minus for the plus, and Left from the minus went up to the Title column's heading (review of 4 Dec).
    if (SUPPORTS.isTV && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      const row = e.currentTarget
      const first = [...row.querySelectorAll(CONTROL_SELECTOR)].find((el) => row.contains(el.closest('.col')) && el.getClientRects().length)
      const target = e.key === 'ArrowRight' && e.target === row ? first : e.key === 'ArrowLeft' && first && e.target === first ? row : null
      if (target) {
        e.preventDefault()
        e.stopPropagation()
        try { target.focus({ preventScroll: true }) } catch { target.focus() }
      }
    }
    // A TV remote: Down and Up from the row go to the next and previous row, and from the row's minus or plus back to the
    // row; Down from the last row went to its own minus, and Up from there skipped the row (review of 4 Dec).
    if (SUPPORTS.isTV && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const row = e.currentTarget
      let target = null
      if (e.target === row) {
        const sibling = e.key === 'ArrowDown' ? 'nextElementSibling' : 'previousElementSibling'
        target = row[sibling]
        while (target && !target.classList.contains('library-row')) target = target[sibling]
        // Nothing comes after the last row, so Down stays on it.
        if (!target && e.key === 'ArrowDown' && !row.nextElementSibling) target = row
      } else if (e.target instanceof Element && row.contains(e.target.closest('.col'))) {
        target = row
      }
      if (target instanceof HTMLElement) {
        e.preventDefault()
        e.stopPropagation()
        if (target !== e.target) {
          try { target.focus({ preventScroll: true }) } catch { target.focus() }
          target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' })
        }
      }
    }
  }

  // The unattended pin, not the browsing one — this tooltip claims what AutoGrab will take.
  $: groupTip = ($groupAffinityVersion, media?.unlinked ? '' : describeAutoGrabGroup(
    media?.id,
    $seasonalSettings.perShow?.[media?.id]?.autoGrabGroup
  ))
</script>

<!-- Div grid row (not <table>): table+component boundaries broke whole-row hitboxes. -->
<div
  class='library-row'
  data-no-cut-text
  class:selected
  class:has-downloads={!SUPPORTS.isTV && ((card?.onDisk || 0) > 0 || !!(offlineEpisodeSet && offlineEpisodeSet.size > 0))}
  role='button'
  tabindex='0'
  on:click={openDetails}
  on:contextmenu={openMenu} data-held-menu
  on:keydown={onKeydown}
  use:hoverTip={groupTip}
>
  {#if menuCard && menuMounted}
    <ShowContextMenu bind:this={showMenu} card={menuCard}>
      <svelte:fragment slot='extra'>
        <!-- What a click or Enter on the row does, named (owner 2026-11-10: gestures "as long as context menu documents this"). -->
        <button type='button' class='card-menu-item' on:click={runSelect}>
          <PanelRight size='1.8rem' class='menu-icon' /><span class='menu-item-text'>Show episodes</span>{#if !SUPPORTS.isTV && !$phoneLayout}<span class='menu-gesture'>Click</span>{/if}
        </button>
        {#if card?.files?.length && !SUPPORTS.isAndroid}
          <button type='button' class='card-menu-item' on:click={revealInFolder}>
            <FolderOpen size='1.8rem' class='menu-icon' /><span class='menu-item-text'>Show in folder</span>
          </button>
        {/if}
        <!-- Not on a TV, which streams and keeps nothing (owner rule R528, review of 4 Dec). -->
        {#if !SUPPORTS.isTV}
          <button type='button' class='card-menu-item danger' disabled={!hasFiles} on:click={runRemove}>
            <Trash2 size='1.8rem' class='menu-icon' /><span class='menu-item-text'>Delete all files</span>
          </button>
        {/if}
      </svelte:fragment>
    </ShowContextMenu>
  {/if}

  <div class='col col-title'>
    <div class='title-cell d-flex align-items-center mw-0'>
      {#if selectable}
        <!-- Its own click and keys, so ticking never opens the side panel (Space on the box ticks it; the row's own key handler
             opened the panel instead); Shift and a click select a range (named in the page's Select bar). -->
        <input type='checkbox' class='row-check flex-shrink-0' checked={checked} disabled={!bytes} aria-label='Select {title}'
          on:click|stopPropagation={(e) => onCheck(card, e.currentTarget.checked, e)}
          on:keydown={(e) => { if (!e.key.startsWith('Arrow')) e.stopPropagation() }} />
      {/if}
      <div class='poster-ct flex-shrink-0'>
        <SmartImage
          class='cover-img cover-ratio d-inline-block w-full h-full'
          color={media?.coverImage?.color || 'var(--tertiary-color)'}
          images={[media?.coverImage?.medium, media?.coverImage?.large, media?.coverImage?.extraLarge, './no_image_cover.jpg']}
        />
      </div>
      <div class='title-meta mw-0 flex-1'>
        <div class='title-line d-flex align-items-center mw-0'>
          <div class='title font-weight-bold text-truncate'>{title}</div>
          <AnimeNoteBadge {media} compact />
          <MediaSourceBadge mediaId={media?.id} variant='compact' includeLocal={false} class='flex-shrink-0' />
        </div>
        {#if unlinkedNote}
          <div class='meta unlinked-note text-muted'>{unlinkedNote}</div>
        {:else}
          <div class='meta text-muted text-truncate'>
            <span>{formatMap[media?.format] || '-'}</span>
            {#if seasonLabel}
              <span class='dot'>·</span>
              <span>{seasonLabel}</span>
            {/if}
            {#if media?.status}
              <span class='dot'>·</span>
              <span class='text-capitalize'>{media.status.replace(/_/g, ' ').toLowerCase()}</span>
            {/if}
          </div>
        {/if}
      </div>
    </div>
  </div>
  <div class='col col-progress'>
    <EpisodeBar
      {watched}
      {barWidth}
      availableEpisodes={episodeAvailability}
      first={($episodeZeroVersion, firstEpisode(media?.id))}
      showDiskLane={!SUPPORTS.isTV || $remoteServerEnabled}
      aired={card?.aired || 0}
      total={card?.total || 0}
      disabled={progressState.locked}
      canDec={progressState.canDec}
      canInc={progressState.canInc}
      onEpisodeDelta={bumpEpisode}
    />
  </div>
  <div class='col col-episodes text-muted'>
    {episodeLabel}
  </div>
  <!-- No Size column on a TV (owner rule R528, review of 4 Dec). -->
  {#if !SUPPORTS.isTV}
    <div class='col col-size text-muted'>
      {bytes ? formatBytes(bytes) : '-'}
    </div>
  {/if}
  <div class='col col-score text-muted'>
    {userScoreLabel != null ? userScoreLabel : '-'}
  </div>
</div>

<style>
  /* The unlinked note wraps up to two lines so row height stays uniform for virtual scrolling. */
  .unlinked-note {
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  /* Columns shared with the header in LibraryPage (.library-head). */
  .library-row {
    display: grid;
    grid-template-columns: var(--library-cols);
    align-items: center;
    width: 100%;
    height: 6.4rem;
    box-sizing: border-box;
    cursor: pointer;
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.05);
    background: transparent;
    outline: none;
    transition: background 0.12s ease;
  }
  /* A show with downloaded episodes: a lighter fill, the same shows the list puts first (owner 2026-07-20: "shows with
     downloaded episodes highlighted and listed first"). Plain, like every highlight here; the selected row's fill is stronger. */
  .library-row.has-downloads {
    background: hsla(var(--white-color-hsl), 0.035);
  }
  @media (hover: hover) {
    .library-row:hover {
      background: hsla(var(--white-color-hsl), 0.04);
    }
    .library-row.has-downloads:hover {
      background: hsla(var(--white-color-hsl), 0.065);
    }
  }
  /* Plain lighter fills only: no accent bar or ring (owner 2026-11-02). */
  .library-row:focus-visible {
    background: hsla(var(--white-color-hsl), 0.06);
  }
  /* Native Android TV Tier 5 library row: elevated fill + inset white hairline + internal poster zoom. */
  :global(:root.tv) .library-row:focus,
  :global(:root.gamepad-nav) .library-row:focus {
    outline: none !important;
    background: var(--tv-fill-row) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .library-row:focus .poster-ct :global(img),
  :global(:root.gamepad-nav) .library-row:focus .poster-ct :global(img) {
    transform: scale(1.08);
  }
  .library-row.selected {
    background: var(--surface-subtle-hover);
  }
  @media (hover: hover) {
    .library-row.selected:hover {
      background: var(--surface-subtle-hover);
    }
  }
  .col {
    min-width: 0;
    padding: 0.55rem 1rem;
  }
  .col-episodes,
  .col-size,
  .col-score {
    white-space: nowrap;
    font-size: 1.3rem;
    font-variant-numeric: tabular-nums;
  }
  .col-episodes {
    text-align: center;
  }
  .col-score,
  .col-size {
    text-align: right;
  }
  .row-check {
    -webkit-appearance: none;
    appearance: none;
    position: relative;
    width: 1.6rem;
    height: 1.6rem;
    margin: 0;
    border: 1px solid hsla(var(--white-color-hsl), 0.28);
    border-radius: 0.35rem;
    background: var(--dark-color);
    cursor: pointer;
    transition: background-color 0.12s ease, border-color 0.12s ease;
  }
  @media (hover: hover) {
    .row-check:not(:disabled):hover {
      border-color: hsla(var(--white-color-hsl), 0.5);
    }
  }
  .row-check:checked {
    background: var(--tertiary-color);
    border-color: var(--tertiary-color);
  }
  .row-check:checked::after {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2.4 6.2l2.4 2.4 4.8-5' fill='none' stroke='%23ffffff' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center / 1.1rem no-repeat;
  }
  .row-check:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }
  .title-cell {
    gap: 1.1rem;
  }
  .poster-ct {
    width: 3.6rem;
    border-radius: var(--media-radius, 0px);
    overflow: hidden;
  }
  .poster-ct :global(img) {
    aspect-ratio: 152 / 220;
    object-fit: cover;
    display: block;
    pointer-events: none;
    transition: transform 0.18s ease;
  }
  @supports not (aspect-ratio: 1) {
    .poster-ct :global(img) {
      height: 5.21rem;
    }
  }
  /* The home page's hover: the poster zooms, nothing pops up. */
  @media (hover: hover) and (pointer: fine) {
    .library-row:hover .poster-ct :global(img) {
      transform: scale(1.08);
    }
  }
  :global(:root.phone) .library-row:active {
    background: var(--phone-surface-2, var(--dark-color-very-light)) !important;
  }
  .title-line {
    gap: 0.6rem;
  }
  /* The show's note ends the title line, under the heading's Note button: at most 45% of it, so the title keeps the rest and
     the row its height. */
  .title-line > :global(.anime-note) {
    flex: 0 1 auto;
    max-width: 45%;
    margin-left: auto;
  }
  /* A narrow window: the list scrolls sideways and nothing in it is cut short (LibraryPage), the note included. */
  @media (max-width: 640px) {
    .title-line > :global(.anime-note) {
      flex-shrink: 0;
      max-width: none;
    }
  }
  .title {
    font-size: 1.4rem;
    line-height: 1.25;
    color: hsl(var(--white-color-hsl));
    min-width: 0;
  }
  .meta {
    font-size: 1.15rem;
    margin-top: 0.2rem;
  }
  .dot {
    margin: 0 0.4rem;
  }
  /* A finger: the line under the title readable on a phone (it was 10 pixels; review of 4 Dec). */
  @media (pointer: coarse) {
    .meta {
      font-size: 1.3rem;
    }
  }
  /* A TV: the line under the title and the Episodes, Size and Score columns big enough to read from the sofa (review of 4 Dec). */
  :global(:root.tv) .meta {
    font-size: 1.4rem;
  }
  :global(:root.tv) .col-episodes,
  :global(:root.tv) .col-size,
  :global(:root.tv) .col-score {
    font-size: 1.45rem;
  }
  @media (hover: none) and (pointer: none) {
    .meta {
      font-size: 1.4rem;
    }
    .col-episodes,
    .col-size,
    .col-score {
      font-size: 1.45rem;
    }
  }
</style>
