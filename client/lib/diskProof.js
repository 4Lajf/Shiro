// A downloaded episode's file, confirmed from the disk.
//
// AutoGrab calls an episode "downloaded" only while the engine has seen its file finish in this run of the app (webtorrent.js
// `publishSeasonalFileMappings`). After a restart that never happens again for a file that is already whole: every downloaded,
// unwatched episode lost its mark, and handing the same release over again could not bring it back (measured 2026-11-12, audit
// row A18). Here the engine reads the file itself and compares every piece that holds a byte of it with the release's own piece
// hashes. A pass counts as what a finished download counts: the bytes on disk are that file of that release, checked in this run.
// A file that passed is written down with its size and change time (diskProofMemory.js); while both stay the same it is not read
// again at later starts.
//
// Which episode a file is does not change: it still comes only from the file the server proved for the target, at its index and
// under its path (torrentDelivery.js `servedTargetFileMappings`). Nothing here reads a file name to decide an episode.
import { open, lstat } from 'fs/promises'
import { createHash } from 'crypto'
import Debug from 'debug'
import { diskPaths } from './torrentFiles.js'
import DiskProofMemory from './diskProofMemory.js'
import { normalizeSeasonalTargetReference, servedTargetFileMappings } from '@/modules/torrentDelivery.js'
import { savedFiles, wantedFiles } from '@/modules/torrentSelection.js'
import { isOneTooHigh } from '@/modules/seasonal/grab/oldNumbers.js'

const debug = Debug('torrent:diskproof')

/** How long an asked check waits for a download that is still being loaded at start, before it reads the saved entry instead. */
export const LOADING_WAIT_MS = 60_000

/**
 * Whether one file of a release is on disk as the release's own piece hashes say.
 *
 * Every piece that holds a byte of the file is read and hashed. A first or last piece shared with a neighbouring file needs that
 * neighbour's bytes too: the engine wrote them when it fetched the piece. A piece that cannot be read whole proves nothing, and
 * the answer is no. Only plain files are read (a link is not followed), and the file itself must have its full size.
 * @param {{ folder: string, files: Array<{ path?: string, length?: number, offset?: number }>, pieceLength: number, length?: number, pieces: ArrayLike<string> }} release
 *   the download folder, the release's files in its own order, its piece length, total length and piece hashes (hex)
 * @param {number} fileIndex
 * @param {{ stopped?: () => boolean }} [o] `stopped`: asked before each piece; true ends the check with no
 * @returns {Promise<boolean>}
 */
async function resolveExistingDiskFile (folder, filePath) {
  for (const cand of diskPaths(folder, filePath)) {
    try {
      const stats = await lstat(cand)
      if (stats.isFile()) return { target: cand, stats }
    } catch {}
  }
  return null
}

export async function fileMatchesRelease (release, fileIndex, { stopped = () => false } = {}) {
  const files = Array.isArray(release?.files) ? release.files : []
  const file = files[fileIndex]
  const pieceLength = Number(release?.pieceLength) || 0
  const pieces = release?.pieces
  const length = Number(file?.length) || 0
  const offset = Number(file?.offset) || 0
  if (!file || !length || !pieceLength || !pieces?.length || !release?.folder) return false
  const total = Number(release.length) || files.reduce((end, part) => Math.max(end, (Number(part?.offset) || 0) + (Number(part?.length) || 0)), 0)
  /** @type {Map<number, import('fs/promises').FileHandle | null>} */
  const handles = new Map()
  const handleOf = async (index) => {
    if (handles.has(index)) return handles.get(index)
    let handle = null
    try {
      const hit = await resolveExistingDiskFile(release.folder, files[index]?.path)
      if (hit) handle = await open(hit.target, 'r')
    } catch {
      handle = null
    }
    handles.set(index, handle)
    return handle
  }
  try {
    const primaryHit = await resolveExistingDiskFile(release.folder, file.path)
    if (!primaryHit || primaryHit.stats.size !== length) return false
    const first = Math.floor(offset / pieceLength)
    const last = Math.floor((offset + length - 1) / pieceLength)
    const buffer = Buffer.allocUnsafe(pieceLength)
    for (let piece = first; piece <= last; piece++) {
      if (stopped()) return false
      const from = piece * pieceLength
      const to = Math.min(from + pieceLength, total)
      for (const [index, part] of files.entries()) {
        const partOffset = Number(part?.offset) || 0
        const start = Math.max(from, partOffset)
        const end = Math.min(to, partOffset + (Number(part?.length) || 0))
        if (end <= start) continue
        const handle = await handleOf(index)
        if (!handle) return false
        const { bytesRead } = await handle.read(buffer, start - from, end - start, start - partOffset)
        if (bytesRead !== end - start) return false
      }
      if (createHash('sha1').update(buffer.subarray(0, to - from)).digest('hex') !== String(pieces[piece] || '').toLowerCase()) return false
    }
    return true
  } catch (error) {
    debug('reading a file to confirm it failed', error)
    return false
  } finally {
    for (const handle of handles.values()) await handle?.close().catch(() => {})
  }
}

