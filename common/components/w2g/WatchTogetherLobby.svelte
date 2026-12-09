<script>
  /**
   * Shared Watch Together UI (used by both Shiru desktop/Android and `anithing.moe`).
   *
   * In a session it is laid out like the app's other pages (Library, Schedule): one toolbar row with the title, the kind tabs and
   * the open room, framed panels filling the page under it. Not in a session, one centred stage holds the title, the two kind cards
   * (Online lobby or Syncplay) and the picked kind's panels on the same grid, so a wide monitor shows it in the middle, not a corner. Controls wear the app's own classes (form-control, btn-primary, bg-dark-very-light); sizes use `--u`, which is 0.1rem in
   * the app and 1px on the web, and `.wt-web` gives the controls their look where the app's stylesheet is not loaded.
   */
  import { onDestroy } from 'svelte'
  import {
    Plus,
    UserPlus,
    SendHorizontal,
    DoorOpen,
    ExternalLink,
    Download,
    Globe,
    HardDrive,
    TriangleAlert,
    Play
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
  /** Show the desktop-only Syncplay mode card / tab (Shiru desktop only). */
  export let showSyncplayTab = false
  /** Active mode on the landing page / top bar. @type {'online' | 'syncplay'} */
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
    {
      id: 'online',
      label: 'Online lobby',
      icon: Globe,
      lead: 'Works with both streamed and downloaded episodes.',
      summary: 'Share a code or link to watch in sync inside Shiru, no extra software needed.'
    },
    {
      id: 'syncplay',
      label: 'Syncplay',
      icon: HardDrive,
      lead: 'Plays pre-downloaded files directly inside Shiru.',
      summary: 'Join a Syncplay.pl server to watch in sync with friends on Shiru, mpv, VLC, or MPC.'
    }
  ]

  function isLive (id, online, syncplay) {
    return (id === 'online' && online) || (id === 'syncplay' && syncplay)
  }

  /** Arrow keys move between the kind tabs, as in any tab list. */
  function onKindKey (e, index) {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const nextIndex = (index + step + visibleKinds.length) % visibleKinds.length
    activeKind = visibleKinds[nextIndex].id
    e.currentTarget.parentElement?.querySelectorAll('[role="tab"]')?.[nextIndex]?.focus()
  }

  $: visibleKinds = showSyncplayTab ? KINDS : [KINDS[0]]
  $: activeOnline = !!client
  $: viewingActiveOnline = activeKind === 'online' && activeOnline
  $: viewingActiveSyncplay = showSyncplayTab && activeKind === 'syncplay' && syncplayActive
  $: viewingActiveSession = viewingActiveOnline || viewingActiveSyncplay

  // --- Join input ---
  let joinText = ''
  function checkInvite (value) {
    if (!value) return
    const match = typedLobbyCode(value)
    if (!match) return
    joinText = ''
    onJoinLobby(match)
  }
  function submitJoin () {
    const raw = String(joinText || '').trim()
    if (!raw) return
    const match = typedLobbyCode(raw) || raw
    joinText = ''
    onJoinLobby(match)
  }
  $: checkInvite(joinText)

  // --- Active lobby subscriptions ---
  $: peersStore = client?.peers
  $: messagesStore = client?.messages
  $: declinedStore = client?.declinedPick
  $: transportStore = client?.transport
  $: peers = peersStore ? $peersStore : {}
  $: messages = messagesStore ? $messagesStore : []
  $: declined = declinedStore ? $declinedStore : null
  $: transportMode = transportStore ? $transportStore : 'connecting'

  let hostChanges = 0
  /** @type {any} */
  let listening = null
  const hostChanged = () => { hostChanges++ }
  function listenTo (nextClient) {
    if (nextClient === listening) return
    for (const type of ['host', 'members', 'reach']) listening?.removeEventListener?.(type, hostChanged)
    listening?.shownInPage?.(false)
    listening = nextClient
    listening?.shownInPage?.(true)
    for (const type of ['host', 'members', 'reach']) listening?.addEventListener?.(type, hostChanged)
    hostChanges++
  }
  $: listenTo(client)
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
  function sendMessage () {
    const text = draft.trim()
    if (!text || !client) return
    client.message(text)
    draft = ''
  }
  function onDraftKey (e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }
</script>

