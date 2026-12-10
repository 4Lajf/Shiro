<script context='module'>
  const defaultLength = 15
  // Two cards past the screen edge are ready, so a TV remote moving right always finds the next card (review of 4 Dec).
  const overflowLength = 2
  const loadableLength = 50
  const fakecards = Array.from({ length: loadableLength }, () => ({ data: new Promise(() => {}) }))
</script>

<script>
  import Card from '@/components/cards/Card.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import { loadFailed } from '@/modules/notFinal.js'
  import { page } from '@/modules/navigation.js'
  import { search } from '@/modules/sections.js'
  import { homeRowTitle } from '@/modules/homeRowTitles.js'
  import { click, dragScroll } from '@/modules/lib/click.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { resizeObserver, baseFontSize } from '@/modules/util.js'
  import { onMount, onDestroy } from 'svelte'
  import { ChevronLeft, ChevronRight } from 'lucide-svelte'

  export let index = 0
  export let opts

  const preview = opts.preview
  const containerWidth = window.innerWidth / baseFontSize.value
  const cardWidthMap = {
    small: 19 + 5,
    episode: 36 + 5
  }
  const cardType = opts.isRSS ? 'episode' : 'small'
  const cardWidth = cardWidthMap[cardType] || cardWidthMap.small
  let previewLength = Math.floor(containerWidth / cardWidth) + overflowLength || defaultLength
  let sectionVisible = index < 5
  let visibleLength = 0

  function deferredLoad (element) {
    const observer = new IntersectionObserver(async ([entry]) => {
      if (entry.isIntersecting) {
        sectionVisible = true
        observer.disconnect()
        // A row whose load failed is asked for again when Home shows it: it said "Something went wrong." until restart (notFinal.js).
        if (!opts.preview.value || await loadFailed(opts.preview.value)) opts.preview.value = opts.load(1, loadableLength, { ...opts.variables, homeRow: true })
      }
    }, { threshold: 0, rootMargin: '200px' })
    observer.observe(element)
    return { destroy () { observer.disconnect() } }
  }

  function _click () {
    $search = { ...opts.variables, load: opts.load, title: opts.title, clearNext: true }
    page.navigateTo(page.SEARCH)
  }

  let activeScroll = false
  function scrolling(duration = 1000) {
    activeScroll = true
    setTimeout(() => activeScroll = false, duration)
  }

  let scrollContainer
  function scrollCarousel(direction) {
    if (activeScroll) return
    if (direction === 'right' && (scrollContainer.scrollLeft + 2) >= (scrollContainer.scrollWidth - scrollContainer.clientWidth)) {
      scrolling()
      scrollContainer.scrollTo({ left: 0, behavior: 'smooth' })
    } else if (direction === 'left' && scrollContainer.scrollLeft <= 0) {
      visibleLength = loadableLength
      setTimeout(() => {
        scrolling()
        scrollContainer.scrollTo({ left: (scrollContainer.scrollWidth - scrollContainer.clientWidth), behavior: 'smooth' })
      })
    } else {
      visibleLength = Math.min((visibleLength || previewLength) + previewLength, loadableLength)
      setTimeout(() => {
        scrolling(500)
        const scrollAmount = scrollContainer.offsetWidth
        scrollContainer.scrollBy({ left: direction === 'right' ? scrollAmount : -scrollAmount, behavior: 'smooth' })
      })
    }
  }

  // More cards are added while less than one screen of the row is left, not only at its very end, so the next card is already
  // there when the row reaches it (review of 4 Dec).
  function handleScroll() {
    if (scrollContainer && ((scrollContainer.scrollWidth - scrollContainer.clientWidth) - scrollContainer.scrollLeft < Math.max(100, scrollContainer.clientWidth))) {
      visibleLength = Math.min((visibleLength || previewLength) + overflowLength, loadableLength)
    }
  }
  // A keyboard or TV remote reaching one of the last two cards adds the next ones, so Right never stops at the last card shown
  // (review of 4 Dec).
  /** @param {FocusEvent} e */
  function loadAheadOfFocus (e) {
    const cards = scrollContainer?.children
    if (!cards?.length) return
    let at = -1
    for (let i = 0; i < cards.length; i++) {
      if (cards[i].contains(/** @type {Node} */ (e.target))) { at = i; break }
    }
    if (at >= 0 && at >= cards.length - 2) visibleLength = Math.min((visibleLength || previewLength) + overflowLength, loadableLength)
  }

  let timeout
  const trackSectionWidth = resizeObserver((node) => {
    clearTimeout(timeout)
    timeout = setTimeout(() => {
      const cardItem = node.querySelector('.small-card-ct, .full-card-ct, .episode-card')
      if (cardItem?.offsetWidth) previewLength = (Math.floor(node.offsetWidth / cardItem.offsetWidth) || defaultLength) + overflowLength
    }, 15)
  })

  onMount(() => {
    scrollContainer.addEventListener('scroll', handleScroll, { passive: true })
  })
  onDestroy(() => {
    clearTimeout(timeout)
    scrollContainer?.removeEventListener('scroll', handleScroll)
  })
