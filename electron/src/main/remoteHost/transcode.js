import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { stat, readFile, unlink, mkdir, rm, readdir } from 'node:fs/promises'
import { spawn, spawnSync } from 'node:child_process'

export const TRANSCODE_PROFILES = Object.freeze({
  'tv-compat': Object.freeze({
    height: 1080,
    maxrate: '8000k',
    bufsize: '16000k',
    crf: '20',
    audioBitrate: '192k'
  }),
  '720p': Object.freeze({
    height: 720,
    maxrate: '3500k',
    bufsize: '7000k',
    crf: '23',
    audioBitrate: '128k'
  }),
  '480p': Object.freeze({
    height: 480,
    maxrate: '1600k',
    bufsize: '3200k',
    crf: '24',
    audioBitrate: '96k'
  })
})

const MAX_CONCURRENT_TRANSCODES = 2
/**
 * About 2 s of film. A player that was left and opened again draws its picture from the last keyframe it still holds,
 * and cannot read this stream twice. In frames, because NVENC does not make keyframes of `-force_key_frames`.
 */
const KEYFRAME_EVERY_FRAMES = '48'
const MISSING_RECHECK_MS = 60_000

let cachedFfmpegPath = ''
let lastFfmpegCheckAt = 0
let cachedHwEncoder = null
let hwProbePromise = null
let managedFfmpegResolver = null
const activeProcs = new Set()

export function registerManagedFfmpegResolver (fn) {
  managedFfmpegResolver = typeof fn === 'function' ? fn : null
  clearFfmpegPathCache()
}

export function clearFfmpegPathCache () {
  cachedFfmpegPath = ''
  lastFfmpegCheckAt = 0
}

/**
 * Detect a usable media encoder binary on the host (managed Clip Maker add-on, env override, PATH, or common OS paths).
 * Never permanently caches a missing binary so enabling Clip Maker later takes effect without restart.
 * @param {{ force?: boolean }} [opts]
 * @returns {string}
 */
export function detectFfmpegPath ({ force = false } = {}) {
  if (!force && cachedFfmpegPath && (cachedFfmpegPath === 'ffmpeg' || fs.existsSync(cachedFfmpegPath))) return cachedFfmpegPath
  if (!force && !cachedFfmpegPath && lastFfmpegCheckAt && (Date.now() - lastFfmpegCheckAt) < MISSING_RECHECK_MS) {
    return ''
  }
  lastFfmpegCheckAt = Date.now()
  let managedPath = ''
  try {
    managedPath = typeof managedFfmpegResolver === 'function' ? String(managedFfmpegResolver() || '') : ''
  } catch {}
  const candidates = [
    managedPath,
    process.env.FFMPEG_PATH,
    process.env.RI_FFMPEG_PATH,
    'ffmpeg',
    ...(process.platform === 'win32'
      ? [
          'C:\\ffmpeg\\bin\\ffmpeg.exe',
          'C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe'
        ]
      : ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg'])
  ].filter(Boolean)

  for (const cand of candidates) {
    try {
      if (cand !== 'ffmpeg' && !fs.existsSync(cand)) continue
      const probe = spawnSync(cand, ['-version'], { stdio: 'ignore', timeout: 2000, windowsHide: true })
      if (probe.status === 0) {
        cachedFfmpegPath = cand
        // Warm up hardware encoder probe asynchronously without blocking main process.
        probeHardwareEncoder(cand).catch(() => {})
        return cand
      }
    } catch {}
  }
  cachedFfmpegPath = ''
  return ''
}

function testEncoderAsync (ffmpegBin, encoder) {
  return new Promise((resolve) => {
    let settled = false
    const finish = (ok) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(ok)
    }
    const proc = spawn(ffmpegBin, [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=black:s=128x128:d=0.05',
      '-frames:v', '1',
      '-pix_fmt', 'yuv420p',
      '-c:v', encoder,
      '-f', 'null', '-'
    ], { stdio: 'ignore', windowsHide: true })
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL') } catch {}
      finish(false)
    }, 3500)
    timer.unref?.()
    proc.on('error', () => finish(false))
    proc.on('close', (code) => finish(code === 0))
  })
}

/**
 * Asynchronously probe working GPU H.264 hardware encoders (NVENC -> QSV -> AMF) with safe libx264 fallback.
 * @param {string} [ffmpegBin]
 * @returns {Promise<'h264_nvenc' | 'h264_qsv' | 'h264_amf' | 'libx264'>}
 */
