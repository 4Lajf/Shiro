<script>
  import { Database, Clapperboard, Projector, EllipsisVertical, ChevronRight, ChevronLeft, ChevronDown, X, PencilLine, Play } from 'lucide-svelte'
  import { onDestroy, onMount, tick } from 'svelte'
  import { settings } from '@/modules/settings.js'
  import { fastPrettyBytes } from '@/modules/util.js'
  import { add, stage, unload, untrack, complete, reannounce, pause, setDownloadPriority, dropEpisode, episodeRowMemory, episodePickerGate, stagedTargetMemory } from '@/modules/torrent.js'
  import { episodeRowsForCard, episodeListSummary, episodePickerCandidate, pickerAutoOpenKey, shouldAutoOpenPicker, isEpisodeNumber } from '@/modules/torrentEpisodes.js'
  import { click } from '@/modules/lib/click.js'
  import { eta, createListener } from '@/modules/util.js'
  import { mediaCache } from '@/modules/cache.js'
  import NestedDropdown from '@/components/overlays/NestedDropdown.svelte'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import AnimeResolver from '@/modules/anime/animeresolver.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { getId } from '@/modules/anime/animehash.js'
  import { modal, page } from '@/modules/navigation.js'
  import { openEpisodePicker } from '@/modals/episode/EpisodePickerModal.svelte'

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
  // A picker or file-editor correction re-reads the mapping, so the rows show the new number.
  const onFileEdit = () => { resolved = getResolvedId(data.infoHash) }
  window.addEventListener('fileEdit', onFileEdit)
  onDestroy(() => window.removeEventListener('fileEdit', onFileEdit))
  function getResolvedId (hash) {
    return getId(hash, { client: true }, true)
  }

  /**
   * A staged torrent has no animehash mapping until something plays it (`stage()` writes none
   * on purpose), so the entry it was queued for stands in: without an entry there is nothing
   * for "Wrong episode?" or the automatic picker to list.
   */
  $: stagedTarget = stagedTargetMemory.recall(data.infoHash)
  $: resolvedId = resolved?.mediaId ?? stagedTarget?.mediaId
  $: stagedEpisode = isEpisodeNumber(resolved?.episode) ? Number(resolved.episode) : stagedTarget?.episode ?? null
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

  let viewOptions = false
  let menuOpen = false
  let menuX = 0
  let menuY = 0
  let lastMenuX = 0
  let lastMenuY = 0
  let menuEl = null
  let menuLayerEl = null
  /** @type {{ label: string, items: any[] }[]} */
  let menuStack = []
  let pressed = false
  let pressTimer

  /** Soft-stopped / incomplete completed torrents are treated as paused. */
  $: isPausedState = !!(completed && (data.paused || data.incomplete))

  function ensureBody (node) {
    if (node && node.parentNode !== document.body) document.body.appendChild(node)
  }

  function portal (node) {
    ensureBody(node)
    return {
      update () { ensureBody(node) },
      destroy () {
        if (node.parentNode) node.parentNode.removeChild(node)
      }
    }
  }

  function setPressed (on) {
    pressed = on
    clearTimeout(pressTimer)
    if (on) {
      pressTimer = setTimeout(() => { pressed = false }, 180)
      pressTimer.unref?.()
    }
  }

  function onPointerDown (e) {
    if (e.button !== 0 || !infoHash || menuOpen) return
    setPressed(true)
  }

  /** Left-click: pause active torrents, resume completed ones. */
  function handleClick () {
    if (!infoHash || menuOpen) return
    setPressed(true)
    // Let the press animation paint before pause/resume remounts the row.
    const run = () => {
      if (completed) resumeTorrent()
      else pauseTorrent()
    }
    requestAnimationFrame(() => setTimeout(run, 90))
  }

  onDestroy(() => clearTimeout(pressTimer))

  function clampMenu (clientX, clientY) {
    if (!menuEl) return
    const pad = 8
    const w = menuEl.offsetWidth || 220
    const h = menuEl.offsetHeight || 200
    let x = Math.min(Math.max(pad, clientX), Math.max(pad, window.innerWidth - w - pad))
    let y = Math.min(Math.max(pad, clientY), Math.max(pad, window.innerHeight - h - pad))

    menuEl.style.position = 'fixed'
    menuEl.style.left = `${x}px`
    menuEl.style.top = `${y}px`

    const rect = menuEl.getBoundingClientRect()
    const dx = x - rect.left
    const dy = y - rect.top
    if (dx || dy) {
      x += dx
      y += dy
      menuEl.style.left = `${x}px`
      menuEl.style.top = `${y}px`
    }

    menuX = x
    menuY = y
  }

  async function placeMenu (clientX = lastMenuX, clientY = lastMenuY) {
    lastMenuX = clientX
    lastMenuY = clientY
    menuX = clientX
    menuY = clientY
    menuStack = [{ label: 'Options', items: menuItems }]
    menuOpen = true
    viewOptions = false
    await tick()
    ensureBody(menuLayerEl)
    clampMenu(clientX, clientY)
    requestAnimationFrame(() => {
      ensureBody(menuLayerEl)
      clampMenu(clientX, clientY)
    })
  }

  function openMenu (e) {
    e.preventDefault()
    e.stopPropagation()
    if (!infoHash) return
    placeMenu(e.clientX, e.clientY)
  }

  function closeMenu () {
    menuOpen = false
    menuStack = []
  }

  function runMenu (item) {
    if (item?.disabled || item?.type === 'separator') return
    if (item?.children?.length) {
      menuStack = [...menuStack, { label: item.label, items: item.children }]
      tick().then(() => clampMenu(lastMenuX, lastMenuY))
      return
    }
    closeMenu()
    item?.onSelect?.()
  }

  function menuBack () {
    if (menuStack.length <= 1) {
      closeMenu()
      return
    }
    menuStack = menuStack.slice(0, -1)
    tick().then(() => clampMenu(lastMenuX, lastMenuY))
  }

  $: canResume = completed && !!infoHash && !disableRescan && (data.incomplete || data.paused || settings.value.seedingLimit > 1)
  $: canPause = !completed && !!infoHash
  $: currentPriority = data.priority || 'normal'
  $: canSetPriority = !completed && !!infoHash && (data.progress ?? 0) < 1
  $: menuItems = [
    ...(canPause ? [{ label: 'Pause Download', close: true, onSelect: () => pauseTorrent() }] : []),
    ...(canResume ? [{ label: isPausedState ? 'Resume' : 'Start Seeding', close: true, onSelect: () => resumeTorrent() }] : []),
    ...(!current && !completed && infoHash ? [{ label: 'Play', close: true, onSelect: () => add(infoHash, search, infoHash) }] : []),
    ...(current && infoHash ? [{ label: 'Stop Playing', close: true, onSelect: () => unload(infoHash, true) }] : []),
    ...(!completed && !current && data.progress === 1 && settings.value.torrentPersist && infoHash ? [{ label: 'Stop Seeding', close: true, onSelect: () => complete(infoHash) }] : []),
    ...(canSetPriority ? [
      { type: 'separator' },
      {
        label: 'Priority',
        children: [
          { label: 'Low', value: currentPriority === 'low' ? '✓' : undefined, close: true, onSelect: () => setDownloadPriority(infoHash, 'low') },
          { label: 'Normal', value: currentPriority === 'normal' ? '✓' : undefined, close: true, onSelect: () => setDownloadPriority(infoHash, 'normal') },
          { label: 'High', value: currentPriority === 'high' ? '✓' : undefined, close: true, onSelect: () => setDownloadPriority(infoHash, 'high') }
        ]
      }
    ] : []),
    { type: 'separator' },
    ...(infoHash ? [{ label: 'Remove from list', close: true, onSelect: () => removeFromList() }] : []),
    ...(infoHash ? [{ label: 'Remove from disk', close: true, onSelect: () => removeFromDisk() }] : []),
    { type: 'separator' },
    ...(resolvedId && $mediaCache[resolvedId] ? [{ label: 'View Media', close: true, onSelect: () => viewMedia() }] : []),
    ...(!completed && infoHash ? [{ label: 'Reannounce', close: true, onSelect: () => reannounce(infoHash) }] : []),
    ...(data.magnetURI ? [{ label: 'Copy Magnet', close: true, onSelect: () => copyToClipboard(data.magnetURI, 'magnet URL') }] : [])
  ].filter((item, i, arr) => !(item.type === 'separator' && (i === 0 || i === arr.length - 1 || arr[i - 1]?.type === 'separator')))

  $: activeMenuItems = menuStack[menuStack.length - 1]?.items || menuItems
  $: menuDepth = menuStack.length

  const { init } = createListener([`react-${infoHash}`])
  onMount(() => init(true))
  onDestroy(() => init(false, true))

  $: progressPct = data.size && !data.missing_pieces ? Math.min(100, Math.max(0, (data.progress || 0) * 100)) : 0
  $: progressLabel = data.size && !data.missing_pieces ? `${progressPct.toFixed(1)}%` : (data.missing_pieces ? '—' : '0.0%')
  $: statusLabel = completed
    ? (data.missing_pieces
      ? 'Missing Pieces'
      : isPausedState
        ? 'Paused'
        : 'Completed')
    : data.priorityPaused
      ? 'Queued'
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

  /**
   * The tracked unit is an episode, not a torrent.
   *
   * A batch ranks the same as a single episode precisely because only the wanted files come
   * down out of it, and a single bar over the pack hides that — it reads as "downloading 12
   * episodes" when eleven of them were never selected. The worker reports one row per video
   * file; the ones it is not fetching stay listed, greyed, so the pack's size still adds up.
   */
  $: liveRows = Array.isArray(data.episodes) ? data.episodes : []
  /**
   * The worker reports rows only while a torrent is staged. A completed or seeding card lists
   * the rows it last reported (or the stored file mappings), so the tracker and its buttons
   * do not vanish the moment the download finishes (`episodeRowsForCard`).
   */
  $: remembered = liveRows.length ? null : episodeRowMemory.recall(data.infoHash)
  $: finished = !!(completed && !data.incomplete && !data.missing_pieces && (data.progress ?? 0) >= 1)
  $: episodeRows = episodeRowsForCard({ liveRows, remembered, mappingFiles: resolved?.files, finished })
  $: wantedRows = episodeRows.filter((row) => row.wanted)
  $: summary = episodeListSummary(episodeRows, { completed, finished })
  $: wholePackFallback = !!(data.wholePackFallback || (!liveRows.length && remembered?.wholePackFallback))
  /**
   * Every download lists its episodes, a single file too: the row is where "Wrong episode?"
   * lives, and a one-file torrent can be mislabelled as easily as a pack. Folded by default.
   */
  $: hasEpisodeList = episodeRows.length > 0
  let episodesOpen = false
  /**
   * The fallback opens the list by itself.
   *
   * `selectWantedFiles` selects every video file when it cannot tell which one holds the
   * wanted episode, so on this path the whole pack really is coming down. That is the one
   * moment a collapsed summary would be actively misleading, so it is also the one moment
   * the list opens without being asked.
   */
  $: if (data.wholePackFallback) episodesOpen = true

  function epLabel (row) {
    if (row.episode != null) return `ep ${String(row.episode).padStart(2, '0')}`
    return row.name.length > 42 ? `${row.name.slice(0, 41)}…` : row.name
  }

  /**
   * The correction the whole-pack fallback makes necessary.
   *
   * When the wanted episode could not be matched to a file, every video file is fetched and
   * the rows are labelled by whatever the parser could read off their names — which, on the
   * pack that triggered the fallback, is by definition not much. Re-pointing the mapping is
   * the fix: the bytes are already coming down, only the number is wrong.
   */
  function fixEpisode (row) {
    if (!infoHash || !row.fileHash || !resolvedId) return
    openEpisodePicker({
      infoHash,
      fileHash: row.fileHash,
      name: row.name,
      episode: row.episode,
      mediaId: resolvedId,
      currentMediaId: row.mediaId ?? resolvedId,
      // Nothing is downloading from this pack: the answer also stages the chosen episode.
      restageOnChoice: !completed && !!data.selectionVetoed,
      // Its other files keep the torrent on its own entry when this one is re-pointed.
      fileCount: episodeRows.length
    })
  }

  /** The veto warning's own way in, for when the picker did not open by itself. */
  function chooseVetoedEpisode () {
    const row = episodePickerCandidate(episodeRows, { selectionVetoed: true })?.row
    if (row) fixEpisode(row)
  }

  /**
   * The picker opens by itself when the downloads side cannot tell which file is which
   * (`episodePickerCandidate`): once per torrent and staged episode, never in the player,
   * never over another modal, never for a finished download (`shouldAutoOpenPicker`).
   */
  $: pickerCandidate = hasEpisodeList && !completed
    ? episodePickerCandidate(episodeRows, { wholePackFallback: !!data.wholePackFallback, selectionVetoed: !!data.selectionVetoed, stagedEpisode, episodeCount: $mediaCache[resolvedId]?.episodes })
    : null
  $: autoOpenPicker(pickerCandidate, $page, $modal)
  function autoOpenPicker (candidate, currentPage, modals) {
    if (!candidate) return
    const key = pickerAutoOpenKey(infoHash, stagedEpisode)
    if (!shouldAutoOpenPicker({
      candidate,
      key,
      alreadyShown: episodePickerGate.has(key),
      lastAutoOpenAt: episodePickerGate.lastAt,
      completed,
      page: currentPage,
      modalCount: Object.keys(modals || {}).length,
      // The picker lists the entry's episodes, so it needs the entry itself, not only its id.
      mediaId: $mediaCache[resolvedId] ? resolvedId : null
    })) return
    episodePickerGate.mark(key)
    episodesOpen = true
    fixEpisode(candidate.row)
  }

  /**
   * Play this child file, not whichever episode the parser / list-status would prefer.
   *
   * `add` promotes an already-staging torrent into the player and republishes its files;
   * `fileHash` is the pin MediaHandler honours so the whole-pack fallback still plays the
   * row you clicked rather than the first mis-labelled one.
   */
  function playRow (row) {
    const media = resolvedId ? $mediaCache[resolvedId] : null
    if (!infoHash || !media || !row.fileHash) return
    add(infoHash, {
      media,
      episode: row.episode,
      fileHash: row.fileHash
    }, infoHash)
  }

  function dropRow (row) {
    if (!infoHash) return
    const label = row.episode != null ? `episode ${row.episode}` : row.name
    const last = wantedRows.length <= 1
    const question = last
      ? `Stop downloading ${label}? It is the last one left, so the torrent is removed from the list. Files already downloaded are kept.`
      : `Stop downloading ${label}? Files already downloaded are kept.`
    if (typeof window !== 'undefined' && !window.confirm(question)) return
    dropEpisode(infoHash, row.index)
  }
