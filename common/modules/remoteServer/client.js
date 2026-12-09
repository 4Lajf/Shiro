/**
 * Client-side Remote Companion store & HTTP actions for Shiru (TV, Mobile, or Desktop).
 *
 * Connects to EITHER:
 * - Shiru running on your PC (`serverKind: 'shiru-pc'`, paired by 6-digit code or Bearer token)
 * - A custom server built from the `anime-release-index` repo (`serverKind: 'anime-release-index'`, Bearer token)
 *
 * Lets a TV (which keeps nothing locally per R528) send downloads to your PC or custom server
 * and stream saved episodes back over LAN/Tailscale into Shiru's built-in or external player.
 */
import { writable, derived } from 'simple-store-svelte'
import { toast } from 'svelte-sonner'
import { settings } from '@/modules/settings.js'
import { page } from '@/modules/navigation.js'
import { SUPPORTS } from '@/modules/support.js'
import { ANDROID, REMOTE_HOST } from '@/modules/bridge.js'
import { mergeRemoteAnimeProgress, mergeRemoteAnimeProgressResets, getAnimeProgressResets, onAnimeProgressSaved, onAnimeProgressReset } from '@/modules/anime/animeprogress.js'
import { cache, caches } from '@/modules/cache.js'
import { localList } from '@/modules/localList/index.js'
import { getOfflineEpisodeById, getOfflineEpisode, initOfflineCache, isMeteredCellularConnection, isValidOfflineEpisodeId } from './offlineCache.js'
import { askConfirm } from '@/modules/confirmDialog.js'
import { confirmCellularStream } from '@/modules/cellularGuard.js'
import {
  normalizeServerUrl,
  normalizeMacAddress,
  normalizeWakeUrl,
  normalizeRemoteServerConfig,
  remoteServerConfigured,
  remoteServerDisplayLabel,
  buildRemoteStreamUrl,
  buildRemoteSubtitleUrl,
  indexRemoteEpisodesByMedia,
  findRemoteEpisode,
  parsePairingUri,
  sanitizeProgressEntry
} from './protocol.js'
import Debug from 'debug'

const debug = Debug('ui:remote-client')

export const remoteServerConfig = derived(settings, ($s) => normalizeRemoteServerConfig($s?.remoteServer))
export const remoteServerEnabled = derived(remoteServerConfig, ($cfg) => remoteServerConfigured($cfg))

export const remoteServerState = writable({
  status: /** @type {'idle' | 'checking' | 'connected' | 'error'} */ ('idle'),
  error: '',
  serverName: '',
  serverKind: '',
  capabilities: { download: false, stream: false, pairing: false, delete: false },
  counts: { episodes: 0, activeDownloads: 0 },
  lastSyncedAt: 0
})

export const remoteServerLabel = derived(
  [remoteServerConfig, remoteServerState],
  ([$cfg, $st]) => remoteServerDisplayLabel($cfg, $st)
)

/** Saved episodes available to stream from the connected remote server. */
export const remoteLibraryEpisodes = writable([])
/** Active downloads currently queued/running on the connected remote server. */
export const remoteActiveDownloads = writable([])
/** Map<anilistId, RemoteEpisode[]> for fast lookup in Library and Details. */
export const remoteEpisodesByMedia = derived(remoteLibraryEpisodes, ($eps) => indexRemoteEpisodesByMedia($eps))
/** Devices currently connected via `/remote/v1/events` SSE (used for Cast / Phone-as-Remote). */
export const remoteConnectedDevices = writable([])
/** Whether the live SSE push channel is connected. */
export const remoteEventsConnected = writable(false)
/** Active reachable base URL (automatically fails over between Primary LAN URL and Backup/Tailscale URL). */
export const remoteServerActiveUrl = writable({ url: '', usingFallback: false })
/** Latest active playback reported by another paired device for 1-tap Live Handoff ("Continue here"). */
export const remoteHandoffState = writable(null)

let stickyBaseUrl = ''

export function getCandidateUrls (cfg) {
  const list = []
  if (stickyBaseUrl && (stickyBaseUrl === cfg.url || (cfg.fallbackUrl && stickyBaseUrl === cfg.fallbackUrl))) {
    list.push(stickyBaseUrl)
  }
  if (cfg.url && !list.includes(cfg.url)) list.push(cfg.url)
  if (cfg.fallbackUrl && !list.includes(cfg.fallbackUrl)) list.push(cfg.fallbackUrl)
  return list
}

export function getActiveBaseUrl (cfg) {
  return getCandidateUrls(cfg)[0] || cfg.url || ''
}

function markActiveBaseUrl (cfg, usedUrl) {
  if (!usedUrl) return
  stickyBaseUrl = usedUrl
  remoteServerActiveUrl.set({
    url: usedUrl,
    usingFallback: Boolean(cfg.fallbackUrl && usedUrl === cfg.fallbackUrl && cfg.url && usedUrl !== cfg.url)
  })
}

async function fetchRemoteJson (cfg, apiPath, opts = {}) {
  const candidates = getCandidateUrls(cfg)
  if (!candidates.length) throw new Error('No remote server URL configured')
  let lastErr = null
  for (let i = 0; i < candidates.length; i++) {
    const base = candidates[i]
    // Use a shorter timeout on the first candidate when a backup URL exists so failover feels instant.
    const timeoutMs = (i === 0 && candidates.length > 1)
      ? Math.min(Number(opts.timeoutMs) || 7_000, 3_500)
      : (opts.timeoutMs || 10_000)
    try {
      const data = await fetchJson(`${base}${apiPath}`, { ...opts, timeoutMs })
      markActiveBaseUrl(cfg, base)
      return { data, base }
    } catch (err) {
      lastErr = err
      // HTTP auth/application errors mean the host answered; do not hide them by retrying another URL.
      if (err?.status && err.status >= 400 && err.status < 500) throw err
    }
  }
  throw lastErr || new Error('Could not reach remote server')
}

let pollTimer = null
let initialized = false
let inFlightLibrary = null
let progressPushTimer = null
let pendingProgress = new Map()
let lastProgressSyncAt = 0
let sseAbort = null
let sseReconnectTimer = null
let sseActiveKey = ''
let sseBackoffMs = 1500
const castListeners = new Set()

// Safe allow-list of cross-device preferences synced ONLY when the user opts in to
// `settings.remoteServer.syncSettings === true`. Device-specific settings (shaders, UI scale,
// subtitle scale, folders, secrets/tokens) never sync.
export const SYNCED_SETTING_KEYS = [
  'rssQuality', 'audioLanguage', 'subtitleLanguage', 'preferDubs',
  'playerSeek', 'playerSkip', 'playerAutoplay', 'playerAutocomplete',
  'playerAutocompleteThreshold', 'playerDeband', 'subtitlePos',
  'playerChapterSkip', 'showTrackPrefs',
  'titleLang', 'presetTheme'
]
const VALID_SYNCED_THEMES = new Set(['default-dark', 'default-amoled', 'default-light'])
const UNSAFE_SETTING_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

let applyingRemoteProfile = false

export function isApplyingRemoteProfile () {
  return applyingRemoteProfile
}

function mergeShowTrackPrefs (localPrefs, remotePrefs) {
  const out = { ...(localPrefs && typeof localPrefs === 'object' ? localPrefs : {}) }
  if (!remotePrefs || typeof remotePrefs !== 'object') return out
  for (const [id, rv] of Object.entries(remotePrefs)) {
    if (UNSAFE_SETTING_KEYS.has(id) || !rv || typeof rv !== 'object') continue
    const lv = out[id]
    if (!lv || (Number(rv.updatedAt) || 0) >= (Number(lv.updatedAt) || 0)) {
      out[id] = rv
    }
  }
  const entries = Object.entries(out).sort((a, b) => (Number(b[1]?.updatedAt) || 0) - (Number(a[1]?.updatedAt) || 0))
  return Object.fromEntries(entries.slice(0, 500))
}

function pickSyncedSettings (src) {
  if (!src || typeof src !== 'object') return {}
  const picked = {}
  for (const key of SYNCED_SETTING_KEYS) {
    if (src[key] === undefined) continue
    if (key === 'presetTheme' && !VALID_SYNCED_THEMES.has(src[key])) continue
    picked[key] = src[key]
  }
  return picked
}

export function syncedSettingsFingerprint (src = settings.value) {
  if (src?.remoteServer?.syncSettings !== true) return ''
  try {
    return JSON.stringify(pickSyncedSettings(src))
  } catch {
    return ''
  }
}

function getClientDeviceIdentity () {
  let id = ''
  try {
    id = localStorage.getItem('shiru-remote-device-id') || ''
    if (!id) {
      id = `dev-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`
      localStorage.setItem('shiru-remote-device-id', id)
    }
  } catch {
    id = 'dev-shiru'
  }
  const kind = SUPPORTS.isTV ? 'tv' : (SUPPORTS.isAndroid ? 'mobile' : 'desktop')
  const defaultName = kind === 'tv' ? 'Shiru TV' : (kind === 'mobile' ? 'Shiru Phone' : 'Shiru PC')
  const name = String(settings.value?.remoteServer?.deviceName || defaultName).trim().slice(0, 80)
  return { deviceId: id, deviceName: name, deviceKind: kind }
}

