import './webviewPolyfills.js'
import { App as Capacitor } from '@capacitor/app'
import { Toast } from '@capacitor/toast'
import { Browser } from '@capacitor/browser'
import { LocalNotifications } from '@capacitor/local-notifications'
import { IntentUri } from 'capacitor-intent-uri'
import { Filesystem } from '@capacitor/filesystem'
import { development, keyboardVisible } from '../main/util.js'
import { SUPPORTS } from '../main/support.js'
import { ExtensionApprovals, FileManager, MediaSession, MpvPlayer, QrScanner, RemoteDiscovery, TvChannels } from '../main/plugin.js'
import { ipcWire } from '../main/ipc.js'
import { stageMessage } from '../../../common/modules/stageMessage.js'
import { SystemBars, SystemBarsStyle, SystemBarType } from '@capacitor/core'
import { ForegroundService, Importance, ServiceType } from '@capawesome-team/capacitor-android-foreground-service'
import { indexedDB as fakeIndexedDB } from 'fake-indexeddb'

if (typeof localStorage === 'undefined') {
  const data = {}
  globalThis.localStorage = {
    setItem: (k, v) => { data[k] = v },
    getItem: (k) => data[k] || null
  }
}

if (typeof indexedDB === 'undefined') {
  globalThis.indexedDB = fakeIndexedDB
}

// cordova screen orientation plugin is also used, and it patches global screen.orientation.lock

// Expose native Android libmpv Capacitor plugin on window.mpv (same bridge shape as Desktop Electron).
window.mpv = MpvPlayer
// Native SharedPreferences-backed pin store out of reach of extension Web Workers.
window.extensionApprovals = ExtensionApprovals
// Native Android LAN Library Sync bridge (same shape as Electron preload's window.lanSync).
let _androidLanSnapshotJson = '{"localList":null,"progress":[],"progressResets":{}}'
window.lanSync = {
  supported: true,
  configure: async (opts = {}) => {
    if (opts?.enabled === false) return RemoteDiscovery.stopLanSync()
    return RemoteDiscovery.startLanSync({
      deviceId: opts?.deviceId || '',
      deviceName: opts?.deviceName || '',
      deviceKind: opts?.deviceKind || (SUPPORTS.isTV ? 'tv' : 'mobile')
    })
  },
  syncSnapshot: async (snapshot) => {
    try {
      _androidLanSnapshotJson = JSON.stringify(snapshot || { localList: null, progress: [], progressResets: {} })
      const res = await RemoteDiscovery.updateLanSyncSnapshot({ snapshotJson: _androidLanSnapshotJson, revision: Date.now() })
      return Boolean(res?.ok)
    } catch {
      return false
    }
  },
  broadcastDelta: async (delta) => {
    try {
      const deltaJson = JSON.stringify(delta || {})
      const res = await RemoteDiscovery.broadcastLanSyncDelta({ deltaJson, snapshotJson: _androidLanSnapshotJson })
      return Boolean(res?.ok)
    } catch {
      return false
    }
  },
  triggerDiscovery: async () => {
    const res = await RemoteDiscovery.triggerLanSyncDiscovery()
    return Boolean(res?.ok)
  },
  getStatus: () => RemoteDiscovery.getLanSyncStatus(),
  onRemoteUpdate: (cb) => RemoteDiscovery.onLanSyncRemoteUpdate(cb),
  onPeersChange: (cb) => RemoteDiscovery.onLanSyncPeersChange(cb)
}

const STREAMING_FG_ID = 1001
ForegroundService.createNotificationChannel({
  id: 'external-playback',
  name: 'External Playback',
  description: 'Keeps Video Streaming To An External Player Active',
  importance: Importance.Min
})

const listeners = {}
let _port = null
let _resolvePort = null
let _portReady = new Promise(resolve => { _resolvePort = resolve })

function addListener(type, callback) {
  if (!listeners[type]) listeners[type] = []
  listeners[type].push(callback)
}

function send(type, data, transfer) {
  _portReady.then(() => _port.postMessage({ type, data }, transfer))
}

function sendIfReady(type, data, transfer) {
  if (!_port) return
  _port.postMessage({ type, data }, transfer)
}

function once(type, callback) {
  const wrapper = (data) => {
    callback(data)
    listeners[type] = listeners[type].filter(fn => fn !== wrapper)
  }
  if (!listeners[type]) listeners[type] = []
  listeners[type].push(wrapper)
}

