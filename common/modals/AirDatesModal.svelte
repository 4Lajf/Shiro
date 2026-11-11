<script>
  /**
   * "Air dates": a show's episodes with the day each aired or airs, and the weeks that had none (owner 2026-11-11: "see the airing
   * dates of episodes so you can observe the week the episiode was delayed where there was no episodes"). Opened from the show's
   * menu (ShowContextMenu.svelte). Rows and words: modules/seasonal/airDates.js.
   */
  import { tick } from 'svelte'
  import { readable } from 'svelte/store'
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import ErrorDetails from '@/components/ErrorDetails.svelte'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { airDatesMedia, closeAirDates, ownAirTimes, airTimesPage } from '@/modules/seasonal/airDatesPanel.js'
  import { airDateRows, airDateWords, rowToOpenOn } from '@/modules/seasonal/airDates.js'

  /** The time now, moved on twice a minute: the next episode's countdown counts down. */
  const minute = readable(Date.now(), (set) => {
    const timer = setInterval(() => set(Date.now()), 30_000)
    return () => clearInterval(timer)
  })

  let times = []
  let page = 0
  let more = false
  let loading = false
  let failed = null
  let shownFor = null
  let listEl = null

  $: media = $airDatesMedia
  $: if ((media?.id ?? null) !== shownFor) start(media)
  $: rows = airDateRows(times, { now: $minute })
  $: openOn = rowToOpenOn(rows)

  async function start (show) {
    shownFor = show?.id ?? null
    times = show ? ownAirTimes(show) : []
    page = 0
    more = false
    failed = null
    if (!show) return
    await load(show.id, true)
  }

  /** The next page of air times (the newest first); the first one also brings the list to this week. */
  async function load (id, first = false) {
    if (loading) return
    loading = true
    const got = await airTimesPage(id, page + 1)
    loading = false
    if (shownFor !== id) return
    if (got.failed) failed = got.error || 'no answer'
    else {
      failed = null
      page += 1
      more = got.more
      // The first answer (the newest 50, upcoming ones included) replaces the show's own few: those are the OLDEST the show has,
      // and a long show would list episodes 1-25 and then the newest with nothing between. Later answers add the ones before.
      times = page === 1 ? [...got.times, ...(media?.nextAiringEpisode?.airingAt ? [media.nextAiringEpisode] : [])] : [...times, ...got.times]
    }
    if (first) {
      await tick()
      listEl?.querySelector('.open-on')?.scrollIntoView({ block: 'center' })
    }
  }

  function onKey (/** @type {KeyboardEvent} */ e) {
    if (media && e.key === 'Escape') {
      e.stopPropagation()
      closeAirDates()
    }
  }
</script>

<svelte:window on:keydown|capture={onKey} />

<SoftModal class='m-0 w-full wm-600 mh-full rounded bg-very-dark p-20 mx-20' overflowY='auto' showModal={!!media} close={closeAirDates} id='air_dates'>
  {#if media}
    <div class='d-flex align-items-start mb-15'>
      <div class='mw-0 flex-1'>
        <div class='font-size-18 font-weight-semi-bold text-truncate'>{anilistClient.title(media) || 'Air dates'}</div>
        <div class='text-muted font-size-14'>Air dates</div>
      </div>
      <button type='button' class='btn btn-sm bg-dark-light shadow-none border-0 flex-shrink-0 ml-15' on:click={closeAirDates}>Close</button>
    </div>
    {#if more}
      <button type='button' class='btn btn-sm btn-link text-muted pl-0 mb-5' disabled={loading} on:click={() => load(media.id)}>Earlier episodes</button>
    {/if}
    <div class='air-list' bind:this={listEl}>
      {#each rows as row, i (row.kind === 'episode' ? `e${row.episode}` : `${row.kind}${row.kind === 'none' ? row.at : row.from}`)}
        {@const words = airDateWords(row, { now: $minute })}
        <div class='air-row d-flex align-items-baseline' class:no-episode={row.kind !== 'episode'} class:is-next={row.kind === 'episode' && row.next} class:open-on={i === openOn}>
          <span class='air-what flex-shrink-0'>{words.what}</span>
          <span class='air-when flex-1 mw-0'>{words.when}</span>
          {#if words.countdown}<span class='air-countdown flex-shrink-0 ml-10'>{words.countdown}</span>{/if}
        </div>
      {:else}
        {#if !loading}<div class='text-muted'>No air dates are known for this show.</div>{/if}
      {/each}
    </div>
    {#if failed}
      <div class='text-muted font-size-14 mt-10'>Newer air dates could not be loaded. Try again in a minute.</div>
      <ErrorDetails raw={failed} line='Newer air dates could not be loaded. Try again in a minute.' />
    {/if}
  {/if}
</SoftModal>

<style>
  .air-row {
    padding: 0.45rem 0;
    font-size: 1.5rem;
    line-height: 1.3;
  }
  .air-what {
    width: 12rem;
  }
  .no-episode {
    color: rgba(255, 255, 255, 0.45);
  }
  .is-next {
    font-weight: 600;
  }
  .air-countdown {
    color: rgba(255, 255, 255, 0.7);
    font-weight: 400;
  }
</style>
