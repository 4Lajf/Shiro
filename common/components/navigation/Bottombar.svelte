<script>
  import NavItem from '@/components/navigation/components/NavItem.svelte'
  import NavBar from '@/components/navigation/components/NavBar.svelte'
  import QuickSettings from '@/components/navigation/components/QuickSettings.svelte'
  import { drawerOpen, modal } from '@/modules/navigation.js'
  import { SUPPORTS } from '@/modules/support.js'
  import Helper from '@/modules/providers/helper.js'
  import { click } from '@/modules/lib/click.js'
  import { writable } from 'simple-store-svelte'
  import { LogIn, ChevronRight, Tv } from 'lucide-svelte'
  import { onlineTvDevices, tvRemoteOpen } from '@/modules/remoteServer/tvCast.js'

  /** @type {import('simple-store-svelte').Writable<string[]>} */
  const drawerItems = writable([])

  let quickSettingsOpen = false
  let dragStartY = 0
  let dragStartTime = 0
  let dragOffsetY = 0
  let dragging = false
  let didDrag = false

  /** Closes the overflow drawer */
  function closeDrawer() {
    dragging = false
    quickSettingsOpen = false
    drawerOpen.set(false)
    // Clear dragOffsetY on next frame after `.open` is removed so WebView transitions smoothly from dragOffsetY -> 100%.
    if (dragOffsetY > 0) {
      requestAnimationFrame(() => { dragOffsetY = 0 })
    } else {
      dragOffsetY = 0
    }
  }

  function onHandleTouchStart (e) {
    if (!SUPPORTS.isPhone || !e.touches?.length) return
    dragStartY = e.touches[0].clientY
    dragStartTime = Date.now()
    dragOffsetY = 0
    dragging = true
    didDrag = false
  }

  function onHandleTouchMove (e) {
    if (!dragging || !e.touches?.length) return
    const dy = e.touches[0].clientY - dragStartY
    if (Math.abs(dy) > 6) didDrag = true
    dragOffsetY = dy > 0 ? dy : 0
  }

  function onHandleTouchEnd () {
    if (!dragging) return
    const elapsed = Math.max(1, Date.now() - dragStartTime)
    const velocity = dragOffsetY / elapsed
    dragging = false
    if (dragOffsetY > 64 || (dragOffsetY > 24 && velocity > 0.45)) closeDrawer()
    else dragOffsetY = 0
  }

  function onHandleClick () {
    if (didDrag) {
      didDrag = false
      return
    }
    closeDrawer()
  }

  $: backdropOpacity = dragOffsetY > 0 ? Math.max(0.15, 1 - dragOffsetY / 300) : 1

  $: phoneUser = $drawerOpen && SUPPORTS.isPhone ? Helper.getUser() : null
  $: phoneAvatar = $drawerOpen && SUPPORTS.isPhone ? Helper.getUserAvatar() : null
  $: phoneMenuItems = SUPPORTS.isPhone ? $drawerItems.filter(item => item !== modal.PROFILE && item !== 'DONATE') : $drawerItems
  $: hasPhoneDonate = SUPPORTS.isPhone && $drawerItems.includes('DONATE')
</script>

<nav class='navbar navbar-fixed-bottom d-block d-md-none border-bottom-0 border-left-0 border-right-0 bg-dark z-80 bt-10 mb-navigation-safe-area' class:phone-bottombar={SUPPORTS.isPhone}>
  <div class='navbar-menu h-full d-flex flex-row justify-content-center align-items-center m-0 pb-5 animate'>
    <NavBar {closeDrawer} bind:drawerOpen={$drawerOpen} bind:drawerItems={$drawerItems} class='flex-row' />
  </div>
</nav>

<button
  type='button'
  aria-label='Close menu'
  tabindex='-1'
  aria-hidden={!$drawerOpen}
  class='drawer-backdrop not-reactive position-fixed inset-0 z-79 border-0 p-0 d-md-none'
  class:open={$drawerOpen}
  class:dragging={dragging}
  style:opacity={$drawerOpen && dragOffsetY > 0 ? backdropOpacity : null}
  on:click={closeDrawer}
/>
<div
  class='drawer position-fixed right-0 bottom-0 z-79 bg-very-dark bt-10 bl-10 d-md-none'
  class:phone-more-sheet={SUPPORTS.isPhone}
  class:open={$drawerOpen}
  class:dragging={dragging}
  style:transform={SUPPORTS.isPhone && $drawerOpen && dragOffsetY > 0 ? `translate3d(0, ${dragOffsetY}px, 0)` : null}
  role='dialog'
  aria-label='More'
