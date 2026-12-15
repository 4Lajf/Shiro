import { resizeObserver, baseFontSize } from '@/modules/util.js'

export const CAROUSEL_DEFAULT_LENGTH = 15
// Two cards past the screen edge are ready, so a TV remote moving right always finds the next card (review of 4 Dec).
export const CAROUSEL_OVERFLOW_LENGTH = 2
export const CAROUSEL_LOADABLE_LENGTH = 50
export const CAROUSEL_FAKE_CARDS = Array.from({ length: CAROUSEL_LOADABLE_LENGTH }, () => ({ data: new Promise(() => {}) }))

/** Initial card count that fits the viewport width + overflow buffer. */
export function initialCarouselPreviewLength (cardWidthRem) {
  const containerWidth = window.innerWidth / baseFontSize.value
  return Math.floor(containerWidth / cardWidthRem) + CAROUSEL_OVERFLOW_LENGTH || CAROUSEL_DEFAULT_LENGTH
}

/**
 * Shared scroll, focus-ahead, and width-measurement controller for Home carousel rows
 * (`HomeSection.svelte` and `ReleasesHomeSection.svelte`).
 */
export function createCarouselController ({
  getContainer,
  getPreviewLength,
  setPreviewLength,
  getVisibleLength,
  setVisibleLength,
  itemSelector = '.small-card-ct, .full-card-ct, .episode-card'
}) {
  let activeScroll = false
  let scrollTimer = null
  let resizeTimer = null

  function scrolling (duration = 1000) {
    activeScroll = true
    clearTimeout(scrollTimer)
    scrollTimer = setTimeout(() => { activeScroll = false }, duration)
  }

  function scrollCarousel (direction) {
    const el = getContainer?.()
    if (activeScroll || !el) return
    if (direction === 'right' && (el.scrollLeft + 2) >= (el.scrollWidth - el.clientWidth)) {
      scrolling()
      el.scrollTo({ left: 0, behavior: 'smooth' })
    } else if (direction === 'left' && el.scrollLeft <= 0) {
      setVisibleLength(CAROUSEL_LOADABLE_LENGTH)
      setTimeout(() => {
        scrolling()
        const target = getContainer?.()
        target?.scrollTo({ left: target.scrollWidth - target.clientWidth, behavior: 'smooth' })
      })
    } else {
      const base = getVisibleLength() || getPreviewLength()
      setVisibleLength(Math.min(base + getPreviewLength(), CAROUSEL_LOADABLE_LENGTH))
      setTimeout(() => {
        scrolling(500)
        const target = getContainer?.()
        if (!target) return
        const scrollAmount = target.offsetWidth
        target.scrollBy({ left: direction === 'right' ? scrollAmount : -scrollAmount, behavior: 'smooth' })
      })
    }
  }

  // More cards are added while less than 1.5 screens of the row are left, so the next card is already ready.
  function handleScroll () {
    const el = getContainer?.()
    if (el && ((el.scrollWidth - el.clientWidth) - el.scrollLeft < Math.max(100, el.clientWidth * 1.5))) {
      const base = getVisibleLength() || getPreviewLength()
      setVisibleLength(Math.min(base + Math.max(CAROUSEL_OVERFLOW_LENGTH, 4), CAROUSEL_LOADABLE_LENGTH))
    }
  }

  // A keyboard, gamepad or TV remote reaching one of the last four cards adds the next ones so Right never stops early.
  function loadAheadOfFocus (e) {
    const cards = getContainer?.()?.children
    if (!cards?.length) return
    let at = -1
    for (let i = 0; i < cards.length; i++) {
      if (cards[i].contains(/** @type {Node} */ (e.target))) { at = i; break }
    }
    if (at >= 0 && at >= cards.length - 4) {
      const base = getVisibleLength() || getPreviewLength()
      setVisibleLength(Math.min(base + Math.max(CAROUSEL_OVERFLOW_LENGTH, 4), CAROUSEL_LOADABLE_LENGTH))
    }
  }

  const trackSectionWidth = resizeObserver((node) => {
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => {
      const cardItem = node.querySelector(itemSelector)
      if (cardItem?.offsetWidth) {
        setPreviewLength((Math.floor(node.offsetWidth / cardItem.offsetWidth) || CAROUSEL_DEFAULT_LENGTH) + CAROUSEL_OVERFLOW_LENGTH)
      }
    }, 15)
  })

  function destroy () {
    clearTimeout(scrollTimer)
    clearTimeout(resizeTimer)
  }

  return { scrollCarousel, handleScroll, loadAheadOfFocus, trackSectionWidth, destroy }
}
