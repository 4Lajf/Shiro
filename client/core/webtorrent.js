import WebTorrent from 'webtorrent'
import HTTPTracker from 'http-tracker'
import Client from 'bittorrent-tracker'
import { hex2bin, arr2hex, text2arr } from 'uint8-util'
import { makeHash, fileHashFor, getInfoHash, hasIntegrity, getProgressAndSize, stringifyQuery, errorToString, TMP } from '@client/lib/util.js'
import { fontRx, sleep, subRx, videoRx, isValidNumber } from '@/modules/util.js'
import { describeEpisodeFiles } from '@/modules/anime/episodeFiles.js'
import {
  normalizeFileIndexHints,
  normalizeSeasonalRuntimeProof,
  normalizeSeasonalTargetReference,
  seasonalRuntimeProofForCandidate,
  seasonalManifestIntentFileSelection,
  seasonalManifestTargetFileMappings,
  seasonalWholePackFallbackIsSafe
} from '@/modules/seasonal/grab/deliveryPlan.js'
import { verifyBenchmarkTorrentManifest, verifySeasonalRuntimeFileMapping } from '@/modules/seasonal/grab/benchmarkVerifier.js'
import { standaloneCatalogReferenceEligible, sourceCatalogReferenceEligible, needsCatalogReference, fetchCatalogReference, enrichBaseSeriesMapping, runtimeOwnershipCatalogReferenceEligible, needsRuntimeOwnershipCatalogReference, fetchRuntimeOwnershipCatalogReference } from '@/modules/seasonal/grab/catalogReference.js'
import { fetchCatalogReferencePage } from '@client/lib/catalogReferenceFetch.js'
import { fetchSeederScrape } from '@/modules/seasonal/grab/seederScrape.js'
import { fetchSeederScrapeResponse } from '@client/lib/seederScrapeFetch.js'
import { fetchPublicScrape } from '@client/lib/announceScrape.js'
import { inspectSeasonalCandidate, waitForSeasonalMetadataInspection } from '@client/lib/seasonalInspection.js'
import { createSeasonalInspectionReferenceCache } from '@client/lib/seasonalInspectionCache.js'
import { dangerousTorrentFileIndexes, findDangerousTorrentFiles, formatDangerousFilesMessage, formatSkippedDangerousFilesMessage } from '@/modules/torrentSafety.js'
import UnsafeFileGuardStore from '@client/lib/unsafeFileStore.js'
import { normalizeTorrentInfoHash, validateAutoGrabStagePayload } from '@/modules/seasonal/grab/torrentPayload.js'
import { SUPPORTS } from '@/modules/support.js'
import { spawn } from 'node:child_process'
import Metadata from '@client/lib/metadata.js'
import Cache from '@client/lib/torrentcache.js'
import Debug from 'debug'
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
 * at the worker boundary. Provider file hints get their own path-confirming validator in
 * `deliveryPlan`; a bare numeric index is deliberately not actionable.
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
  const runtimeProof = normalizeSeasonalRuntimeProof(opts?.runtimeProof, target)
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
    ...(runtimeProof ? { runtimeProof } : {}),
    ...(proofBinding ? { _seasonalProofBinding: proofBinding } : {}),
    ...(fileIndexHints.length ? { fileIndexHints } : {})
  }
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

