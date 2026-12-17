<script>
  import { onDestroy } from 'svelte'
  import { Power, Play, RefreshCw, X, Tv } from 'lucide-svelte'
  import { toast } from 'svelte-sonner'
  import {
    remoteServerConfig,
    remoteServerState,
    remoteServerNetworkAccess,
    remoteHandoffState,
    remoteEventsConnected,
    wakeRemotePc,
    refreshRemoteLibrary
  } from '@/modules/remoteServer/client.js'
  import { remoteServerConfigured, remoteServerDisplayLabel } from '@/modules/remoteServer/protocol.js'
  import { resumeFromRemoteHandoff } from '@/modules/remoteServer/tvCast.js'

  let waking = false
  let resuming = false
  let dismissedHandoffAt = 0
  let nowTick = Date.now()
  let wakeFollowupTimers = []
  const expiryTimer = setInterval(() => { nowTick = Date.now() }, 60_000)
  expiryTimer.unref?.()

  function clearWakeFollowups () {
    for (const t of wakeFollowupTimers) clearTimeout(t)
    wakeFollowupTimers = []
  }

  onDestroy(() => {
    clearInterval(expiryTimer)
    clearWakeFollowups()
  })

  $: cfg = $remoteServerConfig
  $: st = $remoteServerState
  $: netAccess = $remoteServerNetworkAccess
  $: configured = remoteServerConfigured(cfg)
  $: canWakeNow = Boolean((cfg?.mac && netAccess?.canLocalWol) || (cfg?.wakeUrl && netAccess?.canRemoteWake))
  $: showWakeBanner = configured && canWakeNow && !netAccess?.away && st?.status !== 'away' && (st?.status === 'error' || (st?.status === 'checking' && !$remoteEventsConnected))
  $: serverLabel = remoteServerDisplayLabel(cfg, st)
  $: if (!showWakeBanner && wakeFollowupTimers.length) clearWakeFollowups()

  $: handoff = $remoteHandoffState
  // Show Live Handoff banner for up to 30 minutes after the other device played or paused.
  $: showHandoffBanner = Boolean(
    configured &&
    handoff?.mediaId &&
    handoff.updatedAt !== dismissedHandoffAt &&
    (nowTick - (Number(handoff.updatedAt) || 0)) < 30 * 60_000
  )

  function formatTime (sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0))
    const m = Math.floor(s / 60)
    const r = s % 60
    return `${m}:${String(r).padStart(2, '0')}`
  }

  async function handleWake () {
    if (waking) return
    waking = true
    try {
      const res = await wakeRemotePc()
      if (res?.ok) {
        clearWakeFollowups()
        toast.success(`Wake signal sent to ${serverLabel}`, { description: 'Waiting for your PC to come online…' })
        const t1 = setTimeout(() => {
          refreshRemoteLibrary({ quiet: true }).catch(() => {})
        }, 4500)
        const t2 = setTimeout(async () => {
          wakeFollowupTimers = []
          if ($remoteServerState?.status === 'connected') return
          const check = await refreshRemoteLibrary({ quiet: true }).catch(() => null)
          if (!check?.ok && $remoteServerState?.status !== 'connected') {
            toast.info(`${serverLabel} did not wake up`, {
              description: 'Check that Wake on LAN / Wake on PCI-E is enabled in your PC BIOS (often off by default, especially on laptops) and your PC is on Ethernet + AC power.'
            })
          }
        }, 10_000)
        wakeFollowupTimers = [t1, t2]
      } else {
        toast.error('Could not wake PC', { description: res?.error || 'Check Wake-on-LAN settings in Settings > Client.' })
      }
    } finally {
      waking = false
    }
  }

  async function handleResume () {
    if (resuming || !handoff) return
    resuming = true
    try {
      await resumeFromRemoteHandoff(handoff)
    } finally {
      resuming = false
    }
  }
</script>

