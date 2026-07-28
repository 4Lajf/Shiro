<script>
  import { Search, X, EllipsisVertical, ChevronUp, ChevronDown } from 'lucide-svelte'
  import { toast } from 'svelte-sonner'
  import { add, stage } from '@/modules/torrent.js'
  import { click } from '@/modules/lib/click.js'
  import ModalTorrentCard from '@/modals/torrent/components/TorrentCard.svelte'
  import TorrentCardSk from '@/components/skeletons/TorrentCardSk.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import SceneShell from '../SceneShell.svelte'
  import { media, createTorrentResults, createUsenetResults, createConfiguredUsenetResults } from '../fixtures.js'

  /** @type {string} */
  export let state = 'results'

  const STATES = [
    { id: 'results', label: 'Results' },
    { id: 'usenet-hidden', label: 'Usenet hidden' },
    { id: 'usenet-visible', label: 'Usenet visible' },
    { id: 'usenet-inline', label: 'Usenet configured' },
    { id: 'loading', label: 'Loading' },
    { id: 'empty', label: 'Empty' },
    { id: 'error', label: 'Error' }
  ]

  const episode = 1
  let query = media.title.userPreferred
  let results = createTorrentResults()
  let usenetResults = createUsenetResults()
  /** Mirrors TorrentResults `viewUsenet` — also toggled by clicking the bar. */
  let viewUsenet = false

  $: if (state === 'results' || state === 'usenet-hidden' || state === 'usenet-visible' || state === 'usenet-inline') {
    results = createTorrentResults()
    usenetResults = state === 'usenet-inline' ? createConfiguredUsenetResults() : createUsenetResults()
  }
  $: if (state === 'usenet-hidden') viewUsenet = false
  $: if (state === 'usenet-visible') viewUsenet = true

  $: showUsenetFold = state === 'usenet-hidden' || state === 'usenet-visible'
  $: showUsenetInline = state === 'usenet-inline'
  $: showTorrentList = state === 'results' || showUsenetFold || showUsenetInline

  const emptyPromise = Promise.resolve(null)
  const errorPromise = Promise.resolve({ errors: [{ message: 'found no results' }] })
  const failPromise = Promise.resolve({ errors: [{ message: 'Something exploded upstream' }] })

  function play (result) {
    if (result?.usenetUnconfigured || (result?.kind === 'nzb' && result.usenetUnconfigured !== false && showUsenetFold)) {
      toast.warning('Usenet not configured', {
        description: 'Enable Seasonal → Usenet archives and set a download client to use NZB results.',
        duration: 4000
      })
      return
    }
    if (result?.kind === 'nzb') {
      toast.success('NZB queued (showcase)', { description: result.title, duration: 3000 })
      return
    }
    toast.success('Queued play', { description: result.title, duration: 3000 })
    add(result.link || result.hash, { media, episode }, result.hash)
  }

  function queue (result) {
    if (result?.usenetUnconfigured || (result?.kind === 'nzb' && showUsenetFold)) {
      toast.warning('Usenet not configured', {
        description: 'Enable Seasonal → Usenet archives and set a download client to use NZB results.',
        duration: 4000
      })
      return
    }
    if (result?.kind === 'nzb') {
      toast.success('NZB queued (showcase)', { description: result.title, duration: 3000 })
      return
    }
    toast.success('Queued download', { description: result.title, duration: 3000 })
    stage(result.link || result.hash, { media, episode }, result.hash)
  }

  function setState (id) {
    state = id
  }
</script>

<SceneShell
  title='Torrent search'
  hint='Torrent modal results. Usenet states mirror the fold when NZBs are found but Seasonal → Usenet is off.'
  states={STATES}
  {state}
  onState={setState}
