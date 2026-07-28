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
  <div class='root bg-dark d-flex flex-column h-full w-full overflow-hidden'>
    <div class='header w-full position-relative pl-20 pr-20 flex-shrink-0 d-flex align-items-center justify-content-between pt-15'>
      <h4 class='font-weight-bold m-0 flex-shrink-0'>Library</h4>
      <div class='input-group filter-input flex-shrink-0'>
        <Search size='2.2rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' />
        <input
          type='search'
          class='form-control bg-dark-very-light pl-40 rounded-1 filter-field text-truncate'
          autocomplete='off'
          spellcheck='false'
          placeholder='Filter your library by title'
          bind:value={searchText}
          disabled={state === 'loading' || state === 'empty'}
        />
      </div>
    </div>

    <div class='content flex-1 overflow-hidden px-20 d-flex flex-column min-h-0'>
      <div class='library-shell mx-auto w-full flex-1 min-h-0 d-flex flex-column'>
        {#if state === 'loading'}
          <div class='p-20 text-center text-muted font-scale-16'>Loading your library&hellip;</div>
        {:else}
          <div class='library-split flex-1 min-h-0 d-flex'>
            <div class='list-pane flex-1 min-h-0 d-flex flex-column overflow-hidden'>
              <div class='list-tabs flex-shrink-0'>
                <StatusTabs {buckets} active={activeStatus} onSelect={(s) => { activeStatus = s }} />
              </div>
              {#if !filteredCards.length}
                <div class='p-20 text-center text-muted font-scale-16'>
                  {state === 'empty' ? 'Nothing here yet.' : (searchText?.length || state === 'search') ? 'No shows match your search.' : 'Nothing here yet.'}
                </div>
              {:else}
                <div class='list-scroll overflow-y-auto overflow-x-hidden flex-1 min-h-0'>
                  <div class='library-list w-full'>
                    <div class='library-head' role='row'>
                      <div class='head-cell col-title' class:sorted={sortKey === 'title'}>
                        <button type='button' class='sort-btn' on:click={() => setSort('title')}>
                          <span>Title</span>
                          {#if sortKey === 'title'}{#if sortAsc}<ChevronUp size='1.4rem' />{:else}<ChevronDown size='1.4rem' />{/if}{/if}
                        </button>
                      </div>
                      <div class='head-cell col-progress' class:sorted={sortKey === 'progress'}>
                        <button type='button' class='sort-btn' on:click={() => setSort('progress')}>
                          <span>Progress</span>
                          {#if sortKey === 'progress'}{#if sortAsc}<ChevronUp size='1.4rem' />{:else}<ChevronDown size='1.4rem' />{/if}{/if}
                        </button>
                      </div>
                      <div class='head-cell col-episodes' class:sorted={sortKey === 'episodes'}>
                        <button type='button' class='sort-btn sort-btn-center' on:click={() => setSort('episodes')}>
                          <span>Episodes</span>
                          {#if sortKey === 'episodes'}{#if sortAsc}<ChevronUp size='1.4rem' />{:else}<ChevronDown size='1.4rem' />{/if}{/if}
                        </button>
                      </div>
                      <div class='head-cell col-score' class:sorted={sortKey === 'score'}>
                        <button type='button' class='sort-btn sort-btn-end' on:click={() => setSort('score')}>
                          <span>Score</span>
                          {#if sortKey === 'score'}{#if sortAsc}<ChevronUp size='1.4rem' />{:else}<ChevronDown size='1.4rem' />{/if}{/if}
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
  </div>
</SceneShell>

<style>
  .header { padding-bottom: 0.6rem; gap: 1.2rem; }
  .filter-input { width: min(36rem, 48vw); max-width: 100%; }
  .filter-field { height: 3.6rem; }
  .content { padding-top: 0.6rem; }
  .library-shell { max-width: 140rem; }
  .library-split { gap: 1.2rem; min-height: 0; }
  .list-pane { min-width: 0; }
  .list-tabs { margin-bottom: 0.2rem; }
  .details-pane { width: min(42%, 48rem); min-width: 28rem; height: 100%; }
  .details-pane :global(.details) { flex: 1; min-height: 0; }
  .min-h-0 { min-height: 0; }
  .library-list { display: flex; flex-direction: column; }
  .library-head {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 14rem 8rem 6rem;
    gap: 0.5rem;
    padding: 0.4rem 0.8rem;
    color: var(--text-color-muted, #aaa);
    font-size: 1.2rem;
    font-weight: 700;
  }
  .sort-btn {
    appearance: none; border: 0; background: transparent; color: inherit;
    display: inline-flex; align-items: center; gap: 0.3rem; padding: 0; font: inherit; font-weight: 700; cursor: pointer;
  }
  .sort-btn-center { justify-content: center; width: 100%; }
  .sort-btn-end { justify-content: flex-end; width: 100%; }
  .head-cell.sorted { color: #fff; }
  @media (max-width: 1100px) {
    .library-split { flex-direction: column; }
    .details-pane { width: 100%; min-width: 0; min-height: 28rem; }
  }
</style>
