/**
 * The subtitle and audio files that come beside a video: those a server lists with it, and those found on this device. What they are and
 * which one is turned on is decided here; the player (PlayerPage.svelte) adds them to the video.
 */
import { decodeSubtitleBytes } from './subtitleEncoding.js'
import { normalizeLanguageCode } from './trackMatcher.js'

const MAX_SUBTITLE_BYTES = 15 * 1024 * 1024
const READ_TIMEOUT_MS = 15_000

/**
 * @typedef {{ url?: string, path?: string, headers?: Record<string, string> | null, name: string }} SideFile
 * @typedef {SideFile & { label: string, language: string, select?: boolean }} SideAudio
 */

/** An entry of a server's list, by its address or, saved on this device, its path. */
const placeOf = (entry, file, url = entry?.url) => url
  ? { url, headers: entry.headers || file.headers || null }
  : entry?.path ? { path: entry.path } : null

/** The subtitles a server lists with a video. @param {any} file @returns {SideFile[]} */
export function serverSubtitles (file) {
  return (Array.isArray(file?.remoteSubtitles) ? file.remoteSubtitles : []).flatMap((sub) => {
    const place = placeOf(sub, file)
    return place ? [{ ...place, name: sub.name || 'Subtitle.ass' }] : []
  })
}

/**
 * The audio files a server lists with a video.
 * @param {any} file @param {number} [startSec] where the server starts the video, when it converts it: the audio has to start there too
 * @returns {SideAudio[]}
 */
export function serverAudio (file, startSec = 0) {
  return (Array.isArray(file?.remoteAudioTracks) ? file.remoteAudioTracks : []).flatMap((track) => {
    const place = placeOf(track, file, audioUrlFrom(track?.url, startSec))
    return place ? [{ ...place, ...asAudio(track) }] : []
  })
}

/** How an audio file is called in the player. @param {any} track */
const asAudio = (track) => ({
  name: track.name || 'Audio',
  label: track.label || track.name || 'Audio',
  language: track.language || track.lang || ''
})

/** An audio file on this device, as one to add. @param {any} track @param {string} [wantedPath] the one the viewer asked for */
export const localAudio = (track, wantedPath) => ({
  path: track.path,
  ...asAudio(track),
  select: Boolean(wantedPath && String(wantedPath).toLowerCase() === String(track.path).toLowerCase())
})

/** @param {string | undefined} url @param {number} startSec */
function audioUrlFrom (url, startSec) {
  const start = Math.floor(Number(startSec) || 0)
  if (!url || start <= 0) return url || ''
  try {
    const address = new URL(url)
    if (!/\/remote\/v1\/stream\/[^/]+\/audio\/\d+$/i.test(address.pathname)) return url
    address.searchParams.set('start', String(start))
    return address.toString()
  } catch {
    return url
  }
}

/**
 * The audio files to add, each once. One the viewer asked for stays marked, whichever of its copies said so.
 * @param {SideAudio[]} found
 * @param {{ picksOne?: boolean, language?: string }} [o] `picksOne`: turn one on, the one in `language` if there is
 * @returns {Map<string, SideAudio>} by address or path
 */
export function audioToAdd (found, { picksOne = false, language = '' } = {}) {
  /** @type {Map<string, SideAudio>} */
  const tracks = new Map()
  for (const track of found) {
    const key = String(track.path || track.url || '').trim().toLowerCase()
    if (!key) continue
    const same = tracks.get(key)
    tracks.set(key, same
      ? { ...same, label: same.label || track.label, language: same.language || track.language, select: Boolean(same.select || track.select) }
      : { ...track })
  }
  if (picksOne && tracks.size) {
    const wanted = normalizeLanguageCode(language)
    const picked = [...tracks.values()].find((track) => wanted && normalizeLanguageCode(track.language) === wanted) || tracks.values().next().value
    picked.select = true
  }
  return tracks
}

/**
 * The text of a subtitle file on a server; empty when it cannot be read or is too large to be one.
 * @param {SideFile} sub
 * @param {(url: string, opts: any) => Promise<any>} requestFn the app's own way to a media server, for one the page may not ask itself
 * @returns {Promise<string>}
 */
export async function readServerSubtitle (sub, requestFn) {
  try {
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(READ_TIMEOUT_MS) } : {}
    const res = await fetch(sub.url, { ...(sub.headers ? { headers: sub.headers } : {}), ...signal })
    return res.ok ? await cappedText(res) : ''
  } catch {
    // The page may not send a sign-in to another server (Plex, WebDAV, a web folder). Asked for as bytes, so that older encodings are read right.
    const res = await requestFn(sub.url, { method: 'GET', headers: sub.headers || {}, timeoutMs: READ_TIMEOUT_MS, wantBytes: true, bytes: true }).catch(() => null)
    if (!res?.ok) return ''
    const base64 = res.bytesBase64 || res.base64 || res.bodyBase64 || ''
    if (base64 && base64.length <= Math.ceil(MAX_SUBTITLE_BYTES * 1.4)) return decodeSubtitleBytes(Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)))
    return typeof res.text === 'string' && res.text.length <= MAX_SUBTITLE_BYTES ? res.text : ''
  }
}

/** A response's text, read no further than a subtitle file can be long. @param {Response} res */
async function cappedText (res) {
  if (Number(res.headers?.get?.('content-length') || 0) > MAX_SUBTITLE_BYTES) return ''
  if (!res.body?.getReader) {
    const text = typeof res.arrayBuffer === 'function' ? decodeSubtitleBytes(await res.arrayBuffer()) : await res.text()
    return text.length > MAX_SUBTITLE_BYTES ? '' : text
  }
  const reader = res.body.getReader()
  const chunks = []
  let total = 0
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      if (!part.value?.byteLength) continue
      total += part.value.byteLength
      if (total > MAX_SUBTITLE_BYTES) {
        await reader.cancel().catch(() => {})
        return ''
      }
      chunks.push(part.value)
    }
  } finally {
    try { reader.releaseLock() } catch {}
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return decodeSubtitleBytes(bytes)
}
