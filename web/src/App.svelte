<script>
  import { onMount } from 'svelte'
  import { settings } from '@/modules/settings.js'
  import { getSeasonalSettings, updateSeasonalSettings } from '@/modules/seasonal/settings.js'
  import { latestAiredEpisode } from '@/modules/seasonal/grab/airing.js'
  import { TRUST_LEVELS } from '@/modules/seasonal/grab/listedTrust.js'
  import { displayCardType } from '@/modules/seasonal/grab/modalView.js'
  import { POSSIBLY_INACCURATE_TITLE, possiblyInaccurateBadge, possiblyInaccurateWhy } from '@/modules/seasonal/grab/possiblyInaccurate.js'
  import { searchShows, fetchMedia, displayTitle, episodeReleases } from './pipeline.js'
  import { saveWebSettings } from './webSettings.js'
  import ReleaseCard from './ReleaseCard.svelte'

  // The modal's resolution menu (TorrentResults.svelte QUALITY_OPTIONS) and trust levels (Settings → Seasonal).
  const RESOLUTIONS = [['1080', '1080p'], ['720', '720p'], ['540', '540p'], ['480', '480p'], ['', 'Any']]
  const TRUST_LABELS = { nyaa: 'Level 1: Nyaa only', verified: 'Level 2: Nyaa or verified' }

  let query = ''
  let shows = []
  let pickerOpen = false
  let media = null
  let episode = 1
  let state = 'idle' // idle | loading | done | error
  let errorText = ''
  let view = null
  let tab = 'main'
  let seasonal = getSeasonalSettings()
  let groupsText = (seasonal.groups || []).join(', ')
  let runId = 0

  $: maxEpisode = media ? Math.max(1, Number(media.episodes) || latestAiredEpisode(media) || 1) : 1
  $: list = view?.list
  // The modal's sections (TorrentResults.svelte `sectionTabs`), the same labels, shown when they have rows.
  $: tabs = list
    ? [
        { id: 'main', label: 'Recommended', rows: [...(list.results || []), ...(list.unmeasuredResults || [])] },
        { id: 'usenet', label: 'Usenet', rows: list.usenetResults || [] },
        { id: 'foreign', label: 'Other language', rows: list.foreignResults || [] },
        { id: 'possible', label: POSSIBLY_INACCURATE_TITLE, rows: list.possibleResults || [] },
        { id: 'dead', label: 'Unseeded', rows: list.deadResults || [] }
      ].filter((t) => t.id === 'main' || t.rows.length)
    : []
  $: if (tabs.length && !tabs.some((t) => t.id === tab)) tab = 'main'

  let searchTimer = null
  function onQuery () {
    clearTimeout(searchTimer)
    const q = query
    searchTimer = setTimeout(async () => {
      try {
        shows = q.trim() ? await searchShows(q) : []
        pickerOpen = shows.length > 0
      } catch (e) {
        shows = []
      }
    }, 300)
  }

  async function pick (show, ep = null) {
    pickerOpen = false
    state = 'loading'
    try {
      media = await fetchMedia(show.id)
      if (!media) throw new Error('AniList has no such show')
      query = displayTitle(media)
      episode = ep ?? Math.max(1, latestAiredEpisode(media) || 1)
      await run()
    } catch (e) {
      state = 'error'
      errorText = String(e?.message || e)
    }
  }

  async function run () {
    if (!media) return
    const id = ++runId
    state = 'loading'
    location.hash = `#/${media.id}/${episode}`
    try {
      const got = await episodeReleases(media, episode)
      if (id !== runId) return
      view = got
      state = 'done'
    } catch (e) {
      if (id !== runId) return
      state = 'error'
      errorText = String(e?.message || e)
    }
  }

  function stepEpisode (d) {
    const next = Math.min(maxEpisode, Math.max(1, episode + d))
    if (next !== episode) { episode = next; run() }
  }

  function changeSetting (patch) {
    updateSeasonalSettings(patch)
    seasonal = getSeasonalSettings()
    saveWebSettings(seasonal)
    run()
  }

  function onGroups () {
    const groups = groupsText.split(',').map((g) => g.trim()).filter(Boolean)
    changeSetting({ groups })
  }

  function fromHash () {
    const m = /^#\/(\d+)(?:\/(\d+))?/.exec(location.hash)
    if (!m) return
    const id = Number(m[1])
    const ep = m[2] ? Number(m[2]) : null
    if (media?.id === id && (ep == null || ep === episode)) return
    pick({ id }, ep)
  }

  onMount(() => {
    fromHash()
    window.addEventListener('hashchange', fromHash)
    return () => window.removeEventListener('hashchange', fromHash)
  })
