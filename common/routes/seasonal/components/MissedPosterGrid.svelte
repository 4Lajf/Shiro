<script>
  import { tick } from 'svelte'
  import MissedPosterCard from './MissedPosterCard.svelte'
  import { dragScroll } from '@/modules/lib/click.js'

  /** @type {import('@/modules/seasonal/types.js').MissedCard[]} */
  export let cards = []
  /** @type {'show' | 'episode'} */
  export let previewMode = 'show'
  /** True when rendering Continue Watching cards so tapping resumes the episode directly. */
  export let continueWatching = false
  /**
   * One row that scrolls sideways, as Home's own rows (owner 2026-11-10: "yeah do that"), instead of a grid of every card: a list of
   * 107 shows pushed the rest of Home fourteen rows down. Only the cards near the visible part are built; more as the row is scrolled.
   */
  export let row = false

  const CARD_REM = 20 // a card and its side padding
  const EXTRA = 4
  let scroller
  let limit = 12
  function perView () {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
    return Math.max(1, Math.floor((scroller?.clientWidth || window.innerWidth) / (CARD_REM * rem)))
  }
  function grow () {
    if (!row || !scroller) return
    const threshold = Math.max(scroller.clientWidth * 1.5, 900)
    const nearEnd = scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft < threshold
    if (nearEnd && limit < cards.length) limit = Math.min(cards.length, limit + perView() + EXTRA)
  }
  function loadAheadOfFocus (e) {
    if (!row || !scroller || limit >= cards.length) return
    const children = scroller.children
    if (!children?.length) return
    let at = -1
    for (let i = 0; i < children.length; i++) {
      if (children[i].contains(/** @type {Node} */ (e.target))) { at = i; break }
    }
    if (at >= 0 && (at >= children.length - 4 || (scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft) < Math.max(scroller.clientWidth * 1.5, 900))) {
      limit = Math.min(cards.length, limit + perView() + EXTRA)
      tick().then(() => {
        const active = document.activeElement
        if (!scroller || !active || !scroller.contains(active)) return
        const cl = document.documentElement?.classList
        if (!cl?.contains('tv') && !cl?.contains('gamepad-nav')) return
        const card = active.closest?.('.small-card-ct, .seasonal-card-ct') ?? active
        const rowRect = scroller.getBoundingClientRect()
        const cardRect = card.getBoundingClientRect()
        const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth)
        const anchorX = Math.max(24, Math.round(rowRect.width * 0.04))
        if (cardRect.right > rowRect.right - 90 && maxLeft > scroller.scrollLeft + 2) {
          const desired = Math.min(maxLeft, Math.max(0, scroller.scrollLeft + (cardRect.left - (rowRect.left + anchorX))))
          scroller.scrollTo({ left: desired, behavior: 'smooth' })
        }
      })
    }
  }
  function fit (node) {
    scroller = node
    limit = Math.max(limit, perView() + EXTRA)
    return { destroy () { scroller = null } }
  }
  /** Moves the row one screen; at either end it goes round to the other, as Home's rows do. */
  export function scroll (direction) {
    if (!scroller) return
    const max = scroller.scrollWidth - scroller.clientWidth
    if (direction === 'right' && scroller.scrollLeft + 2 >= max && limit >= cards.length) return scroller.scrollTo({ left: 0, behavior: 'smooth' })
    if (direction === 'left' && scroller.scrollLeft <= 0) {
      limit = cards.length
      return setTimeout(() => scroller?.scrollTo({ left: scroller.scrollWidth - scroller.clientWidth, behavior: 'smooth' }))
    }
    limit = Math.min(cards.length, limit + perView() + EXTRA)
    setTimeout(() => scroller?.scrollBy({ left: direction === 'right' ? scroller.clientWidth : -scroller.clientWidth, behavior: 'smooth' }))
  }
  $: shown = row ? cards.slice(0, limit) : cards
</script>

{#if cards.length}
  {#if row}
    <div class="position-relative">
      <div class="seasonal-gallery seasonal-row tv-carousel-row d-flex flex-row justify-content-start pl-15 pl-sm-10 pl-md-0" use:fit use:dragScroll on:scroll={grow} on:focusin={loadAheadOfFocus}>
        {#each shown as card (`${card.media.id}-${card.nextEpisode ?? card.upcomingEpisode ?? 'x'}-${previewMode}`)}
          <MissedPosterCard {card} {previewMode} {continueWatching} />
        {/each}
      </div>
    </div>
  {:else}
    <div class="seasonal-grid">
      {#each cards as card (`${card.media.id}-${card.nextEpisode ?? card.upcomingEpisode ?? 'x'}-${previewMode}`)}
        <MissedPosterCard {card} {previewMode} {continueWatching} />
      {/each}
    </div>
  {/if}
{/if}

<style>
  .seasonal-gallery {
    margin: 0 -0.5rem;
  }
  .seasonal-gallery :global(.item.small-card) {
    width: 19rem !important;
  }
  .seasonal-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 17.5rem), 1fr));
    column-gap: 1.4rem;
    row-gap: 1.4rem;
    padding-top: 0.6rem;
  }
  .seasonal-grid :global(.seasonal-card-ct) {
    width: 100%;
    min-width: 0;
    padding: 0 !important;
  }
  .seasonal-grid :global(.item.small-card) {
    width: 100% !important;
    max-width: none !important;
  }
  /* The look of Home's own rows (HomeSection.svelte): no scrollbar, cards in one line, the row's end fading out. */
  .seasonal-row {
    overflow-x: scroll;
    cursor: grab;
  }
  :global(:root.tv) .seasonal-row::after {
    z-index: 10;
  }
  :global(:root.tv) .seasonal-grid {
    padding: 2rem 1.8rem 5rem;
    column-gap: 2rem;
    row-gap: 2.2rem;
  }
  .seasonal-row > :global(*) {
    flex-shrink: 0;
  }
  .seasonal-row::-webkit-scrollbar {
    display: none;
  }
  .seasonal-row::after {
    content: '';
    position: absolute;
    right: -0.5rem;
    top: 0;
    bottom: 0;
    width: 8.5rem;
    z-index: 30;
    background: var(--section-end-gradient);
    pointer-events: none;
  }
  :global(:root.phone) .seasonal-gallery {
    margin: 0 -14px;
    padding-left: 9px !important;
    padding-right: 14px !important;
  }
  :global(:root.phone) .seasonal-gallery :global(.item.small-card) {
    width: 132px !important;
  }
  :global(:root.phone) .seasonal-row::after {
    right: -14px;
    width: 36px;
  }
  :global(:root.phone) .seasonal-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    column-gap: 10px;
    row-gap: 12px;
  }
</style>
