/**
 * Base class for Shiro's unified `libmpv` player engine adapters (Electron, Android, Mock).
 *
 * Keeps synchronous live mirrors of playback state (`currentTime`, `duration`, `paused`, `ready`,
 * `tracks`, `chapters`) so Syncplay drift math, Svelte HUD reactivity, and scrobbling never block
 * on async IPC round-trips.
 */
export class BasePlayerEngine extends EventTarget {
  _baseTime = 0
  _baseTimeAt = 0
  _duration = 0
  _paused = true
  _ended = false
  _ready = false
  _hasFrame = false
  _buffering = false
  _playbackRate = 1
  _videoWidth = 0
  _videoHeight = 0
  _tracks = { video: [], audio: [], sub: [] }
  _chapters = []
  _volume = 100
  _muted = false
  _secondarySubId = 'no'
  _audioDelay = 0
  _subScale = 1
  _subPos = 100
  _shaderPreset = 'off'
  _audioNormMode = 'off'
  _videoAspect = 'auto'
  _abLoop = { a: null, b: null }
  _matchFrameRate = true
  _destroyed = false
  _backendInfo = { backend: 'unknown', sharedTexture: false, hdrSupported: false }

  _now () {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now()
  }

  /**
   * Monotonically interpolated playback position in seconds.
   * Exact on seek/pause/buffering and smoothly advances at `playbackRate` between mpv property pushes.
   */
  get currentTime () {
    if (!this._ready) return this._baseTime
    if (this._paused || this._buffering || this._ended || !this._baseTimeAt) {
      return this._baseTime
    }
    const elapsedSec = Math.max(0, (this._now() - this._baseTimeAt) / 1000)
    // Cap extrapolation at 0.75s so a stalled stream never drifts ahead of mpv.
    const next = this._baseTime + Math.min(elapsedSec, 0.75) * (this._playbackRate || 1)
    return this._duration > 0 ? Math.min(this._duration, next) : next
  }

  get duration () { return this._duration }
  get paused () { return this._paused }
  get ended () { return this._ended }
  get ready () { return this._ready }
  get hasFrame () { return this._hasFrame }
  get buffering () { return this._buffering }
  get playbackRate () { return this._playbackRate }
  get videoWidth () { return this._videoWidth }
  get videoHeight () { return this._videoHeight }
  get tracks () { return this._tracks }
  get chapters () { return this._chapters }
  get volume () { return this._volume }
  get muted () { return this._muted }
  get backendInfo () { return this._backendInfo }
  get destroyed () { return this._destroyed }

  get activeAudioId () {
    return this._tracks.audio.find((t) => t.selected)?.id ?? null
  }

  get activeVideoId () {
    return this._tracks.video.find((t) => t.selected)?.id ?? null
  }

  get activeSubId () {
    const subs = this._tracks.sub
    const explicitPrimary = subs.find((t) => t.selected && t.mainSelection === 0)
    if (explicitPrimary) return explicitPrimary.id
    if (subs.some((t) => t.selected && t.mainSelection != null)) return 'no'
    const secId = this._secondarySubId !== 'no' && this._secondarySubId != null ? Number(this._secondarySubId) : null
    const sel = subs.find((t) => t.selected && (secId == null || Number(t.id) !== secId))
    return sel ? sel.id : 'no'
  }

  get activeSecondarySubId () { return this._secondarySubId }
  get audioDelay () { return this._audioDelay }
  get subScale () { return this._subScale }
  get subPos () { return this._subPos }
  get shaderPreset () { return this._shaderPreset }
  get audioNormMode () { return this._audioNormMode }
  get videoAspect () { return this._videoAspect }
  get abLoop () { return this._abLoop }
  get hwdecMode () { return this._hwdecMode || 'auto' }
  get smoothMotion () { return Boolean(this._smoothMotion) }
  get matchFrameRate () { return this._matchFrameRate }

