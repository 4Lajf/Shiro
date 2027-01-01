/**
 * Client-side Remote Companion store & HTTP actions for Shiro (TV, Mobile, or Desktop).
 *
 * Connects to EITHER:
 * - Shiro running on your PC (`serverKind: 'shiro-pc'`, paired by 6-digit code or Bearer token)
 * - A custom server built from the `anime-release-index` repo (`serverKind: 'anime-release-index'`, Bearer token)
 *
 * Lets a TV (which keeps nothing locally per R528) send downloads to your PC or custom server
 * and stream saved episodes back over LAN/Tailscale into Shiro's built-in or external player.
 */
import { writable, derived } from 'simple-store-svelte'
import { toast } from 'svelte-sonner'
import { settings } from '@/modules/settings.js'
import { status as networkStatus } from '@/modules/networking.js'
import { page, files as activePlayerFiles } from '@/modules/navigation.js'
import { SUPPORTS } from '@/modules/support.js'
import { ANDROID, COMMON, REMOTE_HOST } from '@/modules/bridge.js'
import { mergeRemoteAnimeProgress, mergeRemoteAnimeProgressResets, getAnimeProgressResets, getAllAnimeProgress, onAnimeProgressSaved, onAnimeProgressReset } from '@/modules/anime/animeprogress.js'
import { cache, caches } from '@/modules/cache.js'
import { localList } from '@/modules/localList/index.js'
import { calendarSyncBridge } from '@/modules/seasonal/watchCalendarStore.js'
import {
  getLocalNotesSnapshot,
  applyRemoteLocalNotes,
  onLocalNotesChange
} from '@/modules/animeNotes.js'
import { adoptOfflineEpisodes, getOfflineEpisodeById, getOfflineEpisode, playableOfflineEpisode, initOfflineCache, isMeteredCellularConnection, isValidOfflineEpisodeId } from './offlineCache.js'
import { askConfirm } from '@/modules/confirmDialog.js'
import { confirmCellularStream } from '@/modules/cellularGuard.js'
import { getCachedTvBenchmark, runTvBenchmark, resolveRemoteStreamQuality } from '@/modules/player/tvBenchmark.js'
import { bytesToBase64 } from '@/modules/util.js'
import {
  normalizeServerUrl,
  normalizeMacAddress,
  normalizeWakeUrl,
  normalizeRemoteServerConfig,
  remoteServerConfigured,
  remoteServerDisplayLabel,
  isShiroCompanionMode,
  modeRequiresToken,
  buildRemoteStreamUrl,
  indexRemoteEpisodesByMedia,
  findRemoteEpisode,
  parsePairingUri,
  sanitizeProgressEntry,
  evaluateRemoteNetworkAccess,
  classifyRemoteHostReachability,
  remoteServerAwayMessage,
  keepsLocalList
} from './protocol.js'
import { OWN_ROW_KEYS, OWN_ROW_LISTS, ownRowsToSend, joinOwnRows, namesAfterRename } from './ownRows.js'
import { signInNews, isNewerSignIn } from './signInNews.js'
import { getProfileKey } from '@/modules/profileKey.js'
import {
  defaultRequestFn,
  detectServerProtocol,
  authenticateJellyfin,
  testExternalServer,
  fetchExternalLibrary
} from './adapters.js'
import { takePlayTurn } from '@/modules/playTurn.js'
import Debug from 'debug'

const debug = Debug('ui:remote-client')

export const remoteServerConfig = derived(settings, ($s) => normalizeRemoteServerConfig($s?.remoteServer))
export const remoteServerEnabled = derived(remoteServerConfig, ($cfg) => remoteServerConfigured($cfg))
/**
 * The PC paired last, also once its details were taken out of the settings on the way to another address, until pairing tells whether
 * that is the same PC (`pairWithRemoteServer`, every way of pairing). Nothing of it is sent there.
 */
let pairedLast = null
remoteServerConfig.subscribe((cfg) => { if (cfg.token && cfg.url && isShiroCompanionMode(cfg.mode)) pairedLast = cfg })
/** True only when the connected remote server speaks Shiro's companion protocol and can receive download jobs. */
export const remoteServerCanDownload = derived(remoteServerConfig, ($cfg) => remoteServerConfigured($cfg) && isShiroCompanionMode($cfg.mode))

export const remoteServerState = writable({
  status: /** @type {'idle' | 'checking' | 'connected' | 'standby' | 'away' | 'error'} */ ('idle'),
  awayReason: '',
  error: '',
  serverName: '',
  serverKind: '',
  capabilities: { download: false, stream: false, pairing: false, delete: false, wakeApp: false },
  counts: { episodes: 0, activeDownloads: 0 },
  lastSyncedAt: 0
})

const DEFAULT_NETWORK_TRANSPORT = Object.freeze({
  known: false,
  connected: true,
  wifi: false,
  ethernet: false,
  cellular: false,
  vpn: false,
  tailscaleConnected: false,
  metered: false
})

/** Live network transport state (Wi-Fi / Ethernet / Cellular / VPN / Tailscale). */
export const remoteNetworkTransport = writable({ ...DEFAULT_NETWORK_TRANSPORT })

/** Derived reachability of the configured remote server & Wake-on-LAN targets on the current network transport. */
export const remoteServerNetworkAccess = derived(
  [remoteServerConfig, remoteNetworkTransport],
  ([$cfg, $net]) => evaluateRemoteNetworkAccess($cfg, $net)
)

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

// Keep singleton derived stores hot so imperative `.value` reads (e.g. `remoteServerCanDownload.value`
// in menu handlers or `remoteServerEnabled.value` in player utils) are never `undefined` or stale when
// no Svelte template happens to be subscribed yet.
remoteServerEnabled.subscribe(() => {})
remoteServerCanDownload.subscribe(() => {})
remoteServerLabel.subscribe(() => {})
remoteEpisodesByMedia.subscribe(() => {})
remoteServerNetworkAccess.subscribe(() => {})
/** Devices currently connected via `/remote/v1/events` SSE (used for Cast / Phone-as-Remote). */
export const remoteConnectedDevices = writable([])
/** Whether the live SSE push channel is connected. */
export const remoteEventsConnected = writable(false)
/** Active reachable base URL (automatically fails over between Primary LAN URL and Backup/Tailscale URL). */
export const remoteServerActiveUrl = writable({ url: '', usingFallback: false })
/** Latest active playback reported by another paired device for 1-tap Live Handoff ("Continue here"). */
export const remoteHandoffState = writable(null)
/**
 * Capability-scoped search index proxy URL served by the paired Shiro PC Remote Host
 * (`<activeBaseUrl>/remote/v1/index/<scopedToken>`), or `''` when unavailable / offline.
 * Used by Android TV (where embedded local index is off per R528) so Release Matcher queries Shiro on PC.
 */
export const remoteHostIndexUrl = writable('')

function updateRemoteHostIndexUrl (desc, baseUrl = '', serverKind = '') {
  const base = String(baseUrl || remoteServerActiveUrl.value?.url || stickyBaseUrl || '').trim().replace(/\/+$/, '')
  const proxyPath = typeof desc?.proxyPath === 'string' ? desc.proxyPath.trim() : ''
  const kind = String(serverKind || remoteServerState.value?.serverKind || '').trim().toLowerCase()
  let next = ''
  if (base) {
    if (desc?.available && /^\/remote\/v1\/index\/[0-9a-f]{16,64}$/i.test(proxyPath)) {
      next = `${base}${proxyPath}`
    } else if ((desc?.available && (!proxyPath || proxyPath === '/')) || (kind === 'anime-release-index' && desc?.available !== false)) {
      next = base
    }
  }
  if (remoteHostIndexUrl.value !== next) remoteHostIndexUrl.set(next)
}

let stickyBaseUrl = ''

function normalizeNetworkTransport (raw) {
  if (!raw || typeof raw !== 'object' || raw.known !== true) {
    return { ...DEFAULT_NETWORK_TRANSPORT }
  }
  const tailscaleConnected = Boolean(raw.tailscaleConnected)
  return {
    known: true,
    connected: raw.connected !== false,
    wifi: Boolean(raw.wifi),
    ethernet: Boolean(raw.ethernet),
    cellular: Boolean(raw.cellular),
    vpn: Boolean(raw.vpn || tailscaleConnected),
    tailscaleConnected,
    metered: Boolean(raw.metered)
  }
}

function readBrowserNetworkTransportFallback () {
  if (typeof navigator === 'undefined') return { ...DEFAULT_NETWORK_TRANSPORT }
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection
  const type = String(conn?.type || '').toLowerCase()
  if (type === 'cellular' || type === 'wifi' || type === 'ethernet') {
    return {
      known: true,
      connected: navigator.onLine !== false,
      wifi: type === 'wifi',
      ethernet: type === 'ethernet',
      cellular: type === 'cellular',
      vpn: false,
      tailscaleConnected: false,
      metered: type === 'cellular' || conn?.saveData === true
    }
  }
  return { ...DEFAULT_NETWORK_TRANSPORT }
}

function sameNetworkTransport (a, b) {
  return (
    Boolean(a?.known) === Boolean(b?.known) &&
    Boolean(a?.connected) === Boolean(b?.connected) &&
    Boolean(a?.wifi) === Boolean(b?.wifi) &&
    Boolean(a?.ethernet) === Boolean(b?.ethernet) &&
    Boolean(a?.cellular) === Boolean(b?.cellular) &&
    Boolean(a?.vpn) === Boolean(b?.vpn) &&
    Boolean(a?.tailscaleConnected) === Boolean(b?.tailscaleConnected) &&
    Boolean(a?.metered) === Boolean(b?.metered)
  )
}

/** Update the cached network transport snapshot (used by native Android callbacks and tests). */
export function updateRemoteNetworkTransport (snapshot) {
  const next = normalizeNetworkTransport(snapshot)
  if (!sameNetworkTransport(remoteNetworkTransport.value, next)) {
    remoteNetworkTransport.set(next)
  }
  return next
}

/** Refresh the live network transport snapshot from Android ConnectivityManager (or Network Information API fallback). */
export async function refreshRemoteNetworkTransport () {
  if (SUPPORTS.isAndroid && typeof ANDROID.getNetworkTransport === 'function') {
    try {
      const res = await ANDROID.getNetworkTransport()
      if (res && res.known === true) return updateRemoteNetworkTransport(res)
    } catch {}
  }
  const fallback = readBrowserNetworkTransportFallback()
  if (fallback.known) return updateRemoteNetworkTransport(fallback)
  const current = remoteNetworkTransport.value
  if (current?.known) return current
  return current || { ...DEFAULT_NETWORK_TRANSPORT }
}

function setRemoteServerAway (cfg, access) {
  remoteHostIndexUrl.set('')
  const awayReason = access?.awayReason || 'cellular_lan_only'
  const msg = remoteServerAwayMessage(remoteServerDisplayLabel(cfg, remoteServerState.value), awayReason)
  remoteServerState.update((s) => ({
    ...s,
    status: 'away',
    awayReason,
    error: msg
  }))
  return msg
}

export function getCandidateUrls (cfg, { ignoreSticky = false } = {}) {
  const access = evaluateRemoteNetworkAccess(cfg, remoteNetworkTransport.value)
  if (access.away) return []
  const list = []
  const reachable = access.reachableUrls
  if (!ignoreSticky && stickyBaseUrl && reachable.includes(stickyBaseUrl)) {
    list.push(stickyBaseUrl)
  }
  for (const u of reachable) {
    if (u && !list.includes(u)) list.push(u)
  }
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

/** Whether `cfg` is still the server in the settings: an answer can come after the server was replaced or turned off. */
function isConfiguredServer (cfg) {
  const now = normalizeRemoteServerConfig(settings.value?.remoteServer)
  return remoteServerConfigured(now) && serverIdentity(now) === serverIdentity(cfg)
}

/** "Sync watch progress & library": switched off, no playback position is sent to other devices or taken from them. */
export function sharesWatchProgress () {
  return settings.value?.remoteServer?.syncProfile !== false
}

/** Not the backup address: it is filled in later for the same server. */
function serverIdentity (cfg) {
  return JSON.stringify([cfg?.mode, cfg?.url, cfg?.token || '', cfg?.username || '', cfg?.password || ''])
}

/** What came back with a success is not from a Shiro server: a sign-in page in front of it, or another device that has its address now. */
function notShiroAnswer () {
  const err = new Error('This address did not answer as a Shiro server. Check the server address.')
  err.isNotShiro = true
  return err
}

const isStatusAnswer = (data) => data?.ok === true
const isLibraryAnswer = (data) => Array.isArray(data?.episodes)

/** `isAnswer` in `opts`: whether the answer is what was asked for. One that is not counts as no answer, so the backup address is tried. */
async function fetchRemoteJson (cfg, apiPath, opts = {}) {
  const dryRun = opts.dryRun === true
  const candidates = getCandidateUrls(cfg, { ignoreSticky: dryRun })
  if (!candidates.length) throw new Error('No remote server URL configured')
  const method = String(opts.method || 'GET').toUpperCase()
  const requestedTimeout = Number(opts.timeoutMs) || 10_000
  const allowFastFailoverCap = (method === 'GET' || method === 'HEAD') && requestedTimeout <= 8_000
  let lastErr = null
  for (let i = 0; i < candidates.length; i++) {
    const base = candidates[i]
    // Use a shorter timeout on the first candidate ONLY for quick idempotent GET/HEAD probes when a backup address exists;
    // never truncate long-running actions (subtitle sync, screenshots, library) or duplicate non-GET mutations on timeout.
    const timeoutMs = (i === 0 && candidates.length > 1 && allowFastFailoverCap)
      ? Math.min(requestedTimeout, 3_500)
      : requestedTimeout
    try {
      const data = await fetchJson(`${base}${apiPath}`, { ...opts, timeoutMs })
      if (opts.isAnswer && !opts.isAnswer(data)) throw notShiroAnswer()
      if (!dryRun && isConfiguredServer(cfg)) markActiveBaseUrl(cfg, base)
      return { data, base }
    } catch (err) {
      lastErr = err
      // The standby helper, or a Shiro that is still starting, answered on this host; record it as reachable and surface immediately.
      if (err?.data?.appState === 'standby' || err?.data?.appState === 'starting') {
        if (!dryRun && isConfiguredServer(cfg)) markActiveBaseUrl(cfg, base)
        throw err
      }
      // HTTP auth/application errors mean the host answered; do not hide them by retrying another URL.
      if (err?.status && err.status >= 400 && err.status < 500) throw err
      // For mutating requests (POST/DELETE), never replay on timeout or a garbled answer after the primary may already have accepted it.
      if ((err?.name === 'AbortError' || err?.isNotShiro) && method !== 'GET' && method !== 'HEAD') throw err
    }
  }
  throw lastErr || new Error('Could not reach remote server')
}

let pollTimer = null
let initialized = false
let ensureForegroundRemoteActive = null
let inFlightLibrary = null
/** Which server `inFlightLibrary` is asking. */
let inFlightLibraryServer = ''
let inFlightWakeApp = null
/** How long a device waits for a Shiro on the PC that answers but has not loaded its library yet. */
const STARTING_WAIT_MS = 30_000
let libraryRefreshQueued = false
let progressPushTimer = null
let pendingProgress = new Map()
let lastProgressSyncAt = 0
let sseAbort = null
let sseReconnectTimer = null
let sseActiveKey = ''
let sseBackoffMs = 1500
const castListeners = new Set()

// Safe allow-list of cross-device preferences synced when `settings.remoteServer.syncSettings === true`.
// Device-specific settings (shaders, UI scale, subtitle scale, folders, autoGrab, Usenet credentials, tokens,
// and perShow waits) stay local to each device.
export const SYNCED_SETTING_KEYS = [
  'rssQuality', 'audioLanguage', 'subtitleLanguage', 'preferDubs',
  'playerSeek', 'playerSkip', 'playerAutoplay', 'playerAutocomplete',
  'playerAutocompleteThreshold', 'playerDeband', 'subtitlePos',
  'playerChapterSkip', 'showTrackPrefs',
  'titleLang', 'logoLang', 'presetTheme', 'chineseAnime',
  'adult', 'cards', 'cardAudio', 'homeSections',
  'spoilers', 'spoilerStatus',
  'rssAutoplay', 'rssAutofile', 'torrentAutoScrape',
  'aniNotify', 'rssNotify', 'releasesNotify', 'subAnnounce', 'dubAnnounce', 'hentaiAnnounce',
  'customSections', 'rssFeedsNew', // joined with the ones here, with `homeSections` (ownRows.js)
  'seasonal'
]
/** Synced only since a later version: what was last synced before it says nothing about them. */
const LATER_SYNCED_KEYS = new Set(['rssNotify', 'releasesNotify', 'subAnnounce', 'dubAnnounce', 'hentaiAnnounce'])
export const SYNCED_SEASONAL_KEYS = [
  'listStatuses', 'groups', 'groupPriority', 'groupLadderStepMins',
  'lastGroupWaitMins', 'blacklistGroups', 'trustedGroups',
  'untrustedDownloads', 'allowRemake', 'resolution', 'autoGrabSize',
  'catchUpSort'
]
const VALID_SYNCED_THEMES = new Set(['default-dark', 'default-amoled'])
const VALID_SYNCED_LOGO_LANG = new Set(['japanese', 'english'])
const VALID_SYNCED_CHINESE_ANIME = new Set(['all', 'popular', 'hide'])
const VALID_SYNCED_ADULT = new Set(['none', 'hentai', 'adult'])
const VALID_SYNCED_SPOILERS = new Set(['off', 'minimal', 'moderate', 'strict', 'hermit'])
const UNSAFE_SETTING_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function pickSyncedSeasonal (raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const out = {}
  for (const key of SYNCED_SEASONAL_KEYS) {
    if (UNSAFE_SETTING_KEYS.has(key) || raw[key] === undefined) continue
    out[key] = raw[key]
  }
  return Object.keys(out).length ? out : null
}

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
    if (key === 'logoLang' && !VALID_SYNCED_LOGO_LANG.has(src[key])) continue
    if (key === 'chineseAnime' && !VALID_SYNCED_CHINESE_ANIME.has(src[key])) continue
    if (key === 'adult' && !VALID_SYNCED_ADULT.has(src[key])) continue
    if (key === 'spoilers' && !VALID_SYNCED_SPOILERS.has(src[key])) continue
    if ((key === 'rssNotify' || key === 'releasesNotify') && !Array.isArray(src[key])) continue
    if (key === 'seasonal') {
      const s = pickSyncedSeasonal(src[key])
      if (s) picked.seasonal = s
      continue
    }
    picked[key] = src[key]
  }
  return picked
}

