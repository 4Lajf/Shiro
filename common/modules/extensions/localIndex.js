import { writable } from 'simple-store-svelte'
import { proxy } from 'comlink'
import { LOCAL_INDEX } from '@/modules/bridge.js'
import { usableIndexUrl } from '@/modules/homeNames.js'
import { SUPPORTS } from '@/modules/support.js'
import { settings } from '@/modules/settings.js'
import { cache, caches } from '@/modules/cache.js'
import { extensionManager } from '@/modules/extensions/manager.js'
import { askWorker } from '@/modules/extensions/workerLink.js'
import {
  getExtensionSetupSpec,
  getExtensionIndexSettingKey,
  shouldPromptExtensionSetup,
  buildExtensionSetupSettings,
  isOwnLocalIndexUrl,
  isExplicitExternalIndexUrl,
  isManagedRemoteIndexUrl,
  normalizeLocalIndexPort
} from '@/modules/extensions/extensionSetup.js'
import { watchMissingIndex } from '@/modules/extensions/missingIndexWatch.js'
import { status as networkStatus } from '@/modules/networking.js'
import { remoteHostIndexUrl } from '@/modules/remoteServer/client.js'
import { isShiroCompanionMode, remoteServerConfigured } from '@/modules/remoteServer/protocol.js'
import Debug from 'debug'

const debug = Debug('ui:local-index')

/**
 * Whether this device should query the paired Shiro PC's search index proxy instead of running
 * its own embedded local index. Always true on devices without embedded index support (Android TV),
 * and opt-in on phones/desktops paired to a Shiro PC so the embedded local index stays active by
 * default (working on 5G and serving as an emergency fallback during remote server outages).
 *
 * @param {any} [s]
 */
export function shouldUsePairedRemoteIndex (s = settings.value) {
  if (!LOCAL_INDEX.supported) return true
  const rs = s?.remoteServer
  return Boolean(remoteServerConfigured(rs) && isShiroCompanionMode(rs?.mode) && rs?.useRemoteIndex === true)
}

/**
 * Whether this device really searches the paired PC's index: with a private server of its own set, it keeps an index of its own in
 * front of that server, also while paired.
 *
 * @param {any} s the settings
 * @param {any} status of the embedded index
 */
export function usesPairedIndex (s, status) {
  return shouldUsePairedRemoteIndex(s) && !status?.config?.remoteIndexUrl
}

/** @type {import('simple-store-svelte').Writable<any>} */
export const localIndexStatus = writable({
  supported: !!LOCAL_INDEX.supported,
  running: false,
  port: 8787,
  exposeMode: 'local',
  localUrl: 'http://127.0.0.1:8787',
  tailscaleIp: null,
  tailscaleUrl: null,
  tailscaleAttached: false,
  lanIp: null,
  lanUrl: null,
  seedReady: false,
  seedImporting: false,
  seedEpisodes: 0,
  seedMeta: null,
  importProgress: null,
  cachedFiles: 0,
  portInUse: false,
  lastError: null,
  config: { enabled: false, extensionKey: '', port: 8787, exposeMode: 'local', sourcesUrl: '', indexSetting: 'indexUrl' }
})

/** @type {import('simple-store-svelte').Writable<any>} */
export const localIndexProgress = writable(null)

/** @type {import('simple-store-svelte').Writable<{ key: string, extension: any, manual: boolean } | null>} */
export const extensionSetupRequest = writable(null)

let initialized = false
const promptedThisSession = new Set()
const pendingEnablePromptKeys = new Set()
/** Those that wait for their turn to be started: asked for again meanwhile, it is that one start. */
const waitingStarts = new Map()
const lastAutoSeedFailureAt = new Map()
const AUTO_SEED_RETRY_BACKOFF_MS = 5 * 60_000
let failedSeedDownloads = 0
/** How long until settings of the index that could not be read are asked for again. */
const UNREAD_RETRY_MS = 30_000

/** What changes the index looks at it first, and there is one for all extensions: each waits for the one before it, though not for ever. */
const TURN_MS = 60_000
let lastTurn = Promise.resolve()
/** @template T @param {() => Promise<T> | T} change @returns {Promise<T>} */
function inTurn (change) {
  const done = lastTurn.then(change)
  let timer
  const late = new Promise((resolve) => { timer = setTimeout(resolve, TURN_MS) })
  lastTurn = Promise.race([done.then(() => {}, () => {}), late]).finally(() => clearTimeout(timer))
  return done
}

export function openExtensionSetup (key, extension, { manual = true } = {}) {
  if (!key || !extension || !getExtensionSetupSpec(extension)) return
  extensionSetupRequest.set({ key, extension, manual })
}

export function closeExtensionSetup () {
  extensionSetupRequest.set(null)
}

/** Every key there was since the start, and for each one that came the ones of the same extension that went in that step. */
const seenKeys = new Set()
/** @type {Map<string, Set<string>>} */
const cameFor = new Map()
let lastKeys = []
const idOf = (key) => key.slice(key.lastIndexOf('/') + 1)

/** An update that gives an extension another key moves its settings along in one step: that is how the two are told from two extensions. */
function noteKeys (extensions) {
  const keys = Object.keys(extensions)
  const gone = lastKeys.filter((key) => !extensions[key])
  for (const key of keys) {
    if (lastKeys.includes(key)) continue
    const before = gone.filter((one) => idOf(one) === idOf(key))
    cameFor.set(key, new Set(before.flatMap((one) => [one, ...(cameFor.get(one) || [])])))
  }
  for (const key of keys) seenKeys.add(key)
  lastKeys = keys
  return gone
}

/** Whether `key` is what an update made of the extension that had the key `owner`. Of an update before this start only the id tells. */
const isSameUpdated = (key, owner) => idOf(key) === idOf(owner) && (seenKeys.has(owner) ? !!cameFor.get(key)?.has(owner) : true)

/** The key it has now, after an update that came in between, or none when it was removed. One not seen yet keeps its own. */
function keyNow (key) {
  const extensions = settings.value.extensionsNew || {}
  if (extensions[key] || !seenKeys.has(key)) return key
  return Object.keys(extensions).find((one) => cameFor.get(one)?.has(key)) || ''
}