export function onRemoteCastCommand (fn) {
  if (typeof fn !== 'function') return () => {}
  castListeners.add(fn)
  return () => castListeners.delete(fn)
}

export function buildLocalSyncedProfile () {
  let localListSnap = null
  try {
    const snap = localList.snapshot()
    const hasEntries = snap?.entries && Object.keys(snap.entries).length > 0
    const hasDeletes = snap?.deleted && Object.keys(snap.deleted).length > 0
    const hasCleared = Number(snap?.clearedAt) > 0
    if (hasEntries || hasDeletes || hasCleared) {
      localListSnap = snap
    }
  } catch {}
  let progressResets = null
  try {
    const resets = getAnimeProgressResets()
    if (resets && Object.keys(resets).length > 0) progressResets = resets
  } catch {}
  const syncSettingsEnabled = settings.value?.remoteServer?.syncSettings === true
  const syncedSettings = syncSettingsEnabled ? pickSyncedSettings(settings.value) : {}
  return {
    updatedAt: Date.now(),
    settings: syncedSettings,
    localList: localListSnap,
    ...(progressResets ? { progressResets } : {})
  }
}

function acceptServerUrlForBase (candidate, baseUrl) {
  const norm = normalizeServerUrl(candidate)
  if (!norm) return ''
  try {
    if (baseUrl && new URL(norm).origin === new URL(baseUrl).origin) return norm
  } catch {}
  return isPrivateOrTailscaleUrl(norm) ? norm : ''
}

export function applyRemoteSyncedProfile (profile) {
  if (!profile || typeof profile !== 'object') return false
  if (settings.value?.remoteServer?.syncProfile === false) return false
  const remoteUpdatedAt = Number(profile.updatedAt) || 0
  const lastApplied = Number(cache.getEntry(caches.GENERAL, 'remoteProfileSyncedAt')) || 0
  if (remoteUpdatedAt <= 0 || remoteUpdatedAt <= lastApplied) return false
  let changed = false
  let themeChanged = false
  applyingRemoteProfile = true
  try {
    if (settings.value?.remoteServer?.syncSettings === true && profile.settings && typeof profile.settings === 'object') {
      const incoming = pickSyncedSettings(profile.settings)
      const incomingKeys = Object.keys(incoming)
      if (incomingKeys.length) {
        const cur = settings.value || {}
        const patch = {}
        for (const key of incomingKeys) {
          if (key === 'showTrackPrefs') {
            const merged = mergeShowTrackPrefs(cur.showTrackPrefs, incoming.showTrackPrefs)
            if (JSON.stringify(merged) !== JSON.stringify(cur.showTrackPrefs || {})) {
              patch.showTrackPrefs = merged
            }
          } else if (cur[key] !== incoming[key]) {
            patch[key] = incoming[key]
            if (key === 'presetTheme') themeChanged = true
          }
        }
        if (Object.keys(patch).length) {
          settings.update((s) => ({ ...s, ...patch }))
          changed = true
        }
      }
    }
    if (profile.localList && typeof profile.localList === 'object') {
      try {
        if (localList.merge(profile.localList)) changed = true
      } catch {}
    }
    if (profile.progressResets && typeof profile.progressResets === 'object') {
      try {
        if (mergeRemoteAnimeProgressResets(profile.progressResets) > 0) changed = true
      } catch {}
    }
  } finally {
    applyingRemoteProfile = false
  }
  if (themeChanged && typeof document !== 'undefined') {
    import('@/modules/themes.js').then(({ setStyle }) => setStyle()).catch(() => {})
  }
  try { cache.setEntry(caches.GENERAL, 'remoteProfileSyncedAt', remoteUpdatedAt) } catch {}
  return changed
}

/**
 * Sync library state (offline watchlist, notes, deletions, progress resets) with `/remote/v1/profile`.
 * App settings are never pushed or overwritten across devices.
 * @param {{ push?: boolean }} [opts]
 */
export async function syncRemoteProfile ({ push = false } = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg)) return { ok: false }
  try {
    if (push) {
      // Pull and merge server library state first so a fresh or stale device never overwrites newer entries/deletes.
      try {
        const current = await fetchRemoteJson(cfg, '/remote/v1/profile', { token: cfg.token, timeoutMs: 7_000 })
        if (current?.data?.profile?.updatedAt) {
          applyRemoteSyncedProfile(current.data.profile)
        }
      } catch {}
      const profile = buildLocalSyncedProfile()
      const { data } = await fetchRemoteJson(cfg, '/remote/v1/profile', {
        method: 'POST',
        token: cfg.token,
        body: { profile },
        timeoutMs: 7_000
      })
      if (data?.applied === false) {
        if (data?.profile?.updatedAt) applyRemoteSyncedProfile(data.profile)
        return { ok: false, applied: false, error: 'Server has a newer library snapshot', profile: data?.profile }
      }
      const ackUpdatedAt = Number(data?.profile?.updatedAt) || profile.updatedAt
      try { cache.setEntry(caches.GENERAL, 'remoteProfileSyncedAt', ackUpdatedAt) } catch {}
      return { ok: true, applied: true, profile: data?.profile }
    }
    const { data } = await fetchRemoteJson(cfg, '/remote/v1/profile', { token: cfg.token, timeoutMs: 7_000 })
    if (data?.profile?.updatedAt) {
      applyRemoteSyncedProfile(data.profile)
    }
    return { ok: true, profile: data?.profile }
  } catch (err) {
    debug('syncRemoteProfile failed:', err?.message || err)
    return { ok: false, error: String(err?.message || err) }
  }
}

/**
 * Pull AniList / MyAnimeList OAuth accounts from a paired Shiru PC (`GET /remote/v1/accounts`).
 * Used on Android TV so OAuth sign-in happens strictly via PC pairing without opening a browser on the TV.
 * @param {{ autoReload?: boolean }} [opts]
 */
export async function syncRemoteAccounts ({ autoReload = false } = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg)) {
    return { ok: false, error: 'Pair this TV with Shiru PC first.' }
  }
  try {
    const { data } = await fetchRemoteJson(cfg, '/remote/v1/accounts', { token: cfg.token, timeoutMs: 7_000 })
    if (!data?.ok) {
      return { ok: false, error: data?.error || 'Could not sync accounts from Shiru PC.' }
    }
    const { applyRemoteAccountsSnapshot } = await import('@/modules/settings.js')
    if (typeof applyRemoteAccountsSnapshot !== 'function') {
      return { ok: false, error: 'Account sync is unavailable in this environment.' }
    }
    const applied = await applyRemoteAccountsSnapshot(data.accounts)
    if (!applied.ok) return applied
    if (applied.changed && autoReload && typeof location !== 'undefined') {
      setTimeout(() => { try { location.reload() } catch {} }, 400)
    }
    return applied
  } catch (err) {
    debug('syncRemoteAccounts failed:', err?.message || err)
    return { ok: false, error: String(err?.message || err) }
  }
}

/**
 * Delete a saved episode from the connected remote server (`DELETE /remote/v1/library/:id`).
 * Requires `allowRemoteDelete` enabled on the host.
 */
export async function deleteRemoteEpisode (episodeId) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !episodeId) return { ok: false, error: 'Not connected' }
  try {
    await fetchRemoteJson(cfg, `/remote/v1/library/${encodeURIComponent(episodeId)}`, {
      method: 'DELETE',
      token: cfg.token,
      timeoutMs: 10_000
    })
    remoteLibraryEpisodes.update((list) => (list || []).filter((e) => e.id !== episodeId))
    toast.success('Deleted from remote server')
    return { ok: true }
  } catch (err) {
    const msg = String(err?.message || err)
    toast.error('Could not delete remote episode', { description: msg })
    return { ok: false, error: msg }
  }
}

export async function controlRemoteDownload (hash, action) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !hash || !['pause', 'resume', 'cancel'].includes(action)) {
    return { ok: false, error: 'Not connected' }
  }
  try {
    const { data } = await fetchRemoteJson(cfg, `/remote/v1/downloads/${encodeURIComponent(hash)}/action`, {
      method: 'POST',
      token: cfg.token,
      body: { action },
      timeoutMs: 12_000
    })
    if (data?.ok) {
      if (action === 'cancel') {
        remoteActiveDownloads.update((list) => (list || []).filter((d) => d.hash !== hash))
      } else {
        remoteActiveDownloads.update((list) => (list || []).map((d) => d.hash === hash ? { ...d, status: action === 'pause' ? 'paused' : 'downloading' } : d))
      }
      setTimeout(() => refreshRemoteLibrary({ quiet: true }), 450)
    }
    return data || { ok: false }
  } catch (err) {
    return { ok: false, error: String(err?.message || err) }
  }
}

function bytesToBase64 (bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let out = ''
  const chunk = 0x8000
  for (let i = 0; i < arr.length; i += chunk) {
    out += String.fromCharCode(...arr.subarray(i, i + chunk))
  }
  return btoa(out)
}

