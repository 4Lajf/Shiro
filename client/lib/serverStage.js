/**
 * What a download by way of a server (the Download Server, TorBox) does alike for both: which files of the release are fetched, how far
 * they are, and which episodes they proved to be. The engine (webtorrent.js) asks the server and writes the files.
 */
import { lstat } from 'node:fs/promises'
import { videoRx } from '@/modules/util.js'
import { describeEpisodeFiles } from '@/modules/anime/episodeFiles.js'
import { servedTargetFileMappings } from '@/modules/torrentDelivery.js'
import { dangerousTorrentFileIndexes } from '@/modules/torrentSafety.js'
import { wantedFiles, episodeCompanions } from '@/modules/torrentSelection.js'
import { fileHashFor } from '@client/lib/util.js'
import { diskPath } from '@client/lib/torrentFiles.js'

/**
 * The row of a download no server has answered for yet, as Downloads shows it.
 * @param {{ hash: string, name: string, magnetURI: string, addedAt: number, isRelay?: boolean }} about
 */
export function firstStageStats ({ hash, name, magnetURI, addedAt, isRelay = false }) {
  return {
    infoHash: hash,
    name,
    size: 0,
    staging: true,
    torbox: true,
    ...(isRelay ? { relay: true } : {}),
    priority: 'normal',
    priorityPaused: false,
    waiting: false,
    numSeeders: 1,
    totalSeeders: 1,
    numLeechers: 0,
    totalLeechers: 0,
    numPeers: 1,
    downloadSpeed: 0,
    uploadSpeed: 0,
    magnetURI,
    addedAt,
    date: new Date(addedAt).toUTCString(),
    ratio: 0,
    progress: 0,
    downloaded: 0,
    episodes: [],
    activePaths: [],
    incompletePaths: [],
    otherFiles: []
  }
}

const PASSING_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT'])
const PASSING_WORDS = /timed?\s*out|timeout|network|fetch failed|stalled|unreachable|offline|connection|socket hang up|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ECONNRESET|HTTP\s*5\d\d/i

/** Whether a server failed in a way that passes by itself, so the same may be asked again later. @param {any} err */
export function isPassingFailure (err) {
  const status = Number(err?.status) || 0
  return Boolean(err?.transient) || status >= 500 || status === 429 ||
    PASSING_CODES.has(String(err?.code || err?.cause?.code || '').toUpperCase()) ||
    PASSING_WORDS.test(String(err?.message || err || ''))
}

/** The files of one release on a server, and those of them a download fetches. */
export class StageFiles {
  /** As the files of a torrent are described. @type {Array<{ name: string, path: string, length: number, size: number, progress: number, downloaded: number, done: boolean }>} */
  files
  /** What the request is for, by the numbers of these files. @type {any} */
  intent = null
  /** A file's number here -> its number in the whole release, where the server has only a part of it. @type {Map<number, number> | undefined} */
  indexToOrig
  /** The videos asked for. @type {Set<number>} */
  videos = new Set()
  /** Those, and what goes with them. @type {number[]} */
  indexes = []
  #unsafe
  #about
  #total = 0
  #places = []
  #written = new Set()

  /**
   * @param {Array<{ name: string, path: string, size: number }>} listed
   * @param {{
   *   hash: string, name: string, size: number, folder: string, stageEntry: any, extrasTarget?: boolean,
   *   intentOf: (episodes: any, stageOpts: any, files: any[]) => { intent: any, indexToOrig?: Map<number, number> },
   *   progressOf?: (ratio: number) => number,
   *   onChange: () => void
   * }} about `size`: shown when the files tell none; `progressOf`: the whole download's progress, from that of the files
   */
  constructor (listed, about) {
    this.#about = { progressOf: (ratio) => ratio, ...about }
    this.#unsafe = new Set(dangerousTorrentFileIndexes(listed))
    this.files = listed.map((f) => ({ name: f.name, path: f.path, length: f.size, size: f.size, progress: 0, downloaded: 0, done: false }))
  }

