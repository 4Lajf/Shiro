<script>
  import { tick } from 'svelte'
  import { ChevronLeft, ChevronRight, ChevronUp } from 'lucide-svelte'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { getMediaMaxEp } from '@/modules/anime/anime.js'
  import { computeRowCapacity, computeVisibleFaceCount, dedupeAndSortFollowing } from '@/modules/anime/following.js'
  import { click } from '@/modules/lib/click.js'
  import User from '@/modals/details/components/User.svelte'
  import Helper from '@/modules/providers/helper.js'

  /** @type {import('@/modules/providers/anilist/al.d.ts').Media} */
  export let media
  $: following = anilistClient.userID?.viewer?.data?.Viewer && anilistClient.following({ id: media.id })
  $: totalEpisodes = getMediaMaxEp(media) || media?.episodes || null

  // People you follow who have this show: sorted by status & progress/completion date, sized dynamically to fill all
  // available width on one clean row. Clicking "+N" expands inline to a 2-row paged grid with fixed pager controls.
  const FALLBACK_SHOWN = 8
  const EXPANDED_ROWS = 2

  let expanded = false
  let page = 0
  let expandedFor = null
  $: if (media?.id !== expandedFor) {
    expandedFor = media?.id ?? null
    expanded = false
    page = 0
  }

  let stripWidth = 0
  let remPx = 10
  let measuredSlotPx = 0
  let measuredGapPx = 0
  let phoneLayout = false

  function measureStrip (node) {
    const update = () => {
      const width = node.clientWidth
      const nextRem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
      const isPhone = document.documentElement.classList.contains('phone')
      if (Math.abs(width - stripWidth) > 0.5) stripWidth = width
      if (nextRem !== remPx) remPx = nextRem
      if (isPhone !== phoneLayout) phoneLayout = isPhone

      const facesEl = node.querySelector('.faces')
      if (facesEl) {
        const firstSlot = facesEl.querySelector('.avatar, .more')
        const w = firstSlot ? firstSlot.getBoundingClientRect().width : 0
        const g = parseFloat(getComputedStyle(facesEl).columnGap)
        if (w > 0 && Math.abs(w - measuredSlotPx) > 0.5) measuredSlotPx = w
        if (Number.isFinite(g) && Math.abs(g - measuredGapPx) > 0.5) measuredGapPx = g
      }
    }
    update()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return {
      destroy () {
        observer.disconnect()
      }
    }
  }

  $: slotPx = measuredSlotPx > 0 ? measuredSlotPx : (phoneLayout ? 40 : 4.4 * remPx)
  $: gapPx = measuredGapPx > 0 ? measuredGapPx : (phoneLayout ? 6 : 0.7 * remPx)

  function openExpanded () {
    page = 0
    expanded = true
  }

  function closeExpanded () {
    expanded = false
    page = 0
  }

  async function turn (step, totalPages, event) {
    const pressed = event?.currentTarget
    const focused = document.activeElement === pressed
    const current = Math.min(page, Math.max(0, totalPages - 1))
    page = Math.min(Math.max(current + step, 0), Math.max(0, totalPages - 1))
    await tick()
    if (focused && pressed?.disabled) {
      pressed.parentElement?.querySelector('button:not(:disabled)')?.focus()
    }
  }
</script>

