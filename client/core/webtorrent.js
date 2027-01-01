import WebTorrent from 'webtorrent'
import HTTPTracker from 'http-tracker'
import { fileHashFor, getInfoHash, normalizeTorrentInput, errorToString, TMP } from '@client/lib/util.js'
import { sleep, videoRx } from '@/modules/util.js'
import { isOwnNetworkHost } from '@/modules/linkDownload.js'
import { normalizeSeasonalTargetReference, isSameWork } from '@/modules/torrentDelivery.js'
import { playableTest } from '@/modules/anime/videoFiles.js'
import { savedFiles, droppedAfterRequest } from '@/modules/torrentSelection.js'
import { withoutRetiredTrackers } from '@/modules/retiredTrackers.js'
import { dangerousTorrentFileIndexes, findDangerousTorrentFiles, formatDangerousFilesMessage, formatSkippedDangerousFilesMessage } from '@/modules/torrentSafety.js'
import UnsafeFileGuardStore from '@client/lib/unsafeFileStore.js'
import { openStreamServer, streamAddress } from '@client/lib/streamServer.js'
import { StreamPacer, paceTorrentUpdates } from '@client/lib/streamPacing.js'
import { LocalFileServer } from '@client/lib/localFileServer.js'
import { TorBoxClient } from '@client/lib/torbox.js'
import TorboxKept from '@client/lib/torboxKept.js'
import { RelayServerClient } from '@client/lib/relayServer.js'
import { normalizeRelayServerConfig, normalizeRelayServerUrl } from '@/modules/relayServerConfig.js'
import { SUPPORTS } from '@/modules/support.js'
import { basename, resolve as resolvePath } from 'node:path'
import Cache from '@client/lib/torrentcache.js'
import { diskPath } from '@client/lib/torrentFiles.js'
import FinishedShelf from '@client/lib/finishedShelf.js'
import DiskProof from '@client/lib/diskProof.js'
import { awayNotice } from '@client/lib/placeState.js'
import Debug from 'debug'
import { withMessages } from './engine/messages.js'
import { withDownloadList } from './engine/downloadList.js'
import { withTrackers } from './engine/trackers.js'
import { withServerStages } from './engine/serverStages.js'
import { withDownloadServer } from './engine/downloadServer.js'
import { withTorboxDownloads } from './engine/torboxDownloads.js'
import { withFileSelection } from './engine/fileSelection.js'
import { withSavedDownloads } from './engine/savedDownloads.js'
import { withRemoval } from './engine/removal.js'
import { withPlayback } from './engine/playback.js'
import { NO_SPACE_RECHECK_MS, RELAY_RETRY_MS, RELAY_RETRY_GAP_MS, stageEpisodes, normalizedSeasonalProofToken, normalizedSeasonalProofBinding, seasonalDeliveryIntent, playRequest, cacheText, isByViewer, normalizeStoredDeliveryIntents, normalizeCachedDeliveryIntents, serializableDeliveryIntents, serializedDroppedFileIndexes } from './engine/requests.js'

const debug = Debug('torrent:worker')

/** How often the DHT routing table is written to disk. */
const DHT_SAVE_INTERVAL = 300_000

/**
 * Proof bindings are issued by the main process for one live renderer worker run.  Do not
 * accept the private binding field from an incoming stage payload: only a successful local
 * run bind may attach it to an intent.
 */
function acceptedSeasonalProofOptions (opts, binding = null) {
  const { _seasonalProofBinding, ...unbound } = opts || {}
  return binding ? { ...unbound, _seasonalProofBinding: binding } : unbound
}

/** What two requests are compared by, beside whether they are for the same work (`isSameWork`). */
function intentBaseKey (intent) {
  const target = normalizeSeasonalTargetReference(intent)
  return `${target ? `${target.targetMediaId}:${target.targetEpisode}` : 'legacy'}\u0000${intent.wantedEpisodes.join(',')}\u0000${intent.extrasTarget ? 'extra' : 'regular'}\u0000${intent.extrasKind || ''}`
}

function intentHintKey (intent) {
  return (intent.fileIndexHints || [])
    .map((hint) => `${hint.source}\u0000${hint.index}\u0000${String(hint.path || '').replace(/\\/g, '/').toLocaleLowerCase()}`)
    .sort()
    .join('\u0001')
}

/**
 * Add/revise one stage request. Repeating the same target can improve a pathless request
 * with a later path-backed hint; two incompatible path hints instead lose their shortcut
 * and fall back to filenames. That is intentionally conservative.
 */
function mergeDeliveryIntent (intents, incoming) {
  if (!incoming) return intents
  const next = [...intents]
  const isSame = (intent) => intentBaseKey(intent) === intentBaseKey(incoming)
  const own = next.findIndex((intent) => isSame(intent) && intent.isFilm === incoming.isFilm)
  // (One saved by an older version does not say whether it is for a film: it is the same.)
  const at = own >= 0 ? own : next.findIndex((intent) => isSame(intent) && isSameWork(intent, incoming))
  if (at < 0) return [...next, incoming]
  const previous = next[at]
  const previousBinding = normalizedSeasonalProofBinding(previous?._seasonalProofBinding)
  const incomingBinding = normalizedSeasonalProofBinding(incoming?._seasonalProofBinding)
  // A stale/cache request can still keep the swarm downloadable, but it must not alter a
  // target that is already attached to this live proof run. Its season/hint fields would
  // otherwise be labelled with the current binding and could influence certification.
  if (previousBinding && !incomingBinding) return next
  // Conversely, a current stage deliberately replaces a restored intent wholesale. Retaining
  // an old served hint here would let cache evidence borrow new authority.
  if (!previousBinding && incomingBinding) {
    next[at] = incoming
    return next
  }
  // One worker torrent can have only one accepted run. Keep the existing intent if an
  // impossible mixed-run state leaks through rather than combining two proof authorities.
  if (previousBinding && incomingBinding &&
    (previousBinding.sessionId !== incomingBinding.sessionId || previousBinding.runId !== incomingBinding.runId)) {
    return next
  }
  const previousHints = previous.fileIndexHints || []
  const incomingHints = incoming.fileIndexHints || []
  let fileIndexHints
  if (!previousHints.length) fileIndexHints = incomingHints
  else if (!incomingHints.length || intentHintKey(previous) === intentHintKey(incoming)) fileIndexHints = previousHints
  // Distinct served claims must not become a two-file request. No hint is safer.
  else fileIndexHints = []
  // A current stage can bind a matching restored intent, but an unbound cached repeat must
  // never erase the live binding already attached to this worker run.
  const proofBinding = incomingBinding || previousBinding
  next[at] = {
    ...previous,
    ...incoming,
    ...(proofBinding ? { _seasonalProofBinding: proofBinding } : {}),
    ...(fileIndexHints.length ? { fileIndexHints } : {})
  }
  if (!proofBinding) delete next[at]._seasonalProofBinding
  if (!fileIndexHints.length) delete next[at].fileIndexHints
  return next
}

function applyDeliveryIntents (torrent, cachedIntents, episodes, opts) {
  const stored = normalizeCachedDeliveryIntents(cachedIntents)
  const existing = normalizeStoredDeliveryIntents(torrent?._seasonalDeliveryIntents)
  const incoming = seasonalDeliveryIntent(episodes, opts)
  let intents = []
  for (const intent of [...stored, ...existing]) intents = mergeDeliveryIntent(intents, intent)
  intents = mergeDeliveryIntent(intents, incoming)
  torrent._seasonalDeliveryIntents = intents
  // User-facing episode labels. Selection below operates on the individual
  // intents, never on this flattened view.
  torrent._wantedEpisodes = [...new Set(intents.flatMap((intent) => intent.wantedEpisodes))]
  torrent._extrasTarget = intents.some((intent) => intent.extrasTarget)
  torrent._extrasKind = intents.find((intent) => intent.extrasKind)?.extrasKind || null
  return intents
}

// HACK: this is https only, but electron doesn't run in https, weird.
if (!globalThis.FileSystemFileHandle) globalThis.FileSystemFileHandle = false

export { NO_SPACE_RECHECK_MS, RELAY_RETRY_MS, RELAY_RETRY_GAP_MS } from './engine/requests.js'

// Each part is in a file of its own in ./engine, by what it is about; here is what holds them together: a torrent's way from added to gone.
const Engine = [withMessages, withDownloadList, withTrackers, withServerStages, withDownloadServer, withTorboxDownloads, withFileSelection, withSavedDownloads, withRemoval, withPlayback].reduce((Base, part) => part(Base), WebTorrent)