window.torrent = {
  reload: () => { if (_port || !SUPPORTS.isTV) ipcWire.send('torrent:reload') },
  onCrash: (callback) => {}, // Currently not used for Capacitor...
  onRequest: (callback) => ipcWire.on('torrent:onRequest', (event, opts) => callback(opts)),
  debug: (debug) => sendIfReady('debug', debug),
  rescan: () => {
    if (SUPPORTS.isTV && !_port) return Promise.resolve()
    return new Promise(resolve => {
      once('rescan_done', resolve)
      send('rescan')
    })
  },
  scrape: (id, infoHashes) => {
    // On TV, nodejs-mobile is started lazily only for local torrent playback; skip passive tracker scraping while Node is asleep.
    if (SUPPORTS.isTV && !_port) return Promise.resolve([])
    return new Promise(resolve => {
      const finish = result => {
        listeners['scrape_done'] = (listeners['scrape_done'] || []).filter(fn => fn !== check)
        resolve(result)
      }
      function check(detail) {
        if (detail.id !== id) return
        finish(detail.result)
      }
      if (!listeners['scrape_done']) listeners['scrape_done'] = []
      listeners['scrape_done'].push(check)
      send('scrape', { id, infoHashes })
    })
  },
  stream: (id, hash, magnet, base64, wanted) => send('torrent', { id, hash, magnet, base64, wanted }),
  // The same message the desktop sends (common/modules/stageMessage.js): which episode it is for, the server's proven files
  // and the proof run were left out here, so the engine chose a pack's files by their names alone.
  stage: (id, hash, path, episodes, opts) => send('stage', stageMessage(id, hash, path, episodes, opts)),
  complete: (hash) => send('complete', hash),
  unload: (data) => sendIfReady('unload', data),
  untrack: (hash) => send('untrack', hash),
  untrackMany: (data) => send('untrack_many', data),
  pause: (hash) => send('pause', hash),
  resume: (hash) => send('resume', hash),
  setPriority: (hash, priority) => send('set_priority', { hash, priority }),
  dropEpisode: (hash, index) => send('drop_episode', { hash, index }),
  bringFile: (hash, index, confirmed) => send('bring_file', { hash, index, confirmed: confirmed === true }),
  leaveFile: (hash, index) => send('leave_file', { hash, index }),
  reannounce: (hash) => send('reannounce', hash),
  onStats: (callback) => addListener('activity', callback),
  onFiles: (callback) => addListener('files', callback),
  onSubtitles: (cbFiles) => addListener('subtitleFile', cbFiles),
  offSubtitles: () => { listeners['subtitleFile'] = [] },
  onProgress: (callback) => addListener('progress', callback),
  onCurrentStats: (callback) => addListener('stats', callback),
  onExternalReady: (callback) => { listeners['externalReady'] = [callback] },
  onExternalWatched: (callback) => { listeners['externalWatched'] = [callback] },
  onAndroidExternal: (callback) => { listeners['androidExternal'] = [callback] },
  // Which file of a download is which episode, as the engine proved it (the desktop bridge has had this; without it the
  // page's set-up stopped here and registered nothing after it: half-built audit 2026-11-12, HB09).
  onSeasonalFileMappings: (callback) => addListener('seasonalFileMappings', callback),
  onLoaded: (callback) => addListener('loaded', callback),
  onUntrack: (callback) => addListener('untrack', callback),
  onUntrackMany: (callback) => addListener('untrack_many', callback),
  onAway: (callback) => addListener('away', callback),
  onStage: (callback) => addListener('staging', callback),
  onSeed: (callback) => addListener('seeding', callback),
  onComplete: (callback) => addListener('completed', callback),
  onCompletedStats: (callback) => addListener('completedStats', callback),
  setPlayback: (current, external) => send('current', { current, external }),
  openDirectStream: (meta) => send('direct_open', meta),
  closeDirectStream: (shareId) => send('direct_close', { shareId }),
  sendDirectChunk: (msg) => send('direct_chunk', msg),
  sendDirectEnd: (msg) => send('direct_end', msg),
  sendDirectError: (msg) => send('direct_error', msg),
  onDirectRead: (callback) => addListener('direct_read', callback),
  onDirectCancel: (callback) => addListener('direct_cancel', callback),
  restoreSession: (staging, seeding, completed, current) => {
    if (staging) send('stage_all', staging)
    if (seeding) send('seed_all', seeding)
    if (completed) send('complete_all', completed)
    if (current) send('load', current)
  },
  launchExternal: (current) => send('externalPlay', { current }),
  proveOnDisk: (req) => sendIfReady('proveOnDisk', req),
  onSeasonalDiskProof: (callback) => addListener('seasonalDiskProof', callback),
  updateNetwork: (status) => sendIfReady('networking', status),
  updateSettings: (settings) => sendIfReady('settings', settings),
  onNotify: (callback) => {
    addListener('info', (detail) => callback('info', detail))
    addListener('warn', (detail) => callback('warn', detail))
    addListener('error', (detail) => callback('error', detail))
  },
  portRequest: async (settings) => {
    if (_port) {
      _port = null
      _portReady = new Promise(resolve => { _resolvePort = resolve })
    }
    _port = await ipcWire.invoke('torrent:portRequest', settings)
    _port.onmessage(({ data }) => {
      const cbs = listeners[data.type]
      if (cbs) cbs.forEach(callback => callback(data.data))
    })
    _resolvePort()
  },
  // Whether the engine is connected, and a wait for it with an end (as the desktop bridge; an automatic download asks before
  // it hands anything over).
  isPortReady: () => !!_port,
  whenPortReady: (timeoutMs = 8000) => {
    if (_port) return Promise.resolve(true)
    return Promise.race([
      _portReady.then(() => true),
      new Promise((_, reject) => { setTimeout(() => reject(new Error('WebTorrent port not ready')), timeoutMs) })
    ])
  }
}

