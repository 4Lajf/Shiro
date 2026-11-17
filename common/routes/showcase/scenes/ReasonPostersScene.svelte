<script>
  // Every reason line where the viewer meets it (R339, the plan's step 4): one real Home poster per reason code, each with a failed
  // automatic download carrying that code, so its mark and its pop-over show the app's own words (reasons.js). Made-up shows; their
  // records are added to the app's grab list here and taken out again on leaving.
  import { onDestroy } from 'svelte'
  import SceneShell from '../SceneShell.svelte'
  import MissedPosterGrid from '@/routes/seasonal/components/MissedPosterGrid.svelte'
  import { grabQueue } from '@/modules/seasonal/grab/client.js'
  import { REASON_CODES, reasonLabel } from '@/modules/seasonal/grab/reasons.js'
  import { makeMedia, missedFailed } from '../fixtures.js'

  const FIRST_ID = 950000
  const cards = REASON_CODES.map((code, i) => ({
    ...missedFailed,
    media: makeMedia({ id: FIRST_ID + i, title: { userPreferred: reasonLabel(code), romaji: code, english: reasonLabel(code) } })
  }))
  const events = REASON_CODES.map((code, i) => ({ anilistId: FIRST_ID + i, episode: missedFailed.nextEpisode, status: 'failed', reason: code, group: null, title: null }))
  const ours = (ev) => ev?.anilistId >= FIRST_ID && ev.anilistId < FIRST_ID + REASON_CODES.length
  grabQueue.update((list) => [...events, ...(list || []).filter((ev) => !ours(ev))])
  onDestroy(() => grabQueue.update((list) => (list || []).filter((ev) => !ours(ev))))
</script>

<SceneShell title='Reason lines on posters' hint={`${REASON_CODES.length} posters, one per reason code; the mark and its pop-over are the app's own.`}>
  <div class='h-full overflow-y-auto pb-20'>
    <MissedPosterGrid {cards} />
  </div>
</SceneShell>
