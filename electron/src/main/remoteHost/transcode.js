import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'

const MODULE_DIR = typeof __dirname !== 'undefined'
  ? __dirname
  : path.dirname(fileURLToPath(import.meta.url))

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
const MISSING_RECHECK_MS = 60_000

let cachedFfmpegPath = ''
let lastFfmpegCheckAt = 0
let cachedHwEncoder = null
let hwProbePromise = null
const activeProcs = new Set()

/**
 * Detect a usable `ffmpeg` binary on the host (env override, PATH, or common Windows paths).
 * Never permanently caches a missing binary so installing ffmpeg later takes effect without restart.
 * @param {{ force?: boolean }} [opts]
 * @returns {string}
 */
export function detectFfmpegPath ({ force = false } = {}) {
  if (!force && cachedFfmpegPath) return cachedFfmpegPath
  if (!force && lastFfmpegCheckAt && (Date.now() - lastFfmpegCheckAt) < MISSING_RECHECK_MS) {
    return ''
  }
  lastFfmpegCheckAt = Date.now()
  const binName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  const isPackagedElectron = Boolean(process.versions?.electron && !process.defaultApp && process.resourcesPath)
  const candidates = [
    process.env.FFMPEG_PATH,
    process.env.RI_FFMPEG_PATH,
    process.resourcesPath ? path.join(process.resourcesPath, 'ffmpeg', binName) : '',
    path.join(MODULE_DIR, '..', 'resources', 'ffmpeg', binName),
    path.join(MODULE_DIR, '..', '..', '..', 'resources', 'ffmpeg', binName),
    ...(!isPackagedElectron
      ? [
          path.join(process.cwd(), 'electron', 'resources', 'ffmpeg', binName),
          path.join(process.cwd(), 'resources', 'ffmpeg', binName),
          path.join(process.cwd(), 'electron', 'node_modules', 'ffmpeg-static', binName),
          path.join(process.cwd(), 'node_modules', 'ffmpeg-static', binName)
        ]
      : []),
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
 * Build deterministic `ffmpeg` arguments for progressive Matroska HTTP transcoding.
 * Outputs Matroska (`video/x-matroska`) so libmpv receives ALL embedded ASS/SRT subtitles,
 * attached fonts, and alternate audio tracks while transcoding video to 8-bit H.264 yuv420p.
 * @param {string} filePath
 * @param {'tv-compat' | '720p' | '480p'} quality
 * @param {number} [startSec=0]
 * @param {{ encoder?: string }} [opts]
 * @returns {string[] | null}
 */
export function buildFfmpegTranscodeArgs (filePath, quality, startSec = 0, { encoder = 'libx264' } = {}) {
  const profile = Object.hasOwn(TRANSCODE_PROFILES, quality) ? TRANSCODE_PROFILES[quality] : null
  if (!profile || !filePath) return null
  const rawStart = Number(startSec)
  const start = Number.isFinite(rawStart) && rawStart > 0 ? Math.min(rawStart, 86400) : 0
  const enc = ['h264_nvenc', 'h264_qsv', 'h264_amf', 'libx264'].includes(encoder) ? encoder : 'libx264'

  const args = ['-hide_banner', '-loglevel', 'error']
  if (start > 0) args.push('-ss', String(start))
  args.push('-protocol_whitelist', 'file', '-i', filePath)
  if (start > 0) args.push('-copyts')

  // Map primary video + ALL audio tracks + ALL embedded subtitle tracks + ALL attached fonts!
  args.push(
    '-map', '0:v:0',
    '-map', '0:a?',
    '-map', '0:s?',
    '-map', '0:t?',
    '-vf', `scale=-2:min(ih\\,${profile.height}),format=yuv420p`,
    '-c:v', enc
  )

  if (enc === 'h264_nvenc') {
    args.push('-preset', 'p4', '-rc', 'vbr', '-cq', profile.crf, '-maxrate', profile.maxrate, '-bufsize', profile.bufsize)
  } else if (enc === 'h264_qsv') {
    args.push('-preset', 'veryfast', '-global_quality', profile.crf, '-maxrate', profile.maxrate, '-bufsize', profile.bufsize)
  } else if (enc === 'h264_amf') {
    args.push('-quality', 'speed', '-rc', 'vbr_peak', '-qp_i', profile.crf, '-qp_p', profile.crf, '-maxrate', profile.maxrate, '-bufsize', profile.bufsize)
  } else {
    args.push('-preset', 'veryfast', '-crf', profile.crf, '-maxrate', profile.maxrate, '-bufsize', profile.bufsize)
  }

  args.push(
    '-c:a', 'aac',
    '-ac', '2',
    '-b:a', profile.audioBitrate,
    '-c:s', 'copy',
    '-c:t', 'copy',
    '-f', 'matroska',
    'pipe:1'
  )
  return args
}

/**
 * Stream a transcoded Matroska response directly from `ffmpeg` stdout to `res`,
 * enforcing concurrency limits and terminating `ffmpeg` immediately on client disconnect.
 */
export function streamTranscodedEpisode (req, res, filePath, { quality = '720p', startSec = 0, ffmpegPath = '', onDone = null } = {}) {
  const bin = ffmpegPath || detectFfmpegPath()
  if (!bin || !TRANSCODE_PROFILES[quality]) return false

  const encoder = getDetectedVideoEncoder()
  const args = buildFfmpegTranscodeArgs(filePath, quality, startSec, { encoder })
  if (!args) return false

  if (req.destroyed || res.destroyed || res.writableEnded) {
    try { onDone?.() } catch {}
    return true
  }

  res.writeHead(200, {
    'Content-Type': 'video/x-matroska',
    'Cache-Control': 'no-store',
    'X-Shiru-Transcode': quality,
    'X-Shiru-Encoder': encoder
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
}
