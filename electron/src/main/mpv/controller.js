import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { app, sharedTexture } from 'electron'
import Mpv from 'electron-libmpv'
import * as libraryFs from '../libraryFs.js'
import { createShaderManager } from './shaders.js'

const MODULE_DIR = typeof __dirname !== 'undefined'
  ? __dirname
  : path.dirname(fileURLToPath(import.meta.url))

const MAX_SUBTITLE_CONTENT_BYTES = 15 * 1024 * 1024
function privateTmpDir (subdir) {
  try {
    const base = app?.getPath?.('userData')
    if (base) return path.join(base, 'tmp', subdir)
  } catch {}
  return fs.mkdtempSync(path.join(os.tmpdir(), `shiru-${subdir}-`))
}
let subTmpDirCache = ''
let shotTmpDirCache = ''
const getSubTmpDir = () => (subTmpDirCache ||= privateTmpDir('mpv-subs'))
const getShotTmpDir = () => (shotTmpDirCache ||= privateTmpDir('mpv-shots'))
const SUB_FILE_EXT = new Set(['.ass', '.ssa', '.srt', '.vtt', '.sub', '.sup', '.idx'])
const ALLOWED_COMMANDS = new Set(['seek', 'sub-add', 'frame-step', 'frame-back-step'])
const ALLOWED_PROPERTIES = new Set([
  'pause', 'speed', 'volume', 'mute', 'aid', 'vid', 'sid',
  'secondary-sid', 'secondary-sub-visibility', 'secondary-sub-pos',
  'sub-delay', 'audio-delay', 'sub-font', 'sub-font-provider',
  'sub-ass-style-overrides', 'sub-scale', 'sub-pos', 'sub-back-color',
  'sub-ass-override', 'video-aspect-override', 'panscan',
  'ab-loop-a', 'ab-loop-b', 'deband'
])
const ALLOWED_GET_PROPERTIES = new Set([
  ...ALLOWED_PROPERTIES,
  'track-list', 'chapter-list', 'duration', 'time-pos', 'eof-reached',
  'video-params', 'demuxer-cache-duration', 'estimated-vf-fps', 'container-fps'
])

function platformLibName (platform = process.platform) {
  if (platform === 'win32') return 'libmpv-2.dll'
  if (platform === 'darwin') return 'libmpv.2.dylib'
  return 'libmpv.so.2'
}

/**
 * Locate the SHA-256 verified bundled `libmpv` shared library in packaged or dev builds.
 */