export async function uploadScreenshotToRemote ({ bytes, filename = '' } = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg)) return { ok: false, error: 'Not connected to a Shiru PC' }
  if (!bytes?.byteLength) return { ok: false, error: 'Empty screenshot image' }
  try {
    const base64 = bytesToBase64(bytes)
    const { data } = await fetchRemoteJson(cfg, '/remote/v1/screenshots', {
      method: 'POST',
      token: cfg.token,
      body: { base64, filename },
      timeoutMs: 25_000
    })
    return data || { ok: false, error: 'Upload failed' }
  } catch (err) {
    return { ok: false, error: String(err?.message || err) }
  }
}

export async function refreshRemoteDevices () {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (remoteServerConfigured(cfg)) {
    try {
      const { data } = await fetchRemoteJson(cfg, '/remote/v1/devices', { token: cfg.token, timeoutMs: 6_000 })
      const list = Array.isArray(data?.devices) ? data.devices : []
      remoteConnectedDevices.set(list)
      const ident = getClientDeviceIdentity()
      if (data?.handoff && data.handoff.deviceId !== ident.deviceId) {
        remoteHandoffState.set(data.handoff)
      }
      return list
    } catch {}
  }
  return remoteConnectedDevices.value || []
}

/**
 * Publish this device's current playback state so another paired device (TV / phone / PC)
 * can offer a 1-tap "Continue here" Live Handoff banner.
 */
export async function publishPlaybackHandoff ({ mediaId, episode, title = '', currentTime = 0, duration = 0, paused = false } = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg)) return { ok: false }
  const ident = getClientDeviceIdentity()
  try {
    const { data } = await fetchRemoteJson(cfg, '/remote/v1/handoff', {
      method: 'POST',
      token: cfg.token,
      body: {
        mediaId,
        episode,
        title,
        currentTime: Math.max(0, Number(currentTime) || 0),
        duration: Math.max(0, Number(duration) || 0),
        paused: Boolean(paused),
        deviceId: ident.deviceId,
        deviceName: ident.deviceName,
        deviceKind: ident.deviceKind
      },
      timeoutMs: 4_000
    })
    return data || { ok: true }
  } catch {
    return { ok: false }
  }
}

/**
 * Send a Cast / Remote Control command to a connected device (via paired server or local PC host).
 */
export async function sendCastCommand ({ command, payload = {}, targetDeviceId = '', targetKind = 'tv', fromDeviceName = '' } = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  const ident = getClientDeviceIdentity()
  const body = {
    command,
    payload,
    fromDeviceName: fromDeviceName || ident.deviceName,
    ...(targetDeviceId ? { targetDeviceId } : { targetKind })
  }
  if (remoteServerConfigured(cfg)) {
    try {
      const { data } = await fetchRemoteJson(cfg, '/remote/v1/cast', {
        method: 'POST',
        token: cfg.token,
        body,
        timeoutMs: 6_000
      })
      return data
    } catch (err) {
      return { ok: false, error: String(err?.message || err) }
    }
  }
  if (REMOTE_HOST.supported && typeof REMOTE_HOST.sendCast === 'function') {
    return REMOTE_HOST.sendCast(body)
  }
  return { ok: false, error: 'No remote server or TV host active' }
}

function handleSseEvent (eventName, rawData) {
  let data = null
  try { data = rawData ? JSON.parse(rawData) : null } catch { return }
  if (eventName === 'connected' || eventName === 'devices') {
    if (Array.isArray(data?.devices)) remoteConnectedDevices.set(data.devices)
    return
  }
  if (eventName === 'library') {
    if (Array.isArray(data?.activeDownloads)) remoteActiveDownloads.set(data.activeDownloads)
    if (data?.deletedId) {
      remoteLibraryEpisodes.update((list) => (list || []).filter((e) => e.id !== data.deletedId))
    }
    refreshRemoteLibrary({ quiet: true }).catch(() => {})
    return
  }
  if (eventName === 'progress') {
    if (Array.isArray(data?.entries) && data.entries.length) {
      mergeRemoteAnimeProgress(data.entries)
    }
    return
  }
  if (eventName === 'profile') {
    if (data?.profile) applyRemoteSyncedProfile(data.profile)
    return
  }
  if (eventName === 'handoff') {
    const ident = getClientDeviceIdentity()
    const h = data?.handoff || null
    if (!h || h.deviceId !== ident.deviceId) remoteHandoffState.set(h)
    return
  }
  if (eventName === 'cast' && data?.command) {
    for (const fn of castListeners) {
      try { fn(data) } catch {}
    }
  }
}

function disconnectRemoteEvents () {
  sseActiveKey = ''
  if (sseReconnectTimer) { clearTimeout(sseReconnectTimer); sseReconnectTimer = null }
  if (sseAbort) { try { sseAbort.abort() } catch {}; sseAbort = null }
  remoteEventsConnected.set(false)
  remoteConnectedDevices.set([])
}

function connectRemoteEvents (cfg) {
  const key = `${cfg.url}|${cfg.fallbackUrl || ''}|${cfg.token}`
  if (sseActiveKey === key && sseAbort) return
  disconnectRemoteEvents()
  sseActiveKey = key
  sseBackoffMs = 1500
  let attemptIdx = 0

  const startLoop = async () => {
    if (sseActiveKey !== key) return
    const candidates = [cfg.url, cfg.fallbackUrl].filter((u, idx, arr) => u && arr.indexOf(u) === idx)
    const preferred = getActiveBaseUrl(cfg)
    const ordered = preferred && candidates.includes(preferred)
      ? [preferred, ...candidates.filter((u) => u !== preferred)]
      : candidates
    const targetBase = ordered[attemptIdx % Math.max(1, ordered.length)] || cfg.url
    attemptIdx++
    const controller = new AbortController()
    sseAbort = controller
    const ident = getClientDeviceIdentity()
    const qs = new URLSearchParams({
      deviceId: ident.deviceId,
      deviceName: ident.deviceName,
      deviceKind: ident.deviceKind
    })
    let connectTimer = null
    let authRejected = false
    try {
      connectTimer = setTimeout(() => {
        try { controller.abort() } catch {}
      }, 8_000)
      connectTimer.unref?.()
      const res = await fetch(`${targetBase}/remote/v1/events?${qs.toString()}`, {
        headers: {
          authorization: `Bearer ${cfg.token}`,
          accept: 'text/event-stream'
        },
        signal: controller.signal
      })
      clearTimeout(connectTimer)
      connectTimer = null
      if (res.status === 401 || res.status === 403) {
        authRejected = true
        remoteServerState.update((s) => ({ ...s, status: 'error', error: 'Access token was refused by the server.' }))
        throw new Error(`SSE HTTP ${res.status}`)
      }
      if (!res.ok || !res.body) throw new Error(`SSE HTTP ${res.status}`)
      markActiveBaseUrl(cfg, targetBase)
      const isReconnect = attemptIdx > 1
      remoteEventsConnected.set(true)
      sseBackoffMs = 1500
      // Replay any offline watch progress accumulated while disconnected (e.g. phone in airplane mode).
      replayOfflineProgressQueue().catch(() => {})
      if (isReconnect) {
        refreshRemoteLibrary({ quiet: true }).catch(() => {})
        syncRemoteProgress().catch(() => {})
        if (settings.value?.remoteServer?.syncProfile !== false) {
          syncRemoteProfile({ push: false }).catch(() => {})
        }
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      const MAX_SSE_BUFFER = 2 * 1024 * 1024
      let buf = ''
      while (sseActiveKey === key) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        if (buf.length > MAX_SSE_BUFFER) {
          try { await reader.cancel() } catch {}
          throw new Error('SSE frame buffer exceeded limit')
        }
        let match
        while ((match = /\r?\n\r?\n/.exec(buf)) !== null) {
          const frame = buf.slice(0, match.index)
          buf = buf.slice(match.index + match[0].length)
          let eventName = 'message'
          const dataLines = []
          for (const line of frame.split(/\r?\n/)) {
            if (!line || line.startsWith(':')) continue
            if (line.startsWith('event:')) eventName = line.slice(6).trim()
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
          }
          if (dataLines.length) handleSseEvent(eventName, dataLines.join('\n'))
        }
      }
    } catch (err) {
      if (err?.name !== 'AbortError') debug('SSE stream disconnected:', err?.message || err)
    } finally {
      if (connectTimer) { clearTimeout(connectTimer); connectTimer = null }
      if (sseAbort === controller) sseAbort = null
      remoteEventsConnected.set(false)
      if (sseActiveKey === key && !authRejected) {
        const wait = sseBackoffMs
        sseBackoffMs = Math.min(30_000, Math.round(sseBackoffMs * 1.8))
        sseReconnectTimer = setTimeout(() => {
          sseReconnectTimer = null
          startLoop()
        }, wait)
        sseReconnectTimer.unref?.()
      }
    }
  }
  startLoop()
}

/**
 * Pull newer episode resume timestamps from the connected remote server (`GET /remote/v1/progress`)
 * and merge them into local `animeEpisodeProgress` using last-write-wins.
 * @param {{ mediaId?: number, episode?: number }} [filter]
 */