export default class TorrentClient extends Engine {
  player = ''

  /** @type {import('node:child_process').ChildProcess} */
  playerProcess = null

  networking = 'online'

  intervals = new Set()

  timeouts = new Set()

  localFileServer = new LocalFileServer()

  /** @type {import('@client/lib/localFileServer.js').LocalDiskFile | null} */
  currentLocalFile = null

  /** @type {import('@client/lib/localFileServer.js').VirtualDirectFile | null} */
  currentDirectFile = null

  /** @type {Map<string, { file: import('@client/lib/localFileServer.js').RemoteHttpFile, url: string }> | null} */
  currentTorboxFiles = null

  /** @type {{ infoHash: string, name: string, size: number, itemId: string | number } | null} */
  currentTorboxMeta = null

  /** @type {Map<string, { controller: AbortController, stats: any }>} */
  _torboxStages = new Map()

  /**
   * Downloads the Download Server could not take for a passing reason, asked for again by themselves (`_waitForRelay`).
   * @type {Map<string, { requests: any[], about: any, size: number, tries: number, dueAt: number, isTrying: boolean,
   *   noAnswer?: boolean, unsureAt?: string, isPaused?: boolean, isByTorrent?: boolean }>} `noAnswer`: the server was not there to take it. `unsureAt`: the server at this
   *   address may have taken it all the same. `isByTorrent`: it goes on by torrent, and waits here only until the engine has it
   */
  _relayWaiting = new Map()

  /**
   * Releases of several videos of which none could be told to be what was asked for (`_offerChoice`): listed with those videos, for the viewer
   * to say which one it is. The Download Server is asked for nothing of it until then.
   * @type {Map<string, { request: any[], about: any, files: Array<{ name: string, path: string, length: number }>, folder: string, kept: Set<number> }>}
   */
  _relayChoices = new Map()

  relayRetryMs = RELAY_RETRY_MS

  relayRetryGapMs = RELAY_RETRY_GAP_MS

  /** Requests that are not taken in yet, and removals under way by info hash (`arrive`). */
  _arrivals = new Set()

  _removals = new Map()

  _removedAt = new Map()

  _arrivalSeq = 0

  /** Every release the app's lists named at its start, by info hash (`listForgotten`). */
  _named = new Set()

  currentLocalUrl = ''

