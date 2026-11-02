<script>
  import { Search, ChevronUp, ChevronDown } from 'lucide-svelte'
  import { toast } from 'svelte-sonner'
  import { matchPhrase } from '@/modules/util.js'
  import { playAnime } from '@/modals/torrent/TorrentModal.svelte'
  import { availableEpisodes, nextPlayEpisode, nextDownloadEpisode } from '@/modules/library/index.js'
  import StatusTabs from '@/routes/library/components/StatusTabs.svelte'
  import LibraryShowCard from '@/routes/library/components/LibraryShowCard.svelte'
  import LibraryDetailsPanel from '@/routes/library/components/LibraryDetailsPanel.svelte'
  import SceneShell from '../SceneShell.svelte'
  import { createLibraryCards } from '../fixtures.js'

  /** @type {string} */
  export let state = 'populated'

  const STATES = [
    { id: 'populated', label: 'Populated' },
    { id: 'empty', label: 'Empty' },
    { id: 'loading', label: 'Loading' },
    { id: 'search', label: 'No match' }
  ]

  let cards = createLibraryCards()
  let activeStatus = 'CURRENT'
  let searchText = ''
  let sortKey = 'title'
  let sortAsc = true

  const SORT_COLUMNS = [
    { key: 'title', label: 'Title', align: 'start' },
    { key: 'progress', label: 'Progress', align: 'start' },
    { key: 'episodes', label: 'Episodes', align: 'center' },
    { key: 'score', label: 'Score', align: 'end' }
  ]
  /** @type {number | null} */
  let selectedMediaId = null

  $: if (state === 'populated' || state === 'search') {
    if (!cards.length) cards = createLibraryCards()
  }

  $: buckets = cards.reduce((acc, card) => {
    const key = card.media?.mediaListEntry?.status || 'CURRENT'
    acc[key] = (acc[key] || 0) + 1
    return acc
  }, /** @type {Record<string, number>} */ ({}))

  $: filteredCards = (() => {
    if (state === 'empty' || state === 'loading') return []
    const q = state === 'search' ? 'zzzz-no-match' : searchText
    return cards
      .filter((card) => (card.media?.mediaListEntry?.status || 'CURRENT') === activeStatus)
      .filter((card) => {
        if (!q?.length) return true
        const title = card?.media?.title
        return matchPhrase(q, [title?.userPreferred, title?.english, title?.romaji, title?.native].filter(Boolean), 0.4, false, true)
      })
      .slice()
      .sort((a, b) => {
        let cmp = 0
        if (sortKey === 'title') cmp = (a.media?.title?.userPreferred || '').localeCompare(b.media?.title?.userPreferred || '')
        else if (sortKey === 'progress') cmp = a.watched - b.watched
        else if (sortKey === 'episodes') cmp = (a.total || 0) - (b.total || 0)
        else if (sortKey === 'score') cmp = (Number(a.media?.mediaListEntry?.score) || 0) - (Number(b.media?.mediaListEntry?.score) || 0)
        return sortAsc ? cmp : -cmp
      })
  })()

  $: if (filteredCards.length) {
    if (!filteredCards.some((c) => c.media.id === selectedMediaId)) selectedMediaId = filteredCards[0].media.id
  } else {
    selectedMediaId = null
  }

  $: selectedCard = filteredCards.find((c) => c.media.id === selectedMediaId) || null

  function setState (id) {
    state = id
    if (id === 'populated') {
      cards = createLibraryCards()
      searchText = ''
    }
  }

  function setSort (key) {
    if (sortKey === key) sortAsc = !sortAsc
    else {
      sortKey = key
      sortAsc = key === 'title'
    }
  }

  function selectCard (card) {
    selectedMediaId = card?.media?.id ?? null
  }

  function handlePlay (card) {
    if (!card?.media) return
    const episode = nextPlayEpisode(card)
    playAnime(card.media, episode, !availableEpisodes(card).has(episode))
  }

  function handleDownload (card) {
    if (!card?.media) return
    const episode = nextDownloadEpisode(card)
    if (!episode) {
      toast.info('Nothing to Download', { description: 'No missing aired episodes.', duration: 4000 })
      return
    }
    playAnime(card.media, episode, true)
  }

  function handleEpisodeChange (card, nextEpisode) {
    if (!card?.media || !Number.isFinite(nextEpisode)) return
    cards = cards.map((c) => {
      if (c.media.id !== card.media.id) return c
      const total = c.total || c.media.episodes || 0
      let status = c.media.mediaListEntry?.status || 'CURRENT'
      if (total > 0 && nextEpisode >= total && status !== 'REPEATING') status = 'COMPLETED'
      return {
        ...c,
        watched: nextEpisode,
        media: {
          ...c.media,
          mediaListEntry: { ...c.media.mediaListEntry, progress: nextEpisode, status }
        }
      }
    })
  }

  function handleRemove (card) {
    if (!card?.media) return
    if (!window.confirm(`Clear local downloads for "${card.media.title.userPreferred}"? (showcase only)`)) return
    cards = cards.map((c) => c.media.id === card.media.id
      ? { ...c, onDisk: 0, files: [], torrentEpisodes: [], torrentHashes: [] }
      : c)
    toast.success('Cleared (showcase)', { description: 'Local fixture files removed from this scene.' })
  }

  function handleRemoveEpisode (card, episode) {
    if (!card?.media) return
    cards = cards.map((c) => {
      if (c.media.id !== card.media.id) return c
      const files = (c.files || []).filter((f) => f.episode !== episode)
      const torrentEpisodes = (c.torrentEpisodes || []).filter((e) => e !== episode)
      return { ...c, files, onDisk: files.length, torrentEpisodes }
    })
    toast.success('Episode cleared (showcase)', { description: `Episode ${episode} removed from fixture.` })
  }