export async function syncRemoteProgress (filter = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg)) return { ok: false, merged: 0 }
  const params = new URLSearchParams()
  if (filter.mediaId) params.set('mediaId', String(filter.mediaId))
  if (filter.episode != null) params.set('episode', String(filter.episode))
  if (!filter.mediaId && lastProgressSyncAt > 0) params.set('since', String(lastProgressSyncAt))
  const qs = params.toString()
  try {
    const { data } = await fetchRemoteJson(cfg, `/remote/v1/progress${qs ? `?${qs}` : ''}`, {
      token: cfg.token,
      timeoutMs: 6_000
    })
    const entries = Array.isArray(data?.entries) ? data.entries : []
    const merged = mergeRemoteAnimeProgress(entries)
    if (!filter.mediaId) {
      const serverCursor = Number(data?.serverTime) || 0
      if (serverCursor > lastProgressSyncAt) lastProgressSyncAt = serverCursor
      else if (entries.length) {
        const maxSeen = entries.reduce((m, e) => Math.max(m, Number(e?.receivedAt || e?.updatedAt) || 0), lastProgressSyncAt)
        lastProgressSyncAt = maxSeen
      }
    }
    return { ok: true, merged }
  } catch (err) {
    debug('syncRemoteProgress failed:', err?.message || err)
    return { ok: false, merged: 0 }
  }
}

/**
 * Queue a local playback timestamp update to be pushed to `POST /remote/v1/progress` (debounced).
 * @param {any} rawEntry
 */
export function queueRemoteProgressPush (rawEntry) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg)) return
  const entry = sanitizeProgressEntry(rawEntry)
  if (!entry) return
  const key = entry.mediaId != null && entry.episode != null ? `id:${entry.mediaId}:${entry.episode}` : `name:${entry.name}`
  pendingProgress.set(key, entry)
  if (progressPushTimer) clearTimeout(progressPushTimer)
  progressPushTimer = setTimeout(() => {
    progressPushTimer = null
    flushRemoteProgressPush().catch(() => {})
  }, 3000)
  progressPushTimer.unref?.()
}

const OFFLINE_PROGRESS_QUEUE_KEY = 'offlineRemoteProgressQueue'

function persistOfflineProgressQueue (entries = []) {
  try {
    const existing = cache.getEntry(caches.GENERAL, OFFLINE_PROGRESS_QUEUE_KEY)
    const map = new Map()
    for (const e of Array.isArray(existing) ? existing : []) {
      const clean = sanitizeProgressEntry(e)
      if (!clean) continue
      const key = clean.mediaId != null && clean.episode != null ? `id:${clean.mediaId}:${clean.episode}` : `name:${clean.name}`
      map.set(key, clean)
    }
    for (const e of entries) {
      const clean = sanitizeProgressEntry(e)
      if (!clean) continue
      const key = clean.mediaId != null && clean.episode != null ? `id:${clean.mediaId}:${clean.episode}` : `name:${clean.name}`
      const prev = map.get(key)
      if (!prev || clean.updatedAt >= prev.updatedAt) map.set(key, clean)
    }
    const list = [...map.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 200)
    cache.setEntry(caches.GENERAL, OFFLINE_PROGRESS_QUEUE_KEY, list)
  } catch {}
}

let replayingOfflineQueue = false

export async function replayOfflineProgressQueue () {
  if (replayingOfflineQueue) return { ok: true, replayed: 0 }
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg)) return { ok: false, replayed: 0 }
  let stored = []
  try {
    const raw = cache.getEntry(caches.GENERAL, OFFLINE_PROGRESS_QUEUE_KEY)
    if (Array.isArray(raw)) stored = raw.map(sanitizeProgressEntry).filter(Boolean)
  } catch {}
  if (!stored.length) return { ok: true, replayed: 0 }
  replayingOfflineQueue = true
  try {
    await fetchRemoteJson(cfg, '/remote/v1/progress', {
      method: 'POST',
      token: cfg.token,
      body: { entries: stored },
      timeoutMs: 8_000
    })
    // Only remove entries whose key & timestamp were already delivered, preserving anything queued mid-flight.
    const sentAtByKey = new Map()
    for (const e of stored) {
      const k = e.mediaId != null && e.episode != null ? `id:${e.mediaId}:${e.episode}` : `name:${e.name}`
      sentAtByKey.set(k, Math.max(sentAtByKey.get(k) || 0, e.updatedAt || 0))
    }
    try {
      const currentRaw = cache.getEntry(caches.GENERAL, OFFLINE_PROGRESS_QUEUE_KEY)
      const current = Array.isArray(currentRaw) ? currentRaw.map(sanitizeProgressEntry).filter(Boolean) : []
      const remaining = current.filter((e) => {
        const k = e.mediaId != null && e.episode != null ? `id:${e.mediaId}:${e.episode}` : `name:${e.name}`
        const sentAt = sentAtByKey.get(k)
        return sentAt == null || (e.updatedAt || 0) > sentAt
      })
      cache.setEntry(caches.GENERAL, OFFLINE_PROGRESS_QUEUE_KEY, remaining)
    } catch {}
    return { ok: true, replayed: stored.length }
  } catch (err) {
    debug('replayOfflineProgressQueue deferred:', err?.message || err)
    return { ok: false, replayed: 0 }
  } finally {
    replayingOfflineQueue = false
  }
}

export async function flushRemoteProgressPush () {
  if (!pendingProgress.size) return replayOfflineProgressQueue()
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg)) {
    persistOfflineProgressQueue([...pendingProgress.values()])
    pendingProgress.clear()
    return { ok: false, pushed: 0 }
  }
  const entries = [...pendingProgress.values()]
  pendingProgress.clear()
  try {
    await fetchRemoteJson(cfg, '/remote/v1/progress', {
      method: 'POST',
      token: cfg.token,
      body: { entries },
      timeoutMs: 6_000
    })
    replayOfflineProgressQueue().catch(() => {})
    return { ok: true, pushed: entries.length }
  } catch (err) {
    // Persist unsent watch progress so offline mobile playback syncs automatically once back online.
    persistOfflineProgressQueue(entries)
    debug('flushRemoteProgressPush failed (queued offline):', err?.message || err)
    return { ok: false, pushed: 0, queuedOffline: entries.length }
  }
}

/**
 * Discover Shiru PC Remote Hosts on the local Wi-Fi/LAN via native UDP broadcast (Android/Desktop)
 * plus a quick localhost probe when testing on the same machine.
 * @returns {Promise<Array<{ serverName: string, serverKind: string, port: number, url: string, tailscaleUrl?: string }>>}
 */
export async function discoverRemoteServers () {
  const found = new Map()
  const addHost = (item) => {
    const url = normalizeServerUrl(item?.url)
    if (!url) return
    found.set(url, {
      serverName: String(item.serverName || 'Shiru PC'),
      serverKind: String(item.serverKind || 'shiru-pc'),
      port: Number(item.port) || 8789,
      url,
      ...(item.tailscaleUrl ? { tailscaleUrl: normalizeServerUrl(item.tailscaleUrl) } : {}),
      ...(item.mac ? { mac: normalizeMacAddress(item.mac) } : {})
    })
  }
  try {
    if (SUPPORTS.isAndroid && typeof ANDROID.discoverRemoteServers === 'function') {
      const list = await ANDROID.discoverRemoteServers()
      for (const item of Array.isArray(list) ? list : []) addHost(item)
    } else if (REMOTE_HOST.supported && typeof REMOTE_HOST.discoverLan === 'function') {
      const list = await REMOTE_HOST.discoverLan()
      for (const item of Array.isArray(list) ? list : []) addHost(item)
    }
  } catch (err) {
    debug('UDP discovery failed:', err?.message || err)
  }
  // Quick fallback probe on loopback for local dev/testing (times out fast if nothing is listening).
  if (!found.size) {
    const localProbe = await probeRemoteServer('http://127.0.0.1:8789').catch(() => null)
    if (localProbe?.ok) {
      addHost({
        serverName: localProbe.serverName || 'This PC',
        serverKind: localProbe.serverKind || 'shiru-pc',
        port: 8789,
        url: 'http://127.0.0.1:8789'
      })
    }
  }
  return [...found.values()]
}

/**
 * Wake the configured Shiru PC:
 * 1) Sends a local LAN Wake-on-LAN UDP magic packet (works immediately on home Wi-Fi).
 * 2) If a Remote Wake URL / Webhook is configured (e.g. Shiru TV Tailscale relay, UpSnap,
 *    Home Assistant, or Shelly smart plug), triggers that URL too so waking works away from home.
 * @param {string} [macOverride]
 * @param {string} [wakeUrlOverride]
 */
function isPrivateOrTailscaleUrl (rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''))
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    if (host === 'localhost' || host === '::1' || host.endsWith('.local') || host.endsWith('.ts.net')) return true
    const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
    if (!m) return false
    const [a, b] = [Number(m[1]), Number(m[2])]
    if (a === 10 || a === 127) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true // Tailscale CGNAT
    return false
  } catch {
    return false
  }
}

/**
 * Derive a domain-separated Wake-on-LAN relay token from the paired server token so
 * the WoL relay never shares or exposes the PC's master API Bearer token.
 * @param {string} masterToken
 * @returns {Promise<string>}
 */
