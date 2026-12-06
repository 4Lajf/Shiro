import fs from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'

export const TRANSCODE_PROFILES = Object.freeze({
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

let cachedFfmpegPath = null
let ffmpegChecked = false

/**
 * Detect a usable `ffmpeg` binary on the host (env override, PATH, or common Windows paths).
 * @param {{ force?: boolean }} [opts]
 * @returns {string}
 */
export function detectFfmpegPath ({ force = false } = {}) {
  if (ffmpegChecked && !force) return cachedFfmpegPath || ''
  ffmpegChecked = true
  const candidates = [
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
      const probe = spawnSync(cand, ['-version'], { stdio: 'ignore', timeout: 2500 })
      if (probe.status === 0) {
        cachedFfmpegPath = cand
        return cand
      }
    } catch {}
  }
  cachedFfmpegPath = ''
  return ''
}

/**
 * Build deterministic `ffmpeg` arguments for fragmented MP4 progressive HTTP transcoding.
 * @param {string} filePath
 * @param {'720p' | '480p'} quality
 * @param {number} [startSec=0]
 * @returns {string[] | null}
 */
export function buildFfmpegTranscodeArgs (filePath, quality, startSec = 0) {
  const profile = TRANSCODE_PROFILES[quality]
  if (!profile || !filePath) return null
  const start = Math.max(0, Number(startSec) || 0)
  const args = ['-hide_banner', '-loglevel', 'error']
  if (start > 0) args.push('-ss', String(start))
  args.push(
    '-i', filePath,
    '-map', '0:v:0',
    '-map', '0:a:0?',
    '-vf', `scale=-2:min(ih\\,${profile.height}),format=yuv420p`,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', profile.crf,
    '-maxrate', profile.maxrate,
    '-bufsize', profile.bufsize,
    '-c:a', 'aac',
    '-ac', '2',
    '-b:a', profile.audioBitrate,
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
    '-f', 'mp4',
    'pipe:1'
  )
  return args
}

/**
 * Stream a transcoded fragmented-MP4 response directly from `ffmpeg` stdout to `res`,
 * guaranteeing `ffmpeg` is terminated immediately if the client disconnects.
 */
export function streamTranscodedEpisode (req, res, filePath, { quality = '720p', startSec = 0, ffmpegPath = '' } = {}) {
  const bin = ffmpegPath || detectFfmpegPath()
  const args = buildFfmpegTranscodeArgs(filePath, quality, startSec)
  if (!bin || !args) return false

  res.writeHead(200, {
    'Content-Type': 'video/mp4',
    'Cache-Control': 'no-store',
    'X-Shiru-Transcode': quality
  })
  if (req.method === 'HEAD') {
    res.end()
    return true
  }

  const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'ignore'] })
  const killChild = () => {
    try {
      if (!proc.killed) proc.kill('SIGKILL')
    } catch {}
  }
  req.on('close', killChild)
  res.on('close', killChild)
  proc.on('error', () => {
    killChild()
    try { res.end() } catch {}
  })
  proc.stdout.pipe(res)
  return true
}