window.common = {
  getAppVersion: async () => (await Capacitor.getInfo())?.version,
  getPlatformInfo: () => ({
    platform: globalThis.cordova?.platformId,
    arch: navigator.platform?.split(' ')?.[1],
    development
  }),
  getDeviceInfo: async () => ipcWire.invoke('common:getDeviceInfo'),
  exportLog: async () => ipcWire.invoke('common:exportLog'),
  resetLog: async () => ipcWire.invoke('common:resetLog'),
  notify: (opts) => ipcWire.send('common:notify', opts),
  windowReady: () => ipcWire.send('common:windowReady'),
  openURI: async (uri) => {
    // Never open external web links on Android TV (many TVs have no browser; keep users inside the TV app).
    if (SUPPORTS.isTV) return
    const raw = String(uri || '').trim()
    try {
      const parsed = new URL(raw)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return
      return Browser.open({ url: parsed.href })
    } catch {}
  },
  pickFile: async (title) => '', // Currently not used for Capacitor...
  pickFolder: async (title) => ipcWire.invoke('common:pickFolder'),
  linkAccount: async (uri) => {
    // On Android TV, OAuth is only performed via Shiru PC pairing (never open an external browser).
    if (SUPPORTS.isTV) return null
    const raw = String(uri || '').trim()
    try {
      const parsed = new URL(raw)
      const allowedHosts = new Set(['anilist.co', 'www.anilist.co', 'myanimelist.net', 'www.myanimelist.net'])
      if (parsed.protocol !== 'https:' || !allowedHosts.has(parsed.hostname.toLowerCase())) return null
      Browser.open({ url: parsed.href })
    } catch {}
    return null // no token
  },
  handleProtocol: (data) => ipcWire.send('common:handleProtocol', data),
  setUpdateChannel: (channel) => ipcWire.send('common:setUpdateChannel', channel),
  checkForUpdates: (channel) => ipcWire.send('common:checkForUpdates', channel),
  onUpdateAvailable: (callback) => ipcWire.on('common:onUpdateAvailable', (event, updateVersion) => callback(updateVersion)),
  onUpdateDownloaded: (callback) => {}, // Currently not used in updating for Capacitor...
  onUpdateProgress: (callback) => ipcWire.on('common:onUpdateProgress', (event, progress) => callback(progress)),
  onUpdateAborted: (callback) => ipcWire.on('common:onUpdateAborted', (event, aborted) => callback(aborted)),
  quitAndInstall: () => ipcWire.send('common:quitAndInstall'),
  onLobbyInvite: (callback) => ipcWire.on('common:onLobbyInvite', (event, link, fromApp) => callback(link, fromApp)),
  onRequestPage: (callback) => ipcWire.on('common:onRequestPage', (event, page) => callback(page)),
  onRequestModal: (callback) => ipcWire.on('common:onRequestModal', (event, modal, opts) => callback(modal, opts)),
  onProviderToken: (callback) => ipcWire.on('common:onProviderToken', (event, provider, opts) => callback(provider, opts)),
  onRequestPlay: (callback) => ipcWire.on('common:onRequestPlay', (event, opts) => callback(opts))
}

