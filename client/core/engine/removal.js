/**
 * Taking a download away, with no file that is another's.
 * A part of the engine (../webtorrent.js): `this` is the whole of it.
 */
import { removeKeptFiles } from '@client/lib/torboxKept.js'
import { lstat } from 'node:fs/promises'
import { removeTorrentFiles, diskPath } from '@client/lib/torrentFiles.js'
import { ownFiles } from '@client/lib/heldFiles.js'
import Debug from 'debug'

const debug = Debug('torrent:worker')

/** @template {new (...args: any[]) => any} T @param {T} Base */
export const withRemoval = (Base) => class extends Base {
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
}
