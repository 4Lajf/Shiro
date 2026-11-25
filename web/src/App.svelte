<script>
  import { onMount } from 'svelte'
  import { RANK_RESOLUTIONS, RANK_SIZE_BANDS } from '@/modules/seasonal/grab/rankPrefs.js'
  import { latestAiredEpisode } from '@/modules/seasonal/grab/airing.js'
  import { releaseHostLabel, releasePageUrl } from '@/modules/seasonal/grab/modalView.js'
  import { POSSIBLY_INACCURATE_TITLE, possiblyInaccurateBadge, possiblyInaccurateWhy } from '@/modules/seasonal/grab/possiblyInaccurate.js'
  import { searchShows, fetchMedia, displayTitle, episodeReleases } from './pipeline.js'
  import { loadWebSettings, saveWebSettings, defaultWebState, customSettingsCount } from './webSettings.js'
  import { formatBytes, formatDateTime, timeAgo, copyToClipboard, parseDirectAnilistId, formatShowStatus, formatShowType } from './format.js'
  import ReleaseCard from './ReleaseCard.svelte'
  import BrowseHome from './BrowseHome.svelte'

  const RESOLUTIONS = RANK_RESOLUTIONS.map((value) => [value, value ? `${value}p` : 'Any'])
  const SIZE_OPTIONS = [
    ['', 'No size preference'],
    ...RANK_SIZE_BANDS.map((v) => [v, v === 'tiny' ? 'Tiny (< 300 MB)' : v === 'mini' ? 'Mini (< 500 MB)' : v === 'standard' ? 'Standard (<= 1.5 GB)' : 'Huge (> 1.5 GB)'])
  ]
  const NYAA_TRACKER = 'http://nyaa.tracker.wf:7777/announce'

  let webState = loadWebSettings()
  let groupsText = (webState.seasonal.groups || []).join(', ')
  let prefsOpen = false

  let query = ''
  let shows = []
  let searching = false
  let pickerOpen = false
  let activePick = -1

  let media = null
  let episode = 1
  let state = 'idle' // idle | loading | done | error
  let errorText = ''
  let lookingInfo = null
  let view = null
  let tab = 'main'
  let filterText = ''
  let epGridOpen = false
  let mirrorFor = null
  let runId = 0

  // Raw table sort
  let rawSortKey = 'seeders'
  let rawSortDesc = true
  let copiedRawHash = ''

  $: customCount = customSettingsCount(webState)
  $: airedMax = media ? Math.max(0, latestAiredEpisode(media) || 0) : 0
  $: maxEpisode = media ? Math.max(1, Number(media.episodes) || airedMax || 1) : 1
  $: list = view?.list
  $: tabs = list
    ? [
        { id: 'main', label: 'Recommended', rows: [...(list.results || []), ...(list.unmeasuredResults || [])] },
        { id: 'usenet', label: 'Usenet', rows: list.usenetResults || [] },
        { id: 'private', label: 'Private', rows: list.privateResults || [] },
        { id: 'foreign', label: 'Other language', rows: list.foreignResults || [] },
        { id: 'possible', label: POSSIBLY_INACCURATE_TITLE, rows: list.possibleResults || [] },
        { id: 'dead', label: 'Unseeded', rows: list.deadResults || [] },
        { id: 'raw', label: 'All releases', rows: list.rawResults || [] }
      ].filter((t) => t.id === 'main' || t.rows.length)
    : []
  $: if (tabs.length && !tabs.some((t) => t.id === tab)) tab = 'main'

  $: filterNorm = filterText.trim().toLowerCase()
  function matchesFilter (row) {
    if (!filterNorm) return true
    const hay = `${row.title || ''} ${row.served?.displayName || ''} ${row.served?.groupName || ''} ${(row.served?.terms || []).map((t) => t.text).join(' ')} ${(row.served?.labels || []).map((l) => l.text).join(' ')}`.toLowerCase()
    return filterNorm.split(/\s+/).every((part) => hay.includes(part))
  }

  $: filteredResults = (list?.results || []).filter(matchesFilter)
  $: filteredUnmeasured = (list?.unmeasuredResults || []).filter(matchesFilter)
  $: filteredUsenet = (list?.usenetResults || []).filter(matchesFilter)
  $: filteredPrivate = (list?.privateResults || []).filter(matchesFilter)
  $: filteredForeign = (list?.foreignResults || []).filter(matchesFilter)
  $: filteredPossible = (list?.possibleResults || []).filter(matchesFilter)
  $: filteredDead = (list?.deadResults || []).filter(matchesFilter)
  $: sortedRaw = [...(list?.rawResults || []).filter(matchesFilter)].sort((a, b) => {
    const dir = rawSortDesc ? -1 : 1
    if (rawSortKey === 'source') return dir * releaseHostLabel(a).localeCompare(releaseHostLabel(b))
    if (rawSortKey === 'name') return dir * String(a.title || '').localeCompare(String(b.title || ''))
    if (rawSortKey === 'date') return dir * ((a.date?.getTime?.() || 0) - (b.date?.getTime?.() || 0))
    return dir * ((Number(a[rawSortKey]) || -1) - (Number(b[rawSortKey]) || -1))
  })

  // Episode picker pills (windowed cleanly for very long shows like One Piece)
  $: epWindow = (() => {
    if (maxEpisode <= 60) return { start: 1, end: maxEpisode }
    const half = 25
    let start = Math.max(1, episode - half)
    let end = Math.min(maxEpisode, start + 50)
    start = Math.max(1, end - 50)
    return { start, end }
  })()
  $: epNumbers = Array.from({ length: epWindow.end - epWindow.start + 1 }, (_, i) => epWindow.start + i)

  $: altTitle = (() => {
    if (!media?.title) return ''
    const primary = displayTitle(media, webState)
    const other = webState.app.titleLang === 'romaji' ? media.title.english : media.title.romaji
    return other && other !== primary ? other : ''
  })()

  function sortRaw (key) {
    if (rawSortKey === key) rawSortDesc = !rawSortDesc
    else { rawSortKey = key; rawSortDesc = key !== 'name' && key !== 'source' }
  }

  let searchTimer = null
  function onQuery () {
    clearTimeout(searchTimer)
    activePick = -1
    const q = query.trim()
    if (!q) {
      shows = []
      pickerOpen = false
      searching = false
      return
    }
    const directId = parseDirectAnilistId(q)
    if (directId) {
      shows = []
      pickerOpen = false
      searching = false
      return
    }
    searching = true
    searchTimer = setTimeout(async () => {
      try {
        shows = await searchShows(q, webState)
        pickerOpen = shows.length > 0
      } catch {
        shows = []
        pickerOpen = false
      } finally {
        searching = false
      }
    }, 260)
  }

  function onSearchKeydown (e) {
    if (e.key === 'Escape') {
      pickerOpen = false
      return
    }
    if (e.key === 'ArrowDown' && shows.length) {
      e.preventDefault()
      pickerOpen = true
      activePick = (activePick + 1) % shows.length
      return
    }
    if (e.key === 'ArrowUp' && shows.length) {
      e.preventDefault()
      pickerOpen = true
      activePick = activePick <= 0 ? shows.length - 1 : activePick - 1
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const directId = parseDirectAnilistId(query)
      if (directId) {
        pick({ id: directId })
        return
      }
      if (pickerOpen && shows.length) {
        pick(shows[activePick >= 0 ? activePick : 0])
      }
    }
  }

  function goHome () {
    runId++
    media = null
    view = null
    state = 'idle'
    errorText = ''
    lookingInfo = null
    filterText = ''
    query = ''
    shows = []
    pickerOpen = false
    epGridOpen = false
    if (location.hash) history.pushState(null, '', location.pathname + location.search)
  }

  async function pick (show, ep = null) {
    pickerOpen = false
    activePick = -1
    filterText = ''
    lookingInfo = null
    state = 'loading'
    errorText = ''
    try {
      media = await fetchMedia(show.id)
      if (!media) throw new Error('AniList has no anime with that ID.')
      query = displayTitle(media, webState)
      const defaultEp = Math.max(1, latestAiredEpisode(media) || 1)
      episode = ep != null ? Math.max(1, Number(ep) || 1) : defaultEp
      await run()
    } catch (e) {
      state = 'error'
      errorText = String(e?.message || e)
    }
  }

  async function run ({ fresh = false } = {}) {
    if (!media) return
    const id = ++runId
    state = 'loading'
    lookingInfo = null
    errorText = ''
    const targetHash = `#/${media.id}/${episode}`
    if (location.hash !== targetHash) location.hash = targetHash
    try {
      const got = await episodeReleases(media, episode, webState, {
        fresh,
        stillWanted: () => id === runId,
        onLooking: (info) => { if (id === runId) lookingInfo = info }
      })
      if (id !== runId) return
      view = got
      lookingInfo = null
      state = 'done'
    } catch (e) {
      if (id !== runId) return
      lookingInfo = null
      state = 'error'
      errorText = String(e?.message || e)
    }
  }

  function selectEpisode (n) {
    const next = Math.min(maxEpisode, Math.max(1, Math.floor(Number(n) || 1)))
    if (next !== episode) {
      episode = next
      run()
    }
  }

  function updatePrefs (patchSeasonal = {}, patchApp = {}) {
    webState = {
      seasonal: { ...webState.seasonal, ...patchSeasonal },
      app: { ...webState.app, ...patchApp }
    }
    saveWebSettings(webState)
    if (media && Object.keys(patchApp).includes('titleLang')) {
      query = displayTitle(media, webState)
    }
    if (media) run()
  }

  function onGroupsChange () {
    const groups = groupsText.split(',').map((g) => g.trim()).filter(Boolean)
    updatePrefs({ groups })
  }

  function resetPrefs () {
    webState = defaultWebState()
    groupsText = (webState.seasonal.groups || []).join(', ')
    saveWebSettings(webState)
    if (media) {
      query = displayTitle(media, webState)
      run()
    }
  }

  function magnetOf (row) {
    return /^[0-9a-f]{40}$/i.test(String(row?.hash || ''))
      ? `magnet:?xt=urn:btih:${row.hash}&dn=${encodeURIComponent(row.title || '')}&tr=${encodeURIComponent(NYAA_TRACKER)}`
      : ''
  }

  async function copyRawMagnet (row) {
    const m = magnetOf(row)
    if (m && await copyToClipboard(m)) {
      copiedRawHash = row.hash
      setTimeout(() => { if (copiedRawHash === row.hash) copiedRawHash = '' }, 1600)
    }
  }

  function fromHash () {
    const m = /^#\/(\d+)(?:\/(\d+))?/.exec(location.hash)
    if (!m) {
      if (media) goHome()
      return
    }
    const id = Number(m[1])
    const ep = m[2] ? Number(m[2]) : null
    if (media?.id === id && (ep == null || ep === episode)) return
    pick({ id }, ep)
  }

  function onDocClick (e) {
    if (!e.target?.closest?.('.picker')) pickerOpen = false
  }

  onMount(() => {
    fromHash()
    window.addEventListener('hashchange', fromHash)
    document.addEventListener('click', onDocClick)
    return () => {
      window.removeEventListener('hashchange', fromHash)
      document.removeEventListener('click', onDocClick)
    }
  })