  /** What a request is for in this release. */
  #wantedBy (episodes, stageOpts) {
    const { intent, indexToOrig } = this.#about.intentOf(episodes, stageOpts, this.files)
    const isSafe = (idx) => !this.#unsafe.has(idx)
    const videos = new Set([...wantedFiles(this.files, { intents: intent ? [intent] : [] }).wanted].filter(isSafe))
    if (!videos.size && !intent) {
      this.files.forEach((file, idx) => { if (isSafe(idx) && videoRx.test(file.path || file.name || '')) videos.add(idx) })
    }
    return { intent, indexToOrig, videos }
  }

  /** Takes the files of a request as those to fetch. @returns {boolean} whether there is a video among them */
  choose (episodes, stageOpts) {
    Object.assign(this, this.#wantedBy(episodes, stageOpts))
    const companions = [...episodeCompanions(this.files, this.videos)].filter((idx) => !this.#unsafe.has(idx))
    this.indexes = [...new Set([...this.videos, ...companions])].sort((a, b) => a - b)
    this.#total = this.indexes.reduce((sum, idx) => sum + (this.files[idx].size || 0), 0)
    return this.videos.size > 0
  }

  /** The chosen files that only go with a video. */
  get companions () { return new Set(this.indexes.filter((idx) => !this.videos.has(idx))) }

  /** Where the chosen files go; some can be there already. @param {Array<{ destPath: string, isThere?: boolean }>} places */
  setPlaces (places) {
    this.#places = places.map((place) => place.destPath)
    for (const place of places) if (place.isThere) this.#written.add(place.destPath)
    this.report()
  }

  /** Puts how far it is on the download's row. */
  report (downloadSpeed = 0) {
    const { stageEntry, hash, name, size, folder, extrasTarget, progressOf, onChange } = this.#about
    const downloaded = this.indexes.reduce((sum, idx) => sum + this.files[idx].downloaded, 0)
    stageEntry.stats = {
      ...stageEntry.stats,
      name,
      size: this.#total || size,
      progress: progressOf(this.#total > 0 ? Math.min(1, downloaded / this.#total) : 0),
      downloaded,
      downloadSpeed,
      episodes: describeEpisodeFiles(this.files, {
        // With the episodes that wait for their turn behind it.
        keep: new Set([...this.indexes, ...stageEntry.waiting.flatMap(([, , , , , episodes, stageOpts]) => [...this.#wantedBy(episodes, stageOpts).videos])]),
        extrasTarget: !!extrasTarget,
        fileHash: (file) => fileHashFor(hash, file.name, file.size ?? file.length),
        localPath: (file) => diskPath(folder, file.path)
      }),
      activePaths: [...this.#places],
      incompletePaths: this.#places.filter((path) => !this.#written.has(path))
    }
    onChange()
  }

  /** A part of a file came. */
  received (idx, { downloaded, total, speed }) {
    Object.assign(this.files[idx], { downloaded, progress: total > 0 ? Math.min(1, downloaded / total) : 0 })
    this.report(speed)
  }

  /** A file that was there already is the right one. @param {string} destPath */
  confirmed (destPath) {
    this.#written.add(destPath)
    this.report()
  }

  /** A file is whole at its place. */
  async finished (idx, destPath) {
    const file = this.files[idx]
    // The list can be a little off: from here on the file is known by the size it has, as it is when it is played from the disk.
    file.length = file.size = file.downloaded = (await lstat(destPath).catch(() => null))?.size ?? file.size
    file.progress = 1
    file.done = true
    this.confirmed(destPath)
  }

  /**
   * Which episodes the fetched files are, by what was asked for.
   * @returns {Promise<{ mappings: any[], proven: any[] }>} `proven`: those on the disk, as they are remembered for after a restart
   */
  async proofs () {
    if (!this.intent) return { mappings: [], proven: [] }
    const { hash, folder } = this.#about
    const mappings = servedTargetFileMappings(this.files, [this.intent], new Set(this.indexes))
      .filter((m) => this.files[m.fileIndex]?.done)
      .map((m) => {
        const file = this.files[m.fileIndex]
        return {
          ...m,
          fileIndex: this.indexToOrig?.get(m.fileIndex) ?? m.fileIndex,
          fileHash: fileHashFor(hash, file.name, file.size ?? file.length),
          filePath: String(file.path || file.name || '')
        }
      })
    const proven = []
    for (const { targetMediaId, targetEpisode, fileIndex, filePath, fileHash, span } of mappings) {
      const place = diskPath(folder, filePath)
      const stats = place ? await lstat(place).catch(() => null) : null
      if (stats?.isFile()) proven.push({ targetMediaId, targetEpisode, fileIndex, filePath, fileHash, ...(span ? { span } : {}), folder, length: stats.size, mtimeMs: stats.mtimeMs })
    }
    return { mappings, proven }
  }
}
