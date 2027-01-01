/**
 * What is given to the player besides a torrent: a file on the disk, one of a friend, another program.
 * A part of the engine (../webtorrent.js): `this` is the whole of it.
 */
import { TMP } from '@client/lib/util.js'
import { sideFileOwners } from '@/modules/torrentSelection.js'
import { LocalDiskFile, VirtualDirectFile } from '@client/lib/localFileServer.js'
import { SUPPORTS } from '@/modules/support.js'
import { resolve as resolvePath } from 'node:path'
import { realpath } from 'node:fs/promises'
import Debug from 'debug'

const debug = Debug('torrent:worker')

/** @template {new (...args: any[]) => any} T @param {T} Base */
export const withPlayback = (Base) => class extends Base {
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

  _resolveAllowedPlayer (raw) {
    const clean = typeof raw === 'string' ? raw.trim() : ''
    if (!clean) return ''
    if (/^(?:\\\\|\/\/)/.test(clean)) return ''
    if (!this._mainAllowlist) return clean
    const target = this._normFsPath(clean)
    const allowed = (this._mainAllowlist.players || []).some((p) => p && this._normFsPath(p) === target)
    return allowed ? resolvePath(clean) : ''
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