  /**
   * Creates a new TorrentClient instance.
   * @param {any} ipc - Inter-process communication interface.
   * @param {number} storageQuota - Maximum storage quota in bytes.
   * @param {string} serverMode - Server mode ('node', 'browser', etc.).
   * @param {object} settings - Torrent and network configuration settings.
   * @param {Promise<any>|null} controller - Optional server controller promise.
   * @param {any} [mainAllowlist] - The folders and players the main process allows.
   * @param {string} [dataFolder] - The folder of the app's own data, where no other program writes.
   */
  constructor(ipc, storageQuota, serverMode, settings, controller, mainAllowlist = null, dataFolder = '') {
    Debug.disable()
    if (settings.debug) Debug.enable(settings.debug)
    if (debug.enabled) {
      let safeLogSettings = settings && typeof settings === 'object' ? { ...settings } : settings
      if (safeLogSettings && typeof safeLogSettings === 'object') {
        if (safeLogSettings.torboxApiKey) safeLogSettings = { ...safeLogSettings, torboxApiKey: '(hidden)' }
        if (safeLogSettings.relayServer && typeof safeLogSettings.relayServer === 'object') {
          safeLogSettings = {
            ...safeLogSettings,
            relayServer: {
              ...safeLogSettings.relayServer,
              url: normalizeRelayServerUrl(safeLogSettings.relayServer.url || ''),
              token: safeLogSettings.relayServer.token ? '(hidden)' : ''
            }
          }
        }
      }
      debug('Initializing TorrentClient with settings:', JSON.stringify(safeLogSettings))
    }
    super({
      dht: settings.dht,
      utp: settings.torrentUTP,
      utPex: settings.torrentPeX,
      maxConns: settings.maxConns,
      downloadLimit: settings.downloadLimit,
      uploadLimit: settings.uploadLimit,
      torrentPort: settings.torrentPort,
      dhtPort: settings.dhtPort,
      natUpnp: SUPPORTS.permamentNAT ? 'permanent' : true,
      // No web seeds: a release can name any address as a place to fetch its pieces from, and the engine then asks it, the
      // viewer's own network included (security audit 2026-11-12, row 13). Pieces come from peers only.
      webSeeds: false,
      ...(SUPPORTS.isAndroid && { secure: 0 }) // Currently not supported on Android so we override with 0.
    })
    this._mainAllowlist = mainAllowlist && typeof mainAllowlist === 'object' ? mainAllowlist : null
    this._pendingAdds = new Map()
    this.settings = settings
    this.torbox = new TorBoxClient({ apiKey: settings?.torboxApiKey || '' })
    this.relayServer = new RelayServerClient(normalizeRelayServerConfig(settings?.relayServer))
    // The renderer rotates this id whenever the background worker reconnects. A mapping
    // emitted by an old worker instance can therefore never certify a file in the new one.
    this.seasonalProofSessionId = normalizedSeasonalProofToken(settings.seasonalProofSessionId)
    this.player = this._resolveAllowedPlayer(settings.playerPath)
    this.ipc = ipc
    this.TMPDIR = this.settings.TMPDIR
    const defaultDir = (SUPPORTS.isAndroid ? this.TMPDIR : TMP) || ''
    this.torrentPath = this._resolveAllowedDownloadDir(this.settings.torrentPathNew, defaultDir)
    this.torrentCache = new Cache(this.torrentPath)
    // Finished downloads are listed from a small summary and loaded into the engine only to be shared (finishedShelf.js).
    this.finished = new FinishedShelf(this)
    // A downloaded episode's file confirmed from the disk, where no "finished" event of this run can (diskProof.js).
    this.diskProof = new DiskProof(this, { intents: normalizeStoredDeliveryIntents, cachedIntents: normalizeCachedDeliveryIntents, token: normalizedSeasonalProofToken })
    // Downloads whose folder cannot be reached at this start (placeState.js): nothing of theirs is forgotten. The app is told which
    // (AutoGrab must not take them for removed and fetch their episodes again), and the viewer is told once.
    this.away = new Set()
    // The folders the app writes downloads into: the download folder (the one from Settings and the app's own), AutoGrab's folder
    // from its settings, and every folder a download was asked into in this run. A download's own subfolder that is missing
    // under one of these is gone (deleted, or never made), not away (placeState.js).
    this.stagedInto = new Set()
    this.downloadRoots = () => [this.torrentPath, TMP, this.settings?.seasonal?.downloadPath, ...this.stagedInto].filter(folder => typeof folder === 'string' && folder)
    let held = 0
    // What came from TorBox: there is no torrent of it, so its files are written down by themselves (torboxKept.js).
    this.torboxKept = new TorboxKept(this, dataFolder)
    this.noteAway = (hash, state = 'away') => {
      if (!hash || this.away.has(hash)) return
      this.away.add(hash)
      if (state === 'held') held++
      this.dispatch('away', [...this.away])
      if (this._awaySaid) return
      clearTimeout(this._awayTimer)
      this._awayTimer = setTimeout(() => {
        if (this.destroyed) return
        this._awaySaid = true
        this.dispatch('info', awayNotice(this.away.size, held))
      }, 1_000)
      this._awayTimer.unref?.()
    }
    this.restoreDHT()
    const dhtSaveInterval = setInterval(() => {
      if (!this.destroyed) this.saveDHT()
    }, DHT_SAVE_INTERVAL)
    this.intervals.add(dhtSaveInterval)
    dhtSaveInterval.unref?.()
    ipc.send('torrentRequest')
    let lastStatsKey = ''
    let lastIdleActivityKey = ''
    this._onTorrentPort = ({ ports }) => {
      if (this.destroyed) return
      lastStatsKey = ''
      lastIdleActivityKey = ''
      this.message = ports[0].postMessage.bind(ports[0])
      ports[0].onmessage = ({ data }) => {
        if (debug.enabled) {
          let safePayload = data?.data
          if (data?.type === 'torbox_test_key') safePayload = { id: data?.data?.id, apiKey: '(hidden)' }
          else if (data?.type === 'relay_test') safePayload = { id: data?.data?.id, url: normalizeRelayServerUrl(data?.data?.url || ''), token: '(hidden)' }
          else if (data?.data && typeof data.data === 'object' && ('torboxApiKey' in data.data || (data.data.relayServer && typeof data.data.relayServer === 'object'))) {
            safePayload = {
              ...data.data,
              ...('torboxApiKey' in data.data ? { torboxApiKey: data.data.torboxApiKey ? '(hidden)' : '' } : {}),
              ...(data.data.relayServer && typeof data.data.relayServer === 'object'
                ? {
                    relayServer: {
                      ...data.data.relayServer,
                      url: normalizeRelayServerUrl(data.data.relayServer.url || ''),
                      token: data.data.relayServer.token ? '(hidden)' : ''
                    }
                  }
                : {})
            }
          }
          debug(`Received IPC message ${data.type}:`, JSON.stringify(safePayload))
        }
        Promise.resolve(this.handleMessage({ data })).catch((error) => this.dispatchError(error))
      }
      this._resolveReady?.()
    }
    this._onIpcDestroy = this.destroy.bind(this)
    this._ready = new Promise(resolve => {
      this._resolveReady = resolve
      ipc.on('torrent:port', this._onTorrentPort)
      ipc.on('destroy', this._onIpcDestroy)
    })

    this.serverMode = serverMode
    this.storageQuota = storageQuota
    this.currentFile = null

    const countWires = (wires) => {
      if (!wires?.length) return { numSeeders: 0, numLeechers: 0 }
      let numSeeders = 0
      for (let i = 0; i < wires.length; i++) {
        if (wires[i].isSeeder) numSeeders++
      }
      return { numSeeders, numLeechers: wires.length - numSeeders }
    }

    let lastStatsSentAt = 0
    const statsInterval = setInterval(() => {
      if (this.destroyed) return
      const currentTorrent = this.torrents.find(torrent => torrent.current)
      const numPeers = currentTorrent?.numPeers || 0
      const uploadSpeed = currentTorrent?.uploadSpeed || 0
      const downloadSpeed = currentTorrent?.downloadSpeed || 0
      const statsKey = `${numPeers}|${uploadSpeed}|${downloadSpeed}`
      const now = Date.now()
      // Re-send at a slow 5s heartbeat so late-attaching listeners (e.g. TorrentStats) do not stay stuck on "–".
      if (statsKey === lastStatsKey && now - lastStatsSentAt < 5_000) return
      lastStatsKey = statsKey
      lastStatsSentAt = now
      this.dispatch('stats', { numPeers, uploadSpeed, downloadSpeed })
    }, 200)
    this.intervals.add(statsInterval)
    statsInterval.unref?.()
    /** One list report for a burst of changes (ten downloads finishing together), a moment after the first of them. */
    this.reportSoon = () => {
      if (this._reportTimer || this.destroyed) return
      this._reportTimer = setTimeout(() => {
        this._reportTimer = null
        this.reportActivity(false)
      }, 150)
      this._reportTimer.unref?.()
    }
    /** Tell the app what every download is doing: every 5 s, and at once after a pause or a resume. */
    let lastIdleActivitySentAt = 0
    this.reportActivity = (periodic = false) => {
      if (this.destroyed) return
      const currentTorrent = this.torrents.find(torrent => torrent.current)
      // When completely idle on a periodic tick (no loaded/staging/active torrents), skip identical shelf rows with a 20s heartbeat (matching RESUME_GRACE_MS).
      if (periodic && !currentTorrent && this.torrents.length === 0 && this._torboxStages.size === 0 && this._relayWaiting.size === 0 && this._relayChoices.size === 0) {
        const shelfRows = this.finished.listRows(() => null)
        const idleKey = JSON.stringify(shelfRows)
        const now = Date.now()
        if (idleKey === lastIdleActivityKey && now - lastIdleActivitySentAt < 20_000) return
        lastIdleActivityKey = idleKey
        lastIdleActivitySentAt = now
      } else {
        lastIdleActivityKey = ''
        lastIdleActivitySentAt = 0
      }
      if (currentTorrent?.pieces) this.dispatch('progress', this.currentFile?.progress)
      const currentWires = countWires(currentTorrent?.wires)
      this.dispatch('activity', {
        current: {
          infoHash: currentTorrent?.infoHash,
          name: currentTorrent?.name,
          size: currentTorrent?.length,
          current: currentTorrent?.current,
          numSeeders: currentWires.numSeeders,
          totalSeeders: currentTorrent?.seeders || 0,
          numLeechers: currentWires.numLeechers,
          totalLeechers: currentTorrent?.leechers || 0,
          numPeers: currentTorrent?.numPeers || 0,
          downloadSpeed: currentTorrent?.downloadSpeed || 0,
          uploadSpeed: currentTorrent?.uploadSpeed || 0,
          magnetURI: currentTorrent?.magnetURI,
          addedAt: Number(currentTorrent?._cachedAt) || 0,
          date: currentTorrent?._cachedAt ? new Date(currentTorrent._cachedAt).toUTCString() : (currentTorrent?.date ?? (currentTorrent ? new Date(Date.now() - 1_000).toUTCString() : undefined)),
          ratio: currentTorrent?.ratio,
          episodes: currentTorrent ? this.episodeRows(currentTorrent) : [],
          activePaths: currentTorrent ? this.activeFilePaths(currentTorrent) : [],
          incompletePaths: currentTorrent ? this.incompleteFilePaths(currentTorrent) : [],
          ...this.otherFiles(currentTorrent),
          ...this.downloadState(currentTorrent),
          wholePackFallback: !!currentTorrent?._wholePackFallback
        },
        // A finished download being loaded to be shared keeps its row among the finished ones.
        staging: [
          ...Array.from(this._torboxStages.values(), (entry) => entry.stats).filter(Boolean), // none yet while TorBox is asked for it
          ...this._relayWaitingRows(),
          ...this._relayChoiceRows(),
          ...this.torrents.filter(torrent => torrent.staging && !torrent._restoringFinished).map(torrent => {
          const wires = countWires(torrent.wires)
          return {
            infoHash: torrent.infoHash,
            name: torrent.name,
            size: torrent.length,
            staging: torrent.staging,
            priority: torrent._downloadPriority || 'normal',
            priorityPaused: !!torrent._priorityPaused,
            // Held while an episode is watched ("Streamed Download"): the row says it waits its turn, not that it stalled.
            waiting: !!torrent._watchHeld,
            numSeeders: wires.numSeeders,
            totalSeeders: torrent?.seeders || 0,
            numLeechers: wires.numLeechers,
            totalLeechers: torrent.leechers || 0,
            numPeers: torrent.numPeers,
            downloadSpeed: torrent.downloadSpeed,
            uploadSpeed: torrent.uploadSpeed,
            magnetURI: torrent.magnetURI,
            addedAt: Number(torrent._cachedAt) || 0,
            date: torrent._cachedAt ? new Date(torrent._cachedAt).toUTCString() : (torrent.date ?? new Date(Date.now() - 1_000).toUTCString()),
            ratio: torrent.ratio,
            // Staging is where a batch spends its whole download, so this is the list that
            // matters: the pack is one swarm, but the thing being fetched is a set of episodes.
            episodes: this.episodeRows(torrent),
            activePaths: this.activeFilePaths(torrent),
            incompletePaths: this.incompleteFilePaths(torrent),
            ...this.otherFiles(torrent),
            ...this.downloadState(torrent),
            wholePackFallback: !!torrent._wholePackFallback
          }
        })
        ],
        // Every finished download, loaded or not (finishedShelf.js); a loaded one is described here.
        seeding: this.finished.listRows(torrent => {
          const wires = countWires(torrent.wires)
          return {
            infoHash: torrent.infoHash,
            name: torrent.name,
            size: torrent.length,
            seeding: torrent.seeding,
            numSeeders: wires.numSeeders,
            totalSeeders: torrent?.seeders || 0,
            numLeechers: wires.numLeechers,
            totalLeechers: torrent.leechers || 0,
            numPeers: torrent.numPeers,
            downloadSpeed: torrent.downloadSpeed,
            uploadSpeed: torrent.uploadSpeed,
            magnetURI: torrent.magnetURI,
            addedAt: Number(torrent._cachedAt) || 0,
            date: torrent._cachedAt ? new Date(torrent._cachedAt).toUTCString() : (torrent.date ?? new Date(Date.now() - 1_000).toUTCString()),
            ratio: torrent.ratio,
            // A finished download that is loaded lists its episodes too: one that finished between two reports (a small file,
            // a fast line) was never reported while it downloaded, and its opened row then showed the other files alone.
            episodes: this.episodeRows(torrent),
            activePaths: this.activeFilePaths(torrent),
            incompletePaths: this.incompleteFilePaths(torrent),
            ...this.otherFiles(torrent),
            ...this.downloadState(torrent)
          }
        })
      })
    }
    const activityInterval = setInterval(() => this.reportActivity(true), 5_000)
    this.intervals.add(activityInterval)
    activityInterval.unref?.()
    const spaceInterval = setInterval(() => { this.recheckNoSpace().catch(error => debug('Looking at the free space again failed', error)) }, NO_SPACE_RECHECK_MS)
    this.intervals.add(spaceInterval)
    spaceInterval.unref?.()

    this.streamPacer = serverMode === 'node' ? new StreamPacer(this, { userLimit: settings.downloadLimit }) : null
    const createServer = controller => {
      // On this computer only (127.0.0.1), for the app's own page and outside players: client/lib/streamServer.js (security audit 2026-11-11).
      this.server = openStreamServer(this, controller, serverMode)
      if (serverMode === 'node') this.streamPacer?.attachServer(this.server)
    }
    if (controller) controller.then(createServer)
    else createServer()

    this.tracker = new HTTPTracker({}, atob('aHR0cDovL255YWEudHJhY2tlci53Zjo3Nzc3L2Fubm91bmNl'))
    this._onUncaughtException = this.dispatchError.bind(this)
    process.on('uncaughtException', this._onUncaughtException)
    this.on('error', this._onUncaughtException)
  }