/** Whether an address is that of the index on this device, also at a port it had before: only the extension that was set up gets the new one. */
const isOfIndex = (url, config, port = config?.port) => [port || 8787, config?.port || 8787, ...(config?.formerPorts || [])].some((one) => isOwnLocalIndexUrl(url, one))

/** The account these settings are of. */
const account = () => String(cache.cacheID || '')
/** The extensions of this account that have the address of the index, or of the private server behind it. */
const wiredOnes = (config) => Object.values(settings.value.extensionsNew || {}).filter((entry) => {
  const has = entry?.settings?.[config?.indexSetting || 'indexUrl']
  return isOfIndex(has, config) || isExplicitExternalIndexUrl(has, config?.remoteIndexUrl)
})
const isWired = (config) => wiredOnes(config).length > 0
/** Noted on an extension that got the address while signed out: an account that is signed in to then may only have it from there. */
const wiredBy = () => account() === 'default' ? { isWiredSignedOut: true } : {}
/** Whether the index was last used by another account, or nobody knows by which one: its private server is not this one's then. */
const isOfOther = (config) => !!account() && (config?.account || '') !== account() && (!!config?.account || !isWired(config))

/** This account uses the index from here on: the private server of the one before is set aside, and its own is back. @param {any} status */
async function takeIndex (status) {
  if (!account() || !status?.config || status.config.account === account()) return status
  const now = await LOCAL_INDEX.configure({ account: account(), isWired: isWired(status.config), isWiredItself: wiredOnes(status.config).some((entry) => !entry.isWiredSignedOut), downloadSeed: false })
  if (!now || typeof now !== 'object') return status
  localIndexStatus.set(now)
  return now
}

/**
 * The index on this device asks one private server, that of one extension (`config.extensionKey`), and keeps its address itself: the
 * extension then only has the address of this index. That address is a key and stays that extension's own. Whether it is the one with this
 * key: also when it was given another key by an update, which moves its settings along.
 * @param {string} key
 * @param {any} config
 */
function ownsPrivateServer (key, config) {
  const extensions = settings.value.extensionsNew || {}
  if (isOfOther(config)) return false
  if (!config?.extensionKey || config.extensionKey === key) return true
  return !extensions[config.extensionKey] && isSameUpdated(key, config.extensionKey) && isOfIndex(extensions[key]?.settings?.[config.indexSetting || 'indexUrl'], config)
}

/** The key of that extension now, or none once it is gone. */
function ownerOf (config) {
  const extensions = settings.value.extensionsNew || {}
  if (isOfOther(config)) return ''
  if (!config?.extensionKey || extensions[config.extensionKey]) return config?.extensionKey || ''
  return Object.keys(extensions).find((key) => ownsPrivateServer(key, config)) || ''
}

/** Whether the index is there for the private server of another extension that is on: it is left at that then. */
const isTakenFor = (key, config) => !!config?.remoteIndexUrl && !ownsPrivateServer(key, config) && settings.value.extensionsNew?.[ownerOf(config)]?.enabled === true

/**
 * What the setup window has in the field for the address: the one typed, and that of the private server in place of this index's own. The
 * one place that gives that address out, and only to the extension it belongs to.
 * @param {string} key
 * @param {unknown} typed
 * @param {any} config
 */
export function indexAddressFor (key, typed, config) {
  const has = String(typed || '').trim()
  const own = ownsPrivateServer(key, config) ? String(config?.remoteIndexUrl || '').trim() : ''
  if (!has) return own
  const isOfApp = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(has) || isManagedRemoteIndexUrl(has)
  return isOfApp && !isExplicitExternalIndexUrl(has, own) ? own : has
}

/**
 * The part of the setup window that the index itself keeps, as its settings have it. What the viewer changed in the window stays: whatever
 * is not as it was filled in (`filled`).
 * @template {{ address: string, exposeMode: string, port: number }} T
 * @param {string} key @param {{ indexSetting: string, defaultPort: number }} spec @param {any} config
 * @param {T} form as it is in the window now @param {T} [filled] as it was filled in
 * @returns {T}
 */
export function indexFormFor (key, { defaultPort }, config, form, filled = form) {
  const pick = (name, kept) => form[name] === filled[name] ? kept : form[name]
  return {
    ...form,
    address: pick('address', indexAddressFor(key, form.address, config)),
    exposeMode: pick('exposeMode', config?.exposeMode || 'local'),
    port: pick('port', normalizeLocalIndexPort(config?.port, defaultPort))
  }
}

/** With a private server behind it the index is there for that extension alone: no other one asks it any more. @param {any} status */
async function leaveIndexToOwner (status) {
  const { remoteIndexUrl } = status?.config || {}
  if (!remoteIndexUrl) return
  const owner = ownerOf(status.config)
  const available = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
  /** Each calls the setting what it likes. @type {Array<[string, string]>} */
  const others = Object.keys(settings.value.extensionsNew || {}).filter((key) => key !== owner).map((key) => /** @type {[string, string]} */ ([key, getExtensionIndexSettingKey(available[key]) || 'indexUrl']))
    .filter(([key, name]) => isOfIndex(settings.value.extensionsNew[key]?.settings?.[name], status.config, status.port))
  if (!others.length) return
  settings.update((val) => ({ ...val, extensionsNew: { ...val.extensionsNew, ...Object.fromEntries(others.map(([key, name]) => [key, { ...val.extensionsNew[key], settings: { ...val.extensionsNew[key].settings, [name]: '' } }])) } }))
  for (const [key] of others) await extensionManager.updateExtensionSettings(key)
}

/** Those that are on and can use the index, once it is free again. */
async function startForOthers () {
  const available = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
  for (const [key, entry] of Object.entries(settings.value.extensionsNew || {})) {
    if (entry?.enabled && available[key] && getExtensionSetupSpec(available[key])?.localIndex) await ensureAutoLocalIndex(key, available[key])
  }
}

