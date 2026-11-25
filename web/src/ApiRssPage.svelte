<script>
  /**
   * API & RSS page (`#/api` and `#/api/rss`):
   * - Dynamically fetches and parses live `/openapi.json` (OpenAPI 3.1.0),
   *   with tag filtering, search, resolved parameter/schema tables, curl/JS snippets, and interactive GET "Try it".
   * - Provides an interactive RSS 2.0 & Torznab 1.3 URL builder plus step-by-step setup guides for
   *   Sonarr, Radarr, Prowlarr, and qBittorrent RSS auto-downloaders.
   */
  import { onMount } from 'svelte'
  import { indexBaseUrl } from './pipeline.js'
  import { copyToClipboard } from './format.js'
  import {
    loadOpenApiSpec,
    parseOpenApiSpec,
    buildEndpointUrl,
    endpointSnippets,
    highlightSchema,
    highlightPayload,
    highlightSnippet
  } from './openapi.js'

  export let initialTab = 'api' // 'api' | 'rss'
  export let onBack = () => {}
  export let onToast = () => {}

  const baseUrl = indexBaseUrl()

  let section = initialTab === 'rss' ? 'rss' : 'api'
  $: if (initialTab === 'rss' || initialTab === 'api') section = initialTab

  // OpenAPI state
  let loadingSpec = true
  let specError = ''
  let rawSpec = null
  let parsed = null
  let selectedTag = 'All'
  let endpointQuery = ''
  let openEndpoints = {}
  let snippetLang = {}
  let tryValues = {}
  let tryResults = {}

  // RSS / Torznab URL builder state
  let feedFormat = 'torznab' // 'torznab' | 'rss'
  let idKind = 'none' // 'none' | 'anilist' | 'mal' | 'anidb'
  let idValue = '154587'
  let epValue = ''
  let qValue = ''
  let trustedOnly = false
  let limitValue = '50'

  async function loadSpec () {
    loadingSpec = true
    specError = ''
    try {
      const got = await loadOpenApiSpec(baseUrl)
      rawSpec = got.spec
      parsed = parseOpenApiSpec(got.spec, baseUrl)
      const defaults = {}
      for (const ep of parsed.endpoints) {
        const map = {}
        for (const p of ep.parameters) {
          if (p.example) map[p.name] = p.example
        }
        defaults[ep.id] = map
      }
      tryValues = defaults
      if (parsed.endpoints.length) {
        openEndpoints = { [parsed.endpoints[0].id]: true }
      }
    } catch (err) {
      rawSpec = null
      parsed = null
      specError = String(err?.message || `Could not load ${baseUrl}/openapi.json.`)
    } finally {
      loadingSpec = false
    }
  }

  onMount(loadSpec)

  function switchSection (next) {
    section = next
    const targetHash = next === 'rss' ? '#/api/rss' : '#/api'
    if (location.hash !== targetHash) {
      history.replaceState(null, '', `${location.pathname}${location.search}${targetHash}`)
    }
  }

  async function copyText (text, label = 'Copied') {
    const ok = await copyToClipboard(text)
    onToast(ok ? label : 'Could not copy to clipboard')
  }

  function downloadSpec () {
    if (!rawSpec) return
    const blob = new Blob([JSON.stringify(rawSpec, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'anime-release-index-openapi.json'
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
    onToast('Downloaded openapi.json')
  }

  function toggleEndpoint (id) {
    openEndpoints = { ...openEndpoints, [id]: !openEndpoints[id] }
  }

  function setParamValue (epId, name, val) {
    tryValues = {
      ...tryValues,
      [epId]: { ...(tryValues[epId] || {}), [name]: val }
    }
  }

  async function tryEndpoint (ep) {
    const url = buildEndpointUrl(baseUrl, ep, tryValues[ep.id] || {})
    tryResults = { ...tryResults, [ep.id]: { loading: true, url } }
    const t0 = performance.now()
    try {
      const res = await fetch(url, { headers: { accept: 'application/json, application/rss+xml, application/xml, */*' } })
      const ms = Math.round(performance.now() - t0)
      const raw = await res.text()
      let formatted = raw
      const ct = res.headers.get('content-type') || ''
      if (ct.includes('json')) {
        try { formatted = JSON.stringify(JSON.parse(raw), null, 2) } catch {}
      }
      if (formatted.length > 8000) formatted = `${formatted.slice(0, 8000)}\n… (truncated, ${raw.length.toLocaleString()} bytes total)`
      tryResults = {
        ...tryResults,
        [ep.id]: { loading: false, ok: res.ok, status: res.status, ms, url, body: formatted, contentType: ct, error: '' }
      }
    } catch (err) {
      tryResults = {
        ...tryResults,
        [ep.id]: { loading: false, ok: false, status: 0, ms: Math.round(performance.now() - t0), url, body: '', error: String(err?.message || 'Request failed') }
      }
    }
  }

  $: normEpQuery = endpointQuery.trim().toLowerCase()
  $: visibleEndpoints = (parsed?.endpoints || []).filter((ep) => {
    if (selectedTag !== 'All' && !ep.tags.includes(selectedTag)) return false
    if (!normEpQuery) return true
    const hay = `${ep.method} ${ep.path} ${ep.summary} ${ep.description} ${ep.tags.join(' ')}`.toLowerCase()
    return normEpQuery.split(/\s+/).every((t) => hay.includes(t))
  })

  $: builtFeedUrl = (() => {
    const cleanId = idValue.replace(/\D/g, '')
    const cleanEp = epValue.replace(/\D/g, '')
    const q = qValue.trim()
    const lim = Math.min(200, Math.max(1, Number(limitValue) || 50))
    const params = new URLSearchParams()

    if (feedFormat === 'torznab') {
      params.set('t', 'search')
      if (idKind !== 'none' && cleanId) {
        const key = idKind === 'anilist' ? 'anilistid' : idKind === 'mal' ? 'malid' : 'anidbid'
        params.set(key, cleanId)
        if (cleanEp) params.set('ep', cleanEp)
      }
      if (q) params.set('q', q)
      if (trustedOnly) params.set('trusted', '1')
      if (lim !== 50) params.set('limit', String(lim))
      return `${baseUrl}/torznab?${params.toString()}`
    }

    if (idKind !== 'none' && cleanId) {
      const key = idKind === 'anilist' ? 'anilistId' : idKind === 'mal' ? 'malId' : 'anidbId'
      params.set(key, cleanId)
      if (cleanEp) params.set('episode', cleanEp)
    }
    if (q) params.set('q', q)
    if (trustedOnly) params.set('trusted', '1')
    if (lim !== 50) params.set('limit', String(lim))
    const qs = params.toString()
    return `${baseUrl}/rss.xml${qs ? `?${qs}` : ''}`
  })()

  $: torznabBaseUrl = `${baseUrl}/torznab`
  $: rssBaseUrl = `${baseUrl}/rss.xml`
</script>

<div class='api-page'>
  <div class='api-head'>
    <button type='button' class='back-link' on:click={onBack}>
      <svg viewBox='0 0 16 16' width='14' height='14' fill='none' stroke='currentColor' stroke-width='1.7' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'>
        <path d='M10 3.5 5.5 8 10 12.5' />
      </svg>
      Back to release index
    </button>

    <div class='title-row'>
      <div>
        <h1>API &amp; RSS</h1>
        <p class='lead'>
          Open JSON API, RSS 2.0 feeds, and Torznab 1.3 indexer for scripts, download clients, and the *arr stack.
          No API key required, CORS enabled, and zero IP logging.
        </p>
      </div>
      <div class='head-actions'>
        <button type='button' class='pill-btn' on:click={() => copyText(baseUrl, 'Base URL copied')}>
          <span class='mono'>{baseUrl}</span>
          <span class='copy-tag'>Copy</span>
        </button>
        <button type='button' class='pill-btn secondary' on:click={downloadSpec} disabled={!rawSpec}>
          openapi.json
        </button>
      </div>
    </div>

    <div class='api-tabs' role='tablist' aria-label='API and RSS sections'>
      <button
        type='button'
        role='tab'
        aria-selected={section === 'api'}
        class:active={section === 'api'}
        on:click={() => switchSection('api')}
      >
        API Reference
        {#if parsed}<span class='cnt'>{parsed.endpoints.length}</span>{/if}
      </button>
      <button
        type='button'
        role='tab'
        aria-selected={section === 'rss'}
        class:active={section === 'rss'}
        on:click={() => switchSection('rss')}
      >
        RSS &amp; *arr Integration
      </button>
    </div>
  </div>

  {#if section === 'api'}
    <section class='api-section' aria-label='OpenAPI reference'>
      {#if loadingSpec}
        <p class='muted-note'>Loading OpenAPI specification…</p>
      {:else if specError}
        <div class='empty-box'>
          {specError}
          <button type='button' class='inline-btn' on:click={loadSpec}>Retry</button>
        </div>
      {:else if parsed}
        <div class='spec-meta'>
          <span>OpenAPI {parsed.openapiVersion} · v{parsed.version}</span>
          <span class='dot' aria-hidden='true'>·</span>
          <span>Read-only public GET routes</span>
          <span class='dot' aria-hidden='true'>·</span>
          <span>Accepts AniList, MAL, and AniDB IDs</span>
        </div>

        <div class='api-controls'>
          <div class='tag-pills' role='group' aria-label='Filter endpoints by category'>
            <button type='button' class:active={selectedTag === 'All'} on:click={() => { selectedTag = 'All' }}>All</button>
            {#each parsed.tags as t (t.name)}
              <button type='button' class:active={selectedTag === t.name} on:click={() => { selectedTag = t.name }}>{t.name}</button>
            {/each}
          </div>

          <label class='ep-search'>
            <input
              type='search'
              placeholder='Filter endpoints…'
              bind:value={endpointQuery}
              aria-label='Filter API endpoints'
            />
          </label>
        </div>

        {#if !visibleEndpoints.length}
          <div class='empty-box'>
            No endpoints match “{endpointQuery}”.
            <button type='button' class='inline-btn' on:click={() => { endpointQuery = ''; selectedTag = 'All' }}>Reset filters</button>
          </div>
        {:else}
          <div class='ep-list'>
            {#each visibleEndpoints as ep (ep.id)}
              {@const isOpen = !!openEndpoints[ep.id]}
              {@const lang = snippetLang[ep.id] || 'curl'}
              {@const snips = endpointSnippets(baseUrl, ep, tryValues[ep.id] || {})}
              {@const result = tryResults[ep.id]}
              <article class='ep-card' class:open={isOpen}>
                <button
                  type='button'
                  class='ep-summary'
                  aria-expanded={isOpen}
                  on:click={() => toggleEndpoint(ep.id)}
                >
                  <span class='method' class:is-post={ep.method === 'POST'}>{ep.method}</span>
                  <span class='ep-path mono'>{ep.path}</span>
                  <span class='ep-title'>{ep.summary}</span>
                  <svg class='chev' viewBox='0 0 16 16' width='14' height='14' fill='none' stroke='currentColor' stroke-width='1.7' stroke-linecap='round' aria-hidden='true'>
                    <path d='m4 6 4 4 4-4' />
                  </svg>
                </button>

                {#if isOpen}
                  <div class='ep-body'>
                    {#if ep.description}
                      <p class='ep-desc'>{ep.description}</p>
                    {/if}

                    {#if ep.parameters.length}
                      <div class='sub-block'>
                        <h3>Parameters</h3>
                        <div class='table-wrap'>
                          <table>
                            <thead>
                              <tr>
                                <th>Name</th>
                                <th>In</th>
                                <th>Type</th>
                                <th>Description</th>
                              </tr>
                            </thead>
                            <tbody>
                              {#each ep.parameters as p (p.name)}
                                <tr>
                                  <td class='mono'>
                                    {p.name}{#if p.required}<span class='req' title='Required'>*</span>{/if}
                                  </td>
                                  <td class='muted'>{p.in}</td>
                                  <td class='mono muted'>{p.type}</td>
                                  <td>{p.description || '–'}</td>
                                </tr>
                              {/each}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    {/if}

                    <div class='sub-block'>
                      <h3>Responses</h3>
                      <div class='resp-list'>
                        {#each ep.responses as r (r.code)}
                          <div class='resp-row'>
                            <span class='status-code' class:is-ok={r.code.startsWith('2')} class:is-warn={r.code.startsWith('4')} class:is-err={r.code.startsWith('5')}>{r.code}</span>
                            <div class='resp-info'>
                              <div class='resp-desc-line'>
                                <span>{r.description}</span>
                                {#if r.contentType}<span class='mono muted resp-ct'>{r.contentType}</span>{/if}
                              </div>
                              {#if r.headers.length}
                                <div class='resp-headers'>
                                  Headers:
                                  {#each r.headers as h, i}
                                    <code class='mono'>{h.name}</code>{#if i < r.headers.length - 1}, {/if}
                                  {/each}
                                </div>
                              {/if}
                              {#if r.schemaText || r.exampleText}
                                <div class='resp-folds'>
                                  {#if r.schemaText}
                                    <details class='resp-fold'>
                                      <summary>Response schema</summary>
                                      <pre class='code-box fold-code'><code>{@html highlightSchema(r.schemaText)}</code></pre>
                                    </details>
                                  {/if}
                                  {#if r.exampleText}
                                    <details class='resp-fold'>
                                      <summary>Example response</summary>
                                      <div class='fold-wrap'>
                                        <button type='button' class='mini-btn fold-copy' on:click={() => copyText(r.exampleText, 'Example copied')}>Copy</button>
                                        <pre class='code-box fold-code'><code>{@html highlightPayload(r.exampleText, r.contentType)}</code></pre>
                                      </div>
                                    </details>
                                  {/if}
                                </div>
                              {/if}
                            </div>
                          </div>
                        {/each}
                      </div>
                    </div>

                    <div class='sub-block'>
                      <div class='code-head'>
                        <div class='code-tabs'>
                          <button type='button' class:active={lang === 'curl'} on:click={() => { snippetLang = { ...snippetLang, [ep.id]: 'curl' } }}>cURL</button>
                          <button type='button' class:active={lang === 'js'} on:click={() => { snippetLang = { ...snippetLang, [ep.id]: 'js' } }}>JavaScript</button>
                        </div>
                        <button type='button' class='mini-btn' on:click={() => copyText(lang === 'js' ? snips.js : snips.curl, 'Snippet copied')}>
                          Copy
                        </button>
                      </div>
                      <pre class='code-box'><code>{@html highlightSnippet(lang === 'js' ? snips.js : snips.curl, lang)}</code></pre>
                    </div>

                    {#if ep.method === 'GET'}
                      <div class='sub-block try-block'>
                        <div class='try-head'>
                          <h3>Try it live</h3>
                          <button type='button' class='try-btn' disabled={result?.loading} on:click={() => tryEndpoint(ep)}>
                            {result?.loading ? 'Sending…' : 'Send request'}
                          </button>
                        </div>

                        {#if ep.parameters.length}
                          <div class='try-inputs'>
                            {#each ep.parameters as p (p.name)}
                              <label>
                                <span>{p.name}{#if p.required}<span class='req'>*</span>{/if}</span>
                                <input
                                  type='text'
                                  value={tryValues[ep.id]?.[p.name] ?? ''}
                                  placeholder={p.example || p.type}
                                  on:input={(e) => setParamValue(ep.id, p.name, e.currentTarget.value)}
                                />
                              </label>
                            {/each}
                          </div>
                        {/if}

                        {#if result && !result.loading}
                          <div class='try-result'>
                            <div class='try-status'>
                              <span class='status-code' class:is-ok={result.ok} class:is-warn={result.status >= 400 && result.status < 500} class:is-err={result.status === 0 || result.status >= 500}>
                                {result.status || 'ERR'}
                              </span>
                              <span class='mono muted try-url'>{result.url}</span>
                              <span class='muted'>{result.ms} ms</span>
                            </div>
                            {#if result.error}
                              <p class='try-err'>{result.error}</p>
                            {:else}
                              <pre class='code-box result-box'><code>{@html highlightPayload(result.body, result.contentType)}</code></pre>
                            {/if}
                          </div>
                        {/if}
                      </div>
                    {/if}
                  </div>
                {/if}
              </article>
            {/each}
          </div>
        {/if}
      {/if}
    </section>
  {:else}
    <section class='rss-section' aria-label='RSS and ARR integration guide'>
      <div class='builder-card'>
        <div class='builder-head'>
          <div>
            <h2>Feed URL builder</h2>
            <p class='muted'>Build a Torznab indexer URL for *arr apps or a filtered RSS 2.0 subscription for your torrent client.</p>
          </div>
          <div class='seg'>
            <button type='button' class:active={feedFormat === 'torznab'} on:click={() => { feedFormat = 'torznab' }}>Torznab (*arr)</button>
            <button type='button' class:active={feedFormat === 'rss'} on:click={() => { feedFormat = 'rss' }}>RSS 2.0</button>
          </div>
        </div>

        <div class='builder-grid'>
          <label>
            <span>Show ID filter</span>
            <select bind:value={idKind}>
              <option value='none'>All anime &amp; movies (latest verified)</option>
              <option value='anilist'>AniList ID</option>
              <option value='mal'>MyAnimeList ID</option>
              <option value='anidb'>AniDB ID</option>
            </select>
          </label>

          {#if idKind !== 'none'}
            <label>
              <span>{idKind === 'anilist' ? 'AniList ID' : idKind === 'mal' ? 'MAL ID' : 'AniDB ID'}</span>
              <input type='text' inputmode='numeric' bind:value={idValue} placeholder='154587' />
            </label>

            <label>
              <span>Episode (optional)</span>
              <input type='text' inputmode='numeric' bind:value={epValue} placeholder='All / latest' />
            </label>
          {/if}

          <label>
            <span>Keyword filter (q)</span>
            <input type='text' bind:value={qValue} placeholder='e.g. SubsPlease 1080p' />
          </label>

          <label>
            <span>Item limit</span>
            <select bind:value={limitValue}>
              <option value='25'>25</option>
              <option value='50'>50 (default)</option>
              <option value='100'>100</option>
              <option value='200'>200 (max)</option>
            </select>
          </label>

          <label class='check-field'>
            <input type='checkbox' bind:checked={trustedOnly} />
            <span>Trusted uploaders only</span>
          </label>
        </div>

        <div class='url-out'>
          <code class='mono'>{builtFeedUrl}</code>
          <div class='url-acts'>
            <button type='button' class='mini-btn primary' on:click={() => copyText(builtFeedUrl, 'Feed URL copied')}>Copy URL</button>
            <a class='mini-btn' href={builtFeedUrl} target='_blank' rel='noopener noreferrer'>Open ↗</a>
          </div>
        </div>
      </div>

      <h2 class='sec-title'>Connecting the *arr family &amp; torrent clients</h2>
      <p class='sec-sub'>
        The Torznab endpoint implements Torznab 1.3 with standard anime category <code>5070</code> (<code>TV/Anime</code>) and movie category <code>2000</code>.
        No registration or API key is required — leave the API Key field empty.
      </p>

      <div class='guide-grid'>
        <article class='guide-card'>
          <div class='guide-top'>
            <h3>Sonarr <span class='muted'>v3 / v4</span></h3>
            <button type='button' class='mini-btn' on:click={() => copyText(torznabBaseUrl, 'Torznab URL copied')}>Copy URL</button>
          </div>
          <p class='guide-lead'>Go to <strong>Settings → Indexers → + → Torznab → Custom</strong> and fill in:</p>
          <dl class='kv'>
            <dt>Name</dt><dd>Anime Release Index</dd>
            <dt>URL</dt><dd class='mono'>{torznabBaseUrl}</dd>
            <dt>API Path</dt><dd><span class='muted'>Leave blank (or </span><code class='mono'>/api</code><span class='muted'>)</span></dd>
            <dt>API Key</dt><dd><span class='muted'>Leave blank (no key required)</span></dd>
            <dt>Categories</dt><dd class='mono'>5070</dd>
            <dt>Anime Categories</dt><dd class='mono'>5070</dd>
            <dt>RSS / Search</dt><dd>Enable RSS, Automatic Search, Interactive Search</dd>
          </dl>
          <p class='guide-note'>Set each anime series type in Sonarr to <strong>Anime</strong> so Sonarr queries category <code>5070</code> and parses absolute episode numbers.</p>
        </article>

        <article class='guide-card'>
          <div class='guide-top'>
            <h3>Radarr <span class='muted'>v4 / v5</span></h3>
            <button type='button' class='mini-btn' on:click={() => copyText(torznabBaseUrl, 'Torznab URL copied')}>Copy URL</button>
          </div>
          <p class='guide-lead'>Go to <strong>Settings → Indexers → + → Torznab → Custom</strong> and fill in:</p>
          <dl class='kv'>
            <dt>Name</dt><dd>Anime Release Index</dd>
            <dt>URL</dt><dd class='mono'>{torznabBaseUrl}</dd>
            <dt>API Path</dt><dd><span class='muted'>Leave blank (or </span><code class='mono'>/api</code><span class='muted'>)</span></dd>
            <dt>API Key</dt><dd><span class='muted'>Leave blank</span></dd>
            <dt>Categories</dt><dd class='mono'>2000, 5070</dd>
            <dt>RSS / Search</dt><dd>Enable RSS &amp; Search</dd>
          </dl>
          <p class='guide-note'>Radarr tests capabilities via <code>?t=caps</code> and polls verified arrivals automatically via RSS Sync.</p>
        </article>

        <article class='guide-card'>
          <div class='guide-top'>
            <h3>Prowlarr <span class='muted'>Sync to all *arr apps</span></h3>
            <button type='button' class='mini-btn' on:click={() => copyText(torznabBaseUrl, 'Torznab URL copied')}>Copy URL</button>
          </div>
          <p class='guide-lead'>Add the index once in Prowlarr and sync it automatically to Sonarr, Radarr, and any other *arr app:</p>
          <dl class='kv'>
            <dt>Indexer</dt><dd>Indexers → Add Indexer → <strong>Generic Torznab</strong></dd>
            <dt>URL</dt><dd class='mono'>{torznabBaseUrl}</dd>
            <dt>API Path</dt><dd><span class='muted'>Leave blank</span></dd>
            <dt>API Key</dt><dd><span class='muted'>Leave blank</span></dd>
            <dt>Sync Profile</dt><dd>Standard (RSS + Interactive + Automatic)</dd>
          </dl>
          <p class='guide-note'>Prowlarr reads <code>?t=caps</code> automatically to configure categories <code>5070</code> and <code>2000</code> across connected apps.</p>
        </article>

        <article class='guide-card'>
          <div class='guide-top'>
            <h3>qBittorrent / RSS clients</h3>
            <button type='button' class='mini-btn' on:click={() => copyText(rssBaseUrl, 'RSS URL copied')}>Copy URL</button>
          </div>
          <p class='guide-lead'>Subscribe directly in <strong>View → RSS Reader → New subscription</strong> (or FlexGet / Transmission):</p>
          <dl class='kv'>
            <dt>All verified</dt><dd class='mono'>{rssBaseUrl}</dd>
            <dt>Trusted 1080p</dt><dd class='mono'>{rssBaseUrl}?trusted=1&amp;q=1080p</dd>
            <dt>One show</dt><dd class='mono'>{rssBaseUrl}?anilistId=154587</dd>
            <dt>Enclosures</dt><dd>Direct <code>.torrent</code> link with <code>magnet:</code> fallback &amp; infohash</dd>
          </dl>
          <p class='guide-note'>Every item carries only releases that passed file and episode verification — no fakes, no executables, and no wrong-episode noise.</p>
        </article>
      </div>

      <div class='notes-card'>
        <h3>How RSS Sync &amp; ID queries work</h3>
        <ul>
          <li><strong>RSS Sync (every 15 minutes):</strong> When Sonarr/Radarr polls <code>/torznab?t=tvsearch</code> or <code>/torznab?t=search</code> with no query, the index streams the newest verified episode arrivals from <code>/latest.json</code> (up to 200 items, cached 60s).</li>
          <li><strong>Exact episode lookup:</strong> Passing <code>anilistid</code>, <code>malid</code>, or <code>anidbid</code> with <code>ep</code> returns every verified release for that exact episode — including MAL and AniDB split-cour episode crosswalks.</li>
          <li><strong>Public tracker attributes:</strong> Every item sets <code>downloadvolumefactor=0</code> (freeleech/public), <code>infohash</code>, <code>magneturl</code>, <code>size</code>, and measured <code>seeders</code> when known.</li>
        </ul>
      </div>
    </section>
  {/if}
</div>

<style>
  .api-page {
    padding: 8px 0 40px;
  }
  .back-link {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 0;
    padding: 4px 0;
    margin-bottom: 14px;
    background: transparent;
    color: var(--ink-2);
    font: inherit;
    font-size: 13.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .back-link:hover { color: var(--ink); }

  .title-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 20px;
    flex-wrap: wrap;
  }
  .api-head h1 {
    margin: 0;
    font-size: 28px;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: var(--ink);
  }
  .lead {
    margin: 8px 0 0;
    max-width: 660px;
    font-size: 14.5px;
    line-height: 1.5;
    color: var(--ink-2);
  }
  .head-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin-top: 4px;
  }
  .pill-btn {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 34px;
    padding: 0 12px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 9px;
    background: var(--raise);
    color: var(--ink);
    font: inherit;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    transition: background 100ms ease;
  }
  .pill-btn:hover { background: var(--raise-2); }
  .pill-btn.secondary { color: var(--ink-2); }
  .pill-btn.secondary:hover { color: var(--ink); }
  .copy-tag {
    padding: 2px 6px;
    border-radius: 5px;
    background: rgba(255, 255, 255, 0.1);
    font-size: 11.5px;
    color: var(--ink);
  }

  .api-tabs {
    display: flex;
    gap: 6px;
    margin-top: 22px;
    border-bottom: 1px solid var(--line);
  }
  .api-tabs button {
    position: relative;
    border: 0;
    background: transparent;
    padding: 9px 12px 10px;
    color: var(--ink-2);
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
  }
  .api-tabs button:hover, .api-tabs button.active { color: var(--ink); }
  .api-tabs button.active::after {
    content: '';
    position: absolute;
    left: 10px;
    right: 10px;
    bottom: 0;
    height: 2px;
    border-radius: 2px;
    background: rgba(236, 235, 231, 0.85);
  }
  .cnt {
    margin-left: 5px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--ink-3);
  }

  .api-section, .rss-section { margin-top: 20px; }

  .spec-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    color: var(--ink-3);
    margin-bottom: 14px;
  }
  .dot { opacity: 0.5; }

  .api-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    margin-bottom: 14px;
  }
  .tag-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .tag-pills button {
    height: 30px;
    padding: 0 11px;
    border: 0;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.06);
    color: var(--ink-2);
    font: inherit;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .tag-pills button:hover { background: rgba(255, 255, 255, 0.11); color: var(--ink); }
  .tag-pills button.active { background: rgba(255, 255, 255, 0.17); color: var(--ink); }

  .ep-search input {
    height: 32px;
    width: 220px;
    padding: 0 11px;
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 8px;
    background: var(--raise);
    color: var(--ink);
    font: inherit;
    font-size: 13px;
  }
  .ep-search input:focus { outline: 2px solid rgba(255, 255, 255, 0.3); outline-offset: 0; }

  .ep-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .ep-card {
    border-radius: 12px;
    background: var(--raise);
    overflow: hidden;
  }
  .ep-summary {
    display: grid;
    grid-template-columns: 54px minmax(0, auto) minmax(0, 1fr) 18px;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding: 13px 16px;
    border: 0;
    background: transparent;
    color: var(--ink);
    text-align: left;
    font: inherit;
    cursor: pointer;
    transition: background 100ms ease;
  }
  .ep-summary:hover { background: #2b2c32; }
  .method {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 22px;
    border-radius: 6px;
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.04em;
    background: rgba(74, 222, 128, 0.16);
    color: #bbf7d0;
  }
  .method.is-post {
    background: rgba(96, 165, 250, 0.18);
    color: #bfdbfe;
  }
  .ep-path {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--ink);
    word-break: break-all;
  }
  .ep-title {
    font-size: 13.5px;
    color: var(--ink-2);
    text-align: right;
  }
  .chev {
    color: var(--ink-3);
    transition: transform 120ms ease;
  }
  .ep-card.open .chev { transform: rotate(180deg); }

  .ep-body {
    padding: 4px 16px 18px;
    border-top: 1px solid var(--line);
  }
  .ep-desc {
    margin: 12px 0 0;
    font-size: 13.5px;
    line-height: 1.55;
    color: var(--ink-2);
  }
  .sub-block { margin-top: 16px; }
  .sub-block h3 {
    margin: 0 0 8px;
    font-size: 12.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--ink-3);
  }

  .table-wrap { overflow-x: auto; }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }
  th, td {
    text-align: left;
    padding: 7px 10px 7px 0;
    border-bottom: 1px solid var(--line);
    vertical-align: top;
  }
  th { color: var(--ink-3); font-weight: 600; font-size: 12px; }
  .req { color: #fca5a5; margin-left: 2px; font-weight: 700; }

  .resp-list { display: flex; flex-direction: column; gap: 8px; }
  .resp-row {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    font-size: 13px;
    color: var(--ink-2);
  }
  .status-code {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 38px;
    height: 22px;
    padding: 0 6px;
    border-radius: 6px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 11.5px;
    font-weight: 700;
    background: rgba(255, 255, 255, 0.08);
    color: var(--ink);
  }
  .status-code.is-ok { background: rgba(74, 222, 128, 0.16); color: #bbf7d0; }
  .status-code.is-warn { background: rgba(251, 191, 36, 0.18); color: #fde68a; }
  .status-code.is-err { background: rgba(248, 113, 113, 0.18); color: #fecaca; }
  .resp-info { flex: 1 1 auto; min-width: 0; }
  .resp-desc-line {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .resp-ct { font-size: 11.5px; }
  .resp-headers { margin-top: 4px; font-size: 12px; color: var(--ink-3); }
  .resp-folds {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 8px;
  }
  .resp-fold {
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.035);
    border: 1px solid rgba(255, 255, 255, 0.06);
    overflow: hidden;
  }
  .resp-fold summary {
    padding: 7px 11px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--ink-2);
    cursor: pointer;
    user-select: none;
    list-style: none;
    display: flex;
    align-items: center;
    gap: 7px;
  }
  .resp-fold summary::-webkit-details-marker { display: none; }
  .resp-fold summary::before {
    content: '▸';
    font-size: 11px;
    color: var(--ink-3);
    transition: transform 100ms ease;
  }
  .resp-fold[open] summary::before { transform: rotate(90deg); }
  .resp-fold summary:hover { color: var(--ink); background: rgba(255, 255, 255, 0.04); }
  .fold-wrap { position: relative; }
  .fold-copy {
    position: absolute;
    top: 8px;
    right: 8px;
    height: 26px;
    padding: 0 9px;
    font-size: 11.5px;
  }
  .fold-code {
    border-radius: 0;
    border-top: 1px solid var(--line);
    max-height: 320px;
    overflow: auto;
  }

  .code-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 6px;
  }
  .code-tabs { display: inline-flex; gap: 4px; }
  .code-tabs button {
    border: 0;
    border-radius: 6px;
    padding: 4px 9px;
    background: transparent;
    color: var(--ink-3);
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .code-tabs button.active { background: rgba(255, 255, 255, 0.1); color: var(--ink); }
  .code-box {
    margin: 0;
    padding: 12px 14px;
    border-radius: 9px;
    background: #17181c;
    color: #e4e3de;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12.5px;
    line-height: 1.5;
    overflow-x: auto;
    white-space: pre;
  }
  .code-box :global(.hl-key) { color: #93c5fd; }
  .code-box :global(.hl-str) { color: #86efac; }
  .code-box :global(.hl-num) { color: #fcd34d; }
  .code-box :global(.hl-type) { color: #c4b5fd; }
  .code-box :global(.hl-lit) { color: #fda4af; }
  .code-box :global(.hl-cm) { color: #7c7e87; font-style: italic; }
  .code-box :global(.hl-punc) { color: #7c7e87; }
  .result-box { max-height: 300px; overflow: auto; margin-top: 8px; }

  .try-block {
    padding-top: 14px;
    border-top: 1px solid var(--line);
  }
  .try-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 8px;
  }
  .try-head h3 { margin: 0; }
  .try-btn {
    height: 30px;
    padding: 0 12px;
    border: 0;
    border-radius: 7px;
    background: rgba(255, 255, 255, 0.16);
    color: var(--ink);
    font: inherit;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .try-btn:hover { background: rgba(255, 255, 255, 0.24); }
  .try-btn:disabled { opacity: 0.55; cursor: wait; }

  .try-inputs {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
    gap: 10px;
    margin-bottom: 10px;
  }
  .try-inputs label, .builder-grid label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--ink-2);
    font-weight: 600;
  }
  .try-inputs input, .builder-grid input[type='text'], .builder-grid select {
    height: 34px;
    padding: 0 10px;
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 8px;
    background: #1a1b1f;
    color: var(--ink);
    font: inherit;
    font-size: 13px;
  }
  .try-status {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    font-size: 12.5px;
  }
  .try-url { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .try-err { margin: 8px 0 0; font-size: 13px; color: #fca5a5; }

  /* RSS & *arr section */
  .builder-card {
    padding: 18px 20px;
    border-radius: 14px;
    background: var(--raise);
  }
  .builder-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 14px;
    flex-wrap: wrap;
    margin-bottom: 16px;
  }
  .builder-head h2 { margin: 0 0 4px; font-size: 17px; font-weight: 700; }
  .builder-head p { margin: 0; font-size: 13.5px; }

  .seg {
    display: inline-flex;
    padding: 3px;
    border-radius: 9px;
    background: #1a1b1f;
    gap: 2px;
  }
  .seg button {
    border: 0;
    border-radius: 6px;
    padding: 6px 12px;
    background: transparent;
    color: var(--ink-2);
    font: inherit;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .seg button.active { background: rgba(255, 255, 255, 0.14); color: var(--ink); }

  .builder-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
    gap: 12px;
    align-items: end;
  }
  .builder-grid .check-field {
    flex-direction: row;
    align-items: center;
    gap: 8px;
    height: 34px;
    font-size: 13px;
    color: var(--ink);
    cursor: pointer;
  }

  .url-out {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-top: 16px;
    padding: 10px 12px;
    border-radius: 10px;
    background: #17181c;
    flex-wrap: wrap;
  }
  .url-out code {
    flex: 1 1 240px;
    font-size: 13px;
    color: var(--ink);
    word-break: break-all;
  }
  .url-acts { display: flex; gap: 6px; flex: none; }

  .mini-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 30px;
    padding: 0 11px;
    border: 0;
    border-radius: 7px;
    background: rgba(255, 255, 255, 0.08);
    color: var(--ink);
    font: inherit;
    font-size: 12.5px;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
  }
  .mini-btn:hover { background: rgba(255, 255, 255, 0.16); }
  .mini-btn.primary { background: rgba(255, 255, 255, 0.18); }
  .mini-btn.primary:hover { background: rgba(255, 255, 255, 0.26); }

  .sec-title {
    margin: 28px 0 6px;
    font-size: 18px;
    font-weight: 700;
    color: var(--ink);
  }
  .sec-sub {
    margin: 0 0 16px;
    font-size: 14px;
    line-height: 1.5;
    color: var(--ink-2);
  }

  .guide-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
  }
  .guide-card {
    padding: 18px 20px;
    border-radius: 14px;
    background: var(--raise);
  }
  .guide-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 8px;
  }
  .guide-top h3 { margin: 0; font-size: 16px; font-weight: 700; }
  .guide-lead { margin: 0 0 12px; font-size: 13.5px; color: var(--ink-2); }

  .kv {
    display: grid;
    grid-template-columns: 124px minmax(0, 1fr);
    gap: 7px 12px;
    margin: 0;
    font-size: 13px;
  }
  .kv dt { color: var(--ink-3); font-weight: 600; }
  .kv dd { margin: 0; color: var(--ink); word-break: break-word; }

  .guide-note {
    margin: 12px 0 0;
    padding-top: 10px;
    border-top: 1px solid var(--line);
    font-size: 12.5px;
    line-height: 1.45;
    color: var(--ink-3);
  }

  .notes-card {
    margin-top: 16px;
    padding: 18px 20px;
    border-radius: 14px;
    background: var(--raise);
  }
  .notes-card h3 { margin: 0 0 10px; font-size: 15px; font-weight: 700; }
  .notes-card ul {
    margin: 0;
    padding-left: 18px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: 13.5px;
    line-height: 1.5;
    color: var(--ink-2);
  }
  .notes-card strong { color: var(--ink); }

  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .muted { color: var(--ink-3); }
  .muted-note { font-size: 14px; color: var(--ink-2); }
  .empty-box {
    padding: 24px;
    border-radius: 12px;
    background: var(--raise);
    text-align: center;
    font-size: 14px;
    color: var(--ink-2);
  }
  .inline-btn {
    border: 0;
    background: transparent;
    color: var(--ink);
    font: inherit;
    font-weight: 600;
    text-decoration: underline;
    cursor: pointer;
    margin-left: 6px;
  }
  p code, li code, dd code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.92em;
    padding: 1px 5px;
    border-radius: 5px;
    background: rgba(255, 255, 255, 0.07);
    color: var(--ink);
  }

  @media (max-width: 900px) {
    .guide-grid { grid-template-columns: 1fr; }
    .ep-summary { grid-template-columns: 52px minmax(0, 1fr) 18px; }
    .ep-title { grid-column: 1 / -1; text-align: left; font-size: 13px; }
  }
  @media (max-width: 639px) {
    .api-head h1 { font-size: 24px; }
    .ep-search, .ep-search input { width: 100%; }
    .kv { grid-template-columns: 1fr; gap: 2px; }
    .kv dt { margin-top: 6px; font-size: 11.5px; }
  }
</style>
