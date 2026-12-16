<script>
  import { goBack, goForward, canGoBack, canGoForward } from '@/modules/navigation.js'
  import NavItem from '@/components/navigation/components/NavItem.svelte'
  import NavLink from '@/components/navigation/components/NavLink.svelte'
  import NavBar from '@/components/navigation/components/NavBar.svelte'
  import QuickSettings from '@/components/navigation/components/QuickSettings.svelte'
  import { page, modal, drawerOpen, quickSettingsOpen, homeHeroOverlay } from '@/modules/navigation.js'
  import { ELECTRON, COMMON } from '@/modules/bridge.js'
  import { fadeIn, fadeOut } from '@/modules/util.js'
  import { ChevronLeft, ChevronRight, SlidersHorizontal, X } from 'lucide-svelte'
  import { settings } from '@/modules/settings.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { status } from '@/modules/networking.js'
  import { click } from '@/modules/lib/click.js'
  import { writable } from 'simple-store-svelte'
  import { tick, onMount, onDestroy } from 'svelte'

  /** @type {import('simple-store-svelte').Writable<string[]>} */
  const drawerItems = writable([])

  /**
   * Previous network status value used to detect changes
   *
   * @type {string}
   */
  let _status = status.value
  /**
   * Whether a status transition animation is active
   *
   * @type {boolean}
   */
  $: statusTransition = false
  $: {
    if (_status !== $status) {
      statusTransition = true
      setTimeout(() => (statusTransition = false), 3000)
      _status = $status
    }
  }

  /** @type {boolean} */
  let fullScreen = false
  ELECTRON.isFullScreen().then(isFullScreen => {
    fullScreen = isFullScreen
    ELECTRON.onFullScreen((isFullScreen) => fullScreen = isFullScreen)
  })

  /** Closes the overflow drawer */
  function closeDrawer() {
    drawerOpen.set(false)
  }

  /** Closes the quick settings flyout */
  function closeQuickSettings () {
    quickSettingsOpen.set(false)
  }

  /** @type {HTMLElement} */
  let drawerEl
  /** @type {HTMLElement} */
  let quickEl
  let wasQuickOpen = false
  // The More menu closes with the focus inside it (Back, or an item picked with a TV remote): the focus goes back to More, not to
  // nothing (TV walk of 3 Dec).
  $: if (!$drawerOpen && drawerEl?.contains(document.activeElement)) /** @type {HTMLElement | null} */ (document.querySelector('.sidebar .more-button .nav-link'))?.focus({ preventScroll: true })
  $: if ($drawerOpen && $quickSettingsOpen) quickSettingsOpen.set(false)
  $: if ($quickSettingsOpen !== wasQuickOpen) {
    wasQuickOpen = $quickSettingsOpen
    if ($quickSettingsOpen) {
      if (SUPPORTS.isTV) {
        tick().then(() => /** @type {HTMLElement | null} */ (quickEl?.querySelector('button:not([disabled])'))?.focus({ preventScroll: true }))
      }
    } else if (quickEl?.contains(document.activeElement)) {
      const target = /** @type {HTMLElement | null} */ (document.querySelector('.sidebar .quick-settings-button .nav-link') || document.querySelector('.sidebar .more-button .nav-link'))
      target?.focus({ preventScroll: true })
    }
  }

  /** @param {PointerEvent} event */
  function onQuickPointerDown (event) {
    if (!$quickSettingsOpen) return
    const target = /** @type {HTMLElement | null} */ (event.target)
    if (target?.closest?.('.quick-settings-panel') || target?.closest?.('.quick-settings-button')) return
    closeQuickSettings()
  }

  onMount(() => {
    document.addEventListener('pointerdown', onQuickPointerDown)
  })
  onDestroy(() => {
    document.removeEventListener('pointerdown', onQuickPointerDown)
  })

  $: hasModal = !!($modal && Object.keys($modal).length)
  $: transparentRail = $homeHeroOverlay && $page === page.HOME && !hasModal && !$drawerOpen && !$quickSettingsOpen
</script>

