<script>
  import MissedPosterGrid from '@/routes/seasonal/components/MissedPosterGrid.svelte'
  import SceneShell from '../SceneShell.svelte'
  import {
    missedToday,
    missedCaughtUp,
    missedBehind,
    missedGrabbing,
    missedFailed,
    missedPaused
  } from '../fixtures.js'

  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { airingAt } from '@/modules/anime/anime.js'
  import { scheduleDelaysByMedia } from '@/modules/seasonal/scheduleDelays.js'
  import { arrivalsByMedia } from '@/modules/seasonal/lateSubs.js'
  import { onDestroy } from 'svelte'

  /** @type {string} */
  export let state = 'populated'

  const STATES = [
    { id: 'populated', label: 'Populated' },
    { id: 'empty', label: 'Empty' },
    { id: 'grabbing', label: 'Grab busy' },
    { id: 'live', label: 'Live delays' },
    { id: 'cases', label: 'Delay cases' }
  ]

  // Real shows from AniList, as the seasonal page builds its cards, for checking the delay banner without a signed-in list
  // (docs/episode-delays-research-2026-11-07.md). Edit the ids to look at other shows.
  const LIVE_IDS = [189123, 195516, 209219, 199007]
  let liveCards = []
  let liveError = ''
  async function loadLive () {
    liveError = ''
    const cards = []
    for (const id of LIVE_IDS) {
      try {
        const media = (await anilistClient.searchIDSingle({ id }))?.data?.Media
        if (!media) continue
        const aired = Math.max(0, (media.nextAiringEpisode?.episode ?? 1) - 1)
        const at = airingAt(media, {}) || null
        cards.push({ media, progress: aired, latestAired: aired, nextEpisode: null, upcomingEpisode: media.nextAiringEpisode?.episode ?? null,
          airsAtMs: at?.time instanceof Date ? at.time.getTime() : null, airingAtInfo: at, behind: 0, currentlyAiring: true })
      } catch (error) {
        liveError = String(error?.message || error)
      }
    }
    liveCards = cards
  }
  $: if (state === 'live' && !liveCards.length) loadLive()

  // Delay cases (owner 2026-11-08, R92 and its correction): real AniList entries with the inputs each case needs, through the real
  // poster code. Chiikawa and Wanmei Shijie 7: the AnimeSchedule rows the release index served from the live API on 2026-11-07 23:20Z.
  // Hiatus: a real airing show (Kusuriya S3) marked as on hiatus, its future air times dropped (AniList had no hiatus show that day).
  // Late subs: a real show (Tantei wa Mou, Shindeiru S2) whose earlier episodes came from a steady group 1 h after airing and whose
  // newest episode has nothing yet. Re-applied every 5 s so a connected index's reads do not replace them.
  const CASE_SCHEDULE = [
    { anilistId: 140842, route: 'chiikawa', title: 'Chiikawa', air: 'raw', episode: 383, episodeFrom: null, delayedFrom: '2026-10-05T00:00:00.000Z', delayedUntil: null, indefinite: false, text: 'Delayed' },
    { anilistId: 140842, route: 'chiikawa', title: 'Chiikawa', air: 'raw', episode: 384, episodeFrom: null, delayedFrom: '2026-10-05T00:00:00.000Z', delayedUntil: null, indefinite: false, text: 'Delayed' },
    { anilistId: 217628, route: 'wanmei-shijie-7', title: 'Wanmei Shijie 7', air: 'raw', episode: 3, episodeFrom: null, delayedFrom: '2026-10-01T00:00:00.000Z', delayedUntil: '2026-12-31T00:00:00.000Z', indefinite: false, text: 'Delayed' }
  ]
  let caseCards = []
  let caseTimer = null
  const caseArrivals = (media) => {
    const now = Date.now()
    const aired = (media.airingSchedule?.nodes || []).filter((n) => n.airingAt * 1000 <= now).slice(-4)
    return aired.map((n, i) => {
      const airedAt = n.airingAt * 1000
      const first = i < aired.length - 1 ? new Date(airedAt + 3600000).toISOString() : null
      return { episode: n.episode, airedAt, arrivals: { at: new Date(now).toISOString(), first, byGroup: first ? { SubsPlease: first } : {} } }
    })
  }
  function applyCases (late) {
    scheduleDelaysByMedia.value = { ...scheduleDelaysByMedia.value, 140842: CASE_SCHEDULE.filter((d) => d.anilistId === 140842), 217628: CASE_SCHEDULE.filter((d) => d.anilistId === 217628) }
    if (late) arrivalsByMedia.value = { ...arrivalsByMedia.value, [late.id]: caseArrivals(late) }
  }
  async function loadCases () {
    const cards = []
    let late = null
    for (const id of [140842, 217628, 195516, 152677]) {
      try {
        let media = (await anilistClient.searchIDSingle({ id }))?.data?.Media
        if (!media) continue
        // The changed copies get their own id (negative, never an AniList id): the poster reads a show from the shared cache by id, which
        // would put the real entry back, and the release index's reads for a real id would replace the late-subs history.
        if (id === 195516) {
          const nodes = (media.airingSchedule?.nodes || []).filter((n) => n.airingAt * 1000 <= Date.now())
          media = { ...media, id: -id, status: 'HIATUS', nextAiringEpisode: null, airingSchedule: { ...media.airingSchedule, nodes } }
        }
        if (id === 152677) { media = { ...media, id: -id }; late = media }
        const aired = Math.max(0, (media.nextAiringEpisode?.episode ?? 1) - 1)
        const at = airingAt(media, {}) || null
        cards.push({ media, progress: aired, latestAired: aired, nextEpisode: null, upcomingEpisode: media.nextAiringEpisode?.episode ?? null,
          airsAtMs: at?.time instanceof Date ? at.time.getTime() : null, airingAtInfo: at, behind: 0, currentlyAiring: true })
      } catch (error) {
        liveError = String(error?.message || error)
      }
    }
    applyCases(late)
    clearInterval(caseTimer)
    caseTimer = setInterval(() => applyCases(late), 5000)
    caseCards = cards
  }
  $: if (state === 'cases' && !caseCards.length) loadCases()
  $: if (state !== 'cases' && caseTimer) { clearInterval(caseTimer); caseTimer = null }
  onDestroy(() => clearInterval(caseTimer))

  $: today = state === 'empty' ? [] : [missedToday]
  $: airing = state === 'empty' ? [] : [missedCaughtUp, missedBehind]
  $: catchUp = state === 'empty'
    ? []
    : state === 'grabbing'
      ? [missedGrabbing, missedFailed, missedPaused, missedBehind]
      : [missedBehind, missedGrabbing, missedFailed, missedPaused]
