<script>
  import { onDestroy, onMount, tick } from 'svelte'
  import { X, QrCode, RefreshCw, CheckCircle2, FolderOpen, Link2 } from 'lucide-svelte'
  import { SUPPORTS } from '@/modules/support.js'
  import { page, registerBackOverlay } from '@/modules/navigation.js'
  import {
    remoteServerEnabled,
    createRemoteDropSession,
    closeRemoteDropSession
  } from '@/modules/remoteServer/client.js'
  import { isShiroCompanionMode } from '@/modules/remoteServer/protocol.js'
  import { settings } from '@/modules/settings.js'
  import {
    tvDropState,
    closeTvDropModal,
    lastTvDropReceipt
  } from '@/modules/remoteServer/tvCast.js'
  import { qrSvgDataUri } from '@/modules/remoteServer/qr.js'
  import DialogShell from '@/components/DialogShell.svelte'
  import { cutText } from '@/modules/lib/cutText.js'

  let shellEl = null
  let previousFocus = null
  let wasOpen = false
  let loading = false
  let error = ''
  let session = null
  let qrSrc = ''
  let remainingLabel = ''
  let receivedBanner = ''
  let openAtMs = 0
  let tickTimer = null
  let autoCloseTimer = null

  $: isOpen = Boolean($tvDropState?.open)
  $: mode = $tvDropState?.mode === 'all' ? 'all' : 'subtitle'
  $: episodeLabel = $tvDropState?.episodeLabel || ''
  $: hasLocalFallback = Boolean(SUPPORTS.isAndroid && typeof $tvDropState?.onPickLocalFile === 'function')
  $: shiroPcPaired = Boolean($remoteServerEnabled && isShiroCompanionMode($settings?.remoteServer?.mode))

  function clearTimers () {
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null }
    if (autoCloseTimer) { clearTimeout(autoCloseTimer); autoCloseTimer = null }
  }

  function updateCountdown () {
    if (!session?.expiresAt) {
      remainingLabel = ''
      return
    }
    const leftSec = Math.max(0, Math.ceil((session.expiresAt - Date.now()) / 1000))
    if (leftSec <= 0) {
      remainingLabel = 'This link has expired. Choose New QR link.'
      return
    }
    const m = Math.floor(leftSec / 60)
    const s = leftSec % 60
    remainingLabel = `Expires in ${m}:${String(s).padStart(2, '0')}`
  }

  /** Counted up when the window is closed or asks for a new link: an answer to an earlier question is not shown. */
  let asking = 0

  function stopAsking () {
    asking++
    loading = false
  }

  async function startSession () {
    const asked = ++asking
    loading = true
    error = ''
    receivedBanner = ''
    const prevToken = session?.token || ''
    session = null
    qrSrc = ''
    clearTimers()
    if (prevToken) closeRemoteDropSession(prevToken).catch(() => {})

    if (!shiroPcPaired) {
      loading = false
      error = 'Pair this TV with Shiro PC in Settings > Client to scan and send files from your phone.'
      return
    }

    try {
      const res = await createRemoteDropSession({
        mode,
        episodeId: $tvDropState?.episodeId || '',
        episodeLabel,
        supportsFontImport: Boolean(SUPPORTS.isAndroid)
      })
      if (asked !== asking) {
        if (res?.token) closeRemoteDropSession(res.token).catch(() => {})
        return
      }
      if (!res?.ok || !res.url) {
        error = res?.error || 'Could not start a phone upload link on Shiro PC.'
        return
      }
      session = res
      qrSrc = qrSvgDataUri(res.url)
      updateCountdown()
      tickTimer = setInterval(updateCountdown, 1000)
    } catch (err) {
      if (asked === asking) error = String(err?.message || err || 'Could not reach Shiro PC.')
    } finally {
      if (asked === asking) loading = false
    }
  }

  function close () {
    const tok = session?.token || ''
    session = null
    qrSrc = ''
    error = ''
    receivedBanner = ''
    stopAsking()
    clearTimers()
    if (tok) closeRemoteDropSession(tok).catch(() => {})
    closeTvDropModal()
  }

  function openRemoteSettings () {
    close()
    page.navigateTo(page.SETTINGS)
  }

  function pickLocalInstead () {
    const fn = $tvDropState?.onPickLocalFile
    close()
    if (typeof fn === 'function') fn()
  }

  $: if (isOpen && !wasOpen) {
    wasOpen = true
    openAtMs = Date.now()
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    startSession()
    tick().then(() => {
      const target = shellEl?.querySelector('button:not([disabled])')
      target?.focus?.({ preventScroll: true })
    })
  } else if (!isOpen && wasOpen) {
    wasOpen = false
    stopAsking()
    clearTimers()
    if (previousFocus && previousFocus.isConnected) {
      try { previousFocus.focus({ preventScroll: true }) } catch {}
    }
    previousFocus = null
  }

  $: if (isOpen && $lastTvDropReceipt && Number($lastTvDropReceipt.at) >= openAtMs) {
    receivedBanner = `Received ${$lastTvDropReceipt.label} from ${$lastTvDropReceipt.from || 'Remote'}`
    if (mode === 'subtitle' && $lastTvDropReceipt.kind === 'addSubtitle') {
      if (autoCloseTimer) clearTimeout(autoCloseTimer)
      autoCloseTimer = setTimeout(() => {
        if (isOpen) close()
      }, 1200)
    }
  }

  onMount(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && isOpen) {
        e.preventDefault()
        e.stopImmediatePropagation()
        close()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    const unregBack = registerBackOverlay(() => {
      if (!isOpen) return false
      close()
      return true
    })
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      unregBack()
    }
  })

  onDestroy(() => {
    stopAsking()
    clearTimers()
    if (session?.token) closeRemoteDropSession(session.token).catch(() => {})
  })
