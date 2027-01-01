import { BasePlayerEngine } from '../baseEngine.js'
import { MPV } from '@/modules/bridge.js'
import { normalizeMpvTrackList, normalizeMpvChapterList } from '../trackMatcher.js'

export function resolveEffectiveAudioNorm (mode) {
  const clean = ['off', 'balanced', 'night', 'auto-night'].includes(mode) ? mode : 'off'
  if (clean !== 'auto-night') return clean
  const hour = new Date().getHours()
  return (hour >= 22 || hour < 7) ? 'night' : 'off'
}

/**
 * Shared libmpv `PlayerEngine` adapter base used by both `ElectronMpvAdapter` and `AndroidMpvAdapter`.
 * Subclasses implement platform-specific mounting/surface lifecycle (`mount`, `unmount`), shader payloads,
 * and platform-only hooks (`_loadedTargetOf`, `_normalizeTargetPath`, `_onFileLoaded`, `_getViewportSize`).
 */
export class MpvAdapterBase extends BasePlayerEngine {
  _container = null
  _resizeObserver = null
  _unsubEvent = null
  _loadedUrl = ''
  _fileLoaded = false
  _seeking = false
  _loadGen = 0
  _pendingStartFiles = 0
  _addingTracks = { sub: Promise.resolve(), audio: Promise.resolve() }

  _loadedTargetOf (source) {
    return source.url || source.localPath
  }

  _normalizeTargetPath (s) {
    let out = s
    if (/^file:\/\//i.test(out)) {
      out = out.replace(/^file:\/\/\/?/i, '')
      try { out = decodeURIComponent(out) } catch {}
    }
    return out.replace(/\\/g, '/')
  }

  _matchesLoadedTarget (reportedPath) {
    const got = String(reportedPath || '').trim()
    const want = String(this._loadedUrl || '').trim()
    if (!got || !want) return true
    if (got === want) return true
    return this._normalizeTargetPath(got) === this._normalizeTargetPath(want)
  }

  _onFileLoaded () {}

  _getViewportSize () {
    return {
      width: this._container?.clientWidth || 0,
      height: this._container?.clientHeight || 0
    }
  }