<div class='wt-root' class:wt-web={mode === 'web'} style={topInset ? `padding-top: ${topInset}px;` : ''}>
  <!-- In a session: one toolbar row, as on the Library and the Schedule: title, the two kinds as tabs, then the open lobby and its buttons. -->
  {#if viewingActiveSession}
  <div class='wt-toolbar'>
    <h2 class='wt-title'>Watch Together</h2>
    {#if showSyncplayTab && viewingActiveSession}
      <div class='wt-tabs' role='tablist' aria-label='Watch Together kind'>
        {#each visibleKinds as item, index (item.id)}
          <button
            type='button'
            role='tab'
            class='form-control control pointer text-nowrap wt-tab'
            class:bg-dark-very-light={activeKind !== item.id}
            class:active={activeKind === item.id}
            aria-selected={activeKind === item.id}
            tabindex={activeKind === item.id ? 0 : -1}
            on:click={() => { activeKind = item.id }}
            on:keydown={(e) => onKindKey(e, index)}
          >
            {#if isLive(item.id, activeOnline, syncplayActive)}
              <span class='wt-live-dot' title='Open now' aria-hidden='true'></span>
            {/if}
            <span>{item.label}</span>
          </button>
        {/each}
      </div>
    {/if}
    {#if viewingActiveOnline}
      <div class='wt-room-meta'>
        {#if !showSyncplayTab}<span class='wt-live-dot' aria-hidden='true'></span>{/if}
        <span class='wt-muted wt-nowrap'>{Object.keys(peers).length} {Object.keys(peers).length === 1 ? 'member' : 'members'}</span>
      </div>
      <div class='wt-tool-group'>
        {#if mode === 'app' && typeof onOpenPlayer === 'function'}
          <button type='button' class='btn btn-primary wt-tool-btn wt-tool-primary' on:click={onOpenPlayer}>
            <Play size='1.5em' /><span>Open player</span>
          </button>
        {/if}
        <button type='button' class='form-control control pointer bg-dark-very-light wt-tool-btn' on:click={onCopyInvite}>
          <UserPlus size='1.6em' /><span>Copy invite</span>
        </button>
        {#if mode === 'web' && openInShiruUrl}
          <a class='form-control control pointer bg-dark-very-light wt-tool-btn' href={openInShiruUrl}>
            <ExternalLink size='1.6em' /><span>Open in Shiru</span>
          </a>
        {/if}
        <button type='button' class='form-control control pointer bg-dark-very-light wt-tool-btn' on:click={onLeaveLobby}>
          <DoorOpen size='1.6em' /><span>Leave</span>
        </button>
      </div>
    {/if}
  </div>
  {/if}

  {#if viewingActiveOnline}
    {#if mode === 'app'}
      <div class='wt-landing'>
        <div class='wt-active-stage'>
          <section class='wt-frame wt-active-card' aria-label='Active lobby'>
            <div class='wt-active-hero'>
              <div class='wt-active-badge'>
                <span class='wt-live-dot' aria-hidden='true'></span>
                <span>{transportMode === 'p2p' ? 'Online lobby active · Peer-to-peer fallback' : 'Online lobby active'}</span>
              </div>
              <h3 class='wt-active-title'>
                {client?.isHost ? 'You are hosting this lobby' : 'Connected to Watch Together'}
              </h3>
              <p class='wt-active-sub wt-muted'>
                Chat, members, and playback controls live in the side panel right inside the video player.
              </p>
              <div class='wt-active-actions'>
                {#if typeof onOpenPlayer === 'function'}
                  <button type='button' class='btn btn-primary wt-primary-btn' on:click={onOpenPlayer}>
                    <Play size='1.6em' /><span>Open player</span>
                  </button>
                {/if}
                <button type='button' class='form-control control pointer bg-dark-very-light wt-tool-btn wt-tool-lg' on:click={onCopyInvite}>
                  <UserPlus size='1.6em' /><span>Copy invite</span>
                </button>
                <button type='button' class='form-control control pointer bg-dark-very-light wt-tool-btn wt-tool-lg wt-leave-btn' on:click={onLeaveLobby}>
                  <DoorOpen size='1.6em' /><span>Leave</span>
                </button>
              </div>
            </div>

            <div class='wt-pane-head'>Members<span class='wt-count'>{Object.keys(peers).length}</span></div>
            {#if noHostKnown(hostChanges)}
              <div class='wt-members-status wt-muted' role='status'>{FINDING_HOST}</div>
            {/if}
            <div class='wt-active-members'>
              {#each Object.entries(peers) as [peerId, { user }] (peerId)}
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
                        <ExternalLink size='1.5em' />
                      </button>
                    {/if}
                  </div>
                </div>
              {/each}
            </div>
            {#if declined}
              <div class='wt-declined' role='status'>
                <span>{NOT_DOWNLOADED_LINE}{declined.name ? ` ${declined.name}` : ''}</span>
                <button type='button' class='form-control control pointer bg-dark-very-light wt-tool-btn wt-sm' on:click={() => client?.downloadDeclined()}>{NOT_DOWNLOADED_BUTTON}</button>
              </div>
            {/if}
          </section>
        </div>
      </div>
    {:else}
    <div class='wt-content wt-room'>
      {#if $$slots['web-stage']}
        <div class='wt-web-stage'>
          <slot name='web-stage' />
        </div>
      {/if}

      <div class='wt-room-split'>
        <section class='wt-frame wt-chat-pane' aria-label='Lobby chat'>
          <div class='wt-pane-head'>Chat</div>
          <div class='wt-chat-log'>
            {#if !messages.length}
              <div class='wt-chat-empty wt-muted'>No messages yet. Copy the invite and send it to friends so they can join.</div>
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
                      <span class='wt-msg-time wt-muted'>{humanTime(group.date)}</span>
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
              bind:value={draft}
              class='form-control bg-dark-very-light wt-chat-input'
              rows='1'
              maxlength='2048'
              autocomplete='off'
              placeholder='Send a message…'
              on:keydown={onDraftKey}
            />
            <button type='button' class='btn btn-primary wt-send-btn' title='Send' aria-label='Send' disabled={!draft.trim()} on:click={sendMessage}>
              <SendHorizontal size='1.7em' />
            </button>
          </div>
        </section>

        <aside class='wt-frame wt-members-pane' aria-label='Lobby members'>
          <div class='wt-pane-head'>Members<span class='wt-count'>{Object.keys(peers).length}</span></div>
          {#if noHostKnown(hostChanges)}
            <div class='wt-members-status wt-muted' role='status'>{FINDING_HOST}</div>
          {/if}
          <div class='wt-members-list'>
            {#each Object.entries(peers) as [peerId, { user }] (peerId)}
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
                      <ExternalLink size='1.5em' />
                    </button>
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        </aside>
      </div>
    </div>
    {/if}
  {:else if viewingActiveSyncplay}
    <div class='wt-syncplay-full'>
      <slot name='syncplay' />
    </div>
  {:else}
    <div class='wt-landing'>
      <div class='wt-stage'>
      <header class='wt-stage-head'>
        <h2 class='wt-title wt-stage-title'>Watch anime together, in sync</h2>
        <p class='wt-stage-sub wt-muted'>Join a friend's lobby with their code, or start your own.</p>
      </header>

      {#if !showSyncplayTab && mode === 'web'}
        <div class='wt-frame wt-web-banner'>
          <div class='wt-web-banner-copy'>
            <div class='wt-strong'>Want streaming and shared downloads?</div>
            <div class='wt-muted'>In the browser everyone picks their own video file, and play, pause and seek stay in sync. In <strong>Shiru</strong> the lobby streams and downloads episodes for everyone in one click.</div>
          </div>
          <a class='btn btn-primary wt-primary-btn' href={shiruDownloadUrl} target='_blank' rel='noopener noreferrer'>
            <Download size='1.6em' /><span>Download Shiru</span>
          </a>
        </div>
      {/if}

      {#if showSyncplayTab}
        <!-- The two kinds side by side; the picked one's panels sit underneath on the same grid. -->
        <div class='wt-kinds' role='tablist' aria-label='Watch Together kind'>
          {#each visibleKinds as item, index (item.id)}
            <button
              type='button'
              role='tab'
              class='wt-kind'
              class:selected={activeKind === item.id}
              aria-selected={activeKind === item.id}
              tabindex={activeKind === item.id ? 0 : -1}
              on:click={() => { activeKind = item.id }}
              on:keydown={(e) => onKindKey(e, index)}
            >
              <span class='wt-kind-head'>
                <span class='wt-kind-icon' aria-hidden='true'><svelte:component this={item.icon} size='1.55em' strokeWidth='2' /></span>
                <span class='wt-kind-title'>{item.label}</span>
                {#if isLive(item.id, activeOnline, syncplayActive)}
                  <span class='wt-live-dot' title='Open now' aria-hidden='true'></span>
                {/if}
              </span>
              <span class='wt-kind-lead'>{item.lead}</span>
              <span class='wt-kind-text wt-muted'>{item.summary}</span>
            </button>
          {/each}
        </div>
      {/if}

      {#if !showSyncplayTab || activeKind === 'online'}
        <div class='wt-actions'>
          <section class='wt-frame wt-action' aria-labelledby='wt-join-head'>
            <div class='wt-action-head'>
              <div class='wt-action-icon' aria-hidden='true'>
                <UserPlus size='2.6em' strokeWidth='1.9' />
              </div>
              <h3 class='wt-action-title' id='wt-join-head'>Join Lobby</h3>
            </div>
            <div class='wt-action-controls'>
              {#if mode === 'web' && !nicknameLocked}
                <div class='wt-field'>
                  <label class='wt-field-label' for='wt-web-nick'>Display name</label>
                  <input
                    id='wt-web-nick'
                    type='text'
                    class='form-control bg-dark-very-light h-40 wt-input wt-input-centered'
                    maxlength='32'
                    placeholder='Optional'
                    value={nickname}
                    on:input={(e) => onNicknameChange?.(e.currentTarget.value)}
                  />
                </div>
              {/if}
              <div class='wt-join-row'>
                <input
                  id='wt-join'
                  type='text'
                  class='form-control bg-dark-very-light h-40 wt-input wt-input-centered'
                  autocomplete='off'
                  spellcheck='false'
                  aria-label='Lobby code or invite link'
                  bind:value={joinText}
                  data-option='search'
                  placeholder='Lobby Code or Link'
                  on:keydown={(e) => { if (e.key === 'Enter') submitJoin() }}
                />
                <button
                  type='button'
                  class='wt-join-submit'
                  disabled={!joinText.trim()}
                  on:click={submitJoin}
                >Join</button>
              </div>
            </div>
          </section>

          <section class='wt-frame wt-action' aria-labelledby='wt-create-head'>
            <div class='wt-action-head'>
              <div class='wt-action-icon' aria-hidden='true'>
                <Plus size='2.6em' strokeWidth='1.9' />
              </div>
              <h3 class='wt-action-title' id='wt-create-head'>Create Lobby</h3>
            </div>
            <p class='wt-action-text wt-muted'>
              {#if mode === 'web'}
                Start a synced room and share an invite link with friends.
              {:else}
                Start a synced room and copy the invite link automatically.
              {/if}
            </p>
            <div class='wt-action-controls'>
              <button type='button' class='btn btn-primary wt-primary-btn' on:click={onCreateLobby}>
                <span>Create Lobby</span>
              </button>
            </div>
          </section>
        </div>
        <div class='wt-hint wt-muted'>
          <TriangleAlert size='1.25em' strokeWidth='2' class='wt-warn-icon' aria-hidden='true' />
          <span>
            {#if mode === 'web'}
              Online lobbies sync via watch.anithing.moe (with peer-to-peer fallback if unreachable) and are still in beta. Only playback state and chat pass through the server — no account needed.
            {:else}
              Online lobbies sync via watch.anithing.moe (with peer-to-peer fallback if unreachable) and are still in beta. Only playback state and chat pass through the server.
            {/if}
          </span>
        </div>
      {:else}
        <slot name='syncplay' />
      {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  /* `--u` is one design unit: 0.1rem in the app (its rem follows the window size), 1px on the web. */
  .wt-root {
    --u: 0.1rem;
    --wt-line: hsla(0, 0%, 100%, 0.08);
    --wt-line-soft: hsla(0, 0%, 100%, 0.05);
    --wt-muted: var(--dm-muted-text-color, hsla(0, 0%, 100%, 0.6));
    --wt-frame-bg: var(--dark-color, #17191c);
    --wt-control-bg: var(--dark-color-very-light, #26282e);
    --wt-control-active: var(--gray-color-light, #3a3d44);
    --wt-primary: var(--primary-color, #2563eb);
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
    color: #fff;
    font-size: calc(var(--u) * 14);
    white-space: normal;
  }
  .wt-root.wt-web {
    --u: 1px;
    height: auto;
    min-height: 60vh;
  }
  .wt-muted { color: var(--wt-muted); }
  .wt-strong { font-weight: 600; color: #fff; }
  .wt-nowrap { white-space: nowrap; }

  /* Centered workspace rail (`1120u` = 112rem): keeps active Watch Together & Syncplay sessions focused on large monitors. */
  .wt-toolbar {
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 16);
    width: 100%;
    max-width: calc(var(--u) * 1120);
    margin: 0 auto;
    padding: 0 calc(var(--u) * 20) calc(var(--u) * 12);
    flex-shrink: 0;
    min-width: 0;
  }
  .wt-web .wt-toolbar { padding-left: 0; padding-right: 0; }
  .wt-title {
    margin: 0;
    font-size: calc(var(--u) * 24);
    font-weight: 600;
    line-height: 1.2;
    color: #fff;
    flex-shrink: 0;
    white-space: nowrap;
  }
  /* The Library's status tabs (StatusTabs .status-tab): a narrow window scrolls them rather than adding a row. */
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
    flex-shrink: 0;
    padding: 0 calc(var(--u) * 14);
  }
  .wt-tab.active {
    background: var(--wt-control-active);
    color: #fff;
  }
  .wt-live-dot {
    display: inline-block;
    width: calc(var(--u) * 7);
    height: calc(var(--u) * 7);
    border-radius: 50%;
    background: #4ade80;
    flex-shrink: 0;
  }
  .wt-room-meta {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 10);
  }
  .wt-tool-group {
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 8);
    flex-shrink: 0;
  }
  /* SyncplayPage .tool-btn: the toolbar's plain control-coloured buttons. */
  .wt-tool-btn {
    display: inline-flex;
    align-items: center;
    gap: calc(var(--u) * 6);
    width: auto;
    flex-shrink: 0;
    padding: 0 calc(var(--u) * 14);
    white-space: nowrap;
    text-decoration: none;
  }
  .wt-tool-btn.wt-tool-primary {
    height: calc(var(--u) * 34);
    font-weight: 600;
  }
  .wt-tool-btn.wt-tool-lg {
    height: calc(var(--u) * 40);
    padding: 0 calc(var(--u) * 16);
    font-weight: 600;
  }
  .wt-tool-btn.wt-leave-btn:hover {
    color: #fca5a5;
  }
  .wt-active-stage {
    margin: auto;
    width: 100%;
    max-width: calc(var(--u) * 620);
    flex-shrink: 0;
  }
  .wt-active-card {
    overflow: hidden;
  }
  .wt-active-hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: calc(var(--u) * 10);
    padding: calc(var(--u) * 32) calc(var(--u) * 28) calc(var(--u) * 26);
    border-bottom: 0.1rem solid var(--wt-line);
  }
  .wt-active-badge {
    display: inline-flex;
    align-items: center;
    gap: calc(var(--u) * 7);
    padding: calc(var(--u) * 4) calc(var(--u) * 10);
    border-radius: calc(var(--u) * 999);
    background: rgba(74, 222, 128, 0.12);
    border: 0.1rem solid rgba(74, 222, 128, 0.28);
    color: #86efac;
    font-size: calc(var(--u) * 12);
    font-weight: 700;
  }
  .wt-active-title {
    margin: 0;
    font-size: calc(var(--u) * 22);
    font-weight: 700;
    color: #fff;
  }
  .wt-active-sub {
    margin: 0;
    max-width: calc(var(--u) * 420);
    font-size: calc(var(--u) * 13.5);
    line-height: 1.45;
  }
  .wt-active-actions {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: calc(var(--u) * 10);
    margin-top: calc(var(--u) * 10);
  }
  .wt-active-members {
    max-height: calc(var(--u) * 260);
    overflow-y: auto;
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
  }

  .wt-content {
    flex: 1;
    min-height: 0;
    width: 100%;
    max-width: calc(var(--u) * 1120);
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 15);
    padding: 0 calc(var(--u) * 20) calc(var(--u) * 52);
    overflow-x: hidden;
  }
  .wt-room { overflow: hidden; }
  .wt-web .wt-content { padding: 0 0 calc(var(--u) * 24); overflow: visible; }

  /* The Library list's frame and shaded header (LibraryPage .list-pane, SyncplayPage .pane-head). */
  .wt-frame {
    background: var(--wt-frame-bg);
    border: 0.1rem solid var(--wt-line);
    border-radius: 0.4rem;
    min-width: 0;
    flex-shrink: 0;
  }
  .wt-web .wt-frame { border-width: 1px; border-radius: 4px; }
  .wt-pane-head {
    display: flex;
    align-items: baseline;
    gap: calc(var(--u) * 6);
    padding: calc(var(--u) * 8) calc(var(--u) * 15);
    font-size: calc(var(--u) * 13);
    font-weight: 600;
    background: hsla(0, 0%, 100%, 0.03);
    border-bottom: 0.1rem solid var(--wt-line);
    min-width: 0;
  }
  .wt-count {
    font-size: calc(var(--u) * 11.5);
    opacity: 0.75;
    font-variant-numeric: tabular-nums;
  }

  /* Not in a session: the stage sits in the middle of the page (margin: auto centres it both ways when there is room, and a short
     or narrow window scrolls it from the top with nothing cut off). The Syncplay panel (slot) takes the same width as the cards. */
  .wt-landing {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow-x: hidden;
    overflow-y: auto;
    padding: calc(var(--u) * 24) calc(var(--u) * 20) calc(var(--u) * 52);
  }
  .wt-stage {
    margin: auto;
    width: 100%;
    max-width: calc(var(--u) * 1080);
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 20);
    flex-shrink: 0;
  }
  .wt-stage > :global(*) { width: 100%; }
  .wt-web .wt-landing { flex: none; overflow: visible; padding: calc(var(--u) * 24) 0; }
  .wt-stage-head {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: calc(var(--u) * 8);
    margin-bottom: calc(var(--u) * 10);
    text-align: center;
  }
  /* A phone's line under the heading; a wide page says the same in its cards. */
  .wt-stage-sub {
    display: none;
    margin: 0;
  }
  .wt-stage-title {
    font-size: calc(var(--u) * 44);
    font-weight: 700;
    line-height: 1.15;
    letter-spacing: -0.015em;
    white-space: normal;
  }

  /* The two kinds: Shiru hairline surfaces (`--dark-color-light`, 0.4rem corners, subtle active fill/border). */
  .wt-kinds {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: calc(var(--u) * 18);
    flex-shrink: 0;
  }
  .wt-kind {
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 10);
    min-width: 0;
    margin: 0;
    padding: calc(var(--u) * 24) calc(var(--u) * 26);
    text-align: left;
    color: #fff;
    font: inherit;
    background: var(--dark-color-light, hsla(0, 0%, 100%, 0.03));
    border: 0.1rem solid var(--wt-line);
    border-radius: 0.4rem;
    cursor: pointer;
    transition: background 0.12s ease, border-color 0.12s ease;
  }
  .wt-kind:hover {
    background: hsla(0, 0%, 100%, 0.05);
    border-color: hsla(0, 0%, 100%, 0.14);
  }
  .wt-kind.selected {
    background: hsla(0, 0%, 100%, 0.06);
    border-color: hsla(0, 0%, 100%, 0.24);
  }
  .wt-kind:focus-visible { outline: none; border-color: hsla(0, 0%, 100%, 0.5); }
  /* Native Android TV focus treatments for Watch Together cards, tabs & icon buttons. */
  :global(:root.tv) .wt-kind {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 120ms ease;
  }
  :global(:root.tv) .wt-kind:focus {
    outline: none !important;
    background: var(--tv-fill-row, rgba(255, 255, 255, 0.2)) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-card) !important;
    transform: scale(1.03);
  }
  :global(:root.tv) .wt-tab:focus,
  :global(:root.tv) .wt-tool-btn:focus,
  :global(:root.tv) .wt-icon-btn:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .wt-tab:focus :global(svg),
  :global(:root.tv) .wt-tool-btn:focus :global(svg),
  :global(:root.tv) .wt-icon-btn:focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  .wt-web .wt-kind { border-width: 1px; border-radius: 4px; }
  .wt-kind-head {
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 12);
    min-width: 0;
    margin-bottom: calc(var(--u) * 4);
  }
  .wt-kind-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: calc(var(--u) * 40);
    height: calc(var(--u) * 40);
    border-radius: 0.4rem;
    background: var(--wt-control-bg);
    border: 0.1rem solid var(--wt-line);
    color: var(--wt-muted);
    flex-shrink: 0;
  }
  .wt-web .wt-kind-icon { border-width: 1px; border-radius: 4px; }
  .wt-kind.selected .wt-kind-icon { color: #fff; }
  .wt-kind-title {
    font-size: calc(var(--u) * 18.5);
    font-weight: 600;
    white-space: nowrap;
  }
  .wt-kind-lead {
    font-size: calc(var(--u) * 14.5);
    font-weight: 600;
    line-height: 1.4;
    color: rgba(255, 255, 255, 0.92);
  }
  .wt-kind-text {
    font-size: calc(var(--u) * 13.5);
    line-height: 1.45;
  }

  /* Join and Create: centered action cards in Shiru's surface, hairline, and 0.4rem corner style. */
  .wt-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: calc(var(--u) * 18);
    flex-shrink: 0;
  }
  .wt-action {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    background: var(--dark-color-light, hsla(0, 0%, 100%, 0.03));
    padding: calc(var(--u) * 38) calc(var(--u) * 32) calc(var(--u) * 34);
    gap: calc(var(--u) * 10);
  }
  .wt-action-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: calc(var(--u) * 64);
    height: calc(var(--u) * 64);
    margin-bottom: calc(var(--u) * 8);
    border-radius: 0.4rem;
    background: var(--wt-control-bg);
    border: 0.1rem solid var(--wt-line);
    color: rgba(255, 255, 255, 0.9);
    flex-shrink: 0;
  }
  .wt-web .wt-action-icon { border-width: 1px; border-radius: 4px; }
  .wt-action-title {
    margin: 0;
    font-size: calc(var(--u) * 22);
    font-weight: 600;
    line-height: 1.25;
    color: #fff;
  }
  .wt-action-text {
    margin: 0;
    max-width: calc(var(--u) * 440);
    font-size: calc(var(--u) * 14);
    line-height: 1.45;
  }
  .wt-action-controls {
    margin-top: auto;
    padding-top: calc(var(--u) * 18);
    width: 100%;
    max-width: calc(var(--u) * 360);
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 10);
  }
  .wt-action-controls .wt-input,
  .wt-action-controls .wt-primary-btn {
    width: 100%;
    height: calc(var(--u) * 46);
    font-size: calc(var(--u) * 15);
  }
  .wt-input-centered { text-align: center; }
  @media (max-width: 680px) {
    .wt-kinds,
    .wt-actions { grid-template-columns: minmax(0, 1fr); }
  }
  /* A phone held sideways (390 px tall): tighter cards, so Join, Create and the note under them fit on the screen at once (review of
     3 Dec). */
  @media (max-height: 450px) {
    .wt-landing { padding-top: calc(var(--u) * 10); padding-bottom: calc(var(--u) * 16); }
    .wt-stage { gap: calc(var(--u) * 10); }
    .wt-action { padding: calc(var(--u) * 16) calc(var(--u) * 24); gap: calc(var(--u) * 6); }
    .wt-action-icon { width: calc(var(--u) * 40); height: calc(var(--u) * 40); margin-bottom: 0; }
    .wt-action-controls { padding-top: calc(var(--u) * 8); }
  }
  .wt-field { min-width: 0; text-align: left; }
  .wt-field-label {
    display: block;
    font-size: calc(var(--u) * 12);
    font-weight: 600;
    color: var(--wt-muted);
    margin-bottom: calc(var(--u) * 4);
  }
  .wt-input { width: 100%; }
  .wt-primary-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: calc(var(--u) * 6);
    height: calc(var(--u) * 40);
    padding: 0 calc(var(--u) * 20);
    font-weight: 600;
    white-space: nowrap;
    text-decoration: none;
  }
  .wt-hint {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: calc(var(--u) * 8);
    margin-top: calc(var(--u) * 4);
    font-size: calc(var(--u) * 14);
    text-align: center;
    flex-shrink: 0;
  }
  .wt-hint :global(.wt-warn-icon) {
    color: #f2c12e;
    flex-shrink: 0;
  }
  .wt-web-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: calc(var(--u) * 16);
    flex-wrap: wrap;
    padding: calc(var(--u) * 12) calc(var(--u) * 16);
    font-size: calc(var(--u) * 13);
    line-height: 1.45;
  }
  .wt-web-banner-copy { flex: 1 1 320px; min-width: 0; }

  /* Open lobby: chat and members side by side, as the Library list and its details panel. */
  .wt-web-stage { flex-shrink: 0; }
  .wt-room-split {
    flex: 1;
    min-height: 0;
    display: flex;
    gap: calc(var(--u) * 15);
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
  .wt-members-pane { width: min(40%, calc(var(--u) * 320)); min-width: calc(var(--u) * 220); }
  @media (max-width: 800px) {
    .wt-room-split { flex-direction: column; }
    .wt-members-pane { width: auto; min-width: 0; max-height: 40%; }
  }
  .wt-chat-log {
    flex: 1;
    min-height: calc(var(--u) * 180);
    overflow-y: auto;
    padding: calc(var(--u) * 12) calc(var(--u) * 15);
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
  .wt-msg-author { font-size: calc(var(--u) * 13); font-weight: 600; }
  .wt-msg-time { font-size: calc(var(--u) * 11); }
  .wt-msg-bubble {
    padding: calc(var(--u) * 7) calc(var(--u) * 11);
    border-radius: 0.4rem;
    background: var(--wt-control-bg);
    font-size: calc(var(--u) * 13.5);
    line-height: 1.45;
    white-space: pre-wrap;
    word-break: break-word;
    user-select: text;
  }
  .wt-web .wt-msg-bubble { border-radius: 4px; }
  .wt-msg.outgoing .wt-msg-bubble { background: var(--wt-primary); }
  .wt-declined {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: calc(var(--u) * 10);
    flex-wrap: wrap;
    padding: calc(var(--u) * 8) calc(var(--u) * 12);
    font-size: calc(var(--u) * 13);
    color: var(--wt-muted);
    background: hsla(0, 0%, 100%, 0.03);
  }
  .wt-chat-bar {
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 8);
    padding: calc(var(--u) * 10) calc(var(--u) * 12);
    border-top: 0.1rem solid var(--wt-line);
  }
  .wt-chat-input {
    flex: 1;
    min-width: 0;
    resize: none;
    height: calc(var(--u) * 36);
    padding: calc(var(--u) * 8) calc(var(--u) * 12);
    line-height: 1.35;
  }
  .wt-send-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: calc(var(--u) * 40);
    height: calc(var(--u) * 36);
    padding: 0;
    flex-shrink: 0;
  }
  .wt-members-status {
    padding: calc(var(--u) * 8) calc(var(--u) * 15) 0;
    font-size: calc(var(--u) * 12);
  }
  .wt-members-list {
    flex: 1;
    overflow-y: auto;
  }
  /* SyncplayPage .person: dense rows split by a faint line. */
  .wt-member {
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 10);
    padding: calc(var(--u) * 8) calc(var(--u) * 15);
    border-bottom: 0.1rem solid var(--wt-line-soft);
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
    background: hsla(0, 0%, 100%, 0.08);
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
  /* The torrent modal's label chip (TorrentCard .chip). */
  .wt-chip {
    display: inline-block;
    padding: calc(var(--u) * 3.5) calc(var(--u) * 6.5);
    border-radius: calc(var(--u) * 2);
    font-size: calc(var(--u) * 11.5);
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    background: rgba(96, 165, 250, 0.2);
    background: color-mix(in srgb, #60a5fa 20%, transparent);
    color: #b7d7fd;
    color: color-mix(in srgb, #60a5fa 55%, #ffffff);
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

  /* The app's press zoom stays off inside panels and on the toolbar, as on the other pages. */
  .wt-root :global(button:hover),
  .wt-root :global(input:hover),
  .wt-root :global(textarea:hover),
  .wt-root :global(.form-control:hover) {
    scale: 1 !important;
  }

  /* A narrow window: the open lobby's buttons take their own row under the title and tabs (as the Library's filter). */
  @media (max-width: 640px) {
    .wt-toolbar { flex-wrap: wrap; row-gap: calc(var(--u) * 10); }
    .wt-room-meta { flex: 1 1 100%; order: 3; }
    .wt-tool-group { order: 4; }
  }

  /* The web page has no app stylesheet: give the app's control classes their look here. */
  .wt-web :global(.form-control) {
    height: 40px;
    padding: 0 12px;
    border: 1px solid transparent;
    border-radius: 4px;
    background: var(--wt-control-bg);
    color: #fff;
    font: inherit;
    font-size: 14px;
    outline: none;
  }
  .wt-web :global(.form-control:focus) { border-color: hsla(0, 0%, 100%, 0.24); }
  .wt-web .wt-tab,
  .wt-web .wt-tool-btn { height: 32px; cursor: pointer; font-weight: 600; }
  .wt-web .wt-tab.active { background: var(--wt-control-active); }
  .wt-web .wt-chat-input { height: 36px; padding: 8px 12px; }
  .wt-web .wt-icon-btn { width: 28px; height: 28px; padding: 0; }
  .wt-web .wt-tool-btn.wt-sm { height: 28px; }
  .wt-web :global(.btn-primary) {
    border: 0;
    border-radius: 4px;
    background: var(--wt-primary);
    color: #fff;
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  .wt-web :global(.btn-primary:disabled) { opacity: 0.5; cursor: default; }

  .wt-action-head {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: calc(var(--u) * 10);
  }
  .wt-join-row {
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 8);
    width: 100%;
  }
  .wt-join-row .wt-input {
    flex: 1 1 auto;
    min-width: 0;
  }
  .wt-join-submit {
    display: none;
    height: 34px;
    padding: 0 14px;
    border: 0;
    border-radius: 5px;
    background: var(--gray-color-light, #3a3d44);
    color: #fff;
    font-size: 13px;
    font-weight: 700;
    flex-shrink: 0;
    cursor: pointer;
  }
  .wt-join-submit:disabled {
    opacity: 0.45;
    cursor: default;
  }

  /* The Join card's field is set into its card as the fields on Settings' cards are (the page's own dark, bg-dark), with a thin
     light edge round it: a step lighter than the card it read as a disabled box. A keyboard or TV remote on it still draws the
     app's ring over the edge (review of 4 Dec). */
  .wt-root:not(.wt-web) .wt-action-controls .wt-input {
    background-color: var(--dark-color) !important;
    box-shadow: inset 0 0 0 0.1rem hsla(var(--white-color-hsl, 0, 0%, 100%), 0.12);
  }
  :global(:root.tv) .wt-root:not(.wt-web) .wt-action-controls .wt-input:focus {
    background-color: var(--tv-fill-row, rgba(255, 255, 255, 0.2)) !important;
    box-shadow: none !important;
  }

  /* A phone's Watch Together: the stage in the middle of the screen, the heading and one line under it, then Join and Create as
     the app's borderless cards (Settings' cards: the lighter surface, controls set into it in the page's own dark). */
  :global(:root.phone) .wt-landing {
    padding: max(12px, var(--safe-area-top, 0px)) 14px 16px !important;
  }
  :global(:root.phone) .wt-stage {
    margin: auto 0 !important;
    gap: 10px !important;
  }
  :global(:root.phone) .wt-stage-head {
    align-items: center;
    text-align: center;
    gap: 6px;
    margin-bottom: 10px;
  }
  :global(:root.phone) .wt-stage-title {
    font-size: 21px !important;
    font-weight: 700 !important;
    line-height: 1.25 !important;
    letter-spacing: 0;
  }
  :global(:root.phone) .wt-stage-sub {
    display: block;
    max-width: 100%;
    font-size: clamp(11px, 3.35vw, 13px);
    line-height: 1.4;
    white-space: nowrap;
  }
  :global(:root.phone) .wt-frame {
    border: 0 !important;
    border-radius: 0.4rem !important;
    background: var(--dark-color-light);
  }
  :global(:root.phone) .wt-actions {
    grid-template-columns: minmax(0, 1fr) !important;
    gap: 8px !important;
  }
  :global(:root.phone) .wt-action {
    align-items: stretch !important;
    text-align: left !important;
    padding: 14px !important;
    gap: 8px !important;
  }
  :global(:root.phone) .wt-action-head {
    flex-direction: row !important;
    align-items: center !important;
    gap: 10px !important;
  }
  :global(:root.phone) .wt-action-icon {
    width: 32px !important;
    height: 32px !important;
    margin-bottom: 0 !important;
    border: 0 !important;
    border-radius: 0.4rem !important;
    background: var(--dark-color-very-light) !important;
  }
  :global(:root.phone) .wt-action-icon :global(svg) {
    width: 17px !important;
    height: 17px !important;
  }
  :global(:root.phone) .wt-action-title {
    font-size: 15px !important;
    font-weight: 700 !important;
  }
  :global(:root.phone) .wt-action-text {
    font-size: 12.5px !important;
    line-height: 1.4 !important;
  }
  :global(:root.phone) .wt-action-controls {
    padding-top: 4px !important;
    max-width: none !important;
  }
  :global(:root.phone) .wt-root:not(.wt-web) .wt-action-controls .wt-input {
    height: 36px !important;
    min-height: 36px !important;
    font-size: 13px !important;
    border: 0 !important;
    border-radius: 0.4rem !important;
    background-color: var(--dark-color) !important;
    box-shadow: none;
    text-align: left !important;
    padding: 0 10px !important;
  }
  :global(:root.phone) .wt-join-submit {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 36px;
    border-radius: 0.4rem;
    background: var(--dark-color-very-light);
  }
  :global(:root.phone) .wt-join-submit:not(:disabled) {
    background: var(--gray-color-light);
  }
  :global(:root.phone) .wt-action-controls .wt-primary-btn,
  :global(:root.phone) .wt-active-actions .wt-primary-btn {
    height: 36px !important;
    min-height: 36px !important;
    font-size: 13px !important;
    font-weight: 700 !important;
    border-radius: 0.4rem !important;
    background: #ffffff !important;
    color: var(--dark-color) !important;
    border: 0 !important;
  }
  :global(:root.phone) .wt-hint {
    justify-content: center;
    text-align: center;
    font-size: 11.5px !important;
    gap: 6px !important;
    margin-top: 6px !important;
  }
  :global(:root.phone) .wt-toolbar {
    padding: max(8px, var(--safe-area-top, 0px)) 14px 8px !important;
    gap: 8px !important;
  }
  :global(:root.phone) .wt-title {
    font-size: 19px !important;
  }
  :global(:root.phone) .wt-tool-btn,
  :global(:root.phone) .wt-tool-btn.wt-tool-lg {
    height: 32px !important;
    min-height: 32px !important;
    padding: 0 10px !important;
    border: 0 !important;
    border-radius: 0.4rem !important;
    font-size: 12.5px !important;
  }
  :global(:root.phone) .wt-active-hero {
    padding: 16px 14px !important;
    gap: 8px !important;
    border-bottom: 0;
  }
  :global(:root.phone) .wt-active-badge {
    border: 0;
    border-radius: 0.4rem;
  }
  :global(:root.phone) .wt-pane-head {
    border-bottom: 0;
    background: var(--dark-color-very-light);
  }
  :global(:root.phone) .wt-active-title {
    font-size: 17px !important;
  }
</style>
