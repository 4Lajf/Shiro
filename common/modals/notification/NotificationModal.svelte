<script>
  import NotificationCard from '@/modals/notification/components/NotificationRow.svelte'
  import { localNotifications, unreadCount } from '@/modules/notification/manager.js'
  import NotificationCardSk from '@/components/skeletons/NotificationRowSk.svelte'
  import { sort, filter } from '@/modules/notification/util.js'
  import { Search, MailCheck, X } from 'lucide-svelte'
  import { playActive } from '@/components/TorrentButton.svelte'
  import { playSavedEpisode } from '@/modules/seasonal/grab/savedEpisode.js'
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import { handleAnime, handlePlay } from '@/modules/anime/anime.js'
  import { modal, page, requestedSettingsTab } from '@/modules/navigation.js'
  import { click } from '@/modules/lib/click.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { debounce } from '@/modules/util.js'
  import { cache } from '@/modules/cache.js'

  const NOTIFICATION_PAGE_SIZE = 25
  let notificationCount = NOTIFICATION_PAGE_SIZE
  let cachedNotificationCount = 0
  let currentNotifications = []
  let searchText = ''
  let container

  $: {
    if (!$modal[modal.NOTIFICATIONS]) onClose()
    else onOpen()
  }

  // Auto-refresh if close to top of the list and new notifications arrived
  $: {
    if (container && container.scrollTop <= 200 && $localNotifications.length > cachedNotificationCount) {
      notificationCount = NOTIFICATION_PAGE_SIZE
      cachedNotificationCount = $localNotifications.length
      currentNotifications = filter($localNotifications, searchText).slice(0, notificationCount)
    }
  }

  /** Re-sorts notifications when the modal closes */
  function onClose() {
    localNotifications.update((n) => sort([...n]))
  }

  /** Initializes visible notifications and caches count when the modal opens */
  function onOpen() {
    notificationCount = NOTIFICATION_PAGE_SIZE
    cachedNotificationCount = localNotifications.value.length
    currentNotifications = filter(localNotifications.value, searchText).slice(0, notificationCount)
  }

  /** Closes the notifications modal */
  function close() {
    modal.close(modal.NOTIFICATIONS)
  }

  function openNotificationSettings() {
    close()
    requestedSettingsTab.set('Interface')
    page.navigateTo(page.SETTINGS)
  }

  /** Marks all local notifications as read */
  function markAllAsRead() {
    if (!!searchText?.length || !unreadCount.value) return // TODO: If actively searching, allow markAllAsRead to function but only mark searchText matches.
    localNotifications.update((items) => {
      for (const n of items) n.read = true
      return [...items]
    })
  }

  /**
   * Handles notification click by teleporting the viewer directly to the notification's context:
   * - `HOME` notices go to Home
   * - `VIEW` / delayed / announcement / show-level notices open the show's details modal
   * - `PLAY` / `TORRENT` episode notices open the episode release picker / active download for that episode
   *
   * @param {Object} notification
   * @param {boolean} [view=false]
   */
  async function handleClick(notification, view = false) {
    localNotifications.update((n) => {
      const found = n.find((x) => x.uid === notification.uid)
      if (found) found.read = true
      return [...n]
    })
    close()
    const action = String(notification?.click_action || '').toUpperCase()
    if (action === 'HOME') {
      page.navigateTo(page.HOME)
      return
    }
    const launch = String(notification?.activation?.launch || '')
    if (!notification?.id && launch) {
      if (/^shiro:\/\/home/i.test(launch)) { page.navigateTo(page.HOME); return }
      if (/^shiro:\/\/schedule/i.test(launch)) { page.navigateTo(page.SCHEDULE); return }
      if (/^shiro:\/\/library/i.test(launch)) { page.navigateTo(page.TORRENT_MANAGER); return }
      if (/^shiro:\/\/settings/i.test(launch)) { page.navigateTo(page.SETTINGS); return }
    }
    if (view || action === 'VIEW' || notification?.delayed || (!notification?.hash && !notification?.magnet && notification?.episode == null)) {
      if (notification?.id) handleAnime({ id: notification.id })
      return
    }
    if (action === 'PLAY' && notification?.id) {
      const ep = Array.isArray(notification.episode) ? notification.episode[0] : notification.episode
      handlePlay(notification.id, ep, true)
      return
    }
    const ep = Array.isArray(notification.episode) ? notification.episode[0] : notification.episode
    if (notification.saved && await playSavedEpisode({ mediaId: notification.id, episode: ep, path: notification.savedPath }).catch(() => false)) return
    playActive(notification.hash, { media: { id: notification.id }, episode: ep }, notification.magnet, action === 'PLAY' || action === 'TORRENT')
  }

  /**
   * Updates filtered notification results from search input (debounced).
   * Resets pagination and scroll position.
   */
  const updateSearch = debounce((value) => {
    container?.scrollTo?.({ top: 0 })
    notificationCount = NOTIFICATION_PAGE_SIZE
    currentNotifications = filter(localNotifications.value, value).slice(0, notificationCount)
  }, 500)

  /**
   * Loads additional notifications when scrolling near bottom.
   * Implements simple infinite scroll pagination.
   *
   * @param {Event} event
   */
  function handleScroll(event) {
    const container = event.target
    // Auto-refresh if scrolled to top and new notifications arrived
    if (container.scrollTop <= 60 && localNotifications.value.length > cachedNotificationCount) {
      notificationCount = NOTIFICATION_PAGE_SIZE
      cachedNotificationCount = localNotifications.value.length
      currentNotifications = filter(localNotifications.value, searchText).slice(0, notificationCount)
      return
    }
    // Infinite scroll
    if (currentNotifications.length !== localNotifications.value.length && container.scrollTop + container.clientHeight + 10 >= container.scrollHeight) {
      const nextBatch = filter(localNotifications.value, searchText).slice(currentNotifications.length, currentNotifications.length + notificationCount)
      currentNotifications = [...new Set([...currentNotifications, ...nextBatch])]
    }
  }
