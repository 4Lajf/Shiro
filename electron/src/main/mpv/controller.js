import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { app, sharedTexture } from 'electron'
import Mpv from 'electron-libmpv'
import * as libraryFs from '../libraryFs.js'

const MODULE_DIR = typeof __dirname !== 'undefined'
  ? __dirname
  : path.dirname(fileURLToPath(import.meta.url))

const SUB_TMP_DIR = path.join(os.tmpdir(), 'shiru-mpv-subs')
const SHOT_TMP_DIR = path.join(os.tmpdir(), 'shiru-mpv-shots')
const SHADER_TMP_DIR = path.join(os.tmpdir(), 'shiru-mpv-shaders')

// Lightweight zero-dependency mpv GLSL luma clarity / anime line-enhancement hooks.
const ANIME_FAST_GLSL = `//!HOOK LUMA
//!BIND HOOKED
//!DESC Shiru Anime Clarity (Fast)
vec4 hook() {
  float c = HOOKED_texOff(0).x;
  float n = HOOKED_texOff(vec2(0.0, -1.0)).x;
  float s = HOOKED_texOff(vec2(0.0,  1.0)).x;
  float e = HOOKED_texOff(vec2( 1.0, 0.0)).x;
  float w = HOOKED_texOff(vec2(-1.0, 0.0)).x;
  float blur = 0.25 * (n + s + e + w);
  float edge = c - blur;
  float strength = 0.42 * smoothstep(0.012, 0.06, abs(edge));
  return vec4(clamp(c + edge * strength, 0.0, 1.0), 0.0, 0.0, 1.0);
}
`

const ANIME_HQ_GLSL = `//!HOOK LUMA
//!BIND HOOKED
//!DESC Shiru Anime Line Darken & Restore (HQ)
vec4 hook() {
  float c  = HOOKED_texOff(0).x;
  float n  = HOOKED_texOff(vec2(0.0, -1.0)).x;
  float s  = HOOKED_texOff(vec2(0.0,  1.0)).x;
  float e  = HOOKED_texOff(vec2( 1.0, 0.0)).x;
  float w  = HOOKED_texOff(vec2(-1.0, 0.0)).x;
  float ne = HOOKED_texOff(vec2( 1.0, -1.0)).x;
  float nw = HOOKED_texOff(vec2(-1.0, -1.0)).x;
  float se = HOOKED_texOff(vec2( 1.0,  1.0)).x;
  float sw = HOOKED_texOff(vec2(-1.0,  1.0)).x;
  float avg = (n + s + e + w) * 0.15 + (ne + nw + se + sw) * 0.10;
  float diff = c - avg;
  float sharp = clamp(c + diff * 0.65 * smoothstep(0.01, 0.055, abs(diff)), 0.0, 1.0);
  // Subtle line-darkening on dark ink strokes surrounded by brighter cel regions.
  float lineDark = max(0.0, avg - c);
  float outLuma = clamp(sharp - lineDark * 0.14 * smoothstep(0.04, 0.16, lineDark), 0.0, 1.0);
  return vec4(outLuma, 0.0, 0.0, 1.0);
}
`

function ensureShaderFile (filename, source) {
  try {
    fs.mkdirSync(SHADER_TMP_DIR, { recursive: true })
    const filePath = path.join(SHADER_TMP_DIR, filename)
    if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, source, 'utf8')
    return filePath
  } catch {
    return ''
  }
}

function platformLibName (platform = process.platform) {
  if (platform === 'win32') return 'libmpv-2.dll'
  if (platform === 'darwin') return 'libmpv.2.dylib'
  return 'libmpv.so.2'
}

/**
 * Locate the SHA-256 verified bundled `libmpv` shared library in packaged or dev builds.
 */
export function resolveBundledLibmpvPath () {
  if (process.env.ELECTRON_LIBMPV_PATH && fs.existsSync(process.env.ELECTRON_LIBMPV_PATH)) {
    return process.env.ELECTRON_LIBMPV_PATH
  }
  const key = `${process.platform}-${process.arch}`
  const libName = platformLibName()
  const candidates = [
    path.join(process.resourcesPath || '', 'mpv', key, libName),
    path.join(process.resourcesPath || '', 'mpv', libName),
    path.join(app.getAppPath(), 'resources', 'mpv', key, libName),
    path.join(MODULE_DIR, '..', 'resources', 'mpv', key, libName),
    path.join(MODULE_DIR, '..', '..', '..', 'resources', 'mpv', key, libName),
    path.join(process.cwd(), 'electron', 'resources', 'mpv', key, libName),
    path.join(process.cwd(), 'resources', 'mpv', key, libName)
  ]
  for (const cand of candidates) {
    if (cand && fs.existsSync(cand)) return cand
  }
  return ''
}