window.android = {
  /**
   * Sends the app to the background.
   *
   * Any type of force exit of the app causes WebView to crash (e.g. #exitApp), this is a WebView bug!
   * The next time the user tries to open the app, it will forcibly close requiring them to open it again...
   * We prefer to use #minimizeApp instead as it is a safe paused state.
   */
  minimize: () => Capacitor.minimizeApp(),
  /** Closes the app. */
  exit: () => Capacitor.exitApp(),
  /**
   * Displays a native toast notification.
   * @param {string} text The message to display.
   * @param {'short'|'long'} duration How long the toast is visible.
   */
  toast: async (text, duration = 'short') => await Toast.show({ text, duration, position: 'bottom' }),
  /**
   * Listens for system back button presses.
   *
   * @param {(event: any) => void} callback
   */
  onBackButton: (callback) => Capacitor.addListener('backButton', callback),
  /**
   * Listens for the app moving between the foreground and background.
   * @param {(isActive: boolean) => void} callback
   */
  onAppStateChange: (callback) => Capacitor.addListener('appStateChange', ({ isActive }) => callback(isActive)),
  /**
   * Listens for native Android PiP mode changes.
   * @param {(isInPictureInPictureMode: boolean) => void} callback
   */
  onPictureInPictureModeChanged: (callback) => MediaSession.onPictureInPictureModeChanged(callback),
  /**
   * Listens for playback actions from Android media controls.
   * @param {(action: 'play' | 'pause' | 'last' | 'next' | 'seek', position?: number) => void} callback
   */
  onMediaAction: (callback) => MediaSession.onAction(callback),
  /**
   * Activates Android media controls and keeps their playback state in sync.
   * @param {{ active: boolean, playing?: boolean, title?: string, subtitle?: string, artwork?: string, position?: number, duration?: number, playbackRate?: number, hasLast?: boolean, hasNext?: boolean }} state
   */
  setMediaSession: (state) => MediaSession.setPlaybackState(state),
  /** Brings the player activity out of PiP and back to the foreground. */
  exitPiP: () => MediaSession.exitPiP(),
  /** Hides the status bar if the keyboard is not visible. */
  hideStatusBar: () => {
    if (!keyboardVisible) SystemBars.hide({ bar: SystemBarType.StatusBar })
  },
  /** Restores the edge-to-edge transparent status bar on Android phones. */
  showStatusBar: () => {
    SystemBars.show({ bar: SystemBarType.StatusBar })
  },
  /**
   * Sets the system bar icon and text style to light or dark.
   *
   * @param {'LIGHT' | 'DARK'} style The style to apply to the system bars.
   */
  setSystemStyle: (style) => SystemBars.setStyle({ style: style === 'LIGHT' ? SystemBarsStyle.Light : SystemBarsStyle.Dark }),
  /**
   * Requests "All Files" access permission when needed, resolves with granted `true` if access is granted, or `false` if denied.
   *
   * @returns {Promise<{ granted: boolean, error?: string | null }>} Resolves with granted `true` when access is granted, otherwise `false`.
   */
  requestFileAccess: async () => {
    if ((await Filesystem.requestPermissions()).publicStorage !== 'granted') return { granted: false, error: 'Shiru is not allowed to read and write in the download folder. Close this message to open the permission screen.' }
    else if (await FileManager.hasAllFilesAccess()) return { granted: true }
    try {
      await FileManager.requestAllFilesAccess()
    } catch {
      return { granted: false, error: 'Unable to open "All files access" settings on this device.' }
    }
    return new Promise((resolve) => {
      const listener = Capacitor.addListener('appStateChange', async (state) => {
        if (state.isActive) {
          listener.remove()
          if (await FileManager.hasAllFilesAccess()) resolve({ granted: true })
          else resolve({ granted: false, error: 'To use another download folder, allow "All files access" for Shiru. Close this message to open that screen.' })
        }
      })
    })
  },
  /**
   * Launches an external playback intent and shows a foreground service while playback is active, resolves when the app returns to the foreground.
   *
   * @param {string} url - The intent URL to launch externally.
   * @returns {Promise<void>} Resolves when the app returns and the service stops.
   */
  launchExternal: async (url) => {
    try {
      await ForegroundService.startForegroundService({
        id: STREAMING_FG_ID,
        title: 'External Playback',
        body: 'Delivering Content To Your External Player',
        smallIcon: 'ic_filled',
        notificationChannelId: 'external-playback',
        serviceType: ServiceType.MediaPlayback,
        silent: true
      })
    } catch {}
    try {
      await IntentUri.openUri({ url })
    } finally {
      await ForegroundService.stopForegroundService().catch(() => {})
    }
  },
  discoverRemoteServers: (timeoutMs = 1400) => RemoteDiscovery.discover(timeoutMs),
  mediaServerFetch: (opts) => RemoteDiscovery.mediaServerFetch(opts),
  startRemoteEvents: (opts) => RemoteDiscovery.startRemoteEvents(opts),
  stopRemoteEvents: () => RemoteDiscovery.stopRemoteEvents(),
  onRemoteSseEvent: (callback) => RemoteDiscovery.onRemoteSseEvent(callback),
  onRemoteSseState: (callback) => RemoteDiscovery.onRemoteSseState(callback),
  wakeOnLan: (mac) => RemoteDiscovery.wakeOnLan(mac),
  startWolRelay: (opts) => RemoteDiscovery.startWolRelay(opts),
  stopWolRelay: () => RemoteDiscovery.stopWolRelay(),
  getWolRelayStatus: () => RemoteDiscovery.getWolRelayStatus(),
  getDeviceSetupStatus: () => RemoteDiscovery.getDeviceSetupStatus(),
  getNetworkTransport: () => RemoteDiscovery.getNetworkTransport(),
  onNetworkTransportChange: (callback) => RemoteDiscovery.onNetworkTransportChange(callback),
  openTailscaleSetup: () => RemoteDiscovery.openTailscaleSetup(),
  openBatterySettings: () => RemoteDiscovery.openBatterySettings(),
  openPowerSettings: () => RemoteDiscovery.openPowerSettings(),
  scanQrCode: () => QrScanner.scan(),
  startVoiceSearch: (prompt = 'Search anime by voice') => RemoteDiscovery.startVoiceSearch(prompt),
  updateResumeShortcut: (opts = {}) => RemoteDiscovery.updateResumeShortcut(opts),
  notifyNewRemoteEpisode: async ({ title = 'New episode ready on PC', body = '' } = {}) => {
    try {
      const perm = await LocalNotifications.checkPermissions()
      if (perm?.display !== 'granted') {
        const req = await LocalNotifications.requestPermissions()
        if (req?.display !== 'granted') return false
      }
      await LocalNotifications.schedule({
        notifications: [{
          id: Math.floor(Date.now() % 2147480000),
          title: String(title).slice(0, 100),
          body: String(body).slice(0, 220),
          smallIcon: 'ic_filled'
        }]
      })
      return true
    } catch {
      return false
    }
  },
  // "My calendar" session reminders (common/modules/seasonal/watchCalendar.js): the ones handed over before are taken back, then
  // the next ones are scheduled with Android, so they show with Shiru closed. Each session keeps one id across reschedules.
  scheduleCalendarReminders: async (items = []) => {
    const IDS_KEY = 'shiru-calendar-reminder-ids'
    const idOf = (item) => {
      const text = `${item?.planId}:${item?.exKey}`
      let hash = 2166136261
      for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i)
        hash = Math.imul(hash, 16777619)
      }
      return 700_000_000 + ((hash >>> 0) % 100_000_000)
    }
    try {
      let previous = []
      try { previous = JSON.parse(localStorage.getItem(IDS_KEY) || '[]') } catch {}
      previous = Array.isArray(previous) ? previous.filter((id) => Number.isInteger(id)) : []
      if (previous.length) {
        await LocalNotifications.cancel({ notifications: previous.map((id) => ({ id })) }).catch(() => {})
        try { localStorage.setItem(IDS_KEY, '[]') } catch {}
      }
      const due = (Array.isArray(items) ? items : []).filter((item) => Number(item?.fireAtMs) > Date.now() && Number(item?.mediaId) > 0)
      if (!due.length) return true
      const perm = await LocalNotifications.checkPermissions()
      if (perm?.display !== 'granted') return false
      const seen = new Set()
      const notifications = []
      for (const item of due) {
        const id = idOf(item)
        if (seen.has(id)) continue
        seen.add(id)
        const link = `shiru://anime/${Number(item.mediaId)}`
        notifications.push({
          id,
          title: String(item.title || 'My calendar').slice(0, 100),
          body: String(item.body || '').slice(0, 220),
          smallIcon: 'ic_filled',
          schedule: { at: new Date(Number(item.fireAtMs)), allowWhileIdle: true },
          actionTypeId: 'view_anime',
          extra: { buttons: [{ text: 'View Anime', activation: link }] }
        })
      }
      await LocalNotifications.schedule({ notifications })
      try { localStorage.setItem(IDS_KEY, JSON.stringify(notifications.map((n) => n.id))) } catch {}
      return true
    } catch {
      return false
    }
  },
  syncTvWatchNext: (programs = []) => TvChannels.syncWatchNext(programs),
  syncTvPreviewChannel: (programs = [], channelTitle = 'Shiru: Library & Airing') => TvChannels.syncPreviewChannel(programs, channelTitle)
}