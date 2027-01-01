import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, dirname } from 'node:path'
import FSChunkStore from 'fs-chunk-store'
import { dangerousTorrentFileIndexes, isDangerousTorrentFileName } from '../../common/modules/torrentSafety.js'
import { keepSmallOnDisk } from './sparseFiles.js'
import { isBusy } from './busyFiles.js'
import { refusedWritePlaces } from './writePlaces.js'
import { giveOwnPlaces } from './torrentFiles.js'
import { settleFolder, existingFileLook, fitsRelease, freeSeparateFolder, storePaths } from './heldFiles.js'

/**
 * Whether a path this store made names a stream inside a file: on Windows, a colon in its last part. Windows reads
 * `name:stream` as the file `name`: writing `...\evil.exe::$DATA` writes evil.exe itself, and `...\named.txt:x` makes an empty
 * named.txt with the bytes hidden in it (measured with text files, security audit 2026-11-12). The store drops colons from a
 * file's own name, so one is left there only when that name came to nothing and the folder before it is written to instead. No
 * release needs such a file. (A colon in a folder part is left to Windows, which cannot make that folder: nothing is written.)
 * Elsewhere a colon is an ordinary character of a name.
 * @param {string} storePath @param {string} [platform]
 */
export function storePathNamesStream (storePath, platform = process.platform) {
  if (platform !== 'win32') return false
  const rest = String(storePath || '').replace(/^(?:[\\/]{2}[?.][\\/])?[A-Za-z]:/, '')
  return (rest.split(/[\\/]/).pop() || '').includes(':')
}

/** For so long a file another program holds is asked for again, and how often. */
const HELD_MAX_MS = 2_000
const HELD_RETRY_MS = 100

/**
 * The chunk store every worker torrent writes through: fs-chunk-store with the files Shiro never downloads
 * (`isDangerousTorrentFileName`) taken out of it.
 *
 * Deselecting a file is not enough on its own. A piece can span a file boundary, fs-chunk-store writes a piece into every file
 * it spans, and its first read or close of a file creates that file's folder. So a deselected `setup.exe` that shares a piece
 * with the selected episode would still get that piece's bytes, and a startup verify would select its pieces again
 * (`Torrent#_markUnverified`). This store closes every path to a refused file:
 * - its path is never opened, closed or removed, so nothing for it is ever created on disk (and nothing already there is touched);
 * - its slice of a boundary piece is dropped on write, and a read touching it fails (the piece is then simply not held);
 * - the torrent can never select a piece made only of refused bytes, whatever asks for it: a file, a stream, a re-verify;
 * - a refused file counts as complete, so the rest of the torrent can still finish and seed;
 * - after a restart, a boundary piece the saved bitfield holds counts as held once its kept slices read back whole.
 *
 * WebTorrent builds the store (and passes `opts.torrent`) before it makes any selection, so the guard is in place before the
 * first piece is requested.
 *
 * It also keeps an episode the viewer did not ask for from taking its whole length on disk for the few bytes of a piece it
 * shares with a wanted neighbour (`prepare`).
 *
 * And it decides where a new download is written (heldFiles.js): one that names a file another download holds goes into a
 * folder of its own, so no download's bytes are ever written into another's file. This is the one moment the folder can be
 * chosen: the file list has just arrived and nothing has been opened yet.
 */
