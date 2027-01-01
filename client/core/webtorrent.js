import WebTorrent from 'webtorrent'
import HTTPTracker from 'http-tracker'
import { hex2bin, arr2hex, text2arr } from 'uint8-util'
import { fileHashFor, getInfoHash, inspectTorrentInput, isUnsafeNetworkUrl, normalizeTorrentInput, stringifyQuery, errorToString, TMP } from '@client/lib/util.js'
import { sleep, videoRx, isValidNumber, fastPrettyBytes } from '@/modules/util.js'
import { isOwnNetworkHost } from '@/modules/linkDownload.js'
import { hasKeyInAddress } from '@/modules/urlSecrets.js'
import { describeEpisodeFiles } from '@/modules/anime/episodeFiles.js'
import { normalizeFileIndexHints, normalizeSeasonalTargetReference, intentFileSelection, servedHintIndexes, servedTargetFileMappings, storedDeliveryIntent, saidOfFilm, isSameWork } from '@/modules/torrentDelivery.js'
import { playableTest } from '@/modules/anime/videoFiles.js'
import { wantedFiles, episodeCompanions, sideFileOwners, deliveredFiles, selectedFiles, wantedProgress, savedFiles, otherFileRows, bringInAnswer, droppedAfterRequest } from '@/modules/torrentSelection.js'
import { withoutRetiredTrackers } from '@/modules/retiredTrackers.js'
import { dangerousTorrentFileIndexes, findDangerousTorrentFiles, formatDangerousFilesMessage, formatSkippedDangerousFilesMessage } from '@/modules/torrentSafety.js'
import UnsafeFileGuardStore from '@client/lib/unsafeFileStore.js'
import { openStreamServer, streamAddress, STREAM_HOST } from '@client/lib/streamServer.js'
import { StreamPacer, paceTorrentUpdates } from '@client/lib/streamPacing.js'
import { LocalDiskFile, LocalFileServer, RemoteHttpFile, VirtualDirectFile, findSiblingSubtitles } from '@client/lib/localFileServer.js'
import { TorBoxClient, torboxWritePlaces } from '@client/lib/torbox.js'
import TorboxKept, { removeKeptFiles } from '@client/lib/torboxKept.js'
import { RelayServerClient } from '@client/lib/relayServer.js'
import { normalizeRelayServerConfig, normalizeRelayServerUrl, plainRelayError, relayRefusalReason } from '@/modules/relayServerConfig.js'
import { normalizeTorrentInfoHash, validateAutoGrabStagePayload } from '@/modules/seasonal/grab/torrentPayload.js'
import { SUPPORTS } from '@/modules/support.js'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { basename, dirname, join, parse as parsePath, resolve as resolvePath, sep as pathSep } from 'node:path'
import { realpath, readdir, lstat } from 'node:fs/promises'
import Cache from '@client/lib/torrentcache.js'
import { CACHE_FOLDER_NAME } from '@client/lib/writePlaces.js'
import { removeTorrentFiles, filesOnDisk, diskPath } from '@client/lib/torrentFiles.js'
import { ownFiles, filesOthersUse } from '@client/lib/heldFiles.js'
import FinishedShelf from '@client/lib/finishedShelf.js'
import DiskProof from '@client/lib/diskProof.js'
import { placeState, readSavedEntry, awayNotice } from '@client/lib/placeState.js'

/** How often a download the app paused for lack of space is looked at again while the app runs. */
export const NO_SPACE_RECHECK_MS = 5 * 60_000
/** How long a download the Download Server could not take now waits before it is asked for again: longer each time, then always the last. */
export const RELAY_RETRY_MS = [30_000, 60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000, 30 * 60_000]
/** At least so long between two of them, however many wait. */
export const RELAY_RETRY_GAP_MS = 5_000
/** A request that failed so never left this computer: the Download Server took on nothing. */
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'])
import Debug from 'debug'
import bencode from 'bencode'
import { TRACKER_ATTEMPT_MS, TRACKER_OUTAGE_COOLDOWN_MS, trackerHealth, trackerKey } from '@/modules/seasonal/grab/trackerHealth.js'
const debug = Debug('torrent:worker')

/** Cache key holding the DHT routing table carried between sessions. */
const DHT_CACHE_KEY = 'dht-nodes.json'
/** Key of the download folders chosen before whose saved entries are not all copied (`savedEntry`). */
const LEFT_FOLDERS_KEY = 'folders-left.json'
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
    ...saidOfFilm(opts),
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

/** The trackers a magnet link or the bytes of a torrent file name. @param {any} torrentID @returns {string[]} */
function trackersIn (torrentID) {
  try {
    if (torrentID instanceof Uint8Array) {
      const { announce, 'announce-list': tiers } = bencode.decode(torrentID)
      return [announce, ...(Array.isArray(tiers) ? tiers.flat() : [])].filter(Boolean).map(cacheText)
    }
    if (typeof torrentID === 'string' && /^magnet:/i.test(torrentID.trim())) return new URL(torrentID.trim()).searchParams.getAll('tr')
  } catch {}
  return []
}

/**
 * Whether it is a link with the viewer's own key in it, or one into their own network, or names a tracker by an address with their key:
 * the Download Server is never told such a one.
 * @param {any} torrentID
 */