export function probeHardwareEncoder (ffmpegBin = '') {
  if (cachedHwEncoder) return Promise.resolve(cachedHwEncoder)
  if (hwProbePromise) return hwProbePromise
  const bin = ffmpegBin || cachedFfmpegPath
  if (!bin) return Promise.resolve('libx264')
  hwProbePromise = (async () => {
    for (const enc of ['h264_nvenc', 'h264_qsv', 'h264_amf']) {
      if (await testEncoderAsync(bin, enc)) {
        cachedHwEncoder = enc
        return enc
      }
    }
    cachedHwEncoder = 'libx264'
    return 'libx264'
  })().finally(() => {
    hwProbePromise = null
  })
  return hwProbePromise
}

export function getDetectedVideoEncoder () {
  return cachedHwEncoder || 'libx264'
}

/**
 * Build deterministic `ffmpeg` arguments for progressive HTTP transcoding.
 * - `format: 'matroska'` (default, for `libmpv`): outputs Matroska (`video/x-matroska`) with ALL
 *   embedded ASS/SRT subtitles, attached fonts, and alternate audio tracks.
 * - `format: 'mp4'` (for HTML5 `<video>` / LG webOS): outputs fragmented MP4 (`video/mp4`) with
 *   H.264 High@4.1 yuv420p video and one selected AAC stereo audio track (subtitles & fonts are
 *   served separately to JASSUB via `/embedded-sub/{i}` and `/attachment/{i}`).
 * @param {string} filePath
 * @param {'tv-compat' | '720p' | '480p'} quality
 * @param {number} [startSec=0]
 * @param {{ encoder?: string, format?: 'matroska' | 'mp4', audioTrack?: number }} [opts]
 * @returns {string[] | null}
 */
export function buildFfmpegTranscodeArgs (filePath, quality, startSec = 0, { encoder = 'libx264', format = 'matroska', audioTrack = 0 } = {}) {
  const profile = Object.hasOwn(TRANSCODE_PROFILES, quality) ? TRANSCODE_PROFILES[quality] : null
  if (!profile || !filePath) return null
  const rawStart = Number(startSec)
  const start = Number.isFinite(rawStart) && rawStart > 0 ? Math.min(rawStart, 86400) : 0
  const enc = ['h264_nvenc', 'h264_qsv', 'h264_amf', 'libx264'].includes(encoder) ? encoder : 'libx264'
  const outFormat = format === 'mp4' ? 'mp4' : 'matroska'
  const rawAudioIdx = Number(audioTrack)
  const audioIdx = Number.isInteger(rawAudioIdx) && rawAudioIdx >= 0 && rawAudioIdx < 64 ? rawAudioIdx : 0

  const args = ['-hide_banner', '-loglevel', 'error']
  if (start > 0) args.push('-ss', String(start))
  args.push('-protocol_whitelist', 'file', '-i', filePath)
  if (start > 0 && outFormat === 'matroska') args.push('-copyts')

  if (outFormat === 'mp4') {
    args.push(
      '-map', '0:v:0',
      '-map', `0:a:${audioIdx}?`,
      '-vf', `scale=-2:min(ih\\,${profile.height}),format=yuv420p`,
      '-c:v', enc,
      '-profile:v', 'high'
    )
  } else {
    // Map primary video + ALL audio tracks + ALL embedded subtitle tracks + ALL attached fonts!
    args.push(
      '-map', '0:v:0',
      '-map', '0:a?',
      '-map', '0:s?',
      '-map', '0:t?',
      '-vf', `scale=-2:min(ih\\,${profile.height}),format=yuv420p`,
      '-c:v', enc
    )
  }
  args.push('-g', KEYFRAME_EVERY_FRAMES)

  if (enc === 'h264_nvenc') {
    args.push('-preset', 'p4', '-rc', 'vbr', '-cq', profile.crf, '-maxrate', profile.maxrate, '-bufsize', profile.bufsize)
  } else if (enc === 'h264_qsv') {
    args.push('-preset', 'veryfast', '-global_quality', profile.crf, '-maxrate', profile.maxrate, '-bufsize', profile.bufsize)
  } else if (enc === 'h264_amf') {
    args.push('-quality', 'speed', '-rc', 'vbr_peak', '-qp_i', profile.crf, '-qp_p', profile.crf, '-maxrate', profile.maxrate, '-bufsize', profile.bufsize)
  } else {
    args.push('-preset', 'veryfast', '-crf', profile.crf, '-maxrate', profile.maxrate, '-bufsize', profile.bufsize)
  }

  if (outFormat === 'mp4') {
    args.push(
      '-c:a', 'aac',
      '-ac', '2',
      '-b:a', profile.audioBitrate,
      '-sn',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
      '-f', 'mp4',
      'pipe:1'
    )
  } else {
    args.push(
      '-c:a', 'aac',
      '-ac', '2',
      '-b:a', profile.audioBitrate,
      '-c:s', 'copy',
      '-c:t', 'copy',
      '-f', 'matroska',
      'pipe:1'
    )
  }
  return args
}

