<script>
  /**
   * Watch Together UI for Shiru desktop and Android.
   *
   * Idle: one centred stage (title, Online lobby / Syncplay switch on desktop, one card) so a wide window shows it in the middle.
   * In a session: Shiru's page toolbar (title, mode tabs, session actions) over full-width framed panes, as on Library and Schedule.
   * Colors are the app's theme tokens; the primary action is the app's white button.
   */
  import { onDestroy, tick } from 'svelte'
  import {
    Link2,
    DoorOpen,
    ExternalLink,
    TriangleAlert,
    Play,
    Plus,
    Users,
    ClipboardPaste,
    MessageSquare,
    Clock,
    RotateCcw
  } from 'lucide-svelte'
  import { typedLobbyCode } from '@/modules/lobbyAsks.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { toast } from 'svelte-sonner'
  import {
    LOBBY_HOST_EVENTS,
    isLobbyHost,
    noLobbyHostKnown,
    canMakeLobbyHost,
    peerInitials as initials,
    peerAvatarUrl as avatarUrl,
    openPeerProfile
  } from '@/modules/w2g/lobbyUi.js'
  import {
    HOST_MARK,
    MAKE_HOST,
    NOT_DOWNLOADED_LINE,
    NOT_DOWNLOADED_BUTTON,
    FINDING_HOST
  } from '@/modules/lobbyHostWords.js'

  /** @type {import('@/modules/w2g/client.js').W2GCoreClient | null} */
  export let client = null
  /** Show the desktop-only Syncplay tab (Shiru desktop only). */
  export let showSyncplayTab = false
  /** Active mode in the top toolbar. @type {'online' | 'syncplay'} */
  export let activeKind = 'online'
  /** Whether a Syncplay room is currently connected (desktop only). */
  export let syncplayActive = false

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
  async function onKindKey (e, index) {
    if (isTVMode()) return
    let nextIndex = -1
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % visibleKinds.length
    else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + visibleKinds.length) % visibleKinds.length
    else if (e.key === 'Home') nextIndex = 0
    else if (e.key === 'End') nextIndex = visibleKinds.length - 1
    if (nextIndex < 0) return
    e.preventDefault()
    e.stopPropagation()
    const tablist = e.currentTarget?.parentElement
    activeKind = visibleKinds[nextIndex].id
    await tick()
    tablist?.querySelectorAll('[role="tab"]')?.[nextIndex]?.focus()
  }

  function markLobbyMembers () {
    if (typeof document === 'undefined') return {}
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

  // --- Recent lobbies (persisted locally for 1-tap rejoin on mobile & desktop) ---
  const RECENT_KEY = 'shiru:recentW2GLobbies'
  /** @type {Array<{ code: string, role: 'hosted' | 'joined', at: number }>} */
  let recentLobbies = loadRecentLobbies()

  function loadRecentLobbies () {
    try {
      const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]')
      if (!Array.isArray(raw)) return []
      return raw
        .filter((r) => r && typeof r.code === 'string' && r.code.trim())
        .slice(0, 3)
    } catch {
      return []
    }
  }

  function recordRecentLobby (rawCode, role) {
    const code = typedLobbyCode(String(rawCode || '')) || String(rawCode || '').trim()
    if (!code) return
    const next = [
      { code, role, at: Date.now() },
      ...recentLobbies.filter((r) => r.code !== code)
    ].slice(0, 3)
    recentLobbies = next
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)) } catch {}
  }

  function clearRecentLobbies () {
    recentLobbies = []
    try { localStorage.removeItem(RECENT_KEY) } catch {}
  }

  function formatRecentAge (ts) {
    const diffMin = Math.max(0, Math.floor((Date.now() - Number(ts || 0)) / 60_000))
    if (diffMin < 1) return 'Just now'
    if (diffMin < 60) return `${diffMin}m ago`
    const diffHr = Math.floor(diffMin / 60)
    if (diffHr < 24) return `${diffHr}h ago`
    const diffDay = Math.floor(diffHr / 24)
    return `${diffDay}d ago`
  }

  function shortLobbyCode (code) {
    const s = String(code || '')
    return s.length > 14 ? `${s.slice(0, 6)}…${s.slice(-4)}` : s
  }

  // --- Join input ---
  let joinText = ''
  let joinError = ''
  let pasting = false
  /** @type {HTMLInputElement | null} */
  let joinInputEl = null

  function triggerJoin (code) {
    recordRecentLobby(code, 'joined')
    onJoinLobby(code)
  }

  function onJoinTextChange (value) {
    joinError = ''
    if (!value) return
    const match = typedLobbyCode(value)
    if (!match) return
    joinText = ''
    triggerJoin(match)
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
    triggerJoin(match)
  }

  async function pasteAndJoin () {
    if (pasting) return
    pasting = true
    joinError = ''
    try {
      const text = await navigator.clipboard?.readText?.()
      const cleaned = String(text || '').trim()
      if (!cleaned) {
        toast.message('Clipboard is empty')
        joinInputEl?.focus()
        return
      }
      const match = typedLobbyCode(cleaned)
      if (match) {
        joinText = ''
        triggerJoin(match)
      } else {
        joinText = cleaned
        joinError = 'Clipboard does not contain a valid lobby code or invite link.'
        joinInputEl?.focus()
      }
    } catch {
      toast.message('Paste the code into the field below')
      joinInputEl?.focus()
    } finally {
      pasting = false
    }
  }

  // Track only `joinText` (never `joinError`) so setting an inline error on a non-empty invalid submit never clears itself.
  $: onJoinTextChange(joinText)

  // --- Active lobby subscriptions ---
  $: peersStore = client?.peers
  $: declinedStore = client?.declinedPick
  $: transportStore = client?.transport
  $: peers = peersStore ? $peersStore : {}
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
    for (const type of LOBBY_HOST_EVENTS) listening?.removeEventListener?.(type, hostChanged)
    listening = nextClient
    for (const type of LOBBY_HOST_EVENTS) listening?.addEventListener?.(type, hostChanged)
    hostChanges++
  }
  $: listenTo(client)
  onDestroy(() => listenTo(null))

  const isHost = (peerId, _changes) => isLobbyHost(client, peerId)
  const noHostKnown = (_changes) => noLobbyHostKnown(client)
  const canMakeHost = (peerId, _changes) => canMakeLobbyHost(client, peerId)

  function profileClick (user) {
    if (!user?.name) return
    if (typeof onOpenProfile === 'function') {
      onOpenProfile(user)
      return
    }
    if (typeof document !== 'undefined' && document.documentElement?.classList?.contains('tv')) return
    openPeerProfile(user)
  }

  function onClientChange (nextClient) {
    if (nextClient) {
      joinError = ''
      const saveHostCode = () => {
        const link = nextClient?.inviteLink
        if (link) recordRecentLobby(link, nextClient.isHost ? 'hosted' : 'joined')
      }
      if (nextClient.inviteLink) saveHostCode()
      else nextClient.ready?.then?.(saveHostCode).catch?.(() => {})
    }
  }
  $: onClientChange(client)
