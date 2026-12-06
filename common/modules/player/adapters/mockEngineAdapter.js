import { BasePlayerEngine } from '../baseEngine.js'
import { getShaderPreset } from '../shaders.js'

/**
 * Pure-JS synthetic `PlayerEngine` adapter used by:
 * - Node unit tests (`scripts/mpv-engine-selftest.mjs`, `scripts/mpv-syncplay-selftest.mjs`)
 * - Dev UI Kit (`common/routes/showcase/scenes/PlayerScene.svelte`) so player states render
 *   instantaneously on a canvas without spawning native libmpv or recording a WebM blob.
 */
export class MockEngineAdapter extends BasePlayerEngine {
  #tickTimer = null
  #canvas = null
  #ctx = null
  #presented = 0
  #nextSubId = 100
  #subDelay = 0
  #deband = false
  #fit = 'contain'
  #loadedSource = null
  #options = {}

  constructor (options = {}) {
    super()
    this.#options = options
    this._backendInfo = { backend: 'mock', sharedTexture: false, hdrSupported: false }
  }

  get subDelay () { return this.#subDelay }
  get deband () { return this.#deband }
  get fit () { return this.#fit }
  get loadedSource () { return this.#loadedSource }

  async mount (containerEl, opts = {}) {
    if (typeof document !== 'undefined' && containerEl) {
      const existing = opts.canvasId ? document.getElementById(opts.canvasId) : containerEl.querySelector('canvas')
      this.#canvas = existing || document.createElement('canvas')
      this.#canvas.width = 1280
      this.#canvas.height = 720
      this.#ctx = this.#canvas.getContext?.('2d') || null
      this.#drawFrame()
    }
  }

  getCanvas () {
    return this.#canvas
  }

  #drawFrame () {
    if (!this.#ctx || !this.#canvas) return
    const w = this.#canvas.width
    const h = this.#canvas.height
    const grad = this.#ctx.createLinearGradient(0, 0, w, h)
    grad.addColorStop(0, '#182032')
    grad.addColorStop(1, '#0d1117')
    this.#ctx.fillStyle = grad
    this.#ctx.fillRect(0, 0, w, h)
    this.#ctx.fillStyle = 'rgba(255,255,255,0.88)'
    this.#ctx.font = '600 36px sans-serif'
    this.#ctx.textAlign = 'center'
    this.#ctx.fillText(this.#options.label || 'Shiru libmpv Preview', w / 2, h / 2 - 16)
    this.#ctx.fillStyle = 'rgba(255,255,255,0.55)'
    this.#ctx.font = '500 22px monospace'
    this.#ctx.fillText(`${this.currentTime.toFixed(1)}s / ${this._duration.toFixed(1)}s`, w / 2, h / 2 + 28)
  }

  #startTicker () {
    this.#stopTicker()
    this.#tickTimer = setInterval(() => {
      if (this._destroyed || this._paused || this._ended) return
      const nowTime = this.currentTime
      this._setTimeBase(nowTime)
      this.#presented += 6
      this.#drawFrame()
      if (this._duration > 0 && nowTime >= this._duration) {
        this._setTimeBase(this._duration)
        this._ended = true
        this._paused = true
        this.#stopTicker()
        this._emit('timeupdate', { currentTime: this._duration })
        this._emit('pause')
        this._emit('ended')
        return
      }
      this._emit('timeupdate', { currentTime: nowTime })
    }, 250)
    this.#tickTimer.unref?.()
  }

  #stopTicker () {
    if (this.#tickTimer) {
      clearInterval(this.#tickTimer)
      this.#tickTimer = null
    }
  }

  async load (source) {
    this.#stopTicker()
    this._resetMediaState()
    this.#loadedSource = source || null
    const duration = Number(this.#options.duration) > 0 ? Number(this.#options.duration) : 8
    this._duration = duration
    this._videoWidth = 1280
    this._videoHeight = 720
    this._tracks = {
      video: this.#options.videoTracks || [
        { id: 1, type: 'video', lang: 'und', language: 'und', title: '1080p HEVC 10-bit', name: '1080p HEVC 10-bit', label: '1080p HEVC 10-bit', codec: 'hevc', isDefault: true, isForced: false, isExternal: false, selected: true }
      ],
      audio: this.#options.audioTracks || [
        { id: 1, type: 'audio', lang: 'jpn', language: 'jpn', title: 'Japanese', name: 'Japanese', label: 'Japanese', codec: 'flac', isDefault: true, isForced: false, isExternal: false, selected: true }
      ],
      sub: this.#options.subTracks || [
        { id: 1, type: 'sub', lang: 'eng', language: 'eng', title: 'English (Full)', name: 'English (Full)', label: 'English (Full)', codec: 'ass', isDefault: true, isForced: false, isExternal: false, selected: true }
      ]
    }
    this._chapters = this.#options.chapters || []
    this._ready = true
    this._hasFrame = true
    this._paused = true
    this._setTimeBase(Number(source?.startTime) || 0)
    this.#drawFrame()
    this._emit('durationchange', { duration: this._duration })
    this._emit('trackschange', this._tracks)
    if (this._chapters.length) this._emit('chapterschange', this._chapters)
    this._emit('loadedmetadata', { duration: this._duration, videoWidth: this._videoWidth, videoHeight: this._videoHeight })
  }

  async stop () {
    this.#stopTicker()
    this.#loadedSource = null
    this._resetMediaState()
  }

  async play () {
    if (!this._ready) return
    if (this._ended) {
      this._ended = false
      this._setTimeBase(0)
    } else {
      this._setTimeBase(this.currentTime)
    }
    this._paused = false
    this.#startTicker()
    this._emit('play')
    this._emit('playing')
  }

  async pause () {
    if (!this._ready) return
    this._setTimeBase(this.currentTime)
    this._paused = true
    this.#stopTicker()
    this._emit('pause')
  }

  async seek (seconds) {
    if (!this._ready) return
    const target = Math.max(0, Math.min(this._duration || seconds, Number(seconds) || 0))
    this._ended = false
    this._setTimeBase(target)
    this.#drawFrame()
    this._emit('timeupdate', { currentTime: target })
    this._emit('seeked', { currentTime: target })
  }

  async setRate (rate) {
    const val = Math.max(0.1, Math.min(16, Number(rate) || 1))
    this._setTimeBase(this.currentTime)
    this._playbackRate = val
    this._emit('ratechange', { rate: val })
  }

  async setVolume (percent) {
    this._volume = Math.max(0, Math.min(300, Number(percent) || 0))
  }

  async setMute (muted) {
    this._muted = !!muted
  }

  async selectAudioTrack (id) {
    const targetId = Number(id)
    this._tracks = {
      ...this._tracks,
      audio: this._tracks.audio.map((t) => ({ ...t, selected: t.id === targetId }))
    }
    this._emit('trackschange', this._tracks)
  }

  async selectVideoTrack (id) {
    const targetId = Number(id)
    this._tracks = {
      ...this._tracks,
      video: this._tracks.video.map((t) => ({ ...t, selected: t.id === targetId }))
    }
    this._emit('trackschange', this._tracks)
  }

  async selectSubtitleTrack (idOrNo) {
    const off = idOrNo === 'no' || idOrNo === -1 || idOrNo == null
    const targetId = off ? -1 : Number(idOrNo)
    this._tracks = {
      ...this._tracks,
      sub: this._tracks.sub.map((t) => ({ ...t, selected: !off && t.id === targetId }))
    }
    this._emit('trackschange', this._tracks)
  }

  async addExternalSubtitle (source, select = true) {
    const id = ++this.#nextSubId
    const title = String(source?.name || 'External').replace(/\.[^.]+$/, '')
    const track = {
      id,
      type: 'sub',
      lang: '',
      language: '',
      title,
      name: title,
      label: title,
      codec: 'ass',
      isDefault: false,
      isForced: false,
      isExternal: true,
      selected: !!select
    }
    const nextSubs = this._tracks.sub.map((t) => (select ? { ...t, selected: false } : t))
    nextSubs.push(track)
    this._tracks = { ...this._tracks, sub: nextSubs }
    this._emit('trackschange', this._tracks)
    return track
  }

  async selectSecondarySubtitleTrack (idOrNo) {
    const off = idOrNo === 'no' || idOrNo === -1 || idOrNo == null
    this._secondarySubId = off ? 'no' : Number(idOrNo)
  }

  async setSubtitleDelay (seconds) {
    this.#subDelay = Number(seconds) || 0
  }

  async setAudioDelay (seconds) {
    this._audioDelay = Math.max(-10, Math.min(10, Number(seconds) || 0))
  }

  async setSubtitleStyle (opts = {}) {
    if (opts.scale !== undefined && Number.isFinite(Number(opts.scale))) {
      this._subScale = Math.max(0.2, Math.min(3, Number(opts.scale)))
    }
    if (opts.pos !== undefined && Number.isFinite(Number(opts.pos))) {
      this._subPos = Math.max(0, Math.min(150, Math.round(Number(opts.pos))))
    }
  }

  async setVideoFit (fit) {
    this.#fit = fit === 'cover' ? 'cover' : 'contain'
  }

  async setDeband (enabled) {
    this.#deband = !!enabled
  }

  async setShaderPreset (preset = 'off', customShaders = [], _opts = {}) {
    const def = getShaderPreset(preset)
    this._shaderPreset = def.id
    this._customShaders = Array.isArray(customShaders) ? [...customShaders] : []
    return { preset: def }
  }

  async setAudioNormMode (mode = 'off', _opts = {}) {
    this._audioNormMode = ['off', 'balanced', 'night', 'auto-night'].includes(mode) ? mode : 'off'
    return { applied: true, effective: this._audioNormMode }
  }

  async setHwdecMode (mode = 'auto') {
    this._hwdecMode = mode === 'software' ? 'software' : 'auto'
  }

  async setSmoothMotion (enabled) {
    this._smoothMotion = !!enabled
  }

  async setVideoEq (eq = {}) {
    this._videoEq = { ...(this._videoEq || {}), ...eq }
  }

  async setToneMapping (mode = 'auto') {
    this._toneMapping = ['auto', 'bt.2446a', 'spline', 'reinhard', 'clip'].includes(mode) ? mode : 'auto'
  }

  async setAudioDevice (device = 'auto') {
    this._audioDevice = String(device || 'auto')
  }

  async getAudioDevices () {
    return [
      { name: 'auto', description: 'System default' },
      { name: 'wasapi/headphones', description: 'Headphones' }
    ]
  }

  async setAudioChannels (mode = 'auto') {
    this._audioChannels = ['auto', 'stereo', 'mono'].includes(mode) ? mode : 'auto'
  }

  async setAudioEq (preset = 'flat') {
    this._audioEq = ['flat', 'vocal', 'bass', 'cinema', 'soft'].includes(preset) ? preset : 'flat'
  }

  async setSecondarySubStyle (opts = {}) {
    this._secondarySubStyle = { ...(this._secondarySubStyle || {}), ...(opts || {}) }
  }

  async getSubtitleText () {
    return { primary: this._mockSubText || 'Sample subtitle line', secondary: this._mockSecondarySubText || '' }
  }

  async setVideoAspect (aspect = 'auto') {
    const mapped = aspect === 'fit' ? 'auto' : aspect
    this._videoAspect = ['auto', '16:9', '4:3', 'fill'].includes(mapped) ? mapped : 'auto'
  }

  async frameStep (dir = 1) {
    this._paused = true
    const delta = dir < 0 ? -(1 / 24) : (1 / 24)
    this._setTimeBase(Math.max(0, Math.min(this._duration || 9999, this.currentTime + delta)))
  }

  async setAbLoop (action = 'cycle') {
    if (action === 'clear') {
      this._abLoop = { a: null, b: null }
    } else if (action === 'set-a' || (action === 'cycle' && this._abLoop.a == null)) {
      this._abLoop = { a: this.currentTime, b: null }
    } else if (action === 'set-b' || (action === 'cycle' && this._abLoop.b == null)) {
      this._abLoop = { a: this._abLoop.a ?? 0, b: Math.max(this.currentTime, (this._abLoop.a ?? 0) + 0.25) }
    } else {
      this._abLoop = { a: null, b: null }
    }
    return this._abLoop
  }

  async setMatchFrameRate (enabled) {
    this._matchFrameRate = !!enabled
  }

  async getStats () {
    return {
      fps: 23.976,
      presented: this.#presented,
      dropped: 0,
      processingMs: 1.2,
      viewportWidth: this.#canvas?.clientWidth || 1280,
      viewportHeight: this.#canvas?.clientHeight || 720,
      videoWidth: this._videoWidth,
      videoHeight: this._videoHeight,
      bufferSec: Math.max(0, Math.round(this._duration - this.currentTime)),
      speed: this._playbackRate,
      hwdec: 'mock',
      videoCodec: 'hevc',
      audioCodec: 'flac',
      pixelFormat: 'yuv420p10le',
      hdr: false
    }
  }

  async destroy () {
    this.#stopTicker()
    this.#canvas = null
    this.#ctx = null
    await super.destroy()
  }
}
