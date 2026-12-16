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
    // Nothing watched: a miss on an episode already watched counts as settled and draws no mark (pendingDecisions.js decisionResolved).
    media: makeMedia({ id: FIRST_ID + i, title: { userPreferred: reasonLabel(code), romaji: code, english: reasonLabel(code) }, mediaListEntry: { id: FIRST_ID + i, progress: 0, status: 'CURRENT', score: 0, repeat: 0 } })
  }))
  // Recorded now, so a miss is fresh, not one old enough to have been dropped.
  const at = Date.now()
  const events = REASON_CODES.map((code, i) => ({ anilistId: FIRST_ID + i, episode: missedFailed.nextEpisode, status: 'failed', reason: code, group: null, title: null, updatedAt: at, firstAttemptAt: at }))
  const ours = (ev) => ev?.anilistId >= FIRST_ID && ev.anilistId < FIRST_ID + REASON_CODES.length
  // The app's own record list replaces the whole list when it refreshes: the scene's records are put back each time, while it is open.
  const putBack = (list) => (Array.isArray(list) && events.every((e) => list.some((ev) => ev?.anilistId === e.anilistId)) ? null : [...events, ...(list || []).filter((ev) => !ours(ev))])
  const stop = grabQueue.subscribe((list) => { const next = putBack(list); if (next) grabQueue.value = next })
  onDestroy(() => { stop(); grabQueue.update((list) => (list || []).filter((ev) => !ours(ev))) })
</script>

<SceneShell title='Reason lines on posters' hint={`${REASON_CODES.length} posters, one per reason code; the mark and its pop-over are the app's own.`}>
  <div class='h-full overflow-y-auto px-20 pt-10 pb-20'>
    <MissedPosterGrid {cards} />
  </div>
</SceneShell>