export async function deriveWolRelayToken (masterToken) {
  const clean = String(masterToken || '').trim()
  if (!clean) return ''
  try {
    if (globalThis.crypto?.subtle) {
      const data = new TextEncoder().encode(`shiru-wol-relay-v1:${clean}`)
      const buf = await globalThis.crypto.subtle.digest('SHA-256', data)
      const hex = Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
      return `wol-${hex}`
    }
  } catch {}
  return ''
}

function isShiruWolRelayUrl (rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''))
    return isPrivateOrTailscaleUrl(rawUrl) && parsed.pathname === '/wake'
  } catch {
    return false
  }
}

/**
 * Send a Wake-on-LAN signal to wake a sleeping paired PC.
 * 1. If a MAC address is configured, broadcasts a UDP magic packet on the local LAN.
 * 2. If a Remote Wake URL is configured (e.g. a Shiru Android TV WoL relay over Tailscale,
 *    Home Assistant, or Shelly smart plug), triggers that URL too so waking works away from home.
 * @param {string} [macOverride]
 * @param {string} [wakeUrlOverride]
 */
export async function wakeRemotePc (macOverride = '', wakeUrlOverride = '') {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  const mac = normalizeMacAddress(macOverride || cfg.mac)
  const wakeUrl = normalizeWakeUrl(wakeUrlOverride || cfg.wakeUrl)
  if (!mac && !wakeUrl) {
    return { ok: false, error: 'Enter a Wake-on-LAN MAC address or a Remote Wake URL first.' }
  }

  let localSent = false
  let remoteSent = false
  let lastError = ''

  if (mac) {
    try {
      let localRes = null
      if (SUPPORTS.isAndroid && typeof ANDROID.wakeOnLan === 'function') {
        localRes = await ANDROID.wakeOnLan(mac)
      } else if (REMOTE_HOST.supported && typeof REMOTE_HOST.sendWol === 'function') {
        localRes = await REMOTE_HOST.sendWol(mac)
      }
      if (localRes?.ok) localSent = true
      else if (localRes?.error) lastError = localRes.error
    } catch (err) {
      lastError = String(err?.message || err)
    }
  }

  if (wakeUrl) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 7_000)
    try {
      const headers = { 'content-type': 'application/json' }
      // Never send the PC's master API token to any wakeUrl; only send the domain-separated
      // derived WoL relay token when talking to a local/Tailscale Shiru `/wake` relay.
      if (cfg.token && isShiruWolRelayUrl(wakeUrl)) {
        const relayTok = await deriveWolRelayToken(cfg.token)
        if (relayTok) headers.authorization = `Bearer ${relayTok}`
      }
      const wakeBody = JSON.stringify({ ...(mac ? { mac } : {}), source: 'shiru' })
      const capHttp = (SUPPORTS.isAndroid && typeof window !== 'undefined' && window.Capacitor?.Plugins?.CapacitorHttp) || null
      let status = 0
      if (capHttp && typeof capHttp.request === 'function') {
        const capRes = await Promise.race([
          capHttp.request({
            url: wakeUrl,
            method: 'POST',
            headers,
            data: wakeBody,
            connectTimeout: 7_000,
            readTimeout: 7_000,
            responseType: 'text'
          }),
          new Promise((_, reject) => setTimeout(() => {
            const err = new Error('Remote wake relay timed out')
            err.name = 'AbortError'
            reject(err)
          }, 7_000))
        ])
        status = Number(capRes?.status) || 0
      } else {
        const res = await fetch(wakeUrl, {
          method: 'POST',
          headers,
          body: wakeBody,
          signal: controller.signal
        })
        status = res.status
      }
      if (status >= 200 && status < 300) {
        remoteSent = true
      } else if (status === 405) {
        // Some smart-plug / simple webhooks expect GET instead of POST.
        const getRes = await fetch(wakeUrl, { method: 'GET', signal: controller.signal })
        if (getRes.ok) remoteSent = true
        else lastError = `Remote wake HTTP ${getRes.status}`
      } else {
        lastError = `Remote wake HTTP ${status}`
      }
    } catch (err) {
      lastError = err?.name === 'AbortError' ? 'Remote wake relay timed out' : String(err?.message || err)
    } finally {
      clearTimeout(timer)
    }
  }

  if (localSent || remoteSent) {
    return { ok: true, mac, localSent, remoteSent }
  }
  return { ok: false, error: lastError || 'Could not send Wake-on-LAN signal.' }
}

/**
 * Handle a `shiru://pair?url=...&code=...` URI (from QR code scan or clipboard paste).
 * Also captures optional `fallback` (Tailscale URL) and `mac` (Wake-on-LAN) parameters.
 * @param {string} uri
 */
export async function handlePairingLink (uri, { fromApp = false } = {}) {
  const parsed = parsePairingUri(uri)
  if (!parsed) return { ok: false, error: 'Invalid pairing link' }
  const existing = normalizeRemoteServerConfig(settings.value?.remoteServer)
  const replacing = remoteServerConfigured(existing) && existing.url !== parsed.url
  const hasPublicTarget = !isPrivateOrTailscaleUrl(parsed.url) || Boolean(parsed.fallbackUrl && !isPrivateOrTailscaleUrl(parsed.fallbackUrl))
  if (!fromApp || replacing || hasPublicTarget) {
    let targetHost = parsed.url
    try { targetHost = new URL(parsed.url).host || parsed.url } catch {}
    let fallbackNote = ''
    if (parsed.fallbackUrl && parsed.fallbackUrl !== parsed.url) {
      let fbHost = parsed.fallbackUrl
      try { fbHost = new URL(parsed.fallbackUrl).host || parsed.fallbackUrl } catch {}
      fallbackNote = ` (backup: ${fbHost})`
    }
    const ok = await askConfirm({
      title: 'Pair with remote server?',
      message: replacing
        ? `This pairing code will replace your current remote server (${existing.serverName || existing.url}) with ${targetHost}${fallbackNote}. Pair with ${targetHost}?`
        : `Pair Shiru with ${targetHost}${fallbackNote}? Only confirm if this is your own Shiru PC or trusted server.`,
      confirmLabel: 'Pair',
      cancelLabel: 'Cancel'
    })
    if (!ok) return { ok: false, error: 'Pairing cancelled' }
  }
  const res = await pairWithRemoteServer(parsed.url, parsed.code, {
    fallbackUrl: parsed.fallbackUrl,
    mac: parsed.mac
  })
  if (res.ok) toast.success(`Paired with ${res.serverName || 'PC'}`)
  else toast.error('Pairing failed', { description: res.error })
  return res
}

async function fetchJson (url, { method = 'GET', token = '', body = null, timeoutMs = 10_000 } = {}) {
  const headers = { accept: 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  if (body != null) headers['content-type'] = 'application/json'
  const upperMethod = String(method || 'GET').toUpperCase()
  const capHttp = (SUPPORTS.isAndroid && upperMethod !== 'GET' && upperMethod !== 'HEAD' && typeof window !== 'undefined' && window.Capacitor?.Plugins?.CapacitorHttp) || null
  if (capHttp && typeof capHttp.request === 'function') {
    let timer = null
    try {
      const capRes = await Promise.race([
        capHttp.request({
          url,
          method: upperMethod,
          headers,
          ...(body != null ? { data: JSON.stringify(body) } : {}),
          connectTimeout: Math.min(timeoutMs, 10_000),
          readTimeout: timeoutMs,
          responseType: 'text'
        }),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const err = new Error('Request timed out')
            err.name = 'AbortError'
            reject(err)
          }, timeoutMs)
        })
      ])
      const status = Number(capRes?.status) || 0
      const rawData = capRes?.data
      let data = null
      if (typeof rawData === 'string') {
        try { data = rawData ? JSON.parse(rawData) : null } catch {}
      } else if (rawData && typeof rawData === 'object') {
        data = rawData
      }
      if (status < 200 || status >= 300) {
        const msg = data?.error || `HTTP ${status}`
        const err = new Error(msg)
        err.status = status
        err.data = data
        throw err
      }
      return data
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      method: upperMethod,
      headers,
      body: body != null ? JSON.stringify(body) : undefined,
      signal: controller.signal
    })
    const text = await res.text()
    let data = null
    try { data = text ? JSON.parse(text) : null } catch {}
    if (!res.ok) {
      const msg = data?.error || `HTTP ${res.status}`
      const err = new Error(msg)
      err.status = res.status
      err.data = data
      throw err
    }
    return data
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Unauthenticated discovery check (`GET /remote/v1/info`).
 * @param {string} rawUrl
 */
export async function probeRemoteServer (rawUrl) {
  const base = normalizeServerUrl(rawUrl)
  if (!base) return { ok: false, error: 'Enter a valid http:// or https:// server address.' }
  try {
    const data = await fetchJson(`${base}/remote/v1/info`, { timeoutMs: 6_000 })
    if (!data?.ok) return { ok: false, error: data?.error || 'Server did not answer as a Shiru remote host.' }
    return {
      ok: true,
      url: base,
      serverName: String(data.serverName || ''),
      serverKind: String(data.serverKind || ''),
      capabilities: data.capabilities || {}
    }
  } catch (err) {
    return { ok: false, error: err?.name === 'AbortError' ? 'Connection timed out.' : String(err?.message || err) }
  }
}

