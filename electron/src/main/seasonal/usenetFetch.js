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
import { parseNzb, fileNameFromSubject, isPar2Name, isArchivePartName } from '@/modules/seasonal/grab/nzbManifest.js'
import { nzbProblem } from '@/modules/seasonal/grab/nzbLimits.js'
import { VIDEO_FILE_EXTENSIONS, isVideoFilePath } from '@/modules/anime/videoFiles.js'

const debug = Debug('ui:seasonal:usenetFetch')

/** Providers sell connection slots; this is a polite default well under every tier. */
const DEFAULT_CONNECTIONS = 8
/** The largest file taken from a post whose NZB lists no article sizes: 64 GiB. */
const MAX_UNLISTED_FILE_BYTES = 64 * 1024 ** 3
/** Cumulative PAR2 volume byte cap kept in memory during repair (128 MiB). */
const MAX_PAR2_TOTAL_BYTES = 128 * 1024 * 1024
/** Allowlisted file extensions for the built-in Usenet downloader: every video a post's selection takes (nzbSelection.js), and these. */
const ALLOWED_USENET_EXT = new Set([
  ...VIDEO_FILE_EXTENSIONS.map((ext) => `.${ext}`),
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

/** An article that ends the connection it is fetched on is asked for again on a fresh one this many times before the download fails. */
export const ARTICLE_RETRIES = 2
/**
 * While the server cannot be reached (a router that restarts, a computer that woke up) what was fetched stays, and it is asked again after a
 * pause that doubles each time: for as long as the other ways to download do (client/lib/rangeDownload.js), and not so long when nothing
 * has come yet. `loginMs`: a login that is refused after others got in may be a place still counted as taken, which comes free within
 * moments; refused for longer, the account itself is turned away (it ran out, its password was changed).
 */
const PATIENCE = { retryMs: 1_000, maxPauseMs: 15_000, stallMs: 5 * 60_000, startMs: 20_000, loginMs: 30_000 }
/** The longest one try to connect counts as: a computer that slept meanwhile did not wait for the server. */
const MAX_TRY_MS = 15_000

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
  account_full: 'Your Usenet account has no free connections. Close other apps that use it, or lower Connections in Settings → Seasonal → Usenet.',
  site_unreachable: "The Usenet site this download comes from didn't answer properly. Try again later, or choose another download.",
  post_gone: 'The Usenet site no longer has this download. Choose another one.',
  episode_unclear: 'This download holds several videos, and none of them could be told to be this episode. Choose another download.',
  needs_extraction: 'This download is packed like a zip file, which Shiro cannot unpack.',
  bad_nzb: "This Usenet download couldn't be read.",
  key_refused: 'The Usenet site did not accept your key. Check it in Settings → Seasonal → Usenet.',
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
 * @returns {'login_refused' | 'account_full' | 'incomplete' | 'no_space' | 'cannot_write' | 'connection'}
 */
export function reasonOfError (e) {
  const code = e?.code
  if (code === 'AUTH_FAILED') return 'login_refused'
  if (code === 'TOO_MANY_CONNECTIONS') return 'account_full'
  if (code === 'ARTICLE_MISSING') return 'incomplete'
  if (code === 'NOT_YENC') return 'corrupt'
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
 * The videos come first. Once they are all there the episode is too: a subtitle, font or audio file that then cannot be had is left
 * out (`leftOut`: why), and the download still counts. When a video fails, or the viewer cancels, every file this download has put in
 * the folder goes again, so none lies there that the app knows nothing of.
 *
 * @param {{
 *   nzb: string,
 *   destDir: string,
 *   server: { host: string, port?: number, tls?: boolean, user?: string, pass?: string, connections?: number },
 *   selectedFiles?: number[],
 *   onProgress?: (p: { received: number, total: number, done: number, segments: number }) => void,
 *   signal?: { aborted: boolean, addEventListener?: Function, removeEventListener?: Function },
 *   onUnfinished?: (file: string) => Promise<any>,
 *   openFile?: (file: string, flags: string) => Promise<FileHandleLike>,
 *   freeSpace?: (dir: string) => Promise<number | null>,
 *   connectTimeoutMs?: number,
 *   idleTimeoutMs?: number,
 *   patience?: Partial<typeof PATIENCE>
 * }} opts
 *   `onUnfinished`: a file that does not stay as it is was just made (a `.part`, a repair file)
 * @returns {Promise<{ ok: true, path: string, paths: string[], bytes: number, leftOut?: string } | { ok: false, reason: string, detail: string, missing?: number }>}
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
  if (payload.some((file) => /\.(?:rar|r\d{2,3}|7z|zip|z\d{2}|001)\b/i.test(file.subject) || isArchivePartName(fileNameFromSubject(file.subject)))) return fail('needs_extraction')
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

  /**
   * What is known of the server, for every file of this download. `gains`: answers to articles so far. `inNow` / `most`: connections let in
   * now, and the most at once. `limit`: how many the next file opens, once one was turned away.
   */
  opts = { ...opts, line: { gains: 0, inNow: 0, most: 0, limit: Infinity } }
  const progress = { received: 0, total, done: 0, segments: payload.reduce((n, file) => n + segmentsOf(file).length, 0) }
  /** @type {string[]} */
  const paths = []
  let bytes = 0
  let primaryVideoPath = ''
  let primaryVideoBytes = -1
  let repaired = false
  // The post's repair files: with any, a damaged file is kept with its holes and repaired from them.
  const par2 = files.filter((f) => isPar2Name(fileNameFromSubject(f.subject))).map((f) => ({ ...f, segments: segmentsOf(f) }))
  const isVideo = (file) => isVideoFilePath(fileNameFromSubject(file.subject) || '')
  const videos = payload.filter(isVideo)
  let leftOut = ''
  for (const file of [...videos, ...payload.filter((file) => !isVideo(file))]) {
    let one = await downloadNzbFile({ ...file, segments: segmentsOf(file) }, { ...opts, destDir, tolerant: par2.length > 0 }, progress)
    if (!one.ok && 'damaged' in one) one = await repairDownload(one, par2, { ...opts, destDir }, progress)
    if (!one.ok) {
      if (videos.length && !isVideo(file) && one.reason !== 'aborted' && !opts.signal?.aborted) {
        debug(`left out ${fileNameFromSubject(file.subject)}: ${one.reason}`)
        leftOut ||= one.reason
        if (['incomplete', 'corrupt', 'unsafe_file'].includes(one.reason)) continue
        break // the server or the disk: the next one would fail the same way
      }
      // Each was put at a name that was free, so none of them was there before.
      for (const placed of paths) await fs.promises.rm(placed, { force: true }).catch(() => {})
      return one
    }
    if (one.repaired) repaired = true
    paths.push(one.path)
    bytes += one.bytes
    if (isVideoFilePath(one.path) && one.bytes > primaryVideoBytes) {
      primaryVideoPath = one.path
      primaryVideoBytes = one.bytes
    }
  }
  return { ok: true, path: primaryVideoPath || paths[0], paths, bytes, ...(repaired ? { repaired: true } : {}), ...(leftOut ? { leftOut } : {}) }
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
  const line = opts.line
  const patience = { ...PATIENCE, ...opts.patience }
  const connections = Math.max(1, Math.min(Number(server.connections) || DEFAULT_CONNECTIONS, 20, segments.length, line.limit))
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
  let isLoginRefused = false
  let hasRetired = false
  /** Workers still running. */
  let active = connections
  /** @type {null | { reason: string, missing?: number }} */
  let failure = null
  const stop = (f) => {
    if (failure) return
    failure = f
    // One failure ends the download: every other connection is closed at once instead of finishing its article.
    for (const conn of live) conn.destroy()
    wakeAll()
  }
  /** Ends the pause of every worker that waits for the server. @type {Set<() => void>} */
  const pauses = new Set()
  const wakeAll = () => { for (const wake of [...pauses]) wake() }
  /** @param {number} ms */
  const pause = (ms) => new Promise((resolve) => {
    const wake = () => { clearTimeout(timer); pauses.delete(wake); resolve(undefined) }
    const timer = setTimeout(wake, ms)
    pauses.add(wake)
  })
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
  await opts.onUnfinished?.(partPath)

  /** Each worker owns one connection, reused across articles — reconnecting per article is what makes naive implementations slow. */
  const worker = async () => {
    /** @type {NntpConnection | null} */
    let conn = null
    let isIn = false
    const leave = () => {
      if (isIn) line.inNow--
      isIn = false
      live.delete(conn)
    }
    const drop = () => {
      if (!conn) return
      leave()
      conn.destroy()
      conn = null
    }
    /** How long this one has waited for the server since anything last came on any connection, and how often it asked in vain. */
    let waited = 0
    let refusedFor = 0
    let tries = 0
    let gainsSeen = line.gains
    /** Waits, then the server is asked again. Without an answer for too long the download ends with `reason`. @param {string} reason @param {number} [spent] */
    const waitForServer = async (reason, spent = 0) => {
      if (line.gains !== gainsSeen) waited = refusedFor = 0
      gainsSeen = line.gains
      waited += Math.min(spent, MAX_TRY_MS)
      if (waited >= (line.gains ? patience.stallMs : Math.min(patience.stallMs, patience.startMs)) || (reason === 'login_refused' && refusedFor >= patience.loginMs)) return stop({ reason })
      const ms = Math.min(patience.retryMs * 2 ** tries++, patience.maxPauseMs)
      waited += ms
      if (reason === 'login_refused') refusedFor += ms
      await pause(ms)
    }
    try {
      while (!failure && !signal?.aborted && queue.length) {
        const i = /** @type {number} */ (queue.shift())
        const seg = segments[i]
        const askedAt = Date.now()
        try {
          if (!conn) {
            conn = new NntpConnection({ ...server, connectTimeoutMs: opts.connectTimeoutMs, idleTimeoutMs: opts.idleTimeoutMs })
            live.add(conn)
            await conn.connect()
            isIn = true
            line.most = Math.max(line.most, ++line.inNow)
          }
          const body = await conn.body(seg.messageId)
          line.gains++
          tries = 0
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
            line.gains++
            tries = 0
            debug(`part ${seg.number} of ${segments.length} is missing on the server`)
            if (tolerant) { holes++; missingParts++; progress.done++; continue }
            stop({ reason: 'incomplete', missing: 1 })
            break
          }
          if (reason === 'corrupt') {
            debug(`part ${seg.number} of ${segments.length} is corrupt (${e?.code || e?.message})`)
            if (tolerant) { holes++; progress.done++; continue }
            stop({ reason: 'corrupt' })
            break
          }
          // Anything else is the connection. The article goes back first: while this worker waits, another can fetch it.
          queue.unshift(i)
          if (e?.code === 'BAD_ACCOUNT') {
            stop({ reason: 'connection' })
            break
          }
          const isLogin = reason === 'login_refused'
          if (isLogin || reason === 'account_full' || (!isIn && e?.code === 'SERVER_REFUSED')) {
            // This connection was turned away. Servers do that, each in its own words, to connections over the account's limit, so the
            // worker only retires and leaves the work to the rest; the login counts as refused when no connection ever got in. With fewer
            // in than there were, a place comes free (a line that was lost is counted for a while): then it asks again.
            drop()
            debug(`a connection was turned away (${e?.code}), ${line.inNow} are in`)
            if (isLogin && (!line.most || !server.user)) {
              isLoginRefused = true
              return
            }
            if (active > 1 && line.inNow >= line.most) {
              hasRetired = true
              return
            }
            // (The server's own words tell a full account from a refused login: nntp.js `isAccountFull`.)
            await waitForServer(isLogin ? 'login_refused' : reason === 'account_full' || line.most ? 'account_full' : 'connection')
            continue
          }
          const wasIn = isIn
          drop()
          // Only an article that was asked for counts against it, not a server that cannot be reached.
          if (wasIn && ++attempts[i] > ARTICLE_RETRIES) {
            stop({ reason: 'connection' })
            break
          }
          debug(`part ${seg.number}: connection ${wasIn ? 'lost' : 'not made'} (${e?.code || e?.message})`)
          if (!wasIn) await waitForServer('connection', Date.now() - askedAt)
          else if (attempts[i] > 1) await waitForServer('connection')
        }
      }
    } finally {
      active--
      if (!queue.length) wakeAll() // nothing is left to wait for
      if (conn) {
        leave()
        await conn.quit().catch(() => {})
      }
    }
  }

  await Promise.all(Array.from({ length: connections }, () => worker()))
  signal?.removeEventListener?.('abort', onAbort)
  // Those turned away are not tried again for the rest of this download.
  if (hasRetired) line.limit = Math.max(1, line.most)

  /** @type {null | { reason: string, missing?: number }} */
  let verdict = signal?.aborted ? { reason: 'aborted' } : failure
  // Every worker retired with articles left: the login was refused on every connection (none got in), else they were all turned away.
  if (!verdict && queue.length) verdict = { reason: isLoginRefused ? 'login_refused' : 'connection' }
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
  // ("Show - 01.par2", "Show - 01.mkv.vol00+01.par2"); else, or when those are another file's, all of them, smallest first.
  const stem = damaged.name.toLowerCase().replace(/\.[^.]+$/, '')
  const own = par2.filter((f) => (fileNameFromSubject(f.subject) || '').toLowerCase().startsWith(stem))
  const bySize = (files) => [...files].sort((a, b) => blocks(a) - blocks(b))
  const order = [...bySize(own), ...bySize(par2.filter((f) => !own.includes(f)))]
  /** A repair set's name, shared by its index file and its volumes. */
  const setName = (f) => (fileNameFromSubject(f.subject) || '').toLowerCase().replace(/(?:\.vol\d+\+\d+)?\.par2$/, '')
  /** Sets that turned out to be another file's: their volumes are not fetched. @type {Set<string>} */
  const others = new Set()
  /** @type {string[]} */
  const fetched = []
  const parsedSets = new Map()
  let totalPar2Bytes = 0
  let result = null
  /** The server went away meanwhile: that is said, and the post is not blamed for it. */
  let lost = ''
  try {
    for (const file of order) {
      if (opts.signal?.aborted) break
      if (others.has(setName(file))) continue
      // This file's own set was found and does not hold enough: nobody else's will.
      if (result?.reason === 'needs_more' && own.length && !own.includes(file)) break
      // What is fetched now is more than the episode: it counts on both sides, or the progress would go past the end.
      progress.total += file.segments.reduce((sum, seg) => sum + (seg.bytes || 0), 0)
      progress.segments += file.segments.length
      const one = await downloadNzbFile(file, { ...opts, tolerant: false }, progress)
      // A repair file that could not be fetched whole is left out; the next one may do. Not when the server is gone: each would wait for it.
      if (!one.ok && ['connection', 'account_full', 'login_refused'].includes(one.reason)) {
        lost = one.reason
        break
      }
      if (!one.ok) continue
      fetched.push(one.path)
      await opts.onUnfinished?.(one.path)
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
      if (result.reason === 'other_file') {
        if (setName(file)) others.add(setName(file))
        parsedSets.clear()
        totalPar2Bytes = 0
      }
    }
  } catch (e) {
    debug(`repair failed: ${e?.message}`)
    result = null
  } finally {
    for (const file of fetched) await fs.promises.rm(file, { force: true }).catch(() => {})
  }
  if (!result?.ok || opts.signal?.aborted) {
    await fs.promises.rm(damaged.partPath, { force: true }).catch(() => {})
    return opts.signal?.aborted ? fail('aborted') : lost ? fail(lost) : failed()
  }
  debug(`repaired ${result.repaired} slice(s) of ${damaged.name}`)
  try {
    const finalPath = await placeFinalFile(damaged.partPath, damaged.dest)
    const { size } = await fs.promises.stat(finalPath)
    return { ok: true, path: finalPath, bytes: size, repaired: true }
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
