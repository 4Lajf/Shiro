<script>
  import { Search, MailCheck, X } from 'lucide-svelte'
  import NotificationCard from '@/modals/notification/components/NotificationRow.svelte'
  import NotificationCardSk from '@/components/skeletons/NotificationRowSk.svelte'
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

<div class='notif-head d-flex align-items-center flex-shrink-0'>
  <h3 class='mb-0 font-weight-bold text-white notif-title'>Inbox</h3>
  <button type='button' class='btn btn-square border-0 notif-close-btn ml-auto d-flex align-items-center justify-content-center flex-shrink-0' aria-label='Close' use:click={onClose}>
    <X size='1.7rem' strokeWidth='2.5' />
  </button>
</div>

<div class='input-group notif-search flex-shrink-0' class:d-none={state === 'empty'}>
  <Search size='2.2rem' strokeWidth='2.4' class='position-absolute z-10 text-muted h-full pl-10 pointer-events-none' />
  <input
    type='search'
    class='form-control pl-40 bg-dark-very-light rounded-1 h-40 text-truncate'
    placeholder='Filter by title'
    value={searchText}
    on:input={(e) => onSearch(e.target.value)}
  />
</div>

<div class='notification-list overflow-y-auto flex-grow-1 min-h-0' class:is-empty={state === 'empty' || (!currentNotifications.length && state !== 'loading')}>
  {#if state === 'loading'}
    {#each { length: 5 } as _, index}
      <NotificationCardSk {index} />
    {/each}
  {:else if state === 'empty' || !currentNotifications.length}
    <div class='notif-empty'>
      <div class='notif-empty-title'>{searchText ? 'No matching notifications' : 'No notifications yet.'}</div>
      <p class='notif-empty-sub'>{searchText ? 'Try a different title filter.' : 'Choose what you are told about in Settings → Interface → Notifications.'}</p>
    </div>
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
      class='btn bg-dark-very-light text-white border-0 notif-read-btn d-inline-flex align-items-center'
      disabled={!unread}
      use:click={onMarkAll}
    >
      <MailCheck size='1.6rem' strokeWidth='2.2' />
      <span>Mark all as read</span>
    </button>
  {/if}
</div>

<style>
  .notif-head {
    padding: 1.2rem 1.6rem 0.8rem;
  }
  .notif-title {
    font-size: 2rem;
    line-height: 1.2;
  }
  .notif-close-btn {
    width: 3.4rem;
    height: 3.4rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.85);
  }
  .notif-close-btn:focus:not(:focus-visible) {
    outline: none !important;
    box-shadow: none !important;
  }
  .notif-search {
    padding: 0 1.6rem 1rem;
  }
  .notification-list {
    margin: 0 1.6rem;
    max-height: min(55vh, 48rem);
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .notification-list.is-empty {
    border: 0;
  }
  .notif-empty {
    background: var(--dark-color-light);
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 1.6rem;
    text-align: left;
  }
  .notif-empty-title {
    font-size: 1.5rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
    margin-bottom: 0.35rem;
  }
  .notif-empty-sub {
    margin: 0;
    font-size: 1.3rem;
    line-height: 1.45;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.65));
  }
  .notif-read-btn {
    gap: 0.6rem;
    font-weight: 600;
    padding: 0 1.4rem;
    height: 3.6rem;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .notif-read-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .h-40 { height: 4rem; }
  .min-h-0 { min-height: 0; }
</style>
