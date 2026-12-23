<script>
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import { localNotifications, unreadCount } from '@/modules/notification/manager.js'
  import { filter } from '@/modules/notification/util.js'
  import { playActive } from '@/components/TorrentButton.svelte'
  import { handleAnime } from '@/modules/anime/anime.js'
  import { debounce } from '@/modules/util.js'
  import SceneShell from '../SceneShell.svelte'
  import { notificationList } from '../fixtures.js'
  import NotificationsPanel from './NotificationsPanel.svelte'

  /** @type {string} */
  export let state = 'populated'

  const STATES = [
    { id: 'populated', label: 'Populated' },
    { id: 'empty', label: 'Empty' },
    { id: 'loading', label: 'Loading' },
    { id: 'modal', label: 'As modal' }
  ]

  let searchText = ''
  let showModal = false

  $: showcaseNotes = ($localNotifications || []).filter((n) => String(n.uid || '').startsWith('showcase-'))
  $: source = state === 'empty' ? [] : (showcaseNotes.length ? showcaseNotes : notificationList)
  $: if (state === 'modal') showModal = true
  $: if (state !== 'modal') showModal = false
  $: currentNotifications = filter(source, searchText)

  const updateSearch = debounce((value) => {
    searchText = value
  }, 200)

  function markAllAsRead () {
    localNotifications.update((items) => {
      for (const n of items) {
        if (String(n.uid || '').startsWith('showcase-')) n.read = true
      }
      return [...items]
    })
  }

  function handleClick (notification, view = false) {
    localNotifications.update((n) => {
      const found = n.find((x) => x.uid === notification.uid)
      if (found) found.read = true
      return [...n]
    })
    if (view) handleAnime({ id: notification.id })
    else playActive(notification.hash, { media: { id: notification.id }, episode: notification.episode }, notification.magnet, notification.click_action === 'PLAY')
  }

  function resetUnread () {
    localNotifications.update((items) => {
      const without = items.filter((n) => !String(n.uid || '').startsWith('showcase-'))
      return [...notificationList.map((n) => ({ ...n, read: false })), ...without]
    })
  }

  function closeModal () {
    showModal = false
    if (state === 'modal') state = 'populated'
  }
</script>

<SceneShell
  title='Notifications'
  hint='Real NotificationCards. Mark-read / click use live notification + play handlers. “As modal” opens SoftModal.'
  states={STATES}
  {state}
  onState={(id) => {
    state = id
    if (id === 'populated') resetUnread()
  }}
>
  <div class='notify-env h-full w-full d-flex align-items-center justify-content-center p-15 overflow-hidden'>
    {#if state === 'modal'}
      <SoftModal
        class='notif-kit-modal m-0 w-1000 mw-0 mh-full d-flex flex-column pt-0 pb-10 pl-20 pr-20 scrollbar-none'
        overflowY='auto'
        isKit={true}
        bind:showModal
        close={closeModal}
        id='showcase-notifications'
      >
        <NotificationsPanel
          {state}
          {searchText}
          {currentNotifications}
          unread={$unreadCount}
          onSearch={updateSearch}
          onMarkAll={markAllAsRead}
          onClick={handleClick}
          onClose={closeModal}
        />
      </SoftModal>
      <div class='text-muted font-size-14'>Modal open. Close it or pick another state.</div>
    {:else}
      <div class='panel notif-kit-modal d-flex flex-column overflow-hidden w-full'>
        <NotificationsPanel
          {state}
          {searchText}
          {currentNotifications}
          unread={$unreadCount}
          onSearch={updateSearch}
          onMarkAll={markAllAsRead}
          onClick={handleClick}
          onClose={closeModal}
        />
      </div>
    {/if}
  </div>
</SceneShell>

<style>
  .notify-env {
    background: var(--surface-canvas);
  }
  :global(.notif-kit-modal) {
    background: var(--dark-color-light) !important;
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.1);
    border-radius: var(--radius-modal, 0.75rem) !important;
    box-shadow: 0 1.4rem 4rem hsla(var(--black-color-hsl), 0.62);
  }
  .panel {
    max-width: 64rem;
    max-height: 100%;
    min-height: 40rem;
  }
</style>
