import WebTorrent from 'webtorrent'
import HTTPTracker from 'http-tracker'
import { hex2bin, arr2hex, text2arr } from 'uint8-util'
import { fileHashFor, getInfoHash, inspectTorrentInput, normalizeTorrentInput, stringifyQuery, errorToString, TMP } from '@client/lib/util.js'
import { sleep, videoRx, isValidNumber, fastPrettyBytes } from '@/modules/util.js'
import { isOwnNetworkHost } from '@/modules/linkDownload.js'
import { describeEpisodeFiles } from '@/modules/anime/episodeFiles.js'
import { normalizeFileIndexHints, normalizeSeasonalTargetReference, intentFileSelection, servedHintIndexes, servedTargetFileMappings, storedDeliveryIntent } from '@/modules/torrentDelivery.js'
import { wantedFiles, episodeCompanions, selectedFiles, wantedProgress, savedFiles, otherFileRows, bringInAnswer, droppedAfterRequest } from '@/modules/torrentSelection.js'
import { withoutRetiredTrackers } from '@/modules/retiredTrackers.js'
import { dangerousTorrentFileIndexes, findDangerousTorrentFiles, formatDangerousFilesMessage, formatSkippedDangerousFilesMessage } from '@/modules/torrentSafety.js'
import UnsafeFileGuardStore from '@client/lib/unsafeFileStore.js'
import { openStreamServer, streamAddress, STREAM_HOST } from '@client/lib/streamServer.js'
import { StreamPacer, paceTorrentUpdates } from '@client/lib/streamPacing.js'
import { LocalDiskFile, LocalFileServer, RemoteHttpFile, VirtualDirectFile, findSiblingSubtitles } from '@client/lib/localFileServer.js'
import { TorBoxClient, torboxWritePlaces } from '@client/lib/torbox.js'
import TorboxKept, { removeKeptFiles } from '@client/lib/torboxKept.js'
import { RelayServerClient } from '@client/lib/relayServer.js'
import { normalizeRelayServerConfig, normalizeRelayServerUrl, plainRelayError } from '@/modules/relayServerConfig.js'
import { normalizeTorrentInfoHash, validateAutoGrabStagePayload } from '@/modules/seasonal/grab/torrentPayload.js'
import { SUPPORTS } from '@/modules/support.js'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { basename, dirname, parse as parsePath, resolve as resolvePath, sep as pathSep } from 'node:path'
import { realpath, readdir, copyFile, lstat } from 'node:fs/promises'
import Cache from '@client/lib/torrentcache.js'
import { removeTorrentFiles, filesOnDisk, diskPath } from '@client/lib/torrentFiles.js'
import FinishedShelf from '@client/lib/finishedShelf.js'
import DiskProof from '@client/lib/diskProof.js'
import { placeState, readSavedEntry, awayNotice } from '@client/lib/placeState.js'

/** How often a download the app paused for lack of space is looked at again while the app runs. */
export const NO_SPACE_RECHECK_MS = 5 * 60_000
import Debug from 'debug'
import bencode from 'bencode'
import { TRACKER_ATTEMPT_MS, TRACKER_OUTAGE_COOLDOWN_MS, trackerHealth, trackerKey } from '@/modules/seasonal/grab/trackerHealth.js'
const debug = Debug('torrent:worker')

/** Cache key holding the DHT routing table carried between sessions. */
const DHT_CACHE_KEY = 'dht-nodes.json'
/** Cap on persisted DHT nodes. The table refills itself, so this only needs to be enough to skip a cold bootstrap. */
const DHT_CACHE_LIMIT = 500
/** How often the DHT routing table is written to disk. */
const DHT_SAVE_INTERVAL = 300_000

/**
 * A stage message crosses a renderer-owned MessagePort, so normalize its episode requests
 * at the worker boundary. The server's file hints get their own path-confirming validator in
 * `torrentDelivery.js`; a bare numeric index is deliberately not actionable.
 * @param {unknown} values
 * @returns {number[]}
 */
function stageEpisodes (values) {
  if (!Array.isArray(values)) return []
  return [...new Set(values.flatMap((value) => {
    if (value == null || (typeof value === 'string' && !value.trim())) return []
    const index = Number(value)
    return Number.isInteger(index) && index >= 0 ? [index] : []
  }))]
}

function normalizedExtrasKind (value) {
  const kind = String(value || '').trim()
  return kind || null
}

/**
 * Proof messages are accepted only for the renderer-owned worker session and stage run that
 * requested them.  Keep tokens deliberately boring/serializable because they cross both an
 * Electron MessagePort and the torrent cache boundary.
 * @param {unknown} value
 * @returns {string}
 */
function normalizedSeasonalProofToken (value) {
  const token = String(value || '').trim()
  return /^[A-Za-z0-9._:-]{8,160}$/.test(token) ? token : ''
}

function normalizedSeasonalProofBinding (value) {
  const sessionId = normalizedSeasonalProofToken(value?.sessionId)
  const runId = normalizedSeasonalProofToken(value?.runId)
  return sessionId && runId ? { sessionId, runId } : null
}

/**
 * Proof bindings are issued by the main process for one live renderer worker run.  Do not
 * accept the private binding field from an incoming stage payload: only a successful local
 * run bind may attach it to an intent.
 */
function acceptedSeasonalProofOptions (opts, binding = null) {
  const { _seasonalProofBinding, ...unbound } = opts || {}
  return binding ? { ...unbound, _seasonalProofBinding: binding } : unbound
}

/**
 * One torrent can be the best source for more than one target. Preserve every independent
 * staging request rather than flattening all episodes and all provider hints into one
 * unsafe cross-product (a path hint for OVA 1 must never decide OVA 2).
 */
function seasonalDeliveryIntent (episodes, opts = {}) {
  const fileIndexHints = normalizeFileIndexHints(opts?.fileIndexHints)
  const extrasTarget = !!opts?.extrasTarget
  const extrasKind = normalizedExtrasKind(opts?.extrasKind)
  const target = normalizeSeasonalTargetReference(opts)
  // A stage naming its target but no episode (episode 0 dropped on the way) asks for the target's own episode: with no intent
  // the worker would take the whole torrent.
  const staged = stageEpisodes(episodes)
  const wantedEpisodes = staged.length || !target ? staged : [target.targetEpisode]
  const seasonHint = Number(opts?.seasonHint)
  // This is deliberately runtime-only. `serializableDeliveryIntents` strips it before a
  // torrent cache write, so a restored target must be explicitly bound again this session.
  const proofBinding = normalizedSeasonalProofBinding(opts?._seasonalProofBinding)
  if (!wantedEpisodes.length && !fileIndexHints.length) return null
  return {
    wantedEpisodes,
    extrasTarget,
    ...(extrasKind ? { extrasKind } : {}),
    ...(target || {}),
    ...(Number.isFinite(seasonHint) && seasonHint > 0 ? { seasonHint } : {}),
    ...(proofBinding ? { _seasonalProofBinding: proofBinding } : {}),
    ...(fileIndexHints.length ? { fileIndexHints } : {})
  }
}

/**
 * What a play asked to watch (an episode, the server's proven file), in the shape of a queued request. It never names an
 * AutoGrab target and never carries a proof run: a play claims no file for anything.
 */
function playRequest (episodes, opts) {
  const { targetMediaId, targetEpisode, mediaId, anilistId, episode, nextEpisode, _seasonalProofBinding, ...asked } = opts || {}
  return seasonalDeliveryIntent(episodes, asked)
}

/** A magnet for a release: the one it was asked for by, or of its torrent file the hash and the trackers. @param {any} torrentID @param {string} hash */
function magnetFor (torrentID, hash) {
  if (typeof torrentID === 'string' && /^magnet:/i.test(torrentID)) return torrentID
  let trackers = []
  if (torrentID instanceof Uint8Array) {
    try {
      const { announce, 'announce-list': lists } = bencode.decode(torrentID)
      trackers = [...new Set([announce, ...(lists || []).flat(2)].filter(Boolean).map(cacheText))]
    } catch {}
  }
  return `magnet:?xt=urn:btih:${hash}${trackers.map((url) => `&tr=${encodeURIComponent(url)}`).join('')}`
}

/** What a release is called by what it was asked for by, before anybody has said more of it. @param {any} torrentID @returns {string} */
function nameFor (torrentID) {
  try {
    if (typeof torrentID === 'string') return new URL(torrentID).searchParams.get('dn') || ''
    const { info } = bencode.decode(torrentID)
    return cacheText(info['name.utf-8'] || info.name) || ''
  } catch { return '' }
}

/** Text comes back from the torrent cache as bytes (its format has no text type): text again, at any depth. */
function cacheText (value) {
  if (value instanceof Uint8Array) return new TextDecoder().decode(value)
  if (Array.isArray(value)) return value.map(cacheText)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, cacheText(entry)]))
  return value
}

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

function normalizeStoredDeliveryIntents (value) {
  if (!Array.isArray(value)) return []
  const result = []
  for (const raw of value) {
    const intent = seasonalDeliveryIntent(raw?.wantedEpisodes ?? raw?.episodes, raw)
    if (intent) result.push(intent)
  }
  return result
}

/**
 * Cache entries can preserve delivery intent but never the live proof-run binding that makes an
 * automatic local assertion possible.
 */
function normalizeCachedDeliveryIntents (value) {
  return normalizeStoredDeliveryIntents(cacheText(value)).map((intent) => {
    const { _seasonalProofBinding, ...cached } = intent
    return cached
  })
}

/**
 * Add/revise one stage request. Repeating the same target can improve a pathless request
 * with a later path-backed hint; two incompatible path hints instead lose their shortcut
 * and fall back to filenames. That is intentionally conservative.
 */
