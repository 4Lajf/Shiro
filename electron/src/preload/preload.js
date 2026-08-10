import { contextBridge, ipcRenderer } from 'electron'

const listeners = {}
let _port = null
let _portConnected = false
let _resolvePort = null
let _portReady = new Promise(resolve => { _resolvePort = resolve })

function addListener(type, callback) {
  if (!listeners[type]) listeners[type] = []
  listeners[type].push(callback)
}

function send(type, data, transfer) {
  _portReady.then(() => {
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

function attachPort (port) {
  _port = port
  _portConnected = true
  _port.addEventListener('message', ({ data }) => {
    const cbs = listeners[data.type]
    if (cbs) cbs.forEach(callback => callback(data.data))
  })
  _port.start()
  _resolvePort?.()
  _resolvePort = null
}

contextBridge.exposeInMainWorld('torrent', {
  reload: () => ipcRenderer.send('torrent:reload'),
  onCrash: (callback) => ipcRenderer.on('torrent:onCrash', callback),
  onRequest: (callback) => ipcRenderer.on('torrent:onRequest', (event, updateVersion) => callback(updateVersion)),
  debug: (debug) => send('debug', debug),
  rescan: () => new Promise(resolve => {
    once('rescan_done', resolve)
    send('rescan')
  }),
  scrape: (id, infoHashes) => new Promise(resolve => {
    function check(detail) {
      if (detail.id !== id) return
      resolve(detail.result)
      listeners['scrape_done'] = listeners['scrape_done'].filter(fn => fn !== check)
    }
    if (!listeners['scrape_done']) listeners['scrape_done'] = []
    listeners['scrape_done'].push(check)
    send('scrape', { id, infoHashes })
  }),
  stream: (id, hash, magnet, base64) => send('torrent', { id, hash, magnet, base64 }),
  stage: (id, hash, path, episodes, opts) => send('stage', {
    id,
    hash,
    path,
    episodes,
    ...(opts?.extrasTarget ? { extrasTarget: true } : {}),
    ...(opts?.extrasKind ? { extrasKind: opts.extrasKind } : {})
  }),
  complete: (hash) => send('complete', hash),
  unload: (data) => send('unload', data),
  untrack: (hash) => send('untrack', hash),
  pause: (hash) => send('pause', hash),
  setPriority: (hash, priority) => send('set_priority', { hash, priority }),
  dropEpisode: (hash, index) => send('drop_episode', { hash, index }),
  reannounce: (hash) => send('reannounce', hash),
  onStats: (callback) => addListener('activity', callback),
  onFiles: (callback) => addListener('files', callback),
  onMagnet: (callback) => addListener('magnet', callback),
  onTracks: (callback) => addListener('tracks', callback),
  offTracks: () => listeners['tracks'] = [],
  onSubtitles: (cbSubtitle, cbFont, cbFiles) => {
    addListener('subtitle', cbSubtitle)
    addListener('file', cbFont)
    addListener('subtitleFile', cbFiles)
  },
  offSubtitles: () => {
    listeners['subtitle'] = []
    listeners['file'] = []
    listeners['subtitleFile'] = []
  },
  onChapters: (callback) => addListener('chapters', callback),
  onProgress: (callback) => addListener('progress', callback),
  onCurrentStats: (callback) => addListener('stats', callback),
  onExternalReady: (callback) => listeners['externalReady'] = [callback],
  onExternalWatched: (callback) => listeners['externalWatched'] = [callback],
  onAndroidExternal: (callback) => listeners['androidExternal'] = [callback],
  onLoaded: (callback) => addListener('loaded', callback),
  onUntrack: (callback) => addListener('untrack', callback),
  onStage: (callback) => addListener('staging', callback),
  onSeed: (callback) => addListener('seeding', callback),
  onComplete: (callback) => addListener('completed', callback),
  onCompletedStats: (callback) => addListener('completedStats', callback),
  setPlayback: (current, external) => send('current', { current, external }),
  restoreSession: (staging, seeding, completed, current) => {
    if (staging) send('stage_all', staging)
    if (seeding) send('seed_all', seeding)
    if (completed) send('complete_all', completed)
    if (current) send('load', current)
  },
  launchExternal: (current) => send('externalPlay', { current }),
  updateNetwork: (status) => send('networking', status),
  updateSettings: (settings) => send('updateSettings', settings),
  onNotify: (callback) => {
    addListener('info', (detail) => callback('info', detail))
    addListener('warn', (detail) => callback('warn', detail))
    addListener('error', (detail) => callback('error', detail))
  },
  portRequest: (settings) => new Promise((resolve, reject) => {
    const onPort = ({ ports }) => {
      attachPort(ports[0])
      resolve()
    }
    ipcRenderer.once('electron:torrentPort', onPort)
    ipcRenderer.invoke('torrent:portRequest', settings).catch((err) => {
      ipcRenderer.removeListener('electron:torrentPort', onPort)
      reject(err)
    })
  }),
  isPortReady: () => _portConnected && !!_port,
  whenPortReady: (timeoutMs = 8000) => {
    if (_portConnected && _port) return Promise.resolve(true)
    return Promise.race([
      _portReady.then(() => true),
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error('WebTorrent port not ready')), timeoutMs)
      })
    ])
  }
})