</script>

<div class='wt-root'>
  <!-- In a session: one page toolbar matching Library and Schedule (title, mode tabs, session actions). Idle: a centred stage below. -->
  {#if viewingActiveSession}
  <div class='wt-toolbar'>
    <h2 class='wt-title'>Watch Together</h2>
    {#if showSyncplayTab}
      <div class='wt-tabs' role='tablist' aria-label='Watch Together mode' data-dpad-tabs>
        {#each visibleKinds as item, index (item.id)}
          {@const live = isLive(item.id, activeOnline, syncplayActive)}
          <button data-focus-tier='pill'
            type='button'
            id='wt-tab-{item.id}'
            role='tab'
            class='form-control control pointer text-nowrap wt-tab'
            class:bg-dark-light={activeKind !== item.id}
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
      <div class='wt-tool-group wt-tool-right'>
        <button data-focus-tier='pill' type='button' class='form-control control pointer bg-dark-light wt-tool-btn' on:click={onCopyInvite}>
          <Link2 size='1.15em' /><span>Copy invite</span>
        </button>
        <button data-focus-tier='danger' type='button' class='form-control control pointer bg-dark-light wt-tool-btn wt-leave-btn' on:click={onLeaveLobby}>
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
      class='wt-content wt-active-content'
    >
      <div class='wt-active-grid'>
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
                <button type='button' class='ui-btn ui-btn-primary wt-cta wt-primary-btn' on:click={onOpenPlayer}>
                  <Play size='1.1em' /><span>Open player</span>
                </button>
              </div>
            {/if}
            {#if declined}
              <div class='wt-declined' role='status'>
                <span>{NOT_DOWNLOADED_LINE}{declined.name ? ` ${declined.name}` : ''}</span>
                <button data-focus-tier='pill' type='button' class='form-control control pointer bg-dark-very-light wt-tool-btn wt-sm' on:click={() => client?.downloadDeclined()}>{NOT_DOWNLOADED_BUTTON}</button>
              </div>
            {/if}
          </div>
        </section>

        <aside
          use:markLobbyMembers
          class='wt-frame wt-members-pane lobby-members wt-active-members-pane'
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
                    <button data-focus-tier='flat' type='button' class='form-control control pointer bg-dark-very-light wt-tool-btn wt-sm' on:click={() => client?.makeHost(client.memberIdOf(peerId))}>{MAKE_HOST}</button>
                  {/if}
                  {#if !SUPPORTS.isTV && user?.name && (user?.avatar?.medium || user?.picture)}
                    <button data-focus-tier='flat' type='button' class='form-control control pointer bg-dark-very-light wt-icon-btn' title='Open profile' aria-label='Open profile' on:click={() => profileClick(user)}>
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
          <p class='wt-stage-sub wt-muted'>Watch episodes in sync with friends.</p>
          {#if showSyncplayTab}
            <div class='wt-segment' role='tablist' aria-label='Watch Together mode' data-dpad-tabs>
              {#each visibleKinds as item, index (item.id)}
                {@const live = isLive(item.id, activeOnline, syncplayActive)}
                <button data-focus-tier='pill'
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
            {#if $phoneLayout}
              <section class='wt-frame wt-section-card' aria-label='Host a lobby'>
                <div class='wt-card-head'>
                  <Users size='1.7rem' class='wt-card-icon' aria-hidden='true' />
                  <h3 class='wt-card-title'>Host a lobby</h3>
                </div>
                <p class='wt-card-desc wt-muted'>Starts a new room and copies your invite link.</p>
                <button type='button' data-initial-focus class='ui-btn ui-btn-primary wt-cta wt-primary-btn wt-full-btn' on:click={onCreateLobby}>
                  <Plus size='1.2em' strokeWidth='2.4' /><span>Create lobby</span>
                </button>
              </section>

              <section class='wt-frame wt-section-card' aria-label='Join a lobby'>
                <div class='wt-card-head'>
                  <Link2 size='1.7rem' class='wt-card-icon' aria-hidden='true' />
                  <h3 class='wt-card-title'>Join a lobby</h3>
                </div>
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
                      placeholder='Code or invite link'
                    />
                    <button
                      type='button'
                      class='form-control control pointer bg-dark-very-light wt-paste-btn'
                      disabled={pasting}
                      title='Paste invite link or code'
                      aria-label='Paste invite link or code'
                      on:click={pasteAndJoin}
                    >
                      <ClipboardPaste size='1.6rem' />
                    </button>
                  </div>
                  {#if joinError}
                    <div id='wt-join-error' class='wt-field-error' role='alert'>{joinError}</div>
                  {/if}
                  <button data-focus-tier='pill'
                    type='submit'
                    class='form-control control pointer bg-dark-very-light wt-join-submit wt-full-btn'
                    class:is-ready={!!joinText.trim()}
                  >Join lobby</button>
                </form>
              </section>

              {#if recentLobbies.length}
                <section class='wt-frame wt-section-card' aria-label='Recent lobbies'>
                  <div class='wt-card-head wt-card-head-split'>
                    <span class='wt-card-head-left'>
                      <Clock size='1.6rem' class='wt-card-icon' aria-hidden='true' />
                      <h3 class='wt-card-title'>Recent</h3>
                    </span>
                    <button type='button' class='wt-text-btn' on:click={clearRecentLobbies}>Clear</button>
                  </div>
                  <div class='wt-recent-list'>
                    {#each recentLobbies as item (item.code)}
                      <div class='wt-recent-row'>
                        <div class='wt-recent-meta'>
                          <span class='wt-recent-code wt-tabular'>{shortLobbyCode(item.code)}</span>
                          <span class='wt-recent-sub wt-muted'>{item.role === 'hosted' ? 'Hosted' : 'Joined'} · {formatRecentAge(item.at)}</span>
                        </div>
                        <button
                          type='button'
                          class='form-control control pointer bg-dark-very-light wt-rejoin-btn'
                          on:click={() => triggerJoin(item.code)}
                        >
                          <RotateCcw size='1.35rem' />
                          <span>Rejoin</span>
                        </button>
                      </div>
                    {/each}
                  </div>
                </section>
              {:else}
                <section class='wt-frame wt-section-card wt-steps-card' aria-label='How Watch Together works'>
                  <div class='wt-step-row'>
                    <span class='wt-step-icon' aria-hidden='true'><Link2 size='1.5rem' /></span>
                    <span class='wt-step-text'>Share the invite link with friends</span>
                  </div>
                  <div class='wt-step-row'>
                    <span class='wt-step-icon' aria-hidden='true'><Play size='1.5rem' /></span>
                    <span class='wt-step-text'>Start any episode to sync playback</span>
                  </div>
                  <div class='wt-step-row'>
                    <span class='wt-step-icon' aria-hidden='true'><MessageSquare size='1.5rem' /></span>
                    <span class='wt-step-text'>Chat and controls live inside the player</span>
                  </div>
                </section>
              {/if}
            {:else}
              <section class='wt-frame wt-card' aria-label='Online lobby'>
                <button type='button' data-initial-focus class='ui-btn ui-btn-primary wt-cta wt-primary-btn wt-full-btn' on:click={onCreateLobby}>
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
                      placeholder='Code or invite link'
                    />
                    <button data-focus-tier='pill'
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
            {/if}

            <div class='wt-foot'>
              <span class='wt-foot-note wt-muted'>
                <TriangleAlert size='1.15em' strokeWidth='2' class='wt-warn-icon' aria-hidden='true' />
                <span>Online lobbies are experimental.</span>
              </span>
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
  /* `--u` is one design unit (0.1rem). Colors come from Shiru's theme tokens (Dark and AMOLED). */
  .wt-root {
    --u: 0.1rem;
    --wt-canvas: var(--dark-color);
    --wt-surface: var(--dark-color-light);
    --wt-control-bg: var(--dark-color-very-light);
    --wt-control-active: var(--gray-color-light);
    --wt-line: hsla(var(--white-color-hsl), 0.08);
    --wt-line-strong: hsla(var(--white-color-hsl), 0.14);
    --wt-line-focus: hsla(var(--white-color-hsl), 0.3);
    --wt-line-soft: hsla(var(--white-color-hsl), 0.05);
    --wt-ink: hsl(var(--white-color-hsl));
    --wt-ink-soft: hsla(var(--white-color-hsl), 0.84);
    --wt-muted: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.62));
    /* Shiru's primary call to action: the theme's white with dark ink (FullBanner, setup modals), never a blue fill. */
    --wt-cta-bg: hsl(var(--white-color-hsl));
    --wt-cta-bg-hover: hsla(var(--white-color-hsl), 0.86);
    --wt-cta-ink: var(--dark-color);
    --wt-live: var(--completed-color);
    --wt-warn: var(--warning-color);
    --wt-danger-ink: var(--danger-ink);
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
  .wt-muted { color: var(--wt-muted); }
  .wt-tabular { font-variant-numeric: tabular-nums; }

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
    :global(:root:not(.tv):not(.gamepad-nav)) .wt-cta:hover:not(:disabled) {
      background: var(--wt-cta-bg-hover) !important;
    }
  }
  :global(:root:not(.tv):not(.phone):not(.gamepad-nav)) .wt-cta:focus-visible {
    box-shadow: 0 0 0 calc(var(--u) * 2) var(--wt-surface), 0 0 0 calc(var(--u) * 4) var(--white-color) !important;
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
  .wt-join-submit {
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
    background: hsla(var(--white-color-hsl), 0.025);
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
  .wt-stage-sub {
    margin: calc(var(--u) * -8) 0 0;
    font-size: calc(var(--u) * 13.5);
    line-height: 1.4;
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
  :global(:root:not(.tv):not(.gamepad-nav)) .wt-segment-btn:focus-visible {
    box-shadow: inset 0 0 0 calc(var(--u) * 2) var(--white-color) !important;
  }

  /* The Online lobby card: white Create, a quiet "or", then the code field and Join. */
  .wt-card {
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 14);
    padding: calc(var(--u) * 24);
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
  .wt-root .wt-input {
    background-color: var(--wt-canvas) !important;
    border: calc(var(--u) * 1) solid var(--wt-line-strong) !important;
    color: var(--wt-ink);
    transition: border-color 0.14s ease;
  }
  .wt-root .wt-input:focus {
    border-color: var(--wt-line-focus) !important;
  }
  .wt-root .wt-input.is-invalid {
    border-color: var(--danger-ink) !important;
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
  .wt-foot-note {
    display: inline-flex;
    align-items: center;
    gap: calc(var(--u) * 7);
  }
  .wt-foot :global(.wt-warn-icon) {
    color: var(--wt-warn);
    flex-shrink: 0;
  }

  /* Active Online Lobby workspace: full-width so the 35rem right member column matches shiru.css's `right: 39rem` toast offset. */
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

  .wt-members-pane {
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
    flex-shrink: 1;
    width: min(38%, calc(var(--u) * 340));
    min-width: calc(var(--u) * 240);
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
    background: hsla(var(--white-color-hsl), 0.1);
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

  /* Crisp desktop hover feedback (.bg-dark-very-light uses !important and scale is disabled here). */
  @media (hover: hover) {
    :global(:root:not(.tv):not(.gamepad-nav)) .wt-tab:not(.active):hover:not(:disabled),
    :global(:root:not(.tv):not(.gamepad-nav)) .wt-tool-btn:not(.wt-leave-btn):hover:not(:disabled),
    :global(:root:not(.tv):not(.gamepad-nav)) .wt-toolbar :global(.wt-tool-btn:not(.wt-leave-btn):hover:not(:disabled)),
    :global(:root:not(.tv):not(.gamepad-nav)) .wt-icon-btn:hover:not(:disabled),
    :global(:root:not(.tv):not(.gamepad-nav)) .wt-join-submit:hover:not(:disabled) {
      background: var(--wt-control-active) !important;
      color: var(--wt-ink) !important;
    }
    :global(:root:not(.tv):not(.gamepad-nav)) .wt-join-submit.is-ready:hover:not(:disabled) {
      background-color: var(--wt-control-active) !important;
      background-image: linear-gradient(hsla(var(--white-color-hsl), 0.1), hsla(var(--white-color-hsl), 0.1)) !important;
      color: var(--wt-ink) !important;
    }
    :global(:root:not(.tv):not(.gamepad-nav)) .wt-tool-btn.wt-leave-btn:hover:not(:disabled),
    :global(:root:not(.tv):not(.gamepad-nav)) .wt-toolbar :global(.wt-tool-btn.wt-leave-btn:hover:not(:disabled)) {
      background: var(--danger-surface-strong) !important;
      color: var(--wt-danger-ink) !important;
    }
  }

  /* Opt out of hover scale inside panels and toolbars, matching Library and Schedule. */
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
  }
  @media (max-width: 640px) {
    .wt-toolbar {
      flex-wrap: wrap;
      row-gap: calc(var(--u) * 8);
    }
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

  /* Native Android TV: secondary controls light up as the solid white pill; the white CTA rests in translucent slate so only the
     focused control is white (the app's TV rule for primary buttons in common/styles/platforms.css). Destructive Leave focuses red. */
  :global(:root.tv) .wt-tab:focus,
  :global(:root.tv) .wt-segment-btn:focus,
  :global(:root.tv) .wt-tool-btn:not(.wt-leave-btn):focus,
  :global(:root.tv) .wt-icon-btn:focus,
  :global(:root.tv) .wt-join-submit:focus,
  :global(:root.gamepad-nav) .wt-tab:focus,
  :global(:root.gamepad-nav) .wt-segment-btn:focus,
  :global(:root.gamepad-nav) .wt-tool-btn:not(.wt-leave-btn):focus,
  :global(:root.gamepad-nav) .wt-icon-btn:focus,
  :global(:root.gamepad-nav) .wt-join-submit:focus {
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .wt-members-pane .wt-tool-btn:focus,
  :global(:root.tv) .wt-members-pane .wt-icon-btn:focus,
  :global(:root.gamepad-nav) .wt-members-pane .wt-tool-btn:focus,
  :global(:root.gamepad-nav) .wt-members-pane .wt-icon-btn:focus {
    box-shadow: none !important;
  }
  :global(:root.tv) .wt-tab:focus :global(svg),
  :global(:root.tv) .wt-tool-btn:not(.wt-leave-btn):focus :global(svg),
  :global(:root.tv) .wt-icon-btn:focus :global(svg),
  :global(:root.gamepad-nav) .wt-tab:focus :global(svg),
  :global(:root.gamepad-nav) .wt-tool-btn:not(.wt-leave-btn):focus :global(svg),
  :global(:root.gamepad-nav) .wt-icon-btn:focus :global(svg) {
    color: var(--tv-ink-focus) !important;
  }
  :global(:root.tv) .wt-tool-btn.wt-leave-btn:focus,
  :global(:root.gamepad-nav) .wt-tool-btn.wt-leave-btn:focus {
    outline: none !important;
    background: var(--tv-danger-focus) !important;
    color: #ffffff !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .wt-tool-btn.wt-leave-btn:focus :global(svg),
  :global(:root.gamepad-nav) .wt-tool-btn.wt-leave-btn:focus :global(svg) {
    color: #ffffff !important;
  }
  :global(:root.tv) .wt-cta {
    background: var(--tv-primary-rest-bg) !important;
    color: #ffffff !important;
    border: 0 !important;
    transition: transform var(--tv-out, 120ms) var(--tv-ease-out, ease), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .wt-cta:focus,
  :global(:root.gamepad-nav) .wt-cta:focus {
    outline: none !important;
    background: #ffffff !important;
    color: var(--tv-ink-focus) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transition: transform var(--tv-in, 170ms) var(--tv-ease, ease), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .wt-cta:not(.wt-full-btn):focus,
  :global(:root.gamepad-nav) .wt-cta:not(.wt-full-btn):focus {
    transform: scale(var(--tv-scale-cta, 1.065)) !important;
  }
  :global(:root.tv) .wt-cta.wt-full-btn:focus,
  :global(:root.gamepad-nav) .wt-cta.wt-full-btn:focus {
    transform: none !important;
  }
  /* Match Shiru's global TV text-input focus spec (common/css.css) while preserving invalid cues. */
  :global(:root.tv) .wt-root .wt-input:focus,
  :global(:root.gamepad-nav) .wt-root .wt-input:focus {
    background-color: hsla(var(--white-color-hsl), 0.28) !important;
    border-color: transparent !important;
    color: #ffffff !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .wt-root .wt-input.is-invalid:focus,
  :global(:root.gamepad-nav) .wt-root .wt-input.is-invalid:focus {
    box-shadow: inset 0 0 0 2px var(--danger-ink) !important;
  }

  /* Android Phone (:root.phone:not(.tv)): page header left-aligned like other phone pages, borderless surfaces, 44px targets. */
  :global(:root.phone:not(.tv)) .wt-toolbar {
    padding: max(10px, var(--safe-area-top, 0px), var(--phone-top-clearance, 0px)) max(var(--phone-gutter, 14px), var(--safe-area-right, 0px)) 8px max(var(--phone-gutter, 14px), var(--safe-area-left, 0px)) !important;
    gap: 8px !important;
  }
  :global(:root.phone:not(.tv)) .wt-title {
    font-size: 19px !important;
    font-weight: 700 !important;
    line-height: 26px !important;
    letter-spacing: 0 !important;
  }
  :global(:root.phone:not(.tv)) .wt-landing {
    padding: max(12px, var(--safe-area-top, 0px), var(--phone-top-clearance, 0px)) max(var(--phone-gutter, 14px), var(--safe-area-right, 0px)) calc(18px + var(--safe-area-gesture-bottom, 0px)) max(var(--phone-gutter, 14px), var(--safe-area-left, 0px)) !important;
  }
  :global(:root.phone:not(.tv)) .wt-content {
    padding: 8px max(var(--phone-gutter, 14px), var(--safe-area-right, 0px)) calc(18px + var(--safe-area-gesture-bottom, 0px)) max(var(--phone-gutter, 14px), var(--safe-area-left, 0px)) !important;
  }
  :global(:root.phone:not(.tv)) .wt-stage {
    margin: 0 !important;
    max-width: none !important;
    min-height: 100%;
    gap: 14px !important;
  }
  :global(:root.phone:not(.tv)) .wt-stage-head {
    align-items: flex-start !important;
    text-align: left !important;
    gap: 4px !important;
  }
  :global(:root.phone:not(.tv)) .wt-stage-sub {
    margin: 0 !important;
    font-size: 13px !important;
  }
  :global(:root.phone:not(.tv)) .wt-panel {
    flex: 1;
    gap: 12px !important;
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
    padding: 16px !important;
    gap: 14px !important;
  }
  .wt-section-card {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px;
  }
  .wt-card-head {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .wt-card-head-split {
    justify-content: space-between;
  }
  .wt-card-head-left {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .wt-card-head :global(.wt-card-icon) {
    color: hsla(var(--white-color-hsl), 0.72);
    flex-shrink: 0;
  }
  .wt-card-title {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
    line-height: 1.25;
    color: var(--wt-ink);
  }
  .wt-card-desc {
    margin: -4px 0 0;
    font-size: 13px;
    line-height: 1.4;
  }
  .wt-paste-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    min-width: 44px;
    height: 44px;
    min-height: 44px;
    padding: 0;
    border: 0 !important;
    border-radius: var(--wt-radius);
    background: var(--dark-color-very-light) !important;
    color: hsla(var(--white-color-hsl), 0.85);
    flex-shrink: 0;
  }
  .wt-paste-btn:active {
    background: var(--gray-color-light) !important;
    color: hsl(var(--white-color-hsl));
  }
  .wt-text-btn {
    border: 0;
    background: transparent;
    padding: 4px 6px;
    border-radius: var(--wt-radius);
    color: var(--wt-muted);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .wt-text-btn:active {
    background: var(--dark-color-very-light);
    color: var(--wt-ink);
  }
  .wt-recent-list {
    display: flex;
    flex-direction: column;
  }
  .wt-recent-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 9px 0;
    border-top: 1px solid hsla(var(--white-color-hsl), 0.06);
  }
  .wt-recent-row:first-child {
    border-top: 0;
    padding-top: 2px;
  }
  .wt-recent-row:last-child {
    padding-bottom: 0;
  }
  .wt-recent-meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .wt-recent-code {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--wt-ink);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .wt-recent-sub {
    font-size: 12px;
  }
  .wt-rejoin-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    width: auto;
    height: 36px;
    min-height: 36px;
    padding: 0 12px;
    border: 0 !important;
    border-radius: var(--wt-radius);
    background: var(--dark-color-very-light) !important;
    color: var(--wt-ink);
    font-size: 12.5px;
    font-weight: 600;
    flex-shrink: 0;
  }
  .wt-rejoin-btn:active {
    background: var(--gray-color-light) !important;
  }
  .wt-steps-card {
    gap: 10px;
    padding: 14px 16px;
  }
  .wt-step-row {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 13px;
    line-height: 1.35;
    color: hsla(var(--white-color-hsl), 0.78);
  }
  .wt-step-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    border-radius: var(--wt-radius);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.78);
    flex-shrink: 0;
  }
  .wt-step-text {
    min-width: 0;
  }
  :global(:root.phone:not(.tv)) .wt-join-row {
    gap: 8px !important;
  }
  :global(:root.phone:not(.tv)) .wt-foot {
    justify-content: flex-start !important;
    padding: 10px 12px;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--phone-surface-1, var(--dark-color-light));
    margin-top: auto;
  }
  :global(:root.phone:not(.tv)) .wt-or {
    font-size: 12px !important;
  }
  :global(:root.phone:not(.tv)) .wt-or::before,
  :global(:root.phone:not(.tv)) .wt-or::after {
    background: var(--phone-hairline, hsla(var(--white-color-hsl), 0.07)) !important;
  }
  :global(:root.phone:not(.tv)) .wt-root .wt-input {
    height: 44px !important;
    min-height: 44px !important;
    font-size: 16px !important;
    padding: 0 12px !important;
  }
  :global(:root.phone:not(.tv):not(.gamepad-nav)) .wt-root .wt-input:not(.is-invalid),
  :global(:root.phone:not(.tv).gamepad-nav) .wt-root .wt-input:not(.is-invalid):not(:focus) {
    background-color: var(--phone-bg, var(--dark-color)) !important;
    border: 1px solid var(--phone-hairline, hsla(var(--white-color-hsl), 0.08)) !important;
  }
  :global(:root.phone:not(.tv):not(.gamepad-nav)) .wt-root .wt-input:focus {
    border-color: var(--wt-line-focus) !important;
  }
  :global(:root.phone:not(.tv)) .wt-root .wt-input.is-invalid {
    border-color: var(--danger-ink) !important;
  }
  :global(:root.phone:not(.tv)) .wt-join-submit {
    height: 44px !important;
    min-height: 44px !important;
    min-width: 72px;
    padding: 0 16px !important;
    font-size: 14px !important;
    font-weight: 700 !important;
  }
  :global(:root.phone:not(.tv):not(.gamepad-nav)) .wt-join-submit,
  :global(:root.phone:not(.tv).gamepad-nav) .wt-join-submit:not(:focus) {
    border: 0 !important;
    background: var(--phone-surface-2, var(--dark-color-very-light)) !important;
  }
  :global(:root.phone:not(.tv):not(.gamepad-nav)) .wt-join-submit.is-ready,
  :global(:root.phone:not(.tv).gamepad-nav) .wt-join-submit.is-ready:not(:focus) {
    background: var(--gray-color-light) !important;
    color: hsl(var(--white-color-hsl)) !important;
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
    font-size: 13px !important;
  }
  :global(:root.phone:not(.tv):not(.gamepad-nav)) .wt-tool-btn,
  :global(:root.phone:not(.tv).gamepad-nav) .wt-tool-btn:not(:focus) {
    border: 0 !important;
  }
  :global(:root.phone:not(.tv):not(.gamepad-nav)) .wt-tool-btn:not(.is-active),
  :global(:root.phone:not(.tv).gamepad-nav) .wt-tool-btn:not(.is-active):not(:focus) {
    background: var(--phone-surface-1, var(--dark-color-light)) !important;
  }
  :global(:root.phone:not(.tv):not(.gamepad-nav)) .wt-frame .wt-tool-btn,
  :global(:root.phone:not(.tv):not(.gamepad-nav)) .wt-frame .wt-icon-btn,
  :global(:root.phone:not(.tv).gamepad-nav) .wt-frame .wt-tool-btn:not(:focus),
  :global(:root.phone:not(.tv).gamepad-nav) .wt-frame .wt-icon-btn:not(:focus) {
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
    border-bottom: 1px solid var(--phone-hairline, hsla(var(--white-color-hsl), 0.07)) !important;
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
