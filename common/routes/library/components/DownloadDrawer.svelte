<script context='module'>
  import { onDestroy, tick } from 'svelte'
  import { writable } from 'simple-store-svelte'
  import { toast } from 'svelte-sonner'
  import { click } from '@/modules/lib/click.js'
  import { matchPhrase } from '@/modules/util.js'
  import { settings } from '@/modules/settings.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { prefersReducedMotion } from '@/modules/motion.js'
  import { TORRENT, COMMON } from '@/modules/bridge.js'
  import { loadingSession, loadedTorrent, completedTorrents, seedingTorrents, stagingTorrents, stagedTargetMemory, pause, resume, complete, reannounce, untrackMany, setDownloadPriority, isDownloadLinkText, openPastedDownloadLink } from '@/modules/torrent.js'
  import { scanLibraryFolders, verifyDiskMap } from '@/modules/library/index.js'
  import { formatBytes } from '@/modules/library/storage.js'
  import { downloadCounts, downloadsHeading, seedingLimitReached } from '@/modules/downloadCounts.js'
  import { DOWNLOAD_SORT_OPTIONS, normalizeDownloadSort, sortDownloads } from '@/modules/downloadSort.js'
  import { WORDS } from '@/modules/plainWords.js'
  import { drawerRequest } from '@/modules/library/drawerRequest.js'
  import { applyRowSelection, pruneSelection } from '@/modules/library/downloadSelection.js'
  import { askConfirm } from '@/modules/confirmDialog.js'
  import { page, registerBackOverlay } from '@/modules/navigation.js'
  import { checkedFilesWords } from '@/routes/library/components/downloadWords.js'
  import TorrentCard from '@/routes/library/components/DownloadRow.svelte'
  import DecisionBanner from '@/components/banner/DecisionBanner.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import { Search, RefreshCw, TriangleAlert, ChevronUp, ChevronLeft, ChevronRight, Pause, Play, X, ArrowDownWideNarrow } from 'lucide-svelte'
  import { cache, mediaCache } from '@/modules/cache.js'
  import { getId } from '@/modules/anime/animehash.js'
  import AnimeResolver from '@/modules/anime/animeresolver.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { waitingShows, removeWaitingShow } from '@/modules/seasonal/grab/waitingForRelease.js'
  import { bulkDownloadJobs, cancelBulkDownloadJob } from '@/modules/seasonal/grab/bulkQueue.js'
  import { declineGrabs } from '@/modules/seasonal/grab/client.js'
  import { markedWrong } from '@/modules/library/wrongEpisode.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { windowControls } from '@/modules/lib/windowFocus.js'
  import { openWindow } from '@/modules/lib/dpadNavigate.js'
  import { ensureBody, portal, clampMenuPosition, openedByKeys, createMenuFocusKeeper } from '@/modules/lib/contextMenu.js'
  import { hoverTip } from '@/modules/lib/hoverTip.js'

  /** Whether the app-level bottom Downloads bar is currently visible (used so DecisionBanner sits inline instead of stacking a second bar). */
  export const downloadDrawerVisible = writable(false)

  /** "episode 4", "episodes 3-5, 9": a waiting row's episodes in short. @param {number[]} eps */
  function episodesText (eps) {
    const parts = []
    for (let i = 0; i < eps.length; i++) {
      let j = i
      while (j + 1 < eps.length && eps[j + 1] === eps[j] + 1) j++
      parts.push(j > i ? `${eps[i]}-${eps[j]}` : `${eps[i]}`)
      i = j
    }
    return `${eps.length === 1 ? 'episode' : 'episodes'} ${parts.join(', ')}`
  }
  /** @param {number} id */
  // A waiting row's show by name, never by number (audit 2026-11-11): the list entry's show, the app's stored data, the title the
  // release window stored, and for a show known by none of these its data is asked for once.
  const knownTitle = (row) => anilistClient.title(row.media) || anilistClient.title(cache.getMedia(row.anilistId)) || row.title || null
  const fetchedTitle = (row) => Promise.resolve(cache.requestMedia(row.anilistId)).then((media) => anilistClient.title(media) || 'A show (title not loaded)', () => 'A show (title not loaded)')
