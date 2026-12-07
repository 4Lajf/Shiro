/**
 * Built-in Usenet download.
 *
 * Fetches every segment of an NZB over NNTP, yEnc-decodes it, verifies the per-part CRC
 * the trailer carries, and writes each part straight to its place in the file on disk. A part that is missing on the server or
 * arrives damaged is left as a hole, and when the post carries repair files (`.par2`) they are fetched, a few at a time, until the
 * holes can be rebuilt from them (par2.js; owner R149: "bring repair everywhere"). Archive extraction is not done: the app hands
 * such posts to SABnzbd / NZBGet.
 *
 * So anything that is not clean and cannot be repaired fails and says exactly why, and the caller offers
 * the download-client route instead. The alternative — half-repairing, or silently
 * writing a corrupt file — would be worse than not trying: a repaired file is kept only when it matches the repair files' MD5s.
 *
 * The file is written as `<name>.part` in the viewer's download folder, each decoded part at its own offset, so memory holds about
 * one article per connection. Only a file whose every part passed its checksum and whose bytes cover exactly the size the post
 * declares is renamed to its real name; any failure or a cancel deletes the `.part`.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import Debug from 'debug'
import { NntpConnection } from './nntp.js'
import { decodeYenc } from './yenc.js'
import { repairFile, readPar2 } from './par2.js'
import { isDangerousTorrentFileName, formatDangerousFilesMessage, writtenFileName } from '@/modules/torrentSafety.js'
import { parseNzb, fileNameFromSubject, isPar2Name } from '@/modules/seasonal/grab/nzbManifest.js'
import { nzbProblem } from '@/modules/seasonal/grab/nzbLimits.js'

const debug = Debug('ui:seasonal:usenetFetch')

/** Providers sell connection slots; this is a polite default well under every tier. */
const DEFAULT_CONNECTIONS = 8
/** The largest file taken from a post whose NZB lists no article sizes: 64 GiB. */
const MAX_UNLISTED_FILE_BYTES = 64 * 1024 ** 3
/** Cumulative PAR2 volume byte cap kept in memory during repair (128 MiB). */
const MAX_PAR2_TOTAL_BYTES = 128 * 1024 * 1024
/** Allowlisted file extensions for the built-in Usenet downloader. */
const ALLOWED_USENET_EXT = new Set([
  '.mkv', '.mp4', '.webm', '.m4v', '.mov', '.avi', '.ts', '.m2ts', '.wmv', '.flv', '.ogm', '.ogv',
  '.ass', '.ssa', '.srt', '.vtt', '.sub', '.idx', '.sup', '.pgs', '.smi', '.mks',
  '.mka', '.flac', '.opus', '.aac', '.ac3', '.eac3', '.dts', '.m4a', '.mp3', '.ogg', '.wav',
  '.ttf', '.otf', '.woff', '.woff2', '.chapters',
  '.par2', '.nfo', '.sfv', '.md5', '.txt', '.jpg', '.jpeg', '.png', '.webp', '.xml', '.bin'
])

function isAllowedUsenetFileName (name) {
  const base = path.basename(String(name || '').trim())
  if (!base || base.startsWith('.')) return false
  if (isDangerousTorrentFileName(base)) return false
  const ext = path.extname(base).toLowerCase()
  return ALLOWED_USENET_EXT.has(ext)
}

/** A dropped connection retries the article it was fetching on a fresh connection this many times before the download fails. */
export const ARTICLE_RETRIES = 2
/** The last connection turned away at login while others got in waits this long for a free slot before asking again. */
const LOGIN_RETRY_MS = 1_000

/**
 * The words a viewer sees for each way a download can end without a file (no technical terms: owner rule). The renderer shows
 * these; `detail` on a result is the same sentence.
 */