/**
 * Stream a transcoded Matroska or fragmented-MP4 response directly from `ffmpeg` stdout to `res`,
 * enforcing concurrency limits and terminating `ffmpeg` immediately on client disconnect.
 */
export function streamTranscodedEpisode (req, res, filePath, { quality = '720p', startSec = 0, format = 'matroska', audioTrack = 0, ffmpegPath = '', onDone = null } = {}) {
  const bin = ffmpegPath || detectFfmpegPath()
  if (!bin || !TRANSCODE_PROFILES[quality]) return false

  const outFormat = format === 'mp4' ? 'mp4' : 'matroska'
  const encoder = getDetectedVideoEncoder()
  const args = buildFfmpegTranscodeArgs(filePath, quality, startSec, { encoder, format: outFormat, audioTrack })
  if (!args) return false

  if (req.destroyed || res.destroyed || res.writableEnded) {
    try { onDone?.() } catch {}
    return true
  }

  res.writeHead(200, {
    'Content-Type': outFormat === 'mp4' ? 'video/mp4' : 'video/x-matroska',
    'Cache-Control': 'no-store',
    'X-Shiro-Transcode': quality,
    'X-Shiro-Format': outFormat,
    'X-Shiro-Encoder': encoder
  })
  if (req.method === 'HEAD') {
    res.end()
    try { onDone?.() } catch {}
    return true
  }

  // Evict oldest active transcode only when we are actually spawning a new ffmpeg process.
  while (activeProcs.size >= MAX_CONCURRENT_TRANSCODES) {
    const oldest = activeProcs.values().next().value
    if (!oldest) break
    activeProcs.delete(oldest)
    try { oldest.kill('SIGKILL') } catch {}
  }

  if (req.destroyed || res.destroyed || res.writableEnded) {
    try { onDone?.() } catch {}
    return true
  }

  const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
  activeProcs.add(proc)
  let notifiedDone = false
  const finish = () => {
    activeProcs.delete(proc)
    if (!notifiedDone) {
      notifiedDone = true
      try { onDone?.() } catch {}
    }
  }
  const killChild = () => {
    finish()
    try {
      if (!proc.killed) proc.kill('SIGKILL')
    } catch {}
  }
  req.on('close', killChild)
  res.on('close', killChild)
  proc.on('close', finish)
  proc.on('error', () => {
    killChild()
    try { res.end() } catch {}
  })
  proc.stdout.pipe(res)
  return true
}

export function killAllTranscodes () {
  for (const proc of [...activeProcs]) {
    activeProcs.delete(proc)
    try {
      if (!proc.killed) proc.kill('SIGKILL')
    } catch {}
  }
  destroyAllHlsSessions()
}

const MAX_CONCURRENT_HLS_SESSIONS = 2
const HLS_SESSION_IDLE_MS = 180_000
const HLS_SEGMENT_NAME_RX = /^seg_\d{5}\.ts$/
const HLS_SESSION_ID_RX = /^[a-f0-9]{16,32}$/i

/** @type {Map<string, { sessionId: string, key: string, episodeId: string, dir: string, playlistPath: string, filePath: string, quality: string, startSec: number, audioTrack: number, encoder: string, proc: any, exited: boolean, exitCode: number | null, lastAccessAt: number, onDone: (() => void) | null }>} */
const hlsSessionsById = new Map()
/** @type {Map<string, string>} */
const hlsSessionIdByKey = new Map()
/** @type {Map<string, Promise<any>>} */
const hlsInFlightByKey = new Map()
let hlsReaperTimer = null

function removeDirWithRetry (dir, attempt = 0) {
  rm(dir, { recursive: true, force: true }).catch(() => {
    if (attempt < 4) {
      const t = setTimeout(() => removeDirWithRetry(dir, attempt + 1), 250 * (attempt + 1))
      t.unref?.()
    }
  })
}

function destroyHlsSession (session) {
  if (!session) return
  hlsSessionsById.delete(session.sessionId)
  if (hlsSessionIdByKey.get(session.key) === session.sessionId) {
    hlsSessionIdByKey.delete(session.key)
  }
  const cleanupDir = () => removeDirWithRetry(session.dir, 0)
  if (session.proc && !session.exited) {
    session.proc.once('close', cleanupDir)
    try {
      if (!session.proc.killed) session.proc.kill('SIGKILL')
    } catch {
      cleanupDir()
    }
  } else {
    cleanupDir()
  }
  if (session.onDone) {
    const done = session.onDone
    session.onDone = null
    try { done() } catch {}
  }
}

