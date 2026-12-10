<script>
  /**
   * Unified Home "Today + Airing next" horizontal timeline strip.
   *
   * Places every show airing today on the left, followed by a labeled arrow separator ("Airing next")
   * and the chronological timeline of upcoming airing shows on the right — in one horizontally
   * scrolling strip across all Today counts (0, 1, 10, 20+).
   *
   * Both Today and upcoming cards use the same top line layout (`previewMode="show"`) so every poster
   * aligns on the exact same vertical baseline.
   */
  import { onMount } from 'svelte'
  import { ChevronLeft, ChevronRight, CalendarDays } from 'lucide-svelte'
  import { click, dragScroll } from '@/modules/lib/click.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { humanDay } from '@/modules/humanDate.js'
  import MissedPosterCard from '@/routes/seasonal/components/MissedPosterCard.svelte'
  import SmallCardSk from '@/components/skeletons/SmallCardSk.svelte'

  /** @type {import('@/modules/seasonal/types.js').MissedCard[]} */
  export let todayCards = []
  /** @type {import('@/modules/seasonal/types.js').MissedCard[]} */
  export let airingCards = []
  /** @type {import('@/modules/seasonal/types.js').MissedCard[]} */
  export let catchUpCards = []
  /** @type {'none' | 'today-with-catchUp' | 'catchUp-with-airing'} */
  export let combineMode = 'none'
  export let dayLabel = 'Today'
  export let isToday = true
  export let todayLoading = false
  export let airingLoading = false
  export let signedIn = true
  /** @type {(() => void) | null} */
  export let onPrevDay = null
  /** @type {(() => void) | null} */
  export let onTodayClick = null
  /** @type {(() => void) | null} */
  export let onNextDay = null
  /** @type {(() => void) | null} */
  export let onContinueWatchingClick = null
  /** Bindable ref to the previous-day arrow button (for keyboard/TV focus handoff). */
  export let prevDayButton = null

  const CARD_REM = 20
  const EXTRA = 4
  const SIGNED_OUT_PAST_KEEP_MS = 60 * 60 * 1000

  /** @type {HTMLElement | null} */
  let scroller = null
  /** @type {HTMLElement | null} */
  let separatorEl = null
  /** @type {HTMLElement | null} */
  let catchUpSeparatorEl = null
  let upcomingLimit = 12
  let catchUpLimit = 12

  let nowMs = Date.now()
  onMount(() => {
    const timer = setInterval(() => { nowMs = Date.now() }, 60_000)
    return () => clearInterval(timer)
  })

  // Signed out on Today: hide episodes that aired more than an hour ago so fresh/upcoming shows get the space.
  $: visibleTodayCards = (!signedIn && isToday)
    ? (todayCards || []).filter((c) => !Number.isFinite(c?.airsAtMs) || c.airsAtMs >= nowMs - SIGNED_OUT_PAST_KEEP_MS)
    : (todayCards || [])

  // Deduplicate upcoming shows that already appear in Today so a show is not repeated right after the arrow.
  $: todayIdSet = new Set(visibleTodayCards.map((c) => c?.media?.id).filter(Boolean))
  $: upcomingCards = (airingCards || []).filter((c) => {
    if (todayIdSet.has(c?.media?.id)) return false
    if (!signedIn && isToday && Number.isFinite(c?.airsAtMs) && c.airsAtMs < nowMs - SIGNED_OUT_PAST_KEEP_MS) return false
    return true
  })
  $: isCatchUpLead = combineMode === 'catchUp-with-airing'
  $: includeCatchUp = combineMode === 'today-with-catchUp' || isCatchUpLead
  $: airingIdSet = new Set([...todayIdSet, ...upcomingCards.map((c) => c?.media?.id).filter(Boolean)])
  $: combinedCatchUpCards = includeCatchUp
    ? (catchUpCards || []).filter((c) => c?.media?.id && !airingIdSet.has(c.media.id))
    : []
  $: shownUpcoming = upcomingCards.slice(0, upcomingLimit)
  $: shownCatchUp = combinedCatchUpCards.slice(0, catchUpLimit)
  $: hasUpcoming = upcomingCards.length > 0
  $: hasCombinedCatchUp = combinedCatchUpCards.length > 0
  $: catchUpLeadActive = isCatchUpLead && hasCombinedCatchUp
  $: hasAny = visibleTodayCards.length > 0 || hasUpcoming || hasCombinedCatchUp
  $: showEmptyTodayChrome = !catchUpLeadActive && !visibleTodayCards.length && !todayLoading && hasUpcoming
  $: catchUpCaption = `${combinedCatchUpCards.length} show${combinedCatchUpCards.length === 1 ? '' : 's'}`
  function localDayKey (ms) {
    if (!Number.isFinite(ms)) return null
    const d = new Date(ms)
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
  }

  function calendarDaysFromToday (ms, now = Date.now()) {
    const d = new Date(ms)
    const n = new Date(now)
    const a = new Date(d.getFullYear(), d.getMonth(), d.getDate())
    const b = new Date(n.getFullYear(), n.getMonth(), n.getDate())
    return Math.round((a.getTime() - b.getTime()) / 86_400_000)
  }

  function relativeDayLabel (ms, now = Date.now()) {
    if (!Number.isFinite(ms)) return ''
    const days = calendarDaysFromToday(ms, now)
    if (days === 0) return 'Today'
    if (days === 1) return 'Tomorrow'
    if (days === -1) return 'Yesterday'
    if (days > 1) {
      if (days < 14) return `In ${days} days`
      if (days < 60) {
        const weeks = Math.round(days / 7)
        return `In ${weeks} week${weeks === 1 ? '' : 's'}`
      }
      const months = Math.round(days / 30)
      return `In ${months} month${months === 1 ? '' : 's'}`
    }
    return `${Math.abs(days)} days ago`
  }

  $: nextDayCaption = (() => {
    const first = upcomingCards[0]
    const ms = first?.airsAtMs
    const firstKey = localDayKey(ms)
    if (!firstKey) return `${upcomingCards.length} upcoming`
    const sameDayCount = upcomingCards.filter((c) => localDayKey(c?.airsAtMs) === firstKey).length
    const countText = `${sameDayCount} show${sameDayCount === 1 ? '' : 's'}`
    const day = relativeDayLabel(ms, nowMs)
    return day ? `${day} · ${countText}` : countText
  })()

  $: mobileNextLabel = (() => {
    const ms = upcomingCards[0]?.airsAtMs
    const day = relativeDayLabel(ms, nowMs)
    return day || 'Next'
  })()

  $: nextDayTitle = (() => {
    const ms = upcomingCards[0]?.airsAtMs
    const exact = Number.isFinite(ms) ? humanDay(new Date(ms), { relative: false, capital: true }) : ''
    return exact ? `${exact}\nScroll to upcoming airing shows` : 'Scroll to upcoming airing shows'
  })()

  function perView () {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
    return Math.max(1, Math.floor((scroller?.clientWidth || window.innerWidth) / (CARD_REM * rem)))
  }

  function updateScrollState () {
    if (!scroller) return
    const nearEnd = scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft < scroller.clientWidth
    if (nearEnd) {
      if (upcomingLimit < upcomingCards.length) {
        upcomingLimit = Math.min(upcomingCards.length, upcomingLimit + perView() + EXTRA)
      }
      if (catchUpLimit < combinedCatchUpCards.length) {
        catchUpLimit = Math.min(combinedCatchUpCards.length, catchUpLimit + perView() + EXTRA)
      }
    }
  }

  function fit (node) {
    scroller = node
    const initial = perView() + EXTRA
    upcomingLimit = Math.max(upcomingLimit, initial)
    catchUpLimit = Math.max(catchUpLimit, initial)
    return { destroy () { scroller = null } }
  }

  export function scroll (direction) {
    if (!scroller) return
    const max = scroller.scrollWidth - scroller.clientWidth
    const atLimits = upcomingLimit >= upcomingCards.length && catchUpLimit >= combinedCatchUpCards.length
    if (direction === 'right' && scroller.scrollLeft + 2 >= max && atLimits) {
      return scroller.scrollTo({ left: 0, behavior: 'smooth' })
    }
    if (direction === 'left' && scroller.scrollLeft <= 0) {
      upcomingLimit = upcomingCards.length
      catchUpLimit = combinedCatchUpCards.length
      return setTimeout(() => scroller?.scrollTo({ left: scroller.scrollWidth - scroller.clientWidth, behavior: 'smooth' }))
    }
    const step = perView() + EXTRA
    upcomingLimit = Math.min(upcomingCards.length, upcomingLimit + step)
    catchUpLimit = Math.min(combinedCatchUpCards.length, catchUpLimit + step)
    setTimeout(() => scroller?.scrollBy({ left: direction === 'right' ? scroller.clientWidth : -scroller.clientWidth, behavior: 'smooth' }))
  }

  export function scrollToUpcoming () {
    if (!scroller || !separatorEl) return
    upcomingLimit = Math.max(upcomingLimit, perView() + EXTRA)
    const target = Math.max(0, separatorEl.offsetLeft - 12)
    scroller.scrollTo({ left: target, behavior: 'smooth' })
  }

  export function scrollToCatchUp () {
    if (!scroller || !catchUpSeparatorEl) return
    catchUpLimit = Math.max(catchUpLimit, perView() + EXTRA)
    const target = Math.max(0, catchUpSeparatorEl.offsetLeft - 12)
    scroller.scrollTo({ left: target, behavior: 'smooth' })
  }
