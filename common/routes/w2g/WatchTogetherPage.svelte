<script context='module'>
  // Upstream's Watch Together (RockinChaos/Shiru master ce20f44e), kept in upstream's file so its changes merge here; beside Syncplay (owner 2026-11-10:
  // "we can have both actually becuase they serve different purposes"). Changes from upstream: the toast library, the Lobby
  // switch's name (settings.syncplay), and only lobby links (strings) here: a Syncplay invite is the Syncplay page's.
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { writable } from 'simple-store-svelte'
  import { page, registerPlayerKeepAlive } from '@/modules/navigation.js'
  import { COMMON, ELECTRON, TORRENT } from '@/modules/bridge.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { loadedTorrent, ensureTorrentEngineStarted } from '@/modules/torrent.js'
  import { files as playerFiles } from '@/components/MediaHandler.svelte'
  import { settings } from '@/modules/settings.js'
  import { toast } from 'svelte-sonner'
  import { askConfirm } from '@/modules/confirmDialog.js'
  import { registerLeave, claimWatchTogether } from '@/modules/watchTogetherKind.js'
  import { askLobbyJoin } from '@/modules/lobbyAsks.js'
  import { leaveLobbyOnClosing } from '@/modules/lobbyOnClosing.js'
  import { registerActiveLobbyHashGetter, registerLobbyFileHashGetter } from '@/modules/w2g/ephemeralDownloads.js'
  import {
    createDirectShareController,
    DIRECT_SHARE_NOTICE_TITLE,
    DIRECT_SHARE_NOTICE_BODY
  } from '@/modules/w2g/directShare.js'
  import { pickLocalVideoInShiro, openDroppedVideoInShiro, playEpisodeInShiro } from '@/modules/syncplay/session.js'
  import { isSameEpisodeFile } from '@/modules/syncplay/episodeMatch.js'
  import Debug from 'debug'
  const debug = Debug('ui:w2g')

  export const w2gEmitter = new EventTarget()

  /** @type {import('simple-store-svelte').Writable<W2GClient | null>} */
  export const state = writable(null)

  const directShare = createDirectShareController({
    useBase64Chunks: SUPPORTS.isAndroid,
    shouldAutoConnect: (fileInfo) => {
      const client = state.value
      if (!client || client.isHost) return false
      if (SUPPORTS.isWebOS) return false
      if (client.useOwnCopy?.value === true) return false
      // If the guest already has a local/Library/remote copy of the same episode open (even a different release),
      // keep their local copy and leave the host's stream available as a one-click option.
      const list = Array.isArray(playerFiles.value) ? playerFiles.value : []
      const ownOpen = list.find((f) => f && !f.directShare && f.name && !client.isLobbyRelease(f.infoHash))
      if (ownOpen && fileInfo?.name && isSameEpisodeFile(ownOpen.name, fileInfo.name)) {
        client.setUseOwnCopy(true)
        return false
      }
      return true
    },
    onOpenVirtualStream: (meta) => {
      // On Android TV, nodejs-mobile stays dormant until needed; wake it before opening the VirtualDirectFile HTTP stream.
      Promise.resolve(ensureTorrentEngineStarted?.()).catch(() => {}).then(() => {
        return TORRENT.whenPortReady?.(15_000).catch(() => {})
      }).finally(() => {
        TORRENT.openDirectStream(meta)
      })
    },
    onCloseVirtualStream: (shareId) => {
      if (TORRENT.isPortReady?.() !== false) TORRENT.closeDirectStream(shareId)
    },
    onSendChunk: (msg, transfer) => TORRENT.sendDirectChunk(msg, transfer),
    onSendEnd: (msg) => TORRENT.sendDirectEnd(msg),
    onSendError: (msg) => TORRENT.sendDirectError(msg),
    onNotify: (kind, title, description) => {
      if (kind === 'error') toast.error(title, description ? { description, duration: 12_000 } : undefined)
      else if (kind === 'warn') toast.warning(title, description ? { description, duration: 12_000 } : undefined)
      else toast.message(title, description ? { description, duration: 8_000 } : undefined)
    },
    debug
  })

  TORRENT.onDirectRead((req) => directShare.onWorkerRead(req))
  TORRENT.onDirectCancel((req) => directShare.onWorkerCancel(req))

  /** Live direct-file sharing status store for Watch Together UI (`role`, `file`, `state`, `path`, `connectedPeers`, `error`). */
  export const directShareStatus = directShare.status

  function waitForLocalFileReady (expectedPath = '', timeoutMs = 8_000) {
    const matches = (list) => (Array.isArray(list) ? list : []).find((f) => f?.localFile && !f?.remoteFile && f?.url && (!expectedPath || f.path === expectedPath))
    const immediate = matches(playerFiles.value)
    if (immediate) return Promise.resolve(immediate)
    return new Promise((resolve) => {
      let settled = false
      let unsub = null
      const done = (found) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        try { unsub?.() } catch {}
        resolve(found || null)
      }
      const timer = setTimeout(() => done(null), timeoutMs)
      unsub = playerFiles.subscribe((list) => {
        const hit = matches(list)
        if (hit) done(hit)
      })
    })
  }

  let activeHostedLocalPath = ''
  // Defer subscription by one microtask so circular imports with MediaHandler.svelte never hit a TDZ in production bundles.
  queueMicrotask(() => {
    playerFiles.subscribe((list) => {
      const files = Array.isArray(list) ? list : []
      const st = directShare.status.value
      if (st.role === 'host' && activeHostedLocalPath) {
        const stillOpen = files.some((f) => f?.localFile && !f?.remoteFile && f.path === activeHostedLocalPath)
        if (!stillOpen) {
          activeHostedLocalPath = ''
          directShare.stopHostShare()
        }
      }
      // If a guest in an active lobby opens their own local/Library or Remote Host file, switch them into
      // file-agnostic own-copy mode and release any background WebRTC direct stream cleanly.
      const client = state.value
      if (client && !client.isHost && files.length > 0) {
        const hasIndependentFile = files.some((f) => (f?.localFile || f?.remoteFile) && !f?.directShare)
        if (hasIndependentFile) {
          if (!client.useOwnCopy.value) client.setUseOwnCopy(true)
          if (st.role === 'guest' && (st.state === 'connecting' || st.state === 'connected')) {
            directShare.useOwnCopy()
          }
        }
      }
    })
  })

  function markGuestOwnCopy () {
    const client = state.value
    if (!client || client.isHost) return
    client.setUseOwnCopy(true)
    const st = directShare.status.value
    if (st.role === 'guest' && (st.state === 'connecting' || st.state === 'connected')) {
      directShare.useOwnCopy()
    }
  }

  /**
   * Open an arbitrary local video file in the lobby WITHOUT streaming bytes over WebRTC (file-agnostic timestamp sync).
   * Works for both host and guests on desktop.
   */
  export async function openLocalVideoInLobby ({ navigate = true } = {}) {
    if (SUPPORTS.isAndroid || SUPPORTS.isWebOS) return { ok: false, error: 'Opening local files is only available on desktop.' }
    const opened = await pickLocalVideoInShiro({ navigate })
    if (!opened?.ok) return opened
    if (state.value?.isHost) {
      if (directShare.status.value.role === 'host') {
        activeHostedLocalPath = ''
        directShare.stopHostShare()
      }
    } else {
      markGuestOwnCopy()
    }
    return opened
  }

  /**
   * Open a dropped video file as a guest's own independent copy in the lobby (desktop).
   * @param {File} file
   */
  export async function openDroppedVideoInLobby (file, { navigate = false } = {}) {
    if (SUPPORTS.isAndroid || SUPPORTS.isWebOS) return { ok: false, error: 'Dropping local files is only available on desktop.' }
    const opened = await openDroppedVideoInShiro(file, { navigate })
    if (!opened?.ok) {
      if (opened?.error) toast.error(opened.error)
      return opened
    }
    markGuestOwnCopy()
    return opened
  }

  /**
   * Open a local Library or completed torrent candidate as this viewer's own copy in the lobby
   * (works across Desktop, Android Phone, and Android TV).
   */
  export async function openLocalEpisodeInLobby (candidate, { navigate = false } = {}) {
    if (!candidate) return { ok: false, error: 'No episode selected.' }
    const opened = await playEpisodeInShiro(candidate, { navigate })
    if (!opened?.ok) {
      if (opened?.error) toast.error(opened.error)
      return opened
    }
    if (state.value?.isHost) {
      if (directShare.status.value.role === 'host') {
        activeHostedLocalPath = ''
        directShare.stopHostShare()
      }
    } else {
      markGuestOwnCopy()
    }
    return opened
  }

  /**
   * Host starts direct WebRTC streaming for the local video file they ALREADY have open in Shiro.
   */
  export async function shareCurrentLocalVideoInLobby () {
    if (SUPPORTS.isAndroid || SUPPORTS.isWebOS) return { ok: false, error: 'Sharing local files is only available on desktop.' }
    if (!state.value?.isHost) return { ok: false, error: 'Only the lobby host can share a video file.' }
    const list = Array.isArray(playerFiles.value) ? playerFiles.value : []
    const localFile = list.find((f) => f?.localFile && !f?.remoteFile && f?.url && f?.path)
    if (!localFile) return shareLocalVideoInLobby()
    const confirmed = await askConfirm({
      title: DIRECT_SHARE_NOTICE_TITLE,
      message: DIRECT_SHARE_NOTICE_BODY,
      confirmLabel: 'Share with lobby',
      cancelLabel: 'Cancel'
    })
    if (!confirmed) return { ok: false, cancelled: true }
    if (!state.value?.isHost) return { ok: false, error: 'Lobby host changed before sharing started.' }
    activeHostedLocalPath = localFile.path || ''
    const announced = directShare.startHostShare({
      name: localFile.name,
      size: localFile.size,
      type: localFile.type,
      url: localFile.url
    })
    if (!announced) {
      activeHostedLocalPath = ''
      toast.error('Could not start direct file sharing.')
      return { ok: false, error: 'Could not start direct file sharing.' }
    }
    return { ok: true, file: announced }
  }

  /**
   * Guest switches from their own copy back to the host's current direct stream or torrent pick.
   */
  export function switchToHostCopyInLobby () {
    const client = state.value
    if (!client || client.isHost) return false
    if (client.directFile?.value) {
      if (SUPPORTS.isWebOS) {
        toast.message('Direct file streaming is not available on this TV.', {
          description: 'Open the episode from your Library or paired PC to stay in sync.'
        })
        return false
      }
      client.setUseOwnCopy(false)
      return directShare.connectGuest()
    }
    client.setUseOwnCopy(false)
    if (client.hostPick?.value?.magnet) {
      return client.acceptHostPick()
    }
    return false
  }

  export async function shareLocalVideoInLobby () {
    if (SUPPORTS.isAndroid || SUPPORTS.isWebOS) return { ok: false, error: 'Sharing local files is only available on desktop.' }
    if (!state.value?.isHost) return { ok: false, error: 'Only the lobby host can share a video file.' }
    const confirmed = await askConfirm({
      title: DIRECT_SHARE_NOTICE_TITLE,
      message: DIRECT_SHARE_NOTICE_BODY,
      confirmLabel: 'Choose video file',
      cancelLabel: 'Cancel'
    })
    if (!confirmed) return { ok: false, cancelled: true }
    const opened = await pickLocalVideoInShiro({ navigate: true })
    if (!opened?.ok) return opened
    const localFile = await waitForLocalFileReady(opened.path)
    if (!localFile) {
      toast.error('Could not prepare video file for direct sharing.')
      return { ok: false, error: 'Local file stream was not ready in time.' }
    }
    if (!state.value?.isHost) return { ok: false, error: 'Lobby host changed before sharing started.' }
    activeHostedLocalPath = localFile.path || opened.path || ''
    const announced = directShare.startHostShare({
      name: localFile.name || opened.name,
      size: localFile.size || opened.size,
      type: localFile.type,
      url: localFile.url
    })
    if (!announced) {
      activeHostedLocalPath = ''
      toast.error('Could not start direct file sharing.')
      return { ok: false, error: 'Could not start direct file sharing.' }
    }
    return { ok: true, file: announced }
  }

  /** @param {File} file */
  export async function shareDroppedVideoInLobby (file) {
    if (SUPPORTS.isAndroid || SUPPORTS.isWebOS) return { ok: false, error: 'Sharing local files is only available on desktop.' }
    if (!state.value?.isHost) return { ok: false, error: 'Only the lobby host can share a video file.' }
    // Open immediately within Electron preload's 5s trusted-drop window before showing the confirmation dialog.
    const opened = await openDroppedVideoInShiro(file, { navigate: false })
    if (!opened?.ok) {
      if (opened?.error) toast.error(opened.error)
      return opened
    }
    const localFile = await waitForLocalFileReady(opened.path)
    if (!localFile) {
      toast.error('Could not prepare dropped video file for direct sharing.')
      return { ok: false, error: 'Local file stream was not ready in time.' }
    }
    const confirmed = await askConfirm({
      title: DIRECT_SHARE_NOTICE_TITLE,
      message: DIRECT_SHARE_NOTICE_BODY,
      confirmLabel: 'Share with lobby',
      cancelLabel: 'Play locally only'
    })
    if (!confirmed) return { ok: false, cancelled: true }
    if (!state.value?.isHost) return { ok: false, error: 'Lobby host changed before sharing started.' }
    activeHostedLocalPath = localFile.path || opened.path || ''
    const announced = directShare.startHostShare({
      name: localFile.name || opened.name,
      size: localFile.size || opened.size,
      type: localFile.type,
      url: localFile.url
    })
    if (!announced) {
      activeHostedLocalPath = ''
      toast.error('Could not start direct file sharing.')
      return { ok: false, error: 'Could not start direct file sharing.' }
    }
    return { ok: true, file: announced }
  }

  export function stopDirectShareInLobby () {
    activeHostedLocalPath = ''
    directShare.stopHostShare()
  }

  export function retryDirectShareInLobby () {
    if (SUPPORTS.isWebOS) return false
    return directShare.retryGuest()
  }

  registerPlayerKeepAlive(() => !!state.value)
  registerActiveLobbyHashGetter(() => state.value?.magnet?.hash || '')
  registerLobbyFileHashGetter(() => {
    const client = state.value
    return client && !client.isHost && !client.useOwnCopy.value ? client.playing?.file || '' : ''
  })

  // The app closing leaves the lobby as the button does: a host's members then read that it left (lobbyOnClosing.js).
  leaveLobbyOnClosing(ELECTRON, () => state.value)

  // One kind of Watch Together at a time: joining a Syncplay room leaves this lobby.
  registerLeave('online', () => {
    if (!state.value) return false
    activeHostedLocalPath = ''
    directShare.bindClient(null)
    state.value.destroy()
    state.value = null
    return true
  })

  export async function joinLobby (code) {
    debug('Joining lobby with code:', code)
    await claimWatchTogether('online')
    activeHostedLocalPath = ''
    directShare.bindClient(null)
    if (state.value) state.value.destroy()
    const w2g = new W2GClient(code)
    state.value = w2g
    directShare.bindClient(w2g)

    // Temporary reject handle, better to have a modal show than a toast.
    // TODO: Make this a soft modal.
    w2g.addEventListener('reject', ({ detail }) => {
      activeHostedLocalPath = ''
      directShare.bindClient(null)
      state.value = null
      const msg = detail.isNewer ? 'Lobby is outdated' : 'Your app is outdated'
      debug(`reject: ${msg} peerVersion=${detail.peerVersion} hostVersion=${detail.hostVersion}`)
      toast.error(msg, {
        description: detail.isNewer
          ? 'This lobby is on an older version of Shiro. Ask the host to update.'
          : 'This lobby is on a newer version of Shiro. Update Shiro to join.',
        duration: 30_000
      })
    })

    // If we are the host and a torrent is already loaded, set it immediately
    if (!code && loadedTorrent.value?.magnetURI) w2g.magnetLink({ magnet: loadedTorrent.value.magnetURI, hash: loadedTorrent.value.infoHash })

    w2g.addEventListener('index', ({ detail }) => w2gEmitter.dispatchEvent(new CustomEvent('setindex', { detail })))
    w2g.addEventListener('player', ({ detail }) => w2gEmitter.dispatchEvent(new CustomEvent('playerupdate', { detail: { time: detail.time, paused: detail.paused, hostRate: detail.hostRate } })))

    if (!code) {
      if (w2g.inviteLink) invite()
      else w2g.ready?.then?.(() => { if (state.value === w2g) invite() })
    }
    page.navigateTo(page.PLAYER)
  }

  export function leaveLobby () {
    activeHostedLocalPath = ''
    directShare.bindClient(null)
    state.value?.destroy()
    state.value = null
  }

  // Only allow host to change magnet.
  // TODO: Make this an optional setting.
  loadedTorrent.subscribe(torrent => {
    if (torrent?.magnetURI && state.value?.isHost && state.value.magnet?.hash !== torrent.infoHash) state.value.magnetLink({ magnet: torrent.magnetURI, hash: torrent.infoHash })
  })

  w2gEmitter.addEventListener('player', ({ detail }) => state.value?.playerStateChanged(detail))

  const askLobbyJoinModal = Object.assign(
    (title, opts = {}) => {
      askConfirm({
        title,
        message: 'A link outside Shiro asked to join a Watch Together lobby.',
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
  client={$state}
  onCreateLobby={() => joinLobby()}
  onJoinLobby={(code) => joinLobby(code)}
  onLeaveLobby={leaveLobby}
  onCopyInvite={invite}
  onOpenPlayer={() => page.navigateTo(page.PLAYER)}
/>