export function stopHlsSession (sessionId, expectedEpisodeId = '') {
  const sid = String(sessionId || '').trim()
  if (!HLS_SESSION_ID_RX.test(sid)) return false
  const session = hlsSessionsById.get(sid)
  if (!session) return false
  if (expectedEpisodeId && session.episodeId && session.episodeId !== expectedEpisodeId) return false
  destroyHlsSession(session)
  return true
}

export async function cleanupOrphanHlsDirs () {
  try {
    const tmp = os.tmpdir()
    const entries = await readdir(tmp, { withFileTypes: true })
    const activeDirs = new Set([...hlsSessionsById.values()].map((s) => path.basename(s.dir)))
    for (const ent of entries) {
      if (!ent.isDirectory() || !ent.name.startsWith('shiro-hls-')) continue
      if (activeDirs.has(ent.name)) continue
      removeDirWithRetry(path.join(tmp, ent.name), 0)
    }
  } catch {}
}

export function destroyAllHlsSessions () {
  if (hlsReaperTimer) {
    clearInterval(hlsReaperTimer)
    hlsReaperTimer = null
  }
  for (const session of [...hlsSessionsById.values()]) {
    destroyHlsSession(session)
  }
}

function ensureHlsReaper () {
  if (hlsReaperTimer) return
  hlsReaperTimer = setInterval(() => {
    const now = Date.now()
    for (const session of [...hlsSessionsById.values()]) {
      if (now - session.lastAccessAt > HLS_SESSION_IDLE_MS) {
        destroyHlsSession(session)
      }
    }
    if (hlsSessionsById.size === 0 && hlsReaperTimer) {
      clearInterval(hlsReaperTimer)
      hlsReaperTimer = null
    }
  }, 30_000)
  hlsReaperTimer.unref?.()
}

/**
 * Build deterministic `ffmpeg` arguments for MPEG-TS HLS transcoding (`index.m3u8` + `seg_%05d.ts`).
 * Uses `independent_segments+temp_file` for atomic playlist updates on Windows/macOS/Linux.
 */
export function buildFfmpegHlsArgs (filePath, quality, startSec = 0, {
  encoder = 'libx264',
  audioTrack = 0,
  segmentDuration = 4,
  playlistPath = '',
  segmentPattern = ''
} = {}) {
  const profile = Object.hasOwn(TRANSCODE_PROFILES, quality) ? TRANSCODE_PROFILES[quality] : null
  if (!profile || !filePath || !playlistPath || !segmentPattern) return null
  const rawStart = Number(startSec)
  const start = Number.isFinite(rawStart) && rawStart > 0 ? Math.min(rawStart, 86400) : 0
  const enc = ['h264_nvenc', 'h264_qsv', 'h264_amf', 'libx264'].includes(encoder) ? encoder : 'libx264'
  const rawAudioIdx = Number(audioTrack)
  const audioIdx = Number.isInteger(rawAudioIdx) && rawAudioIdx >= 0 && rawAudioIdx < 64 ? rawAudioIdx : 0
  const segDur = Math.max(2, Math.min(10, Math.round(Number(segmentDuration) || 4)))

  const args = ['-hide_banner', '-loglevel', 'error']
  if (start > 0) args.push('-ss', String(start))
  args.push('-protocol_whitelist', 'file', '-i', filePath)

  args.push(
    '-map', '0:v:0',
    '-map', `0:a:${audioIdx}?`,
    '-vf', `scale=-2:min(ih\\,${profile.height}),format=yuv420p`,
    '-c:v', enc,
    '-profile:v', 'high',
    '-level:v', '4.1',
    '-force_key_frames', `expr:gte(t,n_forced*${segDur})`
  )

  if (enc === 'h264_nvenc') {
    args.push('-preset', 'p4', '-rc', 'vbr', '-cq', profile.crf, '-maxrate', profile.maxrate, '-bufsize', profile.bufsize)
  } else if (enc === 'h264_qsv') {
    args.push('-preset', 'veryfast', '-global_quality', profile.crf, '-maxrate', profile.maxrate, '-bufsize', profile.bufsize)
  } else if (enc === 'h264_amf') {
    args.push('-quality', 'speed', '-rc', 'vbr_peak', '-qp_i', profile.crf, '-qp_p', profile.crf, '-maxrate', profile.maxrate, '-bufsize', profile.bufsize)
  } else {
    args.push('-preset', 'veryfast', '-crf', profile.crf, '-sc_threshold', '0', '-maxrate', profile.maxrate, '-bufsize', profile.bufsize)
  }

  args.push(
    '-c:a', 'aac',
    '-ac', '2',
    '-b:a', profile.audioBitrate,
    '-sn',
    '-f', 'hls',
    '-hls_time', String(segDur),
    '-hls_list_size', '0',
    '-hls_playlist_type', 'event',
    '-hls_segment_type', 'mpegts',
    '-hls_flags', 'independent_segments+temp_file',
    '-hls_segment_filename', segmentPattern,
    playlistPath
  )
  return args
}

