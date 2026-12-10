<script>
  import { onDestroy } from 'svelte'
  import { Power, Play, RefreshCw, X, Tv } from 'lucide-svelte'
  import { toast } from 'svelte-sonner'
  import {
    remoteServerConfig,
    remoteServerState,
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
  const expiryTimer = setInterval(() => { nowTick = Date.now() }, 60_000)
  expiryTimer.unref?.()
  onDestroy(() => clearInterval(expiryTimer))

  $: cfg = $remoteServerConfig
  $: st = $remoteServerState
  $: configured = remoteServerConfigured(cfg)
  $: canWake = Boolean(cfg?.mac || cfg?.wakeUrl)
  $: showWakeBanner = configured && canWake && (st?.status === 'error' || (st?.status === 'checking' && !$remoteEventsConnected))
  $: serverLabel = remoteServerDisplayLabel(cfg, st)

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
        toast.success(`Wake signal sent to ${serverLabel}`, { description: 'Waiting for your PC to come online…' })
        setTimeout(() => { refreshRemoteLibrary({ quiet: true }).catch(() => {}) }, 4500)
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
        <div class='font-weight-bold font-size-14 text-truncate'>{serverLabel} appears asleep</div>
        <div class='font-size-12 text-muted text-truncate'>Wake your PC to turn it on and load your library.</div>
      </div>
    </div>
    <div class='remote-banner-actions'>
      <button type='button' class='btn btn-secondary text-dark font-weight-bold border-0 btn-sm d-flex align-items-center remote-banner-btn is-primary' disabled={waking} on:click={handleWake}>
        <Power size='1.4rem' />
        <span>{waking ? 'Waking…' : 'Wake PC'}</span>
      </button>
      <button type='button' class='btn btn-sm btn-square border-0 remote-banner-btn is-icon' title='Retry connection' aria-label='Retry connection' on:click={() => refreshRemoteLibrary({ quiet: false })}>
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
      <button type='button' class='btn btn-secondary text-dark font-weight-bold border-0 btn-sm d-flex align-items-center remote-banner-btn is-primary' disabled={resuming} on:click={handleResume}>
        <Play size='1.4rem' />
        <span>{resuming ? 'Opening…' : 'Continue here'}</span>
      </button>
      <button type='button' class='btn btn-sm btn-square border-0 remote-banner-btn is-icon' title='Dismiss' aria-label='Dismiss handoff' on:click={() => { dismissedHandoffAt = handoff.updatedAt }}>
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
    margin: 0.6rem 1.2rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
    border: 1px solid hsla(var(--white-color-hsl), 0.08);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.28);
  }
  .wake-banner {
    border-color: hsla(var(--warning-color-hsl, 48, 80%, 46%), 0.28);
  }
  .handoff-banner {
    border-color: hsla(var(--white-color-hsl), 0.12);
  }
  .remote-banner-copy {
    display: flex;
    align-items: center;
    gap: 0.85rem;
    min-width: 0;
    flex: 1 1 20rem;
  }
  .remote-banner-time {
    font-variant-numeric: tabular-nums;
  }
  .remote-banner-actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-shrink: 0;
  }
  .remote-banner-btn.is-primary {
    gap: 0.45rem;
  }
  .remote-banner-btn.is-icon {
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.86);
  }
  .remote-banner-btn.is-icon:hover {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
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
    flex: 1 1 180px;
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
    height: 36px;
    min-height: 36px;
    border: 0 !important;
    border-radius: 0.4rem !important;
    font-size: 13px !important;
    line-height: 18px !important;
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
    background: var(--gray-color-light) !important;
    color: hsl(var(--white-color-hsl)) !important;
  }
  :global(:root.phone) .remote-banner-btn.is-primary:not(:disabled):active {
    background: var(--phone-press-filled, hsl(212, 8%, 36%)) !important;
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
