import * as electron from 'electron'
const { contextBridge, ipcRenderer, sharedTexture, webUtils } = electron
import { makePortGate } from './portGate.js'
import { stageMessage } from '../../../common/modules/stageMessage.js'

// Record OS-backed file paths from real trusted drop events inside preload's isolated world so
// renderer code can open user-dropped videos without being able to forge arbitrary disk paths.
let _lastTrustedDrop = { at: 0, paths: new Set() }
if (typeof window !== 'undefined' && typeof webUtils?.getPathForFile === 'function') {
  window.addEventListener('drop', (e) => {
    if (!e?.isTrusted) return
    const files = e.dataTransfer?.files
    if (!files || !files.length) return
    const paths = new Set()
    for (const f of Array.from(files)) {
      try {
        const p = webUtils.getPathForFile(f)
        if (p) paths.add(p)
      } catch (_) {}
    }
    if (paths.size) _lastTrustedDrop = { at: Date.now(), paths }
  }, true)
}

const listeners = {}
let _port = null
let _portConnected = false
// What a message to the engine waits on until a port is attached (portGate.js: messages sent while the engine is away go out when
// it is back, however many reconnect tries that takes).
const _portGate = makePortGate()
let _portEpoch = 0
let _portListener = null
let _portRequest = null
let _portRequestEpoch = 0
let _portRequestListener = null
let _portRequestReject = null
function addListener(type, callback) {
  if (!listeners[type]) listeners[type] = []
  listeners[type].push(callback)
}

function send(type, data, transfer) {
  _portGate.ready.then(() => {
    if (!_port) return
    _port.postMessage({ type, data }, transfer)
  })
}

function once(type, callback) {
  const wrapper = (data) => {
    callback(data)
    listeners[type] = listeners[type].filter(fn => fn !== wrapper)
  }
  if (!listeners[type]) listeners[type] = []
  listeners[type].push(wrapper)
}

function detachPort () {
  const previous = _port
  const previousListener = _portListener
  _portEpoch += 1
  _port = null
  _portConnected = false
  _portListener = null
  if (previous && previousListener) {
    try { previous.removeEventListener('message', previousListener) } catch (_) {}
  }
  try { previous?.close?.() } catch (_) {}
  // A reconnect must not let sends await an already-resolved port promise from the old
  // worker. New callers wait for the newly attached MessagePort instead; callers already
  // waiting (no port was attached) keep waiting for it.
  _portGate.close()
}

function attachPort (port) {
  if (!port) return
  if (_port && _port !== port) detachPort()
  const epoch = ++_portEpoch
  _port = port
  _portConnected = true
  const onMessage = ({ data }) => {
    // Closing a MessagePort does not guarantee a queued event cannot run. Ignore every
    // event that was registered by an older port incarnation.
    if (_port !== port || _portEpoch !== epoch || !data || typeof data.type !== 'string') return
    const cbs = listeners[data.type]
    if (cbs) cbs.forEach(callback => callback(data.data))
  }
  _portListener = onMessage
  _port.addEventListener('message', onMessage)
  _port.start()
  _portGate.open()
}

function clearPendingPortRequestListener (listener = _portRequestListener) {
  if (!listener || _portRequestListener !== listener) return
  ipcRenderer.removeListener('electron:torrentPort', listener)
  _portRequestListener = null
}

/**
 * A crashed worker invalidates both the attached port and a handshake that may be waiting
 * for its reply. Remove the old IPC listener before a reconnect begins: otherwise Electron
 * can deliver the new port to the stale listener first. A stale listener deliberately does
 * not close an arriving port because it may be the new request's shared delivery event.
 */
function cancelPendingPortRequest (message = 'WebTorrent port request was superseded') {
  _portRequestEpoch += 1
  clearPendingPortRequestListener()
  const reject = _portRequestReject
  _portRequestReject = null
  _portRequest = null
  reject?.(new Error(message))
}

function requestTorrentPort (settings) {
  if (_portRequest) return _portRequest
  detachPort()
  const requestEpoch = ++_portRequestEpoch
  const request = new Promise((resolve, reject) => {
    const onPort = ({ ports }) => {
      // It should normally have been removed by cancellation. If an already queued IPC
      // event still calls it, leave its port alone so a current listener can attach it.
      if (requestEpoch !== _portRequestEpoch || _portRequestListener !== onPort) return
      _portRequestListener = null
      _portRequestReject = null
      const port = ports?.[0]
      if (!port) {
        reject(new Error('WebTorrent port response did not include a MessagePort'))
        return
      }
      attachPort(port)
      resolve()
    }
    _portRequestListener = onPort
    _portRequestReject = reject
    ipcRenderer.once('electron:torrentPort', onPort)
    ipcRenderer.invoke('torrent:portRequest', settings).catch((err) => {
      if (_portRequestListener !== onPort) return
      clearPendingPortRequestListener(onPort)
      _portRequestReject = null
      reject(err)
    })
  })
  _portRequest = request
  request.finally(() => {
    if (_portRequest === request) _portRequest = null
  }).catch(() => {})
  return request
}

