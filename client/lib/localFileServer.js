import EventEmitter from 'node:events'
import { createReadStream } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { createServer as createHTTPServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { basename, dirname, extname, join } from 'node:path'
import { STREAM_HOST, streamOriginAllowed } from './streamServer.js'
import { isVideoFilePath } from '../../common/modules/anime/videoFiles.js'
import { SUBS_FOLDER, sideFileOwners } from '../../common/modules/torrentSelection.js'
import { AUDIO_EXT_SET, extractEpisodeHint, isSidecarStemMatch, parseAudioTrackMeta, isSoundtrackAudioPath } from '../../common/modules/library/mediaServerLayout.js'

const MIME_BY_EXT = {
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.ts': 'video/mp2t',
  '.m2ts': 'video/mp2t',
  '.wmv': 'video/x-ms-wmv',
  '.flv': 'video/x-flv'
}

const AUDIO_MIME_BY_EXT = {
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.mka': 'audio/x-matroska',
  '.flac': 'audio/flac',
  '.opus': 'audio/ogg',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.ac3': 'audio/ac3',
  '.eac3': 'audio/eac3',
  '.dts': 'audio/vnd.dts',
  '.wav': 'audio/wav'
}

const SUB_EXTS = new Set(['.ass', '.ssa', '.srt', '.vtt'])
const MAX_SIDECAR_SUB_BYTES = 25 * 1024 * 1024
const MAX_SIDECAR_AUDIO_BYTES = 512 * 1024 * 1024

/** @param {string} filename */
export function videoMimeType (filename) {
  return MIME_BY_EXT[extname(String(filename || '')).toLowerCase()] || 'application/octet-stream'
}

/** @param {string} filename */
export function audioMimeType (filename) {
  return AUDIO_MIME_BY_EXT[extname(String(filename || '')).toLowerCase()] || 'application/octet-stream'
}

/**
 * Local disk video file wrapper for loopback HTTP Range playback (external players / Android).
 */
export class LocalDiskFile extends EventEmitter {
  /**
   * @param {{ path: string, name?: string, size: number }} info
   */
  constructor ({ path: filePath, name, size }) {
    super()
    this.path = String(filePath)
    this.name = name || basename(this.path)
    this.size = Math.max(0, Number(size) || 0)
    this.length = this.size
    this.type = videoMimeType(this.name)
    this.localFile = true
  }

  /**
   * @param {{ start?: number, end?: number }} [opts]
   */
  [Symbol.asyncIterator] ({ start = 0, end } = {}) {
    const streamOpts = { start: Math.max(0, Number(start) || 0) }
    if (Number.isFinite(end) && end >= streamOpts.start) streamOpts.end = end
    const rs = createReadStream(this.path, streamOpts)
    return rs[Symbol.asyncIterator]()
  }

  /**
   * Creates an async byte iterator for HTTP Range streaming.
   * @param {number} start
   * @param {number} end
   */
  createHttpIterator (start, end) {
    const rs = createReadStream(this.path, { start, end })
    return {
      iterator: rs[Symbol.asyncIterator](),
      destroy: () => {
        try { rs.destroy() } catch (_) {}
      }
    }
  }
}

const DEFAULT_DIRECT_BLOCK_BYTES = 512 * 1024

/**
 * Virtual file backed by block-windowed byte-range reads from a remote Watch Together host
 * (bridged from WebRTC DataChannels over the renderer<->worker MessagePort).
 * Exposes the same interface as `LocalDiskFile` so `LocalFileServer` serves full HTTP 206
 * Range streaming directly to `libmpv`.
 */
export class VirtualDirectFile extends EventEmitter {
  #nextReqId = 1
  #closed = false
  #blockSize
  #onRead
  #onCancel
  /** @type {Map<number, { chunks: Uint8Array[], done: boolean, error: Error | null, wake: (() => void) | null, cancelled: boolean, remaining: number }>} */
  #inflight = new Map()

  /**
   * @param {{
   *   shareId: string,
   *   name: string,
   *   size: number,
   *   type?: string,
   *   blockSize?: number,
   *   onRead: (req: { shareId: string, reqId: number, start: number, end: number }) => void,
   *   onCancel?: (req: { shareId: string, reqId: number }) => void
   * }} opts
   */
  constructor ({ shareId, name, size, type, blockSize = DEFAULT_DIRECT_BLOCK_BYTES, onRead, onCancel }) {
    super()
    this.shareId = String(shareId || '')
    this.name = String(name || 'video.mkv')
    this.size = Math.max(0, Math.floor(Number(size) || 0))
    this.length = this.size
    this.type = type || videoMimeType(this.name)
    this.directShare = true
    this.#blockSize = Math.max(64 * 1024, Math.min(2 * 1024 * 1024, Math.floor(Number(blockSize) || DEFAULT_DIRECT_BLOCK_BYTES)))
    this.#onRead = onRead
    this.#onCancel = onCancel
  }

  /** @param {number} reqId @param {Uint8Array | ArrayBuffer | string} raw */
  pushChunk (reqId, raw) {
    const entry = this.#inflight.get(Number(reqId) >>> 0)
    if (!entry || entry.cancelled || entry.done || entry.error) return
    let bytes
    if (typeof raw === 'string') {
      bytes = Buffer.from(raw, 'base64')
    } else if (raw instanceof Uint8Array) {
      bytes = raw
    } else if (raw instanceof ArrayBuffer) {
      bytes = new Uint8Array(raw)
    } else if (ArrayBuffer.isView(raw)) {
      bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
    } else {
      return
    }
    if (!bytes.byteLength || entry.remaining <= 0) return
    const clamped = bytes.byteLength > entry.remaining ? bytes.subarray(0, entry.remaining) : bytes
    entry.remaining -= clamped.byteLength
    entry.chunks.push(clamped)
    const wake = entry.wake
    entry.wake = null
    wake?.()
  }

  /** @param {number} reqId */
  finishRequest (reqId) {
    const entry = this.#inflight.get(Number(reqId) >>> 0)
    if (!entry) return
    entry.done = true
    const wake = entry.wake
    entry.wake = null
    wake?.()
  }

  /** @param {number} reqId @param {string} [message] */
  failRequest (reqId, message = 'Direct stream read failed') {
    const entry = this.#inflight.get(Number(reqId) >>> 0)
    if (!entry) return
    entry.error = new Error(String(message || 'Direct stream read failed'))
    const wake = entry.wake
    entry.wake = null
    wake?.()
  }

  /** Tear down all pending HTTP Range reads (e.g. host stopped sharing or disconnected). */
  close (reason = 'Direct stream closed') {
    if (this.#closed) return
    this.#closed = true
    const err = new Error(reason)
    for (const entry of this.#inflight.values()) {
      entry.error = err
      const wake = entry.wake
      entry.wake = null
      wake?.()
    }
    this.#inflight.clear()
  }

  /**
   * Creates an async byte iterator for HTTP Range streaming in bounded blocks.
   * @param {number} start
   * @param {number} end
   */
  createHttpIterator (start, end) {
    let aborted = false
    let activeReqId = 0
    const self = this

    const cancelActive = () => {
      if (!activeReqId) return
      const reqId = activeReqId
      activeReqId = 0
      const entry = self.#inflight.get(reqId)
      if (entry) {
        entry.cancelled = true
        self.#inflight.delete(reqId)
        const wake = entry.wake
        entry.wake = null
        wake?.()
      }
      try { self.#onCancel?.({ shareId: self.shareId, reqId }) } catch {}
    }

    async function * generate () {
      let cursor = Math.max(0, Math.floor(Number(start) || 0))
      const last = Math.min(self.size - 1, Math.floor(Number(end) || 0))
      while (!aborted && !self.#closed && cursor <= last) {
        const blockEnd = Math.min(last, cursor + self.#blockSize - 1)
        const expected = blockEnd - cursor + 1
        const reqId = (self.#nextReqId++ >>> 0) || (self.#nextReqId++ >>> 0)
        const entry = {
          chunks: [],
          done: false,
          error: null,
          wake: null,
          cancelled: false,
          remaining: expected
        }
        self.#inflight.set(reqId, entry)
        activeReqId = reqId
        try {
          self.#onRead({ shareId: self.shareId, reqId, start: cursor, end: blockEnd })
          let yielded = 0
          while (!aborted && !self.#closed && !entry.cancelled) {
            if (entry.chunks.length > 0) {
              const next = entry.chunks.shift()
              yielded += next.byteLength
              yield next
              continue
            }
            if (entry.error) throw entry.error
            if (entry.done) break
            await new Promise((resolve) => { entry.wake = resolve })
          }
          if (!aborted && !self.#closed && yielded < expected) {
            throw new Error(`Short read from direct host (${yielded}/${expected} bytes)`)
          }
        } finally {
          self.#inflight.delete(reqId)
          if (activeReqId === reqId) activeReqId = 0
        }
        cursor = blockEnd + 1
      }
    }

    return {
      iterator: generate(),
      destroy: () => {
        aborted = true
        cancelActive()
      }
    }
  }
}

/**
 * Virtual file backed by an upstream HTTPS Range URL (e.g. TorBox CDN).
 * Resolves the CDN URL lazily on first read (through TorBoxClient's 2-hour cache) and
 * streams HTTP 206 byte ranges directly to `libmpv` through `LocalFileServer`.
 * Seeking in `libmpv` aborts the previous upstream fetch cleanly via `AbortController`.
 */
export class RemoteHttpFile extends EventEmitter {
  #resolveUrl
  #onUrlExpired
  #fetchImpl

  /**
   * @param {{
   *   name: string,
   *   path?: string,
   *   size: number,
   *   type?: string,
   *   infoHash?: string,
   *   fileHash?: string,
   *   torrentName?: string,
   *   resolveUrl: (forceRefresh?: boolean) => Promise<string | null>,
   *   onUrlExpired?: () => void,
   *   fetchImpl?: typeof fetch
   * }} opts
   */
  constructor ({
    name,
    path,
    size,
    type,
    infoHash = '',
    fileHash = '',
    torrentName = '',
    resolveUrl,
    onUrlExpired,
    fetchImpl = globalThis.fetch
  }) {
    super()
    this.name = String(name || 'video.mkv')
    this.path = String(path || this.name)
    this.size = Math.max(0, Math.floor(Number(size) || 0))
    this.length = this.size
    this.type = type || videoMimeType(this.name)
    this.infoHash = String(infoHash || '')
    this.fileHash = String(fileHash || '')
    this.torrentName = String(torrentName || '')
    this.torboxStream = true
    this.remoteHttp = true
    this.#resolveUrl = resolveUrl
    this.#onUrlExpired = onUrlExpired
    this.#fetchImpl = fetchImpl
  }

  /**
   * Creates an async byte iterator for HTTP Range streaming.
   * @param {number} start
   * @param {number} end
   */
  createHttpIterator (start, end) {
    const ac = new AbortController()
    const self = this

    async function * generate () {
      const rangeStart = Math.max(0, Math.floor(Number(start) || 0))
      const rangeEnd = Math.min(Math.max(0, self.size - 1), Math.floor(Number(end) || 0))
      const expected = rangeEnd - rangeStart + 1
      if (expected <= 0) return

      let url = await self.#resolveUrl(false)
      if (!url) throw new Error('Could not resolve remote stream URL')

      let res = await self.#fetchImpl(url, {
        headers: { Range: `bytes=${rangeStart}-${rangeEnd}` },
        signal: ac.signal
      })

      if (res.status === 403 || res.status === 410) {
        try { await res.body?.cancel?.() } catch {}
        try { self.#onUrlExpired?.() } catch {}
        const refreshed = await self.#resolveUrl(true)
        if (refreshed) {
          url = refreshed
          res = await self.#fetchImpl(url, {
            headers: { Range: `bytes=${rangeStart}-${rangeEnd}` },
            signal: ac.signal
          })
        }
      }

      if (!res.ok || !res.body) {
        try { await res.body?.cancel?.() } catch {}
        throw new Error(`Remote stream failed with HTTP ${res.status}`)
      }

      const reader = res.body.getReader()
      let toSkip = res.status === 200 && rangeStart > 0 ? rangeStart : 0
      let remaining = expected
      try {
        while (!ac.signal.aborted && remaining > 0) {
          const { done, value } = await reader.read()
          if (done) break
          if (!value || !value.byteLength) continue
          let slice = value
          if (toSkip > 0) {
            if (slice.byteLength <= toSkip) {
              toSkip -= slice.byteLength
              continue
            }
            slice = slice.subarray(toSkip)
            toSkip = 0
          }
          if (slice.byteLength > remaining) {
            slice = slice.subarray(0, remaining)
          }
          remaining -= slice.byteLength
          yield slice
        }
      } finally {
        try { await reader.cancel() } catch {}
        try { reader.releaseLock() } catch {}
      }
    }

    return {
      iterator: generate(),
      destroy: () => {
        try { ac.abort() } catch {}
      }
    }
  }
}

/** Whose the files of a folder are, by its listing: the PC host asks for every episode of a folder in turn. @type {Map<string, Map<number, Set<number>>>} */
const ownersByListing = new Map()
function ownersIn (names) {
  const key = names.join('\n')
  let owners = ownersByListing.get(key)
  if (!owners) {
    if (ownersByListing.size >= 8) ownersByListing.clear()
    ownersByListing.set(key, owners = sideFileOwners(names.map((name) => ({ path: name })), { isRelease: false }))
  }
  return owners
}

/** What is in a folder. Who lists many episodes at once gives its own, which reads each folder once. @param {string} dir */
const readFolderNow = (dir) => readdir(dir, { withFileTypes: true })

/**
 * List the subtitle files of a video on disk, by the rule a download takes them by (torrentSelection.js `sideFileOwners`): beside it
 * or in a subtitles folder there, by its name or its episode number, and those in a folder called like the video. A folder can hold
 * several shows, so a file that only has the number must not name another show.
 * Those beside the video that carry its name come first, by name: devices ask for a file by its number in this list.
 * @param {string} videoPath @param {typeof readFolderNow} [readFolder]
 * @returns {Promise<Array<{ index: number, name: string, ext: string, path: string, size: number }>>}
 */
export async function listSiblingSubtitles (videoPath, readFolder = readFolderNow) {
  const dir = dirname(videoPath)
  const videoName = basename(videoPath)
  const same = (name) => name.normalize('NFC').toLowerCase()
  const stem = same(basename(videoPath, extname(videoPath)))
  const isSub = (name) => SUB_EXTS.has(extname(name).toLowerCase())
  const list = (folder) => readFolder(join(dir, folder)).catch(() => [])
  const entries = await list('')
  const names = entries.filter((ent) => ent.isFile() && (isSub(ent.name) || isVideoFilePath(ent.name))).map((ent) => ent.name)
  const own = [] // in a folder called like the video
  const takeOwn = async (folder) => { for (const ent of await list(folder)) if (ent.isFile() && isSub(ent.name)) own.push(join(folder, ent.name)) }
  for (const ent of entries) {
    if (!ent.isDirectory()) continue
    if (same(ent.name) === stem) await takeOwn(ent.name)
    else if (SUBS_FOLDER.test(same(ent.name))) {
      for (const inner of await list(ent.name)) {
        if (inner.isFile() && isSub(inner.name)) names.push(join(ent.name, inner.name))
        else if (inner.isDirectory() && same(inner.name) === stem) await takeOwn(join(ent.name, inner.name))
      }
    }
  }
  const exact = names.indexOf(videoName)
  const video = exact === -1 ? names.findIndex((name) => same(name) === same(videoName)) : exact
  const carriesName = (file) => isSidecarStemMatch(stem, same(basename(file, extname(file))))
  const owned = [...(video === -1 ? [] : ownersIn(names))].filter(([, videos]) => videos.has(video)).map(([index]) => names[index])
    .filter((file) => carriesName(file) || titlesLikelySameShow(videoName, file))
  const isFirst = (file) => basename(file) === file && carriesName(file)
  const found = []
  for (const file of [...owned, ...own].sort((a, b) => Number(isFirst(b)) - Number(isFirst(a)) || a.localeCompare(b))) {
    try {
      const subPath = join(dir, file)
      const info = await stat(subPath)
      if (!info.isFile() || info.size > MAX_SIDECAR_SUB_BYTES) continue
      found.push({ name: basename(file), ext: extname(file).toLowerCase().slice(1), path: subPath, size: info.size })
    } catch {}
  }
  return found.map((s, index) => ({ index, ...s }))
}

/**
 * Find and read sibling sidecar subtitle files next to a video file on disk.
 * @param {string} videoPath
 * @returns {Promise<Array<{ name: string, data: Uint8Array }>>}
 */
export async function findSiblingSubtitles (videoPath) {
  const subs = await listSiblingSubtitles(videoPath)
  const results = []
  for (const sub of subs) {
    try {
      const buf = await readFile(sub.path)
      results.push({ name: sub.name, data: new Uint8Array(buf) })
    } catch {}
  }
  return results
}

const AUDIO_TITLE_NOISE_RX = /\b(?:1080p|720p|2160p|480p|4k|uhd|bd|bdrip|webrip|web|dl|x264|x265|hevc|av1|flac|aac|opus|ac3|eac3|dts|m4a|mka|mkv|mp4|dual|audio|dub|dubbed|multi|sub|subs|vpl|pol|polish|eng|english|jpn|japanese|ger|fre|spa|rus|kor|chi|v[1-4]|repack|proper|uncensored|raw)\b/gi
const AUDIO_STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'part', 'season', 'episode', 'ep', 'ova', 'ona', 'special'])