/** Gives an extension the address of its private server back, before the index is used for another one or stopped. @param {any} status */
async function givePrivateServerBack (status) {
  const { indexSetting = 'indexUrl', remoteIndexUrl: address } = status?.config || {}
  const key = ownerOf(status?.config)
  const entry = key && settings.value.extensionsNew?.[key]
  const has = String(entry?.settings?.[indexSetting] || '').trim()
  if (!entry || (has && !isOfIndex(has, status.config, status.port))) return
  if (has === (address || '')) return
  settings.update((val) => ({ ...val, extensionsNew: { ...val.extensionsNew, [key]: { ...val.extensionsNew[key], settings: { ...val.extensionsNew[key].settings, [indexSetting]: address || '' } } } }))
  await extensionManager.updateExtensionSettings(key)
}

/** The address of a private server whose extension is gone is of use to nobody. */
async function forgetServerOfRemoved () {
  const config = localIndexStatus.value?.config
  if (!config?.remoteIndexUrl || !config.extensionKey || ownerOf(config)) return
  const status = await LOCAL_INDEX.configure({ enabled: false, purgeSeed: true, remoteIndexUrl: '', forgetKey: config.extensionKey, downloadSeed: false }).catch(() => null)
  if (status && typeof status === 'object') localIndexStatus.set(status)
}

/**
 * Automatically start the embedded local index server, begin background seed download if needed,
 * and wire loopback `indexUrl` (preserving any explicit custom remote server URL) so search
 * relies on the local index first and only falls back to live search when something goes wrong.
 *
 * @param {string} key
 * @param {any} extension
 * @param {{ forceSeed?: boolean }} [opts]
 */
export async function ensureAutoLocalIndex (key, extension, { forceSeed = false } = {}) {
  if (!LOCAL_INDEX.supported || !key || !extension) return null
  const spec = getExtensionSetupSpec(extension)
  if (!spec?.localIndex) return null
  if (!settings.value.extensionsNew?.[key]?.enabled) return null
  // One that runs already may have looked at the settings before they changed: then it takes another.
  const waiting = waitingStarts.get(key)
  if (waiting && !forceSeed) return waiting
  const start = inTurn(() => {
    if (waitingStarts.get(key) === start) waitingStarts.delete(key)
    return startIndexFor(key, extension, spec, forceSeed)
  })
  waitingStarts.set(key, start)
  return start
}

