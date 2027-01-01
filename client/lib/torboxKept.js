import { basename, dirname, join } from 'path'
import { lstat, readFile, rename } from 'fs/promises'
import { onceFree } from './busyFiles.js'
import { placeState } from './placeState.js'
import { diskPath, filesOnDisk, removeTorrentFiles } from './torrentFiles.js'
import Cache from './torrentcache.js'
import { fileHashFor } from './util.js'
import { describeEpisodeFiles } from '@/modules/anime/episodeFiles.js'
import { videoRx } from '@/modules/util.js'
import { isOneTooHigh } from '@/modules/seasonal/grab/oldNumbers.js'

const KEPT_KEY = 'torbox.json'
/** A list that could not be written is tried again after so long, each time after twice as long, up to so long. */
const RETRY_MS = 2_000
const RETRY_MAX_MS = 5 * 60_000

/**
 * The list of each data folder that an engine has open. An engine that is restarted can still be closing its files when the next one begins:
 * both have the one list, so neither writes over what the other knows.
 * @type {Map<string, Shared>}
 */
const shared = new Map()

/**
 * What came from TorBox and is on disk, and what was asked for and is not there yet. There is no torrent and so no saved entry of it
 * (torrentcache.js): without this list nobody knew after a restart that it was downloaded, "Delete the file" had no files to delete, and a
 * download under way was forgotten.
 *
 * One small file among the app's own data, not in the download folder as the saved entries are: files are deleted for what it says, so nobody
 * else may write it, and it stays the same when the viewer chooses another download folder. Without such a place it lasts as long as the app runs.
 *
 * A list that is there and cannot be read (another program has the file) is not an empty one: what comes meanwhile is added to it once it can
 * be, and until then nothing is known to be gone (`isHeld`).
 *
 * `unfinished` are the files being written right now: one still there at the next start was left by a program that was closed in the middle.
 *
 * @typedef {{ folder: string, path: string }} OneFile `path` as the release names it, under `folder`
 * @typedef {OneFile & { length: number }} KeptFile
 * @typedef {OneFile & { hash: string }} UnfinishedFile whose it is
 * @typedef {{ name: string, magnetURI: string, addedAt: number, all?: Array<{ path: string, length: number }> }} About `all`: every file of the release, also those
 *   that were not asked for
 * @typedef {{ magnet: string, downloadPath: string, episodes: any, stageOpts: any }} Request
 * @typedef {{ server: string, shareToken: string, selectedFiles?: string[] }} ServerJob a download the Download Server took on
 * @typedef {{ releases: Record<string, About & { files: KeptFile[] }>, asked: Record<string, About & { requests: Request[], waits?: number, unsureAt?: string, jobs?: Record<string, ServerJob> }>, unfinished: UnfinishedFile[] }} List
 * @typedef {{ list: List | null, isRead: boolean, last: Promise<any>, timer: any, wait: number, engines: number }} Shared `last`: one change or look at a time
 */
export default class TorboxKept {
  /**
   * @param {{ downloadRoots: () => string[] }} client the torrent worker
   * @param {string} [dataFolder] the folder of the app's own data
   */
  constructor (client, dataFolder) {
    this.client = client
    this.store = dataFolder ? new Cache(dataFolder) : null
    this.dataFolder = dataFolder
    /** @type {Shared} */
    this.at = (dataFolder && shared.get(dataFolder)) || { list: null, isRead: false, last: Promise.resolve(), timer: null, wait: RETRY_MS, engines: 0 }
    this.at.engines++
    if (dataFolder) shared.set(dataFolder, this.at)
    this.inTurn(() => {}).catch(() => {})
  }

  /** The engine is done with it. What was asked for until now is still written. */
  close () {
    if (this.isClosed) return
    this.isClosed = true
    const { at } = this
    at.last.then(() => {
      if (--at.engines) return
      clearTimeout(at.timer)
      if (shared.get(this.dataFolder) === at) shared.delete(this.dataFolder)
    })
  }