contextBridge.exposeInMainWorld('torrent', {
  reload: () => ipcRenderer.send('torrent:reload'),
  onCrash: (callback) => {
    const handler = (_event, ...args) => {
      cancelPendingPortRequest('WebTorrent worker crashed while its port was connecting')
      detachPort()
      callback(...args)
    }
    ipcRenderer.on('torrent:onCrash', handler)
    return () => ipcRenderer.removeListener('torrent:onCrash', handler)
  },
  onRequest: (callback) => {
    const handler = (_event, updateVersion) => callback(updateVersion)
    ipcRenderer.on('torrent:onRequest', handler)
    return () => ipcRenderer.removeListener('torrent:onRequest', handler)
  },
  debug: (debug) => send('debug', debug),
  rescan: () => new Promise(resolve => {
    let settled = false
    const onDone = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      listeners['rescan_done'] = (listeners['rescan_done'] || []).filter(fn => fn !== onDone)
      resolve(result)
    }
    const timer = setTimeout(() => onDone(null), 60_000)
    if (!listeners['rescan_done']) listeners['rescan_done'] = []
    listeners['rescan_done'].push(onDone)
    send('rescan')
  }),
  scrape: (id, infoHashes) => new Promise(resolve => {
    let settled = false
    const finish = result => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      listeners['scrape_done'] = (listeners['scrape_done'] || []).filter(fn => fn !== check)
      resolve(result)
    }
    const timer = setTimeout(() => finish(null), 30_000)
    function check(detail) {
      if (detail.id !== id) return
      finish(detail.result)
    }
    if (!listeners['scrape_done']) listeners['scrape_done'] = []
    listeners['scrape_done'].push(check)
    send('scrape', { id, infoHashes })
  }),
  torboxCheckCached: (hashes) => new Promise(resolve => {
    const id = `tb-cache-${Date.now()}-${Math.random().toString(36).slice(2)}`
    let settled = false
    const finish = result => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      listeners['torbox_check_cached_done'] = (listeners['torbox_check_cached_done'] || []).filter(fn => fn !== check)
      resolve(result && typeof result === 'object' ? result : {})
    }
    const timer = setTimeout(() => finish({}), 10_000)
    function check (detail) {
      if (detail?.id !== id) return
      finish(detail.result)
    }
    if (!listeners['torbox_check_cached_done']) listeners['torbox_check_cached_done'] = []
    listeners['torbox_check_cached_done'].push(check)
    send('torbox_check_cached', { id, hashes: Array.isArray(hashes) ? hashes : [] })
  }),
  torboxTestKey: (apiKey) => new Promise(resolve => {
    const id = `tb-test-${Date.now()}-${Math.random().toString(36).slice(2)}`
    let settled = false
    const finish = result => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      listeners['torbox_test_key_done'] = (listeners['torbox_test_key_done'] || []).filter(fn => fn !== check)
      resolve(result || { ok: false, error: 'Timed out waiting for TorBox' })
    }
    const timer = setTimeout(() => finish({ ok: false, error: 'Timed out waiting for TorBox' }), 15_000)
    function check (detail) {
      if (detail?.id !== id) return
      finish(detail.result)
    }
    if (!listeners['torbox_test_key_done']) listeners['torbox_test_key_done'] = []
    listeners['torbox_test_key_done'].push(check)
    send('torbox_test_key', { id, apiKey: String(apiKey || '') })
  }),
  relayTest: ({ url = '', token = '' } = {}) => new Promise(resolve => {
    const id = `relay-test-${Date.now()}-${Math.random().toString(36).slice(2)}`
    let settled = false
    const finish = result => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      listeners['relay_test_done'] = (listeners['relay_test_done'] || []).filter(fn => fn !== check)
      resolve(result || { ok: false, error: 'Timed out waiting for download server' })
    }
    const timer = setTimeout(() => finish({ ok: false, error: 'Timed out waiting for download server' }), 15_000)
    function check (detail) {
      if (detail?.id !== id) return
      finish(detail.result)
    }
    if (!listeners['relay_test_done']) listeners['relay_test_done'] = []
    listeners['relay_test_done'].push(check)
    send('relay_test', { id, url: String(url || ''), token: String(token || '') })
  }),
  stream: (id, hash, magnet, base64, wanted) => send('torrent', { id, hash, magnet, base64, wanted }),
  // What goes to the engine is made in one place for the desktop and Android (common/modules/stageMessage.js).
  stage: (id, hash, path, episodes, opts) => send('stage', stageMessage(id, hash, path, episodes, opts)),
  complete: (hash) => send('complete', hash),
  unload: (data) => send('unload', data),
  untrack: (hash) => send('untrack', hash),
  untrackMany: (data) => send('untrack_many', data),
  pause: (hash) => send('pause', hash),
  resume: (hash) => send('resume', hash),
  setPriority: (hash, priority) => send('set_priority', { hash, priority }),
  dropEpisode: (hash, index) => send('drop_episode', { hash, index }),
  dropPaths: (hash, paths) => send('drop_paths', { hash, paths }),
  bringFile: (hash, index, confirmed) => send('bring_file', { hash, index, confirmed: confirmed === true }),
  leaveFile: (hash, index) => send('leave_file', { hash, index }),
  reannounce: (hash) => send('reannounce', hash),
  onStats: (callback) => addListener('activity', callback),
  onFiles: (callback) => addListener('files', callback),
  onSeasonalFileMappings: (callback) => addListener('seasonalFileMappings', callback),
  // A downloaded episode's file confirmed from the disk (client/lib/diskProof.js): the question, and the engine's yes or no.
  proveOnDisk: (data) => send('proveOnDisk', {
    hash: String(data?.hash || ''),
    targetMediaId: Number(data?.targetMediaId),
    targetEpisode: Number(data?.targetEpisode),
    seasonalProofSessionId: String(data?.seasonalProofSessionId || ''),
    seasonalProofRunId: String(data?.seasonalProofRunId || '')
  }),
  onSeasonalDiskProof: (callback) => addListener('seasonalDiskProof', callback),
  onSubtitles: (cbFiles) => addListener('subtitleFile', cbFiles),
  offSubtitles: () => { listeners['subtitleFile'] = [] },
  onProgress: (callback) => addListener('progress', callback),
  onCurrentStats: (callback) => addListener('stats', callback),
  onExternalReady: (callback) => listeners['externalReady'] = [callback],
  onExternalWatched: (callback) => listeners['externalWatched'] = [callback],
  onAndroidExternal: (callback) => listeners['androidExternal'] = [callback],
  onLoaded: (callback) => addListener('loaded', callback),
  onUntrack: (callback) => addListener('untrack', callback),
  onUntrackMany: (callback) => addListener('untrack_many', callback),
  onAway: (callback) => addListener('away', callback),
  onRefused: (callback) => addListener('refused', callback),
  onStage: (callback) => addListener('staging', callback),
  onSeed: (callback) => addListener('seeding', callback),
  onComplete: (callback) => addListener('completed', callback),
  onCompletedStats: (callback) => addListener('completedStats', callback),
  setPlayback: (current, external) => send('current', { current, external }),
  openDirectStream: (meta) => send('direct_open', meta),
  closeDirectStream: (shareId) => send('direct_close', { shareId }),
  sendDirectChunk: (msg, transfer) => send('direct_chunk', msg, transfer),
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
  updateNetwork: (status) => send('networking', status),
  updateSettings: (settings) => send('settings', settings),
  onNotify: (callback) => {
    addListener('info', (detail) => callback('info', detail))
    addListener('warn', (detail) => callback('warn', detail))
    addListener('error', (detail) => callback('error', detail))
  },
  portRequest: (settings) => requestTorrentPort(settings),
  isPortReady: () => _portConnected && !!_port,
  whenPortReady: (timeoutMs = 8000) => {
    if (_portConnected && _port) return Promise.resolve(true)
    return Promise.race([
      _portGate.ready.then(() => true),
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error('WebTorrent port not ready')), timeoutMs)
      })
    ])
  }
})

