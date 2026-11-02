<script>
  import { click } from '@/modules/lib/click.js'
  import { openAnimeDetails, playMissedEpisode } from '@/modules/seasonal/hooks.js'
  import { getAiringInfo } from '@/modules/anime/anime.js'
  import { onMount, onDestroy } from 'svelte'
  import ShowContextMenu from '@/components/ShowContextMenu.svelte'
  import { showCardFromMedia } from '@/modules/seasonal/showCard.js'

  /** @type {import('@/modules/seasonal/types.js').ScheduleEntry} */
  export let entry
  export let compact = false

  let countdown = ''
  let timer

  function refreshCountdown () {
    const info = getAiringInfo({ time: new Date(entry.airsAtMs), episode: `Episode ${entry.episode} {suffix}` })
    countdown = info ? `${info.episode.replace(/^Episode\s+/, 'EP ')} ${info.time}` : ''
  }

  onMount(() => {
    refreshCountdown()
    timer = setInterval(refreshCountdown, 30_000)
    timer.unref?.()
  })
  onDestroy(() => clearInterval(timer))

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

  $: past = entry.airsAtMs < Date.now()
</script>

{#if menuCard}<ShowContextMenu bind:this={showMenu} card={menuCard} />{/if}
<button
  type="button"
  class="week-entry w-full text-left pointer"
  class:compact
  class:past
  use:click={onPlay}
  on:contextmenu={onDetails}
>
  {#if !compact}
    {#if entry.cover}
      <img class="cover" src={entry.cover} alt="" loading="lazy" />
    {:else}
      <div class="cover cover-empty" aria-hidden="true"></div>
    {/if}
  {/if}
  <div class="body">
    <div class="meta">
      <span class="clock">{entry.clock}</span>
      <span class="ep">EP {entry.episode}</span>
    </div>
    <div class="title">{entry.title}</div>
    {#if countdown && !compact}
      <div class="countdown">{countdown}</div>
    {/if}
  </div>
</button>

<style>
  .week-entry {
    position: relative;
    display: flex;
    align-items: stretch;
    gap: 1rem;
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    margin: 0 0 0.85rem;
    padding: 0.85rem;
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 0.65rem;
    background: rgba(28, 30, 38, 0.95);
    box-shadow:
      0 1px 0 rgba(255, 255, 255, 0.06) inset,
      0 4px 16px rgba(0, 0, 0, 0.4);
    color: inherit;
    cursor: pointer;
    overflow: visible;
    transition: background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease, transform 0.15s ease;
  }
  .week-entry:hover {
    z-index: 2;
    background: rgba(40, 44, 56, 0.98);
    border-color: rgba(255, 255, 255, 0.28);
    box-shadow:
      0 1px 0 rgba(255, 255, 255, 0.08) inset,
      0 8px 22px rgba(0, 0, 0, 0.5);
    transform: translateY(-2px);
  }
  .week-entry:hover .cover {
    transform: scale(1.04);
  }
  .week-entry:hover .title {
    color: #fff;
  }
  .week-entry.past {
    opacity: 0.58;
  }
  .week-entry.past:hover {
    opacity: 0.9;
  }
  .week-entry.compact {
    padding: 0.45rem 0.55rem;
    margin-bottom: 0;
    gap: 0.55rem;
    box-shadow: none;
  }

  .cover {
    flex: 0 0 auto;
    width: 7.2rem;
    height: 10.2rem;
    border-radius: 0.45rem;
    object-fit: cover;
    background: rgba(255, 255, 255, 0.06);
    box-shadow: 0 3px 10px rgba(0, 0, 0, 0.55);
    transition: transform 0.15s ease;
  }
  .cover-empty {
    display: block;
  }

  .body {
    flex: 1 1 0;
    min-width: 0;
    max-width: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin-bottom: 0.45rem;
  }

  .clock {
    font-size: 1.55rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.02em;
    color: #fff;
    line-height: 1.2;
  }

  .ep {
    flex-shrink: 0;
    font-size: 1.2rem;
    font-weight: 700;
    line-height: 1.25;
    padding: 0.15rem 0.5rem;
    border-radius: 0.35rem;
    color: rgba(255, 255, 255, 0.75);
    background: rgba(0, 0, 0, 0.45);
    border: 1px solid rgba(255, 255, 255, 0.1);
  }

  .title {
    flex: 1 1 auto;
    min-width: 0;
    max-width: 100%;
    font-size: 1.55rem;
    font-weight: 700;
    line-height: 1.28;
    color: rgba(255, 255, 255, 0.96);
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    overflow: hidden;
    word-break: break-word;
    overflow-wrap: anywhere;
    hyphens: auto;
  }

  .countdown {
    margin-top: 0.5rem;
    font-size: 1.2rem;
    line-height: 1.25;
    color: rgba(255, 255, 255, 0.48);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
</style>