export default class UnsafeFileGuardStore extends FSChunkStore {
  constructor (chunkLength, opts = {}) {
    /** The folder the download was added to; the places inside it are judged from here. */
    const addedTo = opts.path
    // A new download (no saved folder) and a file that is already where it would write one: that file was not made by this
    // download. Plainly somebody else's sends the download to a folder of its own at once; the rest is checked piece by piece
    // before the first write (`settleExisting`).
    const fresh = !!(opts.settleFolder && opts.torrent && opts.path && Array.isArray(opts.files))
    // Its files are told apart before anything looks at where they go. Saved with the download (`ownPlaces`).
    if (fresh && giveOwnPlaces(opts.files)) opts.torrent._hasOwnPlaces = true
    const hashes = fresh ? (Array.isArray(opts.torrent._hashes) ? opts.torrent._hashes : opts.torrent.pieces) : null
    let offset = 0
    const starts = fresh ? opts.files.map((file) => { const at = file.offset ?? offset; offset = at + Number(file.length); return at }) : []
    // (A file refused for its place, where the download was added, is left out of this: it is never written, wherever the
    // rest of the download ends up.)
    const refusedWhereAdded = new Set(fresh ? refusedWritePlaces(storePaths(opts.path, opts.files), opts.path) : [])
    const foreign = (filePath, index) => !refusedWhereAdded.has(index) &&
      existingFileLook(filePath, { length: Number(opts.files[index].length), offset: starts[index], pieceLength: chunkLength, hashes }) === 'foreign'
    const settled = fresh ? settleFolder(opts.torrent, opts.path, opts.files, { foreign }) : null
    if (settled?.moved) {
      opts = { ...opts, path: settled.folder }
      // The engine and the app read a download's folder from here: its saved record, its free space, its files to remove.
      opts.torrent.path = settled.folder
      opts.torrent._separateFolder = { folder: settled.folder, because: settled.because }
    }
    super(chunkLength, opts)
    this.torrent = opts.torrent || null
    if (this.torrent) this.torrent._rawStore = this
    this.addedTo = addedTo || null
    /** Read-priority I/O gate: caps concurrent disk writes so libuv's 4-thread pool never starves player reads. */
    this._activeReads = 0
    this._activeWrites = 0
    this._pendingWrites = []
    this._maxConcurrentWrites = Number(opts.maxConcurrentWrites) > 0 ? Number(opts.maxConcurrentWrites) : 2
    this._ioListeners = new Set()
    /** @type {Error | null} Set when a file's place turned out wrong at its first write: nothing more is written. */
    this.stopped = null
    /** The release's files as it lists them (the paths in a folder of its own are worked out from these). */
    this.listed = Array.isArray(opts.files) ? opts.files.map((file) => ({ path: file.path, length: Number(file.length) })) : null
    // What was already there when this store was made. For a new download none of it is its own yet (`settleExisting`); a
    // file that is NOT there now and is there at its first write was put there by somebody else (`put`).
    for (const file of this.files) file.wasThere = fs.existsSync(file.path)
    // A file that is not on disk is not opened to be read. The library makes a file's folder before it opens it, also for
    // a read, and the engine reads every piece when a download is added: a release that names a file in each of 100,000
    // folders had them all made at that moment (security audit 2026-11-12). Folders are made when a file is first written.
    for (const file of this.files) this.openOnlyWhatIsThere(file)
    /** Whether the files that were already there still have to be checked against the release before the first write. */
    this.unsettled = fresh && this.files.some((file) => file.wasThere)
    // Saved with the download until that is done: closed before its first write, it has to be checked at the next start.
    if (this.torrent) this.torrent._filesUnchecked = this.unsettled
    /** Whether it is a download from an earlier time, in the folder that was decided for it then. */
    this.isSaved = !fresh
    /** @type {Promise<void> | null} */
    this.settling = null
    // The torrent's own number of each file: the list below loses the refused ones.
    this.files.forEach((file, index) => { file.index = index })
    // Judged three times, refused on any: by the name the torrent gives the file, by the path this store itself made for it,
    // and a path that names a stream inside a file is never written whatever it is called (`storePathNamesStream`).
    // The first two:
    // (`super` above), so the file that would really be written is the one judged, whatever the library does with a name
    // (security audit 2026-11-11, second pass: a name ending in a separator was written as the program before it).
    const byName = Array.isArray(opts.files) ? dangerousTorrentFileIndexes(opts.files) : []
    const byWrittenPath = this.files.flatMap((file, index) => isDangerousTorrentFileName(file.path) || storePathNamesStream(file.path) ? [index] : [])
    // And by place: never into the app's own cache folder, nor onto something that already exists under another spelling of
    // its name (writePlaces.js). Judged on disk, when the store is made.
    const byPlace = addedTo ? refusedWritePlaces(this.files.map((file) => file.path), addedTo) : []
    // And a file another download holds that no folder of its own could be found for (heldFiles.js): never written.
    const byHolder = settled?.refused || []
    const refusedIndexes = [...new Set([...byName, ...byWrittenPath, ...byPlace, ...refusedWhereAdded, ...byHolder])].sort((a, b) => a - b)
    /** @type {number[]} */
    this.refusedFileIndexes = refusedIndexes
    /** @type {Set<number>} Pieces holding some refused byte. */
    this.guardedPieces = new Set()
    /** @type {Set<number>} Pieces holding nothing but refused bytes. */
    this.refusedPieces = new Set()
    this.refusedFiles = new Set()
    if (!refusedIndexes.length) return
    // The guard depends on fs-chunk-store's layout (one entry per file, a chunk map of file slices). Fail closed if it moved.
    if (this.files?.length !== opts.files.length || !Array.isArray(this.chunkMap) || this.length === Infinity) {
      throw new Error('Unsafe file guard: unexpected chunk store layout')
    }
    const refused = this.refusedFiles = new Set(refusedIndexes.map((index) => this.files[index]))
    for (const file of refused) {
      file.open = (cb) => queueMicrotask(() => cb(new Error('Unsafe file guard: refused file is never opened')))
    }
    this.chunkMap.forEach((targets, index) => {
      if (!targets?.some((target) => refused.has(target.file))) return
      this.guardedPieces.add(index)
      if (targets.every((target) => refused.has(target.file) || target.to <= target.from)) this.refusedPieces.add(index)
    })
    // `close` and `destroy` walk this list; a refused path is never theirs to open or remove.
    this.files = this.files.filter((file) => !refused.has(file))
    if (opts.torrent) {
      // WebTorrent wraps a store in cache-chunk-store right after building it, and that cache reads whole pieces and slices
      // them, which a boundary piece can never give. Unwrapped, every read reaches this store with its own range: a kept file's
      // range reads back, a refused one fails (a peer asking for it gets a reject, never invented bytes).
      opts.torrent._storeCacheSlots = 0
      guardTorrentSelections(opts.torrent, this)
    }
  }