const _argv = Array.isArray(process.argv) ? process.argv : []
const _isDev = _argv.includes('--shiro-dev')
const _rawEmulate = _isDev
  ? String((_argv.find((a) => typeof a === 'string' && a.startsWith('--shiro-emulate=')) || '').slice('--shiro-emulate='.length)).trim().toLowerCase()
  : ''
const _emulate = (_rawEmulate === 'mobile' || _rawEmulate === 'tv') ? _rawEmulate : ''

contextBridge.exposeInMainWorld('common', {
  getAppVersion: () => ipcRenderer.invoke('common:getAppVersion'),
  getPlatformInfo: () => ({
    platform: process.platform,
    arch: process.arch,
    flatpak: process.env.FLATPAK_ID,
    session: process.env.XDG_SESSION_TYPE || '',
    development: _isDev,
    emulate: _emulate,
    manualInstall: process.platform === 'darwin' || !!process.env.FLATPAK_ID || !!process.env.PORTABLE_EXECUTABLE_FILE
  }),
  getDeviceInfo: () => ipcRenderer.invoke('common:getDeviceInfo'),
  exportLog: () => ipcRenderer.invoke('common:exportLog'),
  resetLog: () => ipcRenderer.invoke('common:resetLog'),
  hideInLog: (texts) => ipcRenderer.send('common:hideInLog', texts),
  notify: (opts) => ipcRenderer.send('common:notify', opts),
  windowReady: () => ipcRenderer.send('common:windowReady'),
  openURI: (uri) => ipcRenderer.invoke('common:openURI', uri),
  malTrailers: (idMal) => ipcRenderer.invoke('common:malTrailers', idMal),
  animeThemes: (idAnilist, idMal) => ipcRenderer.invoke('common:animeThemes', idAnilist, idMal),
  malEpisodes: (idMal, page) => ipcRenderer.invoke('common:malEpisodes', idMal, page),
  extensionFetch: (url, options) => ipcRenderer.invoke('common:extensionFetch', url, options),
  pickFile: (title) => ipcRenderer.invoke('common:pickFile', title),
  pickVideoFile: (title, defaultPath) => ipcRenderer.invoke('common:pickVideoFile', title, defaultPath),
  openLocalVideo: (filePath) => ipcRenderer.invoke('common:openLocalVideo', filePath),
  openDroppedVideo: (file) => {
    if (!file || typeof webUtils?.getPathForFile !== 'function') {
      return Promise.resolve({ ok: false, error: 'Could not read dropped video file' })
    }
    let filePath = ''
    try { filePath = webUtils.getPathForFile(file) || '' } catch (_) {}
    if (!filePath || (Date.now() - _lastTrustedDrop.at) > 5000 || !_lastTrustedDrop.paths.has(filePath)) {
      return Promise.resolve({ ok: false, error: 'Could not verify dropped video file' })
    }
    return ipcRenderer.invoke('common:openDroppedVideo', filePath)
  },
  pickFolder: (title) => ipcRenderer.invoke('common:pickFolder', title),
  pickExtensionFolder: (title) => ipcRenderer.invoke('common:pickExtensionFolder', title),
  listVideoFiles: (roots) => ipcRenderer.invoke('common:listVideoFiles', roots),
  listAudioFiles: (roots) => ipcRenderer.invoke('common:listAudioFiles', roots),
  listSiblingAudio: (videoPath) => ipcRenderer.invoke('common:listSiblingAudio', videoPath),
  // The Library's folders are watched by the main process; the page is told when a video appears or goes there.
  watchLibraryFolders: (roots) => ipcRenderer.invoke('common:watchLibraryFolders', roots),
  onLibraryFoldersChanged: (callback) => {
    const handler = () => callback()
    ipcRenderer.on('common:onLibraryFoldersChanged', handler)
    return () => ipcRenderer.removeListener('common:onLibraryFoldersChanged', handler)
  },
  onPowerSuspend: (callback) => {
    const handler = () => callback()
    ipcRenderer.on('common:onPowerSuspend', handler)
    return () => ipcRenderer.removeListener('common:onPowerSuspend', handler)
  },
  onPowerResume: (callback) => {
    const handler = () => callback()
    ipcRenderer.on('common:onPowerResume', handler)
    return () => ipcRenderer.removeListener('common:onPowerResume', handler)
  },
  // The viewer's hand-set date and time patterns (main/datePatterns.js), answered at once: the first dates are written by them.
  datePatterns: () => { try { return ipcRenderer.sendSync('common:datePatterns') } catch (_) { return null } },
  // Only inside folders picked with pickFolder on this computer (the main process keeps the list, libraryFs.js).
  deleteFiles: (paths) => ipcRenderer.invoke('common:deleteFiles', paths),
  diskSpace: () => ipcRenderer.invoke('common:diskSpace'),
  diskSpaceFor: (folderPath) => ipcRenderer.invoke('common:diskSpaceFor', folderPath),
  defaultDownloadFolder: () => ipcRenderer.invoke('common:defaultDownloadFolder'),
  revealInFolder: (filePath) => ipcRenderer.invoke('common:revealInFolder', filePath),
  pathExists: (filePath) => ipcRenderer.invoke('common:pathExists', filePath),
  linkAccount: (uri) => ipcRenderer.invoke('common:linkAccount', uri),
  handleProtocol: (data) => ipcRenderer.send('common:handleProtocol', data),
  setUpdateChannel: (channel) => ipcRenderer.send('common:setUpdateChannel', channel),
  checkForUpdates: (channel) => ipcRenderer.send('common:checkForUpdates', channel),
  onUpdateAvailable: (callback) => {
    const handler = (_event, updateVersion) => callback(updateVersion)
    ipcRenderer.on('common:onUpdateAvailable', handler)
    return () => ipcRenderer.removeListener('common:onUpdateAvailable', handler)
  },
  onUpdateDownloaded: (callback) => {
    const handler = (_event, updateVersion) => callback(updateVersion)
    ipcRenderer.on('common:onUpdateDownloaded', handler)
    return () => ipcRenderer.removeListener('common:onUpdateDownloaded', handler)
  },
  onUpdateProgress: (callback) => () => {}, // Currently not used in updating for Electron...
  onUpdateAborted: (callback) => {
    const handler = (_event, aborted) => callback(aborted)
    ipcRenderer.on('common:onUpdateAborted', handler)
    return () => ipcRenderer.removeListener('common:onUpdateAborted', handler)
  },
  onUpdateRefused: (callback) => {
    const handler = (_event, sentence) => callback(sentence)
    ipcRenderer.on('common:onUpdateRefused', handler)
    return () => ipcRenderer.removeListener('common:onUpdateRefused', handler)
  },
  quitAndInstall: () => ipcRenderer.send('common:quitAndInstall'),
  onLobbyInvite: (callback) => {
    const handler = (_event, link, fromApp) => callback(link, fromApp)
    ipcRenderer.on('common:onLobbyInvite', handler)
    return () => ipcRenderer.removeListener('common:onLobbyInvite', handler)
  },
  onPairingLink: (callback) => {
    const handler = (_event, uri, fromApp) => callback(uri, fromApp)
    ipcRenderer.on('common:onPairingLink', handler)
    return () => ipcRenderer.removeListener('common:onPairingLink', handler)
  },
  onRequestPage: (callback) => {
    const handler = (_event, page) => callback(page)
    ipcRenderer.on('common:onRequestPage', handler)
    return () => ipcRenderer.removeListener('common:onRequestPage', handler)
  },
  onRequestModal: (callback) => {
    const handler = (_event, modal, opts) => callback(modal, opts)
    ipcRenderer.on('common:onRequestModal', handler)
    return () => ipcRenderer.removeListener('common:onRequestModal', handler)
  },
  onProviderToken: (callback) => {
    const handler = (_event, provider, opts) => callback(provider, opts)
    ipcRenderer.on('common:onProviderToken', handler)
    return () => ipcRenderer.removeListener('common:onProviderToken', handler)
  },
  onRequestPlay: (callback) => {
    const handler = (_event, opts) => callback(opts)
    ipcRenderer.on('common:onRequestPlay', handler)
    return () => ipcRenderer.removeListener('common:onRequestPlay', handler)
  }
})

