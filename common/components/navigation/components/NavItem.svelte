<script>
  import { Home, Search, Users, Library, CalendarSearch, Settings, Bell, BellDot, ListVideo, LogIn, CloudDownload, Heart, TvMinimalPlay, Tv, LayoutTemplate, SlidersHorizontal } from 'lucide-svelte'
  import NavLink from '@/components/navigation/components/NavLink.svelte'
  import { page, modal, playPage, quickSettingsOpen } from '@/modules/navigation.js'
  import { tvRemoteOpen } from '@/modules/remoteServer/tvCast.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { unreadCount } from '@/modules/notification/manager.js'
  import { stagingTorrents, loadedTorrent } from '@/modules/torrent.js'
  import { nowPlaying } from '@/components/MediaHandler.svelte'
  import { updateState } from '@/modals/UpdateModal.svelte'
  import Helper from '@/modules/providers/helper.js'
  import { settings } from '@/modules/settings.js'
  import { toast } from 'svelte-sonner'
  import { donatePressed } from '@/modules/forkNotice.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { tick } from 'svelte'
  import { focusPageEntry } from '@/modules/lib/dpadNavigate.js'

  /** @type {string} */
  export let item
  /** @type {boolean} */
  export let drawer = false
  /** @type {boolean} */
  export let sidebar = false
  /** @type {string} */
  export let size = '3.6rem'
  /** @type {() => void} */
  export let closeDrawer = () => {}

  /** @type {string} */
  $: iconCss = drawer ? '' : 'flex-shrink-0 p-5 m-5 rounded'
  /** @type {boolean} */
  $: expandableSidebar = sidebar && $settings.expandingSidebar

  /** @param {any} torrent */
  function isTorrentDownloading (torrent) {
    if (!torrent?.infoHash || torrent.progress >= 1) return false
    return !!(torrent.size && (torrent.downloadSpeed || torrent.uploadSpeed))
  }

  /** @type {boolean} */
  $: downloadActive = $stagingTorrents.length > 0 || isTorrentDownloading($loadedTorrent)

  /**
   * Returns the click handler for a given nav item
   *
   * @param {string} item The item key (page route, modal id, or special string)
   * @returns {() => void}
   */
  function getClick(item) {
    if (item === 'QUICK_SETTINGS') return () => { closeDrawer(); quickSettingsOpen.set(!quickSettingsOpen.value) }
    const closeAll = () => { closeDrawer(); quickSettingsOpen.set(false) }
    if (item === 'TV_REMOTE') return () => { closeAll(); tvRemoteOpen.set(true) }
    if (item === 'DONATE') return () => { closeAll(); donatePressed() }
    else if (item === 'UPDATE_DOWNLOADING') return () => { closeAll(); toast.message('The update will be ready shortly.') }
    else if (item === 'UPDATE_READY') {
      return () => {
        closeAll()
        if ($updateState !== 'ready') updateState.set('ready')
        else modal.open(modal.UPDATE_PROMPT)
      }
    } else if (item === modal.ANIME_DETAILS) {
      return () => {
        closeAll()
        if ($nowPlaying?.display) return
        if ($playPage && ($page === page.PLAYER) && !($modal && modal.length)) playPage.set(false)
        if ($playPage) {
          page.navigateTo(page.PLAYER)
        } else if ($modal[modal.ANIME_DETAILS]?.data?.id === $nowPlaying?.media?.id && modal.focused === modal.ANIME_DETAILS) {
          modal.close(modal.ANIME_DETAILS)
        } else if ($nowPlaying?.media) {
          modal.open(modal.ANIME_DETAILS, $nowPlaying.media)
        }
      }
    } else if (item === 'ANIME_DETAILS_ALT') {
      return () => {
        closeAll()
        if ($nowPlaying?.display || !$nowPlaying?.media) return
        if ($modal[modal.ANIME_DETAILS]?.data?.id === $nowPlaying?.media?.id && modal.focused === modal.ANIME_DETAILS) {
          modal.close(modal.ANIME_DETAILS)
        } else {
          modal.open(modal.ANIME_DETAILS, $nowPlaying.media)
        }
      }
    } else if (Object.values(page).includes(item)) return () => {
      const clickedNav = document.activeElement
      const wantsSearchFocus = !SUPPORTS.isTV && !SUPPORTS.isPhone && !$phoneLayout && !document.documentElement?.classList?.contains('gamepad-nav') && item === page.SEARCH
      closeAll()
      page.navigateTo(item)
      if (wantsSearchFocus) {
        const focusSearch = () => {
          const searchInput = /** @type {HTMLInputElement | null} */ (document.querySelector('input[data-option="search"]:not(:disabled), .phone-search-input:not(:disabled)'))
          searchInput?.focus?.()
        }
        tick().then(focusSearch)
        requestAnimationFrame(() => {
          focusSearch()
          setTimeout(focusSearch, 60)
        })
      }
      if (SUPPORTS.isTV) {
        const land = () => {
          if (modal.length) return
          const a = document.activeElement
          if (!a || a === document.body || a === clickedNav) focusPageEntry()
        }
        requestAnimationFrame(() => {
          setTimeout(land, 60)
          setTimeout(land, 260)
        })
      }
    }
    return () => { closeAll(); modal.toggle(item) }
  }
