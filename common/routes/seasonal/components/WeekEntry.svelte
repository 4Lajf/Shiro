<script>
  import { click } from '@/modules/lib/click.js'
  import { openAnimeDetails, playMissedEpisode } from '@/modules/seasonal/hooks.js'
  import { countdown } from '@/modules/util.js'
  import ShowContextMenu from '@/components/ShowContextMenu.svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import AnimeNoteBadge from '@/components/AnimeNoteBadge.svelte'
  import { showCardFromMedia } from '@/modules/seasonal/showCard.js'
  import { animeSchedule } from '@/modules/anime/animeschedule.js'
  import { settings } from '@/modules/settings.js'
  import { episodeZeroVersion, fileEpisode, learnEpisodeZero } from '@/modules/anime/nextEpisode.js'
  import { resolveDelayNotice, scheduleDelaysByMedia } from '@/modules/seasonal/delayNotice.js'

  const dubAiring = animeSchedule.dubAiring
  const subAiring = animeSchedule.subAiring

  /** @type {import('@/modules/seasonal/types.js').ScheduleEntry} */
  export let entry
  /** The page's clock, ticking every 30 s: one timer for the whole week instead of one per entry. */
  export let nowMs = Date.now()

  const DAY_MS = 24 * 60 * 60 * 1000

  async function onPlay () {
    // The slot has AniList's count of the episode; what opens is the show's own number.
    await learnEpisodeZero([entry.media], { waitMs: 1500 })
    const notYet = entry.airsAtMs > Date.now()
    playMissedEpisode({
      media: entry.media,
      nextEpisode: notYet ? null : fileEpisode(entry.episode, entry.media?.id),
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
  $: menuCard = entry?.media ? ($episodeZeroVersion, showCardFromMedia(entry.media, {
    episode: fileEpisode(entry.episode, entry.media.id),
    progress: entry.progress,
    aired: entry.airsAtMs > Date.now() ? Math.max(0, entry.episode - 1) : null
  })) : null
  function onDetails (e) {
    e.preventDefault()
    if (menuCard) showMenu?.open(e)
    else openAnimeDetails(entry.media)
  }

  function onMouseDown (e) {
    if (e.button === 1) e.preventDefault()
  }
  function onAuxClick (e) {
    if (e.button !== 1) return
    e.preventDefault()
    if (entry?.media) openAnimeDetails(entry.media)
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
  $: hasStatus = watched || delayed || !!soon
  /** The show has a note: it takes a line of its own under the title, which gives up one of its lines for it. */
  let hasNote = false
</script>

{#if menuCard}<ShowContextMenu bind:this={showMenu} card={menuCard} gestures={{ search: 'Click', details: 'Middle-click' }} />{/if}
<button data-focus-tier='pill'
  type='button'
  data-no-cut-text
  class='week-entry tv-focus-pill w-full text-left pointer'
  class:done={past && (watched || !entry.onList)}
  use:click={onPlay}
  on:mousedown={onMouseDown}
  on:auxclick={onAuxClick}
  on:contextmenu={onDetails} data-held-menu
>
  <div class='poster-ct'>
    <SmartImage
      class='cover-img d-inline-block w-full h-full'
      color={entry.media?.coverImage?.color || 'var(--tertiary-color)'}
      images={[entry.cover, './no_image_cover.jpg']}
    />
  </div>
  <div class='body' class:has-status={hasStatus} class:has-note={hasNote}>
    <div class='meta'>
      <span class='clock'>{entry.clock}</span>
      <span class='ep'>Ep {entry.episode}{#if total}<span class='total'>{` / ${total}`}</span>{/if}</span>
    </div>
    <div class='title' title={entry.title} data-tip-overflow>{entry.title}</div>
    <AnimeNoteBadge media={entry.media} compact bind:present={hasNote} />
    {#if hasStatus}
      <div class='status'>
        {#if watched}
          <span class='chip chip-watched rounded'>Watched</span>
        {:else if delayed}
          <span class='chip chip-delayed rounded'>Delayed{soon ? ` · ${soon}` : ''}</span>
        {:else if soon}
          <div class='soon'>{soon}</div>
        {/if}
      </div>
    {/if}
  </div>
</button>

<style>
  /* Compact portrait poster row inside a day column: recognizable cover art on the left, time/episode, title, and status on the right. */
  .week-entry {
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
  :global(:root.tv) .week-entry {
    padding: 0.9rem;
    column-gap: 1.2rem;
    min-height: calc(var(--poster-w) * 220 / 152 + 1.8rem);
  }
  :global(:root.tv) .body {
    gap: 0.45rem;
    padding-top: 0.15rem;
  }
  @container daycol (max-width: 21rem) {
    .week-entry {
      --poster-w: 5.6rem;
      column-gap: 0.8rem;
    }
  }
  /* A narrow day column on a phone held sideways, a tablet or a TV keeps the episode number whole and leaves out the
     count after it: "10:30 AM Ep 10" instead of "10:30 AM Ep …" (look of 3 Dec). The count is a span, so its own rule hides it. */
  @container daycol (max-width: 24rem) {
    :global(:root.tv) .total {
      display: none;
    }
    :global(:root.tv) .meta {
      gap: 0.4rem;
    }
  }
  @supports not (container-type: inline-size) {
    :global(:root.tv) .total {
      display: none;
    }
    :global(:root.tv) .meta {
      gap: 0.4rem;
    }
  }
  /* Only on touch and TV: on a PC laptop the column is as narrow and the count still fits there (review of 3 Dec). */
  @media (pointer: coarse), (hover: none) and (pointer: none) {
    @container daycol (max-width: 24rem) {
      .total {
        display: none;
      }
      .meta {
        gap: 0.4rem;
      }
    }
    @supports not (container-type: inline-size) {
      @media (max-width: 420px) {
        .total {
          display: none;
        }
        .meta {
          gap: 0.4rem;
        }
      }
    }
  }
  @media (hover: hover) and (pointer: fine) {
    .week-entry:hover {
      background: hsla(var(--white-color-hsl), 0.065);
    }
  }
  :global(:root.phone) .week-entry:active {
    background: hsla(var(--white-color-hsl), 0.09);
  }
  /* A phone: the app's own borderless card on the page. */
  :global(:root.phone) .week-entry {
    column-gap: 10px;
    padding: 8px;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
  }
  :global(:root.phone) .week-entry:hover,
  :global(:root.phone) .week-entry:focus-visible {
    background: var(--dark-color-very-light);
  }
  :global(:root.phone) .week-entry .clock {
    font-size: 13px;
  }
  /* Where the time leaves no room, the episode number goes under it instead of being cut. */
  :global(:root.phone) .week-entry .meta {
    font-size: 12px;
    flex-wrap: wrap;
  }
  :global(:root.phone) .week-entry .title {
    font-size: 13px;
    line-height: 17px;
  }
  /* Plain lighter fills only: no accent bar or ring (owner 2026-11-02). */
  .week-entry:focus-visible {
    background: hsla(var(--white-color-hsl), 0.085);
  }
  /* Native Android TV Tier 5 schedule row: crisp solid white inversion + internal poster zoom (high legibility at 10ft, zero boxy outline). */
  :global(:root.tv) .week-entry:focus,
  :global(:root.gamepad-nav) .week-entry:focus {
    opacity: 1 !important;
    transform: none !important;
  }
  :global(:root.tv) .week-entry:focus .poster-ct :global(img),
  :global(:root.gamepad-nav) .week-entry:focus .poster-ct :global(img) {
    transform: scale(1.08);
  }
  :global(:root.tv) .week-entry:focus .title,
  :global(:root.tv) .week-entry:focus .clock,
  :global(:root.gamepad-nav) .week-entry:focus .title,
  :global(:root.gamepad-nav) .week-entry:focus .clock {
    color: var(--tv-ink-focus) !important;
  }
  :global(:root.tv) .week-entry:focus .meta,
  :global(:root.tv) .week-entry:focus .ep,
  :global(:root.tv) .week-entry:focus .total,
  :global(:root.tv) .week-entry:focus .soon,
  :global(:root.tv) .week-entry:focus :global(svg),
  :global(:root.gamepad-nav) .week-entry:focus .meta,
  :global(:root.gamepad-nav) .week-entry:focus .ep,
  :global(:root.gamepad-nav) .week-entry:focus .total,
  :global(:root.gamepad-nav) .week-entry:focus .soon,
  :global(:root.gamepad-nav) .week-entry:focus :global(svg) {
    color: var(--tv-ink-focus-muted) !important;
  }
  /* Aired and nothing left to do: watched, or not on the list. */
  .week-entry.done {
    opacity: 0.55;
  }
  .week-entry.done:hover {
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
  /* The home page's hover: the poster zooms, nothing pops up. */
  @media (hover: hover) and (pointer: fine) {
    .week-entry:hover .poster-ct :global(img) {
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
  .ep {
    color: hsla(var(--white-color-hsl), 0.62);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .total {
    color: var(--ink-muted);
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
  /* Keep cards height-locked to the poster when a status chip or countdown is shown. */
  .body.has-status .title {
    -webkit-line-clamp: 2;
  }
  /* A note takes one of the title's lines, so the card stays as tall as its poster. */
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
    min-width: 0;
    font-variant-numeric: tabular-nums;
  }
  /* The Library's episode chips (torrent modal TorrentCard .chip): a soft fill of its colour, a light tint as text. */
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
  .chip-watched { --chip: var(--current-color); }
  /* The poster's delay banner colour. */
  .chip-delayed { --chip: var(--warning-color); }
  :global(:root.tv) .week-entry:focus .chip-watched,
  :global(:root.gamepad-nav) .week-entry:focus .chip-watched {
    background: hsla(200, 88%, 42%, 0.16) !important;
    color: hsl(204, 88%, 32%) !important;
  }
  :global(:root.tv) .week-entry:focus .chip-delayed,
  :global(:root.gamepad-nav) .week-entry:focus .chip-delayed {
    background: hsla(44, 80%, 40%, 0.18) !important;
    color: hsl(40, 82%, 28%) !important;
  }
  /* A TV: the card's text a little larger, read from a sofa. */
  :global(:root.tv) .title { font-size: 1.45rem; }
  :global(:root.tv) .meta { font-size: 1.35rem; }
  :global(:root.tv) .clock { font-size: 1.5rem; }
  /* The countdown and the Watched/Delayed chip readable from a sofa too (13-13.4 pixels at 960, review of 4 Dec). */
  :global(:root.tv) .soon { font-size: 1.4rem; }
  /* The chip at the TV's text size too (13 pixels at 960, review of 4 Dec). */
  :global(:root.tv) .chip { font-size: 1.35rem; }
  /* The same on a TV the app does not mark as one (review of 4 Dec). */
  @media (hover: none) and (pointer: none) {
    .title { font-size: 1.45rem; }
    .meta { font-size: 1.35rem; }
    .clock { font-size: 1.5rem; }
    .soon { font-size: 1.4rem; }
    .chip { font-size: 1.35rem; }
  }
  /* A finger: "Ep 10 / 26", the countdown and the chip readable on a phone (11.2 pixels instead of 9.5-10.8, review of 4 Dec). */
  @media (pointer: coarse) {
    .ep { font-size: 1.3rem; }
    .soon { font-size: 1.3rem; }
    .chip { font-size: 1.3rem; }
  }
</style>
