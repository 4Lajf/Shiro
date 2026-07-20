<script context='module'>
  import { slide } from 'svelte/transition'
  import { toast } from 'svelte-sonner'
  import { click } from '@/modules/lib/click.js'
  import { matchPhrase } from '@/modules/util.js'
  import { settings } from '@/modules/settings.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { TORRENT, COMMON } from '@/modules/bridge.js'
  import { loadingSession, loadedTorrent, completedTorrents, seedingTorrents, stagingTorrents } from '@/modules/torrent.js'
  import { scanLibraryFolders, verifyDiskMap } from '@/modules/library/index.js'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import TorrentCard from '@/routes/torrentManager/components/TorrentCard.svelte'
  import { Search, RefreshCw, TriangleAlert, ChevronUp, ChevronDown } from 'lucide-svelte'
</script>
<script>
  /** Auto-expand the drawer when new torrents start staging, unless the user pinned it closed. */
  export let autoExpand = true

  let containerEl
  let searchText = ''
  let open = false
  let pinnedClosed = false
  let showAdvanced = false
  let scanning = false
  let scanErrors = []
  let stagingCountInitialized = false
  let prevStagingCount = 0

  function filterResults (results, searchText) {
    const dedupe = results.filter((torrent, index, arr) => arr.findIndex(_torrent => _torrent.infoHash === torrent.infoHash) === index)
    if (!searchText?.length) return dedupe
    return dedupe.filter(({ name }) => matchPhrase(searchText, name, 0.4, false, true)) || []
  }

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
      // Skipped on Android/Capacitor: pathExists is a stub that always reports missing.
      if (!SUPPORTS.isAndroid) await verifyDiskMap((p) => COMMON.pathExists(p))
    } catch (err) {
      scanErrors = [{ root: '', message: err?.message || String(err) }]
      toast.error('Library Scan Failed', { description: err?.message || String(err), duration: 6000 })
    } finally {
      $loadingSession = false
      scanning = false
    }
  }

  function toggleOpen () {
    open = !open
    pinnedClosed = !open
  }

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
  $: hasLoaded = !!$loadedTorrent?.infoHash
  $: filteredLoaded = hasLoaded && matchPhrase(searchText, $loadedTorrent?.name, 0.4, false, true)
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
    <div class='drawer-body flex-1 overflow-y-auto overflow-x-hidden px-20 pb-20' bind:this={containerEl} transition:slide={{ duration: 280, axis: 'y' }}>
      <div class='toolbar d-flex align-items-center mb-15 flex-wrap'>
        <div class='input-group wm-600 flex-1'>
          <Search size='2.2rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' />
          <input
            type='search'
            class='form-control bg-dark-very-light pl-40 rounded-1 h-40 text-truncate'
            autocomplete='off'
            spellcheck='false'
            data-option='search'
            placeholder='Filter torrents by text, or paste a magnet / torrent file'
            disabled={$loadingSession}
            bind:value={searchText}
          />
        </div>
        <div class='toolbar-actions d-flex align-items-center flex-shrink-0 ml-15'>
          <label class='toolbar-btn advanced-toggle' class:on={showAdvanced} title='Show size, ratio, seeders, and upload speed'>
            <input type='checkbox' bind:checked={showAdvanced} />
            <span class='toggle-track' aria-hidden='true'><span class='toggle-thumb'></span></span>
            <span class='toggle-label'>Advanced</span>
          </label>
          <button
            type='button'
            use:click={rescan}
            disabled={scanning || $loadingSession}
            title={scanning || $loadingSession ? 'Scanning…' : 'Rescan library folders and torrent cache'}
            class='toolbar-btn muted-btn d-flex align-items-center justify-content-center'
            class:cursor-wait={scanning || $loadingSession}
          >
            <RefreshCw size='1.5rem' strokeWidth='2.5' />
            <span>Rescan</span>
          </button>
        </div>
      </div>
      <div class='d-none' class:d-inline-block={disableRescan}>
        <div class='alert bg-warning border-warning-dim text-warning-very-dim p-10 pl-15 mb-15 d-flex'>
          <TriangleAlert class='flex-shrink-0' size='1.8rem' />
          <span class='ml-10'>You've reached your pre-download limit. To pre-download more torrents, stop seeding some, increase your seeding limit, or enable Persist Files in Client Settings.</span>
        </div>
      </div>
      {#if scanErrors?.length}
        <div class='alert bg-warning border-warning-dim text-warning-very-dim p-10 pl-15 mb-15 d-flex'>
          <TriangleAlert class='flex-shrink-0' size='1.8rem' />
          <span class='ml-10'>{scanErrors.length} folder{scanErrors.length === 1 ? '' : 's'} could not be scanned: {scanErrors.map(err => err.message).join('; ')}</span>
        </div>
      {/if}
      <div class='torrent-list'>
        {#if foundResults}
          {#if hasLoaded && (!searchText?.length || filteredLoaded)}
            <TorrentCard data={$loadedTorrent} current={true} {disableRescan} {containerEl} {showAdvanced} />
          {/if}
          {#each filteredStaging as torrent (torrent.infoHash)}
            <TorrentCard data={torrent} {disableRescan} {containerEl} {showAdvanced} />
          {/each}
          {#each filteredSeeding as torrent (torrent.infoHash)}
            <TorrentCard data={torrent} {disableRescan} {containerEl} {showAdvanced} />
          {/each}
          {#each filteredCompleted as torrent (torrent.infoHash)}
            <TorrentCard data={torrent} completed={true} {disableRescan} {containerEl} {showAdvanced} />
          {/each}
        {:else}
          <ErrorCard promise={{ errors: [{ message: 'found no results' }] }} />
        {/if}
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
  .toolbar {
    gap: 0.75rem;
  }
  .toolbar-actions {
    gap: 0.75rem;
  }
  .toolbar-btn {
    box-sizing: border-box;
    width: 13.5rem;
    height: 3.6rem;
    margin: 0;
    padding: 0 0.85rem;
    border: 0.1rem solid rgba(255, 255, 255, 0.12);
    border-radius: 0.55rem;
    background: rgba(255, 255, 255, 0.05);
    color: rgba(232, 232, 234, 0.78);
    font-size: 1.25rem;
    font-weight: 600;
    line-height: 1.2;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    box-shadow: none !important;
  }
  .advanced-toggle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.55rem;
    user-select: none;
  }
  .advanced-toggle.on {
    border-color: rgba(255, 255, 255, 0.22);
    background: rgba(255, 255, 255, 0.09);
    color: #fff;
  }
  .advanced-toggle input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }
  .toggle-track {
    position: relative;
    width: 2.6rem;
    height: 1.45rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.12);
    flex-shrink: 0;
    transition: background 0.15s ease;
  }
  .advanced-toggle.on .toggle-track {
    background: rgba(94, 144, 220, 0.45);
  }
  .toggle-thumb {
    position: absolute;
    top: 0.18rem;
    left: 0.18rem;
    width: 1.1rem;
    height: 1.1rem;
    border-radius: 50%;
    background: rgba(232, 232, 234, 0.85);
    transition: transform 0.15s ease;
  }
  .advanced-toggle.on .toggle-thumb {
    transform: translateX(1.15rem);
    background: #fff;
  }
  .muted-btn {
    gap: 0.45rem;
  }
  .muted-btn:hover:not(:disabled),
  .advanced-toggle:hover {
    background: rgba(255, 255, 255, 0.09);
    border-color: rgba(255, 255, 255, 0.18);
    color: #fff;
    scale: 1 !important;
  }
  .muted-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .torrent-list {
    display: flex;
    flex-direction: column;
  }
</style>
