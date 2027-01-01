import path from 'node:path'
import crypto from 'node:crypto'
import { env } from 'node:process'
import { createEmbeddedLocalIndexServer, sanitizeUpstreamIndexUrl, scrubLocalIndexError } from '../../../electron/src/main/localIndex/server.js'
import { detectNetworkAddresses, sanitizePort, sanitizeExposeMode } from '../../../electron/src/main/localIndex/network.js'
import { normalizeSeedUrl } from '../../../electron/src/main/localIndex/seedStore.js'
import { configForAccount, configWithoutExtension, cleanPorts, cleanSetAside, portsBefore, shownConfig } from '../../../electron/src/main/localIndex/accounts.js'
import { readJsonKept, writeJsonAtomic } from '../../../electron/src/main/atomicJson.js'
import { hideTokens, rememberPrivate } from '../../../common/modules/logSecrets.js'
import { privateAddressTexts } from '../../../common/modules/urlSecrets.js'

const DEFAULT_CONFIG = Object.freeze({
  enabled: false,
  extensionKey: '',
  indexSetting: 'indexUrl',
  sourcesUrl: '',
  remoteIndexUrl: '',
  /** Whose private server this is, and those of the other accounts (accounts.js). */
  account: '',
  setAside: {},
  port: 8787,
  /** The ports it had before (accounts.js). */
  formerPorts: [],
  exposeMode: 'local',
  // Low-friction mobile default: serve instant enriched seed hits + on-demand misses + subtle SWR
  // for RELEASING shows without running 3-minute AniList background scraping sweeps on phone battery/data.
  // Rolling-window revalidation of older releases belongs to the remote server.
  autoCatchup: false,
  autoCatchupExplicit: false
})

const writePrettyJson = (file, data) => writeJsonAtomic(file, data, { pretty: true })

let attachedController = null

/**
 * Attach Shiro's embedded local index server inside Android's nodejs-mobile background
 * process (`capacitor-nodejs`, Node 24) and expose RPC + push events over `bridge.channel`.
 *
 * @param {any} channel
 * @param {(() => string) | null} [getDataPath]
 */