/**
 * Rewrite segment lines in an HLS playlist so every `.ts` request carries `?session=` and `?token=`,
 * enabling both `hls.js` and native webOS `<video src="...index.m3u8">` playback with auth.
 */
export function rewriteHlsPlaylist (rawM3u8, { sessionId = '', token = '' } = {}) {
  const qs = new URLSearchParams()
  if (sessionId) qs.set('session', String(sessionId))
  if (token) qs.set('token', String(token))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return String(rawM3u8 || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) return line
      if (HLS_SEGMENT_NAME_RX.test(trimmed)) return `${trimmed}${suffix}`
      return line
    })
    .join('\n')
}

async function waitForHlsPlaylistReady (session, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!hlsSessionsById.has(session.sessionId)) return null
    try {
      const txt = await readFile(session.playlistPath, 'utf8')
      if (/seg_\d{5}\.ts/.test(txt)) return txt
    } catch {}
    if (session.exited) {
      try {
        const txt = await readFile(session.playlistPath, 'utf8')
        if (/seg_\d{5}\.ts/.test(txt)) return txt
      } catch {}
      return null
    }
    await new Promise((r) => setTimeout(r, 120))
  }
  return null
}

async function spawnHlsAttempt ({ bin, filePath, episodeId, key, quality, cleanStart, cleanAudio, encoder, onDone }) {
  while (hlsSessionsById.size >= MAX_CONCURRENT_HLS_SESSIONS) {
    let oldest = null
    for (const s of hlsSessionsById.values()) {
      if (!oldest || s.lastAccessAt < oldest.lastAccessAt) oldest = s
    }
    if (!oldest) break
    destroyHlsSession(oldest)
  }

  const sessionId = crypto.randomBytes(10).toString('hex')
  const dir = path.join(os.tmpdir(), `shiro-hls-${sessionId}`)
  await mkdir(dir, { recursive: true })
  const playlistPath = path.join(dir, 'index.m3u8')
  const segmentPattern = path.join(dir, 'seg_%05d.ts')
  const args = buildFfmpegHlsArgs(filePath, quality, cleanStart, {
    encoder,
    audioTrack: cleanAudio,
    segmentDuration: 4,
    playlistPath,
    segmentPattern
  })
  if (!args) {
    removeDirWithRetry(dir, 0)
    return null
  }

  const proc = spawn(bin, args, { stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true })
  const session = {
    sessionId,
    key,
    episodeId: String(episodeId || ''),
    dir,
    playlistPath,
    filePath,
    quality,
    startSec: cleanStart,
    audioTrack: cleanAudio,
    encoder,
    proc,
    exited: false,
    exitCode: null,
    lastAccessAt: Date.now(),
    onDone: typeof onDone === 'function' ? onDone : null
  }
  hlsSessionsById.set(sessionId, session)
  hlsSessionIdByKey.set(key, sessionId)
  ensureHlsReaper()

  proc.on('close', (code) => {
    session.exited = true
    session.exitCode = code
  })
  proc.on('error', () => {
    session.exited = true
    session.exitCode = -1
  })

  const playlist = await waitForHlsPlaylistReady(session, 15_000)
  if (!playlist) {
    destroyHlsSession(session)
    return null
  }
  return { session, playlist }
}

/**
 * Ensure an active FFmpeg HLS transcoding session exists for `(filePath, quality, audioTrack, startSec)`
 * and return its ready playlist text + session metadata.
 * Deduplicates concurrent in-flight spawns and falls back to `libx264` if a hardware GPU encoder fails.
 */
