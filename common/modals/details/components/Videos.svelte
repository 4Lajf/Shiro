<script>
  import { tick } from 'svelte'
  import { Play, Music, ExternalLink, EyeOff, ChevronLeft, ChevronRight } from 'lucide-svelte'
  import SectionHead from '@/modals/details/components/SectionHead.svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import { click } from '@/modules/lib/click.js'
  import { modal } from '@/modules/navigation.js'
  import { COMMON } from '@/modules/bridge.js'
  import { resizeObserver } from '@/modules/util.js'
  import { youTubeEmbedOrigin, youTubeFallback } from '@/modules/lib/youtube.js'
  import { showVideoExtras, videoSourcesFor } from '@/modules/anime/showVideoExtras.js'

  /** The show's playable videos on its page: one compact 16:9 player with flush rectangular tabs along its top edge
   * to switch between trailers, MAL PVs, embeddable AnimeThemes openings/endings, and YouTube music videos.
   * Shows a poster until pressed so opening a show loads no video; once playing, switching tabs plays immediately
   * (except spoiler-tagged themes, which stay behind a spoiler warning until explicitly played). */
  export let media = null
  /** Standing beside the people you follow: the compact head, and the player as wide as its half. */
  export let paired = false
  /** Whether the viewer's spoiler settings apply to this show. */
  export let hasSpoiler = false
  /** Whether there is anything to show; the page reads it to place this section. */
  export let present = false

  $: extras = showVideoExtras(media)
  $: sources = videoSourcesFor(media, $extras)
  // Openings & endings have their own ThemeSongs section, so keep Trailers & Videos for trailers, PVs, and music videos.
  $: videos = sources.filter((source) => source.source !== 'animethemes' && (source.youtubeId || source.videoUrl))
  $: present = videos.length > 0
  $: completed = media?.mediaListEntry?.status === 'COMPLETED'

  let chosen = null
  let playing = false
  let loading = false
  let videoFailed = false
  let revealed = new Set()
  let shownFor = null
  $: if (media?.id !== shownFor) {
    shownFor = media?.id
    chosen = null
    playing = false
    loading = false
    videoFailed = false
    revealed = new Set()
  }
  $: current = videos.find((source) => source.key === chosen) || videos[0] || null
  $: currentSpoiler = Boolean(current?.spoiler && !completed)
  $: currentNsfw = Boolean(current?.nsfw)
  $: currentGuarded = currentSpoiler || currentNsfw
  $: currentLocked = Boolean(currentGuarded && !revealed.has(current.key))
  // The larger / fullscreen player opens over the page: this one stops, so two videos never play at once.
  $: if ($modal[modal.TRAILER]) stop()

  function stop () {
    playing = false
    loading = false
    videoFailed = false
  }

  /** @param {boolean} spoiler @param {boolean} nsfw */
  function guardWords (spoiler, nsfw) {
    if (spoiler && nsfw) return 'Contains spoilers & NSFW content'
    if (spoiler) return 'Contains spoilers'
    return 'NSFW content'
  }

  /** @param {{ key: string, youtubeId?: string, spoiler?: boolean, nsfw?: boolean }} source @param {Event} [event] */
  function choose (source, event) {
    event?.currentTarget?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })
    const guarded = Boolean((source?.spoiler && !completed) || source?.nsfw)
    const locked = guarded && !revealed.has(source.key)
    if (source.key === current?.key) {
      if (!playing) start()
      return
    }
    chosen = source.key
    videoFailed = false
    if (locked) {
      playing = false
      loading = false
    } else if (playing) {
      loading = Boolean(source.youtubeId)
    }
  }

  function start () {
    if (!current) return
    if (currentLocked) revealed = new Set([...revealed, current.key])
    playing = true
    videoFailed = false
    loading = Boolean(current.youtubeId)
  }

  let tabStripEl = null
  let canScrollLeft = false
  let canScrollRight = false

  function syncTabScroll () {
    if (!tabStripEl) {
      canScrollLeft = false
      canScrollRight = false
      return
    }
    const max = tabStripEl.scrollWidth - tabStripEl.clientWidth
    canScrollLeft = tabStripEl.scrollLeft > 2
    canScrollRight = max - tabStripEl.scrollLeft > 2
  }

  const watchTabs = resizeObserver(() => syncTabScroll())
  $: if (videos.length && tabStripEl) tick().then(syncTabScroll)

  /** @param {-1 | 1} direction */
  function stepTabs (direction) {
    if (!tabStripEl) return
    const delta = Math.max(160, Math.round(tabStripEl.clientWidth * 0.65))
    tabStripEl.scrollBy({ left: direction * delta, behavior: 'smooth' })
  }

  /** Scroll the browser tab strip horizontally with a mouse wheel when it overflows. @param {WheelEvent} event */
  function scrollTabs (event) {
    const strip = event.currentTarget
    if (!strip || strip.scrollWidth <= strip.clientWidth) return
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
      event.preventDefault()
      strip.scrollLeft += event.deltaY
    }
  }