  /**
   * Subscribe to store read/write queue transitions (used by `streamPacing.js`).
   * @param {(ev: { kind: string, ms?: number, activeReads: number, activeWrites: number, pendingWrites: number }) => void} listener
   * @returns {() => void}
   */
  onIoState (listener) {
    if (typeof listener !== 'function') return () => {}
    this._ioListeners.add(listener)
    return () => { this._ioListeners.delete(listener) }
  }

  _emitIoState (kind, ms) {
    if (!this._ioListeners.size) return
    const ev = { kind, ...(ms !== undefined ? { ms } : {}), activeReads: this._activeReads, activeWrites: this._activeWrites, pendingWrites: this._pendingWrites.length }
    for (const fn of this._ioListeners) {
      try { fn(ev) } catch {}
    }
  }

  /**
   * Read a piece. The engine takes any failed read for a damaged piece and fetches it again, so a file that another program holds for a
   * moment is waited for. One held for longer is said to be (`_filesHeld`), and is asked for once a piece from then on.
   */
  get (index, opts, cb) {
    if (typeof opts === 'function') return this.get(index, null, opts)
    this._activeReads++
    const startedAt = performance.now()
    let finished = false
    const releaseRead = () => {
      if (finished) return
      finished = true
      if (this._activeReads > 0) this._activeReads--
      this._emitIoState('readDone', performance.now() - startedAt)
      this._drainWrites()
    }
    super.get(index, opts, (err, buf) => {
      if (!err) this.heldSince = 0
      if (!isBusy(err) || this.closed) {
        releaseRead()
        return cb(err, buf)
      }
      // The library opens a file once, and after a failure answers "Not opened" for good.
      for (const { file } of this.chunkMap[index] || []) file.open((_, opened) => { if (opened && !opened.opened && !opened._queued?.length) opened._needsOpen = true })
      this.heldSince ||= Date.now()
      if (Date.now() - this.heldSince < HELD_MAX_MS) {
        releaseRead()
        return void setTimeout(() => this.get(index, opts, cb), HELD_RETRY_MS)
      }
      if (this.torrent) this.torrent._filesHeld = true
      releaseRead()
      cb(err)
    })
  }

  /**
   * Whether the kept slices of a guarded piece read back whole from disk.
   * @param {number} index
   * @param {(err: Error | null, whole?: boolean) => void} cb
   */
  readKept (index, cb) {
    const targets = (this.chunkMap[index] || []).filter((target) => !this.refusedFiles.has(target.file) && target.to > target.from)
    let pending = targets.length
    if (!pending) return queueMicrotask(() => cb(null, false))
    let failed = false
    for (const target of targets) {
      this.get(index, { offset: target.from, length: target.to - target.from }, (err, buf) => {
        if (failed) return
        if (err || buf?.length !== target.to - target.from) { failed = true; return cb(null, false) }
        if (--pending === 0) cb(null, true)
      })
    }
  }

