import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { app, ipcMain } from 'electron'
import log from 'electron-log'
import { createRemoteHostServer, generateRemoteToken } from './server.js'
import { probeLanDiscovery } from './discovery.js'
import { sanitizePort, sanitizeExposeMode } from '../localIndex/network.js'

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

  function forwardDownloadToRenderer (payload) {
    const wc = appCtx.mainWindow?.webContents
    if (!wc || wc.isDestroyed()) {
      return Promise.resolve({ ok: false, statusCode: 503, error: 'Shiru desktop window is not ready' })
    }
    const jobId = crypto.randomUUID()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingDownloads.delete(jobId)
        resolve({ ok: false, statusCode: 504, error: 'Timed out waiting for Shiru PC to accept the download' })
      }, 30_000)
      timer.unref?.()
      pendingDownloads.set(jobId, { resolve, timer })
      const sent = sendToRenderer('remoteHost:downloadRequest', { jobId, payload })
      if (!sent) {
        clearTimeout(timer)
        pendingDownloads.delete(jobId)
        resolve({ ok: false, statusCode: 503, error: 'Could not reach Shiru desktop renderer' })
      }
    })
  }

  const server = createRemoteHostServer({
    port: config.port,
    exposeMode: config.exposeMode,
    serverName: config.serverName,
    token: config.token,
    allowRemoteDelete: config.allowRemoteDelete === true,
    onDownloadRequest: forwardDownloadToRenderer,
    onProgressUpdate: (entries) => {
      sendToRenderer('remoteHost:progressUpdate', entries)
    },
    onStatusChange: (status) => {
      sendToRenderer('remoteHost:status', { supported: true, config: { ...config }, ...status })
    },
    log: (...args) => log.info('[remote-host]', ...args)
  })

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
      // Apply non-network updates (name/delete flag) cleanly without dropping connections unless needed.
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

  ipcMain.handle('remoteHost:discoverLan', async (event) => {
    if (!fromApp(event)) return []
    return probeLanDiscovery({ timeoutMs: 1400 })
  })

  ipcMain.on('remoteHost:downloadResult', (event, msg) => {
    if (!fromApp(event) || !msg?.jobId) return
    const job = pendingDownloads.get(msg.jobId)
    if (!job) return
    clearTimeout(job.timer)
    pendingDownloads.delete(msg.jobId)
    job.resolve(msg.result || { ok: false, error: 'Empty response from Shiru PC' })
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
      await server.destroy()
    }
  }
  appCtx.remoteHost = controller
  return controller
}