</script>
<script>
  import { cutText } from '@/modules/lib/cutText.js'
  /** True only for the single app-level drawer mounted in App.svelte (not UI Kit copies). */
  export let appLevel = false

  let containerEl
  let searchText = ''
  let open = false
  // On the Library page the drawer is always docked, and it starts folded each time the app opens (owner 2026-11-09: "Start library
  // tab with downloading tab folded").
  let libraryOpen = false
  let showAdvanced = false
  let scanning = false
  let scanErrors = []
  /** @type {{ free: number, total: number } | null} */
  let drawerDiskSpace = null
  let lastDiskCheckAt = 0

  async function refreshDrawerDiskSpace () {
    if (SUPPORTS.isAndroid || SUPPORTS.isTV) return
    const now = Date.now()
    if (now - lastDiskCheckAt < 5000 && drawerDiskSpace) return
    lastDiskCheckAt = now
    try {
      const target = String($settings.torrentPathNew || '').trim() || await COMMON.defaultDownloadFolder()
      if (!target) return
      const info = await COMMON.diskSpaceFor(target)
      if (info && Number.isFinite(info.free) && info.free >= 0) drawerDiskSpace = info
    } catch {}
  }

  $: pausableActiveStaging = ($stagingTorrents || []).filter((t) => t?.infoHash && !t.paused && !t.torbox && (t.progress ?? 0) < 1)
  $: resumablePausedStaging = ($stagingTorrents || []).filter((t) => t?.infoHash && t.paused && !t.torbox && (t.progress ?? 0) < 1)
  $: hasNoSpace = ($stagingTorrents || []).some((t) => t?.noSpace)
  $: hasBulkJobs = ($bulkDownloadJobs || []).length > 0

  function pauseAllDownloads () {
    for (const t of pausableActiveStaging) pause(t.infoHash)
  }

  function resumeAllDownloads () {
    for (const t of resumablePausedStaging) resume(t.infoHash)
  }

  // Opened from the Library's "Other downloads" figure: temporarily sort biggest first until the bar is folded again (or the user picks another sort).
  let overrideSort = null
  $: if ($drawerRequest) {
    overrideSort = $drawerRequest.sort ? normalizeDownloadSort($drawerRequest.sort) : null
    if (onLibrary) libraryOpen = true
    else open = true
    drawerRequest.value = null
  }
  $: if (!expanded) overrideSort = null
  $: activeSort = overrideSort || normalizeDownloadSort($settings.downloadSort)

  function onSortChange (e) {
    const next = normalizeDownloadSort(e.detail)
    overrideSort = null
    $settings.downloadSort = next
  }

  /** Display label matching DownloadRow, used when sorting alphabetically. */
  function downloadDisplayName (torrent, mediaById) {
    if (!torrent) return ''
    const hash = torrent.infoHash
    const resolved = hash ? getId(hash, { client: true }, true) : null
    const stagedTarget = hash ? stagedTargetMemory.recall(hash) : null
    const resolvedId = resolved?.mediaId ?? stagedTarget?.mediaId
    const media = resolvedId ? mediaById?.[resolvedId] : null
    if (media) {
      const title = anilistClient.title(media)
      if (title) return title
    }
    return (torrent.name && AnimeResolver.cleanFileName(torrent.name)) || torrent.name || ''
  }

  function filterResults (results, searchText) {
    const seen = new Set()
    const dedupe = []
    for (let i = 0; i < results.length; i++) {
      const torrent = results[i]
      if (!seen.has(torrent.infoHash)) {
        seen.add(torrent.infoHash)
        dedupe.push(torrent)
      }
    }
    if (!searchText?.length) return dedupe
    return dedupe.filter(({ name }) => matchPhrase(searchText, name, 0.4, false, true)) || []
  }

  async function rescan () {
    if (scanning) return
    scanning = true
    scanErrors = []
    $loadingSession = true
    try {
      const [scanResult] = await Promise.all([scanLibraryFolders({ force: true }), TORRENT.rescan()])
      scanErrors = scanResult?.errors || []
      const said = checkedFilesWords(scanResult || {})
      if (said?.sure) toast.success('Files checked', { description: said.text, duration: 5000 })
      else if (said) toast.warning('Files checked', { description: said.text, duration: 6000 })
      // Skipped on Android/Capacitor: pathExists is a stub that always reports missing.
      if (!SUPPORTS.isAndroid) await verifyDiskMap((p) => COMMON.pathExists(p))
    } catch (err) {
      scanErrors = [{ root: '', message: err?.message || String(err) }]
      toast.error('Your downloads could not be checked', { description: 'A folder could not be read. Check that it is still there.', raw: err, duration: 6000 })
    } finally {
      $loadingSession = false
      scanning = false
    }
  }

  function toggleOpen () {
    if (onLibrary) {
      libraryOpen = !libraryOpen
      return
    }
    open = !open
  }

  let barPressed = false
  let barPressTimer
  function onBarPointerDown (e) {
    if (e.button !== 0) return
    barPressed = true
    clearTimeout(barPressTimer)
    barPressTimer = setTimeout(() => { barPressed = false }, 180)
    barPressTimer.unref?.()
  }
  function onBarPointerUp () {
    clearTimeout(barPressTimer)
    barPressTimer = setTimeout(() => { barPressed = false }, 80)
    barPressTimer.unref?.()
  }

  // Reached when as many downloads are in the engine as the limit allows; finished rows the limit stopped do not count.
  $: disableRescan = seedingLimitReached(counts, $settings)
  $: hasLoaded = !!$loadedTorrent?.infoHash
  $: filteredLoaded = hasLoaded && matchPhrase(searchText, $loadedTorrent?.name, 0.4, false, true)
  $: sortOpts = activeSort === 'name-asc' ? { labelOf: (t) => downloadDisplayName(t, $mediaCache) } : {}
  $: filteredStaging = sortDownloads(filterResults($stagingTorrents, searchText) || [], activeSort, sortOpts)
  $: filteredSeeding = sortDownloads(filterResults($seedingTorrents, searchText) || [], activeSort, sortOpts)
  $: filteredCompleted = sortDownloads(filterResults($completedTorrents, searchText) || [], activeSort, sortOpts)
  $: foundResults = !(searchText?.length && !filteredLoaded && !filteredStaging.length && !filteredSeeding.length && !filteredCompleted.length)

  // The heading says what the rows say (downloadCounts.js): downloading, paused, seeding, and completed for a finished row the
  // seeding limit stopped. It counts every row the drawer lists from the player, the downloading list and the seeding list
  // (viewer walk 2026-11-10: "No downloads" above a 100 % Seeding row; engine walk: "1 seeding" above a row reading 26 % Paused).
  $: counts = downloadCounts({ loaded: $loadedTorrent, staging: $stagingTorrents, seeding: $seedingTorrents, completed: $completedTorrents })
  $: activeDownloads = counts.downloading
  // At start the engine sends its lists a moment after the bar shows ($loadingSession ends when they came, torrent.js). Until then
  // "No downloads" would be wrong for a profile that has some (engine walk 2026-11-11: about 1 s with forty finished downloads on
  // a quiet PC, 2-15 s on a busy one). At most 30 s, so an engine that never answers does not leave it reading Loading.
  let startWait = true
  const startWaitTimer = setTimeout(() => { startWait = false }, 30_000)
  let mountedVisible = false
  let shellOpen = false
  /** @type {HTMLElement | null} */
  let shellEl = null
  let hideDrawerTimer = null
  let openFrameA = null
  let openFrameB = null
  let prevOnLibrary = false
  let lastShellPage = null
  function clearDrawerShellTimers () {
    if (hideDrawerTimer) { clearTimeout(hideDrawerTimer); hideDrawerTimer = null }
    if (openFrameA != null && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(openFrameA); openFrameA = null }
    if (openFrameB != null && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(openFrameB); openFrameB = null }
  }
  function instantDrawerMotion () {
    return SUPPORTS.isTV || prefersReducedMotion()
  }
  function onShellTransitionEnd (/** @type {TransitionEvent} */ e) {
    if (e.target !== shellEl || e.propertyName !== 'grid-template-rows') return
    if (!visible && !shellOpen && mountedVisible) {
      clearDrawerShellTimers()
      mountedVisible = false
    }
  }
  onDestroy(() => {
    clearTimeout(startWaitTimer)
    clearDrawerShellTimers()
    if (appLevel) downloadDrawerVisible.value = false
  })
  $: baseHeading = downloadsHeading(counts) === 'No downloads' && $loadingSession && startWait && !scanning ? 'Loading downloads…' : downloadsHeading(counts)
  $: bulkPendingTotal = ($bulkDownloadJobs || []).reduce((sum, j) => sum + Math.max(0, (j.total || 0) - (j.done || 0)), 0)
  $: heading = hasNoSpace && activeDownloads === 0
    ? 'Paused: not enough free space'
    : (hasBulkJobs && baseHeading === 'No downloads' ? `Queueing ${bulkPendingTotal || 1} episode${bulkPendingTotal === 1 ? '' : 's'}…` : baseHeading)
  // Always docked on the Library page on PC; on phones, only dock above the Bottombar when something is active/present or expanded
  // (Library's phone header provides 1-tap access to Downloads so we avoid an empty double bottom bar, and the phone Player needs full viewport height).
  $: onLibrary = $page === page.TORRENT_MANAGER
  $: {
    if (prevOnLibrary && !onLibrary) {
      libraryOpen = false
      open = false
    }
    prevOnLibrary = onLibrary
  }
  $: expanded = onLibrary ? libraryOpen : open
  $: onPhonePlayer = $phoneLayout && $page === page.PLAYER
  $: hasAnyDownloadRows = activeDownloads > 0 || counts.seeding > 0 || counts.paused > 0 || counts.completed > 0 || hasLoaded || hasBulkJobs || hasNoSpace
  $: visible = $phoneLayout
    ? (!onPhonePlayer && (activeDownloads > 0 || hasNoSpace || hasBulkJobs || expanded || (onLibrary && hasAnyDownloadRows)))
    : (onLibrary || activeDownloads > 0 || hasNoSpace || hasBulkJobs || expanded)
  $: if (expanded) refreshDrawerDiskSpace()
  // Smooth unified CSS grid-row shell lifecycle matching RemoteDownloadsDrawer:
  // - Route changes (Library <-> Home/Search/Schedule) mount/unmount synchronously so strips never linger, clip, or reflow the next page.
  // - In-place folds when nothing is actively downloading glide shut smoothly and unmount on `transitionend` instead of snapping off.
  $: {
    const routeChanged = lastShellPage !== null && lastShellPage !== $page
    lastShellPage = $page
    if (visible) {
      clearDrawerShellTimers()
      if (!mountedVisible) {
        mountedVisible = true
        if (routeChanged || instantDrawerMotion() || typeof requestAnimationFrame !== 'function') {
          shellOpen = true
        } else {
          shellOpen = false
          openFrameA = requestAnimationFrame(() => {
            openFrameA = null
            openFrameB = requestAnimationFrame(() => {
              openFrameB = null
              if (visible) shellOpen = true
            })
          })
        }
      } else {
        shellOpen = true
      }
    } else if (mountedVisible) {
      clearDrawerShellTimers()
      if (routeChanged || instantDrawerMotion()) {
        shellOpen = false
        mountedVisible = false
      } else {
        shellOpen = false
        hideDrawerTimer = setTimeout(() => {
          hideDrawerTimer = null
          if (!visible) mountedVisible = false
        }, 550)
      }
    }
  }
  $: if (appLevel) downloadDrawerVisible.value = visible

  // --- Multi-select (Ctrl/Cmd toggle, Shift range, Ctrl+A, Esc, plus Phone Select toggle) ---
  /** @type {Set<string>} */
  let selectedHashes = new Set()
  /** @type {string | null} */
  let anchorHash = null
  let touchSelectMode = false

  $: visibleEntries = [
    ...(hasLoaded && (!searchText?.length || filteredLoaded) ? [{ data: $loadedTorrent, current: true, completed: false }] : []),
    ...filteredStaging.map((data) => ({ data, current: false, completed: false })),
    ...filteredSeeding.map((data) => ({ data, current: false, completed: false })),
    ...filteredCompleted.map((data) => ({ data, current: false, completed: true }))
  ]
  $: visibleHashes = visibleEntries.map((entry) => entry.data?.infoHash).filter(Boolean)
  $: {
    const pruned = pruneSelection({ selected: selectedHashes, anchor: anchorHash }, visibleHashes)
    if (pruned.selected !== selectedHashes) selectedHashes = pruned.selected
    if (pruned.anchor !== anchorHash) anchorHash = pruned.anchor
  }
  $: if (!expanded && (selectedHashes.size > 0 || touchSelectMode)) {
    selectedHashes = new Set()
    anchorHash = null
    touchSelectMode = false
    closeBulkMenu()
  }
  $: selectedEntries = visibleEntries.filter((entry) => selectedHashes.has(entry.data?.infoHash))

  function clearSelection () {
    selectedHashes = new Set()
    anchorHash = null
    touchSelectMode = false
    closeBulkMenu()
  }

  function handleRowSelect (hash, e) {
    const ctrl = !!(e?.ctrlKey || e?.metaKey) || touchSelectMode
    const shift = !!e?.shiftKey
    const next = applyRowSelection(
      { selected: selectedHashes, anchor: anchorHash },
      { hash, orderedHashes: visibleHashes, ctrl, shift }
    )
    selectedHashes = next.selected
    anchorHash = next.anchor
    return next.handled
  }

  function canPauseEntry ({ data, completed }) {
    return !completed && !!data?.infoHash && !data.paused && !data.stopped && !data.torbox
  }
  function canResumeEntry ({ data, completed }) {
    return !!data?.infoHash && !data.torbox && (completed ? (data.incomplete || data.paused) || (!disableRescan && settings.value.seedingLimit !== 1) : !!data.paused)
  }
  function canStopSharingEntry ({ data, current, completed }) {
    return !completed && !current && !data?.stopped && data?.progress === 1 && settings.value.torrentPersist && !!data?.infoHash
  }
  function canSetPriorityEntry ({ data, completed }) {
    return !completed && !!data?.infoHash && !data.torbox && (data.progress ?? 0) < 1
  }
  function canReannounceEntry ({ data, completed }) {
    return !completed && !data?.stopped && !!data?.infoHash && !data.torbox
  }

  $: pausableSelected = selectedEntries.filter(canPauseEntry)
  $: resumableSelected = selectedEntries.filter(canResumeEntry)
  $: stoppableShareSelected = selectedEntries.filter(canStopSharingEntry)
  $: prioritizableSelected = selectedEntries.filter(canSetPriorityEntry)
  $: reannounceableSelected = selectedEntries.filter(canReannounceEntry)
  $: magnetSelected = selectedEntries.filter(({ data }) => !!data?.magnetURI)

  function bulkPause () {
    for (const { data } of pausableSelected) pause(data.infoHash)
  }
  function bulkResume () {
    for (const { data } of resumableSelected) resume(data.infoHash)
  }
  function bulkStopSharing () {
    for (const { data } of stoppableShareSelected) complete(data.infoHash)
  }
  function bulkPriority (level) {
    for (const { data } of prioritizableSelected) setDownloadPriority(data.infoHash, level)
  }
  function bulkReannounce () {
    for (const { data } of reannounceableSelected) reannounce(data.infoHash)
  }
  function bulkCopyLinks () {
    const uris = magnetSelected.map(({ data }) => data.magnetURI).filter(Boolean)
    if (!uris.length) return
    copyToClipboard(uris.join('\n'), uris.length === 1 ? 'download link' : `${uris.length} download links`)
  }
  /** A download that is removed, with the episode it was started for (not one it is marked as not being). @param {string} infoHash */
  function removedDownload (infoHash) {
    const { mediaId, episode } = stagedTargetMemory.recall(infoHash) || {}
    return { infoHash, reason: 'removed', target: markedWrong(infoHash, mediaId, episode) ? null : { anilistId: mediaId, episode } }
  }
  function bulkRemoveFromList () {
    const targets = selectedEntries.map(({ data }) => data?.infoHash).filter(Boolean)
    if (!targets.length) return
    clearSelection()
    declineGrabs(targets.map(removedDownload)).catch(() => {})
    untrackMany(targets, { destroyStore: false })
  }
  async function bulkDeleteFiles () {
    const targets = selectedEntries.map(({ data }) => data?.infoHash).filter(Boolean)
    if (!targets.length) return
    const ok = await askConfirm({
      title: targets.length === 1
        ? 'Delete the files of this download?'
        : `Delete the files of ${targets.length} downloads?`,
      message: targets.length === 1
        ? 'It is also removed from this list.'
        : 'They are also removed from this list.',
      confirmLabel: 'Delete files',
      danger: true
    })
    if (!ok) return
    clearSelection()
    declineGrabs(targets.map(removedDownload)).catch(() => {})
    untrackMany(targets, { destroyStore: true })
  }

  // --- Bulk right-click context menu ---
  let bulkMenuOpen = false
  let bulkMenuX = 0
  let bulkMenuY = 0
  let bulkMenuEl = null
  let bulkMenuLayerEl = null
  /** @type {{ label: string, items: any[] }[]} */
  let bulkMenuStack = []

  function clampBulkMenu (clientX, clientY) {
    const pos = clampMenuPosition(bulkMenuEl, bulkMenuLayerEl, clientX, clientY)
    if (!pos) return
    bulkMenuX = pos.x
    bulkMenuY = pos.y
  }
  function closeBulkMenu () {
    bulkMenuOpen = false
    bulkMenuStack = []
  }
  // A keyboard or a TV remote: the menu opens on its first item, and closed (Esc, Back, or a pick that stays on the page) it gives
  // the focus back to what opened it; it fell to the page body, from where the remote had to find its way again (review of 3 Dec).
  // Opened with a mouse, the focus stays where it was.
  let bulkMenuByKeys = false
  const bulkMenuFocus = createMenuFocusKeeper({
    frame: () => bulkMenuEl,
    isOpen: () => bulkMenuOpen,
    isByKeys: () => bulkMenuByKeys
  })
  $: bulkMenuFocus(bulkMenuOpen)
  // Into or out of a submenu the focused item is drawn away: the focus goes to the first item now shown, not to the page body
  // (review of 3 Dec).
  function focusFirstBulkItem () {
    if (bulkMenuEl && !bulkMenuEl.contains(document.activeElement)) windowControls(bulkMenuEl)[0]?.focus({ preventScroll: true })
  }
  $: bulkMenuItems = (() => {
    const n = selectedEntries.length
    return [
      ...(pausableSelected.length ? [{ label: `Pause ${pausableSelected.length} ${pausableSelected.length === 1 ? 'download' : 'downloads'}`, onSelect: bulkPause }] : []),
      ...(resumableSelected.length ? [{ label: `Resume ${resumableSelected.length} ${resumableSelected.length === 1 ? 'download' : 'downloads'}`, onSelect: bulkResume }] : []),
      ...(stoppableShareSelected.length ? [{ label: `${WORDS.stopSharing} (${stoppableShareSelected.length})`, onSelect: bulkStopSharing }] : []),
      ...(prioritizableSelected.length ? [
        { type: 'separator' },
        {
          label: `Priority (${prioritizableSelected.length})`,
          children: [
            { label: 'Low', onSelect: () => bulkPriority('low') },
            { label: 'Normal', onSelect: () => bulkPriority('normal') },
            { label: 'High', onSelect: () => bulkPriority('high') }
          ]
        }
      ] : []),
      { type: 'separator' },
      { label: `Remove ${n} downloads from this list`, onSelect: bulkRemoveFromList },
      { label: `Delete files of ${n} downloads`, danger: true, onSelect: bulkDeleteFiles },
      { type: 'separator' },
      ...(reannounceableSelected.length ? [{ label: `${WORDS.lookAgain} (${reannounceableSelected.length})`, onSelect: bulkReannounce }] : []),
      ...(magnetSelected.length ? [{ label: `Copy ${magnetSelected.length} download links`, onSelect: bulkCopyLinks }] : []),
      { type: 'separator' },
      { label: 'Clear selection', onSelect: clearSelection }
    ].filter((item, i, arr) => !(item.type === 'separator' && (i === 0 || i === arr.length - 1 || arr[i - 1]?.type === 'separator')))
  })()
  $: activeBulkItems = bulkMenuStack[bulkMenuStack.length - 1]?.items || bulkMenuItems
  $: bulkMenuDepth = bulkMenuStack.length

  function handleBulkMenu (hash, clientX, clientY) {
    if (!selectedHashes.has(hash)) {
      if (selectedHashes.size > 0) clearSelection()
      return false
    }
    if (selectedEntries.length <= 1) return false
    bulkMenuX = clientX
    bulkMenuY = clientY
    bulkMenuStack = [{ label: 'Options', items: bulkMenuItems }]
    bulkMenuByKeys = openedByKeys()
    bulkMenuOpen = true
    tick().then(() => {
      ensureBody(bulkMenuLayerEl)
      clampBulkMenu(clientX, clientY)
    })
    return true
  }

  function runBulkMenuItem (item) {
    if (item?.disabled || item?.type === 'separator') return
    if (item?.children?.length) {
      const hadFocus = !!bulkMenuEl?.contains(document.activeElement)
      bulkMenuStack = [...bulkMenuStack, { label: item.label, items: item.children }]
      tick().then(() => { clampBulkMenu(bulkMenuX, bulkMenuY); if (hadFocus) focusFirstBulkItem() })
      return
    }
    closeBulkMenu()
    item?.onSelect?.()
  }

  function bulkMenuBack () {
    if (bulkMenuStack.length <= 1) {
      closeBulkMenu()
      return
    }
    const hadFocus = !!bulkMenuEl?.contains(document.activeElement)
    bulkMenuStack = bulkMenuStack.slice(0, -1)
    tick().then(() => { clampBulkMenu(bulkMenuX, bulkMenuY); if (hadFocus) focusFirstBulkItem() })
  }

  function onDrawerKey (e) {
    if (!visible || !expanded) return
    if (bulkMenuOpen && e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      closeBulkMenu()
      return
    }
    const activeEl = document.activeElement
    const inText = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable)
    if (inText) return
    if (e.key === 'Escape' && selectedHashes.size > 0) {
      e.preventDefault()
      e.stopPropagation()
      clearSelection()
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && visibleHashes.length > 0) {
      // Only hijack Ctrl+A when focus is inside the drawer or rows are already selected.
      if (selectedHashes.size > 0 || containerEl?.contains(activeEl)) {
        e.preventDefault()
        selectedHashes = new Set(visibleHashes)
        anchorHash = visibleHashes[0] ?? null
      }
    }
  }

  // Escape folds the open drawer and leaves the keyboard on its bar, so a keyboard viewer gets out of the list without a mouse
  // (review of 4 Dec). Heard after everything else (not in the capture phase): an open menu, a dropdown or a selection that took
  // Escape stops it before it comes here. Only while the focus is in the drawer, so Escape in a window over the page is left alone.
  let drawerEl
  let barEl
  function onDrawerEscape (e) {
    if (e.key !== 'Escape' || e.defaultPrevented || !visible || !expanded || bulkMenuOpen || selectedHashes.size > 0) return
    const activeEl = document.activeElement
    if (!activeEl || !drawerEl?.contains(activeEl)) return
    // Not from a text field (Escape there belongs to the typing), nor from the decision banner beside the bar (its own Escape closes it).
    if (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable || activeEl.closest('.drawer-bar-extra')) return
    e.preventDefault()
    toggleOpen()
    barEl?.focus({ preventScroll: true })
  }

  function handleDrawerBack () {
    if (!visible) return false
    if (bulkMenuOpen) { closeBulkMenu(); return true }
    // A window over the list (its own "Delete the files?") is closed first.
    const above = openWindow()
    if (above && !drawerEl?.contains(above)) return false
    if (touchSelectMode || selectedHashes.size > 0) {
      touchSelectMode = false
      clearSelection()
      return true
    }
    if (expanded) { toggleOpen(); return true }
    return false
  }
  let unregDrawerBack = null
  $: drawerBackActive = visible && (bulkMenuOpen || touchSelectMode || selectedHashes.size > 0 || expanded)
  $: if (drawerBackActive && !unregDrawerBack) {
    unregDrawerBack = registerBackOverlay(handleDrawerBack)
  } else if (!drawerBackActive && unregDrawerBack) {
    unregDrawerBack()
    unregDrawerBack = null
  }
  onDestroy(() => {
    unregDrawerBack?.()
    unregDrawerBack = null
  })