  /**
   * Before the first bytes go into a file: one that is not wanted right now (it only gets the ends of pieces it shares with
   * its neighbours) is set up to take the room of those bytes, not of its whole length. A wanted file is left as it is; it
   * fills its length anyway.
   * @param {{ path: string, index: number, prepared?: boolean }} file
   */
  async prepare (file) {
    if (!(this.torrent?._wantedFileIndexes instanceof Set && this.torrent._wantedFileIndexes.has(file.index))) await keepSmallOnDisk(file.path)
    file.prepared = true
  }

  /**
   * The place of a file, looked at again right before its first bytes are written (the first look was when the store was made,
   * and saw nothing of a place that was not there yet). A place that is wrong now stops the download: by now the engine may
   * hold pieces of the file's neighbours, so the file cannot quietly be left out as at the start. Added again (or after a
   * restart) the release is judged from the start, and gets its other files.
   * @param {{ path: string, placeSeen?: boolean }} file
   */
  placeStillRight (file) {
    if (file.placeSeen || !this.addedTo) return true
    file.placeSeen = true
    return !refusedWritePlaces([file.path], this.addedTo).length
  }

  /** @param {any} file one of this store's files: its `open` answers "not there" until the file is on disk or being written */
  openOnlyWhatIsThere (file) {
    const open = file.open
    file.open = (cb) => file.wasThere || file.madeHere ? open(cb) : queueMicrotask(() => cb(Object.assign(new Error('Not on disk yet'), { code: 'ENOENT' })))
  }

  /** Whether a file came whole from TorBox or the Download Server for this very release. @param {any} file */
  isFromTorbox (file) {
    return !!this.torrent?.client?.torboxKept?.holds?.(this.torrent.infoHash, file.path, file.length)
  }

  /**
   * Before the first write of a new download: the files that were already there are held against the release. By now the
   * engine has checked every piece on disk, so a file fits when each of its pieces passed that check or is empty. All fit
   * (the release added again, whole or half-finished): it goes on where it is. One does not (somebody else's file of the
   * same name): the whole download is moved into a folder of its own, and nothing has been written yet.
   */
  async settleExisting () {
    const held = (index) => this.isHeld(index)
    for (const file of this.files) {
      if (!file.wasThere) continue
      const [first, last] = this.piecesOf(file)
      const pieces = []
      // One that came whole from TorBox for this very release: the pieces it shares with a neighbour that is not there yet cannot be checked,
      // and are no sign of somebody else's file.
      const isFromTorbox = this.isFromTorbox(file)
      for (let index = first; index <= last; index++) {
        const from = Math.max(0, index * this.chunkLength - file.offset)
        const isShared = index * this.chunkLength < file.offset || (index + 1) * this.chunkLength > file.offset + file.length
        pieces.push({ from, to: Math.min(file.length, (index + 1) * this.chunkLength - file.offset), held: held(index) || (isFromTorbox && isShared) })
      }
      if (!await fitsRelease(file.path, { length: file.length, pieces })) return this.moveAside()
    }
  }

  isHeld (index) {
    return !!this.torrent?.bitfield?.get?.(index)
  }

  /** The first and the last piece that hold some of a file. @param {any} file @returns {[number, number]} */
  piecesOf (file) {
    const first = Math.floor(file.offset / this.chunkLength)
    return [first, file.length ? Math.floor((file.offset + file.length - 1) / this.chunkLength) : first - 1]
  }

  /** What was there is this release's, whole: nothing will be written into it, so there is nothing left to check at the next start. */
  noteWholeFiles () {
    const isWhole = (file) => {
      const [first, last] = this.piecesOf(file)
      for (let index = first; index <= last; index++) if (!this.isHeld(index)) return false
      return true
    }
    if (this.unsettled && this.files.every((file) => !file.wasThere || isWhole(file))) this.torrent._filesUnchecked = false
  }

