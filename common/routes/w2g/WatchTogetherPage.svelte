<script context='module'>
  // Upstream's Watch Together (RockinChaos/Shiru master ce20f44e), kept in upstream's file so its changes merge here; beside Syncplay (owner 2026-11-10:
  // "we can have both actually becuase they serve different purposes"). Changes from upstream: the toast library, the Lobby
  // switch's name (settings.syncplay), and only lobby links (strings) here: a Syncplay invite is the Syncplay page's.
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { writable } from 'simple-store-svelte'
  import { status } from '@/modules/networking.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { page, registerPlayerKeepAlive } from '@/modules/navigation.js'
  import { COMMON, ELECTRON } from '@/modules/bridge.js'
  import { loadedTorrent } from '@/modules/torrent.js'
  import { settings } from '@/modules/settings.js'
  import { toast } from 'svelte-sonner'
  import { askConfirm } from '@/modules/confirmDialog.js'
  import { registerLeave, claimWatchTogether } from '@/modules/watchTogetherKind.js'
  import { askLobbyJoin, typedLobbyCode } from '@/modules/lobbyAsks.js'
  import { leaveLobbyOnClosing } from '@/modules/lobbyOnClosing.js'
  import Debug from 'debug'
  const debug = Debug('ui:w2g')

  export const w2gEmitter = new EventTarget()

  /** @type {import('simple-store-svelte').Writable<W2GClient | null>} */
  export const state = writable(null)

  registerPlayerKeepAlive(() => !!state.value)

  // The app closing leaves the lobby as the button does: a host's members then read that it left (lobbyOnClosing.js).
  leaveLobbyOnClosing(ELECTRON, () => state.value)

  // One kind of Watch Together at a time: joining a Syncplay room leaves this lobby.
  registerLeave('online', () => {
    if (!state.value) return false
    state.value.destroy()
    state.value = null
    return true
  })

  export async function joinLobby (code) {
    debug('Joining lobby with code:', code)
    await claimWatchTogether('online')
    if (state.value) state.value.destroy()
    const w2g = new W2GClient(code)
    state.value = w2g

    // Temporary reject handle, better to have a modal show than a toast.
    // TODO: Make this a soft modal.
    w2g.addEventListener('reject', ({ detail }) => {
      state.value = null
      const msg = detail.isNewer ? 'Lobby is outdated' : 'Your app is outdated'
      debug(`reject: ${msg} peerVersion=${detail.peerVersion} hostVersion=${detail.hostVersion}`)
      toast.error(msg, {
        description: detail.isNewer
          ? `This watch together session requires an older app version. Ask the host to update their app!`
          : `You are running an older app version than the joined watch together session. Please update your app!`,
        duration: 30_000
      })
    })

    // If we are the host and a torrent is already loaded, set it immediately
    if (!code && loadedTorrent.value?.magnetURI) w2g.magnetLink({ magnet: loadedTorrent.value.magnetURI, hash: loadedTorrent.value.infoHash })

    w2g.addEventListener('index', ({ detail }) => w2gEmitter.dispatchEvent(new CustomEvent('setindex', { detail })))
    w2g.addEventListener('player', ({ detail }) => w2gEmitter.dispatchEvent(new CustomEvent('playerupdate', { detail: { time: detail.time, paused: detail.paused } })))

    if (!code) {
      if (w2g.inviteLink) invite()
      else w2g.ready?.then?.(() => { if (state.value === w2g) invite() })
    }
    page.navigateTo(page.PLAYER)
  }

  export function leaveLobby () {
    state.value?.destroy()
    state.value = null
  }

  // Only allow host to change magnet.
  // TODO: Make this an optional setting.
  loadedTorrent.subscribe(torrent => {
    if (torrent?.magnetURI && state.value?.isHost && state.value.magnet?.hash !== torrent.infoHash) state.value.magnetLink({ magnet: torrent.magnetURI, hash: torrent.infoHash })
  })

  w2gEmitter.addEventListener('player', ({ detail }) => state.value?.playerStateChanged(detail))
  w2gEmitter.addEventListener('index', ({ detail }) => state.value?.mediaIndexChanged(detail))

  const askLobbyJoinModal = Object.assign(
    (title, opts = {}) => {
      askConfirm({
        title,
        message: 'A link outside Shiru asked to join a Watch Together lobby.',
        confirmLabel: opts.action?.label || 'Join',
        cancelLabel: opts.cancel?.label || "Don't join"
      }).then((confirmed) => {
        if (confirmed) opts.action?.onClick?.()
        else opts.cancel?.onClick?.()
      })
    },
    { error: (title, opts) => toast.error(title, opts) }
  )

  COMMON.onLobbyInvite((link, fromApp) => {
    if (typeof link !== 'string') return
    if (settings.value.syncplay || COMMON.getPlatformInfo().development) {
      // A link opened outside the app asks in a centered confirmation dialog before it joins; one pasted inside joins immediately.
      askLobbyJoin(link, { fromApp: fromApp === true, show: askLobbyJoinModal, join: (code) => { joinLobby(code) } })
    }
  })

  export function invite () {
    if (state.value?.inviteLink) copyToClipboard(state.value.inviteLink, 'invite code')
  }
