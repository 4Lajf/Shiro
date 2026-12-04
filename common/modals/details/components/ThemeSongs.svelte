<script>
  import { Play, Maximize2, ChevronDown, EyeOff } from 'lucide-svelte'
  import SectionHead from '@/modals/details/components/SectionHead.svelte'
  import { click } from '@/modules/lib/click.js'
  import { modal } from '@/modules/navigation.js'
  import { showVideoExtras, videoSourcesFor } from '@/modules/anime/showVideoExtras.js'

  /** Embeddable AnimeThemes opening & ending credits under Trailers and Following: shows the first three
   * credits immediately (one full row on desktop) and folds the rest behind "Show more". Clicking any row opens that
   * theme in the large video modal; AnimeThemes spoiler-tagged themes blur until clicked once to reveal. */
  export let media = null
  export let hasSpoiler = false

  const SHOWN = 3

  $: extras = showVideoExtras(media)
  $: themes = videoSourcesFor(media, $extras).filter((source) => source.source === 'animethemes')
  $: hasOp = themes.some((t) => t.themeType === 'OP')
  $: hasEd = themes.some((t) => t.themeType === 'ED')
  $: heading = hasOp && hasEd ? 'Openings & Endings' : hasOp ? 'Openings' : 'Endings'
  $: completed = media?.mediaListEntry?.status === 'COMPLETED'

  let all = false
  let revealed = new Set()
  let loadedFor = null
  $: if (media?.id !== loadedFor) {
    loadedFor = media?.id
    all = false
    revealed = new Set()
  }
  $: shown = all ? themes : themes.slice(0, SHOWN)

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
  <SectionHead>{heading}</SectionHead>
  <div class='themes pt-20'>
    <div class='theme-list'>
      {#each shown as theme (theme.key)}
        {@const isSpoiler = Boolean(theme.spoiler && !completed)}
        {@const isNsfw = Boolean(theme.nsfw)}
        {@const guarded = isSpoiler || isNsfw}
        {@const locked = guarded && !revealed.has(theme.key)}
        <button
          type='button'
          class='theme-row not-reactive bg-dark-light pointer text-left'
          class:spoiler={locked}
          title={locked ? `${guardWords(isSpoiler, isNsfw)}${theme.notes ? `\n${theme.notes}` : ''}\nClick to reveal` : (guarded && theme.notes ? theme.notes : undefined)}
          use:click={() => openTheme(theme)}>
          <span class='play-pill d-inline-flex align-items-center justify-content-center flex-shrink-0' aria-hidden='true'>
            {#if locked}
              <EyeOff size='1.35rem' />
            {:else}
              <Play size='1.3rem' fill='currentColor' />
            {/if}
          </span>
          <span class='kind flex-shrink-0 text-nowrap' class:op={theme.themeType === 'OP'} class:ed={theme.themeType === 'ED'}>
            {theme.tag || theme.label}
          </span>
          <span class='credit mw-0'>
            <span class='song text-truncate d-block' class:text-spoiler={locked && isSpoiler && hasSpoiler} title={!(locked && isSpoiler && hasSpoiler) ? (theme.songTitle || undefined) : undefined} data-tip-overflow>{theme.songTitle || theme.tag || theme.label}</span>
            {#if theme.artistText}
              <span class='artist text-truncate d-block' class:text-spoiler={locked && isSpoiler && hasSpoiler} title={!(locked && isSpoiler && hasSpoiler) ? `by ${theme.artistText}` : undefined} data-tip-overflow>by {theme.artistText}</span>
            {/if}
          </span>
          <span class='meta d-inline-flex align-items-center flex-shrink-0 text-nowrap'>
            {#if isSpoiler}
              <span class='tag spoiler-tag d-inline-flex align-items-center'><EyeOff size='1.05rem' />Spoiler</span>
            {/if}
            {#if isNsfw}
              <span class='tag nsfw-tag d-inline-flex align-items-center'>NSFW</span>
            {/if}
            {#if theme.episodes}
              <span class='ep'>ep {theme.episodes}</span>
            {/if}
            {#if theme.nc}
              <span class='tag'>NC</span>
            {/if}
            {#if theme.resolution}
              <span class='tag'>{theme.resolution}p</span>
            {/if}
            <span class='fs-icon d-inline-flex align-items-center' aria-hidden='true'><Maximize2 size='1.4rem' /></span>
          </span>
        </button>
      {/each}
    </div>
    {#if themes.length > SHOWN}
      <button
        type='button'
        class='more-toggle not-reactive pointer d-flex align-items-center justify-content-center w-full'
        aria-expanded={all}
        use:click={() => { all = !all }}>
        <span>{all ? 'Show less' : `Show more (${themes.length - SHOWN})`}</span>
        <span class='chevron d-inline-flex' class:up={all} aria-hidden='true'><ChevronDown size='1.5rem' /></span>
      </button>
    {/if}
  </div>
{/if}

<style>
  .theme-list {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, max(36rem, (100% - 1.6rem) / 3)), 1fr));
    gap: .8rem;
  }
  .theme-row {
    display: flex;
    align-items: center;
    gap: 1.1rem;
    min-width: 0;
    min-height: 5.4rem;
    padding: .9rem 1.4rem .9rem 1.1rem;
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
    border-radius: .6rem;
    color: hsl(var(--white-color-hsl));
    transition: background-color .15s ease, border-color .15s ease;
  }
  .theme-row.spoiler {
    border-style: dashed;
    border-color: hsla(var(--white-color-hsl), 0.16);
  }
  .theme-row:hover, .theme-row:focus-visible {
    background: hsla(var(--white-color-hsl), 0.08) !important;
    border-color: hsla(var(--white-color-hsl), 0.14);
  }
  .play-pill {
    width: 3.2rem;
    height: 3.2rem;
    padding-left: .15rem;
    border-radius: .5rem;
    background: hsla(var(--white-color-hsl), 0.07);
    color: hsla(var(--white-color-hsl), 0.72);
    transition: background-color .15s ease, color .15s ease;
  }
  .theme-row.spoiler .play-pill {
    padding-left: 0;
  }
  .theme-row:hover .play-pill, .theme-row:focus-visible .play-pill {
    background: hsla(var(--white-color-hsl), 0.18);
    color: hsl(var(--white-color-hsl));
  }
  .kind {
    min-width: 4.4rem;
    padding: .3rem .75rem;
    border-radius: var(--base-border-radius, .4rem);
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.1);
    background: hsla(var(--white-color-hsl), 0.04);
    color: hsla(var(--white-color-hsl), 0.72);
    font-size: 1.15rem;
    font-weight: 700;
    letter-spacing: .04em;
    line-height: 1.25;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .kind.op {
    background: hsla(var(--white-color-hsl), 0.11);
    border-color: hsla(var(--white-color-hsl), 0.18);
    color: hsl(var(--white-color-hsl));
  }
  .credit {
    flex: 1 1 0;
  }
  .song {
    font-size: 1.4rem;
    font-weight: 600;
    line-height: 1.3;
    color: hsl(var(--white-color-hsl));
  }
  .artist {
    margin-top: .2rem;
    font-size: 1.2rem;
    line-height: 1.3;
    color: hsla(var(--white-color-hsl), 0.58);
  }
  .meta {
    gap: .6rem;
    font-size: 1.15rem;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.5);
  }
  .ep {
    margin-right: .2rem;
  }
  .tag {
    padding: .2rem .55rem;
    border-radius: var(--base-border-radius, .35rem);
    background: hsla(var(--white-color-hsl), 0.06);
    color: hsla(var(--white-color-hsl), 0.65);
    font-size: 1.05rem;
    font-weight: 600;
    line-height: 1.2;
  }
  .spoiler-tag {
    gap: .35rem;
    border: var(--base-border-width, 1px) dashed hsla(var(--white-color-hsl), 0.22);
    color: hsla(var(--white-color-hsl), 0.78);
  }
  .nsfw-tag {
    border: var(--base-border-width, 1px) solid color-mix(in srgb, var(--danger-color) 42%, transparent);
    background: color-mix(in srgb, var(--danger-color) 20%, transparent);
    color: color-mix(in srgb, var(--danger-color) 35%, hsl(var(--white-color-hsl)));
  }
  .fs-icon {
    margin-left: .4rem;
    opacity: .45;
    transition: opacity .15s ease, color .15s ease;
  }
  .theme-row:hover .fs-icon, .theme-row:focus-visible .fs-icon {
    opacity: 1;
    color: hsl(var(--white-color-hsl));
  }
  .more-toggle {
    margin-top: .8rem;
    gap: .6rem;
    height: 3.6rem;
    padding: 0;
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
    border-radius: .6rem;
    background: hsla(var(--white-color-hsl), 0.03);
    color: hsla(var(--white-color-hsl), 0.62);
    font-size: 1.25rem;
    font-weight: 500;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    transition: background-color .15s ease, color .15s ease, border-color .15s ease;
  }
  .more-toggle:hover, .more-toggle:focus-visible {
    color: hsl(var(--white-color-hsl));
    background: hsla(var(--white-color-hsl), 0.07);
    border-color: hsla(var(--white-color-hsl), 0.12);
  }
  .chevron {
    transition: rotate .2s ease;
  }
  .chevron.up {
    rotate: 180deg;
  }
</style>
