<script>
  import { onMount, onDestroy, tick, createEventDispatcher } from 'svelte'
  import { Search, Download, Send, Captions, Loader2, RefreshCw, ChevronDown, WifiOff, AlertCircle, Check } from 'lucide-svelte'
  import { toast } from 'svelte-sonner'
  import { settings } from '@/modules/settings.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import {
    SUBTITLE_SEARCH_LANGUAGES,
    normalizeSubtitleLang,
    searchOnlineSubtitlesWithMetadata,
    downloadOnlineSubtitleResult
  } from '@/modules/player/onlineSubtitles.js'
  import { cutText } from '@/modules/lib/cutText.js'

  /** @type {'player' | 'remote'} */
  export let mode = 'player'
  export let initialTitle = ''
  export let initialEpisode = null
  export let initialAnilistId = null
  export let initialMediaFormat = ''
  export let initialMediaObj = null
  export let targetLabel = 'TV'
  export let disabled = false
  export let autoSearch = true
  /** Set false when host chrome (e.g. TvRemoteModal) already displays an offline TV banner. */
  export let showOfflineNotice = true
  /**
   * Optional async handler called after downloading a subtitle:
   * `({ item, content, filename, asSecondary }) => Promise<boolean | void>`
   */
  export let onApply = null

  const dispatch = createEventDispatcher()

  const langSelectOptions = SUBTITLE_SEARCH_LANGUAGES.map((lang) => ({
    value: lang.code,
    label: `${lang.tag} · ${lang.label}`
  }))

  let rootEl = null
  let filtersEl = null
  let panelWidth = 0
  let filtersHasRightOverflow = false
  let queryTitle = String(initialTitle || '').trim()
  let queryEpisode = initialEpisode != null && initialEpisode !== '' ? String(initialEpisode) : ''
  let selectedLang = normalizeSubtitleLang($settings?.subtitleLanguage || 'eng')?.canonical || 'eng'

  let loading = false
  let hasSearched = false
  let results = []
  let searchMeta = { hasSubdlKey: false, hasJimakuKey: false, errors: [], resolvedTitle: '' }
  let langFilter = 'all'
  let busyKey = ''
  let appliedKey = ''
  let appliedTimer = null
  let searchSeq = 0
  let lastSeedSig = ''

  // Narrow-panel detection via ResizeObserver (Chrome 79 / webOS safe; avoids container queries).
  // Keeps full-width filenames in narrow panels (e.g. 488px Desktop Remote and Phone Portrait),
  // while letting >= 520px Desktop/TV Player panels use the crisp side-by-side 3-column layout.
  $: isNarrow = panelWidth > 0 ? panelWidth < 520 : (mode === 'remote' && !$phoneLayout)
  $: useSelectMenu = SUPPORTS.isTV || !$phoneLayout

  // Sync seed values when the active show/episode changes (e.g. TV starts a different episode while Remote is open).
  $: seedSig = `${initialAnilistId || ''}|${initialTitle || ''}|${initialEpisode ?? ''}`
  $: if (seedSig !== lastSeedSig) {
    lastSeedSig = seedSig
    const nextTitle = String(initialTitle || '').trim()
    const nextEp = initialEpisode != null && initialEpisode !== '' ? String(initialEpisode) : ''
    if (nextTitle) queryTitle = nextTitle
    if (nextEp || initialEpisode === null) queryEpisode = nextEp
    if (autoSearch && (nextTitle || initialAnilistId)) {
      runSearch()
    }
  }

  $: langCounts = (() => {
    const map = new Map()
    for (const r of results) {
      const tag = r.langTag || 'SUB'
      map.set(tag, (map.get(tag) || 0) + 1)
    }
    return [...map.entries()].map(([tag, count]) => ({ tag, count }))
  })()

  $: if (langFilter !== 'all' && !langCounts.some((c) => c.tag === langFilter)) {
    langFilter = 'all'
  }

  $: if (langCounts.length > 1) {
    tick().then(syncFilterOverflow)
  } else {
    filtersHasRightOverflow = false
  }

  $: visibleResults = langFilter === 'all'
    ? results
    : results.filter((r) => (r.langTag || 'SUB') === langFilter)

  $: isOfflineError = Boolean(
    hasSearched &&
    !results.length &&
    searchMeta.errors.length &&
    typeof navigator !== 'undefined' &&
    navigator.onLine === false
  )
  $: hasFatalError = Boolean(hasSearched && !results.length && searchMeta.errors.length)
  $: hasPartialError = Boolean(results.length && searchMeta.errors.length)
  $: searchIsQuiet = Boolean(hasSearched && results.length > 0)
  $: friendlyErrorText = formatFriendlySubtitleError(searchMeta.errors)
  $: liveAnnouncement = loading
    ? 'Searching subtitle sources'
    : (hasSearched
        ? (visibleResults.length
            ? `${visibleResults.length} subtitle${visibleResults.length === 1 ? '' : 's'} found`
            : (hasFatalError ? (isOfflineError ? 'Offline' : friendlyErrorText) : 'No online subtitles found'))
        : '')

  function syncFilterOverflow () {
    if (!filtersEl) {
      filtersHasRightOverflow = false
      return
    }
    filtersHasRightOverflow = (filtersEl.scrollWidth - filtersEl.clientWidth - filtersEl.scrollLeft) > 2
  }

  /**
   * Convert raw network/provider error strings into calm product copy while keeping details in console.
   */
  function formatFriendlySubtitleError (errors) {
    if (!Array.isArray(errors) || !errors.length) return ''
    const first = String(errors[0] || '')
    const providerMatch = first.match(/^(OpenSubtitles|SubDL|Jimaku|AnimeTosho)\b/i)
    const provider = providerMatch ? providerMatch[1] : 'Subtitle sources'
    if (/\b429\b/.test(first)) return `${provider} is temporarily rate-limited. Try again shortly.`
    if (/\b401\b|\b403\b/.test(first)) return `${provider} rejected the API key. Check Settings > Player.`
    if (/timeout|aborted/i.test(first)) return `${provider} timed out. Try again in a moment.`
    if (/\b5\d\d\b/.test(first)) return `${provider} is temporarily unavailable. Try again shortly.`
    if (/failed to fetch|network|enotfound|econn/i.test(first)) {
      return `${provider} could not be reached. Check your connection and try again.`
    }
    return `${provider} did not respond. Try again in a moment.`
  }

  function formatFriendlyDownloadError (rawError) {
    const raw = String(rawError || '').trim()
    if (!raw) return 'Try another result.'
    if (/15 MB|ZIP|empty or binary|unsupported/i.test(raw)) return raw
    if (/\b429\b/.test(raw)) return 'Provider rate-limited this download. Try again shortly.'
    if (/timeout|abort/i.test(raw)) return 'Download timed out. Try another result.'
    if (/\b4\d\d\b|\b5\d\d\b/.test(raw)) return 'The subtitle file could not be fetched from this provider. Try another result.'
    if (/failed to fetch|network|enotfound|econn/i.test(raw)) return 'Check your connection and try again.'
    return 'Try another result.'
  }

  /**
   * Split scene/fansub filenames into text vs separator tokens so `<wbr>` provides clean
   * break points without polluting copied text with zero-width characters, dimmed separators
   * help release words stand out, and short trailing tails (<= 8 chars like `.en`, `2.0-Owl`)
   * stay attached instead of stranding onto an orphan line.
   */
  function tokenizeReleaseName (raw) {
    const text = String(raw || '')
    const parts = text.split(/([._\]\)\/\+])/)
    const out = []
    let cursor = 0
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i]
      if (!seg) continue
      cursor += seg.length
      const remaining = text.length - cursor
      const isSep = /^[._\]\)\/\+]$/.test(seg)
      if (!isSep) {
        const sub = seg.split(/(?=[\[\(])/)
        for (let j = 0; j < sub.length; j++) {
          if (j > 0 && sub[j - 1] && !/\s$/.test(sub[j - 1])) out.push({ text: '', sep: false, brk: true })
          if (sub[j]) out.push({ text: sub[j], sep: false, brk: false })
        }
      } else {
        out.push({ text: seg, sep: true, brk: remaining > 8 })
      }
    }
    return out
  }

  function parseEpisodeInput () {
    const raw = String(queryEpisode ?? '').trim()
    if (!raw) return null
    const n = Number(raw)
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null
  }

  async function syncTvFocusAfterSearch () {
    if (!SUPPORTS.isTV || !rootEl) return
    const active = document.activeElement
    const parkedOnShellOrSearch = !active ||
      active === document.body ||
      active.classList?.contains('osub-search-btn') ||
      active.classList?.contains('online-subs-card')
    if (!parkedOnShellOrSearch) return
    await tick()
    const target = results.length
      ? rootEl.querySelector('.osub-act-primary:not([disabled])')
      : rootEl.querySelector('.osub-empty button:not([disabled]), .osub-title-input, .osub-search-btn:not([disabled])')
    target?.focus?.({ preventScroll: true })
  }

  export async function runSearch () {
    const cleanTitle = String(queryTitle || '').trim()
    const epNum = parseEpisodeInput()
    if (!cleanTitle && !initialAnilistId) {
      toast.info('Enter an anime title to search')
      return
    }
    const seq = ++searchSeq
    const hadNoResults = results.length === 0
    loading = true
    hasSearched = true
    langFilter = 'all'
    try {
      const sameAsSeed = Boolean(
        initialAnilistId &&
        cleanTitle.toLowerCase() === String(initialTitle || '').trim().toLowerCase()
      )
      const res = await searchOnlineSubtitlesWithMetadata({
        title: cleanTitle,
        episode: epNum,
        anilistId: sameAsSeed ? initialAnilistId : null,
        mediaFormat: sameAsSeed ? initialMediaFormat : '',
        mediaObj: sameAsSeed ? initialMediaObj : null,
        preferredLang: selectedLang
      })
      if (seq !== searchSeq) return
      const nextErrors = Array.isArray(res?.errors) ? res.errors : []
      if (nextErrors.length) console.debug('[online-subtitles] provider errors:', nextErrors)
      results = Array.isArray(res?.results) ? res.results : []
      searchMeta = {
        hasSubdlKey: Boolean(res?.hasSubdlKey),
        hasJimakuKey: Boolean(res?.hasJimakuKey),
        errors: nextErrors,
        resolvedTitle: res?.resolvedTitle || cleanTitle
      }
      dispatch('results', { count: results.length, results })
    } catch (err) {
      if (seq !== searchSeq) return
      console.debug('[online-subtitles] search failed:', err)
      results = []
      searchMeta = {
        hasSubdlKey: Boolean($settings?.subdlApiKey),
        hasJimakuKey: Boolean($settings?.jimakuApiKey),
        errors: [String(err?.message || err)],
        resolvedTitle: cleanTitle
      }
    } finally {
      if (seq === searchSeq) {
        loading = false
        if (hadNoResults || !results.length) {
          syncTvFocusAfterSearch()
        }
      }
    }
  }

  async function pickResult (item, asSecondary = false) {
    if (!item?.url || busyKey || disabled) return
    const key = `${item.id}:${asSecondary ? 'sec' : 'pri'}`
    busyKey = key
    try {
      const dl = await downloadOnlineSubtitleResult(item, { episode: parseEpisodeInput() })
      if (!dl.ok || !dl.content) {
        if (dl.error) console.debug('[online-subtitles] download failed:', dl.error)
        toast.error('Could not download subtitle', { description: formatFriendlyDownloadError(dl.error) })
        return
      }
      const payload = {
        item,
        content: dl.content,
        filename: dl.filename || item.name || 'Online.srt',
        asSecondary
      }
      if (typeof onApply === 'function') {
        await onApply(payload)
      }
      dispatch('apply', payload)
      appliedKey = key
      clearTimeout(appliedTimer)
      appliedTimer = setTimeout(() => {
        if (appliedKey === key) appliedKey = ''
      }, 2200)
    } finally {
      if (busyKey === key) busyKey = ''
    }
  }

  function handleChipFocus (e) {
    try { e.currentTarget?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' }) } catch {}
    syncFilterOverflow()
  }

  function handleFilterWheel (e) {
    const el = e.currentTarget
    if (!el || el.scrollWidth <= el.clientWidth) return
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault()
      el.scrollLeft += e.deltaY
      syncFilterOverflow()
    }
  }

  function handleLangChanged () {
    if (hasSearched && (queryTitle || initialAnilistId)) runSearch()
  }

  let ro = null
  onMount(() => {
    if (rootEl) {
      panelWidth = Math.round(rootEl.getBoundingClientRect().width)
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver((entries) => {
          const w = Math.round(entries[0]?.contentRect?.width || 0)
          if (w > 0) panelWidth = w
          syncFilterOverflow()
        })
        ro.observe(rootEl)
      }
    }
    if (autoSearch && !hasSearched && (queryTitle || initialAnilistId)) {
      runSearch()
    }
  })

  onDestroy(() => {
    ro?.disconnect()
    clearTimeout(appliedTimer)
  })
