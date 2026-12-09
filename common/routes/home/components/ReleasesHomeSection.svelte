<script context='module'>
  const STORAGE_KEY = 'shiru:homeReleasesMode'
  const defaultLength = 15
  // Two cards past the screen edge are ready, so a TV remote moving right always finds the next card (review of 4 Dec).
  const overflowLength = 2
  const loadableLength = 50
  const fakecards = Array.from({ length: loadableLength }, () => ({ data: new Promise(() => {}) }))

  /** @param {boolean} preferDubs @returns {'sub' | 'dub'} */
  function readSavedMode (preferDubs) {
    try {
      const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
      if (saved === 'sub' || saved === 'dub') return saved
    } catch {}
    return preferDubs ? 'dub' : 'sub'
  }

  /** @param {'sub' | 'dub'} mode */
  function saveMode (mode) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, mode)
    } catch {}
  }
</script>

<script>
  import Card from '@/components/cards/Card.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import { loadFailed } from '@/modules/notFinal.js'
  import { page } from '@/modules/navigation.js'
  import { search } from '@/modules/sections.js'
  import { click, dragScroll } from '@/modules/lib/click.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { settings } from '@/modules/settings.js'
  import { resizeObserver, baseFontSize } from '@/modules/util.js'
  import { onMount, onDestroy } from 'svelte'
  import { ChevronLeft, ChevronRight } from 'lucide-svelte'

  export let subSection
  export let dubSection
  export let index = 0

  // A phone has no switch beside the heading: the row follows the Audio choice of More's quick settings (Prefer dubs), and changes
  // with it at once. Elsewhere the switch beside the heading keeps its own saved pick.
  /** @type {'sub' | 'dub'} */
  let mode = SUPPORTS.isPhone ? ($settings.preferDubs ? 'dub' : 'sub') : readSavedMode(!!$settings.preferDubs)
  $: if (SUPPORTS.isPhone) setMode($settings.preferDubs ? 'dub' : 'sub', false)

  $: activeSection = mode === 'dub' ? dubSection : subSection
  $: preview = activeSection.preview

  const containerWidth = window.innerWidth / baseFontSize.value
  const cardWidth = 36 + 5
  let previewLength = Math.floor(containerWidth / cardWidth) + overflowLength || defaultLength
  let sectionVisible = index < 5
  let visibleLength = 0

  async function ensureLoaded (section) {
    if (!section) return
    if (!section.preview.value || await loadFailed(section.preview.value)) {
      section.preview.value = section.load(1, loadableLength, { ...section.variables })
    }
  }

  function deferredLoad (element) {
    const observer = new IntersectionObserver(async ([entry]) => {
      if (entry.isIntersecting) {
        sectionVisible = true
        observer.unobserve(element)
        ensureLoaded(activeSection)
      }
    }, { threshold: 0, rootMargin: '200px' })
    observer.observe(element)
    return { destroy () { observer.unobserve(element) } }
  }

  /**
   * @param {'sub' | 'dub'} next
   * @param {boolean} [remember] Keep it as this row's own pick.
   */
  function setMode (next, remember = true) {
    if (mode === next) return
    mode = next
    if (remember) saveMode(next)
    visibleLength = 0
    if (scrollContainer) scrollContainer.scrollLeft = 0
    if (sectionVisible) ensureLoaded(next === 'dub' ? dubSection : subSection)
  }

  function openFull () {
    $search = { ...activeSection.variables, load: activeSection.load, title: activeSection.title, clearNext: true }
    page.navigateTo(page.SEARCH)
  }

  let activeScroll = false
  function scrolling (duration = 1000) {
    activeScroll = true
    setTimeout(() => { activeScroll = false }, duration)
  }

  let scrollContainer
  function scrollCarousel (direction) {
    if (activeScroll || !scrollContainer) return
    if (direction === 'right' && (scrollContainer.scrollLeft + 2) >= (scrollContainer.scrollWidth - scrollContainer.clientWidth)) {
      scrolling()
      scrollContainer.scrollTo({ left: 0, behavior: 'smooth' })
    } else if (direction === 'left' && scrollContainer.scrollLeft <= 0) {
      visibleLength = loadableLength
      setTimeout(() => {
        scrolling()
        scrollContainer?.scrollTo({ left: scrollContainer.scrollWidth - scrollContainer.clientWidth, behavior: 'smooth' })
      })
    } else {
      visibleLength = Math.min((visibleLength || previewLength) + previewLength, loadableLength)
      setTimeout(() => {
        scrolling(500)
        const scrollAmount = scrollContainer.offsetWidth
        scrollContainer?.scrollBy({ left: direction === 'right' ? scrollAmount : -scrollAmount, behavior: 'smooth' })
      })
    }
  }

  // More cards are added while less than one screen of the row is left, not only at its very end, so the next card is already
  // there when the row reaches it (review of 4 Dec).
  function handleScroll () {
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
      const cardItem = node.querySelector('.episode-card')
      if (cardItem?.offsetWidth) previewLength = (Math.floor(node.offsetWidth / cardItem.offsetWidth) || defaultLength) + overflowLength
    }, 15)
  })

  onMount(() => {
    scrollContainer?.addEventListener('scroll', handleScroll, { passive: true })
  })
  onDestroy(() => {
    scrollContainer?.removeEventListener('scroll', handleScroll)
  })
