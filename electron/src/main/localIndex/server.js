/**
 * Embedded local index HTTP server for Shiru (runs inside Electron's main process).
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
import { createHash } from 'node:crypto'
import { openSeedStore, importSeed, compactLegacySeed, cleanupOrphanedSeedTemps, purgeSeedDir, getDirectoryDiskBytes, normalizeSeedUrl, fetchSeedChecked } from './seedStore.js'
import { detectNetworkAddresses, sanitizePort, sanitizeExposeMode, buildServerUrls, isTailscaleIPv4 } from './network.js'
import { listenHttpServer, closeHttpServer } from '../lib/httpServer.js'

function isPrivateOrLoopbackHost (hostname) {
  const h = String(hostname || '').trim().replace(/^\[|\]$/g, '').toLowerCase()
  if (!h) return false
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true
  if (isTailscaleIPv4(h)) return true
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h)
  if (!m) return false
  const [a, b] = [Number(m[1]), Number(m[2])]
  if (a === 10 || a === 127) return true
  if (a === 192 && b === 168) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  return false
}

/**
 * Validate and normalize an external upstream index URL (HTTPS on any host, or HTTP on
 * loopback/LAN/Tailscale). Preserves path prefixes (e.g. secret capability paths) and strips
 * trailing slashes and credentials.
 * @param {unknown} raw
 * @returns {string}
 */
