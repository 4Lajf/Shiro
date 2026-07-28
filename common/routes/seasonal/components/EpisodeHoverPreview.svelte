<script>
  import { onMount } from 'svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import { getEpisodeMetadataForMedia, formatAiringWeekday, formatAiringClock } from '@/modules/anime/anime.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { fadeIn, fadeOut } from '@/modules/util.js'
  import { click } from '@/modules/lib/click.js'
  import { settings } from '@/modules/settings.js'
  import { CalendarDays, Clock, Play, Timer } from 'lucide-svelte'
  import { openAnimeDetails, playMissedEpisode, canPlayOrGrabEpisode } from '@/modules/seasonal/hooks.js'

  /** @type {import('@/modules/seasonal/types.js').MissedCard} */
  export let card
  /** @type {import('@/modules/providers/anilist/al.d.ts').Media} */
  export let media
  export let element

  const episode = card?.nextEpisode ?? card?.upcomingEpisode
  const progress = card?.progress ?? media?.mediaListEntry?.progress ?? 0
  const hasSpoiler = $settings.spoilerStatus.includes(media?.mediaListEntry?.status ?? 'NOTONLIST')
  const isSpoiler = episode != null && hasSpoiler && progress < episode
  const aired = canPlayOrGrabEpisode(card)
  const watched = episode != null && progress >= episode

  let meta = null
  let loaded = false

  $: airingDate = card.airingAtInfo?.time instanceof Date
    ? card.airingAtInfo.time
    : (card.airsAtMs != null ? new Date(card.airsAtMs) : null)
  $: airingWeekday = formatAiringWeekday(airingDate)
  $: airingClock = formatAiringClock(airingDate)
  $: summary = cleanSummary(meta?.summary || meta?.overview)
  $: thumb = meta?.image || media?.bannerImage || media?.coverImage?.extraLarge
  $: length = meta?.length || meta?.runtime || media?.duration

  function cleanSummary (raw) {
    if (!raw) return ''
    return String(raw).replace(/<[^>]*>/g, '').replace(/\s*\(?source:\s*[\s\S]+?\)?$/i, '').replace(/\s+/g, ' ').trim()
  }

  function streamingFallback (ep) {
    const nodes = media?.streamingEpisodes || []
    const match = nodes.find((item) => {
      const m = (/Episode (\d+(\.\d+)?)/i).exec(item.title || '')
      return m && Number(m[1]) === Number(ep)
    })
    if (!match) return null
    return { image: match.thumbnail }
  }

  onMount(async () => {
    try {
      const all = await getEpisodeMetadataForMedia(media)
      meta = all?.[episode] || streamingFallback(episode) || {}
    } catch {
      meta = streamingFallback(episode) || {}
    } finally {
      loaded = true
    }
  })

  function play () {
    if (!aired) {
      openAnimeDetails(media)
      return
    }
    playMissedEpisode(card)
  }
</script>

<div
  class="position-absolute h-full absolute-container top-0 bottom-0 m-auto bg-dark-light z-30 rounded pointer fade-change overflow-hidden clip-0-rounded"
  in:fadeIn
  out:fadeOut
  bind:this={element}
  use:click={play}
  on:scroll={(e) => { e.target.scrollTop = 0 }}
  role="button"
  tabindex="-1"
  title={watched ? 'Rewatch episode' : aired ? 'Watch episode' : 'Not aired yet'}
>
  <div class="banner position-relative bg-black">
    <div class="ratio-16-9 w-full h-full clip-0">
      <SmartImage
        class="img-cover w-full h-full"
        color={media?.coverImage?.color || 'var(--tertiary-color)'}
        images={[thumb, media?.bannerImage, media?.coverImage?.extraLarge, './no_image_episode.jpg']}
      />
    </div>
    <div class="banner-meta position-absolute left-0 right-0 bottom-0 d-flex justify-content-between align-items-end px-15 pb-10 text-white z-10">
      <span class="font-weight-bold font-size-14 d-flex align-items-center">
        <Play class="pr-5" fill="currentColor" size="1.8rem" />
        {#if episode != null}Episode {episode}{:else}Upcoming{/if}
      </span>
      {#if length}
        <span class="font-size-12 d-flex align-items-center">
          <Timer class="pr-5" size="1.6rem" />
          {length}m
        </span>
      {/if}
    </div>
  </div>

  <div class="w-full px-20 pb-15">
    <div class="font-scale-18 font-weight-bold text-truncate d-inline-block w-full text-white pt-10" title={anilistClient.title(media)}>
      {anilistClient.title(media)}
    </div>

    {#if !loaded}
      <div class="description overflow-hidden font-scale-14 text-muted pt-10">Loading episode…</div>
    {:else if summary}
      <div
        class="description overflow-hidden font-scale-14 pt-10"
        class:text-muted={!isSpoiler || !['moderate', 'strict', 'hermit'].includes($settings.spoilers)}
        class:text-spoiler={isSpoiler && ['moderate', 'strict', 'hermit'].includes($settings.spoilers)}
      >
        {summary}
      </div>
    {:else if !aired}
      <div class="description overflow-hidden font-scale-14 text-muted pt-10">
        Episode synopsis usually appears after it airs.
      </div>
    {/if}

    <div class="d-flex flex-row pt-10 font-weight-medium justify-content-between w-full text-muted">
      <div class="d-flex align-items-center">
        <CalendarDays class="pr-5" size="2.4rem" />
        <span class="line-height-1">{airingWeekday || '—'}</span>
      </div>
      <div class="d-flex align-items-center">
        <span class="line-height-1">{airingClock || '—'}</span>
        <Clock class="pl-5" size="2.4rem" />
      </div>
    </div>
  </div>
</div>

<style>
  .absolute-container {
    will-change: transform, opacity, bottom;
    left: -100%;
    right: -100%;
    width: min(35rem, 90vw);
  }
  .banner::after {
    content: '';
    position: absolute;
    pointer-events: none;
    left: 0;
    top: 0;
    width: 100%;
    height: 100.5%;
    background: var(--preview-card-trailer-gradient, var(--episode-preview-card-gradient));
  }
  .banner-meta {
    text-shadow: 0 1px 4px rgba(0, 0, 0, 0.75);
  }
  .description {
    display: -webkit-box !important;
    -webkit-line-clamp: 6;
    -webkit-box-orient: vertical;
    line-height: 1.35;
  }
</style>
