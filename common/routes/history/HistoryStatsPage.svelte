<script>
  import { onMount } from 'svelte'
  import { BarChart3, Clock, Film, CheckCircle2, Star, HardDrive, Trash2, Search, Play, History } from 'lucide-svelte'
  import { watchHistory, groupWatchHistoryByDate, computeViewingStats, removeWatchHistoryEntry, clearWatchHistory } from '@/modules/watchHistory.js'
  import { localList } from '@/modules/localList/index.js'
  import { libraryDiskMap } from '@/modules/library/diskMap.js'
  import { remoteLibraryEpisodes } from '@/modules/remoteServer/client.js'
  import { mediaCache, cache } from '@/modules/cache.js'
  import { modal } from '@/modules/navigation.js'
  import Helper from '@/modules/providers/helper.js'
  import { loadLibraryLists } from '@/modules/library/lists.js'

  let activeTab = 'stats'
  let searchQuery = ''
  let confirmingClear = false
  let listEntries = []

  async function loadUserListEntries () {
    const local = localList.entries()
    if (!Helper.isAuthorized()) {
      listEntries = local
      return
    }
    try {
      const buckets = await loadLibraryLists()
      const byId = new Map()
      for (const [bucketStatus, list] of Object.entries(buckets || {})) {
        for (const m of list || []) {
          const id = Number(m?.id)
          if (!id || byId.has(id)) continue
          const mle = m?.mediaListEntry && typeof m.mediaListEntry === 'object' ? m.mediaListEntry : {}
          byId.set(id, {
            ...mle,
            status: mle.status || bucketStatus,
            media: m,
            mediaId: id
          })
        }
      }
      if (byId.size > 0) {
        listEntries = [...byId.values()]
        return
      }
    } catch {}
    listEntries = local
  }

  onMount(() => {
    loadUserListEntries()
  })

  $: stats = computeViewingStats({
    history: $watchHistory || [],
    listEntries,
    diskMap: $libraryDiskMap || {},
    remoteEpisodes: $remoteLibraryEpisodes || [],
    mediaLookup: $mediaCache || {}
  })

  $: maxGenreCount = Math.max(1, ...stats.topGenres.map((g) => g.count))
  $: maxScoreCount = Math.max(1, ...stats.scoreBuckets.map((b) => b.count))

  $: filteredHistory = (() => {
    const q = searchQuery.trim().toLowerCase()
    const list = $watchHistory || []
    if (!q) return list
    return list.filter((item) =>
      String(item.title || '').toLowerCase().includes(q) ||
      String(item.episodeTitle || '').toLowerCase().includes(q) ||
      String(item.episode ?? '').includes(q)
    )
  })()

  $: groupedHistory = groupWatchHistoryByDate(filteredHistory)

  function formatHours (totalSeconds) {
    const sec = Math.max(0, Number(totalSeconds) || 0)
    const hours = sec / 3600
    if (hours >= 48) return `${(hours / 24).toFixed(1)} days (${Math.round(hours)}h)`
    if (hours >= 1) return `${hours.toFixed(1)} hrs`
    return `${Math.round(sec / 60)} min`
  }

  function formatBytes (bytes) {
    const b = Math.max(0, Number(bytes) || 0)
    if (b >= 1024 ** 3) return `${(b / (1024 ** 3)).toFixed(2)} GB`
    if (b >= 1024 ** 2) return `${Math.round(b / (1024 ** 2))} MB`
    return b ? `${Math.round(b / 1024)} KB` : '0 MB'
  }

  function formatTimeAgo (ms) {
    const d = new Date(Number(ms) || Date.now())
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  }

  async function openShowDetails (mediaId) {
    if (!mediaId) return
    const media = $mediaCache?.[mediaId] || await cache.requestMedia(mediaId).catch(() => null)
    if (media) modal.open(modal.ANIME_DETAILS, media)
  }

  async function playHistoryItem (item) {
    if (!item?.mediaId) return
    const media = $mediaCache?.[item.mediaId] || await cache.requestMedia(item.mediaId).catch(() => null)
    if (media) {
      const { playAnime } = await import('@/modals/torrent/TorrentModal.svelte')
      playAnime(media, item.episode || 1)
    }
  }
</script>

