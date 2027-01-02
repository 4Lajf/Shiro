<script context='module'>
  import { onMount, onDestroy, tick } from 'svelte'
  import { toast } from 'svelte-sonner'
  import { Search, ChevronUp, ChevronDown, Shuffle, SlidersHorizontal, Download, MoreVertical, RefreshCw, X, ArrowUpDown, CheckSquare, HardDrive } from 'lucide-svelte'
  import Fuse from 'fuse.js'
  import { status } from '@/modules/networking.js'
  import { ensureAniListScoreFormat } from '@/modules/settings.js'
  import { cache, caches, mediaCache } from '@/modules/cache.js'
  import { COMMON } from '@/modules/bridge.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { formatMap } from '@/modules/anime/anime.js'
  import Helper from '@/modules/providers/helper.js'
  import { playAnime } from '@/modals/torrent/TorrentModal.svelte'
  import { modal, sidePanelClose, page, registerBackOverlay } from '@/modules/navigation.js'
  import { overridesPanelOpen, overridesFocusId } from '@/modules/seasonal/overridesPanel.js'
  import { seasonalSettings } from '@/modules/seasonal/index.js'
  import { openWindow } from '@/modules/lib/dpadNavigate.js'
  import { isElementShown } from '@/modules/lib/windowFocus.js'
  import { popover, closedPopover } from '@/modules/lib/popover.js'
  import { portal } from '@/modules/lib/contextMenu.js'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { scrimFade, drawerSlide, smoothSlide, popoverPop } from '@/modules/motion.js'
  import { remoteServerEnabled, remoteServerCanDownload, remoteServerLabel, remoteEpisodesByMedia, tryPlayRemoteEpisode, sendDownloadToRemote } from '@/modules/remoteServer/client.js'
  import { chooseDownloadTarget } from '@/modules/remoteServer/downloadTarget.js'
  import { offlineEpisodes, isOfflineCacheSupported } from '@/modules/remoteServer/offlineCache.js'
  import BottomSheet from '@/components/BottomSheet.svelte'
  import NoteFilterChips from '@/components/NoteFilterChips.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import Spinner from '@/components/Spinner.svelte'
  import LibraryRowSk from '@/components/skeletons/LibraryRowSk.svelte'
  import { buildRemoteDownloadPayload } from '@/modules/remoteServer/protocol.js'
  import Debug from 'debug'
  import { loadedTorrent, stagingTorrents, seedingTorrents, completedTorrents, untrackMany } from '@/modules/torrent.js'
  import { declineGrabs } from '@/modules/seasonal/grab/client.js'
  import { askConfirm } from '@/modules/confirmDialog.js'
  import { episodeZeroVersion, learnEpisodeZero } from '@/modules/anime/nextEpisode.js'
  import { episodeNumber } from '@/modules/anime/joinedFile.js'
  import {
    loadLibraryLists,
    getCachedLibraryLists,
    setCachedLibraryLists,
    STATUSES,
    mediaForLibraryTab,
    libraryTabCounts,
    buildLibraryCard,
    mediaSortTitle,
    filesByMedia,
    torrentInfoForAllMedia,
    libraryDiskMap,
    removeDiskPaths,
    nextDownloadEpisode,
    availableEpisodes,
    removalPlanFor,
    removalAfterDelete,
    deleteQuestion,
    freedBytes,
    scanLibraryOnOpen,
    scanLibraryNow,
    libraryRequest,
    resolveCardActivityMs,
    indexLocalProgressMs,
    cardBehindCount,
    resolveNextPlayEpisode,
    steppedEntry,
    rebalanceLibraryListsByStatus,
    withHeldEntries,
    learnLibraryEpisodeZero,
    collectLibraryFilterOptions,
    filterByLibraryFacets,
    applyLibraryRequest,
    applyFrozenOrder,
    defaultSortAsc,
    defaultTabSort,
    compareLibraryCards
  } from '@/modules/library/index.js'
  import StatusTabs from '@/routes/library/components/StatusTabs.svelte'
  import LibraryShowCard from '@/routes/library/components/LibraryShowCard.svelte'
  import LibraryMobileCard from '@/routes/library/components/LibraryMobileCard.svelte'
  import LibraryDetailsPanel from '@/routes/library/components/LibraryDetailsPanel.svelte'
  import PlacedFiles from '@/routes/library/components/PlacedFiles.svelte'
  import DeleteFilesDialog from '@/routes/library/components/DeleteFilesDialog.svelte'
  import { settings as appSettings } from '@/modules/settings.js'
  import { shownByAdult } from '@/modules/anime/adultContent.js'
  import { temporaryFolder, usesTemporaryFolder, pickDownloadFolder } from '@/modules/downloadFolder.js'
  import { formatBytes, showBytes, libraryBytes, otherDownloadBytes, watchedAndFinished, driveUsage } from '@/modules/library/storage.js'
  import { drawerRequest } from '@/modules/library/drawerRequest.js'
  import { notesVersion, liveNoteOf, parseAnimeNote, collectKnownNoteLabels, compareByNote, matchesNoteFilter } from '@/modules/animeNotes.js'
  import { undoneDates } from '@/modules/providers/listEditor.js'
  import { mergeSavedEntry } from '@/modules/providers/listSyncRules.js'
  import { deletedDescription, notAgainLine, notDeletedLine, unsureLine } from '@/modules/library/deletedWords.js'
  import { localList } from '@/modules/localList/index.js'

  const debug = Debug('ui:library:page')
  const TITLE_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base' })
  const SEARCH_STRIP_RX = /[^a-z0-9\s]/g
  /** Extra rows rendered above and below the visible viewport for smooth fast scrolling. */
  const VIRTUAL_OVERSCAN = 6
  const DEFAULT_ROW_HEIGHT = 64
  /** Incremental chunk size for variable-height mobile cards so large tabs stay instant. */
  const PHONE_PAGE_SIZE = 40

  /** How many of a tab's notes are offered as a filter, the most used first. */
  const NOTE_CHIPS_SHOWN = 6

  /** @typedef {'recent' | 'title' | 'behind' | 'note' | 'progress' | 'episodes' | 'watched' | 'size' | 'score'} SortKey */

  /** @type {Array<{ key: SortKey, label: string, align: 'start' | 'center' | 'end' }>} */
  const SORT_COLUMNS = [
    { key: 'title', label: 'Title', align: 'start' },
    { key: 'progress', label: 'Progress', align: 'start' },
    { key: 'episodes', label: 'Episodes', align: 'center' },
    // Space on disk (owner 2026-11-10: "proper tools to manage space"): a shared download counts for each show it holds.
    { key: 'size', label: 'Size', align: 'end' },
    { key: 'score', label: 'Score', align: 'end' }
  ]
  // A TV streams and keeps nothing (owner rule R528): no Size column there (review of 4 Dec).
  const VISIBLE_COLUMNS = SUPPORTS.isTV ? SORT_COLUMNS.filter((column) => column.key !== 'size') : SORT_COLUMNS

  /** @type {Array<{ value: SortKey, label: string }>} */
  const BASE_SORT_CHOICES = [
    { value: 'recent', label: 'Latest update' },
    { value: 'behind', label: 'Most behind' },
    { value: 'title', label: 'Title' },
    { value: 'watched', label: 'Episodes watched' },
    { value: 'progress', label: 'Progress' },
    { value: 'episodes', label: 'Total episodes' },
    ...(!SUPPORTS.isTV ? [{ value: 'size', label: 'Size' }] : []),
    { value: 'score', label: 'Score' }
  ]

  const AVAILABILITY_CHOICES = [
    { id: 'all', label: 'All' },
    { id: 'downloaded', label: 'Downloaded' },
    { id: 'not_downloaded', label: 'Not downloaded' }
  ]

  function sortDirectionLabel (key, asc) {
    if (key === 'title' || key === 'note') return asc ? 'A to Z' : 'Z to A'
    if (key === 'recent') return asc ? 'Oldest first' : 'Newest first'
    if (key === 'behind') return asc ? 'Fewest left first' : 'Most left first'
    return asc ? 'Low to high' : 'High to low'
  }

  /** Preserves active tab, Continue Watching scope, filters, sort, selection, and scroll across direct Player round-trips. @type {Record<string, any> | null} */
  let savedReturnView = null
  /** @type {(() => void) | null} */
  let unsubReturnViewGuard = null
  function armReturnView (snapshot) {
    savedReturnView = snapshot
    unsubReturnViewGuard?.()
    unsubReturnViewGuard = null
    if (!snapshot) return
    // Discard the return snapshot if the user navigates from Player to any page other than Library.
    unsubReturnViewGuard = page.subscribe((p) => {
      if (p !== page.PLAYER && p !== page.TORRENT_MANAGER) {
        savedReturnView = null
        unsubReturnViewGuard?.()
        unsubReturnViewGuard = null
      }
    })
  }
