import { contextBridge, ipcRenderer } from 'electron'

const listeners = {}
let _port = null
let _portConnected = false
let _resolvePort = null
let _portReady = new Promise(resolve => { _resolvePort = resolve })
let _portEpoch = 0
let _portListener = null
let _portRequest = null
let _portRequestEpoch = 0
let _portRequestListener = null
let _portRequestReject = null
let _inspectionSequence = 0
const _inspections = new Map()

function inspectSeasonalCandidate (request) {
  const id = `inspection-${Date.now()}-${++_inspectionSequence}`
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!_inspections.delete(id)) return
      _port?.postMessage({ type: 'cancel_seasonal_inspection', data: { id } })
      reject(new Error('Torrent candidate inspection timed out'))
    }, 100_000)
    _inspections.set(id, { resolve, reject, timer })
    _portReady.then(() => {
      if (!_inspections.has(id)) return
      try { _port.postMessage({ type: 'inspect_seasonal_candidate', data: { id, request } }) } catch (error) {
        clearTimeout(timer)
        _inspections.delete(id)
        reject(error)
      }
    })
  })
}

addListener('seasonal_inspection_done', ({ id, result, error }) => {
  const pending = _inspections.get(id)
  if (!pending) return
  clearTimeout(pending.timer)
  _inspections.delete(id)
  error ? pending.reject(new Error(error)) : pending.resolve(result)
})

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

