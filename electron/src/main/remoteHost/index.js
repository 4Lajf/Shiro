import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import zlib from 'node:zlib'
import { app, ipcMain, shell } from 'electron'
import log from 'electron-log'
import { createRemoteHostServer, generateRemoteToken } from './server.js'
import { createPageLink } from './pageLink.js'
import { probeLanDiscovery } from './discovery.js'
import { checkWolReadiness, autoConfigureWol, sendWakeOnLanPacket } from './wol.js'
import {
  writeStandbyMetadata,
  syncStandbyAutoStart,
  yieldStandbyHelper,
  shutdownStandbyHelper,
  ensureStandbyHelperRunning,
  isStandbyHelperAlive
} from './standbyManager.js'
import { sanitizePort, sanitizeExposeMode } from '../localIndex/network.js'
import { executeStorageCleanup } from '../storageCleanup.js'
import { performExtensionFetch } from '../extensionFetch.js'
import { canonicalHost, resolveClassifiedHopAddress } from './mediaHostAddress.js'
import * as libraryFs from '../libraryFs.js'
import { saveScreenshotToDisk } from '../mpv/index.js'
import { autoSyncSubtitleContent, detectSubtitleSyncTool } from '../mpv/subtitleSync.js'
import { readJsonKept, writeJsonAtomic } from '../atomicJson.js'

const DEFAULT_CONFIG = Object.freeze({
  enabled: false,
  port: 8789,
  exposeMode: 'lan',
  serverName: '',
  token: '',
  allowRemoteDelete: true,
  shareProgress: true,
  standbyEnabled: true
})

const writePrettyJson = (file, data) => writeJsonAtomic(file, data, { pretty: true })

/**
 * Attach Shiro PC's Remote Companion server to the Electron App lifecycle.
 * Allows an Android TV (or phone) running Shiro to send downloads to this PC and stream saved episodes back.
 *
 * @param {import('../app.js').default} appCtx
 */
