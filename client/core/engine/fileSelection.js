/**
 * Which files of a release are fetched, which are done, and which episodes they proved to be.
 * A part of the engine (../webtorrent.js): `this` is the whole of it.
 */
import { fileHashFor } from '@client/lib/util.js'
import { videoRx } from '@/modules/util.js'
import { describeEpisodeFiles } from '@/modules/anime/episodeFiles.js'
import { intentFileSelection, servedTargetFileMappings } from '@/modules/torrentDelivery.js'
import { wantedFiles, selectedFiles, wantedProgress, otherFileRows } from '@/modules/torrentSelection.js'
import { diskPath } from '@client/lib/torrentFiles.js'
import Debug from 'debug'
import { normalizedSeasonalProofToken, normalizedSeasonalProofBinding, normalizeStoredDeliveryIntents, serializedDroppedFileIndexes } from './requests.js'

const debug = Debug('torrent:worker')

/** @template {new (...args: any[]) => any} T @param {T} Base */
export const withFileSelection = (Base) => class extends Base {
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
}
