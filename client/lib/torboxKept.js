import { join, basename, dirname, relative, resolve, sep } from 'path'
import { lstat, readFile } from 'fs/promises'
import { onceFree } from './busyFiles.js'
import { insideOne, placeState } from './placeState.js'
import { diskPath, filesOnDisk, removeTorrentFiles } from './torrentFiles.js'
import { videoRx } from '@/modules/util.js'

const KEPT_KEY = 'torbox.json'
/** What a TorBox download writes beside a file while it is not whole (torbox.js). */
const UNFINISHED = /\.shiru-tb\.(?:part|again)$/

/**
 * What came from TorBox and is on disk. There is no torrent and so no saved entry of it (torrentcache.js): without this list nobody knew
 * after a restart that it was downloaded, and "Delete the file" had no files to delete. One small file, in the folder of saved entries:
 * `releases` by info hash, and `unfinished`, the files being written right now. One that is still there at the next start was left by a
 * program that was closed in the middle, and is removed. The list is no proof that a file is the app's to delete: only one in a folder the
 * app downloads into is touched, and never through a link (`removeTorrentFiles`).
 *
 * @typedef {{ folder: string, path: string, length: number }} KeptFile `path` as the release names it, under `folder`
 * @typedef {{ folder: string, path: string }} UnfinishedFile
 * @typedef {{ name: string, magnetURI: string, addedAt: number, files: KeptFile[] }} KeptRelease
 */
export default class TorboxKept {
  /**
   * @param {{ torrentCache: any, downloadRoots: () => string[] }} client the torrent worker
   * @param {() => string[]} roots the folders the app may download into
   */
  constructor (client, roots) {
    this.client = client
    this.roots = roots
    /** @type {{ releases: Record<string, KeptRelease>, unfinished: UnfinishedFile[] } | null} */
    this.list = null
    /** The folder of saved entries it was read from; the viewer can choose another one. */
    this.from = null
    /** One change or look at a time. @type {Promise<any>} */
    this.last = Promise.resolve()
  }

  /** @template T @param {(list: { releases: Record<string, KeptRelease>, unfinished: UnfinishedFile[] }) => T | Promise<T>} run @param {boolean} [saves] @returns {Promise<T>} */
  inTurn (run, saves = false) {
    const next = this.last.then(async () => {
      const isRead = await this.read()
      const result = await run(this.list)
      // A list that is there and cannot be read is not written over with a shorter one.
      if (saves && isRead) await this.client.torrentCache.set(KEPT_KEY, this.list, false)
      return result
    })
    this.last = next.catch(() => {})
    return next
  }

  async read () {
    const cache = this.client.torrentCache
    if (this.list && this.from === cache) return true
    const before = this.list
    let saved = null
    let isRead = true
    try {
      saved = JSON.parse(await onceFree(async () => readFile(join(await cache.cacheFolder, KEPT_KEY), 'utf8')))
    } catch (error) {
      isRead = error instanceof SyntaxError || error?.code === 'ENOENT'
    }
    const isFile = (file) => typeof file?.folder === 'string' && typeof file.path === 'string'
    const releases = {}
    for (const [hash, one] of Object.entries(saved?.releases || {})) {
      const files = (Array.isArray(one?.files) ? one.files : []).filter(isFile)
      if (files.length) releases[hash] = { name: String(one.name || hash), magnetURI: String(one.magnetURI || ''), addedAt: Number(one.addedAt) || 0, files }
    }
    const left = (Array.isArray(saved?.unfinished) ? saved.unfinished : []).filter((file) => isFile(file) && UNFINISHED.test(file.path))
    this.list = { releases: { ...releases, ...before?.releases }, unfinished: before?.unfinished || [] }
    if (isRead) this.from = cache
    if (left.length) {
      const still = await this.removeUnfinished(left.filter((file) => !this.list.unfinished.some((one) => isSame(one, file))))
      this.list.unfinished.push(...still)
      if (isRead) await cache.set(KEPT_KEY, this.list, false)
    }
    return isRead
  }

  /** @param {UnfinishedFile[]} files @returns {Promise<UnfinishedFile[]>} those that could not be removed, or looked at, this time */
  async removeUnfinished (files) {
    const still = []
    for (const file of files) {
      if (await this.stateOf(file) === 'away' || (await this.removeFiles([file])).length) still.push(file)
    }
    return still
  }