  /** Until every change asked for so far is written. */
  settled () {
    return this.at.last
  }

  /** Whether there is a list that cannot be read right now. */
  get isHeld () {
    return !this.at.isRead
  }

  /** @template T @param {(list: List) => T | Promise<T>} run @param {boolean} [saves] @returns {Promise<T>} */
  inTurn (run, saves = false) {
    const { at } = this
    const next = at.last.then(async () => {
      if (!at.isRead) await this.read()
      const result = await run(at.list)
      if (saves) await this.save()
      return result
    })
    at.last = next.catch(() => {})
    return next
  }

  async save () {
    const { at } = this
    if (!this.store || !at.engines) return
    if (at.isRead && await this.store.set(KEPT_KEY, at.list, false).catch(() => false)) {
      at.wait = RETRY_MS
      return
    }
    at.timer ||= setTimeout(() => {
      at.timer = null
      at.wait = Math.min(at.wait * 2, RETRY_MAX_MS)
      this.inTurn(() => {}, true).catch(() => {})
    }, at.wait)
    at.timer.unref?.()
  }

  async read () {
    const { at } = this
    const isFirst = !at.list
    at.list ||= { releases: {}, asked: {}, unfinished: [] }
    let saved = readable({})
    let isWhole = true
    if (this.store) {
      let place = ''
      try {
        place = join(await this.store.cacheFolder, KEPT_KEY)
        const text = await (isFirst ? onceFree(() => readFile(place, 'utf8')) : readFile(place, 'utf8'))
        try {
          const said = JSON.parse(text)
          saved = readable(said)
          if (JSON.stringify(saved) !== JSON.stringify(said)) throw new Error('Not all of it is a list')
        } catch {
          await onceFree(() => rename(place, `${place}.damaged`)) // not written over: something can still be read out of it by hand
          isWhole = false
        }
      } catch (error) {
        if (error?.code !== 'ENOENT') return
      }
    }
    const { list } = at
    for (const [hash, one] of Object.entries(saved.releases)) {
      list.releases[hash] = {
        ...one,
        ...list.releases[hash],
        files: joined(one.files, list.releases[hash]?.files),
        ...(one.proven?.length || list.releases[hash]?.proven?.length ? { proven: joinedProven(one.proven, list.releases[hash]?.proven) } : {})
      }
    }
    for (const [hash, one] of Object.entries(saved.asked)) {
      const { requests = [] } = list.asked[hash] || {}
      list.asked[hash] = { ...one, ...list.asked[hash], requests: [...without(one.requests, requests), ...requests] }
    }
    at.isRead = true
    const left = without(saved.unfinished, list.unfinished)
    list.unfinished.push(...await this.removeUnfinished(left))
    if (left.length || !isWhole) await this.save()
  }

  /** @param {UnfinishedFile[]} files @returns {Promise<UnfinishedFile[]>} those that could not be removed, or looked at, this time */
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

  /** The files that are about to be written, until `written` says that this is over. @param {UnfinishedFile[]} files */
  writing (files) {
    return this.inTurn((list) => { list.unfinished = [...without(list.unfinished, files), ...files] }, true)
  }

  /** @param {UnfinishedFile[]} files */
  written (files) {
    return this.inTurn(async (list) => {
      const still = await this.removeUnfinished(files)
      list.unfinished = [...without(list.unfinished, files), ...still]
    }, true)
  }

  /**
   * Something of a release was asked for: remembered until it is there, or left to somebody else.
   * @param {string} hash @param {About} about @param {Request} request @param {() => boolean} [isWanted] asked when it is its turn
   */
  ask (hash, about, request, isWanted = () => true) {
    return this.inTurn((list) => {
      if (!isWanted()) return
      const { requests = [], waits, unsureAt, jobs } = list.asked[hash] || {}
      list.asked[hash] = { ...about, ...(waits ? { waits } : {}), ...(unsureAt ? { unsureAt } : {}), ...(jobs ? { jobs } : {}), requests: [...without(requests, [request]), request] }
    }, true)
  }

