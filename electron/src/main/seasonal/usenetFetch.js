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
import { parseNzb, fileNameFromSubject, isPar2Name } from '@/modules/seasonal/grab/nzbManifest.js'

const debug = Debug('ui:seasonal:usenetFetch')

/** Providers sell connection slots; this is a polite default well under every tier. */
const DEFAULT_CONNECTIONS = 8

/**
 * @typedef {import('@/modules/seasonal/grab/nzbManifest.js').NzbFile} NzbFile
 */

// The parser is shared with AutoGrab's NZB screen, which proves and selects a post by the same file names this writes.
export { parseNzb, fileNameFromSubject }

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
 * Download one NZB to disk.
 *
 * Without `selectedFiles` the payload is the post's largest non-PAR2 file. With it (NZB file indexes: the episode's files AutoGrab's
 * screen proved, `nzbSelectionByNames`), exactly those files, PAR2 volumes left out (nothing here repairs), each written beside the
 * others; `path` is the first.
 *
 * @param {{
 *   nzb: string,
 *   destDir: string,
 *   server: { host: string, port?: number, tls?: boolean, user?: string, pass?: string, connections?: number },
 *   selectedFiles?: number[],
 *   onProgress?: (p: { received: number, total: number, done: number, segments: number }) => void,
 *   signal?: { aborted: boolean }
 * }} opts
 * @returns {Promise<{ ok: true, path: string, paths: string[], bytes: number } | { ok: false, reason: string, detail: string, missing?: number }>}
 */
export async function downloadNzb (opts) {
  const files = parseNzb(opts.nzb)
  if (!files.length) {
    return { ok: false, reason: 'bad_nzb', detail: 'The NZB contained no files.' }
  }
  const selected = Array.isArray(opts.selectedFiles) ? opts.selectedFiles.map((index) => files[index]) : null
  if (selected?.some((f) => !f)) {
    return { ok: false, reason: 'bad_nzb', detail: 'The NZB does not hold the selected files.' }
  }
  const payload = selected
    ? selected.filter((f) => !isPar2Name(fileNameFromSubject(f.subject)))
    : [pickPayloadFile(files)].filter(Boolean)
  if (!payload.length) {
    return { ok: false, reason: 'bad_nzb', detail: 'The NZB contained only repair volumes.' }
  }
  // Obfuscated posts are common and only resolve after extraction, which we do not do.
  if (payload.some((file) => /\.(?:rar|7z|zip|001)\b/i.test(file.subject))) {
    return {
      ok: false,
      reason: 'needs_extraction',
      detail: 'This release is packed in an archive, which needs a download client to extract.'
    }
  }
  // Every name is cleared before the first byte of any of them is fetched (the per-file gate below repeats it at write time).
  const unsafe = payload.map((file) => path.basename(fileNameFromSubject(file.subject) || '')).filter((name) => name && isDangerousTorrentFileName(name))
  if (unsafe.length) {
    debug(`blocked unsafe NZB payload: ${unsafe.join(', ')}`)
    return { ok: false, reason: 'unsafe_file', detail: formatDangerousFilesMessage(unsafe) }
  }
  /** @type {string[]} */
  const paths = []
  let bytes = 0
  for (const file of payload) {
    const one = await downloadNzbFile(file, payload.length > 1 ? { ...opts, onProgress: undefined } : opts)
    if (!one.ok) return one
    paths.push(one.path)
    bytes += one.bytes
  }
  return { ok: true, path: paths[0], paths, bytes }
}

/**
 * Fetch, check and write one posted file.
 * @param {NzbFile} file
 * @param {Parameters<typeof downloadNzb>[0]} opts
 * @returns {Promise<{ ok: true, path: string, bytes: number } | { ok: false, reason: string, detail: string, missing?: number }>}
 */
async function downloadNzbFile (file, opts) {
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
