<script context='module'>
  import { since, isValidNumber, createListener } from '@/modules/util.js'
  import TorrentButton from '@/components/TorrentButton.svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import { Play, MailCheck, MailOpen } from 'lucide-svelte'

  const { reactive, init } = createListener(['torrent-button', 'read-button', 'continue-button', 'n-safe-area'])
  init(true)
</script>
<script>
  import { localNotifications } from '@/modules/notification/manager.js'
  import { click, hoverExit, blurExit } from '@/modules/lib/click.js'
  import { getFlags } from '@/modules/notification/util.js'
  import { getHash } from '@/modules/anime/animehash.js'

  /** @type {number} */
  export let index = -1
  /** @type {import('@/modules/providers/anilist/al.d.ts').Media} Resolved media for this notification */
  export let media
  /** @type {object} The notification record from the store */
  export let notification
  /** @type {Function} */
  export let onClick = () => {}

  /** @type {boolean} */
  let prompt = false

  $: ({ delayed, announcement, behind, completed } = getFlags(notification, media))
  $: resolvedHash = getHash(notification.id, { episode: notification.episode, client: true }, false, true)
  $: isUnread = !($localNotifications.find((n) => n.uid === notification.uid)?.read)
  $: chips = labelChips(notification, delayed, announcement)

  /**
   * The row's labels in the torrent modal's chip palette (amber = caution, the rest neutral). A label the message line
   * already says is dropped (owner 2026-11-02: no chip that restates the line), so "Episode 6" never sits under
   * "Episode 6 is ready to watch".
   */
  function labelChips(n, delayed, announcement) {
    const list = []
    if (announcement) list.push({ text: 'Announcement', match: 'announced', chip: 'neutral' })
    else if (n.format === 'MOVIE') list.push({ text: 'Movie', chip: 'neutral' })
    else if (isValidNumber(n.season)) list.push({ text: `Season ${n.season}`, chip: 'neutral' })
    else {
      // No "Delayed" chip: the message line gives the new date (owner: dates, not statuses).
      if (!(Array.isArray(n.episode) || isValidNumber(n.episode))) list.push({ text: 'Several episodes', chip: 'neutral' })
    }
    list.push({ text: n.dub ? 'Dub' : 'Sub', chip: 'neutral' })
    const said = String(n.message || '').toLowerCase()
    return list.filter((c) => !said.includes((c.match || c.text).toLowerCase()))
  }

  /** Handles primary click on notification card, plays content or opens continue prompt */
  function handleCardClick() {
    if (!behind || prompt) {
      prompt = false
      onClick(notification)
    } else {
      prompt = true
    }
  }

  /** Marks notification as read and opens detail view (context menu action) */
  function handleContextMenu() {
    onClick(notification, true)
  }

  /** Toggles read/unread state for notification */
  function handleToggleRead() {
    prompt = false
    if (isUnread || !completed) {
      const value = isUnread
      localNotifications.update((n) => {
        const found = n.find((x) => x.uid === notification.uid)
        if (found) found.read = value
        return [...n]
      })
    }
  }

  /** Calls playback continuation even if user is behind */
  function handlePromptPlay() {
    prompt = false
    onClick(notification)
  }

  /** Closes continue anyway prompt if active */
  function dismissPrompt() {
    if (prompt) setTimeout(() => prompt = false).unref?.()
  }
</script>