/** A plain file's size and change time as they are now, or null when it is not there. @param {any} release @param {number} index */
async function statOf (release, index) {
  try {
    const hit = await resolveExistingDiskFile(release?.folder, release?.files?.[index]?.path)
    return hit ? { size: hit.stats.size, mtimeMs: hit.stats.mtimeMs } : null
  } catch {
    return null
  }
}

/** A loaded torrent as `fileMatchesRelease` reads it. @param {any} torrent */
const loadedRelease = (torrent) => ({ folder: torrent.path, files: torrent.files, pieceLength: torrent.pieceLength, length: torrent.length, pieces: torrent._hashes })

const sameTarget = (a, b) => !!a && !!b && a.targetMediaId === b.targetMediaId && a.targetEpisode === b.targetEpisode

/**
 * The engine's side of the check. Two ways in:
 * - `want` (webtorrent.js `publishSeasonalFileMappings`): a hand-over of this run names a proven file that is whole and has
 *   no "finished" event in this run. It is read from the disk, and a pass is that event.
 * - `asked` (the app's `proveOnDisk` message, sent at start for each downloaded episode): the same for one episode of a held
 *   download, from what the engine saved with it. No request leaves the computer, and a download that is not loaded stays
 *   unloaded: its saved entry and its files are read, nothing joins a swarm.
 */
export default class DiskProof {
  /**
   * @param {any} client the torrent worker
   * @param {{ intents: (value: any) => any[], cachedIntents: (value: any) => any[], token: (value: any) => string }} read
   *   webtorrent.js' own readers of a loaded torrent's requests, of a saved entry's requests, and of a proof run's id
   */
  constructor (client, read) {
    this.client = client
    this.read = read
    /** One file is read at a time: a start with many downloaded episodes does not read them all at once. */
    this.queue = Promise.resolve()
    /** The checks of a proof run, by the run's own set of finished files (a new run has a new set). @type {WeakMap<Set<number>, Map<number, Promise<boolean>>>} */
    this.checks = new WeakMap()
    /** Downloads that are not loaded, as far as they were confirmed in this run: hash -> a stand-in `publishSeasonalFileMappings` reads. */
    this.saved = new Map()
    /** The files read and found right, with their size and change time then (diskProofMemory.js). */
    this.memory = null
    /** How many files were read whole in this run of the engine. */
    this.reads = 0
  }

  /**
   * Whether a file is its release's: the same size and change time as when it was last read and found right, or read now.
   * A file is read whole once, and again only after it changed.
   * @param {any} holder @param {number} index @param {() => boolean} stopped
   */
  async confirm (holder, index, stopped) {
    const release = holder._savedRelease || loadedRelease(holder)
    const hash = holder.infoHash
    this.memory ||= new DiskProofMemory(this.client.torrentCache)
    const before = await statOf(release, index)
    if (await this.memory.unchanged(hash, index, before, Number(release.files?.[index]?.length) || 0)) return true
    if (!before) {
      await this.memory.forget(hash, index)
      return false
    }
    this.reads++
    const ok = await fileMatchesRelease(release, index, { stopped })
    if (stopped()) return false
    const after = ok ? await statOf(release, index) : null
    // Written down only for a file that did not change while it was read.
    if (after && after.size === before.size && after.mtimeMs === before.mtimeMs) await this.memory.passed(hash, index, after)
    else await this.memory.forget(hash, index)
    return ok
  }

  /**
   * Read one file of a download and, on a pass, count it as finished in the proof run that asked and tell the app.
   * @param {any} holder a loaded torrent, or a stand-in for a saved one @param {number} index
   * @returns {Promise<boolean>} whether the file counts as finished in the holder's current run
   */
  check (holder, index) {
    const witness = holder?._seasonalProofDoneFileIndexes
    if (!(witness instanceof Set)) return Promise.resolve(false)
    if (witness.has(index)) return Promise.resolve(true)
    let byFile = this.checks.get(witness)
    if (!byFile) this.checks.set(witness, byFile = new Map())
    if (!byFile.has(index)) {
      const gone = () => this.client.destroyed || holder.destroyed
      const run = this.queue
        .then(() => (gone() ? false : this.confirm(holder, index, gone)))
        .catch(() => false)
        .then((ok) => {
          // Counted only in the run that asked: a newer run has its own set and asks for itself.
          if (!ok || gone() || holder._seasonalProofDoneFileIndexes !== witness) return false
          witness.add(index)
          this.client.publishSeasonalFileMappings(holder)
          return true
        })
      this.queue = run
      byFile.set(index, run)
    }
    return byFile.get(index)
  }