</script>

<div class='osub-root' class:is-remote={mode === 'remote'} class:is-narrow={isNarrow} bind:this={rootEl}>
  <span class='osub-sr-only' aria-live='polite'>{liveAnnouncement}</span>
  <form class='osub-form' on:submit|preventDefault={runSearch}>
    <div class='osub-inputs'>
      <div class='osub-title-wrap'>
        <Search size='14' strokeWidth='2.2' class='osub-title-ico' aria-hidden='true' />
        <input
          type='text'
          class='ui-input osub-title-input'
          placeholder='Anime title'
          aria-label='Anime title'
          bind:value={queryTitle}
          autocomplete='off'
        />
      </div>
      <div class='osub-controls-row'>
        <div class='osub-ep-wrap'>
          <span class='osub-ep-prefix' aria-hidden='true'>Ep</span>
          <input
            type='number'
            class='ui-input osub-ep-input'
            placeholder='1'
            aria-label='Episode number'
            min='1'
            max='9999'
            inputmode='numeric'
            bind:value={queryEpisode}
          />
        </div>
        <div class='osub-lang-wrap'>
          {#if useSelectMenu}
            <SelectMenu
              variant='control'
              searchable={!SUPPORTS.isTV}
              searchPlaceholder='Filter languages'
              label='Subtitle language'
              options={langSelectOptions}
              bind:value={selectedLang}
              class='osub-lang-menu'
              on:change={handleLangChanged}
            />
          {:else}
            <select
              class='ui-input osub-lang-select'
              aria-label='Subtitle language'
              bind:value={selectedLang}
              on:change={handleLangChanged}
            >
              {#each SUBTITLE_SEARCH_LANGUAGES as lang (lang.code)}
                <option value={lang.code}>{lang.tag} · {lang.label}</option>
              {/each}
            </select>
            <ChevronDown size='14' strokeWidth='2.2' class='osub-select-ico' aria-hidden='true' />
          {/if}
        </div>
        <button
          type='submit'
          class='ui-btn ui-btn-sm osub-search-btn'
          class:ui-btn-primary={!searchIsQuiet}
          class:ui-btn-quiet={searchIsQuiet}
          disabled={loading}
          aria-label={loading ? 'Searching online subtitles' : 'Search online subtitles'}
          data-dpad-entry={SUPPORTS.isTV && !results.length ? '' : undefined}
        >
          {#if loading}
            <Loader2 size='15' strokeWidth='2.3' class='osub-spin' />
          {:else}
            <Search size='15' strokeWidth='2.3' />
          {/if}
          <span class='osub-search-label'>{loading ? 'Searching' : 'Search'}</span>
        </button>
      </div>
    </div>
  </form>

  {#if langCounts.length > 1}
    <div class='osub-filters-wrap'>
      <div
        class='osub-filters'
        class:has-overflow-right={filtersHasRightOverflow}
        role='group'
        aria-label='Filter subtitle language'
        bind:this={filtersEl}
        on:scroll={syncFilterOverflow}
        on:wheel={handleFilterWheel}
      >
        <button
          type='button'
          class='ui-seg-btn osub-filter-tab'
          class:active={langFilter === 'all'}
          aria-pressed={langFilter === 'all'}
          on:focus={handleChipFocus}
          on:click={() => { langFilter = 'all' }}
        >All <span class='osub-count'>{results.length}</span></button>
        {#each langCounts as c (c.tag)}
          <button
            type='button'
            class='ui-seg-btn osub-filter-tab'
            class:active={langFilter === c.tag}
            aria-pressed={langFilter === c.tag}
            on:focus={handleChipFocus}
            on:click={() => { langFilter = c.tag }}
          >{c.tag} <span class='osub-count'>{c.count}</span></button>
        {/each}
      </div>
    </div>
  {/if}

  {#if mode === 'remote' && disabled && showOfflineNotice}
    <div class='osub-notice' role='status'>Connect to a TV to send subtitles. You can still browse results below.</div>
  {:else if hasPartialError}
    <div class='osub-notice' role='status'>{friendlyErrorText}</div>
  {/if}

  <div class='osub-scroll' aria-busy={loading}>
    {#if loading && !results.length}
      <div class='osub-state' role='status'>
        <Loader2 size='18' strokeWidth='2.2' class='osub-spin' />
        <span>Searching subtitle sources...</span>
      </div>
    {:else if visibleResults.length}
      <div class='osub-list' class:is-busy={loading} role='list' aria-label='Online subtitle results'>
        {#each visibleResults as item, idx (item.id)}
          {@const priKey = `${item.id}:pri`}
          {@const secKey = `${item.id}:sec`}
          {@const priBusy = busyKey === priKey}
          {@const secBusy = busyKey === secKey}
          {@const priDone = appliedKey === priKey}
          {@const secDone = appliedKey === secKey}
          {@const fullName = item.label || item.name}
          {@const nameId = `osub-name-${mode}-${idx}`}
          {@const primaryLabel = mode === 'remote' ? `Send subtitle to ${targetLabel || 'TV'}` : 'Load subtitle'}
          {@const dualLabel = mode === 'remote' ? `Send as secondary dual subtitle to ${targetLabel || 'TV'}` : 'Load as secondary dual subtitle'}
          <div class='osub-row' role='listitem'>
            {#if !isNarrow && item.langTag}
              <span class='osub-lang-pill'>{item.langTag}</span>
            {/if}
            <div
              class='osub-row-name'
              id={nameId}
              title={!$phoneLayout ? fullName : undefined}
              use:cutText
            >
              {#each tokenizeReleaseName(fullName) as part}{#if part.sep}<span class='osub-sep'>{part.text}</span>{#if part.brk}<wbr />{/if}{:else if part.brk}<wbr />{:else}{part.text}{/if}{/each}
            </div>
            <div class='osub-meta'>
              {#if isNarrow && item.langTag}
                <span class='osub-lang-pill osub-lang-inline'>{item.langTag}</span>
              {/if}
              <span class='osub-meta-text'>{item.source}{item.format ? ` · ${item.format}` : ''}</span>
              {#if item.matchesEp}
                <span class='osub-meta-sep' aria-hidden='true'>·</span>
                <span class='osub-match-dot'>Ep match</span>
              {/if}
            </div>
            <div class='osub-actions'>
              <button
                type='button'
                class='ui-btn ui-btn-quiet ui-btn-sm osub-act-primary'
                disabled={disabled || Boolean(busyKey)}
                aria-label={primaryLabel}
                aria-describedby={nameId}
                title={disabled ? 'Connect to a TV to send subtitles' : undefined}
                data-dpad-entry={SUPPORTS.isTV && idx === 0 ? '' : undefined}
                on:click={() => pickResult(item, false)}
              >
                {#if priBusy}
                  <Loader2 size='14' strokeWidth='2.3' class='osub-spin' />
                  <span>{mode === 'remote' ? 'Sending' : 'Loading'}</span>
                {:else if priDone}
                  <Check size='14' strokeWidth='2.4' class='osub-done-ico' />
                  <span>{mode === 'remote' ? 'Sent' : 'Loaded'}</span>
                {:else if mode === 'remote'}
                  <Send size='13' strokeWidth='2.2' />
                  <span>Send</span>
                {:else}
                  <Download size='13' strokeWidth='2.2' />
                  <span>Load</span>
                {/if}
              </button>
              <button
                type='button'
                class='ui-btn ui-btn-ghost ui-btn-sm osub-act-dual'
                disabled={disabled || Boolean(busyKey)}
                aria-describedby={nameId}
                aria-label={dualLabel}
                title={!SUPPORTS.isTV ? (disabled ? 'Connect to a TV to send subtitles' : dualLabel) : undefined}
                on:click={() => pickResult(item, true)}
              >
                {#if secBusy}
                  <Loader2 size='14' strokeWidth='2.3' class='osub-spin' />
                {:else if secDone}
                  <Check size='14' strokeWidth='2.4' class='osub-done-ico' />
                {:else}
                  <Captions size='14' strokeWidth='2.1' />
                {/if}
                <span>{secDone ? (mode === 'remote' ? 'Sent' : 'Loaded') : 'Dual'}</span>
              </button>
            </div>
          </div>
        {/each}
      </div>
    {:else if hasFatalError}
      <div class='osub-state osub-empty' role='status'>
        {#if isOfflineError}
          <WifiOff size='20' strokeWidth='2' class='osub-state-ico' aria-hidden='true' />
          <div class='osub-empty-title'>You appear to be offline</div>
          <div class='osub-empty-hint'>Reconnect to the internet and try searching again.</div>
        {:else}
          <AlertCircle size='20' strokeWidth='2' class='osub-state-ico' aria-hidden='true' />
          <div class='osub-empty-title'>Could not reach subtitle sources</div>
          <div class='osub-empty-hint'>{friendlyErrorText}</div>
        {/if}
        <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' disabled={loading} on:click={runSearch}>
          <RefreshCw size='14' strokeWidth='2.2' />
          <span>Retry search</span>
        </button>
      </div>
    {:else if hasSearched}
      <div class='osub-state osub-empty' role='status'>
        <div class='osub-empty-title'>No online subtitles found</div>
        <div class='osub-empty-hint'>
          {#if !searchMeta.hasSubdlKey || !searchMeta.hasJimakuKey}
            Try another language or title, or add optional API keys in Settings &gt; Player for
            {[!searchMeta.hasSubdlKey ? 'SubDL (multi-language)' : '', !searchMeta.hasJimakuKey ? 'Jimaku (Japanese)' : ''].filter(Boolean).join(' and ')}.
          {:else}
            Try editing the title, episode number, or language above.
          {/if}
        </div>
        <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' disabled={loading} on:click={runSearch}>
          <RefreshCw size='14' strokeWidth='2.2' />
          <span>Retry search</span>
        </button>
      </div>
    {:else}
      <div class='osub-state osub-empty' role='status'>
        <div class='osub-empty-title'>Search online subtitles</div>
        <div class='osub-empty-hint'>Enter an anime title and episode number, then press Search.</div>
      </div>
    {/if}
  </div>
</div>

<style>
  .osub-root {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-height: 0;
    flex: 1 1 auto;
  }
  .osub-sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  .osub-form {
    flex-shrink: 0;
  }
  .osub-inputs {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .osub-title-wrap {
    position: relative;
    display: flex;
    align-items: center;
    flex: 1 1 auto;
    min-width: 0;
  }
  .osub-title-wrap :global(.osub-title-ico) {
    position: absolute;
    left: 11px;
    color: var(--ink-muted);
    pointer-events: none;
  }
  /* Canonical borderless .ui-input: contrast comes strictly from surface fill ladder at rest */
  .osub-title-input,
  .osub-ep-input,
  .osub-lang-select {
    background-color: var(--osub-field-bg, var(--surface-canvas));
    border: 0;
    user-select: text;
  }
  .osub-title-input {
    width: 100%;
    min-width: 0;
    min-height: 36px;
    height: 36px;
    padding-left: 32px;
    font-size: 13px;
  }
  .osub-controls-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .osub-ep-wrap {
    position: relative;
    display: flex;
    align-items: center;
    flex: 0 0 82px;
    width: 82px;
  }
  .osub-ep-prefix {
    position: absolute;
    left: 9px;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--ink-muted);
    pointer-events: none;
  }
  .osub-ep-input {
    width: 100%;
    min-height: 36px;
    height: 36px;
    padding-left: 28px;
    padding-right: 8px;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    -moz-appearance: textfield;
    appearance: textfield;
  }
  .osub-ep-input::-webkit-inner-spin-button,
  .osub-ep-input::-webkit-outer-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }
  .osub-lang-wrap {
    position: relative;
    display: flex;
    align-items: center;
    flex: 1 1 auto;
    min-width: 0;
  }
  .osub-lang-wrap :global(.menu-main.menu-control) {
    width: 100%;
    height: 36px;
    min-height: 36px;
    padding: 0 10px 0 11px;
    font-size: 13px;
    background-color: var(--osub-field-bg, var(--surface-canvas));
  }
  .osub-lang-select {
    width: 100%;
    min-width: 0;
    min-height: 36px;
    height: 36px;
    padding-right: 28px;
    font-size: 13px;
  }
  .osub-lang-select option {
    background: var(--dark-color-light);
    color: var(--ink-strong);
  }
  .osub-lang-wrap :global(.osub-select-ico) {
    position: absolute;
    right: 10px;
    color: var(--ink-muted);
    pointer-events: none;
  }
  .osub-search-btn {
    flex-shrink: 0;
    --ui-btn-height: 36px;
    --ui-btn-px: 13px;
    --ui-btn-gap: 6px;
    --ui-btn-font-size: 12.5px;
  }

  /* Language filter strip: quiet transparent-at-rest .ui-seg-btn tabs; fade only when overflowing */
  .osub-filters-wrap {
    position: relative;
    flex-shrink: 0;
    min-width: 0;
  }
  .osub-filters {
    display: flex;
    flex-wrap: nowrap;
    gap: 2px;
    overflow-x: auto;
    padding: 1px 0 2px;
    scrollbar-width: none;
  }
  .osub-filters.has-overflow-right {
    padding-right: 24px;
    -webkit-mask-image: linear-gradient(to right, #000 0%, #000 84%, transparent 100%);
    mask-image: linear-gradient(to right, #000 0%, #000 84%, transparent 100%);
  }
  .osub-filters::-webkit-scrollbar {
    display: none;
  }
  :global(:root:not(.phone):not(.tv)) .osub-root:not(.is-remote) .osub-filters {
    flex-wrap: wrap;
    overflow-x: visible;
    padding: 1px 0 2px;
    -webkit-mask-image: none;
    mask-image: none;
  }
  .osub-filter-tab {
    position: relative;
    flex-shrink: 0;
    --ui-seg-height: 28px;
    padding: 0 9px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    gap: 4px;
  }
  .osub-count {
    opacity: 0.62;
    font-weight: 500;
  }
  .osub-notice {
    flex-shrink: 0;
    font-size: 11.5px;
    line-height: 1.35;
    color: var(--ink-muted);
    padding: 0;
  }

  /* Clean scroll area (no bottom mask ghosting on buttons or scrollbar) */
  .osub-scroll {
    display: flex;
    flex-direction: column;
    min-height: 0;
    flex: 1 1 auto;
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
    touch-action: pan-y;
    -webkit-overflow-scrolling: touch;
    border-top: 1px solid var(--hairline-subtle);
    padding-bottom: 6px;
  }
  .osub-list {
    display: flex;
    flex-direction: column;
    transition: opacity 0.14s ease;
  }
  .osub-list.is-busy {
    opacity: 0.55;
    pointer-events: none;
  }
  /* Panel-width-aware grid:
     - Wide panel (>= 520px): [lang] | [name / meta] | [actions]
     - Narrow panel (< 520px, Phone Portrait & 488px Desktop Remote): full-width filename on line 1, [lang] meta | actions on line 2 */
  .osub-row {
    display: grid;
    grid-template-columns: 34px minmax(0, 1fr) auto;
    grid-template-rows: auto auto;
    grid-template-areas:
      'lang name actions'
      'lang meta actions';
    align-items: center;
    column-gap: 10px;
    row-gap: 3px;
    padding: 9px 10px 9px 0;
    border-bottom: 1px solid var(--hairline-subtle);
    flex-shrink: 0;
  }
  .osub-root.is-narrow .osub-row {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      'name name'
      'meta actions';
    column-gap: 8px;
    row-gap: 4px;
    padding: 8px 10px 8px 0;
  }
  .osub-row:last-child {
    border-bottom: 0;
  }
  .osub-lang-pill {
    grid-area: lang;
    align-self: start;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 34px;
    margin-top: 1px;
    padding: 1px 4px;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--surface-subtle-hover);
    color: var(--ink-strong);
    font-size: 10.5px;
    font-weight: 700;
    letter-spacing: 0.03em;
    line-height: 1.45;
    text-align: center;
  }
  .osub-lang-pill.osub-lang-inline {
    grid-area: auto;
    align-self: center;
    width: auto;
    min-width: 30px;
    padding: 1px 6px;
    margin-top: 0;
  }
  .osub-row-name {
    grid-area: name;
    min-width: 0;
    font-size: 13px;
    line-height: 1.38;
    font-weight: 500;
    color: var(--ink-strong);
    word-break: normal;
    overflow-wrap: break-word;
    user-select: text;
    max-height: 2.95em;
    overflow: hidden;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  .osub-sep {
    color: var(--ink-muted);
  }
  .osub-meta {
    grid-area: meta;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }
  .osub-meta-text,
  .osub-meta-sep {
    font-size: 11.5px;
    line-height: 1.3;
    color: var(--ink-muted);
    font-variant-numeric: tabular-nums;
  }
  .osub-match-dot {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--completed-color);
  }
  .osub-actions {
    grid-area: actions;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 5px;
    flex-shrink: 0;
  }
  .osub-actions :global(.osub-done-ico) {
    color: var(--completed-color);
  }
  .osub-act-primary {
    --ui-btn-height: 30px;
    --ui-btn-px: 10px;
    --ui-btn-gap: 5px;
    --ui-btn-font-size: 12px;
    --ui-btn-font-weight: 600;
  }
  .osub-act-dual {
    --ui-btn-height: 30px;
    --ui-btn-px: 8px;
    --ui-btn-gap: 4px;
    --ui-btn-font-size: 12px;
    --ui-btn-font-weight: 600;
  }
  .osub-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 28px 14px;
    text-align: center;
    color: var(--ink-muted);
    font-size: 13px;
  }
  .osub-state :global(.osub-state-ico) {
    color: var(--ink-muted);
  }
  .osub-empty-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--ink-strong);
  }
  .osub-empty-hint {
    max-width: 400px;
    font-size: 12.5px;
    line-height: 1.45;
    color: var(--ink-muted);
  }
  :global(.osub-spin) {
    animation: osub-rotate 0.9s linear infinite;
  }
  @keyframes osub-rotate {
    to { transform: rotate(360deg); }
  }

  /* Wide player (>= 560px): single ultra-compact search bar row so results fill the screen */
  @media (min-width: 560px) {
    .osub-root:not(.is-remote) .osub-inputs {
      flex-direction: row;
      align-items: center;
      gap: 8px;
    }
    .osub-root:not(.is-remote) .osub-controls-row {
      flex: 0 0 auto;
    }
    .osub-root:not(.is-remote) .osub-lang-wrap {
      width: 152px;
      flex: 0 0 152px;
    }
  }

  /* Phone touch ergonomics: >= 36px touch targets, flush right edge (no desktop scrollbar inset) */
  :global(:root.phone:not(.tv)) .osub-row,
  :global(:root.phone:not(.tv)) .osub-root.is-narrow .osub-row {
    padding: 8px 0;
  }
  :global(:root.phone:not(.tv)) .osub-act-primary,
  :global(:root.phone:not(.tv)) .osub-act-dual,
  :global(:root.phone:not(.tv)) .osub-search-btn {
    min-height: 36px;
    --ui-btn-height: 36px;
  }
  :global(:root.phone:not(.tv)) .osub-filter-tab {
    --ui-seg-height: 36px;
    padding: 0 10px;
  }
  :global(:root.phone:not(.tv)) .osub-actions {
    gap: 6px;
  }

  /* Landscape phone (both Player and Remote): single-row search + side-by-side rows */
  @media (max-height: 520px) and (min-width: 520px) {
    .osub-root {
      gap: 4px;
    }
    .osub-inputs {
      flex-direction: row;
      align-items: center;
      gap: 6px;
    }
    .osub-controls-row {
      flex: 0 0 auto;
    }
    .osub-ep-wrap {
      flex: 0 0 72px;
      width: 72px;
    }
    .osub-lang-wrap {
      width: 132px;
      flex: 0 0 132px;
    }
    .osub-search-label {
      display: none;
    }
    .osub-search-btn {
      --ui-btn-px: 10px;
      --ui-btn-min-width: 36px;
    }
    .osub-root .osub-row,
    .osub-root.is-narrow .osub-row {
      grid-template-columns: auto minmax(0, 1fr) auto;
      grid-template-areas:
        'lang name actions'
        'lang meta actions';
      column-gap: 10px;
      row-gap: 2px;
      padding: 6px 6px 6px 0;
    }
    :global(:root.phone:not(.tv)) .osub-root .osub-row,
    :global(:root.phone:not(.tv)) .osub-root.is-narrow .osub-row {
      padding: 6px 0;
    }
  }

  /* TV: sofa-readable scaling, SelectMenu sizing, SVG scale, and focus headroom */
  :global(:root.tv) .osub-scroll {
    scroll-padding-block: 4rem;
  }
  :global(:root.tv) .osub-filters {
    padding: 0.6rem 1.2rem;
    margin: -0.6rem -1.2rem;
  }
  :global(:root.tv) .osub-filters.has-overflow-right {
    padding-right: 3rem;
    -webkit-mask-image: linear-gradient(to right, #000 0%, #000 calc(100% - 2.6rem), transparent 100%);
    mask-image: linear-gradient(to right, #000 0%, #000 calc(100% - 2.6rem), transparent 100%);
  }
  :global(:root.tv) .osub-root:not(.is-remote) .osub-lang-wrap {
    width: 22rem;
    flex: 0 0 22rem;
  }
  :global(:root.tv) .osub-lang-wrap :global(.menu-main.menu-control) {
    height: 4.2rem;
    min-height: 4.2rem;
    font-size: 1.55rem;
    padding: 0 1.2rem;
    background-color: var(--osub-field-bg, var(--surface-canvas));
  }
  :global(:root.tv) .osub-row {
    padding: 1.2rem 1.2rem 1.2rem 0.6rem;
    column-gap: 1.4rem;
    row-gap: 0.35rem;
  }
  :global(:root.tv) .osub-row-name {
    font-size: 1.65rem;
  }
  :global(:root.tv) .osub-meta-text,
  :global(:root.tv) .osub-meta-sep,
  :global(:root.tv) .osub-match-dot,
  :global(:root.tv) .osub-notice {
    font-size: 1.55rem;
  }
  :global(:root.tv) .osub-lang-pill {
    min-width: 3.6rem;
    font-size: 1.4rem;
    padding: 0.2rem 0.7rem;
    margin-top: 0.2rem;
  }
  :global(:root.tv) .osub-row {
    grid-template-columns: 4.4rem minmax(0, 1fr) auto;
  }
  :global(:root.tv) .osub-lang-pill {
    width: 4.4rem;
  }
  :global(:root.tv) .osub-filter-tab {
    --ui-seg-height: 4rem;
    font-size: 1.5rem;
    padding: 0 1.2rem;
  }
  :global(:root.tv) .osub-act-primary,
  :global(:root.tv) .osub-act-dual,
  :global(:root.tv) .osub-search-btn {
    --ui-btn-height: 4.2rem;
    --ui-btn-font-size: 1.55rem;
    --ui-btn-px: 1.35rem;
  }
  :global(:root.tv) .osub-search-btn :global(svg),
  :global(:root.tv) .osub-actions :global(svg) {
    width: 1.65rem;
    height: 1.65rem;
  }
  :global(:root.tv) .osub-state :global(svg) {
    width: 2.2rem;
    height: 2.2rem;
  }
  :global(:root.tv) .osub-title-input,
  :global(:root.tv) .osub-ep-input,
  :global(:root.tv) .osub-lang-select {
    min-height: 4.2rem;
    height: 4.2rem;
    font-size: 1.55rem;
  }
  :global(:root.tv) .osub-title-wrap :global(.osub-title-ico) {
    width: 1.7rem;
    height: 1.7rem;
    left: 1.2rem;
  }
  :global(:root.tv) .osub-lang-wrap :global(.osub-select-ico) {
    width: 1.7rem;
    height: 1.7rem;
    right: 1.1rem;
  }
  :global(:root.tv) .osub-lang-select {
    padding-right: 3.4rem;
  }
  :global(:root.tv) .osub-ep-wrap {
    flex: 0 0 9.6rem;
    width: 9.6rem;
  }
  :global(:root.tv) .osub-ep-prefix {
    font-size: 1.4rem;
    left: 1rem;
  }
  :global(:root.tv) .osub-ep-input {
    padding-left: 3.6rem;
  }
  :global(:root.tv) .osub-title-input {
    padding-left: 3.8rem;
  }
  :global(:root.tv) .osub-state,
  :global(:root.tv) .osub-empty-hint {
    font-size: 1.5rem;
  }
  :global(:root.tv) .osub-empty-title {
    font-size: 1.85rem;
  }
</style>