  /**
   * Loads the most recently used torrent from cache and resumes it.
   * @param {string|Buffer} torrent - Magnet URI, torrent file, or torrent info.
   */
  async loadLastTorrent(torrent) {
    debug('Loading last torrent: ', JSON.stringify(torrent))
    if (!torrent?.length && !(typeof torrent === 'object' && Object.keys(torrent).length)) return
    try {
      if (torrent && typeof torrent === 'object' && (torrent.relay || torrent.torbox)) return
      // Something the viewer opened in this run goes before it, whichever is ready first.
      const openSeq = this._localOpenSeq ? 0 : (this._localOpenSeq = 1)
      const rawSource = torrent?.id ?? torrent
      if (this._relayDisallowsDirectP2p()) {
        const preHash = String(torrent?.infoHash || '').toLowerCase()
        const preCache = preHash ? await this.torrentCache.get(preHash) : null
        if (!preHash) return
        // It is in none of the app's lists while it is in the player: not loaded, it has to be listed.
        if (!(await this._hasLocalCopy(preHash, preCache))) return await this._listAgain(preHash, preCache)
      }
      const normalized = await normalizeTorrentInput(rawSource)
      if (!normalized) return
      const hash = String(torrent?.infoHash || await getInfoHash(normalized) || '').toLowerCase()
      const cache = await this.torrentCache.get(hash)
      if (this._relayDisallowsDirectP2p()) {
        if (!hash) return
        if (!(await this._hasLocalCopy(hash, cache))) return await this._listAgain(hash, cache)
      }
      const added = await this.addTorrent(normalized, cache, true, false, undefined, undefined, undefined, openSeq)
      // It stays in the lists, as if it had been played before.
      if (added === 'replaced' && cache?.info) await this.addTorrent(normalized, cache)
    } catch (error) {
      this.dispatchError(error)
    }
  }

  /**
   * Always-on safety gate: executables / scripts never reach the disk.
   *
   * A torrent built on `UnsafeFileGuardStore` (every torrent `addTorrent` creates) keeps its other files: the store never opens,
   * writes or selects the dangerous ones, boundary pieces included. A torrent without that guard, or with no other video to
   * deliver, is destroyed.
   * @param {import('webtorrent').Torrent} torrent
   * @returns {Promise<{ ok: true, skipped?: string[] } | { ok: false, dangerous: string[] }>}
   */
  async enforceTorrentSafety (torrent) {
    if (!torrent || torrent.destroyed || this.destroyed) return { ok: false, dangerous: [] }
    if (!torrent.files?.length) {
      await new Promise((resolve) => {
        if (torrent.ready || torrent.destroyed) return resolve()
        // Let go of afterwards: an error somebody still listens for here is told to nobody else, and the viewer never heard of it.
        const ends = ['metadata', 'ready', 'close', 'error']
        const done = () => {
          for (const end of ends) torrent.removeListener(end, done)
          resolve()
        }
        for (const end of ends) torrent.once(end, done)
      })
    }
    if (!torrent.files?.length || torrent.destroyed || this.destroyed) {
      return torrent.destroyed ? { ok: false, dangerous: [] } : { ok: true }
    }

    const fileNames = torrent.files.map((f) => f.path || f.name)
    const dangerous = findDangerousTorrentFiles(fileNames)
    const dangerousIndexes = dangerous.length ? dangerousTorrentFileIndexes(fileNames) : []
    const hasSafeVideo = torrent.files.some((file, index) => !dangerousIndexes.includes(index) && videoRx.test(file.path || file.name || ''))

    if (!dangerous.length && hasSafeVideo) return { ok: true }

    const guarded = torrent._unsafeFileGuard?.fileIndexes
    const contained = dangerous.length > 0 && Array.isArray(guarded) && dangerousIndexes.every((idx) => guarded.includes(idx)) && hasSafeVideo
    if (contained) {
      if (!torrent._unsafeFilesSkippedNotice) {
        torrent._unsafeFilesSkippedNotice = true
        debug(`Skipping unsafe files of ${torrent.infoHash}:`, dangerous)
        this.dispatch('info', formatSkippedDangerousFilesMessage(dangerous))
      }
      return { ok: true, skipped: dangerous }
    }

    if (dangerous.length) {
      debug(`Blocked unsafe torrent ${torrent.infoHash}:`, dangerous)
    } else {
      debug(`Blocked video-less torrent ${torrent.infoHash}`)
    }
    for (const file of torrent.files) {
      try { if (!file._destroyed) file.deselect() } catch (_) {}
    }
    this.dispatchError(dangerous.length ? formatDangerousFilesMessage(dangerous) : 'This download has no video Shiro can play. Choose another one.')
    const hash = torrent.infoHash
    const wasCurrent = !!torrent.current
    torrent._removal = true
    try {
      // Nothing is deleted: a blocked torrent wrote nothing (every file was deselected before a piece was asked for), and the
      // file store's own clean-up removes every path the torrent names, recursively, so an entry named like one of the viewer's
      // folders would take that folder with it (security audit 2026-11-11, row 10).
      await this.remove(torrent, { destroyStore: false })
    } catch (e) {
      debug('Failed removing unsafe torrent', e)
    }
    if (hash) this.dispatch('untrack', hash)
    if (wasCurrent) {
      this.currentFile = null
      this.dispatch('loaded', {})
      this.dispatch('files', [])
    }
    try { await this.torrentCache.delete(hash) } catch (_) {}
    return { ok: false, dangerous }
  }

  /**
   * Handles the current torrent metadata once it becomes available and notifies listeners with file and magnet info.
   * @param {import('webtorrent').Torrent} torrent - Active torrent instance.
   */
  async torrentReady(torrent) {
    if (this.destroyed) return
    debug('Got torrent metadata:', torrent.name)
    // A dub in an mp4 sound file beside the episode is not one more thing to play.
    const isPlayable = playableTest(torrent.files)
    const files = torrent.files.filter(file => isPlayable(file) || !videoRx.test(file.path)).map(file => {
      return {
        infoHash: torrent.infoHash,
        fileHash: fileHashFor(torrent.infoHash, file.name, file.size ?? file.length),
        torrent_name: torrent.name,
        name: file.name,
        type: file.type,
        size: file.size,
        path: file.path,
        ...(torrent.path && file.path ? { localPath: diskPath(torrent.path, file.path) || resolvePath(torrent.path, file.path) } : {}),
        url: this.serverMode === 'node' ? streamAddress(this.server, file.streamURL) : file.streamURL
      }
    })
    this.dispatch('files', files)
    const timeout = setTimeout(() => {
      this.timeouts.delete(timeout)
      if (this.destroyed || torrent.destroyed) return
      // A torrent with everything it is wanted for needs no peer: a pack played for one episode is never whole.
      if (!this.wantedDone(torrent)) {
        if (torrent.numPeers === 0 && this.networking !== 'offline') this.dispatchError('Nobody who has this file is online. Choose another one.')
      }
    }, 30_000)
    this.timeouts.add(timeout)
    timeout.unref?.()
  }