function showTitleTokensFromName (fileName) {
  let clean = String(fileName || '').replace(/\.[^.]+$/, '')
  // Strip bracketed group/codec tags and parenthesized resolution/codec tags
  clean = clean.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ')
  // Cut at season/episode marker so episode titles don't pollute show title comparison
  clean = clean.replace(/(?:^|[\s._-])(?:s\d{1,2}\s*e\d{1,4}|ep?\.?\s*\d{1,4}|-\s*\d{1,4}(?:\.\d+)?(?:v\d)?)(?:$|[\s._-].*)$/i, ' ')
  // Strip standalone season indicators (`S2`, `Season 2`, `2nd Season`) so season numbers are checked separately.
  clean = clean.replace(/(?:^|[\s._-])(?:s\d{1,2}|season[\s._-]*\d{1,2}|\d{1,2}(?:nd|rd|th)[\s._-]+season)(?=$|[\s._-])/gi, ' ')
  clean = clean.replace(AUDIO_TITLE_NOISE_RX, ' ')
  const rawTokens = clean
    .toLowerCase()
    .split(/[^a-z0-9\u00c0-\u024f\u0400-\u04ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/)
    .filter((tok) => tok.length >= 2 && !AUDIO_STOP_WORDS.has(tok))
  const letterTokens = rawTokens.filter((tok) => /[a-z\u00c0-\u024f\u0400-\u04ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(tok))
  // Keep pure-numeric anime titles (like `86`) when there are no letter tokens; otherwise drop stray numbers.
  return letterTokens.length ? letterTokens : rawTokens
}

function titlesLikelySameShow (videoPathOrName, audioPathOrName) {
  // Never attach soundtrack / OST audio files (by filename or folder) as anime dubs unless the video itself is an OST.
  if (isSoundtrackAudioPath(audioPathOrName) && !isSoundtrackAudioPath(videoPathOrName)) {
    return false
  }
  const videoName = String(videoPathOrName || '').split(/[\\/]/).pop() || ''
  const audioName = String(audioPathOrName || '').split(/[\\/]/).pop() || ''
  const vTokens = showTitleTokensFromName(videoName)
  const aTokens = showTitleTokensFromName(audioName)
  // Audio files named only by episode (`S01E05.pol.m4a`, `05 [VPL].pol.m4a`) inside a show's folder are allowed.
  if (!aTokens.length || !vTokens.length) return true
  const vSet = new Set(vTokens)
  const aSet = new Set(aTokens)
  let shared = 0
  for (const tok of aSet) {
    if (vSet.has(tok)) shared++
  }
  if (shared === 0) return false
  const minCount = Math.min(vSet.size, aSet.size)
  const maxCount = Math.max(vSet.size, aSet.size)
  // Require both strong coverage of the shorter title AND symmetric similarity so distinct series
  // sharing a franchise root (e.g. `Naruto` vs `Naruto Shippuden`) never attach to each other.
  return shared >= Math.ceil(minCount * 0.6) && (shared / maxCount) >= 0.6
}

/**
 * List sibling sidecar audio files (`.m4a`, `.mka`, `.flac`, `.opus`, `.aac`, etc.) next to a video file on disk.
 * Matches exact stem prefixes (`Episode.pol.m4a`) OR same-folder files with the same episode number and compatible show title
 * (so a custom dub like `Show - S01E01 [VPL].pol.m4a` pairs with `[SubsPlease] Show - S01E01.mkv`, while unrelated shows
 * or OST files in a shared download folder are never attached).
 * @param {string} videoPath @param {typeof readFolderNow} [readFolder]
 * @returns {Promise<Array<{ index: number, name: string, ext: string, path: string, size: number, language: string, languageLabel: string, group: string, label: string }>>}
 */
export async function listSiblingAudioTracks (videoPath, readFolder = readFolderNow) {
  const dir = dirname(videoPath)
  const videoName = basename(videoPath)
  const stem = basename(videoPath, extname(videoPath)).toLowerCase()
  const videoHint = extractEpisodeHint(videoName)
  let entries
  try {
    entries = await readFolder(dir)
  } catch {
    return []
  }
  const found = []
  for (const ent of entries) {
    if (!ent.isFile()) continue
    const ext = extname(ent.name).toLowerCase()
    if (!AUDIO_EXT_SET.has(ext)) continue
    const audioPath = join(dir, ent.name)
    if (isSoundtrackAudioPath(audioPath) && !isSoundtrackAudioPath(videoPath)) continue
    const audioStem = basename(ent.name, ext).toLowerCase()
    const prefixMatch = isSidecarStemMatch(stem, audioStem)
    const meta = parseAudioTrackMeta(ent.name)
    const seasonsCompatible = (vSeason, aSeason) => {
      if (vSeason != null && aSeason != null) return vSeason === aSeason
      if (vSeason != null && vSeason !== 1 && aSeason == null) return false
      if (aSeason != null && aSeason !== 1 && vSeason == null) return false
      return true
    }
    const episodeMatch = !prefixMatch &&
      videoHint.episode != null &&
      meta.episode != null &&
      videoHint.episode === meta.episode &&
      seasonsCompatible(videoHint.season, meta.season) &&
      titlesLikelySameShow(videoPath, audioPath)
    if (!prefixMatch && !episodeMatch) continue
    try {
      const info = await stat(audioPath)
      if (!info.isFile() || info.size <= 0 || info.size > MAX_SIDECAR_AUDIO_BYTES) continue
      found.push({
        name: ent.name,
        ext: ext.slice(1),
        path: audioPath,
        size: info.size,
        language: meta.language,
        languageLabel: meta.languageLabel,
        group: meta.group,
        label: meta.label
      })
    } catch {}
  }
  found.sort((a, b) => a.name.localeCompare(b.name))
  return found.map((item, index) => ({ index, ...item }))
}

/**
 * Loopback-only HTTP Range server for playing one authorized local video file at a time inside Shiro.
 */
export class LocalFileServer {
  /** @type {import('node:http').Server | null} */
  #server = null
  /** @type {Promise<number> | null} */
  #ready = null
  /** @type {string} */
  #token = ''
  /** @type {LocalDiskFile | VirtualDirectFile | RemoteHttpFile | null} */
  #activeFile = null
  /** @type {Array<LocalDiskFile | VirtualDirectFile | RemoteHttpFile>} */
  #activeFiles = []

  /** @param {LocalDiskFile | VirtualDirectFile | RemoteHttpFile} file */
  async expose (file) {
    this.#activeFile = file
    this.#activeFiles = []
    this.#token = randomUUID()
    const port = await this.#ensureListening()
    return `http://${STREAM_HOST}:${port}/local/${this.#token}/${encodeURIComponent(file.name)}`
  }

  /**
   * Expose multiple files under one session token (e.g. every episode in a TorBox-cached batch)
   * so the player can jump seamlessly between episodes without re-initializing the server.
   * @param {Array<LocalDiskFile | VirtualDirectFile | RemoteHttpFile>} files
   * @returns {Promise<string[]>}
   */
  async exposeMany (files) {
    const list = Array.isArray(files) ? files.filter(Boolean) : []
    this.#activeFile = null
    this.#activeFiles = list
    this.#token = randomUUID()
    const port = await this.#ensureListening()
    return list.map((file, idx) => `http://${STREAM_HOST}:${port}/local/${this.#token}/${idx}/${encodeURIComponent(file.name)}`)
  }

  clear () {
    this.#activeFile = null
    this.#activeFiles = []
    this.#token = ''
  }

  close () {
    this.clear()
    try { this.#server?.close?.() } catch (_) {}
    this.#server = null
    this.#ready = null
  }

  #ensureListening () {
    if (this.#ready) return this.#ready
    this.#server = createHTTPServer((req, res) => {
      const addr = this.#server?.address()
      const expectedHost = addr && typeof addr === 'object' ? `${STREAM_HOST}:${addr.port}` : ''
      if (!expectedHost || req.headers.host !== expectedHost) {
        res.writeHead(404)
        res.end()
        return
      }
      if (streamOriginAllowed(req.headers.origin)) {
        res.setHeader('Access-Control-Allow-Origin', req.headers.origin)
      }
      res.setHeader('Vary', 'Origin')
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
      res.setHeader('Access-Control-Allow-Private-Network', 'true')
      res.setHeader('Cache-Control', 'no-store')

      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405)
        res.end()
        return
      }

      let pathname = ''
      try {
        pathname = new URL(req.url || '/', `http://${expectedHost}`).pathname
      } catch {
        res.writeHead(400)
        res.end()
        return
      }
      const parts = pathname.split('/').filter(Boolean)
      let file = null
      if (parts[0] === 'local' && parts[1] === this.#token) {
        if (this.#activeFiles.length && parts.length >= 4 && /^\d+$/.test(parts[2])) {
          file = this.#activeFiles[Number(parts[2])] || null
        } else {
          file = this.#activeFile
        }
      }
      if (!file) {
        res.writeHead(404)
        res.end()
        return
      }

      const total = file.size
      const rangeHeader = req.headers.range
      let start = 0
      let end = total > 0 ? total - 1 : 0
      let statusCode = 200

      if (rangeHeader && total > 0) {
        const match = /^bytes=(\d*)-(\d*)$/i.exec(String(rangeHeader).trim())
        if (!match || (!match[1] && !match[2])) {
          res.writeHead(416, { 'Content-Range': `bytes */${total}` })
          res.end()
          return
        }
        if (!match[1]) {
          // RFC 9110 suffix-byte-range-spec (`bytes=-N`: last N bytes)
          const suffix = Number(match[2])
          if (!Number.isFinite(suffix) || suffix <= 0) {
            res.writeHead(416, { 'Content-Range': `bytes */${total}` })
            res.end()
            return
          }
          start = Math.max(0, total - suffix)
          end = total - 1
        } else {
          start = Number(match[1])
          end = match[2] ? Number(match[2]) : total - 1
          if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
            res.writeHead(416, { 'Content-Range': `bytes */${total}` })
            res.end()
            return
          }
          end = Math.min(end, total - 1)
        }
        statusCode = 206
      }

      const chunkSize = total > 0 ? (end - start + 1) : 0
      const headers = {
        'Content-Type': file.type,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(chunkSize)
      }
      if (statusCode === 206) {
        headers['Content-Range'] = `bytes ${start}-${end}/${total}`
      }
      res.writeHead(statusCode, headers)
      if (req.method === 'HEAD' || chunkSize === 0) {
        res.end()
        return
      }

      let aborted = false
      let destroyStream = null
      const onClose = () => {
        if (res.writableEnded) return
        aborted = true
        destroyStream?.()
      }
      res.once('close', onClose)

      ;(async () => {
        try {
          if (aborted || res.destroyed) return
          const { iterator, destroy } = file.createHttpIterator(start, end)
          destroyStream = destroy
          for await (const chunk of iterator) {
            if (aborted || res.destroyed) break
            if (!res.write(chunk)) {
              await new Promise((resolve) => {
                const done = () => {
                  res.off('drain', done)
                  res.off('close', done)
                  resolve()
                }
                res.once('drain', done)
                res.once('close', done)
              })
            }
          }
          if (!aborted && !res.writableEnded) res.end()
        } catch {
          if (!res.destroyed) res.destroy()
        } finally {
          destroyStream?.()
        }
      })()
    })

    this.#ready = new Promise((resolve, reject) => {
      this.#server.once('error', reject)
      this.#server.listen(0, STREAM_HOST, () => {
        this.#server.removeListener('error', reject)
        this.#server.on('error', () => {})
        const addr = this.#server.address()
        resolve(typeof addr === 'object' && addr ? addr.port : 0)
      })
    })
    return this.#ready
  }
}
