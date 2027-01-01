<!-- The card that counts down to the next episode. -->
<script>
  import { lastEpisodePlaying } from '@/modules/anime/joinedFile.js'
  import { popoverPop } from '@/modules/motion.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { Play } from 'lucide-svelte'
  import { cutText } from '@/modules/lib/cutText.js'

  export let media
  /** What AniZip has of the show's episodes, by number. @type {Record<string, any>} */
  export let drawerEpMeta = {}
  export let paused = false
  /** A "Skip opening" button is shown too: the card stays above it. */
  export let currentSkippable = null
  export let immersed = false
  export let upNextCountdown = 0
  export let upNextTotal = 0
  /** @type {() => void} */
  export let cancelUpNext
  /** @type {() => void} */
  export let playNext

  $: nextEpNum = media?.episode != null ? Number(lastEpisodePlaying(media)) + 1 : null
  $: nextThumb = (nextEpNum != null && (drawerEpMeta?.[nextEpNum]?.image || drawerEpMeta?.[String(nextEpNum)]?.image)) || media?.media?.bannerImage || media?.media?.coverImage?.large || media?.media?.coverImage?.medium || ''
</script>

<div
  class='up-next-card position-absolute z-50 d-flex flex-column'
  class:up-next-paused={paused}
  class:up-next-above-skip={Boolean(currentSkippable)}
  class:up-next-immersed={immersed}
  in:popoverPop|global={{ duration: 200, y: 12 }}
  out:popoverPop|global={{ duration: 150, y: 12, out: true }}
  role='dialog'
  aria-label='Up Next'
>
  <div class='up-next-body d-flex align-items-center'>
    {#if nextThumb}
      <img class='up-next-thumb flex-shrink-0' src={nextThumb} alt='' aria-hidden='true' />
    {/if}
    <div class='up-next-head d-flex flex-column flex-1 mw-0'>
      <div class='up-next-eyebrow'>Next episode in <strong class='up-next-sec'>{upNextCountdown}s</strong></div>
      <div class='up-next-title text-white text-truncate' use:cutText={'.up-next-card'}>
        {media?.title || media?.media?.title?.userPreferred || 'Next Episode'}
      </div>
      {#if nextEpNum != null}
        <div class='up-next-ep text-truncate'>Episode {nextEpNum}{#if drawerEpMeta?.[nextEpNum]?.title?.en} · {drawerEpMeta[nextEpNum].title.en}{/if}</div>
      {/if}
    </div>
  </div>
  <div class='up-next-actions d-flex align-items-center'>
    {#if SUPPORTS.isTV}
      <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm up-next-btn-cancel' data-dpad-entry='' on:click|stopPropagation={cancelUpNext}>
        <span>Stay</span>
      </button>
      <button type='button' class='ui-btn ui-btn-primary ui-btn-sm up-next-btn-primary' on:click|stopPropagation={() => playNext()}>
        <Play size='1.35rem' fill='currentColor' /><span>Play Now</span>
      </button>
    {:else}
      <button type='button' class='ui-btn ui-btn-primary ui-btn-sm up-next-btn-primary' on:click|stopPropagation={() => playNext()}>
        <Play size='1.35rem' fill='currentColor' /><span>Play Now</span><kbd class='up-next-kbd' aria-hidden='true'>Enter</kbd>
      </button>
      <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm up-next-btn-cancel' on:click|stopPropagation={cancelUpNext}>
        <span>Stay</span><kbd class='up-next-kbd' aria-hidden='true'>Esc</kbd>
      </button>
    {/if}
  </div>
  <div class='up-next-track' aria-hidden='true'>
    <div
      class='up-next-fill'
      style={`transform: scaleX(${upNextTotal > 0 ? Math.max(0, Math.min(1, upNextCountdown / upNextTotal)) : 0})`}
    ></div>
  </div>
</div>

<style>
  :global(:root.phone:not(.tv)) .up-next-card {
    padding-top: max(12px, var(--safe-area-top, 0px));
    padding-bottom: max(12px, var(--safe-area-bottom, 0px));
    padding-left: max(12px, var(--safe-area-left, 0px));
    padding-right: max(12px, var(--safe-area-right, 0px));
  }
  :global(:root.phone:not(.tv)) .up-next-card .ui-btn-sm {
    min-height: 36px;
    min-width: 36px;
  }
  .up-next-card {
    bottom: 2.2rem;
    right: 2.4rem;
    gap: 1rem;
    width: min(35rem, calc(100% - 4rem));
    background: var(--dark-color-light);
    border: 1px solid hsla(var(--white-color-hsl), 0.12);
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 1.2rem 1.35rem 1.45rem;
    overflow: hidden;
    font-variant-numeric: tabular-nums;
    box-shadow: 0 12px 32px hsla(var(--black-color-hsl), 0.62);
  }
  .up-next-card.up-next-above-skip {
    bottom: 6.6rem;
  }
  :global(:root.tv) .up-next-card {
    right: 5rem;
    bottom: 3.2rem;
    width: min(40rem, calc(100% - 10rem));
    padding: 1.4rem 1.6rem 1.7rem;
  }
  :global(:root.tv) .up-next-card.up-next-above-skip {
    bottom: 9.2rem;
  }
  .up-next-body {
    gap: 1.1rem;
    min-width: 0;
  }
  .up-next-thumb {
    width: 8.8rem;
    height: 5.2rem;
    object-fit: cover;
    border-radius: var(--media-radius, 0px);
    background: var(--dark-color);
  }
  .up-next-head {
    gap: 0.2rem;
    min-width: 0;
  }
  .up-next-eyebrow {
    color: var(--dm-muted-text-color);
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1.25;
  }
  .up-next-sec {
    color: hsl(var(--white-color-hsl));
    font-weight: 700;
  }
  .up-next-title {
    font-size: 1.45rem;
    font-weight: 700;
    line-height: 1.28;
  }
  .up-next-ep {
    color: hsla(var(--white-color-hsl), 0.72);
    font-size: 1.22rem;
    font-weight: 500;
    line-height: 1.25;
  }
  .up-next-actions {
    gap: 0.75rem;
  }
  .up-next-btn-primary {
    flex: 1 1 auto;
    --ui-btn-font-weight: 700;
  }
  .up-next-btn-cancel {
    flex: 1 1 auto;
  }
  .up-next-kbd {
    margin-left: 0.55rem;
    padding: 0.2rem 0.45rem;
    border-radius: 0.25rem;
    font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace;
    font-size: 1.05rem;
    font-weight: 600;
    line-height: 1;
  }
  .up-next-btn-primary .up-next-kbd {
    background: hsla(var(--black-color-hsl), 0.14);
    color: inherit;
  }
  .up-next-btn-cancel .up-next-kbd {
    background: hsla(var(--white-color-hsl), 0.1);
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .up-next-track {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    height: 3px;
    background: hsla(var(--white-color-hsl), 0.12);
  }
  .up-next-fill {
    width: 100%;
    height: 100%;
    background: var(--accent-color);
    transform-origin: left center;
    transition: transform 0.95s linear;
  }
  .up-next-paused .up-next-fill {
    transition: none;
  }
  @media (pointer: coarse) {
    .up-next-kbd {
      display: none;
    }
  }
  :global(:root.tv) .up-next-kbd,
  :global(:root.gamepad-nav) .up-next-kbd,
  :global(:root.phone) .up-next-kbd {
    display: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .up-next-fill {
      transition: none;
    }
  }
</style>
