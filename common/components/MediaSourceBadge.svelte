<script context='module'>
  import { derived } from 'svelte/store'
  import { offlineEpisodes } from '@/modules/remoteServer/offlineCache.js'
  import { libraryDiskMap } from '@/modules/library/diskMap.js'
  import { episodeNumber } from '@/modules/anime/joinedFile.js'

  /** Shared O(1) index of offline-cached episode numbers by AniList media ID. */
  const offlineByMedia = derived(offlineEpisodes, ($off) => {
    /** @type {Map<number, Set<number>>} */
    const map = new Map()
    for (const item of Object.values($off || {})) {
      const id = Number(item?.anilistId)
      if (!Number.isSafeInteger(id) || id <= 0) continue
      let set = map.get(id)
      if (!set) { set = new Set(); map.set(id, set) }
      const first = Number(item?.span?.first)
      const last = Number(item?.span?.last)
      if (Number.isFinite(first) && Number.isFinite(last) && last >= first && last - first <= 500) {
        for (let n = first; n <= last; n++) if (n >= 0) set.add(n)
      } else {
        const ep = episodeNumber(item?.episode)
        if (ep != null) set.add(ep)
      }
    }
    return map
  })

  /** Shared O(1) index of scanned local-disk episode numbers by AniList media ID. */
  const diskByMedia = derived(libraryDiskMap, ($disk) => {
    /** @type {Map<number, Set<number>>} */
    const map = new Map()
    for (const entry of Object.values($disk || {})) {
      const id = Number(entry?.mediaId)
      if (!Number.isSafeInteger(id) || id <= 0) continue
      let set = map.get(id)
      if (!set) { set = new Set(); map.set(id, set) }
      const first = Number(entry?.span?.first)
      const last = Number(entry?.span?.last)
      if (Number.isFinite(first) && Number.isFinite(last) && last >= first && last - first <= 500) {
        for (let n = first; n <= last; n++) set.add(n)
      } else {
        const ep = episodeNumber(entry?.episode)
        if (ep != null) set.add(ep)
      }
    }
    return map
  })
</script>

<script>
  import { Server, HardDrive, Download } from 'lucide-svelte'
  import { remoteServerEnabled, remoteServerLabel, remoteEpisodesByMedia } from '@/modules/remoteServer/client.js'
  import { summarizeMediaAvailability } from '@/modules/mediaSources.js'

  /** @type {number | null | undefined} */
  export let mediaId = null
  /** Specific episode number, or null for a show-level summary. @type {number | null | undefined} */
  export let episode = null
  /** Visual layout: 'poster' (overlay pill on artwork), 'inline' (chip in metadata/rows), or 'compact'. @type {'poster' | 'inline' | 'compact'} */
  export let variant = 'poster'
  /** Include local disk/torrent availability (turn off where the card already renders a local-disk bar). */
  export let includeLocal = true
  /** Optional pre-computed local episodes set/array for this show. @type {Set<number> | number[] | null} */
  export let localEpisodes = null
  let className = ''
  export { className as class }

  $: id = Number(mediaId)
  $: validId = Number.isSafeInteger(id) && id > 0
  $: remoteEps = validId && $remoteServerEnabled ? ($remoteEpisodesByMedia.get(id) || null) : null
  $: offSet = validId ? ($offlineByMedia.get(id) || null) : null
  $: locSet = includeLocal ? (localEpisodes != null ? localEpisodes : (validId ? ($diskByMedia.get(id) || null) : null)) : null

  $: info = validId
    ? summarizeMediaAvailability({
        remoteEnabled: $remoteServerEnabled,
        remoteLabel: $remoteServerLabel || 'PC',
        remoteEpisodes: remoteEps,
        offlineEpisodes: offSet,
        localEpisodes: locSet,
        episode,
        includeLocal
      })
    : { kind: null, label: '', shortLabel: '', tooltip: '' }
</script>

{#if info.kind}
  <span
    class='media-source-badge is-{variant} kind-{info.kind} {className}'
    title={variant === 'poster' ? undefined : info.tooltip}
    aria-label={info.tooltip}
  >
    {#if info.kind === 'remote'}
      <Server size={variant === 'compact' ? '1.15rem' : '1.25rem'} strokeWidth={2.2} class='msb-icon' aria-hidden='true' />
    {:else if info.kind === 'offline'}
      <Download size={variant === 'compact' ? '1.15rem' : '1.25rem'} strokeWidth={2.2} class='msb-icon' aria-hidden='true' />
    {:else}
      <HardDrive size={variant === 'compact' ? '1.15rem' : '1.25rem'} strokeWidth={2.2} class='msb-icon' aria-hidden='true' />
    {/if}
    <span class='msb-label'>{variant === 'compact' ? info.shortLabel : info.label}</span>
  </span>
{/if}

<style>
  .media-source-badge {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    max-width: 100%;
    white-space: nowrap;
    line-height: 1;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    user-select: none;
    pointer-events: none;
  }
  .media-source-badge :global(.msb-icon) {
    flex-shrink: 0;
  }
  .msb-label {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* Overlay badge on show/episode posters */
  .media-source-badge.is-poster {
    height: 2.2rem;
    padding: 0 0.55rem;
    border-radius: var(--base-border-radius, 0.4rem);
    font-size: 1.05rem;
    background: hsla(var(--dark-color-hsl), 0.84);
    border: 0;
    color: hsla(var(--white-color-hsl), 0.94);
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
    box-shadow: 0 1px 4px hsla(var(--black-color-hsl), 0.35);
  }
  :global(:root.phone) .media-source-badge.is-poster {
    height: 22px;
  }
  :global(:root.tv) .media-source-badge.is-poster {
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    background: var(--dark-color);
  }
  .media-source-badge.is-poster.kind-remote :global(.msb-icon) {
    color: var(--current-color);
  }
  .media-source-badge.is-poster.kind-offline :global(.msb-icon) {
    color: var(--completed-color);
  }
  .media-source-badge.is-poster.kind-local :global(.msb-icon) {
    color: var(--disk-color, var(--warning-color));
  }

  /* Inline chip for metadata rows (Library rows, Details episode rows) — borderless tinted chips matching WeekEntry / CalendarEntry */
  .media-source-badge.is-inline,
  .media-source-badge.is-compact {
    padding: 0.22rem 0.55rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    font-size: 1.05rem;
    pointer-events: auto;
    background: hsla(var(--white-color-hsl), 0.14);
    color: var(--msb-hue, hsl(var(--white-color-hsl)));
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .media-source-badge.is-inline,
    .media-source-badge.is-compact {
      background: color-mix(in srgb, var(--msb-hue, hsl(var(--white-color-hsl))) 20%, transparent);
      color: color-mix(in srgb, var(--msb-hue, hsl(var(--white-color-hsl))) 55%, hsl(var(--white-color-hsl)));
    }
  }
  .media-source-badge.is-compact {
    padding: 0.16rem 0.45rem;
    font-size: 1rem;
  }
  .media-source-badge.is-inline.kind-remote,
  .media-source-badge.is-compact.kind-remote {
    --msb-hue: var(--current-color);
  }
  .media-source-badge.is-inline.kind-offline,
  .media-source-badge.is-compact.kind-offline {
    --msb-hue: var(--completed-color);
  }
  .media-source-badge.is-inline.kind-local,
  .media-source-badge.is-compact.kind-local {
    --msb-hue: var(--disk-color, var(--warning-color));
  }

  @media (pointer: coarse) {
    .media-source-badge.is-poster {
      font-size: 1.15rem;
      padding: 0.3rem 0.58rem;
    }
  }
</style>