</script>
<script>
  import { cutText } from '@/modules/lib/cutText.js'
  /** Remembers the entry before an inline `+` auto-completed a show so an immediate `-` restores its status and dates within this instance. @type {Map<number | string, any>} */
  const preCompletedByMedia = new Map()
  /**
   * Where the lists come from: unset in the app (the signed-in account's lists). The UI Kit's Library scene gives made-up ones
   * (showcase/libraryLists.js), so the kit shows this page itself (R339).
   * @type {{ hasList: () => boolean, loadLists: () => Promise<Record<string, any[]>> } | null}
   */
  export let listSource = null
  const hasList = () => (listSource ? listSource.hasList() : Helper.hasList())
  const canAccessLibrary = () => (listSource ? listSource.hasList() : Helper.keepsList())
  function currentAccountKey () {
    if (!Helper.isAuthorized()) return 'local'
    const user = Helper.getUser?.()
    return `${Helper.isAniAuth() ? 'al' : 'mal'}:${user?.id ?? user?.name ?? ''}`
  }

  const mountAccountKey = currentAccountKey()

  // Hydrate immediately from the in-memory list cache on re-entry when it holds shows so Library opens with zero loading flash.
  const rawInitialCached = !listSource && canAccessLibrary() ? getCachedLibraryLists(mountAccountKey) : null
  const initialCached = rawInitialCached && Object.values(rawInitialCached).some((arr) => arr?.length > 0) ? rawInitialCached : null
  let lists = initialCached || {}
  let loadingLists = !initialCached
  let listsError = null
  // Restore view state (including Continue Watching scope, open show, and scroll) when returning from the Player for the same account if no fresh handoff arrived.
  const restoredView = !listSource && !libraryRequest.value && savedReturnView?.accountKey === mountAccountKey ? savedReturnView : null
  if (!listSource) armReturnView(null)

  let activeStatus = restoredView?.activeStatus || 'CURRENT'
  let activeInitialized = !!restoredView
  let searchText = restoredView?.searchText || ''
  /** The note filter: 'all', 'has_note', 'no_note' or 'label:<note>' (animeNotes.js `matchesNoteFilter`). */
  let noteFilter = restoredView?.noteFilter || 'all'
  /** @type {'all' | 'downloaded' | 'not_downloaded'} */
  let availability = restoredView?.availability || 'all'
  let behindOnly = !!restoredView?.behindOnly
  let finishedOnly = !!restoredView?.finishedOnly
  let formatFilter = restoredView?.formatFilter || ''
  let genreFilter = restoredView?.genreFilter || ''
  let yearFilter = restoredView?.yearFilter || ''
  let offlineOnly = !!restoredView?.offlineOnly
  /** @type {'all' | 'this_device' | 'remote'} */
  let deviceFilter = restoredView?.deviceFilter || 'all'
  let filtersBarOpen = false
  let filterSheetOpen = false
  let moreSheetOpen = false
  let refreshing = false
  const initialSort = defaultTabSort(activeStatus, listSource ? 'recent' : seasonalSettings.value?.catchUpSort)
  /** @type {SortKey} */
  let sortKey = restoredView?.sortKey || initialSort.key
  let sortAsc = typeof restoredView?.sortAsc === 'boolean' ? restoredView.sortAsc : initialSort.asc
  /** True once the user explicitly chooses a sort in this session so desktop/TV Size sort survives tab switches. */
  let sortCustomized = !!restoredView?.sortCustomized
  /** @type {HTMLInputElement | null} */
  let searchInputEl = null
  /** Optimistic watched override scoped to a specific show when opening details immediately after tapping +/-. @type {{ mediaId: number | string, watched: number } | null} */
  let selectedOptimistic = null
  /** True when an inline +/- auto-completed or un-completed a show while order is frozen; re-buckets on thaw. */
  let pendingRebucket = false
  /** True when a local-list change fired while order is frozen; refreshes once order thaws so `-` undo stays reachable. */
  let pendingLocalRefresh = false
  /** Freeze card order & membership after inline +/- bumps until the user changes tab/search/filter/sort, refreshes, or leaves the page. @type {Array<number | string> | null} */
  let frozenOrderIds = null
  function thawOrder ({ deferRebucket = false } = {}) {
    frozenOrderIds = null
    if (pendingRebucket) {
      if (deferRebucket) {
        // Defer lists reassignment out of Svelte's reactive $$.update() pass so upstream derived blocks (buckets/cards/tabCards) flush cleanly.
        tick().then(() => { if (!destroyed && pendingRebucket) thawOrder() })
      } else {
        pendingRebucket = false
        const rebalanced = rebalanceLibraryListsByStatus(lists)
        lists = rebalanced
        if (!listSource && !destroyed && !hasLeftPage && currentAccountKey() === mountAccountKey) setCachedLibraryLists(rebalanced, mountAccountKey)
      }
    }
    if (pendingLocalRefresh && !destroyed) {
      pendingLocalRefresh = false
      refreshLists(true, { quiet: true })
    }
  }
  function pinOrder (ids) {
    if (!frozenOrderIds) frozenOrderIds = ids
  }
  /** Incremental chunk count for variable-height mobile cards. */
  let phoneRenderLimit = Math.max(PHONE_PAGE_SIZE, Number(restoredView?.phoneRenderLimit) || PHONE_PAGE_SIZE)
  /** @type {HTMLElement | null} */
  let filterBtnEl = null
  /** @type {HTMLElement | null} */
  let filterPopoverEl = null
  function closeDesktopFilters ({ outside = false } = {}) {
    if (!filtersBarOpen) return
    filtersBarOpen = false
    if (!outside) {
      const gamepadMode = typeof document !== 'undefined' && document.documentElement?.classList?.contains('gamepad-nav')
      if (SUPPORTS.isTV || gamepadMode) tick().then(() => filterBtnEl?.focus?.({ preventScroll: true }))
    }
  }
  function toggleDesktopFilters () {
    filtersBarOpen = !filtersBarOpen
    if (filtersBarOpen) {
      const gamepadMode = typeof document !== 'undefined' && document.documentElement?.classList?.contains('gamepad-nav')
      if (SUPPORTS.isTV || gamepadMode) {
        tick().then(() => {
          const first = filterPopoverEl?.querySelector('button:not([disabled]), input:not([disabled])')
          if (first instanceof HTMLElement) first.focus({ preventScroll: true })
        })
      }
    }
  }
  function toggleDownloadedQuick () {
    thawOrder()
    if (availability === 'all') chooseAvailability('downloaded')
    else chooseAvailability('all')
  }
  /** @type {HTMLElement | null} */
  let tryAgainBtnEl = null
  /** @type {HTMLElement | null} */
  let onboardingPrimaryEl = null
  /** @type {number | null} */
  let selectedMediaId = restoredView?.selectedMediaId ?? null
  let pendingRestoreScrollTop = Number(restoredView?.scrollTop) || 0
  let scoreFormat = Helper.getUser()?.mediaListOptions?.scoreFormat
  // Page identity captured at mount so a fading-out instance never steals a navigation handoff or overlay.
  const ownPage = $page
  let hasLeftPage = false
  let permanentlyLeft = false
  let destroyed = false
  function handlePageLeave (nextPage) {
    if (nextPage !== page.PLAYER) permanentlyLeft = true
    if (hasLeftPage) return
    hasLeftPage = true
    filterSheetOpen = false
    moreSheetOpen = false
    filtersBarOpen = false
    // Snapshot the current view (including Continue Watching scope, scroll, and open show) only when leaving directly to the Player.
    armReturnView(!listSource && nextPage === page.PLAYER
      ? {
          accountKey: currentAccountKey(),
          activeStatus,
          behindOnly,
          finishedOnly,
          sortKey,
          sortAsc,
          sortCustomized,
          availability,
          offlineOnly,
          deviceFilter,
          formatFilter,
          genreFilter,
          yearFilter,
          noteFilter,
          searchText,
          selectedMediaId,
          phoneRenderLimit,
          scrollTop: scrollEl?.scrollTop || scrollTop || 0
        }
      : null)
  }
  $: if ($page !== ownPage) handlePageLeave($page)
  $: if ($page === ownPage && hasLeftPage && !permanentlyLeft) {
    // If the user bounced back from Player within the 220 ms fade-out and Svelte reused this instance, re-arm it live.
    hasLeftPage = false
    armReturnView(null)
  }

  function consumeLibraryRequest (req) {
    const nextState = applyLibraryRequest(
      req,
      { activeStatus, savedCatchUpSort: listSource ? 'recent' : seasonalSettings.value?.catchUpSort },
      { statuses: STATUSES, isTV: SUPPORTS.isTV }
    )
    activeStatus = nextState.activeStatus
    activeInitialized = true
    selectedMediaId = null
    selectedOptimistic = null
    pendingRestoreScrollTop = 0
    thawOrder()
    phoneRenderLimit = PHONE_PAGE_SIZE
    if (selectMode) endSelect()
    sortKey = nextState.sortKey
    sortAsc = nextState.sortAsc
    sortCustomized = nextState.sortCustomized
    availability = nextState.availability
    behindOnly = nextState.behindOnly
    finishedOnly = nextState.finishedOnly
    formatFilter = nextState.formatFilter
    genreFilter = nextState.genreFilter
    yearFilter = nextState.yearFilter
    noteFilter = nextState.noteFilter
    offlineOnly = nextState.offlineOnly
    deviceFilter = nextState.deviceFilter || 'all'
    searchText = nextState.searchText
    libraryRequest.value = null
  }

  $: if ($libraryRequest && !listSource && !hasLeftPage && $page === ownPage) {
    consumeLibraryRequest($libraryRequest)
  }

  // At 0.64vw (156rem wide), Android TVs (960px CSS width on 1080p @ 320dpi) have full desktop width
  // and use the PC split Library + Details side-panel layout. Phones always use the drawer, even in wide landscape.
  function isNarrowNow () {
    return $phoneLayout || (typeof window !== 'undefined' && window.innerWidth < 960)
  }
  let narrow = isNarrowNow()
  function updateNarrow () {
    narrow = isNarrowNow()
  }

  // A show's list entry changed elsewhere (its own page, the menu, playback) is taken into the rows here. The ones this page saves
  // itself are put in by `handleEpisodeChange`, which keeps the row in its place.
  const seenEntries = new Map()
  /** How many saves of this page are running, by show. @type {Map<number | string, number>} */
  const savingEntries = new Map()
  function takeHeldEntries () {
    if (listSource || destroyed) return
    const current = withHeldEntries(lists, mediaCache.value, seenEntries, (id) => savingEntries.has(id))
    if (current === lists) return
    const moved = rebalanceLibraryListsByStatus(current)
    // While the order is held under the viewer's finger, a show that changed its status moves once it is let go.
    if (frozenOrderIds) pendingRebucket = true
    lists = frozenOrderIds ? current : moved
    if (!hasLeftPage && currentAccountKey() === mountAccountKey) setCachedLibraryLists(moved, mountAccountKey)
  }

  let refreshSeq = 0
  async function refreshLists (force = false, { quiet = false } = {}) {
    if (!canAccessLibrary()) {
      loadingLists = false
      return
    }
    const seq = ++refreshSeq
    const hadLists = Object.keys(lists).length > 0
    if (!hadLists || (!quiet && force)) loadingLists = true
    listsError = null
    try {
      if (listSource) lists = await listSource.loadLists()
      else {
        // Fetch scoreFormat and lists in parallel instead of blocking lists on a viewer request.
        const [, loaded] = await Promise.all([
          ensureAniListScoreFormat(),
          loadLibraryLists({ force })
        ])
        if (destroyed || seq !== refreshSeq) return
        scoreFormat = Helper.getUser()?.mediaListOptions?.scoreFormat
        preCompletedByMedia.clear()
        lists = loaded
        takeHeldEntries()
      }
    } catch (err) {
      if (destroyed || seq !== refreshSeq) return
      if (quiet && hadLists) {
        toast.error('Could not refresh your library', { description: 'Check your connection and try again.', duration: 5000 })
      } else if (!hadLists || force) {
        listsError = err
        lists = {}
      }
    } finally {
      if (seq === refreshSeq) {
        loadingLists = false
        if (SUPPORTS.isTV && (listsError || (force && !quiet))) {
          tick().then(() => {
            if (destroyed) return
            if (listsError && tryAgainBtnEl?.isConnected) tryAgainBtnEl.focus()
            else if (force && !quiet && filterBtnEl?.isConnected) filterBtnEl.focus()
            else if (force && !quiet && onboardingPrimaryEl?.isConnected) onboardingPrimaryEl.focus()
          })
        }
      }
    }
  }

  onMount(() => {
    updateNarrow()
    window.addEventListener('resize', updateNarrow)
    refreshLists()
    // Background disk scan — cooldown in scanLibraryOnOpen avoids thrashing large libraries.
    scanLibraryOnOpen()
    let localRefreshTimer = null
    const unsubLocal = !listSource && !Helper.isAuthorized()
      ? localList.onChange?.(() => {
          if (localRefreshTimer) clearTimeout(localRefreshTimer)
          localRefreshTimer = setTimeout(() => {
            localRefreshTimer = null
            if (frozenOrderIds) {
              pendingLocalRefresh = true
              return
            }
            refreshLists(true, { quiet: true })
          }, 80)
        })
      : null
    const unsubHeld = mediaCache.subscribe(takeHeldEntries)
    // A show with an episode 0 is gone on with one number lower: the rows are made again once that is known, several at once.
    let zeroTimer = null
    let isFirst = true
    const unsubZero = episodeZeroVersion.subscribe(() => {
      if (isFirst) { isFirst = false; return }
      clearTimeout(zeroTimer)
      zeroTimer = setTimeout(() => { lists = { ...lists } }, 100)
    })
    return () => {
      unsubHeld()
      unsubZero()
      clearTimeout(zeroTimer)
      clearTimeout(shownTimer)
      window.removeEventListener('resize', updateNarrow)
      if (localRefreshTimer) clearTimeout(localRefreshTimer)
      unsubLocal?.()
    }
  })

  $: shownLists = Object.fromEntries(Object.entries(lists).map(([status, medias]) => [status, shownByAdult(medias, $appSettings.adult)]))
  $: buckets = libraryTabCounts(shownLists)

  // Default to CURRENT, falling back to the first non-empty status once the lists have loaded.
  function ensureInitialTab () {
    activeInitialized = true
    if (!buckets[activeStatus]) {
      const fallback = STATUSES.find(statusKey => buckets[statusKey])
      if (fallback) {
        activeStatus = fallback
        if (!sortCustomized) {
          const nextSort = defaultTabSort(fallback, listSource ? 'recent' : seasonalSettings.value?.catchUpSort)
          sortKey = nextSort.key
          sortAsc = nextSort.asc
        }
      }
    }
  }
  $: if (!activeInitialized && !loadingLists && !listsError) {
    ensureInitialTab()
  }

  function selectStatus (statusKey) {
    activeStatus = statusKey
    selectedMediaId = null
    selectedOptimistic = null
    thawOrder()
    phoneRenderLimit = PHONE_PAGE_SIZE
    // Reset tab-scoped facet filters so switching tabs never lands on a surprise empty view.
    behindOnly = false
    finishedOnly = false
    formatFilter = ''
    genreFilter = ''
    yearFilter = ''
    noteFilter = 'all'
    if ($phoneLayout) {
      availability = 'all'
      offlineOnly = false
      deviceFilter = 'all'
      if (selectMode) {
        checked = new Set()
        lastChecked = null
      }
    }
    // Preserve an explicit custom sort (e.g. Size on desktop space-management tools); otherwise adopt the tab default.
    if (!sortCustomized) {
      const nextSort = defaultTabSort(statusKey, listSource ? 'recent' : seasonalSettings.value?.catchUpSort)
      sortKey = nextSort.key
      sortAsc = nextSort.asc
    }
  }

  async function handleRefresh () {
    if (refreshing || loadingLists) return
    refreshing = true
    thawOrder()
    try {
      await Promise.all([
        refreshLists(true, { quiet: Object.keys(lists).length > 0 }),
        !listSource ? scanLibraryNow().catch(() => {}) : Promise.resolve()
      ])
      await refreshDrives()
    } finally {
      refreshing = false
    }
  }

  function restoreFilterFocusIfTV () {
    if (!SUPPORTS.isTV) return
    tick().then(() => { filterBtnEl?.focus?.() })
  }

  function clearFacetFilters () {
    availability = 'all'
    behindOnly = false
    finishedOnly = false
    formatFilter = ''
    genreFilter = ''
    yearFilter = ''
    noteFilter = 'all'
    offlineOnly = false
    deviceFilter = 'all'
    thawOrder()
  }

  function clearAllFilters () {
    searchText = ''
    clearFacetFilters()
    restoreFilterFocusIfTV()
  }

  function clearSheetFilters () {
    clearFacetFilters()
    resetSortToTabDefault()
  }

  function resetSortToTabDefault () {
    const def = defaultTabSort(activeStatus, listSource ? 'recent' : seasonalSettings.value?.catchUpSort)
    sortKey = def.key
    sortAsc = def.asc
    sortCustomized = false
    thawOrder()
    restoreFilterFocusIfTV()
  }

  function buildCardIndex (mediaList) {
    // Build every show's card and sort/search metadata ONCE for all tabs instead of re-reading
    // disk files and torrent history on every tab switch.
    const files = filesByMedia()
    const torrents = torrentInfoForAllMedia()
    let localProgressMs = null
    try {
      localProgressMs = indexLocalProgressMs(cache.getEntry(caches.HISTORY, 'animeEpisodeProgress') || [])
    } catch {}
    /** @type {Map<number | string, any>} */
    const byId = new Map()
    /** @type {Map<number | string, { sortTitle: string, bytes: number, score: number, activityMs: number, behind: number, searchLower: string, titles: string[], note: string, noteLabel: string, noteDetails: string, noteKey: string, noteLower: string }>} */
    const metaById = new Map()
    for (const media of mediaList || []) {
      const info = torrents.get(media.id)
      const card = buildLibraryCard({ media, diskFiles: files.get(media.id) || [], torrentEpisodes: info?.episodes || [], torrentHashes: info?.hashes || [], torrentBytes: info?.bytes || 0 })
      byId.set(media.id, card)
      const t = media?.title
      const titles = [t?.userPreferred, t?.english, t?.romaji, t?.native].filter(Boolean)
      const note = parseAnimeNote(liveNoteOf(media))
      metaById.set(media.id, {
        sortTitle: mediaSortTitle(media),
        bytes: showBytes(card),
        score: Number(media?.mediaListEntry?.score) || 0,
        activityMs: resolveCardActivityMs(media, localProgressMs),
        behind: cardBehindCount(card),
        searchLower: titles.map((s) => s.toLowerCase()).join('\n'),
        titles,
        note: note.raw,
        noteLabel: note.label,
        noteDetails: note.details,
        noteKey: note.key,
        noteLower: note.raw.toLowerCase()
      })
    }
    return { byId, metaById }
  }

  // Every show on every tab, built once for totals, "Select watched and finished", and O(N) tab slicing.
  $: allMedia = [...new Map(STATUSES.flatMap((st) => mediaForLibraryTab(st, shownLists)).map((m) => [m.id, m])).values()]
  $: activeMedia = mediaForLibraryTab(activeStatus, shownLists)
  // Which torrents the client has, not their progress: the torrent lists are rewritten every second with fresh speeds, and
  // rebuilding every row on each one froze the page for 1.7 s (owner 2026-11-09: "Switching views in library takes a long time").
  $: torrentSet = [$loadedTorrent?.infoHash || '', ...[$stagingTorrents, $seedingTorrents, $completedTorrents].map((list) => (list || []).map((t) => t?.infoHash).join(','))].join('|')
  $: cardIndex = buildCardIndex(allMedia, $libraryDiskMap, torrentSet, $notesVersion)
  $: cardById = cardIndex.byId
  $: cardMeta = cardIndex.metaById
  $: allCards = [...cardById.values()]
  // Tab switches are a plain Map lookup — zero disk/torrent re-aggregation.
  $: cards = activeMedia.map((m) => cardById.get(m.id)).filter(Boolean)

  // Lazily-built single Fuse index per tab array: avoids constructing hundreds of Fuse instances per keystroke.
  /** @type {WeakMap<any[], Fuse<any>>} */
  const fuseByCards = new WeakMap()
  function filterCards (list, search, metaMap) {
    const q = String(search || '').trim().toLowerCase()
    if (!q) return list
    const stripped = q.replace(SEARCH_STRIP_RX, '')
    /** @type {any[]} */
    const direct = []
    /** @type {Set<number | string>} */
    const matchedIds = new Set()
    for (const card of list) {
      const m = metaMap.get(card.media.id)
      const hay = m?.searchLower || ''
      if (hay.includes(q) || (stripped && hay.replace(SEARCH_STRIP_RX, '').includes(stripped))) {
        direct.push(card)
        matchedIds.add(card.media.id)
      }
    }
    // After the titles: the words of a show's note, as typed (no typo tolerance: a note is the viewer's own wording).
    for (const card of list) {
      if (matchedIds.has(card.media.id)) continue
      if ((metaMap.get(card.media.id)?.noteLower || '').includes(q)) {
        direct.push(card)
        matchedIds.add(card.media.id)
      }
    }
    // Fall back to a single cached Fuse index for typo-tolerant queries (only when query >= 2 chars).
    if (q.length >= 2) {
      let fuse = fuseByCards.get(list)
      if (!fuse) {
        const docs = list.map((card) => ({ card, titles: metaMap.get(card.media.id)?.titles || [] }))
        fuse = new Fuse(docs, { keys: ['titles'], threshold: 0.4, ignoreLocation: true, isCaseSensitive: false })
        fuseByCards.set(list, fuse)
      }
      for (const hit of fuse.search(q)) {
        const id = hit.item.card.media.id
        if (!matchedIds.has(id)) {
          matchedIds.add(id)
          direct.push(hit.item.card)
        }
      }
    }
    return direct
  }

  // Table column-header clicks sort the current view without silently rewriting Home's Continue Watching preference.
  function setSort (key) {
    thawOrder()
    if (sortKey === key) sortAsc = !sortAsc
    else {
      sortKey = key
      sortAsc = defaultSortAsc(key)
    }
    const tabDef = defaultTabSort(activeStatus, listSource ? 'recent' : seasonalSettings.value?.catchUpSort)
    sortCustomized = sortKey !== tabDef.key || sortAsc !== tabDef.asc
  }
  // Choosing a sort from the inline dropdown or phone Sort & Filter sheet updates the Library view only.
  function selectSortKey (key) {
    thawOrder()
    if (sortKey === key) return
    sortKey = key
    sortAsc = defaultSortAsc(key)
    const tabDef = defaultTabSort(activeStatus, listSource ? 'recent' : seasonalSettings.value?.catchUpSort)
    sortCustomized = key !== tabDef.key || sortAsc !== tabDef.asc
  }
  function toggleSortDir () {
    thawOrder()
    sortAsc = !sortAsc
    const tabDef = defaultTabSort(activeStatus, listSource ? 'recent' : seasonalSettings.value?.catchUpSort)
    sortCustomized = sortKey !== tabDef.key || sortAsc !== tabDef.asc
  }
  // A TV has no Size column, so it is never sorted by it: back to the tab's default order (review of 4 Dec).
  function clearDisallowedTvSort () {
    const def = defaultTabSort(activeStatus, listSource ? 'recent' : seasonalSettings.value?.catchUpSort)
    sortKey = def.key
    sortAsc = def.asc
    sortCustomized = false
  }
  $: if (SUPPORTS.isTV && sortKey === 'size') {
    clearDisallowedTvSort()
  }

  // ---- Virtual scrolling + single shared ResizeObserver for viewport & EpisodeBar strip width ----
  /** @type {HTMLElement | null} */
  let scrollEl = null
  let viewportHeight = 800
  let rowHeight = DEFAULT_ROW_HEIGHT
  let barWidth = 0
  let scrollTop = 0

  function measureMetrics (container) {
    if (!container) return
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
    const nextVh = container.clientHeight || 800
    if (nextVh !== viewportHeight) viewportHeight = nextVh
    const sampleRow = container.querySelector('.library-row')
    const nextRh = sampleRow?.offsetHeight || Math.round(6.4 * rem)
    if (nextRh > 0 && nextRh !== rowHeight) rowHeight = nextRh
    const progHead = container.querySelector('.head-cell.col-progress')
    if (progHead) {
      // Subtract .col horizontal padding (2rem), two .ep-btn and two .episode-bar gaps (2 * 0.6rem). The buttons are measured: they
      // are bigger on a touch screen (4.2rem) and a TV (3.2rem, review of 4 Dec), 2.6rem elsewhere.
      const epBtn = container.querySelector('.library-row .ep-btn')
      // Its laid-out width unrounded, so a PC gets exactly the 2.6rem the cells were measured for (review of 4 Dec).
      const btnW = (epBtn && parseFloat(getComputedStyle(epBtn).width)) || 2.6 * rem
      const nextBw = Math.max(0, progHead.clientWidth - 3.2 * rem - 2 * btnW)
      if (Math.abs(nextBw - barWidth) >= 0.5) barWidth = nextBw
    }
  }

  function observeList (node) {
    scrollEl = node
    measureMetrics(node)
    if (typeof ResizeObserver === 'undefined') return { destroy () { if (scrollEl === node) scrollEl = null } }
    const ro = new ResizeObserver(() => measureMetrics(node))
    ro.observe(node)
    const progHead = node.querySelector('.head-cell.col-progress')
    if (progHead) ro.observe(progHead)
    return {
      destroy () {
        ro.disconnect()
        if (scrollEl === node) scrollEl = null
      }
    }
  }

  function onListScroll (e) {
    const next = e.currentTarget.scrollTop
    // Only update scrollTop when crossing into a new row or at top/bottom, avoiding Svelte work on every pixel.
    if (Math.floor(next / rowHeight) !== Math.floor(scrollTop / rowHeight) || next === 0) {
      scrollTop = next
    }
  }

  // Reset scroll, frozen order, and mobile chunk count when changing tab, search query, facets, or sort order.
  let lastViewKey = ''
  $: {
    const nextViewKey = `${activeStatus}|${searchText}|${noteFilter}|${availability}|${deviceFilter}|${behindOnly}|${finishedOnly}|${formatFilter}|${genreFilter}|${yearFilter}|${offlineOnly}|${sortKey}|${sortAsc}`
    if (nextViewKey !== lastViewKey) {
      const wasInitial = lastViewKey === ''
      lastViewKey = nextViewKey
      if (!wasInitial) {
        thawOrder({ deferRebucket: true })
        phoneRenderLimit = PHONE_PAGE_SIZE
        pendingRestoreScrollTop = 0
        scrollTop = 0
        if (scrollEl) scrollEl.scrollTop = 0
      }
    }
  }
  // Clear a pending Player-return scroll restore if the restored view now renders empty.
  $: if (pendingRestoreScrollTop > 0 && !loadingLists && filteredCards.length === 0) {
    pendingRestoreScrollTop = 0
  }
  // Restore scroll offset once after returning from the Player.
  $: if (pendingRestoreScrollTop > 0 && scrollEl && !loadingLists && filteredCards.length > 0) {
    const targetTop = pendingRestoreScrollTop
    pendingRestoreScrollTop = 0
    tick().then(() => {
      if (scrollEl) {
        const clamped = $phoneLayout
          ? targetTop
          : Math.min(targetTop, Math.max(0, filteredCards.length * rowHeight - viewportHeight))
        scrollEl.scrollTop = clamped
        scrollTop = $phoneLayout ? scrollEl.scrollTop : clamped
      }
    })
  }

  /** IntersectionObserver action to incrementally reveal more mobile cards as the user nears the bottom. */
  function observePhoneSentinel (node) {
    if (typeof IntersectionObserver === 'undefined') return {}
    const root = node.closest?.('.m-card-scroll') || scrollEl || null
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        phoneRenderLimit = Math.min(filteredCards.length, phoneRenderLimit + PHONE_PAGE_SIZE)
      }
    }, { root, rootMargin: '280px 0px' })
    io.observe(node)
    return { destroy () { io.disconnect() } }
  }

  // ---- Space tools (owner 2026-11-10; .local/app-audit-2026-11-10/space-tools-spec.md, approved with the coordinator's changes) ----
  // Which shows have a card at all ("Wrong show…" tells the viewer when the show they pick has none).
  $: listedIds = new Set(allMedia.map((m) => Number(m.id)))
  const isListed = (mediaId) => listedIds.has(Number(mediaId))
  /** @type {Array<{ drive: string, free: number, total: number, library: number }>} */
  let drives = []
  async function refreshDrives () {
    if (SUPPORTS.isTV || $phoneLayout) return
    try { drives = driveUsage(await COMMON.diskSpace(), allCards) } catch { drives = [] }
  }
  $: if (allCards.length) refreshDrives()
  $: usedBytes = libraryBytes(allCards)
  $: libraryHashes = allCards.flatMap((c) => c.torrentHashes || [])
  // Memoized by rounded MB key so 1-second torrent speed/progress ticks do not recompute unless bytes actually changed.
  $: otherTorrentsKey = [$loadedTorrent, ...($stagingTorrents || []), ...($seedingTorrents || []), ...($completedTorrents || [])]
    .filter(Boolean)
    .map((t) => `${t.infoHash}:${Math.round((Number(t.downloaded) || (Number(t.size) || 0) * (Number(t.progress) || 0)) / 1048576)}`)
    .join(',')
  function computeOtherBytes (_key, hashes) {
    return otherDownloadBytes([
      loadedTorrent.value,
      ...(stagingTorrents.value || []),
      ...(seedingTorrents.value || []),
      ...(completedTorrents.value || [])
    ].filter(Boolean), hashes)
  }
  $: otherBytes = computeOtherBytes(otherTorrentsKey, libraryHashes)

  let selectMode = false
  /** @type {Set<number>} */
  let checked = new Set()
  /** @type {number | null} the last row ticked, for Shift-click ranges */
  let lastChecked = null
  $: checkedCards = allCards.filter((c) => checked.has(c.media.id))
  $: checkedBytes = checkedCards.reduce((sum, c) => sum + showBytes(c), 0)
  $: watchedFinishedCount = watchedAndFinished($phoneLayout ? filteredCards : allCards).length
  function onCheck (card, on, e) {
    const next = new Set(checked)
    const ids = filteredCards.map((c) => c.media.id)
    if (e?.shiftKey && lastChecked != null && ids.includes(lastChecked)) {
      const [from, to] = [ids.indexOf(lastChecked), ids.indexOf(card.media.id)].sort((x, y) => x - y)
      for (const c of filteredCards.slice(from, to + 1)) if (showBytes(c)) on ? next.add(c.media.id) : next.delete(c.media.id)
    } else on ? next.add(card.media.id) : next.delete(card.media.id)
    lastChecked = card.media.id
    checked = next
  }
  function selectWatchedFinished () {
    // On phone Select mode lists only visible downloaded shows, so never tick hidden shows outside the current view.
    checked = new Set([...checked, ...watchedAndFinished($phoneLayout ? filteredCards : allCards)])
  }
  // The Select bar and the storage line replace each other, taking the pressed button with them: when toggled from the
  // keyboard or a remote, move focus to the matching button in the bar that appears instead of losing it (without
  // putting a stray focus ring on "Other downloads" after a mouse click).
  let storageLine
  async function focusBar (selector = 'button:not([disabled])') {
    await tick()
    ;(storageLine?.querySelector(selector) || storageLine?.querySelector('button:not([disabled])'))?.focus()
  }
  let unregSelectBack = null
  function startSelect (e) {
    if (SUPPORTS.isTV) return
    selectMode = true
    if (e?.detail === 0) focusBar()
  }
  function endSelect (e) {
    selectMode = false
    checked = new Set()
    lastChecked = null
    if (e?.detail === 0) focusBar('.select-btn')
  }
  $: if (typeof window !== 'undefined') {
    if (selectMode && !hasLeftPage && $page === ownPage && !unregSelectBack) {
      unregSelectBack = registerBackOverlay(() => {
        if (hasLeftPage || $page !== ownPage || deleteAsk || modal.length || showDrawer || filterSheetOpen || moreSheetOpen || $overridesPanelOpen) return false
        endSelect()
        return true
      })
    } else if ((!selectMode || hasLeftPage || $page !== ownPage) && unregSelectBack) {
      unregSelectBack()
      unregSelectBack = null
    }
  }
  onDestroy(() => {
    destroyed = true
    thawOrder()
    if (unregSelectBack) { unregSelectBack(); unregSelectBack = null }
  })

  /** @type {null | { shows: Array<{ title: string, bytes: number }>, keptBytes: number, unsure: number, plans: Array<{ card: any, plan: any }> }} */
  let deleteAsk = null
  let deleting = false
  function askDelete () {
    if (SUPPORTS.isTV) return
    const plans = checkedCards.map((card) => ({ card, plan: removalPlanFor(card) }))
    const unsure = plans.reduce((sum, { plan }) => sum + plan.unsurePaths.length, 0)
    if (unsure && plans.every(({ plan }) => !plan.paths.length && !plan.removeHashes.length)) {
      toast.warning('Nothing deleted', { description: unsureLine(unsure), duration: 12_000 })
      return
    }
    deleteAsk = {
      plans,
      unsure,
      ...deleteQuestion(plans.map(({ card, plan }) => ({ title: anilistClient.title(card.media), card, plan })))
    }
  }
  function cancelDelete () {
    if (deleting) return
    deleteAsk = null
  }
  async function confirmDelete () {
    if (SUPPORTS.isTV || !deleteAsk) return
    deleting = true
    let freed = 0
    let notDeleted = []
    let markedCount = 0
    const stays = unsureLine(deleteAsk.unsure)
    try {
      // Batched bulk removal: one file-delete IPC, one diskMap write, one worker untrackMany,
      // and one ledger declineGrabs write instead of O(shows * episodes) sequential round-trips.
      const plans = deleteAsk.plans
      const allPaths = [...new Set(plans.flatMap(({ plan }) => plan.paths || []))]
      let deleted = []
      let failed = []
      if (allPaths.length) {
        ;({ deleted = [], failed = [] } = await COMMON.deleteFiles(allPaths))
        if (deleted.length) removeDiskPaths(deleted)
      }
      // A show with files on a drive that is not connected keeps its downloads, and none of it is marked "not again".
      const after = plans.map(({ card, plan }) => removalAfterDelete({ plan, files: card.files, deleted, failed }))
      const allHashes = [...new Set(after.flatMap(({ removeHashes }) => removeHashes))]
      if (allHashes.length) await untrackMany(allHashes, { destroyStore: true })
      const declineItems = []
      const seenDecline = new Set()
      for (const [i, { card, plan }] of plans.entries()) {
        freed += freedBytes({ plan, files: card.files, deleted, removeHashes: after[i].removeHashes })
        for (const raw of after[i].episodes) {
          const ep = Number(raw)
          const key = `${card.media.id}:${ep}`
          if (!Number.isFinite(ep) || seenDecline.has(key)) continue
          seenDecline.add(key)
          declineItems.push({ anilistId: card.media.id, episode: ep, reason: 'deleted' })
        }
      }
      markedCount = declineItems.length
      if (declineItems.length) await declineGrabs(declineItems)
      notDeleted = failed
    } finally {
      deleting = false
      deleteAsk = null
      endSelect()
    }
    await refreshDrives()
    const free = drives.length === 1 ? ` Free on ${drives[0].drive.replace(/\\$/, '')} ${formatBytes(drives[0].free)}.` : ''
    if (notDeleted.length) toast.error('Some files were not deleted', { description: [freed ? `Deleted ${formatBytes(freed)}.` : '', notDeletedLine(notDeleted), stays].filter(Boolean).join(' '), duration: 9000 })
    else toast.success(freed ? `Deleted ${formatBytes(freed)}` : 'Deleted', { description: [free.trim(), notAgainLine(markedCount), stays].filter(Boolean).join(' ') || undefined, duration: markedCount || stays ? 9000 : 6000 })
  }

  $: offlineList = Object.values($offlineEpisodes || {})
  $: offlineEpisodesByMedia = (() => {
    /** @type {Map<number, Set<number>>} */
    const map = new Map()
    for (const item of offlineList) {
      const id = Number(item?.anilistId)
      if (!Number.isFinite(id) || id <= 0) continue
      let set = map.get(id)
      if (!set) { set = new Set(); map.set(id, set) }
      const first = Number(item?.span?.first)
      const last = Number(item?.span?.last)
      if (Number.isFinite(first) && Number.isFinite(last) && last >= first && last - first <= 500) {
        for (let n = first; n <= last; n++) if (n >= 0) set.add(n)
      } else {
        const ep = episodeNumber(item?.episode) // 0: a prologue
        if (ep != null) set.add(ep)
      }
    }
    return map
  })()
  $: offlineMediaIds = new Set(offlineEpisodesByMedia.keys())
  $: if (offlineOnly && !offlineMediaIds.size) offlineOnly = false
  $: remoteMediaIds = $remoteServerEnabled
    ? new Set([...($remoteEpisodesByMedia || new Map()).keys()].map(Number).filter((n) => Number.isFinite(n) && n > 0))
    : new Set()
  $: if (deviceFilter === 'remote' && !$remoteServerEnabled) deviceFilter = 'all'
  $: if (deviceFilter === 'this_device' && SUPPORTS.isTV) deviceFilter = 'all'
  $: activeDeviceLabel = deviceFilter === 'remote'
    ? `On ${$remoteServerLabel || 'PC'}`
    : (deviceFilter === 'this_device' ? 'On this device' : '')

  // Always scoped to the active status tab so tab counts, header counts, and hidden-row recovery reconcile cleanly.
  $: tabCards = cards
  $: facetOptions = collectLibraryFilterOptions(tabCards)
  $: if (!loadingLists && formatFilter && !facetOptions.formats.includes(formatFilter)) formatFilter = ''
  $: if (!loadingLists && genreFilter && !facetOptions.genres.includes(genreFilter)) genreFilter = ''
  $: if (!loadingLists && yearFilter && !facetOptions.years.includes(Number(yearFilter))) yearFilter = ''
  // The tab's notes, the most used first, each with the number of shows that carry it.
  $: tabNotes = collectKnownNoteLabels(tabCards.map((c) => ({ id: c.media.id, text: cardMeta.get(c.media.id)?.note || '' })), { limit: tabCards.length || 1 })
  $: tabHasNotes = tabNotes.length > 0
  // A filter that names a note the tab does not hold (another tab was chosen, or the note was changed) goes back to All.
  $: if (!loadingLists && noteFilter !== 'all' && !(noteFilter.startsWith('label:') ? tabNotes.some((n) => `label:${n.key}` === noteFilter) : tabHasNotes)) noteFilter = 'all'
  // The most used notes, and the chosen one when it is not among them, so the chosen filter is always on screen.
  $: noteChips = [...tabNotes.slice(0, NOTE_CHIPS_SHOWN), ...tabNotes.slice(NOTE_CHIPS_SHOWN).filter((n) => `label:${n.key}` === noteFilter)]
  $: sortChoices = tabHasNotes || sortKey === 'note' ? [...BASE_SORT_CHOICES, { value: 'note', label: 'Note' }] : BASE_SORT_CHOICES
  $: activeSortLabel = sortChoices.find((o) => o.value === sortKey)?.label || 'Latest update'
  $: isColumnSort = VISIBLE_COLUMNS.some((c) => c.key === sortKey) || sortKey === 'note'
  $: tabDefaultSort = defaultTabSort(activeStatus, listSource ? 'recent' : $seasonalSettings?.catchUpSort)
  $: isDefaultSort = sortKey === tabDefaultSort.key && sortAsc === tabDefaultSort.asc
  $: notedCards = noteFilter === 'all' ? tabCards : tabCards.filter((c) => matchesNoteFilter(cardMeta.get(c.media.id), noteFilter))
  $: facetedCards = filterByLibraryFacets(
    notedCards,
    { availability, deviceFilter, offlineOnly, behindOnly, finishedOnly, format: formatFilter, genre: genreFilter, year: yearFilter },
    { offlineMediaIds, remoteMediaIds, isTV: SUPPORTS.isTV }
  )
  /** A press on the chosen chip goes back to All. @param {string} value */
  function chooseNoteFilter (value) {
    thawOrder()
    noteFilter = noteFilter === value ? 'all' : value
  }
  $: activeNoteLabel = noteFilter === 'has_note'
    ? 'Has note'
    : noteFilter === 'no_note'
      ? 'No note'
      : (noteFilter.startsWith('label:') ? (tabNotes.find((n) => `label:${n.key}` === noteFilter)?.label || 'Note') : '')

  $: isContinueWatchingActive = activeStatus === 'CURRENT' && behindOnly && finishedOnly
  $: showInlineBehindToggle = activeStatus === 'PAUSED' || activeStatus === 'REPEATING'
  $: activeFacetCount = (!SUPPORTS.isTV && availability !== 'all' ? 1 : 0)
    + (deviceFilter !== 'all' ? 1 : 0)
    + (isContinueWatchingActive ? 1 : ((behindOnly ? 1 : 0) + (finishedOnly ? 1 : 0)))
    + (formatFilter ? 1 : 0)
    + (genreFilter ? 1 : 0)
    + (yearFilter ? 1 : 0)
    + ($phoneLayout && offlineOnly ? 1 : 0)
    + ($phoneLayout && noteFilter !== 'all' ? 1 : 0)
  // Secondary filters controlled inside the desktop/TV Filters popover (inline Sort, Continue Watching / Episodes left, and Downloaded/Remote stay visible on the main bar).
  $: desktopSecondaryCount = ((!isContinueWatchingActive && ((behindOnly && !showInlineBehindToggle) ? 1 : 0)) + (!isContinueWatchingActive && finishedOnly ? 1 : 0))
    + (!SUPPORTS.isTV && availability === 'not_downloaded' ? 1 : 0)
    + (!SUPPORTS.isTV && deviceFilter !== 'all' ? 1 : 0)
    + (isOfflineCacheSupported() && offlineMediaIds.size > 0 && offlineOnly ? 1 : 0)
    + (formatFilter ? 1 : 0)
    + (genreFilter ? 1 : 0)
    + (yearFilter ? 1 : 0)
    + (noteFilter !== 'all' ? 1 : 0)
  $: hasAnyFilter = !!(searchText.trim() || noteFilter !== 'all' || (!SUPPORTS.isTV && availability !== 'all') || deviceFilter !== 'all' || behindOnly || finishedOnly || formatFilter || genreFilter || yearFilter || offlineOnly)
  $: isContinueWatchingOnlyFilter = isContinueWatchingActive && !searchText.trim() && !formatFilter && !genreFilter && !yearFilter && noteFilter === 'all' && availability === 'all' && deviceFilter === 'all' && !offlineOnly
  function clearBehindOnly () { behindOnly = false; thawOrder(); restoreFilterFocusIfTV() }
  function clearFinishedOnly () { finishedOnly = false; thawOrder(); restoreFilterFocusIfTV() }
  function clearContinueWatchingScope () { behindOnly = false; finishedOnly = false; thawOrder(); restoreFilterFocusIfTV() }
  function clearAvailability () { availability = 'all'; thawOrder(); restoreFilterFocusIfTV() }
  function clearOfflineOnly () { offlineOnly = false; thawOrder(); restoreFilterFocusIfTV() }
  function clearDeviceFilter () { deviceFilter = 'all'; thawOrder(); restoreFilterFocusIfTV() }
  function chooseDeviceFilter (/** @type {'all' | 'this_device' | 'remote'} */ next) {
    thawOrder()
    deviceFilter = next
    if ((next === 'remote' || next === 'this_device') && availability === 'not_downloaded') availability = 'all'
  }
  function toggleRemoteDeviceQuick () {
    thawOrder()
    deviceFilter = deviceFilter === 'remote' ? 'all' : 'remote'
  }
  function chooseAvailability (/** @type {'all' | 'downloaded' | 'not_downloaded'} */ next) {
    thawOrder()
    availability = next
    if (next === 'not_downloaded' && offlineOnly) offlineOnly = false
    if (next === 'not_downloaded' && deviceFilter !== 'all') deviceFilter = 'all'
  }
  function toggleOfflineOnly () {
    thawOrder()
    const next = !offlineOnly
    offlineOnly = next
    if (next && availability === 'not_downloaded') availability = 'all'
  }
  function toggleContinueWatching () {
    thawOrder()
    const next = !isContinueWatchingActive
    behindOnly = next
    finishedOnly = next
  }
  function toggleBehindOnly () {
    thawOrder()
    behindOnly = !behindOnly
  }
  function toggleFinishedOnly () {
    thawOrder()
    finishedOnly = !finishedOnly
  }
  function clearFormatFilter () { formatFilter = ''; thawOrder(); restoreFilterFocusIfTV() }
  function clearGenreFilter () { genreFilter = ''; thawOrder(); restoreFilterFocusIfTV() }
  function clearYearFilter () { yearFilter = ''; thawOrder(); restoreFilterFocusIfTV() }
  function clearNoteFilter () { noteFilter = 'all'; thawOrder() }

  $: sortChipLabel = (() => {
    if (sortAsc === defaultSortAsc(sortKey)) return `Sort: ${activeSortLabel}`
    if (sortKey === 'recent' || sortKey === 'behind') return `Sort: ${sortDirectionLabel(sortKey, sortAsc)}`
    if (sortKey === 'title' || sortKey === 'note') return `Sort: ${activeSortLabel} ${sortDirectionLabel(sortKey, sortAsc)}`
    return `Sort: ${activeSortLabel} (${sortDirectionLabel(sortKey, sortAsc)})`
  })()
  // On desktop/TV skip the Sort chip for column sorts so clicking a column header never spawns a chip row that shifts the table.
  $: showSortChip = !isDefaultSort && ($phoneLayout || !isColumnSort)

  $: desktopSecondaryChips = [
    ...(!isContinueWatchingActive && behindOnly && !showInlineBehindToggle ? [{ id: 'behind', label: 'Episodes left', clear: clearBehindOnly }] : []),
    ...(!isContinueWatchingActive && finishedOnly ? [{ id: 'finished', label: 'Not airing', clear: clearFinishedOnly }] : []),
    ...(!SUPPORTS.isTV && deviceFilter !== 'all' ? [{ id: 'device', label: activeDeviceLabel, clear: clearDeviceFilter }] : []),
    ...(isOfflineCacheSupported() && offlineMediaIds.size > 0 && offlineOnly ? [{ id: 'offline', label: 'Saved on this device', clear: clearOfflineOnly }] : []),
    ...(formatFilter ? [{ id: 'format', label: formatMap[formatFilter] || formatFilter, clear: clearFormatFilter }] : []),
    ...(genreFilter ? [{ id: 'genre', label: genreFilter, clear: clearGenreFilter }] : []),
    ...(yearFilter ? [{ id: 'year', label: yearFilter, clear: clearYearFilter }] : []),
    ...(noteFilter !== 'all' ? [{ id: 'note', label: `Note: ${activeNoteLabel}`, clear: clearNoteFilter }] : [])
  ]

  $: activeFilterChips = [
    ...(showSortChip ? [{ id: 'sort', label: sortChipLabel, clear: resetSortToTabDefault }] : []),
    ...(isContinueWatchingActive
      ? [{ id: 'continue_watching', label: 'Continue Watching', clear: clearContinueWatchingScope }]
      : [
          ...(behindOnly ? [{ id: 'behind', label: 'Episodes left', clear: clearBehindOnly }] : []),
          ...(finishedOnly ? [{ id: 'finished', label: 'Not airing', clear: clearFinishedOnly }] : [])
        ]),
    ...(!SUPPORTS.isTV && availability !== 'all' ? [{ id: 'availability', label: availability === 'downloaded' ? 'Downloaded' : 'Not downloaded', clear: clearAvailability }] : []),
    ...(deviceFilter !== 'all' ? [{ id: 'device', label: activeDeviceLabel, clear: clearDeviceFilter }] : []),
    ...($phoneLayout && offlineOnly ? [{ id: 'offline', label: 'Saved on this device', clear: clearOfflineOnly }] : []),
    ...(formatFilter ? [{ id: 'format', label: formatMap[formatFilter] || formatFilter, clear: clearFormatFilter }] : []),
    ...(genreFilter ? [{ id: 'genre', label: genreFilter, clear: clearGenreFilter }] : []),
    ...(yearFilter ? [{ id: 'year', label: yearFilter, clear: clearYearFilter }] : []),
    ...($phoneLayout && noteFilter !== 'all' ? [{ id: 'note', label: `Note: ${activeNoteLabel}`, clear: clearNoteFilter }] : [])
  ]

  $: baseSearchedCards = filterCards(facetedCards, searchText, cardMeta)
  $: sortedFilteredCards = (() => {
    const phoneSelect = $phoneLayout && selectMode
    const narrowed = phoneSelect ? baseSearchedCards.filter((c) => (cardMeta.get(c.media.id)?.bytes || 0) > 0) : baseSearchedCards
    const sorted = narrowed.slice().sort((a, b) => compareLibraryCards(a, b, {
      key: sortKey,
      asc: sortAsc,
      metaMap: cardMeta,
      pinDownloaded: !SUPPORTS.isTV,
      offlineMediaIds,
      compareNote: compareByNote,
      collator: TITLE_COLLATOR
    }))
    if (!frozenOrderIds) return sorted
    const freezePool = phoneSelect ? tabCards.filter((c) => (cardMeta.get(c.media.id)?.bytes || 0) > 0) : tabCards
    return applyFrozenOrder(sorted, freezePool, frozenOrderIds)
  })()
  $: filteredCards = sortedFilteredCards
  // In phone Select mode, drop any tick that falls out of the filtered view so hidden shows are never deleted unexpectedly.
  $: if ($phoneLayout && selectMode && checked.size > 0) {
    const visibleIds = new Set(filteredCards.map((c) => c.media.id))
    let pruned = false
    const nextChecked = new Set()
    for (const id of checked) {
      if (visibleIds.has(id)) nextChecked.add(id)
      else pruned = true
    }
    if (pruned) checked = nextChecked
  }
  $: phoneVisibleCards = $phoneLayout ? filteredCards.slice(0, phoneRenderLimit) : filteredCards
  // Compute hidden-by-filters before phone Select-mode narrowing and without counting cards currently held on screen by frozenOrderIds.
  $: hiddenByFiltersCount = hasAnyFilter && !($phoneLayout && selectMode)
    ? Math.max(0, tabCards.length - Math.max(baseSearchedCards.length, filteredCards.length))
    : 0

  $: maxScrollTop = Math.max(0, filteredCards.length * rowHeight - viewportHeight)
  $: clampedScrollTop = !$phoneLayout ? Math.min(scrollTop, maxScrollTop) : scrollTop
  $: if (!$phoneLayout && scrollTop > maxScrollTop) {
    scrollTop = maxScrollTop
    if (scrollEl && scrollEl.scrollTop > maxScrollTop) scrollEl.scrollTop = maxScrollTop
  }
  $: endIndex = Math.min(filteredCards.length, Math.ceil((clampedScrollTop + viewportHeight) / rowHeight) + VIRTUAL_OVERSCAN + 1)
  $: startIndex = Math.min(endIndex, Math.max(0, Math.floor(clampedScrollTop / rowHeight) - VIRTUAL_OVERSCAN))
  $: visibleCards = filteredCards.slice(startIndex, endIndex)
  // How the shows on screen are numbered is found out once the scrolling rests.
  let shownTimer = null
  function learnShown (shown) {
    if (listSource) return
    clearTimeout(shownTimer)
    shownTimer = setTimeout(() => { learnLibraryEpisodeZero(shown.map((card) => card.media)).catch(() => {}) }, 300)
  }
  $: learnShown([...($phoneLayout ? phoneVisibleCards : visibleCards), ...(selectedCard ? [selectedCard] : [])])
  $: topPad = startIndex * rowHeight
  $: bottomPad = Math.max(0, (filteredCards.length - endIndex) * rowHeight)

  $: if (filteredCards.length) {
    const stillThere = filteredCards.some(c => c.media.id === selectedMediaId)
    if (!stillThere) {
      // Wide: keep a selected show for the side panel. Narrow: wait for an explicit click
      // so the drawer doesn't open on every tab load.
      selectedMediaId = narrow ? null : filteredCards[0].media.id
      selectedOptimistic = null
    }
  } else if (!loadingLists) {
    selectedMediaId = null
    selectedOptimistic = null
  }

  $: selectedBaseCard = filteredCards.find(c => c.media.id === selectedMediaId) || null
  $: selectedCard = selectedBaseCard
    ? (selectedOptimistic && selectedOptimistic.mediaId === selectedBaseCard.media.id
        ? { ...selectedBaseCard, watched: selectedOptimistic.watched }
        : selectedBaseCard)
    : null
  $: isEmptyOnboarding = !loadingLists && !listsError && !hasAnyFilter && !allCards.length && !listSource && !Helper.isAuthorized()
  // The page this Library is on: the side panel, drawn over the whole app, goes the moment another page is chosen, not at the end of
  // the page's fade, where it stayed over the next page for 220 ms and kept the arrows (review of 4 Dec).
  $: showDrawer = narrow && !!selectedCard && !hasLeftPage && $page === ownPage

  /** The list row that opened the side panel: closing the panel gives the focus back to it (remote and keyboard, look of 3 Dec). */
  let panelOpener = null
  /** @type {HTMLElement | null} */
  let drawerLayerEl = null
  /** @type {HTMLElement | null} */
  let drawerDialogEl = null
  let drawerFocusArmed = false
  $: if (showDrawer && !drawerFocusArmed) {
    drawerFocusArmed = true
    tick().then(() => {
      if (!showDrawer || windowOver || !drawerDialogEl) return
      if (drawerDialogEl.contains(document.activeElement)) return
      if ($phoneLayout) {
        drawerDialogEl.focus({ preventScroll: true })
        return
      }
      const entry = drawerDialogEl.querySelector('[data-dpad-entry]:not([disabled])')
        || drawerDialogEl.querySelector('.close-btn:not([disabled])')
        || drawerDialogEl.querySelector('button:not([disabled])')
      if (entry instanceof HTMLElement) entry.focus({ preventScroll: true })
      else drawerDialogEl.focus({ preventScroll: true })
    })
  } else if (!showDrawer && drawerFocusArmed) {
    drawerFocusArmed = false
  }

  function selectCard (card, optimisticWatched = null) {
    if (narrow) panelOpener = document.activeElement !== document.body ? document.activeElement : null
    const id = card?.media?.id ?? null
    selectedMediaId = id
    selectedOptimistic = id != null && optimisticWatched != null ? { mediaId: id, watched: optimisticWatched } : null
  }

  async function closeDetails () {
    const focusWasInside = !!drawerLayerEl?.contains(document.activeElement)
    selectedMediaId = null
    selectedOptimistic = null
    // Back to the row the panel was opened from, when the focus was in the panel (it would fall to nothing when the panel goes).
    if (!focusWasInside) return
    await tick()
    if (panelOpener?.isConnected) panelOpener.focus()
  }

  // Escape closes the side panel, and Tab stays trapped inside the modal drawer while no window/menu/sheet is above it.
  function onPanelKey (/** @type {KeyboardEvent} */ e) {
    if (!showDrawer || deleteAsk || modal.length || e.defaultPrevented) return
    if (document.querySelector('.menu-layer, .bs-layer:not(.is-closing)')) return
    const top = openWindow()
    if (top && top !== drawerLayerEl && !drawerLayerEl?.contains(top)) return
    if (e.key === 'Escape') {
      e.preventDefault()
      closeDetails()
      return
    }
    if (e.key === 'Tab' && drawerDialogEl) {
      const focusables = [...drawerDialogEl.querySelectorAll('button:not([disabled]):not([tabindex="-1"]), [href]:not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])')]
        .filter((el) => el instanceof HTMLElement && isElementShown(el))
      if (!focusables.length) {
        e.preventDefault()
        drawerDialogEl.focus()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && (document.activeElement === first || !drawerDialogEl.contains(document.activeElement) || document.activeElement === drawerDialogEl)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (document.activeElement === last || !drawerDialogEl.contains(document.activeElement))) {
        e.preventDefault()
        first.focus()
      }
    }
  }

  // Android's Back closes the side panel first (navigation.js), as it closes the More menu (look of 3 Dec); a "Fix the search" window
  // opened from the panel is closed before the panel under it, as its own close does (review of 4 Dec).
  function backFromPanel () {
    if (overridesPanelOpen.value) {
      overridesPanelOpen.value = false
      overridesFocusId.value = null
      return
    }
    closeDetails()
  }
  $: if (showDrawer) sidePanelClose.set(backFromPanel)
  else if (sidePanelClose.value === backFromPanel) sidePanelClose.set(null)
  onDestroy(() => { if (sidePanelClose.value === backFromPanel) sidePanelClose.set(null) })

  // A MyAnimeList show with no single AniList entry (`media.unlinked`, lists.js unlinkedMalMedia) is shown with a note and has
  // no release or file actions: its id is not an AniList id.
  async function handlePlay (card, explicitEpisode = null) {
    if (!card?.media || card.media.unlinked) return
    if (explicitEpisode == null) await learnEpisodeZero([card.media], { waitMs: 1500 })
    const avail = availableEpisodes(card)
    const offlineSet = offlineEpisodesByMedia.get(Number(card.media.id)) || null
    const offlineNow = !!status.value?.match(/offline/i)
    const parsedExplicit = explicitEpisode != null ? Number(explicitEpisode) : NaN
    let episode
    if (Number.isFinite(parsedExplicit) && parsedExplicit >= 0) {
      episode = parsedExplicit
    } else {
      const resolved = resolveNextPlayEpisode(card, { available: avail, offlineEpisodes: offlineSet, offline: offlineNow })
      if (!resolved.playable) return
      episode = resolved.nextEp
    }
    if (tryPlayRemoteEpisode(card.media, episode)) return
    // Resume (force=false) when the episode is already available on disk or tracked as a torrent;
    // for a genuinely missing episode, match Home Continue Watching & ShowContextMenu (R427) by autoplaying the best release.
    if (avail.has(episode)) {
      playAnime(card.media, episode, false)
      return
    }
    if (offlineNow) {
      toast.message(anilistClient.title(card.media) || 'Offline', { description: 'Not saved on this device' })
      return
    }
    modal.open(modal.TORRENT_MENU, { media: card.media, episode, autoplayBest: true })
  }

  async function handleDownload (card) {
    if (!card?.media || card.media.unlinked) return
    await learnEpisodeZero([card.media], { waitMs: 1500 })
    const episode = nextDownloadEpisode(card, offlineEpisodesByMedia.get(Number(card.media.id)))
    if (episode == null) {
      toast.info('No missing episodes', { duration: 5000 })
      return
    }
    const target = await chooseDownloadTarget({
      title: `Download episode ${episode}`,
      message: `Save ${anilistClient.title(card.media) || 'this anime'} episode ${episode} on your phone or send it to ${remoteServerLabel.value || 'your PC'}?`
    })
    if (!target || target === 'none') return
    if (target === 'remote') {
      sendDownloadToRemote(buildRemoteDownloadPayload({ media: card.media, episode }))
      return
    }
    playAnime(card.media, episode, true)
  }

  /**
   * Deleting a download through the app is an explicit "I don't want this" — record it
   * so AutoGrab does not fetch the same episode back on the next sweep. Cleared by an
   * explicit retry from Incoming.
   * @param {number} mediaId
   * @param {Array<number | string>} episodes
   */
  async function declineDeletedEpisodes (mediaId, episodes) {
    const seen = new Set()
    const items = []
    // Returns how many episodes were marked, so the message can say so (deletedWords.js).
    for (const raw of episodes || []) {
      const episode = Number(raw)
      if (!Number.isFinite(episode) || seen.has(episode)) continue
      seen.add(episode)
      items.push({ anilistId: mediaId, episode, reason: 'deleted' })
    }
    if (items.length) await declineGrabs(items)
    return seen.size
  }

  /** "episode 3", "episodes 1, 2 and 4", or a count when the list is long. */
  function episodeWords (list) {
    if (list.length === 1) return `episode ${list[0]}`
    if (list.length > 6) return `${list.length} other episodes`
    return `episodes ${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`
  }

  /**
   * Carries out a removal plan (`removalPlanFor`): deletes the scanned files, removes the downloads that hold only this
   * show, and tells AutoGrab not to fetch back the episodes that really went.
   * @param {any} card
   * @param {ReturnType<typeof removalPlanFor>} plan
   * @param {{ episode?: number | null, label?: string, quiet?: boolean }} [opts] `quiet`: no message (a delete of several shows says one)
   * @returns {Promise<{ deleted: string[], failed: any[] }>}
   */
  async function carryOutRemoval (card, plan, { episode = null, label = '', quiet = false } = {}) {
    if (SUPPORTS.isTV) return { deleted: [], failed: [], marked: 0 }
    let deleted = []
    let failed = []
    if (plan.paths.length) {
      ;({ deleted, failed } = await COMMON.deleteFiles(plan.paths))
      if (deleted?.length) removeDiskPaths(deleted)
    }
    const after = removalAfterDelete({ plan, files: card.files, deleted, failed, episode })
    if (after.removeHashes.length) await untrackMany(after.removeHashes, { destroyStore: true })
    const marked = await declineDeletedEpisodes(card.media.id, after.episodes)

    if (quiet) return { deleted: deleted || [], failed: failed || [], marked }
    if (failed?.length) {
      debug('Files not deleted:', failed)
      toast.error('Some files were not deleted', {
        description: notDeletedLine(failed),
        duration: 9000
      })
    } else if (deleted?.length || plan.removeHashes.length) {
      toast.success('Deleted', {
        description: deletedDescription({ label, files: deleted?.length || 0, episodes: marked }),
        duration: marked ? 9000 : 5000
      })
    }
    return { deleted: deleted || [], failed: failed || [], marked }
  }

  // A download that also holds another show is never removed from here (`planRemoval`): its files stay, and the viewer is told
  // before anything is deleted.
  async function handleRemove (card) {
    if (SUPPORTS.isTV || !card?.media || card.media.unlinked) return
    const plan = removalPlanFor(card)
    const title = anilistClient.title(card.media)
    const shared = plan.keptHashes.length > 0
    if (!plan.paths.length && !plan.removeHashes.length) {
      if (shared) {
        toast.warning('Nothing deleted', {
          description: `"${title}" was downloaded together with another show, so its files stay. To delete them, delete that download in Downloads, at the bottom of the Library.`,
          duration: 9000
        })
      } else if (plan.unsurePaths.length) toast.warning('Nothing deleted', { description: unsureLine(plan.unsurePaths.length), duration: 12_000 })
      else toast.warning('Nothing to delete', { duration: 6000 })
      return
    }
    const confirmed = await askConfirm({
      title: `Delete all downloaded files for "${title}"?`,
      message: [shared ? 'Episodes that were downloaded together with another show stay.' : '', unsureLine(plan.unsurePaths.length)].filter(Boolean).join(' '),
      detail: 'This does not remove the anime from your list.',
      confirmLabel: 'Delete files',
      danger: true
    })
    if (!confirmed) return
    await carryOutRemoval(card, plan, { label: shared ? 'Episodes downloaded together with another show were kept.' : '' })
  }

  async function handleRemoveEpisode (card, episode) {
    if (SUPPORTS.isTV || !card?.media || card.media.unlinked) return
    const plan = removalPlanFor(card, episode)
    if (!plan.paths.length && !plan.removeHashes.length) {
      if (plan.keptHashes.length) {
        toast.warning('Nothing deleted', {
          description: `Episode ${episode} was downloaded together with another show, so its file stays. To delete it, delete that download in Downloads, at the bottom of the Library.`,
          duration: 9000
        })
      } else if (plan.unsurePaths.length) toast.warning('Nothing deleted', { description: unsureLine(plan.unsurePaths.length), duration: 12_000 })
      else toast.warning('Nothing to delete', { duration: 5000 })
      return
    }

    const others = plan.alsoEpisodes.length ? episodeWords(plan.alsoEpisodes) : ''
    const confirmed = await askConfirm(
      plan.alsoEpisodes.length
        ? {
            title: `Delete episode ${episode} and ${others}?`,
            message: `Episode ${episode} was downloaded together with ${others}. Deleting it deletes ${plan.alsoEpisodes.length === 1 ? 'that episode' : 'those episodes'} too.`,
            confirmLabel: 'Delete files',
            danger: true
          }
        : {
            title: `Delete downloaded file${plan.paths.length > 1 ? 's' : ''} for episode ${episode}?`,
            detail: 'This does not remove the anime from your list.',
            confirmLabel: 'Delete',
            danger: true
          }
    )
    if (!confirmed) return
    await carryOutRemoval(card, plan, { episode, label: `Episode ${episode} removed.` })
  }

  async function handleEpisodeChange (card, nextEpisode) {
    const liveCard = (card?.media?.id != null ? cardById.get(card.media.id) : null) || card
    const media = liveCard?.media
    if (!media?.mediaListEntry || media.unlinked || !Number.isFinite(nextEpisode)) return false
    const total = liveCard.total || media.episodes || 0
    const taken = steppedEntry(media.mediaListEntry, nextEpisode, total, preCompletedByMedia.get(media.id))
    const undoes = taken.undoes || null
    const stepFrom = (entry) => undoes ? taken : steppedEntry(entry, nextEpisode, total)
    const saveStatus = activeStatus
    const saveAccountKey = currentAccountKey()
    savingEntries.set(media.id, (savingEntries.get(media.id) || 0) + 1)
    try {
      // A rewatch that ends is counted on from the account's number, and a date is filled in only where the account has none.
      const basis = undoes
        ? { entry: media.mediaListEntry, dates: undoneDates(undoes, media.mediaListEntry) }
        : await Helper.changeBasis(media, (entry) => stepFrom(entry || media.mediaListEntry).status, { ask: taken.repeat != null })
      const from = basis.entry || media.mediaListEntry
      const prevStatus = from.status || 'CURRENT'
      const { status, repeat, before: nextPreCompleted = null } = stepFrom(from)
      const variables = {
        id: media.id,
        idMal: media.idMal,
        // The rating is not changed here, nor the status or the rewatch count unless the show ended: left out, the list keeps its own.
        ...(status !== prevStatus ? { status } : {}),
        episode: nextEpisode,
        ...(repeat != null ? { repeat } : {}),
        lists: media.mediaListEntry.customLists?.filter(list => list.enabled).map(list => list.name) || [],
        ...basis.dates
      }
      // A rewatch taken back is the same rewatch, not a new one: a new one clears the show's saved playback positions.
      const res = await Helper.entry(undoes ? { ...media, mediaListEntry: undoes } : media, variables)
      const entry = (res && !res.errors?.length && !res.error && res.refusedBySite !== true) ? res?.data?.SaveMediaListEntry : null
      if (!entry) {
        toast.error('Your progress was not saved', {
          description: anilistClient.title(media),
          duration: 5000
        })
        if (selectedOptimistic?.mediaId === media.id) selectedOptimistic = null
        return false
      }
      Helper.syncLinkedProfiles(media, { ...variables, status }, { rewatchTakenBack: undoes?.status === 'REPEATING', takenBack: undoes && !undoes.completedAt?.year ? media.mediaListEntry.completedAt : null }).catch(() => {})
      if (nextPreCompleted) preCompletedByMedia.set(media.id, nextPreCompleted)
      else if (undoes) preCompletedByMedia.delete(media.id)
      // Patch the latest shared cache if this page already left or unmounted so a stale instance never overwrites newer entries.
      const mediaId = media.id
      const sameAccount = currentAccountKey() === saveAccountKey
      const baseLists = (destroyed || hasLeftPage) && !listSource && sameAccount ? (getCachedLibraryLists(saveAccountKey) || lists) : lists
      const patchedLists = Object.fromEntries(
        Object.entries(baseLists).map(([key, mediaList]) => [
          key,
          (mediaList || []).map(item =>
            item.id === mediaId
              ? { ...item, mediaListEntry: { ...mergeSavedEntry(item.mediaListEntry, entry), progress: entry.progress ?? nextEpisode } }
              : item
          )
        ])
      )
      const cacheLists = rebalanceLibraryListsByStatus(patchedLists)
      const effectiveStatus = entry.status || status
      const statusChanged = effectiveStatus !== prevStatus
        || Object.entries(patchedLists).some(([k, list]) => k !== effectiveStatus && (list || []).some((item) => item.id === mediaId))
      if (!listSource && sameAccount) setCachedLibraryLists(cacheLists, saveAccountKey)
      if (destroyed || !sameAccount) return true
      // Invalidate any earlier in-flight refreshLists() so background hydration never overwrites this inline progress save.
      refreshSeq++
      loadingLists = false
      // Keep the active list row in place while bumping +/- so cards do not jump or vanish under the finger.
      const canPin = saveStatus === activeStatus && filteredCards.some((c) => c.media.id === mediaId)
      if (canPin) {
        pinOrder(filteredCards.map((c) => c.media.id))
        lists = patchedLists
        if (statusChanged) pendingRebucket = true
      } else {
        lists = cacheLists
      }
      if (selectedOptimistic?.mediaId === mediaId && selectedOptimistic.watched === nextEpisode) selectedOptimistic = null
      return true
    } catch (err) {
      console.error('progress update failed', err)
      toast.error('Your progress was not saved', {
        raw: err,
        description: 'Try again in a moment.',
        duration: 5000
      })
      if (selectedOptimistic?.mediaId === media.id) selectedOptimistic = null
      return false
    } finally {
      const running = savingEntries.get(media.id) - 1
      if (running > 0) savingEntries.set(media.id, running)
      else savingEntries.delete(media.id)
      takeHeldEntries()
    }
  }
  // A window the panel opens (Details, the release picker, Fix the search) goes over it: the panel steps back under the windows' layer
  // while one is open, and the remote's arrows stay in that window (review of 3 Dec).
  $: windowOver = Object.keys($modal || {}).length > 0 || $overridesPanelOpen

  let lastRandomMediaId = null
  function pickRandomAnime () {
    const pool = filteredCards.filter((c) => !c.media?.unlinked)
    if (!pool.length) {
      toast.message('No anime in this tab to pick from.')
      return
    }
    const candidates = pool.length > 1
      ? pool.filter((c) => c.media.id !== lastRandomMediaId)
      : pool
    const picked = candidates[Math.floor(Math.random() * candidates.length)] || pool[0]
    if (!picked?.media) return
    lastRandomMediaId = picked.media.id
    if (!narrow) {
      selectedMediaId = picked.media.id
      selectedOptimistic = null
    }
    modal.open(modal.ANIME_DETAILS, picked.media)
    toast.success(`Random pick: ${anilistClient.title(picked.media)}`, { duration: 4_000 })
  }