>
  <div class='modal-env h-full w-full d-flex align-items-stretch justify-content-center p-15 overflow-hidden'>
    <div class='results-panel d-flex flex-column rounded bg-very-dark overflow-hidden w-full'>
      <div class='d-flex align-items-center px-15 pt-15 flex-shrink-0'>
        <h3 class='mb-0 font-weight-bold text-white font-size-22 mr-10 text-truncate'>
          {media.title.userPreferred}
          <span class='text-muted font-weight-semi-bold'>· Ep {episode}</span>
        </h3>
        <button type='button' class='btn btn-square ml-auto d-flex align-items-center justify-content-center rounded-2 flex-shrink-0' title='Close (showcase)'>
          <X size='1.7rem' strokeWidth='3' />
        </button>
      </div>

      <div class='input-group mt-10 px-15 flex-shrink-0'>
        <Search size='2.4rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' />
        <input
          type='search'
          class='form-control pl-40 bg-dark-very-light rounded-1 h-40 text-truncate'
          bind:value={query}
          placeholder='Search torrents'
        />
        <button type='button' class='btn btn-square ml-5 d-flex align-items-center justify-content-center rounded-2' title='Options'>
          <EllipsisVertical size='1.8rem' strokeWidth='2.5' />
        </button>
      </div>

      <div class='list flex-grow-1 overflow-y-auto mt-10 px-10 pb-15 min-h-0'>
        {#if state === 'loading'}
          {#each { length: 4 } as _}
            <TorrentCardSk />
          {/each}
        {:else if state === 'empty'}
          <ErrorCard promise={emptyPromise} />
        {:else if state === 'error'}
          <ErrorCard promise={failPromise} />
        {:else if showTorrentList}
          {#each results as result, i (result.hash)}
            <ModalTorrentCard
              {result}
              media={media}
              episode={episode}
              type={i === 0 ? 'best' : 'default'}
              play={play}
              queue={queue}
            />
          {/each}

          {#if showUsenetInline}
            {#each usenetResults as result (result.hash)}
              <ModalTorrentCard
                {result}
                media={media}
                episode={episode}
                type='default'
                play={play}
                queue={queue}
              />
            {/each}
          {/if}

          {#if showUsenetFold && usenetResults.length}
            <button
              type='button'
              class='long-button mb-10 control bd-highlight h-50 btn w-full p-5 rounded-3 d-flex align-items-center font-size-16 font-weight-semi-bold overflow-hidden'
              class:bg-dark={!viewUsenet}
              class:bg-primary={viewUsenet}
              use:click={() => { viewUsenet = !viewUsenet }}
              title='NZB results found, but Usenet download is not configured in Seasonal settings'
            >
              <span class='ml-20 text-left'>{usenetResults.length} Usenet / NZB result{usenetResults.length > 1 ? 's' : ''} — not configured for download</span>
              <svelte:component this={viewUsenet ? ChevronUp : ChevronDown} class='ml-auto mr-10 flex-shrink-0' size='2.2rem' />
            </button>
            {#if viewUsenet}
              <p class='text-muted font-size-12 px-20 mb-10'>
                These NZB matches are available from indexers, but Shiru will not download them until you enable <strong>Seasonal → Usenet archives</strong> and set a SABnzbd or NZBGet client.
              </p>
              {#each usenetResults as result (result.hash)}
                <div class='unavailable'>
                  <ModalTorrentCard
                    {result}
                    media={media}
                    episode={episode}
                    type='default'
                    play={play}
                    queue={queue}
                  />
                </div>
              {/each}
            {/if}
          {/if}
        {:else}
          <ErrorCard promise={errorPromise} />
        {/if}
      </div>
    </div>
  </div>
</SceneShell>

<style>
  .modal-env {
    background: rgba(0, 0, 0, 0.35);
  }
  .results-panel {
    max-width: 115rem;
    box-shadow: 0 1.2rem 4rem rgba(0, 0, 0, 0.45);
  }
  .unavailable {
    opacity: 0.6;
  }
  .min-h-0 { min-height: 0; }
  .h-40 { height: 4rem; }
  .h-50 { height: 5rem; }
</style>
