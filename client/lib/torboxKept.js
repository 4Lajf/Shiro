import { basename, dirname } from 'path'
import { lstat } from 'fs/promises'
import { placeState } from './placeState.js'
import { diskPath, filesOnDisk, removeTorrentFiles } from './torrentFiles.js'
import Cache from './torrentcache.js'
import { videoRx } from '@/modules/util.js'

const KEPT_KEY = 'torbox.json'

/**
 * What came from TorBox and is on disk, and what was asked for and is not there yet. There is no torrent and so no saved entry of it
 * (torrentcache.js): without this list nobody knew after a restart that it was downloaded, "Delete the file" had no files to delete, and a
 * download under way was forgotten.
 *
 * One small file among the app's own data, not in the download folder as the saved entries are: files are deleted for what it says, so nobody
 * else may write it, and it stays the same when the viewer chooses another download folder. Without such a place it lasts as long as the app runs.
 *
 * `unfinished` are the files being written right now: one still there at the next start was left by a program that was closed in the middle.
 *
 * @typedef {{ folder: string, path: string }} OneFile `path` as the release names it, under `folder`
 * @typedef {OneFile & { length: number }} KeptFile
 * @typedef {{ name: string, magnetURI: string, addedAt: number }} About
 * @typedef {{ magnet: string, downloadPath: string, episodes: any, stageOpts: any }} Request
 * @typedef {{ releases: Record<string, About & { files: KeptFile[] }>, asked: Record<string, About & { requests: Request[] }>, unfinished: OneFile[] }} List
 */
export default class TorboxKept {
  /**
   * @param {{ downloadRoots: () => string[] }} client the torrent worker
   * @param {string} [dataFolder] the folder of the app's own data
   */
  constructor (client, dataFolder) {
    this.client = client
    this.store = dataFolder ? new Cache(dataFolder) : null
    /** @type {List | null} */
    this.list = null
    /** One change or look at a time. @type {Promise<any>} */
    this.last = Promise.resolve()
    this.inTurn(() => {}).catch(() => {})
  }

  /** @template T @param {(list: List) => T | Promise<T>} run @param {boolean} [saves] @returns {Promise<T>} */
  inTurn (run, saves = false) {
    const next = this.last.then(async () => {
      if (!this.list) await this.read()
      const result = await run(this.list)
      if (saves) await this.store?.set(KEPT_KEY, this.list, false)
      return result
    })
    this.last = next.catch(() => {})
    return next
  }

  async read () {
    const { releases, asked, unfinished } = (await this.store?.getJSON(KEPT_KEY)) || {}
    this.list = { releases: releases || {}, asked: asked || {}, unfinished: [] }
    if (unfinished?.length) {
      this.list.unfinished = await this.removeUnfinished(unfinished)
      await this.store.set(KEPT_KEY, this.list, false)
    }
  }

  /** @param {OneFile[]} files @returns {Promise<OneFile[]>} those that could not be removed, or looked at, this time */
  async removeUnfinished (files) {
    const still = []
    for (const file of files) if (await this.stateOf(file) === 'away' || (await removeKeptFiles([file])).length) still.push(file)
    return still
  }

  /** @param {OneFile} file @returns {Promise<'there' | 'gone' | 'away'>} */
  async stateOf ({ folder, path }) {
    const place = diskPath(folder, path)
    return place ? placeState(dirname(place), basename(place), { roots: [...this.client.downloadRoots(), folder] }) : 'gone'
  }

  /** The files that are about to be written, until `written` says that this is over. @param {OneFile[]} files */
  writing (files) {
    return this.inTurn((list) => { list.unfinished = [...without(list.unfinished, files), ...files] }, true)
  }

  /** @param {OneFile[]} files */
  written (files) {
    return this.inTurn(async (list) => {
      const still = await this.removeUnfinished(files)
      list.unfinished = [...without(list.unfinished, files), ...still]
    }, true)
  }

  /** Something of a release was asked for: remembered until it is there, or left to somebody else. @param {string} hash @param {About} about @param {Request} request */
  ask (hash, about, request) {
    return this.inTurn((list) => {
      const { requests = [] } = list.asked[hash] || {}
      list.asked[hash] = { ...about, requests: [...without(requests, [request]), request] }
    }, true)
  }

  /** @param {string} hash @param {Request[]} requests */
  answered (hash, requests) {
    return this.inTurn((list) => {
      const left = without(list.asked[hash]?.requests || [], requests)
      if (left.length) list.asked[hash].requests = left
      else delete list.asked[hash]
    }, true)
  }

