/**
 * The list of downloads as the app shows it: those loaded, those finished, those waiting, and how a row comes and goes.
 * A part of the engine (../webtorrent.js): `this` is the whole of it.
 */
import { sleep } from '@/modules/util.js'
import { removeKeptFiles } from '@client/lib/torboxKept.js'
import { removeTorrentFiles } from '@client/lib/torrentFiles.js'
import { ownFiles, filesOthersUse } from '@client/lib/heldFiles.js'
import { nameFor, normalizeStoredDeliveryIntents, normalizeCachedDeliveryIntents } from './requests.js'

/** @template {new (...args: any[]) => any} T @param {T} Base */
export const withDownloadList = (Base) => class extends Base {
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
}
