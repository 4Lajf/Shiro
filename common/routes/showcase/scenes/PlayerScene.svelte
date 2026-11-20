<script>
  // The app's own player (PlayerPage.svelte, R339 step 5 of the kit's plan) on a made-up video recorded in the page
  // (standInVideo.js). Each state mounts the player afresh and reaches its state the way a viewer does: the video element plays,
  // pauses or runs to its end, and the keys panel and the stats are the player's own key actions. The made-up show has no episode
  // count and no next airing, so the player never marks it watched on a list; leaving the scene puts the app's keys back.
  import { onDestroy, tick } from 'svelte'
  import { get } from 'svelte/store'
  import { binds, condition } from 'svelte-keybinds'
  import PlayerPage from '@/routes/player/PlayerPage.svelte'
  import SceneShell from '../SceneShell.svelte'
  import { makeMedia } from '../fixtures.js'
  import { makeStandInVideo } from '../standInVideo.js'
  import { PLAYER_STATES, playerMedia, playerFiles, videoAddresses } from '../playerFixtures.js'

  export let state = 'paused'

  // The player sets the app's keys and the rule for when they work as it starts; the app's own player started first, so its are
  // kept here and put back on leaving.
  const appBinds = get(binds)
  const appCondition = get(condition)
  onDestroy(() => {
    binds.set(appBinds)
    condition.set(appCondition)
  })

  const show = makeMedia({ id: 900020, idMal: null, episodes: null, nextAiringEpisode: null, status: 'FINISHED', title: { userPreferred: 'Made-up Show' } })
  const media = playerMedia(show)

  let recorded = null
  let failedToRecord = null
  makeStandInVideo({ seconds: 8, label: 'Made-up Show' })
    .then(blob => { recorded = blob })
    .catch(err => { failedToRecord = String(err?.message || err) })
  // Each state's player gets its own address for the recorded video (the player may free the one it was given), all freed on leaving.
  const addresses = videoAddresses(blob => URL.createObjectURL(blob), url => URL.revokeObjectURL(url))
  onDestroy(() => addresses.freeAll())

  let player
  let host
  $: files = recorded ? playerFiles(addresses.next(recorded), state === 'unknown') : []
  $: if (player && files.length) start(state)

  function runKey (id) {
    const bind = Object.values(get(binds) || {}).find(b => b?.id === id)
    bind?.fn?.()
  }

  let started = null
  async function start (s) {
    if (started === player) return
    started = player
    await tick()
    player.playFile(0)
    await tick()
    const video = host?.querySelector('video')
    if (!video) return
    if (video.readyState < 1) await new Promise(resolve => video.addEventListener('loadedmetadata', resolve, { once: true }))
    // The player's own start pauses it outside the player page; the state is set after that.
    await new Promise(resolve => setTimeout(resolve, 300))
    if (s === 'playing') video.play()
    else if (s === 'paused' || s === 'mini' || s === 'unknown') video.currentTime = 3
    else if (s === 'ended') { video.currentTime = Math.max(0, video.duration - 0.2); video.play() }
    else if (s === 'keys') runKey('help_outline')
    else if (s === 'stats') { video.currentTime = 3; runKey('list') }
  }
</script>

<SceneShell
  title='Player'
  hint='The app’s own player on a made-up 8-second video recorded in this page.'
  states={PLAYER_STATES}
  {state}
  onState={(id) => { state = id }}
>
  <div class='h-full w-full d-flex align-items-center justify-content-center' bind:this={host}>
    {#if failedToRecord}
      <div class='text-muted px-15'>The made-up video could not be recorded: {failedToRecord}</div>
    {:else if !recorded}
      <div class='text-muted px-15'>Recording the made-up video (8 s)…</div>
    {:else}
      {#key state}
        <div class={state === 'mini' ? 'mini-box' : 'h-full w-full'}>
          <PlayerPage bind:this={player} {files} playableFiles={files} {media} miniplayer={state === 'mini'} updateCurrent={() => {}} />
        </div>
      {/key}
    {/if}
  </div>
</SceneShell>

<style>
  .mini-box {
    width: 36rem;
    height: 20.25rem;
    position: relative;
  }
</style>
