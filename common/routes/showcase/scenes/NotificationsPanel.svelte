<script>
  import { Search, MailCheck, X } from 'lucide-svelte'
  import NotificationCard from '@/modals/notification/components/NotificationRow.svelte'
  import NotificationCardSk from '@/components/skeletons/NotificationRowSk.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import { cache } from '@/modules/cache.js'
  import { click } from '@/modules/lib/click.js'

  /** @type {string} */
  export let state = 'populated'
  /** @type {string} */
  export let searchText = ''
  /** @type {any[]} */
  export let currentNotifications = []
  /** @type {number} */
  export let unread = 0
  /** @type {(value: string) => void} */
  export let onSearch = () => {}
  /** @type {() => void} */
  export let onMarkAll = () => {}
  /** @type {(notification: any, view?: boolean) => void} */
  export let onClick = () => {}
  /** @type {() => void} */
  export let onClose = () => {}
</script>

<div class='d-flex mt-10 align-items-center flex-shrink-0'>
  <h3 class='mb-0 font-weight-bold text-white font-size-24 ml-10'>Notifications</h3>
  <button type='button' class='btn btn-square ml-auto d-flex align-items-center justify-content-center rounded-2 flex-shrink-0 mr-10' use:click={onClose}>
    <X size='1.7rem' strokeWidth='3' />
  </button>
</div>

<div class='input-group mt-10 flex-shrink-0' class:d-none={state === 'empty'}>
  <Search size='2.4rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 ml-10 pointer-events-none' />
  <input
    type='search'
    class='form-control pl-40 ml-10 mr-15 bg-dark-very-light rounded-1 h-40 text-truncate'
    placeholder='Filter notifications by their titles'
    value={searchText}
    on:input={(e) => onSearch(e.target.value)}
  />
</div>

<div class='notification-list mt-10 overflow-y-auto flex-grow-1 min-h-0'>
  {#if state === 'loading'}
    {#each { length: 5 } as _, index}
      <NotificationCardSk {index} />
    {/each}
  {:else if state === 'empty' || !currentNotifications.length}
    <ErrorCard promise={Promise.resolve(searchText ? { errors: [{ message: 'found no results' }] } : null)} />
  {:else}
    {#each currentNotifications as notification, index (notification.uid)}
      {@const resolved = cache.getMedia(notification?.id)}
      {#if resolved?.id}
        <NotificationCard {index} media={resolved} {notification} {onClick} />
      {/if}
    {/each}
  {/if}
</div>

<div class='d-flex justify-content-center py-10 flex-shrink-0'>
  {#if state !== 'empty' && state !== 'loading'}
    <button
      type='button'
      class='btn btn-secondary text-dark font-weight-bold border-0 d-flex align-items-center'
      disabled={!unread}
      use:click={onMarkAll}
    >
      <MailCheck size='1.8rem' strokeWidth='2.5' class='mr-5' />
      Mark all as read
    </button>
  {/if}
</div>

<style>
  .notification-list {
    max-height: min(55vh, 48rem);
  }
  .h-40 { height: 4rem; }
  .min-h-0 { min-height: 0; }
</style>
