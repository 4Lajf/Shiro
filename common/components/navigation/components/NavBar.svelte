<script>
  import NavLink from '@/components/navigation/components/NavLink.svelte'
  import NavItem from '@/components/navigation/components/NavItem.svelte'
  import { page, modal, playPage, quickSettingsOpen } from '@/modules/navigation.js'
  import { nowPlaying } from '@/components/MediaHandler.svelte'
  import { updateState } from '@/modals/UpdateModal.svelte'
  import { resizeObserver } from '@/modules/util.js'
  import { settings } from '@/modules/settings.js'
  import { COMMON } from '@/modules/bridge.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { unreadCount } from '@/modules/notification/manager.js'
  import { onlineTvDevices } from '@/modules/remoteServer/tvCast.js'
  import { Bell, Menu, X } from 'lucide-svelte'
  import { onMount, onDestroy } from 'svelte'

  /** @type {boolean} */
  export let sidebar = false
  /** @type {string[]} */
  export let drawerItems = []
  /** @type {boolean} */
  export let drawerOpen = false
  /** @type {() => void} */
  export let closeDrawer = () => {}

  /**
   * Items that belong to the bottom group of the sidebar
   *
   * @type {string[]}
   */
  const bottomGroup = ['TV_REMOTE', 'DONATE', modal.NOTIFICATIONS, 'QUICK_SETTINGS', page.SETTINGS, modal.PROFILE]
  /**
   * Priority map for determining which items get pushed to the drawer first
   *
   * @type {Record<string, number>}
   */
  const PRIORITY = { [page.HOME]: 1, [page.SEARCH]: 2, [page.SCHEDULE]: 3, [modal.ANIME_DETAILS]: 4, [modal.NOTIFICATIONS]: 5, [page.TORRENT_MANAGER]: 6, [page.WATCH_TOGETHER]: 7, [page.UI_SHOWCASE]: 8, UPDATE_DOWNLOADING: 9, UPDATE_READY: 10, TV_REMOTE: 10.5, DONATE: 11, QUICK_SETTINGS: 11.5, [modal.PROFILE]: 12, [page.SETTINGS]: 13 }

  /** @type {number} */
  let navbarSize = 768
  /** @type {number} */
  let itemMinSize = 56

  /** Whether a video is actively loaded in the player (excludes the unloaded "last watched" state). */
  $: hasCurrent = !$nowPlaying?.display && !!($nowPlaying?.media || ($playPage && Object.keys($nowPlaying || {}).length > 0))

  /**
   * All nav items in display order.
   * On the desktop sidebar, the Current slot stays statically reserved above Home so appearing/disappearing never shifts other items.
   *
   * @type {string[]}
   */
  $: items = (() => {
    const base = [
      ...(sidebar || hasCurrent ? [modal.ANIME_DETAILS] : []),
      page.HOME,
      page.SEARCH,
      page.SCHEDULE,
      ...($settings.syncplay || COMMON.getPlatformInfo().development) ? [page.WATCH_TOGETHER] : [],
      page.TORRENT_MANAGER,
      ...(COMMON.getPlatformInfo().development ? [page.UI_SHOWCASE] : []),
    ]
    const append = [
      ...($updateState === 'downloading' ? ['UPDATE_DOWNLOADING'] : []),
      ...($updateState === 'ready' || $updateState === 'ignored' || $updateState === 'aborted' ? ['UPDATE_READY'] : []),
    ]
    const tail = sidebar
      ? [...(!SUPPORTS.isTV && $onlineTvDevices.length > 0 ? ['TV_REMOTE'] : []), ...($settings.donate && !SUPPORTS.isTV ? ['DONATE'] : []), modal.NOTIFICATIONS, ...append, 'QUICK_SETTINGS', page.SETTINGS, modal.PROFILE]
      : [modal.NOTIFICATIONS, ...append, page.SETTINGS, modal.PROFILE, ...($settings.donate && !SUPPORTS.isTV ? ['DONATE'] : [])]
    return [...base, ...tail]
  })()
  /**
   * Items visible in the nav bar (not overflowed to drawer)
   *
   * @type {string[]}
   */
  const PHONE_PRIMARY_TABS = [page.HOME, page.TORRENT_MANAGER, page.SEARCH, page.SCHEDULE]
  const PHONE_DRAWER_ORDER = [modal.ANIME_DETAILS, modal.PROFILE, modal.NOTIFICATIONS, page.WATCH_TOGETHER, page.SETTINGS, page.UI_SHOWCASE, 'UPDATE_DOWNLOADING', 'UPDATE_READY', 'DONATE']

  $: barItems = (() => {
    // Fixed 5-slot phone bottom bar (4 primary tabs + More) so tab membership never shifts by screen width.
    if (!sidebar && $phoneLayout) {
      return PHONE_PRIMARY_TABS.filter(item => items.includes(item))
    }
    // 16, was 48: the bar spaces its buttons evenly anyway, and at a phone's text size 48 sent Library into More on a 360-pixel phone.
    const pad = !sidebar ? 16 : 0
    const fits = (list) => {
      let remaining = navbarSize - pad
      return !list.some(() => { remaining -= itemMinSize; return remaining < 0 })
    }
    if (fits(items)) return items
    const activeItems = hasCurrent ? items : items.filter(item => item !== modal.ANIME_DETAILS)
    if (!hasCurrent && fits(activeItems)) return activeItems
    const prioritized = [...activeItems].sort((a, b) => PRIORITY[a] - PRIORITY[b])
    let remaining = navbarSize - pad - itemMinSize
    const visible = new Set()
    for (const item of prioritized) {
      if (remaining >= itemMinSize) { visible.add(item); remaining -= itemMinSize }
      else break
    }
    return activeItems.filter(item => visible.has(item))
  })()
  /** @type {string | undefined} */
  $: firstTop = barItems.find(item => !bottomGroup.includes(item))
  /** @type {string | undefined} */
  $: firstBottom = barItems.find(item => bottomGroup.includes(item))
  /** @type {string[]} */
  $: drawerItems = (!sidebar && $phoneLayout)
    ? PHONE_DRAWER_ORDER.filter(item => items.includes(item) && !barItems.includes(item))
    : items.filter(item => !barItems.includes(item) && (item !== modal.ANIME_DETAILS || hasCurrent)).sort((a, b) => PRIORITY[b] - PRIORITY[a])
  /** @type {boolean} */
  $: drawerActive = drawerOpen || drawerItems?.some(item => Object.values(page).includes(item) ? $page === item : ($modal && item === modal.focused))
  $: if (!drawerItems.length) closeDrawer()

  /**
   * Closes the drawer when clicking outside of it
   *
   * @param {PointerEvent} event
   * @returns {void}
   */
  function onPointerDown(event) {
    if (!drawerOpen) return
    if ((sidebar ? event.target.closest('.sidebar') : event.target.closest('.navbar')) || event.target.closest('.drawer')) return
    if (event.target.closest('.more-button')) return
    closeDrawer()
  }

  /**
   * Tracks the nav container size and updates the item dimensions.
   * Closes the drawer when the viewport crosses the mobile breakpoint.
   */
  const trackNavSize = resizeObserver((node, entry) => {
    const isPhoneVerticalRail = !sidebar
      && typeof document !== 'undefined'
      && document.documentElement?.classList?.contains('phone')
      && window.innerHeight <= 500
      && window.innerWidth > window.innerHeight
    const vertical = sidebar || isPhoneVerticalRail
    navbarSize = vertical ? entry.contentRect.height : entry.contentRect.width
    const item = node.querySelector('.navbar-button')
    if (item) itemMinSize = vertical ? item.getBoundingClientRect().height : item.getBoundingClientRect().width
    const shortLandscapePhone = ($phoneLayout || isPhoneVerticalRail) && window.innerHeight <= 500 && window.innerWidth > window.innerHeight
    if (!sidebar && window.innerWidth > 768 && !shortLandscapePhone) closeDrawer()
    if (sidebar && window.innerWidth < 769) { closeDrawer(); quickSettingsOpen.set(false) }
  })

  onMount(() => {
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('orientationchange', closeDrawer)
  })
  onDestroy(() => {
    document.removeEventListener('pointerdown', onPointerDown)
    window.removeEventListener('orientationchange', closeDrawer)
  })
