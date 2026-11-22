<script context='module'>
  import { onMount, onDestroy, tick } from 'svelte'
  import { toast } from 'svelte-sonner'
  import { Search, ChevronUp, ChevronDown } from 'lucide-svelte'
  import { matchPhrase } from '@/modules/util.js'
  import { status } from '@/modules/networking.js'
  import { ensureAniListScoreFormat } from '@/modules/settings.js'
  import { COMMON } from '@/modules/bridge.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import Helper from '@/modules/providers/helper.js'
  import { playAnime } from '@/modals/torrent/TorrentModal.svelte'
  import { modal } from '@/modules/navigation.js'
  import Debug from 'debug'
  import { loadedTorrent, stagingTorrents, seedingTorrents, completedTorrents, untrack } from '@/modules/torrent.js'
  import { declineGrab } from '@/modules/seasonal/grab/client.js'
  import {
    loadLibraryLists,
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
  import LibraryDetailsPanel from '@/routes/library/components/LibraryDetailsPanel.svelte'
  import PlacedFiles from '@/routes/library/components/PlacedFiles.svelte'
  import DeleteFilesDialog from '@/routes/library/components/DeleteFilesDialog.svelte'
  import { settings as appSettings } from '@/modules/settings.js'
  import { temporaryFolder, usesTemporaryFolder, pickDownloadFolder } from '@/modules/downloadFolder.js'
  import { formatBytes, showBytes, libraryBytes, otherDownloadBytes, watchedAndFinished, driveUsage } from '@/modules/library/storage.js'
  import { drawerRequest } from '@/modules/library/drawerRequest.js'
  import { deletedDescription, notAgainLine } from '@/modules/library/deletedWords.js'

  const debug = Debug('ui:library:page')

  /** @typedef {'title' | 'progress' | 'episodes' | 'size' | 'score'} SortKey */

  /** @type {Array<{ key: SortKey, label: string, align: 'start' | 'center' | 'end' }>} */
  const SORT_COLUMNS = [
    { key: 'title', label: 'Title', align: 'start' },
    { key: 'progress', label: 'Progress', align: 'start' },
    { key: 'episodes', label: 'Episodes', align: 'center' },
    // Space on disk (owner 2026-11-10: "proper tools to manage space"): a shared download counts for each show it holds.
    { key: 'size', label: 'Size', align: 'end' },
    { key: 'score', label: 'Score', align: 'end' }
  ]
</script>
<script>
  /**
   * Where the lists come from: unset in the app (the signed-in account's lists). The UI Kit's Library scene gives made-up ones
   * (showcase/libraryLists.js), so the kit shows this page itself (R339).
   * @type {{ hasList: () => boolean, loadLists: () => Promise<Record<string, any[]>> } | null}
   */
  export let listSource = null
  const hasList = () => (listSource ? listSource.hasList() : Helper.hasList())

  let lists = {}
  let loadingLists = true
  let listsError = null
  let activeStatus = 'CURRENT'
  let activeInitialized = false
  let searchText = ''
  /** @type {SortKey} */
  let sortKey = 'title'
  let sortAsc = true
  /** @type {number | null} */
  let selectedMediaId = null
  let narrow = false

  function updateNarrow () {
    narrow = typeof window !== 'undefined' && window.innerWidth < 960
  }

  async function refreshLists (force = false) {
    if (!hasList()) {
      loadingLists = false
      return
    }
    loadingLists = true
    listsError = null
    try {
      if (listSource) lists = await listSource.loadLists()
      else {
        // Ensure scoreFormat is available before cards render (converts POINT_10 → user metric).
        await ensureAniListScoreFormat()
        lists = await loadLibraryLists({ force })
      }
    } catch (err) {
      listsError = err
      lists = {}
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
    return () => window.removeEventListener('resize', updateNarrow)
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

  function buildCards (mediaList) {
    // Grouped once for all the rows: looking each show up on its own read the whole file list and download history per row.
    const files = filesByMedia()
    const torrents = torrentInfoForAllMedia()
    return (mediaList || []).map(media => {
      const info = torrents.get(media.id)
      return buildLibraryCard({ media, diskFiles: files.get(media.id) || [], torrentEpisodes: info?.episodes || [], torrentHashes: info?.hashes || [] })
    })
  }

  $: activeMedia = mediaForLibraryTab(activeStatus, lists)
  // Which torrents the client has, not their progress: the torrent lists are rewritten every second with fresh speeds, and
  // rebuilding every row on each one froze the page for 1.7 s (owner 2026-11-09: "Switching views in library takes a long time").
  $: torrentSet = [$loadedTorrent?.infoHash || '', ...[$stagingTorrents, $seedingTorrents, $completedTorrents].map((list) => (list || []).map((t) => t?.infoHash).join(','))].join('|')
  // Re-derive cards whenever the disk map or the set of torrents changes, not just when the active tab/lists change.
  $: cards = buildCards(activeMedia, $libraryDiskMap, torrentSet)

  // Long tabs are drawn in batches, the first rows at once: drawing all 568 rows of Completed took 7 s before anything showed.
  const FIRST_ROWS = 24
  const MORE_ROWS = 40
  let renderLimit = FIRST_ROWS
  let growFrame = 0
  $: resetRenderLimit(activeStatus, searchText)
  function resetRenderLimit () {
    renderLimit = FIRST_ROWS
    cancelAnimationFrame(growFrame)
    growFrame = requestAnimationFrame(grow)
  }
  function grow () {
    if (renderLimit >= filteredCards.length) return
    renderLimit += MORE_ROWS
    growFrame = requestAnimationFrame(grow)
  }
  onDestroy(() => cancelAnimationFrame(growFrame))

  function cardMatches (card, search) {
    if (!search?.length) return true
    const title = card?.media?.title
    return matchPhrase(search, [title?.userPreferred, title?.english, title?.romaji, title?.native].filter(Boolean), 0.4, false, true)
  }

  function compareCards (a, b, key, asc) {
    let cmp = 0
    if (key === 'title') {
      cmp = mediaSortTitle(a.media).localeCompare(mediaSortTitle(b.media))
    } else if (key === 'progress') {
      const ap = (a.total || 0) > 0 ? a.watched / a.total : a.watched
      const bp = (b.total || 0) > 0 ? b.watched / b.total : b.watched
      cmp = ap - bp || a.watched - b.watched
    } else if (key === 'episodes') {
      cmp = (a.total || 0) - (b.total || 0) || a.watched - b.watched
    } else if (key === 'size') {
      cmp = showBytes(a) - showBytes(b)
    } else if (key === 'score') {
      cmp = (Number(a.media?.mediaListEntry?.score) || 0) - (Number(b.media?.mediaListEntry?.score) || 0)
    }
    if (cmp === 0) cmp = mediaSortTitle(a.media).localeCompare(mediaSortTitle(b.media))
    return asc ? cmp : -cmp
  }

  function setSort (key) {
    if (sortKey === key) sortAsc = !sortAsc
    else {
      sortKey = key
      sortAsc = key === 'title'
    }
  }

  // ---- Space tools (owner 2026-11-10; .local/app-audit-2026-11-10/space-tools-spec.md, approved with the coordinator's changes) ----
  // Every show on every tab, for the totals and "Select watched and finished".
  $: allMedia = [...new Map(STATUSES.flatMap((st) => mediaForLibraryTab(st, lists)).map((m) => [m.id, m])).values()]
  $: allCards = buildCards(allMedia, $libraryDiskMap, torrentSet)
  // Which shows have a card at all ("Wrong show…" tells the viewer when the show they pick has none).
  $: listedIds = new Set(allMedia.map((m) => Number(m.id)))
  const isListed = (mediaId) => listedIds.has(Number(mediaId))
  /** @type {Array<{ drive: string, free: number, total: number, library: number }>} */
  let drives = []
  async function refreshDrives () {
    try { drives = driveUsage(await COMMON.diskSpace(), allCards) } catch { drives = [] }
  }
  $: if (allCards) refreshDrives()
  $: usedBytes = libraryBytes(allCards)
  $: libraryHashes = allCards.flatMap((c) => c.torrentHashes || [])
  $: otherBytes = otherDownloadBytes([$loadedTorrent, ...($stagingTorrents || []), ...($seedingTorrents || []), ...($completedTorrents || [])].filter(Boolean), libraryHashes)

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
  // The Select bar and the storage line replace each other, taking the pressed button with them: keyboard and remote focus goes
  // to the first button of the bar that appears instead of being lost.
  let storageLine
  async function focusBar () {
    await tick()
    storageLine?.querySelector('button:not([disabled])')?.focus()
  }
  function startSelect () {
    selectMode = true
    focusBar()
  }
  function endSelect () {
    selectMode = false
    checked = new Set()
    lastChecked = null
    focusBar()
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
      for (const { card, plan } of deleteAsk.plans) {
        const { deleted, failed, marked } = await carryOutRemoval(card, plan, { quiet: true })
        markedCount += marked || 0
        freed += deleted.reduce((sum, p) => sum + (Number(card.files.find((f) => f.path === p)?.size) || 0), 0)
        failedCount += failed.length
      }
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

  $: filteredCards = cards
    .filter(card => cardMatches(card, searchText))
    .slice()
    .sort((a, b) => {
      // Shows with episodes on disk first in each tab (always, since the settings cut of 2026-11-10).
      const aDisk = (a.onDisk || 0) > 0 ? 0 : 1
      const bDisk = (b.onDisk || 0) > 0 ? 0 : 1
      if (aDisk !== bDisk) return aDisk - bDisk
      return compareCards(a, b, sortKey, sortAsc)
    })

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
  $: showDrawer = narrow && !!selectedCard

  function selectCard (card) {
    selectedMediaId = card?.media?.id ?? null
  }

  function closeDetails () {
    selectedMediaId = null
  }

  // A MyAnimeList show with no single AniList entry (`media.unlinked`, lists.js unlinkedMalMedia) is shown with a note and has
  // no release or file actions: its id is not an AniList id.
  function handlePlay (card) {
    if (!card?.media || card.media.unlinked) return
    const episode = nextPlayEpisode(card)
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
    // Returns how many episodes were marked, so the message can say so (deletedWords.js).
    for (const raw of episodes || []) {
      const episode = Number(raw)
      if (!Number.isFinite(episode) || seen.has(episode)) continue
      seen.add(episode)
      await declineGrab({ anilistId: mediaId, episode, reason: 'deleted' })
    }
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
    for (const hash of plan.removeHashes) await untrack(hash, { destroyStore: true })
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
    const sharedNote = shared ? '\n\nEpisodes that were downloaded together with another show stay.' : ''
    if (typeof window !== 'undefined' && !window.confirm(`Delete all downloaded files for "${title}"?${sharedNote}\n\nThis does not remove the anime from your list.`)) return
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

    let msg = `Delete downloaded file${plan.paths.length > 1 ? 's' : ''} for episode ${episode}?`
    if (plan.alsoEpisodes.length) {
      const others = episodeWords(plan.alsoEpisodes)
      msg = `Episode ${episode} was downloaded together with ${others}. Deleting it deletes ${plan.alsoEpisodes.length === 1 ? 'that episode' : 'those episodes'} too.\n\nContinue?`
    }
    if (typeof window !== 'undefined' && !window.confirm(msg)) return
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
    } catch (err) {
      console.error('progress update failed', err)
      toast.error('Your progress was not saved', {
        raw: err,
        description: 'Try again in a moment.',
        duration: 5000
      })
    }
  }
</script>

<div class='root library-page bg-dark d-flex flex-column h-full w-full overflow-hidden'>
  <!-- One toolbar row, as on the seasonal page's header: title, status tabs, filter. -->
  <div class='toolbar w-full status-transition px-20 pb-10 flex-shrink-0 d-flex align-items-center' class:pt-28px={!$status.match(/offline/i)} class:pt-15={$status.match(/offline/i)}>
    <h2 class='m-0 font-weight-semi-bold font-size-24 flex-shrink-0'>Library</h2>
    <div class='tabs-slot flex-1 mw-0'>
      {#if hasList() && !loadingLists && !listsError}
        <StatusTabs {buckets} active={activeStatus} onSelect={selectStatus} />
      {/if}
    </div>
    <div class='input-group filter-input h-40 flex-shrink-0'>
      <Search size='2.6rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' />
      <input
        type='search'
        class='form-control bg-dark-very-light pl-40 rounded-3 h-40 text-truncate'
        autocomplete='off'
        spellcheck='false'
        data-option='search'
        placeholder='Filter by title'
        bind:value={searchText} />
    </div>
  </div>

  <div class='content flex-1 overflow-hidden px-20 pb-20 d-flex flex-column min-h-0'>
    {#if usesTemporaryFolder($appSettings)}
      <!-- No download folder chosen (owner 2026-11-10): say where downloads go, that it is temporary, and offer the choice; signed
         in or not (a signed-out viewer downloads too). -->
      <div class='temp-folder d-flex align-items-center flex-wrap text-muted font-size-13 mb-10'>
        <span>Downloads go to a temporary folder{#if $temporaryFolder}&nbsp;(<span class='text-white'>{$temporaryFolder}</span>){/if}. Files there are not kept safely: your system or a clean-up tool can delete them.</span>
        <button type='button' class='btn btn-sm bg-dark-light shadow-none border-0' on:click={pickDownloadFolder}>Choose a folder</button>
      </div>
    {/if}
    {#if !hasList()}
      <div class='text-muted py-40 text-center'>Sign in to see your library.</div>
    {:else if loadingLists}
      <div class='text-muted py-40 text-center'>Loading your library&hellip;</div>
    {:else if listsError}
      <div class='text-muted py-40 text-center'>
        <div class='mb-15'>Could not load your lists. Check your connection and try again.</div>
        <button type='button' class='btn btn-sm bg-dark-light shadow-none border-0' on:click={() => refreshLists(true)}>Try again</button>
      </div>
    {:else}
      <!-- Space on disk: what the Library's shows take (each file once), each drive's free space, and downloads no show claims
           (opens the download bar, biggest first). In select mode the line is the selection's bar. -->
      <div class='storage-line d-flex align-items-center flex-wrap text-muted font-size-13 mb-10' bind:this={storageLine}>
        {#if selectMode}
          <span class='text-white'>{checked.size} {checked.size === 1 ? 'show' : 'shows'} · {formatBytes(checkedBytes)}</span>
          <span class='storage-hint'>Hold Shift and click to select everything in between.</span>
          <button type='button' class='btn btn-sm bg-dark-light shadow-none border-0' on:click={selectWatchedFinished}>Select watched and finished</button>
          <button type='button' class='btn btn-sm bg-dark-light shadow-none border-0' disabled={!checked.size} on:click={askDelete}>Delete files…</button>
          <button type='button' class='btn btn-sm btn-link text-muted' on:click={endSelect}>Cancel</button>
        {:else}
          <span>Library: {formatBytes(usedBytes)}</span>
          {#each drives as drive (drive.drive)}
            <span class='drive' title={`Library ${formatBytes(drive.library)} · other files ${formatBytes(Math.max(0, drive.total - drive.free - drive.library))} · free ${formatBytes(drive.free)}`}>
              <span class='drive-bar' aria-hidden='true'>
                <span class='drive-lib' style='width: {Math.min(100, (drive.library / drive.total) * 100)}%'></span><span class='drive-other' style='width: {Math.max(0, Math.min(100, ((drive.total - drive.free - drive.library) / drive.total) * 100))}%'></span>
              </span>
              Free on {drive.drive.replace(/\\$/, '')} {formatBytes(drive.free)} of {formatBytes(drive.total)}
            </span>
          {/each}
          {#if otherBytes > 0}
            <button type='button' class='btn btn-link btn-sm text-muted p-0 other-link' on:click={() => { drawerRequest.value = { sort: 'size' } }}>Other downloads: {formatBytes(otherBytes)}</button>
          {/if}
          <!-- The files the viewer placed under a show themselves ("Wrong show…"), with the way back for each. -->
          <PlacedFiles />
          <button type='button' class='btn btn-sm bg-dark-light shadow-none border-0 ml-auto' disabled={!usedBytes} on:click={startSelect}>Select</button>
        {/if}
      </div>
      <div class='library-split flex-1 min-h-0 d-flex'>
        <!-- The torrent modal's Raw list table: one framed block, a sticky shaded header, dense rows. -->
        <div class='list-pane flex-1 min-h-0 d-flex flex-column overflow-hidden'>
          {#if !filteredCards.length}
            <div class='text-muted py-40 text-center'>{searchText?.length ? 'No shows match your search.' : 'Nothing here yet.'}</div>
          {:else}
            <div class='list-scroll overflow-y-auto flex-1 min-h-0'>
              <div class='library-list w-full'>
                <div class='library-head' role='row'>
                  {#each SORT_COLUMNS as column (column.key)}
                    <div class='head-cell col-{column.key}' class:sorted={sortKey === column.key}>
                      <button type='button' class='sort-btn sort-{column.align}' on:click={() => setSort(column.key)}>
                        <span>{column.label}</span>
                        {#if sortKey === column.key}
                          {#if sortAsc}<ChevronUp size='1.4rem' />{:else}<ChevronDown size='1.4rem' />{/if}
                        {/if}
                      </button>
                    </div>
                  {/each}
                </div>
                {#each filteredCards.slice(0, renderLimit) as card (card.media.id)}
                  <LibraryShowCard
                    {card}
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

  {#if showDrawer}
    <div class='details-drawer-layer'>
      <button type='button' class='drawer-scrim' aria-label='Close details' on:click={closeDetails}></button>
      <div class='details-drawer'>
        <LibraryDetailsPanel
          card={selectedCard}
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
  .details-drawer-layer {
    position: fixed;
    inset: 0;
    z-index: 40;
    display: flex;
    justify-content: flex-end;
  }
  .drawer-scrim {
    position: absolute;
    inset: 0;
    border: 0;
    background: rgba(0, 0, 0, 0.45);
    padding: 0;
  }
  .details-drawer {
    position: relative;
    z-index: 1;
    width: min(42rem, 92vw);
    height: 100%;
    box-shadow: -1.2rem 0 3.2rem rgba(0, 0, 0, 0.45);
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
  .sort-center {
    justify-content: center;
  }
  .sort-end {
    justify-content: flex-end;
  }
  @media (max-width: 1100px) {
    .library-page {
      --library-cols: minmax(0, 1.2fr) minmax(10rem, 1fr) 8rem 7rem 6rem;
    }
    .details-pane {
      width: min(44%, 40rem);
      min-width: 26rem;
    }
  }
  /* A narrow window (open work 9.26: at 320 pixels the "Completed" tab, the titles and the Episodes column were cut off). No word
     changes and nothing wraps inside a text: the tabs take their own row under the title and the search and fold onto a second row
     of tabs when they do not fit; the list keeps the width its columns need and scrolls sideways. */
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
    .library-list {
      display: grid;
      grid-template-columns: max-content minmax(10rem, 1fr) 8rem 7rem 6rem;
      width: max-content;
      min-width: 100%;
    }
    .library-head,
    .library-list :global(.library-row) {
      grid-template-columns: subgrid;
      grid-column: 1 / -1;
    }
    .library-list :global(.library-row) {
      content-visibility: visible;
    }
  }
  .storage-line {
    gap: 0.6rem 1.6rem;
    min-height: 3rem;
  }
  .temp-folder {
    gap: 0.6rem 1.2rem;
  }
  .drive {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
  }
  /* One flat bar per drive: the Library's part brighter, other files dim, free empty. */
  .drive-bar {
    display: inline-flex;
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
    text-decoration: underline dotted;
  }
</style>