</script>

{#if item === page.HOME}
  <NavLink click={getClick(item)} page={page.HOME} text='Home' class={$$restProps.class} {drawer} {sidebar}>
    <Home class={iconCss} style='height: {size}; width: {size};' strokeWidth='2.5' />
  </NavLink>
{:else if item === page.SEARCH}
  <NavLink click={getClick(item)} page={page.SEARCH} text='Search' class={$$restProps.class} {drawer} {sidebar}>
    <Search class={iconCss} style='height: {size}; width: {size};' strokeWidth='2.5' />
  </NavLink>
{:else if item === page.SCHEDULE}
  <NavLink click={getClick(item)} page={page.SCHEDULE} text='Schedule' class={$$restProps.class} {drawer} {sidebar}>
    <CalendarSearch class={iconCss} style='height: {size}; width: {size};' strokeWidth='2.5' />
  </NavLink>
{:else if item === modal.ANIME_DETAILS}
  <NavLink
      click={getClick(item)}
      altClick={getClick('ANIME_DETAILS_ALT')}
      page={$playPage ? page.PLAYER : null}
      modal={modal.ANIME_DETAILS}
      text={drawer || expandableSidebar ? 'Now Playing' : 'Current'}
      class={$$restProps.class} {drawer} {sidebar}>
    <svelte:component this={$playPage ? TvMinimalPlay : ListVideo} class={iconCss} style='height: {size}; width: {size};' strokeWidth='2.5' />
  </NavLink>
{:else if item === page.WATCH_TOGETHER}
  <NavLink click={getClick(item)} page={page.WATCH_TOGETHER} text={drawer || expandableSidebar ? 'Watch Together' : 'Lobby'} class={$$restProps.class} {drawer} {sidebar}>
    <Users class={iconCss} style='height: {size}; width: {size};' strokeWidth='2.5' />
  </NavLink>
{:else if item === page.TORRENT_MANAGER}
  <NavLink click={getClick(item)} page={page.TORRENT_MANAGER} text='Library' class={$$restProps.class} {drawer} {sidebar} let:active>
    {#if downloadActive}
      <div class='d-flex align-items-center noselect-transition' class:noselect={!active}>
        <Library class='{iconCss} fill-1' strokeWidth='2.5' style='height: {size}; width: {size}; --fill-button-color: var(--current-color)' />
      </div>
    {:else}
      <Library class={iconCss} style='height: {size}; width: {size};' strokeWidth='2.5' />
    {/if}
  </NavLink>
{:else if item === page.UI_SHOWCASE}
  <NavLink click={getClick(item)} page={page.UI_SHOWCASE} text='UI Kit' class={$$restProps.class} {drawer} {sidebar}>
    <LayoutTemplate class={iconCss} style='height: {size}; width: {size};' strokeWidth='2.5' />
  </NavLink>
{:else if item === 'UPDATE_DOWNLOADING'}
  <NavLink click={getClick(item)} modal={modal.UPDATE_PROMPT} text='Updating' class={$$restProps.class} {drawer} {sidebar}>
    <CloudDownload class='{iconCss} fill-1' strokeWidth='2.5' style='height: {size}; width: {size}; --fill-button-color: var(--tertiary-color-light)' />
  </NavLink>
{:else if item === 'UPDATE_READY'}
  <NavLink click={getClick(item)} modal={modal.UPDATE_PROMPT} text='Upgrade' class={$$restProps.class} {drawer} {sidebar}>
    <CloudDownload class='{iconCss} fill-1' strokeWidth='2.5' style='height: {size}; width: {size}; --fill-button-color: var(--completed-color)' />
  </NavLink>
{:else if item === modal.NOTIFICATIONS}
  <NavLink click={getClick(item)} modal={modal.NOTIFICATIONS} text='Inbox' class={$$restProps.class} {drawer} {sidebar} let:active>
    {#if $unreadCount && $unreadCount > 0}
      <div class='d-flex align-items-center noselect-transition' class:noselect={!active}>
        <BellDot class='{iconCss} fill-1 notify' strokeWidth='2.5' style='height: {size}; width: {size}; --fill-button-color: var(--notify-color)' />
      </div>
    {:else}
      <Bell class={iconCss} style='height: {size}; width: {size};' strokeWidth='2.5' />
    {/if}
  </NavLink>
{:else if item === 'QUICK_SETTINGS'}
  <NavLink click={getClick(item)} text={drawer || expandableSidebar ? 'Quick settings' : 'Quick'} class={`${$$restProps.class || ''} quick-settings-button ${$quickSettingsOpen ? 'active' : ''}`} {drawer} {sidebar}>
    <SlidersHorizontal class={iconCss} style='height: {size}; width: {size};' strokeWidth='2.5' />
  </NavLink>
{:else if item === page.SETTINGS}
  <NavLink click={getClick(item)} page={page.SETTINGS} text='Settings' class={$$restProps.class} {drawer} {sidebar}>
    <Settings class={iconCss} style='height: {size}; width: {size};' strokeWidth='2.5' />
  </NavLink>
{:else if item === modal.PROFILE}
  <NavLink click={getClick(item)} modal={modal.PROFILE} text={Helper.getUser() ? 'Profiles' : 'Sign in'} class={$$restProps.class} {drawer} {sidebar} let:active>
    {#if Helper.getUserAvatar()}
      <img src={Helper.getUserAvatar()} class={`${drawer ? '' : 'p-3 m-5'} rounded-circle cover-img noselect-transition`} style='height: {size}; width: {size};' class:noselect={!active} alt='profile' />
    {:else}
      <LogIn class={iconCss} style='height: {size}; width: {size};' strokeWidth='2.5' />
    {/if}
  </NavLink>
{:else if item === 'TV_REMOTE'}
  <NavLink click={getClick(item)} text='TV Remote' class={$$restProps.class} {drawer} {sidebar}>
    <Tv class={iconCss} style='height: {size}; width: {size};' strokeWidth='2.5' />
  </NavLink>
{:else if item === 'DONATE'}
  <NavLink click={getClick(item)} text='Donate' class={$$restProps.class} {drawer} {sidebar}>
    <div class='d-flex align-items-center noselect'>
      <Heart class='{iconCss} fill-1 donate' strokeWidth='2.5' fill='currentColor' style='height: {size}; width: {size}; --fill-button-color: var(--quattuordenary-color)' />
    </div>
  </NavLink>
{/if}

<style>
  .noselect {
    opacity: .5;
  }
  .noselect-transition {
    transition: opacity .8s cubic-bezier(.25, .8, .25, 1);
  }
  :global(.donate) {
    animation: pink_glow 1s ease-in-out infinite alternate;
  }
  :global(.notify) {
    animation: purple_glow 1s ease-in-out infinite alternate, bell_shake 10s infinite;
  }
  :global(:root.tv .donate),
  :global(:root.tv .notify) {
    animation: none !important;
  }
  @media (prefers-reduced-motion: reduce) {
    :global(.donate),
    :global(.notify) {
      animation: none !important;
    }
  }
  :global(.fill-1) {
    color: var(--fill-button-color);
    text-shadow: 0 0 1rem var(--fill-button-color);
  }
</style>