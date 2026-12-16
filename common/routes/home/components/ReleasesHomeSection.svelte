<script>
  import Card from '@/components/cards/Card.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import { loadFailed } from '@/modules/notFinal.js'
  import { page } from '@/modules/navigation.js'
  import { search } from '@/modules/sections.js'
  import { click, dragScroll } from '@/modules/lib/click.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { settings } from '@/modules/settings.js'
  import {
    CAROUSEL_LOADABLE_LENGTH as loadableLength,
    CAROUSEL_FAKE_CARDS as fakecards,
    initialCarouselPreviewLength,
    createCarouselController
  } from '@/modules/homeCarousel.js'
  import { onMount, onDestroy } from 'svelte'
  import { ChevronLeft, ChevronRight } from 'lucide-svelte'

  export let subSection
  export let dubSection
  export let index = 0

  // Follows the Audio choice of Quick settings (Prefer dubs) across PC, TV, and phone, updating immediately when switched.
  /** @type {'sub' | 'dub'} */
  let mode = $settings.preferDubs ? 'dub' : 'sub'
  $: setMode($settings.preferDubs ? 'dub' : 'sub')

  $: activeSection = mode === 'dub' ? dubSection : subSection
  $: preview = activeSection.preview

  let previewLength = initialCarouselPreviewLength(36 + 5)
  let sectionVisible = index < 5
  let visibleLength = 0

  async function ensureLoaded (section) {
    if (!section) return
    if (!section.preview.value || await loadFailed(section.preview.value)) {
      section.preview.value = section.load(1, loadableLength, { ...section.variables, homeRow: true })
    }
  }

  function deferredLoad (element) {
    const observer = new IntersectionObserver(async ([entry]) => {
      if (entry.isIntersecting) {
        sectionVisible = true
        observer.unobserve(element)
        ensureLoaded(activeSection)
      }
    }, { threshold: 0, rootMargin: '500px' })
    observer.observe(element)
    return { destroy () { observer.disconnect() } }
  }

  /** @param {'sub' | 'dub'} next */
  function setMode (next) {
    if (mode === next) return
    mode = next
    visibleLength = 0
    if (scrollContainer) scrollContainer.scrollLeft = 0
    if (sectionVisible) ensureLoaded(next === 'dub' ? dubSection : subSection)
  }

  function openFull () {
    $search = { ...activeSection.variables, load: activeSection.load, title: activeSection.title, clearNext: true }
    page.navigateTo(page.SEARCH)
  }

  let scrollContainer
  const carousel = createCarouselController({
    getContainer: () => scrollContainer,
    getPreviewLength: () => previewLength,
    setPreviewLength: (v) => { previewLength = v },
    getVisibleLength: () => visibleLength,
    setVisibleLength: (v) => { visibleLength = v },
    itemSelector: '.episode-card'
  })
  const { scrollCarousel, handleScroll, loadAheadOfFocus, trackSectionWidth } = carousel

  onMount(() => {
    scrollContainer?.addEventListener('scroll', handleScroll, { passive: true })
  })
  onDestroy(() => {
    carousel.destroy()
    scrollContainer?.removeEventListener('scroll', handleScroll)
  })
</script>

<span class='d-flex px-20 align-items-center text-decoration-none release-head' use:deferredLoad on:focusin={() => { sectionVisible = true; ensureLoaded(activeSection) }}>
  <button data-focus-tier='pill' type='button' class='title-btn font-scale-24 font-weight-semi-bold glow text-muted pointer' use:click={openFull}>
    New episodes
  </button>
  <div class='release-carousel-arrow ml-auto pr-5 pl-5 font-size-12 glow text-muted pointer btn d-none align-items-center justify-content-center' class:d-flex={!SUPPORTS.isAndroid && !$phoneLayout} aria-hidden='true' use:click={() => scrollCarousel('left')}><ChevronLeft strokeWidth='3' size='2rem' /></div>
  <div class='release-carousel-arrow pr-5 pl-5 ml-10 font-size-12 glow text-muted pointer btn d-none align-items-center justify-content-center' class:d-flex={!SUPPORTS.isAndroid && !$phoneLayout} aria-hidden='true' use:click={() => scrollCarousel('right')}><ChevronRight strokeWidth='3' size='2rem' /></div>
</span>

<div class='position-relative isRSS'>
  <div class='pb-10 w-full d-flex flex-row justify-content-start gallery tv-carousel-row' use:dragScroll use:trackSectionWidth bind:this={scrollContainer} on:focusin={loadAheadOfFocus}>
    {#key mode}
      {#if ($preview || fakecards)[0]}
        <Card card={($preview || fakecards)[0]} variables={{ ...activeSection.variables, section: true }} defaultType='episode' />
      {/if}
      {#if sectionVisible}
        {#each ($preview || fakecards).slice(1, visibleLength || previewLength) as card}
          <Card {card} variables={{ ...activeSection.variables, section: true }} defaultType='episode' />
        {/each}
      {/if}
      {#if $preview?.length}
        <ErrorCard promise={$preview[0].data} />
      {/if}
    {/key}
  </div>
</div>

<style>
  .release-head {
    gap: 0.4rem;
  }
  .title-btn {
    border: 0;
    padding: 0;
    background: transparent;
    text-align: left;
    line-height: 1.2;
    scale: 1 !important;
    transform: none !important;
  }
  @media (pointer: coarse) {
    /* The "New episodes" heading takes a finger-sized press: it was 19 pixels tall. The extra height is pulled back, so the row
       does not move (review of 4 Dec). */
    .title-btn {
      padding: 0.8rem 0;
      margin: -0.8rem 0;
      position: relative;
    }
    .title-btn::after {
      content: '';
      position: absolute;
      left: 0;
      right: 0;
      top: 50%;
      min-height: 100%;
      height: var(--button-height);
      transform: translateY(-50%);
    }
  }
  :global(:root.tv) .title-btn {
    border-radius: 0.65rem;
    padding: 0.3rem 0.9rem;
    margin: -0.3rem -0.9rem;
    transition: background-color 120ms ease, color 120ms ease;
  }
  :global(:root.tv) .title-btn:focus,
  :global(:root.gamepad-nav) .title-btn:focus {
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.phone) .release-head {
    padding-inline: 14px !important;
    margin-bottom: 4px;
    gap: 8px;
  }
  :global(:root.phone) .title-btn {
    position: relative;
    font-size: 16px !important;
    line-height: 22px;
    color: hsla(var(--white-color-hsl), 0.92) !important;
    padding: 0 !important;
    margin: 0 !important;
  }
  :global(:root.phone) .title-btn::after {
    content: '';
    position: absolute;
    top: -8px;
    right: -6px;
    bottom: -8px;
    left: -6px;
  }
  :global(:root.phone) .release-carousel-arrow {
    display: none !important;
  }
  :global(:root.phone) .gallery {
    min-height: 0;
    padding-left: 9px !important;
    padding-right: 14px !important;
    padding-bottom: 0 !important;
  }
  :global(:root.phone) .gallery::after {
    width: 36px;
  }
  .btn {
    border-radius: var(--base-border-radius, 0.4rem);
  }
  @media (hover: hover) and (pointer: fine) {
    .glow:hover {
      color: var(--dm-link-text-color-hover) !important;
    }
  }
  .gallery::after {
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
  }
  :global(:root.tv) .gallery::after {
    top: 2.6rem !important;
    bottom: 4rem !important;
    height: auto !important;
    z-index: 10;
  }
  .gallery::-webkit-scrollbar {
    display: none;
  }
</style>