{#if showWakeBanner}
  <div class='remote-status-banner wake-banner' role='region' aria-label='Wake PC'>
    <div class='remote-banner-copy'>
      <Power size='1.8rem' class='flex-shrink-0 text-warning' />
      <div class='mw-0 flex-1'>
        <div class='font-weight-bold font-size-14 text-truncate remote-banner-title'>{serverLabel} offline</div>
      </div>
    </div>
    <div class='remote-banner-actions'>
      <button type='button' class='btn btn-secondary text-dark font-weight-bold border-0 btn-sm d-inline-flex align-items-center justify-content-center remote-banner-btn is-primary' disabled={waking} on:click={handleWake}>
        <Power size='1.4rem' />
        <span>{waking ? 'Waking…' : 'Wake PC'}</span>
      </button>
      <button type='button' class='btn btn-sm btn-square border-0 d-inline-flex align-items-center justify-content-center remote-banner-btn is-icon' title='Retry connection' aria-label='Retry connection' on:click={() => refreshRemoteLibrary({ quiet: false })}>
        <RefreshCw size='1.4rem' />
      </button>
    </div>
  </div>
{/if}

{#if showHandoffBanner}
  <div class='remote-status-banner handoff-banner' role='region' aria-label='Continue watching from another device'>
    <div class='remote-banner-copy'>
      <Tv size='1.8rem' class='flex-shrink-0 text-white' />
      <div class='mw-0 flex-1'>
        <div class='font-weight-bold font-size-14 text-truncate'>
          Continue from {handoff.deviceName || 'another device'}: {handoff.title || `Anime #${handoff.mediaId}`}
        </div>
        <div class='font-size-12 text-muted text-truncate remote-banner-time'>
          Episode {handoff.episode || 1} · {formatTime(handoff.currentTime)}
        </div>
      </div>
    </div>
    <div class='remote-banner-actions'>
      <button type='button' class='btn btn-secondary text-dark font-weight-bold border-0 btn-sm d-inline-flex align-items-center justify-content-center remote-banner-btn is-primary' disabled={resuming} on:click={handleResume}>
        <Play size='1.4rem' />
        <span>{resuming ? 'Opening…' : 'Continue here'}</span>
      </button>
      <button type='button' class='btn btn-sm btn-square border-0 d-inline-flex align-items-center justify-content-center remote-banner-btn is-icon' title='Dismiss' aria-label='Dismiss handoff' on:click={() => { dismissedHandoffAt = handoff.updatedAt }}>
        <X size='1.4rem' />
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
    border: 1px solid hsla(var(--white-color-hsl), 0.08);
    box-shadow: 0 4px 16px hsla(var(--black-color-hsl), 0.28);
  }
  .wake-banner {
    flex-wrap: nowrap;
    border-color: hsla(var(--warning-color-hsl), 0.28);
  }
  .handoff-banner {
    border-color: hsla(var(--white-color-hsl), 0.12);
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
  .remote-banner-time {
    font-variant-numeric: tabular-nums;
  }
  .remote-banner-actions {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    flex-shrink: 0;
  }
  .remote-banner-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    line-height: 1;
    flex-shrink: 0;
  }
  .remote-banner-btn.is-primary {
    gap: 0.45rem;
  }
  .remote-banner-btn.is-icon {
    padding: 0;
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.86);
  }
  .remote-banner-btn.is-icon:hover {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  :global(:root.tv) .remote-banner-btn {
    height: 3.4rem;
    min-height: 3.4rem;
    font-size: 1.3rem;
    line-height: 1;
  }
  :global(:root.tv) .remote-banner-btn.is-primary {
    padding: 0 1.25rem;
    gap: 0.55rem;
  }
  :global(:root.tv) .remote-banner-btn.is-icon {
    width: 3.4rem;
    min-width: 3.4rem;
    padding: 0;
  }
  :global(:root.phone) .remote-status-banner {
    margin: 0 0 8px;
    padding: 10px 12px;
    gap: 10px;
    border-radius: 0.4rem;
    background: var(--phone-surface-1, var(--dark-color-light));
    border: 1px solid var(--phone-hairline, hsla(var(--white-color-hsl), 0.08));
    box-shadow: none;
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
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 36px;
    min-height: 36px;
    border: 0 !important;
    border-radius: 0.4rem !important;
    font-size: 13px !important;
    line-height: 1 !important;
    box-shadow: none;
    transition: background-color 0.12s ease;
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
    padding: 0 12px;
    gap: 6px;
    background: hsl(var(--white-color-hsl)) !important;
    color: var(--dark-color) !important;
  }
  :global(:root.phone) .remote-banner-btn.is-primary:not(:disabled):active {
    background: var(--white-color-dim) !important;
  }
  :global(:root.phone) .remote-banner-btn.is-icon {
    width: 36px;
    min-width: 36px;
    padding: 0;
    background: var(--phone-surface-2, var(--dark-color-very-light)) !important;
    color: hsla(var(--white-color-hsl), 0.88) !important;
  }
  :global(:root.phone) .remote-banner-btn.is-icon:not(:disabled):active {
    background: var(--gray-color-light) !important;
  }
</style>
