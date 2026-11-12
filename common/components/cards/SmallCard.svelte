<script>
  import { onMount, onDestroy } from 'svelte'
  import { listStatusName } from '@/modules/listStatusNames.js'
  import { airingAt, getAiringInfo, formatMap, statusColorMap, formatAiringWeekday, formatAiringClock } from '@/modules/anime/anime.js'
  import { baseFontSize, resizeObserver } from '@/modules/util.js'
  import { hoverClick } from '@/modules/lib/click.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import AudioLabel from '@/components/AudioLabel.svelte'
  import { anilistClient, currentYear } from '@/modules/providers/anilist/anilist.js'
  import { mediaCache, fromCache } from '@/modules/cache.js'
  import { modal } from '@/modules/navigation.js'
  import ShowContextMenu from '@/components/ShowContextMenu.svelte'
  import { showCardFromMedia } from '@/modules/seasonal/showCard.js'
  import { CalendarDays, Tv, Clock, ThumbsUp, ThumbsDown } from 'lucide-svelte'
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

  let airingInterval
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
      airingInterval = setInterval(() => { airingInfo = getAiringInfo(_airingAt); refreshDelay() }, 60_000)
      airingInterval.unref?.()
    }
    if (_variables?.scheduleList) {
      requestScheduleDelays()
      delayUnsubs = [scheduleDelaysByMedia, animeSchedule.dubAiring, animeSchedule.subAiring].map((store) => store?.subscribe?.(() => refreshDelay())).filter(Boolean)
    }
  })
  onDestroy(() => {
    clearTimeout(airingInterval)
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
      <SmartImage class='d-inline-block cover-img cover-ratio w-full h-full rounded' color={media.coverImage?.color || 'var(--tertiary-color)'} images={[media.coverImage.extraLarge, media.coverImage?.medium, './no_image_cover.jpg']}/>
      {#if delayNotice}
        <div class='delay-banner'>{posterBannerLabel(delayNotice, { lineEpisode: Number(airingInfo?.episode?.match(/\d+/)?.[0]), lineCountsDown: /airs in$/.test(airingInfo?.episode || '') })}</div>
      {/if}
      {#if !_variables?.scheduleList}
        <AudioLabel {media} style='transform: scaleY(-1) scale({scale}) !important; transform-origin: right !important; width: {100 / scale}% !important; bottom: {.4 * scale}rem !important;' />
      {/if}
    </div>
    {#if type || type === 0}
      <div class='context-type d-flex align-items-center'>
        {#if Number.isInteger(type) && type >= 0}
          <ThumbsUp fill='currentColor' class='pr-5 pb-5 {type === 0 ? `text-muted` : `text-success`}' size='2rem' />
        {:else if Number.isInteger(type) && type < 0}
          <ThumbsDown fill='currentColor' class='text-danger pr-5 pb-5' size='2rem' />
        {/if}
        {(Number.isInteger(type) ? Math.abs(type).toLocaleString() + (type >= 0 ? ' like' : ' dislike') + ((type !== 1 && type !== -1) ? 's' : '') : type)}
      </div>
    {/if}
    <div class='text-white font-weight-very-bold font-size-16 title overflow-hidden' class:mb-10={type || type === 0}>
      {#if media.mediaListEntry?.status}
        <div style:--statusColor={statusColorMap[media.mediaListEntry.status]} class='list-status-circle d-inline-flex overflow-hidden mr-5' title={listStatusName(media.mediaListEntry.status)} />
      {/if}
      {anilistClient.title(media)}
    </div>
    <div class='d-flex flex-row mt-auto font-weight-medium justify-content-between w-full text-muted'>
      <div class='d-flex align-items-center pr-5'>
        <CalendarDays class='pr-5' size='2.6rem' />
        <span class='line-height-1'>{airingWeekday || media.seasonYear || media.startDate?.year || (media.status === 'NOT_YET_RELEASED' && 'TBA') || (media.status === 'RELEASING' && currentYear) || '—'}</span>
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
  .airing::before {
    content: '';
    position: absolute;
    inset: -1.3rem;
    border-radius: .4rem;
    pointer-events: none;
    animation: airing-pulse 3.5s infinite;
    will-change: box-shadow, opacity;
  }
  @keyframes airing-pulse {
    0%   { box-shadow: 0 0 0 0 var(--success-color); opacity: 0.9; }
    25%  { box-shadow: 0 0 0 .7rem var(--dark-color); opacity: 0.6; }
    40% { box-shadow: 0 0 0 0 var(--dark-color); opacity: 0.4; }
    100% { box-shadow: 0 0 0 0 var(--dark-color); opacity: 0; }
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
  .zoom-hover:hover .item {
    transform: scale(1.045);
  }
  .small-card-ct:hover {
    z-index: 30;
    /* fixes transform scaling on click causing z-index issues */
  }
  .title {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    line-height: 1.2;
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
</style>