<script context='module'>
  import { writable } from 'simple-store-svelte'
  import { COMMON } from '@/modules/bridge.js'
  import { SUPPORTS } from '@/modules/support.js'

  // Both kinds of Watch Together (owner 2026-11-10: "we can have both actually becuase they serve different purposes"): the online
  // lobby (universal, streamed & downloaded episodes) and Syncplay (a Syncplay.pl server, pre-downloaded files).
  const KEY = 'watchTogetherKind'
  const remembered = (() => { try { return localStorage.getItem(KEY) } catch { return null } })()
  /** @type {import('simple-store-svelte').Writable<'online' | 'syncplay'>} */
  // Syncplay runs on the desktop app only; default to the universal online lobby unless Syncplay was picked before.
  export const lobbyKind = writable(SUPPORTS.isAndroid || SUPPORTS.isPhone || remembered !== 'syncplay' ? 'online' : 'syncplay')
  lobbyKind.subscribe((kind) => { try { localStorage.setItem(KEY, kind) } catch {} })

  // An invite opens its own kind: a Syncplay link carries { syncplay }, a lobby code or link is a string.
  COMMON.onLobbyInvite((payload) => { lobbyKind.value = !SUPPORTS.isAndroid && !SUPPORTS.isPhone && payload && typeof payload === 'object' && payload.syncplay ? 'syncplay' : 'online' })
</script>

<script>
  import WatchTogetherLobby from '@/components/w2g/WatchTogetherLobby.svelte'
  import { state as lobbyState, joinLobby, leaveLobby, invite } from '@/routes/w2g/WatchTogetherPage.svelte'
  import SyncplayPage from '@/routes/w2g/SyncplayPage.svelte'
  import { syncplayState } from '@/modules/syncplay/session.js'
  import { page } from '@/modules/navigation.js'
  import { onDestroy, tick } from 'svelte'
  import { status } from '@/modules/networking.js'

  $: activeOnline = !!$lobbyState
  $: activeSyncplay = !!$syncplayState?.connected || !!$syncplayState?.reconnecting
  $: viewingActiveSession = ($lobbyKind === 'online' && activeOnline) || ($lobbyKind === 'syncplay' && activeSyncplay)

  function openProfile (user) {
    if (!user?.name) return
    COMMON.openURI((user?.avatar?.medium ? 'https://anilist.co/user/' : 'https://myanimelist.net/profile/') + encodeURIComponent(user.saidName ?? user.name))
  }

  // Create Lobby and Join swap the landing cards for the lobby and take the pressed button with them: keyboard and remote focus goes
  // to the lobby's first button instead of being lost (TV-remote audit 2026-11-10).
  let pageRoot
  let hadLobby = !!lobbyState.value
  onDestroy(lobbyState.subscribe(async (value) => {
    const opened = !!value && !hadLobby
    hadLobby = !!value
    if (!opened) return
    await tick()
    if (!document.activeElement || document.activeElement === document.body) pageRoot?.querySelector('button:not([disabled])')?.focus()
  }))
</script>

<!-- The title-bar space of every page toolbar (.pt-28px, shiru.css), so the title never sits under the window buttons. -->
<div class='bg-dark d-flex flex-column h-full w-full overflow-hidden status-transition' class:pt-28px={!SUPPORTS.isAndroid && !SUPPORTS.isPhone && !$status.match(/offline/i)} class:pt-15={!SUPPORTS.isAndroid && !SUPPORTS.isPhone && $status.match(/offline/i)} bind:this={pageRoot}>
  <WatchTogetherLobby
    mode='app'
    client={$lobbyState}
    showSyncplayTab={!SUPPORTS.isAndroid && !SUPPORTS.isPhone}
    bind:activeKind={$lobbyKind}
    syncplayActive={activeSyncplay}
    onCreateLobby={() => joinLobby()}
    onJoinLobby={(code) => joinLobby(code)}
    onLeaveLobby={leaveLobby}
    onCopyInvite={invite}
    onOpenPlayer={() => page.navigateTo(page.PLAYER)}
    onOpenProfile={openProfile}
  >
    <SyncplayPage slot='syncplay' bare={true} embedded={!viewingActiveSession} />
  </WatchTogetherLobby>
</div>
