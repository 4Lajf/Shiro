<script>
  import NavItem from '@/components/navigation/components/NavItem.svelte'
  import NavBar from '@/components/navigation/components/NavBar.svelte'
  import { drawerOpen, modal } from '@/modules/navigation.js'
  import { SUPPORTS } from '@/modules/support.js'
  import Helper from '@/modules/providers/helper.js'
  import { click } from '@/modules/lib/click.js'
  import { writable } from 'simple-store-svelte'
  import { LogIn, ChevronRight } from 'lucide-svelte'

  /** @type {import('simple-store-svelte').Writable<string[]>} */
  const drawerItems = writable([])

  let dragStartY = 0
  let dragStartTime = 0
  let dragOffsetY = 0
  let dragging = false
  let didDrag = false

  /** Closes the overflow drawer */
  function closeDrawer() {
    dragging = false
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
  class='drawer-backdrop position-fixed inset-0 z-79 border-0 p-0 d-md-none'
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
        {#each phoneMenuItems as item (item)}
          <NavItem {item} size={'22px'} drawer={true} {closeDrawer} />
        {/each}
      </div>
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
    </div>
  {/if}
</div>

<style>
  .navbar {
    --navbar-fixed-bottom-height: var(--bottombar-height) !important;
  }
  .navbar.phone-bottombar {
    background: var(--phone-glass, hsla(220, 12%, 7%, 0.86)) !important;
    backdrop-filter: blur(20px) saturate(160%);
    -webkit-backdrop-filter: blur(20px) saturate(160%);
    border-top: 1px solid var(--phone-hairline, hsla(0, 0%, 100%, 0.08)) !important;
  }
  .navbar.phone-bottombar .navbar-menu {
    padding-bottom: 0 !important;
    padding-inline: 4px;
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
    z-index: 95 !important;
    background: var(--phone-sheet, hsl(220, 10%, 13%)) !important;
    border-left: 0 !important;
    border-top: 1px solid hsla(0, 0%, 100%, 0.09) !important;
    border-radius: 20px 20px 0 0;
    padding: 0 16px max(16px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px));
    box-shadow: 0 -12px 36px rgba(0, 0, 0, 0.55);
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
    border-radius: 999px;
    background: hsla(0, 0%, 100%, 0.24);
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
    max-height: min(74dvh, calc(100dvh - 80px));
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding-bottom: 4px;
  }
  .phone-account-card {
    width: 100%;
    min-height: 60px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    border: 0;
    border-radius: 14px;
    background: var(--phone-surface-2, hsl(220, 10%, 16%));
    color: hsla(0, 0%, 100%, 0.94);
    text-align: left;
    transition: background-color 0.14s ease, transform var(--phone-tap, 95ms) ease;
  }
  .phone-account-card:active {
    background: hsla(0, 0%, 100%, 0.13);
  }
  .phone-account-avatar {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    object-fit: cover;
    flex-shrink: 0;
  }
  .phone-account-icon {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: hsla(0, 0%, 100%, 0.08);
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
    gap: 2px;
  }
  .phone-account-name {
    font-size: 15px;
    font-weight: 700;
    line-height: 20px;
    color: hsla(0, 0%, 100%, 0.95);
  }
  .phone-account-sub {
    font-size: 12.5px;
    line-height: 16px;
    color: hsla(0, 0%, 100%, 0.6);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  :global(.phone-account-chev) {
    color: hsla(0, 0%, 100%, 0.42);
    flex-shrink: 0;
  }
  .phone-more-group {
    background: var(--phone-surface-1, hsl(220, 10%, 11%));
    border-radius: 14px;
    overflow: hidden;
  }
  .phone-more-footer {
    opacity: 0.78;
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
      background: var(--phone-bg, hsl(220, 12%, 7%));
    }
  }
</style>