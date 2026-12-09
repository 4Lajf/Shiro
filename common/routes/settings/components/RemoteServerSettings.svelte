<script>
  import { onMount, onDestroy } from 'svelte'
  import { toast } from 'svelte-sonner'
  import { Copy, Check, RefreshCw, KeyRound, Eye, EyeOff, Link2, Tv, Wifi, QrCode, CloudUpload, Power, Wrench, ChevronDown, ChevronUp } from 'lucide-svelte'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import ClampedNumber from '@/components/inputs/ClampedNumber.svelte'
  import { REMOTE_HOST, ANDROID } from '@/modules/bridge.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import {
    remoteHostStatus,
    refreshRemoteHostStatus,
    configureRemoteHost,
    createRemotePairingCode,
    regenerateRemoteToken,
    getWolStatus,
    autoConfigureWol
  } from '@/modules/remoteServer/hostBridge.js'
  import {
    remoteServerState,
    remoteServerActiveUrl,
    remoteConnectedDevices,
    remoteEventsConnected,
    pairWithRemoteServer,
    testRemoteServerConnection,
    refreshRemoteLibrary,
    discoverRemoteServers,
    handlePairingLink,
    syncRemoteProfile,
    wakeRemotePc,
    deriveWolRelayToken
  } from '@/modules/remoteServer/client.js'
  import { tvRemoteOpen } from '@/modules/remoteServer/tvCast.js'
  import { launchSetupWizard } from '@/modules/firstLaunchSetupTrigger.js'
  import { lanSyncStatus, triggerLanLibrarySync } from '@/modules/lanSync/client.js'
  import { DEFAULT_REMOTE_SERVER_SETTINGS, normalizeServerUrl, normalizeMacAddress, normalizeWakeUrl, buildPairingUri } from '@/modules/remoteServer/protocol.js'
  import { qrSvgDataUri } from '@/modules/remoteServer/qr.js'

  export let settings

  const EXPOSE_OPTIONS = [
    { value: 'lan', label: 'Home network (LAN)' },
    { value: 'tailscale', label: 'Tailscale' },
    { value: 'local', label: 'This PC only' }
  ]
  const MODE_OPTIONS = [
    { value: 'pc', label: 'Shiru on PC' },
    { value: 'custom', label: 'External server / NAS' }
  ]
  const STREAM_QUALITY_OPTIONS = [
    { value: 'auto', label: 'Auto (Original on Wi-Fi, 720p away)' },
    { value: 'original', label: 'Original quality (Direct Play)' },
    { value: '720p', label: '720p (Bandwidth saver)' },
    { value: '480p', label: '480p (Low mobile data)' }
  ]
  const PREFETCH_COUNT_OPTIONS = [
    { value: 1, label: 'Next 1 episode' },
    { value: 2, label: 'Next 2 episodes' },
    { value: 3, label: 'Next 3 episodes' }
  ]

  // Ensure settings.remoteServer always exists before binding.
  $: if (!settings.remoteServer || typeof settings.remoteServer !== 'object') {
    settings.remoteServer = { ...DEFAULT_REMOTE_SERVER_SETTINGS }
  }

  let hostBusy = false
  let hostPort = 8789
  let hostExpose = 'lan'
  let hostName = ''
  let showHostToken = false
  let copiedKey = ''
  let copiedTimer = null

  let pairingCodeInput = ''
  let urlDraft = ''
  let fallbackUrlDraft = ''
  let lastSyncedUrl = ''
  let lastSyncedFallback = ''
  let pairingBusy = false

  $: if ((settings.remoteServer?.url || '') !== lastSyncedUrl) {
    lastSyncedUrl = settings.remoteServer?.url || ''
    urlDraft = lastSyncedUrl
  }
  $: if ((settings.remoteServer?.fallbackUrl || '') !== lastSyncedFallback) {
    lastSyncedFallback = settings.remoteServer?.fallbackUrl || ''
    fallbackUrlDraft = lastSyncedFallback
  }

  function originOf (raw) {
    try { return raw ? new URL(raw).origin : '' } catch { return '' }
  }

  function commitServerUrls () {
    const nextUrl = String(urlDraft || '').trim()
    const nextFallback = String(fallbackUrlDraft || '').trim()
    const prevUrl = String(settings.remoteServer?.url || '').trim()
    const prevFallback = String(settings.remoteServer?.fallbackUrl || '').trim()
    const prevOrigins = new Set([originOf(prevUrl), originOf(prevFallback)].filter(Boolean))
    const nextOrigin = originOf(nextUrl)
    if (settings.remoteServer.token && nextOrigin && prevOrigins.size > 0 && !prevOrigins.has(nextOrigin)) {
      // Never send an existing paired master token to a different origin edited by hand.
      settings.remoteServer.token = ''
    }
    if (nextUrl !== prevUrl) {
      lastSyncedUrl = nextUrl
      settings.remoteServer.url = nextUrl
    }
    if (nextFallback !== prevFallback) {
      lastSyncedFallback = nextFallback
      settings.remoteServer.fallbackUrl = nextFallback
    }
  }
  let testingBusy = false
  let refreshingBusy = false
  let discoveringBusy = false
  let scanningQrBusy = false
  let syncingProfileBusy = false
  let wolStatus = null
  let wolBusy = false
  let wolGuideOpen = false
  let wakingBusy = false
  let tvRelayStatus = { running: false, relayUrl: '', tailscaleIp: '', port: 8790 }
  let tvRelayBusy = false
  let deviceSetup = { tailscaleInstalled: false, tailscaleConnected: false, tailscaleIp: '', batteryUnrestricted: false }
  let discoveredServers = []
  let showClientToken = false
  let nowTick = Date.now()
  let tickTimer = null

  $: host = $remoteHostStatus
  $: clientState = $remoteServerState
  $: onlineDevices = (() => {
    const map = new Map()
    for (const d of [...(host?.connectedDevices || []), ...($remoteConnectedDevices || [])]) {
      if (d?.deviceId) map.set(d.deviceId, d)
    }
    return [...map.values()]
  })()

  async function handleScanQr () {
    if (scanningQrBusy || typeof ANDROID.scanQrCode !== 'function') return
    scanningQrBusy = true
    try {
      const res = await ANDROID.scanQrCode()
      if (res?.cancelled) return
      const text = String(res?.content || '').trim()
      if (!text) return
      if (/^shiru:\/\/pair/i.test(text)) {
        await handlePairingLink(text, { fromApp: true })
      } else {
        toast.error('Not a Shiru pairing QR code', { description: text.slice(0, 80) })
      }
    } catch (err) {
      toast.error('QR scan failed', { description: String(err?.message || err) })
    } finally {
      scanningQrBusy = false
    }
  }

  async function handleSyncProfileNow () {
    if (syncingProfileBusy) return
    syncingProfileBusy = true
    try {
      const res = await syncRemoteProfile({ push: true })
      if (res.ok) toast.success('Library & watch progress synced')
      else toast.error('Library sync failed', { description: res.error || 'Could not reach server' })
    } finally {
      syncingProfileBusy = false
    }
  }

  let lanSyncBusy = false
  async function handleLanSyncNow () {
    if (lanSyncBusy) return
    lanSyncBusy = true
    try {
      const ok = await triggerLanLibrarySync()
      if (ok) toast.success('Broadcasted library sync on your network')
      else toast.message('Local network library sync is turned off')
    } finally {
      lanSyncBusy = false
    }
  }

  async function toggleAllowRemoteDelete (e) {
    if (hostBusy) return
    const next = Boolean(e?.currentTarget?.checked)
    hostBusy = true
    try {
      const res = await configureRemoteHost({
        enabled: true,
        port: hostPort,
        exposeMode: hostExpose,
        serverName: hostName,
        allowRemoteDelete: next
      })
      if (res?.error) toast.error('Could not update server', { description: res.error })
    } finally {
      hostBusy = false
    }
  }
  $: pairRemainingSec = host?.pairing?.expiresAt ? Math.max(0, Math.ceil((host.pairing.expiresAt - nowTick) / 1000)) : 0
  $: formattedPairingCode = host?.pairing?.code && pairRemainingSec > 0
    ? `${host.pairing.code.slice(0, 3)} ${host.pairing.code.slice(3)}`
    : ''
  $: pairingTargetUrl = host?.lanUrl || (host?.tailscaleAttached ? host?.tailscaleUrl : '') || host?.localUrl || ''
  $: pairingFallbackUrl = host?.lanUrl && host?.tailscaleUrl && (host?.tailscaleAttached || host?.exposeMode === 'lan') ? host.tailscaleUrl : ''
  $: pairingUri = host?.pairing?.code && pairRemainingSec > 0 && pairingTargetUrl
    ? buildPairingUri(pairingTargetUrl, host.pairing.code, { fallbackUrl: pairingFallbackUrl, mac: host?.mac || wolStatus?.mac || '' })
    : ''
  $: pairingQrSrc = pairingUri ? qrSvgDataUri(pairingUri) : ''

  async function refreshWol () {
    if (!REMOTE_HOST.supported) return
    try {
      wolStatus = await getWolStatus()
    } catch {}
  }

  async function handleAutoConfigureWol () {
    if (wolBusy) return
    wolBusy = true
    try {
      const res = await autoConfigureWol()
      if (res?.status) wolStatus = res.status
      else await refreshWol()
      if (res?.ok) {
        toast.success('Wake-on-LAN configured', { description: res.message || 'OS settings are ready. Keep BIOS Wake on PCI-E enabled.' })
      } else {
        wolGuideOpen = true
        toast.warning('Manual Wake-on-LAN step needed', { description: res?.error || 'Follow the setup guide below.' })
      }
    } finally {
      wolBusy = false
    }
  }

  async function refreshTvRelay () {
    if (!SUPPORTS.isAndroid) return
    try {
      if (typeof ANDROID.getDeviceSetupStatus === 'function') {
        const dev = await ANDROID.getDeviceSetupStatus()
        if (dev && typeof dev === 'object') deviceSetup = dev
      }
      if (SUPPORTS.isTV && typeof ANDROID.getWolRelayStatus === 'function') {
        const st = await ANDROID.getWolRelayStatus()
        if (st && typeof st === 'object') tvRelayStatus = st
      }
    } catch {}
  }

  async function openAndroidTailscale () {
    await ANDROID.openTailscaleSetup()
    setTimeout(() => refreshTvRelay(), 2500)
  }

  async function openAndroidBattery () {
    await ANDROID.openBatterySettings()
    setTimeout(() => refreshTvRelay(), 2500)
  }

  async function openAndroidPower () {
    await ANDROID.openPowerSettings()
  }

  async function openPcHelper (target) {
    await REMOTE_HOST.openSystemHelper(target)
  }

  async function toggleTvWolRelay (e) {
    if (tvRelayBusy || !SUPPORTS.isTV) return
    const next = Boolean(e?.currentTarget?.checked)
    tvRelayBusy = true
    try {
      if (next) {
        const relayToken = await deriveWolRelayToken(settings.remoteServer.token)
        const res = await ANDROID.startWolRelay({
          port: 8790,
          token: relayToken,
          mac: settings.remoteServer.mac
        })
        if (res?.ok) {
          settings.remoteServer.tvWolRelay = true
          tvRelayStatus = res
          toast.success('TV Wake-on-LAN relay started', {
            description: res.relayUrl ? `Paste ${res.relayUrl} into Remote Wake URL on your phone.` : 'Install Tailscale on this TV to get a remote Tailscale URL.'
          })
        } else {
          settings.remoteServer.tvWolRelay = false
          toast.error('Could not start TV WoL relay', { description: res?.error || 'Pair with your PC first.' })
        }
      } else {
        const res = await ANDROID.stopWolRelay()
        settings.remoteServer.tvWolRelay = false
        if (res) tvRelayStatus = res
      }
    } finally {
      tvRelayBusy = false
    }
  }

  async function handleWakePc () {
    if (wakingBusy) return
    wakingBusy = true
    try {
      const mac = normalizeMacAddress(settings.remoteServer.mac)
      const wakeUrl = normalizeWakeUrl(settings.remoteServer.wakeUrl)
      const res = await wakeRemotePc(mac, wakeUrl)
      if (!res?.ok) {
        toast.error('Could not send Wake-on-LAN signal', { description: res?.error || 'Check the MAC address or Remote Wake URL.' })
        return
      }
      const via = [res.localSent && 'local Wi-Fi', res.remoteSent && 'Remote Wake URL'].filter(Boolean).join(' + ')
      toast.success('Wake signal sent', { description: `Sent via ${via}. Checking connection in 6 seconds…` })
      setTimeout(async () => {
        const check = await testRemoteServerConnection(settings.remoteServer.url, settings.remoteServer.token)
        if (check.ok) {
          await refreshRemoteLibrary({ quiet: true })
          toast.success(`${check.data?.serverName || 'PC'} is awake and connected`)
        }
      }, 6_000)
    } finally {
      wakingBusy = false
    }
  }

  function selectDiscoveredServer (srv) {
    if (!srv?.url) return
    const curOrigin = (() => { try { return settings.remoteServer.url ? new URL(settings.remoteServer.url).origin : '' } catch { return '' } })()
    const fbOrigin = (() => { try { return settings.remoteServer.fallbackUrl ? new URL(settings.remoteServer.fallbackUrl).origin : '' } catch { return '' } })()
    const nextOrigin = (() => { try { return new URL(srv.url).origin } catch { return '' } })()
    const samePairedServer = Boolean(nextOrigin && (nextOrigin === curOrigin || nextOrigin === fbOrigin))
    if (settings.remoteServer.token && !samePairedServer) {
      // Never send an existing paired token to a different newly-discovered host; force re-pairing.
      settings.remoteServer.token = ''
      settings.remoteServer.fallbackUrl = ''
      settings.remoteServer.mac = ''
    }
    settings.remoteServer.url = srv.url
    if (srv.tailscaleUrl && srv.tailscaleUrl !== srv.url) settings.remoteServer.fallbackUrl = srv.tailscaleUrl
    if (srv.mac) settings.remoteServer.mac = srv.mac
    settings.remoteServer.mode = srv.serverKind === 'anime-release-index' ? 'custom' : 'pc'
  }

  async function handleDiscover () {
    if (discoveringBusy) return
    discoveringBusy = true
    try {
      const list = await discoverRemoteServers()
      discoveredServers = list
      if (list.length === 1) {
        if (!settings.remoteServer.token) {
          selectDiscoveredServer(list[0])
          toast.success(`Found ${list[0].serverName}`, { description: list[0].url })
        } else {
          toast.success(`Found ${list[0].serverName}`, { description: `Tap the chip below to switch to ${list[0].url} and re-pair.` })
        }
      } else if (list.length > 1) {
        toast.success(`Found ${list.length} Shiru servers on your network`)
      } else {
        toast.message('No Shiru PC found on Wi-Fi', {
          description: 'Make sure "Share with TV & devices" is enabled in Home network (LAN) mode on your PC.'
        })
      }
    } finally {
      discoveringBusy = false
    }
  }

  function markCopied (key, value, label) {
    if (!value) return
    copyToClipboard(value, label)
    copiedKey = key
    clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => { copiedKey = '' }, 2000)
  }

  async function syncHostFromStatus () {
    const st = await refreshRemoteHostStatus()
    if (st) {
      hostPort = Number(st.config?.port ?? st.port) || 8789
      hostExpose = st.config?.exposeMode || st.exposeMode || 'lan'
      hostName = st.config?.serverName || st.serverName || ''
    }
    refreshWol()
  }

  async function toggleHost (enabled) {
    if (hostBusy) return
    hostBusy = true
    try {
      const res = await configureRemoteHost({
        enabled,
        port: hostPort,
        exposeMode: hostExpose,
        serverName: hostName
      })
      if (res?.error) toast.error('Remote host failed', { description: res.error })
      else if (enabled) toast.success('Ready for TV connections', { description: res?.lanUrl || res?.tailscaleUrl || res?.localUrl || '' })
    } finally {
      hostBusy = false
    }
  }

  async function applyHostConfig () {
    if (hostBusy || !host?.config?.enabled) return
    hostBusy = true
    try {
      const res = await configureRemoteHost({
        enabled: true,
        port: hostPort,
        exposeMode: hostExpose,
        serverName: hostName
      })
      if (res?.error) toast.error('Could not update server', { description: res.error })
      else toast.success('Remote host updated')
    } finally {
      hostBusy = false
    }
  }

  async function showNewPairingCode () {
    if (hostBusy) return
    hostBusy = true
    try {
      await createRemotePairingCode()
      nowTick = Date.now()
    } finally {
      hostBusy = false
    }
  }

  async function rotateHostToken () {
    if (hostBusy) return
    hostBusy = true
    try {
      await regenerateRemoteToken()
      toast.success('Access token regenerated', { description: 'Paired TVs will need the new token or a fresh pairing code.' })
    } finally {
      hostBusy = false
    }
  }

  async function handlePair () {
    if (pairingBusy) return
    commitServerUrls()
    pairingBusy = true
    try {
      const res = await pairWithRemoteServer(settings.remoteServer.url, pairingCodeInput)
      if (res.ok) {
        pairingCodeInput = ''
        toast.success(`Paired with ${res.serverName || 'PC'}`)
      } else {
        toast.error('Pairing failed', { description: res.error })
      }
    } finally {
      pairingBusy = false
    }
  }

  async function handleTest () {
    if (testingBusy) return
    commitServerUrls()
    testingBusy = true
    try {
      const normalized = normalizeServerUrl(settings.remoteServer.url)
      if (normalized && normalized !== settings.remoteServer.url) {
        lastSyncedUrl = normalized
        urlDraft = normalized
        settings.remoteServer.url = normalized
      }
      const res = await testRemoteServerConnection(settings.remoteServer.url, settings.remoteServer.token)
      if (res.ok) {
        await refreshRemoteLibrary({ quiet: true })
        toast.success('Connected', {
          description: `${res.data?.serverName || 'Remote server'} · ${res.data?.counts?.episodes ?? 0} saved episode${(res.data?.counts?.episodes ?? 0) === 1 ? '' : 's'}`
        })
      } else {
        toast.error('Connection failed', { description: res.error })
      }
    } finally {
      testingBusy = false
    }
  }

  async function handleRefresh () {
    if (refreshingBusy) return
    refreshingBusy = true
    try {
      const res = await refreshRemoteLibrary({ quiet: false })
      if (res.ok) {
        toast.success('Remote library updated', {
          description: `${res.episodes.length} saved episode${res.episodes.length === 1 ? '' : 's'}`
        })
      }
    } finally {
      refreshingBusy = false
    }
  }

  onMount(() => {
    if (REMOTE_HOST.supported) syncHostFromStatus()
    if (SUPPORTS.isAndroid) refreshTvRelay()
    tickTimer = setInterval(() => {
      if (host?.pairing?.expiresAt) nowTick = Date.now()
    }, 1000)
    tickTimer.unref?.()
  })

  onDestroy(() => {
    clearTimeout(copiedTimer)
    clearInterval(tickTimer)
  })
