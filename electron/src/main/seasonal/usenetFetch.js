/**
 * Built-in Usenet download — the healthy case only.
 *
 * Fetches every segment of an NZB over NNTP, yEnc-decodes it, verifies the per-part CRC
 * the trailer carries, and assembles the file. It deliberately does **not** implement
 * PAR2 repair or archive extraction: those are large, well-solved problems and the app
 * already hands off to SABnzbd / NZBGet, which do them properly.
 *
 * So anything that is not clean fails fast and says exactly why, and the caller offers
 * the download-client route instead. The alternative — half-repairing, or silently
 * writing a corrupt file — would be worse than not trying.
 */
import fs from 'node:fs'
import path from 'node:path'
import Debug from 'debug'
import { NntpConnection } from './nntp.js'
import { decodeYenc } from './yenc.js'
import { isDangerousTorrentFileName, formatDangerousFilesMessage } from '@/modules/torrentSafety.js'

const debug = Debug('ui:seasonal:usenetFetch')

/** Providers sell connection slots; this is a polite default well under every tier. */
const DEFAULT_CONNECTIONS = 8

/**
 * @typedef {Object} NzbSegment
 * @property {number} number
 * @property {number} bytes
 * @property {string} messageId
 */

/**
 * @typedef {Object} NzbFile
 * @property {string} subject
 * @property {string[]} groups
 * @property {NzbSegment[]} segments
 */

/**
 * Parse an NZB into files and segments.
 *
 * Hand-rolled rather than pulled from a DOM parser: this runs in the Electron main
 * process where there is no DOM, and an NZB is a flat, predictable document.
 * @param {string} xml
 * @returns {NzbFile[]}
 */
export function parseNzb (xml) {
  /** @type {NzbFile[]} */
  const files = []
  const fileRe = /<file\b([^>]*)>([\s\S]*?)<\/file>/gi
  let m
  while ((m = fileRe.exec(xml))) {
    const attrs = m[1]
    const inner = m[2]
    const subject = decodeEntities(/subject="([^"]*)"/i.exec(attrs)?.[1] || '')
    const groups = [...inner.matchAll(/<group>([^<]+)<\/group>/gi)].map((g) => g[1].trim())
    /** @type {NzbSegment[]} */
    const segments = []
    const segRe = /<segment\b([^>]*)>([^<]*)<\/segment>/gi
    let s
    while ((s = segRe.exec(inner))) {
      const number = Number(/number="(\d+)"/i.exec(s[1])?.[1] || 0)
      const bytes = Number(/bytes="(\d+)"/i.exec(s[1])?.[1] || 0)
      const messageId = decodeEntities(s[2].trim())
      if (messageId) segments.push({ number, bytes, messageId })
    }
    segments.sort((a, b) => a.number - b.number)
    if (segments.length) files.push({ subject, groups, segments })
  }
  return files
}

