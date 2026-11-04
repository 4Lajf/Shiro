<script>
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import { TvMinimalPlay, X, ExternalLink } from 'lucide-svelte'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { click } from '@/modules/lib/click.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import { youTubeEmbedOrigin, youTubeFallback } from '@/modules/lib/youtube.js'
  import { modal } from '@/modules/navigation.js'
  import { COMMON } from '@/modules/bridge.js'
  import { showVideoSources } from '@/modules/anime/showVideos.js'
  import { toast } from 'svelte-sonner'

  // The info page's one video area (owner 2026-11-03): AniList's trailer, MyAnimeList's trailers and the official streams, with a
  // switcher between them. A YouTube video plays here; any other stream opens in the browser.
  export let staticMedia

  /** @type {Array<{ id: string, title: string }>} */
  let malTrailers = []
  /** AniList's trailer and links when the page's copy has neither (it may come from the app's fallback provider). */
  let full = null
  let mediaId = null
  let selected = 0
  let loading = true
  $: if (staticMedia?.id !== mediaId) reset(staticMedia)
  $: sources = showVideoSources({ trailer: staticMedia?.trailer?.id ? staticMedia.trailer : full?.trailer,
    externalLinks: staticMedia?.externalLinks?.length ? staticMedia.externalLinks : full?.externalLinks }, malTrailers)
  $: current = sources[Math.min(selected, Math.max(0, sources.length - 1))]

  /** @param {any} media */
  function reset (media) {
    mediaId = media?.id
    selected = 0
    loading = true
    malTrailers = []
    full = null
    if (media?.id && (!media.trailer?.id || !media.externalLinks?.length)) {
      // Just these two fields, from AniList itself: the app's copy may come from its fallback provider, which has neither.
      fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ query: 'query ($id: Int) { Media(id: $id, type: ANIME) { trailer { id site } externalLinks { site type url } } }', variables: { id: media.id } })
      }).then((res) => res.ok ? res.json() : null).then((body) => {
        if (mediaId === media.id) full = body?.data?.Media || null
      }).catch(() => {})
    }
    const id = media?.idMal
    if (!id) return
    // One read of MAL's video page per opened info page (the main process keeps it 6 hours).
    Promise.resolve(COMMON.malTrailers?.(id)).then((list) => {
      if (mediaId === media?.id && Array.isArray(list)) malTrailers = list
    }).catch(() => {})
  }

  function close () {
    modal.close(modal.TRAILER)
  }

  /** @param {number} index */
  function choose (index) {
    if (index === selected) return
    selected = index
    loading = true
  }

  function openStream () {
    if (!current?.url) return
    COMMON.openURI(current.url)
    toast('Opened in your browser', { duration: 3_000 })
  }
</script>
<button class='btn bg-dark-light btn-lg btn-square d-none align-items-center justify-content-center shadow-none border-0 mr-10' class:d-flex={sources.length} data-toggle='tooltip' data-placement='top' data-target-breakpoint='md' data-title='Videos' use:click={() => modal.toggle(modal.TRAILER)}>
  <TvMinimalPlay size='1.7rem' />
</button>
<SoftModal class='pointer-events-none w-full scrollbar-none align-items-center mb-30' css={`top-0 left-0 position-fixed`} bind:showModal={$modal[modal.TRAILER]} shouldRender={true} {close} id={modal.TRAILER}>
  <div class='pointer-events-auto d-flex align-items-center rounded-top-5 w-full wm-calc bg-dark py-5'>
    <span class='title ml-20 font-weight-very-bold text-muted select-all mr-10 font-scale-18 flex-shrink-1'>{anilistClient.title(staticMedia)}</span>
    {#if sources.length > 1}
      <div class='video-switcher d-flex align-items-center gap-5 ml-auto mr-5' role='tablist'>
        {#each sources as source, i (source.key)}
          <button type='button' role='tab' aria-selected={i === selected} class='btn btn-sm switch-option text-nowrap border-0 shadow-none' class:active={i === selected} use:click={() => choose(i)}>
            {source.label}{#if source.url}<ExternalLink size='1.2rem' class='ml-5' />{/if}
          </button>
        {/each}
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
                aria-label={current.label}
                allow='autoplay'
                allowfullscreen
                on:load={() => { loading = false }}
                use:youTubeFallback
                src={`${youtubeServer}/embed/${current.youtubeId}?autoplay=1&vq=medium&cc_lang_pref=ja`}/>
            </div>
          {/await}
        {/key}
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
  .video-switcher {
    overflow-x: auto;
    scrollbar-width: none;
  }
  /* Plain highlights (owner 2026-11-02): the chosen video is a lighter fill and brighter text, nothing else. */
  .switch-option {
    background: transparent;
    color: inherit;
    opacity: 0.65;
  }
  .switch-option:hover {
    background: hsl(var(--dark-color-very-light-hsl));
    opacity: 0.85;
  }
  .switch-option.active {
    background: hsl(var(--dark-color-very-light-hsl));
    opacity: 1;
  }
  .stream-panel {
    position: relative;
  }
  .stream-panel :global(.stream-backdrop) {
    opacity: 0.25;
    filter: blur(2px);
  }
</style>