/** @param {string} key @param {any} extension @param {any} spec @param {boolean} forceSeed */
async function startIndexFor (key, extension, spec, forceSeed) {
  if (!settings.value.extensionsNew?.[key]?.enabled) return localIndexStatus.value // switched off while it waited
  try {
    let st = localIndexStatus.value
    try {
      const fresh = await LOCAL_INDEX.getStatus()
      if (fresh && typeof fresh === 'object') {
        localIndexStatus.set(fresh)
        if (fresh.importProgress) localIndexProgress.set(fresh.importProgress)
        st = fresh
      }
    } catch {}
    if (st?.isUnread) return st // started now, it would be with the defaults in place of what the viewer set up
    st = await takeIndex(st)

    const cfg = st?.config || {}
    const safePort = normalizeLocalIndexPort(cfg.port, spec.localIndex.defaultPort || 8787)
    const exposeMode = cfg.exposeMode || 'local'
    const currentEntry = settings.value.extensionsNew?.[key] || { enabled: true, settings: {} }
    const idxKey = spec.localIndex.indexSetting
    const existingIdx = String(currentEntry.settings?.[idxKey] || '').trim()
    const isOwner = ownsPrivateServer(key, cfg)
    // Another extension that is on has its private server behind the index: it is left at that, and this one asks as it is set up.
    if (isTakenFor(key, cfg)) {
      await leaveIndexToOwner(st)
      return st
    }
    if (!isOwner && cfg.remoteIndexUrl) await givePrivateServerBack(st)
    const configuredExternal = isOwner ? String(cfg.remoteIndexUrl || '').trim() : ''
    const explicitExternalMatch = isExplicitExternalIndexUrl(existingIdx, configuredExternal)
    // The private server is remembered in the index's own settings: an address the paired PC gave out never speaks against it.
    const configDrivenExternal = Boolean((!existingIdx || isOfIndex(existingIdx, cfg, safePort) || isManagedRemoteIndexUrl(existingIdx)) && configuredExternal)
    const effectiveExternalUrl = explicitExternalMatch
      ? existingIdx
      : (configDrivenExternal
          ? configuredExternal
          : (
              existingIdx &&
              !isOfIndex(existingIdx, cfg, safePort) &&
              !isManagedRemoteIndexUrl(existingIdx) &&
              !(currentEntry.autoIndexUrl && existingIdx === String(currentEntry.autoIndexUrl).trim())
                ? existingIdx
                : ''
            ))
    // One this index cannot ask stays with the extension, as it was typed: put behind the index it would just be gone.
    if (effectiveExternalUrl && !usableIndexUrl(effectiveExternalUrl)) return st
    const hasCustomRemoteServer = Boolean(effectiveExternalUrl)
    const usePairedPcIndex = !hasCustomRemoteServer && shouldUsePairedRemoteIndex()
    const sourcesKey = spec.localIndex.sourcesSetting
    const sourcesDefault = (extension.settings || []).find((s) => s?.key === sourcesKey)?.default || spec.localIndex.sourcesUrl || ''
    const sourcesUrl = String(currentEntry.settings?.[sourcesKey] ?? sourcesDefault ?? '').trim()

    // If the user explicitly chose to rely solely on the paired PC's search index (no custom remote
    // server), stop the embedded local server and purge any residual local seed/cache files.
    // When a custom remote server IS configured on a device with embedded local index support,
    // keep the embedded local server running in front of it as an upstream-first gateway with
    // instant local emergency fallback + 24h additive background delta sync.
    if (usePairedPcIndex) {
      let nextStatus = st
      const hasResidual = Boolean(st?.seedReady || (st?.seedDiskBytes || 0) > 0 || (st?.cachedFiles || 0) > 0)
      if (st?.running || cfg.enabled === true || st?.seedImporting || hasResidual || cfg.remoteIndexUrl) {
        nextStatus = await LOCAL_INDEX.configure({
          enabled: false,
          purgeSeed: true,
          remoteIndexUrl: '',
          extensionKey: key,
          indexSetting: idxKey,
          sourcesUrl,
          port: safePort,
          exposeMode,
          downloadSeed: false,
          waitForSeed: false
        }).catch(() => st)
        if (nextStatus && typeof nextStatus === 'object') {
          localIndexStatus.set(nextStatus)
          localIndexProgress.set(nextStatus.importProgress || null)
        }
      }
      syncRemoteHostIndexForExtensions(remoteHostIndexUrl.value)
      settings.update((val) => {
        const latest = val?.extensionsNew?.[key]
        if (!latest || !latest.enabled || latest.setupDone === true) return val
        return {
          ...val,
          extensionsNew: {
            ...val.extensionsNew,
            [key]: {
              ...latest,
              setupDone: true
            }
          }
        }
      })
      return nextStatus
    }

    await syncExtensionToLocalIndex(key, extension).catch(() => {})

    // Re-check live settings after async awaits so we never resurrect a disabled extension or paired PC index mode.
    const latestAfterSync = settings.value.extensionsNew?.[key]
    if (!latestAfterSync?.enabled || (!hasCustomRemoteServer && shouldUsePairedRemoteIndex())) return localIndexStatus.value

    let allowAutoSeed = true
    if (!forceSeed) {
      const lastFail = lastAutoSeedFailureAt.get(key) || 0
      if (lastFail && Date.now() - lastFail < AUTO_SEED_RETRY_BACKOFF_MS) allowAutoSeed = false
      if (allowAutoSeed && SUPPORTS.isAndroid) {
        try {
          const { isMeteredCellularAsync } = await import('@/modules/cellularGuard.js')
          if (await isMeteredCellularAsync()) allowAutoSeed = false
        } catch {}
      }
    } else {
      lastAutoSeedFailureAt.delete(key)
    }

    const needsServerStart = !st?.running || cfg.enabled !== true || cfg.extensionKey !== key || String(cfg.remoteIndexUrl || '') !== effectiveExternalUrl
    const needsSeedDownload = forceSeed || (allowAutoSeed && !st?.seedReady && !st?.seedImporting)
    let nextStatus = st

    if (needsServerStart || needsSeedDownload) {
      nextStatus = await LOCAL_INDEX.configure({
        enabled: true,
        remoteIndexUrl: effectiveExternalUrl,
        extensionKey: key,
        indexSetting: idxKey,
        sourcesUrl,
        port: safePort,
        exposeMode,
        downloadSeed: needsSeedDownload,
        forceSeed: forceSeed && !st?.seedReady, // one that is there is only replaced by a newer one
        waitForSeed: false
      })
      if (nextStatus && typeof nextStatus === 'object') {
        localIndexStatus.set(nextStatus)
        if (nextStatus.importProgress) localIndexProgress.set(nextStatus.importProgress)
        if (!nextStatus.seedReady && !nextStatus.seedImporting && nextStatus.lastError) {
          lastAutoSeedFailureAt.set(key, Date.now())
        }
      }
    }

    // Wire loopback indexUrl automatically so the extension talks to the embedded local gateway
    // (which proxies upstream-first when `remoteIndexUrl` is set and falls back to local seed +
    // 24h additive delta cache during outages, or serves local seed directly when standalone).
    const targetLocalUrl = nextStatus?.localUrl || `http://127.0.0.1:${safePort}`
    if (nextStatus?.running && !nextStatus?.error && (hasCustomRemoteServer || !shouldUsePairedRemoteIndex())) {
      let wired = false
      settings.update((val) => {
        const latest = val?.extensionsNew?.[key]
        if (!latest || !latest.enabled) return val
        const liveIdx = String(latest.settings?.[idxKey] || '').trim()
        const liveShouldWire =
          !liveIdx ||
          isOfIndex(liveIdx, cfg, safePort) ||
          isManagedRemoteIndexUrl(liveIdx) ||
          (hasCustomRemoteServer && isExplicitExternalIndexUrl(liveIdx, effectiveExternalUrl))
        if (liveShouldWire && liveIdx !== targetLocalUrl) {
          wired = true
          return {
            ...val,
            extensionsNew: {
              ...val.extensionsNew,
              [key]: {
                ...latest,
                setupDone: true,
                autoIndexUrl: '',
                ...wiredBy(),
                settings: {
                  ...(latest.settings || {}),
                  [idxKey]: targetLocalUrl
                }
              }
            }
          }
        }
        if (latest.setupDone !== true) {
          return {
            ...val,
            extensionsNew: {
              ...val.extensionsNew,
              [key]: {
                ...latest,
                setupDone: true
              }
            }
          }
        }
        return val
      })
      if (wired) await extensionManager.updateExtensionSettings(key)
    } else if (hasCustomRemoteServer && nextStatus && !nextStatus.running) await givePrivateServerBack(nextStatus) // it can ask that one itself
    await leaveIndexToOwner(nextStatus)
    return nextStatus
  } catch (err) {
    debug('ensureAutoLocalIndex failed:', err)
    return null
  }
}

export async function retryLocalIndexDownload () {
  const available = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
  const extMap = settings.value.extensionsNew || {}
  const targetKey = ownerOf(localIndexStatus.value?.config) ||
    Object.keys(available).find((k) => extMap[k]?.enabled && getExtensionSetupSpec(available[k])?.localIndex)
  if (!targetKey || !available[targetKey]) return null
  // With the index there it is the port that was asked about, unless a download of a newer one failed.
  const { seedReady } = localIndexStatus.value || {}
  return ensureAutoLocalIndex(targetKey, available[targetKey], { forceSeed: !seedReady || localIndexProgress.value?.phase === 'error' })
}

/**
 * Sync the installed extension's manifest, cached JS bundle, and configured `sourcesUrl` to Electron's
 * embedded local index so Tailscale clients can install/update directly from `/index.json`.
 */