/** @param {string} s */
function decodeEntities (s) {
  return String(s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/**
 * The file an NZB is actually for.
 *
 * An NZB usually contains the media file plus PAR2 volumes. We cannot use the PAR2s, so
 * downloading them would be wasted bandwidth — the largest non-PAR2 file is the payload.
 * @param {NzbFile[]} files
 */
export function pickPayloadFile (files) {
  const usable = files.filter((f) => !/\.par2\b/i.test(f.subject))
  if (!usable.length) return null
  const sizeOf = (f) => f.segments.reduce((n, s) => n + (s.bytes || 0), 0)
  return usable.reduce((best, f) => (sizeOf(f) > sizeOf(best) ? f : best), usable[0])
}

/**
 * Name to write on disk. The subject is a human sentence; the filename inside it is
 * conventionally quoted. Falls back to the yEnc header, which is authoritative.
 * @param {string} subject
 */
export function fileNameFromSubject (subject) {
  const quoted = /"([^"]+)"/.exec(subject)?.[1]
  if (quoted) return quoted.trim()
  const bare = /\b([\w.\-+()[\]' ]+\.(?:mkv|mp4|avi|par2|rar|7z|zip))\b/i.exec(subject)?.[1]
  return bare ? bare.trim() : ''
}

/**
 * Download one NZB to disk.
 *
 * @param {{
 *   nzb: string,
 *   destDir: string,
 *   server: { host: string, port?: number, tls?: boolean, user?: string, pass?: string, connections?: number },
 *   onProgress?: (p: { received: number, total: number, done: number, segments: number }) => void,
 *   signal?: { aborted: boolean }
 * }} opts
 * @returns {Promise<{ ok: true, path: string, bytes: number } | { ok: false, reason: string, detail: string, missing?: number }>}
 */
export async function downloadNzb (opts) {
  const files = parseNzb(opts.nzb)
  if (!files.length) {
    return { ok: false, reason: 'bad_nzb', detail: 'The NZB contained no files.' }
  }
  const file = pickPayloadFile(files)
  if (!file) {
    return { ok: false, reason: 'bad_nzb', detail: 'The NZB contained only repair volumes.' }
  }
  // Obfuscated posts are common and only resolve after extraction, which we do not do.
  if (/\.(?:rar|7z|zip|001)\b/i.test(file.subject)) {
    return {
      ok: false,
      reason: 'needs_extraction',
      detail: 'This release is packed in an archive, which needs a download client to extract.'
    }
  }

  /**
   * The same content gate torrents get, applied before a single byte is fetched.
   *
   * Torrents have had an always-on executable/script guard for a long time; this path had
   * none, and it is the path that needs it more. The reason malware is rare on the
   * trackers — uploads get flagged and taken down within hours — is a fact about community
   * moderation, and Usenet has none of it: articles persist for years, there is no
   * uploader reputation, no comments and no reporting. The candidate filter also exempts
   * NZB rows from the trusted-uploader requirement outright, because a Nyaa badge is not a
   * thing Usenet has, so nothing upstream was checking these at all.
   *
   * Checked against the file name the writer would actually use, so it cannot disagree
   * with what lands on disk.
   */
  const declaredName = path.basename(fileNameFromSubject(file.subject) || '')
  if (declaredName && isDangerousTorrentFileName(declaredName)) {
    debug(`blocked unsafe NZB payload: ${declaredName}`)
    return {
      ok: false,
      reason: 'unsafe_file',
      detail: formatDangerousFilesMessage([declaredName])
    }
  }

  const server = opts.server || {}
  if (!server.host) {
    return { ok: false, reason: 'no_provider', detail: 'No Usenet provider is configured.' }
  }

  const total = file.segments.reduce((n, s) => n + (s.bytes || 0), 0)
  const connections = Math.max(1, Math.min(Number(server.connections) || DEFAULT_CONNECTIONS, 20))
  /** @type {(Buffer|null)[]} */
  const parts = new Array(file.segments.length).fill(null)
  let received = 0
  let done = 0
  let failure = null

  /** Each worker owns one connection for the whole run — reconnecting per article is
   *  what makes naive implementations slow. */
  const worker = async (startIndex) => {
    let conn = null
    try {
      conn = new NntpConnection(server)
      await conn.connect()
      for (let i = startIndex; i < file.segments.length; i += connections) {
        if (failure || opts.signal?.aborted) break
        const seg = file.segments[i]
        try {
          const body = await conn.body(seg.messageId)
          const part = decodeYenc(body)
          if (!part.crcOk) {
            failure = failure || {
              reason: 'corrupt',
              detail: `Segment ${seg.number} failed its checksum.`
            }
            break
          }
          parts[i] = part.data
          received += part.data.length
          done++
          opts.onProgress?.({ received, total, done, segments: file.segments.length })
        } catch (e) {
          if (e?.code === 'ARTICLE_MISSING') {
            failure = failure || {
              reason: 'incomplete',
              detail: `Segment ${seg.number} of ${file.segments.length} is missing from the provider.`,
              missing: 1
            }
            break
          }
          throw e
        }
      }
    } catch (e) {
      failure = failure || { reason: 'transport', detail: e?.message || String(e) }
    } finally {
      await conn?.quit().catch(() => {})
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(connections, file.segments.length) }, (_, k) => worker(k))
  )

  if (opts.signal?.aborted) return { ok: false, reason: 'aborted', detail: 'Download cancelled.' }
  if (failure) return { ok: false, ...failure }
  if (parts.some((p) => p == null)) {
    return {
      ok: false,
      reason: 'incomplete',
      detail: 'Some segments never arrived.',
      missing: parts.filter((p) => p == null).length
    }
  }

  const name = fileNameFromSubject(file.subject) || 'download.bin'
  // Never let a subject line escape the destination directory. The class is exactly the
  // set Windows rejects: a trailing `-` here would read as a range and is also a perfectly
  // legal filename character — replacing it rewrote every "Show - 01.mkv" as "Show _ 01.mkv".
  const safe = path.basename(name).replace(/[<>:"|?*]/g, '_')
  // Re-checked after sanitising so what gets written is exactly what was cleared.
  if (isDangerousTorrentFileName(safe)) {
    debug(`blocked unsafe NZB payload at write: ${safe}`)
    return { ok: false, reason: 'unsafe_file', detail: formatDangerousFilesMessage([safe]) }
  }
  const dest = path.join(opts.destDir, safe)
  await fs.promises.mkdir(opts.destDir, { recursive: true })
  await fs.promises.writeFile(dest, Buffer.concat(parts))
  debug(`wrote ${dest} (${received} bytes)`)
  return { ok: true, path: dest, bytes: received }
}
