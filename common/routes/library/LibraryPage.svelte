<script context='module'>
  import { onMount } from 'svelte'
  import { toast } from 'svelte-sonner'
  import { Search, RefreshCw, TriangleAlert } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { matchPhrase } from '@/modules/util.js'
  import { status } from '@/modules/networking.js'
  import { isAuthorized } from '@/modules/settings.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { TORRENT, COMMON } from '@/modules/bridge.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { playAnime } from '@/modals/torrent/TorrentModal.svelte'
  import { loadingSession, loadedTorrent, stagingTorrents, seedingTorrents, completedTorrents, untrack } from '@/modules/torrent.js'
  import {
    loadLibraryLists,
    STATUSES,
    buildLibraryCard,
    mediaSortTitle,
    filesForMedia,
    torrentInfoForMedia,
    scanLibraryFolders,
    libraryDiskMap,
    getLibraryRoots,
    removeDiskPaths,
    verifyDiskMap,
    nextPlayEpisode,
    nextDownloadEpisode,
    diskPathsForCard,
    availableEpisodes,
    isHashSafeToUntrack
  } from '@/modules/library/index.js'
  import StatusTabs from '@/routes/library/components/StatusTabs.svelte'
  import DownloadDrawer from '@/routes/library/components/DownloadDrawer.svelte'
  import LibraryShowCard from '@/routes/library/components/LibraryShowCard.svelte'
