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
import { mergeRemoteAnimeProgress, onAnimeProgressSaved } from '@/modules/anime/animeprogress.js'
import {
  normalizeServerUrl,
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

let pollTimer = null
let initialized = false
let inFlightLibrary = null
let progressPushTimer = null
let pendingProgress = new Map()
let lastProgressSyncAt = 0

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
  if (!filter.mediaId && lastProgressSyncAt > 0) params.set('since', String(Math.max(0, lastProgressSyncAt - 5000)))
  const qs = params.toString()
  try {
    const data = await fetchJson(`${cfg.url}/remote/v1/progress${qs ? `?${qs}` : ''}`, {
      token: cfg.token,
      timeoutMs: 6_000
    })
    const entries = Array.isArray(data?.entries) ? data.entries : []
    const merged = mergeRemoteAnimeProgress(entries)
    if (!filter.mediaId) lastProgressSyncAt = Date.now()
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

export async function flushRemoteProgressPush () {
  if (!pendingProgress.size) return { ok: true, pushed: 0 }
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg)) {
    pendingProgress.clear()
    return { ok: false, pushed: 0 }
  }
  const entries = [...pendingProgress.values()]
  pendingProgress.clear()
  try {
    await fetchJson(`${cfg.url}/remote/v1/progress`, {
      method: 'POST',
      token: cfg.token,
      body: { entries },
      timeoutMs: 6_000
    })
    return { ok: true, pushed: entries.length }
  } catch (err) {
    debug('flushRemoteProgressPush failed:', err?.message || err)
    return { ok: false, pushed: 0 }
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
      ...(item.tailscaleUrl ? { tailscaleUrl: normalizeServerUrl(item.tailscaleUrl) } : {})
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
 * Handle a `shiru://pair?url=...&code=...` URI (from QR code scan or clipboard paste).
 * @param {string} uri
 */
export async function handlePairingLink (uri) {
  const parsed = parsePairingUri(uri)
  if (!parsed) return { ok: false, error: 'Invalid pairing link' }
  const res = await pairWithRemoteServer(parsed.url, parsed.code)
  if (res.ok) toast.success(`Paired with ${res.serverName || 'PC'}`)
  else toast.error('Pairing failed', { description: res.error })
  return res
}

async function fetchJson (url, { method = 'GET', token = '', body = null, timeoutMs = 10_000 } = {}) {
  const headers = { accept: 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  if (body != null) headers['content-type'] = 'application/json'
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      method,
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
export async function pairWithRemoteServer (rawUrl, code) {
  const base = normalizeServerUrl(rawUrl)
  if (!base) return { ok: false, error: 'Enter the PC server address first.' }
  const cleanCode = String(code || '').replace(/\s+/g, '')
  if (!/^\d{6}$/.test(cleanCode)) return { ok: false, error: 'Enter the 6-digit pairing code shown on your PC.' }
  try {
    const data = await fetchJson(`${base}/remote/v1/pair`, {
      method: 'POST',
      body: { code: cleanCode },
      timeoutMs: 8_000
    })
    if (!data?.ok || !data?.token) {
      return { ok: false, error: data?.error || 'Pairing failed.' }
    }
    const prev = normalizeRemoteServerConfig(settings.value?.remoteServer)
    settings.value = {
      ...settings.value,
      remoteServer: {
        ...prev,
        enabled: true,
        mode: data.serverKind === 'anime-release-index' ? 'custom' : 'pc',
        url: base,
        token: data.token,
        serverName: String(data.serverName || prev.serverName || ''),
        serverKind: String(data.serverKind || 'shiru-pc')
      }
    }
    await testRemoteServerConnection(base, data.token)
    await refreshRemoteLibrary({ quiet: true })
    return { ok: true, serverName: data.serverName, serverKind: data.serverKind }
  } catch (err) {
    return { ok: false, error: err?.name === 'AbortError' ? 'Connection timed out.' : String(err?.message || err) }
  }
}

/**
 * Verify authentication and read server capabilities/status (`GET /remote/v1/status`).
 * @param {string} [overrideUrl]
 * @param {string} [overrideToken]
 */
export async function testRemoteServerConnection (overrideUrl, overrideToken) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  const base = normalizeServerUrl(overrideUrl ?? cfg.url)
  const token = String(overrideToken ?? cfg.token).trim()
  if (!base) return { ok: false, error: 'Enter a valid server address.' }
  if (!token) return { ok: false, error: 'Enter an access token or pair with a 6-digit code.' }

  remoteServerState.update((s) => ({ ...s, status: 'checking', error: '' }))
  try {
    const data = await fetchJson(`${base}/remote/v1/status`, { token, timeoutMs: 7_000 })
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
    // Persist detected server name/kind if changed
    if (serverName !== cfg.serverName || serverKind !== cfg.serverKind) {
      settings.value = {
        ...settings.value,
        remoteServer: { ...cfg, url: base, token, serverName, serverKind }
      }
    }
    return { ok: true, data }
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
export async function refreshRemoteLibrary ({ quiet = true } = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg)) {
    remoteLibraryEpisodes.set([])
    remoteActiveDownloads.set([])
    return { ok: false, reason: 'unconfigured' }
  }
  if (inFlightLibrary) return inFlightLibrary
  inFlightLibrary = (async () => {
    try {
      const data = await fetchJson(`${cfg.url}/remote/v1/library`, { token: cfg.token, timeoutMs: 10_000 })
      const episodes = Array.isArray(data?.episodes) ? data.episodes : []
      const activeDownloads = Array.isArray(data?.activeDownloads) ? data.activeDownloads : []
      remoteLibraryEpisodes.set(episodes)
      remoteActiveDownloads.set(activeDownloads)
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
    const data = await fetchJson(`${cfg.url}/remote/v1/downloads`, {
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
export async function playRemoteEpisode (remoteEp, { media = null, episode = null, navigate = true } = {}) {
  const cfg = normalizeRemoteServerConfig(settings.value?.remoteServer)
  if (!remoteServerConfigured(cfg) || !remoteEp?.id) {
    return { ok: false, error: 'Remote episode unavailable' }
  }
  const streamUrl = buildRemoteStreamUrl(cfg.url, remoteEp.id, cfg.token)
  if (!streamUrl) return { ok: false, error: 'Invalid remote stream URL' }

  const remoteSubtitles = (remoteEp.subtitles || []).map((s) => ({
    name: s.name,
    url: buildRemoteSubtitleUrl(cfg.url, remoteEp.id, s.index, cfg.token)
  })).filter((s) => !!s.url)

  const ep = episode != null && Number.isFinite(Number(episode)) ? Number(episode) : Number(remoteEp.episode)
  const { nowPlaying, files } = await import('@/components/MediaHandler.svelte')

  nowPlaying.set({
    remoteFile: true,
    localFile: true,
    ...(media ? { media } : {}),
    ...(Number.isFinite(ep) ? { episode: ep } : {})
  })

  const fileObj = {
    name: remoteEp.name || `Episode ${ep}.mkv`,
    url: streamUrl,
    size: Number(remoteEp.size) || 0,
    length: Number(remoteEp.size) || 0,
    remoteFile: true,
    localFile: true,
    remoteEpisodeId: remoteEp.id,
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

  let lastKey = ''
  const syncTimer = (cfg) => {
    const key = remoteServerConfigured(cfg) ? `${cfg.url}|${cfg.token}` : ''
    if (key === lastKey) return
    lastKey = key
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (!key) {
      remoteLibraryEpisodes.set([])
      remoteActiveDownloads.set([])
      remoteServerState.set({
        status: 'idle',
        error: '',
        serverName: '',
        serverKind: '',
        capabilities: { download: false, stream: false, pairing: false, delete: false },
        counts: { episodes: 0, activeDownloads: 0 },
        lastSyncedAt: 0
      })
      return
    }
    refreshRemoteLibrary({ quiet: true }).catch(() => {})
    syncRemoteProgress().catch(() => {})
    pollTimer = setInterval(() => {
      refreshRemoteLibrary({ quiet: true }).catch(() => {})
      syncRemoteProgress().catch(() => {})
    }, 90_000)
    pollTimer.unref?.()
  }

  remoteServerConfig.subscribe(syncTimer)
  onAnimeProgressSaved((entry) => queueRemoteProgressPush(entry))
}
