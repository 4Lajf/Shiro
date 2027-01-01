import { MpvAdapterBase } from './mpvAdapterBase.js'
import { resolveShaderPresetSpec } from '../shaders.js'
import { MPV } from '@/modules/bridge.js'

/**
 * Electron Desktop `PlayerEngine` adapter backed by `electron-libmpv` + Electron 45 `sharedTexture`
 * zero-copy rendering onto a DOM `<canvas>`.
 */
export class ElectronMpvAdapter extends MpvAdapterBase {
  #canvas = null
  #unsubFrame = null
  #frameListeners = new Set()
  #lastWidth = 0
  #lastHeight = 0
  #canvasId = 'shiro-mpv-canvas'
  #mounted = false
  /** Ends the wait for a screen with another scale. */
  #stopWatchingScale = () => {}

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

  _loadedTargetOf (source) {
    return source.localPath || source.url
  }

  _subtitleSourceTarget (source) {
    return source.path || source.url
  }

  _normalizeTargetPath (s) {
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

  _getViewportSize () {
    return {
      width: this.#canvas?.clientWidth || 0,
      height: this.#canvas?.clientHeight || 0
    }
  }

  async mount (containerEl, opts = {}) {
    if (this._destroyed) return
    this._container = containerEl || null
    if (opts.canvasId) this.#canvasId = opts.canvasId
    this.#canvas = (typeof document !== 'undefined' && document.getElementById(this.#canvasId))
      || containerEl?.querySelector?.('canvas')
      || null

    const rect = this._container?.getBoundingClientRect?.() || { width: 1280, height: 720 }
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
    this._unsubEvent?.()
    this._unsubEvent = MPV.onEvent((ev) => this._handleMpvEvent(ev))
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

    if (typeof ResizeObserver !== 'undefined' && this._container) {
      this._resizeObserver?.disconnect()
      this._resizeObserver = new ResizeObserver(() => this.#syncSize())
      this._resizeObserver.observe(this._container)
    }
    this.#watchScale()
    this.#mounted = true
  }

  /** Moved to a screen with another scale, the player can keep its size in the page: nothing else tells that it has other pixels now. */
  #watchScale () {
    this.#stopWatchingScale()
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const scale = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
    const onChange = () => {
      this.#watchScale() // the question is about one scale only
      this.#syncSize()
    }
    scale.addEventListener('change', onChange)
    this.#stopWatchingScale = () => scale.removeEventListener('change', onChange)
  }

  #syncSize () {
    if (!this._container || this._destroyed) return
    const rect = this._container.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1
    const w = Math.max(64, Math.round(rect.width * dpr))
    const h = Math.max(64, Math.round(rect.height * dpr))
    if (Math.abs(w - this.#lastWidth) < 2 && Math.abs(h - this.#lastHeight) < 2) return
    this.#lastWidth = w
    this.#lastHeight = h
    MPV.resize(w, h)
  }

  async stop () {
    await super.stop()
    if (this.#canvas) {
      const ctx = this.#canvas.getContext?.('2d')
      if (ctx) ctx.clearRect(0, 0, this.#canvas.width, this.#canvas.height)
    }
  }

  async setSubtitleStyle (opts = {}) {
    await super.setSubtitleStyle(opts)
    if (opts.missingFont !== undefined) {
      await MPV.setProperty('sub-font-provider', opts.missingFont ? 'auto' : 'none')
    }
  }

  async setSmoothMotion (enabled) {
    this._smoothMotion = !!enabled
    await MPV.setProperty('shiro-smooth-motion', !!enabled)
  }

  async setAudioDevice (device = 'auto') {
    const clean = String(device || 'auto').trim() || 'auto'
    this._audioDevice = clean
    await MPV.setProperty('shiro-audio-device', clean)
  }

  async getAudioDevices () {
    const list = await MPV.getAudioDevices().catch(() => [])
    return Array.isArray(list) ? list : []
  }

  async setShaderPreset (preset = 'off', customShaders = [], opts = {}) {
    const spec = resolveShaderPresetSpec(preset, {
      quality: opts?.quality === 'hq' ? 'hq' : 'fast',
      videoHeight: Number(opts?.videoHeight) || this._videoHeight || 1080
    })
    const list = Array.isArray(customShaders) ? customShaders.filter((x) => typeof x === 'string' && x.trim()) : []
    this._shaderPreset = spec.preset.id
    await MPV.setProperty('shiro-shader-preset', {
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
    this.#stopWatchingScale()
    this._resizeObserver?.disconnect()
    this._resizeObserver = null
    this._unsubEvent?.()
    this._unsubEvent = null
    this.#unsubFrame?.()
    this.#unsubFrame = null
    this.#frameListeners.clear()
    if (this.#mounted) {
      this.#mounted = false
      MPV.detachCanvas()
    }
    this.#canvas = null
    this._container = null
  }
}