function mergeDeliveryIntent (intents, incoming) {
  if (!incoming) return intents
  const next = [...intents]
  const at = next.findIndex((intent) => intentBaseKey(intent) === intentBaseKey(incoming))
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

function serializableDeliveryIntents (torrent) {
  return normalizeStoredDeliveryIntents(torrent?._seasonalDeliveryIntents).map(storedDeliveryIntent)
}

function serializedDroppedFileIndexes (torrent) {
  const raw = torrent?._seasonalDroppedFileIndexes
  const values = raw instanceof Set ? [...raw] : raw
  return stageEpisodes(values)
}

// HACK: this is https only, but electron doesn't run in https, weird.
if (!globalThis.FileSystemFileHandle) globalThis.FileSystemFileHandle = false

export default class TorrentClient extends WebTorrent {
  player = ''
  /** @type {ReturnType<spawn>} */
  playerProcess = null
  networking = 'online'
  intervals = new Set()
  timeouts = new Set()
  localFileServer = new LocalFileServer()
  /** @type {LocalDiskFile | null} */
  currentLocalFile = null
  /** @type {VirtualDirectFile | null} */
  currentDirectFile = null
  /** @type {Map<string, { file: RemoteHttpFile, url: string }> | null} */
  currentTorboxFiles = null
  /** @type {{ infoHash: string, name: string, size: number, itemId: string | number } | null} */
  currentTorboxMeta = null
  /** @type {Map<string, { controller: AbortController, stats: any }>} */
  _torboxStages = new Map()
  /** Requests that are not taken in yet, and removals under way by info hash (`arrive`). */
  _arrivals = new Set()
  _removals = new Map()
  _removedAt = new Map()
  _arrivalSeq = 0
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
      if (periodic && !currentTorrent && this.torrents.length === 0 && this._torboxStages.size === 0) {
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

  setMainAllowlist (allowlist) {
    if (!allowlist || typeof allowlist !== 'object') return
    this._mainAllowlist = {
      roots: Array.isArray(allowlist.roots) ? [...allowlist.roots] : [],
      players: Array.isArray(allowlist.players) ? [...allowlist.players] : []
    }
    this.player = this._resolveAllowedPlayer(this.settings?.playerPath)
    const defaultDir = (SUPPORTS.isAndroid ? this.TMPDIR : TMP) || ''
    const nextPath = this._resolveAllowedDownloadDir(this.settings?.torrentPathNew, defaultDir)
    if (nextPath && nextPath !== this.torrentPath) {
      this.torrentPath = nextPath
      this.torrentCache = new Cache(this.torrentPath)
      if (this.diskProof) this.diskProof.memory = null
    }
  }

  _normFsPath (p) {
    const resolved = resolvePath(String(p || ''))
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }

  _resolveAllowedPlayer (raw) {
    const clean = typeof raw === 'string' ? raw.trim() : ''
    if (!clean) return ''
    if (/^(?:\\\\|\/\/)/.test(clean)) return ''
    if (!this._mainAllowlist) return clean
    const target = this._normFsPath(clean)
    const allowed = (this._mainAllowlist.players || []).some((p) => p && this._normFsPath(p) === target)
    return allowed ? resolvePath(clean) : ''
  }

  _isAllowedDownloadDir (raw) {
    const clean = typeof raw === 'string' ? raw.trim() : ''
    if (!clean) return false
    if (!this._mainAllowlist) return true
    const target = this._normFsPath(clean)
    const roots = [TMP, ...(this._mainAllowlist.roots || [])].filter(Boolean)
    return roots.some((root) => {
      const r = this._normFsPath(root)
      if (target === r) return true
      const prefix = r.endsWith(pathSep) ? r : r + pathSep
      return target.startsWith(prefix)
    })
  }

  _resolveAllowedDownloadDir (raw, fallback) {
    const clean = typeof raw === 'string' ? raw.trim() : ''
    if (!clean) return fallback
    if (this._isAllowedDownloadDir(clean)) return clean
    return fallback
  }

  /**
   * Loads the most recently used torrent from cache and resumes it.
   * @param {string|Buffer} torrent - Magnet URI, torrent file, or torrent info.
   */
  async loadLastTorrent(torrent) {
    debug('Loading last torrent: ', JSON.stringify(torrent))
    if (!torrent?.length && !(typeof torrent === 'object' && Object.keys(torrent).length)) return
    try {
      const rawSource = torrent?.id ?? torrent
      const normalized = await normalizeTorrentInput(rawSource)
      if (!normalized) return
      const cache = await this.torrentCache.get(torrent?.infoHash || await getInfoHash(normalized))
      await this.addTorrent(normalized, cache, true)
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
        const done = () => resolve()
        torrent.once('metadata', done)
        torrent.once('ready', done)
        torrent.once('close', done)
        torrent.once('error', done)
      })
    }
    if (!torrent.files?.length || torrent.destroyed || this.destroyed) {
      return torrent.destroyed ? { ok: false, dangerous: [] } : { ok: true }
    }

    const fileNames = torrent.files.map((f) => f.path || f.name)
    const dangerous = findDangerousTorrentFiles(fileNames)
    if (!dangerous.length) return { ok: true }

    const dangerousIndexes = dangerousTorrentFileIndexes(fileNames)
    const guarded = torrent._unsafeFileGuard?.fileIndexes
    const contained = Array.isArray(guarded) && dangerousIndexes.every((idx) => guarded.includes(idx)) &&
      torrent.files.some((file, index) => !dangerousIndexes.includes(index) && videoRx.test(file.path || file.name || ''))
    if (contained) {
      if (!torrent._unsafeFilesSkippedNotice) {
        torrent._unsafeFilesSkippedNotice = true
        debug(`Skipping unsafe files of ${torrent.infoHash}:`, dangerous)
        this.dispatch('info', formatSkippedDangerousFilesMessage(dangerous))
      }
      return { ok: true, skipped: dangerous }
    }

    debug(`Blocked unsafe torrent ${torrent.infoHash}:`, dangerous)
    for (const file of torrent.files) {
      try { if (!file._destroyed) file.deselect() } catch (_) {}
    }
    this.dispatchError(formatDangerousFilesMessage(dangerous))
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
    const files = torrent.files.map(file => {
      return {
        infoHash: torrent.infoHash,
        fileHash: fileHashFor(torrent.infoHash, file.name, file.size ?? file.length),
        torrent_name: torrent.name,
        name: file.name,
        type: file.type,
        size: file.size,
        path: file.path,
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

  /**
   * Searches the current torrent for subtitle files matching the current video and sends them to the renderer.
   * @param {object} targetFile - File currently being processed.
   */
  async findSubtitleFiles(targetFile) {
    const MAX_TORRENT_SUB_BYTES = 25 * 1024 * 1024
    const TEXT_SUB_RX = /\.(ass|ssa|srt|vtt)$/i
    const currentTorrent = this.torrents.find(torrent => torrent.current)
    if (!currentTorrent?.files) return
    const videoFiles = currentTorrent.files.filter(file => videoRx.test(file.name))
    const videoName = targetFile.name.substring(0, targetFile.name.lastIndexOf('.')) || targetFile.name
    // array of subtitle files that match video name, or all subtitle files when only 1 vid file
    const subfiles = currentTorrent.files.filter(file =>
      TEXT_SUB_RX.test(file.name) &&
      (Number(file.length ?? file.size) || 0) <= MAX_TORRENT_SUB_BYTES &&
      (videoFiles.length === 1 ? true : file.name.includes(videoName))
    )
    debug(`Found ${subfiles?.length} subtitle files`)
    for (const file of subfiles) {
      try {
        const data = await file.arrayBuffer()
        if (targetFile !== this.currentFile) return
        if (data.byteLength > MAX_TORRENT_SUB_BYTES) continue
        this.dispatch('subtitleFile', { name: file.name, data: new Uint8Array(data) }, [data])
      } catch (err) {
        debug('Failed to read torrent subtitle file:', file?.name, err?.message || err)
      }
    }
  }

  /**
   * Adds a torrent to the client for downloading or staging.
   * Restores from cache if available, verifies existing files, and begins progress tracking.
   *
   * @param {string|Buffer} id - Magnet URI, torrent file, info hash, or parseTorrent from cache.
   * @param {object} [cache] - Cached torrent metadata (if available).
   * @param {boolean} [current=false] - Whether to set as the active torrent for playback.
   * @param {boolean} [rescan=false] - True if adding during a cache rescan.
   */
  /**
   * @param {string | Uint8Array} id
   * @param {object | null} cache
   * @param {boolean} [current=false]
   * @param {boolean} [rescan=false]
   * @param {string} [downloadPath] Per-add override; else settings.torrentPathNew
   * @param {number[]} [episodes] Wanted episodes — a batch downloads only these files.
   * @param {{ extrasTarget?: boolean, extrasKind?: string | null, seasonHint?: number, targetMediaId?: number, targetEpisode?: number, seasonalProofSessionId?: string, seasonalProofRunId?: string, fileIndexHints?: Array<{ index: number, path?: string, source?: string }> }} [opts]
   *   Prefer OVA/Special files inside a parent pack. A served file hint is used only while its
   *   file still sits at its index under the same path in the torrent manifest.
   */
  /**
   * Attach a renderer-issued proof run to this live torrent. A delayed stage message must
   * not replace a newer run for the same swarm: it may still merge download intent, but it
   * cannot make its old File#done event authoritative again.
   * @param {import('webtorrent').Torrent} torrent
   * @param {any} opts
   */
  bindSeasonalProofRun (torrent, opts) {
    const sessionId = normalizedSeasonalProofToken(opts?.seasonalProofSessionId)
    const runId = normalizedSeasonalProofToken(opts?.seasonalProofRunId)
    if (!torrent || !sessionId || !runId || sessionId !== this.seasonalProofSessionId) return false
    const currentSession = normalizedSeasonalProofToken(torrent._seasonalProofSessionId)
    const currentRun = normalizedSeasonalProofToken(torrent._seasonalProofRunId)
    if (currentSession && currentRun && (currentSession !== sessionId || currentRun !== runId)) {
      debug(`Ignoring stale seasonal proof run for ${torrent.infoHash || 'unresolved'}: ${runId}`)
      return false
    }
    if (currentSession !== sessionId || currentRun !== runId) {
      // `file.done` can be reconstructed from an old cache bitfield. A fresh run needs a
      // fresh File#done event, never merely a true property copied from prior state.
      torrent._seasonalProofDoneFileIndexes = new Set()
    }
    torrent._seasonalProofSessionId = sessionId
    torrent._seasonalProofRunId = runId
    return true
  }

  async addTorrent(id, cache, current = false, rescan = false, downloadPath, episodes, opts) {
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
      try {
        return await this._addTorrentLocked(normalizedId, cache, current, rescan, downloadPath, episodes, opts, preHash)
      } finally {
        if (this._pendingAdds.get(preHash) === gate) this._pendingAdds.delete(preHash)
        releaseAdd()
      }
    }
    return await this._addTorrentLocked(normalizedId, cache, current, rescan, downloadPath, episodes, opts, null)
  }

  async _addTorrentLocked(id, cache, current = false, rescan = false, downloadPath, episodes, opts, preHash = null) {
    if (this.destroyed || !id) return
    debug(`${current ? 'Adding' : 'Staging'} torrent: ${!cache ? JSON.stringify(id) : `${cache.infoHash}:${cache.name}`}`)

    // A play names what to watch (`resolveWanted` turns it into played files); only a queued download adds to what the torrent
    // was queued for.
    const play = current ? playRequest(episodes, opts) : null
    if (current) {
      this._localOpenSeq = (this._localOpenSeq || 0) + 1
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
      const droppedNow = opts?.unattended !== true && droppedBefore.length && Array.isArray(existing.files)
        ? droppedAfterRequest(existing.files, droppedBefore, seasonalDeliveryIntent(episodes, acceptedOpts))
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
      if (current) {
        existing.staging = false
        existing.seeding = false
        existing.current = current
        this.bumpTorrent(existing)
        this.dispatch('loaded', { id: existing.magnetURI, ...(existing.local ? { local: true } : {}), infoHash: existing.infoHash })
        if (existing.ready) this.torrentReady(existing)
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
    const ownTrackers = safeOwnTrackers([cacheText(cache?.['announce-list'])].flat(2))
    const added = this.add(structuredClone(cache?.info ? cache : id), {
      path,
      // Dangerous files never touch the disk, even through a boundary piece (`enforceTorrentSafety`).
      store: UnsafeFileGuardStore,
      // A new download that names a file another download holds is written into a folder of its own (heldFiles.js). One with
      // a saved folder stays there: that was decided when it was first added.
      storeOpts: { settleFolder: !cacheText(cache?.downloadPath) },
      // The list from Settings joins below, once the release has said whether it is private.
      announce: ownTrackers,
      bitfield: cache?._bitfield,
      // Nothing downloads until `applySelection` has decided which files should.
      deselect: true,
      paused
    })
    if (infoHash) added._pendingInfoHash = infoHash
    // The tracker list is made complete here, before anything announces. So far it holds the release's own trackers: from its
    // torrent file or magnet, or as saved with it. Any release but a private one also asks the list from Settings.
    // A private release (its own flag says so) is announced to its own trackers only: its hash is never handed to the public
    // trackers from Settings. WebTorrent keeps it out of DHT and peer exchange by the same flag, and out of local peer
    // discovery with Shiro's patch. A magnet does not carry the flag: until such a release has been saved once and is
    // loaded from its entry, it is treated as any other.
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
    const droppedFromCache = stageEpisodes(cache?.seasonalDroppedFileIndexes)
    if (droppedFromCache.length) torrent._seasonalDroppedFileIndexes = new Set(droppedFromCache)
    torrent._playedFileIndexes = new Set(stageEpisodes(cache?.playedFileIndexes))
    torrent._broughtInFileIndexes = new Set(stageEpisodes(cache?.broughtInFileIndexes))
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
    const timeout = setTimeout(() => {
      this.timeouts.delete(timeout)
      const seeders = torrent?.wires?.filter(wire => wire.isSeeder)?.length
      if (!this.destroyed && !torrent.destroyed && torrent.current && !torrent.progress && !torrent.ready && torrent.numPeers === 0 && this.networking !== 'offline') this.dispatchError('Nobody who has this file is online. Choose another one.')
      else if (!this.destroyed && !torrent.destroyed && torrent.current && !this.wantedDone(torrent) && torrent.progress < .95 && isValidNumber(seeders) && seeders < 5 && isValidNumber(torrent.numPeers) && torrent.numPeers < 25 && this.networking !== 'offline') this.dispatch('info', 'Availability Warning! This release is poorly seeded and likely will have playback issues such as buffering!')
    }, 30_000)
    this.timeouts.add(timeout)
    timeout.unref?.()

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
    if (torrent.current) {
      this.dispatch('loaded', { id: torrent.magnetURI, ...(torrent.local ? { local: true } : {}), infoHash: torrent.infoHash })
      this.torrentReady(torrent)
    } else if (torrent.staging && torrent.progress < 1) this.dispatch('staging', torrent.infoHash)

    torrent.once('done', wrapTorrent)
    torrent.once('close', wrapTorrent)
  }

  /** What a torrent's saved entry remembers besides its pieces: what it was queued for, what was played or dropped from it, its folder, a pause. */
  savedRecord (torrent) {
    const intents = serializableDeliveryIntents(torrent)
    const dropped = serializedDroppedFileIndexes(torrent)
    const played = stageEpisodes([...(torrent?._playedFileIndexes || [])])
    const broughtIn = stageEpisodes([...(torrent?._broughtInFileIndexes || [])])
    return {
      ...(intents.length ? { seasonalDeliveryIntents: intents } : {}),
      ...(dropped.length ? { seasonalDroppedFileIndexes: dropped } : {}),
      ...(played.length ? { playedFileIndexes: played } : {}),
      ...(broughtIn.length ? { broughtInFileIndexes: broughtIn } : {}),
      streamOnly: torrent?._streamOnly ? 1 : 0,
      ...(torrent?._downloadPriority && torrent._downloadPriority !== 'normal' ? { downloadPriority: torrent._downloadPriority } : {}),
      ...(torrent?._userPaused ? { paused: 1 } : {}),
      ...(torrent?._userPaused && torrent?._noSpace ? { noSpace: 1 } : {}),
      ...(torrent?.path ? { downloadPath: String(torrent.path) } : {})
    }
  }

  /** The folder a saved torrent's files are in: the one it was downloaded to, else the download location in Settings. */
  folderOf (cache) {
    return cacheText(cache?.downloadPath) || this.torrentPath
  }

  /**
   * Whether a limit must leave this torrent's files alone. Always for a download that was queued: only the viewer removes
   * it. A release that was only ever played is kept when "Persist Files" is on; with it off it makes room once the seeding
   * limit is reached, as it always has.
   */
  keepsFiles (torrent) {
    return !!this.settings.torrentPersist || !torrent?._streamOnly
  }

  /**
   * How far a download is, as the lists show it: over the files it is wanted for, so a pack taken for one episode reads as
   * done when that episode is. And whether the viewer paused it.
   */
  downloadState (torrent) {
    if (!torrent || torrent.destroyed) return {}
    const paused = !!torrent._userPaused
    // `stopped` marks a finished download that is not shared; a loaded one is.
    const stopped = false
    if (torrent.done) return { paused, stopped, progress: 1, eta: 0 }
    // Paused by the app because it does not fit (`pauseIfNoSpace`), not by the viewer: the row says so.
    const noSpace = paused && torrent._noSpace ? { noSpace: true } : {}
    if (!torrent.ready || !(torrent._wantedFileIndexes instanceof Set)) return { paused, ...noSpace, stopped, progress: torrent.progress, eta: torrent.timeRemaining }
    const { size, downloaded, progress, done } = wantedProgress(torrent.files, torrent._wantedFileIndexes, { broughtIn: torrent._broughtInFileIndexes })
    const speed = torrent.downloadSpeed
    // `keptBytes` / `wantedBytes`: what is held and total size of the files this download is wanted for. The stuck-download and
    // trickling rules read them (hashRematch.js): the speed is above zero also while nothing of the file arrives, and `progress` stops moving at 99.9% until the file is done.
    return { paused, ...noSpace, stopped, progress, keptBytes: downloaded, wantedBytes: size, eta: done ? 0 : speed ? ((size - downloaded) / speed) * 1000 : Infinity }
  }

  /**
   * A saved download's line in the finished list, read from its saved entry and the files on disk: how far it is over the files
   * it was wanted for, and whether those files are there at their full size.
   */
  async savedStats (cache) {
    const files = savedFiles(cache)
    const { wanted } = wantedFiles(files, {
      intents: normalizeCachedDeliveryIntents(cache.seasonalDeliveryIntents),
      played: cache.playedFileIndexes,
      dropped: cache.seasonalDroppedFileIndexes,
      streamOnly: !!cache.streamOnly,
      streamedDownload: !!this.settings.torrentStreamedDownload
    })
    const broughtIn = stageEpisodes(cache.broughtInFileIndexes)
    const { progress, done, size: wantedSize } = wantedProgress(files, wanted, { broughtIn })
    const verified = await filesOnDisk(this.folderOf(cache), files, wanted)
    const other = otherFileRows(files, wanted, { broughtIn })
    const broughtSet = new Set(broughtIn)
    const baseDir = this.folderOf(cache)
    const incompletePaths = []
    for (let i = 0; i < files.length; i++) {
      const f = files[i]
      if (!f?.path || !videoRx.test(f.path)) continue
      const isWanted = wanted.has(i) || broughtSet.has(i)
      if (!isWanted || !f.done) {
        const onDisk = baseDir ? diskPath(baseDir, f.path) : f.path
        if (onDisk) incompletePaths.push(onDisk)
      }
    }
    const addedAt = Number(cache?.cachedAt) || 0
    const stats = { infoHash: cache.infoHash, name: cache.name, size: cache.length || 0, progress, magnetURI: cache.magnetURI, addedAt, date: addedAt ? new Date(addedAt).toUTCString() : new Date(Date.now() - 1_000).toUTCString(), incomplete: !done || !verified, incompletePaths, otherFiles: other.rows, ...(other.more ? { otherFilesMore: other.more } : {}) }
    return { stats, done, verified, wantedSize }
  }

  /**
   * The other-files list of a saved download that is not loaded, from its saved entry (`savedStats`): the Downloads list shows it
   * for a finished download as for a running one. None when nothing is saved for it.
   * @param {string} hash
   */
  async savedOtherFiles (hash) {
    const cache = await this.torrentCache.get(hash)
    if (!cache?.infoHash) return { otherFiles: [] }
    const { stats } = await this.savedStats(cache)
    return { otherFiles: stats.otherFiles || [], ...(stats.otherFilesMore ? { otherFilesMore: stats.otherFilesMore } : {}) }
  }

  /** Free bytes in a folder; while it does not exist yet, in the nearest folder above it that does. Null when it cannot be told. */
  async freeSpace (folder) {
    let dir = String(folder || '')
    while (dir) {
      try {
        const free = Number(await this.storageQuota(dir))
        return Number.isFinite(free) ? free : null
      } catch (_) {}
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
    return null
  }

  /** What a torrent still has to fetch of the files it is wanted for, in bytes. */
  bytesLeft (torrent) {
    if (!torrent?.ready || torrent.destroyed || !(torrent._wantedFileIndexes instanceof Set)) return 0
    const { size, downloaded } = wantedProgress(torrent.files, torrent._wantedFileIndexes, { broughtIn: torrent._broughtInFileIndexes })
    return Math.max(0, size - downloaded)
  }

  /** Normalize a folder path to its physical drive/volume root so multi-folder same-drive downloads share disk budgets. */
  driveRootOf (folder) {
    const raw = String(folder || this.torrentPath || '').trim()
    if (!raw) return ''
    try {
      const parsed = parsePath(resolvePath(raw))
      const root = parsed.root || ''
      return process.platform === 'win32' ? root.toLowerCase() : root
    } catch {
      return raw
    }
  }

  /** Effective seeding limit for ephemeral played-only streams when Persist Files is off (0/unset means 1, i.e. discard on leave; FinishedShelf treats 0 as unlimited for kept downloads). */
  effectiveSeedingLimit () {
    const raw = Number(this.settings.seedingLimit)
    if (!Number.isFinite(raw) || raw <= 0) return 1
    return Math.min(SUPPORTS.maxSeeding, raw)
  }

  /**
   * A download whose wanted files do not fit in its folder is not started: it is paused, and the viewer is told why and what
   * to do. What the other downloads on the same drive still have to fetch counts against the free space.
   * @returns {Promise<boolean>} true when it was paused for lack of space
   */
  async pauseIfNoSpace (torrent, { quiet = false } = {}) {
    if (this.destroyed || !torrent || torrent.destroyed || !torrent.ready || torrent._userPaused) return false
    this.resolveWanted(torrent)
    const need = this.bytesLeft(torrent)
    if (!need) return false
    const free = await this.freeSpace(torrent.path)
    if (free == null || this.destroyed || torrent.destroyed) return false
    const myDrive = this.driveRootOf(torrent.path)
    const others = this.torrents.reduce((sum, other) =>
      other === torrent || other.destroyed || other._userPaused || (myDrive ? this.driveRootOf(other.path) !== myDrive : other.path !== torrent.path) ? sum : sum + this.bytesLeft(other), 0)
    if (need + others <= free) return false
    // The app's own pause, not the viewer's (owner 2026-11-11: "doing anything as final is scary"): it is looked at again at
    // every start and every few minutes, and the download goes on by itself once the space is there (`recheckNoSpace`).
    torrent._noSpace = true
    await this.setPaused(torrent, true)
    if (!quiet) this.dispatchError(`Not enough free space for ${torrent.name}: it needs ${fastPrettyBytes(need)} and ${fastPrettyBytes(Math.max(0, free - others))} is free. It is paused, and goes on by itself once there is room.`)
    return true
  }

  /**
   * The downloads the app paused for lack of space are looked at again: one that fits now goes on, one that still does not
   * stays paused (nothing is said twice). The viewer's own pauses are never touched.
   */
  async recheckNoSpace () {
    for (const torrent of [...this.torrents]) {
      if (this.destroyed) return
      if (!torrent._noSpace || !torrent._userPaused || torrent.destroyed || !torrent.ready) continue
      // Check free space BEFORE clearing `_userPaused`: mutating `_userPaused = false` across the async `freeSpace`
      // call caused `reportStats()` to emit `paused: false` for a tick while still out of disk space, letting the
      // renderer's stall watchdog kill every low-space download as `dead_swarm` at once.
      this.resolveWanted(torrent)
      const need = this.bytesLeft(torrent)
      const free = need ? await this.freeSpace(torrent.path) : Infinity
      if (this.destroyed || torrent.destroyed || !torrent._noSpace || !torrent._userPaused) continue
      if (free == null) continue
      const myDrive = this.driveRootOf(torrent.path)
      const others = need ? this.torrents.reduce((sum, other) =>
        other === torrent || other.destroyed || other._userPaused || (myDrive ? this.driveRootOf(other.path) !== myDrive : other.path !== torrent.path) ? sum : sum + this.bytesLeft(other), 0) : 0
      if (need + others > free) continue
      debug(`There is room for ${torrent.name} now: it goes on`)
      torrent._noSpace = false
      await this.setPaused(torrent, false)
      await this.saveTorrent(torrent)
    }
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

  /**
   * A peer that connects to a torrent that takes none (paused by the viewer, held behind a priority, past the seeding limit)
   * is turned away without an error. WebTorrent turns it away by destroying it and then still finishes its encrypted handshake,
   * and that handshake reads the torrent the destroyed peer no longer has: an uncaught TypeError in the worker for every such
   * connection (webtorrent/lib/conn-pool.js `onCryptoInfoHash`, lib/peer.js `handshake`). Marked as having sent its handshake
   * before it is destroyed, the peer sends nothing more.
   * @param {import('webtorrent').Torrent} torrent
   */
  turnPeersAwayQuietly (torrent) {
    if (!torrent || torrent._turnsPeersAwayQuietly || typeof torrent._addIncomingPeer !== 'function') return
    torrent._turnsPeersAwayQuietly = true
    const addIncomingPeer = torrent._addIncomingPeer.bind(torrent)
    torrent._addIncomingPeer = (peer) => {
      if (peer && (torrent.destroyed || torrent.paused)) peer.sentHandshake = true
      return addIncomingPeer(peer)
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
   * A release that was only played leaves the engine and the disk (Persist Files off): its own files, then the folders they
   * left empty, by the rules of "Remove from disk" (`removeTorrentFiles`). The file store's own delete removed whatever stood
   * at each path, through a link too, and left the folders.
   */
  async discardTorrent (torrent) {
    const files = (torrent.files || []).map(file => ({ path: file.path }))
    const folder = torrent.path
    await this.unloadTorrent(torrent)
    const { failed } = await removeTorrentFiles(folder, files)
    if (failed.length) debug(`Files of ${torrent.infoHash} that could not be deleted: ${failed.join(', ')}`)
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

  /** Persist a lightweight pre-metadata record so magnets closed before `ready` can resume on restart. */
  async savePendingTorrent (torrent) {
    if (!torrent?.infoHash || torrent.destroyed || torrent.info || !torrent.magnetURI) return
    torrent._cachedAt ||= Date.now()
    await (torrent._torrentCache || this.torrentCache).set(torrent.infoHash, {
      pendingMagnet: torrent.magnetURI,
      infoHash: torrent.infoHash,
      ...this.savedRecord(torrent),
      cachedAt: torrent._cachedAt,
      updatedAt: Date.now()
    })
  }

  /** Write a loaded torrent's saved entry now, so a restart finds it as it is: a narrow request stays narrow. */
  async saveTorrent (torrent) {
    if (!torrent?.infoHash || torrent.destroyed) return
    if (!torrent.info) {
      if (torrent.magnetURI) await this.savePendingTorrent(torrent)
      return
    }
    torrent._cachedAt ||= Date.now()
    // The release's own trackers only. The list from Settings is added when the download is loaded, as it is then: a tracker
    // the viewer has taken out of Settings since is not asked again.
    const fromSettings = new Set(torrent.private ? [] : this.settings.trackers || [])
    await (torrent._torrentCache || this.torrentCache).set(torrent.infoHash, {
      info: torrent.info,
      'url-list': torrent.urlList ?? [],
      'announce-list': (torrent.announce ?? []).filter(url => !fromSettings.has(url)).map(url => [text2arr(url)]),
      _bitfield: torrent.bitfield?.buffer,
      ...this.savedRecord(torrent),
      cachedAt: torrent._cachedAt,
      updatedAt: Date.now()
    })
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
   * The video files this torrent is wanted for (torrentSelection.js `wantedFiles`), kept on the torrent as the intent the
   * download list reports and the delivery proof reads. Never read back off the live piece selection: that is emptied while
   * a torrent waits and narrowed to one file while something is watched.
   * @param {import('webtorrent').Torrent} torrent
   */
  resolveWanted (torrent) {
    // What a play asked to watch becomes played files once the file list is known; an episode no file matches adds nothing.
    for (const request of torrent._playRequests?.splice(0) || []) {
      for (const index of intentFileSelection(torrent.files, request).selectedFileIndexes) this.markPlayed(torrent, index)
    }
    const result = wantedFiles(torrent.files, {
      intents: normalizeStoredDeliveryIntents(torrent._seasonalDeliveryIntents),
      played: torrent._playedFileIndexes,
      dropped: serializedDroppedFileIndexes(torrent),
      streamOnly: !!torrent._streamOnly,
      streamedDownload: !!this.settings.torrentStreamedDownload
    })
    torrent._wholePackFallback = result.wholePackFallback
    torrent._wantedFileIndexes = result.wanted
  }

  /** A file the viewer plays is wanted from then on, even one dropped earlier. */
  markPlayed (torrent, index) {
    if (!Number.isInteger(index) || index < 0 || !videoRx.test(torrent.files?.[index]?.path || '')) return
    if (!(torrent._playedFileIndexes instanceof Set)) torrent._playedFileIndexes = new Set()
    torrent._playedFileIndexes.add(index)
    if (torrent._seasonalDroppedFileIndexes instanceof Set) torrent._seasonalDroppedFileIndexes.delete(index)
  }

  /** The file being watched, while its torrent is the one loaded in the player. */
  watchedFile () {
    const file = this.currentFile
    if (!file || file._destroyed) return null
    return this.torrents.some(torrent => torrent.current && !torrent.destroyed && torrent.files?.includes(file)) ? file : null
  }

  /** Whether everything this torrent is wanted for is here: a pack taken for one episode is done when that episode is. */
  wantedDone (torrent) {
    if (!torrent || torrent.destroyed || !torrent.ready) return false
    if (torrent.done) return true
    return torrent._wantedFileIndexes instanceof Set && wantedProgress(torrent.files, torrent._wantedFileIndexes, { broughtIn: torrent._broughtInFileIndexes }).done
  }

  /**
   * Select exactly the files this torrent should be downloading now (torrentSelection.js `selectedFiles`). The only place a
   * file is selected or deselected; `applySelectionAll` is its only caller.
   * @param {import('webtorrent').Torrent} torrent
   * @param {any} watched the file being watched, of any torrent
   */
  applySelection (torrent, watched) {
    if (torrent.destroyed || !torrent._downloadReady || !torrent.files?.length || !torrent.pieces?.length) return
    const selected = selectedFiles(torrent.files, torrent._wantedFileIndexes, {
      paused: !!torrent._userPaused,
      held: !!torrent._priorityPaused,
      current: !!torrent.current,
      streamedDownload: !!this.settings.torrentStreamedDownload,
      watchedIndex: watched ? torrent.files.indexOf(watched) : -1,
      watching: !!watched && !watched.done,
      broughtIn: torrent._broughtInFileIndexes
    })
    // Skip expensive deselect+reselect piece scans across all peers when this torrent's selected file set is unchanged.
    const sortedSelected = [...selected].sort((a, b) => a - b)
    const selectionKey = `${torrent.pieces.length}:${sortedSelected.join(',')}`
    // In WebTorrent 3.x, `torrent._selections` is an indexed `Selections` instance (not an Array); read via `.get(i)`
    // (avoiding early generator break) and verify every unfinished selected file still has non-stream selection coverage.
    const selections = torrent._selections
    const hasFileCoverage = (file) => {
      if (!selections) return false
      const hasRange = typeof file._startPiece === 'number' && typeof file._endPiece === 'number'
      const covers = (sel) => !sel?.isStreamSelection && (!hasRange || (sel.from <= file._startPiece && sel.to >= file._endPiece))
      if (typeof selections.get === 'function') {
        for (let i = 0; i < selections.length; i++) {
          if (covers(selections.get(i))) return true
        }
        return false
      }
      for (const sel of selections) {
        if (covers(sel)) return true
      }
      return false
    }
    const missingActiveSelection = sortedSelected.some((index) => {
      const file = torrent.files[index]
      return file && !file.done && !hasFileCoverage(file)
    })
    if (selectionKey !== torrent._lastSelectionKey || missingActiveSelection) {
      torrent._lastSelectionKey = selectionKey
      // Everything off, then the chosen files whole. Files share boundary pieces: deselecting a neighbour after selecting a
      // file takes that file's last piece with it, and the file never finishes.
      torrent.deselect(0, torrent.pieces.length - 1)
      for (const index of sortedSelected) torrent.files[index].select()
    }
    this.bindSeasonalFileMappingEvents(torrent)
    this.publishSeasonalFileMappings(torrent)
  }

  /**
   * Decide every torrent's selection again. Called whenever something it depends on changed: a request, a dropped file, a
   * priority, the torrent in the player, the file being watched, a file finishing.
   *
   * Priorities: high > normal > low, and only the highest tier that still has something to fetch downloads at once.
   */
  applySelectionAll () {
    if (this.destroyed) return
    const torrents = this.torrents.filter(torrent => !torrent.destroyed && !torrent._removal)
    for (const torrent of torrents) if (torrent._downloadReady) this.resolveWanted(torrent)
    const rank = { high: 3, normal: 2, low: 1 }
    const tier = torrent => rank[torrent._downloadPriority || 'normal'] || 2
    const fetching = torrents.filter(torrent => torrent.staging && !torrent._userPaused && !this.wantedDone(torrent))
    const top = Math.max(0, ...fetching.map(tier))
    const watched = this.watchedFile()
    for (const torrent of torrents) {
      torrent._priorityPaused = fetching.includes(torrent) && tier(torrent) < top
      // "Streamed Download": the watched file has the whole connection until it is complete (`selectedFiles`).
      torrent._watchHeld = !!this.settings.torrentStreamedDownload && !!watched && !watched.done && fetching.includes(torrent) && !torrent.files?.includes(watched)
      this.applySelection(torrent, watched)
      try {
        const tracker = torrent.discovery?.tracker
        if (torrent._userPaused) {
          // Paused by the viewer: no new connections, the open ones go, and it stops announcing itself to trackers.
          torrent.pause()
          for (const wire of [...(torrent.wires || [])]) wire.destroy()
          if (tracker && !torrent._announcesStopped) {
            torrent._announcesStopped = true
            tracker.stop()
            tracker.setInterval(0)
            // Every answer of a tracker, the one to this stop too, names its interval, and the tracker client starts its
            // regular announce again from it: a paused download would announce itself every interval as if it were sharing.
            // So while it is paused the regular announce is stopped again after each answer.
            if (!tracker._quietWhilePaused) {
              tracker._quietWhilePaused = true
              tracker.on('update', () => { if (torrent._announcesStopped && !torrent.destroyed) tracker.setInterval(0) })
            }
          }
        } else if (torrent._priorityPaused) torrent.pause()
        else if (torrent.paused || torrent._announcesStopped) {
          torrent.resume()
          torrent._announcesStopped = false
          // Peers that came by while it was stopped were turned away: ask for them again.
          tracker?.start?.()
          torrent.discovery?._dhtAnnounce?.()
        }
      } catch (_) {}
    }
    this.finished.sync()
  }

  /**
   * A file finished: whatever waited on it may start (the next priority tier, everything held while it was watched), and a
   * torrent with everything it is wanted for is finished.
   */
  onFileDone (torrent) {
    // After WebTorrent's own bookkeeping for this piece, so `done` flags are final.
    queueMicrotask(async () => {
      if (this.destroyed || torrent.destroyed) return
      this.applySelectionAll()
      // Every file done is the torrent's own 'done', handled where the torrent was added.
      if (!torrent.done) await this.settle(torrent).catch(error => debug('Failed to settle a finished download', error))
    })
  }

  /**
   * A `File#done` event is the only completion signal that is precise enough for a child
   * target.  Torrent-level progress can reach one after deselection, while another target in
   * the same swarm may still have no selected/proven file at all.  One listener per file is
   * enough for the torrent lifetime; each callback re-reads the current intent/selection.
   *
   * @param {import('webtorrent').Torrent} torrent
   */
  bindSeasonalFileMappingEvents (torrent) {
    if (!torrent || !Array.isArray(torrent.files)) return
    const observed = torrent._seasonalFileMappingObservedFiles || (torrent._seasonalFileMappingObservedFiles = new WeakSet())
    if (!(torrent._seasonalProofDoneFileIndexes instanceof Set)) torrent._seasonalProofDoneFileIndexes = new Set()
    for (const [index, file] of torrent.files.entries()) {
      if (!file || observed.has(file) || typeof file.once !== 'function') continue
      observed.add(file)
      file.once('done', () => {
        // A new proof run swaps the Set to reject `file.done` reconstructed from a cache.
        // Re-read it here so this listener records the event for the run that is live when
        // it actually fires, rather than for the run that installed the listener.
        if (!(torrent._seasonalProofDoneFileIndexes instanceof Set)) torrent._seasonalProofDoneFileIndexes = new Set()
        torrent._seasonalProofDoneFileIndexes.add(index)
        if (!this.destroyed && !torrent.destroyed) this.publishSeasonalFileMappings(torrent)
      })
    }
  }

  /**
   * Send only independently-proven, completed target files to the renderer.  This is a
   * deliberately narrow bridge: selection liveness (including provider paths and extras)
   * is allowed to be broader than the identity proof used for `already_local` / `ready`.
   *
   * @param {import('webtorrent').Torrent} torrent
   */
  publishSeasonalFileMappings (torrent) {
    if (!torrent?.infoHash || torrent.destroyed || !Array.isArray(torrent.files)) return
    const proofSessionId = normalizedSeasonalProofToken(torrent._seasonalProofSessionId)
    const proofRunId = normalizedSeasonalProofToken(torrent._seasonalProofRunId)
    // Legacy/restored intents remain downloadable, but cannot auto-certify until a current
    // renderer stage has issued a fresh proof run. This also rejects messages from an old
    // background worker after a reconnect.
    if (!proofSessionId || !proofRunId || proofSessionId !== this.seasonalProofSessionId) return
    const intents = normalizeStoredDeliveryIntents(torrent._seasonalDeliveryIntents)
    // Selection can retain cached / stale targets for download liveness. They must never
    // participate in the proof claim graph for this run: otherwise their alternate file
    // could suppress or borrow the current target's certification.
    const proofIntents = intents.filter((intent) => {
      const binding = normalizedSeasonalProofBinding(intent?._seasonalProofBinding)
      return binding?.sessionId === proofSessionId && binding?.runId === proofRunId
    })
    const selected = torrent._wantedFileIndexes instanceof Set ? torrent._wantedFileIndexes : []
    const doneIndexes = torrent._seasonalProofDoneFileIndexes instanceof Set
      ? torrent._seasonalProofDoneFileIndexes
      : new Set()
    // Only a file the server proved for its target (the stage's served hints, still at their index and path) may become that
    // target's episode (torrentDelivery.js `servedTargetFileMappings`); the app proves no file itself.
    const preliminary = servedTargetFileMappings(torrent.files, proofIntents, selected)
    // `fileHashFor` is legacy basename+size identity. Do not change it globally (that would
    // invalidate user mappings), but a collision anywhere in this manifest makes that key
    // incapable of identifying a child. Looking only at preliminary mappings misses the
    // common S01/S02 case where exactly one of two same-named files is a target today.
    const manifestFileHashes = new Map()
    for (const [index, file] of torrent.files.entries()) {
      if (!file || file._destroyed || !videoRx.test(file.path || file.name || '')) continue
      const fileHash = fileHashFor(torrent.infoHash, file.name, file.size ?? file.length)
      const indexes = manifestFileHashes.get(fileHash) || []
      indexes.push(index)
      manifestFileHashes.set(fileHash, indexes)
    }
    const collidingHashes = new Set([...manifestFileHashes.entries()]
      .filter(([, indexes]) => indexes.length > 1)
      .map(([fileHash]) => fileHash))
    const mappings = []
    for (const mapping of preliminary) {
      const file = torrent.files[mapping.fileIndex]
      // Do not treat a cached bitfield's `file.done` as a new runtime observation. The event
      // listener records only File#done signals from this worker/run after it was bound.
      // A proven file that was already whole gets no such signal: it is read from the disk instead, and a pass counts (diskProof.js).
      if (file?.done && !doneIndexes.has(mapping.fileIndex)) this.diskProof.want(torrent, mapping.fileIndex)
      if (!file?.done || !doneIndexes.has(mapping.fileIndex)) continue
      const fileHash = fileHashFor(torrent.infoHash, file.name, file.size ?? file.length)
      if (collidingHashes.has(fileHash)) continue
      mappings.push({
        ...mapping,
        fileHash,
        filePath: String(file.path || file.name || '')
      })
    }
    const payload = {
      infoHash: String(torrent.infoHash).toLowerCase(),
      proofSessionId,
      proofRunId,
      mappings
    }
    const signature = JSON.stringify(payload)
    if (torrent._seasonalFileMappingSignature === signature) return
    torrent._seasonalFileMappingSignature = signature
    this.dispatch('seasonalFileMappings', payload)
  }

  /**
   * What is being downloaded out of this torrent, one row per video file, marked wanted as `resolveWanted` decided.
   *
   * `done` comes from the client, never from the percentage. WebTorrent sets `File.done` from the file's own `done` event.
   * Piece boundaries straddle files, so a file's byte range can read 100% while its last piece is still in flight.
   *
   * The transform lives in `describeEpisodeFiles` so it can be tested without a swarm; this only knows where a torrent
   * keeps its staged intent.
   *
   * @param {import('webtorrent').Torrent} torrent
   * @returns {import('@/modules/anime/episodeFiles.js').EpisodeFileRow[]}
   */
  /**
   * The release's files that are not its videos (torrentSelection.js `otherFileRows`): what comes with the episode, what the viewer
   * brought in, what is left out, what is blocked. The Downloads list shows them and offers to bring a left-out one in.
   * @param {import('webtorrent').Torrent} torrent
   */
  otherFiles (torrent) {
    if (!torrent || torrent.destroyed || !Array.isArray(torrent.files)) return { otherFiles: [] }
    const { rows, more } = otherFileRows(torrent.files, torrent._wantedFileIndexes, { broughtIn: torrent._broughtInFileIndexes })
    return { otherFiles: rows, ...(more ? { otherFilesMore: more } : {}) }
  }

  episodeRows(torrent) {
    if (!torrent || torrent.destroyed) return []
    return describeEpisodeFiles(torrent.files, {
      keep: torrent._wantedFileIndexes instanceof Set ? torrent._wantedFileIndexes : null,
      extrasTarget: !!torrent._extrasTarget,
      // The same derivation `torrentReady` publishes the file list under, so a row can be
      // handed straight to `setHash` to re-point which episode it is.
      fileHash: (file) => fileHashFor(torrent.infoHash, file.name, file.size ?? file.length)
    })
  }

  activeFilePaths(torrent) {
    if (!torrent || torrent.destroyed || !Array.isArray(torrent.files)) return []
    const baseDir = torrent.path || this.torrentPath || ''
    const keep = torrent._wantedFileIndexes instanceof Set ? torrent._wantedFileIndexes : null
    const paths = []
    for (let i = 0; i < torrent.files.length; i++) {
      if (keep && !keep.has(i)) continue
      const f = torrent.files[i]
      if (!f?.path) continue
      const onDisk = baseDir ? diskPath(baseDir, f.path) : f.path
      if (onDisk) paths.push(onDisk)
    }
    return paths
  }

  /**
   * Video paths inside `torrent` that are NOT complete episodes on disk: either unwanted pack neighbors
   * (which may still exist on disk as sparse boundary-piece stubs!) or wanted files still downloading.
   * Library scanning excludes these so partial stubs never appear as "On disk" or make AutoGrab skip episodes.
   */
  incompleteFilePaths(torrent) {
    if (!torrent || torrent.destroyed || !Array.isArray(torrent.files)) return []
    const baseDir = torrent.path || this.torrentPath || ''
    const keep = torrent._wantedFileIndexes instanceof Set ? torrent._wantedFileIndexes : null
    const broughtIn = torrent._broughtInFileIndexes instanceof Set ? torrent._broughtInFileIndexes : null
    const paths = []
    for (let i = 0; i < torrent.files.length; i++) {
      const f = torrent.files[i]
      if (!f?.path || !videoRx.test(f.path)) continue
      const isWanted = !keep || keep.has(i) || (broughtIn?.has(i) ?? false)
      const isDone = f.done === true || (Number(f.progress) >= 1 && torrent.done === true)
      if (!isWanted || !isDone) {
        const onDisk = baseDir ? diskPath(baseDir, f.path) : f.path
        if (onDisk) paths.push(onDisk)
      }
    }
    return paths
  }

  /** Copy shiro-cache metadata entries when the viewer changes their download folder so prior downloads stay tracked. */
  async migrateTorrentCache (fromCache, toCache) {
    try {
      const [from, to] = await Promise.all([fromCache.cacheFolder, toCache.cacheFolder])
      if (from === to) return
      const names = await readdir(from).catch(() => [])
      for (const name of names) {
        if (!name || name.includes('.tmp.')) continue
        const src = resolvePath(from, name)
        const dst = resolvePath(to, name)
        // Copy without clobbering newer files already in the destination cache.
        await copyFile(src, dst, 1).catch(() => {}) // COPYFILE_EXCL = 1
      }
    } catch (e) {
      debug('Migrating shiro-cache across folder change failed:', e?.message || e)
    }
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
    if (!keep) await this.torrentCache.delete(torrent.infoHash)
    else {
      await this.saveTorrent(torrent)
      const done = this.wantedDone(torrent)
      const stats = { infoHash: torrent.infoHash, name: torrent.name, size: torrent.length, progress: done ? 1 : (this.downloadState(torrent).progress ?? torrent.progress), magnetURI: torrent.magnetURI, date: new Date(Date.now() - 1_000).toUTCString(), incomplete: !done, ...this.otherFiles(torrent) }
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
   * Handles incoming IPC messages and dispatches torrent operations.
   * Supports loading, staging, seeding, rescanning, settings updates, playback control, and torrent completion events.
   *
   * @param {{data: any}} opts - IPC message event object.
   */
  async handleMessage({ data }) {
    if (this.destroyed) return
    switch (data.type) {
      case 'load': {
        this.loadLastTorrent(data.data)
        break
      } case 'destroy': {
        this.destroy()
        break
      } case 'scrape': {
        this._scrape(data.data)
        break
      } case 'rescan': {
        this.dispatch('info', 'Rescanning the torrent cache, this will take a moment...')
        const excludeHashes = new Set([...this.torrents.map(torrent => torrent.infoHash), ...this.finished.rows.keys(), ...(this.completed || []).map(torrent => torrent.infoHash)].filter(Boolean))
        const torrents = []
        for await (const torrent of this.torrentCache.entries()) {
          if (!excludeHashes.has(torrent.infoHash)) torrents.push(torrent)
        }
        let missingCount = 0
        let removedCount = 0
        for (const torrent of torrents) {
          const saved = await this.savedStats(torrent)
          let files = null
          if (!saved.done && this.settings.torrentPersist) {
            missingCount++
            this.addTorrent(torrent, torrent, false, true)
          }
          else if ((files = await placeState(this.folderOf(torrent), torrent.name, { roots: this.downloadRoots() })) === 'there') {
            missingCount++
            const stats = { ...saved.stats, missing_pieces: !saved.verified }
            this.completed = Array.from(new Map([...(this.completed || []), stats].map(item => [item.infoHash, item])).values())
            this.dispatch('completed', stats)
          } else if (files === 'gone') { // 'away' (its folder cannot be reached): nothing is deleted
            removedCount++
            await this.torrentCache.delete(torrent.infoHash)
          }
        }
        for (const hash of await this.torboxKept.hashes()) {
          if (excludeHashes.has(hash) || torrents.some(torrent => torrent.infoHash === hash) || this._torboxStages.has(hash)) continue
          const kept = await this.torboxRow(hash)
          if (kept) {
            missingCount++
            this.listCompleted(kept)
          } else removedCount++
        }
        this.dispatch('rescan_done')
        this.dispatch('info', `Rescan complete: ${missingCount} missing torrents found, ${removedCount} removed from cache.`)
        break
      } case 'settings':
      // The name the app sends it under (electron and capacitor preload.js `updateSettings`). Under 'settings' alone a change
      // made in Settings never arrived: a new seeding limit, "Persist Files" or "Streamed Download" waited for the next start.
      case 'updateSettings': {
        this.settings = { ...data.data }
        this.torbox?.setApiKey(this.settings.torboxApiKey || '')
        this.relayServer?.configure(normalizeRelayServerConfig(this.settings.relayServer))
        if (this.streamPacer) this.streamPacer.setUserLimit(this.settings.downloadLimit)
        else this.throttleDownload(this.settings.downloadLimit)
        this.throttleUpload(this.settings.uploadLimit)
        this.player = this._resolveAllowedPlayer(this.settings.playerPath)
        const defaultDir = (SUPPORTS.isAndroid ? this.TMPDIR : TMP) || ''
        const requestedDir = typeof this.settings.torrentPathNew === 'string' ? this.settings.torrentPathNew.trim() : ''
        if (requestedDir && !this._isAllowedDownloadDir(requestedDir)) {
          this.dispatch('warn', 'Selected download folder is not authorized. Please re-pick it in Settings.')
        }
        const nextPath = this._resolveAllowedDownloadDir(requestedDir, defaultDir)
        if (nextPath !== this.torrentPath) {
          const prevCache = this.torrentCache
          const nextCache = new Cache(nextPath)
          this.torrentPath = nextPath
          this.torrentCache = nextCache
          if (this.diskProof) this.diskProof.memory = null
          // Migrate existing shiro-cache records to the new folder so downloads in the previous folder
          // are never untracked on next restart, and re-bind live torrents to the new cache directory
          // while preserving each torrent's own `torrent.path` (stored in `downloadPath`).
          await this.migrateTorrentCache(prevCache, nextCache)
          for (const t of this.torrents) {
            if (!t.destroyed) {
              t._torrentCache = nextCache
              this.saveTorrent(t).catch(() => {})
            }
          }
          this.finished.saveSoon()
        }
        // "Streamed Download" decides what a played torrent wants, the seeding limit which finished downloads share.
        this.applySelectionAll()
        this.finished.rebalanceSoon()
        this.reportActivity()
        break
      } case 'current': {
        if (data.data) {
          if (data.data.current?.torboxStream && this.currentTorboxFiles) {
            const entry = this.currentTorboxFiles.get(data.data.current.path)
            if (entry) {
              if (this.playerProcess) {
                this.playerProcess.kill()
                this.playerProcess = null
              }
              if (this.currentFile) {
                this.currentFile.removeAllListeners('stream')
                this.currentFile.removeAllListeners('iterator')
              }
              this.currentFile = entry.file
              this.currentLocalUrl = entry.url
              if (data.data.external && (SUPPORTS.isAndroid || this.player)) {
                this.dispatch('externalReady')
              } else if (entry.file.localFile) { // its subtitles came with it
                findSiblingSubtitles(entry.file.path).then((subs) => {
                  if (this.destroyed || this.currentFile !== entry.file) return
                  for (const sub of subs) this.dispatch('subtitleFile', sub)
                }).catch(() => {})
              }
              break
            }
          }
          if (data.data.current?.directShare && this.currentDirectFile && this.currentDirectFile.shareId === data.data.current.shareId) {
            if (this.playerProcess) {
              this.playerProcess.kill()
              this.playerProcess = null
            }
            if (this.currentFile) {
              this.currentFile.removeAllListeners('stream')
              this.currentFile.removeAllListeners('iterator')
            }
            this.currentFile = this.currentDirectFile
            if (data.data.external && (SUPPORTS.isAndroid || this.player)) {
              this.dispatch('externalReady')
            }
            break
          }
          if (data.data.current?.localFile && this.currentLocalFile && this.currentLocalFile.path === data.data.current.path) {
            if (this.playerProcess) {
              this.playerProcess.kill()
              this.playerProcess = null
            }
            if (this.currentFile) {
              this.currentFile.removeAllListeners('stream')
              this.currentFile.removeAllListeners('iterator')
            }
            this.currentFile = this.currentLocalFile
            if (!(data.data.external && (SUPPORTS.isAndroid || this.player))) {
              const target = this.currentLocalFile
              findSiblingSubtitles(target.path).then((subs) => {
                if (this.destroyed || this.currentFile !== target) return
                for (const sub of subs) this.dispatch('subtitleFile', sub)
              }).catch(() => {})
            } else {
              this.dispatch('externalReady')
            }
            break
          }
          const torrent = await this.get(data.data.current.infoHash)
          if (!torrent || torrent.destroyed) return
          const found = torrent.files.find(file => file.path === data.data.current.path)
          if (!found || found._destroyed) return
          this._clearLocalOrDirectFile()
          if (this.playerProcess) {
            this.playerProcess.kill()
            this.playerProcess = null
          }
          if (this.currentFile) {
            this.currentFile.removeAllListeners('stream')
            this.currentFile.removeAllListeners('iterator')
          }
          this.currentFile = found

          const currentTorrent = this.torrents.find(_torrent => _torrent.current)
          if (currentTorrent && currentTorrent !== torrent) {
            await this.promoteTorrent(currentTorrent, true, true)
          }
          torrent.staging = false
          torrent.seeding = false
          torrent.current = true
          this.bumpTorrent(torrent)
          // The file being watched is wanted from now on, and with "Streamed Download" on nothing else downloads until it is
          // whole (`applySelection`).
          this.markPlayed(torrent, torrent.files.indexOf(found))
          // An episode that does not fit on disk cannot play to its end: it is paused and the viewer is told.
          if (await this.pauseIfNoSpace(torrent)) break
          this.applySelectionAll()
          this.saveTorrent(torrent)
          if (!(data.data.external && (SUPPORTS.isAndroid || this.player))) {
            this.findSubtitleFiles(found).catch(() => {})
          } else this.dispatch('externalReady')
        }
        break
      } case 'externalPlay': {
        const startTime = Date.now()
        const isRemote = !!(data.data?.current?.remoteFile && typeof data.data?.current?.url === 'string' && /^https?:\/\//i.test(data.data.current.url))
        const torboxEntry = data.data?.current?.torboxStream && this.currentTorboxFiles ? this.currentTorboxFiles.get(data.data.current.path) : null
        const isLocal = !!(data.data?.current?.localFile && this.currentLocalFile && this.currentLocalFile.path === data.data.current.path)
        const found = isRemote
          ? data.data.current
          : (torboxEntry
              ? torboxEntry.file
              : (isLocal
                  ? this.currentLocalFile
                  : this.torrents.find(_torrent => _torrent.current)?.files?.find(file => file.path === data.data.current.path)))
        if (!found) return
        this.ipc.removeAllListeners('external-close')
        if (this.playerProcess) {
          this.playerProcess.removeAllListeners('close')
          this.playerProcess.kill()
          this.playerProcess = null
        }
        const targetUrl = isRemote
          ? data.data.current.url
          : (torboxEntry ? torboxEntry.url : (isLocal ? this.currentLocalUrl : ('' + new URL(streamAddress(this.server, found.streamURL)))))
        const allowedPlayer = this._resolveAllowedPlayer(this.player)
        if (allowedPlayer && targetUrl) {
          const proc = spawn(allowedPlayer, [targetUrl], { stdio: 'ignore' })
          this.playerProcess = proc
          proc.once('error', (err) => {
            if (this.playerProcess === proc) this.playerProcess = null
            debug('External player spawn failed:', err?.message || err)
            if (!this.destroyed) this.dispatch('warn', `Could not launch external player: ${err?.message || err}`)
          })
          proc.once('close', () => {
            if (this.destroyed) return
            if (this.playerProcess === proc) this.playerProcess = null
            const seconds = (Date.now() - startTime) / 1000
            this.dispatch('externalWatched', seconds)
          })
        } else if (SUPPORTS.isAndroid && targetUrl) {
          const androidTarget = (isLocal || torboxEntry) ? targetUrl.replace(/^http:\/\//i, '') : `${STREAM_HOST}:${this.server.address().port}${found.streamURL}`
          this.dispatch('androidExternal', `intent://${androidTarget}#Intent;type=video/any;scheme=http;end;`)
        }
        break
      } case 'torrent': {
        const hash = data.data && data.data.hash
        const dataID = data.data && data.data.id
        const rawTorrentID = data.data.base64 ? new Uint8Array(Buffer.from(dataID, 'base64')) : dataID
        const torrentID = await normalizeTorrentInput(rawTorrentID)
        if (!torrentID) break
        const inspected = await inspectTorrentInput(torrentID)
        const resolvedHash = (typeof hash === 'string' && hash.trim() ? hash.trim().toLowerCase() : '') || inspected.infoHash
        const cache = await this.torrentCache.get(resolvedHash || (await getInfoHash(torrentID)))
        // What the play is for (its episode, the server's proven file): the files this torrent is wanted for, so moving on
        // never turns a watched episode into a download of the whole release.
        const asked = data.data.wanted
        if (await this.tryOpenTorboxStream(torrentID, resolvedHash || cache?.infoHash || '', inspected.isPrivate, cache, asked)) {
          break
        }
        if (await this.tryOpenRelayStream(torrentID, resolvedHash || cache?.infoHash || '', inspected.isPrivate, cache, asked)) {
          break
        }
        if (!cache?.infoHash && data.data.magnet) this.dispatch('info', 'A Magnet Link has been detected and is being processed. Files will be loaded shortly...')
        await this.addTorrent(torrentID, cache, true, false, undefined, asked?.episodes, asked)
        break
      } case 'stage': {
        const hash = data.data && data.data.hash
        const arrival = this.arrive(hash)
        try {
          const rawTorrentID = data.data && data.data.id
          const downloadPath = data.data && data.data.path
          if (typeof downloadPath === 'string' && downloadPath.trim()) {
            if (!this._isAllowedDownloadDir(downloadPath)) {
              this.dispatchError(new Error('Refused download folder outside authorized library roots'))
              break
            }
            this.stagedInto.add(downloadPath)
          }
          const episodes = data.data && data.data.episodes
          const fileIndexHints = normalizeFileIndexHints(data.data?.fileIndexHints)
          const target = normalizeSeasonalTargetReference(data.data)
          const seasonHint = Number(data.data?.seasonHint)
          const seasonalProofSessionId = normalizedSeasonalProofToken(data.data?.seasonalProofSessionId)
          const seasonalProofRunId = normalizedSeasonalProofToken(data.data?.seasonalProofRunId)
          const hasProofRun = !!(seasonalProofSessionId && seasonalProofRunId)
          // Started by the app itself (AutoGrab), not by the viewer: it lifts no drop the viewer made (`droppedAfterRequest`).
          const unattended = data.data?.unattended === true
          const stageOpts = data.data?.extrasTarget || fileIndexHints.length || target || hasProofRun || (Number.isFinite(seasonHint) && seasonHint > 0) || unattended
            ? {
                ...(unattended ? { unattended: true } : {}),
                ...(data.data?.extrasTarget ? { extrasTarget: true, ...(data.data.extrasKind ? { extrasKind: data.data.extrasKind } : {}) } : {}),
                ...(target || {}),
                ...(Number.isFinite(seasonHint) && seasonHint > 0 ? { seasonHint } : {}),
                ...(hasProofRun ? { seasonalProofSessionId, seasonalProofRunId } : {}),
                ...(fileIndexHints.length ? { fileIndexHints } : {})
              }
            : undefined
          // Renderer-side AutoGrab normally verifies direct metadata before this port
          // boundary. Keep the same fail-closed check here as the final authority: a
          // compromised/stale renderer message must not make WebTorrent join a swarm whose
          // parsed info hash differs from the selected candidate's identity. Byte payloads
          // and magnets need separate checks: a magnet has no bytes yet, but its btih is a
          // local, parseable swarm identity and must agree before WebTorrent contacts peers.
          const isSeasonalAutoGrabStage = !!(target || hasProofRun)
          if (isSeasonalAutoGrabStage) {
            const identity = await validateAutoGrabStagePayload(rawTorrentID, hash)
            if (!identity.ok) {
              // AutoGrab sends direct metadata as verified bytes and fallback swarms as an
              // expected-hash magnet. Accepting any other string here would re-open the URL
              // swap that the renderer-side resolver just closed.
              throw new Error(`Refusing staged ${identity.kind === 'magnet' ? 'magnet' : 'torrent payload'}: ${identity.reason || 'torrent_identity_unverified'}`)
            }
          }
          const torrentID = await normalizeTorrentInput(rawTorrentID)
          if (!torrentID) break
          const inspected = await inspectTorrentInput(torrentID)
          const expectedInfoHash = normalizeTorrentInfoHash(hash)
          const resolvedHash = expectedInfoHash || inspected.infoHash || (await getInfoHash(torrentID)) || ''
          const cache = await this.torrentCache.get(resolvedHash || hash)
          if (!(await arrival(resolvedHash || cache?.infoHash || ''))) break // removed again before it was taken in
          const request = [torrentID, resolvedHash || cache?.infoHash || '', inspected.isPrivate, cache, downloadPath, episodes, stageOpts]
          if (await this.tryStageTorboxDownload(...request)) break
          if (await this.tryStageRelayDownload(...request)) break
          await this._stageByTorrent(request, String(request[1]).toLowerCase())
        } catch (e) {
          this.dispatchError(e)
        } finally {
          arrival.done()
        }
        break
      } case 'complete': {
        const completed = this.torrents.find(torrent => torrent.infoHash === data.data)
        const row = this.finished.get(data.data)
        if (completed) await this.completeTorrent(completed)
        else if (row) {
          // Not loaded: it only changes lists.
          const stats = { infoHash: data.data, name: row.name, size: row.size, progress: 1, magnetURI: `magnet:?xt=urn:btih:${data.data}`, addedAt: row.addedAt, date: new Date(row.addedAt).toUTCString(), incomplete: false, ...await this.savedOtherFiles(data.data) }
          this.completed = Array.from(new Map([...(this.completed || []), stats].map(item => [item.infoHash, item])).values())
          this.dispatch('completed', stats)
          this.finished.remove(data.data)
        }
        break
      } case 'proveOnDisk': {
        // The app asks whether a downloaded episode's file is on disk as its release says (diskProof.js). Not awaited: reading a
        // file takes a while, and other messages are not held up for it.
        this.diskProof.asked(data.data)
        break
      } case 'stage_all': {
        for (const hash of data.data) {
          const { entry: cache, pending, state } = await readSavedEntry(this.torrentCache, hash)
          if (!cache && await this.goOnWithTorbox(hash)) continue
          const kept = cache ? null : await this.torboxRow(hash)
          if (cache?.info) this.addTorrent(cache, cache).then(() => this.goOnByTorrent(hash, cache)).catch((e) => this.dispatchError(e))
          else if (pending) this.addTorrent(pending.pendingMagnet, pending)
          else if (kept) this.listCompleted(kept)
          // Its saved entry cannot be read because its folder cannot be reached: kept, and asked again at the next start.
          else if (!cache && this.orHeld(state) !== 'gone') this.noteAway(hash, this.orHeld(state))
          else this.dispatch('untrack', hash)
        }
        debug('Loaded staging torrents:', JSON.stringify(data.data))
        break
      } case 'seed_all': {
        // Listed at once from the summary; loaded afterwards, a few a second, and only the ones that share (finishedShelf.js).
        await this.finished.restore(data.data)
        debug('Listed finished torrents:', JSON.stringify(data.data))
        break
      } case 'complete_all': {
        const stats = await Promise.all(data.data.map(async (hash) => {
          const { entry: cache, pending, state } = await readSavedEntry(this.torrentCache, hash)
          if (!cache) {
            if (pending) return this.pendingRow(pending)
            const kept = await this.torboxRow(hash)
            if (kept) return kept
            if (this.orHeld(state) !== 'gone') this.noteAway(hash, this.orHeld(state))
            else this.dispatch('untrack', hash)
            return null
          }
          // Only files that are gone from a folder that is there take the download off the list. A folder that cannot be reached
          // (a drive not plugged in) keeps its row, marked, until it can.
          const files = await placeState(this.folderOf(cache), cache.name, { roots: this.downloadRoots() })
          if (files === 'gone') {
            this.dispatch('untrack', hash)
            return null
          }
          const saved = await this.savedStats(cache)
          return { ...saved.stats, missing: !saved.verified, ...(files === 'away' ? { away: true } : {}) }
        }))
        this.completed = Array.from(new Map([...(this.completed || []), ...(stats.filter(Boolean) || [])].map(item => [item.infoHash, item])).values())
        this.dispatch('completedStats', this.completed.reverse())
        debug('Loaded completed torrents:', JSON.stringify(data.data))
        break
      } case 'direct_open': {
        this.openDirectStream(data.data)
        break
      } case 'direct_chunk': {
        const msg = data.data
        if (this.currentDirectFile && msg?.shareId === this.currentDirectFile.shareId) {
          this.currentDirectFile.pushChunk(msg.reqId, msg.base64 != null ? msg.base64 : msg.data)
        }
        break
      } case 'direct_end': {
        const msg = data.data
        if (this.currentDirectFile && msg?.shareId === this.currentDirectFile.shareId) {
          this.currentDirectFile.finishRequest(msg.reqId)
        }
        break
      } case 'direct_error': {
        const msg = data.data
        if (this.currentDirectFile && msg?.shareId === this.currentDirectFile.shareId) {
          this.currentDirectFile.failRequest(msg.reqId, msg.message)
        }
        break
      } case 'direct_close': {
        const shareId = typeof data.data === 'string' ? data.data : data.data?.shareId
        if (this.currentDirectFile && (!shareId || this.currentDirectFile.shareId === shareId)) {
          this._clearLocalOrDirectFile()
          this.currentFile = null
          this.dispatch('files', [])
        }
        break
      } case 'unload': {
        let clearedNonTorrent = false
        if (!data.data) {
          this._localOpenSeq = (this._localOpenSeq || 0) + 1
          if (this.currentLocalFile || this.currentDirectFile || this.currentTorboxFiles) {
            clearedNonTorrent = true
            this.currentFile = null
            this._clearLocalOrDirectFile()
          }
        }
        if (!data.data && this.torrents.find(torrent => torrent.current)) {
          this.currentFile = null
          const current = this.torrents.find(torrent => torrent.current)
          await this.saveTorrent(current)
          const cache = await this.torrentCache.get(current.infoHash)
          const seedingLimit = this.effectiveSeedingLimit()
          if (this.keepsFiles(current) || (seedingLimit > 1 && (this.torrents.filter(_torrent => (_torrent.seeding || _torrent.staging) && !_torrent.destroyed)?.length + 1 < seedingLimit))) {
            await this.unloadTorrent(current)
            if (cache) {
              this.dispatch('loaded', {})
              this.addTorrent(cache, cache)
            }
          } else {
            current._removal = true
            this.dispatch('loaded', {})
            this.torrentCache.delete(current.infoHash)
            await this.discardTorrent(current)
          }
        } else if (clearedNonTorrent) {
          this.dispatch('loaded', {})
          this.reportSoon()
        } else if (data.data) {
          const cache = await this.torrentCache.get(data.data?.infoHash || (data.data?.hash && data.data?.torrent) || (await getInfoHash(data.data?.torrent || data.data)))
          if (cache?.infoHash) {
            const { stats } = await this.savedStats(cache)
            this.completed = Array.from(new Map([...(this.completed || []), stats].map(item => [item.infoHash, item])).values())
            if (data.data?.hash) {
              const unload = this.torrents.find(torrent => torrent.infoHash === data.data.torrent)
              if (unload) {
                if (this.keepsFiles(unload)) await this.unloadTorrent(unload)
                else await this.discardTorrent(unload)
              }
            }
            this.dispatch('completed', stats)
          }
        }
        this.applySelectionAll()
        break
      } case 'pause': {
        // The torrent stays where it is, paused (`setPaused`). One that is not loaded is already stopped.
        const torrent = this.torrents.find(t => t.infoHash === data.data)
        this.finished.unpin(data.data)
        if (torrent) torrent._noSpace = false // the viewer's own pause now
        if (torrent && !torrent.destroyed) await this.setPaused(torrent, true)
        else if (this.finished.has(data.data)) {
          this.finished.setPaused(data.data, true)
          this.reportActivity()
        }
        break
      } case 'resume': {
        const hash = data.data
        const torrent = this.torrents.find(t => t.infoHash === hash)
        if (torrent && !torrent.destroyed) {
          torrent._userPaused = false
          torrent._noSpace = false
          if (torrent.seeding) this.finished.pin(hash)
          if (!(await this.pauseIfNoSpace(torrent))) await this.setPaused(torrent, false)
        } else {
          // Not loaded (past the seeding limit, or the app started without loading its downloads): load it again.
          this.finished.pin(hash)
          this.finished.setPaused(hash, false)
          const { entry: cache, pending, state } = await readSavedEntry(this.torrentCache, hash)
          if (!cache && await this.goOnWithTorbox(hash)) break
          const kept = cache ? null : await this.torboxRow(hash)
          // It counts as added now, so a seeding limit lets it share.
          if (cache?.info) {
            await this.addTorrent(cache, { ...cache, paused: 0, cachedAt: Date.now() })
            await this.goOnByTorrent(hash, cache)
          }
          else if (pending) await this.addTorrent(pending.pendingMagnet, { ...pending, paused: 0, cachedAt: Date.now() })
          else if (kept) this.listCompleted(kept) // there is no torrent to go on with
          else if (!cache && this.orHeld(state) === 'held') this.dispatchError("This download can't be resumed now: another program is using its files.")
          else if (state === 'away') this.dispatchError("This download can't be resumed now: its folder can't be reached.")
          else this.dispatch('untrack', hash)
        }
        break
      } case 'set_priority': {
        const hash = data.data?.hash
        const priority = data.data?.priority
        if (!hash || !['high', 'normal', 'low'].includes(priority)) break
        const torrent = this.torrents.find(t => t.infoHash === hash)
        if (!torrent || torrent.destroyed) break
        torrent._downloadPriority = priority
        this.saveTorrent(torrent).catch(() => {})
        this.applySelectionAll()
        this.reportSoon()
        break
      } case 'drop_episode': {
        /**
         * Stop fetching one episode out of a pack, leaving the rest downloading.
         *
         * The child-level counterpart of `untrack`, and deliberately the gentler of the two
         * things "remove" could mean: it deselects the file and forgets it was wanted. What
         * is already on disk stays there, because the alternative — deleting a completed
         * episode out of a pack while eleven others are mid-flight — is not something a
         * button labelled with an episode number should be able to do.
         *
         * When the last wanted file goes, the torrent has nothing left to fetch, so it is
         * untracked. `destroyStore: false`: the episodes that already finished are the whole
         * reason someone would empty this list one child at a time.
         */
        const hash = data.data?.hash
        const index = Number(data.data?.index)
        if (!hash || !Number.isFinite(index)) break
        // A finished download that is not loaded is loaded for this.
        const torrent = this.torrents.find(t => t.infoHash === hash) || (this.finished.has(hash) ? await this.finished.load(hash) : null)
        if (!torrent || torrent.destroyed || !Array.isArray(torrent.files)) break
        const file = torrent.files[index]
        if (!file || file._destroyed) break
        const dropped = new Set(serializedDroppedFileIndexes(torrent))
        dropped.add(index)
        torrent._seasonalDroppedFileIndexes = dropped
        torrent._broughtInFileIndexes?.delete(index)
        // The file itself is dropped, not an episode number read off it: provider numbering may call the first OVA S00E02, and
        // removing "episode 2" would leave the request for target 1 alive to select this exact file again.
        this.applySelectionAll()
        const keep = torrent._wantedFileIndexes instanceof Set
          ? torrent._wantedFileIndexes
          : new Set(torrent.files.map((f, i) => videoRx.test(f.path || f.name || '') && i !== index ? i : -1).filter(i => i >= 0))
        debug(`Dropped file ${index} from ${hash}; ${keep.size} wanted files left`)
        if (!keep.size) {
          torrent._removal = true
          await this.torrentCache.delete(hash)
          await this.remove(torrent, { destroyStore: false })
          this.dispatch('untrack', hash)
        } else {
          await this.saveTorrent(torrent)
          await this.settle(torrent)
        }
        break
      } case 'bring_file':
      case 'leave_file': {
        /**
         * The viewer brings one more file of a release in from the Downloads list, or leaves it out again (owner 2026-11-11: other
         * files are listed "with option to bring them in too"). By default a download holds only its episode and what belongs to
         * it (torrentSelection.js). A file the app never writes (torrentSafety.js) cannot be brought in. Leaving a file out stops
         * fetching it and deletes nothing.
         */
        const hash = data.data?.hash
        const index = Number(data.data?.index)
        if (!hash || !Number.isInteger(index) || index < 0) break
        const torrent = this.torrents.find(t => t.infoHash === hash) || (this.finished.has(hash) ? await this.finished.load(hash) : null)
        if (!torrent || torrent.destroyed || !Array.isArray(torrent.files)) break
        const file = torrent.files[index]
        // The same check a written file passes, on the torrent's name for it and on the path the store made for it.
        const answer = bringInAnswer(file?.path || file?.name || '')
        if (!file || file._destroyed || answer === 'no' || torrent._unsafeFileGuard?.fileIndexes?.includes(index)) break
        // An archive comes only after the viewer was asked and said yes (the Downloads list sends `confirmed`).
        if (data.type === 'bring_file' && answer === 'ask' && data.data?.confirmed !== true) break
        if (!(torrent._broughtInFileIndexes instanceof Set)) torrent._broughtInFileIndexes = new Set()
        const isVideo = videoRx.test(file.path || file.name || '')
        if (data.type === 'bring_file') {
          // A video is an episode the viewer asks for: wanted from now on, like one they played (and no longer dropped).
          if (isVideo) this.markPlayed(torrent, index)
          else torrent._broughtInFileIndexes.add(index)
        } else if (isVideo) break // a video is left out with drop_episode
        else torrent._broughtInFileIndexes.delete(index)
        // More was asked of it: that has to fit too. Not while it is being watched.
        if (data.type === 'bring_file' && !torrent.current) await this.pauseIfNoSpace(torrent)
        this.applySelectionAll()
        await this.saveTorrent(torrent)
        await this.settle(torrent)
        this.reportSoon()
        break
      } case 'untrack': { // User really doesn't want this, delete from cache and remove the file. (Probably should implement a prompt asking if the user wants to keep the associated files).
        // Payload: hash string (destroy files) or { hash, destroyStore }.
        const payload = data.data
        const hash = typeof payload === 'string' ? payload : payload?.hash
        const destroyStore = typeof payload === 'object' && payload != null ? payload.destroyStore !== false : true
        if (!hash) break
        await this.untrackOne(hash, destroyStore)
        this.applySelectionAll()
        this.dispatch('untrack', hash)
        break
      } case 'untrack_many': {
        // Bulk untrack: removes many torrents with bounded concurrency and runs applySelectionAll + IPC dispatch once,
        // avoiding O(N^2) re-selection and N UI store rebuilds when deleting large batches.
        const payload = data.data
        const rawHashes = Array.isArray(payload) ? payload : payload?.hashes
        const destroyStore = typeof payload === 'object' && payload != null && !Array.isArray(payload) ? payload.destroyStore !== false : true
        const hashes = [...new Set((Array.isArray(rawHashes) ? rawHashes : []).filter((h) => typeof h === 'string' && h))]
        if (!hashes.length) break
        const CONCURRENCY = 16
        for (let i = 0; i < hashes.length; i += CONCURRENCY) {
          await Promise.all(hashes.slice(i, i + CONCURRENCY).map((hash) => this.untrackOne(hash, destroyStore)))
        }
        this.applySelectionAll()
        this.reportSoon()
        this.dispatch('untrack_many', hashes)
        break
      } case 'reannounce': {
        const reannounce = this.torrents.find(torrent => torrent.infoHash === data.data)
        if (!this.destroyed && reannounce && !reannounce.destroyed) {
          reannounce.discovery?.tracker?.start()
          this.dispatch('info', `Reannounce successful for ${reannounce.name}`)
        }
        break
      } case 'networking': {
        if (this.networking.match(/offline/i) && !data.data.match(/offline/i)) {
          this.torrents.forEach(torrent => {
            if (!this.destroyed && !torrent.destroyed) torrent.discovery?.tracker?.start()
          })
        }
        this.networking = data.data
        break
      } case 'debug': {
        Debug.disable()
        if (data.data) Debug.enable(data.data)
        break
      } case 'torbox_check_cached': {
        const reqId = data.data?.id
        const hashes = Array.isArray(data.data?.hashes) ? data.data.hashes : []
        let result = {}
        try {
          if (this.settings?.torboxEnabled !== false && this.torbox?.isConfigured() && hashes.length) {
            result = await this.torbox.checkCached(hashes)
          }
        } catch (err) {
          debug('TorBox checkCached failed:', err?.message || err)
        }
        this.dispatch('torbox_check_cached_done', { id: reqId, result })
        break
      } case 'torbox_test_key': {
        const reqId = data.data?.id
        const apiKey = typeof data.data?.apiKey === 'string' ? data.data.apiKey.trim() : (this.settings?.torboxApiKey || '')
        let result = { ok: false, error: 'Enter an API key first' }
        try {
          if (apiKey) {
            const probe = new TorBoxClient({ apiKey })
            result = await probe.getUserInfo()
          }
        } catch (err) {
          result = { ok: false, error: err?.message || String(err) }
        }
        this.dispatch('torbox_test_key_done', { id: reqId, result })
        break
      } case 'relay_test': {
        const reqId = data.data?.id
        const rawUrl = typeof data.data?.url === 'string' ? data.data.url : (this.settings?.relayServer?.url || '')
        const rawToken = typeof data.data?.token === 'string' ? data.data.token : (this.settings?.relayServer?.token || '')
        let result = { ok: false, error: 'Enter a server address and access pass first.' }
        try {
          const probe = new RelayServerClient({ url: rawUrl, token: rawToken })
          result = await probe.testPass()
        } catch (err) {
          result = { ok: false, error: err?.message || String(err) }
        }
        this.dispatch('relay_test_done', { id: reqId, result })
        break
      }
    }
  }

  /** The row of what came from TorBox, for a release that has no saved entry. @param {string} hash */
  torboxRow (hash) {
    return this.torboxKept.row(String(hash || '').toLowerCase())
  }

  /**
   * A release is asked for: what is removed at that moment is the one that was there before, or this one, by which was said first.
   * Handles requests whose info hash is only known after parsing (hashless magnets/links), and always cleans up via `done()`.
   * @param {unknown} infoHash
   * @returns {((resolvedHash?: unknown) => Promise<boolean>) & { done: () => void }}
   */
  arrive (infoHash) {
    const hash = String(infoHash || '').toLowerCase()
    const seq = ++this._arrivalSeq
    const mine = { hash, seq, isRemoved: false }
    const earlier = hash ? this._removals.get(hash) : null
    this._arrivals.add(mine)
    const done = () => {
      if (this._arrivals.delete(mine) && !this._arrivals.size) this._removedAt.clear()
    }
    const check = async (resolvedHash = '') => {
      try {
        const finalHash = String(resolvedHash || hash || '').toLowerCase()
        let waitFor = earlier?.over || null
        if (finalHash && !mine.hash) {
          mine.hash = finalHash
          if ((this._removedAt.get(finalHash) || 0) > mine.seq) {
            mine.isRemoved = true
          } else {
            const activeRemoval = this._removals.get(finalHash)
            if (activeRemoval && activeRemoval.seq < mine.seq) waitFor = activeRemoval.over
          }
        }
        if (waitFor) await waitFor
        return !mine.isRemoved
      } finally {
        done()
      }
    }
    check.done = done
    return check
  }

  /** Nothing is gone while the list of what came from TorBox cannot be read: it may be in there. @param {string} state */
  orHeld (state) {
    return state === 'gone' && this.torboxKept.isHeld ? 'held' : state
  }

  /** Ask again for what was on its way from TorBox when the app was closed. @param {string} infoHash @returns {Promise<boolean>} whether there was something */
  async goOnWithTorbox (infoHash) {
    const hash = String(infoHash || '').toLowerCase()
    const requests = await this.torboxKept.requests(hash)
    for (const { magnet, downloadPath, episodes, stageOpts } of requests) {
      if (downloadPath) this.stagedInto.add(downloadPath)
      const request = [magnet, hash, false, null, downloadPath || undefined, episodes ?? undefined, stageOpts || undefined]
      this.tryStageTorboxDownload(...request)
        .then((isTaken) => isTaken || this.tryStageRelayDownload(...request))
        .then((isTaken) => isTaken || this._stageByTorrent(request, hash))
        .catch((e) => this.dispatchError(e))
    }
    return requests.length > 0
  }

  /** The torrent of a release takes over what was still to come of it from TorBox. @param {string} infoHash @param {any} cache */
  async goOnByTorrent (infoHash, cache) {
    const hash = String(infoHash || '').toLowerCase()
    for (const { magnet, downloadPath, episodes, stageOpts } of await this.torboxKept.requests(hash)) {
      await this._stageByTorrent([magnet, hash, false, cache, downloadPath || undefined, episodes ?? undefined, stageOpts || undefined], hash)
    }
  }

  /** @param {any} row a finished download that is not in the engine */
  listCompleted (row) {
    this.completed = Array.from(new Map([...(this.completed || []), row].map(item => [item.infoHash, item])).values())
    this.dispatch('completed', row)
  }

  /** The row of a magnet whose data never came, while downloads are not started with the app: it can be resumed. */
  pendingRow (pending) {
    const addedAt = Number(pending.cachedAt) || 0
    return { infoHash: pending.infoHash, name: nameFor(pending.pendingMagnet) || pending.infoHash, size: 0, progress: 0, magnetURI: pending.pendingMagnet, addedAt, date: new Date(addedAt || Date.now()).toUTCString(), incomplete: true, otherFiles: [] }
  }

  /**
   * Remove one torrent from engine, shelf, completed list, cache, and optionally disk.
   * Caller runs `applySelectionAll()` and dispatches `'untrack'` / `'untrack_many'`.
   * @param {string} hash
   * @param {boolean} destroyStore
   */
  async untrackOne (hash, destroyStore) {
    const tbKey = String(hash || '').toLowerCase()
    const seq = ++this._arrivalSeq
    for (const arrival of this._arrivals) if (arrival.hash === tbKey) arrival.isRemoved = true
    if (tbKey && this._arrivals.size) this._removedAt.set(tbKey, seq)
    const removal = this._untrackOne(hash, destroyStore, tbKey)
    const entry = { seq, over: null }
    entry.over = removal.catch(() => {}).finally(() => { if (this._removals.get(tbKey) === entry) this._removals.delete(tbKey) })
    this._removals.set(tbKey, entry)
    return removal
  }

  async _untrackOne (hash, destroyStore, tbKey) {
    const activeTb = tbKey ? this._torboxStages.get(tbKey) : null
    if (activeTb) {
      activeTb.controller.abort(new Error('Untracked by user'))
      this._torboxStages.delete(tbKey)
      this.reportSoon()
      await Promise.race([activeTb.done, sleep(5_000)]) // until it writes nothing more
    }
    const kept = [...await this.torboxKept.take(tbKey), ...(activeTb?.written || [])]
    const active = this.torrents.find(torrent => torrent.infoHash === hash)
    const cache = await this.torrentCache.get(hash)
    // The torrent's own file list in the folder it was saved to: loaded, finished or paused, the same files go.
    const files = active?.files?.length ? active.files.map(file => ({ path: file.path })) : cache?.files
    const folder = active?.path || this.folderOf(cache)
    const name = active?.name || cache?.name
    const row = this.completed?.find(torrent => torrent.infoHash === hash)
    const listed = !active && (this.finished.has(hash) || !!row)
    if (active) {
      if (active.current) {
        this.currentFile = null
        this.dispatch('loaded', {})
      }
      this.finished.remove(active.infoHash)
      await this.torrentCache.delete(active.infoHash)
      await this.unloadTorrent(active)
    } else if (listed) {
      this.finished.remove(hash)
      await this.torrentCache.delete(hash)
      this.completed = (this.completed || []).filter(torrent => torrent.infoHash !== hash)
    }
    if (destroyStore && (active || listed || kept.length)) {
      const failed = [...(active || listed ? (await removeTorrentFiles(folder, files)).failed : []), ...await removeKeptFiles(kept)]
      if (listed && !files?.length && !kept.length && row?.progress !== 0) this.dispatchError(`Some files of ${name || row?.name || 'this download'} could not be deleted: it is not known which ones they are. Delete them from the download folder.`)
      if (failed.length) this.dispatchError(`Some files of ${name || row?.name || 'this download'} could not be deleted. Close anything that has them open, then delete them from the download folder.`)
    }
  }

  /**
   * Binds an HTTP tracker client to the given torrent to update seeder/leecher counts.
   * Overrides the torrent's `destroy` method to ensure the tracker client is cleaned up.
   *
   * @param {import('webtorrent').Torrent} torrent - Torrent to bind the tracker to.
   */
  bindTracker(torrent) {
    if (!torrent?.infoHash || torrent.destroyed || torrent._trackerBound) return
    torrent._trackerBound = true
    const onUpdate = (data) => {
      // Only update if it's a new/better tracker report, typically it will lean toward favoring a specific url and sticking with it.
      if (!torrent.trackerUrl || (torrent.trackerUrl === data.announce) || (torrent.seeders <= data.complete)) {
        torrent.seeders = data.complete
        torrent.leechers = data.incomplete
        torrent.trackerUrl = data.announce
        this.finished.noteSeeders(torrent)
        debug(`Updated seeders and leechers:`, JSON.stringify({ name: torrent.name, infoHash: torrent.infoHash, seeders: torrent.seeders, leechers: torrent.leechers, trackerUrl: torrent.trackerUrl, complete: data.complete, incomplete: data.incomplete }))
      }
    }
    // The torrent's own tracker client already announces it; the counts are read off its answers. A second client here sent
    // every announce twice. The torrent replaces its client when its port changes, so the listener follows it.
    const listen = () => {
      const client = torrent.discovery?.tracker
      if (!client || client === torrent.tracker) return
      torrent.tracker = client
      client.on('update', onUpdate)
    }
    listen()
    torrent.on('trackerAnnounce', listen)
    debug(`Successfully bound tracker:`, { name: torrent.name, infoHash: torrent.infoHash })
  }

  /**
   * Performs a tracker scrape request for one or more info hashes.
   * Used to retrieve current seeder/leecher counts from trackers.
   * TODO: Rework this, it works but is not very good and prone to hanging...
   *
   * @param {{id: string, infoHashes: string[]}} opts - Scrape request containing ID and info hashes.
   * @returns {Promise<{id: string, result: object[]}>} Scrape results keyed by info hash.
   */
  async _scrape({ id, infoHashes }) {
    // A tracker that keeps missing its deadline is skipped for a while (trackerHealth.js): said once, here and in the log.
    trackerHealth.onOutage ||= (host) => {
      const minutes = Math.round(TRACKER_OUTAGE_COOLDOWN_MS / 60_000)
      debug(`Tracker ${host} is not answering seeder checks; skipped for ${minutes} min`)
      this.dispatch('warn', `Tracker ${host} is not answering, so its seeder counts are unknown for the next ${minutes} minutes.`)
    }
    debug(`Scraping ${infoHashes.length} hashes, id: ${id}`)
    const MAX_ANNOUNCE_LENGTH = 1300 // it's likely 2048, but let's undercut it
    const RATE_LIMIT = 200 // ms
    const ANNOUNCE_LENGTH = this.tracker.scrapeUrl.length
    let batch = []
    let currentLength = ANNOUNCE_LENGTH // fuzz the size a little so we don't always request the same amt of hashes
    const results = []
    const scrape = async () => {
      if (results.length) await sleep(RATE_LIMIT)
      // Never a wait: an open breaker skips the tracker, and an unanswered batch ends at the attempt deadline (counts unknown).
      if (trackerHealth.skip(this.tracker.scrapeUrl)) { batch = []; currentLength = ANNOUNCE_LENGTH; return }
      const result = await new Promise(resolve => {
        let settled = false
        const timer = setTimeout(() => {
          if (settled) return
          settled = true
          debug(`Scrape of ${trackerKey(this.tracker.scrapeUrl)} missed its ${TRACKER_ATTEMPT_MS / 1000} s deadline`)
          trackerHealth.note(this.tracker.scrapeUrl, false)
          resolve([])
        }, TRACKER_ATTEMPT_MS)
        this.tracker._request(this.tracker.scrapeUrl, { info_hash: batch }, (err, data) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          trackerHealth.note(this.tracker.scrapeUrl, !err)
          if (err) {
            const error = errorToString(err)
            debug('Failed to scrape: ' + error)
            this.dispatch('warn', `Failed to update seeder counts: ${error}`)
            return resolve([])
          }
          const { files } = data
          const result = []
          debug(`Scraped ${Object.keys(files || {}).length} hashes, id: ${id}`)
          for (const [key, data] of Object.entries(files || {})) result.push({ hash: key.length !== 40 ? arr2hex(text2arr(key)) : key, ...data })
          resolve(result)
        })
      })
      results.push(...result)
      batch = []
      currentLength = ANNOUNCE_LENGTH
    }

    for (const infoHash of infoHashes.sort(() => 0.5 - Math.random()).map(infoHash => hex2bin(infoHash))) {
      const qsLength = stringifyQuery({ info_hash: infoHash }).length + 1 // qs length + 1 for the & or ? separator
      if (currentLength + qsLength > MAX_ANNOUNCE_LENGTH) await scrape()
      batch.push(infoHash)
      currentLength += qsLength
    }
    if (batch.length) await scrape()
    debug(`Scraped ${results.length} hashes, id: ${id}`)

    this.dispatch('scrape_done', { id, result: results })
    return { id, result: results }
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
   * Pick a piece selection strategy per torrent based on whether anyone is watching it.
   *
   * WebTorrent defaults every torrent to `sequential`, which is what playback needs — pieces
   * must arrive in the order the player reads them. But it's the slower strategy: a sequential
   * torrent can only request the specific next pieces, so it's limited to the peers that happen
   * to hold them instead of pulling from the whole swarm at once.
   *
   * Nothing is streaming a staged or seeding torrent, so those get `rarest` — the same default
   * qBittorrent uses, and measurably faster on a wide swarm. Only the current torrent pays the
   * sequential penalty. Safe to flip at runtime; the strategy is re-read on every request tick.
   */
  applyPieceStrategy() {
    for (const torrent of this.torrents) {
      if (torrent.destroyed) continue
      torrent.strategy = torrent.current ? 'sequential' : 'rarest'
    }
  }

  /**
   * Restore the DHT routing table saved by a previous session.
   *
   * `bittorrent-dht` bootstraps from the public routers on every launch, so the first 30-60s of
   * a session has no usable routing table — exactly the window in which a torrent whose trackers
   * are dead or missing needs one. libtorrent (qBittorrent) sidesteps this by persisting its
   * table to disk and reloading it at startup, which is why it resolves an infohash seconds
   * after launch. Do the same.
   */
  async restoreDHT() {
    if (!this.dht) return
    try {
      const nodes = await this.torrentCache.getJSON(DHT_CACHE_KEY)
      if (!Array.isArray(nodes)) return
      // Entries are stored without node ids, so addNode pings each one and keeps only the
      // ones that answer — nodes that went offline since last run drop themselves.
      for (const node of nodes.slice(0, DHT_CACHE_LIMIT)) {
        if (typeof node?.host === 'string' && Number.isInteger(node?.port)) this.dht.addNode({ host: node.host, port: node.port })
      }
      debug(`Restored ${nodes.length} DHT nodes from cache`)
    } catch (error) {
      debug('Failed to restore DHT nodes:', error)
    }
  }

  /** Writes the current DHT routing table to the cache for the next session to reload. */
  async saveDHT() {
    if (!this.dht) return
    try {
      const nodes = (this.dht.toJSON?.()?.nodes || []).slice(0, DHT_CACHE_LIMIT)
      if (!nodes.length) return
      await this.torrentCache.set(DHT_CACHE_KEY, nodes, false)
      debug(`Saved ${nodes.length} DHT nodes to cache`)
    } catch (error) {
      debug('Failed to save DHT nodes:', error)
    }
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

  _clearLocalOrDirectFile () {
    if (this.currentDirectFile) {
      this.currentDirectFile.close('Direct stream replaced')
      this.currentDirectFile = null
    }
    this.currentLocalFile = null
    this.currentTorboxFiles = null
    this.currentTorboxMeta = null
    this.currentLocalUrl = ''
    this.localFileServer.clear()
    globalThis.clearActiveLocalFile?.()
  }

  /**
   * Whether a Download Server is enabled and configured.
   */
  _relayReady () {
    const cfg = normalizeRelayServerConfig(this.settings?.relayServer)
    return Boolean(cfg.enabled && this.relayServer?.isConfigured?.())
  }

  /**
   * Whether failed/unsupported relay requests are allowed to fall back to local P2P WebTorrent.
   */
  _relayFallbackP2p () {
    return normalizeRelayServerConfig(this.settings?.relayServer).fallbackP2p === true
  }

  /**
   * Build the payload to submit to a relay server (`/inspect` or `/add`).
   * @param {any} torrentID
   * @param {string} hash
   */
  _relaySourcePayload (torrentID, hash) {
    if (torrentID instanceof Uint8Array && torrentID.byteLength) {
      return { torrentBase64: Buffer.from(torrentID).toString('base64') }
    }
    if (typeof torrentID === 'string' && /^magnet:/i.test(torrentID)) {
      return { magnet: torrentID }
    }
    const cleanHash = String(hash || '').trim().toLowerCase()
    return cleanHash ? { magnet: `magnet:?xt=urn:btih:${cleanHash}` } : {}
  }

  /**
   * Extract a local file list from raw `.torrent` bytes when available, avoiding an extra `/inspect` roundtrip.
   * @param {any} torrentID
   * @returns {Array<{ rel: string, path: string, name: string, size: number, length: number }>}
   */
  _relayLocalTorrentFiles (torrentID) {
    if (!(torrentID instanceof Uint8Array) || !torrentID.byteLength) return []
    try {
      const decoded = bencode.decode(torrentID)
      const info = decoded?.info
      if (!info) return []
      const rootName = cacheText(info['name.utf-8'] || info.name) || ''
      if (Array.isArray(info.files) && info.files.length) {
        return info.files.map((f) => {
          const parts = (f['path.utf-8'] || f.path || []).map(cacheText).filter(Boolean)
          const rel = (rootName ? [rootName, ...parts] : parts).join('/')
          const size = Math.max(0, Math.floor(Number(f.length) || 0))
          return { rel, path: rel, name: parts.at(-1) || rel, size, length: size }
        }).filter((f) => f.rel)
      }
      if (rootName) {
        const size = Math.max(0, Math.floor(Number(info.length) || 0))
        return [{ rel: rootName, path: rootName, name: rootName, size, length: size }]
      }
    } catch {}
    return []
  }

  /**
   * Compute `selectedFiles` relative paths for a multi-file pack so the relay server only fetches
   * the requested episode(s) and matching subtitle/font companions instead of a whole season batch.
   * @param {Array<{ rel?: string, path?: string, name?: string, size?: number, length?: number }>} files
   * @param {any} intent
   * @returns {{ all: boolean, files: string[] | undefined } | null}
   */
  _relayPackSelection (files, intent) {
    if (!Array.isArray(files) || files.length <= 1 || !intent) return null
    const unsafeIndexes = new Set(dangerousTorrentFileIndexes(files))
    const normalized = files.map((f) => ({
      name: f.name || basename(f.path || f.rel || ''),
      path: f.path || f.rel || f.name || '',
      length: Math.max(0, Number(f.size ?? f.length) || 0)
    }))
    const selection = wantedFiles(normalized, { intents: [intent] })
    const videos = new Set([...selection.wanted].filter((idx) => !unsafeIndexes.has(idx)))
    if (!videos.size) return null
    const companions = episodeCompanions(normalized, videos)
    const chosen = new Set([...videos, ...[...companions].filter((idx) => !unsafeIndexes.has(idx))])
    if (!chosen.size) return null
    if (chosen.size >= files.length) return { all: true, files: undefined }
    const relPaths = [...chosen]
      .sort((a, b) => a - b)
      .map((idx) => String(files[idx].rel || files[idx].path || '').replace(/^\/+/, ''))
      .filter(Boolean)
    return relPaths.length ? { all: false, files: relPaths } : null
  }

  /**
   * When the Download Server returns only the requested subset of files from a multi-file pack,
   * remap served `fileIndexHints` (which carry full-torrent indices) onto the subset indices by
   * exact normalized path so `wantedFiles()` and `servedTargetFileMappings()` remain valid, while
   * keeping `indexToOrig` so seasonal proof still records the original manifest `fileIndex`.
   * @param {any} intent
   * @param {Array<{ name?: string, path?: string, rel?: string }>} subsetFiles
   * @param {Array<{ name?: string, path?: string, rel?: string }>} fullManifestFiles
   * @param {boolean} isSubsetRequest
   * @returns {{ intent: any, indexToOrig: Map<number, number> | null }}
   */
  _remapRelayIntentForSubset (intent, subsetFiles, fullManifestFiles, isSubsetRequest) {
    if (!intent?.fileIndexHints?.length) return { intent, indexToOrig: null }
    const hints = normalizeFileIndexHints(intent.fileIndexHints)
    if (!hints.length) return { intent, indexToOrig: null }
    if (servedHintIndexes(subsetFiles, hints).status === 'used') return { intent, indexToOrig: null }
    if (!isSubsetRequest && !(Array.isArray(fullManifestFiles) && fullManifestFiles.length > subsetFiles.length)) {
      return { intent, indexToOrig: null }
    }
    if (Array.isArray(fullManifestFiles) && fullManifestFiles.length) {
      const normalizedFull = fullManifestFiles.map((f) => ({
        name: f.name || basename(f.path || f.rel || ''),
        path: f.path || f.rel || f.name || ''
      }))
      if (servedHintIndexes(normalizedFull, hints).status !== 'used') {
        return { intent, indexToOrig: null }
      }
    }
    const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase()
    /** @type {Map<string, number[]>} */
    const byPath = new Map()
    subsetFiles.forEach((f, idx) => {
      const key = norm(f.path || f.rel || f.name || '')
      if (!key) return
      const arr = byPath.get(key) || []
      arr.push(idx)
      byPath.set(key, arr)
    })
    const indexToOrig = new Map()
    const remappedHints = []
    for (const hint of hints) {
      const key = norm(hint.path)
      const matches = key ? byPath.get(key) : null
      if (!matches || matches.length !== 1) return { intent, indexToOrig: null }
      const subIdx = matches[0]
      const file = subsetFiles[subIdx]
      if (!videoRx.test(file?.path || file?.rel || file?.name || '')) return { intent, indexToOrig: null }
      indexToOrig.set(subIdx, hint.index)
      remappedHints.push({ ...hint, index: subIdx })
    }
    return { intent: { ...intent, fileIndexHints: remappedHints }, indexToOrig }
  }

  /**
   * Stream directly from the configured Download Server
   * over HTTP Range -> `RemoteHttpFile` -> `LocalFileServer` -> `libmpv` / `mpv-android`.
   * Returns `true` when the relay handled (or intentionally blocked P2P for) the request.
   */
  async tryOpenRelayStream (torrentID, infoHash, isPrivate, cache, asked) {
    if (this.destroyed || !this._relayReady()) return false
    const hash = String(infoHash || '').toLowerCase()
    if (hash && await this._hasLocalCopy(hash, cache)) return false

    if (isPrivate) {
      if (this._relayFallbackP2p()) return false
      this.dispatchError('Download server: Private releases are not supported with this pass. Turn on regular downloads on error in Settings to get them directly.')
      return true
    }

    const relay = this.relayServer.clone()
    const openSeq = (this._localOpenSeq = (this._localOpenSeq || 0) + 1)
    const ac = new AbortController()
    const isStale = () => this.destroyed || this._localOpenSeq !== openSeq
    const pollStale = setInterval(() => { if (isStale()) ac.abort(new Error('Replaced')) }, 400)
    pollStale.unref?.()
    let infoNoticeTimer = null

    try {
      const source = this._relaySourcePayload(torrentID, hash)
      if (!source.magnet && !source.torrentBase64) return false

      const intent = playRequest(asked?.episodes, asked)
      let selectedFiles
      if (intent) {
        let candidateFiles = this._relayLocalTorrentFiles(torrentID)
        if (!candidateFiles.length) {
          const inspected = await relay.inspectSource({ ...source, signal: ac.signal }).catch(() => null)
          if (inspected?.files?.length) candidateFiles = inspected.files
        }
        const packSel = candidateFiles.length > 1 ? this._relayPackSelection(candidateFiles, intent) : null
        if (packSel) {
          selectedFiles = packSel.all ? undefined : packSel.files
        } else if (intent.fileIndexHints?.length) {
          const hintPaths = intent.fileIndexHints.map((h) => String(h.path || '').replace(/^\/+/, '')).filter(Boolean)
          if (hintPaths.length) selectedFiles = hintPaths
        }
      }
      if (isStale()) return true

      infoNoticeTimer = setTimeout(() => {
        if (!isStale()) this.dispatch('info', 'Preparing episode on download server...')
      }, 1_500)
      infoNoticeTimer.unref?.()

      const added = await relay.addJob({ ...source, selectedFiles, signal: ac.signal })
      if (isStale()) return true
      if (!added.ok || !added.job?.shareToken) {
        if (this._relayFallbackP2p()) return false
        this.dispatchError(`Download server: ${plainRelayError(added.error || 'Could not start transfer')}`)
        return true
      }

      const job = await relay.waitForJobReady(added.job.shareToken, {
        timeoutMs: 3 * 60_000,
        pollIntervalMs: 1_500,
        signal: ac.signal,
        isReady: (j) => {
          const fl = Array.isArray(j?.files) ? j.files : []
          if (!fl.length) return false
          const unsafe = new Set(dangerousTorrentFileIndexes(fl))
          const readyVideos = fl.filter((f, idx) => !unsafe.has(idx) && f.ready && videoRx.test(f.path || f.name || ''))
          if (!readyVideos.length) return false
          if (selectedFiles?.length) return fl.every((f) => f.ready)
          if (!intent) return readyVideos.length > 0
          const sel = wantedFiles(fl.map((f) => ({ name: f.name, path: f.path, length: f.size })), { intents: [intent] })
          return sel.wanted.size > 0
            ? [...sel.wanted].every((idx) => fl[idx]?.ready)
            : readyVideos.length > 0
        }
      })
      if (isStale()) return true

      const unsafeIndexes = new Set(dangerousTorrentFileIndexes(job.files || []))
      const videoEntries = (job.files || [])
        .map((f, index) => ({ f, index }))
        .filter(({ f, index }) => !unsafeIndexes.has(index) && f.ready && videoRx.test(f.path || f.name || ''))
      if (!videoEntries.length) {
        if (this._relayFallbackP2p()) return false
        this.dispatchError('Download server: The server finished, but no playable video file was found.')
        return true
      }

      if (this.currentFile) {
        this.currentFile.removeAllListeners('stream')
        this.currentFile.removeAllListeners('iterator')
      }
      const currentTorrent = this.torrents.find((t) => t.current)
      if (currentTorrent) {
        await this.saveTorrent(currentTorrent)
        if (isStale()) return true
        const prevCache = await this.torrentCache.get(currentTorrent.infoHash)
        const seedingLimit = this.effectiveSeedingLimit()
        if (this.keepsFiles(currentTorrent) || (seedingLimit > 1 && (this.torrents.filter(_t => (_t.seeding || _t.staging) && !_t.destroyed)?.length + 1 < seedingLimit))) {
          await this.unloadTorrent(currentTorrent)
          if (prevCache) this.addTorrent(prevCache, prevCache)
        } else {
          currentTorrent._removal = true
          this.torrentCache.delete(currentTorrent.infoHash)
          await this.discardTorrent(currentTorrent)
        }
        this.applySelectionAll()
      }
      if (isStale()) return true

      this._clearLocalOrDirectFile()

      const opaqueFallbackHash = createHash('sha256').update(String(added.job.shareToken)).digest('hex').slice(0, 40)
      const effectiveHash = hash || String(job.hash || '').toLowerCase() || opaqueFallbackHash
      const remoteFiles = videoEntries.map(({ f }) => {
        const fileHash = fileHashFor(effectiveHash, f.name, f.size)
        return new RemoteHttpFile({
          name: f.name,
          path: f.path,
          size: f.size,
          infoHash: effectiveHash,
          fileHash,
          torrentName: job.name || effectiveHash,
          resolveUrl: async () => relay.fileDownloadUrl(job, f),
          fetchImpl: relay.fetch
        })
      })
      const urls = await this.localFileServer.exposeMany(remoteFiles)
      if (isStale()) return true

      const fileMap = new Map()
      const dispatched = remoteFiles.map((rf, i) => {
        const url = urls[i]
        const { path } = videoEntries[i].f
        fileMap.set(path, { file: rf, url })
        return {
          torboxStream: true,
          relayStream: true,
          infoHash: rf.infoHash,
          fileHash: rf.fileHash,
          torrent_name: job.name || effectiveHash,
          name: rf.name,
          path,
          size: rf.size,
          length: rf.size,
          type: rf.type,
          url
        }
      })

      this.currentTorboxFiles = fileMap
      this.currentTorboxMeta = { infoHash: effectiveHash, name: job.name || effectiveHash, size: job.sizeBytes || 0, itemId: added.job.id || opaqueFallbackHash }
      this.currentFile = remoteFiles[0]
      this.currentLocalUrl = urls[0] || ''
      debug(`Relay server stream ready for ${effectiveHash} (${dispatched.length} video file(s))`)
      this.dispatch('loaded', { infoHash: effectiveHash, name: job.name || effectiveHash, torbox: true, relay: true })
      this.reportSoon()
      this.dispatch('files', dispatched)
      return true
    } catch (err) {
      if (isStale()) return true
      debug(`Relay server stream failed for ${hash}:`, err?.message || err)
      if (this._relayFallbackP2p()) return false
      this.dispatchError(`Download server: ${plainRelayError(err)}`)
      return true
    } finally {
      clearInterval(pollStale)
      if (infoNoticeTimer) clearTimeout(infoNoticeTimer)
    }
  }

  /**
   * Download via configured Download Server
   * instead of local P2P transfers. Uses server-side fetching + parallel HTTP Range download
   * to disk with full safety, no-overwrite, `torboxKept`, and seasonal disk proof support.
   */
  async tryStageRelayDownload (torrentID, infoHash, isPrivate, cache, downloadPath, episodes, stageOpts) {
    if (this.destroyed || !infoHash) return false
    const hash = String(infoHash).toLowerCase()
    if (!this._relayReady() && !this._torboxStages.has(hash)) return false
    if (!this._relayReady()) return false
    if (isPrivate) {
      if (this._relayFallbackP2p()) return false
      this.dispatchError('Download server: Private releases are not supported with this pass. Turn on regular downloads on error in Settings to get them directly.')
      return true
    }
    const request = [torrentID, infoHash, isPrivate, cache, downloadPath, episodes, stageOpts]
    const { seasonalProofSessionId, seasonalProofRunId, unattended, ...wanted } = stageOpts || {}
    const asked = JSON.stringify([downloadPath || '', episodes ?? null, wanted])
    const running = this._torboxStages.get(hash)
    if (running) {
      if (!running.asked.has(asked)) {
        running.asked.add(asked)
        running.waiting.push(request)
        running.show?.()
        await this.torboxKept.ask(hash, running.about, this._savedRequest(request, hash))
      }
      return true
    }
    const stageEntry = { controller: new AbortController(), stats: null, asked: new Set([asked]), waiting: [], written: [], done: null, isClosing: false, show: null, about: { name: hash, magnetURI: `magnet:?xt=urn:btih:${hash}`, addedAt: Date.now() } }
    this._torboxStages.set(hash, stageEntry)
    let isTaken = false
    try {
      isTaken = await this._startRelayStage(stageEntry, hash, request)
    } finally {
      if (!isTaken) this._endTorboxStage(hash, stageEntry)
    }
    return isTaken
  }

  /** @returns {Promise<boolean>} */
  async _startRelayStage (stageEntry, hash, request) {
    const [torrentID, , , cache, downloadPath, episodes, stageOpts] = request
    const { controller } = stageEntry
    if (await this._hasLocalCopy(hash, cache)) return false
    if (controller.signal.aborted && !stageEntry.isClosing) return true

    const rawPath = (typeof downloadPath === 'string' && downloadPath.trim())
      ? downloadPath.trim()
      : (this.settings.torrentPathNew || undefined)
    const targetDir = rawPath ? this._resolveAllowedDownloadDir(rawPath, this.torrentPath || undefined) : (this.torrentPath || undefined)
    if (!targetDir) return false

    const source = this._relaySourcePayload(torrentID, hash)
    if (!source.magnet && !source.torrentBase64) return false

    const relay = this.relayServer.clone()
    const addedAt = Date.now()
    const magnetURI = typeof torrentID === 'string' && /^magnet:/i.test(torrentID) ? torrentID : `magnet:?xt=urn:btih:${hash}`
    const name = nameFor(torrentID) || cache?.name || hash
    stageEntry.about = { name, magnetURI, addedAt }
    stageEntry.stats = {
      infoHash: hash,
      name,
      size: 0,
      staging: true,
      torbox: true,
      relay: true,
      priority: 'normal',
      priorityPaused: false,
      waiting: false,
      numSeeders: 1,
      totalSeeders: 1,
      numLeechers: 0,
      totalLeechers: 0,
      numPeers: 1,
      downloadSpeed: 0,
      uploadSpeed: 0,
      magnetURI,
      addedAt,
      date: new Date(addedAt).toUTCString(),
      ratio: 0,
      progress: 0,
      downloaded: 0,
      episodes: [],
      activePaths: [],
      incompletePaths: [],
      otherFiles: []
    }
    this.dispatch('staging', hash)
    this.reportSoon()
    await this.torboxKept.ask(hash, stageEntry.about, this._savedRequest(request, hash), () => !controller.signal.aborted || stageEntry.isClosing)
    if (controller.signal.aborted) return true

    const keepWritten = async (jobName, allFiles) => {
      if (!stageEntry.written.length) return false
      if (stageEntry.written.some((file) => videoRx.test(file.path))) {
        await this.torboxKept.add(hash, { name: jobName || name, magnetURI, addedAt, all: allFiles }, stageEntry.written, () => true)
        return true
      }
      await removeKeptFiles(stageEntry.written)
      stageEntry.written.length = 0
      return false
    }

    stageEntry.done = (async () => {
      let latestJobName = name
      let latestAllFiles = []
      try {
        const intent = seasonalDeliveryIntent(episodes, stageOpts)
        let candidateFiles = []
        let selectedFiles
        if (intent) {
          candidateFiles = this._relayLocalTorrentFiles(torrentID)
          if (!candidateFiles.length) {
            const inspected = await relay.inspectSource({ ...source, signal: controller.signal }).catch(() => null)
            if (inspected?.files?.length) candidateFiles = inspected.files
          }
          const packSel = candidateFiles.length > 1 ? this._relayPackSelection(candidateFiles, intent) : null
          if (packSel) {
            selectedFiles = packSel.all ? undefined : packSel.files
          } else if (intent.fileIndexHints?.length) {
            const hintPaths = intent.fileIndexHints.map((h) => String(h.path || '').replace(/^\/+/, '')).filter(Boolean)
            if (hintPaths.length) selectedFiles = hintPaths
          }
        }
        if (controller.signal.aborted || this.destroyed) return

        const added = await relay.addJob({ ...source, selectedFiles, signal: controller.signal })
        if (controller.signal.aborted || this.destroyed) return
        if (!added.ok || !added.job?.shareToken) {
          throw new Error(added.error || 'Could not add download to server')
        }
        latestJobName = added.job.name || name
        stageEntry.stats = {
          ...stageEntry.stats,
          name: latestJobName,
          size: Number(added.job.sizeBytes) || 0
        }
        this.reportSoon()

        let waitedOnServer = false
        const job = await relay.waitForJobReady(added.job.shareToken, {
          signal: controller.signal,
          onPoll: ({ percent, downRate, name: jName, sizeBytes, state }) => {
            if (state !== 'ready') waitedOnServer = true
            if (jName) latestJobName = jName
            stageEntry.stats = {
              ...stageEntry.stats,
              name: latestJobName,
              size: sizeBytes || stageEntry.stats.size,
              progress: Math.min(0.49, percent * 0.49),
              downloadSpeed: downRate
            }
            this.reportSoon()
          }
        })
        if (controller.signal.aborted || this.destroyed) return

        const jobFiles = Array.isArray(job.files) ? job.files : []
        if (!jobFiles.length) throw new Error('Download server returned no files for this release')
        latestJobName = job.name || latestJobName
        latestAllFiles = jobFiles.map(({ path, size }) => ({ path, length: size }))

        const unsafeIndexes = new Set(dangerousTorrentFileIndexes(jobFiles))
        const fakeTorrent = {
          infoHash: hash,
          name: latestJobName,
          files: jobFiles.map((f) => ({ name: f.name, path: f.path, length: f.size, size: f.size, progress: 0, downloaded: 0, done: false }))
        }
        const hadSelectedFiles = Boolean(selectedFiles?.length)
        const filesFor = (reqEpisodes, reqOpts) => {
          const rawIntent = seasonalDeliveryIntent(reqEpisodes, reqOpts)
          const { intent: reqIntent, indexToOrig } = this._remapRelayIntentForSubset(rawIntent, fakeTorrent.files, candidateFiles, hadSelectedFiles)
          const selection = wantedFiles(fakeTorrent.files, { intents: reqIntent ? [reqIntent] : [] })
          const videos = new Set([...selection.wanted].filter((idx) => !unsafeIndexes.has(idx)))
          if (!videos.size && (!reqIntent || hadSelectedFiles)) {
            for (let idx = 0; idx < jobFiles.length; idx++) {
              const f = jobFiles[idx]
              if (!unsafeIndexes.has(idx) && videoRx.test(f.path || f.name || '')) videos.add(idx)
            }
          }
          return { intent: reqIntent, indexToOrig, videos }
        }

        const { intent: resolvedIntent, indexToOrig: resolvedIndexToOrig, videos: wantedVideoSet } = filesFor(episodes, stageOpts)
        if (!wantedVideoSet.size) throw new Error('No safe downloadable files matched this request on the download server')
        const companionSet = episodeCompanions(fakeTorrent.files, wantedVideoSet)
        const selectedSet = new Set([...wantedVideoSet, ...[...companionSet].filter((idx) => !unsafeIndexes.has(idx))])
        const selectedIndexes = [...selectedSet].sort((a, b) => a - b)
        const totalSelectedBytes = selectedIndexes.reduce((sum, idx) => sum + (jobFiles[idx]?.size || 0), 0)
        const activePaths = []
        const completedPaths = new Set()

        const updateStats = (currentSpeed = 0) => {
          const totalDone = selectedIndexes.reduce((sum, idx) => sum + (fakeTorrent.files[idx]?.downloaded || 0), 0)
          const rawRatio = totalSelectedBytes > 0 ? Math.min(1, totalDone / totalSelectedBytes) : 0
          const progress = waitedOnServer ? (0.5 + rawRatio * 0.5) : rawRatio
          const incompletePaths = activePaths.filter((p) => !completedPaths.has(p))
          stageEntry.stats = {
            ...stageEntry.stats,
            name: latestJobName,
            size: totalSelectedBytes || job.sizeBytes || 0,
            progress,
            downloaded: totalDone,
            downloadSpeed: currentSpeed,
            episodes: describeEpisodeFiles(fakeTorrent.files, {
              keep: new Set([...selectedSet, ...stageEntry.waiting.flatMap(([, , , , , reqEp, reqOpt]) => [...filesFor(reqEp, reqOpt).videos])]),
              extrasTarget: !!stageOpts?.extrasTarget,
              fileHash: (file) => fileHashFor(hash, file.name, file.size ?? file.length)
            }),
            activePaths: [...activePaths],
            incompletePaths
          }
          this.reportSoon()
        }

        stageEntry.show = () => updateStats(stageEntry.stats?.downloadSpeed || 0)
        const resolvedDestinations = await torboxWritePlaces(jobFiles, selectedIndexes, targetDir, {
          isKept: await this.torboxKept.lookUp(hash),
          companions: new Set(selectedIndexes.filter((idx) => !wantedVideoSet.has(idx)))
        })
        if (controller.signal.aborted || this.destroyed) return
        activePaths.push(...resolvedDestinations.map((place) => place.destPath))
        for (const place of resolvedDestinations) if (place.isThere) completedPaths.add(place.destPath)
        updateStats(0)

        const noted = (f, ends) => {
          const files = ends.map((end) => ({ hash, folder: targetDir, path: `${f.path}${end}` }))
          return { onTaken: () => this.torboxKept.writing(files), onLeft: () => this.torboxKept.written(files).catch(() => {}) }
        }
        const urlOf = (f) => async () => relay.fileDownloadUrl(job, f)

        for (const { idx, f, destPath, isThere } of resolvedDestinations) {
          if (controller.signal.aborted || this.destroyed) return
          if (!isThere) {
            const { bytes } = await relay.downloadFileToDisk({
              getUrl: urlOf(f),
              destPath,
              totalSize: f.size,
              signal: controller.signal,
              ...noted(f, ['.shiro-relay.part']),
              onProgress: ({ downloaded, total, speed }) => {
                const tf = fakeTorrent.files[idx]
                if (tf) {
                  tf.downloaded = downloaded
                  tf.progress = total > 0 ? Math.min(1, downloaded / total) : 0
                }
                updateStats(speed)
              }
            })
            stageEntry.written.push({ folder: targetDir, path: f.path, length: bytes })
          }
          const tf = fakeTorrent.files[idx]
          if (tf) {
            tf.downloaded = f.size
            tf.progress = 1
            tf.done = true
          }
          completedPaths.add(destPath)
          updateStats(0)
        }

        if (controller.signal.aborted || this.destroyed) return

        const proofSessionId = normalizedSeasonalProofToken(stageOpts?.seasonalProofSessionId)
        const proofRunId = normalizedSeasonalProofToken(stageOpts?.seasonalProofRunId)
        const provenForKept = []
        if (resolvedIntent) {
          const preliminary = servedTargetFileMappings(fakeTorrent.files, [resolvedIntent], selectedSet)
          const mappings = preliminary
            .filter((m) => fakeTorrent.files[m.fileIndex]?.done)
            .map((m) => {
              const file = fakeTorrent.files[m.fileIndex]
              const origIndex = resolvedIndexToOrig?.get(m.fileIndex) ?? m.fileIndex
              return {
                ...m,
                fileIndex: origIndex,
                fileHash: fileHashFor(hash, file.name, file.size ?? file.length),
                filePath: String(file.path || file.name || '')
              }
            })
          for (const m of mappings) {
            const place = diskPath(targetDir, m.filePath)
            let stats = null
            try { stats = place ? await lstat(place) : null } catch {}
            if (stats?.isFile()) {
              provenForKept.push({
                targetMediaId: m.targetMediaId,
                targetEpisode: m.targetEpisode,
                fileIndex: m.fileIndex,
                filePath: m.filePath,
                fileHash: m.fileHash,
                folder: targetDir,
                length: stats.size,
                mtimeMs: stats.mtimeMs
              })
            }
          }
          if (proofSessionId && proofRunId && proofSessionId === this.seasonalProofSessionId && mappings.length) {
            this.dispatch('seasonalFileMappings', {
              infoHash: hash,
              proofSessionId,
              proofRunId,
              mappings
            })
          }
        }

        await this.torboxKept.add(hash, { name: latestJobName, magnetURI, addedAt, all: latestAllFiles }, stageEntry.written, () => !controller.signal.aborted, provenForKept)
        if (controller.signal.aborted || this.destroyed) return
        await this.torboxKept.answered(hash, [this._savedRequest(request, hash)])
        const row = await this.torboxRow(hash)
        if (controller.signal.aborted || this.destroyed) return
        debug(`Relay server download completed for ${hash} (${resolvedDestinations.length} file(s))`)
        if (row) this.listCompleted(row)
        if (stageEntry.waiting.length) this.dispatch('staging', hash)
        this._endTorboxStage(hash, stageEntry)
        this.reportSoon()
      } catch (err) {
        const aborted = controller.signal.aborted || this.destroyed
        if (aborted) {
          stageEntry.waiting.splice(0)
          this._endTorboxStage(hash, stageEntry)
          this.reportSoon()
          return
        }
        debug(`Relay server stage error for ${hash}:`, err?.message || err)
        await keepWritten(latestJobName, latestAllFiles).catch(() => {})
        if (this._relayFallbackP2p()) {
          const requests = [request, ...stageEntry.waiting.splice(0)]
          this._endTorboxStage(hash, stageEntry)
          this.reportSoon()
          for (const one of requests) await this._stageByTorrent(one, hash).catch((e) => this.dispatchError(e))
        } else {
          await this.torboxKept.answered(hash, [this._savedRequest(request, hash)]).catch(() => {})
          const hasWaiting = stageEntry.waiting.length > 0
          const row = await this.torboxRow(hash).catch(() => null)
          if (row) this.listCompleted(row)
          else if (!hasWaiting) this.dispatch('untrack', hash)
          if (hasWaiting) this.dispatch('staging', hash)
          this._endTorboxStage(hash, stageEntry)
          this.reportSoon()
          this.dispatchError(`Download server: ${plainRelayError(err)}`)
        }
      } finally {
        if (stageEntry.isClosing) await keepWritten(latestJobName, latestAllFiles).catch(() => {})
      }
    })()

    return true
  }

  /**
   * Whether TorBox fast-path is enabled and configured in settings.
   */
  _torboxReady () {
    return this.settings?.torboxEnabled !== false && Boolean(this.torbox?.isConfigured?.())
  }

  /**
   * True when the torrent is already present locally (loaded, finished shelf, or verified on disk),
   * in which case playing/staging locally is already instant and needs no remote TorBox fetch.
   * @param {string} infoHash
   * @param {any} cache
   */
  async _hasLocalCopy (infoHash, cache) {
    const h = String(infoHash || '').toLowerCase()
    if (!h) return false
    if (this.torrents.some((t) => !t.destroyed && String(t.infoHash || '').toLowerCase() === h)) return true
    if (this.finished.has(h)) return true
    if (cache?.infoHash) {
      const saved = await this.savedStats(cache).catch(() => null)
      if (saved?.done && saved?.verified) return true
    }
    return false
  }

  /**
   * Fast-path instant playback via TorBox CDN -> `RemoteHttpFile` -> `LocalFileServer` -> `libmpv`.
   * Preserves untouched MKV/ASS subtitles, chapters, and audio tracks (zero transcoding),
   * resolves CDN URLs lazily (cached 2h), and falls back cleanly to WebTorrent on miss/error.
   */
  async tryOpenTorboxStream (torrentID, infoHash, isPrivate, cache, asked) {
    if (this.destroyed || isPrivate || !infoHash) return false
    if (await this._hasLocalCopy(infoHash, cache)) return false
    // What came from TorBox before is played from the disk: nobody is asked for it, and it needs no connection.
    const { name, videos: kept, all } = await this.torboxKept.toPlay(String(infoHash).toLowerCase())
    const intent = playRequest(asked?.episodes, asked)
    // The very files that would be chosen in the whole release: of a pack one episode is there, and it must not pass for another.
    const wanted = wantedFiles(all, { intents: intent ? [intent] : [] }).wanted
    const isEnough = wanted.size > 0 && [...wanted].every((index) => kept.some((one) => one.path === all[index].path))
    const onDisk = { infoHash: String(infoHash).toLowerCase(), name, size: 0, files: kept }
    if (!isEnough && !this._torboxReady() && (intent || !kept.length)) return false

    const openSeq = (this._localOpenSeq = (this._localOpenSeq || 0) + 1)
    try {
      const item = isEnough || !this._torboxReady()
        ? onDisk
        : await this.torbox.resolveCachedTorrent({ infoHash, isPrivate }).catch((err) => { if (intent) throw err }) || (intent ? null : onDisk)
      if (!item || !Array.isArray(item.files) || !item.files.length) return false
      if (this.destroyed || this._localOpenSeq !== openSeq) return true

      const unsafeIndexes = new Set(dangerousTorrentFileIndexes(item.files))
      const videoEntries = item.files
        .map((f, index) => ({ f, index }))
        .filter(({ f, index }) => !unsafeIndexes.has(index) && videoRx.test(f.path || f.name || ''))
      if (!videoEntries.length) return false

      // Unload/promote any currently playing WebTorrent stream cleanly, matching openLocalFile/openDirectStream.
      if (this.currentFile) {
        this.currentFile.removeAllListeners('stream')
        this.currentFile.removeAllListeners('iterator')
      }
      const currentTorrent = this.torrents.find((t) => t.current)
      if (currentTorrent) {
        await this.saveTorrent(currentTorrent)
        if (this.destroyed || this._localOpenSeq !== openSeq) return true
        const prevCache = await this.torrentCache.get(currentTorrent.infoHash)
        const seedingLimit = this.effectiveSeedingLimit()
        if (this.keepsFiles(currentTorrent) || (seedingLimit > 1 && (this.torrents.filter(_t => (_t.seeding || _t.staging) && !_t.destroyed)?.length + 1 < seedingLimit))) {
          await this.unloadTorrent(currentTorrent)
          if (prevCache) this.addTorrent(prevCache, prevCache)
        } else {
          currentTorrent._removal = true
          this.torrentCache.delete(currentTorrent.infoHash)
          await this.discardTorrent(currentTorrent)
        }
        this.applySelectionAll()
      }
      if (this.destroyed || this._localOpenSeq !== openSeq) return true

      this._clearLocalOrDirectFile()

      const remoteFiles = videoEntries.map(({ f }) => {
        const fileHash = fileHashFor(item.infoHash, f.name, f.size)
        const here = kept.find((one) => one.path === f.path)
        if (here) return Object.assign(new LocalDiskFile({ path: here.place, name: f.name, size: here.size }), { infoHash: item.infoHash, fileHash })
        return new RemoteHttpFile({
          name: f.name,
          path: f.path,
          size: f.size,
          infoHash: item.infoHash,
          fileHash,
          torrentName: item.name,
          resolveUrl: (forceRefresh) => this.torbox.requestDownloadUrl(item.kind, item.itemId, f.id, { forceRefresh }),
          onUrlExpired: () => this.torbox.invalidateDownloadUrl(item.kind, item.itemId, f.id)
        })
      })
      const urls = await this.localFileServer.exposeMany(remoteFiles)
      if (this.destroyed || this._localOpenSeq !== openSeq) return true

      const fileMap = new Map()
      const dispatched = remoteFiles.map((rf, i) => {
        const url = urls[i]
        const { path } = videoEntries[i].f // in the release, also for one that is played from the disk
        fileMap.set(path, { file: rf, url })
        return {
          torboxStream: true,
          infoHash: rf.infoHash,
          fileHash: rf.fileHash,
          torrent_name: item.name,
          name: rf.name,
          path,
          size: rf.size,
          length: rf.size,
          type: rf.type,
          url
        }
      })

      this.currentTorboxFiles = fileMap
      this.currentTorboxMeta = { infoHash: item.infoHash, name: item.name, size: item.size, itemId: item.itemId }
      this.currentFile = remoteFiles[0]
      this.currentLocalUrl = urls[0] || ''
      debug(`TorBox instant stream ready for ${item.infoHash} (${dispatched.length} video file(s))`)
      this.dispatch('loaded', { infoHash: item.infoHash, name: item.name, torbox: true })
      this.reportSoon()
      this.dispatch('files', dispatched)
      return true
    } catch (err) {
      debug(`TorBox instant stream fallback to P2P for ${infoHash}:`, err?.message || err)
      return false
    }
  }

  /**
   * Fast-path local download via TorBox CDN (cached torrent first, optional AnimeTosho NZB -> TorBox Pro Usenet second).
   * Selects only the wanted episode file(s), blocks dangerous files, downloads directly at full line speed
   * using several parallel Range streams with atomic `.part` rename, and falls back transparently to WebTorrent on miss/error.
   *
   * One release is downloaded once at a time: its place is taken before TorBox is asked anything. Another episode of it waits for its
   * turn, and the same one asked for twice is one download.
   */
  async tryStageTorboxDownload (torrentID, infoHash, isPrivate, cache, downloadPath, episodes, stageOpts) {
    if (this.destroyed || isPrivate || !infoHash) return false
    const hash = String(infoHash).toLowerCase()
    // With TorBox switched off meanwhile, what is on its way still ends first: two downloads of one release would be in each other's way.
    if (!this._torboxReady() && !this._torboxStages.has(hash)) return false
    const request = [torrentID, infoHash, isPrivate, cache, downloadPath, episodes, stageOpts]
    const { seasonalProofSessionId, seasonalProofRunId, unattended, ...wanted } = stageOpts || {} // who asks makes no other download
    const asked = JSON.stringify([downloadPath || '', episodes ?? null, wanted])
    const running = this._torboxStages.get(hash)
    if (running) {
      if (!running.asked.has(asked)) {
        running.asked.add(asked)
        running.waiting.push(request)
        running.show?.()
        await this.torboxKept.ask(hash, running.about, this._savedRequest(request, hash))
      }
      return true
    }
    // `written`: files that are whole, `done`: settled once nothing more is written.
    const stageEntry = { controller: new AbortController(), stats: null, asked: new Set([asked]), waiting: [], written: [], done: null, isClosing: false, show: null, about: { name: hash, magnetURI: `magnet:?xt=urn:btih:${hash}`, addedAt: Date.now() } }
    this._torboxStages.set(hash, stageEntry)
    let isTaken = false
    try {
      isTaken = await this._startTorboxStage(stageEntry, hash, request)
    } finally {
      if (!isTaken) this._endTorboxStage(hash, stageEntry)
    }
    return isTaken
  }

  /** The place of a release is free again, unless it was removed and another download has it by now. What waited behind it is next. */
  _endTorboxStage (hash, stageEntry) {
    if (this._torboxStages.get(hash) !== stageEntry) return
    this._torboxStages.delete(hash)
    if (this.destroyed) return
    for (const request of stageEntry.waiting) {
      this.tryStageTorboxDownload(...request)
        .then((isTaken) => isTaken || this.tryStageRelayDownload(...request))
        .then((isTaken) => isTaken || this._stageByTorrent(request, hash))
        .catch((e) => this.dispatchError(e))
    }
  }

  /** A request as it is written down: a torrent file is asked for by its magnet, and who asked for a proof in this run is not the next one. */
  _savedRequest ([torrentID, , , , downloadPath, episodes, stageOpts], hash) {
    const { seasonalProofSessionId, seasonalProofRunId, ...wanted } = stageOpts || {}
    return {
      magnet: magnetFor(torrentID, hash),
      downloadPath: downloadPath || '',
      episodes: episodes ?? null,
      stageOpts: Object.keys(wanted).length ? wanted : null
    }
  }

  async _stageByTorrent (request, hash) {
    const [torrentID, , , cache, downloadPath, episodes, stageOpts] = request
    try {
      await this.addTorrent(torrentID, cache, false, false, downloadPath, episodes, stageOpts)
    } finally {
      // The torrent has an entry of its own. One that could not be added is said to be, and not tried at every start.
      if (!this.destroyed) await this.torboxKept.answered(hash, [this._savedRequest(request, hash)])
    }
  }

  /** @returns {Promise<boolean>} whether TorBox has it, or it was removed again meanwhile */
  async _startTorboxStage (stageEntry, hash, request) {
    const [torrentID, , isPrivate, cache, downloadPath, episodes, stageOpts] = request
    const { controller } = stageEntry
    if (await this._hasLocalCopy(hash, cache)) return false
    if (controller.signal.aborted && !stageEntry.isClosing) return true // removed again meanwhile

    const rawPath = (typeof downloadPath === 'string' && downloadPath.trim())
      ? downloadPath.trim()
      : (this.settings.torrentPathNew || undefined)
    const targetDir = rawPath ? this._resolveAllowedDownloadDir(rawPath, this.torrentPath || undefined) : (this.torrentPath || undefined)
    if (!targetDir) return false

    // Listed, and remembered, before TorBox is asked: with a slow answer that takes most of a minute, and the app can be closed meanwhile.
    const addedAt = Date.now()
    const magnetURI = typeof torrentID === 'string' && /^magnet:/i.test(torrentID) ? torrentID : `magnet:?xt=urn:btih:${hash}`
    const name = nameFor(torrentID) || cache?.name || hash
    stageEntry.about = { name, magnetURI, addedAt }
    stageEntry.stats = {
      infoHash: hash,
      name,
      size: 0,
      staging: true,
      torbox: true,
      priority: 'normal',
      priorityPaused: false,
      waiting: false,
      numSeeders: 1,
      totalSeeders: 1,
      numLeechers: 0,
      totalLeechers: 0,
      numPeers: 1,
      downloadSpeed: 0,
      uploadSpeed: 0,
      magnetURI,
      addedAt,
      date: new Date(addedAt).toUTCString(),
      ratio: 0,
      progress: 0,
      downloaded: 0,
      episodes: [],
      activePaths: [],
      incompletePaths: [],
      otherFiles: []
    }
    this.dispatch('staging', hash)
    this.reportSoon()
    await this.torboxKept.ask(hash, stageEntry.about, this._savedRequest(request, hash), () => !controller.signal.aborted || stageEntry.isClosing)
    if (controller.signal.aborted) return true

    // Step 1: instant check for TorBox torrent cache hit (fast, single API call).
    let item = await this.torbox.resolveCachedTorrent({ infoHash: hash, isPrivate }).catch(() => null)
    const useUsenet = !item && this.settings?.torboxUseUsenet !== false

    // Step 2: if not cached on TorBox torrent cloud, check if AnimeTosho has an NZB before taking over staging.
    let hasUsenetCandidate = false
    if (!item && useUsenet) {
      const tosho = await this.torbox.lookupAnimeToshoNzb(hash).catch(() => null)
      hasUsenetCandidate = Boolean(tosho?.nzbUrl)
    }
    if (controller.signal.aborted) return true
    if (!item && !hasUsenetCandidate) return false
    if (item) {
      stageEntry.stats = { ...stageEntry.stats, name: item.name || name, size: item.size || 0 }
      this.reportSoon()
    }

    // Run download asynchronously so IPC message loop stays responsive.
    /** What is whole of a download that came to no end: its episodes are kept, and what only goes with one that is not there is no use. */
    const keepWritten = async () => {
      if (!stageEntry.written.length) return
      if (stageEntry.written.some((file) => videoRx.test(file.path))) await this.torboxKept.add(hash, { name: item.name, magnetURI, addedAt, all: item.files.map(({ path, size }) => ({ path, length: size })) }, stageEntry.written, () => true)
      else await removeKeptFiles(stageEntry.written)
    }
    stageEntry.done = (async () => {
      try {
        if (!item && hasUsenetCandidate) {
          item = await this.torbox.resolveUsenetViaAnimeTosho(hash, {
            maxWaitMs: 90_000,
            signal: controller.signal,
            onPoll: ({ progress, speed }) => {
              stageEntry.stats = {
                ...stageEntry.stats,
                progress: Math.min(0.45, progress * 0.45),
                downloadSpeed: speed
              }
              this.reportSoon()
            }
          })
          if (!item || !item.files?.length) {
            throw new Error('TorBox Usenet did not complete in time')
          }
        }

        if (controller.signal.aborted || this.destroyed) return

        const unsafeIndexes = new Set(dangerousTorrentFileIndexes(item.files))
        const fakeTorrent = {
          infoHash: hash,
          name: item.name,
          files: item.files.map((f) => ({ name: f.name, path: f.path, length: f.size, size: f.size, progress: 0, downloaded: 0, done: false }))
        }
        /** The files of the release that a request is for. */
        const filesFor = (episodes, stageOpts) => {
          const intent = seasonalDeliveryIntent(episodes, stageOpts)
          const selection = wantedFiles(fakeTorrent.files, { intents: intent ? [intent] : [] })
          const videos = new Set([...selection.wanted].filter((idx) => !unsafeIndexes.has(idx)))
          if (!videos.size && !intent) {
            for (let idx = 0; idx < item.files.length; idx++) {
              const f = item.files[idx]
              if (!unsafeIndexes.has(idx) && videoRx.test(f.path || f.name || '')) videos.add(idx)
            }
          }
          return { intent, videos }
        }
        const { intent, videos: wantedVideoSet } = filesFor(episodes, stageOpts)
        if (!wantedVideoSet.size) throw new Error('No safe downloadable files matched this request in TorBox release')
        const companionSet = episodeCompanions(fakeTorrent.files, wantedVideoSet)
        const selectedSet = new Set([...wantedVideoSet, ...[...companionSet].filter((idx) => !unsafeIndexes.has(idx))])
        const selectedIndexes = [...selectedSet].sort((a, b) => a - b)
        const totalSelectedBytes = selectedIndexes.reduce((sum, idx) => sum + (item.files[idx]?.size || 0), 0)
        const activePaths = []
        const completedPaths = new Set()

        const updateStats = (currentSpeed = 0) => {
          const totalDone = selectedIndexes.reduce((sum, idx) => sum + (fakeTorrent.files[idx]?.downloaded || 0), 0)
          const progress = totalSelectedBytes > 0 ? Math.min(1, totalDone / totalSelectedBytes) : 0
          const incompletePaths = activePaths.filter((p) => !completedPaths.has(p))
          stageEntry.stats = {
            ...stageEntry.stats,
            name: item.name,
            size: totalSelectedBytes || item.size,
            progress,
            downloaded: totalDone,
            downloadSpeed: currentSpeed,
            episodes: describeEpisodeFiles(fakeTorrent.files, {
              // With the episodes that wait for their turn behind it.
              keep: new Set([...selectedSet, ...stageEntry.waiting.flatMap(([, , , , , episodes, stageOpts]) => [...filesFor(episodes, stageOpts).videos])]),
              extrasTarget: !!stageOpts?.extrasTarget,
              fileHash: (file) => fileHashFor(hash, file.name, file.size ?? file.length)
            }),
            activePaths: [...activePaths],
            incompletePaths
          }
          this.reportSoon()
        }

        stageEntry.show = () => updateStats(stageEntry.stats?.downloadSpeed || 0)
        const resolvedDestinations = await torboxWritePlaces(item.files, selectedIndexes, targetDir, { isKept: await this.torboxKept.lookUp(hash), companions: new Set(selectedIndexes.filter((idx) => !wantedVideoSet.has(idx))), isSumWrong: (md5) => this.torbox.isSumWrong(md5) })
        if (controller.signal.aborted || this.destroyed) return
        activePaths.push(...resolvedDestinations.map((place) => place.destPath))
        for (const place of resolvedDestinations) if (place.isThere) completedPaths.add(place.destPath)
        updateStats(0)

        // What is written is known from when the place is taken to when it is left: not before, another release may be writing there.
        const noted = (f, ends) => {
          const files = ends.map((end) => ({ hash, folder: targetDir, path: `${f.path}${end}` }))
          return { onTaken: () => this.torboxKept.writing(files), onLeft: () => this.torboxKept.written(files).catch(() => {}) }
        }
        const urlOf = (f) => (forceRefresh) => this.torbox.requestDownloadUrl(item.kind, item.itemId, f.id, { forceRefresh })
        // Before anything large: when one of them is something else, the release goes to the torrent engine as a whole.
        for (const { f, destPath, isUnsure } of resolvedDestinations) {
          if (!isUnsure) continue
          await this.torbox.checkInPlace({ getUrl: urlOf(f), destPath, totalSize: f.size, md5: f.md5, signal: controller.signal, ...noted(f, ['.shiro-tb.again', '.shiro-tb.again.shiro-tb.part']) })
          completedPaths.add(destPath)
          updateStats(0)
        }
        for (const { idx, f, destPath, isThere, isUnsure } of resolvedDestinations) {
          if (controller.signal.aborted || this.destroyed) return
          if (!isThere && !isUnsure) {
            const { bytes } = await this.torbox.downloadFileToDisk({
              getUrl: urlOf(f),
              destPath,
              totalSize: f.size,
              md5: f.md5,
              signal: controller.signal,
              ...noted(f, ['.shiro-tb.part']),
              onProgress: ({ downloaded, total, speed }) => {
                const tf = fakeTorrent.files[idx]
                if (tf) {
                  tf.downloaded = downloaded
                  tf.progress = total > 0 ? Math.min(1, downloaded / total) : 0
                }
                updateStats(speed)
              }
            })
            stageEntry.written.push({ folder: targetDir, path: f.path, length: bytes })
          }
          const tf = fakeTorrent.files[idx]
          if (tf) {
            tf.downloaded = f.size
            tf.progress = 1
            tf.done = true
          }
          completedPaths.add(destPath)
          updateStats(0)
        }

        if (controller.signal.aborted || this.destroyed) return

        // Emit seasonal proof mapping if AutoGrab bound a proof session/run to this stage, and record proven files for restart confirmation.
        const proofSessionId = normalizedSeasonalProofToken(stageOpts?.seasonalProofSessionId)
        const proofRunId = normalizedSeasonalProofToken(stageOpts?.seasonalProofRunId)
        const provenForKept = []
        if (intent) {
          const preliminary = servedTargetFileMappings(fakeTorrent.files, [intent], selectedSet)
          const mappings = preliminary
            .filter((m) => fakeTorrent.files[m.fileIndex]?.done)
            .map((m) => {
              const file = fakeTorrent.files[m.fileIndex]
              return {
                ...m,
                fileHash: fileHashFor(hash, file.name, file.size ?? file.length),
                filePath: String(file.path || file.name || '')
              }
            })
          for (const m of mappings) {
            const place = diskPath(targetDir, m.filePath)
            let stats = null
            try { stats = place ? await lstat(place) : null } catch {}
            if (stats?.isFile()) {
              provenForKept.push({
                targetMediaId: m.targetMediaId,
                targetEpisode: m.targetEpisode,
                fileIndex: m.fileIndex,
                filePath: m.filePath,
                fileHash: m.fileHash,
                folder: targetDir,
                length: stats.size,
                mtimeMs: stats.mtimeMs
              })
            }
          }
          if (proofSessionId && proofRunId && proofSessionId === this.seasonalProofSessionId && mappings.length) {
            this.dispatch('seasonalFileMappings', {
              infoHash: hash,
              proofSessionId,
              proofRunId,
              mappings
            })
          }
        }

        // With another episode of it that came before.
        await this.torboxKept.add(hash, { name: item.name, magnetURI, addedAt, all: item.files.map(({ path, size }) => ({ path, length: size })) }, stageEntry.written, () => !controller.signal.aborted, provenForKept)
        if (controller.signal.aborted || this.destroyed) return
        await this.torboxKept.answered(hash, [this._savedRequest(request, hash)])
        const row = await this.torboxRow(hash)
        if (controller.signal.aborted || this.destroyed) return
        debug(`TorBox download completed for ${hash} (${resolvedDestinations.length} file(s))`)
        if (row) this.listCompleted(row)
        if (stageEntry.waiting.length) this.dispatch('staging', hash) // the next one of it is on its way from this moment
        this._endTorboxStage(hash, stageEntry)
        this.reportSoon()
      } catch (err) {
        const aborted = controller.signal.aborted || this.destroyed
        // Seamless fallback to WebTorrent P2P if TorBox CDN/Usenet failed: for this one and what waited behind it.
        const requests = [request, ...stageEntry.waiting.splice(0)]
        this._endTorboxStage(hash, stageEntry)
        this.reportSoon()
        if (aborted) return
        debug(`TorBox stage fallback to P2P for ${hash}:`, err?.message || err)
        await keepWritten().catch(() => {}) // the torrent goes on with them
        for (const one of requests) {
          const takenByRelay = await this.tryStageRelayDownload(...one).catch(() => false)
          if (!takenByRelay) await this._stageByTorrent(one, hash).catch((e) => this.dispatchError(e))
        }
      } finally {
        if (stageEntry.isClosing) await keepWritten().catch(() => {})
      }
    })()

    return true
  }

  /**
   * Expose a virtual HTTP-Range video stream backed by WebRTC DataChannel reads from a
   * Watch Together lobby host (`VirtualDirectFile` -> `LocalFileServer` -> `libmpv`).
   * @param {{ shareId: string, name: string, size: number, type?: string }} meta
   */
  async openDirectStream (meta) {
    if (this.destroyed || !meta?.shareId || !meta?.name || !(Number(meta.size) > 0)) return
    const openSeq = (this._localOpenSeq = (this._localOpenSeq || 0) + 1)
    try {
      if (this.currentFile) {
        this.currentFile.removeAllListeners('stream')
        this.currentFile.removeAllListeners('iterator')
      }
      const currentTorrent = this.torrents.find((t) => t.current)
      if (currentTorrent) {
        await this.saveTorrent(currentTorrent)
        if (this.destroyed || this._localOpenSeq !== openSeq) return
        const cache = await this.torrentCache.get(currentTorrent.infoHash)
        const seedingLimit = this.effectiveSeedingLimit()
        if (this.keepsFiles(currentTorrent) || (seedingLimit > 1 && (this.torrents.filter(_t => (_t.seeding || _t.staging) && !_t.destroyed)?.length + 1 < seedingLimit))) {
          await this.unloadTorrent(currentTorrent)
          if (cache) this.addTorrent(cache, cache)
        } else {
          currentTorrent._removal = true
          this.torrentCache.delete(currentTorrent.infoHash)
          await this.discardTorrent(currentTorrent)
        }
        this.applySelectionAll()
      }
      if (this.destroyed || this._localOpenSeq !== openSeq) return
      this._clearLocalOrDirectFile()
      const virtualFile = new VirtualDirectFile({
        shareId: meta.shareId,
        name: meta.name,
        size: meta.size,
        type: meta.type,
        onRead: (req) => this.dispatch('direct_read', req),
        onCancel: (req) => this.dispatch('direct_cancel', req)
      })
      const url = await this.localFileServer.expose(virtualFile)
      if (this.destroyed || this._localOpenSeq !== openSeq) {
        virtualFile.close('Superseded')
        return
      }
      this.currentDirectFile = virtualFile
      this.currentLocalUrl = url
      this.currentFile = virtualFile
      this.dispatch('loaded', {})
      this.reportSoon()
      this.dispatch('files', [{
        directShare: true,
        shareId: virtualFile.shareId,
        name: virtualFile.name,
        path: `direct://${virtualFile.shareId}/${virtualFile.name}`,
        size: virtualFile.size,
        length: virtualFile.size,
        type: virtualFile.type,
        url
      }])
    } catch (e) {
      this.dispatchError(e)
    }
  }

  /**
   * Open an authorized local video file from disk for native playback in Shiro's player
   * (with HTTP Range streaming and sibling sidecar subtitles; MKV tracks/chapters/fonts are parsed natively by libmpv).
   * @param {{ path: string, name?: string, size: number }} fileInfo
   */
  async openLocalFile (fileInfo) {
    if (this.destroyed || !fileInfo?.path) return
    const openSeq = (this._localOpenSeq = (this._localOpenSeq || 0) + 1)
    try {
      if (this.currentFile) {
        this.currentFile.removeAllListeners('stream')
        this.currentFile.removeAllListeners('iterator')
      }
      const currentTorrent = this.torrents.find((t) => t.current)
      if (currentTorrent) {
        await this.saveTorrent(currentTorrent)
        if (this.destroyed || this._localOpenSeq !== openSeq) return
        const cache = await this.torrentCache.get(currentTorrent.infoHash)
        const seedingLimit = this.effectiveSeedingLimit()
        const canonicalTarget = await realpath(fileInfo.path).catch(() => resolvePath(fileInfo.path))
        const targetNorm = process.platform === 'win32' ? canonicalTarget.toLowerCase() : canonicalTarget
        const torrentBase = currentTorrent.path ? await realpath(currentTorrent.path).catch(() => resolvePath(currentTorrent.path)) : ''
        let pickedBelongsToCurrent = false
        if (torrentBase && Array.isArray(currentTorrent.files)) {
          for (const f of currentTorrent.files) {
            if (!f?.path) continue
            const fp = await realpath(resolvePath(torrentBase, f.path)).catch(() => resolvePath(torrentBase, f.path))
            if ((process.platform === 'win32' ? fp.toLowerCase() : fp) === targetNorm) {
              pickedBelongsToCurrent = true
              break
            }
          }
        }
        if (this.destroyed || this._localOpenSeq !== openSeq) return
        if (pickedBelongsToCurrent || this.keepsFiles(currentTorrent) || (seedingLimit > 1 && (this.torrents.filter(_t => (_t.seeding || _t.staging) && !_t.destroyed)?.length + 1 < seedingLimit))) {
          await this.unloadTorrent(currentTorrent)
          if (cache && (this.keepsFiles(currentTorrent) || !pickedBelongsToCurrent)) this.addTorrent(cache, cache)
        } else {
          currentTorrent._removal = true
          this.torrentCache.delete(currentTorrent.infoHash)
          await this.discardTorrent(currentTorrent)
        }
        this.applySelectionAll()
      }
      if (this.destroyed || this._localOpenSeq !== openSeq) return
      if (this.currentDirectFile) {
        this.currentDirectFile.close('Local file opened')
        this.currentDirectFile = null
      }
      const localFile = new LocalDiskFile(fileInfo)
      const url = await this.localFileServer.expose(localFile)
      if (this.destroyed || this._localOpenSeq !== openSeq) return
      this.currentLocalFile = localFile
      this.currentLocalUrl = url
      this.currentFile = localFile
      this.dispatch('loaded', {})
      this.reportSoon()
      this.dispatch('files', [{
        localFile: true,
        name: localFile.name,
        path: localFile.path,
        size: localFile.size,
        length: localFile.size,
        type: localFile.type,
        url
      }])
    } catch (e) {
      this.dispatchError(e)
    }
  }
}