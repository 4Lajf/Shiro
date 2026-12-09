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
  import { firstLaunchSetupRequest } from '@/modules/firstLaunchSetupTrigger.js'
  import {
    remoteHostStatus,
    refreshRemoteHostStatus,
    configureRemoteHost,
    createRemotePairingCode,
    getWolStatus,
    autoConfigureWol
  } from '@/modules/remoteServer/hostBridge.js'
  import {
    remoteServerState,
    remoteConnectedDevices,
    pairWithRemoteServer,
    testRemoteServerConnection,
    refreshRemoteLibrary,
    discoverRemoteServers,
    handlePairingLink,
    deriveWolRelayToken
  } from '@/modules/remoteServer/client.js'
  import {
    DEFAULT_REMOTE_SERVER_SETTINGS,
    normalizeServerUrl,
    buildPairingUri
  } from '@/modules/remoteServer/protocol.js'
  import { qrSvgDataUri } from '@/modules/remoteServer/qr.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { escapePopover } from '@/modules/lib/popover.js'
  import Helper from '@/modules/providers/helper.js'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import ClampedNumber from '@/components/inputs/ClampedNumber.svelte'
  import { toast } from 'svelte-sonner'

  const SUBTITLE_LANGUAGE_OPTIONS = [
    { value: '', label: 'None' },
    { value: 'eng', label: 'English' },
    { value: 'jpn', label: 'Japanese' },
    { value: 'chi', label: 'Chinese' },
    { value: 'por', label: 'Portuguese' },
    { value: 'spa', label: 'Spanish (Spain)' },
    { value: 'lat', label: 'Spanish (Latin America)' },
    { value: 'ger', label: 'German' },
    { value: 'pol', label: 'Polish' },
    { value: 'cze', label: 'Czech' },
    { value: 'dan', label: 'Danish' },
    { value: 'gre', label: 'Greek' },
    { value: 'fin', label: 'Finnish' },
    { value: 'fre', label: 'French' },
    { value: 'hun', label: 'Hungarian' },
    { value: 'ita', label: 'Italian' },
    { value: 'kor', label: 'Korean' },
    { value: 'dut', label: 'Dutch' },
    { value: 'nor', label: 'Norwegian' },
    { value: 'rum', label: 'Romanian' },
    { value: 'rus', label: 'Russian' },
    { value: 'slo', label: 'Slovak' },
    { value: 'swe', label: 'Swedish' },
    { value: 'ara', label: 'Arabic' },
    { value: 'idn', label: 'Indonesian' }
  ]

  const RESOLUTION_OPTIONS = [
    { value: '720', label: '720p' },
    { value: '1080', label: '1080p' },
    { value: '2160', label: '2160p' },
    { value: '', label: 'Any' }
  ]

  const EXPOSE_OPTIONS = [
    { value: 'lan', label: 'Home network (LAN)' },
    { value: 'tailscale', label: 'Tailscale' },
    { value: 'local', label: 'This PC only' }
  ]

  const SERVER_MODE_OPTIONS = [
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
  onDestroy(() => {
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
  let hostAllowDelete = false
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
  $: supportsHost = kit ? (kit.supportsHost ?? (kit.showFolderRow ?? true)) : REMOTE_HOST.supported
  $: showTitleLangRow = kit ? (kit.showTitleLangRow ?? true) : !Helper.isAniAuth()
  $: showFolderRow = kit ? (kit.showFolderRow ?? true) : !SUPPORTS.isAndroid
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
      subtitle: 'Pick your preferred languages and video quality.'
    },
    ...(showFolderRow || showAutoGrabRow
      ? [{
          id: 'downloads',
          label: 'Downloads',
          railSub: showFolderRow && showAutoGrabRow ? 'Folder & auto-grab' : (showFolderRow ? 'Download folder' : 'Automatic downloads'),
          title: showFolderRow ? 'Downloads & storage' : 'Automatic downloads',
          subtitle: showFolderRow
            ? 'Choose where episodes are saved and whether new releases download automatically.'
            : 'Choose whether new episodes on your Watching list download automatically.'
        }]
      : []),
    {
      id: 'extras',
      label: hasDesktopExtras ? 'App & extras' : 'Appearance',
      railSub: hasDesktopExtras ? 'Theme & features' : 'Color theme',
      title: hasDesktopExtras ? 'Appearance & extras' : 'Appearance',
      subtitle: hasDesktopExtras
        ? 'Choose your theme and optional desktop features.'
        : 'Choose the look that fits your screen.'
    },
    {
      id: 'advanced_gate',
      label: 'Advanced',
      railSub: advancedExpanded ? 'Expanded below' : 'Media server & sync',
      title: 'Home media server & devices',
      subtitle: 'Optional one-time setup for streaming across your PC, phone, TV, or NAS.'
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
              subtitle: 'Choose how paired settings, library sync, streaming quality, and offline caching behave.',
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
    chosenTheme = s.presetTheme === 'default-amoled' ? 'default-amoled' : 'default-dark'
    chosenClipRecorder = !!s.clipRecorderEnabled

    clientMode = rs.mode === 'custom' ? 'custom' : 'pc'
    clientUrl = String(rs.url || '')
    clientFallbackUrl = String(rs.fallbackUrl || '')
    clientMac = String(rs.mac || '')
    clientToken = String(rs.token || '')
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
        hostAllowDelete = Boolean(st.config?.allowRemoteDelete)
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
      const res = await autoConfigureWol()
      if (res?.status) wolStatus = res.status
      else wolStatus = await getWolStatus().catch(() => wolStatus)
      if (res?.ok) {
        toast.success('Wake-on-LAN configured', { description: res.message || 'OS settings are ready. Keep BIOS Wake on PCI-E enabled.' })
      } else {
        toast.warning('Manual Wake-on-LAN step needed', { description: res?.error || 'Open Settings > Remote Server for the full guide.' })
      }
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
    if (scanningQrBusy || kit || preview || typeof ANDROID.scanQrCode !== 'function') return
    scanningQrBusy = true
    try {
      const res = await ANDROID.scanQrCode()
      if (res?.cancelled) return
      const text = String(res?.content || '').trim()
      if (!text) return
      if (/^shiru:\/\/pair/i.test(text)) {
        await handlePairingLink(text, { fromApp: true })
        const rs = settings.value?.remoteServer || {}
        clientUrl = rs.url || clientUrl
        clientFallbackUrl = rs.fallbackUrl || clientFallbackUrl
        clientMac = rs.mac || clientMac
        clientToken = rs.token || clientToken
      } else {
        toast.error('Not a Shiru pairing QR code', { description: text.slice(0, 80) })
      }
    } catch (err) {
      toast.error('QR scan failed', { description: String(err?.message || err) })
    } finally {
      scanningQrBusy = false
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
    if (!url || !clientToken) {
      toast.error('Pair with a server first')
      return
    }
    testingBusy = true
    try {
      const res = await testRemoteServerConnection(url, clientToken)
      if (res?.ok) {
        await refreshRemoteLibrary({ quiet: true })
        const count = res.data?.counts?.episodes ?? 0
        toast.success('Connected', { description: `${res.data?.serverName || 'Remote server'} · ${count} saved episode${count === 1 ? '' : 's'}` })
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

    const remoteServerPatch = advancedExpanded && action === 'save'
      ? {
          ...(clientUrl ? { url: normalizeServerUrl(clientUrl) || clientUrl } : {}),
          ...(clientFallbackUrl ? { fallbackUrl: normalizeServerUrl(clientFallbackUrl) || clientFallbackUrl } : {}),
          ...(clientMac ? { mac: clientMac } : {}),
          ...(clientDeviceName.trim() ? { deviceName: clientDeviceName.trim() } : {}),
          mode: clientMode,
          ...(clientToken ? { enabled: true, token: clientToken } : {}),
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

  function portal (node, enabled = true) {
    if (!enabled) return {}
    const active = document.activeElement
    const previousFocus = active instanceof HTMLElement && active !== document.body && !node.contains(active) ? active : null
    document.body.appendChild(node)
    return {
      destroy () {
        const focused = document.activeElement
        const lost = !focused || focused === document.body || node.contains(focused)
        node.parentNode?.removeChild(node)
        if (lost && previousFocus?.isConnected) {
          try { previousFocus.focus({ preventScroll: true }) } catch (_) {}
        }
      }
    }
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
            <p class='setup-sub'>{isRelaunch ? 'Review or update one-time setup.' : 'Quick setup before you start.'}</p>
          </div>
        </div>

        <nav class='setup-steps' aria-label='Setup steps'>
          {#each steps as step, i (step.id)}
            {#if step.advanced && !steps[i - 1]?.advanced}
              <div class='setup-steps-divider'>Advanced setup</div>
            {/if}
            <button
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
          <p class='setup-step-sub'>{currentStep.subtitle}</p>
        </div>

        <div class='setup-step-body' bind:this={stepBodyEl}>
          {#if currentStep.id === 'viewing'}
            <div class='setup-grid'>
              {#if showTitleLangRow}
                <div class='setup-tile'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Title language</div>
                    <div class='setup-row-desc'>Choose how anime titles are displayed.</div>
                  </div>
                  <div class='setup-seg setup-seg-fill' role='radiogroup' aria-label='Title language'>
                    <button
                      type='button'
                      role='radio'
                      aria-checked={chosenTitleLang === 'romaji'}
                      class='seg-opt'
                      class:active={chosenTitleLang === 'romaji'}
                      on:click={() => { chosenTitleLang = 'romaji'; kit?.onAction?.(currentSnapshot('titleLang')) }}
                    >Romaji</button>
                    <button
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
                  <div class='setup-row-desc'>Preferred audio track for playback.</div>
                </div>
                <div class='setup-seg setup-seg-fill' role='radiogroup' aria-label='Preferred audio'>
                  <button
                    type='button'
                    role='radio'
                    aria-checked={chosenAudioLang === 'jpn'}
                    class='seg-opt'
                    class:active={chosenAudioLang === 'jpn'}
                    on:click={() => { chosenAudioLang = 'jpn'; kit?.onAction?.(currentSnapshot('audioLanguage')) }}
                  >Japanese</button>
                  <button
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
                  <div class='setup-row-desc'>Default subtitle track when available.</div>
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
                  <div class='setup-row-desc'>Quality prioritized when finding episodes.</div>
                </div>
                <div class='setup-seg setup-seg-fill' role='radiogroup' aria-label='Preferred resolution'>
                  {#each RESOLUTION_OPTIONS as opt (opt.value)}
                    <button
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
                  <button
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
                    <button
                      type='button'
                      role='radio'
                      aria-checked={!chosenAutoGrab}
                      class='seg-opt'
                      class:active={!chosenAutoGrab}
                      on:click={() => setAutoGrab(false)}
                    >Off</button>
                    <button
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
                  <div class='setup-row-desc'>Choose between standard dark and pure-black AMOLED.</div>
                </div>
                <div class='setup-seg' role='radiogroup' aria-label='Theme'>
                  <button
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
                  <button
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
                      <button
                        type='button'
                        role='radio'
                        aria-checked={!chosenOpenAtLogin}
                        class='seg-opt'
                        class:active={!chosenOpenAtLogin}
                        on:click={() => setOpenAtLogin(false)}
                      >Off</button>
                      <button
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
                        <div class='setup-row-desc'>Start quietly in the system tray instead of opening the main window.</div>
                      </div>
                      <div class='setup-seg' role='radiogroup' aria-label='Start minimized to system tray'>
                        <button
                          type='button'
                          role='radio'
                          aria-checked={!chosenStartMinimized}
                          class='seg-opt'
                          class:active={!chosenStartMinimized}
                          on:click={() => setStartMinimized(false)}
                        >Off</button>
                        <button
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
                    <button
                      type='button'
                      role='radio'
                      aria-checked={!chosenClipRecorder}
                      class='seg-opt'
                      class:active={!chosenClipRecorder}
                      on:click={() => setClipRecorder(false)}
                    >Off</button>
                    <button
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
                <button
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
                  <div class='setup-choice-desc'>Finish with just this device. You can open this setup again anytime from Settings &gt; App.</div>
                </button>
                <button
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
                      ? 'Expands the steps on the left to set up this PC as a home media server, pair phones/TVs, sync paired settings, and configure Wake-on-LAN.'
                      : 'Expands the steps on the left to discover and pair a home media server, sync paired device settings, and tune offline streaming.'}
                  </div>
                </button>
              </div>
              {#if advancedExpanded}
                <div class='setup-inline-note'>
                  Added {advancedSteps.length} advanced step{advancedSteps.length === 1 ? '' : 's'} to the menu on the left. Click <strong>Next</strong> to walk through them.
                </div>
              {/if}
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
                    <button
                      type='button'
                      role='radio'
                      aria-checked={!host?.config?.enabled}
                      class='seg-opt'
                      class:active={!host?.config?.enabled}
                      disabled={hostBusy}
                      on:click={() => toggleHost(false)}
                    >Off</button>
                    <button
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
                      <div class='setup-row-desc'>Name shown on your phone or TV and the port this PC listens on.</div>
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
                      <button type='button' class='setup-folder-btn' disabled={hostBusy} on:click={applyHostConfig}>Apply</button>
                    </div>
                  </div>

                  <div class='setup-card-group-row setup-subrow'>
                    <div class='setup-row-text'>
                      <div class='setup-row-title'>Allow paired devices to delete episodes</div>
                      <div class='setup-row-desc'>Let your TV or phone clean up watched episode files stored on this PC.</div>
                    </div>
                    <div class='setup-seg' role='radiogroup' aria-label='Allow paired devices to delete episodes'>
                      <button type='button' role='radio' aria-checked={!hostAllowDelete} class='seg-opt' class:active={!hostAllowDelete} disabled={hostBusy} on:click={() => toggleAllowDelete(false)}>Off</button>
                      <button type='button' role='radio' aria-checked={hostAllowDelete} class='seg-opt' class:active={hostAllowDelete} disabled={hostBusy} on:click={() => toggleAllowDelete(true)}>On</button>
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
                  <button type='button' class='setup-folder-btn' disabled={hostBusy || !host?.running} on:click={showNewPairingCode}>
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
                        <button type='button' class='setup-folder-btn mt-8' on:click={() => markCopied('pairUri', pairingUri, 'pairing link')}>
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
                      {clientToken ? `Paired to ${clientUrl || 'remote server'}.` : 'Optional: pair this PC as a client to another Shiru PC or external anime-release-index server.'}
                    </div>
                  </div>
                  <button type='button' class='setup-folder-btn' on:click={() => { showConnectOtherOnPc = !showConnectOtherOnPc }}>
                    <Link2 size='1.4rem' />
                    <span>{showConnectOtherOnPc ? 'Hide' : (clientToken ? 'Manage' : 'Add server')}</span>
                  </button>
                </div>

                {#if showConnectOtherOnPc}
                  <div class='setup-card-group-row setup-subrow setup-connect-panel'>
                    <div class='setup-connect-actions'>
                      <button type='button' class='setup-folder-btn' disabled={discoveringBusy} on:click={handleDiscover}>
                        <Wifi size='1.45rem' />
                        <span>{discoveringBusy ? 'Searching…' : 'Discover on Wi-Fi'}</span>
                      </button>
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
                      <input type='url' class='setup-input' placeholder='http://192.168.1.50:8789' bind:value={clientUrl} />
                      <input type='text' class='setup-input setup-input-code' placeholder='6-digit code' inputmode='numeric' maxlength='7' bind:value={pairingCodeInput} />
                      <button type='button' class='setup-folder-btn' disabled={pairingBusy || !clientUrl || !pairingCodeInput.trim()} on:click={handlePairServer}>
                        <span>{pairingBusy ? 'Pairing…' : 'Pair'}</span>
                      </button>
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
                  <button type='button' role='radio' aria-checked={!chosenSyncSettings} class='seg-opt' class:active={!chosenSyncSettings} on:click={() => { chosenSyncSettings = false }}>Off</button>
                  <button type='button' role='radio' aria-checked={chosenSyncSettings} class='seg-opt' class:active={chosenSyncSettings} on:click={() => { chosenSyncSettings = true }}>On</button>
                </div>
              </div>

              <div class='setup-card-row'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Sync library &amp; watch progress</div>
                  <div class='setup-row-desc'>Keep offline library lists, episode progress timestamps, and notes synced with paired devices.</div>
                </div>
                <div class='setup-seg' role='radiogroup' aria-label='Sync library and watch progress'>
                  <button type='button' role='radio' aria-checked={!chosenSyncProfile} class='seg-opt' class:active={!chosenSyncProfile} on:click={() => { chosenSyncProfile = false }}>Off</button>
                  <button type='button' role='radio' aria-checked={chosenSyncProfile} class='seg-opt' class:active={chosenSyncProfile} on:click={() => { chosenSyncProfile = true }}>On</button>
                </div>
              </div>

              <div class='setup-card-row'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Local network library sync</div>
                  <div class='setup-row-desc'>Automatically sync your on-device library and progress with other Shiru devices on the same Wi-Fi without manual pairing.</div>
                </div>
                <div class='setup-seg' role='radiogroup' aria-label='Local network library sync'>
                  <button type='button' role='radio' aria-checked={!chosenLanLibrarySync} class='seg-opt' class:active={!chosenLanLibrarySync} on:click={() => { chosenLanLibrarySync = false }}>Off</button>
                  <button type='button' role='radio' aria-checked={chosenLanLibrarySync} class='seg-opt' class:active={chosenLanLibrarySync} on:click={() => { chosenLanLibrarySync = true }}>On</button>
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
                      <button type='button' class='setup-folder-btn' disabled={wolBusy} on:click={handleAutoConfigureWol}>
                        <Wrench size='1.4rem' />
                        <span>{wolBusy ? 'Configuring…' : 'Auto-configure WoL'}</span>
                      </button>
                    {/if}
                    <button type='button' class='setup-folder-btn' on:click={() => openPcHelper('power-settings')}>
                      <span>Power settings</span>
                    </button>
                    {#if !host?.tailscaleIp}
                      <button type='button' class='setup-folder-btn' on:click={() => openPcHelper('tailscale')}>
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
                <div class='setup-card-group-row'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Find your home media server</div>
                    <div class='setup-row-desc'>Scan your home Wi-Fi for Shiru PC, or scan the pairing QR code shown on your PC.</div>
                  </div>
                  <div class='setup-inline-actions'>
                    <button type='button' class='setup-folder-btn' disabled={discoveringBusy} on:click={handleDiscover}>
                      <Wifi size='1.45rem' />
                      <span>{discoveringBusy ? 'Searching…' : 'Discover on Wi-Fi'}</span>
                    </button>
                    {#if SUPPORTS.isAndroid && !SUPPORTS.isTV && typeof ANDROID.scanQrCode === 'function'}
                      <button type='button' class='setup-folder-btn' disabled={scanningQrBusy} on:click={handleScanQr}>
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
                    <div class='setup-row-desc'>Pair with Shiru running on your PC or an external NAS / anime-release-index server.</div>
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
                  <div class='setup-connect-fields'>
                    <input type='url' class='setup-input' placeholder='http://192.168.1.50:8789' bind:value={clientUrl} />
                    <input type='text' class='setup-input setup-input-code' placeholder='6-digit code' inputmode='numeric' maxlength='7' bind:value={pairingCodeInput} />
                    <button type='button' class='setup-folder-btn' disabled={pairingBusy || !clientUrl || !pairingCodeInput.trim()} on:click={handlePairServer}>
                      <span>{pairingBusy ? 'Pairing…' : 'Pair'}</span>
                    </button>
                  </div>
                  <div class='setup-connect-status'>
                    <span class='setup-row-desc'>
                      {#if clientToken}
                        Paired{clientState?.connected ? ` · Connected to ${clientState.serverName || 'server'}` : ' · Ready to connect'}.
                      {:else}
                        Enter the 6-digit pairing code shown on your PC or server.
                      {/if}
                    </span>
                    {#if clientToken}
                      <button type='button' class='setup-folder-btn' disabled={testingBusy} on:click={handleTestServer}>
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
                  <button type='button' role='radio' aria-checked={!chosenSyncSettings} class='seg-opt' class:active={!chosenSyncSettings} on:click={() => { chosenSyncSettings = false }}>Off</button>
                  <button type='button' role='radio' aria-checked={chosenSyncSettings} class='seg-opt' class:active={chosenSyncSettings} on:click={() => { chosenSyncSettings = true }}>On</button>
                </div>
              </div>

              <div class='setup-card-row'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Sync library &amp; watch progress</div>
                  <div class='setup-row-desc'>Keep your offline library, episode progress, and notes synced with your paired server.</div>
                </div>
                <div class='setup-seg' role='radiogroup' aria-label='Sync library and watch progress'>
                  <button type='button' role='radio' aria-checked={!chosenSyncProfile} class='seg-opt' class:active={!chosenSyncProfile} on:click={() => { chosenSyncProfile = false }}>Off</button>
                  <button type='button' role='radio' aria-checked={chosenSyncProfile} class='seg-opt' class:active={chosenSyncProfile} on:click={() => { chosenSyncProfile = true }}>On</button>
                </div>
              </div>

              <div class='setup-card-row'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Stream saved episodes from server</div>
                  <div class='setup-row-desc'>Play episodes already saved on your PC or NAS instead of starting a new torrent stream.</div>
                </div>
                <div class='setup-seg' role='radiogroup' aria-label='Stream saved episodes from server'>
                  <button type='button' role='radio' aria-checked={!chosenPreferRemoteStream} class='seg-opt' class:active={!chosenPreferRemoteStream} on:click={() => { chosenPreferRemoteStream = false }}>Off</button>
                  <button type='button' role='radio' aria-checked={chosenPreferRemoteStream} class='seg-opt' class:active={chosenPreferRemoteStream} on:click={() => { chosenPreferRemoteStream = true }}>On</button>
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
                  <button type='button' role='radio' aria-checked={!chosenAutoWakeOnOpen} class='seg-opt' class:active={!chosenAutoWakeOnOpen} on:click={() => { chosenAutoWakeOnOpen = false }}>Off</button>
                  <button type='button' role='radio' aria-checked={chosenAutoWakeOnOpen} class='seg-opt' class:active={chosenAutoWakeOnOpen} on:click={() => { chosenAutoWakeOnOpen = true }}>On</button>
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
                      <button type='button' role='radio' aria-checked={!chosenSmartPrefetch} class='seg-opt' class:active={!chosenSmartPrefetch} on:click={() => { chosenSmartPrefetch = false }}>Off</button>
                      <button type='button' role='radio' aria-checked={chosenSmartPrefetch} class='seg-opt' class:active={chosenSmartPrefetch} on:click={() => { chosenSmartPrefetch = true }}>On</button>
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
                    <button type='button' role='radio' aria-checked={!chosenTvWolRelay} class='seg-opt' class:active={!chosenTvWolRelay} disabled={tvRelayBusy} on:click={() => toggleTvWolRelay(false)}>Off</button>
                    <button type='button' role='radio' aria-checked={chosenTvWolRelay} class='seg-opt' class:active={chosenTvWolRelay} disabled={tvRelayBusy} on:click={() => toggleTvWolRelay(true)}>On</button>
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
                    <button type='button' class='setup-folder-btn' on:click={() => ANDROID.openTailscaleSetup?.()}>Tailscale</button>
                    <button type='button' class='setup-folder-btn' on:click={() => ANDROID.openBatterySettings?.()}>Battery</button>
                  </div>
                </div>
              {/if}
            </div>
          {/if}
        </div>

        <div class='setup-foot'>
          <button
            type='button'
            class='setup-btn setup-btn-ghost'
            disabled={pickingFolder}
            on:click={() => applyAndClose('skip')}
          >{isRelaunch ? 'Close' : 'Skip'}</button>
          <div class='setup-actions'>
            {#if !isFirstStep}
              <button
                type='button'
                class='setup-btn setup-btn-secondary'
                disabled={pickingFolder}
                on:click={prevStep}
              >
                <ChevronLeft size='1.55rem' />
                <span>Back</span>
              </button>
            {/if}
            <button
              type='button'
              class='setup-btn setup-btn-primary'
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
    padding: 2rem;
    --setup-scrim-bg: rgba(10, 12, 16, 0.58);
    --setup-bg: var(--dark-color-light, #202327);
    --setup-rail-bg: var(--dark-color, #17191c);
    --setup-seg-bg: var(--dark-color, #17191c);
    --setup-card-bg: rgba(255, 255, 255, 0.03);
    --setup-card-border: rgba(255, 255, 255, 0.075);
    --setup-dialog-border: rgba(255, 255, 255, 0.11);
    --setup-divider: rgba(255, 255, 255, 0.07);
    --setup-subrow-bg: rgba(0, 0, 0, 0.16);
    --setup-foot-bg: rgba(0, 0, 0, 0.12);
  }
  .setup-layer[data-theme-preview='default-dark'] {
    --dark-color: #17191c;
    --dark-color-light: #202327;
    --setup-scrim-bg: rgba(10, 12, 16, 0.58);
    --setup-bg: #202327;
    --setup-rail-bg: #17191c;
    --setup-seg-bg: #17191c;
    --setup-card-bg: rgba(255, 255, 255, 0.03);
    --setup-card-border: rgba(255, 255, 255, 0.075);
    --setup-dialog-border: rgba(255, 255, 255, 0.11);
    --setup-divider: rgba(255, 255, 255, 0.07);
    --setup-subrow-bg: rgba(0, 0, 0, 0.16);
    --setup-foot-bg: rgba(0, 0, 0, 0.12);
  }
  .setup-layer[data-theme-preview='default-amoled'] {
    --dark-color: #000;
    --dark-color-light: #0c0d0e;
    --setup-scrim-bg: rgba(0, 0, 0, 0.78);
    --setup-bg: #000;
    --setup-rail-bg: #000;
    --setup-seg-bg: #000;
    --setup-card-bg: #090a0c;
    --setup-card-border: rgba(255, 255, 255, 0.1);
    --setup-dialog-border: rgba(255, 255, 255, 0.14);
    --setup-divider: rgba(255, 255, 255, 0.09);
    --setup-subrow-bg: #050607;
    --setup-foot-bg: #000;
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
    background: rgba(8, 10, 14, 0.9);
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
  }

  /* Wide two-pane landscape wizard: fixed dimensions so switching steps never shifts the frame. */
  .setup-dialog {
    position: relative;
    width: min(96rem, 100%);
    height: min(56rem, 100%);
    max-height: 100%;
    display: grid;
    grid-template-columns: 28.6rem minmax(0, 1fr);
    overflow: hidden;
    background: var(--setup-bg);
    border: 0.1rem solid var(--setup-dialog-border);
    border-radius: 1.1rem;
    box-shadow: 0 2.4rem 6rem rgba(0, 0, 0, 0.72);
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }

  .setup-rail {
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 2.2rem 1.8rem 1.8rem;
    background: var(--setup-rail-bg);
    border-right: 0.1rem solid var(--setup-divider);
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  .setup-brand {
    display: flex;
    align-items: center;
    gap: 1.15rem;
    padding: 0 0.25rem;
    flex-shrink: 0;
  }
  .setup-brand-text {
    min-width: 0;
  }
  .setup-icon {
    width: 3.6rem;
    height: 3.6rem;
    flex: none;
  }
  .setup-title {
    margin: 0;
    font-size: 1.75rem;
    font-weight: 800;
    line-height: 1.2;
    white-space: nowrap;
    color: #fff;
  }
  .setup-sub {
    margin: 0.3rem 0 0;
    font-size: 1.22rem;
    line-height: 1.35;
    white-space: nowrap;
    color: #9da0a6;
  }

  .setup-steps {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    margin-top: 1.8rem;
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    scrollbar-width: none;
  }
  .setup-steps::-webkit-scrollbar {
    display: none;
  }
  .setup-steps-divider {
    margin: 0.65rem 0.6rem 0.2rem;
    padding-top: 0.65rem;
    border-top: 0.1rem solid var(--setup-divider);
    font-size: 1.05rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: #868990;
  }
  .setup-step-btn {
    display: flex;
    align-items: center;
    gap: 1.05rem;
    width: 100%;
    padding: 0.8rem 1rem;
    border: 0.1rem solid transparent;
    border-radius: 0.7rem;
    background: transparent;
    color: inherit;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    flex-shrink: 0;
    transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
  }
  .setup-step-btn:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.05);
  }
  .setup-step-btn.active {
    background: rgba(255, 255, 255, 0.08);
    border-color: rgba(255, 255, 255, 0.1);
  }
  .setup-step-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .setup-step-badge {
    width: 2.4rem;
    height: 2.4rem;
    border-radius: 999px;
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 1.18rem;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
    background: rgba(255, 255, 255, 0.08);
    color: #a7a8ac;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .setup-step-btn.active .setup-step-badge {
    background: #fff;
    color: #17191c;
  }
  .setup-step-btn.done .setup-step-badge {
    background: rgba(255, 255, 255, 0.16);
    color: #fff;
  }
  .setup-step-meta {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .setup-step-name {
    font-size: 1.32rem;
    font-weight: 700;
    line-height: 1.2;
    color: #c7c9ce;
  }
  .setup-step-btn.active .setup-step-name,
  .setup-step-btn.done .setup-step-name {
    color: #fff;
  }
  .setup-step-rail-sub {
    margin-top: 0.18rem;
    font-size: 1.12rem;
    line-height: 1.25;
    color: #868990;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .setup-step-btn.active .setup-step-rail-sub {
    color: #a9acb2;
  }

  .setup-rail-foot {
    margin-top: 1.2rem;
    padding: 1.2rem 0.25rem 0;
    border-top: 0.1rem solid var(--setup-divider);
    flex-shrink: 0;
  }
  .setup-hint {
    font-size: 1.18rem;
    line-height: 1.4;
    text-wrap: pretty;
    color: #8e9198;
  }

  .setup-main {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  .setup-step-head {
    flex-shrink: 0;
    padding: 2.2rem 2.6rem 1.4rem;
  }
  .setup-step-kicker-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.2rem;
    margin-bottom: 0.65rem;
  }
  .setup-step-kicker {
    font-size: 1.1rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    font-variant-numeric: tabular-nums;
    color: #8e9198;
  }
  .setup-progress-track {
    width: 9rem;
    height: 0.35rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.09);
    overflow: hidden;
  }
  .setup-progress-fill {
    height: 100%;
    border-radius: 999px;
    background: #fff;
    transition: width 0.2s ease;
  }
  .setup-step-title {
    margin: 0;
    font-size: 1.85rem;
    font-weight: 800;
    line-height: 1.2;
    color: #fff;
  }
  .setup-step-sub {
    margin: 0.4rem 0 0;
    font-size: 1.26rem;
    line-height: 1.4;
    text-wrap: pretty;
    color: #a7a8ac;
  }

  .setup-step-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0.4rem 2.6rem 2rem;
  }

  .setup-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1.2rem;
  }
  .setup-tile {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 1.25rem;
    padding: 1.4rem 1.55rem;
    border-radius: 0.75rem;
    background: var(--setup-card-bg);
    border: 0.1rem solid var(--setup-card-border);
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  .setup-tile-span {
    grid-column: 1 / -1;
    flex-direction: row;
    align-items: center;
  }
  .setup-tile-span .setup-seg-fill {
    width: auto;
  }
  .setup-tile-span .setup-seg-fill .seg-opt {
    flex: 0 0 auto;
    min-width: 6.2rem;
    padding: 0 1.2rem;
  }

  .setup-stack {
    display: flex;
    flex-direction: column;
    gap: 1.15rem;
  }
  .setup-choice-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1.2rem;
  }
  .setup-choice-card {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    padding: 1.6rem 1.7rem;
    border-radius: 0.75rem;
    background: var(--setup-card-bg);
    border: 0.1rem solid var(--setup-card-border);
    color: inherit;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }
  .setup-choice-card:hover {
    background: rgba(255, 255, 255, 0.06);
  }
  .setup-choice-card.active {
    background: rgba(255, 255, 255, 0.11);
    border-color: rgba(255, 255, 255, 0.28);
  }
  .setup-choice-head {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    color: #fff;
  }
  .setup-choice-title {
    font-size: 1.45rem;
    font-weight: 700;
  }
  .setup-choice-desc {
    font-size: 1.24rem;
    line-height: 1.45;
    color: #a7a8ac;
  }
  .setup-inline-note {
    padding: 1rem 1.4rem;
    border-radius: 0.6rem;
    background: rgba(255, 255, 255, 0.05);
    border: 0.1rem solid var(--setup-card-border);
    font-size: 1.24rem;
    color: #d5d6da;
  }

  .setup-card-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.6rem;
    padding: 1.4rem 1.65rem;
    border-radius: 0.75rem;
    background: var(--setup-card-bg);
    border: 0.1rem solid var(--setup-card-border);
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  .setup-card-group {
    border-radius: 0.75rem;
    background: var(--setup-card-bg);
    border: 0.1rem solid var(--setup-card-border);
    overflow: hidden;
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  .setup-card-group-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.6rem;
    padding: 1.35rem 1.65rem;
  }
  .setup-subrow {
    background: var(--setup-subrow-bg);
    border-top: 0.1rem solid var(--setup-divider);
  }
  .setup-inline-control {
    flex: none;
    width: 22rem;
    max-width: 100%;
  }
  .setup-inline-inputs {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.65rem;
  }
  .setup-inline-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.65rem;
    flex-shrink: 0;
  }
  .setup-input {
    height: max(3.4rem, var(--button-height, 3.4rem));
    padding: 0 1.1rem;
    border: 0.1rem solid rgba(255, 255, 255, 0.12);
    border-radius: 0.5rem;
    background: var(--setup-seg-bg);
    color: #fff;
    font-size: 1.3rem;
    flex: 1 1 18rem;
    min-width: 0;
  }
  .setup-input-name {
    flex: 0 1 15rem;
    width: 15rem;
  }
  .setup-input-code {
    flex: 0 0 11rem;
    width: 11rem;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.08em;
    text-align: center;
  }
  .setup-inline-inputs :global(.setup-port-input) {
    width: 8.5rem;
    height: max(3.4rem, var(--button-height, 3.4rem));
  }
  .setup-addr-list {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    margin-top: 0.65rem;
  }
  .setup-addr-row {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    min-width: 0;
  }
  .setup-pill {
    flex: none;
    padding: 0.25rem 0.65rem;
    border-radius: 0.4rem;
    background: rgba(255, 255, 255, 0.1);
    color: #e5e6ea;
    font-size: 1.1rem;
    font-weight: 700;
  }
  .setup-code {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 1.22rem;
    color: #d5d6da;
  }
  .setup-mini-btn {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 3rem;
    height: 3rem;
    border: 0.1rem solid rgba(255, 255, 255, 0.12);
    border-radius: 0.45rem;
    background: rgba(255, 255, 255, 0.06);
    color: #fff;
    cursor: pointer;
    scale: 1 !important;
  }
  .setup-pair-display {
    align-items: center;
    gap: 1.6rem;
  }
  .setup-qr-img {
    width: 11.2rem;
    height: 11.2rem;
    border-radius: 0.6rem;
    background: #fff;
    padding: 0.45rem;
    flex-shrink: 0;
  }
  .setup-code-row {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0.9rem;
  }
  .setup-pair-code {
    font-size: 2.2rem;
    font-weight: 800;
    letter-spacing: 0.16em;
    font-variant-numeric: tabular-nums;
    color: #fff;
  }
  .mt-8 {
    margin-top: 0.8rem;
  }
  .setup-connect-panel {
    flex-direction: column;
    align-items: stretch;
    gap: 1rem;
  }
  .setup-connect-actions,
  .setup-connect-fields,
  .setup-connect-status,
  .setup-discovered-list {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.7rem;
  }
  .setup-connect-status {
    justify-content: space-between;
  }
  .setup-disc-chip {
    display: inline-flex;
    align-items: center;
    height: 3.2rem;
    padding: 0 1.1rem;
    border: 0.1rem solid rgba(255, 255, 255, 0.14);
    border-radius: 0.45rem;
    background: rgba(255, 255, 255, 0.06);
    color: #fff;
    font-size: 1.22rem;
    font-weight: 600;
    cursor: pointer;
    scale: 1 !important;
  }
  .setup-disc-chip.active {
    background: rgba(255, 255, 255, 0.18);
    border-color: rgba(255, 255, 255, 0.3);
  }

  .setup-row-text {
    flex: 1;
    min-width: 0;
  }
  .setup-row-title {
    font-size: 1.42rem;
    font-weight: 700;
    line-height: 1.25;
    color: #fff;
  }
  .setup-row-desc {
    margin-top: 0.35rem;
    font-size: 1.22rem;
    line-height: 1.42;
    text-wrap: pretty;
    color: #a7a8ac;
  }
  .setup-path {
    margin-top: 0.45rem;
    font-size: 1.24rem;
    font-weight: 600;
    line-height: 1.35;
    color: #d5d6da;
    word-break: break-all;
  }
  .setup-path-inline {
    color: #d5d6da;
    word-break: break-all;
  }

  .setup-folder-btn {
    flex: none;
    height: max(3.4rem, var(--button-height, 3.4rem));
    padding: 0 1.25rem;
    display: inline-flex;
    align-items: center;
    gap: 0.65rem;
    border: 0.1rem solid rgba(255, 255, 255, 0.12);
    border-radius: 0.55rem;
    background: rgba(255, 255, 255, 0.06);
    color: #fff;
    font-size: 1.25rem;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, border-color 0.15s ease;
  }
  .setup-folder-btn:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.13);
    border-color: rgba(255, 255, 255, 0.22);
  }

  /* Plain-fill segmented toggle (matches Sub/Dub switch per R6) */
  .setup-seg {
    flex: none;
    display: inline-flex;
    align-items: center;
    padding: 0.25rem;
    gap: 0.25rem;
    border-radius: 0.55rem;
    background: var(--setup-seg-bg);
    border: 0.1rem solid rgba(255, 255, 255, 0.09);
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  .setup-seg-fill {
    display: flex;
    width: 100%;
  }
  .setup-seg-fill .seg-opt {
    flex: 1 1 0;
    min-width: 0;
  }
  .seg-opt {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 4.8rem;
    height: 3rem;
    padding: 0 1rem;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: #a7a8ac;
    font-size: 1.25rem;
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .seg-opt-compact {
    min-width: 5.4rem;
    padding: 0 0.75rem;
  }
  .seg-opt-theme {
    gap: 0.55rem;
  }
  .theme-dot {
    width: 1rem;
    height: 1rem;
    border-radius: 999px;
    flex: none;
    border: 0.1rem solid rgba(255, 255, 255, 0.25);
  }
  .theme-dot-dark {
    background: #24282f;
  }
  .theme-dot-amoled {
    background: #000;
  }

  .setup-select-wrap {
    width: 100%;
  }
  .seg-opt:hover {
    color: #fff;
  }
  .seg-opt.active {
    background: rgba(255, 255, 255, 0.16);
    color: #fff;
  }

  .setup-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-shrink: 0;
    gap: 1.2rem;
    padding: 1.4rem 2.6rem 1.8rem;
    border-top: 0.1rem solid var(--setup-divider);
    background: var(--setup-foot-bg);
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  .setup-actions {
    display: flex;
    align-items: center;
    gap: 0.8rem;
  }
  .setup-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.45rem;
    height: max(3.6rem, var(--button-height, 3.6rem));
    padding: 0 1.6rem;
    border: 0;
    border-radius: 0.55rem;
    font-size: 1.3rem;
    font-weight: 800;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
  }
  .setup-btn:disabled,
  .setup-folder-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .setup-btn-ghost {
    background: transparent;
    color: #a7a8ac;
  }
  .setup-btn-ghost:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.07);
    color: #fff;
  }
  .setup-btn-secondary {
    background: rgba(255, 255, 255, 0.07);
    color: #e5e6ea;
    border: 0.1rem solid rgba(255, 255, 255, 0.1);
  }
  .setup-btn-secondary:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.13);
    color: #fff;
  }
  .setup-btn-primary {
    background: #fff;
    color: #17191c;
  }
  .setup-btn-primary:hover:not(:disabled) {
    background: #e6e7ea;
  }

  .setup-step-btn:focus:not(:focus-visible),
  .setup-folder-btn:focus:not(:focus-visible),
  .setup-choice-card:focus:not(:focus-visible),
  .seg-opt:focus:not(:focus-visible),
  .setup-btn:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none;
  }
  /* Native Android TV focus treatments inside First-Launch Setup wizard (override transform:none and programmatic focus wipeout). */
  :global(:root.tv) .setup-btn,
  :global(:root.tv) .seg-opt,
  :global(:root.tv) .setup-folder-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), opacity 140ms ease, background-color 120ms ease, color 120ms ease;
  }
  :global(:root.tv) .setup-btn-primary {
    background: var(--tv-primary-rest-bg, rgba(255, 255, 255, 0.22)) !important;
    color: #ffffff !important;
    border: 1px solid var(--tv-primary-rest-border, rgba(255, 255, 255, 0.14)) !important;
    opacity: 1 !important;
  }
  :global(:root.tv) .setup-btn-secondary:focus,
  :global(:root.tv) .setup-btn-ghost:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.05)) !important;
  }
  :global(:root.tv) .setup-folder-btn:focus,
  :global(:root.tv) .seg-opt:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.05)) !important;
  }
  :global(:root.tv) .setup-btn-primary:focus {
    outline: none !important;
    opacity: 1 !important;
    background: #ffffff !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-cta, 1.07)) !important;
  }
  :global(:root.tv) .setup-step-btn:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .setup-step-btn:focus .setup-step-badge {
    background: rgba(14, 16, 21, 0.14) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .setup-step-btn:focus :global(span),
  :global(:root.tv) .setup-step-btn:focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }

  /* Compact / portrait screens: stack rail into a slim horizontal header + step pills. */
  @media (max-width: 720px) {
    .setup-layer {
      padding: 1.2rem;
    }
    .setup-dialog {
      width: min(56rem, 100%);
      height: auto;
      min-height: 0;
      max-height: 100%;
      display: flex;
      flex-direction: column;
    }
    .setup-rail {
      padding: 1.5rem 1.6rem 1.25rem;
      border-right: 0;
      border-bottom: 0.1rem solid var(--setup-divider);
    }
    .setup-title,
    .setup-sub {
      white-space: normal;
    }
    .setup-steps {
      flex-direction: row;
      margin-top: 1.2rem;
      gap: 0.45rem;
      overflow-x: auto;
    }
    .setup-steps-divider {
      display: none;
    }
    .setup-step-btn {
      flex: 0 0 auto;
      width: auto;
      padding: 0.65rem 0.9rem;
      gap: 0.7rem;
    }
    .setup-step-rail-sub,
    .setup-rail-foot {
      display: none;
    }
    .setup-step-head {
      padding: 1.5rem 1.8rem 1rem;
    }
    .setup-step-body {
      padding: 0.2rem 1.8rem 1.5rem;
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
      padding: 0 0.75rem;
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
      padding: 1.2rem 1.8rem 1.4rem;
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
    padding: max(10px, var(--safe-area-top, 0px)) 14px 10px !important;
    border-right: 0 !important;
    border-bottom: 0 !important;
  }
  :global(:root.phone) .setup-steps {
    flex-direction: row !important;
    margin-top: 8px !important;
    gap: 6px !important;
  }
  :global(:root.phone) .setup-steps-divider {
    display: none !important;
  }
  :global(:root.phone) .setup-step-btn {
    flex: 0 0 auto !important;
    width: auto !important;
    padding: 6px 10px !important;
    gap: 6px !important;
    border-radius: 0.4rem !important;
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
    padding: 12px 14px 8px !important;
  }
  :global(:root.phone) .setup-step-body {
    flex: 1 1 0 !important;
    padding: 4px 14px 14px !important;
  }
  :global(:root.phone) .setup-grid,
  :global(:root.phone) .setup-choice-grid {
    grid-template-columns: 1fr !important;
    gap: 8px !important;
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
  :global(:root.phone) .setup-btn,
  :global(:root.phone) .setup-folder-btn {
    height: 40px !important;
    padding: 0 14px !important;
    border-radius: 0.4rem !important;
    font-size: 13px !important;
  }
  :global(:root.phone) .setup-foot {
    padding: 10px 14px max(10px, var(--safe-area-bottom, 0px)) !important;
  }
</style>
