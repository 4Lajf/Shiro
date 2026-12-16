<script>
  import { onDestroy } from 'svelte'
  import { X, Search, Trash2, Pencil, ChevronRight } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { cache, mediaCache } from '@/modules/cache.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import { seasonalSettings, updateSeasonalSettings } from '@/modules/seasonal/settings.js'
  import {
    overridesPanelOpen,
    overridesFocusId
  } from '@/modules/seasonal/overridesPanel.js'
  import { pickEpisodeRules } from '@/modules/seasonal/grab/rankPrefs.js'
  import { toast } from 'svelte-sonner'
  import { lastGroupFor, clearGroup, groupAffinityVersion } from '@/modules/seasonal/grab/groupAffinity.js'
  import SelectMenu from '@/components/SelectMenu.svelte'
  // Android's first release has no automatic downloads, and nothing offers them there (owner R322): its own flag, as in Settings.
  import { KEEPS_DOWNLOAD_RECORDS } from '@/modules/bridgeShiru.js'

  const NUMBERING_OPTIONS = [
    { value: '', label: 'Automatic' },
    { value: 'seasonal', label: "Counted from this season's first episode (01, 02…)" },
    { value: 'absolute', label: "Counted from the show's very first episode (26, 27…)" },
    { value: 'offset', label: 'Shifted by a number I set' }
  ]

  /** @type {'soft' | 'embedded'} soft = inside SoftModal (torrent-sized shell) */
  export let mode = 'soft'
  /** When true (embedded/soft), always render content. */
  export let forceOpen = false
  /** Optional close handler (OverridesModal SoftModal). */
  export let close = /** @type {(() => void) | null} */ (null)

  $: open = forceOpen || mode === 'embedded' || mode === 'soft' || $overridesPanelOpen
  $: isSoftShell = mode === 'soft'
  $: focusId = $overridesFocusId
  $: perShow = $seasonalSettings.perShow || {}
  $: rows = Object.entries(perShow)
    .map(([id, cfg]) => {
      const ep = pickEpisodeRules(cfg)
      return {
        id: Number(id),
        enabled: cfg?.enabled !== false,
        allowUntrusted: !!cfg?.allowUntrusted,
        preferredGroup: cfg?.preferredGroup || '',
        autoGrabGroup: cfg?.autoGrabGroup || '',
        titleOverrides: Array.isArray(cfg?.titleOverrides) ? cfg.titleOverrides : [],
        episodeNumbering: ep.episodeNumbering || '',
        episodeOffset: ep.episodeOffset
      }
    })
    .sort((a, b) => a.id - b.id)

  let editingId = /** @type {number | null} */ (null)
  let draftGroup = ''
  let draftAutoGrabGroup = ''
  let draftTitles = ''
  let draftEnabled = true
  let draftAllowUntrusted = false
  /** @type {'' | 'seasonal' | 'absolute' | 'offset'} */
  let draftNumbering = ''
  let draftOffset = ''
  let addIdDraft = ''
  let searchQuery = ''
  /** @type {any[]} */
  let searchResults = []
  let searching = false
  let searchTimer = null
  let searchSeq = 0
  let addBusy = false
  let focusApplied = false
  let showDetails = false

  /** @type {'list' | 'edit'} */
  let view = 'list'

  onDestroy(() => {
    if (searchTimer) clearTimeout(searchTimer)
  })

  function parseDirectId (raw) {
    const s = String(raw || '').trim()
    if (!s) return null
    const urlMatch = s.match(/anilist\.co\/anime\/(\d+)/i)
    if (urlMatch) return Number(urlMatch[1])
    if (/^\d+$/.test(s)) {
      const n = Number(s)
      return Number.isFinite(n) && n > 0 ? n : null
    }
    return null
  }

  $: directId = parseDirectId(searchQuery)

  function findLocalMatches (q) {
    const needle = q.toLowerCase()
    const seen = new Set()
    const starts = []
    const contains = []
    const map = mediaCache.value || {}
    for (const key in map) {
      const m = map[key]
      const id = Number(m?.id)
      if (!Number.isInteger(id) || id <= 0 || m?.unlinked || seen.has(id)) continue
      const titles = [
        m.title?.userPreferred,
        m.title?.english,
        m.title?.romaji,
        m.title?.native,
        ...(Array.isArray(m.synonyms) ? m.synonyms : [])
      ].filter((t) => typeof t === 'string' && t)
      let hit = 0
      for (const t of titles) {
        const lower = t.toLowerCase()
        if (lower.startsWith(needle)) { hit = 2; break }
        if (lower.includes(needle)) hit = 1
      }
      if (!hit) continue
      seen.add(id)
      if (hit === 2) starts.push(m)
      else contains.push(m)
    }
    return [...starts, ...contains].slice(0, 8)
  }

  function onSearchInput () {
    if (searchTimer) clearTimeout(searchTimer)
    const q = searchQuery.trim()
    if (!q || parseDirectId(q)) {
      searchSeq++
      searchResults = []
      searching = false
      return
    }
    if (q.length < 2) {
      searchSeq++
      searchResults = []
      searching = false
      return
    }
    searchResults = findLocalMatches(q)
    searching = true
    searchTimer = setTimeout(() => runSearch(q), 200)
  }

  async function runSearch (q) {
    const seq = ++searchSeq
    try {
      const res = await anilistClient.search({ search: q, page: 1, perPage: 8 })
      if (seq !== searchSeq) return
      const remote = (res?.data?.Page?.media || []).filter((m) => Number.isInteger(Number(m?.id)) && Number(m.id) > 0)
      searchResults = remote.length ? remote : findLocalMatches(q)
    } catch {
      if (seq === searchSeq) searchResults = findLocalMatches(q)
    } finally {
      if (seq === searchSeq) searching = false
    }
  }

  function pickSearchMedia (media) {
    const id = Number(media?.id)
    if (!Number.isFinite(id) || id <= 0) return
    if (media && !cache.getMedia(id)?.id) {
      mediaCache.value = { ...(mediaCache.value || {}), [id]: media }
    }
    searchQuery = ''
    searchResults = []
    searching = false
    const existing = rows.find((r) => r.id === id)
    if (existing) startEdit(existing)
    else startCreate(id)
  }

  $: if (open && focusId != null && !focusApplied) {
    focusApplied = true
    const row = rows.find((r) => r.id === focusId)
    if (row) startEdit(row)
    else startCreate(focusId)
  }
  $: if (!open) {
    focusApplied = false
    editingId = null
    searchQuery = ''
    searchResults = []
    searching = false
    view = 'list'
  }

  function closePanel () {
    if (typeof close === 'function') {
      close()
    } else {
      overridesPanelOpen.value = false
      overridesFocusId.value = null
    }
    editingId = null
    view = 'list'
  }

  function onKeydown (e) {
    if ((mode !== 'modal' && mode !== 'soft') || !open) return
    if (e.key === 'Escape') {
      e.preventDefault()
      if (editingId != null) cancelEdit()
      else closePanel()
    }
  }

  function displayName (id) {
    const media = cache.getMedia(id)
    return anilistClient.title(media) || media?.title?.romaji || media?.title?.english || '–'
  }

  function startEdit (row) {
    editingId = row.id
    draftGroup = row.preferredGroup
    draftAutoGrabGroup = row.autoGrabGroup
    draftTitles = row.titleOverrides.join(', ')
    draftEnabled = row.enabled
    draftAllowUntrusted = !!row.allowUntrusted
    draftNumbering = row.episodeNumbering || ''
    draftOffset = row.episodeOffset != null ? String(row.episodeOffset) : ''
    addIdDraft = String(row.id)
    showDetails = false
    view = 'edit'
  }

  function startCreate (id = null) {
    editingId = id != null ? Number(id) : -1
    draftGroup = ''
    draftAutoGrabGroup = ''
    draftTitles = ''
    draftEnabled = true
    draftAllowUntrusted = false
    draftNumbering = ''
    draftOffset = ''
    addIdDraft = id != null ? String(id) : ''
    showDetails = false
    view = 'edit'
  }

  function cancelEdit () {
    editingId = null
    overridesFocusId.value = null
    view = 'list'
  }

  /**
   * @returns {{
   *   preferredGroup?: string,
   *   enabled?: boolean,
   *   allowUntrusted?: boolean,
   *   titleOverrides?: string[],
   *   episodeNumbering?: 'seasonal' | 'absolute' | 'offset',
   *   episodeOffset?: number
   * }}
   */
  function buildEntry () {
    const titles = draftTitles.split(',').map((s) => s.trim()).filter(Boolean)
    /** @type {{
     *   preferredGroup?: string,
     *   enabled?: boolean,
     *   allowUntrusted?: boolean,
     *   titleOverrides?: string[],
     *   episodeNumbering?: 'seasonal' | 'absolute' | 'offset',
     *   episodeOffset?: number
     * }} */
    const entry = {}
    if (!draftEnabled) entry.enabled = false
    if (draftAllowUntrusted) entry.allowUntrusted = true
    if (draftGroup.trim()) entry.preferredGroup = draftGroup.trim()
    // Kept separate from the search preference on purpose: browsing and unattended grabbing
    // should not be able to change each other. AutoGrab writes this itself after its first
    // pick, so leaving it blank hands the choice back to the ranking.
    if (draftAutoGrabGroup.trim()) entry.autoGrabGroup = draftAutoGrabGroup.trim()
    if (titles.length) entry.titleOverrides = titles
    if (draftNumbering === 'seasonal' || draftNumbering === 'absolute' || draftNumbering === 'offset') {
      entry.episodeNumbering = draftNumbering
    }
    if (draftNumbering === 'offset') {
      const off = Number(draftOffset)
      if (Number.isFinite(off)) entry.episodeOffset = off
    }
    return entry
  }

  function saveRow () {
    const id = editingId === -1 ? Number(addIdDraft) : editingId
    if (!Number.isFinite(id) || id <= 0) {
      toast.error('Enter the number at the end of the show’s AniList address')
      return
    }
    const entry = buildEntry()
    const existingWhenAvailable = perShow?.[id]?.whenAvailable
    if (existingWhenAvailable) entry.whenAvailable = existingWhenAvailable
    const next = { ...(perShow || {}) }
    if (!Object.keys(entry).length && draftEnabled) delete next[id]
    else next[id] = entry
    updateSeasonalSettings({ perShow: next })
    const savedName = displayName(id)
    toast.success(savedName === '–' ? 'Saved search fix' : `Saved search fix for ${savedName}`)
    editingId = null
    overridesFocusId.value = null
    view = 'list'
  }

  function deleteRow (id) {
    const next = { ...(perShow || {}) }
    delete next[id]
    updateSeasonalSettings({ perShow: next })
    if (editingId === id) editingId = null
    toast.message('Search fix removed')
  }

  async function resolveAddId (idOverride = null) {
    const id = Number(idOverride ?? directId ?? addIdDraft)
    if (!Number.isFinite(id) || id <= 0) {
      toast.error('Search for a show or enter an AniList ID')
      return
    }
    addBusy = true
    try {
      if (!cache.getMedia(id)?.id) {
        try { await cache.requestMedia(id) } catch (_) {}
      }
      searchQuery = ''
      searchResults = []
      const existing = rows.find((r) => r.id === id)
      if (existing) startEdit(existing)
      else startCreate(id)
    } finally {
      addBusy = false
    }
  }

  function mediaCover (id) {
    const m = $mediaCache?.[id] || cache.getMedia(id)
    return m?.coverImage?.medium || m?.coverImage?.large || ''
  }

  $: editingMedia = Number.isFinite(editingRealId) && editingRealId > 0 ? ($mediaCache?.[editingRealId] || cache.getMedia(editingRealId)) : null

  /** A show's fixes on one line, joined by " · ": on Android, without the automatic-download parts, it began with a stray " · ". */
  function rowSummary (row) {
    return [
      KEEPS_DOWNLOAD_RECORDS ? (row.enabled ? 'automatic downloads on' : 'automatic downloads off') : '',
      row.allowUntrusted ? 'untrusted downloads allowed' : '',
      row.preferredGroup || '',
      KEEPS_DOWNLOAD_RECORDS && row.autoGrabGroup ? `automatic: ${row.autoGrabGroup}` : '',
      row.titleOverrides.length ? `${row.titleOverrides.length} name${row.titleOverrides.length === 1 ? '' : 's'}` : '',
      row.episodeNumbering ? numberingLabel(row.episodeNumbering, row.episodeOffset) : ''
    ].filter(Boolean).join(' · ')
  }

  function numberingLabel (n, offset) {
    if (n === 'absolute') return "counted from the show's start"
    if (n === 'offset') return `shifted by ${offset >= 0 ? '+' : ''}${offset}`
    if (n === 'seasonal') return 'counted per season'
    return ''
  }

  /**
   * The group AutoGrab learned from the user's last download for the show being edited. Shown here because this panel is where
   * someone comes after noticing a show is grabbing from the wrong group, and the cause is more often a remembered click than a
   * missing setting.
   */
  $: editingRealId = editingId === -1 ? Number(addIdDraft) : editingId
  $: learnedGroup = ($groupAffinityVersion, Number.isFinite(editingRealId) && editingRealId > 0
    ? lastGroupFor(editingRealId)
    : null)

  /** Promote the learned group to a real setting, so quality can never outvote it. */
  function pinLearnedGroup () {
    if (!learnedGroup) return
    draftGroup = learnedGroup.group
    showDetails = true
    toast.message(`${learnedGroup.group} set as preferred group`, { description: 'Save to keep it.' })
  }

  function resetLearnedGroup () {
    const was = learnedGroup?.group
    if (clearGroup(editingRealId)) toast.success(was ? `${was} is no longer preferred` : 'No group is preferred any more')
  }

