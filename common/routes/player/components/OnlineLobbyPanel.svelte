<script>
  import { onDestroy, afterUpdate } from 'svelte'
  import { page } from '@/modules/navigation.js'
  import { COMMON } from '@/modules/bridge.js'
  import { files as playerFiles } from '@/components/MediaHandler.svelte'
  import { state as lobbyState, leaveLobby, invite } from '@/routes/w2g/WatchTogetherPage.svelte'
  import { humanTime } from '@/modules/humanDate.js'
  import { sanitizePeerAvatarUrl } from '@/modules/util.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { drawerSlide } from '@/modules/motion.js'
  import { keepsArrowKey } from '@/modules/lib/dpadChoice.js'
  import {
    HOST_MARK,
    MAKE_HOST,
    NOT_DOWNLOADED_LINE,
    NOT_DOWNLOADED_BUTTON,
    FINDING_HOST
  } from '@/modules/lobbyHostWords.js'
  import { SendHorizontal, DoorOpen, UserPlus, ExternalLink, X } from 'lucide-svelte'

  export let open = false
  export let miniplayer = false
  export let isFullscreen = false
  export let unreadCount = 0

  let draft = ''
  let chatEl = null
  let lastSeenMsgCount = 0
  let hostChanges = 0
  let listening = null

  $: client = $lobbyState
  $: peersStore = client?.peers
  $: messagesStore = client?.messages
  $: declinedStore = client?.declinedPick
  $: peers = peersStore ? $peersStore : {}
  $: messages = messagesStore ? $messagesStore : []
  $: declined = declinedStore ? $declinedStore : null
  $: peerCount = Object.keys(peers).length

  const hostChanged = () => { hostChanges++ }
  function listenTo (nextClient) {
    if (nextClient === listening) return
    for (const type of ['host', 'members', 'reach']) listening?.removeEventListener?.(type, hostChanged)
    listening?.shownInPage?.(false)
    listening = nextClient
    for (const type of ['host', 'members', 'reach']) listening?.addEventListener?.(type, hostChanged)
    hostChanges++
    lastSeenMsgCount = 0
  }
  $: listenTo(client)
  $: listening?.shownInPage?.(open && !miniplayer && $page === page.PLAYER)
  onDestroy(() => listenTo(null))

  $: if (!client && open) open = false
  $: if (open || $page === page.WATCH_TOGETHER) {
    unreadCount = 0
    lastSeenMsgCount = messages.length
  } else if (client && messages.length > lastSeenMsgCount) {
    const incoming = messages.slice(lastSeenMsgCount).filter((m) => m.type === 'incoming').length
    if (incoming > 0) unreadCount += incoming
    lastSeenMsgCount = messages.length
  }

  afterUpdate(() => {
    if (open && chatEl) {
      chatEl.scrollTop = chatEl.scrollHeight
    }
  })

  function isHost (peerId, _changes) {
    if (!client) return false
    if (peerId === String(client.self?.id)) return client.isHost === true
    return !!client.hostId && client.memberIdOf(peerId) === client.hostId
  }

  function noHostKnown (_changes) {
    return !!client && client.isHost !== true && !client.hostId
  }

  function canMakeHost (peerId, _changes) {
    return !!client && client.isHost === true && peerId !== String(client.self?.id) && client.canMakeHost(client.memberIdOf(peerId))
  }

  function groupMessages (list) {
    if (!list?.length) return []
    const grouped = []
    for (const { message, user, memberId, type, date } of list.slice(-60)) {
      const senderKey = memberId ?? user?.id
      const last = grouped[grouped.length - 1]
      if (last && last.type === type && last.senderKey === senderKey) {
        last.messages.push(message)
      } else {
        grouped.push({ user, senderKey, messages: [message], type, date })
      }
    }
    return grouped
  }

  function initials (user) {
    const label = String(user?.name || 'A').trim()
    return label ? label.slice(0, 1).toUpperCase() : 'A'
  }

  function avatarUrl (user) {
    return sanitizePeerAvatarUrl(user?.avatar?.medium) || sanitizePeerAvatarUrl(user?.picture) || ''
  }

  function openProfile (user) {
    if (!user?.name) return
    const isAl = Boolean(sanitizePeerAvatarUrl(user?.avatar?.medium))
    COMMON.openURI((isAl ? 'https://anilist.co/user/' : 'https://myanimelist.net/profile/') + encodeURIComponent(String(user.saidName ?? user.name)))
  }

  function sendMessage () {
    const text = draft.trim()
    if (!text || !client) return
    client.message(text)
    draft = ''
  }

  // Arrow keys go on to the app's remote handler, so a TV remote can leave the chat field and move between the panel's
  // buttons; only a caret move inside typed text keeps them, and on Android never, as everywhere else in the app (look of 3 Dec).
  const ARROW_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
  function stopUnlessArrow (e) {
    if (ARROW_KEYS.includes(e.key) && (SUPPORTS.isAndroid || !keepsArrowKey(e.target, e.key))) return
    e.stopPropagation()
  }

  function onDraftKey (e) {
    stopUnlessArrow(e)
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      open = false
    }
  }

  function onPanelKey (e) {
    stopUnlessArrow(e)
    if (e.key === 'Escape') {
      e.preventDefault()
      open = false
    }
  }

  function onWindowKey (e) {
    if (open && !miniplayer && e.key === 'Escape') {
      e.preventDefault()
      open = false
    }
  }

  function handleLeave () {
    leaveLobby()
    open = false
    if (!Array.isArray($playerFiles) || $playerFiles.length === 0) {
      page.navigateTo(page.WATCH_TOGETHER)
    }
  }
