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
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import {
    remoteHostStatus,
    refreshRemoteHostStatus,
    configureRemoteHost,
    createRemotePairingCode,
    regenerateRemoteToken,
    getWolStatus
  } from '@/modules/remoteServer/hostBridge.js'
  import { scanShiroPairingQr, runAutoConfigureWol } from '@/modules/remoteServer/setupActions.js'
  import {
    remoteServerState,
    remoteServerNetworkAccess,
    remoteServerActiveUrl,
    remoteConnectedDevices,
    remoteEventsConnected,
    pairWithRemoteServer,
    testRemoteServerConnection,
    refreshRemoteLibrary,
    discoverRemoteServers,
    syncRemoteProfile,
    wakeRemotePc,
    wakeRemoteApp,
    deriveWolRelayToken,
    autoDetectRemoteServer,
    signInJellyfinServer
  } from '@/modules/remoteServer/client.js'
  import { tvRemoteOpen } from '@/modules/remoteServer/tvCast.js'
  import { tvBenchmarkState, runTvBenchmark, formatTvBenchmarkSummary } from '@/modules/player/tvBenchmark.js'
  import { lanSyncStatus, triggerLanLibrarySync } from '@/modules/lanSync/client.js'
  import {
    DEFAULT_REMOTE_SERVER_SETTINGS,
    normalizeServerUrl,
    normalizeMacAddress,
    normalizeWakeUrl,
    buildPairingUri,
    isShiroCompanionMode,
    modeSupportsBasicAuth,
    takesDetectedMode
  } from '@/modules/remoteServer/protocol.js'
  import { qrSvgDataUri } from '@/modules/remoteServer/qr.js'
  import {
    EXPOSE_OPTIONS,
    SERVER_MODE_OPTIONS as MODE_OPTIONS,
    STREAM_QUALITY_OPTIONS,
    PREFETCH_COUNT_OPTIONS
  } from '@/modules/settingsOptions.js'

  export let settings
  export let simple = false

  function serverAddressPlaceholder (mode) {
    switch (mode) {
      case 'jellyfin': return 'http://192.168.1.50:8096'
      case 'emby': return 'http://192.168.1.50:8096'
      case 'plex': return 'http://192.168.1.50:32400'
      case 'webdav': return 'http://192.168.1.50:5005/anime'
      case 'http-index': return 'http://192.168.1.50:8080/anime'
      case 'custom': return 'https://index.example.com'
      default: return 'http://192.168.1.50:8789'
    }
  }

  function serverModeLabel (mode) {
    const found = MODE_OPTIONS.find((opt) => opt.value === mode)
    if (!found) return 'Shiro on PC'
    return found.label.replace(/\s*\([^)]*\)\s*$/, '')
  }

  function serverAddressDescription (mode) {
    switch (mode) {
      case 'jellyfin':
      case 'emby': return 'Address of your Jellyfin or Emby server (usually port 8096).'
      case 'plex': return 'Address of your Plex Media Server (usually port 32400).'
      case 'webdav': return 'Address of your NAS WebDAV anime folder (works with Synology, QNAP, TrueNAS, Nextcloud, and similar NAS apps).'
      case 'http-index': return 'Address of a web file directory containing your anime files.'
      case 'custom':
      default: return ''
    }
  }

  // Ensure settings.remoteServer always exists before binding.
  $: if (!settings.remoteServer || typeof settings.remoteServer !== 'object') {
    settings.remoteServer = { ...DEFAULT_REMOTE_SERVER_SETTINGS }
  }

  let hostBusy = false
  let hostPort = 8789
  let hostExpose = 'lan'
  $: exposeOptions = hostExpose === 'local'
    ? [{ value: 'local', label: 'This PC only' }, ...EXPOSE_OPTIONS]
    : EXPOSE_OPTIONS
  let hostName = ''
  let showHostToken = false
  let showPhoneQr = false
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

  let credentialOrigins = new Set()
  let lastCredSig = ''

  function originOf (raw) {
    try { return raw ? new URL(raw).origin : '' } catch { return '' }
  }

  $: {
    const sig = `${settings.remoteServer?.token || ''}\0${settings.remoteServer?.password || ''}`
    if (sig !== lastCredSig) {
      lastCredSig = sig
      if (settings.remoteServer?.token || settings.remoteServer?.password) {
        const origins = [originOf(settings.remoteServer?.url), originOf(settings.remoteServer?.fallbackUrl)].filter(Boolean)
        if (origins.length) credentialOrigins = new Set(origins)
      } else {
        credentialOrigins = new Set()
      }
    }
  }

  function commitServerUrls ({ autoDetect = false } = {}) {
    const nextUrl = String(urlDraft || '').trim()
    const nextFallback = String(fallbackUrlDraft || '').trim()
    const prevUrl = String(settings.remoteServer?.url || '').trim()
    const prevFallback = String(settings.remoteServer?.fallbackUrl || '').trim()
    const knownOrigins = new Set([...credentialOrigins, originOf(prevUrl), originOf(prevFallback)].filter(Boolean))
    const nextOrigin = originOf(nextUrl)
    if ((settings.remoteServer.token || settings.remoteServer.password) && nextOrigin && knownOrigins.size > 0 && !knownOrigins.has(nextOrigin)) {
      // Never send an existing paired access key or password to a different origin edited by hand,
      // and clear old server-specific backup/wake details when switching to a brand-new server.
      settings.remoteServer.token = ''
      settings.remoteServer.password = ''
      settings.remoteServer.userId = ''
      if (nextFallback === prevFallback) {
        settings.remoteServer.fallbackUrl = ''
        lastSyncedFallback = ''
        fallbackUrlDraft = ''
      }
      settings.remoteServer.mac = ''
      settings.remoteServer.wakeUrl = ''
      credentialOrigins = new Set()
      lastCredSig = '\0'
    }
    if (nextUrl !== prevUrl) {
      lastSyncedUrl = nextUrl
      settings.remoteServer.url = nextUrl
    }
    if (nextFallback !== prevFallback) {
      lastSyncedFallback = nextFallback
      settings.remoteServer.fallbackUrl = nextFallback
    }
    const isNewAddress = normalizeServerUrl(nextUrl) && normalizeServerUrl(nextUrl) !== normalizeServerUrl(prevUrl)
    if (autoDetect && isNewAddress && !settings.remoteServer.modeChosen && nextUrl !== lastAutoDetectedUrl) {
      handleAutoDetect({ quiet: true })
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
  let showClientPassword = false
  let detectingBusy = false
  let detectSeq = 0
  let showServerTypePicker = false
  let autoDetectedDetail = ''
  let lastAutoDetectedUrl = ''
  let signingInBusy = false
  let jfUserDraft = ''
  let jfPassDraft = ''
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
    if (scanningQrBusy) return
    scanningQrBusy = true
    try {
      await scanShiroPairingQr()
    } finally {
      scanningQrBusy = false
    }
  }

  async function handleSyncProfileNow () {
    if (syncingProfileBusy) return
    syncingProfileBusy = true
    try {
      const res = await syncRemoteProfile({ push: true })
      const isLibrarySynced = settings.remoteServer?.syncProfile !== false
      if (res.ok) toast.success(!isLibrarySynced ? 'App preferences synced' : settings.remoteServer?.syncSettings === true ? 'Library, watch progress and app preferences synced' : 'Library & watch progress synced')
      else if (res.isOff) toast.info('Nothing to sync', { description: 'Turn on syncing of your library or your app preferences first.' })
      else toast.error('Sync failed', { description: res.error || 'Could not reach server' })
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

  async function toggleStandbyHelper (e) {
    if (hostBusy) return
    const next = Boolean(e?.currentTarget?.checked)
    hostBusy = true
    try {
      const res = await configureRemoteHost({
        enabled: true,
        port: hostPort,
        exposeMode: hostExpose,
        serverName: hostName,
        standbyEnabled: next
      })
      if (res?.error) toast.error('Could not update standby helper', { description: res.error })
    } finally {
      hostBusy = false
    }
  }

  let startingRemoteApp = false
  async function handleStartRemoteApp () {
    if (startingRemoteApp) return
    startingRemoteApp = true
    try {
      await wakeRemoteApp({ quiet: false, waitForReady: true })
    } finally {
      startingRemoteApp = false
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
  $: if (!formattedPairingCode) showPhoneQr = false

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
      await runAutoConfigureWol({
        onStatus: (s) => { wolStatus = s },
        refreshWol,
        onGuideNeeded: () => { wolGuideOpen = true }
      })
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
            description: res.relayUrl ? `Paste ${res.relayUrl} into Remote Wake address on your phone.` : 'Install Tailscale on this TV to get a remote Tailscale address.'
          })
        } else {
          settings.remoteServer.tvWolRelay = false
          toast.error('Could not start TV Wake-on-LAN relay', { description: res?.error || 'Pair with your PC first.' })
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
        toast.error('Could not send Wake-on-LAN signal', { description: res?.error || 'Check the Wake-on-LAN device address or Remote Wake address.' })
        return
      }
      const via = [res.localSent && 'local Wi-Fi', res.remoteSent && 'Remote Wake address'].filter(Boolean).join(' + ')
      toast.success('Wake signal sent', { description: `Sent via ${via}. Checking connection in 8 seconds…` })
      setTimeout(async () => {
        const check = await testRemoteServerConnection(settings.remoteServer.url, settings.remoteServer.token)
        if (check.ok) {
          await refreshRemoteLibrary({ quiet: true })
          toast.success(`${check.data?.serverName || 'PC'} is awake and connected`)
        } else if (check.standby) {
          await wakeRemoteApp({ quiet: false, waitForReady: true }).catch(() => {})
        } else if (check.starting) {
          toast.info(check.error)
        } else {
          toast.info(`${settings.remoteServer.serverName || 'PC'} did not wake up`, {
            description: 'If it stayed asleep, enable "Wake on LAN" / "Wake on PCI-E" in your PC BIOS (often off by default on laptops) and check that Ethernet stays lit in Sleep on AC power.'
          })
        }
      }, 8_000)
    } finally {
      wakingBusy = false
    }
  }

  function selectDiscoveredServer (srv) {
    if (!srv?.url) return
    const curOrigin = (() => { try { return settings.remoteServer.url ? new URL(settings.remoteServer.url).origin : '' } catch { return '' } })()
    const fbOrigin = (() => { try { return settings.remoteServer.fallbackUrl ? new URL(settings.remoteServer.fallbackUrl).origin : '' } catch { return '' } })()
    const nextOrigin = (() => { try { return new URL(srv.url).origin } catch { return '' } })()
    const samePairedServer = Boolean(
      settings.remoteServer.token &&
      isShiroCompanionMode(settings.remoteServer.mode) &&
      nextOrigin &&
      (nextOrigin === curOrigin || nextOrigin === fbOrigin)
    )
    if (!samePairedServer) {
      // Never leak prior credentials, backup/wake addresses, or Basic Auth fields to a different server; force fresh pairing.
      settings.remoteServer.token = ''
      settings.remoteServer.streamToken = ''
      settings.remoteServer.fallbackUrl = ''
      settings.remoteServer.mac = ''
      settings.remoteServer.wakeUrl = ''
      settings.remoteServer.username = ''
      settings.remoteServer.password = ''
      settings.remoteServer.userId = ''
      settings.remoteServer.serverName = ''
      lastSyncedFallback = ''
      fallbackUrlDraft = ''
    }
    settings.remoteServer.url = srv.url
    lastSyncedUrl = srv.url
    urlDraft = srv.url
    if (srv.tailscaleUrl && srv.tailscaleUrl !== srv.url) {
      settings.remoteServer.fallbackUrl = srv.tailscaleUrl
      lastSyncedFallback = srv.tailscaleUrl
      fallbackUrlDraft = srv.tailscaleUrl
    }
    if (srv.mac) settings.remoteServer.mac = srv.mac
    settings.remoteServer.mode = srv.serverKind === 'anime-release-index' ? 'custom' : 'pc'
    settings.remoteServer.modeChosen = false
    lastAutoDetectedUrl = srv.url
    autoDetectedDetail = srv.serverName || ''
    showServerTypePicker = false
  }

  async function handleDiscover () {
    if (discoveringBusy) return
    discoveringBusy = true
    try {
      const list = await discoverRemoteServers()
      discoveredServers = list
      if (list.length === 1) {
        if (!settings.remoteServer.token && !String(settings.remoteServer.url || '').trim()) {
          selectDiscoveredServer(list[0])
          toast.success(`Found ${list[0].serverName}`, { description: list[0].url })
        } else {
          toast.success(`Found ${list[0].serverName}`, { description: `Tap the chip below to switch to ${list[0].url} and pair.` })
        }
      } else if (list.length > 1) {
        toast.success(`Found ${list.length} Shiro servers on your network`)
      } else {
        toast.message('No Shiro PC found on Wi-Fi', {
          description: 'Make sure "Share with TV & devices" is enabled in Home network (LAN) mode on your PC.'
        })
      }
    } finally {
      discoveringBusy = false
    }
  }

  async function markCopied (key, value, label) {
    if (!value) return
    if (!await copyToClipboard(value, label)) return
    copiedKey = key
    clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => { copiedKey = '' }, 2000)
  }

  async function syncHostFromStatus () {
    const st = await refreshRemoteHostStatus()
    if (st) {
      hostPort = Number(st.config?.port ?? st.port) || 8789
      const rawExpose = st.config?.exposeMode || st.exposeMode || 'lan'
      hostExpose = rawExpose === 'tailscale' ? 'tailscale' : (rawExpose === 'local' ? 'local' : 'lan')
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
      toast.success('Access key regenerated', { description: 'Paired TVs will need the new access key or a fresh pairing code.' })
    } finally {
      hostBusy = false
    }
  }

  async function handlePair () {
    if (pairingBusy) return
    const targetUrl = String(urlDraft || settings.remoteServer.url || '').trim()
    pairingBusy = true
    try {
      // Pair against the drafted address BEFORE committing `settings.remoteServer.url` so
      // `pairWithRemoteServer` compares against the previously paired PC and clears stale
      // backup/wake/sync details when switching to a different PC.
      const res = await pairWithRemoteServer(targetUrl, pairingCodeInput)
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

  async function handleAutoDetect ({ quiet = false } = {}) {
    commitServerUrls()
    const targetUrl = String(settings.remoteServer?.url || '').trim()
    if (!targetUrl) {
      if (!quiet) toast.message('Enter a server address first')
      return
    }
    if (detectingBusy && targetUrl === lastAutoDetectedUrl) return
    const seq = ++detectSeq
    detectingBusy = true
    lastAutoDetectedUrl = targetUrl
    try {
      const prevMode = settings.remoteServer.mode
      const res = await autoDetectRemoteServer(targetUrl)
      if (seq !== detectSeq) return
      const currentUrl = normalizeServerUrl(urlDraft) || normalizeServerUrl(settings.remoteServer?.url)
      if (currentUrl && currentUrl !== normalizeServerUrl(targetUrl)) return
      if (res.ok && res.mode) {
        if (!takesDetectedMode(settings.remoteServer, res, { isAsked: !quiet })) {
          if (!quiet) toast.message(`Type stays ${serverModeLabel(settings.remoteServer.mode)}`, { description: 'This server asks for a password, so its type could not be told for certain.' })
          return
        }
        settings.remoteServer.mode = res.mode
        settings.remoteServer.modeChosen = false
        if (res.serverName) settings.remoteServer.serverName = res.serverName
        if (res.serverKind) settings.remoteServer.serverKind = res.serverKind
        autoDetectedDetail = res.detail || res.serverName || ''
        showServerTypePicker = Boolean(res.isGuess)
        if (!quiet || res.mode !== prevMode) {
          toast.success(`Detected ${res.serverName || serverModeLabel(res.mode)}`, { description: res.detail || undefined })
        }
      } else {
        autoDetectedDetail = ''
        showServerTypePicker = true
        if (!quiet) {
          toast.warning('Could not detect server type', { description: res.error || 'Select a server type manually.' })
        }
      }
    } finally {
      if (seq === detectSeq) detectingBusy = false
    }
  }

  async function handleJellyfinSignIn () {
    if (signingInBusy) return
    commitServerUrls()
    signingInBusy = true
    try {
      const res = await signInJellyfinServer({
        url: settings.remoteServer.url,
        mode: settings.remoteServer.mode === 'emby' ? 'emby' : 'jellyfin',
        username: jfUserDraft,
        password: jfPassDraft
      })
      if (res.ok) {
        jfPassDraft = ''
        toast.success(`Signed in to ${res.serverName || 'server'}`)
      } else {
        toast.error('Sign-in failed', { description: res.error })
      }
    } finally {
      signingInBusy = false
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
        const lib = await refreshRemoteLibrary({ quiet: true })
        const count = Array.isArray(lib?.episodes) ? lib.episodes.length : (res.data?.counts?.episodes ?? 0)
        toast.success('Connected', {
          description: `${res.data?.serverName || 'Remote server'} · ${count} saved episode${count === 1 ? '' : 's'}`
        })
      } else if (res.standby) {
        toast.info(`${res.data?.serverName || 'PC'} is online`, {
          description: 'Shiro is closed on PC. Tap Start Shiro on PC to open it.'
        })
      } else if (res.starting) {
        toast.info(res.error)
      } else if (res.away) {
        toast.info('Not on home Wi-Fi', { description: res.error })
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

{#if REMOTE_HOST.supported && !SUPPORTS.isAndroid}
  <h4 class='mb-10 font-weight-bold' style='margin-top: 3rem;'>Share with TV & devices</h4>
  <SettingCard title='Accept TV downloads & stream library' description='Let a TV or phone running Shiro send downloads to this PC and stream your saved episodes back over your home network or Tailscale.'>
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
    {#if !simple}
    <SettingCard
      title='Standby wake helper'
      description={`Keeps a lightweight background helper running when Shiro is closed so phones and TVs see this PC is online and can start Shiro remotely.${host?.standbyAlive ? ' Active.' : ''}`}
    >
      <div class='custom-switch fit-content'>
        <input
          type='checkbox'
          id='remote-host-standby-enabled'
          checked={host?.config?.standbyEnabled !== false}
          disabled={hostBusy}
          on:change={toggleStandbyHelper}
        />
        <label for='remote-host-standby-enabled'>{host?.config?.standbyEnabled !== false ? 'On' : 'Off'}</label>
      </div>
    </SettingCard>

    <SettingCard title='Network access' description='Home network lets devices on your Wi-Fi or wired network connect (and Tailscale when installed). Tailscale limits access to your Tailscale devices only.'>
      <SelectMenu
        variant='control'
        class='bg-dark w-200 mw-full'
        label='Network access'
        options={exposeOptions}
        bind:value={hostExpose}
        on:change={applyHostConfig}
      />
    </SettingCard>

    <SettingCard title='Server name and port' description='Name shown on your TV and the port this PC listens on (default 8789).'>
      <div class='control-stack'>
        <div class='name-port-row'>
          <input
            type='text'
            class='form-control bg-dark mw-0'
            placeholder='Shiro PC'
            bind:value={hostName}
            on:blur={applyHostConfig}
          />
          <ClampedNumber
            bind:bindTo={hostPort}
            min={1024}
            max={65535}
            class='form-control text-right bg-dark'
          />
        </div>
        <button type='button' class='ui-btn ui-btn-primary' disabled={hostBusy} on:click={applyHostConfig}>Apply</button>
      </div>
    </SettingCard>
    {/if}

    <SettingCard title='Address for your TV' description={host.running ? `Running · ${host.episodesCount} saved episode${host.episodesCount === 1 ? '' : 's'} ready to stream.` : (host.lastError || 'Not running.')}>
      <div class='d-flex flex-column gap-10 mw-full w-400'>
        {#if host.lanUrl}
          <div class='remote-url-row'>
            <span class='remote-badge'>Home</span>
            <code class='remote-code text-truncate'>{host.lanUrl}</code>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-icon flex-shrink-0' aria-label='Copy home network address' on:click={() => markCopied('lan', host.lanUrl, 'home network address')}>
              {#if copiedKey === 'lan'}<Check size='1.5rem' />{:else}<Copy size='1.5rem' />{/if}
            </button>
          </div>
        {/if}
        {#if host.tailscaleUrl && (host.tailscaleAttached || host.exposeMode === 'lan')}
          <div class='remote-url-row'>
            <span class='remote-badge'>Tailscale</span>
            <code class='remote-code text-truncate'>{host.tailscaleUrl}</code>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-icon flex-shrink-0' aria-label='Copy Tailscale address' on:click={() => markCopied('ts', host.tailscaleUrl, 'Tailscale address')}>
              {#if copiedKey === 'ts'}<Check size='1.5rem' />{:else}<Copy size='1.5rem' />{/if}
            </button>
          </div>
        {/if}
        {#if !host.lanUrl && !(host.tailscaleUrl && host.tailscaleAttached)}
          <div class='remote-url-row'>
            <span class='remote-badge'>Local</span>
            <code class='remote-code text-truncate'>{host.localUrl || `http://127.0.0.1:${hostPort}`}</code>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-icon flex-shrink-0' aria-label='Copy local address' on:click={() => markCopied('local', host.localUrl, 'local address')}>
              {#if copiedKey === 'local'}<Check size='1.5rem' />{:else}<Copy size='1.5rem' />{/if}
            </button>
          </div>
        {/if}
      </div>
    </SettingCard>

    <SettingCard
      title='Pair a TV or phone'
      description='Create a one-time 6-digit code (valid 5 minutes) to connect a TV or phone without typing the access key.'
      showBelow={Boolean(formattedPairingCode)}
    >
      <button type='button' class='ui-btn ui-btn-primary' disabled={hostBusy || !host.running} on:click={showNewPairingCode}>
        <Tv size='1.6rem' />
        <span>{formattedPairingCode ? 'New pairing code' : 'Show pairing code'}</span>
      </button>
      <div slot='below' class='pairing-strip'>
        <div class='pairing-strip-top'>
          <div class='pairing-code-group'>
            <span class='pairing-code-pill' aria-live='polite'>{formattedPairingCode}</span>
            <span class='text-muted font-size-12 pairing-expiry'>Expires in {Math.floor(pairRemainingSec / 60)}:{String(pairRemainingSec % 60).padStart(2, '0')}</span>
          </div>
          {#if pairingQrSrc}
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click={() => { showPhoneQr = !showPhoneQr }}>
              <QrCode size='1.4rem' />
              <span>{showPhoneQr ? 'Hide phone QR' : 'Phone QR code'}</span>
            </button>
          {/if}
        </div>
        {#if showPhoneQr && pairingQrSrc}
          <div class='pairing-qr-row'>
            <img src={pairingQrSrc} alt='QR code to pair Shiro on your phone' class='pairing-qr-img' />
            <div class='font-size-13 text-muted'>
              <div class='font-weight-semi-bold text-white mb-5'>Scan with Shiro on your phone</div>
              <div>Open Settings → Client → Remote media server on your phone and tap Scan QR code.</div>
            </div>
          </div>
        {/if}
      </div>
    </SettingCard>

    {#if !simple}
    <SettingCard title='Access key' description='Used internally by paired devices. Only needed if you set up a connection manually.'>
      <div class='remote-url-row'>
        <code class='remote-code text-truncate'>{showHostToken ? host.token : '••••••••••••••••••••••••'}</code>
        <button type='button' class='ui-btn ui-btn-quiet ui-btn-icon flex-shrink-0' aria-label={showHostToken ? 'Hide access key' : 'Show access key'} on:click={() => { showHostToken = !showHostToken }}>
          {#if showHostToken}<EyeOff size='1.5rem' />{:else}<Eye size='1.5rem' />{/if}
        </button>
        <button type='button' class='ui-btn ui-btn-quiet ui-btn-icon flex-shrink-0' aria-label='Copy access key' on:click={() => markCopied('token', host.token, 'access key')}>
          {#if copiedKey === 'token'}<Check size='1.5rem' />{:else}<Copy size='1.5rem' />{/if}
        </button>
        <button type='button' class='ui-btn ui-btn-quiet ui-btn-icon flex-shrink-0' use:hoverTip={'Regenerate access key'} aria-label='Regenerate access key' disabled={hostBusy} on:click={rotateHostToken}>
          <RefreshCw size='1.5rem' />
        </button>
      </div>
    </SettingCard>

    <SettingCard title='Allow TV to delete saved episodes' description='Lets paired TV and mobile devices permanently remove watched episodes from this PC library.'>
      <div class='custom-switch fit-content'>
        <input type='checkbox' id='remote-host-allow-delete' checked={host?.config?.allowRemoteDelete !== false} disabled={hostBusy} on:change={toggleAllowRemoteDelete} />
        <label for='remote-host-allow-delete'>{host?.config?.allowRemoteDelete !== false ? 'On' : 'Off'}</label>
      </div>
    </SettingCard>
    {/if}

    <SettingCard title='Sync watch progress & library' description='Syncs your offline library, episode progress, and notes with paired devices.'>
      <div class='custom-switch fit-content'>
        <input
          type='checkbox'
          id='remote-host-sync-profile'
          checked={settings.remoteServer.syncProfile !== false}
          on:change={(e) => { settings.remoteServer.syncProfile = Boolean(e.currentTarget.checked) }}
        />
        <label for='remote-host-sync-profile'>{settings.remoteServer.syncProfile !== false ? 'On' : 'Off'}</label>
      </div>
    </SettingCard>

    <SettingCard title='Sync app preferences' description='When enabled on this PC and paired devices, keeps viewing, player, content, home layout, notification, and theme preferences in sync. Folders, passwords, and server addresses always stay local.'>
      <div class='custom-switch fit-content'>
        <input
          type='checkbox'
          id='remote-host-sync-settings'
          checked={settings.remoteServer.syncSettings === true}
          on:change={(e) => { settings.remoteServer.syncSettings = Boolean(e.currentTarget.checked) }}
        />
        <label for='remote-host-sync-settings'>{settings.remoteServer.syncSettings === true ? 'On' : 'Off'}</label>
      </div>
    </SettingCard>

    {#if !simple}
    <SettingCard stacked={true} title='Wake-on-LAN' description={wolStatus?.summary || 'Checks if this PC is configured to wake up when your TV or phone sends a Wake-on-LAN signal.'}>
      <div class='d-flex flex-column gap-10 mw-full w-full'>
        <div class='d-flex flex-wrap align-items-center gap-10'>
          {#if wolStatus?.osReady}
            <span class='wol-status-chip is-ready'>OS Ready{wolStatus.mac ? ` · ${wolStatus.mac}` : ''}</span>
          {:else if wolStatus}
            <span class='wol-status-chip is-warn'>Needs setup{wolStatus.mac ? ` · ${wolStatus.mac}` : ''}</span>
          {/if}
          {#if wolStatus?.canAutoConfigure && !wolStatus?.osReady}
            <button type='button' class='ui-btn ui-btn-primary ui-btn-sm' disabled={wolBusy} on:click={handleAutoConfigureWol}>
              <Wrench size='1.4rem' />
              <span>{wolBusy ? 'Configuring…' : 'Auto-configure Wake-on-LAN'}</span>
            </button>
          {/if}
          {#if wolStatus?.canAutoConfigure && !wolStatus?.osReady && wolStatus?.platform === 'win32'}
            <div class='w-full font-size-12 text-muted'>
              On Windows, auto-configure also turns off Windows Fast Startup so Wake-on-LAN works reliably after shutdown.
            </div>
          {/if}
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click={() => { wolGuideOpen = !wolGuideOpen }}>
            {#if wolGuideOpen}<ChevronUp size='1.4rem' />{:else}<ChevronDown size='1.4rem' />{/if}
            <span>Setup guide</span>
          </button>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click={() => openPcHelper('power-settings')}>
            Power & Sleep settings
          </button>
          {#if !host?.tailscaleIp}
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click={() => openPcHelper('tailscale')}>
              Install Tailscale
            </button>
          {/if}
          {#if wolStatus?.platform === 'win32' && !wolStatus?.osReady}
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click={() => openPcHelper('device-manager')}>
              Device Manager
            </button>
          {/if}
        </div>
        {#if wolStatus}
          <div class='font-size-12 text-muted'>
            BIOS note: Windows cannot check or enable BIOS Wake-on-LAN, and it is often off by default (especially on laptops). If the Ethernet port LED turns off during Sleep, enable <strong>Wake on LAN</strong> / <strong>Wake on PCI-E</strong> in BIOS and keep AC power plugged in.
          </div>
        {/if}
        {#if wolGuideOpen && wolStatus?.steps?.length}
          <div class='wol-panel font-size-12 d-flex flex-column gap-5'>
            {#each wolStatus.steps as step, idx}
              <div><strong>{idx + 1}.</strong> <span class='text-muted'>{step}</span></div>
            {/each}
          </div>
        {/if}
        {#if wolStatus?.recommendation}
          <div class='wol-panel font-size-12 d-flex flex-column gap-5'>
            <div class='font-weight-semi-bold'>Recommended away-from-home wake setup</div>
            <div class='text-muted'>{wolStatus.recommendation.headline}</div>
            {#each wolStatus.recommendation.options || [] as opt (opt.id)}
              <div class='wol-option mt-5 pt-5'>
                <div class='d-flex align-items-center gap-5 flex-wrap'>
                  <strong>{opt.title}</strong>
                  <span class='ui-chip wol-option-chip'>{opt.badge}</span>
                </div>
                <div class='text-muted mt-2'>{opt.detail}</div>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </SettingCard>
    {/if}

    {#if onlineDevices.length}
      <SettingCard title='Connected devices' description={onlineDevices.map((d) => `${d.deviceName} (${d.deviceKind})`).join(' · ')}>
        <button type='button' class='ui-btn ui-btn-primary' on:click={() => tvRemoteOpen.set(true)}>
          <Tv size='1.5rem' />
          <span>Open TV Remote</span>
        </button>
      </SettingCard>
    {/if}
  {/if}
{/if}

{#if !simple && $lanSyncStatus.supported}
  <h4 class='mb-10 font-weight-bold'>Local Wi-Fi library sync</h4>
  <SettingCard
    title='Sync library automatically on Wi-Fi'
    description={$lanSyncStatus.running
      ? ($lanSyncStatus.peers.length
          ? `Synced automatically with ${$lanSyncStatus.peers.map((p) => `${p.deviceName} (${p.deviceKind})`).join(' · ')}. Shares offline library, episode progress (episodes & minutes), and notes, never app preferences.`
          : 'Listening on your home Wi-Fi. Automatically syncs offline library, episode progress (episodes & minutes), and notes with other Shiro devices, never app preferences.')
      : 'Turn on only on a trusted home Wi-Fi. Syncs offline library, episode progress (episodes & minutes), and notes with other Shiro devices without pairing. App preferences stay local.'}
  >
    <div class='d-flex flex-wrap align-items-center justify-content-end gap-10'>
      {#if settings.lanLibrarySync === true}
        <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' disabled={lanSyncBusy} on:click={handleLanSyncNow}>
          <RefreshCw size='1.4rem' />
          <span>{lanSyncBusy ? 'Syncing…' : 'Sync now'}</span>
        </button>
      {/if}
      <div class='custom-switch fit-content'>
        <input
          type='checkbox'
          id='lan-library-sync'
          checked={settings.lanLibrarySync === true}
          on:change={(e) => { settings.lanLibrarySync = Boolean(e.currentTarget.checked) }}
        />
        <label for='lan-library-sync'>{settings.lanLibrarySync === true ? 'On' : 'Off'}</label>
      </div>
    </div>
  </SettingCard>
{/if}

<h4 class='mb-10 font-weight-bold'>Remote media server &amp; NAS</h4>
<SettingCard title='Connect to a PC, NAS, or media server' description='Stream episodes already saved on your Shiro PC, Jellyfin, Emby, Plex, WebDAV NAS, or web file folder.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='remote-server-enabled' bind:checked={settings.remoteServer.enabled} />
    <label for='remote-server-enabled'>{settings.remoteServer.enabled ? 'On' : 'Off'}</label>
  </div>
</SettingCard>

{#if settings.remoteServer.enabled}
  {@const isCompanion = isShiroCompanionMode(settings.remoteServer.mode)}
  {@const isJellyfinFamily = settings.remoteServer.mode === 'jellyfin' || settings.remoteServer.mode === 'emby'}
  {@const isBasicAuthMode = modeSupportsBasicAuth(settings.remoteServer.mode)}

  <SettingCard title='Server address' description={serverAddressDescription(settings.remoteServer.mode) || (SUPPORTS.isAndroid && !SUPPORTS.isTV ? 'Find your Shiro PC on Wi-Fi, scan a QR code, or enter any media server or NAS address. Shiro detects the server type automatically.' : 'Find your Shiro PC on Wi-Fi or enter any media server or NAS address. Shiro detects the server type automatically.')}>
    <div class='control-stack'>
      {#if !SUPPORTS.isWebOS}
        <div class={SUPPORTS.isAndroid && !SUPPORTS.isTV ? 'btn-pair' : 'control-stack'}>
          <button type='button' class='ui-btn ui-btn-quiet mw-0' disabled={discoveringBusy} on:click={handleDiscover}>
            <Wifi size='1.45rem' class='flex-shrink-0' />
            <span class='text-truncate'>{discoveringBusy ? 'Searching…' : 'Find on Wi-Fi'}</span>
          </button>
          {#if SUPPORTS.isAndroid && !SUPPORTS.isTV}
            <button type='button' class='ui-btn ui-btn-quiet mw-0' disabled={scanningQrBusy} on:click={handleScanQr}>
              <QrCode size='1.45rem' class='flex-shrink-0' />
              <span class='text-truncate'>{scanningQrBusy ? 'Opening…' : 'Scan QR code'}</span>
            </button>
          {/if}
        </div>
      {/if}
      <input
        type='url'
        class='form-control bg-dark w-full text-truncate'
        placeholder={serverAddressPlaceholder(settings.remoteServer.mode)}
        bind:value={urlDraft}
        on:blur={() => commitServerUrls({ autoDetect: true })}
        on:keydown={(e) => { if (e.key === 'Enter') commitServerUrls({ autoDetect: true }) }}
      />
      <div class='detected-type-row'>
        <span class='font-size-12 text-muted text-truncate'>
          {#if detectingBusy}
            Detecting server type…
          {:else}
            Type: <strong class='text-white'>{serverModeLabel(settings.remoteServer.mode)}</strong>{#if autoDetectedDetail} · {autoDetectedDetail}{/if}
          {/if}
        </span>
        <div class='detected-type-actions'>
          {#if !simple && urlDraft.trim()}
            <button type='button' class='ui-btn ui-btn-ghost ui-btn-sm' disabled={detectingBusy} on:click={() => handleAutoDetect({ quiet: false })}>
              <span>Detect</span>
            </button>
          {/if}
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click={() => { showServerTypePicker = !showServerTypePicker }}>
            <span>{showServerTypePicker ? 'Done' : 'Change type'}</span>
          </button>
        </div>
      </div>
      {#if discoveredServers.length}
        <div class='d-flex flex-wrap gap-5'>
          {#each discoveredServers as srv (srv.url)}
            <button
              type='button'
              class='ui-btn ui-btn-quiet ui-btn-sm discovered-chip'
              on:click={() => selectDiscoveredServer(srv)}
            >
              <span>{srv.serverName}</span>
              <span class='discovered-chip-url'>{srv.url.replace(/^https?:\/\//, '')}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  </SettingCard>

  {#if showServerTypePicker}
  <SettingCard title='Server type' description='Detected automatically when you enter an address. Choose manually only if detection picked the wrong type.'>
    <SelectMenu
      variant='control'
      class='bg-dark mw-full w-300'
      label='Server type'
      options={MODE_OPTIONS}
      bind:value={settings.remoteServer.mode}
      on:change={() => { autoDetectedDetail = ''; settings.remoteServer.modeChosen = true }}
    />
  </SettingCard>
  {/if}

  {#if !simple}
  <SettingCard title='Away / Tailscale backup address (optional)' description='Automatic failover address for the same PC or NAS when you are away from home Wi-Fi (filled in automatically when pairing if Tailscale is active).'>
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
          Active route: <strong>{$remoteServerActiveUrl.usingFallback ? 'Backup / Tailscale' : 'Home network'}</strong> ({$remoteServerActiveUrl.url.replace(/^https?:\/\//, '')})
        </span>
      {/if}
    </div>
  </SettingCard>

  {#if settings.remoteServer.mode === 'pc'}
    <SettingCard title='Wake-on-LAN device address' description='Filled in automatically when pairing with your PC so this device can wake your sleeping PC over home Wi-Fi.'>
      <div class='d-flex input-action-row'>
        <input
          type='text'
          class='form-control bg-dark flex-1 mw-0 text-truncate'
          placeholder='AA:BB:CC:DD:EE:FF'
          bind:value={settings.remoteServer.mac}
        />
        <button type='button' class='ui-btn ui-btn-quiet flex-shrink-0' disabled={wakingBusy || (!normalizeMacAddress(settings.remoteServer.mac) && !normalizeWakeUrl(settings.remoteServer.wakeUrl))} on:click={handleWakePc}>
          <Power size='1.5rem' />
          <span>{wakingBusy ? 'Waking…' : 'Wake PC'}</span>
        </button>
      </div>
    </SettingCard>

    <SettingCard title='Remote Wake address (away from home, optional)' description='Optional Tailscale or remote wake link (Shiro TV Relay, Home Assistant, UpSnap, or Shelly smart plug) called when waking your PC away from home Wi-Fi.'>
      <input
        type='url'
        class='form-control bg-dark mw-full w-400 text-truncate'
        placeholder='Example: 100.x.y.z:8790'
        bind:value={settings.remoteServer.wakeUrl}
      />
    </SettingCard>

    {#if normalizeMacAddress(settings.remoteServer.mac) || normalizeWakeUrl(settings.remoteServer.wakeUrl)}
      <SettingCard title='Auto-wake PC when opening Shiro' description='Automatically sends a Wake-on-LAN or Remote Wake signal on startup if your PC appears asleep.'>
        <div class='custom-switch fit-content'>
          <input type='checkbox' id='remote-auto-wake' bind:checked={settings.remoteServer.autoWakeOnOpen} />
          <label for='remote-auto-wake'>{settings.remoteServer.autoWakeOnOpen ? 'On' : 'Off'}</label>
        </div>
      </SettingCard>
    {/if}

    {#if SUPPORTS.isAndroid}
      <SettingCard title={SUPPORTS.isTV ? 'Quick TV setup for away-from-home wake & Tailscale' : 'Quick phone setup for Tailscale & background sync'} description={deviceSetup.tailscaleConnected ? `Tailscale connected (${deviceSetup.tailscaleIp}).` : ''}>
        <div class='d-flex flex-wrap align-items-center gap-10 mw-full w-450'>
          <button type='button' class='ui-btn ui-btn-sm {deviceSetup.tailscaleConnected ? "ui-btn-quiet" : "ui-btn-primary"}' on:click={openAndroidTailscale}>
            {deviceSetup.tailscaleConnected ? 'Open Tailscale' : (deviceSetup.tailscaleInstalled ? 'Connect Tailscale' : 'Install Tailscale')}
          </button>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click={openAndroidBattery}>
            {deviceSetup.batteryUnrestricted ? 'Battery: Unrestricted ✓' : 'Allow background battery'}
          </button>
          {#if SUPPORTS.isTV}
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click={openAndroidPower}>
              TV Power & Standby settings
            </button>
          {/if}
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click={refreshTvRelay}>
            Re-check
          </button>
        </div>
      </SettingCard>
    {/if}

    {#if SUPPORTS.isTV && !SUPPORTS.isWebOS}
      <SettingCard
        title='Act as Wake-on-LAN relay for PC'
        description='Lets your phone wake your PC over Tailscale through this TV while the TV is awake or in quick standby. Built-in smart TVs may pause apps during long deep standby.'
        showBelow={Boolean(tvRelayStatus.running)}
      >
        <div class='custom-switch fit-content'>
          <input type='checkbox' id='tv-wol-relay' checked={Boolean(tvRelayStatus.running)} disabled={tvRelayBusy || !settings.remoteServer.token} on:change={toggleTvWolRelay} />
          <label for='tv-wol-relay'>{tvRelayStatus.running ? 'On' : 'Off'}</label>
        </div>
        <div slot='below' class='wol-panel d-flex flex-wrap align-items-center justify-content-between gap-10 font-size-13 text-muted'>
          {#if tvRelayStatus.relayUrl}
            <span>Wake relay address: <code>{tvRelayStatus.relayUrl}</code></span>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click={() => markCopied('tvRelay', tvRelayStatus.relayUrl, 'TV wake relay address')}>
              {#if copiedKey === 'tvRelay'}<Check size='1.3rem' />{:else}<Copy size='1.3rem' />{/if}
              <span>Copy address</span>
            </button>
          {:else}
            <span>Listening on port {tvRelayStatus.port}. Tap "Install Tailscale" above to get a remote Tailscale address.</span>
          {/if}
        </div>
      </SettingCard>
    {/if}
  {/if}
  {/if}

  {#if settings.remoteServer.mode === 'pc'}
    <SettingCard title='Pair with 6-digit code' description='Enter the code from "Show pairing code" on your PC.'>
      <div class='d-flex input-action-row'>
        <input
          type='text'
          inputmode='numeric'
          maxlength='7'
          class='form-control bg-dark flex-1 mw-0 pairing-input'
          placeholder='123456'
          bind:value={pairingCodeInput}
        />
        <button type='button' class='ui-btn ui-btn-primary flex-shrink-0' disabled={pairingBusy || (!urlDraft.trim() && !settings.remoteServer.url)} on:click={handlePair}>
          <Link2 size='1.5rem' />
          <span>{pairingBusy ? 'Pairing…' : 'Pair'}</span>
        </button>
      </div>
    </SettingCard>
  {/if}

  {#if isJellyfinFamily}
    <SettingCard title='Sign in with username & password' description='Signs in once and saves an access key automatically (your password is not stored). Or paste an API key below.'>
      <div class='control-stack'>
        <input
          type='text'
          class='form-control bg-dark w-full'
          placeholder='Username'
          autocomplete='username'
          bind:value={jfUserDraft}
        />
        <input
          type='password'
          class='form-control bg-dark w-full'
          placeholder='Password'
          autocomplete='current-password'
          bind:value={jfPassDraft}
          on:keydown={(e) => { if (e.key === 'Enter') handleJellyfinSignIn() }}
        />
        <button type='button' class='ui-btn ui-btn-primary' disabled={signingInBusy || !urlDraft.trim() || !jfUserDraft.trim()} on:click={handleJellyfinSignIn}>
          {signingInBusy ? 'Signing in…' : 'Sign in'}
        </button>
      </div>
    </SettingCard>
  {/if}

  {#if isBasicAuthMode}
    <SettingCard title='Username & password (optional)' description='Leave blank if your NAS folder is open on your home network.'>
      <div class='control-stack'>
        <input
          type='text'
          class='form-control bg-dark w-full'
          placeholder='Username'
          autocomplete='off'
          bind:value={settings.remoteServer.username}
        />
        <div class='d-flex input-action-row'>
          {#if showClientPassword}
            <input
              type='text'
              class='form-control bg-dark flex-1 mw-0'
              placeholder='Password'
              autocomplete='off'
              bind:value={settings.remoteServer.password}
            />
          {:else}
            <input
              type='password'
              class='form-control bg-dark flex-1 mw-0'
              placeholder='Password'
              autocomplete='off'
              bind:value={settings.remoteServer.password}
            />
          {/if}
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-icon flex-shrink-0' aria-label={showClientPassword ? 'Hide password' : 'Show password'} on:click={() => { showClientPassword = !showClientPassword }}>
            {#if showClientPassword}<EyeOff size='1.5rem' />{:else}<Eye size='1.5rem' />{/if}
          </button>
        </div>
      </div>
    </SettingCard>
  {:else if !simple || settings.remoteServer.mode !== 'pc'}
    <SettingCard
      title={settings.remoteServer.mode === 'plex' ? 'Plex access key' : (isJellyfinFamily ? 'API key / Access key' : 'Access key')}
      description={settings.remoteServer.mode === 'plex'
        ? 'Your Plex account key (found in Plex Web under any item → Get Info).'
        : (isJellyfinFamily
            ? 'Filled in automatically when you sign in above, or paste an API key from Dashboard → API Keys.'
            : (settings.remoteServer.mode === 'custom'
                ? 'Access key configured on your custom remote server.'
                : 'Filled in automatically when you pair, or paste the access key from your PC.'))}
    >
      <div class='d-flex align-items-center gap-10 mw-full w-350'>
        {#if showClientToken}
          <input
            type='text'
            class='form-control bg-dark mw-0 flex-1 text-truncate'
            placeholder={settings.remoteServer.mode === 'plex' ? 'Plex access key' : 'Access key'}
            autocomplete='off'
            bind:value={settings.remoteServer.token}
          />
        {:else}
          <input
            type='password'
            class='form-control bg-dark mw-0 flex-1 text-truncate'
            placeholder={settings.remoteServer.mode === 'plex' ? 'Plex access key' : 'Access key'}
            autocomplete='off'
            bind:value={settings.remoteServer.token}
          />
        {/if}
        <button type='button' class='ui-btn ui-btn-quiet ui-btn-icon flex-shrink-0' aria-label={showClientToken ? 'Hide access key' : 'Show access key'} on:click={() => { showClientToken = !showClientToken }}>
          {#if showClientToken}<EyeOff size='1.5rem' />{:else}<Eye size='1.5rem' />{/if}
        </button>
      </div>
    </SettingCard>
  {/if}

  <SettingCard
    title='Server status'
    description={clientState.status === 'connected'
      ? `Connected to ${clientState.serverName || 'remote server'} · ${clientState.counts.episodes} saved episode${clientState.counts.episodes === 1 ? '' : 's'}${clientState.counts.activeDownloads ? ` · ${clientState.counts.activeDownloads} downloading` : ''}.${clientState.error ? ` ${clientState.error}` : ''}`
      : (clientState.status === 'standby'
          ? `${clientState.serverName || 'PC'} is online · Shiro is closed.`
          : (clientState.error || ''))}
  >
    <div class='control-stack'>
      {#if !simple}
        <div class='btn-pair'>
          <button type='button' class='ui-btn ui-btn-primary' disabled={testingBusy} on:click={handleTest}>
            <KeyRound size='1.5rem' />
            <span>{testingBusy ? 'Testing…' : 'Test'}</span>
          </button>
          <button type='button' class='ui-btn ui-btn-quiet' disabled={refreshingBusy || (!isBasicAuthMode && !settings.remoteServer.token)} on:click={handleRefresh}>
            <RefreshCw size='1.5rem' />
            <span>{refreshingBusy ? 'Refreshing…' : 'Refresh'}</span>
          </button>
        </div>
      {:else}
        <button type='button' class='ui-btn ui-btn-primary' disabled={testingBusy} on:click={handleTest}>
          <KeyRound size='1.5rem' />
          <span>{testingBusy ? 'Checking…' : 'Check connection'}</span>
        </button>
      {/if}
      {#if isCompanion && clientState.status === 'standby'}
        <button type='button' class='ui-btn ui-btn-primary' disabled={startingRemoteApp} on:click={handleStartRemoteApp}>
          <Power size='1.5rem' />
          <span>{startingRemoteApp ? 'Starting Shiro…' : 'Start Shiro on PC'}</span>
        </button>
      {:else if isCompanion && clientState.status === 'error' && ((normalizeMacAddress(settings.remoteServer.mac) && $remoteServerNetworkAccess.canLocalLanWol) || (normalizeWakeUrl(settings.remoteServer.wakeUrl) && $remoteServerNetworkAccess.canRemoteWake))}
        <button type='button' class='ui-btn ui-btn-primary' disabled={wakingBusy} on:click={handleWakePc}>
          <Power size='1.5rem' />
          <span>{wakingBusy ? 'Waking…' : 'Wake PC'}</span>
        </button>
      {/if}
    </div>
  </SettingCard>

  {#if !simple}
  <SettingCard title='Stream saved episodes from server' description='When an episode is already saved on your PC or NAS, play it straight from there instead of fetching from an external source.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='remote-prefer-stream' bind:checked={settings.remoteServer.preferRemoteStream} />
      <label for='remote-prefer-stream'>{settings.remoteServer.preferRemoteStream ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
  {/if}

  {#if isCompanion}
    {@const tvBenchSummary = SUPPORTS.isTV ? formatTvBenchmarkSummary($tvBenchmarkState.result) : ''}
    <SettingCard
      title='Remote stream quality'
      description={SUPPORTS.isTV
        ? (tvBenchSummary || 'Tests this TV automatically and turns on TV-friendly playback when needed for smooth video.')
        : (clientState.capabilities?.transcode
            ? 'Direct-play original videos on home Wi-Fi, or convert on the fly when on cellular / away via Tailscale.'
            : 'Uses direct play unless the Clip Maker add-on or a media encoder is installed on your Shiro PC or server for on-the-fly 720p/480p streaming.')}
    >
      <div class='d-flex flex-column align-items-end gap-10'>
        <SelectMenu
          variant='control'
          class='bg-dark mw-full w-250'
          label='Remote stream quality'
          options={STREAM_QUALITY_OPTIONS}
          bind:value={settings.remoteStreamQuality}
        />
        {#if SUPPORTS.isTV}
          <button
            type='button'
            class='ui-btn ui-btn-quiet ui-btn-sm'
            disabled={$tvBenchmarkState.status === 'running'}
            on:click={() => runTvBenchmark({ force: true, applySetting: true, notify: true })}
          >
            <RefreshCw size='1.4rem' />
            <span>{$tvBenchmarkState.status === 'running' ? 'Testing TV…' : 'Run TV test'}</span>
          </button>
        {/if}
      </div>
    </SettingCard>

    <SettingCard title='Sync watch progress & library' description={$remoteEventsConnected ? 'Live updates active. Syncs your offline library, episode progress (episodes & timestamps), and notes with this server.' : 'Syncs your offline library, episode progress (episodes & timestamps), and notes with this server.'}>
      <div class='d-flex flex-column align-items-end gap-10'>
        <div class='d-flex align-items-center justify-content-end flex-wrap gap-10'>
          {#if !simple}
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' disabled={syncingProfileBusy || !settings.remoteServer.token} on:click={handleSyncProfileNow}>
            <CloudUpload size='1.45rem' />
            <span>{syncingProfileBusy ? 'Syncing…' : 'Sync now'}</span>
          </button>
          {/if}
          <div class='custom-switch fit-content'>
            <input
              type='checkbox'
              id='remote-sync-profile'
              checked={settings.remoteServer.syncProfile !== false}
              on:change={(e) => { settings.remoteServer.syncProfile = Boolean(e.currentTarget.checked) }}
            />
            <label for='remote-sync-profile'>{settings.remoteServer.syncProfile !== false ? 'On' : 'Off'}</label>
          </div>
        </div>
        {#if !SUPPORTS.isTV && onlineDevices.some((d) => d.deviceKind === 'tv')}
          <button type='button' class='ui-btn ui-btn-primary ui-btn-sm' on:click={() => tvRemoteOpen.set(true)}>
            <Tv size='1.45rem' />
            <span>TV Remote</span>
          </button>
        {/if}
      </div>
    </SettingCard>

    {#if !(REMOTE_HOST.supported && !SUPPORTS.isAndroid && host?.config?.enabled)}
    <SettingCard title='Sync app preferences' description='Keeps viewing, player, content, home layout, notification, and theme preferences synced with your paired devices. Folders, passwords, and server addresses stay local.'>
      <div class='custom-switch fit-content'>
        <input
          type='checkbox'
          id='remote-sync-settings'
          checked={settings.remoteServer.syncSettings === true}
          on:change={(e) => { settings.remoteServer.syncSettings = Boolean(e.currentTarget.checked) }}
        />
        <label for='remote-sync-settings'>{settings.remoteServer.syncSettings === true ? 'On' : 'Off'}</label>
      </div>
    </SettingCard>
    {/if}

    {#if !simple}
    <SettingCard title='Notify when new episodes finish on PC'>
      <div class='custom-switch fit-content'>
        <input type='checkbox' id='remote-notify-new' bind:checked={settings.remoteNotifyNewEpisodes} />
        <label for='remote-notify-new'>{settings.remoteNotifyNewEpisodes ? 'On' : 'Off'}</label>
      </div>
    </SettingCard>
    {/if}
  {/if}

  {#if SUPPORTS.isAndroid && !SUPPORTS.isTV}
    {#if !simple}
    <SettingCard title='Phone offline storage cap' description='Maximum space Shiro can use for saved offline episodes on this phone. Auto-cached episodes are pruned oldest-first when full; hand-saved episodes stay until you remove them.'>
      <div class='input-group w-150 mw-full'>
        <ClampedNumber bind:bindTo={settings.offlineMaxGb} min={1} max={100} class='form-control text-right bg-dark' />
        <div class='input-group-append'>
          <span class='input-group-text bg-dark'>GB</span>
        </div>
      </div>
    </SettingCard>
    {/if}
    <SettingCard
      title='Smart download next episodes on Wi-Fi'
      description='Automatically caches the next unwatched episodes from your PC/server while on home Wi-Fi for offline commutes.'
      showBelow={Boolean(settings.smartPrefetchOffline)}
    >
      <div class='custom-switch fit-content'>
        <input type='checkbox' id='offline-smart-prefetch' bind:checked={settings.smartPrefetchOffline} />
        <label for='offline-smart-prefetch'>{settings.smartPrefetchOffline ? 'On' : 'Off'}</label>
      </div>
      <div slot='below' class='d-flex flex-wrap align-items-center justify-content-between gap-10'>
        <span class='font-size-13 text-muted'>Episodes to pre-fetch</span>
        <SelectMenu
          variant='control'
          class='bg-dark w-200 mw-full'
          label='Episodes to pre-fetch'
          options={PREFETCH_COUNT_OPTIONS}
          bind:value={settings.smartPrefetchCount}
        />
      </div>
    </SettingCard>
    {#if !simple}
    <SettingCard title='Auto-delete watched offline episodes'>
      <div class='custom-switch fit-content'>
        <input type='checkbox' id='offline-auto-delete' bind:checked={settings.autoDeleteOfflineWatched} />
        <label for='offline-auto-delete'>{settings.autoDeleteOfflineWatched ? 'On' : 'Off'}</label>
      </div>
    </SettingCard>
    {/if}
  {/if}
{/if}

<style>
  .control-stack {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    width: 100%;
    min-width: 0;
  }
  .detected-type-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    min-width: 0;
  }
  .detected-type-actions {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    flex-shrink: 0;
  }
  .btn-pair {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
    width: 100%;
  }
  .btn-pair > .ui-btn {
    width: 100%;
    min-width: 0;
  }
  .name-port-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 9rem;
    gap: 0.5rem;
    width: 100%;
  }
  .input-action-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    min-width: 0;
  }
  .input-action-row > input {
    flex: 1 1 0;
    width: 0;
    min-width: 0;
  }
  .input-action-row > .ui-btn:not(.ui-btn-icon) {
    width: auto !important;
    flex-shrink: 0;
  }
  .wol-panel {
    background: var(--dark-color);
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 1rem 1.2rem;
  }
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
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsla(var(--white-color-hsl), 0.85);
    flex-shrink: 0;
  }
  .remote-code {
    flex: 1 1 auto;
    min-width: 0;
    padding: 0.5rem 0.8rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color);
    color: hsla(var(--white-color-hsl), 0.92);
    font-size: 1.25rem;
  }
  .pairing-strip {
    background: var(--dark-color);
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 1rem 1.25rem;
  }
  .pairing-strip-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.8rem 1.2rem;
  }
  .pairing-code-group {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 1rem;
  }
  .pairing-code-pill {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 2rem;
    font-weight: 700;
    letter-spacing: 0.14em;
    font-variant-numeric: tabular-nums;
    padding: 0.35rem 1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
  }
  .pairing-expiry {
    font-variant-numeric: tabular-nums;
  }
  .pairing-input {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    letter-spacing: 0.18em;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .pairing-qr-row {
    display: flex;
    align-items: center;
    gap: 1.2rem;
    margin-top: 0.95rem;
    padding-top: 0.95rem;
    border-top: 1px solid hsla(var(--white-color-hsl), 0.07);
  }
  .pairing-qr-img {
    width: 9.6rem;
    height: 9.6rem;
    border-radius: var(--base-border-radius, 0.4rem);
    flex-shrink: 0;
    image-rendering: pixelated;
  }
  .discovered-chip {
    display: inline-flex;
    align-items: center;
  }
  .discovered-chip-url {
    opacity: 0.72;
    font-weight: 500;
  }
  @media (hover: hover) {
    .discovered-chip:hover .discovered-chip-url {
      opacity: 0.92;
    }
  }
  :global(:root.tv) .discovered-chip:focus .discovered-chip-url,
  :global(:root.gamepad-nav) .discovered-chip:focus .discovered-chip-url {
    opacity: 0.85;
  }
  .wol-status-chip {
    display: inline-flex;
    align-items: center;
    padding: 0.35rem 0.85rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
  }
  .wol-status-chip.is-ready {
    background: hsla(var(--completed-hsl), 0.16);
    color: var(--completed-color);
  }
  .wol-status-chip.is-warn {
    background: hsla(var(--warning-color-hsl), 0.18);
    color: var(--warning-color);
  }
  .wol-option {
    border-top: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.08);
  }
  .wol-option-chip {
    min-height: 2.2rem;
    padding: 0.2rem 0.65rem;
    font-size: 1.1rem;
  }
</style>
