import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFile, spawnSync } from 'node:child_process'
import * as libraryFs from '../libraryFs.js'
import { isReferenceFile, NOT_A_VIDEO } from './mediaHead.js'

let cachedTool = null
let lastProbeAt = 0
const RECHECK_MISSING_MS = 60_000

/**
 * Detect an installed subtitle timing alignment CLI (`alass` / `alass-cli` or `ffsubsync` / `ffs`).
 * @param {{ force?: boolean }} [opts]
 * @returns {{ available: boolean, tool: 'alass' | 'ffsubsync' | '', path: string }}
 */
export function detectSubtitleSyncTool ({ force = false } = {}) {
  if (!force && cachedTool?.available) return cachedTool
  if (!force && lastProbeAt && (Date.now() - lastProbeAt) < RECHECK_MISSING_MS) {
    return { available: false, tool: '', path: '' }
  }
  lastProbeAt = Date.now()
  const candidates = [
    ...(process.env.ALASS_PATH ? [{ tool: 'alass', bin: process.env.ALASS_PATH }] : []),
    ...(process.env.FFSUBSYNC_PATH ? [{ tool: 'ffsubsync', bin: process.env.FFSUBSYNC_PATH }] : []),
    { tool: 'alass', bin: 'alass-cli' },
    { tool: 'alass', bin: 'alass' },
    { tool: 'ffsubsync', bin: 'ffsubsync' },
    { tool: 'ffsubsync', bin: 'ffs' }
  ]
  for (const cand of candidates) {
    try {
      const flag = cand.tool === 'alass' ? '--version' : '--version'
      const res = spawnSync(cand.bin, [flag], { stdio: 'ignore', timeout: 2500, windowsHide: true })
      if (res.status === 0) {
        cachedTool = { available: true, tool: cand.tool, path: cand.bin }
        return cachedTool
      }
    } catch {}
  }
  cachedTool = { available: false, tool: '', path: '' }
  return cachedTool
}

/**
 * Build CLI arguments for `alass` or `ffsubsync`.
 * @param {'alass' | 'ffsubsync'} tool
 * @param {string} videoPath
 * @param {string} subInPath
 * @param {string} subOutPath
 */
export function buildSubtitleSyncArgs (tool, videoPath, subInPath, subOutPath) {
  if (tool === 'alass') return [videoPath, subInPath, subOutPath]
  if (tool === 'ffsubsync') return [videoPath, '-i', subInPath, '-o', subOutPath]
  return null
}

/**
 * Automatically align subtitle text against a local video file using `alass` or `ffsubsync`.
 * @param {{ videoPath: string, subtitleContent: string, subtitleName?: string }} opts
 * @returns {Promise<{ ok: boolean, tool?: string, content?: string, error?: string, installHint?: string }>}
 */
export async function autoSyncSubtitleContent ({ videoPath = '', subtitleContent = '', subtitleName = 'subtitle.ass' } = {}) {
  const cleanVideo = String(videoPath || '').trim()
  const videoCheck = await libraryFs.isAllowedVideoPathReal(cleanVideo)
  if (!videoCheck.allowed || !videoCheck.realPath) {
    return { ok: false, error: 'Auto-sync requires an allowed local video file on this PC.' }
  }
  const safeVideo = libraryFs.exactPath(path.resolve(videoCheck.realPath))
  if (await isReferenceFile(safeVideo)) return { ok: false, error: NOT_A_VIDEO }
  const text = String(subtitleContent || '')
  if (!text.trim() || text.length > 15 * 1024 * 1024) {
    return { ok: false, error: 'Subtitle content is empty or too large.' }
  }
  const detected = detectSubtitleSyncTool()
  if (!detected.available) {
    return {
      ok: false,
      error: 'Neither alass nor ffsubsync was found on this PC.',
      installHint: 'Install ffsubsync (`pip install ffsubsync`) or alass-cli (`winget install alass`) and try again.'
    }
  }

  const extMatch = String(subtitleName || '').match(/\.(ass|ssa|srt|vtt)$/i)
  const ext = extMatch ? extMatch[0].toLowerCase() : '.ass'
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'shiro-subsync-'))
  const token = crypto.randomUUID()
  const inPath = path.join(tmpDir, `${token}-in${ext}`)
  const outPath = path.join(tmpDir, `${token}-out${ext}`)

  try {
    await fs.promises.writeFile(inPath, text, 'utf8')
    const args = buildSubtitleSyncArgs(detected.tool, safeVideo, inPath, outPath)
    await new Promise((resolve, reject) => {
      execFile(detected.path, args, { timeout: 90_000, windowsHide: true }, (err, _stdout, stderr) => {
        if (err) reject(new Error(String(stderr || err.message || err).trim().slice(0, 260)))
        else resolve()
      })
    })
    if (!fs.existsSync(outPath)) {
      return { ok: false, error: `${detected.tool} finished without producing an output file.` }
    }
    const synced = await fs.promises.readFile(outPath, 'utf8')
    if (!synced.trim()) return { ok: false, error: `${detected.tool} produced an empty subtitle file.` }
    return { ok: true, tool: detected.tool, content: synced }
  } catch (err) {
    return { ok: false, error: String(err?.message || err) }
  } finally {
    fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  }
}