  /** The files that were there are checked: written down before anything is written into them. */
  async noteSettled () {
    if (this.stopped || !this.torrent) return
    this.torrent._filesUnchecked = false
    await this.torrent.client?.saveTorrent?.(this.torrent)
  }

  /** Whether a piece on the disk is the release's. Not asked of the engine: that answers with the bytes that are about to be written. @param {number} index */
  isRightOnDisk (index) {
    return new Promise((resolve) => this.get(index, (error, bytes) => resolve(!error && createHash('sha1').update(bytes).digest('hex') === this.torrent._hashes?.[index])))
  }

  /**
   * Before the first bytes of a saved download go into a file that was there when it was loaded, and of which it has nothing: the viewer can
   * have put it there while the app was closed. It fits when every piece of it is the release's or empty; else the download stops.
   * @param {any} file
   */
  async lookAtUnknown (file) {
    const [first, last] = this.piecesOf(file)
    const isKnown = this.torrent._madeFileIndexes?.has(file.index) || this.isFromTorbox(file) || Array.from({ length: last - first + 1 }, (_, n) => first + n).some((index) => this.isHeld(index))
    if (!isKnown) {
      const pieces = []
      for (let index = first; index <= last; index++) {
        const from = Math.max(0, index * this.chunkLength - file.offset)
        const to = Math.min(file.length, (index + 1) * this.chunkLength - file.offset)
        // A piece with some of a refused file in it can never be checked.
        const fits = this.guardedPieces.has(index) || await this.isRightOnDisk(index)
        pieces.push({ from, to, held: fits })
      }
      if (!await fitsRelease(file.path, { length: file.length, pieces })) {
        this.stopped = new Error(`${this.torrent.name || 'A download'} was stopped: "${basename(file.path)}" is already there and is not part of it. Move that file or give it another name, then start the download again.`)
      }
    }
    file.isKnown = true
  }

  /** Move this download, of which nothing has been written, into a folder of its own; what the engine read from the files that were there counts for nothing. */
  async moveAside () {
    const target = this.torrent && this.addedTo && this.listed ? freeSeparateFolder(this.torrent, this.addedTo, this.listed) : null
    const paths = target ? storePaths(target, this.listed) : null
    if (!paths || refusedWritePlaces(this.files.map((file) => paths[file.index]), this.addedTo).length) {
      this.stopped = new Error(`${this.torrent?.name || 'A download'} was stopped: a file of the same name is already there, and no folder of its own could be made for it.`)
      return
    }
    // Let go of the files that were read, then point every file at its new place. Nothing is opened there until it is written.
    let Opened = null
    await Promise.all(this.files.map((file) => new Promise((resolve) => file.open((error, opened) => {
      if (error || !opened) return resolve()
      Opened = opened.constructor
      opened.close(() => resolve())
    }))))
    if (!Opened) { this.stopped = new Error(`${this.torrent?.name || 'A download'} was stopped: a file of the same name is already there.`); return }
    for (const file of this.files) {
      file.path = paths[file.index]
      file.wasThere = false
      file.madeHere = false
      file.placeSeen = false
      let opening = null
      file.open = (cb) => {
        opening ||= new Promise((resolve, reject) => {
          if (this.closed) return reject(new Error('Storage is closed'))
          fs.mkdir(dirname(file.path), { recursive: true }, (error) => error || this.closed ? reject(error || new Error('Storage is closed')) : resolve(new Opened(file.path)))
        })
        opening.then((opened) => cb(null, opened), (error) => { opening = null; cb(error) })
      }
      this.openOnlyWhatIsThere(file)
    }
    this.path = target
    const torrent = this.torrent
    torrent.path = target
    torrent._separateFolder = { folder: target, because: '' }
    // Pieces the engine found in the files that were there are not this download's: it has none of them in its own folder.
    const count = torrent.pieces?.length || 0
    for (let index = 0; index < count; index++) if (torrent.bitfield?.get?.(index)) torrent._markUnverified?.(index)
    torrent.emit?.('separateFolder', torrent._separateFolder)
  }

