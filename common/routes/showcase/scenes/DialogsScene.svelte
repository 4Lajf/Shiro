<script>
  // The app's own questions (R339), opened as the app opens them: the download-folder question (downloadFolder.js `folderQuestion`,
  // the dialog the app keeps mounted) and the Library's delete question with made-up shows. Answering the folder question for real
  // changes this development profile's settings, as in the app.
  import SceneShell from '../SceneShell.svelte'
  import { folderQuestion } from '@/modules/downloadFolder.js'
  import DeleteFilesDialog from '@/routes/library/components/DeleteFilesDialog.svelte'

  const STATES = [
    { id: 'folder', label: 'Where downloads go' },
    { id: 'delete-one', label: 'Delete files: one show' },
    { id: 'delete-many', label: 'Delete files: many shows' }
  ]
  export let state = 'folder'
  let deleting = null
  const GB = 1024 ** 3
  const MANY = Array.from({ length: 11 }, (_, i) => ({ title: `Made-up Show ${i + 1}`, bytes: Math.round((0.4 + i * 0.37) * GB) }))

  function open (id) {
    state = id
    if (id === 'folder') folderQuestion.value = { done: () => { folderQuestion.value = null } }
    else deleting = id === 'delete-one' ? { shows: [{ title: 'Made-up Show', bytes: 3.2 * GB }], keptBytes: 0 } : { shows: MANY, keptBytes: 1.1 * GB }
  }
</script>

<SceneShell title='Questions' hint='The app opens these itself; here a state button opens each one again.' states={STATES} {state} onState={open}>
  <div class='h-full px-15 text-muted'>Press a state above to open its question.</div>
  {#if deleting}
    <DeleteFilesDialog shows={deleting.shows} keptBytes={deleting.keptBytes} onConfirm={() => { deleting = null }} onCancel={() => { deleting = null }} />
  {/if}
</SceneShell>