</script>

<span class='d-flex px-20 align-items-center text-decoration-none release-head' use:deferredLoad>
  <button type='button' class='title-btn font-scale-24 font-weight-semi-bold glow text-muted pointer' use:click={openFull}>
    New episodes
  </button>
  {#if !SUPPORTS.isPhone}
    <div class='release-switch d-inline-flex align-items-center ml-15' role='tablist' aria-label='Episode audio'>
      <button
        type='button'
        role='tab'
        class='switch-opt'
        class:active={mode === 'sub'}
        aria-selected={mode === 'sub'}
        use:click={() => setMode('sub')}
      >Sub</button>
      <button
        type='button'
        role='tab'
        class='switch-opt'
        class:active={mode === 'dub'}
        aria-selected={mode === 'dub'}
        use:click={() => setMode('dub')}
      >Dub</button>
    </div>
  {/if}
  <div class='release-carousel-arrow ml-auto pr-5 pl-5 font-size-12 glow text-muted pointer btn d-none align-items-center justify-content-center' class:d-flex={!SUPPORTS.isAndroid && !SUPPORTS.isPhone} aria-hidden='true' use:click={() => scrollCarousel('left')}><ChevronLeft strokeWidth='3' size='2rem' /></div>
  <div class='release-carousel-arrow pr-5 pl-5 ml-10 font-size-12 glow text-muted pointer btn d-none align-items-center justify-content-center' class:d-flex={!SUPPORTS.isAndroid && !SUPPORTS.isPhone} aria-hidden='true' use:click={() => scrollCarousel('right')}><ChevronRight strokeWidth='3' size='2rem' /></div>
</span>

<div class='position-relative isRSS'>
  <div class='pb-10 w-full d-flex flex-row justify-content-start gallery' use:dragScroll use:trackSectionWidth bind:this={scrollContainer} on:focusin={loadAheadOfFocus}>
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
  .release-switch {
    padding: 0.2rem;
    border-radius: 0.55rem;
    background: rgba(255, 255, 255, 0.05);
    border: 0.1rem solid rgba(255, 255, 255, 0.09);
    gap: 0.2rem;
  }
  .switch-opt {
    border: 0;
    border-radius: 0.4rem;
    padding: 0.3rem 1rem;
    background: transparent;
    color: rgba(232, 232, 234, 0.65);
    font-size: 1.25rem;
    font-weight: 600;
    line-height: 1.2;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .switch-opt:hover {
    color: #fff;
  }
  /* A finger needs more than the 18 pixels the switch is tall with a mouse. */
  @media (pointer: coarse) {
    .switch-opt {
      padding: 1rem 1.4rem;
      /* At least a touch button's height: it was still 30 pixels tall on a phone (review of 3 Dec). */
      min-height: var(--button-height);
      /* Readable on a phone: Sub and Dub were 10.8 pixels (review of 4 Dec). */
      font-size: 1.35rem;
    }
    /* The "New episodes" heading takes a finger-sized press: it was 19 pixels tall. The extra height is pulled back, so the row
       does not move (review of 4 Dec). */
    .title-btn {
      padding: 0.8rem 0;
      margin: -0.8rem 0;
    }
    /* ...and at least a touch button's height: it was still 32 pixels. An unseen press area reaches past it (review of 4 Dec). */
    .title-btn {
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
  /* Sub and Dub readable from the sofa (review of 4 Dec), with Tier 2 solid-white focus pill. */
  :global(:root.tv) .switch-opt {
    font-size: 1.4rem;
    transition: transform var(--tv-in, 170ms) var(--tv-ease, ease), background-color 120ms ease, color 120ms ease;
  }
  :global(:root.tv) .switch-opt:focus {
    outline: none !important;
    box-shadow: var(--tv-shadow-pill) !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
  }
  :global(:root.tv) .title-btn {
    border-radius: 0.65rem;
    padding: 0.3rem 0.9rem;
    margin: -0.3rem -0.9rem;
    transition: background-color 120ms ease, color 120ms ease;
  }
  :global(:root.tv) .title-btn:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  @media (hover: none) and (pointer: none) {
    .switch-opt {
      font-size: 1.4rem;
    }
  }
  /* Plain lighter fill, no coloured bar or glow (R6). */
  .switch-opt.active {
    background: var(--gray-color-light, rgba(255, 255, 255, 0.14));
    color: #fff;
  }
  :global(:root.phone) .release-head {
    padding-inline: 14px !important;
    margin-bottom: 4px;
    gap: 8px;
  }
  :global(:root.phone) .title-btn {
    font-size: 16px !important;
    line-height: 22px;
    color: rgba(255, 255, 255, 0.92) !important;
    padding: 0 !important;
    margin: 0 !important;
  }
  :global(:root.phone) .title-btn::after {
    display: none;
  }
  :global(:root.phone) .release-carousel-arrow {
    display: none !important;
  }
  :global(:root.phone) .gallery {
    min-height: 0;
    padding-left: 9px !important;
    padding-right: 14px !important;
  }
  :global(:root.phone) .gallery::after {
    width: 36px;
  }
  .btn {
    border-radius: 2rem;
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
  .gallery::-webkit-scrollbar {
    display: none;
  }
</style>
