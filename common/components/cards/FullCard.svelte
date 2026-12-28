<script>
  import { onMount, onDestroy } from 'svelte'
  import { Star, Clock } from 'lucide-svelte'
  import { listStatusName } from '@/modules/listStatusNames.js'
  import { airingAt, getAiringInfo, formatMap, getMediaMaxEp, statusColorMap, formatAiringWeekday, formatAiringClock } from '@/modules/anime/anime.js'
  import { click } from '@/modules/lib/click.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import AudioLabel from '@/components/AudioLabel.svelte'
  import MediaSourceBadge from '@/components/MediaSourceBadge.svelte'
  import { anilistClient, currentYear } from '@/modules/providers/anilist/anilist.js'
  import Helper from '@/modules/providers/helper.js'
  import { baseFontSize, resizeObserver, minuteClock } from '@/modules/util.js'
  import { settings } from '@/modules/settings.js'
  import { mediaCache, fromCache } from '@/modules/cache.js'
  import { modal } from '@/modules/navigation.js'
  import ShowContextMenu from '@/components/ShowContextMenu.svelte'
  import { showCardFromMedia } from '@/modules/seasonal/showCard.js'
  import { cutText } from '@/modules/lib/cutText.js'

  /** @type {import('@/modules/providers/anilist/al.d.ts').Media} */
  export let data
  export let variables = null
  let _variables = variables

  let media
  $: media = fromCache($mediaCache, media ?? mediaCache.value[data?.id] ?? data)
  $: titleText = media ? anilistClient.title(media) : ''
  $: maxEp = getMediaMaxEp(media)
  $: hasSpoiler = $settings.spoilerStatus.includes(media?.mediaListEntry?.status ?? 'NOTONLIST')
  $: hideScore = hasSpoiler && ['strict', 'hermit'].includes($settings.spoilers)
  $: hideDuration = hasSpoiler && ['hermit'].includes($settings.spoilers)
  $: hideDesc = hasSpoiler && ['strict', 'hermit'].includes($settings.spoilers)

  function viewMedia () {
    if (_variables?.fileEdit) _variables.fileEdit(media)
    else modal.open(modal.ANIME_DETAILS, media)
  }

  // Right-click: the show's menu, the same as on every other card (owner R171, as SmallCard.svelte and EpisodeCard.svelte). Linking a
  // file to a show keeps right-click as its pick.
  /** @type {ShowContextMenu} */
  let showMenu
  $: menuCard = media ? showCardFromMedia(media) : null
  function openMenu (e) {
    if (_variables?.fileEdit || !menuCard) return viewMedia()
    showMenu?.open(e)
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

  let descLines = null
  const fitDescLines = resizeObserver((node, entry) => {
    const p = node.firstElementChild
    if (!p) return
    const height = entry.contentRect.height
    const lineHeight = parseFloat(getComputedStyle(p).lineHeight)
    if (!height || !lineHeight) return
    const lines = Math.max(1, Math.floor((height + 0.5) / lineHeight))
    if (lines !== descLines) descLines = lines
  })

  let airingClockUnsub = null
  let _airingAt = null
  $: airingInfo = getAiringInfo(_airingAt)
  $: isAiring = Boolean(airingInfo?.episode?.match(/came out/i))
  $: airingDate = (_variables?.scheduleList && _airingAt?.time instanceof Date) ? _airingAt.time : null
  $: airingWeekday = formatAiringWeekday(airingDate)
  $: airingClock = formatAiringClock(airingDate)
  onMount(() => {
    _airingAt = media && _variables?.scheduleList && airingAt(media, _variables)
    if (_variables?.scheduleList && _airingAt) {
      let firstTick = true
      airingClockUnsub = minuteClock.subscribe(() => {
        if (firstTick) { firstTick = false; return }
        airingInfo = getAiringInfo(_airingAt)
      })
    }
  })
  onDestroy(() => airingClockUnsub?.())

  /** @param {string | null | undefined} value */
  function sentenceWord (value) {
    if (!value) return ''
    const lower = String(value).replace(/_/g, ' ').toLowerCase()
    return lower.charAt(0).toUpperCase() + lower.slice(1)
  }

  $: progress = ['CURRENT', 'REPEATING', 'PAUSED', 'DROPPED'].includes(media?.mediaListEntry?.status) && media?.mediaListEntry?.progress
    ? media.mediaListEntry.progress
    : null
  $: episodesLabel = (maxEp > 1 || (maxEp !== 1 && progress))
    ? `${progress ? `${progress} / ` : ''}${maxEp && maxEp !== 0 && !(progress > maxEp) ? maxEp : '-'} Episodes`
    : (media?.duration && !hideDuration ? `${media.duration} min` : null)
  $: seasonLabel = airingWeekday
    || ((media?.season || media?.seasonYear || media?.startDate?.year || media?.status === 'RELEASING')
      ? [sentenceWord(media?.season), (media?.seasonYear || media?.startDate?.year || currentYear)].filter(Boolean).join(' ')
      : (media?.status === 'NOT_YET_RELEASED' ? 'Not Released' : null))
  $: facts = [
    airingClock ? { text: airingClock, strong: true } : (media?.format && formatMap[media.format] ? { text: formatMap[media.format] } : null),
    episodesLabel ? { text: episodesLabel } : null,
    seasonLabel ? { text: seasonLabel } : null
  ].filter(Boolean)
  $: cleanDescription = media?.description ? media.description.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() : ''
  $: genres = (media?.genres || []).slice(0, 3)
</script>

{#if menuCard}<ShowContextMenu bind:this={showMenu} card={menuCard} />{/if}
<div role='button' tabindex='0' class='d-flex px-md-15 px-sm-10 px-5 py-10 position-relative justify-content-center not-reactive full-card-ct' use:click={viewMedia} on:contextmenu|preventDefault={openMenu} data-held-menu>
  <div class='card load-in m-0 p-0 pointer full-card' class:airing={isAiring}>
    <div use:trackWidth class='poster-col position-relative flex-shrink-0'>
      <SmartImage class='cover-img w-full h-full' color={media.coverImage?.color || 'var(--tertiary-color)'} images={[media.coverImage?.extraLarge, media.coverImage?.medium, './no_image_cover.jpg']} />
      {#if !_variables?.scheduleList}
        <AudioLabel {media} style='transform: scaleY(-1) scale({scale}) !important; transform-origin: right !important; width: {100 / scale}% !important; bottom: {.4 * scale}rem !important;' />
      {/if}
      <div class='poster-source-slot'>
        <MediaSourceBadge mediaId={media?.id} variant='poster' />
      </div>
    </div>
    <div class='card-body-col'>
      <div class='card-head'>
        <h5 class='m-0 title' title={titleText} data-tip-overflow use:cutText>
          {#if media.mediaListEntry?.status}
            <span style:--statusColor={statusColorMap[media.mediaListEntry.status]} class='list-status-circle' title={listStatusName(media.mediaListEntry.status)} />
          {/if}{titleText}
        </h5>
        {#if (media.averageScore && !hideScore) || facts.length || media.isAdult}
          <div class='meta-row'>
            {#if media.averageScore && !hideScore}
              <span class='meta-item'>
                <span class='score-plate' title='Average score'>
                  <Star size='1.15rem' fill='currentColor' strokeWidth='0' class='score-star' />
                  <span>{Helper.formatScore(media.averageScore)}</span>
                </span>
              </span>
            {/if}
            {#each facts as fact, i}
              <span class='meta-item' class:fact-strong={fact.strong} class:with-dot={i > 0}>{fact.text}</span>
            {/each}
            {#if media.isAdult}
              <span class='meta-item'><span class='adult-tag'>18+</span></span>
            {/if}
          </div>
        {/if}
      </div>
      {#if airingInfo}
        <div class='airing-line' title={airingInfo.date}>
          {#if isAiring}
            <span class='live-dot' aria-hidden='true' />
          {:else}
            <Clock size='1.25rem' class='airing-clock-icon' />
          {/if}
          <span class='airing-ep'>{airingInfo.episode}</span>
          <strong class='airing-time' class:live={isAiring}>{airingInfo.time}</strong>
        </div>
      {/if}
      {#if cleanDescription}
        <div class='card-desc-slot' use:fitDescLines={$baseFontSize}>
          <p class='card-desc' style='--desc-lines: {descLines ?? (airingInfo ? 5 : 7)};' class:text-spoiler={hideDesc}>
            {cleanDescription}
          </p>
        </div>
      {/if}
      {#if genres.length}
        <div class='genres'>
          {#each genres as genre (genre)}
            <span class='genre-chip'>{genre}</span>
          {/each}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .full-card-ct {
    outline: none;
  }
  .poster-source-slot {
    position: absolute;
    bottom: 0.45rem;
    left: 0.45rem;
    max-width: calc(100% - 0.9rem);
    z-index: 5;
    pointer-events: none;
  }
  .full-card {
    display: flex;
    flex-direction: row;
    width: min(52rem, 88vw) !important;
    height: 27rem !important;
    contain-intrinsic-height: 27rem;
    overflow: hidden;
    border-radius: var(--media-radius, 0px);
    background: var(--dark-color-light);
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.07);
    box-shadow: none;
    transition: background-color 0.16s ease, border-color 0.16s ease;
  }
  @media (hover: hover) and (pointer: fine) {
    .full-card-ct:hover .full-card {
      background: var(--dark-color-very-light);
    }
    .full-card-ct:hover .poster-col :global(img) {
      transform: scale(1.04);
    }
  }
  .full-card-ct:focus-visible .full-card {
    background: var(--dark-color-very-light);
  }
  .full-card-ct:active .full-card {
    filter: brightness(0.96);
  }
  :global(:root.phone) .full-card-ct:active .full-card {
    filter: none;
    transition: transform var(--phone-tap, 95ms) ease;
    transform: scale(0.985);
  }
  /* Native Android TV Tier 1C wide card focus: zoom inner .full-card + compositor-only rim & shadow fade + poster micro-zoom. */
  :global(:root.tv) .full-card,
  :global(:root.gamepad-nav) .full-card {
    position: relative;
    overflow: visible;
    transition: transform var(--tv-out, 120ms) var(--tv-ease-out, cubic-bezier(0.4, 0, 1, 1)), background-color var(--tv-color-dur, 110ms) ease;
  }
  :global(:root.tv) .full-card .poster-col,
  :global(:root.gamepad-nav) .full-card .poster-col {
    border-radius: var(--media-radius, 0px) 0 0 var(--media-radius, 0px);
  }
  :global(:root.tv) .full-card,
  :global(:root.gamepad-nav) .full-card {
    isolation: isolate;
    border-radius: var(--media-radius, 0px) !important;
  }
  :global(:root.tv) .full-card .card-body-col,
  :global(:root.gamepad-nav) .full-card .card-body-col {
    overflow: hidden;
    border-radius: 0 var(--media-radius, 0px) var(--media-radius, 0px) 0;
  }
  :global(:root.tv) .full-card::before,
  :global(:root.gamepad-nav) .full-card::before {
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
  :global(:root.tv) .full-card-ct:focus .full-card,
  :global(:root.tv) .full-card-ct:focus-within .full-card,
  :global(:root.gamepad-nav) .full-card-ct:focus .full-card,
  :global(:root.gamepad-nav) .full-card-ct:focus-within .full-card {
    transition: transform var(--tv-in, 180ms) var(--tv-ease, cubic-bezier(0.22, 1, 0.36, 1)), background-color 120ms ease;
    transform: scale(var(--tv-scale-full, 1.04));
    border-color: transparent !important;
    background: var(--dark-color-very-light);
  }
  :global(:root.tv) .full-card-ct:focus .full-card::before,
  :global(:root.tv) .full-card-ct:focus-within .full-card::before,
  :global(:root.gamepad-nav) .full-card-ct:focus .full-card::before,
  :global(:root.gamepad-nav) .full-card-ct:focus-within .full-card::before {
    transition: opacity var(--tv-in, 180ms) var(--tv-ease, ease);
    opacity: 1;
  }
  :global(:root.tv) .full-card-ct:focus .poster-col :global(img),
  :global(:root.tv) .full-card-ct:focus-within .poster-col :global(img),
  :global(:root.gamepad-nav) .full-card-ct:focus .poster-col :global(img),
  :global(:root.gamepad-nav) .full-card-ct:focus-within .poster-col :global(img) {
    transform: scale(1.04);
  }
  .poster-col {
    flex: none;
    height: 100%;
    aspect-ratio: 230 / 331;
    max-width: 38%;
    overflow: hidden;
    background: var(--dark-color-dim);
  }
  @supports not (aspect-ratio: 1) {
    .poster-col {
      width: 18.7rem;
    }
  }
  .poster-col :global(img) {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    transition: transform 0.22s ease;
  }
  .card-body-col {
    flex: 1 1 0;
    min-width: 0;
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
    padding: 1.6rem 1.8rem 1.5rem;
  }
  .card-head {
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
    flex-shrink: 0;
  }
  .title {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    overflow-wrap: anywhere;
    font-size: 1.75rem;
    font-weight: 700;
    line-height: 1.24;
    letter-spacing: -0.01em;
    color: hsl(var(--white-color-hsl));
  }
  .list-status-circle {
    display: inline-block;
    vertical-align: 0.08em;
    width: 0.95rem;
    height: 0.95rem;
    margin-right: 0.55rem;
    border-radius: 50%;
    background: var(--statusColor);
  }
  /* Clipped left-padding separators (matching FullBanner.svelte): wrapped lines sit flush left with no orphaned dot. */
  .meta-row {
    --sep: 1.25rem;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    row-gap: 0.4rem;
    margin-left: calc(-1 * var(--sep));
    clip-path: inset(0 0 0 var(--sep));
    font-size: 1.25rem;
    font-weight: 500;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .meta-item {
    position: relative;
    display: inline-flex;
    align-items: center;
    padding-left: var(--sep);
    white-space: nowrap;
  }
  .meta-item.with-dot::before {
    content: '';
    position: absolute;
    left: calc(var(--sep) / 2 - 0.15rem);
    top: 50%;
    width: 0.3rem;
    height: 0.3rem;
    margin-top: -0.15rem;
    border-radius: 50%;
    background: hsla(var(--white-color-hsl), 0.3);
  }
  .score-plate {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    height: 2.2rem;
    padding: 0 0.7rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.1);
    color: hsl(var(--white-color-hsl));
    font-size: 1.2rem;
    font-weight: 700;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }
  .score-plate :global(.score-star) {
    opacity: 0.65;
  }
  .fact-strong {
    color: hsl(var(--white-color-hsl));
    font-weight: 700;
  }
  .adult-tag {
    display: inline-flex;
    align-items: center;
    height: 2rem;
    padding: 0 0.5rem;
    border-radius: var(--base-border-radius, 0.4rem);
    font-size: 1.05rem;
    font-weight: 700;
    line-height: 1;
    background: hsla(var(--danger-fill-hsl), 0.18);
    color: var(--danger-ink);
  }
  .airing-line {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-shrink: 0;
    font-size: 1.25rem;
    line-height: 1.25;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.72);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .airing-line :global(.airing-clock-icon) {
    flex: none;
    opacity: 0.65;
  }
  .live-dot {
    flex: none;
    width: 0.7rem;
    height: 0.7rem;
    border-radius: 50%;
    background: var(--completed-color);
  }
  .airing-time {
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
  }
  .airing-time.live {
    color: var(--completed-color);
  }
  .card-desc-slot {
    flex: 1 1 0;
    min-height: 0;
    overflow: hidden;
  }
  .card-desc {
    margin: 0;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: var(--desc-lines, 7);
    overflow: hidden;
    font-size: 1.35rem;
    font-weight: 400;
    line-height: 1.5;
    color: hsla(var(--white-color-hsl), 0.62);
  }
  .genres {
    margin-top: auto;
    padding-top: 0.2rem;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.55rem;
    max-height: 2.8rem;
    overflow: hidden;
    flex-shrink: 0;
  }
  .genre-chip {
    display: inline-flex;
    align-items: center;
    height: 2.5rem;
    padding: 0 1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsla(var(--white-color-hsl), 0.84);
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
  }
  @media (max-width: 576px) {
    .card-body-col {
      padding: 1.3rem 1.4rem 1.2rem;
      gap: 0.7rem;
    }
    .title {
      font-size: 1.55rem;
    }
    .card-desc {
      font-size: 1.25rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .full-card,
    .poster-col :global(img) {
      transition: none;
    }
    .full-card-ct:hover .poster-col :global(img) {
      transform: none;
    }
  }
</style>