const HOME_ASIDE_KEY = 'remoteHomeAside'
const FEED_NAMES_KEY = 'remoteFeedNames'
const feedNames = () => cache.getEntry(caches.GENERAL, FEED_NAMES_KEY) || []

/** To be told before a feed gets another name here: one that is not shared as it is now keeps its name on the other devices (ownRows.js). */
export function noteFeedRename (before, index, name) {
  cache.setEntry(caches.GENERAL, FEED_NAMES_KEY, namesAfterRename(before, index, name, parseBaselineSettingsMap() || {}, feedNames()))
}

/** The preferences of this device as the others get them. */
function pickSettingsToSend (src = settings.value) {
  return { ...pickSyncedSettings(src), ...ownRowsToSend(src || {}, cache.getEntry(caches.GENERAL, HOME_ASIDE_KEY) || [], parseBaselineSettingsMap() || {}, feedNames()) }
}

export function syncedSettingsFingerprint (src = settings.value) {
  if (src?.remoteServer?.syncSettings !== true) return ''
  try {
    return JSON.stringify(pickSettingsToSend(src))
  } catch {
    return ''
  }
}

export function getClientDeviceIdentity () {
  let id = ''
  try {
    id = localStorage.getItem('shiro-remote-device-id') || ''
    if (!id) {
      id = `dev-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`
      localStorage.setItem('shiro-remote-device-id', id)
    }
  } catch {
    id = 'dev-shiro'
  }
  const kind = SUPPORTS.isTV ? 'tv' : (SUPPORTS.isAndroid ? 'mobile' : 'desktop')
  const defaultName = kind === 'tv' ? 'Shiro TV' : (kind === 'mobile' ? 'Shiro Phone' : 'Shiro PC')
  const name = String(settings.value?.remoteServer?.deviceName || defaultName).trim().slice(0, 80)
  return { deviceId: id, deviceName: name, deviceKind: kind, streamOnly: Boolean(SUPPORTS.isWebOS) }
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
  let watchCalendar = null
  try {
    watchCalendar = calendarSyncBridge.getSnapshot()
  } catch {}
  let localNotes = null
  try {
    localNotes = getLocalNotesSnapshot()
  } catch {}
  const syncProfileEnabled = settings.value?.remoteServer?.syncProfile !== false
  const syncSettingsEnabled = settings.value?.remoteServer?.syncSettings === true
  // A copy: settings pages change the lists in place, also while this is being sent.
  const syncedSettings = syncSettingsEnabled ? JSON.parse(JSON.stringify(pickSettingsToSend())) : {}
  if (!syncProfileEnabled) {
    return {
      updatedAt: Date.now(),
      settings: syncedSettings,
      localList: null
    }
  }
  return {
    updatedAt: Date.now(),
    settings: syncedSettings,
    localList: localListSnap,
    ...(progressResets ? { progressResets } : {}),
    ...(watchCalendar ? { watchCalendar } : {}),
    ...(localNotes ? { localNotes } : {})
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

let lastSyncedSettingsJson = ''

function getLastSyncedSettingsJson () {
  if (!lastSyncedSettingsJson) {
    try {
      const stored = cache.getEntry(caches.GENERAL, 'remoteSyncedSettingsJson')
      if (typeof stored === 'string' && stored) lastSyncedSettingsJson = stored
    } catch {}
  }
  return lastSyncedSettingsJson
}

function setLastSyncedSettingsJson (json) {
  lastSyncedSettingsJson = typeof json === 'string' ? json : ''
  try { cache.setEntry(caches.GENERAL, 'remoteSyncedSettingsJson', lastSyncedSettingsJson) } catch {}
}

/** @param {object} [sent] the preferences as they were sent: one changed since then is still to be sent */
export function markLocalSyncedSettingsBaseline (sent = pickSettingsToSend()) {
  if (settings.value?.remoteServer?.syncSettings === true && Object.keys(sent || {}).length) {
    setLastSyncedSettingsJson(JSON.stringify(sent))
  }
}

function parseBaselineSettingsMap () {
  const raw = getLastSyncedSettingsJson()
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function getDirtyLocalSettingKeys () {
  const dirty = new Set()
  if (settings.value?.remoteServer?.syncSettings !== true) return dirty
  const baseline = parseBaselineSettingsMap()
  if (!baseline) return dirty
  const current = pickSettingsToSend()
  for (const key of SYNCED_SETTING_KEYS) {
    if (key === 'showTrackPrefs') continue
    if (LATER_SYNCED_KEYS.has(key) && !(key in baseline)) continue
    if (OWN_ROW_LISTS.includes(key) && !(key in baseline) && !current[key]?.length) continue
    if (key === 'seasonal') {
      const curSeasonal = (current.seasonal && typeof current.seasonal === 'object') ? current.seasonal : {}
      const baseSeasonal = (baseline.seasonal && typeof baseline.seasonal === 'object') ? baseline.seasonal : {}
      for (const subKey of SYNCED_SEASONAL_KEYS) {
        if (JSON.stringify(curSeasonal[subKey]) !== JSON.stringify(baseSeasonal[subKey])) {
          dirty.add(`seasonal.${subKey}`)
        }
      }
      continue
    }
    if (JSON.stringify(current[key]) !== JSON.stringify(baseline[key])) {
      dirty.add(key)
    }
  }
  return dirty
}

function hasDirtyLocalSyncedSettings () {
  return getDirtyLocalSettingKeys().size > 0
}

function isLocalProfileDirty () {
  try { return cache.getEntry(caches.GENERAL, 'remoteProfileDirty') === true } catch { return false }
}

let localProfileEdits = 0

export function markLocalProfileDirty (dirty) {
  if (dirty) localProfileEdits++
  try { cache.setEntry(caches.GENERAL, 'remoteProfileDirty', Boolean(dirty)) } catch {}
}

/** A push that failed: tried again with the next poll or connection, as a first sync has no baseline that tells what is unsent. */
const PROFILE_UNSENT_KEY = 'remoteProfileUnsent'

function isProfileUnsent () {
  return cache.getEntry(caches.GENERAL, PROFILE_UNSENT_KEY) === true
}

function markProfileUnsent (isUnsent) {
  if (isUnsent !== isProfileUnsent()) try { cache.setEntry(caches.GENERAL, PROFILE_UNSENT_KEY, isUnsent) } catch {}
}

const PROFILE_SYNC_KEY = 'remoteProfileSync'
const MAX_PROFILE_SERVERS = 20
/** This PC's own host, beside the server it may itself be connected to. */
export const OWN_HOST = 'this-pc'

/**
 * The time of the profile last taken over: of its library per server, of its preferences over all servers. Library entries carry
 * their own times, so an older server's can be merged safely; preferences do not, and an older server's must not replace newer ones.
 * @returns {{ byServer: Record<string, number>, settingsAt: number }}
 */
function readProfileSync () {
  const stored = cache.getEntry(caches.GENERAL, PROFILE_SYNC_KEY)
  if (stored && typeof stored === 'object') return { byServer: { ...(stored.byServer || {}) }, settingsAt: Number(stored.settingsAt) || 0 }
  // Older versions kept one time for all servers and did not say whose: each server's library is merged once more.
  return { byServer: {}, settingsAt: Number(cache.getEntry(caches.GENERAL, 'remoteProfileSyncedAt')) || 0 }
}

function saveProfileSync (serverKey, { libraryAt, settingsAt } = {}) {
  const sync = readProfileSync()
  if (libraryAt !== undefined) {
    delete sync.byServer[serverKey]
    sync.byServer[serverKey] = libraryAt // the last one used stays last
  }
  if (settingsAt !== undefined) sync.settingsAt = settingsAt
  const byServer = Object.fromEntries(Object.entries(sync.byServer).slice(-MAX_PROFILE_SERVERS))
  try { cache.setEntry(caches.GENERAL, PROFILE_SYNC_KEY, { byServer, settingsAt: sync.settingsAt }) } catch {}
}

function configuredServerKey () {
  return normalizeRemoteServerConfig(settings.value?.remoteServer).url
}

/** @param {any} profile @param {{ skipSettings?: boolean, forceApplySettings?: boolean, serverKey?: string }} [opts] `serverKey`: whose profile it is (the configured server's by default) */
export function applyRemoteSyncedProfile (profile, { skipSettings = false, forceApplySettings = false, serverKey = configuredServerKey() } = {}) {
  if (!profile || typeof profile !== 'object') return false
  const syncProfileEnabled = settings.value?.remoteServer?.syncProfile !== false
  const syncSettingsEnabled = settings.value?.remoteServer?.syncSettings === true
  if (!syncProfileEnabled && !syncSettingsEnabled) return false
  const remoteUpdatedAt = Number(profile.updatedAt) || 0
  const lastSync = readProfileSync()
  const takesLibrary = syncProfileEnabled && (forceApplySettings || remoteUpdatedAt > (Number(lastSync.byServer[serverKey]) || 0))
  const takesSettings = syncSettingsEnabled && (forceApplySettings || remoteUpdatedAt > lastSync.settingsAt)
  if (remoteUpdatedAt <= 0 || (!takesLibrary && !takesSettings)) return false
  if (!takesSettings) skipSettings = true
  const dirtyKeys = forceApplySettings ? new Set() : getDirtyLocalSettingKeys()
  let changed = false
  let themeChanged = false
  applyingRemoteProfile = true
  try {
    if (syncSettingsEnabled && profile.settings && typeof profile.settings === 'object') {
      const incoming = pickSyncedSettings(profile.settings)
      const incomingKeys = Object.keys(incoming)
      const baselineMap = parseBaselineSettingsMap()
      const updatedBaseline = baselineMap ? { ...baselineMap } : {}
      let baselineUpdated = false
      if (incomingKeys.length) {
        const cur = settings.value || {}
        const patch = {}
        if (!skipSettings && OWN_ROW_KEYS.some((key) => key in incoming)) {
          const joined = joinOwnRows(cur, incoming, forceApplySettings ? {} : baselineMap || {}, feedNames())
          Object.assign(patch, joined.patch)
          if (joined.aside) cache.setEntry(caches.GENERAL, HOME_ASIDE_KEY, joined.aside)
          cache.setEntry(caches.GENERAL, FEED_NAMES_KEY, joined.names)
        }
        for (const key of incomingKeys) {
          if (OWN_ROW_KEYS.includes(key)) {
            if (skipSettings) continue
            updatedBaseline[key] = incoming[key] // what is more than that here is still to be sent
            baselineUpdated = true
          } else if (key === 'showTrackPrefs') {
            const merged = mergeShowTrackPrefs(cur.showTrackPrefs, incoming.showTrackPrefs)
            if (JSON.stringify(merged) !== JSON.stringify(cur.showTrackPrefs || {})) {
              patch.showTrackPrefs = merged
            }
            updatedBaseline.showTrackPrefs = merged
            baselineUpdated = true
          } else if (skipSettings) {
            continue
          } else if (key === 'seasonal') {
            const curSeasonal = (cur.seasonal && typeof cur.seasonal === 'object') ? cur.seasonal : {}
            const incomingSeasonal = (incoming.seasonal && typeof incoming.seasonal === 'object') ? incoming.seasonal : {}
            const nextSeasonal = { ...curSeasonal }
            const baseSeasonal = (updatedBaseline.seasonal && typeof updatedBaseline.seasonal === 'object') ? { ...updatedBaseline.seasonal } : {}
            let seasonalChanged = false
            for (const subKey of SYNCED_SEASONAL_KEYS) {
              if (incomingSeasonal[subKey] === undefined || dirtyKeys.has(`seasonal.${subKey}`) || keepsLocalList(curSeasonal[subKey], incomingSeasonal[subKey])) continue
              if (JSON.stringify(nextSeasonal[subKey]) !== JSON.stringify(incomingSeasonal[subKey])) {
                nextSeasonal[subKey] = incomingSeasonal[subKey]
                seasonalChanged = true
              }
              baseSeasonal[subKey] = incomingSeasonal[subKey]
              baselineUpdated = true
            }
            if (seasonalChanged) {
              patch.seasonal = nextSeasonal
            }
            if (Object.keys(baseSeasonal).length) {
              updatedBaseline.seasonal = baseSeasonal
            }
          } else if (dirtyKeys.has(key)) {
            continue
          } else {
            if (JSON.stringify(cur[key]) !== JSON.stringify(incoming[key])) {
              patch[key] = incoming[key]
              if (key === 'presetTheme') themeChanged = true
            }
            updatedBaseline[key] = incoming[key]
            baselineUpdated = true
          }
        }
        if (Object.keys(patch).length) {
          settings.update((s) => ({ ...s, ...patch }))
          changed = true
        }
      }
      if (!skipSettings && dirtyKeys.size === 0) {
        setLastSyncedSettingsJson(JSON.stringify({ ...pickSettingsToSend(), ...Object.fromEntries(OWN_ROW_KEYS.filter((key) => key in incoming).map((key) => [key, incoming[key]])) }))
      } else if (!skipSettings && baselineMap && baselineUpdated) {
        // Persist adopted remote keys in the local baseline even when other local keys remain dirty,
        // so if the follow-up push fails, those adopted remote values will not look like local edits on reconnect.
        setLastSyncedSettingsJson(JSON.stringify(updatedBaseline))
      }
    }
    if (takesLibrary && profile.localList && typeof profile.localList === 'object') {
      try {
        if (localList.merge(profile.localList)) changed = true
      } catch {}
    }
    if (takesLibrary && profile.progressResets && typeof profile.progressResets === 'object') {
      // Only resets new to this device: the calendar forgets what was seen without looking at the time.
      let newResets = {}
      try {
        const known = getAnimeProgressResets()
        newResets = Object.fromEntries(Object.entries(profile.progressResets).filter(([id, at]) => Number(at) > (Number(known[id]) || 0)))
        if (mergeRemoteAnimeProgressResets(newResets) > 0) changed = true
      } catch {}
      try {
        calendarSyncBridge.clearSeenRatios(newResets)
      } catch {}
    }
    if (takesLibrary && profile.watchCalendar && typeof profile.watchCalendar === 'object') {
      try {
        if (calendarSyncBridge.applyRemote(profile.watchCalendar)) changed = true
      } catch {}
    }
    if (takesLibrary && profile.localNotes && typeof profile.localNotes === 'object') {
      try {
        if (applyRemoteLocalNotes(profile.localNotes)) changed = true
      } catch {}
    }
  } finally {
    applyingRemoteProfile = false
  }
  if (themeChanged && typeof document !== 'undefined') {
    import('@/modules/themes.js').then(({ setStyle }) => setStyle()).catch(() => {})
  }
  saveProfileSync(serverKey, {
    ...(takesLibrary ? { libraryAt: remoteUpdatedAt } : {}),
    ...(takesSettings ? { settingsAt: remoteUpdatedAt } : {})
  })
  return changed
}

/**
 * Sync library state (offline watchlist, notes, deletions, progress resets) with `/remote/v1/profile`.
 * App settings are never pushed or overwritten across devices.
 * @param {{ push?: boolean }} [opts]
 */
export async function syncRemoteProfile ({ push = false } = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !isShiroCompanionMode(cfg.mode)) return { ok: false }
  if (cfg.syncProfile === false && cfg.syncSettings !== true) return { ok: false, isOff: true }
  const serverKey = cfg.url
  try {
    if (push) {
      // Pull and merge server library state first so a fresh or stale device never overwrites newer entries/deletes,
      // while preserving newly edited local synced settings instead of reverting them to older server values.
      // Not read, nothing is sent: all preferences go out together and the server takes them for newer than its own.
      const { data: current } = await fetchRemoteJson(cfg, '/remote/v1/profile', { token: cfg.token, timeoutMs: 7_000 })
      if (!current) throw new Error('Could not read the library from the server. Try again in a moment.')
      if (current.profile?.updatedAt) {
        // Per-key merge preserves any keys edited locally while adopting remote changes to other keys.
        applyRemoteSyncedProfile(current.profile, { skipSettings: false, serverKey })
      }
      const profile = buildLocalSyncedProfile()
      const editsSent = localProfileEdits
      const { data } = await fetchRemoteJson(cfg, '/remote/v1/profile', {
        method: 'POST',
        token: cfg.token,
        body: { profile },
        timeoutMs: 7_000
      })
      markProfileUnsent(false)
      if (data?.applied === false) {
        if (data?.profile?.updatedAt) applyRemoteSyncedProfile(data.profile, { skipSettings: false, serverKey })
        return { ok: false, applied: false, error: 'Server has a newer library snapshot', profile: data?.profile }
      }
      // The answer is the merged library: it can hold entries the pull above did not get.
      if (data?.profile?.updatedAt) applyRemoteSyncedProfile(data.profile, { skipSettings: true, serverKey })
      markLocalSyncedSettingsBaseline(profile.settings)
      if (cfg.syncProfile !== false) {
        if (localProfileEdits === editsSent) markLocalProfileDirty(false)
        try { calendarSyncBridge.markSynced?.(profile.watchCalendar) } catch {}
      }
      const ackUpdatedAt = Number(data?.profile?.updatedAt) || profile.updatedAt
      saveProfileSync(serverKey, {
        ...(cfg.syncProfile !== false ? { libraryAt: ackUpdatedAt } : {}),
        ...(cfg.syncSettings === true ? { settingsAt: ackUpdatedAt } : {})
      })
      return { ok: true, applied: true, profile: data?.profile }
    }
    const { data } = await fetchRemoteJson(cfg, '/remote/v1/profile', { token: cfg.token, timeoutMs: 7_000 })
    if (data?.profile?.updatedAt) {
      applyRemoteSyncedProfile(data.profile, { serverKey })
    }
    if (isProfileUnsent() || (cfg.syncSettings === true && hasDirtyLocalSyncedSettings()) || (cfg.syncProfile !== false && isLocalProfileDirty())) {
      return await syncRemoteProfile({ push: true })
    }
    return { ok: true, profile: data?.profile }
  } catch (err) {
    debug('syncRemoteProfile failed:', err?.message || err)
    if (push) markProfileUnsent(true)
    return { ok: false, error: friendlyRemoteError(err, 'Shiro PC') }
  }
}

export async function retryUnsentProfile () {
  return isProfileUnsent() ? syncRemoteProfile({ push: true }) : { ok: true }
}

/**
 * Pull AniList / MyAnimeList OAuth accounts from a paired Shiro PC (`GET /remote/v1/accounts`).
 * Used on Android TV so OAuth sign-in happens strictly via PC pairing without opening a browser on the TV.
 * @param {{ autoReload?: boolean }} [opts]
 */
function friendlyRemoteError (err, serverLabel = 'the server') {
  // A 403 that says why is about what was asked for, not about the key.
  if (err?.status === 401 || (err?.status === 403 && !err.data?.error)) return 'Access key was refused by the server.'
  const raw = String(err?.message || err || '').trim()
  if (err?.name === 'AbortError' || /abort|timeout|timed out/i.test(raw)) {
    return `Could not reach ${serverLabel} (timed out).`
  }
  if (!raw || /fetch failed|failed to fetch|networkerror|econnrefused|enotfound|ehostunreach|enetunreach|econnreset|err_connection|socket/i.test(raw)) {
    return `Could not reach ${serverLabel}. Check the address and that it is running.`
  }
  return raw
}

export async function syncRemoteAccounts ({ autoReload = false } = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !isShiroCompanionMode(cfg.mode)) {
    return { ok: false, error: 'Pair this TV with Shiro PC first.' }
  }
  try {
    const { data } = await fetchRemoteJson(cfg, '/remote/v1/accounts', { token: cfg.token, timeoutMs: 15_000 })
    if (!data?.ok) {
      return { ok: false, error: data?.error || 'Could not sync accounts from Shiro PC.' }
    }
    const { applyRemoteAccountsSnapshot } = await import('@/modules/settings.js')
    if (typeof applyRemoteAccountsSnapshot !== 'function') {
      return { ok: false, error: 'Account sync is unavailable in this environment.' }
    }
    const applied = await applyRemoteAccountsSnapshot(data.accounts)
    if (!applied.ok) return applied
    if (applied.changed && autoReload) {
      try {
        if (typeof sessionStorage !== 'undefined' && settings.value?.remoteServer) {
          sessionStorage.setItem('shiro:remoteServerCarryover', JSON.stringify({
            remoteServer: settings.value.remoteServer,
            savedAt: Date.now()
          }))
        }
      } catch {}
      try { await cache.flush?.() } catch {}
      if (typeof location !== 'undefined') {
        setTimeout(() => { try { location.reload() } catch {} }, 400)
      }
    }
    return applied
  } catch (err) {
    debug('syncRemoteAccounts failed:', err?.message || err)
    return { ok: false, error: friendlyRemoteError(err, 'Shiro PC') }
  }
}

const RENEWED_SIGN_IN_KEY = 'shiro-renewed-sign-in'

/** The accounts whose sign-in was renewed here and is still to be brought to the PC. @returns {string[]} */
function renewedSignIns () {
  try { return (localStorage.getItem(RENEWED_SIGN_IN_KEY) || '').split(' ').filter(Boolean) } catch { return [] }
}

/** @param {string} key @param {boolean} isWaiting */
function noteRenewed (key, isWaiting) {
  const keys = [...renewedSignIns().filter((one) => one !== key), ...(isWaiting ? [key] : [])]
  try { localStorage.setItem(RENEWED_SIGN_IN_KEY, keys.join(' ')) } catch {}
}

/** Only a TV has its sign-ins from the PC, and only a TV reads them there. */
function signInServer () {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  return SUPPORTS.isTV && remoteServerConfigured(cfg) && isShiroCompanionMode(cfg.mode) ? cfg : null
}

signInNews.askNewer = async (profile) => {
  const cfg = signInServer()
  if (!cfg) return null
  const { data } = await fetchRemoteJson(cfg, '/remote/v1/accounts', { token: cfg.token, timeoutMs: 8_000 })
  return [data?.accounts?.malToken, ...(data?.accounts?.profiles || [])].find((one) => one && getProfileKey(one) === getProfileKey(profile) && isNewerSignIn(one, profile)) || null
}

signInNews.onRenewed((profile) => {
  if (!profile || !SUPPORTS.isTV) return
  noteRenewed(getProfileKey(profile), true)
  exchangeSignIns().catch(() => {})
})

/** The PC gets each sign-in this TV renewed (an older Shiro there does not take it: it is offered again), and one refused here is asked for there. */
export async function exchangeSignIns () {
  const cfg = signInServer()
  if (!cfg) return
  const keptAs = (key) => signInNews.kept().find((one) => getProfileKey(one) === key)
  for (const key of renewedSignIns()) {
    const account = keptAs(key)
    if (!account || account.reauth) continue
    try {
      const { data } = await fetchRemoteJson(cfg, '/remote/v1/accounts', { method: 'POST', token: cfg.token, body: { account }, timeoutMs: 15_000 })
      if (data?.ok && keptAs(key)?.refresh === account.refresh) noteRenewed(key, false)
    } catch (err) {
      debug('The renewed sign-in could not be brought to the PC yet:', err?.message || err)
    }
  }
  for (const own of signInNews.kept().filter((one) => one.reauth)) {
    const newer = await signInNews.askNewer(own)
    if (newer) await signInNews.take(newer)
  }
}

/**
 * Delete a saved episode from the connected remote server (`DELETE /remote/v1/library/:id`).
 * Requires `allowRemoteDelete` enabled on the host.
 */
export async function deleteRemoteEpisode (episodeId) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !isShiroCompanionMode(cfg.mode) || !episodeId) return { ok: false, error: 'Not connected' }
  try {
    await fetchRemoteJson(cfg, `/remote/v1/library/${encodeURIComponent(episodeId)}`, {
      method: 'DELETE',
      token: cfg.token,
      timeoutMs: 15_000
    })
    remoteLibraryEpisodes.update((list) => (list || []).filter((e) => e.id !== episodeId))
    toast.success('Deleted from remote server')
    return { ok: true }
  } catch (err) {
    const msg = friendlyRemoteError(err)
    if (err?.status === 403) remoteServerState.update((s) => ({ ...s, capabilities: { ...s.capabilities, delete: false } })) // switched off since we connected
    toast.error('Could not delete remote episode', { description: msg })
    return { ok: false, error: msg }
  }
}

