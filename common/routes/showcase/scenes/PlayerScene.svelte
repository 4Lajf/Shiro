<script>
  // The app's own player (PlayerPage.svelte, R339 step 5 of the kit's plan) driven by MockEngineAdapter so
  // every state renders immediately without spawning libmpv or waiting to record a synthetic WebM blob.
  import { onDestroy, tick } from 'svelte'
  import { get } from 'svelte/store'
  import { binds, condition } from 'svelte-keybinds'
  import PlayerPage from '@/routes/player/PlayerPage.svelte'
  import { MockEngineAdapter } from '@/modules/player/adapters/mockEngineAdapter.js'
  import SceneShell from '../SceneShell.svelte'
  import { makeMedia } from '../fixtures.js'
  import { PLAYER_STATES, playerMedia, playerFiles } from '../playerFixtures.js'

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

  const engineFactory = () => new MockEngineAdapter({ duration: 8, label: 'Made-up Show' })

  let player
  $: files = playerFiles('mock://made-up-show-02.mkv', state === 'unknown')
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
    const engine = player.getEngine?.()
    if (!engine) return
    if (!engine.ready) {
      await new Promise(resolve => engine.addEventListener('loadedmetadata', resolve, { once: true }))
    }
    // The player's own start pauses it outside the player page; the state is set after that.
    await new Promise(resolve => setTimeout(resolve, 150))
    if (s === 'playing') await engine.play()
    else if (s === 'paused' || s === 'mini' || s === 'unknown') await engine.seek(3)
    else if (s === 'ended') { await engine.seek(Math.max(0, engine.duration - 0.1)); await engine.play() }
    else if (s === 'keys') runKey('help_outline')
    else if (s === 'stats') { await engine.seek(3); runKey('list') }
  }
</script>

<SceneShell
  title='Player'
  hint='The app’s own libmpv player on a synthetic 8-second episode preview.'
  states={PLAYER_STATES}
  {state}
  onState={(id) => { state = id }}
>
  <div class='h-full w-full d-flex align-items-center justify-content-center'>
    {#key state}
      <div class={state === 'mini' ? 'mini-box' : 'h-full w-full'}>
        <PlayerPage bind:this={player} {engineFactory} {files} playableFiles={files} {media} miniplayer={state === 'mini'} updateCurrent={() => {}} />
      </div>
    {/key}
  </div>
</SceneShell>

<style>
  .mini-box {
    width: 36rem;
    height: 20.25rem;
    position: relative;
  }
</style>
