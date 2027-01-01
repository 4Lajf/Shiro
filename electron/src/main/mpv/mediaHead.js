/**
 * Keeps a list of addresses that only calls itself a video from being opened.
 *
 * A player looks at what a file holds, not at its name: a playlist named `Show - 01.mkv` is followed to whatever it names, another
 * server (which then gets the sign-in headers of the first) or a network share. So the start of a file or stream is read before it is
 * handed to a player or to ffmpeg, and `access-references` stays off in the player for all but what is known to need it.
 * The phone and TV have the same in MediaHead.java.
 */
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'

const HEAD_BYTES = 4096
const MAX_PLAYLIST_BYTES = 1024 * 1024
const MAX_REDIRECTS = 5
/** An answer that takes longer says nothing: the player is left to wait for it, and follows nothing on its own. */
const STREAM_TIMEOUT_MS = 8_000

export const NOT_A_VIDEO = 'This file only calls itself a video, so it was not opened.'

/** What the readers of mpv and ffmpeg know a list by: m3u and HLS, EDL, concat, pls, ref and url files, cue sheets, SDP. */
const LIST_START = /^(?:#EXTM3U|# mpv EDL|mplayer EDL|ffconcat\b|\[(?:playlist|reference|internetshortcut)\]|RTSPtext|SMILtext|(?:CATALOG|CDTEXTFILE|FILE|FLAGS|INDEX|ISRC|PERFORMER|POSTGAP|PREGAP|REM|SONGWRITER|TITLE|TRACK)[ \t])/i
/** These are found behind other text too. */
const LIST_WITHIN = /<(?:MPD|CompositionPlaylist|smil|asx)\b|(?:^|\n)c=IN IP/i
/** Archives are opened as well, and lists inside them followed. */
const ARCHIVE_STARTS = ['504b0304', '504b0506', '504b0708', '526172211a07', '377abcaf271c', '1f8b', 'fd377a585a00', '425a68', '28b52ffd', '78617221', '4d534346']

/**
 * Whether these first bytes are of a list, or an archive, and not of a video. Anything unknown is taken for a video: junk before the real
 * start, or a file whose beginning is not downloaded yet.
 * @param {Uint8Array} bytes
 */
export function isReferenceHead (bytes) {
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, HEAD_BYTES))
  const hex = head.toString('hex', 0, 8)
  if (ARCHIVE_STARTS.some((start) => hex.startsWith(start)) || head.toString('latin1', 257, 262) === 'ustar') return true
  let text = head.toString('latin1')
  if (hex.startsWith('fffe')) text = head.toString('utf16le', 2)
  else if (hex.startsWith('feff')) text = Buffer.from(head.subarray(2, head.length - head.length % 2)).swap16().toString('utf16le')
  else if (hex.startsWith('efbbbf')) text = text.slice(3)
  text = text.split('\0', 1)[0].trimStart()
  return LIST_START.test(text) || LIST_WITHIN.test(text)
}

/** @param {string} filePath @returns {Promise<Buffer>} */
async function readHead (filePath) {
  const fh = await fs.promises.open(filePath, 'r')
  try {
    const { buffer, bytesRead } = await fh.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}

/** A file that cannot be read is for whoever opens it next to complain about. @param {string} filePath */
export async function isReferenceFile (filePath) {
  return isReferenceHead(await readHead(filePath).catch(() => Buffer.alloc(0)))
}

/** An HLS address the app itself asked a server for. Its own servers on this computer carry names a stranger chose. */
function isAskedPlaylist (url) {
  const { pathname } = new URL(url)
  return /\.m3u8$/i.test(pathname) && !/^\/(?:local|webtorrent)\//i.test(pathname)
}

/** The PC converts these itself; asking twice would start the conversion twice. */
const isConverted = (url) => /\/remote\/v1\/stream\/[^/?]+\?(?:.*&)?quality=/i.test(url)

/** @returns {Promise<{ bytes: Buffer, url: string, hasLeft: boolean } | null>} `hasLeft`: another server answers in the end */
async function readStreamHead (url, headers, max, timeoutMs) {
  const signal = AbortSignal.timeout(timeoutMs)
  let at = new URL(url)
  let hasLeft = false
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const answer = await new Promise((resolve, reject) => {
      const req = (at.protocol === 'https:' ? https : http).get(at, {
        headers: { ...(hasLeft ? {} : headers), Range: `bytes=0-${max - 1}`, 'Accept-Encoding': 'identity' },
        rejectUnauthorized: false, // as the player itself does: a NAS often has a certificate of its own making
        agent: false,
        signal
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.destroy()
          return resolve({ location: res.headers.location })
        }
        const chunks = []
        let size = 0
        const done = () => resolve({ status: res.statusCode, bytes: Buffer.concat(chunks).subarray(0, max) })
        res.on('data', (chunk) => {
          chunks.push(chunk)
          size += chunk.length
          if (size < max) return
          done()
          res.destroy()
        })
        res.on('end', done)
        res.on('error', reject)
      })
      req.on('error', reject)
    })
    if (!answer.location) return answer.status >= 200 && answer.status < 300 ? { bytes: answer.bytes, url: at.href, hasLeft } : null
    const next = new URL(answer.location, at)
    if (next.protocol !== 'http:' && next.protocol !== 'https:') return null
    if (next.origin !== at.origin) hasLeft = true
    at = next
  }
  return null
}

/** Whether everything an HLS playlist names is on the server it came from. */
function staysOnServer (text, url) {
  const named = text.split(/\r?\n/).flatMap((line) => line.startsWith('#') ? [...line.matchAll(/URI="([^"]*)"/gi)].map((found) => found[1]) : line.trim() || [])
  return named.every((name) => {
    try { return new URL(name, url).origin === new URL(url).origin } catch { return false }
  })
}

/**
 * Looks at what is about to be opened.
 * @param {string} target a path on the disk or an http(s) address
 * @param {Record<string, string> | null} [headers] sign-in headers for the address
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<{ isRefused: boolean, target: string, headers: Record<string, string> | null, followsReferences: boolean }>}
 *   what to open in its place: behind a redirect to another server that one's address, without the headers
 */
export async function inspectMedia (target, headers = null, { timeoutMs = STREAM_TIMEOUT_MS } = {}) {
  const as = { isRefused: false, target, headers, followsReferences: false }
  if (!/^https?:\/\//i.test(target)) {
    const head = await readHead(target).catch(() => Buffer.alloc(0))
    // A Matroska file can have chapters in the files beside it; those are only ever read as Matroska.
    return { ...as, headers: null, isRefused: isReferenceHead(head), followsReferences: head.toString('hex', 0, 4) === '1a45dfa3' }
  }
  // A header that is no header would only make the question fail; the player leaves it out as well.
  const sent = Object.fromEntries(Object.entries(headers || {}).filter(([name, value]) => name && value != null && !/[^\x20-\x7e\x80-\xff\t]/.test(String(value))))
  try {
    if (isAskedPlaylist(target)) {
      const list = await readStreamHead(target, sent, MAX_PLAYLIST_BYTES, timeoutMs).catch(() => null)
      const isOwn = !!list && !list.hasLeft && staysOnServer(list.bytes.toString('utf8'), list.url)
      return { ...as, headers: isOwn ? headers : null, followsReferences: true }
    }
    if (isConverted(target)) return as
    const head = await readStreamHead(target, sent, HEAD_BYTES, timeoutMs)
    if (!head) return as
    return { ...as, isRefused: isReferenceHead(head.bytes), ...(head.hasLeft ? { target: head.url, headers: null } : {}) }
  } catch {
    return as
  }
}
