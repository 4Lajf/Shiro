<!-- What the player shows in a room before a video is open: where to take one from, and what the others watch. -->
<script>
  import { mediaCache } from '@/modules/cache.js'
  import { settings } from '@/modules/settings.js'
  import { isHiddenByAdult } from '@/modules/anime/adultContent.js'
  import { page } from '@/modules/navigation.js'
  import { toast } from 'svelte-sonner'
  import { syncplayState as state, playEpisodeInShiro, pickLocalVideoInShiro } from '@/modules/syncplay/session.js'
  import { collectLocalEpisodes, findBestLocalMatch } from '@/modules/syncplay/episodeMatch.js'
  import { libraryDiskMap } from '@/modules/library/diskMap.js'
  import { state as lobbyState, directShareStatus, invite as inviteLobby, shareLocalVideoInLobby, openLocalVideoInLobby, openLocalEpisodeInLobby, switchToHostCopyInLobby, retryDirectShareInLobby } from '@/routes/w2g/WatchTogetherPage.svelte'
  import { DIRECT_SHARE_NOTICE_BODY } from '@/modules/w2g/directShare.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { completedTorrents, seedingTorrents } from '@/modules/torrent.js'
  import { Play, RefreshCcw, FolderOpen, Library, Film, Search, UserPlus, TriangleAlert } from 'lucide-svelte'
  import { cutText } from '@/modules/lib/cutText.js'

  export let syncplayActive = false
  export let lobbyActive = false
  export let lobbyIsHost = false
  /** A file is held over the player. */
  export let playerDragDepth = 0
  export let canDropVideoInPlayer = false

  let emptyLibraryOpen = false
  let openingEmptyFile = false
  let emptyLibraryQuery = ''

  $: emptyLocalEpisodes = (syncplayActive || lobbyActive)
    ? collectLocalEpisodes({
        diskMap: $libraryDiskMap,
        completedTorrents: $completedTorrents,
        seedingTorrents: $seedingTorrents,
        mediaCache: $mediaCache
      }).filter(({ media }) => !isHiddenByAdult(media, $settings.adult))
    : []
  $: filteredEmptyLibrary = (() => {
    const q = emptyLibraryQuery.trim().toLowerCase()
    const list = q
      ? emptyLocalEpisodes.filter((item) => item.name.toLowerCase().includes(q) || (item.title && item.title.toLowerCase().includes(q)))
      : emptyLocalEpisodes
    return list.slice(0, 30)
  })()
  $: emptyPeerMatch = (() => {
    if (!syncplayActive || !emptyLocalEpisodes.length) return null
    for (const [name, info] of Object.entries($state?.users || {})) {
      if (name === $state?.username) continue
      const userRoom = typeof info?.room === 'string' ? info.room : info?.room?.name
      if (userRoom && userRoom !== $state?.room) continue
      const peerFile = info?.file?.name || ''
      if (!peerFile) continue
      const hit = findBestLocalMatch(peerFile, emptyLocalEpisodes, Number(info?.file?.size) || 0)
      if (hit?.candidate) return { candidate: hit.candidate, label: `${name} is watching` }
    }
    return null
  })()
  $: lobbyPeerFilesStore = $lobbyState?.peerFiles
  $: lobbyPeerFiles = lobbyPeerFilesStore ? $lobbyPeerFilesStore : {}
  $: lobbyHostPickStore = $lobbyState?.hostPick
  $: lobbyHostPick = lobbyHostPickStore ? $lobbyHostPickStore : null
  $: lobbyUseOwnCopyStore = $lobbyState?.useOwnCopy
  $: lobbyUseOwnCopy = lobbyUseOwnCopyStore ? $lobbyUseOwnCopyStore : false
  $: lobbyHostHasCopy = Boolean(!lobbyIsHost && ($directShareStatus.file || lobbyHostPick?.magnet))
  $: lobbyPeerMatch = (() => {
    if (!lobbyActive || !emptyLocalEpisodes.length) return null
    const selfId = String($lobbyState?.self?.id ?? '')
    const candidates = []
    if ($directShareStatus.file?.name) {
      candidates.push({ name: $directShareStatus.file.name, size: Number($directShareStatus.file.size) || 0, label: 'Host is sharing' })
    }
    if (lobbyHostPick?.name) {
      candidates.push({ name: lobbyHostPick.name, size: 0, label: 'Host picked' })
    }
    for (const [peerId, info] of Object.entries(lobbyPeerFiles || {})) {
      if (peerId === selfId || !info?.name) continue
      const peerName = $lobbyState?.peers?.value?.[peerId]?.user?.name || 'Someone'
      candidates.push({ name: info.name, size: Number(info.size) || 0, label: `${peerName} is watching` })
    }
    for (const target of candidates) {
      const hit = findBestLocalMatch(target.name, emptyLocalEpisodes, target.size)
      if (hit?.candidate) return { candidate: hit.candidate, label: target.label }
    }
    return null
  })()

  async function handleEmptyPickVideo () {
    if (openingEmptyFile) return
    openingEmptyFile = true
    try {
      const res = await pickLocalVideoInShiro({ navigate: false })
      if (!res?.ok && !res?.cancelled) toast.error(res?.error || 'Could not open video file')
    } finally {
      openingEmptyFile = false
    }
  }

  async function handleEmptyOpenCandidate (candidate) {
    if (!candidate || openingEmptyFile) return
    openingEmptyFile = true
    try {
      const res = lobbyActive
        ? await openLocalEpisodeInLobby(candidate, { navigate: false })
        : await playEpisodeInShiro(candidate, { navigate: false })
      if (!res?.ok && !res?.cancelled && !lobbyActive) toast.error(res?.error || 'Could not open episode')
      if (res?.ok) emptyLibraryOpen = false
    } finally {
      openingEmptyFile = false
    }
  }

  async function handleLobbyPickLocalVideo () {
    if (openingEmptyFile) return
    openingEmptyFile = true
    try {
      const res = await openLocalVideoInLobby({ navigate: false })
      if (!res?.ok && !res?.cancelled) toast.error(res?.error || 'Could not open video file')
    } finally {
      openingEmptyFile = false
    }
  }
