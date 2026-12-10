import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { app, ipcMain, shell } from 'electron'
import log from 'electron-log'
import { createRemoteHostServer, generateRemoteToken } from './server.js'
import { probeLanDiscovery } from './discovery.js'
import { checkWolReadiness, autoConfigureWol, sendWakeOnLanPacket } from './wol.js'
import { sanitizePort, sanitizeExposeMode } from '../localIndex/network.js'
import { executeStorageCleanup } from '../storageCleanup.js'
import { performExtensionFetch } from '../extensionFetch.js'
import * as libraryFs from '../libraryFs.js'
import { saveScreenshotToDisk } from '../mpv/index.js'

const DEFAULT_CONFIG = Object.freeze({
  enabled: false,
  port: 8789,
  exposeMode: 'lan',
  serverName: '',
  token: '',
  allowRemoteDelete: false
})

function readJsonSafe (file) {
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {}
  return null
}

function writeJsonAtomic (file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp.${process.pid}`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n')
  fs.renameSync(tmp, file)
}

/**
 * Attach Shiru PC's Remote Companion server to the Electron App lifecycle.
 * Allows an Android TV (or phone) running Shiru to send downloads to this PC and stream saved episodes back.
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

  let config = {
    ...DEFAULT_CONFIG,
    ...(readJsonSafe(configPath) || {})
  }
  config.port = sanitizePort(config.port, 8789)
  config.exposeMode = sanitizeExposeMode(config.exposeMode || 'lan')
  config.serverName = String(config.serverName || os.hostname() || 'Shiru PC').trim().slice(0, 80)
  if (!config.token || typeof config.token !== 'string') {
    config.token = generateRemoteToken()
    try { writeJsonAtomic(configPath, config) } catch {}
  }

  /** @type {Map<string, { resolve: Function, timer: any }>} */
  const pendingDownloads = new Map()
  /** @type {Map<string, { resolve: Function, timer: any }>} */
  const pendingDownloadActions = new Map()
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

  async function forwardDownloadToRenderer (payload) {
    const wc = appCtx.mainWindow?.webContents
    if (!wc || wc.isDestroyed()) {
      return { ok: false, statusCode: 503, error: 'Shiru desktop window is not ready' }
    }
    let nextPayload = payload
    // Resolve remote `.torrent` URLs in the main process using the SSRF-safe public-IP fetcher
    // so arbitrary/private URLs are never fetched directly by WebTorrent or the renderer.
    if (payload?.torrentUrl && !payload.torrentBase64 && !payload.magnet) {
      try {
        const res = await performExtensionFetch(
          payload.torrentUrl,
          { method: 'GET', timeoutMs: 15_000, maxBodyBytes: 10 * 1024 * 1024 },
          appCtx.extFetchDeps
        )
        if (!res?.ok || !res.body || !res.body.byteLength) {
          return { ok: false, statusCode: 422, error: res?.error || `Could not fetch torrent file (HTTP ${res?.status || 'error'})` }
        }
        const { torrentUrl: _drop, ...rest } = payload
        nextPayload = { ...rest, torrentBase64: Buffer.from(res.body).toString('base64') }
      } catch (err) {
        return { ok: false, statusCode: 422, error: String(err?.message || 'Could not fetch torrent file') }
      }
    }
    const jobId = crypto.randomUUID()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingDownloads.delete(jobId)
        resolve({ ok: false, statusCode: 504, error: 'Timed out waiting for Shiru PC to accept the download' })
      }, 30_000)
      timer.unref?.()
      pendingDownloads.set(jobId, { resolve, timer })
      const sent = sendToRenderer('remoteHost:downloadRequest', { jobId, payload: nextPayload })
      if (!sent) {
        clearTimeout(timer)
        pendingDownloads.delete(jobId)
        resolve({ ok: false, statusCode: 503, error: 'Could not reach Shiru desktop renderer' })
      }
    })
  }

  function normPath (p) {
    const resolved = path.resolve(String(p || ''))
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }

  async function handleRemoteDelete (entry) {
    if (!config.allowRemoteDelete || !entry?.path) {
      return { ok: false, error: 'Remote delete is disabled' }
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
      sendToRenderer('remoteHost:episodeDeleted', { id: entry.id, path: entry.path, anilistId: entry.anilistId, episode: entry.episode })
      return { ok: true }
    } catch (err) {
      return { ok: false, error: String(err?.message || err) }
    }
  }

  function forwardDownloadActionToRenderer ({ hash, action }) {
    const wc = appCtx.mainWindow?.webContents
    if (!wc || wc.isDestroyed()) {
      return Promise.resolve({ ok: false, statusCode: 503, error: 'Shiru desktop window is not ready' })
    }
    const jobId = crypto.randomUUID()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingDownloadActions.delete(jobId)
        resolve({ ok: false, statusCode: 504, error: 'Timed out waiting for Shiru PC' })
      }, 15_000)
      timer.unref?.()
      pendingDownloadActions.set(jobId, { resolve, timer })
      const sent = sendToRenderer('remoteHost:downloadAction', { jobId, hash, action })
      if (!sent) {
        clearTimeout(timer)
        pendingDownloadActions.delete(jobId)
        resolve({ ok: false, statusCode: 503, error: 'Could not reach Shiru desktop renderer' })
      }
    })
  }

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

  const server = createRemoteHostServer({
    port: config.port,
    exposeMode: config.exposeMode,
    serverName: config.serverName,
    token: config.token,
    allowRemoteDelete: config.allowRemoteDelete === true,
    isPathInRegisteredRoots: (p) => libraryFs.isLexicallyInRegisteredRoots(p),
    isAllowedVideoPath: (p) => libraryFs.isAllowedVideoPathReal(p),
    onDownloadRequest: forwardDownloadToRenderer,
    onDownloadAction: forwardDownloadActionToRenderer,
    onSaveScreenshot: handleSaveRemoteScreenshot,
    onDeleteEpisode: handleRemoteDelete,
    onProgressUpdate: (entries) => {
      sendToRenderer('remoteHost:progressUpdate', entries)
    },
    onProfileUpdate: (profile) => {
      try { writeJsonAtomic(profilePath, profile) } catch {}
      sendToRenderer('remoteHost:profileUpdate', profile)
    },
    onStatusChange: (status) => {
      sendToRenderer('remoteHost:status', { supported: true, config: { ...config }, ...status })
      appCtx.updateTrayStatus?.({
        remoteRunning: !!status?.running,
        remoteUrl: status?.lanUrl || status?.tailscaleUrl || status?.localUrl || '',
        connectedDevices: Array.isArray(status?.connectedDevices) ? status.connectedDevices.length : 0
      })
    },
    log: (...args) => log.info('[remote-host]', ...args)
  })

  const savedProfile = readJsonSafe(profilePath)
  if (savedProfile) server.setProfileSnapshot(savedProfile, false, true)

  function fullStatus () {
    return {
      supported: true,
      config: { ...config },
      ...server.getStatus()
    }
  }

  ipcMain.handle('remoteHost:getStatus', (event) => {
    if (!fromApp(event)) return null
    return fullStatus()
  })

  ipcMain.handle('remoteHost:configure', async (event, next = {}) => {
    if (!fromApp(event)) return null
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

    try { writeJsonAtomic(configPath, config) } catch {}

    if (!config.enabled) {
      await server.stop()
      return fullStatus()
    }

    const needRestart = !wasEnabled || !server.getStatus().running || prevPort !== config.port || prevExpose !== config.exposeMode
    if (needRestart) {
      try {
        await server.start({
          port: config.port,
          exposeMode: config.exposeMode,
          serverName: config.serverName,
          token: config.token,
          allowRemoteDelete: config.allowRemoteDelete
        })
      } catch (err) {
        return { ...fullStatus(), error: String(err?.message || err) }
      }
    } else {
      // Apply non-network updates (name/delete flag) cleanly without dropping active streams or SSE clients.
      server.updateConfig({
        serverName: config.serverName,
        allowRemoteDelete: config.allowRemoteDelete
      })
    }

    return fullStatus()
  })

  ipcMain.handle('remoteHost:regenerateToken', (event) => {
    if (!fromApp(event)) return null
    config.token = server.setToken(generateRemoteToken())
    try { writeJsonAtomic(configPath, config) } catch {}
    return fullStatus()
  })

  ipcMain.handle('remoteHost:createPairingCode', (event) => {
    if (!fromApp(event)) return null
    server.createPairingCode(5 * 60_000)
    return fullStatus()
  })

  ipcMain.handle('remoteHost:syncLibrary', (event, snapshot) => {
    if (!fromApp(event)) return false
    server.setLibrarySnapshot(snapshot || {})
    return true
  })

  ipcMain.handle('remoteHost:syncProgress', (event, entries) => {
    if (!fromApp(event)) return false
    server.setProgressSnapshot(Array.isArray(entries) ? entries : [])
    return true
  })

  ipcMain.handle('remoteHost:syncProfile', (event, profile) => {
    if (!fromApp(event)) return null
    if (profile == null) return server.getProfileSnapshot()
    const applied = server.setProfileSnapshot(profile, false)
    const current = server.getProfileSnapshot()
    if (applied) {
      try { writeJsonAtomic(profilePath, current) } catch {}
    }
    return current
  })

  ipcMain.handle('remoteHost:syncAccounts', (event, accounts) => {
    if (!fromApp(event)) return false
    return server.setAccountsSnapshot(accounts || null)
  })

  ipcMain.handle('remoteHost:sendCast', async (event, msg = {}) => {
    if (!fromApp(event)) return { ok: false, error: 'Unauthorized' }
    const st = server.getStatus()
    if (!st.running || !st.localUrl) return { ok: false, error: 'Remote host is not running' }
    try {
      const res = await fetch(`${st.localUrl}/remote/v1/cast`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.token}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify(msg)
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
    const job = pendingDownloads.get(msg.jobId)
    if (!job) return
    clearTimeout(job.timer)
    pendingDownloads.delete(msg.jobId)
    job.resolve(msg.result || { ok: false, error: 'Empty response from Shiru PC' })
  })

  ipcMain.on('remoteHost:downloadActionResult', (event, msg) => {
    if (!fromApp(event) || !msg?.jobId) return
    const job = pendingDownloadActions.get(msg.jobId)
    if (!job) return
    clearTimeout(job.timer)
    pendingDownloadActions.delete(msg.jobId)
    job.resolve(msg.result || { ok: false, error: 'Empty response from Shiru PC' })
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
      const res = await fetch(parsed.toString(), {
        method,
        headers,
        ...(opts?.body !== undefined && method !== 'GET' && method !== 'HEAD' ? { body: String(opts.body) } : {}),
        signal: AbortSignal.timeout(timeoutMs)
      })
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.byteLength > MAX_PROXY_BYTES) {
        return { ok: false, status: res.status, statusText: res.statusText || '', headers: {}, text: '', error: 'Response too large' }
      }
      const outHeaders = {}
      res.headers?.forEach?.((v, k) => { outHeaders[String(k).toLowerCase()] = v })
      return {
        ok: res.ok,
        status: res.status,
        statusText: res.statusText || '',
        headers: outHeaders,
        text: buf.toString('utf8')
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

  if (config.enabled) {
    server.start({
      port: config.port,
      exposeMode: config.exposeMode,
      serverName: config.serverName,
      token: config.token,
      allowRemoteDelete: config.allowRemoteDelete
    }).then((st) => {
      log.info(`[remote-host] auto-started at ${st.lanUrl || st.tailscaleUrl || st.localUrl}`)
    }).catch((err) => {
      log.warn('[remote-host] auto-start failed:', err?.message || err)
    })
  }

  const controller = {
    async destroy () {
      for (const [, job] of pendingDownloads) {
        clearTimeout(job.timer)
        job.resolve({ ok: false, statusCode: 503, error: 'Shiru PC is closing' })
      }
      pendingDownloads.clear()
      for (const [, job] of pendingDownloadActions) {
        clearTimeout(job.timer)
        job.resolve({ ok: false, statusCode: 503, error: 'Shiru PC is closing' })
      }
      pendingDownloadActions.clear()
      await server.destroy()
    }
  }
  appCtx.remoteHost = controller
  return controller
}