function detachPort () {
  const previous = _port
  for (const [id, pending] of _inspections) {
    try { previous?.postMessage({ type: 'cancel_seasonal_inspection', data: { id } }) } catch (_) {}
    clearTimeout(pending.timer)
    pending.reject(new Error('Torrent worker disconnected during candidate inspection'))
  }
  _inspections.clear()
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
  // worker. New callers wait for the newly attached MessagePort instead.
  _portReady = new Promise(resolve => { _resolvePort = resolve })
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
  _resolvePort?.()
  _resolvePort = null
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
  onCrash: (callback) => ipcRenderer.on('torrent:onCrash', (...args) => {
    cancelPendingPortRequest('WebTorrent worker crashed while its port was connecting')
    detachPort()
    callback(...args)
  }),
  onRequest: (callback) => ipcRenderer.on('torrent:onRequest', (event, updateVersion) => callback(updateVersion)),
  debug: (debug) => send('debug', debug),
  rescan: () => new Promise(resolve => {
    once('rescan_done', resolve)
    send('rescan')
  }),
  scrape: (id, infoHashes, options = {}) => new Promise(resolve => {
    const source = options?.source === undefined ? 'nyaa' : options.source
    if (source !== 'nyaa' && source !== 'sukebei') throw new Error('Invalid seeder scrape source')
    if (source === 'sukebei' && options.receipt !== true) throw new Error('Sukebei seeder scrape requires a receipt')
    let timer
    const finish = result => {
      clearTimeout(timer)
      listeners['scrape_done'] = (listeners['scrape_done'] || []).filter(fn => fn !== check)
      resolve(result)
    }
    function check(detail) {
      if (detail.id !== id) return
      finish(detail.result)
    }
    if (!listeners['scrape_done']) listeners['scrape_done'] = []
    listeners['scrape_done'].push(check)
    if (options.receipt === true) timer = setTimeout(() => finish(null), 9000)
    send('scrape', { id, infoHashes, receipt: options.receipt === true,
      ...(source === 'sukebei' ? { source } : {}) })
  }),
  inspectSeasonalCandidate,
  stream: (id, hash, magnet, base64) => send('torrent', { id, hash, magnet, base64 }),
  stage: (id, hash, path, episodes, opts) => {
    // Do not let `null` coerce to zero across the bridge. A numeric provider index is not
    // enough to select anything: the worker also requires this literal inner path to map to
    // exactly one video file in the torrent manifest.
    const fileIndexHints = Array.isArray(opts?.fileIndexHints)
      ? [...new Map(opts.fileIndexHints.flatMap((value) => {
          if (!value || typeof value !== 'object') return []
          const source = String(value.source || value.fileIdxSource || '').trim().toLowerCase()
          if (source !== 'torrentio') return []
          const rawIndex = value.index ?? value.fileIdx
          if (rawIndex == null || (typeof rawIndex === 'string' && !rawIndex.trim())) return []
          const index = Number(rawIndex)
          if (!Number.isInteger(index) || index < 0) return []
          const filePath = String(value.path ?? value.fileIdxPath ?? '').trim()
          return [[`${source}\u0000${index}\u0000${filePath.toLocaleLowerCase()}`, { index, path: filePath, source }]]
        })).entries()].map(([, value]) => value)
      : []
    const targetMediaId = Number(opts?.targetMediaId)
    const targetEpisode = Number(opts?.targetEpisode)
    const hasTargetReference = Number.isInteger(targetMediaId) && targetMediaId > 0 &&
      Number.isInteger(targetEpisode) && targetEpisode >= 0
    const seasonHint = Number(opts?.seasonHint)
    // The background worker performs the authoritative whitelist/identity normalization.
    // Keep this bridge permissive enough for a frozen evidence snapshot, but never invent a
    // target reference through Number(null) or a missing stage field.
    const runtimeProof = opts?.runtimeProof && typeof opts.runtimeProof === 'object'
      ? opts.runtimeProof
      : null
    const normalizeProofToken = (value) => {
      const token = String(value || '').trim()
      return /^[A-Za-z0-9._:-]{8,160}$/.test(token) ? token : ''
    }
    const seasonalProofSessionId = normalizeProofToken(opts?.seasonalProofSessionId)
    const seasonalProofRunId = normalizeProofToken(opts?.seasonalProofRunId)
    const hasProofRun = !!(seasonalProofSessionId && seasonalProofRunId)
    send('stage', {
      id,
      hash,
      path,
      episodes,
      ...(opts?.extrasTarget ? { extrasTarget: true } : {}),
      ...(opts?.extrasKind ? { extrasKind: opts.extrasKind } : {}),
      ...(hasTargetReference ? { targetMediaId, targetEpisode } : {}),
      ...(Number.isFinite(seasonHint) && seasonHint > 0 ? { seasonHint } : {}),
      ...(runtimeProof ? { runtimeProof } : {}),
      ...(hasProofRun ? { seasonalProofSessionId, seasonalProofRunId } : {}),
      ...(fileIndexHints.length ? { fileIndexHints } : {})
    })
  },
  complete: (hash) => send('complete', hash),
  unload: (data) => send('unload', data),
  untrack: (hash) => send('untrack', hash),
  pause: (hash) => send('pause', hash),
  setPriority: (hash, priority) => send('set_priority', { hash, priority }),
  dropEpisode: (hash, index) => send('drop_episode', { hash, index }),
  reannounce: (hash) => send('reannounce', hash),
  onStats: (callback) => addListener('activity', callback),
  onFiles: (callback) => addListener('files', callback),
  onSeasonalFileMappings: (callback) => addListener('seasonalFileMappings', callback),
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
  portRequest: (settings) => requestTorrentPort(settings),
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
  // These IPC handlers are part of the AutoGrab cascade's extended wave.  Keep the
  // renderer bridge complete: an implemented main-process source is no source at all if
  // the cascade cannot call it through `window.seasonal`.
  searchTorrentio: (opts) => ipcRenderer.invoke('seasonal:searchTorrentio', opts),
  searchTsukihime: (opts) => ipcRenderer.invoke('seasonal:searchTsukihime', opts),
  searchNewznab: (opts) => ipcRenderer.invoke('seasonal:searchNewznab', opts),
  enqueueNzb: (opts) => ipcRenderer.invoke('seasonal:enqueueNzb', opts),
  downloadNzbDirect: (opts) => ipcRenderer.invoke('seasonal:downloadNzbDirect', opts),
  toshoMirrors: (url) => ipcRenderer.invoke('seasonal:toshoMirrors', url),
  toshoByHash: (hashes) => ipcRenderer.invoke('seasonal:toshoByHash', hashes),
  toshoFind: (opts) => ipcRenderer.invoke('seasonal:toshoFind', opts),
  nyaaExists: (url) => ipcRenderer.invoke('seasonal:nyaaExists', url),
  ledgerFlags: (opts) => ipcRenderer.invoke('seasonal:ledgerFlags', opts),
  possiblyInaccurate: (opts) => ipcRenderer.invoke('seasonal:possiblyInaccurate', opts),
  markSeen: (item) => ipcRenderer.invoke('seasonal:markSeen', item),
  upsertGrab: (event) => ipcRenderer.invoke('seasonal:upsertGrab', event),
  dismissGrab: (opts) => ipcRenderer.invoke('seasonal:dismissGrab', opts),
  declineGrab: (opts) => ipcRenderer.invoke('seasonal:declineGrab', opts),
  undeclineGrab: (opts) => ipcRenderer.invoke('seasonal:undeclineGrab', opts),
  pruneByProgress: (map) => ipcRenderer.invoke('seasonal:pruneByProgress', map),
  settingsUpdated: (settings) => ipcRenderer.send('seasonal:settingsUpdated', settings),
  // The identity service (identityService.js): judge a release for an anime's episode, and answer the main process's requests
  // (IPC `identity:identify`, the opt-in local HTTP endpoint) with the renderer's matcher.
  identify: (request) => ipcRenderer.invoke('identity:identify', request),
  onIdentityRequest: (callback) => {
    const handler = async (_event, id, request) => {
      let answer
      try {
        answer = await callback(request)
      } catch (error) {
        answer = { verdict: 'error', error: String(error?.message || error) }
      }
      ipcRenderer.send('identity:answer', id, answer)
    }
    ipcRenderer.on('identity:request', handler)
    return () => ipcRenderer.removeListener('identity:request', handler)
  },
  onQueueUpdated: (callback) => {
    const handler = (_event, queue) => callback(queue)
    ipcRenderer.on('seasonal:queueUpdated', handler)
    return () => ipcRenderer.removeListener('seasonal:queueUpdated', handler)
  }
})
