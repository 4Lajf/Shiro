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

  /** @type {string} */
  export let state = 'populated'

  const STATES = [
    { id: 'populated', label: 'Populated' },
    { id: 'empty', label: 'Empty' },
    { id: 'grabbing', label: 'Grab busy' },
    { id: 'live', label: 'Live delays' }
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
