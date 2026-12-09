<script context='module'>
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import AudioLabel from '@/components/AudioLabel.svelte'
  import AnimeNoteBadge from '@/components/AnimeNoteBadge.svelte'
  import { Play, RefreshCwOff } from 'lucide-svelte'
  import { onDestroy, onMount } from 'svelte'
  import { writable } from 'simple-store-svelte'
  import { playActive } from '@/components/TorrentButton.svelte'
  import { createListener, since, isValidNumber, minuteClock } from '@/modules/util.js'
  const { reactive, init } = createListener(['torrent-button', 'cont-button', 'episode-safe-area'])
  init(true)
</script>
<script>
  import { statusColorMap, cachedMalEpisode } from '@/modules/anime/anime.js'
  import { listStatusName } from '@/modules/listStatusNames.js'
  import { episodeTitle } from '@/modules/anime/episodeTitle.js'
  import { tvmazeEpisodeTitles } from '@/modules/anime/tvmazeTitles.js'
  import { episodesList } from '@/modules/episodes.js'
  import { click, hoverClick } from '@/modules/lib/click.js'
  import { liveAnimeEpisodeProgress } from '@/modules/anime/animeprogress.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { settings } from '@/modules/settings.js'
  import { mediaCache, fromCache } from '@/modules/cache.js'
  import { checkForZero } from '@/components/MediaHandler.svelte'
  import { modal } from '@/modules/navigation.js'
  import ShowContextMenu from '@/components/ShowContextMenu.svelte'
  import { showCardFromMedia } from '@/modules/seasonal/showCard.js'
  import { scrimFade } from '@/modules/motion.js'
  export let data

  let zeroEpisode = null
  let prompt = writable(false)
  let clicked = writable(false)

  /** @type {import('@/modules/providers/anilist/al.d.ts').Media | null} */
  let media
  $: media = fromCache($mediaCache, media?.id === data.media?.id ? media : mediaCache.value[data.media?.id])
  $: resolveZeroEpisode(media)

  async function resolveZeroEpisode (currentMedia) {
    zeroEpisode = null
    const result = currentMedia?.id ? await checkForZero(currentMedia).catch(() => null) : null
    if (media === currentMedia) zeroEpisode = result
  }
  $: episodeRange = episodesList.handleArray(data?.episode, data?.parseObject?.file_name)
  $: lastEpisode = (data?.episodeRange || data?.parseObject?.episodeRange)?.last || episodeRange?.last || (isValidNumber(data?.episode) && (data?.episode + (zeroEpisode ? 1 : 0))) || (media?.episodes === 1 && media?.episodes)
  $: hasSpoiler = $settings.spoilerStatus.includes(media?.mediaListEntry?.status ?? 'NOTONLIST')
  $: isSpoiler = hasSpoiler && (media?.mediaListEntry?.progress ?? 0) < lastEpisode
  $: episodeThumbnail = ((data.similarity || ((!hasSpoiler || (media?.mediaListEntry?.progress >= lastEpisode || !['minimal', 'moderate', 'strict', 'hermit'].includes($settings.spoilers))))) && data.episodeData?.image) || media?.bannerImage || media?.coverImage?.extraLarge || ' '
  $: watched = media?.mediaListEntry?.status === 'COMPLETED'
  $: completed = !watched && media?.mediaListEntry?.progress >= lastEpisode
  $: progress = liveAnimeEpisodeProgress(media?.id, data?.episode, completed)
  $: showTitle = anilistClient.title(media) || data.parseObject?.anime_title || ''
  $: epTitleSpoiler = isSpoiler && ['strict', 'hermit'].includes($settings.spoilers)
  // Only titles already in hand (ani.zip's row, TVmaze's cached show list, MyAnimeList's cached page): a page of cards
  // never asks one request per show.
  $: epTitle = episodeTitle({ row: data.episodeData, tvmaze: isValidNumber(data?.episode) ? tvmazeEpisodeTitles(media?.id)?.[String(Number(data.episode))] : null, media, episode: isValidNumber(data?.episode) ? Number(data.episode) : null, mal: isValidNumber(data?.episode) ? cachedMalEpisode(media?.idMal, data.episode) : null })

  function viewMedia () {
    modal.open(modal.ANIME_DETAILS, media)
  }

  // Right-click: the show's menu, the same as everywhere a show is shown (owner 2026-11-02), aimed at this episode.
  /** @type {ShowContextMenu} */
  let showMenu
  $: menuCard = media ? showCardFromMedia(media, { episode: isValidNumber(data?.episode) ? Number(data.episode) : null }) : null
  /** The show has a note: it starts the episode-title line. */
  let hasNote = false
  function openMenu (e) {
    if (!menuCard) return viewMedia()
    showMenu?.open(e)
  }
  function dismissPrompt () {
    prompt.set(false)
    document.removeEventListener('pointerup', handleOutsideClick)
  }
  function playEpisode () {
    const episode = isValidNumber(data.episode) ? data.episode : (media?.episodes === 1 && media?.episodes)
    if (isValidNumber(episode)) {
      if (media) playActive(data.hash, { media, episode }, data.link, !data.link)
      else data.onclick?.()
    } else {
      viewMedia()
    }
  }
  function continueAnyway () {
    dismissPrompt()
    if (data.onclick) data.onclick()
    else playEpisode()
  }
  function setClickState() {
    const episode = isValidNumber(data.episode) ? data.episode : (media?.episodes === 1 && media?.episodes)
    if (!$prompt && !data.similarity && isValidNumber(episode) && !Array.isArray(episode) && (episode - 1) >= 1 && media?.mediaListEntry?.status !== 'COMPLETED' && (media?.mediaListEntry?.progress || -1) < (episode - 1)) {
      prompt.set(true)
      document.addEventListener('pointerup', handleOutsideClick)
    } else {
      dismissPrompt()
      playEpisode()
    }
    clicked.set(true)
    setTimeout(() => clicked.set(false)).unref?.()
  }
  // No hover preview (owner 2026-11-02, "like in the home page"): a mouse hover only zooms the card (CSS); a tap or Enter acts
  // as a click. Leaving the card closes a prompt a click opened.
  function setHoverState (state, tapped) {
    if (state && tapped) return setClickState()
    if (!state && $prompt) dismissPrompt()
  }

  let container
  let blurTimeout
  function handleBlur() {
    clearTimeout(blurTimeout)
    blurTimeout = setTimeout(() => {
      const focused = document.activeElement
      if (container && focused?.offsetParent != null && !container.contains(focused)) {
        dismissPrompt()
      }
    })
    blurTimeout.unref?.()
  }
  function handleOutsideClick(event) {
    if (container && !container.contains(event.target)) {
      dismissPrompt()
    }
  }

  let sinceClockUnsub = null
  $: timeSince = data?.date && since(data?.date)
  function syncSinceClock (hasDate) {
    if (hasDate && !sinceClockUnsub) {
      let first = true
      sinceClockUnsub = minuteClock.subscribe(() => {
        if (first) { first = false; return }
        timeSince = data?.date && since(data?.date)
      })
    } else if (!hasDate && sinceClockUnsub) {
      sinceClockUnsub()
      sinceClockUnsub = null
    }
  }
  $: syncSinceClock(Boolean(data?.date))
  onMount(() => {
    container.addEventListener('focusout', handleBlur)
  })
  onDestroy(() => {
    document.removeEventListener('pointerup', handleOutsideClick)
    container?.removeEventListener?.('focusout', handleBlur)
    clearTimeout(blurTimeout)
    sinceClockUnsub?.()
    sinceClockUnsub = null
  })
  $: if (!$prompt) document.removeEventListener('pointerup', handleOutsideClick)