  /** A proven file that is whole with no "finished" event in this run: confirmed from the disk. @param {any} torrent @param {number} index */
  want (torrent, index) {
    this.check(torrent, index).catch(() => {})
  }

  /**
   * A request saved before its show was counted from 0 names the episode one too high (oldNumbers.js). Asked about the episode as it is
   * counted now, that request is the one: the file is still the one the server proved.
   */
  countedAnew (holder, target) {
    const intents = this.read.intents(holder._seasonalDeliveryIntents)
    const noted = intents.map((intent) => normalizeSeasonalTargetReference(intent))
    if (noted.some((one) => sameTarget(one, target))) return
    const at = noted.findIndex((one, index) => one?.targetMediaId === target.targetMediaId &&
      isOneTooHigh(one.targetEpisode, target.targetEpisode, (intents[index].fileIndexHints || []).map((hint) => hint.path)))
    if (at < 0) return
    const fileIndexHints = intents[at].fileIndexHints.map((hint) => hint.span ? { ...hint, span: { first: hint.span.first - 1, last: hint.span.last - 1 } } : hint)
    holder._seasonalDeliveryIntents = intents.map((intent, index) => index === at ? { ...intent, ...target, fileIndexHints } : intent)
  }

  /** Mark the saved requests for one target as part of this proof run. Only a request with the server's proven file can claim one. */
  bindTarget (holder, target, binding) {
    this.countedAnew(holder, target)
    holder._seasonalDeliveryIntents = this.read.intents(holder._seasonalDeliveryIntents).map((intent) =>
      sameTarget(normalizeSeasonalTargetReference(intent), target) && intent.fileIndexHints?.length
        ? { ...intent, _seasonalProofBinding: binding }
        : intent)
  }

  /** The file a holder's requests of this run prove for a target, or -1. */
  fileOf (holder, target, binding) {
    const bound = this.read.intents(holder._seasonalDeliveryIntents).filter((intent) =>
      intent._seasonalProofBinding?.sessionId === binding.sessionId && intent._seasonalProofBinding?.runId === binding.runId)
    const selected = holder._wantedFileIndexes instanceof Set ? holder._wantedFileIndexes : []
    const mapping = servedTargetFileMappings(holder.files, bound, selected).find((entry) => sameTarget(entry, target))
    return mapping ? mapping.fileIndex : -1
  }