export function attachRemoteHost (appCtx) {
  const rootDir = path.join(app.getPath('userData'), 'remote-host')
  const configPath = path.join(rootDir, 'config.json')
  const profilePath = path.join(rootDir, 'profile.json')

  const fromApp = (event) =>
    !!appCtx.mainWindow &&
    !appCtx.mainWindow.isDestroyed() &&
    event.sender === appCtx.mainWindow.webContents &&
    !!event.senderFrame &&
    event.senderFrame.parent === null

  function configFrom (saved) {
    const next = { ...DEFAULT_CONFIG, ...(saved || {}) }
    next.port = sanitizePort(next.port, 8789)
    next.exposeMode = sanitizeExposeMode(next.exposeMode || 'lan')
    next.serverName = String(next.serverName || os.hostname() || 'Shiro PC').trim().slice(0, 80)
    return next
  }
  const savedConfig = readJsonKept(configPath, { tries: 3 })
  let config = configFrom(savedConfig.data)
  /** The file is there but could not be read: nothing is written over it (it holds the access key), and it is asked for again. */
  let configUnread = savedConfig.unread
  /** The settings changed meanwhile, put on top of the file once it can be read. @type {Set<string>} */
  const changedMeanwhile = new Set()

  /** @param {string[]} changed the settings this write is for */
  function saveConfig (changed) {
    if (configUnread) return changed.forEach((key) => changedMeanwhile.add(key))
    try { writePrettyJson(configPath, config) } catch {}
  }

  function ensureToken () {
    if (config.token && typeof config.token === 'string') return
    config.token = generateRemoteToken()
    if (!configUnread) saveConfig(['token'])
  }
  ensureToken()

  /** The settings that could not be read at the start, once they can be. @returns {boolean} whether they were read now */
  function readConfigLate () {
    if (!configUnread) return false
    const { data, unread } = readJsonKept(configPath)
    if (unread) return false
    configUnread = false
    config = configFrom({ ...data, ...Object.fromEntries([...changedMeanwhile].map((key) => [key, config[key]])) })
    ensureToken()
    if (changedMeanwhile.size) saveConfig([...changedMeanwhile])
    server.setToken(config.token)
    server.updateConfig({ serverName: config.serverName, allowRemoteDelete: config.allowRemoteDelete !== false })
    server.setProgressSharing(config.shareProgress !== false)
    return true
  }

  let screenshotFolder = ''

  function sendToRenderer (channel, payload) {
    const wc = appCtx.mainWindow?.webContents
    if (!wc || wc.isDestroyed()) return false
    try {
      wc.send(channel, payload)
      return true
    } catch {
      return false
    }
  }

  const page = createPageLink(sendToRenderer)
  appCtx.mainWindow?.webContents?.on('did-start-navigation', (details) => {
    if (details?.isMainFrame && !details.isSameDocument) page.closed()
  })

  const forwardDownloadToRenderer = (payload) => page.ask('remoteHost:downloadRequest', { payload }, {
    timeoutMs: 30_000,
    timeoutError: 'Timed out waiting for Shiro PC to accept the download'
  })

  function normPath (p) {
    const resolved = path.resolve(String(p || ''))
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }

  async function handleRemoteDelete (entry) {
    if (!config.allowRemoteDelete || !entry?.path) {
      return { ok: false, error: 'Deleting from other devices is turned off on this PC.' }
    }
    if (entry.unsure) {
      return { ok: false, statusCode: 409, error: 'Shiro is not sure yet which show this file belongs to. Refresh the library on the PC, then delete again.' }
    }
    try {
      const check = await libraryFs.isAllowedDeletePathReal(entry.path)
      if (!check?.allowed || !check.realPath) {
        return { ok: false, error: 'File is outside allowed library folders' }
      }
      const activeSet = new Set(server.getActiveStreamPaths().map(normPath))
      if (activeSet.has(normPath(check.realPath)) || activeSet.has(normPath(entry.path))) {
        return { ok: false, error: 'Episode is currently streaming' }
      }
      const protectedSet = new Set((server.getProtectedPaths?.() || []).map(normPath))
      if (protectedSet.has(normPath(check.realPath)) || protectedSet.has(normPath(entry.path))) {
        return { ok: false, error: 'Episode is currently downloading or playing on PC' }
      }
      const lst = await fs.promises.lstat(entry.path)
      if (lst.isSymbolicLink()) {
        const resolvedLink = path.resolve(entry.path)
        const parentReal = await fs.promises.realpath(path.dirname(resolvedLink))
        const parentCheck = await libraryFs.isPathInRegisteredRoots(parentReal).catch(() => ({ allowed: false }))
        if (!parentCheck?.allowed) {
          return { ok: false, error: 'File is outside authorized folders' }
        }
        await fs.promises.unlink(resolvedLink)
      } else {
        await fs.promises.unlink(check.realPath)
      }
      page.tell('remoteHost:episodeDeleted', { id: entry.id, path: entry.path, anilistId: entry.anilistId, episode: entry.episode })
      return { ok: true }
    } catch (err) {
      return { ok: false, error: String(err?.message || err) }
    }
  }

  const forwardDownloadActionToRenderer = ({ hash, action }) => page.ask('remoteHost:downloadAction', { hash, action }, {
    timeoutMs: 15_000,
    timeoutError: 'Timed out waiting for Shiro PC'
  })

  async function handleSaveRemoteScreenshot ({ base64, filename }) {
    try {
      const saved = await saveScreenshotToDisk({ base64, filename, folder: screenshotFolder })
      if (saved?.ok) {
        log.info(`[remote-host] saved remote screenshot: ${saved.path}`)
      }
      return saved
    } catch (err) {
      return { ok: false, statusCode: 500, error: String(err?.message || err) }
    }
  }

  async function handleSaveSidecarSubtitle ({ entry, name, content }) {
    if (!entry?.path || typeof content !== 'string' || !content.trim()) {
      return { ok: false, error: 'Missing episode or subtitle content' }
    }
    try {
      const check = await libraryFs.isAllowedVideoPathReal(entry.path)
      if (!check?.allowed || !check.realPath) {
        return { ok: false, error: 'Episode is outside allowed library folders' }
      }
      const dir = path.dirname(check.realPath)
      const parentCheck = await libraryFs.isPathInRegisteredRoots(dir)
      if (!parentCheck?.allowed) {
        return { ok: false, error: 'Episode folder is outside registered roots' }
      }
      const videoStem = path.basename(check.realPath, path.extname(check.realPath))
      const rawExt = path.extname(String(name || '')).toLowerCase()
      const ext = ['.ass', '.ssa', '.srt', '.vtt'].includes(rawExt) ? rawExt : '.srt'
      const rawTag = path.basename(String(name || ''), rawExt)
        .replace(/[^A-Za-z0-9._-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48) || 'custom'
      let savedPath = ''
      const candidates = [
        path.join(dir, `${videoStem}.${rawTag}${ext}`),
        ...Array.from({ length: 49 }, (_, idx) => path.join(dir, `${videoStem}.${rawTag}_${idx + 2}${ext}`)),
        path.join(dir, `${videoStem}.${rawTag}_${Date.now()}${ext}`)
      ]
      for (const candidate of candidates) {
        try {
          await fs.promises.writeFile(candidate, content, { encoding: 'utf8', flag: 'wx' })
          savedPath = candidate
          break
        } catch (writeErr) {
          if (writeErr?.code !== 'EEXIST') throw writeErr
        }
      }
      if (!savedPath) {
        return { ok: false, error: 'Could not save subtitle without overwriting an existing file' }
      }
      log.info(`[remote-host] saved sidecar subtitle: ${savedPath}`)
      return { ok: true, filename: path.basename(savedPath) }
    } catch (err) {
      return { ok: false, error: String(err?.message || err) }
    }
  }

  async function handleSubtitleProxyFetch (url, init = {}) {
    const res = await performExtensionFetch(
      url,
      {
        method: 'GET',
        headers: init?.headers || {},
        timeoutMs: 15_000,
        maxBodyBytes: 15 * 1024 * 1024
      },
      appCtx.extFetchDeps
    )
    const headers = new Headers(Array.isArray(res?.headers) ? res.headers : undefined)
    if (res?.error && !res?.status) throw new Error(res.error)
    const rawStatus = Number(res?.status)
    const status = rawStatus >= 200 && rawStatus <= 599 ? rawStatus : 502
    const nullBody = status === 204 || status === 205 || status === 304
    return new Response(nullBody ? null : (res?.body || new Uint8Array(0)), {
      status,
      statusText: res?.statusText || '',
      headers
    })
  }

  const server = createRemoteHostServer({
    port: config.port,
    exposeMode: config.exposeMode,
    serverName: config.serverName,
    token: config.token,
    allowRemoteDelete: config.allowRemoteDelete !== false,
    shareProgress: config.shareProgress !== false,
    waitsForPage: true,
    getLocalIndexUrl: () => appCtx.localIndex?.getLocalUrl?.() || '',
    isPathInRegisteredRoots: (p) => libraryFs.isLexicallyInRegisteredRoots(p),
    isAllowedVideoPath: (p) => libraryFs.isAllowedVideoPathReal(p),
    isAllowedAudioPath: (p) => libraryFs.isAllowedAudioPathReal(p),
    extFetchDeps: appCtx.extFetchDeps,
    onDownloadRequest: forwardDownloadToRenderer,
    onDownloadAction: forwardDownloadActionToRenderer,
    onSaveScreenshot: handleSaveRemoteScreenshot,
    onSaveSidecarSubtitle: handleSaveSidecarSubtitle,
    onSyncSubtitle: (args) => autoSyncSubtitleContent(args),
    hasSubtitleSync: () => detectSubtitleSyncTool().available,
    subtitleFetch: handleSubtitleProxyFetch,
    onDeleteEpisode: handleRemoteDelete,
    onProgressUpdate: (entries) => {
      page.tell('remoteHost:progressUpdate', entries)
    },
    onProfileUpdate: (profile) => {
      saveProfile()
      sendToRenderer('remoteHost:profileUpdate', { ...(profileUnread ? profile : server.getProfileSnapshot()), account: server.getAccount() })
    },
    onSignInRenewed: (renewedSignIn) => { page.tell('remoteHost:profileUpdate', { renewedSignIn }) },
    onStatusChange: (status) => {
      sendToRenderer('remoteHost:status', {
        supported: true,
        config: { ...config, standbyEnabled: config.standbyEnabled !== false },
        standbyAlive: isStandbyHelperAlive(rootDir),
        ...status
      })
      appCtx.updateTrayStatus?.({
        remoteRunning: !!status?.running,
        connectedDevices: Array.isArray(status?.connectedDevices) ? status.connectedDevices.length : 0
      })
    },
    log: (...args) => log.info('[remote-host]', ...args)
  })

  const savedProfile = readJsonKept(profilePath, { tries: 3 })
  let profileUnread = savedProfile.unread
  if (savedProfile.data) server.loadStoredProfile(savedProfile.data)

  /** The profile that could not be read at the start, once it can be: put under what was synced meanwhile. */
  function readProfileLate () {
    if (!profileUnread) return
    const { data, unread } = readJsonKept(profilePath)
    if (unread) return
    profileUnread = false
    if (!data) return
    const now = server.getProfileSnapshot().settings || {}
    const { showTrackPrefs, ...newer } = now // these carry their own times
    server.loadStoredProfile({
      ...data,
      settings: { ...data.settings, ...newer, ...(data.settings?.seasonal && now.seasonal ? { seasonal: { ...data.settings.seasonal, ...now.seasonal } } : {}) }
    }, { isLate: true })
  }

  function saveProfile () {
    readProfileLate()
    if (profileUnread) return
    try { writePrettyJson(profilePath, server.getStoredProfile()) } catch {}
  }

  function standbyActive () {
    return Boolean(config.enabled && config.standbyEnabled !== false)
  }

  async function syncStandbyState ({ spawnWatcher = true } = {}) {
    const active = standbyActive()
    const meta = writeStandbyMetadata(rootDir, { enabled: active })
    syncStandbyAutoStart({ enabled: active, rootDir, helperScriptPath: meta.helperScriptPath })
    if (active) {
      if (spawnWatcher) {
        await ensureStandbyHelperRunning({ rootDir, watchPid: process.pid, helperScriptPath: meta.helperScriptPath })
      }
    } else {
      await shutdownStandbyHelper({ port: config.port, token: config.token, rootDir })
    }
  }

  function fullStatus () {
    return {
      supported: true,
      config: { ...config, standbyEnabled: config.standbyEnabled !== false },
      standbyAlive: isStandbyHelperAlive(rootDir),
      ...server.getStatus()
    }
  }

  ipcMain.handle('remoteHost:getStatus', (event) => {
    if (!fromApp(event)) return null
    startIfReadLate()
    return fullStatus()
  })

  ipcMain.handle('remoteHost:configure', async (event, next = {}) => {
    if (!fromApp(event)) return null
    readConfigLate()
    const wasEnabled = config.enabled
    const prevPort = config.port
    const prevExpose = config.exposeMode

    if (typeof next.enabled === 'boolean') config.enabled = next.enabled
    if (next.port !== undefined) config.port = sanitizePort(next.port, config.port)
    if (next.exposeMode !== undefined) config.exposeMode = sanitizeExposeMode(next.exposeMode)
    if (typeof next.serverName === 'string' && next.serverName.trim()) {
      config.serverName = next.serverName.trim().slice(0, 80)
    }
    if (typeof next.allowRemoteDelete === 'boolean') config.allowRemoteDelete = next.allowRemoteDelete
    if (typeof next.standbyEnabled === 'boolean') config.standbyEnabled = next.standbyEnabled

    saveConfig(Object.keys(next).filter((key) => key !== 'token' && Object.hasOwn(DEFAULT_CONFIG, key)))

    if (!config.enabled) {
      await server.stop()
      await syncStandbyState({ spawnWatcher: false })
      return fullStatus()
    }

    const needRestart = !wasEnabled || !server.getStatus().running || prevPort !== config.port || prevExpose !== config.exposeMode
    if (needRestart) {
      try {
        if (prevPort && prevPort !== config.port) {
          await yieldStandbyHelper({ port: prevPort, token: config.token, pid: process.pid, rootDir })
        }
        await yieldStandbyHelper({ port: config.port, token: config.token, pid: process.pid, rootDir })
        await server.start({
          port: config.port,
          exposeMode: config.exposeMode,
          serverName: config.serverName,
          token: config.token,
          allowRemoteDelete: config.allowRemoteDelete
        })
      } catch (err) {
        const status = fullStatus()
        const rawErr = String(err?.message || err || '')
        const friendlyErr = status.lastError || (/eaddrinuse/i.test(rawErr)
          ? `Port ${config.port} is already in use by another app. Try another port in settings.`
          : (/eacces/i.test(rawErr)
              ? `Windows blocked port ${config.port}. Try a higher port number.`
              : 'Could not start the server. Check your port and network settings.'))
        return { ...status, error: friendlyErr }
      }
    } else {
      // Apply non-network updates (name/delete flag) cleanly without dropping active streams or SSE clients.
      server.updateConfig({
        serverName: config.serverName,
        allowRemoteDelete: config.allowRemoteDelete
      })
    }

    await syncStandbyState({ spawnWatcher: true })
    return fullStatus()
  })

  ipcMain.handle('remoteHost:regenerateToken', (event) => {
    if (!fromApp(event)) return null
    readConfigLate()
    config.token = server.setToken(generateRemoteToken())
    saveConfig(['token'])
    return fullStatus()
  })

  ipcMain.handle('remoteHost:createPairingCode', (event) => {
    if (!fromApp(event)) return null
    server.createPairingCode(5 * 60_000)
    return fullStatus()
  })

  ipcMain.handle('remoteHost:syncLibrary', (event, snapshot) => {
    if (!fromApp(event)) return false
    startIfReadLate()
    const isTaken = server.setLibrarySnapshot(snapshot || {})
    page.opened() // it only sends its library after it has registered its listeners (hostBridge.js)
    return isTaken
  })

  ipcMain.handle('remoteHost:syncProgress', (event, entries) => {
    if (!fromApp(event)) return false
    // null: the sync switch is off. Kept in the file, as devices are answered before the page has said so after a start.
    const isShared = entries !== null
    if (isShared !== (config.shareProgress !== false)) {
      config.shareProgress = isShared
      saveConfig(['shareProgress'])
    }
    server.setProgressSharing(isShared)
    server.setProgressSnapshot(Array.isArray(entries) ? entries : [])
    return true
  })

  ipcMain.handle('remoteHost:syncProfile', (event, profile) => {
    if (!fromApp(event)) return null
    readProfileLate()
    if (profile?.account) server.setAccount(profile.account)
    if (profile == null || profile.isQuestion) return server.getProfileSnapshot()
    if (server.setProfileSnapshot(profile, false)) saveProfile()
    return server.getProfileSnapshot()
  })

  ipcMain.handle('remoteHost:syncAccounts', (event, accounts) => {
    if (!fromApp(event)) return false
    return server.setAccountsSnapshot(accounts || null)
  })

  ipcMain.handle('remoteHost:sendCast', async (event, msg = {}) => {
    if (!fromApp(event)) return { ok: false, error: 'Unauthorized' }
    const st = server.getStatus()
    if (!st.running || !st.localUrl) return { ok: false, error: 'Remote host is not running' }
    const isHandoff = msg?.command === 'handoff' // what this PC plays itself, for the devices' "Continue here"
    try {
      const res = await fetch(`${st.localUrl}/remote/v1/${isHandoff ? 'handoff' : 'cast'}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.token}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify(isHandoff ? msg.payload || {} : msg)
      })
      return await res.json()
    } catch (err) {
      return { ok: false, error: String(err?.message || err) }
    }
  })

  ipcMain.handle('remoteHost:discoverLan', async (event) => {
    if (!fromApp(event)) return []
    return probeLanDiscovery({ timeoutMs: 1400 })
  })

  ipcMain.handle('remoteHost:getWolStatus', async (event) => {
    if (!fromApp(event)) return { ok: false }
    return checkWolReadiness()
  })

  ipcMain.handle('remoteHost:autoConfigureWol', async (event) => {
    if (!fromApp(event)) return { ok: false, error: 'Unauthorized' }
    return autoConfigureWol()
  })

  ipcMain.handle('remoteHost:sendWol', async (event, mac) => {
    if (!fromApp(event)) return { ok: false, error: 'Unauthorized' }
    return sendWakeOnLanPacket(mac)
  })

  ipcMain.handle('remoteHost:openSystemHelper', async (event, target = '') => {
    if (!fromApp(event)) return { ok: false }
    try {
      if (target === 'tailscale') {
        await shell.openExternal('https://tailscale.com/download')
        return { ok: true }
      }
      if (target === 'power-settings') {
        if (process.platform === 'win32') {
          await shell.openExternal('ms-settings:powersleep')
          return { ok: true }
        }
        if (process.platform === 'darwin') {
          await shell.openExternal('x-apple.systempreferences:com.apple.preference.battery')
          return { ok: true }
        }
        return { ok: false, error: 'Open your OS power settings manually.' }
      }
      if (target === 'device-manager' && process.platform === 'win32') {
        const err = await shell.openPath('devmgmt.msc')
        if (err) await shell.openExternal('ms-settings:network-status')
        return { ok: true }
      }
      return { ok: false }
    } catch (err) {
      return { ok: false, error: String(err?.message || err) }
    }
  })

  ipcMain.handle('remoteHost:runStorageCleanup', async (event, opts = {}) => {
    if (!fromApp(event)) return { ok: false, error: 'Unauthorized' }
    const activePaths = [...(Array.isArray(opts?.activePaths) ? opts.activePaths : []), ...server.getActiveStreamPaths()]
    return executeStorageCleanup({
      ...opts,
      activePaths,
      isAllowedPath: (filePath) => libraryFs.isAllowedDeletePathReal(filePath),
      isParentInRoots: (parentReal) => libraryFs.isPathInRegisteredRoots(parentReal)
    })
  })

  ipcMain.on('remoteHost:downloadResult', (event, msg) => {
    if (!fromApp(event) || !msg?.jobId) return
    page.answer(msg.jobId, msg.result || { ok: false, error: 'Empty response from Shiro PC' })
  })

  ipcMain.on('remoteHost:downloadActionResult', (event, msg) => {
    if (!fromApp(event) || !msg?.jobId) return
    page.answer(msg.jobId, msg.result || { ok: false, error: 'Empty response from Shiro PC' })
  })

  const ALLOWED_PROXY_METHODS = new Set(['GET', 'HEAD', 'POST', 'PROPFIND', 'OPTIONS'])
  const MAX_PROXY_BYTES = 16 * 1024 * 1024
  ipcMain.handle('remoteHost:proxyFetch', async (event, rawUrl, opts = {}) => {
    if (!fromApp(event)) return { ok: false, status: 0, statusText: '', headers: {}, text: '', error: 'Forbidden' }
    const urlStr = typeof rawUrl === 'string' ? rawUrl.trim() : ''
    let parsed
    try {
      parsed = new URL(urlStr)
    } catch {
      return { ok: false, status: 0, statusText: '', headers: {}, text: '', error: 'Invalid URL' }
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, status: 0, statusText: '', headers: {}, text: '', error: 'Only http and https URLs are supported' }
    }
    const method = String(opts?.method || 'GET').trim().toUpperCase()
    if (!ALLOWED_PROXY_METHODS.has(method)) {
      return { ok: false, status: 0, statusText: '', headers: {}, text: '', error: `Unsupported method: ${method}` }
    }
    const timeoutMs = Math.max(1_000, Math.min(30_000, Number(opts?.timeoutMs) || 12_000))
    const headers = {}
    if (opts?.headers && typeof opts.headers === 'object') {
      for (const [k, v] of Object.entries(opts.headers)) {
        const key = String(k || '').trim()
        const val = String(v ?? '')
        if (!key || /[\r\n\0]/.test(key) || /[\r\n\0]/.test(val)) continue
        headers[key] = val
      }
    }
    try {
      const SENSITIVE_AUTH_HDR_RX = /^(?:authorization|cookie|x-emby-token|x-emby-authorization|x-plex-token|x-dashboard-token)$/i
      const pinnedHttpHop = (urlObj, pinned, reqMethod, reqHeaders, reqBody, remainingMs) => new Promise((resolve, reject) => {
        const isHttps = urlObj.protocol === 'https:'
        const mod = isHttps ? https : http
        const bareHost = urlObj.hostname.replace(/^\[|\]$/g, '')
        const hdrs = { ...reqHeaders }
        if (!Object.keys(hdrs).some((k) => k.toLowerCase() === 'accept-encoding')) {
          hdrs['Accept-Encoding'] = 'gzip, deflate, br'
        }
        const bodyBuf = reqBody !== undefined ? Buffer.from(reqBody, 'utf8') : null
        if (bodyBuf && !Object.keys(hdrs).some((k) => k.toLowerCase() === 'content-length')) {
          hdrs['Content-Length'] = String(bodyBuf.byteLength)
        }
        const reqOpts = {
          protocol: urlObj.protocol,
          hostname: bareHost,
          port: urlObj.port ? Number(urlObj.port) : (isHttps ? 443 : 80),
          path: `${urlObj.pathname || '/'}${urlObj.search || ''}`,
          method: reqMethod,
          headers: hdrs,
          lookup: (_h, optsArg, cb) => {
            const fn = typeof optsArg === 'function' ? optsArg : cb
            if (optsArg && typeof optsArg === 'object' && optsArg.all) {
              fn(null, [{ address: pinned.address, family: pinned.family }])
            } else {
              fn(null, pinned.address, pinned.family)
            }
          },
          ...(isHttps && !net.isIP(bareHost) ? { servername: bareHost } : {})
        }
        let settled = false
        const done = (fn, val) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          fn(val)
        }
        const req = mod.request(reqOpts, (inRes) => {
          const status = Number(inRes.statusCode) || 0
          const statusText = String(inRes.statusMessage || '')
          const outHeaders = {}
          for (const [k, v] of Object.entries(inRes.headers || {})) {
            if (v === undefined) continue
            outHeaders[String(k).toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v)
          }
          if (status >= 300 && status < 400 && [301, 302, 303, 307, 308].includes(status)) {
            inRes.resume()
            return done(resolve, { ok: false, status, statusText, headers: outHeaders, buf: Buffer.alloc(0) })
          }
          const hasEmptyBody = reqMethod === 'HEAD' || status === 204 || status === 304 ||
            (outHeaders['content-length'] !== undefined && Number(outHeaders['content-length']) === 0)
          if (hasEmptyBody) {
            inRes.resume()
            return done(resolve, { ok: status >= 200 && status < 300, status, statusText, headers: outHeaders, buf: Buffer.alloc(0) })
          }
          const declaredLen = Number(outHeaders['content-length'] || 0)
          if (Number.isFinite(declaredLen) && declaredLen > MAX_PROXY_BYTES) {
            inRes.destroy()
            req.destroy()
            return done(resolve, { ok: false, status, statusText, headers: {}, error: 'Response too large' })
          }
          const enc = String(outHeaders['content-encoding'] || '').toLowerCase()
          const needDecompress = enc.includes('gzip') || enc.includes('br') || enc.includes('deflate')
          let decompressor = null
          let sawBytes = false
          const chunks = []
          let totalBytes = 0
          const pushChunk = (chunk) => {
            totalBytes += chunk.byteLength
            if (totalBytes > MAX_PROXY_BYTES) {
              try { decompressor?.destroy() } catch {}
              try { inRes.destroy() } catch {}
              try { req.destroy() } catch {}
              done(resolve, { ok: false, status, statusText, headers: {}, error: 'Response too large' })
              return
            }
            chunks.push(chunk)
          }
          const finishOk = () => {
            if (!inRes.complete) {
              return done(reject, new Error('Upstream connection closed prematurely'))
            }
            done(resolve, { ok: status >= 200 && status < 300, status, statusText, headers: outHeaders, buf: Buffer.concat(chunks, totalBytes) })
          }
          const onStreamErr = (err) => {
            try { decompressor?.destroy() } catch {}
            try { inRes.destroy() } catch {}
            done(reject, err)
          }
          inRes.on('error', onStreamErr)
          inRes.on('aborted', () => onStreamErr(new Error('Upstream connection aborted')))
          inRes.on('close', () => {
            if (!settled && !inRes.complete) onStreamErr(new Error('Upstream connection closed prematurely'))
          })
          if (needDecompress) {
            inRes.on('data', (rawChunk) => {
              if (settled || !rawChunk?.byteLength) return
              if (!decompressor) {
                sawBytes = true
                decompressor = enc.includes('gzip')
                  ? zlib.createGunzip()
                  : (enc.includes('br') ? zlib.createBrotliDecompress() : zlib.createInflate())
                decompressor.on('data', pushChunk)
                decompressor.on('end', finishOk)
                decompressor.on('error', onStreamErr)
              }
              if (!decompressor.write(rawChunk)) {
                inRes.pause()
                decompressor.once('drain', () => { if (!settled) inRes.resume() })
              }
            })
            inRes.on('end', () => {
              if (settled) return
              if (!sawBytes) return finishOk()
              decompressor.end()
            })
          } else {
            inRes.on('data', pushChunk)
            inRes.on('end', finishOk)
          }
        })
        const timer = setTimeout(() => {
          try { req.destroy(new Error('Request timed out')) } catch {}
          done(reject, new Error('Request timed out'))
        }, Math.max(250, remainingMs))
        req.on('error', (err) => done(reject, err))
        if (bodyBuf) req.write(bodyBuf)
        req.end()
      })

      const initialResolved = await resolveClassifiedHopAddress(parsed.hostname)
      if (!initialResolved.addr) {
        return { ok: false, status: 0, statusText: '', headers: {}, text: '', error: initialResolved.error || 'Could not resolve host' }
      }
      const startedScope = initialResolved.kind
      const initialHost = canonicalHost(parsed.hostname)
      let pinnedAddr = initialResolved.addr
      const deadline = Date.now() + timeoutMs
      let currentUrl = parsed
      let currentMethod = method
      let currentHeaders = { ...headers }
      let currentBody = opts?.body !== undefined && currentMethod !== 'GET' && currentMethod !== 'HEAD' ? String(opts.body) : undefined
      let pinnedRes = null
      for (let hop = 0; hop <= 5; hop++) {
        const remainingMs = Math.max(250, deadline - Date.now())
        pinnedRes = await pinnedHttpHop(currentUrl, pinnedAddr, currentMethod, currentHeaders, currentBody, remainingMs)
        if (pinnedRes.error) {
          return { ok: false, status: pinnedRes.status || 0, statusText: pinnedRes.statusText || '', headers: {}, text: '', error: pinnedRes.error }
        }
        const status = pinnedRes.status
        const statusText = pinnedRes.statusText
        const loc = pinnedRes.headers.location || ''
        if (status >= 300 && status < 400 && [301, 302, 303, 307, 308].includes(status) && hop < 5 && loc) {
          let nextUrl
          try { nextUrl = new URL(loc, currentUrl) } catch {
            return { ok: false, status, statusText, headers: {}, text: '', error: 'Invalid redirect URL' }
          }
          if (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') {
            return { ok: false, status, statusText, headers: {}, text: '', error: 'Blocked redirect protocol' }
          }
          if (currentUrl.protocol === 'https:' && nextUrl.protocol === 'http:') {
            return { ok: false, status, statusText, headers: {}, text: '', error: 'Blocked insecure redirect downgrade' }
          }
          const nextResolved = await resolveClassifiedHopAddress(nextUrl.hostname)
          const nextHost = canonicalHost(nextUrl.hostname)
          if (!nextResolved.addr) {
            return { ok: false, status, statusText, headers: {}, text: '', error: nextResolved.error || 'Blocked redirect' }
          }
          const redirectAllowed = startedScope === 'public'
            ? nextResolved.kind === 'public'
            : (startedScope === 'private'
                ? (nextResolved.kind === 'public' || (nextResolved.kind === 'private' && nextHost === initialHost))
                : (nextResolved.kind === 'public' || (nextResolved.kind === 'loopback' && nextHost === initialHost)))
          if (!redirectAllowed) {
            return { ok: false, status, statusText, headers: {}, text: '', error: 'Blocked redirect to private or local network' }
          }
          const sameOrigin = nextUrl.origin === currentUrl.origin
          if (!sameOrigin) {
            const stripped = {}
            for (const [k, v] of Object.entries(currentHeaders)) {
              if (!SENSITIVE_AUTH_HDR_RX.test(k)) stripped[k] = v
            }
            currentHeaders = stripped
          }
          if (status === 303 || ((status === 301 || status === 302) && currentMethod === 'POST')) {
            currentMethod = 'GET'
            currentBody = undefined
            for (const k of Object.keys(currentHeaders)) {
              if (/^(?:content-length|content-type)$/i.test(k)) delete currentHeaders[k]
            }
          }
          currentUrl = nextUrl
          pinnedAddr = nextResolved.addr
          continue
        }
        break
      }
      const buf = pinnedRes?.buf || Buffer.alloc(0)
      return {
        ok: Boolean(pinnedRes?.ok),
        status: pinnedRes?.status || 0,
        statusText: pinnedRes?.statusText || '',
        headers: pinnedRes?.headers || {},
        text: opts?.wantBytes ? '' : buf.toString('utf8'),
        ...(opts?.wantBytes ? { bytesBase64: buf.toString('base64') } : {})
      }
    } catch (err) {
      return { ok: false, status: 0, statusText: '', headers: {}, text: '', error: String(err?.message || err) }
    }
  })

  ipcMain.handle('remoteHost:setScreenshotFolder', async (event, folder) => {
    if (!fromApp(event)) return false
    const trimmed = typeof folder === 'string' ? folder.trim() : ''
    if (!trimmed) {
      screenshotFolder = ''
      return true
    }
    const check = await libraryFs.isPathInRegisteredRoots(trimmed)
    screenshotFolder = check?.allowed && check.resolvedPath ? check.resolvedPath : ''
    return true
  })

  async function startHost () {
    try {
      await yieldStandbyHelper({ port: config.port, token: config.token, pid: process.pid, rootDir })
      const st = await server.start({
        port: config.port,
        exposeMode: config.exposeMode,
        serverName: config.serverName,
        token: config.token,
        allowRemoteDelete: config.allowRemoteDelete
      })
      log.info(`[remote-host] auto-started at ${st.lanUrl || st.tailscaleUrl || st.localUrl}`)
      await syncStandbyState({ spawnWatcher: true })
    } catch (err) {
      log.warn('[remote-host] auto-start failed:', err?.message || err)
    }
  }

  function startIfReadLate () {
    if (readConfigLate() && config.enabled && !server.getStatus().running) startHost()
  }

  if (config.enabled) startHost()
  libraryFs.onAllowlistChange(() => server.foldersChanged())
  // Switched off, the page sends nothing that would have them read late: settings that could not be read at the start may say it is on.
  if (configUnread) {
    const again = setInterval(() => {
      startIfReadLate()
      if (!configUnread) clearInterval(again)
    }, 30_000)
    again.unref?.()
  }

  const controller = {
    notifyLocalIndexChange () {
      try { server.notifyLocalIndexChange() } catch {}
    },
    async destroy () {
      page.destroy()
      await server.destroy()
      if (standbyActive()) {
        const meta = writeStandbyMetadata(rootDir, { enabled: true })
        await ensureStandbyHelperRunning({ rootDir, watchPid: process.pid, helperScriptPath: meta.helperScriptPath })
      }
    }
  }
  appCtx.remoteHost = controller
  return controller
}
