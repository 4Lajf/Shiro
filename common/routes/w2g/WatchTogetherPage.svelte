<script context='module'>
  // Upstream's Watch Together (RockinChaos/Shiru master ce20f44e), kept in upstream's file so its changes merge here; beside Syncplay (owner 2026-11-10:
  // "we can have both actually becuase they serve different purposes"). Changes from upstream: the toast library, the Lobby
  // switch's name (settings.syncplay), and only lobby links (strings) here: a Syncplay invite is the Syncplay page's.
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { writable } from 'simple-store-svelte'
  import { page, registerPlayerKeepAlive } from '@/modules/navigation.js'
  import { COMMON, ELECTRON } from '@/modules/bridge.js'
  import { loadedTorrent } from '@/modules/torrent.js'
  import { settings } from '@/modules/settings.js'
  import { toast } from 'svelte-sonner'
  import { askConfirm } from '@/modules/confirmDialog.js'
  import { registerLeave, claimWatchTogether } from '@/modules/watchTogetherKind.js'
  import { askLobbyJoin } from '@/modules/lobbyAsks.js'
  import { leaveLobbyOnClosing } from '@/modules/lobbyOnClosing.js'
  import { registerActiveLobbyHashGetter } from '@/modules/w2g/ephemeralDownloads.js'
  import Debug from 'debug'
  const debug = Debug('ui:w2g')

  export const w2gEmitter = new EventTarget()

  /** @type {import('simple-store-svelte').Writable<W2GClient | null>} */
  export const state = writable(null)

  registerPlayerKeepAlive(() => !!state.value)
  registerActiveLobbyHashGetter(() => state.value?.magnet?.hash || '')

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
  import WatchTogetherLobby from '@/components/w2g/WatchTogetherLobby.svelte'
  import { W2GClient } from '@/routes/w2g/components/w2g.js'
</script>

<WatchTogetherLobby
  mode='app'
  client={$state}
  onCreateLobby={() => joinLobby()}
  onJoinLobby={(code) => joinLobby(code)}
  onLeaveLobby={leaveLobby}
  onCopyInvite={invite}
  onOpenPlayer={() => page.navigateTo(page.PLAYER)}
/>