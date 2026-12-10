<script>
  import { onDestroy, afterUpdate, tick } from 'svelte'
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
  import { SendHorizontal, DoorOpen, Link2, ExternalLink, X } from 'lucide-svelte'

  export let open = false
  export let miniplayer = false
  export let isFullscreen = false
  export let unreadCount = 0

  let draft = ''
  let chatEl = null
  let panelEl = null
  let lastSeenMsgCount = 0
  let lastScrolledCount = 0
  let hostChanges = 0
  let listening = null
  let previousFocus = null
  let wasOpen = false

  function drawerSide () {
    if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 768px) and (orientation: portrait)')?.matches) {
      return 'bottom'
    }
    return 'right'
  }

  function restorePreviousFocus () {
    const target = previousFocus
    previousFocus = null
    if (target && target.isConnected) {
      try { target.focus() } catch {}
    }
  }

  async function focusPanelFirstControl () {
    await tick()
    panelEl?.querySelector('button:not(:disabled), input:not(:disabled)')?.focus?.()
  }

  function trackOpenChange (isOpen) {
    if (isOpen && !wasOpen) {
      previousFocus = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
      if (SUPPORTS.isTV) focusPanelFirstControl()
    }
    wasOpen = isOpen
  }
  $: trackOpenChange(Boolean(client && !miniplayer && open))

  function closePanel () {
    open = false
    restorePreviousFocus()
  }

  $: client = $lobbyState
  $: peersStore = client?.peers
  $: messagesStore = client?.messages
  $: declinedStore = client?.declinedPick
  $: transportStore = client?.transport
  $: peers = peersStore ? $peersStore : {}
  $: messages = messagesStore ? $messagesStore : []
  $: declined = declinedStore ? $declinedStore : null
  $: transportMode = transportStore ? $transportStore : 'connecting'
  $: transportLabel = transportMode === 'p2p'
    ? 'Peer-to-peer fallback'
    : transportMode === 'connecting'
      ? 'Connecting…'
      : 'Connected'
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
    lastScrolledCount = 0
  }
  $: listenTo(client)
  $: listening?.shownInPage?.(open && !miniplayer && $page === page.PLAYER)
  onDestroy(() => listenTo(null))

  $: if (!client && open) open = false
  $: if (!open) lastScrolledCount = 0
  $: if (open) {
    unreadCount = 0
    lastSeenMsgCount = messages.length
  } else if (client && messages.length > lastSeenMsgCount) {
    const incoming = messages.slice(lastSeenMsgCount).filter((m) => m.type === 'incoming').length
    if (incoming > 0) unreadCount += incoming
    lastSeenMsgCount = messages.length
  }

  afterUpdate(() => {
    if (open && chatEl && messages.length !== lastScrolledCount) {
      lastScrolledCount = messages.length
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
      closePanel()
    }
  }

  function onPanelKey (e) {
    stopUnlessArrow(e)
    if (e.key === 'Escape') {
      e.preventDefault()
      closePanel()
    }
  }

  function onWindowKey (e) {
    if (e.defaultPrevented) return
    if (typeof document !== 'undefined' && document.querySelector('.menu-layer, .bs-layer:not(.is-closing), .modal-soft, [role="dialog"][aria-modal="true"]')) return
    if (client && open && !miniplayer && e.key === 'Escape') {
      e.preventDefault()
      closePanel()
    }
  }

  function handleLeave () {
    leaveLobby()
    open = false
    if (!Array.isArray($playerFiles) || $playerFiles.length === 0) {
      previousFocus = null
      page.navigateTo(page.WATCH_TOGETHER)
    } else {
      restorePreviousFocus()
    }
  }
  function markSidePanel () {
    document.body.classList.add('has-wt-side-panel')
    return {
      destroy () {
        if (!document.querySelector('.wt-side-panel')) document.body.classList.remove('has-wt-side-panel')
      }
    }
  }
</script>

<svelte:window on:keydown={onWindowKey} />

{#if client && !miniplayer && open}
  <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
  <aside
    bind:this={panelEl}
    use:markSidePanel
    class='ol-panel wt-side-panel'
    class:is-fullscreen={isFullscreen}
    aria-label='Watch Together lobby'
    in:drawerSlide={{ side: drawerSide(), duration: 240 }}
    out:drawerSlide={{ side: drawerSide(), duration: 180, out: true }}
    on:click|stopPropagation
    on:dblclick|stopPropagation
    on:wheel|stopPropagation
    on:keydown={onPanelKey}
  >
    <header class='ol-head'>
      <div class='ol-head-info'>
        <div class='ol-title-row'>
          <span class='ol-live-dot' class:is-connecting={transportMode !== 'server'} aria-hidden='true'></span>
          <span class='ol-title text-truncate'>Online lobby</span>
        </div>
        <div class='ol-sub text-truncate' class:is-warn={transportMode !== 'server'}>{transportLabel}</div>
      </div>
      <div class='ol-head-actions'>
        <button type='button' class='ol-icon-btn' title='Copy invite link' aria-label='Copy invite link' on:click={invite}>
          <Link2 size='1.5rem' />
        </button>
        <button type='button' class='ol-icon-btn ol-icon-danger' title='Leave lobby' aria-label='Leave lobby' on:click={handleLeave}>
          <DoorOpen size='1.5rem' />
        </button>
        <button type='button' class='ol-icon-btn' title='Close panel' aria-label='Close panel' on:click={closePanel}>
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
        class='form-control ol-chat-input'
        aria-label='Message lobby'
        bind:value={draft}
        maxlength='2048'
        autocomplete='off'
        placeholder='Message lobby…'
        on:keydown={onDraftKey}
      />
      <button type='submit' class='form-control control pointer bg-dark-very-light ol-send-btn' class:is-ready={!!draft.trim()} title='Send' aria-label='Send' disabled={!draft.trim()}>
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
    border-left: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
    padding-top: var(--titlebar-clearance, 4.2rem);
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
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
  @media (max-width: 768px) and (orientation: portrait) {
    .ol-panel {
      width: 100%;
      max-width: none;
      min-width: 0;
      height: 50%;
      border-left: none;
      border-top: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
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
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
    background: var(--dark-color-light, #202327);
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
    background: var(--completed-color, #67d453);
    flex-shrink: 0;
  }
  .ol-live-dot.is-connecting {
    background: var(--warning-color, #d4b017);
  }
  .ol-title {
    font-size: 1.5rem;
    font-weight: 600;
    line-height: 1.2;
  }
  .ol-sub {
    font-size: 1.2rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.6));
  }
  .ol-sub.is-warn {
    color: var(--warning-color, #d4b017);
  }
  .ol-head-actions {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    flex-shrink: 0;
  }
  .ol-icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 3rem;
    height: 3rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.72);
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .ol-icon-btn.ol-icon-sm {
    width: 2.8rem;
    height: 2.8rem;
  }
  @media (hover: hover) {
    .ol-icon-btn:hover {
      background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
      color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    }
    .ol-icon-btn.ol-icon-danger:hover {
      background: hsla(var(--error-hsl, 0deg, 89%, 15%), 0.72);
      color: var(--danger-ink, hsl(352, 90%, 76%));
    }
  }

  .ol-section {
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
    flex-shrink: 0;
  }
  .ol-section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.75rem 1.4rem;
    font-size: 1.25rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.84);
    background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.025);
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.07);
    flex-shrink: 0;
  }
  .ol-count {
    font-variant-numeric: tabular-nums;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.6));
    margin-left: 0.35rem;
  }
  .ol-status {
    padding: 0.65rem 1.4rem 0;
    font-size: 1.2rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.6));
  }
  .ol-members {
    max-height: 18rem;
    overflow-y: auto;
  }
  .ol-member {
    display: flex;
    align-items: center;
    gap: 0.85rem;
    padding: 0.8rem 1.4rem;
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.05);
  }
  .ol-member:last-child {
    border-bottom: 0;
  }
  .ol-avatar {
    width: 3rem;
    height: 3rem;
    border-radius: 50%;
    object-fit: cover;
    flex-shrink: 0;
  }
  .ol-avatar-sm {
    width: 2.6rem;
    height: 2.6rem;
  }
  .ol-avatar-fallback {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--dark-color-very-light, #26282e);
    border: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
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
    font-size: 1.1rem;
    font-weight: 600;
    line-height: 1.15;
    background: hsla(var(--tertiary-color-hsl, 217deg, 77%, 54%), 0.18);
    color: var(--tertiary-color-very-light, #b7d7fd);
    flex-shrink: 0;
  }
  .ol-member-actions {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    flex-shrink: 0;
  }
  .ol-small-btn {
    height: 2.8rem;
    padding: 0 0.85rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light, #26282e);
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
    font-size: 1.15rem;
    font-weight: 600;
    cursor: pointer;
  }
  @media (hover: hover) {
    .ol-small-btn:hover {
      background: var(--gray-color-light, #3a3d44);
    }
  }

  .ol-chat-log {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 1rem 1.4rem;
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
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.55));
  }
  .ol-notice {
    text-align: center;
    font-size: 1.2rem;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.58));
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
    font-size: 1.1rem;
    font-variant-numeric: tabular-nums;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.52));
  }
  .ol-msg-bubble {
    padding: 0.6rem 0.95rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light, #26282e);
    font-size: 1.28rem;
    line-height: 1.4;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .ol-msg.outgoing .ol-msg-bubble {
    background: var(--gray-color-light, #3a3d44);
    border: 0;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
  }
  .ol-declined {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    padding: 0.75rem 1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light, #202327);
    border: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
    font-size: 1.2rem;
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.84);
  }

  .ol-chat-form {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    padding: 0.95rem 1.2rem 1.1rem;
    border-top: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
    background: var(--dark-color-light, #202327);
    flex-shrink: 0;
  }
  .ol-chat-input {
    height: 3.6rem;
    flex: 1;
    min-width: 0;
    font-size: 1.3rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background-color: var(--dark-color, #17191c) !important;
    border: 0.1rem solid hsla(var(--white-color-hsl, 0, 0%, 100%), 0.12) !important;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%));
  }
  .ol-chat-input:focus {
    border-color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.3) !important;
  }
  .ol-send-btn {
    width: 3.6rem;
    height: 3.6rem;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    background-color: var(--dark-color-very-light, #26282e);
    border: 0 !important;
    color: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.72);
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .ol-send-btn.is-ready {
    background-color: var(--gray-color-light, #3a3d44) !important;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%)) !important;
  }
  .ol-send-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  @media (hover: hover) {
    .ol-send-btn:hover:not(:disabled) {
      background-color: var(--gray-color-light, #3a3d44) !important;
      color: hsl(var(--white-color-hsl, 0, 0%, 100%)) !important;
    }
    .ol-send-btn.is-ready:hover:not(:disabled) {
      background-image: linear-gradient(hsla(var(--white-color-hsl, 0, 0%, 100%), 0.1), hsla(var(--white-color-hsl, 0, 0%, 100%), 0.1)) !important;
    }
  }

  /* Android Phone (:root.phone:not(.tv)) touch ergonomics, landscape/portrait safe areas, and chat breathing room */
  :global(:root.phone:not(.tv)) .ol-panel {
    padding-top: var(--safe-area-top, 0px);
    padding-right: var(--safe-area-right, 0px);
  }
  @media (max-width: 768px) and (orientation: portrait) {
    :global(:root.phone:not(.tv)) .ol-panel {
      padding-top: 0;
      padding-right: 0;
    }
    :global(:root.phone:not(.tv)) .ol-members {
      max-height: min(11rem, 24vh);
    }
  }
  @media (max-height: 500px) {
    .ol-members {
      max-height: min(10rem, 24vh);
    }
  }
  :global(:root.phone:not(.tv)) .ol-icon-btn {
    width: 40px;
    height: 40px;
  }
  :global(:root.phone:not(.tv)) .ol-icon-btn.ol-icon-sm {
    width: 36px;
    height: 36px;
  }
  :global(:root.phone:not(.tv)) .ol-small-btn {
    height: 36px;
    padding: 0 12px;
    font-size: 13px;
  }
  :global(:root.phone:not(.tv)) .ol-chat-form {
    padding: 10px 12px max(10px, var(--safe-area-bottom, 0px));
  }
  :global(:root.phone:not(.tv)) .ol-chat-input {
    height: 42px !important;
    min-height: 42px !important;
    font-size: 16px !important;
  }
  :global(:root.phone:not(.tv)) .ol-title {
    font-size: 15px;
  }
  :global(:root.phone:not(.tv)) .ol-sub,
  :global(:root.phone:not(.tv)) .ol-chip,
  :global(:root.phone:not(.tv)) .ol-msg-time,
  :global(:root.phone:not(.tv)) .ol-notice,
  :global(:root.phone:not(.tv)) .ol-status {
    font-size: 12px;
  }
  :global(:root.phone:not(.tv)) .ol-section-head,
  :global(:root.phone:not(.tv)) .ol-member-name,
  :global(:root.phone:not(.tv)) .ol-msg-author,
  :global(:root.phone:not(.tv)) .ol-msg-bubble,
  :global(:root.phone:not(.tv)) .ol-chat-empty,
  :global(:root.phone:not(.tv)) .ol-declined {
    font-size: 13.5px;
  }
  :global(:root.phone:not(.tv)) .ol-send-btn {
    width: 42px;
    height: 42px !important;
    min-height: 42px !important;
  }

  /* Native Android TV focus treatments for OnlineLobbyPanel controls. */
  :global(:root.tv) .ol-panel {
    padding-top: 0;
  }
  :global(:root.tv) .ol-icon-btn:focus,
  :global(:root.tv) .ol-small-btn:focus,
  :global(:root.tv) .ol-send-btn:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .ol-chat-input:focus {
    outline: none !important;
    background-color: rgba(255, 255, 255, 0.28) !important;
    border-color: transparent !important;
    color: #ffffff !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .ol-icon-btn.ol-icon-danger:focus {
    background: #e53953 !important;
    color: #ffffff !important;
  }
  :global(:root.tv) .ol-icon-btn:not(.ol-icon-danger):focus :global(svg),
  :global(:root.tv) .ol-send-btn:focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .ol-icon-btn.ol-icon-danger:focus :global(svg) {
    color: #ffffff !important;
  }
</style>