function intentRuntimeProofKey (intent) {
  const target = normalizeSeasonalTargetReference(intent)
  const proof = normalizeSeasonalRuntimeProof(intent?.runtimeProof, target)
  return proof ? JSON.stringify(proof) : ''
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
 * Cache entries can preserve delivery intent but never the source/candidate evidence that
 * makes an automatic local assertion possible. This also invalidates older cache rows that
 * were written before runtime proofs became explicitly nonpersistent.
 */
function normalizeCachedDeliveryIntents (value) {
  return normalizeStoredDeliveryIntents(value).map((intent) => {
    const { runtimeProof, _seasonalProofBinding, ...cached } = intent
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
  // target that is already attached to this live proof run. Its season/hint/title fields
  // would otherwise be labelled with the current binding and could influence certification.
  if (previousBinding && !incomingBinding) return next
  // Conversely, a current stage deliberately replaces a restored intent wholesale. Retaining
  // an old runtime proof or provider hint here would let cache evidence borrow new authority.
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
  // Distinct provider claims must not become a two-file request. No hint is safer.
  else fileIndexHints = []
  const previousProof = intentRuntimeProofKey(previous)
  const incomingProof = intentRuntimeProofKey(incoming)
  // A swarm can be returned by more than one indexer row.  If the two rows freeze different
  // title evidence, neither is a safe source for a ready assertion; retain only a literal
  // consensus rather than letting the later query decide the target's proof.
  const runtimeProof = previousProof && incomingProof && previousProof !== incomingProof
    ? null
    : normalizeSeasonalRuntimeProof(incoming.runtimeProof, incoming) || normalizeSeasonalRuntimeProof(previous.runtimeProof, previous)
  // A current stage can bind a matching restored intent, but an unbound cached repeat must
  // never erase the live binding already attached to this worker run.
  const proofBinding = incomingBinding || previousBinding
  next[at] = {
    ...previous,
    ...incoming,
    ...(runtimeProof ? { runtimeProof } : {}),
    ...(proofBinding ? { _seasonalProofBinding: proofBinding } : {}),
    ...(fileIndexHints.length ? { fileIndexHints } : {})
  }
  if (!runtimeProof) delete next[at].runtimeProof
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
  return normalizeStoredDeliveryIntents(torrent?._seasonalDeliveryIntents).map((intent) => {
    const { runtimeProof, _seasonalProofBinding, ...serializable } = intent
    return serializable
  })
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
  intervals = []
  timeouts = []

  /**
   * Creates a new TorrentClient instance.
   * @param {any} ipc - Inter-process communication interface.
   * @param {number} storageQuota - Maximum storage quota in bytes.
   * @param {string} serverMode - Server mode ('node', 'browser', etc.).
   * @param {object} settings - Torrent and network configuration settings.
   * @param {Promise<any>|null} controller - Optional server controller promise.
   */
  constructor(ipc, storageQuota, serverMode, settings, controller) {
    Debug.disable()
    if (settings.debug) Debug.enable(settings.debug)
    debug('Initializing TorrentClient with settings:', JSON.stringify(settings))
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
      ...(SUPPORTS.isAndroid && { secure: 0 }) // Currently not supported on Android so we override with 0.
    })
    this.settings = settings
    // The renderer rotates this id whenever the background worker reconnects. A mapping
    // emitted by an old worker instance can therefore never certify a file in the new one.
    this.seasonalProofSessionId = normalizedSeasonalProofToken(settings.seasonalProofSessionId)
    this.player = settings.playerPath
    this.ipc = ipc
    this.TMPDIR = this.settings.TMPDIR
    this.torrentPath = this.settings.torrentPathNew || (SUPPORTS.isAndroid ? this.TMPDIR : TMP) || ''
    this.torrentCache = new Cache(this.torrentPath)
    this.restoreDHT()
    const dhtSaveInterval = setInterval(() => {
      if (!this.destroyed) this.saveDHT()
    }, DHT_SAVE_INTERVAL)
    this.intervals.push(dhtSaveInterval)
    dhtSaveInterval.unref?.()
    ipc.send('torrentRequest')
    this._ready = new Promise(resolve => {
      ipc.on('torrent:port', ({ ports }) => {
        if (this.destroyed) return
        this.message = ports[0].postMessage.bind(ports[0])
        ports[0].onmessage = ({ data }) => {
          debug(`Received IPC message ${data.type}:`, JSON.stringify(data.data))
          this.handleMessage({ data })
        }
        resolve()
      })
      ipc.on('destroy', this.destroy.bind(this))
    })

    this.serverMode = serverMode
    this.storageQuota = storageQuota
    this.currentFile = null

    const statsInterval = setInterval(() => {
      if (this.destroyed) return
      const currentTorrent = this.torrents.find(torrent => torrent.current)
      this.dispatch('stats', {
        numPeers: currentTorrent?.numPeers || 0,
        uploadSpeed: currentTorrent?.uploadSpeed || 0,
        downloadSpeed: currentTorrent?.downloadSpeed || 0
      })
    }, 200)
    this.intervals.push(statsInterval)
    statsInterval.unref?.()
    const activityInterval = setInterval(() => {
      if (this.destroyed) return
      const currentTorrent = this.torrents.find(torrent => torrent.current)
      if (currentTorrent?.pieces) this.dispatch('progress', this.currentFile?.progress)
      this.dispatch('activity', {
        current: {
          infoHash: currentTorrent?.infoHash,
          name: currentTorrent?.name,
          size: currentTorrent?.length,
          current: currentTorrent?.current,
          progress: currentTorrent?.progress,
          numSeeders: currentTorrent?.wires?.filter(wire => wire.isSeeder).length || 0,
          totalSeeders: currentTorrent?.seeders || 0,
          numLeechers: (currentTorrent?.wires?.length - currentTorrent?.wires?.filter(wire => wire.isSeeder).length) || 0,
          totalLeechers: currentTorrent?.leechers || 0,
          numPeers: currentTorrent?.numPeers || 0,
          downloadSpeed: currentTorrent?.downloadSpeed || 0,
          uploadSpeed: currentTorrent?.uploadSpeed || 0,
          magnetURI: currentTorrent?.magnetURI,
          date: currentTorrent?.date ?? new Date(Date.now() - 1_000).toUTCString(),
          eta: currentTorrent?.timeRemaining,
          ratio: currentTorrent?.ratio,
          episodes: currentTorrent ? this.episodeRows(currentTorrent) : [],
          wholePackFallback: !!currentTorrent?._wholePackFallback,
          selectionVetoed: !!currentTorrent?._seasonalSelectionVetoed,
          selectionVetoedTargets: currentTorrent?._seasonalSelectionVetoedTargets || [],
          selectionVetoReason: currentTorrent?._seasonalSelectionVetoReason || null
        },
        staging: this.torrents.filter(torrent => torrent.staging).map(torrent => ({
          infoHash: torrent.infoHash,
          name: torrent.name,
          size: torrent.length,
          staging: torrent.staging,
          progress: torrent.progress,
          priority: torrent._downloadPriority || 'normal',
          priorityPaused: !!torrent._priorityPaused,
          numSeeders: torrent.wires.filter(wire => wire.isSeeder).length || 0,
          totalSeeders: torrent?.seeders || 0,
          numLeechers: (torrent.wires.length - torrent.wires.filter(wire => wire.isSeeder).length) || 0,
          totalLeechers: torrent.leechers || 0,
          numPeers: torrent.numPeers,
          downloadSpeed: torrent.downloadSpeed,
          uploadSpeed: torrent.uploadSpeed,
          magnetURI: torrent.magnetURI,
          date: torrent.date ?? new Date(Date.now() - 1_000).toUTCString(),
          eta: torrent.timeRemaining,
          ratio: torrent.ratio,
          // Staging is where a batch spends its whole download, so this is the list that
          // matters: the pack is one swarm, but the thing being fetched is a set of episodes.
          episodes: this.episodeRows(torrent),
          wholePackFallback: !!torrent._wholePackFallback,
          selectionVetoed: !!torrent._seasonalSelectionVetoed,
          selectionVetoedTargets: torrent._seasonalSelectionVetoedTargets || [],
          selectionVetoReason: torrent._seasonalSelectionVetoReason || null
        })),
        seeding: this.torrents.filter(torrent => torrent.seeding).map(torrent => ({
          infoHash: torrent.infoHash,
          name: torrent.name,
          size: torrent.length,
          seeding: torrent.seeding,
          progress: torrent.progress,
          numSeeders: torrent.wires.filter(wire => wire.isSeeder).length || 0,
          totalSeeders: torrent?.seeders || 0,
          numLeechers: (torrent.wires.length - torrent.wires.filter(wire => wire.isSeeder).length) || 0,
          totalLeechers: torrent.leechers || 0,
          numPeers: torrent.numPeers,
          downloadSpeed: torrent.downloadSpeed,
          uploadSpeed: torrent.uploadSpeed,
          magnetURI: torrent.magnetURI,
          date: torrent.date ?? new Date(Date.now() - 1_000).toUTCString(),
          ratio: torrent.ratio
        }))
      })
    }, 5_000)
    this.intervals.push(activityInterval)
    activityInterval.unref?.()

    const createServer = controller => {
      this.server = this.createServer({ controller }, serverMode)
      this.server.listen(0, () => {})
    }
    if (controller) controller.then(createServer)
    else createServer()

    this.tracker = new HTTPTracker({}, atob('aHR0cDovL255YWEudHJhY2tlci53Zjo3Nzc3L2Fubm91bmNl'))
    process.on('uncaughtException', this.dispatchError.bind(this))
    this.on('error', this.dispatchError.bind(this))
  }

  /**
   * Loads the most recently used torrent from cache and resumes it.
   * @param {string|Buffer} torrent - Magnet URI, torrent file, or torrent info.
   */
  async loadLastTorrent(torrent) {
    debug('Loading last torrent: ', JSON.stringify(torrent))
    if (!torrent?.length && !(typeof torrent === 'object' && Object.keys(torrent).length)) return
    const cache = await this.torrentCache.get(torrent?.infoHash || await getInfoHash(torrent))
    this.addTorrent(torrent?.id ?? torrent, cache, true)
  }

  /**
   * Always-on safety gate: executables / scripts never reach the disk.
   *
   * A torrent built on `UnsafeFileGuardStore` (every torrent `addTorrent` creates) keeps its other files: the store never opens,
   * writes or selects the dangerous ones, boundary pieces included. A torrent without that guard, or with no other video to
   * deliver, is destroyed as before.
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

    const dangerous = findDangerousTorrentFiles(torrent.files.map((f) => f.name))
    if (!dangerous.length) return { ok: true }

    const dangerousIndexes = dangerousTorrentFileIndexes(torrent.files.map((f) => f.path || f.name))
    const guarded = torrent._unsafeFileGuard?.fileIndexes
    const contained = Array.isArray(guarded) && String(guarded) === String(dangerousIndexes) &&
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
      await this.remove(torrent, { destroyStore: true })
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
        url: this.serverMode === 'node' ? 'http://localhost:' + this.server.address().port + file.streamURL : file.streamURL
      }
    })
    this.dispatch('files', files)
    this.dispatch('magnet', { magnet: torrent.magnetURI, hash: torrent.infoHash })
    const timeout = setTimeout(() => {
      if (this.destroyed || torrent.destroyed) return
      if (torrent.progress !== 1) {
        if (torrent.numPeers === 0 && this.networking !== 'offline') this.dispatchError('No peers found, try using a different torrent.')
      }
    }, 30_000)
    this.timeouts.push(timeout)
    timeout.unref?.()
  }

  /**
   * Searches the current torrent for embedded font files and sends them to the renderer for use.
   * @param {object} targetFile - File currently being processed.
   */
  async findFontFiles(targetFile) {
    const currentTorrent = this.torrents.find(torrent => torrent.current)
    if (!currentTorrent?.files) return
    const fontFiles = currentTorrent.files.filter(file => fontRx.test(file.name))
    const map = {}

    // deduplicate fonts
    // some releases have duplicate fonts for diff languages
    // if they have different chars, we can't find that out anyways
    // so some chars might fail, on REALLY bad releases
    for (const file of fontFiles) map[file.name] = file
    debug(`Found ${Object.keys(map).length} font files`)

    for (const file of Object.values(map)) {
      const data = await file.arrayBuffer()
      if (targetFile !== this.currentFile) return
      this.dispatch('file', { data: new Uint8Array(data) }, [data])
    }
  }

  /**
   * Searches the current torrent for subtitle files matching the current video and sends them to the renderer.
   * @param {object} targetFile - File currently being processed.
   */
  async findSubtitleFiles(targetFile) {
    const currentTorrent = this.torrents.find(torrent => torrent.current)
    if (!currentTorrent?.files) return
    const videoFiles = currentTorrent.files.filter(file => videoRx.test(file.name))
    const videoName = targetFile.name.substring(0, targetFile.name.lastIndexOf('.')) || targetFile.name
    // array of subtitle files that match video name, or all subtitle files when only 1 vid file
    const subfiles = currentTorrent.files.filter(file => subRx.test(file.name) && (videoFiles.length === 1 ? true : file.name.includes(videoName)))
    debug(`Found ${subfiles?.length} subtitle files`)
    for (const file of subfiles) {
      const data = await file.arrayBuffer()
      if (targetFile !== this.currentFile) return
      this.dispatch('subtitleFile', { name: file.name, data: new Uint8Array(data) }, [data])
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
   * @param {{ extrasTarget?: boolean, extrasKind?: string | null, seasonHint?: number, targetMediaId?: number, targetEpisode?: number, runtimeProof?: unknown, seasonalProofSessionId?: string, seasonalProofRunId?: string, fileIndexHints?: Array<{ index: number, path?: string, source?: string }> }} [opts]
   *   Prefer OVA/Special files inside a parent pack. A provider hint is used only after its
   *   literal inner path resolves to exactly one video in the torrent manifest.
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
    debug(`${current ? 'Adding' : 'Staging'} torrent: ${!cache ? JSON.stringify(id) : `${cache.infoHash}:${cache.name}`}`)

    const infoHash = cache?.infoHash || await getInfoHash(id)
    // Inspect after every await: a new preflight may have started while the previous
    // one was closing. The final lookup and ownership check are synchronous.
    let existing = infoHash ? this.torrents.find(torrent => torrent.infoHash === infoHash) : await this.get(structuredClone(id))
    while (existing?._seasonalMetadataInspection) {
      await waitForSeasonalMetadataInspection(this, infoHash)
      if (this.destroyed) return
      existing = this.torrents.find(torrent => torrent.infoHash === infoHash)
    }
    const currentTorrent = current && this.torrents.find(torrent => torrent.current)
    if (currentTorrent) await this.promoteTorrent(currentTorrent, true, !!existing)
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
      const deliveryIntentChanged = JSON.stringify(serializableDeliveryIntents(existing)) !== before
      // A fresh proof run swaps its File#done witness Set. Publish an empty/re-evaluated
      // payload immediately so a prior run's child mapping cannot remain live while this
      // torrent resumes; selection/observation then records only new completion events.
      if (bound && Array.isArray(existing.files)) this.publishSeasonalFileMappings(existing)
      if (deliveryIntentChanged || bound) {
        if (Array.isArray(existing.files)) {
          if (this.settings.torrentStreamedDownload) this.selectWantedFiles(existing)
          else this.observeSeasonalFileMappings(existing)
        }
      }
      if (deliveryIntentChanged) {
        await this.persistSeasonalDeliveryState(existing)
      }
      if (current) {
        existing.staging = false
        existing.seeding = false
        existing.current = current
        this.bumpTorrent(existing)
        this.dispatch('loaded', { id: existing.magnetURI, ...(existing.local ? { local: true } : {}), infoHash: existing.infoHash })
        if (existing.ready) this.torrentReady(existing)
      } else if (!rescan) this.dispatch('info', 'This torrent is already queued and downloading in the background...')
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

    const path = (typeof downloadPath === 'string' && downloadPath.trim())
      ? downloadPath.trim()
      : (this.settings.torrentPathNew || undefined)
    const torrent = await this.add(structuredClone(cache ?? id), {
      path,
      // Dangerous files never touch the disk, even through a boundary piece (`enforceTorrentSafety`).
      store: UnsafeFileGuardStore,
      announce: this.settings.trackers,
      bitfield: cache?._bitfield,
      deselect: this.settings.torrentStreamedDownload
    })
    torrent.current = current
    torrent.staging = !current
    torrent.date = new Date(Date.now() - 1_000).toUTCString()
    torrent._downloadPriority = torrent._downloadPriority || 'normal'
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
    this.bumpTorrent(torrent)
    // Publish staging as soon as the torrent object exists — don't wait for metadata ready.
    // Otherwise AutoGrab/UI never see the hash while magnets/HTTP resolve.
    if (torrent.staging && torrent.infoHash) this.dispatch('staging', torrent.infoHash)
    const timeout = setTimeout(() => {
      const seeders = torrent?.wires?.filter(wire => wire.isSeeder)?.length
      if (!this.destroyed && !torrent.destroyed && torrent.current && !torrent.progress && !torrent.ready && torrent.numPeers === 0 && this.networking !== 'offline') this.dispatchError('No peers found, try using a different torrent.')
      // `seeders` is already a count — reading `.length` off it yielded undefined, so this
      // branch silently never fired.
      else if (!this.destroyed && !torrent.destroyed && torrent.current && torrent.progress < .95 && isValidNumber(seeders) && seeders < 5 && isValidNumber(torrent.numPeers) && torrent.numPeers < 25 && this.networking !== 'offline') this.dispatch('info', 'Availability Warning! This release is poorly seeded and likely will have playback issues such as buffering!')
    }, 30_000)
    this.timeouts.push(timeout)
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
      if (torrent.staging && (!this.currentFile || this.currentFile.progress === 1)) {
        if (this.settings.torrentStreamedDownload) this.selectWantedFiles(torrent)
        else this.observeSeasonalFileMappings(torrent)
      }
      if (!rescan && torrent.progress < 1 && (!this.settings.torrentStreamedDownload || torrent.staging) && (torrent.length > await this.storageQuota(torrent.path))) this.dispatchError('File Too Big! This File Exceeds The Selected Drive\'s Available Space. Change Download Location In Torrent Settings To A Drive With More Space And Restart The App!')
      this.applyDownloadPriorities()
    })
    if (!torrent.ready) await new Promise(resolve => {
      if (torrent.destroyed) return resolve()
      torrent.once('ready', resolve)
    })
    if (this.destroyed || torrent.destroyed) return

    // The selection path also owns File#done listeners and exact-file proof publishing.
    // Streamed mode narrows the swarm; ordinary background mode intentionally keeps every
    // file selected, but still needs the same observation path to prove its requested child.
    if (torrent.staging) {
      if (this.settings.torrentStreamedDownload) this.selectWantedFiles(torrent)
      else this.observeSeasonalFileMappings(torrent)
    }

    let interval
    let dataStored = cache
    let torrentProgress = torrent.progress
    const torrentStore = this.torrentCache
    let deliveryState = ''
    const cacheBitfield = async (task = true) => {
      if (torrent.destroyed) clearInterval(interval)
      const intents = serializableDeliveryIntents(torrent)
      const dropped = serializedDroppedFileIndexes(torrent)
      const nextDeliveryState = JSON.stringify({ intents, dropped })
      if (torrent.destroyed || (task && torrentProgress === torrent.progress && deliveryState === nextDeliveryState)) return
      dataStored = {
        info: torrent.info,
        'url-list': torrent.urlList ?? [],
        'announce-list': (torrent.announce ?? []).map(url => [text2arr(url)]),
        _bitfield: torrent.bitfield?.buffer,
        ...(intents.length ? { seasonalDeliveryIntents: intents } : {}),
        ...(dropped.length ? { seasonalDroppedFileIndexes: dropped } : {}),
        cachedAt: dataStored?.cachedAt || Date.now(),
        updatedAt: Date.now()
      }
      torrentProgress = torrent.progress
      deliveryState = nextDeliveryState
      await torrentStore.set(torrent.infoHash, dataStored)
    }
    const wrapTorrent  = async () => {
      clearInterval(interval)
      await cacheBitfield(false)
      await this.promoteTorrent(torrent)
    }
    if (torrent.progress === 1) await wrapTorrent()
    else {
      interval = setInterval(cacheBitfield, 5_000)
      this.intervals.push(interval)
      interval.unref?.()
      // Persist the stage intent even when no piece has arrived yet. The previous
      // progress-only cache shortcut discarded it on restart, turning a narrow request
      // back into a whole-pack download.
      await cacheBitfield(false)
    }
    this.bindTracker(torrent)
    if (torrent.current) {
      this.dispatch('loaded', { id: torrent.magnetURI, ...(torrent.local ? { local: true } : {}), infoHash: torrent.infoHash })
      this.torrentReady(torrent)
    } else if (torrent.staging && torrent.progress < 1) {
      this.dispatch('staging', torrent.infoHash)
      this.applyDownloadPriorities()
    }

    torrent.once('done', wrapTorrent)
    torrent.once('close', wrapTorrent)
  }

  /** Persist staged-file intent immediately after a second target joins an active swarm. */
  async persistSeasonalDeliveryState (torrent) {
    if (!torrent?.infoHash || torrent.destroyed) return
    const existing = await this.torrentCache.get(torrent.infoHash)
    if (!existing?.infoHash) return
    const intents = serializableDeliveryIntents(torrent)
    const dropped = serializedDroppedFileIndexes(torrent)
    await this.torrentCache.set(torrent.infoHash, {
      ...existing,
      ...(intents.length ? { seasonalDeliveryIntents: intents } : {}),
      ...(dropped.length ? { seasonalDroppedFileIndexes: dropped } : {}),
      updatedAt: Date.now()
    })
  }

  /**
   * Marks a torrent for seeding, respecting seeding limits.
   * Removes oldest seeding torrent if limit exceeded.
   *
   * @param {import('webtorrent').Torrent} torrent - Torrent to seed.
   * @param {boolean} [swapping=false] - True when switching from the current torrent to an existing torrent.
   */
  async seedTorrent(torrent, swapping = false) {
    if (!torrent || torrent.destroyed) return
    let seedingOffset = 1
    const seedingLimit = this.settings.seedingLimit > SUPPORTS.maxSeeding ? SUPPORTS.maxSeeding : (this.settings.seedingLimit || 1)
    const seedingTorrents = this.torrents.filter(_torrent => _torrent.seeding && !_torrent.destroyed)
    if (!torrent.seeding && !torrent.destroyed) {
      if (seedingLimit > 1) {
        torrent.current = false
        torrent.staging = false
        torrent.seeding = true
        if (!swapping) seedingOffset++
        this.bumpTorrent(torrent)
        this.dispatch('seeding', torrent.infoHash)
        debug(`Seeding torrent: ${torrent.infoHash}`, torrent.magnetURI)
      } else seedingTorrents.push(torrent)
    }

    const offloadSeeds = (seedingTorrents.length + seedingOffset) - seedingLimit
    if (offloadSeeds > 0) {
      for (const completed of seedingTorrents.sort((a, b) => (b.ratio || 0) - (a.ratio || 0)).slice(0, offloadSeeds)) {
        await this.completeTorrent(completed)
      }
    }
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
      const seedingLimit = this.settings.seedingLimit > SUPPORTS.maxSeeding ? SUPPORTS.maxSeeding : (this.settings.seedingLimit || 1)
      if (torrent.progress < 1) {
        if (this.settings.torrentPersist || (seedingLimit > 1 && (this.torrents.filter(_torrent => (_torrent.seeding || _torrent.staging) && !_torrent.destroyed)?.length + (!swapping ? 1 : 0) < seedingLimit))) {
          torrent.current = false
          torrent.staging = true
          this.bumpTorrent(torrent)
          this.dispatch('staging', torrent.infoHash)
          debug(`Loaded torrent did not finish downloading, moving to staging: ${torrent.infoHash}`, torrent.magnetURI)
        } else this.completeTorrent(torrent)
      } else if (loaded) await this.seedTorrent(torrent, swapping)
      this.torrents.filter(_torrent => Array.isArray(_torrent.files)).forEach(_torrent => {
        this.selectWantedFiles(_torrent)
      })
    } else await this.seedTorrent(torrent, swapping)
    this.applyDownloadPriorities()
  }

  /**
   * Select the files this torrent was staged for, and deselect the rest.
   *
   * A batch ranks the same as a single episode, so AutoGrab picks whichever release is
   * actually better — but it must not then pull a 12-episode season to watch one. When
   * the stage carried a provider file index or wanted episodes and they resolve, only those
   * files download. Provider indexes use the original torrent.files coordinate system.
   *
   * Falls back to selecting everything whenever the answer is unclear: no wanted list,
   * unreadable names, or nothing matched. Downloading too much is a waste; downloading
   * nothing is a stuck torrent that never completes.
   *
   * @param {import('webtorrent').Torrent} torrent
   * @returns {boolean} true when a subset was applied
   */
  // Worker-owned evidence only. Renderer/persistent-cache objects cannot inject a
  // catalog reference. A recent native inspection may supply the same raw receipt;
  // otherwise the worker fetches it for an eligible file or ownership proof gap.
  seasonalCatalogReferences (torrent) {
    const references = new Map()
    const sessionId = torrent._seasonalProofSessionId
    const runId = torrent._seasonalProofRunId
    if (!sessionId || !runId || sessionId !== this.seasonalProofSessionId) return { pending: false, references }
    const cache = torrent._seasonalCatalogReferences || (torrent._seasonalCatalogReferences = new Map())
    const videoIndexes = torrent.files.flatMap((file, index) => videoRx.test(file.path || file.name || '') ? [index] : [])
    let pending = false
    for (const intent of normalizeStoredDeliveryIntents(torrent._seasonalDeliveryIntents)) {
      const binding = normalizedSeasonalProofBinding(intent?._seasonalProofBinding)
      if (binding?.sessionId !== sessionId || binding?.runId !== runId) continue
      const proof = normalizeSeasonalRuntimeProof(intent.runtimeProof, intent)
      if (!proof) continue
      if (!standaloneCatalogReferenceEligible(proof.candidate, proof.target, torrent) &&
          !sourceCatalogReferenceEligible(proof.candidate, proof.target, torrent) &&
          !(intent.extrasTarget && runtimeOwnershipCatalogReferenceEligible(proof.candidate, proof.target, torrent))) continue
      const key = JSON.stringify([sessionId, runId, proof])
      let entry = cache.get(key)
      if (!entry) {
        const inspected = this._seasonalInspectionReferences?.get(proof, torrent)
        if (inspected) {
          entry = { pending: false, reference: inspected }
          cache.set(key, entry)
          references.set(`${proof.target.anilistId}:${proof.target.nextEpisode}`, inspected)
          continue
        }
        const selectedFileIndexes = standaloneCatalogReferenceEligible(proof.candidate, proof.target, torrent)
          ? videoIndexes
          : seasonalManifestIntentFileSelection(torrent, intent, { target: proof.target, candidate: proof.candidate }).selectedFileIndexes
        const ordinary = verifyBenchmarkTorrentManifest(proof.candidate, proof.target, torrent, { selectedFileIndexes })
        const ordinaryNeeded = needsCatalogReference(proof.candidate, proof.target, torrent, ordinary)
        const ownershipNeeded = intent.extrasTarget && needsRuntimeOwnershipCatalogReference(proof.candidate, proof.target, torrent, ordinary)
        if (!ordinaryNeeded && !ownershipNeeded) continue
        entry = { pending: true, reference: null }
        cache.set(key, entry)
        const controller = new AbortController()
        const abort = () => controller.abort()
        torrent.once('close', abort)
        const fetchReference = ordinaryNeeded ? fetchCatalogReference : fetchRuntimeOwnershipCatalogReference
        fetchReference(proof.candidate, { target: proof.target, manifest: torrent, fetchImpl: fetchCatalogReferencePage, signal: controller.signal })
          .then(reference => enrichBaseSeriesMapping(reference, proof.candidate, proof.target, torrent,
            { fetchImpl: fetchCatalogReferencePage, signal: controller.signal })).then(reference => {
          entry.reference = reference
          entry.pending = false
          if (this.destroyed || torrent.destroyed || torrent._seasonalProofSessionId !== sessionId ||
              torrent._seasonalProofRunId !== runId || this.seasonalProofSessionId !== sessionId) return
          if (this.settings.torrentStreamedDownload) this.selectWantedFiles(torrent)
          else this.observeSeasonalFileMappings(torrent)
        }).finally(() => torrent.removeListener('close', abort)).catch(error => debug('Catalog reference failed', error))
      }
      if (entry.pending) pending = true
      else if (entry.reference) references.set(`${proof.target.anilistId}:${proof.target.nextEpisode}`, entry.reference)
    }
    return { pending, references }
  }

  selectWantedFiles(torrent) {
    if (!torrent || torrent.destroyed || !Array.isArray(torrent.files)) return false
    const indexedFiles = torrent.files
      .map((file, index) => ({ file, index }))
      .filter(({ file }) => !file._destroyed)
    if (!indexedFiles.length) return false

    const catalog = this.seasonalCatalogReferences(torrent)
    if (catalog.pending) {
      for (const { file } of indexedFiles) file.deselect()
      torrent._wantedFileIndexes = new Set()
      return true
    }

    const names = torrent.files.map((file) => file?.path || file?.name || '')
    const liveIndexes = new Set(indexedFiles.map(({ index }) => index))
    const videoIndexes = indexedFiles.flatMap(({ file, index }) => videoRx.test(file.path || file.name || '') ? [index] : [])
    const intents = normalizeStoredDeliveryIntents(torrent._seasonalDeliveryIntents)
    if (!intents.length) {
      torrent._wholePackFallback = false
      torrent._seasonalSelectionVetoed = false
      torrent._seasonalSelectionVetoedTargets = []
      torrent._seasonalSelectionVetoReason = null
      torrent._usedFileIndexHint = false
      torrent._fileIndexHintStatuses = []
      torrent._wantedFileIndexes = null
      for (const { file } of indexedFiles) file.select()
      this.publishSeasonalFileMappings(torrent)
      return false
    }

    const dropped = new Set(serializedDroppedFileIndexes(torrent))
    const keep = new Set()
    const hintStatuses = []
    let usedFileIndexHint = false
    let wholePackFallback = false
    let fallbackToVideoSet = false
    const intentSelections = []
    for (const intent of intents) {
      const proof = normalizeSeasonalRuntimeProof(intent?.runtimeProof, intent)
      const selection = seasonalManifestIntentFileSelection(
        { infoHash: torrent.infoHash, name: torrent.name, files: torrent.files },
        intent,
        { target: proof?.target, candidate: proof?.candidate,
          catalogReference: catalog.references.get(`${proof?.target.anilistId}:${proof?.target.nextEpisode}`) }
      )
      intentSelections.push(selection)
      if (selection.fileIndexHintStatus !== 'absent') hintStatuses.push(selection.fileIndexHintStatus)
      if (selection.usedFileIndexHint) usedFileIndexHint = true
      const matches = selection.selectedFileIndexes
      const selectionVetoed = selection.selectionVetoed
      const liveMatches = matches.filter((index) => liveIndexes.has(index) && videoRx.test(names[index]))
      if (!liveMatches.length) {
        // Nothing in this *one* intent resolved. Do not let another request's provider hint
        // stand in for it; this is exactly the cross-target bug the intent list prevents.
        // This also covers a path-only provider request whose literal path disappeared from
        // the manifest. Selecting no video leaves an apparently queued torrent permanently
        // stuck; one video is still the safe fallback even though it is not a multi-file
        // "whole pack" for reporting purposes.
        if (!selectionVetoed && (intent.wantedEpisodes.length || intent.fileIndexHints?.length) && videoIndexes.length) {
          fallbackToVideoSet = true
          if (videoIndexes.length > 1) wholePackFallback = true
        }
        continue
      }
      for (const index of liveMatches) {
        // A removed row is a user decision about this concrete file, not an episode-number
        // heuristic. Keeping the raw index prevents a Torrentio S00E02 mapping from being
        // reselected as target episode 1 after pause/resume.
        if (!dropped.has(index)) keep.add(index)
      }
    }

    const hasSelectionVetoed = !seasonalWholePackFallbackIsSafe(intentSelections)
    if (fallbackToVideoSet && !hasSelectionVetoed) {
      // A fallback remains visible in activity/reporting. It is a liveness choice, never
      // evidence that every selected video matches the target.
      keep.clear()
      for (const index of videoIndexes) if (!dropped.has(index)) keep.add(index)
    } else if (hasSelectionVetoed) {
      // Another intent may have no parseable filename, but it must not turn a target whose
      // only apparent files were contradictory into a whole-pack download. Keep any valid
      // sibling intent's files; an all-vetoed swarm remains visibly non-viable and can be
      // retried when a later stage supplies a valid target/path.
      wholePackFallback = false
    }
    torrent._wholePackFallback = wholePackFallback
    torrent._seasonalSelectionVetoed = hasSelectionVetoed && keep.size === 0
    torrent._seasonalSelectionVetoedTargets = intents.flatMap((intent, index) =>
      intentSelections[index]?.selectionVetoed ? [normalizeSeasonalTargetReference(intent)].filter(Boolean) : [])
    torrent._seasonalSelectionVetoReason = torrent._seasonalSelectionVetoed ? 'selection_vetoed' : null
    torrent._usedFileIndexHint = usedFileIndexHint
    torrent._fileIndexHintStatuses = [...new Set(hintStatuses)]
    /**
     * The intent, kept for the download list to report — deliberately not read back off
     * `torrent._selections` later.
     *
     * Piece selection is not a record of what the user asked for. It is emptied wholesale
     * while a torrent is paused for priority, narrowed to one file during streamed playback,
     * and files share boundary pieces, so deselecting a neighbour truncates the selection of
     * a file nobody deselected. A list built from it would show episodes dropping out of
     * their own download every time something else took the bandwidth.
     */
    torrent._wantedFileIndexes = keep
    indexedFiles.forEach(({ file, index }) => {
      // Only video files are ever dropped. Fonts and external subtitle tracks carry no
      // episode number and are kilobytes — deselecting them saves nothing and renders
      // the episode we did download without its styling.
      if (keep.has(index) || !videoRx.test(file.path || file.name || '')) file.select()
      else file.deselect()
    })
    this.bindSeasonalFileMappingEvents(torrent)
    this.publishSeasonalFileMappings(torrent)
    debug(`Selected ${keep.size}/${indexedFiles.length} ${usedFileIndexHint ? 'provider-path' : 'episode'} file(s) for ${intents.map((intent) => intent.wantedEpisodes.join(',')).join(';')}: ${torrent.infoHash}`)
    return true
  }

  /**
   * Background mode does not deselect the rest of a pack, but AutoGrab still needs a
   * completion listener for the exact files it requested.  Treat all video files as live
   * candidates here; the target-file helper and independent oracle remain responsible for
   * rejecting anything other than one explicit, selected target file.
   *
   * @param {import('webtorrent').Torrent} torrent
   */
  observeSeasonalFileMappings (torrent) {
    if (!torrent || torrent.destroyed || !Array.isArray(torrent.files)) return
    const proofBinding = normalizedSeasonalProofBinding({
      sessionId: torrent._seasonalProofSessionId,
      runId: torrent._seasonalProofRunId
    })
    if (!proofBinding || proofBinding.sessionId !== this.seasonalProofSessionId) return
    const intents = normalizeStoredDeliveryIntents(torrent._seasonalDeliveryIntents)
    const hasProofBearingTarget = intents.some((intent) =>
      normalizedSeasonalProofBinding(intent?._seasonalProofBinding)?.sessionId === proofBinding.sessionId &&
      normalizedSeasonalProofBinding(intent?._seasonalProofBinding)?.runId === proofBinding.runId &&
      normalizeSeasonalTargetReference(intent) &&
      normalizeSeasonalRuntimeProof(intent?.runtimeProof, intent)
    )
    if (!hasProofBearingTarget) return
    if (!(torrent._wantedFileIndexes instanceof Set)) {
      torrent._wantedFileIndexes = new Set(torrent.files.flatMap((file, index) =>
        file && !file._destroyed && videoRx.test(file.path || file.name || '') ? [index] : []
      ))
    }
    this.bindSeasonalFileMappingEvents(torrent)
    this.publishSeasonalFileMappings(torrent)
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
    const catalog = this.seasonalCatalogReferences(torrent)
    if (catalog.pending) return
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
    const preliminary = seasonalManifestTargetFileMappings(torrent.files, proofIntents, {
      infoHash: torrent.infoHash,
      selectedFileIndexes: selected,
      catalogReferences: catalog.references
    }).mappings
    const intentsByTarget = new Map()
    for (const intent of proofIntents) {
      const target = normalizeSeasonalTargetReference(intent)
      if (!target) continue
      const key = `${target.targetMediaId}:${target.targetEpisode}`
      const group = intentsByTarget.get(key) || []
      group.push(intent)
      intentsByTarget.set(key, group)
    }
    const proofByTarget = new Map()
    for (const [key, targetIntents] of intentsByTarget) {
      const proofs = new Map()
      for (const intent of targetIntents) {
        const proof = normalizeSeasonalRuntimeProof(intent?.runtimeProof, intent)
        if (proof) proofs.set(JSON.stringify(proof), proof)
      }
      // Two frozen source snapshots for one target are not a consensus. Do not let the
      // last intent silently choose which title/season evidence certifies its file.
      if (proofs.size === 1) proofByTarget.set(key, [...proofs.values()][0])
    }
    const manifest = {
      infoHash: torrent.infoHash,
      name: torrent.name,
      files: torrent.files.map((file) => ({
        path: file?.path || file?.name || '',
        name: file?.name || '',
        length: file?.size ?? file?.length
      }))
    }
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
      if (!file?.done || !doneIndexes.has(mapping.fileIndex)) continue
      const proof = proofByTarget.get(`${mapping.targetMediaId}:${mapping.targetEpisode}`)
      if (!proof) continue
      const fileHash = fileHashFor(torrent.infoHash, file.name, file.size ?? file.length)
      if (collidingHashes.has(fileHash)) continue
      const outcome = verifySeasonalRuntimeFileMapping(proof.candidate, proof.target, manifest, mapping.fileIndex, {
        catalogReference: catalog.references.get(`${mapping.targetMediaId}:${mapping.targetEpisode}`)
      })
      if (outcome.verdict !== 'verified') continue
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
   * What is actually being downloaded out of this torrent, one row per video file.
   *
   * The tracked unit the user cares about is an episode, not a torrent: a batch is not one
   * opaque 12-episode blob, and a progress bar over the whole pack answers none of the
   * questions someone watching a season asks. `selectWantedFiles` already narrows the
   * selection to the wanted files, so this is mostly a matter of reporting what it did.
   *
   * Three details that are easy to get wrong:
   *
   * - **`done` comes from the client, never from the percentage.** WebTorrent sets `File.done`
   *   from the file's own `done` event. Piece boundaries straddle files, so a file's byte
   *   range can read 100% while its last piece is still in flight — good enough for a bar,
   *   never good enough to tell someone their episode is ready to play.
   * The transform itself lives in `describeEpisodeFiles` so it can be tested without a swarm;
   * this is only the part that knows where a torrent keeps its staged intent.
   *
   * @param {import('webtorrent').Torrent} torrent
   * @returns {import('@/modules/anime/episodeFiles.js').EpisodeFileRow[]}
   */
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

  /**
   * Marks the torrent as complete, handles persistence or cache removal, and removes it from the client.
   *
   *  @param torrent the torrent to complete
   */
  async completeTorrent(torrent) {
    torrent.current = false
    torrent.staging = false
    torrent.seeding = false
    if (!this.settings.torrentPersist) await this.torrentCache.delete(torrent.infoHash)
    else {
      const stats = { infoHash: torrent.infoHash, name: torrent.name, size: torrent.length, progress: torrent.progress, magnetURI: torrent.magnetURI, date: new Date(Date.now() - 1_000).toUTCString(), incomplete: torrent.progress < 1 }
      this.completed = Array.from(new Map([...(this.completed || []), stats].map(item => [item.infoHash, item])).values())
      this.dispatch('completed', stats)
    }
    debug(`Completed torrent: ${torrent.infoHash}:${this.settings.torrentPersist}`)
    torrent._removal = true
    await this.remove(torrent, { destroyStore: !this.settings.torrentPersist })
  }

  /**
   * Pause lower-priority staging downloads so higher-priority ones get bandwidth.
   * high > normal > low; only the highest present tier downloads at once.
   */
  applyDownloadPriorities () {
    if (this.destroyed) return
    const rank = { high: 3, normal: 2, low: 1 }
    const downloading = this.torrents.filter(t => !t.destroyed && t.staging && (t.progress ?? 0) < 1)
    if (!downloading.length) return
    const maxRank = Math.max(...downloading.map(t => rank[t._downloadPriority || 'normal'] || 2))
    for (const torrent of downloading) {
      const p = torrent._downloadPriority || 'normal'
      const active = (rank[p] || 2) === maxRank
      torrent._priorityPaused = !active
      if (!Array.isArray(torrent.files)) continue
      // Resuming must not re-select the whole pack — go back through the same episode
      // filter, so a deprioritised batch returns to its wanted files and nothing more.
      if (active) this.selectWantedFiles(torrent)
      else for (const file of torrent.files) {
        if (!file._destroyed) file.deselect()
      }
      try {
        if (active) torrent.resume()
        else torrent.pause()
      } catch (_) {}
    }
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
      } case 'inspect_seasonal_candidate': {
        const { id, request } = data.data || {}
        if (typeof id !== 'string' || !id || !request?.item || !request?.target) break
        this._seasonalInspections ||= new Map()
        if (this._seasonalInspections.has(id)) break
        const controller = new AbortController()
        this._seasonalInspections.set(id, controller)
        try {
          const result = await inspectSeasonalCandidate(this, request, { signal: controller.signal })
          if (!controller.signal.aborted) {
            this._seasonalInspectionReferences ||= createSeasonalInspectionReferenceCache()
            this._seasonalInspectionReferences.remember(seasonalRuntimeProofForCandidate(request.target, request.item), result)
          }
          if (!controller.signal.aborted) this.dispatch('seasonal_inspection_done', { id, result })
        } catch (error) {
          if (!controller.signal.aborted) this.dispatch('seasonal_inspection_done', { id, error: String(error?.message || error) })
        } finally {
          this._seasonalInspections.delete(id)
        }
        break
      } case 'cancel_seasonal_inspection': {
        this._seasonalInspections?.get(data.data?.id)?.abort()
        break
      } case 'rescan': {
        this.dispatch('info', 'Rescanning the torrent cache, this will take a moment...')
        const excludeHashes = new Set([...this.torrents.map(torrent => torrent.infoHash), ...(this.completed || []).map(torrent => torrent.infoHash)].filter(Boolean))
        const torrents = []
        for await (const torrent of this.torrentCache.entries()) {
          if (!excludeHashes.has(torrent.infoHash)) torrents.push(torrent)
        }
        let missingCount = 0
        let removedCount = 0
        for (const torrent of torrents) {
          if ((await getProgressAndSize(torrent))?.progress < 1 && this.settings.torrentPersist) {
            missingCount++
            this.addTorrent(torrent, torrent, false, true)
          }
          else if (await this.torrentCache.exists(torrent.name, this.torrentPath)) {
            missingCount++
            const torrentStats = await getProgressAndSize(torrent)
            const verified = await hasIntegrity(torrent, this.torrentPath)
            const stats = { infoHash: torrent.infoHash, name: torrent.name, size: torrentStats.size, progress: torrentStats.progress, magnetURI: torrent.magnetURI, date: new Date(Date.now() - 1_000).toUTCString(), incomplete: torrentStats.progress < 1 || !verified, missing_pieces: !verified }
            this.completed = Array.from(new Map([...(this.completed || []), stats].map(item => [item.infoHash, item])).values())
            this.dispatch('completed', stats)
          } else {
            removedCount++
            await this.torrentCache.delete(torrent.infoHash)
            await this.torrentCache.delete(torrent.name, this.torrentPath)
          }
        }
        this.dispatch('rescan_done')
        this.dispatch('info', `Rescan complete: ${missingCount} missing torrents found, ${removedCount} removed from cache.`)
        break
      } case 'settings': {
        this.settings = { ...data.data }
        this.throttleDownload(this.settings.downloadLimit)
        this.throttleUpload(this.settings.uploadLimit)
        this.player = this.settings.playerPath
        this.torrentPath = this.settings.torrentPathNew || (SUPPORTS.isAndroid ? this.TMPDIR : TMP) || ''
        this.torrentCache = new Cache(this.torrentPath)
        break
      } case 'current': {
        if (data.data) {
          const torrent = await this.get(data.data.current.infoHash)
          if (!torrent || torrent.destroyed) return
          const found = torrent.files.find(file => file.path === data.data.current.path)
          if (!found || found._destroyed) return
          if (this.playerProcess) {
            this.playerProcess.kill()
            this.playerProcess = null
          }
          if (this.currentFile) {
            this.currentFile.removeAllListeners('stream')
            this.currentFile.removeAllListeners('iterator')
            if (this.settings.torrentStreamedDownload && !this.currentFile._destroyed && found.progress < 1) this.currentFile.deselect()
          }
          if (this.settings.torrentStreamedDownload && found.progress < 1) {
            this.torrents.filter(_torrent => (_torrent.staging || _torrent.seeding) && Array.isArray(_torrent.files)).forEach(_torrent => {
              _torrent.files.forEach(file => {
                if (!file._destroyed) file.deselect()
              })
            })
          }
          this.metadata?.destroy?.()
          this.metadata = null
          found.select()
          if (this.settings.torrentStreamedDownload && (found.length > await this.storageQuota(torrent.path))) this.dispatchError('File Too Big! This File Exceeds The Selected Drive\'s Available Space. Change Download Location In Torrent Settings To A Drive With More Space And Restart The App!')

          if (this.settings.torrentStreamedDownload) {
            if (this._checkProgress) {
              const lastTorrent = this.torrents.find(torrent => torrent.current)
              if (lastTorrent) lastTorrent.off('download', this._checkProgress)
            }
            this._checkProgress = () => {
              if (this.currentFile !== found || this.destroyed) torrent.off('download', this._checkProgress)
              else if (this.currentFile.progress === 1) {
                debug('Current file has completed its streamed download... resuming queued torrents.', found.path)
                this.torrents.filter(_torrent => Array.isArray(_torrent.files) && _torrent.infoHash !== torrent.infoHash).forEach(_torrent => {
                  _torrent.files.forEach(file => {
                    if (!file._destroyed) file.select()
                  })
                })
                torrent.off('download', this._checkProgress)
              }
            }
            torrent.on('download', this._checkProgress)
          }
          this.currentFile = found

          const currentTorrent = this.torrents.find(_torrent => _torrent.current)
          if (currentTorrent) {
            currentTorrent.current = false
            this.bumpTorrent(currentTorrent)
          }
          torrent.current = true
          this.bumpTorrent(torrent)
          if (!(data.data.external && (SUPPORTS.isAndroid || this.player))) {
            this.metadata = new Metadata(this, found)
            this.findSubtitleFiles(found)
            this.findFontFiles(found)
          } else this.dispatch('externalReady')
        }
        break
      } case 'externalPlay': {
        const startTime = Date.now()
        const found = this.torrents.find(_torrent => _torrent.current)?.files?.find(file => file.path === data.data.current.path)
        if (!found) return
        this.ipc.removeAllListeners('external-close')
        if (this.playerProcess) {
          this.playerProcess.removeAllListeners('close')
          this.playerProcess.kill()
          this.playerProcess = null
        }
        if (this.player) {
          this.playerProcess = spawn(this.player, ['' + new URL('http://localhost:' + this.server.address().port + found.streamURL)])
          this.playerProcess.stdout.on('data', () => {})
          this.playerProcess.once('close', () => {
            if (this.destroyed) return
            this.playerProcess = null
            const seconds = (Date.now() - startTime) / 1000
            this.dispatch('externalWatched', seconds)
          })
        } else if (SUPPORTS.isAndroid) this.dispatch('androidExternal', `intent://localhost:${this.server.address().port}${found.streamURL}#Intent;type=video/any;scheme=http;end;`)
        break
      } case 'torrent': {
        const hash = data.data && data.data.hash
        const dataID = data.data && data.data.id
        const torrentID = data.data.base64 ? new Uint8Array(Buffer.from(dataID, 'base64')) : dataID
        const cache = await this.torrentCache.get(hash || (await getInfoHash(torrentID)))
        if (!cache?.infoHash && data.data.magnet) this.dispatch('info', 'A Magnet Link has been detected and is being processed. Files will be loaded shortly...')
        this.addTorrent(torrentID, cache, true)
        break
      } case 'stage': {
        const hash = data.data && data.data.hash
        const torrentID = data.data && data.data.id
        const downloadPath = data.data && data.data.path
        const episodes = data.data && data.data.episodes
        const fileIndexHints = normalizeFileIndexHints(data.data?.fileIndexHints)
        const target = normalizeSeasonalTargetReference(data.data)
        const seasonHint = Number(data.data?.seasonHint)
        const runtimeProof = normalizeSeasonalRuntimeProof(data.data?.runtimeProof, target)
        const seasonalProofSessionId = normalizedSeasonalProofToken(data.data?.seasonalProofSessionId)
        const seasonalProofRunId = normalizedSeasonalProofToken(data.data?.seasonalProofRunId)
        const hasProofRun = !!(seasonalProofSessionId && seasonalProofRunId)
        const stageOpts = data.data?.extrasTarget || fileIndexHints.length || target || runtimeProof || hasProofRun || (Number.isFinite(seasonHint) && seasonHint > 0)
          ? {
              ...(data.data?.extrasTarget ? { extrasTarget: true, ...(data.data.extrasKind ? { extrasKind: data.data.extrasKind } : {}) } : {}),
              ...(target || {}),
              ...(Number.isFinite(seasonHint) && seasonHint > 0 ? { seasonHint } : {}),
              ...(runtimeProof ? { runtimeProof } : {}),
              ...(hasProofRun ? { seasonalProofSessionId, seasonalProofRunId } : {}),
              ...(fileIndexHints.length ? { fileIndexHints } : {})
            }
          : undefined
        try {
          // Renderer-side AutoGrab normally verifies direct metadata before this port
          // boundary. Keep the same fail-closed check here as the final authority: a
          // compromised/stale renderer message must not make WebTorrent join a swarm whose
          // parsed info hash differs from the selected candidate's identity. Byte payloads
          // and magnets need separate checks: a magnet has no bytes yet, but its btih is a
          // local, parseable swarm identity and must agree before WebTorrent contacts peers.
          const isSeasonalAutoGrabStage = !!(target || runtimeProof || hasProofRun)
          if (isSeasonalAutoGrabStage) {
            const identity = await validateAutoGrabStagePayload(torrentID, hash)
            if (!identity.ok) {
              // AutoGrab sends direct metadata as verified bytes and fallback swarms as an
              // expected-hash magnet. Accepting any other string here would re-open the URL
              // swap that the renderer-side resolver just closed.
              throw new Error(`Refusing staged ${identity.kind === 'magnet' ? 'magnet' : 'torrent payload'}: ${identity.reason || 'torrent_identity_unverified'}`)
            }
          }
          const expectedInfoHash = normalizeTorrentInfoHash(hash)
          const cache = await this.torrentCache.get(expectedInfoHash || hash || (await getInfoHash(torrentID)))
          await this.addTorrent(torrentID, cache, false, false, downloadPath, episodes, stageOpts)
        } catch (e) {
          this.dispatchError(e)
        }
        break
      } case 'complete': {
        const cache = await this.torrentCache.get(data.data)
        if (cache?.infoHash) {
          if (!this.settings.torrentPersist) await this.torrentCache.delete(data.data)
          else {
            const torrentStats = await getProgressAndSize(cache)
            const stats = { infoHash: cache.infoHash, name: cache.name, size: torrentStats.size, progress: torrentStats.progress, magnetURI: cache.magnetURI, date: new Date(Date.now() - 1_000).toUTCString(), incomplete: torrentStats.progress < 1 }
            this.completed = Array.from(new Map([...(this.completed || []), stats].map(item => [item.infoHash, item])).values())
            this.dispatch('completed', stats)
          }
          const completed = this.torrents.find(torrent => torrent.infoHash === cache.infoHash)
          debug(`Completed torrent: ${completed?.infoHash}`)
          if (completed) {
            completed._removal = true
            await this.remove(completed, { destroyStore: !this.settings.torrentPersist })
          }
        }
        break
      } case 'stage_all': {
        for (const hash of data.data) {
          const cache = await this.torrentCache.get(hash)
          if (cache) this.addTorrent(cache, cache)
          else this.dispatch('untrack', hash)
        }
        debug('Loaded staging torrents:', JSON.stringify(data.data))
        break
      } case 'seed_all': {
        for (const hash of data.data) {
          const cache = await this.torrentCache.get(hash)
          if (cache && await this.torrentCache.exists(cache.name, this.torrentPath)) this.addTorrent(cache, cache)
          else this.dispatch('untrack', hash)
        }
        debug('Loaded seeding torrents:', JSON.stringify(data.data))
        break
      } case 'complete_all': {
        const stats = await Promise.all(data.data.map(async (hash) => {
          const cache = await this.torrentCache.get(hash)
          if (!cache?.infoHash || !(await this.torrentCache.exists(cache.name, this.torrentPath))) {
            this.dispatch('untrack', hash)
            return null
          }
          const torrentStats = await getProgressAndSize(cache)
          const verified = await hasIntegrity(cache, this.torrentPath)
          return { infoHash: cache.infoHash, name: cache.name, size: torrentStats.size, progress: torrentStats.progress, magnetURI: cache.magnetURI, date: new Date(Date.now() - 1_000).toUTCString(), incomplete: torrentStats.progress < 1 || !verified, missing: !verified }
        }))
        this.completed = Array.from(new Map([...(this.completed || []), ...(stats.filter(Boolean) || [])].map(item => [item.infoHash, item])).values())
        this.dispatch('completedStats', this.completed.reverse())
        debug('Loaded completed torrents:', JSON.stringify(data.data))
        break
      } case 'unload': {
        if (!data.data && this.torrents.find(torrent => torrent.current)) {
          this.currentFile = null
          const current = this.torrents.find(torrent => torrent.current)
          const cache = await this.torrentCache.get(current.infoHash)
          const seedingLimit = this.settings.seedingLimit > SUPPORTS.maxSeeding ? SUPPORTS.maxSeeding : (this.settings.seedingLimit || 1)
          if (this.settings.torrentPersist || (seedingLimit > 1 && (this.torrents.filter(_torrent => (_torrent.seeding || _torrent.staging) && !_torrent.destroyed)?.length + 1 < seedingLimit))) {
            current._removal = true
            await this.remove(current, { destroyStore: false })
            if (cache) {
              this.dispatch('loaded', {})
              this.addTorrent(cache, cache)
            }
          } else {
            current._removal = true
            this.dispatch('loaded', {})
            this.torrentCache.delete(current.infoHash)
            await this.remove(current, { destroyStore: true })
          }
        } else if (data.data) {
          const cache = await this.torrentCache.get(data.data?.infoHash || (data.data?.hash && data.data?.torrent) || (await getInfoHash(data.data?.torrent || data.data)))
          if (cache?.infoHash) {
            const torrentStats = await getProgressAndSize(cache)
            const stats = { infoHash: cache.infoHash, name: cache.name, size: torrentStats.size, progress: torrentStats.progress, magnetURI: cache.magnetURI, date: new Date(Date.now() - 1_000).toUTCString(), incomplete: torrentStats.progress < 1 }
            this.completed = Array.from(new Map([...(this.completed || []), stats].map(item => [item.infoHash, item])).values())
            if (data.data?.hash) {
              const unload = this.torrents.find(torrent => torrent.infoHash === data.data.torrent)
              if (unload) {
                unload._removal = true
                await this.remove(unload, { destroyStore: !this.settings.torrentPersist })
              }
            }
            this.dispatch('completed', stats)
          }
        }
        break
      } case 'pause': {
        // Soft-stop: keep files + cache, move into completed (incomplete if unfinished).
        const hash = data.data
        const torrent = this.torrents.find(t => t.infoHash === hash)
        const cache = await this.torrentCache.get(hash)
        if (!torrent && !cache?.infoHash) break
        const infoHash = torrent?.infoHash || cache.infoHash
        const torrentStats = torrent
          ? { progress: torrent.progress, size: torrent.length }
          : await getProgressAndSize(cache)
        const progress = torrent?.progress ?? torrentStats.progress ?? 0
        const stats = {
          infoHash,
          name: torrent?.name || cache.name,
          size: torrent?.length || torrentStats.size,
          progress,
          magnetURI: torrent?.magnetURI || cache.magnetURI,
          date: new Date(Date.now() - 1_000).toUTCString(),
          incomplete: progress < 1,
          paused: true
        }
        this.completed = Array.from(new Map([...(this.completed || []), stats].map(item => [item.infoHash, item])).values())
        this.dispatch('completed', stats)
        if (torrent) {
          if (torrent.current) {
            this.currentFile = null
            this.dispatch('loaded', {})
          }
          torrent.current = false
          torrent.staging = false
          torrent.seeding = false
          torrent._removal = true
          await this.remove(torrent, { destroyStore: false })
        }
        this.applyDownloadPriorities()
        break
      } case 'set_priority': {
        const hash = data.data?.hash
        const priority = data.data?.priority
        if (!hash || !['high', 'normal', 'low'].includes(priority)) break
        const torrent = this.torrents.find(t => t.infoHash === hash)
        if (!torrent || torrent.destroyed) break
        torrent._downloadPriority = priority
        this.applyDownloadPriorities()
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
        const torrent = this.torrents.find(t => t.infoHash === hash)
        if (!torrent || torrent.destroyed || !Array.isArray(torrent.files)) break
        const file = torrent.files[index]
        if (!file || file._destroyed) break
        const dropped = new Set(serializedDroppedFileIndexes(torrent))
        dropped.add(index)
        torrent._seasonalDroppedFileIndexes = dropped
        // Re-derive from per-target intents. Do not infer an episode number from the file:
        // provider numbering may call the first OVA S00E02, and removing "episode 2" would
        // leave the target-1 request alive to reselect this exact file on resume.
        this.selectWantedFiles(torrent)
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
          await this.persistSeasonalDeliveryState(torrent)
        }
        break
      } case 'untrack': {
        // Payload: hash string (destroy files) or { hash, destroyStore }.
        const payload = data.data
        const hash = typeof payload === 'string' ? payload : payload?.hash
        const destroyStore = typeof payload === 'object' && payload != null ? payload.destroyStore !== false : true
        if (!hash) break
        const active = this.torrents.find(torrent => torrent.infoHash === hash)
        if (active) {
          active._removal = true
          if (active.current) {
            this.currentFile = null
            this.dispatch('loaded', {})
          }
          await this.torrentCache.delete(active.infoHash)
          await this.remove(active, { destroyStore })
        } else if (this.completed?.find(torrent => torrent.infoHash === hash)) {
          const completed = this.completed.find(torrent => torrent.infoHash === hash)
          await this.torrentCache.delete(hash)
          if (destroyStore && completed?.name) {
            await this.torrentCache.delete(completed.name, this.torrentPath)
          }
          this.completed = (this.completed || []).filter(torrent => torrent.infoHash !== hash)
        }
        this.dispatch('untrack', hash)
        break
      } case 'reannounce': {
        const reannounce = this.torrents.find(torrent => torrent.infoHash === data.data)
        if (!this.destroyed && !reannounce.destroyed) {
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
      }
    }
  }

  /**
   * Binds an HTTP tracker client to the given torrent to update seeder/leecher counts.
   * Overrides the torrent's `destroy` method to ensure the tracker client is cleaned up.
   *
   * @param {import('webtorrent').Torrent} torrent - Torrent to bind the tracker to.
   */
  bindTracker(torrent) {
    if (!torrent?.infoHash || torrent.destroyed || torrent.tracker || !torrent.client?.peerId || !(torrent.announce || []).length) return

    const client = new Client({
      infoHash: torrent.infoHash,
      announce: torrent.announce,
      peerId: torrent.client.peerId,
      port: this.torrentPort
    })

    client.on('update', (data) => {
      // Only update if it's a new/better tracker report, typically it will lean toward favoring a specific url and sticking with it.
      if (!torrent.trackerUrl || (torrent.trackerUrl === data.announce) || (torrent.seeders <= data.complete)) {
        torrent.seeders = data.complete
        torrent.leechers = data.incomplete
        torrent.trackerUrl = data.announce
        debug(`Updated seeders and leechers:`, JSON.stringify({ name: torrent.name, infoHash: torrent.infoHash, seeders: torrent.seeders, leechers: torrent.leechers, trackerUrl: torrent.trackerUrl, complete: data.complete, incomplete: data.incomplete }))
      }
    })
    client.start()

    torrent.tracker = client
    const _destroy = torrent.destroy.bind(torrent)
    torrent.destroy = (opts, cb) => {
      if (torrent.tracker) {
        torrent.tracker.stop()
        torrent.tracker.destroy()
        torrent.tracker = null
      }
      return _destroy(opts, cb)
    }
    torrent.once('done', () => client.complete())
    torrent.once('close', () => client.complete())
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
  async _scrape({ id, infoHashes, receipt = false, source = 'nyaa' }) {
    // A tracker that keeps missing its deadline is skipped for a while (trackerHealth.js): said once, here and in the log.
    trackerHealth.onOutage ||= (host) => {
      const minutes = Math.round(TRACKER_OUTAGE_COOLDOWN_MS / 60_000)
      debug(`Tracker ${host} is not answering seeder checks; skipped for ${minutes} min`)
      this.dispatch('warn', `Tracker ${host} is not answering, so its seeder counts are unknown for the next ${minutes} minutes.`)
    }
    // 'public': AutoGrab's second look at listing zeros, on this client's own allowlisted trackers (seeder-scrape-v5).
    if (receipt && source === 'public') {
      let result = null
      try { result = await fetchPublicScrape(infoHashes, { clientTrackers: this.settings.trackers }) } catch (err) { debug('Public tracker scrape failed: ' + errorToString(err)) }
      this.dispatch('scrape_done', { id, result })
      return { id, result }
    }
    if ((source !== 'nyaa' && source !== 'sukebei') || (!receipt && source !== 'nyaa')) {
      this.dispatch('scrape_done', { id, result: null })
      return { id, result: null }
    }
    if (receipt) {
      const result = await fetchSeederScrape(infoHashes, { fetchImpl: fetchSeederScrapeResponse, source, health: trackerHealth })
      this.dispatch('scrape_done', { id, result })
      return { id, result }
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
    console.error('Error: ' + error, e)
    for (const exclude of ['WebSocket', 'User-Initiated Abort, reason=', 'Connection failed.']) {
      if (error.startsWith(exclude)) return
    }
    this.dispatch('error', error)
  }

  /**
   * Gracefully shuts down the TorrentClient, closing trackers, metadata, server, and destroying all torrents.
   * Emits a `destroyed` event via IPC once complete.
   */
  destroy() {
    for (const controller of this._seasonalInspections?.values() || []) controller.abort()
    debug('Destroying TorrentClient')
    if (this.destroyed) {
      debug('Ooops! TorrentClient is already destroyed!')
      this.ipc?.send('destroyed')
      this.ipc?.emit('destroyed')
      return
    }
    this.saveDHT() // best effort — the periodic save is what we actually rely on
    this.intervals.forEach(clearInterval)
    this.timeouts.forEach(clearTimeout)
    if (this._checkProgress) {
      const currentTorrent = this.torrents.find(t => t.current)
      if (currentTorrent) currentTorrent.off('download', this._checkProgress)
      this._checkProgress = null
    }
    if (this.playerProcess) {
      this.playerProcess.removeAllListeners()
      this.playerProcess.kill()
      this.playerProcess = null
    }
    this.tracker?.destroy(() => null)
    this.metadata?.destroy?.()
    this.server?.close?.()
    super.destroy(() => {
      this.ipc?.send('destroyed')
      this.ipc?.emit('destroyed')
    })
  }
}