  put (index, buf, cb) {
    if (this.stopped) return queueMicrotask(() => cb?.(this.stopped))
    if (this.settling) return void this.settling.then(() => this.put(index, buf, cb))
    if (this.unsettled && !this.closed) {
      this.unsettled = false
      this.settling = this.settleExisting().then(() => this.noteSettled()).catch((error) => { this.stopped = error instanceof Error ? error : new Error(String(error)) }).finally(() => { this.settling = null })
      return void this.settling.then(() => this.put(index, buf, cb))
    }
    const fresh = this.closed ? [] : (this.chunkMap[index] || []).filter(({ file, from, to }) => to > from && !file.prepared && !this.refusedFiles.has(file))
    if (!fresh.length) return this.write(index, buf, cb)
    const unknown = this.isSaved && this.addedTo && this.torrent ? fresh.filter(({ file }) => file.wasThere && !file.madeHere && !file.isKnown) : []
    if (unknown.length) {
      return void Promise.all(unknown.map(({ file }) => (file.looking ??= this.lookAtUnknown(file))))
        .catch((error) => { this.stopped = error instanceof Error ? error : new Error(String(error)) })
        .then(() => this.put(index, buf, cb))
    }
    // The second look, before a file's first bytes: its place (writePlaces.js), and that nobody put a file there since the
    // store was made (one this store did not make, and that was not there at the first look, is somebody else's, unless it came
    // for this very release another way).
    const wrong = fresh.filter(({ file }) => !this.placeStillRight(file) || (!file.wasThere && !file.madeHere && fs.existsSync(file.path) && !this.isFromTorbox(file)))
    if (wrong.length) {
      this.stopped = new Error(`${this.torrent?.name || 'A download'} was stopped: "${basename(wrong[0].file.path)}" would have been written over something that is not its own. Add it again to get its other files.`)
      return queueMicrotask(() => cb?.(this.stopped))
    }
    // One that came whole another way and has been deleted since is made anew here, with a few of its bytes: no longer a whole file.
    for (const { file } of fresh) if (this.isFromTorbox(file) && !fs.existsSync(file.path)) this.torrent.client.torboxKept.prunePaths?.(this.torrent.infoHash, [file.path])?.catch(() => {})
    // Every file this piece touches is this store's own from here on (an empty file too: it is made by the write).
    for (const { file } of this.chunkMap[index] || []) {
      if (this.refusedFiles.has(file)) continue
      // Remembered with the download: what it deletes by itself is only what it made (heldFiles.js `ownFiles`).
      if (this.torrent && !file.madeHere && !fs.existsSync(file.path)) (this.torrent._madeFileIndexes ||= new Set()).add(file.index)
      file.madeHere = true
    }
    Promise.all(fresh.map(({ file }) => (file.preparing ??= this.prepare(file)))).then(() => this.write(index, buf, cb))
  }

  write (index, buf, cb) {
    if (typeof cb !== 'function') cb = () => {}
    if (this.closed) return queueMicrotask(() => cb(new Error('Storage is closed')))
    if (this._activeReads > 0 || this._activeWrites >= this._maxConcurrentWrites) {
      this._pendingWrites.push({ index, buf, cb })
      this._emitIoState('writeQueued')
      return
    }
    this._dispatchWrite(index, buf, cb)
  }

  _drainWrites () {
    while (!this.closed && this._activeReads === 0 && this._activeWrites < this._maxConcurrentWrites && this._pendingWrites.length > 0) {
      const next = this._pendingWrites.shift()
      this._dispatchWrite(next.index, next.buf, next.cb)
    }
  }

  _flushClosedWrites () {
    if (!this._pendingWrites.length) return
    const queued = this._pendingWrites.splice(0)
    const err = new Error('Storage is closed')
    for (const item of queued) queueMicrotask(() => item.cb(err))
  }

  close (cb) {
    this._flushClosedWrites()
    return super.close(cb)
  }

  destroy (cb) {
    this._flushClosedWrites()
    return super.destroy(cb)
  }