export async function syncExtensionToLocalIndex (key, extension) {
  if (!LOCAL_INDEX.supported || !key || !extension) return false
  const spec = getExtensionSetupSpec(extension)
  if (!spec?.localIndex) return false
  const extState = settings.value.extensionsNew?.[key]
  const sourcesKey = spec.localIndex.sourcesSetting
  const sourcesDefault = (extension.settings || []).find((s) => s?.key === sourcesKey)?.default || spec.localIndex.sourcesUrl || ''
  const sourcesUrl = String(extState?.settings?.[sourcesKey] ?? sourcesDefault ?? '').trim()
  let code = null
  try {
    const codeKey = `${key}:${extension.version}`
    const cached = await cache.cachedEntry(caches.EXTENSIONS, codeKey, true)
    if (typeof cached === 'string' && cached.trim()) code = cached
  } catch {}
  return LOCAL_INDEX.syncExtension({
    extensionKey: key,
    indexSetting: spec.localIndex.indexSetting,
    manifest: extension,
    code,
    sourcesUrl
  })
}

async function handleBuildRequest (req) {
  if (!req?.jobId) return
  try {
    const key = req.extensionKey
    const current = async () => (key && await extensionManager.whenExtensionReady(key)) || Object.values(extensionManager.activeWorkers.value || {})[0]
    const worker = await current()
    if (!worker || !(await askWorker(worker, (one) => one.hasList(), current))) {
      LOCAL_INDEX.sendBuildResult({ jobId: req.jobId, error: 'Extension worker unavailable' })
      return
    }
    const media = req.media || null
    const titles = media
      ? [media.title?.romaji, media.title?.english, ...(media.synonyms || [])].filter(Boolean)
      : []
    const query = {
      anilistId: Number(req.anilistId),
      episode: Number(req.episode) || 1,
      episodeCount: media?.episodes || undefined,
      resolution: req.resolution === '' ? '' : String(req.resolution || '1080'),
      titles,
      media
    }
    const onUpdate = proxy((evt) => {
      if (!evt || typeof evt !== 'object') return
      if (evt.type === 'progress') {
        LOCAL_INDEX.sendBuildUpdate({ jobId: req.jobId, type: 'progress', payload: { progress: evt.progress, stage: evt.stage, found: evt.found } })
      } else if (evt.type === 'partial' && evt.list) {
        LOCAL_INDEX.sendBuildUpdate({ jobId: req.jobId, type: 'partial', payload: evt.list })
      }
    })
    const res = await askWorker(worker, (one) => one.queryList(query, true, {
      enabled: true,
      fresh: req.fresh === true,
      bypassIndex: true
    }, onUpdate), current)
    LOCAL_INDEX.sendBuildResult({ jobId: req.jobId, list: res?.list || null })
  } catch (err) {
    debug('miss build failed:', err)
    LOCAL_INDEX.sendBuildResult({ jobId: req.jobId, error: String(err?.message || err) })
  }
}

/**
 * Check if any currently enabled extension needs setup (first-time setup on startup, or
 * local search index download prompt whenever enabled and the index is not yet downloaded).
 *
 * @param {string} [preferredKey]
 * @param {{ onEnable?: boolean }} [options]
 */
export async function checkPendingExtensionSetup (preferredKey = '', { onEnable = false } = {}) {
  if (extensionSetupRequest.value) return
  if (!onEnable && preferredKey && pendingEnablePromptKeys.has(preferredKey)) return

  const available = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
  const candidates = preferredKey && available[preferredKey]
    ? [[preferredKey, available[preferredKey]]]
    : Object.entries(available)
  if (!candidates.length) return

  let st = localIndexStatus.value
  const trackedKeys = []
  const shouldRefreshStatus = onEnable && LOCAL_INDEX.supported && candidates.some(([, ext]) => !!getExtensionSetupSpec(ext)?.localIndex)

  try {
    if (shouldRefreshStatus) {
      for (const [key] of candidates) {
        pendingEnablePromptKeys.add(key)
        trackedKeys.push(key)
      }
      try {
        // In its turn, or an answer from before a change could take the place of the one after it.
        const fresh = await inTurn(async () => {
          const now = await LOCAL_INDEX.getStatus()
          if (now && typeof now === 'object') localIndexStatus.set(now)
          return now
        })
        if (fresh && typeof fresh === 'object') {
          if (fresh.importProgress) localIndexProgress.set(fresh.importProgress)
          st = fresh
        }
      } catch (err) {
        debug('failed to refresh local index status on enable:', err)
      }
      if (extensionSetupRequest.value) return
    }

    const latestAvailable = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
    const latestExtSettings = settings.value.extensionsNew || {}
    const latestCandidates = preferredKey && latestAvailable[preferredKey]
      ? [[preferredKey, latestAvailable[preferredKey]]]
      : Object.entries(latestAvailable)

    for (const [key, extension] of latestCandidates) {
      if (!onEnable && pendingEnablePromptKeys.has(key)) continue
      const spec = getExtensionSetupSpec(extension)
      if (spec?.localIndex && LOCAL_INDEX.supported && latestExtSettings[key]?.enabled) {
        ensureAutoLocalIndex(key, extension).catch(() => {})
        continue
      }
      if (promptedThisSession.has(key)) continue
      if (shouldPromptExtensionSetup(extension, latestExtSettings[key], {
        onEnable,
        localIndexSupported: !!LOCAL_INDEX.supported,
        seedReady: !!st?.seedReady,
        seedImporting: !!st?.seedImporting
      })) {
        promptedThisSession.add(key)
        extensionSetupRequest.set({ key, extension, manual: false })
        return
      }
    }
  } finally {
    for (const key of trackedKeys) pendingEnablePromptKeys.delete(key)
  }
}

/**
 * Automatically wire any enabled extension declaring `localIndex` metadata (such as Release Matcher)
 * to the paired Shiro PC's capability-scoped index proxy URL when PC is online (on Android TV per R528,
 * or on Android phones/laptops configured to use the paired PC's index), and clear our managed URL
 * when PC goes offline so the device falls back cleanly to direct lookup. Never touches a user's
 * manually configured external server URL, and never a device that keeps an index of its own in front of a private server.
 *
 * @param {string} [targetUrl]
 */