</script>

{#if videos.length}
  <SectionHead compact={paired}>Trailers &amp; Videos</SectionHead>
  <div class='videos' class:paired>
    <div class='player-shell bg-dark-light'>
      {#if videos.length > 1}
        <div class='tab-strip-wrap position-relative'>
          <div class='tab-strip' role='tablist' aria-label='Trailers and videos' bind:this={tabStripEl} use:watchTabs on:scroll={syncTabScroll} on:wheel={scrollTabs}>
            {#each videos as source (source.key)}
              {@const active = source.key === current?.key}
              {@const tabSpoiler = Boolean(source.spoiler && !completed)}
              {@const tabNsfw = Boolean(source.nsfw)}
              {@const tabGuarded = tabSpoiler || tabNsfw}
              {@const extraTitle = source.fullLabel && source.fullLabel !== source.label ? source.fullLabel : null}
              <button
                type='button'
                role='tab'
                class='browser-tab not-reactive pointer'
                class:active
                class:theme-tab={source.source === 'animethemes'}
                aria-selected={active}
                title={tabGuarded ? `${source.fullLabel || source.label}\n${guardWords(tabSpoiler, tabNsfw)}` : (extraTitle || undefined)}
                use:click={(event) => choose(source, event)}>
                <span class='tab-icon' aria-hidden='true'>
                  {#if tabGuarded}
                    <EyeOff size='1.2rem' />
                  {:else if source.source === 'animethemes'}
                    <Music size='1.2rem' />
                  {:else}
                    <Play size='1.1rem' fill='currentColor' />
                  {/if}
                </span>
                <span class='tab-label' title={!tabGuarded && !extraTitle ? source.label : undefined} data-tip-overflow>{source.label}</span>
              </button>
            {/each}
          </div>
          {#if canScrollLeft}
            <button type='button' class='tab-nav left not-reactive pointer d-flex align-items-center justify-content-center' aria-label='Scroll videos left' use:click={() => stepTabs(-1)}>
              <ChevronLeft size='1.45rem' />
            </button>
          {/if}
          {#if canScrollRight}
            <button type='button' class='tab-nav right not-reactive pointer d-flex align-items-center justify-content-center' aria-label='Scroll videos right' use:click={() => stepTabs(1)}>
              <ChevronRight size='1.45rem' />
            </button>
          {/if}
        </div>
      {/if}
      {#if current}
        <div class='screen position-relative overflow-hidden bg-dark-light'>
          {#if playing}
            {#key current.key}
              {#if current.youtubeId}
                {#await youTubeEmbedOrigin() then youtubeServer}
                  <SmartImage class='still position-absolute w-full h-full' images={[`https://i.ytimg.com/vi/${current.youtubeId}/maxresdefault.jpg`, `https://i.ytimg.com/vi/${current.youtubeId}/hqdefault.jpg`, media?.bannerImage, './no_image_episode.jpg']} hidden={!loading} />
                  <iframe
                    class='position-absolute w-full h-full top-0 left-0 border-0'
                    class:d-none={loading}
                    title={current.fullLabel || current.label}
                    aria-label={current.fullLabel || current.label}
                    allow='autoplay'
                    allowfullscreen
                    on:load={() => { loading = false }}
                    use:youTubeFallback
                    src={`${youtubeServer}/embed/${current.youtubeId}?autoplay=1&vq=medium&cc_lang_pref=ja`} />
                {/await}
              {:else if current.videoUrl}
                {#if videoFailed}
                  <div class='fallback position-absolute w-full h-full d-flex flex-column align-items-center justify-content-center text-center p-20'>
                    <div class='fallback-title'>Could not play {current.label}</div>
                    <div class='fallback-actions d-flex align-items-center'>
                      <button type='button' class='btn btn-sm pointer' use:click={start}>Retry</button>
                      {#if current.pageUrl}
                        <button type='button' class='btn btn-sm d-inline-flex align-items-center pointer' use:click={() => COMMON.openURI(current.pageUrl)}>
                          <ExternalLink size='1.3rem' class='mr-5' />AnimeThemes
                        </button>
                      {/if}
                    </div>
                  </div>
                {:else}
                  <!-- svelte-ignore a11y-media-has-caption -->
                  <video
                    class='theme-video position-absolute w-full h-full top-0 left-0'
                    controls
                    autoplay
                    playsinline
                    preload='metadata'
                    src={current.videoUrl}
                    on:error={() => { videoFailed = true }} />
                {/if}
              {/if}
            {/key}
          {:else}
            <button type='button' class='poster not-reactive position-absolute w-full h-full p-0 border-0 pointer' class:spoiler-poster={currentLocked} aria-label={currentLocked ? `Reveal and play spoiler ${current.label}` : `Play ${current.fullLabel || current.label}`} use:click={start}>
              <SmartImage class='still w-full h-full {currentLocked ? "spoiler-still" : ""}' images={current.youtubeId
                ? [`https://i.ytimg.com/vi/${current.youtubeId}/maxresdefault.jpg`, `https://i.ytimg.com/vi/${current.youtubeId}/hqdefault.jpg`, media?.bannerImage, media?.coverImage?.extraLarge, './no_image_episode.jpg']
                : [media?.bannerImage, media?.coverImage?.extraLarge, './no_image_episode.jpg']} />
              <span class='shade position-absolute' aria-hidden='true'></span>
              {#if currentLocked}
                <span class='spoiler-gate position-absolute d-flex flex-column align-items-center justify-content-center text-center' aria-hidden='true'>
                  <span class='spoiler-badge d-inline-flex align-items-center'><EyeOff size='1.5rem' />{guardWords(currentSpoiler, currentNsfw)}</span>
                  {#if current.notes}
                    <span class='spoiler-note'>{current.notes}</span>
                  {/if}
                  <span class='spoiler-cta'>Click to play</span>
                </span>
              {:else}
                <span class='play-mark position-absolute d-flex align-items-center justify-content-center' aria-hidden='true'><Play size='2rem' fill='currentColor' /></span>
              {/if}
              <span class='now position-absolute text-left'>
                {#if current.source === 'animethemes'}
                  <span class='now-head d-inline-flex align-items-center'>
                    <span class='now-badge' class:ed={current.themeType === 'ED'}>{current.tag || current.label}</span>
                    {#if currentSpoiler}
                      <span class='now-spoiler d-inline-flex align-items-center'><EyeOff size='1.1rem' />Spoiler</span>
                    {/if}
                    {#if currentNsfw}
                      <span class='now-nsfw d-inline-flex align-items-center'>NSFW</span>
                    {/if}
                    {#if current.nc || current.resolution}
                      <span class='now-meta'>{[current.nc && 'NC', current.resolution && `${current.resolution}p`].filter(Boolean).join(' · ')}</span>
                    {/if}
                  </span>
                  <span class='now-title d-block' class:text-spoiler={currentLocked && currentSpoiler && hasSpoiler}>{current.songTitle || current.label}</span>
                  {#if current.artistText}
                    <span class='now-sub d-block' class:text-spoiler={currentLocked && currentSpoiler && hasSpoiler}>by {current.artistText}</span>
                  {/if}
                {:else}
                  <span class='now-title d-block'>{current.label}</span>
                {/if}
              </span>
            </button>
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .videos {
    padding-top: 2rem;
  }
  .videos.paired {
    padding-top: 1.4rem;
  }
  .player-shell {
    max-width: 60rem;
    border-radius: .8rem;
    overflow: hidden;
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
  }
  .videos.paired .player-shell {
    max-width: none;
  }
  /* Flat rectangular tabs flush along the top of the video frame; tabs keep their natural readable width and scroll cleanly. */
  .tab-strip-wrap {
    background: var(--dark-color-dim);
    box-shadow: inset 0 calc(var(--base-border-width, 1px) * -1) 0 hsla(var(--white-color-hsl), 0.06);
  }
  .tab-strip {
    display: flex;
    align-items: stretch;
    gap: 0;
    padding: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .tab-strip::-webkit-scrollbar {
    display: none;
  }
  .browser-tab {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: .6rem;
    flex: 0 0 auto;
    max-width: 18rem;
    height: 3.6rem;
    margin: 0;
    padding: 0 1.4rem;
    border: 0;
    border-right: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
    border-radius: 0;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.58);
    font-size: 1.25rem;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    transition: background-color .15s ease, color .15s ease, box-shadow .15s ease;
  }
  .browser-tab:hover, .browser-tab:focus-visible {
    color: hsl(var(--white-color-hsl));
    background: hsla(var(--white-color-hsl), 0.04);
  }
  .browser-tab.active {
    background: var(--dark-color-light);
    color: hsl(var(--white-color-hsl));
    font-weight: 600;
    box-shadow: inset 0 .2rem 0 hsla(var(--white-color-hsl), 0.85);
  }
  .tab-nav {
    position: absolute;
    top: 0;
    bottom: var(--base-border-width, 1px);
    width: 3.2rem;
    padding: 0;
    border: 0;
    color: hsla(var(--white-color-hsl), 0.72);
    transition: color .15s ease;
  }
  .tab-nav.left {
    left: 0;
    padding-right: .4rem;
    background: linear-gradient(90deg, var(--dark-color-dim) 60%, transparent 100%);
  }
  .tab-nav.right {
    right: 0;
    padding-left: .4rem;
    background: linear-gradient(270deg, var(--dark-color-dim) 60%, transparent 100%);
  }
  .tab-nav:hover, .tab-nav:focus-visible {
    color: hsl(var(--white-color-hsl));
  }
  .tab-icon {
    display: inline-flex;
    align-items: center;
    flex: none;
    opacity: .6;
    transition: opacity .15s ease, color .15s ease;
  }
  .browser-tab:hover .tab-icon, .browser-tab:focus-visible .tab-icon {
    opacity: .9;
  }
  .browser-tab.active .tab-icon {
    opacity: 1;
    color: hsl(var(--white-color-hsl));
  }
  .tab-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .screen {
    aspect-ratio: 16 / 9;
  }
  .screen :global(.still) {
    object-fit: cover;
    top: 0;
    left: 0;
  }
  .screen :global(.spoiler-still) {
    filter: blur(1.6rem) brightness(.55);
    scale: 1.08;
  }
  .spoiler-gate {
    top: 46%;
    left: 50%;
    translate: -50% -50%;
    gap: .55rem;
    max-width: 85%;
    padding: 1rem 1.5rem;
    border-radius: .6rem;
    border: var(--base-border-width, 1px) dashed hsla(var(--white-color-hsl), 0.24);
    background: hsla(var(--black-color-hsl), 0.65);
    backdrop-filter: blur(.6rem);
  }
  .spoiler-badge {
    gap: .6rem;
    font-size: 1.35rem;
    font-weight: 600;
    color: hsl(var(--white-color-hsl));
  }
  .spoiler-note {
    font-size: 1.2rem;
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .spoiler-cta {
    font-size: 1.15rem;
    font-weight: 500;
    color: hsla(var(--white-color-hsl), 0.58);
  }
  .now-spoiler, .now-nsfw {
    gap: .4rem;
    padding: .2rem .65rem;
    border-radius: var(--base-border-radius, .4rem);
    border: var(--base-border-width, 1px) dashed hsla(var(--white-color-hsl), 0.24);
    background: hsla(var(--black-color-hsl), 0.45);
    color: hsla(var(--white-color-hsl), 0.8);
    font-size: 1.05rem;
    font-weight: 600;
    line-height: 1.2;
  }
  .now-nsfw {
    border-style: solid;
    border-color: rgba(239, 68, 68, 0.45);
    border-color: color-mix(in srgb, var(--danger-color) 45%, transparent);
    background: rgba(127, 29, 29, 0.65);
    background: color-mix(in srgb, var(--danger-color) 24%, hsla(var(--black-color-hsl), 0.55));
    color: #fca5a5;
    color: color-mix(in srgb, var(--danger-color) 35%, hsl(var(--white-color-hsl)));
  }
  .theme-video {
    background: #000;
    object-fit: contain;
  }
  .poster {
    top: 0;
    left: 0;
    background: transparent;
    color: hsl(var(--white-color-hsl));
  }
  .shade {
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    background: linear-gradient(to top, hsla(var(--black-color-hsl), 0.82) 0%, hsla(var(--black-color-hsl), 0.18) 48%, hsla(var(--black-color-hsl), 0.28) 100%);
    transition: opacity .2s ease;
  }
  .play-mark {
    top: 50%;
    left: 50%;
    width: 5.6rem;
    height: 5.6rem;
    padding-left: .3rem;
    translate: -50% -50%;
    border-radius: 50%;
    background: hsla(var(--black-color-hsl), 0.55);
    box-shadow: 0 0 0 var(--base-border-width, 1px) hsla(var(--white-color-hsl), 0.25);
    backdrop-filter: blur(.6rem);
    transition: scale .2s ease, background-color .2s ease;
  }
  .poster:hover .play-mark, .poster:focus-visible .play-mark {
    scale: 1.08;
    background: hsla(var(--black-color-hsl), 0.72);
  }
  .poster:hover .shade, .poster:focus-visible .shade {
    opacity: .85;
  }
  .now {
    left: 1.4rem;
    right: 1.4rem;
    bottom: 1.2rem;
    text-shadow: 0 .1rem .8rem hsla(var(--black-color-hsl), 0.85);
  }
  .now-head {
    gap: .7rem;
    margin-bottom: .45rem;
  }
  .now-badge {
    display: inline-flex;
    align-items: center;
    padding: .2rem .7rem;
    border-radius: var(--base-border-radius, .4rem);
    background: hsla(var(--dark-color-hsl), 0.72);
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.22);
    backdrop-filter: blur(.4rem);
    color: hsl(var(--white-color-hsl));
    font-size: 1.1rem;
    font-weight: 700;
    letter-spacing: .04em;
    line-height: 1.2;
  }
  .now-badge.ed {
    border-color: hsla(var(--white-color-hsl), 0.14);
    color: hsla(var(--white-color-hsl), 0.85);
  }
  /* Android TV WebView: avoid backdrop-filter blur over trailer/video overlays + clean inset/spotlight focus treatments. */
  :global(:root.tv) .spoiler-gate,
  :global(:root.tv) .play-mark,
  :global(:root.tv) .now-badge {
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    background: rgba(14, 16, 22, 0.88);
  }
  :global(:root.tv) .browser-tab {
    transition: background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .poster :global(img) {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1));
  }
  :global(:root.tv) .poster {
    border-radius: var(--tv-radius-card, 0.4rem) !important;
  }
  :global(:root.tv) .poster:focus {
    outline: none !important;
    background-color: transparent !important;
    box-shadow: var(--tv-shadow-card) !important;
  }
  :global(:root.tv) .poster:focus :global(img) {
    transform: scale(1.06);
  }
  :global(:root.tv) .spoiler-gate {
    translate: none;
    transform: translate(-50%, -50%);
  }
  :global(:root.tv) .play-mark {
    border-radius: var(--base-border-radius, 0.4rem) !important;
    translate: none;
    transform: translate(-50%, -50%);
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 120ms ease, color 120ms ease;
  }
  :global(:root.tv) .poster:focus .play-mark {
    border-radius: var(--base-border-radius, 0.4rem) !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: translate(-50%, -50%) scale(var(--tv-scale-icon, 1.12));
  }
  :global(:root.tv) .browser-tab:focus,
  :global(:root.tv) .tab-nav:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .browser-tab:focus .tab-icon,
  :global(:root.tv) .tab-nav:focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
    opacity: 1;
  }
  .now-meta {
    font-size: 1.1rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.72);
    font-variant-numeric: tabular-nums;
  }
  .now-title {
    font-size: 1.35rem;
    font-weight: 600;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  .now-sub {
    margin-top: .15rem;
    font-size: 1.2rem;
    color: hsla(var(--white-color-hsl), 0.72);
    overflow-wrap: anywhere;
  }
  .fallback {
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    gap: 1.2rem;
    background: hsla(var(--black-color-hsl), 0.55);
  }
  .fallback-title {
    font-size: 1.4rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.85);
  }
  .fallback-actions {
    gap: .8rem;
  }
  /* A finger: the tabs are as tall as the app's other touch buttons and the tab and caption text is readable on a phone
     (review of 4 Dec). */
  @media (pointer: coarse) {
    .browser-tab {
      height: var(--button-height);
      font-size: 1.3rem;
    }
    .now-sub {
      font-size: 1.3rem;
    }
    .now-badge, .now-meta {
      font-size: 1.25rem;
    }
  }
  /* A TV: the tab and caption text is large enough to read from the sofa (review of 4 Dec). */
  :global(:root.tv) .browser-tab { font-size: 1.4rem; }
  :global(:root.tv) .now-sub { font-size: 1.35rem; }
  :global(:root.tv) .now-badge, :global(:root.tv) .now-meta { font-size: 1.3rem; }
  @media (hover: none) and (pointer: none) {
    .browser-tab { font-size: 1.4rem; }
    .now-sub { font-size: 1.35rem; }
    .now-badge, .now-meta { font-size: 1.3rem; }
  }
</style>
