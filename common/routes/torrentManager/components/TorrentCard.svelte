<script>
  import { Database, Clapperboard, Projector, EllipsisVertical } from 'lucide-svelte'
  import { onDestroy, onMount } from 'svelte'
  import { settings } from '@/modules/settings.js'
  import { fastPrettyBytes } from '@/modules/util.js'
  import { add, stage, unload, untrack, complete, reannounce, pause } from '@/modules/torrent.js'
  import { click } from '@/modules/lib/click.js'
  import { eta, createListener } from '@/modules/util.js'
  import { mediaCache } from '@/modules/cache.js'
  import NestedDropdown from '@/components/overlays/NestedDropdown.svelte'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import AnimeResolver from '@/modules/anime/animeresolver.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { getId } from '@/modules/anime/animehash.js'
  import { modal } from '@/modules/navigation.js'

  export let data
  export let current = false
  export let completed = false
  export let disableRescan = false
  export let containerEl
  /** Show seeders / ratio / up speed / etc. */
  export let showAdvanced = false

  const infoHash = data.infoHash

  function ratioType (ratio, progress) {
    if ((Math.round(ratio * 100) / 100 <= 0 || progress < 1) && !data.incomplete) return 'Leeching'
    else if (ratio < 0.5) return 'Leecher'
    else if (ratio < 1.0) return 'Fair'
    else if (ratio < 2.5) return 'Good'
    return 'Seeder'
  }

  let resolved
  $: resolvedInfo = data.infoHash
  $: resolved = getResolvedId(resolvedInfo)
  window.addEventListener('fileEdit', () => getResolvedId(data.infoHash))
  function getResolvedId (hash) {
    return getId(hash, { client: true }, true)
  }

  $: resolvedId = resolved?.mediaId
  $: episode = resolved?.files?.length <= 1 ? !resolved?.files?.length ? resolved?.episode : (Number.isFinite(Number(resolved?.files?.[0]?.episode)) ? Number(resolved?.files?.[0]?.episode) : resolved?.episode) : null
  $: episodeRange = resolved?.files?.length <= 1 ? !resolved?.files?.length ? (resolved?.episodeRange && `${resolved.episodeRange.first} ~ ${resolved.episodeRange.last}`) : (resolved?.files?.[0]?.episodeRange && `${resolved?.files?.[0].episodeRange.first} ~ ${resolved?.files?.[0].episodeRange.last}`) || (resolved?.episodeRange && `${resolved.episodeRange.first} ~ ${resolved.episodeRange.last}`) : null
  $: search = $mediaCache[resolvedId] ? { media: $mediaCache[resolvedId], episode, episodeRange } : null

  function viewMedia () {
    modal.open(modal.ANIME_DETAILS, $mediaCache[resolvedId])
  }

  function pauseTorrent () {
    if (!infoHash) return
    pause(infoHash)
  }

  function resumeTorrent () {
    if (!infoHash) return
    stage(infoHash, null, infoHash)
  }

  function removeFromList () {
    if (!infoHash) return
    untrack(infoHash, { destroyStore: false })
  }

  function removeFromDisk () {
    if (!infoHash) return
    const label = data.name ? AnimeResolver.cleanFileName(data.name) : infoHash
    if (typeof window !== 'undefined' && !window.confirm(`Remove "${label}" from the list and delete its files from disk?`)) return
    untrack(infoHash, { destroyStore: true })
  }

  /** Left-click: pause active torrents, resume completed ones. */
  function handleClick () {
    if (!infoHash || menuOpen) return
    if (completed) resumeTorrent()
    else pauseTorrent()
  }

  let viewOptions = false
  let menuOpen = false
  let menuX = 0
  let menuY = 0

  function portal (node) {
    document.body.appendChild(node)
    return {
      destroy () {
        node.remove()
      }
    }
  }

  function openMenu (e) {
    e.preventDefault()
    e.stopPropagation()
    if (!infoHash) return
    menuX = Math.min(e.clientX, window.innerWidth - 260)
    menuY = Math.min(e.clientY, window.innerHeight - 320)
    menuOpen = true
    viewOptions = false
  }

  function closeMenu () {
    menuOpen = false
  }

  function runMenu (fn) {
    closeMenu()
    fn?.()
  }

  $: canResume = completed && !!infoHash && !disableRescan && (data.incomplete || data.paused || settings.value.seedingLimit > 1)
  $: canPause = !completed && !!infoHash
  $: menuItems = [
    ...(canPause ? [{ label: 'Pause', close: true, onSelect: () => pauseTorrent() }] : []),
    ...(canResume ? [{ label: (data.incomplete || data.paused) ? 'Resume' : 'Start Seeding', close: true, onSelect: () => resumeTorrent() }] : []),
    ...(!current && !completed && infoHash ? [{ label: 'Play', close: true, onSelect: () => add(infoHash, search, infoHash) }] : []),
    ...(current && infoHash ? [{ label: 'Stop Playing', close: true, onSelect: () => unload(infoHash, true) }] : []),
    ...(!completed && !current && data.progress < 1 && settings.value.torrentPersist && infoHash ? [{ label: 'Stop Download', close: true, onSelect: () => unload(infoHash, true) }] : []),
    ...(!completed && !current && data.progress === 1 && settings.value.torrentPersist && infoHash ? [{ label: 'Stop Seeding', close: true, onSelect: () => complete(infoHash) }] : []),
    { type: 'separator' },
    ...(infoHash ? [{ label: 'Remove from list', close: true, onSelect: () => removeFromList() }] : []),
    ...(infoHash ? [{ label: 'Remove from disk', close: true, onSelect: () => removeFromDisk() }] : []),
    { type: 'separator' },
    ...(resolvedId && $mediaCache[resolvedId] ? [{ label: 'View Media', close: true, onSelect: () => viewMedia() }] : []),
    ...(!completed && infoHash ? [{ label: 'Reannounce', close: true, onSelect: () => reannounce(infoHash) }] : []),
    ...(data.magnetURI ? [{ label: 'Copy Magnet', close: true, onSelect: () => copyToClipboard(data.magnetURI, 'magnet URL') }] : [])
  ].filter((item, i, arr) => !(item.type === 'separator' && (i === 0 || i === arr.length - 1 || arr[i - 1]?.type === 'separator')))

  const { reactive, init } = createListener([`react-${infoHash}`])
  onMount(() => init(true))
  onDestroy(() => init(false, true))

  $: progressPct = data.size && !data.missing_pieces ? Math.min(100, Math.max(0, (data.progress || 0) * 100)) : 0
  $: progressLabel = data.size && !data.missing_pieces ? `${progressPct.toFixed(1)}%` : (data.missing_pieces ? '—' : '0.0%')
  $: statusLabel = completed
    ? (data.paused ? 'Paused' : (data.incomplete ? (data.missing_pieces ? 'Missing Pieces' : 'Incomplete') : 'Completed'))
    : data.progress === 1
      ? 'Seeding'
      : data.size && (data.downloadSpeed || data.uploadSpeed)
        ? 'Downloading'
        : !(data.downloadSpeed || data.uploadSpeed) && data.eta > 1000 && data.eta < Infinity && data.progress < 1 && !settings.value.torrentStreamedDownload
          ? 'Scanning'
          : data.name ? 'Stalled' : '—'
  $: etaLabel = data.eta > 0 && data.progress < 1 ? eta(new Date(Date.now() + data.eta)) : '∞'
  $: downLabel = completed ? '—' : `${fastPrettyBytes(data.downloadSpeed || 0)}/s`
  $: upLabel = completed ? '—' : `${fastPrettyBytes(data.uploadSpeed || 0)}/s`
  $: ratioLabel = !completed && data.name
    ? `${(data.progress ? ((Math.ceil((data.ratio || 0) * 100) / 100)?.toFixed(2)) : '0.00')}`
    : (data.incomplete && !data.missing_pieces ? '0.01' : '—')
  $: sizeLabel = fastPrettyBytes(data.size)