</script>

{#if menuCard}<ShowContextMenu bind:this={showMenu} card={menuCard} />{/if}
<div bind:this={container} class='d-flex p-20 pb-10 position-relative episode-card zoom-hover' class:not-reactive={!$reactive} use:hoverClick={[setClickState, setHoverState, openMenu]} data-held-menu>
  <div class='item load-in d-flex flex-column h-full pointer content-visibility-auto' class:opacity-half={completed}>
    <div class='image h-200 w-full position-relative rounded overflow-hidden d-flex justify-content-between align-items-end text-white'>
      <SmartImage class='cover-img w-full h-full position-absolute {!(data.episodeData?.image || media?.bannerImage) && media?.genres?.includes(`Hentai`) ? `cover-rotated cr-380` : ``}' color={media?.coverImage?.color || 'var(--tertiary-color)'} images={[episodeThumbnail, (!media ? './404_episode.jpg' : './no_image_episode.jpg')]}/>
      {#if data.failed}
        <div class='pl-10 pt-10 z-10 position-absolute top-0 left-0 text-danger icon-shadow' title='Show not recognised'>
          <RefreshCwOff size='3rem' />
        </div>
      {/if}
      <Play class='mb-5 ml-5 pl-10 pb-10 z-10' fill='currentColor' size='3rem' />
      <div class='pr-15 pb-10 font-size-16 font-weight-medium z-10' class:hidden={isSpoiler && ['hermit'].includes($settings.spoilers)}>
        {#if media?.duration || data.episodeData?.length}
          {@const unitDuration = media?.duration || data.episodeData?.length}
          {#if (data.episodeRange || data.parseObject?.episodeRange)}
            {unitDuration * (((data.episodeRange || data.parseObject?.episodeRange).last - (data.episodeRange || data.parseObject?.episodeRange).first) + 1)}m
          {:else if episodeRange && isValidNumber(episodeRange.first) && isValidNumber(episodeRange.last)}
            {unitDuration * ((episodeRange.last - episodeRange.first) + 1)}m
          {:else}
            {data.episodeData?.length || media?.duration}m
          {/if}
        {/if}
      </div>
      {#if completed}
        <div class='progress container-fluid position-absolute z-10' style='height: 2px; min-height: 2px;'>
          <div class='progress-bar w-full' />
        </div>
      {:else if $progress > 0}
        <div class='progress container-fluid position-absolute z-10' style='height: 2px; min-height: 2px;'>
          <div class='progress-bar' style='width: {$progress}%' />
        </div>
      {/if}
      {#if $prompt}
        <div
          class='prompt-overlay position-absolute top-0 left-0 w-full h-full z-40 d-flex flex-column justify-content-center align-items-center px-15'
          in:scrimFade|global={{ duration: 160 }}
          out:scrimFade|global={{ duration: 120 }}
        >
          <p class='m-0 font-size-20 text-white text-center'>
            {#if !media?.mediaListEntry?.progress}
              You haven't watched any episodes yet
            {:else}
              You're at <b>Episode {media?.mediaListEntry?.progress - (zeroEpisode ? 1 : 0)}</b>
            {/if}
          </p>
          <button
            type='button'
            class='cont-button btn btn-lg btn-secondary w-250 text-dark font-weight-bold shadow-none border-0 d-flex align-items-center justify-content-center mt-10'
            use:click={continueAnyway}
          >
            <Play class='mr-10' fill='currentColor' size='1.6rem' />
            Continue anyway
          </button>
        </div>
      {/if}
    </div>
    <div class='row pt-15'>
      <div class='col pr-10'>
        <div class='text-white font-weight-very-bold font-size-16 title overflow-hidden' title={showTitle || undefined} data-tip-overflow>
          {#if media?.mediaListEntry?.status}
            <div style:--statusColor={statusColorMap[media.mediaListEntry.status]} class='list-status-circle d-inline-flex overflow-hidden mr-5' title={listStatusName(media.mediaListEntry.status)} />
          {/if}
          {showTitle}
        </div>
        <div class='ep-line d-flex align-items-center' class:has-note={hasNote}>
          <AnimeNoteBadge {media} compact bind:present={hasNote} />
          <div class='font-size-12 title overflow-hidden' title={epTitle && !epTitleSpoiler ? epTitle : undefined} data-tip-overflow class:text-muted={!epTitleSpoiler} class:text-spoiler={epTitleSpoiler}>
            {#if epTitle}
              {epTitle}
            {/if}
          </div>
        </div>
      </div>
      <div class='col-auto d-flex flex-column align-items-end text-right mt-3'>
        <div class='text-white font-weight-bold'>
          {#if data.episodeRange || data.parseObject?.episodeRange}
            {`Episodes ${(data.episodeRange || data.parseObject.episodeRange).first} ~ ${(data.episodeRange || data.parseObject.episodeRange).last}`}
          {:else if data.episode != null}
            {#if episodeRange}
              Episodes {episodeRange.first} ~ {episodeRange.last}
            {:else if (!Array.isArray(data.episode))}
              Episode {isValidNumber(data.episode) ? Number(data.episode) : data.episode?.replace(/\D/g, '')}
            {/if}
          {:else if media?.format === 'MOVIE'}
            Movie
          {:else if data.parseObject?.anime_title?.match(/S(\d{2})/)}
            Season {parseInt(data.parseObject.anime_title.match(/S(\d{2})/)[1], 10)}
          {:else if (!data.similarity)}
            Batch
          {/if}
        </div>
        <div class='d-flex align-items-center'>
          <div class='text-nowrap font-size-12 title text-muted d-flex align-items-center'>
            <AudioLabel {media} {data} banner={true} episode={true} />
          </div>
          {#if data.date}
            {#if $settings.cardAudio}
              <div class='text-muted font-size-12 title ml-5 mr-5 overflow-hidden'>
                •
              </div>
            {/if}
            <div class='text-muted font-size-12 title overflow-hidden'>
              {timeSince}
            </div>
          {:else if data.similarity}
            {#if $settings.cardAudio}
              <div class='text-muted font-size-12 title ml-5 mr-5 overflow-hidden'>
                •
              </div>
            {/if}
            <div class='text-muted font-size-12 title overflow-hidden'>
              Match: {Math.round(data.similarity * 100)}% sure
            </div>
          {/if}
        </div>
      </div>
    </div>
  </div>
</div>

<style>
  /* Hover zooms the card, as on the seasonal home page (owner 2026-11-02: no hover preview anywhere in the app). */
  .zoom-hover .item {
    transition: transform 0.18s ease;
    transform-origin: center center;
  }
  @media (hover: hover) and (pointer: fine) {
    .zoom-hover:hover .item {
      transform: scale(1.045);
    }
    .episode-card:hover {
      z-index: 30 !important;
      /* fixes transform scaling on click causing z-index issues */
    }
  }
  :global(:root.phone) .episode-card:active .item {
    transition: transform var(--phone-tap, 95ms) ease;
    transform: scale(0.97);
  }
  @media (prefers-reduced-motion: reduce) {
    .zoom-hover .item,
    :global(:root.phone) .episode-card:active .item {
      transition: none;
      transform: none;
    }
  }
  /* Native Android TV Tier 1B landscape episode card focus: pure 1.08x elevation + deep shadow + title brighten (zero boxy border). */
  :global(:root.tv) .episode-card.zoom-hover {
    padding-left: 1.5rem !important;
    padding-right: 1.5rem !important;
  }
  :global(:root.tv) .episode-card.zoom-hover .item {
    position: relative;
    isolation: isolate;
    content-visibility: visible;
    transition: transform var(--tv-out, 120ms) var(--tv-ease-out, cubic-bezier(0.4, 0, 1, 1)), opacity var(--tv-out, 120ms) var(--tv-ease-out, ease);
  }
  :global(:root.tv) .episode-card.zoom-hover:focus .item,
  :global(:root.tv) .episode-card.zoom-hover:focus-within .item {
    transition: transform var(--tv-in, 180ms) var(--tv-ease, cubic-bezier(0.22, 1, 0.36, 1)), opacity var(--tv-in, 180ms) var(--tv-ease, ease);
    transform: scale(var(--tv-scale-wide, 1.08));
  }
  :global(:root.tv) .episode-card.zoom-hover:focus .item.opacity-half,
  :global(:root.tv) .episode-card.zoom-hover:focus-within .item.opacity-half {
    opacity: 1 !important;
  }
  :global(:root.tv) .episode-card.zoom-hover .title.font-weight-very-bold {
    color: var(--tv-dim-text, rgba(255, 255, 255, 0.68)) !important;
    transition: color var(--tv-in, 180ms) var(--tv-ease, ease);
  }
  :global(:root.tv) .episode-card.zoom-hover:focus .title.font-weight-very-bold,
  :global(:root.tv) .episode-card.zoom-hover:focus-within .title.font-weight-very-bold {
    color: #ffffff !important;
  }
  :global(:root.tv) .episode-card.zoom-hover .image,
  :global(:root.tv) .episode-card.zoom-hover .image :global(img) {
    border-radius: var(--tv-radius-card, 0.4rem) !important;
  }
  :global(:root.tv) .episode-card.zoom-hover .item::before {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    left: 0;
    height: 20rem;
    z-index: -1;
    border-radius: var(--tv-radius-card, 0.4rem);
    pointer-events: none;
    box-shadow: var(--tv-shadow-card);
    opacity: 0;
    transition: opacity var(--tv-out, 120ms) var(--tv-ease-out, ease);
  }
  :global(:root.tv) .episode-card.zoom-hover:focus .item::before,
  :global(:root.tv) .episode-card.zoom-hover:focus-within .item::before {
    transition: opacity var(--tv-in, 180ms) var(--tv-ease, ease);
    opacity: 1;
  }
  .mt-3 {
    margin-top: 0.3rem;
  }
  .prompt-overlay {
    background-color: hsla(var(--black-color-hsl), 0.88);
  }
  .opacity-half {
    opacity: 30%;
  }
  .title {
    display: -webkit-box;
    -webkit-line-clamp: 1;
    -webkit-box-orient: vertical;
    word-break: break-all;
  }
  /* The line under the show's name: the show's note, when it has one, then the episode's title in the room that is left. */
  .ep-line {
    min-width: 0;
  }
  .ep-line.has-note {
    gap: 0.6rem;
  }
  .ep-line.has-note > :global(.anime-note) {
    flex: 0 1 auto;
    max-width: 55%;
  }
  .ep-line > .title {
    flex: 1 1 0;
    min-width: 0;
  }
  .image:after {
    background: var(--episode-card-gradient);
    content:'';
    position:absolute;
    left:0; top:0;
    width:100%; height:100%;
  }
  .item {
    width: 36rem;
    max-width: 100%;
    margin: 0 auto;
    contain-intrinsic-height: 25.7rem;
  }
  .list-status-circle {
    background: var(--statusColor);
    height: 1.1rem;
    width: 1.1rem;
    border-radius: 50%;
  }
  /* The episode's title and its line ("9 minutes ago") read on a phone and from the sofa: they were 10 to 11 pixels. The
     helper size is forced, so these are too (review of 4 Dec). */
  @media (pointer: coarse) {
    .item .font-size-12.title {
      font-size: 1.3rem !important;
    }
  }
  :global(:root.tv) .item .font-size-12.title {
    font-size: 1.4rem !important;
  }
  @media (hover: none) and (pointer: none) {
    .item .font-size-12.title {
      font-size: 1.4rem !important;
    }
  }
  /* Android Phone: 264x148 landscape episode rail cards (>=35% peek of next card) with readable bottom scrim. */
  :global(:root.phone) .episode-card {
    padding: 8px 6px 12px !important;
  }
  :global(:root.phone) .item {
    width: 264px !important;
    contain-intrinsic-height: 204px;
  }
  :global(:root.phone) .item .image {
    height: 148px !important;
    border-radius: 12px !important;
  }
  :global(:root.phone) .item .image:after {
    background: linear-gradient(180deg, rgba(0, 0, 0, 0) 42%, rgba(0, 0, 0, 0.78) 100%) !important;
  }
</style>