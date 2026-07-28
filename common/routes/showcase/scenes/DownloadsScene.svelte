<script>
  import { Search, ChevronUp, ChevronDown } from 'lucide-svelte'
  import { matchPhrase } from '@/modules/util.js'
  import { loadedTorrent, stagingTorrents, seedingTorrents, completedTorrents } from '@/modules/torrent.js'
  import TorrentCard from '@/routes/torrentManager/components/TorrentCard.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import SceneShell from '../SceneShell.svelte'

  /** @type {string} */
  export let state = 'open'

  const STATES = [
    { id: 'open', label: 'Expanded' },
    { id: 'collapsed', label: 'Bar only' },
    { id: 'empty', label: 'Empty' }
  ]

  let containerEl
  let searchText = ''
  let showAdvanced = true
  let open = true

  $: if (state === 'open') open = true
  $: if (state === 'collapsed') open = false

  function filterResults (results, q) {
    const dedupe = results.filter((torrent, index, arr) => arr.findIndex((_t) => _t.infoHash === torrent.infoHash) === index)
    if (!q?.length) return dedupe
    return dedupe.filter(({ name }) => matchPhrase(q, name, 0.4, false, true)) || []
  }

  $: staging = state === 'empty' ? [] : filterResults($stagingTorrents || [], searchText)
  $: seeding = state === 'empty' ? [] : filterResults($seedingTorrents || [], searchText)
  $: completed = state === 'empty' ? [] : filterResults($completedTorrents || [], searchText)
  $: total = staging.length + seeding.length + completed.length
  $: label = state === 'empty'
    ? 'No downloads'
    : `${staging.length} downloading · ${seeding.length} seeding · ${completed.length} done`
</script>

<SceneShell
  title='Downloads drawer'
  hint='Same torrent cards as the real download drawer. Pause / priority / menus hit live torrent APIs.'
  states={STATES}
  {state}
  onState={(id) => { state = id }}
>
  <div class='drawer-env h-full w-full d-flex flex-column justify-content-end overflow-hidden' bind:this={containerEl}>
    <div class='filler flex-grow-1' aria-hidden='true'></div>
    <div class='download-drawer global bg-dark-light'>
      <button type='button' class='drawer-bar w-full d-flex align-items-center justify-content-between px-20 py-10' on:click={() => { open = !open }}>
        <span class='drawer-label font-weight-semi-bold'>{label}</span>
        <svelte:component this={open ? ChevronDown : ChevronUp} size='1.8rem' strokeWidth='2.5' class='drawer-chevron' />
      </button>

      {#if open}
        <div class='drawer-body px-15 pb-15'>
          <div class='toolbar d-flex align-items-center flex-wrap mb-10'>
            <div class='input-group flex-grow-1'>
              <Search size='2.2rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' />
              <input
                type='search'
                class='form-control bg-dark-very-light pl-40 rounded-1 filter-field text-truncate'
                placeholder='Filter torrents'
                bind:value={searchText}
              />
            </div>
            <label class='advanced-toggle ml-10 d-flex align-items-center'>
              <input type='checkbox' bind:checked={showAdvanced} />
              <span class='ml-5 font-size-12'>Advanced</span>
            </label>
          </div>

          <div class='torrent-list overflow-y-auto'>
            {#if !total}
              <ErrorCard promise={Promise.resolve({ errors: [{ message: 'found no results' }] })} />
            {:else}
              {#each staging as torrent (torrent.infoHash)}
                <TorrentCard data={torrent} current={$loadedTorrent?.infoHash === torrent.infoHash} {containerEl} {showAdvanced} />
              {/each}
              {#each seeding as torrent (torrent.infoHash)}
                <TorrentCard data={torrent} {containerEl} {showAdvanced} />
              {/each}
              {#each completed as torrent (torrent.infoHash)}
                <TorrentCard data={torrent} completed={true} {containerEl} {showAdvanced} />
              {/each}
            {/if}
          </div>
        </div>
      {/if}
    </div>
  </div>
</SceneShell>

<style>
  .drawer-env {
    background: linear-gradient(180deg, transparent, rgba(0, 0, 0, 0.25));
  }
  .download-drawer.global {
    box-shadow: 0 -0.4rem 1.6rem rgba(0, 0, 0, 0.25);
  }
  .drawer-bar {
    border: 0;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }
  .filter-field { height: 3.6rem; }
  .torrent-list { max-height: min(55vh, 48rem); }
  .advanced-toggle { user-select: none; font-size: 1.2rem; }
</style>