/**
 * Exchange a 6-digit pairing code shown on Shiru PC for a persistent Bearer token.
 * Saves the paired server into `settings.remoteServer` and refreshes the remote library.
 * @param {string} rawUrl
 * @param {string} code
 */
export async function pairWithRemoteServer (rawUrl, code, extra = {}) {
  const base = normalizeServerUrl(rawUrl)
  if (!base) return { ok: false, error: 'Enter the PC server address first.' }
  const cleanCode = String(code || '').replace(/\s+/g, '')
  if (!/^\d{6}$/.test(cleanCode)) return { ok: false, error: 'Enter the 6-digit pairing code shown on your PC.' }
  const candidates = [base]
  const rawExtraFallback = normalizeServerUrl(extra?.fallbackUrl)
  const isAllowedFallback = (cand, refOriginUrl) => {
    if (!cand) return false
    try {
      if (new URL(cand).origin === new URL(refOriginUrl).origin) return true
    } catch {}
    return isPrivateOrTailscaleUrl(cand)
  }
  const extraFallback = isAllowedFallback(rawExtraFallback, base) ? rawExtraFallback : ''
  if (extraFallback && extraFallback !== base) candidates.push(extraFallback)

  let data = null
  let connectedBase = base
  let lastErr = null
  for (const cand of candidates) {
    try {
      data = await fetchJson(`${cand}/remote/v1/pair`, {
        method: 'POST',
        body: { code: cleanCode },
        timeoutMs: 8_000
      })
      connectedBase = cand
      break
    } catch (err) {
      lastErr = err
      if (err?.status && err.status >= 400 && err.status < 500) break
    }
  }
  if (!data) {
    return { ok: false, error: lastErr?.name === 'AbortError' ? 'Connection timed out.' : String(lastErr?.message || 'Pairing failed.') }
  }
  if (!data?.ok || !data?.token) {
    return { ok: false, error: data?.error || 'Pairing failed.' }
  }
  const prev = normalizeRemoteServerConfig(settings.value?.remoteServer)
  const acceptServerUrl = (candidate) => {
    const norm = normalizeServerUrl(candidate)
    if (!norm) return ''
    try {
      if (new URL(norm).origin === new URL(connectedBase).origin) return norm
    } catch {}
    return isPrivateOrTailscaleUrl(norm) ? norm : ''
  }
  const primaryUrl = acceptServerUrl(data.lanUrl) || connectedBase
  const sameServer = Boolean(
    prev.url && (
      prev.url === primaryUrl ||
      prev.url === connectedBase ||
      (prev.fallbackUrl && (prev.fallbackUrl === primaryUrl || prev.fallbackUrl === connectedBase))
    )
  )
  const detectedTailscale = acceptServerUrl(data.tailscaleUrl) || acceptServerUrl(extraFallback) || (sameServer ? acceptServerUrl(prev.fallbackUrl) : '')
  const fallbackUrl = detectedTailscale && detectedTailscale !== primaryUrl
    ? detectedTailscale
    : (connectedBase !== primaryUrl ? connectedBase : '')
  const mac = normalizeMacAddress(data.mac || extra?.mac || (sameServer ? prev.mac : ''))
  const wakeUrl = sameServer ? prev.wakeUrl : ''
  settings.value = {
    ...settings.value,
    remoteServer: {
      ...prev,
      enabled: true,
      mode: data.serverKind === 'anime-release-index' ? 'custom' : 'pc',
      url: primaryUrl,
      fallbackUrl,
      mac,
      wakeUrl,
      token: data.token,
      serverName: String(data.serverName || (sameServer ? prev.serverName : '') || ''),
      serverKind: String(data.serverKind || 'shiru-pc')
    }
  }
  markActiveBaseUrl({ url: primaryUrl, fallbackUrl }, connectedBase)
  await testRemoteServerConnection(primaryUrl, data.token)
  await refreshRemoteLibrary({ quiet: true })
  let accountsSynced = null
  if (SUPPORTS.isTV && data.serverKind === 'shiru-pc') {
    accountsSynced = await syncRemoteAccounts({ autoReload: false }).catch(() => null)
    if (accountsSynced?.ok && accountsSynced.changed) {
      toast.success('Account synced from Shiru PC', {
        description: `Signed in with ${accountsSynced.count} ${accountsSynced.count === 1 ? 'profile' : 'profiles'} from your PC.`
      })
      if (typeof location !== 'undefined') {
        setTimeout(() => { try { location.reload() } catch {} }, 600)
      }
    }
  }
  return { ok: true, serverName: data.serverName, serverKind: data.serverKind, accountsSynced }
}

/**
 * Verify authentication and read server capabilities/status (`GET /remote/v1/status`).
 * Automatically fails over between primary LAN URL and fallback/Tailscale URL.
 * @param {string} [overrideUrl]
 * @param {string} [overrideToken]
 */
export async function testRemoteServerConnection (overrideUrl, overrideToken) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  const base = normalizeServerUrl(overrideUrl ?? cfg.url)
  const token = String(overrideToken ?? cfg.token).trim()
  if (!base) return { ok: false, error: 'Enter a valid server address.' }
  if (!token) return { ok: false, error: 'Enter an access token or pair with a 6-digit code.' }

  const effectiveCfg = { ...cfg, url: base, token }
  remoteServerState.update((s) => ({ ...s, status: 'checking', error: '' }))
  try {
    const { data, base: usedBase } = await fetchRemoteJson(effectiveCfg, '/remote/v1/status', { token, timeoutMs: 7_000 })
    // Read MAC & Tailscale fallback URL from authenticated /status (falling back to /info on older servers).
    let discoveredMac = normalizeMacAddress(data?.mac) || cfg.mac
    let discoveredFallback = cfg.fallbackUrl
    const statusTs = acceptServerUrlForBase(data?.tailscaleUrl, usedBase)
    if (statusTs && statusTs !== base && !discoveredFallback) discoveredFallback = statusTs
    if (!discoveredMac || !discoveredFallback) {
      try {
        const info = await fetchJson(`${usedBase}/remote/v1/info`, { timeoutMs: 3_000 })
        if (!discoveredMac && info?.mac) discoveredMac = normalizeMacAddress(info.mac) || discoveredMac
        const ts = acceptServerUrlForBase(info?.tailscaleUrl, usedBase)
        if (ts && ts !== base && !discoveredFallback) discoveredFallback = ts
      } catch {}
    }
    const serverName = String(data?.serverName || cfg.serverName || '')
    const serverKind = String(data?.serverKind || cfg.serverKind || '')
    remoteServerState.set({
      status: 'connected',
      error: '',
      serverName,
      serverKind,
      capabilities: data?.capabilities || { download: true, stream: true, pairing: false, delete: false },
      counts: data?.counts || { episodes: 0, activeDownloads: 0 },
      lastSyncedAt: Date.now()
    })
    if (serverName !== cfg.serverName || serverKind !== cfg.serverKind || discoveredMac !== cfg.mac || discoveredFallback !== cfg.fallbackUrl) {
      settings.value = {
        ...settings.value,
        remoteServer: { ...cfg, url: base, fallbackUrl: discoveredFallback, mac: discoveredMac, token, serverName, serverKind }
      }
    }
    return { ok: true, data, usedBase }
  } catch (err) {
    const msg = err?.status === 401
      ? 'Access token was refused by the server.'
      : (err?.name === 'AbortError' ? 'Could not reach the server (timed out).' : String(err?.message || err))
    remoteServerState.update((s) => ({ ...s, status: 'error', error: msg }))
    return { ok: false, error: msg }
  }
}

/**
 * Refresh the list of episodes saved on the remote server (`GET /remote/v1/library`).
 * @param {{ quiet?: boolean }} [opts]
 */
let knownRemoteEpisodeIds = null

function notifyNewlyArrivedEpisodes (episodes, serverLabel) {
  if (!Array.isArray(episodes)) return
  if (knownRemoteEpisodeIds === null) {
    knownRemoteEpisodeIds = new Set(episodes.map((e) => e.id).filter(Boolean))
    return
  }
  const newlyAdded = episodes.filter((e) => e?.id && !knownRemoteEpisodeIds.has(e.id))
  for (const e of episodes) {
    if (e?.id) knownRemoteEpisodeIds.add(e.id)
  }
  if (!newlyAdded.length || !settings.value?.remoteNotifyNewEpisodes) return
  const first = newlyAdded[0]
  const epLabel = first.episode != null ? `Episode ${first.episode}` : (first.name || 'New episode')
  const title = newlyAdded.length === 1
    ? `Ready on ${serverLabel}: ${epLabel}`
    : `${newlyAdded.length} new episodes ready on ${serverLabel}`
  const body = newlyAdded.length === 1
    ? (first.name || 'Tap to stream or save offline.')
    : `${first.name || epLabel} and ${newlyAdded.length - 1} more ready to stream.`
  if (SUPPORTS.isAndroid && typeof ANDROID.notifyNewRemoteEpisode === 'function') {
    ANDROID.notifyNewRemoteEpisode({ title, body }).catch(() => {})
  } else {
    toast.info(title, { description: body })
  }
}

