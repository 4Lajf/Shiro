<script>
  import { onDestroy, onMount } from 'svelte'
  import { FolderOpen, HardDrive, AlertTriangle, ChevronDown, ChevronUp } from 'lucide-svelte'
  import { registerBackOverlay, page, requestedSettingsTab } from '@/modules/navigation.js'
  import {
    bulkGrabPrompt,
    registerBulkConfirmUi,
    resolveBulkGrab,
    estimateBulkDownloadBytes,
    assessDiskFit,
    SIZE_BAND_CHOICES
  } from '@/modules/seasonal/grab/bulkConfirm.js'
  import { pickDownloadFolder } from '@/modules/downloadFolder.js'
  import { COMMON } from '@/modules/bridge.js'
  import { fastPrettyBytes } from '@/modules/util.js'
  import { focusFirst } from '@/modules/lib/dialogActions.js'
  import DialogShell from '@/components/DialogShell.svelte'

  /** @type {Set<string>} */
  let selectedKeys = new Set()
  let lastPrompt = null
  let sizeBand = 'standard'
  let liveDiskSpace = null
  let liveTargetFolder = ''
  let pickingFolder = false
  let rangeFrom = 1
  let rangeTo = 1
  let listExpanded = true

  const keyOf = (t) => `${t.anilistId}:${t.nextEpisode}`

  onMount(() => registerBulkConfirmUi())

  $: if ($bulkGrabPrompt !== lastPrompt) {
    lastPrompt = $bulkGrabPrompt
    const list = $bulkGrabPrompt?.targets || []
    // Skip episodes already on disk or queued by default so the user never downloads duplicates by accident.
    const defaultPick = list.filter((t) => !t.onDisk && !t.queued)
    selectedKeys = new Set((defaultPick.length ? defaultPick : list).map(keyOf))
    sizeBand = $bulkGrabPrompt?.sizeBand ?? 'standard'
    liveDiskSpace = $bulkGrabPrompt?.diskSpace || null
    liveTargetFolder = $bulkGrabPrompt?.targetFolder || liveDiskSpace?.path || ''
    const epNums = list.map((t) => Number(t.nextEpisode)).filter((n) => Number.isFinite(n))
    rangeFrom = epNums.length ? Math.min(...epNums) : 1
    rangeTo = epNums.length ? Math.max(...epNums) : 1
    listExpanded = list.length <= 24
  }

  $: prompt = $bulkGrabPrompt
  $: mode = prompt?.mode || 'multi'
  $: targets = prompt?.targets || []
  $: totalCount = targets.length
  $: onDiskCount = targets.filter((t) => t.onDisk).length
  $: queuedCount = targets.filter((t) => !t.onDisk && t.queued).length
  $: remainingTargets = targets.filter((t) => !t.onDisk && !t.queued)
  $: overflowCount = prompt?.overflowCount || 0
  $: selectedTargets = targets.filter((t) => selectedKeys.has(keyOf(t)))
  $: selectedCount = selectedTargets.length
  $: allSelected = totalCount > 0 && selectedCount === totalCount
  $: isPack = mode === 'pack'
  $: isShow = mode === 'show'

  $: estimate = estimateBulkDownloadBytes(isPack ? targets : selectedTargets, {
    sizeBand,
    packSizeBytes: isPack ? prompt?.packSizeBytes : null
  })
  $: diskFit = assessDiskFit({
    minBytes: estimate.minBytes,
    maxBytes: estimate.maxBytes,
    freeBytes: liveDiskSpace?.free ?? null,
    totalBytes: liveDiskSpace?.total ?? null,
    queuedBytes: prompt?.queuedBytes || 0
  })

  $: driveTotal = Number(liveDiskSpace?.total) || 0
  $: driveUsed = driveTotal > 0 && liveDiskSpace?.free != null ? Math.max(0, driveTotal - liveDiskSpace.free) : 0
  $: usedPct = driveTotal > 0 ? Math.min(100, (driveUsed / driveTotal) * 100) : 0
  $: queuedPct = driveTotal > 0 ? Math.min(100 - usedPct, ((prompt?.queuedBytes || 0) / driveTotal) * 100) : 0
  $: dlEstimateForBar = estimate.isExact ? (estimate.exactBytes || 0) : estimate.maxBytes
  $: downloadPct = driveTotal > 0 ? Math.min(100 - usedPct - queuedPct, (dlEstimateForBar / driveTotal) * 100) : 0

  $: sizeBandChanged = prompt && sizeBand !== (prompt.sizeBand ?? 'standard')
  $: resLabel = prompt?.resolution ? `${prompt.resolution}p` : 'Any resolution'
  $: maxRangeEp = Math.max(1, ...targets.map(t => Number(t?.nextEpisode) || 1))

  $: headingText = prompt?.title
    ? prompt.title
    : isPack
      ? 'Download full pack?'
      : `Download ${totalCount} episode${totalCount === 1 ? '' : 's'}?`

  function formatRange (minBytes, maxBytes, isExact) {
    if (isExact) return fastPrettyBytes(minBytes)
    if (!maxBytes) return '0 B'
    return `~${fastPrettyBytes(minBytes)} to ${fastPrettyBytes(maxBytes)}`
  }

  function formatFreeAfter (fit, isExact) {
    if (!fit.known) return ''
    const minLeft = Math.max(0, fit.freeAfterMax ?? 0)
    const maxLeft = Math.max(0, fit.freeAfterMin ?? 0)
    if (isExact || minLeft === maxLeft) return fastPrettyBytes(minLeft)
    return `~${fastPrettyBytes(minLeft)} to ${fastPrettyBytes(maxLeft)}`
  }

  function toggleTarget (target) {
    const k = keyOf(target)
    const next = new Set(selectedKeys)
    if (next.has(k)) next.delete(k)
    else next.add(k)
    selectedKeys = next
  }

  function toggleAll () {
    selectedKeys = allSelected ? new Set() : new Set(targets.map(keyOf))
  }

  function selectPreset (kind) {
    if (kind === 'remaining') {
      selectedKeys = new Set(remainingTargets.map(keyOf))
    } else if (kind === 'next12') {
      selectedKeys = new Set(remainingTargets.slice(0, 12).map(keyOf))
    } else if (kind === 'next24') {
      selectedKeys = new Set(remainingTargets.slice(0, 24).map(keyOf))
    } else if (kind === 'all') {
      selectedKeys = new Set(targets.map(keyOf))
    }
  }

  function applyRange () {
    const lo = Math.min(Number(rangeFrom) || 1, Number(rangeTo) || 1)
    const hi = Math.max(Number(rangeFrom) || 1, Number(rangeTo) || 1)
    const picked = targets.filter((t) => {
      const ep = Number(t.nextEpisode)
      return ep >= lo && ep <= hi && !t.onDisk && !t.queued
    })
    selectedKeys = new Set((picked.length ? picked : targets.filter((t) => Number(t.nextEpisode) >= lo && Number(t.nextEpisode) <= hi)).map(keyOf))
  }

  async function changeFolder () {
    if (pickingFolder) return
    pickingFolder = true
    try {
      const changed = await pickDownloadFolder()
      if (changed) {
        const fresh = await COMMON.diskSpaceFor?.('')
        const { settings } = await import('@/modules/settings.js')
        const folder = String(settings.value?.torrentPathNew || '').trim()
        const exact = folder ? await COMMON.diskSpaceFor?.(folder) : fresh
        if (exact) {
          liveDiskSpace = exact
          liveTargetFolder = exact.path || folder
        } else if (folder) {
          liveTargetFolder = folder
        }
      }
    } finally {
      pickingFolder = false
    }
  }

  function openExtensions () {
    cancel()
    requestedSettingsTab.set('Extensions')
    page.navigateTo(page.SETTINGS)
  }

  function confirm () {
    resolveBulkGrab({
      confirmed: true,
      targets: isPack ? targets : selectedTargets,
      sizeOverride: sizeBandChanged ? sizeBand : null
    })
  }

  function cancel () {
    resolveBulkGrab({ confirmed: false, targets: [], sizeOverride: null })
  }

  let unregBack = null
  $: if ($bulkGrabPrompt) {
    if (!unregBack) unregBack = registerBackOverlay(() => { cancel(); return true })
  } else if (unregBack) {
    unregBack()
    unregBack = null
  }
  onDestroy(() => { unregBack?.(); unregBack = null })

  function onKey (/** @type {KeyboardEvent} */ e) {
    if ($bulkGrabPrompt && e.key === 'Escape') {
      e.stopImmediatePropagation()
      cancel()
    }
  }