</script>

<div
  role='button'
  tabindex='0'
  class='torrent-card'
  class:pressed={pressed}
  class:not-reactive={viewOptions || menuOpen}
  class:current={current}
  class:option={!!infoHash}
  class:pointer={!!infoHash}
  aria-label={completed ? 'Resume torrent' : 'Pause torrent'}
  use:click={handleClick}
  on:pointerdown={onPointerDown}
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
          {#if canSetPriority && currentPriority !== 'normal'}
            <span class='priority-badge' class:high={currentPriority === 'high'} class:low={currentPriority === 'low'}>
              {currentPriority === 'high' ? 'High' : 'Low'}
            </span>
          {/if}
        </div>
      {:else if canSetPriority && currentPriority !== 'normal'}
        <div class='title-line font-weight-bold'>
          <span class='priority-badge' class:high={currentPriority === 'high'} class:low={currentPriority === 'low'}>
            {currentPriority === 'high' ? 'High' : 'Low'}
          </span>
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
      <div class='progress-fill' class:done={progressPct >= 100 && !isPausedState} class:paused={isPausedState} style='width: {progressPct}%'></div>
    </div>
  </div>

  {#if hasEpisodeList}
    <div class='episode-block' on:click|stopPropagation on:keydown|stopPropagation role='presentation'>
      <button
        type='button'
        class='episode-toggle'
        aria-expanded={episodesOpen}
        use:click={() => { episodesOpen = !episodesOpen }}
      >
        <svelte:component this={episodesOpen ? ChevronDown : ChevronRight} size='1.4rem' class='flex-shrink-0' />
        <span class='episode-count'>{summary.head}</span>
        {#if summary.skipped}
          <span class='episode-skipped text-muted'>{summary.skipped}</span>
        {/if}
      </button>
      {#if wholePackFallback}
        <p class='episode-warning'>
          {#if completed}
            The episode this was staged for could not be matched to a file, so the whole pack was
            downloaded.
          {:else}
            The episode this was staged for could not be matched to a file, so the whole pack is
            downloading.
          {/if}
        </p>
      {/if}
      {#if !completed && data.selectionVetoed}
        <p class='episode-warning'>
          No file in this pack could be matched to the episode it was queued for, so nothing is
          downloading from it yet. Pick which file it is and that file is fetched.
          {#if resolvedId}
            <button type='button' class='episode-choose ml-5' use:click={chooseVetoedEpisode}>Choose episode</button>
          {/if}
        </p>
      {/if}
      {#if episodesOpen}
        <ul class='episode-list'>
          {#each episodeRows as row (row.index != null ? `i${row.index}` : `h${row.fileHash}`)}
            <li class='episode-row' class:skipped={!row.wanted} title={row.name}>
              <span class='episode-name'>{epLabel(row)}</span>
              <span class='episode-size text-muted'>{row.size ? fastPrettyBytes(row.size) : '—'}</span>
              <span class='episode-track'>
                <span class='episode-fill' class:done={row.done} style='width: {Math.round((row.wanted ? row.progress : 0) * 100)}%'></span>
              </span>
              <!-- `done` is the client's own per-file flag. The bar beside it is derived from
                   piece completion over the file's byte range, and pieces straddle file
                   boundaries — good enough to watch, never good enough to call it finished. -->
              <span class='episode-pct text-muted'>
                {#if !row.wanted}skipped{:else if row.done}done{:else}{Math.round(row.progress * 100)}%{/if}
              </span>
              {#if row.fileHash && resolvedId}
                <button
                  type='button'
                  class='episode-play'
                  title='Play this episode'
                  aria-label={`Play ${epLabel(row)}`}
                  use:click={() => playRow(row)}
                >
                  <Play size='1.4rem' />
                </button>
              {:else}
                <span class='episode-drop-spacer'></span>
              {/if}
              {#if row.fileHash && resolvedId}
                <button
                  type='button'
                  class='episode-fix'
                  title='Wrong episode? Pick the right one'
                  aria-label={`Change which episode ${epLabel(row)} is`}
                  use:click={() => fixEpisode(row)}
                >
                  <PencilLine size='1.4rem' />
                </button>
              {:else}
                <span class='episode-drop-spacer'></span>
              {/if}
              {#if row.wanted && !completed && row.index != null}
                <button
                  type='button'
                  class='episode-drop'
                  title='Stop downloading this episode'
                  aria-label={`Stop downloading ${epLabel(row)}`}
                  use:click={() => dropRow(row)}
                >
                  <X size='1.4rem' />
                </button>
              {:else}
                <span class='episode-drop-spacer'></span>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}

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
  <div class='menu-layer' bind:this={menuLayerEl} use:portal>
    <button type='button' class='menu-backdrop' aria-label='Close menu' on:click={closeMenu} on:contextmenu|preventDefault={closeMenu}></button>
    <div
      bind:this={menuEl}
      class='card-menu'
      style='position: fixed; left: {menuX}px; top: {menuY}px; z-index: 100001;'
      role='menu'
    >
      {#if menuDepth > 1}
        <button type='button' class='card-menu-item menu-back' on:click={menuBack}>
          <ChevronLeft size='1.4rem' class='mr-5' />
          {menuStack[menuDepth - 1]?.label || 'Back'}
        </button>
        <div class='menu-sep'></div>
      {/if}
      {#each activeMenuItems as item, i (item.type === 'separator' ? `sep-${i}` : item.label)}
        {#if item.type === 'separator'}
          <div class='menu-sep'></div>
        {:else}
          <button type='button' class='card-menu-item' disabled={item.disabled} on:click={() => runMenu(item)}>
            <span class='menu-item-label'>{item.label}</span>
            {#if item.value}
              <span class='menu-item-value text-muted'>{item.value}</span>
            {/if}
            {#if item.children?.length}
              <ChevronRight size='1.4rem' class='menu-chevron' />
            {/if}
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
    transform: translateY(0) scale(1);
    transition: transform 0.12s ease, box-shadow 0.12s ease, filter 0.12s ease, background 0.15s ease, border-color 0.15s ease;
  }
  .torrent-card.option:hover {
    background: rgba(255, 255, 255, 0.04);
    border-color: rgba(255, 255, 255, 0.14);
  }
  .torrent-card:active:not(.not-reactive),
  .torrent-card.pressed:not(.not-reactive) {
    transform: translateY(0.12rem) scale(0.985) !important;
    filter: brightness(0.88) contrast(1.05) !important;
    box-shadow: inset 0 0.15rem 0.6rem rgba(0, 0, 0, 0.28) !important;
    background: rgba(255, 255, 255, 0.06);
  }
  .torrent-card.current {
    background: rgba(255, 255, 255, 0.06);
    border-color: rgba(255, 255, 255, 0.22);
  }
  .priority-badge {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    padding: 0.15rem 0.4rem;
    border-radius: 0.3rem;
    font-size: 1.05rem;
    font-weight: 700;
    letter-spacing: 0.02em;
    text-transform: uppercase;
  }
  .priority-badge.high {
    background: hsla(145, 55%, 40%, 0.28);
    color: #8fdfb0;
  }
  .priority-badge.low {
    background: hsla(30, 40%, 40%, 0.28);
    color: #e0c090;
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
  .episode-block {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .episode-toggle {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0;
    margin: 0;
    border: 0;
    background: transparent;
    color: rgba(255, 255, 255, 0.7);
    font-size: 1.15rem;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
  }
  .episode-toggle:hover {
    color: #fff;
  }
  .episode-skipped {
    font-weight: 400;
  }
  .episode-warning {
    margin: 0;
    padding: 0.4rem 0.55rem;
    border-radius: 0.35rem;
    background: hsla(30, 60%, 40%, 0.18);
    color: #e6c48f;
    font-size: 1.1rem;
    line-height: 1.35;
  }
  .episode-choose {
    border: 1px solid #e6c48f;
    border-radius: 0.3rem;
    background: transparent;
    color: #e6c48f;
    font-size: 1.05rem;
    font-weight: 700;
    padding: 0.05rem 0.45rem;
    cursor: pointer;
  }
  .episode-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .episode-row {
    display: grid;
    grid-template-columns: minmax(0, 8rem) minmax(0, 6rem) minmax(4rem, 1fr) 4rem 2rem 2rem 2rem;
    align-items: center;
    gap: 0.5rem;
    font-size: 1.1rem;
  }
  .episode-row.skipped {
    opacity: 0.45;
  }
  .episode-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .episode-size,
  .episode-pct {
    font-variant-numeric: tabular-nums;
  }
  .episode-track {
    height: 0.4rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    overflow: hidden;
  }
  .episode-fill {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: linear-gradient(90deg, #2f6f9a, #5eb0ef);
    transition: width 0.2s ease;
  }
  .episode-fill.done {
    background: linear-gradient(90deg, #2f6f4e, #4caf7a);
  }
  .episode-play,
  .episode-fix,
  .episode-drop {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0.1rem;
    border: 0;
    border-radius: 0.3rem;
    background: transparent;
    color: rgba(255, 255, 255, 0.45);
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
  }
  .episode-play:hover,
  .episode-fix:hover,
  .episode-drop:hover {
    background: rgba(255, 255, 255, 0.08);
    color: #fff;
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
    gap: 0.5rem;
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
  .menu-item-label {
    flex: 1;
    min-width: 0;
  }
  .menu-item-value {
    flex-shrink: 0;
    font-size: 1.2rem;
  }
  .menu-chevron {
    flex-shrink: 0;
    opacity: 0.55;
  }
  .menu-back {
    font-weight: 600;
  }
  .mr-5 {
    margin-right: 0.35rem;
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