  _handleMpvEvent (ev) {
    if (!ev || this._destroyed) return
    switch (ev.type) {
      case 'start-file':
        if (this._pendingStartFiles > 0) this._pendingStartFiles--
        this._fileLoaded = false
        this._ready = false
        this._ended = false
        break
      case 'file-loaded': {
        if (this._pendingStartFiles > 0 || (this._loadGen > 0 && !this._loadedUrl)) break
        if (ev.path && !this._matchesLoadedTarget(ev.path)) break
        this._fileLoaded = true
        this._ready = true
        this._onFileLoaded()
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
        if (this._pendingStartFiles > 0) break
        if (Number.isFinite(ev.timePos)) this._setTimeBase(ev.timePos)
        const wasSeeking = this._seeking
        this._seeking = false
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
          if (this._pendingStartFiles > 0) break
          const wasPaused = this._paused
          this._ended = true
          this._paused = true
          if (this._duration > 0) this._setTimeBase(this._duration)
          this._emit('timeupdate', { currentTime: this.currentTime })
          if (!wasPaused) this._emit('pause')
          this._emit('ended')
        } else if (ev.reason === 'error') {
          this._pendingStartFiles = 0
          const msg = String(ev.error || 'Playback failed')
          let code = 'unknown'
          if (/network|http|connect|timeout|eof|io|loading failed|failed to open/i.test(msg)) code = 'network'
          else if (/format|unrecognized|demux|unsupported/i.test(msg)) code = 'unsupported'
          else if (/decode|corrupt/i.test(msg)) code = 'decode'
          this._emit('error', { code, message: msg })
        }
        break
      }
      case 'miniplayer-action':
        this._emit('miniplayer-action', { action: ev.action })
        break
      case 'property-change': {
        const { name, value } = ev
        if ((this._pendingStartFiles > 0 || !this._fileLoaded) && (name === 'time-pos' || name === 'duration' || name === 'eof-reached' || name === 'track-list' || name === 'chapter-list')) break
        if (name === 'time-pos' && typeof value === 'number' && Number.isFinite(value)) {
          this._setTimeBase(value)
          this._emit('timeupdate', { currentTime: value })
        } else if (name === 'duration' && typeof value === 'number' && Number.isFinite(value) && value > 0) {
          this._duration = value
          if (this._chapters.length) {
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
            // Only snap the clock to full duration when playback genuinely reached the end;
            // never jump currentTime to duration on a prematurely cut off stream.
            if (this._duration > 0 && (this._duration - this.currentTime) <= 5) {
              this._setTimeBase(this._duration)
            }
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
    const gen = ++this._loadGen
    this._pendingStartFiles = 1
    this._resetMediaState()
    this._fileLoaded = false
    this._seeking = false
    this._loadedUrl = this._loadedTargetOf(source)
    this._buffering = true
    this._emit('buffering', { buffering: true })
    MPV.setProperty('ab-loop-a', 'no').catch?.(() => {})
    MPV.setProperty('ab-loop-b', 'no').catch?.(() => {})
    MPV.setProperty('secondary-sid', 'no').catch?.(() => {}) // mpv keeps it: the next video would show its second subtitle too

    const res = await MPV.load({
      url: source.url || '',
      localPath: source.localPath || '',
      headers: source.headers || null,
      startTime: Number(source.startTime) > 0 ? Number(source.startTime) : 0
    })
    if (res && res.ok === false) {
      if (gen === this._loadGen) this._pendingStartFiles = 0
      if (gen !== this._loadGen || this._destroyed) return
      this._buffering = false
      this._emit('buffering', { buffering: false })
      this._emit('error', { code: res.code || 'unsupported', message: res.error || 'Could not load video' })
    }
  }

  async _resetForStop () {
    this._loadGen++
    this._pendingStartFiles = 0
    this._loadedUrl = ''
    this._fileLoaded = false
    this._seeking = false
    this._resetMediaState()
  }

  async stop () {
    await this._resetForStop()
    await MPV.stop()
  }

  async play () {
    if (this._ended && this._loadedUrl) {
      this._ended = false
      // A stream cut off part-way goes on where it stopped; only a finished video starts again.
      const cutOff = this._duration - this.currentTime > 15
      await this.seek(cutOff ? this.currentTime : 0, 'exact')
    }
    await MPV.setProperty('pause', false)
  }

  async pause () {
    await MPV.setProperty('pause', true)
  }

  async seek (seconds, mode = 'exact') {
    if (!this._fileLoaded && !this._ready) return
    const target = Math.max(0, Number(seconds) || 0)
    const clamped = this._duration > 0 ? Math.min(this._duration, target) : target
    this._seeking = true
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

  _subtitleSourceTarget (source) {
    return source.url || source.path
  }

  /**
   * One track of a kind at a time: a new track is told by its id being new, so two added at once were both taken for the first.
   * One that waited until another video was loaded is not added to that one.
   * @template T @param {'sub' | 'audio'} kind @param {(isCurrent: () => boolean) => Promise<T | null>} add @returns {Promise<T | null>}
   */
  _addTrackInTurn (kind, add) {
    const gen = this._loadGen
    const isCurrent = () => gen === this._loadGen && !this._destroyed
    const added = this._addingTracks[kind].then(() => isCurrent() ? add(isCurrent) : null)
    this._addingTracks[kind] = added.catch(() => {})
    return added
  }

  async addExternalSubtitle (source, select = true) {
    if (!source) return null
    return this._addTrackInTurn('sub', (isCurrent) => this._addExternalSubtitle(source, select, isCurrent))
  }

  async _addExternalSubtitle (source, select, isCurrent) {
    const prevIds = new Set(this._tracks.sub.map((t) => t.id))
    if (source.content != null) {
      const res = await MPV.addSubtitleContent({
        content: String(source.content),
        name: String(source.name || 'Subtitle.ass'),
        select: !!select
      })
      if (res?.ok === false) return null // refused: no track will come
    } else {
      const target = this._subtitleSourceTarget(source)
      if (!target) return null
      const flags = select ? 'select' : 'auto'
      const title = source.name ? String(source.name).replace(/\.[^.]+$/, '') : ''
      const args = ['sub-add', target, flags]
      if (title) args.push(title)
      await MPV.command(...args)
    }
    // A file the player took can need a moment to be read: null is for one that gives no track.
    const tries = source.content != null ? 40 : 6
    for (let i = 0; i < tries; i++) {
      const rawTracks = await MPV.getProperty('track-list', 'node').catch(() => null)
      if (!isCurrent()) return null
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

  async addExternalAudio (source, select = false) {
    if (!source) return null
    return this._addTrackInTurn('audio', (isCurrent) => this._addExternalAudio(source, select, isCurrent))
  }

  async _addExternalAudio (source, select, isCurrent) {
    const target = this._subtitleSourceTarget(source)
    if (!target) return null
    const prevIds = new Set(this._tracks.audio.map((t) => t.id))
    const flags = select ? 'select' : 'auto'
    const title = String(source.label || source.name || '').replace(/\.[^.]+$/, '').trim()
    const lang = String(source.language || source.lang || '').trim()
    const args = ['audio-add', target, flags]
    if (title || lang) args.push(title)
    if (lang) args.push(lang)
    await MPV.command(...args)
    for (let i = 0; i < 40; i++) {
      const rawTracks = await MPV.getProperty('track-list', 'node').catch(() => null)
      if (!isCurrent()) return null
      if (Array.isArray(rawTracks)) {
        const normalized = normalizeMpvTrackList(rawTracks)
        const added = normalized.audio.find((t) => !prevIds.has(t.id))
        if (added) {
          this._tracks = normalized
          this._emit('trackschange', this._tracks)
          return added
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    const fallback = this._tracks.audio.find((t) => !prevIds.has(t.id))
    return fallback || null
  }

  async setSubtitleDelay (seconds) {
    await MPV.setProperty('sub-delay', Number(seconds) || 0)
  }

  async setSecondarySubtitleDelay (seconds) {
    await MPV.setProperty('secondary-sub-delay', Number(seconds) || 0).catch(() => {})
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

    const scale = opts.scale !== undefined && Number.isFinite(Number(opts.scale))
      ? Math.max(0.2, Math.min(3, Number(opts.scale)))
      : (Number.isFinite(this._subScale) ? this._subScale : 1)
    const pos = opts.pos !== undefined && Number.isFinite(Number(opts.pos))
      ? Math.max(0, Math.min(150, Math.round(Number(opts.pos))))
      : (Number.isFinite(this._subPos) ? this._subPos : 100)
    const alpha = opts.bgOpacity !== undefined && Number.isFinite(Number(opts.bgOpacity))
      ? Math.max(0, Math.min(1, Number(opts.bgOpacity)))
      : (Number.isFinite(this._subBgOpacity) ? this._subBgOpacity : 0)
    const disableBlur = opts.disableBlur !== undefined ? Boolean(opts.disableBlur) : Boolean(this._subDisableBlur)
    const requestedOverride = opts.assOverride !== undefined
      ? (['no', 'scale', 'force'].includes(opts.assOverride) ? opts.assOverride : 'no')
      : (this._subAssOverride || 'no')

    this._subScale = scale
    this._subPos = pos
    this._subBgOpacity = alpha
    this._subDisableBlur = disableBlur
    this._subAssOverride = requestedOverride

    const needsBox = alpha > 0.005
    const needsPos = pos !== 100
    const needsScale = Math.abs(scale - 1) > 0.01

    // In libmpv, `sub-ass-override=no` ignores `sub-scale`, `sub-pos`, `sub-back-color`, and
    // `sub-ass-style-overrides` on ASS/SSA tracks (most anime MKVs). Automatically upgrade the
    // effective override mode whenever the user customizes size, position, background box, or blur
    // so settings take effect immediately while keeping untouched ASS tracks at `no`.
    let effectiveOverride = requestedOverride
    if (effectiveOverride === 'no') {
      if (needsBox || needsPos) effectiveOverride = 'yes'
      else if (needsScale || disableBlur) effectiveOverride = 'scale'
    } else if (effectiveOverride === 'scale' && (needsBox || needsPos)) {
      effectiveOverride = 'yes'
    }

    const styleOverrides = []
    if (disableBlur) styleOverrides.push('Blur=0')
    if (needsBox && effectiveOverride !== 'force') {
      // ASS `&HAABBGGRR` alpha is inverted (`00` = opaque, `FF` = transparent).
      const assAlpha = Math.round((1 - alpha) * 255).toString(16).toUpperCase().padStart(2, '0')
      styleOverrides.push('BorderStyle=3', `BackColour=&H${assAlpha}000000`, 'Outline=0', 'Shadow=0')
    }

    await MPV.setProperty('sub-scale', scale)
    await MPV.setProperty('sub-pos', pos)
    await MPV.setProperty('sub-border-style', needsBox ? 'background-box' : 'outline-and-shadow')
    await MPV.setProperty('sub-back-color', needsBox ? `0/0/0/${alpha.toFixed(2)}` : '0/0/0/0')
    await MPV.setProperty('sub-ass-force-margins', needsPos ? 'yes' : 'no')
    await MPV.setProperty('sub-ass-style-overrides', styleOverrides.join(','))
    await MPV.setProperty('sub-ass-override', effectiveOverride)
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
    const rc = await MPV.setProperty('shiro-audio-norm', {
      mode: effective,
      dialogueBoost: Boolean(opts?.dialogueBoost)
    })
    return { applied: rc === undefined || rc >= 0, effective }
  }

  async setHwdecMode (mode = 'auto') {
    const clean = mode === 'software' ? 'software' : 'auto'
    this._hwdecMode = clean
    await MPV.setProperty('shiro-hwdec-mode', clean)
  }

  async setVideoEq (eq = {}) {
    await MPV.setProperty('shiro-video-eq', eq)
  }

  async setToneMapping (mode = 'auto') {
    const clean = ['auto', 'bt.2446a', 'spline', 'reinhard', 'clip'].includes(mode) ? mode : 'auto'
    this._toneMapping = clean
    await MPV.setProperty('shiro-tone-mapping', clean)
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

  async restoreAbLoop (loop) {
    await super.restoreAbLoop(loop)
    const { a, b } = this._abLoop
    const isInStream = a != null && a >= 0
    await MPV.setProperty('ab-loop-a', isInStream ? a.toFixed(3) : 'no')
    await MPV.setProperty('ab-loop-b', isInStream && b != null ? b.toFixed(3) : 'no')
  }

  async setDeband (enabled) {
    await MPV.setProperty('deband', !!enabled)
  }

  async setAudioChannels (mode = 'auto') {
    const clean = ['auto', 'stereo', 'mono'].includes(mode) ? mode : 'auto'
    this._audioChannels = clean
    await MPV.setProperty('shiro-audio-channels', clean)
  }

  async setAudioEq (preset = 'flat') {
    const clean = ['flat', 'vocal', 'bass', 'cinema', 'soft'].includes(preset) ? preset : 'flat'
    this._audioEq = clean
    await MPV.setProperty('shiro-audio-eq', clean)
  }

  async setSecondarySubStyle (opts = {}) {
    await MPV.setProperty('shiro-secondary-sub-style', opts || {})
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
    const vp = this._getViewportSize()
    return {
      fps: Number(raw?.fps) || 0,
      presented: Number(raw?.presented) || 0,
      dropped: Number(raw?.dropped) || 0,
      processingMs: Number(raw?.processingMs) || 0,
      viewportWidth: vp.width,
      viewportHeight: vp.height,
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

  async getThumbnail (source, timeSec, width = 200) {
    if (!source) return null
    const res = await MPV.getThumbnail({
      url: source.url || '',
      localPath: source.localPath || '',
      headers: source.headers || null,
      timeSec: Math.max(0, Number(timeSec) || 0),
      width: Math.max(64, Math.min(480, Math.round(Number(width) || 200)))
    })
    if (res?.bytes) return new Uint8Array(res.bytes)
    return null
  }

  async destroy () {
    await this.stop().catch(() => {})
    await this.unmount()
    await super.destroy()
  }
}
