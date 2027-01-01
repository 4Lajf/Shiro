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
import { nextNotificationId } from '../main/notificationIds.js'
import { unpackSubtitle } from '../../../common/modules/player/subtitleOverJson.js'
import { stageMessage } from '../../../common/modules/stageMessage.js'
import { parseMalTrailers } from '../../../common/modules/anime/showVideos.js'
import { parseMalEpisodePage, MAL_EPISODES_PER_PAGE } from '../../../common/modules/anime/malEpisodePage.js'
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
// Embedded local search index bridge on Android mobile (runs in nodejs-mobile Node 24; off on TV per R528).
if (!SUPPORTS.isTV) {
  window.localIndex = {
    supported: true,
    getStatus: () => ipcWire.invoke('localIndex:invoke', { method: 'getStatus' }),
    detectNetwork: () => ipcWire.invoke('localIndex:invoke', { method: 'detectNetwork' }),
    syncExtension: (payload) => ipcWire.invoke('localIndex:invoke', { method: 'syncExtension', payload }),
    configure: (opts) => ipcWire.invoke('localIndex:invoke', { method: 'configure', payload: opts }),
    start: () => ipcWire.invoke('localIndex:invoke', { method: 'start' }),
    stop: (opts) => ipcWire.invoke('localIndex:invoke', { method: 'stop', payload: opts }),
    syncDelta: (opts) => ipcWire.invoke('localIndex:invoke', { method: 'syncDelta', payload: opts }),
    sendBuildUpdate: (msg) => ipcWire.send('localIndex:buildUpdate', msg),
    sendBuildResult: (msg) => ipcWire.send('localIndex:buildResult', msg),
    onStatus: (callback) => {
      const handler = (_event, status) => callback(status)
      ipcWire.on('localIndex:status', handler)
      return () => ipcWire.off('localIndex:status', handler)
    },
    onProgress: (callback) => {
      const handler = (_event, progress) => callback(progress)
      ipcWire.on('localIndex:progress', handler)
      return () => ipcWire.off('localIndex:progress', handler)
    },
    onBuildRequest: (callback) => {
      const handler = (_event, req) => callback(req)
      ipcWire.on('localIndex:buildRequest', handler)
      return () => ipcWire.off('localIndex:buildRequest', handler)
    }
  }
}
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
    })
  },
  scrape: (id, infoHashes) => {
    // On TV, nodejs-mobile is started lazily only for local torrent playback; skip passive tracker scraping while Node is asleep.
    if (SUPPORTS.isTV && !_port) return Promise.resolve([])
    return new Promise(resolve => {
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
    })
  },
  torboxCheckCached: (hashes) => {
    if (SUPPORTS.isTV && !_port) return Promise.resolve({})
    return new Promise(resolve => {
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
    })
  },
  torboxTestKey: (apiKey) => {
    return new Promise(resolve => {
      const id = `tb-test-${Date.now()}-${Math.random().toString(36).slice(2)}`
      let settled = false
      const finish = result => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        listeners['torbox_test_key_done'] = (listeners['torbox_test_key_done'] || []).filter(fn => fn !== check)
        resolve(result || { ok: false, error: 'Timed out waiting for TorBox' })
      }
      const timer = setTimeout(() => finish({ ok: false, error: 'Timed out waiting for TorBox' }), 20_000)
      function check (detail) {
        if (detail?.id !== id) return
        finish(detail.result)
      }
      if (!listeners['torbox_test_key_done']) listeners['torbox_test_key_done'] = []
      listeners['torbox_test_key_done'].push(check)
      send('torbox_test_key', { id, apiKey: String(apiKey || '') })
    })
  },
  relayTest: ({ url = '', token = '' } = {}) => {
    return new Promise(resolve => {
      const id = `relay-test-${Date.now()}-${Math.random().toString(36).slice(2)}`
      let settled = false
      const finish = result => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        listeners['relay_test_done'] = (listeners['relay_test_done'] || []).filter(fn => fn !== check)
        resolve(result || { ok: false, error: 'Timed out waiting for download server' })
      }
      const timer = setTimeout(() => finish({ ok: false, error: 'Timed out waiting for download server' }), 20_000)
      function check (detail) {
        if (detail?.id !== id) return
        finish(detail.result)
      }
      if (!listeners['relay_test_done']) listeners['relay_test_done'] = []
      listeners['relay_test_done'].push(check)
      send('relay_test', { id, url: String(url || ''), token: String(token || '') })
    })
  },
  stream: (id, hash, magnet, base64, wanted) => send('torrent', { id, hash, magnet, base64, wanted }),
  // The same message the desktop sends (common/modules/stageMessage.js): which episode it is for, the server's proven files
  // and the proof run were left out here, so the engine chose a pack's files by their names alone.
  // Encode Uint8Array `.torrent` bytes into a JSON-safe base64 envelope so Capacitor's JSON bridge never corrupts binary data.
  stage: (id, hash, path, episodes, opts) => {
    let safeId = id
    if (id instanceof Uint8Array) {
      let bin = ''
      for (let i = 0; i < id.length; i += 0x8000) {
        bin += String.fromCharCode(...id.subarray(i, i + 0x8000))
      }
      safeId = { __shiroB64Bytes: btoa(bin) }
    }
    return send('stage', stageMessage(safeId, hash, path, episodes, opts))
  },
  complete: (hash) => send('complete', hash),
  unload: (data) => sendIfReady('unload', data),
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
  onSubtitles: (cbFiles) => addListener('subtitleFile', (file) => cbFiles(unpackSubtitle(file))),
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
  onRefused: (callback) => addListener('refused', callback),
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