export function resolveBundledLibmpvPath () {
  const isPackaged = Boolean(app?.isPackaged)
  if (!isPackaged && process.env.ELECTRON_LIBMPV_PATH && fs.existsSync(process.env.ELECTRON_LIBMPV_PATH)) {
    return process.env.ELECTRON_LIBMPV_PATH
  }
  const key = `${process.platform}-${process.arch}`
  const libName = platformLibName()
  const candidates = [
    path.join(process.resourcesPath || '', 'mpv', key, libName),
    path.join(process.resourcesPath || '', 'mpv', libName),
    ...(isPackaged ? [] : [
      path.join(app.getAppPath(), 'resources', 'mpv', key, libName),
      path.join(MODULE_DIR, '..', 'resources', 'mpv', key, libName),
      path.join(MODULE_DIR, '..', '..', '..', 'resources', 'mpv', key, libName),
      path.join(process.cwd(), 'electron', 'resources', 'mpv', key, libName),
      path.join(process.cwd(), 'resources', 'mpv', key, libName)
    ])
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
  #lastRequestedTarget = ''
  #lastLoadedTarget = ''
  #tempFiles = new Set()
  #destroyed = false

  constructor (mainWindow, log = console) {
    this.#win = mainWindow
    this.#log = log
    let shaderRoot
    try {
      shaderRoot = path.join(app.getPath('userData'), 'shaders')
    } catch {
      shaderRoot = path.join(os.tmpdir(), 'shiru-mpv-shaders')
    }
    this.shaderManager = createShaderManager(shaderRoot)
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
      try { this.#player?.destroy?.() } catch {}
      this.#player = null
      return res || { ok: false, error: 'libmpv initialization failed' }
    }

    this.#initialized = true
    try { this.#player.property('keep-open', 'yes') } catch {}
    this.#player.observeProperty('time-pos', 'double')
    this.#player.observeProperty('duration', 'double')
    this.#player.observeProperty('pause', 'flag')
    this.#player.observeProperty('eof-reached', 'flag')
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
      try {
        Promise.resolve(sharedTexture.sendSharedTexture(
          {
            frame: this.#win.webContents.mainFrame,
            importedSharedTexture: imported
          },
          { width: frame.width, height: frame.height, frameSeq }
        )).catch(() => {
          // Renderer navigated or detached mid-frame; release cleanly.
        }).finally(() => {
          this.#inFlightTransfer = false
          try { imported.release() } catch {}
        })
      } catch {
        this.#inFlightTransfer = false
        try { imported.release() } catch {}
      }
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
      const loadedPath = String(this.#player.getRawProperty('path', 'node') || '')
      const reportedPath = (loadedPath && loadedPath === this.#lastLoadedTarget && this.#lastRequestedTarget)
        ? this.#lastRequestedTarget
        : loadedPath
      this.#sendEvent({
        type: 'file-loaded',
        ...(reportedPath ? { path: reportedPath } : {}),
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
    this.#lastRequestedTarget = (localPath && typeof localPath === 'string') ? localPath : String(url || '').trim()
    this.#lastLoadedTarget = target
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
    const strArgs = args.map((a) => String(a))
    const cmd = strArgs[0]
    if (!ALLOWED_COMMANDS.has(cmd)) return -1
    if (cmd === 'sub-add') {
      const target = String(strArgs[1] || '').trim()
      if (!target) return -1
      if (!/^https?:\/\//i.test(target)) {
        let realTarget
        try {
          realTarget = fs.realpathSync(path.resolve(target))
        } catch {
          return -1
        }
        if (!SUB_FILE_EXT.has(path.extname(realTarget).toLowerCase())) return -1
        const norm = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p))
        const normReal = norm(realTarget)
        const allowedRoots = [getSubTmpDir(), ...libraryFs.getRegisteredRoots()]
        const inAllowed = allowedRoots.some((root) => {
          const candidates = [root]
          try { candidates.push(fs.realpathSync(root)) } catch {}
          return candidates.some((cand) => {
            const r = norm(cand)
            const prefix = r.endsWith(path.sep) ? r : r + path.sep
            return normReal.startsWith(prefix)
          })
        })
        if (!inAllowed) return -1
        strArgs[1] = realTarget
      }
    }
    return this.#player.command(...strArgs)
  }

  setProperty (name, value) {
    if (!this.#player || !this.#initialized || !name) return -1
    if (name === 'shiru-shader-preset') {
      if (value && typeof value === 'object') {
        return this.#applyShaderPreset(
          String(value.preset || 'off'),
          Array.isArray(value.customShaders) ? value.customShaders : [],
          { quality: value.quality === 'hq' ? 'hq' : 'fast', videoHeight: Number(value.videoHeight) || 1080 }
        )
      }
      return this.#applyShaderPreset(String(value || 'off'), [], {})
    }
    if (name === 'shiru-audio-norm') {
      const cfg = (value && typeof value === 'object')
        ? { mode: String(value.mode || 'off'), dialogueBoost: Boolean(value.dialogueBoost) }
        : { mode: String(value || 'off'), dialogueBoost: false }
      return this.#applyAudioFilters(cfg)
    }
    if (name === 'shiru-hwdec-mode') {
      const mode = String(value || 'auto')
      return this.#player.property('hwdec', mode === 'software' ? 'no' : 'auto-safe')
    }
    if (name === 'shiru-smooth-motion') {
      const enabled = Boolean(value)
      if (enabled) {
        this.#player.property('video-sync', 'display-resample')
        this.#player.property('interpolation', true)
        this.#player.property('tscale', 'oversample')
      } else {
        this.#player.property('interpolation', false)
        this.#player.property('video-sync', 'audio')
      }
      return 0
    }
    if (name === 'shiru-video-eq') {
      const eq = value && typeof value === 'object' ? value : {}
      const clampEq = (v) => Math.max(-100, Math.min(100, Math.round(Number(v) || 0)))
      if (eq.brightness !== undefined) this.#player.property('brightness', clampEq(eq.brightness))
      if (eq.contrast !== undefined) this.#player.property('contrast', clampEq(eq.contrast))
      if (eq.saturation !== undefined) this.#player.property('saturation', clampEq(eq.saturation))
      if (eq.gamma !== undefined) this.#player.property('gamma', clampEq(eq.gamma))
      return 0
    }
    if (name === 'shiru-tone-mapping') {
      const mode = ['auto', 'bt.2446a', 'spline', 'reinhard', 'clip'].includes(String(value)) ? String(value) : 'auto'
      return this.#player.property('tone-mapping', mode)
    }
    if (name === 'shiru-audio-device') {
      const dev = String(value || 'auto').trim() || 'auto'
      return this.#player.property('audio-device', dev)
    }
    if (name === 'shiru-audio-channels') {
      const ch = ['stereo', 'mono'].includes(String(value)) ? String(value) : 'auto-safe'
      return this.#player.property('audio-channels', ch)
    }
    if (name === 'shiru-audio-eq') {
      return this.#applyAudioEqPreset(String(value || 'flat'))
    }
    if (name === 'shiru-secondary-sub-style') {
      const opts = value && typeof value === 'object' ? value : {}
      if (opts.pos !== undefined) {
        const pos = Math.max(0, Math.min(100, Math.round(Number(opts.pos))))
        this.#player.property('secondary-sub-pos', pos)
      }
      if (opts.assOverride !== undefined) {
        const ov = ['no', 'scale', 'force'].includes(String(opts.assOverride)) ? String(opts.assOverride) : 'no'
        this.#player.property('secondary-sub-ass-override', ov)
      }
      return 0
    }
    const propName = String(name)
    if (!ALLOWED_PROPERTIES.has(propName)) return -1
    return this.#player.property(propName, value)
  }

  getSubtitleText () {
    if (!this.#player || !this.#initialized) return { primary: '', secondary: '' }
    const readStr = (prop) => {
      try {
        const v = this.#player.getRawProperty(prop, 'string')
        return typeof v === 'string' ? v.trim() : ''
      } catch {
        return ''
      }
    }
    return {
      primary: readStr('sub-text'),
      secondary: readStr('secondary-sub-text')
    }
  }

  #applyAudioEqPreset (preset = 'flat') {
    if (!this.#player || !this.#initialized) return -1
    try { this.#player.command('af', 'remove', '@shiru_eq') } catch {}
    const filters = {
      vocal: '@shiru_eq:lavfi=[equalizer=f=250:width_type=o:width=1.5:g=-2,equalizer=f=1800:width_type=o:width=1.5:g=3.5,equalizer=f=3500:width_type=o:width=1.5:g=3]',
      bass: '@shiru_eq:lavfi=[equalizer=f=80:width_type=o:width=1.4:g=5,equalizer=f=180:width_type=o:width=1.2:g=3]',
      cinema: '@shiru_eq:lavfi=[equalizer=f=70:width_type=o:width=1.4:g=4,equalizer=f=1000:width_type=o:width=1.2:g=-1.5,equalizer=f=6000:width_type=o:width=1.5:g=3]',
      soft: '@shiru_eq:lavfi=[equalizer=f=80:width_type=o:width=1.4:g=-3,equalizer=f=6000:width_type=o:width=1.5:g=-3.5]'
    }
    const chain = filters[preset]
    if (!chain) return 0
    return this.#player.command('af', 'add', chain)
  }

  getAudioDevices () {
    if (!this.#player || !this.#initialized) return []
    try {
      const raw = this.#player.getRawProperty('audio-device-list', 'node')
      if (!Array.isArray(raw)) return []
      return raw
        .filter((d) => d && typeof d.name === 'string')
        .map((d) => ({ name: d.name, description: String(d.description || d.name) }))
    } catch {
      return []
    }
  }

  #applyAudioFilters ({ mode = 'off', dialogueBoost = false } = {}) {
    if (!this.#player || !this.#initialized) return -1
    // Remove only Shiru's labeled filters so user/mpv filters stay intact.
    try { this.#player.command('af', 'remove', '@shiru_norm') } catch {}
    try { this.#player.command('af', 'remove', '@shiru_dialogue') } catch {}
    let rc = 0
    if (mode === 'balanced') {
      rc = this.#player.command('af', 'add', '@shiru_norm:lavfi=[dynaudnorm=f=250:g=31:p=0.80:m=3:s=5]')
    } else if (mode === 'night') {
      rc = this.#player.command('af', 'add', '@shiru_norm:lavfi=[acompressor=threshold=0.1:ratio=4:attack=10:release=250:makeup=2,dynaudnorm=f=150:g=15:p=0.60:m=5:s=12]')
    }
    if (rc < 0) {
      this.#log?.warn?.(`[mpv] audio normalization filter failed to apply (mode=${mode}, rc=${rc})`)
    }
    if (dialogueBoost) {
      const drc = this.#player.command('af', 'add', '@shiru_dialogue:lavfi=[equalizer=f=1500:width_type=o:width=2:g=3,equalizer=f=3000:width_type=o:width=1.5:g=2.5]')
      if (drc < 0) this.#log?.warn?.(`[mpv] dialogue boost filter failed to apply (rc=${drc})`)
    }
    return rc
  }

  #applyShaderPreset (preset, customShaders = [], opts = {}) {
    if (!this.#player || !this.#initialized) return -1
    const resolved = this.shaderManager.resolveShaderChain(preset, customShaders, opts)
    if (resolved.missingAnime4K) {
      this.#log?.warn?.(`[mpv] preset "${preset}" requires Anime4K v4; using Light Sharpen fallback until installed`)
    }
    this.#player.property('sharpen', Number(resolved.sharpen) || 0)
    if (resolved.files.length) {
      // mpv expects `;`-separated paths on Windows and `:`-separated paths on POSIX.
      this.#player.command('change-list', 'glsl-shaders', 'set', resolved.files.join(path.delimiter))
    } else {
      this.#player.command('change-list', 'glsl-shaders', 'clr', '')
    }
    return 0
  }

  getProperty (name, format = 'node') {
    if (!this.#player || !this.#initialized || !name) return null
    const propName = String(name)
    if (!ALLOWED_GET_PROPERTIES.has(propName)) return null
    return this.#player.getRawProperty(propName, format)
  }

  async addSubtitleContent ({ content = '', name = 'Subtitle.ass', select = true } = {}) {
    if (!this.#player || !this.#initialized || !content) return { ok: false }
    const text = String(content)
    if (Buffer.byteLength(text, 'utf8') > MAX_SUBTITLE_CONTENT_BYTES) return { ok: false, error: 'Subtitle content exceeds 15 MB limit' }
    const subDir = getSubTmpDir()
    await fs.promises.mkdir(subDir, { recursive: true, mode: 0o700 })
    let safe = sanitizeFilename(name, 'Subtitle.ass')
    const ext = path.extname(safe).toLowerCase()
    if (!SUB_FILE_EXT.has(ext)) safe = `${safe.replace(/\.[^.]+$/, '') || 'Subtitle'}.ass`
    const tmpPath = path.join(subDir, `${crypto.randomUUID()}-${safe}`)
    await fs.promises.writeFile(tmpPath, text, 'utf8')
    this.#tempFiles.add(tmpPath)
    const title = safe.replace(/\.[^.]+$/, '')
    this.#player.command('sub-add', tmpPath, select ? 'select' : 'auto', title)
    return { ok: true }
  }

  async screenshot ({ includeSubs = true } = {}) {
    if (!this.#player || !this.#initialized) return null
    const shotDir = getShotTmpDir()
    await fs.promises.mkdir(shotDir, { recursive: true, mode: 0o700 })
    const tmpPath = path.join(shotDir, `${crypto.randomUUID()}.png`)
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
