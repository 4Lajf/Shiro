import { BasePlayerEngine } from '../baseEngine.js'
import { resolveShaderPresetSpec } from '../shaders.js'
import { MPV } from '@/modules/bridge.js'
import { normalizeMpvTrackList, normalizeMpvChapterList } from '../trackMatcher.js'

function resolveEffectiveAudioNorm (mode) {
  const clean = ['off', 'balanced', 'night', 'auto-night'].includes(mode) ? mode : 'off'
  if (clean !== 'auto-night') return clean
  const hour = new Date().getHours()
  return (hour >= 22 || hour < 7) ? 'night' : 'off'
}

/**
 * Electron Desktop `PlayerEngine` adapter backed by `electron-libmpv` + Electron 45 `sharedTexture`
 * zero-copy rendering onto a DOM `<canvas>`.
 */
export class ElectronMpvAdapter extends BasePlayerEngine {
  #canvas = null
  #container = null
  #resizeObserver = null
  #unsubEvent = null
  #unsubFrame = null
  #frameListeners = new Set()
  #lastWidth = 0
  #lastHeight = 0
  #canvasId = 'shiru-mpv-canvas'
  #loadedUrl = ''
  #fileLoaded = false
  #seeking = false
  #mounted = false
  #loadGen = 0
  #pendingStartFiles = 0

  constructor (opts = {}) {
    super()
    if (opts.canvasId) this.#canvasId = opts.canvasId
  }

  onFrameRendered (fn) {
    if (typeof fn !== 'function') return () => {}
    this.#frameListeners.add(fn)
    return () => this.#frameListeners.delete(fn)
  }

  getCanvas () {
    return this.#canvas
  }

  async mount (containerEl, opts = {}) {
    if (this._destroyed) return
    this.#container = containerEl || null
    if (opts.canvasId) this.#canvasId = opts.canvasId
    this.#canvas = (typeof document !== 'undefined' && document.getElementById(this.#canvasId))
      || containerEl?.querySelector?.('canvas')
      || null

    const rect = this.#container?.getBoundingClientRect?.() || { width: 1280, height: 720 }
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1
    const initW = Math.max(64, Math.round((rect.width || 1280) * dpr))
    const initH = Math.max(64, Math.round((rect.height || 720) * dpr))
    this.#lastWidth = initW
    this.#lastHeight = initH

    if (this.#canvas) {
      this.#canvas.width = initW
      this.#canvas.height = initH
    }

    MPV.attachCanvas(this.#canvasId)
    this.#unsubEvent?.()
    this.#unsubEvent = MPV.onEvent((ev) => this.#handleMpvEvent(ev))
    this.#unsubFrame?.()
    this.#unsubFrame = MPV.onFrameRendered((meta) => {
      this._hasFrame = true
      for (const fn of this.#frameListeners) {
        try { fn(meta) } catch {}
      }
    })

    const info = await MPV.init({ width: initW, height: initH })
    if (info && typeof info === 'object') {
      this._backendInfo = {
        backend: info.backend || 'libmpv',
        sharedTexture: !!info.sharedTexture,
        hdrSupported: !!info.hdrSupported,
        libmpvPath: info.libmpvPath || ''
      }
      if (info.ok === false && info.error) {
        this._emit('error', { code: 'init', message: info.error })
      }
    }