</script>

<svelte:window on:keydown={onPanelKey} />
<!-- no-size: a TV's list has one column fewer (owner rule R528, review of 4 Dec). -->
<div class='root library-page bg-dark d-flex flex-column h-full w-full overflow-hidden' class:no-size={SUPPORTS.isTV}>
  {#if $phoneLayout}
    <!-- Native mobile Library header: title (+ filtered count only), 3 predictable actions when loaded, persistent tabs & search. -->
    <header class='m-header flex-shrink-0'>
      <div class='m-top-row'>
        <div class='m-title-wrap'>
          <h2 class='m-heading'>Library</h2>
          {#if canAccessLibrary() && !loadingLists && !listsError && hasAnyFilter && !selectMode}
            <span class='m-count'>{filteredCards.length} / {tabCards.length}</span>
          {/if}
        </div>
        {#if canAccessLibrary() && !loadingLists && !listsError && !isEmptyOnboarding}
          <div class='m-header-actions'>
            <button
              type='button'
              class='ui-btn ui-btn-quiet ui-btn-icon m-head-btn'
              class:is-active={activeFacetCount > 0 || !isDefaultSort}
              aria-label='Sort and filter'
              on:click={() => { filterSheetOpen = true }}
            >
              <SlidersHorizontal size='17' strokeWidth='2.1' />
              {#if activeFacetCount > 0}
                <span class='m-head-badge position-absolute'>{activeFacetCount}</span>
              {/if}
            </button>
            <button
              type='button'
              class='ui-btn ui-btn-quiet ui-btn-icon m-head-btn'
              aria-label='Downloads'
              on:click={() => { drawerRequest.value = {} }}
            >
              <Download size='17' strokeWidth='2.1' />
            </button>
            <button
              type='button'
              class='ui-btn ui-btn-quiet ui-btn-icon m-head-btn'
              aria-label='More library actions'
              on:click={() => { moreSheetOpen = true }}
            >
              <MoreVertical size='17' strokeWidth='2.1' />
            </button>
          </div>
        {/if}
      </div>

      {#if canAccessLibrary() && !isEmptyOnboarding}
        <div class='m-search-row'>
          <div class='m-search-box' class:is-disabled={loadingLists || !!listsError} on:pointerdown={(e) => { if (e.target === e.currentTarget && !loadingLists && !listsError) searchInputEl?.focus?.() }}>
            <Search size='16' strokeWidth='2.2' class='m-search-icon' />
            <input
              bind:this={searchInputEl}
              type='search'
              class='m-search-input'
              aria-label='Filter by title or note'
              autocomplete='off'
              spellcheck='false'
              data-option='search'
              disabled={loadingLists || !!listsError}
              placeholder='Filter by title or note'
              bind:value={searchText}
              on:input={() => thawOrder()}
            />
            {#if searchText && !loadingLists && !listsError}
              <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon m-search-clear' aria-label='Clear search' on:click|stopPropagation={() => { thawOrder(); searchText = '' }}>
                <X size='15' strokeWidth='2.4' />
              </button>
            {/if}
          </div>
        </div>

        <div class='m-tabs-row'>
          <StatusTabs {buckets} active={activeStatus} disabled={loadingLists || !!listsError} onSelect={selectStatus} />
        </div>
      {/if}
    </header>
  {:else}
    <!-- Desktop and TV single-row toolbar: title, status tabs, inline sort + high-frequency toggles, Filters popover trigger, search, random, and refresh. -->
    <div class='toolbar w-full status-transition px-20 pb-10 flex-shrink-0 d-flex align-items-center' class:pt-28px={!SUPPORTS.isAndroid && !SUPPORTS.isWebOS && !$status.match(/offline/i)} class:pt-15={SUPPORTS.isAndroid || SUPPORTS.isWebOS || $status.match(/offline/i)}>
      <h2 class='m-0 font-weight-bold font-size-24 flex-shrink-0 lib-heading'>Library</h2>
      {#if canAccessLibrary() && !isEmptyOnboarding}
        <div class='tabs-slot flex-1 mw-0'>
          {#if !loadingLists && !listsError}
            <StatusTabs {buckets} active={activeStatus} onSelect={selectStatus} />
          {/if}
        </div>
        {#if !loadingLists && !listsError}
          <div class='lib-inline-filters d-flex align-items-center flex-shrink-0'>
            <div class='d-flex align-items-center facet-sort-group'>
              <SelectMenu
                variant='control'
                class='control bg-dark-light facet-select lib-sort-select'
                label='Sort'
                options={sortChoices}
                value={sortKey}
                on:change={(e) => selectSortKey(/** @type {SortKey} */ (e.detail))}
              />
              <button
                type='button'
                class='ui-btn ui-btn-quiet ui-btn-icon flex-shrink-0 lib-toolbar-btn lib-dir-btn'
                aria-label={`Reverse sort direction (${sortDirectionLabel(sortKey, sortAsc)})`}
                title={sortDirectionLabel(sortKey, sortAsc)}
                on:click={toggleSortDir}
              >
                <ArrowUpDown size='1.45rem' />
              </button>
            </div>

            {#if activeStatus === 'CURRENT'}
              <button
                type='button'
                class='ui-tab avail-tab'
                class:active={isContinueWatchingActive}
                aria-pressed={isContinueWatchingActive}
                title='Shows with episodes left that are not currently airing'
                on:click={toggleContinueWatching}
              >Continue Watching</button>
            {:else if showInlineBehindToggle}
              <button
                type='button'
                class='ui-tab avail-tab'
                class:active={behindOnly}
                aria-pressed={behindOnly}
                on:click={toggleBehindOnly}
              >Episodes left</button>
            {/if}

            {#if !SUPPORTS.isTV}
              <button
                type='button'
                class='ui-tab avail-tab'
                class:active={availability !== 'all'}
                aria-pressed={availability !== 'all'}
                title={availability === 'not_downloaded' ? 'Showing not downloaded (click to clear)' : 'Show downloaded shows only'}
                on:click={toggleDownloadedQuick}
              >{availability === 'not_downloaded' ? 'Not downloaded' : 'Downloaded'}</button>
            {:else if $remoteServerEnabled}
              <button
                type='button'
                class='ui-tab avail-tab'
                class:active={deviceFilter === 'remote'}
                aria-pressed={deviceFilter === 'remote'}
                title={`Show only anime with files saved on ${$remoteServerLabel || 'PC'}`}
                on:click={toggleRemoteDeviceQuick}
              >{$remoteServerLabel || 'PC'}</button>
            {/if}

            <button
              type='button'
              bind:this={filterBtnEl}
              class='ui-btn ui-btn-quiet flex-shrink-0 lib-toolbar-btn lib-filter-btn'
              class:is-open={filtersBarOpen || desktopSecondaryCount > 0}
              aria-expanded={filtersBarOpen}
              aria-haspopup='dialog'
              title='More filters (format, genre, year, notes)'
              on:click={toggleDesktopFilters}
            >
              <SlidersHorizontal size='1.45rem' />
              <span>Filters</span>
              {#if desktopSecondaryCount > 0}
                <span class='lib-filter-count'>{desktopSecondaryCount}</span>
              {/if}
            </button>
          </div>
        {/if}
        <div class='d-flex align-items-center flex-shrink-0 toolbar-actions'>
          <div class='input-group filter-input flex-shrink-0'>
            <Search size='1.55rem' strokeWidth='2.3' class='position-absolute z-10 lib-search-icon pointer-events-none' />
            <input
              type='search'
              class='ui-input lib-search-input text-truncate'
              autocomplete='off'
              spellcheck='false'
              data-option='search'
              disabled={loadingLists || !!listsError}
              placeholder='Filter by title or note'
              bind:value={searchText}
              on:input={() => thawOrder()} />
          </div>
          <button
            type='button'
            class='ui-btn ui-btn-quiet ui-btn-icon flex-shrink-0 lib-toolbar-btn lib-random-btn'
            aria-label='Pick a random anime from this tab'
            title='Pick a random anime from this tab'
            disabled={!filteredCards.length}
            on:click={pickRandomAnime}
          >
            <Shuffle size='1.5rem' />
          </button>
          <button
            type='button'
            class='ui-btn ui-btn-quiet ui-btn-icon flex-shrink-0 lib-toolbar-btn lib-refresh-btn'
            aria-label='Refresh library'
            title='Refresh library'
            disabled={!SUPPORTS.isTV && (refreshing || loadingLists)}
            aria-disabled={refreshing || loadingLists}
            on:click={handleRefresh}
          >
            {#if refreshing}
              <Spinner size='1.55rem' />
            {:else}
              <RefreshCw size='1.55rem' />
            {/if}
          </button>
        </div>
      {/if}
    </div>

    {#if filtersBarOpen && filterBtnEl && !isEmptyOnboarding && canAccessLibrary() && !loadingLists && !listsError}
      <div
        bind:this={filterPopoverEl}
        class='lib-filter-popover'
        role='dialog'
        aria-label='Library filters'
        use:popover={{ anchor: filterBtnEl, close: closeDesktopFilters, gap: 6, margin: 12 }}
        transition:popoverPop|local={{ duration: 150 }}
      >
        <div class='lib-pop-section'>
          <div class='lib-pop-label'>Progress</div>
          <div class='lib-pop-grid-2'>
            <button
              type='button'
              class='ui-tab avail-tab w-full'
              class:active={behindOnly}
              aria-pressed={behindOnly}
              on:click={toggleBehindOnly}
            >Episodes left</button>
            <button
              type='button'
              class='ui-tab avail-tab w-full'
              class:active={finishedOnly}
              aria-pressed={finishedOnly}
              on:click={toggleFinishedOnly}
            >Not airing</button>
          </div>
        </div>

        {#if $remoteServerEnabled}
          <div class='lib-pop-section'>
            <div class='lib-pop-label'>Device with files</div>
            <div class='ui-seg avail-tabs flex-nowrap w-full' role='group' aria-label='Device with files'>
              <button
                type='button'
                class='ui-seg-btn avail-seg-btn flex-1'
                class:active={deviceFilter === 'all'}
                aria-pressed={deviceFilter === 'all'}
                on:click={() => chooseDeviceFilter('all')}
              >All</button>
              {#if !SUPPORTS.isTV}
                <button
                  type='button'
                  class='ui-seg-btn avail-seg-btn flex-1'
                  class:active={deviceFilter === 'this_device'}
                  aria-pressed={deviceFilter === 'this_device'}
                  on:click={() => chooseDeviceFilter('this_device')}
                >This device</button>
              {/if}
              <button
                type='button'
                class='ui-seg-btn avail-seg-btn flex-1 text-truncate'
                class:active={deviceFilter === 'remote'}
                aria-pressed={deviceFilter === 'remote'}
                on:click={() => chooseDeviceFilter('remote')}
              ><span class='d-block text-truncate' use:cutText>{$remoteServerLabel || 'PC'}</span></button>
            </div>
          </div>
        {/if}

        {#if !SUPPORTS.isTV}
          <div class='lib-pop-section'>
            <div class='lib-pop-label'>Downloads</div>
            <div class='ui-seg avail-tabs flex-nowrap w-full' role='group' aria-label='Availability'>
              {#each AVAILABILITY_CHOICES as tab (tab.id)}
                <button
                  type='button'
                  class='ui-seg-btn avail-seg-btn flex-1'
                  class:active={availability === tab.id}
                  aria-pressed={availability === tab.id}
                  on:click={() => chooseAvailability(/** @type {'all' | 'downloaded' | 'not_downloaded'} */ (tab.id))}
                >{tab.label}</button>
              {/each}
            </div>
            {#if isOfflineCacheSupported() && offlineMediaIds.size > 0}
              <button
                type='button'
                class='ui-btn ui-btn-sm lib-offline-btn mt-10 w-full'
                class:ui-btn-primary={offlineOnly}
                class:ui-btn-quiet={!offlineOnly}
                aria-pressed={offlineOnly}
                on:click={toggleOfflineOnly}
              >
                Saved on this device ({offlineList.length} episode{offlineList.length === 1 ? '' : 's'})
              </button>
            {/if}
          </div>
        {/if}

        {#if facetOptions.formats.length > 1 || facetOptions.genres.length > 0 || facetOptions.years.length > 1}
          <div class='lib-pop-section'>
            <div class='lib-pop-label'>Refine</div>
            <div class='lib-pop-selects'>
              {#if facetOptions.formats.length > 1}
                <div class:lib-pop-span-2={facetOptions.genres.length > 0 && facetOptions.years.length > 1}>
                  <SelectMenu
                    variant='control'
                    class='control bg-dark-light facet-select w-full'
                    label='Format'
                    placeholder='All formats'
                    options={[{ value: '', label: 'All formats', empty: true }, ...facetOptions.formats.map((f) => ({ value: f, label: formatMap[f] || f }))]}
                    bind:value={formatFilter}
                    on:change={() => thawOrder()}
                  />
                </div>
              {/if}
              {#if facetOptions.genres.length}
                <SelectMenu
                  variant='control'
                  class='control bg-dark-light facet-select w-full'
                  label='Genre'
                  placeholder='All genres'
                  searchable
                  searchPlaceholder='Search genres…'
                  options={[{ value: '', label: 'All genres', empty: true }, ...facetOptions.genres.map((g) => ({ value: g, label: g }))]}
                  bind:value={genreFilter}
                  on:change={() => thawOrder()}
                />
              {/if}
              {#if facetOptions.years.length > 1}
                <SelectMenu
                  variant='control'
                  class='control bg-dark-light facet-select w-full'
                  label='Year'
                  placeholder='All years'
                  searchable
                  searchPlaceholder='Search years…'
                  options={[{ value: '', label: 'All years', empty: true }, ...facetOptions.years.map((y) => ({ value: String(y), label: String(y) }))]}
                  bind:value={yearFilter}
                  on:change={() => thawOrder()}
                />
              {/if}
            </div>
          </div>
        {/if}

        {#if tabHasNotes}
          <div class='lib-pop-section'>
            <div class='lib-pop-label'>Notes</div>
            <NoteFilterChips
              items={noteChips}
              showHasNote={true}
              showNoNote={true}
              activeFilter={noteFilter}
              className='lib-pop-notes'
              onSelect={(f) => { if (f === 'all') { thawOrder(); noteFilter = 'all' } else chooseNoteFilter(f) }}
            />
          </div>
        {/if}

        <div class='lib-pop-foot'>
          <button
            type='button'
            class='ui-btn ui-btn-quiet lib-pop-foot-btn'
            disabled={!hasAnyFilter && isDefaultSort}
            on:click={() => { clearAllFilters(); resetSortToTabDefault() }}
          >
            <span>Reset</span>
          </button>
          <button type='button' class='ui-btn ui-btn-primary lib-pop-foot-btn' on:click={() => closeDesktopFilters()}>
            <span>Done</span>
          </button>
        </div>
      </div>
    {/if}
  {/if}

  <div class='content m-0 flex-1 overflow-hidden px-20 pb-20 d-flex flex-column min-h-0'>
    {#if canAccessLibrary() && !SUPPORTS.isAndroid && !SUPPORTS.isTV && usesTemporaryFolder($appSettings)}
      <!-- No download folder chosen (desktop only, when viewing library): say where downloads go, that it is temporary, and offer the choice. -->
      <div class='temp-folder d-flex align-items-center justify-content-start flex-wrap text-muted font-size-13 mb-10'>
        <span>Downloads go to a temporary folder{#if $temporaryFolder}&nbsp;(<span class='text-white'>{$temporaryFolder}</span>){/if}. Files there can be cleared by your system.</span>
        <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm temp-folder-btn' on:click={pickDownloadFolder}>Choose folder</button>
      </div>
    {/if}
    {#if !canAccessLibrary()}
      <div class='lib-empty-onboarding flex-1 d-flex flex-column align-items-center justify-content-center text-muted py-20 text-center'>
        <div class='lib-empty-onboarding-title'>Local library</div>
        <div class='lib-empty-onboarding-sub'>Add shows from Home or Search, or sign in to sync with AniList or MyAnimeList.</div>
        <div class='lib-empty-onboarding-actions'>
          <button type='button' class='ui-btn ui-btn-primary lib-empty-onboarding-primary' on:click={() => page.navigateTo(page.SEARCH)}>Browse anime</button>
          <button type='button' class='ui-btn ui-btn-quiet lib-empty-onboarding-secondary' on:click={() => modal.open(modal.PROFILE)}>Sign in</button>
        </div>
      </div>
    {:else if loadingLists}
      {#if $phoneLayout}
        <div class='m-card-list' aria-busy='true' aria-label='Loading your library'>
          {#each [0, 1, 2, 3, 4] as idx (idx)}
            <div class='m-skeleton-card' aria-hidden='true'>
              <div class='m-skel-poster skeloader'></div>
              <div class='m-skel-body'>
                <div class='m-skel-head'>
                  <div class='m-skel-title skeloader' style='width: {[74, 58, 82, 66, 70][idx]}%'></div>
                  <div class='m-skel-more skeloader'></div>
                </div>
                <div class='m-skel-meta skeloader' style='width: {[52, 44, 58, 48, 46][idx]}%'></div>
                <div class='m-skel-progress'>
                  <div class='m-skel-bars'>
                    <div class='m-skel-lane-main skeloader'></div>
                    <div class='m-skel-lane-disk skeloader'></div>
                  </div>
                  <div class='m-skel-ep-num skeloader'></div>
                </div>
                <div class='m-skel-actions'>
                  <div class='m-skel-btn skeloader'></div>
                  <div class='m-skel-stepper'>
                    <div class='m-skel-step skeloader'></div>
                    <div class='m-skel-step skeloader'></div>
                  </div>
                </div>
              </div>
            </div>
          {/each}
        </div>
      {:else}
        <div class='library-split flex-1 min-h-0 d-flex' aria-busy='true' aria-label='Loading your library'>
          <div class='list-pane flex-1 min-h-0 d-flex flex-column overflow-hidden'>
            <div class='list-scroll overflow-y-auto flex-1 min-h-0'>
              <div class='library-list w-full'>
                <div class='library-head' role='row'>
                  {#each VISIBLE_COLUMNS as column (column.key)}
                    <div class='head-cell col-{column.key}'>
                      <span class='sort-btn sk-sort-head sort-{column.align}'>{column.label}</span>
                    </div>
                  {/each}
                </div>
                {#each Array.from({ length: 10 }) as _, idx (idx)}
                  <LibraryRowSk index={idx} />
                {/each}
              </div>
            </div>
          </div>
        </div>
      {/if}
    {:else if listsError}
      <div class='lib-empty-filter text-muted py-20 text-center'>
        <div class='mb-15'>Couldn’t load your anime list. Check your connection and try again.</div>
        <button
          type='button'
          bind:this={tryAgainBtnEl}
          class='ui-btn ui-btn-quiet ui-btn-sm lib-empty-btn'
          on:click={() => refreshLists(true)}>Try again</button>
      </div>
    {:else if isEmptyOnboarding}
      <div class='lib-empty-onboarding text-muted py-20 text-center flex-1 d-flex flex-column align-items-center justify-content-center'>
        <div class='lib-empty-onboarding-title'>Your library is empty</div>
        <div class='lib-empty-onboarding-sub'>Add shows from Home or Search, or sign in to sync a list.</div>
        <div class='lib-empty-onboarding-actions'>
          <button type='button' bind:this={onboardingPrimaryEl} class='ui-btn ui-btn-primary lib-empty-onboarding-primary' on:click={() => page.navigateTo(page.SEARCH)}>Browse anime</button>
          <button type='button' class='ui-btn ui-btn-quiet lib-empty-onboarding-secondary' on:click={() => modal.open(modal.PROFILE)}>Sign in</button>
        </div>
      </div>
    {:else}
      <!-- Phone active filter chips above empty/list states so chips remain removable even at zero results. -->
      {#if $phoneLayout && activeFilterChips.length > 0}
        <div class='active-chips d-flex align-items-center flex-shrink-0 m-top-chips' role='region' aria-label='Active filters' transition:smoothSlide|local={{ duration: 160 }}>
          {#each activeFilterChips as chip (chip.id)}
            <button data-focus-tier='pill' type='button' class='ui-chip active active-chip' on:click={chip.clear}>
              <span>{chip.label}</span>
              <X size='13' strokeWidth='2.4' />
            </button>
          {/each}
          {#if activeFilterChips.length >= 2}
            <button type='button' class='ui-btn ui-btn-ghost ui-btn-sm active-chip-clear' on:click={() => { clearAllFilters(); resetSortToTabDefault() }}>Clear all</button>
          {/if}
        </div>
      {/if}

      <!-- TV active secondary chips (TV has no storage line, so only appears when a secondary popover filter is active). -->
      {#if SUPPORTS.isTV && desktopSecondaryChips.length > 0}
        <div class='active-chips d-flex align-items-center flex-shrink-0 mb-10' role='region' aria-label='Active filters' transition:smoothSlide|local={{ duration: 160 }}>
          {#each desktopSecondaryChips as chip (chip.id)}
            <button data-focus-tier='pill' type='button' class='ui-chip active active-chip' on:click={chip.clear}>
              <span>{chip.label}</span>
              <X size='13' strokeWidth='2.4' />
            </button>
          {/each}
          {#if desktopSecondaryChips.length >= 2}
            <button type='button' class='ui-btn ui-btn-ghost ui-btn-sm active-chip-clear' on:click={() => { clearAllFilters(); resetSortToTabDefault() }}>Clear all</button>
          {/if}
        </div>
      {/if}

      <!-- Phone select-mode bar (replaces desktop storage line on phone; Downloads & Select live in header/More sheet outside select mode). -->
      {#if $phoneLayout && selectMode}
        <div class='m-select-bar flex-shrink-0' bind:this={storageLine} transition:smoothSlide|local={{ duration: 170 }}>
          <span class='m-select-summary'>{checked.size} {checked.size === 1 ? 'show' : 'shows'} · {formatBytes(checkedBytes)}</span>
          <div class='m-select-actions'>
            <button type='button' class='ui-btn ui-btn-quiet m-select-btn' disabled={!watchedFinishedCount} on:click={selectWatchedFinished}>Watched &amp; finished</button>
            <button type='button' class='ui-btn ui-btn-danger m-select-btn' disabled={!checked.size} on:click={askDelete}>Delete…</button>
            <button type='button' class='ui-btn ui-btn-ghost m-select-btn' on:click={endSelect}>Cancel</button>
          </div>
        </div>
      {/if}

      <!-- Compact desktop utility strip: space on disk + any active secondary filter chips merged onto one line so we never stack extra chip/note rows. -->
      {#if !SUPPORTS.isTV && !$phoneLayout}
      <div class='storage-line d-flex align-items-center flex-wrap text-muted mb-10' bind:this={storageLine}>
        {#if selectMode}
          <span class='text-white'>{checked.size} {checked.size === 1 ? 'show' : 'shows'} · {formatBytes(checkedBytes)}</span>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' disabled={!watchedFinishedCount} on:click={selectWatchedFinished}>Select watched and finished</button>
          <button type='button' class='ui-btn ui-btn-danger ui-btn-sm delete-action-btn' disabled={!checked.size} on:click={askDelete}>Delete files…</button>
          <button type='button' class='ui-btn ui-btn-ghost ui-btn-sm text-muted' on:click={endSelect}>Cancel</button>
        {:else}
          <span>Library: {formatBytes(usedBytes)}</span>
          {#each drives as drive (drive.drive)}
            <!-- svelte-ignore a11y-no-noninteractive-tabindex -->
            <span class='drive' tabindex='0' data-tip-own-click use:hoverTip={`Library ${formatBytes(drive.library)} · other files ${formatBytes(Math.max(0, drive.total - drive.free - drive.library))} · free ${formatBytes(drive.free)}`}>
              <span class='drive-bar' aria-hidden='true'><span class='drive-lib' style='width: {Math.min(100, (drive.library / drive.total) * 100)}%'></span><span class='drive-other' style='width: {Math.max(0, Math.min(100, ((drive.total - drive.free - drive.library) / drive.total) * 100))}%'></span></span>
              <span class='drive-text'>Free on {drive.drive.replace(/\\$/, '')} {formatBytes(drive.free)} of {formatBytes(drive.total)}</span>
            </span>
          {/each}
          {#if otherBytes > 0}
            <button
              type='button'
              class='ui-btn ui-btn-ghost ui-btn-sm text-muted other-link'
              title='Downloads not tied to a show in your Library (unfinished, paused, or not on your list).'
              on:click={() => { drawerRequest.value = { sort: 'size' } }}
            >Other downloads: {formatBytes(otherBytes)}</button>
          {/if}
          <!-- The files the viewer placed under a show themselves ("Wrong show…"), with the way back for each. -->
          <PlacedFiles />
          {#if usedBytes > 0}
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm select-btn' on:click={startSelect}>Select</button>
          {/if}
          {#if desktopSecondaryChips.length > 0}
            <div class='active-chips lib-inline-chips d-flex align-items-center ml-auto' role='region' aria-label='Active filters'>
              {#each desktopSecondaryChips as chip (chip.id)}
                <button data-focus-tier='pill' type='button' class='ui-chip active active-chip' on:click={chip.clear}>
                  <span>{chip.label}</span>
                  <X size='12' strokeWidth='2.4' />
                </button>
              {/each}
              {#if desktopSecondaryChips.length >= 2}
                <button type='button' class='ui-btn ui-btn-ghost ui-btn-sm active-chip-clear' on:click={() => { clearAllFilters(); resetSortToTabDefault() }}>Clear all</button>
              {/if}
            </div>
          {/if}
        {/if}
      </div>
      {/if}
      <div class='library-split flex-1 min-h-0 d-flex'>
        <!-- The torrent modal's Raw list table on desktop/TV; dedicated mobile card stream on phone. -->
        <div class='list-pane flex-1 min-h-0 d-flex flex-column overflow-hidden'>
          {#if !filteredCards.length}
            {#if $phoneLayout && selectMode}
              <div class='lib-empty-filter text-muted py-20 text-center'>
                {#if hasAnyFilter}
                  <div class='mb-10'>No downloaded shows match your filters.</div>
                  <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm lib-empty-btn' on:click={clearAllFilters}>Reset filters</button>
                {:else}
                  <div class='mb-10'>No downloaded shows in {Helper.statusName[activeStatus] || activeStatus}.</div>
                  <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm lib-empty-btn' on:click={endSelect}>Done</button>
                {/if}
              </div>
            {:else if hasAnyFilter}
              {#if !$phoneLayout}
                <div class='library-list w-full flex-shrink-0'>
                  <div class='library-head' role='row'>
                    {#each VISIBLE_COLUMNS as column (column.key)}
                      <div class='head-cell col-{column.key}' class:sorted={sortKey === column.key} class:with-note={column.key === 'title' && (tabHasNotes || sortKey === 'note')}>
                        <button data-focus-tier='pill' type='button' class='sort-btn sort-{column.align}' on:click={() => setSort(column.key)}>
                          <span>{column.label}</span>
                          {#if sortKey === column.key}
                            {#if sortAsc}<ChevronUp size='1.4rem' />{:else}<ChevronDown size='1.4rem' />{/if}
                          {/if}
                        </button>
                        {#if column.key === 'title' && (tabHasNotes || sortKey === 'note')}
                          <button data-focus-tier='pill' type='button' class='sort-btn sort-note' class:active={sortKey === 'note'} on:click={() => setSort('note')}>
                            <span>Note</span>
                            {#if sortKey === 'note'}
                              {#if sortAsc}<ChevronUp size='1.4rem' />{:else}<ChevronDown size='1.4rem' />{/if}
                            {/if}
                          </button>
                        {/if}
                      </div>
                    {/each}
                  </div>
                </div>
              {/if}
              <div class='lib-empty-filter text-muted py-20 text-center'>
                <div class='mb-10'>{isContinueWatchingOnlyFilter ? 'You’re caught up on finished shows.' : (searchText.trim() && !activeFacetCount && !offlineOnly && noteFilter === 'all' ? 'No shows match your search.' : 'No shows match your filters.')}</div>
                <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm lib-empty-btn' on:click={clearAllFilters}>{searchText.trim() && !activeFacetCount && !offlineOnly && noteFilter === 'all' ? 'Clear search' : 'Reset filters'}</button>
              </div>
            {:else}
              <div class='lib-empty-status text-muted py-20 text-center'>
                <div class='mb-10'>Nothing in {Helper.statusName[activeStatus] || activeStatus} yet.</div>
                {#if !listSource}
                  <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm lib-empty-btn' on:click={() => page.navigateTo(page.SEARCH)}>Browse anime</button>
                {/if}
              </div>
            {/if}
          {:else if $phoneLayout}
            <div class='m-card-scroll flex-1 min-h-0 overflow-y-auto' bind:this={scrollEl}>
              {#key activeStatus}
              <div class='m-card-list'>
                {#each phoneVisibleCards as card (card.media.id)}
                  <LibraryMobileCard
                    {card}
                    {scoreFormat}
                    cardBytes={cardMeta.get(card.media.id)?.bytes}
                    offlineEpisodeSet={offlineEpisodesByMedia.get(Number(card.media.id)) || null}
                    selectable={selectMode}
                    checked={checked.has(card.media.id)}
                    {onCheck}
                    selected={card.media.id === selectedMediaId}
                    onSelect={selectCard}
                    onPlay={handlePlay}
                    onRemove={handleRemove}
                    onEpisodeChange={handleEpisodeChange}
                  />
                {/each}
                {#if phoneVisibleCards.length < filteredCards.length}
                  <div class='m-load-sentinel' use:observePhoneSentinel aria-hidden='true'></div>
                {/if}
                {#if hiddenByFiltersCount > 0 && phoneVisibleCards.length >= filteredCards.length}
                  <div class='hidden-recovery'>
                    <span>{hiddenByFiltersCount} hidden by filters</span>
                    <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm hidden-recovery-btn' on:click={clearAllFilters}>Reset filters</button>
                  </div>
                {/if}
              </div>
              {/key}
            </div>
          {:else}
            <div class='list-scroll overflow-y-auto flex-1 min-h-0' use:observeList on:scroll={onListScroll}>
              <div class='library-list w-full'>
                <div class='library-head' role='row'>
                  {#each VISIBLE_COLUMNS as column (column.key)}
                    <div class='head-cell col-{column.key}' class:sorted={sortKey === column.key} class:with-note={column.key === 'title' && (tabHasNotes || sortKey === 'note')}>
                      <button data-focus-tier='pill' type='button' class='sort-btn sort-{column.align}' on:click={() => setSort(column.key)}>
                        <span>{column.label}</span>
                        {#if sortKey === column.key}
                          {#if sortAsc}<ChevronUp size='1.4rem' />{:else}<ChevronDown size='1.4rem' />{/if}
                        {/if}
                      </button>
                      <!-- The notes have no column of their own: each row's note ends its title line, and its order button ends
                           the Title heading, right above them. -->
                      {#if column.key === 'title' && (tabHasNotes || sortKey === 'note')}
                        <button data-focus-tier='pill' type='button' class='sort-btn sort-note' class:active={sortKey === 'note'} on:click={() => setSort('note')}>
                          <span>Note</span>
                          {#if sortKey === 'note'}
                            {#if sortAsc}<ChevronUp size='1.4rem' />{:else}<ChevronDown size='1.4rem' />{/if}
                          {/if}
                        </button>
                      {/if}
                    </div>
                  {/each}
                </div>
                {#if topPad > 0}
                  <div class='virtual-spacer' style='height: {topPad}px' aria-hidden='true'></div>
                {/if}
                {#each visibleCards as card (card.media.id)}
                  <LibraryShowCard
                    {card}
                    {barWidth}
                    {scoreFormat}
                    cardBytes={cardMeta.get(card.media.id)?.bytes}
                    offlineEpisodeSet={offlineEpisodesByMedia.get(Number(card.media.id)) || null}
                    selectable={selectMode}
                    checked={checked.has(card.media.id)}
                    {onCheck}
                    selected={card.media.id === selectedMediaId}
                    onSelect={selectCard}
                    onRemove={handleRemove}
                    onEpisodeChange={handleEpisodeChange}
                  />
                {/each}
                {#if bottomPad > 0}
                  <div class='virtual-spacer' style='height: {bottomPad}px' aria-hidden='true'></div>
                {/if}
                {#if hiddenByFiltersCount > 0}
                  <div class='hidden-recovery'>
                    <span>{hiddenByFiltersCount} hidden by filters</span>
                    <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm hidden-recovery-btn' on:click={clearAllFilters}>Reset filters</button>
                  </div>
                {/if}
              </div>
            </div>
          {/if}
        </div>

        {#if !narrow}
          <div class='details-pane flex-shrink-0 min-h-0 d-flex flex-column overflow-hidden'>
            <LibraryDetailsPanel
              card={selectedCard}
              {scoreFormat}
              offlineEpisodeSet={selectedCard ? (offlineEpisodesByMedia.get(Number(selectedCard.media.id)) || null) : null}
              onPlay={handlePlay}
              onDownload={handleDownload}
              onRemove={handleRemove}
              onRemoveEpisode={handleRemoveEpisode}
              isListed={isListed}
            />
          </div>
        {/if}
      </div>
    {/if}
  </div>

  {#if $phoneLayout}
    <BottomSheet open={filterSheetOpen && !hasLeftPage && $page === ownPage} title='Sort and filter' onClose={() => { filterSheetOpen = false }}>
      <div class='m-sheet-section'>
        <div class='m-sheet-section-head'>
          <span class='m-sheet-label'>Sort by</span>
          <div class='m-sheet-head-actions'>
            <button type='button' class='ui-btn ui-btn-quiet m-dir-btn' on:click={toggleSortDir}>
              <ArrowUpDown size='13' strokeWidth='2.2' />
              <span>{sortDirectionLabel(sortKey, sortAsc)}</span>
            </button>
          </div>
        </div>
        <div class='m-chip-grid-2'>
          {#each sortChoices as opt (opt.value)}
            <button
              type='button'
              class='m-sheet-chip'
              class:active={sortKey === opt.value}
              aria-pressed={sortKey === opt.value}
              on:click={() => selectSortKey(opt.value)}
            >
              <span class='m-sheet-chip-label'>{opt.label}</span>
            </button>
          {/each}
        </div>
      </div>

      <div class='m-sheet-section'>
        <div class='m-sheet-section-head'>
          <span class='m-sheet-label'>Progress</span>
        </div>
        <div class='m-chip-grid-2'>
          {#if activeStatus === 'CURRENT'}
            <button
              type='button'
              class='m-sheet-chip m-sheet-span-2'
              class:active={isContinueWatchingActive}
              aria-pressed={isContinueWatchingActive}
              on:click={toggleContinueWatching}
            >
              <span class='m-sheet-chip-label'>Continue Watching</span>
            </button>
          {/if}
          <button
            type='button'
            class='m-sheet-chip'
            class:active={behindOnly}
            aria-pressed={behindOnly}
            on:click={toggleBehindOnly}
          >
            <span class='m-sheet-chip-label'>Episodes left</span>
          </button>
          <button
            type='button'
            class='m-sheet-chip'
            class:active={finishedOnly}
            aria-pressed={finishedOnly}
            on:click={toggleFinishedOnly}
          >
            <span class='m-sheet-chip-label'>Not airing</span>
          </button>
        </div>
      </div>

      {#if $remoteServerEnabled}
        <div class='m-sheet-section'>
          <div class='m-sheet-section-head'>
            <span class='m-sheet-label'>Device with files</span>
          </div>
          <div class='m-chip-grid-2'>
            <button
              type='button'
              class='m-sheet-chip m-sheet-span-2'
              class:active={deviceFilter === 'all'}
              aria-pressed={deviceFilter === 'all'}
              on:click={() => chooseDeviceFilter('all')}
            >
              <span class='m-sheet-chip-label'>All devices</span>
            </button>
            <button
              type='button'
              class='m-sheet-chip'
              class:active={deviceFilter === 'this_device'}
              aria-pressed={deviceFilter === 'this_device'}
              on:click={() => chooseDeviceFilter('this_device')}
            >
              <span class='m-sheet-chip-label'>This device</span>
            </button>
            <button
              type='button'
              class='m-sheet-chip'
              class:active={deviceFilter === 'remote'}
              aria-pressed={deviceFilter === 'remote'}
              on:click={() => chooseDeviceFilter('remote')}
            >
              <span class='m-sheet-chip-label text-truncate' use:cutText>{$remoteServerLabel || 'PC'}</span>
            </button>
          </div>
        </div>
      {/if}

      <div class='m-sheet-section'>
        <div class='m-sheet-section-head'>
          <span class='m-sheet-label'>Downloads</span>
        </div>
        <div class='m-chip-grid-2'>
          {#each AVAILABILITY_CHOICES as tab (tab.id)}
            <button
              type='button'
              class='m-sheet-chip'
              class:m-sheet-span-2={tab.id === 'all'}
              class:active={availability === tab.id}
              aria-pressed={availability === tab.id}
              on:click={() => chooseAvailability(/** @type {'all' | 'downloaded' | 'not_downloaded'} */ (tab.id))}
            >
              <span class='m-sheet-chip-label'>{tab.label}</span>
            </button>
          {/each}
        </div>
        {#if isOfflineCacheSupported() && offlineMediaIds.size > 0}
          <button
            type='button'
            class='m-sheet-chip m-sheet-full mt-8'
            class:active={offlineOnly}
            aria-pressed={offlineOnly}
            on:click={toggleOfflineOnly}
          >
            <span class='m-sheet-chip-label'>Saved on this device ({offlineList.length} episode{offlineList.length === 1 ? '' : 's'})</span>
          </button>
        {/if}
      </div>

      {#if tabHasNotes}
        <div class='m-sheet-section'>
          <div class='m-sheet-section-head'>
            <span class='m-sheet-label'>Notes</span>
          </div>
          <NoteFilterChips
            variant='sheet'
            items={noteChips}
            showHasNote={true}
            showNoNote={true}
            noNoteBeforeItems={true}
            activeFilter={noteFilter}
            onSelect={(f) => { if (f === 'all') { thawOrder(); noteFilter = 'all' } else chooseNoteFilter(f) }}
          />
        </div>
      {/if}

      {#if facetOptions.formats.length > 1 || facetOptions.genres.length > 0 || facetOptions.years.length > 1}
        <div class='m-sheet-section'>
          <div class='m-sheet-section-head'>
            <span class='m-sheet-label'>Refine</span>
          </div>
          <div class='m-sheet-selects'>
            {#if facetOptions.formats.length > 1}
              <SelectMenu
                variant='control'
                class='bg-dark w-full'
                label='Format'
                placeholder='All formats'
                options={[{ value: '', label: 'All formats', empty: true }, ...facetOptions.formats.map((f) => ({ value: f, label: formatMap[f] || f }))]}
                bind:value={formatFilter}
                on:change={() => thawOrder()}
              />
            {/if}
            {#if facetOptions.genres.length > 0}
              <SelectMenu
                variant='control'
                class='bg-dark w-full'
                label='Genre'
                placeholder='All genres'
                searchable
                searchPlaceholder='Search genres…'
                options={[{ value: '', label: 'All genres', empty: true }, ...facetOptions.genres.map((g) => ({ value: g, label: g }))]}
                bind:value={genreFilter}
                on:change={() => thawOrder()}
              />
            {/if}
            {#if facetOptions.years.length > 1}
              <SelectMenu
                variant='control'
                class='bg-dark w-full'
                label='Year'
                placeholder='All years'
                searchable
                searchPlaceholder='Search years…'
                options={[{ value: '', label: 'All years', empty: true }, ...facetOptions.years.map((y) => ({ value: String(y), label: String(y) }))]}
                bind:value={yearFilter}
                on:change={() => thawOrder()}
              />
            {/if}
          </div>
        </div>
      {/if}

      <svelte:fragment slot='footer' let:close>
        <div class='m-sheet-footer-grid'>
          <button
            type='button'
            class='ui-btn ui-btn-quiet m-sheet-btn'
            disabled={activeFacetCount === 0 && isDefaultSort}
            on:click={clearSheetFilters}
          >
            Reset
          </button>
          <button type='button' class='ui-btn ui-btn-primary m-sheet-btn' on:click={close}>Done</button>
        </div>
      </svelte:fragment>
    </BottomSheet>

    <BottomSheet open={moreSheetOpen && !hasLeftPage && $page === ownPage} title='Library actions' onClose={() => { moreSheetOpen = false }}>
      <div class='m-action-sheet'>
        <button
          type='button'
          class='m-action-row'
          data-focus-tier='row'
          disabled={!filteredCards.length}
          on:click={() => { moreSheetOpen = false; tick().then(pickRandomAnime) }}
        >
          <Shuffle size='18' strokeWidth='2' />
          <span class='m-action-row-label'>Pick random anime</span>
          <span class='m-action-row-meta'>{filteredCards.length ? `${filteredCards.length} in view` : 'None in view'}</span>
        </button>
        <button
          type='button'
          class='m-action-row'
          data-focus-tier='row'
          disabled={!usedBytes}
          on:click={() => { moreSheetOpen = false; startSelect() }}
        >
          <CheckSquare size='18' strokeWidth='2' />
          <span class='m-action-row-label'>Select files to delete</span>
          <span class='m-action-row-meta'>{usedBytes ? formatBytes(usedBytes) : (offlineMediaIds.size > 0 ? ($remoteServerEnabled ? `Manage in ${$remoteServerLabel} bar` : 'Saved offline copies') : 'No local files')}</span>
        </button>
        {#if otherBytes > 0}
          <button
            type='button'
            class='m-action-row'
            data-focus-tier='row'
            on:click={() => { moreSheetOpen = false; drawerRequest.value = { sort: 'size' } }}
          >
            <HardDrive size='18' strokeWidth='2' />
            <span class='m-action-row-label'>Other downloads</span>
            <span class='m-action-row-meta'>{formatBytes(otherBytes)}</span>
          </button>
        {/if}
        <button
          type='button'
          class='m-action-row'
          data-focus-tier='row'
          disabled={refreshing || loadingLists}
          on:click={() => { moreSheetOpen = false; handleRefresh() }}
        >
          <RefreshCw size='18' strokeWidth='2' />
          <span class='m-action-row-label'>Refresh library</span>
          <span class='m-action-row-meta'>{refreshing ? 'Refreshing…' : ''}</span>
        </button>
        <div class='m-action-placed'>
          <PlacedFiles />
        </div>
      </div>
    </BottomSheet>
  {/if}

  {#if showDrawer}
    <div class='details-drawer-layer' class:under-window={windowOver} bind:this={drawerLayerEl} use:portal={!listSource}>
      <button
        type='button'
        class='drawer-scrim not-reactive'
        tabindex='-1'
        data-focus-keep-bg
        data-focus-tier='none'
        aria-label='Close details'
        in:scrimFade|global={{ duration: 200 }}
        out:scrimFade|global={{ duration: 160 }}
        on:click={(e) => { if (!closedPopover(e)) closeDetails() }}
      ></button>
      <div
        class='details-drawer'
        bind:this={drawerDialogEl}
        tabindex='-1'
        role='dialog'
        aria-modal='true'
        aria-label={selectedCard ? `${anilistClient.title(selectedCard.media)} episodes` : 'Show episodes'}
        in:drawerSlide|global={{ duration: 260, side: 'right' }}
        out:drawerSlide|global={{ duration: 200, side: 'right', out: true }}
        on:outrostart={(e) => {
          if (!showDrawer) {
            e.currentTarget.removeAttribute('aria-modal')
            e.currentTarget.closest('.details-drawer-layer')?.classList.add('is-closing')
          }
        }}
      >
        <LibraryDetailsPanel
          card={selectedCard}
          drawer
          {scoreFormat}
          offlineEpisodeSet={selectedCard ? (offlineEpisodesByMedia.get(Number(selectedCard.media.id)) || null) : null}
          onPlay={handlePlay}
          onDownload={handleDownload}
          onRemove={handleRemove}
          onRemoveEpisode={handleRemoveEpisode}
          isListed={isListed}
          onClose={closeDetails}
        />
      </div>
    </div>
  {/if}
  {#if deleteAsk}
    <DeleteFilesDialog shows={deleteAsk.shows} keptBytes={deleteAsk.keptBytes} busy={deleting} onConfirm={confirmDelete} onCancel={cancelDelete} />
  {/if}
</div>

<style>
  /* Title / Progress / Episodes / Score, read by the header here and by each LibraryShowCard row. */
  .library-page {
    --library-cols: minmax(0, 1.25fr) minmax(12rem, 1fr) 9rem 8rem 7rem;
  }
  /* A TV: no Size column (owner rule R528), so one track fewer and the head and rows stay lined up (review of 4 Dec). */
  .library-page.no-size {
    --library-cols: minmax(0, 1.25fr) minmax(12rem, 1fr) 9rem 7rem;
  }
  .toolbar {
    gap: 1rem;
  }
  .lib-heading {
    margin-right: 0.4rem !important;
  }
  .lib-inline-filters {
    gap: 0.55rem;
  }
  .toolbar-actions {
    gap: 0.55rem;
  }
  .filter-input {
    position: relative;
    display: flex;
    align-items: center;
    width: clamp(14rem, 15vw, 23rem);
    height: var(--input-height, 3.2rem);
  }
  .filter-input :global(.lib-search-icon) {
    left: 1rem;
    color: hsla(var(--white-color-hsl), 0.45);
  }
  .lib-search-input {
    --ui-input-height: var(--input-height, 3.2rem);
    padding-left: 3.3rem;
    background-color: var(--dark-color-light);
    color: hsla(var(--white-color-hsl), 0.94);
    transition: background-color 0.14s ease, border-color 0.14s ease;
  }
  .lib-search-input:focus {
    background-color: var(--dark-color-very-light);
  }
  .library-split {
    gap: 1.5rem;
    min-height: 0;
  }
  .list-pane {
    min-width: 0;
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    border-radius: 0.4rem;
  }
  .details-pane {
    width: min(40%, 46rem);
    min-width: 30rem;
    height: 100%;
  }
  .details-pane :global(.details),
  .details-drawer :global(.details) {
    flex: 1;
    min-height: 0;
  }
  /* Over the bottom bar and the downloads bar (z 80), so its last episodes are not hidden under them. */
  .details-drawer-layer.under-window {
    z-index: 40;
  }
  .details-drawer-layer:global(.is-closing) {
    pointer-events: none;
  }
  .details-drawer-layer {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 85;
    display: flex;
    justify-content: flex-end;
  }
  /* A computer with a mouse: the panel stays under the sidebar and the mini player, as before it was drawn over the whole app
     (review of 4 Dec). */
  @media (hover: hover) and (pointer: fine) {
    :global(:root:not(.tv):not(.phone)) .details-drawer-layer:not(.under-window) {
      z-index: 54;
    }
  }
  /* The backdrop fills the screen, so it does not grow on hover or press like the app's buttons (review of 4 Dec). */
  .drawer-scrim {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    border: 0;
    background: hsla(var(--black-color-hsl), 0.5);
    padding: 0;
  }
  .details-drawer {
    position: relative;
    z-index: 1;
    width: min(42rem, 92vw);
    height: 100%;
    box-shadow: -1.2rem 0 3.2rem hsla(var(--black-color-hsl), 0.45);
    will-change: transform;
  }
  /* A phone: the panel takes the whole width, so its buttons keep their whole labels (360-pixel phone look of 3 Dec). */
  @media (max-width: 575px) {
    .details-drawer {
      width: 100%;
    }
  }
  :global(:root.phone) .details-drawer {
    width: 100%;
  }
  .min-h-0 {
    min-height: 0;
  }
  .list-scroll {
    overflow-x: hidden;
  }
  .library-list {
    min-width: 0;
  }
  .virtual-spacer {
    grid-column: 1 / -1;
    pointer-events: none;
  }
  .library-head {
    display: grid;
    grid-template-columns: var(--library-cols);
    position: sticky;
    top: 0;
    z-index: 5;
    /* Opaque: the rows scroll under it. */
    background: var(--dark-color-light);
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
  }
  .head-cell {
    padding: 0 1rem;
    font-size: 1.25rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.6);
    min-width: 0;
  }
  .head-cell.sorted {
    color: hsl(var(--white-color-hsl));
  }
  .head-cell.col-progress .sort-btn {
    padding-left: calc(2.6rem + 0.6rem);
  }
  :global(:root.tv) .head-cell.col-progress .sort-btn {
    padding-left: calc(3.2rem + 0.6rem);
  }
  .sort-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    width: 100%;
    background: none;
    border: 0;
    padding: 0.7rem 0;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  @media (hover: hover) {
    .sort-btn:hover {
      color: hsl(var(--white-color-hsl));
    }
  }
  .sk-sort-head {
    cursor: default;
    pointer-events: none;
  }
  /* The Title heading with the notes' order button at its end. */
  .head-cell.with-note {
    display: flex;
    align-items: center;
    gap: 1rem;
  }
  .head-cell.with-note .sort-btn:not(.sort-note) {
    flex: 1 1 0;
    width: auto;
    min-width: 0;
  }
  .sort-note {
    flex: none;
    width: auto;
    color: hsla(var(--white-color-hsl), 0.6);
  }
  .sort-note.active {
    color: hsl(var(--white-color-hsl));
  }
  .sort-center {
    justify-content: center;
  }
  .sort-end {
    justify-content: flex-end;
  }
  /* A finger: column names readable on a phone (they were 10.8 pixels) and the sort buttons tall enough to tap, as tall as a
     button (they were 31 pixels; review of 4 Dec). */
  @media (pointer: coarse) {
    .head-cell {
      font-size: 1.35rem;
    }
    .sort-btn {
      min-height: 4.2rem;
    }
  }
  /* A TV: column names big enough to read from the sofa (review of 4 Dec). */
  :global(:root.tv) .head-cell {
    font-size: 1.4rem;
  }
  @media (hover: none) and (pointer: none) {
    .head-cell {
      font-size: 1.4rem;
    }
  }
  @media (max-width: 1100px) {
    .library-page {
      --library-cols: minmax(0, 1.2fr) minmax(10rem, 1fr) 8rem 7rem 6rem;
    }
    /* A TV: no Size column (review of 4 Dec). */
    .library-page.no-size {
      --library-cols: minmax(0, 1.2fr) minmax(10rem, 1fr) 8rem 6rem;
    }
    .details-pane {
      width: min(44%, 40rem);
      min-width: 26rem;
    }
  }
  :global(:root.tv) .library-page {
    --library-cols: minmax(0, 1.25fr) minmax(12rem, 1fr) 9rem 8rem 7rem;
  }
  :global(:root.tv) .library-page.no-size {
    --library-cols: minmax(0, 1.25fr) minmax(12rem, 1fr) 9rem 7rem;
  }
  :global(:root.tv) .details-pane {
    width: min(38%, 46rem);
    min-width: 30rem;
  }
  /* Medium/narrow desktop window: keep Title + Status tabs + Search on Row 1 and inline Sort/Filters on Row 2 (max 2 rows, never 3).
     Exclude :root.tv because Android TV at 960px CSS width uses 0.64vw rem (156rem wide) and fits the full single-row toolbar cleanly. */
  @media (max-width: 1120px) {
    :global(:root:not(.tv)) .toolbar {
      flex-wrap: wrap;
      row-gap: 0.8rem;
    }
    :global(:root:not(.tv)) .lib-inline-filters {
      order: 4;
      flex: 1 0 100%;
      flex-wrap: wrap;
    }
  }
  @media (max-width: 820px) {
    :global(:root:not(.tv)) .filter-input {
      width: auto;
      flex: 1 1 12rem;
      min-width: 0;
    }
    :global(:root:not(.tv)) .tabs-slot {
      order: 3;
      flex: 1 0 100%;
    }
  }
  @media (max-width: 640px) {
    .toolbar {
      flex-wrap: wrap;
      row-gap: 0.8rem;
    }
    .filter-input {
      width: auto;
      flex: 1 1 12rem;
      min-width: 0;
    }
    .tabs-slot {
      order: 3;
      flex: 1 0 100%;
    }
    /* !important: the tabs carry the helper class flex-nowrap, which forces no wrapping (the look of 17 Nov 19:00). */
    .tabs-slot :global(.status-tabs) {
      flex-wrap: wrap !important;
      overflow-x: visible;
      row-gap: 0.4rem;
    }
    .list-scroll {
      overflow-x: auto;
    }
    /* One grid for the head and every row (each a subgrid of it), its title column as wide as the longest title and the line
       under it: nothing ends in "..." (the look of 17 Nov 19:00); the list scrolls sideways instead. Rows are laid out even off
       screen here, so every title counts. */
    /* !important: the list carries the helper class w-full (width 100% !important). The rows' own rule (LibraryShowCard) weighs
       as much as one class plus the list's, so the list-scroll class is added to win over it. */
    .library-list {
      display: grid;
      /* A fixed Progress column: its bar is sized from the column (measureMetrics), so a column sized from its content would
         only ever grow. */
      grid-template-columns: minmax(max-content, 1fr) 18rem 8rem 7rem 6rem;
      width: max-content !important;
      min-width: 100%;
    }
    /* A TV: no Size column (review of 4 Dec). */
    .no-size .library-list {
      grid-template-columns: minmax(max-content, 1fr) 18rem 8rem 6rem;
    }
    .library-head,
    .list-scroll .library-list :global(.library-row) {
      grid-template-columns: subgrid;
      grid-column: 1 / -1;
    }
    .list-scroll .library-list :global(.library-row) {
      content-visibility: visible;
    }
  }
  /* Desktop / TV Library sort, filter, refresh, floating popover, and active-chip controls. */
  .lib-toolbar-btn {
    --ui-btn-height: var(--input-height, 3.2rem);
  }
  .lib-filter-btn {
    --ui-btn-gap: 0.5rem;
    --ui-btn-px: 1rem;
  }
  .lib-filter-btn.is-open {
    background: var(--surface-hover);
    color: var(--ink-strong);
  }
  .lib-filter-count {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.7rem;
    height: 1.7rem;
    padding: 0 0.4rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.16);
    color: hsl(var(--white-color-hsl));
    font-size: 1.15rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .lib-offline-btn {
    font-variant-numeric: tabular-nums;
  }
  .facet-sort-group {
    gap: 0.35rem;
  }
  .facet-sort-group :global(.menu-main.lib-sort-select) {
    width: auto;
    min-width: 11.5rem;
    padding: 0 0.9rem;
  }
  .avail-tabs {
    background: var(--surface-card);
    overflow-x: auto;
    scrollbar-width: none;
  }
  .avail-tabs::-webkit-scrollbar {
    display: none;
  }
  .avail-tab {
    --ui-tab-height: var(--input-height, 3.2rem);
    --ui-tab-px: 1rem;
    flex-shrink: 0;
  }
  .avail-seg-btn {
    --ui-seg-height: calc(var(--input-height, 3.2rem) - 0.5rem);
    flex-shrink: 0;
  }
  /* Floating Filters popover (replaces multi-row expanding bar; keeps layout at 1 row with zero table shift). */
  .lib-filter-popover {
    position: fixed;
    z-index: 95;
    width: min(36rem, calc(100vw - 2.4rem));
    max-height: calc(100vh - 8rem);
    overflow-y: auto;
    padding: 1.2rem 1.35rem;
    border: 1px solid var(--tip-border);
    border-radius: 0.75rem;
    background: var(--tip-bg);
    box-shadow: var(--tip-shadow);
    display: flex;
    flex-direction: column;
    gap: 1.15rem;
  }
  .lib-pop-section {
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
  }
  .lib-pop-label {
    font-size: 1.15rem;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--ink-muted);
  }
  .lib-pop-grid-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.6rem;
  }
  .lib-pop-span-2 {
    grid-column: 1 / -1;
  }
  .lib-pop-selects {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.6rem;
  }
  .lib-pop-selects :global(.menu-main.facet-select) {
    width: 100%;
    min-width: 0;
    padding: 0 0.9rem;
  }
  .lib-pop-section :global(.lib-pop-notes) {
    flex-wrap: wrap;
    overflow-x: visible;
    white-space: normal;
  }
  .lib-pop-foot {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.6rem;
    padding-top: 0.9rem;
    border-top: 1px solid var(--hairline-subtle);
  }
  .lib-pop-foot-btn {
    --ui-btn-height: var(--input-height, 3.2rem);
    --ui-btn-font-size: 1.3rem;
    --ui-btn-font-weight: 600;
    width: 100%;
  }
  .lib-inline-chips {
    gap: 0.45rem;
    min-width: 0;
  }
  .lib-inline-chips .active-chip {
    --ui-chip-height: 2.5rem;
    padding: 0 0.8rem;
    font-size: 1.2rem;
  }
  .lib-inline-chips .active-chip-clear {
    --ui-btn-height: 2.5rem;
    --ui-btn-px: 0.6rem;
    --ui-btn-font-size: 1.2rem;
  }
  :global(:root.tv) .lib-filter-popover {
    width: min(42rem, calc(100vw - 2 * var(--tv-safe-x, 3rem)));
    padding: 1.5rem 1.65rem;
    gap: 1.35rem;
  }
  :global(:root.tv) .lib-pop-label {
    font-size: 1.3rem;
  }
  .active-chips {
    gap: 0.6rem;
    overflow-x: auto;
    scrollbar-width: none;
    white-space: nowrap;
  }
  .active-chips::-webkit-scrollbar {
    display: none;
  }
  .active-chip {
    position: relative;
    --ui-chip-height: 3rem;
    flex: none;
    padding: 0 1rem;
    font-size: 1.25rem;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }
  .active-chip-clear {
    position: relative;
    flex: none;
    --ui-btn-height: 3rem;
    --ui-btn-px: 0.8rem;
    --ui-btn-font-size: 1.25rem;
    font-variant-numeric: tabular-nums;
  }
  .hidden-recovery {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 1rem;
    padding: 1.4rem 1.2rem;
    font-size: 1.25rem;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.56);
  }
  .hidden-recovery-btn {
    position: relative;
    --ui-btn-height: 3rem;
    --ui-btn-px: 1rem;
    --ui-btn-font-size: 1.25rem;
    font-variant-numeric: tabular-nums;
  }
  :global(:root.tv) .active-chip,
  :global(:root.tv) .hidden-recovery {
    font-size: 1.4rem;
  }
  :global(:root.tv) .active-chip-clear,
  :global(:root.tv) .hidden-recovery-btn {
    --ui-btn-font-size: 1.4rem;
  }
  :global(:root.phone) .lib-empty-filter,
  :global(:root.phone) .lib-empty-status {
    font-size: 14px;
    line-height: 20px;
  }
  :global(:root.phone) .lib-empty-btn {
    position: relative;
    --ui-btn-height: 40px;
    --ui-btn-px: 16px;
    --ui-btn-font-size: 13px;
    --ui-btn-font-weight: 600;
    transform: scale(1);
  }
  :global(:root.phone) .lib-empty-btn::after {
    content: '';
    position: absolute;
    top: -2px;
    right: -2px;
    bottom: -2px;
    left: -2px;
  }

  /* Empty on-device library prompt: rem-scaled by default on desktop/TV, integer px on phone. */
  .lib-empty-onboarding {
    max-width: 36rem;
    margin: 2.4rem auto;
    padding: 2.8rem 2rem;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 1rem;
  }
  .lib-empty-onboarding-title {
    font-size: 1.8rem;
    font-weight: 700;
    color: hsla(var(--white-color-hsl), 0.94);
  }
  .lib-empty-onboarding-sub {
    font-size: 1.4rem;
    line-height: 1.45;
    color: hsla(var(--white-color-hsl), 0.56);
    margin-bottom: 0.8rem;
  }
  .lib-empty-onboarding-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 1rem;
  }
  .lib-empty-onboarding-primary {
    position: relative;
    --ui-btn-min-width: 11.2rem;
    --ui-btn-height: 3.8rem;
    --ui-btn-px: 1.6rem;
    --ui-btn-font-size: 1.35rem;
    --ui-btn-font-weight: 600;
  }
  .lib-empty-onboarding-secondary {
    position: relative;
    --ui-btn-min-width: 9.6rem;
    --ui-btn-height: 3.8rem;
    --ui-btn-px: 1.4rem;
    --ui-btn-font-size: 1.35rem;
    --ui-btn-font-weight: 600;
  }
  :global(:root.phone) .lib-empty-onboarding {
    max-width: 320px;
    margin: 24px auto;
    padding: 28px 20px;
    gap: 10px;
  }
  :global(:root.phone) .lib-empty-onboarding-title {
    font-size: 18px;
  }
  :global(:root.phone) .lib-empty-onboarding-sub {
    font-size: 14px;
    line-height: 20px;
    margin-bottom: 8px;
  }
  :global(:root.phone) .lib-empty-onboarding-actions {
    gap: 10px;
  }
  :global(:root.phone) .lib-empty-onboarding-primary,
  :global(:root.phone) .lib-empty-onboarding-secondary {
    --ui-btn-height: 40px;
    --ui-btn-font-size: 13px;
    transform: scale(1);
  }
  :global(:root.phone) .lib-empty-onboarding-primary {
    --ui-btn-min-width: 112px;
    --ui-btn-px: 16px;
  }
  :global(:root.phone) .lib-empty-onboarding-secondary {
    --ui-btn-min-width: 96px;
    --ui-btn-px: 14px;
  }
  :global(:root.phone) .lib-empty-onboarding-primary::after,
  :global(:root.phone) .lib-empty-onboarding-secondary::after {
    content: '';
    position: absolute;
    top: -2px;
    right: -2px;
    bottom: -2px;
    left: -2px;
  }
  .m-header {
    padding-top: max(10px, var(--safe-area-top, 0px));
    padding-left: var(--phone-gutter, 14px);
    padding-right: calc(var(--phone-gutter, 14px) + max(0px, calc(var(--safe-area-right, 0px) - var(--safe-area-navigation-right, 0px))));
    padding-bottom: 8px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: var(--phone-bg, var(--dark-color));
  }
  .m-top-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    min-height: 36px;
  }
  .m-title-wrap {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }
  .m-heading {
    margin: 0;
    font-size: 20px;
    line-height: 26px;
    font-weight: 700;
    color: hsla(var(--white-color-hsl), 0.94);
  }
  .m-count {
    font-size: 13px;
    line-height: 18px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.56);
  }
  .m-header-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }
  .m-head-btn {
    position: relative;
    --ui-btn-height: 36px;
  }
  .m-head-btn::after {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  .m-head-btn.is-active {
    background: var(--surface-hover);
    color: var(--ink-strong);
  }
  .m-head-badge {
    position: absolute;
    top: -4px;
    right: -4px;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsl(var(--white-color-hsl));
    color: var(--phone-bg, var(--dark-color));
    font-size: 10px;
    line-height: 16px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  .m-tabs-row {
    min-width: 0;
  }
  .m-search-row {
    display: flex;
    align-items: center;
    min-width: 0;
  }
  .m-search-box {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    display: flex;
    align-items: center;
    height: 44px;
    border-radius: 0.4rem;
    background: var(--phone-surface-1, var(--dark-color-light));
    transition: background-color 0.12s ease;
  }
  .m-search-box:focus-within {
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  .m-search-box.is-disabled {
    opacity: 0.5;
  }
  .m-search-box :global(.m-search-icon) {
    position: absolute;
    left: 12px;
    color: hsla(var(--white-color-hsl), 0.42);
    pointer-events: none;
  }
  .m-search-input {
    position: relative;
    z-index: 1;
    -webkit-appearance: none;
    appearance: none;
    width: 100%;
    height: 100%;
    padding: 0 40px 0 36px;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.94);
    font-size: 16px;
    line-height: 20px;
    outline: none;
  }
  .m-search-input:focus-visible {
    border-radius: 0.4rem;
    box-shadow: none !important;
  }
  .m-search-input::-webkit-search-cancel-button,
  .m-search-input::-webkit-search-decoration {
    -webkit-appearance: none;
    appearance: none;
    display: none;
  }
  .m-search-input::placeholder {
    color: hsla(var(--white-color-hsl), 0.42);
    font-size: 14px;
  }
  .m-search-clear {
    position: absolute;
    z-index: 2;
    right: 4px;
    --ui-btn-height: 36px;
  }
  .m-search-clear::after {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  .m-select-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;
    padding: 8px 10px;
    border-radius: 0.4rem;
    background: var(--phone-surface-1, var(--dark-color-light));
  }
  .m-select-summary {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 13px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.94);
    white-space: nowrap;
  }
  .m-select-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
    margin-left: auto;
  }
  .m-select-btn {
    position: relative;
    --ui-btn-height: 36px;
    --ui-btn-px: 10px;
    --ui-btn-font-size: 12px;
    --ui-btn-font-weight: 600;
  }
  .m-select-btn::after {
    content: '';
    position: absolute;
    top: -4px;
    right: -2px;
    bottom: -4px;
    left: -2px;
  }
  .m-top-chips {
    padding: 6px 0;
    margin: -2px 0 6px;
    gap: 8px;
  }
  .m-card-scroll {
    -webkit-overflow-scrolling: touch;
    overscroll-behavior-y: contain;
  }
  .m-card-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-bottom: 16px;
    animation: lib-list-in 190ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  @keyframes lib-list-in {
    from { opacity: 0; transform: translate3d(0, 8px, 0); }
    to { opacity: 1; transform: translate3d(0, 0, 0); }
  }
  .lib-empty-filter,
  .lib-empty-status,
  .lib-empty-onboarding {
    animation: lib-list-in 180ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .m-load-sentinel {
    grid-column: 1 / -1;
    height: 1px;
    width: 100%;
  }
  /* Mirrors LibraryMobileCard.svelte (.m-card-main / .m-poster / .m-body / .m-progress / .m-actions). */
  .m-skeleton-card {
    display: flex;
    align-items: stretch;
    gap: 12px;
    padding: 10px 12px;
    border-radius: 0.4rem;
    background: var(--phone-surface-1, var(--dark-color-light));
  }
  @media (prefers-reduced-motion: reduce) {
    .m-card-list,
    .lib-empty-filter,
    .lib-empty-status,
    .lib-empty-onboarding {
      animation: none !important;
    }
  }
  :global(:root.tv) .lib-empty-filter,
  :global(:root.tv) .lib-empty-status,
  :global(:root.tv) .lib-empty-onboarding {
    animation: none !important;
  }
  .m-skel-poster {
    width: 60px;
    height: 87px;
    flex-shrink: 0;
    align-self: flex-start;
    border-radius: var(--media-radius, 0px);
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  .m-skel-body {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .m-skel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 19px;
  }
  .m-skel-title {
    height: 15px;
    border-radius: 0.35rem;
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  .m-skel-more {
    width: 16px;
    height: 16px;
    border-radius: 0.35rem;
    background: var(--phone-surface-2, var(--dark-color-very-light));
    flex-shrink: 0;
  }
  .m-skel-meta {
    height: 13px;
    margin: 1.5px 0;
    border-radius: 0.3rem;
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  .m-skel-progress {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 16px;
  }
  .m-skel-bars {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .m-skel-lane-main {
    height: 7px;
    width: 100%;
    border-radius: 999px;
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  .m-skel-lane-disk {
    height: 4px;
    width: 100%;
    border-radius: 999px;
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  .m-skel-ep-num {
    width: 44px;
    height: 12px;
    border-radius: 0.3rem;
    background: var(--phone-surface-2, var(--dark-color-very-light));
    flex-shrink: 0;
  }
  .m-skel-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 2px;
  }
  .m-skel-btn {
    width: 104px;
    height: 36px;
    border-radius: 0.4rem;
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  .m-skel-stepper {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }
  .m-skel-step {
    width: 36px;
    height: 36px;
    border-radius: 0.4rem;
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  @media (max-width: 359px) {
    .m-skeleton-card {
      gap: 10px;
      padding: 10px;
    }
  }

  /* Native mobile BottomSheet sections for Sort & Filter and More actions. */
  .m-sheet-section {
    margin-bottom: 16px;
  }
  .m-sheet-section:last-child {
    margin-bottom: 4px;
  }
  .m-sheet-section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;
  }
  .m-sheet-head-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 8px;
  }
  .m-sheet-label {
    font-size: 13px;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.56);
  }
  .m-dir-btn {
    position: relative;
    flex-shrink: 0;
    --ui-btn-height: 36px;
    --ui-btn-px: 12px;
    --ui-btn-gap: 6px;
    --ui-btn-font-size: 12px;
    --ui-btn-font-weight: 600;
  }
  .m-dir-btn::after {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  .m-chip-grid-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .m-sheet-span-2 {
    grid-column: 1 / -1;
  }
  .m-sheet-chip {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 44px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--phone-bg, var(--dark-color));
    color: hsla(var(--white-color-hsl), 0.72);
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
    max-width: 100%;
    min-width: 0;
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  @media (max-width: 359px) {
    .m-sheet-chip {
      padding: 0 8px;
    }
  }
  .m-sheet-chip-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .m-sheet-chip::after {
    content: '';
    position: absolute;
    top: -2px;
    right: -2px;
    bottom: -2px;
    left: -2px;
  }
  .m-sheet-chip:active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
    color: hsla(var(--white-color-hsl), 0.94);
  }
  .m-sheet-chip.active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .m-sheet-chip.active:active {
    background: var(--phone-press-filled, var(--gray-color-light));
  }
  .m-sheet-chip-count {
    flex: none;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    opacity: 0.72;
  }
  .m-sheet-full {
    width: 100%;
  }
  .mt-8 {
    margin-top: 8px;
  }
  .m-sheet-selects {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .m-sheet-selects :global(.menu-main.menu-control) {
    position: relative;
    height: 40px;
    min-height: 40px;
    padding: 0 12px;
    border-radius: 0.4rem;
    background: var(--phone-bg, var(--dark-color));
    font-size: 13px;
  }
  .m-sheet-selects :global(.menu-main.menu-control::after) {
    content: '';
    position: absolute;
    top: -2px;
    right: -2px;
    bottom: -2px;
    left: -2px;
  }
  .m-sheet-footer-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .m-sheet-btn {
    --ui-btn-height: 44px;
    --ui-btn-font-size: 14px;
    --ui-btn-font-weight: 600;
  }
  .m-action-sheet {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-bottom: 4px;
  }
  .m-action-row {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 44px;
    padding: 8px 12px;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.94);
    font-size: 14px;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.12s ease;
  }
  .m-action-row:active:not(:disabled) {
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  .m-action-row:disabled {
    opacity: 0.42;
    cursor: default;
  }
  .m-action-row-label {
    flex: 1 1 auto;
    min-width: 0;
  }
  .m-action-row-meta {
    flex-shrink: 0;
    max-width: 48%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.56);
  }

  :global(:root.phone) .active-chip {
    min-height: var(--phone-touch-min, 36px);
    --ui-chip-height: var(--phone-touch-min, 36px);
    padding: 0 10px;
    gap: 6px;
    font-size: 12px;
  }
  :global(:root.phone) .active-chip::after,
  :global(:root.phone) .active-chip-clear::after {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  :global(:root.phone) .active-chip-clear {
    min-height: var(--phone-touch-min, 36px);
    --ui-btn-height: var(--phone-touch-min, 36px);
    --ui-btn-px: 8px;
    --ui-btn-font-size: 12px;
  }
  :global(:root.phone) .hidden-recovery {
    padding: 14px 12px;
    gap: 10px;
    font-size: 12px;
  }
  :global(:root.phone) .hidden-recovery-btn {
    --ui-btn-height: 36px;
    --ui-btn-px: 12px;
    --ui-btn-font-size: 12px;
  }
  :global(:root.phone) .hidden-recovery-btn::after {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  :global(:root.phone) .content {
    margin: 0 !important;
    padding-top: 2px !important;
    padding-left: var(--phone-gutter, 14px) !important;
    padding-right: calc(var(--phone-gutter, 14px) + max(0px, calc(var(--safe-area-right, 0px) - var(--safe-area-navigation-right, 0px)))) !important;
    padding-bottom: 0 !important;
  }
  :global(:root.phone) .list-pane {
    border: 0 !important;
    background: transparent !important;
  }
  /* Short-height landscape phone: compact 2-row header (title + search + actions on row 1, tabs on row 2) and 2-column card grid so list keeps ample density. */
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone) .m-header {
      flex-direction: row;
      flex-wrap: wrap;
      align-items: center;
      padding-top: max(6px, var(--safe-area-top, 0px));
      padding-bottom: 6px;
      gap: 8px 10px;
    }
    :global(:root.phone) .m-top-row {
      display: contents;
    }
    :global(:root.phone) .m-title-wrap {
      order: 1;
    }
    :global(:root.phone) .m-heading {
      font-size: 18px;
      line-height: 22px;
    }
    :global(:root.phone) .m-search-row {
      order: 2;
      flex: 1 1 180px;
    }
    :global(:root.phone) .m-search-box {
      height: 36px;
    }
    :global(:root.phone) .m-search-box::after {
      content: '';
      position: absolute;
      top: -4px;
      right: 0;
      bottom: -4px;
      left: 0;
    }
    :global(:root.phone) .m-header-actions {
      order: 3;
    }
    :global(:root.phone) .m-tabs-row {
      order: 4;
      flex: 1 0 100%;
    }
    :global(:root.phone) .m-card-list {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr));
      gap: 8px;
      padding-bottom: calc(16px + var(--safe-area-gesture-bottom, 0px));
    }
    :global(:root.phone) .details-drawer {
      max-width: 560px;
    }
  }
  @media (min-width: 769px) {
    :global(:root.phone) .m-card-list {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr));
      gap: 8px;
      padding-bottom: calc(16px + var(--safe-area-gesture-bottom, 0px));
    }
    :global(:root.phone) .details-drawer {
      max-width: 560px;
    }
  }
  .storage-line {
    gap: 0.6rem 1.6rem;
    min-height: 3.2rem;
    font-size: 1.3rem;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
    /* App.svelte sets white-space: pre-line on .content-wrapper; keep inline stats on one level line. */
    white-space: normal;
  }
  .temp-folder {
    gap: 0.6rem 1rem;
    font-size: 1.3rem;
    line-height: 1.3;
    white-space: normal;
  }
  .temp-folder-btn {
    --ui-btn-height: 2.8rem;
    --ui-btn-px: 1.1rem;
    --ui-btn-font-size: 1.25rem;
  }
  :global(:root.phone) .temp-folder {
    font-size: 12.5px;
    line-height: 17px;
    gap: 8px;
  }
  :global(:root.phone) .temp-folder .ui-btn,
  :global(:root.phone) .storage-line .ui-btn:not(.other-link) {
    --ui-btn-height: 36px;
    --ui-btn-px: 12px;
    --ui-btn-font-size: 12.5px;
  }
  .drive {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    cursor: help;
  }
  .drive-text {
    line-height: 1.3;
  }
  /* One flat bar per drive: the Library's part brighter, other files dim, free empty. */
  .drive-bar {
    display: inline-flex;
    flex-shrink: 0;
    width: 8rem;
    height: 0.6rem;
    border-radius: 0.3rem;
    overflow: hidden;
    background: hsla(var(--white-color-hsl), 0.08);
  }
  .drive-lib {
    background: hsla(var(--white-color-hsl), 0.55);
  }
  .drive-other {
    background: hsla(var(--white-color-hsl), 0.22);
  }
  .storage-hint {
    font-size: 1.2rem;
  }
  .other-link {
    --ui-btn-height: auto;
    --ui-btn-px: 0.4rem;
    --ui-btn-font-size: inherit;
    line-height: inherit;
    text-decoration: none;
  }
  @media (pointer: coarse) {
    .storage-line .ui-btn:not(.other-link),
    .temp-folder .ui-btn {
      --ui-btn-height: 3.8rem;
      --ui-btn-font-size: 1.3rem;
    }
    .other-link { min-height: 3.8rem; }
    /* Select as tall as a button and its word readable on a phone (it was 33 pixels with 10.4-pixel text; review of 4 Dec). */
    .storage-line .ui-btn.select-btn {
      position: relative;
      --ui-btn-height: 4.2rem;
      --ui-btn-font-size: 1.3rem;
    }
    /* "Other downloads" with an unseen area above and below it for the finger, as Select has: it was 33 pixels tall on a phone
       and 28 held sideways (review of 4 Dec). */
    .other-link {
      position: relative;
    }
    .other-link::after {
      content: '';
      position: absolute;
      top: -0.5rem;
      right: 0;
      bottom: -0.5rem;
      left: 0;
    }
  }
  /* A phone held sideways: tighter toolbar and storage line, and no room kept for a window title bar a phone does not have, so
     the list shows more than one or two shows (it had 82 to 140 pixels at 844 x 390; review of 4 Dec). !important: the toolbar
     and the page carry padding helper classes that force theirs. */
  @media (pointer: coarse) and (max-height: 500px) {
    .toolbar {
      padding-top: 0.8rem !important;
      padding-bottom: 0.6rem !important;
      row-gap: 0.6rem;
    }
    /* !important on the margin too: the content block's own class keeps 26 pixels above and below the list (review of 4 Dec). */
    .content {
      padding-bottom: 0.8rem !important;
      margin-top: 0.6rem !important;
      margin-bottom: 0 !important;
    }
    /* The column headings keep their smaller height here, so the list keeps its rows (review of 4 Dec). */
    .sort-btn {
      min-height: 3.6rem;
    }
    .storage-line {
      min-height: 0;
      margin-bottom: 0.6rem !important;
    }
    .temp-folder {
      margin-bottom: 0.6rem !important;
    }
    .storage-line .ui-btn:not(.other-link) { --ui-btn-height: 3.2rem; }
    .other-link { min-height: 3.2rem; }
    /* Select keeps the tighter height here, with an unseen area round it as tall as a button for the finger (review of 4 Dec). */
    .storage-line .ui-btn.select-btn::after {
      content: '';
      position: absolute;
      top: -0.5rem;
      right: 0;
      bottom: -0.5rem;
      left: 0;
    }
  }
  :global(:root.tv) .details-drawer {
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    transition: none !important;
    transform: none !important;
  }
  :global(:root.tv) .drawer-scrim {
    transition: none !important;
    opacity: 1 !important;
  }
  :global(:root.tv) .lib-filter-btn:focus .lib-filter-count,
  :global(:root.gamepad-nav) .lib-filter-btn:focus .lib-filter-count {
    background: var(--tv-chip-on-focus-bg) !important;
    color: var(--tv-ink-focus) !important;
  }
  :global(:root.tv) .active-chip:focus,
  :global(:root.tv) .active-chip-clear:focus,
  :global(:root.tv) .sort-btn:focus,
  :global(:root.gamepad-nav) .active-chip:focus,
  :global(:root.gamepad-nav) .active-chip-clear:focus,
  :global(:root.gamepad-nav) .sort-btn:focus {
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .sort-btn:focus,
  :global(:root.gamepad-nav) .sort-btn:focus {
    border-radius: 0.5rem;
  }
  :global(:root.tv) .sort-btn:focus :global(svg),
  :global(:root.gamepad-nav) .sort-btn:focus :global(svg) {
    color: var(--tv-ink-focus) !important;
    opacity: 0.8;
  }
  .m-head-btn,
  .m-select-btn,
  .m-sheet-chip,
  .m-action-row,
  .m-sheet-btn,
  .active-chip,
  .hidden-recovery-btn,
  .lib-empty-btn {
    transition: background-color 0.12s ease, color 0.12s ease, transform 95ms ease;
  }
  .m-action-placed:empty {
    display: none;
  }
  .m-action-placed {
    padding: 6px 4px 0;
  }
  .m-head-btn:active {
    transform: scale(0.92);
  }
  .active-chip:active {
    transform: scale(0.95);
  }
  .m-select-btn:not(:disabled):active,
  .m-sheet-chip:active,
  .hidden-recovery-btn:active,
  .lib-empty-btn:active {
    transform: scale(0.96);
  }
  .m-sheet-btn:not(:disabled):active {
    transform: scale(0.97);
  }
  .m-action-row:not(:disabled):active {
    transform: scale(0.985);
  }
  @media (prefers-reduced-motion: reduce) {
    .m-head-btn:active,
    .active-chip:active,
    .m-select-btn:not(:disabled):active,
    .m-sheet-chip:active,
    .hidden-recovery-btn:active,
    .lib-empty-btn:active,
    .m-sheet-btn:not(:disabled):active,
    .m-action-row:not(:disabled):active {
      transform: none;
    }
  }
</style>
