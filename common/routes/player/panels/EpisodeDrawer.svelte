<!-- The list of episodes and chapters at the side of the player. -->
<script>
  import { scrimFade, drawerSlide } from '@/modules/motion.js'
  import { toTS } from '@/modules/util.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { X, Play, Check } from 'lucide-svelte'
  import { cutText } from '@/modules/lib/cutText.js'

  export let media
  /** 'episodes' or 'chapters' */
  export let drawerTab = 'episodes'
  /** @type {any[]} */
  export let drawerEpisodes = []
  /** @type {Array<{ index: number, title: string, startSec: number }>} */
  export let orderedChapters = []
  export let activeChapterIndex = -1
  export let isFullscreen = false
  /** @type {() => void} */
  export let closeEpisodeDrawer
  /** @type {(item: any) => void} */
  export let selectDrawerEpisode
  /** @type {(seconds: number, mode?: string) => void} */
  export let seekTo
  /** @type {(text: string) => void} */
  export let showGestureOsd
</script>

<!-- svelte-ignore a11y-click-events-have-key-events a11y-no-noninteractive-element-interactions -->
<div class='episode-drawer-backdrop position-absolute z-50 d-flex justify-content-end' in:scrimFade|global={{ duration: 180 }} out:scrimFade|global={{ duration: 150 }} role='dialog' aria-modal='true' aria-label={drawerTab === 'chapters' ? 'Chapters' : 'Episodes'} on:click|self={closeEpisodeDrawer}>
  <div class='episode-drawer d-flex flex-column' class:drawer-windowed={!isFullscreen && !SUPPORTS.isAndroid} in:drawerSlide|global={{ side: 'right', duration: 260 }} out:drawerSlide|global={{ side: 'right', duration: 200, out: true }}>
    <div class='episode-drawer-head d-flex align-items-center justify-content-between pb-10 mb-10'>
      <div class='mw-0'>
        <strong class='font-size-16 text-white d-block text-truncate'><span class='d-block text-truncate' use:cutText>{media?.title || media?.media?.title?.userPreferred || (drawerTab === 'chapters' ? 'Chapters' : 'Episodes')}</span></strong>
        <span class='font-size-12 text-muted'>
          {#if drawerTab === 'chapters'}
            {orderedChapters.length} chapter{orderedChapters.length === 1 ? '' : 's'}
          {:else}
            {drawerEpisodes.length} episode{drawerEpisodes.length === 1 ? '' : 's'}
          {/if}
        </span>
      </div>
      <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon flex-shrink-0' aria-label='Close drawer' on:click={closeEpisodeDrawer}>
        <X size='1.7rem' strokeWidth='2.3' />
      </button>
    </div>
    {#if drawerEpisodes.length && orderedChapters.length}
      <div class='d-flex mb-10' style='gap: 0.45rem;'>
        <button type='button' class='ui-tab pl-tab-sm flex-grow-1' class:active={drawerTab === 'episodes'} on:click={() => { drawerTab = 'episodes' }}>
          Episodes ({drawerEpisodes.length})
        </button>
        <button type='button' class='ui-tab pl-tab-sm flex-grow-1' class:active={drawerTab === 'chapters'} on:click={() => { drawerTab = 'chapters' }}>
          Chapters ({orderedChapters.length})
        </button>
      </div>
    {/if}
    <div class='episode-drawer-list d-flex flex-column flex-grow-1 overflow-y-auto' style='gap: 0.55rem;'>
      {#key drawerTab}
      <div class='d-flex flex-column' style:gap='0.55rem' in:scrimFade|global={{ duration: 140 }}>
      {#if drawerTab === 'chapters' && orderedChapters.length}
        {#each orderedChapters as ch, idx (ch.index)}
          <button data-focus-tier='none'
            type='button'
            class='episode-row d-flex align-items-center justify-content-between text-left'
            class:ep-active={idx === activeChapterIndex}
            data-dpad-entry={idx === activeChapterIndex && SUPPORTS.isTV ? '' : undefined}
            on:click={() => { seekTo(ch.startSec, 'exact'); showGestureOsd(`Chapter: ${ch.title}`); closeEpisodeDrawer() }}
          >
            <div class='ep-row-main d-flex align-items-center mw-0'>
              <span class='ep-time flex-shrink-0'>{toTS(ch.startSec)}</span>
              <span class='ep-row-title text-truncate' use:cutText>{ch.title}</span>
            </div>
            {#if idx === activeChapterIndex}
              <span class='ep-state ep-state-playing flex-shrink-0' aria-label='Current chapter'>
                <Play size='1.25rem' fill='currentColor' />
              </span>
            {/if}
          </button>
        {/each}
      {:else}
        {#each drawerEpisodes as item (item.key)}
          <button data-focus-tier='none'
            type='button'
            class='episode-row ep-card-row d-flex align-items-center text-left'
            class:ep-active={item.active}
            class:ep-watched={item.watched && !item.active}
            data-dpad-entry={item.active && SUPPORTS.isTV ? '' : undefined}
            on:click={() => selectDrawerEpisode(item)}
          >
            {#if item.thumb}
              <div class='ep-thumb-wrap flex-shrink-0 position-relative'>
                <img class='ep-thumb' src={item.thumb} alt='' loading='lazy' aria-hidden='true' />
                <span class='ep-thumb-num'>{item.ep}</span>
              </div>
            {:else}
              <span class='ep-num flex-shrink-0'>{item.ep}</span>
            {/if}
            <div class='ep-card-body d-flex flex-column flex-1 mw-0'>
              <span class='ep-row-title text-truncate' use:cutText>{item.title}</span>
              <div class='ep-card-sub d-flex align-items-center'>
                <span>Ep {item.ep}{#if item.durationMin} · {item.durationMin}m{/if}</span>
                {#if item.onPc}
                  <span class='ep-saved-tag'>Saved</span>
                {/if}
              </div>
            </div>
            <div class='ep-row-meta d-flex align-items-center flex-shrink-0'>
              {#if item.active}
                <span class='ep-state ep-state-playing' aria-label='Now playing'>
                  <Play size='1.25rem' fill='currentColor' />
                </span>
              {:else if item.watched}
                <span class='ep-state ep-state-watched' aria-label='Watched'>
                  <Check size='1.35rem' strokeWidth='2.4' />
                </span>
              {/if}
            </div>
          </button>
        {/each}
      {/if}
      </div>
      {/key}
    </div>
  </div>
</div>

<style>
  :global(:root.phone:not(.tv)) .episode-drawer {
    padding-top: max(12px, var(--safe-area-top, 0px));
    padding-bottom: max(12px, var(--safe-area-bottom, 0px));
    padding-left: max(12px, var(--safe-area-left, 0px));
    padding-right: max(12px, var(--safe-area-right, 0px));
  }
  :global(:root.phone:not(.tv)) .episode-row {
    min-height: 36px;
    min-width: 36px;
  }
  /* Avoid backdrop-filter blur overhead over native video surface on Android TV. */
  :global(:root.tv) .episode-drawer-backdrop {
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
  }
  :global(:root.tv) .episode-drawer-backdrop {
    background: hsla(var(--black-color-hsl), 0.7);
  }
  /* Episode drawer rows live in overflow-y-auto with zero side padding: use crisp inset white inversion with no horizontal scale. */
  :global(:root.tv) .episode-row:focus,
  :global(:root.gamepad-nav) .episode-row:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: none !important;
    transform: none !important;
  }
  :global(:root.tv) .episode-row:focus .ep-num,
  :global(:root.tv) .episode-row:focus .ep-time,
  :global(:root.tv) .episode-row:focus .ep-saved-tag,
  :global(:root.tv) .episode-row:focus .ep-state-watched,
  :global(:root.gamepad-nav) .episode-row:focus .ep-num,
  :global(:root.gamepad-nav) .episode-row:focus .ep-time,
  :global(:root.gamepad-nav) .episode-row:focus .ep-saved-tag,
  :global(:root.gamepad-nav) .episode-row:focus .ep-state-watched {
    color: var(--tv-ink-focus-muted) !important;
  }
  :global(:root.tv) .episode-row:focus .ep-state-playing,
  :global(:root.gamepad-nav) .episode-row:focus .ep-state-playing {
    color: var(--tv-ink-focus) !important;
  }
  .episode-drawer-backdrop {
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 80 !important;
    background: hsla(var(--black-color-hsl), 0.56);
    backdrop-filter: blur(4px);
  }
  .episode-drawer {
    width: min(40rem, 90vw);
    height: 100%;
    background: var(--dark-color-light);
    border-left: 1px solid hsla(var(--white-color-hsl), 0.1);
    padding: 1.4rem;
    font-variant-numeric: tabular-nums;
    box-shadow: -12px 0 36px hsla(var(--black-color-hsl), 0.6);
  }
  /* Keep drawer header cleanly below the desktop Windows titlebar (-, [], X) when not fullscreen. */
  .episode-drawer.drawer-windowed {
    padding-top: calc(var(--titlebar-clearance, 3.6rem) + 0.8rem);
  }
  .episode-row.ep-card-row {
    padding: 0.55rem 0.85rem 0.55rem 0.55rem;
    gap: 0.9rem;
  }
  .ep-thumb-wrap {
    width: 9.2rem;
    height: 5.2rem;
    overflow: hidden;
    border-radius: var(--media-radius, 0px);
    background: var(--dark-color);
  }
  .ep-thumb {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .ep-thumb-num {
    position: absolute;
    left: 0.35rem;
    bottom: 0.35rem;
    padding: 0.12rem 0.45rem;
    border-radius: 0.25rem;
    background: hsla(var(--dark-color-hsl), 0.86);
    color: hsl(var(--white-color-hsl));
    font-size: 1.05rem;
    font-weight: 700;
    line-height: 1.15;
  }
  .ep-card-body {
    gap: 0.25rem;
  }
  .ep-card-sub {
    gap: 0.6rem;
    font-size: 1.15rem;
    color: var(--ink-muted);
  }
  .episode-drawer-list {
    overscroll-behavior: contain;
    touch-action: pan-y;
    -webkit-overflow-scrolling: touch;
  }
  .episode-drawer-head {
    border-bottom: 1px solid hsla(var(--white-color-hsl), 0.08);
    font-variant-numeric: tabular-nums;
  }
  .episode-row {
    width: 100%;
    padding: 0.72rem 0.95rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.92);
    cursor: pointer;
    gap: 0.75rem;
    transition: background-color 0.14s ease, opacity 0.14s ease;
  }
  .episode-row.ep-watched {
    opacity: 0.62;
  }
  @media (hover: hover) {
    .episode-row:hover {
      background: var(--gray-color-light);
      opacity: 1;
      outline: none;
    }
  }
  .episode-row:focus-visible {
    background: var(--gray-color-light);
    opacity: 1;
    outline: none;
  }
  .episode-row.ep-active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
    opacity: 1;
  }
  .ep-row-main {
    gap: 0.8rem;
  }
  .ep-row-title {
    font-size: 1.32rem;
    font-weight: 500;
    line-height: 1.3;
  }
  .episode-row.ep-active .ep-row-title {
    font-weight: 600;
  }
  .ep-num {
    font-size: 1.2rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.52);
    min-width: 2.1rem;
    text-align: center;
  }
  .episode-row.ep-active .ep-num {
    color: hsla(var(--white-color-hsl), 0.88);
  }
  .ep-time {
    font-size: 1.18rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.55);
    min-width: 3.8rem;
  }
  .ep-row-meta {
    gap: 0.55rem;
  }
  .ep-saved-tag {
    font-size: 1.1rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.58);
  }
  .ep-state {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.8rem;
    height: 1.8rem;
  }
  .ep-state-playing {
    color: hsl(var(--white-color-hsl));
  }
  .ep-state-watched {
    color: hsla(var(--white-color-hsl), 0.5);
  }
</style>
