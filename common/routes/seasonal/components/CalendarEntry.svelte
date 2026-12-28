<script context='module'>
  import { resolveDelayNotice } from '@/modules/seasonal/delayNotice.js'

  /**
   * The delay a "My calendar" card shows (the airing slot's Delayed chip, R98): only for a session whose episode is not out yet.
   * The page reads it too, to credit AnimeSchedule.net only while a card really shows one.
   * @param {any} entry a projected session @param {{ dub?: boolean }} [o]
   */
  export function calendarDelayOf (entry, { dub = false } = {}) {
    if (!entry?.media?.id || entry.epStart == null || entry.dimmed || entry.chip === 'missed' || entry.airedNow) return null
    const notice = resolveDelayNotice(entry.media.id, entry.epStart, null, { dub, media: entry.media })
    if (!notice) return null
    return !notice.episode || notice.episode === entry.epStart ? notice : null
  }
</script>

<script>
  import { onDestroy, tick } from 'svelte'
  import { toast } from 'svelte-sonner'
  import { openAnimeDetails } from '@/modules/seasonal/hooks.js'
  import { modal } from '@/modules/navigation.js'
  import { state as w2gState, joinLobby } from '@/routes/w2g/WatchTogetherPage.svelte'
  import ShowContextMenu from '@/components/ShowContextMenu.svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import AnimeNoteBadge from '@/components/AnimeNoteBadge.svelte'
  import { showCardFromMedia } from '@/modules/seasonal/showCard.js'
  import { latestAiredEpisode } from '@/modules/seasonal/grab/airing.js'
  import { animeSchedule } from '@/modules/anime/animeschedule.js'
  import { settings } from '@/modules/settings.js'
  import { scheduleDelaysByMedia } from '@/modules/seasonal/delayNotice.js'
  import { airsLine, countdownWords, humanTime } from '@/modules/humanDate.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import Helper from '@/modules/providers/helper.js'
  import { isSingleSitting, canRebindLocalPlan, totalEpisodesOf } from '@/modules/seasonal/watchCalendarCore.js'
  import { watchPlans, openWatchPlanEditor } from '@/modules/seasonal/watchCalendarStore.js'
  import {
    activeOwner,
    ensureLocalListInMediaCache,
    isMarkingPlan,
    markActionState,
    markSessionWatched,
    rebindLocalPlan,
    removeWatchPlan,
    skipSession
  } from '@/modules/seasonal/watchCalendar.js'
  import { cutText } from '@/modules/lib/cutText.js'

  const dubAiring = animeSchedule.dubAiring
  const subAiring = animeSchedule.subAiring

  /** A projected "My calendar" session (`projectCalendarWeek`), with `id`. */
  export let entry
  /** The page's clock, ticking every 30 s. */
  export let nowMs = Date.now()

  const DAY_MS = 86_400_000
  const CLICK_DELAY_MS = 280

  $: media = entry.media
  $: plan = entry.plan
  $: format = media?.format || plan?.meta?.format || null
  $: isMovie = format === 'MOVIE'
  $: single = isSingleSitting(media, plan)
  $: totalEps = totalEpisodesOf(media, plan)
  $: zeroOffset = Number(entry.zeroOffset) === 1 ? 1 : 0
  $: hasEp = entry.epStart != null
  $: fileEpStart = hasEp ? Math.max(0, entry.epStart - zeroOffset) : null
  $: fileEpEnd = hasEp ? Math.max(0, (entry.epEnd ?? entry.epStart) - zeroOffset) : null
  $: clock = entry.airsAtMs == null ? 'Anytime' : humanTime(entry.airsAtMs)

  // What the session is about: the episodes on a tight card ("Ep 5", "Ep 5+", "Ep 5-6", R343), a film's kind, or a quiet state.
  $: epLabel = (() => {
    if (entry.isOtherAccount) return ''
    if (entry.isLoadingList) return 'Loading…'
    if (entry.isNotOnList) return 'Not on list'
    if (single) return isMovie ? 'Movie' : format === 'SPECIAL' ? 'Special' : '1 ep'
    if (!hasEp) return ''
    if (fileEpEnd > fileEpStart) return `Ep ${fileEpStart}-${fileEpEnd}`
    if (entry.anyEpisodes && entry.state !== 'done' && (totalEps == null || entry.epStart < totalEps)) return `Ep ${fileEpStart}+`
    return `Ep ${fileEpStart}`
  })()
  $: quietLabel = entry.isLoadingList || entry.isNotOnList

  // One status at most: Missed, else Delayed, else a quiet line of when it airs or when the session starts.
  $: missed = entry.chip === 'missed'
  $: delayNotice = !missed ? ($scheduleDelaysByMedia, $dubAiring, $subAiring, calendarDelayOf(entry, { dub: !!$settings.preferDubs })) : null
  $: delayed = !!delayNotice
  $: unaired = hasEp && !entry.airedBySlot && !entry.airedNow
  $: airsSoon = (() => {
    if (missed || delayed || entry.dimmed) return { text: '', title: '' }
    if (unaired) {
      const at = entry.episodeAirsAtMs
      if (at != null && at > nowMs) {
        const words = airsLine(isMovie ? null : `Episode ${fileEpStart}`, at, { now: nowMs })
        return { text: `${isMovie ? 'Out' : 'Airs'} in ${countdownWords((at - nowMs) / 1000)}`, title: words.date }
      }
      return { text: isMovie ? 'Not out yet' : 'Not aired yet', title: '' }
    }
    if (entry.airsAtMs != null && entry.airsAtMs > nowMs && entry.airsAtMs - nowMs <= DAY_MS) {
      return { text: `in ${countdownWords((entry.airsAtMs - nowMs) / 1000)}`, title: '' }
    }
    return { text: '', title: '' }
  })()
  $: hasStatus = missed || delayed || !!airsSoon.text
  /** The show has a note: it takes a line of its own under the title. */
  let hasNote = false

  // ---- The show menu ------------------------------------------------------------------------------------------------------

  /** @type {ShowContextMenu} */
  let showMenu
  let menuOpen = false
  $: liveProgress = media?.mediaListEntry?.status ? (Number(media.mediaListEntry.progress) || 0) : null
  $: menuCard = media ? (hasEp
    ? showCardFromMedia(media, {
      episode: entry.airedNow ? fileEpStart : null,
      progress: plan?.progressMode === 'plan' ? Math.max(0, entry.epStart - 1) : (liveProgress ?? 0),
      aired: entry.airedNow ? Math.max(latestAiredEpisode(media), entry.epStart) : Math.min(latestAiredEpisode(media), Math.max(0, entry.epStart - 1)),
      allowZero: true
    })
    : showCardFromMedia(media)) : null
  $: gestures = hasEp && entry.airedNow ? { search: 'Click', play: 'Double-click', details: 'Middle-click' } : { details: 'Middle-click' }
  // Read only while the menu is open: a closed card reads nothing.
  $: markState = menuOpen ? ($watchPlans, markActionState(entry)) : null
  $: marking = menuOpen ? ($watchPlans, isMarkingPlan(entry.planId)) : false
  $: canRebind = menuOpen ? canRebindLocalPlan(plan, $watchPlans, activeOwner()) : false
  $: weekly = plan?.kind !== 'once' && !entry.isExtra

  function onContextMenu (e) {
    e.preventDefault()
    if (!Helper.isAuthorized() && media?.id) ensureLocalListInMediaCache([media.id])
    if (menuCard) showMenu?.open(e)
    else if (media) openAnimeDetails(media)
  }

  /** @param {() => void} close */
  async function markWatched (close) {
    close()
    await markSessionWatched(entry.planId, entry.exKey, entry)
  }
  /** @param {() => void} close */
  function useMyAccount (close) {
    close()
    rebindLocalPlan(entry.planId)
  }
  /** @param {() => void} close @param {'move' | 'add-extra' | 'edit'} mode */
  async function openEditor (close, mode) {
    close()
    await tick()
    openWatchPlanEditor({ media, planId: entry.planId, mode, exKey: mode === 'move' ? entry.exKey : undefined, fromExKey: entry.exKey, slotTime: entry.time ?? null, defaultDate: entry.dateKey })
  }
  /** @param {() => void} close */
  function skip (close) {
    close()
    skipSession(entry.planId, entry.exKey)
  }
  /** @param {() => void} close */
  async function startWatchTogether (close) {
    close()
    if (!w2gState.value) {
      await joinLobby()
    }
    if (media && hasEp && entry.airedNow) {
      modal.open(modal.TORRENT_MENU, { media, episode: fileEpStart, autoplayBest: false })
    }
  }
  /** @param {() => void} close */
  function remove (close) {
    close()
    removeWatchPlan(entry.planId)
  }

  // ---- Clicks (the Seasonal poster's: MissedPosterCard) -------------------------------------------------------------------

  let clickTimer = null
  let keyOpenedAt = 0

  /** The episode is not out yet: say when, then open the show. */
  function unairedToast () {
    if (!hasEp) return
    const words = airsLine(isMovie ? null : `Episode ${fileEpStart}`, entry.episodeAirsAtMs, { now: Date.now() })
    toast.message(entry.title || 'This show', { description: words.line })
  }

  function openSession () {
    if (!media) return
    if (!hasEp) {
      openAnimeDetails(media)
      return
    }
    if (!entry.airedNow) {
      unairedToast()
      openAnimeDetails(media)
      return
    }
    modal.open(modal.TORRENT_MENU, { media, episode: fileEpStart, autoplayBest: false })
  }

  function onClick () {
    if (Date.now() - keyOpenedAt < 600) return
    if (SUPPORTS.isPhone) {
      if (media) openAnimeDetails(media)
      return
    }
    if (clickTimer) clearTimeout(clickTimer)
    clickTimer = setTimeout(() => {
      clickTimer = null
      openSession()
    }, CLICK_DELAY_MS)
    clickTimer.unref?.()
  }

  function onDblClick () {
    if (clickTimer) {
      clearTimeout(clickTimer)
      clickTimer = null
    }
    if (SUPPORTS.isPhone) return
    if (!hasEp || !entry.airedNow) {
      unairedToast()
      if (media) openAnimeDetails(media)
      return
    }
    showMenu?.streamBest()
  }

  // A remote's OK can arrive as a key and then a click: what the key opened is not opened again by the click.
  function onKeydown (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    keyOpenedAt = Date.now()
    if (SUPPORTS.isPhone) {
      if (media) openAnimeDetails(media)
      return
    }
    openSession()
  }

  function onMouseDown (e) {
    if (e.button === 1) e.preventDefault()
  }
  function onAuxClick (e) {
    if (e.button !== 1) return
    e.preventDefault()
    if (clickTimer) {
      clearTimeout(clickTimer)
      clickTimer = null
    }
    if (media) openAnimeDetails(media)
  }

  onDestroy(() => { if (clickTimer) clearTimeout(clickTimer) })