contextBridge.exposeInMainWorld('common', {
  getAppVersion: () => ipcRenderer.invoke('common:getAppVersion'),
  getPlatformInfo: () => ({
    platform: process.platform,
    arch: process.arch,
    flatpak: process.env.FLATPAK_ID,
    session: process.env.XDG_SESSION_TYPE || '',
    development: process.env.NODE_ENV?.trim() === 'development',
    manualInstall: process.platform === 'darwin' || !!process.env.FLATPAK_ID
  }),
  getDeviceInfo: () => ipcRenderer.invoke('common:getDeviceInfo'),
  exportLog: () => ipcRenderer.invoke('common:exportLog'),
  resetLog: () => ipcRenderer.invoke('common:resetLog'),
  notify: (opts) => ipcRenderer.send('common:notify', opts),
  windowReady: () => ipcRenderer.send('common:windowReady'),
  openURI: (uri) => ipcRenderer.invoke('common:openURI', uri),
  pickFile: (title) => ipcRenderer.invoke('common:pickFile', title),
  pickFolder: (title) => ipcRenderer.invoke('common:pickFolder', title),
  listVideoFiles: (roots) => ipcRenderer.invoke('common:listVideoFiles', roots),
  // Note: allowedRoots is kept for API compatibility only; the main process ignores it
  // for authorization and enforces its own registered-roots allowlist (see libraryFs.js),
  // which is only ever grown via a successful native pickFolder selection.
  deleteFiles: (paths, allowedRoots) => ipcRenderer.invoke('common:deleteFiles', paths, allowedRoots),
  revealInFolder: (filePath) => ipcRenderer.invoke('common:revealInFolder', filePath),
  pathExists: (filePath) => ipcRenderer.invoke('common:pathExists', filePath),
  linkAccount: (uri) => ipcRenderer.invoke('common:linkAccount', uri),
  handleProtocol: (data) => ipcRenderer.send('common:handleProtocol', data),
  setUpdateChannel: (channel) => ipcRenderer.send('common:setUpdateChannel', channel),
  checkForUpdates: (channel) => ipcRenderer.send('common:checkForUpdates', channel),
  onUpdateAvailable: (callback) => ipcRenderer.on('common:onUpdateAvailable', (event, updateVersion) => callback(updateVersion)),
  onUpdateDownloaded: (callback) => ipcRenderer.on('common:onUpdateDownloaded', (event, updateVersion) => callback(updateVersion)),
  onUpdateProgress: (callback) => {}, // Currently not used in updating for Electron...
  onUpdateAborted: (callback) => ipcRenderer.on('common:onUpdateAborted', (event, aborted) => callback(aborted)),
  quitAndInstall: () => ipcRenderer.send('common:quitAndInstall'),
  onLobbyInvite: (callback) => ipcRenderer.on('common:onLobbyInvite', (event, link) => callback(link)),
  onRequestPage: (callback) => ipcRenderer.on('common:onRequestPage', (event, page) => callback(page)),
  onRequestModal: (callback) => ipcRenderer.on('common:onRequestModal',  (event, modal, opts) => callback(modal, opts)),
  onProviderToken: (callback) => ipcRenderer.on('common:onProviderToken', (event, provider, opts) => callback(provider, opts)),
  onRequestPlay: (callback) => ipcRenderer.on('common:onRequestPlay', (event, opts) => callback(opts))
})

contextBridge.exposeInMainWorld('syncplay', {
  connect: (opts) => ipcRenderer.invoke('syncplay:connect', opts),
  disconnect: () => ipcRenderer.invoke('syncplay:disconnect'),
  getState: () => ipcRenderer.invoke('syncplay:getState'),
  setPlaystate: (state) => ipcRenderer.send('syncplay:setPlaystate', state),
  setFile: (file) => ipcRenderer.send('syncplay:setFile', file),
  onEvent: (callback) => {
    const handler = (_event, data) => callback(data)
    ipcRenderer.on('syncplay:event', handler)
    return () => ipcRenderer.removeListener('syncplay:event', handler)
  }
})