</script>

<svelte:window on:keydown|capture={onKey} />

{#if prompt}
  <DialogShell
    maxWidth='54rem'
    flexColumn={true}
    overflowHidden={true}
    sheetOnPhone={true}
    ariaLabel='Confirm download'
    scrimLabel='Close'
    onScrimClick={cancel}
  >
    <div class='bulk-scroll'>
    <div class='font-size-18 font-weight-semi-bold mb-5'>{headingText}</div>

    {#if prompt.subtitle}
      <div class='text-muted font-size-13'>{prompt.subtitle}</div>
    {:else if isShow}
      <div class='text-muted font-size-13 tabular'>
        {totalCount} aired episode{totalCount === 1 ? '' : 's'}
        {#if onDiskCount > 0} · {onDiskCount} on disk{/if}
        {#if queuedCount > 0} · {queuedCount} queued{/if}
        {#if remainingTargets.length > 0 && (onDiskCount > 0 || queuedCount > 0)} · {remainingTargets.length} remaining{/if}
      </div>
    {:else if isPack && prompt.packName}
      <div class='text-muted font-size-13 pack-name'>{prompt.packName}</div>
    {:else if overflowCount > 0}
      <div class='text-muted font-size-13 tabular'>
        +{overflowCount} more waiting for next check
      </div>
    {/if}

    {#if overflowCount > 0 && (prompt.subtitle || isShow || (isPack && prompt.packName))}
      <div class='text-muted font-size-12 mt-5 tabular'>
        +{overflowCount} more waiting for next check
      </div>
    {/if}

    {#if prompt.hasReleaseSource === false}
      <div class='notice-box notice-warn mt-15'>
        <div class='notice-row'>
          <AlertTriangle size='1.6rem' class='flex-shrink-0' />
          <div class='notice-body'>
            <div class='notice-title'>No release source enabled</div>
            <div class='notice-text'>Enable a release source in Settings → Extensions.</div>
          </div>
          <button type='button' class='mini-btn hover-fill tv-focus-flat' on:click={openExtensions}>
            Extensions
          </button>
        </div>
      </div>
    {/if}

    <!-- Storage & realistic size estimate summary -->
    <div class='storage-card mt-15'>
      <div class='storage-top'>
        <div class='storage-metric'>
          <span class='storage-label'>{estimate.isExact ? 'Download size' : 'Estimated size'}</span>
          <span class='storage-value tabular'>{formatRange(estimate.minBytes, estimate.maxBytes, estimate.isExact)}</span>
        </div>
        {#if diskFit.known}
          <div class='storage-metric storage-metric-right'>
            <span class='storage-label'>Free on {liveDiskSpace.drive}</span>
            <span class='storage-value tabular' class:text-warn={diskFit.severity === 'low'} class:text-danger={diskFit.severity === 'insufficient'}>
              {fastPrettyBytes(diskFit.availableBytes)}
              {#if (isPack || selectedCount > 0)}
                <span class='after-note'> ({formatFreeAfter(diskFit, estimate.isExact)} after)</span>
              {/if}
            </span>
          </div>
        {/if}
      </div>

      {#if diskFit.known && driveTotal > 0}
        <div class='storage-bar' role='presentation'>
          <div class='bar-seg bar-used' style='width: {usedPct}%'></div>
          {#if queuedPct > 0}
            <div class='bar-seg bar-queued' style='width: {queuedPct}%'></div>
          {/if}
          {#if downloadPct > 0}
            <div
              class='bar-seg'
              class:bar-dl-ok={diskFit.severity === 'ok'}
              class:bar-dl-low={diskFit.severity === 'low'}
              class:bar-dl-bad={diskFit.severity === 'insufficient'}
              style='width: {downloadPct}%'
            ></div>
          {/if}
        </div>
      {/if}

      {#if !estimate.isExact}
        <div class='storage-hint'>
          {resLabel} · {estimate.bandLabel}
        </div>
      {/if}

      {#if prompt.queuedBytes > 0 && diskFit.known}
        <div class='storage-hint tabular'>
          Includes {fastPrettyBytes(prompt.queuedBytes)} downloading
        </div>
      {/if}

      <div class='folder-row'>
        <div class='folder-info'>
          <HardDrive size='1.4rem' class='flex-shrink-0 text-muted' />
          <span class='folder-text' class:text-warn={liveDiskSpace?.isTemp}>
            {#if liveDiskSpace?.isTemp}
              Temporary folder (may be cleared)
            {:else if liveTargetFolder}
              {liveTargetFolder}
            {:else}
              Default download folder
            {/if}
          </span>
        </div>
        <button type='button' class='mini-btn hover-fill tv-focus-flat' disabled={pickingFolder} on:click={changeFolder}>
          <FolderOpen size='1.35rem' />
          <span>{liveDiskSpace?.isTemp ? 'Choose folder' : 'Change'}</span>
        </button>
      </div>
    </div>

    {#if diskFit.severity === 'insufficient'}
      <div class='notice-box notice-danger mt-10'>
        <div class='notice-row'>
          <AlertTriangle size='1.6rem' class='flex-shrink-0' />
          <div class='notice-body'>
            <div class='notice-title'>Not enough free space on {liveDiskSpace?.drive || 'this drive'}</div>
            <div class='notice-text'>Pick fewer episodes, a smaller size, or another folder.</div>
          </div>
        </div>
      </div>
    {:else if diskFit.severity === 'low'}
      <div class='notice-box notice-warn mt-10'>
        <div class='notice-row'>
          <AlertTriangle size='1.6rem' class='flex-shrink-0' />
          <div class='notice-body'>
            <div class='notice-title'>Low space after download</div>
            <div class='notice-text'>Leaves {formatFreeAfter(diskFit, estimate.isExact)} free on {liveDiskSpace?.drive || 'this drive'}.</div>
          </div>
        </div>
      </div>
    {/if}

    <!-- Live size-band selector so users can downsize a big season right here -->
    {#if prompt.allowSizeOverride && !isPack}
      <div class='size-row mt-15'>
        <span class='size-label text-muted'>Size</span>
        <div class='chip-group' role='group' aria-label='Preferred size'>
          {#each SIZE_BAND_CHOICES as opt (opt.value)}
            <button
              type='button'
              class='size-chip hover-fill tv-focus-flat'
              class:active={sizeBand === opt.value}
              aria-pressed={sizeBand === opt.value}
              on:click={() => { sizeBand = opt.value }}
            >
              {opt.label}
            </button>
          {/each}
        </div>
      </div>
    {/if}

    <!-- Quick presets & episode range picker for long shows -->
    {#if !isPack && prompt.allowRangeSelect && totalCount > 12}
      <div class='range-bar mt-12'>
        <div class='chip-group'>
          {#if remainingTargets.length > 12}
            <button type='button' class='size-chip hover-fill tv-focus-flat' on:click={() => selectPreset('next12')}>Next 12</button>
          {/if}
          {#if remainingTargets.length > 24}
            <button type='button' class='size-chip hover-fill tv-focus-flat' on:click={() => selectPreset('next24')}>Next 24</button>
          {/if}
          <button type='button' class='size-chip hover-fill tv-focus-flat' on:click={() => selectPreset('remaining')}>
            All remaining ({remainingTargets.length})
          </button>
        </div>
        <div class='range-inputs'>
          <label class='range-field'>
            <span class='text-muted'>Ep</span>
            <input type='number' inputmode='numeric' class='range-num' min='1' max={maxRangeEp} bind:value={rangeFrom} on:change={applyRange} />
          </label>
          <span class='text-muted'>to</span>
          <label class='range-field'>
            <input type='number' inputmode='numeric' class='range-num' min='1' max={maxRangeEp} bind:value={rangeTo} on:change={applyRange} />
          </label>
        </div>
      </div>
    {/if}

    <!-- Episode checklist (collapsible when > 24 episodes so the modal stays scannable) -->
    {#if !isPack && totalCount > 0}
      <div class='list-head d-flex align-items-center justify-content-between mt-12 mb-5'>
        <button
          type='button'
          class='collapse-btn text-muted font-size-12 tabular'
          on:click={() => { listExpanded = !listExpanded }}
        >
          <span>{selectedCount} of {totalCount} selected</span>
          {#if listExpanded}
            <ChevronUp size='1.4rem' />
          {:else}
            <ChevronDown size='1.4rem' />
          {/if}
        </button>
        <button type='button' class='ui-btn ui-btn-ghost ui-btn-sm text-muted toggle-all' on:click={toggleAll}>
          {allSelected ? 'Deselect all' : 'Select all'}
        </button>
      </div>

      {#if listExpanded}
        <ul class='episode-list'>
          {#each targets as target (keyOf(target))}
            {@const checked = selectedKeys.has(keyOf(target))}
            <li class='episode-row' class:unchecked={!checked}>
              <label class='episode-label'>
                <input
                  type='checkbox'
                  data-focus-tier='none'
                  {checked}
                  on:change={() => toggleTarget(target)}
                />
                {#if !isShow && target.cover}
                  <img class='episode-cover' src={target.cover} alt='' loading='lazy' />
                {/if}
                <span class='episode-info'>
                  {#if !isShow}
                    <span class='episode-title text-truncate'>{target.displayTitle || `#${target.anilistId}`}</span>
                  {/if}
                  <span class='episode-meta'>
                    <span class='episode-num' class:is-show-ep={isShow}>Episode {target.nextEpisode}</span>
                    {#if target.exactBytes > 0}
                      <span class='ep-badge tabular'>{fastPrettyBytes(target.exactBytes)}</span>
                    {/if}
                    {#if target.onDisk}
                      <span class='ep-badge ep-badge-disk'>On disk</span>
                    {:else if target.queued}
                      <span class='ep-badge ep-badge-queued'>Queued</span>
                    {/if}
                  </span>
                </span>
              </label>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
    </div>

    <div class='bulk-footer dialog-actions d-flex justify-content-end align-items-center flex-wrap mt-15 gap-10'>
      <button type='button' class='ui-btn ui-btn-quiet' on:click={cancel}>Cancel</button>
      <button
        type='button'
        class='ui-btn ui-btn-primary'
        disabled={!isPack && selectedCount === 0}
        on:click={confirm}
        use:focusFirst
        data-dpad-entry
      >
        {#if isPack}
          {diskFit.severity === 'insufficient' ? 'Download anyway' : `Download pack (${fastPrettyBytes(estimate.exactBytes || 0)})`}
        {:else if diskFit.severity === 'insufficient'}
          Download {selectedCount} anyway
        {:else}
          Download {selectedCount} episode{selectedCount === 1 ? '' : 's'}
        {/if}
      </button>
    </div>
  </DialogShell>
{/if}

<style>
  .bulk-scroll {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
  }
  .bulk-footer {
    flex-shrink: 0;
    padding-top: 0.4rem;
  }
  .tabular {
    font-variant-numeric: tabular-nums;
  }
  .pack-name {
    word-break: break-word;
  }
  .storage-card {
    background: var(--dark-color);
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 1.1rem 1.2rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .storage-top {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    flex-wrap: wrap;
    gap: 0.8rem 1.4rem;
  }
  .storage-metric {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  .storage-metric-right {
    text-align: right;
  }
  .storage-label {
    font-size: 1.15rem;
    color: hsla(var(--white-color-hsl), 0.62);
  }
  .storage-value {
    font-size: 1.4rem;
    font-weight: 600;
    color: hsl(var(--white-color-hsl));
  }
  .after-note {
    font-weight: 400;
    font-size: 1.2rem;
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .storage-bar {
    height: 0.65rem;
    border-radius: 999px;
    background: var(--dark-color-very-light);
    overflow: hidden;
    display: flex;
  }
  .bar-seg {
    height: 100%;
    transition: width 0.18s ease;
  }
  .bar-used {
    background: hsla(var(--white-color-hsl), 0.24);
  }
  .bar-queued {
    background: var(--current-color);
  }
  .bar-dl-ok {
    background: var(--completed-color);
  }
  .bar-dl-low {
    background: var(--warning-color);
  }
  .bar-dl-bad {
    background: var(--danger-fill-hover);
  }
  .storage-hint {
    font-size: 1.15rem;
    color: hsla(var(--white-color-hsl), 0.6);
    line-height: 1.35;
  }
  .folder-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    padding-top: 0.55rem;
    border-top: 0.1rem solid hsla(var(--white-color-hsl), 0.07);
  }
  .folder-info {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    min-width: 0;
  }
  .folder-text {
    font-size: 1.2rem;
    color: hsla(var(--white-color-hsl), 0.82);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mini-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    flex-shrink: 0;
    padding: 0.45rem 0.9rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.92);
    font-size: 1.2rem;
    font-weight: 600;
    cursor: pointer;
  }
  .mini-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .notice-box {
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 0.9rem 1.1rem;
  }
  .notice-warn {
    background: hsla(var(--warning-color-hsl), 0.14);
    color: var(--warning-color);
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .notice-warn {
      color: color-mix(in srgb, var(--warning-color) 62%, hsl(var(--white-color-hsl)));
    }
  }
  .notice-danger {
    background: hsla(var(--danger-fill-hsl), 0.18);
    color: var(--danger-ink);
  }
  .notice-row {
    display: flex;
    align-items: flex-start;
    gap: 0.8rem;
  }
  .notice-body {
    flex: 1;
    min-width: 0;
  }
  .notice-title {
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1.3;
  }
  .notice-text {
    font-size: 1.2rem;
    opacity: 0.9;
    line-height: 1.35;
    margin-top: 0.2rem;
  }
  .text-warn {
    color: var(--warning-color);
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .text-warn {
      color: color-mix(in srgb, var(--warning-color) 68%, hsl(var(--white-color-hsl)));
    }
  }
  .text-danger {
    color: var(--danger-ink);
  }
  .size-row {
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
  }
  .size-label {
    font-size: 1.2rem;
  }
  .chip-group {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .size-chip {
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.78);
    padding: 0.45rem 0.95rem;
    font-size: 1.2rem;
    font-weight: 600;
    cursor: pointer;
  }
  .size-chip.active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .range-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.65rem;
  }
  .range-inputs {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 1.2rem;
  }
  .range-field {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    margin: 0;
  }
  .range-num {
    width: 5.4rem;
    padding: 0.35rem 0.55rem;
    border: 1px solid hsla(var(--white-color-hsl), 0.12);
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color);
    color: hsl(var(--white-color-hsl));
    font-size: 1.25rem;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .mt-12 {
    margin-top: 1.2rem;
  }
  .collapse-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    background: transparent;
    border: 0;
    padding: 0;
    cursor: pointer;
  }
  .toggle-all {
    --ui-btn-height: 2.6rem;
    --ui-btn-px: 0.7rem;
    --ui-btn-font-size: 1.2rem;
    --ui-btn-font-weight: 500;
  }
  .episode-list {
    margin: 0;
    padding: 0.35rem 0;
    list-style: none;
    overflow-y: auto;
    flex-shrink: 0;
    min-height: 8.8rem;
    max-height: 28vh;
    border-top: 0.1rem solid hsla(var(--white-color-hsl), 0.07);
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.07);
  }
  @media (max-height: 500px) {
    .episode-list {
      min-height: 7.4rem;
      max-height: 12rem;
    }
    .bulk-footer {
      margin-top: 0.8rem !important;
    }
  }
  .episode-row {
    border-radius: var(--base-border-radius, 0.4rem);
    transition: background 0.12s ease, opacity 0.12s ease;
  }
  .episode-row:hover {
    background: hsla(var(--white-color-hsl), 0.06);
  }
  .episode-row.unchecked {
    opacity: 0.55;
  }
  .episode-label {
    display: flex;
    align-items: center;
    gap: 0.85rem;
    padding: 0.45rem 0.65rem;
    margin: 0;
    cursor: pointer;
    user-select: none;
  }
  .episode-label input[type='checkbox'] {
    -webkit-appearance: none;
    appearance: none;
    flex-shrink: 0;
    position: relative;
    width: 1.6rem;
    height: 1.6rem;
    margin: 0;
    border: 1px solid hsla(var(--white-color-hsl), 0.28);
    border-radius: 0.35rem;
    background: var(--dark-color);
    cursor: pointer;
    transition: background-color 0.12s ease, border-color 0.12s ease;
  }
  .episode-label input[type='checkbox']:hover {
    border-color: hsla(var(--white-color-hsl), 0.5);
  }
  .episode-label input[type='checkbox']:checked {
    background: var(--tertiary-color);
    border-color: var(--tertiary-color);
  }
  .episode-label input[type='checkbox']:checked::after {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2.4 6.2l2.4 2.4 4.8-5' fill='none' stroke='%23ffffff' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center / 1.1rem no-repeat;
  }
  .episode-cover {
    width: 2.6rem;
    height: 3.6rem;
    flex-shrink: 0;
    border-radius: 0.25rem;
    object-fit: cover;
  }
  .episode-info {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
    line-height: 1.3;
  }
  .episode-title {
    color: hsl(var(--white-color-hsl));
    font-size: 1.3rem;
    font-weight: 600;
  }
  .episode-meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.55rem;
  }
  .episode-num {
    font-size: 1.15rem;
    color: hsla(var(--white-color-hsl), 0.68);
    font-variant-numeric: tabular-nums;
  }
  .episode-num.is-show-ep {
    color: hsl(var(--white-color-hsl));
    font-size: 1.3rem;
    font-weight: 500;
  }
  .ep-badge {
    display: inline-flex;
    align-items: center;
    padding: 0.15rem 0.55rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.78);
    font-size: 1.05rem;
    font-weight: 600;
  }
  .ep-badge-disk {
    background: hsla(var(--completed-hsl), 0.16);
    color: var(--completed-color);
  }
  .ep-badge-queued {
    background: hsla(var(--white-color-hsl), 0.12);
    color: var(--current-color);
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .ep-badge-queued {
      background: color-mix(in srgb, var(--current-color) 16%, transparent);
    }
  }
  .gap-10 {
    gap: 1rem;
  }
  @supports selector(:has(*)) {
    :global(:root:not(.tv):not(.phone):not(.gamepad-nav)) .episode-label:has(input:focus-visible) {
      border-radius: 0.5rem;
      box-shadow: inset 0 0 0 .4rem var(--white-color);
    }
  }
  :global(:root.tv) .episode-label:focus-within,
  :global(:root.gamepad-nav) .episode-label:focus-within {
    border-radius: 0.6rem;
    background: var(--tv-fill-row);
    box-shadow: none !important;
  }
  :global(:root.tv) .episode-label input:focus,
  :global(:root.gamepad-nav) .episode-label input:focus {
    outline: none !important;
    box-shadow: none !important;
    background: var(--dark-color) !important;
    border-color: hsla(var(--white-color-hsl), 0.28) !important;
  }
  :global(:root.tv) .episode-label input:checked:focus,
  :global(:root.gamepad-nav) .episode-label input:checked:focus {
    background: var(--tertiary-color) !important;
    border-color: var(--tertiary-color) !important;
  }
  @media (pointer: coarse) {
    .episode-label { min-height: 4.4rem; }
    .size-chip, .mini-btn { min-height: 3.6rem; }
    .toggle-all {
      min-height: var(--button-height);
      padding: 0 .6rem !important;
      font-size: 1.3rem !important;
    }
    .episode-num { font-size: 1.3rem; }
    .list-head .font-size-12 { font-size: 1.3rem !important; }
  }
  :global(:root.phone:not(.tv)) .size-chip,
  :global(:root.phone:not(.tv)) .mini-btn,
  :global(:root.phone:not(.tv)) .toggle-all,
  :global(:root.phone:not(.tv)) .collapse-btn,
  :global(:root.phone:not(.tv)) .range-num {
    min-height: var(--phone-touch-min, 36px);
  }
  @media (max-width: 420px) {
    .notice-row {
      flex-wrap: wrap;
    }
    .storage-metric-right {
      text-align: left;
    }
  }
  :global(:root.tv) .episode-title { font-size: 1.45rem; }
  :global(:root.tv) .episode-num { font-size: 1.35rem; }
  :global(:root.tv) .list-head .font-size-12, :global(:root.tv) .toggle-all { font-size: 1.35rem !important; }
  @media (hover: none) and (pointer: none) {
    .episode-title { font-size: 1.45rem; }
    .episode-num { font-size: 1.35rem; }
    .list-head .font-size-12, .toggle-all { font-size: 1.35rem !important; }
  }
</style>