  _dispatchWrite (index, buf, cb) {
    this._activeWrites++
    let released = false
    const releaseWrite = () => {
      if (released) return
      released = true
      if (this._activeWrites > 0) this._activeWrites--
      this._emitIoState('writeDone')
      this._drainWrites()
    }
    const safeCb = (err) => {
      releaseWrite()
      // Mid-download disk full: do NOT pass ENOSPC/EDQUOT to WebTorrent's store.put callback (which immediately calls
      // `torrent._destroy(err)`, wiping the download from UI and dropping its bitfield). Instead mark the piece
      // unverified and emit `noSpace` so TorrentClient cleanly pauses the torrent with `_noSpace = true`.
      if (err && (err.code === 'ENOSPC' || err.code === 'EDQUOT')) {
        try { this.torrent?._markUnverified?.(index) } catch (_) {}
        try { this.torrent?.emit?.('noSpace', err) } catch (_) {}
        return
      }
      cb(err)
    }
    if (!this.guardedPieces.has(index)) return super.put(index, buf, safeCb)
    if (this.closed) return queueMicrotask(() => safeCb(new Error('Storage is closed')))
    const expected = index === this.lastChunkIndex ? this.lastChunkLength : this.chunkLength
    if (buf.length !== expected) return queueMicrotask(() => safeCb(new Error('Chunk length must be ' + expected)))
    // Only the slices of files Shiro keeps, each at its own range: never the whole piece into one file.
    const targets = this.chunkMap[index].filter((target) => !this.refusedFiles.has(target.file))
    let pending = targets.length
    if (!pending) return queueMicrotask(() => safeCb(null))
    let failed = false
    for (const target of targets) {
      target.file.open((err, file) => {
        if (failed) return
        if (err) { failed = true; return safeCb(err) }
        file.write(target.offset, buf.subarray(target.from, target.to), (error) => {
          if (failed) return
          if (error) { failed = true; return safeCb(error) }
          if (--pending === 0) safeCb(null)
        })
      })
    }
  }
}

/**
 * The runs of `start..end` that hold some byte Shiro keeps.
 * @param {number} start
 * @param {number} end
 * @param {Set<number>} refusedPieces
 */
function keptRuns (start, end, refusedPieces) {
  const runs = []
  let from = null
  for (let index = start; index <= end + 1; index++) {
    const kept = index <= end && !refusedPieces.has(index)
    if (kept && from === null) from = index
    if (!kept && from !== null) {
      runs.push([from, index - 1])
      from = null
    }
  }
  return runs
}

/**
 * Clip every selection of `torrent` to pieces holding some byte Shiro keeps, and count refused files as complete.
 * @param {any} torrent
 * @param {UnsafeFileGuardStore} store
 */
function guardTorrentSelections (torrent, store) {
  const { refusedPieces } = store
  const refusedFileIndexes = new Set(store.refusedFileIndexes)
  torrent._unsafeFileGuard = { fileIndexes: [...store.refusedFileIndexes], refusedPieces: [...refusedPieces].sort((a, b) => a - b) }
  // `select`, file selections, streams and `_markUnverified` all go through `_select`.
  const select = torrent._select.bind(torrent)
  torrent._select = (start = 0, end = torrent.pieces.length - 1, ...rest) => {
    for (const [from, to] of keptRuns(start, end, refusedPieces)) select(from, to, ...rest)
  }
  const critical = torrent.critical.bind(torrent)
  torrent.critical = (start, end) => {
    for (const [from, to] of keptRuns(start, end, refusedPieces)) critical(from, to)
  }
  // A boundary piece's refused slice is never stored, so its hash cannot be recomputed after a restart. It was hash-verified
  // before it was written (WebTorrent puts only a verified piece), so trust the bitfield that recorded it, as WebTorrent itself
  // trusts a startup bitfield, once its kept slices read back whole. Never a piece of refused bytes only.
  const verifyPiece = torrent._verifyPiece.bind(torrent)
  torrent._verifyPiece = (index, cb) => {
    if (!store.guardedPieces.has(index)) return verifyPiece(index, cb)
    // As `_verifyPiece` does: a torrent destroyed mid-verify ends the scan instead of marking pieces on it.
    const destroyed = () => torrent.destroyed && (cb(new Error('torrent is destroyed')), true)
    if (destroyed()) return
    if (store.refusedPieces.has(index) || !torrent.bitfield?.get(index)) return queueMicrotask(() => destroyed() || cb(null, false))
    store.readKept(index, (_, whole) => destroyed() || cb(null, !!whole))
  }
  const checkDone = torrent._checkDone.bind(torrent)
  torrent._checkDone = () => {
    // Nothing of a refused file is ever fetched; without this a torrent holding one would never finish.
    torrent.files?.forEach((file, index) => { if (refusedFileIndexes.has(index)) file.done = true })
    return checkDone()
  }
}