export async function ensureHlsSession (filePath, { episodeId = '', quality = 'tv-compat', startSec = 0, audioTrack = 0, ffmpegPath = '', onDone = null } = {}) {
  const bin = ffmpegPath || detectFfmpegPath()
  if (!bin || !TRANSCODE_PROFILES[quality] || !filePath) return null
  const st = await stat(filePath).catch(() => null)
  if (!st || !st.isFile()) return null

  const cleanStart = Number.isFinite(Number(startSec)) && Number(startSec) > 0 ? Math.min(Math.floor(Number(startSec)), 86400) : 0
  const cleanAudio = Number.isInteger(Number(audioTrack)) && Number(audioTrack) >= 0 && Number(audioTrack) < 64 ? Number(audioTrack) : 0
  const key = `${filePath}|${st.size}|${Math.floor(st.mtimeMs)}|${quality}|${cleanAudio}|${cleanStart}`

  const existingId = hlsSessionIdByKey.get(key)
  if (existingId) {
    const existing = hlsSessionsById.get(existingId)
    if (existing) {
      existing.lastAccessAt = Date.now()
      const playlist = await waitForHlsPlaylistReady(existing, 12_000)
      if (playlist) {
        if (onDone) {
          try { onDone() } catch {}
        }
        return { session: existing, playlist }
      }
      destroyHlsSession(existing)
    }
  }

  // Deduplicate concurrent manifest fetches for the exact same session key
  if (hlsInFlightByKey.has(key)) {
    const res = await hlsInFlightByKey.get(key)
    if (res && onDone) {
      try { onDone() } catch {}
    }
    return res
  }

  const work = (async () => {
    const primaryEnc = getDetectedVideoEncoder()
    let attempt = await spawnHlsAttempt({ bin, filePath, episodeId, key, quality, cleanStart, cleanAudio, encoder: primaryEnc, onDone })
    if (!attempt && primaryEnc !== 'libx264') {
      // Automatic software fallback when a GPU hardware encoder fails on 10-bit/unusual anime streams
      attempt = await spawnHlsAttempt({ bin, filePath, episodeId, key, quality, cleanStart, cleanAudio, encoder: 'libx264', onDone })
    }
    return attempt
  })().finally(() => {
    hlsInFlightByKey.delete(key)
  })

  hlsInFlightByKey.set(key, work)
  return work
}

/**
 * Resolve a validated HLS `.ts` segment file path from an active session (blocks path traversal
 * and verifies episode binding when provided).
 */
export function resolveHlsSegmentPath (sessionId, segmentName, expectedEpisodeId = '') {
  const sid = String(sessionId || '').trim()
  const name = String(segmentName || '').trim()
  if (!HLS_SESSION_ID_RX.test(sid) || !HLS_SEGMENT_NAME_RX.test(name)) return null
  const session = hlsSessionsById.get(sid)
  if (!session) return null
  if (expectedEpisodeId && session.episodeId && session.episodeId !== expectedEpisodeId) return null
  session.lastAccessAt = Date.now()
  return { session, filePath: path.join(session.dir, name) }
}

const TEXT_SUB_CODECS = new Set(['ass', 'ssa', 'subrip', 'srt', 'webvtt', 'mov_text', 'text', 'utf8'])
const FONT_EXT_RX = /\.(?:ttf|otf|ttc|woff|woff2)$/i
const FONT_MIME_RX = /font|truetype|opentype/i
const MAX_PROBE_CACHE = 64
const MAX_SUB_CACHE = 16
const MAX_SUB_BYTES = 16 * 1024 * 1024
const MAX_ATTACHMENT_CACHE = 32
const MAX_ATTACHMENT_BYTES = 16 * 1024 * 1024

const probeCache = new Map()
const subtitleCache = new Map()
const attachmentCache = new Map()

function lruGet (map, key) {
  if (!map.has(key)) return undefined
  const val = map.get(key)
  map.delete(key)
  map.set(key, val)
  return val
}

function lruSet (map, key, value, maxEntries) {
  if (map.has(key)) map.delete(key)
  map.set(key, value)
  while (map.size > maxEntries) {
    const oldest = map.keys().next().value
    map.delete(oldest)
  }
}

async function fileCacheKey (filePath) {
  try {
    const st = await stat(filePath)
    return `${filePath}|${st.mtimeMs}|${st.size}`
  } catch {
    return filePath
  }
}

/**
 * Resolve a usable `ffprobe` binary (sibling of `ffmpeg`, env override, or PATH).
 * @param {string} [ffmpegBin]
 * @returns {string}
 */