>
  <div
    class='drawer-handle-hit'
    tabindex='-1'
    on:touchstart|passive={onHandleTouchStart}
    on:touchmove|passive={onHandleTouchMove}
    on:touchend={onHandleTouchEnd}
    on:touchcancel={onHandleTouchEnd}
    use:click={onHandleClick}
  >
    <div class='drawer-handle pointer' />
  </div>
  {#if SUPPORTS.isPhone}
    <div class='phone-sheet-scroll'>
      <button type='button' class='phone-account-card' on:click={() => { closeDrawer(); modal.toggle(modal.PROFILE) }}>
        {#if phoneAvatar}
          <img src={phoneAvatar} alt='' class='phone-account-avatar' />
        {:else}
          <div class='phone-account-icon'><LogIn size='20' /></div>
        {/if}
        <div class='phone-account-meta'>
          <span class='phone-account-name'>{phoneUser?.name || (phoneUser ? 'Profiles' : 'Sign in')}</span>
          <span class='phone-account-sub'>{phoneUser ? 'Switch account or manage profiles' : 'Sync your anime list with AniList or MAL'}</span>
        </div>
        <ChevronRight size='18' class='phone-account-chev' />
      </button>
      <div class='phone-more-group'>
        {#if $onlineTvDevices.length}
          <button
            type='button'
            class='phone-tv-remote-row'
            on:click={() => { closeDrawer(); tvRemoteOpen.set(true) }}
          >
            <Tv size='20' class='phone-tv-icon' />
            <span class='phone-tv-label'>TV Remote</span>
            <span class='phone-tv-badge'>{$onlineTvDevices[0]?.deviceName || 'TV'}</span>
          </button>
        {/if}
        {#each phoneMenuItems as item (item)}
          <NavItem {item} size={'20px'} drawer={true} {closeDrawer} />
        {/each}
      </div>
      <QuickSettings foldable active={$drawerOpen} bind:open={quickSettingsOpen} />
      {#if hasPhoneDonate}
        <div class='phone-more-footer'>
          <NavItem item='DONATE' size={'18px'} drawer={true} {closeDrawer} />
        </div>
      {/if}
    </div>
  {:else}
    <div class='overflow-y-auto vh-60 mx-15 pb-5'>
      {#each $drawerItems as item (item)}
        <NavItem {item} size={'2.4rem'} drawer={true} {closeDrawer} />
      {/each}
      <div class='mt-10'>
        <QuickSettings foldable active={$drawerOpen} bind:open={quickSettingsOpen} />
      </div>
    </div>
  {/if}
</div>

<style>
  .navbar {
    --navbar-fixed-bottom-height: var(--bottombar-height) !important;
  }
  .navbar.phone-bottombar {
    height: var(--bottombar-height);
    padding: 0 !important;
    background: var(--dark-color) !important;
    border-top: 0 !important;
    box-shadow: 0 -1px 0 var(--phone-hairline, hsla(var(--white-color-hsl), 0.08));
  }
  .navbar.phone-bottombar .navbar-menu {
    padding: 0 2px !important;
  }

  .drawer {
    border-radius: 1rem 0 0 0;
    transform: translate3d(0, 100%, 0);
    transition: transform .3s cubic-bezier(.32, .72, 0, 1);
    padding: 0 .8rem calc(var(--safe-area-navigation-bottom) + 7.5rem);
  }
  .drawer.phone-more-sheet {
    left: 0;
    right: 0;
    width: 100%;
    max-width: 520px;
    margin: 0 auto;
    z-index: 95 !important;
    background: var(--phone-sheet, var(--dark-color-light)) !important;
    border-left: 0 !important;
    border-top: 0 !important;
    border-radius: 1rem 1rem 0 0;
    padding-top: 0;
    padding-left: calc(14px + max(0px, calc(var(--safe-area-left, 0px) - max(0px, 100vw - 520px) / 2)));
    padding-right: calc(14px + max(0px, calc(max(var(--safe-area-right, 0px), var(--safe-area-navigation-right, 0px)) - max(0px, 100vw - 520px) / 2)));
    padding-bottom: max(14px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px));
    box-shadow: 0 -10px 30px rgba(0, 0, 0, 0.55);
  }
  .drawer.dragging {
    transition: none !important;
  }
  .drawer-handle-hit {
    padding: 10px 0 10px;
    display: flex;
    justify-content: center;
    touch-action: none;
  }
  .drawer-handle {
    width: 3.6rem;
    height: .4rem;
    border-radius: 0.4rem;
    background: hsla(0, 0%, 100%, 0.24);
  }
  .drawer.phone-more-sheet .drawer-handle {
    width: 38px;
    height: 4px;
    background: hsla(var(--white-color-hsl), 0.24);
  }
  .drawer-backdrop {
    background: rgba(0, 0, 0, 0.58);
    cursor: default;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    transition: opacity 200ms ease, visibility 0s linear 200ms;
  }
  .drawer-backdrop.open {
    opacity: 1;
    visibility: visible;
    pointer-events: auto;
    transition: opacity 220ms ease, visibility 0s linear 0s;
  }
  .drawer-backdrop.dragging {
    transition: none !important;
  }
  :global(:root.phone) .drawer-backdrop {
    z-index: 94 !important;
  }
  .drawer.open { transform: translate3d(0, 0, 0); }
  /* Closed, the drawer is out of reach too: the arrow keys skip hidden controls, and took the off-screen Settings (TV walk of 3 Dec). */
  .drawer:not(.open) { visibility: hidden; transition: transform .22s cubic-bezier(.4, 0, 1, 1), visibility 0s linear .22s; }
  @media (prefers-reduced-motion: reduce) {
    .drawer, .drawer:not(.open), .drawer-backdrop {
      transition: none !important;
    }
  }

  .phone-sheet-scroll {
    max-height: min(74vh, calc(100vh - 80px));
    overflow-y: auto;
    scrollbar-width: none;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-bottom: 4px;
  }
  @supports (height: 100dvh) {
    .phone-sheet-scroll {
      max-height: min(74dvh, calc(100dvh - 80px));
    }
  }
  .phone-sheet-scroll::-webkit-scrollbar {
    display: none;
  }
  .phone-account-card {
    width: 100%;
    min-height: 52px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    border: 0;
    border-radius: 0.4rem;
    background: var(--phone-surface-2, var(--dark-color-very-light));
    color: hsla(var(--white-color-hsl), 0.94);
    text-align: left;
    scale: 1 !important;
    transition: background-color 0.12s ease, transform var(--phone-tap, 95ms) ease;
  }
  .phone-account-card:active {
    background: var(--gray-color-light);
  }
  .phone-account-avatar {
    width: 34px;
    height: 34px;
    border-radius: 50%;
    object-fit: cover;
    flex-shrink: 0;
  }
  .phone-account-icon {
    width: 34px;
    height: 34px;
    border-radius: 50%;
    background: hsla(var(--white-color-hsl), 0.08);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .phone-account-meta {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .phone-account-name {
    font-size: 14px;
    font-weight: 700;
    line-height: 18px;
    color: hsla(var(--white-color-hsl), 0.95);
  }
  .phone-account-sub {
    font-size: 12px;
    line-height: 15px;
    color: hsla(var(--white-color-hsl), 0.58);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  :global(.phone-account-chev) {
    color: hsla(var(--white-color-hsl), 0.42);
    flex-shrink: 0;
  }
  .phone-more-group {
    background: var(--dark-color);
    border: 0;
    border-radius: 0.4rem;
    overflow: hidden;
  }
  .phone-tv-remote-row {
    width: 100%;
    min-height: 4.8rem;
    padding: 0 1.4rem;
    border: 0;
    border-bottom: 1px solid hsla(var(--white-color-hsl), 0.05);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.92);
    display: flex;
    align-items: center;
    gap: 1.2rem;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
  }
  .phone-tv-remote-row:active {
    background: var(--dark-color-light);
  }
  .phone-tv-label {
    font-size: 1.45rem;
    font-weight: 600;
    flex: 1;
    min-width: 0;
  }
  .phone-tv-badge {
    font-size: 1.2rem;
    color: var(--completed-color, #67d453);
    max-width: 14rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .phone-more-footer {
    opacity: 0.78;
    border-radius: 0.4rem;
    overflow: hidden;
  }

  @media (max-width: 768px) {
    .navbar::after {
      content: '';
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      height: var(--safe-area-navigation-bottom);
      background: var(--dark-color);
    }
    .navbar.phone-bottombar::after {
      background: var(--dark-color);
    }
  }
</style>