</script>

<div class='shell'>
  <header class='topbar'>
    <div class='topbar-inner'>
      <button type='button' class='brand' on:click={goHome} title='Back to browse'>
        <svg class='brand-mark' viewBox='0 0 32 32' aria-hidden='true'>
          <rect width='32' height='32' rx='8' fill='#181c24' />
          <path d='M8 10h16v3H8zm0 5.5h11v3H8zm0 5.5h14v3H8z' fill='#60a5fa' />
          <circle cx='23.5' cy='17' r='2.6' fill='#4ade80' />
        </svg>
        <span class='brand-name'>Anime Release Index</span>
      </button>

      <div class='picker'>
        <input
          class='search-input'
          type='search'
          placeholder='Search anime title or paste AniList ID / URL…'
          bind:value={query}
          on:input={onQuery}
          on:keydown={onSearchKeydown}
          on:focus={() => { pickerOpen = shows.length > 0 }}
          aria-label='Search anime'
          autocomplete='off'
          spellcheck='false'
        />
        {#if searching}
          <span class='search-spin' aria-hidden='true'>…</span>
        {/if}
        {#if pickerOpen}
          <ul class='shows' role='listbox'>
            {#each shows as show, idx (show.id)}
              <li
                role='option'
                aria-selected={idx === activePick}
                class:active={idx === activePick}
                on:mousedown|preventDefault={() => pick(show)}
              >
                {#if show.coverImage?.medium}<img src={show.coverImage.medium} alt='' />{/if}
                <span class='show-title'>{displayTitle(show, webState)}</span>
                <span class='show-facts'>
                  {formatShowType(show.format) || '–'} · {show.seasonYear || '–'} · {show.episodes ?? '–'} ep
                </span>
              </li>
            {/each}
          </ul>
        {/if}
      </div>

      <button
        type='button'
        class='prefs-btn'
        class:open={prefsOpen}
        on:click={() => { prefsOpen = !prefsOpen }}
        aria-expanded={prefsOpen}
      >
        Preferences{#if customCount}<span class='prefs-badge'>{customCount}</span>{/if}
      </button>
    </div>

    {#if prefsOpen}
      <div class='prefs-drawer'>
        <div class='prefs-grid'>
          <label class='field'>
            <span>Preferred resolution</span>
            <select value={webState.seasonal.resolution ?? '1080'} on:change={(e) => updatePrefs({ resolution: e.currentTarget.value })}>
              {#each RESOLUTIONS as [value, label]}<option {value}>{label}</option>{/each}
            </select>
          </label>

          <label class='field'>
            <span>Size preference</span>
            <select value={webState.seasonal.autoGrabSize ?? 'standard'} on:change={(e) => updatePrefs({ autoGrabSize: e.currentTarget.value })}>
              {#each SIZE_OPTIONS as [value, label]}<option {value}>{label}</option>{/each}
            </select>
          </label>

          <label class='field'>
            <span>Title language</span>
            <select value={webState.app.titleLang} on:change={(e) => updatePrefs({}, { titleLang: e.currentTarget.value })}>
              <option value='romaji'>Romaji</option>
              <option value='english'>English</option>
            </select>
          </label>

          <label class='field wide'>
            <span>Preferred groups (comma separated)</span>
            <input type='text' bind:value={groupsText} on:change={onGroupsChange} placeholder='SubsPlease, Erai-raws, ASW' />
          </label>

          <label class='toggle-field'>
            <input type='checkbox' checked={webState.app.preferDubs} on:change={(e) => updatePrefs({}, { preferDubs: e.currentTarget.checked })} />
            <span>Prefer English dubs</span>
          </label>

          <label class='toggle-field'>
            <input type='checkbox' checked={webState.app.adult === 'hentai'} on:change={(e) => updatePrefs({}, { adult: e.currentTarget.checked ? 'hentai' : 'none' })} />
            <span>Include adult / NSFW releases</span>
          </label>
        </div>
        <div class='prefs-foot'>
          <span class='prefs-note'>Ranking runs locally in your browser from the episode's complete index list.</span>
          {#if customCount}
            <button type='button' class='reset-btn' on:click={resetPrefs}>Reset defaults</button>
          {/if}
        </div>
      </div>
    {/if}
  </header>

  <main data-state={state} data-status={view?.status || ''}>
    {#if !media && state === 'idle'}
      <BrowseHome {webState} onPickShow={pick} />
    {:else}
      {#if media}
        <section class='show-banner'>
          {#if media.bannerImage}
            <div class='banner-art' style='background-image: url({media.bannerImage})'></div>
          {/if}
          <div class='banner-inner'>
            {#if media.coverImage?.large || media.coverImage?.medium}
              <img class='show-cover' src={media.coverImage.large || media.coverImage.medium} alt='' />
            {/if}
            <div class='show-info'>
              <div class='show-crumb'>
                <button type='button' class='back-link' on:click={goHome}>← Browse</button>
                {#if formatShowStatus(media.status)}
                  <span class='pill status-{String(media.status || "").toLowerCase()}'>{formatShowStatus(media.status)}</span>
                {/if}
                {#if media.format}<span class='pill'>{formatShowType(media.format)}</span>{/if}
                {#if media.seasonYear}<span class='pill'>{media.seasonYear}</span>{/if}
                {#if media.episodes}<span class='pill'>{media.episodes} episodes</span>{/if}
              </div>
              <h1>{displayTitle(media, webState)}</h1>
              {#if altTitle}<p class='alt-title'>{altTitle}</p>{/if}
              <div class='ext-links'>
                <a href='https://anilist.co/anime/{media.id}' target='_blank' rel='noopener noreferrer'>AniList ↗</a>
                {#if media.idMal}
                  <a href='https://myanimelist.net/anime/{media.idMal}' target='_blank' rel='noopener noreferrer'>MyAnimeList ↗</a>
                {/if}
              </div>
            </div>
          </div>
        </section>

        <section class='ep-toolbar'>
          <div class='ep-nav' aria-label='Episode selector'>
            <button type='button' class='step-btn' on:click={() => selectEpisode(episode - 1)} disabled={episode <= 1} aria-label='Previous episode'>‹</button>
            <label class='ep-input-wrap'>
              <span>Ep</span>
              <input
                type='number'
                min='1'
                max={maxEpisode}
                bind:value={episode}
                on:change={() => selectEpisode(episode)}
                aria-label='Episode number'
              />
              <span class='ep-of'>/ {maxEpisode}</span>
            </label>
            <button type='button' class='step-btn' on:click={() => selectEpisode(episode + 1)} disabled={episode >= maxEpisode} aria-label='Next episode'>›</button>
            {#if maxEpisode > 1}
              <button type='button' class='grid-toggle' class:active={epGridOpen} on:click={() => { epGridOpen = !epGridOpen }}>
                Episodes {epGridOpen ? '▴' : '▾'}
              </button>
            {/if}
          </div>

          <div class='ep-controls'>
            <input
              class='filter-input'
              type='search'
              bind:value={filterText}
              placeholder='Filter releases…'
              aria-label='Filter releases'
            />
            <select
              class='res-select'
              value={webState.seasonal.resolution ?? '1080'}
              on:change={(e) => updatePrefs({ resolution: e.currentTarget.value })}
              aria-label='Preferred resolution'
            >
              {#each RESOLUTIONS as [value, label]}<option {value}>{label}</option>{/each}
            </select>
            <button type='button' class='refresh-btn' on:click={() => run({ fresh: true })} disabled={state === 'loading'} title='Refresh episode list'>
              ↻
            </button>
          </div>
        </section>

        {#if epGridOpen && maxEpisode > 1}
          <div class='ep-grid-wrap'>
            {#if maxEpisode > 60}
              <div class='ep-range-note'>
                Showing episodes {epWindow.start}–{epWindow.end} of {maxEpisode}
                {#if epWindow.start > 1}
                  <button type='button' class='range-jump' on:click={() => selectEpisode(Math.max(1, epWindow.start - 25))}>Earlier</button>
                {/if}
                {#if epWindow.end < maxEpisode}
                  <button type='button' class='range-jump' on:click={() => selectEpisode(Math.min(maxEpisode, epWindow.end + 25))}>Later</button>
                {/if}
              </div>
            {/if}
            <div class='ep-grid'>
              {#each epNumbers as epNum}
                <button
                  type='button'
                  class='ep-pill'
                  class:current={epNum === episode}
                  class:unaired={airedMax > 0 && epNum > airedMax}
                  on:click={() => selectEpisode(epNum)}
                >{epNum}</button>
              {/each}
            </div>
          </div>
        {/if}
      {/if}

      {#if state === 'loading'}
        <div class='loading-box' role='status'>
          <p class='note'>Loading releases…</p>
          {#if lookingInfo}
            <p class='note'>{lookingInfo.line}</p>
            {#if lookingInfo.queueLine}<p class='note'>{lookingInfo.queueLine}</p>{/if}
          {/if}
        </div>
      {:else if state === 'error'}
        <p class='note bad'>{errorText}</p>
      {:else if state === 'done' && view}
        {#if view.status !== 'ok' && view.status !== 'none'}
          <p class='note bad'>{view.message || 'The release list is unavailable right now. Try again later.'}</p>
        {/if}

        {#if tabs.length > 1}
          <div class='tabs' role='tablist'>
            {#each tabs as t (t.id)}
              <button
                type='button'
                role='tab'
                data-tab={t.id}
                class:active={tab === t.id}
                aria-selected={tab === t.id}
                on:click={() => { tab = t.id }}
              >
                {t.label} <span class='count'>{t.rows.length}</span>
              </button>
            {/each}
          </div>
        {/if}

        {#if list?.resolution?.relaxed && tab === 'main' && list.results.length}
          <div class='info-banner'>
            {list.resolution.matched ? `Only ${list.resolution.matched}` : 'No'} release{list.resolution.matched === 1 ? '' : 's'} at {list.resolution.wanted}p — showing all resolutions with {list.resolution.wanted}p first.
          </div>
        {/if}

        {#if tab === 'main' && list?.hiddenRevisions > 0}
          <p class='tiny-note'>
            {list.hiddenRevisions} older revision{list.hiddenRevisions === 1 ? '' : 's'} from the same group{list.hiddenRevisions === 1 ? '' : 's'} hidden (switch to <strong>All releases</strong> to see every upload).
          </p>
        {/if}

        <section class='list' data-tab={tab}>
          {#if tab === 'main'}
            <div data-group='results'>
              {#each filteredResults as result (result.key || result.hash || result.title)}
                <ReleaseCard {result} {episode} onMirrors={(r) => { mirrorFor = r }} />
              {:else}
                {#if filterNorm && (list?.results?.length || 0) > 0}
                  <p class='note'>No recommended releases match "{filterText}".</p>
                {:else if view.status === 'ok' || view.status === 'none'}
                  <p class='note'>No recommended releases found for episode {episode}.</p>
                {/if}
              {/each}
            </div>
            {#if filteredUnmeasured.length}
              <h3 class='sub-heading'>Seeders not confirmed</h3>
              <div data-group='unmeasuredResults'>
                {#each filteredUnmeasured as result (result.key || result.hash || result.title)}
                  <ReleaseCard {result} {episode} seedersUnknown onMirrors={(r) => { mirrorFor = r }} />
                {/each}
              </div>
            {/if}
          {:else if tab === 'usenet'}
            <p class='section-note'>Usenet posts require your own NNTP provider and indexer key (such as ameNZB) to download.</p>
            <div data-group='usenetResults'>
              {#each filteredUsenet as result (result.key || result.guid || result.title)}
                <ReleaseCard {result} {episode} />
              {/each}
            </div>
          {:else if tab === 'private'}
            <p class='section-note'>Only seen on private trackers. Listed for reference — no public download link is available.</p>
            <div data-group='privateResults'>
              {#each filteredPrivate as result (result.key || result.hash || result.title)}
                <ReleaseCard {result} {episode} isPrivate reason={{ badge: result.privateTracker, cls: 'chip-neutral' }} />
              {/each}
            </div>
          {:else if tab === 'foreign'}
            <div data-group='foreignResults'>
              {#each filteredForeign as result (result.key || result.hash || result.title)}
                <ReleaseCard {result} {episode} reason={{ badge: result.languageLabel || 'Not English' }} onMirrors={(r) => { mirrorFor = r }} />
              {/each}
            </div>
          {:else if tab === 'possible'}
            <p class='section-note'>These releases could not be verified as episode {episode}. Check the filename before downloading.</p>
            <div data-group='possibleResults'>
              {#each filteredPossible as result (result.key || result.hash || result.title)}
                <ReleaseCard
                  {result}
                  {episode}
                  reason={{ badge: possiblyInaccurateBadge(result.rejectReason), why: possiblyInaccurateWhy(result.rejectReason, result.uncertainties) }}
                  onMirrors={(r) => { mirrorFor = r }}
                />
              {/each}
            </div>
          {:else if tab === 'dead'}
            <p class='section-note'>Recorded with 0 active seeders at last check.</p>
            <div data-group='deadResults'>
              {#each filteredDead as result (result.key || result.hash || result.title)}
                <ReleaseCard {result} {episode} onMirrors={(r) => { mirrorFor = r }} />
              {/each}
            </div>
          {:else if tab === 'raw'}
            <div class='raw-wrap'>
              <table class='raw-table'>
                <thead>
                  <tr>
                    <th><button type='button' on:click={() => sortRaw('source')}>Source {rawSortKey === 'source' ? (rawSortDesc ? '▾' : '▴') : ''}</button></th>
                    <th><button type='button' on:click={() => sortRaw('name')}>Release name {rawSortKey === 'name' ? (rawSortDesc ? '▾' : '▴') : ''}</button></th>
                    <th class='num'><button type='button' on:click={() => sortRaw('size')}>Size {rawSortKey === 'size' ? (rawSortDesc ? '▾' : '▴') : ''}</button></th>
                    <th class='num'><button type='button' on:click={() => sortRaw('date')}>Uploaded {rawSortKey === 'date' ? (rawSortDesc ? '▾' : '▴') : ''}</button></th>
                    <th class='num'><button type='button' on:click={() => sortRaw('seeders')}>Seeds {rawSortKey === 'seeders' ? (rawSortDesc ? '▾' : '▴') : ''}</button></th>
                    <th class='num'><button type='button' on:click={() => sortRaw('downloads')}>DL {rawSortKey === 'downloads' ? (rawSortDesc ? '▾' : '▴') : ''}</button></th>
                    <th class='num'>Links</th>
                  </tr>
                </thead>
                <tbody>
                  {#each sortedRaw as row (row.key || row.hash || row.title)}
                    {@const m = magnetOf(row)}
                    {@const p = releasePageUrl(row)}
                    <tr class:dead={row.seeders === 0}>
                      <td class='src-col'>{releaseHostLabel(row) || '–'}</td>
                      <td class='name-col' title={row.title}>{row.title}</td>
                      <td class='num'>{formatBytes(row.size)}</td>
                      <td class='num' title={row.dateKnown !== false ? formatDateTime(row.date) : ''}>{row.dateKnown !== false ? timeAgo(row.date) : '–'}</td>
                      <td class='num seed-col'>{row.seeders ?? '–'}</td>
                      <td class='num'>{row.downloads ?? '–'}</td>
                      <td class='num link-col'>
                        {#if m}
                          <button type='button' class='mini-link' on:click={() => copyRawMagnet(row)}>{copiedRawHash === row.hash ? 'Copied' : 'Copy'}</button>
                          <a class='mini-link' href={m}>Magnet</a>
                        {/if}
                        {#if p}<a class='mini-link' href={p} target='_blank' rel='noopener noreferrer'>Page</a>{/if}
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
        </section>
      {/if}
    {/if}
  </main>

  <footer class='site-footer'>
    <div class='footer-inner'>
      <span>
        Want automatic seasonal downloads, local library tracking, and built-in playback?
        Try <a href='https://github.com/4Lajf/Shiru' target='_blank' rel='noopener noreferrer'>Shiru</a> — powered by this same release index &amp; ranking engine.
      </span>
      <span class='footer-meta'>Metadata via AniList</span>
    </div>
  </footer>
</div>

{#if mirrorFor}
  {#await import('./MirrorsModal.svelte') then { default: MirrorsModal }}
    <MirrorsModal result={mirrorFor} onClose={() => { mirrorFor = null }} />
  {/await}
{/if}

<style>
  :global(:root) {
    --ari-bg: #0d0f14;
    --ari-panel: #141720;
    --ari-card: #191d28;
    --ari-card-hover: #1f2433;
    --ari-surface: #12151d;
    --ari-surface-hover: #252b3b;
    --ari-border: rgba(148, 163, 184, 0.14);
    --ari-border-strong: rgba(148, 163, 184, 0.28);
    --ari-text: #eceef4;
    --ari-muted: #9aa3b2;
    --ari-faint: #5f6878;
    --ari-link: #7cb3ff;
    --ari-accent-dim: rgba(96, 165, 250, 0.45);
  }
  :global(*) { box-sizing: border-box; }
  :global(body) {
    margin: 0;
    background: var(--ari-bg);
    color: var(--ari-text);
    font-family: 'Nunito Variable', system-ui, -apple-system, sans-serif;
    font-size: 15px;
    -webkit-font-smoothing: antialiased;
  }

  .shell {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }

  .topbar {
    position: sticky;
    top: 0;
    z-index: 30;
    background: rgba(16, 19, 27, 0.92);
    backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--ari-border);
  }
  .topbar-inner {
    max-width: 74rem;
    margin: 0 auto;
    padding: 0.65rem 1rem;
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .brand {
    display: inline-flex;
    align-items: center;
    gap: 0.55rem;
    background: transparent;
    border: 0;
    padding: 0.2rem 0.3rem;
    color: var(--ari-text);
    font: inherit;
    font-weight: 800;
    font-size: 0.98rem;
    letter-spacing: -0.01em;
    cursor: pointer;
    flex: none;
  }
  .brand:hover { opacity: 0.9; }
  .brand-mark { width: 1.75rem; height: 1.75rem; flex: none; }

  .picker { position: relative; flex: 1 1 auto; min-width: 0; }
  .search-input {
    width: 100%;
    background: var(--ari-card);
    color: var(--ari-text);
    border: 1px solid var(--ari-border);
    border-radius: 0.55rem;
    padding: 0.48rem 0.8rem;
    font: inherit;
    font-size: 0.94rem;
  }
  .search-input:focus {
    outline: none;
    border-color: var(--ari-accent-dim);
    background: var(--ari-card-hover);
  }
  .search-spin {
    position: absolute;
    right: 0.75rem;
    top: 50%;
    transform: translateY(-50%);
    color: var(--ari-muted);
    pointer-events: none;
  }
  .shows {
    position: absolute;
    left: 0;
    right: 0;
    top: calc(100% + 0.35rem);
    margin: 0;
    padding: 0.35rem;
    list-style: none;
    background: var(--ari-panel);
    border: 1px solid var(--ari-border-strong);
    border-radius: 0.65rem;
    max-height: 26rem;
    overflow: auto;
    box-shadow: 0 20px 44px rgba(0, 0, 0, 0.55);
  }
  .shows li {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    padding: 0.4rem 0.55rem;
    border-radius: 0.45rem;
    cursor: pointer;
  }
  .shows li:hover, .shows li.active { background: var(--ari-card-hover); }
  .shows img { width: 2.1rem; height: 2.9rem; object-fit: cover; border-radius: 0.25rem; flex: none; }
  .show-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .show-facts { color: var(--ari-muted); font-size: 0.8rem; white-space: nowrap; }

  .prefs-btn {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    background: var(--ari-card);
    color: var(--ari-text);
    border: 1px solid var(--ari-border);
    border-radius: 0.55rem;
    padding: 0.48rem 0.78rem;
    font: inherit;
    font-size: 0.88rem;
    font-weight: 600;
    cursor: pointer;
  }
  .prefs-btn:hover, .prefs-btn.open { background: var(--ari-card-hover); border-color: var(--ari-accent-dim); }
  .prefs-badge {
    background: #60a5fa;
    color: #0b1120;
    font-size: 0.72rem;
    font-weight: 800;
    min-width: 1.2rem;
    height: 1.2rem;
    padding: 0 0.3rem;
    border-radius: 999px;
    display: inline-grid;
    place-items: center;
  }

  .prefs-drawer {
    max-width: 74rem;
    margin: 0 auto;
    padding: 0.85rem 1rem 1rem;
    border-top: 1px solid var(--ari-border);
  }
  .prefs-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(13.5rem, 1fr));
    gap: 0.75rem;
    align-items: end;
  }
  .field { display: flex; flex-direction: column; gap: 0.3rem; font-size: 0.8rem; color: var(--ari-muted); }
  .field.wide { grid-column: span 2; }
  .field input, .field select {
    background: var(--ari-card);
    color: var(--ari-text);
    border: 1px solid var(--ari-border);
    border-radius: 0.45rem;
    padding: 0.42rem 0.6rem;
    font: inherit;
    font-size: 0.88rem;
  }
  .toggle-field {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.88rem;
    color: var(--ari-text);
    padding: 0.45rem 0;
    cursor: pointer;
  }
  .prefs-foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    margin-top: 0.8rem;
    padding-top: 0.65rem;
    border-top: 1px solid var(--ari-border);
  }
  .prefs-note { font-size: 0.8rem; color: var(--ari-faint); }
  .reset-btn {
    background: transparent;
    border: 1px solid var(--ari-border);
    color: var(--ari-muted);
    border-radius: 0.4rem;
    padding: 0.25rem 0.6rem;
    font: inherit;
    font-size: 0.8rem;
    cursor: pointer;
  }
  .reset-btn:hover { color: var(--ari-text); border-color: var(--ari-border-strong); }

  main {
    flex: 1 0 auto;
    width: 100%;
    max-width: 74rem;
    margin: 0 auto;
    padding: 1.2rem 1rem 2rem;
  }

  .show-banner {
    position: relative;
    overflow: hidden;
    border-radius: 0.85rem;
    background: var(--ari-panel);
    border: 1px solid var(--ari-border);
    margin-bottom: 1rem;
  }
  .banner-art {
    position: absolute;
    inset: 0;
    background-size: cover;
    background-position: center 30%;
    opacity: 0.22;
    filter: blur(1px);
    mask-image: linear-gradient(to right, rgba(0, 0, 0, 0.25), rgba(0, 0, 0, 0.95));
  }
  .banner-inner {
    position: relative;
    display: flex;
    align-items: center;
    gap: 1.1rem;
    padding: 1rem 1.2rem;
  }
  .show-cover {
    width: 4.8rem;
    height: 6.8rem;
    object-fit: cover;
    border-radius: 0.5rem;
    border: 1px solid rgba(255, 255, 255, 0.14);
    flex: none;
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.45);
  }
  .show-info { min-width: 0; flex: 1; }
  .show-crumb { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; margin-bottom: 0.35rem; }
  .back-link {
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid var(--ari-border);
    color: var(--ari-text);
    border-radius: 0.4rem;
    padding: 0.16rem 0.55rem;
    font: inherit;
    font-size: 0.78rem;
    font-weight: 600;
    cursor: pointer;
  }
  .back-link:hover { background: rgba(255, 255, 255, 0.12); }
  .pill {
    font-size: 0.74rem;
    font-weight: 700;
    padding: 0.14rem 0.48rem;
    border-radius: 0.35rem;
    background: rgba(148, 163, 184, 0.14);
    color: var(--ari-muted);
  }
  .pill.status-releasing { background: rgba(74, 222, 128, 0.16); color: #86efac; }
  .pill.status-finished { background: rgba(96, 165, 250, 0.14); color: #93c5fd; }
  h1 { margin: 0; font-size: 1.45rem; line-height: 1.22; letter-spacing: -0.015em; }
  .alt-title { margin: 0.2rem 0 0; font-size: 0.86rem; color: var(--ari-muted); }
  .ext-links { display: flex; gap: 0.85rem; margin-top: 0.5rem; font-size: 0.82rem; }
  .ext-links a { color: var(--ari-link); text-decoration: none; }
  .ext-links a:hover { text-decoration: underline; }

  .ep-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    margin-bottom: 0.85rem;
  }
  .ep-nav { display: flex; align-items: center; gap: 0.35rem; }
  .step-btn, .grid-toggle, .refresh-btn {
    background: var(--ari-card);
    color: var(--ari-text);
    border: 1px solid var(--ari-border);
    border-radius: 0.48rem;
    padding: 0.4rem 0.68rem;
    font: inherit;
    font-weight: 700;
    cursor: pointer;
  }
  .step-btn:hover:not(:disabled), .grid-toggle:hover, .refresh-btn:hover:not(:disabled) {
    background: var(--ari-card-hover);
    border-color: var(--ari-border-strong);
  }
  .step-btn:disabled, .refresh-btn:disabled { color: var(--ari-faint); cursor: not-allowed; }
  .grid-toggle { font-size: 0.86rem; font-weight: 600; }
  .grid-toggle.active { border-color: var(--ari-accent-dim); color: #93c5fd; }
  .ep-input-wrap {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    background: var(--ari-card);
    border: 1px solid var(--ari-border);
    border-radius: 0.48rem;
    padding: 0.3rem 0.6rem;
    font-size: 0.88rem;
    color: var(--ari-muted);
  }
  .ep-input-wrap input {
    width: 3.4rem;
    background: transparent;
    border: 0;
    color: var(--ari-text);
    font: inherit;
    font-weight: 700;
    text-align: center;
    padding: 0.08rem 0;
  }
  .ep-input-wrap input:focus { outline: none; }
  .ep-of { color: var(--ari-faint); font-variant-numeric: tabular-nums; }

  .ep-controls { display: flex; align-items: center; gap: 0.45rem; flex: 1 1 16rem; justify-content: flex-end; }
  .filter-input {
    flex: 1 1 12rem;
    max-width: 20rem;
    background: var(--ari-card);
    color: var(--ari-text);
    border: 1px solid var(--ari-border);
    border-radius: 0.48rem;
    padding: 0.4rem 0.7rem;
    font: inherit;
    font-size: 0.88rem;
  }
  .filter-input:focus { outline: none; border-color: var(--ari-accent-dim); }
  .res-select {
    background: var(--ari-card);
    color: var(--ari-text);
    border: 1px solid var(--ari-border);
    border-radius: 0.48rem;
    padding: 0.4rem 0.6rem;
    font: inherit;
    font-size: 0.88rem;
    cursor: pointer;
  }

  .ep-grid-wrap {
    background: var(--ari-panel);
    border: 1px solid var(--ari-border);
    border-radius: 0.65rem;
    padding: 0.75rem;
    margin-bottom: 0.95rem;
  }
  .ep-range-note {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.8rem;
    color: var(--ari-muted);
    margin-bottom: 0.55rem;
  }
  .range-jump {
    background: var(--ari-card);
    border: 1px solid var(--ari-border);
    color: var(--ari-text);
    border-radius: 0.35rem;
    padding: 0.14rem 0.5rem;
    font: inherit;
    font-size: 0.78rem;
    cursor: pointer;
  }
  .ep-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(2.85rem, 1fr));
    gap: 0.35rem;
  }
  .ep-pill {
    background: var(--ari-card);
    border: 1px solid var(--ari-border);
    color: var(--ari-text);
    border-radius: 0.4rem;
    padding: 0.34rem 0.2rem;
    font: inherit;
    font-size: 0.84rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }
  .ep-pill:hover { background: var(--ari-card-hover); border-color: var(--ari-border-strong); }
  .ep-pill.current {
    background: rgba(96, 165, 250, 0.22);
    border-color: rgba(96, 165, 250, 0.55);
    color: #dbeafe;
  }
  .ep-pill.unaired { opacity: 0.45; }

  .tabs { display: flex; gap: 0.32rem; flex-wrap: wrap; margin-bottom: 0.85rem; }
  .tabs button {
    background: transparent;
    border: 1px solid transparent;
    color: var(--ari-muted);
    border-radius: 0.48rem;
    padding: 0.38rem 0.72rem;
    font: inherit;
    font-size: 0.88rem;
    font-weight: 600;
    cursor: pointer;
  }
  .tabs button:hover { background: var(--ari-card); color: var(--ari-text); }
  .tabs button.active {
    background: var(--ari-card-hover);
    border-color: var(--ari-border-strong);
    color: var(--ari-text);
  }
  .count { color: var(--ari-faint); margin-left: 0.25rem; font-variant-numeric: tabular-nums; }

  .info-banner {
    background: rgba(96, 165, 250, 0.1);
    border: 1px solid rgba(96, 165, 250, 0.28);
    border-radius: 0.55rem;
    padding: 0.55rem 0.8rem;
    margin-bottom: 0.75rem;
    font-size: 0.86rem;
    color: #bfdbfe;
  }
  .tiny-note, .section-note, .note { color: var(--ari-muted); font-size: 0.88rem; margin: 0 0 0.75rem; }
  .bad { color: #f87171; }
  .sub-heading { font-size: 0.86rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--ari-muted); margin: 1.2rem 0 0.6rem; }
  .loading-box { padding: 2rem 0; }

  .raw-wrap {
    overflow-x: auto;
    border: 1px solid var(--ari-border);
    border-radius: 0.65rem;
    background: var(--ari-card);
  }
  .raw-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.84rem;
  }
  .raw-table th {
    text-align: left;
    background: var(--ari-panel);
    border-bottom: 1px solid var(--ari-border);
    padding: 0.45rem 0.6rem;
    white-space: nowrap;
  }
  .raw-table th button {
    background: transparent;
    border: 0;
    padding: 0;
    color: var(--ari-muted);
    font: inherit;
    font-weight: 700;
    cursor: pointer;
  }
  .raw-table th button:hover { color: var(--ari-text); }
  .raw-table td {
    padding: 0.45rem 0.6rem;
    border-top: 1px solid rgba(148, 163, 184, 0.08);
    vertical-align: middle;
  }
  .raw-table tr:hover td { background: rgba(96, 165, 250, 0.07); }
  .raw-table tr.dead td { opacity: 0.55; }
  .raw-table .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .raw-table .src-col { color: var(--ari-muted); white-space: nowrap; }
  .raw-table .name-col { max-width: 32rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .raw-table .seed-col { color: #4ade80; font-weight: 700; }
  .raw-table .link-col { display: flex; justify-content: flex-end; gap: 0.4rem; }
  .mini-link {
    background: var(--ari-surface);
    border: 1px solid var(--ari-border);
    color: var(--ari-link);
    border-radius: 0.3rem;
    padding: 0.14rem 0.42rem;
    font: inherit;
    font-size: 0.76rem;
    text-decoration: none;
    cursor: pointer;
  }
  .mini-link:hover { border-color: var(--ari-accent-dim); color: var(--ari-text); }

  .site-footer {
    border-top: 1px solid var(--ari-border);
    background: var(--ari-panel);
    margin-top: auto;
  }
  .footer-inner {
    max-width: 74rem;
    margin: 0 auto;
    padding: 0.9rem 1rem;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    font-size: 0.84rem;
    color: var(--ari-muted);
  }
  .footer-inner a { color: var(--ari-link); text-decoration: none; font-weight: 700; }
  .footer-inner a:hover { text-decoration: underline; }
  .footer-meta { color: var(--ari-faint); font-size: 0.78rem; }

  @media (max-width: 640px) {
    .topbar-inner { flex-wrap: wrap; padding: 0.55rem 0.75rem; gap: 0.5rem; }
    .brand-name { font-size: 0.92rem; }
    .picker { order: 3; flex-basis: 100%; }
    .prefs-btn { margin-left: auto; }
    .field.wide { grid-column: span 1; }
    .banner-inner { align-items: flex-start; gap: 0.8rem; padding: 0.85rem; }
    .show-cover { width: 3.6rem; height: 5.2rem; }
    h1 { font-size: 1.2rem; }
    .ep-controls { flex-basis: 100%; justify-content: flex-start; }
    .filter-input { max-width: none; }
  }
</style>
