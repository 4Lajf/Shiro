/**
 * What the app asks of the engine: each message and what is done for it.
 * A part of the engine (../webtorrent.js): `this` is the whole of it.
 */
import { getInfoHash, inspectTorrentInput, normalizeTorrentInput, TMP } from '@client/lib/util.js'
import { sleep, videoRx } from '@/modules/util.js'
import { normalizeFileIndexHints, normalizeSeasonalTargetReference, saidOfFilm } from '@/modules/torrentDelivery.js'
import { playableTest } from '@/modules/anime/videoFiles.js'
import { wantedFiles, savedFiles, bringInAnswer } from '@/modules/torrentSelection.js'
import { streamAddress, STREAM_HOST } from '@client/lib/streamServer.js'
import { findSiblingSubtitles } from '@client/lib/localFileServer.js'
import { TorBoxClient } from '@client/lib/torbox.js'
import { RelayServerClient } from '@client/lib/relayServer.js'
import { normalizeRelayServerConfig } from '@/modules/relayServerConfig.js'
import { normalizeTorrentInfoHash, validateAutoGrabStagePayload } from '@/modules/seasonal/grab/torrentPayload.js'
import { SUPPORTS } from '@/modules/support.js'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { diskPath } from '@client/lib/torrentFiles.js'
import { placeState } from '@client/lib/placeState.js'
import Debug from 'debug'
import { stageEpisodes, normalizedSeasonalProofToken, isPrivateLink, normalizeCachedDeliveryIntents, serializedDroppedFileIndexes } from './requests.js'

const debug = Debug('torrent:worker')

