<script>
  import { tick } from 'svelte'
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
  import AnimeNoteBadge from '@/components/AnimeNoteBadge.svelte'
  import NestedDropdown from '@/components/overlays/NestedDropdown.svelte'
  import BottomSheet from '@/components/BottomSheet.svelte'
  import { openNoteEditor, liveNoteOf, notesVersion } from '@/modules/animeNotes.js'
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
  import { DESCRIPTION_TAGS, DESCRIPTION_ATTR, webLinksOnly, clickedLink } from '@/modules/descriptionHtml.js'
  import { buildFranchiseWatchOrder } from '@/modules/anime/franchiseGraph.js'
  import { grabMissing } from '@/modules/seasonal/grab/client.js'
  import { reasonLabel } from '@/modules/seasonal/grab/reasons.js'
  import { remoteServerEnabled, sendDownloadToRemote } from '@/modules/remoteServer/client.js'
  import { buildRemoteDownloadPayload } from '@/modules/remoteServer/protocol.js'
  import { toast } from 'svelte-sonner'
  import { Heart, Play, ArrowDown01, ArrowUp10, Download, ArrowRight, ArrowLeft, MoreHorizontal, ExternalLink, StickyNote } from 'lucide-svelte'

  $: view = $modal[modal.ANIME_DETAILS]?.data
  function close () {
    modal.close(modal.ANIME_DETAILS)
  }

  let _modal
  let container = null
  let staticMedia
  let listEditorOpen = false
  let listEditorFor = null
  $: media = view ? fromCache($mediaCache, view?.id === media?.id ? media : (mediaCache.value[view?.id] ?? view)) : null
  $: {
    if (media && (!staticMedia || staticMedia?.id !== media?.id)) staticMedia = media
    else if (!media && staticMedia) staticMedia = null
  }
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
        latestAired: airedMaxForShow,
        media: staticMedia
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
    if (keyCode === 27 && !listEditorOpen) close()
  }
  // Escape closes the show page wherever keyboard focus is: opened by a click, focus stays on the page behind (viewer walk
  // 2026-11-10: document.activeElement was BODY and Escape did nothing). Keys inside the page reach checkClose; a text field keeps
  // its Escape; another modal on top takes it first.
  function windowEscape (event) {
    if (event.key !== 'Escape' || listEditorOpen || document.fullscreenElement || !staticMedia || modal.focused !== modal.ANIME_DETAILS) return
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

  // The show's other name under its title: the romaji one under an English title, the English one under a romaji title. Never the
  // name in Japanese script.
  $: shownTitle = staticMedia ? anilistClient.title(staticMedia) : null
  $: altTitle = (() => {
    if (!shownTitle) return ''
    const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()
    const romaji = staticMedia?.title?.romaji?.trim() || ''
    const english = staticMedia?.title?.english?.trim() || ''
    const otherRomaji = romaji && !sameName(romaji, shownTitle) ? romaji : ''
    if (english && sameName(english, shownTitle)) return otherRomaji
    return english || otherRomaji
  })()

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

  // The trailer stands on the left and the theme songs on the right in a wide column (70rem+);
  // otherwise they stack cleanly one under the other (ported from lycoris-cafe-v2).
  let hasVideos = false
  let hasThemes = false
  let pairWide = false
  $: duo = pairWide && hasVideos && hasThemes
  const watchPair = resizeObserver((node) => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
    const roomy = typeof window.matchMedia !== 'function' || window.matchMedia('(min-width: 901px)').matches
    const wide = roomy && node.clientWidth >= 70 * rem
    if (wide !== pairWide) pairWide = wide
  })

  // Track the trailer player height so ThemeSongs beside it fills the exact same height flush.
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

  // AniList & MAL live in a compact icon-only tray beside the main icon tray while the row fits on one line,
  // automatically folding into the "More options" menu whenever the row would wrap (and always on phone).
  let foldExtLinks = false
  function watchPlayRow (node) {
    let extWidth = null
    const measure = () => {
      if (SUPPORTS.isPhone) {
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
  $: hasExistingNote = Boolean(staticMedia && ($notesVersion, media?.mediaListEntry?.notes, liveNoteOf(staticMedia)))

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

  $: moreMenuItems = buildMoreMenuItems(staticMedia, media, foldExtLinks, hasExistingNote, autoDownloadAsked, autoDownloadOffered, remainingUnwatched, downloadingRemaining, $remoteServerEnabled)
  function buildMoreMenuItems (show, liveMedia, folded, hasNote, asked, offered, remaining, downloading, remoteEnabled) {
    if (!show) return []
    const primary = []
    if (Helper.keepsList() && show.id && !show.unlinked) {
      primary.push({
        label: hasNote ? 'Edit note' : 'Add note',
        icon: StickyNote,
        close: true,
        onSelect: () => openNoteEditor(show)
      })
    }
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
    // External links are lower priority than app actions, placed after a separator at the bottom.
    const external = []
    if (!SUPPORTS.isTV && (folded || SUPPORTS.isPhone)) {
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
                  {#if altTitle}
                    <div class='alt-titles select-all' title={altTitle} data-tip-overflow>{altTitle}</div>
                  {/if}
                </div>
                <div class='hero-actions'>
                  <div class='play d-flex flex-row flex-wrap align-items-center' use:watchPlayRow>
                    <button class='btn btn-lg btn-secondary cta w-250 text-dark font-weight-bold shadow-none border-0 d-flex align-items-center justify-content-center'
                            data-dpad-entry
                            use:click={() => play(media)}
                            disabled={staticMedia.status === 'NOT_YET_RELEASED'}>
                      <Play class='mr-10' fill='currentColor' size='1.6rem' />
                      {playButtonText}
                    </button>
                    {#if Helper.keepsList()}
                      <Scoring class='hero-list-btn' {media} viewAnime={true} labeled={true} bind:open={listEditorOpen} />
                    {/if}
                    <div class='icon-tray'>
                      {#if Helper.isAniAuth()}
                        <button class='btn btn-lg btn-square d-flex align-items-center justify-content-center shadow-none border-0' title={media.isFavourite ? 'Unfavourite' : 'Favourite'} use:click={toggleFavourite} disabled={!Helper.isAniAuth()}>
                          <div class='favourite d-flex align-items-center justify-content-center'>
                            <Heart color={media.isFavourite ? 'var(--tertiary-color)' : 'currentColor'} fill={media.isFavourite ? 'var(--tertiary-color)' : 'transparent'} size='1.7rem' />
                          </div>
                        </button>
                      {/if}
                      {#if moreMenuItems.length}
                        {#if SUPPORTS.isPhone}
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
                    {#if !SUPPORTS.isTV && !SUPPORTS.isPhone && !foldExtLinks && (staticMedia.id || staticMedia.idMal)}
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
                    <AnimeNoteBadge media={staticMedia} interactive />
                    <Following media={staticMedia} on:open={showSocial} />
                  </div>
                </div>
              </div>
            </div>
            {#if listEditorOpen && Helper.keepsList()}
              <Scoring inline {media} bind:open={listEditorOpen} />
            {:else}
              <Details media={staticMedia} alt={recommendations} extra={detailsExtra} {hasSpoiler} />
            {/if}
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
              <div class='pair-cell' use:watchTrailer>
                <Videos media={staticMedia} paired={duo} {hasSpoiler} bind:present={hasVideos} />
              </div>
              <div class='pair-cell'>
                <ThemeSongs media={staticMedia} paired={duo} maxHeightPx={duo ? trailerHeightPx : null} {hasSpoiler} bind:present={hasThemes} />
              </div>
            </div>
            {#if Helper.isAniAuth()}
              <div class='social-anchor' bind:this={socialSection}>
                <FollowingActivity media={staticMedia} paired={false} />
              </div>
            {/if}
            <CastAndStaff extra={detailsExtra} mediaId={staticMedia.id} />
            <div class='d-lg-block'>
              {#if filteredRelations.length}
                <div class='relations-view-bar d-flex align-items-center mt-15 mb-5'>
                  <div class='relations-seg d-inline-flex' role='tablist' aria-label='Relations view'>
                    <button
                      type='button'
                      role='tab'
                      class='relations-seg-btn'
                      class:active={relationsViewMode === 'cards'}
                      aria-selected={relationsViewMode === 'cards'}
                      on:click={() => { relationsViewMode = 'cards' }}
                    >Cards</button>
                    <button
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
                <div class='franchise-graph-wrap mt-10 mb-20'>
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
                          <button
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
      <TrailerModal {staticMedia} {hasSpoiler} />
      {#if SUPPORTS.isPhone}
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
  /* No tray when it would hold nothing. */
  .icon-tray:not(:has(> .btn.d-flex, > .score-dropdown, > :global(.nd-root), > .ext-icon-btn)) {
    display: none;
  }
  .icon-tray > :global(.score-dropdown),
  .icon-tray > :global(.nd-root) {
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
  .icon-tray > :global(.btn:not([disabled]):hover), .icon-tray > :global(.btn:focus-visible),
  .icon-tray > :global(.score-dropdown) > :global(.scoring-btn:not([disabled]):hover), .icon-tray > :global(.score-dropdown) > :global(.scoring-btn:focus-visible),
  .icon-tray :global(.more-opts-btn:hover), .icon-tray :global(.more-opts-btn:focus-visible) {
    background: hsla(var(--white-color-hsl), 0.12) !important;
    color: hsl(var(--white-color-hsl));
  }
  /* Where the page stops when the "+N" following button is pressed: clear of the window's top edge. */
  .social-anchor {
    scroll-margin-top: 6rem;
  }
  /* Trailer & ThemeSongs side by side on wide columns, stacking cleanly on narrow columns/phone. */
  .pair-cell {
    min-width: 0;
  }
  .pair.duo {
    display: grid;
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
    column-gap: 2.8rem;
    align-items: start;
  }
  .hero-footer {
    margin-top: 1.4rem;
    gap: .8rem 1.8rem;
    justify-content: center;
  }
  .hero-footer:not(:has(> *)) {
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
  /* The franchise's watch order: the app's borderless cards. In a wide column the main line runs left to right and wraps, an
     arrow between entries; in a narrow one (a phone) it stands as numbered steps down one rail. The open show is a plain lighter
     fill with a "Current" mark (R6): no coloured edge, and nothing scrolls sideways. */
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
    border-radius: 0.4rem;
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
    border-radius: 50%;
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
    border-radius: 0.4rem;
  }
  .fg-poster-sm {
    width: 3.6rem;
    height: 5rem;
    object-fit: cover;
    border-radius: 0.4rem;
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
    border-radius: 0.4rem;
    background: hsl(var(--white-color-hsl));
    color: var(--dark-color);
  }
  /* The app's list-status chip (the Schedule's Watched chip): a soft fill of the status colour, a light tint as text. */
  .fg-status-pill {
    padding: 0.1rem 0.6rem;
    border-radius: 0.4rem;
    font-size: 1.05rem;
    font-weight: 700;
    line-height: 1.3;
    background: color-mix(in srgb, var(--chip, #ffffff) 20%, transparent);
    color: color-mix(in srgb, var(--chip, #ffffff) 55%, #ffffff);
  }
  .fg-status-done { --chip: var(--completed-color); }
  .fg-status-watching { --chip: var(--current-color); }
  .fg-status-plan { --chip: var(--planning-color); }
  .fg-status-other { --chip: #ffffff; }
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
    /* The rail: one line down the left, each entry's number standing on it. */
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

  /* Android Phone Full-Screen Details Sheet (:root.phone only) */
  :global(:root.phone) .modal-full {
    z-index: 90 !important;
  }
  .phone-details-back {
    position: absolute;
    top: calc(max(10px, var(--safe-area-top, 0px)) + 4px);
    left: 12px;
    z-index: 35;
    width: 34px;
    height: 34px;
    border: 0;
    border-radius: 0.4rem;
    background: hsla(var(--dark-color-hsl), 0.74);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    color: #fff;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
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
    padding-left: 14px !important;
    padding-right: 14px !important;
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
    border-radius: 0.4rem !important;
    overflow: hidden;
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
  /* One row across the page's width: Watch Now takes the room there is, then the list entry (Add or Edit, with its score),
     Favourite and More. */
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
    border-radius: 0.4rem !important;
    font-size: 13px !important;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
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
    height: 36px !important;
    padding: 3px !important;
    gap: 2px !important;
    border: 0;
    border-radius: 0.4rem !important;
    background: var(--dark-color-light) !important;
    flex-shrink: 0;
  }
  :global(:root.phone) .icon-tray > :global(.btn),
  :global(:root.phone) .icon-tray > :global(.score-dropdown) > :global(.scoring-btn),
  :global(:root.phone) .icon-tray :global(.more-opts-btn) {
    width: 30px !important;
    height: 30px !important;
    min-height: 30px !important;
    border-radius: 0.4rem !important;
  }
  :global(:root.phone) .hero-footer {
    justify-content: flex-start !important;
    margin-top: 8px !important;
  }
  .phone-synopsis-clamp {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 4;
    overflow: hidden;
  }
  .phone-synopsis-more {
    margin-top: 4px;
    padding: 4px 0;
    border: 0;
    background: transparent;
    color: hsla(0, 0%, 100%, 0.78);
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
  /* The same switch as Characters | Staff (CastAndStaff .tabs): a borderless track, the picked side a plain lighter fill (R6). */
  .relations-seg {
    padding: 2px;
    gap: 2px;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
  }
  .relations-seg-btn {
    height: 28px;
    min-height: 28px;
    padding: 0 11px;
    border: 0;
    border-radius: 0.4rem;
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
  .relations-seg-btn:hover, .relations-seg-btn:focus-visible {
    color: hsl(var(--white-color-hsl));
  }
  .relations-seg-btn.active {
    color: hsl(var(--white-color-hsl));
    font-weight: 600;
    background: var(--gray-color-light);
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
    border-radius: 0.4rem;
    background: transparent;
    color: hsla(0, 0%, 100%, 0.9);
    font-size: 13.5px;
    font-weight: 500;
    text-align: left;
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .phone-more-row:active {
    background: hsla(0, 0%, 100%, 0.08);
  }
  .phone-more-row :global(.phone-more-row-icon) {
    color: hsla(0, 0%, 100%, 0.65);
    flex-shrink: 0;
  }
  .phone-more-sep {
    height: 1px;
    margin: 5px 4px;
    background: hsla(0, 0%, 100%, 0.07);
  }
</style>
