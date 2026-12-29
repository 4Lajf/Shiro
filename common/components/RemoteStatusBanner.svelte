<script>
  import { Play, Power, RefreshCw } from 'lucide-svelte'
  import {
    remoteServerConfig,
    remoteServerState,
    remoteServerNetworkAccess,
    remoteEventsConnected,
    refreshRemoteLibrary
  } from '@/modules/remoteServer/client.js'
  import { remoteServerConfigured, remoteServerDisplayLabel } from '@/modules/remoteServer/protocol.js'
  import { startRemoteShiru, wakeRemoteHostPc } from '@/modules/remoteServer/wakeActions.js'
  import { cutText } from '@/modules/lib/cutText.js'

  /** Compact layout for Phone More sheet and Desktop/TV Quick Settings popover. */
  export let compact = false

  let waking = false
  let startingApp = false

  $: cfg = $remoteServerConfig
  $: st = $remoteServerState
  $: netAccess = $remoteServerNetworkAccess
  $: configured = remoteServerConfigured(cfg)
  $: canWakeNow = Boolean((cfg?.mac && netAccess?.canLocalWol) || (cfg?.wakeUrl && netAccess?.canRemoteWake))
  $: showStandbyBanner = configured && !netAccess?.away && st?.status === 'standby'
  $: showWakeBanner = !showStandbyBanner && configured && canWakeNow && !netAccess?.away && st?.status !== 'away' && (st?.status === 'error' || (st?.status === 'checking' && !$remoteEventsConnected))
  $: serverLabel = remoteServerDisplayLabel(cfg, st)

  async function handleStartShiru () {
    if (startingApp) return
    startingApp = true
    try {
      await startRemoteShiru()
    } finally {
      startingApp = false
    }
  }

  async function handleWake () {
    if (waking) return
    waking = true
    try {
      await wakeRemoteHostPc(serverLabel)
    } finally {
      waking = false
    }
  }
</script>

{#if showStandbyBanner}
  <div class='remote-status-banner wake-banner' class:is-compact={compact} role='region' aria-label='Start Shiro on PC'>
    <div class='remote-banner-copy'>
      <Play size='1.7rem' class='flex-shrink-0 text-success' />
      <div class='mw-0 flex-1'>
        <div class='font-weight-bold font-size-14 text-truncate remote-banner-title' use:cutText={'.remote-status-banner'}>{serverLabel} online · Shiro closed</div>
      </div>
    </div>
    <div class='remote-banner-actions'>
      <button type='button' class='ui-btn ui-btn-primary ui-btn-sm remote-banner-btn is-primary' disabled={startingApp} on:click={handleStartShiru}>
        <Play size='1.35rem' fill='currentColor' />
        <span>{startingApp ? 'Starting…' : 'Start Shiro'}</span>
      </button>
      <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm ui-btn-icon remote-banner-btn is-icon' title='Retry connection' aria-label='Retry connection' on:click={() => refreshRemoteLibrary({ quiet: false })}>
        <RefreshCw size='1.4rem' />
      </button>
    </div>
  </div>
{:else if showWakeBanner}
  <div class='remote-status-banner wake-banner' class:is-compact={compact} role='region' aria-label='Wake PC'>
    <div class='remote-banner-copy'>
      <Power size='1.8rem' class='flex-shrink-0 text-warning' />
      <div class='mw-0 flex-1'>
        <div class='font-weight-bold font-size-14 text-truncate remote-banner-title' use:cutText={'.remote-status-banner'}>{serverLabel} offline</div>
      </div>
    </div>
    <div class='remote-banner-actions'>
      <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm remote-banner-btn is-primary' disabled={waking} on:click={handleWake}>
        <Power size='1.4rem' />
        <span>{waking ? 'Waking…' : 'Wake PC'}</span>
      </button>
      <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm ui-btn-icon remote-banner-btn is-icon' title='Retry connection' aria-label='Retry connection' on:click={() => refreshRemoteLibrary({ quiet: false })}>
        <RefreshCw size='1.4rem' />
      </button>
    </div>
  </div>
{/if}

<style>
  .remote-status-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    flex-wrap: wrap;
    padding: 0.85rem 1.2rem;
    margin: 0.6rem 0 1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
    border: 0;
    box-shadow: 0 4px 16px hsla(var(--black-color-hsl), 0.28);
  }
  .wake-banner {
    flex-wrap: nowrap;
  }
  .remote-status-banner.is-compact {
    margin: 0;
    padding: 0.75rem 1rem;
    gap: 0.75rem;
    background: var(--dark-color);
    box-shadow: none;
  }
  .remote-status-banner.is-compact .remote-banner-title {
    font-size: 1.3rem !important;
  }
  .remote-banner-copy {
    display: flex;
    align-items: center;
    gap: 0.85rem;
    min-width: 0;
    flex: 1 1 0;
  }
  .remote-banner-title {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .remote-banner-actions {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    flex-shrink: 0;
  }
  .remote-banner-btn {
    flex-shrink: 0;
  }
  .remote-banner-btn.is-primary {
    --ui-btn-gap: 0.45rem;
  }
  :global(:root.tv) .remote-banner-btn {
    --ui-btn-height: 3.4rem;
    --ui-btn-font-size: 1.3rem;
  }
  :global(:root.tv) .remote-banner-btn.is-primary {
    --ui-btn-px: 1.25rem;
    --ui-btn-gap: 0.55rem;
  }
  :global(:root.phone) .remote-status-banner {
    margin: 0 0 8px;
    padding: 10px 12px;
    gap: 10px;
    border-radius: 0.4rem;
    background: var(--phone-surface-1, var(--dark-color-light));
    border: 0;
    box-shadow: none;
  }
  :global(:root.phone) .remote-status-banner.is-compact {
    margin: 0;
    background: var(--dark-color);
  }
  :global(:root.phone) .remote-banner-copy {
    gap: 10px;
    flex: 1 1 0;
    min-width: 0;
  }
  :global(:root.phone) .remote-banner-copy :global(svg) {
    width: 18px;
    height: 18px;
  }
  :global(:root.phone) .remote-banner-copy .font-size-14 {
    font-size: 13px !important;
    line-height: 18px;
    color: hsla(var(--white-color-hsl), 0.94);
  }
  :global(:root.phone) .remote-banner-copy .font-size-12 {
    font-size: 12px !important;
    line-height: 16px;
    color: hsla(var(--white-color-hsl), 0.62) !important;
  }
  :global(:root.phone) .remote-banner-actions {
    gap: 8px;
  }
  :global(:root.phone) .remote-banner-btn {
    position: relative;
    --ui-btn-height: 36px;
    --ui-btn-font-size: 13px;
    --ui-btn-radius: 0.4rem;
  }
  :global(:root.phone) .remote-banner-btn::after {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  :global(:root.phone) .remote-banner-btn :global(svg) {
    width: 15px;
    height: 15px;
  }
  :global(:root.phone) .remote-banner-btn.is-primary {
    --ui-btn-px: 12px;
    --ui-btn-gap: 6px;
  }
</style>