</script>
<script>
  let lists = {}
  let loadingLists = true
  let listsError = null
  let activeStatus = 'CURRENT'
  let activeInitialized = false
  let searchText = ''
  let scanning = false
  let scanErrors = []

  async function refreshLists () {
    if (!isAuthorized()) {
      loadingLists = false
      return
    }
    loadingLists = true
    listsError = null
    try {
      lists = await loadLibraryLists()
    } catch (err) {
      listsError = err
      lists = {}
    } finally {
      loadingLists = false
    }
  }

  onMount(refreshLists)

  $: buckets = Object.fromEntries(STATUSES.map(statusKey => [statusKey, lists?.[statusKey]?.length || 0]))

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
  }

  function buildCards (mediaList) {
    return (mediaList || []).map(media => {
      const diskFiles = filesForMedia(media.id)
      const { episodes, hashes } = torrentInfoForMedia(media.id)
      return buildLibraryCard({ media, diskFiles, torrentEpisodes: episodes, torrentHashes: hashes })
    })
  }

  $: activeMedia = lists?.[activeStatus] || []
  // Re-derive cards whenever the disk map or any torrent list changes, not just when the active tab/lists change.
  $: cards = buildCards(activeMedia, $libraryDiskMap, $loadedTorrent, $stagingTorrents, $seedingTorrents, $completedTorrents)

  function cardMatches (card, search) {
    if (!search?.length) return true
    const title = card?.media?.title
    return matchPhrase(search, [title?.userPreferred, title?.english, title?.romaji, title?.native].filter(Boolean), 0.4, false, true)
  }

  $: filteredCards = cards
    .filter(card => cardMatches(card, searchText))
    .sort((a, b) => mediaSortTitle(a.media).localeCompare(mediaSortTitle(b.media)))

  async function rescan () {
    if (scanning) return
    scanning = true
    scanErrors = []
    $loadingSession = true
    try {
      const [scanResult] = await Promise.all([scanLibraryFolders(), TORRENT.rescan()])
      const { matched = 0, unmatched = 0, errors = [] } = scanResult || {}
      scanErrors = errors
      if (unmatched) {
        toast.warning('Library Scan Complete', {
          description: `${matched} file${matched === 1 ? '' : 's'} matched, ${unmatched} file${unmatched === 1 ? '' : 's'} could not be identified.`,
          duration: 6000
        })
      } else if (matched) {
        toast.success('Library Scan Complete', {
          description: `${matched} file${matched === 1 ? '' : 's'} matched.`,
          duration: 5000
        })
      }
      // Catches anything `scanLibraryFolders`' own same-walk pruning couldn't: files removed
      // between this scan and now, or leftover entries under roots the user has since
      // unconfigured. Skipped on Android/Capacitor, where `COMMON.pathExists` is a permanent
      // no-op stub that always reports "missing" — trusting it there would wipe the entire map.
      if (!SUPPORTS.isAndroid) await verifyDiskMap((p) => COMMON.pathExists(p))
      await refreshLists()
    } catch (err) {
      scanErrors = [{ root: '', message: err?.message || String(err) }]
      toast.error('Library Scan Failed', { description: err?.message || String(err), duration: 6000 })
    } finally {
      $loadingSession = false
      scanning = false
    }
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

  async function handleRemove (card) {
    if (!card?.media) return
    const paths = diskPathsForCard(card)
    if (!paths.length) {
      toast.warning('Nothing to Remove', {
        description: `No files on disk were found for ${anilistClient.title(card.media)}.`,
        duration: 6000
      })
      return
    }
    const roots = getLibraryRoots()
    const { deleted, failed } = await COMMON.deleteFiles(paths, roots)
    if (deleted?.length) removeDiskPaths(deleted)

    // Only untrack a completed hash once we're sure nothing library-relevant remains on it for
    // anyone else: skip when this delete failed for any of this show's own files, or when the
    // resolved-hash entry (batch releases can map multiple mediaIds per hash) still references
    // another show.
    const completedHashes = new Set($completedTorrents.map(torrent => torrent.infoHash))
    const deleteFailed = (failed?.length || 0) > 0
    for (const hash of card.torrentHashes || []) {
      if (completedHashes.has(hash) && isHashSafeToUntrack(hash, card.media.id, { deleteFailed })) {
        await untrack(hash)
      }
    }

    if (failed?.length) {
      const allowlistFailure = failed.some(f => /registered library root/i.test(f.message || ''))
      toast.error('Failed to Remove Some Files', {
        description: allowlistFailure
          ? `${failed.length} file${failed.length === 1 ? '' : 's'} couldn't be deleted because ${failed.length === 1 ? "it isn't" : "they aren't"} under a folder picked via the folder picker this session. Re-pick your library folder in Settings and try again.`
          : failed.map(f => f.message).join('; '),
        duration: 9000
      })
    } else if (deleted?.length) {
      toast.success('Removed From Disk', {
        description: `${deleted.length} file${deleted.length === 1 ? '' : 's'} deleted for ${anilistClient.title(card.media)}.`,
        duration: 5000
      })
    }
  }
</script>

<div class='root bg-dark d-flex flex-column h-full w-full overflow-hidden'>
  <div class='header w-full status-transition position-relative pl-20 pr-20 pb-10 flex-shrink-0' class:pt-28px={!$status.match(/offline/i)} class:pt-15={$status.match(/offline/i)}>
    <h4 class='font-weight-bold m-0 mb-10'>Library</h4>
    <div class='d-flex align-items-center'>
      <div class='input-group wm-600'>
        <Search size='2.6rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' />
        <input
          type='search'
          class='form-control bg-dark-very-light pl-40 rounded-1 h-40 text-truncate'
          autocomplete='off'
          spellcheck='false'
          data-option='search'
          placeholder='Filter your library by title'
          bind:value={searchText} />
      </div>
      <button type='button' use:click={rescan} disabled={scanning} title={scanning ? 'Scanning Library...' : 'Rescan Library Folders'} class='btn btn-primary d-flex align-items-center justify-content-center ml-20 font-scale-16 h-40 flex-shrink-0' class:cursor-wait={scanning}><RefreshCw class='mr-10' size='1.8rem' strokeWidth='2.5'/><span>Rescan</span></button>
    </div>
  </div>

  {#if scanErrors?.length}
    <div class='alert bg-warning border-warning-dim text-warning-very-dim p-10 pl-15 mb-10 mx-20 d-flex flex-shrink-0'>
      <TriangleAlert class='flex-shrink-0' size='1.8rem' />
      <span class='ml-10'>{scanErrors.length} folder{scanErrors.length === 1 ? '' : 's'} could not be scanned: {scanErrors.map(err => err.message).join('; ')}</span>
    </div>
  {/if}

  <StatusTabs {buckets} active={activeStatus} onSelect={selectStatus} />

  <div class='content flex-1 overflow-y-auto overflow-x-hidden px-20 pt-15'>
    {#if !isAuthorized()}
      <div class='p-20 text-center text-muted font-scale-16'>Sign in to see your library.</div>
    {:else if loadingLists}
      <div class='p-20 text-center text-muted font-scale-16'>Loading your library&hellip;</div>
    {:else if listsError}
      <div class='p-20 text-center text-muted font-scale-16'>Could not load your lists: {listsError?.message || listsError}</div>
    {:else if !filteredCards.length}
      <div class='p-20 text-center text-muted font-scale-16'>{searchText?.length ? 'No shows match your search.' : 'Nothing here yet.'}</div>
    {:else}
      <div class='cards d-flex flex-column gap-10 pb-20'>
        {#each filteredCards as card (card.media.id)}
          <LibraryShowCard {card} onPlay={handlePlay} onDownload={handleDownload} onRemove={handleRemove} />
        {/each}
      </div>
    {/if}
  </div>

  <DownloadDrawer />
</div>

<style>
  .header::after {
    content: '';
    position: absolute;
    bottom: -1.2rem;
    left: 0;
    right: 0;
    height: 1.2rem;
    background: linear-gradient(to bottom, var(--dark-color), transparent);
    pointer-events: none;
    z-index: 1;
  }
</style>