  /** The loaded torrent for a hash, once it knows its files; null when it is not loaded or still loading after `LOADING_WAIT_MS`. */
  async loaded (hash) {
    const find = () => this.client.torrents.find((torrent) => torrent.infoHash === hash && !torrent.destroyed && !torrent._removal)
    const end = Date.now() + LOADING_WAIT_MS
    for (let torrent = find(); torrent; torrent = find()) {
      if (torrent.ready && torrent._downloadReady && torrent._wantedFileIndexes instanceof Set) return torrent
      if (Date.now() >= end || this.client.destroyed) return null
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    return null
  }

  /** @returns {Promise<boolean | 'unbound'>} 'unbound': the torrent belongs to another proof run, so the saved entry answers */
  async proveLoaded (torrent, target, binding) {
    const client = this.client
    if (!client.bindSeasonalProofRun(torrent, { seasonalProofSessionId: binding.sessionId, seasonalProofRunId: binding.runId })) return 'unbound'
    // What was confirmed for this download while it was not loaded, in this same run, moves over to the torrent.
    const standIn = this.saved.get(torrent.infoHash)
    this.saved.delete(torrent.infoHash)
    const targets = [target]
    if (standIn && standIn._seasonalProofSessionId === binding.sessionId && standIn._seasonalProofRunId === binding.runId) {
      for (const index of standIn._seasonalProofDoneFileIndexes) torrent._seasonalProofDoneFileIndexes.add(index)
      targets.push(...standIn._provenTargets)
    }
    for (const each of targets) this.bindTarget(torrent, each, binding)
    const index = this.fileOf(torrent, target, binding)
    const whole = index >= 0 && !!torrent.files[index]?.done
    const ok = whole ? await this.check(torrent, index) : false
    // Also when nothing was confirmed: what the torrent proves in this run is told once, so an earlier answer cannot stand.
    if (!client.destroyed && !torrent.destroyed) client.publishSeasonalFileMappings(torrent)
    return ok
  }

  async proveSaved (hash, target, binding) {
    const client = this.client
    const cache = await client.torrentCache.get(hash)
    if (!cache?.infoHash) return false
    let standIn = this.saved.get(hash)
    if (!standIn || standIn._seasonalProofSessionId !== binding.sessionId || standIn._seasonalProofRunId !== binding.runId) {
      const files = savedFiles(cache)
      const intents = this.read.cachedIntents(cache.seasonalDeliveryIntents)
      const { wanted } = wantedFiles(files, {
        intents,
        played: cache.playedFileIndexes,
        dropped: cache.seasonalDroppedFileIndexes,
        streamOnly: !!cache.streamOnly,
        streamedDownload: !!client.settings.torrentStreamedDownload
      })
      standIn = {
        infoHash: hash,
        destroyed: false,
        files,
        _seasonalDeliveryIntents: intents,
        _wantedFileIndexes: wanted,
        _seasonalProofSessionId: binding.sessionId,
        _seasonalProofRunId: binding.runId,
        _seasonalProofDoneFileIndexes: new Set(),
        _provenTargets: [],
        _savedRelease: { folder: client.folderOf(cache), files, pieceLength: cache.pieceLength, length: cache.length, pieces: cache.pieces }
      }
      this.saved.set(hash, standIn)
    }
    this.bindTarget(standIn, target, binding)
    const index = this.fileOf(standIn, target, binding)
    if (index < 0 || !standIn.files[index]?.done) return false
    const ok = await this.check(standIn, index)
    if (ok && !standIn._provenTargets.some((each) => sameTarget(each, target))) standIn._provenTargets.push(target)
    return ok
  }

  /**
   * Confirm a TorBox-downloaded episode on disk after a restart: TorBox releases have no torrent piece hashes, so we verify
   * the plain file recorded in private `torbox.json` still exists with its exact byte length and unchanged mtime.
   */
  async proveTorbox (hash, target, binding) {
    const client = this.client
    if (!client.torboxKept?.provenFor) return false
    const entry = await client.torboxKept.provenFor(hash, target)
    if (!entry) return false
    const hit = await resolveExistingDiskFile(entry.folder, entry.filePath)
    if (!hit || hit.stats.size !== entry.length) return false
    if (Number.isFinite(entry.mtimeMs) && Math.abs(hit.stats.mtimeMs - entry.mtimeMs) > 1000) return false
    if (!client.destroyed) {
      client.dispatch('seasonalFileMappings', {
        infoHash: hash,
        proofSessionId: binding.sessionId,
        proofRunId: binding.runId,
        merge: true,
        mappings: [{
          targetMediaId: entry.targetMediaId,
          targetEpisode: entry.targetEpisode,
          fileIndex: entry.fileIndex,
          fileHash: String(entry.fileHash || ''),
          filePath: entry.filePath,
          ...(entry.span ? { span: entry.span } : {})
        }]
      })
    }
    return true
  }

  /**
   * The app asks whether one downloaded episode's file is on disk as its release says. Always answered (`seasonalDiskProof`),
   * after the proof itself (`seasonalFileMappings`) when there is one.
   * @param {{ hash?: string, targetMediaId?: number, targetEpisode?: number, seasonalProofSessionId?: string, seasonalProofRunId?: string }} data
   */
  async asked (data) {
    const client = this.client
    const hash = String(data?.hash || '').trim().toLowerCase()
    const target = normalizeSeasonalTargetReference(data)
    const binding = { sessionId: this.read.token(data?.seasonalProofSessionId), runId: this.read.token(data?.seasonalProofRunId) }
    let proven = false
    try {
      if (hash && target && binding.sessionId && binding.runId && binding.sessionId === client.seasonalProofSessionId) {
        const torrent = await this.loaded(hash)
        const fromTorrent = torrent ? await this.proveLoaded(torrent, target, binding) : 'unbound'
        proven = fromTorrent === 'unbound' ? await this.proveSaved(hash, target, binding) : fromTorrent
        if (!proven) proven = await this.proveTorbox(hash, target, binding)
      }
    } catch (error) {
      debug('confirming a downloaded episode from the disk failed', error)
      proven = false
    }
    if (!client.destroyed) client.dispatch('seasonalDiskProof', { infoHash: hash, ...(target || {}), proofSessionId: binding.sessionId, proofRunId: binding.runId, proven })
  }
}