{#await following then res}
  {@const viewerId = Helper.isAuthorized() ? Helper.getUser()?.id : null}
  {@const people = dedupeAndSortFollowing(res?.data?.Page?.mediaList, viewerId)}
  {#if people.length}
    {@const rowCapacity = computeRowCapacity(stripWidth, slotPx, gapPx, FALLBACK_SHOWN)}
    {@const visibleCount = computeVisibleFaceCount(people.length, stripWidth, slotPx, gapPx, FALLBACK_SHOWN)}
    {@const overflow = people.length - visibleCount}
    {@const showExpanded = expanded && overflow > 0}
    {@const pageSize = rowCapacity * EXPANDED_ROWS}
    {@const totalPages = Math.max(1, Math.ceil(people.length / pageSize))}
    {@const safePage = Math.min(page, totalPages - 1)}
    {@const startIdx = safePage * pageSize}
    {@const shownPeople = showExpanded ? people.slice(startIdx, startIdx + pageSize) : people.slice(0, visibleCount)}
    <div class='friends position-relative d-flex flex-column' use:measureStrip>
      {#if showExpanded}
        <div class='expand-bar d-flex align-items-center'>
          <span class='expand-count text-nowrap'>
            {#if totalPages > 1}
              {startIdx + 1}–{startIdx + shownPeople.length} of {people.length}
            {:else}
              {people.length} people
            {/if}
          </span>
          <div class='expand-controls d-inline-flex align-items-center'>
            {#if totalPages > 1}
              <button
                type='button'
                class='page-btn hover-fill tv-focus-pill not-reactive pointer'
                aria-label='Previous friends page'
                disabled={safePage === 0}
                on:click={(event) => turn(-1, totalPages, event)}
              >
                <ChevronLeft size='1.55rem' strokeWidth={2.4} />
              </button>
              <button
                type='button'
                class='page-btn hover-fill tv-focus-pill not-reactive pointer'
                aria-label='Next friends page'
                disabled={safePage >= totalPages - 1}
                on:click={(event) => turn(1, totalPages, event)}
              >
                <ChevronRight size='1.55rem' strokeWidth={2.4} />
              </button>
            {/if}
            <button
              type='button'
              class='collapse-btn hover-fill tv-focus-pill not-reactive pointer'
              title='Show fewer people you follow'
              aria-label='Show fewer people you follow'
              aria-expanded='true'
              use:click={closeExpanded}
            >
              <ChevronUp size='1.4rem' strokeWidth={2.4} />
              <span>Less</span>
            </button>
          </div>
        </div>
      {/if}
      <div class='faces d-flex align-items-start' class:flex-wrap={showExpanded} class:flex-nowrap={!showExpanded}>
        {#each shownPeople as entry, i (entry.user.id ?? entry.user.name)}
          <div class='avatar z-5 flex-shrink-0'>
            <User
              user={{ ...entry.user, score: entry.score, status: entry.status, progress: entry.progress, repeat: entry.repeat, updatedAt: entry.updatedAt, completedAt: entry.completedAt }}
              showStatus={true}
              {totalEpisodes}
              style='z-index: {i + 1}'
            />
          </div>
        {/each}
        {#if overflow > 0 && !showExpanded}
          <button data-focus-tier='pill'
            type='button'
            class='more rounded-circle d-flex align-items-center justify-content-center font-weight-bold pointer flex-shrink-0'
            title='Show {overflow} more {overflow === 1 ? "person" : "people"} you follow'
            aria-expanded='false'
            use:click={openExpanded}
          >
            +{overflow}
          </button>
        {/if}
      </div>
    </div>
  {/if}
{/await}

<style>
  .friends {
    --face-size: 4.4rem;
    flex: 1 1 100%;
    width: 100%;
    min-width: 0;
    gap: .6rem;
  }
  .expand-bar {
    gap: .8rem;
  }
  .expand-count {
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.62);
  }
  .expand-controls {
    gap: .4rem;
  }
  .page-btn,
  .collapse-btn {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    height: 2.5rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color-light);
    color: hsla(var(--white-color-hsl), 0.78);
    scale: 1 !important;
    transition: background-color .15s ease, color .15s ease, opacity .15s ease;
  }
  .page-btn {
    width: 2.5rem;
    padding: 0;
  }
  .collapse-btn {
    gap: .35rem;
    padding: 0 .75rem 0 .6rem;
    font-size: 1.15rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
  }
  .page-btn:disabled {
    opacity: .35;
    cursor: default;
  }
  .faces {
    width: 100%;
    min-width: 0;
    gap: .8rem .7rem;
  }
  .avatar {
    transition: z-index .05s;
  }
  .avatar:focus-within {
    z-index: 10 !important;
  }
  .avatar:hover {
    z-index: 10 !important;
  }
  .more {
    position: relative;
    z-index: 5;
    width: var(--face-size);
    height: var(--face-size);
    padding: 0;
    border: 0;
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.85);
    font-size: 1.3rem;
    font-variant-numeric: tabular-nums;
    transition: background-color .15s ease, color .15s ease;
  }
  .more:hover, .more:focus-visible {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  :global(:root.phone) .friends {
    --face-size: 40px;
    gap: 6px;
  }
  :global(:root.phone) .expand-count {
    font-size: 11.5px;
  }
  :global(:root.phone) .page-btn,
  :global(:root.phone) .collapse-btn {
    min-height: 36px;
    height: 36px;
  }
  :global(:root.phone) .page-btn {
    width: 36px;
  }
  :global(:root.phone) .collapse-btn {
    font-size: 11.5px;
  }
  :global(:root.phone) .faces {
    gap: 8px 6px;
  }
  :global(:root.phone) .more {
    font-size: 12px;
  }
  :global(:root.tv) .page-btn,
  :global(:root.tv) .collapse-btn {
    height: 3.1rem;
    font-size: 1.3rem;
  }
  :global(:root.tv) .page-btn {
    width: 3.1rem;
  }
  :global(:root.tv) .more {
    border-radius: var(--base-border-radius, 0.4rem) !important;
  }
  :global(:root.tv) .more:focus,
  :global(:root.gamepad-nav) .more:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
</style>