<div class='history-page h-full w-full overflow-y-auto px-20 py-20'>
  <div class='history-container mx-auto'>
    <div class='d-flex flex-wrap align-items-center justify-content-between mb-15' style='gap: 1rem;'>
      <div>
        <h3 class='font-weight-bold mb-0'>History &amp; Stats</h3>
        <div class='font-size-12 text-muted'>Your personal viewing timeline, genre breakdown, scores, and library storage.</div>
      </div>
      <div class='d-flex align-items-center' style='gap: 0.5rem;'>
        <button
          type='button'
          class='btn btn-sm d-flex align-items-center'
          class:btn-primary={activeTab === 'stats'}
          class:btn-secondary={activeTab !== 'stats'}
          style='gap: 0.45rem;'
          on:click={() => { activeTab = 'stats' }}
        >
          <BarChart3 size='1.5rem' /><span>Overview &amp; Stats</span>
        </button>
        <button
          type='button'
          class='btn btn-sm d-flex align-items-center'
          class:btn-primary={activeTab === 'history'}
          class:btn-secondary={activeTab !== 'history'}
          style='gap: 0.45rem;'
          on:click={() => { activeTab = 'history' }}
        >
          <History size='1.5rem' /><span>Watch History ({($watchHistory || []).length})</span>
        </button>
      </div>
    </div>

    {#if activeTab === 'stats'}
      <div class='stats-kpi-grid mb-20'>
        <div class='stat-card'>
          <div class='stat-icon text-primary'><Clock size='2rem' /></div>
          <div class='stat-val'>{formatHours(stats.totalSeconds)}</div>
          <div class='stat-label'>Total Watch Time</div>
        </div>
        <div class='stat-card'>
          <div class='stat-icon text-info'><Film size='2rem' /></div>
          <div class='stat-val'>{stats.totalEpisodes}</div>
          <div class='stat-label'>Episodes Watched</div>
        </div>
        <div class='stat-card'>
          <div class='stat-icon text-success'><CheckCircle2 size='2rem' /></div>
          <div class='stat-val'>{stats.completedSeries}</div>
          <div class='stat-label'>Completed Series</div>
        </div>
        <div class='stat-card'>
          <div class='stat-icon text-warning'><Star size='2rem' /></div>
          <div class='stat-val'>{stats.meanScore > 0 ? `${stats.meanScore} / 10` : 'N/A'}</div>
          <div class='stat-label'>Mean Score{stats.scoredCount ? ` (${stats.scoredCount} rated)` : ''}</div>
        </div>
        <div class='stat-card'>
          <div class='stat-icon text-muted'><HardDrive size='2rem' /></div>
          <div class='stat-val'>{formatBytes(stats.totalDiskBytes)}</div>
          <div class='stat-label'>Library Disk Space</div>
        </div>
      </div>

      <div class='stats-charts-grid mb-20'>
        <div class='stats-panel'>
          <h5 class='font-weight-bold mb-10'>Top Genres</h5>
          {#if stats.topGenres.length}
            <div class='d-flex flex-column' style='gap: 0.65rem;'>
              {#each stats.topGenres as row (row.genre)}
                <div>
                  <div class='d-flex justify-content-between font-size-12 mb-5'>
                    <span class='font-weight-semi-bold'>{row.genre}</span>
                    <span class='text-muted'>{row.count} show{row.count === 1 ? '' : 's'}</span>
                  </div>
                  <div class='stat-bar-track'>
                    <div class='stat-bar-fill' style='width: {Math.max(8, Math.round((row.count / maxGenreCount) * 100))}%;'></div>
                  </div>
                </div>
              {/each}
            </div>
          {:else}
            <div class='font-size-13 text-muted'>Watch episodes or track shows on your list to see genre stats.</div>
          {/if}
        </div>

        <div class='stats-panel'>
          <h5 class='font-weight-bold mb-10'>Score Distribution (1 to 10)</h5>
          {#if stats.scoredCount > 0}
            <div class='score-chart d-flex align-items-end justify-content-between' style='gap: 0.45rem; height: 15rem;'>
              {#each stats.scoreBuckets as b (b.score)}
                <div class='score-col d-flex flex-column align-items-center flex-grow-1 h-full justify-content-end'>
                  <span class='font-size-11 text-muted mb-5'>{b.count || ''}</span>
                  <div class='score-bar' style='height: {b.count ? Math.max(10, Math.round((b.count / maxScoreCount) * 100)) : 3}%; opacity: {b.count ? 1 : 0.25};'></div>
                  <span class='font-size-12 font-weight-semi-bold mt-5'>{b.score}</span>
                </div>
              {/each}
            </div>
          {:else}
            <div class='font-size-13 text-muted'>Rate finished series to build your score distribution chart.</div>
          {/if}
        </div>
      </div>

      {#if stats.diskByShow.length}
        <div class='stats-panel'>
          <h5 class='font-weight-bold mb-10'>Storage by Show</h5>
          <div class='d-flex flex-column' style='gap: 0.6rem;'>
            {#each stats.diskByShow as row (row.mediaId)}
              <button type='button' class='disk-row d-flex align-items-center justify-content-between text-left' on:click={() => openShowDetails(row.mediaId)}>
                <div class='d-flex align-items-center mw-0' style='gap: 0.8rem;'>
                  {#if row.cover}
                    <img src={row.cover} alt='' class='history-thumb flex-shrink-0' />
                  {/if}
                  <div class='mw-0'>
                    <div class='font-size-14 font-weight-semi-bold text-truncate text-white'>{row.title}</div>
                    <div class='font-size-12 text-muted'>{row.episodes} episode file{row.episodes === 1 ? '' : 's'}</div>
                  </div>
                </div>
                <span class='badge badge-secondary font-size-12 flex-shrink-0'>{formatBytes(row.bytes)}</span>
              </button>
            {/each}
          </div>
        </div>
      {/if}
    {:else}
      <div class='d-flex flex-wrap align-items-center justify-content-between mb-15' style='gap: 0.75rem;'>
        <div class='input-group' style='max-width: 36rem;'>
          <div class='input-group-prepend'>
            <span class='input-group-text bg-dark'><Search size='1.5rem' /></span>
          </div>
          <input
            type='search'
            class='form-control bg-dark'
            placeholder='Filter watch history by title or episode...'
            bind:value={searchQuery}
          />
        </div>
        {#if ($watchHistory || []).length}
          {#if confirmingClear}
            <div class='d-flex align-items-center' style='gap: 0.5rem;'>
              <span class='font-size-12 text-muted'>Clear all watch history?</span>
              <button type='button' class='btn btn-danger btn-sm' on:click={() => { clearWatchHistory(); confirmingClear = false }}>Yes, clear</button>
              <button type='button' class='btn btn-secondary btn-sm' on:click={() => { confirmingClear = false }}>Cancel</button>
            </div>
          {:else}
            <button type='button' class='btn btn-secondary btn-sm d-flex align-items-center' style='gap: 0.4rem;' on:click={() => { confirmingClear = true }}>
              <Trash2 size='1.4rem' /><span>Clear History</span>
            </button>
          {/if}
        {/if}
      </div>

      {#if groupedHistory.length}
        {#each groupedHistory as group (group.key)}
          <div class='mb-20'>
            <h5 class='font-weight-bold text-muted mb-10'>{group.label}</h5>
            <div class='d-flex flex-column' style='gap: 0.55rem;'>
              {#each group.items as item (item.id)}
                <div class='history-row d-flex align-items-center justify-content-between' style='gap: 0.8rem;'>
                  <button type='button' class='history-row-main d-flex align-items-center flex-grow-1 mw-0 text-left bg-transparent border-0 p-0' on:click={() => openShowDetails(item.mediaId)}>
                    {#if item.coverImage}
                      <img src={item.coverImage} alt='' class='history-thumb flex-shrink-0 mr-10' />
                    {/if}
                    <div class='mw-0'>
                      <div class='font-size-14 font-weight-semi-bold text-white text-truncate'>{item.title}</div>
                      <div class='font-size-12 text-muted text-truncate'>
                        {#if item.episode != null}Episode {item.episode}{/if}{#if item.episodeTitle} | {item.episodeTitle}{/if} | {formatTimeAgo(item.watchedAt)}
                      </div>
                    </div>
                  </button>
                  <div class='d-flex align-items-center flex-shrink-0' style='gap: 0.4rem;'>
                    {#if item.mediaId}
                      <button type='button' class='btn btn-primary btn-sm d-flex align-items-center' style='gap: 0.35rem;' on:click={() => playHistoryItem(item)}>
                        <Play size='1.3rem' fill='currentColor' /><span>Play</span>
                      </button>
                    {/if}
                    <button type='button' class='btn btn-secondary btn-sm btn-square' title='Remove entry' aria-label='Remove entry' on:click={() => removeWatchHistoryEntry(item.id)}>
                      <Trash2 size='1.3rem' />
                    </button>
                  </div>
                </div>
              {/each}
            </div>
          </div>
        {/each}
      {:else}
        <div class='stats-panel text-center py-20'>
          <div class='font-size-15 font-weight-semi-bold mb-5'>No watch history yet</div>
          <div class='font-size-13 text-muted'>Episodes you watch in Shiru will appear here chronologically so you can jump back in anytime.</div>
        </div>
      {/if}
    {/if}
  </div>
</div>

<style>
  .history-container {
    max-width: 108rem;
    padding-bottom: 6rem;
  }
  .stats-kpi-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr));
    gap: 1rem;
  }
  .stat-card {
    background: var(--dark-color-light);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 0.85rem;
    padding: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .stat-val {
    font-size: 2rem;
    font-weight: 800;
    line-height: 1.15;
  }
  .stat-label {
    font-size: 1.2rem;
    color: var(--muted-color);
  }
  .stats-charts-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(30rem, 1fr));
    gap: 1.2rem;
  }
  .stats-panel {
    background: var(--dark-color-light);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 0.85rem;
    padding: 1.4rem;
  }
  .stat-bar-track {
    height: 0.7rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    overflow: hidden;
  }
  .stat-bar-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--accent-color, #4c8dff);
  }
  .score-bar {
    width: 100%;
    max-width: 2.6rem;
    border-radius: 0.35rem 0.35rem 0 0;
    background: var(--accent-color, #4c8dff);
    min-height: 0.4rem;
  }
  .disk-row, .history-row {
    width: 100%;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(255, 255, 255, 0.07);
    border-radius: 0.7rem;
    padding: 0.75rem 1rem;
  }
  .disk-row:hover, .disk-row:focus-visible {
    background: rgba(78, 132, 235, 0.16);
    border-color: rgba(120, 175, 255, 0.55);
    outline: none;
  }
  .history-row-main {
    cursor: pointer;
    color: inherit;
  }
  .history-thumb {
    width: 3.4rem;
    height: 4.8rem;
    object-fit: cover;
    border-radius: 0.35rem;
  }
</style>