</script>

<div use:trackNavSize={sidebar && !$settings.expandingSidebar && $settings.showLabels !== undefined} class='nav-items {sidebar ? "nav-items-sidebar" : "h-full"} w-full overflow-hidden d-flex {$$restProps.class}' data-dpad-tabs={sidebar ? '' : undefined}>
  {#each barItems as item (item)}
    {@const hiddenSlot = sidebar && item === modal.ANIME_DETAILS && !hasCurrent}
    {#if sidebar && item === firstBottom}
      <div class='mt-md-h-auto' />
    {/if}
    <NavItem
      {item}
      {sidebar}
      size='var(--nav-button-size)'
      class={sidebar ? `my-sm-h-auto ${item === firstTop ? 'mt-md-h-auto' : ''}${item === modal.ANIME_DETAILS ? ' nav-current-slot' : ''}${hiddenSlot ? ' nav-slot-hidden' : ''}` : ''}
      {closeDrawer} />
  {/each}
  {#if drawerItems.length}
    {#if sidebar && !firstBottom}
      <div class='mt-md-h-auto' />
    {/if}
    <NavLink {sidebar} click={() => drawerOpen = !drawerOpen} text='More' class={`more-button ${drawerActive ? 'active' : ''} ${sidebar ? 'my-sm-h-auto' : ''}`}>
      {#if !sidebar && $phoneLayout}
        <!-- A phone: the same drawn icon as its four neighbours (size and line weight), not three bars of another thickness. -->
        <span class='phone-more-icon position-relative d-flex'>
          <svelte:component this={drawerOpen ? X : Menu} style='height: var(--nav-button-size); width: var(--nav-button-size);' strokeWidth='2.5' />
          {#if $unreadCount > 0 && !drawerOpen && drawerItems.includes(modal.NOTIFICATIONS)}
            <span class='more-notify-badge' aria-label={`${$unreadCount} unread notifications`}>
              <Bell size='9' strokeWidth='2.6' fill='currentColor' />
            </span>
          {/if}
        </span>
      {:else}
        <div class='more-icon position-relative d-flex flex-column align-items-center justify-content-center flex-shrink-0 m-5' class:open={drawerOpen} class:active={drawerActive}>
          <span /><span /><span />
          {#if $unreadCount > 0 && !drawerOpen && drawerItems.includes(modal.NOTIFICATIONS)}
            <span class='more-notify-badge' aria-label={`${$unreadCount} unread notifications`}>
              <Bell size='9' strokeWidth='2.6' fill='currentColor' />
            </span>
          {/if}
        </div>
      {/if}
    </NavLink>
  {/if}
</div>

<style>
  .more-icon {
    --line-width: calc(var(--nav-button-size) * .6);
    --line-height: .25rem;
    --line-gap: calc(var(--nav-button-size) * .13);
    gap: var(--line-gap);
    width: var(--nav-button-size);
    height: var(--nav-button-size);
  }
  .more-icon span {
    display: block;
    width: var(--line-width);
    height: var(--line-height);
    border-radius: .25rem;
    transform-origin: center;
    background: var(--gray-color-very-dim);
    transition: transform .22s cubic-bezier(0.22, 1, 0.36, 1), opacity .18s ease;
  }
  .more-icon.open span:nth-child(1) {
    background: currentColor;
    transform: translateY(calc(var(--line-gap) + var(--line-height))) rotate(45deg);
  }
  .more-icon.open span:nth-child(2) {
    transform: scaleX(0);
    opacity: 0;
  }
  .more-icon.open span:nth-child(3) {
    background: currentColor;
    transform: translateY(calc(-1 * (var(--line-gap) + var(--line-height)))) rotate(-45deg);
  }
  .more-icon.active span {
    background: var(--highlight-color);
  }
  .more-notify-badge {
    position: absolute;
    top: -5px;
    right: -7px;
    width: 15px !important;
    height: 15px !important;
    border-radius: 50%;
    background: var(--notify-color);
    color: hsl(var(--white-color-hsl));
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 0 0 2px var(--dark-color);
    pointer-events: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .more-icon span,
    :global(.nav-current-slot) {
      transition: none;
    }
  }
  :global(.nav-current-slot) {
    transition: opacity .2s ease, visibility .2s ease;
  }
  :global(.nav-slot-hidden) {
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
  }
  .nav-items-sidebar {
    flex: 1 1 0;
    min-height: 0;
  }
</style>