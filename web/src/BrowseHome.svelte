<script>
  import { onMount } from 'svelte'
  import { latestAiredEpisode } from '@/modules/seasonal/grab/airing.js'
  import { parseAnimeSiteLink } from '@/modules/anime/animeLink.js'
  import { searchShows, resolveAnimeLink, fetchBrowseShows, fetchRecentReleases, fetchIndexStats, displayTitle } from './pipeline.js'
  import { isAdultMedia } from './webSettings.js'
  import { shortAge, timeAgo, formatShowType, extractGroupFromName } from './format.js'

  export let webState
  export let onPickShow
  export let adultConfirmed = false
  export let searchInputEl = null

  let shelf = 'trending'
  let shelfSeq = 0
  let browseShows = []
  let browseLoading = true
  let browseFailed = false
  let recent = []
  let recentSeq = 0
  let recentLoading = true
  let stats = null

  let query = ''
  let suggestions = []
  let searching = false
  let searchFailed = false
  let linkMatch = null
  let linkNotFound = null
  let open = false
  let activePick = -1
  let searchDoneFor = ''
  let pendingEnter = false
  let searchTimer = null
  let searchSeq = 0
  let brokenCovers = {}

  $: washCovers = browseShows.filter((s) => adultConfirmed || !isAdultMedia(s)).slice(0, 4).map((s) => s?.coverImage?.large || s?.coverImage?.medium).filter(Boolean)
  $: adultMode = webState?.app?.adult || 'hentai'

  async function loadShelf (kind, adult) {
    const seq = ++shelfSeq
    browseLoading = true
    browseFailed = false
    try {
      const list = await fetchBrowseShows(kind, { app: { adult } })
      if (seq !== shelfSeq) return
      browseShows = list
    } catch {
      if (seq !== shelfSeq) return
      browseShows = []
      browseFailed = true
    } finally {
      if (seq === shelfSeq) browseLoading = false
    }
  }

  async function loadRecent (adult) {
    const seq = ++recentSeq
    if (!recent.length) recentLoading = true
    try {
      const list = await fetchRecentReleases({ app: { adult } })
      if (seq !== recentSeq) return
      recent = list
    } catch {
      if (seq !== recentSeq) return
      recent = []
    } finally {
      if (seq === recentSeq) recentLoading = false
    }
  }

  $: loadShelf(shelf, adultMode)
  $: loadRecent(adultMode)

  onMount(() => {
    fetchIndexStats().then((s) => { stats = s })
  })

  async function executeLinkResolve (q, parsed) {
    const seq = ++searchSeq
    searching = true
    searchFailed = false
    linkMatch = null
    linkNotFound = null
    open = true
    try {
      const got = await resolveAnimeLink(q, webState)
      if (seq !== searchSeq || query.trim() !== q) return
      searchDoneFor = q
      if (got?.link?.anilistId) {
        const show = got.media || { id: got.link.anilistId }
        linkMatch = { show, link: got.link, episode: got.episode }
        if (pendingEnter) {
          pendingEnter = false
          open = false
          onPickShow(show, got.episode)
          return
        }
      } else {
        linkNotFound = parsed
        pendingEnter = false
      }
      open = true
    } catch {
      if (seq !== searchSeq || query.trim() !== q) return
      searchFailed = true
      searchDoneFor = q
      pendingEnter = false
      open = true
    } finally {
      if (seq === searchSeq) searching = false
    }
  }

  async function executeSearch (q) {
    const seq = ++searchSeq
    searching = true
    searchFailed = false
    linkMatch = null
    linkNotFound = null
    try {
      const res = await searchShows(q, webState)
      if (seq !== searchSeq || query.trim() !== q) return
      suggestions = res
      searchDoneFor = q
      if (pendingEnter) {
        pendingEnter = false
        if (res.length) {
          open = false
          onPickShow(res[0])
          return
        }
      }
      open = true
    } catch {
      if (seq !== searchSeq || query.trim() !== q) return
      suggestions = []
      searchDoneFor = q
      searchFailed = true
      pendingEnter = false
      open = true
    } finally {
      if (seq === searchSeq) searching = false
    }
  }

  function onInput () {
    clearTimeout(searchTimer)
    activePick = -1
    pendingEnter = false
    searchFailed = false
    linkMatch = null
    linkNotFound = null
    const q = query.trim()
    if (!q) {
      suggestions = []
      open = false
      searching = false
      searchDoneFor = ''
      return
    }
    const parsed = parseAnimeSiteLink(q)
    if (parsed) {
      suggestions = []
      if (parsed.anilistId) {
        open = true
        searching = false
        searchDoneFor = q
        return
      }
      executeLinkResolve(q, parsed)
      return
    }
    if (searchDoneFor !== q) suggestions = []
    searching = true
    searchTimer = setTimeout(() => executeSearch(q), 240)
  }

  function onKeydown (e) {
    if (e.key === 'Escape') {
      open = false
      pendingEnter = false
      return
    }
    if (e.key === 'ArrowDown' && suggestions.length) {
      e.preventDefault()
      open = true
      activePick = (activePick + 1) % suggestions.length
      return
    }
    if (e.key === 'ArrowUp' && suggestions.length) {
      e.preventDefault()
      open = true
      activePick = activePick <= 0 ? suggestions.length - 1 : activePick - 1
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const q = query.trim()
      if (!q) return
      const parsed = parseAnimeSiteLink(q)
      if (parsed) {
        if (parsed.anilistId) {
          open = false
          onPickShow({ id: parsed.anilistId }, parsed.episode)
          return
        }
        if (linkMatch && searchDoneFor === q) {
          open = false
          onPickShow(linkMatch.show, linkMatch.episode)
          return
        }
        pendingEnter = true
        if (!searching) executeLinkResolve(q, parsed)
        return
      }
      if (searchDoneFor === q && suggestions.length) {
        open = false
        onPickShow(suggestions[activePick >= 0 ? activePick : 0])
      } else {
        clearTimeout(searchTimer)
        pendingEnter = true
        executeSearch(q)
      }
    }
  }

  function onDocClick (e) {
    if (!e.target?.closest?.('.hero-search') && !e.target?.closest?.('.ctx-layer')) open = false
  }

  function cardMeta (show) {
    if (show.status === 'RELEASING') {
      const ep = latestAiredEpisode(show)
      if (ep) return `Episode ${ep} is out`
      return 'Airing'
    }
    const parts = []
    if (show.seasonYear) parts.push(String(show.seasonYear))
    if (show.episodes) parts.push(`${show.episodes} ${show.episodes === 1 ? 'episode' : 'episodes'}`)
    else if (show.format) parts.push(formatShowType(show.format))
    return parts.join(', ')
  }

  function suggestionMeta (show) {
    const parts = []
    if (show.format) parts.push(formatShowType(show.format))
    if (show.seasonYear) parts.push(String(show.seasonYear))
    if (show.episodes) parts.push(`${show.episodes} ${show.episodes === 1 ? 'episode' : 'episodes'}`)
    return parts.join(', ')
  }

  function markBroken (id) {
    brokenCovers = { ...brokenCovers, [id]: true }
  }

  function initialOf (title) {
    return String(title || '?').trim().charAt(0).toUpperCase() || '?'
  }

  function handleNavClick (e, show, ep = null) {
    if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      e.preventDefault()
      open = false
      onPickShow(show, ep)
    }
  }

  $: directLink = parseAnimeSiteLink(query)