</script>

<svelte:window on:keydown|capture={onDrawerKey} on:keydown={onDrawerEscape} />

{#if mountedVisible}
  <div class='download-drawer-shell' class:open={shellOpen} aria-hidden={!shellOpen} bind:this={shellEl} on:transitionend={onShellTransitionEnd}>
    <div class='download-drawer-shell-inner'>
      <div bind:this={drawerEl} class='download-drawer bg-dark-light border-top d-flex flex-column flex-shrink-0 w-full z-30' class:expanded class:global={!onLibrary}>
        {#if $phoneLayout}
          <div class='drawer-handle-wrap' class:open={expanded || !shellOpen} aria-hidden='true'>
            <div class='drawer-handle-row'><span class='drawer-handle-pill'></span></div>
          </div>
        {/if}
    <div class='drawer-bar-row d-flex align-items-center w-full flex-shrink-0'>
      <button data-focus-tier='row'
        type='button'
        class='drawer-bar d-flex align-items-center flex-1 mw-0 text-start bg-transparent border-0 px-20 py-10'
        bind:this={barEl}
        class:pressed={barPressed}
        use:click={toggleOpen}
        on:pointerdown={onBarPointerDown}
        on:pointerup={onBarPointerUp}
        on:pointerleave={onBarPointerUp}
        on:pointercancel={onBarPointerUp}
      >
        <span class='drawer-chev-wrap mr-10 flex-shrink-0 d-inline-flex' class:rotated={expanded} aria-hidden='true'>
          <ChevronUp size='1.8rem' class='drawer-chevron text-muted' />
        </span>
        <span class='drawer-label flex-1 font-weight-bold text-truncate' use:cutText>
          {heading}
        </span>
      </button>
      {#if appLevel}
        <div class='drawer-bar-extra flex-shrink-0 pr-15'>
          <DecisionBanner mode='inline' />
        </div>
      {/if}
    </div>
    <div class='drawer-panel' class:open={expanded} aria-hidden={!expanded}>
      <div class='drawer-panel-inner'>
        <div class='drawer-body overflow-y-auto overflow-x-hidden px-20 pb-20' bind:this={containerEl}>
          <div class='toolbar d-flex align-items-center mb-10 flex-wrap'>
            <div class='toolbar-search-row d-flex align-items-center flex-1 mw-0'>
              <div class='input-group wm-600 flex-1'>
                <Search size='2.2rem' strokeWidth='2.5' class='position-absolute z-10 text-muted h-full pl-10 pointer-events-none' />
                <input
                  type='search'
                  class='ui-input bg-dark-very-light pl-40 filter-input text-truncate'
                  autocomplete='off'
                  spellcheck='false'
                  data-option='search'
                  placeholder={WORDS.filterOrPaste}
                  disabled={$loadingSession}
                  bind:value={searchText}
                  on:paste={(e) => {
                    const pasted = e?.clipboardData?.getData?.('text/plain') || ''
                    if (!isDownloadLinkText(pasted)) return
                    e.preventDefault()
                    searchText = ''
                    openPastedDownloadLink(pasted)
                  }}
                />
              </div>
              {#if $phoneLayout}
                <button
                  type='button'
                  use:click={rescan}
                  disabled={scanning || $loadingSession}
                  class='ui-btn ui-btn-quiet ui-btn-icon toolbar-ui-btn toolbar-icon-btn flex-shrink-0'
                  class:cursor-wait={scanning || $loadingSession}
                  title='Check files again'
                  aria-label='Check files again'
                >
                  <RefreshCw size='1.5rem' strokeWidth='2.4' />
                </button>
              {/if}
            </div>
            <div class='toolbar-actions d-flex align-items-center flex-wrap'>
              {#if drawerDiskSpace && !SUPPORTS.isAndroid && !SUPPORTS.isTV}
                <!-- svelte-ignore a11y-no-noninteractive-tabindex -->
                <span class='drawer-space-chip' class:low={drawerDiskSpace.free < 5 * 1024 ** 3} tabindex='0' use:hoverTip={'Free space on your download drive'}>
                  {formatBytes(drawerDiskSpace.free)} free
                </span>
              {/if}
              <div class='sort-wrap d-flex align-items-center' title='Sort downloads'>
                <ArrowDownWideNarrow size='1.5rem' strokeWidth='2.25' class='sort-icon' />
                <SelectMenu
                  variant='control'
                  class='toolbar-btn sort-select tv-focus-pill'
                  label='Sort downloads'
                  options={DOWNLOAD_SORT_OPTIONS.map((option) => ({ value: option.id, label: option.label }))}
                  value={activeSort}
                  on:change={onSortChange}
                />
              </div>
              {#if pausableActiveStaging.length > 0}
                <button
                  type='button'
                  use:click={pauseAllDownloads}
                  class='ui-btn ui-btn-quiet toolbar-ui-btn'
                  title='Pause all active downloads'
                >
                  <Pause size='1.4rem' />
                  <span>Pause all</span>
                </button>
              {/if}
              {#if resumablePausedStaging.length > 0}
                <button
                  type='button'
                  use:click={resumeAllDownloads}
                  class='ui-btn ui-btn-quiet toolbar-ui-btn'
                  title='Resume all paused downloads'
                >
                  <Play size='1.4rem' />
                  <span>Resume all</span>
                </button>
              {/if}
              {#if $phoneLayout && visibleEntries.length > 0}
                <button
                  type='button'
                  use:click={() => { if (touchSelectMode) clearSelection(); else touchSelectMode = true }}
                  class='ui-btn toolbar-ui-btn'
                  class:ui-btn-primary={touchSelectMode}
                  class:ui-btn-quiet={!touchSelectMode}
                  aria-pressed={touchSelectMode}
                >
                  <span>{touchSelectMode ? 'Done' : 'Select'}</span>
                </button>
              {/if}
              <label class='toolbar-btn advanced-toggle' class:on={showAdvanced}>
                <input type='checkbox' data-focus-tier='hidden' bind:checked={showAdvanced} />
                <span class='toggle-track' aria-hidden='true'><span class='toggle-thumb'></span></span>
                <span class='toggle-label'>Advanced</span>
              </label>
              {#if !$phoneLayout}
                <button
                  type='button'
                  use:click={rescan}
                  disabled={scanning || $loadingSession}
                  class='ui-btn ui-btn-quiet toolbar-ui-btn'
                  class:cursor-wait={scanning || $loadingSession}
                >
                  <RefreshCw size='1.5rem' strokeWidth='2.5' />
                  <span>Check files again</span>
                </button>
              {/if}
            </div>
          </div>
          {#if disableRescan}
            <div class='drawer-notice d-flex align-items-center mb-10'>
              <TriangleAlert class='drawer-notice-icon flex-shrink-0' size='1.6rem' />
              <span>You are sharing as many downloads as your Seeding limit allows. Stop sharing some, raise the Seeding limit, or turn on Persist files, both in Settings → Client.</span>
            </div>
          {/if}
          {#if scanErrors?.length}
            <div class='drawer-notice d-flex align-items-center mb-10'>
              <TriangleAlert class='drawer-notice-icon flex-shrink-0' size='1.6rem' />
              <!-- svelte-ignore a11y-no-noninteractive-tabindex -->
              <span tabindex='0' use:hoverTip={scanErrors.map(err => err.root).filter(Boolean).join('\n')}>{scanErrors.length} folder{scanErrors.length === 1 ? '' : 's'} could not be read. Check that {scanErrors.length === 1 ? 'it is' : 'they are'} still there.</span>
            </div>
          {/if}
          {#if selectedEntries.length > 0}
            <div class='selection-bar d-flex align-items-center flex-wrap mb-10'>
              <span class='selection-count font-weight-semi-bold'>{selectedEntries.length} selected</span>
              <div class='selection-actions d-flex align-items-center flex-wrap ml-auto'>
                {#if pausableSelected.length}
                  <button type='button' class='ui-btn ui-btn-quiet toolbar-ui-btn' use:click={bulkPause}>
                    <Pause size='1.4rem' />
                    <span>Pause</span>
                  </button>
                {/if}
                {#if resumableSelected.length}
                  <button type='button' class='ui-btn ui-btn-quiet toolbar-ui-btn' use:click={bulkResume}>
                    <Play size='1.4rem' />
                    <span>Resume</span>
                  </button>
                {/if}
                <button type='button' class='ui-btn ui-btn-quiet toolbar-ui-btn' use:click={bulkRemoveFromList}>
                  <span>Remove from this list</span>
                </button>
                <button type='button' class='ui-btn ui-btn-danger toolbar-ui-btn' use:click={bulkDeleteFiles}>
                  <span>Delete files</span>
                </button>
                <button type='button' class='ui-btn ui-btn-quiet ui-btn-icon toolbar-ui-btn' title='Clear selection (Esc)' aria-label='Clear selection' use:click={clearSelection}>
                  <X size='1.4rem' />
                </button>
              </div>
            </div>
          {/if}
          {#if $bulkDownloadJobs.length}
            <div class='bulk-queue-list mb-10'>
              {#each $bulkDownloadJobs as job (job.id)}
                <div class='bulk-queue-row d-flex flex-wrap align-items-center justify-content-between' style='gap: 0.6rem;'>
                  <div class='d-flex flex-column mw-0 pr-10'>
                    <span class='font-weight-semi-bold text-truncate' use:cutText>Queueing {job.displayTitle}: {job.done} of {job.total}</span>
                    <span class='font-size-12 text-muted'>
                      {job.enqueued} started{#if job.failed > 0} · {job.failed} unavailable{/if}
                    </span>
                  </div>
                  <button
                    type='button'
                    class='ui-btn ui-btn-quiet toolbar-ui-btn flex-shrink-0'
                    use:click={() => cancelBulkDownloadJob(job.id)}
                  >
                    Cancel remaining
                  </button>
                </div>
              {/each}
            </div>
          {/if}
          <div class='torrent-list'>
            {#if foundResults}
              {#if hasLoaded && (!searchText?.length || filteredLoaded)}
                {#key $loadedTorrent.infoHash}
                  <TorrentCard data={$loadedTorrent} current={true} {disableRescan} {showAdvanced} selected={selectedHashes.has($loadedTorrent.infoHash)} onRowSelect={handleRowSelect} onBulkMenu={handleBulkMenu} />
                {/key}
              {/if}
              {#each filteredStaging as torrent (torrent.infoHash)}
                <TorrentCard data={torrent} {disableRescan} {showAdvanced} selected={selectedHashes.has(torrent.infoHash)} onRowSelect={handleRowSelect} onBulkMenu={handleBulkMenu} />
              {/each}
              {#each filteredSeeding as torrent (torrent.infoHash)}
                <TorrentCard data={torrent} {disableRescan} {showAdvanced} selected={selectedHashes.has(torrent.infoHash)} onRowSelect={handleRowSelect} onBulkMenu={handleBulkMenu} />
              {/each}
              {#each filteredCompleted as torrent (torrent.infoHash)}
                <TorrentCard data={torrent} completed={true} {disableRescan} {showAdvanced} selected={selectedHashes.has(torrent.infoHash)} onRowSelect={handleRowSelect} onBulkMenu={handleBulkMenu} />
              {/each}
            {:else}
              <div class='drawer-empty-results text-muted'>No results found.</div>
            {/if}
          </div>
          <!-- Episodes that could not be got yet: they arrive by themselves (waitingForRelease.js; owner 2026-11-10: "you should always
               search for new episodes"). One row per show; Remove stops waiting for that show's episodes, one click, no question. -->
          {#if $waitingShows.length && !searchText?.length}
            <div class='waiting-list mt-20'>
              <div class='font-weight-semi-bold mb-5'>Still looking for</div>
              {#each $waitingShows as row (row.anilistId)}
                <div class='d-flex align-items-center py-5'>
                  <span class='flex-1 mw-0 text-truncate' use:cutText>{#if knownTitle(row)}{knownTitle(row)}{:else}{#await fetchedTitle(row)}…{:then title}{title}{/await}{/if} · {episodesText(row.episodes)}</span>
                  <button type='button' class='ui-btn ui-btn-ghost ui-btn-sm text-muted flex-shrink-0' use:click={() => removeWaitingShow(row.anilistId, row.episodes)}>Stop looking</button>
                </div>
              {/each}
            </div>
          {/if}
        </div>
      </div>
    </div>
      </div>
    </div>
  </div>
{/if}

{#if bulkMenuOpen}
  <div class='menu-layer menu-open' bind:this={bulkMenuLayerEl} use:portal>
    <button type='button' class='menu-backdrop' aria-label='Close menu' on:click={closeBulkMenu} on:contextmenu|preventDefault={closeBulkMenu}></button>
    <div
      bind:this={bulkMenuEl}
      class='card-menu'
      style='position: fixed; left: {bulkMenuX}px; top: {bulkMenuY}px; z-index: 100001;'
      role='menu'
    >
      {#if bulkMenuDepth > 1}
        <button type='button' class='card-menu-item menu-back' on:click={bulkMenuBack}>
          <ChevronLeft size='1.8rem' class='menu-icon' />
          {bulkMenuStack[bulkMenuDepth - 1]?.label || 'Back'}
        </button>
        <div class='menu-sep'></div>
      {/if}
      {#each activeBulkItems as item, i (item.type === 'separator' ? `sep-${i}` : item.label)}
        {#if item.type === 'separator'}
          <div class='menu-sep'></div>
        {:else}
          <button type='button' class='card-menu-item' class:danger={item.danger} disabled={item.disabled} on:click={() => runBulkMenuItem(item)}>
            <span class='menu-item-label'>{item.label}</span>
            {#if item.children?.length}
              <ChevronRight size='1.8rem' class='menu-chevron' />
            {/if}
          </button>
        {/if}
      {/each}
    </div>
  </div>
{/if}

<style>
  .download-drawer-shell {
    display: grid;
    grid-template-rows: 0fr;
    opacity: 0;
    pointer-events: none;
    transition: grid-template-rows 0.26s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease-out 0.04s;
  }
  .download-drawer-shell.open {
    grid-template-rows: 1fr;
    opacity: 1;
    pointer-events: auto;
    transition: grid-template-rows 0.22s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.16s ease;
  }
  .download-drawer-shell-inner {
    overflow: hidden;
    min-height: 0;
  }
  :global(:root.tv) .download-drawer-shell {
    transition: none;
  }
  .download-drawer.global {
    position: relative;
    box-shadow: 0 -0.4rem 1.6rem hsla(var(--black-color-hsl), 0.25);
  }
  .drawer-bar-row {
    gap: 0.6rem;
  }
  .drawer-bar-extra:empty {
    display: none;
  }
  .drawer-bar {
    color: inherit;
    cursor: pointer;
    transform: none !important;
    transition: background 0.15s ease, box-shadow 0.12s ease;
  }
  @media (hover: hover) {
    .drawer-bar:hover,
    .drawer-bar:hover .drawer-label {
      scale: 1 !important;
      transform: none !important;
    }
    .drawer-bar:hover {
      background: hsla(var(--white-color-hsl), 0.04) !important;
    }
  }
  .drawer-bar:active,
  .drawer-bar.pressed {
    scale: 1 !important;
    transform: none !important;
    /* A plain lighter fill, no pressed-in shadow (owner 2026-11-02 "prefer just plain highlights"). */
    box-shadow: none !important;
    background: hsla(var(--white-color-hsl), 0.06) !important;
  }
  .drawer-label {
    transform: none !important;
    font-variant-numeric: tabular-nums;
  }
  .drawer-chev-wrap {
    transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .drawer-chev-wrap.rotated {
    transform: rotate(180deg);
  }
  .drawer-panel {
    display: grid;
    grid-template-rows: 0fr;
    transition: grid-template-rows 0.34s cubic-bezier(0.22, 1, 0.36, 1);
  }
  @media (prefers-reduced-motion: reduce) {
    .download-drawer-shell,
    .drawer-chev-wrap,
    .drawer-panel {
      transition: none;
    }
  }
  .drawer-panel.open {
    grid-template-rows: 1fr;
  }
  .drawer-panel-inner {
    overflow: hidden;
    min-height: 0;
  }
  .drawer-body {
    max-height: 60vh;
    opacity: 0;
    transition: opacity 0.22s ease;
  }
  /* Docked under the Library table: it takes its own row below the list, so cap it lower to leave the table room. */
  .download-drawer:not(.global) .drawer-body {
    max-height: 40vh;
  }
  .drawer-panel.open .drawer-body {
    opacity: 1;
    transition-delay: 0.06s;
  }
  /* Folded, its rows are out of reach too: the arrow keys skip hidden controls, and walked into rows below the screen (TV walk of
     3 Dec). */
  .drawer-panel:not(.open) .drawer-body {
    visibility: hidden;
    transition: opacity 0.22s ease, visibility 0s linear 0.38s;
  }
  /* The column gap holds the old space before the buttons (ml-15): when they wrap under the filter on a phone they start at the
     edge and stay inside the drawer ("Check files again" ran past a 360-pixel screen, 3 Dec). */
  .toolbar {
    gap: 0.75rem 2.25rem;
  }
  .toolbar-search-row {
    flex: 1 1 28rem;
    min-width: 0;
    gap: 0.6rem;
  }
  .toolbar-search-row > .input-group {
    min-width: 0;
  }
  .toolbar-icon-btn {
    --ui-btn-height: var(--phone-touch-min, 36px);
  }
  .filter-input {
    --ui-input-height: 3.2rem;
    padding-left: 4rem;
  }
  .drawer-handle-wrap {
    display: grid;
    grid-template-rows: 0fr;
    transition: grid-template-rows 0.22s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .drawer-handle-wrap.open {
    grid-template-rows: 1fr;
  }
  .drawer-handle-row {
    overflow: hidden;
    min-height: 0;
    display: flex;
    justify-content: center;
  }
  .drawer-handle-pill {
    margin-top: 7px;
    width: 36px;
    height: 4px;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.22);
  }
  .toolbar-actions {
    gap: 0.75rem;
    min-width: 0;
    max-width: 100%;
  }
  .sort-wrap {
    position: relative;
  }
  .sort-wrap :global(.sort-icon) {
    position: absolute;
    left: 1rem;
    z-index: 1;
    color: hsla(var(--white-color-hsl), 0.72);
    pointer-events: none;
  }
  .toolbar-ui-btn {
    --ui-btn-height: 3.2rem;
    --ui-btn-px: 1rem;
    --ui-btn-gap: 0.45rem;
    --ui-btn-font-size: 1.25rem;
    --ui-btn-font-weight: 600;
  }
  .toolbar-btn {
    box-sizing: border-box;
    height: 3.2rem;
    margin: 0;
    padding: 0 1rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.85);
    font-size: 1.25rem;
    font-weight: 600;
    line-height: 1.2;
    cursor: pointer;
    transform: none !important;
    transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
  }
  .sort-wrap :global(.menu-main.menu-control.toolbar-btn.sort-select) {
    box-sizing: border-box;
    width: auto;
    height: 3.2rem;
    margin: 0;
    padding: 0 1rem 0 3.1rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.88);
    font-size: 1.25rem;
    font-weight: 600;
    line-height: 1.2;
    box-shadow: none;
  }
  .sort-wrap :global(.menu-main.menu-control.toolbar-btn.sort-select.open) {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
    box-shadow: none;
    outline: none;
  }
  @media (hover: hover) {
    .sort-wrap :global(.menu-main.menu-control.toolbar-btn.sort-select:not(:disabled):hover) {
      background: var(--gray-color-light);
      color: hsl(var(--white-color-hsl));
      box-shadow: none;
      outline: none;
    }
  }
  .sort-wrap :global(.menu-main.menu-control.toolbar-btn.sort-select:focus-visible) {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
    box-shadow: none;
    outline: none;
  }
  .drawer-notice {
    gap: 0.8rem;
    padding: 0.75rem 1.1rem;
    border-radius: 0.5rem;
    background: hsla(var(--warning-color-hsl), 0.12);
    color: hsla(var(--white-color-hsl), 0.86);
    font-size: 1.25rem;
    line-height: 1.4;
  }
  .drawer-notice :global(.drawer-notice-icon) {
    color: var(--warning-color);
  }
  .drawer-space-chip {
    display: inline-flex;
    align-items: center;
    height: 3.2rem;
    padding: 0 0.9rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.72);
    font-size: 1.25rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .drawer-space-chip.low {
    background: hsla(var(--warning-color-hsl), 0.14);
    color: var(--warning-color);
  }
  .bulk-queue-list {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .bulk-queue-row {
    padding: 0.75rem 1.1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    gap: 1rem;
    font-variant-numeric: tabular-nums;
  }
  .advanced-toggle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.55rem;
    user-select: none;
  }
  .advanced-toggle.on {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .advanced-toggle input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }
  /* Its box is hidden: a desktop keyboard on it rings the whole button, as on every other control (guarded by @supports for WebView < 105). */
  @supports selector(:has(*)) {
    :global(:root:not(.tv):not(.phone):not(.gamepad-nav)) .advanced-toggle:has(input:focus-visible) {
      box-shadow: inset 0 0 0 .4rem var(--white-color);
    }
  }
  /* The sort menu keeps its plain highlight, plus the ring when a keyboard is on it. */
  :global(:root:not(.tv):not(.phone):not(.gamepad-nav)) .sort-wrap :global(.menu-main.menu-control.toolbar-btn.sort-select:focus-visible) {
    box-shadow: inset 0 0 0 .4rem var(--white-color);
  }
  /* Native Android TV & gamepad Tier 2/5 focus for DownloadDrawer controls (no legacy blue ring, works without :has()). */
  :global(:root.tv) .drawer-bar,
  :global(:root.gamepad-nav) .drawer-bar {
    transition: background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .drawer-bar:focus,
  :global(:root.gamepad-nav) .drawer-bar:focus {
    outline: none !important;
    background: var(--tv-fill-row) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .advanced-toggle:focus-within,
  :global(:root.gamepad-nav) .advanced-toggle:focus-within {
    background: var(--tv-fill-row) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .sort-wrap:focus-within :global(.sort-icon),
  :global(:root.gamepad-nav) .sort-wrap:focus-within :global(.sort-icon) {
    color: var(--tv-ink-focus) !important;
  }
  .toggle-track {
    position: relative;
    width: 2.6rem;
    height: 1.45rem;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.12);
    flex-shrink: 0;
    transition: background 0.15s ease;
  }
  .advanced-toggle.on .toggle-track {
    background: var(--tertiary-color);
  }
  .toggle-thumb {
    position: absolute;
    top: 0.18rem;
    left: 0.18rem;
    width: 1.1rem;
    height: 1.1rem;
    border-radius: 50%;
    background: hsla(var(--white-color-hsl), 0.85);
    transition: transform 0.15s ease;
  }
  .advanced-toggle.on .toggle-thumb {
    transform: translateX(1.15rem);
    background: hsl(var(--white-color-hsl));
  }
  @media (hover: hover) {
    .advanced-toggle:hover {
      background: var(--gray-color-light);
      color: hsl(var(--white-color-hsl));
    }
  }
  .torrent-list {
    display: flex;
    flex-direction: column;
  }
  .drawer-empty-results {
    padding: 1.4rem 0.2rem 0.4rem;
    font-size: 1.35rem;
    line-height: 1.4;
  }
  .selection-bar {
    gap: 0.75rem;
    padding: 0.55rem 0.9rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color);
  }
  .selection-count {
    font-size: 1.25rem;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.9);
  }
  .selection-actions {
    gap: 0.6rem;
  }
  /* A touch screen: the filter, sort, Advanced and Check files again meet --phone-touch-min (36px). */
  @media (pointer: coarse) {
    .filter-input {
      --ui-input-height: var(--button-height, 3.2rem);
    }
    .toolbar-ui-btn {
      --ui-btn-height: var(--button-height, 3.2rem);
    }
    .toolbar-btn,
    .sort-wrap :global(.menu-main.menu-control.toolbar-btn.sort-select) {
      height: var(--button-height, 3.2rem);
    }
  }
  :global(:root.phone:not(.tv)) .download-drawer.expanded {
    border-top-left-radius: 12px;
    border-top-right-radius: 12px;
    border-top-color: hsla(var(--white-color-hsl), 0.1) !important;
  }
  :global(:root.phone:not(.tv)) .drawer-bar-row {
    padding: 2px max(8px, var(--safe-area-right, 0px)) 2px max(8px, var(--safe-area-left, 0px));
  }
  :global(:root.phone:not(.tv)) .download-drawer.expanded .drawer-bar-row {
    padding-top: 2px;
    padding-bottom: 4px;
  }
  :global(:root.phone:not(.tv)) .drawer-bar {
    padding: 8px 6px !important;
    border-radius: var(--base-border-radius, 0.4rem);
    font-size: 13px;
  }
  :global(:root.phone:not(.tv)) .download-drawer.expanded .drawer-bar {
    padding-top: 6px !important;
    padding-bottom: 6px !important;
  }
  @media (max-width: 380px) {
    :global(:root.phone:not(.tv)) .drawer-label {
      white-space: normal;
      overflow: visible;
      text-overflow: clip;
      line-height: 1.3;
    }
  }
  :global(:root.phone:not(.tv)) .drawer-body {
    padding-left: max(14px, var(--safe-area-left, 0px)) !important;
    padding-right: max(14px, var(--safe-area-right, 0px)) !important;
    padding-bottom: max(16px, var(--safe-area-gesture-bottom, 0px)) !important;
    max-height: min(68vh, calc(100vh - max(var(--safe-area-top, 0px), 24px) - 110px));
    overscroll-behavior: contain;
    touch-action: pan-y;
    -webkit-overflow-scrolling: touch;
  }
  :global(:root.phone.ime-open:not(.tv)) .drawer-body {
    max-height: calc(100vh - max(var(--safe-area-top, 0px), 24px) - 110px);
  }
  @supports (height: 100dvh) {
    :global(:root.phone:not(.tv)) .drawer-body {
      max-height: min(68dvh, calc(100dvh - max(var(--safe-area-top, 0px), 24px) - 110px));
    }
    :global(:root.phone.ime-open:not(.tv)) .drawer-body {
      max-height: calc(100dvh - max(var(--safe-area-top, 0px), 24px) - 110px);
    }
  }
  :global(:root.phone:not(.tv)) .drawer-empty-results {
    padding: 10px 2px 4px;
    font-size: 13px;
  }
  :global(:root.phone:not(.tv)) .toolbar {
    flex-direction: column;
    align-items: stretch !important;
    gap: 8px !important;
    margin-bottom: 10px !important;
  }
  :global(:root.phone:not(.tv)) .toolbar-search-row {
    flex: none;
    width: 100%;
    gap: 6px;
  }
  :global(:root.phone:not(.tv)) .toolbar-actions {
    flex-wrap: nowrap !important;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    gap: 6px !important;
    padding-bottom: 2px;
  }
  :global(:root.phone:not(.tv)) .toolbar-actions::-webkit-scrollbar {
    display: none;
  }
  :global(:root.phone:not(.tv)) .toolbar-actions > * {
    flex-shrink: 0;
  }
  :global(:root.phone:not(.tv)) .filter-input {
    --ui-input-height: 36px;
    min-height: 36px;
    font-size: 13.5px;
  }
  :global(:root.phone:not(.tv)) .toolbar-ui-btn {
    --ui-btn-height: var(--phone-touch-min, 36px);
    --ui-btn-px: 10px;
    --ui-btn-font-size: 12px;
  }
  :global(:root.phone:not(.tv)) .toolbar-btn,
  :global(:root.phone:not(.tv)) .sort-wrap :global(.menu-main.menu-control.toolbar-btn.sort-select) {
    min-height: var(--phone-touch-min, 36px);
    height: var(--phone-touch-min, 36px);
    font-size: 12px !important;
    padding-left: 10px;
    padding-right: 10px;
    white-space: nowrap;
  }
  :global(:root.phone:not(.tv)) .waiting-list button {
    --ui-btn-height: var(--phone-touch-min, 36px);
    --ui-btn-px: 10px;
    --ui-btn-font-size: 12px;
    white-space: nowrap;
  }
  :global(:root.phone:not(.tv)) .toolbar-icon-btn {
    --ui-btn-height: 36px;
  }
  :global(:root.phone:not(.tv)) .drawer-space-chip {
    height: var(--phone-touch-min, 36px);
    padding: 0 10px;
    font-size: 12px;
  }
  :global(:root.phone:not(.tv)) .sort-wrap :global(.sort-icon) {
    left: 10px;
  }
  :global(:root.phone:not(.tv)) .sort-wrap :global(.menu-main.menu-control.toolbar-btn.sort-select) {
    padding-left: 30px;
  }
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone:not(.tv)) .download-drawer:not(.global) .drawer-body {
      max-height: 65vh;
      max-height: 65dvh;
    }
  }
  /* A touch screen: the folded Downloads bar is as tall as the app's other touch buttons (it was 33 pixels on a phone; review of 3 Dec). */
  @media (pointer: coarse) {
    .drawer-bar {
      min-height: 4.2rem;
    }
  }
  /* A touch screen: the sort, Advanced and Check files again words readable on a phone (11.2 pixels instead of 10.8), each kept
     on one line; a button that no longer fits goes to the next row (review of 4 Dec). */
  @media (pointer: coarse) {
    .toolbar-actions .toolbar-ui-btn {
      --ui-btn-font-size: 1.3rem;
    }
    .toolbar-actions .toolbar-btn,
    .sort-wrap :global(.menu-main.menu-control.toolbar-btn.sort-select) {
      font-size: 1.3rem;
      white-space: nowrap;
    }
  }
  /* A TV: the sort, Advanced and Check files again words read from a sofa (12 pixels at 960; look of 3 Dec). */
  :global(:root.tv) .toolbar-actions .toolbar-ui-btn {
    --ui-btn-font-size: 1.4rem;
  }
  :global(:root.tv) .toolbar-actions .toolbar-btn,
  :global(:root.tv) .sort-wrap :global(.menu-main.menu-control.toolbar-btn.sort-select) {
    font-size: 1.4rem;
  }
  @media (hover: none) and (pointer: none) {
    .toolbar-actions .toolbar-ui-btn {
      --ui-btn-font-size: 1.4rem;
    }
    .toolbar-actions .toolbar-btn,
    .sort-wrap :global(.menu-main.menu-control.toolbar-btn.sort-select) {
      font-size: 1.4rem;
    }
  }
</style>