export async function refreshRemoteLibrary ({ quiet = true } = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg)) {
    knownRemoteEpisodeIds = null
    remoteLibraryEpisodes.set([])
    remoteActiveDownloads.set([])
    return { ok: false, reason: 'unconfigured' }
  }
  if (inFlightLibrary) return inFlightLibrary
  inFlightLibrary = (async () => {
    try {
      const { data } = await fetchRemoteJson(cfg, '/remote/v1/library', { token: cfg.token, timeoutMs: 10_000 })
      const episodes = (Array.isArray(data?.episodes) ? data.episodes : []).filter((e) => e && isValidOfflineEpisodeId(String(e.id || '')))
      const activeDownloads = Array.isArray(data?.activeDownloads) ? data.activeDownloads : []
      remoteLibraryEpisodes.set(episodes)
      remoteActiveDownloads.set(activeDownloads)
      notifyNewlyArrivedEpisodes(episodes, remoteServerDisplayLabel(cfg, remoteServerState.value))
      remoteServerState.update((s) => ({
        ...s,
        status: 'connected',
        error: '',
        counts: { episodes: episodes.length, activeDownloads: activeDownloads.length },
        lastSyncedAt: Date.now()
      }))
      return { ok: true, episodes, activeDownloads }
    } catch (err) {
      debug('refreshRemoteLibrary failed:', err?.message || err)
      const msg = err?.status === 401
        ? 'Access token was refused by the server.'
        : (err?.name === 'AbortError' ? 'Server did not answer in time.' : String(err?.message || err))
      remoteServerState.update((s) => ({ ...s, status: 'error', error: msg }))
      if (!quiet) toast.error('Could not reach remote server', { description: msg })
      return { ok: false, error: msg }
    } finally {
      inFlightLibrary = null
    }
  })()
  return inFlightLibrary
}

/**
 * Send a download request to the configured PC or custom `anime-release-index` server.
 * @param {object} payload Payload built by `buildRemoteDownloadPayload`
 * @param {{ quiet?: boolean }} [opts]
 */
export async function sendDownloadToRemote (payload, { quiet = false } = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg)) {
    if (!quiet) toast.warning('No remote server set up', { description: 'Configure one in Settings → Client.' })
    return { ok: false, error: 'No remote server configured' }
  }
  const label = remoteServerDisplayLabel(cfg, remoteServerState.value)
  try {
    const { data } = await fetchRemoteJson(cfg, '/remote/v1/downloads', {
      method: 'POST',
      token: cfg.token,
      body: payload,
      timeoutMs: 20_000
    })
    const epNote = payload?.episode != null ? `Episode ${payload.episode}` : (payload?.releaseName || '')
    const desc = [payload?.title, epNote].filter(Boolean).join(' · ') || data?.message || undefined
    if (!quiet) toast.success(`Sent to ${label}`, { description: desc })
    refreshRemoteLibrary({ quiet: true }).catch(() => {})
    return { ok: true, data }
  } catch (err) {
    const msg = err?.status === 401
      ? 'Access token was refused by the server.'
      : (err?.name === 'AbortError' ? `Could not reach ${label} (timed out).` : String(err?.message || err))
    if (!quiet) toast.error(`Could not send to ${label}`, { description: msg })
    return { ok: false, error: msg }
  }
}

/**
 * Stream a saved episode from the configured remote server directly inside Shiru's player.
 * @param {any} remoteEp Entry from `remoteLibraryEpisodes`
 * @param {{ media?: any, episode?: number | null, navigate?: boolean }} [opts]
 */
export function buildRemoteEpisodeUrl (episodeId, { quality = 'original', startSec = 0, includeToken = true } = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !episodeId) return ''
  const activeBase = getActiveBaseUrl(cfg)
  if (includeToken) {
    return buildRemoteStreamUrl(activeBase, episodeId, cfg.token, { quality, startSec })
  }
  const cleanBase = normalizeServerUrl(activeBase)
  if (!cleanBase) return ''
  const qs = new URLSearchParams()
  if (quality === '720p' || quality === '480p' || quality === 'tv-compat') qs.set('quality', quality)
  if (quality !== 'original' && Number(startSec) > 0) qs.set('start', String(Math.floor(Number(startSec))))
  return `${cleanBase}/remote/v1/stream/${encodeURIComponent(String(episodeId).trim())}${qs.toString() ? `?${qs.toString()}` : ''}`
}

export async function playRemoteEpisode (remoteEp, { media = null, episode = null, navigate = true, startSec = 0, qualityOverride = '' } = {}) {
  const ep = episode != null && Number.isFinite(Number(episode)) ? Number(episode) : Number(remoteEp?.episode)
  // Prefer locally cached offline copy on mobile when available (zero network/cellular usage).
  const offlineHit = getOfflineEpisodeById(remoteEp?.id) || (media?.id && Number.isFinite(ep) ? getOfflineEpisode(media.id, ep) : null)
  if (offlineHit?.localPath && !qualityOverride) {
    const { nowPlaying, files } = await import('@/components/MediaHandler.svelte')
    nowPlaying.set({
      remoteFile: false,
      localFile: true,
      ...(media ? { media } : {}),
      ...(Number.isFinite(ep) ? { episode: ep } : {}),
      ...(Number(startSec) > 0 ? { startTime: Number(startSec) } : {})
    })
    files.set([{
      name: offlineHit.name || remoteEp?.name || `Episode ${ep}.mkv`,
      path: offlineHit.localPath,
      url: `file://${offlineHit.localPath}`,
      size: Number(offlineHit.size) || 0,
      length: Number(offlineHit.size) || 0,
      localFile: true,
      offlineCached: true,
      ...(Number(startSec) > 0 ? { startTime: Number(startSec) } : {}),
      remoteSubtitles: (offlineHit.subtitles || []).map((s) => ({ name: s.name, path: s.path })),
      ...(media ? { media: { media, episode: Number.isFinite(ep) ? ep : null, seasonalRuntimeVerified: true } } : {})
    }])
    if (navigate) page.navigateTo(page.PLAYER)
    return { ok: true, offline: true, path: offlineHit.localPath }
  }

  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !remoteEp?.id) {
    return { ok: false, error: 'Remote episode unavailable' }
  }
  if (!(await confirmCellularStream())) {
    return { ok: false, cancelled: true }
  }
  const activeBase = getActiveBaseUrl(cfg)
  const prefQuality = String(qualityOverride || settings.value?.remoteStreamQuality || 'auto').toLowerCase()
  const hostCanTranscode = Boolean(remoteServerState.value?.capabilities?.transcode)
  // On Wi-Fi / LAN / fast Tailscale Wi-Fi, keep original stream; auto-downscale only on metered cellular links.
  const { isMeteredCellularAsync } = await import('@/modules/cellularGuard.js')
  const meteredCellular = isMeteredCellularConnection() || await isMeteredCellularAsync()
  let streamQuality = 'original'
  if (hostCanTranscode) {
    if (prefQuality === '720p' || prefQuality === '480p' || prefQuality === 'tv-compat') streamQuality = prefQuality
    else if (prefQuality === 'auto' && meteredCellular) streamQuality = '720p'
  }
  const resumeAt = Math.max(0, Number(startSec) || 0)
  const externalStreamUrl = buildRemoteStreamUrl(activeBase, remoteEp.id, cfg.token, {
    quality: streamQuality,
    startSec: streamQuality !== 'original' ? resumeAt : 0
  })
  if (!externalStreamUrl) return { ok: false, error: 'Invalid remote stream URL' }
  const cleanBase = normalizeServerUrl(activeBase)
  const qs = new URLSearchParams()
  if (streamQuality === '720p' || streamQuality === '480p' || streamQuality === 'tv-compat') qs.set('quality', streamQuality)
  if (streamQuality !== 'original' && resumeAt > 0) qs.set('start', String(Math.floor(resumeAt)))
  const streamUrl = `${cleanBase}/remote/v1/stream/${encodeURIComponent(String(remoteEp.id).trim())}${qs.toString() ? `?${qs.toString()}` : ''}`
  const authHeaders = { Authorization: `Bearer ${cfg.token}` }

  const remoteSubtitles = (remoteEp.subtitles || []).map((s) => ({
    name: s.name,
    url: `${cleanBase}/remote/v1/stream/${encodeURIComponent(String(remoteEp.id).trim())}/subtitles/${Number(s.index)}`,
    headers: authHeaders
  })).filter((s) => Number.isInteger(Number(s.url.split('/').pop())))

  const { nowPlaying, files } = await import('@/components/MediaHandler.svelte')

  nowPlaying.set({
    remoteFile: true,
    localFile: true,
    ...(media ? { media } : {}),
    ...(Number.isFinite(ep) ? { episode: ep } : {}),
    ...(resumeAt > 0 ? { startTime: resumeAt } : {})
  })

  const fileObj = {
    name: remoteEp.name || `Episode ${ep}.mkv`,
    url: streamUrl,
    externalUrl: externalStreamUrl,
    headers: authHeaders,
    size: Number(remoteEp.size) || 0,
    length: Number(remoteEp.size) || 0,
    remoteFile: true,
    localFile: true,
    remoteEpisodeId: remoteEp.id,
    remoteStreamQuality: streamQuality,
    ...(streamQuality === 'original' && resumeAt > 0 ? { startTime: resumeAt } : {}),
    ...(streamQuality !== 'original' && resumeAt > 0 ? { transcodeStartSec: resumeAt } : {}),
    remoteSubtitles,
    ...(media
      ? {
          media: {
            media,
            episode: Number.isFinite(ep) ? ep : null,
            seasonalRuntimeVerified: true,
            ...(remoteEp.span ? { episodeRange: remoteEp.span } : {}),
            parseObject: {
              file_name: remoteEp.name || `Episode ${ep}.mkv`,
              anime_title: media?.title?.userPreferred || media?.title?.romaji || '',
              ...(Number.isFinite(ep) ? { episode_number: ep } : {})
            }
          }
        }
      : {})
  }

  files.set([fileObj])
  if (navigate) page.navigateTo(page.PLAYER)
  if (SUPPORTS.isAndroid && !settings.value.enableExternal) {
    try { document.querySelector('.content-wrapper')?.requestFullscreen?.() } catch {}
  }
  return { ok: true, url: streamUrl }
}

