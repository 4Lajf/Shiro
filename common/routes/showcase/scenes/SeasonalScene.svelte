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

  /** @type {string} */
  export let state = 'populated'

  const STATES = [
    { id: 'populated', label: 'Populated' },
    { id: 'empty', label: 'Empty' },
    { id: 'grabbing', label: 'Grab busy' }
  ]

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
  hint='Real MissedPosterGrid sections. Hover for previews; click / context menu use the live seasonal handlers.'
  states={STATES}
  {state}
  onState={(id) => { state = id }}
>
  <div class='seasonal h-full w-full overflow-y-auto overflow-x-hidden px-10 pb-30'>
    {#if state === 'empty'}
      <div class='p-40 text-center text-muted font-size-16'>Nothing airing right now.</div>
    {:else}
      <section class='section'>
        <div class='section-head d-flex align-items-baseline px-10 mb-5'>
          <h3 class='m-0 font-weight-semi-bold font-size-20'>Today</h3>
          <span class='text-muted font-size-12 ml-10'>{today.length}</span>
        </div>
        <MissedPosterGrid cards={today} previewMode='episode' enablePreview={true} />
      </section>

      <section class='section'>
        <div class='section-head d-flex align-items-baseline px-10 mb-5'>
          <h3 class='m-0 font-weight-semi-bold font-size-20'>Airing</h3>
          <span class='text-muted font-size-12 ml-10'>{airing.length}</span>
        </div>
        <MissedPosterGrid cards={airing} enablePreview={true} />
      </section>

      <section class='section'>
        <div class='section-head d-flex align-items-baseline px-10 mb-5'>
          <h3 class='m-0 font-weight-semi-bold font-size-20'>Continue Watching</h3>
          <span class='text-muted font-size-12 ml-10'>{catchUp.length}</span>
        </div>
        <MissedPosterGrid cards={catchUp} enablePreview={true} />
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