  /** What was asked for waits for the Download Server, which could not be asked so many times now; 0: it does not wait. @param {string} hash @param {number} tries @param {string} [unsureAt] the server that may have taken it all the same */
  waits (hash, tries, unsureAt = '') {
    return this.inTurn((list) => {
      if (!list.asked[hash]) return
      if (tries) list.asked[hash].waits = tries
      else delete list.asked[hash].waits
      if (tries && unsureAt) list.asked[hash].unsureAt = unsureAt
      else delete list.asked[hash].unsureAt
    }, true)
  }

  /** @param {string} hash @returns {Promise<(About & { requests: Request[], waits: number, unsureAt?: string }) | null>} what was waiting when the app was closed */
  waiting (hash) {
    return this.inTurn((list) => list.asked[hash]?.waits ? list.asked[hash] : null)
  }

  /** The Download Server took on what was asked for: a later try goes on with that one, as each new one counts against the access pass. @param {string} hash @param {string} what @param {ServerJob} job */
  tookOn (hash, what, job) {
    return this.inTurn((list) => {
      if (list.asked[hash]) list.asked[hash].jobs = { ...list.asked[hash].jobs, [what]: job }
    }, true)
  }

  /** @param {string} hash @param {string} what @returns {Promise<ServerJob | null>} */
  jobOf (hash, what) {
    return this.inTurn((list) => list.asked[hash]?.jobs?.[what] || null)
  }

  /** @param {string} hash @param {Request[]} requests */
  async answered (hash, requests) {
    if (!(await this.requests(hash)).length) return // most releases never are at TorBox
    await this.inTurn((list) => {
      const left = without(list.asked[hash]?.requests || [], requests)
      if (left.length) list.asked[hash].requests = left
      else delete list.asked[hash]
    }, true)
  }