</script>

<span class='home-section-head d-flex px-20 align-items-end text-decoration-none' use:deferredLoad>
  <div class='home-section-title font-scale-24 font-weight-semi-bold glow text-muted pointer' aria-hidden='true' use:click={_click}>{homeRowTitle(opts.title)}</div>
  <div class='home-carousel-arrow ml-auto pr-5 pl-5 font-size-12 glow text-muted pointer btn d-none align-items-center justify-content-center' class:d-flex={!SUPPORTS.isAndroid && !SUPPORTS.isPhone} aria-hidden='true' use:click={() => scrollCarousel('left')}><ChevronLeft strokeWidth='3' size='2rem' /></div>
  <div class='home-carousel-arrow pr-5 pl-5 ml-10 font-size-12 glow text-muted pointer btn d-none align-items-center justify-content-center' class:d-flex={!SUPPORTS.isAndroid && !SUPPORTS.isPhone} aria-hidden='true' use:click={() => scrollCarousel('right')}><ChevronRight strokeWidth='3' size='2rem' /></div>
</span>
<div class='position-relative' class:isRSS={opts.isRSS}>
  <div class='pb-10 w-full d-flex flex-row justify-content-start gallery {!opts.isRSS ? `pl-15 pl-sm-10 pl-md-0` : ``}' use:dragScroll use:trackSectionWidth bind:this={scrollContainer} on:focusin={loadAheadOfFocus}>
    <!-- A section whose list came back empty (the server's feed before its first release) shows no card: an undefined card
         stopped the whole app from mounting. -->
    {#if ($preview || fakecards)[0]}
      <Card card={($preview || fakecards)[0]} variables={{...opts.variables, section: true}} defaultType={cardType} />
    {/if}
    {#if sectionVisible}
      {#each ($preview || fakecards).slice(1, visibleLength || previewLength) as card}
        <Card {card} variables={{...opts.variables, section: true}} defaultType={cardType} />
      {/each}
    {/if}
    {#if $preview?.length}
      <ErrorCard promise={$preview[0].data} />
    {/if}
  </div>
</div>

<style>
  .btn {
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .gallery :global(.small-card-ct:first-child) :global(.absolute-container) {
    left: -45% !important;
  }
  .gallery :global(.small-card-ct:last-child):not(:only-child) :global(.absolute-container) {
    right: -45% !important;
  }

  @media (max-width: 768px) {
    .gallery :global(.small-card-ct:first-child) :global(.absolute-container) {
      left: -35% !important;
    }
    .gallery :global(.small-card-ct:last-child:not(:only-child)) :global(.absolute-container) {
      right: -35% !important;
    }
  }
  @media (hover: hover) and (pointer: fine) {
    .glow:hover {
      color: var(--dm-link-text-color-hover) !important;
    }
  }
  .gallery:after {
    content: '';
    position: absolute;
    right: 0;
    height: 100%;
    width: 8rem;
    z-index: 30;
    background: var(--section-end-gradient);
    pointer-events: none;
  }
  .gallery {
    overflow-x: scroll;
    flex-shrink: 0;
    min-height: 25rem;
    cursor: grab;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior-x: contain;
  }
  :global(:root.phone) .gallery:after {
    width: 3.6rem;
  }
  :global(:root.tv) .gallery {
    padding-top: 2.6rem !important;
    padding-bottom: 4rem !important;
    padding-left: 2.2rem !important;
    padding-right: var(--tv-row-edge, 10rem) !important;
    margin-top: -1.4rem;
    margin-bottom: -2.2rem;
  }
  :global(:root.tv) .gallery::after {
    top: 2.6rem !important;
    bottom: 4rem !important;
    height: auto !important;
    z-index: 10;
  }
  .gallery :global(.item.small-card) {
    width: 19rem !important;
  }
  .gallery::-webkit-scrollbar {
    display: none;
  }
  :global(:root.phone) .home-section-head {
    padding-inline: 14px !important;
    margin-bottom: 4px;
  }
  :global(:root.phone) .home-section-title {
    font-size: 16px !important;
    line-height: 22px;
    color: rgba(255, 255, 255, 0.92) !important;
  }
  :global(:root.phone) .home-carousel-arrow {
    display: none !important;
  }
  :global(:root.phone) .gallery {
    min-height: 0;
    padding-left: 9px !important;
    padding-right: 14px !important;
  }
  :global(:root.phone) .gallery:after {
    width: 36px;
  }
  :global(:root.phone) .gallery :global(.item.small-card) {
    width: 132px !important;
  }
</style>