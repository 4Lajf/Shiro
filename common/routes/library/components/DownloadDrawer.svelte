<script context='module'>
  import { onDestroy } from 'svelte'
  import { toast } from 'svelte-sonner'
  import { click } from '@/modules/lib/click.js'
  import { matchPhrase } from '@/modules/util.js'
  import { settings } from '@/modules/settings.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { TORRENT, COMMON } from '@/modules/bridge.js'
  import { loadingSession, loadedTorrent, completedTorrents, seedingTorrents, stagingTorrents } from '@/modules/torrent.js'
  import { scanLibraryFolders, verifyDiskMap } from '@/modules/library/index.js'
  import { downloadCounts, downloadsHeading, seedingLimitReached } from '@/modules/downloadCounts.js'
  import { WORDS } from '@/modules/plainWords.js'
  import { drawerRequest } from '@/modules/library/drawerRequest.js'
  import { page } from '@/modules/navigation.js'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import TorrentCard from '@/routes/library/components/DownloadRow.svelte'
  import { Search, RefreshCw, TriangleAlert, ChevronUp, ChevronDown } from 'lucide-svelte'
  import { cache } from '@/modules/cache.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { waitingShows, removeWaitingShow } from '@/modules/seasonal/grab/waitingForRelease.js'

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
  let containerEl
  let searchText = ''
  let open = false
  // On the Library page the drawer is always docked, and it starts folded each time the app opens (owner 2026-11-09: "Start library
  // tab with downloading tab folded").
  let libraryOpen = false
  let showAdvanced = false
  let scanning = false
  let scanErrors = []

  const PRIORITY_RANK = { high: 0, normal: 1, low: 2 }

  // Opened from the Library's "Other downloads" figure: the biggest first, until the bar is folded again (space tools).
  let sortBySize = false
  const bySize = (list, on) => on ? [...list].sort((a, b) => (Number(b.size) || 0) - (Number(a.size) || 0)) : list
  $: if ($drawerRequest) {
    sortBySize = $drawerRequest.sort === 'size'
    if (onLibrary) libraryOpen = true
    else open = true
    drawerRequest.value = null
  }
  $: if (!expanded) sortBySize = false

  function filterResults (results, searchText) {
    const dedupe = results.filter((torrent, index, arr) => arr.findIndex(_torrent => _torrent.infoHash === torrent.infoHash) === index)
    if (!searchText?.length) return dedupe
    return dedupe.filter(({ name }) => matchPhrase(searchText, name, 0.4, false, true)) || []
  }

  function sortByPriority (results) {
    return [...(results || [])].sort((a, b) => {
      const pa = PRIORITY_RANK[a.priority || 'normal'] ?? 1
      const pb = PRIORITY_RANK[b.priority || 'normal'] ?? 1
      if (pa !== pb) return pa - pb
      return (b.progress || 0) - (a.progress || 0)
    })
  }

  async function rescan () {
    if (scanning) return
    scanning = true
    scanErrors = []
    $loadingSession = true
    try {
      const [scanResult] = await Promise.all([scanLibraryFolders({ force: true }), TORRENT.rescan()])
      const { matched = 0, unmatched = 0, errors = [] } = scanResult || {}
      scanErrors = errors
      if (unmatched) {
        toast.warning('Files checked', {
          description: `${matched} recognised, ${unmatched} could not be matched to a show.`,
          duration: 6000
        })
      } else if (matched) {
        toast.success('Files checked', {
          description: `${matched} recognised.`,
          duration: 5000
        })
      }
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
  $: filteredStaging = bySize(sortByPriority(filterResults($stagingTorrents, searchText) || []), sortBySize)
  $: filteredSeeding = bySize(filterResults($seedingTorrents, searchText) || [], sortBySize)
  $: filteredCompleted = bySize(filterResults($completedTorrents, searchText) || [], sortBySize)
  $: foundResults = !(searchText?.length && !filteredLoaded && !filteredStaging.length && !filteredSeeding.length && !filteredCompleted.length)

  // The heading says what the rows say (downloadCounts.js): downloading, paused, seeding, and completed for a finished row the
  // seeding limit stopped. It counts every row the drawer lists from the player, the downloading list and the seeding list
  // (viewer walk 2026-11-10: "No downloads" above a 100 % Seeding row; engine walk: "1 seeding" above a row reading 26 % Paused).
  $: counts = downloadCounts({ loaded: $loadedTorrent, staging: $stagingTorrents, seeding: $seedingTorrents })
  $: activeDownloads = counts.downloading
  // At start the engine sends its lists a moment after the bar shows ($loadingSession ends when they came, torrent.js). Until then
  // "No downloads" would be wrong for a profile that has some (engine walk 2026-11-11: about 1 s with forty finished downloads on
  // a quiet PC, 2-15 s on a busy one). At most 30 s, so an engine that never answers does not leave it reading Loading.
  let startWait = true
  const startWaitTimer = setTimeout(() => { startWait = false }, 30_000)
  onDestroy(() => clearTimeout(startWaitTimer))
  $: heading = downloadsHeading(counts) === 'No downloads' && $loadingSession && startWait && !scanning ? 'Loading downloads…' : downloadsHeading(counts)
  // Always docked on the Library page; elsewhere only while something is actively downloading — seeding alone never opens the bar.
  $: onLibrary = $page === page.TORRENT_MANAGER
  $: visible = onLibrary || activeDownloads > 0
  $: expanded = onLibrary ? libraryOpen : open
</script>

{#if visible}
  <div class='download-drawer bg-dark-light border-top d-flex flex-column flex-shrink-0 w-full z-30' class:expanded class:global={!onLibrary}>
    <button
      type='button'
      class='drawer-bar d-flex align-items-center w-full text-start bg-transparent border-0 px-20 py-10 flex-shrink-0'
      class:pressed={barPressed}
      use:click={toggleOpen}
      on:pointerdown={onBarPointerDown}
      on:pointerup={onBarPointerUp}
      on:pointerleave={onBarPointerUp}
      on:pointercancel={onBarPointerUp}
    >
      <svelte:component this={expanded ? ChevronDown : ChevronUp} size='1.8rem' class='drawer-chevron mr-10 flex-shrink-0 text-muted' />
      <span class='drawer-label flex-1 font-weight-bold text-truncate'>
        {heading}
      </span>
    </button>
    <div class='drawer-panel' class:open={expanded} aria-hidden={!expanded}>
      <div class='drawer-panel-inner'>
        <div class='drawer-body overflow-y-auto overflow-x-hidden px-20 pb-20' bind:this={containerEl}>
          <div class='toolbar d-flex align-items-center mb-10 flex-wrap'>
            <div class='input-group wm-600 flex-1'>
              <Search size='2.2rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' />
              <input
                type='search'
                class='form-control bg-dark-very-light pl-40 rounded-1 filter-input text-truncate'
                autocomplete='off'
                spellcheck='false'
                data-option='search'
                placeholder={WORDS.filterOrPaste}
                disabled={$loadingSession}
                bind:value={searchText}
              />
            </div>
            <div class='toolbar-actions d-flex align-items-center flex-shrink-0 ml-15'>
              <label class='toolbar-btn advanced-toggle' class:on={showAdvanced}>
                <input type='checkbox' bind:checked={showAdvanced} />
                <span class='toggle-track' aria-hidden='true'><span class='toggle-thumb'></span></span>
                <span class='toggle-label'>Advanced</span>
              </label>
              <button
                type='button'
                use:click={rescan}
                disabled={scanning || $loadingSession}
                class='toolbar-btn muted-btn d-flex align-items-center justify-content-center'
                class:cursor-wait={scanning || $loadingSession}
              >
                <RefreshCw size='1.5rem' strokeWidth='2.5' />
                <span>Check files again</span>
              </button>
            </div>
          </div>
          <div class='d-none' class:d-inline-block={disableRescan}>
            <div class='alert bg-warning border-warning-dim text-warning-very-dim p-10 pl-15 mb-15 d-flex'>
              <TriangleAlert class='flex-shrink-0' size='1.8rem' />
              <span class='ml-10'>You are sharing as many downloads as your Seeding limit allows. Stop sharing some, raise the Seeding limit, or turn on Persist files, both in Settings → Client.</span>
            </div>
          </div>
          {#if scanErrors?.length}
            <div class='alert bg-warning border-warning-dim text-warning-very-dim p-10 pl-15 mb-15 d-flex'>
              <TriangleAlert class='flex-shrink-0' size='1.8rem' />
              <span class='ml-10' title={scanErrors.map(err => err.root).filter(Boolean).join('\n')}>{scanErrors.length} folder{scanErrors.length === 1 ? '' : 's'} could not be read. Check that {scanErrors.length === 1 ? 'it is' : 'they are'} still there.</span>
            </div>
          {/if}
          <div class='torrent-list'>
            {#if foundResults}
              {#if hasLoaded && (!searchText?.length || filteredLoaded)}
                {#key $loadedTorrent.infoHash}
                  <TorrentCard data={$loadedTorrent} current={true} {disableRescan} {showAdvanced} />
                {/key}
              {/if}
              {#each filteredStaging as torrent (torrent.infoHash)}
                <TorrentCard data={torrent} {disableRescan} {showAdvanced} />
              {/each}
              {#each filteredSeeding as torrent (torrent.infoHash)}
                <TorrentCard data={torrent} {disableRescan} {showAdvanced} />
              {/each}
              {#each filteredCompleted as torrent (torrent.infoHash)}
                <TorrentCard data={torrent} completed={true} {disableRescan} {showAdvanced} />
              {/each}
            {:else}
              <ErrorCard promise={{ errors: [{ message: 'found no results' }] }} />
            {/if}
          </div>
          <!-- Episodes that could not be got yet: they arrive by themselves (waitingForRelease.js; owner 2026-11-10: "you should always
               search for new episodes"). One row per show; Remove stops waiting for that show's episodes, one click, no question. -->
          {#if $waitingShows.length && !searchText?.length}
            <div class='waiting-list mt-20'>
              <div class='font-weight-semi-bold mb-5'>Still looking for</div>
              {#each $waitingShows as row (row.anilistId)}
                <div class='d-flex align-items-center py-5'>
                  <span class='flex-1 mw-0 text-truncate'>{#if knownTitle(row)}{knownTitle(row)}{:else}{#await fetchedTitle(row)}…{:then title}{title}{/await}{/if} · {episodesText(row.episodes)}</span>
                  <button type='button' class='btn btn-sm btn-link text-muted flex-shrink-0' use:click={() => removeWaitingShow(row.anilistId, row.episodes)}>Stop looking</button>
                </div>
              {/each}
            </div>
          {/if}
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .download-drawer.global {
    position: relative;
    box-shadow: 0 -0.4rem 1.6rem rgba(0, 0, 0, 0.25);
  }
  .drawer-bar {
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, filter 0.12s ease, box-shadow 0.12s ease;
  }
  .drawer-bar:hover,
  .drawer-bar:hover .drawer-label {
    scale: 1 !important;
    transform: none !important;
  }
  .drawer-bar:hover {
    background: rgba(255, 255, 255, 0.04) !important;
  }
  .drawer-bar:active,
  .drawer-bar.pressed {
    scale: 1 !important;
    transform: none !important;
    /* A plain lighter fill, no pressed-in shadow (owner 2026-11-02 "prefer just plain highlights"). */
    filter: none !important;
    box-shadow: none !important;
    background: rgba(255, 255, 255, 0.06) !important;
  }
  .drawer-label {
    scale: 1 !important;
    transform: none !important;
  }
  .drawer-panel {
    display: grid;
    grid-template-rows: 0fr;
    transition: grid-template-rows 0.38s cubic-bezier(0.22, 1, 0.36, 1);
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
  .toolbar {
    gap: 0.75rem;
  }
  .filter-input {
    height: 3.2rem;
  }
  /* The filter takes a row of its own before its hint is cut (open work 9.26: at 320 pixels the buttons left it a sliver). */
  .toolbar > .input-group {
    flex: 1 1 28rem;
    min-width: 0;
  }
  .toolbar-actions {
    gap: 0.75rem;
  }
  .toolbar-btn {
    box-sizing: border-box;
    height: 3.2rem;
    margin: 0;
    padding: 0 1rem;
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
    transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease, filter 0.12s ease;
  }
  .toolbar-btn:active:not(:disabled) {
    scale: 1 !important;
    transform: none !important;
    filter: brightness(0.9) !important;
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
