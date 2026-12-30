/**
 * Built-in Anime Clip & GIF Recorder (PC Electron only), powered by bundled `ffmpeg`.
 * Exports MP4, WebM, or high-quality 2-pass palette Animated GIF clips with optional
 * subtitle burn-in (defaulting to MP4 clips WITH subtitles).
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { detectFfmpegPath } from '../remoteHost/transcode.js'

const MAX_CLIP_DURATION_SEC = 180
const MAX_GIF_DURATION_SEC = 30

/**
 * Escape a file path for use inside an ffmpeg `subtitles='...'` / `ass='...'` filtergraph expression.
 * Handles Windows drive colons (`C:\`) and single quotes/brackets safely.
 * @param {string} filePath
 * @returns {string}
 */
export function escapeFfmpegFilterPath (filePath) {
  return String(filePath || '')
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
}

export function sanitizeClipFilename (rawName = '', format = 'mp4') {
  const ext = ['mp4', 'webm', 'gif'].includes(String(format).toLowerCase()) ? String(format).toLowerCase() : 'mp4'
  const base = path.basename(String(rawName || '')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim()
  const stem = base.replace(/\.(mp4|webm|gif|mkv)$/i, '').slice(0, 110) || `Shiro-Clip-${new Date().toISOString().replace(/[:.]/g, '-')}`
  return `${stem}.${ext}`
}

/**
 * Build deterministic `ffmpeg` CLI arguments for MP4, WebM, or palette-optimized Animated GIF export.
 *
 * When `includeSubs` is true and a subtitle source is available (`externalSubPath` or embedded `videoPath`
 * with `subStreamIndex`), ffmpeg burns subtitles accurately at the clipped timestamp using `-copyts` /
 * `-ss` placement so ASS/SRT timestamps stay synced with the source video!
 *
 * @param {{
 *   videoPath: string,
 *   startSec: number,
 *   endSec: number,
 *   format?: 'mp4' | 'webm' | 'gif',
 *   includeSubs?: boolean,
 *   externalSubPath?: string,
 *   subStreamIndex?: number,
 *   gifFps?: number,
 *   gifWidth?: number,
 *   outputPath: string
 * }} opts
 * @returns {string[]}
 */
export function buildClipExportArgs ({
  videoPath,
  startSec = 0,
  endSec = 10,
  format = 'mp4',
  includeSubs = true,
  externalSubPath = '',
  subStreamIndex = 0,
  gifFps = 15,
  gifWidth = 640,
  outputPath
}) {
  const fmt = ['mp4', 'webm', 'gif'].includes(String(format).toLowerCase()) ? String(format).toLowerCase() : 'mp4'
  const start = Math.max(0, Number(startSec) || 0)
  const rawDur = Math.max(0.2, (Number(endSec) || 0) - start)
  const duration = Math.min(fmt === 'gif' ? MAX_GIF_DURATION_SEC : MAX_CLIP_DURATION_SEC, rawDur)
  const useSubs = includeSubs !== false
  const subSource = externalSubPath ? String(externalSubPath) : (useSubs ? String(videoPath) : '')
  const subIdx = Math.max(0, Math.floor(Number(subStreamIndex) || 0))

  const subFilter = useSubs && subSource
    ? (externalSubPath
        ? `subtitles='${escapeFfmpegFilterPath(externalSubPath)}'`
        : `subtitles='${escapeFfmpegFilterPath(videoPath)}':si=${subIdx}`)
    : ''

  const args = ['-hide_banner', '-loglevel', 'error', '-y']

  if (useSubs && subFilter) {
    // Place -ss before -i with -copyts so ffmpeg seeks fast while keeping original timestamps for subtitle burn-in.
    args.push('-ss', start.toFixed(3), '-copyts', '-i', String(videoPath), '-ss', start.toFixed(3), '-t', duration.toFixed(3))
  } else {
    args.push('-ss', start.toFixed(3), '-i', String(videoPath), '-t', duration.toFixed(3))
  }

  if (fmt === 'gif') {
    const fps = Math.max(8, Math.min(30, Math.round(Number(gifFps) || 15)))
    const width = Math.max(240, Math.min(1280, Math.round(Number(gifWidth) || 640)))
    const preChain = [
      ...(subFilter ? [subFilter] : []),
      `fps=${fps}`,
      `scale=${width}:-1:flags=lanczos`
    ].join(',')
    args.push(
      '-an',
      '-vf', `${preChain},split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3`,
      '-loop', '0',
      String(outputPath)
    )
    return args
  }

  if (subFilter) {
    args.push('-vf', subFilter)
  }

  if (fmt === 'webm') {
    args.push(
      '-map', '0:v:0',
      '-map', '0:a:0?',
      '-c:v', 'libvpx-vp9',
      '-crf', '30',
      '-b:v', '0',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'libopus',
      '-b:a', '128k',
      '-sn',
      String(outputPath)
    )
    return args
  }

  // Default: MP4 (H.264 8-bit yuv420p + AAC + faststart for universal Discord/browser/mobile playback)
  args.push(
    '-map', '0:v:0',
    '-map', '0:a:0?',
    '-c:v', 'libx264',
    '-preset', 'fast',
    '-crf', '20',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-ac', '2',
    '-movflags', '+faststart',
    '-sn',
    String(outputPath)
  )
  return args
}

let activeExportProc = null

export function cancelActiveClipExport () {
  if (!activeExportProc) return false
  try {
    activeExportProc.kill('SIGKILL')
    activeExportProc = null
    return true
  } catch {
    return false
  }
}

export function getClipRecorderStatus () {
  const bin = detectFfmpegPath()
  return {
    available: Boolean(bin),
    ffmpegPath: bin || '',
    busy: Boolean(activeExportProc)
  }
}

/**
 * Export an anime clip or animated GIF using bundled `ffmpeg`.
 * @param {{
 *   videoPath: string,
 *   startSec: number,
 *   endSec: number,
 *   format?: 'mp4' | 'webm' | 'gif',
 *   includeSubs?: boolean,
 *   subtitleContent?: string,
 *   subtitleName?: string,
 *   subStreamIndex?: number,
 *   gifFps?: number,
 *   gifWidth?: number,
 *   filename?: string,
 *   folder?: string
 * }} opts
 */
export async function exportAnimeClip (opts = {}) {
  const bin = detectFfmpegPath()
  if (!bin) {
    return { ok: false, needsInstall: true, error: 'The Clip Maker add-on is not installed yet. Enable it to start recording clips.' }
  }
  const videoPath = String(opts.videoPath || '').trim()
  if (!videoPath) {
    return { ok: false, error: 'Clip export requires a local or HTTP video source.' }
  }
  const startSec = Math.max(0, Number(opts.startSec) || 0)
  const endSec = Math.max(0, Number(opts.endSec) || 0)
  if (endSec <= startSec + 0.15) {
    return { ok: false, error: 'End time must be after start time.' }
  }
  const format = ['mp4', 'webm', 'gif'].includes(String(opts.format || 'mp4').toLowerCase())
    ? String(opts.format || 'mp4').toLowerCase()
    : 'mp4'
  const includeSubs = opts.includeSubs !== false

  const targetDir = (typeof opts.folder === 'string' && opts.folder.trim())
    ? path.resolve(opts.folder.trim())
    : path.join(os.homedir(), 'Videos', 'Shiro Clips')
  await fs.promises.mkdir(targetDir, { recursive: true })

  const safeName = sanitizeClipFilename(opts.filename || '', format)
  let outputPath = path.join(targetDir, safeName)
  if (fs.existsSync(outputPath)) {
    const ext = path.extname(safeName)
    const stem = safeName.slice(0, -ext.length)
    outputPath = path.join(targetDir, `${stem}-${Date.now()}${ext}`)
  }

  let tempSubDir = ''
  let externalSubPath = ''
  if (includeSubs && typeof opts.subtitleContent === 'string' && opts.subtitleContent.trim()) {
    tempSubDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'shiro-clip-sub-'))
    const rawExt = path.extname(String(opts.subtitleName || 'sub.ass')).toLowerCase()
    const subExt = ['.ass', '.ssa', '.srt', '.vtt'].includes(rawExt) ? rawExt : '.ass'
    externalSubPath = path.join(tempSubDir, `sub${subExt}`)
    await fs.promises.writeFile(externalSubPath, opts.subtitleContent, 'utf8')
  }

  const runOnce = (withSubs) => new Promise((resolve) => {
    const args = buildClipExportArgs({
      videoPath,
      startSec,
      endSec,
      format,
      includeSubs: withSubs,
      externalSubPath: withSubs ? externalSubPath : '',
      subStreamIndex: opts.subStreamIndex || 0,
      gifFps: opts.gifFps,
      gifWidth: opts.gifWidth,
      outputPath
    })
    const proc = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
    activeExportProc = proc
    let stderr = ''
    proc.stderr?.on('data', (d) => { stderr = (stderr + d.toString()).slice(-1500) })
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL') } catch {}
    }, 180_000)
    timer.unref?.()
    proc.on('error', () => {
      clearTimeout(timer)
      if (activeExportProc === proc) activeExportProc = null
      resolve({ ok: false, error: 'Could not start the Clip Maker encoder.', rawStderr: '' })
    })
    proc.on('close', (code) => {
      clearTimeout(timer)
      if (activeExportProc === proc) activeExportProc = null
      if (code === 0 && fs.existsSync(outputPath)) {
        resolve({ ok: true, path: outputPath, filename: path.basename(outputPath), folder: targetDir, format, includeSubs: withSubs })
      } else {
        resolve({ ok: false, error: 'Could not export clip.', rawStderr: stderr.trim() })
      }
    })
  })

  try {
    let res = await runOnce(includeSubs)
    // If embedded subtitle burn-in failed because the file has no subtitle stream (or bitmap PGS subs),
    // cleanly retry without subtitles and report that fallback clearly.
    if (!res.ok && includeSubs && !externalSubPath && /stream specifier|matches no streams|subtitles|codec not currently supported/i.test(res.rawStderr || '')) {
      try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath) } catch {}
      res = await runOnce(false)
      if (res.ok) res.subtitleFallback = true
    }
    if (res && 'rawStderr' in res) {
      if (!res.ok && res.rawStderr) {
        try { console.warn('[clip-recorder] export failed:', res.rawStderr.slice(0, 400)) } catch {}
      }
      delete res.rawStderr
    }
    return res
  } finally {
    if (tempSubDir) {
      fs.rm(tempSubDir, { recursive: true, force: true }, () => {})
    }
  }
}