function isPrivateLink (torrentID) {
  const link = typeof torrentID === 'string' ? torrentID.trim() : ''
  if (/^https?:\/\//i.test(link)) return isUnsafeNetworkUrl(link) || hasKeyInAddress('', link)
  return trackersIn(torrentID).some((tracker) => hasKeyInAddress('', tracker))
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

/**
 * Whether a saved request (`_savedRequest`) gives way to a new one: the same of the two, saved by an older version, which did not say whether
 * it is for a film, or with other titles of it. The series' episode 1 is not the same as the film in its pack.
 * @param {any} one @param {any} saved the new one
 */
function givesWayTo (one, saved) {
  const isForFilm = saved.stageOpts?.isFilm
  if (isForFilm == null || !isSameWork(one.stageOpts, saved.stageOpts)) return false
  const rest = ({ stageOpts, ...request }) => { const { isFilm, filmTitles, ...wants } = stageOpts || {}; return JSON.stringify([request, wants]) }
  return rest(one) === rest(saved) && JSON.stringify(one) !== JSON.stringify(saved)
}

/**
 * What a request wants, to tell it from another: not who asks for it, or in which run. A film is another want than the series' episode of the
 * same number; its titles are none, nor is that one is for no film, which was not said before.
 * @param {any} stageOpts
 */
function wantsOf (stageOpts) {
  const { seasonalProofSessionId, seasonalProofRunId, unattended, askedByViewer, isFilm, filmTitles, ...wants } = stageOpts || {}
  return { ...wants, ...(isFilm ? { isFilm: true } : {}) }
}

/** Whether the viewer asks for it by themselves, here or on a device of theirs (`askedByViewer`), not the app. @param {any} opts */
const isByViewer = (opts) => opts?.unattended !== true || opts?.askedByViewer === true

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

function serializableDeliveryIntents (torrent) {
  return normalizeStoredDeliveryIntents(torrent?._seasonalDeliveryIntents).map(storedDeliveryIntent)
}

function serializedDroppedFileIndexes (torrent) {
  const raw = torrent?._seasonalDroppedFileIndexes
  const values = raw instanceof Set ? [...raw] : raw
  return stageEpisodes(values)
}

/** The row of a release that waits for the Download Server, or for the viewer. @param {string} infoHash @param {any} about @param {number} [size] */
function waitingRow (infoHash, about, size = 0) {
  return {
    infoHash,
    name: about?.name || infoHash,
    size,
    staging: true,
    relay: true,
    waiting: true,
    priority: 'normal',
    priorityPaused: false,
    numSeeders: 0,
    totalSeeders: 0,
    numLeechers: 0,
    totalLeechers: 0,
    numPeers: 0,
    downloadSpeed: 0,
    uploadSpeed: 0,
    magnetURI: about?.magnetURI || '',
    addedAt: about?.addedAt || 0,
    date: new Date(about?.addedAt || Date.now()).toUTCString(),
    ratio: 0,
    progress: 0,
    episodes: [],
    activePaths: [],
    incompletePaths: [],
    otherFiles: []
  }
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

  setMainAllowlist (allowlist) {
    if (!allowlist || typeof allowlist !== 'object') return
    this._mainAllowlist = {
      roots: Array.isArray(allowlist.roots) ? [...allowlist.roots] : [],
      players: Array.isArray(allowlist.players) ? [...allowlist.players] : []
    }
    this.player = this._resolveAllowedPlayer(this.settings?.playerPath)
    const defaultDir = (SUPPORTS.isAndroid ? this.TMPDIR : TMP) || ''
    const nextPath = this._resolveAllowedDownloadDir(this.settings?.torrentPathNew, defaultDir)
    if (nextPath && nextPath !== this.torrentPath) this._useFolder(nextPath).catch((error) => this.dispatchError(error))
  }

  /**
   * Another download folder is in use from now on. The saved entries come along, so that downloads in the previous folder are never
   * untracked at the next start; each keeps its own `torrent.path` (stored in `downloadPath`).
   * @param {string} nextPath
   */
  async _useFolder (nextPath) {
    const prevPath = this.torrentPath
    const prevCache = this.torrentCache
    const nextCache = new Cache(nextPath)
    this.torrentPath = nextPath
    this.torrentCache = nextCache
    if (this.diskProof) this.diskProof.memory = null
    await this._noteLeft(nextPath, false)
    await this._noteLeft(prevPath, true) // until all of it is copied
    // One after the other: what is still on its way into the previous folder comes along too.
    this._copying = Promise.resolve(this._copying).then(() => this.migrateTorrentCache(prevCache, nextCache))
    if (await this._copying) await this._noteLeft(prevPath, false)
    if (this.torrentCache !== nextCache) return // and another one by now
    for (const t of this.torrents) {
      if (!t.destroyed) {
        t._torrentCache = nextCache
        this.saveTorrent(t).catch(() => {})
      }
    }
    this.finished.saveSoon()
  }

  /** The folder chosen in Settings when it may not be used (now): another one is in use in its place. '' otherwise. */
  _refusedFolder () {
    const asked = typeof this.settings?.torrentPathNew === 'string' ? this.settings.torrentPathNew.trim() : ''
    return asked && !this._isAllowedDownloadDir(asked) ? asked : ''
  }

  /** Where the folders left behind are written down: among the app's own data, as the download folder itself can be out of reach. */
  get _leftStore () {
    return this.torboxKept.store || this.torrentCache
  }

  /** @returns {Promise<string[]>} */
  _leftFolders () {
    this._left ||= this._leftStore.getJSON(LEFT_FOLDERS_KEY).then((saved) => (Array.isArray(saved) ? saved : []).filter((folder) => typeof folder === 'string' && folder))
    return this._left
  }

  /** @param {string} folder @param {boolean} isLeft whether saved entries can still be there that are not in the folder in use */
  async _noteLeft (folder, isLeft) {
    if (!folder) return
    const left = await this._leftFolders()
    const at = left.findIndex((one) => this._normFsPath(one) === this._normFsPath(folder))
    if (isLeft === at >= 0) return
    if (isLeft) left.push(folder)
    else left.splice(at, 1)
    await this._leftStore.set(LEFT_FOLDERS_KEY, left, false).catch(() => {})
  }

  /**
   * A download's saved entry (placeState.js `readSavedEntry`). One that is not in the folder in use is looked for in the folders chosen
   * before whose entries could not all be copied, and comes along once it can. It is 'away' while such a folder, or the one chosen in
   * Settings, cannot be used: only an entry that is in none of them is gone.
   * @param {string} hash
   */
  async savedEntry (hash) {
    const found = await readSavedEntry(this.torrentCache, hash)
    if (found.state !== 'gone') return found
    let isAway = !!this._refusedFolder()
    for (const folder of [...await this._leftFolders()]) {
      const state = this._isAllowedDownloadDir(folder) ? await placeState(join(folder, CACHE_FOLDER_NAME), hash, { roots: [folder] }) : 'away'
      if (state === 'away') isAway = true
      if (state !== 'there') continue
      const isHere = await this.torrentCache.takeOver(new Cache(folder), hash).catch(() => false) || await this.torrentCache.exists(hash)
      if (!isHere) isAway = true
      const taken = await readSavedEntry(this.torrentCache, hash)
      if (taken.state !== 'gone') return taken
    }
    return isAway ? { ...found, state: 'away' } : found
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

  /**
   * Searches the current torrent for subtitle files matching the current video and sends them to the renderer.
   * @param {object} targetFile - File currently being processed.
   */
  async findSubtitleFiles(targetFile) {
    const MAX_TORRENT_SUB_BYTES = 25 * 1024 * 1024
    const TEXT_SUB_RX = /\.(ass|ssa|srt|vtt)$/i
    const currentTorrent = this.torrents.find(torrent => torrent.current)
    if (!currentTorrent?.files) return
    // The very files that come with this episode when it is downloaded.
    const owners = sideFileOwners(currentTorrent.files)
    const target = currentTorrent.files.indexOf(targetFile)
    const subfiles = currentTorrent.files.filter((file, index) =>
      TEXT_SUB_RX.test(file.name) &&
      (Number(file.length ?? file.size) || 0) <= MAX_TORRENT_SUB_BYTES &&
      owners.get(index)?.has(target)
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
   * @param {number} [openSeq] The number a play took when it was asked for (`_localOpenSeq`): 'replaced' is answered, and nothing
   *   is added, when something else was opened or the player closed since.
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

  /** Say, a while after a play began, when nobody or hardly anybody has the release. @param {import('webtorrent').Torrent} torrent */
  watchAvailability (torrent) {
    clearTimeout(torrent._availabilityTimer)
    this.timeouts.delete(torrent._availabilityTimer)
    const timeout = torrent._availabilityTimer = setTimeout(() => {
      this.timeouts.delete(timeout)
      const seeders = torrent?.wires?.filter(wire => wire.isSeeder)?.length
      if (!this.destroyed && !torrent.destroyed && torrent.current && !torrent.progress && !torrent.ready && torrent.numPeers === 0 && this.networking !== 'offline') this.dispatchError('Nobody who has this file is online. Choose another one.')
      else if (!this.destroyed && !torrent.destroyed && torrent.current && !this.wantedDone(torrent) && torrent.progress < .95 && isValidNumber(seeders) && seeders < 5 && isValidNumber(torrent.numPeers) && torrent.numPeers < 25 && this.networking !== 'offline') this.dispatch('info', 'Availability Warning! This release is poorly seeded and likely will have playback issues such as buffering!')
    }, 30_000)
    this.timeouts.add(timeout)
    timeout.unref?.()
  }

  /** What a torrent's saved entry remembers besides its pieces: what it was queued for, what was played or dropped from it, its folder, a pause. */
  savedRecord (torrent) {
    const intents = serializableDeliveryIntents(torrent)
    const dropped = serializedDroppedFileIndexes(torrent)
    const played = stageEpisodes([...(torrent?._playedFileIndexes || [])])
    const broughtIn = stageEpisodes([...(torrent?._broughtInFileIndexes || [])])
    const made = stageEpisodes([...(torrent?._madeFileIndexes || [])])
    return {
      ...(intents.length ? { seasonalDeliveryIntents: intents } : {}),
      ...(dropped.length ? { seasonalDroppedFileIndexes: dropped } : {}),
      ...(played.length ? { playedFileIndexes: played } : {}),
      ...(broughtIn.length ? { broughtInFileIndexes: broughtIn } : {}),
      ...(made.length ? { madeFileIndexes: made } : {}),
      ...(torrent?._lobby ? { lobby: 1 } : {}),
      streamOnly: torrent?._streamOnly ? 1 : 0,
      ...(torrent?._downloadPriority && torrent._downloadPriority !== 'normal' ? { downloadPriority: torrent._downloadPriority } : {}),
      ...(torrent?._userPaused ? { paused: 1 } : {}),
      ...(torrent?._userPaused && torrent?._noSpace ? { noSpace: 1 } : {}),
      ...(torrent?._filesUnchecked ? { filesUnchecked: 1 } : {}),
      ...(torrent?._hasOwnPlaces ? { ownPlaces: 1 } : {}),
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
    const audioRx = /\.(?:m4a|mka|aac|flac|opus|ogg|mp3|ac3|eac3|dts|wav)$/i
    const baseDir = this.folderOf(cache)
    const incompletePaths = []
    for (let i = 0; i < files.length; i++) {
      const f = files[i]
      if (!f?.path || (!videoRx.test(f.path) && !audioRx.test(f.path))) continue
      // One that is whole stays an episode on disk, also when it is no longer wanted.
      if (f.done) continue
      const onDisk = baseDir ? diskPath(baseDir, f.path) : f.path
      if (onDisk && !this.torboxKept.holds(cache.infoHash, onDisk, f.length)) incompletePaths.push(onDisk)
    }
    const addedAt = Number(cache?.cachedAt) || 0
    const stats = { infoHash: cache.infoHash, name: cache.name, folder: baseDir, size: cache.length || 0, progress, magnetURI: cache.magnetURI, addedAt, date: addedAt ? new Date(addedAt).toUTCString() : new Date(Date.now() - 1_000).toUTCString(), incomplete: !done || !verified, incompletePaths, otherFiles: other.rows, ...(other.more ? { otherFilesMore: other.more } : {}), ...(cache.private ? { private: true } : {}) }
    return { stats, done, verified, wantedSize, files, wanted, broughtIn }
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
   * The torrent in the player makes room for something else, or the player is closed: it goes on as a download, loaded again from
   * its saved entry (in server-only mode it is listed as stopped). One with nothing to load again from, as a magnet whose data has
   * not come yet, stays in the engine and only leaves the player: unloaded, it would be in no list any more.
   * @param {import('webtorrent').Torrent} torrent @param {any} cache its saved entry, or null
   */
  async _leavePlayer (torrent, cache) {
    if (!cache && !torrent.destroyed && !torrent._removal) {
      const done = this.wantedDone(torrent)
      torrent.current = false
      torrent.staging = !done
      torrent.seeding = done
      this.bumpTorrent(torrent)
      this.dispatch(done ? 'seeding' : 'staging', torrent.infoHash)
      return
    }
    await this.unloadTorrent(torrent)
    if (!cache) return
    if (!this._relayDisallowsDirectP2p()) {
      this.addTorrent(cache, cache)
      return
    }
    await this._listStopped(cache)
  }

  /**
   * A release that was only played leaves the engine and the disk (Persist Files off): the files it wrote itself (`discardFiles`).
   * The file store's own delete removed whatever stood at each path, through a link too, and left the folders.
   * @param {import('webtorrent').Torrent} torrent @param {{ isForgotten?: boolean }} [o] `isForgotten`: its saved entry goes too
   * @returns {Promise<boolean>} whether the release is still in the lists
   */
  async discardTorrent (torrent, { isForgotten = true } = {}) {
    const files = (torrent.files || []).map(file => ({ path: file.path }))
    const folder = torrent.path
    await this.saveTorrent(torrent)
    if (await this.leavesUnfinished(torrent.infoHash)) return this.keepStopped(torrent.infoHash, torrent)
    if (isForgotten) await this.torrentCache.delete(torrent.infoHash)
    await this.unloadTorrent(torrent)
    return this.discardFiles(torrent.infoHash, folder, files, torrent._madeFileIndexes)
  }

  /**
   * Whether an unfinished video or audio file would stay on disk if the app removed this download by itself: one that is not known to be its
   * own (heldFiles.js `ownFiles`), as with every entry of an older version. Nothing else says that such a file is unfinished, and without
   * the download the Library would take it for an episode.
   * @param {string} hash its saved entry is as it stands now
   */
  async leavesUnfinished (hash) {
    const cache = await this.torrentCache.get(hash)
    if (!cache?.info) return false
    const folder = this.folderOf(cache)
    const { incompletePaths } = (await this.savedStats(cache)).stats
    const there = []
    for (const place of incompletePaths) if ((await lstat(place).catch(() => null))?.isFile()) there.push(place)
    if (!there.length) return false
    const own = new Set((await ownFiles(this, hash, folder, cache.files, cache.madeFileIndexes)).map((file) => diskPath(folder, file.path)))
    return there.some((place) => !own.has(place))
  }

  /** In place of that removal: the download stops, and stays listed with its files. @param {string} hash @param {any} [torrent] when it is loaded @returns {Promise<true>} */
  async keepStopped (hash, torrent = null) {
    this.finished.remove(hash)
    if (torrent) {
      torrent._userPaused = true
      await this.saveTorrent(torrent)
      await this.unloadTorrent(torrent)
    }
    const { stats, done, verified } = await this.savedStats(await this.torrentCache.get(hash))
    this.listCompleted({ ...stats, ...(done ? {} : { paused: true }), missing_pieces: !verified })
    this.dispatch('info', `${stats.name} stays in Downloads, because some of its unfinished files may not be its own. Remove it there to delete them.`)
    return true
  }

  /**
   * Delete what a release that was only played wrote itself (heldFiles.js `ownFiles`), then the folders that leaves empty, by the
   * rules of "Remove from disk" (`removeTorrentFiles`). What was downloaded of it by TorBox or the Download Server is listed again.
   * @param {string} hash @param {string} folder @param {Array<{ path?: string }>} files the release's files, in its own order
   * @param {Iterable<number>} [made] the files it made
   * @returns {Promise<boolean>} whether the release is still in the lists
   */
  async discardFiles (hash, folder, files, made) {
    const { failed } = await removeTorrentFiles(folder, await ownFiles(this, hash, folder, files, made))
    if (failed.length) debug(`Files of ${hash} that could not be deleted: ${failed.join(', ')}`)
    if (this._findTorboxStage(hash)) return true
    const row = await this.torboxRow(hash).catch(() => null)
    if (row) this.listCompleted(row)
    return !!row
  }

  /** Delete files a download wrote whole that are no use now, but for those another download holds. @param {string} hash @param {Array<{ folder: string, path: string }>} written */
  async removeWritten (hash, written) {
    const own = []
    for (const folder of new Set(written.map((file) => file.folder))) {
      const files = written.filter((file) => file.folder === folder)
      own.push(...await ownFiles(this, hash, folder, files, files.keys()))
    }
    return removeKeptFiles(own)
  }

  /**
   * A release that was downloaded for a Watch Together lobby leaves the engine and the disk. One that was there before the lobby picked it, or
   * that the viewer asked for since, stays as it is, whatever the app's lists say of it.
   * @param {string} infoHash
   * @returns {Promise<boolean>} whether it is gone
   */
  async discardLobby (infoHash) {
    const hash = String(infoHash || '').toLowerCase()
    while (this._pendingAdds.get(hash)) await this._pendingAdds.get(hash).catch(() => {})
    const cache = await this.torrentCache.get(hash) || await this.torrentCache.getPending(hash)
    const active = this.torrents.find((torrent) => torrent.infoHash === hash && !torrent.destroyed && !torrent._removal)
    if (this._findTorboxStage(hash) || active?.current || !(active ? active._lobby : cache?.lobby)) return false
    if (active) active._removal = true
    this.finished.remove(hash)
    this.completed = (this.completed || []).filter((row) => row.infoHash !== hash)
    if (active) return !await this.discardTorrent(active)
    if (await this.leavesUnfinished(hash)) return !await this.keepStopped(hash)
    await this.torrentCache.delete(hash)
    return !await this.discardFiles(hash, this.folderOf(cache), cache.files || [], cache.madeFileIndexes)
  }

  /** The viewer asks for a release by themselves: it is no longer only the lobby's. @param {string} hash @param {any} [cache] its saved entry, as read */
  _notForLobby (hash, cache = null) {
    if (cache) delete cache.lobby
    for (const torrent of this.torrents) {
      if (!torrent._lobby || torrent.infoHash !== hash) continue
      torrent._lobby = false
      this.saveTorrent(torrent).catch(() => {})
    }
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
    const relayBlocksP2p = this._relayDisallowsDirectP2p()
    const fetching = torrents.filter(torrent => torrent.staging && !torrent._userPaused && !torrent._pausedByRelayMode && !relayBlocksP2p && !this.wantedDone(torrent))
    const top = Math.max(0, ...fetching.map(tier))
    const watched = this.watchedFile()
    for (const torrent of torrents) {
      torrent._priorityPaused = fetching.includes(torrent) && tier(torrent) < top
      // "Streamed Download": the watched file has the whole connection until it is complete (`selectedFiles`).
      torrent._watchHeld = !!this.settings.torrentStreamedDownload && !!watched && !watched.done && fetching.includes(torrent) && !torrent.files?.includes(watched)
      this.applySelection(torrent, watched)
      try {
        const tracker = torrent.discovery?.tracker
        const stopSwarm = torrent._userPaused || torrent._pausedByRelayMode || relayBlocksP2p
        if (stopSwarm) {
          if (relayBlocksP2p && !torrent._userPaused) torrent._pausedByRelayMode = true
          // Paused by the viewer or server-only download mode: no new connections, drop open wires, and stop tracker announces.
          torrent.pause()
          for (const wire of [...(torrent.wires || [])]) wire.destroy()
          if (relayBlocksP2p && torrent.discovery) {
            // In server-only mode, tear down the entire discovery handle (tracker + DHT + LSD) so nothing announces.
            try { torrent.discovery.destroy() } catch {}
            torrent.discovery = null
            torrent._announcesStopped = true
          } else if (tracker && !torrent._announcesStopped) {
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
          if (!torrent.discovery && typeof torrent._startDiscovery === 'function') {
            torrent._startDiscovery()
          } else {
            // Peers that came by while it was stopped were turned away: ask for them again.
            tracker?.start?.()
            torrent.discovery?._dhtAnnounce?.()
          }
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
      fileHash: (file) => fileHashFor(torrent.infoHash, file.name, file.size ?? file.length),
      localPath: (file) => diskPath(torrent.path || this.torrentPath, file.path)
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
   * A file whose pieces are all checked is complete, wanted or not (a finished episode the viewer stopped), and so is one that
   * came whole from TorBox or the Download Server.
   * Library scanning excludes these so partial stubs never appear as "On disk" or make AutoGrab skip episodes.
   */
  incompleteFilePaths(torrent) {
    if (!torrent || torrent.destroyed || !Array.isArray(torrent.files)) return []
    const baseDir = torrent.path || this.torrentPath || ''
    const audioRx = /\.(?:m4a|mka|aac|flac|opus|ogg|mp3|ac3|eac3|dts|wav)$/i
    const paths = []
    for (let i = 0; i < torrent.files.length; i++) {
      const f = torrent.files[i]
      if (!f?.path || (!videoRx.test(f.path) && !audioRx.test(f.path))) continue
      if (f.done === true || (Number(f.progress) >= 1 && torrent.done === true)) continue
      const onDisk = baseDir ? diskPath(baseDir, f.path) : f.path
      if (onDisk && !this.torboxKept.holds(torrent.infoHash, onDisk, f.length)) paths.push(onDisk)
    }
    return paths
  }

  /** Copy shiro-cache metadata entries when the viewer changes their download folder so prior downloads stay tracked. Of two the newer stays. @returns {Promise<boolean>} whether all of them are there now */
  async migrateTorrentCache (fromCache, toCache) {
    try {
      const [from, to] = await Promise.all([fromCache.cacheFolder, toCache.cacheFolder])
      if (from === to) return true
      let isWhole = true
      for (const entry of await readdir(from, { withFileTypes: true })) {
        const { name } = entry
        if (entry.isDirectory() || name.includes('.tmp.')) continue
        await toCache.takeOver(fromCache, name).catch((e) => debug(`The saved entry ${name} was not copied:`, e?.message || e))
        if (!await toCache.exists(name)) isWhole = false
      }
      return isWhole
    } catch (e) {
      debug('Migrating shiro-cache across folder change failed:', e?.message || e)
      return false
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
          if (!saved.done && this.settings.torrentPersist && !this._relayDisallowsDirectP2p()) {
            missingCount++
            this.addTorrent(torrent, torrent, false, true)
          }
          else if ((files = await placeState(this.folderOf(torrent), torrent.name, { roots: this.downloadRoots() })) === 'there') {
            missingCount++
            const stats = await this._keptInstead(torrent, null, saved) || { ...saved.stats, missing_pieces: !saved.verified }
            this.completed = Array.from(new Map([...(this.completed || []), stats].map(item => [item.infoHash, item])).values())
            this.dispatch('completed', stats)
          } else if (files === 'gone') { // 'away' (its folder cannot be reached): nothing is deleted
            removedCount++
            await this.torrentCache.delete(torrent.infoHash)
          }
        }
        for (const hash of await this.torboxKept.hashes()) {
          if (excludeHashes.has(hash) || torrents.some(torrent => torrent.infoHash === hash) || this._findTorboxStage(hash)) continue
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
        const refusedBefore = this._refusedFolder()
        const serverBefore = JSON.stringify(normalizeRelayServerConfig(this.settings?.relayServer))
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
        // Never in use in this run, so nothing of it can be copied now.
        if (refusedBefore) await this._noteLeft(refusedBefore, true)
        if (nextPath !== this.torrentPath) await this._useFolder(nextPath)
        // "Streamed Download" decides what a played torrent wants, the seeding limit which finished downloads share.
        // When a Download Server runs in server-only mode, stop direct P2P activity on loaded torrents in memory
        // without marking them user-paused on disk, and resume them if the user switches back to Direct downloads.
        const serverOnlyActive = this._relayDisallowsDirectP2p()
        for (const t of [...this.torrents]) {
          if (t.destroyed) continue
          if (serverOnlyActive) {
            if (!t._userPaused) t._pausedByRelayMode = true
            t.pause()
          } else if (t._pausedByRelayMode) {
            // Clear the relay-mode flag even if the viewer also paused this torrent manually so
            // pressing Resume later actually resumes once direct downloads are allowed again.
            t._pausedByRelayMode = false
          }
        }
        this.applySelectionAll()
        this.finished.rebalanceSoon()
        if (JSON.stringify(normalizeRelayServerConfig(this.settings.relayServer)) !== serverBefore) this._hurryRelay()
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
              } else if (entry.remoteSubtitles?.length) {
                ;(async () => {
                  for (const sub of entry.remoteSubtitles) {
                    if (this.destroyed || this.currentFile !== entry.file) return
                    try {
                      const bytes = await sub.load()
                      if (this.destroyed || this.currentFile !== entry.file) return
                      if (bytes?.byteLength) {
                        this.dispatch('subtitleFile', { name: sub.name, data: bytes }, [bytes.buffer])
                      }
                    } catch {}
                  }
                })()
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
          // Playing a file that is not whole yet resumes a paused download: nothing of it would ever come. A whole one plays from the disk as it is.
          if (torrent._userPaused && !found.done) {
            torrent._userPaused = false
            torrent._noSpace = false
          }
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
        const isDirect = !!(data.data?.current?.directShare && this.currentDirectFile && this.currentDirectFile.shareId === data.data.current.shareId)
        const isLocal = !!(data.data?.current?.localFile && this.currentLocalFile && this.currentLocalFile.path === data.data.current.path)
        const found = isRemote
          ? data.data.current
          : (torboxEntry
              ? torboxEntry.file
              : (isDirect
                  ? this.currentDirectFile
                  : (isLocal
                      ? this.currentLocalFile
                      : this.torrents.find(_torrent => _torrent.current)?.files?.find(file => file.path === data.data.current.path))))
        if (!found) return
        this.ipc.removeAllListeners('external-close')
        if (this.playerProcess) {
          this.playerProcess.removeAllListeners('close')
          this.playerProcess.kill()
          this.playerProcess = null
        }
        const rawExternalUrl = data.data.current.externalUrl
        const safeExternalUrl = typeof rawExternalUrl === 'string' && /^https?:\/\//i.test(rawExternalUrl) ? rawExternalUrl : ''
        const targetUrl = isRemote
          ? (safeExternalUrl || data.data.current.url)
          : (torboxEntry ? torboxEntry.url : ((isLocal || isDirect) ? this.currentLocalUrl : ('' + new URL(streamAddress(this.server, found.streamURL)))))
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
          const androidTarget = (isLocal || isDirect || torboxEntry) ? targetUrl.replace(/^http:\/\//i, '') : `${STREAM_HOST}:${this.server.address().port}${found.streamURL}`
          this.dispatch('androidExternal', `intent://${androidTarget}#Intent;type=video/any;scheme=http;end;`)
        }
        break
      } case 'torrent': {
        const hash = data.data && data.data.hash
        const dataID = data.data && data.data.id
        const rawTorrentID = data.data.base64 ? new Uint8Array(Buffer.from(dataID, 'base64')) : dataID
        const relayOnlyLink = this._relayOnlyLink(rawTorrentID)
        const isRelayOnlyHttpUrl = Boolean(relayOnlyLink)
        // Its place among what is opened is that of the click: a slow link never takes the player from something opened since.
        const openSeq = (this._localOpenSeq = (this._localOpenSeq || 0) + 1)
        const isReplaced = () => this.destroyed || this._localOpenSeq !== openSeq
        const torrentID = relayOnlyLink || await normalizeTorrentInput(rawTorrentID).catch((error) => { if (!isReplaced()) throw error })
        if (!torrentID || isReplaced()) break
        const inspected = isRelayOnlyHttpUrl ? { infoHash: '', isPrivate: false, name: '' } : await inspectTorrentInput(torrentID)
        // A feed item without a fingerprint is played with its link in place of one.
        const resolvedHash = normalizeTorrentInfoHash(hash) || inspected.infoHash
        const cache = resolvedHash ? await this.torrentCache.get(resolvedHash) : (isRelayOnlyHttpUrl ? null : await this.torrentCache.get(await getInfoHash(torrentID)))
        // What the play is for (its episode, the server's proven file): the files this torrent is wanted for, so moving on
        // never turns a watched episode into a download of the whole release.
        const asked = { ...data.data.wanted }
        if (asked.lobby) {
          // What the engine had before is not the lobby's.
          const had = cache || await this.torrentCache.getPending(resolvedHash)
          asked.lobby = had ? !!had.lobby : !this.torrents.some((torrent) => torrent.infoHash === resolvedHash && !torrent._lobby)
        } else this._notForLobby(resolvedHash, cache)
        if (await this.tryOpenTorboxStream(torrentID, resolvedHash || cache?.infoHash || '', inspected.isPrivate, cache, asked, { localOnly: isRelayOnlyHttpUrl, openSeq })) {
          break
        }
        if (isReplaced() || await this.tryOpenRelayStream(torrentID, resolvedHash || cache?.infoHash || '', inspected.isPrivate, cache, asked, { openSeq })) {
          break
        }
        if (isReplaced()) break
        if (!cache?.infoHash && data.data.magnet) this.dispatch('info', 'A Magnet Link has been detected and is being processed. Files will be loaded shortly...')
        await this.addTorrent(isRelayOnlyHttpUrl && cache?.info ? cache : torrentID, cache, true, false, undefined, asked?.episodes, asked, openSeq)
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
          // `askedByViewer`: it was picked by a viewer all the same, on a phone connected to this computer.
          const unattended = data.data?.unattended === true
          const askedByViewer = data.data?.askedByViewer === true
          const ofFilm = saidOfFilm(data.data)
          const stageOpts = data.data?.extrasTarget || ofFilm.isFilm != null || fileIndexHints.length || target || hasProofRun || (Number.isFinite(seasonHint) && seasonHint > 0) || unattended || askedByViewer
            ? {
                ...(unattended ? { unattended: true } : {}),
                ...(askedByViewer ? { askedByViewer: true } : {}),
                ...(data.data?.extrasTarget ? { extrasTarget: true, ...(data.data.extrasKind ? { extrasKind: data.data.extrasKind } : {}) } : {}),
                ...ofFilm,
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
          const relayOnlyLink = this._relayOnlyLink(rawTorrentID)
          const isRelayOnlyHttpUrl = Boolean(relayOnlyLink)
          const torrentID = relayOnlyLink || await normalizeTorrentInput(rawTorrentID)
          if (!torrentID) break
          const inspected = isRelayOnlyHttpUrl ? { infoHash: '', isPrivate: false, name: '' } : await inspectTorrentInput(torrentID)
          const expectedInfoHash = normalizeTorrentInfoHash(hash)
          let resolvedHash = expectedInfoHash || inspected.infoHash || (isRelayOnlyHttpUrl ? '' : await getInfoHash(torrentID)) || ''
          if (!resolvedHash && isRelayOnlyHttpUrl) {
            if (this._relayReady() && !isPrivateLink(torrentID)) {
              const remoteMeta = await this.relayServer.clone().inspectSource({ torrentUrl: torrentID }).catch(() => null)
              const remoteHash = normalizeTorrentInfoHash(remoteMeta?.infoHash || remoteMeta?.hash)
              resolvedHash = remoteHash || createHash('sha1').update(torrentID).digest('hex')
            } else {
              resolvedHash = createHash('sha1').update(torrentID).digest('hex')
            }
          }
          const cache = await this.torrentCache.get(resolvedHash || hash)
          if (!(await arrival(resolvedHash || cache?.infoHash || ''))) break // removed again before it was taken in
          const request = [torrentID, resolvedHash || cache?.infoHash || '', inspected.isPrivate, cache, downloadPath, episodes, stageOpts]
          if (!isRelayOnlyHttpUrl && await this.tryStageTorboxDownload(...request)) break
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
          const stats = { infoHash: data.data, name: row.name, folder: row.folder || this.torrentPath, size: row.size, progress: 1, magnetURI: `magnet:?xt=urn:btih:${data.data}`, addedAt: row.addedAt, date: new Date(row.addedAt).toUTCString(), incomplete: false, ...await this.savedOtherFiles(data.data), ...(row.private ? { private: true } : {}) }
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
        this.noteNamed(data.data)
        const blockDirect = this._relayDisallowsDirectP2p()
        for (const hash of data.data) {
          const { entry: cache, pending, state } = await this.savedEntry(hash)
          if (blockDirect && await this._waitAgain(hash)) continue
          if ((!cache || blockDirect) && await this.goOnWithTorbox(hash)) continue
          const kept = cache ? null : await this.torboxRow(hash)
          if (blockDirect && (cache?.info || pending)) {
            await this._listStopped(cache, pending)
            continue
          }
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
        this.noteNamed(data.data)
        await this.finished.restore(data.data)
        debug('Listed finished torrents:', JSON.stringify(data.data))
        break
      } case 'complete_all': {
        this.noteNamed(data.data)
        const stats = await Promise.all(data.data.map(async (hash) => {
          if (this._relayDisallowsDirectP2p() && await this._waitAgain(hash)) return null
          const { entry: cache, pending, state } = await this.savedEntry(hash)
          const saved = cache ? await this.savedStats(cache) : null
          const kept = cache || pending ? await this._keptInstead(cache, pending, saved) : await this.torboxRow(hash)
          if (kept) return kept
          if (!cache) {
            if (pending) return this.pendingRow(pending)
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
          return { ...saved.stats, missing_pieces: !saved.verified, ...(files === 'away' ? { away: true } : {}) }
        }))
        this.completed = Array.from(new Map([...(this.completed || []), ...(stats.filter(Boolean) || [])].map(item => [item.infoHash, item])).values())
        this.dispatch('completedStats', this.completed.reverse())
        await this.listForgotten()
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
            this.dispatch('loaded', {})
            await this._leavePlayer(current, cache)
          } else {
            current._removal = true
            this.dispatch('loaded', {})
            await this.discardTorrent(current)
          }
        } else if (clearedNonTorrent) {
          this.dispatch('loaded', {})
          this.reportSoon()
        } else if (data.data) {
          const cache = await this.torrentCache.get(data.data?.infoHash || (data.data?.hash && data.data?.torrent) || (await getInfoHash(data.data?.torrent || data.data)))
          if (cache?.infoHash) {
            const saved = await this.savedStats(cache)
            const stats = await this._keptInstead(cache, null, saved) || saved.stats
            this.completed = Array.from(new Map([...(this.completed || []), stats].map(item => [item.infoHash, item])).values())
            if (data.data?.hash) {
              const unload = this.torrents.find(torrent => torrent.infoHash === data.data.torrent)
              if (unload) {
                if (this.keepsFiles(unload)) await this.unloadTorrent(unload)
                else await this.discardTorrent(unload, { isForgotten: false })
              }
            }
            this.dispatch('completed', stats)
          }
        }
        this.applySelectionAll()
        break
      } case 'pause': {
        // The torrent stays where it is, paused (`setPaused`). One that is not loaded is already stopped.
        const pauseHash = String(data.data || '').toLowerCase()
        const foundTb = pauseHash ? this._findTorboxStage(pauseHash) : null
        const activeTb = foundTb?.entry || null
        const held = this._relayWaiting.get(pauseHash)
        if (held) {
          held.isPaused = true
          this._relayWaiting.delete(pauseHash)
          // It waits for the Download Server, or is being asked for again right now: what it is for stays written down, for Resume.
          if (activeTb) {
            activeTb.waiting.length = 0
            activeTb.controller.abort(new Error('Paused'))
            this._torboxStages.delete(foundTb.key)
            await Promise.race([activeTb.done, sleep(5_000)])
          }
          await this.torboxKept.waits(pauseHash, 0)
          await this._listAgain(pauseHash)
          this.reportSoon()
          break
        }
        if (activeTb) {
          const stageKey = foundTb.key
          // Stop stalled Download Server / TorBox stages (e.g. AutoGrab dead-swarm watchdog) cleanly:
          // use `keepWrittenOnAbort` (NOT `isClosing`, which is reserved for app shutdown) so early-aborted stages
          // never re-persist into `torbox.json` or emit a ghost `staging` event, while already-completed files are kept.
          const queuedWaiting = activeTb.waiting.splice(0)
          activeTb.keepWrittenOnAbort = true
          activeTb.controller.abort(new Error('Paused'))
          this._torboxStages.delete(stageKey)
          if (activeTb.done) await Promise.race([activeTb.done, sleep(5_000)])
          const keptHash = activeTb.effectiveHash || stageKey
          if (activeTb.currentRequest) {
            await this.torboxKept.answered(keptHash, [this._savedRequest(activeTb.currentRequest, keptHash)]).catch(() => {})
            if (keptHash !== stageKey) {
              await this.torboxKept.answered(stageKey, [this._savedRequest(activeTb.currentRequest, stageKey)]).catch(() => {})
            }
          } else if (!queuedWaiting.length) {
            const pendingReqs = await this.torboxKept.requests(keptHash).catch(() => [])
            if (pendingReqs.length) await this.torboxKept.answered(keptHash, pendingReqs).catch(() => {})
            if (keptHash !== stageKey) {
              const oldReqs = await this.torboxKept.requests(stageKey).catch(() => [])
              if (oldReqs.length) await this.torboxKept.answered(stageKey, oldReqs).catch(() => {})
            }
          }
          if (keptHash !== stageKey) this.dispatch('untrack', stageKey)
          if (queuedWaiting.length) this.dispatch('staging', keptHash)
          else await this._listAgain(keptHash)
          if (queuedWaiting.length && !this.destroyed) {
            for (const req of queuedWaiting) {
              const nextHash = (activeTb.effectiveHash && (req[1] === stageKey || req[1] === pauseHash)) ? activeTb.effectiveHash : (req[1] || keptHash)
              const nextReq = nextHash !== req[1] ? [req[0], nextHash, ...req.slice(2)] : req
              const skipTorbox = Boolean(typeof nextReq[0] === 'string' && /^https?:\/\//i.test(nextReq[0].trim()) && this._relayDisallowsDirectP2p())
              Promise.resolve(skipTorbox ? false : this.tryStageTorboxDownload(...nextReq))
                .then((isTaken) => isTaken || this.tryStageRelayDownload(...nextReq))
                .then((isTaken) => isTaken || this._stageByTorrent(nextReq, nextHash))
                .catch((e) => this.dispatchError(e))
            }
          }
          this.reportSoon()
          break
        }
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
        this._notForLobby(hash)
        if (this._relayWaiting.has(String(hash || '').toLowerCase())) {
          this._hurryRelay(String(hash).toLowerCase())
          break
        }
        if (torrent && !torrent.destroyed) {
          if (this._relayDisallowsDirectP2p()) {
            this.dispatchError('Download server: Turn on regular downloads on error in Settings to resume direct downloads.')
            break
          }
          torrent._userPaused = false
          torrent._pausedByRelayMode = false
          torrent._noSpace = false
          if (torrent.seeding) this.finished.pin(hash)
          if (!(await this.pauseIfNoSpace(torrent))) await this.setPaused(torrent, false)
        } else {
          // Not loaded (past the seeding limit, or the app started without loading its downloads): load it again.
          const { entry: cache, pending, state } = await this.savedEntry(hash)
          if ((!cache || this._relayDisallowsDirectP2p()) && await this.goOnWithTorbox(hash)) break
          if (this._relayDisallowsDirectP2p() && (cache?.info || pending)) {
            // Re-list the refused direct download in Downloads so `resume()` moving it out of `completedTorrents`
            // never makes it vanish for the rest of the session.
            await this._listStopped(cache, pending)
            this.dispatchError('Download server: Turn on regular downloads on error in Settings to resume direct downloads.')
            break
          }
          this.finished.pin(hash)
          this.finished.setPaused(hash, false)
          const kept = cache ? null : await this.torboxRow(hash)
          // It counts as added now, so a seeding limit lets it share.
          if (cache?.info) {
            await this.addTorrent(cache, { ...cache, paused: 0, lobby: 0, cachedAt: Date.now() })
            await this.goOnByTorrent(hash, cache)
          }
          else if (pending) await this.addTorrent(pending.pendingMagnet, { ...pending, paused: 0, lobby: 0, cachedAt: Date.now() })
          else if (kept) this.listCompleted(kept) // there is no torrent to go on with
          else if (!cache && this.orHeld(state) !== 'gone') {
            this.relist(hash)
            if (this.orHeld(state) === 'held') this.dispatchError("This download can't be resumed now: another program is using its files.")
            else this.dispatchError("This download can't be resumed now: its folder can't be reached.")
          } else this.dispatch('untrack', hash)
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
        await this._forgetAsked(hash, torrent.files, dropped)
        // The file itself is dropped, not an episode number read off it: provider numbering may call the first OVA S00E02, and
        // removing "episode 2" would leave the request for target 1 alive to select this exact file again.
        this.applySelectionAll()
        const keep = torrent._wantedFileIndexes instanceof Set
          ? torrent._wantedFileIndexes
          : new Set(torrent.files.map((f, i) => videoRx.test(f.path || f.name || '') && i !== index ? i : -1).filter(i => i >= 0))
        debug(`Dropped file ${index} from ${hash}; ${keep.size} wanted files left`)
        if (!keep.size) {
          torrent._removal = true
          this.finished.remove(hash)
          await this.torrentCache.delete(hash)
          await this.remove(torrent, { destroyStore: false })
          this.dispatch('untrack', hash)
        } else {
          await this.saveTorrent(torrent)
          await this.settle(torrent)
        }
        break
      } case 'drop_paths': {
        // Smart Storage Cleanup deleted one or more episodes from disk inside a multi-file pack.
        // Drop those exact files from wanted selection (and TorBox/Relay kept metadata) so neither
        // WebTorrent piece verification nor FinishedShelf rebalance / resume re-downloads deleted files.
        const hash = typeof data.data?.hash === 'string' ? data.data.hash.trim() : ''
        const rawPaths = Array.isArray(data.data?.paths) ? data.data.paths : []
        const normalizePath = (p) => {
          const s = String(p || '').replace(/\\/g, '/')
          const unc = s.startsWith('//')
          const collapsed = unc ? '//' + s.slice(2).replace(/\/+/g, '/') : s.replace(/\/+/g, '/')
          return collapsed.replace(/\/+$/, '').toLowerCase()
        }
        const dropSet = new Set(rawPaths.map(normalizePath).filter(Boolean))
        if (!hash || !dropSet.size) break
        const hashLower = hash.toLowerCase()
        const pruneResult = await this.torboxKept.prunePaths(hashLower, dropSet).catch(() => 'missing')
        const torrent = this.torrents.find(t => t.infoHash?.toLowerCase() === hashLower)
        if (torrent && !torrent.destroyed && Array.isArray(torrent.files)) {
          const baseDir = torrent.path || this.torrentPath || ''
          const dropped = new Set(serializedDroppedFileIndexes(torrent))
          let matched = 0
          for (let i = 0; i < torrent.files.length; i++) {
            const f = torrent.files[i]
            if (!f || f._destroyed || !f.path) continue
            const onDisk = baseDir ? diskPath(baseDir, f.path) : f.path
            if (onDisk && dropSet.has(normalizePath(onDisk))) {
              dropped.add(i)
              torrent._broughtInFileIndexes?.delete(i)
              matched++
            }
          }
          if (matched > 0) {
            torrent._seasonalDroppedFileIndexes = dropped
            await this._forgetAsked(hash, torrent.files, dropped)
            this.applySelectionAll()
            const keep = torrent._wantedFileIndexes instanceof Set
              ? torrent._wantedFileIndexes
              : new Set(torrent.files.map((f, i) => videoRx.test(f.path || f.name || '') && !dropped.has(i) ? i : -1).filter(i => i >= 0))
            debug(`Dropped ${matched} deleted file(s) from ${hash}; ${keep.size} wanted files left`)
            if (!keep.size) {
              torrent._removal = true
              this.finished.remove(torrent.infoHash)
              await this.torrentCache.delete(torrent.infoHash)
              await this.remove(torrent, { destroyStore: false })
              this.dispatch('untrack', torrent.infoHash)
            } else {
              await this.saveTorrent(torrent)
              await this.settle(torrent)
              this.reportSoon()
            }
            break
          }
        }
        // Shelved (FinishedShelf) or unloaded completed torrent saved in torrentCache:
        // update saved `seasonalDroppedFileIndexes` directly so rebalance / resume never re-downloads deleted files.
        const savedEntry = await this.torrentCache.get(hash).catch(() => null)
        if (savedEntry?.info) {
          const files = savedFiles(savedEntry)
          const baseDir = this.folderOf(savedEntry)
          const dropped = new Set(stageEpisodes(savedEntry.seasonalDroppedFileIndexes))
          const broughtIn = new Set(stageEpisodes(savedEntry.broughtInFileIndexes))
          let matched = 0
          for (let i = 0; i < files.length; i++) {
            const f = files[i]
            if (!f?.path) continue
            const onDisk = baseDir ? diskPath(baseDir, f.path) : f.path
            if (onDisk && dropSet.has(normalizePath(onDisk))) {
              dropped.add(i)
              broughtIn.delete(i)
              matched++
            }
          }
          if (matched > 0) {
            await this._forgetAsked(hash, files, dropped)
            const targetHash = savedEntry.infoHash || hash
            const updatedCache = {
              ...savedEntry,
              seasonalDroppedFileIndexes: [...dropped].sort((a, b) => a - b),
              broughtInFileIndexes: [...broughtIn].sort((a, b) => a - b),
              updatedAt: Date.now()
            }
            const { wanted } = wantedFiles(files, {
              intents: normalizeCachedDeliveryIntents(updatedCache.seasonalDeliveryIntents),
              played: updatedCache.playedFileIndexes,
              dropped: updatedCache.seasonalDroppedFileIndexes,
              streamOnly: !!updatedCache.streamOnly,
              streamedDownload: !!this.settings.torrentStreamedDownload
            })
            if (!wanted.size) {
              await this.torrentCache.delete(targetHash)
              this.finished.remove(targetHash)
              this.completed = (this.completed || []).filter((item) => String(item?.infoHash || '').toLowerCase() !== hashLower)
              this.dispatch('untrack', targetHash)
              this.reportSoon()
            } else {
              await this.torrentCache.set(targetHash, updatedCache)
              const saved = await this.savedStats(updatedCache).catch(() => null)
              if (this.finished.has(targetHash)) {
                const shelfRow = this.finished.get(targetHash)
                if (shelfRow && saved) shelfRow.wantedSize = saved.wantedSize
                this.finished.saveSoon()
                this.reportSoon()
              } else if (saved?.stats) {
                this.listCompleted({ ...saved.stats, missing_pieces: !saved.verified })
              }
            }
            break
          }
        }
        const isStagingTorbox = Boolean(this._findTorboxStage(hashLower))
        if (!isStagingTorbox) {
          if (pruneResult === 'removed') {
            this.completed = (this.completed || []).filter((item) => String(item?.infoHash || '').toLowerCase() !== hashLower)
            this.dispatch('untrack', hash)
          } else if (pruneResult === 'updated') {
            const row = await this.torboxRow(hashLower).catch(() => null)
            if (row) this.listCompleted(row)
            else {
              this.completed = (this.completed || []).filter((item) => String(item?.infoHash || '').toLowerCase() !== hashLower)
              this.dispatch('untrack', hash)
            }
          }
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
        if (data.type === 'bring_file' && this._relayChoices.has(String(hash).toLowerCase())) {
          await this._takeChoice(String(hash).toLowerCase(), index, data.data?.confirmed === true)
          break
        }
        if (data.type === 'bring_file' && this._relayDisallowsDirectP2p()) {
          this.dispatchError('Download server: Turn on regular downloads on error in Settings to resume direct downloads.')
          break
        }
        // Leaving a file out of a download that was stopped does not start it again.
        const torrent = this.torrents.find(t => t.infoHash === hash) || await this.loadListed(hash, { paused: data.type === 'leave_file' })
        if (!torrent || torrent.destroyed || !Array.isArray(torrent.files)) break
        const file = torrent.files[index]
        // The same check a written file passes, on the torrent's name for it and on the path the store made for it.
        const answer = bringInAnswer(file?.path || file?.name || '')
        if (!file || file._destroyed || answer === 'no' || torrent._unsafeFileGuard?.fileIndexes?.includes(index)) break
        // An archive comes only after the viewer was asked and said yes (the Downloads list sends `confirmed`).
        if (data.type === 'bring_file' && answer === 'ask' && data.data?.confirmed !== true) break
        if (!(torrent._broughtInFileIndexes instanceof Set)) torrent._broughtInFileIndexes = new Set()
        const isVideo = playableTest(torrent.files)(file)
        if (data.type === 'bring_file') {
          this._notForLobby(hash)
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
        // Payload: hash string (destroy files) or { hash, destroyStore }. With `lobby` it goes only when it was only a lobby's (`discardLobby`);
        // with `onlyOwn` the app removes it by itself, and only the files the download made are deleted.
        const payload = data.data
        const hash = typeof payload === 'string' ? payload : payload?.hash
        const destroyStore = typeof payload === 'object' && payload != null ? payload.destroyStore !== false : true
        if (!hash) break
        if (payload.lobby) {
          if (!await this.discardLobby(hash)) break
        } else if (await this.untrackOne(hash, destroyStore, payload.onlyOwn === true)) {
          this.applySelectionAll()
          break
        }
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
        const leaving = destroyStore ? new Set(hashes.map((hash) => hash.toLowerCase())) : undefined
        const CONCURRENCY = 16
        for (let i = 0; i < hashes.length; i += CONCURRENCY) {
          await Promise.all(hashes.slice(i, i + CONCURRENCY).map((hash) => this.untrackOne(hash, destroyStore, false, leaving)))
        }
        this.applySelectionAll()
        this.reportSoon()
        this.dispatch('untrack_many', hashes)
        break
      } case 'reannounce': {
        const reannounce = this.torrents.find(torrent => torrent.infoHash === data.data)
        if (!this.destroyed && reannounce && !reannounce.destroyed && !reannounce._userPaused && !reannounce._announcesStopped && !reannounce._pausedByRelayMode && !reannounce.paused && !reannounce._priorityPaused && !this._relayDisallowsDirectP2p()) {
          reannounce.discovery?.tracker?.start()
          this.dispatch('info', `Reannounce successful for ${reannounce.name}`)
        }
        break
      } case 'networking': {
        if (this.networking.match(/offline/i) && !data.data.match(/offline/i)) {
          this.torrents.forEach(torrent => {
            if (!this.destroyed && !torrent.destroyed && !torrent._userPaused && !torrent._announcesStopped && !torrent._pausedByRelayMode && !torrent.paused && !torrent._priorityPaused && !this._relayDisallowsDirectP2p()) {
              torrent.discovery?.tracker?.start()
            }
          })
          this._hurryRelay()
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
            const open = []
            for (const hash of hashes) if (!await this._isKnownPrivate(hash)) open.push(hash)
            result = await this.torbox.checkCached(open)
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
    for (const { magnet, torrentUrl, private: isPrivate = false, downloadPath, episodes, stageOpts } of requests) {
      if (downloadPath) this.stagedInto.add(downloadPath)
      const sourceId = torrentUrl || magnet
      const request = [sourceId, hash, isPrivate, null, downloadPath || undefined, episodes ?? undefined, stageOpts || undefined]
      const skipTorbox = Boolean(torrentUrl && this._relayDisallowsDirectP2p())
      Promise.resolve(skipTorbox ? false : this.tryStageTorboxDownload(...request))
        .then((isTaken) => isTaken || this.tryStageRelayDownload(...request))
        .then((isTaken) => isTaken || this._stageByTorrent(request, hash))
        .catch((e) => this.dispatchError(e))
    }
    return requests.length > 0
  }

  /** The torrent of a release takes over what was still to come of it from TorBox. @param {string} infoHash @param {any} cache */
  async goOnByTorrent (infoHash, cache) {
    const hash = String(infoHash || '').toLowerCase()
    for (const { magnet, private: isPrivate = false, downloadPath, episodes, stageOpts } of await this.torboxKept.requests(hash)) {
      await this._stageByTorrent([magnet, hash, isPrivate, cache, downloadPath || undefined, episodes ?? undefined, stageOpts || undefined], hash)
    }
  }

  /**
   * A download of the finished list that is not in the engine, loaded so that its files can be changed: one waiting its turn to be shared,
   * or one that was stopped ("Stop Sharing", or listed so at start).
   * @param {string} hash @param {{ paused?: boolean }} [o] `paused`: one that was stopped is loaded without starting it
   */
  async loadListed (hash, { paused = false } = {}) {
    if (this.finished.has(hash)) return this.finished.load(hash)
    if (!this.completed?.some(row => row.infoHash === hash)) return null
    const cache = await this.torrentCache.get(hash)
    if (!cache?.info) return null
    await this.addTorrent(cache, paused ? { ...cache, paused: 1 } : cache)
    return this.torrents.find(torrent => torrent.infoHash === hash && !torrent.destroyed) || null
  }

  /** @param {unknown} hashes one of the app's lists */
  noteNamed (hashes) {
    for (const hash of Array.isArray(hashes) ? hashes : []) this._named.add(String(hash).toLowerCase())
  }

  /**
   * What came from TorBox or the Download Server, or is still to come, and is in none of the app's lists: they lost such a row when it was
   * played. Listed again at the start, from the engine's own record. One the viewer removed is not in that either.
   */
  async listForgotten () {
    for (const hash of await this.torboxKept.hashes()) {
      if (this._relayDisallowsDirectP2p() && await this._waitAgain(hash)) continue
      if (this._named.has(hash) || this._findTorboxStage(hash) || this.finished.has(hash) || this.torrents.some((torrent) => torrent.infoHash === hash)) continue
      const row = await this.torboxRow(hash)
      if (row && !this.destroyed) this.listCompleted(row)
    }
  }

  /** @param {any} row a finished download that is not in the engine */
  listCompleted (row) {
    this.completed = Array.from(new Map([...(this.completed || []), row].map(item => [item.infoHash, item])).values())
    this.dispatch('completed', row)
  }

  /**
   * The row of what came from TorBox or the Download Server, when that is all that a torrent of the release was for: one that was asked
   * for first and got nowhere leaves its own entry, which says nothing of the files that are there. Null when the torrent is finished
   * itself, was for more than that, or the files are gone.
   * @param {any} cache the torrent's saved entry @param {any} [pending] that of a magnet whose data never came
   * @param {any} [saved] `savedStats` of `cache`
   */
  async _keptInstead (cache, pending = null, saved = null) {
    const hash = String((cache || pending)?.infoHash || '').toLowerCase()
    if (saved?.done && saved.verified) return null
    return this._keptCovers(hash, saved || { intents: normalizeCachedDeliveryIntents(pending?.seasonalDeliveryIntents) })
  }

  /**
   * @param {string} hash
   * @param {{ files?: any[], wanted?: Iterable<number> | null, broughtIn?: Iterable<number> | null, intents?: any[] }} torrent what it is for:
   *   its wanted files, or while it has no file list what it was asked for
   * @returns {Promise<any>} the row of what is kept of the release, or null
   */
  async _keptCovers (hash, { files, wanted, broughtIn, intents = [] }) {
    const row = await this.torboxRow(hash).catch(() => null)
    if (!row || row.incomplete || row.away) return row?.away && !row.incomplete ? row : null
    if (files?.length && wanted) {
      const plain = (file) => String(file?.path || '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase()
      const there = new Set((await this.torboxKept.toPlay(hash)).videos.map(plain))
      // Wanted for nothing: no video of it matched what was asked for, and the viewer still has to say which one it is.
      return [...wanted].length && [...wanted].every((index) => there.has(plain(files[index]))) && [...(broughtIn || [])].every((index) => files[index]?.done) ? row : null
    }
    for (const intent of intents.length ? intents : [null]) if (!(await this._torboxKeptMatch(hash, intent)).matched) return null
    return row
  }

  /** A download that may not go on by torrent now is listed as stopped. @param {any} cache its saved entry @param {any} [pending] */
  async _listStopped (cache, pending = null) {
    const saved = cache?.info ? await this.savedStats(cache).catch(() => null) : null
    const kept = saved || pending ? await this._keptInstead(saved && cache, pending, saved) : null
    if (kept) this.listCompleted(kept)
    else if (saved) this.listCompleted({ ...saved.stats, paused: true, missing_pieces: !saved.verified })
    else if (pending) this.listCompleted({ ...this.pendingRow(pending), paused: true })
  }

  /**
   * List what came from TorBox or the Download Server. A release has one row: a torrent of it that was for nothing else leaves the
   * engine (its saved entry stays), and one that is for more, or is finished itself, is the row.
   * @param {any} row @param {() => boolean} [isWanted] asked before it is listed: it may have been removed meanwhile
   */
  async _listKept (row, isWanted = () => true) {
    const hash = row.infoHash
    const torrent = this.torrents.find((one) => one.infoHash === hash && !one.destroyed && !one._removal)
    const isOver = torrent && !torrent.current && !row.away && !this.wantedDone(torrent) &&
      await this._keptCovers(hash, { files: torrent.files, wanted: torrent._wantedFileIndexes, broughtIn: torrent._broughtInFileIndexes, intents: normalizeStoredDeliveryIntents(torrent._seasonalDeliveryIntents) })
    if (isOver) {
      await this.saveTorrent(torrent)
      await this.unloadTorrent(torrent)
    } else if (torrent || this.finished.has(hash)) {
      if (!torrent?.current) this.dispatch(torrent?.staging && !torrent._restoringFinished ? 'staging' : 'seeding', hash)
      return this.reportSoon()
    }
    const choice = this._relayChoices.get(hash)
    if (choice) {
      // Another episode of it came, and what one of its videos is still has to be said: that stays the row.
      const there = new Set((await this.torboxKept.toPlay(hash)).videos.map(({ path }) => path))
      choice.kept = new Set(choice.files.flatMap(({ path }, index) => there.has(path) ? [index] : []))
      this.dispatch('staging', hash)
      return this.reportSoon()
    }
    if (isWanted() && !this.destroyed) this.listCompleted(row)
  }

  /** The app moved a finished row to the downloading list, and nothing came of it: back as it was. @param {string} hash */
  relist (hash) {
    const row = this.completed?.find(torrent => torrent.infoHash === hash)
    if (row) this.listCompleted(row)
    else this.reportSoon() // a finished one that is shared is in that report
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
   * @param {boolean} [onlyOwn] the viewer did not ask for these files to be deleted: only what the download made goes (heldFiles.js `ownFiles`)
   * @param {Set<string>} [leaving] the downloads that are deleted together: a file they share is no reason to keep it
   * @returns {Promise<boolean>} whether it stays listed all the same (`leavesUnfinished`)
   */
  async untrackOne (hash, destroyStore, onlyOwn = false, leaving = new Set()) {
    const tbKey = String(hash || '').toLowerCase()
    const seq = ++this._arrivalSeq
    for (const arrival of this._arrivals) if (arrival.hash === tbKey) arrival.isRemoved = true
    if (tbKey && this._arrivals.size) this._removedAt.set(tbKey, seq)
    const removal = this._untrackOne(hash, destroyStore, tbKey, onlyOwn, leaving)
    const entry = { seq, over: null }
    entry.over = removal.catch(() => {}).finally(() => { if (this._removals.get(tbKey) === entry) this._removals.delete(tbKey) })
    this._removals.set(tbKey, entry)
    return removal
  }

  async _untrackOne (hash, destroyStore, tbKey, onlyOwn = false, leaving = new Set()) {
    this._relayWaiting.delete(tbKey)
    this._relayChoices.delete(tbKey)
    this._named.delete(tbKey)
    const foundTb = tbKey ? this._findTorboxStage(tbKey) : null
    const activeTb = foundTb?.entry || null
    if (activeTb) {
      activeTb.controller.abort(new Error('Untracked by user'))
      this._torboxStages.delete(foundTb.key)
      this.reportSoon()
      await Promise.race([activeTb.done, sleep(5_000)]) // until it writes nothing more
    }
    if (onlyOwn && destroyStore) await this.saveTorrent(this.torrents.find((torrent) => torrent.infoHash === hash))
    const isLeft = onlyOwn && destroyStore && await this.leavesUnfinished(hash)
    const takeKeys = [...new Set([tbKey, foundTb?.key, activeTb?.effectiveHash].filter(Boolean))]
    const takenLists = await Promise.all(takeKeys.map((k) => this.torboxKept.take(k)))
    const kept = [...takenLists.flat(), ...(activeTb?.written || [])]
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
      if (isLeft) {
        await this.removeWritten(tbKey, kept)
        return this.keepStopped(hash, active)
      }
      this.finished.remove(active.infoHash)
      await this.torrentCache.delete(active.infoHash)
      await this.unloadTorrent(active)
    } else if (isLeft) {
      await this.removeWritten(tbKey, kept)
      return this.keepStopped(hash)
    } else if (listed) {
      this.finished.remove(hash)
      await this.torrentCache.delete(hash)
      this.completed = (this.completed || []).filter(torrent => torrent.infoHash !== hash)
    }
    if (destroyStore && (active || listed || kept.length)) {
      const users = new Set()
      let isUnknown = false
      /** Without the files another download uses: those stay, and the viewer is told. */
      const unused = async (folder, files) => {
        if (!files?.length) return files
        const answer = await filesOthersUse(this, tbKey, folder, files, leaving)
        if (!answer) isUnknown = true
        for (const name of answer?.users || []) users.add(name)
        return answer?.free || []
      }
      let keptOwn = kept
      if (!onlyOwn) {
        keptOwn = []
        for (const place of new Set(kept.map((file) => file.folder))) keptOwn.push(...await unused(place, kept.filter((file) => file.folder === place)))
      }
      const own = onlyOwn ? await ownFiles(this, tbKey, folder, files || [], active?._madeFileIndexes || cache?.madeFileIndexes) : active || listed ? await unused(folder, files) : files
      const failed = [...(active || listed ? (await removeTorrentFiles(folder, own)).failed : []), ...await (onlyOwn ? this.removeWritten(tbKey, kept) : removeKeptFiles(keptOwn))]
      if (users.size) this.dispatch('info', `Some files of ${name || row?.name || 'this download'} stay on disk, because they also belong to ${[...users].join(', ')}. Delete the files of that download too if you don't need them.`)
      if (!onlyOwn && listed && !files?.length && !kept.length && row?.progress !== 0) this.dispatchError(`Some files of ${name || row?.name || 'this download'} could not be deleted: it is not known which ones they are. Delete them from the download folder.`)
      if (failed.length || isUnknown) this.dispatchError(`Some files of ${name || row?.name || 'this download'} could not be deleted. Close anything that has them open, then delete them from the download folder.`)
    }
    return false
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

  /** @param {{ isReplaced?: boolean }} [o] `isReplaced`: another file from the disk is opened in its place, and is the one to open again after a reload */
  _clearLocalOrDirectFile ({ isReplaced = false } = {}) {
    if (this.currentDirectFile) {
      this.currentDirectFile.close('Direct stream replaced')
      this.currentDirectFile = null
    }
    this.currentLocalFile = null
    this.currentTorboxFiles = null
    this.currentTorboxMeta = null
    this.currentLocalUrl = ''
    this.localFileServer.clear()
    if (!isReplaced) globalThis.clearActiveLocalFile?.()
  }

  /**
   * Whether a Download Server is enabled and configured.
   */
  _relayReady () {
    const cfg = normalizeRelayServerConfig(this.settings?.relayServer)
    return Boolean(cfg.enabled && this.relayServer?.isConfigured?.())
  }

  /**
   * Whether anything known of a release says that it is private: a bare fingerprint, as the Downloads list plays one by, does not.
   * TorBox and the Download Server are never told such a one.
   * @param {string} infoHash @param {any} [cache] its saved entry, when it is already read
   */
  async _isKnownPrivate (infoHash, cache = null) {
    const hash = String(infoHash || '').toLowerCase()
    if (!hash) return false
    const isIt = (one) => !!one?.private && String(one.infoHash || '').toLowerCase() === hash
    if (cache?.private || this.finished.get(hash)?.private || this.torrents.some(isIt) || this.completed?.some(isIt)) return true
    return !cache?.info && !!(await this.torrentCache.get(hash))?.private
  }

  /**
   * Whether failed/unsupported relay requests are allowed to fall back to local P2P WebTorrent.
   */
  _relayFallbackP2p () {
    return normalizeRelayServerConfig(this.settings?.relayServer).fallbackP2p === true
  }

  /**
   * Whether the viewer enabled Download Server with regular-download fallback off and entered
   * an unreadable or incomplete server address/pass (so direct P2P must be blocked instead of silently used).
   */
  _relayBlocksDirect () {
    const raw = this.settings?.relayServer
    if (!raw || typeof raw !== 'object' || !raw.enabled) return false
    if (this._relayFallbackP2p()) return false
    return Boolean(raw.hasRawInput || String(raw.url || '').trim() || String(raw.token || '').trim())
  }

  /**
   * Whether direct P2P torrent activity is disallowed because Download Server is active with fallback off.
   */
  _relayDisallowsDirectP2p () {
    return (this._relayReady() || this._relayBlocksDirect()) && !this._relayFallbackP2p()
  }

  /**
   * In server-only mode a link to a torrent file is not opened here: the Download Server gets the link itself. '' for anything else.
   * One into the viewer's own network is refused, as it is where links are opened here.
   * @param {any} torrentID
   */
  _relayOnlyLink (torrentID) {
    const link = typeof torrentID === 'string' ? torrentID.trim() : ''
    if (!/^https?:\/\//i.test(link) || !this._relayDisallowsDirectP2p()) return ''
    if (isUnsafeNetworkUrl(link)) throw new Error('Refused torrent URL targeting a private or invalid host')
    return link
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
    if (typeof torrentID === 'string' && /^https?:\/\//i.test(torrentID.trim())) {
      return { torrentUrl: torrentID.trim() }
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
   * @returns {{ all: boolean, files: string[] | undefined } | { isNone: true } | null} null: nothing can be said of it (no list, one video); `isNone`:
   *   several videos, and none of them is what was asked for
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
    if (!videos.size) return selection.wholePackFallback && !intent.fileIndexHints?.length ? { isNone: true } : null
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
  async tryOpenRelayStream (torrentID, infoHash, isPrivate, cache, asked, opts = {}) {
    if (this.destroyed) return false
    const ready = this._relayReady()
    if (!ready && !this._relayBlocksDirect()) return false
    const hash = String(infoHash || '').toLowerCase()
    const targetFileHash = typeof asked?.fileHash === 'string' && asked.fileHash.trim() ? asked.fileHash.trim() : null
    if (hash && await this._hasLocalCopy(hash, cache, playRequest(asked?.episodes, asked), targetFileHash)) return false
    const isKnownPrivate = isPrivate || isPrivateLink(torrentID) || await this._isKnownPrivate(hash, cache)
    if (opts?.openSeq != null && this._localOpenSeq !== opts.openSeq) return true
    if (!ready) {
      this.dispatchError('Download server: Check your download server address and access pass in Settings.')
      return true
    }

    if (isKnownPrivate) {
      if (this._relayFallbackP2p()) return false
      this.dispatchError('Download server: Private releases are not supported with this pass. Turn on regular downloads on error in Settings to get them directly.')
      return true
    }

    const relay = this.relayServer.clone()
    const openSeq = opts?.openSeq ?? (this._localOpenSeq = (this._localOpenSeq || 0) + 1)
    const ac = new AbortController()
    const isStale = () => this.destroyed || this._localOpenSeq !== openSeq
    const pollStale = setInterval(() => { if (isStale()) ac.abort(new Error('Replaced')) }, 400)
    pollStale.unref?.()
    let infoNoticeTimer = null

    try {
      const source = this._relaySourcePayload(torrentID, hash)
      if (!source.magnet && !source.torrentBase64 && !source.torrentUrl) return false

      const intent = playRequest(asked?.episodes, asked)
      let selectedFiles
      if (intent || targetFileHash) {
        let candidateFiles = this._relayLocalTorrentFiles(torrentID)
        if (!candidateFiles.length && hash) {
          const keptInfo = await this.torboxKept.toPlay(hash).catch(() => null)
          if (keptInfo?.all?.length) candidateFiles = keptInfo.all
        }
        if (!candidateFiles.length) {
          const inspected = await relay.inspectSource({ ...source, signal: ac.signal }).catch(() => null)
          if (inspected?.files?.length) candidateFiles = inspected.files
        }
        if (intent) {
          const packSel = candidateFiles.length > 1 ? this._relayPackSelection(candidateFiles, intent) : null
          if (packSel?.isNone && hash) {
            if (isStale()) return true
            this._offerChoice(hash, [torrentID, hash, isPrivate, cache, undefined, asked?.episodes, undefined], { about: { name: nameFor(torrentID) || cache?.name || hash, magnetURI: magnetFor(torrentID, hash), addedAt: Date.now() }, files: candidateFiles })
            this.dispatchError('Shiro could not tell which video of this release you asked for. Find it in Downloads and choose "Download this file too".')
            return true
          }
          if (packSel && !packSel.isNone) {
            selectedFiles = packSel.all ? undefined : packSel.files
          } else if (intent.fileIndexHints?.length) {
            const hintPaths = intent.fileIndexHints.map((h) => String(h.path || '').replace(/^\/+/, '')).filter(Boolean)
            if (hintPaths.length) selectedFiles = hintPaths
          }
        } else if (targetFileHash && candidateFiles.length > 1 && hash) {
          const unsafeIndexes = new Set(dangerousTorrentFileIndexes(candidateFiles))
          const normalized = candidateFiles.map((f) => ({
            name: f.name || basename(f.path || f.rel || ''),
            path: f.path || f.rel || f.name || '',
            length: Math.max(0, Number(f.size ?? f.length) || 0)
          }))
          const hitIdx = normalized.findIndex((f, idx) => !unsafeIndexes.has(idx) && fileHashFor(hash, f.name, f.length) === targetFileHash)
          if (hitIdx >= 0) {
            const companions = episodeCompanions(normalized, new Set([hitIdx]))
            const chosen = new Set([hitIdx, ...[...companions].filter((idx) => !unsafeIndexes.has(idx))])
            if (chosen.size < candidateFiles.length) {
              const relPaths = [...chosen]
                .sort((a, b) => a - b)
                .map((idx) => String(candidateFiles[idx].rel || candidateFiles[idx].path || '').replace(/^\/+/, ''))
                .filter(Boolean)
              if (relPaths.length) selectedFiles = relPaths
            }
          }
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
          const isPlayable = playableTest(fl)
          const safeVideos = fl.filter((f, idx) => !unsafe.has(idx) && isPlayable(f))
          const readyVideos = safeVideos.filter((f) => f.ready)
          if (!readyVideos.length) return false
          if (selectedFiles?.length) return fl.every((f) => f.ready)
          const safeSubs = fl.filter((f, idx) => !unsafe.has(idx) && /\.(ass|ssa|srt|vtt)$/i.test(f.path || f.name || ''))
          if (!intent) return j?.state === 'ready' || (readyVideos.length >= safeVideos.length && safeSubs.every((f) => f.ready))
          const mapped = fl.map((f) => ({ name: f.name, path: f.path, length: f.size }))
          const sel = wantedFiles(mapped, { intents: [intent] })
          if (sel.wanted.size > 0) {
            const companions = episodeCompanions(mapped, sel.wanted)
            const needed = new Set([...sel.wanted, ...companions])
            return [...needed].every((idx) => unsafe.has(idx) || fl[idx]?.ready)
          }
          return j?.state === 'ready' || (readyVideos.length >= safeVideos.length && safeSubs.every((f) => f.ready))
        }
      })
      if (isStale()) return true

      const unsafeIndexes = new Set(dangerousTorrentFileIndexes(job.files || []))
      const MAX_REMOTE_SUB_BYTES = 25 * 1024 * 1024
      const TEXT_SUB_RX = /\.(ass|ssa|srt|vtt)$/i
      const isPlayable = playableTest(job.files)
      const owners = sideFileOwners(job.files)
      const videoEntries = (job.files || [])
        .map((f, index) => ({ f, index }))
        .filter(({ f, index }) => !unsafeIndexes.has(index) && f.ready && isPlayable(f))
      if (!videoEntries.length) {
        if (this._relayFallbackP2p()) return false
        this.dispatchError('Download server: The server finished, but no playable video file was found.')
        return true
      }
      const subEntries = (job.files || [])
        .map((f, index) => ({ f, index }))
        .filter(({ f, index }) => !unsafeIndexes.has(index) && f.ready && TEXT_SUB_RX.test(f.path || f.name || '') && (Number(f.size) || 0) <= MAX_REMOTE_SUB_BYTES)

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
          await this._leavePlayer(currentTorrent, prevCache)
        } else {
          currentTorrent._removal = true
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
        const matchedSubs = subEntries
          .filter(({ index }) => owners.get(index)?.has(videoEntries[i].index))
          .map(({ f }) => ({
            name: f.name || basename(f.path || ''),
            load: async () => {
              const dlUrl = relay.fileDownloadUrl(job, f)
              if (!dlUrl) return null
              const res = await relay.fetch(dlUrl, {
                method: 'GET',
                maxBytes: MAX_REMOTE_SUB_BYTES,
                signal: AbortSignal.timeout(20_000)
              })
              if (!res?.ok) return null
              const contentLen = Number(res.headers?.get?.('content-length') || 0)
              if (Number.isFinite(contentLen) && contentLen > MAX_REMOTE_SUB_BYTES) {
                try { await res.body?.cancel?.() } catch {}
                return null
              }
              if (res.body && typeof res.body.getReader === 'function') {
                const reader = res.body.getReader()
                const chunks = []
                let total = 0
                while (true) {
                  const { done, value } = await reader.read()
                  if (done) break
                  if (!value?.byteLength) continue
                  total += value.byteLength
                  if (total > MAX_REMOTE_SUB_BYTES) {
                    try { await reader.cancel() } catch {}
                    return null
                  }
                  chunks.push(value)
                }
                const out = new Uint8Array(total)
                let offset = 0
                for (const chunk of chunks) {
                  out.set(chunk, offset)
                  offset += chunk.byteLength
                }
                return out
              }
              const buf = new Uint8Array(await res.arrayBuffer())
              return buf.byteLength <= MAX_REMOTE_SUB_BYTES ? buf : null
            }
          }))
        fileMap.set(path, { file: rf, url, remoteSubtitles: matchedSubs })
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

  /** Serialize the async check-then-set entry phase per hash so concurrent stage callers cannot overwrite `_torboxStages`. */
  async _withStageEntryLock (hash, fn) {
    if (!this._stageEntryLocks) this._stageEntryLocks = new Map()
    const prev = this._stageEntryLocks.get(hash) || Promise.resolve()
    let release
    const next = new Promise((resolve) => { release = resolve })
    const tail = prev.then(() => next)
    this._stageEntryLocks.set(hash, tail)
    await prev
    try {
      return await fn()
    } finally {
      release()
      if (this._stageEntryLocks.get(hash) === tail) this._stageEntryLocks.delete(hash)
    }
  }

  /**
   * Whether more of a release is for its torrent to bring: it is in the engine, in the same folder, and would write into the same files. A
   * piece can hold the end of one episode and the start of the next, and a file that somebody else makes meanwhile stops the torrent.
   * Not in server-only mode: the engine writes nothing then.
   * @param {string} hash @param {string | undefined} downloadPath @param {any} intent
   */
  _isTorrentsToBring (hash, downloadPath, intent) {
    if (this._relayDisallowsDirectP2p()) return false
    if (this._pendingAdds.has(hash)) return true
    const torrent = this.torrents.find((one) => !one.destroyed && !one._removal && (one.infoHash || one._pendingInfoHash) === hash)
    if (!torrent) return false
    const folder = this._resolveAllowedDownloadDir(downloadPath || this.settings.torrentPathNew, this.torrentPath)
    if (torrent.path && folder && this._normFsPath(torrent.path) !== this._normFsPath(folder)) return false
    const { files, pieceLength } = torrent
    if (!files?.length || !pieceLength || !(torrent._wantedFileIndexes instanceof Set)) return true // not known yet
    const asked = deliveredFiles(files, wantedFiles(files, { intents: intent ? [intent] : [] }).wanted)
    const own = deliveredFiles(files, torrent._wantedFileIndexes, { broughtIn: torrent._broughtInFileIndexes })
    const first = (index) => Math.floor(files[index].offset / pieceLength)
    const last = (index) => Math.floor((files[index].offset + Math.max(1, files[index].length) - 1) / pieceLength)
    return !asked.size || [...asked].some((a) => [...own].some((b) => first(a) <= last(b) && first(b) <= last(a)))
  }

  /** Look up an active TorBox / Download Server stage by either its initial map key or its resolved `effectiveHash`. */
  _findTorboxStage (hash) {
    const key = String(hash || '').toLowerCase()
    if (!key) return null
    const direct = this._torboxStages.get(key)
    if (direct) return { key, entry: direct }
    for (const [k, entry] of this._torboxStages.entries()) {
      if (entry?.effectiveHash === key) return { key: k, entry }
    }
    return null
  }

  /**
   * Download via configured Download Server
   * instead of local P2P transfers. Uses server-side fetching + parallel HTTP Range download
   * to disk with full safety, no-overwrite, `torboxKept`, and seasonal disk proof support.
   */
  async tryStageRelayDownload (torrentID, infoHash, isPrivate, cache, downloadPath, episodes, stageOpts) {
    if (this.destroyed || !infoHash) return false
    const hash = String(infoHash).toLowerCase()
    const request = [torrentID, infoHash, isPrivate, cache, downloadPath, episodes, stageOpts]
    const asked = JSON.stringify([downloadPath || '', episodes ?? null, wantsOf(stageOpts)])
    const again = this._relayWaiting.get(hash)?.isTrying ? this._relayWaiting.get(hash) : null // asked for again by itself
    const entry = await this._withStageEntryLock(hash, async () => {
      if (this.destroyed) return { result: false }
      const running = this._findTorboxStage(hash)?.entry || null
      if (running) {
        if (!running.asked.has(asked)) {
          running.asked.add(asked)
          running.waiting.push(request)
          running.show?.()
          const askHash = running.effectiveHash || hash
          await this._keepAsked(askHash, running.about, this._savedRequest(request, askHash))
        }
        return { result: true }
      }
      await this._closeChoice(hash, request)
      const intent = seasonalDeliveryIntent(episodes, stageOpts)
      const keptAlready = await this._torboxKeptMatch(hash, intent)
      if (keptAlready.matched) {
        await this._recordKeptSeasonalProof(hash, keptAlready, intent, stageOpts)
        await this.torboxKept.answered(hash, [this._savedRequest(request, hash)]).catch(() => {})
        const row = await this.torboxRow(hash).catch(() => null)
        if (row) await this._listKept(row)
        this.reportSoon()
        return { result: true }
      }
      if (this._isTorrentsToBring(hash, downloadPath, intent)) return { result: false }
      const ready = this._relayReady()
      if (!ready) {
        if (this._relayBlocksDirect() && !(await this._hasLocalCopy(hash, cache, intent))) {
          // Keep persisted `torbox.json` queue entries intact when settings are temporarily incomplete (R9),
          // surfacing the row as paused so fixing the address/access pass lets the viewer resume cleanly.
          const row = await this.torboxRow(hash).catch(() => null)
          if (row) await this._listKept({ ...row, paused: true })
          this.dispatchError('Download server: Check your download server address and access pass in Settings.')
          return { result: true }
        }
        return { result: false }
      }
      if (isPrivate || isPrivateLink(torrentID)) {
        if (this._relayFallbackP2p()) return { result: false }
        await this._refusePrivateStage(hash, request)
        return { result: true }
      }
      const held = this._relayWaiting.get(hash)
      if (again && held !== again) return { result: true } // paused or removed meanwhile
      if (held && !again && !held.isTrying) {
        const saved = this._savedRequest(request, hash)
        held.requests = held.requests.filter((one) => !givesWayTo(this._savedRequest(one, hash), saved))
        const isNew = !held.requests.some((one) => JSON.stringify(this._savedRequest(one, hash)) === JSON.stringify(saved))
        if (!isByViewer(stageOpts)) {
          // What the app asks for by itself waits its turn with the rest.
          if (isNew) {
            held.requests.push(request)
            await this._keepAsked(hash, held.about, saved)
          }
          this.dispatch('staging', hash)
          return { result: true }
        }
        this._relayWaiting.delete(hash)
      }
      const stageEntry = { relay: true, again, isAccepted: false, unsureAt: again?.unsureAt || '', tries: again?.tries || 0, currentRequest: request, controller: new AbortController(), stats: null, asked: new Set([asked]), waiting: [], written: [], done: null, isClosing: false, show: null, about: { name: hash, magnetURI: `magnet:?xt=urn:btih:${hash}`, addedAt: Date.now() } }
      stageEntry.reached = new Promise((resolve) => { stageEntry.onReached = resolve })
      if (held && !again && !held.isTrying) {
        for (const [, , , , path, eps, opts] of held.requests) {
          const key = JSON.stringify([path || '', eps ?? null, wantsOf(opts)])
          if (stageEntry.asked.has(key)) continue
          stageEntry.asked.add(key)
          stageEntry.waiting.push([torrentID, hash, isPrivate, cache, path, eps, opts])
        }
      }
      this._torboxStages.set(hash, stageEntry)
      return { stageEntry }
    })
    if (!entry.stageEntry) return entry.result
    const { stageEntry } = entry
    let isTaken = false
    try {
      isTaken = await this._startRelayStage(stageEntry, hash, request)
    } finally {
      if (!isTaken) this._endTorboxStage(hash, stageEntry)
    }
    return isTaken
  }

  /** The Download Server takes no private release, and nothing else may fetch it: said, and not asked again at the next start. */
  async _refusePrivateStage (hash, request) {
    await this.torboxKept.answered(hash, [this._savedRequest(request, hash)]).catch(() => {})
    this._tellRefused(hash, request, 'Private releases are not supported')
    await this._listAgain(hash, request[3])
    this.dispatchError('Download server: Private releases are not supported with this pass. Turn on regular downloads on error in Settings to get them directly.')
  }

  /**
   * The app is told which download was turned down for good, and why: AutoGrab would pick the same release again at its next check.
   * @param {string} hash as it was asked for by @param {any[]} request @param {unknown} error
   */
  _tellRefused (hash, [, , , , , episodes, stageOpts], error) {
    const target = normalizeSeasonalTargetReference(stageOpts)
    this.dispatch('refused', {
      infoHash: hash,
      reason: relayRefusalReason(error),
      message: plainRelayError(error),
      episodes: stageEpisodes(episodes),
      targetMediaId: target?.targetMediaId ?? null,
      targetEpisode: target?.targetEpisode ?? null,
      unattended: stageOpts?.unattended === true
    })
  }

  /**
   * The Download Server could not take a download for a passing reason (it does not answer, it is busy): it is asked for again by itself,
   * after a while that grows with each try (`RELAY_RETRY_MS`), one download at a time however many wait, and also after a restart. Until then
   * it is listed as waiting. Pausing or removing it ends that.
   * @param {string} hash @param {any[]} requests @param {{ about: any, size?: number, tries: number, noAnswer?: boolean, unsureAt?: string }} of
   */
  async _waitForRelay (hash, requests, { about, size = 0, tries, noAnswer = false, unsureAt = '' }) {
    this._relayWaiting.set(hash, { requests, about, size, tries, noAnswer, unsureAt, dueAt: Date.now() + this.relayRetryMs[Math.min(tries, this.relayRetryMs.length) - 1], isTrying: false })
    this._planRelay()
    await this.torboxKept.waits(hash, tries, unsureAt).catch(() => {})
  }

  /** What was waiting for the Download Server when the app was closed waits on. @param {string} infoHash @returns {Promise<boolean>} whether it was */
  async _waitAgain (infoHash) {
    const hash = String(infoHash || '').toLowerCase()
    if (this._relayWaiting.has(hash)) return true
    const saved = await this.torboxKept.waiting(hash).catch(() => null)
    if (!saved || this._findTorboxStage(hash) || this.destroyed) return false
    const { requests, waits: tries, unsureAt, jobs: _jobs, ...about } = saved
    for (const { downloadPath } of requests) if (downloadPath) this.stagedInto.add(downloadPath)
    this._relayWaiting.set(hash, {
      requests: requests.map(({ magnet, torrentUrl, private: isPrivate = false, downloadPath, episodes, stageOpts }) => [torrentUrl || magnet, hash, isPrivate, null, downloadPath || undefined, episodes ?? undefined, stageOpts || undefined]),
      about,
      size: 0,
      tries,
      unsureAt,
      dueAt: Date.now(),
      isTrying: false
    })
    this.dispatch('staging', hash)
    this.reportSoon()
    this._planRelay()
    return true
  }

  /** Something changed that can make the server take it: what waits is asked for now, one after another. @param {string} [only] one of them */
  _hurryRelay (only) {
    for (const [hash, one] of this._relayWaiting) if (!only || hash === only) one.dueAt = 0
    this._planRelay()
  }

  /** The server answers again: what waited for that is next. One it did answer about, or took on in vain, keeps its own time. */
  _relayAnswers () {
    for (const one of this._relayWaiting.values()) if (one.noAnswer) one.dueAt = 0
    this._planRelay()
  }

  /**
   * It goes on by torrent, which can wait for good for somebody who has it. Waited for is only that the engine has it, so that nothing else is
   * held up and Pause and Remove always find it.
   * @param {any[]} request @param {string} hash @param {{ isByTorrent?: boolean } | null} held its place among those that wait for the Download Server
   */
  async _goByTorrent (request, hash, held) {
    if (held) held.isByTorrent = true
    let isOver = false
    this._stageByTorrent(request, hash).catch((error) => this.dispatchError(error)).finally(() => { isOver = true })
    while (!isOver && !this.destroyed && !this.torrents.some((torrent) => torrent.infoHash === hash && torrent._isBeingAdded != null)) await sleep(20)
  }

  /**
   * What the Download Server took on for a request at an earlier try, to go on with. Each new one counts against the access pass, so one is
   * added by itself only when the server surely has none, or the pass has no limit.
   * @param {any} relay @param {string} hash @param {string} what @param {any} stageEntry @param {AbortSignal} signal
   * @returns {Promise<{ job: any, selectedFiles?: string[] } | null>} null: a new one can be added
   */
  async _jobOnServer (relay, hash, what, stageEntry, signal) {
    const known = await this.torboxKept.jobOf(hash, what)
    const isKnown = !!known && known.server === String(relay.url || '')
    if (isKnown) {
      const { ok, job, status, code, error, transient } = await relay.getJobStatus(known.shareToken, { signal })
      if (ok && !['capped', 'error', 'missing'].includes(String(job.state || '').toLowerCase())) return { job: { ...job, shareToken: known.shareToken }, selectedFiles: known.selectedFiles }
      if (!ok && status !== 404 && status !== 410) throw Object.assign(new Error(status === 403 ? 'This access pass is expired or no longer active.' : error), { status, code, transient })
    }
    if (!stageEntry.again) return null // asked for by the viewer, or for the first time
    const pass = await relay.testPass({ signal })
    if (!pass.ok) throw Object.assign(new Error(pass.error), { status: pass.status, code: pass.code, transient: pass.transient })
    const isUnsure = !!stageEntry.unsureAt && stageEntry.unsureAt === String(relay.url || '')
    if (pass.maxJobs && (isKnown || isUnsure)) {
      throw Object.assign(new Error(`The download server ${isKnown ? 'no longer has this download' : 'did not say whether it took this download'}. Resume it to ask again.`), { isForViewer: true })
    }
    stageEntry.isPassSeen = true
    return null
  }

  _planRelay () {
    clearTimeout(this._relayTimer)
    if (this.destroyed || this._destroying || this._isAskingRelay || !this._relayWaiting.size) return
    const dueAt = Math.max(Math.min(...[...this._relayWaiting.values()].map((one) => one.dueAt)), (this._relayAskedAt || 0) + this.relayRetryGapMs)
    this._relayTimer = setTimeout(() => {
      this._isAskingRelay = true
      this._askRelayAgain().catch((error) => debug('Asking the Download Server again failed', error)).finally(() => {
        this._isAskingRelay = false
        this._relayAskedAt = Date.now()
        this._planRelay()
      })
    }, Math.max(0, dueAt - Date.now()))
    this._relayTimer.unref?.()
  }

  /** Ask for the one that waited longest past its time. Ends when the server took it, or did not. */
  async _askRelayAgain () {
    const [hash, one] = [...this._relayWaiting].sort((a, b) => a[1].dueAt - b[1].dueAt)[0]
    // Nothing can be asked without an address and a pass: a change of them asks at once (`_hurryRelay`).
    if (this.networking === 'offline' || (!this._relayReady() && this._relayBlocksDirect())) {
      one.dueAt = Date.now() + this.relayRetryMs.at(-1)
      return
    }
    const isStill = () => !this.destroyed && !this._destroying && this._relayWaiting.get(hash) === one
    one.isTrying = true
    try {
      const cache = await this.torrentCache.get(hash)
      for (const [id, , isPrivate, , ...wanted] of one.requests) {
        if (!isStill()) return
        const request = [id, hash, isPrivate, cache, ...wanted]
        // The viewer can have allowed regular downloads since.
        if (!await this.tryStageRelayDownload(...request) && isStill()) await this._goByTorrent(request, hash, one)
      }
      const entry = this._findTorboxStage(hash)?.entry
      if (entry) await Promise.race([entry.done, entry.reached])
    } finally {
      one.isTrying = false
      // Not put back to wait (`_waitForRelay`), so the server has it, or it is over.
      if (isStill()) this._relayWaiting.delete(hash)
      else if (one.isByTorrent && !this.destroyed && !this._destroying) {
        // Paused or removed before the engine had it.
        if (one.isPaused) await this.setPaused(this.torrents.find((torrent) => torrent.infoHash === hash), true)
        else {
          await this.untrackOne(hash, true, true)
          this.dispatch('untrack', hash)
        }
      }
    }
  }

  /** The rows of what waits for the Download Server. One that is being asked for has its own. */
  _relayWaitingRows () {
    return [...this._relayWaiting].filter(([hash]) => !this._findTorboxStage(hash)?.entry.stats).map(([infoHash, { about, size }]) => waitingRow(infoHash, about, size))
  }

  /**
   * None of a release's videos could be told to be what was asked for: they are listed, and nothing is downloaded until the viewer chose one.
   * @param {string} hash @param {any[]} request @param {{ about: any, files: any[], folder?: string }} release
   */
  _offerChoice (hash, request, { about, files, folder = '' }) {
    const list = files.map((file) => ({ name: file.name || basename(file.path || file.rel || ''), path: String(file.path || file.rel || file.name || ''), length: Math.max(0, Number(file.size ?? file.length) || 0) }))
    this._relayChoices.set(hash, { request, about, files: list, folder, kept: new Set() })
    this.dispatch('staging', hash)
    this.reportSoon()
  }

  /** A download for the Download Server ends with that question. What was asked for stays written down: asked again after a restart. */
  _endWithChoice (hash, effectiveHash, stageEntry, request, files, folder) {
    this._offerChoice(effectiveHash, [request[0], effectiveHash, ...request.slice(2)], { about: stageEntry.about, files, folder })
    this._endTorboxStage(hash, stageEntry)
  }

  /** The same is asked for again, or with the file known: the question is over. @param {string} hash @param {any[]} request */
  async _closeChoice (hash, request) {
    const choice = this._relayChoices.get(hash)
    const [, , , , , episodes, stageOpts] = choice?.request || []
    if (!choice || JSON.stringify(episodes ?? null) !== JSON.stringify(request[5] ?? null) || !isSameWork(stageOpts, request[6])) return
    this._relayChoices.delete(hash)
    const [before, now] = [choice.request, request].map((one) => this._savedRequest(one, hash))
    if (JSON.stringify(before) !== JSON.stringify(now)) await this.torboxKept.answered(hash, [before]).catch(() => {})
  }

  /** The viewer said which of the videos it is. @param {string} hash @param {number} index @param {boolean} isConfirmed */
  async _takeChoice (hash, index, isConfirmed) {
    const choice = this._relayChoices.get(hash)
    const file = choice?.files[index]
    const answer = bringInAnswer(file?.path || '')
    if (!file || answer === 'no' || (answer === 'ask' && !isConfirmed) || dangerousTorrentFileIndexes(choice.files).includes(index)) return
    const [torrentID, , isPrivate, cache, downloadPath, episodes, stageOpts] = choice.request
    const wants = { ...saidOfFilm(stageOpts), fileIndexHints: [{ source: 'index', index, path: file.path }] }
    // The server may hold all of it already: each new download there counts against the access pass.
    const whatOf = (opts) => JSON.stringify([episodes ?? null, wantsOf(opts)])
    const job = await this.torboxKept.jobOf(hash, whatOf(stageOpts))
    const request = [torrentID, hash, isPrivate, cache, downloadPath, episodes, wants]
    await this.torboxKept.ask(hash, choice.about, this._savedRequest(request, hash)) // before the open question goes, and what the server took on with it
    if (job && !job.selectedFiles) await this.torboxKept.tookOn(hash, whatOf(wants), job)
    const skipTorbox = typeof torrentID === 'string' && /^https?:\/\//i.test(torrentID.trim()) && this._relayDisallowsDirectP2p()
    if ((!skipTorbox && await this.tryStageTorboxDownload(...request)) || await this.tryStageRelayDownload(...request)) return
    await this._stageByTorrent(request, hash)
  }

  /** The rows of those releases. One that another episode is being fetched of has its own meanwhile. */
  _relayChoiceRows () {
    return [...this._relayChoices].filter(([hash]) => !this._findTorboxStage(hash)?.entry.stats && !this._relayWaiting.has(hash)).map(([infoHash, { about, files, folder, kept }]) => ({
      ...waitingRow(infoHash, about),
      wholePackFallback: true,
      episodes: describeEpisodeFiles(files.map((file, index) => ({ ...file, done: kept.has(index), downloaded: kept.has(index) ? file.length : 0 })), {
        keep: kept,
        fileHash: (file) => fileHashFor(infoHash, file.name, file.length),
        localPath: (file) => folder ? diskPath(folder, file.path) : null
      })
    }))
  }

  /**
   * The viewer dropped files of a release, or deleted them: a request that was for nothing else is not asked for again.
   * @param {string} infoHash @param {any[]} files the release's @param {Set<number>} dropped
   */
  async _forgetAsked (infoHash, files, dropped) {
    const hash = String(infoHash || '').toLowerCase()
    const isOver = ({ episodes, stageOpts }) => {
      const intent = seasonalDeliveryIntent(episodes, stageOpts)
      const own = intent ? intentFileSelection(files, intent).selectedFileIndexes : []
      return own.length > 0 && own.every((index) => dropped.has(index))
    }
    const over = (await this.torboxKept.requests(hash)).filter(isOver)
    if (over.length) await this.torboxKept.answered(hash, over)
    const held = this._relayWaiting.get(hash)
    if (!held) return
    held.requests = held.requests.filter(([, , , , , episodes, stageOpts]) => !isOver({ episodes, stageOpts }))
    if (!held.requests.length) this._relayWaiting.delete(hash)
  }

  /** Nothing came of a request: the release goes back to where it was in the lists, and leaves them only when nothing else of it is known. */
  async _listAgain (hash, cache = null) {
    const row = await this.torboxRow(hash).catch(() => null)
    if (row) return this._listKept(row)
    if (this.finished.has(hash) || this.torrents.some((torrent) => torrent.infoHash === hash && !torrent.destroyed)) return this.reportSoon()
    const { entry, pending, state } = cache?.info ? { entry: cache } : await this.savedEntry(hash)
    const saved = entry ? await this.savedStats(entry).catch(() => null) : null
    if (saved) this.listCompleted({ ...saved.stats, paused: true, missing_pieces: !saved.verified })
    else if (pending) this.listCompleted({ ...this.pendingRow(pending), paused: true })
    else if (!entry && this.orHeld(state) === 'gone') this.dispatch('untrack', hash)
    else this.relist(hash)
  }

  /** @returns {Promise<boolean>} */
  async _startRelayStage (stageEntry, hash, request) {
    const [torrentID, , , cache, downloadPath, episodes, stageOpts] = request
    const { controller } = stageEntry
    if (await this._hasLocalCopy(hash, cache, seasonalDeliveryIntent(episodes, stageOpts))) return false
    const isPrivate = await this._isKnownPrivate(hash, cache)
    if (controller.signal.aborted && !stageEntry.isClosing) return true
    if (isPrivate) {
      if (this._relayFallbackP2p()) return false
      this._endTorboxStage(hash, stageEntry)
      await this._refusePrivateStage(hash, request)
      return true
    }

    const rawPath = (typeof downloadPath === 'string' && downloadPath.trim())
      ? downloadPath.trim()
      : (this.settings.torrentPathNew || undefined)
    const targetDir = rawPath ? this._resolveAllowedDownloadDir(rawPath, this.torrentPath || undefined) : (this.torrentPath || undefined)
    if (!targetDir) return false

    const source = this._relaySourcePayload(torrentID, hash)
    if (!source.magnet && !source.torrentBase64 && !source.torrentUrl) return false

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
    await this._keepAsked(hash, stageEntry.about, this._savedRequest(request, hash), () => !controller.signal.aborted || stageEntry.isClosing)
    if (controller.signal.aborted) return true

    let effectiveHash = hash
    let effectiveMagnet = magnetURI
    stageEntry.effectiveHash = hash
    const keepWritten = async (jobName, allFiles, partialSubset = false) => {
      if (!stageEntry.written.length) return false
      if (stageEntry.written.some((file) => videoRx.test(file.path))) {
        await this.torboxKept.add(effectiveHash, { name: jobName || name, magnetURI: effectiveMagnet, addedAt, all: allFiles, ...(partialSubset ? { partial: true } : {}) }, stageEntry.written, () => true)
        return true
      }
      await this.removeWritten(effectiveHash, stageEntry.written)
      stageEntry.written.length = 0
      return false
    }

    stageEntry.done = (async () => {
      let latestJobName = name
      let latestAllFiles = []
      let latestPartialSubset = false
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
          if (packSel?.isNone) {
            if (controller.signal.aborted || this.destroyed) return
            return this._endWithChoice(hash, hash, stageEntry, request, candidateFiles, targetDir)
          }
          if (packSel) {
            selectedFiles = packSel.all ? undefined : packSel.files
          } else if (intent.fileIndexHints?.length) {
            const hintPaths = intent.fileIndexHints.map((h) => String(h.path || '').replace(/^\/+/, '')).filter(Boolean)
            if (hintPaths.length) selectedFiles = hintPaths
          }
        }
        if (controller.signal.aborted || this.destroyed) return

        const what = JSON.stringify([episodes ?? null, wantsOf(stageOpts)])
        const earlier = await this._jobOnServer(relay, hash, what, stageEntry, controller.signal)
        if (controller.signal.aborted || this.destroyed) return
        if (earlier) selectedFiles = earlier.selectedFiles
        const added = earlier ? { ok: true, job: earlier.job } : await relay.addJob({ ...source, selectedFiles, signal: controller.signal })
        if (added.ok && added.job?.shareToken && !earlier) await this.torboxKept.tookOn(hash, what, { server: String(relay.url || ''), shareToken: added.job.shareToken, ...(selectedFiles ? { selectedFiles } : {}) })
        if (controller.signal.aborted || this.destroyed) return
        if (!added.ok || !added.job?.shareToken) {
          if (stageEntry.isPassSeen && added.transient && added.status !== 429 && added.status !== 503 && !NOT_SENT.has(added.code)) stageEntry.unsureAt = String(relay.url || '')
          throw Object.assign(new Error(added.error || 'Could not add download to server'), {
            status: added.status || 0,
            code: added.code || '',
            transient: Boolean(added.transient)
          })
        }
        stageEntry.isAccepted = true
        stageEntry.onReached()
        this._relayAnswers()
        latestJobName = added.job.name || name
        if (typeof torrentID === 'string' && /^https?:\/\//i.test(torrentID.trim())) {
          const jobHash = normalizeTorrentInfoHash(added.job?.hash || added.job?.infoHash)
          if (jobHash && jobHash !== effectiveHash) {
            const prevHash = effectiveHash
            effectiveHash = jobHash
            effectiveMagnet = `magnet:?xt=urn:btih:${jobHash}`
            stageEntry.effectiveHash = jobHash
            stageEntry.about = { ...stageEntry.about, name: latestJobName, magnetURI: effectiveMagnet }
            await this.torboxKept.rekeyAsked(prevHash, jobHash, stageEntry.about).catch(() => {})
            if (!controller.signal.aborted && !this.destroyed) {
              this.dispatch('untrack', prevHash)
              this.dispatch('staging', jobHash)
            }
          }
        }
        stageEntry.stats = {
          ...stageEntry.stats,
          infoHash: effectiveHash,
          magnetURI: effectiveMagnet,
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
        const hadSelectedFiles = Boolean(selectedFiles?.length)
        // If only a subset was requested and `/inspect` gave no larger full-pack manifest, omit `all` so a 1-episode
        // subset never poisons `torboxKept.all` and hijacks playback of other episodes in the same pack.
        if (hadSelectedFiles && candidateFiles.length <= jobFiles.length) {
          latestAllFiles = undefined
          latestPartialSubset = true
        } else {
          latestPartialSubset = false
          const manifestSource = candidateFiles.length > jobFiles.length ? candidateFiles : jobFiles
          latestAllFiles = manifestSource.map((f) => ({
            path: String(f.path || f.rel || f.name || '').replace(/^\/+/, ''),
            length: Math.max(0, Number(f.size ?? f.length) || 0)
          })).filter((f) => f.path)
        }

        const unsafeIndexes = new Set(dangerousTorrentFileIndexes(jobFiles))
        const fakeTorrent = {
          infoHash: hash,
          name: latestJobName,
          files: jobFiles.map((f) => ({ name: f.name, path: f.path, length: f.size, size: f.size, progress: 0, downloaded: 0, done: false }))
        }
        const filesFor = (reqEpisodes, reqOpts) => {
          const rawIntent = seasonalDeliveryIntent(reqEpisodes, reqOpts)
          const { intent: reqIntent, indexToOrig } = this._remapRelayIntentForSubset(rawIntent, fakeTorrent.files, candidateFiles, hadSelectedFiles)
          const selection = wantedFiles(fakeTorrent.files, { intents: reqIntent ? [reqIntent] : [] })
          const videos = new Set([...selection.wanted].filter((idx) => !unsafeIndexes.has(idx)))
          if (!videos.size && !reqIntent) {
            for (let idx = 0; idx < jobFiles.length; idx++) {
              const f = jobFiles[idx]
              if (!unsafeIndexes.has(idx) && videoRx.test(f.path || f.name || '')) videos.add(idx)
            }
          }
          return { intent: reqIntent, indexToOrig, videos }
        }

        const { intent: resolvedIntent, indexToOrig: resolvedIndexToOrig, videos: wantedVideoSet } = filesFor(episodes, stageOpts)
        // The server could not say before what is in the release.
        if (!wantedVideoSet.size && resolvedIntent && wantedFiles(fakeTorrent.files, { intents: [resolvedIntent] }).wholePackFallback) {
          return this._endWithChoice(hash, effectiveHash, stageEntry, request, fakeTorrent.files, targetDir)
        }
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
              fileHash: (file) => fileHashFor(effectiveHash, file.name, file.size ?? file.length),
              localPath: (file) => diskPath(targetDir, file.path)
            }),
            activePaths: [...activePaths],
            incompletePaths
          }
          this.reportSoon()
        }

        stageEntry.show = () => updateStats(stageEntry.stats?.downloadSpeed || 0)
        const resolvedDestinations = await torboxWritePlaces(jobFiles, selectedIndexes, targetDir, {
          isKept: await this.torboxKept.lookUp(effectiveHash),
          companions: new Set(selectedIndexes.filter((idx) => !wantedVideoSet.has(idx)))
        })
        if (controller.signal.aborted || this.destroyed) return
        activePaths.push(...resolvedDestinations.map((place) => place.destPath))
        for (const place of resolvedDestinations) if (place.isThere) completedPaths.add(place.destPath)
        updateStats(0)

        const noted = (f, ends) => {
          const files = ends.map((end) => ({ hash: effectiveHash, folder: targetDir, path: `${f.path}${end}` }))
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
            // The list can be a little off: from here on the file is known by the size it has, as it is when it is played from the disk.
            tf.length = tf.size = tf.downloaded = (await lstat(destPath).catch(() => null))?.size ?? f.size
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
                fileHash: fileHashFor(effectiveHash, file.name, file.size ?? file.length),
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
                ...(m.span ? { span: m.span } : {}),
                folder: targetDir,
                length: stats.size,
                mtimeMs: stats.mtimeMs
              })
            }
          }
          if (proofSessionId && proofRunId && proofSessionId === this.seasonalProofSessionId && mappings.length) {
            this.dispatch('seasonalFileMappings', {
              infoHash: effectiveHash,
              proofSessionId,
              proofRunId,
              merge: true,
              mappings
            })
          }
        }

        await this.torboxKept.add(effectiveHash, { name: latestJobName, magnetURI: effectiveMagnet, addedAt, all: latestAllFiles, ...(latestPartialSubset ? { partial: true } : {}) }, stageEntry.written, () => !controller.signal.aborted, provenForKept)
        if (controller.signal.aborted || this.destroyed) return
        await this.torboxKept.answered(effectiveHash, [this._savedRequest(request, effectiveHash)])
        if (effectiveHash !== hash) {
          await this.torboxKept.answered(hash, [this._savedRequest(request, hash)]).catch(() => {})
        }
        const row = await this.torboxRow(effectiveHash)
        if (controller.signal.aborted || this.destroyed) return
        debug(`Relay server download completed for ${effectiveHash} (${resolvedDestinations.length} file(s))`)
        if (effectiveHash !== hash) this.dispatch('untrack', hash)
        if (stageEntry.waiting.length) {
          this.dispatch('staging', effectiveHash)
        } else if (row) {
          await this._listKept(row, () => !controller.signal.aborted)
        }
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
        await keepWritten(latestJobName, latestAllFiles, latestPartialSubset).catch(() => {})
        if (this._relayFallbackP2p()) {
          const requests = [request, ...stageEntry.waiting.splice(0)]
          this._endTorboxStage(hash, stageEntry)
          if (effectiveHash !== hash) this.dispatch('untrack', hash)
          this.reportSoon()
          for (const one of requests) {
            const nextHash = (effectiveHash && one[1] === hash) ? effectiveHash : (one[1] || effectiveHash)
            const nextReq = nextHash !== one[1] ? [one[0], nextHash, ...one.slice(2)] : one
            await this._goByTorrent(nextReq, nextHash, stageEntry.again)
          }
        } else {
          const errCode = String(err?.code || err?.cause?.code || '').toUpperCase()
          const errStatus = Number(err?.status) || 0
          const errMsg = String(err?.message || err || '')
          const isTransient = Boolean(err?.transient) || (
            ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT'].includes(errCode) ||
            errStatus >= 500 ||
            errStatus === 429 ||
            /timed?\s*out|timeout|network|fetch failed|stalled|unreachable|offline|connection|socket hang up|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ECONNRESET|HTTP\s*5\d\d/i.test(errMsg)
          )
          if (isTransient) {
            if (controller.signal.aborted || this.destroyed) return
            const requests = [request, ...stageEntry.waiting.splice(0)].map((one) => [one[0], one[1] === hash || !one[1] ? effectiveHash : one[1], ...one.slice(2)])
            // Something of it came whole: the next try is a first one again.
            const tries = stageEntry.written.length ? 1 : stageEntry.tries + 1
            const noAnswer = !stageEntry.isAccepted && (!errStatus || errStatus === 502 || errStatus === 504 || errStatus >= 520)
            const isWaiting = this._waitForRelay(effectiveHash, requests, { about: stageEntry.about, size: stageEntry.stats?.size || 0, tries, noAnswer, unsureAt: stageEntry.unsureAt })
            this._endTorboxStage(hash, stageEntry)
            if (effectiveHash !== hash) this.dispatch('untrack', hash)
            await isWaiting
            this.reportSoon()
            if (!stageEntry.tries) this.dispatchError(`Download server: ${plainRelayError(err).replace(/ Try again[^.]*\.$/, '')} Shiro tries again by itself.`)
            return
          }
          // Only the viewer can ask for it again: what it is for stays written down, as with a pause.
          if (err?.isForViewer) await this.torboxKept.waits(hash, 0).catch(() => {})
          else await this.torboxKept.answered(effectiveHash, [this._savedRequest(request, effectiveHash)]).catch(() => {})
          if (effectiveHash !== hash) {
            await this.torboxKept.answered(hash, [this._savedRequest(request, hash)]).catch(() => {})
          }
          this._tellRefused(hash, request, err)
          const hasWaiting = stageEntry.waiting.length > 0
          if (effectiveHash !== hash) this.dispatch('untrack', hash)
          if (hasWaiting) this.dispatch('staging', effectiveHash)
          else await this._listAgain(effectiveHash, cache)
          this._endTorboxStage(hash, stageEntry)
          this.reportSoon()
          this.dispatchError(`Download server: ${plainRelayError(err)}`)
        }
      } finally {
        if (stageEntry.isClosing || stageEntry.keepWrittenOnAbort) {
          await keepWritten(latestJobName, latestAllFiles, latestPartialSubset).catch(() => {})
        }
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
  async _hasLocalCopy (infoHash, cache, intent = null, targetFileHash = null) {
    const h = String(infoHash || '').toLowerCase()
    if (!h) return false
    const wantFh = typeof targetFileHash === 'string' && targetFileHash.trim() ? targetFileHash.trim() : null
    const findByFileHash = (files) => files.findIndex((f) => {
      const name = f?.name || basename(f?.path || '')
      const len = Math.max(0, Number(f?.length ?? f?.size) || 0)
      return name && fileHashFor(h, name, len) === wantFh
    })
    const loaded = this.torrents.find((t) => !t.destroyed && String(t.infoHash || '').toLowerCase() === h)
    if (loaded) {
      const files = Array.isArray(loaded.files) ? loaded.files : []
      if (wantFh) {
        if (!files.length) return false
        const idx = findByFileHash(files)
        return idx >= 0 && files[idx]?.done === true
      }
      if (!intent) {
        if (files.length > 1) {
          const videoFiles = files.filter((f) => videoRx.test(f?.path || f?.name || ''))
          const targets = videoFiles.length ? videoFiles : files
          return targets.every((f) => f?.done === true)
        }
        return loaded.done === true || !this._relayDisallowsDirectP2p()
      }
      if (!files.length) return !this._relayDisallowsDirectP2p()
      const wanted = wantedFiles(files, { intents: [intent] }).wanted
      return wanted.size > 0 && [...wanted].every((idx) => files[idx]?.done === true)
    }
    if (cache?.infoHash) {
      const files = savedFiles(cache)
      if (wantFh) {
        if (!files.length) return false
        const idx = findByFileHash(files)
        if (idx < 0 || files[idx]?.done !== true) return false
        return await filesOnDisk(this.folderOf(cache), files, new Set([idx])).catch(() => false)
      }
      if (intent && files.length > 1) {
        const wanted = wantedFiles(files, { intents: [intent] }).wanted
        if (wanted.size === 0) return false
        if (![...wanted].every((idx) => files[idx]?.done === true)) return false
        return await filesOnDisk(this.folderOf(cache), files, wanted).catch(() => false)
      }
      if (!intent && files.length > 1) {
        const videoIdxs = new Set(files.map((f, i) => videoRx.test(f?.path || f?.name || '') ? i : -1).filter((i) => i >= 0))
        const checkIdxs = videoIdxs.size ? videoIdxs : new Set(files.map((_, i) => i))
        if (![...checkIdxs].every((i) => files[i]?.done === true)) return false
        return await filesOnDisk(this.folderOf(cache), files, checkIdxs).catch(() => false)
      }
      if (this.finished.has(h)) {
        const row = this.finished.rows?.get(h)
        if (!row || row.wantedSize >= row.size) return true
      }
      const saved = await this.savedStats(cache).catch(() => null)
      return Boolean(saved?.done && saved?.verified)
    }
    if (this.finished.has(h)) {
      if (intent || wantFh) return false
      const row = this.finished.rows?.get(h)
      return Boolean(row && row.wantedSize >= row.size)
    }
    return false
  }

  /**
   * Check whether `this.torboxKept` already holds the requested file(s) on disk for `hash`.
   * Handles both full-manifest releases (`all.length > 0`) and subset-staged packs where `all` was omitted
   * (matching strictly by `fileIndexHints`, `provenFor`, or parsed episode numbers without single-video fallback).
   */
  async _torboxKeptMatch (hash, intent = null) {
    const { name, videos: kept, all, partial } = await this.torboxKept.toPlay(hash)
    if (!kept.length) return { name, kept, all, partial, matched: false }
    if (all.length > 0) {
      const wanted = wantedFiles(all, { intents: intent ? [intent] : [] }).wanted
      const matched = wanted.size > 0 && [...wanted].every((index) => kept.some((one) => one.path === all[index].path))
      return { name, kept, all, partial, matched }
    }
    if (!intent) return { name, kept, all, partial, matched: !partial }
    const normPath = (p) => String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase()
    const baseOf = (p) => normPath(p).split('/').pop() || ''
    if (Array.isArray(intent.fileIndexHints) && intent.fileIndexHints.length) {
      const matched = intent.fileIndexHints.every((hint) => {
        const hp = normPath(hint?.path)
        const hb = baseOf(hp)
        return hp && kept.some((k) => normPath(k.path) === hp || (hb && baseOf(k.path) === hb))
      })
      if (matched) return { name, kept, all, matched: true }
    }
    if (intent.targetMediaId && intent.targetEpisode != null) {
      const proven = await this.torboxKept.provenFor(hash, {
        targetMediaId: intent.targetMediaId,
        targetEpisode: intent.targetEpisode
      }).catch(() => null)
      if (proven?.filePath) {
        const pp = normPath(proven.filePath)
        const pb = baseOf(pp)
        if (kept.some((k) => normPath(k.path) === pp || (pb && baseOf(k.path) === pb))) {
          return { name, kept, all, matched: true }
        }
      }
    }
    const wantEps = Array.isArray(intent.wantedEpisodes) && intent.wantedEpisodes.length
      ? intent.wantedEpisodes.map(Number).filter((n) => Number.isFinite(n))
      : (intent.targetEpisode != null && Number.isFinite(Number(intent.targetEpisode)) ? [Number(intent.targetEpisode)] : [])
    if (wantEps.length) {
      const described = describeEpisodeFiles(kept, { extrasTarget: !!intent.extrasTarget })
      const present = new Set()
      for (const info of described) {
        if (info && info.episode != null && Number.isFinite(Number(info.episode))) {
          present.add(Number(info.episode))
        }
      }
      if (wantEps.every((e) => present.has(e))) return { name, kept, all, matched: true }
    }
    return { name, kept, all, matched: false }
  }

  /**
   * When a seasonal AutoGrab stage matches a file already kept on disk in `torboxKept`, ensure its
   * seasonal proof (`torbox.json` `proven` + runtime `seasonalFileMappings`) is recorded so
   * `statusBridge` and `DiskProof.proveTorbox` verify it instead of failing `delivery_unverified`.
   */
  async _recordKeptSeasonalProof (hash, keptAlready, intent, stageOpts) {
    if (!intent?.targetMediaId || intent.targetEpisode == null) return
    const kept = Array.isArray(keptAlready?.kept) ? keptAlready.kept : []
    const all = Array.isArray(keptAlready?.all) ? keptAlready.all : []
    if (!kept.length) return
    const normPath = (p) => String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase()
    const baseOf = (p) => normPath(p).split('/').pop() || ''
    const matchedEntries = []
    if (all.length > 0) {
      const fakeFiles = all.map((f) => ({
        path: f.path,
        name: basename(f.path || ''),
        length: Number(f.length) || 0,
        done: kept.some((k) => k.path === f.path)
      }))
      const sel = wantedFiles(fakeFiles, { intents: [intent] }).wanted
      const prelim = servedTargetFileMappings(fakeFiles, [intent], sel)
      for (const m of prelim) {
        const f = fakeFiles[m.fileIndex]
        const k = f ? kept.find((one) => one.path === f.path) : null
        if (k) matchedEntries.push({ targetMediaId: m.targetMediaId, targetEpisode: m.targetEpisode, fileIndex: m.fileIndex, ...(m.span ? { span: m.span } : {}), keptFile: k })
      }
    } else {
      let chosen = null
      let chosenIndex = 0
      if (Array.isArray(intent.fileIndexHints) && intent.fileIndexHints.length) {
        for (const hint of intent.fileIndexHints) {
          const hp = normPath(hint?.path)
          const hb = baseOf(hp)
          const found = hp ? kept.find((k) => normPath(k.path) === hp || (hb && baseOf(k.path) === hb)) : null
          if (found) {
            chosen = found
            chosenIndex = Number.isInteger(hint?.index) && hint.index >= 0 ? hint.index : 0
            break
          }
        }
      }
      if (!chosen) {
        const described = describeEpisodeFiles(kept, { extrasTarget: !!intent.extrasTarget })
        const hit = described.find((info) => info && Number(info.episode) === Number(intent.targetEpisode))
        if (hit && kept[hit.index]) {
          chosen = kept[hit.index]
          chosenIndex = hit.index
        }
      }
      if (chosen) {
        matchedEntries.push({ targetMediaId: intent.targetMediaId, targetEpisode: intent.targetEpisode, fileIndex: chosenIndex, keptFile: chosen })
      }
    }
    if (!matchedEntries.length) return
    const provenForKept = []
    const mappings = []
    for (const { targetMediaId, targetEpisode, fileIndex, span, keptFile } of matchedEntries) {
      let stats = null
      try { stats = keptFile.place ? await lstat(keptFile.place) : null } catch {}
      if (!stats?.isFile()) continue
      // A proof that is there keeps its identity: with two for one episode the app would know of none.
      const saved = await this.torboxKept.provenFor(hash, { targetMediaId, targetEpisode })
      const fHash = (saved?.filePath === keptFile.path && saved.fileHash) || fileHashFor(hash, keptFile.name || basename(keptFile.path || ''), stats.size)
      mappings.push({ targetMediaId, targetEpisode, fileIndex, fileHash: fHash, filePath: keptFile.path, ...(span ? { span } : {}) })
      provenForKept.push({
        targetMediaId,
        targetEpisode,
        fileIndex,
        filePath: keptFile.path,
        fileHash: fHash,
        ...(span ? { span } : {}),
        folder: keptFile.folder || dirname(keptFile.place),
        length: stats.size,
        mtimeMs: stats.mtimeMs
      })
    }
    if (provenForKept.length) {
      await this.torboxKept.addProven(hash, provenForKept).catch(() => {})
    }
    const proofSessionId = normalizedSeasonalProofToken(stageOpts?.seasonalProofSessionId)
    const proofRunId = normalizedSeasonalProofToken(stageOpts?.seasonalProofRunId)
    if (proofSessionId && proofRunId && proofSessionId === this.seasonalProofSessionId && mappings.length) {
      this.dispatch('seasonalFileMappings', {
        infoHash: hash,
        proofSessionId,
        proofRunId,
        merge: true,
        mappings
      })
    }
  }

  /**
   * Fast-path instant playback via TorBox CDN -> `RemoteHttpFile` -> `LocalFileServer` -> `libmpv`.
   * Preserves untouched MKV/ASS subtitles, chapters, and audio tracks (zero transcoding),
   * resolves CDN URLs lazily (cached 2h), and falls back cleanly to WebTorrent on miss/error.
   */
  async tryOpenTorboxStream (torrentID, infoHash, isPrivate, cache, asked, opts = {}) {
    if (this.destroyed || isPrivate || !infoHash) return false
    const localOnly = Boolean(opts?.localOnly)
    const intent = playRequest(asked?.episodes, asked)
    const targetFileHash = typeof asked?.fileHash === 'string' && asked.fileHash.trim() ? asked.fileHash.trim() : null
    if (await this._hasLocalCopy(infoHash, cache, intent, targetFileHash)) return false
    // What came from TorBox/Download Server before is played from the disk: nobody is asked for it, and it needs no connection.
    const hashLower = String(infoHash).toLowerCase()
    const { name, kept, all, partial, matched: intentMatched } = await this._torboxKeptMatch(hashLower, intent)
    const isEnough = targetFileHash
      ? kept.some((k) => fileHashFor(hashLower, k.name, k.size) === targetFileHash || k.proofs.includes(targetFileHash))
      : intentMatched
    const hasTarget = Boolean(intent || targetFileHash)
    const isPartialPack = all.length > kept.length || Boolean(partial)
    const onDisk = { infoHash: hashLower, name, size: 0, files: kept }
    const allowTorboxRemote = !localOnly && this._torboxReady() && !await this._isKnownPrivate(hashLower, cache)
    if (!isEnough && !allowTorboxRemote && (hasTarget || !kept.length)) return false
    if (!isEnough && !allowTorboxRemote && this._relayReady() && isPartialPack) return false

    const openSeq = opts?.openSeq ?? (this._localOpenSeq = (this._localOpenSeq || 0) + 1)
    if (this._localOpenSeq !== openSeq) return true
    try {
      const item = isEnough || (!allowTorboxRemote && !hasTarget)
        ? onDisk
        : await this.torbox.resolveCachedTorrent({ infoHash, isPrivate }).catch((err) => { if (hasTarget) throw err }) || (hasTarget ? null : onDisk)
      if (this.destroyed || this._localOpenSeq !== openSeq) return true
      if (!item || !Array.isArray(item.files) || !item.files.length) return false

      const unsafeIndexes = new Set(dangerousTorrentFileIndexes(item.files))
      const MAX_REMOTE_SUB_BYTES = 25 * 1024 * 1024
      const TEXT_SUB_RX = /\.(ass|ssa|srt|vtt)$/i
      const isPlayable = playableTest(item.files)
      const owners = sideFileOwners(item.files)
      const videoEntries = item.files
        .map((f, index) => ({ f, index }))
        .filter(({ f, index }) => !unsafeIndexes.has(index) && isPlayable(f))
      if (!videoEntries.length) return false
      const subEntries = item.files
        .map((f, index) => ({ f, index }))
        .filter(({ f, index }) => !unsafeIndexes.has(index) && f.id != null && TEXT_SUB_RX.test(f.path || f.name || '') && (Number(f.size) || 0) <= MAX_REMOTE_SUB_BYTES)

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
          await this._leavePlayer(currentTorrent, prevCache)
        } else {
          currentTorrent._removal = true
          await this.discardTorrent(currentTorrent)
        }
        this.applySelectionAll()
      }
      if (this.destroyed || this._localOpenSeq !== openSeq) return true

      this._clearLocalOrDirectFile()

      const remoteFiles = videoEntries.map(({ f }) => {
        const here = kept.find((one) => one.path === f.path)
        // The app finds the file by the identity it asked with, also by that of an older proof.
        const fileHash = here?.proofs.includes(targetFileHash) ? targetFileHash : fileHashFor(item.infoHash, f.name, here?.size ?? f.size)
        if (here) return Object.assign(new LocalDiskFile({ path: here.place, name: f.name, size: here.size }), { infoHash: item.infoHash, fileHash })
        return new RemoteHttpFile({
          name: f.name,
          path: f.path,
          size: f.size,
          infoHash: item.infoHash,
          fileHash,
          torrentName: item.name,
          resolveUrl: (forceRefresh) => this.torbox.requestDownloadUrl(item.kind, item.itemId, f.id, { forceRefresh }),
          onUrlExpired: () => this.torbox.invalidateDownloadUrl(item.kind, item.itemId, f.id),
          fetchImpl: (u, init) => this.torbox.fetchPublicUrl(u, init)
        })
      })
      const urls = await this.localFileServer.exposeMany(remoteFiles)
      if (this.destroyed || this._localOpenSeq !== openSeq) return true

      const fileMap = new Map()
      const dispatched = remoteFiles.map((rf, i) => {
        const url = urls[i]
        const { path } = videoEntries[i].f // in the release, also for one that is played from the disk
        const here = kept.find((one) => one.path === path)
        const matchedSubs = (!here && item.kind && item.itemId != null)
          ? subEntries
              .filter(({ index }) => owners.get(index)?.has(videoEntries[i].index))
              .map(({ f }) => ({
                name: f.name || basename(f.path || ''),
                load: async () => {
                  const dlUrl = await this.torbox.requestDownloadUrl(item.kind, item.itemId, f.id)
                  if (!dlUrl) return null
                  return this.torbox.fetchPublicBytes(dlUrl, { maxBytes: MAX_REMOTE_SUB_BYTES }).catch(() => null)
                }
              }))
          : []
        fileMap.set(path, { file: rf, url, remoteSubtitles: matchedSubs })
        return {
          torboxStream: true,
          infoHash: rf.infoHash,
          fileHash: rf.fileHash,
          torrent_name: item.name,
          name: rf.name,
          path,
          ...(here?.place ? { localPath: here.place } : {}),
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
      if (this.destroyed || this._localOpenSeq !== openSeq) return true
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
    const request = [torrentID, infoHash, isPrivate, cache, downloadPath, episodes, stageOpts]
    const asked = JSON.stringify([downloadPath || '', episodes ?? null, wantsOf(stageOpts)])
    const entry = await this._withStageEntryLock(hash, async () => {
      if (this.destroyed) return { result: false }
      const running = this._findTorboxStage(hash)?.entry || null
      // Never overwrite or hijack an in-flight Download Relay Server stage; let `tryStageRelayDownload` queue onto it.
      if (running?.relay) return { result: false }
      // With TorBox switched off meanwhile, what is on its way still ends first: two downloads of one release would be in each other's way.
      if (!this._torboxReady() && !running) return { result: false }
      if (running) {
        if (!running.asked.has(asked)) {
          running.asked.add(asked)
          running.waiting.push(request)
          running.show?.()
          await this._keepAsked(hash, running.about, this._savedRequest(request, hash))
        }
        return { result: true }
      }
      await this._closeChoice(hash, request)
      const intent = seasonalDeliveryIntent(episodes, stageOpts)
      const keptAlready = await this._torboxKeptMatch(hash, intent)
      if (keptAlready.matched) {
        await this._recordKeptSeasonalProof(hash, keptAlready, intent, stageOpts)
        await this.torboxKept.answered(hash, [this._savedRequest(request, hash)]).catch(() => {})
        const row = await this.torboxRow(hash).catch(() => null)
        if (row) await this._listKept(row)
        this.reportSoon()
        return { result: true }
      }
      if (this._isTorrentsToBring(hash, downloadPath, intent)) return { result: false }
      // `written`: files that are whole, `done`: settled once nothing more is written.
      const stageEntry = { currentRequest: request, controller: new AbortController(), stats: null, asked: new Set([asked]), waiting: [], written: [], done: null, isClosing: false, show: null, about: { name: hash, magnetURI: `magnet:?xt=urn:btih:${hash}`, addedAt: Date.now() } }
      this._torboxStages.set(hash, stageEntry)
      return { stageEntry }
    })
    if (!entry.stageEntry) return entry.result
    const { stageEntry } = entry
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
      const nextHash = (stageEntry.effectiveHash && request[1] === hash) ? stageEntry.effectiveHash : (request[1] || hash)
      const nextReq = nextHash !== request[1] ? [request[0], nextHash, ...request.slice(2)] : request
      const skipTorbox = Boolean(typeof nextReq[0] === 'string' && /^https?:\/\//i.test(nextReq[0].trim()) && this._relayDisallowsDirectP2p())
      Promise.resolve(skipTorbox ? false : this.tryStageTorboxDownload(...nextReq))
        .then((isTaken) => isTaken || this.tryStageRelayDownload(...nextReq))
        .then((isTaken) => isTaken || this._stageByTorrent(nextReq, nextHash))
        .catch((e) => this.dispatchError(e))
    }
  }

  /** A request as it is written down: a torrent file is asked for by its magnet, and who asked for a proof in this run is not the next one. */
  _savedRequest ([torrentID, , isPrivate, , downloadPath, episodes, stageOpts], hash) {
    const { seasonalProofSessionId, seasonalProofRunId, ...wanted } = stageOpts || {}
    const torrentUrl = typeof torrentID === 'string' && /^https?:\/\//i.test(torrentID.trim()) ? torrentID.trim() : ''
    return {
      magnet: magnetFor(torrentID, hash),
      ...(torrentUrl ? { torrentUrl } : {}),
      ...(isPrivate ? { private: true } : {}),
      downloadPath: downloadPath || '',
      episodes: episodes ?? null,
      stageOpts: Object.keys(wanted).length ? wanted : null
    }
  }

  /** A request is kept until it is done. It takes the place of the same one saved by an older version (`givesWayTo`). */
  async _keepAsked (hash, about, saved, isWanted = () => true) {
    await this.torboxKept.ask(hash, about, saved, isWanted)
    if (!isWanted()) return
    const older = (await this.torboxKept.requests(hash)).filter((one) => givesWayTo(one, saved))
    if (older.length) await this.torboxKept.answered(hash, older)
  }

  async _stageByTorrent (request, hash) {
    const [torrentID, , , cache, downloadPath, episodes, stageOpts] = request
    this._notForLobby(hash, cache)
    this._relayChoices.delete(hash) // the torrent lists its videos itself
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
    if (await this._hasLocalCopy(hash, cache, seasonalDeliveryIntent(episodes, stageOpts)) || await this._isKnownPrivate(hash, cache)) return false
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
    await this._keepAsked(hash, stageEntry.about, this._savedRequest(request, hash), () => !controller.signal.aborted || stageEntry.isClosing)
    if (controller.signal.aborted) return true

    // Step 1: instant check for TorBox torrent cache hit (fast, single API call).
    let item = await this.torbox.resolveCachedTorrent({ infoHash: hash, isPrivate }).catch(() => null)
    const useUsenet = !item && !SUPPORTS.isAndroid && !SUPPORTS.isWebOS && this.settings?.torboxUseUsenet === true

    // Step 2: if not cached on TorBox torrent cloud, check if AnimeTosho has an NZB before taking over staging.
    let hasUsenetCandidate = false
    if (!item && useUsenet) {
      const tosho = await this.torbox.lookupAnimeToshoNzb(hash).catch(() => null)
      hasUsenetCandidate = Boolean(tosho?.nzbUrl)
    }
    if (controller.signal.aborted) return true
    if (!item && !hasUsenetCandidate) {
      // Clear the provisional TorBox request so a subsequent relay refusal never leaves a stale restart loop in torbox.json.
      await this.torboxKept.answered(hash, [this._savedRequest(request, hash)]).catch(() => {})
      return false
    }
    if (item) {
      stageEntry.stats = { ...stageEntry.stats, name: item.name || name, size: item.size || 0 }
      this.reportSoon()
    }

    // Run download asynchronously so IPC message loop stays responsive.
    /** What is whole of a download that came to no end: its episodes are kept, and what only goes with one that is not there is no use. */
    const keepWritten = async () => {
      if (!stageEntry.written.length) return
      if (stageEntry.written.some((file) => videoRx.test(file.path))) await this.torboxKept.add(hash, { name: item.name, magnetURI, addedAt, all: item.files.map(({ path, size }) => ({ path, length: size })) }, stageEntry.written, () => true)
      else await this.removeWritten(hash, stageEntry.written)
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
              fileHash: (file) => fileHashFor(hash, file.name, file.size ?? file.length),
              localPath: (file) => diskPath(targetDir, file.path)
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
            // The list can be a little off: from here on the file is known by the size it has, as it is when it is played from the disk.
            tf.length = tf.size = tf.downloaded = (await lstat(destPath).catch(() => null))?.size ?? f.size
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
                ...(m.span ? { span: m.span } : {}),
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
              merge: true,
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
        if (stageEntry.waiting.length) {
          this.dispatch('staging', hash) // the next one of it is on its way from this moment
        } else if (row) {
          await this._listKept(row, () => !controller.signal.aborted)
        }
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
        if (stageEntry.isClosing || stageEntry.keepWrittenOnAbort) await keepWritten().catch(() => {})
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
          await this._leavePlayer(currentTorrent, cache)
        } else {
          currentTorrent._removal = true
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
          if (this.keepsFiles(currentTorrent) || !pickedBelongsToCurrent) await this._leavePlayer(currentTorrent, cache)
          else await this.unloadTorrent(currentTorrent)
        } else {
          currentTorrent._removal = true
          await this.discardTorrent(currentTorrent)
        }
        this.applySelectionAll()
      }
      if (this.destroyed || this._localOpenSeq !== openSeq) return
      if (this.currentLocalFile || this.currentDirectFile || this.currentTorboxFiles) {
        this._clearLocalOrDirectFile({ isReplaced: true })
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