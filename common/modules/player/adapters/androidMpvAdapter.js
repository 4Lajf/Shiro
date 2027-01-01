import { MpvAdapterBase } from './mpvAdapterBase.js'
import { resolveShaderPresetSpec } from '../shaders.js'
import { MPV } from '@/modules/bridge.js'
import { SUPPORTS } from '@/modules/support.js'

/**
 * Android / Android TV `PlayerEngine` adapter backed by Capacitor's native `MpvPlayer` plugin
 * (`io.github.abdallahmehiz:mpv-android-lib`).
 *
 * View layering:
 * - Full-screen / PiP: `SurfaceView` behind transparent `WebView` (`html.mpv-transparent-surface`).
 * - Phone/tablet Miniplayer: clipped rounded `TextureView` above `WebView` with touch pass-through.
 * - Android TV: clean full-screen only (no corner miniplayer fighting TV D-pad focus).
 */
export class AndroidMpvAdapter extends MpvAdapterBase {
  #lastViewportKey = ''
  #transparentActive = false
  // The native player outlives the page: after a reload it would play on with nothing on the screen to stop it.
  #stopWithPage = () => { MPV.stop()?.catch?.(() => {}) }

  #setTransparentSurface (active) {
    const next = !!active
    if (this.#transparentActive === next) return
    this.#transparentActive = next
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.classList.toggle('mpv-transparent-surface', next)
    }
  }

  _onFileLoaded () {
    this._hasFrame = true
  }

  async mount (containerEl) {
    if (this._destroyed) return
    this._container = containerEl || null
    this._unsubEvent?.()
    this._unsubEvent = MPV.onEvent((ev) => this._handleMpvEvent(ev))
    globalThis.addEventListener?.('pagehide', this.#stopWithPage)
    const info = await MPV.init({})
    if (info && typeof info === 'object') {
      this._backendInfo = {
        backend: info.backend || 'android-libmpv',
        sharedTexture: false,
        hdrSupported: !!info.hdrSupported
      }
      if (info.ok === false && info.error) {
        this._emit('error', { code: 'init', message: info.error })
      }
    }
  }

  setViewport ({ x = 0, y = 0, width = 0, height = 0, visible = false, mode = 'full', cornerRadius = 0 } = {}) {
    if (this._destroyed) return
    // On Android TV, keep clean full-screen only (pause/hide instead of floating miniplayer).
    const effectiveVisible = SUPPORTS.isTV && mode === 'mini' ? false : !!visible
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1
    const payload = {
      x: Math.round(x * dpr),
      y: Math.round(y * dpr),
      width: Math.max(0, Math.round(width * dpr)),
      height: Math.max(0, Math.round(height * dpr)),
      visible: effectiveVisible,
      mode: mode === 'mini' ? 'mini' : (mode === 'pip' ? 'pip' : 'full'),
      cornerRadius: Math.round(cornerRadius * dpr)
    }
    const key = `${payload.x}:${payload.y}:${payload.width}:${payload.height}:${payload.visible}:${payload.mode}:${payload.cornerRadius}`
    if (key === this.#lastViewportKey) return
    this.#lastViewportKey = key
    this.#setTransparentSurface(payload.visible && payload.mode !== 'mini')
    MPV.setViewport(payload)
  }

  async stop () {
    await this._resetForStop()
    this.#setTransparentSurface(false)
    this.#lastViewportKey = ''
    await MPV.stop()
  }

  async setScreenBrightness (level) {
    const num = Number(level)
    await MPV.setProperty('shiro-screen-brightness', Number.isFinite(num) ? num : -1)
  }

  async setShaderPreset (preset = 'off', customShaders = [], opts = {}) {
    const spec = resolveShaderPresetSpec(preset, {
      quality: SUPPORTS.isTV ? 'fast' : (opts?.quality === 'hq' ? 'hq' : 'fast'),
      videoHeight: Number(opts?.videoHeight) || this._videoHeight || 1080
    })
    const list = Array.isArray(customShaders) ? customShaders.filter((x) => typeof x === 'string' && x.trim()) : []
    this._shaderPreset = spec.preset.id
    await MPV.setProperty('shiro-shader-preset', {
      preset: spec.preset.id,
      sharpen: spec.sharpen || 0,
      builtinFiles: spec.builtinFiles || [],
      anime4kFiles: spec.anime4kFiles || [],
      customShaders: list
    })
    return spec
  }

  async setSubtitleStyle (opts = {}) {
    await super.setSubtitleStyle(opts)
    if (!SUPPORTS.isTV && opts.missingFont !== undefined) {
      await MPV.setProperty('sub-font-provider', opts.missingFont ? 'auto' : 'none')
    }
  }

  async setMatchFrameRate (enabled) {
    this._matchFrameRate = !!enabled
    await MPV.setProperty('shiro-match-frame-rate', !!enabled)
  }

  async setAutoPiP (enabled) {
    await MPV.setProperty('shiro-auto-pip', !!enabled)
  }

  async enterPiP () {
    const res = await MPV.enterPiP({
      width: this._videoWidth || 16,
      height: this._videoHeight || 9
    })
    return !!res?.entered
  }

  async unmount () {
    this._resizeObserver?.disconnect()
    this._resizeObserver = null
    this._unsubEvent?.()
    this._unsubEvent = null
    globalThis.removeEventListener?.('pagehide', this.#stopWithPage)
    this.#setTransparentSurface(false)
    this._container = null
  }
}