</script>

<SoftModal class='notif-modal-sheet m-0 w-1000 mw-0 mh-full d-flex flex-column pt-0 pb-10 pb-md-wh-30 px-md-20 mt-safe-area mx-20 scrollbar-none' overflowY='auto' bind:showModal={$modal[modal.NOTIFICATIONS]} {close} id={modal.NOTIFICATIONS}>
  <div class='d-flex align-items-center mt-15 notif-head'>
    <h3 class='my-0 font-weight-bold text-white title mr-5 font-size-22 ml-20'>Inbox</h3>
    {#if $phoneLayout && $localNotifications?.length}
      <button
        type='button'
        class='ui-btn ui-btn-quiet notif-head-read ml-auto mr-10'
        disabled={!!searchText?.length || !$unreadCount}
        use:click={markAllAsRead}
      >
        <MailCheck strokeWidth='2.2' size='1.5rem' />
        <span>Mark all as read</span>
      </button>
    {/if}
    <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon flex-shrink-0 mr-20 notif-close-btn' class:ml-auto={!($phoneLayout && $localNotifications?.length)} aria-label='Close' use:click={close}>
      <X size='1.7rem' strokeWidth='2.3' />
    </button>
  </div>
  <div class='notif-search-wrap mt-10 px-20 flex-shrink-0 notif-search' class:d-none={!$localNotifications?.length}>
    <Search size='1.6rem' strokeWidth='2.2' class='notif-search-icon pointer-events-none' />
    <input
        type='search'
        class='ui-input notif-search-input text-truncate'
        autocomplete='off'
        spellcheck='false'
        data-option='search'
        placeholder='Filter by title'
        bind:value={searchText}
        on:input={(event) => updateSearch(event.target.value)}/>
  </div>
  {#if $localNotifications?.length && !!searchText.trim() && !currentNotifications?.length}
    <div class='notif-empty notif-empty-filtered mx-20 mt-15'>
      <div class='notif-empty-title mb-0'>No matching notifications</div>
    </div>
  {/if}
  <div bind:this={container} class='notification-list mt-15 mx-20 overflow-y-auto' class:d-none={!$localNotifications?.length || (!!searchText.trim() && !currentNotifications.length)} on:scroll={handleScroll}>
    {#if $localNotifications?.length && !currentNotifications.length && !searchText.trim()}
      {#each { length: NOTIFICATION_PAGE_SIZE } as _, index}
        <NotificationCardSk {index}/>
      {/each}
    {:else}
      {#each currentNotifications as notification, index}
        {@const media = cache.getMedia(notification?.id)}
        {#if !media?.id}
          {#await cache.requestMedia(notification?.id)}
            <NotificationCardSk {index}/>
          {:then media}
            <NotificationCard {index} {media} {notification} onClick={handleClick}/>
          {/await}
        {:else}
          <NotificationCard {index} {media} {notification} onClick={handleClick}/>
        {/if}
      {/each}
    {/if}
  </div>
  {#if !$localNotifications?.length}
    <div class='notif-empty-wrap'>
      <div class='notif-empty'>
        <div class='notif-empty-title'>No notifications yet.</div>
        <p class='notif-empty-sub'>Choose which alerts to show.</p>
        <button type='button' class='ui-btn ui-btn-quiet notif-empty-btn' use:click={openNotificationSettings}>
          Notification settings
        </button>
      </div>
    </div>
  {:else if !$phoneLayout}
    <div class='d-flex flex-column justify-content-between align-items-center'>
      <button
          type='button'
          class='ui-btn ui-btn-quiet read-button mt-15'
          disabled={!!searchText?.length || !$unreadCount}
          on:click={markAllAsRead}>
        <MailCheck strokeWidth='2.5' size='1.6rem' />
        <span>Mark all as read</span>
      </button>
    </div>
  {/if}
</SoftModal>

<style>
  :global(.notif-modal-sheet) {
    background: var(--surface-card) !important;
    border: 1px solid var(--hairline-control);
    border-radius: var(--radius-modal, 0.75rem) !important;
    box-shadow: var(--tip-shadow);
  }
  .notif-close-btn {
    --ui-btn-height: 3.2rem;
  }
  .notif-search-wrap {
    position: relative;
  }
  .notif-search-wrap :global(.notif-search-icon) {
    position: absolute;
    left: 3.15rem;
    top: 50%;
    transform: translateY(-50%);
    color: var(--ink-muted);
    z-index: 2;
  }
  .notif-search-input {
    --ui-input-height: 4rem;
    padding-left: 3.6rem;
  }
  /* The Library list's frame: a hairline box the rows separate inside. */
  .notification-list {
    border: 1px solid var(--hairline-subtle);
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--surface-canvas);
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .notif-close-btn:focus:not(:focus-visible) {
    box-shadow: none !important;
    outline: none !important;
  }
  .notif-head-read {
    --ui-btn-gap: 6px;
    --ui-btn-height: 36px;
    --ui-btn-px: 10px;
    --ui-btn-font-size: 12.5px;
    --ui-btn-font-weight: 600;
  }
  .notif-head-read :global(svg) {
    width: 15px;
    height: 15px;
  }
  .notif-empty-wrap {
    flex: 1;
    display: flex;
    flex-direction: column;
    padding: 1.5rem 2rem 2rem;
  }
  .notif-empty {
    background: var(--dark-color);
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 1.8rem 2rem;
    text-align: left;
  }
  .notif-empty-title {
    font-size: 1.6rem;
    font-weight: 700;
    color: var(--ink-strong);
    margin-bottom: 0.4rem;
  }
  .notif-empty-sub {
    margin: 0 0 1.4rem;
    font-size: 1.35rem;
    line-height: 1.45;
    color: var(--ink-muted);
  }
  .notif-empty-btn {
    --ui-btn-height: 3.4rem;
    --ui-btn-px: 1.4rem;
    --ui-btn-font-size: 1.3rem;
  }
  :global(:root.tv) .notif-close-btn,
  :global(:root.tv) .notif-empty-btn {
    --ui-btn-height: var(--button-height);
  }
  :global(:root.tv) .notif-search-input {
    --ui-input-height: var(--input-height);
  }
  :global(:root.tv) :global(.notif-modal-sheet) {
    max-height: calc(100% - 2 * var(--tv-safe-y, 3rem)) !important;
  }
  .read-button {
    --ui-btn-font-weight: 600;
  }
  :global(:root.phone:not(.tv)) :global(.notif-modal-sheet) {
    width: 100% !important;
    max-width: 100% !important;
    height: 100% !important;
    max-height: 100% !important;
    margin: 0 !important;
    border: 0 !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    background: var(--dark-color) !important;
    padding-left: 0 !important;
    padding-right: 0 !important;
    padding-top: max(10px, var(--safe-area-top, 0px), var(--phone-top-clearance, 0px)) !important;
    padding-bottom: max(14px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) !important;
  }
  :global(:root.phone:not(.tv)) .notif-head {
    margin-top: 0 !important;
    padding: 8px max(14px, var(--safe-area-right, 0px), var(--safe-area-navigation-right, 0px), var(--safe-area-notch-right, 0px)) 10px max(14px, var(--safe-area-left, 0px));
    border-bottom: 1px solid var(--hairline-subtle);
  }
  :global(:root.phone:not(.tv)) .notif-head .title {
    margin-left: 0 !important;
    font-size: 19px !important;
    font-weight: 700 !important;
    line-height: 26px !important;
  }
  :global(:root.phone:not(.tv)) .notif-close-btn {
    margin-right: 0 !important;
    --ui-btn-height: 36px;
  }
  :global(:root.phone:not(.tv)) .notif-search {
    margin-top: 12px !important;
    padding-left: max(14px, var(--safe-area-left, 0px)) !important;
    padding-right: max(14px, var(--safe-area-right, 0px), var(--safe-area-navigation-right, 0px), var(--safe-area-notch-right, 0px)) !important;
  }
  :global(:root.phone:not(.tv)) .notif-search-wrap :global(.notif-search-icon) {
    left: calc(max(14px, var(--safe-area-left, 0px)) + 12px);
    width: 15px;
    height: 15px;
  }
  :global(:root.phone:not(.tv)) .notif-search-input {
    --ui-input-height: 36px;
    padding-left: 36px;
    background-color: var(--dark-color-light);
    font-size: 13px;
  }
  :global(:root.phone:not(.tv)) .notification-list {
    flex: 1;
    min-height: 0;
    margin: 12px max(14px, var(--safe-area-right, 0px), var(--safe-area-navigation-right, 0px), var(--safe-area-notch-right, 0px)) 0 max(14px, var(--safe-area-left, 0px)) !important;
    border-color: var(--hairline-subtle);
  }
  :global(:root.phone:not(.tv)) .notif-empty-wrap {
    padding: 14px max(14px, var(--safe-area-right, 0px), var(--safe-area-navigation-right, 0px), var(--safe-area-notch-right, 0px)) 16px max(14px, var(--safe-area-left, 0px));
  }
  :global(:root.phone:not(.tv)) .notif-empty-filtered {
    margin: 12px max(14px, var(--safe-area-right, 0px), var(--safe-area-navigation-right, 0px), var(--safe-area-notch-right, 0px)) 0 max(14px, var(--safe-area-left, 0px)) !important;
  }
  :global(:root.phone:not(.tv)) .notif-empty {
    background: var(--dark-color-light);
    padding: 16px;
  }
  :global(:root.phone:not(.tv)) .notif-empty-title {
    font-size: 15px;
    margin-bottom: 4px;
  }
  :global(:root.phone:not(.tv)) .notif-empty-sub {
    font-size: 13px;
    margin-bottom: 12px;
  }
  :global(:root.phone:not(.tv)) .notif-empty-btn {
    --ui-btn-height: 36px;
    --ui-btn-font-size: 13px;
  }
</style>