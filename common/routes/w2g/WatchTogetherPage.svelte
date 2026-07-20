<script context='module'>
  export {
    syncplayEmitter as w2gEmitter,
    syncplayState as state,
    syncplayEmitter,
    syncplayState
  } from '@/modules/syncplay/session.js'
</script>

<script>
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { status } from '@/modules/networking.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { page } from '@/modules/navigation.js'
  import { COMMON } from '@/modules/bridge.js'
  import { loadedTorrent, completedTorrents, seedingTorrents } from '@/modules/torrent.js'
  import { settings } from '@/modules/settings.js'
  import { toast } from 'svelte-sonner'
  import { click } from '@/modules/lib/click.js'
  import {
    Plug,
    DoorOpen,
    UserPlus,
    Users,
    CircleCheck,
    CircleAlert,
    ClipboardPaste,
    Info,
    Play
  } from 'lucide-svelte'
  import SyncplayCombobox from '@/routes/w2g/components/SyncplayCombobox.svelte'
  import {
    connectSyncplay,
    disconnectSyncplay,
    syncplayState,
    buildInviteLink,
    parseInviteQuery,
    defaultUsername,
    reportFile
  } from '@/modules/syncplay/session.js'
  import {
    mergeServerList,
    mergeStringList,
    parseServerAddress,
    rememberInList,
    removeFromList
  } from '@/modules/syncplay/presets.js'

  function initialServer () {
    if ($settings.syncplayServer) return $settings.syncplayServer
    if ($settings.syncplayHost) {
      return `${$settings.syncplayHost}:${$settings.syncplayPort || 8997}`
    }
    return 'syncplay.pl:8997'
  }

  let server = initialServer()
  let room = $settings.syncplayRoom || ''
  let username = $settings.syncplayUsername || defaultUsername()
  let password = passwordForServer(initialServer())
  let busy = false
  let joinText = ''

  $: serverOptions = mergeServerList($settings.syncplayCustomServers || [])
  $: roomOptions = mergeStringList($settings.syncplayCustomRooms || [])
  $: userOptions = mergeStringList($settings.syncplayCustomUsernames || [])

  function passwordForServer (serverValue) {
    const parsed = parseServerAddress(serverValue)
    if (!parsed) return ''
    const map = settings.value.syncplayServerPasswords || {}
    return map[parsed.value] || ''
  }

  $: complete = (!!$loadedTorrent?.infoHash) && (
    $loadedTorrent.done === true ||
    Number($loadedTorrent.progress) >= 1 ||
    ($completedTorrents || []).some((x) => x.infoHash === $loadedTorrent.infoHash) ||
    ($seedingTorrents || []).some((x) => x.infoHash === $loadedTorrent.infoHash && (x.done === true || Number(x.progress) >= 1))
  )
  $: torrentName = $loadedTorrent?.name || $loadedTorrent?.files?.[0]?.name || ''
  $: connected = !!$syncplayState?.connected
  $: users = Object.keys($syncplayState?.users || {})

  function persistLists ({ serverValue, roomValue, userValue, customServer = false, passwordValue } = {}) {
    const parsed = parseServerAddress(serverValue ?? server)
    settings.update((s) => {
      let customServers = [...(s.syncplayCustomServers || [])]
      let customRooms = [...(s.syncplayCustomRooms || [])]
      let customUsernames = [...(s.syncplayCustomUsernames || [])]
      const passwords = { ...(s.syncplayServerPasswords || {}) }

      if (parsed && customServer) {
        const isDefault = mergeServerList([]).some((x) => x.value === parsed.value)
        if (!isDefault) customServers = rememberInList(customServers, parsed.value)
      }
      if (roomValue?.trim()) customRooms = rememberInList(customRooms, roomValue)
      if (userValue?.trim()) customUsernames = rememberInList(customUsernames, userValue)

      if (parsed && passwordValue !== undefined) {
        const pass = String(passwordValue || '')
        if (pass) passwords[parsed.value] = pass
        else delete passwords[parsed.value]
      }

      return {
        ...s,
        syncplayServer: parsed?.value || s.syncplayServer,
        syncplayHost: parsed?.host || s.syncplayHost,
        syncplayPort: parsed?.port || s.syncplayPort,
        syncplayRoom: (roomValue ?? room).trim(),
        syncplayUsername: (userValue ?? username).trim(),
        syncplayCustomServers: customServers,
        syncplayCustomRooms: customRooms,
        syncplayCustomUsernames: customUsernames,
        syncplayServerPasswords: passwords
      }
    })
  }

  function rememberServer (value) {
    const parsed = parseServerAddress(value)
    if (!parsed) return
    const isDefault = mergeServerList([]).some((x) => x.value === parsed.value)
    settings.update((s) => ({
      ...s,
      syncplayServer: parsed.value,
      syncplayHost: parsed.host,
      syncplayPort: parsed.port,
      syncplayCustomServers: isDefault
        ? (s.syncplayCustomServers || [])
        : rememberInList(s.syncplayCustomServers || [], parsed.value)
    }))
    password = passwordForServer(parsed.value)
  }

  function rememberRoom (value) {
    const v = String(value || '').trim()
    if (!v) return
    settings.update((s) => ({
      ...s,
      syncplayRoom: v,
      syncplayCustomRooms: rememberInList(s.syncplayCustomRooms || [], v)
    }))
  }

  function rememberUsername (value) {
    const v = String(value || '').trim()
    if (!v) return
    settings.update((s) => ({
      ...s,
      syncplayUsername: v,
      syncplayCustomUsernames: rememberInList(s.syncplayCustomUsernames || [], v)
    }))
  }

  function onServerSelect (value) {
    rememberServer(value)
    password = passwordForServer(value)
  }

  function deleteServer (value) {
    settings.update((s) => {
      const passwords = { ...(s.syncplayServerPasswords || {}) }
      delete passwords[value]
      return {
        ...s,
        syncplayCustomServers: removeFromList(s.syncplayCustomServers || [], value),
        syncplayServerPasswords: passwords
      }
    })
    if (server === value) {
      server = 'syncplay.pl:8997'
      password = passwordForServer(server)
    }
  }

  function deleteRoom (value) {
    settings.update((s) => ({
      ...s,
      syncplayCustomRooms: removeFromList(s.syncplayCustomRooms || [], value)
    }))
    if (room === value) room = ''
  }

  function deleteUsername (value) {
    settings.update((s) => ({
      ...s,
      syncplayCustomUsernames: removeFromList(s.syncplayCustomUsernames || [], value)
    }))
    if (username === value) username = defaultUsername()
  }

  COMMON.onLobbyInvite((payload) => {
    const enabled = $settings.syncplay || $settings.w2g || COMMON.getPlatformInfo().development
    if (!enabled) return
    page.navigateTo(page.WATCH_TOGETHER)

    if (payload && typeof payload === 'object' && payload.deprecated) {
      toast.error('Watch Together now uses Syncplay', {
        description: 'Ask your friend for the Syncplay server host and room name (not a Shiru lobby code).',
        duration: 20_000
      })
      return
    }

    if (payload && typeof payload === 'object' && payload.syncplay) {
      const parsed = parseInviteQuery(payload.query)
      if (parsed.host) server = `${parsed.host}:${parsed.port || 8999}`
      if (parsed.room) room = parsed.room
      if (parsed.username) username = parsed.username
      toast.message('Syncplay invite loaded — review and Connect')
      return
    }

    if (typeof payload === 'string') {
      toast.error('Watch Together now uses Syncplay', {
        description: 'Lobby codes are no longer supported. Use a Syncplay server + room.',
        duration: 20_000
      })
    }
  })

  async function connect () {
    if (SUPPORTS.isAndroid) {
      toast.error('Syncplay Watch Together is desktop-only')
      return
    }
    const parsed = parseServerAddress(server)
    if (!parsed) {
      toast.error('Enter a server as host:port')
      return
    }
    if (!room.trim()) {
      toast.error('Enter a room name')
      return
    }

    const isDefault = mergeServerList([]).some((x) => x.value === parsed.value)
    busy = true
    try {
      const res = await connectSyncplay({
        host: parsed.host,
        port: parsed.port,
        room: room.trim(),
        username: username.trim() || defaultUsername(),
        password
      })
      if (!res?.ok) {
        toast.error(res?.error || 'Failed to connect', {
          description: /reach|blocked|ETIMEDOUT|ENETUNREACH/i.test(res?.error || '')
            ? 'Public Syncplay ports (8995–8999) may be blocked on your network. Try a self-hosted server or another network.'
            : undefined,
          duration: 12_000
        })
        return
      }
      persistLists({
        serverValue: parsed.value,
        roomValue: room,
        userValue: username.trim() || defaultUsername(),
        customServer: !isDefault,
        passwordValue: password
      })
      toast.success(`Joined ${room.trim()}`)
      maybeAnnounceFile()
    } finally {
      busy = false
    }
  }

  async function disconnect () {
    await disconnectSyncplay()
    toast.message('Disconnected from Syncplay')
  }

  function invite () {
    if (!$syncplayState?.connected) return
    const link = buildInviteLink({
      host: $syncplayState.host,
      port: $syncplayState.port,
      room: $syncplayState.room
    })
    copyToClipboard(link, 'Syncplay invite')
  }

  function maybeAnnounceFile () {
    if (!$syncplayState?.connected || !complete) return
    const name = torrentName || 'episode'
    const size = Number($loadedTorrent?.length) || Number($loadedTorrent?.files?.[0]?.length) || 0
    reportFile({ name, duration: 0, size })
  }

  function applyPaste () {
    const text = String(joinText || '').trim()
    if (!text) return
    if (/shiru:\/\/w2g\//i.test(text)) {
      toast.error('That is an old lobby link — Syncplay uses server + room now')
      joinText = ''
      return
    }
    const m = text.match(/shiru:\/\/syncplay\/(.+)/i)
    if (m) {
      const parsed = parseInviteQuery(m[1])
      if (parsed.host) server = `${parsed.host}:${parsed.port || 8999}`
      if (parsed.room) room = parsed.room
      joinText = ''
      toast.message('Invite fields filled in')
      return
    }
    const short = text.match(/^([^/\s]+)\/(.+)$/)
    if (short) {
      server = short[1].includes(':') ? short[1] : `${short[1]}:8999`
      room = short[2]
      joinText = ''
    }
  }

  $: if (joinText) applyPaste()
  $: if (connected && complete) maybeAnnounceFile()
