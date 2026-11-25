<script>
  import { onMount } from 'svelte'
  import { fetchBrowseShows, fetchRecentReleases, fetchIndexStats, displayTitle } from './pipeline.js'
  import { timeAgo, formatShowType } from './format.js'

  export let webState
  export let onPickShow

  let shelf = 'trending'
  let browseShows = []
  let browseLoading = true
  let recent = []
  let recentLoading = true
  let stats = null

  async function loadShelf (kind, state) {
    browseLoading = true
    try {
      browseShows = await fetchBrowseShows(kind, state)
    } catch {
      browseShows = []
    } finally {
      browseLoading = false
    }
  }

  $: loadShelf(shelf, webState)

  onMount(async () => {
    fetchIndexStats().then((s) => { stats = s })
    try {
      recent = await fetchRecentReleases(webState)
    } catch {
      recent = []
    } finally {
      recentLoading = false
    }
  })

  function extractGroup (name) {
    const m = /^\[([^\]]+)\]/.exec(String(name || '').trim())
    return m ? m[1] : ''
  }
</script>

<section class='hero'>
  <div class='hero-copy'>
    <h1>Anime Release Index</h1>
    <p>
      Search any anime to inspect verified, ranked episode releases — magnets, <code>.torrent</code> files,
      direct download mirrors, and Usenet posts — sorted locally to your preferences.
    </p>
  </div>
  {#if stats}
    <div class='stats'>
      <div class='stat'>
        <span class='stat-val'>{stats.shows.toLocaleString()}</span>
        <span class='stat-label'>Indexed shows</span>
      </div>
      <div class='stat'>
        <span class='stat-val'>{stats.deliveredEpisodes.toLocaleString()}</span>
        <span class='stat-label'>Verified episodes</span>
      </div>
      {#if stats.top1kDelivered != null}
        <div class='stat'>
          <span class='stat-val'>{stats.top1kDelivered.toFixed(1)}%</span>
          <span class='stat-label'>Top 1,000 coverage</span>
        </div>
      {/if}
    </div>
  {/if}
</section>

{#if recentLoading || recent.length}
  <section class='block'>
    <div class='block-head'>
      <h2>Recently indexed</h2>
      <span class='hint'>Latest verified episode arrivals</span>
    </div>
    {#if recentLoading}
      <div class='recent-grid'>
        {#each Array(6) as _}
          <div class='recent-card skel'></div>
        {/each}
      </div>
    {:else}
      <div class='recent-grid'>
        {#each recent as item (item.anilistId + ':' + item.episode)}
          <button type='button' class='recent-card' on:click={() => onPickShow({ id: item.anilistId }, item.episode)}>
            {#if item.media?.coverImage?.medium}
              <img src={item.media.coverImage.medium} alt='' loading='lazy' />
            {:else}
              <div class='cover-ph'></div>
            {/if}
            <div class='recent-info'>
              <div class='recent-title'>{item.media ? displayTitle(item.media, webState) : `AniList #${item.anilistId}`}</div>
              <div class='recent-meta'>
                <span class='ep-badge'>Ep {item.episode}</span>
                {#if extractGroup(item.name)}<span class='grp'>{extractGroup(item.name)}</span>{/if}
                {#if item.at}<span class='age'>{timeAgo(item.at)}</span>{/if}
              </div>
            </div>
          </button>
        {/each}
      </div>
    {/if}
  </section>
{/if}

<section class='block'>
  <div class='block-head'>
    <h2>Browse anime</h2>
    <div class='shelf-tabs' role='tablist'>
      <button type='button' role='tab' aria-selected={shelf === 'trending'} class:active={shelf === 'trending'} on:click={() => { shelf = 'trending' }}>Trending</button>
      <button type='button' role='tab' aria-selected={shelf === 'airing'} class:active={shelf === 'airing'} on:click={() => { shelf = 'airing' }}>Airing now</button>
      <button type='button' role='tab' aria-selected={shelf === 'popular'} class:active={shelf === 'popular'} on:click={() => { shelf = 'popular' }}>Popular</button>
    </div>
  </div>

  {#if browseLoading}
    <div class='poster-grid'>
      {#each Array(10) as _}
        <div class='poster-skel'></div>
      {/each}
    </div>
  {:else if browseShows.length}
    <div class='poster-grid'>
      {#each browseShows as show (show.id)}
        <button type='button' class='poster-card' on:click={() => onPickShow(show)}>
          <div class='poster-wrap' style='--cover-tint: {show.coverImage?.color || "#222733"}'>
            {#if show.coverImage?.large || show.coverImage?.medium}
              <img src={show.coverImage.large || show.coverImage.medium} alt='' loading='lazy' />
            {/if}
            {#if show.nextAiringEpisode?.episode > 1}
              <span class='air-pill'>Ep {show.nextAiringEpisode.episode - 1}</span>
            {:else if show.episodes}
              <span class='air-pill'>{show.episodes} ep</span>
            {/if}
          </div>
          <div class='poster-title'>{displayTitle(show, webState)}</div>
          <div class='poster-sub'>
            {formatShowType(show.format)}{show.seasonYear ? ` · ${show.seasonYear}` : ''}
          </div>
        </button>
      {/each}
    </div>
  {:else}
    <p class='empty'>Use the search bar above to look up any show by title or AniList ID.</p>
  {/if}
</section>

<style>
  .hero {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 1.25rem;
    padding: 1.35rem 1.4rem;
    margin-bottom: 1.6rem;
    background: linear-gradient(135deg, rgba(96, 165, 250, 0.1), rgba(74, 222, 128, 0.05) 55%, var(--ari-panel));
    border: 1px solid var(--ari-border);
    border-radius: 0.9rem;
  }
  .hero-copy { max-width: 38rem; }
  h1 { margin: 0 0 0.45rem; font-size: 1.55rem; letter-spacing: -0.02em; }
  .hero-copy p { margin: 0; color: var(--ari-muted); line-height: 1.5; font-size: 0.95rem; }
  .hero-copy code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.85em;
    color: var(--ari-text);
    background: rgba(255, 255, 255, 0.06);
    padding: 0.08rem 0.32rem;
    border-radius: 0.25rem;
  }
  .stats {
    display: flex;
    flex-wrap: wrap;
    gap: 0.85rem;
  }
  .stat {
    background: rgba(13, 15, 20, 0.55);
    border: 1px solid var(--ari-border);
    border-radius: 0.65rem;
    padding: 0.6rem 0.9rem;
    min-width: 7.4rem;
  }
  .stat-val { display: block; font-size: 1.15rem; font-weight: 800; font-variant-numeric: tabular-nums; color: var(--ari-text); }
  .stat-label { display: block; font-size: 0.75rem; color: var(--ari-muted); margin-top: 0.1rem; }

  .block { margin-bottom: 2rem; }
  .block-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    margin-bottom: 0.85rem;
  }
  h2 { margin: 0; font-size: 1.12rem; letter-spacing: -0.01em; }
  .hint { color: var(--ari-muted); font-size: 0.84rem; }

  .recent-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(17.5rem, 1fr));
    gap: 0.65rem;
  }
  .recent-card {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    text-align: left;
    padding: 0.55rem 0.7rem;
    background: var(--ari-card);
    border: 1px solid var(--ari-border);
    border-radius: 0.65rem;
    color: var(--ari-text);
    font: inherit;
    cursor: pointer;
    transition: border-color 120ms ease, background 120ms ease;
    min-width: 0;
  }
  .recent-card:hover { background: var(--ari-card-hover); border-color: var(--ari-accent-dim); }
  .recent-card.skel { height: 4.4rem; background: var(--ari-card); opacity: 0.5; cursor: default; }
  .recent-card img, .cover-ph {
    width: 2.6rem;
    height: 3.6rem;
    object-fit: cover;
    border-radius: 0.35rem;
    flex: none;
    background: var(--ari-surface);
  }
  .recent-info { min-width: 0; flex: 1; }
  .recent-title {
    font-weight: 700;
    font-size: 0.9rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    margin-bottom: 0.25rem;
  }
  .recent-meta {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.78rem;
    color: var(--ari-muted);
    min-width: 0;
  }
  .ep-badge {
    background: rgba(96, 165, 250, 0.16);
    color: #93c5fd;
    font-weight: 700;
    padding: 0.08rem 0.42rem;
    border-radius: 0.3rem;
    flex: none;
  }
  .grp { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .age { margin-left: auto; flex: none; color: var(--ari-faint); }

  .shelf-tabs { display: flex; gap: 0.3rem; }
  .shelf-tabs button {
    background: var(--ari-card);
    border: 1px solid var(--ari-border);
    color: var(--ari-muted);
    border-radius: 0.45rem;
    padding: 0.3rem 0.7rem;
    font: inherit;
    font-size: 0.84rem;
    font-weight: 600;
    cursor: pointer;
  }
  .shelf-tabs button:hover { color: var(--ari-text); background: var(--ari-card-hover); }
  .shelf-tabs button.active {
    background: rgba(96, 165, 250, 0.16);
    border-color: rgba(96, 165, 250, 0.4);
    color: #dbeafe;
  }

  .poster-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr));
    gap: 0.95rem 0.8rem;
  }
  .poster-skel {
    aspect-ratio: 2 / 3;
    border-radius: 0.6rem;
    background: var(--ari-card);
    opacity: 0.5;
  }
  .poster-card {
    display: flex;
    flex-direction: column;
    text-align: left;
    background: transparent;
    border: 0;
    padding: 0;
    color: var(--ari-text);
    font: inherit;
    cursor: pointer;
    min-width: 0;
  }
  .poster-wrap {
    position: relative;
    width: 100%;
    aspect-ratio: 2 / 3;
    border-radius: 0.6rem;
    overflow: hidden;
    background: var(--cover-tint, var(--ari-card));
    border: 1px solid var(--ari-border);
    margin-bottom: 0.45rem;
    transition: transform 140ms ease, border-color 140ms ease;
  }
  .poster-card:hover .poster-wrap {
    transform: translateY(-2px);
    border-color: var(--ari-accent-dim);
  }
  .poster-wrap img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .air-pill {
    position: absolute;
    right: 0.4rem;
    bottom: 0.4rem;
    font-size: 0.72rem;
    font-weight: 700;
    padding: 0.14rem 0.42rem;
    border-radius: 0.3rem;
    background: rgba(10, 12, 16, 0.84);
    color: #e8e8ea;
    border: 1px solid rgba(255, 255, 255, 0.12);
  }
  .poster-title {
    font-weight: 700;
    font-size: 0.88rem;
    line-height: 1.28;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .poster-sub { font-size: 0.76rem; color: var(--ari-muted); margin-top: 0.18rem; }
  .empty { color: var(--ari-muted); }

  @media (max-width: 600px) {
    .hero { padding: 1rem; }
    h1 { font-size: 1.3rem; }
    .poster-grid { grid-template-columns: repeat(auto-fill, minmax(7.6rem, 1fr)); gap: 0.75rem 0.6rem; }
  }
</style>
