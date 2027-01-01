<script context='module'>
  /**
   * The rows the viewer unfolded, by fingerprint. A download moves between the lists while its row is open (a finished one
   * downloads again after "Download this file too", then is finished again) and each list draws its own row: the list of
   * episodes and files stays open across that (owner 2026-11-01: an action updates a row in place, it never jumps).
   */
  const unfolded = new Set()
</script>

<script>
  import { Database, Clapperboard, Projector, EllipsisVertical, ChevronRight, ChevronLeft, X, PencilLine, Play, Pause } from 'lucide-svelte'
  import { onDestroy, onMount, tick } from 'svelte'
  import { settings } from '@/modules/settings.js'
  import { fastPrettyBytes } from '@/modules/util.js'
  import { formatBytes } from '@/modules/library/storage.js'
  import { add, unload, untrack, complete, reannounce, pause, resume, setDownloadPriority, dropEpisode, bringFile, leaveFile, episodeRowMemory, episodePickerGate, stagedTargetMemory } from '@/modules/torrent.js'
  import OtherFiles from '@/components/OtherFiles.svelte'
  import { OTHER_FILES_WORDS } from '@/modules/otherFilesWords.js'
  import { episodeRowsForCard, episodePickerCandidate, pickerAutoOpenKey, shouldAutoOpenPicker, isEpisodeNumber } from '@/modules/torrentEpisodes.js'
  import { rowEpisodeLabelFor, rowsWithSpans, rowEpisodes, rowLabel, rowSaid } from '@/modules/torrentEpisodeLabel.js'
  import { click } from '@/modules/lib/click.js'
  import { eta, createListener } from '@/modules/util.js'
  import { notSharedWhy } from '@/modules/downloadCounts.js'
  import { idleWords, percentDone } from '@/routes/library/components/downloadWords.js'
  import { noHover } from '@/modules/lib/noHover.js'
  import { windowControls } from '@/modules/lib/windowFocus.js'
  import { portal, ensureBody, clampMenuPosition, openedByKeys, createMenuFocusKeeper } from '@/modules/lib/contextMenu.js'
  import { WORDS } from '@/modules/plainWords.js'
  import { smoothSlide, popoverPop } from '@/modules/motion.js'
  import { mediaCache } from '@/modules/cache.js'
  import { libraryDiskMap } from '@/modules/library/diskMap.js'
  import { listedDownloadPath } from '@/modules/library/diskMapVerify.js'
  import { wrongEpisodeChanged, wrongMarksOf, markedWrong } from '@/modules/library/wrongEpisode.js'
  import { WRONG_EPISODE, WRONG_EPISODE_HINT, NOT_WRONG, markedNote } from '@/modules/library/wrongEpisodeCore.js'
  import { reportWrongEpisode, notWrongAfterAll } from '@/modules/library/wrongEpisodeFlow.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import AnimeResolver from '@/modules/anime/animeresolver.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { getId } from '@/modules/anime/animehash.js'
  import { modal, page, requestedSettingsTab, registerBackOverlay } from '@/modules/navigation.js'
  import { pickDownloadFolder } from '@/modules/downloadFolder.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { openEpisodePicker } from '@/modals/episode/EpisodePickerModal.svelte'
  import { declineGrabs, grabQueue } from '@/modules/seasonal/grab/client.js'
  import { askConfirm } from '@/modules/confirmDialog.js'
  import { BESIDE_WORDS, besideRole } from '@/modules/seasonal/grab/besideRace.js'
  import { removedMarks, REMOVED_ROW_LINE, rowMarkedRemoved } from '@/modules/seasonal/grab/removedMarks.js'
  import { cutText } from '@/modules/lib/cutText.js'

  export let data
  export let current = false
  export let completed = false
  export let disableRescan = false
  /** Show seeders / ratio / up speed / etc. */
  export let showAdvanced = false
  /** Whether this row is selected in the Downloads multi-selection. */
  export let selected = false
  /** Optional multi-select click handler: `(hash, event) => boolean` (true when click was handled as selection). */
  export let onRowSelect = null
  /** Optional bulk menu handler: `(hash, clientX, clientY) => boolean` (true when drawer opened a bulk menu). */
  export let onBulkMenu = null

  $: infoHash = data?.infoHash

  function ratioType (ratio, progress) {
    if ((Math.round(ratio * 100) / 100 <= 0 || progress < 1) && !data.incomplete) return 'Downloading'
    else if (ratio < 0.5) return 'little'
    else if (ratio < 1.0) return 'some'
    else if (ratio < 2.5) return 'as much as received'
    return 'more than received'
  }

  let resolved
  $: resolvedInfo = data.infoHash
  $: resolved = getResolvedId(resolvedInfo)
  // A picker or file-editor correction re-reads the mapping, so the rows show the new number.
  const onFileEdit = () => { resolved = getResolvedId(data.infoHash) }
  window.addEventListener('fileEdit', onFileEdit)
  onDestroy(() => window.removeEventListener('fileEdit', onFileEdit))
  function getResolvedId (hash) {
    return getId(hash, { client: true }, true)
  }

  /**
   * A staged torrent has no animehash mapping until something plays it (`stage()` writes none
   * on purpose), so the entry it was queued for stands in: without an entry there is nothing
   * for "Wrong episode?" or the automatic picker to list.
   */
  $: stagedTarget = stagedTargetMemory.recall(data.infoHash)
  $: resolvedId = resolved?.mediaId ?? stagedTarget?.mediaId
  $: stagedEpisode = isEpisodeNumber(resolved?.episode) ? Number(resolved.episode) : stagedTarget?.episode ?? null
  $: episode = resolved?.files?.length <= 1 ? !resolved?.files?.length ? resolved?.episode : (Number.isFinite(Number(resolved?.files?.[0]?.episode)) ? Number(resolved?.files?.[0]?.episode) : resolved?.episode) : null
  $: episodeRange = resolved?.files?.length <= 1 ? !resolved?.files?.length ? (resolved?.episodeRange && `${resolved.episodeRange.first} ~ ${resolved.episodeRange.last}`) : (resolved?.files?.[0]?.episodeRange && `${resolved?.files?.[0].episodeRange.first} ~ ${resolved?.files?.[0].episodeRange.last}`) || (resolved?.episodeRange && `${resolved.episodeRange.first} ~ ${resolved.episodeRange.last}`) : null
  $: search = $mediaCache[resolvedId] ? { media: $mediaCache[resolvedId], episode, episodeRange } : null

  function viewMedia () {
    modal.open(modal.ANIME_DETAILS, $mediaCache[resolvedId])
  }

  function pauseTorrent () {
    if (!infoHash) return
    pause(infoHash)
  }

  function resumeTorrent () {
    if (!infoHash) return
    resume(infoHash)
  }

  // A torrent the viewer removes is not downloaded again by the next check: what AutoGrab took from it, and the episode it was started
  // for by hand. One marked as the wrong episode says nothing of the episode: the right one is still wanted.
  const targetOf = (episode) => markedWrong(infoHash, resolvedId, episode) ? null : { anilistId: resolvedId, episode }
  function notWanted () {
    declineGrabs([{ infoHash, reason: 'removed', target: targetOf(stagedTarget?.episode ?? stagedEpisode) }]).catch(() => {})
  }
  function removeFromList () {
    if (!infoHash) return
    notWanted()
    untrack(infoHash, { destroyStore: false })
  }

  async function removeFromDisk () {
    if (!infoHash) return
    const label = data.name ? AnimeResolver.cleanFileName(data.name) : infoHash
    const confirmed = await askConfirm({
      title: `Delete the files of "${label}"?`,
      message: 'This also removes the download from this list.',
      confirmLabel: 'Delete files',
      danger: true
    })
    if (!confirmed) return
    notWanted()
    untrack(infoHash, { destroyStore: true })
  }

  let menuOpen = false
  let menuX = 0
  let menuY = 0
  let lastMenuX = 0
  let lastMenuY = 0
  let menuEl = null
  let menuLayerEl = null
  /** @type {{ label: string, items: any[] }[]} */
  let menuStack = []
  let pressed = false
  let pressTimer

  /** Paused by the viewer where it is, or stopped before it finished and waiting in the finished list. */
  $: isPausedState = !!(data.paused || (completed && data.incomplete))

  function setPressed (on) {
    pressed = on
    clearTimeout(pressTimer)
    if (on) {
      pressTimer = setTimeout(() => { pressed = false }, 180)
      pressTimer.unref?.()
    }
  }

  function onPointerDown (e) {
    if (e.button !== 0 || !infoHash || menuOpen) return
    if (e.ctrlKey || e.metaKey || e.shiftKey) e.preventDefault()
    setPressed(true)
  }

  /** Left-click unfolds the episodes (owner 2026-11-09: "Make clicking not pause but unfold the torrent"); Ctrl/Shift selects rows. */
  function handleClick (e) {
    if (!infoHash || menuOpen) return
    if (onRowSelect?.(infoHash, e)) return
    if (!hasDetails) return
    episodesOpen = !episodesOpen
  }

  /** The row's pause / resume button: an active download pauses, a paused or finished one starts again. */
  function togglePaused () {
    if (!infoHash) return
    setPressed(true)
    // Let the press paint first.
    requestAnimationFrame(() => setTimeout(() => (canPause ? pauseTorrent() : resumeTorrent()), 90))
  }

  /** The ⋮ button opens the same menu as a right-click, under the button. @param {MouseEvent} e */
  function openMenuFromButton (e) {
    if (!infoHash) return
    const rect = /** @type {HTMLElement} */ (e.currentTarget).getBoundingClientRect()
    if (onBulkMenu?.(infoHash, rect.left, rect.bottom + 4)) return
    placeMenu(rect.left, rect.bottom + 4)
  }

  onDestroy(() => clearTimeout(pressTimer))

  function clampMenu (clientX, clientY) {
    const pos = clampMenuPosition(menuEl, menuLayerEl, clientX, clientY)
    if (!pos) return
    menuEl.style.position = 'fixed'
    menuEl.style.left = `${pos.x}px`
    menuEl.style.top = `${pos.y}px`
    menuX = pos.x
    menuY = pos.y
  }

  async function placeMenu (clientX = lastMenuX, clientY = lastMenuY) {
    lastMenuX = clientX
    lastMenuY = clientY
    menuX = clientX
    menuY = clientY
    menuStack = [{ label: 'Options', items: menuItems }]
    menuByKeys = openedByKeys()
    menuOpen = true
    await tick()
    ensureBody(menuLayerEl)
    clampMenu(clientX, clientY)
    requestAnimationFrame(() => {
      ensureBody(menuLayerEl)
      clampMenu(clientX, clientY)
    })
  }

  function openMenu (e) {
    e.preventDefault()
    e.stopPropagation()
    if (!infoHash) return
    if (onBulkMenu?.(infoHash, e.clientX, e.clientY)) return
    placeMenu(e.clientX, e.clientY)
  }

  function closeMenu () {
    menuOpen = false
    menuStack = []
  }

  // A keyboard or a TV remote: the menu opens on its first item, and closed (Esc, Back, or a pick that stays on the page) it gives
  // the focus back to what opened it; it fell to the page body, from where the remote had to find its way again (review of 3 Dec).
  // Opened with a mouse, the focus stays where it was.
  let menuByKeys = false
  const menuFocus = createMenuFocusKeeper({
    frame: () => menuEl,
    isOpen: () => menuOpen,
    isByKeys: () => menuByKeys
  })
  $: menuFocus(menuOpen)
  let unregisterBack = null
  $: if (menuOpen && !unregisterBack) {
    unregisterBack = registerBackOverlay(() => { menuBack(); return true })
  } else if (!menuOpen && unregisterBack) {
    unregisterBack()
    unregisterBack = null
  }
  onDestroy(() => {
    unregisterBack?.()
    unregisterBack = null
  })

  // Into or out of a submenu the focused item is drawn away: the focus goes to the first item now shown, not to the page body
  // (review of 3 Dec).
  function focusFirstItem () {
    if (menuEl && !menuEl.contains(document.activeElement)) windowControls(menuEl)[0]?.focus({ preventScroll: true })
  }

  /** Esc closes the menu, as every other menu of the app does (owner 2026-11-01: "the context meni doesnt close on ESC"). Seen
   *  2026-11-11: this row's menu stayed open, and the next click anywhere only closed it. */
  function onWindowKey (/** @type {KeyboardEvent} */ e) {
    if (menuOpen && e.key === 'Escape') {
      e.stopPropagation()
      closeMenu()
    }
  }

  function runMenu (item) {
    if (item?.disabled || item?.type === 'separator') return
    if (item?.children?.length) {
      const hadFocus = !!menuEl?.contains(document.activeElement)
      menuStack = [...menuStack, { label: item.label, items: item.children }]
      tick().then(() => { clampMenu(lastMenuX, lastMenuY); if (hadFocus) focusFirstItem() })
      return
    }
    closeMenu()
    item?.onSelect?.()
  }

  function menuBack () {
    if (menuStack.length <= 1) {
      closeMenu()
      return
    }
    const hadFocus = !!menuEl?.contains(document.activeElement)
    menuStack = menuStack.slice(0, -1)
    tick().then(() => { clampMenu(lastMenuX, lastMenuY); if (hadFocus) focusFirstItem() })
  }

  // A paused or unfinished download can always be resumed: it is a download, and the seeding limit is about sharing. (Walk
  // 2026-11-10: a profile from the old build with Persist Files off, a limit of 5, three finished downloads and one downloading
  // offered no Resume for its paused download, in the menu or on the row.) "Start Seeding" for a finished row is as it was.
  $: canResume = !!infoHash && !data.torbox && (completed ? (data.incomplete || data.paused) || (!disableRescan && settings.value.seedingLimit !== 1) : !!data.paused)
  // A finished download that is listed but not loaded in the engine (the seeding limit gave its place to rarer ones, or it waits
  // its turn after start) shares nothing, so it offers no Pause, Stop Seeding or Reannounce (engine walk 2026-11-10, #215).
  $: notLoaded = !!data.stopped
  $: canPause = !completed && !!infoHash && !data.paused && !notLoaded && !data.torbox
  $: currentPriority = data.priority || 'normal'
  $: canSetPriority = !completed && !!infoHash && !data.torbox && (data.progress ?? 0) < 1
  $: menuItems = [
    ...(canPause ? [{ label: data.progress === 1 ? WORDS.pauseSharing : 'Pause Download', close: true, onSelect: () => pauseTorrent() }] : []),
    ...(canResume ? [{ label: isPausedState ? 'Resume' : WORDS.startSharing, close: true, onSelect: () => resumeTorrent() }] : []),
    ...(!current && infoHash ? [{ label: 'Play', close: true, onSelect: () => add(infoHash, search, infoHash) }] : []),
    ...(current && infoHash ? [{ label: 'Stop Playing', close: true, onSelect: () => unload(null, null, true) }] : []),
    ...(!completed && !current && !notLoaded && data.progress === 1 && settings.value.torrentPersist && infoHash ? [{ label: WORDS.stopSharing, close: true, onSelect: () => complete(infoHash) }] : []),
    ...(canSetPriority ? [
      { type: 'separator' },
      {
        label: 'Priority',
        children: [
          { label: 'Low', value: currentPriority === 'low' ? '✓' : undefined, close: true, onSelect: () => setDownloadPriority(infoHash, 'low') },
          { label: 'Normal', value: currentPriority === 'normal' ? '✓' : undefined, close: true, onSelect: () => setDownloadPriority(infoHash, 'normal') },
          { label: 'High', value: currentPriority === 'high' ? '✓' : undefined, close: true, onSelect: () => setDownloadPriority(infoHash, 'high') }
        ]
      }
    ] : []),
    { type: 'separator' },
    // "Wrong episode" (owner 2026-11-13): for a download that is one episode of a known show; on a marked one, the way back.
    ...(canReportWrong ? [{ label: WRONG_EPISODE, hint: WRONG_EPISODE_HINT, close: true, onSelect: () => reportWrongEpisode({ mediaId: resolvedId, episode: reportEpisode, hashes: [infoHash] }) }] : []),
    ...wrongMarks.map((mark) => ({ label: wrongMarks.length > 1 ? `${NOT_WRONG} (episode ${mark.episode})` : NOT_WRONG, close: true, onSelect: () => notWrongAfterAll({ ...mark, hash: infoHash }) })),
    { type: 'separator' },
    ...(infoHash ? [{ label: 'Remove from this list', close: true, onSelect: () => removeFromList() }] : []),
    ...(infoHash ? [{ label: 'Delete the file', danger: true, close: true, onSelect: () => removeFromDisk() }] : []),
    { type: 'separator' },
    ...(resolvedId && $mediaCache[resolvedId] ? [{ label: "Open the show's page", close: true, onSelect: () => viewMedia() }] : []),
    ...(!completed && !notLoaded && infoHash && !data.torbox ? [{ label: WORDS.lookAgain, close: true, onSelect: () => reannounce(infoHash) }] : []),
    ...(data.magnetURI ? [{ label: 'Copy download link', close: true, onSelect: () => copyToClipboard(data.magnetURI, 'download link') }] : [])
  ].filter((item, i, arr) => !(item.type === 'separator' && (i === 0 || i === arr.length - 1 || arr[i - 1]?.type === 'separator')))

  $: activeMenuItems = menuStack[menuStack.length - 1]?.items || menuItems
  $: menuDepth = menuStack.length

  let mounted = false
  let stopListener = null
  onMount(() => { mounted = true })
  $: if (mounted) {
    stopListener?.(false, true)
    const { init } = createListener(infoHash ? [`react-${infoHash}`] : [])
    init(true)
    stopListener = init
  }
  onDestroy(() => stopListener?.(false, true))

  $: progressPct = data.size && !data.missing_pieces ? Math.min(100, Math.max(0, (data.progress || 0) * 100)) : 0
  $: progressLabel = data.size && !data.missing_pieces ? `${percentDone(data.progress)}%` : '-'
  $: notShared = notSharedWhy(data, $settings.seedingLimit)
  // What this download is marked as not being ("Wrong episode"), read again when a mark changes.
  $: wrongMarks = ($wrongEpisodeChanged, infoHash ? wrongMarksOf(infoHash) : [])
  $: wrongNote = markedNote(wrongMarks.map((mark) => mark.episode))
  // The one episode this download stands for: its own record's, else the one it was taken for while it is still downloading.
  $: reportEpisode = !episodeRange && isEpisodeNumber(episode) ? Number(episode) : (!resolved?.files?.length && isEpisodeNumber(stagedEpisode) ? Number(stagedEpisode) : null)
  $: canReportWrong = ($wrongEpisodeChanged, !!(infoHash && resolvedId && $mediaCache[resolvedId] && reportEpisode != null && !markedWrong(infoHash, resolvedId, reportEpisode)))
  // An episode with two downloads at once (the first kept nothing for three minutes, besideRace.js): each row says why.
  $: besideLine = BESIDE_WORDS[besideRole(infoHash, $grabQueue)] || ''
  // A download that gets nothing sends no news, so its row looks at the clock itself.
  let idleClock = 0
  $: idleLabel = (idleClock, completed ? '' : idleWords(data))
  const idleTimer = setInterval(() => { if (idleLabel) idleClock++ }, 5_000)
  onDestroy(() => clearInterval(idleTimer))
  $: statusLabel = data.away
    ? (data.away === 'held' ? 'File in use by another program' : 'Folder not found')
    : completed
    ? (data.missing_pieces
      ? 'Incomplete: parts are missing'
      : isPausedState
        ? 'Paused'
        : 'Completed')
    : data.paused ? (data.noSpace ? 'Paused: not enough free space' : 'Paused') : (data.priorityPaused || data.waiting)
      ? 'Queued'
      : data.progress === 1
        ? (data.stopped ? 'Completed' : WORDS.sharing)
        : data.size && (data.downloadSpeed || data.uploadSpeed)
          ? 'Downloading'
          : (data.relay || data.torbox)
            ? (data.progress > 0 ? 'Downloading' : 'Preparing on server')
            : (data.name && idleLabel) || '-'
  $: fetching = !completed && (data.progress ?? 0) < 1
  $: etaLabel = fetching && data.eta > 0 && data.eta < Infinity ? eta(new Date(Date.now() + data.eta)) : '-'
  $: downLabel = fetching ? `${fastPrettyBytes(data.downloadSpeed || 0)}/s` : '-'
  $: upLabel = completed ? '-' : `${fastPrettyBytes(data.uploadSpeed || 0)}/s`
  /**
   * The trackers' seeder count, or a dash while it is not known (open work 3.15; owner R4: no made-up numbers). The engine gives 0
   * both before any tracker has answered and for a download no tracker lists, so 0 reads as a dash.
   * @param {unknown} total
   */
  const trackerSeeders = (total) => (Number(total) > 0 ? String(Number(total)) : '-')
  $: ratioLabel = !completed && data.name
    ? `${(data.progress ? ((Math.ceil((data.ratio || 0) * 100) / 100)?.toFixed(2)) : '0.00')}`
    : (data.incomplete && !data.missing_pieces ? '0.01' : '-')
  $: sizeLabel = formatBytes(data.size)

  /**
   * The tracked unit is an episode, not a torrent.
   *
   * A batch ranks the same as a single episode precisely because only the wanted files come
   * down out of it, and a single bar over the pack hides that — it reads as "downloading 12
   * episodes" when eleven of them were never selected. The worker reports one row per video
   * file; the ones it is not fetching stay listed, greyed, so the pack's size still adds up.
   */
  $: liveRows = Array.isArray(data.episodes) ? data.episodes : []
  /**
   * The worker reports rows only while a torrent is staged. A completed or seeding card lists
   * the rows it last reported (or the stored file mappings), so the tracker and its buttons
   * do not vanish the moment the download finishes (`episodeRowsForCard`).
   */
  $: remembered = liveRows.length ? null : episodeRowMemory.recall(data.infoHash)
  // Every piece is here, seeding or completed: its episodes are done, not "0%" from the last report while it was downloading.
  $: finished = !!(!data.incomplete && !data.missing_pieces && (data.progress ?? 0) >= 1)
  /**
   * The episode the row holds, for its badge when the mapping names none: one wanted episode gives its number, several their range
   * (owner 2026-11-09: "show episode number instead of batch icon").
   */
  $: rowEpisodeLabel = rowEpisodeLabelFor(episodeRows, resolvedId)
  // With what a file of several episodes holds ("ep 06 ~ 10"): the number in such a file's name is the file's, not an episode's.
  $: episodeRows = rowsWithSpans(episodeRowsForCard({ liveRows, remembered, mappingFiles: resolved?.files, finished }), resolved?.files)
  $: wantedRows = episodeRows.filter((row) => row.wanted)
  $: wholePackFallback = !!(data.wholePackFallback || (!liveRows.length && remembered?.wholePackFallback))
  /**
   * Every download lists its episodes, a single file too: the row is where "Wrong episode?"
   * lives, and a one-file torrent can be mislabelled as easily as a pack. Folded by default.
   */
  $: hasEpisodeList = episodeRows.length > 0
  // The release's files that are not its videos (owner 2026-11-11: a download takes only the episode; the other files are listed
  // here "with option to bring them in too"). The engine reports them for a download it holds (otherFilesWords.js).
  $: otherFiles = Array.isArray(data.otherFiles) ? data.otherFiles : []
  /** The row unfolds when it has episodes or other files to list. */
  $: hasDetails = hasEpisodeList || otherFiles.length > 0
  let episodesOpen = unfolded.has(data?.infoHash)
  $: if (data?.infoHash) { if (episodesOpen) unfolded.add(data.infoHash); else unfolded.delete(data.infoHash) }
  /**
   * The list opens by itself when the app could not tell which file is the asked episode.
   *
   * None of the release's videos is downloaded then (torrentSelection.js `wantedFiles`): the list is where the viewer says
   * which file it is ("Download this file too" on its row), so it is the one moment the list opens without being asked.
   */
  $: if (data.wholePackFallback) episodesOpen = true

  const epLabel = rowLabel

  /**
   * "Change episode" on a file's row: the file is right, the episode number read off its name is not. Re-pointing the
   * mapping is the fix.
   */
  function fixEpisode (row) {
    if (!infoHash || !row.fileHash || !resolvedId) return
    openEpisodePicker({
      infoHash,
      fileHash: row.fileHash,
      name: row.name,
      size: row.size,
      // Where it is on this disk: the Library's entry of the file changes too.
      localPath: row.localPath || listedDownloadPath(libraryDiskMap.value, { folder: data.folder, name: row.name, size: row.size }),
      episode: row.episode,
      mediaId: resolvedId,
      currentMediaId: row.mediaId ?? resolvedId,
      // Its other files keep the torrent on its own entry when this one is re-pointed.
      fileCount: episodeRows.length
    })
  }

  /**
   * The picker opens by itself when the downloads side cannot tell which file is which
   * (`episodePickerCandidate`): once per torrent and staged episode, never in the player,
   * never over another modal, never for a finished download (`shouldAutoOpenPicker`).
   */
  $: pickerCandidate = hasEpisodeList && !completed
    ? episodePickerCandidate(episodeRows, { wholePackFallback: !!data.wholePackFallback, stagedEpisode, episodeCount: $mediaCache[resolvedId]?.episodes })
    : null
  $: autoOpenPicker(pickerCandidate, $page, $modal)
  function autoOpenPicker (candidate, currentPage, modals) {
    if (!candidate) return
    const key = pickerAutoOpenKey(infoHash, stagedEpisode)
    if (!shouldAutoOpenPicker({
      candidate,
      key,
      alreadyShown: episodePickerGate.has(key),
      lastAutoOpenAt: episodePickerGate.lastAt,
      completed,
      page: currentPage,
      modalCount: Object.keys(modals || {}).length,
      // The picker lists the entry's episodes, so it needs the entry itself, not only its id.
      mediaId: $mediaCache[resolvedId] ? resolvedId : null
    })) return
    episodePickerGate.mark(key)
    episodesOpen = true
    fixEpisode(candidate.row)
  }

  /**
   * Play this child file, not whichever episode the parser / list-status would prefer.
   *
   * `add` promotes an already-staging torrent into the player and republishes its files;
   * `fileHash` is the pin MediaHandler honours so the whole-pack fallback still plays the
   * row you clicked rather than the first mis-labelled one.
   */
  function playRow (row) {
    if (!infoHash || !row.fileHash) return
    const media = resolvedId ? $mediaCache[resolvedId] : null
    add(infoHash, media
      ? { media, episode: row.episode, fileHash: row.fileHash }
      : { fileHash: row.fileHash }, infoHash)
  }

  async function dropRow (row) {
    if (!infoHash) return
    const label = rowSaid(row)
    const last = wantedRows.length <= 1
    const confirmed = await askConfirm({
      title: `Stop downloading ${label}?`,
      message: last
        ? 'It is the last one left, so this download is removed from the list. Files already downloaded are kept.'
        : 'Files already downloaded are kept.',
      confirmLabel: 'Stop downloading',
      danger: true
    })
    if (!confirmed) return
    if (last) notWanted()
    // Every episode the file holds: a file of episodes 6 to 10 that is stopped is not fetched again for episode 7.
    else declineGrabs(rowEpisodes(row).map((episode) => ({ infoHash, episode, reason: 'removed', target: targetOf(episode) }))).catch(() => {})
    dropEpisode(infoHash, row.index)
  }
