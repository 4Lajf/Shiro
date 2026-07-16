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
  import { toast } from 'svelte-sonner'

  /** @type {'modal' | 'embedded'} */
  export let mode = 'modal'
  /** When true (embedded), always render content. */
  export let forceOpen = false

  $: open = forceOpen || mode === 'embedded' || $overridesPanelOpen
  $: focusId = $overridesFocusId
  $: perShow = $seasonalSettings.perShow || {}
  $: rows = Object.entries(perShow)
    .map(([id, cfg]) => ({
      id: Number(id),
      enabled: cfg?.enabled !== false,
      preferredGroup: cfg?.preferredGroup || '',
      titleOverrides: Array.isArray(cfg?.titleOverrides) ? cfg.titleOverrides : []
    }))
    .sort((a, b) => a.id - b.id)

  let editingId = /** @type {number | null} */ (null)
  let draftGroup = ''
  let draftTitles = ''
  let draftEnabled = true
  let addIdDraft = ''
  let addBusy = false
  let focusApplied = false

  $: if (open && focusId != null && !focusApplied) {
    focusApplied = true
    const row = rows.find((r) => r.id === focusId)
    if (row) startEdit(row)
    else startCreate(focusId)
  }
  $: if (!open) focusApplied = false

  function close () {
    overridesPanelOpen.value = false
    overridesFocusId.value = null
    editingId = null
  }

  function onKeydown (e) {
    if (mode !== 'modal' || !open) return
    if (e.key === 'Escape') {
      e.preventDefault()
      if (editingId != null) cancelEdit()
      else close()
    }
  }

  function displayName (id) {
    const media = cache.getMedia(id)
    return anilistClient.title(media) || media?.title?.romaji || media?.title?.english || `#${id}`
  }

  function startEdit (row) {
    editingId = row.id
    draftGroup = row.preferredGroup
    draftTitles = row.titleOverrides.join(', ')
    draftEnabled = row.enabled
    addIdDraft = String(row.id)
  }

  function startCreate (id = null) {
    editingId = id != null ? Number(id) : -1
    draftGroup = ''
    draftTitles = ''
    draftEnabled = true
    addIdDraft = id != null ? String(id) : ''
  }

  function cancelEdit () {
    editingId = null
    overridesFocusId.value = null
  }

  function saveRow () {
    const id = editingId === -1 ? Number(addIdDraft) : editingId
    if (!Number.isFinite(id) || id <= 0) {
      toast.error('Enter a valid AniList id')
      return
    }
    const titles = draftTitles.split(',').map((s) => s.trim()).filter(Boolean)
    const next = { ...(perShow || {}) }
    /** @type {{ enabled?: boolean, preferredGroup?: string, titleOverrides?: string[] }} */
    const entry = {}
    if (!draftEnabled) entry.enabled = false
    if (draftGroup.trim()) entry.preferredGroup = draftGroup.trim()
    if (titles.length) entry.titleOverrides = titles
    if (!Object.keys(entry).length && draftEnabled) delete next[id]
    else next[id] = entry
    updateSeasonalSettings({ perShow: next })
    toast.success(`Saved overrides for ${displayName(id)}`)
    editingId = null
    overridesFocusId.value = null
  }

  function deleteRow (id) {
    const next = { ...(perShow || {}) }
    delete next[id]
    updateSeasonalSettings({ perShow: next })
    if (editingId === id) editingId = null
    toast.message('Override removed')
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
</script>

<svelte:window on:keydown={onKeydown} />

{#if open}
  {#if mode === 'modal'}
    <div class="ov-backdrop" role="presentation" on:click={close} on:keydown={() => {}}></div>
  {/if}
  <div
    class="ov-panel"
    class:ov-modal={mode === 'modal'}
    class:ov-embedded={mode === 'embedded'}
    role="dialog"
    aria-label="Per-show AutoGrab overrides"
    aria-modal={mode === 'modal' ? 'true' : undefined}
  >
    <div class="ov-head d-flex align-items-start justify-content-between">
      <div class="min-w-0">
        <div class="ov-title font-weight-bold">Per-show overrides</div>
        <div class="text-muted font-size-12">
          AutoGrab on/off, preferred group, and Nyaa search titles for a single show.
        </div>
      </div>
      {#if mode === 'modal'}
        <button type="button" class="btn btn-square btn-link text-muted p-5 flex-shrink-0" use:click={close} aria-label="Close">
          <X size="1.6rem" />
        </button>
      {/if}
    </div>

    {#if editingId == null}
      <div class="ov-toolbar input-group">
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
            class="btn btn-primary d-flex align-items-center justify-content-center"
            disabled={addBusy}
            on:click={resolveAddId}
          >
            <Plus size="1.4rem" class="mr-5" />
            <span>Add / edit</span>
          </button>
        </div>
      </div>
    {/if}

    {#if editingId != null}
      <div class="ov-editor bg-dark-light rounded">
        <div class="ov-editor-title font-weight-semi-bold">
          {#if editingId === -1}
            New override
          {:else}
            {displayName(editingId)}
            <span class="text-muted font-weight-medium">#{editingId}</span>
          {/if}
        </div>

        <div class="ov-field ov-field-row">
          <div class="ov-field-copy min-w-0">
            <div class="ov-field-label">AutoGrab</div>
            <div class="text-muted font-size-12">Include this show in automatic sweeps</div>
          </div>
          <div class="custom-switch fit-content flex-shrink-0">
            <input type="checkbox" id="ov-enabled-{editingId}" bind:checked={draftEnabled} />
            <label for="ov-enabled-{editingId}">{draftEnabled ? 'On' : 'Off'}</label>
          </div>
        </div>

        <div class="ov-field">
          <label class="ov-field-label" for="ov-group-{editingId}">Preferred group</label>
          <input
            id="ov-group-{editingId}"
            class="form-control bg-dark w-full"
            type="text"
            bind:value={draftGroup}
            placeholder="e.g. SubsPlease"
          />
        </div>

        <div class="ov-field">
          <label class="ov-field-label" for="ov-titles-{editingId}">Title overrides</label>
          <textarea
            id="ov-titles-{editingId}"
            class="form-control bg-dark w-full ov-textarea"
            rows="3"
            bind:value={draftTitles}
            placeholder="Comma-separated Nyaa search titles"
          ></textarea>
        </div>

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

        <div class="ov-actions">
          <button type="button" class="btn btn-secondary" on:click={cancelEdit}>Cancel</button>
          <button type="button" class="btn btn-primary" on:click={saveRow}>Save</button>
        </div>
      </div>
    {/if}

    {#if editingId == null}
      {#if !rows.length}
        <div class="text-muted font-size-13 py-10">No per-show overrides yet.</div>
      {:else}
        <div class="ov-list">
          {#each rows as row (`ov:${row.id}`)}
            <div class="ov-row rounded">
              <div class="min-w-0 flex-grow-1">
                <div class="font-weight-semi-bold text-truncate">{displayName(row.id)}</div>
                <div class="font-size-11 text-muted text-truncate">
                  #{row.id}
                  · {row.enabled ? 'enabled' : 'disabled'}
                  {#if row.preferredGroup} · {row.preferredGroup}{/if}
                  {#if row.titleOverrides.length} · {row.titleOverrides.length} title{row.titleOverrides.length === 1 ? '' : 's'}{/if}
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
    {/if}
  </div>
{/if}

<style>
  .ov-backdrop {
    position: fixed;
    inset: 0;
    z-index: 10040;
    background: hsla(var(--black-color-hsl, 0, 0%, 0%), 0.85);
  }
  .ov-panel.ov-modal {
    position: fixed;
    z-index: 10050;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: min(48rem, calc(100vw - 2rem));
    max-height: 80vh;
    overflow-y: auto;
    background: var(--dm-card-bg, #1a1c22);
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 0.5rem;
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.55);
    padding: 1.15rem 1.35rem 1.35rem;
  }
  .ov-panel.ov-embedded {
    margin-top: 0.25rem;
    padding: 0;
  }
  .ov-title {
    font-size: 1.5rem;
    line-height: 1.25;
    margin-bottom: 0.15rem;
  }
  .ov-toolbar {
    margin: 1rem 0 0.85rem;
  }
  .ov-editor {
    margin-top: 1rem;
    padding: 1rem 1.1rem 1.05rem;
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
    justify-content: flex-end;
    gap: 0.5rem;
    margin-top: 1rem;
    padding-top: 0.85rem;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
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
  .mr-5 { margin-right: 0.5rem; }
  .min-w-0 { min-width: 0; }
  .flex-grow-1 { flex-grow: 1; }
  .flex-shrink-0 { flex-shrink: 0; }
  .w-full { width: 100%; }
</style>
