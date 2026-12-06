<script>
  import NavLink from '@/components/navigation/components/NavLink.svelte'
  import NavItem from '@/components/navigation/components/NavItem.svelte'
  import { page, modal, playPage } from '@/modules/navigation.js'
  import { nowPlaying } from '@/components/MediaHandler.svelte'
  import { updateState } from '@/modals/UpdateModal.svelte'
  import { resizeObserver } from '@/modules/util.js'
  import { settings } from '@/modules/settings.js'
  import { COMMON } from '@/modules/bridge.js'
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
  const bottomGroup = ['DONATE', modal.NOTIFICATIONS, page.SETTINGS, modal.PROFILE]
  /**
   * Priority map for determining which items get pushed to the drawer first
   *
   * @type {Record<string, number>}
   */
  const PRIORITY = { [page.HOME]: 1, [page.SEARCH]: 2, [page.SCHEDULE]: 3, [modal.ANIME_DETAILS]: 4, [modal.NOTIFICATIONS]: 5, [page.TORRENT_MANAGER]: 6, [page.HISTORY]: 7, [page.WATCH_TOGETHER]: 8, [page.UI_SHOWCASE]: 9, UPDATE_DOWNLOADING: 10, UPDATE_READY: 11, DONATE: 12, [modal.PROFILE]: 13, [page.SETTINGS]: 14 }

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
      page.HISTORY,
      ...(COMMON.getPlatformInfo().development ? [page.UI_SHOWCASE] : []),
    ]
    const append = [
      ...($updateState === 'downloading' ? ['UPDATE_DOWNLOADING'] : []),
      ...($updateState === 'ready' || $updateState === 'ignored' || $updateState === 'aborted' ? ['UPDATE_READY'] : []),
    ]
    const tail = sidebar
      ? [...($settings.donate ? ['DONATE'] : []), modal.NOTIFICATIONS, ...append, page.SETTINGS, modal.PROFILE]
      : [modal.NOTIFICATIONS, ...append, page.SETTINGS, modal.PROFILE, ...($settings.donate ? ['DONATE'] : [])]
    return [...base, ...tail]
  })()
  /**
   * Items visible in the nav bar (not overflowed to drawer)
   *
   * @type {string[]}
   */
  $: barItems = (() => {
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
  $: drawerItems = items.filter(item => !barItems.includes(item) && (item !== modal.ANIME_DETAILS || hasCurrent)).sort((a, b) => PRIORITY[b] - PRIORITY[a])
  /** @type {boolean} */
  $: drawerActive = drawerOpen || drawerItems?.some(item => item === page.HOME ? ($page === page.HOME || $page === page.CONTINUE_WATCHING) : (Object.values(page).includes(item) ? $page === item : $modal && item === modal.focused))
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
    navbarSize = sidebar ? entry.contentRect.height : entry.contentRect.width
    const item = node.querySelector('.navbar-button')
    if (item) itemMinSize = sidebar ? item.getBoundingClientRect().height : item.getBoundingClientRect().width
    if (!sidebar && window.innerWidth > 768) closeDrawer()
    if (sidebar && window.innerWidth < 769) closeDrawer()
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

<div use:trackNavSize={sidebar && !$settings.expandingSidebar && $settings.showLabels !== undefined} class='nav-items h-full w-full overflow-hidden d-flex {$$restProps.class}' data-dpad-tabs={sidebar ? '' : undefined}>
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
      <div class='more-icon d-flex flex-column align-items-center justify-content-center flex-shrink-0 m-5' class:open={drawerOpen} class:active={drawerActive}>
        <span /><span /><span />
      </div>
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
    transition: transform .25s ease, opacity .2s ease, width .2s ease;
  }
  .more-icon.open span:nth-child(1) {
    background: currentColor;
    transform: translateY(calc(var(--line-gap) + var(--line-height))) rotate(45deg);
  }
  .more-icon.open span:nth-child(2) {
    width: 0;
    opacity: 0;
  }
  .more-icon.open span:nth-child(3) {
    background: currentColor;
    transform: translateY(calc(-1 * (var(--line-gap) + var(--line-height)))) rotate(-45deg);
  }
  .more-icon.active span {
    background: var(--highlight-color);
  }
  :global(.nav-current-slot) {
    transition: opacity .2s ease, visibility .2s ease;
  }
  :global(.nav-slot-hidden) {
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
  }
</style>