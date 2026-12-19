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
  // available width on one clean row. Clicking "+N" expands inline into a multi-row grid with matching circular controls.
  const FALLBACK_SHOWN = 8
  const EXPANDED_ROWS = 3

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
    {@const rawGridSlots = Math.max(2, rowCapacity * EXPANDED_ROWS)}
    {@const needsPaging = people.length > (rawGridSlots - 1)}
    {@const pageSize = Math.max(1, rawGridSlots - (needsPaging ? 3 : 1))}
    {@const totalPages = Math.max(1, Math.ceil(people.length / pageSize))}
    {@const safePage = Math.min(page, totalPages - 1)}
    {@const startIdx = safePage * pageSize}
    {@const shownPeople = showExpanded ? people.slice(startIdx, startIdx + pageSize) : people.slice(0, visibleCount)}
    <div class='friends position-relative d-flex flex-column' use:measureStrip>
      <div class='faces d-flex align-items-start' class:flex-wrap={showExpanded} class:flex-nowrap={!showExpanded}>
        {#each shownPeople as entry, i (entry.user.id ?? entry.user.name)}
          <div class='avatar z-5 flex-shrink-0'>
            <User
              user={{ ...entry.user, score: entry.score, status: entry.status, progress: entry.progress, repeat: entry.repeat, notes: entry.notes, updatedAt: entry.updatedAt, completedAt: entry.completedAt }}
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
        {:else if showExpanded}
          {#if totalPages > 1}
            <button data-focus-tier='pill'
              type='button'
              class='more rounded-circle d-flex align-items-center justify-content-center pointer flex-shrink-0'
              aria-label='Previous friends page'
              title='Previous page ({safePage + 1}/{totalPages})'
              disabled={safePage === 0}
              on:click={(event) => turn(-1, totalPages, event)}
            >
              <ChevronLeft size='1.7rem' strokeWidth={2.4} />
            </button>
            <button data-focus-tier='pill'
              type='button'
              class='more rounded-circle d-flex align-items-center justify-content-center pointer flex-shrink-0'
              aria-label='Next friends page'
              title='Next page ({safePage + 1}/{totalPages})'
              disabled={safePage >= totalPages - 1}
              on:click={(event) => turn(1, totalPages, event)}
            >
              <ChevronRight size='1.7rem' strokeWidth={2.4} />
            </button>
          {/if}
          <button data-focus-tier='pill'
            type='button'
            class='more rounded-circle d-flex align-items-center justify-content-center pointer flex-shrink-0'
            title='Show fewer people you follow'
            aria-label='Show fewer people you follow'
            aria-expanded='true'
            use:click={closeExpanded}
          >
            <ChevronUp size='1.8rem' strokeWidth={2.4} />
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
    scale: 1 !important;
    transition: background-color .15s ease, color .15s ease, opacity .15s ease;
  }
  .more:disabled {
    opacity: .35;
    cursor: default;
  }
  .more:not(:disabled):hover {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .more:not(:disabled):focus-visible {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  :global(:root.phone) .friends {
    --face-size: 40px;
  }
  :global(:root.phone) .faces {
    gap: 8px 6px;
  }
  :global(:root.phone) .more {
    font-size: 12px;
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
