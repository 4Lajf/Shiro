<script context='module'>
  import { click } from '@/modules/lib/click.js'
  import { matchPhrase } from '@/modules/util.js'
  import { settings } from '@/modules/settings.js'
  import { TORRENT } from '@/modules/bridge.js'
  import { loadingSession, loadedTorrent, completedTorrents, seedingTorrents, stagingTorrents } from '@/modules/torrent.js'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import TorrentCard from '@/routes/torrentManager/components/TorrentCard.svelte'
  import { Search, RefreshCw, TriangleAlert, ChevronUp, ChevronDown, Package, Percent, Activity, Scale, Gauge, CloudDownload, CloudUpload, Sprout, Magnet, Timer } from 'lucide-svelte'
</script>
<script>
  /** Auto-expand the drawer when new torrents start staging, unless the user pinned it closed. */
  export let autoExpand = true

  let containerEl
  let searchText = ''
  let open = false
  let pinnedClosed = false
  let stagingCountInitialized = false
  let prevStagingCount = 0

  function filterResults(results, searchText) {
    const dedupe = results.filter((torrent, index, arr) => arr.findIndex(_torrent => _torrent.infoHash === torrent.infoHash) === index)
    if (!searchText?.length) return dedupe
    return dedupe.filter(({ name }) => matchPhrase(searchText, name, 0.4, false, true)) || []
  }
  function rescan() {
    if (disableRescan) return
    $loadingSession = true
    TORRENT.rescan().then(() => $loadingSession = false)
  }
  function toggleOpen() {
    open = !open
    pinnedClosed = !open
  }

  // Auto-expand when the staging list grows, unless the user explicitly closed the drawer this session.
  $: {
    const count = $stagingTorrents?.length || 0
    if (!stagingCountInitialized) {
      stagingCountInitialized = true
    } else if (autoExpand && count > prevStagingCount && !pinnedClosed) {
      open = true
    }
    prevStagingCount = count
  }

  $: disableRescan = ($seedingTorrents?.length + $stagingTorrents?.length + 1) >= settings.value.seedingLimit && !settings.value.torrentPersist
  $: filteredLoaded = matchPhrase(searchText, $loadedTorrent?.name, 0.4, false, true)
  $: filteredStaging = filterResults($stagingTorrents, searchText) || []
  $: filteredSeeding = filterResults($seedingTorrents, searchText) || []
  $: filteredCompleted = filterResults($completedTorrents, searchText) || []
  $: foundResults = !(searchText?.length && !filteredLoaded && !filteredStaging.length && !filteredSeeding.length && !filteredCompleted.length)

  $: staging = $stagingTorrents?.length || 0
  $: seeding = $seedingTorrents?.length || 0
  $: downloading = staging + (($loadedTorrent?.infoHash && ($loadedTorrent?.progress ?? 0) < 1) ? 1 : 0)
</script>

<div class='download-drawer bg-dark-light border-top d-flex flex-column flex-shrink-0 w-full z-30' class:expanded={open}>
  <button type='button' class='drawer-bar d-flex align-items-center w-full text-start bg-transparent border-0 px-20 py-10 flex-shrink-0' use:click={toggleOpen}>
    <svelte:component this={open ? ChevronDown : ChevronUp} size='1.8rem' class='mr-10 flex-shrink-0 text-muted' />
    <span class='flex-1 font-weight-bold text-truncate'>
      {#if downloading || staging}
        {staging} downloading &middot; {seeding} seeding
      {:else if seeding}
        {seeding} seeding
      {:else}
        No active downloads
      {/if}
    </span>
  </button>
  {#if open}
    <div class='drawer-body flex-1 overflow-y-auto overflow-x-hidden px-20 pb-20' bind:this={containerEl}>
      <div class='d-flex align-items-center mb-15'>
        <div class='input-group wm-600'>
          <Search size='2.2rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' />
          <input
            type='search'
            class='form-control bg-dark-very-light pl-40 rounded-1 h-40 text-truncate'
            autocomplete='off'
            spellcheck='false'
            data-option='search'
            placeholder='Filter torrents by text, or manually specify one by pasting a magnet link or torrent file' disabled={$loadingSession} bind:value={searchText} />
        </div>
        <button type='button' use:click={rescan} disabled={disableRescan || $loadingSession} title={disableRescan ? 'Enable Persist Files or Increase Seeding Limit' : $loadingSession ? 'Rescanning Cache...' : 'Rescan Cache'} class='btn btn-primary d-flex align-items-center justify-content-center ml-20 font-scale-16 h-40 flex-shrink-0' class:cursor-wait={$loadingSession}><RefreshCw class='mr-10' size='1.8rem' strokeWidth='2.5'/><span>Rescan</span></button>
      </div>
      <div class='d-none' class:d-inline-block={disableRescan}>
        <div class='alert bg-warning border-warning-dim text-warning-very-dim p-10 pl-15 mb-15 d-flex'>
          <TriangleAlert class='flex-shrink-0' size='1.8rem' />
          <span class='ml-10'>You've reached your pre-download limit. To pre-download more torrents, stop seeding some, increase your seeding limit, or enable Persist Files in Client Settings.</span>
        </div>
      </div>
      <div class='d-flex flex-column w-full text-wrap text-break-word font-scale-16'>
        <div class='labels d-flex flex-row mb-10 font-scale-18 position-sticky top-0 bg-dark-light z-20'>
          <div class='font-weight-bold p-5 ml-20 mw-150 flex-1 w-auto'>Name</div>
          <div class='font-weight-bold p-5 w-150 d-none d-md-block'><span class='d-none d-lg-block'>Size</span><Package class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-150'><span class='d-none d-lg-block'>Progress</span><Percent class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-150'><span class='d-none d-lg-block'>Status</span><Activity class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-150 d-none d-md-block'><span class='d-none d-lg-block'>Ratio</span><Scale class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-150 d-none d-md-block'><span class='d-none d-lg-block'>Down Speed</span><CloudDownload class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-150 d-block d-md-none'><span class='d-none d-lg-block'>Speed</span><Gauge class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-150 d-none d-md-block'><span class='d-none d-lg-block'>Up Speed</span><CloudUpload class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-150'><span class='d-none d-lg-block'>Seeders</span><Sprout class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-150 d-none d-md-block'><span class='d-none d-lg-block'>Leechers</span><Magnet class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-115 d-none d-md-block'><span class='d-none d-lg-block'>ETA</span><Timer class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-40 mr-5 mr-md-20 flex-shrink-0'/>
        </div>
        <div class='flex-1'>
          {#if foundResults}
            {#if !searchText?.length || filteredLoaded}
              <TorrentCard bind:data={$loadedTorrent} current={true} {disableRescan} {containerEl} />
            {/if}
            {#each filteredStaging as torrent (torrent.infoHash)}
              <TorrentCard data={torrent} {disableRescan} {containerEl} />
            {/each}
            {#each filteredSeeding as torrent (torrent.infoHash)}
              <TorrentCard data={torrent} {disableRescan} {containerEl} />
            {/each}
            {#each filteredCompleted as torrent (torrent.infoHash)}
              <TorrentCard data={torrent} completed={true} {disableRescan} {containerEl} />
            {/each}
          {:else}
            <ErrorCard promise={{ errors: [ { message: 'found no results' }]}}/>
          {/if}
        </div>
      </div>
    </div>
  {/if}
</div>

<style>
  .drawer-bar {
    cursor: pointer;
  }
  .drawer-body {
    max-height: 60vh;
  }
</style>
