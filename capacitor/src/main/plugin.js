import { registerPlugin } from '@capacitor/core'

const FileManagerPlugin = registerPlugin('FileManager')
export const FileManager = {
  hasAllFilesAccess: async () => (await FileManagerPlugin.hasAllFilesAccess()).granted,
  requestAllFilesAccess: () => FileManagerPlugin.requestAllFilesAccess(),
  canWriteFolder: async (path) => (await FileManagerPlugin.canWriteFolder({ path }))?.writable === true,
  pickFolder: async () => (await FileManagerPlugin.pickFolder()).path,
  hashDownloadedUpdate: async () => {
    try {
      return await FileManagerPlugin.hashDownloadedUpdate()
    } catch (err) {
      return { ok: false, error: String(err?.message || err) }
    }
  }
}

const ExtensionApprovalsPlugin = registerPlugin('ExtensionApprovals')
export const ExtensionApprovals = {
  load: async () => {
    try {
      return await ExtensionApprovalsPlugin.load()
    } catch {
      return null
    }
  },
  save: async (name, value) => {
    try {
      const res = await ExtensionApprovalsPlugin.save({ name, value })
      return Boolean(res?.ok)
    } catch {
      return false
    }
  },
  moveIn: async (records) => {
    try {
      const res = await ExtensionApprovalsPlugin.moveIn({ records })
      return Boolean(res?.ok)
    } catch {
      return false
    }
  }
}

const MediaSessionPlugin = registerPlugin('MediaSession')
export const MediaSession = {
  onAction: (callback) => MediaSessionPlugin.addListener('mediaAction', ({ action, position }) => callback(action, position)),
  onPictureInPictureModeChanged: (callback) => MediaSessionPlugin.addListener('pictureInPictureModeChanged', ({ isInPictureInPictureMode }) => callback(isInPictureInPictureMode)),
  setPlaybackState: (state) => MediaSessionPlugin.setPlaybackState(state),
  exitPiP: () => MediaSessionPlugin.exitPiP()
}

