<script>
  import MissedPosterGrid from '@/routes/seasonal/components/MissedPosterGrid.svelte'
  import TodayTimelineRow from '@/routes/home/components/TodayTimelineRow.svelte'
  import ContinueWatchingPage from '@/routes/seasonal/ContinueWatchingPage.svelte'
  import SceneShell from '../SceneShell.svelte'
  import {
    makeMedia,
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
    { id: 'today-0', label: 'Today: 0 shows' },
    { id: 'today-10', label: 'Today: 10 shows' },
    { id: 'today-20', label: 'Today: 20 shows' },
    { id: 'continue-watching', label: 'Continue Watching page' },
    { id: 'empty', label: 'Empty' },
    { id: 'grabbing', label: 'Grab busy' },
    { id: 'live', label: 'Live delays' },
    { id: 'cases', label: 'Delay cases' }
  ]

  const HOUR = 3_600_000
  const DAY = 24 * HOUR
  const SAMPLE_COLORS = ['#3db4f2', '#e91e63', '#9c27b0', '#26a69a', '#ff9800', '#5c6bc0', '#ef5350', '#66bb6a']

  /** Generate `count` realistic Today cards spread across today's local 00:30–23:30 window. */
  function makeTodayBatch (count) {
    const now = Date.now()
    const dayStart = new Date(now)
    dayStart.setHours(0, 30, 0, 0)
    const spanMs = 23 * HOUR
    return Array.from({ length: count }, (_, i) => {
      const id = 901000 + i + 1
      const ep = (i % 11) + 2
      const airsAtMs = dayStart.getTime() + Math.round((spanMs * i) / Math.max(1, count - 1))
      const cameOut = airsAtMs <= now
      const media = makeMedia({
        id,
        title: { userPreferred: `Today Show ${i + 1}` },
        coverImage: { extraLarge: './no_image_cover.jpg', large: './no_image_cover.jpg', medium: './no_image_cover.jpg', color: SAMPLE_COLORS[i % SAMPLE_COLORS.length] },
        nextAiringEpisode: { episode: cameOut ? ep + 1 : ep, airingAt: Math.floor((cameOut ? airsAtMs + 7 * DAY : airsAtMs) / 1000) }
      })
      return {
        media,
        progress: Math.max(0, ep - 1 - (i % 3 === 0 ? 1 : 0)),
        latestAired: cameOut ? ep : ep - 1,
        nextEpisode: cameOut ? ep : null,
        upcomingEpisode: cameOut ? ep + 1 : ep,
        airsAtMs,
        airingAtInfo: { time: new Date(airsAtMs), episode: `Episode ${ep} {suffix}` },
        behind: cameOut ? 1 + (i % 3 === 0 ? 1 : 0) : 0,
        currentlyAiring: true
      }
    })
  }

  /** Generate upcoming airing shows spread over the next 6 days for the right half of the timeline. */
  function makeUpcomingBatch (count) {
    const now = Date.now()
    return Array.from({ length: count }, (_, i) => {
      const id = 902000 + i + 1
      const ep = (i % 10) + 4
      const airsAtMs = now + (18 + i * 11) * HOUR
      const media = makeMedia({
        id,
        title: { userPreferred: `Upcoming Series ${i + 1}` },
        coverImage: { extraLarge: './no_image_cover.jpg', large: './no_image_cover.jpg', medium: './no_image_cover.jpg', color: SAMPLE_COLORS[(i + 3) % SAMPLE_COLORS.length] },
        nextAiringEpisode: { episode: ep, airingAt: Math.floor(airsAtMs / 1000) }
      })
      return {
        media,
        progress: ep - 1 - (i % 4),
        latestAired: ep - 1,
        nextEpisode: i % 4 ? ep - (i % 4) : null,
        upcomingEpisode: ep,
        airsAtMs,
        airingAtInfo: { time: new Date(airsAtMs), episode: `Episode ${ep}` },
        behind: i % 4,
        currentlyAiring: true
      }
    })
  }

  const today10 = makeTodayBatch(10)
  const today20 = makeTodayBatch(20)
  const upcomingMany = makeUpcomingBatch(8)
  const continueWatchingBatch = [
    missedBehind,
    missedGrabbing,
    missedFailed,
    missedPaused,
    {
      ...missedBehind,
      media: makeMedia({ id: 902101, format: 'ONA', seasonYear: 2024, genres: ['Sci-Fi', 'Mystery'], title: { userPreferred: 'Cyber ONA Archive' } }),
      progress: 4,
      latestAired: 10,
      nextEpisode: 5,
      behind: 6
    },
    {
      ...missedBehind,
      media: makeMedia({ id: 902102, format: 'MOVIE', seasonYear: 2023, episodes: 1, genres: ['Drama', 'Romance'], title: { userPreferred: 'Feature Film Showcase' } }),
      progress: 0,
      latestAired: 1,
      nextEpisode: 1,
      behind: 1
    }
  ]

  let navNote = ''
  function previewScheduleJump (label) {
    navNote = `Would open Schedule with ${label} pre-selected`
  }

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

  $: today = state === 'empty' || state === 'today-0'
    ? []
    : state === 'today-10'
      ? today10
      : state === 'today-20'
        ? today20
        : [missedToday]
  $: airing = state === 'empty'
    ? []
    : state === 'today-0' || state === 'today-10' || state === 'today-20'
      ? upcomingMany
      : [missedCaughtUp, missedBehind, ...upcomingMany.slice(0, 4)]
  $: catchUp = state === 'empty'
    ? []
    : state === 'grabbing'
      ? [missedGrabbing, missedFailed, missedPaused, missedBehind]
      : [missedBehind, missedGrabbing, missedFailed, missedPaused]
</script>

<SceneShell
  title='Seasonal home'
  hint='Real TodayTimelineRow, MissedPosterGrid, and ContinueWatchingPage sections, including 0, 1, 10 and 20 Today shows.'
  states={STATES}
  {state}
  onState={(id) => { state = id; navNote = '' }}
>
  {#if state === 'continue-watching'}
    <ContinueWatchingPage cards={continueWatchingBatch} onBack={() => { state = 'populated' }} />
  {:else}
  <div class='seasonal h-full w-full overflow-y-auto overflow-x-hidden px-15 pb-30'>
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
      <div class='section'>
        <TodayTimelineRow
          todayCards={today}
          airingCards={airing}
          dayLabel='Today'
          isToday={true}
          signedIn={true}
          onPrevDay={() => previewScheduleJump('yesterday')}
          onTodayClick={() => previewScheduleJump('today')}
          onNextDay={() => previewScheduleJump('tomorrow')}
        >
          <svelte:fragment slot='actions'>
            {#if navNote}
              <span class='nav-note text-muted font-size-12'>{navNote}</span>
            {/if}
          </svelte:fragment>
        </TodayTimelineRow>
      </div>

      <section class='section'>
        <div class='section-head d-flex align-items-baseline mb-5'>
          <h3 class='m-0 font-weight-semi-bold font-size-20'>Continue Watching</h3>
          <span class='text-muted font-size-12 ml-10'>{catchUp.length}</span>
        </div>
        <MissedPosterGrid cards={catchUp} row />
      </section>
    {/if}
  </div>
  {/if}
</SceneShell>

<style>
  .section {
    margin-top: 1.6rem;
  }
  .section:first-child {
    margin-top: 0.8rem;
  }
  .nav-note {
    padding: 0.2rem 0.7rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.06);
  }
</style>
