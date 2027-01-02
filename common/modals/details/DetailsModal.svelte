<script>
  import { tick, onDestroy } from 'svelte'
  import { prefersReducedMotion, scrimFade, panelSwap } from '@/modules/motion.js'
  import { play, getEpisodeMetadataForMedia, getKitsuMappings, getMediaMaxEp, formatMapShort } from '@/modules/anime/anime.js'
  import { settings } from '@/modules/settings.js'
  import { isHiddenByAdult } from '@/modules/anime/adultContent.js'
  import { cache, caches, mediaCache, fromCache } from '@/modules/cache.js'
  import { status as networkStatus } from '@/modules/networking.js'
  import { shiroSourceEnabled } from '@/modules/extensions/shiroSource.js'
  import { releaseIndexClient } from '@/modules/seasonal/grab/releaseIndexClient.js'
  import { warmEpisodeReleases } from '@/modules/seasonal/grab/rankedModal.js'
  import { modalResolution, readSeederChecks } from '@/modules/seasonal/grab/modalView.js'
  import { lastGroupFor } from '@/modules/seasonal/grab/groupAffinity.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { click } from '@/modules/lib/click.js'
  import { windowControls } from '@/modules/lib/windowFocus.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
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
  import SectionEmpty from '@/modals/details/components/SectionEmpty.svelte'
  import NestedDropdown from '@/components/overlays/NestedDropdown.svelte'
  import BottomSheet from '@/components/BottomSheet.svelte'
  import { openNoteEditor, liveNoteOf, notesVersion, parseAnimeNote, noteHueFor, noteEditorState } from '@/modules/animeNotes.js'
  import { askedFrom, coveredByList, WHEN_AVAILABLE_WORDS } from '@/modules/seasonal/grab/whenAvailableCore.js'
  import { askWhenAvailable, stopWhenAvailable } from '@/modules/seasonal/grab/whenAvailable.js'
  import { adultRefused } from '@/modules/seasonal/grab/waitingForRelease.js'
  import { KEEPS_DOWNLOAD_RECORDS } from '@/modules/bridgeShiro.js'
  import { COMMON } from '@/modules/bridge.js'
  import SmallCard from '@/components/cards/SmallCard.svelte'
  import SmallCardSk from '@/components/skeletons/SmallCardSk.svelte'
  import Helper from '@/modules/providers/helper.js'
  import { localMediaListEntry } from '@/modules/localList/index.js'
  import { resizeObserver } from '@/modules/util.js'
  import { page, modal } from '@/modules/navigation.js'
  import DOMPurify from 'dompurify'
  import { marked } from 'marked'
  import { DESCRIPTION_TAGS, DESCRIPTION_ATTR, webLinksOnly, clickedLink, collapseEmptyDescriptionLines } from '@/modules/descriptionHtml.js'
  import { buildFranchiseWatchOrder, missingShows } from '@/modules/anime/franchiseGraph.js'
  import { grabQueue } from '@/modules/seasonal/grab/client.js'
  import { confirmDownloadPlan, needsMissingConfirm } from '@/modules/seasonal/grab/bulkConfirm.js'
  import { gatherDownloadContext, startBulkDownloadJob } from '@/modules/seasonal/grab/bulkQueue.js'
  import { fileEpisode, learnEpisodeZero } from '@/modules/anime/nextEpisode.js'
  import { isOnDisk } from '@/modules/seasonal/grab/localDisk.js'
  import { libraryHasEpisode } from '@/modules/library/diskMap.js'
  import { reasonLabel } from '@/modules/seasonal/grab/reasons.js'
  import { remoteServerCanDownload, remoteServerLabel, remoteServerState, sendDownloadToRemote } from '@/modules/remoteServer/client.js'
  import { chooseDownloadTarget } from '@/modules/remoteServer/downloadTarget.js'
  import { sendEpisodesToPc, sentToPcLine } from '@/modules/library/sendToPc.js'
  import { buildRemoteDownloadPayload } from '@/modules/remoteServer/protocol.js'
  import { toast } from 'svelte-sonner'
  import { Play, ArrowDown01, ArrowUp10, Download, ArrowRight, ArrowLeft, MoreHorizontal, ExternalLink, StickyNote, PencilLine, FileText, GitBranch, Sparkles, X } from 'lucide-svelte'
  import { cutText } from '@/modules/lib/cutText.js'

  $: view = $modal[modal.ANIME_DETAILS]?.data
  function close () {
    modal.close(modal.ANIME_DETAILS)
  }

  let _modal
  let container = null
  let staticMedia
  let closeMediaTimer = null
  let listEditorOpen = false
  let listEditorFor = null
  $: media = view ? fromCache($mediaCache, view?.id === media?.id ? media : (mediaCache.value[view?.id] ?? view)) : null
  $: liveMedia = media ?? staticMedia
  $: detailsOpen = Boolean(media)
  $: instantHideForPlayer = !detailsOpen && $page === page.PLAYER
  $: {
    if (media) {
      if (closeMediaTimer) { clearTimeout(closeMediaTimer); closeMediaTimer = null }
      if (!staticMedia || staticMedia?.id !== media?.id) staticMedia = media
    } else if (staticMedia && !closeMediaTimer) {
      const delay = (prefersReducedMotion() || SUPPORTS.isTV || $page === page.PLAYER) ? 0 : ($phoneLayout ? 250 : 210)
      if (delay === 0) {
        staticMedia = null
      } else {
        closeMediaTimer = setTimeout(() => {
          closeMediaTimer = null
          if (!media) staticMedia = null
        }, delay)
      }
    }
  }
  onDestroy(() => {
    if (closeMediaTimer) { clearTimeout(closeMediaTimer); closeMediaTimer = null }
  })
  // Reset via a helper (never directly inside `$:`) so Svelte 4's `bind:open`
  // doesn't back-invalidate `staticMedia` and re-render the entire details page.
  function syncEditorForShow (id) {
    if (!id) {
      if (listEditorOpen) listEditorOpen = false
      listEditorFor = null
    } else if (id !== listEditorFor) {
      listEditorFor = id
      if (listEditorOpen) listEditorOpen = false
    }
  }
  $: syncEditorForShow(staticMedia?.id ?? null)
  $: episodeOrder = !!staticMedia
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
  let fullLoading = false
  // The whole show did not come (an outage, no connection): asked for again when the connection is back, and every minute while its
  // page is open. It stayed without its description until the page was opened anew.
  let fullMissing = false
  let fullRetryTimer = null
  function retryFull () {
    clearTimeout(fullRetryTimer)
    if (fullMissing) fullFor = null
  }
  let wasOffline = /offline/i.test(networkStatus.value)
  onDestroy(networkStatus.subscribe((value) => {
    const offline = /offline/i.test(value)
    if (wasOffline && !offline) retryFull()
    wasOffline = offline
  }))
  onDestroy(() => clearTimeout(fullRetryTimer))
  $: if (!staticMedia) fullFor = null
  $: if (staticMedia?.id && needsFullDetails(staticMedia) && fullFor !== staticMedia.id) loadFull(staticMedia.id)
  let warmedFor = null
  $: if (!staticMedia) warmedFor = null
  $: if (staticMedia?.id && warmedFor !== staticMedia.id) {
    warmedFor = staticMedia.id
    warmNextEpisode(staticMedia)
  }
  async function warmNextEpisode (show) {
    if (!show?.id || show.status === 'NOT_YET_RELEASED' || $networkStatus === 'offline' || !shiroSourceEnabled()) return
    const client = releaseIndexClient()
    if (!client) return
    await learnEpisodeZero([show])
    if (staticMedia?.id !== show.id) return
    const maxAired = getMediaMaxEp(show, true)
    if (show.status !== 'FINISHED' && maxAired <= 0) return
    const prog = ['CURRENT', 'REPEATING', 'PAUSED', 'DROPPED'].includes(show.mediaListEntry?.status) ? (Number(show.mediaListEntry?.progress) || 0) : 0
    const count = prog > 0 && (!maxAired || prog < maxAired) ? prog + 1 : 1
    if (show.status !== 'FINISHED' && maxAired > 0 && count > maxAired) return
    const episode = fileEpisode(count, show.id)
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
    clearTimeout(fullRetryTimer)
    fullFor = id
    fullLoading = true
    fullMissing = false
    let isAnswered = false
    try {
      let full = (await anilistClient.searchIDSingle({ id }))?.data?.Media
      if ((!full || needsFullDetails(full)) && $networkStatus !== 'offline') {
        const res = await anilistClient.searchIDSingle({ id, skipCache: true })
        isAnswered = Boolean(res?.data?.Media && !res.fromFallback)
        full = res?.data?.Media || full
      }
      if (full && !needsFullDetails(full)) isAnswered = true
      if (full && staticMedia?.id === id) {
        const localEntry = (!Helper.isAuthorized() && !staticMedia.mediaListEntry && !full.mediaListEntry)
          ? localMediaListEntry(id)
          : null
        const resolvedListEntry = staticMedia.mediaListEntry ?? full.mediaListEntry ?? localEntry
        if (localEntry && mediaCache.value?.[id] && !mediaCache.value[id].mediaListEntry) {
          mediaCache.update((cur) => cur?.[id] && !cur[id].mediaListEntry ? { ...cur, [id]: { ...cur[id], mediaListEntry: localEntry } } : cur)
        }
        staticMedia = {
          ...staticMedia,
          ...full,
          mediaListEntry: resolvedListEntry,
          isFavourite: staticMedia.isFavourite ?? full.isFavourite,
          tags: full.tags ?? staticMedia.tags,
          genres: full.genres ?? staticMedia.genres
        }
      }
    } catch (e) {
      console.warn('[details] could not load the whole show', e)
    } finally {
      if (fullFor === id) {
        fullLoading = false
        fullMissing = !isAnswered
        if (fullMissing) fullRetryTimer = setTimeout(retryFull, 60_000)
      }
    }
  }
  $: effectiveListEntry = liveMedia?.mediaListEntry || (!Helper.isAuthorized() && liveMedia?.id ? localMediaListEntry(liveMedia.id) : null)
  $: watched = effectiveListEntry?.status === 'COMPLETED'
  $: hasSpoiler = $settings.spoilerStatus.includes(effectiveListEntry?.status ?? 'NOTONLIST')
  $: userProgress = ['CURRENT', 'REPEATING', 'PAUSED', 'DROPPED'].includes(effectiveListEntry?.status) && effectiveListEntry?.progress
  $: airedMaxForShow = staticMedia
    ? (Number(getMediaMaxEp(staticMedia, true)) || (staticMedia.status === 'FINISHED' ? Number(staticMedia.episodes) || 0 : 0))
    : 0
  $: watchedForShow = Number(effectiveListEntry?.progress) || 0
  $: remainingUnwatched = (staticMedia && staticMedia.status !== 'NOT_YET_RELEASED' && !watched && airedMaxForShow > watchedForShow)
    ? (airedMaxForShow - watchedForShow)
    : 0

  let downloadingRemaining = false
  async function downloadRemainingEpisodes () {
    if (!staticMedia?.id || remainingUnwatched < 1 || downloadingRemaining) return
    const showName = anilistClient.title(staticMedia) || 'Anime'
    // The page can be closed or show another show before the question is answered or the last episode is sent.
    const show = staticMedia
    const watchedTo = watchedForShow
    const airedTo = airedMaxForShow
    await learnEpisodeZero([show])
    const startEp = fileEpisode(watchedTo, show.id) + 1
    const endEp = fileEpisode(airedTo, show.id)
    const target = await chooseDownloadTarget({
      title: `Download remaining episodes of ${showName}`,
      message: `Save ${remainingUnwatched} remaining episode${remainingUnwatched === 1 ? '' : 's'} on your phone or send them to ${remoteServerLabel.value || 'your PC'}?`
    })
    if (!target || target === 'none') return
    downloadingRemaining = true
    try {
      if (target === 'remote') {
        const pc = remoteServerLabel.value || 'your PC'
        if (endEp > startEp) toast.message(showName, { description: `Sending ${endEp - startEp + 1} episodes to ${pc}.` })
        const sent = await sendEpisodesToPc({
          startEp,
          endEp,
          send: (episode) => sendDownloadToRemote(buildRemoteDownloadPayload({ media: show, episode }), { quiet: true }),
          connected: () => remoteServerState.value?.status === 'connected'
        })
        toast[sent.queued > 0 ? 'success' : 'error'](showName, { description: sentToPcLine(sent, pc) })
        return
      }
      const queuedEps = new Set(
        ($grabQueue || [])
          .filter((r) => Number(r?.anilistId) === Number(show.id) && ['queued', 'downloading', 'queued_nzb'].includes(r?.status))
          .map((r) => Number(r.episode))
      )
      const duration = Number(show.duration) > 0 ? Number(show.duration) : 24
      const cover = show.coverImage?.large || show.coverImage?.medium || ''
      const targets = []
      for (let ep = startEp; ep <= endEp; ep += 1) {
        const onDisk = isOnDisk(show.id, ep) || libraryHasEpisode(show.id, ep)
        targets.push({
          anilistId: show.id,
          nextEpisode: ep,
          displayTitle: showName,
          cover,
          duration,
          onDisk,
          queued: !onDisk && queuedEps.has(ep)
        })
      }
      const remaining = targets.filter((t) => !t.onDisk && !t.queued)
      const ctx = await gatherDownloadContext()
      let chosenTargets = remaining
      let sizeOverride = null
      if (needsMissingConfirm(remaining, {
        sizeBand: ctx.sizeBand,
        freeBytes: ctx.diskSpace?.free ?? null,
        totalBytes: ctx.diskSpace?.total ?? null,
        queuedBytes: ctx.queuedBytes
      })) {
        const decision = await confirmDownloadPlan({
          mode: 'show',
          title: `Download remaining episodes of ${showName}`,
          targets,
          source: 'manual',
          allowRangeSelect: targets.length > 12,
          ...ctx
        })
        if (!decision?.confirmed || !decision.targets?.length) return
        chosenTargets = decision.targets
        sizeOverride = decision.sizeOverride ?? null
      }
      if (!chosenTargets.length) {
        toast.message(showName, { description: 'All remaining episodes are already on disk.' })
        return
      }
      const res = await startBulkDownloadJob({
        anilistId: show.id,
        episodes: chosenTargets.map((t) => Number(t.nextEpisode)),
        media: show,
        displayTitle: showName,
        cover,
        sizeOverride
      })
      if (res?.cancelled) {
        toast.message(showName, { description: res.enqueued > 0 ? `Cancelled remaining. Queued ${res.enqueued} episode${res.enqueued === 1 ? '' : 's'}.` : 'Download cancelled.' })
      } else if (res?.picker) {
        toast.message(`${showName} · Episode ${res.picker.episode}`, { description: reasonLabel(res.picker.reason) })
        modal.open(modal.TORRENT_MENU, { media: show, episode: res.picker.episode })
      } else if (res?.ok) {
        toast.success(showName, { description: `Queued ${res.enqueued} episode${res.enqueued === 1 ? '' : 's'}${res.group ? ` from ${res.group}` : ''}.` })
      } else {
        toast.message(showName, { description: reasonLabel(res?.reason || 'no_match') })
      }
    } catch (err) {
      console.error('download remaining failed', err)
      toast.error(showName, { description: 'Could not queue remaining episodes. Try again, or choose a download yourself.' })
    } finally {
      downloadingRemaining = false
    }
  }

  let relationsViewMode = 'cards'
  /** Whether the adult-content setting lets a related show be shown. @param {any} node */
  const adultAllowed = (node) => !isHiddenByAdult(node, settings.value.adult)
  $: filteredRelations = (staticMedia?.relations?.edges || [])
    .filter(({ node, relationType }) => relationType !== 'CHARACTER' && node.type === 'ANIME' && node.format !== 'MUSIC' && adultAllowed(node) && !missingIds.includes(node.id))
    .sort((a, b) => (a.node.seasonYear || Infinity) - (b.node.seasonYear || Infinity))
  $: franchiseGraph = staticMedia
    ? ($settings.titleLang, buildFranchiseWatchOrder(staticMedia, { mediaLookup: $mediaCache, allowedEdges: filteredRelations, isAllowed: adultAllowed, titleOf: (show) => anilistClient.title(show) }))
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
  let detailsExtra = null
  let extraFor = null
  $: if (staticMedia?.id !== extraFor) {
    extraFor = staticMedia?.id ?? null
    detailsExtra = extraFor ? anilistClient.detailsExtra({ id: extraFor }) : null
  }
  $: searchIDS = staticMedia && (async () => {
    const searchIDS = [...(staticMedia.relations?.edges?.filter(({ node }) => node.type === 'ANIME').map(({ node }) => node.id) || []), ...((await recommendations)?.data?.Media?.recommendations?.edges?.map(({ node }) => node.mediaRecommendation?.id) || [])]
    if (searchIDS.length === 0) {
      missingIds = []
      return Promise.resolve([])
    }
    const result = await anilistClient.searchAllIDS({ page: 1, perPage: 50, id: searchIDS })
    missingIds = missingShows(searchIDS, mediaCache.value, result)
    return Promise.resolve({
      ...result,
      data: {
        ...result?.data,
        Page: {
          ...result?.data?.Page,
          media: (result?.data?.Page?.media || []).filter(media => mediaCache.value[media.id])
        }
      }
    })
  })()

  /** @type {HTMLElement | null} */
  let openedFrom = null
  /** @type {HTMLElement | null} */
  let innerFrom = null
  let innerFor = null
  $: if (!staticMedia) innerFrom = null
  function isSpatialNav () {
    return SUPPORTS.isTV || (typeof document !== 'undefined' && document.documentElement?.classList?.contains('gamepad-nav'))
  }
  function returnFocus () {
    if (isSpatialNav() && innerFrom?.isConnected && innerFor === staticMedia?.id && _modal?.contains(innerFrom)) innerFrom.focus({ preventScroll: true })
    else _modal?.focus()
  }
  $: if (detailsOpen && !openedFrom && document.activeElement && document.activeElement !== document.body && !_modal?.contains(document.activeElement)) openedFrom = /** @type {HTMLElement} */ (document.activeElement)
  $: if (!detailsOpen && openedFrom) {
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
    if (isSpatialNav()) {
      // Wait for the next animation frame after mount so an opening OK/Enter keydown can never leak a keypress/click onto Watch Now.
      const targetId = staticMedia?.id
      tick().then(() => requestAnimationFrame(() => {
        if (!staticMedia || staticMedia.id !== targetId || !_modal) return
        const entry = /** @type {HTMLElement | null} */ (_modal.querySelector('[data-dpad-entry]:not([disabled])')) ?? windowControls(_modal)[0]
        if (entry) entry.focus({ preventScroll: true })
        else _modal.focus({ preventScroll: true })
      }))
    } else {
      _modal?.focus()
    }
  }
  $: staticMedia && (modal.length === 1 && $modal[modal.ANIME_DETAILS] && returnFocus())
  function checkClose (event) {
    if (event.defaultPrevented) return
    if (event.key !== 'Escape' && event.keyCode !== 27) return
    if (listEditorOpen || $noteEditorState?.media || document.fullscreenElement || !detailsOpen || modal.focused !== modal.ANIME_DETAILS) return
    const target = event.target
    if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable) return
    event.preventDefault()
    close()
  }
  function windowEscape (event) {
    if (event.defaultPrevented) return
    if (event.key !== 'Escape' && event.keyCode !== 27) return
    if (listEditorOpen || $noteEditorState?.media || document.fullscreenElement || !detailsOpen || modal.focused !== modal.ANIME_DETAILS) return
    const target = event.target
    if (_modal?.contains(target) || target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable) return
    event.preventDefault()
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
  $: playButtonText = getPlayButtonText(liveMedia)
  function toggleFavourite () {
    const target = media ?? staticMedia
    if (!target?.id) return
    const next = anilistClient.favourite({ id: target.id, isFavourite: !target.isFavourite })
    if (media) media = { ...media, isFavourite: next }
    else if (staticMedia) staticMedia = { ...staticMedia, isFavourite: next }
  }

  function sanitize(body) {
    if (!body) return ''
    const cleanBody = collapseEmptyDescriptionLines(body)
    marked.setOptions({
      pedantic: false,
      breaks: true,
      gfm: true
    })
    const allowedTags = SUPPORTS.isTV ? DESCRIPTION_TAGS.filter((t) => t !== 'a') : DESCRIPTION_TAGS
    return descriptionCleaner.sanitize(marked.parse(cleanBody).trim(), { ALLOWED_TAGS: allowedTags, ALLOWED_ATTR: DESCRIPTION_ATTR })
  }
  const descriptionCleaner = DOMPurify(window)
  descriptionCleaner.addHook('afterSanitizeAttributes', webLinksOnly)
  function openDescriptionLink (event) {
    if (SUPPORTS.isTV) return
    const link = clickedLink(event)
    if (link === null) return
    event.preventDefault()
    if (link) COMMON.openURI(link)
  }

  // Alternative title: strictly Romaji when main is English, or English when main is Romaji (never Japanese script).
  $: shownTitle = staticMedia ? anilistClient.title(staticMedia) : null
  $: altTitle = staticMedia ? anilistClient.altTitle(staticMedia) : ''

  let episodeList = []
  let episodeLoad
  $: if (episodeLoad) {
    const thisLoad = episodeLoad
    episodeLoad.then(episodes => {
      if (thisLoad !== episodeLoad) return
      episodeList = episodes ?? []
    })
  }

  let footerWrapped = false
  const watchFooter = resizeObserver((node) => {
    const first = node.firstElementChild
    const last = node.lastElementChild
    const wrapped = !!first && last !== first && last.offsetTop - first.offsetTop > 8
    if (wrapped !== footerWrapped) footerWrapped = wrapped
  })

  // Trailer on the left and ThemeSongs + Following sharing the right column in a wide column (70rem+);
  // stacked on narrow/phone. Sections stay visible with empty states instead of vanishing silently.
  let hasVideos = false
  let hasThemes = false
  let hasFollowing = false
  let pairWide = false
  /** @type {null | 'themes' | 'following'} */
  let sideFocus = null
  let sideFocusFor = null
  $: if (staticMedia?.id !== sideFocusFor) {
    sideFocusFor = staticMedia?.id ?? null
    sideFocus = null
  }
  $: if (!Helper.isAniAuth() && hasFollowing) hasFollowing = false
  $: if (!hasThemes && sideFocus === 'themes') sideFocus = null
  $: if (!hasFollowing && sideFocus === 'following') sideFocus = null
  $: duo = pairWide
  $: sharedSide = duo && Helper.isAniAuth()
  const watchPair = resizeObserver((node) => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
    const roomy = typeof window.matchMedia !== 'function' || window.matchMedia('(min-width: 901px)').matches
    const wide = roomy && node.clientWidth >= 70 * rem
    if (wide !== pairWide) pairWide = wide
  })

  let trailerHeightPx = 0
  function watchTrailer (cell) {
    if (typeof ResizeObserver !== 'function') return
    let shell = null
    const measure = () => {
      const height = shell ? Math.round(shell.getBoundingClientRect().height) : 0
      if (height !== trailerHeightPx) trailerHeightPx = height
    }
    const sizes = new ResizeObserver(measure)
    const follow = () => {
      const next = cell.querySelector('.player-shell')
      if (next !== shell) {
        if (shell) sizes.unobserve(shell)
        shell = next
        if (shell) sizes.observe(shell)
      }
      measure()
    }
    follow()
    const nodes = typeof MutationObserver === 'function' ? new MutationObserver(follow) : null
    nodes?.observe(cell, { childList: true, subtree: true })
    return {
      destroy () {
        nodes?.disconnect()
        sizes.disconnect()
        trailerHeightPx = 0
      }
    }
  }

  let themesSlotHeightPx = 0
  function watchThemesSlot (slot) {
    if (typeof ResizeObserver !== 'function') return
    const measure = () => {
      const head = slot.querySelector('.compact-head')
      const section = slot.querySelector('.theme-songs')
      const height = (head && section)
        ? Math.max(0, Math.round(section.getBoundingClientRect().bottom - head.getBoundingClientRect().top))
        : 0
      if (height !== themesSlotHeightPx) themesSlotHeightPx = height
    }
    const sizes = new ResizeObserver(measure)
    sizes.observe(slot)
    const nodes = typeof MutationObserver === 'function' ? new MutationObserver(measure) : null
    nodes?.observe(slot, { childList: true, subtree: true })
    measure()
    return {
      destroy () {
        nodes?.disconnect()
        sizes.disconnect()
        themesSlotHeightPx = 0
      }
    }
  }

  // External links fold into More options whenever the hero action row would wrap (and always on phone/TV).
  let foldExtLinks = false
  function watchPlayRow (node) {
    let extWidth = null
    const measure = () => {
      if ($phoneLayout || SUPPORTS.isTV) {
        foldExtLinks = true
        return
      }
      const available = node.clientWidth
      if (available <= 0) {
        foldExtLinks = false
        return
      }
      const extEl = node.querySelector(':scope > .ext-links')
      if (extEl && extEl.offsetWidth > 0) extWidth = extEl.offsetWidth
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
      const gap = parseFloat(getComputedStyle(node).columnGap) || 0
      let needed = extWidth ?? (staticMedia?.idMal ? 8.2 : 4.4) * rem
      for (const child of node.children) {
        if (!(child instanceof HTMLElement) || child === extEl) continue
        if (child.offsetWidth > 0) needed += child.offsetWidth + gap
      }
      const fold = available < Math.ceil(needed)
      if (fold !== foldExtLinks) foldExtLinks = fold
    }
    const resizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    const observeAll = () => {
      if (!resizes) return
      resizes.disconnect()
      resizes.observe(node)
      for (const child of node.children) resizes.observe(child)
    }
    const swaps = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => {
      observeAll()
      measure()
    })
    swaps?.observe(node, { childList: true })
    observeAll()
    requestAnimationFrame(measure)
    return {
      destroy () {
        resizes?.disconnect()
        swaps?.disconnect()
      }
    }
  }

  $: seasonalSettings = $settings.seasonal || {}
  $: autoDownloadAsked = staticMedia?.id ? askedFrom(seasonalSettings.perShow, staticMedia.id) != null : false
  $: autoDownloadRefused = staticMedia?.id ? ($settings.adult, adultRefused(staticMedia.id, staticMedia)) : true
  $: autoDownloadOffered = !autoDownloadRefused && !coveredByList({ status: media?.mediaListEntry?.status || null, automatic: !!seasonalSettings.autoGrab })
  $: canEditNote = Boolean(staticMedia?.id && !staticMedia.unlinked)
  $: rawNote = staticMedia ? ($notesVersion, liveNoteOf(staticMedia)) : ''
  $: parsedNote = parseAnimeNote(rawNote)
  $: hasExistingNote = Boolean(parsedNote.label)
  $: noteHue = noteHueFor(parsedNote.label)
  $: noteDetailLine = parsedNote.details ? parsedNote.details.split('\n').map(l => l.trim()).filter(Boolean).join(' · ') : ''

  function toggleAutoDownload () {
    if (!staticMedia?.id) return
    if (autoDownloadAsked) {
      stopWhenAvailable(staticMedia.id)
    } else {
      const fromEp = fileEpisode(Number(staticMedia?.nextAiringEpisode?.episode) || 1, staticMedia.id)
      askWhenAvailable({ anilistId: staticMedia.id, episode: fromEp, title: anilistClient.title(staticMedia) || null, aired: false })
    }
  }

  let phoneMoreOpen = false
  function resetPhoneMore (hasMedia) {
    if (!hasMedia && phoneMoreOpen) phoneMoreOpen = false
  }
  $: resetPhoneMore(Boolean(staticMedia))

  $: moreMenuItems = buildMoreMenuItems(staticMedia, media, foldExtLinks, hasExistingNote, autoDownloadAsked, autoDownloadOffered, remainingUnwatched, downloadingRemaining, $remoteServerCanDownload)
  function buildMoreMenuItems (show, liveMedia, folded, hasNote, asked, offered, remaining, downloading, remoteEnabled) {
    if (!show) return []
    const primary = []
    if (KEEPS_DOWNLOAD_RECORDS && (asked || offered)) {
      primary.push({
        label: asked ? WHEN_AVAILABLE_WORDS.stop : WHEN_AVAILABLE_WORDS.ask,
        icon: Download,
        close: true,
        onSelect: () => toggleAutoDownload()
      })
    }
    if (remaining > 1 && (!SUPPORTS.isTV || remoteEnabled)) {
      primary.push({
        label: downloading ? 'Queueing remaining…' : `Download remaining (${remaining})`,
        icon: Download,
        close: true,
        onSelect: () => downloadRemainingEpisodes()
      })
    }
    const external = []
    if (!SUPPORTS.isTV && (folded || $phoneLayout)) {
      if (show.id) {
        external.push({
          label: 'Open on AniList',
          icon: ExternalLink,
          close: true,
          onSelect: () => COMMON.openURI(`https://anilist.co/anime/${show.id}`)
        })
      }
      if (show.idMal) {
        external.push({
          label: 'Open on MyAnimeList',
          icon: ExternalLink,
          close: true,
          onSelect: () => COMMON.openURI(`https://myanimelist.net/anime/${show.idMal}`)
        })
      }
    }
    if (primary.length && external.length) primary.push({ type: 'separator' })
    return [...primary, ...external]
  }

  let synopsisExpanded = false
  $: if (staticMedia?.id) synopsisExpanded = false

  function openExtUrl (url) {
    COMMON.openURI(url)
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

  /** Smoothly morphs container height when swapping Details and Scoring in place (no-op on TV / reduced motion). */
  function animateSwapHeight (node, initial) {
    let prev = { ...initial }
    let stableHeight = 0
    let animating = false
    let cleanupTimer = null
    let seq = 0

    const clearAnim = () => {
      if (cleanupTimer) { clearTimeout(cleanupTimer); cleanupTimer = null }
      node.style.height = ''
      node.style.transition = ''
      node.style.overflow = ''
      animating = false
      stableHeight = Math.round(node.getBoundingClientRect().height)
    }

    const onEnd = (e) => {
      if (e.target === node && e.propertyName === 'height') clearAnim()
    }
    node.addEventListener('transitionend', onEnd)

    const ro = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          if (!animating) stableHeight = Math.round(node.getBoundingClientRect().height)
        })
      : null
    ro?.observe(node)
    requestAnimationFrame(() => {
      if (!animating) stableHeight = Math.round(node.getBoundingClientRect().height)
    })

    return {
      update (next) {
        const sameShow = next.id === prev.id
        const toggled = next.open !== prev.open
        prev = { ...next }
        if (!toggled) return
        const token = ++seq
        if (!sameShow || SUPPORTS.isTV || prefersReducedMotion()) {
          clearAnim()
          return
        }
        // In Svelte 4, parent action update() runs BEFORE child {#if} mounts the incoming pane:
        // lock the current height synchronously now (zero jump), then measure the new pane after tick().
        const fromH = animating ? node.getBoundingClientRect().height : (stableHeight || node.getBoundingClientRect().height)
        if (!fromH) {
          clearAnim()
          return
        }
        if (cleanupTimer) { clearTimeout(cleanupTimer); cleanupTimer = null }
        animating = true
        node.style.transition = 'none'
        node.style.overflow = 'hidden'
        node.style.height = `${fromH}px`
        tick().then(() => {
          if (token !== seq || !node.isConnected) return
          const targetPane = node.querySelector(`[data-swap-pane='${next.open ? 'editor' : 'details'}']`)
          const toH = targetPane ? targetPane.offsetHeight : 0
          if (!toH || Math.abs(toH - fromH) < 1) {
            clearAnim()
            return
          }
          void node.offsetHeight
          node.style.transition = 'height 220ms cubic-bezier(0.22, 1, 0.36, 1)'
          node.style.height = `${toH}px`
          cleanupTimer = setTimeout(() => { if (token === seq) clearAnim() }, 270)
        })
      },
      destroy () {
        seq++
        if (cleanupTimer) clearTimeout(cleanupTimer)
        node.removeEventListener('transitionend', onEnd)
        ro?.disconnect()
      }
    }
  }