  /** @param {string} hash @returns {Promise<Request[]>} */
  requests (hash) {
    return this.inTurn((list) => list.asked[hash]?.requests || [])
  }

  /**
   * More of a release is on disk.
   * @param {string} hash @param {About} about @param {KeptFile[]} files
   * @param {() => boolean} isWanted asked when it is its turn: it may have been removed meanwhile
   */
  add (hash, about, files, isWanted) {
    return this.inTurn((list) => {
      if (!isWanted()) return
      const all = new Map([...(list.releases[hash]?.files || []), ...files].map((file) => [placeOf(file), file]))
      if (all.size) list.releases[hash] = { ...about, files: [...all.values()] }
    }, true)
  }

  /**
   * Whether a file is one that came whole from TorBox for this release, and is there as it came.
   * @param {string} hash @returns {Promise<(place: string) => Promise<boolean>>}
   */
  async lookUp (hash) {
    const files = await this.inTurn((list) => new Map((list.releases[hash]?.files || []).map((file) => [placeOf(file), file.length])))
    return async (place) => {
      try {
        const found = await lstat(place)
        return found.isFile() && files.get(place.toLowerCase()) === found.size
      } catch { return false }
    }
  }

  /** Take a release off the list. @param {string} hash @returns {Promise<KeptFile[]>} its files, which stay where they are */
  async take (hash) {
    const files = await this.inTurn((list) => list.releases[hash] || list.asked[hash] ? list.releases[hash]?.files || [] : null)
    if (files) await this.inTurn((list) => { delete list.releases[hash]; delete list.asked[hash] }, true)
    return files || []
  }

  /** @returns {Promise<string[]>} */
  hashes () {
    return this.inTurn((list) => [...new Set([...Object.keys(list.releases), ...Object.keys(list.asked)])])
  }

  /** The files of the releases, for a new download that names one of them (heldFiles.js). */
  holders () {
    return Object.entries(this.list?.releases || {}).map(([hash, { name, files }]) => ({ hash, name, paths: files.map((file) => diskPath(file.folder, file.path)).filter(Boolean) }))
  }

  /**
   * The row of a release in the finished list, or null when nothing of it is known. One whose videos are all gone from a folder that can be
   * reached is forgotten. One of which more was asked for can be resumed.
   * @param {string} hash
   */
  async row (hash) {
    const [one, asked] = await this.inTurn((list) => [list.releases[hash], list.asked[hash]])
    if (!one && !asked) return null
    const files = one?.files || []
    const videos = files.filter((file) => videoRx.test(file.path))
    const states = await Promise.all((videos.length ? videos : files).map((file) => this.stateOf(file)))
    if (!asked && states.every((state) => state === 'gone')) {
      await this.take(hash)
      return null
    }
    const isAway = states.length > 0 && !states.includes('there') && states.includes('away')
    const isWhole = isAway || (await Promise.all(files.map((file) => filesOnDisk(file.folder, [file], [0])))).every(Boolean)
    const { name, magnetURI, addedAt } = one || asked
    return {
      infoHash: hash,
      name,
      size: files.reduce((sum, file) => sum + (Number(file.length) || 0), 0),
      progress: asked ? 0 : 1,
      magnetURI,
      addedAt,
      date: new Date(addedAt || Date.now()).toUTCString(),
      incomplete: !!asked || !isWhole,
      ...(isWhole || asked ? {} : { missing_pieces: true }),
      ...(isAway ? { away: true } : {}),
      ...(asked ? {} : { torbox: true }), // nothing to go on with, and nothing to share
      otherFiles: []
    }
  }
}

/** @param {OneFile} file */
const placeOf = (file) => String(diskPath(file.folder, file.path)).toLowerCase()

/** @template T @param {T[]} list @param {T[]} taken @returns {T[]} */
function without (list, taken) {
  const known = new Set(taken.map((one) => JSON.stringify(one)))
  return list.filter((one) => !known.has(JSON.stringify(one)))
}

/**
 * Delete files, and the folders they leave empty, by the rules of "Remove from disk" (`removeTorrentFiles`). One that was written a moment ago
 * is often held by a virus scan: it is tried again.
 * @param {OneFile[]} files @returns {Promise<string[]>} those that could not be deleted
 */
export async function removeKeptFiles (files) {
  const failed = []
  for (const folder of new Set(files.map((file) => file.folder))) {
    const own = files.filter((file) => file.folder === folder)
    let result = await removeTorrentFiles(folder, own)
    for (let n = 0; result.failed.length && n < 4; n++) {
      await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** n))
      result = await removeTorrentFiles(folder, own)
    }
    failed.push(...result.failed)
  }
  return failed
}
