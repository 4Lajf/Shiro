<script>
  import { X, Plus, Trash2, Pencil } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { cache } from '@/modules/cache.js'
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
  let addBusy = false
  let focusApplied = false
  let showDetails = false

  /** @type {'list' | 'edit'} */
  let view = 'list'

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

  async function resolveAddId () {
    const id = Number(addIdDraft)
    if (!Number.isFinite(id) || id <= 0) {
      toast.error('Enter the number at the end of the show’s AniList address')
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
    <!-- Inside Settings the card above already says "Fix the search": no second heading (d-none lost to d-flex). -->
    {#if mode !== 'embedded'}
    <div
      class="ov-head d-flex align-items-start justify-content-between"
      class:ov-head-sticky={isSoftShell || isModalShell}
      class:bg-very-dark={isSoftShell || isModalShell}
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
    {/if}

    {#if view === 'list'}
      <!-- What to type stands above the field (as a hint inside it, it was gone with the first digit). -->
      <div class="ov-field-label ov-add-label" id="ov-add-label-{mode}">Number at the end of the show's AniList address</div>
      <div class="ov-toolbar input-group w-full">
        <input
          class="form-control bg-dark"
          type="number"
          min="1"
          aria-labelledby="ov-add-label-{mode}"
          bind:value={addIdDraft}
          on:keydown={(e) => { if (e.key === 'Enter') resolveAddId() }}
        />
        <div class="input-group-append">
          <button
            type="button"
            class="btn btn-secondary text-dark font-weight-bold border-0 d-flex align-items-center justify-content-center text-nowrap"
            disabled={addBusy}
            on:click={resolveAddId}
          >
            <Plus size="1.4rem" class="mr-5" />
            <span>Add / edit</span>
          </button>
        </div>
      </div>

      {#if !rows.length}
        <div class="text-muted font-size-13 py-10">No search fixes yet.</div>
      {:else}
        <div class="ov-list">
          {#each rows as row (`ov:${row.id}`)}
            <div class="ov-row rounded">
              <div class="min-w-0 flex-grow-1">
                <div class="font-weight-semi-bold text-truncate">{displayName(row.id)}</div>
                <div class="font-size-11 text-muted text-truncate">
                  {rowSummary(row)}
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
    {:else}
      <div class="ov-editor">
        {#if editingId === -1}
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
              placeholder="e.g. SubsPlease"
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
              placeholder="Leave blank to follow the last used group"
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
              placeholder="Other names for this show, comma-separated"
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
          <button type="button" class="btn ov-btn" on:click={cancelEdit}>Cancel</button>
          <button type="button" class="btn btn-secondary text-dark font-weight-bold border-0" on:click={saveRow}>Save</button>
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .ov-backdrop {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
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
  /* Inside SoftModal — as tall as its content; the shell (OverridesModal: mh-full) caps it at the screen and scrolls past that */
  .ov-panel.ov-soft {
    width: 100%;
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
  .ov-add-label {
    margin-top: 1rem;
  }
  .ov-add-label + .ov-toolbar {
    margin-top: 0;
  }
  /* On the Settings page the label looks like the names over the Usenet fields beside it. */
  .ov-panel.ov-embedded .ov-add-label {
    margin-top: 0;
    margin-bottom: 0.4rem;
    font-size: 1.3rem;
    font-weight: 400;
    color: var(--dm-muted-text-color);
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
  :global(:root.tv) .ov-field-label,
  :global(:root.tv) .ov-panel.ov-embedded .ov-add-label {
    font-size: 1.35rem;
  }
  :global(:root.tv) .ov-row .font-size-11,
  :global(:root.tv) .ov-editor .font-size-12 {
    font-size: 1.35rem !important;
  }
  @media (hover: none) and (pointer: none) {
    .ov-field-label,
    .ov-panel.ov-embedded .ov-add-label {
      font-size: 1.35rem;
    }
    .ov-row .font-size-11,
    .ov-editor .font-size-12 {
      font-size: 1.35rem !important;
    }
  }
</style>