</script>

<header class='toolbar'>
  <div class='row'>
    <div class='picker'>
      <input class='show' type='search' placeholder='Search a show' bind:value={query} on:input={onQuery} on:focus={() => { pickerOpen = shows.length > 0 }} aria-label='Show' />
      {#if pickerOpen}
        <ul class='shows' role='listbox'>
          {#each shows as show (show.id)}
            <li role='option' aria-selected='false' on:mousedown|preventDefault={() => pick(show)}>
              {#if show.coverImage?.medium}<img src={show.coverImage.medium} alt='' />{/if}
              <span class='show-title'>{displayTitle(show)}</span>
              <span class='show-facts'>{show.format || '–'} · {show.seasonYear || '–'} · {show.episodes ?? '–'} ep</span>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
    <div class='episode' aria-label='Episode'>
      <button type='button' on:click={() => stepEpisode(-1)} disabled={!media || episode <= 1} aria-label='Previous episode'>‹</button>
      <input type='number' min='1' max={maxEpisode} bind:value={episode} on:change={run} disabled={!media} aria-label='Episode number' />
      <button type='button' on:click={() => stepEpisode(1)} disabled={!media || episode >= maxEpisode} aria-label='Next episode'>›</button>
    </div>
  </div>
  <div class='row settings'>
    <select value={seasonal.resolution ?? '1080'} on:change={(e) => changeSetting({ resolution: e.currentTarget.value })} aria-label='Resolution'>
      {#each RESOLUTIONS as [value, label]}<option {value}>{label}</option>{/each}
    </select>
    <select value={seasonal.trustLevel === 'nyaa' ? 'nyaa' : 'verified'} on:change={(e) => changeSetting({ trustLevel: e.currentTarget.value })} aria-label='What counts as trusted'>
      {#each TRUST_LEVELS as value}<option {value}>{TRUST_LABELS[value]}</option>{/each}
    </select>
    <input class='groups' type='text' bind:value={groupsText} on:change={onGroups} placeholder='Preferred groups, comma separated' aria-label='Preferred groups' />
  </div>
</header>

<main data-state={state} data-status={view?.status || ''}>
  {#if media}
    <h1>{displayTitle(media)}</h1>
  {/if}
  {#if state === 'loading'}
    <p class='note'>Loading…</p>
  {:else if state === 'error'}
    <p class='note bad'>{errorText}</p>
  {:else if state === 'done' && view}
    {#if view.status === 'outage'}
      <p class='note bad'>The release index did not answer. Try again in a minute.</p>
    {:else if view.status !== 'ok'}
      <p class='note'>Not judged yet. Asked the index for it; try again in a minute.</p>
    {/if}
    {#if tabs.length > 1}
      <nav class='tabs' role='tablist'>
        {#each tabs as t (t.id)}
          <button type='button' role='tab' data-tab={t.id} class:active={tab === t.id} aria-selected={tab === t.id} on:click={() => { tab = t.id }}>{t.label} <span class='count'>{t.rows.length}</span></button>
        {/each}
      </nav>
    {/if}
    {#if list?.resolution?.relaxed && tab === 'main' && list.results.length}
      <p class='note'>{list.resolution.matched ? `Only ${list.resolution.matched}` : 'No'} release{list.resolution.matched === 1 ? '' : 's'} at {list.resolution.wanted}p — showing all resolutions, {list.resolution.wanted}p first.</p>
    {/if}
    <section class='list' data-tab={tab}>
      {#if tab === 'main'}
        <div data-group='results'>
          {#each list.results as result}
            <ReleaseCard {result} {media} {episode} type={displayCardType(result)} />
          {:else}
            {#if view.status === 'ok'}<p class='note'>No releases for this episode.</p>{/if}
          {/each}
        </div>
        {#if list.unmeasuredResults?.length}
          <h2>{list.unmeasuredResults.length} Seeders not confirmed — check manually</h2>
          <div data-group='unmeasuredResults'>
            {#each list.unmeasuredResults as result}
              <ReleaseCard {result} {media} {episode} />
            {/each}
          </div>
        {/if}
      {:else if tab === 'foreign'}
        <div data-group='foreignResults'>
          {#each list.foreignResults as result}
            <ReleaseCard {result} {media} {episode} reason={{ badge: result.languageLabel || 'Not English' }} />
          {/each}
        </div>
      {:else if tab === 'possible'}
        <p class='note'>These might not be this episode, and AutoGrab never downloads them. Check before downloading.</p>
        <div data-group='possibleResults'>
          {#each list.possibleResults as result}
            <ReleaseCard {result} {media} {episode} reason={{ badge: possiblyInaccurateBadge(result.rejectReason), why: possiblyInaccurateWhy(result.rejectReason, result.uncertainties) }} />
          {/each}
        </div>
      {:else}
        <div data-group={tab === 'usenet' ? 'usenetResults' : 'deadResults'}>
          {#each (tab === 'usenet' ? list.usenetResults : list.deadResults) as result}
            <ReleaseCard {result} {media} {episode} />
          {/each}
        </div>
      {/if}
    </section>
  {:else}
    <p class='note'>Pick a show to see its releases, ranked as Shiru ranks them.</p>
  {/if}
</main>

<style>
  :global(:root) {
    --web-bg: #101114;
    --web-panel: #17191c;
    --web-card: #1c1e22;
    --web-card-hover: #23262b;
    --web-text: #e8e8ea;
    --web-muted: #a3a6ad;
    --web-faint: #5c6068;
    --web-link: #8ab4f8;
    --web-good-dim: rgba(74, 222, 128, 0.45);
  }
  :global(body) {
    margin: 0;
    background: var(--web-bg);
    color: var(--web-text);
    font-family: 'Nunito Variable', system-ui, sans-serif;
    font-size: 15px;
  }
  .toolbar {
    position: sticky;
    top: 0;
    z-index: 10;
    background: var(--web-panel);
    padding: 0.6rem 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  /* Two rows at every width (owner: at most two toolbar rows): fields shrink instead of wrapping. */
  .row { display: flex; gap: 0.6rem; align-items: center; max-width: 72rem; width: 100%; margin: 0 auto; flex-wrap: nowrap; box-sizing: border-box; }
  .row > * { min-width: 0; }
  .settings select { flex: 0 1 auto; max-width: 40%; text-overflow: ellipsis; }
  input, select, button {
    background: var(--web-card);
    color: var(--web-text);
    border: 1px solid #2a2d33;
    border-radius: 0.4rem;
    padding: 0.4rem 0.6rem;
    font: inherit;
  }
  button:not(:disabled):hover, select:hover, input:hover { background: var(--web-card-hover); }
  button:disabled { color: var(--web-faint); }
  .picker { position: relative; flex: 1 1 auto; }
  .show { width: 100%; box-sizing: border-box; }
  .shows {
    position: absolute;
    left: 0;
    right: 0;
    top: calc(100% + 0.3rem);
    margin: 0;
    padding: 0.3rem;
    list-style: none;
    background: var(--web-panel);
    border: 1px solid #2a2d33;
    border-radius: 0.5rem;
    max-height: 26rem;
    overflow: auto;
  }
  .shows li { display: flex; align-items: center; gap: 0.6rem; padding: 0.35rem 0.5rem; border-radius: 0.35rem; cursor: pointer; }
  .shows li:hover { background: var(--web-card-hover); }
  .shows img { width: 2rem; height: 2.8rem; object-fit: cover; border-radius: 0.2rem; }
  .show-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .show-facts { color: var(--web-muted); font-size: 0.85rem; white-space: nowrap; }
  .episode { display: flex; gap: 0.3rem; align-items: center; }
  .episode { flex: none; }
  .episode input { width: 4rem; text-align: center; }
  .groups { flex: 1 1 0; }
  @media (max-width: 600px) {
    .toolbar { padding: 0.5rem; }
    .row { gap: 0.35rem; }
    input, select, button { padding: 0.35rem 0.4rem; font-size: 14px; }
    .episode input { width: 3rem; }
  }
  main { max-width: 72rem; margin: 0 auto; padding: 1rem; }
  h1 { font-size: 1.4rem; margin: 0.4rem 0 0.8rem; }
  h1 .ep { color: var(--web-muted); font-weight: 600; margin-left: 0.5rem; }
  h2 { font-size: 1rem; color: var(--web-muted); margin: 1.2rem 0 0.6rem; }
  .note { color: var(--web-muted); }
  .bad { color: #f87171; }
  .tabs { display: flex; gap: 0.3rem; flex-wrap: wrap; margin-bottom: 0.8rem; }
  .tabs button { border-color: transparent; background: transparent; color: var(--web-muted); }
  .tabs button:hover { background: var(--web-card); }
  .tabs button.active { background: var(--web-card-hover); color: var(--web-text); }
  .count { color: var(--web-faint); margin-left: 0.25rem; }
</style>
