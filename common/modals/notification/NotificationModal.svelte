<script>
  import NotificationCard from '@/modals/notification/components/NotificationRow.svelte'
  import { localNotifications, unreadCount } from '@/modules/notification/manager.js'
  import NotificationCardSk from '@/components/skeletons/NotificationRowSk.svelte'
  import { sort, filter } from '@/modules/notification/util.js'
  import { Search, MailCheck, X } from 'lucide-svelte'
  import { playActive } from '@/components/TorrentButton.svelte'
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import { handleAnime } from '@/modules/anime/anime.js'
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
   * Handles notification click by either opening
   * the anime view or starting playback/prompting torrent
   *
   * @param {Object} notification
   * @param {boolean} [view=false]
   */
  function handleClick(notification, view = false) {
    localNotifications.update((n) => {
      const found = n.find((x) => x.uid === notification.uid)
      if (found) found.read = true
      return [...n]
    })
    close()
    if (view) handleAnime({ id: notification.id })
    else playActive(notification.hash, { media: { id: notification.id }, episode: notification.episode }, notification.magnet, notification.click_action === 'PLAY')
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

<SoftModal class='notif-modal-sheet m-0 w-1000 mw-0 mh-full d-flex flex-column rounded bg-very-dark pt-0 pb-10 pb-md-wh-30 pl-md-20 pr-md-30 mt-safe-area mx-20 scrollbar-none' bind:showModal={$modal[modal.NOTIFICATIONS]} {close} id={modal.NOTIFICATIONS}>
  <div class='d-flex align-items-center mt-10 notif-head'>
    <h3 class='mb-0 font-weight-bold text-white title mr-5 font-size-24 ml-20'>Inbox</h3>
    {#if $phoneLayout && $localNotifications?.length}
      <button
        type='button'
        class='btn bg-dark-very-light border-0 text-white notif-head-read ml-auto mr-10 d-inline-flex align-items-center'
        disabled={!!searchText?.length || !$unreadCount}
        use:click={markAllAsRead}
      >
        <MailCheck strokeWidth='2.2' size='1.5rem' />
        <span>Mark all as read</span>
      </button>
    {/if}
    <button type='button' class='btn bg-dark-very-light border-0 text-white btn-square d-flex align-items-center justify-content-center rounded flex-shrink-0 mr-20 mr-md-0 notif-close-btn' class:ml-auto={!($phoneLayout && $localNotifications?.length)} aria-label='Close' use:click={close}>
      <X size='1.7rem' strokeWidth='2.5' />
    </button>
  </div>
  <div class='input-group mt-10 px-20 h-40 flex-shrink-0 notif-search' class:d-none={!$localNotifications?.length}>
    <Search size='2.6rem' strokeWidth='2.5' class='position-absolute z-10 text-muted h-full pl-10 pointer-events-none' />
    <input
        type='search'
        class='form-control bg-dark-very-light pl-40 rounded-3 h-40 text-truncate'
        autocomplete='off'
        spellcheck='false'
        data-option='search'
        placeholder='Filter by title'
        bind:value={searchText}
        on:input={(event) => updateSearch(event.target.value)}/>
  </div>
  {#if $localNotifications?.length && !currentNotifications?.length}
    <div class='notif-empty mx-20 mt-15'>
      <div class='notif-empty-title'>No matching notifications</div>
      <p class='notif-empty-sub'>Try a different title filter.</p>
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
        <p class='notif-empty-sub'>Choose what you are told about in Settings → Interface → Notifications.</p>
        <button type='button' class='btn bg-dark-very-light text-white border-0 notif-empty-btn' use:click={openNotificationSettings}>
          Notification settings
        </button>
      </div>
    </div>
  {:else if !$phoneLayout}
    <div class='d-flex flex-column justify-content-between align-items-center'>
      <button
          type='button'
          class='read-button form-control bg-dark-very-light pointer d-flex align-items-center justify-content-center w-auto px-15 mt-15'
          disabled={!!searchText?.length || !$unreadCount}
          on:click={markAllAsRead}>
        <MailCheck strokeWidth='2.5' class='mr-10' size='1.6rem' />
        Mark all as read
      </button>
    </div>
  {/if}
</SoftModal>

<style>
  /* The Library list's frame: a hairline box the rows separate inside. */
  .notification-list {
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    border-radius: 0.4rem;
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .notif-close-btn:focus:not(:focus-visible) {
    box-shadow: none !important;
    outline: none !important;
  }
  .notif-head-read {
    gap: 6px;
    height: 36px;
    min-height: 36px;
    padding: 0 10px;
    font-size: 12.5px;
    font-weight: 600;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .notif-head-read:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .notif-empty-wrap {
    flex: 1;
    display: flex;
    flex-direction: column;
    padding: 1.5rem 2rem 2rem;
  }
  .notif-empty {
    background: var(--dark-color-light);
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 1.8rem 2rem;
    text-align: left;
  }
  .notif-empty-title {
    font-size: 1.6rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
    margin-bottom: 0.4rem;
  }
  .notif-empty-sub {
    margin: 0 0 1.4rem;
    font-size: 1.35rem;
    line-height: 1.45;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.65));
  }
  .notif-empty-btn {
    height: 3.4rem;
    padding: 0 1.4rem;
    font-size: 1.3rem;
    font-weight: 600;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .notif-empty-btn:hover {
    background: var(--gray-color-light) !important;
  }
  .read-button {
    gap: 0;
    font-weight: 600;
    white-space: nowrap;
  }
  .read-button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  :global(:root.phone:not(.tv)) :global(.notif-modal-sheet) {
    width: 100% !important;
    max-width: 100% !important;
    height: 100% !important;
    max-height: 100% !important;
    margin: 0 !important;
    border-radius: 0 !important;
    background: var(--dark-color) !important;
    padding-top: max(10px, var(--safe-area-top, 0px), var(--phone-top-clearance, 0px)) !important;
    padding-bottom: max(14px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) !important;
  }
  :global(:root.phone:not(.tv)) .notif-head {
    margin-top: 0 !important;
    padding: 4px max(14px, var(--safe-area-right, 0px)) 10px max(14px, var(--safe-area-left, 0px));
    border-bottom: 1px solid hsla(var(--white-color-hsl), 0.06);
  }
  :global(:root.phone:not(.tv)) .notif-head .title {
    margin-left: 0 !important;
    font-size: 19px !important;
    font-weight: 700 !important;
    line-height: 26px !important;
  }
  :global(:root.phone:not(.tv)) .notif-close-btn {
    margin-right: 0 !important;
    width: 36px;
    height: 36px;
    min-height: 36px;
  }
  :global(:root.phone:not(.tv):not(.gamepad-nav)) .notif-close-btn,
  :global(:root.phone:not(.tv).gamepad-nav) .notif-close-btn:not(:focus) {
    background: var(--dark-color-light) !important;
  }
  :global(:root.phone:not(.tv)) .notif-search {
    margin-top: 12px !important;
    padding-left: max(14px, var(--safe-area-left, 0px)) !important;
    padding-right: max(14px, var(--safe-area-right, 0px)) !important;
  }
  :global(:root.phone:not(.tv)) .notification-list {
    flex: 1;
    min-height: 0;
    margin: 12px max(14px, var(--safe-area-right, 0px)) 0 max(14px, var(--safe-area-left, 0px)) !important;
    border-color: hsla(var(--white-color-hsl), 0.06);
  }
  :global(:root.phone:not(.tv)) .notif-empty-wrap {
    padding: 14px max(14px, var(--safe-area-right, 0px)) 16px max(14px, var(--safe-area-left, 0px));
  }
  :global(:root.phone:not(.tv)) .notif-empty {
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
    min-height: 36px;
    height: 36px;
    font-size: 13px;
  }
  :global(:root.phone:not(.tv)) .read-button {
    min-height: 36px;
  }
</style>