export async function controlRemoteDownload (hash, action) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !isShiroCompanionMode(cfg.mode) || !hash || !['pause', 'resume', 'cancel'].includes(action)) {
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
    return { ok: false, error: friendlyRemoteError(err) }
  }
}

export async function uploadScreenshotToRemote ({ bytes, filename = '' } = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !isShiroCompanionMode(cfg.mode)) return { ok: false, error: 'Not connected to a Shiro PC' }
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
    return { ok: false, error: friendlyRemoteError(err, 'Shiro PC') }
  }
}

export async function refreshRemoteDevices () {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (remoteServerConfigured(cfg) && isShiroCompanionMode(cfg.mode)) {
    try {
      const { data } = await fetchRemoteJson(cfg, '/remote/v1/devices', { token: cfg.token, timeoutMs: 6_000 })
      const list = Array.isArray(data?.devices) ? data.devices : []
      remoteConnectedDevices.set(list)
      if (data?.handoff) takeRemoteHandoff(data.handoff)
      return list
    } catch {}
  }
  return remoteConnectedDevices.value || []
}

/** What another device plays, for "Continue here". What this one plays itself changes nothing. */
export function takeRemoteHandoff (handoff) {
  if (handoff && (!sharesWatchProgress() || handoff.deviceId === getClientDeviceIdentity().deviceId)) return
  remoteHandoffState.set(handoff || null)
}

/**
 * Publish this device's current playback state so another paired device (TV / phone / PC)
 * can offer a 1-tap "Continue here" Live Handoff banner. A PC that shares and is not itself connected to another one tells its own host.
 * `isAsked`: the viewer hands this playback over by hand, which the sync switch does not stop.
 */
export async function publishPlaybackHandoff ({ mediaId, episode, title = '', remoteEpisodeId = '', currentTime = 0, duration = 0, paused = false, isAsked = false } = {}) {
  if (!isAsked && !sharesWatchProgress()) return { ok: false }
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  const isClient = remoteServerConfigured(cfg) && isShiroCompanionMode(cfg.mode)
  if (!isClient && !(REMOTE_HOST.supported && typeof REMOTE_HOST.sendCast === 'function')) return { ok: false }
  const ident = getClientDeviceIdentity()
  const body = {
    mediaId,
    episode,
    title,
    ...(remoteEpisodeId ? { remoteEpisodeId } : {}),
    currentTime: Math.max(0, Number(currentTime) || 0),
    duration: Math.max(0, Number(duration) || 0),
    paused: Boolean(paused),
    deviceId: ident.deviceId,
    deviceName: ident.deviceName,
    deviceKind: ident.deviceKind
  }
  try {
    if (!isClient) return (await REMOTE_HOST.sendCast({ command: 'handoff', payload: body })) || { ok: false }
    const { data } = await fetchRemoteJson(cfg, '/remote/v1/handoff', {
      method: 'POST',
      token: cfg.token,
      body,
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
  if (remoteServerConfigured(cfg) && isShiroCompanionMode(cfg.mode)) {
    try {
      const { data } = await fetchRemoteJson(cfg, '/remote/v1/cast', {
        method: 'POST',
        token: cfg.token,
        body,
        timeoutMs: 12_000
      })
      return data
    } catch (err) {
      return { ok: false, error: friendlyRemoteError(err) }
    }
  }
  if (REMOTE_HOST.supported && typeof REMOTE_HOST.sendCast === 'function') {
    return REMOTE_HOST.sendCast(body)
  }
  return { ok: false, error: 'No remote server or TV host active' }
}

/**
 * Create a short-lived QR companion drop session on the paired Shiro PC Remote Host
 * so a phone or PC browser can upload custom subtitles, paste text, or send keys/files to this TV.
 */
export async function createRemoteDropSession ({
  mode = 'subtitle',
  episodeId = '',
  episodeLabel = '',
  supportsFontImport = false
} = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !isShiroCompanionMode(cfg.mode)) {
    return { ok: false, error: 'Pair with Shiro PC in Settings > Client first.' }
  }
  const ident = getClientDeviceIdentity()
  try {
    const { data } = await fetchRemoteJson(cfg, '/remote/v1/drop/sessions', {
      method: 'POST',
      token: cfg.token,
      body: {
        targetDeviceId: ident.deviceId,
        deviceName: ident.deviceName,
        deviceKind: ident.deviceKind,
        mode: mode === 'all' ? 'all' : 'subtitle',
        ...(episodeId ? { episodeId } : {}),
        ...(episodeLabel ? { episodeLabel } : {}),
        supportsFontImport: Boolean(supportsFontImport)
      },
      timeoutMs: 7_000
    })
    return data || { ok: false, error: 'Could not create drop session' }
  } catch (err) {
    return { ok: false, error: friendlyRemoteError(err, 'Shiro PC') }
  }
}

/**
 * Revoke an active QR companion drop session when the TV modal closes.
 */
export async function closeRemoteDropSession (dropToken) {
  const tok = String(dropToken || '').trim()
  if (!tok) return { ok: true }
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !isShiroCompanionMode(cfg.mode)) return { ok: false }
  try {
    await fetchRemoteJson(cfg, `/remote/v1/drop/sessions/${encodeURIComponent(tok)}`, {
      method: 'DELETE',
      token: cfg.token,
      timeoutMs: 4_000
    })
    return { ok: true }
  } catch {
    return { ok: false }
  }
}

function decodeBase64ToUint8Array (b64) {
  const bin = atob(String(b64 || ''))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/**
 * Proxy an online-subtitle HTTP GET through the paired Shiro PC Remote Host (`/remote/v1/subtitles/fetch`).
 * Avoids browser CORS blocks on LG webOS TV and standalone WebViews for allowlisted subtitle hosts.
 */
export async function proxyRemoteSubtitleFetch (url, init = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !isShiroCompanionMode(cfg.mode)) {
    throw new Error('No paired Shiro PC host available for subtitle proxy')
  }
  const { data } = await fetchRemoteJson(cfg, '/remote/v1/subtitles/fetch', {
    method: 'POST',
    token: cfg.token,
    body: {
      url: String(url || ''),
      headers: init?.headers && typeof init.headers === 'object' ? init.headers : {}
    },
    timeoutMs: 18_000
  })
  if (!data || typeof data.bodyBase64 !== 'string') {
    throw new Error(data?.error || 'Subtitle proxy returned empty response')
  }
  const rawStatus = Number(data.status)
  const status = rawStatus >= 200 && rawStatus <= 599 ? rawStatus : 200
  const nullBody = status === 204 || status === 205 || status === 304
  const bytes = nullBody ? null : decodeBase64ToUint8Array(data.bodyBase64)
  return new Response(bytes, {
    status,
    statusText: data.statusText || '',
    headers: { 'content-type': data.contentType || 'application/octet-stream' }
  })
}

/**
 * Run PC-side `alass` / `ffsubsync` subtitle auto-sync for an episode currently streamed from Shiro PC.
 */
export async function syncRemoteEpisodeSubtitle (episodeId, { subtitleContent = '', subtitleName = 'Subtitle.ass' } = {}) {
  const epId = String(episodeId || '').trim()
  if (!epId) return { ok: false, error: 'Missing remote episode ID' }
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !isShiroCompanionMode(cfg.mode)) {
    return { ok: false, error: 'Remote subtitle auto-sync requires a paired Shiro PC host.' }
  }
  try {
    const { data } = await fetchRemoteJson(cfg, `/remote/v1/stream/${encodeURIComponent(epId)}/sync-subtitle`, {
      method: 'POST',
      token: cfg.token,
      body: { subtitleContent, subtitleName },
      timeoutMs: 95_000
    })
    return data || { ok: false, error: 'Subtitle auto-sync failed' }
  } catch (err) {
    return { ok: false, error: friendlyRemoteError(err, 'Shiro PC') }
  }
}

