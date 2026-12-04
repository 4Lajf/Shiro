<script>
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import { TvMinimalPlay, X, ExternalLink, ChevronDown, EyeOff } from 'lucide-svelte'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { click } from '@/modules/lib/click.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import NestedDropdown from '@/components/overlays/NestedDropdown.svelte'
  import { youTubeEmbedOrigin, youTubeFallback } from '@/modules/lib/youtube.js'
  import { modal } from '@/modules/navigation.js'
  import { COMMON } from '@/modules/bridge.js'
  import { showVideoExtras, videoSourcesFor } from '@/modules/anime/showVideoExtras.js'
  import { toast } from 'svelte-sonner'

  // The info page's one video area (owner 2026-11-03): AniList's trailer, MyAnimeList's trailers, AnimeThemes openings & endings,
  // the related music entries' videos (owner 2026-11-05) and the official streams, with a switcher between them. A YouTube or
  // AnimeThemes video plays here; any other stream opens in the browser.
  export let staticMedia
  export let hasSpoiler = false

  // The show's videos are loaded once and shared with the player on the page itself (showVideoExtras.js).
  let mediaId = null
  let selected = 0
  let loading = true
  let lastOpenToken = null
  let revealedSpoilers = new Set()
  $: if (staticMedia?.id !== mediaId) reset(staticMedia)
  $: extras = showVideoExtras(staticMedia)
  $: sources = videoSourcesFor(staticMedia, $extras)
  $: current = sources[Math.min(selected, Math.max(0, sources.length - 1))]
  $: completed = staticMedia?.mediaListEntry?.status === 'COMPLETED'
  $: currentSpoiler = Boolean(current?.spoiler && !completed)
  $: currentNsfw = Boolean(current?.nsfw)
  $: currentLocked = Boolean((currentSpoiler || currentNsfw) && !revealedSpoilers.has(current.key))
  $: trailerState = $modal[modal.TRAILER]
  $: if (trailerState && trailerState.openedAt !== lastOpenToken) {
    lastOpenToken = trailerState.openedAt
    const wantKey = trailerState.data?.key
    if (wantKey) {
      if (trailerState.data?.revealed) revealedSpoilers = new Set([...revealedSpoilers, wantKey])
      const idx = sources.findIndex((source) => source.key === wantKey)
      if (idx >= 0) {
        selected = idx
        loading = Boolean(sources[idx]?.youtubeId)
      }
    }
  }
  // One dropdown instead of a row of tabs, which ran off the header once MAL listed a handful of PVs (owner 2026-11-04). Trailers
  // first, then AnimeThemes OP/EDs, music videos, then the official streams; the menu keys its rows by label, so a repeated title gets a number.
  $: videoMenuItems = menuItems(sources, selected, completed)

  /** @param {typeof sources} list @param {number} chosen @param {boolean} isCompleted */
  function menuItems (list, chosen, isCompleted) {
    const seen = new Map()
    const row = (source, i) => {
      const raw = source.fullLabel || source.label || '–'
      const flags = [source.spoiler && !isCompleted && 'Spoiler', source.nsfw && 'NSFW'].filter(Boolean)
      const base = flags.length ? `${raw} · ${flags.join(' · ')}` : raw
      const count = (seen.get(base) || 0) + 1
      seen.set(base, count)
      return {
        label: count > 1 ? `${base} (${count})` : base,
        icon: source.url ? ExternalLink : (flags.length ? EyeOff : undefined),
        value: i === chosen ? '✓' : undefined,
        valueCSS: 'text-primary font-weight-very-bold',
        close: true,
        onSelect: () => choose(i)
      }
    }
    const rows = list.map(row)
    // A separator before AnimeThemes, music videos, and streams (rows are added from the end so the indexes hold).
    const groupStarts = ['stream', 'music', 'animethemes'].map((kind) => list.findIndex((source) => source.source === kind))
    for (const at of groupStarts.sort((a, b) => b - a)) if (at > 0) rows.splice(at, 0, { type: 'separator' })
    return rows
  }

  /** @param {any} media */
  function reset (media) {
    mediaId = media?.id
    selected = 0
    loading = true
    revealedSpoilers = new Set()
  }

  function revealCurrent () {
    if (!current?.key) return
    revealedSpoilers = new Set([...revealedSpoilers, current.key])
  }

  function close () {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    modal.close(modal.TRAILER)
  }

  /** @param {number} index */
  function choose (index) {
    if (index === selected) return
    selected = index
    loading = Boolean(sources[index]?.youtubeId)
  }

  function openStream () {
    if (!current?.url) return
    COMMON.openURI(current.url)
    toast('Opened in your browser', { duration: 3_000 })
  }
</script>
<button class='btn bg-dark-light btn-lg btn-square d-none align-items-center justify-content-center shadow-none border-0 mr-10' class:d-flex={sources.length} title='Videos' use:click={() => modal.toggle(modal.TRAILER)}>
  <TvMinimalPlay size='1.7rem' />
