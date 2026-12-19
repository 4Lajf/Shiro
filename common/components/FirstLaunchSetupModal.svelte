<script>
  /**
   * Guided first-launch and re-launchable setup wizard:
   * - Standard steps: Viewing, Downloads, Appearance & desktop extras, Advanced setup prompt.
   * - When the user enables Advanced setup, dynamically expands the left step rail with one-time
   *   Home Media Server, device discovery & pairing, paired settings sync, and Wake-on-LAN steps.
   */
  import { onDestroy, onMount, tick } from 'svelte'
  import {
    Check,
    ChevronLeft,
    ChevronRight,
    FolderOpen,
    Server,
    Wifi,
    Tv,
    QrCode,
    Copy,
    Wrench,
    RefreshCw,
    Link2,
    SlidersHorizontal
  } from 'lucide-svelte'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { settings } from '@/modules/settings.js'
  import { setStyle } from '@/modules/themes.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { COMMON, ELECTRON, MPV, REMOTE_HOST, ANDROID } from '@/modules/bridge.js'
  import { KEEPS_DOWNLOAD_RECORDS } from '@/modules/bridgeShiru.js'
  import { temporaryFolder } from '@/modules/downloadFolder.js'
  import { storedSeasonalSettings, updateSeasonalSettings } from '@/modules/seasonal/settings.js'
  import { scrimFade, modalPop } from '@/modules/motion.js'
  import { shouldShowFirstLaunchSetup, buildFirstLaunchPatch } from '@/modules/firstLaunchSetup.js'
  import { firstLaunchSetupRequest, firstLaunchSetupOpen } from '@/modules/firstLaunchSetupTrigger.js'
  import {
    remoteHostStatus,
    refreshRemoteHostStatus,
    configureRemoteHost,
    createRemotePairingCode,
    getWolStatus
  } from '@/modules/remoteServer/hostBridge.js'
  import { scanShiruPairingQr, runAutoConfigureWol } from '@/modules/remoteServer/setupActions.js'
  import {
    remoteServerState,
    remoteConnectedDevices,
    pairWithRemoteServer,
    testRemoteServerConnection,
    discoverRemoteServers,
    deriveWolRelayToken,
    autoDetectRemoteServer,
    signInJellyfinServer
  } from '@/modules/remoteServer/client.js'
  import {
    DEFAULT_REMOTE_SERVER_SETTINGS,
    REMOTE_SERVER_MODES,
    normalizeServerUrl,
    buildPairingUri,
    modeSupportsBasicAuth
  } from '@/modules/remoteServer/protocol.js'
  import { qrSvgDataUri } from '@/modules/remoteServer/qr.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { escapePopover } from '@/modules/lib/popover.js'
  import Helper from '@/modules/providers/helper.js'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import ClampedNumber from '@/components/inputs/ClampedNumber.svelte'
  import { dialogPortal as portal } from '@/modules/lib/dialogActions.js'
  import {
    SUBTITLE_LANGUAGE_OPTIONS,
    RESOLUTION_OPTIONS,
    CHINESE_ANIME_OPTIONS,
    EXPOSE_OPTIONS,
    SERVER_MODE_OPTIONS,
    STREAM_QUALITY_OPTIONS,
    PREFETCH_COUNT_OPTIONS
  } from '@/modules/settingsOptions.js'
  import { toast } from 'svelte-sonner'

  /** Preview mode for the UI Kit: opens immediately and never writes to real settings. */
  export let preview = false
  /** Optional close callback used in preview mode. @type {(() => void) | null} */
  export let onClose = null
  /**
   * Inline UI Kit seam (R339): renders the real modal full-stage inside its host container (no body portal) with deterministic
   * fixture state and zero writes to real settings. The app leaves `kit` unset.
   * @type {null | Record<string, any>}
   */
  export let kit = null

  let open = preview || !!kit
  let isRelaunch = false
  let initialDomTheme = null
  let themeSaved = false
  let unregBack = null
  let unsubSetupReq = null
  let tickTimer = null
  let nowTick = Date.now()
  let lastRequestNonce = 0

  function syncBackOverlay (isOpen, inKit) {
    if (!inKit && isOpen) {
      if (!unregBack) {
        unregBack = registerBackOverlay(() => {
          if (!escapePopover()) {
            if (stepIndex > 0) prevStep()
            else applyAndClose('skip')
          }
          return true
        })
      }
    } else if (unregBack) {
      unregBack()
      unregBack = null
    }
  }
  $: syncBackOverlay(open, !!kit)
  $: if (!kit && !preview) firstLaunchSetupOpen.set(open)
  onDestroy(() => {
    if (!kit && !preview) firstLaunchSetupOpen.set(false)
    unregBack?.()
    unregBack = null
    unsubSetupReq?.()
    unsubSetupReq = null
    clearInterval(tickTimer)
    clearTimeout(copiedTimer)
    if (!kit && !themeSaved && initialDomTheme) {
      document.documentElement.setAttribute('data-theme', initialDomTheme)
    }
  })

  // ---- Standard setup state ----
  let pickingFolder = false
  let chosenFolder = ''
  let chosenAutoGrab = false
  let chosenTitleLang = 'romaji'
  let chosenAudioLang = 'jpn'
  let chosenSubLang = 'eng'
  let chosenResolution = '1080'
  let chosenChineseAnime = 'all'
  let chosenTheme = 'default-dark'
  let loginItemSupported = false
  let chosenOpenAtLogin = false
  let chosenStartMinimized = true
  let chosenClipRecorder = false

  // ---- Advanced setup gate + Home media server & paired devices state ----
  let advancedExpanded = false
  let hostBusy = false
  let hostPort = 8789
  let hostExpose = 'lan'
  let hostName = ''
  let hostAllowDelete = true
  let wolStatus = null
  let wolBusy = false

  let clientMode = 'pc'
  let clientUrl = ''
  let clientFallbackUrl = ''
  let clientMac = ''
  let clientToken = ''
  let clientDeviceName = ''
  let pairingCodeInput = ''
  let pairingBusy = false
  let testingBusy = false
  let discoveringBusy = false
  let scanningQrBusy = false
  let discoveredServers = []
  let showConnectOtherOnPc = false

  let chosenSyncProfile = true
  let chosenSyncSettings = false
  let chosenLanLibrarySync = true
  let chosenPreferRemoteStream = true
  let chosenRemoteStreamQuality = 'auto'
  let chosenAutoWakeOnOpen = false
  let chosenRemoteNotifyNew = false
  let chosenSmartPrefetch = false
  let chosenSmartPrefetchCount = 2
  let chosenOfflineMaxGb = 8
  let chosenTvWolRelay = false
  let tvRelayBusy = false
  let deviceSetup = { tailscaleInstalled: false, tailscaleConnected: false, tailscaleIp: '', batteryUnrestricted: false }

  let copiedKey = ''
  let copiedTimer = null

  let stepIndex = 0
  /** @type {HTMLElement | null} */
  let stepBodyEl = null
  /** @type {typeof kit} */
  let appliedKitRef = null

  $: isKit = !!kit
  $: supportsHost = kit ? (kit.supportsHost ?? (kit.showFolderRow ?? true)) : (REMOTE_HOST.supported && !SUPPORTS.isAndroid)
  $: showTitleLangRow = kit ? (kit.showTitleLangRow ?? true) : !Helper.isAniAuth()
  $: showFolderRow = kit ? (kit.showFolderRow ?? true) : !SUPPORTS.isTV
  $: showAutoGrabRow = kit ? (kit.showAutoGrabRow ?? true) : KEEPS_DOWNLOAD_RECORDS
  $: showStartupRow = kit ? (kit.showStartupRow ?? (kit.showFolderRow ?? true)) : (!SUPPORTS.isAndroid && loginItemSupported)
  $: showClipRecorderRow = kit ? (kit.showClipRecorderRow ?? (kit.showFolderRow ?? true)) : !SUPPORTS.isAndroid
  $: tempFolderPath = kit ? (kit.temporaryFolder ?? null) : $temporaryFolder
  $: host = kit ? (kit.hostStatus || null) : $remoteHostStatus
  $: clientState = $remoteServerState
  $: onlineDeviceCount = (() => {
    const ids = new Set()
    for (const d of [...(host?.connectedDevices || []), ...($remoteConnectedDevices || [])]) {
      if (d?.deviceId) ids.add(d.deviceId)
    }
    return ids.size
  })()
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

  $: hasDesktopExtras = showStartupRow || showClipRecorderRow
  $: baseSteps = [
    {
      id: 'viewing',
      label: 'Viewing',
      railSub: 'Language & quality',
      title: 'Viewing preferences',
      subtitle: ''
    },
    ...(showFolderRow || showAutoGrabRow
      ? [{
          id: 'downloads',
          label: 'Downloads',
          railSub: showFolderRow && showAutoGrabRow ? 'Folder & auto-grab' : (showFolderRow ? 'Download folder' : 'Automatic downloads'),
          title: showFolderRow ? 'Downloads & storage' : 'Automatic downloads',
          subtitle: ''
        }]
      : []),
    {
      id: 'extras',
      label: hasDesktopExtras ? 'App & extras' : 'Appearance',
      railSub: hasDesktopExtras ? 'Theme & features' : 'Color theme',
      title: hasDesktopExtras ? 'Appearance & extras' : 'Appearance',
      subtitle: ''
    },
    {
      id: 'advanced_gate',
      label: 'Advanced',
      railSub: advancedExpanded ? 'Expanded below' : 'Media server & sync',
      title: 'Home media server & devices',
      subtitle: 'Optional setup for streaming across your PC, phone, TV, or NAS.'
    }
  ]

  $: advancedSteps = !advancedExpanded
    ? []
    : (supportsHost
        ? [
            {
              id: 'host_server',
              label: 'Media server',
              railSub: host?.config?.enabled ? 'Sharing active' : 'Host on this PC',
              title: 'Home media server',
              subtitle: 'Share this PC library so your TV, phone, or browser can stream and send downloads.',
              advanced: true
            },
            {
              id: 'pair_devices',
              label: 'Pair devices',
              railSub: 'Code, QR & discovery',
              title: 'Discover & pair devices',
              subtitle: 'Pair a phone or TV to this PC with a QR code or 6-digit code, or connect to another server.',
              advanced: true
            },
            {
              id: 'sync_wake',
              label: 'Sync & power',
              railSub: 'Settings sync & WoL',
              title: 'Paired sync & wake-up',
              subtitle: 'Choose what stays synced across paired devices and prepare Wake-on-LAN once.',
              advanced: true
            }
          ]
        : [
            {
              id: 'connect_server',
              label: 'Media server',
              railSub: clientToken ? 'Server paired' : 'Discover & pair',
              title: 'Add a home media server',
              subtitle: 'Discover your Shiru PC on Wi-Fi, scan a QR code, or enter an external server address.',
              advanced: true
            },
            {
              id: 'sync_stream',
              label: 'Sync & streaming',
              railSub: 'Settings sync & offline',
              title: 'Sync & streaming preferences',
              subtitle: '',
              advanced: true
            }
          ])

  $: steps = [...baseSteps, ...advancedSteps]

  function hydrateFromLiveState () {
    const s = settings.value || {}
    const seasonal = storedSeasonalSettings()
    const rs = { ...DEFAULT_REMOTE_SERVER_SETTINGS, ...(s.remoteServer || {}) }
    chosenFolder = String(s.torrentPathNew || '').trim()
    chosenAutoGrab = !!seasonal?.autoGrab
    chosenTitleLang = s.titleLang === 'english' ? 'english' : 'romaji'
    chosenAudioLang = s.audioLanguage === 'eng' ? 'eng' : 'jpn'
    chosenSubLang = typeof s.subtitleLanguage === 'string' ? s.subtitleLanguage : 'eng'
    chosenResolution = ['2160', '1080', '720', ''].includes(seasonal?.resolution)
      ? seasonal.resolution
      : (['2160', '1080', '720', ''].includes(s.rssQuality) ? s.rssQuality : '1080')
    chosenChineseAnime = ['all', 'popular', 'hide'].includes(s.chineseAnime) ? s.chineseAnime : 'all'
    chosenTheme = s.presetTheme === 'default-amoled' ? 'default-amoled' : 'default-dark'
    chosenClipRecorder = !!s.clipRecorderEnabled

    clientMode = REMOTE_SERVER_MODES.includes(rs.mode) ? rs.mode : 'pc'
    clientUrl = String(rs.url || '')
    clientFallbackUrl = String(rs.fallbackUrl || '')
    clientMac = String(rs.mac || '')
    clientToken = String(rs.token || '')
    clientUsername = String(rs.username || '')
    clientPassword = String(rs.password || '')
    clientUserId = String(rs.userId || '')
    clientDeviceName = String(rs.deviceName || '')
    chosenSyncProfile = rs.syncProfile !== false
    chosenSyncSettings = rs.syncSettings === true
    chosenLanLibrarySync = s.lanLibrarySync !== false
    chosenPreferRemoteStream = rs.preferRemoteStream !== false
    chosenRemoteStreamQuality = ['auto', 'original', '720p', '480p'].includes(s.remoteStreamQuality) ? s.remoteStreamQuality : 'auto'
    chosenAutoWakeOnOpen = rs.autoWakeOnOpen === true
    chosenRemoteNotifyNew = !!s.remoteNotifyNewEpisodes
    chosenSmartPrefetch = !!s.smartPrefetchOffline
    chosenSmartPrefetchCount = Number(s.smartPrefetchCount) || 2
    chosenOfflineMaxGb = Number(s.offlineMaxGb) || 8
    chosenTvWolRelay = rs.tvWolRelay === true
    pairingCodeInput = ''
    discoveredServers = []

    if (!kit && !SUPPORTS.isAndroid && typeof ELECTRON.getLoginItem === 'function') {
      ELECTRON.getLoginItem().then((st) => {
        if (!st) return
        loginItemSupported = !!st.supported
        chosenOpenAtLogin = !!st.openAtLogin
        chosenStartMinimized = st.openAtLogin ? !!st.startMinimized : true
      }).catch(() => {})
    }
    if (!kit && REMOTE_HOST.supported) {
      refreshRemoteHostStatus().then((st) => {
        if (!st) return
        hostPort = Number(st.config?.port ?? st.port) || 8789
        hostExpose = st.config?.exposeMode || st.exposeMode || 'lan'
        hostName = st.config?.serverName || st.serverName || ''
        hostAllowDelete = st.config?.allowRemoteDelete !== false
      }).catch(() => {})
      getWolStatus().then((st) => { if (st) wolStatus = st }).catch(() => {})
    }
    if (!kit && SUPPORTS.isAndroid && typeof ANDROID.getDeviceSetupStatus === 'function') {
      ANDROID.getDeviceSetupStatus().then((dev) => {
        if (dev && typeof dev === 'object') deviceSetup = dev
      }).catch(() => {})
    }
  }

  async function openFromRequest (req) {
    initialDomTheme = document.documentElement.getAttribute('data-theme') || 'default-dark'
    themeSaved = false
    isRelaunch = true
    hydrateFromLiveState()
    advancedExpanded = !!req.advanced || Boolean(settings.value?.remoteServer?.enabled) || Boolean(host?.config?.enabled)
    open = true
    await tick()
    if (req.step) {
      const idx = steps.findIndex((s) => s.id === req.step)
      stepIndex = idx >= 0 ? idx : 0
    } else {
      stepIndex = 0
    }
    if (stepBodyEl) stepBodyEl.scrollTop = 0
  }

  function applyKitFixture (fixture) {
    appliedKitRef = fixture
    open = true
    chosenFolder = String(fixture.chosenFolder || '').trim()
    chosenAutoGrab = !!fixture.chosenAutoGrab
    chosenTitleLang = fixture.chosenTitleLang || 'romaji'
    chosenAudioLang = fixture.chosenAudioLang || 'jpn'
    chosenSubLang = fixture.chosenSubLang ?? 'eng'
    chosenResolution = fixture.chosenResolution ?? '1080'
    chosenChineseAnime = fixture.chosenChineseAnime || 'all'
    chosenTheme = fixture.chosenTheme || 'default-dark'
    chosenOpenAtLogin = !!fixture.chosenOpenAtLogin
    chosenStartMinimized = fixture.chosenStartMinimized ?? true
    chosenClipRecorder = !!fixture.chosenClipRecorder
    advancedExpanded = !!fixture.advancedExpanded
    chosenSyncSettings = !!fixture.chosenSyncSettings
    pickingFolder = !!fixture.pickingFolder
    tick().then(() => {
      if (typeof fixture.initialStep === 'number') {
        stepIndex = Math.max(0, Math.min(steps.length - 1, fixture.initialStep))
      } else if (typeof fixture.initialStep === 'string') {
        const idx = steps.findIndex((s) => s.id === fixture.initialStep)
        stepIndex = idx >= 0 ? idx : 0
      } else {
        stepIndex = 0
      }
    })
  }
  $: if (kit && kit !== appliedKitRef) {
    applyKitFixture(kit)
  }

  $: if (stepIndex >= steps.length) {
    stepIndex = Math.max(0, steps.length - 1)
  }

  $: currentStep = steps[stepIndex] || steps[0]
  $: isFirstStep = stepIndex === 0
  $: isLastStep = stepIndex >= steps.length - 1
  $: progressPct = steps.length > 0 ? ((stepIndex + 1) / steps.length) * 100 : 100

  function goToStep (nextIdx) {
    if (pickingFolder) return
    const clamped = Math.max(0, Math.min(steps.length - 1, nextIdx))
    if (clamped === stepIndex) return
    escapePopover()
    stepIndex = clamped
    if (stepBodyEl) stepBodyEl.scrollTop = 0
  }

  function prevStep () {
    goToStep(stepIndex - 1)
  }

  function nextStep () {
    goToStep(stepIndex + 1)
  }

  function setAdvancedExpanded (next) {
    advancedExpanded = !!next
    kit?.onAction?.(currentSnapshot('advancedExpanded'))
  }

  function currentSnapshot (action) {
    return {
      action,
      folder: chosenFolder,
      autoGrab: chosenAutoGrab,
      titleLang: chosenTitleLang,
      audioLanguage: chosenAudioLang,
      subtitleLanguage: chosenSubLang,
      resolution: chosenResolution,
      chineseAnime: chosenChineseAnime,
      presetTheme: chosenTheme,
      openAtLogin: chosenOpenAtLogin,
      startMinimized: chosenStartMinimized,
      clipRecorderEnabled: chosenClipRecorder,
      advancedExpanded,
      syncSettings: chosenSyncSettings,
      syncProfile: chosenSyncProfile,
      lanLibrarySync: chosenLanLibrarySync
    }
  }

  onMount(() => {
    if (!kit) {
      initialDomTheme = document.documentElement.getAttribute('data-theme') || 'default-dark'
    }
    hydrateFromLiveState()
    tickTimer = setInterval(() => {
      if (open && host?.pairing?.expiresAt) nowTick = Date.now()
    }, 1000)
    tickTimer.unref?.()

    if (kit || preview) {
      open = true
      return
    }
    unsubSetupReq = firstLaunchSetupRequest.subscribe((req) => {
      if (!req || req.nonce === lastRequestNonce) return
      lastRequestNonce = req.nonce
      firstLaunchSetupRequest.set(null)
      openFromRequest(req)
    })
    if (!shouldShowFirstLaunchSetup(settings.value || {}, { keepsDownloadRecords: KEEPS_DOWNLOAD_RECORDS, isAndroid: SUPPORTS.isAndroid })) return
    open = true
  })

  function markCopied (key, value, label) {
    if (!value) return
    copyToClipboard(value, label)
    copiedKey = key
    clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => { copiedKey = '' }, 2000)
  }

  async function chooseFolder () {
    if (pickingFolder) return
    if (kit || preview) {
      chosenFolder = chosenFolder ? '' : 'D:\\Anime\\Downloads'
      kit?.onAction?.(currentSnapshot('folder'))
      return
    }
    pickingFolder = true
    try {
      if (SUPPORTS.isAndroid && typeof ANDROID.requestFileAccess === 'function') {
        await ANDROID.requestFileAccess().catch(() => {})
      }
      const res = await COMMON.pickFolder('Choose where downloads are saved')
      if (!res?.cancelled && res?.path) {
        chosenFolder = String(res.path).trim()
      }
    } finally {
      pickingFolder = false
    }
  }

  function selectTheme (next) {
    chosenTheme = next
    if (!kit) {
      document.documentElement.setAttribute('data-theme', next)
    }
    kit?.onAction?.(currentSnapshot('presetTheme'))
  }

  function setAutoGrab (next) {
    chosenAutoGrab = next
    kit?.onAction?.(currentSnapshot('autoGrab'))
  }

  function setOpenAtLogin (next) {
    chosenOpenAtLogin = !!next
    kit?.onAction?.(currentSnapshot('openAtLogin'))
  }

  function setStartMinimized (next) {
    chosenStartMinimized = !!next
    kit?.onAction?.(currentSnapshot('startMinimized'))
  }

  function setClipRecorder (next) {
    chosenClipRecorder = !!next
    kit?.onAction?.(currentSnapshot('clipRecorderEnabled'))
  }

  // ---- Advanced Host actions ----
  async function toggleHost (enabled) {
    if (hostBusy || kit || preview) return
    hostBusy = true
    try {
      const res = await configureRemoteHost({
        enabled: !!enabled,
        port: hostPort,
        exposeMode: hostExpose,
        serverName: hostName,
        allowRemoteDelete: hostAllowDelete
      })
      if (res?.error) toast.error('Remote host failed', { description: res.error })
      else if (enabled) toast.success('Home media server running', { description: res?.lanUrl || res?.tailscaleUrl || res?.localUrl || '' })
    } finally {
      hostBusy = false
    }
  }

  async function applyHostConfig () {
    if (hostBusy || kit || preview || !host?.config?.enabled) return
    hostBusy = true
    try {
      const res = await configureRemoteHost({
        enabled: true,
        port: hostPort,
        exposeMode: hostExpose,
        serverName: hostName,
        allowRemoteDelete: hostAllowDelete
      })
      if (res?.error) toast.error('Could not update server', { description: res.error })
      else toast.success('Home media server updated')
    } finally {
      hostBusy = false
    }
  }

  async function toggleAllowDelete (next) {
    hostAllowDelete = !!next
    if (host?.config?.enabled) await applyHostConfig()
  }

  async function showNewPairingCode () {
    if (hostBusy || kit || preview) return
    hostBusy = true
    try {
      await createRemotePairingCode()
      nowTick = Date.now()
    } finally {
      hostBusy = false
    }
  }

  async function handleAutoConfigureWol () {
    if (wolBusy || kit || preview) return
    wolBusy = true
    try {
      await runAutoConfigureWol({
        onStatus: (s) => { wolStatus = s },
        refreshWol: async () => { wolStatus = await getWolStatus().catch(() => wolStatus) }
      })
    } finally {
      wolBusy = false
    }
  }

  async function openPcHelper (target) {
    if (kit || preview) return
    await REMOTE_HOST.openSystemHelper?.(target)
  }

  // ---- Advanced Client discovery & pairing actions ----
  function pickDiscoveredServer (srv) {
    if (!srv?.url) return
    clientUrl = srv.url
    if (srv.tailscaleUrl && srv.tailscaleUrl !== srv.url) clientFallbackUrl = srv.tailscaleUrl
    if (srv.mac) clientMac = srv.mac
    clientMode = srv.serverKind === 'anime-release-index' ? 'custom' : 'pc'
  }

  async function handleDiscover () {
    if (discoveringBusy || kit || preview) return
    discoveringBusy = true
    try {
      const list = await discoverRemoteServers()
      discoveredServers = list
      if (list.length === 1) {
        pickDiscoveredServer(list[0])
        toast.success(`Found ${list[0].serverName}`, { description: list[0].url })
      } else if (list.length > 1) {
        toast.success(`Found ${list.length} Shiru servers on your network`)
      } else {
        toast.message('No Shiru server found on Wi-Fi', {
          description: 'Enable "Share with TV & devices" in Home network (LAN) mode on your PC first.'
        })
      }
    } finally {
      discoveringBusy = false
    }
  }

  async function handleScanQr () {
    if (scanningQrBusy || kit || preview) return
    scanningQrBusy = true
    try {
      await scanShiruPairingQr({
        onPaired: () => {
          const rs = settings.value?.remoteServer || {}
          clientUrl = rs.url || clientUrl
          clientFallbackUrl = rs.fallbackUrl || clientFallbackUrl
          clientMac = rs.mac || clientMac
          clientToken = rs.token || clientToken
        }
      })
    } finally {
      scanningQrBusy = false
    }
  }

  let clientUsername = ''
  let clientPassword = ''
  let clientUserId = ''
  let detectingServerBusy = false
  let signingInServerBusy = false

  async function handleAutoDetectServer () {
    if (detectingServerBusy || kit || preview) return
    const url = normalizeServerUrl(clientUrl)
    if (!url) {
      toast.message('Enter a valid server URL first')
      return
    }
    clientUrl = url
    detectingServerBusy = true
    try {
      const res = await autoDetectRemoteServer(url)
      if (res?.ok && res.mode) {
        clientMode = res.mode
        toast.success(`Detected ${res.serverName || res.mode}`, { description: res.detail || undefined })
      } else {
        toast.warning('Could not detect server type', { description: res?.error || 'Pick a server type manually.' })
      }
    } finally {
      detectingServerBusy = false
    }
  }

  async function handleWizardJellyfinSignIn () {
    if (signingInServerBusy || kit || preview) return
    const url = normalizeServerUrl(clientUrl)
    if (!url || !clientUsername.trim()) {
      toast.message('Enter server URL and username')
      return
    }
    signingInServerBusy = true
    try {
      const res = await signInJellyfinServer({
        url,
        mode: clientMode === 'emby' ? 'emby' : 'jellyfin',
        username: clientUsername,
        password: clientPassword
      })
      if (res?.ok) {
        clientToken = res.token
        clientUserId = res.userId || ''
        clientPassword = ''
        toast.success(`Signed in to ${res.serverName || 'server'}`)
      } else {
        toast.error('Sign-in failed', { description: res?.error || '' })
      }
    } finally {
      signingInServerBusy = false
    }
  }

  async function handlePairServer () {
    if (pairingBusy || kit || preview) return
    const url = normalizeServerUrl(clientUrl)
    if (!url) {
      toast.error('Enter a valid server URL first', { description: 'Example: http://192.168.1.50:8789' })
      return
    }
    clientUrl = url
    pairingBusy = true
    try {
      const res = await pairWithRemoteServer(url, pairingCodeInput)
      if (res?.ok) {
        pairingCodeInput = ''
        const rs = settings.value?.remoteServer || {}
        clientToken = rs.token || clientToken
        clientFallbackUrl = rs.fallbackUrl || clientFallbackUrl
        clientMac = rs.mac || clientMac
        toast.success(`Paired with ${res.serverName || 'media server'}`)
      } else {
        toast.error('Pairing failed', { description: res?.error || 'Check the 6-digit code and try again.' })
      }
    } finally {
      pairingBusy = false
    }
  }

  async function handleTestServer () {
    if (testingBusy || kit || preview) return
    const url = normalizeServerUrl(clientUrl)
    const isBasic = modeSupportsBasicAuth(clientMode)
    if (!url || (!isBasic && !clientToken)) {
      toast.error(clientMode === 'pc' ? 'Pair with a server first' : 'Enter server address and credentials first')
      return
    }
    testingBusy = true
    try {
      const res = await testRemoteServerConnection(url, clientToken, {
        mode: clientMode,
        username: clientUsername,
        password: clientPassword
      })
      if (res?.ok) {
        const count = res.data?.counts?.episodes
        toast.success('Connected', {
          description: count != null
            ? `${res.data?.serverName || 'Remote server'} · ${count} saved episode${count === 1 ? '' : 's'}`
            : (res.data?.serverName || 'Connected to server')
        })
      } else {
        toast.error('Connection failed', { description: res?.error || '' })
      }
    } finally {
      testingBusy = false
    }
  }

  async function toggleTvWolRelay (next) {
    if (tvRelayBusy || kit || preview || !SUPPORTS.isTV) return
    tvRelayBusy = true
    try {
      if (next) {
        const relayToken = await deriveWolRelayToken(clientToken || settings.value?.remoteServer?.token)
        const res = await ANDROID.startWolRelay?.({ port: 8790, token: relayToken, mac: clientMac || settings.value?.remoteServer?.mac })
        if (res?.ok) {
          chosenTvWolRelay = true
          toast.success('TV Wake-on-LAN relay started')
        } else {
          chosenTvWolRelay = false
          toast.error('Could not start TV WoL relay', { description: res?.error || 'Pair with your PC first.' })
        }
      } else {
        await ANDROID.stopWolRelay?.()
        chosenTvWolRelay = false
      }
    } finally {
      tvRelayBusy = false
    }
  }

  function applyAndClose (action) {
    if (kit) {
      kit.onAction?.(currentSnapshot(action))
      return
    }
    open = false
    if (preview) {
      if (initialDomTheme) document.documentElement.setAttribute('data-theme', initialDomTheme)
      onClose?.()
      return
    }
    if (action !== 'save') {
      if (initialDomTheme) document.documentElement.setAttribute('data-theme', initialDomTheme)
      if (isRelaunch) {
        isRelaunch = false
        return
      }
    }

    const isBasicMode = modeSupportsBasicAuth(clientMode)
    const remoteServerPatch = advancedExpanded && action === 'save'
      ? {
          ...(clientUrl ? { url: normalizeServerUrl(clientUrl) || clientUrl } : {}),
          ...(clientFallbackUrl ? { fallbackUrl: normalizeServerUrl(clientFallbackUrl) || clientFallbackUrl } : {}),
          ...(clientMac ? { mac: clientMac } : {}),
          ...(clientDeviceName.trim() ? { deviceName: clientDeviceName.trim() } : {}),
          mode: clientMode,
          ...(isBasicMode && clientUrl ? { enabled: true, username: clientUsername.trim(), password: clientPassword } : {}),
          ...(clientToken ? { enabled: true, token: clientToken, ...(clientUserId ? { userId: clientUserId } : {}) } : {}),
          preferRemoteStream: chosenPreferRemoteStream,
          syncProfile: chosenSyncProfile,
          syncSettings: chosenSyncSettings,
          autoWakeOnOpen: chosenAutoWakeOnOpen,
          ...(SUPPORTS.isTV ? { tvWolRelay: chosenTvWolRelay } : {})
        }
      : undefined

    const { settingsPatch, seasonalPatch } = buildFirstLaunchPatch({
      action,
      autoGrab: chosenAutoGrab,
      downloadFolder: chosenFolder,
      titleLang: showTitleLangRow ? chosenTitleLang : undefined,
      audioLanguage: chosenAudioLang,
      subtitleLanguage: chosenSubLang,
      resolution: chosenResolution,
      chineseAnime: chosenChineseAnime,
      presetTheme: chosenTheme,
      clipRecorderEnabled: showClipRecorderRow ? chosenClipRecorder : undefined,
      ...(advancedExpanded
        ? {
            lanLibrarySync: chosenLanLibrarySync,
            remoteStreamQuality: chosenRemoteStreamQuality,
            remoteNotifyNewEpisodes: chosenRemoteNotifyNew,
            smartPrefetchOffline: chosenSmartPrefetch,
            smartPrefetchCount: chosenSmartPrefetchCount,
            offlineMaxGb: chosenOfflineMaxGb,
            remoteServerPatch
          }
        : {}),
      keepsDownloadRecords: KEEPS_DOWNLOAD_RECORDS,
      isAndroid: SUPPORTS.isAndroid,
      isTV: SUPPORTS.isTV,
      relaunch: isRelaunch
    })

    const { remoteServerPatch: rsPatch, ...topSettingsPatch } = settingsPatch
    const prevTheme = settings.value?.presetTheme
    const nextRemoteServer = rsPatch
      ? { ...DEFAULT_REMOTE_SERVER_SETTINGS, ...(settings.value?.remoteServer || {}), ...rsPatch }
      : settings.value?.remoteServer

    settings.value = {
      ...settings.value,
      ...topSettingsPatch,
      ...(rsPatch ? { remoteServer: nextRemoteServer } : {})
    }

    if (Object.keys(seasonalPatch).length) {
      updateSeasonalSettings(seasonalPatch)
    }
    if (action === 'save' && showStartupRow && typeof ELECTRON.setLoginItem === 'function') {
      ELECTRON.setLoginItem({
        openAtLogin: chosenOpenAtLogin,
        startMinimized: chosenOpenAtLogin ? chosenStartMinimized : false
      }).catch(() => {})
    }
    if (action === 'save' && showClipRecorderRow && chosenClipRecorder && !settings.value?.clipRecorderInstalled) {
      toast.message('Downloading Clip Maker add-on...', {
        description: 'Shiru will keep it updated automatically. You can turn it off anytime in Settings > Player.'
      })
      MPV.installClipEngine().then((res) => {
        if (res?.ok) {
          toast.success('Clip Maker ready', { description: 'Press R while watching to record MP4 clips or GIFs.' })
        } else if (!res?.cancelled) {
          toast.error('Could not download Clip Maker add-on', { description: res?.error || 'Try again from Settings > Player.' })
        }
      }).catch(() => {})
    }
    if (action === 'save' && topSettingsPatch.presetTheme) {
      themeSaved = true
      if (topSettingsPatch.presetTheme !== prevTheme || initialDomTheme !== topSettingsPatch.presetTheme) {
        setStyle()
      }
    }
    if (action === 'save' && isRelaunch) {
      toast.success('Setup preferences saved')
    } else if (action === 'save' && seasonalPatch.autoGrab) {
      toast.message('Automatic downloads on')
    }
    isRelaunch = false
  }

  function onKey (/** @type {KeyboardEvent} */ e) {
    if (!kit && open && e.key === 'Escape') {
      if (escapePopover()) {
        e.stopImmediatePropagation()
        return
      }
      e.stopImmediatePropagation()
      if (stepIndex > 0) prevStep()
      else if (isRelaunch) applyAndClose('skip')
    }
  }

  function focusFirst (node, enabled = true) {
    if (!enabled) return
    requestAnimationFrame(() => {
      if (node.isConnected) node.focus({ preventScroll: true })
    })
  }