if (_emulate) {
  const _emulatedBackListeners = new Set()
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented) return
      if (e.key === 'BrowserBack' || (e.altKey && e.key === 'ArrowLeft')) {
        e.preventDefault()
        for (const cb of _emulatedBackListeners) {
          try { cb() } catch {}
        }
      }
    })
  }
  contextBridge.exposeInMainWorld('android', {
    onBackButton: (callback) => {
      if (typeof callback === 'function') _emulatedBackListeners.add(callback)
    },
    toast: async (message) => { console.info(`[Shiro ${_emulate} toast]`, message) },
    minimize: () => ipcRenderer.send('minimize'),
    exit: () => ipcRenderer.send('electron:Exit')
  })
}

// The viewer's answers about extensions, kept by the main process (main/extensionApprovals.js): the page's window can ask,
// an extension's worker cannot.
contextBridge.exposeInMainWorld('extensionApprovals', {
  load: () => ipcRenderer.invoke('extension-approvals:load'),
  save: (name, value) => ipcRenderer.invoke('extension-approvals:save', name, value),
  moveIn: (records) => ipcRenderer.invoke('extension-approvals:moveIn', records)
})

contextBridge.exposeInMainWorld('syncplay', {
  connect: (opts) => ipcRenderer.invoke('syncplay:connect', opts),
  disconnect: () => ipcRenderer.invoke('syncplay:disconnect'),
  getState: () => ipcRenderer.invoke('syncplay:getState'),
  setPlaystate: (state) => ipcRenderer.send('syncplay:setPlaystate', state),
  updatePosition: (state) => ipcRenderer.send('syncplay:updatePosition', state),
  setFile: (file) => ipcRenderer.send('syncplay:setFile', file),
  sendChat: (message) => ipcRenderer.invoke('syncplay:sendChat', message),
  setReady: (isReady, manuallyInitiated = true) => ipcRenderer.invoke('syncplay:setReady', { isReady, manuallyInitiated }),
  changeRoom: (room) => ipcRenderer.invoke('syncplay:changeRoom', room),
  authenticateController: (password, room) => ipcRenderer.invoke('syncplay:authenticateController', { password, room }),
  setPlaylist: (files) => ipcRenderer.invoke('syncplay:setPlaylist', files),
  setPlaylistIndex: (index) => ipcRenderer.invoke('syncplay:setPlaylistIndex', index),
  onEvent: (callback) => {
    const handler = (_event, data) => callback(data)
    ipcRenderer.on('syncplay:event', handler)
    return () => ipcRenderer.removeListener('syncplay:event', handler)
  }
})