</button>
<SoftModal class='pointer-events-none w-full scrollbar-none align-items-center mb-30' css={`top-0 left-0 position-fixed`} bind:showModal={$modal[modal.TRAILER]} shouldRender={true} {close} id={modal.TRAILER}>
  <div class='pointer-events-auto d-flex align-items-center rounded-top-5 w-full wm-calc bg-dark py-5'>
    <span class='title ml-20 font-weight-very-bold text-muted select-all mr-10 font-scale-18 flex-shrink-1'>{anilistClient.title(staticMedia)}</span>
    {#if sources.length > 1}
      <div class='d-flex align-items-center ml-auto mr-5 mw-0 flex-shrink-0'>
        <NestedDropdown direction='bottom' compact panelWidth={46} items={videoMenuItems}>
          <span class='form-control video-select bg-dark-very-light d-flex align-items-center text-nowrap text-start pointer'>
            <span class='text-truncate mw-0'>{current?.fullLabel || current?.label || '–'}</span>
            <ChevronDown size='1.4rem' class='ml-5 flex-shrink-0 text-muted' />
          </span>
        </NestedDropdown>
      </div>
    {/if}
    <button type='button' class='btn btn-square bg-transparent shadow-none border-0 d-flex align-items-center justify-content-center mr-5' class:ml-auto={sources.length <= 1} aria-label='Close' use:click={close}><X size='1.7rem' strokeWidth='3'/></button>
  </div>
  <div class='pointer-events-auto ratio-16-9 position-relative w-full wm-calc overflow-hidden rounded-bottom-5'>
    {#if current?.youtubeId}
      {#if $modal[modal.TRAILER]}
        {#key current.key}
          {#await youTubeEmbedOrigin() then youtubeServer}
            <div class='pointer-events-auto ratio-16-9 position-relative w-full wm-calc'>
              <SmartImage class='ratio-16-9 img-cover w-full h-full rounded-bottom-6' images={[`https://i.ytimg.com/vi/${current.youtubeId}/maxresdefault.jpg`, `https://i.ytimg.com/vi/${current.youtubeId}/hqdefault.jpg`, staticMedia.bannerImage, staticMedia.coverImage?.extraLarge, './no_image_episode.jpg']} hidden={!loading}/>
              <iframe
                class='position-absolute w-full h-full top-0 left-0 border-0 rounded-bottom-5'
                class:d-none={loading}
                title={current.fullLabel || current.label}
                aria-label={current.fullLabel || current.label}
                allow='autoplay'
                allowfullscreen
                on:load={() => { loading = false }}
                use:youTubeFallback
                src={`${youtubeServer}/embed/${current.youtubeId}?autoplay=1&vq=medium&cc_lang_pref=ja`}/>
            </div>
          {/await}
        {/key}
      {/if}
    {:else if current?.videoUrl}
      {#if $modal[modal.TRAILER]}
        {#if currentLocked}
          <div class='stream-panel w-full h-full d-flex flex-column align-items-center justify-content-center bg-dark-light text-center p-20'>
            <SmartImage class='position-absolute w-full h-full img-cover stream-backdrop spoiler-backdrop' images={[staticMedia.bannerImage, staticMedia.coverImage?.extraLarge, './no_image_episode.jpg']} />
            <div class='position-relative d-flex flex-column align-items-center spoiler-warning'>
              <div class='d-inline-flex align-items-center font-weight-bold text-white spoiler-title'>
                <EyeOff size='2rem' class='mr-10' />{currentSpoiler && currentNsfw ? 'This theme contains spoilers & NSFW content' : currentSpoiler ? 'This theme contains spoilers' : 'This theme is marked NSFW'}
              </div>
              {#if current.notes}
                <div class='text-muted mt-5'>{current.notes}</div>
              {/if}
              {#if currentSpoiler && hasSpoiler && current.songTitle}
                <div class='text-muted mt-5 text-spoiler'>{current.songTitle}</div>
              {/if}
              <button type='button' class='btn btn-lg d-flex align-items-center mt-15 pointer' use:click={revealCurrent}>
                Watch anyway
              </button>
            </div>
          </div>
        {:else}
          {#key current.key}
            <!-- svelte-ignore a11y-media-has-caption -->
            <video
              class='theme-video position-absolute w-full h-full top-0 left-0 rounded-bottom-5'
              controls
              autoplay
              playsinline
              src={current.videoUrl} />
          {/key}
        {/if}
      {/if}
    {:else if current?.url}
      <div class='stream-panel w-full h-full d-flex flex-column align-items-center justify-content-center bg-dark-light'>
        <SmartImage class='position-absolute w-full h-full img-cover stream-backdrop' images={[staticMedia.bannerImage, staticMedia.coverImage?.extraLarge, './no_image_episode.jpg']} />
        <button type='button' class='btn btn-lg d-flex align-items-center position-relative' use:click={openStream}>
          <ExternalLink size='1.8rem' class='mr-10' />Watch on {current.label}
        </button>
      </div>
    {/if}
  </div>
</SoftModal>

<style>
  .rounded-top-5 {
    border-radius: .5rem .5rem 0 0;
  }
  .rounded-bottom-5 {
    border-radius: 0 0 .5rem .5rem;
  }
  .wm-calc {
    max-width: min(max(70vw, 100rem), calc(75vh * (16 / 9)));
  }
  .title {
    display: inline-block;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 100%;
  }
  .video-select {
    max-width: 28rem;
  }
  .theme-video {
    background: #000;
    object-fit: contain;
  }
  .stream-panel {
    position: relative;
  }
  .stream-panel :global(.stream-backdrop) {
    opacity: 0.25;
    filter: blur(2px);
  }
  .stream-panel :global(.spoiler-backdrop) {
    opacity: 0.2;
    filter: blur(1.8rem);
  }
  .spoiler-title {
    font-size: 1.7rem;
  }
</style>