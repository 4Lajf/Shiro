import { writable } from 'simple-store-svelte'
import { proxy } from 'comlink'
import { LOCAL_INDEX } from '@/modules/bridge.js'
import { settings } from '@/modules/settings.js'
import { cache, caches } from '@/modules/cache.js'
import { extensionManager } from '@/modules/extensions/manager.js'
import {
  getExtensionSetupSpec,
  shouldPromptExtensionSetup,
  buildExtensionSetupSettings,
  isOwnLocalIndexUrl,
  normalizeLocalIndexPort
} from '@/modules/extensions/extensionSetup.js'
import Debug from 'debug'

const debug = Debug('ui:local-index')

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

export function openExtensionSetup (key, extension, { manual = true } = {}) {
  if (!key || !extension || !getExtensionSetupSpec(extension)) return
  extensionSetupRequest.set({ key, extension, manual })
}

export function closeExtensionSetup () {
  extensionSetupRequest.set(null)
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
    const worker = (key && await extensionManager.whenExtensionReady(key)) || Object.values(extensionManager.activeWorkers.value || {})[0]
    if (!worker || !(await worker.hasList())) {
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
    const res = await worker.queryList(query, true, {
      enabled: true,
      fresh: req.fresh === true,
      bypassIndex: true
    }, onUpdate)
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
        const fresh = await LOCAL_INDEX.getStatus()
        if (fresh && typeof fresh === 'object') {
          localIndexStatus.set(fresh)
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
      const recheckLocalIndex = onEnable && !!spec?.localIndex && !!LOCAL_INDEX.supported
      if (!recheckLocalIndex && promptedThisSession.has(key)) continue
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
  settings.subscribe((val) => {
    const extMap = val?.extensionsNew || {}
    for (const key of [...lastEnabled]) {
      if (!extMap[key]?.enabled) lastEnabled.delete(key)
    }
    for (const [key, state] of Object.entries(extMap)) {
      if (state?.enabled && !lastEnabled.has(key)) {
        lastEnabled.add(key)
        checkPendingExtensionSetup(key, { onEnable: true })
      }
    }
  })

  if (LOCAL_INDEX.supported) {
    LOCAL_INDEX.onStatus((status) => {
      if (status && typeof status === 'object') {
        localIndexStatus.set(status)
        if (status.importProgress) localIndexProgress.set(status.importProgress)
      }
    })
    LOCAL_INDEX.onProgress((progress) => {
      localIndexProgress.set(progress)
    })
    LOCAL_INDEX.onBuildRequest((req) => {
      handleBuildRequest(req)
    })

    try {
      const st = await LOCAL_INDEX.getStatus()
      if (st && typeof st === 'object') {
        localIndexStatus.set(st)
        if (st.importProgress) localIndexProgress.set(st.importProgress)
      }
    } catch (err) {
      debug('failed to fetch initial local index status:', err)
    }

    // Sync any installed extension declaring localIndex metadata whenever active workers change.
    extensionManager.activeWorkers.subscribe((workers) => {
      const available = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
      for (const key of Object.keys(workers || {})) {
        const ext = available[key]
        if (ext && getExtensionSetupSpec(ext)?.localIndex) {
          syncExtensionToLocalIndex(key, ext).catch(() => {})
        }
        if (ext && getExtensionSetupSpec(ext)) {
          checkPendingExtensionSetup(key)
        }
      }
    })
  }

  // Also check shortly after startup in case an enabled extension hasn't run setup yet.
  setTimeout(() => checkPendingExtensionSetup(), 1500)
}

/**
 * Persist extension setup answers, configure/start/stop the embedded local index server,
 * and wire the extension's `indexUrl` setting automatically.
 */
export async function applyExtensionSetup ({
  key,
  extension,
  action = 'save',
  fieldValues = {},
  enableLocalIndex = false,
  exposeMode = 'local',
  port = 8787,
  waitForSeed = false
}) {
  const spec = getExtensionSetupSpec(extension)
  const safePort = normalizeLocalIndexPort(port, spec?.localIndex?.defaultPort || 8787)
  const localUrl = `http://127.0.0.1:${safePort}`
  const prevStatus = localIndexStatus.value
  const currentEntry = settings.value.extensionsNew?.[key] || { enabled: true, settings: {} }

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

  let nextStatus = prevStatus
  if (LOCAL_INDEX.supported && spec?.localIndex) {
    const sourcesKey = spec.localIndex.sourcesSetting
    const sourcesDefault = (extension.settings || []).find((s) => s?.key === sourcesKey)?.default || spec.localIndex.sourcesUrl || ''
    const sourcesUrl = String(fieldValues?.[sourcesKey] ?? currentEntry.settings?.[sourcesKey] ?? sourcesDefault ?? '').trim()

    await syncExtensionToLocalIndex(key, extension).catch(() => {})

    nextStatus = await LOCAL_INDEX.configure({
      enabled: !!enableLocalIndex,
      extensionKey: key,
      indexSetting: spec.localIndex.indexSetting,
      sourcesUrl,
      port: safePort,
      exposeMode,
      downloadSeed: !!enableLocalIndex,
      waitForSeed
    })
    if (nextStatus && typeof nextStatus === 'object') {
      localIndexStatus.set(nextStatus)
    }
  }

  const serverOk = !enableLocalIndex || (nextStatus?.running && !nextStatus?.error)
  const nextExtSettings = buildExtensionSetupSettings(currentEntry.settings, {
    action: 'save',
    fieldValues,
    localIndexSpec: spec?.localIndex || null,
    enableLocalIndex: !!enableLocalIndex && serverOk,
    localUrl: nextStatus?.localUrl || localUrl,
    previousLocalPort: prevStatus?.port || prevStatus?.config?.port
  })

  settings.update((val) => ({
    ...val,
    extensionsNew: {
      ...val.extensionsNew,
      [key]: {
        ...currentEntry,
        setupDone: true,
        settings: nextExtSettings
      }
    }
  }))
  await extensionManager.updateExtensionSettings(key)

  return {
    ok: serverOk && !nextStatus?.error,
    error: nextStatus?.error || null,
    status: nextStatus
  }
}

/**
 * Stop the embedded local index and cleanly clear auto-wired loopback `indexUrl` on its extension.
 */
export async function stopLocalIndexAndUnwire () {
  if (!LOCAL_INDEX.supported) return null
  const prev = localIndexStatus.value
  const key = prev?.config?.extensionKey || ''
  const indexSetting = prev?.config?.indexSetting || 'indexUrl'
  const prevPort = prev?.port || prev?.config?.port
  const st = await LOCAL_INDEX.stop()
  if (st) localIndexStatus.set(st)
  if (key && settings.value.extensionsNew?.[key]) {
    const entry = settings.value.extensionsNew[key]
    if (isOwnLocalIndexUrl(entry.settings?.[indexSetting], prevPort)) {
      settings.update((val) => ({
        ...val,
        extensionsNew: {
          ...val.extensionsNew,
          [key]: {
            ...entry,
            settings: { ...entry.settings, [indexSetting]: '' }
          }
        }
      }))
      await extensionManager.updateExtensionSettings(key)
    }
  }
  return st
}