</script>

<svelte:document on:click={onDocClick} />

{#if washCovers.length}
  <div class='landing-wash' aria-hidden='true'>
    {#each washCovers as src}
      <img {src} alt='' />
    {/each}
  </div>
{/if}

<section class='landing-hero'>
  <h1>Find the best release of any anime episode</h1>

  <div class='hero-search'>
    <svg class='search-ic' viewBox='0 0 18 18' width='17' height='17' fill='none' stroke='currentColor' stroke-width='1.7' aria-hidden='true'>
      <circle cx='8' cy='8' r='5.4' /><path d='m12.2 12.2 3.5 3.5' stroke-linecap='round' />
    </svg>
    <input
      bind:this={searchInputEl}
      type='search'
      role='combobox'
      aria-expanded={open}
      aria-controls={open ? 'landing-suggestions' : undefined}
      aria-activedescendant={open && activePick >= 0 ? `landing-sug-${activePick}` : undefined}
      aria-autocomplete='list'
      placeholder='Search anime or paste AniList, MAL, AniDB, or Kitsu link…'
      bind:value={query}
      on:input={onInput}
      on:keydown={onKeydown}
      on:focus={() => { if (query.trim() && (suggestions.length || directLink || linkMatch || linkNotFound || searchDoneFor || searchFailed)) open = true }}
      aria-label='Search anime'
      autocomplete='off'
      spellcheck='false'
    />
    {#if searching}
      <span class='kbd-hint' aria-hidden='true'>…</span>
    {:else if !query}
      <kbd class='kbd-hint' aria-hidden='true'>/</kbd>
    {/if}

    {#if open}
      <ul id='landing-suggestions' class='sugg-list' role='listbox'>
        {#if directLink?.anilistId}
          <li role='presentation'>
            <a
              href='#/{directLink.anilistId}{directLink.episode ? `/${directLink.episode}` : ''}'
              role='option'
              aria-selected='true'
              class='sugg-item direct active'
              data-ctx-show={directLink.anilistId}
              data-ctx-ep={directLink.episode || undefined}
              data-ctx-title='AniList show #{directLink.anilistId}'
              on:click={(e) => handleNavClick(e, { id: directLink.anilistId }, directLink.episode)}
            >
              <span>Open AniList show #{directLink.anilistId}{directLink.episode ? ` — Episode ${directLink.episode}` : ''}</span>
            </a>
          </li>
        {:else if linkMatch}
          {@const matchedShow = linkMatch.show}
          {@const matchedTitle = matchedShow?.title ? displayTitle(matchedShow, webState) : `AniList show #${matchedShow.id}`}
          <li role='presentation'>
            <a
              href='#/{matchedShow.id}{linkMatch.episode ? `/${linkMatch.episode}` : ''}'
              role='option'
              aria-selected='true'
              class='sugg-item active'
              data-ctx-show={matchedShow.id}
              data-ctx-ep={linkMatch.episode || undefined}
              data-ctx-title={matchedTitle}
              on:click={(e) => handleNavClick(e, matchedShow, linkMatch.episode)}
            >
              {#if matchedShow.coverImage?.medium && !brokenCovers[matchedShow.id]}
                <img class='sugg-th' class:adult-blur={!adultConfirmed && isAdultMedia(matchedShow)} src={matchedShow.coverImage.medium} alt='' on:error={() => markBroken(matchedShow.id)} />
              {:else}
                <span class='sugg-th ph' style='background: {matchedShow.coverImage?.color || "#303138"}'>{initialOf(matchedTitle)}</span>
              {/if}
              <span class='sugg-tx'>
                <span class='sugg-title'>{matchedTitle}{#if isAdultMedia(matchedShow)} <span class='adult-pill'>18+</span>{/if}</span>
                <span class='sugg-meta'>Matched from {linkMatch.link.label}{linkMatch.episode ? ` · Episode ${linkMatch.episode}` : ''}{suggestionMeta(matchedShow) ? ` · ${suggestionMeta(matchedShow)}` : ''}</span>
              </span>
            </a>
          </li>
        {:else if directLink && searching}
          <li class='sugg-empty'>Matching {directLink.label} link via ani.zip…</li>
        {:else if linkNotFound}
          <li class='sugg-empty'>Couldn’t match that {linkNotFound.label} link to an AniList entry. Try searching by title.</li>
        {:else if searchFailed}
          <li class='sugg-empty'>
            Search isn’t answering right now. Try again in a moment.
          </li>
        {:else if suggestions.length}
          {#each suggestions as show, i (show.id)}
            {@const title = displayTitle(show, webState)}
            <li role='presentation'>
              <a
                id='landing-sug-{i}'
                href='#/{show.id}'
                role='option'
                aria-selected={i === activePick}
                class='sugg-item'
                class:active={i === activePick}
                data-ctx-show={show.id}
                data-ctx-title={title}
                on:click={(e) => handleNavClick(e, show)}
              >
                {#if show.coverImage?.medium && !brokenCovers[show.id]}
                  <img class='sugg-th' class:adult-blur={!adultConfirmed && isAdultMedia(show)} src={show.coverImage.medium} alt='' on:error={() => markBroken(show.id)} />
                {:else}
                  <span class='sugg-th ph' style='background: {show.coverImage?.color || "#303138"}'>{initialOf(title)}</span>
                {/if}
                <span class='sugg-tx'>
                  <span class='sugg-title'>{title}{#if isAdultMedia(show)} <span class='adult-pill'>18+</span>{/if}</span>
                  <span class='sugg-meta'>{suggestionMeta(show)}</span>
                </span>
              </a>
            </li>
          {/each}
        {:else if searching && !suggestions.length}
          <li class='sugg-empty'>Searching…</li>
        {:else if !searching && searchDoneFor}
          <li class='sugg-empty'>
            No anime titled “{searchDoneFor}”. Check the spelling, or paste a link from AniList, MAL, AniDB, or Kitsu.
          </li>
        {/if}
      </ul>
    {/if}
  </div>

  {#if stats}
    <p class='coverage'>
      Covering {stats.shows.toLocaleString()} shows and {stats.deliveredEpisodes.toLocaleString()} verified episodes{#if stats.top1kDelivered != null}, including {stats.top1kDelivered.toFixed(1)}% of the 1,000 most popular{/if}.{#if stats.updatedAt}{' '}Updated {timeAgo(stats.updatedAt)}.{/if}
    </p>
  {/if}
</section>

{#if recentLoading || recent.length}
  <section class='section'>
    <div class='sec-head'>
      <h2>Recently indexed</h2>
    </div>
    {#if recentLoading}
      <div class='recent-grid'>
        {#each Array(8) as _}
          <div class='recent-row skel' aria-hidden='true'></div>
        {/each}
      </div>
    {:else}
      <div class='recent-grid'>
        {#each recent as item (`${item.anilistId}:${item.episode}`)}
          {@const title = item.media ? displayTitle(item.media, webState) : `AniList #${item.anilistId}`}
          {@const grp = extractGroupFromName(item.name)}
          {@const age = shortAge(item.at)}
          <a
            href='#/{item.anilistId}/{item.episode}'
            class='recent-row'
            data-ctx-show={item.anilistId}
            data-ctx-ep={item.episode}
            data-ctx-title={title}
            on:click={(e) => handleNavClick(e, item.media || { id: item.anilistId }, item.episode)}
          >
            {#if item.media?.coverImage?.medium && !brokenCovers[item.anilistId]}
              <img class='recent-th' class:adult-blur={!adultConfirmed && isAdultMedia(item.media)} src={item.media.coverImage.medium} alt='' loading='lazy' on:error={() => markBroken(item.anilistId)} />
            {:else}
              <span class='recent-th ph' style='background: {item.media?.coverImage?.color || "#303138"}'>{initialOf(title)}</span>
            {/if}
            <span class='recent-info'>
              <span class='recent-title' {title}>{title}{#if isAdultMedia(item.media)} <span class='adult-pill'>18+</span>{/if}</span>
              <span class='recent-sub'>
                <span class='recent-ep'>Episode {item.episode}</span>
                {#if grp}<span class='recent-grp'>{grp}</span>{/if}
                {#if age}<span class='recent-age'>{age}</span>{/if}
              </span>
            </span>
          </a>
        {/each}
      </div>
    {/if}
  </section>
{/if}

<section class='section'>
  <div class='sec-head'>
    <h2>Browse anime</h2>
    <div class='shelf-switch' role='group' aria-label='Browse category'>
      <button type='button' aria-pressed={shelf === 'trending'} class:active={shelf === 'trending'} on:click={() => { shelf = 'trending' }}>Trending</button>
      <button type='button' aria-pressed={shelf === 'airing'} class:active={shelf === 'airing'} on:click={() => { shelf = 'airing' }}>Airing now</button>
      <button type='button' aria-pressed={shelf === 'popular'} class:active={shelf === 'popular'} on:click={() => { shelf = 'popular' }}>Popular</button>
    </div>
  </div>

  {#if browseLoading}
    <div class='poster-grid'>
      {#each Array(12) as _}
        <div class='poster-skel' aria-hidden='true'></div>
      {/each}
    </div>
  {:else if browseShows.length}
    <div class='poster-grid'>
      {#each browseShows as show (show.id)}
        {@const title = displayTitle(show, webState)}
        <a
          href='#/{show.id}'
          class='poster-card'
          data-ctx-show={show.id}
          data-ctx-title={title}
          on:click={(e) => handleNavClick(e, show)}
        >
          <span class='poster-art' style='background: {show.coverImage?.color || "#26272c"}'>
            {#if (show.coverImage?.large || show.coverImage?.medium) && !brokenCovers[show.id]}
              <img class:adult-blur={!adultConfirmed && isAdultMedia(show)} src={show.coverImage.large || show.coverImage.medium} alt='' loading='lazy' on:error={() => markBroken(show.id)} />
            {:else}
              <span class='poster-init'>{initialOf(title)}</span>
            {/if}
            {#if isAdultMedia(show)}
              <span class='poster-adult-tag'>18+</span>
            {/if}
          </span>
          <span class='poster-title'>{title}</span>
          <span class='poster-meta'>{cardMeta(show)}</span>
        </a>
      {/each}
    </div>
  {:else if browseFailed}
    <p class='empty'>
      Could not load the anime list right now.
      <button type='button' class='retry-link' on:click={() => loadShelf(shelf, adultMode)}>Try again</button>
    </p>
  {:else}
    <p class='empty'>No titles available in this category right now.</p>
  {/if}
</section>

<style>
  .landing-wash {
    position: absolute;
    top: 0;
    left: 50%;
    transform: translateX(-50%);
    width: 100vw;
    height: 360px;
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    overflow: hidden;
    pointer-events: none;
    z-index: 0;
    opacity: 0.24;
    filter: blur(42px) saturate(1.15);
    mask-image: linear-gradient(to bottom, #000 0%, rgba(0, 0, 0, 0.5) 55%, transparent 100%);
    -webkit-mask-image: linear-gradient(to bottom, #000 0%, rgba(0, 0, 0, 0.5) 55%, transparent 100%);
  }
  .landing-wash img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .landing-hero {
    position: relative;
    z-index: 2;
    padding: 36px 0 34px;
    max-width: 740px;
  }
  h1 {
    margin: 0 0 18px;
    font-size: 32px;
    font-weight: 700;
    letter-spacing: -0.025em;
    line-height: 1.15;
    color: var(--ink);
  }

  .hero-search {
    position: relative;
    display: flex;
    align-items: center;
    max-width: 680px;
  }
  .search-ic {
    position: absolute;
    left: 14px;
    color: var(--ink-3);
    pointer-events: none;
  }
  .hero-search input {
    width: 100%;
    height: 46px;
    padding: 0 42px 0 42px;
    border: 0;
    border-radius: 12px;
    background: var(--raise);
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
    color: var(--ink);
    font: inherit;
    font-size: 15.5px;
  }
  .hero-search input::placeholder { color: var(--ink-3); }
  .hero-search input:focus {
    outline: 2px solid rgba(255, 255, 255, 0.45);
    outline-offset: 1px;
    background: var(--raise-2);
  }
  .kbd-hint {
    position: absolute;
    right: 12px;
    padding: 2px 7px;
    border-radius: 6px;
    background: rgba(255, 255, 255, 0.07);
    color: var(--ink-3);
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    pointer-events: none;
  }

  .sugg-list {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    right: 0;
    z-index: 40;
    margin: 0;
    padding: 6px;
    list-style: none;
    max-height: 420px;
    overflow: auto;
    border-radius: 12px;
    background: #2b2c32;
    box-shadow: 0 16px 42px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.09);
  }
  .sugg-item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 7px 9px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--ink);
    font: inherit;
    text-align: left;
    text-decoration: none;
    cursor: pointer;
  }
  .sugg-item:hover,
  .sugg-item.active {
    background: rgba(255, 255, 255, 0.09);
  }
  .sugg-item.direct {
    padding: 10px 12px;
    font-weight: 600;
  }
  .sugg-th {
    width: 30px;
    height: 42px;
    border-radius: 6px;
    object-fit: cover;
    flex: none;
  }
  .sugg-th.ph, .recent-th.ph {
    display: grid;
    place-items: center;
    font-weight: 700;
    font-size: 13px;
    color: rgba(255, 255, 255, 0.85);
  }
  .sugg-tx {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .sugg-title {
    font-size: 14.5px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sugg-meta {
    font-size: 12.5px;
    color: var(--ink-3);
  }
  .sugg-empty {
    padding: 12px;
    font-size: 13.5px;
    color: var(--ink-2);
  }

  .coverage {
    margin: 12px 0 0;
    font-size: 13.5px;
    color: var(--ink-3);
    line-height: 1.45;
  }

  .section {
    position: relative;
    z-index: 1;
    margin-bottom: 36px;
  }
  .sec-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 14px;
  }
  h2 {
    margin: 0;
    font-size: 19px;
    font-weight: 700;
    letter-spacing: -0.015em;
  }

  .recent-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
  }
  .recent-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px;
    border: 0;
    border-radius: 12px;
    background: transparent;
    color: var(--ink);
    font: inherit;
    text-align: left;
    text-decoration: none;
    cursor: pointer;
    min-width: 0;
    transition: background 100ms ease;
  }
  .recent-row:hover {
    background: var(--raise);
  }
  .recent-row:focus-visible,
  .poster-card:focus-visible,
  .shelf-switch button:focus-visible {
    outline: 2px solid rgba(255, 255, 255, 0.5);
    outline-offset: 2px;
  }
  .recent-row.skel {
    height: 66px;
    background: var(--raise);
    opacity: 0.45;
    cursor: default;
  }
  .recent-th {
    width: 36px;
    height: 50px;
    border-radius: 6px;
    object-fit: cover;
    flex: none;
    background: var(--raise);
  }
  .recent-info {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .recent-title {
    font-size: 14px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .recent-sub {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    color: var(--ink-3);
    min-width: 0;
  }
  .recent-ep {
    color: var(--ink-2);
    font-weight: 600;
    flex: none;
  }
  .recent-grp {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .recent-age {
    margin-left: auto;
    flex: none;
    font-variant-numeric: tabular-nums;
  }

  .shelf-switch {
    display: inline-flex;
    gap: 4px;
    padding: 3px;
    border-radius: 8px;
    background: var(--raise);
  }
  .shelf-switch button {
    height: 28px;
    padding: 0 11px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--ink-2);
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }
  .shelf-switch button:hover { color: var(--ink); }
  .shelf-switch button.active {
    background: rgba(255, 255, 255, 0.13);
    color: var(--ink);
  }

  .poster-grid {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 20px 14px;
  }
  .poster-skel {
    aspect-ratio: 2 / 3;
    border-radius: 12px;
    background: var(--raise);
    opacity: 0.45;
  }
  .poster-card {
    display: flex;
    flex-direction: column;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--ink);
    font: inherit;
    text-align: left;
    text-decoration: none;
    cursor: pointer;
    min-width: 0;
  }
  .poster-art {
    position: relative;
    width: 100%;
    aspect-ratio: 2 / 3;
    border-radius: 12px;
    overflow: hidden;
    display: grid;
    place-items: center;
    margin-bottom: 8px;
  }
  .poster-art img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    transition: opacity 120ms ease;
  }
  .poster-card:hover .poster-art img { opacity: 0.88; }
  .poster-init {
    font-size: 28px;
    font-weight: 700;
    color: rgba(255, 255, 255, 0.82);
  }
  .poster-title {
    font-size: 14px;
    font-weight: 600;
    line-height: 1.3;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .poster-meta {
    margin-top: 3px;
    font-size: 12.5px;
    color: var(--ink-3);
  }
  .adult-blur {
    filter: blur(8px);
    transform: scale(1.14);
  }
  .adult-pill {
    display: inline-block;
    vertical-align: middle;
    margin-left: 4px;
    padding: 1px 5px;
    border-radius: 4px;
    font-size: 10.5px;
    font-weight: 700;
    line-height: 1.3;
    background: rgba(248, 113, 113, 0.2);
    color: #fecaca;
  }
  .poster-adult-tag {
    position: absolute;
    top: 7px;
    right: 7px;
    padding: 2px 6px;
    border-radius: 5px;
    font-size: 11px;
    font-weight: 800;
    background: rgba(20, 21, 25, 0.82);
    color: #fecaca;
    border: 1px solid rgba(248, 113, 113, 0.35);
  }

  .empty {
    color: var(--ink-2);
    font-size: 14px;
  }
  .retry-link {
    border: 0;
    background: transparent;
    padding: 0 4px;
    color: var(--ink);
    font: inherit;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .retry-link:focus-visible { outline: 2px solid rgba(255, 255, 255, 0.5); outline-offset: 2px; border-radius: 4px; }

  @media (pointer: coarse) {
    .kbd-hint { display: none; }
  }
  @media (max-width: 1024px) {
    .recent-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .poster-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  }
  @media (max-width: 639px) {
    .landing-hero { padding: 20px 0 24px; }
    h1 { font-size: 25px; }
    .kbd-hint { display: none; }
    .recent-grid { grid-template-columns: 1fr; gap: 4px; }
    .recent-row:nth-child(n+7) { display: none; }
    .poster-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px 10px; }
  }
</style>