contextBridge.exposeInMainWorld('electron', {
  exit: () => ipcRenderer.send('electron:Exit'),
  cacheFlushed: () => ipcRenderer.send('electron:cacheFlushed'),
  setDoH: (url) => ipcRenderer.send('electron:setDoH', url),
  getAngle: () => ipcRenderer.invoke('electron:getAngle'),
  setAngle: (angle) => ipcRenderer.send('electron:setAngle', angle),
  setTheme: (preset, backgroundColor) => ipcRenderer.send('electron:setTheme', preset, backgroundColor),
  isMinimized: () => ipcRenderer.invoke('electron:isMinimized'),
  isFullScreen: () => ipcRenderer.invoke('electron:isFullScreen'),
  onMinimize: (callback) => {
    const handler = (_event, isMinimized) => callback(isMinimized)
    ipcRenderer.on('electron:onMinimize', handler)
    return () => ipcRenderer.removeListener('electron:onMinimize', handler)
  },
  onFullScreen: (callback) => {
    const handler = (_event, isFullScreen) => callback(isFullScreen)
    ipcRenderer.on('electron:onFullScreen', handler)
    return () => ipcRenderer.removeListener('electron:onFullScreen', handler)
  },
  hideWindow: () => ipcRenderer.send('electron:hideWindow'),
  showAndFocus: () => ipcRenderer.send('electron:showAndFocus'),
  onExitIntent: (callback) => {
    const handler = (_event, ...args) => callback(...args)
    ipcRenderer.on('electron:onExitIntent', handler)
    return () => ipcRenderer.removeListener('electron:onExitIntent', handler)
  },
  onFlushCache: (callback) => {
    const handler = (_event, ...args) => callback(...args)
    ipcRenderer.on('electron:onFlushCache', handler)
    return () => ipcRenderer.removeListener('electron:onFlushCache', handler)
  },
  onClosing: (callback) => {
    const handler = () => callback()
    ipcRenderer.on('electron:onClosing', handler)
    return () => ipcRenderer.removeListener('electron:onClosing', handler)
  },
  closingDone: () => ipcRenderer.send('electron:closingDone'),
  openTorrentDevTools: () => ipcRenderer.send('electron:openTorrentDevTools'),
  openDevTools: () => ipcRenderer.send('electron:openDevTools'),
  setUnreadCount: (notificationCount) => ipcRenderer.send('electron:setUnreadCount', notificationCount),
  setDiscordRPC: (state) => ipcRenderer.send('electron:setDiscordRPC', state),
  setPresence: (activity) => ipcRenderer.send('electron:setPresence', activity),
  clearPresence: () => ipcRenderer.send('electron:clearPresence'),
  showTextContextMenu: (options) => ipcRenderer.send('electron:showTextContextMenu', options),
  onSelectContextText: (callback) => {
    const handler = (_event, ...args) => callback(...args)
    ipcRenderer.on('electron:onSelectContextText', handler)
    return () => ipcRenderer.removeListener('electron:onSelectContextText', handler)
  },
  getYouTube: () => ipcRenderer.invoke('electron:getYouTube'),
  getLoginItem: () => ipcRenderer.invoke('electron:getLoginItem'),
  setLoginItem: (opts) => ipcRenderer.invoke('electron:setLoginItem', opts),
  updateTrayStatus: (status) => ipcRenderer.send('electron:updateTrayStatus', status),
  onTrayAction: (callback) => {
    const handler = (_event, action) => callback(action)
    ipcRenderer.on('electron:trayAction', handler)
    return () => ipcRenderer.removeListener('electron:trayAction', handler)
  }
})

