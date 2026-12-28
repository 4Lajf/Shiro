<script>
  /**
   * Compact app-level bottom dock bar shown only while the automatic local search index
   * is downloading or indexing (or if a download failed and needs retry).
   * Matches DownloadDrawer / Design Canvas styling: neutral dark surface, crisp white
   * progress bar (no default blue / cyan / neon green), tabular numbers, outline-less buttons.
   */
  import { smoothSlide as slide } from '@/modules/motion.js'
  import { X, RefreshCw, TriangleAlert } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { page } from '@/modules/navigation.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { settings } from '@/modules/settings.js'
  import { isOwnLocalIndexUrl, isExplicitExternalIndexUrl, isManagedRemoteIndexUrl } from '@/modules/extensions/extensionSetup.js'
  import { localIndexStatus, localIndexProgress, retryLocalIndexDownload, usesPairedIndex } from '@/modules/extensions/localIndex.js'
  import { cutText } from '@/modules/lib/cutText.js'

  let dismissedPhase = ''
  let retrying = false

  $: status = $localIndexStatus
  $: progress = $localIndexProgress
  $: phase = progress?.phase || ''
  $: ownerKey = status?.config?.extensionKey || ''
  $: ownerIdxSetting = status?.config?.indexSetting || 'indexUrl'
  $: ownerIdxUrl = ownerKey ? String($settings.extensionsNew?.[ownerKey]?.settings?.[ownerIdxSetting] || '').trim() : ''
  $: hasCustomServer = Boolean(ownerIdxUrl && (isExplicitExternalIndexUrl(ownerIdxUrl, status?.config?.remoteIndexUrl) || !isOwnLocalIndexUrl(ownerIdxUrl, status?.port || status?.config?.port || 8787))) || isManagedRemoteIndexUrl(ownerIdxUrl) || usesPairedIndex($settings, status)
  $: isActive = !hasCustomServer && Boolean(
    status?.seedImporting ||
    phase === 'meta' ||
    phase === 'downloading' ||
    phase === 'indexing'
  )
  $: rawError = String(progress?.message || status?.lastError || '').trim()
  $: isAbortError = /\b(?:abort(?:ed)?|cancel(?:led|ed)?)\b/i.test(rawError)
  $: hasError = !hasCustomServer && !isActive && !isAbortError && (phase === 'error' || Boolean(!status?.seedReady && status?.lastError))
  // R7: keep dock copy in plain viewer words (raw errors stay behind bug reports).
  $: errorText = 'Couldn\'t download the search index.'
  $: activeKey = isActive ? 'importing' : (hasError ? `err:${rawError || 'failed'}` : '')
  // Reset dismiss automatically when a new download or error state starts.
  $: if (!activeKey) dismissedPhase = ''
  $: hiddenOnPhonePlayer = $phoneLayout && $page === page.PLAYER
  $: visible = Boolean(activeKey) && dismissedPhase !== activeKey && !hiddenOnPhonePlayer

  $: rawPercent = Number(progress?.percent)
  $: percent = Number.isFinite(rawPercent) ? Math.max(0, Math.min(100, Math.round(rawPercent))) : 0
  $: statusText = (() => {
    const msg = String(progress?.message || '').trim()
    if (msg) return msg.replace(/\.{3}$/, '').replace(/…$/, '')
    if (phase === 'indexing') return 'Preparing search index'
    return 'Downloading search index'
  })()

  function dismiss () {
    dismissedPhase = activeKey
  }

  async function retry () {
    if (retrying) return
    retrying = true
    dismissedPhase = ''
    try {
      await retryLocalIndexDownload()
    } finally {
      retrying = false
    }
  }
</script>

{#if visible}
  <div
    class='li-dock'
    class:is-error={hasError}
    role='status'
    aria-live='polite'
    transition:slide={{ duration: 180 }}
  >
    <div class='li-dock-main'>
      <div class='li-dock-row'>
        {#if hasError}
          <TriangleAlert size='1.5rem' class='li-dock-err-icon flex-shrink-0' aria-hidden='true' />
          <span class='li-dock-label text-truncate' use:cutText>{errorText}</span>
        {:else}
          <span class='li-dock-label text-truncate' use:cutText>{statusText}</span>
          {#if percent > 0}
            <span class='li-dock-pct'>{percent}%</span>
          {/if}
        {/if}
      </div>
      {#if isActive}
        <div class='li-dock-track' aria-hidden='true'>
          <div class='li-dock-fill' style='width: {Math.max(4, percent)}%'></div>
        </div>
      {/if}
    </div>
    <div class='li-dock-actions'>
      {#if hasError}
        <button
          type='button'
          class='ui-btn ui-btn-quiet ui-btn-sm li-dock-retry'
          disabled={retrying}
          use:click={retry}
        >
          <RefreshCw size='1.35rem' />
          <span>{retrying ? 'Retrying…' : 'Retry'}</span>
        </button>
      {/if}
      <button
        type='button'
        class='ui-btn ui-btn-ghost ui-btn-icon li-dock-close'
        title='Hide'
        aria-label='Hide search index progress'
        use:click={dismiss}
      >
        <X size='1.5rem' />
      </button>
    </div>
  </div>
{/if}

<style>
  .li-dock {
    display: flex;
    align-items: center;
    gap: 1.2rem;
    padding: 0.9rem 1.6rem;
    background: var(--dark-color-light);
    border-top: 1px solid var(--hairline-subtle);
    color: var(--ink-control, hsla(var(--white-color-hsl), 0.9));
  }
  .li-dock.is-error {
    background: var(--dark-color-light);
  }
  .li-dock-main {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
  }
  .li-dock-row {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    min-width: 0;
  }
  .li-dock-label {
    font-size: 1.3rem;
    font-weight: 600;
    color: var(--ink-control, hsla(var(--white-color-hsl), 0.9));
    min-width: 0;
  }
  .li-dock-pct {
    margin-left: auto;
    flex-shrink: 0;
    font-size: 1.25rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--dm-muted-text-color);
  }
  .li-dock-track {
    width: 100%;
    height: 0.35rem;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.12);
    overflow: hidden;
  }
  .li-dock-fill {
    height: 100%;
    border-radius: 999px;
    background: hsl(var(--white-color-hsl));
    transition: width 0.22s ease;
  }
  .li-dock-err-icon {
    color: var(--danger-ink);
  }
  .li-dock-actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-shrink: 0;
  }
  .li-dock-retry {
    --ui-btn-height: 2.8rem;
    --ui-btn-px: 1rem;
    --ui-btn-font-size: 1.2rem;
    --ui-btn-font-weight: 600;
  }
  .li-dock-close {
    --ui-btn-height: 2.8rem;
  }
  :global(:root.phone:not(.tv)) .li-dock {
    padding: 9px 14px;
    gap: 10px;
  }
  :global(:root.phone:not(.tv)) .li-dock-label {
    font-size: 12.5px;
  }
  :global(:root.phone:not(.tv)) .li-dock-pct {
    font-size: 12px;
  }
  :global(:root.phone:not(.tv)) .li-dock-track {
    height: 3.5px;
  }
  :global(:root.phone:not(.tv)) .li-dock-close,
  :global(:root.phone:not(.tv)) .li-dock-retry {
    min-height: var(--phone-touch-min, 36px);
  }
</style>