export function detectFfprobePath (ffmpegBin = '') {
  const candidates = []
  const resolvedFfmpeg = ffmpegBin || detectFfmpegPath()
  if (resolvedFfmpeg && resolvedFfmpeg !== 'ffmpeg') {
    const dir = path.dirname(resolvedFfmpeg)
    const ext = path.extname(resolvedFfmpeg)
    candidates.push(path.join(dir, `ffprobe${ext}`))
  }
  if (process.env.FFPROBE_PATH) candidates.push(process.env.FFPROBE_PATH)
  candidates.push('ffprobe')
  if (process.platform === 'win32') {
    candidates.push('C:\\ffmpeg\\bin\\ffprobe.exe', 'C:\\ProgramData\\chocolatey\\bin\\ffprobe.exe')
  } else {
    candidates.push('/usr/bin/ffprobe', '/usr/local/bin/ffprobe', '/opt/homebrew/bin/ffprobe')
  }
  for (const cand of candidates) {
    try {
      if (cand !== 'ffprobe' && !fs.existsSync(cand)) continue
      const probe = spawnSync(cand, ['-version'], { stdio: 'ignore', timeout: 2000, windowsHide: true })
      if (probe.status === 0) return cand
    } catch {}
  }
  return ''
}

function runSpawnCapture (bin, args, { timeoutMs = 15_000, maxBytes = MAX_SUB_BYTES } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const chunks = []
    let total = 0
    let stderr = ''
    let settled = false
    const done = (err, buf) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (err) reject(err)
      else resolve(buf)
    }
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL') } catch {}
      done(new Error('ffmpeg/ffprobe timed out'))
    }, timeoutMs)
    timer.unref?.()
    proc.stdout.on('data', (chunk) => {
      total += chunk.length
      if (total > maxBytes) {
        try { proc.kill('SIGKILL') } catch {}
        done(new Error('Output exceeded safety size limit'))
        return
      }
      chunks.push(chunk)
    })
    proc.stderr.on('data', (chunk) => {
      if (stderr.length < 2048) stderr += chunk.toString('utf8')
    })
    proc.on('error', (err) => done(err))
    proc.on('close', (code) => {
      if (code === 0) done(null, Buffer.concat(chunks, total))
      else done(new Error(stderr.trim() || `Process exited with code ${code}`))
    })
  })
}

/**
 * Normalize raw `ffprobe` JSON output into Shiro's HTML5/webOS media descriptor.
 * Pure helper exported for unit tests.
 * @param {any} raw
 */
export function normalizeFfprobePayload (raw) {
  const streams = Array.isArray(raw?.streams) ? raw.streams : []
  const rawChapters = Array.isArray(raw?.chapters) ? raw.chapters : []
  const duration = Number(raw?.format?.duration)
  const video = []
  const audio = []
  const subtitles = []
  const fonts = []

  let audioIndex = 0
  let subIndex = 0
  for (const s of streams) {
    if (!s || typeof s !== 'object') continue
    const codecType = String(s.codec_type || '').toLowerCase()
    const codec = String(s.codec_name || '').toLowerCase()
    const tags = s.tags && typeof s.tags === 'object' ? s.tags : {}
    const disp = s.disposition && typeof s.disposition === 'object' ? s.disposition : {}
    const lang = String(tags.language || tags.LANGUAGE || '').trim()
    const title = String(tags.title || tags.TITLE || '').trim()
    const isDefault = Number(disp.default) === 1
    const isForced = Number(disp.forced) === 1

    if (codecType === 'video' && Number(disp.attached_pic) !== 1) {
      video.push({
        id: video.length + 1,
        index: Number(s.index) || 0,
        codec,
        width: Number(s.width) || 0,
        height: Number(s.height) || 0,
        pixFmt: String(s.pix_fmt || ''),
        title,
        lang,
        isDefault
      })
    } else if (codecType === 'audio') {
      audio.push({
        id: audioIndex + 1,
        index: Number(s.index) || 0,
        audioIndex,
        codec,
        channels: Number(s.channels) || 2,
        title,
        lang,
        isDefault
      })
      audioIndex++
    } else if (codecType === 'subtitle') {
      subtitles.push({
        id: subIndex + 1,
        index: Number(s.index) || 0,
        subIndex,
        codec,
        title,
        lang,
        isDefault,
        isForced,
        isText: TEXT_SUB_CODECS.has(codec)
      })
      subIndex++
    } else if (codecType === 'attachment') {
      const filename = String(tags.filename || tags.FILENAME || '').trim()
      const mimetype = String(tags.mimetype || tags.MIMETYPE || '').trim()
      if (FONT_EXT_RX.test(filename) || FONT_MIME_RX.test(mimetype)) {
        fonts.push({
          index: Number(s.index) || 0,
          filename: filename || `font-${s.index}.ttf`,
          mimetype: mimetype || 'application/octet-stream'
        })
      }
    }
  }

  const chapters = rawChapters.map((c, idx) => {
    const startSec = Number(c?.start_time)
    const endSec = Number(c?.end_time)
    const text = String(c?.tags?.title || c?.tags?.TITLE || `Chapter ${idx + 1}`).trim()
    return {
      start: Number.isFinite(startSec) ? Math.max(0, Math.round(startSec * 1000)) : 0,
      end: Number.isFinite(endSec) ? Math.max(0, Math.round(endSec * 1000)) : 0,
      text
    }
  }).filter((c) => c.end >= c.start)

  return {
    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
    container: String(raw?.format?.format_name || ''),
    video,
    audio,
    subtitles,
    fonts,
    chapters
  }
}

