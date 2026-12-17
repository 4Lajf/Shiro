<script>
  import { tick, onDestroy } from 'svelte'
  import { prefersReducedMotion, scrimFade, panelSwap } from '@/modules/motion.js'
  import { play, getEpisodeMetadataForMedia, getKitsuMappings, getMediaMaxEp, formatMapShort } from '@/modules/anime/anime.js'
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
  import { KEEPS_DOWNLOAD_RECORDS } from '@/modules/bridgeShiru.js'
  import { COMMON } from '@/modules/bridge.js'
  import SmallCard from '@/components/cards/SmallCard.svelte'
  import SmallCardSk from '@/components/skeletons/SmallCardSk.svelte'
  import Helper from '@/modules/providers/helper.js'
  import { resizeObserver } from '@/modules/util.js'
  import { modal } from '@/modules/navigation.js'
  import DOMPurify from 'dompurify'
  import { marked } from 'marked'
  import { DESCRIPTION_TAGS, DESCRIPTION_ATTR, webLinksOnly, clickedLink, collapseEmptyDescriptionLines } from '@/modules/descriptionHtml.js'
  import { buildFranchiseWatchOrder } from '@/modules/anime/franchiseGraph.js'
  import { grabQueue } from '@/modules/seasonal/grab/client.js'
  import { confirmDownloadPlan, needsMissingConfirm } from '@/modules/seasonal/grab/bulkConfirm.js'
  import { gatherDownloadContext, startBulkDownloadJob } from '@/modules/seasonal/grab/bulkQueue.js'
  import { isOnDisk } from '@/modules/seasonal/grab/localDisk.js'
  import { libraryHasEpisode } from '@/modules/library/diskMap.js'
  import { reasonLabel } from '@/modules/seasonal/grab/reasons.js'
  import { remoteServerCanDownload, remoteServerLabel, sendDownloadToRemote } from '@/modules/remoteServer/client.js'
  import { chooseDownloadTarget } from '@/modules/remoteServer/downloadTarget.js'
  import { buildRemoteDownloadPayload } from '@/modules/remoteServer/protocol.js'
  import { toast } from 'svelte-sonner'
  import { Play, ArrowDown01, ArrowUp10, Download, ArrowRight, ArrowLeft, MoreHorizontal, ExternalLink, StickyNote, PencilLine, FileText, GitBranch, Sparkles } from 'lucide-svelte'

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
  $: {
    if (media) {
      if (closeMediaTimer) { clearTimeout(closeMediaTimer); closeMediaTimer = null }
      if (!staticMedia || staticMedia?.id !== media?.id) staticMedia = media
    } else if (staticMedia && !closeMediaTimer) {
      const delay = (prefersReducedMotion() || SUPPORTS.isTV) ? 0 : ($phoneLayout ? 250 : 210)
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
  $: userProgress = ['CURRENT', 'REPEATING', 'PAUSED', 'DROPPED'].includes(media?.mediaListEntry?.status) && media?.mediaListEntry?.progress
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
    const target = await chooseDownloadTarget({
      title: `Download remaining episodes of ${showName}`,
      message: `Save ${remainingUnwatched} remaining episode${remainingUnwatched === 1 ? '' : 's'} on your phone or send them to ${remoteServerLabel.value || 'your PC'}?`
    })
    if (!target || target === 'none') return
    downloadingRemaining = true
    try {
      const startEp = Math.max(1, watchedForShow + 1)
      if (target === 'remote') {
        const endEp = Math.min(airedMaxForShow, startEp + 23)
        let queued = 0
        let failedCount = 0
        for (let ep = startEp; ep <= endEp; ep += 1) {
          const res = await sendDownloadToRemote(buildRemoteDownloadPayload({ media: staticMedia, episode: ep }), { quiet: true })
          if (res?.ok) queued += 1
          else failedCount += 1
        }
        if (queued > 0) {
          toast.success(showName, {
            description: failedCount > 0
              ? `Queued ${queued} episode${queued === 1 ? '' : 's'} on your PC (${failedCount} failed).`
              : `Queued ${queued} remaining episode${queued === 1 ? '' : 's'} on your PC.`
          })
        } else {
          toast.error(showName, { description: 'Could not queue remaining episodes on your PC.' })
        }
        return
      }
      const queuedEps = new Set(
        ($grabQueue || [])
          .filter((r) => Number(r?.anilistId) === Number(staticMedia.id) && ['queued', 'downloading', 'queued_nzb'].includes(r?.status))
          .map((r) => Number(r.episode))
      )
      const duration = Number(staticMedia?.duration) > 0 ? Number(staticMedia.duration) : 24
      const cover = staticMedia?.coverImage?.large || staticMedia?.coverImage?.medium || ''
      const targets = []
      for (let ep = startEp; ep <= airedMaxForShow; ep += 1) {
        const onDisk = isOnDisk(staticMedia.id, ep) || libraryHasEpisode(staticMedia.id, ep)
        targets.push({
          anilistId: staticMedia.id,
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
        anilistId: staticMedia.id,
        episodes: chosenTargets.map((t) => Number(t.nextEpisode)),
        media: staticMedia,
        displayTitle: showName,
        cover,
        sizeOverride
      })
      if (res?.cancelled) {
        toast.message(showName, { description: res.enqueued > 0 ? `Cancelled remaining. Queued ${res.enqueued} episode${res.enqueued === 1 ? '' : 's'}.` : 'Download cancelled.' })
      } else if (res?.picker) {
        toast.message(`${showName} · Episode ${res.picker.episode}`, { description: reasonLabel(res.picker.reason) })
        modal.open(modal.TORRENT_MENU, { media: staticMedia, episode: res.picker.episode })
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
      const fromEp = Number(staticMedia?.nextAiringEpisode?.episode) || 1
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
<div class='modal modal-full z-50' class:show={detailsOpen} on:keydown={checkClose} on:focusin={(e) => { if (e.target !== _modal) { innerFrom = e.target; innerFor = staticMedia?.id } }} tabindex='-1' data-focus-keep-bg role='button' bind:this={_modal}>
  <div class='h-full modal-content bg-dark p-0 overflow-y-auto position-relative overflow-x-hidden' bind:this={container}>
    {#if staticMedia}
      {#if $phoneLayout}
        <button class='phone-details-back' type='button' aria-label='Back' use:click={() => close()}>
          <ArrowLeft size='22' strokeWidth='2.4' />
        </button>
      {:else}
        <button class='close pointer z-30 bg-dark-light right-0 position-fixed mr-navigation-safe-area details-close' type='button' use:click={() => close()}> &times; </button>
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
                  <AudioLabel media={liveMedia} viewAnime={true} />
                </div>
              </div>
              <div class='hero-info pl-sm-20 ml-sm-20'>
                <div class='identity'>
                  <h1 class='font-weight-very-bold text-white select-all mb-0 font-scale-40 details-title' class:long-title={shownTitle?.length > 60} title={shownTitle} data-tip-overflow>{shownTitle}</h1>
                  {#if altTitle}
                    <div class='alt-titles select-all' title={altTitle} data-tip-overflow>{altTitle}</div>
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
                            class='btn btn-lg btn-square note-tray-btn d-flex align-items-center justify-content-center shadow-none border-0'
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
                            <button type='button' class='btn btn-lg btn-square d-flex align-items-center justify-content-center shadow-none border-0 more-opts-btn' aria-label='More options' title='More options' on:click={() => { phoneMoreOpen = true }}>
                              <MoreHorizontal size='1.7rem' />
                            </button>
                          {:else}
                            <NestedDropdown direction='bottom' align='right' compact panelWidth={34} items={moreMenuItems}>
                              <button type='button' class='btn btn-lg btn-square d-flex align-items-center justify-content-center shadow-none border-0 more-opts-btn' aria-label='More options' title='More options'>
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
                          <button type='button' class='btn btn-lg btn-square ext-icon-btn d-flex align-items-center justify-content-center shadow-none border-0 pointer' aria-label='AniList' title='Open on AniList' use:click={() => openExtUrl(`https://anilist.co/anime/${staticMedia.id}`)}>
                            <img class='ext-link-icon rounded' src='./anilist_icon.png' alt=''>
                          </button>
                        {/if}
                        {#if staticMedia.idMal}
                          <button type='button' class='btn btn-lg btn-square ext-icon-btn d-flex align-items-center justify-content-center shadow-none border-0 pointer' aria-label='MyAnimeList' title='Open on MyAnimeList' use:click={() => openExtUrl(`https://myanimelist.net/anime/${staticMedia.idMal}`)}>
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
                        <span class='note-bar-label'>{parsedNote.label}</span>
                        {#if noteDetailLine}
                          <span class='note-bar-detail'>{noteDetailLine}</span>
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
              <hr class='w-full' />
              <div class='font-size-18 font-weight-semi-bold px-20 text-white'>Synopsis</div>
              <hr class='w-full' />
            </div>
            {#if staticMedia.description}
              <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
              <div
                class='synopsis-body font-size-16 pt-20 select-all'
                class:phone-synopsis-clamp={$phoneLayout && !synopsisExpanded}
                class:text-spoiler={hasSpoiler && ['strict', 'hermit'].includes($settings.spoilers)}
                on:click={openDescriptionLink}
              >
                {@html sanitize(staticMedia.description)}
              </div>
              {#if $phoneLayout && (staticMedia.description?.length || 0) > 220}
                <button type='button' class='phone-synopsis-more' on:click={() => { synopsisExpanded = !synopsisExpanded }}>
                  {synopsisExpanded ? 'Show less' : 'Read more'}
                </button>
              {/if}
            {:else}
              <div class='mt-15'>
                <SectionEmpty
                  icon={FileText}
                  title='No synopsis'
                />
              </div>
            {/if}
            {#if !SUPPORTS.isTV}
              {#if episodeList?.length}
                <div class='w-full d-flex d-lg-none flex-row align-items-center pt-20 mt-10 ep-stack-head'>
                  <hr class='w-full' />
                  <div class='position-absolute font-size-18 font-weight-semi-bold px-20 text-white' style='left: 50%; transform: translateX(-50%);'>Episodes</div>
                  <hr class='w-full' />
                  <button type='button' class='ep-reverse-btn ml-auto pl-15 pr-15 font-size-12 text-muted text-nowrap border-0 bg-transparent' use:click={() => { episodeOrder = !episodeOrder }}>Reverse</button>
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
            <CastAndStaff extra={detailsExtra} mediaId={staticMedia.id} />
            <div class='d-lg-block'>
              {#if filteredRelations.length}
                <div class='relations-view-bar d-flex align-items-center mt-15 mb-5'>
                  <div class='relations-seg d-inline-flex' role='tablist' aria-label='Relations view'>
                    <button data-focus-tier='flat'
                      type='button'
                      role='tab'
                      class='relations-seg-btn'
                      class:active={relationsViewMode === 'cards'}
                      aria-selected={relationsViewMode === 'cards'}
                      on:click={() => { relationsViewMode = 'cards' }}
                    >Cards</button>
                    <button data-focus-tier='flat'
                      type='button'
                      role='tab'
                      class='relations-seg-btn'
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
                    <hr class='w-full' />
                    <div class='font-size-18 font-weight-semi-bold px-20 text-white text-nowrap'>Franchise Watch Order</div>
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
                          <div class='fg-title text-white font-weight-bold text-truncate' title={node.title}>{node.title}</div>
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
                              <div class='fg-title text-white font-weight-semi-bold text-truncate' title={node.title}>{node.title}</div>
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
                  emptyTitle='No related anime'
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
                {@const recList = (res?.data?.Media?.recommendations?.edges || []).filter(({ node }) => node.mediaRecommendation && !(settings.value.adult === 'none' && node.mediaRecommendation.isAdult) && !(settings.value.adult !== 'hentai' && node.mediaRecommendation.genres?.includes('Hentai')) && !missingIds.includes(node.mediaRecommendation.id)).sort((a, b) => b.node.rating - a.node.rating)}
                <ToggleList
                  list={recList}
                  promise={searchIDS}
                  let:item
                  let:promise
                  title='Recommendations'
                  emptyIcon={Sparkles}
                  emptyTitle='No recommendations yet'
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
          <button class='close order pointer z-30 bg-dark-light position-absolute' class:d-none={!episodeList?.length} title='Reverse Episodes' use:click={()=> {episodeOrder = !episodeOrder}}>
            <svelte:component this={episodeOrder ? ArrowDown01 : ArrowUp10} size='2rem' />
          </button>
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
  .modal-content :global(.anime-details) {
    aspect-ratio: 4 / 1;
    min-height: 32rem;
    opacity: .6;
    -webkit-mask-image: linear-gradient(to bottom, #000 0%, #000 26%, rgba(0, 0, 0, .5) 60%, transparent 100%);
    mask-image: linear-gradient(to bottom, #000 0%, #000 26%, rgba(0, 0, 0, .5) 60%, transparent 100%);
  }
  .poster-frame {
    border-radius: var(--base-border-radius, .4rem);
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
    height: 4.4rem;
    line-height: 1;
    font-size: 1.6rem;
    border-radius: var(--base-border-radius, .4rem);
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
  .icon-tray > :global(.btn),
  .icon-tray > :global(.score-dropdown) > :global(.scoring-btn),
  .icon-tray :global(.more-opts-btn) {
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
  :global(:root:not(.tv):not(.gamepad-nav)) .icon-tray > :global(.btn:not([disabled]):hover),
  :global(:root:not(.tv):not(.gamepad-nav)) .icon-tray > :global(.btn:focus-visible),
  :global(:root:not(.tv):not(.gamepad-nav)) .icon-tray > :global(.score-dropdown) > :global(.scoring-btn:not([disabled]):hover),
  :global(:root:not(.tv):not(.gamepad-nav)) .icon-tray > :global(.score-dropdown) > :global(.scoring-btn:focus-visible),
  :global(:root:not(.tv):not(.gamepad-nav)) .icon-tray :global(.more-opts-btn:hover),
  :global(:root:not(.tv):not(.gamepad-nav)) .icon-tray :global(.more-opts-btn:focus-visible) {
    background: var(--dark-color-very-light) !important;
    color: hsl(var(--white-color-hsl));
  }
  .note-tray-btn.has-note {
    color: var(--note-hue, var(--note-hue-default)) !important;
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
  :global(:root:not(.tv):not(.gamepad-nav)) .details-note-bar:hover,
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
  :global(:root.tv) .play .cta {
    border-radius: var(--base-border-radius, .4rem) !important;
    transition: transform var(--tv-out, 120ms) var(--tv-ease-out, cubic-bezier(0.4, 0, 1, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .play .cta:focus,
  :global(:root.gamepad-nav) .play .cta:focus {
    transition: transform var(--tv-in, 180ms) var(--tv-ease, cubic-bezier(0.22, 1, 0.36, 1)), background-color 110ms ease, color 110ms ease;
    transform: scale(1.035) !important;
  }
  :global(:root.tv) .icon-tray > :global(.btn),
  :global(:root.tv) .icon-tray > :global(.score-dropdown) > :global(.scoring-btn),
  :global(:root.tv) .icon-tray :global(.more-opts-btn) {
    border-radius: var(--base-border-radius, .4rem) !important;
    transition: transform var(--tv-out, 120ms) var(--tv-ease-out, cubic-bezier(0.4, 0, 1, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .icon-tray > :global(.btn:focus),
  :global(:root.tv) .icon-tray > :global(.score-dropdown) > :global(.scoring-btn:focus),
  :global(:root.tv) .icon-tray :global(.more-opts-btn:focus),
  :global(:root.gamepad-nav) .icon-tray > :global(.btn:focus),
  :global(:root.gamepad-nav) .icon-tray > :global(.score-dropdown) > :global(.scoring-btn:focus),
  :global(:root.gamepad-nav) .icon-tray :global(.more-opts-btn:focus) {
    outline: none !important;
    border-radius: var(--base-border-radius, .4rem) !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    transition: transform var(--tv-in, 180ms) var(--tv-ease, cubic-bezier(0.22, 1, 0.36, 1)), background-color 110ms ease, color 110ms ease;
    transform: scale(var(--tv-scale-btn, 1.05)) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .icon-tray > :global(.btn:focus svg),
  :global(:root.tv) .icon-tray > :global(.score-dropdown) > :global(.scoring-btn:focus svg),
  :global(:root.tv) .icon-tray :global(.more-opts-btn:focus svg),
  :global(:root.gamepad-nav) .icon-tray > :global(.btn:focus svg),
  :global(:root.gamepad-nav) .icon-tray > :global(.score-dropdown) > :global(.scoring-btn:focus svg),
  :global(:root.gamepad-nav) .icon-tray :global(.more-opts-btn:focus svg) {
    color: var(--tv-ink-focus) !important;
  }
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
  .ext-icon-btn:hover .ext-link-icon, .ext-icon-btn:focus-visible .ext-link-icon {
    opacity: 1;
  }
  @media (pointer: coarse) {
    .icon-tray { padding: 0; gap: .6rem; }
    .icon-tray > :global(.btn), .icon-tray > :global(.score-dropdown) > :global(.scoring-btn) { width: 4.4rem !important; height: 4.4rem !important; }
  }

  @media (max-width: 576px) {
    .details-close {
      top: calc(1.2rem + var(--safe-area-top, 0px)) !important;
      right: 1.4rem !important;
      background: hsla(var(--dark-color-hsl), 0.78) !important;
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
    @supports not (aspect-ratio: 1) {
      .cover {
        height: 15.14rem;
      }
    }
    .poster-frame {
      border-radius: var(--base-border-radius, .4rem);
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
  .fg-node:hover, .fg-node:focus-visible {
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
    background: hsl(var(--white-color-hsl));
    color: var(--dark-color);
  }
  .fg-poster {
    width: 4.4rem;
    height: 6.2rem;
    object-fit: cover;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .fg-poster-sm {
    width: 3.6rem;
    height: 5rem;
    object-fit: cover;
    border-radius: var(--base-border-radius, 0.4rem);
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
    background: hsl(var(--white-color-hsl));
    color: var(--dark-color);
  }
  .fg-status-pill {
    padding: 0.1rem 0.6rem;
    border-radius: var(--base-border-radius, 0.4rem);
    font-size: 1.05rem;
    font-weight: 700;
    line-height: 1.3;
    background: hsla(var(--white-color-hsl), 0.16);
    background: color-mix(in srgb, var(--chip, hsl(var(--white-color-hsl))) 20%, transparent);
    color: hsl(var(--white-color-hsl));
    color: color-mix(in srgb, var(--chip, hsl(var(--white-color-hsl))) 55%, hsl(var(--white-color-hsl)));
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
    background: hsla(var(--dark-color-hsl), 0.74);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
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
    border-radius: var(--base-border-radius, 0.4rem) !important;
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
    height: 36px !important;
    min-height: 36px !important;
    padding: 0 10px !important;
    border-radius: var(--base-border-radius, 0.4rem) !important;
    font-size: 13px !important;
    white-space: nowrap;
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
    margin-right: 6px !important;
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
  :global(:root.phone) .icon-tray > :global(.btn),
  :global(:root.phone) .icon-tray > :global(.score-dropdown) > :global(.scoring-btn),
  :global(:root.phone) .icon-tray :global(.more-opts-btn) {
    width: 36px !important;
    height: 36px !important;
    min-height: 36px !important;
    border-radius: var(--base-border-radius, 0.4rem) !important;
  }
  :global(:root.phone) .play .cta {
    height: 40px !important;
    min-height: 40px !important;
  }
  :global(:root.phone) .ep-reverse-btn {
    min-height: 36px;
    display: inline-flex;
    align-items: center;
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
    min-height: 36px;
    padding: 6px 0;
    border: 0;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.78);
    font-size: 13px;
    font-weight: 600;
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
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
  }
  .relations-seg-btn {
    height: 28px;
    min-height: 28px;
    padding: 0 11px;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.65);
    font-size: 12.5px;
    font-weight: 500;
    line-height: 1;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color .15s ease, color .15s ease;
  }
  :global(:root.phone) .relations-seg-btn {
    min-height: 36px;
    height: 36px;
  }
  .relations-seg-btn:hover, .relations-seg-btn:focus-visible {
    color: hsl(var(--white-color-hsl));
  }
  .relations-seg-btn.active {
    color: hsl(var(--white-color-hsl));
    font-weight: 600;
    background: var(--gray-color-light);
  }
  :global(:root.tv) .relations-seg-btn { font-size: 1.35rem; }
  :global(:root.tv) .relations-seg-btn:focus,
  :global(:root.gamepad-nav) .relations-seg-btn:focus {
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: none !important;
  }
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
