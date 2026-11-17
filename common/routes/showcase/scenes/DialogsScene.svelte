<script>
  // The app's own questions (R339), opened as the app opens them: the download-folder question (downloadFolder.js `folderQuestion`,
  // the dialog the app keeps mounted) and the Library's delete question with made-up shows. Answering the folder question for real
  // changes this development profile's settings, as in the app. Also the app's own Fix the search window, a made-up show's Air dates
  // window (it asks AniList for that show's air times as the app does; a made-up show has none there, so the newest it lists is
  // its next episode) and the profiles window, each opened by the app's own opener.
  import SceneShell from '../SceneShell.svelte'
  import { folderQuestion } from '@/modules/downloadFolder.js'
  import DeleteFilesDialog from '@/routes/library/components/DeleteFilesDialog.svelte'
  import { openOverridesPanel } from '@/modules/seasonal/overridesPanel.js'
  import { openAirDates } from '@/modules/seasonal/airDatesPanel.js'
  import { modal } from '@/modules/navigation.js'
  import { makeMedia } from '../fixtures.js'

  const STATES = [
    { id: 'folder', label: 'Where downloads go' },
    { id: 'delete-one', label: 'Delete files: one show' },
    { id: 'delete-many', label: 'Delete files: many shows' },
    { id: 'fix-search', label: 'Fix the search' },
    { id: 'air-dates', label: 'Air dates' },
    { id: 'profiles', label: 'Profiles' }
  ]
  export let state = 'folder'
  let deleting = null
  const GB = 1024 ** 3
  const MANY = Array.from({ length: 11 }, (_, i) => ({ title: `Made-up Show ${i + 1}`, bytes: Math.round((0.4 + i * 0.37) * GB) }))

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
    if (id === 'folder') folderQuestion.value = { done: () => { folderQuestion.value = null } }
    else if (id === 'fix-search') openOverridesPanel()
    else if (id === 'air-dates') openAirDates(AIRING_SHOW)
    else if (id === 'profiles') modal.open(modal.PROFILE)
    else deleting = id === 'delete-one' ? { shows: [{ title: 'Made-up Show', bytes: 3.2 * GB }], keptBytes: 0 } : { shows: MANY, keptBytes: 1.1 * GB }
  }
</script>

<SceneShell title='Questions' hint='The app opens these itself; here a state button opens each one again.' states={STATES} {state} onState={open}>
  <div class='h-full px-15 text-muted'>Press a state above to open its question.</div>
  {#if deleting}
    <DeleteFilesDialog shows={deleting.shows} keptBytes={deleting.keptBytes} onConfirm={() => { deleting = null }} onCancel={() => { deleting = null }} />
  {/if}
</SceneShell>