</script>

<svelte:window on:keydown={onKeydown} />

{#if open}
  <div
    class="ov-panel"
    class:ov-soft={isSoftShell}
    class:ov-embedded={mode === 'embedded'}
    role="dialog"
    aria-label="Fix the search"
    aria-modal={isSoftShell ? 'true' : undefined}
  >
    <!-- Inside Settings the card above already says "Fix the search": no second heading (d-none lost to d-flex). -->
    {#if mode !== 'embedded'}
    <div class="ov-sheet-handle" aria-hidden="true"><span class="ov-sheet-handle-pill"></span></div>
    <div
      class="ov-head d-flex align-items-center justify-content-between"
      class:ov-head-sticky={isSoftShell}
    >
      <div class="min-w-0">
        <div
          class="ov-title font-weight-bold"
          class:text-white={isSoftShell}
        >
          Fix the search
        </div>
      </div>
      {#if isSoftShell}
        <button
          type="button"
          class="btn btn-square ov-close-btn border-0 d-flex align-items-center justify-content-center flex-shrink-0"
          use:click={closePanel}
          aria-label="Close"
        >
          <X size="1.7rem" strokeWidth="2.4" />
        </button>
      {/if}
    </div>
    {/if}

    {#if view === 'list'}
      <div class="ov-search-box">
        <Search size="1.6rem" class="ov-search-icon" aria-hidden="true" />
        <input
          id="ov-add-input-{mode}"
          class="ov-search-input"
          type="text"
          autocomplete="off"
          spellcheck="false"
          placeholder="Search anime, or paste AniList ID…"
          aria-label="Search anime or enter AniList ID"
          bind:value={searchQuery}
          on:input={onSearchInput}
          on:keydown={(e) => {
            if (e.key === 'Enter') {
              if (directId) resolveAddId(directId)
              else if (searchResults.length) pickSearchMedia(searchResults[0])
            }
          }}
        />
        {#if searchQuery}
          <button
            type="button"
            class="ov-search-clear"
            aria-label="Clear search"
            on:click={() => { searchQuery = ''; searchResults = []; searching = false }}
          >
            <X size="1.4rem" />
          </button>
        {/if}
      </div>

      {#if directId}
        <button
          type="button"
          class="ov-pick-row ov-direct-pick"
          disabled={addBusy}
          on:click={() => resolveAddId(directId)}
        >
          <div class="ov-pick-copy">
            <div class="ov-pick-title">{displayName(directId) !== '–' ? displayName(directId) : `Open AniList #${directId}`}</div>
            <div class="ov-pick-meta">{rows.some((r) => r.id === directId) ? 'Edit saved search fix' : `AniList ID ${directId}`}</div>
          </div>
          <ChevronRight size="1.5rem" class="ov-pick-chev" />
        </button>
      {:else if searchQuery.trim().length >= 2}
        <div class="ov-pick-list">
          {#each searchResults as item (item.id)}
            {@const hasSaved = rows.some((r) => r.id === Number(item.id))}
            <button type="button" class="ov-pick-row" on:click={() => pickSearchMedia(item)}>
              <SmartImage
                class="ov-pick-thumb"
                images={[item.coverImage?.medium, item.coverImage?.large, './no_image_cover.jpg']}
              />
              <div class="ov-pick-copy">
                <div class="ov-pick-title text-truncate">{anilistClient.title(item) || item.title?.userPreferred || `#${item.id}`}</div>
                <div class="ov-pick-meta text-truncate">
                  {[item.seasonYear || item.startDate?.year, item.format].filter(Boolean).join(' · ')}{#if hasSaved} · Saved{/if}
                </div>
              </div>
              <ChevronRight size="1.5rem" class="ov-pick-chev" />
            </button>
          {:else}
            <div class="ov-search-status text-muted">{searching ? 'Searching…' : 'No matching anime found.'}</div>
          {/each}
        </div>
      {:else if !rows.length}
        <div class="ov-empty-card">
          <div class="ov-empty-title">No search fixes yet</div>
          <p class="ov-empty-sub">Search for an anime above to pin a release group, add alternate names, or fix episode numbering.</p>
        </div>
      {:else}
        <div class="ov-section-label">Saved fixes</div>
        <div class="ov-list">
          {#each rows as row (`ov:${row.id}`)}
            <div class="ov-row">
              {#if mediaCover(row.id)}
                <img class="ov-row-thumb" src={mediaCover(row.id)} alt="" loading="lazy" />
              {/if}
              <div class="min-w-0 flex-grow-1">
                <div class="ov-row-title text-truncate">{displayName(row.id)}</div>
                <div class="ov-row-summary text-muted text-truncate">
                  {rowSummary(row)}
                </div>
              </div>
              <button type="button" class="btn btn-square btn-link text-muted d-inline-flex align-items-center justify-content-center flex-shrink-0 p-5" aria-label="Edit" on:click={() => startEdit(row)}>
                <Pencil size="1.4rem" />
              </button>
              <button type="button" class="btn btn-square btn-link text-muted d-inline-flex align-items-center justify-content-center flex-shrink-0 p-5" aria-label="Delete" on:click={() => deleteRow(row.id)}>
                <Trash2 size="1.4rem" />
              </button>
            </div>
          {/each}
        </div>
      {/if}
    {:else}
      <div class="ov-editor">
        {#if editingMedia}
          <div class="ov-editor-show">
            <SmartImage
              class="ov-pick-thumb"
              images={[editingMedia.coverImage?.medium, editingMedia.coverImage?.large, './no_image_cover.jpg']}
            />
            <div class="ov-pick-copy">
              <div class="ov-pick-title text-truncate">{anilistClient.title(editingMedia) || editingMedia.title?.userPreferred}</div>
              <div class="ov-pick-meta">AniList #{editingRealId}</div>
            </div>
          </div>
        {:else if editingId === -1}
          <div class="ov-editor-title font-weight-semi-bold">New search fix</div>
        {/if}

        {#if KEEPS_DOWNLOAD_RECORDS}
        <div class="ov-field ov-field-row">
          <div class="ov-field-copy min-w-0">
            <div class="ov-field-label">Automatic downloads</div>
          </div>
          <div class="custom-switch fit-content flex-shrink-0">
            <input type="checkbox" id="ov-enabled-{editingId}" bind:checked={draftEnabled} />
            <label for="ov-enabled-{editingId}">{draftEnabled ? 'On' : 'Off'}</label>
          </div>
        </div>
        {/if}

        <div class="ov-field ov-field-row">
          <div class="ov-field-copy min-w-0">
            <div class="ov-field-label">Allow untrusted downloads</div>
          </div>
          <div class="custom-switch fit-content flex-shrink-0">
            <input type="checkbox" id="ov-untrusted-{editingId}" bind:checked={draftAllowUntrusted} />
            <label for="ov-untrusted-{editingId}">{draftAllowUntrusted ? 'On' : 'Off'}</label>
          </div>
        </div>

        {#if learnedGroup}
          <div class="ov-learned">
            <div class="min-w-0">
              <div class="ov-field-label mb-0">Last used group</div>
              <div class="text-muted font-size-12">
                Shiru keeps downloading this show from <strong>{learnedGroup.group}</strong>
                {#if learnedGroup.episode}(since episode {learnedGroup.episode}){/if}.
                {#if draftGroup.trim()}
                  The preferred group below wins over it.
                {/if}
              </div>
            </div>
            <div class="ov-learned-actions">
              <button type="button" class="btn btn-sm ov-btn text-nowrap" on:click={pinLearnedGroup}>Always use it</button>
              <button type="button" class="btn btn-sm ov-btn text-nowrap" on:click={resetLearnedGroup}>Forget it</button>
            </div>
          </div>
        {/if}

        {#if showDetails}
          <div class="ov-field">
            <label class="ov-field-label" for="ov-group-{editingId}">Preferred group when you choose yourself</label>
            <input
              id="ov-group-{editingId}"
              class="form-control bg-dark w-full"
              type="text"
              bind:value={draftGroup}
              placeholder="e.g. GroupA"
            />
            <div class="font-size-12 text-muted mt-5">This group is listed first when you open an episode's downloads.</div>
          </div>

          {#if KEEPS_DOWNLOAD_RECORDS}
          <div class="ov-field">
            <label class="ov-field-label" for="ov-ag-group-{editingId}">Group for automatic downloads</label>
            <input
              id="ov-ag-group-{editingId}"
              class="form-control bg-dark w-full"
              type="text"
              bind:value={draftAutoGrabGroup}
              placeholder="e.g. GroupA"
            />
            <div class="font-size-12 text-muted mt-5">
              Automatic downloads take only this group. Left blank, they keep to the group used last,
              so one season is not a mix of groups.
            </div>
          </div>
          {/if}

          <div class="ov-field">
            <label class="ov-field-label" for="ov-titles-{editingId}">Other names</label>
            <textarea
              id="ov-titles-{editingId}"
              class="form-control bg-dark w-full ov-textarea"
              rows="3"
              bind:value={draftTitles}
              placeholder="Comma-separated"
            ></textarea>
          </div>

          <div class="ov-field">
            <label class="ov-field-label" for="ov-num-{editingId}">Episode numbering</label>
            <SelectMenu
              variant="control"
              id="ov-num-{editingId}"
              class="bg-dark w-full"
              label="Episode numbering"
              options={NUMBERING_OPTIONS}
              bind:value={draftNumbering}
            />
          </div>

          {#if draftNumbering === 'offset'}
            <div class="ov-field">
              <label class="ov-field-label" for="ov-off-{editingId}">Shift by</label>
              <input
                id="ov-off-{editingId}"
                class="form-control bg-dark w-full"
                type="number"
                bind:value={draftOffset}
                placeholder="e.g. 25 if season episode 1 is named 26"
              />
            </div>
          {/if}

          {#if editingId === -1}
            <div class="ov-field">
              <label class="ov-field-label" for="ov-id-new">Number at the end of the show's AniList address</label>
              <input
                id="ov-id-new"
                class="form-control bg-dark w-full"
                type="number"
                min="1"
                bind:value={addIdDraft}
              />
            </div>
          {/if}
        {:else if draftGroup || (KEEPS_DOWNLOAD_RECORDS && draftAutoGrabGroup) || draftNumbering}
          <div class="font-size-12 text-muted">
            {#if draftGroup}<div>Group when you choose: {draftGroup}</div>{/if}
            {#if KEEPS_DOWNLOAD_RECORDS && draftAutoGrabGroup}<div>Group for automatic downloads: {draftAutoGrabGroup}</div>{/if}
            {#if draftNumbering}<div>Numbering: {numberingLabel(draftNumbering, Number(draftOffset)) || draftNumbering}</div>{/if}
          </div>
        {/if}

        <div class="ov-actions">
          <button
            type="button"
            class="btn btn-link ov-link text-muted font-size-12 mr-auto"
            on:click={() => { showDetails = !showDetails }}
          >
            {showDetails ? 'Hide details' : 'Edit details'}
          </button>
          <button type="button" class="ui-btn ui-btn-quiet ov-btn" on:click={cancelEdit}>Cancel</button>
          <button type="button" class="ui-btn ui-btn-primary font-weight-bold" on:click={saveRow}>Save</button>
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  /* Inside SoftModal — as tall as its content; the shell (OverridesModal: mh-full) caps it at the screen and scrolls past that */
  .ov-panel.ov-soft {
    width: 100%;
    padding: 2rem 2.2rem 2.2rem;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    background: var(--dark-color-light);
  }
  .ov-sheet-handle {
    display: none;
    justify-content: center;
    padding: 0 0 10px;
  }
  .ov-sheet-handle-pill {
    width: 36px;
    height: 4px;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.22);
  }
  .ov-head-sticky {
    position: sticky;
    top: 0;
    z-index: 5;
    margin: -2rem -2.2rem 0;
    padding: 1.8rem 2.2rem 1rem;
    background: var(--dark-color-light);
  }
  .ov-close-btn {
    width: 3.2rem;
    height: 3.2rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .ov-close-btn:hover {
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .ov-close-btn:focus:not(:focus-visible) {
    outline: none !important;
    box-shadow: none !important;
  }
  .ov-panel.ov-embedded {
    margin-top: 0;
    padding: 0;
    width: 100%;
  }
  .ov-panel.ov-embedded .ov-list {
    margin-top: 0.5rem;
  }
  .ov-panel.ov-embedded .ov-row {
    background: var(--dark-color);
  }
  .ov-panel.ov-embedded .ov-editor {
    margin-top: 0.35rem;
  }
  .ov-title {
    font-size: 1.8rem;
    line-height: 1.25;
  }
  .ov-panel.ov-soft .ov-title {
    font-size: 1.9rem;
  }
  .ov-search-box {
    position: relative;
    display: flex;
    align-items: center;
    margin: 0.4rem 0 1.2rem;
    width: 100%;
  }
  .ov-search-box :global(.ov-search-icon) {
    position: absolute;
    left: 1.15rem;
    color: hsla(var(--white-color-hsl), 0.48);
    pointer-events: none;
  }
  .ov-search-input {
    width: 100%;
    height: 4rem;
    padding: 0 3.6rem 0 3.6rem;
    background: var(--dark-color);
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.1);
    border-radius: var(--base-border-radius, 0.4rem);
    color: hsl(var(--white-color-hsl));
    font-size: 1.38rem;
    outline: none;
    transition: border-color 0.14s ease;
  }
  .ov-search-input::placeholder {
    color: hsla(var(--white-color-hsl), 0.42);
  }
  .ov-search-input:focus {
    border-color: hsla(var(--white-color-hsl), 0.28);
  }
  .ov-search-clear {
    position: absolute;
    right: 0.5rem;
    width: 2.8rem;
    height: 2.8rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.56);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }
  .ov-search-clear:hover {
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
  }
  .ov-pick-list {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    max-height: 30rem;
    overflow-y: auto;
  }
  .ov-pick-row {
    display: flex;
    align-items: center;
    gap: 1rem;
    width: 100%;
    padding: 0.7rem 0.9rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color);
    color: inherit;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.12s ease;
  }
  .ov-pick-row:hover {
    background: var(--dark-color-very-light);
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .ov-pick-row:focus:not(:focus-visible) {
    outline: none !important;
    box-shadow: none !important;
  }
  .ov-pick-row :global(.ov-pick-thumb),
  .ov-editor-show :global(.ov-pick-thumb) {
    width: 3rem;
    height: 4.2rem;
    border-radius: 0.3rem;
    object-fit: cover;
    flex-shrink: 0;
    background: var(--dark-color-very-light);
  }
  .ov-pick-copy {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .ov-pick-title {
    font-size: 1.35rem;
    font-weight: 600;
    color: hsl(var(--white-color-hsl));
    line-height: 1.25;
  }
  .ov-pick-meta {
    font-size: 1.18rem;
    color: hsla(var(--white-color-hsl), 0.56);
    line-height: 1.25;
  }
  .ov-pick-row :global(.ov-pick-chev) {
    color: hsla(var(--white-color-hsl), 0.4);
    flex-shrink: 0;
  }
  .ov-search-status {
    padding: 1.2rem 0.4rem;
    font-size: 1.3rem;
  }
  .ov-empty-card {
    background: var(--dark-color);
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 1.4rem 1.6rem;
    text-align: left;
  }
  .ov-empty-title {
    font-size: 1.4rem;
    font-weight: 600;
    color: hsl(var(--white-color-hsl));
    margin-bottom: 0.3rem;
  }
  .ov-empty-sub {
    margin: 0;
    font-size: 1.25rem;
    line-height: 1.45;
    color: hsla(var(--white-color-hsl), 0.58);
  }
  .ov-section-label {
    font-size: 1.15rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: hsla(var(--white-color-hsl), 0.45);
    margin-bottom: 0.5rem;
  }
  .ov-row-thumb {
    width: 2.8rem;
    height: 3.9rem;
    border-radius: 0.3rem;
    object-fit: cover;
    flex-shrink: 0;
    margin-right: 0.6rem;
  }
  .ov-row-title {
    font-size: 1.35rem;
    font-weight: 600;
    color: hsl(var(--white-color-hsl));
  }
  .ov-row-summary {
    font-size: 1.18rem;
  }
  .ov-editor-show {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding-bottom: 1rem;
    margin-bottom: 1rem;
    border-bottom: 1px solid var(--tip-divider);
  }
  /* The editor wears the app's dropdown panel (--tip-*), like its menus and tooltips. */
  .ov-editor {
    background: var(--tip-bg);
    border: var(--tip-border);
    border-radius: var(--tip-radius);
  }
  .ov-editor {
    margin-top: 1rem;
    padding: 1rem 1.1rem 1.05rem;
  }
  /* Plain dark button: a faint fill, lighter on hover; no white slab, no outline. */
  .ov-btn {
    background-color: hsla(var(--white-color-hsl), 0.06);
    border-color: transparent;
    color: var(--dm-base-text-color);
    box-shadow: none;
  }
  .ov-btn:hover,
  .ov-btn:focus-visible {
    background-color: hsla(var(--white-color-hsl), 0.11);
    border-color: transparent;
    color: var(--white-color);
    box-shadow: none;
  }
  .ov-link {
    height: auto;
    padding: 0;
  }
  .ov-link:hover,
  .ov-link:focus-visible {
    text-decoration: none;
    color: var(--white-color) !important;
    box-shadow: none;
  }
  .ov-editor-title {
    font-size: 1.35rem;
    line-height: 1.3;
    margin-bottom: 0.85rem;
  }
  .ov-field {
    margin-bottom: 0.85rem;
  }
  .ov-field:last-of-type {
    margin-bottom: 0;
  }
  .ov-field-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.15rem 0 0.25rem;
  }
  .ov-field-label {
    display: block;
    font-size: 1.2rem;
    font-weight: 600;
    margin-bottom: 0.35rem;
  }
  .ov-field-row .ov-field-label {
    margin-bottom: 0.1rem;
  }
  .ov-textarea {
    resize: vertical;
    min-height: 5.5rem;
  }
  .ov-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 0.85rem;
    padding-top: 0.85rem;
    border-top: 1px solid var(--tip-divider);
  }
  .ov-list {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    margin-top: 0.2rem;
  }
  .ov-row {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.7rem 0.9rem;
    background: var(--dark-color);
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .ov-row:hover {
    background: var(--dark-color-very-light);
  }
  .ov-learned {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.8rem 1rem;
    margin: 0.85rem 0;
    padding: 0.7rem 0.85rem;
    background: hsla(var(--white-color-hsl), 0.03);
    border: 1px solid var(--tip-divider);
    border-radius: var(--tip-radius);
  }
  .ov-learned-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin-left: auto;
    flex-shrink: 0;
  }
  :global(:root.phone:not(.tv)) .ov-panel.ov-soft {
    padding: 10px 16px max(18px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px));
  }
  :global(:root.phone:not(.tv)) .ov-sheet-handle {
    display: flex;
  }
  :global(:root.phone:not(.tv)) .ov-head-sticky {
    margin: 0 -16px;
    padding: 0 16px 10px;
  }
  :global(:root.phone:not(.tv)) .ov-panel.ov-soft .ov-title {
    font-size: 18px;
  }
  :global(:root.phone:not(.tv)) .ov-close-btn {
    width: 34px;
    height: 34px;
    min-width: 34px;
    min-height: 34px;
  }
  :global(:root.phone:not(.tv):not(.gamepad-nav)) .ov-close-btn:focus {
    outline: none !important;
    box-shadow: none !important;
  }
  :global(:root.phone:not(.tv)) .ov-search-input {
    height: 44px;
    font-size: 14px;
    padding: 0 38px 0 38px;
  }
  :global(:root.phone:not(.tv)) .ov-pick-title,
  :global(:root.phone:not(.tv)) .ov-row-title,
  :global(:root.phone:not(.tv)) .ov-empty-title {
    font-size: 14px;
  }
  :global(:root.phone:not(.tv)) .ov-pick-meta,
  :global(:root.phone:not(.tv)) .ov-row-summary,
  :global(:root.phone:not(.tv)) .ov-empty-sub {
    font-size: 12.5px;
  }
  :global(:root.phone:not(.tv)) .ov-row .btn-square {
    min-width: 36px;
    min-height: 36px;
  }
  :global(:root.phone:not(.tv)) .ov-learned-actions .btn,
  :global(:root.phone:not(.tv)) .ov-actions .btn {
    min-height: 36px;
  }
  .min-w-0 { min-width: 0; }
  .flex-grow-1 { flex-grow: 1; }
  .flex-shrink-0 { flex-shrink: 0; }
  .w-full { width: 100%; }
  /* On a phone and a TV the field names, the saved fixes' one-line summaries and the editor's notes are at the smallest
     text size read there (review of 4 Dec). The app's font-size-* classes are !important, so these are too. */
  @media (pointer: coarse) {
    .ov-field-label {
      font-size: 1.3rem;
    }
    .ov-row .font-size-11,
    .ov-editor .font-size-12 {
      font-size: 1.3rem !important;
    }
  }
  :global(:root.tv) .ov-field-label {
    font-size: 1.35rem;
  }
  :global(:root.tv) .ov-row-summary,
  :global(:root.tv) .ov-editor .font-size-12 {
    font-size: 1.35rem !important;
  }
  @media (hover: none) and (pointer: none) {
    .ov-field-label {
      font-size: 1.35rem;
    }
    .ov-row-summary,
    .ov-editor .font-size-12 {
      font-size: 1.35rem !important;
    }
  }
</style>