  async addTorrent(id, cache, current = false, rescan = false, downloadPath, episodes, opts, openSeq) {
    if (this.destroyed || !id) return
    const normalizedId = (cache && id === cache) ? id : await normalizeTorrentInput(id)
    if (!normalizedId) return
    const preHash = cache?.infoHash || await getInfoHash(normalizedId)
    if (preHash) {
      while (this._pendingAdds.get(preHash)) {
        await this._pendingAdds.get(preHash).catch(() => {})
        if (this.destroyed) return
      }
      let releaseAdd
      const gate = new Promise((resolve) => { releaseAdd = resolve })
      this._pendingAdds.set(preHash, gate)
      const openGate = () => {
        if (this._pendingAdds.get(preHash) === gate) this._pendingAdds.delete(preHash)
        releaseAdd()
      }
      let added = null
      // Only the making of a torrent is one at a time. Once it is there, another request for the release joins it: its file list can
      // take for good to come (a magnet nobody has, a paused one), and a play does not wait for that.
      const onAdded = (torrent) => {
        added = torrent
        torrent._isBeingAdded = true
        if (torrent.magnetURI) openGate()
        else torrent.once('infoHash', openGate)
      }
      try {
        return await this._addTorrentLocked(normalizedId, cache, current, rescan, downloadPath, episodes, opts, preHash, openSeq, onAdded)
      } finally {
        if (added) added._isBeingAdded = false
        openGate()
      }
    }
    return await this._addTorrentLocked(normalizedId, cache, current, rescan, downloadPath, episodes, opts, null, openSeq)
  }