</script>

<!-- In the capture phase: the row's own parts stop key presses from leaving them (the "More" button's slot does), and after a click on
     "More" the focus is on that button, so a listener further out never heard Esc (seen 2026-11-11: the menu stayed open). -->
<svelte:window on:keydown|capture={onWindowKey} />
<div
  role='button'
  tabindex='0'
  class='torrent-card'
  class:pressed={pressed}
  class:selected={selected}
  class:not-reactive={menuOpen}
  class:current={current}
  class:option={!!infoHash}
  class:pointer={!!infoHash && hasDetails}
  data-selected={selected ? 'true' : undefined}
  aria-expanded={hasDetails ? episodesOpen : undefined}
  use:click={handleClick}
  on:pointerdown={onPointerDown}
  on:contextmenu={openMenu} data-held-menu
  on:keydown={(e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      handleClick(e)
    }
  }}
>
  <div class='row-line'>
    {#if hasDetails}
      <button
        type='button'
        class='ui-btn ui-btn-ghost ui-btn-icon row-toggle'
        class:open={episodesOpen}
        aria-expanded={episodesOpen}
        aria-label={hasEpisodeList ? (episodesOpen ? 'Hide episodes' : 'Show episodes') : (episodesOpen ? 'Hide files' : 'Show files')}
        use:click={() => { episodesOpen = !episodesOpen }}
      >
        <ChevronRight size='1.4rem' />
      </button>
    {:else}
      <span class='row-toggle-spacer'></span>
    {/if}
    {#if resolvedId && $mediaCache[resolvedId]}
      {#if episodeRange || episode || episode === 0}
        <span class='ep-badge'><Clapperboard size='1.3rem' /><span>{episodeRange || episode}</span></span>
      {:else if $mediaCache[resolvedId]?.format === 'MOVIE'}
        <span class='ep-badge'><Projector size='1.3rem' /></span>
      {:else if rowEpisodeLabel}
        <span class='ep-badge'><Clapperboard size='1.3rem' /><span>{rowEpisodeLabel}</span></span>
      {:else}
        <span class='ep-badge'><Database size='1.3rem' /></span>
      {/if}
    {/if}
    <span class='row-name' use:cutText>
      {#if resolvedId && $mediaCache[resolvedId]}
        <span class='title-text'>{anilistClient.title($mediaCache[resolvedId])}</span>
        {#if data.name}<span class='file-text'>{AnimeResolver.cleanFileName(data.name)}</span>{/if}
      {:else}
        <span class='title-text'>{(data.name && AnimeResolver.cleanFileName(data.name)) || '-'}</span>
      {/if}
    </span>
    {#if canSetPriority && currentPriority !== 'normal'}
      <span class='priority-badge' class:high={currentPriority === 'high'} class:low={currentPriority === 'low'}>
        {currentPriority === 'high' ? 'High' : 'Low'}
      </span>
    {/if}
    <span class='row-track'>
      <span class='row-fill' class:done={progressPct >= 100 && !isPausedState} class:paused={isPausedState} style='width: {progressPct}%'></span>
    </span>
    <span class='row-stat pct'>{progressLabel}</span>
    <!-- Focusable when it has a reason to tell, so a keyboard or a TV remote can read it (hoverTip.js shows a hover text on focus).
         And it answers its own click and Enter with that reason, on a PC too (owner 2026-11-13: "Shown on click or press
         everywhere, like the countdown line"): the row around it does not open or close for that click (tipPress.js). -->
    <!-- svelte-ignore a11y-no-noninteractive-tabindex -->
    <span class='row-stat status' class:tells={!!notShared} title={notShared || undefined} tabindex={notShared ? 0 : undefined} data-tip-own-click={notShared ? '' : undefined} use:cutText>{statusLabel}</span>
    <span class='row-stat speed' class:dash-empty={downLabel === '-'}>{downLabel}</span>
    <span class='row-stat eta' class:dash-empty={etaLabel === '-'}>{etaLabel}</span>
    <!-- Keeps a click or Enter on these buttons from also unfolding the row. -->
    <div class='react-{infoHash} menu-slot' class:d-none={!infoHash} role='presentation' on:click|stopPropagation on:keydown={(e) => { if (!e.key.startsWith('Arrow')) e.stopPropagation() }}>
      {#if canPause || canResume}
        <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon menu-btn' title={canPause ? 'Pause' : isPausedState ? 'Resume' : WORDS.startSharing} aria-label={canPause ? 'Pause' : 'Resume'} on:click={togglePaused}>
          <svelte:component this={canPause ? Pause : Play} size='1.5rem' />
        </button>
      {/if}
      <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon menu-btn' title='More' aria-label='More' on:click={openMenuFromButton}>
        <EllipsisVertical size='1.6rem' />
      </button>
    </div>
  </div>

  {#if wrongNote}
    <!-- Said in the row itself: a marked download looks like any paused one otherwise. -->
    <div class='row-detail'><p class='row-note'>{wrongNote}</p></div>
  {/if}

  {#if notShared && $noHover}
    <!-- Why a finished download is not shared. With a mouse it is the status word's hover text and takes no room (owner
         2026-11-11: "wouldnt that make it take more space and disturb the UI"); a line of the row only where there is no hover
         (a TV remote, a touch screen: owner, Android/TV matters). -->
    <div class='row-detail'><p class='row-note'>{notShared}</p></div>
  {/if}

  {#if besideLine}
    <div class='row-detail'><p class='row-note'>{besideLine}</p></div>
  {/if}

  {#if data.noSpace && !completed}
    <div class='row-detail d-flex flex-wrap align-items-center' style='gap: 0.6rem;' on:click|stopPropagation on:keydown={(e) => { if (!e.key.startsWith('Arrow')) e.stopPropagation() }} role='presentation'>
      <p class='episode-warning mb-0'>Free up space on this drive or choose another download folder, then press Resume.</p>
      {#if !SUPPORTS.isAndroid && !SUPPORTS.isTV}
        <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' use:click={() => pickDownloadFolder()}>Change folder</button>
      {/if}
      <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' use:click={() => { requestedSettingsTab.set('Client'); page.navigateTo(page.SETTINGS) }}>Storage settings</button>
    </div>
  {/if}

  <!-- A release its site has removed (most often a fake that was taken down): the row says so; nothing is deleted. -->
  {#if rowMarkedRemoved($removedMarks, data.infoHash)}
    <div class='row-detail'><p class='episode-warning'>{REMOVED_ROW_LINE}</p></div>
  {/if}

  {#if wholePackFallback}
    <div class='row-detail' on:click|stopPropagation on:keydown={(e) => { if (!e.key.startsWith('Arrow')) e.stopPropagation() }} role='presentation'>
      <p class='episode-warning'>
        {OTHER_FILES_WORDS.couldNotTell}
      </p>
    </div>
  {/if}

  {#if hasEpisodeList && episodesOpen}
    <div class='row-detail' transition:smoothSlide={{ duration: 180 }} on:click|stopPropagation on:keydown={(e) => { if (!e.key.startsWith('Arrow')) e.stopPropagation() }} role='presentation'>
      <ul class='episode-list'>
        {#each episodeRows as row (row.index != null ? `i${row.index}` : `h${row.fileHash}`)}
          <li class='episode-row' class:skipped={!row.wanted}>
            <span class='episode-name' title={row.name} data-tip-overflow use:cutText>{epLabel(row)}</span>
            <span class='episode-size text-muted'>{row.size ? formatBytes(row.size) : '-'}</span>
            <span class='episode-track'>
              <span class='episode-fill' class:done={row.done} style='width: {percentDone(row.wanted ? row.progress : 0)}%'></span>
            </span>
            <!-- `done` is the client's own per-file flag. The bar beside it is derived from
                 piece completion over the file's byte range, and pieces straddle file
                 boundaries — good enough to watch, never good enough to call it finished. -->
            <span class='episode-pct text-muted'>
              {#if !row.wanted}{OTHER_FILES_WORDS.notDownloaded}{:else if row.done}done{:else}{percentDone(row.progress)}%{/if}
            </span>
            {#if row.fileHash}
              <button
                type='button'
                class='ui-btn ui-btn-ghost ui-btn-icon episode-play'
                title='Play this episode'
                aria-label={`Play ${epLabel(row)}`}
                use:click={() => playRow(row)}
              >
                <Play size='1.4rem' />
              </button>
            {:else}
              <span class='episode-drop-spacer'></span>
            {/if}
            {#if row.fileHash && resolvedId}
              <button
                type='button'
                class='ui-btn ui-btn-ghost ui-btn-icon episode-fix'
                title='Change episode'
                aria-label={`Change which episode ${epLabel(row)} is`}
                use:click={() => fixEpisode(row)}
              >
                <PencilLine size='1.4rem' />
              </button>
            {:else}
              <span class='episode-drop-spacer'></span>
            {/if}
            {#if row.wanted && !completed && !data.torbox && row.index != null}
              <button
                type='button'
                class='ui-btn ui-btn-danger-quiet ui-btn-icon episode-drop'
                title='Stop downloading this episode'
                aria-label={`Stop downloading ${epLabel(row)}`}
                use:click={() => dropRow(row)}
              >
                <X size='1.4rem' />
              </button>
            {:else}
              <span class='episode-drop-spacer'></span>
            {/if}
            <!-- A video of the release that was left out (another episode of a pack): one click brings it in. -->
            {#if !row.wanted && row.index != null && infoHash && !data.torbox}
              <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm episode-bring' use:click={() => bringFile(infoHash, row.index)}>{OTHER_FILES_WORDS.bring}</button>
            {/if}
          </li>
        {/each}
      </ul>
    </div>
  {/if}

  {#if otherFiles.length && episodesOpen}
    <div class='row-detail' transition:smoothSlide={{ duration: 180 }} on:click|stopPropagation on:keydown={(e) => { if (!e.key.startsWith('Arrow')) e.stopPropagation() }} role='presentation'>
      <OtherFiles files={otherFiles} more={data.otherFilesMore} bring={(index, confirmed) => bringFile(infoHash, index, confirmed === true)} leave={(index) => leaveFile(infoHash, index)} />
    </div>
  {/if}

  {#if showAdvanced}
    <div class='row-advanced' transition:smoothSlide={{ duration: 160 }}>
      <span><span class='adv-label'>Size</span> {sizeLabel}</span>
      <span><span class='adv-label'>Sent back</span> {ratioLabel}{#if data.name && !completed}<span class='adv-label adv-after'>{ratioType(data.ratio || 0, data.progress)}</span>{/if}</span>
      <span><span class='adv-label'>Upload speed</span> {upLabel}</span>
      <span><span class='adv-label'>Seeders</span> {completed ? '-' : `${data.numSeeders || 0}`}{#if !completed}<span class='adv-label adv-after'>of {trackerSeeders(data.totalSeeders)}</span>{/if}</span>
    </div>
  {/if}
</div>

{#if menuOpen}
  <div class='menu-layer menu-open' bind:this={menuLayerEl} use:portal>
    <button type='button' class='menu-backdrop' aria-label='Close menu' on:click={closeMenu} on:contextmenu|preventDefault={closeMenu}></button>
    <div
      bind:this={menuEl}
      in:popoverPop|global={{ duration: 130 }}
      out:popoverPop|global={{ duration: 100, out: true }}
      class='card-menu'
      style:position='fixed'
      style:left='{menuX}px'
      style:top='{menuY}px'
      style:z-index='100001'
      role='menu'
    >
      {#if menuDepth > 1}
        <button type='button' class='card-menu-item menu-back' on:click={menuBack}>
          <ChevronLeft size='1.8rem' class='menu-icon' />
          {menuStack[menuDepth - 1]?.label || 'Back'}
        </button>
        <div class='menu-sep'></div>
      {/if}
      {#each activeMenuItems as item, i (item.type === 'separator' ? `sep-${i}` : item.label)}
        {#if item.type === 'separator'}
          <div class='menu-sep'></div>
        {:else}
          <button type='button' class='card-menu-item' class:has-hint={!!item.hint} class:danger={item.danger} disabled={item.disabled} on:click={() => runMenu(item)}>
            <span class='menu-item-body'>
              <span class='menu-item-label'>{item.label}</span>
              {#if item.hint}
                <span class='menu-item-hint'>{item.hint}</span>
              {/if}
            </span>
            {#if item.value}
              <span class='menu-item-value'>{item.value}</span>
            {/if}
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
  .torrent-card {
    display: flex;
    flex-direction: column;
    padding: 0 0.6rem;
    margin-bottom: 0.15rem;
    border-radius: var(--base-border-radius, 0.4rem);
    color: inherit;
    text-align: left;
    width: 100%;
    transition: background 0.15s ease;
  }
  @media (hover: hover) {
    .torrent-card.option:hover {
      background: hsla(var(--white-color-hsl), 0.05);
    }
  }
  .torrent-card:focus-visible {
    background: hsla(var(--white-color-hsl), 0.06);
  }
  .torrent-card:active:not(.not-reactive),
  .torrent-card.pressed:not(.not-reactive) {
    background: hsla(var(--white-color-hsl), 0.09);
  }
  .torrent-card.current {
    background: hsla(var(--white-color-hsl), 0.06);
  }
  /* Plain lighter fill for selected rows (owner 2026-11-02: "prefer just plain highlights", no coloured bar or glow). */
  .torrent-card.selected {
    background: hsla(var(--white-color-hsl), 0.13);
  }
  @media (hover: hover) {
    .torrent-card.selected:hover {
      background: hsla(var(--white-color-hsl), 0.17);
    }
  }
  .row-line {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    min-height: 4rem;
    font-size: 1.3rem;
    user-select: none;
  }
  .row-toggle-spacer {
    flex-shrink: 0;
    width: 2rem;
    height: 2rem;
  }
  .row-toggle {
    flex-shrink: 0;
    --ui-btn-height: 2rem;
    margin: 0;
  }
  .row-toggle :global(svg) {
    transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .row-toggle.open :global(svg) {
    transform: rotate(90deg);
  }
  .row-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title-text {
    font-weight: 600;
    color: hsl(var(--white-color-hsl));
  }
  .file-text {
    margin-left: 0.6rem;
    color: var(--ink-muted);
  }
  .ep-badge {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    flex-shrink: 0;
    padding: 0.1rem 0.4rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.1);
    font-size: 1.15rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .priority-badge {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    padding: 0.1rem 0.4rem;
    border-radius: var(--base-border-radius, 0.4rem);
    font-size: 1.1rem;
    font-weight: 600;
  }
  .priority-badge.high {
    background: hsla(var(--completed-hsl), 0.2);
    color: var(--completed-color);
  }
  .priority-badge.low {
    background: hsla(var(--warning-color-hsl), 0.2);
    color: var(--planning-color);
  }
  .row-track {
    flex-shrink: 0;
    width: 9rem;
    height: 0.4rem;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.08);
    overflow: hidden;
  }
  .row-fill {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--current-color);
    transition: width 0.2s ease;
  }
  .row-fill.done {
    background: var(--completed-color);
  }
  .row-fill.paused {
    background: hsla(var(--white-color-hsl), 0.52);
  }
  .row-stat {
    flex-shrink: 0;
    color: hsla(var(--white-color-hsl), 0.55);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .row-stat.pct {
    width: 5rem;
    text-align: right;
    color: hsla(var(--white-color-hsl), 0.8);
  }
  /* Wide enough for the longer status lines on two rows ("Looking for people who have it"); the short words sit as before. */
  .row-stat.status {
    width: 13rem;
    white-space: normal;
    line-height: 1.15;
  }
  /* The status word that has a reason to tell: the question-mark pointer says a click on it answers. */
  .row-stat.status.tells {
    cursor: help;
  }
  .row-stat.speed {
    width: 8rem;
    text-align: right;
  }
  .row-stat.eta {
    width: 8.5rem;
    text-align: right;
  }
  .menu-slot {
    display: flex;
    gap: 0.2rem;
    flex-shrink: 0;
  }
  .menu-btn {
    --ui-btn-height: 2.6rem;
  }
  /* A finger: Pause, More and the fold arrow are as large as the app's other touch buttons (22 and 17 pixels on a phone; the fold
     arrow was still 31 pixels, review of 3 Dec). A phone's row has the room: its name is on a line of its own. */
  @media (pointer: coarse) {
    .menu-btn {
      --ui-btn-height: 4.2rem;
    }
    .menu-slot {
      gap: 0.4rem;
    }
    .row-toggle {
      --ui-btn-height: 4.2rem;
    }
    .row-toggle-spacer {
      width: 4.2rem;
      height: 4.2rem;
    }
  }
  .row-detail {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    padding: 0 0 0.7rem 2.8rem;
  }
  .row-detail.flex-wrap {
    flex-direction: row;
  }
  .row-note {
    margin: 0;
    font-size: 1.2rem;
    color: hsla(var(--white-color-hsl), 0.55);
  }
  .row-advanced {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem 1.6rem;
    padding: 0 0 0.7rem 2.8rem;
    font-size: 1.15rem;
    color: hsla(var(--white-color-hsl), 0.75);
    font-variant-numeric: tabular-nums;
  }
  .adv-label {
    color: var(--ink-muted);
  }
  .adv-after {
    margin-left: 0.4rem;
  }
  .episode-warning {
    margin: 0;
    padding: 0.4rem 0.55rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--warning-color-hsl), 0.18);
    color: var(--planning-color);
    font-size: 1.25rem;
    line-height: 1.35;
  }
  .episode-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .episode-row {
    display: grid;
    /* The last column is the "Download this file too" button of a left-out file; rows without one give it no room. */
    grid-template-columns: minmax(0, 8rem) minmax(0, 6rem) minmax(4rem, 1fr) minmax(4rem, max-content) 2rem 2rem 2rem auto;
    align-items: center;
    gap: 0.5rem;
    font-size: 1.1rem;
  }
  /* A left-out file reads dimmer; its button does not. */
  .episode-row.skipped > span {
    opacity: 0.45;
  }
  .episode-bring {
    --ui-btn-height: 2.2rem;
    --ui-btn-px: 0.4rem;
    --ui-btn-font-size: 1.1rem;
    white-space: nowrap;
  }
  .episode-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .episode-size,
  .episode-pct {
    font-variant-numeric: tabular-nums;
  }
  .episode-track {
    height: 0.4rem;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.08);
    overflow: hidden;
  }
  .episode-fill {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--current-color);
    transition: width 0.2s ease;
  }
  .episode-fill.done {
    background: var(--completed-color);
  }
  .episode-play,
  .episode-fix,
  .episode-drop {
    --ui-btn-height: 2rem;
  }
  /* A finger: the episode lines, notes and numbers read at the app's touch text size, and Play, Change episode, Stop and
     "Download this file too" are as large as its other touch buttons (9.5 pixel text and 17 pixel buttons on a phone;
     review of 4 Dec). After the rules above, so it wins over them. */
  @media (pointer: coarse) {
    .episode-row,
    .episode-warning,
    .row-note,
    .row-advanced {
      font-size: 1.3rem;
    }
    .episode-row {
      grid-template-columns: minmax(0, 8rem) minmax(0, 6rem) minmax(4rem, 1fr) minmax(4rem, max-content) 4.2rem 4.2rem 4.2rem auto;
    }
    .episode-bring {
      --ui-btn-height: var(--button-height);
      --ui-btn-px: 1rem;
      --ui-btn-font-size: 1.3rem;
    }
    .episode-play,
    .episode-fix,
    .episode-drop {
      --ui-btn-height: 4.2rem;
    }
  }
  /* Narrow viewports & phones: stack rows cleanly below 720px so status/progress never vanish between 576px and 720px. */
  @media (max-width: 720px) {
    .row-line {
      flex-wrap: wrap;
      row-gap: 0.35rem;
      padding: 0.6rem 0;
    }
    .row-name {
      order: -1;
      flex: 1 1 0;
      min-width: 0;
      padding-left: 0;
    }
    .row-toggle-spacer {
      display: none;
    }
    .row-track {
      order: 10;
      flex: 1 0 100%;
      width: 100%;
      margin-top: 0.25rem;
    }
    .row-stat.pct {
      order: 1;
      flex-basis: auto;
    }
    .row-stat.pct,
    .row-stat.speed,
    .row-stat.eta {
      width: auto;
      text-align: left;
    }
    .row-stat.speed.dash-empty,
    .row-stat.eta.dash-empty {
      display: none;
    }
    .row-stat.status {
      order: 2;
      display: block;
      width: auto;
      min-width: 0;
      white-space: normal;
    }
    .row-stat.speed { order: 3; }
    .row-stat.eta { order: 4; }
    .row-line::after {
      content: '';
      order: 0;
      flex-basis: 100%;
      height: 0;
    }
    .menu-slot {
      order: -1;
      margin-left: auto;
    }
    .row-toggle {
      order: -2;
    }
    .row-toggle ~ .row-name {
      flex: 1 1 0;
    }
    .row-detail,
    .row-advanced {
      padding-left: 0;
    }
    .episode-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.4rem 0.8rem;
    }
    .episode-track,
    .episode-drop-spacer {
      display: none;
    }
    .episode-name {
      flex: 1 1 auto;
      min-width: 6rem;
    }
    .episode-size,
    .episode-pct {
      white-space: nowrap;
    }
    .episode-play,
    .episode-drop-spacer + .episode-drop-spacer + .episode-drop {
      margin-left: auto;
    }
    .episode-bring {
      flex: 1 1 100%;
    }
  }
  :global(:root.phone:not(.tv)) .torrent-card {
    background: var(--dark-color);
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 2px 10px 4px;
    margin-bottom: 6px;
  }
  :global(:root.phone:not(.tv)) .torrent-card.selected {
    background: var(--gray-color-light);
  }
  :global(:root.phone:not(.tv)) .row-line {
    gap: 6px;
    row-gap: 4px;
    min-height: 0;
    padding: 8px 0 6px;
    font-size: 13px;
  }
  :global(:root.phone:not(.tv)) .row-toggle {
    position: relative;
    --ui-btn-height: 22px;
    margin-left: -4px;
  }
  :global(:root.phone:not(.tv)) .row-toggle::after {
    content: '';
    position: absolute;
    top: -7px;
    right: -7px;
    bottom: -7px;
    left: -7px;
  }
  :global(:root.phone:not(.tv)) .row-stat {
    font-size: 11.5px;
    color: hsla(var(--white-color-hsl), 0.68);
  }
  :global(:root.phone:not(.tv)) .row-stat.pct {
    color: hsla(var(--white-color-hsl), 0.9);
    font-weight: 600;
  }
  :global(:root.phone:not(.tv)) .row-track {
    margin-top: 4px;
    height: 3px;
  }
  :global(:root.phone:not(.tv)) .menu-slot {
    gap: 2px;
  }
  :global(:root.phone:not(.tv)) .menu-btn {
    --ui-btn-height: var(--phone-touch-min, 36px);
  }
  :global(:root.phone:not(.tv)) .episode-bring,
  :global(:root.phone:not(.tv)) .row-note .ui-btn {
    --ui-btn-height: var(--phone-touch-min, 36px);
  }
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone:not(.tv)) .episode-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.4rem 0.8rem;
    }
    :global(:root.phone:not(.tv)) .episode-track,
    :global(:root.phone:not(.tv)) .episode-drop-spacer {
      display: none;
    }
    :global(:root.phone:not(.tv)) .episode-name {
      flex: 1 1 auto;
      min-width: 6rem;
    }
    :global(:root.phone:not(.tv)) .episode-play,
    :global(:root.phone:not(.tv)) .episode-drop-spacer + .episode-drop-spacer + .episode-drop {
      margin-left: auto;
    }
  }
  .menu-item-body {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.15rem;
    min-width: 0;
    flex: 1 1 auto;
  }
  .menu-item-hint {
    font-size: 1.15rem;
    font-weight: 400;
    line-height: 1.25;
    color: var(--ink-muted, hsla(var(--white-color-hsl), 0.56));
    white-space: normal;
  }
  .card-menu-item.has-hint {
    align-items: flex-start;
    height: auto;
    padding-top: 0.7rem;
    padding-bottom: 0.7rem;
  }
  /* A TV: the download rows read from a sofa (12.5 pixels at 960). */
  :global(:root.tv) .row-line { font-size: 1.45rem; }
</style>
