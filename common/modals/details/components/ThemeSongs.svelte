<script>
  import { tick } from 'svelte'
  import { Play, ChevronLeft, ChevronRight, EyeOff } from 'lucide-svelte'
  import SectionHead from '@/modals/details/components/SectionHead.svelte'
  import { click } from '@/modules/lib/click.js'
  import { modal } from '@/modules/navigation.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { showVideoExtras, videoSourcesFor } from '@/modules/anime/showVideoExtras.js'

  /**
   * Embeddable AnimeThemes opening & ending credits (ported from lycoris-cafe-v2):
   * one compact row per credit, arrow-paginated from the section head (`‹ ›`), four to a page
   * (or as many as fit flush beside the trailer when `paired` + `maxHeightPx` are set).
   * Clicking any row opens that credit in the large video modal; spoiler-tagged themes blur
   * until clicked once to reveal.
   */
  export let media = null
  export let hasSpoiler = false
  /** Standing beside the trailer: compact head, single column of tighter rows matched to trailer height. */
  export let paired = false
  /** Trailer shell height in px when paired; pages size themselves to fill it flush. */
  export let maxHeightPx = null
  /** Whether there is at least one theme to show; the page reads it to pair with Videos. */
  export let present = false

  const DEFAULT_PAGE_SIZE = 4
  const MIN_PAIRED_PAGE_SIZE = 3

  $: extras = showVideoExtras(media)
  $: rawThemes = videoSourcesFor(media, $extras).filter((source) => source.source === 'animethemes')
  // Group Openings together first, then Endings (instead of interleaving OP 1 / ED 1 / OP 2).
  $: themes = [
    ...rawThemes.filter((t) => t.themeType === 'OP'),
    ...rawThemes.filter((t) => t.themeType === 'ED'),
    ...rawThemes.filter((t) => t.themeType !== 'OP' && t.themeType !== 'ED')
  ]
  $: present = themes.length > 0
  $: hasOp = themes.some((t) => t.themeType === 'OP')
  $: hasEd = themes.some((t) => t.themeType === 'ED')
  $: heading = hasOp && hasEd ? 'Openings & Endings' : hasOp ? 'Openings' : 'Endings'
  $: completed = media?.mediaListEntry?.status === 'COMPLETED'

  let page = 0
  let revealed = new Set()
  let loadedFor = null
  $: if (media?.id !== loadedFor) {
    loadedFor = media?.id
    page = 0
    revealed = new Set()
  }

  let rowHeightPx = 0
  let rowGapPx = 0

  $: effectivePageSize = (!paired || !maxHeightPx || maxHeightPx <= 0 || rowHeightPx <= 0)
    ? DEFAULT_PAGE_SIZE
    : Math.max(MIN_PAIRED_PAGE_SIZE, Math.floor((maxHeightPx + rowGapPx + 2) / (rowHeightPx + rowGapPx)))
  $: totalPages = Math.ceil(themes.length / effectivePageSize)
  $: safePage = Math.min(page, Math.max(0, totalPages - 1))
  $: shown = themes.slice(safePage * effectivePageSize, (safePage + 1) * effectivePageSize)
  $: fitToTrailer = Boolean(paired && maxHeightPx && maxHeightPx > 0 && shown.length >= 2)

  function watchRows (list) {
    const measure = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
      const height = 5.2 * rem
      const parsedGap = parseFloat(getComputedStyle(list).rowGap)
      const gap = Number.isFinite(parsedGap) ? parsedGap : 0.8 * rem
      if (height !== rowHeightPx) rowHeightPx = height
      if (gap !== rowGapPx) rowGapPx = gap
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

{#if themes.length}
  <section class='theme-songs' class:paired>
    {#if totalPages > 1}
      <SectionHead compact={paired}>
        {heading}
        <svelte:fragment slot='trail'>
          <div class='pager'>
            <button
              type='button'
              class='page-btn not-reactive pointer'
              aria-label='Previous themes'
              disabled={safePage === 0}
              on:click={(event) => turn(-1, event)}
            >
              <ChevronLeft size='1.7rem' strokeWidth={2.4} />
            </button>
            <button
              type='button'
              class='page-btn not-reactive pointer'
              aria-label='Next themes'
              disabled={safePage >= totalPages - 1}
              on:click={(event) => turn(1, event)}
            >
              <ChevronRight size='1.7rem' strokeWidth={2.4} />
            </button>
          </div>
        </svelte:fragment>
      </SectionHead>
    {:else}
      <SectionHead compact={paired}>{heading}</SectionHead>
    {/if}

    <div class='themes'>
      <div
        class='theme-list'
        class:fit-height={fitToTrailer}
        style:height={fitToTrailer ? `${maxHeightPx}px` : undefined}
        use:watchRows
      >
        {#each shown as theme (theme.key)}
          {@const isSpoiler = Boolean(theme.spoiler && !completed)}
          {@const isNsfw = Boolean(theme.nsfw)}
          {@const guarded = isSpoiler || isNsfw}
          {@const locked = guarded && !revealed.has(theme.key)}
          {@const epRanges = parseEpisodeRanges(theme.episodes, media)}
          {@const epText = epRanges.join(', ')}
          <button
            type='button'
            class='theme-row not-reactive bg-dark-light pointer text-left'
            class:spoiler={locked}
            title={locked ? `${guardWords(isSpoiler, isNsfw)}${theme.notes ? `\n${theme.notes}` : ''}\nClick to reveal` : (guarded && theme.notes ? theme.notes : undefined)}
            use:click={() => openTheme(theme)}
          >
            <span class='play-pill d-inline-flex align-items-center justify-content-center' aria-hidden='true'>
              {#if locked}
                <EyeOff size={SUPPORTS.isPhone ? '14' : '1.4rem'} />
              {:else}
                <Play size={SUPPORTS.isPhone ? '13' : '1.3rem'} fill='currentColor' />
              {/if}
            </span>
            <span class='theme-line-1'>
              <span class='song text-truncate' class:text-spoiler={locked && isSpoiler && hasSpoiler} title={!(locked && isSpoiler && hasSpoiler) ? (theme.songTitle || undefined) : undefined} data-tip-overflow>{theme.songTitle || theme.tag || theme.label}</span>
              <span class='theme-right-top'>
                {#if isSpoiler && !SUPPORTS.isPhone}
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
    gap: .7rem;
  }
  .theme-list.fit-height {
    grid-auto-rows: 1fr;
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
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
    border-radius: var(--base-border-radius, .4rem);
    color: hsl(var(--white-color-hsl));
    transition: background-color .15s ease, border-color .15s ease;
  }
  .paired .theme-row {
    grid-template-columns: 3rem minmax(0, 1fr);
    column-gap: .95rem;
    min-height: 0;
    padding: .7rem 1rem;
  }
  .theme-row.spoiler {
    border-style: dashed;
    border-color: hsla(var(--white-color-hsl), 0.16);
  }
  .theme-row:hover, .theme-row:focus-visible {
    background: var(--dark-color-very-light) !important;
    border-color: hsla(var(--white-color-hsl), 0.14);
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
    border: var(--base-border-width, 1px) dashed hsla(var(--white-color-hsl), 0.22);
    color: hsla(var(--white-color-hsl), 0.78);
  }
  .nsfw-tag {
    background: color-mix(in srgb, var(--danger-color) 20%, transparent);
    color: color-mix(in srgb, var(--danger-color) 35%, hsl(var(--white-color-hsl)));
  }
  .pager {
    display: inline-flex;
    align-items: center;
    gap: .5rem;
  }
  .page-btn {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 2.8rem;
    height: 2.8rem;
    padding: 0;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color-light);
    color: hsla(var(--white-color-hsl), 0.72);
    transition: background-color .15s ease, color .15s ease, opacity .15s ease;
  }
  .page-btn:disabled {
    opacity: .35;
    cursor: default;
  }
  .page-btn:not(:disabled):hover, .page-btn:not(:disabled):focus-visible {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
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
  :global(:root.tv) .theme-row:focus,
  :global(:root.tv) .page-btn:not(:disabled):focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .theme-row:focus .song,
  :global(:root.tv) .theme-row:focus .kind,
  :global(:root.tv) .theme-row:focus .play-pill,
  :global(:root.tv) .theme-row:focus .tag,
  :global(:root.tv) .theme-row:focus :global(svg),
  :global(:root.tv) .page-btn:not(:disabled):focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .theme-row:focus .kind,
  :global(:root.tv) .theme-row:focus .play-pill,
  :global(:root.tv) .theme-row:focus .tag {
    background: rgba(14, 16, 21, 0.12) !important;
    border-color: transparent !important;
  }
  :global(:root.tv) .theme-row:focus .artist,
  :global(:root.tv) .theme-row:focus .theme-ep-text,
  :global(:root.tv) .theme-row:focus .theme-ep-kicker {
    color: rgba(14, 16, 21, 0.72) !important;
  }
  :global(:root.phone) .page-btn {
    width: 28px;
    height: 28px;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
  }
</style>
