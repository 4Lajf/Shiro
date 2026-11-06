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
    CircleAlert,
    ClipboardPaste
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
  // A List entry carries the room as a string, a Set update as { name }; users of other rooms on the server are left out.
  $: users = Object.entries($syncplayState?.users || {})
    .filter(([, info]) => {
      const userRoom = typeof info?.room === 'string' ? info.room : info?.room?.name
      return !userRoom || userRoom === $syncplayState.room
    })
    .map(([name, info]) => ({ name, file: info?.file?.name || '' }))
    .sort((a, b) => (b.name === $syncplayState?.username) - (a.name === $syncplayState?.username) || a.name.localeCompare(b.name))
  $: ownFile = $syncplayState?.file?.name || ''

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
      toast.message('Invite fields filled in')
    }
  }

  $: if (joinText) applyPaste()
  $: if (connected && complete) maybeAnnounceFile()
</script>

<div class='wt-page bg-dark d-flex flex-column h-full w-full overflow-hidden'>
  <!-- One toolbar row, as on the Library page: title, then the room (connected) or the invite paste field. -->
  <div class='toolbar w-full status-transition px-20 pb-10 flex-shrink-0 d-flex align-items-center' class:pt-28px={!$status.match(/offline/i)} class:pt-15={$status.match(/offline/i)}>
    <h2 class='m-0 font-weight-semi-bold font-size-24 flex-shrink-0'>Watch Together</h2>
    {#if connected}
      <div class='room-status flex-1 mw-0 d-flex align-items-center'>
        <span class='live-dot flex-shrink-0' />
        <span class='room-name font-weight-semi-bold text-truncate'>{$syncplayState.room}</span>
        <span class='text-muted font-size-13 text-truncate'>{$syncplayState.host}:{$syncplayState.port}</span>
      </div>
      <button type='button' class='form-control bg-dark-very-light control pointer d-flex align-items-center tool-btn' use:click={invite}>
        <UserPlus size='1.6rem' /><span>Copy invite</span>
      </button>
      <button type='button' class='form-control bg-dark-very-light control pointer d-flex align-items-center tool-btn' use:click={disconnect}>
        <DoorOpen size='1.6rem' /><span>Leave</span>
      </button>
    {:else if !SUPPORTS.isAndroid}
      <div class='flex-1' />
      <div class='input-group paste-input h-40 flex-shrink-0'>
        <ClipboardPaste size='2.6rem' strokeWidth='2' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' />
        <input
          class='form-control bg-dark-very-light pl-40 rounded-3 h-40 text-truncate'
          bind:value={joinText}
          placeholder='Paste an invite'
          autocomplete='off'
          spellcheck='false' />
      </div>
    {/if}
  </div>

  <!-- `wt-content`, not `content`: the UI library gives `.content` a side margin, which set the panel 23 px inside the title row. -->
  <div class='wt-content flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-20 pb-20'>
    {#if SUPPORTS.isAndroid}
      <div class='text-muted py-40 text-center'>Watch Together is available on the desktop app only.</div>
    {:else if !connected}
      <!-- The whole connect flow in one framed row; the button sits on the inputs' line. -->
      <section class='frame connect'>
        <div class='connect-row'>
          <SyncplayCombobox
            id='sp-server'
            label='Server'
            bind:value={server}
            placeholder='syncplay.pl:8997'
            options={serverOptions}
            onDelete={deleteServer}
            onSelect={onServerSelect}
            onCommit={rememberServer} />
          <SyncplayCombobox
            id='sp-room'
            label='Room'
            bind:value={room}
            placeholder='Room name'
            options={roomOptions}
            onDelete={deleteRoom}
            onSelect={rememberRoom}
            onCommit={rememberRoom} />
          <SyncplayCombobox
            id='sp-user'
            label='Nickname'
            bind:value={username}
            placeholder={defaultUsername()}
            options={userOptions}
            onDelete={deleteUsername}
            onSelect={rememberUsername}
            onCommit={rememberUsername} />
          <div class='field'>
            <label class='field-label' for='sp-pass'>Password</label>
            <input
              id='sp-pass'
              class='form-control bg-dark-very-light rounded-1 h-40 border'
              type='password'
              placeholder='Optional'
              bind:value={password}
              autocomplete='off'
              on:blur={() => {
                const parsed = parseServerAddress(server)
                if (parsed) {
                  persistLists({ serverValue: parsed.value, customServer: !mergeServerList([]).some((x) => x.value === parsed.value), passwordValue: password })
                }
              }} />
          </div>
          <button
            class='btn btn-primary d-flex align-items-center justify-content-center h-40 connect-btn'
            type='button'
            disabled={busy || !server.trim() || !room.trim()}
            use:click={connect}>
            <Plug size='1.6rem' />
            <span class='font-weight-semi-bold'>{busy ? 'Connecting…' : 'Connect'}</span>
          </button>
        </div>
        <div class='hint text-muted font-size-12'>Friends without Shiru can join from any Syncplay app. Everyone needs the same episode downloaded.</div>
      </section>
    {:else}
      <div class='room-split d-flex'>
        <!-- People: the Library list's frame and shaded header, dense rows. -->
        <section class='frame people-pane flex-1 mw-0'>
          <div class='pane-head'>In room<span class='head-count'>{users.length}</span></div>
          {#if users.length}
            {#each users as user (user.name)}
              <div class='person d-flex align-items-center'>
                <span class='avatar flex-shrink-0'>{user.name.slice(0, 1).toUpperCase()}</span>
                <div class='mw-0 flex-1'>
                  <div class='d-flex align-items-center'>
                    <span class='font-weight-semi-bold text-white text-truncate'>{user.name}</span>
                    {#if user.name === $syncplayState.username}<span class='chip chip-neutral rounded-1 ml-8'>You</span>{/if}
                    {#if user.file && ownFile && user.file !== ownFile}<span class='chip chip-amber rounded-1 ml-8'>Different file</span>{/if}
                  </div>
                  <div class='text-muted font-size-12 text-truncate'>{user.file || 'No episode open'}</div>
                </div>
              </div>
            {/each}
          {:else}
            <div class='text-muted font-size-13 px-15 py-12'>Waiting for the room list…</div>
          {/if}
        </section>

        <section class='frame episode-pane flex-shrink-0'>
          <div class='pane-head'>Your episode</div>
          <div class='px-15 py-12'>
            {#if complete}
              <span class='chip chip-green rounded-1'>Ready</span>
              <div class='font-size-13 text-white text-truncate mt-8'>{torrentName || '—'}</div>
            {:else if $loadedTorrent?.infoHash}
              <span class='chip chip-amber rounded-1'>Downloading</span>
              <div class='font-size-13 text-white text-truncate mt-8'>{torrentName || '—'}</div>
              <div class='font-size-12 text-muted mt-5'>The room sees it once the download finishes.</div>
            {:else}
              <span class='chip chip-neutral rounded-1'>None open</span>
              <div class='font-size-12 text-muted mt-8'>Open a downloaded episode in the player.</div>
            {/if}
            {#if $syncplayState.motd}
              <div class='motd font-size-12 text-muted'>{$syncplayState.motd}</div>
            {/if}
            {#if $syncplayState.lastError}
              <div class='error-line d-flex align-items-center font-size-13 rounded-1'>
                <CircleAlert class='flex-shrink-0' size='1.6rem' />
                <span>{$syncplayState.lastError}</span>
              </div>
            {/if}
          </div>
        </section>
      </div>
    {/if}
  </div>
</div>

<style>
  .toolbar {
    gap: 1.6rem;
  }
  .paste-input {
    width: min(30rem, 30vw);
  }
  .room-status {
    gap: 0.8rem;
    min-width: 0;
  }
  .room-name {
    font-size: 1.6rem;
  }
  .live-dot {
    width: 0.8rem;
    height: 0.8rem;
    border-radius: 50%;
    background: #4ade80;
  }
  .tool-btn {
    gap: 0.6rem;
    width: auto;
    flex-shrink: 0;
    padding: 0 1.4rem;
  }
  /* The Library list's frame (LibraryPage .list-pane). */
  .frame {
    background: var(--dark-color, #17191c);
    border: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    border-radius: 0.4rem;
  }
  .connect {
    padding: 1.4rem 1.6rem 1.2rem;
  }
  .connect-row {
    display: grid;
    grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) auto;
    gap: 1rem;
    align-items: end;
  }
  @media (max-width: 1100px) {
    .connect-row {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
    .connect-btn {
      grid-column: 1 / -1;
    }
  }
  .field-label {
    display: block;
    font-size: 1.2rem;
    font-weight: 600;
    color: var(--dm-muted-text-color);
    margin-bottom: 0.4rem;
  }
  .connect-btn {
    gap: 0.6rem;
    padding: 0 2rem;
  }
  .hint {
    margin-top: 1rem;
  }
  .room-split {
    gap: 1.5rem;
    align-items: flex-start;
  }
  .episode-pane {
    width: min(38rem, 40%);
  }
  .people-pane,
  .episode-pane {
    overflow: hidden;
  }
  /* The Library list's sticky shaded header. */
  .pane-head {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.8rem 1.5rem;
    font-size: 1.3rem;
    font-weight: 600;
    background: hsla(0, 0%, 100%, 0.03);
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.08);
  }
  .head-count {
    font-size: 1.15rem;
    opacity: 0.75;
    font-variant-numeric: tabular-nums;
  }
  .person {
    gap: 1rem;
    padding: 0.8rem 1.5rem;
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.05);
  }
  .person:last-child {
    border-bottom: 0;
  }
  .avatar {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 3.2rem;
    height: 3.2rem;
    border-radius: 50%;
    font-weight: 700;
    background: hsla(0, 0%, 100%, 0.08);
  }
  /* The torrent modal's label chip (TorrentCard .chip). */
  .chip {
    display: inline-block;
    padding: 0.35rem 0.65rem;
    font-size: 1.15rem;
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    background: color-mix(in srgb, var(--chip, #ffffff) 20%, transparent);
    color: color-mix(in srgb, var(--chip, #ffffff) 55%, #ffffff);
  }
  .chip-neutral { --chip: #94a3b8; }
  .chip-green { --chip: #4ade80; }
  .chip-amber { --chip: #fbbf24; }
  /* A plain red fill, no stripe (owner 2026-11-02: plain highlights only). */
  .error-line {
    gap: 0.8rem;
    margin-top: 1.2rem;
    padding: 0.8rem 1rem;
    background: color-mix(in srgb, #f87171 15%, transparent);
    color: color-mix(in srgb, #f87171 55%, #ffffff);
  }
  @media (max-width: 800px) {
    .room-split {
      flex-direction: column;
      align-items: stretch;
    }
    .episode-pane {
      width: auto;
    }
  }
  .motd {
    margin-top: 1.2rem;
    padding-top: 1rem;
    border-top: 0.1rem solid hsla(0, 0%, 100%, 0.06);
    white-space: pre-line;
  }
  .wt-content :global(button:hover),
  .wt-content :global(input:hover),
  .wt-content :global(.form-control:hover),
  .toolbar :global(button:hover),
  .toolbar :global(input:hover) {
    scale: 1 !important;
  }
  .ml-8 { margin-left: 0.55rem; }
  .mt-5 { margin-top: 0.4rem; }
  .mt-8 { margin-top: 0.55rem; }
  .px-15 { padding-left: 1.5rem; padding-right: 1.5rem; }
  .py-12 { padding-top: 1.2rem; padding-bottom: 1.2rem; }
  .min-h-0 { min-height: 0; }
</style>