  _setTimeBase (seconds) {
    const val = Number(seconds)
    if (!Number.isFinite(val) || val < 0) return
    this._baseTime = val
    this._baseTimeAt = this._now()
  }

  _resetMediaState () {
    this._baseTime = 0
    this._baseTimeAt = 0
    this._duration = 0
    this._paused = true
    this._ended = false
    this._ready = false
    this._hasFrame = false
    this._buffering = false
    this._videoWidth = 0
    this._videoHeight = 0
    this._tracks = { video: [], audio: [], sub: [] }
    this._chapters = []
    this._secondarySubId = 'no'
    this._audioDelay = 0
    this._abLoop = { a: null, b: null }
  }

  _emit (type, detail = undefined) {
    if (this._destroyed) return
    this.dispatchEvent(new CustomEvent(type, { detail }))
  }

  // Abstract lifecycle & control methods implemented by platform adapters:
  async mount (_containerEl, _opts = {}) {}
  async unmount () {}
  async destroy () { this._destroyed = true }
  setViewport (_rect) {}
  async load (_source) {}
  async stop () { this._resetMediaState() }
  async play () {}
  async pause () {}
  async seek (_seconds, _mode = 'exact') {}
  async seekRelative (deltaSeconds, mode = 'exact') {
    const target = Math.max(0, this.currentTime + (Number(deltaSeconds) || 0))
    const clamped = this._duration > 0 ? Math.min(this._duration, target) : target
    return this.seek(clamped, mode)
  }
  async setRate (_rate) {}
  async setVolume (_percent0To300) {}
  async setMute (_muted) {}
  async selectAudioTrack (_id) {}
  async selectVideoTrack (_id) {}
  async selectSubtitleTrack (_idOrNo) {}
  async selectSecondarySubtitleTrack (_idOrNo) {}
  async addExternalSubtitle (_source, _select = true) { return null }
  async addExternalAudio (_source, _select = false) { return null }
  async setSubtitleDelay (_seconds) {}
  async setSecondarySubtitleDelay (_seconds) {}
  async setAudioDelay (_seconds) {}
  async setSubtitleStyle (_opts) {}
  async setVideoFit (_fit) {}
  async setDeband (_enabled) {}
  async setShaderPreset (_preset, _customShaders = [], _opts = {}) {}
  async setAudioNormMode (_mode, _opts = {}) {}
  async setVideoAspect (_aspect) {}
  async setHwdecMode (_mode) {}
  async setSmoothMotion (_enabled) {}
  async setVideoEq (_eq) {}
  async setToneMapping (_mode) {}
  async setAudioDevice (_dev) {}
  async getAudioDevices () { return [] }
  async setAudioChannels (_mode) {}
  async setAudioEq (_preset) {}
  async setSecondarySubStyle (_opts) {}
  async getSubtitleText () { return { primary: '', secondary: '' } }
  async setScreenBrightness (_level) {}
  async frameStep (_dir = 1) {}
  async setAbLoop (_action) {}
  /** Loading clears the loop: set again for the same video, in the engine's own time (below 0: before the start of this stream). */
  async restoreAbLoop (loop) { this._abLoop = { a: loop?.a ?? null, b: loop?.b ?? null } }
  async setMatchFrameRate (_enabled) {}
  async screenshot (_opts = { includeSubs: true }) { return null }
  async getStats () {
    return {
      fps: 0,
      presented: 0,
      dropped: 0,
      processingMs: 0,
      viewportWidth: 0,
      viewportHeight: 0,
      videoWidth: this._videoWidth,
      videoHeight: this._videoHeight,
      bufferSec: 0,
      speed: this._playbackRate,
      hwdec: 'none',
      videoCodec: '',
      audioCodec: '',
      pixelFormat: '',
      hdr: false
    }
  }
  async getThumbnail (_source, _timeSec, _width = 200) { return null }
  getCanvas () { return null }
}