function sanitizeFilename (name, fallback = 'sub.ass') {
  const base = path.basename(String(name || fallback)).replace(/[^\w.\-()[\] ]+/g, '_').trim()
  return base || fallback
}

export class ElectronMpvController {
  #win
  #log
  #player = null
  #initialized = false
  #initInfo = null
  #receiverAttached = false
  #swFallbackTriggered = false
  #frameSeq = 0
  #presentedFrames = 0
  #inFlightTransfer = false
  #lastTimeEmitAt = 0
  #lastFrameAt = 0
  #lastFrameDeltaMs = 0
  #tempFiles = new Set()
  #destroyed = false

  constructor (mainWindow, log = console) {
    this.#win = mainWindow
    this.#log = log
  }

  setReceiverAttached (attached) {
    this.#receiverAttached = !!attached
  }

  #sendEvent (payload) {
    if (this.#destroyed || !this.#win || this.#win.isDestroyed()) return
    try {
      this.#win.webContents.send('mpv:event', payload)
    } catch {}
  }

  #cleanupTempFiles () {
    for (const file of this.#tempFiles) {
      try { fs.rmSync(file, { force: true }) } catch {}
    }
    this.#tempFiles.clear()
  }

  init ({ width = 1280, height = 720, hdr = false } = {}) {
    if (this.#destroyed) return { ok: false, error: 'Controller destroyed' }
    if (this.#initialized && this.#player) {
      if (width > 16 && height > 16) this.#player.resize(width, height)
      return this.#initInfo || { ok: true, backend: 'libmpv' }
    }

    const libmpvPath = resolveBundledLibmpvPath()
    this.#player = new Mpv({
      libmpvPath,
      width: Math.max(64, Math.round(width || 1280)),
      height: Math.max(64, Math.round(height || 720)),
      onEvent: (ev) => this.#onMpvEvent(ev),
      onFrame: (frame) => this.#onMpvFrame(frame)
    })

    const res = this.#player.initialize({
      width: Math.max(64, Math.round(width || 1280)),
      height: Math.max(64, Math.round(height || 720)),
      hdr: !!hdr,
      preferGpu: true
    })

    this.#initInfo = res
    if (!res?.ok) {
      this.#log?.error?.('[mpv] initialize failed:', res?.error || res)
      return res || { ok: false, error: 'libmpv initialization failed' }
    }

    this.#initialized = true
    this.#player.observeProperty('time-pos', 'double')
    this.#player.observeProperty('duration', 'double')
    this.#player.observeProperty('pause', 'flag')
    this.#player.observeProperty('paused-for-cache', 'flag')
    this.#player.observeProperty('speed', 'double')
    this.#player.observeProperty('track-list', 'node')
    this.#player.observeProperty('chapter-list', 'node')
    this.#player.observeProperty('video-params', 'node')

    this.#log?.info?.(`[mpv] initialized backend=${res.backend} sharedTexture=${res.sharedTexture} hdr=${res.hdrSupported} lib=${res.libmpvPath}`)
    return res
  }

  #onMpvFrame (frame) {
    const player = this.#player
    if (!player || !frame) return
    const release = () => {
      try { player.releaseFrame(frame.slotId, frame.generation) } catch {}
    }

    if (this.#destroyed || !this.#receiverAttached || !this.#win || this.#win.isDestroyed()) {
      release()
      return
    }

    const now = performance.now()
    if (this.#lastFrameAt > 0) this.#lastFrameDeltaMs = now - this.#lastFrameAt
    this.#lastFrameAt = now
    this.#presentedFrames++
    const frameSeq = ++this.#frameSeq

    if (frame.kind === 'sharedTexture' && frame.handle && sharedTexture?.importSharedTexture) {
      // Avoid piling up concurrent IPC transfers if the renderer is briefly busy.
      if (this.#inFlightTransfer) {
        release()
        return
      }
      let imported
      try {
        imported = sharedTexture.importSharedTexture({
          textureInfo: {
            codedSize: { width: frame.width, height: frame.height },
            pixelFormat: frame.pixelFormat || 'bgra',
            handle: frame.handle,
            timestamp: frame.timestamp || 0
          },
          allReferencesReleased: release
        })
      } catch (err) {
        release()
        if (!this.#swFallbackTriggered) {
          this.#swFallbackTriggered = true
          this.#log?.warn?.('[mpv] sharedTexture import failed, switching to software fallback:', err?.message || err)
          try { player.enableSoftwareFallback() } catch {}
        }
        return
      }

      this.#inFlightTransfer = true
      sharedTexture.sendSharedTexture(
        {
          frame: this.#win.webContents.mainFrame,
          importedSharedTexture: imported
        },
        { width: frame.width, height: frame.height, frameSeq }
      ).catch(() => {
        // Renderer navigated or detached mid-frame; release cleanly.
      }).finally(() => {
        this.#inFlightTransfer = false
        try { imported.release() } catch {}
      })
      return
    }

    if (frame.kind === 'software' && frame.buffer) {
      try {
        this.#win.webContents.send('mpv:swFrame', {
          width: frame.width,
          height: frame.height,
          stride: frame.stride || frame.width * 4,
          frameSeq,
          buffer: frame.buffer
        })
      } catch {}
      release()
      return
    }

    release()
  }

  #onMpvEvent (ev) {
    if (!ev || this.#destroyed) return
    if (ev.type === 'log-message') {
      if (ev.level === 'error' || ev.level === 'fatal') {
        this.#log?.warn?.(`[mpv:${ev.prefix}] ${String(ev.text || '').trim()}`)
      }
      return
    }
    if (ev.type === 'property-change' && ev.name === 'time-pos') {
      const now = Date.now()
      if (now - this.#lastTimeEmitAt < 200) return
      this.#lastTimeEmitAt = now
    }
    if (ev.type === 'file-loaded' && this.#player) {
      const duration = Number(this.#player.getRawProperty('duration', 'node')) || 0
      const vp = this.#player.getRawProperty('video-params', 'node') || {}
      const trackList = this.#player.getRawProperty('track-list', 'node') || []
      const chapterList = this.#player.getRawProperty('chapter-list', 'node') || []
      this.#sendEvent({
        type: 'file-loaded',
        duration,
        videoWidth: Number(vp.dw || vp.w) || 0,
        videoHeight: Number(vp.dh || vp.h) || 0,
        trackList: Array.isArray(trackList) ? trackList : [],
        chapterList: Array.isArray(chapterList) ? chapterList : []
      })
      return
    }
    if (ev.type === 'playback-restart' && this.#player) {
      const timePos = Number(this.#player.getRawProperty('time-pos', 'node'))
      this.#sendEvent({
        type: 'playback-restart',
        ...(Number.isFinite(timePos) ? { timePos } : {})
      })
      return
    }
    this.#sendEvent(ev)
  }

  resize (width, height) {
    if (!this.#player || !this.#initialized) return
    const w = Math.max(64, Math.round(Number(width) || 0))
    const h = Math.max(64, Math.round(Number(height) || 0))
    if (w >= 64 && h >= 64) this.#player.resize(w, h)
  }

  async load ({ url = '', localPath = '', headers = null, startTime = 0 } = {}) {
    if (!this.#initialized) {
      const initRes = this.init()
      if (!initRes?.ok) return initRes
    }
    this.#cleanupTempFiles()

    let target = ''
    if (localPath && typeof localPath === 'string') {
      // Enforce Shiru's existing Library/picker path allowlist before opening any disk file directly.
      const check = await libraryFs.isAllowedVideoPathReal(localPath)
      if (check.notFound) return { ok: false, code: 'not-found', error: 'Video file could not be found on disk' }
      if (check.allowed && check.realPath) target = check.realPath
    }
    if (!target) {
      const cleaned = String(url || '').trim()
      if (!/^https?:\/\//i.test(cleaned)) {
        return { ok: false, code: 'unsupported', error: 'Invalid media source URL' }
      }
      target = cleaned
    }

    if (headers && typeof headers === 'object') {
      const list = Object.entries(headers)
        .filter(([k, v]) => k && v != null)
        .map(([k, v]) => `${String(k).replace(/[\r\n]/g, '')}: ${String(v).replace(/[\r\n]/g, '')}`)
      this.#player.property('http-header-fields', list.join(','))
    } else {
      this.#player.property('http-header-fields', '')
    }

    // Start paused so PlayerPage's filler/resolve prompts and Syncplay metadata handshake control autoplay cleanly.
    this.#player.property('pause', true)
    const startSec = Number(startTime)
    if (Number.isFinite(startSec) && startSec > 0) {
      this.#player.property('start', String(startSec))
    } else {
      this.#player.property('start', 'none')
    }

    this.#presentedFrames = 0
    this.#player.command('loadfile', target, 'replace')
    return { ok: true, target: localPath ? 'local' : 'http' }
  }

  stop () {
    this.#cleanupTempFiles()
    if (!this.#player || !this.#initialized) return
    this.#player.command('stop')
  }

  command (...args) {
    if (!this.#player || !this.#initialized || !args.length) return -1
    return this.#player.command(...args.map((a) => String(a)))
  }

  setProperty (name, value) {
    if (!this.#player || !this.#initialized || !name) return -1
    if (name === 'shiru-shader-preset') {
      return this.#applyShaderPreset(String(value || 'off'))
    }
    return this.#player.property(String(name), value)
  }

  #applyShaderPreset (preset) {
    if (!this.#player || !this.#initialized) return -1
    if (preset === 'sharpen') {
      this.#player.property('glsl-shaders', '')
      this.#player.property('sharpen', 0.45)
      return 0
    }
    if (preset === 'anime4k-fast') {
      const file = ensureShaderFile('shiru-anime-fast.glsl', ANIME_FAST_GLSL)
      this.#player.property('sharpen', 0.2)
      this.#player.property('glsl-shaders', file || '')
      return 0
    }
    if (preset === 'anime4k-hq') {
      const file = ensureShaderFile('shiru-anime-hq.glsl', ANIME_HQ_GLSL)
      this.#player.property('sharpen', 0.15)
      this.#player.property('scale', 'ewa_lanczossharp')
      this.#player.property('cscale', 'ewa_lanczossharp')
      this.#player.property('glsl-shaders', file || '')
      return 0
    }
    this.#player.property('glsl-shaders', '')
    this.#player.property('sharpen', 0)
    return 0
  }

  getProperty (name, format = 'node') {
    if (!this.#player || !this.#initialized || !name) return null
    return this.#player.getRawProperty(String(name), format)
  }

  async addSubtitleContent ({ content = '', name = 'Subtitle.ass', select = true } = {}) {
    if (!this.#player || !this.#initialized || !content) return { ok: false }
    await fs.promises.mkdir(SUB_TMP_DIR, { recursive: true })
    const safe = sanitizeFilename(name, 'Subtitle.ass')
    const tmpPath = path.join(SUB_TMP_DIR, `${crypto.randomUUID()}-${safe}`)
    await fs.promises.writeFile(tmpPath, String(content), 'utf8')
    this.#tempFiles.add(tmpPath)
    const title = safe.replace(/\.[^.]+$/, '')
    this.#player.command('sub-add', tmpPath, select ? 'select' : 'auto', title)
    return { ok: true }
  }

  async screenshot ({ includeSubs = true } = {}) {
    if (!this.#player || !this.#initialized) return null
    await fs.promises.mkdir(SHOT_TMP_DIR, { recursive: true })
    const tmpPath = path.join(SHOT_TMP_DIR, `${crypto.randomUUID()}.png`)
    try {
      const code = this.#player.commandSync('screenshot-to-file', tmpPath, includeSubs ? 'subtitles' : 'video')
      if (code < 0 || !fs.existsSync(tmpPath)) return null
      const buf = await fs.promises.readFile(tmpPath)
      return { bytes: new Uint8Array(buf) }
    } finally {
      try { await fs.promises.unlink(tmpPath) } catch {}
    }
  }

  getStats () {
    if (!this.#player || !this.#initialized) return {}
    const vp = this.#player.getRawProperty('video-params', 'node') || {}
    const fps = Number(this.#player.getRawProperty('estimated-vf-fps', 'node')) || Number(this.#player.getRawProperty('container-fps', 'node')) || 0
    const voDropped = Number(this.#player.getRawProperty('frame-drop-count', 'node')) || 0
    const decDropped = Number(this.#player.getRawProperty('decoder-frame-drop-count', 'node')) || 0
    const bufferSec = Number(this.#player.getRawProperty('demuxer-cache-duration', 'node')) || 0
    const speed = Number(this.#player.getRawProperty('speed', 'node')) || 1
    const hwdec = String(this.#player.getRawProperty('hwdec-current', 'string') || 'no')
    const videoCodec = String(this.#player.getRawProperty('video-codec', 'string') || '')
    const audioCodec = String(this.#player.getRawProperty('audio-codec-name', 'string') || '')
    const pixelFormat = String(vp.pixelformat || '')
    const primaries = String(vp.primaries || '')
    const gamma = String(vp.gamma || '')
    const hdr = primaries === 'bt.2020' || gamma === 'pq' || gamma === 'hlg'
    return {
      fps,
      presented: this.#presentedFrames,
      dropped: voDropped + decDropped,
      processingMs: this.#lastFrameDeltaMs,
      videoWidth: Number(vp.dw || vp.w) || 0,
      videoHeight: Number(vp.dh || vp.h) || 0,
      bufferSec,
      speed,
      hwdec,
      videoCodec,
      audioCodec,
      pixelFormat,
      hdr
    }
  }

  async destroy () {
    if (this.#destroyed) return
    this.#destroyed = true
    this.#receiverAttached = false
    this.#cleanupTempFiles()
    if (this.#player) {
      try { this.#player.destroy() } catch {}
      this.#player = null
    }
    this.#initialized = false
  }
}
