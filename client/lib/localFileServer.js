import EventEmitter from 'node:events'
import { createReadStream } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { createServer as createHTTPServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { basename, dirname, extname, join } from 'node:path'
import { STREAM_HOST, streamOriginAllowed } from './streamServer.js'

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

const SUB_EXTS = new Set(['.ass', '.ssa', '.srt', '.vtt'])
const MAX_SIDECAR_SUB_BYTES = 25 * 1024 * 1024

/** @param {string} filename */
export function videoMimeType (filename) {
  return MIME_BY_EXT[extname(String(filename || '')).toLowerCase()] || 'application/octet-stream'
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

/**
 * Find sidecar subtitle files (`.ass`, `.ssa`, `.srt`, `.vtt`) next to a local video file.
 * @param {string} videoPath
 * @returns {Promise<Array<{ name: string, data: Uint8Array }>>}
 */
export async function findSiblingSubtitles (videoPath) {
  const dir = dirname(videoPath)
  const stem = basename(videoPath, extname(videoPath)).toLowerCase()
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const results = []
  for (const ent of entries) {
    if (!ent.isFile()) continue
    const ext = extname(ent.name).toLowerCase()
    if (!SUB_EXTS.has(ext)) continue
    const subStem = basename(ent.name, ext).toLowerCase()
    if (subStem === stem || subStem.startsWith(stem + '.') || subStem.startsWith(stem + ' ') || subStem.startsWith(stem + '_')) {
      try {
        const subPath = join(dir, ent.name)
        const info = await stat(subPath)
        if (!info.isFile() || info.size > MAX_SIDECAR_SUB_BYTES) continue
        const buf = await readFile(subPath)
        results.push({ name: ent.name, data: new Uint8Array(buf) })
      } catch {}
    }
  }
  return results
}

/**
 * Loopback-only HTTP Range server for playing one authorized local video file at a time inside Shiru.
 */
export class LocalFileServer {
  /** @type {import('node:http').Server | null} */
  #server = null
  /** @type {Promise<number> | null} */
  #ready = null
  /** @type {string} */
  #token = ''
  /** @type {LocalDiskFile | null} */
  #activeFile = null

  /** @param {LocalDiskFile} file */
  async expose (file) {
    this.#activeFile = file
    this.#token = randomUUID()
    const port = await this.#ensureListening()
    return `http://${STREAM_HOST}:${port}/local/${this.#token}/${encodeURIComponent(file.name)}`
  }

  clear () {
    this.#activeFile = null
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

      const file = this.#activeFile
      let pathname = ''
      try {
        pathname = new URL(req.url || '/', `http://${expectedHost}`).pathname
      } catch {
        res.writeHead(400)
        res.end()
        return
      }
      const parts = pathname.split('/').filter(Boolean)
      if (!file || parts[0] !== 'local' || parts[1] !== this.#token) {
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
