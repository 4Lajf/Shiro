/**
 * Downloads by way of TorBox: played from it, and fetched from it.
 * A part of the engine (../webtorrent.js): `this` is the whole of it.
 */
import { fileHashFor } from '@client/lib/util.js'
import { videoRx } from '@/modules/util.js'
import { playableTest } from '@/modules/anime/videoFiles.js'
import { sideFileOwners } from '@/modules/torrentSelection.js'
import { dangerousTorrentFileIndexes } from '@/modules/torrentSafety.js'
import { LocalDiskFile, RemoteHttpFile } from '@client/lib/localFileServer.js'
import { torboxWritePlaces } from '@client/lib/torbox.js'
import { StageFiles } from '@client/lib/serverStage.js'
import { SUPPORTS } from '@/modules/support.js'
import { basename } from 'node:path'
import Debug from 'debug'
import { seasonalDeliveryIntent, playRequest, wantsOf } from './requests.js'

const debug = Debug('torrent:worker')

/** @template {new (...args: any[]) => any} T @param {T} Base */
export const withTorboxDownloads = (Base) => class extends Base {
  /**
   * Whether TorBox fast-path is enabled and configured in settings.
   */
  _torboxReady () {
    return this.settings?.torboxEnabled !== false && Boolean(this.torbox?.isConfigured?.())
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

  /** @returns {Promise<boolean>} whether TorBox has it, or it was removed again meanwhile */
  async _startTorboxStage (stageEntry, hash, request) {
    const [, , isPrivate, cache, downloadPath, episodes, stageOpts] = request
    const { controller } = stageEntry
    if (await this._hasLocalCopy(hash, cache, seasonalDeliveryIntent(episodes, stageOpts)) || await this._isKnownPrivate(hash, cache)) return false
    if (controller.signal.aborted && !stageEntry.isClosing) return true // removed again meanwhile

    const targetDir = this._stageFolder(downloadPath)
    if (!targetDir) return false

    const { name, magnetURI, addedAt } = await this._listStage(stageEntry, hash, request)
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

        const release = new StageFiles(item.files, {
          hash,
          name: item.name,
          size: item.size,
          folder: targetDir,
          stageEntry,
          extrasTarget: stageOpts?.extrasTarget,
          intentOf: (reqEpisodes, reqOpts) => ({ intent: seasonalDeliveryIntent(reqEpisodes, reqOpts) }),
          onChange: () => this.reportSoon()
        })
        if (!release.choose(episodes, stageOpts)) throw new Error('No safe downloadable files matched this request in TorBox release')
        stageEntry.show = () => release.report(stageEntry.stats?.downloadSpeed || 0)
        const places = await torboxWritePlaces(item.files, release.indexes, targetDir, {
          isKept: await this.torboxKept.lookUp(hash),
          companions: release.companions,
          isSumWrong: (md5) => this.torbox.isSumWrong(md5)
        })
        if (controller.signal.aborted || this.destroyed) return
        release.setPlaces(places)

        const urlOf = (f) => (forceRefresh) => this.torbox.requestDownloadUrl(item.kind, item.itemId, f.id, { forceRefresh })
        // Before anything large: when one of them is something else, the release goes to the torrent engine as a whole.
        for (const { f, destPath, isUnsure } of places) {
          if (!isUnsure) continue
          await this.torbox.checkInPlace({ getUrl: urlOf(f), destPath, totalSize: f.size, md5: f.md5, signal: controller.signal, ...this._noteWriting(hash, targetDir, f, ['.shiro-tb.again', '.shiro-tb.again.shiro-tb.part']) })
          release.confirmed(destPath)
        }
        for (const { idx, f, destPath, isThere, isUnsure } of places) {
          if (controller.signal.aborted || this.destroyed) return
          if (!isThere && !isUnsure) {
            const { bytes } = await this.torbox.downloadFileToDisk({
              getUrl: urlOf(f),
              destPath,
              totalSize: f.size,
              md5: f.md5,
              signal: controller.signal,
              ...this._noteWriting(hash, targetDir, f, ['.shiro-tb.part']),
              onProgress: (part) => release.received(idx, part)
            })
            stageEntry.written.push({ folder: targetDir, path: f.path, length: bytes })
          }
          await release.finished(idx, destPath)
        }

        if (controller.signal.aborted || this.destroyed) return

        const provenForKept = await this._proveStage(release, hash, stageOpts)
        // With another episode of it that came before.
        await this.torboxKept.add(hash, { name: item.name, magnetURI, addedAt, all: item.files.map(({ path, size }) => ({ path, length: size })) }, stageEntry.written, () => !controller.signal.aborted, provenForKept)
        if (controller.signal.aborted || this.destroyed) return
        await this.torboxKept.answered(hash, [this._savedRequest(request, hash)])
        const row = await this.torboxRow(hash)
        if (controller.signal.aborted || this.destroyed) return
        debug(`TorBox download completed for ${hash} (${places.length} file(s))`)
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
}
