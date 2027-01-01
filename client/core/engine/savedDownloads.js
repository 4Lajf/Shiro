/**
 * Where downloads lie and what is remembered of them: folders, saved records, and the space left for them.
 * A part of the engine (../webtorrent.js): `this` is the whole of it.
 */
import { text2arr } from 'uint8-util'
import { TMP } from '@client/lib/util.js'
import { videoRx, fastPrettyBytes } from '@/modules/util.js'
import { wantedFiles, wantedProgress, savedFiles, otherFileRows } from '@/modules/torrentSelection.js'
import { dirname, join, parse as parsePath, resolve as resolvePath, sep as pathSep } from 'node:path'
import { readdir } from 'node:fs/promises'
import Cache from '@client/lib/torrentcache.js'
import { CACHE_FOLDER_NAME } from '@client/lib/writePlaces.js'
import { filesOnDisk, diskPath } from '@client/lib/torrentFiles.js'
import { placeState, readSavedEntry } from '@client/lib/placeState.js'
import Debug from 'debug'
import { stageEpisodes, cacheText, normalizeCachedDeliveryIntents, serializableDeliveryIntents, serializedDroppedFileIndexes } from './requests.js'

const debug = Debug('torrent:worker')

/** Key of the download folders chosen before whose saved entries are not all copied (`savedEntry`). */
const LEFT_FOLDERS_KEY = 'folders-left.json'

/** @template {new (...args: any[]) => any} T @param {T} Base */
export const withSavedDownloads = (Base) => class extends Base {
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
}
