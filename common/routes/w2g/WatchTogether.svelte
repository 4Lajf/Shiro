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
  export const lobbyKind = writable(SUPPORTS.isAndroid || SUPPORTS.isWebOS || SUPPORTS.isPhone || remembered !== 'syncplay' ? 'online' : 'syncplay')
  lobbyKind.subscribe((kind) => { try { localStorage.setItem(KEY, kind) } catch {} })

  // An invite opens its own kind: a Syncplay link carries { syncplay }, a lobby code or link is a string.
  COMMON.onLobbyInvite((payload) => { lobbyKind.value = !SUPPORTS.isAndroid && !SUPPORTS.isWebOS && !SUPPORTS.isPhone && payload && typeof payload === 'object' && payload.syncplay ? 'syncplay' : 'online' })
</script>

<script>
  import WatchTogetherLobby from '@/components/w2g/WatchTogetherLobby.svelte'
  import { state as lobbyState, joinLobby, leaveLobby, invite } from '@/routes/w2g/WatchTogetherPage.svelte'
  import SyncplayPage from '@/routes/w2g/SyncplayPage.svelte'
  import { syncplayState } from '@/modules/syncplay/session.js'
  import { page } from '@/modules/navigation.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { onDestroy, tick } from 'svelte'
  import { status } from '@/modules/networking.js'
  import { ArrowRightLeft, Shield, Link2, DoorOpen } from 'lucide-svelte'

  $: activeSyncplay = !!$syncplayState?.connected || !!$syncplayState?.reconnecting
  $: managedSyncplayRoom = String($syncplayState?.room || '').startsWith('+')

  let syncplayRef = null
  let showRoomSwitch = false
  let showControllerAuth = false
  let roomSwitchBtnEl = null
  let controllerBtnEl = null

  $: if ($lobbyKind !== 'syncplay' || !activeSyncplay) {
    showRoomSwitch = false
    showControllerAuth = false
  }
  $: if (!managedSyncplayRoom) showControllerAuth = false

  function openProfile (user) {
    if (!user?.name) return
    COMMON.openURI((user?.avatar?.medium ? 'https://anilist.co/user/' : 'https://myanimelist.net/profile/') + encodeURIComponent(user.saidName ?? user.name))
  }

  // Opening or leaving a session swaps the controls and removes the pressed button: move keyboard and TV-remote focus to the
  // next primary control instead of dropping it to <body> (TV-remote audit 2026-11-10).
  let pageRoot
  let hadLobby = !!lobbyState.value
  let hadSyncplay = !!(syncplayState.value?.connected || syncplayState.value?.reconnecting)

  async function recoverFocus (primarySelector, fallbackSelector = '') {
    await tick()
    if (!document.activeElement || document.activeElement === document.body) {
      const target = pageRoot?.querySelector(primarySelector)
        || (fallbackSelector ? pageRoot?.querySelector(fallbackSelector) : null)
      target?.focus()
    }
  }

  onDestroy(lobbyState.subscribe((value) => {
    const isOpen = !!value
    const opened = isOpen && !hadLobby
    const closed = !isOpen && hadLobby
    hadLobby = isOpen
    if (opened) recoverFocus('.wt-primary-btn:not([disabled])', 'button:not([disabled])')
    else if (closed) recoverFocus('[data-initial-focus]', 'button:not([disabled])')
  }))

  onDestroy(syncplayState.subscribe((value) => {
    const isLive = !!(value?.connected || value?.reconnecting)
    const closed = !isLive && hadSyncplay
    hadSyncplay = isLive
    if (closed) recoverFocus('[data-initial-focus]', 'button:not([disabled])')
  }))
</script>

<!-- The title-bar space of every page toolbar (.pt-28px, common/base.css), so the title never sits under the window buttons. -->
<div class='bg-dark d-flex flex-column h-full w-full overflow-hidden status-transition' class:pt-28px={!SUPPORTS.isAndroid && !SUPPORTS.isWebOS && !$phoneLayout && !$status.match(/offline/i)} class:pt-15={!SUPPORTS.isAndroid && !SUPPORTS.isWebOS && !$phoneLayout && $status.match(/offline/i)} bind:this={pageRoot}>
  <WatchTogetherLobby
    client={$lobbyState}
    showSyncplayTab={!SUPPORTS.isAndroid && !SUPPORTS.isWebOS && !SUPPORTS.isPhone}
    bind:activeKind={$lobbyKind}
    syncplayActive={activeSyncplay}
    onCreateLobby={() => joinLobby()}
    onJoinLobby={(code) => joinLobby(code)}
    onLeaveLobby={leaveLobby}
    onCopyInvite={invite}
    onOpenPlayer={() => page.navigateTo(page.PLAYER)}
    onOpenProfile={openProfile}
  >
    <svelte:fragment slot='syncplay-actions'>
      <button
        type='button'
        bind:this={roomSwitchBtnEl}
        class='ui-btn ui-btn-quiet ui-btn-sm wt-tool-btn'
        class:is-active={showRoomSwitch}
        aria-expanded={showRoomSwitch}
        disabled={!$syncplayState?.connected}
        on:click={() => syncplayRef?.toggleRoomSwitch?.()}
      >
        <ArrowRightLeft size='1.15em' /><span>Switch room</span>
      </button>
      {#if managedSyncplayRoom}
        <button
          type='button'
          bind:this={controllerBtnEl}
          class='ui-btn ui-btn-quiet ui-btn-sm wt-tool-btn'
          class:is-active={showControllerAuth}
          aria-expanded={showControllerAuth}
          disabled={!$syncplayState?.connected}
          on:click={() => syncplayRef?.toggleControllerAuth?.()}
        >
          <Shield size='1.15em' /><span>Operator</span>
        </button>
      {/if}
      <button
        type='button'
        class='ui-btn ui-btn-quiet ui-btn-sm wt-tool-btn'
        disabled={!$syncplayState?.connected}
        on:click={() => syncplayRef?.copyInvite?.()}
      >
        <Link2 size='1.15em' /><span>Copy invite</span>
      </button>
      <button
        type='button'
        class='ui-btn ui-btn-danger-quiet ui-btn-sm wt-tool-btn wt-leave-btn'
        on:click={() => syncplayRef?.disconnect?.()}
      >
        <DoorOpen size='1.15em' /><span>Leave</span>
      </button>
    </svelte:fragment>
    <SyncplayPage
      slot='syncplay'
      bind:this={syncplayRef}
      bare={true}
      embedded={!activeSyncplay}
      bind:showRoomSwitch
      bind:showControllerAuth
      {roomSwitchBtnEl}
      {controllerBtnEl}
    />
  </WatchTogetherLobby>
</div>