export function attachCapacitorLocalIndex (channel, getDataPath = null) {
  if (attachedController) return attachedController

  let baseDir = ''
  try { baseDir = typeof getDataPath === 'function' ? String(getDataPath() || '').trim() : '' } catch {}
  if (!baseDir) baseDir = String(env.DATADIR || env.TMPDIR || '/tmp').trim()

  const rootDir = path.join(baseDir, 'local-index')
  const configPath = path.join(rootDir, 'config.json')
  const snapshotPath = path.join(rootDir, 'extension-snapshot.json')
  const cacheDir = path.join(rootDir, 'cache')
  const seedDir = path.join(rootDir, 'seed')

  function configFrom (saved) {
    const next = { ...DEFAULT_CONFIG, ...(saved || {}) }
    // Migrate older phone configs that persisted the legacy `autoCatchup: true` default without explicit opt-in.
    if (next.autoCatchup === true && next.autoCatchupExplicit !== true) {
      next.autoCatchup = false
    }
    next.port = sanitizePort(next.port, 8787)
    next.exposeMode = sanitizeExposeMode(next.exposeMode)
    next.sourcesUrl = normalizeSeedUrl(next.sourcesUrl)
    next.remoteIndexUrl = sanitizeUpstreamIndexUrl(next.remoteIndexUrl)
    next.account = String(next.account || '')
    next.setAside = cleanSetAside(next.setAside, sanitizeUpstreamIndexUrl)
    next.formerPorts = cleanPorts(next.formerPorts)
    rememberPrivate([next.remoteIndexUrl, next.sourcesUrl, ...Object.values(next.setAside).map((server) => server.remoteIndexUrl)].flatMap(privateAddressTexts))
    return next
  }
  const savedConfig = readJsonKept(configPath, { tries: 3 })
  let config = configFrom(savedConfig.data)
  /** The file is there but could not be read: nothing is written over it, and it is asked for again at every use. */
  let configUnread = savedConfig.unread
  /** The settings changed meanwhile, put on top of the file once it can be read. @type {Set<string>} */
  const changedMeanwhile = new Set()
  /** As `configForAccount` takes them. */
  let wiredMeanwhile = [false, false]

  /** The settings that could not be read at the start, once they can be. */
  function readConfigLate () {
    if (!configUnread) return
    const { data, unread } = readJsonKept(configPath)
    if (unread) return
    configUnread = false
    // The account is changed first: what was changed meanwhile is that account's.
    config = configFrom({ ...configForAccount(configFrom(data), config.account, ...wiredMeanwhile), ...Object.fromEntries([...changedMeanwhile].map((key) => [key, config[key]])) })
    if (changedMeanwhile.size) saveConfig([])
    server.setSourcesUrl(config.sourcesUrl)
    server.setUpstreamUrl(config.remoteIndexUrl)
    server.setAutoCatchup?.(config.autoCatchup === true)
  }

  /** @param {string[]} changed the settings this write is for */
  function saveConfig (changed) {
    if (configUnread) return changed.forEach((key) => changedMeanwhile.add(key))
    try { writePrettyJson(configPath, config) } catch {}
  }

  const savedSnapshot = readJsonKept(snapshotPath, { tries: 3 })
  let extensionSnapshot = savedSnapshot.data
  let snapshotUnread = savedSnapshot.unread
  function snapshotNow () {
    if (snapshotUnread) {
      const { data, unread } = readJsonKept(snapshotPath)
      snapshotUnread = unread
      extensionSnapshot ||= data
    }
    return extensionSnapshot
  }

  /** @type {Map<string, { resolve: Function, onProgress?: Function, onPartial?: Function, timer: any }>} */
  const pendingBuilds = new Map()

  function sendToRenderer (eventName, payload) {
    try { channel.send(eventName, payload) } catch {}
  }

  function requestMissBuild ({ anilistId, episode, media, resolution, fresh, onProgress, onPartial }) {
    if (!config.extensionKey) return Promise.resolve(null)
    const jobId = crypto.randomUUID()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingBuilds.delete(jobId)
        resolve(null)
      }, 90_000)
      timer.unref?.()
      pendingBuilds.set(jobId, { resolve, onProgress, onPartial, timer })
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
    isDevelopment: process.env.NODE_ENV === 'development', // written in by webpack
    dataDir: cacheDir,
    seedDir,
    port: config.port,
    exposeMode: config.exposeMode,
    sourcesUrl: config.sourcesUrl,
    upstreamUrl: config.remoteIndexUrl,
    autoCatchup: config.autoCatchup === true,
    memoryMb: 24, // a phone has less to spare than a PC
    syncsOnceADay: true,
    getExtensionSnapshot: snapshotNow,
    buildMiss: requestMissBuild,
    onStatusChange: (status) => {
      sendToRenderer('localIndex:status', { supported: true, config: shownConfig(config), isUnread: configUnread, ...status })
    },
    log: (...args) => console.log('[local-index]', ...args.map((arg) => hideTokens(typeof arg === 'string' ? arg : String(arg))))
  })

  function fullStatus () {
    return {
      supported: true,
      config: shownConfig(config),
      isUnread: configUnread, // then these are not the viewer's
      ...server.getStatus()
    }
  }

  async function handleMethod (method, payload = {}) {
    readConfigLate()
    snapshotNow()
    if (method === 'getStatus' && config.enabled && !configUnread && !server.getStatus().running && savedConfig.unread) {
      await server.start({ port: config.port, exposeMode: config.exposeMode, sourcesUrl: config.sourcesUrl }).catch(() => {}) // not started with the app: see configUnread
    }
    switch (method) {
      case 'getStatus':
        return fullStatus()

      case 'detectNetwork':
        return detectNetworkAddresses()

      case 'syncExtension': {
        if (!payload || typeof payload !== 'object') return false
        const manifest = payload.manifest && typeof payload.manifest === 'object' ? payload.manifest : null
        const code = typeof payload.code === 'string' && payload.code.trim() ? payload.code : null
        const indexSetting = typeof payload.indexSetting === 'string' && payload.indexSetting.trim()
          ? payload.indexSetting.trim()
          : (config.indexSetting || 'indexUrl')
        if (manifest) {
          const extensionKey = String(payload.extensionKey || config.extensionKey || '')
          extensionSnapshot = {
            extensionKey,
            indexSetting,
            manifest,
            code: code || (extensionSnapshot?.extensionKey === extensionKey && extensionSnapshot.code) || null // never that of another one
          }
          if (!snapshotUnread) try { writePrettyJson(snapshotPath, extensionSnapshot) } catch {}
        }
        if (typeof payload.sourcesUrl === 'string' && payload.sourcesUrl.trim()) {
          const safe = normalizeSeedUrl(payload.sourcesUrl)
          if (safe && safe !== config.sourcesUrl) {
            config.sourcesUrl = safe
            rememberPrivate(privateAddressTexts(safe))
            server.setSourcesUrl(safe)
            saveConfig(['sourcesUrl'])
          }
        }
        return true
      }

      case 'configure': {
        const next = payload && typeof payload === 'object' ? payload : {}
        const wasEnabled = config.enabled
        const prevPort = config.port
        const prevExpose = config.exposeMode
        const before = { ...config }
        if (typeof next.forgetKey === 'string') config = configWithoutExtension(config, next.forgetKey)
        if (typeof next.account === 'string' && next.account) {
          wiredMeanwhile = [next.isWired === true, next.isWiredItself === true]
          config = configForAccount(config, next.account, ...wiredMeanwhile)
        }
        if (config.remoteIndexUrl !== before.remoteIndexUrl) server.setUpstreamUrl(config.remoteIndexUrl)

        if (typeof next.enabled === 'boolean') config.enabled = next.enabled
        if (typeof next.extensionKey === 'string' && next.extensionKey.trim()) config.extensionKey = next.extensionKey.trim()
        if (typeof next.indexSetting === 'string' && next.indexSetting.trim()) config.indexSetting = next.indexSetting.trim()
        if (typeof next.sourcesUrl === 'string') {
          config.sourcesUrl = normalizeSeedUrl(next.sourcesUrl)
          rememberPrivate(privateAddressTexts(config.sourcesUrl))
          server.setSourcesUrl(config.sourcesUrl)
        }
        if (typeof next.remoteIndexUrl === 'string') {
          config.remoteIndexUrl = sanitizeUpstreamIndexUrl(next.remoteIndexUrl)
          rememberPrivate(privateAddressTexts(config.remoteIndexUrl))
          server.setUpstreamUrl(config.remoteIndexUrl)
        }
        if (next.port !== undefined) config.port = sanitizePort(next.port, config.port)
        if (next.exposeMode !== undefined) config.exposeMode = sanitizeExposeMode(next.exposeMode)
        if (typeof next.autoCatchup === 'boolean') {
          config.autoCatchup = next.autoCatchup
          config.autoCatchupExplicit = true
          server.setAutoCatchup?.(config.autoCatchup)
        }

        config.formerPorts = portsBefore(before, config)
        // One that is said again as it was is no change.
        saveConfig(Object.keys(next).filter((key) => Object.hasOwn(DEFAULT_CONFIG, key) && config[key] !== before[key]).flatMap((key) => key === 'autoCatchup' ? [key, 'autoCatchupExplicit'] : key))

        if (!config.enabled) {
          server.cancelSeedImport()
          await server.stop()
          if (next.purgeSeed === true) server.purgeData({ includeCache: true })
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
            importJob.catch((err) => console.error('[local-index] seed download failed:', hideTokens(String(err?.message || err))))
          }
        }

        return fullStatus()
      }

      case 'start': {
        config.enabled = true
        saveConfig(['enabled'])
        try {
          await server.start({ port: config.port, exposeMode: config.exposeMode, sourcesUrl: config.sourcesUrl })
        } catch (err) {
          return { ...fullStatus(), error: server.getStatus().lastError || scrubLocalIndexError(err) }
        }
        return fullStatus()
      }

      case 'stop': {
        config.enabled = false
        saveConfig(['enabled'])
        server.cancelSeedImport()
        await server.stop()
        if (payload?.purgeSeed === true) server.purgeData({ includeCache: true })
        return fullStatus()
      }

      case 'syncDelta':
        return server.syncDelta({ force: payload?.force === true })

      default:
        throw new Error(`Unknown localIndex method: ${String(method)}`)
    }
  }

  channel.on('localIndex:req', async (req) => {
    const reqId = req?.reqId
    if (!reqId) return
    try {
      const result = await handleMethod(req.method, req.payload)
      sendToRenderer('localIndex:res', { reqId, result })
    } catch (err) {
      sendToRenderer('localIndex:res', { reqId, error: scrubLocalIndexError(err) })
    }
  })

  channel.on('localIndex:buildUpdate', (msg) => {
    if (!msg?.jobId) return
    const job = pendingBuilds.get(msg.jobId)
    if (!job) return
    if (msg.type === 'progress') job.onProgress?.(msg.payload)
    else if (msg.type === 'partial') job.onPartial?.(msg.payload)
  })

  channel.on('localIndex:buildResult', (msg) => {
    if (!msg?.jobId) return
    const job = pendingBuilds.get(msg.jobId)
    if (!job) return
    clearTimeout(job.timer)
    pendingBuilds.delete(msg.jobId)
    if (msg.error) job.resolve(null)
    else job.resolve(msg.list || null)
  })

  if (config.enabled) {
    server.start({ port: config.port, exposeMode: config.exposeMode, sourcesUrl: config.sourcesUrl })
      .then((st) => console.log(`[local-index] auto-started at ${st.localUrl}${st.tailscaleAttached ? ` (Tailscale: ${st.tailscaleUrl})` : ''}`))
      .catch((err) => console.error('[local-index] auto-start failed:', hideTokens(String(err?.message || err))))
  } else if (!configUnread) { // not known to be off: its files stay
    const st = server.getStatus()
    if (st.seedDiskBytes > 0 || st.cachedFiles > 0) {
      console.log(`[local-index] cleaning up ${(st.seedDiskBytes / (1024 * 1024)).toFixed(1)} MB of residual local-index files while disabled`)
      server.purgeData({ includeCache: true })
    }
  }

  attachedController = {
    async destroy () {
      for (const [, job] of pendingBuilds) {
        clearTimeout(job.timer)
        job.resolve(null)
      }
      pendingBuilds.clear()
      await server.destroy()
      attachedController = null
    }
  }
  return attachedController
}
