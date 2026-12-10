<script>
  /**
   * Shared Watch Together UI (used by both Shiru desktop/Android and `anithing.moe`).
   *
   * Idle: one centred stage (title, Online lobby / Syncplay switch on desktop, one card) so a wide window shows it in the middle.
   * In a session: Shiru's page toolbar (title, mode tabs, session actions) over full-width framed panes, as on Library and Schedule.
   * Colors are the app's theme tokens; the primary action is the app's white button. Sizes use `--u` (0.1rem in the app, 1px on the web).
   */
  import { onDestroy, afterUpdate } from 'svelte'
  import {
    Link2,
    SendHorizontal,
    DoorOpen,
    ExternalLink,
    Download,
    TriangleAlert,
    Play,
    Plus
  } from 'lucide-svelte'
  import { typedLobbyCode } from '@/modules/lobbyAsks.js'
  import { humanTime } from '@/modules/humanDate.js'
  import {
    HOST_MARK,
    MAKE_HOST,
    NOT_DOWNLOADED_LINE,
    NOT_DOWNLOADED_BUTTON,
    FINDING_HOST
  } from '@/modules/lobbyHostWords.js'

  /** @type {import('@/modules/w2g/client.js').W2GCoreClient | null} */
  export let client = null
  /** `'app'` in Shiru desktop/Android; `'web'` on anithing.moe. @type {'app' | 'web'} */
  export let mode = 'app'
  /** Show the desktop-only Syncplay tab (Shiru desktop only). */
  export let showSyncplayTab = false
  /** Active mode in the top toolbar. @type {'online' | 'syncplay'} */
  export let activeKind = 'online'
  /** Whether a Syncplay room is currently connected (desktop only). */
  export let syncplayActive = false
  /** Optional top safe padding when rendered inside Electron's frameless titlebar. */
  export let topInset = 0
  /** Optional editable display name (used on web when not signed in). */
  export let nickname = ''
  export let nicknameLocked = false
  export let shiruDownloadUrl = 'https://github.com/4Lajf/Shiru'
  /** Optional `shiru://w2g/<code>` handoff link shown on web while in a lobby. */
  export let openInShiruUrl = ''

  /** @type {() => void} */
  export let onCreateLobby = () => {}
  /** @type {(code: string) => void} */
  export let onJoinLobby = () => {}
  /** @type {() => void} */
  export let onLeaveLobby = () => {}
  /** @type {() => void} */
  export let onCopyInvite = () => {}
  /** @type {(() => void) | null} */
  export let onOpenPlayer = null
  /** @type {((user: any) => void) | null} */
  export let onOpenProfile = null
  /** @type {((name: string) => void) | null} */
  export let onNicknameChange = null

  const KINDS = [
    { id: 'online', label: 'Online lobby' },
    { id: 'syncplay', label: 'Syncplay' }
  ]

  function isLive (id, online, syncplay) {
    return (id === 'online' && online) || (id === 'syncplay' && syncplay)
  }

  function isTVMode () {
    return typeof document !== 'undefined' && document.documentElement?.classList?.contains('tv')
  }

  /** Horizontal tablist keyboard navigation matching Library StatusTabs (Left/Right/Home/End; skipped on TV). */
  function onKindKey (e, index) {
    if (isTVMode()) return
    let nextIndex = -1
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % visibleKinds.length
    else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + visibleKinds.length) % visibleKinds.length
    else if (e.key === 'Home') nextIndex = 0
    else if (e.key === 'End') nextIndex = visibleKinds.length - 1
    if (nextIndex < 0) return
    e.preventDefault()
    e.stopPropagation()
    activeKind = visibleKinds[nextIndex].id
    e.currentTarget.parentElement?.querySelectorAll('[role="tab"]')?.[nextIndex]?.focus()
  }

  function markLobbyMembers () {
    if (typeof document === 'undefined' || mode !== 'app') return {}
    const rootClasses = document.documentElement?.classList
    // On Android Phone the active lobby stacks into a single column at all widths, so never shift toasts left.
    if (rootClasses?.contains('phone') && !rootClasses?.contains('tv')) return {}
    document.body.classList.add('has-lobby-members')
    return {
      destroy () {
        if (!document.querySelector('.wt-active-members-pane, .lobby-members')) {
          document.body.classList.remove('has-lobby-members')
        }
      }
    }
  }

  $: visibleKinds = showSyncplayTab ? KINDS : [KINDS[0]]
  $: activeOnline = !!client
  $: viewingActiveOnline = activeKind === 'online' && activeOnline
  $: viewingActiveSyncplay = showSyncplayTab && activeKind === 'syncplay' && syncplayActive
  $: viewingActiveSession = viewingActiveOnline || viewingActiveSyncplay

  // --- Join input ---
  let joinText = ''
  let joinError = ''
  /** @type {HTMLInputElement | null} */
  let joinInputEl = null

  function onJoinTextChange (value) {
    joinError = ''
    if (!value) return
    const match = typedLobbyCode(value)
    if (!match) return
    joinText = ''
    onJoinLobby(match)
  }

  function submitJoin () {
    const raw = String(joinText || '').trim()
    if (!raw) {
      joinError = 'Enter a lobby code or invite link.'
      joinInputEl?.focus()
      return
    }
    const match = typedLobbyCode(raw)
    if (!match) {
      joinError = 'That does not look like a valid lobby code or invite link.'
      joinInputEl?.focus()
      return
    }
    joinError = ''
    joinText = ''
    onJoinLobby(match)
  }

  // Track only `joinText` (never `joinError`) so setting an inline error on a non-empty invalid submit never clears itself.
  $: onJoinTextChange(joinText)

  // --- Active lobby subscriptions ---
  $: peersStore = client?.peers
  $: messagesStore = client?.messages
  $: declinedStore = client?.declinedPick
  $: transportStore = client?.transport
  $: peers = peersStore ? $peersStore : {}
  $: messages = messagesStore ? $messagesStore : []
  $: declined = declinedStore ? $declinedStore : null
  $: transportMode = transportStore ? $transportStore : 'connecting'
  $: peerEntries = Object.entries(peers)
  $: peerCount = peerEntries.length
  $: transportLabel = transportMode === 'p2p'
    ? 'Peer-to-peer fallback'
    : transportMode === 'connecting'
      ? 'Connecting…'
      : 'Connected'
  let hostChanges = 0
  $: sessionHeading = (hostChanges >= 0 && client?.isHost)
    ? (transportMode === 'connecting' ? 'Starting lobby…' : 'You are hosting this lobby')
    : (transportMode === 'connecting' ? 'Joining lobby…' : 'Connected to Watch Together')
  /** @type {any} */
  let listening = null
  const hostChanged = () => { hostChanges++ }
  function listenTo (nextClient) {
    if (nextClient === listening) return
    for (const type of ['host', 'members', 'reach']) listening?.removeEventListener?.(type, hostChanged)
    if (mode === 'web') listening?.shownInPage?.(false)
    listening = nextClient
    for (const type of ['host', 'members', 'reach']) listening?.addEventListener?.(type, hostChanged)
    hostChanges++
  }
  $: listenTo(client)
  // Only suppress toast notices when this page actually renders the chat/notice stream (web mode).
  $: if (mode === 'web') listening?.shownInPage?.(viewingActiveOnline)
  onDestroy(() => listenTo(null))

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
    for (const { message, user, memberId, type, date } of list.slice(-50)) {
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

  const TRUSTED_AVATAR_HOSTS = new Set(['s4.anilist.co', 'anilist.co', 'cdn.myanimelist.net', 'api-cdn.myanimelist.net', 'myanimelist.net'])
  function sanitizeAvatarUrl (raw) {
    if (typeof raw !== 'string') return ''
    const trimmed = raw.trim()
    if (!trimmed) return ''
    if (/^\.\/[A-Za-z0-9._/-]+$/.test(trimmed)) return trimmed
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol !== 'https:') return ''
      const host = parsed.hostname.toLowerCase()
      if (TRUSTED_AVATAR_HOSTS.has(host) || host.endsWith('.anilist.co') || host.endsWith('.myanimelist.net')) {
        return parsed.href
      }
    } catch {}
    return ''
  }

  function avatarUrl (user) {
    return sanitizeAvatarUrl(user?.avatar?.medium) || sanitizeAvatarUrl(user?.picture) || ''
  }

  function profileClick (user) {
    if (!user?.name) return
    if (typeof onOpenProfile === 'function') {
      onOpenProfile(user)
      return
    }
    if (typeof document !== 'undefined' && document.documentElement?.classList?.contains('tv')) return
    const url = (user?.avatar?.medium ? 'https://anilist.co/user/' : 'https://myanimelist.net/profile/') + encodeURIComponent(user.saidName ?? user.name)
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  let draft = ''
  /** @type {HTMLDivElement | null} */
  let chatLogEl = null
  /** @type {HTMLTextAreaElement | null} */
  let chatInputEl = null
  let lastScrolledCount = 0

  function onClientChange (nextClient) {
    lastScrolledCount = 0
    if (nextClient) joinError = ''
  }
  $: onClientChange(client)

  afterUpdate(() => {
    if (chatLogEl && messages.length !== lastScrolledCount) {
      lastScrolledCount = messages.length
      chatLogEl.scrollTop = chatLogEl.scrollHeight
    }
  })

  function resizeDraft () {
    if (!chatInputEl) return
    chatInputEl.style.height = 'auto'
    chatInputEl.style.height = `${Math.min(chatInputEl.scrollHeight, 96)}px`
  }

  function sendMessage () {
    const text = draft.trim()
    if (!text || !client) return
    client.message(text)
    draft = ''
    if (chatInputEl) chatInputEl.style.height = ''
  }
  function onDraftKey (e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }
</script>

<div class='wt-root' class:wt-web={mode === 'web'} style={topInset ? `padding-top: ${topInset}px;` : ''}>
  <!-- In a session: one page toolbar matching Library and Schedule (title, mode tabs, session actions). Idle: a centred stage below. -->
  {#if viewingActiveSession}
  <div class='wt-toolbar'>
    <h2 class='wt-title'>Watch Together</h2>
    {#if showSyncplayTab}
      <div class='wt-tabs' role='tablist' aria-label='Watch Together mode' data-dpad-tabs>
        {#each visibleKinds as item, index (item.id)}
          {@const live = isLive(item.id, activeOnline, syncplayActive)}
          <button
            type='button'
            id='wt-tab-{item.id}'
            role='tab'
            class='form-control control pointer text-nowrap wt-tab'
            class:bg-dark-very-light={activeKind !== item.id}
            class:active={activeKind === item.id}
            aria-selected={activeKind === item.id}
            aria-controls={activeKind === item.id ? `wt-panel-${item.id}` : undefined}
            aria-label={live ? `${item.label}, active session` : undefined}
            title={live ? 'Active session' : undefined}
            data-dpad-active={activeKind === item.id ? '' : undefined}
            tabindex={isTVMode() || activeKind === item.id ? 0 : -1}
            on:click={() => { activeKind = item.id }}
            on:keydown={(e) => onKindKey(e, index)}
          >
            {#if live}
              <span class='wt-live-dot' aria-hidden='true'></span>
            {/if}
            <span>{item.label}</span>
          </button>
        {/each}
      </div>
    {/if}

    {#if viewingActiveOnline}
      {#if mode === 'web'}
        <div class='wt-room-meta'>
          <span
            class='wt-status-inline'
            class:is-connected={transportMode === 'server'}
            class:is-warn={transportMode !== 'server'}
          >
            <span class='wt-live-dot' class:is-connecting={transportMode !== 'server'} aria-hidden='true'></span>
            <span>{transportLabel}</span>
          </span>
          <span class='wt-muted wt-nowrap wt-tabular'>{peerCount} {peerCount === 1 ? 'member' : 'members'}</span>
        </div>
      {/if}
      <div class='wt-tool-group' class:wt-tool-right={mode === 'app'}>
        <button type='button' class='form-control control pointer bg-dark-very-light wt-tool-btn' on:click={onCopyInvite}>
          <Link2 size='1.15em' /><span>Copy invite</span>
        </button>
        {#if mode === 'web' && openInShiruUrl}
          <a class='form-control control pointer bg-dark-very-light wt-tool-btn' href={openInShiruUrl}>
            <ExternalLink size='1.15em' /><span>Open in Shiru</span>
          </a>
        {/if}
        <button type='button' class='form-control control pointer bg-dark-very-light wt-tool-btn wt-leave-btn' on:click={onLeaveLobby}>
          <DoorOpen size='1.15em' /><span>Leave</span>
        </button>
      </div>
    {:else if viewingActiveSyncplay && $$slots['syncplay-actions']}
      <div class='wt-tool-group wt-tool-right'>
        <slot name='syncplay-actions' />
      </div>
    {/if}
  </div>
  {/if}

  {#if viewingActiveOnline}
    <div
      id={showSyncplayTab ? 'wt-panel-online' : undefined}
      role={showSyncplayTab ? 'tabpanel' : undefined}
      aria-labelledby={showSyncplayTab ? 'wt-tab-online' : undefined}
      class='wt-content'
      class:wt-active-content={mode === 'app'}
      class:wt-room={mode === 'web'}
    >
      {#if mode === 'web' && $$slots['web-stage']}
        <div class='wt-web-stage'>
          <slot name='web-stage' />
        </div>
      {/if}

      <div class={mode === 'app' ? 'wt-active-grid' : 'wt-room-split'}>
        {#if mode === 'app'}
          <section class='wt-frame wt-session-pane' aria-label='Active lobby'>
            <div class='wt-pane-head wt-pane-head-split'>
              <span>Session</span>
              <span
                class='wt-status-inline'
                class:is-connected={transportMode === 'server'}
                class:is-warn={transportMode !== 'server'}
              >
                <span class='wt-live-dot' class:is-connecting={transportMode !== 'server'} aria-hidden='true'></span>
                <span>{transportLabel}</span>
              </span>
            </div>
            <div class='wt-session-body'>
              <h3 class='wt-session-title'>{sessionHeading}</h3>
              <p class='wt-session-sub wt-muted'>Chat and playback controls are in the player.</p>
              {#if typeof onOpenPlayer === 'function'}
                <div class='wt-session-cta'>
                  <button type='button' class='btn btn-secondary wt-cta wt-primary-btn' on:click={onOpenPlayer}>
                    <Play size='1.1em' /><span>Open player</span>
                  </button>
                </div>
              {/if}
              {#if declined}
                <div class='wt-declined' role='status'>
                  <span>{NOT_DOWNLOADED_LINE}{declined.name ? ` ${declined.name}` : ''}</span>
                  <button type='button' class='form-control control pointer bg-dark-very-light wt-tool-btn wt-sm' on:click={() => client?.downloadDeclined()}>{NOT_DOWNLOADED_BUTTON}</button>
                </div>
              {/if}
            </div>
          </section>
        {:else}
          <section class='wt-frame wt-chat-pane' aria-label='Lobby chat'>
            <div class='wt-pane-head'><span>Chat</span></div>
            <div class='wt-chat-log' bind:this={chatLogEl}>
              {#if !messages.length}
                <div class='wt-chat-empty wt-muted'>No messages yet.</div>
              {/if}
              {#each groupMessages(messages) as group, groupIndex (groupIndex)}
                {#if group.type === 'notice'}
                  {#each group.messages as line, lineIndex (lineIndex)}
                    <div class='wt-notice wt-muted' role='status'>{line}</div>
                  {/each}
                {:else}
                  <div class='wt-msg' class:outgoing={group.type === 'outgoing'}>
                    {#if avatarUrl(group.user)}
                      <img class='wt-avatar' src={avatarUrl(group.user)} alt='' />
                    {:else}
                      <span class='wt-avatar wt-avatar-fallback'>{initials(group.user)}</span>
                    {/if}
                    <div class='wt-msg-col'>
                      <div class='wt-msg-head'>
                        <span class='wt-msg-author'>{group.user?.name || 'Anonymous'}</span>
                        <span class='wt-msg-time wt-muted wt-tabular'>{humanTime(group.date)}</span>
                      </div>
                      {#each group.messages as text, textIndex (textIndex)}
                        <div class='wt-msg-bubble'>{text}</div>
                      {/each}
                    </div>
                  </div>
                {/if}
              {/each}
              {#if declined}
                <div class='wt-declined' role='status'>
                  <span>{NOT_DOWNLOADED_LINE}{declined.name ? ` ${declined.name}` : ''}</span>
                  <button type='button' class='form-control control pointer bg-dark-very-light wt-tool-btn wt-sm' on:click={() => client?.downloadDeclined()}>{NOT_DOWNLOADED_BUTTON}</button>
                </div>
              {/if}
            </div>
            <div class='wt-chat-bar'>
              <textarea
                bind:this={chatInputEl}
                bind:value={draft}
                class='form-control wt-chat-input'
                aria-label='Message lobby'
                rows='1'
                maxlength='2048'
                autocomplete='off'
                placeholder='Send a message…'
                on:input={resizeDraft}
                on:keydown={onDraftKey}
              />
              <button
                type='button'
                class='form-control control pointer bg-dark-very-light wt-send-btn'
                class:is-ready={!!draft.trim()}
                title='Send'
                aria-label='Send'
                disabled={!draft.trim()}
                on:click={sendMessage}
              >
                <SendHorizontal size='1.1em' />
              </button>
            </div>
          </section>
        {/if}

        <aside
          use:markLobbyMembers
          class='wt-frame wt-members-pane'
          class:lobby-members={mode === 'app'}
          class:wt-active-members-pane={mode === 'app'}
          aria-label='Lobby members'
        >
          <div class='wt-pane-head'>
            <span>Members</span>
            <span class='wt-count wt-tabular'>{peerCount}</span>
          </div>
          {#if noHostKnown(hostChanges)}
            <div class='wt-members-status wt-muted' role='status'>{FINDING_HOST}</div>
          {/if}
          <div class='wt-members-list'>
            {#each peerEntries as [peerId, { user }] (peerId)}
              <div class='wt-member'>
                {#if avatarUrl(user)}
                  <img class='wt-avatar' src={avatarUrl(user)} alt='' />
                {:else}
                  <span class='wt-avatar wt-avatar-fallback'>{initials(user)}</span>
                {/if}
                <div class='wt-member-info'>
                  <span class='wt-member-name'>{user?.name || 'Anonymous'}</span>
                  {#if isHost(peerId, hostChanges)}
                    <span class='wt-chip'>{HOST_MARK}</span>
                  {/if}
                </div>
                <div class='wt-member-actions'>
                  {#if canMakeHost(peerId, hostChanges)}
                    <button type='button' class='form-control control pointer bg-dark-very-light wt-tool-btn wt-sm' on:click={() => client?.makeHost(client.memberIdOf(peerId))}>{MAKE_HOST}</button>
                  {/if}
                  {#if user?.name && (user?.avatar?.medium || user?.picture)}
                    <button type='button' class='form-control control pointer bg-dark-very-light wt-icon-btn' title='Open profile' aria-label='Open profile' on:click={() => profileClick(user)}>
                      <ExternalLink size='1.05em' />
                    </button>
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        </aside>
      </div>
    </div>
  {:else if viewingActiveSyncplay}
    <div
      id='wt-panel-syncplay'
      role='tabpanel'
      aria-labelledby='wt-tab-syncplay'
      class='wt-syncplay-full'
    >
      <slot name='syncplay' />
    </div>
  {:else}
    <div class='wt-landing'>
      <div class='wt-stage'>
        <header class='wt-stage-head'>
          <h2 class='wt-title wt-stage-title'>Watch Together</h2>
          {#if showSyncplayTab}
            <div class='wt-segment' role='tablist' aria-label='Watch Together mode' data-dpad-tabs>
              {#each visibleKinds as item, index (item.id)}
                {@const live = isLive(item.id, activeOnline, syncplayActive)}
                <button
                  type='button'
                  id='wt-tab-{item.id}'
                  role='tab'
                  class='wt-segment-btn'
                  class:active={activeKind === item.id}
                  aria-selected={activeKind === item.id}
                  aria-controls={activeKind === item.id ? `wt-panel-${item.id}` : undefined}
                  aria-label={live ? `${item.label}, active session` : undefined}
                  title={live ? 'Active session' : undefined}
                  data-dpad-active={activeKind === item.id ? '' : undefined}
                  tabindex={isTVMode() || activeKind === item.id ? 0 : -1}
                  on:click={() => { activeKind = item.id }}
                  on:keydown={(e) => onKindKey(e, index)}
                >
                  {#if live}
                    <span class='wt-live-dot' aria-hidden='true'></span>
                  {/if}
                  <span>{item.label}</span>
                </button>
              {/each}
            </div>
          {/if}
        </header>

        <div
          id={showSyncplayTab ? `wt-panel-${activeKind}` : undefined}
          role={showSyncplayTab ? 'tabpanel' : undefined}
          aria-labelledby={showSyncplayTab ? `wt-tab-${activeKind}` : undefined}
          class='wt-panel'
        >
          {#if !showSyncplayTab || activeKind === 'online'}
            <section class='wt-frame wt-card' aria-label='Online lobby'>
              {#if mode === 'web' && !nicknameLocked}
                <div class='wt-field'>
                  <label class='wt-field-label' for='wt-web-nick'>Display name</label>
                  <input
                    id='wt-web-nick'
                    type='text'
                    class='form-control wt-input'
                    maxlength='32'
                    placeholder='Optional'
                    value={nickname}
                    on:input={(e) => onNicknameChange?.(e.currentTarget.value)}
                  />
                </div>
              {/if}

              <button type='button' data-initial-focus class='btn btn-secondary wt-cta wt-primary-btn wt-full-btn' on:click={onCreateLobby}>
                <Plus size='1.2em' strokeWidth='2.4' /><span>Create lobby</span>
              </button>

              <div class='wt-or' aria-hidden='true'><span>or</span></div>

              <form class='wt-join' on:submit|preventDefault={submitJoin} novalidate>
                <div class='wt-join-row'>
                  <input
                    id='wt-join'
                    bind:this={joinInputEl}
                    type='text'
                    class='form-control wt-input'
                    class:is-invalid={!!joinError}
                    autocomplete='off'
                    spellcheck='false'
                    aria-label='Lobby code or invite link'
                    aria-invalid={joinError ? 'true' : undefined}
                    aria-describedby={joinError ? 'wt-join-error' : undefined}
                    bind:value={joinText}
                    placeholder='Lobby code or invite link'
                  />
                  <button
                    type='submit'
                    class='form-control control pointer bg-dark-very-light wt-join-submit'
                    class:is-ready={!!joinText.trim()}
                  >Join</button>
                </div>
                {#if joinError}
                  <div id='wt-join-error' class='wt-field-error' role='alert'>{joinError}</div>
                {/if}
              </form>
            </section>

            <div class='wt-foot'>
              <span class='wt-foot-note wt-muted'>
                <TriangleAlert size='1.15em' strokeWidth='2' class='wt-warn-icon' aria-hidden='true' />
                <span>Online lobbies are experimental.</span>
              </span>
              {#if mode === 'web' && !showSyncplayTab}
                <a class='wt-foot-link' href={shiruDownloadUrl} target='_blank' rel='noopener noreferrer'>
                  <Download size='1.1em' /><span>Stream and download together in Shiru</span>
                </a>
              {/if}
            </div>
          {:else}
            <slot name='syncplay' />
          {/if}
        </div>
      </div>
    </div>
  {/if}
</div>

<style>
  /* `--u` is one design unit: 0.1rem in the app, 1px on the web (`anithing.moe`). Colors are Shiru's theme tokens (Dark and AMOLED),
     with literal fallbacks for the standalone web page where the app stylesheet is not loaded. */
  .wt-root {
    --u: 0.1rem;
    --wt-canvas: var(--dark-color, #17191c);
    --wt-surface: var(--dark-color-light, #202327);
    --wt-control-bg: var(--dark-color-very-light, #26282e);
    --wt-control-active: var(--gray-color-light, #3a3d44);
    --wt-line: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08);
    --wt-line-strong: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.14);
    --wt-line-focus: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.3);
    --wt-line-soft: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.05);
    --wt-ink: hsl(var(--white-color-hsl, 0, 0%, 100%));
    --wt-ink-soft: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.84);
    --wt-muted: var(--dm-muted-text-color, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.62));
    /* Shiru's primary call to action: the theme's white with dark ink (FullBanner, setup modals), never a blue fill. */
    --wt-cta-bg: hsl(var(--white-color-hsl, 0, 0%, 100%));
    --wt-cta-bg-hover: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.86);
    --wt-cta-ink: var(--dark-color, #17191c);
    --wt-live: var(--completed-color, #67d453);
    --wt-warn: var(--warning-color, #d4b017);
    --wt-danger-ink: var(--danger-ink, hsl(352, 90%, 76%));
    --wt-radius: var(--base-border-radius, 0.4rem);
    --wt-control-h: max(var(--input-height, 0px), calc(var(--u) * 40));
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
    color: var(--wt-ink);
    font-size: calc(var(--u) * 14);
    white-space: normal;
  }
  .wt-root.wt-web {
    --u: 1px;
    --wt-radius: 4px;
    --wt-control-h: 40px;
    height: auto;
    min-height: 60vh;
  }
  .wt-muted { color: var(--wt-muted); }
  .wt-nowrap { white-space: nowrap; }
  .wt-tabular { font-variant-numeric: tabular-nums; }

  /* Standalone web base fallbacks wrapped in :where() so component classes always win by cascade. */
  .wt-web :global(:where(input.form-control, textarea.form-control)) {
    padding: 0 12px;
    border: 1px solid var(--wt-line-strong);
    border-radius: var(--wt-radius);
    background: var(--wt-canvas);
    color: var(--wt-ink);
    font: inherit;
    font-size: 14px;
    outline: none;
  }
  .wt-web :global(:where(input.form-control)) {
    height: 40px;
  }
  .wt-web :global(:where(input.form-control, textarea.form-control):focus) {
    border-color: var(--wt-line-focus);
  }
  .wt-web :global(:where(button.form-control, a.form-control)) {
    border: 1px solid transparent;
    border-radius: var(--wt-radius);
    background: var(--wt-control-bg);
    color: var(--wt-ink);
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    outline: none;
  }
  .wt-web :global(:where(button.form-control, a.form-control):hover:not(:disabled)) {
    background: var(--wt-control-active);
  }
  .wt-web :global(:where(button.form-control):disabled) {
    opacity: 0.45;
    cursor: default;
  }
  .wt-web :global(:where(.btn)) {
    border: 0;
    font: inherit;
    cursor: pointer;
    outline: none;
  }
  .wt-web :global(:focus-visible:not(input):not(textarea):not(select):not([tabindex='-1'])) {
    box-shadow: inset 0 0 0 2px var(--wt-line-focus);
  }

  /* Primary call to action (Create lobby, Open player): white surface, dark ink. */
  .wt-cta {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: calc(var(--u) * 7);
    width: auto;
    height: var(--wt-control-h);
    padding: 0 calc(var(--u) * 20);
    border: 0 !important;
    border-radius: var(--wt-radius);
    background: var(--wt-cta-bg) !important;
    color: var(--wt-cta-ink) !important;
    font-size: calc(var(--u) * 14);
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    text-decoration: none;
    box-shadow: none;
    cursor: pointer;
    transition: background-color 0.14s ease, opacity 0.14s ease;
  }
  .wt-cta :global(svg) { color: inherit; }
  .wt-cta:disabled { opacity: 0.5; cursor: default; }
  @media (hover: hover) {
    .wt-cta:hover:not(:disabled) {
      background: var(--wt-cta-bg-hover) !important;
    }
  }
  :global(:root:not(.tv):not(.phone)) .wt-cta:focus-visible,
  .wt-web .wt-cta:focus-visible {
    box-shadow: 0 0 0 calc(var(--u) * 2) var(--wt-surface), 0 0 0 calc(var(--u) * 4) var(--wt-ink-soft) !important;
  }
  .wt-full-btn { width: 100%; }

  /* Session toolbar matching LibraryPage and WeekSchedulePage. */
  .wt-toolbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: calc(var(--u) * 8) calc(var(--u) * 16);
    width: 100%;
    padding: 0 calc(var(--u) * 20) calc(var(--u) * 10);
    flex-shrink: 0;
    min-width: 0;
  }
  .wt-web .wt-toolbar {
    max-width: calc(var(--u) * 1120);
    margin: 0 auto;
    padding-left: 0;
    padding-right: 0;
  }
  .wt-title {
    margin: 0;
    font-size: calc(var(--u) * 24);
    font-weight: 600;
    line-height: 1.2;
    color: var(--wt-ink);
    flex-shrink: 0;
    white-space: nowrap;
  }

  /* Toolbar mode tabs matching Library StatusTabs (.status-tab) and WeekSchedulePage (.mode-tab). */
  .wt-tabs {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: calc(var(--u) * 4);
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .wt-tabs::-webkit-scrollbar { display: none; }
  .wt-tab {
    display: inline-flex;
    align-items: center;
    gap: calc(var(--u) * 7);
    width: auto;
    height: var(--button-height, calc(var(--u) * 32));
    flex-shrink: 0;
    padding: 0 calc(var(--u) * 14);
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .wt-tab.active {
    background: var(--wt-control-active) !important;
    color: var(--wt-ink);
  }
  .wt-live-dot {
    display: inline-block;
    width: calc(var(--u) * 7);
    height: calc(var(--u) * 7);
    border-radius: 50%;
    background: var(--wt-live);
    flex-shrink: 0;
  }
  .wt-live-dot.is-connecting {
    background: var(--wt-warn);
  }

  .wt-room-meta {
    margin-left: auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 10);
  }
  .wt-tool-group {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    max-width: 100%;
    gap: calc(var(--u) * 8);
    flex-shrink: 0;
  }
  .wt-tool-right {
    margin-left: auto;
  }
  .wt-tool-btn,
  .wt-toolbar :global(.wt-tool-btn) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: calc(var(--u) * 6);
    width: auto;
    height: var(--button-height, calc(var(--u) * 32));
    flex-shrink: 0;
    padding: 0 calc(var(--u) * 14);
    font-size: calc(var(--u) * 13);
    font-weight: 500;
    white-space: nowrap;
    text-decoration: none;
    transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
  }
  .wt-toolbar :global(.wt-tool-btn.is-active) {
    background: var(--wt-control-active) !important;
    color: var(--wt-ink) !important;
  }
  .wt-toolbar :global(.wt-tool-btn:disabled) {
    opacity: 0.45;
    cursor: default;
  }
  .wt-tool-btn.wt-sm {
    height: calc(var(--u) * 28);
    padding: 0 calc(var(--u) * 10);
    font-size: calc(var(--u) * 12);
  }
  .wt-icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: calc(var(--u) * 28);
    height: calc(var(--u) * 28);
    padding: 0;
    flex-shrink: 0;
    transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
  }
  /* Outline-less secondary buttons matching Shiru's global button style (Dark and AMOLED). */
  .wt-frame .wt-tool-btn,
  .wt-frame .wt-icon-btn,
  .wt-join-submit,
  .wt-send-btn {
    border: 0 !important;
  }

  /* Shared content frame and pane header matching LibraryPage / SyncplayPage. */
  .wt-frame {
    background: var(--wt-surface);
    border: calc(var(--u) * 1) solid var(--wt-line);
    border-radius: var(--wt-radius);
    min-width: 0;
    flex-shrink: 0;
  }
  .wt-pane-head {
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 8);
    padding: calc(var(--u) * 10) calc(var(--u) * 16);
    font-size: calc(var(--u) * 13);
    font-weight: 600;
    color: var(--wt-ink-soft);
    background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.025);
    border-bottom: calc(var(--u) * 1) solid var(--wt-line);
    min-width: 0;
  }
  .wt-pane-head-split {
    justify-content: space-between;
  }
  .wt-count {
    font-size: calc(var(--u) * 12);
    color: var(--wt-muted);
  }
  .wt-status-inline {
    display: inline-flex;
    align-items: center;
    gap: calc(var(--u) * 6);
    font-size: calc(var(--u) * 12);
    font-weight: 600;
    color: var(--wt-muted);
    white-space: nowrap;
  }
  .wt-status-inline.is-connected {
    color: var(--wt-live);
  }
  .wt-status-inline.is-warn {
    color: var(--wt-warn);
  }

  /* Idle stage: title, mode switch and one card, centred horizontally and set a fixed share down the page, so the title and the
     switch stay put when the two modes' cards differ in height; a short window scrolls from the top. */
  .wt-landing {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow-x: hidden;
    overflow-y: auto;
    padding: clamp(calc(var(--u) * 24), 18vh, calc(var(--u) * 220)) calc(var(--u) * 20) calc(var(--u) * 64);
  }
  .wt-stage {
    margin: 0 auto;
    width: 100%;
    max-width: calc(var(--u) * 540);
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 20);
    flex-shrink: 0;
  }
  .wt-web .wt-landing {
    flex: none;
    overflow: visible;
    padding: calc(var(--u) * 40) 0 calc(var(--u) * 32);
  }
  .wt-web .wt-stage { margin: 0 auto; }
  .wt-stage-head {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: calc(var(--u) * 16);
    text-align: center;
  }
  .wt-stage-title {
    font-size: calc(var(--u) * 30);
    font-weight: 700;
    letter-spacing: -0.01em;
  }
  .wt-panel {
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 12);
    min-width: 0;
  }
  .wt-panel > :global(*) { width: 100%; }

  /* Mode switch: one recessed track, two equal segments; the picked one is lifted to Shiru's gray control surface. */
  .wt-segment {
    display: inline-grid;
    grid-auto-columns: minmax(0, 1fr);
    grid-auto-flow: column;
    gap: calc(var(--u) * 3);
    padding: calc(var(--u) * 3);
    border-radius: calc(var(--wt-radius) + var(--u) * 3);
    background: var(--wt-surface);
    border: 0;
  }
  .wt-segment-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: calc(var(--u) * 7);
    min-width: calc(var(--u) * 150);
    height: calc(var(--u) * 34);
    margin: 0;
    padding: 0 calc(var(--u) * 16);
    border: 0;
    border-radius: var(--wt-radius);
    background: transparent;
    color: var(--wt-muted);
    font: inherit;
    font-size: calc(var(--u) * 13.5);
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
    outline: none;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .wt-segment-btn.active {
    background: var(--wt-control-active);
    color: var(--wt-ink);
  }
  @media (hover: hover) {
    .wt-segment-btn:not(.active):hover {
      background: var(--wt-control-bg);
      color: var(--wt-ink);
    }
  }
  .wt-segment-btn:focus-visible {
    box-shadow: inset 0 0 0 calc(var(--u) * 2) var(--wt-line-focus);
  }

  /* The Online lobby card: white Create, a quiet "or", then the code field and Join. */
  .wt-card {
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 14);
    padding: calc(var(--u) * 24);
  }
  .wt-field {
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 6);
  }
  .wt-field-label {
    font-size: calc(var(--u) * 12);
    font-weight: 600;
    color: var(--wt-muted);
  }
  .wt-or {
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 12);
    color: var(--wt-muted);
    font-size: calc(var(--u) * 12);
    font-weight: 600;
  }
  .wt-or::before,
  .wt-or::after {
    content: '';
    flex: 1;
    height: calc(var(--u) * 1);
    background: var(--wt-line);
  }
  .wt-join {
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 8);
    margin: 0;
  }
  .wt-join-row {
    display: flex;
    align-items: stretch;
    gap: calc(var(--u) * 8);
    width: 100%;
  }
  .wt-input {
    flex: 1 1 auto;
    width: 100%;
    min-width: 0;
    height: var(--wt-control-h);
    padding: 0 calc(var(--u) * 12);
    font-size: calc(var(--u) * 14);
    border-radius: var(--wt-radius);
  }
  /* Recessed input set into the card surface (same contrast schema as Settings cards). */
  .wt-root:not(.wt-web) .wt-input {
    background-color: var(--wt-canvas) !important;
    border: calc(var(--u) * 1) solid var(--wt-line-strong) !important;
    color: var(--wt-ink);
    transition: border-color 0.14s ease;
  }
  .wt-root:not(.wt-web) .wt-input:focus {
    border-color: var(--wt-line-focus) !important;
  }
  .wt-root:not(.wt-web) .wt-input.is-invalid,
  .wt-web .wt-input.is-invalid {
    border-color: var(--danger-color-light, #e53953) !important;
  }
  .wt-join-submit {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: auto;
    min-width: calc(var(--u) * 76);
    height: var(--wt-control-h);
    padding: 0 calc(var(--u) * 18);
    font-size: calc(var(--u) * 13.5);
    font-weight: 600;
    border-radius: var(--wt-radius);
    flex-shrink: 0;
    color: var(--wt-ink-soft);
    transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
  }
  .wt-join-submit.is-ready {
    background: var(--wt-control-active) !important;
    color: var(--wt-ink);
  }
  .wt-field-error {
    font-size: calc(var(--u) * 12);
    line-height: 1.35;
    color: var(--wt-danger-ink);
  }
  .wt-primary-btn {
    text-decoration: none;
  }

  /* One short line under the card. */
  .wt-foot {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: calc(var(--u) * 6) calc(var(--u) * 18);
    font-size: calc(var(--u) * 12.5);
    line-height: 1.4;
  }
  .wt-foot-note,
  .wt-foot-link {
    display: inline-flex;
    align-items: center;
    gap: calc(var(--u) * 7);
  }
  .wt-foot :global(.wt-warn-icon) {
    color: var(--wt-warn);
    flex-shrink: 0;
  }
  .wt-foot-link {
    color: var(--wt-ink-soft);
    font-weight: 600;
    text-decoration: none;
    border-radius: var(--wt-radius);
  }
  .wt-foot-link:hover { color: var(--wt-ink); }

  /* Active Online Lobby workspace: full-width in app mode so the 35rem right member column matches shiru.css's `right: 39rem` toast offset; 1120px centered on web. */
  .wt-content {
    flex: 1;
    min-height: 0;
    width: 100%;
    max-width: calc(var(--u) * 1120);
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 16);
    padding: 0 calc(var(--u) * 20) calc(var(--u) * 24);
    overflow-x: hidden;
  }
  .wt-active-content {
    max-width: none;
    margin: 0;
    overflow-y: auto;
  }
  .wt-room { overflow: hidden; }
  .wt-web .wt-content { padding: calc(var(--u) * 8) 0 calc(var(--u) * 24); overflow: visible; }

  .wt-active-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) calc(var(--u) * 350);
    gap: calc(var(--u) * 16);
    align-items: start;
  }
  .wt-session-pane {
    overflow: hidden;
  }
  .wt-session-body {
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 10);
    padding: calc(var(--u) * 22) calc(var(--u) * 20);
  }
  .wt-session-title {
    margin: 0;
    font-size: calc(var(--u) * 18);
    font-weight: 600;
    line-height: 1.25;
    color: var(--wt-ink);
  }
  .wt-session-sub {
    margin: 0;
    font-size: calc(var(--u) * 13.5);
    line-height: 1.45;
  }
  .wt-session-cta {
    display: flex;
    align-items: center;
    padding-top: calc(var(--u) * 8);
  }
  .wt-session-cta .wt-cta {
    min-width: calc(var(--u) * 180);
  }
  .wt-active-members-pane {
    width: auto !important;
    min-width: 0 !important;
    max-height: calc(var(--u) * 480);
  }

  /* Open lobby split (web mode): chat and members side by side. */
  .wt-web-stage { flex-shrink: 0; }
  .wt-room-split {
    flex: 1;
    min-height: 0;
    display: flex;
    gap: calc(var(--u) * 16);
  }
  .wt-web .wt-room-split { min-height: 420px; }
  .wt-chat-pane,
  .wt-members-pane {
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
    flex-shrink: 1;
  }
  .wt-chat-pane { flex: 1; }
  .wt-members-pane { width: min(38%, calc(var(--u) * 340)); min-width: calc(var(--u) * 240); }

  .wt-chat-log {
    flex: 1;
    min-height: calc(var(--u) * 180);
    overflow-y: auto;
    padding: calc(var(--u) * 14) calc(var(--u) * 16);
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 10);
  }
  .wt-chat-empty {
    margin: auto;
    text-align: center;
    font-size: calc(var(--u) * 13);
    max-width: calc(var(--u) * 320);
  }
  .wt-notice {
    text-align: center;
    font-size: calc(var(--u) * 12);
    padding: calc(var(--u) * 2) calc(var(--u) * 8);
  }
  .wt-msg {
    display: flex;
    align-items: flex-end;
    gap: calc(var(--u) * 10);
  }
  .wt-msg.outgoing { flex-direction: row-reverse; }
  .wt-msg-col {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: calc(var(--u) * 4);
    max-width: 78%;
    min-width: 0;
  }
  .wt-msg.outgoing .wt-msg-col { align-items: flex-end; }
  .wt-msg-head {
    display: flex;
    align-items: baseline;
    gap: calc(var(--u) * 8);
    padding: 0 calc(var(--u) * 2);
  }
  .wt-msg-author { font-size: calc(var(--u) * 13); font-weight: 600; color: var(--wt-ink); }
  .wt-msg-time { font-size: calc(var(--u) * 11.5); }
  .wt-msg-bubble {
    padding: calc(var(--u) * 7) calc(var(--u) * 11);
    border-radius: var(--wt-radius);
    background: var(--wt-control-bg);
    font-size: calc(var(--u) * 13.5);
    line-height: 1.45;
    white-space: pre-wrap;
    word-break: break-word;
    user-select: text;
  }
  .wt-msg.outgoing .wt-msg-bubble {
    background: var(--wt-control-active);
    color: var(--wt-ink);
  }
  .wt-declined {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: calc(var(--u) * 10);
    flex-wrap: wrap;
    padding: calc(var(--u) * 10) calc(var(--u) * 12);
    border-radius: var(--wt-radius);
    font-size: calc(var(--u) * 13);
    color: var(--wt-ink-soft);
    background: var(--wt-control-bg);
    border: calc(var(--u) * 1) solid var(--wt-line);
  }
  .wt-chat-bar {
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 8);
    padding: calc(var(--u) * 10) calc(var(--u) * 12);
    border-top: calc(var(--u) * 1) solid var(--wt-line);
  }
  .wt-chat-input {
    flex: 1;
    min-width: 0;
    resize: none;
    height: calc(var(--u) * 36);
    min-height: calc(var(--u) * 36);
    max-height: calc(var(--u) * 96);
    overflow-y: auto;
    padding: calc(var(--u) * 7) calc(var(--u) * 12);
    line-height: 1.35;
    background-color: var(--wt-canvas) !important;
    border: calc(var(--u) * 1) solid var(--wt-line-strong) !important;
    transition: border-color 0.14s ease;
  }
  .wt-chat-input:focus {
    border-color: var(--wt-line-focus) !important;
  }
  .wt-send-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: calc(var(--u) * 40);
    height: calc(var(--u) * 36);
    padding: 0;
    flex-shrink: 0;
    color: var(--wt-ink-soft);
    transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
  }
  .wt-send-btn.is-ready {
    background: var(--wt-cta-bg) !important;
    border-color: transparent !important;
    color: var(--wt-cta-ink) !important;
  }
  .wt-send-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .wt-members-status {
    padding: calc(var(--u) * 10) calc(var(--u) * 16) 0;
    font-size: calc(var(--u) * 12);
  }
  .wt-members-list {
    flex: 1;
    overflow-y: auto;
  }
  .wt-member {
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 10);
    padding: calc(var(--u) * 10) calc(var(--u) * 16);
    border-bottom: calc(var(--u) * 1) solid var(--wt-line-soft);
  }
  .wt-member:last-child { border-bottom: 0; }
  .wt-avatar {
    width: calc(var(--u) * 32);
    height: calc(var(--u) * 32);
    border-radius: 50%;
    flex-shrink: 0;
    object-fit: cover;
  }
  .wt-avatar-fallback {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--wt-control-bg);
    border: calc(var(--u) * 1) solid var(--wt-line);
    color: var(--wt-ink);
    font-size: calc(var(--u) * 13);
    font-weight: 700;
  }
  .wt-member-info {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 7);
  }
  .wt-member-name {
    font-size: calc(var(--u) * 13.5);
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .wt-chip {
    display: inline-block;
    padding: calc(var(--u) * 3) calc(var(--u) * 6);
    border-radius: calc(var(--u) * 3);
    font-size: calc(var(--u) * 11.5);
    font-weight: 600;
    line-height: 1.1;
    white-space: nowrap;
    background: hsla(var(--white-color-hsl, 0, 0%, 100%), 0.1);
    color: var(--wt-ink-soft);
  }
  .wt-member-actions {
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 6);
    flex-shrink: 0;
  }
  .wt-syncplay-full {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  /* Crisp desktop hover feedback (Quartermoon's .bg-dark-very-light uses !important and scale is disabled here). */
  @media (hover: hover) {
    .wt-tab:not(.active):hover:not(:disabled),
    .wt-tool-btn:not(.wt-leave-btn):hover:not(:disabled),
    .wt-toolbar :global(.wt-tool-btn:not(.wt-leave-btn):hover:not(:disabled)),
    .wt-icon-btn:hover:not(:disabled),
    .wt-join-submit:hover:not(:disabled),
    .wt-send-btn:not(.is-ready):hover:not(:disabled) {
      background: var(--wt-control-active) !important;
      color: var(--wt-ink) !important;
    }
    .wt-join-submit.is-ready:hover:not(:disabled) {
      background-color: var(--wt-control-active) !important;
      background-image: linear-gradient(hsla(var(--white-color-hsl, 0, 0%, 100%), 0.1), hsla(var(--white-color-hsl, 0, 0%, 100%), 0.1)) !important;
      color: var(--wt-ink) !important;
    }
    .wt-send-btn.is-ready:hover:not(:disabled) {
      background: var(--wt-cta-bg-hover) !important;
    }
    .wt-tool-btn.wt-leave-btn:hover:not(:disabled),
    .wt-toolbar :global(.wt-tool-btn.wt-leave-btn:hover:not(:disabled)) {
      background: hsla(var(--error-hsl, 0deg, 89%, 15%), 0.72) !important;
      color: var(--wt-danger-ink) !important;
    }
  }

  /* Opt out of Quartermoon's hover scale inside panels and toolbars, matching Library and Schedule. */
  .wt-root :global(button:hover),
  .wt-root :global(input:hover),
  .wt-root :global(textarea:hover),
  .wt-root :global(.form-control:hover) {
    scale: 1 !important;
  }

  @media (max-width: 768px) {
    .wt-active-grid {
      grid-template-columns: minmax(0, 1fr);
    }
    .wt-room-split { flex-direction: column; }
    .wt-room-split .wt-members-pane { width: auto; min-width: 0; max-height: 40%; }
    .wt-web .wt-room-split .wt-members-pane { max-height: 240px; }
  }
  @media (max-width: 640px) {
    .wt-toolbar {
      flex-wrap: wrap;
      row-gap: calc(var(--u) * 8);
    }
    .wt-room-meta { margin-left: 0; flex: 1 1 auto; }
    .wt-tool-group { flex-wrap: wrap; max-width: 100%; }
  }
  @media (max-width: 560px) {
    .wt-tool-right {
      margin-left: 0;
      flex: 1 1 100%;
    }
    .wt-segment { width: 100%; }
    .wt-segment-btn { min-width: 0; }
    .wt-card { padding: calc(var(--u) * 18); }
  }
  @media (max-height: 520px) {
    .wt-landing { padding-top: calc(var(--u) * 8); padding-bottom: calc(var(--u) * 16); }
    .wt-stage { gap: calc(var(--u) * 14); }
    .wt-stage-head { gap: calc(var(--u) * 10); }
    .wt-card { padding: calc(var(--u) * 16) calc(var(--u) * 18); gap: calc(var(--u) * 10); }
  }

  /* Mobile standalone web touch ergonomics and anti-zoom (`16px` inputs, `>= 40-44px` tap targets). */
  @media (pointer: coarse), (max-width: 640px) {
    .wt-web :global(:where(input.form-control, textarea.form-control)) {
      font-size: 16px;
      min-height: 44px;
    }
    .wt-web .wt-input,
    .wt-web .wt-chat-input {
      font-size: 16px;
    }
    .wt-web .wt-input,
    .wt-web .wt-join-submit,
    .wt-web .wt-cta,
    .wt-web .wt-send-btn {
      min-height: 44px;
      height: 44px;
    }
    .wt-web .wt-send-btn {
      width: 44px;
    }
    .wt-web .wt-tool-btn,
    .wt-web .wt-tab,
    .wt-web .wt-segment-btn,
    .wt-web .wt-icon-btn {
      min-height: 40px;
      min-width: 40px;
    }
    .wt-web .wt-chat-bar {
      padding-bottom: max(10px, env(safe-area-inset-bottom, 0px));
    }
  }

  /* Native Android TV: secondary controls light up as the solid white pill; the white CTA rests in translucent slate so only the
     focused control is white (the app's TV rule for primary buttons in css.css). Destructive Leave focuses red. */
  :global(:root.tv) .wt-tab:focus,
  :global(:root.tv) .wt-segment-btn:focus,
  :global(:root.tv) .wt-tool-btn:not(.wt-leave-btn):focus,
  :global(:root.tv) .wt-icon-btn:focus,
  :global(:root.tv) .wt-join-submit:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .wt-members-pane .wt-tool-btn:focus,
  :global(:root.tv) .wt-members-pane .wt-icon-btn:focus {
    box-shadow: none !important;
  }
  :global(:root.tv) .wt-tab:focus :global(svg),
  :global(:root.tv) .wt-tool-btn:not(.wt-leave-btn):focus :global(svg),
  :global(:root.tv) .wt-icon-btn:focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .wt-tool-btn.wt-leave-btn:focus {
    outline: none !important;
    background: var(--danger-color-light, #e53953) !important;
    color: #ffffff !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .wt-tool-btn.wt-leave-btn:focus :global(svg) {
    color: #ffffff !important;
  }
  :global(:root.tv) .wt-cta {
    background: var(--tv-primary-rest-bg, rgba(255, 255, 255, 0.2)) !important;
    color: #ffffff !important;
    border: 1px solid var(--tv-primary-rest-border, transparent) !important;
    transition: transform var(--tv-out, 120ms) var(--tv-ease-out, ease), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .wt-cta:focus {
    outline: none !important;
    background: #ffffff !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transition: transform var(--tv-in, 170ms) var(--tv-ease, ease), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .wt-cta:not(.wt-full-btn):focus {
    transform: scale(var(--tv-scale-cta, 1.065)) !important;
  }
  :global(:root.tv) .wt-cta.wt-full-btn:focus {
    transform: none !important;
  }
  /* Match Shiru's global TV text-input focus spec (common/css.css) while preserving invalid cues. */
  :global(:root.tv) .wt-root:not(.wt-web) .wt-input:focus {
    background-color: rgba(255, 255, 255, 0.28) !important;
    border-color: transparent !important;
    color: #ffffff !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .wt-root:not(.wt-web) .wt-input.is-invalid:focus {
    box-shadow: inset 0 0 0 2px var(--danger-color-light, #e53953) !important;
  }

  /* Android Phone (:root.phone:not(.tv)): page header left-aligned like other phone pages, borderless surfaces, 44px targets. */
  :global(:root.phone:not(.tv)) .wt-toolbar {
    padding: max(10px, var(--safe-area-top, 0px)) max(var(--phone-gutter, 14px), var(--safe-area-right, 0px)) 8px max(var(--phone-gutter, 14px), var(--safe-area-left, 0px)) !important;
    gap: 8px !important;
  }
  :global(:root.phone:not(.tv)) .wt-title {
    font-size: 19px !important;
    font-weight: 700 !important;
    line-height: 26px !important;
    letter-spacing: 0 !important;
  }
  :global(:root.phone:not(.tv)) .wt-landing {
    padding: max(10px, var(--safe-area-top, 0px)) max(var(--phone-gutter, 14px), var(--safe-area-right, 0px)) calc(16px + var(--safe-area-gesture-bottom, 0px)) max(var(--phone-gutter, 14px), var(--safe-area-left, 0px)) !important;
  }
  :global(:root.phone:not(.tv)) .wt-content {
    padding: 8px max(var(--phone-gutter, 14px), var(--safe-area-right, 0px)) calc(16px + var(--safe-area-gesture-bottom, 0px)) max(var(--phone-gutter, 14px), var(--safe-area-left, 0px)) !important;
  }
  :global(:root.phone:not(.tv)) .wt-stage {
    margin: 0 !important;
    max-width: none !important;
    gap: 12px !important;
  }
  :global(:root.phone:not(.tv)) .wt-stage-head {
    align-items: flex-start !important;
    text-align: left !important;
  }
  :global(:root.phone:not(.tv)) .wt-frame {
    border: 0 !important;
    border-radius: var(--base-border-radius, 0.4rem) !important;
    background: var(--phone-surface-1, var(--dark-color-light)) !important;
  }
  :global(:root.phone:not(.tv)) .wt-active-grid {
    grid-template-columns: minmax(0, 1fr) !important;
    gap: 10px !important;
  }
  :global(:root.phone:not(.tv)) .wt-card {
    padding: 14px !important;
    gap: 12px !important;
  }
  :global(:root.phone:not(.tv)) .wt-or {
    font-size: 12px !important;
  }
  :global(:root.phone:not(.tv)) .wt-or::before,
  :global(:root.phone:not(.tv)) .wt-or::after {
    background: var(--phone-hairline, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.07)) !important;
  }
  :global(:root.phone:not(.tv)) .wt-root:not(.wt-web) .wt-input {
    height: 44px !important;
    min-height: 44px !important;
    font-size: 16px !important;
    padding: 0 12px !important;
    background-color: var(--phone-bg, var(--dark-color)) !important;
    border: 1px solid var(--phone-hairline, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.08)) !important;
  }
  :global(:root.phone:not(.tv)) .wt-root:not(.wt-web) .wt-input:focus {
    border-color: var(--wt-line-focus) !important;
  }
  :global(:root.phone:not(.tv)) .wt-root:not(.wt-web) .wt-input.is-invalid {
    border-color: var(--danger-color-light, #e53953) !important;
  }
  :global(:root.phone:not(.tv)) .wt-join-submit {
    height: 44px !important;
    min-height: 44px !important;
    min-width: 72px;
    padding: 0 16px !important;
    border: 0 !important;
    font-size: 14px !important;
    font-weight: 700 !important;
    background: var(--phone-surface-2, var(--dark-color-very-light)) !important;
  }
  :global(:root.phone:not(.tv)) .wt-join-submit.is-ready {
    background: var(--gray-color-light) !important;
    color: hsl(var(--white-color-hsl, 0, 0%, 100%)) !important;
  }
  :global(:root.phone:not(.tv)) .wt-cta {
    height: 44px !important;
    min-height: 44px !important;
    font-size: 14px !important;
    font-weight: 700 !important;
  }
  :global(:root.phone:not(.tv)) .wt-tool-btn {
    height: 36px !important;
    min-height: 36px !important;
    padding: 0 12px !important;
    border: 0 !important;
    font-size: 13px !important;
    background: var(--phone-surface-1, var(--dark-color-light)) !important;
  }
  :global(:root.phone:not(.tv)) .wt-frame .wt-tool-btn,
  :global(:root.phone:not(.tv)) .wt-frame .wt-icon-btn {
    border: 0 !important;
    background: var(--phone-surface-2, var(--dark-color-very-light)) !important;
  }
  :global(:root.phone:not(.tv)) .wt-tool-btn.wt-sm,
  :global(:root.phone:not(.tv)) .wt-icon-btn {
    min-height: 36px !important;
    min-width: 36px !important;
  }
  :global(:root.phone:not(.tv)) .wt-pane-head {
    padding: 10px 14px !important;
    font-size: 13px !important;
    border-bottom: 1px solid var(--phone-hairline, hsla(var(--white-color-hsl, 0, 0%, 100%), 0.07)) !important;
    background: var(--phone-surface-2, var(--dark-color-very-light)) !important;
  }
  :global(:root.phone:not(.tv)) .wt-session-body {
    padding: 14px !important;
    gap: 10px !important;
  }
  :global(:root.phone:not(.tv)) .wt-session-title {
    font-size: 16px !important;
  }
  :global(:root.phone:not(.tv)) .wt-session-sub {
    font-size: 13px !important;
  }
  :global(:root.phone:not(.tv)) .wt-session-cta .wt-cta {
    width: 100%;
  }
  :global(:root.phone:not(.tv)) .wt-member {
    padding: 10px 14px !important;
  }
  :global(:root.phone:not(.tv)) .wt-avatar {
    width: 32px !important;
    height: 32px !important;
    font-size: 13px !important;
  }
  :global(:root.phone:not(.tv)) .wt-member-name,
  :global(:root.phone:not(.tv)) .wt-declined {
    font-size: 13.5px !important;
  }
  :global(:root.phone:not(.tv)) .wt-chip,
  :global(:root.phone:not(.tv)) .wt-field-error,
  :global(:root.phone:not(.tv)) .wt-status-inline,
  :global(:root.phone:not(.tv)) .wt-count,
  :global(:root.phone:not(.tv)) .wt-members-status,
  :global(:root.phone:not(.tv)) .wt-room-meta,
  :global(:root.phone:not(.tv)) .wt-foot {
    font-size: 12px !important;
  }
  :global(:root.phone:not(.tv)) .wt-foot {
    justify-content: flex-start !important;
  }
  @media (prefers-reduced-motion: reduce) {
    .wt-root * {
      transition: none !important;
    }
  }
</style>