    if (typeof ResizeObserver !== 'undefined' && this.#container) {
      this.#resizeObserver?.disconnect()
      this.#resizeObserver = new ResizeObserver(() => this.#syncSize())
      this.#resizeObserver.observe(this.#container)
    }
    this.#mounted = true
  }

  #syncSize () {
    if (!this.#container || this._destroyed) return
    const rect = this.#container.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1
    const w = Math.max(64, Math.round(rect.width * dpr))
    const h = Math.max(64, Math.round(rect.height * dpr))
    if (Math.abs(w - this.#lastWidth) < 2 && Math.abs(h - this.#lastHeight) < 2) return
    this.#lastWidth = w
    this.#lastHeight = h
    MPV.resize(w, h)
  }

  #matchesLoadedTarget (reportedPath) {
    const got = String(reportedPath || '').trim()
    const want = String(this.#loadedUrl || '').trim()
    if (!got || !want) return true
    if (got === want) return true
    const norm = (s) => {
      let out = s
      if (/^file:\/\//i.test(out)) {
        out = out.replace(/^file:\/\/\/?/i, '')
        try { out = decodeURIComponent(out) } catch {}
      }
      if (/^[a-z]:[\\/]/i.test(out) || out.startsWith('\\\\')) {
        return out.replace(/\\/g, '/').toLowerCase()
      }
      return out
    }
    return norm(got) === norm(want)
  }

  #handleMpvEvent (ev) {
    if (!ev || this._destroyed) return
    switch (ev.type) {
      case 'start-file':
        if (this.#pendingStartFiles > 0) this.#pendingStartFiles--
        this.#fileLoaded = false
        this._ready = false
        this._ended = false
        break
      case 'file-loaded': {
        if (this.#pendingStartFiles > 0 || (this.#loadGen > 0 && !this.#loadedUrl)) break
        if (ev.path && !this.#matchesLoadedTarget(ev.path)) break
        this.#fileLoaded = true
        this._ready = true
        this._ended = false
        if (Number.isFinite(ev.duration) && ev.duration > 0) this._duration = ev.duration
        if (Number.isFinite(ev.videoWidth) && ev.videoWidth > 0) this._videoWidth = ev.videoWidth
        if (Number.isFinite(ev.videoHeight) && ev.videoHeight > 0) this._videoHeight = ev.videoHeight
        if (Array.isArray(ev.trackList)) {
          this._tracks = normalizeMpvTrackList(ev.trackList)
          this._emit('trackschange', this._tracks)
        }
        if (Array.isArray(ev.chapterList)) {
          this._chapters = normalizeMpvChapterList(ev.chapterList, this._duration)
          this._emit('chapterschange', this._chapters)
        }
        this._emit('loadedmetadata', {
          duration: this._duration,
          videoWidth: this._videoWidth,
          videoHeight: this._videoHeight
        })
        break
      }
      case 'playback-restart': {
        if (this.#pendingStartFiles > 0) break
        if (Number.isFinite(ev.timePos)) this._setTimeBase(ev.timePos)
        const wasSeeking = this.#seeking
        this.#seeking = false
        if (this._buffering) {
          this._buffering = false
          this._emit('buffering', { buffering: false })
        }
        if (wasSeeking) this._emit('seeked', { currentTime: this.currentTime })
        if (!this._paused) this._emit('playing')
        break
      }
      case 'end-file': {
        if (ev.reason === 'eof' && !this._ended) {
          if (this.#pendingStartFiles > 0) break
          const wasPaused = this._paused
          this._ended = true
          this._paused = true
          if (this._duration > 0) this._setTimeBase(this._duration)
          this._emit('timeupdate', { currentTime: this.currentTime })
          if (!wasPaused) this._emit('pause')
          this._emit('ended')
        } else if (ev.reason === 'error') {
          this.#pendingStartFiles = 0
          const msg = String(ev.error || 'Playback failed')
          let code = 'unknown'
          if (/network|http|connect|timeout|eof|io/i.test(msg)) code = 'network'
          else if (/format|unrecognized|demux|unsupported/i.test(msg)) code = 'unsupported'
          else if (/decode|corrupt/i.test(msg)) code = 'decode'
          this._emit('error', { code, message: msg })
        }
        break
      }
      case 'property-change': {
        const { name, value } = ev
        if ((this.#pendingStartFiles > 0 || !this.#fileLoaded) && (name === 'time-pos' || name === 'duration' || name === 'eof-reached' || name === 'track-list' || name === 'chapter-list')) break
        if (name === 'time-pos' && typeof value === 'number' && Number.isFinite(value)) {
          this._setTimeBase(value)
          this._emit('timeupdate', { currentTime: value })
        } else if (name === 'duration' && typeof value === 'number' && Number.isFinite(value) && value > 0) {
          this._duration = value
          if (this._chapters.length) {
            // Re-cap final chapter end time once accurate duration arrives.
            const last = this._chapters[this._chapters.length - 1]
            if (last) last.end = Math.max(last.start, Math.round(value * 1000))
          }
          this._emit('durationchange', { duration: value })
        } else if (name === 'pause' && typeof value === 'boolean') {
          const changed = this._paused !== value
          this._setTimeBase(this.currentTime)
          this._paused = value
          if (!value) this._ended = false
          if (changed) {
            this._emit(value ? 'pause' : 'play')
            if (!value && !this._buffering) this._emit('playing')
          }
        } else if (name === 'eof-reached' && typeof value === 'boolean') {
          if (value && !this._ended) {
            const wasPaused = this._paused
            this._ended = true
            this._paused = true
            if (this._duration > 0) this._setTimeBase(this._duration)
            this._emit('timeupdate', { currentTime: this.currentTime })
            if (!wasPaused) this._emit('pause')
            this._emit('ended')
          } else if (!value && this._ended) {
            this._ended = false
          }
        } else if (name === 'paused-for-cache' && typeof value === 'boolean') {
          if (this._buffering !== value) {
            this._setTimeBase(this.currentTime)
            this._buffering = value
            this._emit('buffering', { buffering: value })
            if (!value && !this._paused) this._emit('playing')
          }
        } else if (name === 'speed' && typeof value === 'number' && Number.isFinite(value)) {
          this._setTimeBase(this.currentTime)
          this._playbackRate = value
          this._emit('ratechange', { rate: value })
        } else if (name === 'track-list' && Array.isArray(value)) {
          this._tracks = normalizeMpvTrackList(value)
          this._emit('trackschange', this._tracks)
        } else if (name === 'chapter-list' && Array.isArray(value)) {
          this._chapters = normalizeMpvChapterList(value, this._duration)
          this._emit('chapterschange', this._chapters)
        } else if (name === 'video-params' && value && typeof value === 'object') {
          const w = Number(value.dw || value.w) || 0
          const h = Number(value.dh || value.h) || 0
          if (w > 0 && h > 0) {
            const changed = this._videoWidth !== w || this._videoHeight !== h
            this._videoWidth = w
            this._videoHeight = h
            if (changed) this._emit('videoresize', { videoWidth: w, videoHeight: h })
          }
        }
        break
      }
    }
  }

  async load (source) {
    if (!source || (!source.url && !source.localPath)) return this.stop()
    const gen = ++this.#loadGen
    this.#pendingStartFiles = 1
    this._resetMediaState()
    this.#fileLoaded = false
    this.#seeking = false
    this.#loadedUrl = source.localPath || source.url
    this._buffering = true
    this._emit('buffering', { buffering: true })
    // Clear any leftover A-B loop from a previous episode.
    MPV.setProperty('ab-loop-a', 'no').catch?.(() => {})
    MPV.setProperty('ab-loop-b', 'no').catch?.(() => {})

    const res = await MPV.load({
      url: source.url || '',
      localPath: source.localPath || '',
      headers: source.headers || null,
      startTime: Number(source.startTime) > 0 ? Number(source.startTime) : 0
    })
    if (res && res.ok === false) {
      if (gen === this.#loadGen) this.#pendingStartFiles = 0
      if (gen !== this.#loadGen || this._destroyed) return
      this._buffering = false
      this._emit('buffering', { buffering: false })
      this._emit('error', { code: res.code || 'unsupported', message: res.error || 'Could not load video' })
    }
  }

  async stop () {
    this.#loadGen++
    this.#pendingStartFiles = 0
    this.#loadedUrl = ''
    this.#fileLoaded = false
    this.#seeking = false
    this._resetMediaState()
    await MPV.stop()
    if (this.#canvas) {
      const ctx = this.#canvas.getContext?.('2d')
      if (ctx) ctx.clearRect(0, 0, this.#canvas.width, this.#canvas.height)
    }
  }

  async play () {
    if (this._ended && this.#loadedUrl) {
      this._ended = false
      await this.seek(0, 'exact')
    }
    await MPV.setProperty('pause', false)
  }

  async pause () {
    await MPV.setProperty('pause', true)
  }

  async seek (seconds, mode = 'exact') {
    if (!this.#fileLoaded && !this._ready) return
    const target = Math.max(0, Number(seconds) || 0)
    const clamped = this._duration > 0 ? Math.min(this._duration, target) : target
    this.#seeking = true
    if (!(this._duration > 0) || clamped < this._duration - 0.25) this._ended = false
    this._setTimeBase(clamped)
    const flags = mode === 'keyframes' ? 'absolute+keyframes' : 'absolute+exact'
    await MPV.command('seek', String(clamped), flags)
  }

  async setRate (rate) {
    const val = Math.max(0.1, Math.min(16, Number(rate) || 1))
    this._playbackRate = val
    await MPV.setProperty('speed', val)
  }

  async setVolume (percent0To300) {
    const val = Math.max(0, Math.min(300, Number(percent0To300) || 0))
    this._volume = val
    await MPV.setProperty('volume', val)
  }

  async setMute (muted) {
    const flag = !!muted
    this._muted = flag
    await MPV.setProperty('mute', flag)
  }

  async selectAudioTrack (id) {
    if (id == null) return
    await MPV.setProperty('aid', id === 'no' ? 'no' : Number(id))
  }

  async selectVideoTrack (id) {
    if (id == null) return
    await MPV.setProperty('vid', id === 'no' ? 'no' : Number(id))
  }

  async selectSubtitleTrack (idOrNo) {
    const off = idOrNo === 'no' || idOrNo === -1 || idOrNo == null
    await MPV.setProperty('sid', off ? 'no' : Number(idOrNo))
  }

  async selectSecondarySubtitleTrack (idOrNo) {
    const off = idOrNo === 'no' || idOrNo === -1 || idOrNo == null
    this._secondarySubId = off ? 'no' : Number(idOrNo)
    await MPV.setProperty('secondary-sid', off ? 'no' : Number(idOrNo))
    await MPV.setProperty('secondary-sub-visibility', !off)
  }

  async addExternalSubtitle (source, select = true) {
    if (!source) return null
    const prevIds = new Set(this._tracks.sub.map((t) => t.id))
    const flags = select ? 'select' : 'auto'
    if (source.content != null) {
      await MPV.addSubtitleContent({
        content: String(source.content),
        name: String(source.name || 'Subtitle.ass'),
        select: !!select
      })
    } else {
      const target = source.path || source.url
      if (!target) return null
      const title = source.name ? String(source.name).replace(/\.[^.]+$/, '') : ''
      const args = ['sub-add', target, flags]
      if (title) args.push(title)
      await MPV.command(...args)
    }
    // Wait briefly for mpv to expose the newly added subtitle track ID so callers can target it (e.g. Dual Sub).
    for (let i = 0; i < 6; i++) {
      const rawTracks = await MPV.getProperty('track-list', 'node').catch(() => null)
      if (Array.isArray(rawTracks)) {
        const normalized = normalizeMpvTrackList(rawTracks)
        const added = normalized.sub.find((t) => !prevIds.has(t.id))
        if (added) {
          this._tracks = normalized
          this._emit('trackschange', this._tracks)
          return added
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 60))
    }
    const fallback = this._tracks.sub.find((t) => !prevIds.has(t.id))
    return fallback || null
  }

  async setSubtitleDelay (seconds) {
    await MPV.setProperty('sub-delay', Number(seconds) || 0)
  }

  async setAudioDelay (seconds) {
    const val = Math.max(-10, Math.min(10, Number(seconds) || 0))
    this._audioDelay = val
    await MPV.setProperty('audio-delay', val)
  }

  async setSubtitleStyle (opts = {}) {
    if (opts.font !== undefined) {
      await MPV.setProperty('sub-font', opts.font || 'Roboto Medium')
    }
    if (opts.missingFont !== undefined) {
      await MPV.setProperty('sub-font-provider', opts.missingFont ? 'auto' : 'none')
    }
    if (opts.disableBlur !== undefined) {
      await MPV.setProperty('sub-ass-style-overrides', opts.disableBlur ? 'Blur=0' : '')
    }
    if (opts.scale !== undefined && Number.isFinite(Number(opts.scale))) {
      const clamped = Math.max(0.2, Math.min(3, Number(opts.scale)))
      this._subScale = clamped
      await MPV.setProperty('sub-scale', clamped)
    }
    if (opts.pos !== undefined && Number.isFinite(Number(opts.pos))) {
      const clampedPos = Math.max(0, Math.min(150, Math.round(Number(opts.pos))))
      this._subPos = clampedPos
      await MPV.setProperty('sub-pos', clampedPos)
    }
    if (opts.bgOpacity !== undefined && Number.isFinite(Number(opts.bgOpacity))) {
      const alpha = Math.max(0, Math.min(1, Number(opts.bgOpacity)))
      await MPV.setProperty('sub-back-color', `0/0/0/${alpha.toFixed(2)}`)
    }
    if (opts.assOverride !== undefined) {
      const mode = ['no', 'scale', 'force'].includes(opts.assOverride) ? opts.assOverride : 'no'
      await MPV.setProperty('sub-ass-override', mode)
    }
  }

  async setVideoFit (fit) {
    return this.setVideoAspect(fit === 'cover' ? 'fill' : 'auto')
  }

  async setVideoAspect (aspect = 'auto') {
    const mapped = aspect === 'fit' ? 'auto' : aspect
    const clean = ['auto', '16:9', '4:3', 'fill'].includes(mapped) ? mapped : 'auto'
    this._videoAspect = clean
    if (clean === 'fill') {
      await MPV.setProperty('video-aspect-override', '-1')
      await MPV.setProperty('panscan', 1.0)
    } else if (clean === 'auto') {
      await MPV.setProperty('video-aspect-override', '-1')
      await MPV.setProperty('panscan', 0.0)
    } else {
      await MPV.setProperty('panscan', 0.0)
      await MPV.setProperty('video-aspect-override', clean)
    }
  }

  async setAudioNormMode (mode = 'off', opts = {}) {
    const clean = ['off', 'balanced', 'night', 'auto-night'].includes(mode) ? mode : 'off'
    this._audioNormMode = clean
    const effective = resolveEffectiveAudioNorm(clean)
    const rc = await MPV.setProperty('shiru-audio-norm', {
      mode: effective,
      dialogueBoost: Boolean(opts?.dialogueBoost)
    })
    return { applied: rc === undefined || rc >= 0, effective }
  }

  async setHwdecMode (mode = 'auto') {
    const clean = mode === 'software' ? 'software' : 'auto'
    this._hwdecMode = clean
    await MPV.setProperty('shiru-hwdec-mode', clean)
  }

  async setSmoothMotion (enabled) {
    this._smoothMotion = !!enabled
    await MPV.setProperty('shiru-smooth-motion', !!enabled)
  }

  async setVideoEq (eq = {}) {
    await MPV.setProperty('shiru-video-eq', eq)
  }

  async setToneMapping (mode = 'auto') {
    const clean = ['auto', 'bt.2446a', 'spline', 'reinhard', 'clip'].includes(mode) ? mode : 'auto'
    this._toneMapping = clean
    await MPV.setProperty('shiru-tone-mapping', clean)
  }

  async setAudioDevice (device = 'auto') {
    const clean = String(device || 'auto').trim() || 'auto'
    this._audioDevice = clean
    await MPV.setProperty('shiru-audio-device', clean)
  }

  async getAudioDevices () {
    const list = await MPV.getAudioDevices().catch(() => [])
    return Array.isArray(list) ? list : []
  }

  async frameStep (dir = 1) {
    await MPV.command(dir < 0 ? 'frame-back-step' : 'frame-step')
  }

  async setAbLoop (action = 'cycle') {
    if (action === 'clear') {
      this._abLoop = { a: null, b: null }
      await MPV.setProperty('ab-loop-a', 'no')
      await MPV.setProperty('ab-loop-b', 'no')
      return this._abLoop
    }
    const now = Number(this.currentTime) || 0
    if (action === 'set-a' || (action === 'cycle' && this._abLoop.a == null)) {
      this._abLoop = { a: now, b: null }
      await MPV.setProperty('ab-loop-a', now)
      await MPV.setProperty('ab-loop-b', 'no')
    } else if (action === 'set-b' || (action === 'cycle' && this._abLoop.b == null)) {
      const a = this._abLoop.a ?? 0
      const b = Math.max(now, a + 0.25)
      if (this._abLoop.a == null) await MPV.setProperty('ab-loop-a', a)
      this._abLoop = { a, b }
      await MPV.setProperty('ab-loop-b', b)
    } else {
      this._abLoop = { a: null, b: null }
      await MPV.setProperty('ab-loop-a', 'no')
      await MPV.setProperty('ab-loop-b', 'no')
    }
    return this._abLoop
  }

  async setDeband (enabled) {
    await MPV.setProperty('deband', !!enabled)
  }

  async setShaderPreset (preset = 'off', customShaders = [], opts = {}) {
    const spec = resolveShaderPresetSpec(preset, {
      quality: opts?.quality === 'hq' ? 'hq' : 'fast',
      videoHeight: Number(opts?.videoHeight) || this._videoHeight || 1080
    })
    const list = Array.isArray(customShaders) ? customShaders.filter((x) => typeof x === 'string' && x.trim()) : []
    this._shaderPreset = spec.preset.id
    await MPV.setProperty('shiru-shader-preset', {
      preset: spec.preset.id,
      customShaders: list,
      quality: spec.tier,
      videoHeight: Number(opts?.videoHeight) || this._videoHeight || 1080
    })
    return spec
  }

  async setMatchFrameRate (enabled) {
    this._matchFrameRate = !!enabled
  }

  async setAudioChannels (mode = 'auto') {
    const clean = ['auto', 'stereo', 'mono'].includes(mode) ? mode : 'auto'
    this._audioChannels = clean
    await MPV.setProperty('shiru-audio-channels', clean)
  }

  async setAudioEq (preset = 'flat') {
    const clean = ['flat', 'vocal', 'bass', 'cinema', 'soft'].includes(preset) ? preset : 'flat'
    this._audioEq = clean
    await MPV.setProperty('shiru-audio-eq', clean)
  }

  async setSecondarySubStyle (opts = {}) {
    await MPV.setProperty('shiru-secondary-sub-style', opts || {})
  }

  async getSubtitleText () {
    const res = await MPV.getSubtitleText().catch(() => null)
    return {
      primary: typeof res?.primary === 'string' ? res.primary : '',
      secondary: typeof res?.secondary === 'string' ? res.secondary : ''
    }
  }

  async screenshot (opts = { includeSubs: true }) {
    const res = await MPV.screenshot({ includeSubs: opts?.includeSubs !== false })
    if (res?.bytes) return new Uint8Array(res.bytes)
    return null
  }

  async getStats () {
    const raw = await MPV.getStats()
    return {
      fps: Number(raw?.fps) || 0,
      presented: Number(raw?.presented) || 0,
      dropped: Number(raw?.dropped) || 0,
      processingMs: Number(raw?.processingMs) || 0,
      viewportWidth: this.#canvas?.clientWidth || 0,
      viewportHeight: this.#canvas?.clientHeight || 0,
      videoWidth: Number(raw?.videoWidth) || this._videoWidth,
      videoHeight: Number(raw?.videoHeight) || this._videoHeight,
      bufferSec: Number(raw?.bufferSec) || 0,
      speed: Number(raw?.speed) || this._playbackRate,
      hwdec: String(raw?.hwdec || 'no'),
      videoCodec: String(raw?.videoCodec || ''),
      audioCodec: String(raw?.audioCodec || ''),
      pixelFormat: String(raw?.pixelFormat || ''),
      hdr: !!raw?.hdr
    }
  }

  async getThumbnail (source, timeSec, width = 200, priority = 'hover') {
    if (!source) return null
    const res = await MPV.getThumbnail({
      url: source.url || '',
      localPath: source.localPath || '',
      headers: source.headers || null,
      timeSec: Math.max(0, Number(timeSec) || 0),
      width: Math.max(64, Math.min(480, Math.round(Number(width) || 200))),
      priority: priority === 'background' ? 'background' : 'hover'
    })
    if (res?.bytes) return new Uint8Array(res.bytes)
    return null
  }

  async unmount () {
    this.#resizeObserver?.disconnect()
    this.#resizeObserver = null
    this.#unsubEvent?.()
    this.#unsubEvent = null
    this.#unsubFrame?.()
    this.#unsubFrame = null
    this.#frameListeners.clear()
    if (this.#mounted) {
      this.#mounted = false
      MPV.detachCanvas()
    }
    this.#canvas = null
    this.#container = null
  }

  async destroy () {
    await this.stop().catch(() => {})
    await this.unmount()
    await super.destroy()
  }
}