const RemoteDiscoveryPlugin = registerPlugin('RemoteDiscovery')
export const RemoteDiscovery = {
  discover: async (timeoutMs = 1400) => {
    try {
      const res = await RemoteDiscoveryPlugin.discover({ timeoutMs })
      return Array.isArray(res?.servers) ? res.servers : []
    } catch {
      return []
    }
  },
  mediaServerFetch: (opts) => RemoteDiscoveryPlugin.mediaServerFetch(opts),
  extensionFetch: (opts) => RemoteDiscoveryPlugin.extensionFetch(opts),
  mediaServerDownloadFile: (opts) => RemoteDiscoveryPlugin.mediaServerDownloadFile(opts),
  cancelMediaServerDownload: (downloadId) => RemoteDiscoveryPlugin.cancelMediaServerDownload({ downloadId }).catch(() => ({ ok: false })),
  onMediaServerDownloadProgress: (callback) => {
    let removed = false
    let handle = null
    RemoteDiscoveryPlugin.addListener('mediaServerDownloadProgress', (ev) => {
      if (!removed && ev) callback(ev)
    }).then((h) => {
      if (removed) h?.remove?.()
      else handle = h
    })
    return () => {
      removed = true
      handle?.remove?.()
    }
  },
  startRemoteEvents: (opts) => RemoteDiscoveryPlugin.startRemoteEvents(opts).catch((err) => ({ ok: false, error: String(err?.message || err) })),
  stopRemoteEvents: () => RemoteDiscoveryPlugin.stopRemoteEvents().catch(() => ({ ok: false })),
  onRemoteSseEvent: (callback) => {
    let removed = false
    let handle = null
    RemoteDiscoveryPlugin.addListener('remoteSseEvent', (ev) => {
      if (!removed && ev) callback(ev)
    }).then((h) => {
      if (removed) h?.remove?.()
      else handle = h
    })
    return () => {
      removed = true
      handle?.remove?.()
    }
  },
  onRemoteSseState: (callback) => {
    let removed = false
    let handle = null
    RemoteDiscoveryPlugin.addListener('remoteSseState', (ev) => {
      if (!removed && ev) callback(ev)
    }).then((h) => {
      if (removed) h?.remove?.()
      else handle = h
    })
    return () => {
      removed = true
      handle?.remove?.()
    }
  },
  wakeOnLan: async (mac) => {
    try {
      return await RemoteDiscoveryPlugin.wakeOnLan({ mac })
    } catch (err) {
      return { ok: false, error: String(err?.message || err) }
    }
  },
  startWolRelay: async (opts = {}) => {
    try {
      return await RemoteDiscoveryPlugin.startWolRelay(opts)
    } catch (err) {
      return { ok: false, running: false, error: String(err?.message || err) }
    }
  },
  stopWolRelay: async () => {
    try {
      return await RemoteDiscoveryPlugin.stopWolRelay()
    } catch {
      return { ok: false, running: false }
    }
  },
  getWolRelayStatus: async () => {
    try {
      return await RemoteDiscoveryPlugin.getWolRelayStatus()
    } catch {
      return { ok: false, running: false, relayUrl: '' }
    }
  },
  getDeviceSetupStatus: async () => {
    try {
      return await RemoteDiscoveryPlugin.getDeviceSetupStatus()
    } catch {
      return { ok: false, tailscaleInstalled: false, tailscaleConnected: false, batteryUnrestricted: false }
    }
  },
  getNetworkTransport: async () => {
    try {
      return await RemoteDiscoveryPlugin.getNetworkTransport()
    } catch {
      return { ok: false, known: false, connected: true, wifi: false, ethernet: false, cellular: false, vpn: false, tailscaleConnected: false, metered: false }
    }
  },
  onNetworkTransportChange: (callback) => {
    let removed = false
    let handle = null
    RemoteDiscoveryPlugin.addListener('networkTransportChanged', (ev) => {
      if (!removed && ev) callback(ev)
    }).then((h) => {
      if (removed) h?.remove?.()
      else handle = h
    })
    return () => {
      removed = true
      handle?.remove?.()
    }
  },
  openTailscaleSetup: () => RemoteDiscoveryPlugin.openTailscaleSetup().catch(() => ({ ok: false })),
  openBatterySettings: () => RemoteDiscoveryPlugin.openBatterySettings().catch(() => ({ ok: false })),
  openPowerSettings: () => RemoteDiscoveryPlugin.openPowerSettings().catch(() => ({ ok: false })),
  startVoiceSearch: (prompt = 'Search anime by voice') => RemoteDiscoveryPlugin.startVoiceSearch({ prompt }).catch(() => ({ ok: false, unavailable: true, query: '' })),
  updateResumeShortcut: (opts = {}) => RemoteDiscoveryPlugin.updateResumeShortcut(opts).catch(() => ({ ok: false })),
  startLanSync: (opts = {}) => RemoteDiscoveryPlugin.startLanSync(opts).catch(() => ({ running: false, peers: [] })),
  stopLanSync: () => RemoteDiscoveryPlugin.stopLanSync().catch(() => ({ running: false, peers: [] })),
  updateLanSyncSnapshot: (opts = {}) => RemoteDiscoveryPlugin.updateLanSyncSnapshot(opts).catch(() => ({ ok: false })),
  broadcastLanSyncDelta: (opts = {}) => RemoteDiscoveryPlugin.broadcastLanSyncDelta(opts).catch(() => ({ ok: false })),
  triggerLanSyncDiscovery: () => RemoteDiscoveryPlugin.triggerLanSyncDiscovery().catch(() => ({ ok: false })),
  getLanSyncStatus: () => RemoteDiscoveryPlugin.getLanSyncStatus().catch(() => ({ running: false, peers: [] })),
  onLanSyncRemoteUpdate: (callback) => {
    let removed = false
    let handle = null
    RemoteDiscoveryPlugin.addListener('lanSyncRemoteUpdate', (ev) => {
      if (removed) return
      try {
        const payload = ev?.payloadJson ? JSON.parse(ev.payloadJson) : null
        if (payload) callback({ payload, peer: ev?.peer || null })
      } catch {}
    }).then((h) => {
      if (removed) h?.remove?.()
      else handle = h
    })
    return () => {
      removed = true
      handle?.remove?.()
    }
  },
  onLanSyncPeersChange: (callback) => {
    let removed = false
    let handle = null
    RemoteDiscoveryPlugin.addListener('lanSyncPeersChanged', (ev) => {
      if (!removed && Array.isArray(ev?.peers)) callback(ev.peers)
    }).then((h) => {
      if (removed) h?.remove?.()
      else handle = h
    })
    return () => {
      removed = true
      handle?.remove?.()
    }
  }
}