export function syncRemoteHostIndexForExtensions (targetUrl = remoteHostIndexUrl.value) {
  if (!usesPairedIndex(settings.value, localIndexStatus.value)) return false
  const nextUrl = String(targetUrl || '').trim()
  const available = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
  const updatedKeys = []
  settings.update((val) => {
    const curExtMap = val?.extensionsNew || {}
    let nextExtMap = null
    for (const [key, entry] of Object.entries(curExtMap)) {
      if (!entry?.enabled) continue
      const idxKey = getExtensionIndexSettingKey(available[key]) || (entry?.settings && Object.prototype.hasOwnProperty.call(entry.settings, 'indexUrl') ? 'indexUrl' : '')
      if (!idxKey) continue
      const curIdx = String(entry?.settings?.[idxKey] || '').trim()
      const prevManaged = String(entry?.autoIndexUrl || '').trim()
      // Preserve any custom external server URL the user entered manually.
      const isManagedOrBlank = !curIdx || isOwnLocalIndexUrl(curIdx) || isManagedRemoteIndexUrl(curIdx) || (Boolean(prevManaged) && curIdx === prevManaged)
      if (!isManagedOrBlank) continue
      if (curIdx === nextUrl && prevManaged === nextUrl) continue
      if (!nextExtMap) nextExtMap = { ...curExtMap }
      nextExtMap[key] = {
        ...entry,
        setupDone: true,
        autoIndexUrl: nextUrl,
        settings: {
          ...(entry.settings || {}),
          [idxKey]: nextUrl
        }
      }
      updatedKeys.push(key)
    }
    return nextExtMap ? { ...val, extensionsNew: nextExtMap } : val
  })
  if (updatedKeys.length) {
    debug('synced paired PC search index URL for TV extensions:', nextUrl ? '(connected)' : '(cleared)')
    for (const key of updatedKeys) {
      extensionManager.updateExtensionSettings(key).catch(() => {})
    }
  }
  return updatedKeys.length > 0
}

/**
 * Initialize the renderer <-> Electron main bridge for the embedded local index server.
 */
export async function initLocalIndexBridge () {
  if (initialized) return
  initialized = true

  // Watch for newly enabled extensions synchronously before any async bridge calls.
  let lastEnabled = new Set(
    Object.entries(settings.value.extensionsNew || {})
      .filter(([, v]) => v?.enabled)
      .map(([k]) => k)
  )
  let lastUsePairedRemote = shouldUsePairedRemoteIndex(settings.value)
  /** What could not be read at this start says nothing about what is installed or on. */
  const isUnread = () => !!(cache.isUnread?.(caches.GENERAL, 'settings') || cache.isUnread?.(caches.EXTENSIONS, 'extensionSources'))
  const isInUse = () => { const { running, seedImporting, config } = localIndexStatus.value || {}; return !!(running || seedImporting || config?.enabled || config?.remoteIndexUrl) }
  /** Its extension was removed, and that was no update that gave it another key. Of another account's only its being installed tells. */
  const isOrphaned = () => {
    const config = localIndexStatus.value?.config
    if (!config?.extensionKey || !isInUse() || ownerOf(config) || isUnread()) return false
    return !isOfOther(config) || !Object.keys(cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}).some((key) => idOf(key) === idOf(config.extensionKey))
  }
  /** Those switched off or removed since it was last looked at. */
  const left = new Set()
  let isLeaving = false
  /** The index is there for one extension. Looked at in its turn: only then is it known for which one, and whether it is off still. */
  const stopForLeft = async () => {
    if (isLeaving) return
    isLeaving = true
    try {
      do {
        const keys = [...left] // one that leaves from here on gets a turn of its own, behind a setup that was asked for before
        left.clear()
        const isStopped = await inTurn(async () => {
          const owner = ownerOf(localIndexStatus.value?.config)
          if (isOrphaned()) await forgetServerOfRemoved()
          else if (owner && isInUse() && keys.some((key) => keyNow(key) === owner) && !settings.value.extensionsNew[owner].enabled) await stopIndex()
          else return false
          return true
        })
        if (!isStopped) continue
        await startForOthers() // one that asked it as well goes on with what is there
        await inTurn(() => isOrphaned() && stopIndex())
      } while (left.size)
    } finally {
      isLeaving = false
    }
  }
  settings.subscribe((val) => {
    const extMap = val?.extensionsNew || {}
    for (const key of noteKeys(extMap)) left.add(key)
    for (const key of [...lastEnabled]) {
      if (!extMap[key]?.enabled) {
        lastEnabled.delete(key)
        // R3/R432: when the extension that owns the embedded local index is disabled/removed, stop the server.
        left.add(key)
      }
    }
    if (LOCAL_INDEX.supported && (left.size || isOrphaned())) stopForLeft().catch(() => {})
    for (const [key, state] of Object.entries(extMap)) {
      if (state?.enabled && !lastEnabled.has(key)) {
        lastEnabled.add(key)
        checkPendingExtensionSetup(key, { onEnable: true })
      }
    }
    const nextUsePairedRemote = shouldUsePairedRemoteIndex(val)
    if (LOCAL_INDEX.supported && nextUsePairedRemote !== lastUsePairedRemote) {
      lastUsePairedRemote = nextUsePairedRemote
      const available = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
      for (const [key, state] of Object.entries(extMap)) {
        if (!state?.enabled) continue
        const ext = available[key]
        if (ext && getExtensionSetupSpec(ext)?.localIndex) {
          ensureAutoLocalIndex(key, ext).catch(() => {})
        }
      }
    }
  })

  if (LOCAL_INDEX.supported) {
    LOCAL_INDEX.onStatus((status) => {
      if (status && typeof status === 'object') {
        // Its port was taken and is free again: the extension asks this index again.
        const isBack = status.running && localIndexStatus.value?.portInUse && !localIndexStatus.value.running
        localIndexStatus.set(status)
        if (status.importProgress !== undefined) localIndexProgress.set(status.importProgress)
        if (isBack) startForOthers().catch(() => {})
      }
    })
    LOCAL_INDEX.onProgress((progress) => {
      localIndexProgress.set(progress)
      // Only the failure itself counts: the status repeats the last error every few minutes.
      if (progress?.phase === 'error') {
        failedSeedDownloads++
        const key = localIndexStatus.value?.config?.extensionKey
        if (key) lastAutoSeedFailureAt.set(key, Date.now())
      }
    })
    LOCAL_INDEX.onBuildRequest((req) => {
      handleBuildRequest(req)
    })

    const lookAtStart = async (isAgain = false) => {
      const st = await inTurn(async () => {
        const now = await LOCAL_INDEX.getStatus()
        if (now && typeof now === 'object') localIndexStatus.set(now)
        return now
      })
      if (st && typeof st === 'object') {
        if (st.importProgress) localIndexProgress.set(st.importProgress)
        if (st.isUnread) return void setTimeout(() => lookAtStart(true).catch(() => {}), UNREAD_RETRY_MS)
        // Its extension can be gone or off since the last time, by a backup that was loaded. In an account that did not use the index it
        // was never switched on: that says nothing, and the index goes on for the paired devices.
        if (st.config?.extensionKey && (st.config.account || '') === account() && !isUnread()) left.add(st.config.extensionKey)
        await stopForLeft()
        if (isAgain) await startForOthers() // none was started until now
      }
    }
    try {
      await lookAtStart()
    } catch (err) {
      debug('failed to fetch initial local index status:', err)
    }

    // Sync paired PC index proxy URL whenever paired PC comes online/switches LAN<->Tailscale.
    remoteHostIndexUrl.subscribe((url) => {
      if (shouldUsePairedRemoteIndex()) {
        syncRemoteHostIndexForExtensions(url)
      }
    })

    // Back from a time without a network, the private server is asked at once instead of at the next hourly look.
    let wasOffline = false
    networkStatus.subscribe(async (value) => {
      const isBack = wasOffline && value !== 'offline'
      wasOffline = value === 'offline'
      if (!isBack || !localIndexStatus.value?.running || !localIndexStatus.value?.config?.remoteIndexUrl) return
      try {
        // On mobile data once a day is enough, however often it comes and goes.
        const { isMeteredCellularAsync } = await import('@/modules/cellularGuard.js')
        await LOCAL_INDEX.syncDelta?.({ force: !(SUPPORTS.isAndroid && await isMeteredCellularAsync()) })
      } catch {}
    })

    watchMissingIndex({
      network: networkStatus,
      isReady: () => Boolean(localIndexStatus.value?.seedReady) || usesPairedIndex(settings.value, localIndexStatus.value),
      isBusy: () => Boolean(localIndexStatus.value?.seedImporting),
      failedDownloads: () => failedSeedDownloads,
      download: ({ networkBack }) => {
        if (networkBack) lastAutoSeedFailureAt.clear()
        const available = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
        for (const [key, entry] of Object.entries(settings.value.extensionsNew || {})) {
          if (entry?.enabled && available[key] && getExtensionSetupSpec(available[key])?.localIndex) ensureAutoLocalIndex(key, available[key]).catch(() => {})
        }
      }
    })

    // Sync and auto-start embedded local index (or stop & wire PC index) for any enabled extension declaring localIndex metadata.
    extensionManager.activeWorkers.subscribe((workers) => {
      const available = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
      for (const key of Object.keys(workers || {})) {
        const ext = available[key]
        if (ext && getExtensionSetupSpec(ext)?.localIndex) {
          ensureAutoLocalIndex(key, ext).catch(() => {})
        } else if (ext && getExtensionSetupSpec(ext)) {
          checkPendingExtensionSetup(key)
        }
      }
    })
  } else {
    // Android TV (where embedded local index is off per R528): automatically query the paired
    // Shiro PC's search index proxy whenever PC is online, and clear cleanly if PC goes offline.
    remoteHostIndexUrl.subscribe((url) => {
      syncRemoteHostIndexForExtensions(url)
    })
    extensionManager.activeWorkers.subscribe(() => {
      syncRemoteHostIndexForExtensions(remoteHostIndexUrl.value)
    })
  }

  // Also check shortly after startup in case an enabled extension hasn't run setup yet.
  setTimeout(() => checkPendingExtensionSetup(), 1500)
}