  async _addTorrentLocked(id, cache, current = false, rescan = false, downloadPath, episodes, opts, preHash = null, openSeq = null, onAdded = null) {
    if (this.destroyed || !id) return
    const isReplaced = () => openSeq != null && this._localOpenSeq !== openSeq
    if (isReplaced()) return 'replaced'
    debug(`${current ? 'Adding' : 'Staging'} torrent: ${!cache ? JSON.stringify(id) : `${cache.infoHash}:${cache.name}`}`)

    // A play names what to watch (`resolveWanted` turns it into played files); only a queued download adds to what the torrent
    // was queued for.
    const play = current ? playRequest(episodes, opts) : null
    const isForLobby = current && opts ? !!opts.lobby : !!cache?.lobby
    if (current) {
      if (openSeq == null) this._localOpenSeq = (this._localOpenSeq || 0) + 1
      episodes = undefined
      opts = undefined
      if (this.currentLocalFile || this.currentDirectFile || this.currentTorboxFiles) {
        this._clearLocalOrDirectFile()
      }
    }
    const infoHash = preHash || cache?.infoHash || await getInfoHash(id)
    const findExisting = () => infoHash
      ? this.torrents.find(torrent => (torrent.infoHash || torrent._pendingInfoHash) === infoHash)
      : null
    let existing = findExisting() || (!infoHash ? await this.get(structuredClone(id)) : null)
    const currentTorrent = current && this.torrents.find(torrent => torrent.current && torrent !== existing)
    if (currentTorrent) await this.promoteTorrent(currentTorrent, true, !!existing)
    if (isReplaced()) return 'replaced'
    // Re-check after awaiting promoteTorrent in case state changed while awaiting.
    existing = findExisting() || existing
    if (existing && !existing._removal) {
      debug(`Duplicate torrent detected: ${infoHash}, existing state: current=${existing.current}, staging=${existing.staging}, seeding=${existing.seeding}`)
      // A hash identifies a swarm, not the target episode. Merge this stage request before
      // returning so a second episode in the same pack is not falsely reported as ready.
      const bound = this.bindSeasonalProofRun(existing, opts)
      const acceptedOpts = acceptedSeasonalProofOptions(opts, bound
        ? normalizedSeasonalProofBinding({
            sessionId: existing._seasonalProofSessionId,
            runId: existing._seasonalProofRunId
          })
        : null)
      const before = JSON.stringify(serializableDeliveryIntents(existing))
      applyDeliveryIntents(existing, null, episodes, acceptedOpts)
      // Asked for by hand: a file of that episode the viewer dropped from this download earlier is wanted again
      // (torrentSelection.js `droppedAfterRequest`). What the app asks for by itself lifts nothing.
      const droppedBefore = serializedDroppedFileIndexes(existing)
      const filesKnown = existing.files?.length ? existing.files : savedFiles(cache)
      const droppedNow = isByViewer(opts) && droppedBefore.length && filesKnown.length
        ? droppedAfterRequest(filesKnown, droppedBefore, seasonalDeliveryIntent(episodes, acceptedOpts))
        : droppedBefore
      if (droppedNow.length !== droppedBefore.length) existing._seasonalDroppedFileIndexes = new Set(droppedNow)
      const deliveryIntentChanged = JSON.stringify(serializableDeliveryIntents(existing)) !== before || droppedNow.length !== droppedBefore.length
      // A fresh proof run swaps its File#done witness Set. Publish an empty/re-evaluated
      // payload immediately so a prior run's child mapping cannot remain live while this
      // torrent resumes; selection/observation then records only new completion events.
      if (bound && Array.isArray(existing.files)) this.publishSeasonalFileMappings(existing)
      if (play) (existing._playRequests ||= []).push(play)
      // Queued for download now, not only played.
      if (deliveryIntentChanged) existing._streamOnly = false
      // Asked for while it is still being loaded to be shared: it is more than that now.
      if (current || deliveryIntentChanged) existing._restoringFinished = false
      if (current) {
        existing.staging = false
        existing.seeding = false
        existing.current = current
        // Paused before its file list came, it would never get one to play from. With the list here, the file that is played decides ('current').
        if (existing._userPaused && !existing.ready) {
          existing._userPaused = false
          existing._noSpace = false
        }
        this.bumpTorrent(existing)
        this.dispatch('loaded', { id: existing.magnetURI, ...(existing.local ? { local: true } : {}), infoHash: existing.infoHash })
        // One that is still being added gives its files to the player when that is done (`_addTorrentLocked`).
        if (existing.ready && !existing._isBeingAdded) this.torrentReady(existing)
        else this.watchAvailability(existing)
        this.reportSoon?.()
      } else if (!rescan) this.dispatch('info', this.alreadyHereMessage(existing))
      // More was asked of it: that has to fit too. Not while it is being watched: playback is not cut off for a queue.
      if (deliveryIntentChanged && !existing.current) await this.pauseIfNoSpace(existing)
      this.applySelectionAll()
      if (deliveryIntentChanged || play) await this.saveTorrent(existing)
      await this.settle(existing)
      return
    } else if (existing?._removal) {
      const start = Date.now()
      while (existing._removal && !existing.destroyed && !this.destroyed && Date.now() - start < 5000) await new Promise(resolve => setTimeout(resolve, 100))
      const existingRemoval = this.torrents.find(torrent => torrent.infoHash === infoHash)
      if (existingRemoval && !existingRemoval._removal) {
        debug('Torrent still exists after the expected removal... aborting.')
        return
      }
      if (isReplaced()) return 'replaced'
    }

    // A torrent seen before stays in the folder it was saved to (AutoGrab has its own), so a restart resumes it there.
    const rawPath = cacheText(cache?.downloadPath) || ((typeof downloadPath === 'string' && downloadPath.trim())
      ? downloadPath.trim()
      : (this.settings.torrentPathNew || undefined))
    const path = rawPath ? this._resolveAllowedDownloadDir(rawPath, this.torrentPath || undefined) : (this.torrentPath || undefined)
    // A finished download from the shelf: its pause is in its row, and it stays in the finished list while it loads.
    const shelved = this.finished.get(infoHash)
    const paused = shelved ? !!shelved.paused : !!cache?.paused
    // Filter out loopback/private/link-local/CGNAT/non-ICANN tracker URLs from untrusted torrent/magnet metadata
    // unless the user explicitly configured that exact tracker URL in Settings.
    const isPrivateTrackerUrl = (rawUrl) => {
      try {
        const clean = String(rawUrl || '').trim()
        const u = new URL(clean)
        if (!['http:', 'https:', 'udp:', 'ws:', 'wss:'].includes(u.protocol) || !u.hostname) return true
        const written = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?(\[[^\]]*\]|[^:/?#]*)/i.exec(clean)?.[1] || ''
        return isOwnNetworkHost(u.hostname) || isOwnNetworkHost(written)
      } catch {
        return true
      }
    }
    const userTrackerSet = new Set((this.settings.trackers || []).map(u => String(u || '').trim()))
    const allowPrivateTrackers = this.settings.allowPrivateTrackers === true
    const safeOwnTrackers = (list) => (list || []).filter(url => typeof url === 'string' && url && (allowPrivateTrackers || userTrackerSet.has(url.trim()) || !isPrivateTrackerUrl(url)))
    // A saved download asks the release's own trackers again, beside the list from Settings. (Reading a saved entry drops its
    // tracker list, so a restart used to leave a download with the Settings list alone.)
    const noSwarm = this._relayDisallowsDirectP2p()
    // Keep the release's own trackers intact even in server-only mode (`_startDiscovery` is blocked below),
    // so `saveTorrent()` never permanently erases a private/public torrent's tracker list on disk.
    const ownTrackers = safeOwnTrackers([cacheText(cache?.['announce-list'])].flat(2))
    const isToSettle = !cache?.info || !cacheText(cache.downloadPath) || !!cache.filesUnchecked
    const added = this.add(structuredClone(cache?.info ? cache : id), {
      path,
      // Dangerous files never touch the disk, even through a boundary piece (`enforceTorrentSafety`).
      store: UnsafeFileGuardStore,
      // A new download that names a file another download holds is written into a folder of its own (heldFiles.js). One with
      // a saved folder stays there: that was decided when it was first added. Not so a magnet saved before its file list came:
      // its folder is only the one it was asked into, and nothing was decided yet. Nor one that was closed before the files that were
      // there had been checked (`filesUnchecked`): it wrote nothing yet.
      storeOpts: { settleFolder: isToSettle },
      // The list from Settings joins below, once the release has said whether it is private.
      announce: ownTrackers,
      ...(noSwarm ? { dht: false, lsd: false } : {}),
      bitfield: cache?.filesUnchecked ? undefined : cache?._bitfield, // those files can be others by now: each piece is read again
      // Nothing downloads until `applySelection` has decided which files should.
      deselect: true,
      paused: paused || noSwarm
    })
    added._filesUnchecked ??= isToSettle
    if (cache?.ownPlaces) added._hasOwnPlaces = true
    if (infoHash) added._pendingInfoHash = infoHash
    if (typeof added._startDiscovery === 'function') {
      const origStartDiscovery = added._startDiscovery.bind(added)
      added._startDiscovery = () => {
        if (this._relayDisallowsDirectP2p()) return
        return origStartDiscovery()
      }
      if (noSwarm && added.discovery) {
        try { added.discovery.destroy(); added.discovery = null } catch {}
      }
    }
    added.once('infoHash', () => {
      const fromSettings = this.settings.trackers || []
      const own = safeOwnTrackers(added.announce || [])
      added.announce = withoutRetiredTrackers(added.private
        // An entry saved by an older version holds the Settings list of its day as well; what is in that list now is taken out
        // (a private tracker the viewer also put into the Settings list goes with it).
        ? (cache ? own.filter(url => !fromSettings.includes(url)) : own)
        : [...new Set([...own, ...fromSettings])], Date.now(), { keep: fromSettings }) // a host in the viewer's own list is never taken out
    })
    const torrent = await added
    paceTorrentUpdates(torrent)
    this.streamPacer?.watchTorrent(torrent)
    this.turnPeersAwayQuietly(torrent)
    torrent.current = current
    torrent.staging = !current
    torrent._downloadPriority = torrent._downloadPriority || (typeof cache?.downloadPriority === 'string' ? cache.downloadPriority : (cache?.downloadPriority ? cacheText(cache.downloadPriority) : 'normal')) || 'normal'
    torrent._userPaused = paused
    torrent._noSpace = paused && !shelved && !!cache?.noSpace
    torrent._restoringFinished = !!shelved && !current && episodes == null && !opts
    const bound = this.bindSeasonalProofRun(torrent, opts)
    const acceptedOpts = acceptedSeasonalProofOptions(opts, bound
      ? normalizedSeasonalProofBinding({
          sessionId: torrent._seasonalProofSessionId,
          runId: torrent._seasonalProofRunId
        })
      : null)
    applyDeliveryIntents(torrent, cache?.seasonalDeliveryIntents, episodes, acceptedOpts)
    // The same for one that was not loaded: asked for again by hand, a dropped file is wanted again.
    const droppedSaved = stageEpisodes(cache?.seasonalDroppedFileIndexes)
    const droppedFromCache = isByViewer(opts) && droppedSaved.length
      ? droppedAfterRequest(savedFiles(cache), droppedSaved, seasonalDeliveryIntent(episodes, acceptedOpts))
      : droppedSaved
    if (droppedFromCache.length) torrent._seasonalDroppedFileIndexes = new Set(droppedFromCache)
    torrent._playedFileIndexes = new Set(stageEpisodes(cache?.playedFileIndexes))
    torrent._broughtInFileIndexes = new Set(stageEpisodes(cache?.broughtInFileIndexes))
    // More of them are noted by its file store as it makes them (unsafeFileStore.js).
    torrent._madeFileIndexes = new Set([...stageEpisodes(cache?.madeFileIndexes), ...(torrent._madeFileIndexes || [])])
    torrent._lobby = isForLobby
    if (play) torrent._playRequests = [play]
    // Only ever played, never queued: it wants the played files, not the release (torrentSelection.js). An entry saved before
    // this was recorded counts as played only when it is loaded to be played and was queued for nothing.
    torrent._streamOnly = !torrent._seasonalDeliveryIntents.length && (cache?.streamOnly !== undefined ? !!cache.streamOnly : current)
    torrent._torrentCache = this.torrentCache
    torrent._cachedAt = Number(cache?.cachedAt) || Date.now()
    torrent.date = new Date(torrent._cachedAt).toUTCString()
    this.bumpTorrent(torrent)
    // Publish staging as soon as the torrent object exists — don't wait for metadata ready.
    // Otherwise AutoGrab/UI never see the hash while magnets/HTTP resolve. Also write a lightweight
    // pending magnet record so restarting before metadata resolves does not permanently untrack it.
    if (torrent.staging && torrent.infoHash && !torrent._restoringFinished) {
      this.dispatch('staging', torrent.infoHash)
      // It has its hash before its magnet.
      const savePending = () => this.savePendingTorrent(torrent).catch(() => {})
      if (torrent.magnetURI) savePending()
      else torrent.once('infoHash', savePending)
    }
    // Mid-download ENOSPC/EDQUOT emitted by UnsafeFileGuardStore: pause cleanly instead of destroying the torrent.
    torrent.on('noSpace', async () => {
      if (this.destroyed || torrent.destroyed || torrent._noSpace) return
      torrent._noSpace = true
      try {
        await this.setPaused(torrent, true)
        await this.saveTorrent(torrent)
      } catch (_) {}
      this.dispatchError(`Not enough free space for ${torrent.name || 'this download'}: paused until there is room on disk.`)
    })
    this.watchAvailability(torrent)
    onAdded?.(torrent)

    // Always-on: reject torrents that ship executables / scripts (never download them).
    const safety = await this.enforceTorrentSafety(torrent)
    if (!safety.ok) return

    torrent.once('metadata', () => {
      if (!rescan && torrent.staging && torrent.progress < 1 && !cache?.infoHash) this.dispatch('info', 'Torrent queued for background download. Check the management page for progress...')
    })
    torrent.once('verified', async () => {
      if (this.destroyed || torrent.destroyed) return
      // Re-check after verify in case file list was incomplete earlier
      const again = await this.enforceTorrentSafety(torrent)
      if (!again.ok) return
      if (torrent.current && !torrent.ready && torrent.progress < 1 && !cache?.infoHash) this.dispatch('info', 'Detected already downloaded files. Verifying file integrity. This might take a minute...')
    })
    if (!torrent.ready) await new Promise(resolve => {
      if (torrent.destroyed || this.destroyed) return resolve()
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        torrent.removeListener('ready', done)
        torrent.removeListener('close', done)
        torrent.removeListener('error', done)
        resolve()
      }
      torrent.once('ready', done)
      torrent.once('close', done)
      torrent.once('error', done)
    })
    if (this.destroyed || torrent.destroyed) return
    torrent._rawStore?.noteWholeFiles?.()

    // Kept apart from a file that was already there (heldFiles.js): the viewer is told once, whenever that was decided (when
    // its file list arrived, or before its first write).
    const tellKeptApart = () => {
      if (!torrent._separateFolder || torrent._separateFolder.told) return
      torrent._separateFolder.told = true
      const why = torrent._separateFolder.because ? `${torrent._separateFolder.because} already has a file under the same name.` : 'a file of the same name was already there.'
      this.dispatch('info', `${torrent.name} is saved in a folder of its own, "${basename(torrent._separateFolder.folder)}": ${why}`)
    }
    tellKeptApart()
    torrent.on('separateFolder', () => {
      tellKeptApart()
      // Force re-selection after pieces are marked unverified in the new folder so WebTorrent re-requests them.
      torrent._lastSelectionKey = null
      // Pieces the engine had read from the file that was there are not this download's: what downloads is decided again, a
      // moment later (the store is in the middle of a write).
      setTimeout(() => { if (!this.destroyed && !torrent.destroyed) this.applySelectionAll() })
    })
    // The files are known: from here `applySelection` decides what downloads, and decides again whenever a file finishes.
    for (const file of torrent.files) file.once('done', () => this.onFileDone(torrent))
    // Finished, and its files are there but cannot be read now: that is no reason to download them again.
    if (torrent._restoringFinished && torrent._filesHeld && !this.wantedDone(torrent)) return this.finished.setAway(torrent)
    // A download that does not fit on disk is not started.
    if (torrent._noSpace && torrent._userPaused) {
      // Paused by the app for lack of space at an earlier start: looked at again now. With room it goes on; without, it stays
      // paused and nothing is said a second time (its row says why).
      torrent._userPaused = false
      torrent._noSpace = false
      if (!(await this.pauseIfNoSpace(torrent, { quiet: true }))) await this.setPaused(torrent, false)
    } else await this.pauseIfNoSpace(torrent)
    if (this.destroyed || torrent.destroyed) return
    torrent._downloadReady = true
    this.applySelectionAll()
    // Listed as finished, but its files say otherwise: it is a download again.
    if (torrent._restoringFinished && !this.wantedDone(torrent)) {
      torrent._restoringFinished = false
      this.dispatch('staging', torrent.infoHash)
      this.applySelectionAll()
    }

    let interval
    let torrentProgress = torrent.progress
    let savedRecord = ''
    // A piece counts toward progress from its last byte and is held a moment later, once it is checked and written. A save
    // between the two would be the last one of a paused download (its progress never moves again) and leave that piece out,
    // to be fetched again after a restart. So a piece that became held since the last save is a reason to save too.
    let heldSinceSave = false
    torrent.on('verified', () => { heldSinceSave = true })
    const stopInterval = () => {
      if (interval) {
        clearInterval(interval)
        this.intervals.delete(interval)
        interval = null
      }
    }
    const cacheBitfield = async (task = true) => {
      if (torrent.destroyed) stopInterval()
      const record = JSON.stringify(this.savedRecord(torrent))
      if (torrent.destroyed || (task && !heldSinceSave && torrentProgress === torrent.progress && savedRecord === record)) return
      heldSinceSave = false
      torrentProgress = torrent.progress
      savedRecord = record
      await this.saveTorrent(torrent)
    }
    // Everything it is wanted for is here: it moves on to seeding (or, past the seeding limit, to the finished list).
    let fromShelf = !!torrent._restoringFinished
    const finish = async () => {
      await cacheBitfield(false)
      await this.promoteTorrent(torrent)
      // The app drops the row from the downloading list when told it is seeding: send the lists so it shows up there. A
      // finished download loaded to be shared was in the finished list all along: the regular report says it is shared now.
      if (fromShelf) fromShelf = false
      else this.reportSoon()
    }
    const wrapTorrent  = async () => {
      stopInterval()
      await finish()
    }
    torrent._finish = finish
    if (torrent.done) await wrapTorrent()
    else {
      interval = setInterval(cacheBitfield, 5_000)
      this.intervals.add(interval)
      interval.unref?.()
      // Persist the stage intent even when no piece has arrived yet, so a restart keeps a narrow request narrow instead of
      // turning it into a whole-pack download.
      await cacheBitfield(false)
      // A pack taken for one episode is finished when that episode is, though WebTorrent calls it done only when every file is.
      if (this.wantedDone(torrent)) await finish()
    }
    this.bindTracker(torrent)
    torrent._isBeingAdded = false
    if (torrent.current) {
      this.dispatch('loaded', { id: torrent.magnetURI, ...(torrent.local ? { local: true } : {}), infoHash: torrent.infoHash })
      this.torrentReady(torrent)
    } else if (torrent.staging && torrent.progress < 1) this.dispatch('staging', torrent.infoHash)

    torrent.once('done', wrapTorrent)
    torrent.once('close', wrapTorrent)
  }