</script>

<div
  role='button'
  tabindex='0'
  class='torrent-card'
  class:not-reactive={!$reactive || viewOptions || menuOpen}
  class:bg-error={completed && data.incomplete && !data.paused}
  class:current={current}
  class:option={!!infoHash}
  class:pointer={!!infoHash}
  aria-label={completed ? 'Resume torrent' : 'Pause torrent'}
  use:click={handleClick}
  on:contextmenu={openMenu}
  on:keydown={(e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      handleClick()
    }
  }}
>
  <div class='card-top'>
    <div class='name-block mw-0 flex-1'>
      {#if resolvedId && $mediaCache[resolvedId]}
        <div class='title-line font-weight-bold' title={`${anilistClient.title($mediaCache[resolvedId])}${(episode || episode === 0) ? ` Episode ${episode}` : ''}`}>
          {#if episodeRange || episode || episode === 0}
            <span class='ep-badge'><Clapperboard size='1.5rem' /><span>{episodeRange || episode}</span></span>
          {:else if $mediaCache[resolvedId]?.format === 'MOVIE'}
            <span class='ep-badge'><Projector size='1.5rem' /></span>
          {:else}
            <span class='ep-badge'><Database size='1.5rem' /></span>
          {/if}
          <span class='title-text'>{anilistClient.title($mediaCache[resolvedId])}</span>
        </div>
      {/if}
      <div class='file-line text-muted' title={data.name && AnimeResolver.cleanFileName(data.name)}>
        {(data.name && AnimeResolver.cleanFileName(data.name)) || '—'}
      </div>
    </div>

    <div class='react-{infoHash} menu-slot' class:d-none={!infoHash} on:click|stopPropagation>
      <NestedDropdown title='Options' direction='left' alignStart={true} panelWidth={22} panelHeightPadding={6} {containerEl} bind:isOpen={viewOptions} items={menuItems}>
        <span class='menu-btn' title='Options'>
          <EllipsisVertical size='1.8rem' />
        </span>
      </NestedDropdown>
    </div>
  </div>

  <div class='progress-block'>
    <div class='progress-track'>
      <div class='progress-fill' class:done={progressPct >= 100} class:paused={completed && data.paused} style='width: {progressPct}%'></div>
    </div>
  </div>

  <div class='stats-row'>
    <div class='stat'>
      <span class='stat-label'>Progress</span>
      <span class='stat-value'>{progressLabel}</span>
      <span class='stat-sub text-muted'>{statusLabel}</span>
    </div>
    <div class='stat'>
      <span class='stat-label'>Down</span>
      <span class='stat-value'>{downLabel}</span>
    </div>
    <div class='stat'>
      <span class='stat-label'>ETA</span>
      <span class='stat-value'>{etaLabel}</span>
    </div>
  </div>

  {#if showAdvanced}
    <div class='advanced-row'>
      <div class='stat'>
        <span class='stat-label'>Size</span>
        <span class='stat-value sm'>{sizeLabel}</span>
      </div>
      <div class='stat'>
        <span class='stat-label'>Ratio</span>
        <span class='stat-value sm'>{ratioLabel}<span class='text-muted'> {data.name && !completed ? ratioType(data.ratio || 0, data.progress) : ''}</span></span>
      </div>
      <div class='stat'>
        <span class='stat-label'>Up</span>
        <span class='stat-value sm'>{upLabel}</span>
      </div>
      <div class='stat'>
        <span class='stat-label'>Seeders</span>
        <span class='stat-value sm'>{completed ? '—' : `${data.numSeeders || 0}`}<span class='text-muted'>{completed ? '' : ` (${data.totalSeeders || 0})`}</span></span>
      </div>
      <div class='stat'>
        <span class='stat-label'>Leechers</span>
        <span class='stat-value sm'>{completed ? '—' : `${data.numLeechers || 0}`}<span class='text-muted'>{completed ? '' : ` (${data.numPeers || 0})`}</span></span>
      </div>
    </div>
  {/if}
</div>

{#if menuOpen}
  <div class='menu-layer' use:portal>
    <button type='button' class='menu-backdrop' aria-label='Close menu' on:click={closeMenu} on:contextmenu|preventDefault={closeMenu}></button>
    <div class='card-menu' style='left: {menuX}px; top: {menuY}px;' role='menu'>
      {#each menuItems as item, i (item.type === 'separator' ? `sep-${i}` : item.label)}
        {#if item.type === 'separator'}
          <div class='menu-sep'></div>
        {:else}
          <button type='button' class='card-menu-item' disabled={item.disabled} on:click={() => runMenu(item.onSelect)}>
            {item.label}
          </button>
        {/if}
      {/each}
    </div>
  </div>
{/if}

<style>
  .torrent-card {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 1.1rem 1.2rem;
    margin-bottom: 0.65rem;
    border-radius: 0.55rem;
    border: 0.1rem solid rgba(255, 255, 255, 0.08);
    background: rgba(0, 0, 0, 0.22);
    color: inherit;
    text-align: left;
    width: 100%;
    scale: 1 !important;
    transform: none !important;
  }
  .torrent-card.option:hover {
    background: rgba(255, 255, 255, 0.04);
    border-color: rgba(255, 255, 255, 0.14);
  }
  .torrent-card.current {
    border-color: var(--quaternary-color, #5eb0ef);
  }
  .card-top {
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
  }
  .name-block {
    min-width: 0;
  }
  .title-line {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    font-size: 1.4rem;
    line-height: 1.3;
    color: #fff;
  }
  .title-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ep-badge {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    flex-shrink: 0;
    padding: 0.2rem 0.45rem;
    border-radius: 0.3rem;
    background: hsla(var(--primary-color-hsl, 350, 80%, 50%), 0.22);
    font-size: 1.15rem;
    font-weight: 700;
  }
  .file-line {
    margin-top: 0.25rem;
    font-size: 1.2rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .menu-slot {
    flex-shrink: 0;
  }
  .menu-btn {
    display: grid;
    place-items: center;
    width: 2.8rem;
    height: 2.8rem;
    border-radius: 0.4rem;
    color: rgba(255, 255, 255, 0.55);
  }
  .menu-btn:hover {
    background: rgba(255, 255, 255, 0.06);
    color: #fff;
  }
  .progress-block {
    width: 100%;
  }
  .progress-track {
    width: 100%;
    height: 0.65rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    overflow: hidden;
    box-shadow: inset 0 0 0 0.1rem rgba(255, 255, 255, 0.05);
  }
  .progress-fill {
    height: 100%;
    border-radius: inherit;
    background: linear-gradient(90deg, #2f6f9a, #5eb0ef);
    transition: width 0.2s ease;
  }
  .progress-fill.done {
    background: linear-gradient(90deg, #2f6f4e, #4caf7a);
  }
  .progress-fill.paused {
    background: linear-gradient(90deg, #6a6a72, #9a9aa3);
  }
  .stats-row,
  .advanced-row {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.75rem 1rem;
  }
  .advanced-row {
    grid-template-columns: repeat(5, minmax(0, 1fr));
    padding-top: 0.65rem;
    border-top: 0.1rem solid rgba(255, 255, 255, 0.07);
  }
  .stat {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    min-width: 0;
  }
  .stat-label {
    font-size: 1.1rem;
    font-weight: 700;
    letter-spacing: 0.02em;
    text-transform: uppercase;
    color: rgba(255, 255, 255, 0.45);
  }
  .stat-value {
    font-size: 1.45rem;
    font-weight: 700;
    color: #fff;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .stat-value.sm {
    font-size: 1.3rem;
    font-weight: 600;
  }
  .stat-sub {
    font-size: 1.15rem;
  }
  .menu-layer {
    position: fixed;
    inset: 0;
    z-index: 100000;
  }
  .menu-backdrop {
    position: absolute;
    inset: 0;
    border: 0;
    background: transparent;
    padding: 0;
  }
  .card-menu {
    position: fixed;
    z-index: 100001;
    min-width: 20rem;
    padding: 0.4rem 0;
    border-radius: 0.5rem;
    background: #222327;
    border: 0.1rem solid rgba(255, 255, 255, 0.12);
    box-shadow: 0 0.8rem 2.4rem rgba(0, 0, 0, 0.45);
  }
  .card-menu-item {
    display: flex;
    align-items: center;
    width: 100%;
    border: 0;
    background: transparent;
    color: #e8e8ea;
    padding: 0.75rem 1.2rem;
    font-size: 1.3rem;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
  }
  .card-menu-item:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.08);
    scale: 1 !important;
  }
  .card-menu-item:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .menu-sep {
    height: 0.1rem;
    margin: 0.35rem 0;
    background: rgba(255, 255, 255, 0.1);
  }
  @media (max-width: 720px) {
    .advanced-row {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