</script>

<SceneShell
  title='Seasonal home'
  hint='Real MissedPosterGrid sections. Hover zooms a card; click / context menu use the live seasonal handlers.'
  states={STATES}
  {state}
  onState={(id) => { state = id }}
>
  <div class='seasonal h-full w-full overflow-y-auto overflow-x-hidden px-10 pb-30'>
    {#if state === 'empty'}
      <div class='p-40 text-center text-muted font-size-16'>Nothing airing right now.</div>
    {:else if state === 'cases'}
      <section class='section'>
        <div class='section-head d-flex align-items-baseline px-10 mb-5'>
          <h3 class='m-0 font-weight-semi-bold font-size-20'>Airing</h3>
          <span class='text-muted font-size-12 ml-10'>{caseCards.length}{liveError ? ` · ${liveError}` : ''}</span>
        </div>
        <MissedPosterGrid cards={caseCards} />
      </section>
    {:else if state === 'live'}
      <section class='section'>
        <div class='section-head d-flex align-items-baseline px-10 mb-5'>
          <h3 class='m-0 font-weight-semi-bold font-size-20'>Airing</h3>
          <span class='text-muted font-size-12 ml-10'>{liveCards.length}{liveError ? ` · ${liveError}` : ''}</span>
        </div>
        <MissedPosterGrid cards={liveCards} />
      </section>
    {:else}
      <section class='section'>
        <div class='section-head d-flex align-items-baseline px-10 mb-5'>
          <h3 class='m-0 font-weight-semi-bold font-size-20'>Today</h3>
          <span class='text-muted font-size-12 ml-10'>{today.length}</span>
        </div>
        <MissedPosterGrid cards={today} previewMode='episode' />
      </section>

      <section class='section'>
        <div class='section-head d-flex align-items-baseline px-10 mb-5'>
          <h3 class='m-0 font-weight-semi-bold font-size-20'>Airing</h3>
          <span class='text-muted font-size-12 ml-10'>{airing.length}</span>
        </div>
        <MissedPosterGrid cards={airing} />
      </section>

      <section class='section'>
        <div class='section-head d-flex align-items-baseline px-10 mb-5'>
          <h3 class='m-0 font-weight-semi-bold font-size-20'>Continue Watching</h3>
          <span class='text-muted font-size-12 ml-10'>{catchUp.length}</span>
        </div>
        <MissedPosterGrid cards={catchUp} />
      </section>
    {/if}
  </div>
</SceneShell>

<style>
  .section {
    margin-top: 1.6rem;
  }
  .section:first-child {
    margin-top: 0.8rem;
  }
</style>
