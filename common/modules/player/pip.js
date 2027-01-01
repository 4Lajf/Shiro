import { writable } from 'simple-store-svelte'
import { SUPPORTS } from '@/modules/support.js'
import { ANDROID } from '@/modules/bridge.js'
import Debug from 'debug'
const debug = Debug('ui:pip')

/**
 * Picture-in-Picture controller for Shiro's unified `libmpv` player:
 * - Desktop (Electron): captures the live `libmpv` `<canvas>` (which already includes libass subtitles
 *   and GPU debanding) via `canvas.captureStream(0)` + frame-synced `requestFrame()` into a hidden
 *   `<video>` passed to Chromium's `requestPictureInPicture()`.
 * - Android: invokes native `PictureInPictureParams` via `engine.enterPiP()` / `ANDROID.exitPiP()`.
 */
export default class PiP {
  #resetImmerse = () => {}
  #destroyed = false
  #pip = writable(false)
  #cleanup = null

  constructor (resetImmerse) {
    this.#resetImmerse = resetImmerse
    const fn = Object.assign(this.#init.bind(this), {
      subscribe: this.subscribe.bind(this),
      setActive: this.setActive.bind(this),
      togglePopout: this.togglePopout.bind(this),
      update: this.update.bind(this),
      destroy: this.destroy.bind(this)
    })
    Object.defineProperty(fn, 'active', {
      get: () => this.getActive(),
      enumerable: true
    })
    return fn
  }

  getActive () {
    return this.#pip.value
  }

  setActive (value) {
    this.#pip.set(!!value)
  }

  #init (_node, { engine, paused }) {
    this.#destroyed = false
    this.update(engine, paused)
    let destroyed = false
    let pictureInPictureListener
    ANDROID.onPictureInPictureModeChanged?.(isInPictureInPictureMode => {
      if (destroyed) return
      this.#pip.set(isInPictureInPictureMode)
      if (!this.#pip.value && document.fullscreenElement) document.exitFullscreen?.()?.catch?.(() => {})
    })?.then?.(listener => {
      if (destroyed) listener?.remove()
      else pictureInPictureListener = listener
    })
    this.removeListener = () => {
      destroyed = true
      pictureInPictureListener?.remove()
    }
    return {
      update: ({ engine: nextEngine, paused: nextPaused }) => this.update(nextEngine, nextPaused),
      destroy: () => this.destroy()
    }
  }

  #updatePiPState (paused) {
    if (SUPPORTS.isAndroid) return
    const element = /** @type {HTMLVideoElement | undefined} */ (document.pictureInPictureElement)
    if (!element) return
    if (paused) element.pause()
    else element.play().catch(e => debug('Failed to resume PiP stream: ' + e))
  }

  async #exitPictureInPicture () {
    if (SUPPORTS.isAndroid) {
      if (!this.#pip.value) return
      ANDROID.exitPiP?.()
      this.#pip.set(false)
      return
    }
    if (!document.pictureInPictureElement) return
    try {
      await document.exitPictureInPicture()
    } catch (e) {
      if (!this.#destroyed) this.#pip.set(!!document.pictureInPictureElement)
      debug('Failed to exit PiP: ' + e)
    }
  }

  togglePopout () {
    if (this.#destroyed || !this.engine?.ready) return
    if (SUPPORTS.isAndroid) {
      if (this.#pip.value) {
        this.#exitPictureInPicture()
      } else {
        this.#resetImmerse()
        Promise.resolve(this.engine.enterPiP?.()).then((entered) => {
          if (!this.#destroyed) this.#pip.set(!!entered)
        }).catch((e) => {
          if (!this.#destroyed) this.#pip.set(false)
          debug('Android PiP failed: ' + e)
        })
      }
      return
    }

    if (document.pictureInPictureElement) {
      this.#cleanup?.()
      this.#exitPictureInPicture()
      this.#pip.set(false)
      return
    }

    const canvas = this.engine.getCanvas?.()
    if (!canvas || typeof canvas.captureStream !== 'function') return

    this.#cleanup?.()
    const stream = canvas.captureStream(0)
    const videoTrack = stream.getVideoTracks()[0]
    const pipVideo = document.createElement('video')
    pipVideo.muted = true
    pipVideo.autoplay = true
    pipVideo.playsInline = true
    pipVideo.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;'
    pipVideo.srcObject = stream
    document.body.appendChild(pipVideo)

    const pushFrame = () => {
      try { videoTrack?.requestFrame?.() } catch {}
    }
    const unsubFrame = this.engine.onFrameRendered?.(pushFrame) || null
    // Trigger initial frame(s) so Chromium resolves MediaStream metadata even while paused.
    pushFrame()
    const nudgeTimer = setInterval(() => {
      if (pipVideo.readyState >= 1) clearInterval(nudgeTimer)
      else pushFrame()
    }, 30)

    let cleaned = false
    const cleanup = () => {
      if (cleaned) return
      cleaned = true
      clearInterval(nudgeTimer)
      if (this.#cleanup === cleanup) {
        this.#cleanup = null
        this.#pip.set(false)
      }
      unsubFrame?.()
      pipVideo.onleavepictureinpicture = null
      pipVideo.onplay = null
      pipVideo.onpause = null
      for (const track of stream.getTracks()) {
        try { track.stop() } catch {}
      }
      if (document.pictureInPictureElement === pipVideo) {
        document.exitPictureInPicture().catch(() => {})
      }
      pipVideo.srcObject = null
      pipVideo.remove()
    }

    this.#cleanup = cleanup
    this.#pip.set(true)
    this.#resetImmerse()

    pipVideo.onpause = () => {
      if (!cleaned && this.engine && !this.engine.paused) this.engine.pause()
    }
    pipVideo.onleavepictureinpicture = cleanup

    // Call play() immediately (not inside onloadedmetadata) so Chromium decodes the first
    // MediaStream frame right away and requestPictureInPicture() runs while the user gesture is active.
    pipVideo.play().then(() => {
      clearInterval(nudgeTimer)
      if (cleaned || this.#destroyed || !this.#pip.value) return cleanup()
      // Only from here on is a play the viewer's (the small window's own button); opening it while paused stays paused.
      pipVideo.onplay = () => {
        if (!cleaned && this.engine?.paused) this.engine.play()
      }
      if (this.paused) pipVideo.pause()
      return pipVideo.requestPictureInPicture()
    }).catch((e) => {
      debug('Failed to open desktop PiP: ' + e)
      cleanup()
    })
  }

  subscribe (run) {
    return this.#pip.subscribe(run)
  }

  update (engine, paused) {
    const pausedChanged = this.paused !== paused
    this.engine = engine ?? null
    this.paused = paused
    if (pausedChanged) this.#updatePiPState(paused)
  }

  destroy () {
    this.#destroyed = true
    this.removeListener?.()
    this.#cleanup?.()
    this.#exitPictureInPicture()
    this.#pip.set(false)
  }
}