  /**
   * Move pending requests from a synthetic placeholder hash (e.g. sha1 of an HTTP .torrent URL)
   * to the real BitTorrent infohash resolved by the Download Server so transient errors, pauses,
   * and queued follow-up stages all read and clear the same `asked` key.
   * @param {string} fromHash
   * @param {string} toHash
   * @param {Partial<About> | null} [aboutOverride]
   */
  rekeyAsked (fromHash, toHash, aboutOverride = null) {
    const fromKey = String(fromHash || '').toLowerCase()
    const toKey = String(toHash || '').toLowerCase()
    if (!fromKey || !toKey || fromKey === toKey) return Promise.resolve()
    return this.inTurn((list) => {
      const prev = list.asked[fromKey]
      if (!prev) return
      const syntheticMagnet = `magnet:?xt=urn:btih:${fromKey}`
      const targetMagnet = `magnet:?xt=urn:btih:${toKey}`
      const moved = (Array.isArray(prev.requests) ? prev.requests : []).map((req) => (
        req && typeof req.magnet === 'string' && req.magnet.toLowerCase() === syntheticMagnet
          ? { ...req, magnet: targetMagnet }
          : req
      ))
      const existing = list.asked[toKey]
      const existingReqs = Array.isArray(existing?.requests) ? existing.requests : []
      const merged = [...without(existingReqs, moved), ...moved]
      if (merged.length) {
        const { requests: _prevReqs, ...prevMeta } = prev
        const { requests: _existingReqs, ...existingMeta } = existing || {}
        list.asked[toKey] = {
          ...prevMeta,
          ...existingMeta,
          ...(aboutOverride || {}),
          magnetURI: aboutOverride?.magnetURI || existingMeta.magnetURI || targetMagnet,
          requests: merged
        }
      }
      delete list.asked[fromKey]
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
   * @param {Array<any>} [proven] seasonal episode file proofs confirmed when TorBox wrote them
   */
  add (hash, about, files, isWanted, proven = []) {
    return this.inTurn((list) => {
      if (!isWanted()) return
      const existing = list.releases[hash]
      const all = joined(existing?.files, files)
      const allProven = joinedProven(existing?.proven, proven)
      const manifest = joinedManifest(existing?.all, about?.all)
      const isPartial = !manifest.length && Boolean(about?.partial || existing?.partial)
      if (all.length) {
        const { partial: _dropPartial, ...cleanAbout } = about || {}
        list.releases[hash] = {
          ...cleanAbout,
          ...(manifest.length ? { all: manifest } : {}),
          ...(isPartial ? { partial: true } : {}),
          files: all,
          ...(allProven.length ? { proven: allProven } : {})
        }
      }
    }, true)
  }

  /** Merge additional seasonal episode proofs onto an already-kept release without altering its metadata. @param {string} hash @param {Array<any>} proven */
  addProven (hash, proven = []) {
    const key = String(hash || '').toLowerCase()
    if (!Array.isArray(proven) || !proven.length) return Promise.resolve()
    return this.inTurn((list) => {
      const existing = list.releases[key]
      if (!existing) return
      const allProven = joinedProven(existing.proven, proven)
      if (allProven.length) list.releases[key] = { ...existing, proven: allProven }
    }, true)
  }

  /** Recorded seasonal episode proof for a TorBox release, or null when none was kept for that target. @param {string} hash @param {{ targetMediaId: number, targetEpisode: number }} target */
  provenFor (hash, target) {
    const key = String(hash || '').toLowerCase()
    return this.inTurn((list) => {
      const entries = list.releases[key]?.proven
      if (!Array.isArray(entries)) return null
      const ofShow = entries.filter((entry) => entry.targetMediaId === target.targetMediaId)
      const exact = ofShow.find((entry) => entry.targetEpisode === target.targetEpisode)
      if (exact) return exact
      // One kept from before the show was counted from 0 (diskProof.js `countedAnew`).
      const older = ofShow.find((entry) => isOneTooHigh(entry.targetEpisode, target.targetEpisode, [entry.filePath]))
      return older ? { ...older, targetEpisode: target.targetEpisode, ...(older.span ? { span: { first: older.span.first - 1, last: older.span.last - 1 } } : {}) } : null
    })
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

  /**
   * The videos of a release that are there whole, to be played, and every file it has. `proofs`: the identities the app knows a file by
   * from its saved proofs; an older one was made of the size the list had, which can be a little off.
   * @param {string} hash
   * @returns {Promise<{ name: string, videos: Array<{ name: string, path: string, size: number, place: string, proofs: string[] }>, all: Array<{ path: string, length: number }> }>}
   */
  async toPlay (hash) {
    const one = await this.inTurn((list) => list.releases[hash])
    const files = (one?.files || []).filter((file) => videoRx.test(file.path))
    const there = await Promise.all(files.map((file) => filesOnDisk(file.folder, [file], [0])))
    const videos = files.filter((_, index) => there[index]).map(({ folder, path, length }) => ({ name: path.split(/[\\/]/).pop(), path, size: length, place: diskPath(folder, path), folder, proofs: (one.proven || []).filter((entry) => entry.folder === folder && entry.filePath === path && entry.fileHash).map((entry) => entry.fileHash) }))
    return { name: one?.name || '', videos, all: one?.all || [], partial: Boolean(one?.partial) }
  }

  /** Take a release off the list. @param {string} hash @returns {Promise<KeptFile[]>} its files, which stay where they are */
  async take (hash) {
    const files = await this.inTurn((list) => list.releases[hash] || list.asked[hash] ? list.releases[hash]?.files || [] : null)
    if (files) await this.inTurn((list) => { delete list.releases[hash]; delete list.asked[hash] }, true)
    return files || []
  }

  /**
   * Drop files already deleted from disk (e.g. by Smart Storage Cleanup) from a kept release so
   * playback and Downloads stay accurate and never treat remaining files as a whole pack.
   * @param {string} hash
   * @param {Iterable<string>} deletedPaths
   * @returns {Promise<'removed' | 'updated' | 'missing'>}
   */
  async prunePaths (hash, deletedPaths) {
    const key = String(hash || '').toLowerCase()
    const dropSet = new Set([...(deletedPaths || [])].map(normalizeComparePath).filter(Boolean))
    if (!key || !dropSet.size) return 'missing'
    return this.inTurn((list) => {
      const one = list.releases[key]
      if (!one) return 'missing'
      const before = Array.isArray(one.files) ? one.files : []
      const remaining = before.filter((file) => !dropSet.has(normalizeComparePath(diskPath(file.folder, file.path))))
      if (remaining.length === before.length) return 'missing'
      const remainingVideos = remaining.filter((file) => videoRx.test(file.path))
      if (!remaining.length || (before.some((f) => videoRx.test(f.path)) && !remainingVideos.length)) {
        delete list.releases[key]
        return list.asked[key] ? 'updated' : 'removed'
      }
      const remainingSet = new Set(remaining.map((file) => normalizeComparePath(diskPath(file.folder, file.path))))
      const nextProven = Array.isArray(one.proven)
        ? one.proven.filter((entry) => remainingSet.has(normalizeComparePath(diskPath(entry.folder, entry.filePath))))
        : undefined
      const hadAll = Array.isArray(one.all) && one.all.length > 0
      const updated = {
        ...one,
        files: remaining,
        ...(hadAll ? {} : { partial: true })
      }
      if (nextProven?.length) updated.proven = nextProven
      else delete updated.proven
      list.releases[key] = updated
      return 'updated'
    }, true)
  }

  /** @returns {Promise<string[]>} */
  hashes () {
    return this.inTurn((list) => [...new Set([...Object.keys(list.releases), ...Object.keys(list.asked)])])
  }

  /** Whether a file is known to have come from TorBox for a release. @param {string} hash @param {string} place @param {number} length */
  holds (hash, place, length) {
    return !!this.at.list?.releases[String(hash).toLowerCase()]?.files.some((file) => file.length === length && placeOf(file) === String(place).toLowerCase())
  }

  /** The files of the releases, and those that are being written, for a new download that names one of them (heldFiles.js). */
  holders () {
    const { releases = {}, unfinished = [] } = this.at.list || {}
    const pathsOf = (files) => files.map((file) => diskPath(file.folder, file.path)).filter(Boolean)
    return [
      ...Object.entries(releases).map(([hash, { name, files }]) => ({ hash, name, paths: pathsOf(files) })),
      ...unfinished.map(({ hash, folder, path }) => ({ hash, name: basename(path), paths: pathsOf([{ folder, path: path.replace(/(?:\.shiro-(?:tb\.(?:again|part)|relay\.part))+$/, '') }]) }))
    ]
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
      // Unless something came, or was asked for, while the disk was looked at.
      const isForgotten = await this.inTurn((list) => {
        if (list.releases[hash] !== one || list.asked[hash]) return false
        return delete list.releases[hash]
      }, true)
      return isForgotten ? null : this.row(hash)
    }
    const isAway = states.length > 0 && !states.includes('there') && states.includes('away')
    const isWhole = isAway || (await Promise.all(files.map((file) => filesOnDisk(file.folder, [file], [0])))).every(Boolean)
    const { name, magnetURI, addedAt } = one || asked
    const folder = files.find((f) => typeof f?.folder === 'string' && f.folder)?.folder || ''
    const activePaths = (videos.length ? videos : files).map((file) => diskPath(file.folder, file.path)).filter(Boolean)
    const episodes = videos.length
      ? describeEpisodeFiles(
          videos.map((file) => ({
            name: basename(file.path),
            path: file.path,
            folder: file.folder,
            length: Number(file.length) || 0,
            progress: 1,
            done: true
          })),
          {
            fileHash: (file) => fileHashFor(hash, file.name, file.length),
            localPath: (file) => diskPath(file.folder, file.path)
          }
        )
      : []
    return {
      infoHash: hash,
      name,
      ...(folder ? { folder } : {}),
      ...(activePaths.length ? { activePaths } : {}),
      ...(episodes.length ? { episodes } : {}),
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

/** What of a list is in the form it is written in. One entry that is not does not take the others with it. @param {any} said @returns {List} */
function readable (said) {
  const isObject = (one) => !!one && typeof one === 'object' && !Array.isArray(one)
  const isFile = (file) => isObject(file) && typeof file.folder === 'string' && typeof file.path === 'string'
  const entries = (of, part, isOne) => Object.fromEntries(Object.entries(isObject(of) ? of : {})
    .map(([hash, one]) => [hash, isObject(one) && Array.isArray(one[part]) ? { ...one, [part]: one[part].filter(isOne) } : null])
    .filter(([, one]) => one?.[part].length))
  const isProven = (entry) => isObject(entry) && Number.isSafeInteger(entry.targetMediaId) && Number.isFinite(Number(entry.targetEpisode)) && Number.isSafeInteger(entry.fileIndex) && typeof entry.filePath === 'string' && typeof entry.folder === 'string' && Number(entry.length) > 0
  const releases = entries(said?.releases, 'files', isFile)
  for (const one of Object.values(releases)) {
    if (one.all && !(Array.isArray(one.all) && one.all.every((file) => typeof file?.path === 'string'))) delete one.all
    if (one.partial !== true) delete one.partial
    if (one.proven) {
      const valid = Array.isArray(one.proven) ? one.proven.filter(isProven) : []
      if (valid.length) one.proven = valid
      else delete one.proven
    }
  }
  return {
    releases,
    asked: entries(said?.asked, 'requests', (one) => isObject(one) && typeof one.magnet === 'string'),
    unfinished: (Array.isArray(said?.unfinished) ? said.unfinished : []).filter(isFile)
  }
}

/** @param {OneFile} file */
const placeOf = (file) => String(diskPath(file.folder, file.path)).toLowerCase()

function normalizeComparePath (p) {
  const s = String(p || '').replace(/\\/g, '/')
  const unc = s.startsWith('//')
  const collapsed = unc ? '//' + s.slice(2).replace(/\/+/g, '/') : s.replace(/\/+/g, '/')
  return collapsed.replace(/\/+$/, '').toLowerCase()
}

/** Files of two lists, each place once. @param {KeptFile[]} [files] @param {KeptFile[]} [newer] */
const joined = (files = [], newer = []) => [...new Map([...files, ...newer].map((file) => [placeOf(file), file])).values()]

/** Proven TorBox episode entries of two lists, newest entry per (mediaId, episode). */
const joinedProven = (prev = [], newer = []) => [...new Map([...(Array.isArray(prev) ? prev : []), ...(Array.isArray(newer) ? newer : [])].map((entry) => [`${entry.targetMediaId}:${entry.targetEpisode}`, entry])).values()]

/** Preserve the fuller pack manifest when a single-episode relay/TorBox job returns only a subset of files. */
function joinedManifest (prev = [], newer = []) {
  const map = new Map()
  for (const list of [prev, newer]) {
    if (!Array.isArray(list)) continue
    for (const file of list) {
      if (!file || typeof file.path !== 'string' || !file.path) continue
      const key = file.path.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase()
      const existing = map.get(key)
      if (!existing || (Number(file.length) || 0) > (Number(existing.length) || 0)) {
        map.set(key, { path: file.path, length: Math.max(0, Number(file.length) || 0) })
      }
    }
  }
  return [...map.values()]
}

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