export const FAILURE_TEXT = {
  no_provider: 'No Usenet account is set up.',
  no_folder: 'Choose a download folder first: Settings → Client → Download location.',
  login_refused: 'Your Usenet server refused the login. Check the user name and password.',
  incomplete: 'Parts of this download are no longer on your Usenet server.',
  corrupt: 'Part of this download arrived damaged.',
  no_space: 'Not enough free space on the disk.',
  cannot_write: "The file couldn't be saved in the download folder.",
  connection: "The connection to your Usenet server dropped or couldn't be made.",
  needs_extraction: 'This download is packed like a zip file, which Shiru cannot unpack.',
  bad_nzb: "This Usenet download couldn't be read.",
  aborted: 'Download cancelled.'
}

/**
 * @typedef {import('@/modules/seasonal/grab/nzbManifest.js').NzbFile} NzbFile
 * @typedef {{ write: (buffer: Buffer, offset: number, length: number, position: number) => Promise<any>, close: () => Promise<any> }} FileHandleLike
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
 * @param {string} reason a FAILURE_TEXT key
 * @param {object} [extra]
 */
function fail (reason, extra = {}) {
  return { ok: false, reason, detail: FAILURE_TEXT[reason] || FAILURE_TEXT.connection, ...extra }
}

/**
 * The failure a thrown error stands for.
 * @param {any} e
 * @returns {'login_refused' | 'incomplete' | 'no_space' | 'cannot_write' | 'connection'}
 */
export function reasonOfError (e) {
  const code = e?.code
  if (code === 'AUTH_FAILED') return 'login_refused'
  if (code === 'ARTICLE_MISSING') return 'incomplete'
  if (code === 'ENOSPC' || code === 'EDQUOT') return 'no_space'
  if (['EACCES', 'EPERM', 'EROFS', 'EISDIR', 'ENOTDIR', 'EBUSY', 'EMFILE', 'ENAMETOOLONG', 'EINVAL'].includes(code)) return 'cannot_write'
  return 'connection'
}

/**
 * Download one NZB to disk.
 *
 * Without `selectedFiles` the payload is the post's largest non-PAR2 file. With it (NZB file indexes: the episode's files AutoGrab's
 * screen proved, `nzbSelectionByNames`), exactly those files, each written beside the others; `path` is the first. The post's PAR2
 * files are fetched only when a payload file arrived damaged (`repairDownload`).
 *
 * @param {{
 *   nzb: string,
 *   destDir: string,
 *   server: { host: string, port?: number, tls?: boolean, user?: string, pass?: string, connections?: number },
 *   selectedFiles?: number[],
 *   onProgress?: (p: { received: number, total: number, done: number, segments: number }) => void,
 *   signal?: { aborted: boolean, addEventListener?: Function, removeEventListener?: Function },
 *   openFile?: (file: string, flags: string) => Promise<FileHandleLike>,
 *   freeSpace?: (dir: string) => Promise<number | null>,
 *   connectTimeoutMs?: number,
 *   idleTimeoutMs?: number
 * }} opts
 * @returns {Promise<{ ok: true, path: string, paths: string[], bytes: number } | { ok: false, reason: string, detail: string, missing?: number }>}
 */