</script>

<div class="wt-page bg-dark d-flex flex-column h-full w-full overflow-y-auto overflow-x-hidden">
  <div
    class="wt-header w-full position-sticky top-0 bg-dark z-20 px-20 px-xl-40 pb-10"
    class:pt-28px={!$status.match(/offline/i)}
    class:pt-15={$status.match(/offline/i)}
  >
    <h4 class="font-weight-bold m-0">Watch Together</h4>
    <div class="text-muted font-size-13 mt-5">Watch the same episode in sync — with Shiru friends or anyone on Syncplay</div>
  </div>

  <div class="wt-body px-20 px-xl-40 pb-40 flex-grow-1">
    {#if SUPPORTS.isAndroid}
      <div class="bg-dark-light rounded px-20 py-20 text-muted font-size-14">
        Syncplay is available on the desktop app only.
      </div>
    {:else if !connected}
      <section class="bg-dark-light rounded px-20 px-lg-30 py-20 wt-card mb-15">
        <div class="font-size-18 font-weight-bold mb-5">Connection</div>
        <div class="text-muted font-size-12 mb-15">
          Pick a public Syncplay server or type your own <code class="wt-code">host:port</code>. Custom servers, rooms, and nicknames are saved when you connect.
        </div>

        <div class="wt-fields-grid">
          <SyncplayCombobox
            id="sp-server"
            label="Server"
            bind:value={server}
            placeholder="syncplay.pl:8997"
            options={serverOptions}
            onDelete={deleteServer}
            onSelect={onServerSelect}
            onCommit={rememberServer}
            hint="Defaults are official syncplay.pl public servers — trash removes saved customs"
          />

          <SyncplayCombobox
            id="sp-room"
            label="Room"
            bind:value={room}
            placeholder="MyRoom"
            options={roomOptions}
            onDelete={deleteRoom}
            onSelect={rememberRoom}
            onCommit={rememberRoom}
            hint="Case-sensitive — saved rooms can be deleted from the list"
          />

          <SyncplayCombobox
            id="sp-user"
            label="Nickname"
            bind:value={username}
            placeholder={defaultUsername()}
            options={userOptions}
            onDelete={deleteUsername}
            onSelect={rememberUsername}
            onCommit={rememberUsername}
          />

          <div class="wt-field">
            <label class="wt-label" for="sp-pass">
              Server password <span class="text-muted font-weight-medium">(optional)</span>
            </label>
            <input
              id="sp-pass"
              class="form-control bg-dark-very-light rounded-1 h-40 border long-input"
              type="password"
              bind:value={password}
              autocomplete="off"
              placeholder="Remembered per custom server"
              on:blur={() => {
                const parsed = parseServerAddress(server)
                if (parsed) {
                  persistLists({ serverValue: parsed.value, customServer: !mergeServerList([]).some((x) => x.value === parsed.value), passwordValue: password })
                }
              }}
            />
          </div>
        </div>

        <div class="wt-field">
          <label class="wt-label" for="sp-paste">
            <ClipboardPaste size="1.2rem" class="mr-5" /> Paste invite
          </label>
          <input
            id="sp-paste"
            class="form-control bg-dark-very-light rounded-1 h-40 border text-truncate long-input"
            bind:value={joinText}
            placeholder="shiru://syncplay/… or host:port/room"
            autocomplete="off"
            spellcheck="false"
          />
        </div>

        <button
          class="btn btn-primary btn-lg d-flex align-items-center justify-content-center w-full h-45 mt-10 long-button"
          type="button"
          disabled={busy || !server.trim() || !room.trim()}
          use:click={connect}
        >
          <Plug size="1.6rem" class="mr-8" />
          <span class="font-weight-semi-bold">{busy ? 'Connecting…' : 'Connect'}</span>
        </button>
      </section>

      <aside class="bg-dark-light rounded px-20 px-lg-30 py-20 wt-card wt-info">
        <div class="d-flex align-items-center mb-10">
          <div class="wt-info-icon d-flex align-items-center justify-content-center mr-10">
            <Info size="1.6rem" />
          </div>
          <div class="font-size-18 font-weight-bold">What is Syncplay?</div>
        </div>
        <p class="font-size-13 text-muted mb-15">
          Syncplay keeps everyone’s player in sync — when someone pauses, seeks, or resumes, the others follow.
          It works across apps: friends can use the official Syncplay client with mpv/VLC, or Shiru.
        </p>
        <ul class="wt-info-list font-size-13 mb-0">
          <li>
            <Play size="1.25rem" class="wt-li-icon" />
            <span><strong>With Shiru friends</strong> — finish the episode in Shiru (AutoGrab / torrents). No separate Syncplay install or extra download steps.</span>
          </li>
          <li>
            <Users size="1.25rem" class="wt-li-icon" />
            <span><strong>With Syncplay users</strong> — join the same server and room; they play the same file in their own player. Shiru only syncs playback, not the video file.</span>
          </li>
          <li>
            <CircleCheck size="1.25rem" class="wt-li-icon" />
            <span><strong>Same episode</strong> — everyone needs a completed copy of that release before sync feels right.</span>
          </li>
        </ul>
      </aside>
    {:else}
      <section class="bg-dark-light rounded px-20 px-lg-30 py-20 wt-card mb-15">
        <div class="d-flex align-items-start justify-content-between gap-10 mb-15">
          <div class="min-w-0">
            <div class="d-flex align-items-center mb-5">
              <span class="wt-live-dot mr-8"></span>
              <span class="font-weight-bold font-size-20 text-truncate">{$syncplayState.room}</span>
            </div>
            <div class="text-muted font-size-12 text-truncate">
              {$syncplayState.host}:{$syncplayState.port} · {$syncplayState.username}
            </div>
            {#if $syncplayState.motd}
              <div class="font-size-12 mt-8 text-muted">{$syncplayState.motd}</div>
            {/if}
          </div>
          <div class="d-flex flex-shrink-0">
            <button
              class="btn btn-square bg-dark-very-light border d-flex align-items-center justify-content-center mr-5"
              type="button"
              title="Copy invite"
              use:click={invite}
            >
              <UserPlus size="1.5rem" />
            </button>
            <button
              class="btn btn-square bg-dark-very-light border text-danger d-flex align-items-center justify-content-center"
              type="button"
              title="Disconnect"
              use:click={disconnect}
            >
              <DoorOpen size="1.5rem" />
            </button>
          </div>
        </div>

        <div class="font-size-16 font-weight-semi-bold d-flex align-items-center mb-10">
          <Users size="1.4rem" class="mr-5" /> In room
          <span class="badge bg-dark-very-light border ml-8 px-8 py-2">{users.length}</span>
        </div>
        {#if users.length}
          <div class="wt-user-chips mb-15">
            {#each users as name}
              <span class="wt-chip" class:wt-chip-you={name === $syncplayState.username}>
                {name}{#if name === $syncplayState.username}<span class="text-muted"> · you</span>{/if}
              </span>
            {/each}
          </div>
        {:else}
          <div class="text-muted font-size-13 mb-15">Waiting for the Syncplay user list…</div>
        {/if}

        <div
          class="rounded px-15 py-12 border"
          class:wt-ready={complete}
          class:wt-blocked={!complete}
        >
          {#if complete}
            <div class="font-weight-semi-bold d-flex align-items-center text-success">
              <CircleCheck size="1.5rem" class="mr-5" /> Ready for Syncplay
            </div>
            <div class="font-size-12 text-muted text-truncate mt-5">{torrentName || 'Completed episode loaded'}</div>
          {:else if $loadedTorrent?.infoHash}
            <div class="font-weight-semi-bold d-flex align-items-center text-warning">
              <CircleAlert size="1.5rem" class="mr-5" /> Episode still downloading
            </div>
            <div class="font-size-12 mt-5">Finish the download before Syncplay announces your file.</div>
          {:else}
            <div class="font-weight-semi-bold d-flex align-items-center">
              <CircleAlert size="1.5rem" class="mr-5" /> No episode loaded
            </div>
            <div class="font-size-12 text-muted mt-5">Open a completed episode in the player, then come back here.</div>
          {/if}
        </div>

        {#if $syncplayState.lastError}
          <div class="alert bg-danger border-danger-dim text-danger-very-dim p-10 pl-15 mt-15 d-flex mb-0">
            <CircleAlert class="flex-shrink-0" size="1.6rem" />
            <span class="ml-10 font-size-13">{$syncplayState.lastError}</span>
          </div>
        {/if}
      </section>

      <aside class="bg-dark-light rounded px-20 px-lg-30 py-20 wt-card wt-info">
        <div class="d-flex align-items-center mb-10">
          <div class="wt-info-icon d-flex align-items-center justify-content-center mr-10">
            <Info size="1.6rem" />
          </div>
          <div class="font-size-18 font-weight-bold">What is Syncplay?</div>
        </div>
        <p class="font-size-13 text-muted mb-15">
          You’re connected. Playback stays aligned with everyone in this room. Friends on Shiru don’t need a separate Syncplay install — just the same completed episode.
        </p>
        <ul class="wt-info-list font-size-13 mb-0">
          <li>
            <Play size="1.25rem" class="wt-li-icon" />
            <span>Open the episode in the player — play, pause, and seek sync automatically.</span>
          </li>
          <li>
            <UserPlus size="1.25rem" class="wt-li-icon" />
            <span>Share the invite so others can join this server and room.</span>
          </li>
        </ul>
      </aside>
    {/if}
  </div>
</div>

<style>
  .wt-body {
    width: 100%;
    max-width: min(96rem, 100%);
    margin: 0 auto;
  }
  .wt-fields-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: 0 1rem;
  }
  @media (min-width: 720px) {
    .wt-fields-grid {
      grid-template-columns: 1fr 1fr;
    }
  }
  .wt-card {
    min-height: 0;
  }
  .wt-body :global(button:hover),
  .wt-body :global(button.btn-square:hover),
  .wt-body :global(input:hover),
  .wt-body :global(.form-control:hover),
  .wt-body :global(.long-input:hover),
  .wt-body :global(.long-button:hover) {
    scale: 1 !important;
  }
  .mt-10 { margin-top: 0.75rem; }
  .wt-field {
    margin-bottom: 0.9rem;
  }
  .wt-label {
    display: flex;
    align-items: center;
    font-size: 1.15rem;
    font-weight: 600;
    margin-bottom: 0.4rem;
  }
  .wt-code {
    font-size: 0.95em;
    padding: 0.1rem 0.35rem;
    border-radius: 0.25rem;
    background: rgba(255, 255, 255, 0.06);
  }
  .wt-info-icon {
    width: 2.4rem;
    height: 2.4rem;
    border-radius: 0.5rem;
    background: hsla(var(--primary-color-hsl, 350, 80%, 50%), 0.15);
    color: hsl(var(--primary-color-hsl, 350, 80%, 60%));
    flex-shrink: 0;
  }
  .wt-info-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
  }
  .wt-info-list li {
    display: flex;
    gap: 0.65rem;
    align-items: flex-start;
  }
  .wt-li-icon {
    flex-shrink: 0;
    margin-top: 0.15rem;
    opacity: 0.85;
  }
  .wt-live-dot {
    width: 0.55rem;
    height: 0.55rem;
    border-radius: 50%;
    background: var(--success-color, #28a745);
    box-shadow: 0 0 0 0.25rem rgba(40, 167, 69, 0.2);
    flex-shrink: 0;
  }
  .wt-user-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .wt-chip {
    display: inline-flex;
    align-items: center;
    padding: 0.35rem 0.7rem;
    border-radius: 999px;
    font-size: 1.15rem;
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.1);
  }
  .wt-chip-you {
    border-color: hsla(var(--primary-color-hsl, 350, 80%, 50%), 0.45);
    background: hsla(var(--primary-color-hsl, 350, 80%, 50%), 0.12);
  }
  .wt-ready {
    background: rgba(40, 167, 69, 0.1);
    border-color: rgba(40, 167, 69, 0.35) !important;
  }
  .wt-blocked {
    background: rgba(255, 193, 7, 0.08);
    border-color: rgba(255, 193, 7, 0.3) !important;
  }
  .mr-5 { margin-right: 0.45rem; }
  .mr-8 { margin-right: 0.6rem; }
  .mr-10 { margin-right: 0.75rem; }
  .ml-8 { margin-left: 0.55rem; }
  .mt-5 { margin-top: 0.4rem; }
  .mt-8 { margin-top: 0.55rem; }
  .mt-20 { margin-top: 1.25rem; }
  .mb-0 { margin-bottom: 0; }
  .px-8 { padding-left: 0.55rem; padding-right: 0.55rem; }
  .py-2 { padding-top: 0.1rem; padding-bottom: 0.1rem; }
  .px-15 { padding-left: 1rem; padding-right: 1rem; }
  .py-12 { padding-top: 0.85rem; padding-bottom: 0.85rem; }
  .min-w-0 { min-width: 0; }
  .gap-10 { gap: 0.75rem; }
  .h-45 { height: 3.2rem !important; }
  .flex-grow-1 { flex-grow: 1; }
</style>