/**
 * Persist extension setup answers, configure/start/stop the embedded local index server,
 * and wire the extension's `indexUrl` setting automatically.
 */
export const applyExtensionSetup = (answers) => inTurn(() => setUpExtension(answers))

async function setUpExtension ({
  key: keyThen,
  extension,
  action = 'save',
  fieldValues = {},
  enableLocalIndex = false,
  useRemoteIndex = undefined,
  exposeMode = 'local',
  port = 8787,
  /** What the window was filled with (`indexFormFor`), and whether from the settings themselves (`isRead`). What is still so goes by what they say now. */
  filled = null,
  waitForSeed = false
}) {
  let key = keyNow(keyThen)
  if (!key) return { ok: true, status: localIndexStatus.value } // removed while it waited
  const spec = getExtensionSetupSpec(extension)
  if (action !== 'skip' && LOCAL_INDEX.supported && spec?.localIndex && (localIndexStatus.value?.isUnread || filled?.isRead === false)) {
    const now = await LOCAL_INDEX.getStatus().catch(() => null)
    if (now && typeof now === 'object') localIndexStatus.set(now)
    if (!now || now.isUnread) return { ok: false, error: 'The settings of the search index could not be read. Restart Shiro and try again.', status: localIndexStatus.value }
  }
  const prevStatus = action === 'skip' ? localIndexStatus.value : await takeIndex(localIndexStatus.value)
  let currentEntry = settings.value.extensionsNew?.[key] || { enabled: true, settings: {} }

  if (action === 'skip') {
    settings.update((val) => ({
      ...val,
      extensionsNew: {
        ...val.extensionsNew,
        [key]: {
          ...currentEntry,
          setupDone: true
        }
      }
    }))
    return { ok: true, status: localIndexStatus.value }
  }

  if (filled && LOCAL_INDEX.supported && spec?.localIndex) {
    const { indexSetting } = spec.localIndex
    const form = indexFormFor(key, spec.localIndex, prevStatus?.config, { address: String(fieldValues?.[indexSetting] || '').trim(), exposeMode, port }, filled)
    fieldValues = { ...fieldValues, [indexSetting]: form.address }
    exposeMode = form.exposeMode
    port = form.port
  }
  const safePort = normalizeLocalIndexPort(port, spec?.localIndex?.defaultPort || 8787)
  const localUrl = `http://127.0.0.1:${safePort}`

  // First of all, so that a refused address changes nothing.
  const customUrl = spec?.localIndex?.indexSetting ? String(fieldValues?.[spec.localIndex.indexSetting] || '').trim() : ''
  if (customUrl && LOCAL_INDEX.supported && !usableIndexUrl(customUrl)) {
    return { ok: false, error: 'This server address cannot be used. It has to start with https://, or with http:// for a device in your own network, and have no name, password or "?" in it.', status: prevStatus }
  }

  if (typeof useRemoteIndex === 'boolean' && settings.value?.remoteServer) {
    settings.update((val) => ({
      ...val,
      remoteServer: {
        ...val.remoteServer,
        useRemoteIndex
      }
    }))
  }

  const effectiveUseRemoteIndex = typeof useRemoteIndex === 'boolean' ? useRemoteIndex : shouldUsePairedRemoteIndex()
  // Without a server of its own it takes nothing from another one that has.
  const isTaken = !customUrl && isTakenFor(key, prevStatus?.config)
  const effectiveEnableLocal = !isTaken && (enableLocalIndex || Boolean(customUrl && LOCAL_INDEX.supported)) && !(effectiveUseRemoteIndex && !customUrl)

  let nextStatus = prevStatus
  if (LOCAL_INDEX.supported && spec?.localIndex && !isTaken) {
    const sourcesKey = spec.localIndex.sourcesSetting
    const sourcesDefault = (extension.settings || []).find((s) => s?.key === sourcesKey)?.default || spec.localIndex.sourcesUrl || ''
    const sourcesUrl = String(fieldValues?.[sourcesKey] ?? currentEntry.settings?.[sourcesKey] ?? sourcesDefault ?? '').trim()

    if (effectiveEnableLocal) {
      await syncExtensionToLocalIndex(key, extension).catch(() => {})
    }

    let allowSeedDownload = !!effectiveEnableLocal
    if (allowSeedDownload && SUPPORTS.isAndroid && !waitForSeed) {
      try {
        const { isMeteredCellularAsync } = await import('@/modules/cellularGuard.js')
        if (await isMeteredCellularAsync()) allowSeedDownload = false
      } catch {}
    }

    if (!ownsPrivateServer(key, prevStatus?.config)) await givePrivateServerBack(prevStatus)
    nextStatus = await LOCAL_INDEX.configure({
      enabled: !!effectiveEnableLocal,
      purgeSeed: !effectiveEnableLocal,
      remoteIndexUrl: customUrl,
      extensionKey: key,
      indexSetting: spec.localIndex.indexSetting,
      sourcesUrl,
      port: safePort,
      exposeMode,
      downloadSeed: allowSeedDownload,
      waitForSeed
    })
    if (nextStatus && typeof nextStatus === 'object') {
      localIndexStatus.set(nextStatus)
    }
  }

  // An update may have given it another key by now, or the viewer removed it: then it does not come back.
  key = keyNow(key)
  if (!key) return { ok: true, status: nextStatus }
  currentEntry = settings.value.extensionsNew?.[key] || currentEntry
  const serverOk = !effectiveEnableLocal || (nextStatus?.running && !nextStatus?.error)
  const idxKey = spec?.localIndex?.indexSetting
  const rawSetupFields = (idxKey && customUrl && LOCAL_INDEX.supported && effectiveEnableLocal && serverOk)
    ? { ...fieldValues, [idxKey]: '' }
    : { ...fieldValues }
  // R11: Usenet is PC-only, off by default; never persist Usenet enabled or credentials on Android/webOS.
  const setupFieldValues = (SUPPORTS.isAndroid || SUPPORTS.isWebOS)
    ? Object.fromEntries(
        Object.entries(rawSetupFields)
          .filter(([k]) => !/usenet|nzb/i.test(k))
          .concat(Object.keys(rawSetupFields).some((k) => k === 'enableUsenet') ? [['enableUsenet', false]] : [])
      )
    : rawSetupFields
  const nextExtSettings = buildExtensionSetupSettings(currentEntry.settings, {
    action: 'save',
    fieldValues: setupFieldValues,
    localIndexSpec: spec?.localIndex || null,
    enableLocalIndex: !!effectiveEnableLocal && serverOk,
    localUrl: nextStatus?.localUrl || localUrl,
    previousLocalPort: prevStatus?.port || prevStatus?.config?.port
  })

  const customExplicit = Boolean(idxKey && customUrl)
  const managedUrl = effectiveUseRemoteIndex && !customExplicit ? String(remoteHostIndexUrl.value || '').trim() : ''
  if (idxKey && effectiveUseRemoteIndex && !customExplicit) {
    nextExtSettings[idxKey] = managedUrl
  }

  settings.update((val) => ({
    ...val,
    extensionsNew: {
      ...val.extensionsNew,
      [key]: {
        ...currentEntry,
        setupDone: true,
        autoIndexUrl: managedUrl,
        ...(effectiveEnableLocal && serverOk ? wiredBy() : {}),
        settings: nextExtSettings
      }
    }
  }))
  await extensionManager.updateExtensionSettings(key)

  await leaveIndexToOwner(nextStatus)
  return {
    ok: serverOk && !nextStatus?.error,
    error: nextStatus?.error || null,
    status: nextStatus
  }
}

/**
 * Stop the embedded local index. Its extension has the address of its private server again instead of that of this index, or none.
 */
export const stopLocalIndexAndUnwire = () => inTurn(stopIndex)

async function stopIndex () {
  if (!LOCAL_INDEX.supported) return null
  const { config } = localIndexStatus.value || {}
  await givePrivateServerBack(localIndexStatus.value)
  const isRemoved = !!config?.extensionKey && !isOfOther(config) && !ownerOf(config)
  const st = await LOCAL_INDEX.configure({ enabled: false, purgeSeed: true, remoteIndexUrl: '', ...(isRemoved ? { forgetKey: config.extensionKey } : {}), downloadSeed: false })
  if (st) localIndexStatus.set(st)
  return st
}