/**
 * If a connected remote server already holds `(media.id, episode)` and `preferRemoteStream` is enabled,
 * play it directly from the server instead of searching/streaming a torrent.
 * @param {any} media
 * @param {number} episode
 * @param {{ navigate?: boolean }} [opts]
 * @returns {boolean} true if playback started from the remote server
 */
export function tryPlayRemoteEpisode (media, episode, opts = {}) {
  const epNum = Number(episode)
  // Always honor a locally saved offline copy first, even when offline or after a cold start before remoteLibraryEpisodes loads.
  const offlineHit = media?.id && Number.isFinite(epNum) ? getOfflineEpisode(media.id, epNum) : null
  if (offlineHit?.localPath) {
    playRemoteEpisode(null, { media, episode: epNum, navigate: opts.navigate !== false }).catch((err) => {
      debug('playRemoteEpisode (offline) failed:', err)
    })
    return true
  }
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !cfg.preferRemoteStream) return false
  const hit = findRemoteEpisode(remoteLibraryEpisodes.value, media?.id, episode)
  if (!hit) return false
  playRemoteEpisode(hit, { media, episode, navigate: opts.navigate !== false }).catch((err) => {
    debug('playRemoteEpisode failed:', err)
  })
  return true
}

/**
 * Look up a remote episode for `(anilistId, episode)` synchronously from the cached remote library.
 * @param {number} anilistId
 * @param {number} episode
 */
export function getRemoteEpisode (anilistId, episode) {
  return findRemoteEpisode(remoteLibraryEpisodes.value, anilistId, episode)
}

/**
 * Initialize background polling for the remote server library when configured.
 */
export function initRemoteServerClient () {
  if (initialized) return
  initialized = true
  initOfflineCache()

  let lastKey = ''
  let bgPaused = false
  const startPollingTimer = () => {
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = setInterval(() => {
      refreshRemoteLibrary({ quiet: true }).catch(() => {})
      syncRemoteProgress().catch(() => {})
    }, 180_000)
    pollTimer.unref?.()
  }
  let lastRelayKey = ''
  const syncWolRelay = (cfg) => {
    if (!SUPPORTS.isTV) return
    const wantRelay = Boolean(remoteServerConfigured(cfg) && cfg.tvWolRelay && cfg.mac)
    const relayKey = wantRelay ? `${cfg.token}|${cfg.mac}` : ''
    if (relayKey === lastRelayKey) return
    lastRelayKey = relayKey
    if (!wantRelay) {
      if (typeof ANDROID.stopWolRelay === 'function') ANDROID.stopWolRelay().catch(() => {})
      return
    }
    if (typeof ANDROID.startWolRelay === 'function') {
      deriveWolRelayToken(cfg.token).then((relayTok) => {
        if (relayTok && lastRelayKey === relayKey) {
          ANDROID.startWolRelay({ port: 8790, token: relayTok, mac: cfg.mac }).catch(() => {})
        }
      }).catch(() => {})
    }
  }

  const syncTimer = (cfg) => {
    syncWolRelay(cfg)
    const key = remoteServerConfigured(cfg) ? `${cfg.url}|${cfg.fallbackUrl || ''}|${cfg.token}` : ''
    if (key === lastKey) return
    lastKey = key
    lastProgressSyncAt = 0
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (!key) {
      disconnectRemoteEvents()
      remoteLibraryEpisodes.set([])
      remoteActiveDownloads.set([])
      remoteServerState.set({
        status: 'idle',
        error: '',
        serverName: '',
        serverKind: '',
        capabilities: { download: false, stream: false, pairing: false, progress: false, events: false, profile: false, cast: false, delete: false },
        counts: { episodes: 0, activeDownloads: 0 },
        lastSyncedAt: 0
      })
      return
    }
    if (bgPaused) return
    testRemoteServerConnection(cfg.url, cfg.token).then((res) => {
      // Optional zero-friction auto-wake when Shiru opens and the PC is asleep.
      if (!res?.ok && cfg.autoWakeOnOpen && (cfg.mac || cfg.wakeUrl)) {
        wakeRemotePc().catch(() => {})
      }
    }).catch(() => {})
    refreshRemoteLibrary({ quiet: true }).catch(() => {})
    refreshRemoteDevices().catch(() => {})
    syncRemoteProgress().catch(() => {})
    if (settings.value?.remoteServer?.syncProfile !== false) {
      syncRemoteProfile({ push: false }).catch(() => {})
    }
    connectRemoteEvents(cfg)
    // Fallback safety poll at 3 min (SSE delivers real-time updates in milliseconds).
    startPollingTimer()
  }

  remoteServerConfig.subscribe(syncTimer)
  onAnimeProgressSaved((entry) => queueRemoteProgressPush(entry))

  let clientProfilePushTimer = null
  const scheduleClientProfilePush = () => {
    const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
    if (!remoteServerConfigured(cfg) || cfg.syncProfile === false) return
    if (clientProfilePushTimer) clearTimeout(clientProfilePushTimer)
    clientProfilePushTimer = setTimeout(() => {
      clientProfilePushTimer = null
      const latestCfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
      if (!remoteServerConfigured(latestCfg) || latestCfg.syncProfile === false) return
      syncRemoteProfile({ push: true }).catch(() => {})
    }, 1000)
    clientProfilePushTimer.unref?.()
  }
  localList.onChange?.(({ source }) => {
    if (source === 'local') scheduleClientProfilePush()
  })
  onAnimeProgressReset(() => scheduleClientProfilePush())
  let lastSyncedSettingsFp = syncedSettingsFingerprint(settings.value)
  let lastSyncSettingsOptIn = settings.value?.remoteServer?.syncSettings === true
  settings.subscribe((val) => {
    const optIn = val?.remoteServer?.syncSettings === true
    const fp = syncedSettingsFingerprint(val)
    if (optIn && !lastSyncSettingsOptIn) {
      lastSyncSettingsOptIn = true
      lastSyncedSettingsFp = fp
      if (!isApplyingRemoteProfile()) {
        // Pull first so turning on paired settings sync adopts any newer server settings before pushing.
        try { cache.setEntry(caches.GENERAL, 'remoteProfileSyncedAt', 0) } catch {}
        syncRemoteProfile({ push: false }).then(() => {
          scheduleClientProfilePush()
        }).catch(() => {})
      }
      return
    }
    lastSyncSettingsOptIn = optIn
    if (!optIn) {
      lastSyncedSettingsFp = ''
      return
    }
    if (fp !== lastSyncedSettingsFp) {
      lastSyncedSettingsFp = fp
      if (!isApplyingRemoteProfile()) scheduleClientProfilePush()
    }
  })

  // Replay offline watch progress whenever network returns.
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('online', () => {
      replayOfflineProgressQueue().catch(() => {})
      refreshRemoteLibrary({ quiet: true }).catch(() => {})
    })
  }

  // Android battery hygiene: pause SSE & background polling when app moves to background,
  // and immediately reconnect + sync when returning to foreground.
  // Note: Capacitor preload passes a boolean `isActive` (accept both boolean and `{ isActive }`).
  if (SUPPORTS.isAndroid && typeof ANDROID.onAppStateChange === 'function') {
    ANDROID.onAppStateChange((state) => {
      const active = typeof state === 'boolean' ? state : Boolean(state?.isActive)
      const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
      if (!remoteServerConfigured(cfg)) {
        bgPaused = !active
        return
      }
      if (!active) {
        bgPaused = true
        disconnectRemoteEvents()
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
      } else if (bgPaused) {
        bgPaused = false
        connectRemoteEvents(cfg)
        replayOfflineProgressQueue().catch(() => {})
        refreshRemoteLibrary({ quiet: true }).catch(() => {})
        syncRemoteProgress().catch(() => {})
        startPollingTimer()
      }
    })
  }
}
