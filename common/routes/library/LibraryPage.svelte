<script context='module'>
  import { onMount } from 'svelte'
  import { toast } from 'svelte-sonner'
  import { Search, ChevronUp, ChevronDown } from 'lucide-svelte'
  import { matchPhrase } from '@/modules/util.js'
  import { status } from '@/modules/networking.js'
  import { settings, isAuthorized, ensureAniListScoreFormat } from '@/modules/settings.js'
  import { COMMON } from '@/modules/bridge.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import Helper from '@/modules/providers/helper.js'
  import { playAnime } from '@/modals/torrent/TorrentModal.svelte'
  import { loadedTorrent, stagingTorrents, seedingTorrents, completedTorrents, untrack } from '@/modules/torrent.js'
  import { declineGrab } from '@/modules/seasonal/grab/client.js'
  import {
    loadLibraryLists,
    STATUSES,
    mediaForLibraryTab,
    libraryTabCounts,
    buildLibraryCard,
    mediaSortTitle,
    filesForMedia,
    torrentInfoForMedia,
    libraryDiskMap,
    getLibraryRoots,
    removeDiskPaths,
    nextPlayEpisode,
    nextDownloadEpisode,
    diskPathsForCard,
    diskPathsForEpisode,
    availableEpisodes,
    isHashSafeToUntrack,
    torrentHashesForEpisode,
    torrentHashEpisodeScope,
    scanLibraryOnOpen
  } from '@/modules/library/index.js'
  import StatusTabs from '@/routes/library/components/StatusTabs.svelte'
  import LibraryShowCard from '@/routes/library/components/LibraryShowCard.svelte'
  import LibraryDetailsPanel from '@/routes/library/components/LibraryDetailsPanel.svelte'

  /** @typedef {'title' | 'progress' | 'episodes' | 'score'} SortKey */