  /** Effective seeding limit for ephemeral played-only streams when Persist Files is off (0/unset means 1, i.e. discard on leave; FinishedShelf treats 0 as unlimited for kept downloads). */
  effectiveSeedingLimit () {
    const raw = Number(this.settings.seedingLimit)
    if (!Number.isFinite(raw) || raw <= 0) return 1
    return Math.min(SUPPORTS.maxSeeding, raw)
  }

  /**
   * Pause or resume a torrent where it is. Paused, it keeps its place in the list, fetches and shares nothing, and stays paused
   * across restarts until the viewer resumes it.
   */
  async setPaused (torrent, paused) {
    if (!torrent || torrent.destroyed) return
    torrent._userPaused = !!paused
    if (paused && torrent.current) {
      // Nothing plays from a paused torrent: it leaves the player and waits in the lists.
      const done = this.wantedDone(torrent)
      this.currentFile = null
      torrent.current = false
      torrent.staging = !done
      torrent.seeding = done
      this.bumpTorrent(torrent)
      this.dispatch('loaded', {})
      this.dispatch(done ? 'seeding' : 'staging', torrent.infoHash)
    }
    this.applySelectionAll()
    await this.saveTorrent(torrent)
    if (!paused) await this.settle(torrent)
    this.reportActivity()
  }

  /**
   * Keep a torrent's place in the lists true to what it still has to fetch: finished once everything it is wanted for is here,
   * downloading again when more is asked of a finished one.
   */
  async settle (torrent) {
    if (this.destroyed || !torrent || torrent.destroyed || !torrent._downloadReady || torrent.current) return
    const done = this.wantedDone(torrent)
    if (done && torrent.staging) await torrent._finish?.()
    else if (!done && torrent.seeding) {
      torrent.seeding = false
      torrent.staging = true
      this.bumpTorrent(torrent)
      this.dispatch('staging', torrent.infoHash)
      this.applySelectionAll()
      this.reportSoon()
    }
  }