</script>

<svelte:window on:keydown={onWindowKey} />

{#if client && !miniplayer && open}
  <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
  <aside
    class='ol-panel wt-side-panel'
    class:is-fullscreen={isFullscreen}
    aria-label='Watch Together lobby'
    in:drawerSlide={{ side: SUPPORTS.isPhone ? 'bottom' : 'right', duration: 240 }}
    out:drawerSlide={{ side: SUPPORTS.isPhone ? 'bottom' : 'right', duration: 180, out: true }}
    on:click|stopPropagation
    on:dblclick|stopPropagation
    on:wheel|stopPropagation
    on:keydown={onPanelKey}
  >
    <header class='ol-head'>
      <div class='ol-head-info'>
        <div class='ol-title-row'>
          <span class='ol-live-dot' aria-hidden='true'></span>
          <span class='ol-title'>Online lobby</span>
        </div>
        <div class='ol-sub'>{peerCount} {peerCount === 1 ? 'member' : 'members'}</div>
      </div>
      <div class='ol-head-actions'>
        <button type='button' class='ol-icon-btn' title='Copy invite link' aria-label='Copy invite link' on:click={invite}>
          <UserPlus size='1.5rem' />
        </button>
        <button type='button' class='ol-icon-btn ol-icon-danger' title='Leave lobby' aria-label='Leave lobby' on:click={handleLeave}>
          <DoorOpen size='1.5rem' />
        </button>
        <button type='button' class='ol-icon-btn' title='Close panel' aria-label='Close panel' on:click={() => { open = false }}>
          <X size='1.6rem' />
        </button>
      </div>
    </header>

    <section class='ol-section' aria-label='Lobby members'>
      <div class='ol-section-head'>
        <span>Members <span class='ol-count'>{peerCount}</span></span>
      </div>
      {#if noHostKnown(hostChanges)}
        <div class='ol-status' role='status'>{FINDING_HOST}</div>
      {/if}
      <div class='ol-members'>
        {#each Object.entries(peers) as [peerId, { user }] (peerId)}
          <div class='ol-member'>
            {#if avatarUrl(user)}
              <img class='ol-avatar' src={avatarUrl(user)} alt='' />
            {:else}
              <span class='ol-avatar ol-avatar-fallback'>{initials(user)}</span>
            {/if}
            <div class='ol-member-info'>
              <span class='ol-member-name text-truncate'>{user?.name || 'Anonymous'}</span>
              {#if isHost(peerId, hostChanges)}
                <span class='ol-chip'>{HOST_MARK}</span>
              {/if}
            </div>
            <div class='ol-member-actions'>
              {#if canMakeHost(peerId, hostChanges)}
                <button type='button' class='ol-small-btn' on:click={() => client?.makeHost(client.memberIdOf(peerId))}>{MAKE_HOST}</button>
              {/if}
              {#if user?.name && (user?.avatar?.medium || user?.picture)}
                <button type='button' class='ol-icon-btn ol-icon-sm' title='Open profile' aria-label='Open profile' on:click={() => openProfile(user)}>
                  <ExternalLink size='1.35rem' />
                </button>
              {/if}
            </div>
          </div>
        {/each}
      </div>
    </section>

    <div class='ol-section-head'><span>Chat</span></div>

    <div class='ol-chat-log' bind:this={chatEl}>
      {#if !messages.length}
        <div class='ol-chat-empty'>No messages yet. Share the invite link so friends can join.</div>
      {/if}
      {#each groupMessages(messages) as group, groupIndex (groupIndex)}
        {#if group.type === 'notice'}
          {#each group.messages as line, lineIndex (lineIndex)}
            <div class='ol-notice' role='status'>{line}</div>
          {/each}
        {:else}
          <div class='ol-msg' class:outgoing={group.type === 'outgoing'}>
            {#if avatarUrl(group.user)}
              <img class='ol-avatar ol-avatar-sm' src={avatarUrl(group.user)} alt='' />
            {:else}
              <span class='ol-avatar ol-avatar-sm ol-avatar-fallback'>{initials(group.user)}</span>
            {/if}
            <div class='ol-msg-col'>
              <div class='ol-msg-head'>
                <span class='ol-msg-author'>{group.user?.name || 'Anonymous'}</span>
                <span class='ol-msg-time'>{humanTime(group.date)}</span>
              </div>
              {#each group.messages as text, textIndex (textIndex)}
                <div class='ol-msg-bubble'>{text}</div>
              {/each}
            </div>
          </div>
        {/if}
      {/each}
      {#if declined}
        <div class='ol-declined' role='status'>
          <span>{NOT_DOWNLOADED_LINE}{declined.name ? ` ${declined.name}` : ''}</span>
          <button type='button' class='ol-small-btn' on:click={() => client?.downloadDeclined()}>{NOT_DOWNLOADED_BUTTON}</button>
        </div>
      {/if}
    </div>

    <form class='ol-chat-form' on:submit|preventDefault={sendMessage}>
      <input
        type='text'
        class='form-control bg-dark-very-light ol-chat-input'
        bind:value={draft}
        maxlength='2048'
        autocomplete='off'
        placeholder='Message lobby…'
        on:keydown={onDraftKey}
      />
      <button type='submit' class='btn btn-primary ol-send-btn' title='Send' aria-label='Send' disabled={!draft.trim()}>
        <SendHorizontal size='1.5rem' />
      </button>
    </form>
  </aside>
{/if}

<style>
  .ol-panel {
    width: 35rem;
    max-width: 42vw;
    min-width: 28rem;
    height: 100%;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    background: var(--dark-color, #17191c);
    border-left: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    padding-top: var(--titlebar-clearance, 4.2rem);
    color: #fff;
    font-family: Nunito, 'Nunito Sans', Roboto, sans-serif;
    white-space: normal;
    user-select: text;
    cursor: default;
    overflow: hidden;
    z-index: 50;
  }
  .ol-panel.is-fullscreen {
    padding-top: 0;
  }
  /* On a narrow upright screen the panel sits under the video at full width and half the height, so a phone keeps a
     full-width picture (look of 3 Dec). */
  @media (max-width: 767px) and (orientation: portrait) {
    .ol-panel {
      width: 100%;
      max-width: none;
      min-width: 0;
      height: 50%;
      border-left: none;
      border-top: 0.1rem solid hsla(0, 0%, 100%, 0.08);
      padding-top: 0;
    }
  }
  .ol-panel :global(button:hover),
  .ol-panel :global(input:hover) {
    scale: 1 !important;
  }

  .ol-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    padding: 1rem 1.2rem 1rem 1.4rem;
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    background: hsla(0, 0%, 100%, 0.025);
    flex-shrink: 0;
  }
  .ol-head-info {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .ol-title-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .ol-live-dot {
    width: 0.7rem;
    height: 0.7rem;
    border-radius: 50%;
    background: #4ade80;
    flex-shrink: 0;
  }
  .ol-title {
    font-size: 1.5rem;
    font-weight: 700;
    line-height: 1.2;
  }
  .ol-sub {
    font-size: 1.15rem;
    color: var(--dm-muted-text-color, hsla(0, 0%, 100%, 0.56));
    font-variant-numeric: tabular-nums;
  }
  .ol-head-actions {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    flex-shrink: 0;
  }
  .ol-icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.8rem;
    height: 2.8rem;
    border: 0.1rem solid transparent;
    border-radius: 0.4rem;
    background: transparent;
    color: hsla(0, 0%, 100%, 0.72);
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .ol-icon-btn.ol-icon-sm {
    width: 2.5rem;
    height: 2.5rem;
  }
  .ol-icon-btn:hover {
    background: hsla(0, 0%, 100%, 0.08);
    color: #fff;
  }
  .ol-icon-btn.ol-icon-danger:hover {
    background: rgba(248, 113, 113, 0.16);
    color: #fca5a5;
  }

  .ol-section {
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    flex-shrink: 0;
  }
  .ol-section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.7rem 1.3rem;
    font-size: 1.18rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: hsla(0, 0%, 100%, 0.56);
    background: hsla(0, 0%, 100%, 0.02);
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.06);
    flex-shrink: 0;
  }
  .ol-count {
    font-variant-numeric: tabular-nums;
    opacity: 0.78;
    margin-left: 0.25rem;
  }
  .ol-status {
    padding: 0.65rem 1.3rem 0;
    font-size: 1.18rem;
    color: hsla(0, 0%, 100%, 0.56);
  }
  .ol-members {
    max-height: 18rem;
    overflow-y: auto;
  }
  .ol-member {
    display: flex;
    align-items: center;
    gap: 0.85rem;
    padding: 0.75rem 1.3rem;
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.05);
  }
  .ol-member:last-child {
    border-bottom: 0;
  }
  .ol-avatar {
    width: 2.9rem;
    height: 2.9rem;
    border-radius: 50%;
    object-fit: cover;
    flex-shrink: 0;
  }
  .ol-avatar-sm {
    width: 2.5rem;
    height: 2.5rem;
  }
  .ol-avatar-fallback {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: hsla(0, 0%, 100%, 0.09);
    font-size: 1.2rem;
    font-weight: 700;
  }
  .ol-member-info {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .ol-member-name {
    font-size: 1.3rem;
    font-weight: 600;
  }
  .ol-chip {
    display: inline-block;
    padding: 0.2rem 0.55rem;
    border-radius: 0.3rem;
    font-size: 1.08rem;
    font-weight: 700;
    line-height: 1.15;
    background: rgba(96, 165, 250, 0.2);
    color: #93c5fd;
    flex-shrink: 0;
  }
  .ol-member-actions {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    flex-shrink: 0;
  }
  .ol-small-btn {
    height: 2.4rem;
    padding: 0 0.8rem;
    border: 0.1rem solid hsla(0, 0%, 100%, 0.14);
    border-radius: 0.35rem;
    background: var(--dark-color-very-light, #26282e);
    color: #fff;
    font-size: 1.15rem;
    font-weight: 600;
    cursor: pointer;
  }
  .ol-small-btn:hover {
    background: hsla(0, 0%, 100%, 0.12);
  }

  .ol-chat-log {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 1rem 1.3rem;
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
  }
  .ol-chat-empty {
    margin: auto;
    max-width: 24rem;
    text-align: center;
    font-size: 1.25rem;
    line-height: 1.45;
    color: hsla(0, 0%, 100%, 0.45);
  }
  .ol-notice {
    text-align: center;
    font-size: 1.15rem;
    color: hsla(0, 0%, 100%, 0.55);
    padding: 0.2rem 0.6rem;
  }
  .ol-msg {
    display: flex;
    align-items: flex-end;
    gap: 0.75rem;
  }
  .ol-msg.outgoing {
    flex-direction: row-reverse;
  }
  .ol-msg-col {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.3rem;
    max-width: 82%;
    min-width: 0;
  }
  .ol-msg.outgoing .ol-msg-col {
    align-items: flex-end;
  }
  .ol-msg-head {
    display: flex;
    align-items: baseline;
    gap: 0.55rem;
    padding: 0 0.2rem;
  }
  .ol-msg-author {
    font-size: 1.2rem;
    font-weight: 600;
  }
  .ol-msg-time {
    font-size: 1.05rem;
    color: hsla(0, 0%, 100%, 0.45);
  }
  .ol-msg-bubble {
    padding: 0.6rem 0.95rem;
    border-radius: 0.5rem;
    background: var(--dark-color-very-light, #26282e);
    font-size: 1.28rem;
    line-height: 1.4;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .ol-msg.outgoing .ol-msg-bubble {
    background: var(--primary-color, #2563eb);
  }
  .ol-declined {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    padding: 0.75rem 1rem;
    border-radius: 0.45rem;
    background: hsla(0, 0%, 100%, 0.04);
    border: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    font-size: 1.2rem;
    color: hsla(0, 0%, 100%, 0.78);
  }

  .ol-chat-form {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    padding: 0.95rem 1.1rem 1.1rem;
    border-top: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    background: hsla(0, 0%, 100%, 0.02);
    flex-shrink: 0;
  }
  .ol-chat-input {
    height: 3.4rem;
    flex: 1;
    min-width: 0;
    font-size: 1.3rem;
  }
  .ol-send-btn {
    width: 3.6rem;
    height: 3.4rem;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  /* Native Android TV focus treatments for OnlineLobbyPanel controls. */
  :global(:root.tv) .ol-icon-btn:focus,
  :global(:root.tv) .ol-small-btn:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .ol-icon-btn.ol-icon-danger:focus {
    background: #e53953 !important;
    color: #ffffff !important;
  }
  :global(:root.tv) .ol-icon-btn:not(.ol-icon-danger):focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .ol-icon-btn.ol-icon-danger:focus :global(svg) {
    color: #ffffff !important;
  }
</style>
