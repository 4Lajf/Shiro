import path from 'node:path'
import crypto from 'node:crypto'
import { app, ipcMain } from 'electron'
import log from 'electron-log'
import { createEmbeddedLocalIndexServer, sanitizeUpstreamIndexUrl, scrubLocalIndexError } from './server.js'
import { detectNetworkAddresses, sanitizePort, sanitizeExposeMode } from './network.js'
import { normalizeSeedUrl } from './seedStore.js'
import { readJsonSafe, writeJsonAtomic } from '../atomicJson.js'
import { isDev } from '../userDataInit.js'
import { rememberPrivate } from '@/modules/logSecrets.js'
import { privateAddressTexts } from '@/modules/urlSecrets.js'

const DEFAULT_CONFIG = Object.freeze({
  enabled: false,
  extensionKey: '',
  indexSetting: 'indexUrl',
  sourcesUrl: '',
  remoteIndexUrl: '',
  port: 8787,
  exposeMode: 'local',
  autoCatchup: true
})

const sanitizeExternalIndexUrl = sanitizeUpstreamIndexUrl

const writePrettyJson = (file, data) => writeJsonAtomic(file, data, { pretty: true })

/**
 * Attach Shiru's embedded local index server to the Electron App lifecycle and expose
 * main-window-only IPC handlers.
 *
 * @param {import('../app.js').default} appCtx
 */