const QrScannerPlugin = registerPlugin('QrScanner')
export const QrScanner = {
  scan: async () => {
    try {
      return await QrScannerPlugin.scan()
    } catch (err) {
      return { cancelled: true, error: String(err?.message || err) }
    }
  }
}

const TvChannelsPlugin = registerPlugin('TvChannels')
export const TvChannels = {
  syncWatchNext: async (programs = []) => {
    try {
      return await TvChannelsPlugin.syncWatchNext({ programs })
    } catch {
      return { ok: false }
    }
  },
  syncPreviewChannel: async (programs = [], channelTitle = 'Shiro: Library & Airing') => {
    try {
      return await TvChannelsPlugin.syncPreviewChannel({ programs, channelTitle })
    } catch {
      return { ok: false }
    }
  }
}

function base64ToBytes (b64) {
  if (!b64 || typeof b64 !== 'string') return null
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const MpvPlayerPlugin = registerPlugin('MpvPlayer')
export const MpvPlayer = {
  supported: true,
  init: (opts = {}) => MpvPlayerPlugin.init(opts),
  setViewport: (opts) => MpvPlayerPlugin.setViewport(opts),
  load: (opts) => MpvPlayerPlugin.load(opts),
  stop: () => MpvPlayerPlugin.stop(),
  command: (...args) => MpvPlayerPlugin.command({ args: args.map(String) }),
  setProperty: (name, value) => MpvPlayerPlugin.setProperty({ name, value }),
  getProperty: async (name, format = 'node') => (await MpvPlayerPlugin.getProperty({ name, format }))?.value ?? null,
  addSubtitleContent: (opts) => MpvPlayerPlugin.addSubtitleContent(opts),
  getStats: () => MpvPlayerPlugin.getStats(),
  runTvBenchmark: () => MpvPlayerPlugin.runTvBenchmark().catch(() => ({ ok: false })),
  screenshot: async (opts = {}) => {
    const res = await MpvPlayerPlugin.screenshot(opts)
    const bytes = base64ToBytes(res?.base64)
    return bytes ? { bytes } : null
  },
  saveScreenshot: async (opts = {}) => {
    const raw = opts?.bytes
    if (!raw?.byteLength) return { ok: false, error: 'Empty screenshot data' }
    const u8 = raw instanceof Uint8Array ? raw : new Uint8Array(raw)
    let bin = ''
    for (let i = 0; i < u8.length; i += 0x8000) {
      bin += String.fromCharCode(...u8.subarray(i, i + 0x8000))
    }
    return MpvPlayerPlugin.saveScreenshot({ base64: btoa(bin), filename: opts?.filename || 'Shiro-screenshot.png' })
  },
  getThumbnail: async (opts = {}) => {
    const res = await MpvPlayerPlugin.getThumbnail(opts)
    const bytes = base64ToBytes(res?.base64)
    return bytes ? { bytes } : null
  },
  listShaders: () => MpvPlayerPlugin.listShaders(),
  importShaderContent: (opts) => MpvPlayerPlugin.importShaderContent(opts),
  deleteCustomShader: (name) => MpvPlayerPlugin.deleteCustomShader({ name }),
  listSubtitleFonts: () => MpvPlayerPlugin.listSubtitleFonts().catch(() => ({ ok: false, fonts: [] })),
  importSubtitleFont: (opts) => MpvPlayerPlugin.importSubtitleFont(opts),
  deleteSubtitleFont: (name) => MpvPlayerPlugin.deleteSubtitleFont({ name }),
  getSubtitleText: () => MpvPlayerPlugin.getSubtitleText().catch(() => ({ primary: '', secondary: '' })),
  enterPiP: (opts = {}) => MpvPlayerPlugin.enterPiP(opts),
  setThemeBackground: (opts = {}) => MpvPlayerPlugin.setThemeBackground(opts).catch(() => ({ ok: false })),
  onEvent: (callback) => {
    let removed = false
    let handle = null
    MpvPlayerPlugin.addListener('mpvEvent', (ev) => {
      if (!removed) callback(ev)
    }).then((h) => {
      if (removed) h?.remove?.()
      else handle = h
    })
    return () => {
      removed = true
      handle?.remove?.()
    }
  }
}