</script>
<script>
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

  async function refreshLists () {
    if (!isAuthorized()) {
      loadingLists = false
      return
    }
    loadingLists = true
    listsError = null
    try {
      // Ensure scoreFormat is available before cards render (converts POINT_10 → user metric).
      await ensureAniListScoreFormat()
      lists = await loadLibraryLists()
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
    return (mediaList || []).map(media => {
      const diskFiles = filesForMedia(media.id)
      const { episodes, hashes } = torrentInfoForMedia(media.id)
      return buildLibraryCard({ media, diskFiles, torrentEpisodes: episodes, torrentHashes: hashes })
    })
  }

  $: activeMedia = mediaForLibraryTab(activeStatus, lists)
  // Re-derive cards whenever the disk map or any torrent list changes, not just when the active tab/lists change.
  $: cards = buildCards(activeMedia, $libraryDiskMap, $loadedTorrent, $stagingTorrents, $seedingTorrents, $completedTorrents)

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

  $: hoistOnDisk = $settings.libraryHoistOnDisk !== false

  $: filteredCards = cards
    .filter(card => cardMatches(card, searchText))
    .slice()
    .sort((a, b) => {
      if (hoistOnDisk) {
        const aDisk = (a.onDisk || 0) > 0 ? 0 : 1
        const bDisk = (b.onDisk || 0) > 0 ? 0 : 1
        if (aDisk !== bDisk) return aDisk - bDisk
      }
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

  function handlePlay (card) {
    if (!card?.media) return
    const episode = nextPlayEpisode(card)
    // Resume (force=false) when the episode is already available — either a real on-disk file
    // or a torrent Shiru already knows about (staging/seeding/completed; see
    // `card.torrentEpisodes`). playAnime's own findInCurrent check will resolve the on-disk file
    // directly or fall back to a known/loaded torrent hash via getHash, same as force=true would
    // for a torrent-only episode. Force straight to search only for a genuinely missing
    // "next needed" episode.
    playAnime(card.media, episode, !availableEpisodes(card).has(episode))
  }

  function handleDownload (card) {
    if (!card?.media) return
    const episode = nextDownloadEpisode(card)
    if (!episode) {
      toast.info('Nothing to Download', {
        description: `${anilistClient.title(card.media)} has no missing aired episodes.`,
        duration: 5000
      })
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
    for (const raw of episodes || []) {
      const episode = Number(raw)
      if (!Number.isFinite(episode) || seen.has(episode)) continue
      seen.add(episode)
      await declineGrab({ anilistId: mediaId, episode, reason: 'deleted' })
    }
  }

  async function untrackHashes (hashes, { destroyStore = true } = {}) {
    for (const hash of hashes || []) {
      if (!hash) continue
      await untrack(hash, { destroyStore })
    }
  }

  async function deleteDiskPaths (card, paths, { label, alsoUntrack = [], untrackRemainingWhenEmpty = false } = {}) {
    if (!card?.media) return { deleted: [], failed: [] }
    let deleted = []
    let failed = []
    if (paths?.length) {
      const roots = getLibraryRoots()
      ;({ deleted, failed } = await COMMON.deleteFiles(paths, roots))
      if (deleted?.length) removeDiskPaths(deleted)
    }

    const deletedSet = new Set(deleted || [])
    const remainingDisk = (card.files || []).filter(f => f.path && !deletedSet.has(f.path))
    const hashesToDrop = new Set(alsoUntrack || [])
    // Full clear only: once no scanned files remain, drop completed hashes for this show.
    if (untrackRemainingWhenEmpty && !remainingDisk.length) {
      const completedHashes = new Set($completedTorrents.map(torrent => torrent.infoHash))
      const deleteFailed = (failed?.length || 0) > 0
      for (const hash of card.torrentHashes || []) {
        if (completedHashes.has(hash) && isHashSafeToUntrack(hash, card.media.id, { deleteFailed })) {
          hashesToDrop.add(hash)
        }
      }
    }
    if (hashesToDrop.size) await untrackHashes([...hashesToDrop], { destroyStore: true })

    if (failed?.length) {
      const allowlistFailure = failed.some(f => /registered library root/i.test(f.message || ''))
      toast.error('Failed to Delete Some Files', {
        description: allowlistFailure
          ? `${failed.length} file${failed.length === 1 ? '' : 's'} couldn't be deleted because ${failed.length === 1 ? "it isn't" : "they aren't"} under a folder picked via the folder picker this session. Re-pick your library folder in Settings and try again.`
          : failed.map(f => f.message).join('; '),
        duration: 9000
      })
    } else if (deleted?.length || hashesToDrop.size) {
      toast.success('Deleted', {
        description: label
          || [
            deleted?.length ? `${deleted.length} file${deleted.length === 1 ? '' : 's'}` : null,
            hashesToDrop.size ? `${hashesToDrop.size} download${hashesToDrop.size === 1 ? '' : 's'}` : null
          ].filter(Boolean).join(' · ') + ` removed for ${anilistClient.title(card.media)}.`,
        duration: 5000
      })
    }
    return { deleted, failed, untracked: [...hashesToDrop] }
  }

  async function handleRemove (card) {
    if (!card?.media) return
    const paths = diskPathsForCard(card)
    const torrentEps = card.torrentEpisodes || []
    if (!paths.length && !torrentEps.length && !(card.torrentHashes || []).length) {
      toast.warning('Nothing to Delete', {
        description: `No downloaded episodes were found for ${anilistClient.title(card.media)}.`,
        duration: 6000
      })
      return
    }
    if (typeof window !== 'undefined' && !window.confirm(`Delete all downloaded files for "${anilistClient.title(card.media)}"?\n\nThis does not remove the anime from your list.`)) return
    const removedEpisodes = [
      ...(card.files || []).map(f => f.episode),
      ...torrentEps
    ]
    await deleteDiskPaths(card, paths, {
      alsoUntrack: card.torrentHashes || [],
      untrackRemainingWhenEmpty: true
    })
    await declineDeletedEpisodes(card.media.id, removedEpisodes)
  }

  async function handleRemoveEpisode (card, episode) {
    if (!card?.media) return
    const paths = diskPathsForEpisode(card, episode)
    const hashes = torrentHashesForEpisode(card.media.id, episode)
    if (!paths.length && !hashes.length) {
      toast.warning('Nothing to Delete', {
        description: `No download found for episode ${episode}.`,
        duration: 5000
      })
      return
    }

    const batchHashes = hashes.filter(hash => {
      const scope = torrentHashEpisodeScope(hash, card.media.id, episode)
      return !scope.exclusive
    })
    let msg = `Delete download for episode ${episode}?`
    if (batchHashes.length) {
      msg = `Episode ${episode} is part of a batch/multi-episode download. Removing it will delete the whole torrent (other episodes in that download too).\n\nContinue?`
    } else if (paths.length && !hashes.length) {
      msg = `Delete downloaded file${paths.length === 1 ? '' : 's'} for episode ${episode}?`
    }

    if (typeof window !== 'undefined' && !window.confirm(msg)) return
    await deleteDiskPaths(card, paths, {
      alsoUntrack: hashes,
      label: `Episode ${episode} removed.`
    })
    await declineDeletedEpisodes(card.media.id, [episode])
  }

  async function handleEpisodeChange (card, nextEpisode) {
    const media = card?.media
    if (!media?.mediaListEntry || !Number.isFinite(nextEpisode)) return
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
        toast.error('Failed to Update Progress', {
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
      toast.error('Failed to Update Progress', {
        description: err?.message || String(err),
        duration: 5000
      })
    }
  }
</script>

<div class='root bg-dark d-flex flex-column h-full w-full overflow-hidden'>
  <div class='header w-full status-transition position-relative pl-20 pr-20 flex-shrink-0 d-flex align-items-center justify-content-between' class:pt-28px={!$status.match(/offline/i)} class:pt-15={$status.match(/offline/i)}>
    <h4 class='font-weight-bold m-0 flex-shrink-0'>Library</h4>
    <div class='input-group filter-input flex-shrink-0'>
      <Search size='2.2rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' />
      <input
        type='search'
        class='form-control bg-dark-very-light pl-40 rounded-1 filter-field text-truncate'
        autocomplete='off'
        spellcheck='false'
        data-option='search'
        placeholder='Filter your library by title'
        bind:value={searchText} />
    </div>
  </div>

  <div class='content flex-1 overflow-hidden px-20 d-flex flex-column min-h-0'>
    <div class='library-shell mx-auto w-full flex-1 min-h-0 d-flex flex-column'>
      {#if !isAuthorized()}
        <div class='p-20 text-center text-muted font-scale-16'>Sign in to see your library.</div>
      {:else if loadingLists}
        <div class='p-20 text-center text-muted font-scale-16'>Loading your library&hellip;</div>
      {:else if listsError}
        <div class='p-20 text-center text-muted font-scale-16'>Could not load your lists: {listsError?.message || listsError}</div>
      {:else}
        <div class='library-split flex-1 min-h-0 d-flex'>
          <div class='list-pane flex-1 min-h-0 d-flex flex-column overflow-hidden'>
            <div class='list-tabs flex-shrink-0'>
              <StatusTabs {buckets} active={activeStatus} onSelect={selectStatus} />
            </div>
            {#if !filteredCards.length}
              <div class='p-20 text-center text-muted font-scale-16'>{searchText?.length ? 'No shows match your search.' : 'Nothing here yet.'}</div>
            {:else}
              <div class='list-scroll overflow-y-auto overflow-x-hidden flex-1 min-h-0'>
                <div class='library-list w-full'>
                  <div class='library-head' role='row'>
                    <div class='head-cell col-title' class:sorted={sortKey === 'title'}>
                      <button type='button' class='sort-btn' on:click={() => setSort('title')}>
                        <span>Title</span>
                        {#if sortKey === 'title'}
                          {#if sortAsc}<ChevronUp size='1.4rem' />{:else}<ChevronDown size='1.4rem' />{/if}
                        {/if}
                      </button>
                    </div>
                    <div class='head-cell col-progress' class:sorted={sortKey === 'progress'}>
                      <button type='button' class='sort-btn' on:click={() => setSort('progress')}>
                        <span>Progress</span>
                        {#if sortKey === 'progress'}
                          {#if sortAsc}<ChevronUp size='1.4rem' />{:else}<ChevronDown size='1.4rem' />{/if}
                        {/if}
                      </button>
                    </div>
                    <div class='head-cell col-episodes' class:sorted={sortKey === 'episodes'}>
                      <button type='button' class='sort-btn sort-btn-center' on:click={() => setSort('episodes')}>
                        <span>Episodes</span>
                        {#if sortKey === 'episodes'}
                          {#if sortAsc}<ChevronUp size='1.4rem' />{:else}<ChevronDown size='1.4rem' />{/if}
                        {/if}
                      </button>
                    </div>
                    <div class='head-cell col-score' class:sorted={sortKey === 'score'}>
                      <button type='button' class='sort-btn sort-btn-end' on:click={() => setSort('score')}>
                        <span>Score</span>
                        {#if sortKey === 'score'}
                          {#if sortAsc}<ChevronUp size='1.4rem' />{:else}<ChevronDown size='1.4rem' />{/if}
                        {/if}
                      </button>
                    </div>
                  </div>
                  {#each filteredCards as card (card.media.id)}
                    <LibraryShowCard
                      {card}
                      selected={card.media.id === selectedMediaId}
                      onSelect={selectCard}
                      onPlay={handlePlay}
                      onDownload={handleDownload}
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
              />
            </div>
          {/if}
        </div>
      {/if}
    </div>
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
          onClose={closeDetails}
        />
      </div>
    </div>
  {/if}
</div>

<style>
  .header {
    padding-bottom: 0.6rem;
    gap: 1.2rem;
  }
  .header::after {
    content: '';
    position: absolute;
    bottom: -0.8rem;
    left: 0;
    right: 0;
    height: 0.8rem;
    background: linear-gradient(to bottom, var(--dark-color), transparent);
    pointer-events: none;
    z-index: 1;
  }
  .filter-input {
    width: min(36rem, 48vw);
    max-width: 100%;
  }
  .filter-field {
    height: 3.6rem;
  }
  .content {
    padding-top: 0.6rem;
  }
  .library-shell {
    max-width: 140rem;
  }
  .library-split {
    gap: 1.2rem;
    min-height: 0;
  }
  .list-pane {
    min-width: 0;
  }
  .list-tabs {
    margin-bottom: 0.2rem;
  }
  .details-pane {
    width: min(42%, 48rem);
    min-width: 28rem;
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
  .library-list {
    min-width: 0;
  }
  .library-head {
    display: grid;
    grid-template-columns: minmax(0, 32%) minmax(0, 46%) minmax(0, 10%) minmax(0, 12%);
    position: sticky;
    top: 0;
    z-index: 5;
    background: var(--dark-color);
    border-bottom: 0.1rem solid rgba(255, 255, 255, 0.12);
  }
  .head-cell {
    padding: 0.4rem 1rem;
    font-size: 1.25rem;
    font-weight: 700;
    color: rgba(255, 255, 255, 0.72);
    min-width: 0;
  }
  .head-cell.sorted {
    color: #fff;
  }
  .sort-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    background: none;
    border: 0;
    padding: 0.4rem 0;
    color: inherit;
    font: inherit;
    cursor: pointer;
    scale: 1 !important;
  }
  .sort-btn:hover {
    color: #fff;
    scale: 1 !important;
  }
  .sort-btn-center {
    width: 100%;
    justify-content: center;
  }
  .sort-btn-end {
    width: 100%;
    justify-content: flex-end;
  }
  @media (max-width: 1100px) {
    .details-pane {
      width: min(46%, 40rem);
      min-width: 24rem;
    }
  }
</style>