<div
    class='notification-item position-relative d-flex align-items-center pointer'
    role='button'
    tabindex='0'
    class:unread={isUnread}
    class:not-reactive={!$reactive}
    class:first={index === 0}
    use:blurExit={dismissPrompt}
    use:hoverExit={dismissPrompt}
    use:click={handleCardClick}
    on:contextmenu|preventDefault={handleContextMenu}>
  <div class='poster-ct flex-shrink-0'>
    <SmartImage class='w-full' images={[notification.icon, notification.iconXL, media?.coverImage?.medium, media?.coverImage?.extraLarge, (!media ? './404_cover.jpg' : './no_image_cover.jpg')]} />
  </div>
  <div class='notification-content mw-0 flex-1'>
    <div class='d-flex align-items-center title-line'>
      <p class='notification-title text-truncate my-0'>{notification.title}</p>
      {#each chips as c (c.text)}
        <span class='chip chip-{c.chip} rounded flex-shrink-0'>{c.text}</span>
      {/each}
    </div>
    <p class='notification-message my-0'>{notification.message}</p>
  </div>
  <span class='notification-time flex-shrink-0'>{since(new Date(notification.timestamp * 1_000))}</span>
  <div class='actions position-relative d-flex align-items-center flex-shrink-0'>
    <button type='button' tabindex='-1' class='n-safe-area position-absolute bg-transparent border-0 shadow-none not-reactive' use:click={() => {}}/> <!-- HACK: Prevents accidental tapping -->
    {#if notification.hash || resolvedHash}
      <TorrentButton
          class='torrent-button btn btn-square shadow-none border-0 bg-transparent h-35 w-35 z-1'
          hash={[...(notification.hash && notification.hash !== resolvedHash ? [notification.hash] : []), ...(resolvedHash ? [resolvedHash] : [])]}
          torrentID={notification.magnet}
          search={{ media: { id: notification.id }, episode: notification.episode }}
          size='1.8rem'/>
    {/if}
    <button type='button' class='read-button btn btn-square shadow-none border-0 bg-transparent h-35 w-35 d-flex align-items-center justify-content-center z-1' class:not-allowed={completed} class:not-reactive={completed} title={isUnread ? 'Mark as read' : 'Mark as unread'} use:click={handleToggleRead}>
      {#if !isUnread}
        <MailOpen size='1.7rem' strokeWidth='2.5' />
      {:else}
        <MailCheck size='1.7rem' strokeWidth='2.5' />
      {/if}
    </button>
  </div>
  <div class='prompt position-absolute w-full h-full z-40 d-none align-items-center justify-content-center' class:d-flex={prompt}>
    <p class='font-size-14 text-white my-0 mr-15'>
      {#if !media?.mediaListEntry?.progress}
        You haven't watched any episodes yet
      {:else}
        You're at <b>Episode {media?.mediaListEntry?.progress}</b>
      {/if}
    </p>
    <button type='button' class='continue-button btn btn-secondary text-dark font-weight-bold shadow-none border-0 d-flex align-items-center' use:click={handlePromptPlay}>
      <Play class='mr-5' fill='currentColor' size='1.3rem' />
      Continue anyway
    </button>
  </div>
</div>

<style>
  /* A compact row like the Library's: hairline separators, poster thumb, one title line. Unread = a lighter fill and
     white text, read = dimmer text; no status edge stripe (owner 2026-11-03, plain highlights only). */
  .notification-item {
    gap: 1.1rem;
    padding: 0.55rem 1rem;
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.05);
    background: transparent;
    outline: none;
    transition: background 0.12s ease;
  }
  .notification-item:last-child {
    border-bottom: 0;
  }
  .notification-item.unread {
    background: hsla(var(--white-color-hsl), 0.045);
  }
  .notification-item:hover,
  .notification-item:focus-visible {
    background: hsla(var(--white-color-hsl), 0.07);
  }
  .poster-ct {
    width: 3.6rem;
    border-radius: 0.3rem;
    overflow: hidden;
  }
  .poster-ct :global(img) {
    aspect-ratio: 152 / 220;
    object-fit: cover;
    display: block;
    pointer-events: none;
    transition: transform 0.18s ease;
  }
  @supports not (aspect-ratio: 1) {
    .poster-ct :global(img) {
      height: 5.21rem;
    }
  }
  .notification-item:hover .poster-ct :global(img) {
    transform: scale(1.08);
  }
  .title-line {
    gap: 0.6rem;
    min-width: 0;
  }

  .notification-title {
    font-size: 1.4rem;
    line-height: 1.25;
    font-weight: 600;
    min-width: 0;
    color: hsla(var(--white-color-hsl), 0.6);
  }
  .notification-message {
    font-size: 1.2rem;
    line-height: 1.3;
    margin-top: 0.2rem;
    color: hsla(var(--white-color-hsl), 0.42);
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    word-wrap: break-word;
  }
  .unread .notification-title {
    color: hsl(var(--white-color-hsl));
    font-weight: 700;
  }
  .unread .notification-message {
    color: hsla(var(--white-color-hsl), 0.7);
  }
  .notification-time {
    font-size: 1.15rem;
    white-space: nowrap;
    color: hsla(var(--white-color-hsl), 0.42);
  }
  .actions {
    gap: 0.2rem;
    color: hsla(var(--white-color-hsl), 0.7);
  }
  .actions :global(.btn:hover) {
    background: hsla(var(--white-color-hsl), 0.08) !important;
    color: hsl(var(--white-color-hsl));
  }
  .n-safe-area {
    top: -0.5rem;
    right: -0.5rem;
    bottom: -0.5rem;
    left: -0.5rem;
  }
  .h-35 {
    height: 3.5rem !important;
  }
  .w-35 {
    width: 3.5rem !important;
  }
  /* The torrent modal's label chip (TorrentCard .chip): a soft fill of its colour, a light tint of it as text. */
  .chip {
    padding: 0.3rem 0.6rem;
    font-size: 1.1rem;
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    background: hsla(var(--white-color-hsl), 0.14);
    background: color-mix(in srgb, var(--chip, hsl(var(--white-color-hsl))) 20%, transparent);
    color: var(--chip, hsl(var(--white-color-hsl)));
    color: color-mix(in srgb, var(--chip, hsl(var(--white-color-hsl))) 55%, hsl(var(--white-color-hsl)));
  }
  .chip-warn { --chip: var(--warning-color); }
  .chip-neutral { --chip: hsla(var(--white-color-hsl), 0.72); }

  .prompt {
    left: 0;
    top: 0;
    background-color: hsla(var(--black-color-hsl), .85) !important;
  }
  /* A TV: the message and its time read from a sofa (11.5 pixels at 960),
  plus Tier 5 inset row focus. */
  :global(:root.tv) .notification-item:focus,
  :global(:root.gamepad-nav) .notification-item:focus {
    outline: none !important;
    background: var(--tv-fill-row, rgba(255, 255, 255, 0.2)) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .notification-item:focus .poster-ct :global(img),
  :global(:root.gamepad-nav) .notification-item:focus .poster-ct :global(img) {
    transform: scale(1.06);
  }
  :global(:root.tv) .notification-message { font-size: 1.4rem; }
  /* The time and the Sub/Dub chip as readable as the message from a sofa (13 pixels at 960, review of 4 Dec). */
  :global(:root.tv) .notification-time { font-size: 1.35rem; }
  /* The chip at the TV's text size too (13 pixels at 960, review of 4 Dec). */
  :global(:root.tv) .chip { font-size: 1.35rem; }
  /* The same on a TV the app does not mark as one (review of 4 Dec). */
  @media (hover: none) and (pointer: none) {
    .notification-message { font-size: 1.4rem; }
    .notification-time { font-size: 1.35rem; }
    .chip { font-size: 1.35rem; }
  }
  /* A finger: the read and download buttons as large as the app's other touch buttons. */
  @media (pointer: coarse) {
    .read-button, .actions :global(.torrent-button) { width: 4.2rem !important; height: 4.2rem !important; }
    /* The message, its time and the Sub/Dub chip readable on a phone (11-12 pixels instead of 9.5-10.4, review of 4 Dec). */
    .notification-message { font-size: 1.35rem; }
    .notification-time { font-size: 1.3rem; }
    .chip { font-size: 1.3rem; }
  }
  @media (max-width: 576px) {
    .notification-item {
      display: grid !important;
      grid-template-columns: auto minmax(0, 1fr) auto;
      grid-template-rows: auto auto;
      align-items: center;
      column-gap: 10px;
      row-gap: 3px;
      padding: 8px 10px;
    }
    .poster-ct {
      grid-column: 1;
      grid-row: 1 / -1;
    }
    .notification-content {
      grid-column: 2;
      grid-row: 1;
    }
    .notification-time {
      grid-column: 2;
      grid-row: 2;
      justify-self: start;
    }
    .actions {
      grid-column: 3;
      grid-row: 1 / -1;
    }
    .title-line {
      flex-wrap: wrap;
      gap: 4px;
    }
    .prompt {
      flex-wrap: wrap;
      gap: 6px;
      padding: 6px 10px;
    }
    .prompt p {
      margin-right: 0 !important;
    }
  }
  :global(:root.phone:not(.tv)) .read-button,
  :global(:root.phone:not(.tv)) .actions :global(.torrent-button) {
    min-width: 36px;
    min-height: 36px;
  }
</style>