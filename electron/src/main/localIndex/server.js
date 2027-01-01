/**
 * Embedded local index HTTP server for Shiro (runs inside Electron's main process).
 *
 * - Serves pre-indexed seed episodes (< 5 ms via O(1) byte-offset lookup) and disk-cached builds.
 * - Delegates cache misses to the installed extension's sandboxed Web Worker via `buildMiss`
 *   so untrusted extension code never executes in the Electron main process.
 * - Supports safe Tailscale exposure: binds to `127.0.0.1` + detected Tailscale IPv4 (100.64.0.0/10)
 *   without exposing the port on public Wi-Fi, or `0.0.0.0` when `exposeMode === 'lan'`.
 * - Contains zero hardcoded remote source or tracker domains; all seed/tracker URLs flow from
 *   the installed extension's configured sources manifest.
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { randomUUID } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createListStore, isPartOnly, isList, countReleases, resolutionOf, ANY } from './listStore.js'
import { createUpstreamHealth, isRefusedAddress } from './upstreamHealth.js'
import { silenceLimit, linesOf, jsonOf } from './streamLines.js'
import { OWN_NETWORK_NAME, usableIndexUrl } from '../../../../common/modules/homeNames.js'
import { shownHost } from '../../../../common/modules/urlSecrets.js'
import { openSeedStore, importSeed, compactLegacySeed, cleanupOrphanedSeedTemps, purgeSeedDir, getDirectoryDiskBytes, normalizeSeedUrl, fetchSeedChecked } from './seedStore.js'
import { detectNetworkAddresses, sanitizePort, sanitizeExposeMode, buildServerUrls } from './network.js'
import { listenHttpServer, closeHttpServer } from '../lib/httpServer.js'
import { readJsonKept, writeJsonAtomic } from '../atomicJson.js'

const DAY_MS = 86400_000

/** @see usableIndexUrl */
export const sanitizeUpstreamIndexUrl = usableIndexUrl