  /** Take a torrent out of the engine; resolves once its store & files are closed. */
  unloadTorrent (torrent) {
    if (!torrent || torrent.destroyed || !this.torrents.includes(torrent)) return Promise.resolve()
    torrent._removal = true
    return new Promise(resolve => {
      let settled = false
      let timer = null
      const done = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve()
      }
      timer = setTimeout(done, 5_000)
      timer.unref?.()
      Promise.resolve(this.remove(torrent, { destroyStore: false }, done)).catch(done)
    })
  }

  /**
   * What the viewer is told after queueing a release the engine already has. One that was only played, queued with no
   * episode named, gets nothing more selected: it is not "queued and downloading", and the message says what is so.
   */
  alreadyHereMessage (torrent) {
    if (torrent._streamOnly && !this.keepsFiles(torrent)) return 'This one is only being played and is not kept. Turn on Persist files in Settings to keep what you play.'
    // With "Streamed Download" off a played release downloads whole, so the usual words fit it.
    if (torrent._streamOnly && this.settings.torrentStreamedDownload) return 'This one is already in your downloads: what you played from it is kept. Nothing more was added.'
    return 'This torrent is already queued and downloading in the background...'
  }

  /**
   * A finished torrent joins the finished downloads. With a seeding limit of N, the N most recently added share; an older one
   * leaves the engine and keeps its files and its row (finishedShelf.js `rebalance`). No limit: all share.
   *
   * "Persist Files" off, for a release that was only ever played: it is deleted once it is past the limit, and without a
   * limit above 1 as soon as it leaves the player, as it always was.
   *
   * @param {import('webtorrent').Torrent} torrent - Torrent to seed.
   */
  async seedTorrent(torrent) {
    if (!torrent || torrent.destroyed) return
    if (!this.keepsFiles(torrent) && !(this.effectiveSeedingLimit() > 1)) return this.completeTorrent(torrent)
    torrent._restoringFinished = false
    if (!torrent.seeding) {
      torrent.current = false
      torrent.staging = false
      torrent.seeding = true
      this.bumpTorrent(torrent)
      this.dispatch('seeding', torrent.infoHash)
      debug(`Seeding torrent: ${torrent.infoHash}`, torrent.magnetURI)
    }
    this.applySelectionAll()
  }

  /**
   * Promotes a torrent to an active or seeding state based on progress and persistence settings.
   * Also ensures staged/seeding torrents have files selected for download.
   *
   * @param {import('webtorrent').Torrent} torrent - Torrent to promote.
   * @param {boolean} [loaded=false] - True when switching from the current torrent to a new current torrent.
   * @param {boolean} [swapping=false] - True when switching from the current torrent to an existing torrent.
   */
  async promoteTorrent(torrent, loaded = false, swapping = false) {
    if (this.destroyed || torrent.destroyed) return
    if (torrent.current) {
      const seedingLimit = this.effectiveSeedingLimit()
      if (!this.wantedDone(torrent)) {
        if (this.keepsFiles(torrent) || (seedingLimit > 1 && (this.torrents.filter(_torrent => (_torrent.seeding || _torrent.staging) && !_torrent.destroyed)?.length + (!swapping ? 1 : 0) < seedingLimit))) {
          torrent.current = false
          torrent.staging = true
          this.bumpTorrent(torrent)
          this.dispatch('staging', torrent.infoHash)
          debug(`Loaded torrent did not finish downloading, moving to staging: ${torrent.infoHash}`, torrent.magnetURI)
        } else this.completeTorrent(torrent)
      } else if (loaded) await this.seedTorrent(torrent)
    } else await this.seedTorrent(torrent)
    this.applySelectionAll()
  }

  /**
   * Marks the torrent as complete, handles persistence or cache removal, and removes it from the client.
   *
   *  @param torrent the torrent to complete
   */
  async completeTorrent(torrent) {
    const keep = this.keepsFiles(torrent)
    torrent.current = false
    torrent.staging = false
    torrent.seeding = false
    if (keep) {
      await this.saveTorrent(torrent)
      const done = this.wantedDone(torrent)
      const stats = { infoHash: torrent.infoHash, name: torrent.name, folder: torrent.path || this.torrentPath, size: torrent.length, progress: done ? 1 : (this.downloadState(torrent).progress ?? torrent.progress), magnetURI: torrent.magnetURI, date: new Date(Date.now() - 1_000).toUTCString(), incomplete: !done, ...this.otherFiles(torrent), ...(torrent.private ? { private: true } : {}) }
      this.completed = Array.from(new Map([...(this.completed || []), stats].map(item => [item.infoHash, item])).values())
      this.dispatch('completed', stats)
    }
    debug(`Completed torrent: ${torrent.infoHash}:${keep}`)
    torrent._removal = true
    this.finished.remove(torrent.infoHash)
    if (keep) await this.unloadTorrent(torrent)
    else await this.discardTorrent(torrent)
  }

  /**
   * Moves the specified torrent to the front of the torrent list.
   * Useful for prioritizing torrents in UI and processing order.
   *
   * @param {import('webtorrent').Torrent} torrent - Torrent to prioritize.
   */
  bumpTorrent(torrent) {
    const index = this.torrents.indexOf(torrent)
    if (index > -1) this.torrents.splice(index, 1)
    this.torrents.unshift(torrent)
    this.applyPieceStrategy()
  }

  /**
   * Dispatches an event to the IPC channel once the client is ready.
   *
   * @param {string} type - Event type name.
   * @param {any} data - Event payload data.
   * @param {Transferable[]} [transfer] - Optional transferable objects for structured cloning.
   */
  async dispatch(type, data, transfer) {
    await this._ready
    this.message?.({ type, data }, transfer)
  }

  /**
   * Converts and filters an error before dispatching it to listeners.
   * Ignores common/expected connection-related errors.
   *
   * @param {Error|string} e - Error object or message to dispatch.
   */
  dispatchError(e) {
    const error = errorToString(e)
    // The last two: WebTorrent / simple-peer cleaning up after a WebRTC peer that was dropped before it connected
    // or answered (guarded in patches/webtorrent@3.0.21.patch); says nothing about the download and is not for the viewer.
    for (const exclude of ['WebSocket', 'User-Initiated Abort, reason=', 'Connection failed.', "Cannot read properties of null (reading 'removeListener')", "Cannot read properties of null (reading 'localDescription')"]) {
      if (error.startsWith(exclude)) {
        debug('Ignored transient peer error: ' + error)
        return
      }
    }
    console.error('Error: ' + error, e)
    // Non-fatal uTP/socket port-bind errors (e.g. Windows excluded UDP port range on fresh start, item 11.31):
    // WebTorrent continues over TCP; do not toast "A download ran into a problem" when no download failed.
    if (/^(?:bind|listen)\s+(?:EACCES|EADDRINUSE)\b/i.test(error) || /\b(?:bind|utp)\b.*\b(?:EACCES|EADDRINUSE)\b/i.test(error)) return
    if (!this.torrents?.length && /\b(?:EACCES|EADDRINUSE)\b/i.test(error)) return
    this.dispatch('error', error)
  }

  /**
   * Gracefully shuts down the TorrentClient, closing trackers, metadata, server, and destroying all torrents.
   * Emits a `destroyed` event via IPC once complete.
   */
  destroy() {
    debug('Destroying TorrentClient')
    if (this.destroyed || this._destroying) {
      debug('Ooops! TorrentClient is already destroyed!')
      if (this.destroyed) {
        this.ipc?.send('destroyed')
        this.ipc?.emit('destroyed')
      }
      return
    }
    this._destroying = true
    this.streamPacer?.destroy()
    clearTimeout(this._reportTimer)
    clearTimeout(this._awayTimer)
    clearTimeout(this._relayTimer)
    if (this._onTorrentPort) {
      this.ipc?.removeListener?.('torrent:port', this._onTorrentPort)
      this._onTorrentPort = null
    }
    if (this._onIpcDestroy) {
      this.ipc?.removeListener?.('destroy', this._onIpcDestroy)
      this._onIpcDestroy = null
    }
    const errHandler = this._onUncaughtException
    this._onUncaughtException = null
    for (const id of this.intervals) clearInterval(id)
    for (const id of this.timeouts) clearTimeout(id)
    this.intervals.clear()
    this.timeouts.clear()
    if (this.playerProcess) {
      this.playerProcess.removeAllListeners()
      this.playerProcess.kill()
      this.playerProcess = null
    }
    // Flush active torrent bitfields, finished shelf summary, and DHT nodes BEFORE super.destroy() marks
    // torrents as `destroyed = true` (which previously caused `close` -> `saveTorrent()` to bail out).
    // A TorBox download under way is stopped first, so that it can take its unfinished file with it.
    const stages = [...this._torboxStages.values()]
    for (const entry of stages) {
      entry.waiting.length = 0
      entry.isClosing = true
      entry.controller.abort(new Error('Worker destroyed'))
    }
    const flushAll = Promise.allSettled([
      Promise.allSettled(stages.map((entry) => entry.done)).then(() => this.torboxKept.settled()),
      ...this.torrents.filter((t) => !t.destroyed && t.infoHash).map((t) => this.saveTorrent(t)),
      Promise.resolve(this.finished.destroy()),
      Promise.resolve(this.saveDHT())
    ])
    const finalize = () => {
      this.torboxKept.close()
      for (const entry of this._torboxStages.values()) {
        try { entry.controller.abort(new Error('Worker destroyed')) } catch {}
      }
      this._torboxStages.clear()
      this.tracker?.destroy(() => null)
      this.currentDirectFile?.close?.('Worker destroyed')
      this.currentDirectFile = null
      this.currentTorboxFiles = null
      this.currentTorboxMeta = null
      this.localFileServer?.close?.()
      this.server?.close?.()
      const cleanupErrorHandlers = () => {
        if (errHandler) {
          process.removeListener('uncaughtException', errHandler)
          this.removeListener('error', errHandler)
        }
      }
      try {
        super.destroy(() => {
          // Remove error & uncaughtException handlers only after async socket/DHT teardown finishes (important on Android reload).
          cleanupErrorHandlers()
          this.ipc?.send('destroyed')
          this.ipc?.emit('destroyed')
        })
      } catch (error) {
        cleanupErrorHandlers()
        throw error
      }
    }
    Promise.race([flushAll, sleep(2_500)]).then(finalize, finalize)
  }
}