</script>

<script>
  import Lobby from '@/routes/w2g/components/Lobby.svelte'
  import { Plus, UserPlus, TriangleAlert } from 'lucide-svelte'
  import { W2GClient } from '@/routes/w2g/components/w2g.js'
  import { click } from '@/modules/lib/click.js'

  /** Inside the Watch Together front page (WatchTogether.svelte): renders the simple Join / Create stage directly without full-screen wrapper. */
  export let embedded = false

  let joinText

  function checkInvite (invite) {
    if (!invite) return
    // The whole code (lobbyAsks.js): the first 16 characters are only the start of one since hosts have keys.
    const match = typedLobbyCode(invite)
    if (!match) return
    page.navigateTo(page.WATCH_TOGETHER)
    joinLobby(match)
    joinText = ''
  }

  $: checkInvite(joinText)
</script>

{#if !$state && embedded}
  <div class='online-stage'>
    <div class='online-cards'>
      <div class='online-card'>
        <div class='online-icon'><UserPlus size='4.2rem' /></div>
        <h2 class='online-card-title'>Join Lobby</h2>
        <input
          type='text'
          class='form-control bg-dark-very-light h-40 text-center online-input'
          autocomplete='off'
          bind:value={joinText}
          data-option='search'
          placeholder='Lobby Code or Link'
        />
      </div>
      <div class='online-card'>
        <div class='online-icon'><Plus size='4.2rem' /></div>
        <h2 class='online-card-title'>Create Lobby</h2>
        <p class='online-card-sub'>Start a new room and copy an invite link automatically.</p>
        <button
          class='btn btn-primary h-40 btn-block d-flex align-items-center justify-content-center online-create-btn'
          type='button'
          use:click={() => joinLobby()}
        ><span>Create Lobby</span></button>
      </div>
    </div>
    <div class='online-note text-muted'>
      <TriangleAlert size='1.5rem' class='flex-shrink-0 text-warning' />
      <span>Online lobbies sync via watch.anithing.moe (with peer-to-peer fallback if unreachable) and are still in beta.</span>
    </div>
  </div>
{:else}
  <div class='d-flex h-full align-items-center flex-column px-md-20 overflow-y-auto' class:pt-safe-area={$status === 'online'}>
    {#if !$state}
      <div class='online-note text-muted mb-5 mt-10'>
        <TriangleAlert size='1.6rem' class='flex-shrink-0 text-warning' />
        <span>Online lobbies sync via watch.anithing.moe (with peer-to-peer fallback if unreachable) and are still in beta — only playback state and chat pass through the server.</span>
      </div>
      <div class='d-flex flex-row flex-wrap justify-content-center align-items-center h-auto mb-20 pb-20 root position-relative w-full' class:h-full={!SUPPORTS.isAndroid}>
        <div class='card d-flex flex-column align-items-center w-300 h-300 justify-content-end'>
          <UserPlus size='6rem' class='d-flex align-items-center h-full' />
          <h2 class='font-weight-bold font-scale-34'>Join Lobby</h2>
          <input
              type='text'
              class='form-control h-80 text-center'
              autocomplete='off'
              bind:value={joinText}
              data-option='search'
              placeholder='Lobby Code or Link' />
        </div>
        <div class='card d-flex flex-column align-items-center w-300 h-300 justify-content-end'>
          <Plus size='6rem' class='d-flex align-items-center h-full' />
          <button class='btn btn-primary btn-lg mt-10 btn-block d-flex align-items-center justify-content-center' type='button' use:click={() => joinLobby()}><span>Create Lobby</span></button>
        </div>
      </div>
    {:else}
      <Lobby {state} {invite} />
    {/if}
  </div>
{/if}

<style>
  .online-stage {
    display: flex;
    flex-direction: column;
    gap: 1.4rem;
  }
  .online-cards {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1.4rem;
  }
  @media (max-width: 680px) {
    .online-cards {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .online-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 0.9rem;
    padding: 2.6rem 2.2rem 2.2rem;
    border-radius: 0.8rem;
    background: var(--dark-color-light, #1e2024);
    border: 0.1rem solid hsla(0, 0%, 100%, 0.08);
  }
  .online-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 6.4rem;
    height: 6.4rem;
    border-radius: 1.2rem;
    background: hsla(0, 0%, 100%, 0.05);
    color: rgba(255, 255, 255, 0.9);
    margin-bottom: 0.3rem;
  }
  .online-card-title {
    margin: 0;
    font-size: 2rem;
    font-weight: 700;
    color: #fff;
  }
  .online-card-sub {
    margin: 0 0 0.6rem;
    max-width: 30rem;
    font-size: 1.3rem;
    line-height: 1.4;
    color: rgba(255, 255, 255, 0.58);
  }
  .online-input,
  .online-create-btn {
    max-width: 30rem;
    width: 100%;
    margin-top: auto;
    font-size: 1.4rem;
    scale: 1 !important;
  }
  .online-create-btn {
    font-weight: 600;
  }
  .online-note {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.7rem;
    font-size: 1.25rem;
    line-height: 1.4;
    text-align: center;
  }
</style>