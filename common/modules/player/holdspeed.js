import { writable } from 'simple-store-svelte'

export default class HoldSpeed {
  #playPause
  #removeListeners = () => {}
  #indicator = writable('')
  #playbackRateTimeout
  #holdTimer = null
  #holdRate = 1
  #holdWasPaused = false
  #holdActive = false
  #holdKeyCode = null
  #holdPointerId = null
  #holdPointerType = null
  #holdPointerTarget = null
  #holdStartX = 0
  #holdStartY = 0
  #suppressClick = false
  #suppressClickTarget = null
  #holdSession = 0

  constructor (playPause, { onHoldActivate } = {}) {
    this.#playPause = playPause
    this.#onHoldActivate = onHoldActivate || null
    return Object.assign(this.#init.bind(this), {
      subscribe: this.subscribe.bind(this),
      consumeClick: this.consumeClick.bind(this),
      isHolding: () => this.#holdActive,
      handleKeyDown: this.handleKeyDown.bind(this),
      cancelHold: this.cancelHold.bind(this),
      stopHold: this.stopHold.bind(this),
      reset: this.reset.bind(this),
      update: this.update.bind(this),
      destroy: this.destroy.bind(this)
    })
  }
  #onHoldActivate = null

  #init (node, options) {
    if (!options || !('engine' in options)) return this.#listen(node)
    const { engine, src, externalPlayback, miniplayer } = options
    this.update(engine, src, externalPlayback, miniplayer)
    const handleKeyUp = this.#handleKeyUp.bind(this)
    const cancelHold = this.cancelHold.bind(this)
    const onVisibility = () => { if (document.hidden) cancelHold() }
    window.addEventListener('keyup', handleKeyUp, true)
    window.addEventListener('blur', cancelHold)
    document.addEventListener('visibilitychange', onVisibility)
    this.#removeListeners = () => {
      window.removeEventListener('keyup', handleKeyUp, true)
      window.removeEventListener('blur', cancelHold)
      document.removeEventListener('visibilitychange', onVisibility)
    }
    return {
      update: ({ engine: nextEngine, src: nextSrc, externalPlayback: nextExt, miniplayer: nextMini }) =>
        this.update(nextEngine, nextSrc, nextExt, nextMini),
      destroy: () => this.destroy()
    }
  }

  #listen (node) {
    const endPointerHold = this.#endPointerHold.bind(this)
    const listeners = [
      ['pointerdown', this.#startPointerHold.bind(this)],
      ['pointermove', this.#movePointerHold.bind(this)],
      ['pointerup', endPointerHold],
      ['pointercancel', endPointerHold],
      ['lostpointercapture', endPointerHold],
      ['touchend', this.#endTouchHold.bind(this)],
      ['touchcancel', this.#endTouchHold.bind(this)]
    ]
    for (const [type, listener] of listeners) node.addEventListener(type, listener)
    return {
      destroy: () => {
        for (const [type, listener] of listeners) node.removeEventListener(type, listener)
        if (this.#holdPointerTarget === node) this.reset()
      }
    }
  }

  #scheduleHold () {
    if (this.#holdTimer || this.#holdActive || !this.engine || !this.src || this.externalPlayback) return false
    this.#holdTimer = setTimeout(() => this.#activateHold(), 450)
    this.#holdTimer.unref?.()
    return true
  }

  #activateHold () {
    this.#holdTimer = null
    if (!this.engine || !this.src || this.externalPlayback) return

    this.#holdActive = true
    this.#onHoldActivate?.()
    if (this.#holdPointerType === 'touch') {
      try { navigator.vibrate?.(12) } catch {}
    }
    this.#holdRate = this.engine.playbackRate || 1
    this.#holdWasPaused = this.engine.paused
    const nextRate = Math.min(16, Number((this.#holdRate * 2).toFixed(1)))
    this.engine.setRate(nextRate)
    clearTimeout(this.#playbackRateTimeout)
    this.#indicator.set(`${Number(nextRate).toFixed(1)}x`)

    const session = ++this.#holdSession
    if (this.#holdWasPaused) {
      Promise.resolve(this.engine.play()).then(() => {
        if (this.#holdSession === session && !this.#holdActive) this.engine?.pause()
      }).catch(() => {
        if (this.#holdSession === session) this.cancelHold()
      })
    }
  }

  #endHold (showIndicator = true) {
    if (this.#holdTimer) {
      clearTimeout(this.#holdTimer)
      this.#holdTimer = null
    }
    if (!this.#holdActive) return false

    const wasPaused = this.#holdWasPaused
    this.#holdActive = false
    if (this.engine) {
      this.engine.setRate(this.#holdRate)
      if (showIndicator) this.#showPlaybackRateTemporarily(this.#holdRate)
      if (wasPaused && !this.engine.paused) this.engine.pause()
    }
    return true
  }

  #startPointerHold (event) {
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return
    if (this.miniplayer && event.pointerType === 'touch') return
    if (this.#scheduleHold()) {
      this.#holdPointerId = event.pointerId
      this.#holdPointerType = event.pointerType
      this.#holdPointerTarget = event.currentTarget
      this.#holdStartX = event.clientX ?? 0
      this.#holdStartY = event.clientY ?? 0
      try { event.currentTarget.setPointerCapture(event.pointerId) } catch {}
    }
  }

  #movePointerHold (event) {
    if (event.pointerId !== this.#holdPointerId || !this.#holdTimer || this.#holdActive) return
    const dx = (event.clientX ?? 0) - this.#holdStartX
    const dy = (event.clientY ?? 0) - this.#holdStartY
    if (Math.hypot(dx, dy) > 10) {
      clearTimeout(this.#holdTimer)
      this.#holdTimer = null
      this.#clearPointerState()
    }
  }

  #endPointerHold (event) {
    if (event.pointerId !== this.#holdPointerId) return
    if (this.#holdPointerType === 'touch' && (event.type === 'pointercancel' || event.type === 'lostpointercapture')) return
    if (this.#endHold() && event.type === 'pointerup') this.#suppressNextClick(event.currentTarget)
    if (event.type === 'pointerup') {
      this.#clearPointerState()
    } else if (event.type === 'pointercancel' || event.type === 'lostpointercapture') {
      this.#clearPointerState()
      this.#suppressClick = false
      this.#suppressClickTarget = null
    }
  }

  #endTouchHold () {
    if (this.#holdPointerType !== 'touch') return
    this.#endHold()
    this.#clearPointerState()
  }

  #clearPointerState () {
    this.#holdPointerId = null
    this.#holdPointerType = null
    this.#holdPointerTarget = null
  }

  #suppressNextClick (target = this.#holdPointerTarget) {
    this.#suppressClick = true
    this.#suppressClickTarget = target
  }

  #showPlaybackRateTemporarily (rate) {
    this.#indicator.set(`${Number(rate).toFixed(1)}x`)
    clearTimeout(this.#playbackRateTimeout)
    this.#playbackRateTimeout = setTimeout(() => this.#indicator.set(''), 600)
    this.#playbackRateTimeout.unref?.()
  }

  #handleKeyUp (event) {
    if (event.code !== this.#holdKeyCode) return
    event.preventDefault()
    const wasHolding = this.#endHold()
    this.#holdKeyCode = null
    if (!wasHolding) this.#playPause()
  }

  handleKeyDown (event) {
    // Clicked on the player's keyboard picture: no key comes up again to end a hold.
    if (event?.type === 'click') return this.#playPause()
    if (!event?.code || event.repeat || this.#holdKeyCode) return
    if (this.#holdActive || this.#holdTimer) {
      const wasPointerHold = this.#holdPointerId != null
      const beganPaused = this.#holdWasPaused
      const wasHolding = this.#endHold()
      if (wasPointerHold) this.#suppressNextClick()
      if (!wasHolding || !beganPaused) this.#playPause()
      return
    }
    this.#holdKeyCode = event.code
    if (!this.#scheduleHold()) {
      this.#holdKeyCode = null
      this.#playPause()
    }
  }

  consumeClick (target) {
    if (!this.#suppressClick) return false
    const shouldSuppress = !this.#suppressClickTarget || this.#suppressClickTarget === target
    this.#suppressClick = false
    this.#suppressClickTarget = null
    return shouldSuppress
  }

  cancelHold () {
    this.#holdKeyCode = null
    const wasHoldingOrPending = this.#holdActive || this.#holdTimer
    this.#endHold(false)
    if (wasHoldingOrPending && this.#holdPointerId != null) this.#suppressNextClick()
  }

  stopHold () {
    this.#holdKeyCode = null
    if (this.#endHold() && this.#holdPointerId != null) this.#suppressNextClick()
  }

  reset () {
    this.#holdSession++
    this.#holdKeyCode = null
    this.#endHold(false)
    this.#holdRate = 1
    this.#holdWasPaused = false
    const target = this.#holdPointerTarget
    const pointerId = this.#holdPointerId
    this.#clearPointerState()
    if (target?.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId)
    this.#suppressClick = false
    this.#suppressClickTarget = null
    clearTimeout(this.#playbackRateTimeout)
    this.#playbackRateTimeout = null
    this.#indicator.set('')
  }

  subscribe (run) {
    return this.#indicator.subscribe(run)
  }

  update (engine, src, externalPlayback, miniplayer) {
    if (this.src !== src || this.externalPlayback !== externalPlayback) this.reset()
    this.engine = engine ?? null
    this.src = src
    this.externalPlayback = externalPlayback
    this.miniplayer = miniplayer
  }

  destroy () {
    this.#removeListeners()
    this.reset()
    this.engine = null
  }
}
