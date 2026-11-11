<script context='module'>
  import { writable } from 'simple-store-svelte'
  import { COMMON } from '@/modules/bridge.js'
  import { SUPPORTS } from '@/modules/support.js'

  // Both kinds of Watch Together (owner 2026-11-10: "we can have both actually becuase they serve different purposes"): the online
  // lobby (upstream's, a code shared between Shiru users, the host's torrent) and Syncplay (a Syncplay server, each with own files).
  const KEY = 'watchTogetherKind'
  const remembered = (() => { try { return localStorage.getItem(KEY) } catch { return null } })()
  /** @type {import('simple-store-svelte').Writable<'online' | 'syncplay'>} */
  // Syncplay runs on the desktop app only; on Android and TV the page is the online lobby, which works there.
  export const lobbyKind = writable(SUPPORTS.isAndroid || remembered === 'online' ? 'online' : 'syncplay')
  lobbyKind.subscribe((kind) => { try { localStorage.setItem(KEY, kind) } catch {} })

  // An invite opens its own kind: a Syncplay link carries { syncplay }, a lobby code or link is a string.
  COMMON.onLobbyInvite((payload) => { lobbyKind.value = !SUPPORTS.isAndroid && payload && typeof payload === 'object' && payload.syncplay ? 'syncplay' : 'online' })
</script>

<script>
  import WatchTogetherPage, { state as lobbyState } from '@/routes/w2g/WatchTogetherPage.svelte'
  import SyncplayPage from '@/routes/w2g/SyncplayPage.svelte'
  import { onDestroy, tick } from 'svelte'
  import { status } from '@/modules/networking.js'
  import { click } from '@/modules/lib/click.js'


  const KINDS = [['online', 'Online lobby'], ...(SUPPORTS.isAndroid ? [] : [['syncplay', 'Syncplay']])]

  // Create Lobby and Join swap upstream's page for the lobby and take the pressed button with them: keyboard and remote focus goes
  // to the lobby's first button instead of being lost (TV-remote audit 2026-11-10). Kept here, beside upstream's page, not in it.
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

<div class='bg-dark d-flex flex-column h-full w-full overflow-hidden'>
  <div class='w-full status-transition px-20 flex-shrink-0 d-flex align-items-center kind-row' class:pt-28px={!$status.match(/offline/i)} class:pt-15={$status.match(/offline/i)}>
    <h2 class='m-0 font-weight-semi-bold font-size-24 flex-shrink-0'>Watch Together</h2>
    <div class='d-flex kinds' role='tablist'>
      {#each KINDS as [kind, label]}
        <button type='button' role='tab' aria-selected={$lobbyKind === kind} class='btn btn-sm shadow-none border-0 kind' class:bg-dark-light={$lobbyKind === kind} class:text-muted={$lobbyKind !== kind} use:click={() => { lobbyKind.value = kind }}>{label}</button>
      {/each}
    </div>
  </div>
  <div class='flex-1 mh-0' bind:this={pageRoot}>
    {#if $lobbyKind === 'online'}
      <WatchTogetherPage />
    {:else}
      <SyncplayPage bare={true} />
    {/if}
  </div>
</div>

<style>
  .kind-row {
    gap: 1.6rem;
  }
  .kinds {
    gap: 0.4rem;
  }
  .kind {
    font-size: 1.4rem;
  }
  .mh-0 {
    min-height: 0;
  }
</style>
