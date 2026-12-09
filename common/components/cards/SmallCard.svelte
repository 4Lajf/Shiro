<script>
  import { onMount, onDestroy } from 'svelte'
  import { listStatusName } from '@/modules/listStatusNames.js'
  import { airingAt, getAiringInfo, formatMap, statusColorMap, formatAiringWeekday, formatAiringClock } from '@/modules/anime/anime.js'
  import { baseFontSize, resizeObserver, minuteClock } from '@/modules/util.js'
  import { hoverClick } from '@/modules/lib/click.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import AudioLabel from '@/components/AudioLabel.svelte'
  import AnimeNoteBadge from '@/components/AnimeNoteBadge.svelte'
  import { anilistClient, currentYear } from '@/modules/providers/anilist/anilist.js'
  import { mediaCache, fromCache } from '@/modules/cache.js'
  import { modal } from '@/modules/navigation.js'
  import ShowContextMenu from '@/components/ShowContextMenu.svelte'
  import { showCardFromMedia } from '@/modules/seasonal/showCard.js'
  import { CalendarDays, Tv, Clock } from 'lucide-svelte'
  import { animeSchedule } from '@/modules/anime/animeschedule.js'
  import { resolveDelayNotice } from '@/modules/seasonal/delayNotice.js'
  import { posterBannerLabel } from '@/modules/seasonal/delayNoticeCore.js'
  import { requestScheduleDelays, scheduleDelaysByMedia } from '@/modules/seasonal/scheduleDelays.js'

  /** @type {import('@/modules/providers/anilist/al.d.ts').Media} */
  export let data
  export let type = null
  export let variables = null
  let _variables = variables

  let media
  // A show not in the cache yet (a list entry not resolved): the card's own data, not nothing ("reading 'seasonYear'", 2026-11-11).
  $: media = fromCache($mediaCache, media ?? mediaCache.value[data?.id] ?? data)
  function viewMedia() {
    if (_variables?.fileEdit) _variables.fileEdit(media)
    else modal.open(modal.ANIME_DETAILS, media)
  }

  // Right-click: the show's menu, the same as everywhere a show is shown (owner 2026-11-02). Linking a file to a show
  // keeps right-click as its pick.
  /** @type {ShowContextMenu} */
  let showMenu
  $: menuCard = media ? showCardFromMedia(media) : null
  /** The show has a note: it sits under the title, which keeps one line then. */
  let hasNote = false
  function openMenu (e) {
    if (_variables?.fileEdit || !menuCard) return viewMedia()
    showMenu?.open(e)
  }

  // No hover preview (owner 2026-11-02: "i dont like how the hover works can we remove it from the entire app and make it like in
  // the home page"): a mouse hover only zooms the card (CSS); a tap or Enter opens the details.
  function setHoverState(state, tapped) {
    if (state && tapped) viewMedia()
  }

  let baseWidth
  let imageWidth
  $: baseWidth = 19 * $baseFontSize
  $: scale = Math.max(imageWidth && baseWidth ? Math.min(imageWidth / baseWidth, .9) : .9, .75)
  const trackWidth = resizeObserver((_, entry) => {
    const width = entry.contentRect.width
    if (Math.abs(width - imageWidth) < 1) return
    imageWidth = width
  })

  let airingClockUnsub = null
  let _airingAt = null
  $: airingInfo = getAiringInfo(_airingAt)
  $: airingDate = (_variables?.scheduleList && _airingAt?.time instanceof Date) ? _airingAt.time : null
  $: airingWeekday = formatAiringWeekday(airingDate)
  $: airingClock = formatAiringClock(airingDate)
  // The Schedule shows the same delay banner as the Seasonal posters (owner 2026-11-09: "Display delays in schedule too"), from the
  // sources that cost one request for the whole page: AniList's air times, the dub schedule and AnimeSchedule.net's delay list. Not
  // Syoboi or the release history, which are read per show (Syoboi blocks an address that asks too often).
  let delayNotice = null
  let delayUnsubs = []
  function refreshDelay () {
    if (!_variables?.scheduleList || !media?.id || media.status !== 'RELEASING') { delayNotice = null; return }
    delayNotice = resolveDelayNotice(media.id, _airingAt?.episode, _airingAt, { dub: !!_variables?.hideSubs, media })
  }
  onMount(() => {
    _airingAt = media && _variables?.scheduleList && airingAt(media, _variables)
    if (_airingAt) {
      let firstTick = true
      airingClockUnsub = minuteClock.subscribe(() => {
        if (firstTick) { firstTick = false; return }
        airingInfo = getAiringInfo(_airingAt)
        refreshDelay()
      })
    }
    if (_variables?.scheduleList) {
      requestScheduleDelays()
      refreshDelay()
      delayUnsubs = [scheduleDelaysByMedia, animeSchedule.dubAiring, animeSchedule.subAiring].map((store) => {
        let first = true
        return store?.subscribe?.(() => {
          if (first) { first = false; return }
          refreshDelay()
        })
      }).filter(Boolean)
    }
  })
  onDestroy(() => {
    airingClockUnsub?.()
    for (const unsub of delayUnsubs) unsub()
  })