</script>

<SceneShell
  title='Library'
  hint='Same split layout as the real Library page. Play / Download opens the torrent modal. Progress edits stay local.'
  states={STATES}
  {state}
  onState={setState}
>
  <div class='root library-page bg-dark d-flex flex-column h-full w-full overflow-hidden'>
    <div class='toolbar w-full px-20 pt-15 pb-10 flex-shrink-0 d-flex align-items-center'>
      <h2 class='m-0 font-weight-semi-bold font-size-24 flex-shrink-0'>Library</h2>
      <div class='tabs-slot flex-1 mw-0'>
        {#if state !== 'loading'}
          <StatusTabs {buckets} active={activeStatus} onSelect={(s) => { activeStatus = s }} />
        {/if}
      </div>
      <div class='input-group filter-input h-40 flex-shrink-0'>
        <Search size='2.6rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' />
        <input
          type='search'
          class='form-control bg-dark-very-light pl-40 rounded-3 h-40 text-truncate'
          autocomplete='off'
          spellcheck='false'
          placeholder='Filter by title'
          bind:value={searchText}
          disabled={state === 'loading' || state === 'empty'}
        />
      </div>
    </div>

    <div class='content flex-1 overflow-hidden px-20 pb-20 d-flex flex-column min-h-0'>
      {#if state === 'loading'}
        <div class='text-muted py-40 text-center'>Loading your library&hellip;</div>
      {:else}
        <div class='library-split flex-1 min-h-0 d-flex'>
          <div class='list-pane flex-1 min-h-0 d-flex flex-column overflow-hidden'>
            {#if !filteredCards.length}
              <div class='text-muted py-40 text-center'>
                {state === 'empty' ? 'Nothing here yet.' : (searchText?.length || state === 'search') ? 'No shows match your search.' : 'Nothing here yet.'}
              </div>
            {:else}
              <div class='list-scroll overflow-y-auto overflow-x-hidden flex-1 min-h-0'>
                <div class='library-list w-full'>
                  <div class='library-head' role='row'>
                    {#each SORT_COLUMNS as column (column.key)}
                      <div class='head-cell' class:sorted={sortKey === column.key}>
                        <button type='button' class='sort-btn sort-{column.align}' on:click={() => setSort(column.key)}>
                          <span>{column.label}</span>
                          {#if sortKey === column.key}{#if sortAsc}<ChevronUp size='1.4rem' />{:else}<ChevronDown size='1.4rem' />{/if}{/if}
                        </button>
                      </div>
                    {/each}
                  </div>
                  {#each filteredCards as card (card.media.id)}
                    <LibraryShowCard
                      {card}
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

          <div class='details-pane flex-shrink-0 min-h-0 d-flex flex-column overflow-hidden'>
            <LibraryDetailsPanel
              card={selectedCard}
              onPlay={handlePlay}
              onDownload={handleDownload}
              onRemove={handleRemove}
              onRemoveEpisode={handleRemoveEpisode}
            />
          </div>
        </div>
      {/if}
    </div>
  </div>
</SceneShell>

<style>
  /* Mirrors LibraryPage.svelte. */
  .library-page { --library-cols: minmax(0, 1.25fr) minmax(12rem, 1fr) 9rem 7rem; }
  .toolbar { gap: 1.6rem; }
  .filter-input { width: min(30rem, 30vw); }
  .min-h-0 { min-height: 0; }
  .library-split { gap: 1.5rem; min-height: 0; }
  .list-pane { min-width: 0; border: 0.1rem solid hsla(0, 0%, 100%, 0.08); border-radius: 0.4rem; }
  .details-pane { width: min(40%, 46rem); min-width: 30rem; height: 100%; }
  .details-pane :global(.details) { flex: 1; min-height: 0; }
  .library-list { min-width: 0; }
  .library-head {
    display: grid;
    grid-template-columns: var(--library-cols);
    position: sticky;
    top: 0;
    z-index: 5;
    background: var(--dark-color-light);
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.08);
  }
  .head-cell { padding: 0 1rem; font-size: 1.25rem; font-weight: 600; color: rgba(255, 255, 255, 0.6); min-width: 0; }
  .head-cell.sorted { color: #fff; }
  .sort-btn {
    display: inline-flex; align-items: center; gap: 0.35rem; width: 100%;
    background: none; border: 0; padding: 0.7rem 0; color: inherit; font: inherit; cursor: pointer; scale: 1 !important;
  }
  .sort-btn:hover { color: #fff; }
  .sort-center { justify-content: center; }
  .sort-end { justify-content: flex-end; }
  @media (max-width: 1100px) {
    .library-page { --library-cols: minmax(0, 1.2fr) minmax(10rem, 1fr) 8rem 6rem; }
    .library-split { flex-direction: column; }
    .details-pane { width: 100%; min-width: 0; min-height: 28rem; }
  }
</style>
