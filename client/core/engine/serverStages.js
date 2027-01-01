/**
 * What the Download Server and TorBox downloads share: how a request is remembered, listed, proved and handed on.
 * A part of the engine (../webtorrent.js): `this` is the whole of it.
 */
import { fileHashFor } from '@client/lib/util.js'
import { sleep, videoRx } from '@/modules/util.js'
import { describeEpisodeFiles } from '@/modules/anime/episodeFiles.js'
import { intentFileSelection, servedTargetFileMappings } from '@/modules/torrentDelivery.js'
import { wantedFiles, deliveredFiles, savedFiles } from '@/modules/torrentSelection.js'
import { firstStageStats } from '@client/lib/serverStage.js'
import { basename, dirname } from 'node:path'
import { lstat } from 'node:fs/promises'
import { filesOnDisk } from '@client/lib/torrentFiles.js'
import { normalizedSeasonalProofToken, seasonalDeliveryIntent, magnetFor, nameFor, givesWayTo } from './requests.js'

/** @template {new (...args: any[]) => any} T @param {T} Base */
export const withServerStages = (Base) => class extends Base {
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

  /** The folder a download by way of a server goes to, if it may. @param {unknown} downloadPath the one asked for, else that of Settings */
  _stageFolder (downloadPath) {
    const asked = (typeof downloadPath === 'string' && downloadPath.trim()) || this.settings.torrentPathNew
    const usual = this.torrentPath || undefined
    return asked ? this._resolveAllowedDownloadDir(asked, usual) : usual
  }

  /**
   * Lists and remembers a download before its server is asked: with a slow answer that takes most of a minute, and the app can be closed
   * meanwhile.
   */
  async _listStage (stageEntry, hash, request, { isRelay = false } = {}) {
    const [torrentID, , , cache] = request
    const addedAt = Date.now()
    const magnetURI = typeof torrentID === 'string' && /^magnet:/i.test(torrentID) ? torrentID : `magnet:?xt=urn:btih:${hash}`
    const name = nameFor(torrentID) || cache?.name || hash
    stageEntry.about = { name, magnetURI, addedAt }
    stageEntry.stats = firstStageStats({ hash, name, magnetURI, addedAt, isRelay })
    this.dispatch('staging', hash)
    this.reportSoon()
    await this._keepAsked(hash, stageEntry.about, this._savedRequest(request, hash), () => !stageEntry.controller.signal.aborted || stageEntry.isClosing)
    return stageEntry.about
  }

  /**
   * What is written of a file is known from when its place is taken to when it is left: not before, another release may be writing there.
   * @param {string} hash @param {string} folder @param {{ path: string }} file @param {string[]} ends what the names of its parts end in
   */
  _noteWriting (hash, folder, file, ends) {
    const files = ends.map((end) => ({ hash, folder, path: `${file.path}${end}` }))
    return { onTaken: () => this.torboxKept.writing(files), onLeft: () => this.torboxKept.written(files).catch(() => {}) }
  }

  /**
   * Tells AutoGrab which episodes a download's files are, when it asked for them in this session.
   * @param {import('@client/lib/serverStage.js').StageFiles} release @returns {Promise<any[]>} the proven files, to be remembered with the download
   */
  async _proveStage (release, infoHash, stageOpts) {
    const { mappings, proven } = await release.proofs()
    const proofSessionId = normalizedSeasonalProofToken(stageOpts?.seasonalProofSessionId)
    const proofRunId = normalizedSeasonalProofToken(stageOpts?.seasonalProofRunId)
    if (proofSessionId && proofRunId && proofSessionId === this.seasonalProofSessionId && mappings.length) {
      this.dispatch('seasonalFileMappings', { infoHash, proofSessionId, proofRunId, merge: true, mappings })
    }
    return proven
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
}
