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
  <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon notif-close-btn ml-auto flex-shrink-0' aria-label='Close' use:click={onClose}>
    <X size='1.7rem' strokeWidth='2.3' />
  </button>
</div>

<div class='notif-search flex-shrink-0 position-relative' class:d-none={state === 'empty'}>
  <Search size='1.6rem' strokeWidth='2.2' class='notif-search-icon pointer-events-none' />
  <input
    type='search'
    class='ui-input notif-search-input text-truncate'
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
      class='ui-btn ui-btn-quiet notif-read-btn'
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
    --ui-btn-height: 3.2rem;
  }
  :global(:root.phone:not(.tv)) .notif-close-btn {
    --ui-btn-height: var(--phone-touch-min, 36px);
  }
  .notif-search {
    padding: 0 1.6rem 1rem;
  }
  .notif-search :global(.notif-search-icon) {
    position: absolute;
    left: 2.75rem;
    top: calc(50% - 0.5rem);
    transform: translateY(-50%);
    color: var(--ink-muted);
    z-index: 2;
  }
  .notif-search-input {
    --ui-input-height: 4rem;
    padding-left: 3.6rem;
  }
  .notification-list {
    margin: 0 1.6rem;
    max-height: min(55vh, 48rem);
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color);
  }
  .notification-list.is-empty {
    border: 0;
    background: transparent;
  }
  .notif-empty {
    background: var(--dark-color);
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
    --ui-btn-gap: 0.6rem;
    --ui-btn-px: 1.4rem;
    --ui-btn-height: 3.6rem;
  }
  .h-40 { height: 4rem; }
  .min-h-0 { min-height: 0; }
</style>