</script>

<section class='today-timeline mb-30' data-combine-mode={combineMode}>
  <div class='d-flex align-items-center justify-content-between mb-10 timeline-header'>
    <div class='d-flex align-items-center timeline-header-left'>
      {#if catchUpLeadActive}
        {#if onContinueWatchingClick}
          <button
            type='button'
            class='btn btn-link p-0 catchup-lead-title-btn'
            bind:this={prevDayButton}
            use:click={onContinueWatchingClick}
          >
            <h3 class='m-0 font-weight-semi-bold font-size-20 text-white'>Continue Watching</h3>
          </button>
        {:else}
          <h3 class='m-0 font-weight-semi-bold font-size-20 text-white'>Continue Watching</h3>
        {/if}
      {:else}
        {#if onPrevDay}
          <button
            type='button'
            class='btn btn-square btn-link text-muted p-5'
            bind:this={prevDayButton}
            use:click={onPrevDay}
            title='Yesterday in Schedule'
            aria-label='Yesterday in Schedule'
          >
            <ChevronLeft size='2rem' />
          </button>
        {/if}
        {#if onTodayClick}
          <button
            type='button'
            class='btn btn-link p-0 mx-5'
            use:click={onTodayClick}
            title='Open Schedule'
          >
            <h3 class='m-0 font-weight-semi-bold font-size-20' class:text-white={isToday} class:text-muted={!isToday}>{dayLabel}</h3>
          </button>
        {:else}
          <h3 class='m-0 mx-5 font-weight-semi-bold font-size-20' class:text-white={isToday} class:text-muted={!isToday}>{dayLabel}</h3>
        {/if}
        {#if onNextDay}
          <button
            type='button'
            class='btn btn-square btn-link text-muted p-5'
            use:click={onNextDay}
            title='Tomorrow in Schedule'
            aria-label='Tomorrow in Schedule'
          >
            <ChevronRight size='2rem' />
          </button>
        {/if}
      {/if}
    </div>

    <div class='d-flex align-items-center timeline-header-right'>
      <slot name='actions' />
      {#if catchUpLeadActive && onContinueWatchingClick}
        <button
          type='button'
          class='btn btn-sm btn-link text-muted combined-more-btn d-inline-flex align-items-center'
          use:click={onContinueWatchingClick}
        >
          <span>More</span>
        </button>
      {/if}
      {#if hasAny}
        <div class='d-flex align-items-center row-arrows'>
          <button type='button' tabindex='-1' aria-hidden='true' class='btn btn-square btn-link text-muted p-5' class:d-none={SUPPORTS.isAndroid || SUPPORTS.isPhone} on:click={() => scroll('left')} title='Scroll left'><ChevronLeft size='2rem' /></button>
          <button type='button' tabindex='-1' aria-hidden='true' class='btn btn-square btn-link text-muted p-5' class:d-none={SUPPORTS.isAndroid || SUPPORTS.isPhone} on:click={() => scroll('right')} title='Scroll right'><ChevronRight size='2rem' /></button>
        </div>
      {/if}
    </div>
  </div>

  {#if (todayLoading && !visibleTodayCards.length) && (airingLoading && !upcomingCards.length) && !hasCombinedCatchUp}
    <div class='position-relative' aria-busy='true'>
      <div class='seasonal-gallery seasonal-row timeline-track d-flex flex-row justify-content-start align-items-start pl-15 pl-sm-10 pl-md-0'>
        {#each Array.from({ length: 8 }) as _, i (i)}
          <SmallCardSk airingLine />
        {/each}
      </div>
    </div>
  {:else if hasAny || (!catchUpLeadActive && visibleTodayCards.length === 0 && hasUpcoming)}
    {#if showEmptyTodayChrome}
      <div class='mobile-empty-today-bar'>
        <img class='mobile-sleep-thumb' src='./today_empty_sleep.png' alt='' draggable='false' />
        <div class='mobile-empty-copy'>
          <div class='mobile-empty-title'>Nothing airing today</div>
          <div class='mobile-empty-sub'>Airing next: {nextDayCaption}</div>
        </div>
        {#if onNextDay}
          <button type='button' class='mobile-schedule-chip' use:click={onNextDay}>
            <span>Schedule</span>
            <ChevronRight size='1.4rem' />
          </button>
        {/if}
      </div>
    {/if}
    <div class='position-relative'>
      <div
        class='seasonal-gallery seasonal-row timeline-track d-flex flex-row justify-content-start align-items-start pl-15 pl-sm-10 pl-md-0'
        class:mobile-today-empty={showEmptyTodayChrome}
        use:fit
        use:dragScroll
        on:scroll={updateScrollState}
      >
        {#if catchUpLeadActive}
          {#each shownCatchUp as card (`catchup-${card.media.id}`)}
            <MissedPosterCard {card} previewMode='show' />
          {/each}

          {#if hasUpcoming}
            <div class='timeline-divider' bind:this={separatorEl}>
              <div class='divider-rail' aria-hidden='true'></div>
              <button
                type='button'
                class='divider-arrow-btn'
                use:click={scrollToUpcoming}
                title={nextDayTitle}
                aria-label={`Airing next: ${nextDayCaption}`}
              >
                <span class='divider-arrow-body'>
                  <span class='divider-arrow-text'>Airing next</span>
                </span>
                <span class='divider-sub'>{nextDayCaption}</span>
                <span class='divider-mobile-pill' aria-hidden='true'>{mobileNextLabel}</span>
              </button>
            </div>

            {#each shownUpcoming as card (`airing-${card.media.id}-${card.nextEpisode ?? card.upcomingEpisode ?? 'x'}`)}
              <MissedPosterCard {card} previewMode='show' />
            {/each}
          {/if}
        {:else}
          {#if visibleTodayCards.length}
            {#each visibleTodayCards as card (`today-${card.media.id}-${card.nextEpisode ?? card.upcomingEpisode ?? 'x'}`)}
              <MissedPosterCard {card} previewMode='show' />
            {/each}
          {:else if todayLoading}
            {#each [0, 1] as i (i)}
              <SmallCardSk airingLine />
            {/each}
          {:else}
            <div class='d-flex px-md-10 px-sm-5 px-5 py-10 position-relative small-card-ct empty-today-card' class:clickable={!!onNextDay}>
              <div class='item small-card empty-today-item d-flex flex-column'>
                <div class='airing-line-spacer' aria-hidden='true'>&nbsp;</div>
                <!-- One remote stop for the empty Today card: the "Tomorrow in Schedule" button below takes focus; the illustration stays clickable for mouse/touch (2.52). -->
                <div
                  class='empty-today-box mb-5'
                  class:pointer={!!onNextDay}
                  aria-hidden='true'
                  use:click={() => onNextDay?.()}
                >
                  <img class='empty-sleep-img' src='./today_empty_sleep.png' alt='' draggable='false' />
                </div>
                <div
                  class='empty-today-title text-white font-weight-very-bold font-size-16 overflow-hidden'
                  class:pointer={!!onNextDay}
                  aria-hidden='true'
                  use:click={() => onNextDay?.()}
                >
                  Nothing is airing today
                </div>
                {#if onNextDay}
                  <button
                    type='button'
                    class='empty-schedule-btn d-flex flex-row align-items-center mt-auto w-full font-weight-medium text-muted'
                    use:click={onNextDay}
                  >
                    <CalendarDays class='pr-5 flex-shrink-0' size='2.6rem' />
                    <span class='line-height-1 text-truncate'>Tomorrow in Schedule</span>
                  </button>
                {/if}
              </div>
            </div>
          {/if}

          {#if hasUpcoming}
            <div class='timeline-divider' bind:this={separatorEl}>
              <div class='divider-rail' aria-hidden='true'></div>
              <button
                type='button'
                class='divider-arrow-btn'
                use:click={scrollToUpcoming}
                title={nextDayTitle}
                aria-label={`Airing next: ${nextDayCaption}`}
              >
                <span class='divider-arrow-body'>
                  <span class='divider-arrow-text'>Airing next</span>
                </span>
                <span class='divider-sub'>{nextDayCaption}</span>
                <span class='divider-mobile-pill' aria-hidden='true'>{mobileNextLabel}</span>
              </button>
            </div>

            {#each shownUpcoming as card (`airing-${card.media.id}-${card.nextEpisode ?? card.upcomingEpisode ?? 'x'}`)}
              <MissedPosterCard {card} previewMode='show' />
            {/each}
          {/if}

          {#if combineMode === 'today-with-catchUp' && hasCombinedCatchUp}
            <div class='timeline-divider' bind:this={catchUpSeparatorEl}>
              <div class='divider-rail' aria-hidden='true'></div>
              <button
                type='button'
                class='divider-arrow-btn'
                use:click={scrollToCatchUp}
                title='Scroll to Continue Watching'
                aria-label={`Continue Watching: ${catchUpCaption}`}
              >
                <span class='divider-arrow-body'>
                  <span class='divider-arrow-text'>Continue Watching</span>
                </span>
                <span class='divider-sub'>{catchUpCaption}</span>
                <span class='divider-mobile-pill' aria-hidden='true'>Continue</span>
              </button>
            </div>

            {#each shownCatchUp as card (`catchup-${card.media.id}`)}
              <MissedPosterCard {card} previewMode='show' />
            {/each}
          {/if}
        {/if}
      </div>
    </div>
  {:else}
    <div class='text-muted font-size-14 py-10'>
      {signedIn ? 'No currently airing shows on your list.' : 'Nothing airing right now.'}
    </div>
  {/if}
</section>

<style>
  .mx-5 {
    margin-left: 0.5rem;
    margin-right: 0.5rem;
  }
  .catchup-lead-title-btn {
    color: inherit;
    text-decoration: none;
  }
  .catchup-lead-title-btn:hover {
    color: #fff;
  }
  .combined-more-btn {
    padding: 0.3rem 0.9rem;
    border-radius: 0.45rem;
    background: rgba(255, 255, 255, 0.06);
    font-size: 1.25rem;
    font-weight: 600;
    text-decoration: none;
  }
  .combined-more-btn:hover {
    background: rgba(255, 255, 255, 0.12);
    color: #fff !important;
  }
  .timeline-header {
    min-height: 3.4rem;
    flex-wrap: wrap;
    row-gap: 0.4rem;
    column-gap: 1rem;
  }
  .timeline-header-left {
    gap: 0.25rem;
    flex-wrap: wrap;
  }
  .timeline-header-right {
    gap: 0.45rem;
    margin-left: auto;
    flex-wrap: wrap;
    justify-content: flex-end;
    white-space: nowrap;
  }
  .seasonal-gallery {
    margin: 0 -0.5rem;
  }
  .seasonal-gallery :global(.item.small-card) {
    width: 19rem !important;
  }
  .seasonal-row {
    overflow-x: scroll;
    cursor: grab;
  }
  :global(:root.tv) .seasonal-row {
    padding-top: 2.6rem !important;
    padding-bottom: 4rem !important;
    padding-left: 2.2rem !important;
    padding-right: var(--tv-row-edge, 10rem) !important;
    margin-top: -1.4rem;
    margin-bottom: -2.2rem;
  }
  :global(:root.tv) .timeline-header {
    position: relative;
    z-index: 12;
  }
  :global(:root.tv) .seasonal-row::after {
    top: 2.6rem !important;
    bottom: 4rem !important;
    height: auto !important;
    z-index: 10;
  }
  :global(:root.tv) .timeline-header :global(.btn-link:not(.btn-square)) {
    border-radius: 0.65rem;
    padding: 0.3rem 0.9rem !important;
    margin-top: -0.3rem !important;
    margin-bottom: -0.3rem !important;
  }
  :global(:root.tv) section:focus-within .timeline-header {
    color: var(--tv-lit-text, #ffffff);
  }
  :global(:root.tv) .empty-today-item {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1));
  }
  :global(:root.tv) .empty-today-card:focus-within .empty-today-item {
    transform: scale(var(--tv-scale-poster, 1.075));
  }
  :global(:root.tv) .empty-schedule-btn {
    padding: 0.35rem 0.7rem;
    border-radius: 0.55rem;
    transition: background-color 120ms ease, color 120ms ease;
  }
  :global(:root.tv) .empty-schedule-btn:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .divider-arrow-btn:focus {
    outline: none !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .divider-arrow-btn:focus .divider-arrow-body {
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    transform: scale(1.06);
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
  /* Empty Today placeholder matches the real poster card geometry (19rem x 152/296) to the exact pixel. */
  .empty-today-card.clickable:hover {
    z-index: 30;
  }
  .empty-today-item {
    width: 19rem;
    aspect-ratio: 152 / 296;
    transition: transform 0.18s ease;
    transform-origin: center center;
  }
  .empty-today-card.clickable:hover .empty-today-item {
    transform: scale(1.045);
  }
  .airing-line-spacer {
    font-size: 1.2rem;
    line-height: 1.2;
    padding-bottom: 1rem;
    visibility: hidden;
  }
  .empty-today-box {
    width: 19rem;
    aspect-ratio: 152 / 216;
    padding: 1.4rem 1.8rem;
    box-sizing: border-box;
    border-radius: 0.45rem;
    background: rgba(255, 255, 255, 0.03);
    border: 0.1rem dashed rgba(255, 255, 255, 0.12);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    transition: background 0.15s ease, border-color 0.15s ease;
  }
  .empty-today-card.clickable:hover .empty-today-box {
    background: rgba(255, 255, 255, 0.05);
    border-color: rgba(255, 255, 255, 0.22);
  }
  .empty-today-box:focus-visible {
    outline: 0.2rem solid rgba(255, 255, 255, 0.4);
    outline-offset: -0.2rem;
  }
  .empty-sleep-img {
    max-width: 100%;
    max-height: 100%;
    width: auto;
    height: auto;
    object-fit: contain;
    user-select: none;
    pointer-events: none;
    opacity: 0.92;
    filter: drop-shadow(0 0.6rem 1.2rem rgba(0, 0, 0, 0.35));
    transition: opacity 0.15s ease;
  }
  .empty-today-card.clickable:hover .empty-sleep-img {
    opacity: 1;
  }
  .empty-today-title {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    line-height: 1.2;
  }
  .empty-schedule-btn {
    padding: 0;
    border: 0;
    background: transparent;
    font-family: inherit;
    font-size: inherit;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: color 0.15s ease;
  }
  .empty-schedule-btn:hover,
  .empty-schedule-btn:focus-visible,
  .empty-today-card.clickable:hover .empty-schedule-btn {
    color: #fff !important;
  }
  .empty-schedule-btn:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none;
  }
  .empty-schedule-btn:focus-visible {
    outline: 0.2rem solid rgba(255, 255, 255, 0.4);
    outline-offset: 0.2rem;
    border-radius: 0.3rem;
  }
  /* Timeline separator between Today and upcoming Airing shows: centered in the poster band. */
  .timeline-divider {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 3.44rem 0.2rem 1rem 0.2rem;
    height: 31.4rem;
    box-sizing: border-box;
    user-select: none;
  }
  .divider-rail {
    position: absolute;
    top: 3.6rem;
    bottom: 2.2rem;
    left: 50%;
    width: 0.1rem;
    transform: translateX(-50%);
    background: linear-gradient(
      180deg,
      rgba(255, 255, 255, 0) 0%,
      rgba(255, 255, 255, 0.16) 22%,
      rgba(255, 255, 255, 0.16) 78%,
      rgba(255, 255, 255, 0) 100%
    );
    pointer-events: none;
  }
  .divider-arrow-btn {
    position: relative;
    z-index: 2;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.45rem;
    padding: 0.4rem 0;
    border: 0;
    background: transparent;
    color: inherit;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
  }
  .divider-arrow-body {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0.65rem 1.8rem 0.65rem 1.1rem;
    background: rgba(255, 255, 255, 0.1);
    color: #fff;
    font-size: 1.2rem;
    font-weight: 700;
    letter-spacing: 0.01em;
    line-height: 1.1;
    white-space: nowrap;
    clip-path: polygon(0 0, calc(100% - 1.1rem) 0, 100% 50%, calc(100% - 1.1rem) 100%, 0 100%);
    border-radius: 0.45rem 0 0 0.45rem;
    filter: drop-shadow(0 0.2rem 0.8rem rgba(0, 0, 0, 0.35));
    transition: background 0.15s ease, transform 0.15s ease;
  }
  .divider-arrow-btn:hover .divider-arrow-body {
    background: rgba(255, 255, 255, 0.18);
    transform: translateX(0.2rem);
  }
  .divider-sub {
    padding: 0.15rem 0.45rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color, #191c20);
    font-size: 1.05rem;
    font-weight: 500;
    color: rgba(232, 232, 234, 0.62);
    white-space: nowrap;
  }
  /* "Airing next", the day under it, and "Tomorrow in Schedule" stay legible and easy to tap on phones (2.52). */
  @media (pointer: coarse) {
    .empty-schedule-btn {
      min-height: 3.6rem;
      padding: 0.4rem 0;
    }
    .divider-arrow-body,
    .divider-sub {
      font-size: 1.3rem;
    }
  }
  :global(:root.tv) .divider-arrow-body,
  :global(:root.tv) .divider-sub {
    font-size: 1.4rem;
  }
  @media (hover: none) and (pointer: none) {
    .divider-arrow-body,
    .divider-sub {
      font-size: 1.4rem;
    }
  }
  .divider-mobile-pill {
    display: none;
  }
  :global(:root.phone) .today-timeline {
    margin-bottom: 16px !important;
  }
  :global(:root.phone) .timeline-header {
    min-height: 28px;
    margin-bottom: 4px !important;
  }
  :global(:root.phone) .timeline-header-left {
    gap: 2px;
    margin-left: -4px;
  }
  :global(:root.phone) .catchup-lead-title-btn {
    margin-left: 4px;
  }
  :global(:root.phone) .timeline-header-left .mx-5 {
    margin-left: 2px !important;
    margin-right: 2px !important;
  }
  :global(:root.phone) .timeline-header-right {
    margin-right: -4px;
  }
  :global(:root.phone) .timeline-header h3 {
    font-size: 16px !important;
    line-height: 22px;
  }
  :global(:root.phone) .timeline-header .btn-square {
    width: 26px !important;
    height: 26px !important;
    min-height: 26px !important;
    padding: 0 !important;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  :global(:root.phone) .timeline-header .btn-square :global(svg) {
    width: 16px !important;
    height: 16px !important;
  }
  :global(:root.phone) .row-arrows {
    display: none !important;
  }
  :global(:root.phone) .combined-more-btn {
    height: 26px !important;
    min-height: 26px !important;
    padding: 0 10px !important;
    border-radius: 0.4rem !important;
    font-size: 12px !important;
  }
  :global(:root.phone) .seasonal-gallery {
    margin: 0 -14px;
    padding-left: 9px !important;
    padding-right: 14px !important;
  }
  :global(:root.phone) .seasonal-gallery :global(.item.small-card) {
    width: 132px !important;
  }
  :global(:root.phone) .empty-today-slot {
    width: 142px;
  }
  :global(:root.phone) .empty-today-item {
    width: 132px;
    aspect-ratio: auto;
  }
  :global(:root.phone) .airing-line-spacer {
    font-size: 11px !important;
    line-height: 14px !important;
    padding-bottom: 5px !important;
  }
  :global(:root.phone) .empty-today-box {
    width: 132px;
    aspect-ratio: 161 / 230;
    border-radius: 0.4rem;
    padding: 12px;
    background: var(--dark-color-light);
    border: 0;
  }
  :global(:root.phone) .empty-today-title {
    font-size: 13px !important;
    line-height: 17px !important;
    min-height: 34px;
    margin-top: 5px !important;
  }
  :global(:root.phone) .empty-schedule-btn {
    height: 14px !important;
    min-height: 14px !important;
    padding: 0 !important;
    font-size: 11px !important;
    line-height: 14px !important;
    margin-top: 4px !important;
  }
  :global(:root.phone) .empty-schedule-btn :global(svg) {
    width: 12px !important;
    height: 12px !important;
    padding: 0 !important;
    margin-right: 4px;
  }
  /* Mobile separation: slim vertical rail locked to the exact poster band (10px card pad + 19px airing line = 29px top, 189px tall). */
  :global(:root.phone) .timeline-divider {
    width: 28px;
    margin: 29px 2px 0;
    padding: 0;
    height: 189px;
  }
  :global(:root.phone) .divider-rail {
    top: 4px;
    bottom: 4px;
  }
  :global(:root.phone) .divider-arrow-body,
  :global(:root.phone) .divider-sub {
    display: none !important;
  }
  :global(:root.phone) .divider-arrow-btn {
    padding: 0;
    width: 100%;
    height: 100%;
    justify-content: center;
  }
  :global(:root.phone) .divider-mobile-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    writing-mode: vertical-rl;
    transform: rotate(180deg);
    padding: 8px 4px;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
    color: hsla(0, 0%, 100%, 0.72);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.06em;
    line-height: 1;
    text-transform: uppercase;
    white-space: nowrap;
  }
  :global(:root.phone) .seasonal-row::after {
    right: -14px;
    width: 36px;
  }
</style>