contextBridge.exposeInMainWorld('electron', {
  exit: () => ipcRenderer.send('electron:Exit'),
  setDoH: (url) => ipcRenderer.send('electron:setDoH', url),
  getAngle: () => ipcRenderer.invoke('electron:getAngle'),
  setAngle: (angle) => ipcRenderer.send('electron:setAngle', angle),
  isMinimized: () => ipcRenderer.invoke('electron:isMinimized'),
  isFullScreen: () => ipcRenderer.invoke('electron:isFullScreen'),
  onMinimize: (callback) => ipcRenderer.on('electron:onMinimize', (event, isMinimized) => callback(isMinimized)),
  onFullScreen: (callback) => ipcRenderer.on('electron:onFullScreen', (event, isFullScreen) => callback(isFullScreen)),
  hideWindow: () => ipcRenderer.send('electron:hideWindow'),
  showAndFocus: () => ipcRenderer.send('electron:showAndFocus'),
  onExitIntent: (callback) => ipcRenderer.on('electron:onExitIntent', callback),
  openTorrentDevTools: () => ipcRenderer.send('electron:openTorrentDevTools'),
  openDevTools: () => ipcRenderer.send('electron:openDevTools'),
  setUnreadCount: (notificationCount) => ipcRenderer.send('electron:setUnreadCount', notificationCount),
  setDiscordRPC: (state) => ipcRenderer.send('electron:setDiscordRPC', state),
  setPresence: (activity) => ipcRenderer.send('electron:setPresence', activity),
  clearPresence: () => ipcRenderer.send('electron:clearPresence'),
  getYouTube: () => ipcRenderer.invoke('electron:getYouTube')
})

contextBridge.exposeInMainWorld('seasonal', {
  getStatus: () => ipcRenderer.invoke('seasonal:getStatus'),
  getQueue: () => ipcRenderer.invoke('seasonal:getQueue'),
  getLedger: () => ipcRenderer.invoke('seasonal:getLedger'),
  searchNyaa: (query, opts) => ipcRenderer.invoke('seasonal:searchNyaa', query, opts),
  searchNyaaTop: (query, opts) => ipcRenderer.invoke('seasonal:searchNyaaTop', query, opts),
  searchNyaaFirstHit: (queries, opts) => ipcRenderer.invoke('seasonal:searchNyaaFirstHit', queries, opts),
  fetchNyaaRss: (opts) => ipcRenderer.invoke('seasonal:fetchNyaaRss', opts),
  searchAnimetosho: (opts) => ipcRenderer.invoke('seasonal:searchAnimetosho', opts),
  searchTsukihime: (opts) => ipcRenderer.invoke('seasonal:searchTsukihime', opts),
  searchNewznab: (opts) => ipcRenderer.invoke('seasonal:searchNewznab', opts),
  enqueueNzb: (opts) => ipcRenderer.invoke('seasonal:enqueueNzb', opts),
  downloadNzbDirect: (opts) => ipcRenderer.invoke('seasonal:downloadNzbDirect', opts),
  toshoMirrors: (url) => ipcRenderer.invoke('seasonal:toshoMirrors', url),
  toshoByHash: (hashes) => ipcRenderer.invoke('seasonal:toshoByHash', hashes),
  toshoFind: (opts) => ipcRenderer.invoke('seasonal:toshoFind', opts),
  ledgerFlags: (opts) => ipcRenderer.invoke('seasonal:ledgerFlags', opts),
  markSeen: (item) => ipcRenderer.invoke('seasonal:markSeen', item),
  upsertGrab: (event) => ipcRenderer.invoke('seasonal:upsertGrab', event),
  dismissGrab: (opts) => ipcRenderer.invoke('seasonal:dismissGrab', opts),
  declineGrab: (opts) => ipcRenderer.invoke('seasonal:declineGrab', opts),
  undeclineGrab: (opts) => ipcRenderer.invoke('seasonal:undeclineGrab', opts),
  pruneByProgress: (map) => ipcRenderer.invoke('seasonal:pruneByProgress', map),
  settingsUpdated: (settings) => ipcRenderer.send('seasonal:settingsUpdated', settings),
  onQueueUpdated: (callback) => {
    const handler = (_event, queue) => callback(queue)
    ipcRenderer.on('seasonal:queueUpdated', handler)
    return () => ipcRenderer.removeListener('seasonal:queueUpdated', handler)
  }
})