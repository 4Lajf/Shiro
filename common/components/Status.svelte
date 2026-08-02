<script>
  import { Earth, WifiOff, CloudAlert, LogIn } from 'lucide-svelte'
  import { status } from '@/modules/networking.js'
  import { fallbackSource } from '@/modules/providers/fallback/fallback.js'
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
  // During an AniList outage, say where the metadata on screen is actually coming from.
  $: outageLabel = $status === 'offline'
    ? 'Offline'
    : offerAniLogin
      ? ($fallbackSource
        ? `AniList limited — via ${$fallbackSource} (incomplete). Log in for full data`
        : 'AniList limited — log in for full metadata')
      : $fallbackSource ? `AniList Outage — via ${$fallbackSource}` : 'AniList Outage'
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
  <div class='z-79 position-absolute d-flex align-items-center justify-content-center overflow-hidden status-bar h-0' style='width: calc(100% - var(--safe-area-navigation-right) - var(--safe-area-left))' class:status-bar-transition={transition} class:offline={!SUPPORTS.isAndroid && $status.match(/offline/i)} class:offline-safe={SUPPORTS.isAndroid && $status.match(/offline/i)} class:padding-safe={SUPPORTS.isAndroid} class:bg-very-dark={$status.match(/offline/i)} class:bg-success={!$status.match(/offline/i)}>
    {#if $status === 'online'}
      <Earth size='1.8rem' strokeWidth='2.5' />
      <span class='ml-10 font-weight-semi-bold font-size-16'>Connection Restored</span>
    {:else if $status.match(/offline/i)}
      <svelte:component this={$status === 'offline' ? WifiOff : CloudAlert} size='1.8rem' strokeWidth='2.5' />
      <span class='ml-10 font-weight-semi-bold font-size-16'>{outageLabel}</span>
      {#if offerAniLogin}
        <button type='button' class='btn btn-sm btn-primary ml-15 d-inline-flex align-items-center py-5 px-10 font-weight-semi-bold' use:click={openProfiles}>
          <LogIn size='1.4rem' strokeWidth='2.5' class='mr-5' />
          Log in
        </button>
      {/if}
    {/if}
  </div>
</div>

<style>
  .status-bar.offline {
    height: var(--statusbar-height);
  }
  .status-bar.offline-safe {
    height: calc(var(--statusbar-height) + var(--safe-area-top));
  }
  .status-bar.offline-safe.padding-safe {
    padding-top: var(--safe-area-top);
  }
  .status-bar-transition {
    transition: height 0.3s ease, padding-top 0.3s ease;
    transition-delay: 2s;
  }
  .status-bar:not(.status-bar-transition) {
    transition: none !important;
  }
</style>