export async function downloadNzb (opts) {
  // Too large, or not shaped like an NZB: not read at all (nzbLimits.js).
  if (nzbProblem(opts.nzb)) return fail('bad_nzb')
  const files = parseNzb(opts.nzb)
  if (!files.length) return fail('bad_nzb')
  const selected = Array.isArray(opts.selectedFiles) ? opts.selectedFiles.map((index) => files[index]) : null
  if (selected?.some((f) => !f)) return fail('bad_nzb')
  const payload = selected
    ? selected.filter((f) => !isPar2Name(fileNameFromSubject(f.subject)))
    : [pickPayloadFile(files)].filter(Boolean)
  if (!payload.length) return fail('bad_nzb')
  // Obfuscated posts are common and only resolve after extraction, which we do not do.
  if (payload.some((file) => /\.(?:rar|7z|zip|001)\b/i.test(file.subject))) return fail('needs_extraction')
  // Hard-block dangerous executables/scripts; skip benign unknown/extensionless sidecar entries if valid media remains.
  const dangerous = payload.map((file) => path.basename(fileNameFromSubject(file.subject) || '')).filter((name) => name && isDangerousTorrentFileName(name))
  if (dangerous.length) {
    debug(`blocked dangerous NZB payload: ${dangerous.join(', ')}`)
    return { ok: false, reason: 'unsafe_file', detail: formatDangerousFilesMessage(dangerous) }
  }
  const allowedPayload = payload.filter((file) => {
    const name = path.basename(fileNameFromSubject(file.subject) || '')
    return !name || isAllowedUsenetFileName(name)
  })
  if (!allowedPayload.length) {
    const rejected = payload.map((file) => path.basename(fileNameFromSubject(file.subject) || '')).filter(Boolean)
    debug(`blocked unsupported NZB payload: ${rejected.join(', ')}`)
    return { ok: false, reason: 'unsafe_file', detail: formatDangerousFilesMessage(rejected) }
  }
  payload.length = 0
  payload.push(...allowedPayload)
  if (!opts.server?.host) return fail('no_provider')
  // The viewer's download folder, never a temporary one: with none chosen, say so before anything is fetched.
  const destDir = typeof opts.destDir === 'string' ? opts.destDir.trim() : ''
  if (!destDir) return fail('no_folder')
  try {
    await fs.promises.mkdir(destDir, { recursive: true })
  } catch (e) {
    return fail(reasonOfError(e) === 'no_space' ? 'no_space' : 'cannot_write')
  }

  const segmentsOf = (file) => dedupeSegments(file.segments)
  const total = payload.reduce((n, file) => n + segmentsOf(file).reduce((m, s) => m + (s.bytes || 0), 0), 0)
  // A disk that cannot hold the post fails now, not after most of it was fetched (yEnc adds a few percent over the file's size).
  const free = await (opts.freeSpace || freeSpaceOf)(destDir).catch(() => null)
  if (free != null && total > 0 && free < Math.floor(total * 0.97)) return fail('no_space')

  const progress = { received: 0, total, done: 0, segments: payload.reduce((n, file) => n + segmentsOf(file).length, 0) }
  /** @type {string[]} */
  const paths = []
  let bytes = 0
  // The post's repair files: with any, a damaged file is kept with its holes and repaired from them.
  const par2 = files.filter((f) => isPar2Name(fileNameFromSubject(f.subject))).map((f) => ({ ...f, segments: segmentsOf(f) }))
  for (const file of payload) {
    let one = await downloadNzbFile({ ...file, segments: segmentsOf(file) }, { ...opts, destDir, tolerant: par2.length > 0 }, progress)
    if (!one.ok && 'damaged' in one) one = await repairDownload(one, par2, { ...opts, destDir }, progress)
    if (!one.ok) return one
    paths.push(one.path)
    bytes += one.bytes
  }
  return { ok: true, path: paths[0], paths, bytes }
}

/**
 * An NZB may list one article twice; it is fetched once.
 * @param {NzbFile['segments']} segments
 */