</script>

{#if menuCard}<ShowContextMenu bind:this={showMenu} card={menuCard} />{/if}
<div class='d-flex px-md-10 px-sm-5 px-5 py-10 position-relative small-card-ct zoom-hover' use:hoverClick={[viewMedia, setHoverState, openMenu]} data-held-menu>
  <div class='item load-in small-card d-flex flex-column pointer' class:airing={airingInfo?.episode.match(/came out/i)}>
    {#if airingInfo}
      <div class='w-full text-center pb-10 text-nowrap' title={airingInfo.date}>
        {airingInfo.episode}&nbsp;<span class='font-weight-bold {airingInfo.episode.match(/came out/i) ? `text-success` : `text-light`}'>{airingInfo.time}</span>
      </div>
    {/if}
    <div use:trackWidth class='poster-box d-inline-block position-relative mb-5'>
      <span class='airing-badge rounded-10 font-weight-semi-bold text-light bg-success' class:d-none={!airingInfo?.episode?.match(/came out/i)}>AIRING</span>
      <SmartImage class='d-inline-block cover-img cover-ratio w-full h-full rounded' color={media.coverImage?.color || 'var(--tertiary-color)'} images={[media.coverImage?.extraLarge, media.coverImage?.medium, './no_image_cover.jpg']}/>
      {#if delayNotice}
        <div class='delay-banner'>{posterBannerLabel(delayNotice, { lineEpisode: Number(airingInfo?.episode?.match(/\d+/)?.[0]), lineCountsDown: /airs in$/.test(airingInfo?.episode || '') })}</div>
      {/if}
      {#if (type && !Number.isInteger(type)) || (Number.isInteger(type) && type !== 0)}
        {@const isVotes = Number.isInteger(type)}
        {@const votes = isVotes ? Math.abs(type) : 0}
        <span
          class='context-pill'
          class:negative={isVotes && type < 0}
          title={isVotes ? (type > 0 ? `${votes.toLocaleString()} ${votes === 1 ? 'person recommends' : 'people recommend'} it` : `${votes.toLocaleString()} ${votes === 1 ? 'person advises' : 'people advise'} against it`) : undefined}
        ><span class='text-truncate'>{isVotes ? `${type > 0 ? '+' : '−'}${votes.toLocaleString()}` : type}</span></span>
      {/if}
      {#if !_variables?.scheduleList}
        <AudioLabel {media} style='transform: scaleY(-1) scale({scale}) !important; transform-origin: right !important; width: {100 / scale}% !important; bottom: {.4 * scale}rem !important;' />
      {/if}
    </div>
    <div class='text-white font-weight-very-bold font-size-16 title overflow-hidden' class:one-line={hasNote}>
      {#if media.mediaListEntry?.status}
        <div style:--statusColor={statusColorMap[media.mediaListEntry.status]} class='list-status-circle d-inline-flex overflow-hidden mr-5' title={listStatusName(media.mediaListEntry.status)} />
      {/if}
      {anilistClient.title(media)}
    </div>
    <div class='note-line' class:d-none={!hasNote}><AnimeNoteBadge {media} compact bind:present={hasNote} /></div>
    <div class='card-meta-row d-flex flex-row mt-auto font-weight-medium justify-content-between w-full text-muted'>
      <div class='d-flex align-items-center pr-5'>
        <CalendarDays class='pr-5' size='2.6rem' />
        <span class='line-height-1'>{airingWeekday || media.seasonYear || media.startDate?.year || (media.status === 'NOT_YET_RELEASED' && 'TBA') || (media.status === 'RELEASING' && currentYear) || '-'}</span>
      </div>
      <div class='d-flex align-items-center text-nowrap text-right'>
        {#if airingClock}
          <span class='line-height-1'>{airingClock}</span>
          <Clock class='pl-5' size='2.6rem' />
        {:else}
          <span class='line-height-1'>{formatMap[media.format]}</span>
          <Tv class='pl-5' size='2.6rem' />
        {/if}
      </div>
    </div>
  </div>
</div>

<style>
  /* Compositor-only transform/opacity pulse instead of animating box-shadow on the main thread every frame. */
  .airing::before {
    content: '';
    position: absolute;
    top: -1.3rem;
    right: -1.3rem;
    bottom: -1.3rem;
    left: -1.3rem;
    border-radius: .4rem;
    pointer-events: none;
    box-shadow: 0 0 0 .5rem var(--success-color);
    animation: airing-pulse 3.5s infinite;
  }
  :global(:root.tv) .airing::before {
    animation: none !important;
    opacity: 0.7;
  }
  @keyframes airing-pulse {
    0%   { transform: scale(0.96); opacity: 0.85; }
    25%  { transform: scale(1.03); opacity: 0.45; }
    45%  { transform: scale(1.05); opacity: 0; }
    100% { transform: scale(1.05); opacity: 0; }
  }
  /* The Seasonal poster's delay banner (MissedPosterCard .delay-banner). */
  .delay-banner {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    z-index: 6;
    padding: 0.35rem 0.45rem;
    font-size: 1.05rem;
    font-weight: 700;
    line-height: 1.25;
    text-align: center;
    color: rgba(255, 255, 255, 0.96);
    background: rgba(164, 130, 32, 0.9);
    background: color-mix(in srgb, #c9a227 72%, rgba(0, 0, 0, 0.55));
    border-radius: 0.4rem 0.4rem 0 0;
    pointer-events: none;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
  }
  .airing-badge {
    position: absolute;
    top: -1rem;
    right: -1rem;
    font-size: 1rem;
    padding: .35rem .9rem;
    box-shadow: 0 .2rem .5rem hsla(var(--black-color-hsl), 0.2);
  }
  /* Hover zooms the card, as on the seasonal home page (owner 2026-11-02: no hover preview anywhere in the app). */
  .zoom-hover .item {
    transition: transform 0.18s ease;
    transform-origin: center center;
  }
  @media (hover: hover) and (pointer: fine) {
    .zoom-hover:hover .item {
      transform: scale(1.045);
    }
    .small-card-ct:hover {
      z-index: 30;
      /* fixes transform scaling on click causing z-index issues */
    }
  }
  :global(:root.phone) .small-card-ct:active .item {
    transition: transform var(--phone-tap, 95ms) ease;
    transform: scale(0.965);
  }
  @media (prefers-reduced-motion: reduce) {
    .zoom-hover .item,
    :global(:root.phone) .small-card-ct:active .item {
      transition: none;
      transform: none;
    }
  }
  /* Native Android TV Tier 1A artwork focus: pure Apple TV / Google TV 1.10x elevation + deep floating shadow (zero boxy border). */
  :global(:root.tv) .small-card-ct {
    padding-left: 1.2rem !important;
    padding-right: 1.2rem !important;
  }
  :global(:root.tv) .zoom-hover .item {
    transition: transform var(--tv-out, 120ms) var(--tv-ease-out, cubic-bezier(0.4, 0, 1, 1));
  }
  :global(:root.tv) .small-card-ct:focus .item,
  :global(:root.tv) .small-card-ct:focus-within .item {
    transition: transform var(--tv-in, 180ms) var(--tv-ease, cubic-bezier(0.22, 1, 0.36, 1));
    transform: scale(var(--tv-scale-poster, 1.1));
  }
  :global(:root.tv) .small-card-ct:focus .airing::before,
  :global(:root.tv) .small-card-ct:focus-within .airing::before {
    animation: none;
    opacity: 0 !important;
  }
  :global(:root.tv) .poster-box {
    isolation: isolate;
    border-radius: var(--tv-radius-card, 0.4rem) !important;
  }
  :global(:root.tv) .poster-box :global(img) {
    border-radius: var(--tv-radius-card, 0.4rem) !important;
  }
  :global(:root.tv) .poster-box::before {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: -1;
    border-radius: inherit;
    pointer-events: none;
    box-shadow: var(--tv-shadow-card);
    opacity: 0;
    transition: opacity var(--tv-out, 120ms) var(--tv-ease-out, ease);
  }
  :global(:root.tv) .small-card-ct:focus .poster-box::before,
  :global(:root.tv) .small-card-ct:focus-within .poster-box::before {
    transition: opacity var(--tv-in, 180ms) var(--tv-ease, ease);
    opacity: 1;
  }
  :global(:root.tv) .title {
    position: relative;
    z-index: 2;
    color: var(--tv-dim-text, rgba(255, 255, 255, 0.68)) !important;
    transition: color 130ms ease;
  }
  :global(:root.tv) .small-card-ct:focus .title,
  :global(:root.tv) .small-card-ct:focus-within .title {
    color: var(--tv-lit-text, #ffffff) !important;
  }
  /* Matches the Home page poster episode-count badge (.behind-badge in MissedPosterCard.svelte). */
  .context-pill {
    position: absolute;
    top: 0.45rem;
    left: 0.45rem;
    max-width: calc(100% - 0.9rem);
    z-index: 5;
    min-width: 2.2rem;
    height: 2.2rem;
    padding: 0 0.55rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 0.3rem;
    font-size: 1.15rem;
    font-weight: 700;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    color: rgba(255, 255, 255, 0.95);
    background: rgba(0, 0, 0, 0.62);
    border: 1px solid rgba(255, 255, 255, 0.16);
  }
  .context-pill.negative {
    color: hsl(var(--danger-color-light-hsl, 0, 80%, 72%));
    border-color: hsla(var(--danger-color-light-hsl, 0, 80%, 60%), 0.45);
  }
  /* A touch screen: the relation ("sequel", "side story") and the votes on a show page's card readable on a phone (11.2 pixels
     instead of 9.9, review of 4 Dec). */
  @media (pointer: coarse) {
    .context-pill { font-size: 1.3rem; }
  }
  .title {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    line-height: 1.2;
  }
  /* A show with a note: the title keeps one line and the note takes the other, so the card is as tall as its neighbours. */
  .title.one-line {
    -webkit-line-clamp: 1;
  }
  /* Exactly as tall as the title line it replaces (16 pixels of text at a line height of 1.2). */
  .note-line {
    display: flex;
    align-items: center;
    min-width: 0;
    height: 1.92rem;
  }
  .note-line > :global(.anime-note) {
    height: 1.8rem;
  }
  .item {
    width: 100%;
    aspect-ratio: 152/296;
  }
  .list-status-circle {
    background: var(--statusColor);
    height: 1.1rem;
    width: 1.1rem;
    border-radius: 50%;
  }
  /* Android Phone: clean 3-column card proportions without icon crowding across the 10px gutter. */
  :global(:root.phone) .item {
    overflow: hidden;
    aspect-ratio: auto !important;
  }
  :global(:root.phone) .item :global(.cover-img) {
    aspect-ratio: 7 / 10;
    border-radius: 10px !important;
  }
  :global(:root.phone) .title {
    font-size: 13px !important;
    line-height: 17px !important;
    margin-top: 6px !important;
  }
  :global(:root.phone) .card-meta-row {
    font-size: 11px !important;
    line-height: 14px !important;
    margin-top: 4px !important;
    gap: 4px;
    overflow: hidden;
  }
  :global(:root.phone) .card-meta-row :global(svg) {
    display: none !important;
  }
  :global(:root.phone) .card-meta-row > div {
    padding: 0 !important;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>