function handleSseEvent (eventName, rawData, baseUrl = '', serverKey = configuredServerKey()) {
  let data = null
  try { data = rawData ? JSON.parse(rawData) : null } catch { return }
  if (eventName === 'connected' || eventName === 'devices') {
    if (Array.isArray(data?.devices)) remoteConnectedDevices.set(data.devices)
    if (eventName === 'connected' && (data?.localIndex !== undefined || data?.serverKind === 'anime-release-index')) {
      updateRemoteHostIndexUrl(data?.localIndex, baseUrl, data?.serverKind || '')
    }
    return
  }
  if (eventName === 'localIndex') {
    updateRemoteHostIndexUrl(data?.localIndex, baseUrl, data?.serverKind || '')
    return
  }
  if (eventName === 'library') {
    if (Array.isArray(data?.activeDownloads)) remoteActiveDownloads.set(data.activeDownloads)
    if (data?.deletedId) {
      remoteLibraryEpisodes.update((list) => (list || []).filter((e) => e.id !== data.deletedId))
    }
    if (data?.episodesChanged !== false || data?.deletedId) {
      refreshRemoteLibrary({ quiet: true }).catch(() => {})
    }
    return
  }
  if (eventName === 'progress') {
    if (sharesWatchProgress() && Array.isArray(data?.entries) && data.entries.length) {
      mergeRemoteAnimeProgress(data.entries)
    }
    return
  }
  if (eventName === 'profile') {
    const rs = settings.value?.remoteServer
    if (data?.profile && (rs?.syncProfile !== false || rs?.syncSettings === true)) {
      applyRemoteSyncedProfile(data.profile, { serverKey })
      if (hasDirtyLocalSyncedSettings()) syncRemoteProfile({ push: true }).catch(() => {})
    }
    return
  }
  if (eventName === 'handoff') {
    takeRemoteHandoff(data?.handoff)
    return
  }
  if (eventName === 'cast' && data?.command) {
    for (const fn of castListeners) {
      try { fn(data) } catch {}
    }
  }
}

let nativeSseOffEvent = null
let nativeSseOffState = null
let nativeSseSessionId = ''
let nativeSseSeq = 0

function disconnectRemoteEvents () {
  sseActiveKey = ''
  nativeSseSessionId = ''
  if (sseReconnectTimer) { clearTimeout(sseReconnectTimer); sseReconnectTimer = null }
  if (sseAbort) { try { sseAbort.abort() } catch {}; sseAbort = null }
  if (nativeSseOffEvent) { try { nativeSseOffEvent() } catch {}; nativeSseOffEvent = null }
  if (nativeSseOffState) { try { nativeSseOffState() } catch {}; nativeSseOffState = null }
  if (SUPPORTS.isAndroid && typeof ANDROID.stopRemoteEvents === 'function') {
    ANDROID.stopRemoteEvents().catch(() => {})
  }
  remoteEventsConnected.set(false)
  remoteConnectedDevices.set([])
}

