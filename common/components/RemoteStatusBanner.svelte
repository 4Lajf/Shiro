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
        toast.success(`Wake signal sent to ${serverLabel}`, { description: 'Waiting for your PC to come online...' })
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
      <div class='min-w-0'>
        <div class='font-weight-bold font-size-14 text-truncate'>{serverLabel} appears asleep</div>
        <div class='font-size-12 text-muted text-truncate'>Tap Wake PC to turn it on and load your library.</div>
      </div>
    </div>
    <div class='remote-banner-actions'>
      <button type='button' class='btn btn-primary btn-sm d-flex align-items-center' style='gap: 0.45rem;' disabled={waking} on:click={handleWake}>
        <Power size='1.4rem' />
        <span>{waking ? 'Waking...' : 'Wake PC'}</span>
      </button>
      <button type='button' class='btn btn-secondary btn-sm btn-square' title='Retry connection' aria-label='Retry connection' on:click={() => refreshRemoteLibrary({ quiet: false })}>
        <RefreshCw size='1.4rem' />
      </button>
    </div>
  </div>
{/if}

{#if showHandoffBanner}
  <div class='remote-status-banner handoff-banner' role='region' aria-label='Continue watching from another device'>
    <div class='remote-banner-copy'>
      <Tv size='1.8rem' class='flex-shrink-0 text-primary' />
      <div class='min-w-0'>
        <div class='font-weight-bold font-size-14 text-truncate'>
          Continue from {handoff.deviceName || 'another device'}: {handoff.title || `Anime #${handoff.mediaId}`}
        </div>
        <div class='font-size-12 text-muted text-truncate'>
          Episode {handoff.episode || 1} · {formatTime(handoff.currentTime)}
        </div>
      </div>
    </div>
    <div class='remote-banner-actions'>
      <button type='button' class='btn btn-primary btn-sm d-flex align-items-center' style='gap: 0.45rem;' disabled={resuming} on:click={handleResume}>
        <Play size='1.4rem' />
        <span>{resuming ? 'Opening...' : 'Continue here'}</span>
      </button>
      <button type='button' class='btn btn-secondary btn-sm btn-square' title='Dismiss' aria-label='Dismiss handoff' on:click={() => { dismissedHandoffAt = handoff.updatedAt }}>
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
    border-radius: 0.75rem;
    background: rgba(24, 27, 34, 0.92);
    border: 1px solid rgba(255, 255, 255, 0.12);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.28);
  }
  .wake-banner {
    border-color: rgba(245, 185, 66, 0.35);
  }
  .handoff-banner {
    border-color: rgba(98, 160, 255, 0.38);
  }
  .remote-banner-copy {
    display: flex;
    align-items: center;
    gap: 0.85rem;
    min-width: 0;
    flex: 1 1 20rem;
  }
  .remote-banner-actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-shrink: 0;
  }
</style>