</script>

<!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
<div class='empty-stage' class:drop-active={playerDragDepth > 0 && canDropVideoInPlayer} on:click|stopPropagation>
  {#if syncplayActive}
    <div
      class='empty-drop-card'
      role='button'
      tabindex='0'
      on:click={handleEmptyPickVideo}
      on:keydown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); handleEmptyPickVideo() } }}
    >
      <h2 class='empty-drop-title'>
        {playerDragDepth > 0 ? 'Drop video file to play' : 'Open a video file'}
      </h2>
      <p class='empty-drop-sub'>
        Drop a video file here.
      </p>
      <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
      <div class='empty-drop-actions' on:click|stopPropagation>
        <button type='button' class='ui-btn ui-btn-primary empty-btn' disabled={openingEmptyFile} on:click={handleEmptyPickVideo}>
          <FolderOpen size='1.55rem' />
          <span>{openingEmptyFile ? 'Opening…' : 'Choose video file'}</span>
        </button>
        <button type='button' class='ui-tab empty-btn' class:active={emptyLibraryOpen} on:click={() => { emptyLibraryOpen = !emptyLibraryOpen }}>
          <Library size='1.55rem' />
          <span>Pick from Library</span>
        </button>
      </div>

      {#if emptyPeerMatch}
        <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
        <div class='empty-peer-match' on:click|stopPropagation>
          <div class='empty-peer-copy'>
            <span class='empty-peer-label'>{emptyPeerMatch.label}</span>
            <span class='empty-peer-name text-truncate' title={emptyPeerMatch.candidate.name} use:cutText>{emptyPeerMatch.candidate.name}</span>
          </div>
          <button type='button' class='ui-btn ui-btn-quiet empty-peer-btn' disabled={openingEmptyFile} on:click={() => handleEmptyOpenCandidate(emptyPeerMatch.candidate)}>
            <Play size='1.35rem' /><span>Open</span>
          </button>
        </div>
      {/if}

      {#if emptyLibraryOpen}
        <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
        <div class='empty-library' on:click|stopPropagation>
          <div class='empty-lib-search-row'>
            <Search size='1.4rem' class='empty-lib-ico' />
            <input
              type='text'
              class='ui-input bg-dark-very-light empty-lib-input'
              placeholder='Filter downloaded episodes…'
              bind:value={emptyLibraryQuery}
              autocomplete='off'
            />
          </div>
          <div class='empty-lib-list'>
            {#if filteredEmptyLibrary.length}
              {#each filteredEmptyLibrary as item (item.id)}
                <button data-focus-tier='flat' type='button' class='empty-lib-row' disabled={openingEmptyFile} on:click={() => handleEmptyOpenCandidate(item)}>
                  <span class='empty-lib-title text-truncate' use:cutText>
                    {#if item.title}{item.title}{#if item.episode != null} · Ep {item.episode}{/if}{:else}{item.name}{/if}
                  </span>
                  {#if item.title}
                    <span class='empty-lib-sub text-truncate' use:cutText>{item.name}</span>
                  {/if}
                </button>
              {/each}
            {:else}
              <div class='empty-lib-empty'>{emptyLocalEpisodes.length ? 'No matching episodes.' : 'No downloaded episodes in Library yet.'}</div>
            {/if}
          </div>
        </div>
      {/if}
    </div>
  {:else if lobbyActive}
    <div class='empty-drop-card empty-lobby-card'>
      <h2 class='empty-drop-title'>
        {#if lobbyIsHost}
          {playerDragDepth > 0 ? 'Drop video file to play or share' : 'Pick an episode to watch together'}
        {:else if playerDragDepth > 0}
          Drop a video file to open your own copy
        {:else if $directShareStatus.role === 'guest' && $directShareStatus.state === 'connecting'}
          Connecting to the host's video…
        {:else if $directShareStatus.role === 'guest' && $directShareStatus.state === 'failed'}
          Could not stream from the host
        {:else}
          Waiting for the host
        {/if}
      </h2>
      {#if !lobbyIsHost}
        {#if $directShareStatus.role === 'guest' && $directShareStatus.state === 'failed'}
          {#if $directShareStatus.error}
            <p class='empty-drop-sub'>{$directShareStatus.error}</p>
          {/if}
        {:else if $directShareStatus.role === 'guest' && $directShareStatus.state === 'connecting'}
          {#if $directShareStatus.file?.name}
            <p class='empty-drop-sub'>{$directShareStatus.file.name}</p>
          {/if}
        {:else}
          <p class='empty-drop-sub'>
            The host's episode will start automatically, or open your own copy to stay in sync.
          </p>
        {/if}
      {/if}
      <div class='empty-drop-actions'>
        {#if lobbyIsHost}
          <button type='button' class='ui-btn ui-btn-primary empty-btn' on:click={() => page.navigateTo(page.TORRENT_MANAGER)}>
            <Library size='1.55rem' /><span>Browse Library</span>
          </button>
          <button type='button' class='ui-btn ui-btn-quiet empty-btn' on:click={() => page.navigateTo(page.SEARCH)}>
            <Search size='1.55rem' /><span>Search anime</span>
          </button>
          {#if !SUPPORTS.isAndroid && !SUPPORTS.isWebOS}
            <button type='button' class='ui-btn ui-btn-quiet empty-btn' disabled={openingEmptyFile} on:click={handleLobbyPickLocalVideo}>
              <Film size='1.55rem' /><span>Open local file</span>
            </button>
            <button type='button' class='ui-btn ui-btn-quiet empty-btn' on:click={shareLocalVideoInLobby}>
              <FolderOpen size='1.55rem' /><span>Share video file</span>
            </button>
          {/if}
        {:else}
          {#if $directShareStatus.role === 'guest' && $directShareStatus.state === 'failed' && !SUPPORTS.isWebOS}
            <button type='button' class='ui-btn ui-btn-primary empty-btn' on:click={retryDirectShareInLobby}>
              <RefreshCcw size='1.55rem' /><span>Retry stream</span>
            </button>
          {:else if lobbyHostHasCopy && !($directShareStatus.file && SUPPORTS.isWebOS) && ($directShareStatus.state === 'available' || lobbyUseOwnCopy)}
            <button type='button' class='ui-btn ui-btn-primary empty-btn' on:click={switchToHostCopyInLobby}>
              <Play size='1.55rem' /><span>{$directShareStatus.file ? 'Stream from host' : "Use host's copy"}</span>
            </button>
          {/if}
          {#if !SUPPORTS.isAndroid && !SUPPORTS.isWebOS}
            <button type='button' class='ui-btn ui-btn-quiet empty-btn' disabled={openingEmptyFile} on:click={handleLobbyPickLocalVideo}>
              <FolderOpen size='1.55rem' /><span>{openingEmptyFile ? 'Opening…' : 'Open local file'}</span>
            </button>
          {/if}
          <button type='button' class='ui-btn empty-btn' class:ui-btn-primary={emptyLibraryOpen} class:ui-btn-quiet={!emptyLibraryOpen} on:click={() => { emptyLibraryOpen = !emptyLibraryOpen }}>
            <Library size='1.55rem' /><span>Pick from Library</span>
          </button>
        {/if}
        <button type='button' class='ui-btn ui-btn-quiet empty-btn' on:click={inviteLobby}>
          <UserPlus size='1.55rem' /><span>Copy invite</span>
        </button>
      </div>
      {#if lobbyPeerMatch}
        <div class='empty-peer-match'>
          <div class='empty-peer-copy'>
            <span class='empty-peer-label'>{lobbyPeerMatch.label}</span>
            <span class='empty-peer-name text-truncate' title={lobbyPeerMatch.candidate.name} use:cutText>{lobbyPeerMatch.candidate.name}</span>
          </div>
          <button type='button' class='ui-btn ui-btn-primary empty-peer-btn' disabled={openingEmptyFile} on:click={() => handleEmptyOpenCandidate(lobbyPeerMatch.candidate)}>
            <Play size='1.35rem' /><span>Use local copy</span>
          </button>
        </div>
      {/if}
      {#if emptyLibraryOpen}
        <div class='empty-library'>
          <div class='empty-lib-search-row'>
            <Search size='1.4rem' class='empty-lib-ico' />
            <input
              type='text'
              class='ui-input bg-dark-very-light empty-lib-input'
              placeholder='Filter downloaded episodes…'
              bind:value={emptyLibraryQuery}
              autocomplete='off'
            />
          </div>
          <div class='empty-lib-list'>
            {#if filteredEmptyLibrary.length}
              {#each filteredEmptyLibrary as item (item.id)}
                <button data-focus-tier='flat' type='button' class='empty-lib-row' disabled={openingEmptyFile} on:click={() => handleEmptyOpenCandidate(item)}>
                  <span class='empty-lib-title text-truncate' use:cutText>
                    {#if item.title}{item.title}{#if item.episode != null} · Ep {item.episode}{/if}{:else}{item.name}{/if}
                  </span>
                  {#if item.title}
                    <span class='empty-lib-sub text-truncate' use:cutText>{item.name}</span>
                  {/if}
                </button>
              {/each}
            {:else}
              <div class='empty-lib-empty'>{emptyLocalEpisodes.length ? 'No matching episodes.' : 'No downloaded episodes in Library yet.'}</div>
            {/if}
          </div>
        </div>
      {/if}
      {#if $directShareStatus.role === 'host' || ($directShareStatus.role === 'guest' && $directShareStatus.state !== 'available')}
        <div class='empty-direct-notice' role='note'>
          <TriangleAlert size='1.45rem' class='empty-direct-warn-ico' aria-hidden='true' />
          <span>{DIRECT_SHARE_NOTICE_BODY}</span>
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  /* Empty player stage when connected to Syncplay / Online Lobby without a loaded episode */
  .empty-stage {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 35;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 5.5rem 2.4rem 9.5rem;
    background: var(--dark-color);
  }
  .empty-drop-card {
    width: min(48rem, 100%);
    max-height: 100%;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    text-align: left;
    gap: 1rem;
    padding: 2.2rem 2.4rem;
    border-radius: 0.75rem;
    background: var(--dark-color-light);
    border: 0.1rem dashed hsla(var(--white-color-hsl), 0.16);
    cursor: pointer;
    transition: border-color 0.16s ease, background-color 0.16s ease;
  }
  @media (hover: hover) {
    .empty-drop-card:hover {
      border-color: hsla(var(--white-color-hsl), 0.28);
    }
  }
  @media (hover: hover) {
    .empty-lobby-card:hover {
      border-color: hsla(var(--white-color-hsl), 0.1);
    }
  }
  .empty-stage.drop-active .empty-drop-card {
    border-color: hsla(var(--white-color-hsl), 0.45);
    background: var(--dark-color-very-light);
  }
  .empty-lobby-card {
    border-style: solid;
    border-color: hsla(var(--white-color-hsl), 0.1);
    cursor: default;
  }
  .empty-direct-notice {
    display: flex;
    align-items: flex-start;
    gap: 0.7rem;
    margin-top: 0.8rem;
    padding: 0.9rem 1.15rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    text-align: left;
    font-size: 1.2rem;
    line-height: 1.45;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.72));
  }
  .empty-direct-notice :global(.empty-direct-warn-ico) {
    flex-shrink: 0;
    margin-top: 0.15rem;
    color: var(--warning-color);
  }
  .empty-drop-title {
    margin: 0;
    font-size: 1.9rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
    line-height: 1.25;
  }
  .empty-drop-sub {
    margin: 0;
    font-size: 1.38rem;
    line-height: 1.45;
    color: var(--dm-muted-text-color, hsla(var(--white-color-hsl), 0.66));
  }
  .empty-drop-actions {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    flex-wrap: wrap;
    gap: 0.8rem;
    margin-top: 0.6rem;
  }
  .empty-btn {
    --ui-btn-height: 3.6rem;
    --ui-btn-px: 1.5rem;
    --ui-btn-gap: 0.6rem;
    --ui-btn-font-size: 1.35rem;
    --ui-btn-font-weight: 600;
  }
  .empty-peer-match {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 1rem;
    margin-top: 0.8rem;
    padding: 1rem 1.2rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    border: 0;
    text-align: left;
  }
  .empty-peer-copy {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  .empty-peer-label {
    font-size: 1.15rem;
    font-weight: 700;
    color: hsla(var(--white-color-hsl), 0.7);
  }
  .empty-peer-name {
    font-size: 1.28rem;
    color: hsl(var(--white-color-hsl));
  }
  .empty-peer-btn {
    --ui-btn-height: 3.1rem;
    --ui-btn-px: 1.1rem;
    --ui-btn-gap: 0.45rem;
    --ui-btn-font-size: 1.25rem;
    --ui-btn-font-weight: 600;
    flex-shrink: 0;
  }
  .empty-library {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    margin-top: 0.6rem;
    padding-top: 1.1rem;
    border-top: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    text-align: left;
  }
  .empty-lib-search-row {
    position: relative;
    display: flex;
    align-items: center;
  }
  .empty-lib-search-row :global(.empty-lib-ico) {
    position: absolute;
    left: 1rem;
    color: hsla(var(--white-color-hsl), 0.45);
    pointer-events: none;
  }
  .empty-lib-input {
    --ui-input-height: 3.4rem;
    padding-left: 3.2rem;
    font-size: 1.28rem;
  }
  .empty-lib-list {
    max-height: 18rem;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .empty-lib-row {
    display: flex;
    flex-direction: column;
    gap: 0.12rem;
    padding: 0.6rem 0.85rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsl(var(--white-color-hsl));
    text-align: left;
    cursor: pointer;
  }
  @media (hover: hover) {
    .empty-lib-row:hover {
      background: hsla(var(--white-color-hsl), 0.08);
    }
  }
  .empty-lib-title {
    font-size: 1.28rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .empty-lib-sub {
    font-size: 1.12rem;
    color: hsla(var(--white-color-hsl), 0.5);
  }
  .empty-lib-empty {
    padding: 1rem 0.5rem;
    text-align: center;
    font-size: 1.25rem;
    color: hsla(var(--white-color-hsl), 0.48);
  }
  :global(:root.phone:not(.tv)) .empty-stage {
    padding: max(12px, var(--safe-area-top, 0px)) max(14px, var(--safe-area-right, 0px)) max(12px, var(--safe-area-bottom, 0px)) max(14px, var(--safe-area-left, 0px));
  }
  :global(:root.phone:not(.tv)) .empty-drop-card {
    padding: 14px;
  }
  :global(:root.phone:not(.tv)) .empty-btn,
  :global(:root.phone:not(.tv)) .empty-peer-btn {
    --ui-btn-height: 38px;
  }
  :global(:root.phone:not(.tv)) .empty-lib-input {
    --ui-input-height: 38px;
    min-height: 38px;
  }
  :global(:root.phone:not(.tv)) .empty-lib-row {
    min-height: 38px;
  }
  @media (max-height: 500px) {
    .empty-stage {
      padding: max(10px, var(--safe-area-top, 0px)) 16px max(10px, var(--safe-area-bottom, 0px));
    }
  }
  @media (max-height: 500px) {
    .empty-drop-card {
      padding: 14px;
    }
  }
  :global(:root.tv) .empty-lib-row:focus,
  :global(:root.gamepad-nav) .empty-lib-row:focus {
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .empty-lib-row:focus *,
  :global(:root.gamepad-nav) .empty-lib-row:focus * {
    color: var(--tv-ink-focus) !important;
  }
</style>