contextBridge.exposeInMainWorld('seasonal', {
  getQueue: () => ipcRenderer.invoke('seasonal:getQueue'),
  enqueueNzb: (opts) => ipcRenderer.invoke('seasonal:enqueueNzb', opts),
  downloadNzbDirect: (opts) => ipcRenderer.invoke('seasonal:downloadNzbDirect', opts),
  cancelNzbDirect: (id) => ipcRenderer.invoke('seasonal:cancelNzbDirect', id),
  onNzbProgress: (callback) => {
    const handler = (_event, progress) => callback(progress)
    ipcRenderer.on('seasonal:nzbProgress', handler)
    return () => ipcRenderer.removeListener('seasonal:nzbProgress', handler)
  },
  ledgerFlags: (opts) => ipcRenderer.invoke('seasonal:ledgerFlags', opts),
  nzbJobOutcome: (opts) => ipcRenderer.invoke('seasonal:nzbJobOutcome', opts),
  markSeen: (item) => ipcRenderer.invoke('seasonal:markSeen', item),
  upsertGrab: (event) => ipcRenderer.invoke('seasonal:upsertGrab', event),
  dismissGrab: (opts) => ipcRenderer.invoke('seasonal:dismissGrab', opts),
  declineGrab: (opts) => ipcRenderer.invoke('seasonal:declineGrab', opts),
  declineGrabs: (items) => ipcRenderer.invoke('seasonal:declineGrabs', items),
  undeclineGrab: (opts) => ipcRenderer.invoke('seasonal:undeclineGrab', opts),
  pruneByProgress: (map) => ipcRenderer.invoke('seasonal:pruneByProgress', map),
  onQueueUpdated: (callback) => {
    const handler = (_event, queue) => callback(queue)
    ipcRenderer.on('seasonal:queueUpdated', handler)
    return () => ipcRenderer.removeListener('seasonal:queueUpdated', handler)
  }
})

contextBridge.exposeInMainWorld('localIndex', {
  supported: true,
  getStatus: () => ipcRenderer.invoke('localIndex:getStatus'),
  detectNetwork: () => ipcRenderer.invoke('localIndex:detectNetwork'),
  syncExtension: (payload) => ipcRenderer.invoke('localIndex:syncExtension', payload),
  configure: (opts) => ipcRenderer.invoke('localIndex:configure', opts),
  start: () => ipcRenderer.invoke('localIndex:start'),
  stop: (opts) => ipcRenderer.invoke('localIndex:stop', opts),
  syncDelta: (opts) => ipcRenderer.invoke('localIndex:syncDelta', opts),
  sendBuildUpdate: (msg) => ipcRenderer.send('localIndex:buildUpdate', msg),
  sendBuildResult: (msg) => ipcRenderer.send('localIndex:buildResult', msg),
  onStatus: (callback) => {
    const handler = (_event, status) => callback(status)
    ipcRenderer.on('localIndex:status', handler)
    return () => ipcRenderer.removeListener('localIndex:status', handler)
  },
  onProgress: (callback) => {
    const handler = (_event, progress) => callback(progress)
    ipcRenderer.on('localIndex:progress', handler)
    return () => ipcRenderer.removeListener('localIndex:progress', handler)
  },
  onBuildRequest: (callback) => {
    const handler = (_event, req) => callback(req)
    ipcRenderer.on('localIndex:buildRequest', handler)
    return () => ipcRenderer.removeListener('localIndex:buildRequest', handler)
  }
})

