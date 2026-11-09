<script>
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import { TvMinimalPlay, X, ExternalLink, ChevronDown } from 'lucide-svelte'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { click } from '@/modules/lib/click.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import NestedDropdown from '@/components/overlays/NestedDropdown.svelte'
  import { youTubeEmbedOrigin, youTubeFallback } from '@/modules/lib/youtube.js'
  import { modal } from '@/modules/navigation.js'
  import { COMMON } from '@/modules/bridge.js'
  import { showVideoSources } from '@/modules/anime/showVideos.js'
  import { settings } from '@/modules/settings.js'
  import { toast } from 'svelte-sonner'

  // The info page's one video area (owner 2026-11-03): AniList's trailer, MyAnimeList's trailers, the related music entries' videos
  // (owner 2026-11-05) and the official streams, with a switcher between them. A YouTube video plays here; any other stream opens in
  // the browser.
  export let staticMedia

  /** @type {Array<{ id: string, title: string }>} */
  let malTrailers = []
  /** AniList's trailer, links and relations when the page's copy lacks them (it may come from the app's fallback provider, or from
   * the lean list fetch, whose relations carry no trailers). */
  let full = null
  let mediaId = null
  let selected = 0
  let loading = true
  $: if (staticMedia?.id !== mediaId) reset(staticMedia)
  $: sources = showVideoSources({ trailer: staticMedia?.trailer?.id ? staticMedia.trailer : full?.trailer,
    externalLinks: staticMedia?.externalLinks?.length ? staticMedia.externalLinks : full?.externalLinks,
    relations: musicTrailersRead(staticMedia) || !full?.relations ? staticMedia?.relations : full.relations }, malTrailers,
  { titleOf: (node) => anilistClient.title(node), hideAdult: settings.value.adult === 'none', hideHentai: settings.value.adult !== 'hentai' })
  $: current = sources[Math.min(selected, Math.max(0, sources.length - 1))]
  // One dropdown instead of a row of tabs, which ran off the header once MAL listed a handful of PVs (owner 2026-11-04). Trailers
  // first, then the music videos, then the official streams; the menu keys its rows by label, so a repeated title gets a number.
  $: videoMenuItems = menuItems(sources, selected)

  /** Whether the copy's related MUSIC entries were read with their trailers (a lean copy's relations have no `trailer` key). @param {any} media */
  function musicTrailersRead (media) {
    return (media?.relations?.edges || []).every((edge) => edge?.node?.format !== 'MUSIC' || edge.node.trailer !== undefined)
  }

  /** @param {typeof sources} list @param {number} chosen */
  function menuItems (list, chosen) {
    const seen = new Map()
    const row = (source, i) => {
      const base = source.label || '–'
      const count = (seen.get(base) || 0) + 1
      seen.set(base, count)
      return {
        label: count > 1 ? `${base} (${count})` : base,
        icon: source.url ? ExternalLink : undefined,
        value: i === chosen ? '✓' : undefined,
        valueCSS: 'text-primary font-weight-very-bold',
        close: true,
        onSelect: () => choose(i)
      }
    }
    const rows = list.map(row)
    // A separator before the music videos and before the streams (rows are added from the end so the indexes hold).
    const groupStarts = ['stream', 'music'].map((kind) => list.findIndex((source) => source.source === kind))
    for (const at of groupStarts.sort((a, b) => b - a)) if (at > 0) rows.splice(at, 0, { type: 'separator' })
    return rows
  }

  /** @param {any} media */
  function reset (media) {
    mediaId = media?.id
    selected = 0
    loading = true
    malTrailers = []
    full = null
    if (media?.id && (!media.trailer?.id || !media.externalLinks?.length || !musicTrailersRead(media))) {
      // The page's copy may come from the fallback provider, which has neither field: the whole show through the app's AniList client
      // (its limiter, sign-in, cache and outage fallback), as the details page loads a show missing its tags.
      Promise.resolve(anilistClient.searchIDSingle({ id: media.id })).then((res) => {
        if (mediaId === media.id) full = res?.data?.Media || null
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
<button class='btn bg-dark-light btn-lg btn-square d-none align-items-center justify-content-center shadow-none border-0 mr-10' class:d-flex={sources.length} title='Videos' use:click={() => modal.toggle(modal.TRAILER)}>
  <TvMinimalPlay size='1.7rem' />
</button>
<SoftModal class='pointer-events-none w-full scrollbar-none align-items-center mb-30' css={`top-0 left-0 position-fixed`} bind:showModal={$modal[modal.TRAILER]} shouldRender={true} {close} id={modal.TRAILER}>
  <div class='pointer-events-auto d-flex align-items-center rounded-top-5 w-full wm-calc bg-dark py-5'>
    <span class='title ml-20 font-weight-very-bold text-muted select-all mr-10 font-scale-18 flex-shrink-1'>{anilistClient.title(staticMedia)}</span>
    {#if sources.length > 1}
      <div class='d-flex align-items-center ml-auto mr-5 mw-0 flex-shrink-0'>
        <NestedDropdown direction='bottom' compact items={videoMenuItems}>
          <span class='form-control video-select bg-dark-very-light d-flex align-items-center text-nowrap text-start pointer'>
            <span class='text-truncate mw-0'>{current?.label || '–'}</span>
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
                title={current.label}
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
  .video-select {
    max-width: 28rem;
  }
  .stream-panel {
    position: relative;
  }
  .stream-panel :global(.stream-backdrop) {
    opacity: 0.25;
    filter: blur(2px);
  }
</style>