</script>

{#if menuCard}
  <ShowContextMenu bind:this={showMenu} bind:menuOpen card={menuCard} {gestures} hideCalendarItem={true}>
    <svelte:fragment slot='extra' let:close>
      {#if markState?.visible}
        <button type='button' class='card-menu-item' disabled={markState.disabled || marking} on:click={() => markWatched(close)}>
          <span class='menu-item-text'>Mark session watched</span>
          {#if marking}<span class='menu-gesture'>Saving…</span>{:else if markState.disabled && markState.reason}<span class='menu-gesture'>{markState.reason}</span>{/if}
        </button>
      {/if}
      {#if canRebind}
        <button type='button' class='card-menu-item' on:click={() => useMyAccount(close)}>
          <span class='menu-item-text'>Use my account</span>
        </button>
      {/if}
      <button type='button' class='card-menu-item' on:click={() => startWatchTogether(close)}>
        <span class='menu-item-text'>Watch Together</span>
      </button>
      {#if !entry.dimmed}
        <button type='button' class='card-menu-item' on:click={() => openEditor(close, 'move')}>
          <span class='menu-item-text'>{weekly ? 'Move this week…' : 'Move session…'}</span>
        </button>
        <button type='button' class='card-menu-item' on:click={() => skip(close)}>
          <span class='menu-item-text'>{weekly ? 'Skip this week' : 'Skip session'}</span>
        </button>
      {/if}
      <button type='button' class='card-menu-item' on:click={() => openEditor(close, 'add-extra')}>
        <span class='menu-item-text'>Add extra session…</span>
      </button>
      <button type='button' class='card-menu-item' on:click={() => openEditor(close, 'edit')}>
        <span class='menu-item-text'>Edit schedule…</span>
      </button>
      <button type='button' class='card-menu-item danger' on:click={() => remove(close)}>
        <span class='menu-item-text'>Remove from calendar</span>
      </button>
    </svelte:fragment>
  </ShowContextMenu>
{/if}
<button data-focus-tier='pill'
  type='button'
  class='cal-entry tv-focus-pill w-full text-left pointer'
  class:done={entry.dimmed}
  on:click={onClick}
  on:dblclick|preventDefault={onDblClick}
  on:keydown={onKeydown}
  on:mousedown={onMouseDown}
  on:auxclick={onAuxClick}
  on:contextmenu={onContextMenu} data-held-menu
>
  <div class='poster-ct'>
    <SmartImage
      class='cover-img d-inline-block w-full h-full'
      color={media?.coverImage?.color || 'var(--tertiary-color)'}
      images={[media?.coverImage?.extraLarge || media?.coverImage?.medium, './no_image_cover.jpg']}
    />
  </div>
  <div class='body' class:has-status={hasStatus} class:has-note={hasNote}>
    <div class='meta'>
      <span class='clock' class:anytime={entry.airsAtMs == null}>{clock}</span>
      {#if epLabel}<span class='ep' class:quiet={quietLabel}>{epLabel}</span>{/if}
    </div>
    <div class='title' title={entry.title} data-tip-overflow use:cutText>{entry.title}</div>
    <AnimeNoteBadge media={media} compact bind:present={hasNote} />
    {#if hasStatus}
      <div class='status'>
        {#if missed}
          <span class='chip chip-missed rounded'>Missed</span>
        {:else if delayed}
          <span class='chip chip-delayed rounded'>Delayed</span>
        {:else}
          <div class='soon' title={airsSoon.title || undefined} use:cutText>{airsSoon.text}</div>
        {/if}
      </div>
    {/if}
  </div>
</button>

<style>
  /* The airing slot's card (WeekEntry): a portrait poster on the left, time and episodes, title and one status on the right. */
  .cal-entry {
    --poster-w: 6.6rem;
    display: grid;
    grid-template-columns: var(--poster-w) minmax(0, 1fr);
    column-gap: 1.1rem;
    align-items: stretch;
    width: 100%;
    min-width: 0;
    min-height: calc(var(--poster-w) * 220 / 152 + 1.5rem);
    padding: 0.75rem;
    border: 0;
    border-radius: 0.55rem;
    background: hsla(var(--white-color-hsl), 0.025);
    color: inherit;
    outline: none;
    transition: background 0.12s ease, opacity 0.12s ease;
  }
  :global(:root.tv) .cal-entry {
    padding: 0.9rem;
    column-gap: 1.2rem;
    min-height: calc(var(--poster-w) * 220 / 152 + 1.8rem);
  }
  :global(:root.tv) .body {
    gap: 0.45rem;
    padding-top: 0.15rem;
  }
  @container daycol (max-width: 21rem) {
    .cal-entry {
      --poster-w: 5.6rem;
      column-gap: 0.8rem;
    }
  }
  @media (hover: hover) and (pointer: fine) {
    .cal-entry:hover {
      background: hsla(var(--white-color-hsl), 0.065);
    }
  }
  /* Plain lighter fills only: no accent bar or ring (owner 2026-11-02). */
  .cal-entry:focus-visible {
    background: hsla(var(--white-color-hsl), 0.085);
  }
  :global(:root.phone) .cal-entry:active {
    background: hsla(var(--white-color-hsl), 0.09);
  }
  :global(:root.phone) .cal-entry {
    column-gap: 10px;
    padding: 8px;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
  }
  :global(:root.phone) .cal-entry:hover,
  :global(:root.phone) .cal-entry:focus-visible {
    background: var(--dark-color-very-light);
  }
  :global(:root.phone) .cal-entry .clock {
    font-size: 13px;
  }
  /* Where the time leaves no room, the episode number goes under it instead of being cut. */
  :global(:root.phone) .cal-entry .meta {
    font-size: 12px;
    flex-wrap: wrap;
  }
  :global(:root.phone) .cal-entry .title {
    font-size: 13px;
    line-height: 17px;
  }
  /* A TV: the airing card's solid white focus (Tier 5). */
  :global(:root.tv) .cal-entry:focus,
  :global(:root.gamepad-nav) .cal-entry:focus {
    opacity: 1 !important;
    transform: none !important;
  }
  :global(:root.tv) .cal-entry:focus .poster-ct :global(img),
  :global(:root.gamepad-nav) .cal-entry:focus .poster-ct :global(img) {
    transform: scale(1.08);
  }
  :global(:root.tv) .cal-entry:focus .title,
  :global(:root.tv) .cal-entry:focus .clock,
  :global(:root.gamepad-nav) .cal-entry:focus .title,
  :global(:root.gamepad-nav) .cal-entry:focus .clock {
    color: var(--tv-ink-focus) !important;
  }
  :global(:root.tv) .cal-entry:focus .meta,
  :global(:root.tv) .cal-entry:focus .ep,
  :global(:root.tv) .cal-entry:focus .soon,
  :global(:root.tv) .cal-entry:focus :global(svg),
  :global(:root.gamepad-nav) .cal-entry:focus .meta,
  :global(:root.gamepad-nav) .cal-entry:focus .ep,
  :global(:root.gamepad-nav) .cal-entry:focus .soon,
  :global(:root.gamepad-nav) .cal-entry:focus :global(svg) {
    color: var(--tv-ink-focus-muted) !important;
  }
  :global(:root.tv) .cal-entry:focus .chip-missed,
  :global(:root.gamepad-nav) .cal-entry:focus .chip-missed {
    background: hsla(352, 74%, 42%, 0.16) !important;
    color: hsl(352, 74%, 36%) !important;
  }
  :global(:root.tv) .cal-entry:focus .chip-delayed,
  :global(:root.gamepad-nav) .cal-entry:focus .chip-delayed {
    background: hsla(44, 80%, 40%, 0.18) !important;
    color: hsl(40, 82%, 28%) !important;
  }
  /* Watched, or a past session nothing is left of: dimmed, with no chip (R256). */
  .cal-entry.done {
    opacity: 0.55;
  }
  .cal-entry.done:hover {
    opacity: 0.9;
  }
  .poster-ct {
    width: var(--poster-w);
    aspect-ratio: 152 / 220;
    border-radius: var(--media-radius, 0px);
    overflow: hidden;
    align-self: start;
    flex-shrink: 0;
  }
  @supports not (aspect-ratio: 1) {
    .poster-ct {
      height: calc(var(--poster-w) * 220 / 152);
    }
  }
  .poster-ct :global(img) {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    pointer-events: none;
    transition: transform 0.18s ease;
  }
  @media (hover: hover) and (pointer: fine) {
    .cal-entry:hover .poster-ct :global(img) {
      transform: scale(1.06);
    }
  }
  .body {
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.3rem;
    padding-top: 0.1rem;
  }
  .meta {
    display: flex;
    align-items: baseline;
    justify-content: flex-start;
    gap: 0.6rem;
    width: 100%;
    font-size: 1.25rem;
    line-height: 1.2;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .clock {
    font-size: 1.4rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
    flex-shrink: 0;
  }
  .clock.anytime {
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.78);
  }
  .ep {
    color: hsla(var(--white-color-hsl), 0.62);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .ep.quiet {
    color: hsla(var(--white-color-hsl), 0.45);
  }
  .title {
    width: 100%;
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1.3;
    color: hsla(var(--white-color-hsl), 0.94);
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  .body.has-status .title,
  .body.has-note .title {
    -webkit-line-clamp: 2;
  }
  .body.has-note.has-status .title {
    -webkit-line-clamp: 1;
  }
  .status {
    margin-top: auto;
    display: flex;
    align-items: center;
    min-width: 0;
    max-width: 100%;
  }
  .soon {
    font-size: 1.2rem;
    line-height: 1.2;
    color: hsla(var(--white-color-hsl), 0.55);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-variant-numeric: tabular-nums;
  }
  /* The airing card's chips: a soft fill of its colour, a light tint as text. */
  .chip {
    padding: 0.3rem 0.6rem;
    font-size: 1.1rem;
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    background: hsla(var(--white-color-hsl), 0.14);
    color: var(--chip, hsl(var(--white-color-hsl)));
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .chip {
      background: color-mix(in srgb, var(--chip, hsl(var(--white-color-hsl))) 20%, transparent);
      color: color-mix(in srgb, var(--chip, hsl(var(--white-color-hsl))) 55%, hsl(var(--white-color-hsl)));
    }
  }
  /* Missed: a soft fill of the danger colour, the app's high-contrast danger ink as text (shiru.css). */
  .chip-missed {
    --chip: var(--danger-fill);
    color: var(--danger-ink);
  }
  /* The poster's delay banner colour (R98). */
  .chip-delayed { --chip: var(--warning-color); }
  :global(:root.tv) .title { font-size: 1.45rem; }
  :global(:root.tv) .meta { font-size: 1.35rem; }
  :global(:root.tv) .clock { font-size: 1.5rem; }
  :global(:root.tv) .soon { font-size: 1.4rem; }
  :global(:root.tv) .chip { font-size: 1.35rem; }
  @media (hover: none) and (pointer: none) {
    .title { font-size: 1.45rem; }
    .meta { font-size: 1.35rem; }
    .clock { font-size: 1.5rem; }
    .soon { font-size: 1.4rem; }
    .chip { font-size: 1.35rem; }
  }
  @media (pointer: coarse) {
    .ep { font-size: 1.3rem; }
    .soon { font-size: 1.3rem; }
    .chip { font-size: 1.3rem; }
  }
</style>
