<script>
  import { tick, createEventDispatcher } from 'svelte'
  import { Play, ChevronLeft, ChevronRight, EyeOff, Maximize2, Minimize2, Music } from 'lucide-svelte'
  import SectionHead from '@/modals/details/components/SectionHead.svelte'
  import SectionEmpty from '@/modals/details/components/SectionEmpty.svelte'
  import { click } from '@/modules/lib/click.js'
  import { modal } from '@/modules/navigation.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { showVideoExtras, videoSourcesFor } from '@/modules/anime/showVideoExtras.js'

  /**
   * Embeddable AnimeThemes opening & ending credits:
   * one compact row per credit, arrow-paginated from the section head (`‹ ›`), four to a page standalone
   * or when sharing the right column beside the trailer with Following Activity (with an Expand control
   * that swaps Following Activity out when more than four credits exist). Rows keep their natural compact height and never stretch.
   */
  export let media = null
  export let hasSpoiler = false
  /** Standing beside the trailer: compact head, single column of compact rows. */
  export let paired = false
  /** Sharing the right column beside the trailer with Following Activity: 4 rows/page with an Expand toggle. */
  export let shared = false
  /** Expanded to take the full right column (temporarily replacing Following Activity). */
  export let expanded = false
  /** Trailer shell height in px when paired; determines how many compact rows fit per page when alone or expanded. */
  export let maxHeightPx = null
  /** Whether there is at least one theme to show; the page reads it to pair with Videos. */
  export let present = false

  const dispatch = createEventDispatcher()
  const DEFAULT_PAGE_SIZE = 4
  const SHARED_PAGE_SIZE = 4
  const MIN_PAIRED_PAGE_SIZE = 3

  $: extras = showVideoExtras(media)
  $: rawThemes = videoSourcesFor(media, $extras).filter((source) => source.source === 'animethemes')
  // Group Openings together first, then Endings (instead of interleaving OP 1 / ED 1 / OP 2).
  $: themes = [
    ...rawThemes.filter((t) => t.themeType === 'OP'),
    ...rawThemes.filter((t) => t.themeType === 'ED'),
    ...rawThemes.filter((t) => t.themeType !== 'OP' && t.themeType !== 'ED')
  ]
  $: loadingThemes = Boolean($extras?.loadingThemes && themes.length === 0)
  $: present = themes.length > 0
  $: hasOp = themes.some((t) => t.themeType === 'OP')
  $: hasEd = themes.some((t) => t.themeType === 'ED')
  $: heading = !themes.length ? 'Openings & Endings' : (hasOp && hasEd ? 'Openings & Endings' : hasOp ? 'Openings' : 'Endings')
  $: completed = media?.mediaListEntry?.status === 'COMPLETED'

  let page = 0
  let revealed = new Set()
  let loadedFor = null
  let lastExpanded = false
  $: if (media?.id !== loadedFor) {
    loadedFor = media?.id
    page = 0
    revealed = new Set()
  }
  $: if (expanded !== lastExpanded) {
    lastExpanded = expanded
    page = 0
  }

  let rowHeightPx = 0
  let rowGapPx = 0

  $: effectivePageSize = (shared && !expanded)
    ? SHARED_PAGE_SIZE
    : (!paired || !maxHeightPx || maxHeightPx <= 0 || rowHeightPx <= 0)
      ? DEFAULT_PAGE_SIZE
      : Math.max(MIN_PAIRED_PAGE_SIZE, Math.floor((maxHeightPx + rowGapPx + 4) / (rowHeightPx + rowGapPx)))
  $: totalPages = Math.ceil(themes.length / effectivePageSize)
  $: safePage = Math.min(page, Math.max(0, totalPages - 1))
  $: shown = themes.slice(safePage * effectivePageSize, (safePage + 1) * effectivePageSize)
  $: canExpand = Boolean(shared && !expanded && themes.length > SHARED_PAGE_SIZE)
  $: canCollapse = Boolean(shared && expanded)
  $: hasTrail = totalPages > 1 || canExpand || canCollapse

  function watchRows (list) {
    const measure = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
      const firstRow = list.querySelector('.theme-row')
      const measured = firstRow ? firstRow.getBoundingClientRect().height : 0
      const height = measured > 0 ? measured : 5.1 * rem
      const parsedGap = parseFloat(getComputedStyle(list).rowGap)
      const gap = Number.isFinite(parsedGap) ? parsedGap : 0.65 * rem
      if (Math.abs(height - rowHeightPx) > 0.5) rowHeightPx = height
      if (Math.abs(gap - rowGapPx) > 0.5) rowGapPx = gap
    }
    measure()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    return {
      destroy () {
        observer.disconnect()
      }
    }
  }

  async function turn (step, event) {
    const pressed = event?.currentTarget
    const focused = document.activeElement === pressed
    page = Math.min(Math.max(safePage + step, 0), Math.max(0, totalPages - 1))
    await tick()
    if (focused && pressed?.disabled) {
      pressed.parentElement?.querySelector('button:not(:disabled)')?.focus()
    }
  }

  /** Parse AnimeThemes episode strings ("1-2, 4-", "2, 5, 8", "3") into clean display segments. */
  function parseEpisodeRanges (raw, show = media) {
    const text = String(raw || '').trim()
    if (!text) return []
    const knownEnd = show?.status === 'FINISHED' && Number(show?.episodes) > 0 ? Number(show.episodes) : null
    return text
      .split(/\s*,\s*/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        // Open-ended range like "4-": show known final episode only for finished shows, otherwise "4–?".
        if (/^\d+\s*-\s*$/.test(part)) {
          const start = Number(part.replace(/\s*-\s*$/, ''))
          if (knownEnd && start <= knownEnd) return start === knownEnd ? `${start}` : `${start}–${knownEnd}`
          return `${start}–?`
        }
        return part.replace(/\s*-\s*/g, '–')
      })
  }

  /** @param {boolean} spoiler @param {boolean} nsfw */
  function guardWords (spoiler, nsfw) {
    if (spoiler && nsfw) return 'Contains spoilers & NSFW content'
    if (spoiler) return 'Contains spoilers'
    return 'NSFW content'
  }

  /** @param {{ key: string, spoiler?: boolean, nsfw?: boolean }} theme */
  function openTheme (theme) {
    if (!theme?.key) return
    const guarded = Boolean((theme.spoiler && !completed) || theme.nsfw)
    if (guarded && !revealed.has(theme.key)) {
      revealed = new Set([...revealed, theme.key])
      return
    }
    modal.open(modal.TRAILER, { key: theme.key, revealed: guarded })
  }