</script>

<svelte:window on:keydown={windowEscape} />
<div class='modal modal-full z-50' class:show={detailsOpen} class:instant-hide={instantHideForPlayer} on:keydown={checkClose} on:focusin={(e) => { if (e.target !== _modal) { innerFrom = e.target; innerFor = staticMedia?.id } }} tabindex='-1' data-focus-keep-bg role='button' bind:this={_modal}>
  <div class='h-full modal-content bg-dark p-0 overflow-y-auto position-relative overflow-x-hidden' bind:this={container}>
    {#if staticMedia}
      {#if $phoneLayout}
        <button class='phone-details-back' type='button' aria-label='Back' use:click={() => close()}>
          <ArrowLeft size='22' strokeWidth='2.4' />
        </button>
      {:else}
        <button class='ui-btn ui-btn-quiet ui-btn-icon z-30 right-0 position-fixed mr-navigation-safe-area details-close' type='button' aria-label='Close' title='Close' use:click={() => close()}>
          <X size='2rem' />
        </button>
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
                  <SmartImage class='cover-img overflow-hidden h-full w-full' color={staticMedia?.coverImage?.color || 'var(--tertiary-color)'} images={[staticMedia.coverImage?.extraLarge, staticMedia.coverImage?.medium, './no_image_cover.jpg']}/>
                  <AudioLabel media={liveMedia} viewAnime={true} />
                </div>
              </div>
              <div class='hero-info pl-sm-20 ml-sm-20'>
                <div class='identity'>
                  <h1 class='font-weight-very-bold text-white select-all mb-0 font-scale-40 details-title' class:long-title={shownTitle?.length > 60} title={shownTitle} data-tip-overflow use:cutText>{shownTitle}</h1>
                  {#if altTitle}
                    <div class='alt-titles select-all' title={altTitle} data-tip-overflow use:cutText>{altTitle}</div>
                  {/if}
                </div>
                <div class='hero-actions'>
                  <div class='play d-flex flex-row flex-wrap align-items-center' use:watchPlayRow>
                    <button type='button' class='ui-btn ui-btn-primary ui-btn-lg cta w-250'
                            data-dpad-entry
                            use:click={() => { if (media) play(media) }}
                            disabled={staticMedia.status === 'NOT_YET_RELEASED'}>
                      <Play fill='currentColor' size='1.6rem' />
                      <span>{playButtonText}</span>
                    </button>
                    {#if Helper.keepsList()}
                      <Scoring class='hero-list-btn' media={liveMedia} viewAnime={true} labeled={true} bind:open={listEditorOpen} />
                    {/if}
                    {#if canEditNote || moreMenuItems.length}
                      <div class='icon-tray'>
                        {#if canEditNote}
                          <button
                            type='button'
                            class='ui-btn ui-btn-ghost ui-btn-icon note-tray-btn'
                            class:has-note={hasExistingNote}
                            style:--note-hue={noteHue.hex}
                            title={hasExistingNote ? `Edit note: ${parsedNote.label}` : 'Add note'}
                            aria-label={hasExistingNote ? `Edit note: ${parsedNote.label}` : 'Add note'}
                            use:click={() => openNoteEditor(staticMedia)}
                          >
                            <StickyNote size='1.65rem' />
                          </button>
                        {/if}
                        {#if moreMenuItems.length}
                          {#if $phoneLayout}
                            <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon more-opts-btn' aria-label='More options' title='More options' on:click={() => { phoneMoreOpen = true }}>
                              <MoreHorizontal size='1.7rem' />
                            </button>
                          {:else}
                            <NestedDropdown direction='bottom' align='right' compact panelWidth={34} items={moreMenuItems}>
                              <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon more-opts-btn' aria-label='More options' title='More options'>
                                <MoreHorizontal size='1.7rem' />
                              </button>
                            </NestedDropdown>
                          {/if}
                        {/if}
                      </div>
                    {/if}
                    {#if !SUPPORTS.isTV && !$phoneLayout && !foldExtLinks && (staticMedia.id || staticMedia.idMal)}
                      <div class='icon-tray ext-links' role='group' aria-label='External links'>
                        {#if staticMedia.id}
                          <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon ext-icon-btn' aria-label='AniList' title='Open on AniList' use:click={() => openExtUrl(`https://anilist.co/anime/${staticMedia.id}`)}>
                            <img class='ext-link-icon rounded' src='./anilist_icon.png' alt=''>
                          </button>
                        {/if}
                        {#if staticMedia.idMal}
                          <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon ext-icon-btn' aria-label='MyAnimeList' title='Open on MyAnimeList' use:click={() => openExtUrl(`https://myanimelist.net/anime/${staticMedia.idMal}`)}>
                            <img class='ext-link-icon rounded' src='./myanimelist_icon.png' alt=''>
                          </button>
                        {/if}
                      </div>
                    {/if}
                  </div>
                  <div class='hero-footer d-flex flex-wrap align-items-center' class:wrapped={footerWrapped} use:watchFooter>
                    <Following media={staticMedia} />
                  </div>
                </div>
              </div>
            </div>
            <div class='details-panel-swap' use:animateSwapHeight={{ open: listEditorOpen && Helper.keepsList(), id: staticMedia?.id }}>
              {#if listEditorOpen && Helper.keepsList()}
                <div class='swap-pane' data-swap-pane='editor' in:panelSwap={{ duration: 200, delay: 40, y: 6 }} out:panelSwap={{ duration: 140, y: -4, out: true }}>
                  <Scoring inline media={liveMedia} bind:open={listEditorOpen} onFavourite={toggleFavourite} />
                </div>
              {:else}
                <div class='swap-pane' data-swap-pane='details' in:panelSwap={{ duration: 200, delay: 40, y: -6 }} out:panelSwap={{ duration: 140, y: 4, out: true }}>
                  {#if hasExistingNote}
                    <button data-focus-tier='pill'
                      type='button'
                      class='details-note-bar not-reactive bg-dark-light w-full text-left pointer'
                      style:--note-hue={noteHue.hex}
                      aria-label='Edit note: {parsedNote.label}'
                      use:click={() => openNoteEditor(staticMedia)}
                    >
                      <span class='note-bar-icon d-inline-flex flex-shrink-0' aria-hidden='true'><StickyNote size='1.55rem' /></span>
                      <span class='note-bar-copy mw-0'>
                        <span class='note-bar-label' use:cutText>{parsedNote.label}</span>
                        {#if noteDetailLine}
                          <span class='note-bar-detail' use:cutText>{noteDetailLine}</span>
                        {/if}
                      </span>
                      <span class='note-bar-edit d-inline-flex align-items-center flex-shrink-0' aria-hidden='true'><PencilLine size='1.35rem' /></span>
                    </button>
                  {/if}
                  <Details media={staticMedia} alt={recommendations} extra={detailsExtra} {hasSpoiler} />
                </div>
              {/if}
            </div>
            <div class='w-full d-flex flex-row align-items-center pt-20 mt-10'>
              <div class='font-size-18 font-weight-bold pr-15 text-white text-nowrap'>Synopsis</div>
              <hr class='w-full' />
            </div>
            {#if staticMedia.description}
              <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
              <div
                class='synopsis-body font-size-16 pt-20'
                class:phone-synopsis-clamp={$phoneLayout && !synopsisExpanded}
                class:text-spoiler={hasSpoiler && ['moderate', 'strict', 'hermit'].includes($settings.spoilers)}
                on:click={openDescriptionLink}
              >
                {@html sanitize(staticMedia.description)}
              </div>
              {#if $phoneLayout && (staticMedia.description?.length || 0) > 220}
                <button type='button' class='ui-btn ui-btn-ghost ui-btn-sm phone-synopsis-more' on:click={() => { synopsisExpanded = !synopsisExpanded }}>
                  {synopsisExpanded ? 'Show less' : 'Read more'}
                </button>
              {/if}
            {:else}
              <div class='mt-15'>
                <!-- null is AniList's own "none"; undefined was never read. -->
                <SectionEmpty
                  icon={FileText}
                  title={staticMedia.description !== undefined ? 'No synopsis' : fullLoading ? 'Loading synopsis' : 'The synopsis could not be loaded'}
                  busy={staticMedia.description === undefined && fullLoading}
                  onRetry={staticMedia.description === undefined && !fullLoading ? () => loadFull(staticMedia.id) : null}
                />
              </div>
            {/if}
            {#if !SUPPORTS.isTV}
              {#if episodeList?.length}
                <div class='w-full d-flex d-lg-none flex-row align-items-center pt-20 mt-10 ep-stack-head'>
                  <div class='font-size-18 font-weight-bold pr-15 text-white text-nowrap'>Episodes</div>
                  <hr class='w-full' />
                  <button type='button' class='ui-btn ui-btn-ghost ui-btn-sm ep-reverse-btn ml-10 flex-shrink-0' use:click={() => { episodeOrder = !episodeOrder }}>Reverse</button>
                </div>
              {/if}
              <div class='col-lg-5 col-12 d-lg-none flex-column mt-20 ep-stack'>
                <EpisodeList bind:episodeList={episodeList} mobileList={true} media={staticMedia} {episodeOrder} {userProgress} {watched} {hasSpoiler} episodeCount={getMediaMaxEp(liveMedia)} {play} class='h-600' />
              </div>
            {/if}
            <div class='pair' class:duo use:watchPair>
              <div class='pair-cell' use:watchTrailer>
                <Videos media={staticMedia} paired={duo} compactEmpty={!hasVideos && !hasThemes && !hasFollowing} {hasSpoiler} bind:present={hasVideos} />
              </div>
              <div class='pair-cell pair-side' class:shared={sharedSide} class:focused={sharedSide && !!sideFocus}>
                <div class='side-slot' class:d-none={sharedSide && sideFocus === 'following'} use:watchThemesSlot>
                  <ThemeSongs
                    media={staticMedia}
                    paired={duo}
                    shared={sharedSide}
                    expanded={sharedSide && sideFocus === 'themes'}
                    maxHeightPx={duo ? trailerHeightPx : null}
                    {hasSpoiler}
                    bind:present={hasThemes}
                    on:toggleExpand={() => { sideFocus = sideFocus === 'themes' ? null : 'themes' }}
                  />
                </div>
                {#if Helper.isAniAuth()}
                  <div class='side-slot' class:d-none={sharedSide && sideFocus === 'themes'}>
                    <FollowingActivity
                      media={staticMedia}
                      paired={duo}
                      shared={sharedSide}
                      expanded={sharedSide && sideFocus === 'following'}
                      maxHeightPx={duo ? trailerHeightPx : null}
                      reservedHeightPx={sharedSide && !sideFocus ? themesSlotHeightPx : 0}
                      bind:present={hasFollowing}
                      on:toggleExpand={() => { sideFocus = sideFocus === 'following' ? null : 'following' }}
                    />
                  </div>
                {/if}
              </div>
            </div>
            <CastAndStaff extra={detailsExtra} mediaId={staticMedia.id} onRetry={() => { detailsExtra = anilistClient.detailsExtra({ id: staticMedia.id }) }} />
            <div class='d-lg-block'>
              {#if filteredRelations.length}
                <div class='relations-view-bar d-flex align-items-center mt-15 mb-5'>
                  <div class='ui-seg relations-seg' role='tablist' aria-label='Relations view'>
                    <button
                      type='button'
                      role='tab'
                      class='ui-seg-btn relations-seg-btn'
                      class:active={relationsViewMode === 'cards'}
                      aria-selected={relationsViewMode === 'cards'}
                      on:click={() => { relationsViewMode = 'cards' }}
                    >Cards</button>
                    <button
                      type='button'
                      role='tab'
                      class='ui-seg-btn relations-seg-btn'
                      class:active={relationsViewMode === 'timeline'}
                      aria-selected={relationsViewMode === 'timeline'}
                      on:click={() => { relationsViewMode = 'timeline' }}
                    >Watch Order</button>
                  </div>
                </div>
              {/if}
              {#if relationsViewMode === 'timeline' && filteredRelations.length}
                <div class='franchise-graph-wrap mt-10 mb-20' in:scrimFade|global={{ duration: 150 }}>
                  <div class='w-full d-flex flex-row align-items-center pb-10'>
                    <div class='font-size-18 font-weight-bold pr-15 text-white text-nowrap'>Franchise Watch Order</div>
                    <hr class='w-full' />
                  </div>
                  {#if franchiseGraph.totalCount > 1}
                    <div class='fg-count text-muted text-center'>
                      {franchiseGraph.completedCount} of {franchiseGraph.totalCount} completed
                    </div>
                  {/if}
                  <div class='fg-chain d-flex align-items-stretch'>
                    {#each franchiseGraph.mainChain as node, idx (node.id)}
                      {#if idx > 0}
                        <div class='fg-connector d-flex align-items-center justify-content-center flex-shrink-0' aria-hidden='true'>
                          <ArrowRight size='1.6rem' class='text-muted' />
                        </div>
                      {/if}
                      <button data-focus-tier='none'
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
                          <div class='fg-tags d-flex align-items-center flex-wrap'>
                            <span class='fg-rel-tag'>{node.relationLabel}</span>
                            {#if statusBadgeLabel(node.listStatus)}
                              <span class='fg-status-pill {statusBadgeClass(node.listStatus)}'>{statusBadgeLabel(node.listStatus)}</span>
                            {/if}
                          </div>
                          <div class='fg-title text-white font-weight-bold text-truncate' title={node.title} use:cutText>{node.title}</div>
                          <div class='fg-sub text-muted'>
                            {formatMapShort[node.format] || node.format}{#if node.year} · {node.year}{/if}{#if node.episodes} · {node.episodes} ep{node.episodes === 1 ? '' : 's'}{/if}
                          </div>
                        </div>
                      </button>
                    {/each}
                  </div>
                  {#if franchiseGraph.sideBranches.length}
                    <div class='fg-branch-section'>
                      <div class='fg-branch-title text-muted font-weight-semi-bold'>Side Stories, Movies &amp; Spin-Offs</div>
                      <div class='fg-branches d-flex flex-wrap'>
                        {#each franchiseGraph.sideBranches as node (node.id)}
                          <button data-focus-tier='none'
                            type='button'
                            class='fg-node fg-side-node d-flex align-items-center text-left'
                            on:click={() => modal.open(modal.ANIME_DETAILS, node.media)}
                          >
                            {#if node.cover}
                              <img src={node.cover} alt='' class='fg-poster-sm flex-shrink-0' />
                            {/if}
                            <div class='fg-meta mw-0'>
                              <div class='fg-tags d-flex align-items-center flex-wrap'>
                                <span class='fg-rel-tag'>{node.relationLabel}</span>
                                {#if statusBadgeLabel(node.listStatus)}
                                  <span class='fg-status-pill {statusBadgeClass(node.listStatus)}'>{statusBadgeLabel(node.listStatus)}</span>
                                {/if}
                              </div>
                              <div class='fg-title text-white font-weight-bold text-truncate' title={node.title} use:cutText>{node.title}</div>
                              <div class='fg-sub text-muted'>
                                {formatMapShort[node.format] || node.format}{#if node.year} · {node.year}{/if}{#if node.episodes} · {node.episodes} ep{node.episodes === 1 ? '' : 's'}{/if}
                              </div>
                            </div>
                          </button>
                        {/each}
                      </div>
                    </div>
                  {/if}
                </div>
              {:else}
                <ToggleList
                  list={filteredRelations}
                  promise={searchIDS}
                  let:item
                  let:promise
                  title='Relations'
                  emptyIcon={GitBranch}
                  emptyTitle={staticMedia.relations !== undefined ? 'No related anime' : fullLoading ? 'Loading related anime' : 'Related anime could not be loaded'}
                  emptyBusy={staticMedia.relations === undefined && fullLoading}
                  onRetry={staticMedia.relations === undefined && !fullLoading ? () => loadFull(staticMedia.id) : null}
                >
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
                {@const recList = (res?.data?.Media?.recommendations?.edges || []).filter(({ node }) => node.mediaRecommendation && adultAllowed(node.mediaRecommendation) && !missingIds.includes(node.mediaRecommendation.id)).sort((a, b) => b.node.rating - a.node.rating)}
                <ToggleList
                  list={recList}
                  promise={searchIDS}
                  let:item
                  let:promise
                  title='Recommendations'
                  emptyIcon={Sparkles}
                  emptyTitle={res?.data?.Media ? 'No recommendations yet' : 'Recommendations could not be loaded'}
                  onRetry={res?.data?.Media ? null : () => { recommendations = anilistClient.recommendations({ id: staticMedia.id }) }}
                >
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
              {/await}
            </div>
          </div>
        </div>
        <div class='col-lg-5 col-12 d-none d-lg-flex flex-column pl-lg-20 ep-side' bind:this={rightColumn}>
          {#if episodeList?.length}
            <div class='ep-side-head d-flex align-items-center justify-content-between px-20'>
              <div class='font-size-18 font-weight-bold text-white'>Episodes</div>
              <button class='ui-btn ui-btn-quiet ui-btn-icon ep-order-btn' type='button' aria-label='Reverse episodes' title='Reverse Episodes' use:click={() => { episodeOrder = !episodeOrder }}>
                <svelte:component this={episodeOrder ? ArrowDown01 : ArrowUp10} size='1.8rem' />
              </button>
            </div>
          {/if}
          <EpisodeList bind:episodeLoad={episodeLoad} media={staticMedia} {episodeOrder} {userProgress} {watched} {hasSpoiler} episodeCount={getMediaMaxEp(liveMedia)} {play} />
        </div>
      </div>
      <TrailerModal {staticMedia} {hasSpoiler} />
      {#if $phoneLayout}
        <BottomSheet bind:open={phoneMoreOpen} title={shownTitle || 'Options'} onClose={() => { phoneMoreOpen = false }}>
          <div class='phone-more-actions'>
            {#each moreMenuItems as item, idx (item.type === 'separator' ? `sep-${idx}` : item.label)}
              {#if item.type === 'separator'}
                <div class='phone-more-sep'></div>
              {:else}
                <button
                  type='button'
                  data-focus-tier='row'
                  class='phone-more-row'
                  on:click={() => { phoneMoreOpen = false; item.onSelect?.() }}
                >
                  {#if item.icon}
                    <svelte:component this={item.icon} size='17' strokeWidth='2' class='phone-more-row-icon' />
                  {/if}
                  <span>{item.label}</span>
                </button>
              {/if}
            {/each}
          </div>
        </BottomSheet>
      {/if}
    {/if}
  </div>
</div>

<style>
  :global(:root.tv) .details-close { position: absolute !important; }
  @media (pointer: coarse), (hover: none) and (pointer: none) {
    .details-close { position: absolute !important; }
  }
  :global(:root.tv) .details-main { flex: 0 0 55% !important; max-width: 55% !important; }
  :global(:root.tv) .ep-side { display: flex !important; flex: 0 0 45% !important; max-width: 45% !important; padding-left: 1.5rem !important; }
  :global(:root.tv) .ep-stack-head, :global(:root.tv) .ep-stack { display: none !important; }
  @media (hover: none) and (pointer: none) {
    .details-main { flex: 0 0 55% !important; max-width: 55% !important; }
    .ep-side { display: flex !important; flex: 0 0 45% !important; max-width: 45% !important; padding-left: 1.5rem !important; }
    .ep-stack-head, .ep-stack { display: none !important; }
  }
  .details-close {
    top: 5rem;
    right: 3rem;
    --ui-btn-height: 4rem;
  }
  .ep-side-head {
    margin-bottom: -0.8rem;
  }
  .ep-order-btn {
    --ui-btn-height: 3.4rem;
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
  .modal-content :global(.anime-details) {
    aspect-ratio: 4 / 1;
    min-height: 32rem;
    opacity: .6;
    -webkit-mask-image: linear-gradient(to bottom, #000 0%, #000 26%, rgba(0, 0, 0, .5) 60%, transparent 100%);
    mask-image: linear-gradient(to bottom, #000 0%, #000 26%, rgba(0, 0, 0, .5) 60%, transparent 100%);
  }
  .poster-frame {
    border-radius: var(--media-radius, 0px);
    overflow: hidden;
    box-shadow: 0 0 0 var(--base-border-width, 1px) hsla(var(--white-color-hsl), 0.07), 0 2.4rem 5rem -1.6rem hsla(var(--black-color-hsl), 0.75);
  }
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
  .hero-info {
    display: flex;
    flex-direction: column;
    gap: 2.2rem;
    min-width: 0;
    text-align: center;
  }
  @media (min-width: 577px) {
    .hero-info {
      flex: 1 1 0;
      text-align: left;
    }
  }
  .play {
    gap: 1rem;
    justify-content: center;
  }
  .play .cta {
    --ui-btn-height: 4.4rem;
    --ui-btn-font-size: 1.6rem;
    --ui-btn-gap: 0.65rem;
  }
  .play > :global(.score-dropdown) {
    margin: 0 !important;
  }
  .icon-tray {
    display: inline-flex;
    align-items: center;
    gap: .25rem;
    height: 4.4rem;
    padding: .4rem;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color-light);
  }
  .icon-tray > :global(.score-dropdown) {
    margin: 0 !important;
    display: inline-flex;
  }
  .icon-tray > :global(.ui-btn),
  .icon-tray :global(.more-opts-btn) {
    --ui-btn-height: 3.6rem;
    --ui-btn-min-width: 0;
    margin: 0;
  }
  .icon-tray > :global(.score-dropdown) > :global(.scoring-btn) {
    --ui-btn-height: 3.6rem;
    width: 3.6rem;
    height: 3.6rem;
    min-width: 0;
    margin: 0;
    padding: 0;
  }
  .note-tray-btn.has-note {
    color: var(--note-hue, var(--note-hue-default));
  }

  /* In-place crossfade + height-morph swap between Details metadata and inline Scoring editor (same grid cell, never stacked). */
  .details-panel-swap {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
  }
  .swap-pane {
    grid-area: 1 / 1;
    min-width: 0;
  }
  /* Integrated Note bar directly above the metadata panel when a note exists (outline-less, plain hover fill, calm note-hue icon). */
  .details-note-bar {
    position: relative;
    display: flex;
    align-items: center;
    gap: 1rem;
    margin-bottom: 1.2rem;
    padding: 1rem 1.4rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    color: hsl(var(--white-color-hsl));
    overflow: hidden;
    scale: 1 !important;
    transition: background-color .15s ease;
  }
  @media (hover: hover) {
    :global(:root:not(.tv):not(.gamepad-nav)) .details-note-bar:hover {
      background: var(--dark-color-very-light) !important;
    }
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .details-note-bar:focus-visible {
    background: var(--dark-color-very-light) !important;
  }
  .note-bar-icon {
    color: var(--note-hue, var(--note-hue-default));
  }
  .note-bar-copy {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    gap: .2rem;
  }
  .note-bar-label {
    font-size: 1.4rem;
    font-weight: 700;
    line-height: 1.25;
    color: hsl(var(--white-color-hsl));
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .note-bar-detail {
    font-size: 1.25rem;
    line-height: 1.3;
    color: hsla(var(--white-color-hsl), 0.65);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .note-bar-edit {
    color: hsla(var(--white-color-hsl), 0.45);
  }
  .details-note-bar:hover .note-bar-edit {
    color: hsl(var(--white-color-hsl));
  }

  /* Native Android TV hero actions & note bar: crisp rectangular solid-white focus surfaces (zero circles). */
  :global(:root.tv) .details-note-bar:focus,
  :global(:root.gamepad-nav) .details-note-bar:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .details-note-bar:focus .note-bar-label,
  :global(:root.tv) .details-note-bar:focus .note-bar-edit,
  :global(:root.gamepad-nav) .details-note-bar:focus .note-bar-label,
  :global(:root.gamepad-nav) .details-note-bar:focus .note-bar-edit {
    color: var(--tv-ink-focus) !important;
  }
  :global(:root.tv) .details-note-bar:focus .note-bar-detail,
  :global(:root.gamepad-nav) .details-note-bar:focus .note-bar-detail {
    color: var(--tv-ink-focus-muted) !important;
  }

  .pair-cell {
    min-width: 0;
  }
  .side-slot {
    min-width: 0;
  }
  .pair-side.shared:not(.focused) > .side-slot + .side-slot :global(.compact-head) {
    margin-top: 1.2rem;
  }
  .pair.duo {
    display: grid;
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
    column-gap: 2.8rem;
    align-items: start;
  }
  .hero-footer {
    margin-top: 1.2rem;
    gap: .8rem 1.8rem;
    justify-content: center;
  }
  .hero-footer:empty {
    display: none;
  }
  @media (min-width: 577px) {
    .play, .hero-footer {
      justify-content: flex-start;
    }
  }
  .ext-link-icon {
    width: 2.1rem;
    height: 2.1rem;
    object-fit: contain;
    opacity: .88;
    transition: opacity .15s ease;
  }
  @media (hover: hover) {
    .ext-icon-btn:hover .ext-link-icon {
      opacity: 1;
    }
  }
  .ext-icon-btn:focus-visible .ext-link-icon {
    opacity: 1;
  }
  @media (pointer: coarse) {
    .icon-tray { padding: 0; gap: .6rem; }
    .icon-tray > :global(.ui-btn),
    .icon-tray :global(.more-opts-btn) { --ui-btn-height: 4.4rem; }
    .icon-tray > :global(.score-dropdown) > :global(.scoring-btn) { width: 4.4rem; height: 4.4rem; }
  }

  @media (max-width: 576px) {
    .details-close {
      top: calc(1.2rem + var(--safe-area-top, 0px)) !important;
      right: 1.4rem !important;
      background: hsla(var(--dark-color-hsl), 0.84) !important;
      backdrop-filter: blur(4px);
      -webkit-backdrop-filter: blur(4px);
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
    @supports not (aspect-ratio: 1) {
      .cover {
        height: 15.14rem;
      }
    }
    .poster-frame {
      border-radius: var(--media-radius, 0px);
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
      position: relative;
      z-index: 1;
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
      --ui-btn-height: 4.2rem;
      --ui-btn-font-size: 1.5rem;
    }
    .icon-tray {
      height: 4.2rem;
      padding: 0.3rem;
      gap: 0.3rem;
      flex-shrink: 0;
    }
    .icon-tray > :global(.ui-btn),
    .icon-tray :global(.more-opts-btn) {
      --ui-btn-height: 3.6rem;
    }
    .icon-tray > :global(.score-dropdown) > :global(.scoring-btn) {
      width: 3.6rem;
      height: 3.6rem;
    }
    .hero-footer {
      margin-top: 1rem;
      justify-content: flex-start;
      gap: 0.4rem 1.4rem;
    }
    .ext-link-icon {
      width: 2rem;
      height: 2rem;
    }
  }

  /* Franchise Watch Order: borderless cards with rectangular design tokens (R6). */
  .franchise-graph-wrap {
    container-type: inline-size;
    container-name: fgwrap;
  }
  .fg-count {
    margin-bottom: 1.2rem;
    font-size: 1.2rem;
    font-variant-numeric: tabular-nums;
  }
  .fg-chain {
    flex-wrap: wrap;
    gap: 1.6rem 0.6rem;
    padding: 0.8rem 0 0 0.8rem;
  }
  .fg-connector {
    min-width: 2rem;
    opacity: 0.6;
  }
  .fg-node {
    position: relative;
    width: 24rem;
    max-width: 100%;
    gap: 1rem;
    padding: 0.8rem 1rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
    color: inherit;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.15s ease;
  }
  @media (hover: hover) {
    .fg-node:hover {
      background: var(--dark-color-very-light);
    }
  }
  .fg-node:focus-visible {
    background: var(--dark-color-very-light);
  }
  .fg-node.fg-current {
    background: var(--gray-color-light);
    cursor: default;
  }
  :global(:root.tv) .fg-node:focus,
  :global(:root.gamepad-nav) .fg-node:focus {
    position: relative;
    z-index: 6;
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .fg-node:focus .fg-title,
  :global(:root.tv) .fg-node:focus .fg-order-pill,
  :global(:root.gamepad-nav) .fg-node:focus .fg-title,
  :global(:root.gamepad-nav) .fg-node:focus .fg-order-pill {
    color: var(--tv-ink-focus) !important;
  }
  :global(:root.tv) .fg-node:focus .fg-sub,
  :global(:root.gamepad-nav) .fg-node:focus .fg-sub {
    color: var(--tv-ink-focus-muted) !important;
  }
  .fg-side-node {
    width: 22rem;
  }
  .fg-order-pill {
    position: absolute;
    top: -0.8rem;
    left: -0.8rem;
    z-index: 1;
    width: 2.2rem;
    height: 2.2rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.85);
    font-size: 1.15rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 0 0 0.3rem var(--dark-color);
  }
  .fg-current .fg-order-pill {
    background: var(--surface-hover);
    color: var(--ink-strong);
  }
  .fg-poster {
    width: 4.4rem;
    height: 6.2rem;
    object-fit: cover;
    border-radius: var(--media-radius, 0px);
  }
  .fg-poster-sm {
    width: 3.6rem;
    height: 5rem;
    object-fit: cover;
    border-radius: var(--media-radius, 0px);
  }
  .fg-meta {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    flex: 1;
  }
  .fg-tags {
    gap: 0.5rem;
  }
  .fg-title {
    font-size: 1.35rem;
    line-height: 1.25;
  }
  .fg-sub {
    font-size: 1.15rem;
    font-variant-numeric: tabular-nums;
  }
  .fg-rel-tag {
    font-size: 1.05rem;
    font-weight: 700;
    line-height: 1.3;
    color: hsla(var(--white-color-hsl), 0.62);
  }
  .fg-current .fg-rel-tag {
    padding: 0.1rem 0.6rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--surface-hover);
    color: var(--ink-strong);
  }
  .fg-status-pill {
    padding: 0.1rem 0.6rem;
    border-radius: var(--base-border-radius, 0.4rem);
    font-size: 1.05rem;
    font-weight: 700;
    line-height: 1.3;
    background: hsla(var(--white-color-hsl), 0.16);
    color: hsl(var(--white-color-hsl));
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .fg-status-pill {
      background: color-mix(in srgb, var(--chip, hsl(var(--white-color-hsl))) 20%, transparent);
      color: color-mix(in srgb, var(--chip, hsl(var(--white-color-hsl))) 55%, hsl(var(--white-color-hsl)));
    }
  }
  .fg-status-done { --chip: var(--completed-color); }
  .fg-status-watching { --chip: var(--current-color); }
  .fg-status-plan { --chip: var(--planning-color); }
  .fg-status-other { --chip: hsl(var(--white-color-hsl)); }
  .fg-branch-section {
    margin-top: 2rem;
  }
  .fg-branch-title {
    margin-bottom: 0.8rem;
    font-size: 1.2rem;
  }
  .fg-branches {
    gap: 0.8rem;
  }
  @media (max-width: 768px) {
    .fg-chain {
      flex-direction: column;
      flex-wrap: nowrap;
      gap: 0.8rem;
      padding: 0;
    }
    .fg-connector {
      display: none !important;
    }
    .fg-chain > .fg-node {
      width: auto;
      margin-left: 3.8rem;
    }
    .fg-chain > .fg-node::before {
      content: '';
      position: absolute;
      left: -2.8rem;
      top: -0.8rem;
      bottom: 0;
      width: 0.2rem;
      background: var(--dark-color-very-light);
    }
    .fg-chain > .fg-node:first-of-type::before {
      top: 50%;
    }
    .fg-chain > .fg-node:last-of-type::before {
      bottom: 50%;
    }
    .fg-chain > .fg-node:first-of-type:last-of-type::before {
      display: none;
    }
    .fg-chain .fg-order-pill {
      top: 50%;
      left: -3.8rem;
      margin-top: -1.1rem;
    }
    .fg-side-node {
      width: 100%;
    }
  }
  @container fgwrap (max-width: 64rem) {
    .fg-chain {
      flex-direction: column;
      flex-wrap: nowrap;
      gap: 0.8rem;
      padding: 0;
    }
    .fg-connector {
      display: none !important;
    }
    .fg-chain > .fg-node {
      width: auto;
      margin-left: 3.8rem;
    }
    .fg-chain > .fg-node::before {
      content: '';
      position: absolute;
      left: -2.8rem;
      top: -0.8rem;
      bottom: 0;
      width: 0.2rem;
      background: var(--dark-color-very-light);
    }
    .fg-chain > .fg-node:first-of-type::before {
      top: 50%;
    }
    .fg-chain > .fg-node:last-of-type::before {
      bottom: 50%;
    }
    .fg-chain > .fg-node:first-of-type:last-of-type::before {
      display: none;
    }
    .fg-chain .fg-order-pill {
      top: 50%;
      left: -3.8rem;
      margin-top: -1.1rem;
    }
    .fg-side-node {
      width: 100%;
    }
  }

  /* Override base modal's top: -100% slide with GPU-composited transform + opacity on all platforms. */
  .modal.modal-full {
    top: 0 !important;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    transform: translate3d(0, 2.2rem, 0) scale(0.985);
    transition: transform 0.2s cubic-bezier(0.4, 0, 1, 1), opacity 0.17s ease, visibility 0s linear 0.2s !important;
  }
  .modal.modal-full.show {
    opacity: 1;
    visibility: visible;
    pointer-events: auto;
    transform: none;
    transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease, visibility 0s linear 0s !important;
  }
  :global(:root.tv) .modal.modal-full,
  :global(:root.tv) .modal.modal-full.show {
    transition: none !important;
  }
  :global(:root.tv) .modal.modal-full:focus,
  :global(:root.gamepad-nav) .modal.modal-full:focus {
    outline: none !important;
    box-shadow: none !important;
    background-color: var(--dm-modal-overlay-bg-color) !important;
  }
  /* Android Phone Full-Screen Details Sheet (:root.phone only): native bottom-up sheet slide. */
  :global(:root.phone) .modal.modal-full {
    z-index: 90 !important;
    transform: translate3d(0, 100%, 0);
    opacity: 0.92;
    transition: transform var(--phone-out, 210ms) var(--phone-ease-out, cubic-bezier(0.4, 0, 1, 1)), opacity 160ms ease, visibility 0s linear var(--phone-out, 210ms) !important;
  }
  :global(:root.phone) .modal.modal-full.show {
    transform: none;
    opacity: 1;
    transition: transform 280ms var(--phone-ease, cubic-bezier(0.32, 0.72, 0, 1)), opacity 180ms ease, visibility 0s linear 0s !important;
  }
  .modal.modal-full.instant-hide,
  :global(:root.phone) .modal.modal-full.instant-hide {
    transition: none !important;
    opacity: 0 !important;
    visibility: hidden !important;
  }
  @media (prefers-reduced-motion: reduce) {
    .modal.modal-full,
    .modal.modal-full.show,
    :global(:root.phone) .modal.modal-full,
    :global(:root.phone) .modal.modal-full.show {
      transition: none !important;
      transform: none !important;
    }
  }
  .phone-details-back {
    position: absolute;
    top: calc(max(10px, var(--safe-area-top, 0px)) + 4px);
    left: max(12px, var(--safe-area-left, 0px));
    z-index: 35;
    width: 36px;
    height: 36px;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--dark-color-hsl), 0.84);
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
    color: hsl(var(--white-color-hsl));
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 10px hsla(var(--black-color-hsl), 0.35);
    transition: transform var(--phone-tap, 95ms) ease, background-color 0.14s ease;
  }
  :global(:root.tv) .details-close,
  :global(:root.tv) .phone-details-back {
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
  }
  :global(:root.tv) .details-close:not(:focus),
  :global(:root.tv) .phone-details-back:not(:focus) {
    background: var(--dark-color);
  }
  :global(:root.phone) .modal-content {
    padding-bottom: max(16px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) !important;
  }
  :global(:root.phone) .modal-content :global(.anime-details) {
    height: 210px !important;
    min-height: 210px !important;
    aspect-ratio: auto !important;
    object-fit: cover;
  }
  :global(:root.phone) .row {
    padding-top: calc(92px + var(--safe-area-top, 0px)) !important;
    padding-left: max(14px, var(--safe-area-left, 0px)) !important;
    padding-right: max(14px, var(--safe-area-right, 0px)) !important;
    margin: 0 !important;
  }
  :global(:root.phone) .details-main {
    padding-left: 0 !important;
    padding-right: 0 !important;
  }
  :global(:root.phone) .hero {
    display: grid !important;
    grid-template-columns: 96px minmax(0, 1fr);
    column-gap: 12px;
    row-gap: 10px;
    align-items: end;
    padding-bottom: 12px !important;
    margin-bottom: 8px !important;
  }
  :global(:root.phone) .cover {
    width: 96px !important;
    min-width: 96px !important;
    max-width: 96px !important;
    max-height: 138px !important;
    margin-bottom: 0 !important;
    flex-shrink: 0;
  }
  :global(:root.phone) .poster-frame {
    width: 96px;
    height: 138px;
    border-radius: var(--media-radius, 0px) !important;
    overflow: hidden;
    box-shadow: 0 0 0 1px hsla(var(--white-color-hsl), 0.12) !important;
  }
  :global(:root.phone) .hero-info {
    display: contents;
  }
  :global(:root.phone) .identity {
    grid-column: 2;
    grid-row: 1;
    align-self: end;
    text-align: left;
    min-width: 0;
  }
  :global(:root.phone) .hero-actions {
    position: relative;
    z-index: 3;
    grid-column: 1 / -1;
    grid-row: 2;
    min-width: 0;
  }
  :global(:root.phone) .details-title {
    font-size: 19px !important;
    line-height: 23px !important;
    font-weight: 800 !important;
    -webkit-line-clamp: 3;
  }
  :global(:root.phone) .alt-titles {
    margin-top: 3px !important;
    font-size: 12px !important;
    line-height: 15px !important;
    -webkit-line-clamp: 1;
  }
  :global(:root.phone) .play {
    flex-wrap: nowrap !important;
    justify-content: flex-start !important;
    gap: 8px !important;
  }
  :global(:root.phone) .play .cta {
    flex: 1 1 0;
    width: auto !important;
    min-width: 0 !important;
    --ui-btn-height: 40px;
    --ui-btn-px: 10px;
    --ui-btn-font-size: 13px;
    --ui-btn-gap: 6px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  @media (orientation: landscape) {
    :global(:root.phone) .play .cta {
      flex: 0 1 220px;
      max-width: 220px;
    }
  }
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone) .modal-content :global(.anime-details) {
      height: 164px !important;
      min-height: 164px !important;
    }
    :global(:root.phone) .row {
      padding-top: calc(44px + var(--safe-area-top, 0px)) !important;
      padding-left: max(20px, var(--safe-area-left, 0px)) !important;
      padding-right: max(20px, var(--safe-area-right, 0px)) !important;
    }
    :global(:root.phone) .hero {
      grid-template-columns: 96px minmax(0, 1fr);
      grid-template-rows: auto auto;
      column-gap: 16px;
      row-gap: 8px;
      align-items: end;
      padding-bottom: 10px !important;
    }
    :global(:root.phone) .cover {
      grid-column: 1;
      grid-row: 1 / span 2;
      align-self: end;
    }
    :global(:root.phone) .identity {
      grid-column: 2;
      grid-row: 1;
    }
    :global(:root.phone) .hero-actions {
      grid-column: 2;
      grid-row: 2;
      align-self: start;
    }
    :global(:root.phone) .details-title {
      font-size: 20px !important;
      line-height: 24px !important;
      -webkit-line-clamp: 2;
    }
  }
  :global(:root.phone) .play .cta :global(svg) {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
  }
  :global(:root.phone) .play > :global(.score-dropdown) {
    margin: 0 !important;
    flex-shrink: 0;
  }
  :global(:root.phone) .icon-tray {
    height: 40px !important;
    padding: 2px !important;
    gap: 2px !important;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem) !important;
    background: var(--dark-color-light) !important;
    flex-shrink: 0;
  }
  :global(:root.phone) .icon-tray > :global(.ui-btn),
  :global(:root.phone) .icon-tray :global(.more-opts-btn) {
    --ui-btn-height: 36px;
  }
  :global(:root.phone) .icon-tray > :global(.score-dropdown) > :global(.scoring-btn) {
    width: 36px;
    height: 36px;
    min-height: 36px;
  }
  .ep-reverse-btn {
    --ui-btn-px: 1.2rem;
    --ui-btn-font-size: 1.2rem;
    --ui-btn-font-weight: 600;
  }
  :global(:root.phone) .ep-reverse-btn {
    --ui-btn-height: var(--phone-touch-min, 36px);
  }
  :global(:root.phone) .hero-footer {
    justify-content: flex-start !important;
    margin-top: 8px !important;
  }
  .synopsis-body :global(p) {
    margin: 0;
  }
  .phone-synopsis-clamp {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 4;
    overflow: hidden;
  }
  .phone-synopsis-more {
    margin-top: 4px;
    margin-left: -0.6rem;
    --ui-btn-height: var(--phone-touch-min, 36px);
    --ui-btn-px: 0.6rem;
    --ui-btn-font-size: 1.2rem;
    --ui-btn-font-weight: 600;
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
  .relations-seg {
    padding: 2px;
    gap: 2px;
    background: var(--dark-color-light);
  }
  .relations-seg-btn {
    --ui-seg-height: 2.8rem;
    padding: 0 1.1rem;
    font-size: 1.3rem;
    font-weight: 600;
  }
  :global(:root.phone) .relations-seg-btn {
    --ui-seg-height: 36px;
    min-height: 36px;
    padding: 0 11px;
    font-size: 12.5px;
  }
  :global(:root.tv) .relations-seg-btn { font-size: 1.35rem; }
  .phone-more-actions {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .phone-more-row {
    width: 100%;
    min-height: 40px;
    padding: 8px 10px;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.9);
    font-size: 13.5px;
    font-weight: 500;
    text-align: left;
    display: flex;
    align-items: center;
    gap: 10px;
    transition: background-color 0.12s ease;
  }
  .phone-more-row:active {
    background: hsla(var(--white-color-hsl), 0.08);
  }
  .phone-more-row :global(.phone-more-row-icon) {
    color: hsla(var(--white-color-hsl), 0.65);
    flex-shrink: 0;
  }
  .phone-more-sep {
    height: 1px;
    margin: 5px 4px;
    background: hsla(var(--white-color-hsl), 0.07);
  }
</style>
