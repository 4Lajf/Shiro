<script>
  import { Earth, WifiOff, CloudAlert, LogIn } from 'lucide-svelte'
  import { status } from '@/modules/networking.js'
  import { alToken, profiles } from '@/modules/settings.js'
  import { modal } from '@/modules/navigation.js'
  import { click } from '@/modules/lib/click.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { onDestroy } from 'svelte'

  let transition = true
  // `alToken` is a module binding — depend on `$profiles` so login/logout re-evaluates it.
  $: void $profiles
  $: hasAniSession = !!(alToken?.token && !alToken?.reauth)
  $: offerAniLogin = $status === 'offline_anilist' && !hasAniSession
  $: outageLabel = $status === 'offline' ? 'Offline' : offerAniLogin ? 'AniList limited' : 'AniList is not answering'
  $: {
    const root = document.documentElement
    if ($status.match(/offline/i)) root.style.setProperty('--wrapper-offset', 'calc(var(--statusbar-height) + var(--safe-area-top))')
    else root.style.removeProperty('--wrapper-offset')
  }

  function onOrientation() {
    if ($status.match(/offline/i)) {
      transition = false
      requestAnimationFrame(() => transition = true)
    }
  }

  function openProfiles () {
    modal.open(modal.PROFILE)
  }

  if (SUPPORTS.isAndroid) {
    screen.orientation.addEventListener('change', onOrientation)
    onDestroy(() => screen.orientation.removeEventListener('change', onOrientation))
  }
</script>

<div class='overflow-hidden status-bar h-0' class:status-bar-transition={transition} class:offline={!SUPPORTS.isAndroid && $status.match(/offline/i)} class:offline-safe={SUPPORTS.isAndroid && $status.match(/offline/i)}>
  <div class='z-79 position-absolute d-flex align-items-center justify-content-center overflow-hidden status-bar h-0' style='width: calc(100% - var(--safe-area-navigation-right) - var(--safe-area-left))' class:status-bar-transition={transition} class:offline={!SUPPORTS.isAndroid && $status.match(/offline/i)} class:offline-safe={SUPPORTS.isAndroid && $status.match(/offline/i)} class:padding-safe={SUPPORTS.isAndroid} class:above-strip={offerAniLogin} class:bg-very-dark={$status.match(/offline/i)} class:bg-success={!$status.match(/offline/i)}>
    {#if $status === 'online'}
      <Earth size='1.8rem' strokeWidth='2.5' />
      <span class='ml-10 font-weight-semi-bold font-size-16'>Connection Restored</span>
    {:else if $status.match(/offline/i)}
      <svelte:component this={$status === 'offline' ? WifiOff : CloudAlert} size='1.8rem' strokeWidth='2.5' />
      <span class='ml-10 font-weight-semi-bold font-size-16'>{outageLabel}</span>
      {#if offerAniLogin}
        <!-- Above the window's drag strip, which lies over this bar (Menubar.svelte): the bar lets presses through to the strip
             everywhere but on this button, so the window still drags by its strip and the button can be pressed. -->
        <button type='button' class='btn btn-sm btn-secondary text-dark font-weight-bold border-0 ml-15 d-inline-flex align-items-center py-5 px-10 sign-in-offer' use:click={openProfiles}>
          <LogIn size='1.4rem' strokeWidth='2.5' class='mr-5' />
          Sign in
        </button>
      {/if}
    {/if}
  </div>
</div>

<style>
  .status-bar.offline {
    height: var(--statusbar-height);
  }
  /* The bar with the offer to sign in sits above the window's drag strip (z 101) and takes no presses itself; only its
     button does, and that spot is taken out of the drag strip. */
  .status-bar.above-strip {
    z-index: 102 !important;
    pointer-events: none;
  }
  .status-bar.above-strip .sign-in-offer {
    pointer-events: auto;
    -webkit-app-region: no-drag;
  }
  .status-bar.offline-safe {
    height: calc(var(--statusbar-height) + var(--safe-area-top));
  }
  .status-bar.offline-safe.padding-safe {
    padding-top: var(--safe-area-top);
  }
  .status-bar-transition {
    transition: height 0.28s cubic-bezier(0.22, 1, 0.36, 1), padding-top 0.28s cubic-bezier(0.22, 1, 0.36, 1), background-color 0.25s ease;
    transition-delay: 2s, 2s, 0s;
  }
  /* Going offline shows immediately instead of stalling 2 seconds; only collapsing "Connection Restored" waits 2 seconds. */
  .status-bar-transition.offline,
  .status-bar-transition.offline-safe {
    transition-delay: 0s, 0s, 0s;
  }
  .status-bar:not(.status-bar-transition) {
    transition: none !important;
  }
</style>