</script>

{#if media}
  <section class='theme-songs' class:paired>
    {#if hasTrail}
      <SectionHead compact={paired}>
        {heading}
        <svelte:fragment slot='trail'>
          <div class='pager'>
            {#if totalPages > 1}
              <button
                type='button'
                class='page-btn hover-fill tv-focus-pill not-reactive pointer'
                aria-label='Previous themes'
                disabled={safePage === 0}
                on:click={(event) => turn(-1, event)}
              >
                <ChevronLeft size='1.6rem' strokeWidth={2.4} />
              </button>
              <button
                type='button'
                class='page-btn hover-fill tv-focus-pill not-reactive pointer'
                aria-label='Next themes'
                disabled={safePage >= totalPages - 1}
                on:click={(event) => turn(1, event)}
              >
                <ChevronRight size='1.6rem' strokeWidth={2.4} />
              </button>
            {/if}
            {#if canExpand}
              <button
                type='button'
                class='expand-btn hover-fill tv-focus-pill not-reactive pointer'
                title={`Expand ${heading}`}
                aria-label={`Expand ${heading}`}
                on:click={() => dispatch('toggleExpand')}
              >
                <Maximize2 size='1.25rem' strokeWidth={2.2} />
                <span>{themes.length}</span>
              </button>
            {:else if canCollapse}
              <button
                type='button'
                class='expand-btn hover-fill tv-focus-pill not-reactive pointer'
                title='Restore split view'
                aria-label='Restore split view'
                on:click={() => dispatch('toggleExpand')}
              >
                <Minimize2 size='1.25rem' strokeWidth={2.2} />
                <span>Less</span>
              </button>
            {/if}
          </div>
        </svelte:fragment>
      </SectionHead>
    {:else}
      <SectionHead compact={paired}>{heading}</SectionHead>
    {/if}

    <div class='themes'>
      {#if themes.length}
        <div class='theme-list' use:watchRows>
          {#each shown as theme (theme.key)}
            {@const isSpoiler = Boolean(theme.spoiler && !completed)}
            {@const isNsfw = Boolean(theme.nsfw)}
            {@const guarded = isSpoiler || isNsfw}
            {@const locked = guarded && !revealed.has(theme.key)}
            {@const epRanges = parseEpisodeRanges(theme.episodes, media)}
            {@const epText = epRanges.join(', ')}
            <button data-focus-tier='pill'
              type='button'
              class='theme-row tv-focus-pill not-reactive bg-dark-light pointer text-left'
              class:spoiler={locked}
              title={locked ? `${guardWords(isSpoiler, isNsfw)}${theme.notes ? `\n${theme.notes}` : ''}` : (guarded && theme.notes ? theme.notes : undefined)}
              use:click={() => openTheme(theme)}
            >
              <span class='play-pill d-inline-flex align-items-center justify-content-center' aria-hidden='true'>
                {#if locked}
                  <EyeOff size={$phoneLayout ? '14' : '1.4rem'} />
                {:else}
                  <Play size={$phoneLayout ? '13' : '1.3rem'} fill='currentColor' />
                {/if}
              </span>
              <span class='theme-line-1'>
                <span class='song text-truncate' class:text-spoiler={locked && isSpoiler && hasSpoiler} title={!(locked && isSpoiler && hasSpoiler) ? (theme.songTitle || undefined) : undefined} data-tip-overflow>{theme.songTitle || theme.tag || theme.label}</span>
                <span class='theme-right-top'>
                  {#if isSpoiler}
                    <span class='tag spoiler-tag'>Spoiler</span>
                  {/if}
                  {#if isNsfw}
                    <span class='tag nsfw-tag'>NSFW</span>
                  {/if}
                  <span class='kind text-nowrap' class:op={theme.themeType === 'OP'} class:ed={theme.themeType === 'ED'}>
                    {theme.tag || theme.label}
                  </span>
                </span>
              </span>
              {#if theme.artistText || epText}
                <span class='theme-line-2'>
                  <span class='artist text-truncate' class:text-spoiler={locked && isSpoiler && hasSpoiler} title={!(locked && isSpoiler && hasSpoiler) ? (theme.artistText || undefined) : undefined} data-tip-overflow>{theme.artistText || ''}</span>
                  {#if epText}
                    <span class='theme-ep-text text-truncate' title={`Episodes ${epText}`} aria-label={`Episodes ${epText}`}>
                      <span class='theme-ep-kicker'>EP</span> {epText}
                    </span>
                  {/if}
                </span>
              {/if}
            </button>
          {/each}
        </div>
      {:else if loadingThemes}
        <div class='theme-list' aria-busy='true'>
          <div class='theme-empty sk-theme bg-dark-light' aria-hidden='true'>
            <span class='skeloader sk-fill sk-play'></span>
            <span class='sk-lines'>
              <span class='skeloader sk-fill sk-title'></span>
              <span class='skeloader sk-fill sk-artist'></span>
            </span>
          </div>
          <div class='theme-empty sk-theme bg-dark-light' aria-hidden='true'>
            <span class='skeloader sk-fill sk-play'></span>
            <span class='sk-lines'>
              <span class='skeloader sk-fill sk-title' style:width='48%'></span>
              <span class='skeloader sk-fill sk-artist' style:width='30%'></span>
            </span>
          </div>
        </div>
      {:else}
        <SectionEmpty
          icon={Music}
          title='No openings or endings'
          compact={paired}
        />
      {/if}
    </div>
  </section>
{/if}

<style>
  .theme-songs {
    min-width: 0;
  }
  .themes {
    padding-top: 2rem;
  }
  .paired .themes {
    padding-top: 1.4rem;
  }
  .theme-list {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, max(36rem, (100% - 1.6rem) / 2)), 1fr));
    gap: .8rem;
  }
  .paired .theme-list {
    grid-template-columns: minmax(0, 1fr);
    gap: .65rem;
  }
  .theme-empty {
    display: flex;
    align-items: center;
    gap: .85rem;
    min-height: 5.1rem;
    padding: .9rem 1.25rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
  }
  .sk-fill {
    display: block;
    background: var(--dark-color-very-light);
    border-radius: var(--base-border-radius, .4rem);
  }
  .sk-play {
    width: 3rem;
    height: 3rem;
    flex: none;
  }
  .sk-lines {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: .5rem;
  }
  .sk-title {
    width: 58%;
    height: 1.2rem;
  }
  .sk-artist {
    width: 36%;
    height: 1rem;
  }
  /* Compact 2-line rows across PC, TV, and phone: play square left, song/artist middle, OP/ED pill & plain tabular episodes right. */
  .theme-row {
    display: grid;
    grid-template-columns: 3.2rem minmax(0, 1fr);
    grid-template-rows: auto auto;
    column-gap: 1.1rem;
    row-gap: .25rem;
    align-items: center;
    min-width: 0;
    min-height: 5.2rem;
    padding: .85rem 1.2rem .85rem 1rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    color: hsl(var(--white-color-hsl));
    transition: background-color .15s ease;
  }
  .paired .theme-row {
    grid-template-columns: 3rem minmax(0, 1fr);
    column-gap: .95rem;
    min-height: 5.1rem;
    padding: .75rem 1.05rem;
  }
  .theme-row:hover, .theme-row:focus-visible {
    background: var(--dark-color-very-light) !important;
  }
  .play-pill {
    grid-column: 1;
    grid-row: 1 / -1;
    width: 3.2rem;
    height: 3.2rem;
    padding-left: .15rem;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.76);
    transition: background-color .15s ease, color .15s ease;
  }
  .paired .play-pill {
    width: 3rem;
    height: 3rem;
  }
  .theme-row.spoiler .play-pill {
    padding-left: 0;
  }
  .theme-row:hover .play-pill, .theme-row:focus-visible .play-pill {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .theme-line-1,
  .theme-line-2 {
    grid-column: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: .9rem;
    min-width: 0;
  }
  .theme-line-1 .song {
    flex: 1 1 auto;
    min-width: 0;
    font-size: 1.4rem;
    font-weight: 600;
    line-height: 1.3;
    color: hsl(var(--white-color-hsl));
  }
  .theme-right-top {
    display: inline-flex;
    align-items: center;
    gap: .45rem;
    flex-shrink: 0;
  }
  .kind {
    min-width: 3.9rem;
    padding: .2rem .65rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.76);
    font-size: 1.1rem;
    font-weight: 700;
    letter-spacing: .04em;
    line-height: 1.25;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .kind.op {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .theme-line-2 .artist {
    flex: 1 1 auto;
    min-width: 0;
    font-size: 1.2rem;
    line-height: 1.3;
    color: hsla(var(--white-color-hsl), 0.58);
  }
  .theme-ep-text {
    flex: 0 1 auto;
    max-width: 48%;
    font-size: 1.15rem;
    line-height: 1.3;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.68);
    text-align: right;
    white-space: nowrap;
  }
  .theme-ep-kicker {
    font-size: 1rem;
    font-weight: 700;
    letter-spacing: .04em;
    color: hsla(var(--white-color-hsl), 0.42);
    margin-right: .15rem;
  }
  .tag {
    padding: .2rem .55rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.72);
    font-size: 1.05rem;
    font-weight: 600;
    line-height: 1.25;
  }
  .spoiler-tag {
    border: 0;
    background: hsla(var(--white-color-hsl), 0.1);
    color: hsla(var(--white-color-hsl), 0.8);
  }
  .nsfw-tag {
    background: hsla(var(--danger-fill-hsl), 0.22);
    color: var(--danger-ink);
  }
  .pager {
    display: inline-flex;
    align-items: center;
    gap: .4rem;
  }
  .page-btn,
  .expand-btn {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    height: 2.6rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color-light);
    color: hsla(var(--white-color-hsl), 0.72);
    scale: 1 !important;
    transition: background-color .15s ease, color .15s ease, opacity .15s ease;
  }
  .page-btn {
    width: 2.6rem;
    padding: 0;
  }
  .expand-btn {
    gap: .4rem;
    padding: 0 .75rem;
    font-size: 1.15rem;
    font-weight: 600;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .page-btn:disabled {
    opacity: .35;
    cursor: default;
  }
  /* A phone: compact pixel sizing matching mobile card geometry. */
  :global(:root.phone) .themes {
    padding-top: 12px;
  }
  :global(:root.phone) .theme-list {
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
  }
  :global(:root.phone) .theme-row {
    grid-template-columns: 30px minmax(0, 1fr);
    column-gap: 9px;
    row-gap: 2px;
    min-height: 48px;
    padding: 8px 10px;
    border: 0;
    border-radius: 0.4rem;
  }
  :global(:root.phone:not(.gamepad-nav)) .theme-row,
  :global(:root.phone.gamepad-nav) .theme-row:not(:focus) {
    background: var(--dark-color-light) !important;
  }
  :global(:root.phone) .theme-row.spoiler {
    border: 0;
  }
  :global(:root.phone) .play-pill {
    width: 30px;
    height: 30px;
    border-radius: 0.4rem;
  }
  :global(:root.phone) .theme-line-1,
  :global(:root.phone) .theme-line-2 {
    gap: 8px;
  }
  :global(:root.phone) .theme-line-1 .song {
    font-size: 13px;
    line-height: 17px;
  }
  :global(:root.phone) .theme-right-top {
    gap: 4px;
  }
  :global(:root.phone) .kind {
    min-width: 36px;
    padding: 1.5px 6px;
    border-radius: 0.4rem;
    font-size: 10.5px;
    line-height: 14px;
  }
  :global(:root.phone) .spoiler-tag,
  :global(:root.phone) .nsfw-tag {
    padding: 1.5px 5px;
    border-radius: 0.4rem;
    font-size: 10px;
    line-height: 14px;
  }
  :global(:root.phone) .theme-line-2 .artist {
    font-size: 11.5px;
    line-height: 15px;
  }
  :global(:root.phone) .theme-ep-text {
    max-width: 45%;
    font-size: 11px;
    line-height: 15px;
  }
  :global(:root.phone) .theme-ep-kicker {
    font-size: 9.5px;
    margin-right: 1px;
  }
  :global(:root.tv) .theme-row:focus .song,
  :global(:root.tv) .theme-row:focus .kind,
  :global(:root.tv) .theme-row:focus .play-pill,
  :global(:root.tv) .theme-row:focus .tag,
  :global(:root.gamepad-nav) .theme-row:focus .song,
  :global(:root.gamepad-nav) .theme-row:focus .kind,
  :global(:root.gamepad-nav) .theme-row:focus .play-pill,
  :global(:root.gamepad-nav) .theme-row:focus .tag {
    color: var(--tv-ink-focus) !important;
  }
  :global(:root.tv) .theme-row:focus .kind,
  :global(:root.tv) .theme-row:focus .play-pill,
  :global(:root.tv) .theme-row:focus .tag,
  :global(:root.gamepad-nav) .theme-row:focus .kind,
  :global(:root.gamepad-nav) .theme-row:focus .play-pill,
  :global(:root.gamepad-nav) .theme-row:focus .tag {
    background: var(--tv-chip-on-focus-bg) !important;
    border-color: transparent !important;
  }
  :global(:root.tv) .theme-row:focus .artist,
  :global(:root.tv) .theme-row:focus .theme-ep-text,
  :global(:root.tv) .theme-row:focus .theme-ep-kicker,
  :global(:root.gamepad-nav) .theme-row:focus .artist,
  :global(:root.gamepad-nav) .theme-row:focus .theme-ep-text,
  :global(:root.gamepad-nav) .theme-row:focus .theme-ep-kicker {
    color: var(--tv-ink-focus-muted) !important;
  }
  :global(:root.tv) .page-btn,
  :global(:root.tv) .expand-btn {
    height: 3.1rem;
    font-size: 1.3rem;
  }
  :global(:root.tv) .page-btn {
    width: 3.1rem;
  }
  :global(:root.phone) .page-btn {
    width: 36px;
    height: 36px;
    min-height: 36px;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
  }
  :global(:root.phone) .expand-btn {
    height: 36px;
    min-height: 36px;
    padding: 0 10px;
    border-radius: 0.4rem;
    font-size: 12px;
  }
</style>