const _malTrailerCache = new Map()
const _malTrailerInFlight = new Map()
const MAL_TRAILER_TTL_MS = 6 * 60 * 60 * 1000
const MAL_TRAILER_404_TTL_MS = 30 * 60 * 1000

function _decodeBase64Bytes (b64) {
  if (!b64 || typeof b64 !== 'string') return new Uint8Array(0)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function _encodeBase64Bytes (view) {
  const bytes = view instanceof Uint8Array
    ? view
    : new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
  }
  return btoa(bin)
}

function _stripHeaders (headers, denySet) {
  const out = {}
  for (const [k, v] of Object.entries(headers || {})) {
    if (denySet.has(String(k).toLowerCase())) continue
    out[k] = v
  }
  return out
}

const _EXT_INITIAL_STRIP_HEADERS = new Set(['cookie', 'host', 'origin', 'connection', 'content-length', 'transfer-encoding'])
const _EXT_CROSS_ORIGIN_STRIP_HEADERS = new Set(['authorization', 'proxy-authorization', 'cookie'])

async function _androidExtensionFetch (rawUrl, options = {}) {
  const MAX_REDIRECTS = 5
  const TIMEOUT_MS = Math.max(1000, Math.min(30_000, Number(options?.timeoutMs) || 20_000))
  const MAX_BYTES = Math.max(1024, Math.min(15 * 1024 * 1024, Number(options?.maxBodyBytes) || 10 * 1024 * 1024))
  let currentUrl = String(rawUrl || '').trim()
  const askedMethod = String(options?.method || 'GET').toUpperCase()
  let currentMethod = ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH'].includes(askedMethod) ? askedMethod : 'GET'
  let currentBody = options?.body
  let currentHeaders = _stripHeaders(options?.headers, _EXT_INITIAL_STRIP_HEADERS)

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const isBinaryBody = currentBody instanceof Uint8Array || ArrayBuffer.isView(currentBody)
    const bodyPayload = isBinaryBody
      ? { body: '', bodyBase64: _encodeBase64Bytes(currentBody) }
      : { body: typeof currentBody === 'string' ? currentBody : (currentBody != null ? String(currentBody) : '') }
    const res = await RemoteDiscovery.extensionFetch({
      url: currentUrl,
      method: currentMethod,
      headers: currentHeaders,
      ...bodyPayload,
      timeoutMs: TIMEOUT_MS,
      maxBytes: MAX_BYTES
    })
    if (!res || res.error) return { ok: false, error: res?.error || 'Network request failed' }
    const status = Number(res.status) || 0
    if (status >= 300 && status < 400) {
      const hdrs = res.headers || {}
      const locKey = Object.keys(hdrs).find((k) => k.toLowerCase() === 'location')
      const loc = locKey ? hdrs[locKey] : ''
      if (loc) {
        if (hop === MAX_REDIRECTS) return { ok: false, error: 'Too many redirects.' }
        const prevParsed = new URL(currentUrl)
        const nextParsed = new URL(loc, currentUrl)
        if (nextParsed.protocol !== 'http:' && nextParsed.protocol !== 'https:') {
          return { ok: false, error: 'Only http and https redirects are permitted.' }
        }
        if (prevParsed.protocol === 'https:' && nextParsed.protocol === 'http:') {
          return { ok: false, error: 'Blocked insecure redirect from https to http.' }
        }
        currentUrl = nextParsed.toString()
        if (nextParsed.origin !== prevParsed.origin) {
          currentHeaders = _stripHeaders(currentHeaders, _EXT_CROSS_ORIGIN_STRIP_HEADERS)
        }
        if (status === 303 || ((status === 301 || status === 302) && currentMethod === 'POST')) {
          currentMethod = 'GET'
          currentBody = undefined
        }
        continue
      }
    }
    const headersArray = Object.entries(res.headers || {}).map(([k, v]) => [k, String(v)])
    const body = typeof res.bodyBase64 === 'string' && res.bodyBase64.length > 0
      ? _decodeBase64Bytes(res.bodyBase64)
      : (typeof res.text === 'string' && res.text.length > 0 ? new TextEncoder().encode(res.text) : new Uint8Array(0))
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: res.statusText || '',
      url: currentUrl,
      headers: headersArray,
      body
    }
  }
  return { ok: false, error: 'Too many redirects.' }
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
  hideInLog: (texts) => ipcWire.send('common:hideInLog', texts),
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
  extensionFetch: (url, options) => _androidExtensionFetch(url, options),
  malTrailers: async (idMal) => {
    const id = Number(idMal)
    if (!Number.isSafeInteger(id) || id <= 0) return []
    const hit = _malTrailerCache.get(id)
    if (hit && Date.now() < hit.until) return hit.trailers
    if (_malTrailerInFlight.has(id)) return _malTrailerInFlight.get(id)
    const job = (async () => {
      try {
        const res = await _androidExtensionFetch(`https://myanimelist.net/anime/${id}/_/video`, {
          headers: { Accept: 'text/html', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36' }
        })
        if (res?.status === 404) {
          _malTrailerCache.set(id, { until: Date.now() + MAL_TRAILER_404_TTL_MS, trailers: [] })
          return []
        }
        if (!res?.ok) return null
        const html = new TextDecoder().decode(res.body)
        const trailers = parseMalTrailers(html)
        _malTrailerCache.set(id, { until: Date.now() + MAL_TRAILER_TTL_MS, trailers })
        if (_malTrailerCache.size > 64) _malTrailerCache.delete(_malTrailerCache.keys().next().value)
        return trailers
      } catch {
        return null
      } finally {
        _malTrailerInFlight.delete(id)
      }
    })()
    _malTrailerInFlight.set(id, job)
    return job
  },
  malEpisodes: async (idMal, page) => {
    const id = Number(idMal)
    const n = Number(page) || 1
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(n) || n < 1) return null
    try {
      const res = await _androidExtensionFetch(`https://myanimelist.net/anime/${id}/_/episode?offset=${(n - 1) * MAL_EPISODES_PER_PAGE}`, {
        headers: { Accept: 'text/html', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36' }
      })
      if (!res?.ok) return null
      return parseMalEpisodePage(new TextDecoder().decode(res.body), n)
    } catch {
      return null
    }
  },
  datePatterns: () => {
    try {
      const fmt = typeof document !== 'undefined' ? document.documentElement?.dataset?.timeFormat : ''
      if (fmt === '24') return { shortTime: 'HH:mm' }
      if (fmt === '12') return { shortTime: 'h:mm tt' }
    } catch {}
    return null
  },
  pickFile: async (title) => '', // Currently not used for Capacitor...
  pickFolder: async (title) => ipcWire.invoke('common:pickFolder'),
  linkAccount: async (uri) => {
    // On Android TV, OAuth is only performed via Shiro PC pairing (never open an external browser).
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
  onUpdateRefused: (callback) => ipcWire.on('common:onUpdateRefused', (event, sentence) => callback(sentence)),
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
   * Syncs native Android WebView and Activity backgrounds to match the active Dark/AMOLED theme.
   *
   * @param {'default-dark' | 'default-amoled'} preset
   * @param {string} [backgroundColor]
   */
  setThemeBackground: (preset, backgroundColor) => {
    MpvPlayer.setThemeBackground({ preset: preset === 'default-amoled' ? 'default-amoled' : 'default-dark', backgroundColor: backgroundColor || '' })
  },
  /**
   * Requests "All Files" access permission when needed, resolves with granted `true` if access is granted, or `false` if denied.
   *
   * @returns {Promise<{ granted: boolean, error?: string | null }>} Resolves with granted `true` when access is granted, otherwise `false`.
   */
  requestFileAccess: async () => {
    if ((await Filesystem.requestPermissions()).publicStorage !== 'granted') return { granted: false, error: 'Shiro is not allowed to read and write in the download folder. Close this message to open the permission screen.' }
    else if (await FileManager.hasAllFilesAccess()) return { granted: true }
    try {
      await FileManager.requestAllFilesAccess()
    } catch {
      return { granted: false, error: 'Unable to open "All files access" settings on this device.' }
    }
    return new Promise((resolve) => {
      let settled = false
      const listenerPromise = Capacitor.addListener('appStateChange', async (state) => {
        if (state.isActive && !settled) {
          settled = true
          listenerPromise.then((h) => h?.remove?.()).catch(() => {})
          if (await FileManager.hasAllFilesAccess()) resolve({ granted: true })
          else resolve({ granted: false, error: 'To use another download folder, allow "All files access" for Shiro. Close this message to open that screen.' })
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
  mediaServerDownloadFile: (opts) => RemoteDiscovery.mediaServerDownloadFile(opts),
  cancelMediaServerDownload: (downloadId) => RemoteDiscovery.cancelMediaServerDownload(downloadId),
  onMediaServerDownloadProgress: (callback) => RemoteDiscovery.onMediaServerDownloadProgress(callback),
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
          id: nextNotificationId(),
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
  // the next ones are scheduled with Android, so they show with Shiro closed. Each session keeps one id across reschedules.
  scheduleCalendarReminders: async (items = []) => {
    const IDS_KEY = 'shiro-calendar-reminder-ids'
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
      if (perm?.display !== 'granted') {
        if (SUPPORTS.isTV) return false
        const req = await LocalNotifications.requestPermissions().catch(() => null)
        if (req?.display !== 'granted') return false
      }
      const seen = new Set()
      const notifications = []
      for (const item of due) {
        const id = idOf(item)
        if (seen.has(id)) continue
        seen.add(id)
        const link = `shiro://anime/${Number(item.mediaId)}`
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
  syncTvPreviewChannel: (programs = [], channelTitle = 'Shiro: Library & Airing') => TvChannels.syncPreviewChannel(programs, channelTitle)
}