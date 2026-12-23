<script>
  // The app's own questions (R339), opened as the app opens them: the download-folder question (downloadFolder.js `folderQuestion`,
  // the dialog the app keeps mounted) and the Library's delete question with made-up shows. Answering the folder question for real
  // changes this development profile's settings, as in the app. Also the app's own Fix the search window, a made-up show's Air dates
  // window (it asks AniList for that show's air times as the app does; a made-up show has none there, so the newest it lists is
  // its next episode) and the profiles window, each opened by the app's own opener.
  import SceneShell from '../SceneShell.svelte'
  import { folderQuestion } from '@/modules/downloadFolder.js'
  import { askConfirm } from '@/modules/confirmDialog.js'
  import { confirmBulkGrab } from '@/modules/seasonal/grab/bulkConfirm.js'
  import DeleteFilesDialog from '@/routes/library/components/DeleteFilesDialog.svelte'
  import FirstLaunchSetupModal from '@/components/FirstLaunchSetupModal.svelte'
  import { openOverridesPanel } from '@/modules/seasonal/overridesPanel.js'
  import { openAirDates } from '@/modules/seasonal/airDatesPanel.js'
  import { modal } from '@/modules/navigation.js'
  import { makeMedia } from '../fixtures.js'

  const STATES = [
    { id: 'first-launch', label: 'First-launch setup', desc: 'One-time welcome modal for common preferences, download folder, and automatic downloads.' },
    { id: 'folder', label: 'Where downloads go', desc: 'First-run prompt asking where to store downloaded episodes.' },
    { id: 'bulk-grab', label: 'Bulk auto-download (7)', desc: 'Batch download selector before starting several episodes at once.' },
    { id: 'delete-one', label: 'Delete files: one show', desc: 'Library file deletion confirmation for a single show.' },
    { id: 'delete-many', label: 'Delete files: many shows', desc: 'Library file deletion confirmation with shared-pack notice.' },
    { id: 'confirm-danger', label: 'Confirm delete', desc: 'App-wide destructive confirmation dialog with danger action.' },
    { id: 'confirm-neutral', label: 'Confirm action', desc: 'App-wide standard confirmation dialog.' },
    { id: 'fix-search', label: 'Fix the search', desc: 'Per-show search overrides, group pinning, and episode numbering.' },
    { id: 'air-dates', label: 'Air dates', desc: 'Episode broadcast timeline with delays and break weeks.' },
    { id: 'profiles', label: 'Profiles', desc: 'Account and profile switcher modal.' }
  ]
  export let state = 'first-launch'
  let deleting = null
  let showFirstLaunch = false
  const GB = 1024 ** 3
  const MANY = Array.from({ length: 11 }, (_, i) => ({ title: `Made-up Show ${i + 1}`, bytes: Math.round((0.4 + i * 0.37) * GB) }))
  const BULK_TARGETS = Array.from({ length: 7 }, (_, i) => ({
    anilistId: 903000 + i + 1,
    nextEpisode: i + 3,
    displayTitle: `Made-up Seasonal Show ${i + 1}`,
    cover: './no_image_cover.jpg'
  }))

  // A made-up show airing weekly: eight episodes out, the ninth in two days.
  const WEEK = 7 * 86_400
  const nowS = Math.floor(Date.now() / 1000)
  const AIRING_SHOW = makeMedia({
    id: 900030,
    idMal: null,
    title: { userPreferred: 'Made-up Weekly Show' },
    airingSchedule: { nodes: Array.from({ length: 8 }, (_, i) => ({ episode: i + 1, airingAt: nowS - (8 - i) * WEEK + 2 * 86_400 })) },
    nextAiringEpisode: { episode: 9, airingAt: nowS + 2 * 86_400, timeUntilAiring: 2 * 86_400 }
  })

  function open (id) {
    state = id
    showFirstLaunch = false
    if (id === 'first-launch') showFirstLaunch = true
    else if (id === 'folder') folderQuestion.value = { done: () => { folderQuestion.value = null } }
    else if (id === 'bulk-grab') confirmBulkGrab(BULK_TARGETS, { overflowCount: 3, source: 'auto', forcePrompt: true })
    else if (id === 'confirm-danger') askConfirm({ title: 'Delete all downloaded files for "Made-up Show"?', message: 'Episodes that were downloaded together with another show stay.', detail: 'This does not remove the anime from your list.', confirmLabel: 'Delete files', danger: true })
    else if (id === 'confirm-neutral') askConfirm({ title: 'Apply this change now?', message: 'This updates the current view without deleting any files.', confirmLabel: 'Continue' })
    else if (id === 'fix-search') openOverridesPanel()
    else if (id === 'air-dates') openAirDates(AIRING_SHOW)
    else if (id === 'profiles') modal.open(modal.PROFILE)
    else deleting = id === 'delete-one' ? { shows: [{ title: 'Made-up Show', bytes: 3.2 * GB }], keptBytes: 0 } : { shows: MANY, keptBytes: 1.1 * GB }
  }
</script>

<SceneShell title='Questions' hint='The app opens these itself; click any card or state button above to open it.' states={STATES} {state} onState={open}>
  <div class='h-full overflow-y-auto dialogs-body'>
    <div class='dialogs-grid'>
      {#each STATES as item (item.id)}
        <button type='button' class='dialog-launch-card' data-focus-tier='row' class:active={state === item.id} on:click={() => open(item.id)}>
          <div class='dialog-launch-title'>{item.label}</div>
          <div class='dialog-launch-desc'>{item.desc}</div>
        </button>
      {/each}
    </div>
  </div>
  {#if showFirstLaunch}
    <FirstLaunchSetupModal preview={true} onClose={() => { showFirstLaunch = false }} />
  {/if}
  {#if deleting}
    <DeleteFilesDialog shows={deleting.shows} keptBytes={deleting.keptBytes} onConfirm={() => { deleting = null }} onCancel={() => { deleting = null }} />
  {/if}
</SceneShell>

<style>
  .dialogs-body {
    padding: 2rem;
  }
  .dialogs-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(24rem, 1fr));
    gap: 1rem;
    max-width: 100rem;
  }
  .dialog-launch-card {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.45rem;
    padding: 1.35rem 1.5rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: var(--dark-color-light);
    color: inherit;
    text-align: left;
    cursor: pointer;
    transform: none !important;
    transition: background-color 0.14s ease;
  }
  @media (hover: hover) {
    .dialog-launch-card:hover {
      background: var(--dark-color-very-light);
    }
  }
  .dialog-launch-card.active {
    background: var(--gray-color-light);
  }
  .dialog-launch-card:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }
  :global(:root.phone:not(.tv)) .dialogs-body {
    padding: 12px 14px 20px;
  }
  :global(:root.phone:not(.tv)) .dialogs-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
  :global(:root.phone:not(.tv)) .dialog-launch-card {
    padding: 12px 14px;
  }
  :global(:root.phone:not(.tv):not(.gamepad-nav)) .dialog-launch-card:focus {
    outline: none !important;
    box-shadow: none !important;
  }
  .dialog-launch-title {
    font-size: 1.4rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
    line-height: 1.25;
  }
  .dialog-launch-desc {
    font-size: 1.22rem;
    line-height: 1.4;
    color: hsla(var(--white-color-hsl), 0.58);
  }
</style>