/** @template {new (...args: any[]) => any} T @param {T} Base */
export const withMessages = (Base) => class extends Base {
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
        await this._messageRescan(data)
        break
      } case 'settings':
      // The name the app sends it under (electron and capacitor preload.js `updateSettings`). Under 'settings' alone a change
      // made in Settings never arrived: a new seeding limit, "Persist Files" or "Streamed Download" waited for the next start.
      case 'updateSettings': {
        await this._messageUpdateSettings(data)
        break
      } case 'current': {
        await this._messageCurrent(data)
        break
      } case 'externalPlay': {
        await this._messageExternalPlay(data)
        break
      } case 'torrent': {
        await this._messageTorrent(data)
        break
      } case 'stage': {
        await this._messageStage(data)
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
        await this._messageStageAll(data)
        break
      } case 'seed_all': {
        // Listed at once from the summary; loaded afterwards, a few a second, and only the ones that share (finishedShelf.js).
        this.noteNamed(data.data)
        await this.finished.restore(data.data)
        debug('Listed finished torrents:', JSON.stringify(data.data))
        break
      } case 'complete_all': {
        await this._messageCompleteAll(data)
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
        await this._messageUnload(data)
        break
      } case 'pause': {
        await this._messagePause(data)
        break
      } case 'resume': {
        await this._messageResume(data)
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
        await this._messageDropEpisode(data)
        break
      } case 'drop_paths': {
        await this._messageDropPaths(data)
        break
      } case 'bring_file':
      case 'leave_file': {
        await this._messageLeaveFile(data)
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

  async _messageRescan (data) {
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
  }

  async _messageUpdateSettings (data) {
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
  }

  async _messageCurrent (data) {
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
          return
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
        return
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
        return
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
      if (await this.pauseIfNoSpace(torrent)) return
      this.applySelectionAll()
      this.saveTorrent(torrent)
      if (!(data.data.external && (SUPPORTS.isAndroid || this.player))) {
        this.findSubtitleFiles(found).catch(() => {})
      } else this.dispatch('externalReady')
    }
  }

  async _messageExternalPlay (data) {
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
  }

  async _messageTorrent (data) {
    const hash = data.data && data.data.hash
    const dataID = data.data && data.data.id
    const rawTorrentID = data.data.base64 ? new Uint8Array(Buffer.from(dataID, 'base64')) : dataID
    const relayOnlyLink = this._relayOnlyLink(rawTorrentID)
    const isRelayOnlyHttpUrl = Boolean(relayOnlyLink)
    // Its place among what is opened is that of the click: a slow link never takes the player from something opened since.
    const openSeq = (this._localOpenSeq = (this._localOpenSeq || 0) + 1)
    const isReplaced = () => this.destroyed || this._localOpenSeq !== openSeq
    const torrentID = relayOnlyLink || await normalizeTorrentInput(rawTorrentID).catch((error) => { if (!isReplaced()) throw error })
    if (!torrentID || isReplaced()) return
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
      return
    }
    if (isReplaced() || await this.tryOpenRelayStream(torrentID, resolvedHash || cache?.infoHash || '', inspected.isPrivate, cache, asked, { openSeq })) {
      return
    }
    if (isReplaced()) return
    if (!cache?.infoHash && data.data.magnet) this.dispatch('info', 'A Magnet Link has been detected and is being processed. Files will be loaded shortly...')
    await this.addTorrent(isRelayOnlyHttpUrl && cache?.info ? cache : torrentID, cache, true, false, undefined, asked?.episodes, asked, openSeq)
  }

  async _messageStage (data) {
    const hash = data.data && data.data.hash
    const arrival = this.arrive(hash)
    try {
      const rawTorrentID = data.data && data.data.id
      const downloadPath = data.data && data.data.path
      if (typeof downloadPath === 'string' && downloadPath.trim()) {
        if (!this._isAllowedDownloadDir(downloadPath)) {
          this.dispatchError(new Error('Refused download folder outside authorized library roots'))
          return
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
      if (!torrentID) return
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
      if (!(await arrival(resolvedHash || cache?.infoHash || ''))) return // removed again before it was taken in
      const request = [torrentID, resolvedHash || cache?.infoHash || '', inspected.isPrivate, cache, downloadPath, episodes, stageOpts]
      if (!isRelayOnlyHttpUrl && await this.tryStageTorboxDownload(...request)) return
      if (await this.tryStageRelayDownload(...request)) return
      await this._stageByTorrent(request, String(request[1]).toLowerCase())
    } catch (e) {
      this.dispatchError(e)
    } finally {
      arrival.done()
    }
  }

  async _messageStageAll (data) {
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
  }

  async _messageCompleteAll (data) {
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
  }

  async _messageUnload (data) {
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
  }

  async _messagePause (data) {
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
      return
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
      return
    }
    const torrent = this.torrents.find(t => t.infoHash === data.data)
    this.finished.unpin(data.data)
    if (torrent) torrent._noSpace = false // the viewer's own pause now
    if (torrent && !torrent.destroyed) await this.setPaused(torrent, true)
    else if (this.finished.has(data.data)) {
      this.finished.setPaused(data.data, true)
      this.reportActivity()
    }
  }

  async _messageResume (data) {
    const hash = data.data
    const torrent = this.torrents.find(t => t.infoHash === hash)
    this._notForLobby(hash)
    if (this._relayWaiting.has(String(hash || '').toLowerCase())) {
      this._hurryRelay(String(hash).toLowerCase())
      return
    }
    if (torrent && !torrent.destroyed) {
      if (this._relayDisallowsDirectP2p()) {
        this.dispatchError('Download server: Turn on regular downloads on error in Settings to resume direct downloads.')
        return
      }
      torrent._userPaused = false
      torrent._pausedByRelayMode = false
      torrent._noSpace = false
      if (torrent.seeding) this.finished.pin(hash)
      if (!(await this.pauseIfNoSpace(torrent))) await this.setPaused(torrent, false)
    } else {
      // Not loaded (past the seeding limit, or the app started without loading its downloads): load it again.
      const { entry: cache, pending, state } = await this.savedEntry(hash)
      if ((!cache || this._relayDisallowsDirectP2p()) && await this.goOnWithTorbox(hash)) return
      if (this._relayDisallowsDirectP2p() && (cache?.info || pending)) {
        // Re-list the refused direct download in Downloads so `resume()` moving it out of `completedTorrents`
        // never makes it vanish for the rest of the session.
        await this._listStopped(cache, pending)
        this.dispatchError('Download server: Turn on regular downloads on error in Settings to resume direct downloads.')
        return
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
  }

  async _messageDropEpisode (data) {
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
    if (!hash || !Number.isFinite(index)) return
    // A finished download that is not loaded is loaded for this.
    const torrent = this.torrents.find(t => t.infoHash === hash) || (this.finished.has(hash) ? await this.finished.load(hash) : null)
    if (!torrent || torrent.destroyed || !Array.isArray(torrent.files)) return
    const file = torrent.files[index]
    if (!file || file._destroyed) return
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
  }

  async _messageDropPaths (data) {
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
    if (!hash || !dropSet.size) return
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
        return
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
        return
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
  }

  async _messageLeaveFile (data) {
    /**
     * The viewer brings one more file of a release in from the Downloads list, or leaves it out again (owner 2026-11-11: other
     * files are listed "with option to bring them in too"). By default a download holds only its episode and what belongs to
     * it (torrentSelection.js). A file the app never writes (torrentSafety.js) cannot be brought in. Leaving a file out stops
     * fetching it and deletes nothing.
     */
    const hash = data.data?.hash
    const index = Number(data.data?.index)
    if (!hash || !Number.isInteger(index) || index < 0) return
    if (data.type === 'bring_file' && this._relayChoices.has(String(hash).toLowerCase())) {
      await this._takeChoice(String(hash).toLowerCase(), index, data.data?.confirmed === true)
      return
    }
    if (data.type === 'bring_file' && this._relayDisallowsDirectP2p()) {
      this.dispatchError('Download server: Turn on regular downloads on error in Settings to resume direct downloads.')
      return
    }
    // Leaving a file out of a download that was stopped does not start it again.
    const torrent = this.torrents.find(t => t.infoHash === hash) || await this.loadListed(hash, { paused: data.type === 'leave_file' })
    if (!torrent || torrent.destroyed || !Array.isArray(torrent.files)) return
    const file = torrent.files[index]
    // The same check a written file passes, on the torrent's name for it and on the path the store made for it.
    const answer = bringInAnswer(file?.path || file?.name || '')
    if (!file || file._destroyed || answer === 'no' || torrent._unsafeFileGuard?.fileIndexes?.includes(index)) return
    // An archive comes only after the viewer was asked and said yes (the Downloads list sends `confirmed`).
    if (data.type === 'bring_file' && answer === 'ask' && data.data?.confirmed !== true) return
    if (!(torrent._broughtInFileIndexes instanceof Set)) torrent._broughtInFileIndexes = new Set()
    const isVideo = playableTest(torrent.files)(file)
    if (data.type === 'bring_file') {
      this._notForLobby(hash)
      // A video is an episode the viewer asks for: wanted from now on, like one they played (and no longer dropped).
      if (isVideo) this.markPlayed(torrent, index)
      else torrent._broughtInFileIndexes.add(index)
    } else if (isVideo) return // a video is left out with drop_episode
    else torrent._broughtInFileIndexes.delete(index)
    // More was asked of it: that has to fit too. Not while it is being watched.
    if (data.type === 'bring_file' && !torrent.current) await this.pauseIfNoSpace(torrent)
    this.applySelectionAll()
    await this.saveTorrent(torrent)
    await this.settle(torrent)
    this.reportSoon()
  }
}
