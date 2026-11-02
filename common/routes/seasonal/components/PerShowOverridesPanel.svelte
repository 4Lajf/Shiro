<script>
  import { X, Plus, Trash2, Pencil, Search, ArrowLeft } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { cache } from '@/modules/cache.js'
  import { seasonalSettings, updateSeasonalSettings } from '@/modules/seasonal/settings.js'
  import {
    overridesPanelOpen,
    overridesFocusId,
    overridesFocusEpisode
  } from '@/modules/seasonal/overridesPanel.js'
  import { SEASONAL } from '@/modules/bridge.js'
  import { parseReleaseTitle } from '@/modules/anime/anitomyParse.js'
  import { getAniMappings } from '@/modules/anime/anime.js'
  import { collectTitleSources, isLatinSearchable } from '@/modules/seasonal/grab/titleNormalize.js'
  import {
    absoluteFromMappings,
    inferEpisodeMapping,
    pickEpisodeRules
  } from '@/modules/seasonal/grab/episodeMapping.js'
  import ModalTorrentCard from '@/modals/torrent/components/TorrentCard.svelte'
  import TorrentCardSk from '@/components/skeletons/TorrentCardSk.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import { toast } from 'svelte-sonner'
  import { lastGroupFor, clearGroup, groupAffinityVersion } from '@/modules/seasonal/grab/groupAffinity.js'
  import { sizeToBytes } from '@/modules/seasonal/grab/rankCandidates.js'

  /** @type {'modal' | 'soft' | 'embedded'} soft = inside SoftModal (torrent-sized shell) */
  export let mode = 'modal'
  /** When true (embedded/soft), always render content. */
  export let forceOpen = false
  /** Optional close handler (OverridesModal SoftModal). */
  export let close = /** @type {(() => void) | null} */ (null)

  $: open = forceOpen || mode === 'embedded' || mode === 'soft' || $overridesPanelOpen
  $: isSoftShell = mode === 'soft'
  $: isModalShell = mode === 'modal'
  $: focusId = $overridesFocusId
  $: focusEpisode = $overridesFocusEpisode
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
  /** Editable Nyaa query used by Find on Nyaa */
  let draftSearchQuery = ''
  let draftEnabled = true
  let draftAllowUntrusted = false
  /** @type {'' | 'seasonal' | 'absolute' | 'offset'} */
  let draftNumbering = ''
  let draftOffset = ''
  let addIdDraft = ''
  let addBusy = false
  let focusApplied = false
  let showDetails = false

  /** @type {'list' | 'edit' | 'wizard'} */
  let view = 'list'
  let wizardQuery = ''
  let wizardBusy = false
  /** @type {import('@/modules/seasonal/grab/types.js').NyaaItem[]} */
  let wizardItems = []
  let wizardSeasonEp = 1
  /** @type {null | {
   *   title: string,
   *   stem: string,
   *   group: string,
   *   parsedEp: number,
   *   episodeNumbering: 'seasonal' | 'absolute' | 'offset',
   *   episodeOffset?: number
   * }} */
  let wizardPreview = null

  /**
   * @param {number} id
   * @param {string[]} [titleOverrides]
   */
  function defaultSearchQuery (id, titleOverrides = []) {
    if (titleOverrides?.length) return titleOverrides[0]
    const media = cache.getMedia(id)
    const { searchPriority } = collectTitleSources(media, { titleOverrides })
    return searchPriority.find(isLatinSearchable) || searchPriority[0] || anilistClient.title(media) || ''
  }

  /**
   * Map a Nyaa RSS/search hit into the shape ModalTorrentCard expects.
   * @param {import('@/modules/seasonal/grab/types.js').NyaaItem} item
   */
  function nyaaToTorrentResult (item) {
    return {
      title: item.title,
      link: item.link || item.nzbUrl || '',
      hash: item.infoHash || item.guid || '',
      seeders: item.seeders || 0,
      size: sizeToBytes(item.size),
      date: item.pubDate ? new Date(item.pubDate) : new Date(),
      trusted: !!item.trusted,
      remake: !!item.remake,
      type: item.trusted ? 'best' : 'alt',
      kind: item.kind === 'nzb' ? 'nzb' : 'torrent',
      nzbUrl: item.nzbUrl,
      parseObject: {
        file_name: item.title,
        release_group: item.releaseGroup || '',
        anime_title: ''
      },
      source: { name: item.host === 'seadex' ? 'SeaDex' : 'Nyaa', icon: null, managed: false },
      seadex: !!item.seadex,
      seadexBest: !!item.seadexBest
    }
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
    view = 'list'
    resetWizard()
  }

  function closePanel () {
    if (typeof close === 'function') {
      close()
    } else {
      overridesPanelOpen.value = false
      overridesFocusId.value = null
      overridesFocusEpisode.value = null
    }
    editingId = null
    view = 'list'
    resetWizard()
  }

  function onKeydown (e) {
    if ((mode !== 'modal' && mode !== 'soft') || !open) return
    if (e.key === 'Escape') {
      e.preventDefault()
      if (view === 'wizard') {
        exitWizard()
      } else if (editingId != null) cancelEdit()
      else closePanel()
    }
  }

  function displayName (id) {
    const media = cache.getMedia(id)
    return anilistClient.title(media) || media?.title?.romaji || media?.title?.english || `#${id}`
  }

  function resetWizard () {
    wizardQuery = ''
    wizardBusy = false
    wizardItems = []
    wizardPreview = null
  }

  function exitWizard () {
    view = 'edit'
    wizardItems = []
    wizardPreview = null
    wizardBusy = false
  }

  function startEdit (row) {
    editingId = row.id
    draftGroup = row.preferredGroup
    draftAutoGrabGroup = row.autoGrabGroup
    draftTitles = row.titleOverrides.join(', ')
    draftSearchQuery = defaultSearchQuery(row.id, row.titleOverrides)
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
    draftSearchQuery = id != null ? defaultSearchQuery(Number(id), []) : ''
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
    overridesFocusEpisode.value = null
    view = 'list'
    resetWizard()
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
    else if (draftSearchQuery.trim()) entry.titleOverrides = [draftSearchQuery.trim()]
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
      toast.error('Enter a valid AniList id')
      return
    }
    const entry = buildEntry()
    const next = { ...(perShow || {}) }
    if (!Object.keys(entry).length && draftEnabled) delete next[id]
    else next[id] = entry
    updateSeasonalSettings({ perShow: next })
    toast.success(`Saved search fix for ${displayName(id)}`)
    editingId = null
    overridesFocusId.value = null
    overridesFocusEpisode.value = null
    view = 'list'
  }

  function deleteRow (id) {
    const next = { ...(perShow || {}) }
    delete next[id]
    updateSeasonalSettings({ perShow: next })
    if (editingId === id) editingId = null
    toast.message('Search fix removed')
  }

  async function resolveAddId () {
    const id = Number(addIdDraft)
    if (!Number.isFinite(id) || id <= 0) {
      toast.error('Enter a valid AniList id')
      return
    }
    addBusy = true
    try {
      if (!cache.getMedia(id)?.id) {
        try { await cache.requestMedia(id) } catch (_) {}
      }
      const existing = rows.find((r) => r.id === id)
      if (existing) startEdit(existing)
      else startCreate(id)
    } finally {
      addBusy = false
    }
  }

  async function openWizard () {
    const id = editingId === -1 ? Number(addIdDraft) : editingId
    if (!Number.isFinite(id) || id <= 0) {
      toast.error('Enter a valid AniList id first')
      return
    }
    if (!cache.getMedia(id)?.id) {
      try { await cache.requestMedia(id) } catch (_) {}
    }
    const media = cache.getMedia(id)
    wizardSeasonEp = focusEpisode != null && focusEpisode > 0
      ? focusEpisode
      : Math.max(1, Number(media?.mediaListEntry?.progress || 0) + 1)
    const q = draftSearchQuery.trim() || defaultSearchQuery(id, draftTitles.split(',').map((s) => s.trim()).filter(Boolean))
    draftSearchQuery = q
    wizardQuery = q
    wizardItems = []
    wizardPreview = null
    view = 'wizard'
    await runWizardSearch()
  }

  async function runWizardSearch () {
    const q = wizardQuery.trim()
    if (!q) {
      toast.error('Enter a Nyaa search')
      return
    }
    draftSearchQuery = q
    wizardBusy = true
    wizardPreview = null
    try {
      // nyaa.si answers (retried with backoff in the client); no mirror ever stands in for it.
      const res = await SEASONAL.searchNyaa(q, { trustedOnly: false })
      if (!res?.ok) {
        toast.error(res?.error || 'Nyaa search failed')
        wizardItems = []
        return
      }
      wizardItems = Array.isArray(res.items) ? res.items.slice(0, 40) : []
      if (!wizardItems.length) toast.message('No Nyaa results')
    } catch (e) {
      toast.error(e?.message || 'Nyaa search failed')
      wizardItems = []
    } finally {
      wizardBusy = false
    }
  }

  /**
   * @param {import('@/modules/seasonal/grab/types.js').NyaaItem} item
   */
  async function selectWizardItem (item) {
    const id = editingId === -1 ? Number(addIdDraft) : editingId
    let parsed
    try {
      parsed = await parseReleaseTitle(item.title)
    } catch {
      toast.error('Could not parse that release title')
      return
    }
    const stem = String(parsed.animeTitle || '').trim()
    const group = String(parsed.releaseGroup || '').trim()
    const parsedEp = Number(parsed.episodeNumber)
    if (!stem || !Number.isFinite(parsedEp)) {
      toast.error('Could not read title / episode from that release')
      return
    }

    let abs = null
    try {
      const mappings = await getAniMappings(id)
      abs = absoluteFromMappings(mappings, wizardSeasonEp)
    } catch (_) {}

    const mapping = inferEpisodeMapping({
      seasonEpisode: wizardSeasonEp,
      parsedEpisode: parsedEp,
      absoluteEpisode: abs
    })

    wizardPreview = {
      title: item.title,
      stem,
      group,
      parsedEp,
      episodeNumbering: mapping.episodeNumbering,
      episodeOffset: mapping.episodeOffset
    }
  }

  function applyWizardPreview () {
    if (!wizardPreview) return
    draftTitles = wizardPreview.stem
    draftSearchQuery = wizardPreview.stem
    if (wizardPreview.group) draftGroup = wizardPreview.group
    draftNumbering = wizardPreview.episodeNumbering
    draftOffset = wizardPreview.episodeOffset != null ? String(wizardPreview.episodeOffset) : ''
    showDetails = true
    view = 'edit'
    toast.message('Review the inferred fields, then Save')
  }

  function numberingLabel (n, offset) {
    if (n === 'absolute') return 'absolute eps'
    if (n === 'offset') return `offset ${offset >= 0 ? '+' : ''}${offset}`
    if (n === 'seasonal') return 'season eps'
    return ''
  }

  /**
   * The group AutoGrab learned from the user's last download for the show being edited.
   *
   * Surfaced here because this panel is where someone comes after noticing a show is
   * grabbing from the wrong group — and the cause is far more often a remembered click
   * than a missing setting. Without this the field above says "Preferred group: (empty)"
   * while the app happily keeps taking Erai-raws, which reads as a bug.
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
    toast.message(`${learnedGroup.group} set as preferred group — Save to keep it`)
  }

  function resetLearnedGroup () {
    if (clearGroup(editingRealId)) toast.success('Group reset')
  }

  $: wizardMediaId = editingId === -1 ? Number(addIdDraft) : editingId
  $: wizardMedia = (Number.isFinite(wizardMediaId) && wizardMediaId > 0 && cache.getMedia(wizardMediaId)) || {
    id: wizardMediaId || 0,
    title: { userPreferred: 'Search' },
    coverImage: {}
  }
</script>

<svelte:window on:keydown={onKeydown} />

{#if open}
  {#if isModalShell}
    <div
      class="ov-backdrop"
      role="presentation"
      on:pointerdown|self={closePanel}
    ></div>
  {/if}
  <div
    class="ov-panel"
    class:ov-modal={isModalShell}
    class:ov-soft={isSoftShell}
    class:ov-embedded={mode === 'embedded'}
    role="dialog"
    aria-label="Fix the search"
    aria-modal={isModalShell || isSoftShell ? 'true' : undefined}
  >
    <div
      class="ov-head d-flex align-items-start justify-content-between"
      class:ov-head-sticky={isSoftShell || isModalShell}
      class:bg-very-dark={isSoftShell || isModalShell}
      class:d-none={mode === 'embedded'}
    >
      <div class="min-w-0">
        <div
          class="ov-title font-weight-bold"
          class:font-scale-40={isSoftShell || isModalShell}
          class:text-white={isSoftShell || isModalShell}
        >
          Fix the search
        </div>
      </div>
      {#if isModalShell || isSoftShell}
        <button
          type="button"
          class="btn btn-square bg-dark-very-light d-flex align-items-center justify-content-center rounded-2 flex-shrink-0"
          use:click={closePanel}
          aria-label="Close"
        >
          <X size="1.7rem" strokeWidth="3" />
        </button>
      {/if}
    </div>

    {#if view === 'list'}
      <div class="ov-toolbar input-group w-full">
        <input
          class="form-control bg-dark"
          type="number"
          min="1"
          placeholder="AniList id"
          bind:value={addIdDraft}
          on:keydown={(e) => { if (e.key === 'Enter') resolveAddId() }}
        />
        <div class="input-group-append">
          <button
            type="button"
            class="btn btn-primary d-flex align-items-center justify-content-center text-nowrap"
            disabled={addBusy}
            on:click={resolveAddId}
          >
            <Plus size="1.4rem" class="mr-5" />
            <span>Add / edit</span>
          </button>
        </div>
      </div>

      {#if !rows.length}
        <div class="text-muted font-size-13 py-10">No search fixes yet — add a show or open Fix the search from a poster.</div>
      {:else}
        <div class="ov-list">
          {#each rows as row (`ov:${row.id}`)}
            <div class="ov-row rounded">
              <div class="min-w-0 flex-grow-1">
                <div class="font-weight-semi-bold text-truncate">{displayName(row.id)}</div>
                <div class="font-size-11 text-muted text-truncate">
                  #{row.id}
                  · {row.enabled ? 'enabled' : 'disabled'}
                  {#if row.allowUntrusted} · untrusted{/if}
                  {#if row.preferredGroup} · {row.preferredGroup}{/if}
                  {#if row.autoGrabGroup} · auto: {row.autoGrabGroup}{/if}
                  {#if row.titleOverrides.length} · {row.titleOverrides.length} title{row.titleOverrides.length === 1 ? '' : 's'}{/if}
                  {#if row.episodeNumbering}
                    · {numberingLabel(row.episodeNumbering, row.episodeOffset)}
                  {/if}
                </div>
              </div>
              <button type="button" class="btn btn-square btn-link text-muted p-5" aria-label="Edit" on:click={() => startEdit(row)}>
                <Pencil size="1.35rem" />
              </button>
              <button type="button" class="btn btn-square btn-link text-muted p-5" aria-label="Delete" on:click={() => deleteRow(row.id)}>
                <Trash2 size="1.35rem" />
              </button>
            </div>
          {/each}
        </div>
      {/if}
    {:else if view === 'wizard'}
      <div class="ov-wizard">
        <button type="button" class="btn btn-link ov-link text-muted mb-10 d-inline-flex align-items-center" on:click={exitWizard}>
          <ArrowLeft size="1.3rem" class="mr-5" />
          Back
        </button>
        <div class="ov-editor-title font-weight-semi-bold mb-5">
          Find on Nyaa
        </div>
        <div class="text-muted font-size-12 mb-10">
          Pick a release of any episode; its title, group and numbering fill in (season ep {wizardSeasonEp}).
        </div>
        <div class="ov-toolbar input-group">
          <input
            class="form-control bg-dark"
            type="text"
            bind:value={wizardQuery}
            placeholder="Nyaa search"
            on:keydown={(e) => { if (e.key === 'Enter') runWizardSearch() }}
          />
          <div class="input-group-append">
            <button
              type="button"
              class="btn btn-primary d-flex align-items-center justify-content-center"
              disabled={wizardBusy}
              on:click={runWizardSearch}
            >
              <Search size="1.35rem" class="mr-5" />
              <span>{wizardBusy ? 'Searching…' : 'Search'}</span>
            </button>
          </div>
        </div>

        {#if wizardPreview}
          <div class="ov-preview mb-10">
            <div class="font-weight-semi-bold mb-5">Inferred from selection</div>
            <div class="font-size-12 text-muted text-truncate mb-5">{wizardPreview.title}</div>
            <div class="font-size-13">
              Title: <strong>{wizardPreview.stem}</strong><br />
              Group: <strong>{wizardPreview.group || '—'}</strong><br />
              Episode: <strong>{wizardPreview.parsedEp}</strong>
              (season {wizardSeasonEp})
              → <strong>{numberingLabel(wizardPreview.episodeNumbering, wizardPreview.episodeOffset) || wizardPreview.episodeNumbering}</strong>
            </div>
            <div class="ov-actions" style="border-top: none; padding-top: 0.75rem; margin-top: 0.75rem;">
              <button type="button" class="btn ov-btn" on:click={() => { wizardPreview = null }}>Pick another</button>
              <button type="button" class="btn btn-primary" on:click={applyWizardPreview}>Use this</button>
            </div>
          </div>
        {/if}

        <div class="ov-torrent-list">
          {#if wizardBusy}
            {#each { length: 4 } as _}
              <TorrentCardSk />
            {/each}
          {:else if !wizardItems.length}
            <ErrorCard promise={Promise.resolve({ errors: [{ message: 'found no results' }] })} />
          {:else}
            {#each wizardItems as item (`nyaa:${item.infoHash || item.guid || item.title}`)}
              {@const result = nyaaToTorrentResult(item)}
              <ModalTorrentCard
                {result}
                media={wizardMedia}
                episode={wizardSeasonEp}
                type='default'
                play={() => selectWizardItem(item)}
                queue={() => selectWizardItem(item)}
              />
            {/each}
          {/if}
        </div>
      </div>
    {:else}
      <div class="ov-editor">
        {#if editingId === -1}
          <div class="ov-editor-title font-weight-semi-bold">New search fix</div>
        {/if}

        <div class="ov-field">
          <label class="ov-field-label" for="ov-search-{editingId}">Nyaa search string</label>
          <div class="input-group">
            <input
              id="ov-search-{editingId}"
              class="form-control bg-dark"
              type="text"
              bind:value={draftSearchQuery}
              placeholder="Title used when searching Nyaa"
              on:keydown={(e) => { if (e.key === 'Enter') openWizard() }}
            />
            <div class="input-group-append">
              <button type="button" class="btn ov-btn d-flex align-items-center justify-content-center text-nowrap" on:click={openWizard}>
                <Search size="1.4rem" class="mr-5" />
                Find on Nyaa…
              </button>
            </div>
          </div>
        </div>

        <div class="ov-field ov-field-row">
          <div class="ov-field-copy min-w-0">
            <div class="ov-field-label">AutoGrab</div>
            <div class="text-muted font-size-12">Include this show in automatic downloads</div>
          </div>
          <div class="custom-switch fit-content flex-shrink-0">
            <input type="checkbox" id="ov-enabled-{editingId}" bind:checked={draftEnabled} />
            <label for="ov-enabled-{editingId}">{draftEnabled ? 'On' : 'Off'}</label>
          </div>
        </div>

        <div class="ov-field ov-field-row">
          <div class="ov-field-copy min-w-0">
            <div class="ov-field-label">Enable untrusted</div>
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
                AutoGrab is keeping this show on <strong>{learnedGroup.group}</strong>
                {#if learnedGroup.episode}(from episode {learnedGroup.episode}){/if}.
                {#if draftGroup.trim()}
                  The preferred group below wins over it.
                {/if}
              </div>
            </div>
            <div class="ov-learned-actions">
              <button type="button" class="btn btn-sm ov-btn text-nowrap" on:click={pinLearnedGroup}>Pin</button>
              <button type="button" class="btn btn-sm ov-btn text-nowrap" on:click={resetLearnedGroup}>Reset</button>
            </div>
          </div>
        {/if}

        {#if showDetails}
          <div class="ov-field">
            <label class="ov-field-label" for="ov-group-{editingId}">Preferred group (search)</label>
            <input
              id="ov-group-{editingId}"
              class="form-control bg-dark w-full"
              type="text"
              bind:value={draftGroup}
              placeholder="e.g. SubsPlease"
            />
            <div class="font-size-12 text-muted mt-5">Ranks this group first when you browse releases.</div>
          </div>

          <div class="ov-field">
            <label class="ov-field-label" for="ov-ag-group-{editingId}">Preferred group (AutoGrab)</label>
            <input
              id="ov-ag-group-{editingId}"
              class="form-control bg-dark w-full"
              type="text"
              bind:value={draftAutoGrabGroup}
              placeholder="Leave blank to follow the last used group"
            />
            <div class="font-size-12 text-muted mt-5">
              Pins unattended downloads to one group. Left blank, AutoGrab follows the same
              last-used group as the search list, so a season doesn't arrive as a mix.
            </div>
          </div>

          <div class="ov-field">
            <label class="ov-field-label" for="ov-titles-{editingId}">Search titles</label>
            <textarea
              id="ov-titles-{editingId}"
              class="form-control bg-dark w-full ov-textarea"
              rows="3"
              bind:value={draftTitles}
              placeholder="Comma-separated Nyaa search titles"
            ></textarea>
          </div>

          <div class="ov-field">
            <label class="ov-field-label" for="ov-num-{editingId}">Episode numbering</label>
            <select id="ov-num-{editingId}" class="form-control bg-dark w-full" bind:value={draftNumbering}>
              <option value="">Auto (try season + absolute)</option>
              <option value="seasonal">Season-relative (01, 02…)</option>
              <option value="absolute">Absolute episode numbers</option>
              <option value="offset">Custom offset</option>
            </select>
          </div>

          {#if draftNumbering === 'offset'}
            <div class="ov-field">
              <label class="ov-field-label" for="ov-off-{editingId}">Episode offset</label>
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
              <label class="ov-field-label" for="ov-id-new">AniList id</label>
              <input
                id="ov-id-new"
                class="form-control bg-dark w-full"
                type="number"
                min="1"
                bind:value={addIdDraft}
                placeholder="AniList id"
              />
            </div>
          {/if}
        {:else if draftGroup || draftAutoGrabGroup || draftNumbering}
          <div class="font-size-12 text-muted">
            {#if draftGroup}<div>Group (search): {draftGroup}</div>{/if}
            {#if draftAutoGrabGroup}<div>Group (AutoGrab): {draftAutoGrabGroup}</div>{/if}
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
          <button type="button" class="btn ov-btn" on:click={cancelEdit}>Cancel</button>
          <button type="button" class="btn btn-primary" on:click={saveRow}>Save</button>
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .ov-backdrop {
    position: fixed;
    inset: 0;
    z-index: 10040;
    background-color: hsla(var(--black-color-hsl), 0.85);
  }
  /* Legacy self-chrome modal (fallback if opened without SoftModal) */
  .ov-panel.ov-modal {
    position: fixed;
    z-index: 10050;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: calc(100% - 4rem);
    max-width: 115rem;
    height: calc(100% - 2rem);
    max-height: calc(100% - 2rem);
    overflow-x: hidden;
    overflow-y: auto;
    background: inherit;
    border: none;
    border-radius: 0.5rem;
    padding: 2rem 3rem 2.5rem;
    display: flex;
    flex-direction: column;
  }
  /* Inside SoftModal — fill torrent-sized shell */
  .ov-panel.ov-soft {
    width: 100%;
    min-height: 100%;
    padding: 2rem 3rem 2.5rem;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
  }
  .ov-head-sticky {
    position: sticky;
    top: 0;
    z-index: 5;
    margin: -2rem -3rem 0;
    padding: 2rem 3rem 1rem;
  }
  .ov-panel.ov-embedded {
    margin-top: 0;
    padding: 0;
    width: 100%;
  }
  .ov-panel.ov-embedded .ov-toolbar {
    margin-top: 0;
  }
  .ov-panel.ov-embedded .ov-list {
    margin-top: 0.5rem;
  }
  .ov-panel.ov-embedded .ov-row {
    background: rgba(0, 0, 0, 0.22);
    margin-bottom: 0.25rem;
    padding: 0.65rem 0.75rem;
  }
  .ov-panel.ov-embedded .ov-editor {
    margin-top: 0.35rem;
  }
  .ov-title {
    font-size: 1.5rem;
    line-height: 1.25;
    margin-bottom: 0.15rem;
  }
  .ov-panel.ov-soft .ov-title,
  .ov-panel.ov-modal .ov-title {
    margin-bottom: 0.25rem;
  }
  .ov-toolbar {
    margin: 1rem 0 0.85rem;
  }
  /* The editor and the wizard's preview wear the app's dropdown panel (--tip-*), like its menus and tooltips. */
  .ov-editor,
  .ov-preview {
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
  .ov-btn:focus {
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
  .ov-link:focus {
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
    gap: 0.5rem;
    margin-top: 0.85rem;
    padding-top: 0.85rem;
    border-top: 1px solid var(--tip-divider);
  }
  .ov-list {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    margin-top: 0.35rem;
  }
  .ov-row {
    display: flex;
    align-items: center;
    gap: 0.15rem;
    padding: 0.55rem 0.5rem;
  }
  .ov-row:hover {
    background: rgba(255, 255, 255, 0.04);
  }
  .ov-preview {
    padding: 0.85rem 1rem;
  }
  .ov-learned {
    display: flex;
    align-items: center;
    gap: 1rem;
    margin: 0.85rem 0;
    padding: 0.7rem 0.85rem;
    background: hsla(var(--white-color-hsl), 0.03);
    border: 1px solid var(--tip-divider);
    border-radius: var(--tip-radius);
  }
  .ov-learned-actions {
    display: flex;
    gap: 0.4rem;
    margin-left: auto;
    flex-shrink: 0;
  }
  .ov-wizard {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }
  .ov-torrent-list {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    flex: 1;
    min-height: 24rem;
    overflow: visible;
    margin: 0 -0.5rem;
    padding: 0.25rem 0.5rem 1.5rem;
  }
  .ov-panel.ov-embedded .ov-torrent-list {
    max-height: min(52vh, 40rem);
    overflow-y: auto;
    min-height: 0;
  }
  .mb-10 { margin-bottom: 0.75rem; }
  .mr-5 { margin-right: 0.5rem; }
  .min-w-0 { min-width: 0; }
  .flex-grow-1 { flex-grow: 1; }
  .flex-shrink-0 { flex-shrink: 0; }
  .w-full { width: 100%; }
</style>
