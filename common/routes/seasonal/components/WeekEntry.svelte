<script>
  import { click } from '@/modules/lib/click.js'
  import { openAnimeDetails, playMissedEpisode } from '@/modules/seasonal/hooks.js'
  import { countdown } from '@/modules/util.js'
  import ShowContextMenu from '@/components/ShowContextMenu.svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import { showCardFromMedia } from '@/modules/seasonal/showCard.js'
  import { animeSchedule } from '@/modules/anime/animeschedule.js'
  import { settings } from '@/modules/settings.js'
  import { resolveDelayNotice } from '@/modules/seasonal/delayNotice.js'
  import { scheduleDelaysByMedia } from '@/modules/seasonal/scheduleDelays.js'

  const dubAiring = animeSchedule.dubAiring
  const subAiring = animeSchedule.subAiring

  /** @type {import('@/modules/seasonal/types.js').ScheduleEntry} */
  export let entry
  /** The page's clock, ticking every 30 s: one timer for the whole week instead of one per entry. */
  export let nowMs = Date.now()

  const DAY_MS = 24 * 60 * 60 * 1000

  function onPlay () {
    const notYet = entry.airsAtMs > Date.now()
    playMissedEpisode({
      media: entry.media,
      nextEpisode: notYet ? null : entry.episode,
      upcomingEpisode: notYet ? entry.episode : null,
      progress: entry.progress,
      latestAired: notYet ? Math.max(0, entry.episode - 1) : entry.episode,
      airsAtMs: entry.airsAtMs,
      behind: Math.max(0, (notYet ? entry.episode - 1 : entry.episode) - entry.progress)
    })
  }

  // Right-click: the show's menu, the same as everywhere a show is shown (owner 2026-11-02). A slot still to come
  // aims it at the next aired episode instead.
  /** @type {ShowContextMenu} */
  let showMenu
  $: menuCard = entry?.media ? showCardFromMedia(entry.media, {
    episode: entry.episode,
    progress: entry.progress,
    aired: entry.airsAtMs > Date.now() ? Math.max(0, entry.episode - 1) : null
  }) : null
  function onDetails (e) {
    e.preventDefault()
    if (menuCard) showMenu?.open(e)
    else openAnimeDetails(entry.media)
  }

  $: past = entry.airsAtMs <= nowMs
  $: total = entry.media?.episodes || null
  $: watched = entry.onList && entry.progress >= entry.episode
  // The clock already says when; a countdown only adds something for the next day.
  $: soon = !past && entry.airsAtMs - nowMs < DAY_MS ? `in ${countdown((entry.airsAtMs - nowMs) / 1000)}` : ''
  // The Seasonal poster's delay, on the slot of the delayed episode (owner 2026-11-09: "Display delays in schedule too"). The
  // slot already sits at the new time, so it says only that it was delayed. Sources the whole page shares (no per-show reads).
  $: delayNotice = !past && entry.media?.id
    ? ($scheduleDelaysByMedia, $dubAiring, $subAiring, resolveDelayNotice(entry.media.id, entry.episode, null, { dub: !!$settings.preferDubs, media: entry.media }))
    : null
  $: delayed = !!delayNotice && (!delayNotice.episode || delayNotice.episode === entry.episode)
</script>

{#if menuCard}<ShowContextMenu bind:this={showMenu} card={menuCard} gestures={{ search: 'Click, Enter' }} />{/if}
<button
  type='button'
  class='week-entry w-full text-left pointer'
  class:done={past && (watched || !entry.onList)}
  use:click={onPlay}
  on:contextmenu={onDetails} data-held-menu
>
  <div class='poster-ct flex-shrink-0'>
    <SmartImage
      class='cover-img d-inline-block rounded w-full h-full'
      color={entry.media?.coverImage?.color || 'var(--tertiary-color)'}
      images={[entry.cover, './no_image_cover.jpg']}
    />
  </div>
  <div class='body'>
    <div class='meta'>
      <span class='clock'>{entry.clock}</span>
      <span class='ep'>Episode {entry.episode}{#if total}<span class='total'>{` / ${total}`}</span>{/if}</span>
    </div>
    <div class='title'>{entry.title}</div>
    {#if watched}
      <span class='chip chip-watched rounded'>Watched</span>
    {:else if delayed}
      <span class='chip chip-delayed rounded'>Delayed{soon ? ` · ${soon}` : ''}</span>
    {:else if soon}
      <div class='soon'>{soon}</div>
    {/if}
  </div>
</button>

<style>
  /* A Library row folded into a day column: thumbnail, dense text, a plain lighter fill on hover. */
  .week-entry {
    display: flex;
    align-items: flex-start;
    gap: 0.9rem;
    width: 100%;
    min-width: 0;
    padding: 0.6rem;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: inherit;
    outline: none;
    transition: background 0.12s ease, opacity 0.12s ease;
  }
  .week-entry:hover {
    background: hsla(0, 0%, 100%, 0.05);
  }
  /* Plain lighter fills only: no accent bar or ring (owner 2026-11-02). */
  .week-entry:focus-visible {
    background: hsla(0, 0%, 100%, 0.07);
  }
  /* Aired and nothing left to do: watched, or not on the list. */
  .week-entry.done {
    opacity: 0.55;
  }
  .week-entry.done:hover {
    opacity: 0.9;
  }
  .poster-ct {
    width: 3.8rem;
    border-radius: 0.3rem;
    overflow: hidden;
  }
  .poster-ct :global(img) {
    aspect-ratio: 152 / 220;
    object-fit: cover;
    display: block;
    pointer-events: none;
    transition: transform 0.18s ease;
  }
  /* The home page's hover: the poster zooms, nothing pops up. */
  .week-entry:hover .poster-ct :global(img) {
    transform: scale(1.08);
  }
  .body {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.25rem;
  }
  .meta {
    display: flex;
    align-items: baseline;
    gap: 0.6rem;
    font-size: 1.2rem;
    line-height: 1.2;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .clock {
    font-weight: 600;
    color: #fff;
  }
  .ep {
    color: rgba(255, 255, 255, 0.6);
  }
  .total {
    color: rgba(255, 255, 255, 0.4);
  }
  .title {
    max-width: 100%;
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1.25;
    color: #fff;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  .soon {
    font-size: 1.15rem;
    line-height: 1.2;
    color: rgba(255, 255, 255, 0.5);
    white-space: nowrap;
  }
  /* The Library's episode chips (torrent modal TorrentCard .chip): a soft fill of its colour, a light tint as text. */
  .chip {
    margin-top: 0.1rem;
    padding: 0.3rem 0.6rem;
    font-size: 1.1rem;
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    background: color-mix(in srgb, var(--chip, #ffffff) 20%, transparent);
    color: color-mix(in srgb, var(--chip, #ffffff) 55%, #ffffff);
  }
  .chip-watched { --chip: var(--current-color, #3DB4F2); }
  /* The poster's delay banner colour. */
  .chip-delayed { --chip: #c9a227; }
</style>