contextBridge.exposeInMainWorld('remoteHost', {
  supported: true,
  getStatus: () => ipcRenderer.invoke('remoteHost:getStatus'),
  configure: (opts) => ipcRenderer.invoke('remoteHost:configure', opts),
  regenerateToken: () => ipcRenderer.invoke('remoteHost:regenerateToken'),
  createPairingCode: () => ipcRenderer.invoke('remoteHost:createPairingCode'),
  syncLibrary: (snapshot) => ipcRenderer.invoke('remoteHost:syncLibrary', snapshot),
  syncProgress: (entries) => ipcRenderer.invoke('remoteHost:syncProgress', entries),
  syncProfile: (profile) => ipcRenderer.invoke('remoteHost:syncProfile', profile),
  syncAccounts: (accounts) => ipcRenderer.invoke('remoteHost:syncAccounts', accounts),
  sendCast: (msg) => ipcRenderer.invoke('remoteHost:sendCast', msg),
  runStorageCleanup: (opts) => ipcRenderer.invoke('remoteHost:runStorageCleanup', opts),
  discoverLan: () => ipcRenderer.invoke('remoteHost:discoverLan'),
  proxyFetch: (url, opts) => ipcRenderer.invoke('remoteHost:proxyFetch', url, opts),
  getWolStatus: () => ipcRenderer.invoke('remoteHost:getWolStatus'),
  autoConfigureWol: () => ipcRenderer.invoke('remoteHost:autoConfigureWol'),
  sendWol: (mac) => ipcRenderer.invoke('remoteHost:sendWol', mac),
  openSystemHelper: (target) => ipcRenderer.invoke('remoteHost:openSystemHelper', target),
  sendDownloadResult: (msg) => ipcRenderer.send('remoteHost:downloadResult', msg),
  sendDownloadActionResult: (msg) => ipcRenderer.send('remoteHost:downloadActionResult', msg),
  setScreenshotFolder: (folder) => ipcRenderer.invoke('remoteHost:setScreenshotFolder', folder),
  onStatus: (callback) => {
    const handler = (_event, status) => callback(status)
    ipcRenderer.on('remoteHost:status', handler)
    return () => ipcRenderer.removeListener('remoteHost:status', handler)
  },
  onDownloadRequest: (callback) => {
    const handler = (_event, req) => callback(req)
    ipcRenderer.on('remoteHost:downloadRequest', handler)
    return () => ipcRenderer.removeListener('remoteHost:downloadRequest', handler)
  },
  onDownloadAction: (callback) => {
    const handler = (_event, req) => callback(req)
    ipcRenderer.on('remoteHost:downloadAction', handler)
    return () => ipcRenderer.removeListener('remoteHost:downloadAction', handler)
  },
  onProgressUpdate: (callback) => {
    const handler = (_event, entries) => callback(entries)
    ipcRenderer.on('remoteHost:progressUpdate', handler)
    return () => ipcRenderer.removeListener('remoteHost:progressUpdate', handler)
  },
  onProfileUpdate: (callback) => {
    const handler = (_event, profile) => callback(profile)
    ipcRenderer.on('remoteHost:profileUpdate', handler)
    return () => ipcRenderer.removeListener('remoteHost:profileUpdate', handler)
  },
  onEpisodeDeleted: (callback) => {
    const handler = (_event, info) => callback(info)
    ipcRenderer.on('remoteHost:episodeDeleted', handler)
    return () => ipcRenderer.removeListener('remoteHost:episodeDeleted', handler)
  }
})

contextBridge.exposeInMainWorld('lanSync', {
  supported: true,
  configure: (opts) => ipcRenderer.invoke('lanSync:configure', opts),
  syncSnapshot: (snapshot) => ipcRenderer.invoke('lanSync:syncSnapshot', snapshot),
  broadcastDelta: (delta) => ipcRenderer.invoke('lanSync:broadcastDelta', delta),
  triggerDiscovery: () => ipcRenderer.invoke('lanSync:triggerDiscovery'),
  getStatus: () => ipcRenderer.invoke('lanSync:getStatus'),
  onRemoteUpdate: (callback) => {
    const handler = (_event, data) => callback(data)
    ipcRenderer.on('lanSync:remoteUpdate', handler)
    return () => ipcRenderer.removeListener('lanSync:remoteUpdate', handler)
  },
  onPeersChange: (callback) => {
    const handler = (_event, peers) => callback(peers)
    ipcRenderer.on('lanSync:peers', handler)
    return () => ipcRenderer.removeListener('lanSync:peers', handler)
  }
})

// Zero-copy libmpv sharedTexture -> DOM <canvas> bridge (runs in preload's isolated world so VideoFrame never crosses contextBridge).
let _mpvCanvasId = ''
let _mpvCanvas = null
let _mpvCtx = null
const _mpvFrameListeners = new Set()

function getMpvCanvasContext (width, height) {
  if (!_mpvCanvasId) return null
  if (!_mpvCanvas || !_mpvCanvas.isConnected || _mpvCanvas.id !== _mpvCanvasId) {
    _mpvCanvas = document.getElementById(_mpvCanvasId)
    _mpvCtx = _mpvCanvas ? _mpvCanvas.getContext('2d', { alpha: false, desynchronized: true }) : null
  }
  if (!_mpvCanvas || !_mpvCtx) return null
  if (width > 0 && height > 0 && (_mpvCanvas.width !== width || _mpvCanvas.height !== height)) {
    _mpvCanvas.width = width
    _mpvCanvas.height = height
  }
  return _mpvCtx
}

function notifyMpvFrame (meta) {
  for (const fn of _mpvFrameListeners) {
    try { fn(meta) } catch {}
  }
}

if (typeof sharedTexture?.setSharedTextureReceiver === 'function') {
  sharedTexture.setSharedTextureReceiver(async (receivedData, meta = {}) => {
    const imported = receivedData?.importedSharedTexture
    if (!imported) return
    let videoFrame = null
    try {
      videoFrame = imported.getVideoFrame()
      const w = Number(meta?.width) || videoFrame.displayWidth || videoFrame.codedWidth || 0
      const h = Number(meta?.height) || videoFrame.displayHeight || videoFrame.codedHeight || 0
      const ctx = getMpvCanvasContext(w, h)
      if (ctx && w > 0 && h > 0) {
        ctx.drawImage(videoFrame, 0, 0, w, h)
        notifyMpvFrame({ width: w, height: h, frameSeq: meta?.frameSeq || 0 })
      }
    } catch {
      // Canvas may be temporarily detached during route transitions; always close & release below.
    } finally {
      try { videoFrame?.close?.() } catch {}
      try { imported.release() } catch {}
    }
  })
}

