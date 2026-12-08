<script>
  import { tick } from 'svelte'
  import { play, getEpisodeMetadataForMedia, getKitsuMappings, getMediaMaxEp } from '@/modules/anime/anime.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { settings } from '@/modules/settings.js'
  import { cache, caches, mediaCache, fromCache } from '@/modules/cache.js'
  import { status as networkStatus } from '@/modules/networking.js'
  import { shiruSourceEnabled } from '@/modules/extensions/shiruSource.js'
  import { releaseIndexClient } from '@/modules/seasonal/grab/releaseIndexClient.js'
  import { warmEpisodeReleases } from '@/modules/seasonal/grab/rankedModal.js'
  import { modalResolution, readSeederChecks } from '@/modules/seasonal/grab/modalView.js'
  import { lastGroupFor } from '@/modules/seasonal/grab/groupAffinity.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { click } from '@/modules/lib/click.js'
  import { windowControls } from '@/modules/lib/windowFocus.js'
  import { SUPPORTS } from '@/modules/support.js'
  import Details from '@/modals/details/components/Details.svelte'
  import EpisodeList from '@/modals/details/components/EpisodeList.svelte'
  import ToggleList from '@/modals/details/components/ToggleList.svelte'
  import Scoring from '@/components/Scoring.svelte'
  import TrailerModal from '@/modals/ShowVideos.svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import AudioLabel from '@/components/AudioLabel.svelte'
  import Following from '@/modals/details/components/Following.svelte'
  import FollowingActivity from '@/modals/details/components/FollowingActivity.svelte'
  import Videos from '@/modals/details/components/Videos.svelte'
  import ThemeSongs from '@/modals/details/components/ThemeSongs.svelte'
  import CastAndStaff from '@/modals/details/components/CastAndStaff.svelte'
  import WhenAvailableButton from '@/components/WhenAvailableButton.svelte'
  import AnimeNoteBadge from '@/components/AnimeNoteBadge.svelte'
  import { COMMON } from '@/modules/bridge.js'
  import SmallCard from '@/components/cards/SmallCard.svelte'
  import SmallCardSk from '@/components/skeletons/SmallCardSk.svelte'
  import Helper from '@/modules/providers/helper.js'
  import { resizeObserver } from '@/modules/util.js'
  import { modal } from '@/modules/navigation.js'
  import DOMPurify from 'dompurify'
  import { marked } from 'marked'
  import { DESCRIPTION_TAGS, DESCRIPTION_ATTR, webLinksOnly, clickedLink } from '@/modules/descriptionHtml.js'
  import { buildFranchiseWatchOrder } from '@/modules/anime/franchiseGraph.js'
  import { grabMissing } from '@/modules/seasonal/grab/client.js'
  import { reasonLabel } from '@/modules/seasonal/grab/reasons.js'
  import { remoteServerEnabled, sendDownloadToRemote } from '@/modules/remoteServer/client.js'
  import { buildRemoteDownloadPayload } from '@/modules/remoteServer/protocol.js'
  import { toast } from 'svelte-sonner'
  import { Heart, Play, ArrowDown01, ArrowUp10, Download, GitBranch, LayoutGrid, ArrowRight, ArrowLeft } from 'lucide-svelte'

  $: view = $modal[modal.ANIME_DETAILS]?.data
  function close () {
    modal.close(modal.ANIME_DETAILS)
  }

  let _modal
  let container = null
  let staticMedia
  $: media = view ? fromCache($mediaCache, view?.id === media?.id ? media : (mediaCache.value[view?.id] ?? view)) : null
  $: {
    if (media && (!staticMedia || staticMedia?.id !== media?.id)) staticMedia = media
    else if (!media && staticMedia) staticMedia = null
  }
  $: episodeOrder = !!staticMedia
  // A show from the lean user-list query (e.g. Home seasonal rows) lacks tags, description, score, popularity, stats, source,
  // country and studios. Load the full media whenever any of those are absent, bypassing a stale lean query cache entry if needed.
  function needsFullDetails (show) {
    if (!show?.id) return false
    return !Array.isArray(show.tags)
      || !Array.isArray(show.genres)
      || show.description === undefined
      || show.source === undefined
      || show.countryOfOrigin === undefined
      || show.averageScore === undefined
      || show.popularity === undefined
      || show.stats === undefined
  }
  let fullFor = null
  $: if (!staticMedia) fullFor = null
  $: if (staticMedia?.id && needsFullDetails(staticMedia) && fullFor !== staticMedia.id) loadFull(staticMedia.id)
  let warmedFor = null
  $: if (!staticMedia) warmedFor = null
  $: if (staticMedia?.id && warmedFor !== staticMedia.id) {
    warmedFor = staticMedia.id
    warmNextEpisode(staticMedia)
  }
  function warmNextEpisode (show) {
    if (!show?.id || show.status === 'NOT_YET_RELEASED' || $networkStatus === 'offline' || !shiruSourceEnabled()) return
    const client = releaseIndexClient()
    if (!client) return
    const maxAired = getMediaMaxEp(show, true)
    if (show.status !== 'FINISHED' && maxAired <= 0) return
    const prog = ['CURRENT', 'REPEATING', 'PAUSED', 'DROPPED'].includes(show.mediaListEntry?.status) ? (Number(show.mediaListEntry?.progress) || 0) : 0
    const episode = prog > 0 && (!maxAired || prog < maxAired) ? prog + 1 : 1
    if (show.status !== 'FINISHED' && maxAired > 0 && episode > maxAired) return
    const byShow = cache.getEntry(caches.HISTORY, 'lastMagnet')?.[`${show.id}`]
    const lastSelected = String((byShow?.[`${episode}`] || byShow?.batch)?.hash || '')
    warmEpisodeReleases({
      client,
      anilistId: show.id,
      episode,
      resolution: modalResolution(settings.value),
      seasonal: settings.value?.seasonal,
      app: settings.value,
      lastUsed: lastGroupFor(show.id),
      lastSelected,
      checks: readSeederChecks(),
      full: true
    })
  }
  /** @param {number} id */
  async function loadFull (id) {
    fullFor = id
    try {
      let full = (await anilistClient.searchIDSingle({ id }))?.data?.Media
      // If QUERY_SEARCH_IDS held a previously-poisoned lean mediaCache entry, refetch fresh from AniList once.
      if ((!full || needsFullDetails(full)) && $networkStatus !== 'offline') {
        full = (await anilistClient.searchIDSingle({ id, skipCache: true }))?.data?.Media || full
      }
      if (full && staticMedia?.id === id) {
        staticMedia = {
          ...staticMedia,
          ...full,
          mediaListEntry: staticMedia.mediaListEntry ?? full.mediaListEntry,
          isFavourite: staticMedia.isFavourite ?? full.isFavourite,
          tags: full.tags ?? staticMedia.tags,
          genres: full.genres ?? staticMedia.genres
        }
      }
    } catch (e) {
      console.warn('[details] could not load the whole show', e)
    }
  }
  $: watched = media?.mediaListEntry?.status === 'COMPLETED'
  $: hasSpoiler = $settings.spoilerStatus.includes(media?.mediaListEntry?.status ?? 'NOTONLIST')
  $: userProgress =  ['CURRENT', 'REPEATING', 'PAUSED', 'DROPPED'].includes(media?.mediaListEntry?.status) && media?.mediaListEntry?.progress
  $: airedMaxForShow = staticMedia
    ? (Number(getMediaMaxEp(staticMedia, true)) || (staticMedia.status === 'FINISHED' ? Number(staticMedia.episodes) || 0 : 0))
    : 0
  $: watchedForShow = Number(media?.mediaListEntry?.progress) || 0
  $: remainingUnwatched = (staticMedia && staticMedia.status !== 'NOT_YET_RELEASED' && !watched && airedMaxForShow > watchedForShow)
    ? (airedMaxForShow - watchedForShow)
    : 0

  let downloadingRemaining = false
  async function downloadRemainingEpisodes () {
    if (!staticMedia?.id || remainingUnwatched < 1 || downloadingRemaining) return
    const showName = anilistClient.title(staticMedia) || 'Anime'
    downloadingRemaining = true
    try {
      if ((SUPPORTS.isTV || SUPPORTS.isAndroid) && remoteServerEnabled.value) {
        const startEp = Math.max(1, watchedForShow + 1)
        const endEp = Math.min(airedMaxForShow, startEp + 23)
        let queued = 0
        for (let ep = startEp; ep <= endEp; ep += 1) {
          const ok = await sendDownloadToRemote(buildRemoteDownloadPayload({ media: staticMedia, episode: ep }))
          if (ok) queued += 1
        }
        if (queued > 0) {
          toast.success(showName, { description: `Queued ${queued} remaining episode${queued === 1 ? '' : 's'} on your PC.` })
        }
        return
      }
      const res = await grabMissing({
        anilistId: staticMedia.id,
        progress: watchedForShow,
        latestAired: airedMaxForShow
      })
      if (res?.picker) {
        toast.message(`${showName} · Episode ${res.picker.episode}`, { description: reasonLabel(res.picker.reason) })
        modal.open(modal.TORRENT_MENU, { media: staticMedia, episode: res.picker.episode })
      } else if (res?.ok) toast.success(showName, { description: `Downloading ${remainingUnwatched} remaining episode${remainingUnwatched === 1 ? '' : 's'}.` })
      else toast.message(showName, { description: reasonLabel(res?.reason || 'no_match') })
    } catch (err) {
      console.error('download remaining failed', err)
      toast.error(showName, { description: 'Could not queue remaining episodes. Try again, or choose a download yourself.' })
    } finally {
      downloadingRemaining = false
    }
  }

  let relationsViewMode = 'cards'
  $: filteredRelations = (staticMedia?.relations?.edges || [])
    .filter(({ node, relationType }) => relationType !== 'CHARACTER' && node.type === 'ANIME' && node.format !== 'MUSIC' && !(settings.value.adult === 'none' && node.isAdult) && !(settings.value.adult !== 'hentai' && node.genres?.includes('Hentai')) && !missingIds.includes(node.id))
    .sort((a, b) => (a.node.seasonYear || Infinity) - (b.node.seasonYear || Infinity))
  $: franchiseGraph = staticMedia
    ? buildFranchiseWatchOrder(staticMedia, { mediaLookup: $mediaCache, allowedEdges: filteredRelations })
    : { mainChain: [], sideBranches: [], totalCount: 0, completedCount: 0 }

  function statusBadgeLabel (st) {
    if (st === 'COMPLETED') return 'Completed'
    if (st === 'CURRENT') return 'Watching'
    if (st === 'REPEATING') return 'Rewatching'
    if (st === 'PLANNING') return 'Planning'
    if (st === 'PAUSED') return 'Paused'
    if (st === 'DROPPED') return 'Dropped'
    return ''
  }

  function statusBadgeClass (st) {
    if (st === 'COMPLETED') return 'fg-status-done'
    if (st === 'CURRENT' || st === 'REPEATING') return 'fg-status-watching'
    if (st === 'PLANNING') return 'fg-status-plan'
    return 'fg-status-other'
  }
  $: missingIds = staticMedia && []
  $: recommendations = staticMedia && anilistClient.recommendations({ id: staticMedia.id })
  // The rest of the show's page on AniList (characters, staff, and the facts behind "More details"): one request a show, asked
  // again only when another show opens, not each time this one's copy is refreshed.
  let detailsExtra = null
  let extraFor = null
  $: if (staticMedia?.id !== extraFor) {
    extraFor = staticMedia?.id ?? null
    detailsExtra = extraFor ? anilistClient.detailsExtra({ id: extraFor }) : null
  }
  $: searchIDS = staticMedia && (async () => {
    const searchIDS = [...(staticMedia.relations?.edges?.filter(({ node }) => node.type === 'ANIME').map(({ node }) => node.id) || []), ...((await recommendations)?.data?.Media?.recommendations?.edges?.map(({ node }) => node.mediaRecommendation?.id) || [])]
    if (searchIDS.length === 0) {
      missingIds = searchIDS.filter(id => !mediaCache.value[id])
      return Promise.resolve([])
    }
    const result = await anilistClient.searchAllIDS({ page: 1, perPage: 50, id: searchIDS })
    missingIds = searchIDS.filter(id => !mediaCache.value[id])
    return Promise.resolve({
      ...result,
      data: {
        ...result.data,
        Page: {
          ...result.data.Page,
          media: (result?.data?.Page?.media || []).filter(media => mediaCache.value[media.id])
        }
      }
    })
  })()
  // A keyboard or TV remote comes back to the poster or row that opened the show page when it closes, not to nothing (TV walk of
  // 3 Dec). Taken before the page takes the focus itself (the line under this one).
  /** @type {HTMLElement | null} */
  let openedFrom = null
  // On a TV the remote comes back to the episode or button it left when a window over the page (the release window) closes,
  // not to the page's frame, from which the next Down went to Watch Now (review of 4 Dec). Kept with the show it was on.
  /** @type {HTMLElement | null} */
  let innerFrom = null
  let innerFor = null
  $: if (!staticMedia) innerFrom = null
  /** The page's last control the remote was on, while it is still on this show's page, else the page itself. */
  function returnFocus () {
    if (SUPPORTS.isTV && innerFrom?.isConnected && innerFor === staticMedia?.id && _modal?.contains(innerFrom)) innerFrom.focus({ preventScroll: true })
    else _modal?.focus()
  }
  $: if (staticMedia && !openedFrom && document.activeElement && document.activeElement !== document.body && !_modal?.contains(document.activeElement)) openedFrom = /** @type {HTMLElement} */ (document.activeElement)
  // The poster or row is gone (the list behind changed while the page was open): a TV remote lands on the page's main control, or
  // its first control on screen, and elsewhere the focus leaves the closed page, where the arrows pick it up again; it was left
  // on a hidden control of the closed page, from which the remote went nowhere (review of 4 Dec).
  $: if (!staticMedia && openedFrom) {
    const lost = !document.activeElement || document.activeElement === document.body || _modal?.contains(document.activeElement)
    if (lost && openedFrom.isConnected) openedFrom.focus({ preventScroll: true })
    else if (lost) {
      const entry = SUPPORTS.isTV ? pageEntry() : null
      if (entry) entry.focus({ preventScroll: true })
      else if (_modal?.contains(document.activeElement)) document.activeElement.blur?.()
    }
    openedFrom = null
    innerFrom = null
  }
  /** The page's main control (data-dpad-entry), else its first control on screen, for the remote to land on. */
  function pageEntry () {
    const slot = document.querySelector('.router-slot')
    if (!slot) return null
    const controls = windowControls(slot)
    const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth }
    return controls.find((el) => el.dataset.dpadEntry !== undefined && onScreen(el)) ?? controls.find(onScreen) ?? null
  }
  let focusedForId = null
  $: if (!staticMedia) {
    focusedForId = null
  } else if (staticMedia.id !== focusedForId) {
    focusedForId = staticMedia.id
    focusDetailsOnOpen()
    container?.scrollTo({ top: 0, behavior: 'smooth' })
  }
  function focusDetailsOnOpen () {
    if (SUPPORTS.isTV) {
      tick().then(() => {
        if (!staticMedia || !_modal) return
        const entry = /** @type {HTMLElement | null} */ (_modal.querySelector('[data-dpad-entry]:not([disabled])')) ?? windowControls(_modal)[0]
        if (entry) entry.focus({ preventScroll: true })
        else _modal.focus({ preventScroll: true })
      })
    } else {
      _modal?.focus()
    }
  }
  // Back on top again, a TV remote returns to where it was on the page (review of 4 Dec).
  $: staticMedia && (modal.length === 1 && $modal[modal.ANIME_DETAILS] && returnFocus())
  function checkClose ({ keyCode }) {
    if (keyCode === 27) close()
  }
  // Escape closes the show page wherever keyboard focus is: opened by a click, focus stays on the page behind (viewer walk
  // 2026-11-10: document.activeElement was BODY and Escape did nothing). Keys inside the page reach checkClose; a text field keeps
  // its Escape; another modal on top takes it first.
  function windowEscape (event) {
    if (event.key !== 'Escape' || document.fullscreenElement || !staticMedia || modal.focused !== modal.ANIME_DETAILS) return
    const target = event.target
    if (_modal?.contains(target) || target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable) return
    close()
  }
  function getPlayButtonText (media) {
    if (media?.mediaListEntry) {
      const { status, progress } = media.mediaListEntry
      if (progress) {
        if (status === 'COMPLETED') {
          return 'Rewatch Now'
        } else {
          return 'Continue Now'
        }
      }
    }
    return 'Watch Now'
  }
  $: playButtonText = getPlayButtonText(media)
  function toggleFavourite () {
    const next = anilistClient.favourite({ id: media.id, isFavourite: !media.isFavourite })
    media = { ...media, isFavourite: next }
  }

  function sanitize(body) {
    if (!body) return ''
    const cleanBody = body.trim()
      .replace(/\.\.+(?=\s*$)/gm, '.') // Remove excessive trailing "..."
      .replace(/\n/g, '<br>')  // Convert all \n to <br>
      .replace(/(<br\s*\/?>){2,}/gi, '<br><br>') // Then collapse 2+ <br> to exactly 2
      .replace(/^(<br\s*\/?>\s*)+|(<br\s*\/?>\s*)+$/gi, '') // Remove any prepended or appended <br>.
    marked.setOptions({
      pedantic: false,
      breaks: true,
      gfm: true
    })
    // What a description may hold, and why, is in descriptionHtml.js (security audit 2026-11-11): no pictures, no form fields,
    // none of the app's own styles; a link keeps only a web address.
    return descriptionCleaner.sanitize(marked.parse(cleanBody).trim(), { ALLOWED_TAGS: DESCRIPTION_TAGS, ALLOWED_ATTR: DESCRIPTION_ATTR })
  }
  // The description's own cleaner, so its link rule does not reach the app's other cleaned texts.
  const descriptionCleaner = DOMPurify(window)
  descriptionCleaner.addHook('afterSanitizeAttributes', webLinksOnly)
  /** A click on a link in the description opens it in the system browser; the app's window never goes there. */
  function openDescriptionLink (event) {
    const link = clickedLink(event)
    if (link === null) return
    event.preventDefault()
    if (link) COMMON.openURI(link)
  }

  // The other names of the show, quietly under the title: every distinct English, Romaji or Native title that is not the one shown.
  $: shownTitle = staticMedia ? anilistClient.title(staticMedia) : null
  $: altTitles = [...new Set([staticMedia?.title?.english, staticMedia?.title?.romaji, staticMedia?.title?.native]
    .filter(title => title && title !== shownTitle))]

  let episodeList = []
  let episodeLoad
  $: if (episodeLoad) {
    const thisLoad = episodeLoad
    episodeLoad.then(episodes => {
      if (thisLoad !== episodeLoad) return
      episodeList = episodes ?? []
    })
  }

  // The "+N" overflow button in the following strip leads to the page's section on them.
  let socialSection
  function showSocial () {
    socialSection?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  // The hairline between the site links and the people you follow is drawn only while both stand on one line: when the faces
  // drop to a line of their own it would lead that line. It takes no room, so showing or hiding it never moves anything.
  let footerWrapped = false
  const watchFooter = resizeObserver((node) => {
    const first = node.firstElementChild
    const last = node.lastElementChild
    const wrapped = !!first && last !== first && last.offsetTop - first.offsetTop > 8
    if (wrapped !== footerWrapped) footerWrapped = wrapped
  })

  // The show's videos and the people you follow stand side by side when both are there and the column is wide enough for two
  // (70rem, which fits 1440px+ windows cleanly); otherwise one under the other, each at its own tidy width. Measured on the
  // column, not the window: beside the episode list the column is a little over half of it. (Not a container query: that would
  // shut each person's card, which opens past the section's edge, inside the section.)
  let hasVideos = false
  let hasSocial = false
  let pairWide = false
  $: duo = pairWide && hasVideos && hasSocial
  const watchPair = resizeObserver((node) => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
    const wide = node.clientWidth >= 70 * rem
    if (wide !== pairWide) pairWide = wide
  })

  let synopsisExpanded = false
  $: if (staticMedia?.id) synopsisExpanded = false

  function openExtUrl (url) {
    if (SUPPORTS.isPhone) COMMON.openURI(url)
    else copyToClipboard(url, 'the link')
  }

  let rightColumn
  const syncColumnHeights = resizeObserver((node) => {
    if (rightColumn) {
      const leftHeight = node.offsetHeight
      if (rightColumn.style.height !== `${leftHeight}px`) {
        rightColumn.style.height = `${leftHeight}px`
      }
    }
  })