export function attachLocalIndex (appCtx) {
  const rootDir = path.join(app.getPath('userData'), 'local-index')
  const configPath = path.join(rootDir, 'config.json')
  const snapshotPath = path.join(rootDir, 'extension-snapshot.json')
  const cacheDir = path.join(rootDir, 'cache')
  const seedDir = path.join(rootDir, 'seed')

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
  config.port = sanitizePort(config.port, 8787)
  config.exposeMode = sanitizeExposeMode(config.exposeMode)
  config.sourcesUrl = normalizeSeedUrl(config.sourcesUrl)
  config.remoteIndexUrl = sanitizeExternalIndexUrl(config.remoteIndexUrl)
  // Known to the log before the window is there to tell it (logPrivacy.js).
  rememberPrivate([config.remoteIndexUrl, config.sourcesUrl].flatMap(privateAddressTexts))

  let extensionSnapshot = readJsonSafe(snapshotPath) || null

  /** @type {Map<string, { resolve: Function, reject: Function, onProgress?: Function, onPartial?: Function, timer: any }>} */
  const pendingBuilds = new Map()

  function sendToRenderer (channel, payload) {
    const wc = appCtx.mainWindow?.webContents
    if (!wc || wc.isDestroyed()) return
    try { wc.send(channel, payload) } catch {}
  }

  function requestMissBuild ({ anilistId, episode, media, resolution, fresh, onProgress, onPartial }) {
    const wc = appCtx.mainWindow?.webContents
    if (!wc || wc.isDestroyed() || !config.extensionKey) return Promise.resolve(null)
    const jobId = crypto.randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingBuilds.delete(jobId)
        resolve(null)
      }, 90_000)
      timer.unref?.()
      pendingBuilds.set(jobId, { resolve, reject, onProgress, onPartial, timer })
      sendToRenderer('localIndex:buildRequest', {
        jobId,
        extensionKey: config.extensionKey,
        anilistId,
        episode,
        media,
        resolution,
        fresh
      })
    })
  }

  const server = createEmbeddedLocalIndexServer({
    isDevelopment: isDev,
    dataDir: cacheDir,
    seedDir,
    port: config.port,
    exposeMode: config.exposeMode,
    sourcesUrl: config.sourcesUrl,
    upstreamUrl: config.remoteIndexUrl,
    autoCatchup: config.autoCatchup !== false,
    getExtensionSnapshot: () => extensionSnapshot,
    buildMiss: requestMissBuild,
    onStatusChange: (status) => {
      sendToRenderer('localIndex:status', { supported: true, config, ...status })
      try { appCtx.remoteHost?.notifyLocalIndexChange?.() } catch {}
    },
    log: (...args) => log.info('[local-index]', ...args)
  })

  function fullStatus () {
    return {
      supported: true,
      config: { ...config },
      ...server.getStatus()
    }
  }

  ipcMain.handle('localIndex:getStatus', (event) => {
    if (!fromApp(event)) return null
    return fullStatus()
  })

  ipcMain.handle('localIndex:detectNetwork', (event) => {
    if (!fromApp(event)) return null
    return detectNetworkAddresses()
  })

  ipcMain.handle('localIndex:syncExtension', (event, payload) => {
    if (!fromApp(event) || !payload || typeof payload !== 'object') return false
    const manifest = payload.manifest && typeof payload.manifest === 'object' ? payload.manifest : null
    const code = typeof payload.code === 'string' && payload.code.trim() ? payload.code : null
    const indexSetting = typeof payload.indexSetting === 'string' && payload.indexSetting.trim() ? payload.indexSetting.trim() : (config.indexSetting || 'indexUrl')
    if (manifest) {
      const extensionKey = String(payload.extensionKey || config.extensionKey || '')
      extensionSnapshot = {
        extensionKey,
        indexSetting,
        manifest,
        code: code || (extensionSnapshot?.extensionKey === extensionKey && extensionSnapshot.code) || null // never that of another one
      }
      try { writePrettyJson(snapshotPath, extensionSnapshot) } catch {}
    }
    if (typeof payload.sourcesUrl === 'string' && payload.sourcesUrl.trim()) {
      const safe = normalizeSeedUrl(payload.sourcesUrl)
      if (safe && safe !== config.sourcesUrl) {
        config.sourcesUrl = safe
        rememberPrivate(privateAddressTexts(safe))
        server.setSourcesUrl(safe)
        try { writePrettyJson(configPath, config) } catch {}
      }
    }
    return true
  })

  ipcMain.handle('localIndex:configure', async (event, next = {}) => {
    if (!fromApp(event)) return null
    const wasEnabled = config.enabled
    const prevPort = config.port
    const prevExpose = config.exposeMode

    if (typeof next.enabled === 'boolean') config.enabled = next.enabled
    if (typeof next.extensionKey === 'string' && next.extensionKey.trim()) config.extensionKey = next.extensionKey.trim()
    if (typeof next.indexSetting === 'string' && next.indexSetting.trim()) config.indexSetting = next.indexSetting.trim()
    if (typeof next.sourcesUrl === 'string') {
      config.sourcesUrl = normalizeSeedUrl(next.sourcesUrl)
      rememberPrivate(privateAddressTexts(config.sourcesUrl))
      server.setSourcesUrl(config.sourcesUrl)
    }
    if (typeof next.remoteIndexUrl === 'string') {
      config.remoteIndexUrl = sanitizeExternalIndexUrl(next.remoteIndexUrl)
      rememberPrivate(privateAddressTexts(config.remoteIndexUrl))
      server.setUpstreamUrl(config.remoteIndexUrl)
    }
    if (next.port !== undefined) config.port = sanitizePort(next.port, config.port)
    if (next.exposeMode !== undefined) config.exposeMode = sanitizeExposeMode(next.exposeMode)
    if (typeof next.autoCatchup === 'boolean') {
      config.autoCatchup = next.autoCatchup
      server.setAutoCatchup(config.autoCatchup)
    }

    try { writePrettyJson(configPath, config) } catch {}

    if (!config.enabled) {
      server.cancelSeedImport()
      await server.stop()
      if (next.purgeSeed === true) server.purgeData({ includeCache: true })
      try { appCtx.remoteHost?.notifyLocalIndexChange?.() } catch {}
      return fullStatus()
    }

    const needRestart = !wasEnabled || !server.getStatus().running || prevPort !== config.port || prevExpose !== config.exposeMode
    if (needRestart) {
      try {
        await server.start({ port: config.port, exposeMode: config.exposeMode, sourcesUrl: config.sourcesUrl, upstreamUrl: config.remoteIndexUrl })
      } catch (err) {
        return { ...fullStatus(), error: server.getStatus().lastError || scrubLocalIndexError(err) }
      }
    }

    const wantDownload = next.downloadSeed === true || (!server.getStatus().seedReady && next.downloadSeed !== false)
    if (wantDownload && (config.sourcesUrl || next.seedUrl)) {
      const importJob = server.downloadAndImportSeed({
        seedUrl: next.seedUrl || '',
        seedMetaUrl: next.seedMetaUrl || '',
        force: next.forceSeed === true,
        onProgress: (p) => sendToRenderer('localIndex:progress', p)
      })
      if (next.waitForSeed === true) {
        try {
          await importJob
        } catch (err) {
          return { ...fullStatus(), error: server.getStatus().lastError || scrubLocalIndexError(err) }
        }
      } else {
        importJob.catch((err) => log.warn('[local-index] seed download failed:', err?.message || err))
      }
    }

    return fullStatus()
  })

  ipcMain.handle('localIndex:start', async (event) => {
    if (!fromApp(event)) return null
    config.enabled = true
    try { writePrettyJson(configPath, config) } catch {}
    try {
      await server.start({ port: config.port, exposeMode: config.exposeMode, sourcesUrl: config.sourcesUrl })
    } catch (err) {
      return { ...fullStatus(), error: server.getStatus().lastError || scrubLocalIndexError(err) }
    }
    return fullStatus()
  })

  ipcMain.handle('localIndex:stop', async (event, opts = {}) => {
    if (!fromApp(event)) return null
    config.enabled = false
    try { writePrettyJson(configPath, config) } catch {}
    server.cancelSeedImport()
    await server.stop()
    if (opts?.purgeSeed === true) server.purgeData({ includeCache: true })
    return fullStatus()
  })

  ipcMain.handle('localIndex:syncDelta', async (event, opts = {}) => {
    if (!fromApp(event)) return null
    return server.syncDelta({ force: opts?.force === true })
  })

  ipcMain.on('localIndex:buildUpdate', (event, msg) => {
    if (!fromApp(event) || !msg?.jobId) return
    const job = pendingBuilds.get(msg.jobId)
    if (!job) return
    if (msg.type === 'progress') job.onProgress?.(msg.payload)
    else if (msg.type === 'partial') job.onPartial?.(msg.payload)
  })

  ipcMain.on('localIndex:buildResult', (event, msg) => {
    if (!fromApp(event) || !msg?.jobId) return
    const job = pendingBuilds.get(msg.jobId)
    if (!job) return
    clearTimeout(job.timer)
    pendingBuilds.delete(msg.jobId)
    if (msg.error) job.resolve(null)
    else job.resolve(msg.list || null)
  })

  // Auto-start embedded local index when previously enabled by the user, or sweep any residual
  // seed/cache files left behind from when local index was disabled.
  if (config.enabled) {
    server.start({ port: config.port, exposeMode: config.exposeMode, sourcesUrl: config.sourcesUrl })
      .then((st) => log.info(`[local-index] auto-started at ${st.localUrl}${st.tailscaleAttached ? ` (Tailscale: ${st.tailscaleUrl})` : ''}`))
      .catch((err) => log.warn('[local-index] auto-start failed:', err?.message || err))
  } else {
    const st = server.getStatus()
    if (st.seedDiskBytes > 0 || st.cachedFiles > 0) {
      log.info(`[local-index] cleaning up ${(st.seedDiskBytes / (1024 * 1024)).toFixed(1)} MB of residual local-index files while disabled`)
      server.purgeData({ includeCache: true })
    }
  }

  const controller = {
    getLocalUrl () {
      const st = server.getStatus()
      if (st?.running && st?.localUrl) return String(st.localUrl)
      return sanitizeExternalIndexUrl(config.remoteIndexUrl)
    },
    async destroy () {
      for (const [, job] of pendingBuilds) {
        clearTimeout(job.timer)
        job.resolve(null)
      }
      pendingBuilds.clear()
      await server.destroy()
    }
  }
  appCtx.localIndex = controller
  return controller
}