/** What went wrong, for status/settings replies: of an address only its server, and that without a key in its name. */
export const scrubLocalIndexError = (err) => String(err?.message || err).replace(/https?:\/\/(?:[^\s/?#"'<>()@]*@)?([^\s/?#"'<>()]+)[^\s"'<>()]*/gi, '$1').replace(/[\w-]+(?:\.[\w-]+)+/g, shownHost)

const ANILIST_ENDPOINT = 'https://graphql.anilist.co'
const ANILIST_MEDIA_QUERY = `query ($id: Int) {
  Media(id: $id, type: ANIME) {
    id idMal episodes duration format status
    title { romaji english native userPreferred }
    synonyms
    nextAiringEpisode { episode airingAt }
    relations { edges { relationType node { id format episodes title { romaji english native userPreferred } } } }
  }
}`
const ANILIST_AIRING_SCHEDULE_QUERY = `query ($page: Int, $perPage: Int, $from: Int, $to: Int) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { hasNextPage }
    airingSchedules(airingAt_greater: $from, airingAt_lesser: $to, sort: TIME) {
      airingAt
      episode
      media {
        id idMal episodes duration format status genres
        title { romaji english native userPreferred }
        synonyms
        nextAiringEpisode { episode airingAt }
        relations { edges { relationType node { id format episodes title { romaji english native userPreferred } } } }
      }
    }
  }
}`

async function queryAniList (query, variables, fetchImpl = fetch, state = null, nowFn = Date.now) {
  if (state && nowFn() < state.blockedUntil) {
    const err = new Error('AniList HTTP 429 (cooldown)')
    err.status = 429
    throw err
  }
  const res = await fetchImpl(ANILIST_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(15_000)
  })
  if (res.status === 429 && state) {
    const after = Number(res.headers?.get?.('retry-after'))
    state.blockedUntil = nowFn() + ((Number.isFinite(after) && after > 0 ? Math.min(after, 300) : 60) + 1) * 1000
  }
  if (!res.ok) {
    const err = new Error(`AniList HTTP ${res.status}`)
    err.status = res.status
    throw err
  }
  const body = await res.json()
  if ((Array.isArray(body?.errors) && body.errors.length) || !body?.data) {
    const err = new Error(body?.errors?.[0]?.message || 'AniList GraphQL error')
    err.status = body?.errors?.[0]?.status || res.status
    throw err
  }
  return body.data
}

/**
 * Fetch remote `sources.json` metadata (`seedUrl`, `seedMetaUrl`, `trackers`) dynamically from
 * the extension's configured `sourcesUrl`.
 * @param {string} sourcesUrl
 * @param {typeof fetch} [fetchImpl]
 */
export async function fetchManifestMetadata (sourcesUrl, fetchImpl = fetch) {
  const safeUrl = normalizeSeedUrl(sourcesUrl)
  if (!safeUrl) return { seedUrl: '', seedMetaUrl: '', trackers: [] }
  const isLoopback = (raw) => {
    try {
      const h = new URL(raw).hostname.replace(/^\[|\]$/g, '').toLowerCase()
      return h === '127.0.0.1' || h === 'localhost' || h === '::1'
    } catch {
      return false
    }
  }
  const manifestIsLoopback = isLoopback(safeUrl)
  const res = await fetchSeedChecked(safeUrl, { signal: AbortSignal.timeout(15_000) }, fetchImpl)
  if (!res.ok) throw new Error(`Sources manifest HTTP ${res.status}`)
  const body = await res.json()
  const rawSeedUrl = normalizeSeedUrl(body?.seedUrl || '')
  const rawSeedMetaUrl = normalizeSeedUrl(body?.seedMetaUrl || '')
  const seedUrl = rawSeedUrl && (manifestIsLoopback || !isLoopback(rawSeedUrl)) ? rawSeedUrl : ''
  const seedMetaUrl = rawSeedMetaUrl && (manifestIsLoopback || !isLoopback(rawSeedMetaUrl)) ? rawSeedMetaUrl : ''
  const trackers = Array.isArray(body?.trackers)
    ? body.trackers.map((t) => String(t || '').trim()).filter((t) => /^(?:udp|https?|wss?):\/\/[^\s]{3,240}$/i.test(t))
    : []
  return { seedUrl, seedMetaUrl, trackers }
}

/**
 * Create an embedded local index HTTP server.
 * @param {{
 *   dataDir: string,
 *   seedDir: string,
 *   port?: number,
 *   exposeMode?: 'local' | 'tailscale' | 'lan',
 *   sourcesUrl?: string,
 *   siteName?: string,
 *   autoCatchup?: boolean,
 *   refreshMinutes?: number,
 *   catchupMaxDays?: number,
 *   catchupMaxPages?: number,
 *   recheckWindowHours?: number,
 *   recheckMinAgeHours?: number,
 *   yieldMs?: number,
 *   getExtensionSnapshot?: () => { manifest?: object | null, code?: string | null, indexSetting?: string } | null,
 *   buildMiss?: (req: { anilistId: number, episode: number, media?: any, resolution?: string, fresh?: boolean, onProgress?: Function, onPartial?: Function }) => Promise<any>,
 *   resolveMedia?: (id: number) => Promise<any>,
 *   detectNetwork?: () => ReturnType<typeof detectNetworkAddresses>,
 *   fetchImpl?: typeof fetch,
 *   nowFn?: () => number,
 *   onStatusChange?: (status: any) => void,
 *   log?: (...args: any[]) => void
 * }} opts
 */
export function createEmbeddedLocalIndexServer (opts) {
  const dataDir = path.resolve(opts.dataDir)
  const seedDir = path.resolve(opts.seedDir)
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(seedDir, { recursive: true })
  cleanupOrphanedSeedTemps(seedDir)
  cleanupOrphanedSeedTemps(dataDir)

  let port = sanitizePort(opts.port, 8787)
  let exposeMode = sanitizeExposeMode(opts.exposeMode)
  let sourcesUrl = normalizeSeedUrl(opts.sourcesUrl || '')
  let upstreamUrl = sanitizeUpstreamIndexUrl(opts.upstreamUrl || '')
  const siteName = String(opts.siteName || 'Shiro Local Index').trim()
  // Low-friction local seed: finished seed entries serve permanently (`staleSeedFinishedDays = 0`),
  // while rolling-window background revalidation of older releases is handled by remote servers.
  // Callers (such as Android phones) can also pass `autoCatchup: false` to disable 3-min sweeps.
  let autoCatchup = opts.autoCatchup !== false
  const autoDeltaSync = opts.autoDeltaSync !== false
  const deltaSyncIntervalMs = Math.max(60_000, Number(opts.deltaSyncIntervalHours ?? 24) * 3600_000)
  const upstreamTimeoutMs = Math.max(500, Number(opts.upstreamTimeoutMs ?? 3500))
  /** For so long a list may take that keeps coming on a slow connection: silence is what tells that a server is gone. */
  const SLOW_LIST_MS = 60_000
  const streamFirstMs = Number(opts.streamFirstMs ?? Math.max(upstreamTimeoutMs, 4500))
  const streamIdleMs = Number(opts.streamIdleMs ?? 20_000)
  const syncIdleMs = Number(opts.syncIdleMs ?? 30_000)
  const upstreamCooldownMs = Math.max(1000, Number(opts.upstreamCooldownMs ?? 60_000))
  const refreshMinutes = opts.refreshMinutes !== undefined ? Number(opts.refreshMinutes) : 3
  const catchupMaxDays = Math.max(1, Number(opts.catchupMaxDays ?? 30))
  const catchupMaxPages = Math.max(1, Number(opts.catchupMaxPages ?? 20))
  const hotWindowHours = Math.max(0, Number(opts.hotWindowHours ?? 4))
  const emptyRetryMinutes = Math.max(1, Number(opts.emptyRetryMinutes ?? 5))
  const hotRecheckMinutes = Math.max(5, Number(opts.hotRecheckMinutes ?? 45))
  const recheckWindowHours = Math.max(0, Number(opts.recheckWindowHours ?? 48))
  const recheckMinAgeHours = Math.max(1, Number(opts.recheckMinAgeHours ?? 6))
  const staleAiringHours = Math.max(1, Number(opts.staleAiringHours ?? 24))
  const staleFinishedDays = Math.max(1, Number(opts.staleFinishedDays ?? 14))
  // Finished catalog rows from seed.tar.zst serve as a permanent offline/instant cache by default
  // (only refreshed when the user explicitly clicks Refresh, or when a show is still RELEASING).
  const staleSeedFinishedDays = Number(opts.staleSeedFinishedDays ?? 0)
  const yieldMs = opts.yieldMs !== undefined ? Math.max(0, Number(opts.yieldMs)) : 350
  const fetchImpl = opts.fetchImpl || fetch
  const nowFn = opts.nowFn || (() => Date.now())
  const detectNetwork = opts.detectNetwork || detectNetworkAddresses
  const log = opts.log || (() => {})

  const seedStore = openSeedStore(seedDir)
  let seedImporting = false
  let importAbort = null
  let importProgress = null
  let manifestTrackers = []
  let manifestTrackersAt = 0

  /** State files that were there but could not be read at the start: not written over before they can be. @type {Set<string>} */
  const unreadStates = new Set()
  function readState (file) {
    const { data, unread } = readJsonKept(file, { tries: 3 })
    if (unread) unreadStates.add(file)
    return data
  }
  function writeState (file, state) {
    try {
      if (unreadStates.has(file) && readJsonKept(file).unread) return
      unreadStates.delete(file)
      writeJsonAtomic(file, state, { pretty: true })
    } catch {}
  }

  const catchupStatePath = path.join(dataDir, 'catchup-state.json')
  function loadCatchupState () {
    const parsed = readState(catchupStatePath)
    return {
      lastCatchupAt: Number(parsed?.lastCatchupAt) || 0,
      lastCatchupRunAt: parsed?.lastCatchupRunAt || null,
      caughtUpTotal: Number(parsed?.caughtUpTotal) || 0
    }
  }
  const saveCatchupState = (state) => writeState(catchupStatePath, state)
  const catchupState = loadCatchupState()
  let catchupRunning = false
  let catchupPending = 0

  const deltaSyncStatePath = path.join(dataDir, 'delta-sync-state.json')
  function loadDeltaSyncState () {
    const parsed = readState(deltaSyncStatePath)
    return {
      cursorMs: Number(parsed?.cursorMs) || 0,
      lastSyncAt: Number(parsed?.lastSyncAt) || 0,
      broughtAt: Number(parsed?.broughtAt) || 0,
      totalSynced: Number(parsed?.totalSynced) || 0,
      lastCount: Number(parsed?.lastCount) || 0,
      lastError: parsed?.lastError ? errorText(parsed.lastError) : null,
      upstreamHost: String(parsed?.upstreamHost || ''),
      address: parsed?.address && typeof parsed.address === 'object' ? parsed.address : null
    }
  }
  // Which shows are asked for here, by the day: their saved lists stay when room is made (listStore.js `trim`).
  const ASKED_FOR_MS = 180 * DAY_MS
  /** Before this nobody was written down: no list goes until the viewer's shows have had the time to be asked for. */
  const ASKED_SINCE_MS = 14 * DAY_MS
  const askedStatePath = path.join(dataDir, 'asked-shows.json')
  const savedAsked = readState(askedStatePath)
  const askedState = { since: Math.min(Number(savedAsked?.since) || Infinity, nowFn()), trimmedAt: Number(savedAsked?.trimmedAt) || 0, shows: { ...(savedAsked?.shows || {}) } }
  let isAskedSaved = !!savedAsked
  let askedTimer = null
  function saveAsked () {
    isAskedSaved = true
    clearTimeout(askedTimer)
    askedTimer = null
    writeState(askedStatePath, askedState)
  }
  function noteAsked (id) {
    if (isRecent(askedState.shows[id], DAY_MS)) return
    askedState.shows[id] = nowFn()
    askedTimer ||= setTimeout(saveAsked, 5_000)
    askedTimer.unref?.()
  }

  const errorText = scrubLocalIndexError
  const saveDeltaSyncState = (state) => writeState(deltaSyncStatePath, state)
  const deltaSyncState = loadDeltaSyncState()
  let deltaSyncRunning = false
  let deltaSyncStartTimer = null
  let deltaSyncInterval = null
  let running = false
  let boundPort = port

  function getUpstreamHost (raw = upstreamUrl) {
    if (!raw) return ''
    try { return new URL(raw).host } catch { return '' }
  }

  function isSelfUpstream (raw = upstreamUrl) {
    if (!raw) return false
    try {
      const u = new URL(raw)
      const h = u.hostname.replace(/^\[|\]$/g, '').toLowerCase()
      const p = Number(u.port || (u.protocol === 'https:' ? 443 : 80))
      return (h === '127.0.0.1' || h === 'localhost' || h === '::1') && p === Number(running ? boundPort : port)
    } catch {
      return false
    }
  }

  function hasActiveUpstream () {
    return Boolean(upstreamUrl && !isSelfUpstream(upstreamUrl))
  }

  const upstream = createUpstreamHealth({
    nowFn,
    pauseMs: upstreamCooldownMs,
    getUrl: () => upstreamUrl,
    isActive: hasActiveUpstream,
    memory: deltaSyncState,
    save: () => saveDeltaSyncState(deltaSyncState),
    onChange: () => emitStatus()
  })

  /** Whether something was done at most so long ago. A time still to come was written down by a clock that was wrong and says nothing. */
  const isRecent = (at, ms) => at > 0 && nowFn() >= at && nowFn() - at < ms

  const mediaCache = new Map()
  const inflight = new Map()
  const inflightSubs = new Map()
  /** What is being built, also when everything was cleared in between: that is another list then. */
  const buildKeyOf = (id, ep, resolution) => `${lists.turn()}:${id}:${ep}:${resolution}`
  // When a list was last made anew, and when that last failed. It is not done again right away, but after a failure whoever asks may.
  const REFRESHED_FOR_MS = 10 * 60_000
  const FAILED_FOR_MS = 60_000
  const refreshedAt = new Map()
  const failedAt = new Map()
  const episodeKey = (id, ep, resolution) => `${id}:${ep}:${resolutionOf(resolution)}`
  const isWithin = (times, key, ms) => isRecent(times.get(key), ms)
  function noteRefresh (key, isDone) {
    const times = isDone ? refreshedAt : failedAt
    times.delete(key)
    times.set(key, nowFn())
    if (isDone) failedAt.delete(key)
    if (times.size > 500) times.delete(times.keys().next().value)
  }
  const anilistState = { blockedUntil: 0 }
  /** @type {Map<string, { id: number, ep: number, airingAt: number, media: any }>} */
  const recentScheduled = new Map()
  let lastFullRecheckDiscoveryAt = 0
  const FULL_RECHECK_DISCOVERY_MS = 30 * 60_000
  let askedAgainAt = 0 // when a server that is of no use was last asked whether it is back
  const queue = []
  let queueRunning = false
  let catchupStartTimer = null
  let catchupInterval = null
  let tailscaleWatchTimer = null

  let portInUse = false
  let lastError = null
  /** @type {http.Server[]} */
  let servers = []
  let tailscaleServer = null
  let attachedTailscaleIp = null

  const stats = {
    startedAt: null,
    seedEpisodes: seedStore.count
  }

  const lists = createListStore({ dataDir, seedStore, nowFn, getTrackers: () => manifestTrackers, log, getServerSince: () => upstream.since(), memoryMb: opts.memoryMb, diskMb: opts.diskMb })

  /** Once a day at most: the saved lists nobody asks for make room, in an app left open for weeks as well. */
  async function trimLists () {
    if (!running || unreadStates.has(askedStatePath) || isRecent(askedState.trimmedAt, DAY_MS)) return 0
    if (!isAskedSaved) saveAsked() // from now on it is known who asks
    if (!(nowFn() - askedState.since >= ASKED_SINCE_MS)) return 0
    askedState.trimmedAt = nowFn()
    for (const [id, at] of Object.entries(askedState.shows)) if (!(nowFn() - at < ASKED_FOR_MS)) delete askedState.shows[id]
    saveAsked()
    const removed = await lists.trim({ isNeeded: (id) => id in askedState.shows, neededForMs: ASKED_FOR_MS, hasServer: hasActiveUpstream(), isOver: () => !running })
    if (removed) {
      log(`${removed} saved lists nobody asked for were removed to make room`)
      emitStatus()
    }
    return removed
  }
  let trimTimer = null
  function scheduleTrim () {
    clearTimeout(trimTimer)
    trimTimer = setTimeout(() => { trimLists().catch(() => {}).finally(() => { if (running) scheduleTrim() }) }, Number(opts.trimEveryMs) || 30 * 60_000)
    trimTimer.unref?.()
  }

  async function refreshManifestTrackers () {
    if (!sourcesUrl) return
    if (Date.now() - manifestTrackersAt < 10 * 60_000) return
    manifestTrackersAt = Date.now()
    try {
      const meta = await fetchManifestMetadata(sourcesUrl, fetchImpl)
      if (meta.trackers.length) manifestTrackers = meta.trackers
    } catch {}
  }

  function getStatus () {
    const net = detectNetwork()
    const tailscaleAttached = exposeMode === 'lan'
      ? (running && !!net.tailscaleIp)
      : (running && exposeMode === 'tailscale' && !!attachedTailscaleIp && attachedTailscaleIp === net.tailscaleIp)
    const urls = buildServerUrls({
      port: running ? boundPort : port,
      tailscaleIp: net.tailscaleIp,
      lanIp: net.lanIp,
      exposeMode,
      tailscaleAttached
    })
    return {
      running,
      port: running ? boundPort : port,
      exposeMode,
      localUrl: urls.localUrl,
      tailscaleIp: net.tailscaleIp,
      tailscaleInterface: net.tailscaleInterface,
      tailscaleUrl: net.tailscaleIp ? `http://${net.tailscaleIp}:${running ? boundPort : port}` : null,
      tailscaleAttached,
      lanIp: net.lanIp,
      lanUrl: urls.lanUrl,
      seedReady: seedStore.ready,
      seedImporting,
      seedEpisodes: seedStore.count,
      seedFormat: seedStore.format || null,
      seedDiskBytes: getDirectoryDiskBytes(seedDir),
      seedMeta: seedStore.meta || null,
      importProgress,
      cachedFiles: lists.stats.cachedFiles,
      builtCount: lists.stats.builtCount,
      memHits: lists.stats.memHits,
      diskHits: lists.stats.diskHits,
      seedHits: lists.stats.seedHits,
      misses: lists.stats.misses,
      portInUse,
      lastError,
      catchup: {
        enabled: autoCatchup && !upstream.bringsEpisodes(),
        running: catchupRunning,
        pending: catchupPending,
        lastCatchupAt: catchupState.lastCatchupAt ? new Date(catchupState.lastCatchupAt * 1000).toISOString() : null,
        lastCatchupRunAt: catchupState.lastCatchupRunAt,
        caughtUpTotal: catchupState.caughtUpTotal
      },
      upstream: {
        configured: hasActiveUpstream(),
        host: shownHost(getUpstreamHost()),
        ...upstream.shown()
      },
      deltaSync: {
        enabled: hasActiveUpstream() && autoDeltaSync,
        syncing: deltaSyncRunning,
        intervalHours: Math.round(deltaSyncIntervalMs / 3600_000),
        cursorMs: deltaSyncState.cursorMs,
        lastSyncAt: deltaSyncState.lastSyncAt ? new Date(deltaSyncState.lastSyncAt).toISOString() : null,
        totalSynced: deltaSyncState.totalSynced,
        lastCount: deltaSyncState.lastCount,
        lastError: deltaSyncState.lastError
      }
    }
  }

  function emitStatus () {
    try { opts.onStatusChange?.(getStatus()) } catch {}
  }

  async function resolveMedia (id) {
    const now = nowFn()
    const hit = mediaCache.get(id)
    if (hit && now - hit.at < 6 * 3600_000) return hit.media
    if (typeof opts.resolveMedia === 'function') {
      const m = await opts.resolveMedia(id)
      if (m) {
        mediaCache.delete(id)
        mediaCache.set(id, { media: m, at: nowFn() })
        if (mediaCache.size > 500) mediaCache.delete(mediaCache.keys().next().value)
      }
      return m
    }
    const data = await queryAniList(ANILIST_MEDIA_QUERY, { id }, fetchImpl, anilistState, nowFn)
    const m = data?.Media || null
    if (m) {
      mediaCache.delete(id)
      mediaCache.set(id, { media: m, at: nowFn() })
      if (mediaCache.size > 500) mediaCache.delete(mediaCache.keys().next().value)
    }
    return m
  }

  async function buildEpisode (id, ep, { media = null, resolution = '1080', fresh = false, onProgress = null, onPartial = null } = {}) {
    const key = buildKeyOf(id, ep, resolution)
    if (!fresh) {
      const existing = lists.read(id, ep, resolution)
      if (existing && (!existing.outdated || typeof opts.buildMiss !== 'function')) return existing
    }
    if (typeof opts.buildMiss !== 'function') return null

    if (onProgress || onPartial) {
      let subs = inflightSubs.get(key)
      if (!subs) {
        subs = new Set()
        inflightSubs.set(key, subs)
      }
      subs.add({ onProgress, onPartial })
    }
    if (inflight.has(key)) return inflight.get(key)

    const notify = (kind, payload) => {
      const subs = inflightSubs.get(key)
      if (!subs) return
      for (const s of subs) {
        try {
          if (kind === 'progress' && typeof s.onProgress === 'function') s.onProgress(payload)
          if (kind === 'partial' && typeof s.onPartial === 'function') s.onPartial(payload)
        } catch {}
      }
    }

    const asked = lists.turn()
    const job = (async () => {
      notify('progress', { progress: 0.06, stage: 'Loading episode info…' })
      const m = media || await resolveMedia(id)
      if (!m) return null
      const payload = await opts.buildMiss({
        anilistId: id,
        episode: ep,
        media: m,
        resolution: resolution === ANY ? '' : resolution,
        fresh,
        onProgress: (evt) => notify('progress', evt),
        onPartial: (list) => notify('partial', list)
      })
      if (!payload || !payload.sections) return null
      return lists.keepBuilt(id, ep, payload, { resolution, asked })
    })().then((entry) => {
      if (fresh) noteRefresh(episodeKey(id, ep, resolution), !!entry)
      return entry
    }, (err) => {
      if (fresh) noteRefresh(episodeKey(id, ep, resolution), false)
      throw err
    }).finally(() => {
      inflight.delete(key)
      inflightSubs.delete(key)
    })
    inflight.set(key, job)
    return job
  }

  /**
   * The private server can be an index like this one with a server of its own, and in the end this very device. So a question says which
   * indexes it has come through, and one that comes round again is not passed on.
   */
  const instanceId = randomUUID()
  const cameThrough = new AsyncLocalStorage()
  const askServer = async (url, init) => {
    const res = await fetchImpl(url, { ...init, headers: { ...init.headers, 'x-shiro-index': [...(cameThrough.getStore() || []), instanceId].join(',') } })
    // Of a refusal or an error only its status is looked at: a long page left unread would keep the connection open.
    if (!res.ok || isRefusedAddress(res)) res.body?.cancel?.().catch(() => {})
    return res
  }

  /** In a short outage a list from here is shown as it is, unless it is only some of what the server was finding when it was lost, or has nothing in it. */
  const isGoodInOutage = (entry) => upstream.inOutage() && !entry.isPart && !lists.isEmpty(entry)

  function entryAgeMs (entry) {
    const ts = Date.parse(String(entry?.builtAt || ''))
    if (!Number.isFinite(ts) || ts <= 0) return Infinity
    return nowFn() - ts < -DAY_MS ? Infinity : Math.max(0, nowFn() - ts) // the server's clock can be a little ahead
  }

  /** Sparse seed entries (< 3 releases) trigger a background SWR refresh so incomplete seed snapshots (e.g. missing batches/groups) heal automatically. */
  const SPARSE_SEED_MIN_RELEASES = Number(opts.sparseSeedMinReleases ?? 3)
  function isSparseSeed (entry) {
    if (entry?.cacheSource !== 'seed' || !(SPARSE_SEED_MIN_RELEASES > 0)) return false
    try {
      const parsed = JSON.parse(entry.json)
      return countReleases(parsed) < SPARSE_SEED_MIN_RELEASES
    } catch {
      return false
    }
  }

  function isEntryStale (entry, mediaStatus = '') {
    if (!entry) return false
    // Looked for a while ago without finding anything: not again at once.
    if (entry.isPart) return !isRecent(entry.triedAt, emptyRetryMinutes * 60_000)
    if (isRecent(entry.triedAt, hotRecheckMinutes * 60_000)) return false
    if (entry.outdated) return true
    const status = String(mediaStatus || '').toUpperCase()
    if (entry.cacheSource === 'seed' && status !== 'RELEASING') {
      if (isSparseSeed(entry)) return true
      if (!(staleSeedFinishedDays > 0)) return false
      return entryAgeMs(entry) >= staleSeedFinishedDays * 86400_000
    }
    const ageMs = entryAgeMs(entry)
    if (lists.isEmpty(entry)) return ageMs >= EMPTY_LIST_MS
    const thresholdMs = status === 'RELEASING'
      ? staleAiringHours * 3600_000
      : staleFinishedDays * 86400_000
    return ageMs >= thresholdMs
  }

  const MAX_QUEUE_LENGTH = 64
  /** A list with nothing in it is looked for again after this, whoever asks. */
  const EMPTY_LIST_MS = 30 * 60_000

  function parseEpisodeParam (raw) {
    if (raw == null || raw === '') return 1
    const ep = Number(raw)
    if (!Number.isSafeInteger(ep) || ep < 1 || ep > 10000) return null
    return ep
  }

  function isLoopbackRemote (req) {
    const addr = String(req?.socket?.remoteAddress || '')
    return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
  }

  /** The app's page while it is worked on (the three webpack.config.cjs). Another program's page on this device is a stranger as well. */
  const DEV_PAGE = opts.isDevelopment !== true ? /^(?!)/ : new RegExp(`^https?://(?:localhost|127\\.0\\.0\\.1):(?:500[0-2]|${Number(process.env.SHIRO_DEV_PORT) || 5000})$`, 'i')

  const isOwnOrigin = (origin) => origin === 'file://' || // not "null": the app's own pages and workers send none, a frame in a sandbox on any site sends that
    /^(?:capacitor|ionic):\/\/localhost$/i.test(origin) ||
    /^https:\/\/localhost$/i.test(origin) || DEV_PAGE.test(origin)

  function corsHeadersFor (req) {
    const origin = String(req?.headers?.origin || '').trim()
    return isOwnOrigin(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {}
  }

  /**
   * @param {{ media?: any, fresh?: boolean, resolution?: string, isAsked?: boolean }} [o] `isAsked`: someone waits for it, so a failure
   *   a moment ago is no reason to leave it
   * @returns {'queued' | 'waiting' | 'recent' | 'full'} `waiting`: it is in the queue or being built already
   */
  function enqueue (id, ep, { media = null, fresh = false, resolution = '', isAsked = false } = {}) {
    const wanted = resolutionOf(resolution)
    const key = episodeKey(id, ep, wanted)
    if (queue.some((q) => q.id === id && q.ep === ep && q.resolution === wanted) || inflight.has(buildKeyOf(id, ep, wanted))) return 'waiting'
    if (fresh && ((isWithin(refreshedAt, key, REFRESHED_FOR_MS) && lists.read(id, ep, wanted)) || (!isAsked && isWithin(failedAt, key, FAILED_FOR_MS)))) return 'recent'
    if (queue.length >= MAX_QUEUE_LENGTH) return 'full'
    queue.push({ id, ep, media, fresh, resolution: wanted })
    drainQueue()
    return 'queued'
  }

  async function drainQueue () {
    if (queueRunning) return
    queueRunning = true
    try {
      while (queue.length && running) {
        const item = queue.shift()
        try {
          await buildEpisode(item.id, item.ep, { media: item.media, fresh: item.fresh === true, resolution: item.resolution })
        } catch (err) {
          lastError = errorText(err)
        }
      }
    } finally {
      queueRunning = false
    }
  }

  async function catchupSweep () {
    if (!autoCatchup || upstream.bringsEpisodes() || typeof opts.buildMiss !== 'function') return { built: 0, discovered: 0, skipped: 'disabled' }
    if (catchupRunning) return { built: 0, discovered: 0, skipped: 'already running' }
    catchupRunning = true
    catchupPending = 0
    const turn = lists.turn()
    /** Stopped, or everything was cleared: what is not done by now is not remembered as done. */
    const isOver = () => !running || turn !== lists.turn()
    if (hasActiveUpstream() && autoDeltaSync && nowFn() - askedAgainAt >= FULL_RECHECK_DISCOVERY_MS) {
      askedAgainAt = nowFn()
      // No use so far: ask once more before doing the server's work.
      await syncDeltaFromUpstream({ force: true }).catch(() => {})
      if (upstream.bringsEpisodes()) { catchupRunning = false; return { built: 0, discovered: 0, skipped: 'disabled' } }
    }
    let built = 0
    let discovered = 0
    let discoveryOk = true

    try {
      const nowMs = nowFn()
      const nowSec = Math.floor(nowMs / 1000)
      const floorSec = nowSec - catchupMaxDays * 86400

      if (catchupState.lastCatchupAt > nowSec + DAY_MS / 1000) catchupState.lastCatchupAt = 0 // from a clock that was wrong
      let cursorSec = Number(catchupState.lastCatchupAt) || 0
      if (!cursorSec) {
        const seedTs = seedStore.meta?.generatedAt ? Math.floor(Date.parse(seedStore.meta.generatedAt) / 1000) : 0
        cursorSec = seedTs > 0 ? Math.max(floorSec, Math.min(seedTs, nowSec)) : (nowSec - 48 * 3600)
      } else if (cursorSec < floorSec) {
        cursorSec = floorSec
      }

      const overlapSec = 6 * 3600
      const recheckFromSec = recheckWindowHours > 0 ? (nowSec - recheckWindowHours * 3600) : nowSec
      // Full 48h AniList discovery runs at most once per 30 min; intermediate 3-min sweeps only query newly aired
      // episodes since cursorSec (with a 30-min overlap) and reuse cached recentScheduled rows for local rechecks.
      const doFullDiscovery = !lastFullRecheckDiscoveryAt || (nowMs - lastFullRecheckDiscoveryAt >= FULL_RECHECK_DISCOVERY_MS) || recentScheduled.size === 0
      const incrementalFromSec = Math.max(floorSec, cursorSec - 1800)
      const fromSec = doFullDiscovery
        ? Math.max(floorSec, Math.min(cursorSec - overlapSec, recheckFromSec))
        : incrementalFromSec

      const scheduled = []
      const seen = new Set()
      let discoveryTruncated = false
      for (let page = 1; page <= catchupMaxPages; page++) {
        if (isOver()) { discoveryTruncated = true; break }
        try {
          const data = await queryAniList(ANILIST_AIRING_SCHEDULE_QUERY, { page, perPage: 50, from: fromSec, to: nowSec }, fetchImpl, anilistState, nowFn)
          const pageObj = data?.Page
          if (!pageObj) {
            discoveryOk = false
            break
          }
          const rows = Array.isArray(pageObj?.airingSchedules) ? pageObj.airingSchedules : []
          for (const row of rows) {
            const m = row?.media
            const id = Number(m?.id)
            const ep = Number(row?.episode)
            const airingAt = Number(row?.airingAt) || 0
            if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(ep) || ep <= 0) continue
            const k = `${id}:${ep}`
            recentScheduled.set(k, { id, ep, airingAt, media: m })
            if (seen.has(k)) continue
            seen.add(k)
            scheduled.push({ id, ep, airingAt, media: m })
          }
          if (!pageObj?.pageInfo?.hasNextPage || rows.length === 0) break
          if (page === catchupMaxPages) { discoveryTruncated = true; break }
          if (yieldMs > 0) await new Promise((r) => setTimeout(r, Math.max(yieldMs, 350)))
        } catch (err) {
          discoveryOk = false
          log('catchup discovery error:', err?.message || err)
          break
        }
      }
      if (discoveryOk && doFullDiscovery) {
        lastFullRecheckDiscoveryAt = nowMs
        if (!discoveryTruncated) {
          for (const [k, item] of recentScheduled) {
            if (item.airingAt >= fromSec && item.airingAt <= nowSec && !seen.has(k)) {
              recentScheduled.delete(k)
            }
          }
        }
      }
      // Merge still-in-window cached schedule items so hot/recheck passes still run without re-querying 48h from AniList every 3 min.
      for (const [k, item] of recentScheduled) {
        if (item.airingAt < recheckFromSec) {
          recentScheduled.delete(k)
          continue
        }
        if (!seen.has(k)) {
          seen.add(k)
          scheduled.push(item)
        }
      }
      scheduled.sort((a, b) => a.airingAt - b.airingAt)

      discovered = scheduled.length
      catchupPending = scheduled.length
      const minFreshMs = Math.max(2, refreshMinutes || 3) * 60_000
      const emptyRetryMs = emptyRetryMinutes * 60_000
      const hotRecheckMs = hotRecheckMinutes * 60_000
      const hotFromSec = hotWindowHours > 0 ? (nowSec - hotWindowHours * 3600) : nowSec
      const recheckMinAgeMs = recheckMinAgeHours * 3600_000

      let allBuildsOk = true
      let serverIsBack = false
      for (const item of scheduled) {
        if (isOver()) break
        if (upstream.bringsEpisodes()) { serverIsBack = true; break }
        catchupPending = Math.max(0, catchupPending - 1)
        const ageMs = lists.sinceLookedFor(item.id, item.ep)
        const isNewSinceCursor = item.airingAt > cursorSec
        const inHotWindow = item.airingAt >= hotFromSec
        const inRecheckWindow = item.airingAt >= recheckFromSec

        let shouldBuild = false
        if (ageMs === null) {
          shouldBuild = true
        } else if (isNewSinceCursor && ageMs >= minFreshMs) {
          shouldBuild = true
        } else if (inHotWindow) {
          const { recommended, usenet } = JSON.parse(lists.read(item.id, item.ep)?.json || '{}').sections || {}
          const hasRel = recommended?.length > 0 || usenet?.length > 0
          if (!hasRel && ageMs >= emptyRetryMs) shouldBuild = true
          else if (hasRel && ageMs >= hotRecheckMs) shouldBuild = true
        } else if (inRecheckWindow && ageMs >= recheckMinAgeMs) {
          shouldBuild = true
        }

        let itemOk = true
        if (shouldBuild) {
          itemOk = false
          try {
            const res = await buildEpisode(item.id, item.ep, { media: item.media, fresh: true })
            if (res) {
              built++
              catchupState.caughtUpTotal++
              itemOk = true
            }
          } catch {}
          if (!itemOk) allBuildsOk = false
          if (yieldMs > 0) await new Promise((r) => setTimeout(r, yieldMs))
        }

        if (isOver()) break
        // Advance cursor monotonically only while every preceding episode succeeded; if the
        // worker wasn't ready yet, hold the cursor so the next sweep retries losslessly.
        if (allBuildsOk && item.airingAt > catchupState.lastCatchupAt) {
          catchupState.lastCatchupAt = item.airingAt
          saveCatchupState(catchupState)
        }
      }

      if (isOver()) return { built, discovered, skipped: 'stopped' }
      if (discoveryOk && !discoveryTruncated && allBuildsOk && running && !serverIsBack && nowSec > catchupState.lastCatchupAt) {
        catchupState.lastCatchupAt = nowSec
      }
      catchupState.lastCatchupRunAt = new Date(nowFn()).toISOString()
      saveCatchupState(catchupState)
      emitStatus()
      return { built, discovered, lastCatchupAt: catchupState.lastCatchupAt }
    } finally {
      catchupRunning = false
      catchupPending = 0
    }
  }

  /** An answer of a server no longer in use is given to whoever asked, but not saved. */
  const turnOf = (asked, turn) => (asked === upstreamUrl ? turn : -1)
  const isTooLate = (err) => err?.name === 'TimeoutError'

  async function fetchUpstreamRank (id, ep, { cachedOnly = false, status = '', resolution = '' } = {}) {
    if (!hasActiveUpstream()) return { ok: false, skipped: true }
    if (upstream.isPaused()) return { ok: false, degraded: true }
    const asked = upstreamUrl
    const from = lists.turn()
    const askedAt = nowFn()
    const title = `${id}:${ep}`
    let hasConnected = false
    const params = new URLSearchParams()
    if (cachedOnly) params.set('cachedOnly', '1')
    if (status) params.set('status', status)
    if (resolution && resolution !== ANY) params.set('resolution', resolution)
    const qs = params.toString() ? `?${params.toString()}` : ''
    const limit = silenceLimit(SLOW_LIST_MS)
    limit.waitFor(upstreamTimeoutMs)
    try {
      const res = await askServer(`${asked}/anime/anilist/${id}/${ep}.rank.json${qs}`, {
        headers: { accept: 'application/json' },
        signal: limit.signal
      })
      hasConnected = true
      if (isRefusedAddress(res)) return upstream.refused(asked, res)
      if (res.ok) {
        const body = await jsonOf(res, limit, upstreamTimeoutMs)
        if (isList(body)) {
          upstream.ok(asked)
          if (!countReleases(body)) return { ok: false, miss: true } // it has found nothing: then this device looks
          // Asked this way for none in particular, a server gives the one for its usual resolution.
          const saved = lists.keepNewer(id, ep, body, { resolution: resolution === ANY ? '' : resolution, asked: turnOf(asked, from) })
          return {
            ok: true,
            entry: { ...saved, cacheSource: 'upstream' },
            stale: res.headers?.get?.('x-local-stale') === '1'
          }
        }
        return { ok: false, miss: true }
      }
      if (res.status === 404) {
        upstream.ok(asked)
        return { ok: false, miss: true }
      }
      if (res.status >= 500 || res.status === 429) {
        upstream.failed(asked, title, askedAt)
        return { ok: false, degraded: true, status: res.status }
      }
      return { ok: false, status: res.status }
    } catch (err) {
      if (hasConnected || isTooLate(err)) upstream.failed(asked, title, askedAt)
      else upstream.down(asked)
      return { ok: false, degraded: true, error: errorText(err) }
    } finally { limit.pause() }
  }

  async function fetchUpstreamPostRank (id, ep, { resolution = '1080', mediaStatus = '', hasLocalFallback = false } = {}) {
    if (!hasActiveUpstream()) return { ok: false, skipped: true }
    if (upstream.isPaused()) return { ok: false, degraded: true }
    const asked = upstreamUrl
    const from = lists.turn()
    const askedAt = nowFn()
    const title = `${id}:${ep}`
    let hasConnected = false
    const timeoutMs = hasLocalFallback || upstream.isDoubtful() ? upstreamTimeoutMs : Math.max(upstreamTimeoutMs, 20_000)
    const limit = silenceLimit(Math.max(SLOW_LIST_MS, timeoutMs))
    limit.waitFor(timeoutMs)
    try {
      const res = await askServer(`${asked}/rank`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ anilistId: id, episode: ep, prefs: { resolution: resolution === ANY ? '' : resolution }, mediaStatus }),
        signal: limit.signal
      })
      hasConnected = true
      // It can be a server that does not know this way to ask: the plain one tells whether the address is refused.
      if (res.status === 404 && isRefusedAddress(res)) return fetchUpstreamRank(id, ep, { status: mediaStatus, resolution })
      if (isRefusedAddress(res)) return upstream.refused(asked, res)
      if (res.ok) {
        const body = await jsonOf(res, limit, upstreamTimeoutMs)
        if (isList(body)) {
          upstream.ok(asked)
          if (!countReleases(body)) return { ok: false, miss: true } // it has found nothing: then this device looks
          const saved = lists.keepNewer(id, ep, body, { resolution, asked: turnOf(asked, from) })
          return { ok: true, entry: { ...saved, cacheSource: 'upstream' } }
        }
        return { ok: false, miss: true }
      }
      if (res.status === 404) {
        upstream.ok(asked)
        return { ok: false, miss: true }
      }
      if (res.status >= 500 || res.status === 429) {
        upstream.failed(asked, title, askedAt)
        return { ok: false, degraded: true }
      }
      return { ok: false }
    } catch (err) {
      if (hasConnected || isTooLate(err)) upstream.failed(asked, title, askedAt)
      else upstream.down(asked)
      return { ok: false, degraded: true, error: errorText(err) }
    } finally { limit.pause() }
  }

  /** What a running sync still has to bring is not wanted any more: it writes and remembers nothing from here on. */
  let syncTurn = 0
  /** @type {ReturnType<typeof silenceLimit> | null} */
  let syncPatience = null
  function dropRunningSync () {
    syncTurn++
    syncPatience?.giveUp()
    syncPatience = null
    deltaSyncRunning = false
  }

  /** For so long a sync goes on at most; the next one starts where it ended. */
  const SYNC_MAX_MS = Number(opts.syncMaxMs) || 20 * 60_000

  async function syncDeltaFromUpstream ({ force = false, maxPages = 10, limit = 250 } = {}) {
    if (!hasActiveUpstream()) return { skipped: 'no-upstream', synced: 0 }
    if (deltaSyncRunning) return { skipped: 'already-running', synced: 0 }
    const curHost = getUpstreamHost()
    // (Another address at the same server starts over as well, see upstreamHealth.js.)
    if (deltaSyncState.upstreamHost && deltaSyncState.upstreamHost !== curHost) {
      deltaSyncState.cursorMs = 0
      deltaSyncState.lastSyncAt = 0
      deltaSyncState.broughtAt = 0
    }
    // With pages still waiting it goes on every hour. Not on a phone, where that can be mobile data: there it brings some once a day, and
    // the rest when it is told that it may (`force`).
    if (!force && (isRecent(deltaSyncState.lastSyncAt, deltaSyncIntervalMs) || (opts.syncsOnceADay === true && isRecent(deltaSyncState.broughtAt, deltaSyncIntervalMs)))) {
      return { skipped: 'fresh', synced: 0, lastSyncAt: deltaSyncState.lastSyncAt }
    }

    deltaSyncRunning = true
    emitStatus()
    let synced = 0
    let pages = 0
    let moreWaiting = false
    let answered = false // the server is there, whatever it says
    const asked = upstreamUrl
    const turn = syncTurn
    const dropped = () => turn !== syncTurn
    const patience = syncPatience = silenceLimit(SYNC_MAX_MS)
    try {
      let cursor = Math.max(0, Number(deltaSyncState.cursorMs) || 0)
      let kept = cursor // where the next sync starts
      const safeLimit = Math.max(1, Math.min(500, Number(limit) || 250))
      const safeMaxPages = Math.max(1, Math.min(25, Number(maxPages) || 10))

      for (let p = 0; p < safeMaxPages; p++) {
        answered = false
        patience.waitFor(syncIdleMs)
        const res = await askServer(`${asked}/sync/delta.ndjson?since=${cursor}&limit=${safeLimit}`, {
          headers: { accept: 'application/x-ndjson, text/plain, */*' },
          signal: patience.signal
        })
        patience.pause()
        if (dropped()) return { skipped: 'stopped', synced }
        answered = res.status < 500 && res.status !== 429
        if (!res.ok || isRefusedAddress(res)) {
          // A bare 404 can also mean a server that knows no sync: a list tells the two apart.
          let noSync = false
          if (res.status === 404 && isRefusedAddress(res)) {
            answered = false
            const list = await askServer(`${asked}/anime/anilist/1/1.rank.json?cachedOnly=1`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(upstreamTimeoutMs) })
            if (dropped()) return { skipped: 'stopped', synced }
            answered = list.status < 500 && list.status !== 429
            if (!answered) throw new Error(`Upstream HTTP ${list.status}`) // busy or down: it said nothing about what it knows
            noSync = !isRefusedAddress(list) && (list.status === 404 || (list.ok && isList(await list.json().catch(() => null))))
          }
          if (isRefusedAddress(res) && !noSync) {
            upstream.refused(asked, res)
            throw new Error(upstream.isRefused() ? 'The index server did not accept this address' : `Upstream delta HTTP ${res.status}`)
          }
          if (res.status === 404) {
            // Older upstream server without /sync/delta.ndjson support: new episodes are looked for here, and it is tried again next cycle.
            upstream.ok(asked)
            upstream.knowsSync(asked, false)
            upstream.synced(asked, true)
            deltaSyncState.lastSyncAt = nowFn()
            deltaSyncState.lastCount = 0
            deltaSyncState.lastError = null
            deltaSyncState.upstreamHost = curHost
            saveDeltaSyncState(deltaSyncState)
            return { skipped: 'unsupported', synced: 0 }
          }
          throw new Error(`Upstream delta HTTP ${res.status}`)
        }
        // By the server's own clock, which its times come from. A file from the future comes along, but what is new until then is not
        // to be missed for it, so the next sync does not start there.
        const latest = (Date.parse(res.headers?.get?.('date') || '') || nowFn()) + DAY_MS
        if (kept > latest) { // written down by an earlier version
          await res.body?.cancel?.().catch(() => {})
          cursor = kept = deltaSyncState.cursorMs = 0
          p-- // that was no page
          continue
        }
        // Line by line, as they come: a phone has no room for a whole page. When the connection drops, what arrived until then is kept.
        let broken = false
        let hasBrought = false
        pages++
        let hasMore = false
        let complete = false
        let nextSince = cursor
        let nextKept = kept
        const goOnFrom = (at) => {
          if (at > nextSince) nextSince = at
          if (at > nextKept && at <= latest) nextKept = at
        }
        for await (const rawLine of linesOf(res.body, patience, syncIdleMs, () => { broken = true })) {
          if (dropped()) return { skipped: 'stopped', synced }
          const line = rawLine.trim()
          if (!line) continue
          // Unpacking and writing a page of lists takes about a second: let the window and requests in between.
          await new Promise((r) => setImmediate(r))
          if (dropped()) return { skipped: 'stopped', synced }
          let msg
          // A line that cannot be read is where the download broke off: nothing after it is counted as received.
          try { msg = JSON.parse(line) } catch { broken = true; break }
          if (msg?.type === 'ep') {
            const id = Number(msg.id)
            const ep = Number(msg.ep)
            const mt = Number(msg.mtimeMs) || 0
            if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(ep) || ep <= 0 || !isList(msg.payload)) continue
            if (!hasBrought) upstream.knowsSync(asked, true)
            if (!hasBrought) upstream.ok(asked) // a server that brings lists works, also when its page never comes to an end
            hasBrought = true
            if (countReleases(msg.payload)) { // nothing found there is nothing to keep
              // A list without a date is as old as its file.
              const dated = Date.parse(String(msg.payload.builtAt || '')) || !(mt > 0 && mt <= latest) ? msg.payload : { ...msg.payload, builtAt: new Date(mt).toISOString() }
              if (!lists.keepNewer(id, ep, dated, { mustSave: true }).kept) synced++
            }
            goOnFrom(mt)
          } else if (msg?.type === 'done') {
            complete = true
            hasMore = msg.hasMore === true
            goOnFrom(Number(msg.nextSince) || 0)
            break // it can leave the connection open
          }
        }
        if (dropped()) return { skipped: 'stopped', synced }
        // The cursor is a time and episodes can share one, so after a break the last time is asked for again.
        if (broken || !complete) {
          nextSince = Math.max(cursor, nextSince - 1)
          nextKept = Math.max(kept, nextKept - 1)
        }
        if (nextKept > kept) {
          kept = deltaSyncState.cursorMs = nextKept
          deltaSyncState.upstreamHost = curHost
          saveDeltaSyncState(deltaSyncState)
        }
        if (nextSince > cursor) cursor = nextSince
        else if (hasMore) throw new Error('Upstream delta did not advance')
        if (broken || !complete) {
          answered = hasBrought // it may have been closed without a word
          throw new Error('Upstream delta was cut short')
        }
        moreWaiting = hasMore
        if (!hasMore) break
        if (yieldMs > 0) await new Promise((r) => setTimeout(r, Math.min(yieldMs, 150)))
        if (dropped()) return { skipped: 'stopped', synced }
      }

      upstream.ok(asked)
      upstream.knowsSync(asked, true)
      upstream.synced(asked, true)
      // With pages still waiting the day is not done: the next hourly look goes on from the saved cursor.
      deltaSyncState.lastSyncAt = moreWaiting ? 0 : nowFn()
      if (!moreWaiting && nowFn() / 1000 > catchupState.lastCatchupAt) {
        // Everything up to now came from the server: a later look of our own starts here, not weeks back.
        catchupState.lastCatchupAt = Math.floor(nowFn() / 1000)
        saveCatchupState(catchupState)
      }
      if (synced > 0) deltaSyncState.broughtAt = nowFn()
      deltaSyncState.lastCount = synced
      deltaSyncState.totalSynced += synced
      deltaSyncState.lastError = null
      deltaSyncState.upstreamHost = curHost
      saveDeltaSyncState(deltaSyncState)
      if (synced > 0) log(`additive delta sync complete: +${synced} episodes (${pages} page${pages === 1 ? '' : 's'})`)
      return { ok: true, synced, pages, moreWaiting, cursorMs: deltaSyncState.cursorMs }
    } catch (err) {
      if (dropped()) return { skipped: 'stopped', synced }
      if (!answered) upstream.down(asked)
      upstream.synced(asked, synced > 0 && patience.isOver()) // over a slow connection it brings as much as the time allows, and goes on from there
      if (synced > 0 && patience.isOver()) deltaSyncState.broughtAt = nowFn() // one that broke off is tried again within the hour
      deltaSyncState.totalSynced += synced
      deltaSyncState.lastSyncAt = 0 // not done, also when it was asked for by hand on a day already done
      deltaSyncState.lastError = errorText(err)
      saveDeltaSyncState(deltaSyncState)
      log('additive delta sync failed:', deltaSyncState.lastError)
      return { ok: false, synced, error: deltaSyncState.lastError }
    } finally {
      patience.pause()
      if (!dropped()) deltaSyncRunning = false
      emitStatus()
    }
  }

  function sendJson (req, res, status, obj, extraHeaders = {}) {
    const body = typeof obj === 'string' ? obj : JSON.stringify(obj)
    const wantsGz = /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))
    const headers = {
      'content-type': 'application/json; charset=utf-8',
      ...corsHeadersFor(req),
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
      'x-content-type-options': 'nosniff',
      ...extraHeaders
    }
    if (wantsGz && body.length > 512) {
      headers['content-encoding'] = 'gzip'
      res.writeHead(status, headers)
      return res.end(zlib.gzipSync(Buffer.from(body, 'utf8')))
    }
    res.writeHead(status, headers)
    return res.end(body)
  }

  function sendCached (req, res, entry, extraHeaders = {}) {
    const wantsGz = /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))
    const headers = {
      'content-type': 'application/json; charset=utf-8',
      ...corsHeadersFor(req),
      'access-control-expose-headers': 'x-local-cache, x-local-stale, x-local-age-sec',
      'cache-control': 'public, max-age=60',
      'x-content-type-options': 'nosniff',
      'x-local-cache': entry.cacheSource || 'hit',
      ...extraHeaders
    }
    if (wantsGz) {
      headers['content-encoding'] = 'gzip'
      res.writeHead(200, headers)
      return res.end(entry.gz)
    }
    res.writeHead(200, headers)
    return res.end(entry.json)
  }

  async function readBody (req) {
    const chunks = []
    let bytes = 0
    for await (const chunk of req) {
      bytes += chunk.length
      if (bytes > 65536) throw Object.assign(new Error('body too large'), { status: 413 })
      chunks.push(chunk)
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { throw Object.assign(new Error('the body is no JSON'), { status: 400 }) }
  }

  /**
   * A live search at the private server, passed on line by line. It goes on when the viewer has left: what it finds is saved for the
   * next time.
   * @param {{ id: number, ep: number, resolution: string, fresh: boolean, body: any, writeLine: (line: any) => void }} o
   * @returns {Promise<{ isDone: boolean, isNew?: boolean, isPartSaved?: boolean }>} whether the finished list was sent; if not, this
   *   device has to find one. `isNew`: the server has looked for it now, it is no list that was there.
   *   `isPartSaved`: the server had found some before it was lost, they are saved for the two to be compared.
   */
  async function relayLiveSearch ({ id, ep, resolution, fresh, body, writeLine }) {
    const asked = upstreamUrl
    const askedAt = nowFn()
    const title = `${id}:${ep}`
    let hasConnected = false
    const from = lists.turn()
    const save = (list) => JSON.parse(lists.keepNewer(id, ep, list, { resolution, asked: turnOf(asked, from) }).json)
    const own = lists.read(id, ep, resolution)
    /** @type {any} the saved list the server shows while it looks for a newer one; if it never gets done, that was its answer */
    let shown = null
    /** @type {any} what it has found so far in a search that is not over */
    let part = null
    let isDone = false
    let isNew = false
    let isOld = false
    let gaveUp = false
    let heard = false

    // The server says at once that it is at work, so silence means that something hangs; whoever asks for a fresh look waits a little
    // longer. Each line gives it more time.
    const limit = silenceLimit(90_000)
    // It can be at work for long: whoever waits sees the list from here meanwhile.
    const showOwn = own && !fresh && !lists.isEmpty(own)
      ? setTimeout(() => writeLine({ type: 'partial', list: { ...JSON.parse(own.json), _swrStale: true }, stale: true }), streamFirstMs)
      : null

    const take = (line) => {
      let msg = null
      try { msg = JSON.parse(line) } catch {}
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return
      heard = true
      limit.waitFor(streamIdleMs)
      // It has nothing for this episode or could not finish: what this device finds is sent instead, not both.
      if (isList(msg.list)) upstream.ok(asked) // not before: a page or a broken answer comes with "200 OK" as well
      const hasFound = isList(msg.list) && countReleases(msg.list) > 0
      if (msg.type === 'error' || (msg.type === 'done' && !hasFound)) { gaveUp = true; return }
      if (msg.list && !hasFound) return
      if (hasFound) clearTimeout(showOwn)
      if (msg.type === 'done') {
        isDone = isNew = true
        msg.list = save(msg.list)
      } else if (msg.list) {
        if (msg.stale) shown = msg.list
        else part = msg.list
      }
      writeLine(msg)
    }

    try {
      limit.waitFor(!upstream.isDoubtful() && (!own || fresh) ? streamFirstMs * 2 : streamFirstMs)
      const res = await askServer(`${asked}/rank/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/x-ndjson, application/json' },
        body: JSON.stringify(body),
        signal: limit.signal
      })
      hasConnected = true
      if (res.status === 404) {
        // Refused, or a server that knows no live search: a plain question for the list tells the two apart.
        const plain = await fetchUpstreamRank(id, ep, { resolution, status: body?.mediaStatus || body?.query?.media?.status || '' })
        if (plain.ok) {
          // For whoever wants a newer one, or when the server says itself that it is old, this device looks as well.
          isDone = !fresh && !plain.stale
          isOld = !isDone
          writeLine(isDone ? { type: 'done', list: JSON.parse(plain.entry.json) } : { type: 'partial', list: { ...JSON.parse(plain.entry.json), _swrStale: true }, stale: true })
        }
      } else if (isRefusedAddress(res)) upstream.refused(asked, res)
      else if (res.status >= 500 || res.status === 429) upstream.failed(asked, title, askedAt)
      else if (res.ok && res.body) {
        let isCut = false
        for await (const line of linesOf(res.body, limit, 0, () => { isCut = true }, { onChunk: () => limit.waitFor(streamIdleMs) })) {
          take(line)
          if (isDone || gaveUp) break // it can leave the connection open
        }
        // It broke off before the list was there, or went silent. One that is at work all the time but takes too long is not down.
        if (!isDone && !gaveUp && !shown && !(isCut && heard && limit.isOver())) upstream.failed(asked, title, askedAt)
      }
    } catch (err) {
      if (hasConnected || isTooLate(err)) upstream.failed(asked, title, askedAt)
      else upstream.down(asked)
    } finally {
      limit.pause()
      clearTimeout(showOwn)
    }
    if (isDone) return { isDone, isNew }
    if (shown) {
      const { _swrStale, ...list } = shown
      save(list)
    }
    if (part) lists.addPart(id, ep, part, { resolution, asked: turnOf(asked, from) })
    // With its saved list the server has answered. With only some of a search this device looks as well, for the two to be compared.
    // Nor is that an answer for whoever asked for a newer one.
    if (!shown || fresh) return { isDone, isPartSaved: !!part, isOld }
    const saved = lists.read(id, ep, resolution)
    writeLine({ type: 'done', list: saved ? JSON.parse(saved.json) : shown })
    return { isDone: true }
  }

  /** @type {Map<string, { writers: Set<(line: any) => void>, list: any, progress: any, result: Promise<{ isDone: boolean, isNew?: boolean, isPartSaved?: boolean, isOld?: boolean }> | null }>} `isOld`: a list was shown and a newer one is wanted */
  const liveSearches = new Map()

  /**
   * Whoever asks the very same while the server is at work joins that search, and first gets what it has said last.
   * One that came here by way of other indexes is a search of its own: two that wait for each other would never end.
   * @param {Parameters<typeof relayLiveSearch>[0]} o
   */
  function joinLiveSearch (o) {
    const key = JSON.stringify([upstreamUrl, lists.turn(), cameThrough.getStore(), o.id, o.ep, o.resolution, o.fresh, o.body])
    const running = liveSearches.get(key)
    if (running) {
      for (const line of [running.progress, running.list]) if (line) o.writeLine(line)
      running.writers.add(o.writeLine)
      return running.result
    }
    /** @type {NonNullable<typeof running>} */
    const search = { writers: new Set([o.writeLine]), list: null, progress: null, result: null }
    liveSearches.set(key, search)
    const writeLine = (line) => {
      search[line.list ? 'list' : 'progress'] = line
      for (const write of search.writers) write(line)
    }
    search.result = relayLiveSearch({ ...o, writeLine }).finally(() => liveSearches.delete(key))
    return search.result
  }

  /**
   * Whether the one who asks may be a page from anywhere: one that says it is from elsewhere, or whose own name was made to lead here.
   * The owner's devices ask by an address, a name in their network or Tailscale's.
   */
  function isStranger (req) {
    const origin = String(req?.headers?.origin || '').trim()
    if (origin && !isOwnOrigin(origin)) return true
    // A picture or a link on another site brings no origin. What the app's own page and its workers ask for is always "cors" (measured).
    if (/^(?:cross|same)-site$/.test(String(req?.headers?.['sec-fetch-site'] || '')) && req.headers['sec-fetch-mode'] !== 'cors') return true
    // At an address in the network a browser leaves that out, but mostly names the page. One that hides both can start a search this way
    // without seeing anything of it; asking for more would shut out the devices and extensions there are.
    const [page, pageHost] = /^[a-z][\w+.-]*:\/\/([^/]*)/i.exec(String(req?.headers?.referer || '')) || []
    if (page && pageHost !== req.headers.host && !isOwnOrigin(page)) return true
    let name = ''
    try { name = new URL(`http://${req?.headers?.host || 'localhost'}`).hostname.toLowerCase().replace(/\.$/, '') } catch { return true }
    const isAddress = name.startsWith('[') || /^\d+(?:\.\d+){3}$/.test(name)
    return !isAddress && name.includes('.') && !OWN_NETWORK_NAME.test(name) && !/[a-z\d]\.ts\.net$/.test(name)
  }

  function requestOrigin (req) {
    const trustForwarded = isLoopbackRemote(req)
    const rawProto = trustForwarded ? String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() : ''
    const proto = rawProto === 'https' || rawProto === 'http' ? rawProto : 'http'
    const rawHost = trustForwarded
      ? String(req.headers['x-forwarded-host'] || req.headers.host || `127.0.0.1:${boundPort}`).split(',')[0].trim()
      : String(req.headers.host || `127.0.0.1:${boundPort}`).split(',')[0].trim()
    const safeHost = /^[A-Za-z0-9.\-:\[\]]+$/.test(rawHost) ? rawHost : `127.0.0.1:${boundPort}`
    return `${proto}://${safeHost}`
  }

  function handleRequest (req, res) {
    const through = String(req.headers['x-shiro-index'] || '').split(',').map((id) => id.trim()).filter((id) => /^[\da-f-]{36}$/.test(id))
    return cameThrough.run(through, () => answerRequest(req, res, through))
  }

  async function answerRequest (req, res, through) {
    try {
      let url
      try { url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`) } catch { return sendJson(req, res, 400, { error: 'no such address' }) }
      const parts = url.pathname.split('/').filter(Boolean)
      // It has been here before, or on the way for longer than anyone sets up on purpose: there is nothing more to be had.
      if (through.includes(instanceId) || through.length > 4) return sendJson(req, res, 404, { error: 'this index asked itself' })

      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          ...corsHeadersFor(req),
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'content-type'
        })
        return res.end()
      }

      if (req.method === 'GET' && parts.length === 1 && (parts[0] === 'health.json' || parts[0] === 'healthz')) {
        const about = { ok: true, mode: 'shiro-embedded' }
        // A page from anywhere learns no more than that: the rest tells of the owner's network, servers and folders.
        if (isStranger(req)) return sendJson(req, res, 200, about)
        const status = getStatus()
        // Where the snapshot came from is nobody else's: that address can hold a key.
        return sendJson(req, res, 200, { ...about, ...status, seedMeta: status.seedMeta && { ...status.seedMeta, seedUrl: undefined } })
      }

      // All the rest is for the owner's devices: the extension with its private addresses, what was looked for here, searches to be done.
      if (isStranger(req)) return sendJson(req, res, 403, { error: 'not for pages from elsewhere' })

      if (req.method === 'GET' && parts.length === 1 && parts[0] === 'site.json') {
        await refreshManifestTrackers()
        const origin = requestOrigin(req)
        return sendJson(req, res, 200, {
          brand: { name: siteName, origin },
          features: {
            releases: true,
            listFiles: false,
            rank: true,
            rankStream: true,
            requests: true,
            recent: true
          },
          endpoints: {
            rank: '/rank',
            rankStream: '/rank/stream',
            requests: '/requests',
            latest: '/latest.json',
            health: '/health.json',
            episode: '/anime/anilist/{id}/{ep}.json'
          },
          trackers: manifestTrackers,
          copy: {}
        })
      }

      if (req.method === 'GET' && parts.length === 1 && parts[0] === 'index.json') {
        const snap = opts.getExtensionSnapshot?.()
        if (snap?.manifest) {
          const origin = requestOrigin(req)
          const indexSetting = snap.indexSetting || snap.manifest?.setup?.localIndex?.indexSetting || 'indexUrl'
          const mainName = snap.code ? `sources/${snap.manifest.id || 'extension'}.js` : snap.manifest.main
          const entry = {
            ...snap.manifest,
            main: mainName,
            update: origin,
            settings: Array.isArray(snap.manifest.settings)
              ? snap.manifest.settings.map((s) => (s?.key === indexSetting ? { ...s, default: origin, placeholder: origin } : s))
              : snap.manifest.settings
          }
          delete entry.locale
          return sendJson(req, res, 200, [entry])
        }
      }

      if (req.method === 'GET' && parts.length === 2 && parts[0] === 'sources') {
        const snap = opts.getExtensionSnapshot?.()
        const expected = `${snap?.manifest?.id || 'extension'}.js`
        if (snap?.code && (parts[1] === expected || parts[1] === path.basename(String(snap?.manifest?.main || '')))) {
          const buf = Buffer.from(snap.code, 'utf8')
          res.writeHead(200, {
            'content-type': 'application/javascript; charset=utf-8',
            'x-content-type-options': 'nosniff',
            'cache-control': 'no-cache',
            ...corsHeadersFor(req),
            'content-length': buf.length
          })
          return res.end(buf)
        }
      }

      if (req.method === 'GET' && parts.length === 1 && parts[0] === 'latest.json') {
        return sendJson(req, res, 200, { updatedAt: catchupState.lastCatchupRunAt || stats.startedAt, events: lists.recentEvents })
      }

      if (req.method === 'GET' && parts.length === 2 && parts[0] === 'sync' && parts[1] === 'delta.ndjson') {
        const sinceRaw = Number(url.searchParams.get('since') || 0)
        const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? Math.floor(sinceRaw) : 0
        const limitRaw = Number(url.searchParams.get('limit') || 250)
        const limit = Math.max(1, Math.min(500, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 250))
        const root = path.join(dataDir, 'anilist')
        const items = []
        let looked = 0
        if (fs.existsSync(root)) {
          for (const d of fs.readdirSync(root, { withFileTypes: true })) {
            if (!d.isDirectory()) continue
            const id = Number(d.name)
            if (!Number.isSafeInteger(id) || id <= 0) continue
            const dirPath = path.join(root, d.name)
            for (const f of fs.readdirSync(dirPath)) {
              const m = /^(\d+)\.rank\.json\.gz$/.exec(f)
              if (!m) continue
              const ep = Number(m[1])
              if (!Number.isSafeInteger(ep) || ep <= 0) continue
              if (++looked % 100 === 0) await new Promise((r) => setImmediate(r)) // the window has its turn in between
              const full = path.join(dirPath, f)
              let mtimeMs = 0
              try { mtimeMs = Math.floor(fs.statSync(full).mtimeMs) } catch { continue }
              if (mtimeMs > since) items.push({ id, ep, mtimeMs, file: full })
            }
          }
        }
        items.sort((a, b) => (a.mtimeMs - b.mtimeMs) || (a.id - b.id) || (a.ep - b.ep))
        // The cursor is a time, so files that share the last one belong to the same page: the next page asks for later ones only.
        let end = Math.min(limit, items.length)
        while (end > 0 && end < items.length && items[end].mtimeMs === items[end - 1].mtimeMs) end++
        const hasMore = items.length > end
        const batch = items.slice(0, end)
        // Sent as it is read: a whole page would hold up the window for seconds, and whoever asks would take the silence for an outage.
        const page = async function * () {
          let nextSince = since
          let count = 0
          for (const it of batch) {
            if (it.mtimeMs > nextSince) nextSince = it.mtimeMs // an unreadable file is passed over, never waited on
            let payload = null
            try { payload = JSON.parse(zlib.gunzipSync(fs.readFileSync(it.file)).toString('utf8')) } catch {}
            if (!payload?.sections || isPartOnly(payload)) continue // some of a lost search is not a list for others
            count++
            yield `${JSON.stringify({ type: 'ep', id: it.id, ep: it.ep, mtimeMs: it.mtimeMs, payload })}\n`
            await new Promise((r) => setImmediate(r))
          }
          yield `${JSON.stringify({ type: 'done', serverTime: nowFn(), since, nextSince, hasMore, count })}\n`
        }
        const wantsGz = /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))
        res.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-store',
          ...corsHeadersFor(req),
          'x-content-type-options': 'nosniff',
          ...(wantsGz ? { 'content-encoding': 'gzip' } : {})
        })
        const steps = [Readable.from(page()), ...(wantsGz ? [zlib.createGzip()] : []), res]
        return await pipeline(steps).catch(() => {}) // whoever asked has left
      }

      const ALLOWED_RESOLUTIONS = new Set(['', '2160', '1080', '720', '540', '480', '360'])
      const parseResolution = (raw, fallback = '1080') => {
        if (raw == null || raw === '') return fallback
        const s = String(raw).replace(/p$/i, '').trim()
        return ALLOWED_RESOLUTIONS.has(s) ? s : fallback
      }

      if (req.method === 'GET' && parts[0] === 'anime' && parts[1] === 'anilist' && parts.length === 4) {
        const id = Number(parts[2])
        const m = /^(\d+)\.(rank\.json|json)$/.exec(parts[3])
        if (Number.isSafeInteger(id) && id > 0 && m) {
          const ep = parseEpisodeParam(m[1])
          if (ep == null) return sendJson(req, res, 400, { error: 'valid episode required' })
          noteAsked(id)
          const mediaStatus = url.searchParams.get('status') || ''
          const resolution = parseResolution(url.searchParams.get('resolution'), '')
          const cachedOnly = url.searchParams.get('cachedOnly') === '1'
          const noUpstream = url.searchParams.get('noUpstream') === '1'
          let upstreamResult = null
          if (hasActiveUpstream() && !noUpstream) {
            upstreamResult = await fetchUpstreamRank(id, ep, { cachedOnly, status: mediaStatus, resolution })
            if (upstreamResult.ok && upstreamResult.entry) {
              return sendCached(req, res, upstreamResult.entry, {
                'x-local-stale': upstreamResult.stale ? '1' : '0',
                'x-local-age-sec': '0'
              })
            }
          }
          const cached = lists.read(id, ep, resolution)
          if (cached) {
            const ageSec = Math.round(entryAgeMs(cached) / 1000)
            const emergency = Boolean(upstreamResult?.degraded) && isGoodInOutage(cached)
            const stale = emergency ? false : isEntryStale(cached, mediaStatus)
            if (stale && !cachedOnly && url.searchParams.get('noRevalidate') !== '1') {
              enqueue(id, ep, { fresh: true, resolution })
            }
            const served = emergency ? { ...cached, cacheSource: 'emergency-fallback' } : cached
            return sendCached(req, res, served, {
              'x-local-stale': stale ? '1' : '0',
              'x-local-age-sec': String(Number.isFinite(ageSec) ? ageSec : 0)
            })
          }
          if (cachedOnly) {
            return sendJson(req, res, 404, { error: 'cache miss', cachedOnly: true })
          }
          const wanted = resolution || '1080'
          const buildKey = buildKeyOf(id, ep, wanted)
          if (!inflight.has(buildKey) && inflight.size >= 8) {
            return sendJson(req, res, 429, { error: 'too many concurrent builds', retryAfterSeconds: 5 })
          }
          const built = await buildEpisode(id, ep, { resolution: wanted })
          if (built) return sendCached(req, res, built, { 'x-local-stale': '0', 'x-local-age-sec': '0' })
          return sendJson(req, res, 404, { error: 'not found' })
        }
      }

      if (req.method === 'POST' && parts.length === 2 && parts[0] === 'rank' && parts[1] === 'stream') {
        const ct = String(req.headers['content-type'] || '')
        if (!/^application\/json\b/i.test(ct)) {
          return sendJson(req, res, 415, { error: 'application/json content-type required' })
        }
        const body = await readBody(req)
        const id = Number(body?.anilistId)
        const ep = parseEpisodeParam(body?.episode)
        const resolution = body?.prefs?.resolution === '' ? ANY : parseResolution(body?.prefs?.resolution, '1080')
        let fresh = body?.fresh === true
        const swr = body?.swr !== false
        const mediaStatus = body?.mediaStatus || body?.query?.media?.status || ''
        if (!Number.isSafeInteger(id) || id <= 0) return sendJson(req, res, 400, { error: 'anilistId required' })
        if (ep == null) return sendJson(req, res, 400, { error: 'valid episode required' })
        noteAsked(id)
        const buildKey = buildKeyOf(id, ep, resolution)
        if (fresh && isWithin(refreshedAt, episodeKey(id, ep, resolution), REFRESHED_FOR_MS) && lists.read(id, ep, resolution)) fresh = false
        const isFull = () => !inflight.has(buildKey) && inflight.size >= 8
        const asksServer = hasActiveUpstream() && !upstream.isPaused()
        if (!asksServer && isFull() && (fresh || !lists.read(id, ep, resolution))) {
          return sendJson(req, res, 429, { error: 'too many concurrent builds', retryAfterSeconds: 5 })
        }
        res.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          ...corsHeadersFor(req),
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'content-type',
          'x-content-type-options': 'nosniff'
        })
        const writeLine = (obj) => {
          if (!res.writableEnded && !res.destroyed) {
            try { res.write(JSON.stringify(obj) + '\n') } catch {}
          }
        }
        const search = asksServer ? await joinLiveSearch({ id, ep, resolution, fresh, body: { ...body, fresh }, writeLine }) : null
        if (search?.isDone) {
          if (fresh && search.isNew) noteRefresh(episodeKey(id, ep, resolution), true)
          return res.end()
        }
        const looksHere = !!search?.isPartSaved || (!!search?.isOld && swr && typeof opts.buildMiss === 'function')
        if (!fresh && !looksHere) {
          let cached = null
          let cachedList = null
          try {
            cached = lists.read(id, ep, resolution)
            if (cached) cachedList = JSON.parse(cached.json)
          } catch {
            cached = null
            cachedList = null
          }
          if (cached && cachedList) {
            const emergency = isGoodInOutage(cached)
            const stale = !emergency && swr && typeof opts.buildMiss === 'function' && isEntryStale(cached, mediaStatus) && !isFull()
            if (!stale) {
              writeLine({ type: 'done', list: cachedList })
              return res.end()
            }
            // Stale-while-revalidate: deliver cached results immediately, then rebuild in the
            // background and send the complete refreshed list in one atomic update if the client
            // stays connected long enough (and always persist to disk for next time).
            if (!lists.isEmpty(cached)) writeLine({ type: 'partial', list: { ...cachedList, _swrStale: true }, stale: true })
            try {
              // Always resolve media authoritatively via resolveMedia(id) to prevent cache poisoning.
              const refreshed = await buildEpisode(id, ep, {
                media: null,
                resolution,
                fresh: true
              })
              if (refreshed) writeLine({ type: 'done', list: JSON.parse(refreshed.json), updated: true })
              else writeLine({ type: 'done', list: cachedList })
            } catch {
              writeLine({ type: 'done', list: cachedList })
            }
            return res.end()
          }
        }
        /** The search ends with what there is: what the server had found before it was lost, for one. */
        const sendSaved = (error) => {
          const saved = lists.read(id, ep, resolution)
          writeLine(saved && !lists.isEmpty(saved) ? { type: 'done', list: JSON.parse(saved.json) } : { type: 'error', error })
        }
        if (isFull()) { // the server had nothing, and here there is no room now
          sendSaved('too many concurrent builds')
          return res.end()
        }
        try {
          const built = await buildEpisode(id, ep, {
            media: null,
            resolution,
            fresh: fresh || looksHere,
            onProgress: (evt) => writeLine({ type: 'progress', ...evt }),
            onPartial: (list) => writeLine({ type: 'partial', list })
          })
          if (built) writeLine({ type: 'done', list: JSON.parse(built.json) })
          else sendSaved('no results')
        } catch (err) {
          sendSaved(errorText(err))
        }
        return res.end()
      }

      if (req.method === 'POST' && parts.length === 1 && parts[0] === 'rank') {
        const ct = String(req.headers['content-type'] || '')
        if (!/^application\/json\b/i.test(ct)) {
          return sendJson(req, res, 415, { error: 'application/json content-type required' })
        }
        const body = await readBody(req)
        const id = Number(body?.anilistId)
        const ep = parseEpisodeParam(body?.episode)
        const resolution = body?.prefs?.resolution === '' ? ANY : parseResolution(body?.prefs?.resolution, '1080')
        const mediaStatus = body?.mediaStatus || body?.query?.media?.status || ''
        if (!Number.isSafeInteger(id) || id <= 0) return sendJson(req, res, 400, { error: 'anilistId required' })
        if (ep == null) return sendJson(req, res, 400, { error: 'valid episode required' })
        noteAsked(id)
        const localHit = lists.read(id, ep, resolution)
        if (hasActiveUpstream()) {
          const up = await fetchUpstreamPostRank(id, ep, { resolution, mediaStatus, hasLocalFallback: Boolean(localHit) })
          if (up.ok && up.entry) return sendCached(req, res, up.entry, { 'x-local-stale': '0' })
        }
        if (localHit) {
          const emergency = isGoodInOutage(localHit)
          const stale = emergency ? false : isEntryStale(localHit, mediaStatus)
          if (stale) enqueue(id, ep, { fresh: true, resolution })
          const served = emergency ? { ...localHit, cacheSource: 'emergency-fallback' } : localHit
          return sendCached(req, res, served, { 'x-local-stale': stale ? '1' : '0' })
        }
        const buildKey = buildKeyOf(id, ep, resolution)
        if (!inflight.has(buildKey) && inflight.size >= 8) {
          return sendJson(req, res, 429, { error: 'too many concurrent builds', retryAfterSeconds: 5 })
        }
        const built = await buildEpisode(id, ep, { resolution })
        if (built) return sendCached(req, res, built, { 'x-local-stale': '0' })
        return sendJson(req, res, 404, { error: 'no results' })
      }

      if (req.method === 'POST' && parts.length === 1 && parts[0] === 'requests') {
        const ct = String(req.headers['content-type'] || '')
        if (!/^application\/json\b/i.test(ct)) {
          return sendJson(req, res, 415, { error: 'application/json content-type required' })
        }
        const body = await readBody(req)
        const id = Number(body?.anilistId)
        const ep = parseEpisodeParam(body?.episode)
        const fresh = body?.fresh === true
        if (!Number.isSafeInteger(id) || id <= 0) return sendJson(req, res, 400, { error: 'anilistId required' })
        if (ep == null) return sendJson(req, res, 400, { error: 'valid episode required' })
        noteAsked(id)
        if (!fresh) {
          const cached = lists.read(id, ep)
          if (cached && !(lists.isEmpty(cached) && isEntryStale(cached))) return sendJson(req, res, 200, { cached: true, episode: JSON.parse(cached.json) })
        }
        const queued = enqueue(id, ep, { fresh, isAsked: true })
        const recent = queued === 'recent' && lists.read(id, ep)
        if (recent) return sendJson(req, res, 200, { cached: true, episode: JSON.parse(recent.json) })
        if (queued === 'full') {
          return sendJson(req, res, 429, { error: 'build queue is full', retryAfterSeconds: 10 })
        }
        return sendJson(req, res, 202, {
          queued: true,
          retryAfterSeconds: 5,
          poll: `/anime/anilist/${id}/${ep}.rank.json`,
          queue: { position: queue.length, estimatedWaitSeconds: queue.length * 3 }
        })
      }

      return sendJson(req, res, 404, { error: 'not found', mode: 'shiro-embedded' })
    } catch (err) {
      if (res.headersSent) {
        try { res.end() } catch {}
        return
      }
      return sendJson(req, res, err?.status === 400 || err?.status === 413 ? err.status : 500, { error: errorText(err) })
    }
  }

  const listenOn = (bindHost, targetPort) =>
    listenHttpServer(handleRequest, bindHost, targetPort, (err) => log('[localIndex] server error:', err?.message || err))

  const closeServer = closeHttpServer

  let tailscaleSyncGen = 0
  let tailscaleSyncPromise = null

  async function syncTailscaleListener () {
    if (!running || exposeMode !== 'tailscale' || tailscaleSyncPromise) return
    const gen = tailscaleSyncGen
    const run = (async () => {
      const { tailscaleIp } = detectNetwork()
      if (tailscaleIp && attachedTailscaleIp === tailscaleIp && tailscaleServer) return

      if (tailscaleServer) {
        const old = tailscaleServer
        tailscaleServer = null
        attachedTailscaleIp = null
        servers = servers.filter((s) => s !== old)
        await closeServer(old)
      }

      if (!running || exposeMode !== 'tailscale' || gen !== tailscaleSyncGen) return
      if (tailscaleIp) {
        try {
          const res = await listenOn(tailscaleIp, boundPort)
          if (!running || exposeMode !== 'tailscale' || gen !== tailscaleSyncGen) {
            await closeServer(res.server)
            return
          }
          tailscaleServer = res.server
          attachedTailscaleIp = tailscaleIp
          servers.push(res.server)
          log(`attached Tailscale listener on http://${tailscaleIp}:${boundPort}`)
          emitStatus()
        } catch (err) {
          log(`could not bind Tailscale IP ${tailscaleIp}:${boundPort}:`, err?.message || err)
        }
      }
    })()
    tailscaleSyncPromise = run
    try { await run } finally {
      if (tailscaleSyncPromise === run) tailscaleSyncPromise = null
    }
  }

  async function downloadAndImportSeed ({ seedUrl: explicitSeedUrl = '', seedMetaUrl: explicitMetaUrl = '', force = false, onProgress = null } = {}) {
    if (seedImporting) return { skipped: true, alreadyImporting: true }
    seedImporting = true
    importAbort = new AbortController()
    lastError = null
    const report = (p) => {
      importProgress = p
      onProgress?.(p)
      emitStatus()
    }
    try {
      let resolvedSeedUrl = normalizeSeedUrl(explicitSeedUrl)
      let resolvedMetaUrl = normalizeSeedUrl(explicitMetaUrl)
      if (!resolvedSeedUrl && sourcesUrl) {
        report({ phase: 'meta', percent: 0, downloadedBytes: 0, totalBytes: 0, message: 'Reading index address from extension manifest…' })
        const meta = await fetchManifestMetadata(sourcesUrl, fetchImpl)
        resolvedSeedUrl = meta.seedUrl
        if (!resolvedMetaUrl) resolvedMetaUrl = meta.seedMetaUrl
        if (meta.trackers.length) manifestTrackers = meta.trackers
      }
      if (!resolvedSeedUrl) {
        throw new Error('The extension manifest does not provide a downloadable index snapshot.')
      }

      let ready = null
      const res = await importSeed({
        seedUrl: resolvedSeedUrl,
        seedMetaUrl: resolvedMetaUrl,
        seedDir,
        force,
        fetchImpl,
        signal: importAbort.signal,
        // "Ready" is said once the new index is open.
        onProgress: (p) => { if (p?.phase === 'ready') ready = p; else report(p) },
        // Windows cannot replace a file that is open. Closed only now, so the old index answers during the whole download.
        beforeReplace: () => seedStore.close(),
        log
      })
      seedStore.reload()
      stats.seedEpisodes = seedStore.count
      lists.forget()
      if (ready) report(ready)
      else emitStatus()
      return res
    } catch (err) {
      // Re-open previous seed if import failed or was cancelled.
      seedStore.reload()
      stats.seedEpisodes = seedStore.count
      // Cancelled is only what was cancelled here. A server that is too slow ends in an abort as well, and that is a failure.
      const cancelled = Boolean(importAbort?.signal?.aborted)
      const tooSlow = [err?.name, err?.cause?.name].some((name) => name === 'TimeoutError' || name === 'AbortError')
      const msg = tooSlow ? 'The server took too long to answer' : String(err?.message || err)
      if (cancelled) {
        lastError = null
        importProgress = null
        onProgress?.(null)
        emitStatus()
        return { skipped: true, cancelled: true }
      }
      lastError = errorText(msg)
      report({ phase: 'error', percent: 0, message: lastError })
      throw err
    } finally {
      seedImporting = false
      importAbort = null
      emitStatus()
    }
  }

  function cancelSeedImport () {
    if (importAbort) {
      try { importAbort.abort() } catch {}
    }
  }

  let compactInFlight = null
  function maybeCompactLegacySeed () {
    if (compactInFlight || seedImporting || !seedStore.hasLegacyUnpacked) return
    compactInFlight = compactLegacySeed(seedDir, { beforeReplace: () => seedStore.close(), log })
      .then((res) => {
        if (res?.compacted) {
          seedStore.reload()
          stats.seedEpisodes = seedStore.count
          lists.forget()
          emitStatus()
        }
      })
      .catch((err) => {
        log('legacy seed compaction failed:', err?.message || err)
        seedStore.reload()
      })
      .finally(() => { compactInFlight = null })
  }

  function purgeData ({ includeCache = true } = {}) {
    cancelSeedImport()
    dropRunningSync()
    seedStore.close()
    purgeSeedDir(seedDir)
    cleanupOrphanedSeedTemps(dataDir)
    lists.clear({ files: includeCache })
    refreshedAt.clear()
    failedAt.clear()
    queue.length = 0
    if (includeCache) {
      try { fs.rmSync(catchupStatePath, { force: true }) } catch {}
      try { fs.rmSync(deltaSyncStatePath, { force: true }) } catch {}
      try { fs.rmSync(askedStatePath, { force: true }) } catch {}
      clearTimeout(askedTimer)
      askedTimer = null
      Object.assign(askedState, { since: nowFn(), trimmedAt: 0, shows: {} })
      catchupState.lastCatchupAt = 0
      catchupState.lastCatchupRunAt = null
      catchupState.caughtUpTotal = 0
      deltaSyncState.cursorMs = 0
      deltaSyncState.lastSyncAt = 0
      deltaSyncState.broughtAt = 0
      deltaSyncState.totalSynced = 0
      deltaSyncState.lastCount = 0
      deltaSyncState.lastError = null
      deltaSyncState.upstreamHost = ''
      deltaSyncState.address = null
      upstream.reset()
    }
    stats.seedEpisodes = 0
    importProgress = null
    lastError = null
    emitStatus()
    return { purged: true, seedDiskBytes: getDirectoryDiskBytes(seedDir) }
  }

  /** Runs with a server set too: a look does nothing while the server brings the episodes, and takes over once it refuses. */
  function scheduleCatchupTimers () {
    if (catchupStartTimer) { clearTimeout(catchupStartTimer); catchupStartTimer = null }
    if (catchupInterval) { clearInterval(catchupInterval); catchupInterval = null }
    if (!running || !autoCatchup || !(refreshMinutes > 0) || typeof opts.buildMiss !== 'function') return
    catchupStartTimer = setTimeout(() => { catchupSweep().catch(() => {}) }, 15_000)
    catchupStartTimer.unref?.()
    catchupInterval = setInterval(() => { catchupSweep().catch(() => {}) }, refreshMinutes * 60_000)
    catchupInterval.unref?.()
  }

  function scheduleDeltaSyncTimers () {
    if (deltaSyncStartTimer) { clearTimeout(deltaSyncStartTimer); deltaSyncStartTimer = null }
    if (deltaSyncInterval) { clearInterval(deltaSyncInterval); deltaSyncInterval = null }
    if (!running || !autoDeltaSync || !hasActiveUpstream()) return
    deltaSyncStartTimer = setTimeout(() => { syncDeltaFromUpstream({ force: false }).catch(() => {}) }, 20_000)
    deltaSyncStartTimer.unref?.()
    deltaSyncInterval = setInterval(() => { syncDeltaFromUpstream({ force: false }).catch(() => {}) }, 60 * 60_000)
    deltaSyncInterval.unref?.()
  }

  /** Starting and stopping, one after the other: two at once would each close what the other one opened. */
  let lastTurn = Promise.resolve()
  function inTurn (change) {
    const done = lastTurn.then(change)
    lastTurn = done.then(() => {}, () => {})
    return done
  }

  async function start (overrides = {}) {
    // What it asks is set at once, like by the functions for it; where it listens only once it is its turn.
    if (overrides.sourcesUrl !== undefined) sourcesUrl = normalizeSeedUrl(overrides.sourcesUrl)
    if (overrides.upstreamUrl !== undefined) {
      upstreamUrl = sanitizeUpstreamIndexUrl(overrides.upstreamUrl)
      upstream.reset()
    }

    return inTurn(() => {
      if (overrides.port !== undefined) port = sanitizePort(overrides.port, port)
      if (overrides.exposeMode !== undefined) exposeMode = sanitizeExposeMode(overrides.exposeMode)
      return open()
    })
  }

  const portRetryMs = Number(opts.portRetryMs) || 60_000
  /** @type {ReturnType<typeof setTimeout> | null} */
  let portRetry = null
  const stopRetry = () => { if (portRetry) clearTimeout(portRetry); portRetry = null }

  async function open () {
    stopRetry()
    if (running) await close()
    portInUse = false
    lastError = null

    try {
      if (exposeMode === 'lan') {
        const res = await listenOn('0.0.0.0', port)
        servers = [res.server]
        boundPort = res.port
      } else {
        const local = await listenOn('127.0.0.1', port)
        servers = [local.server]
        boundPort = local.port
        if (exposeMode === 'tailscale') {
          const { tailscaleIp } = detectNetwork()
          if (tailscaleIp) {
            try {
              const ts = await listenOn(tailscaleIp, boundPort)
              tailscaleServer = ts.server
              attachedTailscaleIp = tailscaleIp
              servers.push(ts.server)
            } catch (err) {
              log(`Tailscale bind skipped (${tailscaleIp}:${boundPort}):`, err?.message || err)
            }
          }
          tailscaleWatchTimer = setInterval(() => { syncTailscaleListener().catch(() => {}) }, 30_000)
          tailscaleWatchTimer.unref?.()
        }
      }
      running = true
      stats.startedAt = new Date().toISOString()
      maybeCompactLegacySeed()
      if (sourcesUrl) refreshManifestTrackers().catch(() => {})
      scheduleCatchupTimers()
      scheduleDeltaSyncTimers()
      scheduleTrim()
      drainQueue() // what was still waiting when it stopped
      emitStatus()
      return getStatus()
    } catch (err) {
      for (const s of servers) await closeServer(s)
      servers = []
      tailscaleServer = null
      attachedTailscaleIp = null
      running = false
      if (err?.code === 'EADDRINUSE') {
        // The other program may only be there for a while.
        portRetry = setTimeout(() => { inTurn(() => (running || !portRetry ? undefined : open())).catch(() => {}) }, portRetryMs)
        portRetry.unref?.()
        portInUse = true
        lastError = `Port ${port} is already in use by another process.`
      } else {
        lastError = errorText(err)
      }
      emitStatus()
      throw err
    }
  }

  const stop = () => inTurn(close)

  async function close () {
    stopRetry()
    running = false
    tailscaleSyncGen++
    dropRunningSync()
    if (catchupStartTimer) { clearTimeout(catchupStartTimer); catchupStartTimer = null }
    if (catchupInterval) { clearInterval(catchupInterval); catchupInterval = null }
    if (deltaSyncStartTimer) { clearTimeout(deltaSyncStartTimer); deltaSyncStartTimer = null }
    if (deltaSyncInterval) { clearInterval(deltaSyncInterval); deltaSyncInterval = null }
    if (tailscaleWatchTimer) { clearInterval(tailscaleWatchTimer); tailscaleWatchTimer = null }
    clearTimeout(trimTimer)
    if (askedTimer) saveAsked()
    if (tailscaleSyncPromise) await tailscaleSyncPromise.catch(() => {})
    const active = servers
    servers = []
    tailscaleServer = null
    attachedTailscaleIp = null
    for (const s of active) await closeServer(s)
    lists.forget()
    emitStatus()
  }

  async function destroy () {
    cancelSeedImport()
    await stop()
    seedStore.close()
  }

  return {
    start,
    stop,
    destroy,
    purgeData,
    getStatus,
    readCached: lists.read,
    writeCached: lists.write,
    buildEpisode,
    catchupSweep,
    syncDelta: syncDeltaFromUpstream,
    downloadAndImportSeed,
    cancelSeedImport,
    syncTailscaleListener,
    setSourcesUrl (next) {
      sourcesUrl = normalizeSeedUrl(next)
      manifestTrackersAt = 0
    },
    setUpstreamUrl (next) {
      const before = upstreamUrl
      upstreamUrl = sanitizeUpstreamIndexUrl(next)
      if (upstreamUrl !== before) dropRunningSync() // the same address given again is no reason to stop, only to ask at once
      upstream.reset()
      scheduleCatchupTimers()
      scheduleDeltaSyncTimers()
      emitStatus()
    },
    setAutoCatchup (enabled) {
      autoCatchup = Boolean(enabled)
      scheduleCatchupTimers()
      emitStatus()
    }
  }
}