export function sanitizeUpstreamIndexUrl (raw) {
  const text = String(raw || '').trim().replace(/\/+$/, '')
  if (!text) return ''
  try {
    const u = new URL(text)
    if (u.username || u.password) return ''
    if (u.protocol === 'https:') {
      const pathname = u.pathname.replace(/\/+$/, '')
      return `${u.origin}${pathname}`
    }
    if (u.protocol === 'http:' && isPrivateOrLoopbackHost(u.hostname)) {
      const pathname = u.pathname.replace(/\/+$/, '')
      return `${u.origin}${pathname}`
    }
    return ''
  } catch {
    return ''
  }
}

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
  const siteName = String(opts.siteName || 'Shiru Local Index').trim()
  // Low-friction local seed: finished seed entries serve permanently (`staleSeedFinishedDays = 0`),
  // while rolling-window background revalidation of older releases is handled by remote servers.
  // Callers (such as Android phones) can also pass `autoCatchup: false` to disable 3-min sweeps.
  let autoCatchup = opts.autoCatchup !== false
  const autoDeltaSync = opts.autoDeltaSync !== false
  const deltaSyncIntervalMs = Math.max(60_000, Number(opts.deltaSyncIntervalHours ?? 24) * 3600_000)
  const upstreamTimeoutMs = Math.max(500, Number(opts.upstreamTimeoutMs ?? 3500))
  const streamFirstMs = Number(opts.streamFirstMs ?? Math.max(upstreamTimeoutMs, 4500))
  const streamIdleMs = Number(opts.streamIdleMs ?? 20_000)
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

  const catchupStatePath = path.join(dataDir, 'catchup-state.json')
  function loadCatchupState () {
    try {
      if (fs.existsSync(catchupStatePath)) {
        const parsed = JSON.parse(fs.readFileSync(catchupStatePath, 'utf8'))
        if (parsed && typeof parsed === 'object') {
          return {
            lastCatchupAt: Number(parsed.lastCatchupAt) || 0,
            lastCatchupRunAt: parsed.lastCatchupRunAt || null,
            caughtUpTotal: Number(parsed.caughtUpTotal) || 0
          }
        }
      }
    } catch {}
    return { lastCatchupAt: 0, lastCatchupRunAt: null, caughtUpTotal: 0 }
  }
  function saveCatchupState (state) {
    try {
      const tmp = `${catchupStatePath}.tmp.${process.pid}`
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n')
      fs.renameSync(tmp, catchupStatePath)
    } catch {}
  }
  const catchupState = loadCatchupState()
  let catchupRunning = false
  let catchupPending = 0

  const deltaSyncStatePath = path.join(dataDir, 'delta-sync-state.json')
  function loadDeltaSyncState () {
    try {
      if (fs.existsSync(deltaSyncStatePath)) {
        const parsed = JSON.parse(fs.readFileSync(deltaSyncStatePath, 'utf8'))
        if (parsed && typeof parsed === 'object') {
          return {
            cursorMs: Number(parsed.cursorMs) || 0,
            lastSyncAt: Number(parsed.lastSyncAt) || 0,
            totalSynced: Number(parsed.totalSynced) || 0,
            lastCount: Number(parsed.lastCount) || 0,
            lastError: parsed.lastError || null,
            upstreamHost: String(parsed.upstreamHost || ''),
            address: parsed.address && typeof parsed.address === 'object' ? parsed.address : null
          }
        }
      }
    } catch {}
    return { cursorMs: 0, lastSyncAt: 0, totalSynced: 0, lastCount: 0, lastError: null, upstreamHost: '', address: null }
  }
  function saveDeltaSyncState (state) {
    try {
      const tmp = `${deltaSyncStatePath}.tmp.${process.pid}`
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n')
      fs.renameSync(tmp, deltaSyncStatePath)
    } catch {}
  }
  const deltaSyncState = loadDeltaSyncState()
  let deltaSyncRunning = false
  let deltaSyncStartTimer = null
  let deltaSyncInterval = null
  let upstreamDownUntil = 0
  let running = false
  let boundPort = port
  let upstreamStatus = firstStatus()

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

  /**
   * The index answers a missing episode with JSON; the gate in front of it answers a wrong private address with a bare 404.
   * Without this the app took a changed address for "nothing found" and quietly served ever older data.
   */
  function isRefusedAddress (res) {
    // A page with a sign-in form instead of an answer is a gate as well, whatever status it comes with.
    if (res?.ok && /\bhtml\b/i.test(String(res.headers?.get?.('content-type') || ''))) return true
    return res?.status === 401 || res?.status === 403 ||
      (res?.status === 404 && !/\bjson\b/i.test(String(res.headers?.get?.('content-type') || '')))
  }

  /** Before the server is asked in this session: an address it refused last time is still refused. */
  function firstStatus () {
    if (!hasActiveUpstream()) return 'off'
    return knownAddress().refused ? 'refused' : 'ready'
  }

  /** What is known of the address in use, kept over a restart. The address is a key, so only its fingerprint is written down. */
  function knownAddress () {
    const id = createHash('sha256').update(upstreamUrl).digest('hex').slice(0, 16)
    if (deltaSyncState.address?.id !== id) {
      deltaSyncState.lastSyncAt = 0 // the last sync was with another address, or with another key at the same server
      deltaSyncState.address = { id, worked: false, refused: false, refusedSince: 0, downSince: 0 }
    }
    return deltaSyncState.address
  }

  function markUpstreamOk (asked) {
    if (asked !== upstreamUrl) return // the answer of an address no longer in use
    upstreamDownUntil = 0
    slowInRow = 0
    const address = knownAddress()
    if (!address.worked || address.refusedSince || address.downSince) {
      address.worked = true
      address.refused = false
      address.refusedSince = 0
      address.downSince = 0
      saveDeltaSyncState(deltaSyncState)
    }
    if (upstreamStatus === 'ok') return
    upstreamStatus = 'ok'
    emitStatus()
  }

  function markUpstreamDown (asked) {
    if (asked !== upstreamUrl) return // the answer of an address no longer in use
    upstreamDownUntil = nowFn() + upstreamCooldownMs
    if (upstreamStatus !== 'refused') upstreamStatus = 'degraded' // only an answer takes a refusal back, not a lost connection
    const address = knownAddress()
    if (!address.downSince) {
      address.downSince = nowFn()
      saveDeltaSyncState(deltaSyncState)
    }
    emitStatus()
  }

  /**
   * No answer in time. One can be a title the server has to look for first, so a server known to work is only left out for a while
   * after a second in a row; any other failure counts at once.
   */
  let slowInRow = 0
  function markUpstreamSilent (asked, err) {
    const address = knownAddress()
    if (err?.name === 'TimeoutError' && asked === upstreamUrl && address.worked && !address.downSince && ++slowInRow < 2) return
    markUpstreamDown(asked)
  }

  function isDownForLong () {
    const { downSince } = knownAddress()
    return downSince > 0 && nowFn() - downSince >= OUTAGE_TAKEOVER_MS
  }

  /** The server is down for a while. A refused address or one silent for hours does not just pass: then the local lists must keep renewing. */
  function inOutage () {
    return hasActiveUpstream() && upstreamStatus !== 'refused' && nowFn() < upstreamDownUntil && !isDownForLong()
  }

  /**
   * Whether new episodes come from the server, so this device need not look for them itself. An address it keeps refusing brings
   * none, nor does one that has not answered for hours; one refusal or a short outage passes and is no reason to rebuild days of
   * lists here.
   */
  function serverBringsEpisodes () {
    return hasActiveUpstream() && !isDownForLong() && (upstreamStatus !== 'refused' || nowFn() - knownAddress().refusedSince < REFUSAL_GRACE_MS)
  }

  /** @param {Response} res the answer it was refused with */
  function markUpstreamRefused (asked, res) {
    if (asked !== upstreamUrl) return { ok: false, degraded: true } // the answer of an address no longer in use
    const address = knownAddress()
    // A page in place of an answer, from an address that has worked: the network asks for a sign-in (a hotel, a train), not the server.
    if (address.worked && res?.ok) {
      markUpstreamDown(asked)
      return { ok: false, degraded: true }
    }
    const again = address.refusedSince > 0 && nowFn() - address.refusedSince >= upstreamCooldownMs
    if (!address.refusedSince) {
      address.refusedSince = nowFn()
      saveDeltaSyncState(deltaSyncState)
    }
    upstreamDownUntil = nowFn() + upstreamCooldownMs
    // An address that has worked is given a second try before the screen calls it refused; until then it counts as an outage.
    if (upstreamStatus !== 'refused') upstreamStatus = address.worked && !again ? 'degraded' : 'refused'
    if (upstreamStatus === 'refused' && !address.refused) {
      address.refused = true
      deltaSyncState.lastSyncAt = 0 // today's sync no longer says that all is well
      saveDeltaSyncState(deltaSyncState)
    }
    emitStatus()
    return { ok: false, degraded: true, refused: true }
  }

  function hasActiveUpstream () {
    return Boolean(upstreamUrl && !isSelfUpstream(upstreamUrl))
  }

  const mem = new Map()
  const mediaCache = new Map()
  const inflight = new Map()
  const inflightSubs = new Map()
  const lastRevalidateAt = new Map()
  const anilistState = { blockedUntil: 0 }
  /** @type {Map<string, { id: number, ep: number, airingAt: number, media: any }>} */
  const recentScheduled = new Map()
  let lastFullRecheckDiscoveryAt = 0
  const FULL_RECHECK_DISCOVERY_MS = 30 * 60_000
  let askedAgainAt = 0 // when a server that is of no use was last asked whether it is back
  const REFUSAL_GRACE_MS = 30 * 60_000
  const OUTAGE_TAKEOVER_MS = 6 * 3600_000
  const queue = []
  let queueRunning = false
  let catchupStartTimer = null
  let catchupInterval = null
  let tailscaleWatchTimer = null
  const recentEvents = []

  let portInUse = false
  let lastError = null
  /** @type {http.Server[]} */
  let servers = []
  let tailscaleServer = null
  let attachedTailscaleIp = null

  const stats = {
    startedAt: null,
    cachedFiles: 0,
    seedEpisodes: seedStore.count,
    builtCount: 0,
    memHits: 0,
    diskHits: 0,
    seedHits: 0,
    misses: 0
  }

  /** The viewer wants no resolution before others. (Nothing said at all is 1080p, which lists are sorted for unless someone asks otherwise.) */
  const ANY = 'any'
  const resolutionOf = (value) => (value === ANY ? ANY : /^(\d{3,4})p?$/i.exec(String(value || '').trim())?.[1] || '1080')

  /** Each resolution has a list of its own. The one for 1080p has the plain name, and only that one is passed on to other devices. */
  function rankFilePath (id, ep, resolution = '') {
    const wanted = resolutionOf(resolution)
    return path.join(dataDir, 'anilist', String(id), wanted === '1080' ? `${ep}.rank.json.gz` : `${ep}.rank.${wanted}.json.gz`)
  }

  function countDiskFiles () {
    let n = 0
    const root = path.join(dataDir, 'anilist')
    if (!fs.existsSync(root)) return 0
    for (const d of fs.readdirSync(root, { withFileTypes: true })) {
      if (!d.isDirectory()) continue
      for (const f of fs.readdirSync(path.join(root, d.name))) {
        if (/\.rank\.(?:\w+\.)?json\.gz$/.test(f)) n++
      }
    }
    return n
  }
  stats.cachedFiles = countDiskFiles()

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
      cachedFiles: stats.cachedFiles,
      builtCount: stats.builtCount,
      memHits: stats.memHits,
      diskHits: stats.diskHits,
      seedHits: stats.seedHits,
      misses: stats.misses,
      portInUse,
      lastError,
      catchup: {
        enabled: autoCatchup && !serverBringsEpisodes(),
        running: catchupRunning,
        pending: catchupPending,
        lastCatchupAt: catchupState.lastCatchupAt ? new Date(catchupState.lastCatchupAt * 1000).toISOString() : null,
        lastCatchupRunAt: catchupState.lastCatchupRunAt,
        caughtUpTotal: catchupState.caughtUpTotal
      },
      upstream: {
        configured: hasActiveUpstream(),
        host: getUpstreamHost(),
        status: !hasActiveUpstream() ? 'off' : (upstreamStatus !== 'refused' && nowFn() < upstreamDownUntil ? 'degraded' : upstreamStatus),
        degradedUntil: upstreamDownUntil > nowFn() ? new Date(upstreamDownUntil).toISOString() : null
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

  /** @param {string} file */
  function readSaved (file) {
    try {
      const gz = fs.readFileSync(file)
      const json = zlib.gunzipSync(gz).toString('utf8')
      // The file's own time is when it was saved here; a list taken from another index can have been built long before.
      const savedMs = fs.statSync(file).mtimeMs
      const list = JSON.parse(json)
      const builtMs = Date.parse(String(list?.builtAt || ''))
      return { json, gz, builtAt: new Date(builtMs > 0 ? Math.min(builtMs, savedMs) : savedMs).toISOString(), cacheSource: 'hit' }
    } catch { return null }
  }

  /** What is saved for a resolution. The usual list is better than none, and there at once. */
  function readSavedFor (id, ep, resolution) {
    const usual = () => readSaved(rankFilePath(id, ep))
    const own = resolutionOf(resolution) === '1080' ? null : readSaved(rankFilePath(id, ep, resolution))
    // New episodes are looked for in the usual list only: without a list of its own, or when more was found since then, it is shown until
    // that one is built (again).
    const other = usual()
    if (!own) return other && resolutionOf(resolution) !== '1080' ? { ...other, outdated: true } : other
    if (!other || Date.parse(other.builtAt) <= Date.parse(own.builtAt)) return own
    const list = JSON.parse(own.json)
    // There can always be fewer of one resolution: more is only what was not there yet when this list was built.
    const hasMore = countReleases(JSON.parse(other.json)) > Math.max(countReleases(list), Number(list.usualReleases) || 0)
    return hasMore ? { ...other, outdated: true } : own
  }

  function readCached (id, ep, resolution = '') {
    const resTag = String(resolution || '').replace(/p$/i, '').trim()
    const key = resTag ? `${id}:${ep}:${resTag}` : `${id}:${ep}`
    const hit = mem.get(key)
    if (hit) {
      // Refresh LRU recency on hit so hot episodes are not evicted ahead of cold ones.
      mem.delete(key)
      mem.set(key, hit)
      stats.memHits++
      return hit
    }
    const saved = readSavedFor(id, ep, resTag)
    if (saved) {
      mem.set(key, saved)
      if (mem.size > 500) mem.delete(mem.keys().next().value)
      stats.diskHits++
      return saved
    }
    if (seedStore.ready) {
      const payload = seedStore.getRankPayload(id, ep, { trackers: manifestTrackers, resolution: resTag === ANY ? '' : resTag })
      if (payload) {
        const wrapped = { ...payload, anilistId: id, episode: ep, builtAt: payload.seededAt || new Date().toISOString() }
        const json = JSON.stringify(wrapped)
        const gz = zlib.gzipSync(Buffer.from(json, 'utf8'))
        const entry = { json, gz, builtAt: wrapped.builtAt, cacheSource: 'seed' }
        mem.set(key, entry)
        if (mem.size > 500) mem.delete(mem.keys().next().value)
        stats.seedHits++
        return entry
      }
    }
    stats.misses++
    return null
  }

  /** What the private server sends is only used and passed on when it has the shape of a list. A section it names but leaves empty is dropped. */
  function isList (list) {
    if (!list?.sections || typeof list.sections !== 'object' || Array.isArray(list.sections)) return false
    for (const [name, section] of Object.entries(list.sections)) if (section == null) delete list.sections[name]
    const sections = Object.values(list.sections)
    return sections.length > 0 && sections.every((section) => Array.isArray(section) && section.every((release) => !!release && typeof release === 'object'))
  }

  const countReleases = (payload) => Object.entries(payload?.sections || {}).reduce((sum, [name, list]) => sum + (name !== 'raw' && Array.isArray(list) ? list.length : 0), 0)

  /** A list as it is sent, without saving it. */
  function unsaved (id, ep, payload) {
    const json = JSON.stringify({ ...payload, anilistId: id, episode: ep })
    return { json, gz: zlib.gzipSync(Buffer.from(json, 'utf8')), builtAt: new Date(Date.parse(String(payload?.builtAt || '')) || nowFn()).toISOString(), kept: true }
  }

  /** Counts how often everything was cleared: an answer to a question from before is not saved any more. */
  let clearings = 0

  /**
   * Saves a list from the server, unless this device built a newer one while the server was away: then that one is given back. What
   * could be found here in an outage can be little or nothing, so a newer list with fewer releases does not count as better.
   */
  function keepNewer (id, ep, payload, { resolution = '', asked = clearings, mustSave = false } = {}) {
    if (asked !== clearings) return unsaved(id, ep, payload)
    const own = readSaved(rankFilePath(id, ep, resolution))
    const theirs = payload?.undated ? NaN : Date.parse(String(payload?.builtAt || ''))
    if (own) {
      const list = JSON.parse(own.json)
      // One without a date says nothing about its age: it only takes the place of another such, and any list takes its place.
      const isNewer = !list.undated && (!theirs || Date.parse(own.builtAt) > Math.min(theirs, nowFn()))
      if (isNewer && countReleases(list) >= countReleases(payload)) return { ...own, kept: true }
    }
    return mustSave ? writeCached(id, ep, payload, { fromUpstream: true, resolution }) : saveOrGive(id, ep, payload, { fromUpstream: true, resolution })
  }

  /** A full disk or a locked folder is no reason to keep a list from whoever asked for it. */
  function saveOrGive (id, ep, payload, o) {
    try { return writeCached(id, ep, payload, o) } catch (err) {
      log('could not save a list:', err?.code || err?.message || err)
      return unsaved(id, ep, payload)
    }
  }

  /**
   * @param {{ fromUpstream?: boolean }} [o] `fromUpstream`: the list was built elsewhere, so it keeps the time it was built
   *   there. Stamping it with the download time made week-old lists count as fresh once the upstream was gone.
   */
  function writeCached (id, ep, payload, { fromUpstream = false, resolution = '' } = {}) {
    const upstreamBuiltMs = fromUpstream ? Date.parse(String(payload?.builtAt || '')) : NaN
    const wrapped = {
      ...payload,
      anilistId: id,
      episode: ep,
      builtAt: new Date(upstreamBuiltMs > 0 ? Math.min(upstreamBuiltMs, nowFn()) : nowFn()).toISOString(),
      ...(fromUpstream && !(upstreamBuiltMs > 0) ? { undated: true } : {})
    }
    if (resolutionOf(resolution) !== '1080') {
      const usual = readSaved(rankFilePath(id, ep))
      wrapped.usualReleases = usual ? countReleases(JSON.parse(usual.json)) : 0
    }
    const json = JSON.stringify(wrapped)
    const gz = zlib.gzipSync(Buffer.from(json, 'utf8'))
    const file = rankFilePath(id, ep, resolution)
    const existed = fs.existsSync(file)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.tmp.${process.pid}`
    fs.writeFileSync(tmp, gz)
    fs.renameSync(tmp, file)
    const entry = { json, gz, builtAt: wrapped.builtAt, cacheSource: 'built' }
    const prefix = `${id}:${ep}:`
    for (const k of [...mem.keys()]) {
      if (k === `${id}:${ep}` || k.startsWith(prefix)) mem.delete(k)
    }
    mem.set(`${id}:${ep}:${resolutionOf(resolution)}`, entry)
    if (resolutionOf(resolution) === '1080') mem.set(`${id}:${ep}`, entry)
    if (mem.size > 500) mem.delete(mem.keys().next().value)
    stats.builtCount++
    if (!existed) stats.cachedFiles++
    const top = wrapped?.sections?.recommended?.[0] || null
    recentEvents.unshift({
      anilistId: id,
      episode: ep,
      at: wrapped.builtAt,
      count: wrapped?.sections?.raw?.length || 0,
      topTitle: top?.displayName || top?.title || null
    })
    if (recentEvents.length > 100) recentEvents.length = 100
    return entry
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
    const key = `${id}:${ep}:${resolution}`
    if (!fresh) {
      const existing = readCached(id, ep, resolution)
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

    const asked = clearings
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
      if (asked !== clearings) return unsaved(id, ep, payload)
      return saveOrGive(id, ep, payload, { resolution })
    })().finally(() => {
      inflight.delete(key)
      inflightSubs.delete(key)
    })
    inflight.set(key, job)
    return job
  }

  function entryAgeMs (entry) {
    const ts = Date.parse(String(entry?.builtAt || ''))
    if (!Number.isFinite(ts) || ts <= 0) return Infinity
    return Math.max(0, nowFn() - ts)
  }

  function isEntryStale (entry, mediaStatus = '') {
    if (!entry) return false
    if (entry.outdated) return true
    const status = String(mediaStatus || '').toUpperCase()
    if (entry.cacheSource === 'seed' && status !== 'RELEASING') {
      if (!(staleSeedFinishedDays > 0)) return false
      return entryAgeMs(entry) >= staleSeedFinishedDays * 86400_000
    }
    const ageMs = entryAgeMs(entry)
    const thresholdMs = status === 'RELEASING'
      ? staleAiringHours * 3600_000
      : staleFinishedDays * 86400_000
    return ageMs >= thresholdMs
  }

  const MAX_QUEUE_LENGTH = 64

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

  function corsHeadersFor (req) {
    const origin = String(req?.headers?.origin || '').trim()
    if (!origin) return {}
    if (
      origin === 'file://' ||
      origin === 'null' ||
      /^(?:capacitor|ionic):\/\/localhost$/i.test(origin) ||
      /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(origin)
    ) {
      return {
        'access-control-allow-origin': origin,
        vary: 'Origin'
      }
    }
    return {}
  }

  function enqueue (id, ep, { media = null, fresh = false, resolution = '' } = {}) {
    const wanted = resolutionOf(resolution)
    const key = `${id}:${ep}:${wanted}`
    if (fresh) {
      const now = nowFn()
      const last = lastRevalidateAt.get(key) || 0
      if (now - last < 10 * 60_000) return false
      lastRevalidateAt.delete(key)
      lastRevalidateAt.set(key, now)
      if (lastRevalidateAt.size > 500) lastRevalidateAt.delete(lastRevalidateAt.keys().next().value)
    }
    if (queue.some((q) => q.id === id && q.ep === ep && q.resolution === wanted)) return false
    if (queue.length >= MAX_QUEUE_LENGTH) return false
    queue.push({ id, ep, media, fresh, resolution: wanted })
    drainQueue()
    return true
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
          lastError = String(err?.message || err)
        }
      }
    } finally {
      queueRunning = false
    }
  }

  async function catchupSweep () {
    if (!autoCatchup || serverBringsEpisodes() || typeof opts.buildMiss !== 'function') return { built: 0, discovered: 0, skipped: 'disabled' }
    if (catchupRunning) return { built: 0, discovered: 0, skipped: 'already running' }
    catchupRunning = true
    catchupPending = 0
    if (hasActiveUpstream() && autoDeltaSync && nowFn() - askedAgainAt >= FULL_RECHECK_DISCOVERY_MS) {
      askedAgainAt = nowFn()
      // No use so far: ask once more before doing the server's work.
      await syncDeltaFromUpstream({ force: true }).catch(() => {})
      if (serverBringsEpisodes()) { catchupRunning = false; return { built: 0, discovered: 0, skipped: 'disabled' } }
    }
    let built = 0
    let discovered = 0
    let discoveryOk = true

    try {
      const nowMs = nowFn()
      const nowSec = Math.floor(nowMs / 1000)
      const floorSec = nowSec - catchupMaxDays * 86400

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
        if (!running) { discoveryTruncated = true; break }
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

      const cachedHasReleases = (id, ep, file) => {
        try {
          const hit = mem.get(`${id}:${ep}`)
          const raw = hit ? hit.json : zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')
          const parsed = JSON.parse(raw)
          return (parsed?.sections?.recommended?.length || 0) > 0 || (parsed?.sections?.usenet?.length || 0) > 0
        } catch {
          return false
        }
      }

      let allBuildsOk = true
      let serverIsBack = false
      for (const item of scheduled) {
        if (!running) break
        if (serverBringsEpisodes()) { serverIsBack = true; break }
        catchupPending = Math.max(0, catchupPending - 1)
        const file = rankFilePath(item.id, item.ep)
        const exists = fs.existsSync(file)
        // Counted from when it was built: one that came from the server can have been old already.
        const ageMs = exists ? (nowFn() - Math.min(fs.statSync(file).mtimeMs, Date.parse(readCached(item.id, item.ep)?.builtAt) || Infinity)) : Infinity
        const isNewSinceCursor = item.airingAt > cursorSec
        const inHotWindow = item.airingAt >= hotFromSec
        const inRecheckWindow = item.airingAt >= recheckFromSec

        let shouldBuild = false
        if (!exists) {
          shouldBuild = true
        } else if (isNewSinceCursor && ageMs >= minFreshMs) {
          shouldBuild = true
        } else if (inHotWindow) {
          const hasRel = cachedHasReleases(item.id, item.ep, file)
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

        // Advance cursor monotonically only while every preceding episode succeeded; if the
        // worker wasn't ready yet, hold the cursor so the next sweep retries losslessly.
        if (allBuildsOk && item.airingAt > catchupState.lastCatchupAt) {
          catchupState.lastCatchupAt = item.airingAt
          saveCatchupState(catchupState)
        }
      }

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

  async function fetchUpstreamRank (id, ep, { cachedOnly = false, status = '', resolution = '' } = {}) {
    if (!hasActiveUpstream()) return { ok: false, skipped: true }
    if (nowFn() < upstreamDownUntil) return { ok: false, degraded: true }
    const asked = upstreamUrl
    const from = clearings
    const params = new URLSearchParams()
    if (cachedOnly) params.set('cachedOnly', '1')
    if (status) params.set('status', status)
    if (resolution) params.set('resolution', resolution)
    const qs = params.toString() ? `?${params.toString()}` : ''
    try {
      const res = await fetchImpl(`${asked}/anime/anilist/${id}/${ep}.rank.json${qs}`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(upstreamTimeoutMs)
      })
      if (isRefusedAddress(res)) return markUpstreamRefused(asked, res)
      if (res.ok) {
        const body = await res.json()
        if (isList(body)) {
          markUpstreamOk(asked)
          const saved = keepNewer(id, ep, body, { resolution, asked: from })
          return {
            ok: true,
            entry: { ...saved, cacheSource: 'upstream' },
            stale: res.headers?.get?.('x-local-stale') === '1'
          }
        }
        return { ok: false, miss: true }
      }
      if (res.status === 404) {
        markUpstreamOk(asked)
        return { ok: false, miss: true }
      }
      if (res.status >= 500 || res.status === 429) {
        markUpstreamDown(asked)
        return { ok: false, degraded: true, status: res.status }
      }
      return { ok: false, status: res.status }
    } catch (err) {
      markUpstreamSilent(asked, err)
      return { ok: false, degraded: true, error: String(err?.message || err) }
    }
  }

  async function fetchUpstreamPostRank (id, ep, { resolution = '1080', mediaStatus = '', hasLocalFallback = false } = {}) {
    if (!hasActiveUpstream()) return { ok: false, skipped: true }
    if (nowFn() < upstreamDownUntil) return { ok: false, degraded: true }
    const asked = upstreamUrl
    const from = clearings
    const timeoutMs = hasLocalFallback ? upstreamTimeoutMs : Math.max(upstreamTimeoutMs, 20_000)
    try {
      const res = await fetchImpl(`${asked}/rank`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ anilistId: id, episode: ep, prefs: { resolution: resolution === ANY ? '' : resolution }, mediaStatus }),
        signal: AbortSignal.timeout(timeoutMs)
      })
      if (isRefusedAddress(res)) return markUpstreamRefused(asked, res)
      if (res.ok) {
        const body = await res.json()
        if (isList(body)) {
          markUpstreamOk(asked)
          const saved = keepNewer(id, ep, body, { resolution, asked: from })
          return { ok: true, entry: { ...saved, cacheSource: 'upstream' } }
        }
        return { ok: false, miss: true }
      }
      if (res.status === 404) {
        markUpstreamOk(asked)
        return { ok: false, miss: true }
      }
      if (res.status >= 500 || res.status === 429) {
        markUpstreamDown(asked)
        return { ok: false, degraded: true }
      }
      return { ok: false }
    } catch (err) {
      markUpstreamSilent(asked, err)
      return { ok: false, degraded: true, error: String(err?.message || err) }
    }
  }

  /** What a running sync still has to bring is not wanted any more: it writes and remembers nothing from here on. */
  let syncTurn = 0
  function dropRunningSync () {
    syncTurn++
    deltaSyncRunning = false
  }

  async function syncDeltaFromUpstream ({ force = false, maxPages = 10, limit = 250 } = {}) {
    if (!hasActiveUpstream()) return { skipped: 'no-upstream', synced: 0 }
    if (deltaSyncRunning) return { skipped: 'already-running', synced: 0 }
    const now = nowFn()
    const curHost = getUpstreamHost()
    // By the server, not the whole address: a new key for the same index is no reason to fetch everything again.
    if (deltaSyncState.upstreamHost && deltaSyncState.upstreamHost !== curHost) {
      deltaSyncState.cursorMs = 0
      deltaSyncState.lastSyncAt = 0
    }
    if (!force && deltaSyncState.lastSyncAt > 0 && (now - deltaSyncState.lastSyncAt) < deltaSyncIntervalMs) {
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
    try {
      let cursor = Math.max(0, Number(deltaSyncState.cursorMs) || 0)
      const safeLimit = Math.max(1, Math.min(500, Number(limit) || 250))
      const safeMaxPages = Math.max(1, Math.min(25, Number(maxPages) || 10))

      for (let p = 0; p < safeMaxPages; p++) {
        answered = false
        const res = await fetchImpl(`${asked}/sync/delta.ndjson?since=${cursor}&limit=${safeLimit}`, {
          headers: { accept: 'application/x-ndjson, text/plain, */*' },
          signal: AbortSignal.timeout(30_000)
        })
        if (dropped()) return { skipped: 'stopped', synced }
        answered = res.status < 500 && res.status !== 429
        if (!res.ok || isRefusedAddress(res)) {
          // A bare 404 can also mean a server that knows no sync: a list tells the two apart.
          let noSync = false
          if (res.status === 404 && isRefusedAddress(res)) {
            answered = false
            const list = await fetchImpl(`${asked}/anime/anilist/1/1.rank.json?cachedOnly=1`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(upstreamTimeoutMs) })
            if (dropped()) return { skipped: 'stopped', synced }
            answered = list.status < 500 && list.status !== 429
            if (!answered) throw new Error(`Upstream HTTP ${list.status}`) // busy or down: it said nothing about what it knows
            noSync = !isRefusedAddress(list) && (list.status === 404 || (list.ok && isList(await list.json().catch(() => null))))
          }
          if (isRefusedAddress(res) && !noSync) {
            markUpstreamRefused(asked, res)
            throw new Error(upstreamStatus === 'refused' ? 'The index server did not accept this address' : `Upstream delta HTTP ${res.status}`)
          }
          if (res.status === 404) {
            // Older upstream server without /sync/delta.ndjson support; stay quiet and wait for next cycle.
            markUpstreamOk(asked)
            deltaSyncState.lastSyncAt = nowFn()
            deltaSyncState.lastCount = 0
            deltaSyncState.lastError = null
            deltaSyncState.upstreamHost = curHost
            saveDeltaSyncState(deltaSyncState)
            return { skipped: 'unsupported', synced: 0 }
          }
          throw new Error(`Upstream delta HTTP ${res.status}`)
        }
        // Read piece by piece: when the connection drops or takes too long, what arrived until then is kept.
        let text = ''
        let broken = false
        const decoder = new TextDecoder()
        try {
          for await (const chunk of res.body) text += decoder.decode(chunk, { stream: true })
          text += decoder.decode()
        } catch {
          broken = true
        }
        if (dropped()) return { skipped: 'stopped', synced }
        if (broken) answered = false // the connection was lost on the way
        pages++
        let hasMore = false
        let complete = false
        let nextSince = cursor
        let lines = 0
        for (const rawLine of text.split('\n')) {
          const line = rawLine.trim()
          if (!line) continue
          // Unpacking and writing a page of lists takes about a second: let the window and requests in between.
          if (++lines % 10 === 0) {
            await new Promise((r) => setImmediate(r))
            if (dropped()) return { skipped: 'stopped', synced }
          }
          let msg
          // A line that cannot be read is where the download broke off: nothing after it is counted as received.
          try { msg = JSON.parse(line) } catch { broken = true; break }
          if (msg?.type === 'ep') {
            const id = Number(msg.id)
            const ep = Number(msg.ep)
            const mt = Number(msg.mtimeMs) || 0
            if (Number.isSafeInteger(id) && id > 0 && Number.isSafeInteger(ep) && ep > 0 && isList(msg.payload)) {
              // A list without a date is as old as its file.
              const dated = Date.parse(String(msg.payload.builtAt || '')) || !mt ? msg.payload : { ...msg.payload, builtAt: new Date(mt).toISOString() }
              if (!keepNewer(id, ep, dated, { mustSave: true }).kept) synced++
              if (mt > nextSince) nextSince = mt
            }
          } else if (msg?.type === 'done') {
            complete = true
            hasMore = msg.hasMore === true
            const ns = Number(msg.nextSince) || 0
            if (ns > nextSince) nextSince = ns
          }
        }
        // The cursor is a time and episodes can share one, so after a break the last time is asked for again.
        if (broken || !complete) nextSince = Math.max(cursor, nextSince - 1)
        if (nextSince > cursor) {
          cursor = nextSince
          deltaSyncState.cursorMs = cursor
          deltaSyncState.upstreamHost = curHost
          saveDeltaSyncState(deltaSyncState)
        } else if (hasMore) {
          throw new Error('Upstream delta did not advance')
        }
        if (broken || !complete) {
          answered = false // also when the connection was closed without a word
          throw new Error('Upstream delta was cut short')
        }
        moreWaiting = hasMore
        if (!hasMore) break
        if (yieldMs > 0) await new Promise((r) => setTimeout(r, Math.min(yieldMs, 150)))
        if (dropped()) return { skipped: 'stopped', synced }
      }

      markUpstreamOk(asked)
      // With pages still waiting the day is not done: the next hourly look goes on from the saved cursor.
      deltaSyncState.lastSyncAt = moreWaiting ? 0 : nowFn()
      if (!moreWaiting && nowFn() / 1000 > catchupState.lastCatchupAt) {
        // Everything up to now came from the server: a later look of our own starts here, not weeks back.
        catchupState.lastCatchupAt = Math.floor(nowFn() / 1000)
        saveCatchupState(catchupState)
      }
      deltaSyncState.lastCount = synced
      deltaSyncState.totalSynced += synced
      deltaSyncState.lastError = null
      deltaSyncState.upstreamHost = curHost
      saveDeltaSyncState(deltaSyncState)
      if (synced > 0) log(`additive delta sync complete: +${synced} episodes (${pages} page${pages === 1 ? '' : 's'})`)
      return { ok: true, synced, pages, moreWaiting, cursorMs: deltaSyncState.cursorMs }
    } catch (err) {
      if (dropped()) return { skipped: 'stopped', synced }
      if (!answered) markUpstreamDown(asked)
      deltaSyncState.totalSynced += synced
      deltaSyncState.lastSyncAt = 0 // not done, also when it was asked for by hand on a day already done
      deltaSyncState.lastError = String(err?.message || err)
      saveDeltaSyncState(deltaSyncState)
      log('additive delta sync failed:', deltaSyncState.lastError)
      return { ok: false, synced, error: deltaSyncState.lastError }
    } finally {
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
      if (bytes > 65536) throw new Error('body too large')
      chunks.push(chunk)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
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

  async function handleRequest (req, res) {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
      const parts = url.pathname.split('/').filter(Boolean)

      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          ...corsHeadersFor(req),
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'content-type'
        })
        return res.end()
      }

      if (req.method === 'GET' && parts.length === 1 && (parts[0] === 'health.json' || parts[0] === 'healthz')) {
        const status = getStatus()
        // Never leak private LAN/Tailscale topology to cross-origin sandboxed/null-origin pages.
        const origin = String(req?.headers?.origin || '').trim()
        const safeStatus = origin === 'null'
          ? { ...status, tailscaleIp: null, tailscaleInterface: null, tailscaleUrl: null, lanIp: null, lanUrl: null }
          : status
        return sendJson(req, res, 200, {
          ok: true,
          mode: 'shiru-embedded',
          ...safeStatus,
          // Where the snapshot came from is nobody else's: that address can hold a key.
          seedMeta: safeStatus.seedMeta && { ...safeStatus.seedMeta, seedUrl: undefined }
        })
      }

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
            'cache-control': 'no-cache',
            ...corsHeadersFor(req),
            'content-length': buf.length
          })
          return res.end(buf)
        }
      }

      if (req.method === 'GET' && parts.length === 1 && parts[0] === 'latest.json') {
        return sendJson(req, res, 200, { updatedAt: catchupState.lastCatchupRunAt || stats.startedAt, events: recentEvents })
      }

      if (req.method === 'GET' && parts.length === 2 && parts[0] === 'sync' && parts[1] === 'delta.ndjson') {
        const sinceRaw = Number(url.searchParams.get('since') || 0)
        const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? Math.floor(sinceRaw) : 0
        const limitRaw = Number(url.searchParams.get('limit') || 250)
        const limit = Math.max(1, Math.min(500, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 250))
        const root = path.join(dataDir, 'anilist')
        const items = []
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
        const lines = []
        let nextSince = since
        for (const it of batch) {
          if (it.mtimeMs > nextSince) nextSince = it.mtimeMs // an unreadable file is passed over, never waited on
          try {
            const raw = zlib.gunzipSync(fs.readFileSync(it.file)).toString('utf8')
            const payload = JSON.parse(raw)
            if (!payload || !payload.sections ) continue
            lines.push(JSON.stringify({ type: 'ep', id: it.id, ep: it.ep, mtimeMs: it.mtimeMs, payload }))
          } catch {}
        }
        lines.push(JSON.stringify({
          type: 'done',
          serverTime: nowFn(),
          since,
          nextSince,
          hasMore,
          count: lines.length
        }))
        const bodyBuf = Buffer.from(lines.join('\n') + '\n', 'utf8')
        const wantsGz = /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))
        const headers = {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-store',
          ...corsHeadersFor(req),
          'x-content-type-options': 'nosniff'
        }
        if (wantsGz && bodyBuf.length > 512) {
          headers['content-encoding'] = 'gzip'
          res.writeHead(200, headers)
          return res.end(zlib.gzipSync(bodyBuf))
        }
        res.writeHead(200, headers)
        return res.end(bodyBuf)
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
          const cached = readCached(id, ep, resolution)
          if (cached) {
            const ageSec = Math.round(entryAgeMs(cached) / 1000)
            const emergency = Boolean(upstreamResult?.degraded) && inOutage()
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
          const buildKey = `${id}:${ep}:${wanted}`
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
        const buildKey = `${id}:${ep}:${resolution}`
        if (fresh) {
          const epKey = `${id}:${ep}:${resolutionOf(resolution)}`
          const now = nowFn()
          const last = lastRevalidateAt.get(epKey) || 0
          if (now - last < 10 * 60_000 && readCached(id, ep, resolution)) {
            fresh = false
          } else if (now - last >= 10 * 60_000) {
            lastRevalidateAt.delete(epKey)
            lastRevalidateAt.set(epKey, now)
            if (lastRevalidateAt.size > 500) lastRevalidateAt.delete(lastRevalidateAt.keys().next().value)
          }
        }
        if (!inflight.has(buildKey) && inflight.size >= 8 && (fresh || !readCached(id, ep, resolution))) {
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
        if (hasActiveUpstream() && nowFn() >= upstreamDownUntil) {
          const localForTimeout = readCached(id, ep, resolution)
          // With a list here the server has to say something soon; whoever asks for a fresh look waits longer. Each line it sends gives it more time.
          const firstMs = !localForTimeout ? 45_000 : fresh ? Math.max(streamFirstMs, 15_000) : streamFirstMs
          const until = Date.now() + 90_000 // real time, like the timers
          const limit = new AbortController()
          let timer = null
          let heard = false
          // A server can be at work for long: whoever waits sees the list from here meanwhile.
          const showOwn = localForTimeout && !fresh
            ? setTimeout(() => { writeLine({ type: 'partial', list: { ...JSON.parse(localForTimeout.json), _swrStale: true }, stale: true }) }, streamFirstMs)
            : null
          const waitFor = (ms) => {
            clearTimeout(timer)
            timer = setTimeout(() => limit.abort(), Math.max(0, Math.min(ms, until - Date.now())))
          }
          const from = clearings
          const asked = upstreamUrl
          // A server that shows its saved list and never gets done with a newer one has answered all the same.
          let shown = null
          let gotDone = false
          const endWithShown = () => {
            if (!shown) return false
            const { _swrStale, ...list } = shown
            writeLine({ type: 'done', list: JSON.parse(keepNewer(id, ep, list, { resolution, asked: from }).json) })
            res.end()
            return true
          }
          try {
            waitFor(firstMs)
            const upRes = await fetchImpl(`${asked}/rank/stream`, {
              method: 'POST',
              headers: { 'content-type': 'application/json', accept: 'application/x-ndjson, application/json' },
              body: JSON.stringify(body),
              signal: limit.signal
            })
            if (upRes.ok && !isRefusedAddress(upRes) && upRes.body) {
              const reader = upRes.body.getReader()
              const dec = new TextDecoder()
              let buf = ''
              let gaveUp = false
              const take = (line) => {
                if (!line) return
                try {
                  const msg = JSON.parse(line)
                  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return
                  heard = true
                  waitFor(streamIdleMs)
                  // It has nothing for this episode or could not finish: what this device finds is sent instead, not both.
                  if (msg.type === 'error' || (msg.type === 'done' && !isList(msg.list))) { gaveUp = true; return }
                  if (msg.list && !isList(msg.list)) return
                  if (msg.list) { clearTimeout(showOwn); markUpstreamOk(asked) } // not before: a page or a broken answer comes with "200 OK" as well
                  if (msg.type === 'done') {
                    gotDone = true
                    msg.list = JSON.parse(keepNewer(id, ep, msg.list, { resolution, asked: from }).json)
                  } else if (msg.type === 'partial' && msg.stale && msg.list) shown = msg.list
                  writeLine(msg)
                } catch {}
              }
              while (true) {
                const { value, done } = await reader.read()
                if (done) break
                buf += dec.decode(value, { stream: true })
                let nl
                while ((nl = buf.indexOf('\n')) !== -1) {
                  take(buf.slice(0, nl).trim())
                  buf = buf.slice(nl + 1)
                }
              }
              take(buf.trim())
              if (gotDone) return res.end()
              if (endWithShown()) return
              if (!gaveUp) markUpstreamDown(asked) // it broke off before the list was there
            } else if (isRefusedAddress(upRes)) {
              markUpstreamRefused(asked, upRes)
            } else if (upRes.status >= 500 || upRes.status === 429) {
              markUpstreamDown(asked)
            }
          } catch {
            if (gotDone) return res.end() // lost only after the list was there
            if (endWithShown()) return
            if (!(heard && limit.signal.aborted)) markUpstreamDown(asked) // one that is slow but at work is not down
          } finally {
            clearTimeout(timer)
            clearTimeout(showOwn)
          }
        }
        if (!fresh) {
          let cached = null
          let cachedList = null
          try {
            cached = readCached(id, ep, resolution)
            if (cached) cachedList = JSON.parse(cached.json)
          } catch {
            cached = null
            cachedList = null
          }
          if (cached && cachedList) {
            const emergency = inOutage()
            const stale = !emergency && swr && typeof opts.buildMiss === 'function' && isEntryStale(cached, mediaStatus) && (inflight.has(buildKey) || inflight.size < 8)
            if (!stale) {
              writeLine({ type: 'done', list: cachedList })
              return res.end()
            }
            // Stale-while-revalidate: deliver cached results immediately, then rebuild in the
            // background and send the complete refreshed list in one atomic update if the client
            // stays connected long enough (and always persist to disk for next time).
            writeLine({ type: 'partial', list: { ...cachedList, _swrStale: true }, stale: true })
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
        try {
          const built = await buildEpisode(id, ep, {
            media: null,
            resolution,
            fresh,
            onProgress: (evt) => writeLine({ type: 'progress', ...evt }),
            onPartial: (list) => writeLine({ type: 'partial', list })
          })
          if (built) writeLine({ type: 'done', list: JSON.parse(built.json) })
          else writeLine({ type: 'error', error: 'no results' })
        } catch (err) {
          writeLine({ type: 'error', error: String(err?.message || err) })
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
        const localHit = readCached(id, ep, resolution)
        if (hasActiveUpstream()) {
          const up = await fetchUpstreamPostRank(id, ep, { resolution, mediaStatus, hasLocalFallback: Boolean(localHit) })
          if (up.ok && up.entry) return sendCached(req, res, up.entry, { 'x-local-stale': '0' })
        }
        if (localHit) {
          const emergency = inOutage()
          const stale = emergency ? false : isEntryStale(localHit, mediaStatus)
          if (stale) enqueue(id, ep, { fresh: true, resolution })
          const served = emergency ? { ...localHit, cacheSource: 'emergency-fallback' } : localHit
          return sendCached(req, res, served, { 'x-local-stale': stale ? '1' : '0' })
        }
        const buildKey = `${id}:${ep}:${resolution}`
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
        if (!fresh) {
          const cached = readCached(id, ep)
          if (cached) return sendJson(req, res, 200, { cached: true, episode: JSON.parse(cached.json) })
        }
        const queued = enqueue(id, ep, { fresh })
        if (!queued && queue.length >= MAX_QUEUE_LENGTH) {
          return sendJson(req, res, 429, { error: 'build queue is full', retryAfterSeconds: 10 })
        }
        return sendJson(req, res, 202, {
          queued: true,
          retryAfterSeconds: 5,
          poll: `/anime/anilist/${id}/${ep}.rank.json`,
          queue: { position: queue.length, estimatedWaitSeconds: queue.length * 3 }
        })
      }

      return sendJson(req, res, 404, { error: 'not found', mode: 'shiru-embedded' })
    } catch (err) {
      if (res.headersSent) {
        try { res.end() } catch {}
        return
      }
      return sendJson(req, res, 500, { error: String(err?.message || err) })
    }
  }

  const listenOn = (bindHost, targetPort) =>
    listenHttpServer(handleRequest, bindHost, targetPort, (err) => log('[localIndex] server error:', err?.message || err))

  const closeServer = closeHttpServer

  async function syncTailscaleListener () {
    if (!running || exposeMode !== 'tailscale') return
    const { tailscaleIp } = detectNetwork()
    if (tailscaleIp && attachedTailscaleIp === tailscaleIp && tailscaleServer) return

    if (tailscaleServer) {
      const old = tailscaleServer
      tailscaleServer = null
      attachedTailscaleIp = null
      servers = servers.filter((s) => s !== old)
      await closeServer(old)
    }

    if (tailscaleIp) {
      try {
        const res = await listenOn(tailscaleIp, boundPort)
        tailscaleServer = res.server
        attachedTailscaleIp = tailscaleIp
        servers.push(res.server)
        log(`attached Tailscale listener on http://${tailscaleIp}:${boundPort}`)
        emitStatus()
      } catch (err) {
        log(`could not bind Tailscale IP ${tailscaleIp}:${boundPort}:`, err?.message || err)
      }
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
      mem.clear()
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
      lastError = msg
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
    compactInFlight = compactLegacySeed(seedDir, { log })
      .then((res) => {
        if (res?.compacted) {
          seedStore.reload()
          stats.seedEpisodes = seedStore.count
          mem.clear()
          emitStatus()
        }
      })
      .catch((err) => log('legacy seed compaction failed:', err?.message || err))
      .finally(() => { compactInFlight = null })
  }

  function purgeData ({ includeCache = true } = {}) {
    cancelSeedImport()
    dropRunningSync()
    clearings++
    seedStore.close()
    purgeSeedDir(seedDir)
    cleanupOrphanedSeedTemps(dataDir)
    mem.clear()
    if (includeCache) {
      try { fs.rmSync(path.join(dataDir, 'anilist'), { recursive: true, force: true }) } catch {}
      try { fs.rmSync(catchupStatePath, { force: true }) } catch {}
      try { fs.rmSync(deltaSyncStatePath, { force: true }) } catch {}
      catchupState.lastCatchupAt = 0
      catchupState.lastCatchupRunAt = null
      catchupState.caughtUpTotal = 0
      deltaSyncState.cursorMs = 0
      deltaSyncState.lastSyncAt = 0
      deltaSyncState.totalSynced = 0
      deltaSyncState.lastCount = 0
      deltaSyncState.lastError = null
      deltaSyncState.upstreamHost = ''
      deltaSyncState.address = null
      upstreamDownUntil = 0
      upstreamStatus = firstStatus()
      stats.cachedFiles = 0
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

  async function start (overrides = {}) {
    if (overrides.port !== undefined) port = sanitizePort(overrides.port, port)
    if (overrides.exposeMode !== undefined) exposeMode = sanitizeExposeMode(overrides.exposeMode)
    if (overrides.sourcesUrl !== undefined) sourcesUrl = normalizeSeedUrl(overrides.sourcesUrl)
    if (overrides.upstreamUrl !== undefined) {
      upstreamUrl = sanitizeUpstreamIndexUrl(overrides.upstreamUrl)
      upstreamDownUntil = 0
      upstreamStatus = firstStatus()
    }

    if (running) await stop()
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
      emitStatus()
      return getStatus()
    } catch (err) {
      for (const s of servers) await closeServer(s)
      servers = []
      tailscaleServer = null
      attachedTailscaleIp = null
      running = false
      if (err?.code === 'EADDRINUSE') {
        portInUse = true
        lastError = `Port ${port} is already in use by another process.`
      } else {
        lastError = String(err?.message || err)
      }
      emitStatus()
      throw err
    }
  }

  async function stop () {
    running = false
    dropRunningSync()
    if (catchupStartTimer) { clearTimeout(catchupStartTimer); catchupStartTimer = null }
    if (catchupInterval) { clearInterval(catchupInterval); catchupInterval = null }
    if (deltaSyncStartTimer) { clearTimeout(deltaSyncStartTimer); deltaSyncStartTimer = null }
    if (deltaSyncInterval) { clearInterval(deltaSyncInterval); deltaSyncInterval = null }
    if (tailscaleWatchTimer) { clearInterval(tailscaleWatchTimer); tailscaleWatchTimer = null }
    const active = servers
    servers = []
    tailscaleServer = null
    attachedTailscaleIp = null
    for (const s of active) await closeServer(s)
    mem.clear()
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
    readCached,
    writeCached,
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
      upstreamDownUntil = 0
      upstreamStatus = firstStatus()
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