  /**
   * Whether a folder is one the app may download into, or is really inside one: a link on the way down can lead anywhere. Judged by its name
   * first, so nothing outside is looked at. The folder the viewer chose may itself be a link.
   * @param {string} folder
   */
  async isOurs (folder) {
    const root = this.roots().filter((one) => insideOne(folder, [one])).sort((a, b) => resolve(b).length - resolve(a).length)[0]
    if (!root) return false
    let at = resolve(root)
    for (const part of relative(at, resolve(folder)).split(sep).filter(Boolean)) {
      at = join(at, part)
      try {
        if ((await lstat(at)).isSymbolicLink()) return false
      } catch (error) {
        return error?.code === 'ENOENT' // nothing further down can be there
      }
    }
    return true
  }

  /** @param {{ folder: string, path: string }} file @returns {Promise<'there' | 'gone' | 'away'>} */
  async stateOf ({ folder, path }) {
    if (!await this.isOurs(folder)) return 'away'
    const place = diskPath(folder, path)
    return place ? placeState(dirname(place), basename(place), { roots: this.client.downloadRoots() }) : 'gone'
  }

  /** Delete files, and the folders they leave empty. @param {Array<{ folder: string, path: string }>} files @returns {Promise<string[]>} those that could not be deleted */
  async removeFiles (files) {
    const failed = []
    for (const folder of new Set(files.map((file) => file.folder))) {
      const own = files.filter((file) => file.folder === folder)
      failed.push(...(await this.isOurs(folder) ? (await onceFreed(() => removeTorrentFiles(folder, own))).failed : own.map((file) => file.path)))
    }
    return failed
  }

  /** The files that are about to be written, until `written` says that this is over. @param {UnfinishedFile[]} files */
  writing (files) {
    return this.inTurn((list) => { list.unfinished = [...list.unfinished.filter((one) => !files.some((file) => isSame(one, file))), ...files] }, true)
  }

  /** @param {UnfinishedFile[]} files */
  written (files) {
    return this.inTurn(async (list) => {
      const still = await this.removeUnfinished(files)
      list.unfinished = [...list.unfinished.filter((one) => !files.some((file) => isSame(one, file))), ...still]
    }, true)
  }

  /**
   * More of a release is on disk.
   * @param {string} hash @param {{ name: string, magnetURI: string, addedAt: number }} about @param {KeptFile[]} files
   * @param {() => boolean} isWanted asked when it is its turn: it may have been removed meanwhile
   */
  add (hash, about, files, isWanted) {
    return this.inTurn((list) => {
      if (!isWanted()) return
      const place = (file) => String(diskPath(file.folder, file.path)).toLowerCase()
      const all = new Map([...(list.releases[hash]?.files || []), ...files].map((file) => [place(file), file]))
      list.releases[hash] = { ...about, files: [...all.values()] }
    }, true)
  }

  /** Take a release off the list. @param {string} hash @returns {Promise<KeptFile[]>} its files, which stay where they are */
  async take (hash) {
    const files = await this.inTurn((list) => list.releases[hash]?.files)
    if (files) await this.inTurn((list) => { delete list.releases[hash] }, true)
    return files || []
  }

  /** @returns {Promise<string[]>} */
  hashes () {
    return this.inTurn((list) => Object.keys(list.releases))
  }

  /**
   * The row of a release in the finished list, or null when nothing of it is kept. One whose videos are all gone from a folder that can be
   * reached is forgotten.
   * @param {string} hash
   */
  async row (hash) {
    const one = await this.inTurn((list) => list.releases[hash])
    if (!one) return null
    const videos = one.files.filter((file) => videoRx.test(file.path))
    const states = await Promise.all((videos.length ? videos : one.files).map((file) => this.stateOf(file)))
    if (states.every((state) => state === 'gone')) {
      await this.take(hash)
      return null
    }
    const isAway = !states.includes('there')
    const isWhole = isAway || (await Promise.all(one.files.map(async (file) => await this.isOurs(file.folder) && filesOnDisk(file.folder, [file], [0])))).every(Boolean)
    return {
      infoHash: hash,
      name: one.name,
      size: one.files.reduce((sum, file) => sum + (Number(file.length) || 0), 0),
      progress: 1,
      magnetURI: one.magnetURI,
      addedAt: one.addedAt,
      date: new Date(one.addedAt || Date.now()).toUTCString(),
      incomplete: !isWhole,
      ...(isWhole ? {} : { missing_pieces: true }),
      ...(isAway ? { away: true } : {}),
      torbox: true,
      otherFiles: []
    }
  }
}

/** @param {UnfinishedFile} one @param {UnfinishedFile} other */
const isSame = (one, other) => one.folder === other.folder && one.path === other.path

/** A file that was written a moment ago is often held by a virus scan: what could not be deleted is tried again. @param {() => Promise<{ failed: string[] }>} remove */
async function onceFreed (remove) {
  let result = await remove()
  for (let n = 0; result.failed.length && n < 4; n++) {
    await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** n))
    result = await remove()
  }
  return result
}