</script>

{#if isOpen}
  <DialogShell
    modalShow={true}
    ariaLabel='Send from Phone or PC'
    maxWidth='66rem'
    zIndex={12100}
    sheetOnPhone={true}
    flexColumn={true}
    dialogClass='tvdrop-dialog'
    bind:dialogEl={shellEl}
    onScrimClick={close}
  >
      <header class='tvdrop-head'>
        <div class='tvdrop-title-wrap'>
          <QrCode size='1.8rem' strokeWidth='2.1' class='tvdrop-title-icon' />
          <div class='tvdrop-title-text'>
            <h3 class='tvdrop-title'>
              {mode === 'subtitle' ? 'Send subtitles from phone or PC' : 'Send files or text from phone or PC'}
            </h3>
            {#if episodeLabel}
              <p class='tvdrop-sub' use:cutText>{episodeLabel}</p>
            {/if}
          </div>
        </div>
        <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon tvdrop-close' aria-label='Close' title='Close' on:click={close}>
          <X size='2rem' strokeWidth='2.2' />
        </button>
      </header>

      {#if receivedBanner}
        <div class='tvdrop-received' role='status'>
          <CheckCircle2 size='1.8rem' strokeWidth='2.2' />
          <span>{receivedBanner}</span>
        </div>
      {/if}

      {#if loading}
        <div class='tvdrop-state'>
          <p class='tvdrop-hint'>Creating link...</p>
        </div>
      {:else if error}
        <div class='tvdrop-state'>
          <p class='tvdrop-error'>{error}</p>
        </div>
      {:else if session}
        <div class='tvdrop-body'>
          <div class='tvdrop-qr-box'>
            {#if qrSrc}
              <img class='tvdrop-qr-img' src={qrSrc} alt='QR code to send files from phone' />
            {/if}
          </div>
          <div class='tvdrop-info'>
            <div class='tvdrop-url-card'>
              <span class='tvdrop-url-label'>Scan QR or open on the same Wi-Fi</span>
              <code class='tvdrop-url'>{session.url}</code>
              {#if remainingLabel}
                <span class='tvdrop-timer'>{remainingLabel}</span>
              {/if}
            </div>
          </div>
        </div>
      {/if}

      <footer class='tvdrop-foot'>
        {#if !shiroPcPaired}
          <button type='button' class='ui-btn ui-btn-primary' on:click={openRemoteSettings}>
            <Link2 size='1.5rem' /><span>Open Settings</span>
          </button>
        {:else}
          <button type='button' class='ui-btn ui-btn-quiet' aria-disabled={loading} on:click={() => { if (!loading) startSession() }}>
            <RefreshCw size='1.5rem' /><span>New QR link</span>
          </button>
        {/if}
        {#if hasLocalFallback}
          <button type='button' class='ui-btn ui-btn-quiet' on:click={pickLocalInstead}>
            <FolderOpen size='1.5rem' /><span>Browse device files</span>
          </button>
        {/if}
        <button type='button' class='ui-btn' class:ui-btn-primary={shiroPcPaired} class:ui-btn-quiet={!shiroPcPaired} on:click={close}>
          <span>Done</span>
        </button>
      </footer>
  </DialogShell>
{/if}

<style>
  :global(.tvdrop-dialog) {
    color: var(--ink-body);
    gap: 1.6rem;
  }

  .tvdrop-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1.2rem;
  }
  .tvdrop-title-wrap {
    display: flex;
    align-items: flex-start;
    gap: 1rem;
    min-width: 0;
  }
  .tvdrop-title-wrap :global(.tvdrop-title-icon) {
    flex-shrink: 0;
    margin-top: 0.2rem;
    color: var(--ink-strong);
  }
  .tvdrop-title-text {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 0;
  }
  .tvdrop-title {
    margin: 0;
    font-size: 1.85rem;
    line-height: 1.25;
    font-weight: 700;
    color: var(--ink-strong);
  }
  .tvdrop-sub {
    margin: 0;
    font-size: 1.35rem;
    color: var(--ink-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tvdrop-close {
    flex-shrink: 0;
  }

  .tvdrop-received {
    display: flex;
    align-items: center;
    gap: 0.85rem;
    padding: 1rem 1.2rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--surface-control);
    color: var(--completed-color);
    font-size: 1.4rem;
    font-weight: 600;
  }

  .tvdrop-body {
    display: flex;
    align-items: center;
    gap: 2rem;
  }
  .tvdrop-qr-box {
    flex-shrink: 0;
    width: 19rem;
    height: 19rem;
    background: hsl(var(--white-color-hsl));
    border-radius: 0.6rem;
    padding: 1rem;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .tvdrop-qr-img {
    width: 100%;
    height: 100%;
    display: block;
    image-rendering: pixelated;
  }

  .tvdrop-info {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1.1rem;
  }
  .tvdrop-url-card {
    background: var(--surface-control);
    border: 1px solid var(--hairline-subtle);
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 1rem 1.2rem;
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }
  .tvdrop-url-label {
    font-size: 1.2rem;
    color: var(--ink-muted);
  }
  .tvdrop-url {
    font-size: 1.3rem;
    line-height: 1.35;
    color: var(--ink-strong);
    word-break: break-all;
    background: transparent;
    padding: 0;
  }
  .tvdrop-timer {
    font-size: 1.2rem;
    color: var(--ink-muted);
    font-variant-numeric: tabular-nums;
  }
  .tvdrop-state {
    background: var(--surface-control);
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 1.6rem;
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
  }
  .tvdrop-error {
    margin: 0;
    font-size: 1.45rem;
    color: var(--danger-ink);
    font-weight: 600;
  }
  .tvdrop-hint {
    margin: 0;
    font-size: 1.35rem;
    color: var(--ink-muted);
    line-height: 1.45;
  }

  .tvdrop-foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 0.9rem;
    padding-top: 0.4rem;
  }

  @media (max-width: 680px) {
    .tvdrop-body {
      flex-direction: column;
      align-items: flex-start;
    }
    .tvdrop-qr-box {
      width: 16rem;
      height: 16rem;
    }
  }
</style>