function dedupeSegments (segments) {
  const seen = new Set()
  return segments.filter((s) => {
    const key = s.number || s.messageId
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** @param {string} dir @returns {Promise<number | null>} free bytes, or null when the system cannot say */
async function freeSpaceOf (dir) {
  if (typeof fs.promises.statfs !== 'function') return null
  const s = await fs.promises.statfs(dir)
  return Number(s.bavail) * Number(s.bsize)
}

/**
 * Atomically place `partPath` at the first free name beside `dest`: `name.mkv`, else `name (1).mkv`, …
 * Uses hard-link + unlink so concurrent downloads with the same filename can never clobber one another,
 * falling back to `rename` only on filesystems where hard links are unsupported (`EXDEV`/`EPERM`/`ENOTSUP`/`ENOSYS`).
 * @param {string} partPath
 * @param {string} dest
 */
async function placeFinalFile (partPath, dest) {
  const ext = path.extname(dest)
  const stem = dest.slice(0, dest.length - ext.length)
  for (let n = 0; n < 1000; n++) {
    const candidate = n ? `${stem} (${n})${ext}` : dest
    try {
      await fs.promises.link(partPath, candidate)
      await fs.promises.unlink(partPath).catch(() => {})
      return candidate
    } catch (err) {
      if (err?.code === 'EEXIST') continue
      // Filesystems without hard-link support (FAT32/exFAT on Windows can report EISDIR, EPERM, EXDEV, ENOTSUP, ENOSYS):
      // fall back to checking destination existence before renaming.
      try {
        await fs.promises.lstat(candidate)
        continue
      } catch (statErr) {
        if (statErr?.code !== 'ENOENT') throw err
        await fs.promises.rename(partPath, candidate)
        return candidate
      }
    }
  }
  const fallback = `${stem} (${Date.now()})${ext}`
  await fs.promises.rename(partPath, fallback)
  return fallback
}

/**
 * Fetch, check and write one posted file.
 * @param {NzbFile} file
 * @param {Parameters<typeof downloadNzb>[0]} opts
 * @param {{ received: number, total: number, done: number, segments: number }} progress shared across the payload's files
 * @returns {Promise<{ ok: true, path: string, bytes: number } | { ok: false, reason: string, detail: string, missing?: number }>}
 */
async function downloadNzbFile (file, opts, progress) {
  /** With repair files in the post (`opts.tolerant`): a missing or damaged part is a hole to repair, not the end of the download. */
  const tolerant = opts.tolerant === true
  let holes = 0
  let missingParts = 0
  /**
   * The same content gate torrents get, applied before a single byte is fetched.
   *
   * Usenet needs it more: tracker uploads get flagged and removed within hours, but Usenet has no moderation, uploader
   * reputation, comments or reporting, and articles persist for years. The candidate filter also exempts NZB rows from the
   * trusted-uploader requirement, because a Nyaa badge does not exist on Usenet.
   *
   * Checked against the file name the writer would actually use, so it cannot disagree with what lands on disk.
   */
  const declaredName = path.basename(fileNameFromSubject(file.subject) || '')
  if (declaredName && !isAllowedUsenetFileName(declaredName)) {
    debug(`blocked unsafe NZB payload: ${declaredName}`)
    return { ok: false, reason: 'unsafe_file', detail: formatDangerousFilesMessage([declaredName]) }
  }
  const server = opts.server || {}
  if (!server.host) return fail('no_provider')

  const name = declaredName || 'download.bin'
  // Never let a subject line escape the destination directory. The class is exactly the set Windows rejects: a trailing `-`
  // would read as a range, and is a legal filename character that must not be replaced ("Show - 01.mkv" stays as it is).
  const safe = path.basename(name).replace(/[<>:"|?*]/g, '_')
  // Re-checked after sanitising so what gets written is exactly what was cleared.
  if (!isAllowedUsenetFileName(safe)) {
    debug(`blocked unsafe NZB payload at write: ${safe}`)
    return { ok: false, reason: 'unsafe_file', detail: formatDangerousFilesMessage([safe]) }
  }
  // A name that comes to nothing on disk ("..", ".", dots and spaces) is no file: joined to the folder it would name the folder
  // itself or the one above it (security audit 2026-11-11, row 27).
  if (!writtenFileName(safe)) {
    debug(`blocked NZB payload with no file name: ${JSON.stringify(safe)}`)
    return { ok: false, reason: 'unsafe_file', detail: formatDangerousFilesMessage([safe]) }
  }
  const dest = path.join(opts.destDir, safe)
  if (path.dirname(path.resolve(dest)) !== path.resolve(opts.destDir)) return { ok: false, reason: 'unsafe_file', detail: formatDangerousFilesMessage([safe]) }
  let partPath = `${dest}.part`

  const signal = opts.signal
  const segments = file.segments
  const connections = Math.max(1, Math.min(Number(server.connections) || DEFAULT_CONNECTIONS, 20, segments.length))
  /** Indexes still to fetch; a worker whose connection dropped puts its article back at the front. */
  const queue = segments.map((_, i) => i)
  const attempts = new Array(segments.length).fill(0)
  /** Per part: the byte span the post says it covers ([begin, end], 1-based) and the size the post declares for the file. */
  /** @type {({ begin: number, end: number, size: number } | null)[]} */
  const spans = new Array(segments.length).fill(null)
  // What the post itself holds for this file: its articles' encoded bytes, as the NZB lists them. The decoded file is never
  // larger, so a part that declares a bigger file (a write a terabyte in) is not this file's (security audit, row 27).
  const postedBytes = segments.reduce((sum, seg) => sum + (Number(seg.bytes) > 0 ? Number(seg.bytes) : 0), 0)
  const sizeLimit = postedBytes > 0 ? postedBytes : MAX_UNLISTED_FILE_BYTES
  /** The file size the first part declared; every other part must declare the same. */
  let declaredSize = 0
  /** @type {Set<NntpConnection>} */
  const live = new Set()
  let written = 0
  let loggedIn = 0
  let refusedLogins = 0
  /** Workers still running. */
  let active = connections
  /** @type {null | { reason: string, missing?: number }} */
  let failure = null
  const stop = (f) => {
    if (failure) return
    failure = f
    // One failure ends the download: every other connection is closed at once instead of finishing its article.
    for (const conn of live) conn.destroy()
  }
  const onAbort = () => stop({ reason: 'aborted' })
  if (signal?.aborted) return fail('aborted')
  signal?.addEventListener?.('abort', onAbort, { once: true })

  const opener = opts.openFile || ((p, flags) => fs.promises.open(p, flags))
  /** @type {FileHandleLike | null} */
  let handle = null
  try {
    handle = await opener(partPath, 'wx')
  } catch (e) {
    if (e?.code === 'EEXIST') {
      partPath = `${dest}.${crypto.randomBytes(4).toString('hex')}.part`
      try {
        handle = await opener(partPath, 'wx')
      } catch (e2) {
        signal?.removeEventListener?.('abort', onAbort)
        return fail(reasonOfError(e2) === 'no_space' ? 'no_space' : 'cannot_write')
      }
    } else {
      signal?.removeEventListener?.('abort', onAbort)
      return fail(reasonOfError(e) === 'no_space' ? 'no_space' : 'cannot_write')
    }
  }

  /** Each worker owns one connection, reused across articles — reconnecting per article is what makes naive implementations slow. */
  const worker = async () => {
    /** @type {NntpConnection | null} */
    let conn = null
    const drop = () => {
      if (!conn) return
      live.delete(conn)
      conn.destroy()
      conn = null
    }
    try {
      while (!failure && !signal?.aborted && queue.length) {
        const i = /** @type {number} */ (queue.shift())
        const seg = segments[i]
        try {
          if (!conn) {
            conn = new NntpConnection({ ...server, connectTimeoutMs: opts.connectTimeoutMs, idleTimeoutMs: opts.idleTimeoutMs })
            live.add(conn)
            await conn.connect()
            if (server.user) loggedIn++
          }
          const body = await conn.body(seg.messageId)
          if (failure || signal?.aborted) break
          const part = decodeYenc(body)
          if (!part.crcOk) {
            debug(`part ${seg.number} failed its checksum`)
            if (tolerant) { holes++; progress.done++; continue }
            stop({ reason: 'corrupt' })
            break
          }
          const length = part.data.length
          const end = part.begin + length - 1
          if (part.begin < 1 || !part.size || end > part.size || part.size > sizeLimit || (declaredSize && part.size !== declaredSize)) {
            debug(`part ${seg.number} does not fit the declared size`)
            if (tolerant) { holes++; progress.done++; continue }
            stop({ reason: 'corrupt' })
            break
          }
          declaredSize ||= part.size
          await handle.write(part.data, 0, length, part.begin - 1)
          spans[i] = { begin: part.begin, end, size: part.size }
          written += length
          progress.received += seg.bytes || body.length
          progress.done++
          opts.onProgress?.({ ...progress })
        } catch (e) {
          if (failure || signal?.aborted) break
          const reason = reasonOfError(e)
          if (reason === 'no_space' || reason === 'cannot_write') {
            stop({ reason })
            break
          }
          if (reason === 'incomplete') {
            debug(`part ${seg.number} of ${segments.length} is missing on the server`)
            if (tolerant) { holes++; missingParts++; progress.done++; continue }
            stop({ reason: 'incomplete', missing: 1 })
            break
          }
          if (reason === 'login_refused') {
            // This connection was turned away. Many servers do that to connections over the account's limit while others are in, so
            // the worker only retires and leaves its article to the rest; the login counts as refused when no connection got in.
            drop()
            refusedLogins++
            queue.unshift(i)
            if (active > 1 || !loggedIn) return
            // The last worker left, after others did get in: their slots free up, so it tries again like a dropped connection.
            attempts[i]++
            if (attempts[i] > ARTICLE_RETRIES) {
              stop({ reason: 'connection' })
              break
            }
            await new Promise((resolve) => setTimeout(resolve, LOGIN_RETRY_MS))
            continue
          }
          // A dropped or refused connection: the same article again on a fresh connection, a fixed number of times.
          drop()
          attempts[i]++
          debug(`part ${seg.number}: connection lost (${e?.code || e?.message}), attempt ${attempts[i]} of ${ARTICLE_RETRIES + 1}`)
          if (attempts[i] > ARTICLE_RETRIES) {
            stop({ reason: 'connection' })
            break
          }
          queue.unshift(i)
        }
      }
    } finally {
      active--
      if (conn) {
        live.delete(conn)
        await conn.quit().catch(() => {})
      }
    }
  }

  await Promise.all(Array.from({ length: connections }, () => worker()))
  signal?.removeEventListener?.('abort', onAbort)

  /** @type {null | { reason: string, missing?: number }} */
  let verdict = signal?.aborted ? { reason: 'aborted' } : failure
  // Every worker retired with articles left: the login was refused on every connection (none got in), else they were all turned away.
  if (!verdict && queue.length) verdict = { reason: refusedLogins && !loggedIn ? 'login_refused' : 'connection' }
  // With holes the spans cannot add up: the part goes to the repair instead (`repairDownload`), which knows the real size. Spans that
  // do not add up (a gap, an overlap) are holes for the repair too.
  if (!verdict && !(tolerant && holes > 0)) verdict = checkSpans(spans, written)
  const damagedReason = tolerant && !signal?.aborted && (!verdict ? holes > 0 : ['corrupt', 'incomplete'].includes(verdict.reason))
    ? (verdict?.reason || (missingParts ? 'incomplete' : 'corrupt'))
    : null
  try {
    await handle.close()
  } catch (e) {
    verdict = verdict || { reason: reasonOfError(e) === 'no_space' ? 'no_space' : 'cannot_write' }
  }
  if (damagedReason && (!verdict || ['corrupt', 'incomplete'].includes(verdict.reason))) {
    const missing = missingParts || verdict?.missing || 0
    return { ok: false, damaged: true, partPath, dest, name: safe, sizeLimit, reason: damagedReason, detail: FAILURE_TEXT[damagedReason], ...(missing ? { missing } : {}) }
  }
  if (verdict) {
    await fs.promises.rm(partPath, { force: true }).catch(() => {})
    return fail(verdict.reason, verdict.missing ? { missing: verdict.missing } : {})
  }
  let finalPath
  try {
    finalPath = await placeFinalFile(partPath, dest)
  } catch (e) {
    await fs.promises.rm(partPath, { force: true }).catch(() => {})
    return fail(reasonOfError(e) === 'no_space' ? 'no_space' : 'cannot_write')
  }
  debug(`wrote ${path.basename(finalPath)} (${written} bytes)`)
  return { ok: true, path: finalPath, bytes: written }
}

/**
 * A payload file that arrived with holes, repaired from the post's repair files: the index file first, then the recovery volumes
 * smallest first, each fetched only while the ones before do not hold enough recovery slices (par2.js `repairFile`). The repair
 * files are written beside the episode while they are used and deleted after. A repaired file is renamed to its real name; one that
 * cannot be repaired is deleted and the download fails with what was wrong with it.
 * @param {{ partPath: string, dest: string, name: string, reason: string, missing?: number }} damaged
 * @param {NzbFile[]} par2 the post's repair files
 * @param {Parameters<typeof downloadNzb>[0]} opts
 * @param {{ received: number, total: number, done: number, segments: number }} progress
 */
async function repairDownload (damaged, par2, opts, progress) {
  const failed = () => fail(damaged.reason, damaged.missing ? { missing: damaged.missing } : {})
  const blocks = (f) => Number(/\.vol\d+\+(\d+)\.par2$/i.exec(fileNameFromSubject(f.subject) || '')?.[1] ?? 0)
  // A post of several episodes has a repair set per episode: only this file's are fetched when they can be told by name
  // ("Show - 01.par2", "Show - 01.mkv.vol00+01.par2"); else all of them, smallest first.
  const stem = damaged.name.toLowerCase().replace(/\.[^.]+$/, '')
  const own = par2.filter((f) => (fileNameFromSubject(f.subject) || '').toLowerCase().startsWith(stem))
  const order = [...(own.length ? own : par2)].sort((a, b) => blocks(a) - blocks(b))
  /** @type {string[]} */
  const fetched = []
  const parsedSets = new Map()
  let totalPar2Bytes = 0
  let result = null
  try {
    for (const file of order) {
      if (opts.signal?.aborted) break
      const one = await downloadNzbFile(file, { ...opts, tolerant: false }, progress)
      // A repair file that could not be fetched whole is left out; the next one may do.
      if (!one.ok) continue
      fetched.push(one.path)
      const st = await fs.promises.stat(one.path).catch(() => null)
      if (!st || totalPar2Bytes + st.size > MAX_PAR2_TOTAL_BYTES) {
        debug('repair stopped: PAR2 volume size exceeds memory cap')
        break
      }
      totalPar2Bytes += st.size
      const volBuf = await fs.promises.readFile(one.path)
      readPar2([volBuf], parsedSets)
      result = await repairFile({
        filePath: damaged.partPath,
        fileName: damaged.name,
        par2: parsedSets,
        maxFileBytes: damaged.sizeLimit
      })
      if (result.ok || result.reason === 'not_repairable') break
    }
  } catch (e) {
    debug(`repair failed: ${e?.message}`)
    result = null
  } finally {
    for (const file of fetched) await fs.promises.rm(file, { force: true }).catch(() => {})
  }
  if (!result?.ok || opts.signal?.aborted) {
    await fs.promises.rm(damaged.partPath, { force: true }).catch(() => {})
    return opts.signal?.aborted ? fail('aborted') : failed()
  }
  debug(`repaired ${result.repaired} slice(s) of ${damaged.name}`)
  try {
    const finalPath = await placeFinalFile(damaged.partPath, damaged.dest)
    const { size } = await fs.promises.stat(finalPath)
    return { ok: true, path: finalPath, bytes: size }
  } catch (e) {
    await fs.promises.rm(damaged.partPath, { force: true }).catch(() => {})
    return fail(reasonOfError(e) === 'no_space' ? 'no_space' : 'cannot_write')
  }
}

/**
 * Whether the written parts are exactly the file the post declares: every part arrived, every part names the same file size, and
 * the parts cover bytes 1..size with no gap and no overlap.
 * @param {({ begin: number, end: number, size: number } | null)[]} spans
 * @param {number} written
 * @returns {null | { reason: string, missing?: number }}
 */
function checkSpans (spans, written) {
  const missing = spans.filter((s) => !s).length
  if (missing) return { reason: 'incomplete', missing }
  const size = spans[0]?.size || 0
  if (!size || spans.some((s) => s.size !== size) || written !== size) return { reason: 'corrupt' }
  const sorted = [...spans].sort((a, b) => a.begin - b.begin)
  let next = 1
  for (const s of sorted) {
    if (s.begin !== next) return { reason: 'corrupt' }
    next = s.end + 1
  }
  return next === size + 1 ? null : { reason: 'corrupt' }
}
