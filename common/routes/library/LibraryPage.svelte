<script context='module'>
  import { onMount, onDestroy, tick } from 'svelte'
  import { toast } from 'svelte-sonner'
  import { Search, ChevronUp, ChevronDown, Shuffle } from 'lucide-svelte'
  import Fuse from 'fuse.js'
  import { status } from '@/modules/networking.js'
  import { ensureAniListScoreFormat } from '@/modules/settings.js'
  import { COMMON } from '@/modules/bridge.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import Helper from '@/modules/providers/helper.js'
  import { playAnime } from '@/modals/torrent/TorrentModal.svelte'
  import { modal, sidePanelClose, page } from '@/modules/navigation.js'
  import { overridesPanelOpen, overridesFocusId } from '@/modules/seasonal/overridesPanel.js'
  import { openWindow } from '@/modules/lib/dpadNavigate.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { prefersReducedMotion, smoothSlide } from '@/modules/motion.js'
  import { remoteServerEnabled, remoteEpisodesByMedia, tryPlayRemoteEpisode, sendDownloadToRemote } from '@/modules/remoteServer/client.js'
  import { offlineEpisodes, isOfflineCacheSupported } from '@/modules/remoteServer/offlineCache.js'
  import RemoteStatusBanner from '@/components/RemoteStatusBanner.svelte'
  import { buildRemoteDownloadPayload } from '@/modules/remoteServer/protocol.js'
  import Debug from 'debug'
  import { loadedTorrent, stagingTorrents, seedingTorrents, completedTorrents, untrackMany } from '@/modules/torrent.js'
  import { declineGrabs } from '@/modules/seasonal/grab/client.js'
  import { askConfirm } from '@/modules/confirmDialog.js'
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
    nextPlayEpisode,
    nextDownloadEpisode,
    availableEpisodes,
    removalPlanFor,
    episodesGone,
    scanLibraryOnOpen
  } from '@/modules/library/index.js'
  import StatusTabs from '@/routes/library/components/StatusTabs.svelte'
  import LibraryShowCard from '@/routes/library/components/LibraryShowCard.svelte'
  import LibraryRowSk from '@/components/skeletons/LibraryRowSk.svelte'
  import LibraryDetailsPanel from '@/routes/library/components/LibraryDetailsPanel.svelte'
  import PlacedFiles from '@/routes/library/components/PlacedFiles.svelte'
  import DeleteFilesDialog from '@/routes/library/components/DeleteFilesDialog.svelte'
  import { settings as appSettings } from '@/modules/settings.js'
  import { temporaryFolder, usesTemporaryFolder, pickDownloadFolder } from '@/modules/downloadFolder.js'
  import { formatBytes, showBytes, libraryBytes, otherDownloadBytes, watchedAndFinished, driveUsage } from '@/modules/library/storage.js'
  import { drawerRequest } from '@/modules/library/drawerRequest.js'
  import { notesVersion, liveNoteOf, parseAnimeNote, collectKnownNoteLabels, compareByNote, matchesNoteFilter } from '@/modules/animeNotes.js'
  import { deletedDescription, notAgainLine } from '@/modules/library/deletedWords.js'
  import { localList } from '@/modules/localList/index.js'

  const debug = Debug('ui:library:page')
  const TITLE_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base' })
  const SEARCH_STRIP_RX = /[^a-z0-9\s]/g
  /** Extra rows rendered above and below the visible viewport for smooth fast scrolling. */
  const VIRTUAL_OVERSCAN = 6
  const DEFAULT_ROW_HEIGHT = 64

  /** How many of a tab's notes are offered as a filter, the most used first. */
  const NOTE_CHIPS_SHOWN = 6

  /** @typedef {'title' | 'note' | 'progress' | 'episodes' | 'size' | 'score'} SortKey */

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
</script>
<script>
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

  // Hydrate immediately from the in-memory list cache on re-entry so Library opens with zero loading flash.
  const initialCached = !listSource && canAccessLibrary() ? getCachedLibraryLists(currentAccountKey()) : null
  let lists = initialCached || {}
  let loadingLists = !initialCached
  let listsError = null
  let activeStatus = 'CURRENT'
  let activeInitialized = false
  let searchText = ''
  /** The note filter: 'all', 'has_note', 'no_note' or 'label:<note>' (animeNotes.js `matchesNoteFilter`). */
  let noteFilter = 'all'
  let offlineOnly = false
  /** @type {SortKey} */
  let sortKey = 'title'
  let sortAsc = true
  /** @type {number | null} */
  let selectedMediaId = null
  let scoreFormat = Helper.getUser()?.mediaListOptions?.scoreFormat

  // At 0.64vw (156rem wide), Android TVs (960px CSS width on 1080p @ 320dpi) have full desktop width
  // and use the PC split Library + Details side-panel layout. Only narrow screens (< 960px) stack.
  function isNarrowNow () {
    return typeof window !== 'undefined' && window.innerWidth < 960
  }
  let narrow = isNarrowNow()
  function updateNarrow () {
    narrow = isNarrowNow()
  }

  async function refreshLists (force = false, { quiet = false } = {}) {
    if (!canAccessLibrary()) {
      loadingLists = false
      return
    }
    const hadLists = Object.keys(lists).length > 0
    if (!quiet && (force || !hadLists)) loadingLists = true
    listsError = null
    try {
      if (listSource) lists = await listSource.loadLists()
      else {
        // Fetch scoreFormat and lists in parallel instead of blocking lists on a viewer request.
        const [, loaded] = await Promise.all([
          ensureAniListScoreFormat(),
          loadLibraryLists({ force })
        ])
        scoreFormat = Helper.getUser()?.mediaListOptions?.scoreFormat
        lists = loaded
      }
    } catch (err) {
      if (!hadLists || force) {
        listsError = err
        lists = {}
      }
    } finally {
      loadingLists = false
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
            refreshLists(true, { quiet: true })
          }, 80)
        })
      : null
    return () => {
      window.removeEventListener('resize', updateNarrow)
      if (localRefreshTimer) clearTimeout(localRefreshTimer)
      unsubLocal?.()
    }
  })

  $: buckets = libraryTabCounts(lists)

  // Default to CURRENT, falling back to the first non-empty status once the lists have loaded.
  $: if (!activeInitialized && !loadingLists) {
    activeInitialized = true
    if (!buckets[activeStatus]) {
      const fallback = STATUSES.find(statusKey => buckets[statusKey])
      if (fallback) activeStatus = fallback
    }
  }

  function selectStatus (statusKey) {
    activeStatus = statusKey
    selectedMediaId = null
  }

  function buildCardIndex (mediaList) {
    // Build every show's card and sort/search metadata ONCE for all tabs instead of re-reading
    // disk files and torrent history on every tab switch.
    const files = filesByMedia()
    const torrents = torrentInfoForAllMedia()
    /** @type {Map<number | string, any>} */
    const byId = new Map()
    /** @type {Map<number | string, { sortTitle: string, bytes: number, score: number, searchLower: string, titles: string[], note: string, noteLabel: string, noteDetails: string, noteKey: string, noteLower: string }>} */
    const metaById = new Map()
    for (const media of mediaList || []) {
      const info = torrents.get(media.id)
      const card = buildLibraryCard({ media, diskFiles: files.get(media.id) || [], torrentEpisodes: info?.episodes || [], torrentHashes: info?.hashes || [] })
      byId.set(media.id, card)
      const t = media?.title
      const titles = [t?.userPreferred, t?.english, t?.romaji, t?.native].filter(Boolean)
      const note = parseAnimeNote(liveNoteOf(media))
      metaById.set(media.id, {
        sortTitle: mediaSortTitle(media),
        bytes: showBytes(card),
        score: Number(media?.mediaListEntry?.score) || 0,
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
  $: allMedia = [...new Map(STATUSES.flatMap((st) => mediaForLibraryTab(st, lists)).map((m) => [m.id, m])).values()]
  $: activeMedia = mediaForLibraryTab(activeStatus, lists)
  // Which torrents the client has, not their progress: the torrent lists are rewritten every second with fresh speeds, and
  // rebuilding every row on each one froze the page for 1.7 s (owner 2026-11-09: "Switching views in library takes a long time").
  $: torrentSet = [$loadedTorrent?.infoHash || '', ...[$stagingTorrents, $seedingTorrents, $completedTorrents].map((list) => (list || []).map((t) => t?.infoHash).join(','))].join('|')
  // A note saved anywhere in the app is on its row at once: the rows take the note the app's show data has now, and the
  // index below (search, the note filter, the Note order) is built again with it.
  let seenNotesVersion = notesVersion.value
  $: if ($notesVersion !== seenNotesVersion) {
    seenNotesVersion = $notesVersion
    let changed = false
    const next = Object.fromEntries(Object.entries(lists).map(([key, mediaList]) => [key, (mediaList || []).map((item) => {
      if (!item?.mediaListEntry) return item
      const notes = liveNoteOf(item)
      if ((item.mediaListEntry.notes || '') === notes) return item
      changed = true
      return { ...item, mediaListEntry: { ...item.mediaListEntry, notes } }
    })]))
    if (changed) {
      lists = next
      if (!listSource) setCachedLibraryLists(lists)
    }
  }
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

  function compareCards (a, b, key, asc, metaMap) {
    const am = metaMap.get(a.media.id)
    const bm = metaMap.get(b.media.id)
    // By note: shows with no note come last whichever way the order runs.
    if (key === 'note') return compareByNote(am, bm, { asc, collator: TITLE_COLLATOR })
    let cmp = 0
    if (key === 'title') {
      cmp = TITLE_COLLATOR.compare(am?.sortTitle || '', bm?.sortTitle || '')
    } else if (key === 'progress') {
      const ap = (a.total || 0) > 0 ? a.watched / a.total : a.watched
      const bp = (b.total || 0) > 0 ? b.watched / b.total : b.watched
      cmp = ap - bp || a.watched - b.watched
    } else if (key === 'episodes') {
      cmp = (a.total || 0) - (b.total || 0) || a.watched - b.watched
    } else if (key === 'size') {
      cmp = (am?.bytes || 0) - (bm?.bytes || 0)
    } else if (key === 'score') {
      cmp = (am?.score || 0) - (bm?.score || 0)
    }
    if (cmp === 0) cmp = TITLE_COLLATOR.compare(am?.sortTitle || '', bm?.sortTitle || '')
    return asc ? cmp : -cmp
  }

  function setSort (key) {
    if (sortKey === key) sortAsc = !sortAsc
    else {
      sortKey = key
      sortAsc = key === 'title' || key === 'note'
    }
  }
  // A TV has no Size column, so it is never sorted by it: back to the default order (review of 4 Dec).
  $: if (SUPPORTS.isTV && sortKey === 'size') {
    sortKey = 'title'
    sortAsc = true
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

  // Reset scroll to the top when changing tab, search query, or sort order.
  let lastViewKey = ''
  $: {
    const nextViewKey = `${activeStatus}|${searchText}|${noteFilter}|${sortKey}|${sortAsc}`
    if (nextViewKey !== lastViewKey) {
      lastViewKey = nextViewKey
      scrollTop = 0
      if (scrollEl) scrollEl.scrollTop = 0
    }
  }

  // ---- Space tools (owner 2026-11-10; .local/app-audit-2026-11-10/space-tools-spec.md, approved with the coordinator's changes) ----
  // Which shows have a card at all ("Wrong show…" tells the viewer when the show they pick has none).
  $: listedIds = new Set(allMedia.map((m) => Number(m.id)))
  const isListed = (mediaId) => listedIds.has(Number(mediaId))
  /** @type {Array<{ drive: string, free: number, total: number, library: number }>} */
  let drives = []
  async function refreshDrives () {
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
    checked = new Set([...checked, ...watchedAndFinished(allCards)])
  }
  // The Select bar and the storage line replace each other, taking the pressed button with them: when toggled from the
  // keyboard or a remote, move focus to the matching button in the bar that appears instead of losing it (without
  // putting a stray focus ring on "Other downloads" after a mouse click).
  let storageLine
  async function focusBar (selector = 'button:not([disabled])') {
    await tick()
    ;(storageLine?.querySelector(selector) || storageLine?.querySelector('button:not([disabled])'))?.focus()
  }
  function startSelect (e) {
    selectMode = true
    if (e?.detail === 0) focusBar()
  }
  function endSelect (e) {
    selectMode = false
    checked = new Set()
    lastChecked = null
    if (e?.detail === 0) focusBar('.select-btn')
  }

  /** @type {null | { shows: Array<{ title: string, bytes: number }>, keptBytes: number, plans: Array<{ card: any, plan: any }> }} */
  let deleteAsk = null
  let deleting = false
  function askDelete () {
    const plans = checkedCards.map((card) => ({ card, plan: removalPlanFor(card) }))
    const sizeOf = (card, paths) => paths.reduce((sum, p) => sum + (Number(card.files.find((f) => f.path === p)?.size) || 0), 0)
    deleteAsk = {
      plans,
      shows: plans.map(({ card, plan }) => ({ title: anilistClient.title(card.media), bytes: sizeOf(card, plan.paths) })).filter((s) => s.bytes > 0),
      keptBytes: plans.reduce((sum, { card, plan }) => sum + sizeOf(card, plan.keptPaths), 0)
    }
    modal.open(modal.DELETE_FILES, { shows: deleteAsk.shows.length })
  }
  function cancelDelete () {
    deleteAsk = null
    modal.close(modal.DELETE_FILES)
  }
  // Back (Android, a mouse's back button) closes the question through the modal store: the page lets it go, unless the delete is
  // already running, which then finishes and closes it itself.
  $: if (deleteAsk && !deleting && !$modal[modal.DELETE_FILES]) deleteAsk = null
  async function confirmDelete () {
    if (!deleteAsk) return
    deleting = true
    let freed = 0
    let failedCount = 0
    let markedCount = 0
    try {
      // Batched bulk removal: one file-delete IPC, one diskMap write, one worker untrackMany,
      // and one ledger declineGrabs write instead of O(shows * episodes) sequential round-trips.
      const plans = deleteAsk.plans
      const allPaths = [...new Set(plans.flatMap(({ plan }) => plan.paths || []))]
      const allHashes = [...new Set(plans.flatMap(({ plan }) => plan.removeHashes || []))]
      let deleted = []
      let failed = []
      if (allPaths.length) {
        ;({ deleted = [], failed = [] } = await COMMON.deleteFiles(allPaths))
        if (deleted.length) removeDiskPaths(deleted)
      }
      if (allHashes.length) await untrackMany(allHashes, { destroyStore: true })
      const deletedSet = new Set(deleted)
      const declineItems = []
      const seenDecline = new Set()
      for (const { card, plan } of plans) {
        const cardDeleted = (plan.paths || []).filter((p) => deletedSet.has(p))
        freed += cardDeleted.reduce((sum, p) => sum + (Number(card.files.find((f) => f.path === p)?.size) || 0), 0)
        for (const raw of episodesGone({ plan, files: card.files, deleted: cardDeleted })) {
          const ep = Number(raw)
          const key = `${card.media.id}:${ep}`
          if (!Number.isFinite(ep) || seenDecline.has(key)) continue
          seenDecline.add(key)
          declineItems.push({ anilistId: card.media.id, episode: ep, reason: 'deleted' })
        }
      }
      markedCount = declineItems.length
      if (declineItems.length) await declineGrabs(declineItems)
      failedCount = failed.length
    } finally {
      deleting = false
      deleteAsk = null
      modal.close(modal.DELETE_FILES)
      endSelect()
    }
    await refreshDrives()
    const free = drives.length === 1 ? ` Free on ${drives[0].drive.replace(/\\$/, '')} ${formatBytes(drives[0].free)}.` : ''
    if (failedCount) toast.error('Some files were not deleted', { description: `Deleted ${formatBytes(freed)}. ${failedCount} file${failedCount === 1 ? '' : 's'} could not be deleted: one may be open in the player or another program.`, duration: 9000 })
    else toast.success(`Deleted ${formatBytes(freed)}`, { description: [free.trim(), notAgainLine(markedCount)].filter(Boolean).join(' ') || undefined, duration: markedCount ? 9000 : 6000 })
  }

  $: offlineList = Object.values($offlineEpisodes || {})
  $: offlineMediaIds = new Set(offlineList.map((e) => Number(e?.anilistId)).filter((n) => Number.isFinite(n) && n > 0))
  $: if (offlineOnly && !offlineMediaIds.size) offlineOnly = false

  // The shows the tab holds, before the search and the note filter narrow them.
  $: tabCards = offlineOnly ? allCards.filter((c) => offlineMediaIds.has(Number(c.media.id))) : cards
  // The tab's notes, the most used first, each with the number of shows that carry it.
  $: tabNotes = collectKnownNoteLabels(tabCards.map((c) => ({ id: c.media.id, mediaListEntry: { notes: cardMeta.get(c.media.id)?.note || '' } })), { limit: tabCards.length || 1 })
  $: tabHasNotes = tabNotes.length > 0
  // A filter that names a note the tab does not hold (another tab was chosen, or the note was changed) goes back to All.
  $: if (noteFilter !== 'all' && !(noteFilter.startsWith('label:') ? tabNotes.some((n) => `label:${n.key}` === noteFilter) : tabHasNotes)) noteFilter = 'all'
  // The most used notes, and the chosen one when it is not among them, so the chosen filter is always on screen.
  $: noteChips = [...tabNotes.slice(0, NOTE_CHIPS_SHOWN), ...tabNotes.slice(NOTE_CHIPS_SHOWN).filter((n) => `label:${n.key}` === noteFilter)]
  $: notedCards = noteFilter === 'all' ? tabCards : tabCards.filter((c) => matchesNoteFilter(cardMeta.get(c.media.id), noteFilter))
  /** A press on the chosen chip goes back to All. @param {string} value */
  function chooseNoteFilter (value) {
    noteFilter = noteFilter === value ? 'all' : value
  }

  $: filteredCards = filterCards(notedCards, searchText, cardMeta)
    .slice()
    .sort((a, b) => {
      // Shows with episodes on disk first in each tab (always, since the settings cut of 2026-11-10).
      const aDisk = (a.onDisk || 0) > 0 ? 0 : 1
      const bDisk = (b.onDisk || 0) > 0 ? 0 : 1
      if (aDisk !== bDisk) return aDisk - bDisk
      return compareCards(a, b, sortKey, sortAsc, cardMeta)
    })

  $: startIndex = Math.max(0, Math.floor(scrollTop / rowHeight) - VIRTUAL_OVERSCAN)
  $: endIndex = Math.min(filteredCards.length, Math.ceil((scrollTop + viewportHeight) / rowHeight) + VIRTUAL_OVERSCAN + 1)
  $: visibleCards = filteredCards.slice(startIndex, endIndex)
  $: topPad = startIndex * rowHeight
  $: bottomPad = Math.max(0, (filteredCards.length - endIndex) * rowHeight)

  $: if (filteredCards.length) {
    const stillThere = filteredCards.some(c => c.media.id === selectedMediaId)
    if (!stillThere) {
      // Wide: keep a selected show for the side panel. Narrow: wait for an explicit click
      // so the drawer doesn't open on every tab load.
      selectedMediaId = narrow ? null : filteredCards[0].media.id
    }
  } else {
    selectedMediaId = null
  }

  $: selectedCard = filteredCards.find(c => c.media.id === selectedMediaId) || null
  // The page this Library is on: the side panel, drawn over the whole app, goes the moment another page is chosen, not at the end of
  // the page's fade, where it stayed over the next page for 220 ms and kept the arrows (review of 4 Dec).
  const ownPage = $page
  $: showDrawer = narrow && !!selectedCard && $page === ownPage

  let drawerRendered = false
  let drawerShown = false
  let lastShowDrawer = false
  let drawerCard = null
  let drawerEl = null
  let drawerOpenRaf = 0
  let drawerCloseTimer = null

  $: if (selectedCard) drawerCard = selectedCard

  async function syncDrawerOpen () {
    if (drawerCloseTimer) { clearTimeout(drawerCloseTimer); drawerCloseTimer = null }
    if (drawerOpenRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(drawerOpenRaf); drawerOpenRaf = 0 }
    drawerRendered = true
    if (prefersReducedMotion() || SUPPORTS.isTV || typeof requestAnimationFrame !== 'function') {
      drawerShown = true
      return
    }
    await tick()
    if (!showDrawer) return
    void drawerEl?.offsetHeight
    drawerOpenRaf = requestAnimationFrame(() => {
      drawerOpenRaf = 0
      if (showDrawer) drawerShown = true
    })
  }

  function syncDrawerClose () {
    if (drawerOpenRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(drawerOpenRaf); drawerOpenRaf = 0 }
    drawerShown = false
    if (drawerCloseTimer) { clearTimeout(drawerCloseTimer); drawerCloseTimer = null }
    const instant = $page !== ownPage || prefersReducedMotion() || SUPPORTS.isTV
    if (instant) {
      drawerRendered = false
    } else {
      drawerCloseTimer = setTimeout(() => {
        drawerCloseTimer = null
        if (!showDrawer) drawerRendered = false
      }, 230)
    }
  }

  $: if (showDrawer !== lastShowDrawer) {
    lastShowDrawer = showDrawer
    if (showDrawer) syncDrawerOpen()
    else syncDrawerClose()
  }

  onDestroy(() => {
    if (drawerCloseTimer) { clearTimeout(drawerCloseTimer); drawerCloseTimer = null }
    if (drawerOpenRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(drawerOpenRaf); drawerOpenRaf = 0 }
  })

  /** The list row that opened the side panel: closing the panel gives the focus back to it (remote and keyboard, look of 3 Dec). */
  let panelOpener = null
  /** @type {HTMLElement | null} */
  let drawerLayerEl = null

  function selectCard (card) {
    if (narrow) panelOpener = document.activeElement !== document.body ? document.activeElement : null
    selectedMediaId = card?.media?.id ?? null
  }

  async function closeDetails () {
    const focusWasInside = !!drawerLayerEl?.contains(document.activeElement)
    selectedMediaId = null
    // Back to the row the panel was opened from, when the focus was in the panel (it would fall to nothing when the panel goes).
    if (!focusWasInside) return
    await tick()
    if (panelOpener?.isConnected) panelOpener.focus()
  }

  // The side panel is drawn at the top of the document, as the download bar's menus are: inside the page it was painted under the
  // bottom bar and the downloads bar although set above them (phone and TV look of 3 Dec). Left in place in the UI Kit, which shows
  // the page inside its own frame.
  function portal (node, enabled = true) {
    if (!enabled) return {}
    document.body.appendChild(node)
    return { destroy () { node.parentNode?.removeChild(node) } }
  }

  // Escape closes the side panel, unless a window or menu is open over it (Delete files?, an episode's menu): that one closes first.
  function onPanelKey (/** @type {KeyboardEvent} */ e) {
    if (e.key !== 'Escape' || !showDrawer || deleteAsk || modal.length || e.defaultPrevented) return
    if (document.querySelector('.menu-layer')) return
    const top = openWindow()
    if (top && top !== drawerLayerEl) return
    closeDetails()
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
  function handlePlay (card) {
    if (!card?.media || card.media.unlinked) return
    const episode = nextPlayEpisode(card)
    if (tryPlayRemoteEpisode(card.media, episode)) return
    // Resume (force=false) when the episode is already available: a real on-disk file, or a torrent Shiru already knows about
    // (staging/seeding/completed; see `card.torrentEpisodes`), which playAnime resolves through findInCurrent or getHash. Force
    // straight to search only for a genuinely missing "next needed" episode.
    playAnime(card.media, episode, !availableEpisodes(card).has(episode))
  }

  function handleDownload (card) {
    if (!card?.media || card.media.unlinked) return
    const episode = nextDownloadEpisode(card)
    if (!episode) {
      toast.info('No missing episodes', { duration: 5000 })
      return
    }
    if (SUPPORTS.isTV && remoteServerEnabled.value) {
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
    let deleted = []
    let failed = []
    if (plan.paths.length) {
      ;({ deleted, failed } = await COMMON.deleteFiles(plan.paths))
      if (deleted?.length) removeDiskPaths(deleted)
    }
    if (plan.removeHashes.length) await untrackMany(plan.removeHashes, { destroyStore: true })
    const marked = await declineDeletedEpisodes(card.media.id, episodesGone({ plan, files: card.files, deleted, episode }))

    if (quiet) return { deleted: deleted || [], failed: failed || [], marked }
    if (failed?.length) {
      debug('Files not deleted:', failed)
      const count = `${failed.length} file${failed.length === 1 ? '' : 's'} could not be deleted.`
      toast.error('Some files were not deleted', {
        description: failed.some(f => f.code === 'not-allowed')
          ? `${count} In Settings, select your download location and library folders again, then delete again.`
          : `${count} A file may be open in the player or another program. Close it, then delete again.`,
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
    if (!card?.media || card.media.unlinked) return
    const plan = removalPlanFor(card)
    const title = anilistClient.title(card.media)
    const shared = plan.keptHashes.length > 0
    if (!plan.paths.length && !plan.removeHashes.length) {
      if (shared) {
        toast.warning('Nothing deleted', {
          description: `"${title}" was downloaded together with another show, so its files stay. To delete them, delete that download in Downloads, at the bottom of the Library.`,
          duration: 9000
        })
      } else toast.warning('Nothing to delete', { duration: 6000 })
      return
    }
    const confirmed = await askConfirm({
      title: `Delete all downloaded files for "${title}"?`,
      message: shared ? 'Episodes that were downloaded together with another show stay.' : '',
      detail: 'This does not remove the anime from your list.',
      confirmLabel: 'Delete files',
      danger: true
    })
    if (!confirmed) return
    await carryOutRemoval(card, plan, { label: shared ? 'Episodes downloaded together with another show were kept.' : '' })
  }

  async function handleRemoveEpisode (card, episode) {
    if (!card?.media || card.media.unlinked) return
    const plan = removalPlanFor(card, episode)
    if (!plan.paths.length && !plan.removeHashes.length) {
      if (plan.keptHashes.length) {
        toast.warning('Nothing deleted', {
          description: `Episode ${episode} was downloaded together with another show, so its file stays. To delete it, delete that download in Downloads, at the bottom of the Library.`,
          duration: 9000
        })
      } else toast.warning('Nothing to delete', { duration: 5000 })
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
    const media = card?.media
    if (!media?.mediaListEntry || media.unlinked || !Number.isFinite(nextEpisode)) return
    const total = card.total || media.episodes || 0
    let status = media.mediaListEntry.status || 'CURRENT'
    if (total > 0 && nextEpisode >= total && status !== 'REPEATING') status = 'COMPLETED'
    const fuzzyDate = Helper.getFuzzyDate(media, status)
    const rawScore = media.mediaListEntry.score || 0
    const variables = {
      id: media.id,
      idMal: media.idMal,
      status,
      episode: nextEpisode,
      // Same as Scoring.svelte: AniList mutation expects scoreRaw (0–100).
      score: Helper.isAniAuth() ? (rawScore * 10) : rawScore,
      repeat: media.mediaListEntry.repeat || 0,
      lists: media.mediaListEntry.customLists?.filter(list => list.enabled).map(list => list.name) || [],
      ...fuzzyDate
    }
    try {
      const res = await Helper.entry(media, variables)
      const entry = res?.data?.SaveMediaListEntry
      if (!entry) {
        toast.error('Your progress was not saved', {
          description: anilistClient.title(media),
          duration: 5000
        })
        return
      }
      // Keep the active list row in sync without a full refetch.
      const mediaId = media.id
      lists = Object.fromEntries(
        Object.entries(lists).map(([key, mediaList]) => [
          key,
          (mediaList || []).map(item =>
            item.id === mediaId
              ? { ...item, mediaListEntry: { ...item.mediaListEntry, ...entry, progress: entry.progress ?? nextEpisode } }
              : item
          )
        ])
      )
      if (!listSource) setCachedLibraryLists(lists)
    } catch (err) {
      console.error('progress update failed', err)
      toast.error('Your progress was not saved', {
        raw: err,
        description: 'Try again in a moment.',
        duration: 5000
      })
    }
  }
  // A window the panel opens (Details, the release picker, Fix the search) goes over it: the panel steps back under the windows' layer
  // while one is open, and the remote's arrows stay in that window (review of 3 Dec).
  $: windowOver = Object.keys($modal || {}).length > 0 || $overridesPanelOpen

  let lastRandomMediaId = null
  function pickRandomAnime () {
    const pool = filteredCards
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
    selectedMediaId = picked.media.id
    modal.open(modal.ANIME_DETAILS, picked.media)
    toast.success(`Random pick: ${anilistClient.title(picked.media)}`, { duration: 4_000 })
  }
</script>

<svelte:window on:keydown={onPanelKey} />
<!-- no-size: a TV's list has one column fewer (owner rule R528, review of 4 Dec). -->
<div class='root library-page bg-dark d-flex flex-column h-full w-full overflow-hidden' class:no-size={SUPPORTS.isTV}>
  <!-- One toolbar row, as on the seasonal page's header: title, status tabs, filter. -->
  <div class='toolbar w-full status-transition px-20 pb-10 flex-shrink-0 d-flex align-items-center' class:pt-28px={!$status.match(/offline/i)} class:pt-15={$status.match(/offline/i)}>
    <h2 class='m-0 font-weight-semi-bold font-size-24 flex-shrink-0'>Library</h2>
    <div class='tabs-slot flex-1 mw-0'>
      {#if canAccessLibrary() && !loadingLists && !listsError}
        <StatusTabs {buckets} active={activeStatus} onSelect={selectStatus} />
      {:else if canAccessLibrary() && loadingLists}
        <div class='sk-status-tabs d-flex flex-nowrap align-items-center' aria-hidden='true'>
          {#each [9.6, 8.8, 10.6, 7.8, 8.4] as w, i (i)}
            <div class='skeloader bg-ske rounded sk-tab-pill' style='width: {w}rem' />
          {/each}
        </div>
      {/if}
    </div>
    <div class='d-flex align-items-center flex-shrink-0' style='gap: 0.75rem;'>
        <button
          type='button'
          class='btn bg-dark-very-light h-40 d-flex align-items-center font-weight-semi-bold shadow-none border-0 flex-shrink-0'
          style='gap: 0.55rem; padding: 0 1.2rem;'
          title='Pick a random anime from this tab'
          disabled={!filteredCards.length}
          on:click={pickRandomAnime}
        >
          <Shuffle size='1.6rem' />
          <span>Random</span>
        </button>
        {#if SUPPORTS.isPhone && !SUPPORTS.isTV}
          <button
            type='button'
            class='btn bg-dark-very-light h-40 d-flex align-items-center font-weight-semi-bold shadow-none border-0 flex-shrink-0 phone-downloads-trigger'
            title='Downloads'
            on:click={() => { drawerRequest.value = { sort: 'size' } }}
          >
            <span>Downloads</span>
          </button>
        {/if}
      <div class='input-group filter-input h-40 flex-shrink-0'>
        <Search size='2.6rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' />
        <input
          type='search'
          class='form-control bg-dark-very-light pl-40 rounded-3 h-40 text-truncate'
          autocomplete='off'
          spellcheck='false'
          data-option='search'
          placeholder='Filter by title or note'
          bind:value={searchText} />
      </div>
    </div>
  </div>

  <div class='content flex-1 overflow-hidden px-20 pb-20 d-flex flex-column min-h-0'>
    <RemoteStatusBanner />
    {#if isOfflineCacheSupported() && offlineMediaIds.size > 0}
      <div class='d-flex align-items-center mb-10' style='gap: 0.8rem;'>
        <button
          type='button'
          class='btn btn-sm {offlineOnly ? "btn-primary" : "bg-dark-light text-muted"} shadow-none border-0'
          on:click={() => { offlineOnly = !offlineOnly }}
        >
          Offline on phone ({offlineList.length} ep{offlineList.length === 1 ? '' : 's'})
        </button>
        {#if offlineOnly}
          <span class='font-size-12 text-muted'>Showing shows saved on this phone for airplane mode.</span>
        {/if}
      </div>
    {/if}
    {#if usesTemporaryFolder($appSettings)}
      <!-- No download folder chosen (owner 2026-11-10): say where downloads go, that it is temporary, and offer the choice; signed
         in or not (a signed-out viewer downloads too). -->
      <div class='temp-folder d-flex align-items-center flex-wrap text-muted font-size-13 mb-10'>
        <span>Downloads go to a temporary folder{#if $temporaryFolder}&nbsp;(<span class='text-white'>{$temporaryFolder}</span>){/if}. Files there are not kept safely: your system or a clean-up tool can delete them.</span>
        <button type='button' class='btn btn-sm bg-dark-light shadow-none border-0' on:click={pickDownloadFolder}>Choose a folder</button>
      </div>
    {/if}
    {#if !canAccessLibrary()}
      <div class='phone-lib-empty text-muted py-40 text-center'>
        <div class='phone-lib-empty-title'>Your offline library</div>
        <div class='phone-lib-empty-sub'>Add anime from Home or Search to track shows and progress locally, or sign in with AniList or MyAnimeList.</div>
        <div class='phone-lib-empty-actions'>
          <button type='button' class='phone-lib-signin-btn' on:click={() => page.navigateTo(page.SEARCH)}>Browse anime</button>
          <button type='button' class='phone-lib-secondary-btn' on:click={() => modal.open(modal.PROFILE)}>Sign in</button>
        </div>
      </div>
    {:else if loadingLists}
      {#if !SUPPORTS.isTV}
        <div class='storage-line d-flex align-items-center flex-wrap mb-10' aria-hidden='true'>
          <div class='skeloader bg-ske rounded sk-storage-a' />
          <div class='skeloader bg-ske rounded sk-storage-b' />
        </div>
      {/if}
      <div class='library-split flex-1 min-h-0 d-flex' aria-busy='true'>
        <div class='list-pane flex-1 min-h-0 d-flex flex-column overflow-hidden'>
          <div class='list-scroll overflow-y-hidden flex-1 min-h-0'>
            <div class='library-list w-full'>
              <div class='library-head' role='row'>
                {#each VISIBLE_COLUMNS as column (column.key)}
                  <div class='head-cell col-{column.key}'>
                    <span class='sort-btn sort-{column.align} sk-head-label'>{column.label}</span>
                  </div>
                {/each}
              </div>
              {#each Array.from({ length: 10 }) as _, i (i)}
                <LibraryRowSk index={i} />
              {/each}
            </div>
          </div>
        </div>
        {#if !narrow}
          <div class='details-pane flex-shrink-0 min-h-0 d-flex flex-column overflow-hidden' aria-hidden='true'>
            <div class='sk-details-panel d-flex flex-column flex-1 min-h-0'>
              <div class='skeloader bg-ske sk-details-banner' />
              <div class='sk-details-body d-flex flex-column'>
                <div class='d-flex align-items-end sk-details-hero'>
                  <div class='skeloader bg-ske rounded sk-details-poster flex-shrink-0' />
                  <div class='flex-1 mw-0 d-flex flex-column sk-details-meta'>
                    <div class='skeloader bg-ske rounded sk-details-title' />
                    <div class='skeloader bg-ske rounded sk-details-sub' />
                  </div>
                </div>
                <div class='d-flex sk-details-actions'>
                  <div class='skeloader bg-ske rounded sk-details-btn' />
                  <div class='skeloader bg-ske rounded sk-details-btn-sm' />
                </div>
                <div class='d-flex flex-column sk-details-eps'>
                  {#each [0, 1, 2, 3, 4] as idx (idx)}
                    <div class='skeloader bg-ske rounded sk-details-ep' />
                  {/each}
                </div>
              </div>
            </div>
          </div>
        {/if}
      </div>
    {:else if listsError}
      <div class='text-muted py-40 text-center'>
        <div class='mb-15'>Could not load your lists. Check your connection and try again.</div>
        <button type='button' class='btn btn-sm bg-dark-light shadow-none border-0' on:click={() => refreshLists(true)}>Try again</button>
      </div>
    {:else}
      <!-- Space on disk: what the Library's shows take (each file once), each drive's free space, and downloads no show claims
           (opens the download bar, biggest first). In select mode the line is the selection's bar. Not on a TV, which streams and
           keeps nothing (owner rule R528, review of 4 Dec). -->
      {#if !SUPPORTS.isTV}
      <div class='storage-line d-flex align-items-center flex-wrap text-muted mb-10' bind:this={storageLine}>
        {#if selectMode}
          <span class='text-white'>{checked.size} {checked.size === 1 ? 'show' : 'shows'} · {formatBytes(checkedBytes)}</span>
          <span class='storage-hint'>Hold Shift and click to select everything in between.</span>
          <button type='button' class='btn btn-sm bg-dark-light shadow-none border-0' on:click={selectWatchedFinished}>Select watched and finished</button>
          <button type='button' class='btn btn-sm delete-action-btn shadow-none' disabled={!checked.size} on:click={askDelete}>Delete files…</button>
          <button type='button' class='btn btn-sm btn-link text-muted' on:click={endSelect}>Cancel</button>
        {:else}
          <span>Library: {formatBytes(usedBytes)}</span>
          {#each drives as drive (drive.drive)}
            <span class='drive' title={`Library ${formatBytes(drive.library)} · other files ${formatBytes(Math.max(0, drive.total - drive.free - drive.library))} · free ${formatBytes(drive.free)}`}>
              <span class='drive-bar' aria-hidden='true'><span class='drive-lib' style='width: {Math.min(100, (drive.library / drive.total) * 100)}%'></span><span class='drive-other' style='width: {Math.max(0, Math.min(100, ((drive.total - drive.free - drive.library) / drive.total) * 100))}%'></span></span>
              <span class='drive-text'>Free on {drive.drive.replace(/\\$/, '')} {formatBytes(drive.free)} of {formatBytes(drive.total)}</span>
            </span>
          {/each}
          {#if otherBytes > 0}
            <button
              type='button'
              class='btn btn-link btn-sm text-muted p-0 other-link'
              title='Downloads in the Downloads bar not tied to a show in your Library (unfinished, paused, or not on your list). Click to open Downloads.'
              on:click={() => { drawerRequest.value = { sort: 'size' } }}
            >Other downloads: {formatBytes(otherBytes)}</button>
          {/if}
          <!-- The files the viewer placed under a show themselves ("Wrong show…"), with the way back for each. -->
          <PlacedFiles />
          <button type='button' class='btn btn-sm bg-dark-light shadow-none border-0 select-btn' disabled={!usedBytes} on:click={startSelect}>Select</button>
        {/if}
      </div>
      {/if}
      {#if tabHasNotes}
        <div class='note-filters d-flex align-items-center flex-shrink-0 mb-10' transition:smoothSlide|global={{ duration: 160 }} role='group' aria-label='Filter by note'>
          <button type='button' class='note-chip' class:on={noteFilter === 'all'} aria-pressed={noteFilter === 'all'} on:click={() => { noteFilter = 'all' }}>All</button>
          <button type='button' class='note-chip' class:on={noteFilter === 'has_note'} aria-pressed={noteFilter === 'has_note'} on:click={() => chooseNoteFilter('has_note')}>Has note</button>
          {#each noteChips as item (item.key)}
            <button type='button' class='note-chip tinted' class:on={noteFilter === `label:${item.key}`} style:--note-hue={item.hue.hex} aria-pressed={noteFilter === `label:${item.key}`} on:click={() => chooseNoteFilter(`label:${item.key}`)}>
              <span class='note-chip-label text-truncate'>{item.label}</span><span class='note-chip-count'>{item.count}</span>
            </button>
          {/each}
          <button type='button' class='note-chip' class:on={noteFilter === 'no_note'} aria-pressed={noteFilter === 'no_note'} on:click={() => chooseNoteFilter('no_note')}>No note</button>
        </div>
      {/if}
      <div class='library-split flex-1 min-h-0 d-flex'>
        <!-- The torrent modal's Raw list table: one framed block, a sticky shaded header, dense rows. -->
        <div class='list-pane flex-1 min-h-0 d-flex flex-column overflow-hidden'>
          {#if !filteredCards.length}
            {#if !searchText.trim() && noteFilter === 'all' && !allCards.length && !listSource && !Helper.isAuthorized()}
              <div class='phone-lib-empty text-muted py-40 text-center'>
                <div class='phone-lib-empty-title'>Your offline library is empty</div>
                <div class='phone-lib-empty-sub'>Shows you watch or add from Home and Search are saved locally with no account needed, and synced automatically with Shiru on your network.</div>
                <div class='phone-lib-empty-actions'>
                  <button type='button' class='phone-lib-signin-btn' on:click={() => page.navigateTo(page.SEARCH)}>Browse anime</button>
                  <button type='button' class='phone-lib-secondary-btn' on:click={() => modal.open(modal.PROFILE)}>Sign in</button>
                </div>
              </div>
            {:else}
              <div class='text-muted py-40 text-center'>{searchText.trim() || noteFilter !== 'all' ? 'No shows match your filter.' : 'Nothing here yet.'}</div>
            {/if}
          {:else}
            <div class='list-scroll overflow-y-auto flex-1 min-h-0' use:observeList on:scroll={onListScroll}>
              <div class='library-list w-full'>
                <div class='library-head' role='row'>
                  {#each VISIBLE_COLUMNS as column (column.key)}
                    <div class='head-cell col-{column.key}' class:sorted={sortKey === column.key} class:with-note={column.key === 'title' && (tabHasNotes || sortKey === 'note')}>
                      <button type='button' class='sort-btn sort-{column.align}' on:click={() => setSort(column.key)}>
                        <span>{column.label}</span>
                        {#if sortKey === column.key}
                          {#if sortAsc}<ChevronUp size='1.4rem' />{:else}<ChevronDown size='1.4rem' />{/if}
                        {/if}
                      </button>
                      <!-- The notes have no column of their own: each row's note ends its title line, and its order button ends
                           the Title heading, right above them. -->
                      {#if column.key === 'title' && (tabHasNotes || sortKey === 'note')}
                        <button type='button' class='sort-btn sort-note' class:active={sortKey === 'note'} on:click={() => setSort('note')}>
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
                {#if bottomPad > 0}
                  <div class='virtual-spacer' style='height: {bottomPad}px' aria-hidden='true'></div>
                {/if}
              </div>
            </div>
          {/if}
        </div>

        {#if !narrow}
          <div class='details-pane flex-shrink-0 min-h-0 d-flex flex-column overflow-hidden'>
            <LibraryDetailsPanel
              card={selectedCard}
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

  {#if drawerRendered && drawerCard}
    <div class='details-drawer-layer' class:drawer-open={drawerShown} class:under-window={windowOver} bind:this={drawerLayerEl} use:portal={!listSource}>
      <button
        type='button'
        class='drawer-scrim'
        tabindex='-1'
        aria-label='Close details'
        on:click={closeDetails}
      ></button>
      <div class='details-drawer' bind:this={drawerEl}>
        <LibraryDetailsPanel
          card={drawerCard}
          drawer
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
    gap: 1.6rem;
  }
  .filter-input {
    width: min(30rem, 30vw);
  }
  .library-split {
    gap: 1.5rem;
    min-height: 0;
  }
  .list-pane {
    min-width: 0;
    border: 0.1rem solid hsla(0, 0%, 100%, 0.08);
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
  .details-drawer-layer:not(.drawer-open) {
    pointer-events: none;
  }
  /* A computer with a mouse: the panel stays under the sidebar and the mini player, as before it was drawn over the whole app
     (review of 4 Dec). */
  @media (hover: hover) and (pointer: fine) {
    :global(:root:not(.tv)) .details-drawer-layer:not(.under-window) {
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
    background: rgba(0, 0, 0, 0.45);
    padding: 0;
    scale: 1 !important;
    opacity: 0;
    transition: opacity 210ms ease;
  }
  .details-drawer-layer.drawer-open .drawer-scrim {
    opacity: 1;
  }
  .details-drawer-layer:not(.drawer-open) .drawer-scrim {
    transition: opacity 170ms ease;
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
  .details-drawer {
    position: relative;
    z-index: 1;
    width: min(42rem, 92vw);
    height: 100%;
    box-shadow: -1.2rem 0 3.2rem rgba(0, 0, 0, 0.45);
    transform: translate3d(100%, 0, 0);
    transition: transform 280ms cubic-bezier(0.32, 0.72, 0, 1);
  }
  .details-drawer-layer.drawer-open .details-drawer {
    transform: translate3d(0, 0, 0);
  }
  .details-drawer-layer:not(.drawer-open) .details-drawer {
    transition: transform 210ms cubic-bezier(0.4, 0, 1, 1);
  }
  @media (prefers-reduced-motion: reduce) {
    .details-drawer, .drawer-scrim {
      transition: none !important;
    }
  }
  /* A phone: the panel takes the whole width, so its buttons keep their whole labels (360-pixel phone look of 3 Dec). */
  @media (max-width: 575px) {
    .details-drawer {
      width: 100%;
    }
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
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.08);
  }
  .head-cell {
    padding: 0 1rem;
    font-size: 1.25rem;
    font-weight: 600;
    color: rgba(255, 255, 255, 0.6);
    min-width: 0;
  }
  .head-cell.sorted {
    color: #fff;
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
    scale: 1 !important;
  }
  .sort-btn:hover {
    color: #fff;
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
    color: rgba(255, 255, 255, 0.6);
  }
  .sort-note.active {
    color: #fff;
  }
  /* The notes of the tab's shows, each a filter: one row that scrolls sideways where it has no room. */
  .note-filters {
    gap: 0.6rem;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
    white-space: nowrap;
  }
  .note-filters::-webkit-scrollbar {
    display: none;
  }
  .note-chip {
    --note-hue: #94a3b8;
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 0.6rem;
    max-width: 24rem;
    height: 2.8rem;
    padding: 0 1rem;
    border: 0;
    border-radius: 0.5rem;
    background: hsla(0, 0%, 100%, 0.05);
    box-shadow: inset 0 0 0 1px hsla(0, 0%, 100%, 0.08);
    color: rgba(255, 255, 255, 0.72);
    font: inherit;
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1.3;
    cursor: pointer;
    scale: 1 !important;
    transition: background-color 0.12s ease, box-shadow 0.12s ease, color 0.12s ease;
  }
  .note-chip:hover,
  .note-chip:focus-visible {
    background: hsla(0, 0%, 100%, 0.1);
    color: #fff;
  }
  .note-chip.on {
    background: hsla(0, 0%, 100%, 0.16);
    box-shadow: inset 0 0 0 1px hsla(0, 0%, 100%, 0.3);
    color: #fff;
  }
  /* A note's own chip, in the colour it has on the rows. */
  .note-chip.tinted {
    background: rgba(148, 163, 184, 0.16);
    background: color-mix(in srgb, var(--note-hue) 14%, transparent);
    box-shadow: inset 0 0 0 1px rgba(148, 163, 184, 0.3);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--note-hue) 26%, transparent);
    color: #e2e8f0;
    color: color-mix(in srgb, var(--note-hue) 55%, #ffffff);
  }
  .note-chip.tinted:hover,
  .note-chip.tinted:focus-visible {
    background: rgba(148, 163, 184, 0.28);
    background: color-mix(in srgb, var(--note-hue) 26%, transparent);
  }
  .note-chip.tinted.on {
    background: rgba(148, 163, 184, 0.4);
    background: color-mix(in srgb, var(--note-hue) 38%, transparent);
    box-shadow: inset 0 0 0 1px rgba(148, 163, 184, 0.8);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--note-hue) 80%, transparent);
    color: #fff;
  }
  .note-chip-label {
    min-width: 0;
  }
  .note-chip-count {
    flex: none;
    font-variant-numeric: tabular-nums;
    opacity: 0.7;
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
    .note-chip {
      height: 3.8rem;
      padding: 0 1.3rem;
      font-size: 1.4rem;
    }
  }
  /* A TV: column names big enough to read from the sofa (review of 4 Dec), plus Tier 2/4 focus pills. */
  :global(:root.tv) .head-cell {
    font-size: 1.4rem;
  }
  :global(:root.tv) .note-filters {
    padding-top: 0.35rem;
    padding-bottom: 0.35rem;
  }
  :global(:root.tv) .note-chip {
    transition: background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .note-chip {
    font-size: 1.45rem;
  }
  :global(:root.tv) .note-chip:focus,
  :global(:root.tv) .sort-btn:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    border-color: transparent !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .sort-btn:focus {
    border-radius: 0.5rem;
  }
  :global(:root.tv) .phone-lib-signin-btn {
    background: var(--tv-primary-rest-bg, rgba(255, 255, 255, 0.22)) !important;
    color: #ffffff !important;
    border: 1px solid var(--tv-primary-rest-border, rgba(255, 255, 255, 0.14)) !important;
    opacity: 1 !important;
    transition: transform var(--tv-out, 120ms) var(--tv-ease-out, cubic-bezier(0.4, 0, 1, 1)), background-color var(--tv-color-dur, 110ms) ease, color var(--tv-color-dur, 110ms) ease;
  }
  :global(:root.tv) .phone-lib-signin-btn:focus {
    outline: none !important;
    opacity: 1 !important;
    background: #ffffff !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    border-color: transparent !important;
    transform: scale(var(--tv-scale-cta, 1.065));
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .note-chip:focus .note-chip-count,
  :global(:root.tv) .sort-btn:focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
    opacity: 0.8;
  }
  @media (hover: none) and (pointer: none) {
    .head-cell {
      font-size: 1.4rem;
    }
    .note-chip {
      font-size: 1.45rem;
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
  /* A narrow window (open work 9.26: at 320 pixels the "Completed" tab, the titles and the Episodes column were cut off). No word
     changes and nothing wraps inside a text: the tabs take their own row under the title and the search and fold onto a second row
     of tabs when they do not fit; the list keeps the width its columns need and scrolls sideways. */
  /* A tablet or a phone held sideways: the status tabs take their own row under the title and the search.
     On TV at 0.64vw (156rem wide), the single-row PC toolbar fits cleanly without wrapping. */
  @media (pointer: coarse) and (max-width: 960px) {
    .toolbar {
      flex-wrap: wrap;
      row-gap: 1rem;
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
  }
  @media (max-width: 640px) {
    .toolbar {
      flex-wrap: wrap;
      row-gap: 1rem;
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
  /* Android Phone Library: clean header, warm empty state, vertical show cards (zero 2D horizontal table panning!). */
  .phone-lib-empty {
    max-width: 320px;
    margin: 24px auto;
    padding: 28px 20px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
  }
  .phone-lib-empty-title {
    font-size: 18px;
    font-weight: 800;
    color: hsla(0, 0%, 100%, 0.92);
  }
  .phone-lib-empty-sub {
    font-size: 14px;
    line-height: 20px;
    color: hsla(0, 0%, 100%, 0.58);
    margin-bottom: 8px;
  }
  .phone-lib-empty-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
  }
  .phone-lib-signin-btn {
    min-width: 132px;
    height: 40px;
    padding: 0 20px;
    border: 0;
    border-radius: 8px;
    background: #ffffff;
    color: hsl(220, 12%, 7%);
    font-size: 14px;
    font-weight: 700;
  }
  .phone-lib-secondary-btn {
    min-width: 108px;
    height: 40px;
    padding: 0 18px;
    border: 1px solid hsla(0, 0%, 100%, 0.16);
    border-radius: 8px;
    background: hsla(0, 0%, 100%, 0.06);
    color: hsla(0, 0%, 100%, 0.88);
    font-size: 14px;
    font-weight: 600;
  }
  :global(:root.phone) .toolbar {
    padding-top: calc(max(12px, var(--safe-area-top, 0px)) + 4px) !important;
    padding-left: 16px !important;
    padding-right: 16px !important;
    padding-bottom: 10px !important;
    gap: 10px !important;
  }
  :global(:root.phone) .toolbar h2 {
    font-size: 24px !important;
    font-weight: 800 !important;
  }
  :global(:root.phone) .toolbar > .d-flex {
    flex: 1 1 100%;
    order: 2;
    gap: 8px !important;
  }
  :global(:root.phone) .toolbar .filter-input {
    flex: 1 1 auto !important;
    height: 40px !important;
  }
  :global(:root.phone) .toolbar .filter-input input {
    height: 40px !important;
    border-radius: 8px !important;
    background: var(--phone-surface-2, hsl(220, 10%, 16%)) !important;
  }
  :global(:root.phone) .content {
    padding-left: 16px !important;
    padding-right: 16px !important;
    padding-bottom: 12px !important;
  }
  :global(:root.phone) .list-pane {
    border: 0 !important;
    background: transparent !important;
  }
  :global(:root.phone) .list-scroll {
    overflow-x: hidden !important;
  }
  :global(:root.phone) .library-head {
    display: none !important;
  }
  :global(:root.phone) .library-list {
    display: flex !important;
    flex-direction: column !important;
    gap: 10px;
    width: 100% !important;
    min-width: 0 !important;
  }
  :global(:root.phone) .list-scroll .library-list :global(.library-row) {
    display: flex !important;
    flex-direction: column !important;
    align-items: stretch !important;
    gap: 10px;
    padding: 12px !important;
    border-radius: 14px !important;
    border: 0 !important;
    background: var(--phone-surface-1, hsl(220, 10%, 11%));
    width: 100% !important;
    height: auto !important;
  }
  :global(:root.phone) .list-scroll .library-list :global(.library-row.selected),
  :global(:root.phone) .list-scroll .library-list :global(.library-row:active) {
    background: var(--phone-surface-2, hsl(220, 10%, 16%));
  }
  :global(:root.phone) .list-scroll .library-list :global(.library-row .col) {
    padding: 0 !important;
    width: 100% !important;
    text-align: left !important;
  }
  :global(:root.phone) .list-scroll .library-list :global(.library-row .col-episodes),
  :global(:root.phone) .list-scroll .library-list :global(.library-row .col-size),
  :global(:root.phone) .list-scroll .library-list :global(.library-row .col-score) {
    display: inline-block;
    width: auto !important;
    font-size: 12.5px;
    margin-right: 10px;
  }
  .storage-line {
    gap: 0.6rem 1.6rem;
    min-height: 3.2rem;
    font-size: 1.3rem;
    line-height: 1.3;
    /* App.svelte sets white-space: pre-line on .content-wrapper; keep inline stats on one level line. */
    white-space: normal;
  }
  .temp-folder {
    gap: 0.6rem 1.2rem;
    font-size: 1.3rem;
    line-height: 1.3;
    white-space: normal;
  }
  .drive {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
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
    background: hsla(0, 0%, 100%, 0.08);
  }
  .drive-lib {
    background: hsla(0, 0%, 100%, 0.55);
  }
  .drive-other {
    background: hsla(0, 0%, 100%, 0.22);
  }
  .storage-hint {
    font-size: 1.2rem;
  }
  .other-link {
    display: inline-flex;
    align-items: center;
    height: auto;
    font-size: inherit;
    line-height: inherit;
    border: 0;
    text-decoration: underline dotted;
  }
  .delete-action-btn {
    background: hsl(352, 68%, 42%);
    border: 0.1rem solid hsla(352, 85%, 64%, 0.35);
    color: #fff;
    font-weight: 600;
  }
  .delete-action-btn:hover:not(:disabled) {
    background: hsl(352, 74%, 48%);
    border-color: hsla(352, 88%, 70%, 0.5);
    color: #fff;
  }
  @media (pointer: coarse) {
    .storage-line .btn:not(.other-link) { height: 3.8rem; line-height: 3.8rem; }
    .other-link { min-height: 3.8rem; }
    /* Select as tall as a button and its word readable on a phone (it was 33 pixels with 10.4-pixel text; review of 4 Dec). */
    .storage-line .btn.select-btn {
      position: relative;
      height: 4.2rem;
      line-height: 4.2rem;
      font-size: 1.3rem;
    }
    /* "Other downloads" with an unseen area above and below it for the finger, as Select has: it was 33 pixels tall on a phone
       and 28 held sideways (review of 4 Dec). */
    .other-link {
      position: relative;
    }
    .other-link::after {
      content: '';
      position: absolute;
      inset: -0.5rem 0;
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
    .note-filters {
      margin-bottom: 0.6rem !important;
    }
    .note-chip {
      height: 3.2rem;
    }
    .temp-folder {
      margin-bottom: 0.6rem !important;
    }
    .storage-line .btn:not(.other-link) { height: 3.2rem; line-height: 3.2rem; }
    .other-link { min-height: 3.2rem; }
    /* Select keeps the tighter height here, with an unseen area round it as tall as a button for the finger (review of 4 Dec). */
    .storage-line .btn.select-btn::after {
      content: '';
      position: absolute;
      inset: -0.5rem 0;
    }
  }
  .sk-status-tabs {
    gap: 0.4rem;
    overflow: hidden;
  }
  .sk-tab-pill {
    height: 3.4rem;
    flex-shrink: 0;
  }
  .sk-storage-a {
    width: 11rem;
    height: 1.4rem;
  }
  .sk-storage-b {
    width: 22rem;
    height: 1.4rem;
  }
  .sk-head-label {
    pointer-events: none;
  }
  .sk-details-panel {
    border: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    border-radius: 0.4rem;
    overflow: hidden;
    background: var(--dark-color);
  }
  .sk-details-banner {
    width: 100%;
    height: 12rem;
    flex-shrink: 0;
  }
  .sk-details-body {
    padding: 1.4rem;
    gap: 1.4rem;
    margin-top: -4.2rem;
    position: relative;
    z-index: 1;
  }
  .sk-details-hero {
    gap: 1.2rem;
  }
  .sk-details-poster {
    width: 7.4rem;
    aspect-ratio: 152 / 220;
    border: 0.2rem solid var(--dark-color);
  }
  .sk-details-meta {
    gap: 0.65rem;
    padding-bottom: 0.4rem;
  }
  .sk-details-title {
    width: 82%;
    height: 1.8rem;
  }
  .sk-details-sub {
    width: 56%;
    height: 1.25rem;
  }
  .sk-details-actions {
    gap: 0.8rem;
  }
  .sk-details-btn {
    flex: 1 1 0;
    height: 3.6rem;
  }
  .sk-details-btn-sm {
    width: 8.5rem;
    height: 3.6rem;
  }
  .sk-details-eps {
    gap: 0.6rem;
  }
  .sk-details-ep {
    width: 100%;
    height: 4.4rem;
  }
</style>