function connectRemoteEvents (cfg) {
  const access = evaluateRemoteNetworkAccess(cfg, remoteNetworkTransport.value)
  if (access.away) {
    disconnectRemoteEvents()
    setRemoteServerAway(cfg, access)
    return
  }
  const key = `${cfg.url}|${cfg.fallbackUrl || ''}|${cfg.token}`
  if (sseActiveKey === key && (sseAbort || nativeSseSessionId)) return
  disconnectRemoteEvents()
  sseActiveKey = key
  sseBackoffMs = 1500
  let attemptIdx = 0

  const useNativeAndroidSse = Boolean(
    SUPPORTS.isAndroid &&
    typeof ANDROID.startRemoteEvents === 'function' &&
    typeof ANDROID.onRemoteSseEvent === 'function' &&
    typeof ANDROID.onRemoteSseState === 'function'
  )

  if (useNativeAndroidSse) {
    const startNativeLoop = async () => {
      if (sseActiveKey !== key) return
      const ordered = getCandidateUrls(cfg)
      if (!ordered.length) {
        const curAccess = evaluateRemoteNetworkAccess(cfg, remoteNetworkTransport.value)
        disconnectRemoteEvents()
        if (curAccess.away) setRemoteServerAway(cfg, curAccess)
        return
      }
      const targetBase = ordered[attemptIdx % ordered.length]
      const isReconnect = attemptIdx > 0
      attemptIdx++
      const ident = getClientDeviceIdentity()
      const qs = new URLSearchParams({
        deviceId: ident.deviceId,
        deviceName: ident.deviceName,
        deviceKind: ident.deviceKind
      })
      const sessionId = `sse-${++nativeSseSeq}-${Date.now()}`
      nativeSseSessionId = sessionId
      if (nativeSseOffEvent) { try { nativeSseOffEvent() } catch {}; nativeSseOffEvent = null }
      if (nativeSseOffState) { try { nativeSseOffState() } catch {}; nativeSseOffState = null }

      let closed = false
      const scheduleReconnect = () => {
        if (closed || sseActiveKey !== key || nativeSseSessionId !== sessionId) return
        closed = true
        remoteEventsConnected.set(false)
        const wait = sseBackoffMs
        sseBackoffMs = Math.min(30_000, Math.round(sseBackoffMs * 1.8))
        sseReconnectTimer = setTimeout(() => {
          sseReconnectTimer = null
          startNativeLoop()
        }, wait)
        sseReconnectTimer.unref?.()
      }

      nativeSseOffEvent = ANDROID.onRemoteSseEvent((ev) => {
        if (!ev || ev.sessionId !== sessionId || sseActiveKey !== key) return
        handleSseEvent(ev.event || 'message', ev.data || '', targetBase, cfg.url)
      })
      nativeSseOffState = ANDROID.onRemoteSseState((ev) => {
        if (!ev || ev.sessionId !== sessionId || sseActiveKey !== key) return
        if (ev.state === 'open') {
          markActiveBaseUrl(cfg, targetBase)
          remoteEventsConnected.set(true)
          sseBackoffMs = 1500
          replayOfflineProgressQueue().catch(() => {})
          if (isReconnect) {
            refreshRemoteLibrary({ quiet: true }).catch(() => {})
            syncRemoteProgress().catch(() => {})
            if (settings.value?.remoteServer?.syncProfile !== false || settings.value?.remoteServer?.syncSettings === true) {
              syncRemoteProfile({ push: false }).catch(() => {})
            }
          }
          return
        }
        if (ev.state === 'auth_error') {
          closed = true
          remoteEventsConnected.set(false)
          remoteServerState.update((s) => ({ ...s, status: 'error', error: 'Access key was refused by the server.' }))
          return
        }
        if (ev.state === 'closed') {
          debug('Native Android SSE disconnected:', ev.error || 'closed')
          scheduleReconnect()
        }
      })

      try {
        const res = await ANDROID.startRemoteEvents({
          url: `${targetBase}/remote/v1/events?${qs.toString()}`,
          token: cfg.token,
          sessionId
        })
        if (!res?.ok) scheduleReconnect()
      } catch (err) {
        debug('Native Android SSE start failed:', err?.message || err)
        scheduleReconnect()
      }
    }
    startNativeLoop()
    return
  }

  const startLoop = async () => {
    if (sseActiveKey !== key) return
    const ordered = getCandidateUrls(cfg)
    if (!ordered.length) {
      const curAccess = evaluateRemoteNetworkAccess(cfg, remoteNetworkTransport.value)
      disconnectRemoteEvents()
      if (curAccess.away) setRemoteServerAway(cfg, curAccess)
      return
    }
    const targetBase = ordered[attemptIdx % ordered.length]
    attemptIdx++
    const controller = new AbortController()
    sseAbort = controller
    const ident = getClientDeviceIdentity()
    const qs = new URLSearchParams({
      deviceId: ident.deviceId,
      deviceName: ident.deviceName,
      deviceKind: ident.deviceKind,
      ...(ident.streamOnly ? { streamOnly: '1' } : {})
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
        remoteServerState.update((s) => ({ ...s, status: 'error', error: 'Access key was refused by the server.' }))
        throw new Error(`SSE HTTP ${res.status}`)
      }
      if (!res.ok || !res.body) throw new Error(`SSE HTTP ${res.status}`)
      if (!/event-stream/i.test(res.headers.get('content-type') || '')) throw notShiroAnswer()
      markActiveBaseUrl(cfg, targetBase)
      const isReconnect = attemptIdx > 1
      remoteEventsConnected.set(true)
      sseBackoffMs = 1500
      // Replay any offline watch progress accumulated while disconnected (e.g. phone in airplane mode).
      replayOfflineProgressQueue().catch(() => {})
      if (isReconnect) {
        refreshRemoteLibrary({ quiet: true }).catch(() => {})
        syncRemoteProgress().catch(() => {})
        if (settings.value?.remoteServer?.syncProfile !== false || settings.value?.remoteServer?.syncSettings === true) {
          syncRemoteProfile({ push: false }).catch(() => {})
        }
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      const MAX_SSE_BUFFER = 10 * 1024 * 1024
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
          if (dataLines.length) handleSseEvent(eventName, dataLines.join('\n'), targetBase, cfg.url)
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
 * and merge them into local `animeEpisodeProgress` using last-write-wins. With the sync switch off only the position of an episode
 * being played from the server itself is asked for.
 * @param {{ mediaId?: number, episode?: number }} [filter]
 */
export async function syncRemoteProgress (filter = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !isShiroCompanionMode(cfg.mode)) return { ok: false, merged: 0 }
  const isOfStream = Boolean(filter.mediaId && filter.episode != null && (activePlayerFiles.value || []).some((f) => f?.remoteEpisodeId))
  if (!sharesWatchProgress() && !isOfStream) return { ok: false, merged: 0 }
  const params = new URLSearchParams()
  if (filter.mediaId) params.set('mediaId', String(filter.mediaId))
  if (filter.episode != null) params.set('episode', String(filter.episode))
  if (!filter.mediaId && lastProgressSyncAt > 0) params.set('since', String(lastProgressSyncAt))
  const qs = params.toString()
  const timeoutMs = Number(filter.timeoutMs) > 0 ? Number(filter.timeoutMs) : 6_000
  try {
    const { data } = await fetchRemoteJson(cfg, `/remote/v1/progress${qs ? `?${qs}` : ''}`, {
      token: cfg.token,
      timeoutMs
    })
    if (!sharesWatchProgress() && !isOfStream) return { ok: false, merged: 0 } // switched off meanwhile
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
  if (!sharesWatchProgress()) return holdProgressSince(entry.updatedAt)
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
/** When the first position was saved that the switched-off sync held back: everything since then is sent once it is on again. */
const HELD_PROGRESS_KEY = 'remoteProgressHeldSince'

function heldProgressSince () {
  return Number(cache.getEntry(caches.GENERAL, HELD_PROGRESS_KEY)) || 0
}

function holdProgressSince (at) {
  if (!heldProgressSince()) try { cache.setEntry(caches.GENERAL, HELD_PROGRESS_KEY, at) } catch {}
}

/** Without what came from unpaired devices nearby: sent on, it would count as this viewer's own. */
function heldProgress () {
  const since = heldProgressSince()
  if (!since) return []
  return getAllAnimeProgress()
    .filter((e) => Number(e?.updatedAt) >= since && !e.unauthenticatedLan && !e.estimatedDuration)
    .map(sanitizeProgressEntry).filter(Boolean)
}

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
  if (!sharesWatchProgress()) return { ok: false, replayed: 0 }
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !isShiroCompanionMode(cfg.mode)) return { ok: false, replayed: 0 }
  let stored = []
  try {
    const raw = cache.getEntry(caches.GENERAL, OFFLINE_PROGRESS_QUEUE_KEY)
    if (Array.isArray(raw)) stored = raw.map(sanitizeProgressEntry).filter(Boolean)
    stored.push(...heldProgress())
  } catch {}
  if (!stored.length) return { ok: true, replayed: 0 }
  replayingOfflineQueue = true
  const startedAt = Date.now()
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
      if (heldProgressSince()) cache.setEntry(caches.GENERAL, HELD_PROGRESS_KEY, sharesWatchProgress() ? 0 : startedAt)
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
  if (!remoteServerConfigured(cfg) || !isShiroCompanionMode(cfg.mode) || !sharesWatchProgress()) {
    if (isShiroCompanionMode(cfg.mode)) persistOfflineProgressQueue([...pendingProgress.values()])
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

/** The sync switch was turned on again: what was watched and changed meanwhile goes both ways, the newest wins. */
export async function resumeProgressSharing () {
  await replayOfflineProgressQueue()
  await syncRemoteProgress()
  await syncRemoteProfile({ push: false })
  await refreshRemoteDevices()
}

/**
 * Discover Shiro PC Remote Hosts on the local Wi-Fi/LAN via native UDP broadcast (Android/Desktop)
 * plus a quick localhost probe when testing on the same machine.
 * @returns {Promise<Array<{ serverName: string, serverKind: string, port: number, url: string, tailscaleUrl?: string }>>}
 */
export async function discoverRemoteServers () {
  const found = new Map()
  const addHost = (item) => {
    const url = normalizeServerUrl(item?.url)
    if (!url) return
    found.set(url, {
      serverName: String(item.serverName || 'Shiro PC'),
      serverKind: String(item.serverKind || 'shiro-pc'),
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
        serverKind: localProbe.serverKind || 'shiro-pc',
        port: 8789,
        url: 'http://127.0.0.1:8789'
      })
    }
  }
  return [...found.values()]
}

/**
 * Wake the configured Shiro PC:
 * 1) Sends a local LAN Wake-on-LAN UDP magic packet (works immediately on home Wi-Fi).
 * 2) If a Remote Wake URL / Webhook is configured (e.g. Shiro TV Tailscale relay, UpSnap,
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
      const data = new TextEncoder().encode(`shiro-wol-relay-v1:${clean}`)
      const buf = await globalThis.crypto.subtle.digest('SHA-256', data)
      const hex = Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
      return `wol-${hex}`
    }
  } catch {}
  return ''
}

function isShiroWolRelayUrl (rawUrl) {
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
 * 2. If a Remote Wake URL is configured (e.g. a Shiro Android TV WoL relay over Tailscale,
 *    Home Assistant, or Shelly smart plug), triggers that URL too so waking works away from home.
 * @param {string} [macOverride]
 * @param {string} [wakeUrlOverride]
 */
export async function wakeRemotePc (macOverride = '', wakeUrlOverride = '') {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  const mac = normalizeMacAddress(macOverride || cfg.mac)
  const wakeUrl = normalizeWakeUrl(wakeUrlOverride || cfg.wakeUrl)
  if (!mac && !wakeUrl) {
    return { ok: false, error: 'Enter a Wake-on-LAN device address or a Remote Wake address first.' }
  }

  const net = await refreshRemoteNetworkTransport()
  const access = evaluateRemoteNetworkAccess({ ...cfg, mac, wakeUrl }, net)
  if (!access.canLocalWol && !access.canRemoteWake) {
    return {
      ok: false,
      away: access.onCellularOnly,
      error: wakeUrl
        ? 'Connect to home Wi-Fi or turn on Tailscale to wake your PC.'
        : 'Wake-on-LAN only works on home Wi-Fi. Connect to Wi-Fi or add a Remote Wake address.'
    }
  }

  let localSent = false
  let remoteSent = false
  let lastError = ''

  if (mac && access.canLocalWol) {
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

  if (wakeUrl && access.canRemoteWake) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 7_000)
    try {
      const headers = { 'content-type': 'application/json' }
      // Never send the PC's master API token to any wakeUrl; only send the domain-separated
      // derived WoL relay token when talking to a local/Tailscale Shiro `/wake` relay.
      if (cfg.token && isShiroWolRelayUrl(wakeUrl)) {
        const relayTok = await deriveWolRelayToken(cfg.token)
        if (relayTok) headers.authorization = `Bearer ${relayTok}`
      }
      const wakeBody = JSON.stringify({ ...(mac ? { mac } : {}), source: 'shiro' })
      const capHttp = (SUPPORTS.isAndroid && typeof window !== 'undefined' && window.Capacitor?.Plugins?.CapacitorHttp) || null
      let status = 0
      let answer = ''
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
        answer = typeof capRes?.data === 'string' ? capRes.data : JSON.stringify(capRes?.data ?? '')
      } else {
        const res = await fetch(wakeUrl, {
          method: 'POST',
          headers,
          body: wakeBody,
          signal: controller.signal
        })
        if (!res || typeof res.status !== 'number') {
          throw new Error(res?.message || 'Device is offline.')
        }
        status = res.status
        answer = await res.text?.().catch(() => '') || ''
      }
      if (status >= 200 && status < 300 && isShiroWolRelayUrl(wakeUrl) && /"ok"\s*:\s*false/.test(answer)) {
        lastError = 'The wake signal could not be sent from the other device.' // a TV with an older Shiro says so with a success
      } else if (status >= 200 && status < 300) {
        remoteSent = true
      } else if (status === 405) {
        // Some smart-plug / simple webhooks expect GET instead of POST.
        let getStatus = 0
        if (capHttp && typeof capHttp.request === 'function') {
          const capGet = await Promise.race([
            capHttp.request({
              url: wakeUrl,
              method: 'GET',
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
          getStatus = Number(capGet?.status) || 0
        } else {
          const getRes = await fetch(wakeUrl, { method: 'GET', signal: controller.signal })
          if (!getRes || typeof getRes.status !== 'number') {
            throw new Error(getRes?.message || 'Device is offline.')
          }
          getStatus = getRes.status
        }
        if (getStatus >= 200 && getStatus < 300) remoteSent = true
        else lastError = 'Remote wake server refused the request.'
      } else {
        lastError = 'Remote wake server refused the request.'
      }
    } catch (err) {
      lastError = friendlyRemoteError(err, 'the Remote Wake address')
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
 * Handle a `shiro://pair?url=...&code=...` URI (from QR code scan or clipboard paste).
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
        : `Pair Shiro with ${targetHost}${fallbackNote}? Only confirm if this is your own Shiro PC or trusted server.`,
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
      let isJson = true
      if (typeof rawData === 'string') {
        try { data = rawData.trim() ? JSON.parse(rawData) : null } catch { isJson = false }
      } else if (rawData && typeof rawData === 'object') {
        data = rawData
      }
      if (status < 200 || status >= 300) {
        const msg = data?.error || 'The server could not complete this request.'
        const err = new Error(msg)
        err.status = status
        err.data = data
        throw err
      }
      if (!isJson) throw notShiroAnswer()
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
    if (!res || typeof res.text !== 'function') {
      throw new Error(res?.message || 'Could not reach the server (device is offline).')
    }
    const text = await res.text()
    let data = null
    let isJson = true
    try { data = text.trim() ? JSON.parse(text) : null } catch { isJson = false }
    if (!res.ok) {
      const msg = data?.error || 'The server could not complete this request.'
      const err = new Error(msg)
      err.status = res.status
      err.data = data
      throw err
    }
    if (!isJson) throw notShiroAnswer() // no text at all is fine: some questions need no answer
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
  if (!base) return { ok: false, error: 'Enter a valid server address.' }
  try {
    const data = await fetchJson(`${base}/remote/v1/info`, { timeoutMs: 6_000 })
    if (!data?.ok) return { ok: false, error: data?.error || 'Server did not answer as a Shiro remote host.' }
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
 * Exchange a 6-digit pairing code shown on Shiro PC for a persistent Bearer token.
 * Saves the paired server into `settings.remoteServer` and refreshes the remote library.
 * @param {string} rawUrl
 * @param {string} code
 * @param {{ fallbackUrl?: string, mac?: string, deferAccountReload?: boolean }} [extra]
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
    return { ok: false, error: lastErr ? friendlyRemoteError(lastErr, 'your PC') : 'Pairing failed.' }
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
  const toldUrl = acceptServerUrl(data.lanUrl) || connectedBase
  const toldTailscale = acceptServerUrl(data.tailscaleUrl) || acceptServerUrl(extraFallback)
  // A PC with several networks can name another address than the one that just worked. With a Tailscale address as well there is no
  // room for all three, and the one that worked stays.
  const primaryUrl = toldTailscale && ![toldUrl, toldTailscale].includes(connectedBase) ? connectedBase : toldUrl
  // A router gives a PC a new address, and its old one to another PC: what is the PC's own tells first (its key, its Tailscale address,
  // its network card), and the address only where nothing else does.
  const [ownTailscale, ownMac] = [acceptServerUrl(data.tailscaleUrl), normalizeMacAddress(data.mac)]
  const known = prev.token || !pairedLast ? prev : pairedLast
  const wasAt = [known.url, known.fallbackUrl].filter(Boolean)
  const sameServer = Boolean(known.token && isShiroCompanionMode(known.mode) && known.url) && (
    data.token === known.token ||
    Boolean(ownTailscale && wasAt.includes(ownTailscale)) ||
    (ownMac && known.mac ? ownMac === known.mac : wasAt.includes(primaryUrl) || wasAt.includes(connectedBase))
  )
  // With a new address, an older one of the home network may be another device's by now; a Tailscale one stays the PC's own.
  const isOldFallbackKept = sameServer && (wasAt.includes(primaryUrl) || wasAt.includes(connectedBase) || classifyRemoteHostReachability(known.fallbackUrl) === 'tailscale')
  const fallbackUrl = [toldTailscale, connectedBase, isOldFallbackKept ? acceptServerUrl(known.fallbackUrl) : ''].find((url) => url && url !== primaryUrl) || ''
  const mac = normalizeMacAddress(data.mac || extra?.mac || (sameServer ? known.mac : ''))
  const wakeUrl = sameServer ? prev.wakeUrl || known.wakeUrl : ''
  // Also for the same PC once its details were gone from the settings: a reset can have taken them, and the defaults are no change to send.
  if (!sameServer || !prev.token) {
    setLastSyncedSettingsJson('')
    saveProfileSync(primaryUrl, { libraryAt: 0, settingsAt: 0 })
  }
  if (typeof data.streamToken === 'string' && data.streamToken.trim()) {
    remoteServerState.update((s) => ({ ...s, streamToken: data.streamToken.trim(), streamTokenFor: data.token }))
  }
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
      modeChosen: false,
      username: '',
      password: '',
      userId: '',
      token: data.token,
      serverName: String(data.serverName || (sameServer ? known.serverName : '') || ''),
      serverKind: String(data.serverKind || 'shiro-pc')
    }
  }
  markActiveBaseUrl({ url: primaryUrl, fallbackUrl }, connectedBase)
  // Foreground pairing must never remain wedged behind a stale Android background pause from a deep-link/QR intent.
  ensureForegroundRemoteActive?.({ force: true })
  await testRemoteServerConnection(primaryUrl, data.token)
  await refreshRemoteLibrary({ quiet: true })
  let accountsSynced = null
  if (SUPPORTS.isTV && data.serverKind === 'shiro-pc') {
    if (extra?.deferAccountReload === true) {
      return { ok: true, serverName: data.serverName, serverKind: data.serverKind, pendingAccountSync: true }
    }
    accountsSynced = await completeTvAccountSyncCarryover()
  }
  return { ok: true, serverName: data.serverName, serverKind: data.serverKind, accountsSynced }
}

/**
 * Sync AniList/MAL accounts from a paired Shiro PC onto Android TV and reload cleanly into
 * the synced user DB, carrying over pairing credentials and any FirstLaunchSetupModal choices.
 */
export async function completeTvAccountSyncCarryover ({ wizardSettings = null, wizardSeasonal = null } = {}) {
  if (!SUPPORTS.isTV) return null
  const accountsSynced = await syncRemoteAccounts({ autoReload: false }).catch(() => null)
  if (accountsSynced?.ok && accountsSynced.changed) {
    toast.success('Account synced from Shiro PC', {
      description: `Signed in with ${accountsSynced.count} ${accountsSynced.count === 1 ? 'profile' : 'profiles'} from your PC.`
    })
    // Switching from signed-out ('default') to the newly synced per-user IndexedDB database
    // would otherwise lose the remoteServer pairing credentials (and any setup wizard choices)
    // we just saved. Carry them over once across the reload and flush the current cache first.
    try {
      if (typeof sessionStorage !== 'undefined' && settings.value?.remoteServer) {
        sessionStorage.setItem('shiro:remoteServerCarryover', JSON.stringify({
          remoteServer: settings.value.remoteServer,
          ...(wizardSettings && typeof wizardSettings === 'object' ? { wizardSettings } : {}),
          ...(wizardSeasonal && typeof wizardSeasonal === 'object' ? { wizardSeasonal } : {}),
          savedAt: Date.now()
        }))
      }
    } catch {}
    try {
      const { cache } = await import('@/modules/cache.js')
      await cache.flush?.()
    } catch {}
    if (typeof location !== 'undefined') {
      setTimeout(() => { try { location.reload() } catch {} }, 600)
    }
  }
  return accountsSynced
}

/**
 * Verify authentication and read server capabilities/status (`GET /remote/v1/status`).
 * Automatically fails over between primary LAN URL and fallback/Tailscale URL.
 * @param {string} [overrideUrl]
 * @param {string} [overrideToken]
 */
/**
 * CORS-free HTTP(S) transport for external NAS/media server adapters (Jellyfin, Emby, Plex, WebDAV, HTTP Directory).
 * Uses Electron main process on Desktop, Capacitor RemoteDiscovery on Android/TV, and falls back to `fetch`.
 */
export async function mediaServerRequestFn (url, opts = {}) {
  if (typeof REMOTE_HOST?.proxyFetch === 'function') {
    const res = await REMOTE_HOST.proxyFetch(url, opts)
    if (res && typeof res === 'object') {
      if (res.status === 0 && res.error) throw new Error(res.error)
      return res
    }
  }
  if (typeof ANDROID?.mediaServerFetch === 'function') {
    const res = await ANDROID.mediaServerFetch({ url, ...opts })
    if (res && typeof res === 'object') {
      if (res.status === 0 && res.error) throw new Error(res.error)
      return res
    }
  }
  return defaultRequestFn(url, opts)
}

const EXTERNAL_MATCH_CACHE_KEY = 'externalNasMatchCache'
/** As many as the episodes read from one server (adapters.js): one forgotten is missing from the library while AniList is down. */
const MAX_EXTERNAL_MATCHES = 25_000
const externalMatchMem = new Map()
let externalMatchLoaded = false

function loadExternalMatchCache () {
  if (externalMatchLoaded) return
  externalMatchLoaded = true
  try {
    const stored = cache.getEntry(caches.GENERAL, EXTERNAL_MATCH_CACHE_KEY)
    if (stored && typeof stored === 'object') {
      for (const [k, v] of Object.entries(stored)) externalMatchMem.set(k, v)
    }
  } catch {}
}

let externalMatchSaveTimer = null
function persistExternalMatchCache () {
  if (externalMatchSaveTimer) return
  externalMatchSaveTimer = setTimeout(() => {
    externalMatchSaveTimer = null
    try {
      const entries = [...externalMatchMem.entries()].slice(-MAX_EXTERNAL_MATCHES)
      cache.setEntry(caches.GENERAL, EXTERNAL_MATCH_CACHE_KEY, Object.fromEntries(entries))
    } catch {}
  }, 1500)
  externalMatchSaveTimer.unref?.()
}

const isAniListOffline = () => /offline/i.test(String(networkStatus.value || ''))

/** A name the resolver cannot read (a file called only "01" has no title) ends in a fault of the code, every time; a failed request does not. */
const isResolverFault = (err) => err instanceof TypeError && !/fetch|network|load failed/i.test(err.message)

/**
 * The remembered match, or a new look-up. One made while AniList did not answer is a guess: kept, and looked up again once it can be.
 * @param {string} key
 * @param {(resolver: any) => Promise<{ mediaId: number, episode: number } | null>} find
 * @returns {Promise<{ mediaId: number, episode: number } | null>} null: no such show. Throws when there was no answer.
 */
async function matchExternal (key, find) {
  const kept = externalMatchMem.get(key)
  if (kept?.mediaId && (!kept.unsure || isAniListOffline())) return kept
  const { default: AnimeResolver } = await import('@/modules/anime/animeresolver.js')
  const unanswered = () => Number(AnimeResolver.lookupsUnanswered) || 0
  const unansweredBefore = unanswered()
  let match = null
  let isUnsure = false
  try {
    match = await find(AnimeResolver)
  } catch (err) {
    debug('external match look-up failed:', err?.message || err)
    isUnsure = !isResolverFault(err)
  }
  isUnsure = isUnsure || isAniListOffline() || unanswered() !== unansweredBefore
  if (match) {
    externalMatchMem.set(key, { ...match, ...(isUnsure ? { unsure: true } : {}) })
    persistExternalMatchCache()
    return match
  }
  if (!isUnsure) return null
  if (kept?.mediaId) return kept
  throw new Error('No answer about this show')
}

/**
 * Resolve a show title or video filename/folder from an external NAS into `{ mediaId, episode }`,
 * backed by Shiro's AnimeResolver with a persistent cache so repeat refreshes cost zero lookups.
 */
async function resolveExternalMediaEntry ({ title = '', filename = '', folder = '', season = null, episode = null, path = '', numbers = null } = {}) {
  loadExternalMatchCache()
  const cleanTitle = String(title || '').trim()
  const cleanFile = String(filename || '').trim()
  const cleanFolder = String(folder || '').trim()
  const epNum = episode != null && Number.isFinite(Number(episode)) ? Number(episode) : null
  const seasonNum = season != null && Number.isInteger(Number(season)) && Number(season) >= 0 ? Number(season) : null

  if (cleanTitle && epNum != null) {
    const key = `t:${cleanTitle.toLowerCase()}|e:${epNum}`
    const cached = externalMatchMem.get(key)
    if (typeof cached === 'number') return { mediaId: cached, episode: epNum }
    const hit = await matchExternal(key, async (AnimeResolver) => {
      const epTag = String(epNum).padStart(2, '0')
      const resolved = (await AnimeResolver.resolveFileAnime(`${cleanTitle} - ${epTag}.mkv`))?.[0]
      const mediaId = (!resolved?.failed && resolved?.media?.id) ? Number(resolved.media.id) : null
      const resolvedEp = (resolved?.episode != null && Number.isFinite(Number(resolved.episode))) ? Number(resolved.episode) : epNum
      return mediaId ? { mediaId, episode: resolvedEp } : null
    })
    return hit ? { mediaId: hit.mediaId, episode: hit.episode ?? epNum } : null
  }

  if (!cleanFile) return null
  const seasonKeyPart = seasonNum != null ? `|s${seasonNum}` : ''
  const { resolveScanMatch } = await import('@/modules/library/episodeMath.js')
  const { withFolderSeason, folderSeason, folderSaysMore } = await import('@/modules/library/folderSeason.js')
  const place = path || cleanFile
  const inFolder = folderSeason(place)
  const beside = numbers?.get(inFolder?.group)?.get(inFolder?.season) || []
  // In a season's folder the answer depends on the numbers beside the file: remembered for where those start.
  const startKeyPart = folderSaysMore(place) || seasonNum === 0 || seasonNum > 1 ? `|from${beside.length ? Math.min(...beside) : ''}` : ''
  const fileKey = `f:${cleanFolder.toLowerCase()}${seasonKeyPart}${startKeyPart}/${cleanFile.toLowerCase()}`
  const isSpecial = seasonNum === 0 || /(?:^|[\s._-])S00E\d+/i.test(cleanFile)
  return matchExternal(fileKey, async (AnimeResolver) => {
    const resolve = async (name) => (await AnimeResolver.resolveFileAnime(name))?.[0]
    const judged = await withFolderSeason({ path: place, resolved: await resolve(cleanFile), resolve, numbers, season: seasonNum })
    if (judged.isSpecial) return null
    const fileResolved = judged.resolved
    let folderResolved = null
    if ((!fileResolved?.media?.id || fileResolved?.failed) && cleanFolder && !isSpecial) {
      const seasonSuffix = seasonNum != null && seasonNum > 1 ? ` S${String(seasonNum).padStart(2, '0')}` : ''
      folderResolved = (await AnimeResolver.resolveFileAnime(`${cleanFolder}${seasonSuffix} - 01.mkv`))?.[0]
    }
    return resolveScanMatch({
      fileMediaId: fileResolved?.media?.id,
      fileFailed: fileResolved?.failed,
      fileEpisode: fileResolved?.episode,
      folderMediaId: folderResolved?.media?.id,
      folderFailed: folderResolved?.failed
    })
  })
}

/**
 * Auto-detect which protocol (Shiro PC, Jellyfin, Emby, Plex, WebDAV, HTTP Directory) runs at `rawUrl`.
 * @param {string} rawUrl
 */
export async function autoDetectRemoteServer (rawUrl) {
  return detectServerProtocol(rawUrl, { requestFn: mediaServerRequestFn })
}

/**
 * Sign in to Jellyfin or Emby with username & password, storing only the returned API token & userId.
 * @param {{ url: string, mode?: 'jellyfin' | 'emby', username: string, password?: string }} input
 */
export async function signInJellyfinServer ({ url, mode = 'jellyfin', username = '', password = '' } = {}) {
  const res = await authenticateJellyfin({ baseUrl: url, mode, username, password, requestFn: mediaServerRequestFn })
  if (!res.ok) return res
  const cur = normalizeRemoteServerConfig(settings.value?.remoteServer)
  const normUrl = normalizeServerUrl(url)
  const sameServer = Boolean(cur.url && normUrl && (cur.url === normUrl || cur.fallbackUrl === normUrl))
  settings.value = {
    ...settings.value,
    remoteServer: {
      ...cur,
      enabled: true,
      mode: mode === 'emby' ? 'emby' : 'jellyfin',
      url: normUrl,
      ...(sameServer ? {} : { fallbackUrl: '', mac: '', wakeUrl: '' }),
      token: res.token,
      userId: res.userId || '',
      username: '',
      password: '',
      serverName: res.serverName || (sameServer ? cur.serverName : '') || (mode === 'emby' ? 'Emby' : 'Jellyfin'),
      serverKind: mode === 'emby' ? 'emby' : 'jellyfin'
    }
  }
  await testRemoteServerConnection()
  await refreshRemoteLibrary({ quiet: true })
  return res
}

/** The server whose `/status` the abilities in `remoteServerState` are from; '' while none was read since it was last closed. */
let abilitiesReadFrom = ''
/** Connection checks of the configured server that are still running. */
let liveStatusChecks = 0

function setRemoteServerStandby (cfg, { serverName = '', serverKind = 'shiro-pc', usedBase = '' } = {}) {
  const cleanName = String(serverName || cfg?.serverName || remoteServerState.value?.serverName || '')
  const cleanKind = String(serverKind || cfg?.serverKind || 'shiro-pc')
  const label = cleanName || remoteServerDisplayLabel(cfg, remoteServerState.value) || 'PC'
  const msg = `${label} is online, but Shiro is closed.`
  if (usedBase) markActiveBaseUrl(cfg, usedBase)
  remoteHostIndexUrl.set('')
  abilitiesReadFrom = ''
  remoteServerState.set({
    status: 'standby',
    awayReason: '',
    error: msg,
    serverName: cleanName,
    serverKind: cleanKind,
    capabilities: { wakeApp: true, download: false, stream: false, pairing: false, delete: false },
    counts: { episodes: 0, activeDownloads: 0 },
    lastSyncedAt: Date.now()
  })
  return msg
}

/**
 * Ask the lightweight standby helper on Shiro PC (`POST /remote/v1/wake-app`) to launch Shiro minimized to tray,
 * then optionally poll until the full Remote Host binds and is ready for streaming / downloads.
 * @param {{ quiet?: boolean, waitForReady?: boolean, timeoutMs?: number }} [opts]
 */
export async function wakeRemoteApp ({ quiet = false, waitForReady = true, timeoutMs = 18_000 } = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !isShiroCompanionMode(cfg.mode)) {
    return { ok: false, error: 'No paired Shiro PC configured.' }
  }
  if (inFlightWakeApp) return inFlightWakeApp
  const label = remoteServerDisplayLabel(cfg, remoteServerState.value)
  inFlightWakeApp = (async () => {
    try {
      const { data } = await fetchRemoteJson(cfg, '/remote/v1/wake-app', {
        method: 'POST',
        token: cfg.token,
        timeoutMs: 6_000
      }).catch(async (err) => {
        // Shiro was opened on the PC meanwhile, and an older one does not know this question: only the standby helper did.
        if (err?.status !== 404) throw err
        const { data: st } = await fetchRemoteJson(cfg, '/remote/v1/status', { token: cfg.token, timeoutMs: 6_000 })
        if (!st?.ok || st.appState === 'standby') throw err
        return { data: st }
      })
      if (!data?.ok) {
        const msg = data?.error || `Could not start Shiro on ${label}.`
        if (!quiet) toast.error(`Could not start Shiro on ${label}`, { description: msg })
        return { ok: false, error: msg }
      }
      if (!waitForReady) {
        if (!quiet) toast.success(`Starting Shiro on ${label}…`)
        return { ok: true, launching: true }
      }
      remoteServerState.update((s) => ({ ...s, status: 'checking', awayReason: '', error: `Starting Shiro on ${label}…` }))
      let deadline = Date.now() + Math.max(4_000, Number(timeoutMs) || 18_000)
      let isStarting = false
      // Give the helper ~600 ms to release port 8789 and spawn Shiro before first poll.
      await new Promise((r) => setTimeout(r, 600))
      while (Date.now() < deadline) {
        try {
          const { data: st, base: usedBase } = await fetchRemoteJson(cfg, '/remote/v1/status', {
            token: cfg.token,
            timeoutMs: 2_500
          })
          if (st?.appState === 'starting') {
            if (!isStarting) deadline = Math.max(deadline, Date.now() + STARTING_WAIT_MS)
            isStarting = true
          } else if (st?.ok && st.appState !== 'standby') {
            markActiveBaseUrl(cfg, usedBase)
            await testRemoteServerConnection()
            await refreshRemoteLibrary({ quiet: true, force: true }).catch(() => {})
            connectRemoteEvents(cfg)
            if (!quiet) toast.success(`Connected to ${st.serverName || label}`)
            return { ok: true, connected: true, data: st }
          }
        } catch {}
        await new Promise((r) => setTimeout(r, 700))
      }
      const timeoutMsg = `Shiro is still starting on ${label}. Try again in a few seconds.`
      if (!quiet) toast.info(`Starting Shiro on ${label}`, { description: timeoutMsg })
      return { ok: false, launching: true, error: timeoutMsg }
    } catch (err) {
      const msg = err?.status === 401
        ? 'Access key was refused by the PC standby helper.'
        : (err?.status === 404
            ? `Standby wake helper is not active on ${label}.`
            : friendlyRemoteError(err, label))
      if (!quiet) toast.error(`Could not start Shiro on ${label}`, { description: msg })
      return { ok: false, error: msg }
    } finally {
      inFlightWakeApp = null
    }
  })()
  return inFlightWakeApp
}

/** `GET /remote/v1/status`, asked again while the PC says it is still starting. `onStarting` returns false to stop waiting. */
async function fetchStartedStatus (cfg, opts, onStarting) {
  const deadline = Date.now() + STARTING_WAIT_MS
  while (true) {
    const res = await fetchRemoteJson(cfg, '/remote/v1/status', { ...opts, isAnswer: isStatusAnswer })
    if (res.data?.appState !== 'starting' || Date.now() >= deadline || !onStarting()) return res
    await new Promise((resolve) => setTimeout(resolve, 700))
  }
}

export async function testRemoteServerConnection (overrideUrl, overrideToken, overrideOpts = null) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  const mode = overrideOpts?.mode ? normalizeRemoteServerConfig({ mode: overrideOpts.mode }).mode : cfg.mode
  const base = normalizeServerUrl(overrideUrl ?? cfg.url)
  const token = String(overrideToken ?? cfg.token).trim()
  const username = overrideOpts && 'username' in overrideOpts ? String(overrideOpts.username || '').trim() : cfg.username
  const password = overrideOpts && 'password' in overrideOpts ? String(overrideOpts.password || '') : cfg.password
  if (!base) return { ok: false, error: 'Enter a valid server address.' }
  if (modeRequiresToken(mode) && !token) {
    return {
      ok: false,
      error: mode === 'pc'
        ? 'Enter an access key or pair with a 6-digit code.'
        : (mode === 'plex' ? 'Enter your Plex access key.' : 'Enter an API key or sign in.')
    }
  }

  const isDryRun = Boolean(overrideOpts) || (overrideUrl !== undefined && base !== cfg.url)
  const effectiveFallbackUrl = overrideOpts && 'fallbackUrl' in overrideOpts
    ? normalizeServerUrl(overrideOpts.fallbackUrl)
    : (isDryRun ? '' : cfg.fallbackUrl)
  const effectiveCfg = isDryRun
    ? {
        ...cfg,
        mode,
        url: base,
        fallbackUrl: effectiveFallbackUrl,
        mac: '',
        serverName: '',
        serverKind: '',
        userId: '',
        token,
        username,
        password
      }
    : { ...cfg, mode, url: base, token, username, password }
  const net = await refreshRemoteNetworkTransport()
  const access = evaluateRemoteNetworkAccess(effectiveCfg, net)
  if (access.away) {
    const msg = remoteServerAwayMessage(remoteServerDisplayLabel(effectiveCfg, isDryRun ? null : remoteServerState.value), access.awayReason)
    if (!isDryRun) {
      disconnectRemoteEvents()
      setRemoteServerAway(effectiveCfg, access)
    }
    return { ok: false, away: true, awayReason: access.awayReason, error: msg }
  }
  const isLive = () => !isDryRun && isConfiguredServer(effectiveCfg)
  if (isLive()) remoteServerState.update((s) => ({ ...s, status: 'checking', awayReason: '', error: '' }))

  if (!isShiroCompanionMode(mode)) {
    const candidates = getCandidateUrls(effectiveCfg, { ignoreSticky: isDryRun })
    let lastError = 'Could not reach media server.'
    for (const candidateBase of candidates) {
      const res = await testExternalServer(effectiveCfg, { baseUrl: candidateBase, requestFn: mediaServerRequestFn })
      if (res?.ok) {
        const serverName = String(res.serverName || effectiveCfg.serverName || remoteServerDisplayLabel(effectiveCfg))
        const serverKind = String(res.serverKind || mode)
        const nextUserId = String(res.userId || effectiveCfg.userId || '')
        if (isLive()) {
          markActiveBaseUrl(effectiveCfg, candidateBase)
          remoteServerState.set({
            status: 'connected',
            awayReason: '',
            error: '',
            serverName,
            serverKind,
            capabilities: { download: false, stream: true, pairing: false, progress: false, events: false, profile: false, cast: false, delete: false, transcode: false },
            counts: remoteServerState.value?.counts || { episodes: 0, activeDownloads: 0 },
            lastSyncedAt: Date.now()
          })
          if (serverName !== cfg.serverName || serverKind !== cfg.serverKind || nextUserId !== cfg.userId) {
            const latest = normalizeRemoteServerConfig(settings.value?.remoteServer)
            if (latest.enabled && latest.url === base) {
              settings.value = {
                ...settings.value,
                remoteServer: { ...latest, userId: nextUserId, serverName, serverKind }
              }
            }
          }
        }
        return { ok: true, data: res, usedBase: candidateBase }
      }
      lastError = res?.error || lastError
    }
    const postAccess = evaluateRemoteNetworkAccess(effectiveCfg, await refreshRemoteNetworkTransport())
    if (postAccess.away) {
      const msg = remoteServerAwayMessage(remoteServerDisplayLabel(effectiveCfg, isDryRun ? null : remoteServerState.value), postAccess.awayReason)
      if (isLive()) {
        disconnectRemoteEvents()
        setRemoteServerAway(effectiveCfg, postAccess)
      }
      return { ok: false, away: true, awayReason: postAccess.awayReason, error: msg }
    }
    if (isLive()) remoteServerState.update((s) => ({ ...s, status: 'error', awayReason: '', error: lastError }))
    return { ok: false, error: lastError }
  }
  if (!isDryRun) liveStatusChecks++
  try {
    const startingLabel = remoteServerDisplayLabel(effectiveCfg, !isDryRun ? remoteServerState.value : null)
    const { data, base: usedBase } = await fetchStartedStatus(effectiveCfg, { token, timeoutMs: 7_000, dryRun: isDryRun }, () => {
      if (isDryRun) return true
      if (!isLive()) return false
      remoteServerState.update((s) => ({ ...s, status: 'checking', awayReason: '', error: `Starting Shiro on ${startingLabel}…` }))
      return true
    })
    if (data?.appState === 'starting') {
      const msg = `Shiro is still starting on ${startingLabel}. Try again in a few seconds.`
      if (isLive()) remoteServerState.update((s) => ({ ...s, status: 'error', awayReason: '', error: msg }))
      return { ok: false, starting: true, data, usedBase, error: msg }
    }
    if (data?.appState === 'standby') {
      const standbyName = String(data.serverName || effectiveCfg?.serverName || (!isDryRun ? remoteServerState.value?.serverName : '') || '')
      const standbyLabel = standbyName || remoteServerDisplayLabel(effectiveCfg, !isDryRun ? remoteServerState.value : null) || 'PC'
      const msg = !isLive()
        ? `${standbyLabel} is online, but Shiro is closed.`
        : setRemoteServerStandby(effectiveCfg, {
            serverName: data.serverName,
            serverKind: data.serverKind || 'shiro-pc',
            usedBase
          })
      return { ok: false, standby: true, data, usedBase, error: msg }
    }
    // Read MAC & Tailscale fallback URL from authenticated /status (falling back to /info on older servers).
    let discoveredMac = normalizeMacAddress(data?.mac) || effectiveCfg.mac
    let discoveredFallback = effectiveCfg.fallbackUrl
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
    const serverName = String(data?.serverName || effectiveCfg.serverName || '')
    const serverKind = String(data?.serverKind || effectiveCfg.serverKind || '')
    if (isLive()) {
      const sameStreamHost = remoteServerState.value?.streamTokenBase === usedBase && remoteServerState.value?.streamTokenFor === token
      const streamToken = typeof data?.streamToken === 'string' && data.streamToken.trim()
        ? data.streamToken.trim()
        : (sameStreamHost ? (remoteServerState.value?.streamToken || '') : '')
      remoteServerState.set({
        status: 'connected',
        awayReason: '',
        error: '',
        serverName,
        serverKind,
        ...(streamToken ? { streamToken, streamTokenBase: usedBase, streamTokenFor: token } : {}),
        capabilities: data?.capabilities || { download: true, stream: true, pairing: false, delete: false },
        counts: data?.counts || { episodes: 0, activeDownloads: 0 },
        lastSyncedAt: Date.now()
      })
      abilitiesReadFrom = serverIdentity(effectiveCfg)
      updateRemoteHostIndexUrl(data?.localIndex, usedBase, serverKind)
      if (serverName !== cfg.serverName || serverKind !== cfg.serverKind || discoveredMac !== cfg.mac || discoveredFallback !== cfg.fallbackUrl) {
        const latest = normalizeRemoteServerConfig(settings.value?.remoteServer)
        if (latest.enabled && latest.url === base) {
          settings.value = {
            ...settings.value,
            remoteServer: { ...latest, fallbackUrl: discoveredFallback, mac: discoveredMac, serverName, serverKind }
          }
        }
      }
    }
    return { ok: true, data, usedBase }
  } catch (err) {
    if (err?.status !== 401) {
      const postAccess = evaluateRemoteNetworkAccess(effectiveCfg, await refreshRemoteNetworkTransport())
      if (postAccess.away) {
        const msg = remoteServerAwayMessage(remoteServerDisplayLabel(effectiveCfg, !isDryRun ? remoteServerState.value : null), postAccess.awayReason)
        if (isLive()) {
          disconnectRemoteEvents()
          setRemoteServerAway(effectiveCfg, postAccess)
        }
        return { ok: false, away: true, awayReason: postAccess.awayReason, error: msg }
      }
    }
    const rawMsg = String(err?.message || err || '').trim()
    const msg = err?.status === 401
      ? 'Access key was refused by the server.'
      : (err?.name === 'AbortError' || /timeout|timed out/i.test(rawMsg)
          ? 'Could not reach the server (timed out).'
          : (/fetch failed|failed to fetch|networkerror|econnrefused|enotfound|ehostunreach|enetunreach|econnreset|err_connection/i.test(rawMsg)
              ? 'Could not reach the server. Check the address and that the server is running.'
              : rawMsg || 'Could not reach the server.'))
    if (isLive()) {
      remoteHostIndexUrl.set('')
      remoteServerState.update((s) => ({ ...s, status: 'error', awayReason: '', error: msg }))
    }
    return { ok: false, error: msg }
  } finally {
    if (!isDryRun) liveStatusChecks--
  }
}

/**
 * Refresh the list of episodes saved on the remote server (`GET /remote/v1/library`).
 * @param {{ quiet?: boolean }} [opts]
 */
let knownRemoteEpisodeIds = null
let knownRemoteEpisodeServerKey = ''
/** Which server `remoteLibraryEpisodes` was read from. */
let remoteLibraryServer = ''

/** Another server's episodes are not shown as this one's, also when this one cannot be read. Copies saved on the phone are not in here. */
function forgetOtherServersLibrary (cfg) {
  if (!remoteLibraryServer || remoteLibraryServer === serverIdentity(cfg)) return
  remoteLibraryServer = ''
  remoteLibraryEpisodes.set([])
  remoteActiveDownloads.set([])
  remoteHandoffState.set(null)
}

function notifyNewlyArrivedEpisodes (episodes, serverLabel, serverKey = '') {
  if (!Array.isArray(episodes)) return
  if (serverKey && serverKey !== knownRemoteEpisodeServerKey) {
    knownRemoteEpisodeServerKey = serverKey
    knownRemoteEpisodeIds = null
  }
  if (knownRemoteEpisodeIds === null) {
    // Wait until the server reports at least one episode before latching the baseline so waking Shiro
    // from standby (before its library finishes indexing) never announces the entire library as "new".
    if (!episodes.length) return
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
  if (SUPPORTS.isAndroid && settings.value.systemNotify !== false && typeof ANDROID.notifyNewRemoteEpisode === 'function') {
    ANDROID.notifyNewRemoteEpisode({ title, body }).catch(() => {})
  } else {
    toast.info(title, { description: body })
  }
}

export async function refreshRemoteLibrary ({ quiet = true, force = false } = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg)) {
    knownRemoteEpisodeIds = null
    knownRemoteEpisodeServerKey = ''
    libraryRefreshQueued = false
    remoteLibraryEpisodes.set([])
    remoteActiveDownloads.set([])
    return { ok: false, reason: 'unconfigured' }
  }
  forgetOtherServersLibrary(cfg)
  const server = serverIdentity(cfg)
  if (inFlightLibrary && inFlightLibraryServer === server) {
    libraryRefreshQueued = true
    if (!force) return inFlightLibrary
    await inFlightLibrary.catch(() => {})
    if (!isConfiguredServer(cfg)) return replacedServerAnswer()
    if (inFlightLibrary) return inFlightLibrary
  }
  libraryRefreshQueued = false
  inFlightLibraryServer = server
  const serverKey = `${cfg.mode}|${cfg.url}|${cfg.fallbackUrl || ''}`
  const run = (async () => {
    try {
      const net = await refreshRemoteNetworkTransport()
      if (!isConfiguredServer(cfg)) return replacedServerAnswer()
      const access = evaluateRemoteNetworkAccess(cfg, net)
      if (access.away) {
        disconnectRemoteEvents()
        const msg = setRemoteServerAway(cfg, access)
        if (!quiet) toast.info('Not on home Wi-Fi', { description: msg })
        return { ok: false, away: true, awayReason: access.awayReason, error: msg }
      }
      if (!isShiroCompanionMode(cfg.mode)) {
        const candidates = getCandidateUrls(cfg)
        let lastErr = null
        let rawEpisodes = null
        let incomplete = false
        for (const candidateBase of candidates) {
          try {
            incomplete = false
            rawEpisodes = await fetchExternalLibrary(cfg, {
              baseUrl: candidateBase,
              requestFn: mediaServerRequestFn,
              resolveMedia: resolveExternalMediaEntry,
              onIncomplete: () => { incomplete = true }
            })
            if (!isConfiguredServer(cfg)) return replacedServerAnswer()
            markActiveBaseUrl(cfg, candidateBase)
            break
          } catch (err) {
            lastErr = err
            if (err?.status && err.status >= 400 && err.status < 500) throw err
          }
        }
        if (rawEpisodes === null) throw lastErr || new Error('Could not reach media server')
        const episodes = rawEpisodes.filter((e) => e && isValidOfflineEpisodeId(String(e.id || '')))
        // What could not be read this time is not gone: the episodes known from this server stay until a whole answer comes.
        if (incomplete && remoteLibraryServer === server) {
          const readIds = new Set(episodes.map((e) => e.id))
          episodes.push(...(remoteLibraryEpisodes.value || []).filter((e) => !readIds.has(e.id)))
        }
        await adoptOfflineEpisodes(episodes).catch(() => {})
        if (!isConfiguredServer(cfg)) return replacedServerAnswer()
        remoteLibraryServer = server
        remoteLibraryEpisodes.set(episodes)
        remoteActiveDownloads.set([])
        // Not from a partial answer: the episodes it lacks would be announced as new later.
        if (!incomplete) notifyNewlyArrivedEpisodes(episodes, remoteServerDisplayLabel(cfg, remoteServerState.value), serverKey)
        const incompleteMsg = incomplete ? 'Some episodes could not be loaded from the server. Try again in a moment.' : ''
        remoteServerState.update((s) => ({
          ...s,
          status: 'connected',
          awayReason: '',
          error: incompleteMsg,
          serverName: cfg.serverName || (s.serverKind === cfg.mode ? s.serverName : '') || remoteServerDisplayLabel(cfg),
          serverKind: cfg.mode,
          capabilities: { download: false, stream: true, pairing: false, progress: false, events: false, profile: false, cast: false, delete: false, transcode: false },
          counts: { episodes: episodes.length, activeDownloads: 0 },
          lastSyncedAt: Date.now()
        }))
        if (incomplete) {
          if (!quiet) toast.warning('Library not fully loaded', { description: incompleteMsg })
          return { ok: false, incomplete: true, episodes, activeDownloads: [], error: incompleteMsg }
        }
        return { ok: true, episodes, activeDownloads: [] }
      }
      const { data } = await fetchRemoteJson(cfg, '/remote/v1/library', { token: cfg.token, timeoutMs: 15_000, isAnswer: isLibraryAnswer })
      if (!isConfiguredServer(cfg)) return replacedServerAnswer()
      const episodes = data.episodes.filter((e) => e && isValidOfflineEpisodeId(String(e.id || '')))
      const activeDownloads = Array.isArray(data?.activeDownloads) ? data.activeDownloads : []
      remoteLibraryServer = server
      remoteLibraryEpisodes.set(episodes)
      remoteActiveDownloads.set(activeDownloads)
      notifyNewlyArrivedEpisodes(episodes, remoteServerDisplayLabel(cfg, remoteServerState.value), serverKey)
      // Shiro was closed on the PC, or the PC was off, when it was last asked: what it can do is asked now that it answers.
      if (abilitiesReadFrom !== server && !liveStatusChecks) {
        await testRemoteServerConnection().catch(() => {})
        if (!isConfiguredServer(cfg)) return replacedServerAnswer()
      }
      remoteServerState.update((s) => ({
        ...s,
        status: 'connected',
        awayReason: '',
        error: '',
        counts: { episodes: episodes.length, activeDownloads: activeDownloads.length },
        lastSyncedAt: Date.now()
      }))
      return { ok: true, episodes, activeDownloads }
    } catch (err) {
      debug('refreshRemoteLibrary failed:', err?.message || err)
      if (!isConfiguredServer(cfg)) return replacedServerAnswer()
      if (err?.data?.appState === 'standby') {
        const msg = setRemoteServerStandby(cfg, { serverName: err.data.serverName })
        if (!quiet) toast.info(`${remoteServerDisplayLabel(cfg, remoteServerState.value)} online`, { description: 'Shiro is closed on PC. Tap Start Shiro to open it.' })
        return { ok: false, standby: true, error: msg }
      }
      if (err?.data?.appState === 'starting') {
        // Not an empty library: what is known stays, and the PC sends word when it has loaded its own.
        const msg = friendlyRemoteError(err)
        remoteServerState.update((s) => ({ ...s, status: 'checking', awayReason: '', error: msg }))
        if (!quiet) toast.info(msg)
        return { ok: false, starting: true, error: msg }
      }
      if (err?.status !== 401) {
        const postAccess = evaluateRemoteNetworkAccess(cfg, await refreshRemoteNetworkTransport())
        if (!isConfiguredServer(cfg)) return replacedServerAnswer()
        if (postAccess.away) {
          disconnectRemoteEvents()
          const msg = setRemoteServerAway(cfg, postAccess)
          if (!quiet) toast.info('Not on home Wi-Fi', { description: msg })
          return { ok: false, away: true, awayReason: postAccess.awayReason, error: msg }
        }
      }
      const msg = friendlyRemoteError(err)
      remoteServerState.update((s) => ({ ...s, status: 'error', awayReason: '', error: msg }))
      if (!quiet) toast.error('Could not reach remote server', { description: msg })
      return { ok: false, error: msg }
    } finally {
      if (inFlightLibrary === run) {
        inFlightLibrary = null
        if (libraryRefreshQueued) {
          libraryRefreshQueued = false
          refreshRemoteLibrary({ quiet: true }).catch(() => {})
        }
      }
    }
  })()
  inFlightLibrary = run
  return run
}

/** The library of a server that was replaced or turned off while it was being read: nothing of it is shown. */
function replacedServerAnswer () {
  return { ok: false, reason: 'replaced' }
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
  if (!isShiroCompanionMode(cfg.mode)) {
    const msg = `${label} is a media library server and cannot accept downloads.`
    if (!quiet) toast.message(msg)
    return { ok: false, error: msg }
  }
  const postDownload = () => fetchRemoteJson(cfg, '/remote/v1/downloads', {
    method: 'POST',
    token: cfg.token,
    body: payload,
    timeoutMs: 48_000
  })
  try {
    if (remoteServerState.value?.status === 'standby') {
      if (!quiet) toast.message(`Starting Shiro on ${label}…`)
      const woke = await wakeRemoteApp({ quiet: true, waitForReady: true })
      if (!woke?.ok) {
        if (!quiet) toast.error(`Could not start Shiro on ${label}`, { description: woke?.error })
        return { ok: false, error: woke?.error || `Could not start Shiro on ${label}` }
      }
    }
    let res
    try {
      res = await postDownload()
    } catch (firstErr) {
      if (firstErr?.data?.appState === 'standby') {
        if (!quiet) toast.message(`Starting Shiro on ${label}…`)
        const woke = await wakeRemoteApp({ quiet: true, waitForReady: true })
        if (!woke?.ok) throw new Error(woke?.error || `Could not start Shiro on ${label}`)
        res = await postDownload()
      } else {
        throw firstErr
      }
    }
    const { data } = res
    const epNote = payload?.episode != null ? `Episode ${payload.episode}` : (payload?.releaseName || '')
    const desc = [payload?.title, epNote].filter(Boolean).join(' · ') || data?.message || undefined
    if (!quiet && data?.status === 'on_disk') toast.info(`Already on ${label}`, { description: desc })
    else if (!quiet) toast.success(`Sent to ${label}`, { description: desc })
    refreshRemoteLibrary({ quiet: true }).catch(() => {})
    return { ok: true, data }
  } catch (err) {
    const msg = friendlyRemoteError(err, label)
    if (!quiet) toast.error(`Could not send to ${label}`, { description: msg })
    return { ok: false, error: msg }
  }
}

/** What a player gets to read episodes with: the PC's key for that alone, or the full one where a PC gives no other. */
export function remoteStreamKey (cfg) {
  const { streamToken, streamTokenFor } = remoteServerState.value || {}
  return (streamTokenFor === cfg.token && streamToken) || cfg.token
}

/** What is being played or about to be, to tell later whether the viewer opened something else. */
function playingMark (nowPlaying) {
  const [file] = activePlayerFiles.value || []
  const show = nowPlaying.value?.media?.id
  return { file: String(file?.fileHash || file?.url || file?.path || file?.name || ''), show: show ? `${show}:${nowPlaying.value.episode}` : '' }
}

/** Every way to play names its show first and has its files later. A show that is only found out for the file that plays is no other one. */
function isOtherPlaying (before, now) {
  const hasItsFiles = !before.file && !!before.show && now.show === before.show // opened before, and only now there
  if (now.file && now.file !== before.file && !hasItsFiles) return true
  return !!now.show && now.show !== before.show && (!!before.show || !before.file)
}

/**
 * Stream a saved episode from the configured remote server directly inside Shiro's player.
 * @param {any} remoteEp Entry from `remoteLibraryEpisodes`
 * @param {{ media?: any, episode?: number | null, navigate?: boolean }} [opts]
 */
export function buildRemoteEpisodeUrl (episodeId, { quality = 'original', startSec = 0, includeToken = true, format = '', audioTrack = 0 } = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !isShiroCompanionMode(cfg.mode) || !episodeId) return ''
  const activeBase = getActiveBaseUrl(cfg)
  const effectiveFormat = format || (SUPPORTS.html5Player && quality !== 'original' ? 'mp4' : '')
  if (includeToken || SUPPORTS.html5Player) {
    return buildRemoteStreamUrl(activeBase, episodeId, remoteStreamKey(cfg), { quality, startSec, format: effectiveFormat, audioTrack })
  }
  const cleanBase = normalizeServerUrl(activeBase)
  if (!cleanBase) return ''
  const qs = new URLSearchParams()
  if (quality === '720p' || quality === '480p' || quality === 'tv-compat') qs.set('quality', quality)
  if (effectiveFormat === 'mp4') qs.set('format', 'mp4')
  if (Number.isInteger(Number(audioTrack)) && Number(audioTrack) > 0) qs.set('audioTrack', String(Number(audioTrack)))
  if (quality !== 'original' && Number(startSec) > 0) qs.set('start', String(Math.floor(Number(startSec))))
  return `${cleanBase}/remote/v1/stream/${encodeURIComponent(String(episodeId).trim())}${qs.toString() ? `?${qs.toString()}` : ''}`
}

export async function playRemoteEpisode (remoteEp, { media = null, episode = null, navigate = true, startSec = 0, qualityOverride = '' } = {}) {
  const ep = episode != null && Number.isFinite(Number(episode)) ? Number(episode) : Number(remoteEp?.episode)
  const turn = takePlayTurn()
  const { nowPlaying, files } = await import('@/components/MediaHandler.svelte')
  // Starting the PC can take half a minute, and a question waits for its answer: what the viewer opens meanwhile stays.
  const before = playingMark(nowPlaying)
  const isReplaced = () => turn.isOvertaken() || isOtherPlaying(before, playingMark(nowPlaying))
  const replaced = { ok: false, cancelled: true, error: 'Something else was opened meanwhile.' }
  // Prefer locally cached offline copy on mobile when available (zero network/cellular usage).
  const offlineHit = await playableOfflineEpisode(() => getOfflineEpisodeById(remoteEp?.id) || (media?.id && Number.isFinite(ep) ? getOfflineEpisode(media.id, ep) : null))
  if (!offlineHit && (!remoteEp || remoteEp.localPath)) {
    // Asked for as a saved copy whose file turned out to be gone: the server's, if it has the episode.
    const saved = remoteEp
    remoteEp = (remoteLibraryEpisodes.value || []).find((e) => saved && e.id === saved.id) || findRemoteEpisode(remoteLibraryEpisodes.value, media?.id ?? saved?.anilistId, ep)
  }
  if (isReplaced()) return replaced
  if (offlineHit?.localPath && !qualityOverride) {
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
      ...(Array.isArray(offlineHit.audioTracks) && offlineHit.audioTracks.length
        ? { remoteAudioTracks: offlineHit.audioTracks.map((a) => ({ name: a.name, label: a.label, language: a.language, path: a.path })) }
        : {}),
      ...(media
        ? {
            media: {
              media,
              episode: Number.isFinite(ep) ? ep : null,
              seasonalRuntimeVerified: true,
              ...(offlineHit.span ? { episodeRange: offlineHit.span } : {}),
              parseObject: {
                file_name: offlineHit.name || remoteEp?.name || `Episode ${ep}.mkv`,
                anime_title: media?.title?.userPreferred || media?.title?.romaji || '',
                ...(Number.isFinite(ep) ? { episode_number: ep } : {})
              }
            }
          }
        : {})
    }])
    if (navigate) page.navigateTo(page.PLAYER)
    return { ok: true, offline: true, path: offlineHit.localPath }
  }

  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !remoteEp?.id) {
    if (!remoteEp) toast.info('The saved copy of this episode is gone', { description: 'Play it again to look for it elsewhere.' })
    return { ok: false, error: 'Remote episode unavailable' }
  }
  if (!(await confirmCellularStream())) {
    return { ok: false, cancelled: true }
  }
  if (isReplaced()) return replaced
  if (isShiroCompanionMode(cfg.mode) && remoteServerState.value?.status === 'standby') {
    const label = remoteServerDisplayLabel(cfg, remoteServerState.value)
    toast.message(`Starting Shiro on ${label}…`)
    const woke = await wakeRemoteApp({ quiet: true, waitForReady: true })
    if (isReplaced()) return replaced
    if (!woke?.ok) {
      toast.error(`Could not start Shiro on ${label}`, { description: woke?.error })
      return { ok: false, error: woke?.error || `Could not start Shiro on ${label}` }
    }
  }
  const activeBase = getActiveBaseUrl(cfg)
  const prefQuality = String(qualityOverride || settings.value?.remoteStreamQuality || 'auto').toLowerCase()
  const hostCanTranscode = Boolean(remoteServerState.value?.capabilities?.transcode)
  // On Wi-Fi / LAN / fast Tailscale Wi-Fi, keep original stream; auto-downscale on metered cellular links
  // or automatically use TV-friendly mode on TVs whose decode benchmark recommends it.
  const { isMeteredCellularAsync } = await import('@/modules/cellularGuard.js')
  const meteredCellular = isMeteredCellularConnection() || await isMeteredCellularAsync()
  let tvBench = SUPPORTS.isTV ? getCachedTvBenchmark() : null
  if (SUPPORTS.isTV && hostCanTranscode && prefQuality === 'auto' && !tvBench) {
    tvBench = await runTvBenchmark({ force: false, applySetting: true, notify: true }).catch(() => null)
  }
  if (isReplaced()) return replaced // nothing is waited for from here on
  let streamQuality = resolveRemoteStreamQuality({
    prefQuality,
    hostCanTranscode,
    meteredCellular,
    isTV: SUPPORTS.isTV,
    benchmarkResult: tvBench
  })
  const resumeAt = Math.max(0, Number(startSec) || 0)
  let streamUrl = ''
  let externalStreamUrl = ''
  let authHeaders = {}
  let remoteSubtitles = []
  let remoteAudioTracks = []

  const isExternalStream = typeof remoteEp.streamUrl === 'string' && /^https?:\/\//i.test(remoteEp.streamUrl)
  if (isExternalStream) {
    // External NAS / media server protocol (Jellyfin, Emby, Plex, WebDAV, HTTP Directory)
    streamQuality = 'original'
    streamUrl = remoteEp.streamUrl
    externalStreamUrl = (typeof remoteEp.externalUrl === 'string' && /^https?:\/\//i.test(remoteEp.externalUrl))
      ? remoteEp.externalUrl
      : remoteEp.streamUrl
    authHeaders = (remoteEp.headers && typeof remoteEp.headers === 'object') ? { ...remoteEp.headers } : {}
    if (SUPPORTS.html5Player && /^Basic\s+/i.test(String(authHeaders.Authorization || ''))) {
      const msg = 'Password-protected WebDAV and web file folders cannot play directly on this TV. Use Jellyfin, Emby, Plex, or pair with Shiro on your PC.'
      toast.error('Cannot play from this server on TV', { description: msg })
      return { ok: false, error: msg }
    }
    remoteSubtitles = (Array.isArray(remoteEp.subtitles) ? remoteEp.subtitles : [])
      .filter((s) => s && typeof s.url === 'string' && /^https?:\/\//i.test(s.url))
      .map((s) => ({
        name: s.name || 'Subtitle',
        url: s.url,
        headers: (s.headers && typeof s.headers === 'object') ? { ...s.headers } : authHeaders
      }))
    remoteAudioTracks = (Array.isArray(remoteEp.audioTracks) ? remoteEp.audioTracks : [])
      .filter((a) => a && typeof a.url === 'string' && /^https?:\/\//i.test(a.url))
      .map((a) => ({
        name: a.name || 'Audio',
        label: a.label || a.name || 'Audio',
        language: a.language || a.lang || '',
        url: a.url,
        headers: (a.headers && typeof a.headers === 'object') ? { ...a.headers } : authHeaders
      }))
  } else {
    const html5Format = SUPPORTS.html5Player && streamQuality !== 'original' ? 'mp4' : ''
    const transcodeStart = streamQuality !== 'original' && resumeAt > 0 ? Math.floor(resumeAt) : 0
    externalStreamUrl = buildRemoteStreamUrl(activeBase, remoteEp.id, remoteStreamKey(cfg), {
      quality: streamQuality,
      startSec: transcodeStart,
      format: html5Format
    })
    if (!externalStreamUrl) return { ok: false, error: 'Invalid remote stream URL' }
    if (SUPPORTS.html5Player) {
      streamUrl = externalStreamUrl
    } else {
      const cleanBase = normalizeServerUrl(activeBase)
      const qs = new URLSearchParams()
      if (streamQuality === '720p' || streamQuality === '480p' || streamQuality === 'tv-compat') qs.set('quality', streamQuality)
      if (transcodeStart > 0) qs.set('start', String(transcodeStart))
      streamUrl = `${cleanBase}/remote/v1/stream/${encodeURIComponent(String(remoteEp.id).trim())}${qs.toString() ? `?${qs.toString()}` : ''}`
    }
    const cleanBase = normalizeServerUrl(activeBase)
    authHeaders = { Authorization: `Bearer ${remoteStreamKey(cfg)}` }

    remoteSubtitles = (remoteEp.subtitles || []).map((s) => ({
      name: s.name,
      url: `${cleanBase}/remote/v1/stream/${encodeURIComponent(String(remoteEp.id).trim())}/subtitles/${Number(s.index)}`,
      headers: authHeaders
    })).filter((s) => Number.isInteger(Number(s.url.split('/').pop())))
    remoteAudioTracks = (remoteEp.audioTracks || []).map((a) => ({
      name: a.name || 'Audio',
      label: a.label || a.name || 'Audio',
      language: a.language || a.lang || '',
      url: `${cleanBase}/remote/v1/stream/${encodeURIComponent(String(remoteEp.id).trim())}/audio/${Number(a.index)}`,
      headers: authHeaders
    })).filter((a) => Number.isInteger(Number(a.url.split('/').pop())))
  }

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
    remoteSupportsTranscode: Boolean(!isExternalStream && hostCanTranscode),
    ...(streamQuality === 'original' && resumeAt > 0 ? { startTime: resumeAt } : {}),
    ...(streamQuality !== 'original' && resumeAt > 0 ? { transcodeStartSec: Math.floor(resumeAt) } : {}),
    remoteSubtitles,
    ...(remoteAudioTracks.length ? { remoteAudioTracks } : {}),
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
  if (SUPPORTS.isAndroid && !SUPPORTS.isTV && !settings.value.enableExternal) {
    try { document.querySelector('.content-wrapper')?.requestFullscreen?.()?.catch?.(() => {}) } catch {}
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
  if (/offline/i.test(String(networkStatus.value || ''))) return false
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
 * Initialize background polling for the remote server library when configured.
 */
export function initRemoteServerClient () {
  if (initialized) return
  initialized = true
  // Restore TV/device pairing credentials carried across an account-sync reload into a newly created user DB.
  try {
    if (typeof sessionStorage !== 'undefined') {
      const rawCarry = sessionStorage.getItem('shiro:remoteServerCarryover')
      if (rawCarry) {
        sessionStorage.removeItem('shiro:remoteServerCarryover')
        const parsed = JSON.parse(rawCarry)
        const fresh = parsed && (Date.now() - (Number(parsed.savedAt) || 0)) < 120_000
        const carriedCfg = fresh ? normalizeRemoteServerConfig(parsed.remoteServer) : null
        const currentCfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
        if (carriedCfg && remoteServerConfigured(carriedCfg) && !remoteServerConfigured(currentCfg)) {
          const safeWizardSettings = parsed.wizardSettings && typeof parsed.wizardSettings === 'object' && !Array.isArray(parsed.wizardSettings)
            ? parsed.wizardSettings
            : null
          settings.value = {
            ...settings.value,
            ...(safeWizardSettings || {}),
            firstLaunchDone: true,
            remoteServer: {
              ...(settings.value?.remoteServer || {}),
              ...parsed.remoteServer,
              enabled: true
            }
          }
          if (parsed.wizardSeasonal && typeof parsed.wizardSeasonal === 'object' && !Array.isArray(parsed.wizardSeasonal)) {
            import('@/modules/seasonal/settings.js')
              .then((m) => m.updateSeasonalSettings?.(parsed.wizardSeasonal))
              .catch(() => {})
          }
        }
      }
    }
  } catch {}
  initOfflineCache()
  COMMON.onPairingLink?.((uri, fromApp) => {
    if (typeof uri === 'string' && uri.trim()) {
      handlePairingLink(uri.trim(), { fromApp: fromApp === true }).catch(() => {})
    }
  })

  let lastKey = ''
  let bgPaused = false
  const startPollingTimer = () => {
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = setInterval(() => {
      refreshRemoteLibrary({ quiet: true }).catch(() => {})
      const curCfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
      if (isShiroCompanionMode(curCfg.mode)) {
        syncRemoteProgress().catch(() => {})
        replayOfflineProgressQueue().catch(() => {}) // also what a PC refused while its own sync was switched off
        retryUnsentProfile().catch(() => {})
        exchangeSignIns().catch(() => {})
      }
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
        if (!relayTok || lastRelayKey !== relayKey) return
        return Promise.resolve(ANDROID.startWolRelay({ port: 8790, token: relayTok, mac: cfg.mac })).then((res) => {
          if (!res?.ok && lastRelayKey === relayKey) lastRelayKey = ''
        })
      }).catch(() => {
        if (lastRelayKey === relayKey) lastRelayKey = ''
      })
    }
  }

  const stopPollingTimer = () => {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  }
  const connectActiveRemote = (cfg, { allowAutoWake = false } = {}) => {
    const companion = isShiroCompanionMode(cfg.mode)
    if (!companion) disconnectRemoteEvents()
    testRemoteServerConnection(cfg.url, cfg.token).then((res) => {
      // Optional zero-friction auto-wake when Shiro opens and the PC is asleep (only when wake is reachable on this network).
      if (allowAutoWake && companion && !res?.ok && !res?.away && !res?.starting && cfg.autoWakeOnOpen) {
        const curAccess = evaluateRemoteNetworkAccess(cfg, remoteNetworkTransport.value)
        if (curAccess.canLocalWol || curAccess.canRemoteWake) {
          wakeRemotePc().catch(() => {})
        }
      }
    }).catch(() => {})
    refreshRemoteLibrary({ quiet: true }).catch(() => {})
    if (companion) {
      refreshRemoteDevices().catch(() => {})
      exchangeSignIns().catch(() => {})
      syncRemoteProgress().catch(() => {})
      if (settings.value?.remoteServer?.syncProfile !== false || settings.value?.remoteServer?.syncSettings === true) {
        syncRemoteProfile({ push: false }).catch(() => {})
      }
      connectRemoteEvents(cfg)
    }
    // Fallback safety poll at 3 min (SSE delivers real-time updates in milliseconds for Shiro PC).
    startPollingTimer()
  }

  const syncTimer = (cfg) => {
    syncWolRelay(cfg)
    const key = remoteServerConfigured(cfg)
      ? `${cfg.mode}|${cfg.url}|${cfg.fallbackUrl || ''}|${cfg.token}|${cfg.username || ''}|${cfg.password || ''}`
      : ''
    if (key === lastKey) return
    lastKey = key
    lastProgressSyncAt = 0
    forgetOtherServersLibrary(cfg)
    stopPollingTimer()
    if (!key) {
      disconnectRemoteEvents()
      remoteLibraryEpisodes.set([])
      remoteActiveDownloads.set([])
      remoteHostIndexUrl.set('')
      abilitiesReadFrom = ''
      remoteServerState.set({
        status: 'idle',
        awayReason: '',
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
    refreshRemoteNetworkTransport().then((net) => {
      if (lastKey !== key || bgPaused) return
      const access = evaluateRemoteNetworkAccess(cfg, net)
      if (access.away) {
        disconnectRemoteEvents()
        stopPollingTimer()
        setRemoteServerAway(cfg, access)
        return
      }
      connectActiveRemote(cfg, { allowAutoWake: true })
    }).catch(() => {
      if (lastKey !== key || bgPaused) return
      connectActiveRemote(cfg, { allowAutoWake: true })
    })
  }

  remoteServerConfig.subscribe(syncTimer)
  onAnimeProgressSaved((entry) => {
    const curCfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
    if (isShiroCompanionMode(curCfg.mode)) queueRemoteProgressPush(entry)
  })

  let clientProfilePushTimer = null
  const scheduleClientProfilePush = () => {
    const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
    if (!remoteServerConfigured(cfg) || !isShiroCompanionMode(cfg.mode)) return
    if (cfg.syncProfile === false && cfg.syncSettings !== true) return
    if (clientProfilePushTimer) clearTimeout(clientProfilePushTimer)
    clientProfilePushTimer = setTimeout(() => {
      clientProfilePushTimer = null
      const latestCfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
      if (!remoteServerConfigured(latestCfg) || !isShiroCompanionMode(latestCfg.mode)) return
      if (latestCfg.syncProfile === false && latestCfg.syncSettings !== true) return
      syncRemoteProfile({ push: true }).catch(() => {})
    }, 1000)
    clientProfilePushTimer.unref?.()
  }
  localList.onChange?.(({ source }) => {
    if (source === 'local') {
      markLocalProfileDirty(true)
      if (settings.value?.remoteServer?.syncProfile !== false) scheduleClientProfilePush()
    }
  })
  calendarSyncBridge.onChange?.(({ source }) => {
    if (source === 'local') {
      markLocalProfileDirty(true)
      if (settings.value?.remoteServer?.syncProfile !== false) scheduleClientProfilePush()
    }
  })
  onLocalNotesChange?.(({ source }) => {
    if (source === 'local') {
      markLocalProfileDirty(true)
      if (settings.value?.remoteServer?.syncProfile !== false) scheduleClientProfilePush()
    }
  })
  onAnimeProgressReset(() => {
    markLocalProfileDirty(true)
    if (settings.value?.remoteServer?.syncProfile !== false) scheduleClientProfilePush()
  })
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
        setLastSyncedSettingsJson('')
        saveProfileSync(configuredServerKey(), { libraryAt: 0, settingsAt: 0 })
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

  let wasSharing = sharesWatchProgress()
  settings.subscribe(() => {
    const isSharing = sharesWatchProgress()
    if (isSharing === wasSharing) return
    wasSharing = isSharing
    if (isSharing) return resumeProgressSharing().catch(() => {})
    flushRemoteProgressPush().catch(() => {}) // only puts aside what was about to be sent
    remoteHandoffState.set(null)
  })

  const handleTransportChange = (snapshot) => {
    const prevAway = remoteServerState.value?.status === 'away'
    const next = updateRemoteNetworkTransport(snapshot)
    const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
    if (!remoteServerConfigured(cfg) || bgPaused) return
    syncWolRelay(cfg)
    const access = evaluateRemoteNetworkAccess(cfg, next)
    if (stickyBaseUrl && !access.reachableUrls.includes(stickyBaseUrl)) {
      stickyBaseUrl = ''
    }
    if (access.away) {
      disconnectRemoteEvents()
      stopPollingTimer()
      setRemoteServerAway(cfg, access)
      return
    }
    if (prevAway || remoteServerState.value?.status !== 'connected') {
      replayOfflineProgressQueue().catch(() => {})
      connectActiveRemote(cfg, { allowAutoWake: false })
    }
  }

  if (SUPPORTS.isAndroid && typeof ANDROID.onNetworkTransportChange === 'function') {
    ANDROID.onNetworkTransportChange((ev) => {
      handleTransportChange(ev)
    })
  } else if (typeof navigator !== 'undefined') {
    try {
      const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection
      conn?.addEventListener?.('change', () => {
        const fallback = readBrowserNetworkTransportFallback()
        if (fallback.known) handleTransportChange(fallback)
      })
    } catch {}
  }

  // Replay offline watch progress whenever network returns.
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('online', () => {
      refreshRemoteNetworkTransport().then((net) => {
        const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
        if (!remoteServerConfigured(cfg) || bgPaused) return
        syncWolRelay(cfg)
        const access = evaluateRemoteNetworkAccess(cfg, net)
        if (access.away) {
          disconnectRemoteEvents()
          stopPollingTimer()
          setRemoteServerAway(cfg, access)
          return
        }
        replayOfflineProgressQueue().catch(() => {})
        refreshRemoteLibrary({ quiet: true }).catch(() => {})
      }).catch(() => {})
    })
  }

  // Android battery hygiene: pause SSE & background polling when app genuinely moves to background,
  // and immediately reconnect + sync when returning to foreground.
  // Note: Android VIEW deep-links (e.g. `shiro://pair`) and camera QR scans can deliver a transient
  // or out-of-order `appStateChange(false)` while the WebView is still visible in foreground, so we
  // confirm `document.visibilityState !== 'visible'` after a brief debounce and also recover on `visibilitychange`.
  let bgPauseTimer = null
  const clearBgPauseTimer = () => {
    if (bgPauseTimer) {
      clearTimeout(bgPauseTimer)
      bgPauseTimer = null
    }
  }
  const resumeFromForeground = ({ force = false } = {}) => {
    clearBgPauseTimer()
    const wasPaused = bgPaused
    bgPaused = false
    const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
    if (!remoteServerConfigured(cfg)) return
    syncWolRelay(cfg)
    const needsSse = isShiroCompanionMode(cfg.mode) && !remoteEventsConnected.value && !nativeSseSessionId && !sseAbort
    if (!wasPaused && !force && !needsSse) return
    refreshRemoteNetworkTransport().then((net) => {
      if (bgPaused) return
      const latestCfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
      if (!remoteServerConfigured(latestCfg)) return
      const access = evaluateRemoteNetworkAccess(latestCfg, net)
      if (access.away) {
        disconnectRemoteEvents()
        stopPollingTimer()
        setRemoteServerAway(latestCfg, access)
        return
      }
      connectActiveRemote(latestCfg, { allowAutoWake: false })
      replayOfflineProgressQueue().catch(() => {})
    }).catch(() => {})
  }
  ensureForegroundRemoteActive = resumeFromForeground

  let pendingBgPause = false
  const enterBackgroundPause = () => {
    clearBgPauseTimer()
    pendingBgPause = false
    if (bgPaused) return
    bgPaused = true
    disconnectRemoteEvents()
    stopPollingTimer()
  }

  if (SUPPORTS.isAndroid && typeof ANDROID.onAppStateChange === 'function') {
    ANDROID.onAppStateChange((state) => {
      const active = typeof state === 'boolean' ? state : Boolean(state?.isActive)
      if (active) {
        pendingBgPause = false
        resumeFromForeground()
        return
      }
      pendingBgPause = true
      clearBgPauseTimer()
      bgPauseTimer = setTimeout(() => {
        bgPauseTimer = null
        if (!pendingBgPause) return
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') return
        enterBackgroundPause()
      }, 1200)
      bgPauseTimer.unref?.()
    })
  }
  if (SUPPORTS.isAndroid && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        pendingBgPause = false
        resumeFromForeground()
      } else if (document.visibilityState === 'hidden' && pendingBgPause) {
        enterBackgroundPause()
      }
    })
  }
}
