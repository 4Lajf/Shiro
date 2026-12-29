<script>
  import Card from '@/components/cards/Card.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import { loadFailed } from '@/modules/notFinal.js'
  import { page } from '@/modules/navigation.js'
  import { search } from '@/modules/sections.js'
  import { homeRowTitle } from '@/modules/homeRowTitles.js'
  import { click, dragScroll } from '@/modules/lib/click.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import {
    CAROUSEL_LOADABLE_LENGTH as loadableLength,
    CAROUSEL_FAKE_CARDS as fakecards,
    initialCarouselPreviewLength,
    createCarouselController
  } from '@/modules/homeCarousel.js'
  import { onMount, onDestroy } from 'svelte'
  import { ChevronLeft, ChevronRight } from 'lucide-svelte'

  export let index = 0
  export let opts

  const preview = opts.preview
  const cardWidthMap = {
    small: 19 + 5,
    episode: 36 + 5
  }
  const cardType = opts.isRSS ? 'episode' : 'small'
  const cardWidth = cardWidthMap[cardType] || cardWidthMap.small
  let previewLength = initialCarouselPreviewLength(cardWidth)
  let sectionVisible = index < 5
  let visibleLength = 0

  async function ensureLoaded () {
    sectionVisible = true
    // A row whose load failed is asked for again when Home shows it: it said "Something went wrong." until restart (notFinal.js).
    if (!opts.preview.value || await loadFailed(opts.preview.value)) opts.preview.value = opts.load(1, loadableLength, { ...opts.variables, homeRow: true })
  }

  function deferredLoad (element) {
    const observer = new IntersectionObserver(async ([entry]) => {
      if (entry.isIntersecting) {
        observer.disconnect()
        await ensureLoaded()
      }
    }, { threshold: 0, rootMargin: '500px' })
    observer.observe(element)
    return { destroy () { observer.disconnect() } }
  }

  function _click () {
    $search = { ...opts.variables, load: opts.load, title: opts.title, clearNext: true }
    page.navigateTo(page.SEARCH)
  }

  let scrollContainer
  const carousel = createCarouselController({
    getContainer: () => scrollContainer,
    getPreviewLength: () => previewLength,
    setPreviewLength: (v) => { previewLength = v },
    getVisibleLength: () => visibleLength,
    setVisibleLength: (v) => { visibleLength = v }
  })
  const { scrollCarousel, handleScroll, loadAheadOfFocus, trackSectionWidth } = carousel

  onMount(() => {
    scrollContainer.addEventListener('scroll', handleScroll, { passive: true })
  })
  onDestroy(() => {
    carousel.destroy()
    scrollContainer?.removeEventListener('scroll', handleScroll)
  })
</script>

<div class='home-section-head d-flex px-20 align-items-center text-decoration-none' use:deferredLoad on:focusin={ensureLoaded}>
  <button type='button' class='home-section-title ui-btn ui-btn-ghost glow text-white' use:click={_click}>{homeRowTitle(opts.title)}</button>
  {#if !SUPPORTS.isAndroid && !$phoneLayout}
    <button type='button' tabindex='-1' aria-hidden='true' class='home-carousel-arrow ui-btn ui-btn-ghost ui-btn-icon ml-auto font-size-12 glow text-muted' on:click={() => scrollCarousel('left')}><ChevronLeft strokeWidth='3' size='2rem' /></button>
    <button type='button' tabindex='-1' aria-hidden='true' class='home-carousel-arrow ui-btn ui-btn-ghost ui-btn-icon ml-10 font-size-12 glow text-muted' on:click={() => scrollCarousel('right')}><ChevronRight strokeWidth='3' size='2rem' /></button>
  {/if}
</div>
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
  .home-section-title {
    --ui-btn-height: auto;
    --ui-btn-px: 0;
    --ui-btn-font-size: 2.2rem;
    --ui-btn-font-weight: 700;
    text-align: left;
    line-height: 1.2;
  }
  @media (max-width: 690px) {
    .home-section-title {
      --ui-btn-font-size: 1.7rem;
    }
  }
  :global(:root.tv) .home-section-title {
    --ui-btn-px: 0.9rem;
    padding-top: 0.3rem;
    padding-bottom: 0.3rem;
    margin: -0.3rem -0.9rem;
  }
  .home-carousel-arrow {
    --ui-btn-height: 3.2rem;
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
    padding-left: var(--phone-gutter, 14px) !important;
    padding-right: var(--phone-gutter, 14px) !important;
    margin-bottom: 2px;
  }
  :global(:root.phone) .home-section-title {
    position: relative;
    --ui-btn-height: var(--phone-touch-min, 36px);
    --ui-btn-px: 0;
    font-size: 16px !important;
    line-height: 22px;
    color: hsla(var(--white-color-hsl), 0.92) !important;
  }
  :global(:root.phone) .home-section-title::after {
    content: '';
    position: absolute;
    top: -4px;
    right: 0;
    bottom: -4px;
    left: 0;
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