</script>

<svelte:window on:keydown={windowEscape} />
<!-- The control last focused inside the page, for returnFocus (review of 4 Dec). -->
<div class='modal modal-full z-50' class:show={staticMedia} on:keydown={checkClose} on:focusin={(e) => { if (e.target !== _modal) { innerFrom = e.target; innerFor = staticMedia?.id } }} tabindex='-1' role='button' bind:this={_modal}>
  <div class='h-full modal-content bg-dark p-0 overflow-y-auto position-relative overflow-x-hidden' bind:this={container}>
    {#if staticMedia}
      {#if SUPPORTS.isPhone}
        <button class='phone-details-back' type='button' aria-label='Back' use:click={() => close()}>
          <ArrowLeft size='22' strokeWidth='2.4' />
        </button>
      {:else}
        <button class='close pointer z-30 bg-dark-light top-20 right-0 position-fixed mr-navigation-safe-area details-close' type='button' use:click={() => close()}> &times; </button>
      {/if}
      <SmartImage class='w-full cover-img anime-details position-absolute' images={[
        staticMedia.bannerImage,
        ...(staticMedia.trailer?.id ? [
          `https://i.ytimg.com/vi/${staticMedia.trailer.id}/maxresdefault.jpg`,
          `https://i.ytimg.com/vi/${staticMedia.trailer.id}/hqdefault.jpg`] : []),
        () => getKitsuMappings(staticMedia.id).then(metadata =>
          [metadata?.included?.[0]?.attributes?.coverImage?.original,
          metadata?.included?.[0]?.attributes?.coverImage?.large,
          metadata?.included?.[0]?.attributes?.coverImage?.small,
          metadata?.included?.[0]?.attributes?.coverImage?.tiny]),
        () => getEpisodeMetadataForMedia(staticMedia).then(metadata => metadata?.[1]?.image)]}/>
      <div class='row px-20'>
        <div class='col-lg-7 col-12 pb-10 details-main'>
          <div use:syncColumnHeights>
            <div class='hero d-flex flex-sm-row flex-column align-items-sm-end pb-20 mb-15'>
              <div class='cover d-flex flex-row align-items-sm-end align-items-center justify-content-center mw-full mb-sm-0 mb-20 w-full' style='max-height: 50vh;'>
                <div class='poster-frame position-relative h-full'>
                  <SmartImage class='rounded cover-img overflow-hidden h-full w-full' color={staticMedia?.coverImage?.color || 'var(--tertiary-color)'} images={[staticMedia.coverImage?.extraLarge, staticMedia.coverImage?.medium, './no_image_cover.jpg']}/>
                  <AudioLabel {media} viewAnime={true} />
                </div>
              </div>
              <div class='hero-info pl-sm-20 ml-sm-20'>
                <div class='identity'>
                  <h1 class='font-weight-very-bold text-white select-all mb-0 font-scale-40 details-title' class:long-title={anilistClient.title(staticMedia)?.length > 60} title={anilistClient.title(staticMedia)} data-tip-overflow>{anilistClient.title(staticMedia)}</h1>
                  {#if altTitles.length}
                    <div class='alt-titles select-all' title={altTitles.join('\n')} data-tip-overflow>{altTitles.join(' · ')}</div>
                  {/if}
                </div>
                <div class='hero-actions'>
                  <div class='play d-flex flex-row flex-wrap align-items-center'>
                    <button class='btn btn-lg btn-secondary cta w-250 text-dark font-weight-bold shadow-none border-0 d-flex align-items-center justify-content-center'
                            data-dpad-entry
                            use:click={() => play(media)}
                            disabled={staticMedia.status === 'NOT_YET_RELEASED'}>
                      <Play class='mr-10' fill='currentColor' size='1.6rem' />
                      {playButtonText}
                    </button>
                    <div class='icon-tray'>
                      {#if Helper.keepsList()}
                        <Scoring class='tray-item' {media} viewAnime={true} />
                      {/if}
                      {#if Helper.isAniAuth()}
                        <button class='btn btn-lg btn-square d-flex align-items-center justify-content-center shadow-none border-0' title={media.isFavourite ? 'Unfavourite' : 'Favourite'} use:click={toggleFavourite} disabled={!Helper.isAniAuth()}>
                          <div class='favourite d-flex align-items-center justify-content-center'>
                            <Heart color={media.isFavourite ? 'var(--tertiary-color)' : 'currentColor'} fill={media.isFavourite ? 'var(--tertiary-color)' : 'transparent'} size='1.7rem' />
                          </div>
                        </button>
                      {/if}
                      <TrailerModal {staticMedia} {hasSpoiler} />
                    </div>
                    <span class='wait-slot'>
                      <WhenAvailableButton media={staticMedia}>
                        <svelte:fragment slot='icon' let:asked>
                          <Download size='1.6rem' class='wait-icon' color={asked ? 'var(--tertiary-color)' : 'currentColor'} />
                        </svelte:fragment>
                      </WhenAvailableButton>
                    </span>
                    {#if remainingUnwatched > 1 && (!SUPPORTS.isTV || $remoteServerEnabled)}
                      <button
                        type='button'
                        class='btn btn-lg bg-dark-light font-weight-semi-bold shadow-none border-0 d-inline-flex align-items-center ml-10 download-remaining-btn'
                        style='gap: 0.6rem; padding: 0 1.4rem;'
                        title='Download all remaining aired unwatched episodes'
                        disabled={downloadingRemaining}
                        use:click={downloadRemainingEpisodes}
                      >
                        <Download size='1.6rem' />
                        <span>{downloadingRemaining ? 'Queueing...' : `Download Remaining (${remainingUnwatched})`}</span>
                      </button>
                    {/if}
                  </div>
                  <div class='hero-footer d-flex flex-wrap align-items-center' class:wrapped={footerWrapped} use:watchFooter>
                    {#if staticMedia.id || staticMedia.idMal}
                      <span class='ext-links d-inline-flex flex-wrap align-items-center'>
                        {#if !SUPPORTS.isTV && staticMedia.id}
                          <button type='button' class='ext-link-btn d-inline-flex align-items-center pointer' title={SUPPORTS.isPhone ? 'Open on AniList' : 'Copy link (right-click opens the site)'} use:click={() => openExtUrl(`https://anilist.co/anime/${staticMedia.id}`)} on:contextmenu|preventDefault={() => COMMON.openURI(`https://anilist.co/anime/${staticMedia.id}`)}>
                            <img class='ext-link-icon rounded' src='./anilist_icon.png' alt=''>
                            <span>AniList</span>
                          </button>
                        {/if}
                        {#if !SUPPORTS.isTV && staticMedia.idMal}
                          <button type='button' class='ext-link-btn d-inline-flex align-items-center pointer' title={SUPPORTS.isPhone ? 'Open on MyAnimeList' : 'Copy link (right-click opens the site)'} use:click={() => openExtUrl(`https://myanimelist.net/anime/${staticMedia.idMal}`)} on:contextmenu|preventDefault={() => COMMON.openURI(`https://myanimelist.net/anime/${staticMedia.idMal}`)}>
                            <img class='ext-link-icon rounded' src='./myanimelist_icon.png' alt=''>
                            <span>MyAnimeList</span>
                          </button>
                        {/if}
                        <!-- The show's note beside its links: read here, changed or added in one press. -->
                        <AnimeNoteBadge media={staticMedia} interactive showEmptyPrompt />
                      </span>
                    {/if}
                    <Following media={staticMedia} on:open={showSocial} />
                  </div>
                </div>
              </div>
            </div>
            <Details media={staticMedia} alt={recommendations} extra={detailsExtra} {hasSpoiler} />
            {#if staticMedia.description}
              <div class='w-full d-flex flex-row align-items-center pt-20 mt-10'>
                <hr class='w-full' />
                <div class='font-size-18 font-weight-semi-bold px-20 text-white'>Synopsis</div>
                <hr class='w-full' />
              </div>
              <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
              <div
                class='font-size-16 pt-20 select-all'
                class:phone-synopsis-clamp={SUPPORTS.isPhone && !synopsisExpanded}
                class:text-spoiler={hasSpoiler && ['strict', 'hermit'].includes($settings.spoilers)}
                on:click={openDescriptionLink}
              >
                {@html sanitize(staticMedia.description)}
              </div>
              {#if SUPPORTS.isPhone && (staticMedia.description?.length || 0) > 220}
                <button type='button' class='phone-synopsis-more' on:click={() => { synopsisExpanded = !synopsisExpanded }}>
                  {synopsisExpanded ? 'Show less' : 'Read more'}
                </button>
              {/if}
            {/if}
            {#if episodeList?.length}
              <div class='w-full d-flex d-lg-none flex-row align-items-center pt-20 mt-10 pointer ep-stack-head' aria-hidden='true' use:click={() => { episodeOrder = !episodeOrder }}>
                <hr class='w-full' />
                <div class='position-absolute font-size-18 font-weight-semi-bold px-20 text-white' style='left: 50%; transform: translateX(-50%);'>Episodes</div>
                <hr class='w-full' />
                <div class='ml-auto pl-20 font-size-12 more text-muted text-nowrap pr-20' use:click={() => { episodeOrder = !episodeOrder }}>Reverse</div>
              </div>
            {/if}
            <div class='col-lg-5 col-12 d-lg-none flex-column mt-20 ep-stack'>
              <EpisodeList bind:episodeList={episodeList} mobileList={true} media={staticMedia} {episodeOrder} {userProgress} {watched} {hasSpoiler} episodeCount={getMediaMaxEp(media)} {play} class='h-600' />
            </div>
            <div class='pair' class:duo use:watchPair>
              <div class='pair-cell'>
                <Videos media={staticMedia} paired={duo} {hasSpoiler} bind:present={hasVideos} />
              </div>
              {#if Helper.isAniAuth()}
                <div class='pair-cell social-anchor' bind:this={socialSection}>
                  <FollowingActivity media={staticMedia} paired={duo} bind:present={hasSocial} />
                </div>
              {/if}
            </div>
            <ThemeSongs media={staticMedia} {hasSpoiler} />
            <CastAndStaff extra={detailsExtra} mediaId={staticMedia.id} />
            <div class='d-lg-block'>
              {#if filteredRelations.length}
                <div class='relations-view-bar d-flex align-items-center justify-content-end mt-15 mb-5' style='gap: 0.5rem;'>
                  <span class='font-size-12 text-muted mr-5'>Relations view:</span>
                  <button
                    type='button'
                    class='btn btn-sm d-inline-flex align-items-center'
                    class:btn-primary={relationsViewMode === 'cards'}
                    class:bg-dark-light={relationsViewMode !== 'cards'}
                    style='gap: 0.4rem;'
                    on:click={() => { relationsViewMode = 'cards' }}
                  >
                    <LayoutGrid size='1.35rem' />
                    <span>Cards</span>
                  </button>
                  <button
                    type='button'
                    class='btn btn-sm d-inline-flex align-items-center'
                    class:btn-primary={relationsViewMode === 'timeline'}
                    class:bg-dark-light={relationsViewMode !== 'timeline'}
                    style='gap: 0.4rem;'
                    on:click={() => { relationsViewMode = 'timeline' }}
                  >
                    <GitBranch size='1.35rem' />
                    <span>Watch Order Graph</span>
                  </button>
                </div>
              {/if}
              {#if relationsViewMode === 'timeline' && filteredRelations.length}
                <div class='franchise-graph-wrap mt-10 mb-20'>
                  <div class='w-full d-flex flex-row align-items-center pb-10'>
                    <hr class='w-full' />
                    <div class='font-size-18 font-weight-semi-bold px-20 text-white text-nowrap'>Franchise Watch Order</div>
                    <hr class='w-full' />
                  </div>
                  {#if franchiseGraph.totalCount > 1}
                    <div class='font-size-12 text-muted mb-12 text-center'>
                      {franchiseGraph.completedCount} of {franchiseGraph.totalCount} entries completed · Click any entry to open details
                    </div>
                  {/if}
                  <div class='fg-chain d-flex align-items-stretch overflow-x-auto pb-10'>
                    {#each franchiseGraph.mainChain as node, idx (node.id)}
                      {#if idx > 0}
                        <div class='fg-connector d-flex align-items-center justify-content-center flex-shrink-0' aria-hidden='true'>
                          <ArrowRight size='1.8rem' class='text-muted' />
                        </div>
                      {/if}
                      <button
                        type='button'
                        class='fg-node d-flex align-items-center text-left flex-shrink-0'
                        class:fg-current={node.isCurrent}
                        on:click={() => { if (!node.isCurrent) modal.open(modal.ANIME_DETAILS, node.media) }}
                      >
                        <div class='fg-order-pill'>{node.orderIndex}</div>
                        {#if node.cover}
                          <img src={node.cover} alt='' class='fg-poster flex-shrink-0' />
                        {/if}
                        <div class='fg-meta mw-0'>
                          <div class='d-flex align-items-center flex-wrap' style='gap: 0.35rem;'>
                            <span class='fg-rel-tag'>{node.relationLabel}</span>
                            {#if statusBadgeLabel(node.listStatus)}
                              <span class='fg-status-pill {statusBadgeClass(node.listStatus)}'>{statusBadgeLabel(node.listStatus)}</span>
                            {/if}
                          </div>
                          <div class='fg-title text-white font-weight-bold text-truncate' title={node.title}>{node.title}</div>
                          <div class='fg-sub text-muted font-size-11'>
                            {node.format}{#if node.year} · {node.year}{/if}{#if node.episodes} · {node.episodes} ep{node.episodes === 1 ? '' : 's'}{/if}
                          </div>
                        </div>
                      </button>
                    {/each}
                  </div>
                  {#if franchiseGraph.sideBranches.length}
                    <div class='fg-branch-section mt-10 pt-10'>
                      <div class='font-size-12 text-muted font-weight-semi-bold mb-8'>Side Stories, Movies &amp; Spin-Offs</div>
                      <div class='fg-branches d-flex flex-wrap' style='gap: 0.7rem;'>
                        {#each franchiseGraph.sideBranches as node (node.id)}
                          <button
                            type='button'
                            class='fg-node fg-side-node d-flex align-items-center text-left'
                            on:click={() => modal.open(modal.ANIME_DETAILS, node.media)}
                          >
                            {#if node.cover}
                              <img src={node.cover} alt='' class='fg-poster-sm flex-shrink-0' />
                            {/if}
                            <div class='fg-meta mw-0'>
                              <div class='d-flex align-items-center flex-wrap' style='gap: 0.35rem;'>
                                <span class='fg-rel-tag'>{node.relationLabel}</span>
                                {#if statusBadgeLabel(node.listStatus)}
                                  <span class='fg-status-pill {statusBadgeClass(node.listStatus)}'>{statusBadgeLabel(node.listStatus)}</span>
                                {/if}
                              </div>
                              <div class='fg-title text-white font-weight-semi-bold text-truncate' title={node.title}>{node.title}</div>
                              <div class='fg-sub text-muted font-size-11'>
                                {node.format}{#if node.year} · {node.year}{/if}{#if node.episodes} · {node.episodes} ep{node.episodes === 1 ? '' : 's'}{/if}
                              </div>
                            </div>
                          </button>
                        {/each}
                      </div>
                    </div>
                  {/if}
                </div>
              {:else}
                <ToggleList list={filteredRelations} promise={searchIDS} let:item let:promise title='Relations'>
                  {#await promise}
                    <div class='small-card'>
                      <SmallCardSk />
                    </div>
                  {:then res}
                    {#if res}
                      <div class='small-card'>
                        <SmallCard data={item.node} type={item.relationType.replace(/_/g, ' ').toLowerCase()} />
                      </div>
                    {/if}
                  {/await}
                </ToggleList>
              {/if}
              {#await recommendations then res}
                {@const media = res?.data?.Media}
                {#if media}
                  <ToggleList list={ media.recommendations?.edges?.filter(({ node }) => node.mediaRecommendation && !(settings.value.adult === 'none' && node.mediaRecommendation.isAdult) && !(settings.value.adult !== 'hentai' && node.mediaRecommendation.genres?.includes('Hentai')) && !missingIds.includes(node.mediaRecommendation.id)).sort((a, b) => b.node.rating - a.node.rating) } promise={searchIDS} let:item let:promise title='Recommendations'>
                    {#await promise}
                      <div class='small-card'>
                        <SmallCardSk />
                      </div>
                    {:then res}
                      {#if res}
                        <div class='small-card'>
                          <SmallCard data={item.node.mediaRecommendation} type={item.node.rating} />
                        </div>
                      {/if}
                    {/await}
                  </ToggleList>
                {/if}
              {/await}
            </div>
          </div>
        </div>
        <div class='col-lg-5 col-12 d-none d-lg-flex flex-column pl-lg-20 ep-side' bind:this={rightColumn}>
          <button class='close order pointer z-30 bg-dark-light position-absolute' class:d-none={!episodeList?.length} title='Reverse Episodes' use:click={()=> {episodeOrder = !episodeOrder}}>
            <svelte:component this={episodeOrder ? ArrowDown01 : ArrowUp10} size='2rem' />
          </button>
          <EpisodeList bind:episodeLoad={episodeLoad} media={staticMedia} {episodeOrder} {userProgress} {watched} {hasSpoiler} episodeCount={getMediaMaxEp(media)} {play} />
        </div>
      </div>
      {#if SUPPORTS.isPhone}
        <div class='phone-details-sticky-bar'>
          <button
            type='button'
            class='phone-sticky-play'
            use:click={() => play(media)}
            disabled={staticMedia.status === 'NOT_YET_RELEASED'}
          >
            <Play fill='currentColor' size='18' />
            <span>{playButtonText}</span>
          </button>
          {#if remainingUnwatched > 1 && (!SUPPORTS.isTV || $remoteServerEnabled)}
            <button
              type='button'
              class='phone-sticky-dl'
              aria-label={`Download Remaining (${remainingUnwatched})`}
              title={`Download Remaining (${remainingUnwatched})`}
              disabled={downloadingRemaining}
              use:click={downloadRemainingEpisodes}
            >
              <Download size='20' />
            </button>
          {/if}
        </div>
      {/if}
    {/if}
  </div>
</div>

<style>
  /* A phone, tablet or TV: Close sits at the top of the page and scrolls away with it; Back closes the window from anywhere. */
  :global(:root.tv) .details-close { position: absolute !important; }
  @media (pointer: coarse), (hover: none) and (pointer: none) {
    .details-close { position: absolute !important; }
  }
  /* At 0.64vw (156rem wide), Android TVs (including 1080p @ 320dpi = 960px CSS width < 992px lg breakpoint)
     use the full PC 2-column Details layout with Episodes right beside the cover & synopsis. */
  :global(:root.tv) .details-main { flex: 0 0 58.333333% !important; max-width: 58.333333% !important; }
  :global(:root.tv) .ep-side { display: flex !important; flex: 0 0 41.666667% !important; max-width: 41.666667% !important; padding-left: 2rem !important; }
  :global(:root.tv) .ep-stack-head, :global(:root.tv) .ep-stack { display: none !important; }
  @media (hover: none) and (pointer: none) {
    .details-main { flex: 0 0 58.333333% !important; max-width: 58.333333% !important; }
    .ep-side { display: flex !important; flex: 0 0 41.666667% !important; max-width: 41.666667% !important; padding-left: 2rem !important; }
    .ep-stack-head, .ep-stack { display: none !important; }
  }
  .close {
    top: 5rem !important;
    left: unset !important;
    right: 3rem !important;
  }
  .order {
    top: 7rem !important;
    left: -5rem !important;
  }
  @media (min-width: 577px) {
    .cover {
      max-width: 35% !important;
    }
  }
  .row {
    padding-top: 12rem !important
  }
  @media (min-width: 769px) {
    .row  {
      padding: 0 10rem;
    }
  }
  .cover {
    aspect-ratio: 7/10;
  }
  /* The banner melts into the page instead of ending on a hard edge: taller, at full strength along its top and gone at its foot,
     so the poster, the title and the buttons share one backdrop, on the dark theme and on pure black alike. */
  .modal-content :global(.anime-details) {
    aspect-ratio: 4 / 1;
    min-height: 32rem;
    opacity: .6;
    -webkit-mask-image: linear-gradient(to bottom, #000 0%, #000 26%, rgba(0, 0, 0, .5) 60%, transparent 100%);
    mask-image: linear-gradient(to bottom, #000 0%, #000 26%, rgba(0, 0, 0, .5) 60%, transparent 100%);
  }
  /* The poster stands on the backdrop: a hairline edge that still reads on pure black, and a soft shadow under it. */
  .poster-frame {
    border-radius: var(--base-border-radius, .4rem);
    box-shadow: 0 0 0 var(--base-border-width, 1px) hsla(var(--white-color-hsl), 0.07), 0 2.4rem 5rem -1.6rem hsla(var(--black-color-hsl), 0.75);
  }
  /* A light-novel title runs to six lines over the banner (owner 2026-11-09: "DO something with text overflow"): long ones are
     smaller and stop at three lines; the whole title is on hover. */
  .details-title {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    overflow: hidden;
    overflow-wrap: anywhere;
    line-height: 1.18;
    letter-spacing: -.01em;
    text-wrap: balance;
    text-shadow: 0 .2rem 2.4rem hsla(var(--dark-color-hsl), 0.6);
  }
  .details-title.long-title {
    font-size: clamp(2.2rem, 2.4vw, 3.2rem) !important;
    line-height: 1.22;
  }
  /* Other names of the show: one quiet line, cut at two lines; all of them on hover. */
  .alt-titles {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
    margin-top: .8rem;
    font-size: 1.4rem;
    line-height: 1.45;
    color: hsla(var(--white-color-hsl), 0.55);
  }
  /* The column beside the poster hangs on one left edge, in three steps of falling weight: the show's name and numbers, the
     watch and list controls, then one quiet line of the site links and the people you follow. Bottom-aligned with the poster.
     Nothing here clips or transforms its children: the list entry and the profile cards open past its edges, and the videos
     window is placed against the whole app window. */
  .hero-info {
    display: flex;
    flex-direction: column;
    gap: 2.4rem;
    min-width: 0;
    text-align: center;
  }
  @media (min-width: 577px) {
    .hero-info {
      flex: 1 1 0;
      text-align: left;
    }
  }
  /* One row of controls at one height, in three falling weights: the watch button (solid), one tray holding the list entry, the
     favourite and the videos (a soft plate), and "Download when available" (an outline only). */
  .play {
    gap: 1.2rem;
    justify-content: center;
  }
  .wait-slot {
    display: inline-flex;
    max-width: 100%;
  }
  /* No gap left behind when the show needs no such button. */
  .wait-slot:not(:has(.btn)) {
    display: none;
  }
  .wait-slot :global(.btn) {
    display: inline-flex;
    align-items: center;
    gap: .8rem;
    height: 4.4rem;
    padding: 0 1.6rem 0 1.3rem;
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.16) !important;
    border-radius: .6rem;
    background: transparent !important;
    box-shadow: none !important;
    color: hsla(var(--white-color-hsl), 0.82) !important;
    font-size: 1.4rem;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    text-decoration: none !important;
    transition: scale .2s ease, background-color .15s ease, border-color .15s ease, color .15s ease;
  }
  .wait-slot :global(.btn:not([disabled]):hover), .wait-slot :global(.btn:focus-visible) {
    border-color: hsla(var(--white-color-hsl), 0.32) !important;
    background: hsla(var(--white-color-hsl), 0.07) !important;
    color: hsl(var(--white-color-hsl)) !important;
  }
  .wait-slot :global(.wait-icon) {
    flex: none;
  }
  .play .cta {
    height: 4.4rem;
    line-height: 1;
    font-size: 1.6rem;
    border-radius: .6rem;
  }
  .icon-tray {
    display: inline-flex;
    align-items: center;
    gap: .2rem;
    height: 4.4rem;
    padding: .4rem;
    border-radius: .6rem;
    background: hsla(var(--white-color-hsl), 0.07);
  }
  /* No tray when it would hold nothing (signed out, and the show has no videos). */
  .icon-tray:not(:has(> .btn.d-flex, > .score-dropdown)) {
    display: none;
  }
  .icon-tray > :global(.score-dropdown) {
    margin: 0 !important;
  }
  .icon-tray > :global(.btn), .icon-tray > :global(.score-dropdown) > :global(.scoring-btn) {
    width: 3.6rem !important;
    height: 3.6rem !important;
    min-width: 0;
    margin: 0 !important;
    padding: 0 !important;
    border-radius: var(--base-border-radius, .4rem);
    background: transparent !important;
    color: hsla(var(--white-color-hsl), 0.85);
    transition: scale .2s ease, background-color .15s ease, color .15s ease;
  }
  .icon-tray > :global(.btn:not([disabled]):hover), .icon-tray > :global(.btn:focus-visible),
  .icon-tray > :global(.score-dropdown) > :global(.scoring-btn:not([disabled]):hover), .icon-tray > :global(.score-dropdown) > :global(.scoring-btn:focus-visible) {
    background: hsla(var(--white-color-hsl), 0.12) !important;
    color: hsl(var(--white-color-hsl));
  }
  /* Where the page stops when the "+N" following button is pressed: clear of the window's top edge. */
  .social-anchor {
    scroll-margin-top: 6rem;
  }
  /* The show's videos and the people you follow: side by side in a wide column (the videos' half never wider than 64rem, so
     the player stays small), one under the other in a narrow one. */
  .pair-cell {
    min-width: 0;
  }
  .pair.duo {
    display: grid;
    grid-template-columns: min(52%, 64rem) minmax(0, 1fr);
    column-gap: 2.8rem;
    align-items: start;
  }
  /* The quiet line under the controls: plain words with no plates. The site links, a hairline, then the expanded faces of the
     people you follow; every item the same height and weight, so it reads as one balanced row. */
  .hero-footer {
    margin-top: 1.8rem;
    gap: .8rem 3.2rem;
    justify-content: center;
  }
  @media (min-width: 577px) {
    .play, .hero-footer {
      justify-content: flex-start;
    }
  }
  /* The hairline stands in the middle of the gap and takes no room of its own. */
  .hero-footer:not(.wrapped) > .ext-links + :global(.friends)::before {
    content: '';
    position: absolute;
    top: 50%;
    left: -1.6rem;
    width: var(--base-border-width, 1px);
    height: 2.2rem;
    translate: 0 -50%;
    background: hsla(var(--white-color-hsl), 0.16);
  }
  .ext-links {
    gap: .6rem 2rem;
  }
  .ext-link-btn {
    height: 4.2rem;
    gap: .85rem;
    padding: 0;
    border: 0;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.72);
    font-size: 1.45rem;
    font-weight: 500;
    line-height: 1;
    transition: color .15s ease;
  }
  .ext-link-btn:hover, .ext-link-btn:focus-visible {
    color: hsl(var(--white-color-hsl));
  }
  .ext-link-btn:hover span, .ext-link-btn:focus-visible span {
    text-decoration: underline;
    text-underline-offset: .3rem;
  }
  .ext-link-icon {
    width: 2.4rem;
    height: 2.4rem;
    object-fit: contain;
    opacity: .85;
    transition: opacity .15s ease;
  }
  .ext-link-btn:hover .ext-link-icon, .ext-link-btn:focus-visible .ext-link-icon {
    opacity: 1;
  }
  @media (pointer: coarse) {
    .icon-tray { padding: 0; gap: .6rem; }
    .icon-tray > :global(.btn), .icon-tray > :global(.score-dropdown) > :global(.scoring-btn) { width: 4.4rem !important; height: 4.4rem !important; }
  }
  /* Mobile AniList-style compact hero: clear top banner art, compact overlapping left poster, title beside it, full-width actions below. */
  @media (max-width: 576px) {
    .details-close {
      top: calc(1.2rem + var(--safe-area-top, 0px)) !important;
      right: 1.4rem !important;
      background: rgba(16, 18, 24, 0.72) !important;
      backdrop-filter: blur(8px);
    }
    .modal-content :global(.anime-details) {
      aspect-ratio: auto;
      height: 18.5rem;
      min-height: 18.5rem;
      opacity: 0.92;
      -webkit-mask-image: linear-gradient(to bottom, #000 0%, #000 58%, rgba(0, 0, 0, .45) 84%, transparent 100%);
      mask-image: linear-gradient(to bottom, #000 0%, #000 58%, rgba(0, 0, 0, .45) 84%, transparent 100%);
    }
    .row {
      padding-top: 9.8rem !important;
      padding-left: 1.4rem !important;
      padding-right: 1.4rem !important;
    }
    .hero {
      display: grid !important;
      grid-template-columns: 10.6rem minmax(0, 1fr);
      column-gap: 1.4rem;
      row-gap: 1.4rem;
      align-items: end;
      padding-bottom: 1.4rem !important;
      margin-bottom: 1rem !important;
    }
    .cover {
      width: 10.6rem !important;
      max-width: 10.6rem !important;
      max-height: none !important;
      aspect-ratio: 7 / 10;
      margin-bottom: 0 !important;
      align-self: end;
    }
    .poster-frame {
      border-radius: 0.7rem;
      overflow: hidden;
      box-shadow: 0 0 0 1px hsla(var(--white-color-hsl), 0.12), 0 1.2rem 2.8rem -0.6rem hsla(var(--black-color-hsl), 0.85);
    }
    .hero-info {
      display: contents;
    }
    .identity {
      grid-column: 2;
      grid-row: 1;
      align-self: end;
      text-align: left;
      min-width: 0;
      padding-bottom: 0.2rem;
    }
    .details-title {
      font-size: 2.05rem !important;
      line-height: 1.2;
      text-wrap: pretty;
    }
    .details-title.long-title {
      font-size: 1.8rem !important;
      line-height: 1.22;
    }
    .alt-titles {
      margin-top: 0.45rem;
      font-size: 1.2rem;
      line-height: 1.35;
      -webkit-line-clamp: 1;
    }
    .hero-actions {
      grid-column: 1 / -1;
      grid-row: 2;
      min-width: 0;
    }
    .play {
      justify-content: flex-start;
      gap: 0.8rem;
    }
    .play .cta {
      flex: 1 1 0;
      width: auto !important;
      min-width: 14rem;
      height: 4.2rem;
      font-size: 1.5rem;
    }
    .icon-tray {
      height: 4.2rem;
      padding: 0.3rem;
      gap: 0.3rem;
      flex-shrink: 0;
    }
    .icon-tray > :global(.btn), .icon-tray > :global(.score-dropdown) > :global(.scoring-btn) {
      width: 3.6rem !important;
      height: 3.6rem !important;
    }
    .play :global(.download-remaining-btn) {
      margin-left: 0 !important;
      flex: 1 1 100%;
      height: 4rem;
      font-size: 1.35rem;
      justify-content: center;
      border-radius: 0.6rem;
    }
    .wait-slot {
      flex: 1 1 100%;
    }
    .wait-slot :global(.btn) {
      width: 100%;
      justify-content: center;
      height: 4rem;
    }
    .hero-footer {
      margin-top: 1rem;
      justify-content: flex-start;
      gap: 0.4rem 1.4rem;
    }
    .ext-links {
      gap: 0.4rem 1.4rem;
    }
    .ext-link-btn {
      height: 3.4rem;
      font-size: 1.3rem;
      gap: 0.65rem;
    }
    .ext-link-icon {
      width: 2rem;
      height: 2rem;
    }
  }
  .franchise-graph-wrap {
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 0.9rem;
    padding: 1.2rem 1.4rem;
  }
  .fg-chain {
    gap: 0.55rem;
  }
  .fg-connector {
    min-width: 2.2rem;
    opacity: 0.7;
  }
  .fg-node {
    position: relative;
    width: 24rem;
    gap: 0.85rem;
    padding: 0.75rem 0.9rem;
    border-radius: 0.75rem;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(24, 28, 38, 0.85);
    color: inherit;
    cursor: pointer;
    transition: border-color 0.15s ease, background 0.15s ease, transform 0.15s ease;
  }
  .fg-node:hover, .fg-node:focus-visible {
    border-color: rgba(120, 175, 255, 0.85);
    background: rgba(44, 58, 86, 0.85);
    outline: none;
  }
  .fg-node.fg-current {
    border-color: var(--tertiary-color, #4e84eb);
    background: rgba(65, 118, 220, 0.22);
    cursor: default;
  }
  .fg-side-node {
    width: 22rem;
  }
  .fg-order-pill {
    position: absolute;
    top: -0.55rem;
    left: -0.55rem;
    width: 2rem;
    height: 2rem;
    border-radius: 999px;
    background: var(--tertiary-color, #4e84eb);
    color: #fff;
    font-size: 1.1rem;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
  }
  .fg-poster {
    width: 4.4rem;
    height: 6.2rem;
    object-fit: cover;
    border-radius: 0.4rem;
  }
  .fg-poster-sm {
    width: 3.6rem;
    height: 5rem;
    object-fit: cover;
    border-radius: 0.35rem;
  }
  .fg-meta {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    flex: 1;
  }
  .fg-title {
    font-size: 1.3rem;
    line-height: 1.25;
  }
  .fg-rel-tag {
    font-size: 1rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: rgba(255, 255, 255, 0.72);
  }
  .fg-status-pill {
    font-size: 1rem;
    font-weight: 700;
    padding: 0.1rem 0.45rem;
    border-radius: 999px;
  }
  .fg-status-done {
    background: rgba(52, 199, 89, 0.22);
    color: #7ae596;
  }
  .fg-status-watching {
    background: rgba(78, 132, 235, 0.28);
    color: #9dc2ff;
  }
  .fg-status-plan {
    background: rgba(245, 185, 66, 0.2);
    color: #ffd166;
  }
  .fg-status-other {
    background: rgba(255, 255, 255, 0.12);
    color: rgba(255, 255, 255, 0.8);
  }
  .fg-branch-section {
    border-top: 1px dashed rgba(255, 255, 255, 0.12);
  }

  /* Android Phone Full-Screen Details Sheet (:root.phone only) */
  :global(:root.phone) .modal-full {
    z-index: 90 !important;
  }
  .phone-details-back {
    position: fixed;
    top: calc(max(12px, var(--safe-area-top, 0px)) + 4px);
    left: 14px;
    z-index: 35;
    width: 38px;
    height: 38px;
    border: 0;
    border-radius: 8px;
    background: rgba(16, 18, 22, 0.72);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    color: #fff;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.4);
  }
  :global(:root.phone) .modal-content {
    padding-bottom: calc(82px + max(12px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px))) !important;
  }
  :global(:root.phone) .modal-content :global(.anime-details) {
    height: 240px !important;
    min-height: 240px !important;
    aspect-ratio: auto !important;
    object-fit: cover;
  }
  :global(:root.phone) .row {
    padding-top: calc(108px + var(--safe-area-top, 0px)) !important;
    padding-left: 16px !important;
    padding-right: 16px !important;
    margin: 0 !important;
  }
  :global(:root.phone) .details-main {
    padding-left: 0 !important;
    padding-right: 0 !important;
  }
  :global(:root.phone) .hero {
    flex-direction: row !important;
    align-items: flex-end !important;
    gap: 14px;
    padding-bottom: 14px !important;
    margin-bottom: 10px !important;
  }
  :global(:root.phone) .cover {
    width: 104px !important;
    min-width: 104px !important;
    max-width: 104px !important;
    max-height: 152px !important;
    margin-bottom: 0 !important;
    flex-shrink: 0;
  }
  :global(:root.phone) .poster-frame {
    width: 104px;
    height: 148px;
    border-radius: 12px !important;
    overflow: hidden;
  }
  :global(:root.phone) .hero-info {
    flex: 1 1 0;
    min-width: 0;
    text-align: left !important;
    padding-left: 0 !important;
    margin-left: 0 !important;
    gap: 10px !important;
  }
  :global(:root.phone) .details-title {
    font-size: 20px !important;
    line-height: 24px !important;
    font-weight: 800 !important;
    -webkit-line-clamp: 3;
  }
  :global(:root.phone) .alt-titles {
    margin-top: 4px !important;
    font-size: 12.5px !important;
    line-height: 16px !important;
    -webkit-line-clamp: 1;
  }
  :global(:root.phone) .play {
    justify-content: flex-start !important;
    gap: 8px !important;
  }
  :global(:root.phone) .play .cta,
  :global(:root.phone) .play .download-remaining-btn {
    display: none !important;
  }
  :global(:root.phone) .icon-tray {
    height: 44px !important;
    border-radius: 12px !important;
    background: var(--phone-surface-1, hsl(220, 10%, 11%)) !important;
  }
  :global(:root.phone) .icon-tray > :global(.btn),
  :global(:root.phone) .icon-tray > :global(.score-dropdown) > :global(.scoring-btn) {
    width: 40px !important;
    height: 40px !important;
  }
  :global(:root.phone) .hero-footer {
    justify-content: flex-start !important;
  }
  .phone-synopsis-clamp {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 4;
    overflow: hidden;
  }
  .phone-synopsis-more {
    margin-top: 6px;
    padding: 6px 0;
    border: 0;
    background: transparent;
    color: hsla(0, 0%, 100%, 0.78);
    font-size: 13.5px;
    font-weight: 700;
  }
  :global(:root.phone) .ep-stack {
    padding: 0 !important;
    margin-top: 8px !important;
  }
  :global(:root.phone) .ep-stack :global(.h-600) {
    height: auto !important;
    max-height: none !important;
    overflow: visible !important;
  }
  .phone-details-sticky-bar {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 36;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 16px max(12px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px));
    background: var(--phone-glass, hsla(220, 12%, 7%, 0.88));
    backdrop-filter: blur(20px) saturate(160%);
    -webkit-backdrop-filter: blur(20px) saturate(160%);
    border-top: 1px solid var(--phone-hairline, hsla(0, 0%, 100%, 0.08));
  }
  .phone-sticky-play {
    flex: 1 1 auto;
    height: 42px;
    border: 0;
    border-radius: 8px;
    background: #ffffff;
    color: hsl(220, 12%, 7%);
    font-size: 14px;
    font-weight: 800;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
  }
  .phone-sticky-play:disabled {
    opacity: 0.45;
  }
  .phone-sticky-dl {
    width: 42px;
    height: 42px;
    border: 0;
    border-radius: 8px;
    background: var(--phone-surface-2, hsl(220, 10%, 16%));
    color: #fff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
</style>