ipcRenderer.on('mpv:swFrame', (_event, payload) => {
  if (!payload?.buffer || !payload.width || !payload.height) return
  const width = Number(payload.width)
  const height = Number(payload.height)
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return
  const ctx = getMpvCanvasContext(width, height)
  if (!ctx) return
  try {
    const raw = payload.buffer instanceof Uint8Array
      ? payload.buffer
      : new Uint8Array(payload.buffer)
    const rowBytes = width * 4
    const stride = Number(payload.stride) >= rowBytes ? Number(payload.stride) : rowBytes
    if (raw.byteLength < stride * height) return
    let clamped
    if (stride === rowBytes) {
      clamped = new Uint8ClampedArray(raw.buffer, raw.byteOffset, rowBytes * height)
    } else {
      clamped = new Uint8ClampedArray(rowBytes * height)
      for (let y = 0; y < height; y++) {
        clamped.set(raw.subarray(y * stride, y * stride + rowBytes), y * rowBytes)
      }
    }
    ctx.putImageData(new ImageData(clamped, width, height), 0, 0)
    notifyMpvFrame({ width, height, frameSeq: payload.frameSeq || 0 })
  } catch {}
})

contextBridge.exposeInMainWorld('mpv', {
  supported: true,
  attachCanvas: (canvasId = 'shiro-mpv-canvas') => {
    _mpvCanvasId = String(canvasId || 'shiro-mpv-canvas')
    _mpvCanvas = null
    _mpvCtx = null
    ipcRenderer.send('mpv:receiverReady', true)
  },
  detachCanvas: () => {
    _mpvCanvasId = ''
    _mpvCanvas = null
    _mpvCtx = null
    ipcRenderer.send('mpv:receiverReady', false)
  },
  init: (opts) => ipcRenderer.invoke('mpv:init', opts),
  resize: (width, height) => ipcRenderer.send('mpv:resize', width, height),
  load: (opts) => ipcRenderer.invoke('mpv:load', opts),
  stop: () => ipcRenderer.invoke('mpv:stop'),
  command: (...args) => ipcRenderer.invoke('mpv:command', args),
  setProperty: (name, value) => ipcRenderer.invoke('mpv:setProperty', name, value),
  getProperty: (name, format) => ipcRenderer.invoke('mpv:getProperty', name, format),
  addSubtitleContent: (opts) => ipcRenderer.invoke('mpv:addSubtitleContent', opts),
  getStats: () => ipcRenderer.invoke('mpv:getStats'),
  screenshot: (opts) => ipcRenderer.invoke('mpv:screenshot', opts),
  getThumbnail: (opts) => ipcRenderer.invoke('mpv:getThumbnail', opts),
  listShaders: () => ipcRenderer.invoke('mpv:listShaders'),
  importShaders: () => ipcRenderer.invoke('mpv:importShaders'),
  deleteCustomShader: (name) => ipcRenderer.invoke('mpv:deleteCustomShader', name),
  openShadersFolder: () => ipcRenderer.invoke('mpv:openShadersFolder'),
  getAudioDevices: () => ipcRenderer.invoke('mpv:getAudioDevices'),
  getSubtitleText: () => ipcRenderer.invoke('mpv:getSubtitleText'),
  saveScreenshot: (opts) => ipcRenderer.invoke('mpv:saveScreenshot', opts),
  checkSubSync: () => ipcRenderer.invoke('mpv:checkSubSync'),
  syncSubtitle: (opts) => ipcRenderer.invoke('mpv:syncSubtitle', opts),
  getRecorderStatus: () => ipcRenderer.invoke('mpv:getRecorderStatus'),
  installClipEngine: () => ipcRenderer.invoke('mpv:installClipEngine'),
  removeClipEngine: () => ipcRenderer.invoke('mpv:removeClipEngine'),
  syncClipEngine: (enabled) => ipcRenderer.invoke('mpv:syncClipEngine', Boolean(enabled)),
  onClipEngineProgress: (callback) => {
    const handler = (_event, data) => callback(data)
    ipcRenderer.on('mpv:clipEngineProgress', handler)
    return () => ipcRenderer.removeListener('mpv:clipEngineProgress', handler)
  },
  exportClip: (opts) => ipcRenderer.invoke('mpv:exportClip', opts),
  cancelClipExport: () => ipcRenderer.invoke('mpv:cancelClipExport'),
  openClipsFolder: () => ipcRenderer.invoke('mpv:openClipsFolder'),
  onEvent: (callback) => {
    const handler = (_event, data) => callback(data)
    ipcRenderer.on('mpv:event', handler)
    return () => ipcRenderer.removeListener('mpv:event', handler)
  },
  onFrameRendered: (callback) => {
    if (typeof callback !== 'function') return () => {}
    _mpvFrameListeners.add(callback)
    return () => _mpvFrameListeners.delete(callback)
  }
})