</script>

<svelte:window on:keydown|capture={onKey} />

{#if open}
  <div class='setup-layer' class:is-kit={isKit} data-theme-preview={chosenTheme} use:portal={!isKit}>
    <div class='setup-scrim' aria-hidden='true' in:scrimFade|global={{ duration: isKit ? 0 : 180 }} out:scrimFade|global={{ duration: isKit ? 0 : 140 }}></div>
    <div class='setup-dialog' role='dialog' aria-modal='true' aria-label={isRelaunch ? 'Shiru Setup' : 'Welcome to Shiru'} in:modalPop|global={{ duration: isKit ? 0 : 210 }} out:modalPop|global={{ duration: isKit ? 0 : 150, out: true }}>
      <aside class='setup-rail'>
        <div class='setup-brand'>
          <img class='setup-icon' src='./icon_filled.png' alt='' draggable='false' />
          <div class='setup-brand-text'>
            <h2 class='setup-title'>{isRelaunch ? 'Shiru Setup' : 'Welcome to Shiru'}</h2>
          </div>
        </div>

        <nav class='setup-steps' aria-label='Setup steps'>
          {#each steps as step, i (step.id)}
            {#if step.advanced && !steps[i - 1]?.advanced}
              <div class='setup-steps-divider'>Advanced setup</div>
            {/if}
            <button data-focus-tier='flat'
              type='button'
              class='setup-step-btn'
              class:active={i === stepIndex}
              class:done={i < stepIndex}
              class:is-advanced={!!step.advanced}
              aria-current={i === stepIndex ? 'step' : undefined}
              disabled={pickingFolder}
              on:click={() => goToStep(i)}
            >
              <span class='setup-step-badge' aria-hidden='true'>
                {#if i < stepIndex}
                  <Check size='1.3rem' strokeWidth={2.8} />
                {:else}
                  {i + 1}
                {/if}
              </span>
              <span class='setup-step-meta'>
                <span class='setup-step-name'>{step.label}</span>
                <span class='setup-step-rail-sub'>{step.railSub}</span>
              </span>
            </button>
          {/each}
        </nav>

        <div class='setup-rail-foot'>
          <span class='setup-hint'>Re-launch anytime from Settings &gt; App.</span>
        </div>
      </aside>

      <div class='setup-main'>
        <div class='setup-step-head'>
          <div class='setup-step-kicker-row'>
            <span class='setup-step-kicker'>Step {stepIndex + 1} of {steps.length}</span>
            <div class='setup-progress-track' aria-hidden='true'>
              <div class='setup-progress-fill' style='width: {progressPct}%;'></div>
            </div>
          </div>
          <h3 class='setup-step-title'>{currentStep.title}</h3>
          {#if currentStep.subtitle}
            <p class='setup-step-sub'>{currentStep.subtitle}</p>
          {/if}
        </div>

        <div class='setup-step-body' bind:this={stepBodyEl}>
          {#if currentStep.id === 'viewing'}
            <div class='setup-grid'>
              {#if showTitleLangRow}
                <div class='setup-tile'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Title language</div>
                  </div>
                  <div class='setup-seg setup-seg-fill' role='radiogroup' aria-label='Title language'>
                    <button data-focus-tier='pill'
                      type='button'
                      role='radio'
                      aria-checked={chosenTitleLang === 'romaji'}
                      class='seg-opt'
                      class:active={chosenTitleLang === 'romaji'}
                      on:click={() => { chosenTitleLang = 'romaji'; kit?.onAction?.(currentSnapshot('titleLang')) }}
                    >Romaji</button>
                    <button data-focus-tier='pill'
                      type='button'
                      role='radio'
                      aria-checked={chosenTitleLang === 'english'}
                      class='seg-opt'
                      class:active={chosenTitleLang === 'english'}
                      on:click={() => { chosenTitleLang = 'english'; kit?.onAction?.(currentSnapshot('titleLang')) }}
                    >English</button>
                  </div>
                </div>
              {/if}

              <div class='setup-tile'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Preferred audio</div>
                </div>
                <div class='setup-seg setup-seg-fill' role='radiogroup' aria-label='Preferred audio'>
                  <button data-focus-tier='pill'
                    type='button'
                    role='radio'
                    aria-checked={chosenAudioLang === 'jpn'}
                    class='seg-opt'
                    class:active={chosenAudioLang === 'jpn'}
                    on:click={() => { chosenAudioLang = 'jpn'; kit?.onAction?.(currentSnapshot('audioLanguage')) }}
                  >Japanese</button>
                  <button data-focus-tier='pill'
                    type='button'
                    role='radio'
                    aria-checked={chosenAudioLang === 'eng'}
                    class='seg-opt'
                    class:active={chosenAudioLang === 'eng'}
                    on:click={() => { chosenAudioLang = 'eng'; kit?.onAction?.(currentSnapshot('audioLanguage')) }}
                  >English</button>
                </div>
              </div>

              <div class='setup-tile'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Subtitle language</div>
                </div>
                <div class='setup-select-wrap'>
                  <SelectMenu
                    variant='control'
                    class='bg-dark w-full'
                    label='Subtitle language'
                    options={SUBTITLE_LANGUAGE_OPTIONS}
                    bind:value={chosenSubLang}
                    on:change={() => kit?.onAction?.(currentSnapshot('subtitleLanguage'))}
                  />
                </div>
              </div>

              <div class='setup-tile' class:setup-tile-span={!showTitleLangRow}>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Preferred resolution</div>
                </div>
                <div class='setup-seg setup-seg-fill' role='radiogroup' aria-label='Preferred resolution'>
                  {#each RESOLUTION_OPTIONS as opt (opt.value)}
                    <button data-focus-tier='pill'
                      type='button'
                      role='radio'
                      aria-checked={chosenResolution === opt.value}
                      class='seg-opt seg-opt-compact'
                      class:active={chosenResolution === opt.value}
                      on:click={() => { chosenResolution = opt.value; kit?.onAction?.(currentSnapshot('resolution')) }}
                    >{opt.label}</button>
                  {/each}
                </div>
              </div>

              <div class='setup-tile setup-tile-span'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Chinese anime</div>
                  <div class='setup-row-desc'>Popular only hides mass-produced 3D CGI and niche Chinese shows from the home screen while keeping hits like Link Click, To Be Hero X, and False Memory.</div>
                </div>
                <div class='setup-seg setup-seg-fill' role='radiogroup' aria-label='Chinese anime'>
                  {#each CHINESE_ANIME_OPTIONS as opt (opt.value)}
                    <button data-focus-tier='pill'
                      type='button'
                      role='radio'
                      aria-checked={chosenChineseAnime === opt.value}
                      class='seg-opt seg-opt-compact'
                      class:active={chosenChineseAnime === opt.value}
                      on:click={() => { chosenChineseAnime = opt.value; kit?.onAction?.(currentSnapshot('chineseAnime')) }}
                    >{opt.label}</button>
                  {/each}
                </div>
              </div>
            </div>
          {:else if currentStep.id === 'downloads'}
            <div class='setup-stack'>
              {#if showFolderRow}
                <div class='setup-card-row'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Download folder</div>
                    {#if chosenFolder}
                      <div class='setup-path'>{chosenFolder}</div>
                    {:else}
                      <div class='setup-row-desc'>
                        Using the temporary folder{#if tempFolderPath}&nbsp;(<span class='setup-path-inline'>{tempFolderPath}</span>){/if}. Your system may clear files here.
                      </div>
                    {/if}
                  </div>
                  <button data-focus-tier='pill'
                    type='button'
                    class='setup-folder-btn'
                    disabled={pickingFolder}
                    on:click={chooseFolder}
                  >
                    <FolderOpen size='1.45rem' />
                    <span>{chosenFolder ? 'Change…' : 'Choose folder…'}</span>
                  </button>
                </div>
              {/if}

              {#if showAutoGrabRow}
                <div class='setup-card-row'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Automatic downloads</div>
                    <div class='setup-row-desc'>Automatically grab new episodes for shows on your Watching list.</div>
                  </div>
                  <div class='setup-seg' role='radiogroup' aria-label='Automatic downloads'>
                    <button data-focus-tier='pill'
                      type='button'
                      role='radio'
                      aria-checked={!chosenAutoGrab}
                      class='seg-opt'
                      class:active={!chosenAutoGrab}
                      on:click={() => setAutoGrab(false)}
                    >Off</button>
                    <button data-focus-tier='pill'
                      type='button'
                      role='radio'
                      aria-checked={chosenAutoGrab}
                      class='seg-opt'
                      class:active={chosenAutoGrab}
                      on:click={() => setAutoGrab(true)}
                    >On</button>
                  </div>
                </div>
              {/if}
            </div>
          {:else if currentStep.id === 'extras'}
            <div class='setup-stack'>
              <div class='setup-card-row'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Theme</div>
                </div>
                <div class='setup-seg' role='radiogroup' aria-label='Theme'>
                  <button data-focus-tier='pill'
                    type='button'
                    role='radio'
                    aria-checked={chosenTheme === 'default-dark'}
                    class='seg-opt seg-opt-theme'
                    class:active={chosenTheme === 'default-dark'}
                    on:click={() => selectTheme('default-dark')}
                  >
                    <span class='theme-dot theme-dot-dark' aria-hidden='true'></span>
                    <span>Dark</span>
                  </button>
                  <button data-focus-tier='pill'
                    type='button'
                    role='radio'
                    aria-checked={chosenTheme === 'default-amoled'}
                    class='seg-opt seg-opt-theme'
                    class:active={chosenTheme === 'default-amoled'}
                    on:click={() => selectTheme('default-amoled')}
                  >
                    <span class='theme-dot theme-dot-amoled' aria-hidden='true'></span>
                    <span>AMOLED</span>
                  </button>
                </div>
              </div>

              {#if showStartupRow}
                <div class='setup-card-group'>
                  <div class='setup-card-group-row'>
                    <div class='setup-row-text'>
                      <div class='setup-row-title'>Launch on system startup</div>
                      <div class='setup-row-desc'>Start Shiru when you sign in so your TV and phone can always stream from this PC.</div>
                    </div>
                    <div class='setup-seg' role='radiogroup' aria-label='Launch on system startup'>
                      <button data-focus-tier='pill'
                        type='button'
                        role='radio'
                        aria-checked={!chosenOpenAtLogin}
                        class='seg-opt'
                        class:active={!chosenOpenAtLogin}
                        on:click={() => setOpenAtLogin(false)}
                      >Off</button>
                      <button data-focus-tier='pill'
                        type='button'
                        role='radio'
                        aria-checked={chosenOpenAtLogin}
                        class='seg-opt'
                        class:active={chosenOpenAtLogin}
                        on:click={() => setOpenAtLogin(true)}
                      >On</button>
                    </div>
                  </div>

                  {#if chosenOpenAtLogin}
                    <div class='setup-card-group-row setup-subrow'>
                      <div class='setup-row-text'>
                        <div class='setup-row-title'>Start minimized to system tray</div>
                      </div>
                      <div class='setup-seg' role='radiogroup' aria-label='Start minimized to system tray'>
                        <button data-focus-tier='pill'
                          type='button'
                          role='radio'
                          aria-checked={!chosenStartMinimized}
                          class='seg-opt'
                          class:active={!chosenStartMinimized}
                          on:click={() => setStartMinimized(false)}
                        >Off</button>
                        <button data-focus-tier='pill'
                          type='button'
                          role='radio'
                          aria-checked={chosenStartMinimized}
                          class='seg-opt'
                          class:active={chosenStartMinimized}
                          on:click={() => setStartMinimized(true)}
                        >On</button>
                      </div>
                    </div>
                  {/if}
                </div>
              {/if}

              {#if showClipRecorderRow}
                <div class='setup-card-row'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Record anime clips &amp; GIFs</div>
                    <div class='setup-row-desc'>Save MP4 clips and GIFs from the player. Automatically installs and updates the ~45 MB Clip Maker add-on while enabled.</div>
                  </div>
                  <div class='setup-seg' role='radiogroup' aria-label='Record anime clips and GIFs'>
                    <button data-focus-tier='pill'
                      type='button'
                      role='radio'
                      aria-checked={!chosenClipRecorder}
                      class='seg-opt'
                      class:active={!chosenClipRecorder}
                      on:click={() => setClipRecorder(false)}
                    >Off</button>
                    <button data-focus-tier='pill'
                      type='button'
                      role='radio'
                      aria-checked={chosenClipRecorder}
                      class='seg-opt'
                      class:active={chosenClipRecorder}
                      on:click={() => setClipRecorder(true)}
                    >On</button>
                  </div>
                </div>
              {/if}
            </div>
          {:else if currentStep.id === 'advanced_gate'}
            <div class='setup-stack'>
              <div class='setup-choice-grid' role='radiogroup' aria-label='Configure advanced home media server settings'>
                <button data-focus-tier='none'
                  type='button'
                  role='radio'
                  aria-checked={!advancedExpanded}
                  class='setup-choice-card'
                  class:active={!advancedExpanded}
                  on:click={() => setAdvancedExpanded(false)}
                >
                  <div class='setup-choice-head'>
                    <SlidersHorizontal size='1.7rem' />
                    <span class='setup-choice-title'>Keep it simple</span>
                  </div>
                  <div class='setup-choice-desc'>Use Shiru on this device only.</div>
                </button>
                <button data-focus-tier='none'
                  type='button'
                  role='radio'
                  aria-checked={advancedExpanded}
                  class='setup-choice-card'
                  class:active={advancedExpanded}
                  on:click={() => setAdvancedExpanded(true)}
                >
                  <div class='setup-choice-head'>
                    <Server size='1.7rem' />
                    <span class='setup-choice-title'>Configure advanced setup</span>
                  </div>
                  <div class='setup-choice-desc'>
                    {supportsHost
                      ? 'Host a home media server, pair phones or TVs, sync settings, and configure Wake-on-LAN.'
                      : 'Connect a home media server, sync paired settings, and configure offline streaming.'}
                  </div>
                </button>
              </div>
            </div>
          {:else if currentStep.id === 'host_server'}
            <div class='setup-stack'>
              <div class='setup-card-group'>
                <div class='setup-card-group-row'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Share library with TV &amp; phone</div>
                    <div class='setup-row-desc'>Let your TV, phone, or browser stream episodes saved on this PC and send new downloads here.</div>
                  </div>
                  <div class='setup-seg' role='radiogroup' aria-label='Share library with TV and phone'>
                    <button data-focus-tier='pill'
                      type='button'
                      role='radio'
                      aria-checked={!host?.config?.enabled}
                      class='seg-opt'
                      class:active={!host?.config?.enabled}
                      disabled={hostBusy}
                      on:click={() => toggleHost(false)}
                    >Off</button>
                    <button data-focus-tier='pill'
                      type='button'
                      role='radio'
                      aria-checked={!!host?.config?.enabled}
                      class='seg-opt'
                      class:active={!!host?.config?.enabled}
                      disabled={hostBusy}
                      on:click={() => toggleHost(true)}
                    >On</button>
                  </div>
                </div>

                {#if host?.config?.enabled}
                  <div class='setup-card-group-row setup-subrow'>
                    <div class='setup-row-text'>
                      <div class='setup-row-title'>Network access</div>
                      <div class='setup-row-desc'>Home network allows Wi-Fi / LAN discovery; Tailscale works away from home.</div>
                    </div>
                    <div class='setup-inline-control'>
                      <SelectMenu
                        variant='control'
                        class='bg-dark w-full'
                        label='Network access'
                        options={EXPOSE_OPTIONS}
                        bind:value={hostExpose}
                        on:change={applyHostConfig}
                      />
                    </div>
                  </div>

                  <div class='setup-card-group-row setup-subrow'>
                    <div class='setup-row-text'>
                      <div class='setup-row-title'>Server name &amp; port</div>
                    </div>
                    <div class='setup-inline-inputs'>
                      <input
                        type='text'
                        class='setup-input setup-input-name'
                        placeholder='Shiru PC'
                        bind:value={hostName}
                        on:blur={applyHostConfig}
                      />
                      <ClampedNumber
                        bind:bindTo={hostPort}
                        min={1024}
                        max={65535}
                        class='form-control text-right bg-dark setup-port-input'
                      />
                      <button data-focus-tier='pill' type='button' class='setup-folder-btn' disabled={hostBusy} on:click={applyHostConfig}>Apply</button>
                    </div>
                  </div>

                  <div class='setup-card-group-row setup-subrow'>
                    <div class='setup-row-text'>
                      <div class='setup-row-title'>Allow paired devices to delete episodes</div>
                      <div class='setup-row-desc'>Let your TV or phone clean up watched episode files stored on this PC.</div>
                    </div>
                    <div class='setup-seg' role='radiogroup' aria-label='Allow paired devices to delete episodes'>
                      <button data-focus-tier='pill' type='button' role='radio' aria-checked={!hostAllowDelete} class='seg-opt' class:active={!hostAllowDelete} disabled={hostBusy} on:click={() => toggleAllowDelete(false)}>Off</button>
                      <button data-focus-tier='pill' type='button' role='radio' aria-checked={hostAllowDelete} class='seg-opt' class:active={hostAllowDelete} disabled={hostBusy} on:click={() => toggleAllowDelete(true)}>On</button>
                    </div>
                  </div>
                {/if}
              </div>

              {#if host?.config?.enabled && (host.lanUrl || host.tailscaleUrl || host.localUrl)}
                <div class='setup-card-row'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Server address {host.running ? '(Running)' : '(Starting…)'}</div>
                    <div class='setup-addr-list'>
                      {#if host.lanUrl}
                        <div class='setup-addr-row'>
                          <span class='setup-pill'>LAN</span>
                          <code class='setup-code'>{host.lanUrl}</code>
                          <button type='button' class='setup-mini-btn' on:click={() => markCopied('lan', host.lanUrl, 'LAN address')}>
                            {#if copiedKey === 'lan'}<Check size='1.3rem' />{:else}<Copy size='1.3rem' />{/if}
                          </button>
                        </div>
                      {/if}
                      {#if host.tailscaleUrl && (host.tailscaleAttached || host.exposeMode === 'lan')}
                        <div class='setup-addr-row'>
                          <span class='setup-pill'>Tailscale</span>
                          <code class='setup-code'>{host.tailscaleUrl}</code>
                          <button type='button' class='setup-mini-btn' on:click={() => markCopied('ts', host.tailscaleUrl, 'Tailscale address')}>
                            {#if copiedKey === 'ts'}<Check size='1.3rem' />{:else}<Copy size='1.3rem' />{/if}
                          </button>
                        </div>
                      {/if}
                    </div>
                  </div>
                </div>
              {/if}
            </div>
          {:else if currentStep.id === 'pair_devices'}
            <div class='setup-stack'>
              <div class='setup-card-group'>
                <div class='setup-card-group-row'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Pair a phone or TV to this PC</div>
                    <div class='setup-row-desc'>
                      {#if host?.running}
                        Generate a one-time 6-digit code and QR code. {onlineDeviceCount ? `${onlineDeviceCount} device${onlineDeviceCount === 1 ? '' : 's'} currently connected.` : 'No devices connected yet.'}
                      {:else}
                        Enable "Share library with TV &amp; phone" on the Media server step first to pair devices to this PC.
                      {/if}
                    </div>
                  </div>
                  <button data-focus-tier='pill' type='button' class='setup-folder-btn' disabled={hostBusy || !host?.running} on:click={showNewPairingCode}>
                    <Tv size='1.45rem' />
                    <span>{formattedPairingCode ? 'New code' : 'Show pairing code'}</span>
                  </button>
                </div>

                {#if formattedPairingCode}
                  <div class='setup-card-group-row setup-subrow setup-pair-display'>
                    {#if pairingQrSrc}
                      <img src={pairingQrSrc} alt='QR code to pair Shiru' class='setup-qr-img' />
                    {/if}
                    <div class='setup-row-text'>
                      <div class='setup-code-row'>
                        <span class='setup-pair-code'>{formattedPairingCode}</span>
                        <span class='setup-row-desc'>Expires in {Math.floor(pairRemainingSec / 60)}:{String(pairRemainingSec % 60).padStart(2, '0')}</span>
                      </div>
                      <div class='setup-row-desc'>Scan with Shiru on your phone, or type this 6-digit code on your Android TV.</div>
                      {#if pairingUri}
                        <button data-focus-tier='pill' type='button' class='setup-folder-btn mt-8' on:click={() => markCopied('pairUri', pairingUri, 'pairing link')}>
                          {#if copiedKey === 'pairUri'}<Check size='1.4rem' />{:else}<Copy size='1.4rem' />{/if}
                          <span>Copy pairing link</span>
                        </button>
                      {/if}
                    </div>
                  </div>
                {/if}
              </div>

              <div class='setup-card-group'>
                <div class='setup-card-group-row'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Connect to another media server or NAS</div>
                    <div class='setup-row-desc'>
                      {clientToken || (modeSupportsBasicAuth(clientMode) && clientUrl.trim()) ? `Configured for ${clientUrl || 'remote server'}.` : 'Optional: connect this PC to another Shiru PC, Jellyfin, Emby, Plex, or WebDAV server.'}
                    </div>
                  </div>
                  <button data-focus-tier='pill' type='button' class='setup-folder-btn' on:click={() => { showConnectOtherOnPc = !showConnectOtherOnPc }}>
                    <Link2 size='1.4rem' />
                    <span>{showConnectOtherOnPc ? 'Hide' : (clientToken || (modeSupportsBasicAuth(clientMode) && clientUrl.trim()) ? 'Manage' : 'Add server')}</span>
                  </button>
                </div>

                {#if showConnectOtherOnPc}
                  <div class='setup-card-group-row setup-subrow setup-connect-panel'>
                    <div class='setup-connect-actions'>
                      <button data-focus-tier='pill' type='button' class='setup-folder-btn' disabled={discoveringBusy} on:click={handleDiscover}>
                        <Wifi size='1.45rem' />
                        <span>{discoveringBusy ? 'Searching…' : 'Discover on Wi-Fi'}</span>
                      </button>
                      <div class='setup-inline-control'>
                        <SelectMenu
                          variant='control'
                          class='bg-dark w-full'
                          label='Server type'
                          options={SERVER_MODE_OPTIONS}
                          bind:value={clientMode}
                        />
                      </div>
                      {#if discoveredServers.length}
                        <div class='setup-discovered-list'>
                          {#each discoveredServers as srv (srv.url)}
                            <button type='button' class='setup-disc-chip' on:click={() => pickDiscoveredServer(srv)}>
                              <span>{srv.serverName || srv.url}</span>
                            </button>
                          {/each}
                        </div>
                      {/if}
                    </div>
                    <div class='setup-connect-fields'>
                      <input type='url' class='setup-input' placeholder={clientMode === 'jellyfin' || clientMode === 'emby' ? 'http://192.168.1.50:8096' : clientMode === 'plex' ? 'http://192.168.1.50:32400' : clientMode === 'webdav' ? 'http://192.168.1.50:5005/anime' : 'http://192.168.1.50:8789'} bind:value={clientUrl} />
                      <button data-focus-tier='pill' type='button' class='setup-folder-btn' disabled={detectingServerBusy || !clientUrl.trim()} on:click={handleAutoDetectServer}>
                        <span>{detectingServerBusy ? 'Detecting…' : 'Auto-detect'}</span>
                      </button>
                      {#if clientMode === 'pc'}
                        <input type='text' class='setup-input setup-input-code' placeholder='6-digit code' inputmode='numeric' maxlength='7' bind:value={pairingCodeInput} />
                        <button data-focus-tier='pill' type='button' class='setup-folder-btn' disabled={pairingBusy || !clientUrl || !pairingCodeInput.trim()} on:click={handlePairServer}>
                          <span>{pairingBusy ? 'Pairing…' : 'Pair'}</span>
                        </button>
                      {:else if clientMode === 'jellyfin' || clientMode === 'emby'}
                        <input type='text' class='setup-input' placeholder='Username' bind:value={clientUsername} />
                        <input type='password' class='setup-input' placeholder='Password' bind:value={clientPassword} />
                        <button data-focus-tier='pill' type='button' class='setup-folder-btn' disabled={signingInServerBusy || !clientUrl || !clientUsername.trim()} on:click={handleWizardJellyfinSignIn}>
                          <span>{signingInServerBusy ? 'Signing in…' : 'Sign in'}</span>
                        </button>
                      {:else if modeSupportsBasicAuth(clientMode)}
                        <input type='text' class='setup-input' placeholder='Username (optional)' bind:value={clientUsername} />
                        <input type='password' class='setup-input' placeholder='Password (optional)' bind:value={clientPassword} />
                      {:else}
                        <input type='password' class='setup-input' placeholder={clientMode === 'plex' ? 'X-Plex-Token' : 'Access token'} bind:value={clientToken} />
                      {/if}
                      {#if clientToken || (modeSupportsBasicAuth(clientMode) && clientUrl.trim())}
                        <button data-focus-tier='pill' type='button' class='setup-folder-btn' disabled={testingBusy} on:click={handleTestServer}>
                          <RefreshCw size='1.35rem' />
                          <span>{testingBusy ? 'Testing…' : 'Test connection'}</span>
                        </button>
                      {/if}
                    </div>
                  </div>
                {/if}
              </div>
            </div>
          {:else if currentStep.id === 'sync_wake'}
            <div class='setup-stack'>
              <div class='setup-card-row'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Sync settings across paired devices</div>
                  <div class='setup-row-desc'>Keep viewing languages, quality, player preferences, and theme synced across every paired device that enables this. Local folders and passwords never sync.</div>
                </div>
                <div class='setup-seg' role='radiogroup' aria-label='Sync settings across paired devices'>
                  <button data-focus-tier='pill' type='button' role='radio' aria-checked={!chosenSyncSettings} class='seg-opt' class:active={!chosenSyncSettings} on:click={() => { chosenSyncSettings = false }}>Off</button>
                  <button data-focus-tier='pill' type='button' role='radio' aria-checked={chosenSyncSettings} class='seg-opt' class:active={chosenSyncSettings} on:click={() => { chosenSyncSettings = true }}>On</button>
                </div>
              </div>

              <div class='setup-card-row'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Sync library &amp; watch progress</div>
                  <div class='setup-row-desc'>Keep offline library lists, episode progress timestamps, and notes synced with paired devices.</div>
                </div>
                <div class='setup-seg' role='radiogroup' aria-label='Sync library and watch progress'>
                  <button data-focus-tier='pill' type='button' role='radio' aria-checked={!chosenSyncProfile} class='seg-opt' class:active={!chosenSyncProfile} on:click={() => { chosenSyncProfile = false }}>Off</button>
                  <button data-focus-tier='pill' type='button' role='radio' aria-checked={chosenSyncProfile} class='seg-opt' class:active={chosenSyncProfile} on:click={() => { chosenSyncProfile = true }}>On</button>
                </div>
              </div>

              <div class='setup-card-row'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Local network library sync</div>
                  <div class='setup-row-desc'>Automatically sync your on-device library and progress with other Shiru devices on the same Wi-Fi without manual pairing.</div>
                </div>
                <div class='setup-seg' role='radiogroup' aria-label='Local network library sync'>
                  <button data-focus-tier='pill' type='button' role='radio' aria-checked={!chosenLanLibrarySync} class='seg-opt' class:active={!chosenLanLibrarySync} on:click={() => { chosenLanLibrarySync = false }}>Off</button>
                  <button data-focus-tier='pill' type='button' role='radio' aria-checked={chosenLanLibrarySync} class='seg-opt' class:active={chosenLanLibrarySync} on:click={() => { chosenLanLibrarySync = true }}>On</button>
                </div>
              </div>

              <div class='setup-card-group'>
                <div class='setup-card-group-row'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Wake-on-LAN &amp; server power</div>
                    <div class='setup-row-desc'>
                      {#if wolStatus?.osReady}
                        OS is ready for Wake-on-LAN{wolStatus.mac ? ` (${wolStatus.mac})` : ''}. Keep BIOS Wake on PCI-E enabled.
                      {:else}
                        Configure Wake-on-LAN once so your phone or TV can wake this PC from sleep whenever you open Shiru.
                      {/if}
                    </div>
                  </div>
                  <div class='setup-inline-actions'>
                    {#if wolStatus?.canAutoConfigure && !wolStatus?.osReady}
                      <button data-focus-tier='pill' type='button' class='setup-folder-btn' disabled={wolBusy} on:click={handleAutoConfigureWol}>
                        <Wrench size='1.4rem' />
                        <span>{wolBusy ? 'Configuring…' : 'Auto-configure WoL'}</span>
                      </button>
                    {/if}
                    <button data-focus-tier='pill' type='button' class='setup-folder-btn' on:click={() => openPcHelper('power-settings')}>
                      <span>Power settings</span>
                    </button>
                    {#if !host?.tailscaleIp}
                      <button data-focus-tier='pill' type='button' class='setup-folder-btn' on:click={() => openPcHelper('tailscale')}>
                        <span>Install Tailscale</span>
                      </button>
                    {/if}
                  </div>
                </div>
              </div>
            </div>
          {:else if currentStep.id === 'connect_server'}
            <div class='setup-stack'>
              <div class='setup-card-group'>
                <div class='setup-card-group-row setup-quick-row'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Find your home media server</div>
                  </div>
                  <div class='setup-quick-actions'>
                    <button data-focus-tier='pill' type='button' class='setup-folder-btn setup-quick-btn' disabled={discoveringBusy} on:click={handleDiscover}>
                      <Wifi size='1.45rem' />
                      <span>{discoveringBusy ? 'Searching…' : 'Discover on Wi-Fi'}</span>
                    </button>
                    {#if SUPPORTS.isAndroid && !SUPPORTS.isTV && typeof ANDROID.scanQrCode === 'function'}
                      <button data-focus-tier='pill' type='button' class='setup-folder-btn setup-quick-btn' disabled={scanningQrBusy} on:click={handleScanQr}>
                        <QrCode size='1.45rem' />
                        <span>{scanningQrBusy ? 'Scanning…' : 'Scan QR'}</span>
                      </button>
                    {/if}
                  </div>
                </div>

                {#if discoveredServers.length}
                  <div class='setup-card-group-row setup-subrow'>
                    <div class='setup-discovered-list'>
                      {#each discoveredServers as srv (srv.url)}
                        <button type='button' class='setup-disc-chip' class:active={clientUrl === srv.url} on:click={() => pickDiscoveredServer(srv)}>
                          <span>{srv.serverName || srv.url}</span>
                        </button>
                      {/each}
                    </div>
                  </div>
                {/if}
              </div>

              <div class='setup-card-group'>
                <div class='setup-card-group-row'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Server type</div>
                  </div>
                  <div class='setup-inline-control'>
                    <SelectMenu
                      variant='control'
                      class='bg-dark w-full'
                      label='Server type'
                      options={SERVER_MODE_OPTIONS}
                      bind:value={clientMode}
                    />
                  </div>
                </div>

                <div class='setup-card-group-row setup-subrow setup-connect-panel'>
                  <div class='setup-connect-group'>
                    <span class='setup-field-label'>Server address</span>
                    <div class='setup-connect-pair'>
                      <input type='url' class='setup-input' placeholder={clientMode === 'jellyfin' || clientMode === 'emby' ? 'http://192.168.1.50:8096' : clientMode === 'plex' ? 'http://192.168.1.50:32400' : clientMode === 'webdav' ? 'http://192.168.1.50:5005/anime' : 'http://192.168.1.50:8789'} bind:value={clientUrl} />
                      <button data-focus-tier='pill' type='button' class='setup-folder-btn setup-connect-btn' disabled={detectingServerBusy || !clientUrl.trim()} on:click={handleAutoDetectServer}>
                        <span>{detectingServerBusy ? 'Detecting…' : 'Auto-detect'}</span>
                      </button>
                    </div>
                  </div>

                  {#if clientMode === 'pc'}
                    <div class='setup-connect-group'>
                      <span class='setup-field-label'>Pairing code</span>
                      <div class='setup-connect-pair'>
                        <input type='text' class='setup-input setup-input-code' placeholder='6-digit code' inputmode='numeric' maxlength='7' bind:value={pairingCodeInput} />
                        <button data-focus-tier='pill' type='button' class='setup-folder-btn setup-connect-btn' disabled={pairingBusy || !clientUrl || !pairingCodeInput.trim()} on:click={handlePairServer}>
                          <span>{pairingBusy ? 'Pairing…' : 'Pair'}</span>
                        </button>
                      </div>
                    </div>
                  {:else if clientMode === 'jellyfin' || clientMode === 'emby'}
                    <div class='setup-connect-group'>
                      <span class='setup-field-label'>Account</span>
                      <div class='setup-connect-creds'>
                        <input type='text' class='setup-input' placeholder='Username' bind:value={clientUsername} />
                        <input type='password' class='setup-input' placeholder='Password' bind:value={clientPassword} />
                        <button data-focus-tier='pill' type='button' class='setup-folder-btn setup-connect-btn' disabled={signingInServerBusy || !clientUrl || !clientUsername.trim()} on:click={handleWizardJellyfinSignIn}>
                          <span>{signingInServerBusy ? 'Signing in…' : 'Sign in'}</span>
                        </button>
                      </div>
                    </div>
                  {:else if modeSupportsBasicAuth(clientMode)}
                    <div class='setup-connect-group'>
                      <span class='setup-field-label'>Credentials</span>
                      <div class='setup-connect-creds'>
                        <input type='text' class='setup-input' placeholder='Username (optional)' bind:value={clientUsername} />
                        <input type='password' class='setup-input' placeholder='Password (optional)' bind:value={clientPassword} />
                      </div>
                    </div>
                  {:else}
                    <div class='setup-connect-group'>
                      <span class='setup-field-label'>{clientMode === 'plex' ? 'Plex token' : 'Access token'}</span>
                      <input type='password' class='setup-input setup-input-full' placeholder={clientMode === 'plex' ? 'X-Plex-Token' : 'Access token'} bind:value={clientToken} />
                    </div>
                  {/if}

                  <div class='setup-connect-status'>
                    <span class='setup-row-desc setup-connect-msg'>
                      {#if clientToken || (modeSupportsBasicAuth(clientMode) && clientUrl.trim())}
                        {clientState?.connected ? `Connected to ${clientState.serverName || 'server'}.` : 'Ready to connect.'}
                      {:else if clientMode === 'pc'}
                        Enter the 6-digit pairing code shown on your PC or server.
                      {:else if clientMode === 'jellyfin' || clientMode === 'emby'}
                        Sign in above to save a token automatically, or paste an API key later in Settings.
                      {/if}
                    </span>
                    {#if clientToken || (modeSupportsBasicAuth(clientMode) && clientUrl.trim())}
                      <button data-focus-tier='pill' type='button' class='setup-folder-btn setup-test-btn' disabled={testingBusy} on:click={handleTestServer}>
                        <RefreshCw size='1.35rem' />
                        <span>{testingBusy ? 'Testing…' : 'Test connection'}</span>
                      </button>
                    {/if}
                  </div>
                </div>
              </div>
            </div>
          {:else if currentStep.id === 'sync_stream'}
            <div class='setup-stack'>
              <div class='setup-card-row'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Sync settings across paired devices</div>
                  <div class='setup-row-desc'>Keep viewing languages, quality, player preferences, and theme synced with your paired server and devices.</div>
                </div>
                <div class='setup-seg' role='radiogroup' aria-label='Sync settings across paired devices'>
                  <button data-focus-tier='pill' type='button' role='radio' aria-checked={!chosenSyncSettings} class='seg-opt' class:active={!chosenSyncSettings} on:click={() => { chosenSyncSettings = false }}>Off</button>
                  <button data-focus-tier='pill' type='button' role='radio' aria-checked={chosenSyncSettings} class='seg-opt' class:active={chosenSyncSettings} on:click={() => { chosenSyncSettings = true }}>On</button>
                </div>
              </div>

              <div class='setup-card-row'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Sync library &amp; watch progress</div>
                  <div class='setup-row-desc'>Keep your offline library, episode progress, and notes synced with your paired server.</div>
                </div>
                <div class='setup-seg' role='radiogroup' aria-label='Sync library and watch progress'>
                  <button data-focus-tier='pill' type='button' role='radio' aria-checked={!chosenSyncProfile} class='seg-opt' class:active={!chosenSyncProfile} on:click={() => { chosenSyncProfile = false }}>Off</button>
                  <button data-focus-tier='pill' type='button' role='radio' aria-checked={chosenSyncProfile} class='seg-opt' class:active={chosenSyncProfile} on:click={() => { chosenSyncProfile = true }}>On</button>
                </div>
              </div>

              <div class='setup-card-row'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Local network library sync</div>
                  <div class='setup-row-desc'>Automatically sync your on-device library and progress with other Shiru devices on the same Wi-Fi without manual pairing.</div>
                </div>
                <div class='setup-seg' role='radiogroup' aria-label='Local network library sync'>
                  <button data-focus-tier='pill' type='button' role='radio' aria-checked={!chosenLanLibrarySync} class='seg-opt' class:active={!chosenLanLibrarySync} on:click={() => { chosenLanLibrarySync = false }}>Off</button>
                  <button data-focus-tier='pill' type='button' role='radio' aria-checked={chosenLanLibrarySync} class='seg-opt' class:active={chosenLanLibrarySync} on:click={() => { chosenLanLibrarySync = true }}>On</button>
                </div>
              </div>

              <div class='setup-card-row'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Stream saved episodes from server</div>
                  <div class='setup-row-desc'>Play episodes already saved on your PC or NAS instead of fetching from an external source.</div>
                </div>
                <div class='setup-seg' role='radiogroup' aria-label='Stream saved episodes from server'>
                  <button data-focus-tier='pill' type='button' role='radio' aria-checked={!chosenPreferRemoteStream} class='seg-opt' class:active={!chosenPreferRemoteStream} on:click={() => { chosenPreferRemoteStream = false }}>Off</button>
                  <button data-focus-tier='pill' type='button' role='radio' aria-checked={chosenPreferRemoteStream} class='seg-opt' class:active={chosenPreferRemoteStream} on:click={() => { chosenPreferRemoteStream = true }}>On</button>
                </div>
              </div>

              <div class='setup-card-row'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Remote stream quality</div>
                  <div class='setup-row-desc'>Auto uses direct play on Wi-Fi and 720p on mobile data when transcoding is available.</div>
                </div>
                <div class='setup-inline-control'>
                  <SelectMenu
                    variant='control'
                    class='bg-dark w-full'
                    label='Remote stream quality'
                    options={STREAM_QUALITY_OPTIONS}
                    bind:value={chosenRemoteStreamQuality}
                  />
                </div>
              </div>

              <div class='setup-card-row'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Auto-wake PC when opening Shiru</div>
                  <div class='setup-row-desc'>Send a Wake-on-LAN signal automatically if your PC is asleep when you open the app.</div>
                </div>
                <div class='setup-seg' role='radiogroup' aria-label='Auto-wake PC when opening Shiru'>
                  <button data-focus-tier='pill' type='button' role='radio' aria-checked={!chosenAutoWakeOnOpen} class='seg-opt' class:active={!chosenAutoWakeOnOpen} on:click={() => { chosenAutoWakeOnOpen = false }}>Off</button>
                  <button data-focus-tier='pill' type='button' role='radio' aria-checked={chosenAutoWakeOnOpen} class='seg-opt' class:active={chosenAutoWakeOnOpen} on:click={() => { chosenAutoWakeOnOpen = true }}>On</button>
                </div>
              </div>

              {#if SUPPORTS.isAndroid && !SUPPORTS.isTV}
                <div class='setup-card-group'>
                  <div class='setup-card-group-row'>
                    <div class='setup-row-text'>
                      <div class='setup-row-title'>Smart pre-fetch on Wi-Fi</div>
                      <div class='setup-row-desc'>Automatically cache upcoming episodes from your PC on home Wi-Fi for offline commutes.</div>
                    </div>
                    <div class='setup-seg' role='radiogroup' aria-label='Smart pre-fetch on Wi-Fi'>
                      <button data-focus-tier='pill' type='button' role='radio' aria-checked={!chosenSmartPrefetch} class='seg-opt' class:active={!chosenSmartPrefetch} on:click={() => { chosenSmartPrefetch = false }}>Off</button>
                      <button data-focus-tier='pill' type='button' role='radio' aria-checked={chosenSmartPrefetch} class='seg-opt' class:active={chosenSmartPrefetch} on:click={() => { chosenSmartPrefetch = true }}>On</button>
                    </div>
                  </div>
                  {#if chosenSmartPrefetch}
                    <div class='setup-card-group-row setup-subrow'>
                      <div class='setup-row-text'>
                        <div class='setup-row-title'>Episodes to keep cached</div>
                        <div class='setup-row-desc'>Storage cap: {chosenOfflineMaxGb} GB (oldest episodes prune automatically).</div>
                      </div>
                      <div class='setup-inline-control'>
                        <SelectMenu
                          variant='control'
                          class='bg-dark w-full'
                          label='Episodes to pre-fetch'
                          options={PREFETCH_COUNT_OPTIONS}
                          bind:value={chosenSmartPrefetchCount}
                        />
                      </div>
                    </div>
                  {/if}
                </div>
              {/if}

              {#if SUPPORTS.isTV}
                <div class='setup-card-row'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>TV Wake-on-LAN relay</div>
                    <div class='setup-row-desc'>Let this always-on TV relay remote wake requests over Tailscale to wake your PC when you are away from home.</div>
                  </div>
                  <div class='setup-seg' role='radiogroup' aria-label='TV Wake-on-LAN relay'>
                    <button data-focus-tier='pill' type='button' role='radio' aria-checked={!chosenTvWolRelay} class='seg-opt' class:active={!chosenTvWolRelay} disabled={tvRelayBusy} on:click={() => toggleTvWolRelay(false)}>Off</button>
                    <button data-focus-tier='pill' type='button' role='radio' aria-checked={chosenTvWolRelay} class='seg-opt' class:active={chosenTvWolRelay} disabled={tvRelayBusy} on:click={() => toggleTvWolRelay(true)}>On</button>
                  </div>
                </div>
              {/if}

              {#if SUPPORTS.isAndroid}
                <div class='setup-card-row'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Device readiness</div>
                    <div class='setup-row-desc'>
                      Tailscale: {deviceSetup.tailscaleConnected ? 'Connected' : (deviceSetup.tailscaleInstalled ? 'Installed' : 'Not installed')} · Battery: {deviceSetup.batteryUnrestricted ? 'Unrestricted' : 'Optimized'}
                    </div>
                  </div>
                  <div class='setup-inline-actions'>
                    <button data-focus-tier='pill' type='button' class='setup-folder-btn' on:click={() => ANDROID.openTailscaleSetup?.()}>Tailscale</button>
                    <button data-focus-tier='pill' type='button' class='setup-folder-btn' on:click={() => ANDROID.openBatterySettings?.()}>Battery</button>
                  </div>
                </div>
              {/if}
            </div>
          {/if}
        </div>

        <div class='setup-foot'>
          <button
            type='button'
            class='ui-btn ui-btn-ghost setup-btn'
            disabled={pickingFolder}
            on:click={() => applyAndClose('skip')}
          >{isRelaunch ? 'Close' : 'Skip'}</button>
          <div class='setup-actions'>
            {#if !isFirstStep}
              <button
                type='button'
                class='ui-btn ui-btn-quiet setup-btn'
                disabled={pickingFolder}
                on:click={prevStep}
              >
                <ChevronLeft size='1.55rem' />
                <span>Back</span>
              </button>
            {/if}
            <button
              type='button'
              class='ui-btn ui-btn-primary setup-btn'
              disabled={pickingFolder}
              on:click={() => (isLastStep ? applyAndClose('save') : nextStep())}
              use:focusFirst={!isKit}
            >
              {#if isLastStep}
                <span>Save &amp; continue</span>
              {:else}
                <span>Next</span>
                <ChevronRight size='1.55rem' />
              {/if}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .setup-layer {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 100001;
    display: flex;
    align-items: center;
    justify-content: center;
    --su: 1rem;
    padding: calc(2 * var(--su));
    --setup-scrim-bg: hsla(var(--black-color-hsl), 0.62);
    --setup-bg: var(--dark-color-light);
    --setup-rail-bg: var(--dark-color);
    --setup-seg-bg: var(--dark-color);
    --setup-card-bg: hsla(var(--white-color-hsl), 0.03);
    --setup-card-border: hsla(var(--white-color-hsl), 0.075);
    --setup-dialog-border: hsla(var(--white-color-hsl), 0.11);
    --setup-divider: hsla(var(--white-color-hsl), 0.07);
    --setup-subrow-bg: hsla(var(--black-color-hsl), 0.16);
    --setup-foot-bg: hsla(var(--black-color-hsl), 0.12);
  }
  /* Base styles drop root font-size from 62% (>=1920px) to 48-50% on narrower desktop windows,
     shrinking rem-sized dialogs by ~20-23% when non-fullscreen. Floor the setup scale unit to the
     full desktop rem (respecting --ui-scale) while leaving TV and Phone untouched. */
  @media (hover: hover), (pointer: fine) {
    :global(:root:not(.tv):not(.phone)) .setup-layer {
      --su: max(1rem, calc(9.92px * var(--ui-scale, 1)));
    }
  }
  .setup-layer[data-theme-preview='default-dark'] {
    --setup-scrim-bg: hsla(var(--black-color-hsl), 0.62);
    --setup-bg: var(--dark-color-light);
    --setup-rail-bg: var(--dark-color);
    --setup-seg-bg: var(--dark-color);
    --setup-card-bg: hsla(var(--white-color-hsl), 0.03);
    --setup-card-border: hsla(var(--white-color-hsl), 0.075);
    --setup-dialog-border: hsla(var(--white-color-hsl), 0.11);
    --setup-divider: hsla(var(--white-color-hsl), 0.07);
    --setup-subrow-bg: hsla(var(--black-color-hsl), 0.16);
    --setup-foot-bg: hsla(var(--black-color-hsl), 0.12);
  }
  .setup-layer[data-theme-preview='default-amoled'] {
    --setup-scrim-bg: hsla(var(--black-color-hsl), 0.78);
    --setup-bg: var(--dark-color);
    --setup-rail-bg: var(--dark-color);
    --setup-seg-bg: var(--dark-color);
    --setup-card-bg: var(--dark-color-light);
    --setup-card-border: hsla(var(--white-color-hsl), 0.1);
    --setup-dialog-border: hsla(var(--white-color-hsl), 0.14);
    --setup-divider: hsla(var(--white-color-hsl), 0.09);
    --setup-subrow-bg: var(--dark-color-dim);
    --setup-foot-bg: var(--dark-color);
  }
  .setup-layer.is-kit {
    position: absolute;
    z-index: 10;
  }
  .setup-scrim {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    background: var(--setup-scrim-bg);
    backdrop-filter: blur(20px) saturate(110%);
    -webkit-backdrop-filter: blur(20px) saturate(110%);
    transition: background-color 0.18s ease;
  }
  :global(:root.tv) .setup-scrim {
    background: hsla(var(--black-color-hsl), 0.9);
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
  }

  /* Wide two-pane landscape wizard: fixed dimensions so switching steps never shifts the frame. */
  .setup-dialog {
    position: relative;
    width: min(calc(96 * var(--su)), 100%);
    height: min(calc(56 * var(--su)), 100%);
    max-height: 100%;
    display: grid;
    grid-template-columns: min(calc(28.6 * var(--su)), 34%) minmax(0, 1fr);
    overflow: hidden;
    background: var(--setup-bg);
    border: calc(0.1 * var(--su)) solid var(--setup-dialog-border);
    border-radius: calc(1.1 * var(--su));
    box-shadow: 0 calc(2.4 * var(--su)) calc(6 * var(--su)) hsla(var(--black-color-hsl), 0.72);
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  :global(:root:not(.tv):not(.phone)) .setup-dialog :global(.menu-main.menu-control) {
    height: max(calc(3.4 * var(--su)), var(--button-height, calc(3.4 * var(--su))));
    padding: 0 calc(1.1 * var(--su));
    border-radius: calc(0.5 * var(--su));
    font-size: calc(1.32 * var(--su));
  }
  :global(:root:not(.tv):not(.phone)) .setup-dialog :global(.menu-main.menu-control .menu-chevron svg) {
    width: calc(1.5 * var(--su));
    height: calc(1.5 * var(--su));
  }

  .setup-rail {
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: calc(2.2 * var(--su)) calc(1.8 * var(--su)) calc(1.8 * var(--su));
    background: var(--setup-rail-bg);
    border-right: calc(0.1 * var(--su)) solid var(--setup-divider);
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  .setup-brand {
    display: flex;
    align-items: center;
    gap: calc(0.85 * var(--su));
    padding: 0 calc(0.25 * var(--su));
    flex-shrink: 0;
  }
  .setup-brand-text {
    min-width: 0;
  }
  .setup-icon {
    width: calc(2.1 * var(--su));
    height: calc(2.1 * var(--su));
    flex: none;
  }
  .setup-title {
    margin: 0;
    font-size: calc(1.6 * var(--su));
    font-weight: 700;
    line-height: 1.25;
    letter-spacing: -0.01em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    color: hsl(var(--white-color-hsl));
  }
  .setup-sub {
    margin: calc(0.3 * var(--su)) 0 0;
    font-size: calc(1.22 * var(--su));
    line-height: 1.35;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    color: hsla(var(--white-color-hsl), 0.62);
  }

  .setup-steps {
    display: flex;
    flex-direction: column;
    gap: calc(0.4 * var(--su));
    margin-top: calc(1.8 * var(--su));
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    scrollbar-width: none;
  }
  .setup-steps::-webkit-scrollbar {
    display: none;
  }
  .setup-steps-divider {
    margin: calc(0.65 * var(--su)) calc(0.6 * var(--su)) calc(0.2 * var(--su));
    padding-top: calc(0.65 * var(--su));
    border-top: calc(0.1 * var(--su)) solid var(--setup-divider);
    font-size: calc(1.05 * var(--su));
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: hsla(var(--white-color-hsl), 0.54);
  }
  .setup-step-btn {
    display: flex;
    align-items: center;
    gap: calc(1.05 * var(--su));
    width: 100%;
    padding: calc(0.8 * var(--su)) calc(1 * var(--su));
    border: 0;
    border-radius: calc(0.6 * var(--su));
    background: transparent;
    color: inherit;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    flex-shrink: 0;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .setup-step-btn:hover:not(:disabled) {
    background: hsla(var(--white-color-hsl), 0.05);
  }
  .setup-step-btn.active {
    background: hsla(var(--white-color-hsl), 0.1);
  }
  .setup-step-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .setup-step-badge {
    width: calc(2.4 * var(--su));
    height: calc(2.4 * var(--su));
    border-radius: 50%;
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: calc(1.18 * var(--su));
    font-weight: 800;
    font-variant-numeric: tabular-nums;
    background: hsla(var(--white-color-hsl), 0.08);
    color: var(--dm-muted-text-color);
    transition: background 0.15s ease, color 0.15s ease;
  }
  .setup-step-badge :global(svg) {
    width: calc(1.3 * var(--su));
    height: calc(1.3 * var(--su));
  }
  .setup-step-btn.active .setup-step-badge {
    background: hsl(var(--white-color-hsl));
    color: hsl(var(--dark-color-hsl));
  }
  .setup-step-btn.done .setup-step-badge {
    background: hsla(var(--white-color-hsl), 0.16);
    color: hsl(var(--white-color-hsl));
  }
  .setup-step-meta {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .setup-step-name {
    font-size: calc(1.32 * var(--su));
    font-weight: 700;
    line-height: 1.2;
    color: hsla(var(--white-color-hsl), 0.8);
  }
  .setup-step-btn.active .setup-step-name,
  .setup-step-btn.done .setup-step-name {
    color: hsl(var(--white-color-hsl));
  }
  .setup-step-rail-sub {
    margin-top: calc(0.18 * var(--su));
    font-size: calc(1.12 * var(--su));
    line-height: 1.25;
    color: hsla(var(--white-color-hsl), 0.54);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .setup-step-btn.active .setup-step-rail-sub {
    color: hsla(var(--white-color-hsl), 0.68);
  }

  .setup-rail-foot {
    margin-top: calc(1.2 * var(--su));
    padding: calc(1.2 * var(--su)) calc(0.25 * var(--su)) 0;
    border-top: calc(0.1 * var(--su)) solid var(--setup-divider);
    flex-shrink: 0;
  }
  .setup-hint {
    font-size: calc(1.18 * var(--su));
    line-height: 1.4;
    text-wrap: pretty;
    color: hsla(var(--white-color-hsl), 0.56);
  }

  .setup-main {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  .setup-step-head {
    flex-shrink: 0;
    padding: calc(2.2 * var(--su)) calc(2.6 * var(--su)) calc(1.4 * var(--su));
  }
  .setup-step-kicker-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: calc(1.2 * var(--su));
    margin-bottom: calc(0.65 * var(--su));
  }
  .setup-step-kicker {
    font-size: calc(1.1 * var(--su));
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.56);
  }
  .setup-progress-track {
    width: calc(9 * var(--su));
    height: calc(0.35 * var(--su));
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.09);
    overflow: hidden;
  }
  .setup-progress-fill {
    height: 100%;
    border-radius: 999px;
    background: hsl(var(--white-color-hsl));
    transition: width 0.2s ease;
  }
  .setup-step-title {
    margin: 0;
    font-size: calc(1.85 * var(--su));
    font-weight: 800;
    line-height: 1.2;
    color: hsl(var(--white-color-hsl));
  }
  .setup-step-sub {
    margin: calc(0.4 * var(--su)) 0 0;
    font-size: calc(1.26 * var(--su));
    line-height: 1.4;
    text-wrap: pretty;
    color: var(--dm-muted-text-color);
  }

  .setup-step-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: calc(0.4 * var(--su)) calc(2.6 * var(--su)) calc(2 * var(--su));
  }

  .setup-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: calc(1.2 * var(--su));
  }
  .setup-tile {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: calc(1.25 * var(--su));
    padding: calc(1.4 * var(--su)) calc(1.55 * var(--su));
    border-radius: calc(0.75 * var(--su));
    background: var(--setup-card-bg);
    border: calc(0.1 * var(--su)) solid var(--setup-card-border);
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  .setup-tile-span {
    grid-column: 1 / -1;
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
  }
  .setup-tile-span .setup-row-text {
    flex: 1 1 calc(24 * var(--su));
  }
  .setup-tile-span .setup-seg-fill {
    width: auto;
    margin-left: auto;
  }
  .setup-tile-span .setup-seg-fill .seg-opt {
    flex: 0 0 auto;
    min-width: calc(6.2 * var(--su));
    padding: 0 calc(1.1 * var(--su));
  }

  .setup-stack {
    display: flex;
    flex-direction: column;
    gap: calc(1.15 * var(--su));
  }
  .setup-choice-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: calc(1.2 * var(--su));
  }
  .setup-choice-card {
    display: flex;
    flex-direction: column;
    gap: calc(0.7 * var(--su));
    padding: calc(1.6 * var(--su)) calc(1.7 * var(--su));
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--setup-card-bg);
    border: 0;
    color: inherit;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.15s ease;
  }
  .setup-choice-card:hover {
    background: hsla(var(--white-color-hsl), 0.08);
  }
  .setup-choice-card.active {
    background: var(--gray-color-light);
  }
  .setup-choice-head {
    display: flex;
    align-items: center;
    gap: calc(0.75 * var(--su));
    color: hsl(var(--white-color-hsl));
  }
  .setup-choice-head :global(svg) {
    width: calc(1.7 * var(--su));
    height: calc(1.7 * var(--su));
  }
  .setup-choice-title {
    font-size: calc(1.45 * var(--su));
    font-weight: 700;
  }
  .setup-choice-desc {
    font-size: calc(1.24 * var(--su));
    line-height: 1.45;
    color: var(--dm-muted-text-color);
  }
  .setup-inline-note {
    padding: calc(1 * var(--su)) calc(1.4 * var(--su));
    border-radius: calc(0.6 * var(--su));
    background: hsla(var(--white-color-hsl), 0.05);
    border: calc(0.1 * var(--su)) solid var(--setup-card-border);
    font-size: calc(1.24 * var(--su));
    color: var(--dm-base-text-color);
  }

  .setup-card-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: calc(1.6 * var(--su));
    padding: calc(1.4 * var(--su)) calc(1.65 * var(--su));
    border-radius: calc(0.75 * var(--su));
    background: var(--setup-card-bg);
    border: calc(0.1 * var(--su)) solid var(--setup-card-border);
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  .setup-card-group {
    border-radius: calc(0.75 * var(--su));
    background: var(--setup-card-bg);
    border: calc(0.1 * var(--su)) solid var(--setup-card-border);
    overflow: hidden;
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  .setup-card-group-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: calc(1.6 * var(--su));
    padding: calc(1.35 * var(--su)) calc(1.65 * var(--su));
  }
  .setup-subrow {
    background: var(--setup-subrow-bg);
    border-top: calc(0.1 * var(--su)) solid var(--setup-divider);
  }
  .setup-inline-control {
    flex: none;
    width: calc(22 * var(--su));
    max-width: 100%;
  }
  .setup-inline-inputs {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: calc(0.65 * var(--su));
  }
  .setup-inline-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: calc(0.65 * var(--su));
    flex-shrink: 0;
  }
  .setup-input {
    height: max(calc(3.4 * var(--su)), var(--button-height, calc(3.4 * var(--su))));
    padding: 0 calc(1.1 * var(--su));
    border: calc(0.1 * var(--su)) solid hsla(var(--white-color-hsl), 0.12);
    border-radius: calc(0.5 * var(--su));
    background: var(--setup-seg-bg);
    color: hsl(var(--white-color-hsl));
    font-size: calc(1.3 * var(--su));
    flex: 1 1 calc(18 * var(--su));
    min-width: 0;
  }
  .setup-input-name {
    flex: 0 1 calc(15 * var(--su));
    width: calc(15 * var(--su));
  }
  .setup-input-code {
    width: 100%;
    min-width: calc(13 * var(--su));
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.08em;
  }
  .setup-input-code::placeholder {
    letter-spacing: normal;
  }
  .setup-input-full {
    width: 100%;
  }
  .setup-inline-inputs :global(.setup-port-input) {
    width: calc(8.5 * var(--su));
    height: max(calc(3.4 * var(--su)), var(--button-height, calc(3.4 * var(--su))));
    font-size: calc(1.3 * var(--su));
  }
  .setup-addr-list {
    display: flex;
    flex-direction: column;
    gap: calc(0.6 * var(--su));
    margin-top: calc(0.65 * var(--su));
  }
  .setup-addr-row {
    display: flex;
    align-items: center;
    gap: calc(0.7 * var(--su));
    min-width: 0;
  }
  .setup-pill {
    flex: none;
    padding: calc(0.25 * var(--su)) calc(0.65 * var(--su));
    border-radius: calc(0.4 * var(--su));
    background: hsla(var(--white-color-hsl), 0.1);
    color: hsla(var(--white-color-hsl), 0.9);
    font-size: calc(1.1 * var(--su));
    font-weight: 700;
  }
  .setup-code {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: calc(1.22 * var(--su));
    color: var(--dm-base-text-color);
  }
  .setup-mini-btn {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: calc(3 * var(--su));
    height: calc(3 * var(--su));
    border: 0;
    border-radius: calc(0.4 * var(--su));
    background: hsla(var(--white-color-hsl), 0.07);
    color: hsl(var(--white-color-hsl));
    cursor: pointer;
    scale: 1 !important;
  }
  .setup-mini-btn :global(svg) {
    width: calc(1.3 * var(--su));
    height: calc(1.3 * var(--su));
  }
  .setup-pair-display {
    align-items: center;
    gap: calc(1.6 * var(--su));
  }
  .setup-qr-img {
    width: calc(11.2 * var(--su));
    height: calc(11.2 * var(--su));
    border-radius: calc(0.6 * var(--su));
    background: #fff;
    padding: calc(0.45 * var(--su));
    flex-shrink: 0;
  }
  .setup-code-row {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: calc(0.9 * var(--su));
  }
  .setup-pair-code {
    font-size: calc(2.2 * var(--su));
    font-weight: 800;
    letter-spacing: 0.16em;
    font-variant-numeric: tabular-nums;
    color: hsl(var(--white-color-hsl));
  }
  .mt-8 {
    margin-top: calc(0.8 * var(--su));
  }
  .setup-quick-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: calc(0.7 * var(--su));
    flex-shrink: 0;
  }
  .setup-quick-btn {
    justify-content: center;
  }
  .setup-connect-panel {
    flex-direction: column;
    align-items: stretch;
    gap: calc(1.1 * var(--su));
  }
  .setup-connect-group {
    display: flex;
    flex-direction: column;
    gap: calc(0.45 * var(--su));
    width: 100%;
  }
  .setup-field-label {
    font-size: calc(1.18 * var(--su));
    font-weight: 600;
    color: var(--dm-muted-text-color);
  }
  .setup-connect-pair {
    display: grid;
    grid-template-columns: minmax(0, 1fr) calc(11.6 * var(--su));
    gap: calc(0.7 * var(--su));
    align-items: center;
    width: 100%;
  }
  .setup-connect-creds {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(calc(13 * var(--su)), 1fr));
    gap: calc(0.7 * var(--su));
    align-items: center;
    width: 100%;
  }
  .setup-connect-btn {
    width: 100%;
    justify-content: center;
    white-space: nowrap;
  }
  .setup-connect-status,
  .setup-discovered-list {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: calc(0.7 * var(--su));
  }
  .setup-connect-status {
    justify-content: space-between;
    padding-top: calc(0.85 * var(--su));
    border-top: calc(0.1 * var(--su)) solid hsla(var(--white-color-hsl), 0.06);
  }
  .setup-connect-msg {
    margin-top: 0;
  }
  .setup-test-btn {
    margin-left: auto;
    justify-content: center;
  }
  .setup-disc-chip {
    display: inline-flex;
    align-items: center;
    height: calc(3.2 * var(--su));
    padding: 0 calc(1.1 * var(--su));
    border: 0;
    border-radius: calc(0.4 * var(--su));
    background: hsla(var(--white-color-hsl), 0.07);
    color: hsl(var(--white-color-hsl));
    font-size: calc(1.22 * var(--su));
    font-weight: 600;
    cursor: pointer;
    scale: 1 !important;
  }
  .setup-disc-chip.active {
    background: hsla(var(--white-color-hsl), 0.18);
  }

  .setup-row-text {
    flex: 1;
    min-width: 0;
  }
  .setup-row-title {
    font-size: calc(1.42 * var(--su));
    font-weight: 700;
    line-height: 1.25;
    color: hsl(var(--white-color-hsl));
  }
  .setup-row-desc {
    margin-top: calc(0.35 * var(--su));
    font-size: calc(1.22 * var(--su));
    line-height: 1.42;
    text-wrap: pretty;
    color: var(--dm-muted-text-color);
  }
  .setup-path {
    margin-top: calc(0.45 * var(--su));
    font-size: calc(1.24 * var(--su));
    font-weight: 600;
    line-height: 1.35;
    color: var(--dm-base-text-color);
    word-break: break-all;
  }
  .setup-path-inline {
    color: var(--dm-base-text-color);
    word-break: break-all;
  }

  .setup-folder-btn {
    flex: none;
    height: max(calc(3.4 * var(--su)), var(--button-height, calc(3.4 * var(--su))));
    padding: 0 calc(1.25 * var(--su));
    display: inline-flex;
    align-items: center;
    gap: calc(0.65 * var(--su));
    border: 0;
    border-radius: calc(0.45 * var(--su));
    background: hsla(var(--white-color-hsl), 0.07);
    color: hsl(var(--white-color-hsl));
    font-size: calc(1.25 * var(--su));
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease;
  }
  .setup-folder-btn :global(svg) {
    width: calc(1.45 * var(--su));
    height: calc(1.45 * var(--su));
  }
  .setup-folder-btn:hover:not(:disabled) {
    background: hsla(var(--white-color-hsl), 0.13);
  }

  /* Plain-fill segmented toggle (matches Sub/Dub switch per R6) */
  .setup-seg {
    flex: none;
    display: inline-flex;
    align-items: center;
    padding: calc(0.25 * var(--su));
    gap: calc(0.25 * var(--su));
    border-radius: calc(0.5 * var(--su));
    background: var(--setup-seg-bg);
    border: 0;
    transition: background-color 0.18s ease;
  }
  .setup-seg-fill {
    display: flex;
    width: 100%;
  }
  .setup-seg-fill .seg-opt {
    flex: 1 1 0;
    min-width: 0;
    padding: 0 calc(0.55 * var(--su));
  }
  .seg-opt {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: calc(4.8 * var(--su));
    height: calc(3 * var(--su));
    padding: 0 calc(1 * var(--su));
    border: 0;
    border-radius: calc(0.4 * var(--su));
    background: transparent;
    color: var(--dm-muted-text-color);
    font-size: calc(1.25 * var(--su));
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .seg-opt-compact {
    min-width: calc(5.4 * var(--su));
    padding: 0 calc(0.75 * var(--su));
  }
  .seg-opt-theme {
    gap: calc(0.55 * var(--su));
  }
  .theme-dot {
    width: calc(1 * var(--su));
    height: calc(1 * var(--su));
    border-radius: 999px;
    flex: none;
    border: calc(0.1 * var(--su)) solid hsla(var(--white-color-hsl), 0.25);
  }
  .theme-dot-dark {
    background: hsl(220, 10%, 16%);
  }
  .theme-dot-amoled {
    background: #000;
  }

  .setup-select-wrap {
    width: 100%;
  }
  .seg-opt:hover {
    color: hsl(var(--white-color-hsl));
  }
  .seg-opt.active {
    background: hsla(var(--white-color-hsl), 0.16);
    color: hsl(var(--white-color-hsl));
  }

  .setup-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-shrink: 0;
    gap: calc(1.2 * var(--su));
    padding: calc(1.4 * var(--su)) calc(2.6 * var(--su)) calc(1.8 * var(--su));
    border-top: calc(0.1 * var(--su)) solid var(--setup-divider);
    background: var(--setup-foot-bg);
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  .setup-actions {
    display: flex;
    align-items: center;
    gap: calc(0.8 * var(--su));
  }
  .setup-btn {
    --ui-btn-height: max(calc(3.6 * var(--su)), var(--button-height, calc(3.6 * var(--su))));
    --ui-btn-px: calc(1.6 * var(--su));
    --ui-btn-gap: calc(0.45 * var(--su));
    --ui-btn-radius: calc(0.55 * var(--su));
    --ui-btn-font-size: calc(1.3 * var(--su));
    --ui-btn-font-weight: 800;
  }
  .setup-btn :global(svg) {
    width: calc(1.55 * var(--su));
    height: calc(1.55 * var(--su));
  }
  .setup-folder-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .setup-step-btn:focus:not(:focus-visible),
  .setup-folder-btn:focus:not(:focus-visible),
  .setup-choice-card:focus:not(:focus-visible),
  .seg-opt:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none;
  }
  /* Native Android TV focus treatments inside First-Launch Setup wizard (override transform:none and programmatic focus wipeout). */
  :global(:root.tv) .seg-opt,
  :global(:root.tv) .setup-folder-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), opacity 140ms ease, background-color 120ms ease, color 120ms ease;
  }
  :global(:root.tv) .setup-folder-btn:focus,
  :global(:root.tv) .seg-opt:focus,
  :global(:root.gamepad-nav) .setup-folder-btn:focus,
  :global(:root.gamepad-nav) .seg-opt:focus {
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.05)) !important;
  }
  :global(:root.tv) .setup-step-btn:focus,
  :global(:root.gamepad-nav) .setup-step-btn:focus {
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .setup-step-btn:focus .setup-step-badge,
  :global(:root.gamepad-nav) .setup-step-btn:focus .setup-step-badge {
    background: var(--tv-chip-on-focus-bg) !important;
    color: var(--tv-ink-focus) !important;
  }
  :global(:root.tv) .setup-step-btn:focus :global(span),
  :global(:root.tv) .setup-step-btn:focus :global(svg),
  :global(:root.gamepad-nav) .setup-step-btn:focus :global(span),
  :global(:root.gamepad-nav) .setup-step-btn:focus :global(svg) {
    color: var(--tv-ink-focus) !important;
  }

  /* Narrow non-fullscreen desktop windows: collapse 2-column option grids before segmented controls clip. */
  @media (max-width: 880px) {
    :global(:root:not(.tv):not(.phone)) .setup-grid,
    :global(:root:not(.tv):not(.phone)) .setup-choice-grid {
      grid-template-columns: 1fr;
    }
    :global(:root:not(.tv):not(.phone)) .setup-tile-span {
      flex-direction: column;
      align-items: stretch;
    }
    :global(:root:not(.tv):not(.phone)) .setup-tile-span .setup-seg-fill {
      width: 100%;
    }
    :global(:root:not(.tv):not(.phone)) .setup-tile-span .setup-seg-fill .seg-opt {
      flex: 1 1 0;
      min-width: 0;
      padding: 0 calc(0.75 * var(--su));
    }
  }

  /* Compact / portrait screens: stack rail into a slim horizontal header + step pills. */
  @media (max-width: 720px) {
    .setup-layer {
      padding: calc(1.2 * var(--su));
    }
    .setup-dialog {
      width: min(calc(56 * var(--su)), 100%);
      height: auto;
      min-height: 0;
      max-height: 100%;
      display: flex;
      flex-direction: column;
    }
    .setup-rail {
      padding: calc(1.4 * var(--su)) calc(1.6 * var(--su)) calc(1.1 * var(--su));
      background: var(--setup-bg);
      border-right: 0;
      border-bottom: calc(0.1 * var(--su)) solid var(--setup-divider);
    }
    .setup-brand {
      gap: calc(0.75 * var(--su));
      padding: 0;
    }
    .setup-icon {
      width: calc(2 * var(--su));
      height: calc(2 * var(--su));
    }
    .setup-title {
      font-size: calc(1.55 * var(--su));
      white-space: normal;
    }
    .setup-sub {
      white-space: normal;
    }
    .setup-steps {
      flex-direction: row;
      margin-top: calc(1.2 * var(--su));
      gap: calc(0.45 * var(--su));
      overflow-x: auto;
    }
    .setup-steps-divider {
      display: none;
    }
    .setup-step-btn {
      flex: 0 0 auto;
      width: auto;
      padding: calc(0.65 * var(--su)) calc(0.9 * var(--su));
      gap: calc(0.7 * var(--su));
    }
    .setup-step-rail-sub,
    .setup-rail-foot {
      display: none;
    }
    .setup-step-head {
      padding: calc(1.5 * var(--su)) calc(1.8 * var(--su)) calc(1 * var(--su));
    }
    .setup-step-body {
      padding: calc(0.2 * var(--su)) calc(1.8 * var(--su)) calc(1.5 * var(--su));
    }
    .setup-grid,
    .setup-choice-grid {
      grid-template-columns: 1fr;
    }
    .setup-tile-span {
      flex-direction: column;
      align-items: stretch;
    }
    .setup-tile-span .setup-seg-fill {
      width: 100%;
    }
    .setup-tile-span .setup-seg-fill .seg-opt {
      flex: 1 1 0;
      min-width: 0;
      padding: 0 calc(0.75 * var(--su));
    }
    .setup-card-row,
    .setup-card-group-row {
      flex-direction: column;
      align-items: flex-start;
    }
    .setup-inline-control {
      width: 100%;
    }
    .setup-foot {
      padding: calc(1.2 * var(--su)) calc(1.8 * var(--su)) calc(1.4 * var(--su));
    }
  }

  :global(:root.tv) .setup-sub, :global(:root.tv) .setup-step-sub, :global(:root.tv) .setup-row-desc, :global(:root.tv) .setup-path, :global(:root.tv) .setup-hint,
  :global(:root.tv) .seg-opt, :global(:root.tv) .setup-folder-btn, :global(:root.tv) .setup-btn {
    font-size: 1.35rem;
  }
  :global(:root.tv) .setup-btn {
    white-space: nowrap;
  }
  @media (hover: none) and (pointer: none) {
    .setup-sub, .setup-step-sub, .setup-row-desc, .setup-path, .setup-hint, .seg-opt, .setup-folder-btn, .setup-btn {
      font-size: 1.35rem;
    }
    .setup-btn {
      white-space: nowrap;
    }
  }

  @media (pointer: coarse) {
    .seg-opt {
      height: var(--button-height, 3rem);
      font-size: 1.3rem;
    }
    .setup-step-sub, .setup-row-desc, .setup-path, .setup-folder-btn, .setup-hint {
      font-size: 1.3rem;
    }
  }
  /* Android Phone: full-window staged onboarding matching Shiru phone tokens. */
  :global(:root.phone) .setup-layer {
    padding: 0 !important;
    background: var(--setup-bg);
  }
  :global(:root.phone) .setup-dialog {
    width: 100% !important;
    max-width: 100% !important;
    height: 100% !important;
    max-height: 100% !important;
    border: 0 !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    display: flex !important;
    flex-direction: column !important;
  }
  :global(:root.phone) .setup-rail {
    padding: max(12px, var(--safe-area-top, 0px)) max(14px, var(--safe-area-right, 0px)) 10px max(14px, var(--safe-area-left, 0px)) !important;
    background: var(--setup-bg) !important;
    border-right: 0 !important;
    border-bottom: 1px solid var(--setup-divider) !important;
  }
  :global(:root.phone) .setup-brand {
    gap: 8px !important;
    padding: 0 !important;
  }
  :global(:root.phone) .setup-icon {
    width: 20px !important;
    height: 20px !important;
  }
  :global(:root.phone) .setup-title {
    font-size: 16px !important;
    font-weight: 700 !important;
    line-height: 1.25 !important;
  }
  :global(:root.phone) .setup-steps {
    flex-direction: row !important;
    margin-top: 10px !important;
    gap: 4px !important;
    overflow-x: auto !important;
  }
  :global(:root.phone) .setup-steps-divider {
    display: none !important;
  }
  :global(:root.phone) .setup-step-btn {
    flex: 0 0 auto !important;
    width: auto !important;
    min-height: 36px !important;
    padding: 6px 10px !important;
    gap: 5px !important;
    border-radius: 0.4rem !important;
    font-size: 12px !important;
  }
  @media (max-width: 360px) {
    :global(:root.phone) .setup-rail {
      padding-left: max(10px, var(--safe-area-left, 0px)) !important;
      padding-right: max(10px, var(--safe-area-right, 0px)) !important;
    }
    :global(:root.phone) .setup-steps {
      gap: 2px !important;
    }
    :global(:root.phone) .setup-step-btn {
      padding: 6px 7px !important;
      gap: 4px !important;
      font-size: 11.5px !important;
    }
    :global(:root.phone) .setup-step-badge {
      width: 20px !important;
      height: 20px !important;
      font-size: 11px !important;
    }
  }
  :global(:root.phone) .setup-disc-chip,
  :global(:root.phone) .setup-mini-btn {
    min-height: 36px !important;
    min-width: 36px !important;
  }
  :global(:root.phone) .setup-step-rail-sub,
  :global(:root.phone) .setup-rail-foot {
    display: none !important;
  }
  :global(:root.phone) .setup-main {
    flex: 1 1 0 !important;
    min-height: 0 !important;
  }
  :global(:root.phone) .setup-step-head {
    padding: 12px max(14px, var(--safe-area-right, 0px)) 8px max(14px, var(--safe-area-left, 0px)) !important;
  }
  :global(:root.phone) .setup-step-body {
    flex: 1 1 0 !important;
    padding: 4px max(14px, var(--safe-area-right, 0px)) 14px max(14px, var(--safe-area-left, 0px)) !important;
  }
  :global(:root.phone) .setup-grid,
  :global(:root.phone) .setup-choice-grid {
    grid-template-columns: 1fr !important;
    gap: 8px !important;
  }
  :global(:root.phone) .setup-tile-span {
    flex-direction: column !important;
    align-items: stretch !important;
  }
  :global(:root.phone) .setup-tile-span .setup-seg-fill {
    width: 100% !important;
  }
  :global(:root.phone) .setup-tile-span .setup-seg-fill .seg-opt {
    flex: 1 1 0 !important;
    min-width: 0 !important;
    padding: 0 6px !important;
  }
  :global(:root.phone) .setup-input {
    height: 40px;
    font-size: 16px;
  }
  :global(:root.phone) .seg-opt {
    height: 36px !important;
    font-size: 13px !important;
    border-radius: 0.4rem !important;
  }
  :global(:root.phone) .setup-btn {
    --ui-btn-height: 40px;
    --ui-btn-px: 14px;
    --ui-btn-radius: 0.4rem;
    --ui-btn-font-size: 13px;
  }
  :global(:root.phone) .setup-folder-btn {
    height: 40px !important;
    padding: 0 14px !important;
    border-radius: 0.4rem !important;
    font-size: 13px !important;
  }
  :global(:root.phone) .setup-quick-row {
    align-items: stretch !important;
  }
  :global(:root.phone) .setup-quick-actions {
    display: grid !important;
    grid-template-columns: repeat(auto-fit, minmax(128px, 1fr));
    width: 100%;
    gap: 8px;
  }
  :global(:root.phone) .setup-quick-btn {
    width: 100%;
  }
  :global(:root.phone) .setup-connect-pair {
    grid-template-columns: minmax(0, 1fr) 108px;
    gap: 8px;
  }
  :global(:root.phone) .setup-input-code {
    min-width: 0;
  }
  :global(:root.phone) .setup-connect-status {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }
  :global(:root.phone) .setup-test-btn {
    margin-left: 0;
    width: 100%;
  }
  :global(:root.phone) .setup-foot {
    padding: 10px max(14px, var(--safe-area-right, 0px)) max(10px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) max(14px, var(--safe-area-left, 0px)) !important;
  }
</style>