<!-- Escape closes Quick settings or the More menu, as it closes every other window (a remote or keyboard whose Back sends Escape was kept in it). -->
<svelte:window on:keydown|capture={(e) => {
  if (e.key !== 'Escape') return
  if ($quickSettingsOpen) { e.preventDefault(); e.stopImmediatePropagation(); closeQuickSettings(); return }
  if ($drawerOpen) { e.preventDefault(); e.stopImmediatePropagation(); closeDrawer() }
}} />
<div class='sidebar z-80 d-md-block' style='height: calc(100% - var(--safe-area-bottom)) !important' class:transparent-rail={transparentRail} class:animated={$settings.expandingSidebar} class:open={($drawerOpen || $quickSettingsOpen) && $settings.expandingSidebar}>
  <div class='sidebar-solid-bg z--1 pointer-events-none h-full bg-dark position-absolute' style='width: var(--sidebar-width)'/>
  <div class='sidebar-overlay z--1 pointer-events-none h-full position-absolute' class:animated={$settings.expandingSidebar} />
  <div class='sidebar-menu h-full d-flex flex-column m-0 pb-5 animate' class:br-10={!$settings.expandingSidebar && !transparentRail}>
    <div class='w-50 top-0 flex-shrink-0 pointer-events-none {_status?.match(/offline/i) ? `h-25` : `${COMMON.getPlatformInfo().platform === `darwin` && !fullScreen ? `h-25` : `h-0`}`}' class:status-transition={statusTransition}/>
    <!-- A phone, tablet or TV has its own Back key (navigation.js onBackButton): the window's history arrows are left out there. -->
    {#if !SUPPORTS.isAndroid}
    <div class='d-flex justify-content-center z-102' style='width: var(--sidebar-width); margin-top: 1rem !important'>
      <NavLink sidebar={true} center={false} click={goBack} class={`h-auto w-30 ${$canGoBack ? 'active' : ''}`} css='rounded-left-block p-0 m-0'>
        <ChevronLeft size={'2.5rem'} class='flex-shrink-0 rounded m-0' strokeWidth='2.5' />
      </NavLink>
      <NavLink sidebar={true} center={false} click={goForward} class={`h-auto w-30 ${$canGoForward ? 'active' : ''}`} css='rounded-right-block p-0 m-0'>
        <ChevronRight size={'2.5rem'} class='flex-shrink-0 rounded m-0' strokeWidth='2.5' />
      </NavLink>
    </div>
    {/if}
    <div class='d-flex flex-column align-items-center' style='width: var(--sidebar-width)'>
      <img src='./icon_filled.png' tabindex='-1' class='w-50 h-50 m-10 pointer d-sm-h-none p-5' alt='ico' use:click={() => page.navigateTo(page.HOME)} />
    </div>
    <NavBar sidebar={true} {closeDrawer} bind:drawerOpen={$drawerOpen} bind:drawerItems={$drawerItems} class='align-items-start flex-column' />
  </div>
</div>

{#if $drawerOpen || $quickSettingsOpen}<div class='drawer-backdrop position-fixed inset-0 z-100 pointer-events-none d-none d-md-block' class:z-79={!$settings.expandingSidebar} in:fadeIn={{ y: 0, startScale: 1, duration: 200 }} out:fadeOut={{ y: 0, endScale: 1, duration: 150 }} />{/if}
<div bind:this={drawerEl} class='drawer position-fixed left-0 bottom-0 mb-navigation-safe-area z-100 bg-very-dark d-none d-md-block' class:open={$drawerOpen} class:expanding={$settings.expandingSidebar} class:z-79={!$settings.expandingSidebar} class:bt-10={!$settings.expandingSidebar} class:br-10={!$settings.expandingSidebar} role='dialog' aria-label='More'>
  <div class='drawer-handle position-absolute pointer' tabindex='-1' data-focus-keep-bg class:d-none={$settings.expandingSidebar} use:click={closeDrawer} on:pointerdown={closeDrawer} />
  <div class='overflow-y-auto vh-60'>
    {#each $drawerItems as item (item)}
      <NavItem {item} sidebar={true} size={'2.4rem'} drawer={true} {closeDrawer} />
    {/each}
  </div>
</div>
<div bind:this={quickEl} class='quick-settings-panel position-fixed bottom-0 mb-navigation-safe-area z-100 d-none d-md-block' class:open={$quickSettingsOpen} role='dialog' aria-modal={$quickSettingsOpen ? 'true' : undefined} aria-label='Quick settings' aria-hidden={!$quickSettingsOpen}>
  <div class='quick-panel-head d-flex align-items-center'>
    <SlidersHorizontal size='1.6rem' class='quick-panel-icon' />
    <span class='quick-panel-title'>Quick settings</span>
    {#if !SUPPORTS.isTV}
      <button type='button' class='quick-panel-close ml-auto' aria-label='Close quick settings' on:click={closeQuickSettings}>
        <X size='1.5rem' />
      </button>
    {/if}
  </div>
  <QuickSettings active={$quickSettingsOpen} />
</div>

<style>
  .sidebar {
    background: none !important;
    overflow-y: unset;
    overflow-x: visible;
    left: unset;
  }
  .sidebar.animated, .sidebar-overlay.animated {
    transition: width .8s cubic-bezier(.25, .8, .25, 1), left .8s cubic-bezier(.25, .8, .25, 1) !important;
  }
  @media (hover: hover) {
    .sidebar.animated:not(.open):hover {
      width: 22rem;
    }
    .sidebar.animated:hover .sidebar-overlay {
      width: 63rem;
    }
  }
  .sidebar-solid-bg {
    opacity: 1;
    transition: opacity .24s ease;
  }
  .sidebar.transparent-rail .sidebar-solid-bg {
    opacity: 0;
  }
  .sidebar-overlay {
    width: var(--sidebar-width);
    background: var(--sidebar-gradient);
    backdrop-filter: blur(2px);
    transition: background .24s ease;
  }
  .sidebar.transparent-rail .sidebar-overlay {
    background: linear-gradient(90deg, hsla(var(--dark-color-hsl), 0.64) 0%, hsla(var(--dark-color-hsl), 0.26) 76%, hsla(var(--dark-color-hsl), 0) 100%);
    backdrop-filter: none;
  }
  @media (hover: hover) {
    .sidebar.transparent-rail:hover .sidebar-overlay {
      background: var(--sidebar-gradient);
      backdrop-filter: blur(2px);
    }
  }
  .sidebar.transparent-rail :global(.nav-link-text),
  .sidebar.transparent-rail :global(.nav-link > span:not(.nav-link-text)) {
    text-shadow: 0 1px 6px hsla(var(--black-color-hsl), 0.78);
  }
  .sidebar :global(.nav-link-text:not(.active)),
  .sidebar :global(.nav-link > .inactive) {
    color: hsla(var(--white-color-hsl), 0.7) !important;
  }
  .sidebar :global(.more-icon:not(.active):not(.open) span) {
    background: hsla(var(--white-color-hsl), 0.7);
  }
  .sidebar.animated.open .sidebar-overlay {
    width: 63rem;
  }
  /* Native Android TV sidebar: compositor-only expansion on D-pad :focus-within (no width layout animation, no blur). */
  :global(:root.tv) .sidebar.animated,
  :global(:root.tv) .sidebar-overlay.animated {
    transition: none !important;
  }
  :global(:root.tv) .sidebar-overlay {
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
  }
  :global(:root.tv) .sidebar.animated .sidebar-overlay {
    width: 56rem;
    background: linear-gradient(90deg, hsla(var(--dark-color-hsl), 0.96) 0%, hsla(var(--dark-color-hsl), 0.84) 48%, hsla(var(--dark-color-hsl), 0) 100%);
    opacity: 0;
    transition: opacity var(--tv-rail-dur, 180ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)) !important;
  }
  :global(:root.tv) .sidebar.animated.transparent-rail .sidebar-overlay {
    opacity: 0.48;
  }
  :global(:root.tv) .sidebar.animated:not(.open):focus-within {
    width: 22rem;
  }
  :global(:root.tv) .sidebar.animated:focus-within .sidebar-overlay,
  :global(:root.tv) .sidebar.animated.open .sidebar-overlay {
    opacity: 1;
  }

  .drawer {
    border-radius: 0 1rem 0 0;
    transform: translate3d(-110%, 0, 0);
    transition: transform .28s cubic-bezier(.32, .72, 0, 1);
    padding: .5rem 3rem .5rem calc(var(--safe-area-left) + var(--sidebar-width) + 1rem);
  }
  .drawer.expanding {
    transform: translate3d(0, 110%, 0);
    padding: .5rem 3rem 1rem 1rem;
    background: transparent !important;
    left: calc(var(--safe-area-left) + var(--sidebar-width)) !important;
  }
  .drawer-handle {
    width: .4rem;
    height: 3.6rem;
    border-radius: .2rem;
    right: 1rem;
    top: 50%;
    transform: translateY(-50%);
    background: var(--gray-color-very-dim);
  }
  .drawer-backdrop { background: hsla(var(--black-color-hsl), .45); }
  .drawer.expanding.open { transform: translate3d(0, 0, 0); }
  .drawer.open { transform: translate3d(0, 0, 0); }
  /* A TV remote closes the menu with Back: the grab handle, there for a finger, only looked like a scrollbar. */
  :global(:root.tv) .drawer-handle { display: none; }
  /* A TV: the More menu has its own dark fill, so its names stay clear over a bright banner behind it. */
  :global(:root.tv) .drawer.expanding { background: hsla(var(--dark-color-very-dim-hsl), 0.94) !important; }
  @media (hover: none) and (pointer: none) {
    .drawer-handle { display: none; }
  }
  /* Closed, the drawer is out of reach too: the arrow keys skip hidden controls, and took the off-screen Settings (TV walk of 3 Dec). */
  .drawer:not(.open) { visibility: hidden; transition: transform .22s cubic-bezier(.4, 0, 1, 1), visibility 0s linear .22s; }

  .quick-settings-panel {
    left: calc(var(--safe-area-left) + var(--sidebar-width) + 1.2rem);
    bottom: calc(var(--safe-area-bottom) + 1.4rem) !important;
    min-width: 26.5rem;
    padding: 1.3rem 1.5rem 1.5rem;
    border-radius: .6rem;
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.1);
    background: var(--dark-color);
    box-shadow: 0 1.4rem 3.4rem hsla(var(--black-color-hsl), 0.56);
    opacity: 0;
    transform: translate3d(-1rem, 0, 0) scale(0.97);
    transition: opacity .18s ease, transform .2s cubic-bezier(.22, 1, .36, 1), visibility 0s linear .2s;
    visibility: hidden;
    pointer-events: none;
  }
  .quick-settings-panel.open {
    opacity: 1;
    transform: translate3d(0, 0, 0) scale(1);
    transition: opacity .18s ease, transform .22s cubic-bezier(.22, 1, .36, 1), visibility 0s linear 0s;
    visibility: visible;
    pointer-events: auto;
  }
  .quick-panel-head {
    gap: .8rem;
    margin-bottom: .9rem;
    padding-bottom: .8rem;
    border-bottom: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.07);
  }
  :global(.quick-panel-icon) {
    color: hsla(var(--white-color-hsl), 0.65);
    flex-shrink: 0;
  }
  .quick-panel-title {
    font-size: 1.4rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
  }
  .quick-panel-close {
    width: 2.6rem;
    height: 2.6rem;
    padding: 0;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.6);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    scale: 1 !important;
    transition: background-color .14s ease, color .14s ease;
  }
  .quick-panel-close:hover,
  .quick-panel-close:focus-visible {
    background: var(--dark-color-light);
    color: hsl(var(--white-color-hsl));
  }
  :global(:root.tv) .quick-settings-panel {
    min-width: 30rem;
    padding: 1.6rem 1.8rem 1.8rem;
    background: hsla(var(--dark-color-very-dim-hsl), 0.96);
    border-color: hsla(var(--white-color-hsl), 0.14);
    transition: none !important;
    transform: none !important;
  }
  :global(:root.tv) .quick-panel-title {
    font-size: 1.55rem;
  }
  @media (prefers-reduced-motion: reduce) {
    .drawer, .drawer:not(.open), .quick-settings-panel, .quick-settings-panel.open, .sidebar.animated, .sidebar-overlay.animated {
      transition: none !important;
    }
  }

  @media (min-width: 769px) {
    .sidebar::after {
      content: '';
      position: fixed;
      left: 0;
      top: 0;
      bottom: 0;
      width: var(--safe-area-left);
      background: var(--dark-color);
    }
  }
</style>