</script>

{#if REMOTE_HOST.supported}
  <div class='d-flex align-items-center justify-content-between flex-wrap gap-10 mb-10'>
    <h4 class='m-0 font-weight-bold'>Share with TV & devices</h4>
    <button type='button' class='btn btn-secondary btn-sm' on:click={() => launchSetupWizard({ advanced: true, step: 'host_server' })}>
      Guided media server setup
    </button>
  </div>
  <SettingCard title='Accept TV downloads & stream library' description='Let a TV running Shiru send downloads to this PC and stream your saved episodes back over your home network or Tailscale.'>
    <div class='custom-switch fit-content'>
      <input
        type='checkbox'
        id='remote-host-enabled'
        checked={!!host?.config?.enabled}
        disabled={hostBusy}
        on:change={(e) => toggleHost(e.currentTarget.checked)}
      />
      <label for='remote-host-enabled'>{host?.config?.enabled ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>

  {#if host?.config?.enabled}
    <SettingCard title='Network access' description='Home network lets any TV on your Wi-Fi or LAN connect. Tailscale limits access to your Tailnet.'>
      <SelectMenu
        variant='control'
        class='bg-dark mw-220 w-220'
        label='Network access'
        options={EXPOSE_OPTIONS}
        bind:value={hostExpose}
        on:change={applyHostConfig}
      />
    </SettingCard>

    <SettingCard title='Server name and port' description='Name shown on your TV and the port this PC listens on (default 8789).'>
      <div class='d-flex flex-wrap align-items-center gap-10 mw-full'>
        <input
          type='text'
          class='form-control bg-dark w-200 mw-full'
          placeholder='Shiru PC'
          bind:value={hostName}
          on:blur={applyHostConfig}
        />
        <ClampedNumber
          bind:bindTo={hostPort}
          min={1024}
          max={65535}
          class='form-control text-right bg-dark w-100 mw-100'
        />
        <button type='button' class='btn btn-secondary' disabled={hostBusy} on:click={applyHostConfig}>Apply</button>
      </div>
    </SettingCard>

    <SettingCard title='Address for your TV' description={host.running ? `Running · ${host.episodesCount} saved episode${host.episodesCount === 1 ? '' : 's'} ready to stream.` : (host.lastError || 'Not running.')}>
      <div class='d-flex flex-column gap-10 mw-full w-400'>
        {#if host.lanUrl}
          <div class='remote-url-row'>
            <span class='remote-badge'>LAN</span>
            <code class='remote-code text-truncate'>{host.lanUrl}</code>
            <button type='button' class='btn btn-square btn-secondary' aria-label='Copy LAN address' on:click={() => markCopied('lan', host.lanUrl, 'LAN address')}>
              {#if copiedKey === 'lan'}<Check size='1.5rem' />{:else}<Copy size='1.5rem' />{/if}
            </button>
          </div>
        {/if}
        {#if host.tailscaleUrl && (host.tailscaleAttached || host.exposeMode === 'lan')}
          <div class='remote-url-row'>
            <span class='remote-badge'>Tailscale</span>
            <code class='remote-code text-truncate'>{host.tailscaleUrl}</code>
            <button type='button' class='btn btn-square btn-secondary' aria-label='Copy Tailscale address' on:click={() => markCopied('ts', host.tailscaleUrl, 'Tailscale address')}>
              {#if copiedKey === 'ts'}<Check size='1.5rem' />{:else}<Copy size='1.5rem' />{/if}
            </button>
          </div>
        {/if}
        {#if !host.lanUrl && !(host.tailscaleUrl && host.tailscaleAttached)}
          <div class='remote-url-row'>
            <span class='remote-badge'>Local</span>
            <code class='remote-code text-truncate'>{host.localUrl || `http://127.0.0.1:${hostPort}`}</code>
            <button type='button' class='btn btn-square btn-secondary' aria-label='Copy local address' on:click={() => markCopied('local', host.localUrl, 'local address')}>
              {#if copiedKey === 'local'}<Check size='1.5rem' />{:else}<Copy size='1.5rem' />{/if}
            </button>
          </div>
        {/if}
        {#if host.running && pairingTargetUrl}
          <div class='font-size-12 text-muted mt-5'>
            Browser Web Player: open <code class='text-white'>{pairingTargetUrl}</code> in any phone, iPad, or laptop browser and pair with a 6-digit code.
          </div>
        {/if}
      </div>
    </SettingCard>

    <SettingCard title='Pair a TV' description='Create a one-time 6-digit code (valid 5 minutes) to pair your TV without typing the full access token.'>
      <div class='d-flex flex-column gap-10 mw-full w-400'>
        <div class='d-flex flex-wrap align-items-center gap-10'>
          <button type='button' class='btn btn-primary d-flex align-items-center gap-5' disabled={hostBusy || !host.running} on:click={showNewPairingCode}>
            <Tv size='1.6rem' />
            <span>{formattedPairingCode ? 'New pairing code' : 'Show pairing code'}</span>
          </button>
          {#if formattedPairingCode}
            <span class='pairing-code-pill' aria-live='polite'>{formattedPairingCode}</span>
            <span class='text-muted font-size-12'>Expires in {Math.floor(pairRemainingSec / 60)}:{String(pairRemainingSec % 60).padStart(2, '0')}</span>
          {/if}
        </div>
        {#if pairingQrSrc}
          <div class='pairing-qr-box'>
            <img src={pairingQrSrc} alt='QR code to pair Shiru' class='pairing-qr-img' />
            <div class='d-flex flex-column gap-5 mw-0 flex-1'>
              <div class='font-size-13 font-weight-semi-bold'>Scan on phone or copy link</div>
              <div class='text-muted font-size-12'>Opens Shiru and pairs with this PC in one tap.</div>
              <button type='button' class='btn btn-secondary btn-sm align-self-start d-flex align-items-center gap-5' on:click={() => markCopied('pairUri', pairingUri, 'pairing link')}>
                {#if copiedKey === 'pairUri'}<Check size='1.4rem' />{:else}<Copy size='1.4rem' />{/if}
                <span>Copy pairing link</span>
              </button>
            </div>
          </div>
        {/if}
        <div class='remote-url-row'>
          <code class='remote-code text-truncate'>{showHostToken ? host.token : '••••••••••••••••••••••••'}</code>
          <button type='button' class='btn btn-square btn-secondary' aria-label={showHostToken ? 'Hide access token' : 'Show access token'} on:click={() => { showHostToken = !showHostToken }}>
            {#if showHostToken}<EyeOff size='1.5rem' />{:else}<Eye size='1.5rem' />{/if}
          </button>
          <button type='button' class='btn btn-square btn-secondary' aria-label='Copy access token' on:click={() => markCopied('token', host.token, 'access token')}>
            {#if copiedKey === 'token'}<Check size='1.5rem' />{:else}<Copy size='1.5rem' />{/if}
          </button>
          <button type='button' class='btn btn-square btn-secondary' title='Regenerate token' aria-label='Regenerate access token' disabled={hostBusy} on:click={rotateHostToken}>
            <RefreshCw size='1.5rem' />
          </button>
        </div>
      </div>
    </SettingCard>

    <SettingCard title='Allow TV to delete saved episodes' description='Lets paired TV and mobile devices permanently remove watched episodes from this PC library.'>
      <div class='custom-switch fit-content'>
        <input type='checkbox' id='remote-host-allow-delete' checked={Boolean(host?.config?.allowRemoteDelete)} disabled={hostBusy} on:change={toggleAllowRemoteDelete} />
        <label for='remote-host-allow-delete'>{host?.config?.allowRemoteDelete ? 'On' : 'Off'}</label>
      </div>
    </SettingCard>

    <SettingCard title='Sync settings across paired devices' description='When enabled on this PC and paired devices, keeps viewing, player, and theme settings in sync. Folders, passwords, and server addresses always stay local.'>
      <div class='custom-switch fit-content'>
        <input
          type='checkbox'
          id='remote-host-sync-settings'
          checked={Boolean(settings.remoteServer.syncSettings)}
          on:change={(e) => { settings.remoteServer.syncSettings = Boolean(e.currentTarget.checked) }}
        />
        <label for='remote-host-sync-settings'>{settings.remoteServer.syncSettings ? 'On' : 'Off'}</label>
      </div>
    </SettingCard>

    <SettingCard title='Wake-on-LAN (wake this PC from TV/phone)' description={wolStatus?.summary || 'Checks if this PC is configured to wake up when your TV or phone sends a Wake-on-LAN packet.'}>
      <div class='d-flex flex-column gap-10 mw-full w-450'>
        <div class='d-flex flex-wrap align-items-center gap-10'>
          {#if wolStatus?.osReady}
            <span class='badge badge-success py-5 px-10'>OS Ready{wolStatus.mac ? ` · ${wolStatus.mac}` : ''}</span>
          {:else if wolStatus}
            <span class='badge badge-warning py-5 px-10'>Needs setup{wolStatus.mac ? ` · ${wolStatus.mac}` : ''}</span>
          {/if}
          {#if wolStatus?.canAutoConfigure && !wolStatus?.osReady}
            <button type='button' class='btn btn-primary btn-sm d-flex align-items-center gap-5' disabled={wolBusy} on:click={handleAutoConfigureWol}>
              <Wrench size='1.4rem' />
              <span>{wolBusy ? 'Configuring…' : 'Auto-configure Wake-on-LAN'}</span>
            </button>
          {/if}
          {#if wolStatus?.canAutoConfigure && !wolStatus?.osReady && wolStatus?.platform === 'win32'}
            <div class='w-full font-size-12 text-muted'>
              On Windows, auto-configure also turns off Windows Fast Startup so Wake-on-LAN works reliably after shutdown.
            </div>
          {/if}
          <button type='button' class='btn btn-secondary btn-sm d-flex align-items-center gap-5' on:click={() => { wolGuideOpen = !wolGuideOpen }}>
            {#if wolGuideOpen}<ChevronUp size='1.4rem' />{:else}<ChevronDown size='1.4rem' />{/if}
            <span>Setup guide</span>
          </button>
          <button type='button' class='btn btn-secondary btn-sm' on:click={() => openPcHelper('power-settings')}>
            Power & Sleep settings
          </button>
          {#if !host?.tailscaleIp}
            <button type='button' class='btn btn-secondary btn-sm' on:click={() => openPcHelper('tailscale')}>
              Install Tailscale
            </button>
          {/if}
          {#if wolStatus?.platform === 'win32' && !wolStatus?.osReady}
            <button type='button' class='btn btn-secondary btn-sm' on:click={() => openPcHelper('device-manager')}>
              Device Manager
            </button>
          {/if}
        </div>
        {#if wolGuideOpen && wolStatus?.steps?.length}
          <div class='rounded p-10 bg-dark-light font-size-12 d-flex flex-column gap-5' style='border: 1px solid rgba(255, 255, 255, 0.09);'>
            {#each wolStatus.steps as step, idx}
              <div><strong>{idx + 1}.</strong> <span class='text-muted'>{step}</span></div>
            {/each}
          </div>
        {/if}
        {#if wolStatus?.recommendation}
          <div class='rounded p-10 bg-dark-light font-size-12 d-flex flex-column gap-5' style='border: 1px solid rgba(255, 255, 255, 0.09);'>
            <div class='font-weight-semi-bold'>Recommended away-from-home wake setup</div>
            <div class='text-muted'>{wolStatus.recommendation.headline}</div>
            {#each wolStatus.recommendation.options || [] as opt (opt.id)}
              <div class='mt-5 pt-5' style='border-top: 1px solid rgba(255, 255, 255, 0.08);'>
                <div class='d-flex align-items-center gap-5 flex-wrap'>
                  <strong>{opt.title}</strong>
                  <span class='badge' style='background: rgba(255, 255, 255, 0.08); color: rgba(255, 255, 255, 0.8); border: 1px solid rgba(255, 255, 255, 0.12);'>{opt.badge}</span>
                </div>
                <div class='text-muted mt-2'>{opt.detail}</div>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </SettingCard>

    {#if onlineDevices.length}
      <SettingCard title='Connected devices' description={onlineDevices.map((d) => `${d.deviceName} (${d.deviceKind})`).join(' · ')}>
        <button type='button' class='btn btn-primary d-flex align-items-center gap-5' on:click={() => tvRemoteOpen.set(true)}>
          <Tv size='1.5rem' />
          <span>Open TV Remote</span>
        </button>
      </SettingCard>
    {/if}
  {/if}
{/if}

{#if $lanSyncStatus.supported}
  <h4 class='mb-10 font-weight-bold'>Local network library sync</h4>
  <SettingCard
    title='Broadcast library updates on local network'
    description={$lanSyncStatus.running
      ? ($lanSyncStatus.peers.length
          ? `Synced automatically with ${$lanSyncStatus.peers.map((p) => `${p.deviceName} (${p.deviceKind})`).join(' · ')}. Shares offline library, episode progress (episodes & minutes), and notes, never app settings.`
          : 'Listening on your Wi-Fi / LAN. Automatically syncs offline library, episode progress (episodes & minutes), and notes with other Shiru devices, never app settings.')
      : 'Automatically sync offline library, episode progress (episodes & minutes), and notes with other Shiru devices on the same network. App settings stay local to each device.'}
  >
    <div class='d-flex flex-wrap align-items-center gap-10'>
      <div class='custom-switch fit-content'>
        <input
          type='checkbox'
          id='lan-library-sync'
          checked={settings.lanLibrarySync !== false}
          on:change={(e) => { settings.lanLibrarySync = Boolean(e.currentTarget.checked) }}
        />
        <label for='lan-library-sync'>{settings.lanLibrarySync !== false ? 'On' : 'Off'}</label>
      </div>
      {#if settings.lanLibrarySync !== false}
        <button type='button' class='btn btn-secondary btn-sm d-flex align-items-center gap-5' disabled={lanSyncBusy} on:click={handleLanSyncNow}>
          <RefreshCw size='1.4rem' />
          <span>{lanSyncBusy ? 'Syncing…' : 'Sync now'}</span>
        </button>
      {/if}
    </div>
  </SettingCard>
{/if}

<h4 class='mb-10 font-weight-bold'>Remote download server</h4>
<SettingCard title='Send downloads to a remote server' description='Keep episodes on Shiru running on your PC or on a custom remote server, and stream them back from there.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='remote-server-enabled' bind:checked={settings.remoteServer.enabled} />
    <label for='remote-server-enabled'>{settings.remoteServer.enabled ? 'On' : 'Off'}</label>
  </div>
</SettingCard>

{#if settings.remoteServer.enabled}
  <SettingCard title='Server type' description='Choose Shiru on your PC (supports 6-digit pairing) or a custom remote server.'>
    <SelectMenu
      variant='control'
      class='bg-dark mw-260 w-260'
      label='Server type'
      options={MODE_OPTIONS}
      bind:value={settings.remoteServer.mode}
    />
  </SettingCard>

  <SettingCard title='Server address' description={settings.remoteServer.mode === 'custom' ? 'Base URL of your custom remote server (for example https://index.example.com).' : 'Find your PC automatically on Wi-Fi, or enter the address shown in Settings → Client on your PC.'}>
    <div class='d-flex flex-column gap-10 mw-full w-400'>
      <div class='d-flex flex-wrap align-items-center gap-10'>
        <input
          type='url'
          class='form-control bg-dark flex-1 mw-0 text-truncate'
          placeholder={settings.remoteServer.mode === 'custom' ? 'https://index.example.com' : 'http://192.168.1.50:8789'}
          bind:value={urlDraft}
          on:blur={commitServerUrls}
          on:keydown={(e) => { if (e.key === 'Enter') commitServerUrls() }}
        />
        {#if settings.remoteServer.mode === 'pc'}
          <button type='button' class='btn btn-secondary d-flex align-items-center gap-5 flex-shrink-0' disabled={discoveringBusy} on:click={handleDiscover}>
            <Wifi size='1.5rem' />
            <span>{discoveringBusy ? 'Searching…' : 'Find PC on Wi-Fi'}</span>
          </button>
        {/if}
      </div>
      {#if discoveredServers.length}
        <div class='d-flex flex-wrap gap-5'>
          {#each discoveredServers as srv (srv.url)}
            <button
              type='button'
              class='btn btn-sm btn-secondary discovered-chip'
              on:click={() => selectDiscoveredServer(srv)}
            >
              <span>{srv.serverName}</span>
              <span class='text-muted ml-5'>{srv.url.replace(/^https?:\/\//, '')}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  </SettingCard>

  <SettingCard title='Away / Tailscale backup URL (optional)' description='Automatic failover address for the same PC or NAS when you are away from home Wi-Fi (filled in automatically when pairing if Tailscale is active).'>
    <div class='d-flex flex-column gap-5 mw-full w-400'>
      <input
        type='url'
        class='form-control bg-dark mw-full text-truncate'
        placeholder='http://100.x.y.z:8789'
        bind:value={fallbackUrlDraft}
        on:blur={commitServerUrls}
        on:keydown={(e) => { if (e.key === 'Enter') commitServerUrls() }}
      />
      {#if clientState.status === 'connected' && $remoteServerActiveUrl?.url}
        <span class='font-size-12 text-muted'>
          Active route: <strong>{$remoteServerActiveUrl.usingFallback ? 'Backup / Tailscale' : 'Primary LAN'}</strong> ({$remoteServerActiveUrl.url.replace(/^https?:\/\//, '')})
        </span>
      {/if}
    </div>
  </SettingCard>

  {#if settings.remoteServer.mode === 'pc'}
    <SettingCard title='Wake-on-LAN MAC address' description='Filled in automatically when pairing with your PC so this device can wake your sleeping PC over home Wi-Fi.'>
      <div class='d-flex flex-wrap align-items-center gap-10 mw-full w-400'>
        <input
          type='text'
          class='form-control bg-dark flex-1 mw-0 text-truncate'
          placeholder='AA:BB:CC:DD:EE:FF'
          bind:value={settings.remoteServer.mac}
        />
        <button type='button' class='btn btn-secondary d-flex align-items-center gap-5 flex-shrink-0' disabled={wakingBusy || (!normalizeMacAddress(settings.remoteServer.mac) && !normalizeWakeUrl(settings.remoteServer.wakeUrl))} on:click={handleWakePc}>
          <Power size='1.5rem' />
          <span>{wakingBusy ? 'Waking…' : 'Wake PC'}</span>
        </button>
      </div>
    </SettingCard>

    <SettingCard title='Remote Wake URL (away from home, optional)' description='Optional Tailscale or HTTPS webhook (Shiru TV Relay, Home Assistant, UpSnap, or Shelly smart plug) called when waking your PC away from home Wi-Fi.'>
      <input
        type='url'
        class='form-control bg-dark mw-full w-400 text-truncate'
        placeholder='http://100.x.y.z:8790/wake'
        bind:value={settings.remoteServer.wakeUrl}
      />
    </SettingCard>

    {#if normalizeMacAddress(settings.remoteServer.mac) || normalizeWakeUrl(settings.remoteServer.wakeUrl)}
      <SettingCard title='Auto-wake PC when opening Shiru' description='Automatically sends a Wake-on-LAN or Remote Wake signal on startup if your PC appears asleep.'>
        <div class='custom-switch fit-content'>
          <input type='checkbox' id='remote-auto-wake' bind:checked={settings.remoteServer.autoWakeOnOpen} />
          <label for='remote-auto-wake'>{settings.remoteServer.autoWakeOnOpen ? 'On' : 'Off'}</label>
        </div>
      </SettingCard>
    {/if}

    {#if SUPPORTS.isAndroid}
      <SettingCard title={SUPPORTS.isTV ? 'Quick TV setup for away-from-home wake & Tailscale' : 'Quick phone setup for Tailscale & background sync'} description={deviceSetup.tailscaleConnected ? `Tailscale connected (${deviceSetup.tailscaleIp}).` : 'One-click shortcuts to install/open Tailscale and adjust Android power & battery settings.'}>
        <div class='d-flex flex-wrap align-items-center gap-10 mw-full w-450'>
          <button type='button' class='btn btn-sm {deviceSetup.tailscaleConnected ? "btn-secondary" : "btn-primary"}' on:click={openAndroidTailscale}>
            {deviceSetup.tailscaleConnected ? 'Open Tailscale' : (deviceSetup.tailscaleInstalled ? 'Connect Tailscale' : 'Install Tailscale')}
          </button>
          <button type='button' class='btn btn-secondary btn-sm' on:click={openAndroidBattery}>
            {deviceSetup.batteryUnrestricted ? 'Battery: Unrestricted ✓' : 'Allow background battery'}
          </button>
          {#if SUPPORTS.isTV}
            <button type='button' class='btn btn-secondary btn-sm' on:click={openAndroidPower}>
              TV Power & Standby settings
            </button>
          {/if}
          <button type='button' class='btn btn-secondary btn-sm' on:click={refreshTvRelay}>
            Re-check
          </button>
        </div>
      </SettingCard>
    {/if}

    {#if SUPPORTS.isTV}
      <SettingCard title='Act as Wake-on-LAN relay for PC' description='Lets your phone wake your PC over Tailscale through this TV while the TV is awake or in quick standby. Built-in smart TVs may pause apps during long deep standby.'>
        <div class='d-flex flex-column gap-10 mw-full w-400'>
          <div class='custom-switch fit-content'>
            <input type='checkbox' id='tv-wol-relay' checked={Boolean(tvRelayStatus.running)} disabled={tvRelayBusy || !settings.remoteServer.token} on:change={toggleTvWolRelay} />
            <label for='tv-wol-relay'>{tvRelayStatus.running ? 'On' : 'Off'}</label>
          </div>
          {#if tvRelayStatus.running}
            <div class='d-flex flex-wrap align-items-center gap-10 font-size-12 text-muted'>
              {#if tvRelayStatus.relayUrl}
                <span>Relay URL: <code>{tvRelayStatus.relayUrl}</code></span>
                <button type='button' class='btn btn-secondary btn-sm d-flex align-items-center gap-5' on:click={() => markCopied('tvRelay', tvRelayStatus.relayUrl, 'TV relay URL')}>
                  {#if copiedKey === 'tvRelay'}<Check size='1.3rem' />{:else}<Copy size='1.3rem' />{/if}
                  <span>Copy URL</span>
                </button>
              {:else}
                <span>Listening on port {tvRelayStatus.port}. Tap "Install Tailscale" above to get a remote Tailscale URL.</span>
              {/if}
            </div>
          {/if}
        </div>
      </SettingCard>
    {/if}
  {/if}

  {#if settings.remoteServer.mode === 'pc'}
    <SettingCard title='Pair with 6-digit code' description='Press "Show pairing code" on your PC, then enter the 6 digits here to connect automatically.'>
      <div class='d-flex flex-wrap align-items-center gap-10 mw-full'>
        <input
          type='text'
          inputmode='numeric'
          maxlength='7'
          class='form-control bg-dark w-150 mw-full pairing-input'
          placeholder='123456'
          bind:value={pairingCodeInput}
        />
        <button type='button' class='btn btn-primary d-flex align-items-center gap-5' disabled={pairingBusy || !settings.remoteServer.url} on:click={handlePair}>
          <Link2 size='1.6rem' />
          <span>{pairingBusy ? 'Pairing…' : 'Pair'}</span>
        </button>
        {#if SUPPORTS.isAndroid && !SUPPORTS.isTV}
          <button type='button' class='btn btn-secondary d-flex align-items-center gap-5' disabled={scanningQrBusy} on:click={handleScanQr}>
            <QrCode size='1.6rem' />
            <span>{scanningQrBusy ? 'Opening camera…' : 'Scan QR code'}</span>
          </button>
        {/if}
      </div>
    </SettingCard>
  {/if}

  <SettingCard title='Access token' description={settings.remoteServer.mode === 'custom' ? 'Bearer token configured on your custom remote server.' : 'Filled in automatically when you pair, or paste the access token from your PC.'}>
    <div class='d-flex align-items-center gap-10 mw-full w-350'>
      {#if showClientToken}
        <input
          type='text'
          class='form-control bg-dark mw-0 flex-1 text-truncate'
          placeholder='Access token'
          autocomplete='off'
          bind:value={settings.remoteServer.token}
        />
      {:else}
        <input
          type='password'
          class='form-control bg-dark mw-0 flex-1 text-truncate'
          placeholder='Access token'
          autocomplete='off'
          bind:value={settings.remoteServer.token}
        />
      {/if}
      <button type='button' class='btn btn-square btn-secondary flex-shrink-0' aria-label={showClientToken ? 'Hide token' : 'Show token'} on:click={() => { showClientToken = !showClientToken }}>
        {#if showClientToken}<EyeOff size='1.5rem' />{:else}<Eye size='1.5rem' />{/if}
      </button>
    </div>
  </SettingCard>

  <SettingCard title='Connection' description={clientState.status === 'connected' ? `Connected to ${clientState.serverName || 'remote server'} · ${clientState.counts.episodes} saved episode${clientState.counts.episodes === 1 ? '' : 's'}${clientState.counts.activeDownloads ? ` · ${clientState.counts.activeDownloads} downloading` : ''}.` : (clientState.error || 'Test the connection or refresh the saved episode list.')}>
    <div class='d-flex flex-wrap align-items-center gap-10'>
      <button type='button' class='btn btn-primary d-flex align-items-center gap-5' disabled={testingBusy} on:click={handleTest}>
        <KeyRound size='1.6rem' />
        <span>{testingBusy ? 'Testing…' : 'Test connection'}</span>
      </button>
      <button type='button' class='btn btn-secondary d-flex align-items-center gap-5' disabled={refreshingBusy || !settings.remoteServer.token} on:click={handleRefresh}>
        <RefreshCw size='1.6rem' />
        <span>{refreshingBusy ? 'Refreshing…' : 'Refresh library'}</span>
      </button>
      {#if clientState.status === 'error' && (normalizeMacAddress(settings.remoteServer.mac) || normalizeWakeUrl(settings.remoteServer.wakeUrl))}
        <button type='button' class='btn btn-primary d-flex align-items-center gap-5' disabled={wakingBusy} on:click={handleWakePc}>
          <Power size='1.6rem' />
          <span>{wakingBusy ? 'Waking…' : 'Wake PC'}</span>
        </button>
      {/if}
    </div>
  </SettingCard>

  <SettingCard title='Stream saved episodes from server' description='When an episode is already saved on your PC or server, play it straight from there instead of streaming a new torrent.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='remote-prefer-stream' bind:checked={settings.remoteServer.preferRemoteStream} />
      <label for='remote-prefer-stream'>{settings.remoteServer.preferRemoteStream ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>

  <SettingCard title='Remote stream quality' description={clientState.capabilities?.transcode ? 'Direct-play original videos on home Wi-Fi, or convert on the fly when on cellular / away via Tailscale.' : 'Uses direct play unless the Clip Maker add-on or a media encoder is installed on your Shiru PC or server for on-the-fly 720p/480p streaming.'}>
    <SelectMenu
      variant='control'
      class='bg-dark mw-260 w-260'
      label='Remote stream quality'
      options={STREAM_QUALITY_OPTIONS}
      bind:value={settings.remoteStreamQuality}
    />
  </SettingCard>

  <SettingCard title='Sync library & watch progress' description={$remoteEventsConnected ? 'Live updates active. Syncs your offline library, episode progress (episodes & timestamps), and notes with this server.' : 'Syncs your offline library, episode progress (episodes & timestamps), and notes with this server.'}>
    <div class='d-flex flex-wrap align-items-center gap-10'>
      <div class='custom-switch fit-content'>
        <input
          type='checkbox'
          id='remote-sync-profile'
          checked={settings.remoteServer.syncProfile !== false}
          on:change={(e) => { settings.remoteServer.syncProfile = Boolean(e.currentTarget.checked) }}
        />
        <label for='remote-sync-profile'>{settings.remoteServer.syncProfile !== false ? 'On' : 'Off'}</label>
      </div>
      <button type='button' class='btn btn-secondary d-flex align-items-center gap-5' disabled={syncingProfileBusy || !settings.remoteServer.token} on:click={handleSyncProfileNow}>
        <CloudUpload size='1.5rem' />
        <span>{syncingProfileBusy ? 'Syncing…' : 'Sync library now'}</span>
      </button>
      {#if !SUPPORTS.isTV && onlineDevices.some((d) => d.deviceKind === 'tv')}
        <button type='button' class='btn btn-primary d-flex align-items-center gap-5' on:click={() => tvRemoteOpen.set(true)}>
          <Tv size='1.5rem' />
          <span>TV Remote</span>
        </button>
      {/if}
    </div>
  </SettingCard>

  <SettingCard title='Sync settings across paired devices' description='Keeps viewing languages, quality, player preferences, and theme synced with your paired devices (off by default). Machine folders and passwords stay local.'>
    <div class='custom-switch fit-content'>
      <input
        type='checkbox'
        id='remote-sync-settings'
        checked={Boolean(settings.remoteServer.syncSettings)}
        on:change={(e) => { settings.remoteServer.syncSettings = Boolean(e.currentTarget.checked) }}
      />
      <label for='remote-sync-settings'>{settings.remoteServer.syncSettings ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>

  <SettingCard title='Notify when new episodes finish on PC' description='Shows a notification on this device when your PC finishes downloading a new episode (off by default).'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='remote-notify-new' bind:checked={settings.remoteNotifyNewEpisodes} />
      <label for='remote-notify-new'>{settings.remoteNotifyNewEpisodes ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>

  {#if SUPPORTS.isAndroid && !SUPPORTS.isTV}
    <SettingCard title='Phone offline storage cap' description='Maximum space Shiru can use for saved offline episodes on this phone. Oldest saved episodes are pruned automatically when full.'>
      <div class='input-group w-140 mw-full'>
        <ClampedNumber bind:bindTo={settings.offlineMaxGb} min={1} max={100} class='form-control text-right bg-dark' />
        <div class='input-group-append'>
          <span class='input-group-text bg-dark'>GB</span>
        </div>
      </div>
    </SettingCard>
    <SettingCard title='Smart download next episodes on Wi-Fi' description='Automatically caches the next unwatched episodes from your PC/server while on home Wi-Fi for offline commutes.'>
      <div class='d-flex flex-wrap align-items-center gap-10'>
        <div class='custom-switch fit-content'>
          <input type='checkbox' id='offline-smart-prefetch' bind:checked={settings.smartPrefetchOffline} />
          <label for='offline-smart-prefetch'>{settings.smartPrefetchOffline ? 'On' : 'Off'}</label>
        </div>
        {#if settings.smartPrefetchOffline}
          <SelectMenu
            variant='control'
            class='bg-dark mw-180 w-180'
            label='Episodes to pre-fetch'
            options={PREFETCH_COUNT_OPTIONS}
            bind:value={settings.smartPrefetchCount}
          />
        {/if}
      </div>
    </SettingCard>
    <SettingCard title='Auto-delete watched offline episodes' description='Removes episodes saved to this phone once you finish watching them.'>
      <div class='custom-switch fit-content'>
        <input type='checkbox' id='offline-auto-delete' bind:checked={settings.autoDeleteOfflineWatched} />
        <label for='offline-auto-delete'>{settings.autoDeleteOfflineWatched ? 'On' : 'Off'}</label>
      </div>
    </SettingCard>
  {/if}
{/if}

<style>
  .remote-url-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
  }
  .remote-badge {
    font-size: 1.1rem;
    font-weight: 600;
    padding: 0.25rem 0.6rem;
    border-radius: 0.4rem;
    background: rgba(255, 255, 255, 0.08);
    color: rgba(255, 255, 255, 0.85);
    flex-shrink: 0;
  }
  .remote-code {
    flex: 1 1 auto;
    min-width: 0;
    padding: 0.5rem 0.8rem;
    border-radius: 0.4rem;
    background: rgba(0, 0, 0, 0.35);
    color: rgba(255, 255, 255, 0.92);
    font-size: 1.25rem;
  }
  .pairing-code-pill {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 1.9rem;
    font-weight: 700;
    letter-spacing: 0.14em;
    padding: 0.35rem 1rem;
    border-radius: 0.5rem;
    background: rgba(var(--accent-color-rgb, 88, 101, 242), 0.22);
    border: 1px solid rgba(255, 255, 255, 0.18);
    color: #fff;
  }
  .pairing-input {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    letter-spacing: 0.18em;
    text-align: center;
  }
  .pairing-qr-box {
    display: flex;
    align-items: center;
    gap: 1.2rem;
    padding: 1rem;
    border-radius: 0.6rem;
    background: rgba(0, 0, 0, 0.28);
    border: 1px solid rgba(255, 255, 255, 0.1);
  }
  .pairing-qr-img {
    width: 11.2rem;
    height: 11.2rem;
    border-radius: 0.4rem;
    flex-shrink: 0;
    image-rendering: pixelated;
  }
  .discovered-chip {
    display: inline-flex;
    align-items: center;
  }
</style>