/**
 * Probe an episode file's embedded video/audio/subtitle/font streams and chapters via `ffprobe`.
 */
export async function probeEpisodeMedia (filePath, { ffmpegPath = '', ffprobePath = '' } = {}) {
  if (!filePath) return null
  const probeBin = ffprobePath || detectFfprobePath(ffmpegPath)
  if (!probeBin) return null
  const key = await fileCacheKey(filePath)
  const cached = lruGet(probeCache, key)
  if (cached) return cached

  const buf = await runSpawnCapture(probeBin, [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    '-show_chapters',
    '-protocol_whitelist', 'file',
    filePath
  ], { timeoutMs: 10_000, maxBytes: 4 * 1024 * 1024 })
  const parsed = JSON.parse(buf.toString('utf8'))
  const normalized = normalizeFfprobePayload(parsed)
  lruSet(probeCache, key, normalized, MAX_PROBE_CACHE)
  return normalized
}

/**
 * Extract an embedded text subtitle track (`0:s:<subIndex>`) from an MKV/MP4 as ASS or WebVTT.
 */
export async function extractEmbeddedSubtitle (filePath, subIndex, { ffmpegPath = '', format = 'ass' } = {}) {
  const idx = Number(subIndex)
  if (!filePath || !Number.isInteger(idx) || idx < 0 || idx >= 128) return null
  const bin = ffmpegPath || detectFfmpegPath()
  if (!bin) return null
  const outFmt = format === 'vtt' || format === 'webvtt' ? 'webvtt' : 'ass'
  const key = `${await fileCacheKey(filePath)}|sub:${idx}|${outFmt}`
  const cached = lruGet(subtitleCache, key)
  if (cached !== undefined) return cached

  const buf = await runSpawnCapture(bin, [
    '-hide_banner', '-loglevel', 'error',
    '-protocol_whitelist', 'file',
    '-i', filePath,
    '-map', `0:s:${idx}`,
    '-f', outFmt,
    'pipe:1'
  ], { timeoutMs: 20_000, maxBytes: MAX_SUB_BYTES })
  const text = buf.toString('utf8')
  lruSet(subtitleCache, key, text, MAX_SUB_CACHE)
  return text
}

/**
 * Extract an embedded font attachment stream (`-dump_attachment:<streamIndex>`) from an MKV.
 */
export async function extractEmbeddedAttachment (filePath, streamIndex, { ffmpegPath = '' } = {}) {
  const idx = Number(streamIndex)
  if (!filePath || !Number.isInteger(idx) || idx < 0 || idx >= 512) return null
  const bin = ffmpegPath || detectFfmpegPath()
  if (!bin) return null
  const key = `${await fileCacheKey(filePath)}|att:${idx}`
  const cached = lruGet(attachmentCache, key)
  if (cached) return cached

  const tmpFile = path.join(os.tmpdir(), `shiro-font-${crypto.randomBytes(8).toString('hex')}.bin`)
  try {
    // ffmpeg returns non-zero when no output file is specified even though `-dump_attachment` succeeded.
    await new Promise((resolve) => {
      const proc = spawn(bin, [
        '-hide_banner', '-loglevel', 'error',
        '-y',
        `-dump_attachment:${idx}`, tmpFile,
        '-protocol_whitelist', 'file',
        '-i', filePath
      ], { stdio: 'ignore', windowsHide: true })
      const timer = setTimeout(() => {
        try { proc.kill('SIGKILL') } catch {}
        resolve()
      }, 15_000)
      timer.unref?.()
      proc.on('close', () => { clearTimeout(timer); resolve() })
      proc.on('error', () => { clearTimeout(timer); resolve() })
    })
    const st = await stat(tmpFile).catch(() => null)
    if (!st || !st.isFile() || st.size <= 0 || st.size > MAX_ATTACHMENT_BYTES) return null
    const buf = await readFile(tmpFile)
    lruSet(attachmentCache, key, buf, MAX_ATTACHMENT_CACHE)
    return buf
  } finally {
    unlink(tmpFile).catch(() => {})
  }
}
